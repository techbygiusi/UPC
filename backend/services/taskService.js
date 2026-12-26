/**
 * 1.4.58: scheduled tasks for the user's machines (updates, reboot, own
 * script), once or recurring.
 *
 * Execution:
 *  - VMs: QEMU Guest Agent through the Proxmox API (Linux: /bin/sh,
 *    Windows: PowerShell). Works at every site, no network path needed.
 *  - Containers (and VMs without agent): SSH from the portal with the stored
 *    credentials, when the machine is reachable.
 *  - 1.4.66: containers the portal cannot reach run through UPC
 *    agent on their Proxmox node (pct exec, no SSH login needed).
 *  - Reboot: Proxmox power action (no agent or SSH needed).
 * Each run keeps its output (trimmed) for the history.
 *
 * 1.5.6: action "backup" – a Proxmox backup (vzdump) on the storage of the cluster, with an own
 * retention per task (keep the newest N, at most X days). The task only removes backups it
 * created itself (machine_task_backups). The limits of the cluster (number, age) stay the upper
 * bound and are enforced as before by backupService.
 */
const { Client: SshClient } = require('ssh2');
const net = require('net');
const { get, all, run } = require('../config/database');
const { decrypt } = require('./cryptoService');
const { vmAgentOsInfo, vmAgentExec, powerAction, getContainerIps, getTaskStatus, getTaskLog, listResourceBackups, deleteResourceBackup } = require('./proxmoxService');
const taskWarnings = require('./taskWarnings');
const { resourceAccessForRow, hasResourcePermission } = require('./resourceShareService');
const nodeAgent = require('./tiksConnectorService');
const { fixUtf8, aptRepair } = require('./guestText');

const ACTIONS = ['updates', 'reboot', 'script', 'backup'];
// 1.5.22: recurring backups are set up under Backups (schedule per machine with the
// cluster limits). New backup tasks are only possible with TASK_BACKUPS=1; existing
// backup tasks keep running and can still be edited, paused or deleted.
function backupTasksEnabled() { return String(process.env.TASK_BACKUPS || '0').trim() === '1'; }
const SCHEDULES = ['once', 'daily', 'weekly', 'monthly'];
const MAX_OUTPUT = 64 * 1024;
const MAX_PARALLEL = 2;
const MAX_PARALLEL_BACKUPS = 2; // 1.5.6: backups wait for Proxmox and get their own slots
const BACKUP_TIMEOUT_MS = 6 * 60 * 60 * 1000;
const MAX_TASKS_PER_USER = 50;

let deps = { getAccessibleResource: null };
function configure(next) { deps = { ...deps, ...next }; }

function httpError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

/* ----------------------------------------------------------- schema */
let schemaPromise = null;
function ensureSchema() {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      await run(`CREATE TABLE IF NOT EXISTS machine_tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        resource_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        action TEXT NOT NULL,
        script TEXT,
        reboot_after INTEGER NOT NULL DEFAULT 0,
        schedule_type TEXT NOT NULL DEFAULT 'once',
        schedule_time TEXT,
        schedule_day INTEGER,
        run_at TEXT,
        timezone TEXT NOT NULL DEFAULT 'Europe/Berlin',
        enabled INTEGER NOT NULL DEFAULT 1,
        next_run_at TEXT,
        last_run_at TEXT,
        last_status TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`);
      await run(`CREATE TABLE IF NOT EXISTS machine_task_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        resource_id INTEGER NOT NULL,
        trigger TEXT NOT NULL DEFAULT 'schedule',
        status TEXT NOT NULL DEFAULT 'queued',
        method TEXT,
        exit_code INTEGER,
        output TEXT,
        started_at TEXT,
        finished_at TEXT,
        created_at TEXT NOT NULL
      )`);
      // 1.5.6: backup tasks – retention per task and the backups each task created.
      await run('ALTER TABLE machine_tasks ADD COLUMN backup_keep INTEGER').catch(() => {});
      await run('ALTER TABLE machine_tasks ADD COLUMN backup_days INTEGER').catch(() => {});
      await run(`CREATE TABLE IF NOT EXISTS machine_task_backups (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id INTEGER NOT NULL,
        resource_id INTEGER NOT NULL,
        volid TEXT NOT NULL,
        ctime INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      )`);
      await run('CREATE UNIQUE INDEX IF NOT EXISTS idx_machine_task_backups_volid ON machine_task_backups (task_id, volid)').catch(() => {});
      await run('CREATE INDEX IF NOT EXISTS idx_machine_tasks_due ON machine_tasks (enabled, next_run_at)').catch(() => {});
      await run('CREATE INDEX IF NOT EXISTS idx_machine_task_runs_task ON machine_task_runs (task_id, id)').catch(() => {});
      // Runs that were interrupted by a restart of the backend.
      await run("UPDATE machine_task_runs SET status = 'failed', output = COALESCE(output, '') || '\nInterrupted by a restart of the portal.', finished_at = ? WHERE status IN ('queued', 'running')", [new Date().toISOString()]);
    })();
  }
  return schemaPromise;
}

/* --------------------------------------------------------- schedule */
function validTimezone(tz) {
  if (typeof tz !== 'string' || !tz.trim() || tz.length > 64) return false;
  try { Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch (_) { return false; }
}

/** Offset (ms) of a time zone at a given instant: wall time minus UTC. */
function tzOffset(instant, tz) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit'
  }).formatToParts(new Date(instant)).filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)]));
  const wall = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour % 24, parts.minute, parts.second);
  return wall - Math.floor(instant / 1000) * 1000;
}

/** UTC instant of a wall-clock time in a time zone. */
function zonedToUtc(year, month, day, hour, minute, tz) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  let result = guess - tzOffset(guess, tz);
  result = guess - tzOffset(result, tz); // second pass for DST edges
  return result;
}

function wallDate(instant, tz) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(new Date(instant)).filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)]));
  return { year: parts.year, month: parts.month, day: parts.day };
}

function parseTime(value) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value || ''));
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour < 24 && minute < 60 ? { hour, minute } : null;
}

/** Next run after `after` (ms) or null. Weekly: 1 = Monday … 7 = Sunday. */
function computeNextRun(task, after = Date.now()) {
  if (!task.enabled) return null;
  if (task.schedule_type === 'once') {
    const at = Date.parse(task.run_at || '');
    return Number.isFinite(at) && at > after ? new Date(at).toISOString() : null;
  }
  const time = parseTime(task.schedule_time);
  if (!time) return null;
  const tz = validTimezone(task.timezone) ? task.timezone : 'Europe/Berlin';
  const start = wallDate(after, tz);
  for (let i = 0; i < 400; i += 1) {
    const date = new Date(Date.UTC(start.year, start.month - 1, start.day + i));
    const y = date.getUTCFullYear();
    const m = date.getUTCMonth() + 1;
    const d = date.getUTCDate();
    const isoWeekday = ((date.getUTCDay() + 6) % 7) + 1;
    if (task.schedule_type === 'weekly' && isoWeekday !== Number(task.schedule_day)) continue;
    if (task.schedule_type === 'monthly' && d !== Number(task.schedule_day)) continue;
    const instant = zonedToUtc(y, m, d, time.hour, time.minute, tz);
    if (instant > after + 1000) return new Date(instant).toISOString();
  }
  return null;
}

/* ----------------------------------------------------------- scripts */
// 1.5.149: an interrupted dpkg run is repaired first (dpkg --configure -a, guestText.aptRepair,
// PATCH_APT_REPAIR=0 leaves it out). Works with every Tik, the script is the task itself.
const LINUX_UPDATES = [
  'export DEBIAN_FRONTEND=noninteractive',
  'if command -v apt-get >/dev/null 2>&1; then',
  ...aptRepair(),
  '  if pm_broken; then pm_repair || true; fi',
  'fi',
  'set -e',
  'if command -v apt-get >/dev/null 2>&1; then',
  '  apt-get update -q',
  '  apt-get -y -q -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold dist-upgrade',
  '  apt-get -y -q autoremove',
  'elif command -v dnf >/dev/null 2>&1; then dnf -y upgrade --refresh',
  'elif command -v yum >/dev/null 2>&1; then yum -y update',
  'elif command -v zypper >/dev/null 2>&1; then zypper --non-interactive refresh && zypper --non-interactive update',
  'elif command -v pacman >/dev/null 2>&1; then pacman -Syu --noconfirm',
  'elif command -v apk >/dev/null 2>&1; then apk update && apk upgrade',
  'else echo "No supported package manager found"; exit 3; fi',
  'if [ -f /var/run/reboot-required ]; then echo REBOOT_REQUIRED; fi',
  'if command -v needs-restarting >/dev/null 2>&1 && ! needs-restarting -r >/dev/null 2>&1; then echo REBOOT_REQUIRED; fi',
  'echo UPDATES_DONE'
].join('\n');

// Windows Update API (runs as SYSTEM through the guest agent, no module needed).
const WINDOWS_UPDATES = [
  "$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'",
  '$s=New-Object -ComObject Microsoft.Update.Session',
  '$r=$s.CreateUpdateSearcher().Search("IsInstalled=0 and IsHidden=0 and Type=\'Software\'")',
  '"Found $($r.Updates.Count) update(s)"',
  'if($r.Updates.Count -eq 0){ "UPDATES_DONE"; exit 0 }',
  '$c=New-Object -ComObject Microsoft.Update.UpdateColl',
  'foreach($u in $r.Updates){ if(-not $u.EulaAccepted){ $u.AcceptEula() }; [void]$c.Add($u); "  - $($u.Title)" }',
  '$d=$s.CreateUpdateDownloader();$d.Updates=$c;[void]$d.Download()',
  '$i=$s.CreateUpdateInstaller();$i.Updates=$c;$res=$i.Install()',
  '"Result code: $($res.ResultCode) (2 = succeeded, 3 = succeeded with errors)"',
  "if($res.RebootRequired){ 'REBOOT_REQUIRED' }",
  "if($res.ResultCode -ge 4){ exit 1 }",
  "'UPDATES_DONE'"
].join('\n');

const trimOutput = (text) => {
  const value = String(text || '');
  return value.length > MAX_OUTPUT ? `…(trimmed)\n${value.slice(-MAX_OUTPUT)}` : value;
};

/* --------------------------------------------------------- executors */
function probeTcp(host, port, timeoutMs = 2500) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => { if (!done) { done = true; try { socket.destroy(); } catch (_) { /* noop */ } resolve(ok); } };
    const socket = net.connect({ host, port });
    socket.setTimeout(timeoutMs, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

const shellQuote = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;

function sshExec({ host, port, username, password, script, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const client = new SshClient();
    let output = '';
    let settled = false;
    const finish = (fn, value) => { if (!settled) { settled = true; clearTimeout(timer); try { client.end(); } catch (_) { /* noop */ } fn(value); } };
    const timer = setTimeout(() => finish(reject, new Error('The task did not finish in time')), timeoutMs);
    client.on('ready', () => {
      const root = username === 'root';
      const command = root ? `sh -c ${shellQuote(script)}` : `sudo -S -p '' sh -c ${shellQuote(script)}`;
      client.exec(command, (err, stream) => {
        if (err) { finish(reject, err); return; }
        if (!root) stream.write(`${password}\n`);
        stream.on('data', (chunk) => { output = trimOutput(output + chunk); });
        stream.stderr.on('data', (chunk) => { output = trimOutput(output + chunk); });
        stream.on('close', (code) => finish(resolve, { exitcode: Number(code ?? -1), out: output, err: '' }));
      });
    });
    client.on('error', (err) => finish(reject, err));
    client.connect({ host, port, username, password, readyTimeout: 15000, keepaliveInterval: 15000 });
  });
}

async function sshCredentialFor(target, userId) {
  const personal = !target.row.provisioned_id;
  const scope = personal ? " AND (created_by_role = 'admin' OR created_by = ?)" : '';
  const rows = await all(
    `SELECT username, secret_encrypted, COALESCE(is_ssh_console, 0) AS ssh, created_by_role
     FROM resource_credentials
     WHERE resource_id = ?${scope} AND COALESCE(purpose, 'general') != 'management'
       AND TRIM(COALESCE(username, '')) != '' AND secret_encrypted IS NOT NULL
     ORDER BY CASE WHEN COALESCE(is_ssh_console, 0) = 1 THEN 0 ELSE 1 END,
              CASE WHEN LOWER(TRIM(username)) = 'root' THEN 0 ELSE 1 END, id DESC
     LIMIT 1`,
    personal ? [target.row.id, userId] : [target.row.id]
  );
  const row = rows[0];
  if (!row) return null;
  const password = decrypt(row.secret_encrypted);
  return password ? { username: String(row.username).trim(), password } : null;
}

/**
 * The address used for SSH. 1.4.68: admin-assigned containers have no stored
 * IP; like the server page, the address is read live from Proxmox then.
 */
async function machineHost(target) {
  const raw = target.row.provisioned_id ? target.row.provisioned_ip : target.row.manual_ip;
  const stored = String(raw || '').split('/')[0].trim();
  if (stored) return stored;
  if (String(target.type || '').toLowerCase() !== 'lxc' || typeof getContainerIps !== 'function') return '';
  try {
    const entries = await getContainerIps(target.clusterUrl, target.apiToken, target.node, target.type, target.vmid) || [];
    const usable = (ip) => /^(\d{1,3}\.){3}\d{1,3}$/.test(ip) && !/^(127|0)\./.test(ip) && !/^169\.254\./.test(ip);
    const ips = entries
      .map((entry) => ({ name: String(entry.interface || entry.name || ''), ip: String(entry.ipv4 || entry.ip || '').split('/')[0].trim() }))
      .filter((entry) => usable(entry.ip))
      .sort((a, b) => (/^(eth0|net0)$/i.test(a.name) ? 0 : 1) - (/^(eth0|net0)$/i.test(b.name) ? 0 : 1));
    return ips[0]?.ip || '';
  } catch (_) {
    return '';
  }
}

/**
 * 1.4.66: can the Tiks on the container's node run the task?
 * Returns { way } or { problem } with a readable reason.
 */
async function agentWay(target) {
  const clusterId = Number(target.row.cluster_id);
  const support = await nodeAgent.taskSupport(clusterId, target.node);
  if (!support.ok) {
    if (support.reason === 'too-old') return { problem: `The Tiks on node ${target.node} needs version 1.3.0; ask the admin to update it.` };
    if (support.reason === 'offline') return { problem: `The Tiks on node ${target.node} is offline.` };
    return { problem: null };
  }
  const tags = String(target.tags || '').split(/[;,\s]+/).filter(Boolean);
  if (tags.includes('client-lxc')) return { way: { method: 'connector', windows: false } };
  if (tags.includes('portal-managed')) {
    if (support.allowManaged) return { way: { method: 'connector', windows: false } };
    return { problem: `The container is tagged portal-managed, but node ${target.node} does not allow it yet (TIKS_ALLOW_MANAGED=1).` };
  }
  return { problem: 'The admin can tag the container portal-managed in Proxmox so the Tiks may run tasks in it.' };
}

/** Picks the way to run commands on the machine. */
async function resolveMethod(target, userId) {
  const type = String(target.type || '').toLowerCase();
  let agentReason = '';
  if (type === 'qemu') {
    try {
      const os = await vmAgentOsInfo(target.clusterUrl, target.apiToken, target.node, target.vmid);
      return { method: 'agent', windows: os.id === 'mswindows' || /windows/i.test(os.name || '') };
    } catch (error) {
      // no agent: try SSH below; remember why the agent did not answer
      if (error.code === 'AGENT_FORBIDDEN') agentReason = 'The Proxmox API token may not use the QEMU Guest Agent (permission VM.GuestAgent.* / VM.Monitor missing).';
      else if (/not enabled|not configured/i.test(error.detail || '')) agentReason = 'The QEMU Guest Agent is not enabled in the VM options in Proxmox.';
      else agentReason = 'The QEMU Guest Agent is not running in the VM.';
    }
  }
  const host = await machineHost(target);
  const credential = host ? await sshCredentialFor(target, userId) : null;
  let sshProblem = '';
  if (host && credential) {
    const port = Number(target.row.ssh_port) > 0 ? Number(target.row.ssh_port) : 22;
    if (await probeTcp(host, port)) return { method: 'ssh', windows: false, host, port, credential };
    sshProblem = `The machine is not reachable via SSH (${host}:${port}).`;
  }
  // 1.4.66: containers the portal cannot reach (other site, no login) run
  // through the node agent instead.
  let agentProblem = null;
  if (type === 'lxc') {
    const agent = await agentWay(target).catch(() => ({ problem: null }));
    if (agent.way) return agent.way;
    agentProblem = agent.problem;
  }
  // 1.4.147: VMs (Windows in particular, no SSH server by default) run tasks through the guest agent.
  if (type === 'qemu') {
    const ssh = sshProblem || (host ? 'No SSH login is stored.' : '');
    throw httpError(`${agentReason || 'The QEMU Guest Agent does not answer.'} ${ssh ? `${ssh} ` : ''}Windows VMs need the guest agent: install the VirtIO guest tools in the VM, enable "QEMU Guest Agent" in the VM options in Proxmox and restart the VM.`.trim());
  }
  const base = sshProblem
    || (!host ? 'The container has no IP address the portal could read (is it running with a network?).'
      : 'No SSH login is stored for this container (Access & SSH → Credentials, user name and password).');
  throw httpError(agentProblem ? `${base} ${agentProblem}` : base);
}

/**
 * 1.4.171: runs a short script on a machine right away (no task, no history) with the
 * same ways as tasks (guest agent, Tiks, SSH) and the same console permission.
 * `scripts` = { linux, windows }; a missing variant means "not supported on that OS".
 */
async function runScriptNow(userId, resourceId, scripts = {}, { timeoutMs = 60000 } = {}) {
  const target = await loadTarget({ user_id: userId, resource_id: resourceId });
  if (target.status !== 'running') throw httpError('The machine is not running.', 409);
  const way = await resolveMethod(target, userId);
  const script = way.windows ? scripts.windows : scripts.linux;
  if (!script) throw httpError(way.windows ? 'This is not supported on Windows machines.' : 'This is not supported on this machine.', 400);
  let result;
  if (way.method === 'agent') {
    const command = way.windows
      ? ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]
      : ['/bin/sh', '-c', script];
    result = await vmAgentExec(target.clusterUrl, target.apiToken, target.node, target.vmid, command, { timeoutMs });
    // 1.5.149: umlauts (the guest agent hands the output over as Latin-1)
    result = { ...result, out: fixUtf8(result.out), err: fixUtf8(result.err) };
  } else if (way.method === 'connector') {
    const reply = await nodeAgent.runTask({ clusterId: Number(target.row.cluster_id), node: target.node, vmid: target.vmid, script, timeoutMs });
    result = { exitcode: reply.exitCode, out: reply.stdout, err: reply.stderr };
  } else {
    result = await sshExec({ host: way.host, port: way.port, username: way.credential.username, password: way.credential.password, script, timeoutMs });
  }
  return {
    method: way.method,
    windows: !!way.windows,
    loginUser: way.method === 'ssh' ? way.credential.username : (way.windows ? '' : 'root'),
    exitcode: Number(result.exitcode),
    out: String(result.out || ''),
    err: String(result.err || '')
  };
}

/* ------------------------------------------------------------ runner */
const queue = [];
let active = 0;
let activeBackups = 0;

async function loadTarget(task) {
  if (!deps.getAccessibleResource) throw new Error('Task runner not configured');
  const target = await deps.getAccessibleResource(task.user_id, task.resource_id);
  if (task.action === 'backup') {
    // Same rule as the backup page: self-service needs the backup permission of the role.
    const allowed = target.row.provisioned_id ? hasResourcePermission(target.row, task.user_id, 'backups') : true;
    if (!allowed) throw httpError('Your role does not allow backups of this machine.');
    return target;
  }
  const allowed = target.row.provisioned_id
    ? hasResourcePermission(target.row, task.user_id, 'console')
    : resourceAccessForRow(target.row, task.user_id).permissions.console === true;
  if (!allowed) throw httpError('You no longer have console access to this machine.');
  return target;
}

/* ----------------------------------------------------------- backups */
const backups = () => require('./backupService'); // eslint-disable-line global-require

/** Backup limits of the machine's cluster, or an error when backups are off there. */
async function backupLimits(target) {
  const settings = await backups().getClusterBackupSettings(target.row.cluster_id);
  if (!settings || !settings.backupStorage) throw httpError('Backups are not enabled for the cluster of this machine.');
  return settings;
}

/** Keep and days of a task, never above the limits of the cluster. */
function effectiveRetention(task, settings) {
  const keep = Math.min(Math.max(Number(task.backup_keep) || settings.maxBackups, 1), settings.maxBackups);
  const days = Math.min(Math.max(Number(task.backup_days) || settings.backupRetentionDays, 1), settings.backupRetentionDays);
  return { keep, days };
}

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

async function waitForProxmox(resolved, node, upid, timeoutMs) {
  if (!upid) return;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    let status = null;
    try { status = await getTaskStatus(resolved.row.cluster_url, resolved.apiToken, node, upid); } catch (_) { status = null; }
    if (status?.status === 'stopped') {
      // 1.5.156: "WARNINGS: n" means the backup was written; the caller notes the reasons
      if (taskWarnings.isWarningStatus(status.exitstatus)) return { warnings: taskWarnings.warningCount(status.exitstatus) };
      if (status.exitstatus && status.exitstatus !== 'OK') throw httpError(`Proxmox reports: ${status.exitstatus}`);
      return { warnings: 0 };
    }
    await sleep(5000);
  }
  throw httpError('The backup did not finish within 6 hours.');
}

const gb = (bytes) => `${(Number(bytes || 0) / 1024 ** 3).toFixed(2)} GB`;
// Times in the run output use the time zone of the task.
const day = (unix, tz) => {
  try {
    return new Intl.DateTimeFormat('sv-SE', { timeZone: validTimezone(tz) ? tz : 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(Number(unix) * 1000));
  } catch (_) {
    return new Date(Number(unix) * 1000).toISOString().replace('T', ' ').slice(0, 16);
  }
};

/** Removes backups of this task beyond its retention. Returns the lines for the run output. */
async function pruneTaskBackups(task, resolved, retention) {
  const { row, settings, apiToken, live } = resolved;
  const present = await listResourceBackups(row.cluster_url, apiToken, live.node, settings.backupStorage, live.vmid);
  const byVolid = new Map(present.map((item) => [String(item.volid), item]));
  const records = await all('SELECT * FROM machine_task_backups WHERE task_id = ?', [task.id]);
  const gone = records.filter((item) => !byVolid.has(String(item.volid)));
  for (const item of gone) await run('DELETE FROM machine_task_backups WHERE id = ?', [item.id]);
  const own = records.filter((item) => byVolid.has(String(item.volid)))
    .map((item) => ({ ...item, backup: byVolid.get(String(item.volid)) }))
    .sort((a, b) => Number(b.backup.ctime || b.ctime) - Number(a.backup.ctime || a.ctime));
  const cutoff = Math.floor(Date.now() / 1000) - retention.days * 86400;
  const lines = [];
  let kept = 0;
  for (const [index, item] of own.entries()) {
    const ctime = Number(item.backup.ctime || item.ctime);
    const tooMany = index >= retention.keep;
    const tooOld = index > 0 && ctime < cutoff; // the newest backup of the task always stays
    if ((tooMany || tooOld) && !item.backup.protected) {
      try {
        await deleteResourceBackup(row.cluster_url, apiToken, live.node, settings.backupStorage, item.volid);
        await run('DELETE FROM machine_task_backups WHERE id = ?', [item.id]);
        lines.push(`Removed ${day(ctime, task.timezone)} (${tooOld ? `older than ${retention.days} days` : `more than ${retention.keep}`}).`);
      } catch (error) {
        lines.push(`Could not remove ${item.volid}: ${error.message}`);
      }
    } else {
      kept += 1;
    }
  }
  lines.push(`Backups of this task: ${kept} (keep ${retention.keep}, at most ${retention.days} days).`);
  return lines;
}

async function runBackupTask(task) {
  const service = backups();
  const resolved = await service.resolvePortalResource(task.resource_id);
  const retention = effectiveRetention(task, resolved.settings);
  const lines = [`Backup of ${resolved.row.name || `VMID ${resolved.live.vmid}`} to storage ${resolved.settings.backupStorage}.`];
  if (Number(task.backup_keep) > resolved.settings.maxBackups || Number(task.backup_days) > resolved.settings.backupRetentionDays) {
    lines.push(`The cluster allows at most ${resolved.settings.maxBackups} backups and ${resolved.settings.backupRetentionDays} days; the task uses these limits.`);
  }
  const known = new Set((await all('SELECT volid FROM machine_task_backups WHERE resource_id = ?', [task.resource_id])).map((item) => String(item.volid)));
  const startUnix = Math.floor(Date.now() / 1000);
  // runBackup keeps the limit of the cluster: at the maximum it removes the oldest backup first.
  const started = await service.runBackup(task.resource_id, task.user_id);
  lines.push('Proxmox backup started, waiting until it is finished…');
  const backupNode = started.node || resolved.live.node;
  const finished = await waitForProxmox(resolved, backupNode, started.upid, BACKUP_TIMEOUT_MS);
  if (finished?.warnings) {
    const log = await getTaskLog(resolved.row.cluster_url, resolved.apiToken, backupNode, started.upid, 0, 2000).catch(() => []);
    const reasons = taskWarnings.parseWarnings(log);
    lines.push(`Proxmox finished the backup with ${finished.warnings} warning${finished.warnings === 1 ? '' : 's'}.`);
    reasons.forEach((item) => lines.push(`Warning: ${item.text}`));
  }
  const after = await listResourceBackups(resolved.row.cluster_url, resolved.apiToken, resolved.live.node, resolved.settings.backupStorage, resolved.live.vmid);
  const fresh = after.filter((item) => Number(item.ctime) >= startUnix - 120 && !known.has(String(item.volid)))
    .sort((a, b) => Number(b.ctime) - Number(a.ctime))[0];
  if (fresh) {
    await run('INSERT OR IGNORE INTO machine_task_backups (task_id, resource_id, volid, ctime, created_at) VALUES (?, ?, ?, ?, ?)',
      [task.id, task.resource_id, fresh.volid, Number(fresh.ctime) || startUnix, new Date().toISOString()]);
    lines.push(`Backup finished: ${day(fresh.ctime, task.timezone)}, ${gb(fresh.size)}.`);
  } else {
    lines.push('Backup finished, but it could not be found on the storage; the retention of this task skips it.');
  }
  lines.push(...await pruneTaskBackups(task, resolved, retention));
  return lines.join('\n');
}

async function executeRun(runId) {
  const runRow = await get('SELECT * FROM machine_task_runs WHERE id = ?', [runId]);
  const task = runRow ? await get('SELECT * FROM machine_tasks WHERE id = ?', [runRow.task_id]) : null;
  if (!runRow || !task) return;
  const startedAt = new Date().toISOString();
  await run("UPDATE machine_task_runs SET status = 'running', started_at = ? WHERE id = ?", [startedAt, runId]);
  let status = 'failed';
  let method = null;
  let exitCode = null;
  let output = '';
  try {
    const target = await loadTarget(task);
    if (target.status !== 'running' && !['reboot', 'backup'].includes(task.action)) throw httpError('The machine is not running.');

    if (task.action === 'backup') {
      method = 'proxmox';
      output = trimOutput(await runBackupTask(task));
      status = 'success';
    } else if (task.action === 'reboot') {
      method = 'proxmox';
      await powerAction(target.clusterUrl, target.apiToken, target.node, target.type, target.vmid, target.status === 'running' ? 'reboot' : 'start');
      output = target.status === 'running' ? 'Reboot requested.' : 'The machine was stopped and has been started.';
      status = 'success';
    } else {
      const way = await resolveMethod(target, task.user_id);
      method = way.method;
      const script = task.action === 'updates'
        ? (way.windows ? WINDOWS_UPDATES : LINUX_UPDATES)
        : String(task.script || '');
      if (!script.trim()) throw httpError('The task has no script.');
      const timeoutMs = task.action === 'updates' ? 3 * 60 * 60 * 1000 : 60 * 60 * 1000;
      let result;
      if (way.method === 'agent') {
        const command = way.windows
          ? ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]
          : ['/bin/sh', '-c', script];
        result = await vmAgentExec(target.clusterUrl, target.apiToken, target.node, target.vmid, command, { timeoutMs });
        // 1.5.149: umlauts (the guest agent hands the output over as Latin-1)
        result = { ...result, out: fixUtf8(result.out), err: fixUtf8(result.err) };
      } else if (way.method === 'connector') {
        const reply = await nodeAgent.runTask({ clusterId: Number(target.row.cluster_id), node: target.node, vmid: target.vmid, script, timeoutMs });
        result = { exitcode: reply.exitCode, out: reply.stdout, err: reply.stderr };
      } else {
        result = await sshExec({ host: way.host, port: way.port, username: way.credential.username, password: way.credential.password, script, timeoutMs });
      }
      exitCode = result.exitcode;
      output = trimOutput([result.out, result.err].filter(Boolean).join('\n'));
      status = exitCode === 0 ? 'success' : 'failed';
      if (status === 'success' && task.action === 'updates' && Number(task.reboot_after) === 1 && /REBOOT_REQUIRED/.test(output)) {
        await powerAction(target.clusterUrl, target.apiToken, target.node, target.type, target.vmid, 'reboot');
        output = trimOutput(`${output}\nA restart was required and has been requested.`);
      }
    }
  } catch (error) {
    status = 'failed';
    output = trimOutput(`${output}${output ? '\n' : ''}${error.message || error}`);
  }
  const finishedAt = new Date().toISOString();
  await run('UPDATE machine_task_runs SET status = ?, method = ?, exit_code = ?, output = ?, finished_at = ? WHERE id = ?',
    [status, method, exitCode, output, finishedAt, runId]);
  await run('UPDATE machine_tasks SET last_run_at = ?, last_status = ?, updated_at = ? WHERE id = ?', [finishedAt, status, finishedAt, task.id]);
  // Keep the last 30 runs per task.
  await run('DELETE FROM machine_task_runs WHERE task_id = ? AND id NOT IN (SELECT id FROM machine_task_runs WHERE task_id = ? ORDER BY id DESC LIMIT 30)', [task.id, task.id]).catch(() => {});
}

function pump() {
  for (let index = 0; index < queue.length;) {
    const item = queue[index];
    const free = item.backup ? activeBackups < MAX_PARALLEL_BACKUPS : active < MAX_PARALLEL;
    if (!free) { index += 1; continue; }
    queue.splice(index, 1);
    if (item.backup) activeBackups += 1; else active += 1;
    executeRun(item.runId)
      .catch((error) => console.warn(`[tasks] run ${item.runId} failed: ${error.message}`))
      .finally(() => { if (item.backup) activeBackups -= 1; else active -= 1; pump(); });
  }
}

async function enqueue(task, trigger) {
  const running = await get("SELECT id FROM machine_task_runs WHERE task_id = ? AND status IN ('queued', 'running')", [task.id]);
  if (running) throw httpError('This task is already running.', 409);
  const now = new Date().toISOString();
  const result = await run('INSERT INTO machine_task_runs (task_id, user_id, resource_id, trigger, status, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [task.id, task.user_id, task.resource_id, trigger, 'queued', now]);
  const runId = result?.lastID ?? (await get('SELECT id FROM machine_task_runs WHERE task_id = ? ORDER BY id DESC LIMIT 1', [task.id]))?.id;
  queue.push({ runId, backup: task.action === 'backup' });
  pump();
  return runId;
}

async function tick() {
  await ensureSchema();
  const now = new Date().toISOString();
  const due = await all('SELECT * FROM machine_tasks WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at LIMIT 20', [now]);
  for (const task of due) {
    const next = task.schedule_type === 'once' ? null : computeNextRun(task, Date.now());
    const enabled = task.schedule_type === 'once' ? 0 : 1;
    // eslint-disable-next-line no-await-in-loop
    await run('UPDATE machine_tasks SET next_run_at = ?, enabled = ?, updated_at = ? WHERE id = ?', [next, enabled, now, task.id]);
    // eslint-disable-next-line no-await-in-loop
    await enqueue(task, 'schedule').catch((error) => console.warn(`[tasks] task ${task.id} skipped: ${error.message}`));
  }
}

function startTaskScheduler() {
  const loop = () => tick().catch((error) => console.warn('[tasks] scheduler failed:', error.message));
  const first = setTimeout(loop, 20000);
  first.unref?.();
  const timer = setInterval(loop, 30000);
  timer.unref?.();
}

/* -------------------------------------------------------------- CRUD */
function normalizeInput(input, existing = {}) {
  const name = String(input.name ?? existing.name ?? '').trim().slice(0, 120);
  if (!name) throw httpError('Name is required');
  const action = ACTIONS.includes(input.action) ? input.action : existing.action;
  if (!ACTIONS.includes(action)) throw httpError('Invalid action');
  const script = action === 'script' ? String(input.script ?? existing.script ?? '').slice(0, 20000) : null;
  if (action === 'script' && !script.trim()) throw httpError('Script is required');
  const scheduleType = SCHEDULES.includes(input.scheduleType) ? input.scheduleType : (existing.schedule_type || 'once');
  const timezone = validTimezone(input.timezone) ? input.timezone : (existing.timezone || 'Europe/Berlin');
  const out = {
    name, action, script,
    reboot_after: action === 'updates' && (input.rebootAfter ?? existing.reboot_after) ? 1 : 0,
    backup_keep: null,
    backup_days: null,
    schedule_type: scheduleType,
    schedule_time: null,
    schedule_day: null,
    run_at: null,
    timezone,
    enabled: (input.enabled ?? (existing.enabled ?? 1)) ? 1 : 0
  };
  if (action === 'backup') {
    const keep = Number(input.backupKeep ?? existing.backup_keep);
    if (!Number.isInteger(keep) || keep < 1) throw httpError('Enter how many backups to keep (at least 1)');
    out.backup_keep = keep;
    const rawDays = input.backupDays === undefined ? existing.backup_days : input.backupDays;
    if (rawDays !== null && rawDays !== '' && rawDays !== undefined) {
      const days = Number(rawDays);
      if (!Number.isInteger(days) || days < 1) throw httpError('The number of days must be at least 1');
      out.backup_days = days;
    }
  }
  if (scheduleType === 'once') {
    const date = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(input.date || ''));
    const time = parseTime(input.time);
    if (!date || !time) throw httpError('Date and time are required');
    out.run_at = new Date(zonedToUtc(Number(date[1]), Number(date[2]), Number(date[3]), time.hour, time.minute, timezone)).toISOString();
    if (Date.parse(out.run_at) <= Date.now() && out.enabled) throw httpError('The date lies in the past');
  } else {
    const time = parseTime(input.time);
    if (!time) throw httpError('Time is required');
    out.schedule_time = `${String(time.hour).padStart(2, '0')}:${String(time.minute).padStart(2, '0')}`;
    if (scheduleType === 'weekly') {
      const day = Number(input.day);
      if (!Number.isInteger(day) || day < 1 || day > 7) throw httpError('Invalid weekday');
      out.schedule_day = day;
    }
    if (scheduleType === 'monthly') {
      const day = Number(input.day);
      if (!Number.isInteger(day) || day < 1 || day > 28) throw httpError('Day of month must be 1 to 28');
      out.schedule_day = day;
    }
  }
  return out;
}

function publicTask(row) {
  return {
    id: row.id,
    resourceId: row.resource_id,
    name: row.name,
    action: row.action,
    script: row.script || '',
    rebootAfter: Number(row.reboot_after) === 1,
    backupKeep: row.backup_keep === null || row.backup_keep === undefined ? null : Number(row.backup_keep),
    backupDays: row.backup_days === null || row.backup_days === undefined ? null : Number(row.backup_days),
    scheduleType: row.schedule_type,
    time: row.schedule_time || '',
    day: row.schedule_day,
    runAt: row.run_at,
    timezone: row.timezone,
    enabled: Number(row.enabled) === 1,
    nextRunAt: row.next_run_at,
    lastRunAt: row.last_run_at,
    lastStatus: row.last_status || '',
    running: Number(row.running || 0) > 0,
    createdAt: row.created_at
  };
}

async function listTasks(userId) {
  await ensureSchema();
  const rows = await all(`SELECT t.*, (SELECT COUNT(*) FROM machine_task_runs r WHERE r.task_id = t.id AND r.status IN ('queued', 'running')) AS running
    FROM machine_tasks t WHERE t.user_id = ? ORDER BY t.name COLLATE NOCASE`, [userId]);
  return rows.map(publicTask);
}

async function ownTask(userId, id) {
  await ensureSchema();
  const row = await get('SELECT * FROM machine_tasks WHERE id = ? AND user_id = ?', [id, userId]);
  if (!row) throw httpError('Task not found', 404);
  return row;
}

async function createTask(userId, input) {
  await ensureSchema();
  const count = await get('SELECT COUNT(*) AS n FROM machine_tasks WHERE user_id = ?', [userId]);
  if (Number(count?.n || 0) >= MAX_TASKS_PER_USER) throw httpError(`At most ${MAX_TASKS_PER_USER} tasks per account`);
  const resourceId = Number(input.resourceId);
  if (!Number.isInteger(resourceId)) throw httpError('Please choose a machine');
  const data = normalizeInput(input);
  if (data.action === 'backup' && !backupTasksEnabled()) throw httpError('Recurring backups are set up under Backups.');
  const target = await loadTarget({ user_id: userId, resource_id: resourceId, action: data.action });
  await checkBackupLimits(data, target);
  const now = new Date().toISOString();
  const next = computeNextRun(data);
  const result = await run(`INSERT INTO machine_tasks (user_id, resource_id, name, action, script, reboot_after, backup_keep, backup_days, schedule_type, schedule_time, schedule_day, run_at, timezone, enabled, next_run_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  [userId, resourceId, data.name, data.action, data.script, data.reboot_after, data.backup_keep, data.backup_days, data.schedule_type, data.schedule_time, data.schedule_day, data.run_at, data.timezone, data.enabled, next, now, now]);
  const id = result?.lastID ?? (await get('SELECT id FROM machine_tasks WHERE user_id = ? ORDER BY id DESC LIMIT 1', [userId]))?.id;
  return publicTask(await get('SELECT * FROM machine_tasks WHERE id = ?', [id]));
}

/** 1.5.6: a backup task may not keep more backups or days than the cluster allows. */
async function checkBackupLimits(data, target) {
  if (data.action !== 'backup') return;
  const settings = await backupLimits(target);
  if (data.backup_keep > settings.maxBackups) throw httpError(`This cluster allows at most ${settings.maxBackups} backups per machine`);
  if (data.backup_days && data.backup_days > settings.backupRetentionDays) throw httpError(`This cluster keeps backups for at most ${settings.backupRetentionDays} days`);
}

async function updateTask(userId, id, input) {
  const existing = await ownTask(userId, id);
  let resourceId = existing.resource_id;
  if (input.resourceId !== undefined && Number(input.resourceId) !== Number(existing.resource_id)) {
    resourceId = Number(input.resourceId);
  }
  const data = normalizeInput(input, existing);
  if (data.action === 'backup' && existing.action !== 'backup' && !backupTasksEnabled()) throw httpError('Recurring backups are set up under Backups.');
  if (resourceId !== existing.resource_id || data.action !== existing.action || data.action === 'backup') {
    const target = await loadTarget({ user_id: userId, resource_id: resourceId, action: data.action });
    await checkBackupLimits(data, target);
  }
  if (resourceId !== existing.resource_id || data.action !== 'backup') {
    // The backups of this task belong to the old machine or the task no longer backs up.
    await run('DELETE FROM machine_task_backups WHERE task_id = ?', [id]);
  }
  const next = computeNextRun(data);
  const now = new Date().toISOString();
  await run(`UPDATE machine_tasks SET resource_id = ?, name = ?, action = ?, script = ?, reboot_after = ?, backup_keep = ?, backup_days = ?, schedule_type = ?, schedule_time = ?, schedule_day = ?, run_at = ?, timezone = ?, enabled = ?, next_run_at = ?, updated_at = ? WHERE id = ?`,
    [resourceId, data.name, data.action, data.script, data.reboot_after, data.backup_keep, data.backup_days, data.schedule_type, data.schedule_time, data.schedule_day, data.run_at, data.timezone, data.enabled, next, now, id]);
  return publicTask(await get('SELECT * FROM machine_tasks WHERE id = ?', [id]));
}

async function deleteTask(userId, id) {
  await ownTask(userId, id);
  await run('DELETE FROM machine_task_runs WHERE task_id = ?', [id]);
  await run('DELETE FROM machine_task_backups WHERE task_id = ?', [id]); // the backups themselves stay
  await run('DELETE FROM machine_tasks WHERE id = ?', [id]);
}

async function runNow(userId, id) {
  const task = await ownTask(userId, id);
  await loadTarget(task);
  return enqueue(task, 'manual');
}

async function listRuns(userId, id) {
  await ownTask(userId, id);
  const rows = await all('SELECT id, trigger, status, method, exit_code, started_at, finished_at, created_at, LENGTH(COALESCE(output, \'\')) AS output_size FROM machine_task_runs WHERE task_id = ? ORDER BY id DESC LIMIT 30', [id]);
  return rows.map((row) => ({
    id: row.id, trigger: row.trigger, status: row.status, method: row.method, exitCode: row.exit_code,
    startedAt: row.started_at, finishedAt: row.finished_at, createdAt: row.created_at, outputSize: row.output_size
  }));
}

async function getRun(userId, runId) {
  await ensureSchema();
  const row = await get('SELECT * FROM machine_task_runs WHERE id = ? AND user_id = ?', [runId, userId]);
  if (!row) throw httpError('Run not found', 404);
  return { id: row.id, taskId: row.task_id, status: row.status, method: row.method, exitCode: row.exit_code, output: row.output || '', startedAt: row.started_at, finishedAt: row.finished_at };
}

/** Which machines support which way of running commands (for the form). */
async function describeTarget(userId, resourceId) {
  const target = await loadTarget({ user_id: userId, resource_id: resourceId });
  if (target.status !== 'running') return { running: false, method: null };
  try {
    const way = await resolveMethod(target, userId);
    return { running: true, method: way.method, windows: !!way.windows };
  } catch (error) {
    return { running: true, method: null, reason: error.message };
  }
}

module.exports = {
  configure, ensureSchema, startTaskScheduler, backupTasksEnabled, computeNextRun, zonedToUtc, tick,
  listTasks, createTask, updateTask, deleteTask, runNow, listRuns, getRun, describeTarget, runScriptNow,
  // 1.5.4: the file manager uses the same SSH login and address as tasks
  sshCredentialFor, machineHost,
  LINUX_UPDATES, WINDOWS_UPDATES
};
