// 1.5.158: node backups (beta). UPC backs up the system disk of the Proxmox nodes themselves to a
// Proxmox Backup Server: /etc, /etc/pve, /root, network and storage configuration plus a node profile.
// The backup runs on the node through the fixed Tik action node_backup (Tik 1.9.0); the Portal never
// sends shell text. Listing, download and retention of plain backups use the connection of the Backup
// Server that UPC already has; encrypted backups can only be opened on a node with the key.
// NODE_BACKUPS=0 switches everything off.
const { get, all, run } = require('../config/database');
const { encrypt, decrypt } = require('./cryptoService');
const pbs = require('./pbsService');
const proxmox = require('./proxmoxService');
const tiks = require('./tiksConnectorService');

const httpError = (message, status = 400) => Object.assign(new Error(message), { status, statusCode: status });
const enabled = () => process.env.NODE_BACKUPS !== '0';
const ROOT_NS = 'upc-nodes';
const NODE_RE = /^[A-Za-z0-9][A-Za-z0-9.-]{0,62}$/;
// keep-last protects the newest backups whatever their day: a manual backup right before a change never
// pushes out the one of last night.
const RETENTION = {
  '7d': { 'keep-last': 3, 'keep-daily': 7 },
  '1m': { 'keep-last': 3, 'keep-daily': 7, 'keep-weekly': 4 },
  '3m': { 'keep-last': 3, 'keep-daily': 7, 'keep-weekly': 4, 'keep-monthly': 3 },
  '1y': { 'keep-last': 3, 'keep-daily': 7, 'keep-weekly': 4, 'keep-monthly': 12 }
};
const PREVIEW_BYTES = 512 * 1024;

let schemaReady = null;
function ensureSchema() {
  if (!schemaReady) {
    schemaReady = (async () => {
      await pbs.ensureSchema();
      await run(`CREATE TABLE IF NOT EXISTS node_backup_config (
        cluster_id INTEGER PRIMARY KEY,
        pbs_server_id INTEGER,
        datastore TEXT,
        enabled INTEGER NOT NULL DEFAULT 0,
        run_time TEXT NOT NULL DEFAULT '03:00',
        retention TEXT NOT NULL DEFAULT '1m',
        encrypt INTEGER NOT NULL DEFAULT 0,
        include_vz INTEGER NOT NULL DEFAULT 0,
        warn_days INTEGER NOT NULL DEFAULT 3,
        token_id TEXT,
        token_secret TEXT,
        key_data TEXT,
        key_fingerprint TEXT,
        key_created_at TEXT,
        key_confirmed INTEGER NOT NULL DEFAULT 0,
        last_schedule TEXT,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`);
      await run(`CREATE TABLE IF NOT EXISTS node_backup_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        cluster_id INTEGER NOT NULL,
        node TEXT NOT NULL,
        kind TEXT NOT NULL,
        status TEXT NOT NULL,
        trigger TEXT,
        user_email TEXT,
        message TEXT,
        log TEXT,
        snapshot_time INTEGER,
        started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        finished_at DATETIME
      )`);
      await run('CREATE INDEX IF NOT EXISTS idx_node_backup_runs_cluster ON node_backup_runs (cluster_id, node, id)');
      // runs that were open when the Portal stopped can no longer report
      await run("UPDATE node_backup_runs SET status = 'failed', message = 'The Portal was restarted while this ran; check the result on the Backup Server.', finished_at = CURRENT_TIMESTAMP WHERE status = 'running'");
    })().catch((error) => { schemaReady = null; throw error; });
  }
  return schemaReady;
}

async function clusterById(id) {
  const row = await get('SELECT id, name, url, api_token FROM proxmox_clusters WHERE id = ?', [Number(id)]);
  if (!row) throw httpError('Cluster not found.', 404);
  return row;
}

const namespaceOf = (clusterId) => `${ROOT_NS}/cluster-${Number(clusterId)}`;

async function configRow(clusterId) {
  await ensureSchema();
  return (await get('SELECT * FROM node_backup_config WHERE cluster_id = ?', [Number(clusterId)])) || null;
}

function presentConfig(row) {
  return {
    pbsServerId: row?.pbs_server_id || null, datastore: row?.datastore || '', enabled: !!row?.enabled, time: row?.run_time || '03:00',
    retention: RETENTION[row?.retention] ? row.retention : '1m', encrypt: !!row?.encrypt, includeVz: !!row?.include_vz,
    warnDays: Number(row?.warn_days ?? 3), tokenId: row?.token_id || '', hasSecret: !!row?.token_secret,
    key: row?.key_data ? { fingerprint: row.key_fingerprint || '', createdAt: row.key_created_at || '', confirmed: !!row.key_confirmed } : null
  };
}

function nodeName(value) {
  const node = String(value || '');
  if (!NODE_RE.test(node)) throw httpError('Node not found.', 404);
  return node;
}

async function nodesOf(cluster) {
  let listed = [];
  try { listed = await proxmox.getClusterNodes(cluster.url, decrypt(cluster.api_token)); } catch (_) { listed = []; }
  const names = listed.map((item) => item.node);
  const status = await tiks.statusAll(cluster.id, names).catch(() => ({ nodes: [] }));
  const byNode = new Map((status.nodes || []).map((item) => [item.node, item]));
  const all = [...new Set([...names, ...byNode.keys()])].filter((name) => NODE_RE.test(name)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return all.map((node) => {
    const tik = byNode.get(node) || {};
    return { node, online: (listed.find((item) => item.node === node)?.status || 'unknown') === 'online', tikConnected: !!tik.connected,
      tikVersion: tik.connectorVersion && tik.connectorVersion !== 'unknown' ? tik.connectorVersion : '', supported: tiks.supportsNodeBackup(cluster.id, node) };
  });
}

/** Everything a node needs to reach the Backup Server; secrets only leave the Portal inside a Tik job. */
async function targetOf(clusterId, { needKey = false, time = null } = {}) {
  const row = await configRow(clusterId);
  if (!row?.pbs_server_id || !row.datastore) throw httpError('Choose a Backup Server and a datastore for the node backups first.', 409);
  if (!row.token_id || !row.token_secret) throw httpError('Enter the token for the nodes first (Setup).', 409);
  const server = await pbs.serverById(row.pbs_server_id);
  const url = new URL(server.url);
  if (url.protocol !== 'https:') throw httpError('Node backups need an https address of the Backup Server.', 409);
  const fingerprint = (server.fingerprint ? pbs.normFingerprint(server.fingerprint) : await pbs.readFingerprint(server)) || '';
  const host = url.hostname.includes(':') && !url.hostname.startsWith('[') ? `[${url.hostname}]` : url.hostname;
  const port = url.port || '8007';
  const request = { repository: `${row.token_id}@${host}${port === '8007' ? '' : `:${port}`}:${row.datastore}`, ns: namespaceOf(clusterId), fingerprint: fingerprint.toLowerCase(), secret: decrypt(row.token_secret) };
  if (needKey) {
    if (!row.key_data) throw httpError('This backup is encrypted, but UPC holds no key for this cluster.', 409);
    request.key = decrypt(row.key_data);
  }
  if (time !== null) request.time = Number(time);
  return { row, server, request };
}

async function ensureNamespace(server, store, clusterId) {
  const base = `/admin/datastore/${encodeURIComponent(store)}/namespace`;
  const existing = new Set(((await pbs.call(server, 'get', base, null, { 'max-depth': 2 }).catch(() => [])) || []).map((item) => item.ns));
  if (!existing.has(ROOT_NS)) await pbs.call(server, 'post', base, { name: ROOT_NS });
  const child = namespaceOf(clusterId);
  if (!existing.has(child)) await pbs.call(server, 'post', base, { name: child.split('/')[1], parent: ROOT_NS });
}

function presentSnapshot(item) {
  const files = (item.files || []).map((file) => (typeof file === 'string' ? { filename: file } : file));
  const root = files.find((file) => /^root\.m?pxar\.didx$/.test(file.filename || ''));
  return {
    time: Number(item['backup-time']), size: Number(item.size || 0), owner: item.owner || '',
    encrypted: files.some((file) => file['crypt-mode'] === 'encrypt'),
    archive: root?.filename || 'root.pxar.didx', profile: files.some((file) => /^facts\.m?pxar\.didx$/.test(file.filename || '')),
    factsArchive: (files.find((file) => /^facts\.m?pxar\.didx$/.test(file.filename || '')) || {}).filename || '',
    verification: item.verification?.state || null, protected: !!item.protected
  };
}

async function snapshotsOf(clusterId, row) {
  if (!row?.pbs_server_id || !row.datastore) return { byNode: new Map(), error: '' };
  try {
    const server = await pbs.serverById(row.pbs_server_id);
    const list = await pbs.call(server, 'get', `/admin/datastore/${encodeURIComponent(pbs.validStore(row.datastore))}/snapshots`, null, { ns: namespaceOf(clusterId), 'backup-type': 'host' });
    const byNode = new Map();
    (list || []).forEach((item) => {
      const node = String(item['backup-id']);
      if (!byNode.has(node)) byNode.set(node, []);
      byNode.get(node).push(presentSnapshot(item));
    });
    byNode.forEach((items) => items.sort((a, b) => b.time - a.time));
    return { byNode, error: '' };
  } catch (error) {
    // a namespace that does not exist yet is simply empty
    return { byNode: new Map(), error: /namespace|not found|No such/i.test(error.message) ? '' : error.message };
  }
}

const active = new Map(); // run id -> { log }
const busyNodes = new Set(); // `${clusterId}/${node}`

function presentRun(row, withLog = false) {
  const live = active.get(row.id);
  return { id: row.id, node: row.node, kind: row.kind, status: row.status, trigger: row.trigger || '', message: row.message || '', snapshotTime: row.snapshot_time || null,
    startedAt: row.started_at, finishedAt: row.finished_at || null, ...(withLog ? { log: live ? live.log : (row.log || '') } : {}) };
}

async function state(clusterId) {
  if (!enabled()) throw httpError('Node backups are switched off.', 404);
  const cluster = await clusterById(clusterId);
  const row = await configRow(clusterId);
  const [nodes, snapshots, runs, servers] = await Promise.all([
    nodesOf(cluster), snapshotsOf(clusterId, row),
    all('SELECT id, node, kind, status, trigger, message, snapshot_time, started_at, finished_at FROM node_backup_runs WHERE cluster_id = ? ORDER BY id DESC LIMIT 60', [Number(clusterId)]),
    pbs.listServers()
  ]);
  let datastores = [];
  if (row?.pbs_server_id) {
    try {
      const server = await pbs.serverById(row.pbs_server_id);
      datastores = ((await pbs.call(server, 'get', '/admin/datastore')) || []).map((item) => item.store);
    } catch (_) { datastores = row.datastore ? [row.datastore] : []; }
  }
  const known = new Set(nodes.map((item) => item.node));
  const list = nodes.map((item) => {
    const mine = runs.filter((entry) => entry.node === item.node);
    const lastBackup = mine.find((entry) => entry.kind === 'backup' && entry.status !== 'running');
    const lastTest = mine.find((entry) => entry.kind === 'test' && entry.status !== 'running');
    const running = mine.find((entry) => entry.status === 'running');
    const newest = (snapshots.byNode.get(item.node) || [])[0];
    const stale = !!row?.enabled && (!newest || Date.now() / 1000 - newest.time > Number(row.warn_days || 3) * 86400);
    return { ...item, stale, snapshots: snapshots.byNode.get(item.node) || [], lastRun: lastBackup ? presentRun(lastBackup) : null, lastTest: lastTest ? presentRun(lastTest) : null, running: running ? presentRun(running) : null };
  });
  // backups of nodes that left the cluster stay visible
  snapshots.byNode.forEach((items, node) => { if (!known.has(node)) list.push({ node, online: false, tikConnected: false, tikVersion: '', supported: false, gone: true, snapshots: items, lastRun: null, lastTest: null, running: null }); });
  return {
    cluster: { id: cluster.id, name: cluster.name }, config: presentConfig(row), namespace: namespaceOf(clusterId), rootNamespace: ROOT_NS,
    servers: servers.map((item) => ({ id: item.id, name: item.name, url: item.url })), datastores, nodes: list, pbsError: snapshots.error,
    runs: runs.slice(0, 20).map((entry) => presentRun(entry)), minTik: tiks.NODE_BACKUP_MIN_VERSION, timezone: zone()
  };
}

async function datastoresOf(serverId) {
  const server = await pbs.serverById(serverId);
  return ((await pbs.call(server, 'get', '/admin/datastore')) || []).map((item) => item.store);
}

async function saveConfig(clusterId, input) {
  if (!enabled()) throw httpError('Node backups are switched off.', 404);
  await clusterById(clusterId);
  const row = await configRow(clusterId);
  const serverId = input.pbsServerId ? Number(input.pbsServerId) : null;
  if (serverId) await pbs.serverById(serverId);
  const datastore = input.datastore ? pbs.validStore(input.datastore) : '';
  const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(input.time || '')) ? String(input.time) : (row?.run_time || '03:00');
  const retention = RETENTION[input.retention] ? input.retention : (row?.retention || '1m');
  const warnDays = Math.min(60, Math.max(1, Number.parseInt(input.warnDays, 10) || 3));
  let tokenId = row?.token_id || '';
  if (typeof input.tokenId === 'string' && input.tokenId.trim()) {
    tokenId = input.tokenId.trim();
    if (!/^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+![A-Za-z0-9._-]+$/.test(tokenId)) throw httpError('The token ID must look like user@realm!name.');
  }
  let secret = row?.token_secret || null;
  if (typeof input.secret === 'string' && input.secret.trim()) {
    const plain = input.secret.trim();
    if (plain.length < 8 || plain.length > 200 || !/^[\x21-\x7e]+$/.test(plain)) throw httpError('The secret of the token is invalid.');
    secret = encrypt(plain);
  }
  const wantsEncrypt = !!input.encrypt;
  if (wantsEncrypt && !row?.key_data) throw httpError('Create the key first (Setup), then switch encryption on.', 409);
  const wantsEnabled = !!input.enabled;
  if (wantsEnabled && (!serverId || !datastore || !tokenId || !secret)) throw httpError('Choose the Backup Server and the datastore and enter the token for the nodes before switching the schedule on.', 409);
  await run(`INSERT INTO node_backup_config (cluster_id, pbs_server_id, datastore, enabled, run_time, retention, encrypt, include_vz, warn_days, token_id, token_secret, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(cluster_id) DO UPDATE SET pbs_server_id = excluded.pbs_server_id, datastore = excluded.datastore, enabled = excluded.enabled, run_time = excluded.run_time,
      retention = excluded.retention, encrypt = excluded.encrypt, include_vz = excluded.include_vz, warn_days = excluded.warn_days, token_id = excluded.token_id,
      token_secret = excluded.token_secret, updated_at = CURRENT_TIMESTAMP`,
  [Number(clusterId), serverId, datastore, wantsEnabled ? 1 : 0, time, retention, wantsEncrypt ? 1 : 0, input.includeVz ? 1 : 0, warnDays, tokenId || null, secret]);
  // switching the schedule on (or moving the time) after today's time has passed starts tomorrow, not at once
  if (wantsEnabled && (!row?.enabled || row.run_time !== time)) {
    const now = zoned(new Date(), zone());
    const [hour, minute] = time.split(':').map(Number);
    await run('UPDATE node_backup_config SET last_schedule = ? WHERE cluster_id = ?', [now.minutes >= hour * 60 + minute ? now.day : null, Number(clusterId)]);
  }
  return presentConfig(await configRow(clusterId));
}

async function firstCapableNode(clusterId) {
  const cluster = await clusterById(clusterId);
  const node = (await nodesOf(cluster)).find((item) => item.supported);
  if (!node) throw httpError(`No node of this cluster has a connected Tik ${tiks.NODE_BACKUP_MIN_VERSION} or newer. Update the Tiks first (Clusters › Tiks).`, 409);
  return node.node;
}

function parseResult(result, fallback) {
  if (result.exitCode !== 0) {
    const text = String(result.stderr || result.stdout || '').trim().replace(/^PORTAL:/, '');
    throw httpError(text ? text.split('\n').pop().slice(0, 400) : fallback, 424);
  }
  return result.stdout;
}

async function tikCall(clusterId, node, request, options = {}) {
  try {
    return await tiks.runNodeBackup({ clusterId: Number(clusterId), node, request, ...options });
  } catch (error) {
    throw httpError(error.message || 'The Tik did not answer.', 424);
  }
}

/** Creates the namespace with the connection of UPC and lets one node try its own token. */
async function testSetup(clusterId) {
  const { row, server, request } = await targetOf(clusterId);
  await ensureNamespace(server, pbs.validStore(row.datastore), clusterId);
  const node = await firstCapableNode(clusterId);
  const answer = JSON.parse(parseResult(await tikCall(clusterId, node, { op: 'probe', ...request }, { interactive: true, timeoutMs: 90000 }), 'The node could not test the connection.'));
  if (!answer.client) throw httpError(`proxmox-backup-client is not installed on ${node} (apt install proxmox-backup-client).`, 424);
  if (!answer.reachable) throw httpError(`${node} could not reach the Backup Server with the token: ${answer.error || 'no answer'}`, 424);
  return { node, client: answer.client };
}

async function createKey(clusterId) {
  const row = await configRow(clusterId);
  if (row?.key_data) throw httpError('This cluster already has a key. Backups made with it need exactly this key.', 409);
  const node = await firstCapableNode(clusterId);
  const text = parseResult(await tikCall(clusterId, node, { op: 'keygen' }, { interactive: true, timeoutMs: 90000 }), 'The key could not be created.');
  let parsed;
  try { parsed = JSON.parse(text); } catch (_) { parsed = null; }
  if (!parsed || typeof parsed.data !== 'string' || text.length > 4000) throw httpError('The node returned no valid key.', 424);
  const created = new Date().toISOString();
  await run(`INSERT INTO node_backup_config (cluster_id, key_data, key_fingerprint, key_created_at, key_confirmed) VALUES (?, ?, ?, ?, 0)
    ON CONFLICT(cluster_id) DO UPDATE SET key_data = excluded.key_data, key_fingerprint = excluded.key_fingerprint, key_created_at = excluded.key_created_at, key_confirmed = 0`,
  [Number(clusterId), encrypt(text), String(parsed.fingerprint || '').slice(0, 120), created]);
  return presentConfig(await configRow(clusterId)).key;
}

async function exportKey(clusterId) {
  const row = await configRow(clusterId);
  if (!row?.key_data) throw httpError('This cluster has no key.', 404);
  return { filename: `upc-node-backup-key-cluster-${Number(clusterId)}.json`, text: decrypt(row.key_data) };
}

async function confirmKey(clusterId) {
  const row = await configRow(clusterId);
  if (!row?.key_data) throw httpError('This cluster has no key.', 404);
  await run('UPDATE node_backup_config SET key_confirmed = 1 WHERE cluster_id = ?', [Number(clusterId)]);
}

async function openRun(clusterId, node, kind, trigger, userEmail, snapshotTime = null) {
  const inserted = await run('INSERT INTO node_backup_runs (cluster_id, node, kind, status, trigger, user_email, snapshot_time) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [Number(clusterId), node, kind, 'running', trigger, userEmail || '', snapshotTime]);
  const id = inserted.lastID ?? inserted.id ?? (await get('SELECT MAX(id) AS id FROM node_backup_runs')).id;
  active.set(id, { log: '' });
  return id;
}

async function closeRun(id, status, message) {
  const live = active.get(id);
  await run('UPDATE node_backup_runs SET status = ?, message = ?, log = ?, finished_at = CURRENT_TIMESTAMP WHERE id = ?', [status, String(message || '').slice(0, 600), (live?.log || '').slice(-60000), id]).catch(() => {});
  active.delete(id);
}

const appendLog = (id) => ({ chunk }) => { const live = active.get(id); if (live) live.log = (live.log + chunk).slice(-60000); };

async function pruneNode(clusterId, node, row, server) {
  const keep = RETENTION[row.retention] || RETENTION['1m'];
  await pbs.call(server, 'post', `/admin/datastore/${encodeURIComponent(pbs.validStore(row.datastore))}/prune`, { ns: namespaceOf(clusterId), 'backup-type': 'host', 'backup-id': node, ...keep });
}

/** One backup of one node; resolves when it has finished. Never two operations on one node at a time. */
async function backupNode(clusterId, node, { trigger = 'manual', userEmail = '' } = {}) {
  const lock = `${Number(clusterId)}/${node}`;
  if (busyNodes.has(lock)) throw httpError(`A backup or restore is already running on ${node}.`, 409);
  const { row, server, request } = await targetOf(clusterId, { needKey: false });
  if (row.encrypt) {
    if (!row.key_data) throw httpError('Encryption is on, but this cluster has no key.', 409);
    request.key = decrypt(row.key_data);
  }
  if (!tiks.supportsNodeBackup(Number(clusterId), node)) throw httpError(`The Tik on ${node} is offline or older than ${tiks.NODE_BACKUP_MIN_VERSION}.`, 409);
  busyNodes.add(lock);
  let id;
  try {
    await ensureNamespace(server, pbs.validStore(row.datastore), clusterId);
    id = await openRun(clusterId, node, 'backup', trigger, userEmail);
  } catch (error) { busyNodes.delete(lock); throw error; }
  const done = (async () => {
    try {
      const result = await tiks.runNodeBackup({ clusterId: Number(clusterId), node, request: { op: 'backup', includeVz: !!row.include_vz, ...request }, onProgress: appendLog(id), timeoutMs: 3 * 60 * 60 * 1000 });
      const live = active.get(id);
      if (live && result.stdout && !live.log.includes(result.stdout.slice(-200))) live.log = result.stdout.slice(-60000);
      if (result.exitCode !== 0) {
        const reason = String(result.stderr || '').replace(/^PORTAL:/, '').trim() || (String(result.stdout || '').trim().split('\n').filter((line) => /error/i.test(line)).pop() || `exit code ${result.exitCode}`);
        await closeRun(id, 'failed', reason);
        return { id, ok: false };
      }
      let note = '';
      try { await pruneNode(clusterId, node, row, server); } catch (error) { note = `Backup done, but old backups could not be removed: ${error.message}`; }
      await closeRun(id, note ? 'warning' : 'ok', note);
      return { id, ok: true };
    } catch (error) {
      await closeRun(id, 'failed', error.message);
      return { id, ok: false };
    } finally { busyNodes.delete(lock); }
  })();
  return { id, done };
}

/** "Back up now" for one node or all nodes of the cluster, one after the other. Answers at once with the run of the first node. */
async function runNow(clusterId, input, userEmail) {
  if (!enabled()) throw httpError('Node backups are switched off.', 404);
  const cluster = await clusterById(clusterId);
  const nodes = await nodesOf(cluster);
  const wanted = input?.node ? [nodeName(input.node)] : nodes.filter((item) => item.supported).map((item) => item.node);
  if (!wanted.length) throw httpError(`No node has a connected Tik ${tiks.NODE_BACKUP_MIN_VERSION} or newer.`, 409);
  const first = await backupNode(clusterId, wanted[0], { trigger: 'manual', userEmail });
  (async () => {
    await first.done;
    for (const node of wanted.slice(1)) {
      try { await (await backupNode(clusterId, node, { trigger: 'manual', userEmail })).done; } catch (error) { await failedRun(clusterId, node, 'manual', error.message); }
    }
  })().catch(() => {});
  return { runId: first.id, nodes: wanted };
}

async function failedRun(clusterId, node, trigger, message) {
  const id = await openRun(clusterId, node, 'backup', trigger, '').catch(() => null);
  if (id) await closeRun(id, 'failed', message);
}

async function runById(clusterId, runId) {
  await ensureSchema();
  const row = await get('SELECT * FROM node_backup_runs WHERE id = ? AND cluster_id = ?', [Number(runId), Number(clusterId)]);
  if (!row) throw httpError('Run not found.', 404);
  return presentRun(row, true);
}

async function snapshotOf(clusterId, node, time) {
  const row = await configRow(clusterId);
  const { byNode, error } = await snapshotsOf(clusterId, row);
  if (error) throw httpError(error, 424);
  const found = (byNode.get(node) || []).find((item) => item.time === Number(time));
  if (!found) throw httpError('Backup not found.', 404);
  return { row, snapshot: found };
}

function cleanPath(value, allowRoot = true) {
  const path = String(value || '/');
  if (!path.startsWith('/') || path.length > 1024 || /[\0\r\n]/.test(path) || path.split('/').some((part) => part === '..' || part === '.') || /\/\//.test(path) || (path.length > 1 && path.endsWith('/')) || (!allowRoot && path === '/')) throw httpError('Invalid path.');
  return path;
}

const b64 = (text) => Buffer.from(text, 'utf8').toString('base64');
const kindOf = (type) => (type === 'd' ? 'd' : type === 'f' ? 'f' : type === 'l' ? 'l' : 'o');

function pbsFileParams(clusterId, node, snapshot, path, facts) {
  const archive = facts ? snapshot.factsArchive : snapshot.archive;
  if (!archive) throw httpError('This backup has no node profile.', 404);
  const split = /\.mpxar\.didx$/.test(archive);
  return { params: { ns: namespaceOf(clusterId), 'backup-type': 'host', 'backup-id': node, 'backup-time': snapshot.time,
    filepath: b64(split ? path : `/${archive}${path === '/' ? '' : path}`), ...(split ? { 'archive-name': archive } : {}) } };
}

/** Folder listing of one backup. Plain backups: catalog of the Backup Server. Encrypted: the node itself with the key. */
async function listFiles(clusterId, nodeInput, query) {
  const node = nodeName(nodeInput);
  const path = cleanPath(query.dir || '/');
  const facts = query.archive === 'facts';
  const { row, snapshot } = await snapshotOf(clusterId, node, query.time);
  if (snapshot.encrypted) {
    const { request } = await targetOf(clusterId, { needKey: true, time: snapshot.time });
    const text = parseResult(await tikCall(clusterId, node, { op: 'list', dir: path, ...(facts ? { archive: 'facts' } : {}), ...request }, { interactive: true, timeoutMs: 180000 }), 'The node could not list the backup.');
    const answer = JSON.parse(text);
    return { dir: path, via: 'node', more: !!answer.more, entries: (answer.entries || []).map((item) => ({ name: String(item.name), type: kindOf(item.type), size: item.size ?? null, mtime: item.mtime ? Math.floor(Date.parse(item.mtime) / 1000) || null : null }))
      .sort((a, b) => (a.type === 'd') === (b.type === 'd') ? a.name.localeCompare(b.name) : a.type === 'd' ? -1 : 1) };
  }
  const server = await pbs.serverById(row.pbs_server_id);
  const { params } = pbsFileParams(clusterId, node, snapshot, path, facts);
  const list = await pbs.call(server, 'get', `/admin/datastore/${encodeURIComponent(pbs.validStore(row.datastore))}/catalog`, null, params);
  return { dir: path, via: 'server', more: false, entries: (list || []).map((item) => ({ name: String(item.text ?? ''), type: kindOf(item.type), size: item.size ?? null, mtime: item.mtime ?? null }))
    .filter((item) => item.name && item.name !== '.' && item.name !== '..')
    .sort((a, b) => (a.type === 'd') === (b.type === 'd') ? a.name.localeCompare(b.name) : a.type === 'd' ? -1 : 1) };
}

/** A file of a backup for preview or download. Returns either { buffer } or { stream } with a file name. */
async function readFile(clusterId, nodeInput, query, { preview = false } = {}) {
  const node = nodeName(nodeInput);
  const path = cleanPath(query.path, false);
  const facts = query.archive === 'facts';
  const { row, snapshot } = await snapshotOf(clusterId, node, query.time);
  const name = path.split('/').pop() || 'file';
  if (snapshot.encrypted) {
    const { request } = await targetOf(clusterId, { needKey: true, time: snapshot.time });
    const text = parseResult(await tikCall(clusterId, node, { op: 'read', path, ...(facts ? { archive: 'facts' } : {}), ...request }, { interactive: true, timeoutMs: 180000 }), 'The node could not read the file.');
    const answer = JSON.parse(text);
    return { name, buffer: Buffer.from(String(answer.data || ''), 'base64') };
  }
  const server = await pbs.serverById(row.pbs_server_id);
  const { params } = pbsFileParams(clusterId, node, snapshot, path, facts);
  const response = await pbs.clientFor(server).request({ method: 'get', url: `/admin/datastore/${encodeURIComponent(pbs.validStore(row.datastore))}/pxar-file-download`, params, responseType: 'stream', timeout: 0 });
  if (response.status >= 300) {
    let body = '';
    for await (const chunk of response.data) { body += chunk.toString('utf8'); if (body.length > 600) break; }
    if (/error opening|not found|No such/i.test(body)) throw httpError('This file is not in the backup.', 404);
    throw httpError(body.trim().slice(0, 300) || `The Backup Server answered with HTTP ${response.status}.`, 424);
  }
  if (!preview) return { name: query.folder === '1' ? `${name}.zip` : name, stream: response.data, type: response.headers['content-type'] || 'application/octet-stream' };
  const chunks = [];
  let size = 0;
  for await (const chunk of response.data) {
    size += chunk.length;
    if (size > PREVIEW_BYTES) { response.data.destroy(); throw httpError('The file is too large for a preview. Download it instead.', 413); }
    chunks.push(chunk);
  }
  return { name, buffer: Buffer.concat(chunks) };
}

async function previewFile(clusterId, node, query) {
  const file = await readFile(clusterId, node, query, { preview: true });
  const binary = file.buffer.subarray(0, 4000).includes(0);
  return { name: file.name, size: file.buffer.length, binary, text: binary ? '' : file.buffer.toString('utf8') };
}

/** Restores files of a backup on the node it came from. Runs as its own run with a report. */
async function restoreFiles(clusterId, nodeInput, input, userEmail) {
  if (!enabled()) throw httpError('Node backups are switched off.', 404);
  const node = nodeName(nodeInput);
  const paths = Array.isArray(input.paths) ? input.paths.map((item) => cleanPath(item, false)) : [];
  if (!paths.length || paths.length > 50) throw httpError('Choose between 1 and 50 files or folders.');
  const where = input.where === 'original' ? 'original' : 'folder';
  const { snapshot } = await snapshotOf(clusterId, node, input.time);
  const { request } = await targetOf(clusterId, { needKey: snapshot.encrypted, time: snapshot.time });
  const lock = `${Number(clusterId)}/${node}`;
  if (busyNodes.has(lock)) throw httpError(`A backup or restore is already running on ${node}.`, 409);
  busyNodes.add(lock);
  const id = await openRun(clusterId, node, 'restore', 'manual', userEmail, snapshot.time).catch((error) => { busyNodes.delete(lock); throw error; });
  try {
    const result = await tiks.runNodeBackup({ clusterId: Number(clusterId), node, request: { op: 'restore', paths, where, ...request }, timeoutMs: 60 * 60 * 1000 });
    if (result.exitCode !== 0) throw new Error(String(result.stderr || '').replace(/^PORTAL:/, '').trim() || `exit code ${result.exitCode}`);
    const answer = JSON.parse(result.stdout);
    const live = active.get(id);
    if (live) live.log = (answer.report || []).join('\n');
    await closeRun(id, 'ok', `Restored into ${answer.folder}`);
    return { runId: id, folder: answer.folder, original: !!answer.original, report: answer.report || [] };
  } catch (error) {
    await closeRun(id, 'failed', error.message);
    throw httpError(error.message, error.status || 424);
  } finally { busyNodes.delete(lock); }
}

/** Restore test: the node reads one small file of the backup back, with the key when it is encrypted. */
async function testRestore(clusterId, nodeInput, input, userEmail) {
  const node = nodeName(nodeInput);
  const { snapshot } = await snapshotOf(clusterId, node, input.time);
  const { request } = await targetOf(clusterId, { needKey: snapshot.encrypted, time: snapshot.time });
  const lock = `${Number(clusterId)}/${node}`;
  if (busyNodes.has(lock)) throw httpError(`A backup or restore is already running on ${node}.`, 409);
  busyNodes.add(lock);
  const id = await openRun(clusterId, node, 'test', 'manual', userEmail, snapshot.time).catch((error) => { busyNodes.delete(lock); throw error; });
  try {
    const result = await tiks.runNodeBackup({ clusterId: Number(clusterId), node, request: { op: 'test', ...request }, timeoutMs: 10 * 60 * 1000 });
    if (result.exitCode !== 0) throw new Error(String(result.stderr || '').replace(/^PORTAL:/, '').trim() || `exit code ${result.exitCode}`);
    await closeRun(id, 'ok', `Read back ${JSON.parse(result.stdout).file || 'a file'}`);
    return { ok: true };
  } catch (error) {
    await closeRun(id, 'failed', error.message);
    throw httpError(error.message, error.status || 424);
  } finally { busyNodes.delete(lock); }
}

function zone() {
  for (const candidate of [process.env.PORTAL_TIMEZONE, process.env.TZ, 'Europe/Berlin']) {
    if (!candidate) continue;
    try { new Intl.DateTimeFormat('en-US', { timeZone: candidate }).format(new Date()); return candidate; } catch (_) { /* next */ }
  }
  return 'UTC';
}

function zoned(date, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(date).map((part) => [part.type, part.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}

/** Is the daily run of this cluster due? Once per day, at or after the chosen time, never a second time on the same day. */
function due(row, now = new Date(), timeZone = zone()) {
  const [hour, minute] = String(row.run_time || '03:00').split(':').map(Number);
  const today = zoned(now, timeZone);
  if (today.minutes < hour * 60 + minute) return false;
  return row.last_schedule !== today.day;
}

async function scheduledRun(row) {
  const today = zoned(new Date(), zone()).day;
  await run('UPDATE node_backup_config SET last_schedule = ? WHERE cluster_id = ?', [today, row.cluster_id]);
  const cluster = await clusterById(row.cluster_id);
  const failed = [];
  // the nodes of a cluster run one after the other, never at the same time
  for (const item of await nodesOf(cluster)) {
    try {
      if (!item.supported) throw new Error(item.tikConnected ? `The Tik is older than ${tiks.NODE_BACKUP_MIN_VERSION}.` : 'The Tik is offline.');
      const result = await (await backupNode(row.cluster_id, item.node, { trigger: 'schedule' })).done;
      if (!result.ok) failed.push({ node: item.node, message: (await runById(row.cluster_id, result.id).catch(() => ({}))).message || 'failed' });
    } catch (error) {
      await failedRun(row.cluster_id, item.node, 'schedule', error.message);
      failed.push({ node: item.node, message: error.message });
    }
  }
  if (failed.length) await mailFailed(cluster, failed).catch((error) => console.warn('[node-backups] mail:', error.message));
}

async function mailFailed(cluster, nodes) {
  const { sendEmail } = require('./emailService');
  const { nodeBackupFailedTemplate } = require('./emailTemplates');
  const mode = await get("SELECT value FROM settings WHERE key = 'portal_mode'").catch(() => null);
  const path = mode?.value === 'shared' ? 'admin?tab=nodebackups' : 'dashboard?tab=backups';
  const recipients = await all("SELECT email, name, preferred_language, preferred_theme FROM users WHERE role = 'admin' AND admin_of_user_id IS NULL AND email IS NOT NULL AND email != ''").catch(() => []);
  for (const user of recipients) {
    const template = nodeBackupFailedTemplate({ name: user.name, clusterName: cluster.name, nodes, path, language: user.preferred_language || 'en', theme: user.preferred_theme || 'light' });
    // eslint-disable-next-line no-await-in-loop
    await sendEmail(user.email, template.subject, template.text, template.html).catch(() => ({ success: false }));
  }
}

function startNodeBackupScheduler() {
  if (!enabled()) return;
  ensureSchema().catch((error) => console.warn('[node-backups] schema:', error.message));
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await ensureSchema();
      const rows = await all('SELECT * FROM node_backup_config WHERE enabled = 1');
      for (const row of rows) {
        if (due(row)) await scheduledRun(row).catch((error) => console.warn('[node-backups] scheduled run:', error.message));
      }
    } catch (error) {
      console.warn('[node-backups] scheduler:', error.message);
    } finally { running = false; }
  };
  setTimeout(tick, 90 * 1000).unref?.();
  setInterval(tick, 60 * 1000).unref?.();
}

module.exports = {
  enabled, ensureSchema, state, datastoresOf, saveConfig, testSetup, createKey, exportKey, confirmKey, runNow, runById, listFiles, readFile, previewFile,
  restoreFiles, testRestore, startNodeBackupScheduler, due, namespaceOf, RETENTION
};
