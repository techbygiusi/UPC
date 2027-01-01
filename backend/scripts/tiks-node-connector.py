#!/usr/bin/env python3
"""Hosting Portal agent (Tiks): outbound HTTPS connector installed once on every PVE node.

EnvironmentFile=/etc/portal-tiks-connector.env (root-only):
  PORTAL_URL=https://hosting.example.com
  TIKS_CLUSTER_ID=2
  TIKS_NODE_NAME=haley
  TIKS_CONNECTOR_TOKEN=generated-in-admin-portal
  TIKS_ALLOW_MANAGED=1   (optional, 1.3.0: tasks in containers tagged portal-managed)
  TIKS_ALLOW_NODE_PATCH=0 (optional, 1.5.0: refuse installing updates of this node from the Portal)
  TIKS_NODE_APT_REPAIR=0 (optional, 1.9.1: node updates do not repair an interrupted dpkg run)
  TIKS_ALLOW_NODE_BACKUP=0 (optional, 1.9.0: refuse node backups from the Portal)
  TIKS_ALLOW_NODE_RESTORE=0 (optional, 1.9.0: refuse restoring files of a node backup from the Portal)
  PORTAL_FALLBACK_URL=http://192.168.1.20:3000 (optional, 1.7.1: second address of the Portal,
                         normally sent by the Portal itself; TIKS_PORTAL_FALLBACK=0 ignores it)
  TIKS_PORTAL_URL_UPDATE=0 (optional, 1.8.0: never take a new portal address from the Portal)
  TIKS_UPDATE_OVER_FALLBACK=0 (optional, 1.8.2: self-updates only over the https portal URL)

1.6.0: renamed from "Buddy" to "Tiks". Nodes installed earlier keep working unchanged:
the old file /etc/portal-buddy-connector.env, the BUDDY_* variables, the files
/usr/local/sbin/portal-buddy-* and the service portal-buddy-connector are still read
and updated in place. New installations use the tiks names.
"""
import base64
import contextlib
import importlib.machinery
import io
import ipaddress
import json
import os
import re
import shutil
import subprocess
import ssl
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

def env(name, default=''):
    # 1.6.0: TIKS_* first, the old BUDDY_* names still work
    value = os.environ.get('TIKS_' + name)
    if value is None:
        value = os.environ.get('BUDDY_' + name, default)
    return value


ROOT = os.environ.get('PORTAL_URL', '').rstrip('/')
CLUSTER = env('CLUSTER_ID')
NODE = env('NODE_NAME')
TOKEN = env('CONNECTOR_TOKEN')
CONNECTOR_VERSION = '1.9.2'  # 1.9.2: the dpkg repair also sees a journal file in /var/lib/dpkg/updates (dpkg --audit and apt-get check on Debian 13 missed it); 1.9.1: node updates repair an interrupted dpkg run (dpkg --configure -a) before the installation and once more after a failed one; 1.9.0: fixed action node_backup (backs up the system disk of this node to a Proxmox Backup Server, lists and restores files of such a backup); 1.8.4: fixed action node_template_send (copies a CT archive or ISO image of this node to the Portal, for template copies to other nodes); 1.8.3: a redirect or a non-JSON answer (login page of a reverse proxy) counts as not reachable, the fallback address is tried
# 1.2.2: an own User-Agent. Bot protection such as Cloudflare blocks the
# default "Python-urllib" agent on some paths (seen: 403 on download and
# update-result while poll worked).
USER_AGENT = 'HostingPortal-Agent/' + CONNECTOR_VERSION
# 1.2.0: run up to this many container commands at the same time, so a short
# interactive command (file manager, logs) never waits behind a long one.
MAX_PARALLEL_JOBS = 6
SEQUENTIAL_LOCK = threading.Lock()
HELPER_VERSION = 'unknown'
# 1.2.4: time of the last successful request to the Portal. While every worker
# slot is busy no poll is sent, so a separate heartbeat keeps the node online.
LAST_CONTACT = [time.monotonic()]
# 1.3.0: scheduled tasks. The node decides whether containers tagged
# portal-managed may run them; the Portal only sees the reported flag.
ALLOW_MANAGED = env('ALLOW_MANAGED').strip() == '1'
MAX_TASK_SCRIPT = 60000
MAX_TASK_SECONDS = 3 * 60 * 60
# 1.4.0: file actions of the file manager (action lxc_fs). Uploads and downloads run
# through this agent: it loads from / sends to the transfer address of its own Portal
# and passes the data through stdin/stdout of `pct exec`. The container needs neither
# curl nor a route to the Portal, and a transfer may take up to three hours.
MAX_FS_REQUEST = 1000000
MAX_FS_SECONDS = 3 * 60 * 60
TRANSFER_PATH = '/api/app-store/file-transfer/'
# 1.5.0: patch management. The Portal may ask this node to install its own pending package
# updates (fixed command, nothing else). A node can refuse with TIKS_ALLOW_NODE_PATCH=0.
ALLOW_NODE_PATCH = env('ALLOW_NODE_PATCH', '1').strip() != '0'
# 1.7.0: container updates from the Updates page. A node can refuse with TIKS_ALLOW_LXC_PATCH=0.
ALLOW_LXC_PATCH = env('ALLOW_LXC_PATCH', '1').strip() != '0'
os.environ['TIKS_ALLOW_LXC_PATCH'] = '1' if ALLOW_LXC_PATCH else '0'
NODE_PATCH_SECONDS = 2 * 60 * 60
NODE_PATCH_LOCK = threading.Lock()
# 1.9.1: an interrupted dpkg run ("dpkg was interrupted, you must manually run 'dpkg --configure -a'",
# for example after a restart or a lost SSH session during apt) stopped every later installation until
# someone ran the command by hand. Like container updates since 1.8.1 the script repairs it before the
# installation and once more after a failed one: dpkg --configure -a (existing config files are kept),
# then apt-get -f install without removing packages. Waits up to ten minutes for the apt lock.
# TIKS_NODE_APT_REPAIR=0 on the node, or PATCH_APT_REPAIR=0 in the Portal (job command "no-repair"),
# leaves the repair out.
NODE_APT_REPAIR = env('NODE_APT_REPAIR', '1').strip() != '0'
NODE_PATCH_REPAIR = r'''
pm_broken() { ls /var/lib/dpkg/updates 2>/dev/null | grep -q "^[0-9]" || [ -n "$(dpkg --audit 2>/dev/null)" ] || ! apt-get check >/dev/null 2>&1; }
pm_repair() {
  echo "PM_REPAIR an earlier package installation was interrupted or left broken packages, repairing (dpkg --configure -a)"
  pm_try=0
  while :; do
    pm_out=$(LC_ALL=C dpkg --force-confdef --force-confold --configure -a 2>&1); pm_rc=$?
    [ -n "$pm_out" ] && printf "%s\n" "$pm_out"
    case "$pm_out" in *lock*) if [ $pm_try -lt 60 ]; then pm_try=$((pm_try+1)); sleep 10; continue; fi ;; esac
    break
  done
  apt-get -y -q $pm_opts --no-remove -f install || pm_rc=1
  return $pm_rc
}
'''
NODE_PATCH_NO_REPAIR = 'pm_broken() { false; }\npm_repair() { true; }\n'


def node_patch_script(repair):
    return (
        'export DEBIAN_FRONTEND=noninteractive APT_LISTCHANGES_FRONTEND=none\n'
        'pm_opts="-o DPkg::Lock::Timeout=600 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold"\n'
        + (NODE_PATCH_REPAIR if repair else NODE_PATCH_NO_REPAIR) +
        'pm_apt() { apt-get update -q $pm_opts && apt-get -y -q $pm_opts dist-upgrade; }\n'
        'if pm_broken; then pm_repair; fi\n'
        'pm_apt; code=$?\n'
        'if [ $code -ne 0 ] && pm_broken; then pm_repair && { pm_apt; code=$?; }; fi\n'
        '[ -f /var/run/reboot-required ] && echo PM_REBOOT=1\n'
        'running=$(uname -r); newest=$(ls -1 /boot/vmlinuz-* 2>/dev/null | sed "s#/boot/vmlinuz-##" | sort -V | tail -n 1)\n'
        '[ -n "$newest" ] && [ "$newest" != "$running" ] && echo PM_REBOOT=1\n'
        'exit $code\n'
    )


# 1.7.1: fallback address. The agent always starts with PORTAL_URL. When the Portal cannot be reached
# there (DNS, tunnel, reverse proxy or certificate down) it tries the fallback address, normally the IP of
# the Portal in the local network, and goes back to PORTAL_URL every 5 minutes. The address comes from
# PORTAL_FALLBACK_URL or from the Portal itself (every poll and heartbeat answer carries it; it is kept in
# FALLBACK_FILE so it also works after a restart while the URL is down). http is accepted only for a
# private IP address, because the node key travels with every request. 1.8.2: self-updates try the https
# portal URL first and then the fallback address (http only for a private IP, files checked by SHA-256);
# TIKS_UPDATE_OVER_FALLBACK=0 keeps them on https.
FALLBACK_FILE = '/var/lib/portal-tiks/fallback-url'
FALLBACK_ALLOWED = env('PORTAL_FALLBACK', '1').strip() != '0'
RETRY_PRIMARY_SECONDS = 300
UPDATE_OVER_FALLBACK = env('UPDATE_OVER_FALLBACK', '1').strip() != '0'
ROUTE_LOCK = threading.Lock()
ROUTE = {'active': ROOT, 'since': time.monotonic()}


def valid_fallback(value):
    text = str(value or '').strip().rstrip('/')
    if not text:
        return ''
    try:
        parsed = urllib.parse.urlsplit(text)
    except ValueError:
        return ''
    if parsed.scheme not in ('http', 'https') or not parsed.hostname or parsed.username or parsed.password \
            or parsed.path not in ('', '/') or parsed.query or parsed.fragment:
        return ''
    if parsed.scheme == 'http':
        try:
            address = ipaddress.ip_address(parsed.hostname)
        except ValueError:
            return ''
        if not (address.is_private or address.is_loopback or address.is_link_local):
            return ''
    try:
        port = parsed.port
    except ValueError:
        return ''
    host = parsed.hostname if ':' not in parsed.hostname else '[' + parsed.hostname + ']'
    return '{}://{}{}'.format(parsed.scheme, host, ':' + str(port) if port else '')


def read_fallback_file():
    try:
        with open(FALLBACK_FILE, 'r', encoding='utf-8') as handle:
            return valid_fallback(handle.read(300))
    except OSError:
        return ''


FALLBACK = {'url': valid_fallback(os.environ.get('PORTAL_FALLBACK_URL') or env('PORTAL_FALLBACK_URL')) or read_fallback_file(),
            'fixed': bool(valid_fallback(os.environ.get('PORTAL_FALLBACK_URL') or env('PORTAL_FALLBACK_URL')))}


def remember_fallback(answer, root):
    # Only an answer that came over https may change the stored address.
    if not FALLBACK_ALLOWED or FALLBACK['fixed'] or not isinstance(answer, dict) or 'fallbackUrl' not in answer:
        return
    if not root.startswith('https://'):
        return
    value = valid_fallback(answer.get('fallbackUrl'))
    if value == FALLBACK['url'] or (answer.get('fallbackUrl') and not value):
        return
    FALLBACK['url'] = value
    try:
        if value:
            os.makedirs(os.path.dirname(FALLBACK_FILE), mode=0o700, exist_ok=True)
            with open(FALLBACK_FILE + '.new', 'w', encoding='utf-8') as handle:
                handle.write(value + '\n')
            os.chmod(FALLBACK_FILE + '.new', 0o600)
            os.replace(FALLBACK_FILE + '.new', FALLBACK_FILE)
            print('Portal agent: fallback address {}'.format(value), flush=True)
        elif os.path.exists(FALLBACK_FILE):
            os.remove(FALLBACK_FILE)
            print('Portal agent: fallback address removed', flush=True)
    except OSError as error:
        print('Portal agent: could not store the fallback address: {}'.format(explain(error)), flush=True)


# 1.8.0: new address of the Portal (change of the domain). Every poll and heartbeat answer may carry
# portalUrl, the address the administrator saved under Clusters, Tiks. The agent takes it only from an answer
# that came over https from its current PORTAL_URL (never over the fallback), only an https address, and only
# after an authenticated heartbeat to the new address succeeded. Then it writes PORTAL_URL into its env file,
# so the address also stays after a restart. A new address that does not answer is tried again every 5 minutes.
URL_UPDATE_ALLOWED = env('PORTAL_URL_UPDATE', '1').strip() != '0'
ENV_FILES = ('/etc/portal-tiks-connector.env', '/etc/portal-buddy-connector.env')
URL_LOCK = threading.Lock()
URL_STATE = {'tried': '', 'next': 0.0}


def store_portal_url(value):
    path = next((item for item in ENV_FILES if os.path.exists(item)), '')
    if not path:
        print('Portal agent: no env file found; the new portal address is only used until the next restart', flush=True)
        return
    try:
        with open(path, 'r', encoding='utf-8') as handle:
            lines = handle.read().splitlines()
        output = []
        written = False
        for line in lines:
            if re.match(r'\s*PORTAL_URL\s*=', line):
                if not written:
                    output.append('PORTAL_URL=' + value)
                    written = True
                continue
            output.append(line)
        if not written:
            output.insert(0, 'PORTAL_URL=' + value)
        temporary = path + '.new'
        descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(descriptor, 'w', encoding='utf-8') as handle:
            handle.write('\n'.join(output) + '\n')
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(temporary, 0o600)
        os.replace(temporary, path)
    except OSError as error:
        print('Portal agent: could not write the new portal address to {}: {}'.format(path, explain(error)), flush=True)


def adopt_portal_url(answer, root):
    global ROOT
    if not URL_UPDATE_ALLOWED or not isinstance(answer, dict) or not answer.get('portalUrl'):
        return
    if root != ROOT or not root.startswith('https://'):
        return
    value = valid_fallback(answer.get('portalUrl'))
    if not value.startswith('https://') or value == ROOT:
        return
    if not URL_LOCK.acquire(blocking=False):
        return
    try:
        now = time.monotonic()
        if URL_STATE['tried'] == value and now < URL_STATE['next']:
            return
        URL_STATE['tried'] = value
        URL_STATE['next'] = now + RETRY_PRIMARY_SECONDS
        try:
            check = post_once('heartbeat', {}, 10, value)
            if not isinstance(check, dict) or 'ok' not in check:
                raise RuntimeError('unexpected answer')
        except Exception as error:
            print('Portal agent: new portal address {} does not answer yet ({}); staying on {}'.format(value, explain(error), ROOT), flush=True)
            return
        old = ROOT
        with ROUTE_LOCK:
            ROOT = value
            if ROUTE['active'] == old:
                ROUTE['active'] = value
                ROUTE['since'] = time.monotonic()
        store_portal_url(value)
        print('Portal agent: portal address changed from {} to {}'.format(old, value), flush=True)
    finally:
        URL_LOCK.release()


def update_sources():
    """1.8.2: addresses for a self-update, in order: the https portal URL, then the fallback address."""
    sources = []
    if ROOT.startswith('https://'):
        sources.append(ROOT)
    if UPDATE_OVER_FALLBACK:
        for value in (portal_root(), FALLBACK['url'] if FALLBACK_ALLOWED else '', ROOT):
            value = valid_fallback(value)
            if value and value not in sources:
                sources.append(value)
    return sources


def download_update_file(sources, public_name, expected, hashlib):
    """1.8.2: fetch one update file; the next address is tried when one does not answer,
    answers with an error or delivers a file with another SHA-256 (for example a login page)."""
    errors = []
    for root in sources:
        request = urllib.request.Request(
            root + API_BASE[0] + 'download/' + public_name,
            headers={'Cache-Control': 'no-cache', 'User-Agent': USER_AGENT},
            method='GET')
        try:
            with urllib.request.urlopen(request, timeout=30, context=ssl.create_default_context()) as response:
                content = response.read(1024 * 1024)
        except urllib.error.HTTPError as error:
            errors.append('{}: HTTP {} {}'.format(root, error.code, describe_http_error(error)))
            continue
        except Exception as error:
            errors.append('{}: {}'.format(root, explain(error)))
            continue
        if hashlib.sha256(content).hexdigest() != expected:
            errors.append('{}: checksum mismatch'.format(root))
            continue
        if root != sources[0]:
            print('Portal agent: update file {} loaded over {}'.format(public_name, root), flush=True)
        return content
    raise RuntimeError('Could not download {}: {}'.format(public_name, '; '.join(errors)[:400]))


def portal_root():
    with ROUTE_LOCK:
        return ROUTE['active']


def candidates():
    """Addresses to try, in order. On the fallback the URL is tried first again every 5 minutes."""
    fallback = FALLBACK['url'] if FALLBACK_ALLOWED and FALLBACK['url'] != ROOT else ''
    with ROUTE_LOCK:
        active = ROUTE['active']
        if active != ROOT and (not fallback or time.monotonic() - ROUTE['since'] >= RETRY_PRIMARY_SECONDS):
            ROUTE['since'] = time.monotonic()
            return [ROOT] + ([fallback] if fallback else [])
    if active == ROOT:
        return [ROOT] + ([fallback] if fallback else [])
    return [fallback, ROOT]


def switch_route(root):
    with ROUTE_LOCK:
        if ROUTE['active'] == root:
            return
        ROUTE['active'] = root
        ROUTE['since'] = time.monotonic()
    print('Portal agent: now using {} ({})'.format(root, 'portal URL' if root == ROOT else 'fallback address'), flush=True)


class NotPortalAnswer(Exception):
    """1.8.3: something other than the Portal answered (redirect to a login page, HTML instead of JSON)."""


class NoRedirect(urllib.request.HTTPRedirectHandler):
    # 1.8.3: requests to the Portal API never follow a redirect. A reverse proxy with a login
    # (for example Pangolin) answers 302; following it turned the POST into a GET of an HTML page.
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


API_OPENER = urllib.request.build_opener(NoRedirect, urllib.request.HTTPSHandler(context=ssl.create_default_context()))


def unreachable(error):
    """True when the address itself does not answer (as opposed to an answer of the Portal)."""
    if isinstance(error, NotPortalAnswer):
        return True
    if isinstance(error, urllib.error.HTTPError):
        # a proxy or tunnel in front of the Portal answers for a Portal it cannot reach
        # (1.8.3: also a redirect, usually to the login page of a reverse proxy)
        return 300 <= error.code < 400 or error.code in (502, 503, 504, 521, 522, 523, 525, 526, 530)
    return isinstance(error, (urllib.error.URLError, OSError, TimeoutError, ssl.SSLError))


# 1.6.0: the Portal answers on /api/tiks-connector/; an older Portal only knows
# /api/buddy-connector/. The agent switches once on a 404 and stays there.
API_BASE = ['/api/tiks-connector/']
LEGACY_API_BASE = '/api/buddy-connector/'


def install_layout():
    # Where this node keeps the agent: new installs use tiks names, older ones buddy names.
    if os.path.exists('/usr/local/sbin/portal-tiks-exec') or os.path.exists('/usr/local/sbin/portal-tiks-connector'):
        return {'helper': '/usr/local/sbin/portal-tiks-exec', 'connector': '/usr/local/sbin/portal-tiks-connector'}
    return {'helper': '/usr/local/sbin/portal-buddy-exec', 'connector': '/usr/local/sbin/portal-buddy-connector'}


def post(endpoint, data, timeout=35):
    # 1.7.1: try the portal URL and, when it does not answer, the fallback address
    roots = candidates()
    last = None
    for index, root in enumerate(roots):
        try:
            answer = post_api(root, endpoint, data, timeout if index == 0 else min(timeout, 35))
        except Exception as error:
            cause = getattr(error, '__cause__', None) or getattr(error, 'network_error', None) or error
            if index + 1 < len(roots) and unreachable(cause):
                print('Portal agent: {} not reachable ({}), trying {}'.format(root, explain(error), roots[index + 1]), flush=True)
                last = error
                continue
            if isinstance(error, urllib.error.HTTPError):
                raise RuntimeError('HTTP {} on {}: {}'.format(error.code, endpoint, describe_http_error(error))) from None
            raise
        switch_route(root)
        remember_fallback(answer, root)
        adopt_portal_url(answer, root)
        return answer
    raise last or RuntimeError('Portal not reachable')


def post_api(root, endpoint, data, timeout=35):
    try:
        return post_once(endpoint, data, timeout, root)
    except urllib.error.HTTPError as error:
        if unreachable(error):
            raise
        if error.code == 404 and API_BASE[0] != LEGACY_API_BASE:
            API_BASE[0] = LEGACY_API_BASE
            try:
                return post_once(endpoint, data, timeout, root)
            except urllib.error.HTTPError as legacy_error:
                raise RuntimeError('HTTP {} on {}: {}'.format(legacy_error.code, endpoint, describe_http_error(legacy_error))) from None
        raise RuntimeError('HTTP {} on {}: {}'.format(error.code, endpoint, describe_http_error(error))) from None


def post_once(endpoint, data, timeout=35, root=None):
    payload = {'clusterId': int(CLUSTER), 'node': NODE, 'connectorVersion': CONNECTOR_VERSION, 'helperVersion': HELPER_VERSION,
               'allowManaged': ALLOW_MANAGED, 'allowLxcPatch': ALLOW_LXC_PATCH, **data}
    request = urllib.request.Request(
        (root or portal_root()) + API_BASE[0] + endpoint,
        data=json.dumps(payload).encode('utf-8'),
        headers={'Content-Type': 'application/json', 'Authorization': 'Bearer ' + TOKEN, 'User-Agent': USER_AGENT},
        method='POST')
    # 1.2.1: post() keeps the HTTP status and a short body in the journal, so a
    # blocked request (proxy, WAF, rate limit) is visible.
    with API_OPENER.open(request, timeout=timeout) as response:
        try:
            data = json.load(response)
        except ValueError:
            raise NotPortalAnswer('no JSON answer (HTTP {}, {}): not the Portal API'.format(
                response.status, response.headers.get('Content-Type', 'no content type'))) from None
        LAST_CONTACT[0] = time.monotonic()
        return data


def describe_http_error(error):
    try:
        body = error.read(300).decode('utf-8', 'replace')
    except Exception:
        body = ''
    return ' '.join((body or str(error.reason or '')).split())[:200]


def explain(error):
    return '{}: {}'.format(type(error).__name__, ' '.join(str(error).split())[:240])


def transfer_url(token):
    # Only the token comes from the job; the address is always the configured Portal
    # (1.7.1: the address the agent is using right now, the URL or the fallback).
    if not re.fullmatch(r'[a-f0-9]{64}', str(token or '')):
        raise ValueError('Invalid transfer token')
    return portal_root() + TRANSFER_PATH + token


def portal_download(token, size, beat):
    """Yields the bytes of an upload waiting on the Portal. A broken connection is
    continued with a Range request (up to five times)."""
    received = 0
    failures = 0
    while received < size:
        headers = {'User-Agent': USER_AGENT}
        if received:
            headers['Range'] = 'bytes={}-'.format(received)
        try:
            request = urllib.request.Request(transfer_url(token), headers=headers, method='GET')
            with urllib.request.urlopen(request, timeout=60, context=ssl.create_default_context()) as response:
                if received and response.status != 206:
                    raise RuntimeError('Portal ignored the Range request')
                while received < size:
                    chunk = response.read(min(262144, size - received))
                    if not chunk:
                        break
                    received += len(chunk)
                    failures = 0
                    beat(received)
                    yield chunk
        except urllib.error.HTTPError as error:
            raise RuntimeError('HTTP {} loading the upload'.format(error.code)) from None
        except (OSError, RuntimeError) as error:
            failures += 1
            if failures > 5:
                raise RuntimeError('Upload could not be loaded from the Portal: {}'.format(explain(error))) from None
            time.sleep(2)
            continue
        if received < size:
            failures += 1
            if failures > 5:
                raise RuntimeError('Upload ended early')
            time.sleep(2)


class PortalUpload:
    """Collects the output of a download and sends it in parts to the Portal, which
    passes every part on to the browser."""

    def __init__(self, token, part_bytes, size, beat):
        self.url = transfer_url(token)
        self.part = max(1024 * 1024, min(int(part_bytes or 16 * 1024 * 1024), 32 * 1024 * 1024))
        self.size = size
        self.beat = beat
        self.buffer = bytearray()
        self.sent = 0

    def put(self, query, data):
        request = urllib.request.Request(self.url + query, data=bytes(data), method='PUT',
                                         headers={'User-Agent': USER_AGENT, 'Content-Type': 'application/octet-stream'})
        try:
            with urllib.request.urlopen(request, timeout=300, context=ssl.create_default_context()) as response:
                response.read()
        except urllib.error.HTTPError as error:
            raise RuntimeError('HTTP {} sending the download'.format(error.code)) from None

    def flush(self):
        if not self.buffer:
            return
        data, self.buffer = self.buffer, bytearray()
        self.put('?size={}'.format('' if self.size is None else self.size), data)
        self.sent += len(data)
        self.beat(self.sent)

    def write(self, chunk):
        self.buffer.extend(chunk)
        if len(self.buffer) >= self.part:
            self.flush()

    def finish(self):
        self.flush()
        self.put('?done={}'.format('' if self.size is None else self.size), b'')


def execute_fs(helper, job):
    """1.4.0: a file action. The request is JSON; the helper turns it into the arguments
    of one of its fixed scripts."""
    if not helper_at_least(helper, (1, 4, 0)):
        raise ValueError('Helper too old for file actions')
    request = json.loads(job['command'])
    if not isinstance(request, dict):
        raise ValueError('Invalid file request')
    collected = []
    job_timeout = job.get('timeout')
    timeout = job_timeout if isinstance(job_timeout, int) and job_timeout >= 1 else None
    last_beat = [0.0]

    def beat(done):
        # Keeps the Portal's timer for this job alive and tells it how far the transfer is.
        now = time.monotonic()
        if now - last_beat[0] < 5:
            return
        last_beat[0] = now
        try:
            post('progress', {'id': job['id'], 'stream': 'stderr', 'chunk': 'PORTAL-FS {}\n'.format(done)}, timeout=8)
        except Exception:
            pass

    op = request.get('op')
    base = {'root': request.get('root'), 'parent': request.get('parent', '')}
    if op == 'upload':
        size = request.get('size')
        if not isinstance(size, int) or isinstance(size, bool) or size < 0:
            raise ValueError('Invalid upload size')
        helper.fs(job['vmid'], dict(base, op='write', name=request.get('name'), expect=request.get('expect') or '', size=size),
                  emit=collected.append, source=portal_download(request.get('token'), size, beat), timeout=timeout or MAX_FS_SECONDS)
    elif op == 'download':
        names = request.get('names')
        size = None
        if request.get('kind') == 'file':
            if not isinstance(names, list) or len(names) != 1:
                raise ValueError('Invalid download')
            probe = []
            helper.fs(job['vmid'], dict(base, op='stat', names=names), emit=probe.append, timeout=60)
            found = re.search(r'^F ([0-9]+)$', probe[-1]['stdout'], re.MULTILINE) if probe and probe[-1]['exitCode'] == 0 else None
            if not found:
                return probe[-1] if probe and probe[-1]['exitCode'] != 0 else {'exitCode': 4, 'stdout': '', 'stderr': 'PORTAL:File not found'}
            size = int(found.group(1))
            limit = request.get('maxBytes')
            if isinstance(limit, int) and size > limit:
                return {'exitCode': 7, 'stdout': '', 'stderr': 'PORTAL:TOOLARGE'}
        upload = PortalUpload(request.get('token'), request.get('partBytes'), size, beat)
        if size is None:
            helper.fs(job['vmid'], dict(base, op='pack', format=request.get('format', 'tar.gz'), names=names),
                      emit=collected.append, sink=upload.write, timeout=timeout or MAX_FS_SECONDS)
        else:
            helper.fs(job['vmid'], dict(base, op='cat', name=names[0], size=size),
                      emit=collected.append, sink=upload.write, timeout=timeout or MAX_FS_SECONDS)
        if not collected:
            raise RuntimeError('Helper returned no result')
        outcome = collected[-1]
        # tar ends with 1 when a file changed while it was read; the archive is still usable.
        good = outcome['exitCode'] == 0 or (size is None and request.get('format', 'tar.gz') == 'tar.gz' and outcome['exitCode'] == 1 and not outcome['stderr'].strip())
        if good:
            try:
                upload.finish()
                outcome = {'exitCode': 0, 'stdout': str(upload.sent), 'stderr': ''}
            except Exception as error:
                outcome = {'exitCode': 1, 'stdout': '', 'stderr': 'The download to the Portal was interrupted: ' + explain(error)}
        elif size is None and outcome['exitCode'] not in (3, 4, 12) and not outcome['stderr'].startswith('The '):
            outcome = {'exitCode': 9, 'stdout': '', 'stderr': 'PORTAL:PACKFAIL'}
        return outcome
    else:
        helper.fs(job['vmid'], request, emit=collected.append, timeout=min(timeout or 120, 890))
    if not collected:
        raise RuntimeError('Helper returned no result')
    return collected[-1]


def execute_node_patch(job):
    # 1.5.0: install the pending updates of this Proxmox node itself.
    if not ALLOW_NODE_PATCH:
        return {'id': job['id'], 'exitCode': 3, 'stdout': '',
                'stderr': 'Installing node updates from the Portal is disabled on this node (TIKS_ALLOW_NODE_PATCH=0)'}
    if not NODE_PATCH_LOCK.acquire(blocking=False):
        return {'id': job['id'], 'exitCode': 4, 'stdout': '', 'stderr': 'Node updates are already being installed'}
    try:
        # apt runs in its own transient systemd unit: if this agent restarts (for example an
        # agent update), the installation still finishes instead of being killed half way.
        repair = NODE_APT_REPAIR and job.get('command') != 'no-repair'
        command = ['/bin/sh', '-c', node_patch_script(repair)]
        if shutil.which('systemd-run'):
            command = ['systemd-run', '--quiet', '--collect', '--wait', '--pipe',
                       '--unit=portal-node-patch-{}'.format(job['id'][:12])] + command
        process = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        collected = []
        started = time.monotonic()
        pending = []
        last_sent = time.monotonic()
        def flush():
            if not pending:
                return
            chunk = ''.join(pending)[-16000:]
            del pending[:]
            try:
                post('progress', {'id': job['id'], 'stream': 'stdout', 'chunk': chunk}, timeout=8)
            except Exception:
                # Live output is best-effort; it also keeps the job alive in the Portal.
                pass
        for line in process.stdout:
            collected.append(line)
            pending.append(line)
            if time.monotonic() - last_sent >= 3 or sum(len(item) for item in pending) > 8000:
                flush()
                last_sent = time.monotonic()
            if time.monotonic() - started > NODE_PATCH_SECONDS:
                process.kill()
                collected.append('Stopped waiting after two hours; the installation may still run on the node (systemctl status portal-node-patch-*)\n')
                break
        flush()
        code = process.wait()
        output = ''.join(collected)[-60000:]
        return {'id': job['id'], 'exitCode': int(code), 'stdout': output, 'stderr': ''}
    finally:
        NODE_PATCH_LOCK.release()


def execute_template_send(job):
    """1.8.4: sends one CT archive or ISO image of this node to the Portal, which uploads it to
    other nodes through the Proxmox API (template copy). Only files in a template folder of a
    Proxmox storage (template/cache or template/iso) can be read; the path comes from pvesm."""
    import hashlib
    try:
        request = json.loads(job.get('command') or '')
    except ValueError:
        request = None
    volid = request.get('volid') if isinstance(request, dict) else None
    if not isinstance(volid, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,63}:(vztmpl|iso)/[A-Za-z0-9][A-Za-z0-9._+-]{0,200}', volid):
        return {'id': job['id'], 'exitCode': 2, 'stdout': '', 'stderr': 'PORTAL:Invalid template volume'}
    try:
        located = subprocess.run(['pvesm', 'path', volid], capture_output=True, text=True, timeout=60)
    except (OSError, subprocess.SubprocessError) as error:
        return {'id': job['id'], 'exitCode': 3, 'stdout': '', 'stderr': 'PORTAL:pvesm failed: {}'.format(error)}
    real = os.path.realpath(located.stdout.strip()) if located.returncode == 0 else ''
    if not real or not re.search(r'/template/(cache|iso)/[^/]+$', real) or not os.path.isfile(real):
        return {'id': job['id'], 'exitCode': 4, 'stdout': '', 'stderr': 'PORTAL:Template file not found on this node'}
    size = os.path.getsize(real)
    last_beat = [0.0]

    def beat(done):
        now = time.monotonic()
        if now - last_beat[0] < 5:
            return
        last_beat[0] = now
        try:
            post('progress', {'id': job['id'], 'stream': 'stderr', 'chunk': 'PORTAL-FS {}\n'.format(done)}, timeout=8)
        except Exception:
            pass
    digest = hashlib.sha256()
    try:
        upload = PortalUpload(request.get('token'), request.get('partBytes'), size, beat)
        with open(real, 'rb') as handle:
            while True:
                chunk = handle.read(1024 * 1024)
                if not chunk:
                    break
                digest.update(chunk)
                upload.write(chunk)
        upload.finish()
    except Exception as error:
        return {'id': job['id'], 'exitCode': 5, 'stdout': '', 'stderr': 'PORTAL:The file could not be sent to the Portal: {}'.format(explain(error))}
    return {'id': job['id'], 'exitCode': 0, 'stdout': '{} {}'.format(size, digest.hexdigest()), 'stderr': ''}


# 1.9.0: node backups. The Portal may ask this node to back up its own system disk to a Proxmox Backup
# Server, to list and read files of such a backup and to restore files. Everything is a fixed operation:
# the Portal sends a small JSON request (target, namespace, token, optional key), this agent checks every
# value and builds the command line itself. Nothing from the Portal reaches a shell. The token and the key
# are never stored on the node: the token lives in the environment of the client process, the key in a file
# in /run (memory) that is removed when the operation ends. A node can refuse with TIKS_ALLOW_NODE_BACKUP=0,
# restores alone with TIKS_ALLOW_NODE_RESTORE=0.
ALLOW_NODE_BACKUP = env('ALLOW_NODE_BACKUP', '1').strip() != '0'
ALLOW_NODE_RESTORE = env('ALLOW_NODE_RESTORE', '1').strip() != '0'
MAX_NODE_BACKUP_REQUEST = 8000
NODE_BACKUP_SECONDS = 6 * 60 * 60
NODE_BACKUP_LOCK = threading.Lock()
NODE_BACKUP_ROOT = '/'  # always the real root; only the tests of the package point it somewhere else
NODE_BACKUP_RESTORE_DIR = '/root/upc-restore'
NODE_BACKUP_CLIENT = 'proxmox-backup-client'
NODE_BACKUP_READ_LIMIT = 512 * 1024  # the answer travels as JSON, the Portal accepts 1 MB
NODE_BACKUP_LIST_LIMIT = 3000
# Never part of a node backup: data of guests, Ceph daemons (OSD data and the monitor database are never
# backed up and never restored), caches and temporary files.
NODE_BACKUP_EXCLUDES = (
    '/tmp/*', '/var/tmp/*', '/var/cache/apt/archives/*', '/var/lib/apt/lists/*', '/var/log/journal/*',
    '/var/lib/ceph/osd/*', '/var/lib/ceph/mon/*', '/var/lib/lxcfs/*', '/var/lib/systemd/coredump/*',
    '/root/upc-restore/*', '/lost+found', '/swap.img', '/swapfile',
)
# "At the original place" is limited to configuration and own files. Everything else (system programs,
# /boot, the cluster file system /etc/pve, Ceph) can only be restored into the restore folder.
NODE_RESTORE_ORIGINAL_ROOTS = ('/etc', '/root', '/home', '/usr/local', '/opt', '/srv', '/var/spool/cron')
NODE_RESTORE_ORIGINAL_BLOCKED = ('/etc/pve', '/etc/ceph', '/root/upc-restore')
NODE_RESTORE_ORIGINAL_MAX_FILES = 500


class NodeBackupError(Exception):
    def __init__(self, message, code=2):
        super().__init__(message)
        self.code = code


def nb_fail(message, code=2):
    raise NodeBackupError(message, code)


def nb_request(job):
    try:
        request = json.loads(job.get('command') or '')
    except ValueError:
        request = None
    if not isinstance(request, dict) or request.get('op') not in ('probe', 'keygen', 'backup', 'list', 'read', 'restore', 'test'):
        nb_fail('Invalid node backup request')
    return request


def nb_target(request, needed=True):
    """Checks repository, namespace, fingerprint and token; returns the environment of the client."""
    repository = request.get('repository')
    if repository is None and not needed:
        return None
    if (not isinstance(repository, str) or len(repository) > 300 or not re.fullmatch(
            r'[A-Za-z0-9._-]+@[A-Za-z0-9._-]+![A-Za-z0-9._-]+@(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:]+\])(?::[0-9]{1,5})?:[A-Za-z0-9._-]{1,64}', repository)):
        nb_fail('Invalid Backup Server target')
    namespace = request.get('ns')
    if not isinstance(namespace, str) or not re.fullmatch(r'upc-nodes(?:/[A-Za-z0-9_-]{1,32}){0,2}', namespace):
        nb_fail('Invalid namespace')
    fingerprint = request.get('fingerprint') or ''
    if not isinstance(fingerprint, str) or (fingerprint and not re.fullmatch(r'(?:[0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2}', fingerprint)):
        nb_fail('Invalid certificate fingerprint')
    secret = request.get('secret')
    if not isinstance(secret, str) or not 8 <= len(secret) <= 200 or not re.fullmatch(r'[\x21-\x7e]+', secret):
        nb_fail('Invalid token')
    environment = {'PATH': os.environ.get('PATH') or '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
                   'HOME': '/root', 'LANG': 'C', 'LC_ALL': 'C',
                   'PBS_REPOSITORY': repository, 'PBS_PASSWORD': secret}
    if fingerprint:
        environment['PBS_FINGERPRINT'] = fingerprint.lower()
    return {'env': environment, 'ns': namespace}


def nb_key_text(request):
    key = request.get('key')
    if key in (None, ''):
        return None
    if not isinstance(key, str) or len(key) > 4000:
        nb_fail('Invalid encryption key')
    try:
        parsed = json.loads(key)
    except ValueError:
        parsed = None
    if not isinstance(parsed, dict) or not isinstance(parsed.get('data'), str):
        nb_fail('Invalid encryption key')
    return key


def nb_snapshot(request):
    stamp = request.get('time')
    if not isinstance(stamp, int) or not 1000000000 <= stamp <= 99999999999:
        nb_fail('Invalid backup time')
    return 'host/{}/{}'.format(NODE, time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(stamp)))


def nb_path(value, allow_root=False):
    if (not isinstance(value, str) or not value.startswith('/') or len(value) > 1024 or '\x00' in value or '\n' in value or '\r' in value
            or os.path.normpath(value) != value or (value == '/' and not allow_root)):
        nb_fail('Invalid path')
    return value


class NodeBackupWork:
    """Private folder in /run (memory) for the key file and small temporary data; always removed."""

    def __init__(self, job, key_text=None):
        base = '/run' if os.path.isdir('/run') and os.access('/run', os.W_OK) else None
        import tempfile
        self.dir = tempfile.mkdtemp(prefix='upc-node-backup-', dir=base)
        os.chmod(self.dir, 0o700)
        self.keyfile = None
        if key_text:
            self.keyfile = os.path.join(self.dir, 'key')
            descriptor = os.open(self.keyfile, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            with os.fdopen(descriptor, 'w') as handle:
                handle.write(key_text)

    def key_arguments(self):
        return ['--keyfile', self.keyfile] if self.keyfile else ['--crypt-mode', 'none']

    def close(self):
        shutil.rmtree(self.dir, ignore_errors=True)


def nb_client_version(environment=None):
    try:
        done = subprocess.run([NODE_BACKUP_CLIENT, 'version'], capture_output=True, text=True, timeout=20, stdin=subprocess.DEVNULL,
                              env={'PATH': (environment or os.environ).get('PATH', '/usr/sbin:/usr/bin:/sbin:/bin'), 'HOME': '/root', 'LANG': 'C'})
    except (OSError, subprocess.SubprocessError):
        return None
    found = re.search(r'client version:\s*([0-9]+(?:\.[0-9]+){1,2})', done.stdout or '')
    return found.group(1) if found else None


def nb_version_tuple(text):
    try:
        parts = [int(part) for part in str(text).split('.')[:3]]
    except ValueError:
        return (0, 0, 0)
    return tuple(parts + [0] * (3 - len(parts)))


def nb_run(arguments, environment, timeout=600):
    try:
        done = subprocess.run([NODE_BACKUP_CLIENT] + arguments, capture_output=True, text=True, timeout=timeout,
                              stdin=subprocess.DEVNULL, env=environment)
    except subprocess.TimeoutExpired:
        nb_fail('The backup client did not answer in time', 5)
    except OSError as error:
        nb_fail('The backup client could not be started: {}'.format(error), 5)
    return done


def nb_error_text(done):
    text = ((done.stderr or '') + '\n' + (done.stdout or '')).strip().splitlines()
    return (text[-1] if text else 'exit code {}'.format(done.returncode))[:400]


def nb_storage_dirs():
    """Folders of Proxmox storages of the type dir on the system disk: guest data, never part of a node backup."""
    found = []
    try:
        with open('/etc/pve/storage.cfg', 'r', encoding='utf-8', errors='replace') as handle:
            current = None
            for line in handle:
                head = re.match(r'^([a-z]+):\s*(\S+)', line)
                if head:
                    current = head.group(1)
                    continue
                entry = re.match(r'^\s+path\s+(\S+)', line)
                if entry and current == 'dir':
                    path = os.path.normpath(entry.group(1))
                    if path.startswith('/') and path != '/' and re.fullmatch(r'[A-Za-z0-9/._+-]+', path):
                        found.append(path)
    except OSError:
        pass
    if '/var/lib/vz' not in found:
        found.append('/var/lib/vz')
    return found


def nb_collect_facts(folder):
    """Node profile: what a rebuild needs to know (versions, disks, partitions, file systems, boot, network)."""
    os.makedirs(folder, exist_ok=True)

    def keep(name, command, timeout=25):
        if not shutil.which(command[0]):
            return
        try:
            done = subprocess.run(command, capture_output=True, text=True, timeout=timeout, stdin=subprocess.DEVNULL)
        except (OSError, subprocess.SubprocessError):
            return
        text = done.stdout if done.returncode == 0 else (done.stdout or '') + (done.stderr or '')
        if text.strip():
            with open(os.path.join(folder, name), 'w', encoding='utf-8') as handle:
                handle.write(text[:2000000])
    keep('pveversion.txt', ['pveversion', '-v'])
    keep('uname.txt', ['uname', '-a'])
    keep('hostname.txt', ['hostname', '-f'])
    keep('lsblk.json', ['lsblk', '-J', '-b', '-o', 'NAME,TYPE,SIZE,FSTYPE,UUID,PARTUUID,PARTTYPE,LABEL,MOUNTPOINT,MODEL,SERIAL,PKNAME'])
    keep('findmnt.txt', ['findmnt', '--real', '-o', 'TARGET,SOURCE,FSTYPE,OPTIONS'])
    keep('blkid.txt', ['blkid'])
    keep('pvs.txt', ['pvs', '--units', 'b'])
    keep('vgs.txt', ['vgs', '--units', 'b'])
    keep('lvs.txt', ['lvs', '--units', 'b', '-a'])
    keep('zpool-status.txt', ['zpool', 'status', '-P'])
    keep('zpool-list.txt', ['zpool', 'list', '-v', '-p'])
    keep('zfs-list.txt', ['zfs', 'list', '-p', '-o', 'name,used,avail,refer,mountpoint,canmount'])
    keep('ip-address.json', ['ip', '-j', 'address'])
    keep('ip-route.json', ['ip', '-j', 'route'])
    keep('efibootmgr.txt', ['efibootmgr', '-v'])
    keep('proxmox-boot-tool.txt', ['proxmox-boot-tool', 'status'])
    keep('pvecm-status.txt', ['pvecm', 'status'], 15)
    keep('ceph-status.txt', ['ceph', '-s', '--connect-timeout', '8'], 15)
    keep('ceph-osd-tree.txt', ['ceph', 'osd', 'tree', '--connect-timeout', '8'], 15)
    try:
        disks = [item.get('name') for item in json.load(open(os.path.join(folder, 'lsblk.json'))).get('blockdevices', []) if item.get('type') == 'disk']
    except (OSError, ValueError, AttributeError):
        disks = []
    for disk in disks[:16]:
        if isinstance(disk, str) and re.fullmatch(r'[A-Za-z0-9]+', disk):
            keep('sfdisk-{}.dump'.format(disk), ['sfdisk', '--dump', '/dev/' + disk])
    with open(os.path.join(folder, 'profile.json'), 'w', encoding='utf-8') as handle:
        json.dump({'node': NODE, 'created': int(time.time()), 'agent': CONNECTOR_VERSION,
                   'efi': os.path.isdir('/sys/firmware/efi'), 'files': sorted(os.listdir(folder))}, handle)


def nb_backup(job, request, target):
    key_text = nb_key_text(request)
    include_vz = request.get('includeVz') is True
    version = nb_client_version(target['env'])
    if not version:
        nb_fail('proxmox-backup-client is not installed on this node (apt install proxmox-backup-client)', 6)
    work = NodeBackupWork(job, key_text)
    try:
        facts = os.path.join(work.dir, 'facts')
        nb_collect_facts(facts)
        root = NODE_BACKUP_ROOT
        arguments = ['backup', 'root.pxar:' + root, 'facts.pxar:' + facts, '--backup-type', 'host', '--backup-id', NODE, '--ns', target['ns']]
        for mount in ('/etc/pve', '/boot/efi'):
            real = os.path.join(root, mount.lstrip('/')) if root != '/' else mount
            if os.path.ismount(real) or (root != '/' and os.path.isdir(real)):
                arguments += ['--include-dev', real]
        excludes = list(NODE_BACKUP_EXCLUDES)
        for folder in nb_storage_dirs():
            if include_vz:
                excludes += [folder + '/images/*', folder + '/dump/*', folder + '/private/*']
            else:
                excludes.append(folder + '/*')
        for pattern in excludes:
            arguments += ['--exclude', pattern]
        if nb_version_tuple(version) >= (3, 3, 0) and request.get('mode') != 'legacy':
            arguments += ['--change-detection-mode', 'metadata']
        arguments += work.key_arguments()
        command = [NODE_BACKUP_CLIENT] + arguments
        if shutil.which('ionice'):
            command = ['ionice', '-c', '3'] + command
        if shutil.which('nice'):
            command = ['nice', '-n', '15'] + command
        process = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=target['env'])
        collected = ['Node backup of {} with proxmox-backup-client {}\n'.format(NODE, version)]
        pending = list(collected)
        started = last_sent = time.monotonic()

        def flush():
            if not pending:
                return
            chunk = ''.join(pending)[-16000:]
            del pending[:]
            try:
                post('progress', {'id': job['id'], 'stream': 'stdout', 'chunk': chunk}, timeout=8)
            except Exception:
                pass
        for line in process.stdout:
            collected.append(line)
            pending.append(line)
            if time.monotonic() - last_sent >= 3 or sum(len(item) for item in pending) > 8000:
                flush()
                last_sent = time.monotonic()
            if time.monotonic() - started > NODE_BACKUP_SECONDS:
                process.kill()
                collected.append('Stopped after six hours\n')
                break
        flush()
        code = process.wait()
        return {'id': job['id'], 'exitCode': int(code), 'stdout': ''.join(collected)[-60000:], 'stderr': ''}
    finally:
        work.close()


def nb_archive(request):
    archive = request.get('archive') or 'root'
    if archive not in ('root', 'facts'):
        nb_fail('Invalid archive')
    return archive


def nb_catalog(target, work, snapshot, archive='root'):
    """Reads the whole catalog of one backup and yields (kind, path, size, mtime) of the system archive."""
    command = [NODE_BACKUP_CLIENT, 'catalog', 'dump', snapshot, '--ns', target['ns']] + (['--keyfile', work.keyfile] if work.keyfile else [])
    try:
        process = subprocess.Popen(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors='replace', env=target['env'])
    except OSError as error:
        nb_fail('The backup client could not be started: {}'.format(error), 5)
    tail = []
    seen = False
    try:
        for line in process.stdout:
            found = re.match(r'^(\S) "\./' + archive + r'\.m?pxar\.didx(/.*)?"(?: (\d+) (\S+))?\s*$', line)
            if not found:
                tail.append(line.strip())
                del tail[:-3]
                continue
            seen = True
            path = found.group(2) or '/'
            if '\\' in path:
                try:
                    path = json.loads('"' + path + '"')
                except ValueError:
                    pass
            yield found.group(1), path, int(found.group(3)) if found.group(3) else None, found.group(4)
    finally:
        if process.poll() is None:
            process.kill()
        process.wait()
    if not seen:
        nb_fail('The backup could not be read: {}'.format((tail[-1] if tail else 'no catalog')[:300]), 7)


def nb_list(job, request, target):
    snapshot = nb_snapshot(request)
    folder = nb_path(request.get('dir') or '/', allow_root=True)
    prefix = folder if folder.endswith('/') else folder + '/'
    work = NodeBackupWork(job, nb_key_text(request))
    try:
        entries = []
        more = False
        for kind, path, size, mtime in nb_catalog(target, work, snapshot, nb_archive(request)):
            if not path.startswith(prefix) or '/' in path[len(prefix):] or path == folder:
                continue
            if len(entries) >= NODE_BACKUP_LIST_LIMIT:
                more = True
                break
            entries.append({'name': path[len(prefix):], 'type': kind, 'size': size, 'mtime': mtime})
        return {'id': job['id'], 'exitCode': 0, 'stdout': json.dumps({'dir': folder, 'entries': entries, 'more': more}), 'stderr': ''}
    finally:
        work.close()


def nb_restore_into(target, work, snapshot, destination, patterns, archive='root'):
    arguments = ['restore', snapshot, archive + '.pxar', destination, '--ns', target['ns'], '--allow-existing-dirs', 'true']
    for pattern in patterns:
        arguments += ['--pattern', pattern]
    arguments += ['--keyfile', work.keyfile] if work.keyfile else ['--crypt-mode', 'none']
    return nb_run(arguments, target['env'], timeout=3600)


def nb_read(job, request, target):
    snapshot = nb_snapshot(request)
    path = nb_path(request.get('path'))
    work = NodeBackupWork(job, nb_key_text(request))
    try:
        entry = None
        archive = nb_archive(request)
        for kind, name, size, mtime in nb_catalog(target, work, snapshot, archive):
            if name == path:
                entry = (kind, size)
                break
        if not entry:
            nb_fail('The file is not part of this backup', 8)
        if entry[0] != 'f':
            nb_fail('Only single files can be loaded this way', 8)
        if (entry[1] or 0) > NODE_BACKUP_READ_LIMIT:
            nb_fail('The file is larger than 500 KB. Restore it to the node instead.', 8)
        stage = os.path.join(work.dir, 'read')
        os.makedirs(stage)
        done = nb_restore_into(target, work, snapshot, stage, [path], archive)
        real = os.path.join(stage, path.lstrip('/'))
        if done.returncode != 0 or not os.path.isfile(real) or os.path.islink(real):
            nb_fail('The file could not be read from the backup: {}'.format(nb_error_text(done)), 7)
        if os.path.getsize(real) > NODE_BACKUP_READ_LIMIT:
            nb_fail('The file is larger than 500 KB. Restore it to the node instead.', 8)
        with open(real, 'rb') as handle:
            data = handle.read()
        return {'id': job['id'], 'exitCode': 0, 'stdout': json.dumps({'path': path, 'size': len(data), 'data': base64.b64encode(data).decode('ascii')}), 'stderr': ''}
    finally:
        work.close()


def nb_original_allowed(path):
    if any(path == blocked or path.startswith(blocked + '/') for blocked in NODE_RESTORE_ORIGINAL_BLOCKED):
        return False
    return any(path.startswith(root + '/') for root in NODE_RESTORE_ORIGINAL_ROOTS)


def nb_put_back(stage, path, report):
    """Copies one restored file or link to its original place; the file that is there is kept as .upc-bak."""
    source = os.path.join(stage, path.lstrip('/'))
    if os.path.isdir(source) and not os.path.islink(source):
        return
    if not os.path.lexists(source):
        return
    if not nb_original_allowed(path):
        report.append('skipped (only in the restore folder): ' + path)
        return
    parent = os.path.dirname(path)
    if not os.path.isdir(parent):
        staged_parent = os.path.dirname(source)
        os.makedirs(parent, exist_ok=True)
        try:
            shutil.copystat(staged_parent, parent)
            info = os.lstat(staged_parent)
            os.chown(parent, info.st_uid, info.st_gid)
        except OSError:
            pass
    if os.path.isdir(path) and not os.path.islink(path):
        report.append('skipped (a folder is in the way): ' + path)
        return
    fresh = path + '.upc-new'
    done = subprocess.run(['cp', '-a', '--remove-destination', '--', source, fresh], capture_output=True, text=True, timeout=600, stdin=subprocess.DEVNULL)
    if done.returncode != 0:
        nb_fail('Could not write {}: {}'.format(path, (done.stderr or '').strip()[:200]), 9)
    if os.path.lexists(path):
        kept = subprocess.run(['cp', '-a', '--remove-destination', '--', path, path + '.upc-bak'], capture_output=True, text=True, timeout=600, stdin=subprocess.DEVNULL)
        if kept.returncode != 0:
            os.unlink(fresh)
            nb_fail('Could not keep the existing file {}: {}'.format(path, (kept.stderr or '').strip()[:200]), 9)
        report.append('replaced, old file kept as {}.upc-bak: {}'.format(os.path.basename(path), path))
    else:
        report.append('created: ' + path)
    os.replace(fresh, path)


def nb_restore(job, request, target, test=False):
    if not ALLOW_NODE_RESTORE:
        nb_fail('Restoring files from the Portal is disabled on this node (TIKS_ALLOW_NODE_RESTORE=0)', 3)
    snapshot = nb_snapshot(request)
    work = NodeBackupWork(job, nb_key_text(request))
    try:
        if test:
            # Proves that the backup can be read with this key: one small file of /etc is restored into memory.
            sample = None
            for kind, name, size, _mtime in nb_catalog(target, work, snapshot):
                if kind == 'f' and name.startswith('/etc/') and 0 < (size or 0) <= 65536:
                    sample = name
                    break
            if not sample:
                nb_fail('Restore test failed: the backup holds no file below /etc', 7)
            stage = os.path.join(work.dir, 'test')
            os.makedirs(stage)
            done = nb_restore_into(target, work, snapshot, stage, [sample])
            real = os.path.join(stage, sample.lstrip('/'))
            if done.returncode != 0 or not os.path.isfile(real) or os.path.getsize(real) == 0:
                nb_fail('Restore test failed: {}'.format(nb_error_text(done)), 7)
            return {'id': job['id'], 'exitCode': 0, 'stdout': json.dumps({'ok': True, 'file': sample}), 'stderr': ''}
        paths = request.get('paths')
        if not isinstance(paths, list) or not 1 <= len(paths) <= 50:
            nb_fail('Choose between 1 and 50 files or folders')
        paths = [nb_path(item) for item in paths]
        original = request.get('where') == 'original'
        if request.get('where') not in ('folder', 'original'):
            nb_fail('Invalid restore target')
        if original:
            refused = [item for item in paths if not nb_original_allowed(item)]
            if refused:
                nb_fail('This can only be restored into the restore folder: {}'.format(', '.join(refused[:5])), 8)
        stamp = time.strftime('%Y-%m-%d_%H%M%S', time.gmtime(request['time']))
        folder = os.path.join(NODE_BACKUP_RESTORE_DIR, '{}_{}'.format(stamp, job['id'][:8]))
        os.makedirs(folder, mode=0o700, exist_ok=True)
        os.chmod(NODE_BACKUP_RESTORE_DIR, 0o700)
        done = nb_restore_into(target, work, snapshot, folder, paths)
        if done.returncode != 0:
            nb_fail('Restore failed: {}'.format(nb_error_text(done)), 7)
        missing = [item for item in paths if not os.path.lexists(os.path.join(folder, item.lstrip('/')))]
        if len(missing) == len(paths):
            nb_fail('Nothing was restored; the chosen paths are not part of this backup', 8)
        report = ['Restored into {}'.format(folder)] + ['not in this backup: ' + item for item in missing]
        if original:
            todo = []
            for item in paths:
                real = os.path.join(folder, item.lstrip('/'))
                if os.path.isdir(real) and not os.path.islink(real):
                    for base, _dirs, files in os.walk(real):
                        for name in files:
                            todo.append('/' + os.path.relpath(os.path.join(base, name), folder))
                elif os.path.lexists(real):
                    todo.append(item)
            if len(todo) > NODE_RESTORE_ORIGINAL_MAX_FILES:
                nb_fail('More than {} files: they stay in {} and are not copied to the original place'.format(NODE_RESTORE_ORIGINAL_MAX_FILES, folder), 8)
            for item in sorted(todo):
                nb_put_back(folder, item, report)
        return {'id': job['id'], 'exitCode': 0, 'stdout': json.dumps({'folder': folder, 'original': original, 'report': report[:600]}), 'stderr': ''}
    finally:
        work.close()


def nb_probe(job, request):
    version = nb_client_version()
    answer = {'client': version, 'allowBackup': ALLOW_NODE_BACKUP, 'allowRestore': ALLOW_NODE_RESTORE}
    target = nb_target(request, needed=False)
    if target and version:
        done = nb_run(['snapshot', 'list', '--ns', target['ns'], '--output-format', 'json'], target['env'], timeout=60)
        answer['reachable'] = done.returncode == 0
        if done.returncode != 0:
            answer['error'] = nb_error_text(done)
    return {'id': job['id'], 'exitCode': 0, 'stdout': json.dumps(answer), 'stderr': ''}


def nb_keygen(job):
    if not nb_client_version():
        nb_fail('proxmox-backup-client is not installed on this node (apt install proxmox-backup-client)', 6)
    work = NodeBackupWork(job)
    try:
        path = os.path.join(work.dir, 'new-key')
        done = nb_run(['key', 'create', path, '--kdf', 'none'], {'PATH': os.environ.get('PATH') or '/usr/sbin:/usr/bin:/sbin:/bin', 'HOME': work.dir, 'LANG': 'C'}, timeout=60)
        if done.returncode != 0 or not os.path.isfile(path):
            nb_fail('The key could not be created: {}'.format(nb_error_text(done)), 7)
        with open(path, 'r', encoding='utf-8') as handle:
            text = handle.read()
        return {'id': job['id'], 'exitCode': 0, 'stdout': text, 'stderr': ''}
    finally:
        work.close()


def execute_node_backup(job):
    try:
        if not ALLOW_NODE_BACKUP:
            nb_fail('Node backups from the Portal are disabled on this node (TIKS_ALLOW_NODE_BACKUP=0)', 3)
        request = nb_request(job)
        operation = request['op']
        if operation == 'probe':
            return nb_probe(job, request)
        if operation == 'keygen':
            return nb_keygen(job)
        target = nb_target(request)
        if operation in ('list', 'read'):
            return nb_list(job, request, target) if operation == 'list' else nb_read(job, request, target)
        if not NODE_BACKUP_LOCK.acquire(blocking=False):
            nb_fail('A node backup or restore is already running on this node', 4)
        try:
            if operation == 'backup':
                return nb_backup(job, request, target)
            return nb_restore(job, request, target, test=operation == 'test')
        finally:
            NODE_BACKUP_LOCK.release()
    except NodeBackupError as error:
        return {'id': job['id'], 'exitCode': error.code, 'stdout': '', 'stderr': 'PORTAL:' + str(error)}
    except Exception as error:
        return {'id': job['id'], 'exitCode': 1, 'stdout': '', 'stderr': 'PORTAL:Node backup failed: {}'.format(str(error)[:300])}


def execute(helper, job):
    action = job.get('action') if isinstance(job, dict) else None
    if (action == 'node_backup' and isinstance(job, dict) and re.fullmatch(r'[a-f0-9]{40}', str(job.get('id', '')))
            and job.get('node') == NODE and isinstance(job.get('command'), str) and len(job['command']) <= MAX_NODE_BACKUP_REQUEST):
        return execute_node_backup(job)
    if (action == 'node_template_send' and isinstance(job, dict) and re.fullmatch(r'[a-f0-9]{40}', str(job.get('id', '')))
            and job.get('node') == NODE and isinstance(job.get('command'), str) and len(job['command']) <= 2000):
        return execute_template_send(job)
    if (action == 'node_patch' and isinstance(job, dict) and re.fullmatch(r'[a-f0-9]{40}', str(job.get('id', '')))
            and job.get('node') == NODE):
        return execute_node_patch(job)
    limit = MAX_TASK_SCRIPT if action == 'lxc_task' else (MAX_FS_REQUEST if action == 'lxc_fs' else 2000)
    if (not isinstance(job, dict) or not re.fullmatch(r'[a-f0-9]{40}', str(job.get('id', '')))
            or job.get('node') != NODE or not isinstance(job.get('vmid'), int)
            or not isinstance(job.get('command'), str) or len(job['command']) > limit):
        raise ValueError('Invalid or misrouted agent job')
    task_timeout = None
    if action == 'lxc_fs':
        outcome = execute_fs(helper, job)
        return {'id': job['id'], 'exitCode': outcome['exitCode'], 'stdout': outcome['stdout'], 'stderr': outcome['stderr']}
    if action == 'lxc_task':
        # 1.3.0: scheduled task (updates or own script) with its own run time limit.
        if not helper_at_least(helper, (1, 3, 0)):
            raise ValueError('Helper too old for tasks')
        task_timeout = job.get('timeout')
        if not isinstance(task_timeout, int) or not 60 <= task_timeout <= MAX_TASK_SECONDS:
            task_timeout = MAX_TASK_SECONDS
        original = 'task {} {}'.format(job['vmid'], base64.b64encode(job['command'].encode('utf-8')).decode('ascii'))
    elif action == 'lxc_patch':
        # 1.7.0: container updates, fixed scripts of the helper (check or install).
        if not helper_at_least(helper, (1, 7, 0)):
            raise ValueError('Helper too old for container updates')
        if job['command'] not in ('check', 'install'):
            raise ValueError('Invalid container update mode')
        task_timeout = job.get('timeout')
        if not isinstance(task_timeout, int) or not 60 <= task_timeout <= MAX_TASK_SECONDS:
            task_timeout = MAX_TASK_SECONDS
        original = 'lxcpatch {} {}'.format(job['vmid'], job['command'])
    elif action == 'lxc_docker_features':
        # Fixed node-side action (1.1.0): enable nesting+keyctl on the eligible LXC.
        original = 'features {}'.format(job['vmid'])
    elif action is not None:
        raise ValueError('Unknown agent job action')
    else:
        original = 'run {} {}'.format(job['vmid'], base64.b64encode(job['command'].encode('utf-8')).decode('ascii'))
    output = io.StringIO()
    def progress(stream, chunk):
        if not chunk:
            return
        try:
            post('progress', {'id': job['id'], 'stream': stream, 'chunk': chunk[:16000]}, timeout=8)
        except Exception:
            # Live output is best-effort. Never make a container command fail because
            # the UI stream was temporarily unavailable.
            pass
    if helper_supports_emit(helper):
        collected = []
        job_timeout = job.get('timeout')
        if task_timeout:
            helper.main(original, progress=progress, emit=collected.append, timeout=task_timeout)
        elif helper_supports_timeout(helper) and isinstance(job_timeout, int) and 1 <= job_timeout <= 900:
            helper.main(original, progress=progress, emit=collected.append, timeout=job_timeout)
        else:
            helper.main(original, progress=progress, emit=collected.append)
        if not collected:
            raise RuntimeError('Helper returned no result')
        result = collected[-1]
    else:
        # Older helpers print their result to the process-wide stdout, so these
        # jobs must not overlap.
        with SEQUENTIAL_LOCK, contextlib.redirect_stdout(output):
            try:
                helper.main(original, progress=progress)
            except TypeError:
                # Backward compatibility with an older helper during rolling updates.
                helper.main(original)
        result = json.loads(output.getvalue())
    return {'id': job['id'], 'exitCode': result['exitCode'],
            'stdout': result['stdout'], 'stderr': result['stderr']}



def helper_at_least(helper, wanted):
    try:
        parts = [int(part) for part in str(getattr(helper, 'HELPER_VERSION', '0')).split('.')[:3]]
        return tuple(parts + [0] * (3 - len(parts))) >= wanted
    except ValueError:
        return False


def helper_supports_timeout(helper):
    return helper_at_least(helper, (1, 2, 1))


def heartbeat_loop():
    # 1.2.4: long silent commands (image pulls, game server downloads) can fill
    # every worker slot. Without a poll the Portal marked the node offline and
    # refused all further commands. The heartbeat never claims a job.
    while True:
        time.sleep(10)
        if time.monotonic() - LAST_CONTACT[0] < 20:
            continue
        try:
            post('heartbeat', {}, timeout=8)
        except Exception as error:
            print('Portal agent: heartbeat failed: {}'.format(explain(error)), flush=True)


def helper_supports_emit(helper):
    try:
        parts = [int(part) for part in str(getattr(helper, 'HELPER_VERSION', '0')).split('.')[:2]]
        return tuple(parts + [0] * (2 - len(parts))) >= (1, 2)
    except ValueError:
        return False


def run_job(helper, job, slots):
    try:
        try:
            result = execute(helper, job)
        except Exception:
            result = {'id': job.get('id'), 'exitCode': 1, 'stdout': '',
                      'stderr': 'Node connector could not execute or validate this job'}
        # A command may have completed successfully even when the HTTPS result
        # response is briefly unavailable. Keep the finished result in memory and
        # retry reporting for up to about fifteen minutes.
        # This avoids losing the result and accidentally turning a successful,
        # long-running install into an ambiguous Portal timeout.
        for attempt in range(90):
            try:
                acknowledgement = post('result', result, timeout=8)
                if acknowledgement.get('accepted') is True:
                    break
                # HTTP succeeded but the Portal no longer knows this job (for
                # example after a Portal restart). Re-executing it would be unsafe.
                print('Portal agent: Portal no longer accepts completed job {}; not re-executing'.format(job.get('id')), flush=True)
                break
            except Exception as error:
                print('Portal agent: reporting failed (attempt {}): {}'.format(attempt + 1, explain(error)), flush=True)
                if attempt + 1 < 90:
                    time.sleep(2)
    finally:
        slots.release()


def apply_update(job):
    if (not isinstance(job, dict) or job.get('kind') != 'connector_update'
            or not re.fullmatch(r'[a-f0-9]{40}', str(job.get('id', '')))
            or job.get('node') != NODE or not isinstance(job.get('files'), dict)):
        raise ValueError('Invalid connector update job')

    # 1.0.4 deliberately does not replace its own executable from inside the
    # connector service. Some Proxmox/systemd environments allow the polling
    # process to receive the job but prevent/reject that in-process replacement.
    # Stage the verified files in /var/lib and let a separate transient systemd
    # unit perform the atomic replacement without inheriting connector-service
    # filesystem restrictions. The current connector waits for that unit to
    # finish, reports the result, then exits so Restart=always loads the new file.
    systemd_run = shutil.which('systemd-run')
    if not systemd_run:
        raise RuntimeError('systemd-run is required for connector self-update')

    # 1.6.0: files are replaced where this node keeps them (tiks or older buddy names).
    layout = install_layout()
    legacy = API_BASE[0] == LEGACY_API_BASE
    specs = {
        'helper': ('buddy-pct-exec.py' if legacy else 'tiks-pct-exec.py', layout['helper']),
        'connector': ('buddy-node-connector.py' if legacy else 'tiks-node-connector.py', layout['connector']),
    }
    import hashlib
    import tempfile

    # 1.8.2: the https portal URL first, then the fallback address. valid_fallback() accepts plain http
    # only for a private IP address; every file is checked against the SHA-256 of the job.
    sources = update_sources()
    if not sources:
        raise RuntimeError('No address for the update: the portal URL is not https and updates over the fallback address are off (TIKS_UPDATE_OVER_FALLBACK=0)')
    stage_root = '/var/lib/portal-tiks-update'
    os.makedirs(stage_root, mode=0o700, exist_ok=True)
    stage_dir = tempfile.mkdtemp(prefix=str(job['id'])[:12] + '-', dir=stage_root)
    os.chmod(stage_dir, 0o700)
    staged = {}
    try:
        for name, (public_name, destination) in specs.items():
            meta = job['files'].get(name) or {}
            expected = str(meta.get('sha256', '')).lower()
            if not re.fullmatch(r'[a-f0-9]{64}', expected):
                raise ValueError('Invalid update checksum')
            content = download_update_file(sources, public_name, expected, hashlib)
            source = os.path.join(stage_dir, public_name)
            with open(source, 'wb') as handle:
                handle.write(content)
                handle.flush()
                os.fsync(handle.fileno())
            os.chmod(source, 0o700)
            staged[name] = (source, destination)

        apply_script = os.path.join(stage_dir, 'apply-update.sh')
        helper_src, helper_dst = staged['helper']
        connector_src, connector_dst = staged['connector']
        script = """#!/bin/sh
set -eu
install -o root -g root -m 0755 {helper_src} {helper_dst}.new
mv -f {helper_dst}.new {helper_dst}
install -o root -g root -m 0755 {connector_src} {connector_dst}.new
mv -f {connector_dst}.new {connector_dst}
sync
""".format(
            helper_src=helper_src, helper_dst=helper_dst,
            connector_src=connector_src, connector_dst=connector_dst)
        with open(apply_script, 'w', encoding='utf-8') as handle:
            handle.write(script)
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(apply_script, 0o700)

        # A fresh unit name per attempt: a re-delivered job must never collide
        # with a unit left over from an earlier attempt.
        unit = 'portal-tiks-update-' + str(job['id'])[:12] + '-' + os.urandom(3).hex()
        completed = subprocess.run([
            systemd_run, '--quiet', '--wait', '--collect',
            '--unit=' + unit, '/bin/sh', apply_script
        ], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, timeout=90)
        if completed.returncode != 0:
            detail = (completed.stderr or completed.stdout or 'transient updater failed').strip()[-240:]
            raise RuntimeError('systemd updater failed: ' + detail)

        return {'id': job['id'], 'ok': True,
                'message': 'Connector files updated by transient systemd unit; restarting service'}
    finally:
        # The staged files are no longer needed after the transient unit returns.
        # Ignore cleanup errors; they must not turn a successful update into a failure.
        with contextlib.suppress(Exception):
            shutil.rmtree(stage_dir)

def main():
    if (not ROOT.startswith('https://') or not re.fullmatch(r'[1-9][0-9]{0,8}', CLUSTER)
            or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,62}', NODE)
            or NODE != os.uname().nodename.split('.')[0]
            or not re.fullmatch(r'[a-fA-F0-9]{64}', TOKEN) or os.geteuid() != 0):
        sys.exit('Portal agent: configure a verified HTTPS Portal URL, the local node name, cluster ID and node key; run as root')
    global HELPER_VERSION
    helper = importlib.machinery.SourceFileLoader('portal_tiks_helper', install_layout()['helper']).load_module()
    HELPER_VERSION = str(getattr(helper, 'HELPER_VERSION', 'unknown'))
    slots = threading.BoundedSemaphore(MAX_PARALLEL_JOBS)
    threading.Thread(target=heartbeat_loop, daemon=True).start()
    while True:
        # Only ask for a job when a worker slot is free.
        slots.acquire()
        handed_off = False
        try:
            response = post('poll', {})
            job = response.get('job')
            if not job:
                continue
            if job.get('kind') == 'connector_update':
                # Let running commands finish before files are replaced.
                drained = 1
                deadline = time.monotonic() + 900
                while drained < MAX_PARALLEL_JOBS and time.monotonic() < deadline:
                    if slots.acquire(timeout=5):
                        drained += 1
                restart = False
                try:
                    update_result = apply_update(job)
                    restart = True
                except Exception as error:
                    print('Portal agent: update failed: {}'.format(explain(error)), flush=True)
                    update_result = {'id': job.get('id'), 'ok': False, 'message': 'Connector update failed: ' + explain(error)[:300]}
                finally:
                    for _ in range(drained - 1):
                        slots.release()
                # A successful file replacement is verified by the next heartbeat,
                # so never keep the old connector alive for minutes only to report it.
                # The Portal can infer success after the restarted process reports the
                # new versions. Failed replacements get a few short reporting attempts.
                report_attempts = 1 if restart else 3
                for attempt in range(report_attempts):
                    try:
                        post('update-result', update_result, timeout=8)
                        break
                    except Exception as error:
                        print('Portal agent: update reporting failed (attempt {}): {}'.format(attempt + 1, explain(error)), flush=True)
                        if attempt + 1 < report_attempts:
                            time.sleep(2)
                if restart:
                    time.sleep(1)
                    return
                continue
            threading.Thread(target=run_job, args=(helper, job, slots), daemon=True).start()
            handed_off = True
        except Exception as error:
            print('Portal agent: portal unavailable or authentication failed: {}'.format(explain(error)), flush=True)
            time.sleep(10)
        finally:
            if not handed_off:
                slots.release()


if __name__ == '__main__':
    main()
