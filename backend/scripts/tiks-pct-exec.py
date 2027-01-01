#!/usr/bin/env python3
"""Install on a Proxmox node as root-owned /usr/local/sbin/portal-tiks-exec
(nodes installed before 1.6.0: /usr/local/sbin/portal-buddy-exec).

Use only as an SSH authorized_keys forced command with forwarding and PTY disabled.
Never accepts a node shell command: the guest ID is checked against a live
client-lxc tag and pct exec starts a separate process inside that container.

1.3.0: scheduled tasks ("task" request) for containers. Allowed for client-lxc
containers and, only when the node opted in with TIKS_ALLOW_MANAGED=1 (older nodes: BUDDY_ALLOW_MANAGED=1) in
/etc/portal-tiks-connector.env (older nodes: /etc/portal-buddy-connector.env), for containers tagged portal-managed. The
opt-in lives on the node on purpose: the Portal's API token can change tags,
so the tag alone is never enough.

1.4.0: file actions for the file manager ("fs" requests, only through the
connector, never over the SSH forced command). Every action is a fixed script
of this helper; the Portal only supplies values (root folder, relative paths,
names), and they reach the script as separate arguments, never as shell text.
The script checks every path against the root folder inside the container.
File content travels through stdin/stdout of `pct exec`, so the container
needs neither curl nor a route to the Portal.

1.7.0: updates of containers ("lxcpatch" requests, only through the connector). Two fixed
scripts of this helper: "check" lists the pending updates (apt or dnf), "install" installs
them. The Portal only chooses the container and check or install, never the commands.
Allowed for every running container unless the node says TIKS_ALLOW_LXC_PATCH=0.

1.7.1: no change in the helper itself; same version as the agent (fallback address of the Portal).
1.8.0: no change in the helper itself; same version as the agent (new portal address after a change of the domain).
1.8.1: container updates repair an interrupted dpkg run ("dpkg was interrupted, you must manually run
'dpkg --configure -a'") before the installation and once more after a failed one: dpkg --configure -a
(existing config files are kept), then apt-get -f install without removing packages. Waits up to ten
minutes for the apt lock. The check reports such a container (PM_DPKG_BROKEN). Live output keeps
umlauts that fall on the border of two chunks.
1.8.2: no change in the helper itself; same version as the agent (self-updates also over the fallback address).
1.8.4: no change in the helper itself; same version as the agent (template copies between nodes).
1.9.0: no change in the helper itself; same version as the agent (node backups).
1.8.3: no change in the helper itself; same version as the agent (redirects count as not reachable).
1.9.1: no change in the helper itself; same version as the agent (node updates repair an interrupted dpkg run).
1.9.2: container updates and the check also see an interrupted dpkg run that left only a journal file in
/var/lib/dpkg/updates (dpkg --audit stays empty, apt-get check on Debian 13 found nothing while apt-get update stopped).
"""
import base64
import codecs
import json
import os
import re
import selectors
import signal
import subprocess
import sys
import threading
import time

HELPER_VERSION = '1.9.2'
PCT = '/usr/sbin/pct'
LXC_INFO = '/usr/bin/lxc-info'
CONF_DIR = '/etc/pve/lxc'
# Exit code + stderr marker used by the combined syntax check (1.2.0).
SYNTAX_EXIT = 197
SYNTAX_MARKER = 'PORTAL_TIKS_SYNTAX:'
_local = threading.local()
MAX_RETURN_PER_STREAM = 30000
MAX_PROGRESS_CHUNK = 8192
MANAGED_TAG = 'portal-managed'
MAX_TASK_SCRIPT = 60000
MAX_TASK_SECONDS = 3 * 60 * 60
# 1.4.0: file actions
MAX_FS_RETURN = 700000          # characters of stdout returned to the Portal (its JSON limit is 1 MB)
MAX_FS_INLINE = 1024 * 1024     # bytes of file content that may come with the request itself
MAX_FS_ARGS = 1000000           # all arguments of one action together
MAX_FS_SECONDS = 3 * 60 * 60    # transfers
MAX_FS_ENTRIES = 30000


def container_tags(config_text):
    tags = re.search(r'^tags:\s*(.*)$', config_text, re.MULTILINE)
    return set(tags.group(1).replace(',', ';').split(';')) if tags else set()


def managed_allowed():
    value = os.environ.get('TIKS_ALLOW_MANAGED')
    if value is None:
        value = os.environ.get('BUDDY_ALLOW_MANAGED', '')
    return value.strip() == '1'


def result(code, stdout='', stderr=''):
    payload = {'exitCode': code, 'stdout': stdout, 'stderr': stderr}
    emit = getattr(_local, 'emit', None)
    # 1.2.0: the connector runs jobs in parallel threads and passes a per-call
    # collector instead of capturing the process-wide stdout.
    if emit is not None:
        emit(payload)
    else:
        sys.stdout.write(json.dumps(payload) + '\n')


def read_config(vmid):
    """Current container config. Reads the local pmxcfs file directly (fast);
    falls back to `pct config` if the file is not readable."""
    try:
        with open(os.path.join(CONF_DIR, vmid + '.conf'), encoding='utf-8') as handle:
            lines = []
            for line in handle:
                if line.startswith('['):
                    break  # snapshot sections follow the current config
                lines.append(line)
        return 0, ''.join(lines)
    except OSError:
        config = subprocess.run([PCT, 'config', vmid], capture_output=True, text=True, timeout=12)
        return config.returncode, config.stdout


def is_running(vmid):
    """lxc-info is a small C tool; `pct status` starts a Perl process."""
    try:
        info = subprocess.run([LXC_INFO, '-n', vmid, '-s'], capture_output=True, text=True, timeout=8)
        if info.returncode == 0 and 'State:' in info.stdout:
            return 'RUNNING' in info.stdout.upper()
    except (OSError, subprocess.SubprocessError):
        pass
    status = subprocess.run([PCT, 'status', vmid], capture_output=True, text=True, timeout=12)
    return status.returncode == 0 and status.stdout.strip() == 'status: running'


def enable_docker_features(vmid):
    """Set nesting=1,keyctl=1 on an unprivileged self-service LXC.

    Proxmox only lets root@pam change feature flags other than nesting, so the
    Portal's API token cannot do this itself. The action is fixed: no value is
    taken from the request, only client-lxc tagged unprivileged containers are
    eligible and existing feature flags are preserved. Takes effect on restart.
    """
    config = subprocess.run([PCT, 'config', vmid], capture_output=True, text=True, timeout=12)
    tags = re.search(r'^tags:\s*(.*)$', config.stdout, re.MULTILINE)
    if config.returncode or not tags or 'client-lxc' not in tags.group(1).replace(',', ';').split(';'):
        return result(1, stderr='Container is not an eligible self-service LXC')
    if not re.search(r'^unprivileged:\s*1\s*$', config.stdout, re.MULTILINE):
        return result(1, stderr='Only unprivileged containers are eligible')
    current = re.search(r'^features:\s*(.*)$', config.stdout, re.MULTILINE)
    features = {}
    for item in (current.group(1).split(',') if current else []):
        name, _, value = item.strip().partition('=')
        if re.fullmatch(r'[a-z_]{1,32}', name) and re.fullmatch(r'[A-Za-z0-9;]{0,64}', value):
            features[name] = value
    if features.get('nesting') == '1' and features.get('keyctl') == '1':
        return result(0, stdout='already-enabled')
    features['nesting'] = '1'
    features['keyctl'] = '1'
    value = ','.join('{}={}'.format(name, item) for name, item in features.items())
    applied = subprocess.run([PCT, 'set', vmid, '--features', value], capture_output=True, text=True, timeout=30)
    if applied.returncode:
        return result(applied.returncode, stderr=(applied.stderr or applied.stdout or 'pct set failed').strip()[-600:])
    return result(0, stdout='enabled ' + value)


def main(original=None, progress=None, emit=None, timeout=None):
    _local.emit = emit
    # 1.2.1: the Portal passes its own command timeout. The command is stopped
    # when it produced no output for that long, so a hanging command no longer
    # blocks an agent worker slot for 15 minutes after the Portal gave up.
    try:
        _local.idle_timeout = max(5, min(int(timeout), 890)) if timeout else None
    except (TypeError, ValueError):
        _local.idle_timeout = None
    try:
        _local.task_timeout = max(60, min(int(timeout), MAX_TASK_SECONDS)) if timeout else MAX_TASK_SECONDS
    except (TypeError, ValueError):
        _local.task_timeout = MAX_TASK_SECONDS
    try:
        return _main(original, progress)
    finally:
        _local.emit = None
        _local.idle_timeout = None
        _local.task_timeout = None


def run_task(vmid, encoded, progress):
    """1.3.0: a scheduled task (updates or the user's script) in a container.
    The whole run may take up to the task timeout (max. 3 h); there is no idle
    limit because package managers can stay quiet for a long time."""
    try:
        command = base64.b64decode(encoded, validate=True).decode('utf-8')
    except (ValueError, UnicodeError):
        return result(1, stderr='Invalid command encoding')
    if not command.strip() or len(command) > MAX_TASK_SCRIPT or any(ord(c) < 32 and c not in '\t\n\r' for c in command):
        return result(1, stderr='Invalid task script')
    code, config_text = read_config(vmid)
    tags = container_tags(config_text) if not code else set()
    if 'client-lxc' not in tags and not (MANAGED_TAG in tags and managed_allowed()):
        if MANAGED_TAG in tags:
            return result(1, stderr='Container is tagged portal-managed, but this node does not allow it (TIKS_ALLOW_MANAGED=1 missing)')
        return result(1, stderr='Container is not eligible for portal tasks (tag client-lxc or portal-managed required)')
    if not is_running(vmid):
        return result(1, stderr='Container is not running')
    timeout = getattr(_local, 'task_timeout', None) or MAX_TASK_SECONDS
    return stream_command(vmid, command.replace('\r\n', '\n'), progress, timeout, None, 'Task timed out')


# ---------------------------------------------------------------- 1.7.0: container updates

# 1.8.1: repair of an interrupted dpkg run (same text as LXC repair in the Portal, guestText.js)
LXC_APT_REPAIR = r'''
  pm_opts="-o DPkg::Lock::Timeout=600 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold"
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

LXC_PATCH_SCRIPTS = {
    'check': r"""
if command -v apt-get >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive; echo PM_MANAGER=apt
  apt-get update -qq >/dev/null 2>&1 || echo PM_WARN=update-failed
  apt list --upgradable 2>/dev/null | sed -n 's#^\([^/]*\)/[^ ]* \([^ ]*\) [^ ]* \[upgradable from: \([^]]*\)\]#PM_PKG \1 \3 \2#p'
  apt list --upgradable 2>/dev/null | sed -n 's#^\([^/]*\)/.*#\1#p' | xargs -r dpkg-query -W -f='PM_SRC ${Package} ${source:Package}\n' 2>/dev/null
  { ls /var/lib/dpkg/updates 2>/dev/null | grep -q "^[0-9]" || [ -n "$(dpkg --audit 2>/dev/null)" ]; } && echo PM_DPKG_BROKEN
elif command -v dnf >/dev/null 2>&1; then
  echo PM_MANAGER=dnf
  dnf -q check-update 2>/dev/null | awk 'NF==3 && $1 ~ /\./ {print "PM_PKG", $1, "-", $2}'
  if command -v needs-restarting >/dev/null 2>&1; then needs-restarting -r >/dev/null 2>&1 || echo PM_REBOOT=1; fi
else echo PM_MANAGER=none; fi
[ -f /var/run/reboot-required ] && echo PM_REBOOT=1
[ -r /etc/os-release ] && . /etc/os-release && echo "PM_OS ${ID:-unknown} ${VERSION_ID:-0}"
exit 0
""",
    'install': r"""
if command -v apt-get >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
""" + LXC_APT_REPAIR + r"""
  pm_apt() { apt-get update -q $pm_opts && apt-get -y -q $pm_opts dist-upgrade && apt-get -y -q $pm_opts autoremove; }
  if pm_broken; then pm_repair; fi
  pm_apt; code=$?
  if [ $code -ne 0 ] && pm_broken; then pm_repair && { pm_apt; code=$?; }; fi
elif command -v dnf >/dev/null 2>&1; then
  dnf -y upgrade; code=$?
  if command -v needs-restarting >/dev/null 2>&1; then needs-restarting -r >/dev/null 2>&1 || echo PM_REBOOT=1; fi
else echo "No supported package manager (apt or dnf)."; code=2; fi
[ -f /var/run/reboot-required ] && echo PM_REBOOT=1
exit $code
""",
}


def lxc_patch_allowed():
    return os.environ.get('TIKS_ALLOW_LXC_PATCH', '1').strip() != '0'


def run_lxc_patch(vmid, mode, progress):
    """1.7.0: check or install the package updates of a container (fixed scripts)."""
    if not lxc_patch_allowed():
        return result(3, stderr='Container updates from the Portal are disabled on this node (TIKS_ALLOW_LXC_PATCH=0)')
    code, _config = read_config(vmid)
    if code:
        return result(1, stderr='Container not found on this node')
    if not is_running(vmid):
        return result(1, stderr='Container is not running')
    timeout = getattr(_local, 'task_timeout', None) or MAX_TASK_SECONDS
    return stream_command(vmid, LXC_PATCH_SCRIPTS[mode], progress, timeout, None, 'Container update timed out')


# ---------------------------------------------------------------- 1.4.0: fs

# Every script starts with this part. $1 is always the root folder. g <relative path>
# resolves it into $p and ends the script unless it stays inside the root.
FS_PRELUDE = r"""
R=$(realpath -m -- "$1") || exit 3
[ "$R" = / ] && R=
g() { p=$(realpath -m -- "$R/$1") || exit 3; case "$p" in "$R"|"$R"/*) ;; *) echo "PORTAL:The path is outside the file manager folder" >&2; exit 3;; esac; [ -n "$p" ] || p=/; }
nf() { echo "PORTAL:$1 not found" >&2; exit 4; }
FMT='%y\0%Y\0%s\0%T@\0%m\0%u\0%g\0%l\0'
"""

FS_SCRIPTS = {
    # root rel max -> entries (NUL separated fields), gzip + base64
    'list': r"""
[ -n "$2" ] || mkdir -p -- "${R:-/}"
g "$2"; [ -d "$p" ] || nf Folder
cd -- "$p" || { echo "PORTAL:The folder cannot be opened" >&2; exit 4; }
find . -mindepth 1 -maxdepth 1 -printf "$FMT"'%f\0' 2>/dev/null | head -z -n "$(( 9 * ($3 + 1) ))" | gzip -c | base64 -w0
""",
    # root rel max pattern -> like list, the last field is the path below rel
    'search': r"""
g "$2"; [ -d "$p" ] || nf Folder
cd -- "$p" || { echo "PORTAL:The folder cannot be opened" >&2; exit 4; }
find . -mindepth 1 -iname "$4" -printf "$FMT"'%P\0' 2>/dev/null | head -z -n "$(( 9 * ($3 + 1) ))" | gzip -c | base64 -w0
""",
    # root rel mode(text|tail|raw) limit -> "size sample clean version", then gzip + base64
    'read': r"""
g "$2"; [ -f "$p" ] || nf File
S=$(stat -c %s -- "$p"); V=$(stat -c %Y.%s -- "$p")
if [ "$3" = tail ]; then A=$(tail -c 8000 -- "$p" | wc -c); B=$(tail -c 8000 -- "$p" | tr -d '\000' | wc -c)
else A=$(head -c 8000 -- "$p" | wc -c); B=$(head -c 8000 -- "$p" | tr -d '\000' | wc -c); fi
echo "$S $A $B $V"
[ "$3" = raw ] || [ "$A" = "$B" ] || exit 0
case "$3" in
  tail) tail -c "$4" -- "$p" ;;
  *) [ "$S" -le "$4" ] || exit 0; cat -- "$p" ;;
esac | gzip -c | base64 -w0
""",
    # root parent name expect size ; content on stdin -> "V version", sha256
    'write': r"""
g "$2"; [ -d "$p" ] || nf Folder
N=$3
[ -d "$p/$N" ] && { echo "PORTAL:A folder with this name already exists" >&2; exit 5; }
cd -- "$p" || exit 4
if [ -n "$4" ] && [ -e "$N" ] && [ "$(stat -c %Y.%s -- "$N")" != "$4" ]; then echo "PORTAL:CHANGED" >&2; exit 10; fi
T=".portal-upload-$$.tmp"
trap 'rm -f -- "$T"' EXIT
cat > "$T" || exit 1
[ "$(stat -c %s -- "$T")" = "$5" ] || { echo "PORTAL:INCOMPLETE" >&2; exit 11; }
if [ -e "$N" ]; then chown --reference="$N" "$T" 2>/dev/null; chmod --reference="$N" "$T" 2>/dev/null
else chown --reference=. "$T" 2>/dev/null; chmod 644 "$T"; fi
mv -f -- "$T" "$N" && stat -c 'V %Y.%s' -- "$N" && sha256sum < "$N" | cut -c1-64
""",
    # root parent name
    'mkdir': r"""
g "$2"; [ -d "$p" ] || nf Folder
cd -- "$p" || exit 4
{ [ -e "$3" ] || [ -L "$3" ]; } && { echo "PORTAL:An entry with this name already exists" >&2; exit 5; }
mkdir -- "$3" && { chown --reference=. "$3" 2>/dev/null; true; }
""",
    # root parent old new
    'rename': r"""
g "$2"; [ -d "$p" ] || nf Folder
cd -- "$p" || exit 4
[ -e "$3" ] || [ -L "$3" ] || nf Entry
{ [ -e "$4" ] || [ -L "$4" ]; } && { echo "PORTAL:An entry with this name already exists" >&2; exit 5; }
mv -- "$3" "$4"
""",
    # root action(delete|move|copy) target overwrite(0|1) [parent name]... -> one line per entry: +n done, =n exists, ?n missing, -n failed
    'batch': r"""
A=$2; O=$4
case "$A" in delete) T= ;; *) g "$3"; T=$p; [ -d "$T" ] || nf "Target folder" ;; esac
shift 4; i=0
while [ "$#" -ge 2 ]; do
  i=$((i+1)); d=$1; n=$2; shift 2
  g "$d"
  cd -- "$p" 2>/dev/null || { echo "?$i"; continue; }
  if [ ! -e "$n" ] && [ ! -L "$n" ]; then echo "?$i"; continue; fi
  case "$A" in
    delete) if rm -rf -- "$n" 2>/dev/null; then echo "+$i"; else echo "-$i"; fi ;;
    *)
      if [ "$O" != 1 ] && { [ -e "$T/$n" ] || [ -L "$T/$n" ]; }; then echo "=$i"; continue; fi
      if [ "$A" = move ]; then mv -f -- "$n" "$T/" 2>/dev/null; else cp -a -f -- "$n" "$T/" 2>/dev/null; fi
      if [ "$?" = 0 ]; then echo "+$i"; else echo "-$i"; fi ;;
  esac
done
""",
    # root parent name... -> ZIP when zip exists, "F size" when the single entry is a file
    'stat': r"""
g "$2"; cd -- "$p" 2>/dev/null || nf Folder
shift 2
for n in "$@"; do [ -e "$n" ] || [ -L "$n" ] || nf Entry; done
command -v zip >/dev/null 2>&1 && echo ZIP
if [ "$#" = 1 ] && [ -f "$1" ]; then echo "F $(stat -c %s -- "$1")"; fi
true
""",
    # root parent name size -> exactly size bytes of the file on stdout
    'cat': r"""
g "$2"; cd -- "$p" 2>/dev/null || nf Folder
[ -f "$3" ] || nf File
head -c "$4" -- "$3"
""",
    # root parent format(tar.gz|zip) name... -> archive on stdout
    'pack': r"""
g "$2"; cd -- "$p" 2>/dev/null || nf Folder
F=$3; shift 3
for n in "$@"; do [ -e "$n" ] || [ -L "$n" ] || nf Entry; done
if [ "$F" = zip ]; then
  command -v zip >/dev/null 2>&1 || { echo "PORTAL:NOZIP" >&2; exit 12; }
  c=$#; while [ "$c" -gt 0 ]; do set -- "$@" "./$1"; shift; c=$((c-1)); done
  zip -q -r -y - "$@" 2>/dev/null
else
  tar -czf - -- "$@" 2>/dev/null
fi
""",
}
FS_STREAM_OUT = ('cat', 'pack')


class FsError(ValueError):
    pass


def _fs_text(value, limit=4096, empty=True):
    if not isinstance(value, str) or len(value) > limit or '\0' in value or (not empty and not value):
        raise FsError('Invalid value')
    return value


def _fs_root(value):
    value = _fs_text(value, 1024, empty=False)
    if not value.startswith('/') or '..' in value.split('/'):
        raise FsError('Invalid root folder')
    return value


def _fs_rel(value):
    value = _fs_text(value, 4096)
    if value.startswith('/') or any(part in ('..',) for part in value.split('/')):
        raise FsError('Invalid path')
    return value


def _fs_name(value, dot=False):
    value = _fs_text(value, 255, empty=False)
    if '/' in value or value == '..' or (value == '.' and not dot):
        raise FsError('Invalid name')
    return value


def _fs_int(value, low, high):
    if not isinstance(value, int) or isinstance(value, bool) or not low <= value <= high:
        raise FsError('Invalid number')
    return value


def _fs_names(value, dot=False):
    if not isinstance(value, list) or not 1 <= len(value) <= 2000:
        raise FsError('Invalid selection')
    return [_fs_name(item, dot) for item in value]


def fs_arguments(request):
    """Turns a request into the argument list of its fixed script. Nothing of the request
    becomes shell text."""
    op = request.get('op')
    root = _fs_root(request.get('root'))
    if op == 'list':
        return [root, _fs_rel(request.get('path', '')), str(_fs_int(request.get('max', 10000), 1, MAX_FS_ENTRIES))]
    if op == 'search':
        return [root, _fs_rel(request.get('path', '')), str(_fs_int(request.get('max', 500), 1, 5000)), _fs_text(request.get('pattern'), 300, empty=False)]
    if op == 'read':
        mode = request.get('mode', 'text')
        if mode not in ('text', 'tail', 'raw'):
            raise FsError('Invalid mode')
        return [root, _fs_rel(request.get('path')), mode, str(_fs_int(request.get('limit'), 1, 4 * 1024 * 1024))]
    if op == 'write':
        expect = request.get('expect') or ''
        if expect and not re.fullmatch(r'[0-9]{1,12}\.[0-9]{1,15}', expect):
            raise FsError('Invalid version')
        return [root, _fs_rel(request.get('parent', '')), _fs_name(request.get('name')), expect,
                str(_fs_int(request.get('size'), 0, 64 * 1024 * 1024 * 1024))]
    if op == 'mkdir':
        return [root, _fs_rel(request.get('parent', '')), _fs_name(request.get('name'))]
    if op == 'rename':
        return [root, _fs_rel(request.get('parent', '')), _fs_name(request.get('name')), _fs_name(request.get('newName'))]
    if op == 'batch':
        action = request.get('action')
        if action not in ('delete', 'move', 'copy'):
            raise FsError('Invalid action')
        items = request.get('items')
        if not isinstance(items, list) or not 1 <= len(items) <= 2000:
            raise FsError('Invalid selection')
        args = [root, action, _fs_rel(request.get('target', '')), '1' if request.get('overwrite') is True else '0']
        for item in items:
            if not isinstance(item, list) or len(item) != 2:
                raise FsError('Invalid selection')
            args.extend([_fs_rel(item[0]), _fs_name(item[1])])
        return args
    if op == 'stat':
        return [root, _fs_rel(request.get('parent', ''))] + _fs_names(request.get('names'), dot=True)
    if op == 'cat':
        return [root, _fs_rel(request.get('parent', '')), _fs_name(request.get('name')), str(_fs_int(request.get('size'), 0, 64 * 1024 * 1024 * 1024))]
    if op == 'pack':
        fmt = request.get('format', 'tar.gz')
        if fmt not in ('tar.gz', 'zip'):
            raise FsError('Invalid format')
        return [root, _fs_rel(request.get('parent', '')), fmt] + _fs_names(request.get('names'), dot=True)
    raise FsError('Unknown file action')


def fs(vmid, request, emit=None, progress=None, source=None, sink=None, timeout=None):
    """1.4.0: one file action in a container.

    source: iterator of byte chunks for the stdin of "write" (a streamed upload); without
            it the content comes with the request (base64 of gzip, at most 1 MB).
    sink:   callable(bytes) that receives the stdout of "cat" and "pack" (a download).
    """
    _local.emit = emit
    try:
        return _fs(str(vmid), request, source, sink, timeout)
    except FsError as error:
        return result(1, stderr='Invalid file request: {}'.format(error))
    finally:
        _local.emit = None


def _fs(vmid, request, source, sink, timeout):
    if not re.fullmatch(r'[1-9][0-9]{0,8}', vmid) or not isinstance(request, dict):
        raise FsError('Invalid request')
    op = request.get('op')
    if op not in FS_SCRIPTS:
        raise FsError('Unknown file action')
    args = fs_arguments(request)
    if sum(len(item.encode('utf-8')) + 1 for item in args) > MAX_FS_ARGS:
        raise FsError('Request too large')
    stream_out = op in FS_STREAM_OUT
    if stream_out and sink is None:
        raise FsError('This action needs a receiver')
    inline = None
    if op == 'write' and source is None:
        try:
            import zlib
            packed = base64.b64decode(request.get('content', ''), validate=True)
            inline = zlib.decompress(packed, 16 + zlib.MAX_WBITS, ) if packed else b''
        except Exception:
            raise FsError('Invalid content')
        if len(inline) > MAX_FS_INLINE or len(inline) != int(args[4]):
            raise FsError('Invalid content size')
    code, config_text = read_config(vmid)
    tags = container_tags(config_text) if not code else set()
    if 'client-lxc' not in tags and not (MANAGED_TAG in tags and managed_allowed()):
        if MANAGED_TAG in tags:
            return result(1, stderr='Container is tagged portal-managed, but this node does not allow it (TIKS_ALLOW_MANAGED=1 missing)')
        return result(1, stderr='Container is not an eligible self-service LXC')
    if not is_running(vmid):
        return result(1, stderr='Container is not running')
    transfer = stream_out or source is not None
    try:
        limit = max(5, min(int(timeout), MAX_FS_SECONDS if transfer else 890)) if timeout else (MAX_FS_SECONDS if transfer else 120)
    except (TypeError, ValueError):
        limit = 120
    feed = op == 'write'
    process = subprocess.Popen([PCT, 'exec', vmid, '--', '/bin/sh', '-c', FS_PRELUDE + FS_SCRIPTS[op], 'portal-fs'] + args,
                               stdin=subprocess.PIPE if feed else subprocess.DEVNULL,
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True)
    state = {'failure': None, 'stdout': bytearray(), 'stderr': bytearray()}

    def stop(reason):
        if state['failure'] is None:
            state['failure'] = reason
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except OSError:
            pass

    def pump_in():
        try:
            for chunk in ([inline] if source is None else source):
                if chunk:
                    process.stdin.write(chunk)
            process.stdin.close()
        except BrokenPipeError:
            pass  # the script ended early; its exit code and message tell why
        except Exception as error:
            # The script compares the size it received with the announced one, so partial
            # data never becomes the file, even if the process in the container survives.
            stop('The upload from the Portal was interrupted: {}'.format(' '.join(str(error).split())[:200]))
            try:
                process.stdin.close()
            except Exception:
                pass

    def pump_out():
        try:
            while True:
                chunk = process.stdout.read(65536)
                if not chunk:
                    return
                if stream_out:
                    sink(chunk)
                else:
                    state['stdout'].extend(chunk)
                    if len(state['stdout']) > MAX_FS_RETURN:
                        return stop('The result is too large')
        except Exception as error:
            stop('The download to the Portal was interrupted: {}'.format(' '.join(str(error).split())[:200]))

    def pump_err():
        while True:
            chunk = process.stderr.read(4096)
            if not chunk:
                return
            state['stderr'].extend(chunk)
            del state['stderr'][:-4000]

    threads = [threading.Thread(target=pump_out, daemon=True), threading.Thread(target=pump_err, daemon=True)]
    if feed:
        threads.append(threading.Thread(target=pump_in, daemon=True))
    for thread in threads:
        thread.start()
    try:
        process.wait(timeout=limit)
    except subprocess.TimeoutExpired:
        stop('The file action timed out')
        process.wait(timeout=10)
    for thread in threads:
        thread.join(timeout=10)
    stderr = state['stderr'].decode('utf-8', 'replace')
    if state['failure']:
        return result(1, '', state['failure'])
    return result(process.returncode, '' if stream_out else state['stdout'].decode('utf-8', 'replace'), stderr)


def _main(original=None, progress=None):
    if original is None:
        original = os.environ.get('SSH_ORIGINAL_COMMAND', '')
    features_match = re.fullmatch(r'features ([1-9][0-9]{0,8})', original)
    if features_match:
        return enable_docker_features(features_match.group(1))
    patch_match = re.fullmatch(r'lxcpatch ([1-9][0-9]{0,8}) (check|install)', original)
    if patch_match:
        return run_lxc_patch(patch_match.group(1), patch_match.group(2), progress)
    task_match = re.fullmatch(r'task ([1-9][0-9]{0,8}) ([A-Za-z0-9+/=]{1,120000})', original)
    if task_match:
        return run_task(task_match.group(1), task_match.group(2), progress)
    match = re.fullmatch(r'run ([1-9][0-9]{0,8}) ([A-Za-z0-9+/=]{1,12000})', original)
    if not match:
        return result(1, stderr='Invalid Tiks request')
    vmid = match.group(1)
    try:
        command = base64.b64decode(match.group(2), validate=True).decode('utf-8')
    except (ValueError, UnicodeError):
        return result(1, stderr='Invalid command encoding')
    if not command.strip() or len(command) > 2000 or any(ord(c) < 32 and c not in '\t\n' for c in command):
        return result(1, stderr='Invalid container command')
    code, config_text = read_config(vmid)
    tags = re.search(r'^tags:\s*(.*)$', config_text, re.MULTILINE)
    if code or not tags or 'client-lxc' not in tags.group(1).replace(',', ';').split(';'):
        return result(1, stderr='Container is not an eligible self-service LXC')
    if not is_running(vmid):
        return result(1, stderr='Container is not running')

    idle_timeout = getattr(_local, 'idle_timeout', None)
    return stream_command(vmid, command, progress, 890, idle_timeout, 'Container command timed out')


def stream_command(vmid, command, progress, max_seconds, idle_timeout, timeout_message):
    # Validate the exact command with the guest shell before executing it. This catches
    # malformed quoting without making any change inside the container. 1.2.0 runs the
    # check and the command in one `pct exec` (one Perl start less per command); the
    # command only runs when `sh -n` accepted it.
    wrapper = ('err=$(/bin/sh -n -c "$1" 2>&1) || {{ printf "%s%s" "{marker}" "$err" >&2; exit {code}; }}; '
               'exec /bin/sh -lc "$1"').format(marker=SYNTAX_MARKER, code=SYNTAX_EXIT)
    process = subprocess.Popen([PCT, 'exec', vmid, '--', '/bin/sh', '-c', wrapper, 'portal-tiks', command],
                               stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True)
    selector = selectors.DefaultSelector()
    selector.register(process.stdout, selectors.EVENT_READ, 'stdout')
    selector.register(process.stderr, selectors.EVENT_READ, 'stderr')
    # Stream command output as it is produced, but retain only a bounded tail for
    # the final result payload. Large package-manager/Docker output must never kill
    # an otherwise healthy installation command.
    output = {'stdout': bytearray(), 'stderr': bytearray()}
    truncated = {'stdout': False, 'stderr': False}
    started = time.monotonic()
    deadline = started + max_seconds
    idle_deadline = started + idle_timeout if idle_timeout else deadline
    failure = None
    # 1.8.1: a character such as "ü" can fall on the border of two chunks
    decoders = {name: codecs.getincrementaldecoder('utf-8')('replace') for name in ('stdout', 'stderr')}
    while selector.get_map():
        now = time.monotonic()
        if now > deadline or now > idle_deadline:
            failure = timeout_message
            break
        for key, _ in selector.select(timeout=1):
            chunk = os.read(key.fileobj.fileno(), MAX_PROGRESS_CHUNK)
            if not chunk:
                selector.unregister(key.fileobj)
                continue
            if idle_timeout:
                idle_deadline = time.monotonic() + idle_timeout
            if progress is not None:
                try:
                    progress(key.data, decoders[key.data].decode(chunk))
                except Exception:
                    pass
            target = output[key.data]
            target.extend(chunk)
            if len(target) > MAX_RETURN_PER_STREAM:
                del target[:-MAX_RETURN_PER_STREAM]
                truncated[key.data] = True
    selector.close()
    if failure:
        os.killpg(process.pid, signal.SIGKILL)
    process.wait(timeout=5)
    rendered = {}
    for stream in ('stdout', 'stderr'):
        text = output[stream].decode('utf-8', 'replace')
        if truncated[stream]:
            text = '[earlier output omitted; full output was streamed live]\n' + text
        rendered[stream] = text
    if not failure and process.returncode == SYNTAX_EXIT and rendered['stderr'].lstrip().startswith(SYNTAX_MARKER):
        detail = rendered['stderr'].lstrip()[len(SYNTAX_MARKER):].strip()[-1200:] or 'invalid shell syntax'
        return result(2, stderr='Shell syntax validation failed; command rejected before execution: ' + detail)
    return result(process.returncode if not failure else 1,
                  rendered['stdout'],
                  failure or rendered['stderr'])


if __name__ == '__main__':
    try:
        main()
    except Exception:
        result(1, stderr='Tiks node helper failed')
