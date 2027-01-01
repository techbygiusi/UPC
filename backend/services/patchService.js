// 1.5.96: patch management for Proxmox nodes and Linux VMs.
//
// Nodes: the package list comes from the Proxmox API (POST/GET /nodes/<node>/apt/update);
// installing runs the fixed action "node_patch" of the Hosting Portal agent on that node
// (agent 1.5.0+, nothing else can be run that way). A node restart goes through the API;
// per cluster only one node restarts at a time, and only while all other nodes are online.
// VMs: everything runs through the QEMU guest agent (apt or dnf); restart through the API.
// 1.5.121: Windows VMs through the guest agent too, with PowerShell and the Windows Update API.
// A check runs once a day for every target; results are kept in the table patch_targets.
const { run, get, all } = require('../config/database');
const { decrypt } = require('./cryptoService');
const proxmox = require('./proxmoxService');
const nodeAgent = require('./tiksConnectorService');
const vuln = require('./vulnService');
const crypto = require('crypto');
const { fixUtf8, aptRepair, aptRepairEnabled, needsDpkgRepair } = require('./guestText');
const pbsGuest = require('./pbsGuestService'); // 1.5.161: Backup Server running as LXC or VM

const NODE_PATCH_MIN_AGENT = '1.5.0';
const INSTALL_TIMEOUT_MS = 2 * 60 * 60 * 1000;
const NODE_BACK_TIMEOUT_MS = 20 * 60 * 1000;
const KERNEL_PACKAGE = /^(proxmox-kernel|pve-kernel|linux-image|kernel(-core)?$|kernel-[0-9]|systemd$|libc6$|glibc$)/;

let schemaReady = null;
function ensureSchema() {
  if (!schemaReady) {
    schemaReady = run(`CREATE TABLE IF NOT EXISTS patch_targets (
      target_key TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      cluster_id INTEGER NOT NULL,
      node TEXT NOT NULL,
      vmid INTEGER,
      name TEXT,
      state TEXT NOT NULL DEFAULT 'unknown',
      manager TEXT,
      updates_json TEXT,
      reboot_required INTEGER NOT NULL DEFAULT 0,
      message TEXT,
      action TEXT,
      action_log TEXT,
      checked_at DATETIME,
      installed_at DATETIME,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`).then(async () => {
      // 1.5.100: vulnerabilities of the pending updates
      for (const column of ['os_json TEXT', 'vulns_json TEXT', 'vuln_max REAL', 'vuln_count INTEGER', 'vuln_state TEXT', 'vuln_checked_at DATETIME', 'security_reboot_max REAL', 'reboot_started_at TEXT']) {
        // eslint-disable-next-line no-await-in-loop
        await run(`ALTER TABLE patch_targets ADD COLUMN ${column}`).catch(() => {});
      }
    }).catch((error) => { schemaReady = null; throw error; });
  }
  return schemaReady;
}

const targetKey = (kind, clusterId, node, vmid) => (kind === 'node' ? `node:${clusterId}:${node}` : kind === 'lxc' ? `lxc:${clusterId}:${vmid}` : `vm:${clusterId}:${vmid}`);
// 1.5.113: LXC containers are checked and updated through the Tik of their node (Tik 1.7.0+). LXC_PATCH=0 leaves them out.
const lxcEnabled = () => process.env.LXC_PATCH !== '0';
const httpError = (message, status = 400) => Object.assign(new Error(message), { status, statusCode: status });
const running = new Map(); // target_key -> action
// 1.5.146: "Install all" per list. Waiting targets show as queued; each list installs one system after another.
const queued = new Set(); // target_key
const bulkRunning = new Set(); // group: node, linux, windows, lxc
const rebootingClusters = new Map(); // cluster id -> node

async function clusters() {
  return all('SELECT id, name, url, api_token, COALESCE(allow_node_patch, 1) AS allow_node_patch FROM proxmox_clusters ORDER BY name')
    .catch(() => all('SELECT id, name, url, api_token FROM proxmox_clusters ORDER BY name')); // before the column exists
}

// 1.5.140: cluster switch "Node updates" (column allow_node_patch, default on). Off: the nodes of the cluster
// are neither listed, checked, mailed, counted nor patched. Servers on these nodes are not affected.
const nodePatchOn = (row) => Number(row?.allow_node_patch ?? 1) === 1;
const NODE_OFF_FILTER = "NOT (kind = 'node' AND cluster_id IN (SELECT id FROM proxmox_clusters WHERE COALESCE(allow_node_patch, 1) = 0))";

async function clusterById(id) {
  const row = await get('SELECT id, name, url, api_token FROM proxmox_clusters WHERE id = ?', [Number(id)]);
  if (!row) throw httpError('Cluster not found.', 404);
  return { ...row, token: decrypt(row.api_token) };
}

async function save(key, fields) {
  await ensureSchema();
  const columns = Object.keys(fields);
  const existing = await get('SELECT target_key FROM patch_targets WHERE target_key = ?', [key]);
  if (existing) {
    await run(`UPDATE patch_targets SET ${columns.map((column) => `${column} = ?`).join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE target_key = ?`, [...columns.map((column) => fields[column]), key]);
  } else {
    await run(`INSERT INTO patch_targets (target_key, ${columns.join(', ')}) VALUES (?, ${columns.map(() => '?').join(', ')})`, [key, ...columns.map((column) => fields[column])]);
  }
}

function needsReboot(updates) {
  return updates.some((item) => KERNEL_PACKAGE.test(String(item.name || '')));
}

/* ---------------------------------------------------------------- nodes */

async function apiClient(cluster, timeoutMs) {
  return proxmox.createProxmoxClient(cluster.url, cluster.token, timeoutMs);
}

async function checkNode(cluster, node) {
  const key = targetKey('node', cluster.id, node);
  const client = await apiClient(cluster, 120000);
  try {
    // Refresh the package index first (a task on the node), then read the list.
    const refresh = await client.post(`/api2/json/nodes/${encodeURIComponent(node)}/apt/update`, {});
    if (refresh.status < 300 && refresh.data?.data) {
      await proxmox.waitForProxmoxTask(client, node, refresh.data.data, 300000).catch(() => {});
    }
    const response = await client.get(`/api2/json/nodes/${encodeURIComponent(node)}/apt/update`);
    if (response.status >= 300) throw new Error(response.data?.message || `HTTP ${response.status}`);
    const updates = (response.data?.data || []).map((item) => ({
      name: String(item.Package || item.package || ''),
      from: String(item.OldVersion || ''),
      to: String(item.Version || ''),
      title: String(item.Title || item.Description || '').slice(0, 200)
    })).filter((item) => item.name);
    const previous = await get('SELECT reboot_required, installed_at FROM patch_targets WHERE target_key = ?', [key]).catch(() => null);
    const reboot = Number(previous?.reboot_required || 0) === 1 && !(await nodeRestartedSince(cluster, node, previous?.installed_at));
    const version = await client.get(`/api2/json/nodes/${encodeURIComponent(node)}/version`).catch(() => null);
    const os = vuln.pveOs(version?.data?.data?.version || version?.data?.data?.release);
    await save(key, { kind: 'node', cluster_id: cluster.id, node, name: node, state: updates.length ? 'updates' : 'current', manager: 'apt',
      os_json: os ? JSON.stringify(os) : null, updates_json: JSON.stringify(updates), reboot_required: reboot ? 1 : 0, checked_at: new Date().toISOString(),
      message: refresh.status === 403 ? 'The package lists could not be refreshed (the API token needs Sys.Modify on /nodes); the list may be old.' : null });
    await scanTarget(key);
  } catch (error) {
    const denied = /permission|403/i.test(String(error.message));
    await save(key, { kind: 'node', cluster_id: cluster.id, node, name: node, state: 'error',
      message: denied ? 'The API token needs the privilege Sys.Audit on /nodes to read the updates.' : String(error.message || error).slice(0, 300),
      checked_at: new Date().toISOString() });
  }
}

async function nodeUptime(cluster, node) {
  const client = await apiClient(cluster, 15000);
  const response = await client.get(`/api2/json/nodes/${encodeURIComponent(node)}/status`).catch(() => null);
  if (!response || response.status >= 300) return null;
  return Number(response.data?.data?.uptime || 0);
}

async function nodeRestartedSince(cluster, node, since) {
  if (!since) return false;
  const uptime = await nodeUptime(cluster, node);
  if (!uptime) return false;
  return Date.now() - uptime * 1000 > new Date(since).getTime();
}

async function nodeAgentReady(clusterId, node) {
  const support = await nodeAgent.taskSupport(clusterId, node).catch(() => ({ ok: false, reason: 'unknown' }));
  if (!support.ok) return { ok: false, reason: support.reason };
  return nodeAgent.supportsNodePatch(clusterId, node) ? { ok: true } : { ok: false, reason: 'too-old' };
}

async function installNode(cluster, node) {
  const key = targetKey('node', cluster.id, node);
  const ready = await nodeAgentReady(cluster.id, node);
  if (!ready.ok) {
    throw httpError(ready.reason === 'too-old'
      ? `The Hosting Portal agent on ${node} must be updated to ${NODE_PATCH_MIN_AGENT} (Clusters, Hosting Portal agent, Update).`
      : `The Hosting Portal agent on ${node} is not installed or offline. Updates of nodes are installed through it.`, 409);
  }
  const before = await get('SELECT updates_json FROM patch_targets WHERE target_key = ?', [key]);
  let updates = [];
  try { updates = JSON.parse(before?.updates_json || '[]'); } catch (_) { updates = []; }
  const result = await nodeAgent.runNodePatch({ clusterId: cluster.id, node, timeoutMs: INSTALL_TIMEOUT_MS });
  const output = `${result.stdout || ''}${result.stderr ? `\n${result.stderr}` : ''}`.trim();
  if (result.exitCode !== 0) {
    await save(key, { state: 'error', message: nodeFailedMessage(result.exitCode, output, nodeAgent.supportsNodeRepair(cluster.id, node)), action_log: output.slice(-20000) });
    throw httpError(`Installing the updates on ${node} failed. See the log.`, 502);
  }
  const reboot = /PM_REBOOT=1/.test(output) || needsReboot(updates);
  const security = await get('SELECT vuln_max FROM patch_targets WHERE target_key = ?', [key]).catch(() => null);
  await save(key, { state: 'current', updates_json: '[]', reboot_required: reboot ? 1 : 0, message: null, action_log: output.slice(-20000), installed_at: new Date().toISOString(),
    vulns_json: '[]', vuln_count: 0, vuln_max: null, security_reboot_max: reboot && security?.vuln_max !== null && security?.vuln_max !== undefined ? security.vuln_max : null });
  checkNode(cluster, node).catch(() => {});
  return { rebootRequired: reboot };
}

async function rebootNode(cluster, node) {
  const key = targetKey('node', cluster.id, node);
  const busy = rebootingClusters.get(Number(cluster.id));
  if (busy) throw httpError(`Node ${busy} of this cluster is restarting right now. Only one node restarts at a time.`, 409);
  const nodes = await proxmox.getClusterNodes(cluster.url, cluster.token);
  const offline = nodes.filter((item) => item.node !== node && item.status !== 'online');
  if (offline.length) throw httpError(`Node ${offline.map((item) => item.node).join(', ')} is not online. Restart ${node} only when all other nodes are online.`, 409);
  const client = await apiClient(cluster, 30000);
  const response = await client.post(`/api2/json/nodes/${encodeURIComponent(node)}/status`, { command: 'reboot' });
  if (response.status >= 300) throw httpError(response.data?.message || 'The node could not be restarted.', 502);
  rebootingClusters.set(Number(cluster.id), node);
  const startedAt = new Date().toISOString();
  await save(key, { action: 'rebooting', message: 'Restarting', reboot_started_at: startedAt });
  watchReboot(cluster, node, startedAt);
  return { ok: true };
}

// 1.5.118: the watch for a restarting node. Before, it only lived in memory: when UPC itself restarted while a
// node restarted (UPC update, UPC running on that node), the row kept the action "rebooting" for ever. The start
// time is now stored (reboot_started_at), every overview resumes a lost watch, and the node counts as back as soon
// as its uptime began after the start of the restart. After NODE_BACK_TIMEOUT_MS the row says so instead.
const rebootWatches = new Set(); // target keys with a running watch
function parseStart(value) {
  if (!value) return NaN;
  const text = String(value);
  // updated_at of SQLite is UTC without a zone ("YYYY-MM-DD HH:MM:SS")
  return Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text) ? `${text.replace(' ', 'T')}Z` : text);
}
function watchReboot(cluster, node, startedAt) {
  const key = targetKey('node', cluster.id, node);
  if (rebootWatches.has(key)) return;
  rebootWatches.add(key);
  const started = Number.isFinite(parseStart(startedAt)) ? parseStart(startedAt) : Date.now();
  rebootingClusters.set(Number(cluster.id), node);
  (async () => {
    let back = false;
    while (Date.now() - started < NODE_BACK_TIMEOUT_MS) {
      // the node needs a moment to go down; uptime from before the restart never counts
      if (Date.now() - started >= 30000) {
        // eslint-disable-next-line no-await-in-loop
        back = await nodeRestartedSince(cluster, node, new Date(started).toISOString()).catch(() => false);
        if (back) break;
      }
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, 10000));
    }
    if (!back) back = await nodeRestartedSince(cluster, node, new Date(started).toISOString()).catch(() => false);
    await save(key, back
      ? { action: null, reboot_required: 0, message: null, reboot_started_at: null }
      : { action: null, message: `${node} did not report back within ${Math.round(NODE_BACK_TIMEOUT_MS / 60000)} minutes after the restart. Check it in Proxmox, then click Check.`, reboot_started_at: null }).catch(() => {});
    if (back) checkNode(cluster, node).catch(() => {});
  })().catch(() => {}).finally(() => {
    rebootWatches.delete(key);
    if (rebootingClusters.get(Number(cluster.id)) === node) rebootingClusters.delete(Number(cluster.id));
  });
}
async function resumeReboots(clusterRows) {
  const rows = await all("SELECT target_key, cluster_id, node, reboot_started_at, updated_at FROM patch_targets WHERE kind = 'node' AND action = 'rebooting'").catch(() => []);
  for (const row of rows) {
    if (rebootWatches.has(row.target_key)) continue;
    const clusterRow = clusterRows.find((item) => Number(item.id) === Number(row.cluster_id));
    if (!clusterRow) {
      // eslint-disable-next-line no-await-in-loop
      await save(row.target_key, { action: null, message: null, reboot_started_at: null }).catch(() => {});
      continue;
    }
    const cluster = { ...clusterRow, token: decrypt(clusterRow.api_token) };
    if (!row.reboot_started_at) {
      // a row from before 1.5.118 has no start time (updated_at may be newer): online again means back
      // eslint-disable-next-line no-await-in-loop
      const uptime = await nodeUptime(cluster, row.node).catch(() => null);
      // eslint-disable-next-line no-await-in-loop
      if (uptime) { await save(row.target_key, { action: null, message: null }).catch(() => {}); checkNode(cluster, row.node).catch(() => {}); continue; }
    }
    watchReboot(cluster, row.node, row.reboot_started_at || row.updated_at);
  }
}

/* ---------------------------------------------------------------- VMs */

const VM_CHECK = [
  'if command -v apt-get >/dev/null 2>&1; then',
  // 1.5.124: LC_ALL=C, because apt translates "upgradable from" (German: "aktualisierbar von") and the line below reads the English text
  '  export DEBIAN_FRONTEND=noninteractive LC_ALL=C; echo PM_MANAGER=apt',
  '  apt-get update -qq >/dev/null 2>&1 || echo PM_WARN=update-failed',
  "  apt list --upgradable 2>/dev/null | sed -n 's#^\\([^/]*\\)/[^ ]* \\([^ ]*\\) [^ ]* \\[upgradable from: \\([^]]*\\)\\]#PM_PKG \\1 \\3 \\2#p'",
  // 1.5.100: source package of each pending package (vulnerability data is kept per source package)
  "  apt list --upgradable 2>/dev/null | sed -n 's#^\\([^/]*\\)/.*#\\1#p' | xargs -r dpkg-query -W -f='PM_SRC ${Package} ${source:Package}\\n' 2>/dev/null",
  // 1.5.149: an interrupted dpkg run (Install repairs it first)
  // 1.5.163: also a journal file in /var/lib/dpkg/updates (dpkg --audit stays empty then)
  '  { ls /var/lib/dpkg/updates 2>/dev/null | grep -q \"^[0-9]\" || [ -n "$(dpkg --audit 2>/dev/null)" ]; } && echo PM_DPKG_BROKEN',
  'elif command -v dnf >/dev/null 2>&1; then',
  '  echo PM_MANAGER=dnf',
  "  dnf -q check-update 2>/dev/null | awk 'NF==3 && $1 ~ /\\./ {print \"PM_PKG\", $1, \"-\", $2}'",
  '  if command -v needs-restarting >/dev/null 2>&1; then needs-restarting -r >/dev/null 2>&1 || echo PM_REBOOT=1; fi',
  'else echo PM_MANAGER=none; fi',
  '[ -f /var/run/reboot-required ] && echo PM_REBOOT=1',
  '[ -r /etc/os-release ] && . /etc/os-release && echo "PM_OS ${ID:-unknown} ${VERSION_ID:-0}"',
  'exit 0'
].join('\n');

// 1.5.149: repairs an interrupted dpkg run before the installation and once more after a failed one
// (guestText.aptRepair, PATCH_APT_REPAIR=0 switches it off); waits up to ten minutes for the apt lock.
const vmInstallInner = () => [
  'if command -v apt-get >/dev/null 2>&1; then',
  '  export DEBIAN_FRONTEND=noninteractive',
  ...aptRepair(),
  '  pm_apt() { apt-get update -q $pm_opts && apt-get -y -q $pm_opts dist-upgrade && apt-get -y -q $pm_opts autoremove; }',
  '  if pm_broken; then pm_repair; fi',
  '  pm_apt; code=$?',
  '  if [ $code -ne 0 ] && pm_broken; then pm_repair && { pm_apt; code=$?; }; fi',
  'elif command -v dnf >/dev/null 2>&1; then',
  '  dnf -y upgrade; code=$?',
  '  if command -v needs-restarting >/dev/null 2>&1; then needs-restarting -r >/dev/null 2>&1 || echo PM_REBOOT=1; fi',
  'else echo "No supported package manager (apt or dnf)."; code=2; fi',
  '[ -f /var/run/reboot-required ] && echo PM_REBOOT=1',
  'exit $code'
].join('\n');

/* 1.5.163: the installation no longer runs as a child of the QEMU guest agent. When apt updated the
   package qemu-guest-agent, its restart stopped everything the agent had started (systemd stops the
   whole service), apt and dpkg included: dpkg stayed interrupted, the Portal waited for a process id
   the new agent did not know until the two hours were over ("Installing…", then "did not finish in
   time"), and every repair stopped again at the same package. Now the script runs in its own transient
   systemd unit (upc-patch-<id>) and writes its output and exit code to /var/lib/upc-patch/. The guest
   agent only waits for it; if the agent is restarted meanwhile, the Portal reads the result from these
   files (awaitDetachedInstall). Without systemd-run --wait the script runs as before.
   PATCH_VM_DETACH=0 switches this off. */
const detachEnabled = () => process.env.PATCH_VM_DETACH !== '0';
const DETACH_DIR = '/var/lib/upc-patch';
const vmInstall = (id = crypto.randomBytes(6).toString('hex')) => {
  if (!detachEnabled()) return vmInstallInner();
  const file = `${DETACH_DIR}/${id}`;
  return [
    `if [ -d /run/systemd/system ] && systemd-run --help 2>/dev/null | grep -q -- '--wait' && mkdir -p ${DETACH_DIR}; then`,
    `  find ${DETACH_DIR} -type f -mtime +7 -delete 2>/dev/null`,
    `  cat > ${file}.sh <<'UPC_PATCH_EOF'`,
    vmInstallInner(),
    'UPC_PATCH_EOF',
    `  rm -f ${file}.exit`,
    `  systemd-run --quiet --collect --wait --unit=upc-patch-${id} /bin/sh -c '/bin/sh ${file}.sh > ${file}.log 2>&1; echo $? > ${file}.exit'`,
    `  cat ${file}.log 2>/dev/null`,
    `  code=$(cat ${file}.exit 2>/dev/null); rm -f ${file}.sh ${file}.log ${file}.exit`,
    '  exit ${code:-1}',
    'fi',
    vmInstallInner()
  ].join('\n');
};

// 1.5.163: the guest agent was restarted during the installation (for example by its own update): the
// unit upc-patch-<id> keeps running in the VM, its result is read from the files once it has finished.
async function awaitDetachedInstall(cluster, guest, id, deadline) {
  const file = `${DETACH_DIR}/${id}`;
  const script = `if [ -f ${file}.exit ]; then echo PM_DONE; cat ${file}.log 2>/dev/null; echo "PM_EXIT $(cat ${file}.exit)"; rm -f ${file}.sh ${file}.log ${file}.exit; `
    + `elif systemctl is-active --quiet upc-patch-${id} 2>/dev/null; then echo PM_RUNNING; else echo PM_GONE; fi`;
  while (Date.now() < deadline) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, 15000));
    // eslint-disable-next-line no-await-in-loop
    const result = await proxmox.vmAgentExec(cluster.url, cluster.token, guest.node, guest.vmid, ['/bin/sh', '-c', script], { timeoutMs: 60000, fast: true }).catch(() => null);
    const out = String(result?.out || '');
    if (/^PM_DONE/.test(out)) {
      const exit = Number((out.match(/PM_EXIT (\d+)\s*$/) || [])[1]);
      return { exitcode: Number.isFinite(exit) ? exit : 1, out: out.replace(/^PM_DONE\n?/, '').replace(/PM_EXIT \d+\s*$/, ''), err: '' };
    }
    if (/^PM_GONE/.test(out)) return { exitcode: 1, out: '', err: 'The installation in the VM stopped without a result (guest agent restarted). Click Check, then Install again.' };
  }
  throw new Error('The command in the VM did not finish in time');
}

function parseVmCheck(output) {
  const manager = (output.match(/PM_MANAGER=(\w+)/) || [])[1] || 'none';
  const updates = output.split('\n').filter((line) => line.startsWith('PM_PKG ')).map((line) => {
    const [, name, from, to] = line.trim().split(/\s+/);
    return { name: String(name || '').replace(/\.(x86_64|noarch|aarch64|i686)$/, ''), from: from === '-' ? '' : String(from || ''), to: String(to || ''), title: '' };
  }).filter((item) => item.name);
  const sources = new Map(output.split('\n').filter((line) => line.startsWith('PM_SRC ')).map((line) => line.trim().split(/\s+/).slice(1, 3)));
  // 1.5.124: PM_SRC does not depend on the language of the guest. A package that only appears there is
  // still a pending update (containers on a Tik up to 1.8.0), just without version numbers.
  const known = new Set(updates.map((item) => item.name));
  sources.forEach((_, name) => { if (!known.has(name)) updates.push({ name, from: '', to: '', title: '' }); });
  updates.forEach((item) => { if (sources.get(item.name) && sources.get(item.name) !== item.name) item.src = sources.get(item.name); });
  const osLine = (output.match(/^PM_OS (\S+) (\S+)/m) || []);
  const os = osLine[1] ? { id: osLine[1].replace(/"/g, ''), version: osLine[2].replace(/"/g, '') } : null;
  return { manager, updates, os, reboot: /PM_REBOOT=1/.test(output), warn: /PM_WARN=update-failed/.test(output), dpkgBroken: /PM_DPKG_BROKEN/.test(output) };
}

/* 1.5.121 Windows: the Windows Update Agent (COM object Microsoft.Update.Session) in the VM. The
   guest agent runs as LocalSystem, so the search, download and installation run locally with full
   rights. Only software updates (no drivers), as Windows Update or the WSUS of the VM offer them.
   The installer never restarts Windows by itself; RebootRequired is reported and a restart stays a
   button (plus a mail to the administrators). PATCH_WINDOWS=0 leaves Windows out as before. */
const windowsEnabled = () => process.env.PATCH_WINDOWS !== '0';
const WINDOWS_TIMEOUT_MS = Math.max(30, Number(process.env.PATCH_WINDOWS_TIMEOUT_MIN) || 240) * 60 * 1000;
const WIN_COMMON = [
  '$ErrorActionPreference = "Stop"',
  '$ProgressPreference = "SilentlyContinue"',
  'try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch { }',
  'function Out-Line($text) { [Console]::Out.WriteLine(([string]$text -replace "[\\r\\n]+", " ")) }',
  'function Get-Pending($session) {',
  '  $searcher = $session.CreateUpdateSearcher()',
  "  return $searcher.Search(\"IsInstalled=0 and IsHidden=0 and Type='Software'\").Updates",
  '}',
  'function Write-Os {',
  '  try { $os = Get-CimInstance Win32_OperatingSystem; Out-Line ("PM_OS windows " + $os.Version); Out-Line ("PM_CAPTION " + $os.Caption) } catch { Out-Line "PM_OS windows 0" }',
  '}',
  'function Write-Reboot {',
  '  $pending = $false',
  '  try { $pending = (New-Object -ComObject Microsoft.Update.SystemInfo).RebootRequired } catch { }',
  '  if (Test-Path "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Component Based Servicing\\RebootPending") { $pending = $true }',
  '  if ($pending) { Out-Line "PM_REBOOT=1" }',
  '}'
];
const WIN_CHECK = [...WIN_COMMON,
  'Out-Line "PM_MANAGER=windows"',
  'try {',
  '  $session = New-Object -ComObject Microsoft.Update.Session',
  '  $session.ClientApplicationID = "UPC"',
  '  foreach ($u in (Get-Pending $session)) {',
  '    $kb = (@($u.KBArticleIDs) | ForEach-Object { "KB$_" }) -join ","',
  '    $title = ([string]$u.Title) -replace "\\|", "/"',
  '    Out-Line ("PM_WIN|" + $kb + "|" + $u.MsrcSeverity + "|" + [int64]$u.MaxDownloadSize + "|" + $title)',
  '  }',
  '} catch { Out-Line ("PM_ERROR " + $_.Exception.Message); Write-Os; exit 3 }',
  'Write-Reboot', 'Write-Os', 'exit 0'
].join('\n');
const WIN_INSTALL = [...WIN_COMMON,
  'try {',
  '  $session = New-Object -ComObject Microsoft.Update.Session',
  '  $session.ClientApplicationID = "UPC"',
  '  $list = New-Object -ComObject Microsoft.Update.UpdateColl',
  '  foreach ($u in (Get-Pending $session)) { if (-not $u.EulaAccepted) { $u.AcceptEula() }; [void]$list.Add($u) }',
  '  if ($list.Count -eq 0) { Out-Line "No updates to install."; Write-Reboot; exit 0 }',
  '  Out-Line ("Downloading " + $list.Count + " updates")',
  '  $downloader = $session.CreateUpdateDownloader(); $downloader.Updates = $list; [void]$downloader.Download()',
  '  $ready = New-Object -ComObject Microsoft.Update.UpdateColl',
  '  foreach ($u in $list) { if ($u.IsDownloaded) { [void]$ready.Add($u) } else { Out-Line ("Not downloaded: " + $u.Title) } }',
  '  if ($ready.Count -eq 0) { Out-Line "PM_ERROR Nothing could be downloaded."; exit 4 }',
  '  Out-Line ("Installing " + $ready.Count + " updates")',
  '  $installer = $session.CreateUpdateInstaller(); $installer.Updates = $ready',
  '  try { $installer.AllowSourcePrompts = $false; $installer.ForceQuiet = $true } catch { }',
  '  $result = $installer.Install()',
  '  $names = @{ 2 = "installed"; 3 = "installed with errors"; 4 = "failed"; 5 = "aborted" }',
  '  for ($i = 0; $i -lt $ready.Count; $i++) { $code = [int]$result.GetUpdateResult($i).ResultCode; Out-Line ("  " + $names[$code] + ": " + $ready.Item($i).Title) }',
  '  if ($result.RebootRequired) { Out-Line "PM_REBOOT=1" } else { Write-Reboot }',
  '  if ([int]$result.ResultCode -eq 2 -or [int]$result.ResultCode -eq 3) { exit 0 }',
  '  exit 1',
  '} catch { Out-Line ("PM_ERROR " + $_.Exception.Message); exit 3 }'
].join('\n');
const powershell = (script) => ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];

// 1.5.122: fixUtf8 (Latin-1 from the guest agent back to UTF-8) lives in guestText.js since 1.5.149.

// 1.5.149: an interrupted dpkg run found by the check, and a failed installation that asks for "dpkg --configure -a"
const DPKG_MANUAL = 'An earlier package installation was interrupted. Run dpkg --configure -a in the guest.';
const DPKG_TIK = 'An earlier package installation was interrupted (dpkg --configure -a). Update the Tik to 1.8.1 (Clusters, Tiks, Update all), then Install repairs it.';
// 1.5.162: the same for the node itself (Tik 1.9.1 repairs it before the installation)
const DPKG_NODE_MANUAL = 'An earlier package installation on this node was interrupted. Run dpkg --configure -a on the node.';
const DPKG_NODE_TIK = 'An earlier package installation on this node was interrupted (dpkg --configure -a). Update the Tik to 1.9.1 (Clusters, Tiks, Update all), then Install repairs it.';
function nodeFailedMessage(exitCode, output, canRepair) {
  if (needsDpkgRepair(output)) {
    if (!aptRepairEnabled()) return DPKG_NODE_MANUAL;
    return canRepair ? 'The automatic repair of an interrupted package installation (dpkg --configure -a) did not help. See the log.' : DPKG_NODE_TIK;
  }
  return `Installation failed (exit code ${exitCode}).`;
}
function checkMessage(parsed, canRepair) {
  if (parsed.dpkgBroken) {
    if (!aptRepairEnabled()) return DPKG_MANUAL;
    return canRepair ? 'An earlier package installation was interrupted. Install repairs it first (dpkg --configure -a).' : DPKG_TIK;
  }
  return parsed.warn ? 'The package lists could not be refreshed; the list may be old.' : null;
}
function failedMessage(exitCode, output, canRepair) {
  if (needsDpkgRepair(output)) {
    if (!aptRepairEnabled()) return DPKG_MANUAL;
    return canRepair ? 'The automatic repair of an interrupted package installation (dpkg --configure -a) did not help. See the log.' : DPKG_TIK;
  }
  return `Installation failed (exit code ${exitCode}).`;
}

function parseWindowsCheck(output) {
  const text = fixUtf8(output);
  const updates = text.split(/\r?\n/).filter((line) => line.startsWith('PM_WIN|')).map((line) => {
    const [, kb, severity, size, ...rest] = line.split('|');
    const title = rest.join('|').trim();
    return { name: (kb || title).slice(0, 80), kb: kb || '', from: '', to: kb || '', title: title.slice(0, 200), severity: String(severity || '').trim(), size: Number(size) || 0 };
  }).filter((item) => item.name);
  const error = ((text.match(/^PM_ERROR (.+)$/m) || [])[1] || '').trim();
  const version = (text.match(/^PM_OS windows (\S+)/m) || [])[1] || '';
  const caption = ((text.match(/^PM_CAPTION (.+)$/m) || [])[1] || '').trim();
  return { updates, reboot: /PM_REBOOT=1/.test(text), error, os: version && version !== '0' ? { id: 'windows', version, name: caption } : null };
}

// Windows Update errors as text an administrator can act on
function windowsError(message) {
  const text = String(message || '');
  if (/0x8024402C|0x80072EE2|0x80072EFD|0x80072F8F|0x8024401C/i.test(text)) return 'Windows Update cannot reach its update server (Microsoft or WSUS). Check the network and proxy of the VM.';
  if (/0x80070422/i.test(text)) return 'The Windows Update service is switched off in the VM (service wuauserv).';
  if (/0x8024001E|0x80240016|0x8024A000/i.test(text)) return 'Windows Update is busy in the VM (another installation or a pending restart). Try again later.';
  return `Windows Update: ${text.slice(0, 250)}`;
}

async function checkWindows(cluster, guest, base, key) {
  if (guest.status !== 'running') {
    await save(key, { ...base, state: 'stopped', manager: 'windows', message: 'The VM is not running.' });
    return;
  }
  try {
    const result = await proxmox.vmAgentExec(cluster.url, cluster.token, guest.node, guest.vmid, powershell(WIN_CHECK), { timeoutMs: 20 * 60 * 1000 });
    const parsed = parseWindowsCheck(`${result.out}\n${result.err}`); // fixUtf8 inside
    if (parsed.error || result.exitcode !== 0) {
      await save(key, { ...base, state: 'error', manager: 'windows', os_json: parsed.os ? JSON.stringify(parsed.os) : null,
        message: parsed.error ? windowsError(parsed.error) : `The check failed (exit code ${result.exitcode}).` });
      return;
    }
    const previous = await get('SELECT reboot_required, installed_at FROM patch_targets WHERE target_key = ?', [key]).catch(() => null);
    const uptime = Number(guest.uptime || 0);
    const restartedSince = uptime > 0 && previous?.installed_at && Date.now() - uptime * 1000 > new Date(previous.installed_at).getTime();
    const keepReboot = Number(previous?.reboot_required || 0) === 1 && !restartedSince;
    // no CVSS data for Windows updates (OSV has none): the vulnerability columns stay empty
    await save(key, { ...base, state: parsed.updates.length ? 'updates' : 'current', manager: 'windows', updates_json: JSON.stringify(parsed.updates),
      os_json: parsed.os ? JSON.stringify(parsed.os) : null, reboot_required: parsed.reboot || keepReboot ? 1 : 0, message: null,
      vulns_json: '[]', vuln_max: null, vuln_count: 0, vuln_state: 'unsupported' });
  } catch (error) {
    const agentMissing = /agent|not running/i.test(String(error.message));
    await save(key, { ...base, state: 'error', manager: 'windows',
      message: agentMissing ? 'The QEMU guest agent does not answer. Install the guest agent in Windows (virtio-win-guest-tools).' : String(error.message || error).slice(0, 300) });
  }
}

async function installWindows(cluster, guest) {
  const key = targetKey('vm', cluster.id, guest.node, guest.vmid);
  const result = await proxmox.vmAgentExec(cluster.url, cluster.token, guest.node, guest.vmid, powershell(WIN_INSTALL), { timeoutMs: WINDOWS_TIMEOUT_MS });
  const output = fixUtf8(`${result.out || ''}${result.err ? `\n${result.err}` : ''}`.trim());
  const error = ((output.match(/^PM_ERROR (.+)$/m) || [])[1] || '').trim();
  if (result.exitcode !== 0) {
    await save(key, { state: 'error', message: error ? windowsError(error) : `Installation failed (exit code ${result.exitcode}).`, action_log: output.slice(-20000) });
    throw httpError(`Installing the updates in ${guest.name} failed. See the log.`, 502);
  }
  const reboot = /PM_REBOOT=1/.test(output);
  await save(key, { state: 'current', updates_json: '[]', reboot_required: reboot ? 1 : 0, message: null, action_log: output.slice(-20000), installed_at: new Date().toISOString() });
  // never a restart here: a warning on the Updates page and one mail to the administrators
  if (reboot) notifyWindowsRestart().catch((mailError) => console.warn('[patches] windows restart mail:', mailError.message));
  checkVm(cluster, guest).catch(() => {});
  return { rebootRequired: reboot };
}

const isWindows = (guest) => /^(win|w2k)/i.test(String(guest.ostype || '')) || /windows/i.test(String(guest.name || '') + String(guest.tags || ''));

async function checkVm(cluster, guest) {
  const key = targetKey('vm', cluster.id, guest.node, guest.vmid);
  const base = { kind: 'vm', cluster_id: cluster.id, node: guest.node, vmid: Number(guest.vmid), name: guest.name, checked_at: new Date().toISOString() };
  // 1.5.112: Windows is recognised by the ostype of the VM config first, so a stopped Windows VM
  // (no guest agent to ask) is left out too. PATCH_WINDOWS_BY_OSTYPE=0 turns this check off.
  if (process.env.PATCH_WINDOWS_BY_OSTYPE !== '0') {
    const ostype = await proxmox.vmOsType(cluster.url, cluster.token, guest.node, guest.vmid).catch(() => '');
    if (isWindows({ ...guest, ostype })) {
      if (windowsEnabled()) { await checkWindows(cluster, guest, base, key); return; }
      await save(key, { ...base, state: 'windows', updates_json: '[]', message: null });
      return;
    }
  }
  if (guest.status !== 'running') {
    await save(key, { ...base, state: 'stopped', message: 'The VM is not running.' });
    return;
  }
  try {
    // Windows is not handled here (Windows Update); such VMs are left out of the list.
    const os = await proxmox.vmAgentOsInfo(cluster.url, cluster.token, guest.node, guest.vmid).catch(() => null);
    if (os && (os.id === 'mswindows' || /windows/i.test(String(os.name || '')))) {
      if (windowsEnabled()) { await checkWindows(cluster, guest, base, key); return; }
      await save(key, { ...base, state: 'windows', updates_json: '[]', message: null });
      return;
    }
    const result = await proxmox.vmAgentExec(cluster.url, cluster.token, guest.node, guest.vmid, ['/bin/sh', '-c', VM_CHECK], { timeoutMs: 10 * 60 * 1000 });
    const parsed = parseVmCheck(`${result.out}\n${result.err}`);
    if (parsed.manager === 'none') {
      await save(key, { ...base, state: 'unsupported', manager: null, updates_json: '[]', message: 'No supported package manager (apt or dnf).' });
      return;
    }
    // A restart found earlier stays required until the VM was really restarted (dnf without
    // needs-restarting, or a kernel update the check cannot see).
    const previous = await get('SELECT reboot_required, installed_at FROM patch_targets WHERE target_key = ?', [key]).catch(() => null);
    const uptime = Number(guest.uptime || 0);
    const restartedSince = uptime > 0 && previous?.installed_at && Date.now() - uptime * 1000 > new Date(previous.installed_at).getTime();
    const keepReboot = Number(previous?.reboot_required || 0) === 1 && !restartedSince;
    await save(key, { ...base, state: parsed.updates.length ? 'updates' : 'current', manager: parsed.manager, updates_json: JSON.stringify(parsed.updates), os_json: parsed.os ? JSON.stringify(parsed.os) : null,
      reboot_required: parsed.reboot || keepReboot ? 1 : 0, message: checkMessage(parsed, true) });
    await scanTarget(key);
  } catch (error) {
    const agentMissing = /agent|QEMU guest agent|not running/i.test(String(error.message));
    await save(key, { ...base, state: 'error', message: agentMissing ? 'The QEMU guest agent does not answer. Install and start qemu-guest-agent in the VM.' : String(error.message || error).slice(0, 300) });
  }
}

async function findGuest(cluster, vmid) {
  const guests = await proxmox.getClusterResources(cluster.url, cluster.token);
  const guest = guests.find((item) => Number(item.vmid) === Number(vmid) && item.type === 'qemu');
  if (!guest) throw httpError('VM not found.', 404);
  return guest;
}

async function installVm(cluster, vmid) {
  const guest = await findGuest(cluster, vmid);
  const key = targetKey('vm', cluster.id, guest.node, guest.vmid);
  if (guest.status !== 'running') throw httpError('The VM is not running.', 409);
  const known = await get('SELECT manager FROM patch_targets WHERE target_key = ?', [key]).catch(() => null);
  if (known?.manager === 'windows') {
    if (!windowsEnabled()) throw httpError('Windows updates are switched off (PATCH_WINDOWS=0).', 409);
    return installWindows(cluster, guest);
  }
  const before = await get('SELECT updates_json FROM patch_targets WHERE target_key = ?', [key]);
  let updates = [];
  try { updates = JSON.parse(before?.updates_json || '[]'); } catch (_) { updates = []; }
  const id = crypto.randomBytes(6).toString('hex');
  const deadline = Date.now() + INSTALL_TIMEOUT_MS;
  const result = await proxmox.vmAgentExec(cluster.url, cluster.token, guest.node, guest.vmid, ['/bin/sh', '-c', vmInstall(id)], { timeoutMs: INSTALL_TIMEOUT_MS, lostAfter: 8 })
    .catch((error) => {
      if (error.code === 'GUEST_AGENT_LOST' && detachEnabled()) return awaitDetachedInstall(cluster, guest, id, deadline);
      throw error;
    });
  // 1.5.149: umlauts of a German guest (Latin-1 from the guest agent)
  const output = fixUtf8(`${result.out || ''}${result.err ? `\n${result.err}` : ''}`.trim());
  if (result.exitcode !== 0) {
    await save(key, { state: 'error', message: failedMessage(result.exitcode, output, true), action_log: output.slice(-20000) });
    throw httpError(`Installing the updates in ${guest.name} failed. See the log.`, 502);
  }
  const reboot = /PM_REBOOT=1/.test(output) || needsReboot(updates);
  const security = await get('SELECT vuln_max FROM patch_targets WHERE target_key = ?', [key]).catch(() => null);
  await save(key, { state: 'current', updates_json: '[]', reboot_required: reboot ? 1 : 0, message: null, action_log: output.slice(-20000), installed_at: new Date().toISOString(),
    vulns_json: '[]', vuln_count: 0, vuln_max: null, security_reboot_max: reboot && security?.vuln_max !== null && security?.vuln_max !== undefined ? security.vuln_max : null });
  checkVm(cluster, guest).catch(() => {});
  return { rebootRequired: reboot };
}

async function rebootVm(cluster, vmid) {
  const guest = await findGuest(cluster, vmid);
  const key = targetKey('vm', cluster.id, guest.node, guest.vmid);
  await proxmox.powerAction(cluster.url, cluster.token, guest.node, 'qemu', guest.vmid, 'reboot');
  await save(key, { reboot_required: 0, message: null });
  setTimeout(() => checkVm(cluster, { ...guest, status: 'running' }).catch(() => {}), 120000).unref?.();
  return { ok: true };
}

/* ---------------------------------------------------------------- 1.5.113 LXC containers */

const LXC_TIK_MESSAGES = {
  missing: 'No Tik on this node. Install the Tik on the node (Clusters, Tiks) to update its containers.',
  offline: 'The Tik of this node is offline.',
  'too-old': 'The Tik of this node is too old. Update it to 1.7.0 or newer (Clusters, Tiks, Update all).',
  refused: 'This node does not allow container updates (TIKS_ALLOW_LXC_PATCH=0).'
};

async function lxcTikReady(clusterId, node) {
  const state = nodeAgent.lxcPatchState(clusterId, node);
  if (state === 'ready') return { ok: true };
  if (state === 'offline') {
    const registered = (await nodeAgent.status(clusterId, node).catch(() => null))?.registered;
    return { ok: false, message: registered ? LXC_TIK_MESSAGES.offline : LXC_TIK_MESSAGES.missing };
  }
  return { ok: false, message: LXC_TIK_MESSAGES[state] || LXC_TIK_MESSAGES.missing };
}

// 1.5.124: a stored Tik error is only the state at the time of the check. If the Tik was offline during the daily
// check, its containers kept "offline" until the next day although it was connected again. Now the overview shows the
// current state of the Tik, and the containers are checked again as soon as it is back (scheduler and Updates page).
// PATCH_TIK_RECHECK=0 switches both off.
const TIK_RECHECK_PAUSE_MS = 10 * 60 * 1000; // per container, so a Tik that comes and goes does not cause endless checks
const tikRecheckedAt = new Map(); // target_key -> time
const tikRecheckEnabled = () => process.env.PATCH_TIK_RECHECK !== '0';
const tikStateError = (row) => row?.state === 'error' && Object.values(LXC_TIK_MESSAGES).includes(row.message);
// The Tik went away between the check of its state and the command
const tikCommandError = (row) => row?.state === 'error' && /^Tik (on .+ (is offline|did not pick up the command)|did not report a result|key was rotated)/.test(String(row.message || ''));

function recheckAfterTik(cluster, lxcs, known) {
  if (!tikRecheckEnabled() || process.env.PATCH_MANAGEMENT === '0' || checkAllRunning) return;
  const byNode = new Map();
  for (const guest of lxcs) {
    const key = targetKey('lxc', cluster.id, guest.node, guest.vmid);
    const row = known.get(key);
    if (!tikStateError(row) && !tikCommandError(row)) continue;
    if (running.has(key) || Date.now() - (tikRecheckedAt.get(key) || 0) < TIK_RECHECK_PAUSE_MS) continue;
    if (nodeAgent.lxcPatchState(cluster.id, guest.node) !== 'ready') continue;
    tikRecheckedAt.set(key, Date.now());
    running.set(key, 'check');
    byNode.set(guest.node, [...(byNode.get(guest.node) || []), { key, guest }]);
  }
  // one container at a time per node, the nodes side by side
  for (const items of byNode.values()) {
    (async () => {
      for (const { key, guest } of items) {
        try {
          // eslint-disable-next-line no-await-in-loop
          await checkLxc(cluster, guest);
        } catch (error) {
          console.warn(`[patches] check of container ${guest.vmid}:`, error.message);
        } finally {
          running.delete(key);
        }
      }
    })();
  }
}

// Every minute from the scheduler; asks Proxmox only when a container has a stored Tik error and its Tik is back.
async function recheckTikErrors() {
  if (!tikRecheckEnabled() || !lxcEnabled() || checkAllRunning) return;
  await ensureSchema();
  const rows = (await all("SELECT target_key, cluster_id, node, state, message FROM patch_targets WHERE kind = 'lxc' AND state = 'error'"))
    .filter((row) => (tikStateError(row) || tikCommandError(row)) && !running.has(row.target_key)
      && Date.now() - (tikRecheckedAt.get(row.target_key) || 0) >= TIK_RECHECK_PAUSE_MS
      && nodeAgent.lxcPatchState(row.cluster_id, row.node) === 'ready');
  if (!rows.length || await nodesOnly()) return;
  const known = new Map(rows.map((row) => [row.target_key, row]));
  for (const row of await clusters()) {
    if (!rows.some((item) => Number(item.cluster_id) === Number(row.id))) continue;
    const cluster = { ...row, token: decrypt(row.api_token) };
    // eslint-disable-next-line no-await-in-loop
    const guests = await proxmox.getClusterResources(cluster.url, cluster.token).catch(() => []);
    recheckAfterTik(cluster, guests.filter((item) => item.type === 'lxc' && Number(item.template || 0) !== 1), known);
  }
  // containers that are gone or moved: do not ask Proxmox every minute for their old rows
  rows.forEach((row) => { if (!running.has(row.target_key)) tikRecheckedAt.set(row.target_key, Date.now()); });
}

// The stored row with the current state of the Tik instead of the one at the time of the check.
async function withCurrentTik(row, clusterId, node) {
  if (!tikRecheckEnabled() || !tikStateError(row)) return row;
  const ready = await lxcTikReady(clusterId, node);
  return ready.ok ? { ...row, state: 'unknown', message: null, checked_at: null } : { ...row, message: ready.message };
}

async function checkLxc(cluster, guest) {
  const key = targetKey('lxc', cluster.id, guest.node, guest.vmid);
  const base = { kind: 'lxc', cluster_id: cluster.id, node: guest.node, vmid: Number(guest.vmid), name: guest.name, checked_at: new Date().toISOString() };
  if (guest.status !== 'running') {
    await save(key, { ...base, state: 'stopped', message: 'The container is not running.' });
    return;
  }
  const ready = await lxcTikReady(cluster.id, guest.node);
  if (!ready.ok) {
    await save(key, { ...base, state: 'error', message: ready.message });
    return;
  }
  try {
    const result = await nodeAgent.runLxcPatch({ clusterId: cluster.id, node: guest.node, vmid: guest.vmid, mode: 'check', timeoutMs: 10 * 60 * 1000 });
    const parsed = parseVmCheck(`${result.stdout || ''}\n${result.stderr || ''}`);
    if (result.exitCode !== 0 && parsed.manager === 'none') throw new Error(String(result.stderr || `exit code ${result.exitCode}`).trim().slice(0, 300));
    if (parsed.manager === 'none') {
      await save(key, { ...base, state: 'unsupported', manager: null, updates_json: '[]', message: 'No supported package manager (apt or dnf).' });
      return;
    }
    const previous = await get('SELECT reboot_required, installed_at FROM patch_targets WHERE target_key = ?', [key]).catch(() => null);
    const uptime = Number(guest.uptime || 0);
    const restartedSince = uptime > 0 && previous?.installed_at && Date.now() - uptime * 1000 > new Date(previous.installed_at).getTime();
    const keepReboot = Number(previous?.reboot_required || 0) === 1 && !restartedSince;
    await save(key, { ...base, state: parsed.updates.length ? 'updates' : 'current', manager: parsed.manager, updates_json: JSON.stringify(parsed.updates), os_json: parsed.os ? JSON.stringify(parsed.os) : null,
      reboot_required: parsed.reboot || keepReboot ? 1 : 0, message: checkMessage(parsed, nodeAgent.supportsLxcRepair(cluster.id, guest.node)) });
    await scanTarget(key);
  } catch (error) {
    await save(key, { ...base, state: 'error', message: String(error.message || error).slice(0, 300) });
  }
}

async function findContainer(cluster, vmid) {
  const guests = await proxmox.getClusterResources(cluster.url, cluster.token);
  const guest = guests.find((item) => Number(item.vmid) === Number(vmid) && item.type === 'lxc');
  if (!guest) throw httpError('Container not found.', 404);
  return guest;
}

async function installLxc(cluster, guest) {
  const key = targetKey('lxc', cluster.id, guest.node, guest.vmid);
  if (guest.status !== 'running') throw httpError('The container is not running.', 409);
  const ready = await lxcTikReady(cluster.id, guest.node);
  if (!ready.ok) throw httpError(ready.message, 409);
  const before = await get('SELECT updates_json, vuln_max FROM patch_targets WHERE target_key = ?', [key]);
  let updates = [];
  try { updates = JSON.parse(before?.updates_json || '[]'); } catch (_) { updates = []; }
  const result = await nodeAgent.runLxcPatch({ clusterId: cluster.id, node: guest.node, vmid: guest.vmid, mode: 'install', timeoutMs: INSTALL_TIMEOUT_MS });
  const output = `${result.stdout || ''}${result.stderr ? `\n${result.stderr}` : ''}`.trim();
  if (result.exitCode !== 0) {
    await save(key, { state: 'error', message: failedMessage(result.exitCode, output, nodeAgent.supportsLxcRepair(cluster.id, guest.node)), action_log: output.slice(-20000) });
    throw httpError(`Installing the updates in ${guest.name} failed. See the log.`, 502);
  }
  const reboot = /PM_REBOOT=1/.test(output) || needsReboot(updates);
  await save(key, { state: 'current', updates_json: '[]', reboot_required: reboot ? 1 : 0, message: null, action_log: output.slice(-20000), installed_at: new Date().toISOString(),
    vulns_json: '[]', vuln_count: 0, vuln_max: null, security_reboot_max: reboot && before?.vuln_max !== null && before?.vuln_max !== undefined ? before.vuln_max : null });
  checkLxc(cluster, guest).catch(() => {});
  return { rebootRequired: reboot };
}

async function rebootLxc(cluster, guest) {
  const key = targetKey('lxc', cluster.id, guest.node, guest.vmid);
  await proxmox.powerAction(cluster.url, cluster.token, guest.node, 'lxc', guest.vmid, 'reboot');
  await save(key, { reboot_required: 0, message: null });
  setTimeout(() => checkLxc(cluster, { ...guest, status: 'running' }).catch(() => {}), 60000).unref?.();
  return { ok: true };
}

/* ---------------------------------------------------------------- overview and actions */

// 1.5.97: in "Share with friends" the VMs belong to the users; the administrator patches only the nodes.
async function nodesOnly() {
  const row = await get("SELECT value FROM settings WHERE key = 'portal_mode'").catch(() => null);
  return String(row?.value || '') !== 'personal';
}

// 1.5.161: guests that are a connected Backup Server (target_key -> pbsId). In "Share with friends" such a
// guest is still patched by the administrator, unless it belongs to a user.
async function pbsGuestKeys(skipVms) {
  const keys = new Map();
  (await pbsGuest.links().catch(() => new Map())).forEach((link, id) => { if (!skipVms || !link.owned) keys.set(link.key, Number(id)); });
  return keys;
}

async function discover() {
  const skipVms = await nodesOnly();
  const pbsKeys = await pbsGuestKeys(skipVms);
  const isPbs = (clusterId, guest) => pbsKeys.has(`${guest.type === 'lxc' ? 'lxc' : 'vm'}:${clusterId}:${guest.vmid}`);
  const list = [];
  for (const row of await clusters()) {
    const cluster = { ...row, token: decrypt(row.api_token) };
    let nodes = [];
    let guests = [];
    try { nodes = nodePatchOn(row) ? await proxmox.getClusterNodes(cluster.url, cluster.token) : []; } catch (_) { nodes = []; } // 1.5.140
    try { guests = await proxmox.getClusterResources(cluster.url, cluster.token); } catch (_) { guests = []; }
    list.push({ cluster, nodes, vms: guests.filter((item) => item.type === 'qemu' && Number(item.template || 0) !== 1 && (windowsEnabled() || !isWindows(item)) && (!skipVms || isPbs(cluster.id, item))),
      lxcs: !lxcEnabled() ? [] : guests.filter((item) => item.type === 'lxc' && Number(item.template || 0) !== 1 && (!skipVms || isPbs(cluster.id, item))) });
  }
  list.pbsKeys = pbsKeys;
  return list;
}

async function checkAll() {
  await ensureSchema();
  for (const { cluster, nodes, vms, lxcs } of await discover()) {
    for (const node of nodes) {
      if (node.status !== 'online') continue;
      // eslint-disable-next-line no-await-in-loop
      if (!running.has(targetKey('node', cluster.id, node.node))) await checkNode(cluster, node.node);
    }
    for (const guest of vms) {
      // eslint-disable-next-line no-await-in-loop
      if (!running.has(targetKey('vm', cluster.id, guest.node, guest.vmid))) await checkVm(cluster, guest);
    }
    for (const guest of lxcs) {
      // eslint-disable-next-line no-await-in-loop
      if (!running.has(targetKey('lxc', cluster.id, guest.node, guest.vmid))) await checkLxc(cluster, guest);
    }
  }
  await run("INSERT INTO settings (key, value, created_at, updated_at) VALUES ('patch_last_check', ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP", [new Date().toISOString()]);
  await afterCheck().catch((error) => console.warn('[patches] security follow-up:', error.message));
}

let checkAllRunning = null;
function startCheckAll() {
  if (!checkAllRunning) checkAllRunning = checkAll().catch((error) => console.warn('[patches] check failed:', error.message)).finally(() => { checkAllRunning = null; });
  return checkAllRunning;
}

// 1.5.122: the ostype of VMs that were never checked (or have no package manager stored yet), so a Windows VM
// shows under "Windows VMs" right away and not as "Not checked" under "Linux VMs". Cached for 30 minutes;
// at most 6 config reads run at the same time.
const osTypeCache = new Map(); // "cluster:vmid" -> { ostype, at }
const OSTYPE_TTL_MS = 30 * 60 * 1000;
async function vmOsTypes(cluster, guests) {
  const result = new Map();
  const todo = [];
  guests.forEach((guest) => {
    const cacheKey = `${cluster.id}:${guest.vmid}`;
    const cached = osTypeCache.get(cacheKey);
    if (cached && Date.now() - cached.at < OSTYPE_TTL_MS) result.set(Number(guest.vmid), cached.ostype);
    else todo.push(guest);
  });
  for (let index = 0; index < todo.length; index += 6) {
    // eslint-disable-next-line no-await-in-loop
    await Promise.all(todo.slice(index, index + 6).map(async (guest) => {
      const ostype = await proxmox.vmOsType(cluster.url, cluster.token, guest.node, guest.vmid).catch(() => null);
      if (ostype === null) return; // not readable now: ask again next time
      osTypeCache.set(`${cluster.id}:${guest.vmid}`, { ostype, at: Date.now() });
      result.set(Number(guest.vmid), ostype);
    }));
  }
  return result;
}

async function overview() {
  await ensureSchema();
  const rows = await all('SELECT * FROM patch_targets ORDER BY kind DESC, cluster_id, node, vmid');
  const known = new Map(rows.map((row) => [row.target_key, row]));
  const clusterRows = await clusters();
  await resumeReboots(clusterRows);
  const names = new Map(clusterRows.map((row) => [Number(row.id), row.name]));
  const result = [];
  const found = await discover();
  for (const { cluster, nodes, vms, lxcs } of found) {
    const agentStates = await nodeAgent.statusAll(cluster.id, nodes.map((item) => item.node)).catch(() => ({}));
    nodes.forEach((node) => {
      const key = targetKey('node', cluster.id, node.node);
      result.push(present(known.get(key), { key, kind: 'node', clusterId: cluster.id, clusterName: cluster.name, node: node.node, name: node.node, online: node.status === 'online',
        agent: agentStateFor(agentStates, cluster.id, node.node) }));
      known.delete(key);
    });
    const unsure = windowsEnabled() ? vms.filter((guest) => !known.get(targetKey('vm', cluster.id, guest.node, guest.vmid))?.manager) : [];
    const osTypes = unsure.length ? await vmOsTypes(cluster, unsure).catch(() => new Map()) : new Map();
    vms.forEach((guest) => {
      const key = targetKey('vm', cluster.id, guest.node, guest.vmid);
      if (known.get(key)?.state === 'windows' && !windowsEnabled()) return;
      const windowsHint = windowsEnabled() && isWindows({ ...guest, ostype: osTypes.get(Number(guest.vmid)) || '' });
      result.push(present(known.get(key), { key, kind: 'vm', clusterId: cluster.id, clusterName: cluster.name, node: guest.node, vmid: Number(guest.vmid), name: guest.name, online: guest.status === 'running', windows: windowsHint }));
      known.delete(key);
    });
    recheckAfterTik(cluster, lxcs, known);
    for (const guest of lxcs) {
      const key = targetKey('lxc', cluster.id, guest.node, guest.vmid);
      // eslint-disable-next-line no-await-in-loop
      result.push(present(await withCurrentTik(known.get(key), cluster.id, guest.node), { key, kind: 'lxc', clusterId: cluster.id, clusterName: cluster.name, node: guest.node, vmid: Number(guest.vmid), name: guest.name, online: guest.status === 'running' }));
      known.delete(key);
    }
  }
  // 1.5.161: a guest that is a Backup Server carries its pbsId; the page lists it under "Backup Servers"
  result.forEach((target) => { if (found.pbsKeys.has(target.key)) target.pbsId = found.pbsKeys.get(target.key); });
  const last = await get("SELECT value FROM settings WHERE key = 'patch_last_check'").catch(() => null);
  return {
    targets: result,
    lastCheck: last?.value || null,
    schedule: { time: scheduleTime().label, zone: scheduleZone() },
    checking: !!checkAllRunning,
    rebooting: Object.fromEntries([...rebootingClusters.entries()].map(([id, node]) => [id, node])),
    clusterNames: Object.fromEntries(names),
    nodesOnly: await nodesOnly(),
    lxcDisabled: !lxcEnabled(),
    windowsDisabled: !windowsEnabled(),
    installAllDisabled: process.env.PATCH_INSTALL_ALL === '0', // 1.5.146
    installAllRunning: [...bulkRunning],
    security: { ...(await securitySettings()), online: vuln.enabled(), autoAllowed: process.env.PATCH_AUTO_INSTALL !== '0' }
  };
}

function agentStateFor(states, clusterId, node) {
  const ready = nodeAgent.supportsNodePatch(clusterId, node);
  const entry = (states?.nodes || []).find((item) => String(item.node).toLowerCase() === String(node).toLowerCase());
  if (ready) return 'ready';
  if (entry?.connected) return 'too-old';
  return entry?.registered ? 'offline' : 'missing';
}

function present(row, base) {
  let updates = [];
  try { updates = JSON.parse(row?.updates_json || '[]'); } catch (_) { updates = []; }
  // 1.5.122: Windows titles stored by 1.5.121 with broken umlauts
  if (row?.manager === 'windows') updates = updates.map((item) => ({ ...item, name: fixUtf8(item.name), title: fixUtf8(item.title) }));
  return {
    ...base,
    state: row?.state || 'unknown',
    manager: row?.manager || null,
    // 1.5.121: a Windows VM (checked through Windows Update, or recognised before 1.5.121)
    // 1.5.122: before the first check the ostype of the VM config decides (base.windows); a stored package manager wins
    windows: row?.manager ? row.manager === 'windows' : (row?.state === 'windows' || !!base.windows),
    updates,
    rebootRequired: Number(row?.reboot_required || 0) === 1,
    message: row?.message || null,
    action: running.get(base.key) || (queued.has(base.key) ? 'queued' : null) || row?.action || null,
    // 1.5.149: also Linux logs stored with broken umlauts (guest agent); correct text stays as it is
    log: fixUtf8(row?.action_log || ''),
    checkedAt: row?.checked_at || null,
    installedAt: row?.installed_at || null,
    os: parseJson(row?.os_json, null),
    vulns: parseJson(row?.vulns_json, []),
    vulnMax: row?.vuln_max ?? null,
    vulnCount: Number(row?.vuln_count || 0),
    vulnState: row?.vuln_state || null,
    securityRebootMax: row?.security_reboot_max ?? null
  };
}

// 1.5.151: options.owner = a user updates one of his own servers (user view, "Share with friends");
// the rule "only nodes in Share with friends" is about the administrator and does not apply then.
async function act(kind, clusterId, id, action, options = {}) {
  await ensureSchema();
  const owner = options.owner === true;
  if (owner && kind === 'node') throw httpError('Unknown target.');
  if (!['check', 'install', 'reboot'].includes(action)) throw httpError('Unknown action.');
  const cluster = await clusterById(clusterId);
  let key;
  let guest = null;
  if (kind === 'node') {
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,62}$/.test(String(id))) throw httpError('Invalid node.');
    // 1.5.140: cluster switch "Node updates"
    const managed = await get('SELECT COALESCE(allow_node_patch, 1) AS on_ FROM proxmox_clusters WHERE id = ?', [cluster.id]).catch(() => ({ on_: 1 }));
    if (Number(managed?.on_ ?? 1) !== 1) throw httpError('Node updates are switched off for this cluster (Clusters, Node updates).', 409);
    key = targetKey('node', cluster.id, id);
  } else if (kind === 'vm') {
    if (!owner && await nodesOnly() && !(await pbsGuestKeys(true)).has(targetKey('vm', cluster.id, null, id))) throw httpError('In "Share with friends" only the nodes are patched here; the VMs belong to their users.', 403);
    guest = await findGuest(cluster, id);
    key = targetKey('vm', cluster.id, guest.node, guest.vmid);
  } else if (kind === 'lxc' && lxcEnabled()) {
    if (!owner && await nodesOnly() && !(await pbsGuestKeys(true)).has(targetKey('lxc', cluster.id, null, id))) throw httpError('In "Share with friends" only the nodes are patched here; the containers belong to their users.', 403);
    guest = await findContainer(cluster, id);
    key = targetKey('lxc', cluster.id, guest.node, guest.vmid);
  } else throw httpError('Unknown target.');
  if (running.has(key)) throw httpError('An action is already running for this target.', 409);
  running.set(key, action);
  const work = (async () => {
    try {
      if (kind === 'node') {
        if (action === 'check') return await checkNode(cluster, id);
        if (action === 'install') return await installNode(cluster, id);
        return await rebootNode(cluster, id);
      }
      if (kind === 'lxc') {
        if (action === 'check') return await checkLxc(cluster, guest);
        if (action === 'install') return await installLxc(cluster, guest);
        return await rebootLxc(cluster, guest);
      }
      if (action === 'check') return await checkVm(cluster, guest);
      if (action === 'install') return await installVm(cluster, guest.vmid);
      return await rebootVm(cluster, guest.vmid);
    } finally {
      running.delete(key);
    }
  })();
  // Checks and restarts answer right away; an installation runs in the background and the
  // page shows its state ("Installing") until it is done.
  if (action === 'install') {
    work.catch((error) => save(key, { message: String(error.message || error).slice(0, 300) }).catch(() => {}));
    return { started: true };
  }
  return work;
}

/* ---------------------------------------------------------------- 1.5.146 install all */

const BULK_GROUPS = ['node', 'linux', 'windows', 'lxc'];
// 1.5.161: a Backup Server guest (pbsId) is in no list: "Install all" leaves it to its own row
const bulkGroupOf = (target) => (target.pbsId ? 'pbs' : target.kind === 'node' ? 'node' : target.kind === 'lxc' ? 'lxc' : target.windows ? 'windows' : 'linux');
const bulkReady = (target) => target.online && target.state === 'updates' && target.updates.length > 0 && !target.action
  && (target.kind !== 'node' || target.agent === 'ready');

// Installs the pending updates of every system in one list, one system after another (never a restart).
// Answers right away with the queued systems; the page shows them as queued until their turn comes.
async function installAll(group) {
  if (process.env.PATCH_INSTALL_ALL === '0') throw httpError('"Install all" is switched off (PATCH_INSTALL_ALL=0).', 404);
  if (!BULK_GROUPS.includes(group)) throw httpError('Unknown list.');
  if (group !== 'node' && await nodesOnly()) throw httpError('In "Share with friends" only the nodes are patched here; the VMs belong to their users.', 403);
  if (group === 'lxc' && !lxcEnabled()) throw httpError('Unknown target.');
  if (bulkRunning.has(group)) throw httpError('"Install all" is already running for this list.', 409);
  const { targets } = await overview();
  const list = targets.filter((target) => bulkGroupOf(target) === group && bulkReady(target));
  if (!list.length) throw httpError('There is nothing to install in this list.', 409);
  list.forEach((target) => queued.add(target.key));
  bulkRunning.add(group);
  (async () => {
    try {
      for (const target of list) {
        queued.delete(target.key);
        try {
          // eslint-disable-next-line no-await-in-loop
          await act(target.kind, target.clusterId, target.kind === 'node' ? target.node : target.vmid, 'install');
          // act() starts the installation in the background: wait for it before the next system
          // eslint-disable-next-line no-await-in-loop
          for (let waited = 0; running.has(target.key) && waited < INSTALL_TIMEOUT_MS; waited += 3000) await new Promise((resolve) => setTimeout(resolve, 3000));
        } catch (error) {
          console.warn(`[patches] install all, ${target.name}:`, error.message);
          // eslint-disable-next-line no-await-in-loop
          await save(target.key, { message: String(error.message || error).slice(0, 300) }).catch(() => {});
        }
      }
    } finally {
      list.forEach((target) => queued.delete(target.key));
      bulkRunning.delete(group);
    }
  })();
  return { started: true, count: list.length, names: list.map((target) => target.name) };
}

/* ---------------------------------------------------------------- 1.5.100 vulnerabilities */

function parseJson(text, fallback) {
  try { return text ? JSON.parse(text) : fallback; } catch (_) { return fallback; }
}

async function setting(key) {
  return (await get('SELECT value FROM settings WHERE key = ?', [key]).catch(() => null))?.value || null;
}
async function putSetting(key, value) {
  await run('INSERT INTO settings (key, value, created_at, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP', [key, value]);
}

// autoInstall: install updates that fix a vulnerability with CVSS >= threshold (default off).
// Restarts are never automatic. notify: mail to the administrators when a node is affected.
async function securitySettings() {
  const stored = parseJson(await setting('patch_security'), {});
  const threshold = Number(stored.threshold);
  return { autoInstall: stored.autoInstall === true, threshold: [7, 8, 9].includes(threshold) ? threshold : 8, notify: stored.notify !== false };
}

async function setSecuritySettings(input = {}) {
  const current = await securitySettings();
  const threshold = Number(input.threshold);
  const next = {
    autoInstall: typeof input.autoInstall === 'boolean' ? input.autoInstall : current.autoInstall,
    threshold: [7, 8, 9].includes(threshold) ? threshold : current.threshold,
    notify: typeof input.notify === 'boolean' ? input.notify : current.notify
  };
  await putSetting('patch_security', JSON.stringify(next));
  return next;
}

async function scanTarget(key) {
  if (!vuln.enabled()) return;
  const row = await get('SELECT updates_json, os_json, state FROM patch_targets WHERE target_key = ?', [key]).catch(() => null);
  if (!row) return;
  const updates = parseJson(row.updates_json, []);
  if (!updates.length) {
    await save(key, { vulns_json: '[]', vuln_max: null, vuln_count: 0, vuln_state: 'ok', vuln_checked_at: new Date().toISOString() });
    return;
  }
  try {
    const result = await vuln.scanUpdates(updates, parseJson(row.os_json, null));
    await save(key, { vulns_json: JSON.stringify(result.packages), vuln_max: result.max, vuln_count: result.count,
      vuln_state: result.supported ? 'ok' : 'unsupported', vuln_checked_at: new Date().toISOString() });
  } catch (error) {
    console.warn('[patches] vulnerability check for %s:', key, error.message);
    await save(key, { vuln_state: 'error', vuln_checked_at: new Date().toISOString() });
  }
}

// Nodes (and VMs) that need attention because of a vulnerability at or above the threshold:
// the fixing update is still pending, or it was installed and only the restart is missing.
async function securityAlerts() {
  await ensureSchema();
  const { threshold } = await securitySettings();
  const skipVms = await nodesOnly();
  const names = new Map((await clusters()).map((row) => [Number(row.id), row.name]));
  const rows = await all(`SELECT target_key, kind, cluster_id, node, vmid, name, state, vuln_max, vulns_json, reboot_required, security_reboot_max FROM patch_targets WHERE state != 'windows' AND ${NODE_OFF_FILTER}`).catch(() => all("SELECT target_key, kind, cluster_id, node, vmid, name, state, vuln_max, vulns_json, reboot_required, security_reboot_max FROM patch_targets WHERE state != 'windows'"));
  const alerts = [];
  rows.forEach((row) => {
    if (row.kind !== 'node' && skipVms) return;
    const top = parseJson(row.vulns_json, []).flatMap((pkg) => pkg.vulns || []).sort((a, b) => (b.score ?? -1) - (a.score ?? -1))[0] || null;
    if (row.state === 'updates' && row.vuln_max !== null && row.vuln_max >= threshold) {
      alerts.push({ key: row.target_key, kind: row.kind, clusterId: row.cluster_id, clusterName: names.get(Number(row.cluster_id)) || '', node: row.node, vmid: row.vmid, name: row.name, reason: 'update', score: row.vuln_max, cve: top?.cve || null });
    } else if (Number(row.reboot_required) === 1 && row.security_reboot_max !== null && row.security_reboot_max >= threshold) {
      alerts.push({ key: row.target_key, kind: row.kind, clusterId: row.cluster_id, clusterName: names.get(Number(row.cluster_id)) || '', node: row.node, vmid: row.vmid, name: row.name, reason: 'restart', score: row.security_reboot_max, cve: null });
    }
  });
  return { threshold, alerts: alerts.sort((a, b) => (a.kind === b.kind ? b.score - a.score : a.kind === 'node' ? -1 : 1)) };
}

// After the daily check: install security updates automatically (when switched on, one system at a
// time, never a restart), then mail the administrators about nodes that still need them.
async function afterCheck() {
  const settings = await securitySettings();
  if (settings.autoInstall && process.env.PATCH_AUTO_INSTALL !== '0') {
    const { alerts } = await securityAlerts();
    for (const alert of alerts.filter((item) => item.reason === 'update')) {
      try {
        // eslint-disable-next-line no-await-in-loop
        if (alert.kind === 'node' && !(await nodeAgentReady(alert.clusterId, alert.node)).ok) continue;
        // eslint-disable-next-line no-await-in-loop
        await act(alert.kind, alert.clusterId, alert.kind === 'node' ? alert.node : alert.vmid, 'install');
        // act() starts the installation in the background: wait for it before the next system
        // eslint-disable-next-line no-await-in-loop
        for (let waited = 0; running.has(alert.key) && waited < INSTALL_TIMEOUT_MS; waited += 5000) await new Promise((resolve) => setTimeout(resolve, 5000));
        console.log(`[patches] security updates installed automatically on ${alert.name} (CVSS ${alert.score})`);
      } catch (error) {
        console.warn(`[patches] automatic install on ${alert.name}:`, error.message);
      }
    }
  }
  if (settings.notify) await notifyAdmins();
  await notifyWindowsRestart().catch((error) => console.warn('[patches] windows restart mail:', error.message));
}

// 1.5.121: Windows VMs are never restarted automatically. When one needs a restart after updates
// (installed by UPC, or found by the check), the administrators get one mail about exactly these VMs.
// PATCH_WINDOWS_MAIL=0 switches the mail off; the warning on the Updates page stays.
async function notifyWindowsRestart() {
  if (!windowsEnabled() || process.env.PATCH_WINDOWS_MAIL === '0') return;
  if (await nodesOnly()) return;
  const rows = await all("SELECT target_key, cluster_id, name FROM patch_targets WHERE kind = 'vm' AND manager = 'windows' AND reboot_required = 1 ORDER BY name").catch(() => []);
  const signature = rows.map((row) => row.target_key).sort().join('|');
  if (!rows.length) { await putSetting('patch_windows_notified', ''); return; }
  if (signature === (await setting('patch_windows_notified'))) return; // already told about exactly these
  const names = new Map((await clusters()).map((row) => [Number(row.id), row.name]));
  const vms = rows.map((row) => ({ name: row.name, clusterName: names.get(Number(row.cluster_id)) || '' }));
  const { sendEmail } = require('./emailService');
  const { windowsRestartTemplate } = require('./emailTemplates');
  const recipients = await all("SELECT email, name, preferred_language, preferred_theme FROM users WHERE role = 'admin' AND admin_of_user_id IS NULL AND email IS NOT NULL AND email != ''").catch(() => []);
  let sent = 0;
  for (const user of recipients) {
    const template = windowsRestartTemplate({ name: user.name, vms, path: 'dashboard?tab=updates', language: user.preferred_language || 'en', theme: user.preferred_theme || 'light' });
    // eslint-disable-next-line no-await-in-loop
    const result = await sendEmail(user.email, template.subject, template.text, template.html).catch(() => ({ success: false }));
    if (result?.success) sent += 1;
  }
  if (sent) await putSetting('patch_windows_notified', signature);
}

async function notifyAdmins() {
  const { threshold, alerts } = await securityAlerts();
  const nodes = alerts.filter((item) => item.kind === 'node');
  const signature = nodes.map((item) => `${item.key}:${item.reason}:${item.score}`).sort().join('|');
  if (!nodes.length) { await putSetting('patch_security_notified', ''); return; }
  if (signature === (await setting('patch_security_notified'))) return; // already told about exactly these
  const { sendEmail } = require('./emailService');
  const { securityAlertTemplate } = require('./emailTemplates');
  const personal = !(await nodesOnly());
  const recipients = await all("SELECT email, name, preferred_language, preferred_theme FROM users WHERE role = 'admin' AND admin_of_user_id IS NULL AND email IS NOT NULL AND email != ''").catch(() => []);
  let sent = 0;
  for (const user of recipients) {
    const template = securityAlertTemplate({ name: user.name, nodes, threshold, path: personal ? 'dashboard?tab=updates' : 'admin?tab=updates', language: user.preferred_language || 'en', theme: user.preferred_theme || 'light' });
    // eslint-disable-next-line no-await-in-loop
    const result = await sendEmail(user.email, template.subject, template.text, template.html).catch(() => ({ success: false }));
    if (result?.success) sent += 1;
  }
  if (sent) await putSetting('patch_security_notified', signature);
}

// 1.5.99: the daily check runs every morning at PATCH_CHECK_TIME (default 05:00) in the local time of
// the portal time zone (PORTAL_TIMEZONE, else TZ, else Europe/Berlin). Wall clock, so daylight saving
// changes do not move it. If the portal was down at that time, the check runs as soon as it is up again.
function scheduleZone() {
  for (const zone of [process.env.PORTAL_TIMEZONE, process.env.TZ, 'Europe/Berlin']) {
    if (!zone) continue;
    try { new Intl.DateTimeFormat('en-US', { timeZone: zone }).format(new Date()); return zone; } catch (_) { /* next */ }
  }
  return 'UTC';
}

function scheduleTime() {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(process.env.PATCH_CHECK_TIME || '05:00').trim());
  const hour = match ? Math.min(23, Number(match[1])) : 5;
  const minute = match ? Math.min(59, Number(match[2])) : 0;
  return { hour, minute, label: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}` };
}

// Local date (YYYY-MM-DD) and minutes since midnight of a moment in the given zone.
function zoned(date, zone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
  }).formatToParts(date).map((part) => [part.type, part.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

// Is a check due? Due when today (portal zone) the set time has passed and the last check was
// before today's set time.
function checkDue(lastIso, now = new Date(), zone = scheduleZone(), time = scheduleTime()) {
  const at = time.hour * 60 + time.minute;
  const today = zoned(now, zone);
  if (today.minutes < at) return false;
  if (!lastIso) return true;
  const last = new Date(lastIso);
  if (Number.isNaN(last.getTime())) return true;
  const before = zoned(last, zone);
  return before.day < today.day || (before.day === today.day && before.minutes < at);
}

function startPatchScheduler() {
  ensureSchema().catch(() => {});
  if (process.env.PATCH_MANAGEMENT === '0') return;
  const zone = scheduleZone();
  console.log(`[patches] daily check at ${scheduleTime().label} (${zone})`);
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const last = await get("SELECT value FROM settings WHERE key = 'patch_last_check'").catch(() => null);
      if (checkDue(last?.value || null, new Date(), zone)) await startCheckAll();
      else await recheckTikErrors();
    } catch (error) {
      console.warn('[patches] scheduler:', error.message);
    } finally {
      running = false;
    }
  };
  setTimeout(tick, 60 * 1000).unref?.();
  setInterval(tick, 60 * 1000).unref?.();
}

/* ---------------------------------------------------------------- 1.5.151 updates of the own servers */

// "Share with friends": every user checks and installs the updates of his own VMs and containers in the
// user view (menu item Updates). Nothing runs in a user's server by itself: no daily check, no automatic
// installation and never a restart; checks and installations start only from the user. PATCH_USER=0 hides it.
const userPatchEnabled = () => process.env.PATCH_MANAGEMENT !== '0' && process.env.PATCH_USER !== '0';
const userChecks = new Map(); // user id -> promise of "Check all"
const userBulk = new Set(); // 1.5.152: "Install all" of a user, `${userId}:${group}`

// entries: [{ resourceId, clusterId, vmid, name, canManage, canRestart }] from the routes (access already checked)
async function userGuests(entries) {
  const byCluster = new Map();
  entries.forEach((entry) => {
    const id = Number(entry.clusterId);
    if (!byCluster.has(id)) byCluster.set(id, []);
    byCluster.get(id).push(entry);
  });
  const list = [];
  for (const [clusterId, items] of byCluster) {
    let cluster;
    let guests = [];
    try {
      // eslint-disable-next-line no-await-in-loop
      cluster = await clusterById(clusterId);
      // eslint-disable-next-line no-await-in-loop
      guests = await proxmox.getClusterResources(cluster.url, cluster.token);
    } catch (_) { continue; }
    items.forEach((entry) => {
      const guest = guests.find((item) => Number(item.vmid) === Number(entry.vmid) && (item.type === 'qemu' || item.type === 'lxc') && Number(item.template || 0) !== 1);
      if (!guest) return;
      const kind = guest.type === 'lxc' ? 'lxc' : 'vm';
      if (kind === 'lxc' && !lxcEnabled()) return;
      if (kind === 'vm' && !windowsEnabled() && isWindows(guest)) return;
      list.push({ entry, cluster, guest, kind });
    });
  }
  return list;
}

async function userOverview(userId, entries) {
  await ensureSchema();
  const found = await userGuests(entries);
  const rows = found.length ? await all(`SELECT * FROM patch_targets WHERE target_key IN (${found.map(() => '?').join(', ')})`,
    found.map(({ kind, cluster, guest }) => targetKey(kind, cluster.id, guest.node, guest.vmid))) : [];
  const known = new Map(rows.map((row) => [row.target_key, row]));
  const unsureByCluster = new Map();
  found.forEach(({ kind, cluster, guest }) => {
    if (kind !== 'vm' || !windowsEnabled() || known.get(targetKey('vm', cluster.id, guest.node, guest.vmid))?.manager) return;
    if (!unsureByCluster.has(cluster.id)) unsureByCluster.set(cluster.id, { cluster, guests: [] });
    unsureByCluster.get(cluster.id).guests.push(guest);
  });
  const osTypes = new Map();
  for (const { cluster, guests } of unsureByCluster.values()) {
    // eslint-disable-next-line no-await-in-loop
    const types = await vmOsTypes(cluster, guests).catch(() => new Map());
    types.forEach((value, vmid) => osTypes.set(`${cluster.id}:${vmid}`, value));
  }
  const targets = [];
  for (const { entry, cluster, guest, kind } of found) {
    const key = targetKey(kind, cluster.id, guest.node, guest.vmid);
    const base = { key, kind, resourceId: entry.resourceId, clusterId: cluster.id, clusterName: cluster.name, node: guest.node, vmid: Number(guest.vmid),
      name: entry.name || guest.name, online: guest.status === 'running', canManage: !!entry.canManage, canRestart: !!entry.canRestart };
    if (kind === 'lxc') {
      // eslint-disable-next-line no-await-in-loop
      targets.push(present(await withCurrentTik(known.get(key), cluster.id, guest.node), base));
    } else {
      if (known.get(key)?.state === 'windows' && !windowsEnabled()) continue;
      targets.push(present(known.get(key), { ...base, windows: windowsEnabled() && isWindows({ ...guest, ostype: osTypes.get(`${cluster.id}:${guest.vmid}`) || '' }) }));
    }
  }
  return {
    targets,
    checking: userChecks.has(String(userId)),
    // 1.5.152: "Install all" per list in the user view
    installAllDisabled: process.env.PATCH_INSTALL_ALL === '0',
    installAllRunning: BULK_GROUPS.filter((group) => userBulk.has(`${userId}:${group}`)),
    lxcDisabled: !lxcEnabled(),
    windowsDisabled: !windowsEnabled(),
    vulnOnline: vuln.enabled()
  };
}

// One own server: check, install or restart (restart only on request, never automatically)
async function userAct(entry, action) {
  const [found] = await userGuests([entry]);
  if (!found) throw httpError('Selected Proxmox resource was not found', 404);
  return act(found.kind, entry.clusterId, entry.vmid, action, { owner: true });
}

// "Check all" of one user: his servers one after another, in the background
async function userCheckAll(userId, entries) {
  await ensureSchema();
  const id = String(userId);
  if (userChecks.has(id)) return { started: true };
  const work = (async () => {
    for (const { cluster, guest, kind } of await userGuests(entries)) {
      const key = targetKey(kind, cluster.id, guest.node, guest.vmid);
      if (running.has(key)) continue;
      running.set(key, 'check');
      try {
        // eslint-disable-next-line no-await-in-loop
        if (kind === 'lxc') await checkLxc(cluster, guest); else await checkVm(cluster, guest);
      } catch (error) {
        console.warn(`[patches] user check, ${guest.name}:`, error.message);
      } finally { running.delete(key); }
    }
  })().catch((error) => console.warn('[patches] user check failed:', error.message)).finally(() => userChecks.delete(id));
  userChecks.set(id, work);
  return { started: true };
}

// 1.5.152: "Install all" of one user for one list (linux, windows, lxc): only his own servers that he may
// update (entries already filtered by the route), one after another, never a restart.
async function userInstallAll(userId, group, entries) {
  if (process.env.PATCH_INSTALL_ALL === '0') throw httpError('"Install all" is switched off (PATCH_INSTALL_ALL=0).', 404);
  if (!['linux', 'windows', 'lxc'].includes(group)) throw httpError('Unknown list.');
  if (group === 'lxc' && !lxcEnabled()) throw httpError('Unknown target.');
  const bulkKey = `${userId}:${group}`;
  if (userBulk.has(bulkKey)) throw httpError('"Install all" is already running for this list.', 409);
  const { targets } = await userOverview(userId, entries);
  const list = targets.filter((target) => target.canManage && bulkGroupOf(target) === group && bulkReady(target));
  if (!list.length) throw httpError('There is nothing to install in this list.', 409);
  list.forEach((target) => queued.add(target.key));
  userBulk.add(bulkKey);
  (async () => {
    try {
      for (const target of list) {
        queued.delete(target.key);
        try {
          // eslint-disable-next-line no-await-in-loop
          await act(target.kind, target.clusterId, target.vmid, 'install', { owner: true });
          // eslint-disable-next-line no-await-in-loop
          for (let waited = 0; running.has(target.key) && waited < INSTALL_TIMEOUT_MS; waited += 3000) await new Promise((resolve) => setTimeout(resolve, 3000));
        } catch (error) {
          console.warn(`[patches] user install all, ${target.name}:`, error.message);
          // eslint-disable-next-line no-await-in-loop
          await save(target.key, { message: String(error.message || error).slice(0, 300) }).catch(() => {});
        }
      }
    } finally {
      list.forEach((target) => queued.delete(target.key));
      userBulk.delete(bulkKey);
    }
  })();
  return { started: true, count: list.length, names: list.map((target) => target.name) };
}

module.exports = {
  userPatchEnabled, userOverview, userAct, userCheckAll, userInstallAll,
  NODE_OFF_FILTER, ensureSchema, overview, recheckTikErrors, act, installAll, startCheckAll, startPatchScheduler, parseVmCheck, parseWindowsCheck, fixUtf8, notifyWindowsRestart, WIN_CHECK, WIN_INSTALL, vmInstall, checkDue, securitySettings, setSecuritySettings, securityAlerts, afterCheck };
