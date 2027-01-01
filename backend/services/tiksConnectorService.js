const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { get, run, all } = require('../config/database');
const { encrypt, decrypt } = require('./cryptoService');

const waiting = new Map();
const pending = new Map();
const online = new Map();
const connectorInfo = new Map();
const connectorUpdates = new Map();
const LATEST_CONNECTOR_VERSION = '1.9.2'; // 1.5.163 (1.9.2): dpkg repair also sees a journal file in /var/lib/dpkg/updates; 1.5.162 (1.9.1): node updates repair an interrupted dpkg run; 1.5.158 (1.9.0): action node_backup (node backups to a Proxmox Backup Server); 1.5.152: action node_template_send (template copies between nodes); 1.5.152 (1.8.3): redirect/login page of a reverse proxy counts as not reachable, fallback is used; 1.5.151: self-updates also over the fallback address; 1.5.149: container updates repair an interrupted dpkg run, live output keeps umlauts; 1.5.115: new portal address over https; 1.5.114: fallback address (portal IP); 1.5.113: action lxc_patch; 1.5.106 renamed to Tiks
const LATEST_HELPER_VERSION = '1.9.2';
// 1.5.149: the helper repairs an interrupted dpkg run in containers (dpkg --configure -a) before and after the installation
const LXC_REPAIR_MIN_VERSION = '1.8.1';
const NODE_REPAIR_MIN_VERSION = '1.9.1'; // 1.5.162: node updates repair an interrupted dpkg run (dpkg --configure -a)
// 1.3.0: scheduled tasks in containers (action lxc_task).
const TASK_MIN_VERSION = '1.3.0';
const MAX_TASK_SCRIPT = 60000;
const MAX_TASK_MS = 3 * 60 * 60 * 1000;
// 1.5.96: patch management installs the updates of the Proxmox node itself (fixed action node_patch).
const NODE_PATCH_MIN_VERSION = '1.5.0';
const LXC_PATCH_MIN_VERSION = '1.7.0'; // 1.5.113: container updates (action lxc_patch)
const NODE_BACKUP_MIN_VERSION = '1.9.0'; // 1.5.158: node backups (fixed action node_backup, small JSON request)
const MAX_NODE_BACKUP_REQUEST = 8000;
const TEMPLATE_SEND_MIN_VERSION = '1.8.4'; // 1.5.152: sends a CT archive or ISO of the node to the portal (template copy)
// 1.4.0: file actions of the file manager (action lxc_fs): fixed scripts in the helper,
// values as arguments, transfers through the agent itself.
const FS_MIN_VERSION = '1.4.0';
const MAX_FS_REQUEST = 1000000;
const MAX_FS_RESULT = 900000; // the JSON body limit of the Portal is 1 MB
const MAX_FS_TRANSFERS_PER_NODE = 3; // of the six worker slots; the rest stays free for short commands
const fsTransfers = new Map();
const UPDATE_PICKUP_TIMEOUT_MS = 60 * 1000;
const UPDATE_COMPLETE_TIMEOUT_MS = 180 * 1000;
const UPDATE_REDELIVERY_MS = 60 * 1000;

function scriptMeta() {
  const scriptDir = path.join(__dirname, '..', 'scripts');
  const hash = (name) => crypto.createHash('sha256').update(fs.readFileSync(path.join(scriptDir, name))).digest('hex');
  return {
    connectorVersion: LATEST_CONNECTOR_VERSION,
    helperVersion: LATEST_HELPER_VERSION,
    connectorSha256: hash('tiks-node-connector.py'),
    helperSha256: hash('tiks-pct-exec.py')
  };
}

// 1.3.141: a node is online when it polled recently or is demonstrably busy
// with claimed commands (older agents stop polling while all slots are busy).
const ONLINE_WINDOW_MS = 70000;
function lastActivity(setting) {
  let latest = online.get(setting) || 0;
  for (const job of pending.values()) {
    if (job.setting === setting && job.status === 'claimed' && job.claimedAt) latest = Math.max(latest, Math.min(Date.now(), job.claimedAt + Math.min(job.timeoutMs, 300000)));
  }
  return latest;
}
function isAlive(setting) {
  const latest = lastActivity(setting);
  return !!latest && Date.now() - latest < ONLINE_WINDOW_MS;
}

function rememberConnector(setting, metadata = {}) {
  const connectorVersion = String(metadata.connectorVersion || 'unknown').slice(0, 32);
  const helperVersion = String(metadata.helperVersion || 'unknown').slice(0, 32);
  // 1.5.121: the address the Tik reached UPC on (domain or IP), from its last poll or heartbeat
  const route = metadata.route && ['ip', 'domain'].includes(metadata.route.kind)
    ? { kind: metadata.route.kind, host: String(metadata.route.host || '').slice(0, 253), secure: metadata.route.secure === true, at: Date.now() }
    : (connectorInfo.get(setting) || {}).route || null;
  connectorInfo.set(setting, { connectorVersion, helperVersion, allowManaged: metadata.allowManaged === true, allowLxcPatch: metadata.allowLxcPatch !== false, lastSeen: Date.now(), route });

  // The connector restarts after replacing its files. Treat the first heartbeat
  // that reports the requested versions as authoritative completion even when
  // the old process could not POST its final update-result before exiting.
  const update = connectorUpdates.get(setting);
  const upToDate = connectorVersion === LATEST_CONNECTOR_VERSION
    && helperVersion === LATEST_HELPER_VERSION;
  // A heartbeat reporting the current connector+helper versions is authoritative.
  // This also clears stale failed/bootstrap states left behind by an older
  // manual upgrade attempt. Otherwise the UI can show "Update failed" even
  // though the node is already fully current.
  if (update && upToDate && update.status !== 'completed') {
    update.status = 'completed';
    update.message = 'Up to date';
    update.completedAt = Date.now();
  }
}

function parseComponentVersion(version) {
  const value = String(version || '').trim();
  const semantic = /^(\d+)\.(\d+)\.(\d+)$/.exec(value);
  if (semantic) return { kind: 'semver', parts: semantic.slice(1).map(Number) };
  const legacy = /^v(\d+)$/.exec(value);
  if (legacy) return { kind: 'legacy', parts: [Number(legacy[1])] };
  return null;
}

function compareSemanticVersions(left, right) {
  const a = parseComponentVersion(left);
  const b = parseComponentVersion(right);
  if (!a || !b || a.kind !== 'semver' || b.kind !== 'semver') return null;
  for (let i = 0; i < 3; i += 1) {
    if (a.parts[i] !== b.parts[i]) return a.parts[i] < b.parts[i] ? -1 : 1;
  }
  return 0;
}

function supportsSelfUpdate(version) {
  const parsed = parseComponentVersion(version);
  if (!parsed) return false;
  // Connector versions before 1.0.4 used the original in-process file replacement
  // updater. In real Proxmox deployments that path could receive the update job but
  // fail to replace its own executable, resulting in endless re-delivery. Version
  // 1.0.4 moves replacement into an unrestricted transient systemd unit. Older
  // connectors therefore need one final manual bootstrap before portal-managed
  // self-updates can be trusted.
  if (parsed.kind === 'legacy') return false;
  return compareSemanticVersions(version, '1.0.4') >= 0;
}

function updateState(setting) {
  const update = connectorUpdates.get(setting);
  if (!update) return null;
  const now = Date.now();
  if (update.status === 'queued' && now - update.requestedAt > UPDATE_PICKUP_TIMEOUT_MS) {
    update.status = 'failed';
    update.message = 'Update timed out before the connector picked it up';
    update.completedAt = now;
  } else if (update.status === 'claimed' && now - (update.claimedAt || update.requestedAt) > UPDATE_COMPLETE_TIMEOUT_MS) {
    update.status = 'failed';
    update.message = "Update was not confirmed before the deadline. Retry is safe; the job will be re-delivered on the connector's next poll.";
    update.completedAt = now;
  }
  if (update.completedAt && now - update.completedAt > 15 * 60 * 1000) { connectorUpdates.delete(setting); return null; }
  return { status: update.status, message: update.message || '', requestedAt: new Date(update.requestedAt).toISOString(), completedAt: update.completedAt ? new Date(update.completedAt).toISOString() : null };
}
const NODE_NAME = /^[a-z0-9][a-z0-9._-]{0,62}$/i;

function key(clusterId, node) {
  const id = Number(clusterId);
  if (!Number.isSafeInteger(id) || id < 1 || !NODE_NAME.test(String(node || ''))) throw new Error('Invalid Tik identity');
  // The settings keep the buddy_connector_ prefix: node keys stored before 1.5.106 stay valid.
  return `buddy_connector_${id}_${node}`;
}

function updateRequestKey(clusterId, node) {
  const id = Number(clusterId);
  if (!Number.isSafeInteger(id) || id < 1 || !NODE_NAME.test(String(node || ''))) throw new Error('Invalid Tik identity');
  return `buddy_connector_update_${id}_${node}`;
}

async function readPersistedUpdate(clusterId, node) {
  const row = await get('SELECT value FROM settings WHERE key = ?', [updateRequestKey(clusterId, node)]);
  if (!row?.value) return null;
  try {
    const parsed = JSON.parse(String(row.value));
    if (!parsed || !/^[a-f0-9]{40}$/.test(String(parsed.id || ''))) return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

async function writePersistedUpdate(clusterId, node, update) {
  await run(`INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
    [updateRequestKey(clusterId, node), JSON.stringify(update)]);
}

async function clearPersistedUpdate(clusterId, node) {
  await run('DELETE FROM settings WHERE key = ?', [updateRequestKey(clusterId, node)]);
}

function mirrorPersistedUpdate(setting, persisted) {
  if (!persisted) return null;
  let update = connectorUpdates.get(setting);
  if (!update || update.id !== persisted.id) {
    update = {
      id: persisted.id,
      setting,
      status: persisted.status || 'queued',
      requestedAt: Number(persisted.requestedAt) || Date.now(),
      claimedAt: persisted.claimedAt ? Number(persisted.claimedAt) : null,
      lastDeliveredAt: persisted.lastDeliveredAt ? Number(persisted.lastDeliveredAt) : null,
      deliveryCount: Number(persisted.deliveryCount || 0),
      completedAt: null,
      message: String(persisted.message || '')
    };
    connectorUpdates.set(setting, update);
  }
  return update;
}

// 1.5.112: Tiks no longer depend on the Self-service switch of the cluster. They are also needed for
// node updates (patch management), tasks, the App Store, the file manager of containers and the
// cluster health. TIKS_NEED_SELF_SERVICE=1 brings back the old rule (Tiks only with Self-service).
function tiksAllowed(cluster) {
  if (!cluster) return false;
  if (String(process.env.TIKS_NEED_SELF_SERVICE || '0').trim() !== '1') return true;
  return Number(cluster.allow_provisioning) === 1;
}

async function issueToken(clusterId, node) {
  const cluster = await get('SELECT id, allow_provisioning FROM proxmox_clusters WHERE id = ?', [clusterId]);
  if (!tiksAllowed(cluster)) throw new Error(cluster ? 'Enable Self-service on this cluster first' : 'Cluster not found');
  const token = crypto.randomBytes(32).toString('hex');
  const setting = key(clusterId, node);
  await run(`INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`, [setting, encrypt(token)]);
  for (const job of pending.values()) {
    if (job.setting !== setting) continue;
    clearTimeout(job.timer);
    clearTimeout(job.pickupTimer);
    pending.delete(job.id);
    job.reject(new Error('Tik key was rotated while the command was pending; verify the container before retrying'));
  }
  for (const listener of waiting.get(setting) || []) listener.finish(null);
  online.delete(setting);
  connectorInfo.delete(setting);
  connectorUpdates.delete(setting);
  await clearPersistedUpdate(clusterId, node);
  return token;
}

async function authenticate(clusterId, node, provided) {
  const setting = key(clusterId, node);
  if (!/^[a-f0-9]{64}$/i.test(String(provided || ''))) return false;
  const [cluster, row] = await Promise.all([
    get('SELECT allow_provisioning FROM proxmox_clusters WHERE id = ?', [clusterId]),
    get('SELECT value FROM settings WHERE key = ?', [setting])
  ]);
  if (!tiksAllowed(cluster) || !row) return false;
  const stored = Buffer.from(decrypt(row.value), 'utf8');
  const received = Buffer.from(provided, 'utf8');
  return stored.length === received.length && crypto.timingSafeEqual(stored, received);
}

async function status(clusterId, node) {
  const setting = key(clusterId, node);
  const [cluster, registration] = await Promise.all([
    get('SELECT allow_provisioning FROM proxmox_clusters WHERE id = ?', [clusterId]),
    get('SELECT key FROM settings WHERE key = ?', [setting])
  ]);
  const registered = !!registration && tiksAllowed(cluster);
  const lastSeen = online.get(setting) || 0;
  const info = connectorInfo.get(setting) || {};
  const latest = scriptMeta();
  return { registered, connected: registered && isAlive(setting),
    lastSeen: lastSeen ? new Date(lastSeen).toISOString() : null,
    connectorVersion: info.connectorVersion || 'unknown', helperVersion: info.helperVersion || 'unknown',
    latestConnectorVersion: latest.connectorVersion, latestHelperVersion: latest.helperVersion,
    latestConnectorSha256: latest.connectorSha256, latestHelperSha256: latest.helperSha256,
    selfUpdateSupported: supportsSelfUpdate(info.connectorVersion),
    allowManaged: info.allowManaged === true,
    tasksSupported: versionsAtLeast(info, TASK_MIN_VERSION),
    route: info.route ? { kind: info.route.kind, host: info.route.host, secure: info.route.secure } : null,
    update: updateState(setting) };
}

async function statusAll(clusterId, expectedNodes = []) {
  const id = Number(clusterId);
  if (!Number.isSafeInteger(id) || id < 1) throw new Error('Invalid Tik cluster');
  const cluster = await get('SELECT allow_provisioning FROM proxmox_clusters WHERE id = ?', [id]);
  const prefix = `buddy_connector_${id}_`;
  const registrations = await all('SELECT key FROM settings WHERE key LIKE ?', [`${prefix}%`]);
  const names = new Map();
  for (const node of expectedNodes || []) {
    const value = String(node || '').trim();
    if (NODE_NAME.test(value)) names.set(value.toLowerCase(), value);
  }
  for (const row of registrations) {
    const value = String(row.key || '').slice(prefix.length);
    if (NODE_NAME.test(value)) names.set(value.toLowerCase(), value);
  }
  const registeredKeys = new Set(registrations.map((row) => String(row.key || '').toLowerCase()));
  const enabled = tiksAllowed(cluster);
  const nodes = [...names.values()].map((node) => {
    const setting = key(id, node);
    const registered = enabled && registeredKeys.has(setting.toLowerCase());
    const lastSeen = online.get(setting) || online.get(`buddy_connector_${id}_${node.toLowerCase()}`) || 0;
    const info = connectorInfo.get(setting) || connectorInfo.get(`buddy_connector_${id}_${node.toLowerCase()}`) || {};
    const latest = scriptMeta();
    return {
      node,
      registered,
      connected: registered && (isAlive(setting) || isAlive(`buddy_connector_${id}_${node.toLowerCase()}`)),
      lastSeen: lastSeen ? new Date(lastSeen).toISOString() : null,
      connectorVersion: info.connectorVersion || 'unknown',
      helperVersion: info.helperVersion || 'unknown',
      latestConnectorVersion: latest.connectorVersion,
      latestHelperVersion: latest.helperVersion,
      selfUpdateSupported: supportsSelfUpdate(info.connectorVersion),
      allowManaged: info.allowManaged === true,
      tasksSupported: versionsAtLeast(info, TASK_MIN_VERSION),
      route: info.route ? { kind: info.route.kind, host: info.route.host, secure: info.route.secure } : null,
      update: updateState(setting)
    };
  });
  return {
    total: nodes.length,
    registered: nodes.filter((item) => item.registered).length,
    connected: nodes.filter((item) => item.connected).length,
    nodes
  };
}

async function poll(clusterId, node, response, metadata = {}) {
  const setting = key(clusterId, node);
  online.set(setting, Date.now());
  rememberConnector(setting, metadata);

  // Connector updates are deliberately pull-based and persisted in SQLite.
  // The admin request only records the desired update. The connector receives
  // it on its next ordinary poll (at most ~20s later), and the same request is
  // re-delivered until the connector reports the target versions. This avoids
  // relying on one specific open long-poll response surviving reverse proxies,
  // backend restarts or brief network interruptions.
  const latest = scriptMeta();
  const persisted = await readPersistedUpdate(clusterId, node);
  if (persisted) {
    if (!supportsSelfUpdate(metadata.connectorVersion)) {
      const unsupported = mirrorPersistedUpdate(setting, persisted);
      await clearPersistedUpdate(clusterId, node);
      if (unsupported) {
        unsupported.status = 'failed';
        unsupported.message = `Connector ${metadata.connectorVersion || 'unknown'} needs the one-time manual 1.0.4 bootstrap before portal-managed updates`;
        unsupported.completedAt = Date.now();
      }
    } else if (String(metadata.connectorVersion || '') === latest.connectorVersion
        && String(metadata.helperVersion || '') === latest.helperVersion) {
      await clearPersistedUpdate(clusterId, node);
      const completed = mirrorPersistedUpdate(setting, persisted);
      if (completed) {
        completed.status = 'completed';
        completed.message = 'Updated and reconnected successfully';
        completed.completedAt = Date.now();
      }
    } else if (persisted.lastDeliveredAt && Date.now() - Number(persisted.lastDeliveredAt) < UPDATE_REDELIVERY_MS) {
      // 1.3.93: a connector whose update attempt failed without reporting would
      // otherwise get the job again on every poll in a tight loop.
    } else {
      const update = mirrorPersistedUpdate(setting, persisted);
      update.status = 'claimed';
      if (!update.claimedAt) update.claimedAt = Date.now();
      update.lastDeliveredAt = Date.now();
      update.deliveryCount = Number(update.deliveryCount || 0) + 1;
      update.message = `Delivered on connector poll (attempt ${update.deliveryCount}); waiting for update result or reconnect`;
      await writePersistedUpdate(clusterId, node, {
        id: update.id,
        status: 'claimed',
        requestedAt: update.requestedAt,
        claimedAt: update.claimedAt,
        lastDeliveredAt: update.lastDeliveredAt,
        deliveryCount: update.deliveryCount,
        message: update.message
      });
      return { kind: 'connector_update', id: update.id, node, files: {
        helper: { version: latest.helperVersion, sha256: latest.helperSha256 },
        connector: { version: latest.connectorVersion, sha256: latest.connectorSha256 }
      } };
    }
  }

  // Interactive commands (file manager, logs) are handed out before background
  // work such as update checks; otherwise first come, first served.
  const queued = [...pending.values()]
    .filter(job => job.setting === setting && job.status === 'queued')
    .sort((a, b) => (b.priority || 0) - (a.priority || 0) || (a.queuedAt || 0) - (b.queuedAt || 0))[0];
  if (queued) {
    queued.status = 'claimed';
    queued.claimedAt = Date.now();
    clearTimeout(queued.pickupTimer);
    return { id: queued.id, vmid: queued.vmid, command: queued.command, node, timeout: Math.ceil(queued.timeoutMs / 1000), ...(queued.action ? { action: queued.action } : {}) };
  }
  return new Promise(resolve => {
    const listener = { resolve, timer: null, finish: null };
    const listeners = waiting.get(setting) || new Set();
    listeners.add(listener);
    waiting.set(setting, listeners);
    const finish = () => {
      clearTimeout(listener.timer);
      listeners.delete(listener);
      response.off('close', finish);
      resolve(null);
    };
    listener.finish = job => {
      clearTimeout(listener.timer);
      listeners.delete(listener);
      response.off('close', finish);
      resolve(job);
    };
    listener.timer = setTimeout(finish, 20000);
    listener.timer.unref?.();
    response.once('close', finish);
  });
}

function armCommandTimer(job) {
  clearTimeout(job.timer);
  job.timer = setTimeout(() => {
    pending.delete(job.id);
    job.reject(new Error('Tik did not report a result before the deadline; verify the container before retrying this command'));
  }, job.timeoutMs);
  job.timer.unref?.();
}

function dispatch({ clusterId, node, vmid, command, timeout = 30000, onProgress = null, action = null, priority = 'normal', long = false }) {
  const setting = key(clusterId, node);
  if (!isAlive(setting)) {
    throw new Error(`Tik on Proxmox node ${node} is offline. Install and start the Tik before running commands.`);
  }
  const id = Number(vmid);
  if (action !== null && !['lxc_docker_features', 'lxc_task', 'lxc_fs', 'node_patch', 'lxc_patch', 'node_template_send', 'node_backup'].includes(action)) throw new Error('Unknown Tik action');
  const isLxcPatch = action === 'lxc_patch';
  if (isLxcPatch && !['check', 'install'].includes(command)) throw new Error('Invalid container update mode');
  const isNodePatch = action === 'node_patch';
  // 1.5.152: node action with a small JSON request ({ volid, token, partBytes }), no container
  // 1.5.158: node_backup is a node action with a small JSON request as well ({ op, repository, ns, … })
  const isNodeBackup = action === 'node_backup';
  const isTemplateSend = action === 'node_template_send' || isNodeBackup;
  if (isTemplateSend) {
    if (typeof command !== 'string' || !command.trim() || command.length > (isNodeBackup ? MAX_NODE_BACKUP_REQUEST : 2000)) throw new Error(isNodeBackup ? 'Invalid node backup request' : 'Invalid template copy request');
  }
  const isFs = action === 'lxc_fs';
  const isTask = action === 'lxc_task';
  if (action && !isTask && !isFs && !isLxcPatch && !isTemplateSend) command = '';
  const needsCommand = !action || isTask || isFs;
  // 1.5.162: node_patch carries only "no-repair" (PATCH_APT_REPAIR=0), agents below 1.9.1 ignore it
  if (isNodePatch) { command = command === 'no-repair' ? 'no-repair' : ''; }
  else if (isTemplateSend) { /* checked above, runs on the node itself */ }
  else if (!Number.isSafeInteger(id) || id < 1 || typeof command !== 'string' || (needsCommand && !command.trim()) || command.length > (isTask ? MAX_TASK_SCRIPT : isFs ? MAX_FS_REQUEST : 2000)) {
    throw new Error('Invalid container command');
  }
  return new Promise((resolve, reject) => {
    const job = { id: crypto.randomBytes(20).toString('hex'), setting, vmid: isNodePatch || isTemplateSend ? 0 : id, command, action, status: 'queued', resolve, reject, timer: null, pickupTimer: null,
      priority: priority === 'interactive' ? 1 : 0, queuedAt: Date.now(),
      timeoutMs: Math.min(Math.max(Number(timeout) || 30000, 2000), isTask || isNodePatch || isLxcPatch || isTemplateSend || (isFs && long) ? MAX_TASK_MS : 900000),
      maxResult: isFs || isNodeBackup ? MAX_FS_RESULT : 80000,
      onProgress: typeof onProgress === 'function' ? onProgress : null };
    pending.set(job.id, job);
    armCommandTimer(job);
    job.pickupTimer = setTimeout(() => {
      if (job.status !== 'queued') return;
      clearTimeout(job.timer);
      pending.delete(job.id);
      reject(new Error(`Tik on ${node} did not pick up the command; check its service and outbound HTTPS connection`));
    }, 45000);
    job.pickupTimer.unref?.();
    const listeners = waiting.get(setting);
    if (listeners?.size) {
      const listener = listeners.values().next().value;
      job.status = 'claimed';
      job.claimedAt = Date.now();
      clearTimeout(job.pickupTimer);
      listener.finish({ id: job.id, vmid: job.vmid, command, node, timeout: Math.ceil(job.timeoutMs / 1000), ...(action ? { action } : {}) });
    }
  });
}

// 1.3.141 / agent 1.2.4: keeps the node online while every worker slot is busy.
async function heartbeat(clusterId, node, metadata = {}) {
  const setting = key(clusterId, node);
  online.set(setting, Date.now());
  rememberConnector(setting, metadata);
  return true;
}

async function progress(clusterId, node, payload) {
  const job = pending.get(String(payload.id || ''));
  if (!job || job.setting !== key(clusterId, node) || job.status !== 'claimed') return false;
  if (!['stdout', 'stderr'].includes(payload.stream) || typeof payload.chunk !== 'string' || Buffer.byteLength(payload.chunk) > 20000) {
    throw new Error('Invalid Tik progress');
  }
  online.set(job.setting, Date.now());
  // Treat streamed output as an execution heartbeat. Long installs such as Docker
  // pulls must not time out while the connector is demonstrably still working.
  armCommandTimer(job);
  if (job.onProgress && payload.chunk) await job.onProgress({ stream: payload.stream, chunk: payload.chunk });
  return true;
}

function complete(clusterId, node, payload) {
  const job = pending.get(String(payload.id || ''));
  if (!job || job.setting !== key(clusterId, node) || job.status !== 'claimed') return false;
  if (!Number.isInteger(payload.exitCode) || typeof payload.stdout !== 'string' || typeof payload.stderr !== 'string' ||
      Buffer.byteLength(payload.stdout) + Buffer.byteLength(payload.stderr) > (job.maxResult || 80000)) throw new Error('Invalid Tik result');
  clearTimeout(job.timer);
  clearTimeout(job.pickupTimer);
  pending.delete(job.id);
  online.set(job.setting, Date.now());
  job.resolve({ exitCode: payload.exitCode, stdout: payload.stdout, stderr: payload.stderr });
  return true;
}


async function requestUpdate(clusterId, node) {
  const setting = key(clusterId, node);
  if (!isAlive(setting)) throw new Error(`Tik on Proxmox node ${node} is offline`);
  const info = connectorInfo.get(setting) || {};
  if (!supportsSelfUpdate(info.connectorVersion)) {
    throw new Error('This connector needs the one-time manual 1.0.4 bootstrap before portal-managed updates');
  }

  const persisted = await readPersistedUpdate(clusterId, node);
  if (persisted) {
    const existing = mirrorPersistedUpdate(setting, persisted);
    if (existing && ['queued', 'claimed'].includes(existing.status)) return { id: existing.id, status: existing.status };
  }

  const job = {
    id: crypto.randomBytes(20).toString('hex'),
    setting,
    status: 'queued',
    requestedAt: Date.now(),
    claimedAt: null,
    lastDeliveredAt: null,
    deliveryCount: 0,
    completedAt: null,
    message: 'Queued; waiting for the connector\'s next poll'
  };
  connectorUpdates.set(setting, job);
  await writePersistedUpdate(clusterId, node, {
    id: job.id,
    status: job.status,
    requestedAt: job.requestedAt,
    claimedAt: null,
    lastDeliveredAt: null,
    deliveryCount: 0,
    message: job.message
  });

  // Do not push the update into an already-open long poll. That delivery path
  // proved unreliable in real deployments behind reverse proxies. The normal
  // connector poll will pick up this durable request within about 20 seconds.
  return { id: job.id, status: job.status };
}

async function completeUpdate(clusterId, node, payload) {
  const setting = key(clusterId, node);
  const persisted = await readPersistedUpdate(clusterId, node);
  const update = connectorUpdates.get(setting) || mirrorPersistedUpdate(setting, persisted);
  if (!update || update.id !== String(payload.id || '')) return false;
  update.status = payload.ok === true ? 'completed' : 'failed';
  update.message = String(payload.message || '').slice(0, 500);
  update.completedAt = Date.now();
  online.set(setting, Date.now());
  await clearPersistedUpdate(clusterId, node);
  return true;
}

function latest() { return scriptMeta(); }

function versionsAtLeast(info, version) {
  return (compareSemanticVersions(info?.connectorVersion, version) ?? -1) >= 0
    && (compareSemanticVersions(info?.helperVersion, version) ?? -1) >= 0;
}

/**
 * 1.3.0: can this node run a scheduled task in a container?
 * Returns { ok, reason } – reason explains what is missing.
 */
async function taskSupport(clusterId, node) {
  let setting;
  try { setting = key(clusterId, node); } catch (_) { return { ok: false, reason: 'unknown-node' }; }
  const registration = await status(clusterId, node).catch(() => null);
  if (!registration?.registered) return { ok: false, reason: 'not-installed' };
  if (!isAlive(setting)) return { ok: false, reason: 'offline' };
  const info = connectorInfo.get(setting) || {};
  if (!versionsAtLeast(info, TASK_MIN_VERSION)) return { ok: false, reason: 'too-old', version: info.connectorVersion || 'unknown' };
  return { ok: true, allowManaged: info.allowManaged === true };
}

/** 1.3.0: runs a scheduled task script in a container through the node agent. */
function runTask({ clusterId, node, vmid, script, timeoutMs = MAX_TASK_MS }) {
  return dispatch({ clusterId, node, vmid, command: String(script || ''), action: 'lxc_task', timeout: Math.min(Math.max(Number(timeoutMs) || MAX_TASK_MS, 60000), MAX_TASK_MS) });
}

/**
 * 1.4.0: does the agent of this node know the file actions? Older agents keep using shell
 * commands; they would reject the unknown action.
 */
async function fsSupport(clusterId, node) {
  let setting;
  try { setting = key(clusterId, node); } catch (_) { return false; }
  if (!isAlive(setting)) return false;
  if (!versionsAtLeast(connectorInfo.get(setting) || {}, FS_MIN_VERSION)) return false;
  const registration = await status(clusterId, node).catch(() => null);
  return !!registration?.registered;
}

/**
 * 1.4.0: one file action through the node agent. `transfer` marks uploads and downloads:
 * they may run up to three hours, and at most three run per node at the same time.
 */
async function runFs({ clusterId, node, vmid, request, timeoutMs = 60000, transfer = false, priority = 'interactive', onProgress = null }) {
  const setting = key(clusterId, node);
  if (transfer) {
    if ((fsTransfers.get(setting) || 0) >= MAX_FS_TRANSFERS_PER_NODE) {
      const error = new Error('Too many file transfers are running on this node. Wait until one is finished.');
      error.code = 'FS_BUSY';
      throw error;
    }
    fsTransfers.set(setting, (fsTransfers.get(setting) || 0) + 1);
  }
  try {
    return await dispatch({ clusterId, node, vmid, command: JSON.stringify(request), action: 'lxc_fs', timeout: timeoutMs, long: transfer, priority, onProgress });
  } finally {
    if (transfer) {
      const left = (fsTransfers.get(setting) || 1) - 1;
      if (left > 0) fsTransfers.set(setting, left); else fsTransfers.delete(setting);
    }
  }
}

// Fixed node-side action (connector/helper 1.1.0+): set nesting=1,keyctl=1 on an
// eligible unprivileged self-service LXC. Older connectors would treat an
// unknown job as a container command, so they are never sent this action.
function supportsDockerFeatures(clusterId, node) {
  const info = connectorInfo.get(key(clusterId, node)) || {};
  return (compareSemanticVersions(info.connectorVersion, '1.1.0') ?? -1) >= 0 && (compareSemanticVersions(info.helperVersion, '1.1.0') ?? -1) >= 0;
}

async function enableDockerFeatures({ clusterId, node, vmid }) {
  if (!supportsDockerFeatures(clusterId, node)) {
    const error = new Error('The Tik on this node must be updated to 1.1.0 to enable Docker features automatically');
    error.code = 'CONNECTOR_TOO_OLD';
    throw error;
  }
  return dispatch({ clusterId, node, vmid, command: '', action: 'lxc_docker_features', timeout: 60000 });
}

/**
 * 1.5.66: can the portal run commands in containers on this node right now?
 * True when the Tik of the node is online or the node has the SSH bridge.
 * Used to hide functions that need a Tik (file manager of containers, update and script tasks).
 */
function supportsNodePatch(clusterId, node) {
  let setting;
  try { setting = key(clusterId, node); } catch (_) { return false; }
  if (!isAlive(setting)) return false;
  return (compareSemanticVersions((connectorInfo.get(setting) || {}).connectorVersion, NODE_PATCH_MIN_VERSION) ?? -1) >= 0;
}

/** 1.5.96: installs the pending updates of the node itself (apt-get dist-upgrade on the node). */
function runNodePatch({ clusterId, node, timeoutMs = MAX_TASK_MS }) {
  if (!supportsNodePatch(clusterId, node)) throw new Error(`The Hosting Portal agent on ${node} must be updated to ${NODE_PATCH_MIN_VERSION}`);
  const command = process.env.PATCH_APT_REPAIR === '0' ? 'no-repair' : '';
  return dispatch({ clusterId, node, vmid: 0, command, action: 'node_patch', timeout: Math.min(Math.max(Number(timeoutMs) || MAX_TASK_MS, 60000), MAX_TASK_MS) });
}

/** 1.5.152: can the Tik of this node send a CT archive or ISO image to the portal (template copy)? */
function supportsTemplateSend(clusterId, node) {
  let setting;
  try { setting = key(clusterId, node); } catch (_) { return false; }
  if (!isAlive(setting)) return false;
  return (compareSemanticVersions((connectorInfo.get(setting) || {}).connectorVersion, TEMPLATE_SEND_MIN_VERSION) ?? -1) >= 0;
}

/** 1.5.152: the Tik reads one file of a template folder (path from pvesm) and sends it to the transfer token. */
function sendNodeTemplate({ clusterId, node, volid, token, onProgress = null, timeoutMs = MAX_TASK_MS }) {
  if (!supportsTemplateSend(clusterId, node)) throw new Error(`The Tik on ${node} must be updated to ${TEMPLATE_SEND_MIN_VERSION}`);
  const command = JSON.stringify({ volid: String(volid), token: String(token), partBytes: 16 * 1024 * 1024 });
  return dispatch({ clusterId, node, vmid: 0, command, action: 'node_template_send', onProgress, timeout: Math.min(Math.max(Number(timeoutMs) || MAX_TASK_MS, 60000), MAX_TASK_MS) });
}

/** 1.5.158: does the Tik of this node know node backups (Tik 1.9.0+)? */
function supportsNodeBackup(clusterId, node) {
  let setting;
  try { setting = key(clusterId, node); } catch (_) { return false; }
  if (!isAlive(setting)) return false;
  return (compareSemanticVersions((connectorInfo.get(setting) || {}).connectorVersion, NODE_BACKUP_MIN_VERSION) ?? -1) >= 0;
}

/** 1.5.158: one fixed node backup operation (probe, keygen, backup, list, read, restore, test). The request is checked again on the node. */
function runNodeBackup({ clusterId, node, request, onProgress = null, timeoutMs = 120000, interactive = false }) {
  if (!supportsNodeBackup(clusterId, node)) throw new Error(`The Tik on ${node} must be updated to ${NODE_BACKUP_MIN_VERSION}`);
  return dispatch({ clusterId, node, vmid: 0, command: JSON.stringify(request), action: 'node_backup', onProgress, priority: interactive ? 'interactive' : 'normal',
    timeout: Math.min(Math.max(Number(timeoutMs) || 120000, 10000), MAX_TASK_MS) });
}

/** 1.5.113: can the Tik of this node check and install updates in containers (Tik 1.7.0+, not refused by the node)? */
function supportsLxcPatch(clusterId, node) {
  let setting;
  try { setting = key(clusterId, node); } catch (_) { return false; }
  if (!isAlive(setting)) return false;
  const info = connectorInfo.get(setting) || {};
  if (info.allowLxcPatch === false) return false;
  return (compareSemanticVersions(info.connectorVersion, LXC_PATCH_MIN_VERSION) ?? -1) >= 0;
}

function lxcPatchState(clusterId, node) {
  let setting;
  try { setting = key(clusterId, node); } catch (_) { return 'missing'; }
  if (!isAlive(setting)) return 'offline';
  const info = connectorInfo.get(setting) || {};
  if ((compareSemanticVersions(info.connectorVersion, LXC_PATCH_MIN_VERSION) ?? -1) < 0) return 'too-old';
  return info.allowLxcPatch === false ? 'refused' : 'ready';
}

/** 1.5.149: does the helper of this node repair an interrupted dpkg run in containers (helper 1.8.1+)? */
function supportsLxcRepair(clusterId, node) {
  let setting;
  try { setting = key(clusterId, node); } catch (_) { return false; }
  const info = connectorInfo.get(setting) || {};
  return (compareSemanticVersions(info.helperVersion, LXC_REPAIR_MIN_VERSION) ?? -1) >= 0;
}

/** 1.5.162: does the Tik of this node repair an interrupted dpkg run before node updates (agent 1.9.1+)? */
function supportsNodeRepair(clusterId, node) {
  let setting;
  try { setting = key(clusterId, node); } catch (_) { return false; }
  const info = connectorInfo.get(setting) || {};
  return (compareSemanticVersions(info.connectorVersion, NODE_REPAIR_MIN_VERSION) ?? -1) >= 0;
}

/** 1.5.113: check (mode check) or install (mode install) the updates in a container. */
function runLxcPatch({ clusterId, node, vmid, mode, timeoutMs = MAX_TASK_MS }) {
  return dispatch({ clusterId, node, vmid, command: mode, action: 'lxc_patch', timeout: Math.min(Math.max(Number(timeoutMs) || MAX_TASK_MS, 60000), MAX_TASK_MS) });
}

function reachable(clusterId, node) {
  try { if (isAlive(key(clusterId, node))) return true; } catch (_) { return false; }
  try {
    // eslint-disable-next-line global-require
    return !!require('./tiksNodeService').nodeAccess(clusterId, node);
  } catch (_) {
    return false;
  }
}

// 1.5.114: second address of the portal for the Tiks (normally its IP in the local network, for example
// http://192.168.1.20:3000). A Tik that cannot reach the portal URL tries this address and goes back to
// the URL every 5 minutes. The address reaches the Tiks with every poll and heartbeat (agent 1.7.1 keeps it
// in /var/lib/portal-tiks/fallback-url). http is only allowed for a private IP address, because the node key
// travels with every request; any other host needs https. TIKS_IP_FALLBACK=0 sends an empty address, so the
// Tiks forget it again.
const FALLBACK_KEY = 'tiks_fallback_url';
const net = require('net');
function privateIp(host) {
  const value = String(host || '').replace(/^\[|\]$/g, '');
  if (net.isIPv4(value)) {
    const [a, b] = value.split('.').map(Number);
    return a === 10 || a === 127 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127);
  }
  if (net.isIPv6(value)) return /^(fc|fd|fe8|fe9|fea|feb)/i.test(value) || value === '::1';
  return false;
}
function normalizeFallbackUrl(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  let url;
  try { url = new URL(/^https?:\/\//i.test(text) ? text : `http://${text}`); } catch (_) { throw Object.assign(new Error('The fallback address is not valid.'), { status: 400 }); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || (url.pathname && url.pathname !== '/') || url.search || url.hash) {
    throw Object.assign(new Error('The fallback address must look like http://192.168.1.20:3000 (no path).'), { status: 400 });
  }
  if (url.protocol === 'http:' && !privateIp(url.hostname)) {
    throw Object.assign(new Error('Without https only a private IP address is allowed (10.x, 172.16 to 31.x, 192.168.x, fd00::/8).'), { status: 400 });
  }
  return `${url.protocol}//${url.host}`;
}
let fallbackCache = { at: 0, value: '' };
async function fallbackUrl() {
  if (process.env.TIKS_IP_FALLBACK === '0') return '';
  if (Date.now() - fallbackCache.at < 10000) return fallbackCache.value;
  const row = await get('SELECT value FROM settings WHERE key = ?', [FALLBACK_KEY]).catch(() => null);
  let value = '';
  try { value = normalizeFallbackUrl(row?.value || ''); } catch (_) { value = ''; }
  fallbackCache = { at: Date.now(), value };
  return value;
}
async function setFallbackUrl(input) {
  const value = normalizeFallbackUrl(input);
  await run(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, [FALLBACK_KEY, value]);
  fallbackCache = { at: 0, value: '' };
  return value;
}
function fallbackInfo() {
  return { enabled: process.env.TIKS_IP_FALLBACK !== '0', minVersion: '1.7.1' };
}

// 1.5.115: portal address for the Tiks (agent 1.8.0). After a change of the domain the administrator saves the
// new address here while the old one still answers. The Tiks get it with every poll and heartbeat answer, check
// that it answers and then write it into their env file. Only https; the agent only takes it from an answer that
// came over https from its current portal URL, never over the http fallback.
const PORTAL_URL_KEY = 'tiks_portal_url';
function normalizePortalUrl(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  let url;
  try { url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`); } catch (_) { throw Object.assign(new Error('The portal address is not valid.'), { status: 400 }); }
  if (url.protocol !== 'https:' || url.username || url.password || (url.pathname && url.pathname !== '/') || url.search || url.hash) {
    throw Object.assign(new Error('The portal address must look like https://upc.example.com (https, no path).'), { status: 400 });
  }
  return `https://${url.host}`;
}
let portalUrlCache = { at: 0, value: '' };
async function portalUrl() {
  if (process.env.TIKS_URL_UPDATE === '0') return '';
  if (Date.now() - portalUrlCache.at < 10000) return portalUrlCache.value;
  const row = await get('SELECT value FROM settings WHERE key = ?', [PORTAL_URL_KEY]).catch(() => null);
  let value = '';
  try { value = normalizePortalUrl(row?.value || ''); } catch (_) { value = ''; }
  portalUrlCache = { at: Date.now(), value };
  return value;
}
async function setPortalUrl(input) {
  const value = normalizePortalUrl(input);
  await run(`INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, [PORTAL_URL_KEY, value]);
  portalUrlCache = { at: 0, value: '' };
  return value;
}
function portalUrlInfo() {
  return { enabled: process.env.TIKS_URL_UPDATE !== '0', minVersion: '1.8.0' };
}

module.exports = { supportsNodeBackup, runNodeBackup, NODE_BACKUP_MIN_VERSION, supportsTemplateSend, sendNodeTemplate, TEMPLATE_SEND_MIN_VERSION, portalUrl, setPortalUrl, portalUrlInfo, normalizePortalUrl, fallbackUrl, setFallbackUrl, fallbackInfo, normalizeFallbackUrl, supportsNodePatch, runNodePatch, supportsLxcPatch, supportsLxcRepair, supportsNodeRepair, lxcPatchState, runLxcPatch, LXC_PATCH_MIN_VERSION, reachable, fsSupport, runFs, taskSupport, runTask, issueToken, enableDockerFeatures, supportsDockerFeatures, authenticate, status, statusAll, poll, heartbeat, dispatch, progress, complete, requestUpdate, completeUpdate, latest };
