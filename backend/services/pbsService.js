// 1.5.102: Proxmox Backup Server (PBS). Connections are stored by an administrator; the secret of the
// API token is kept encrypted and never sent back to the browser. Talks to the PBS API (port 8007).
const axios = require('axios');
const { trimTrailingSlashes } = require('../utils/safeText');
const https = require('https');
const { get, all, run } = require('../config/database');
const { encrypt, decrypt } = require('./cryptoService');

const httpError = (message, status = 400) => Object.assign(new Error(message), { status, statusCode: status });
const TIMEOUT_MS = Number(process.env.PBS_TIMEOUT_MS || 20000);

let schemaReady = null;
function ensureSchema() {
  if (!schemaReady) {
    schemaReady = run(`CREATE TABLE IF NOT EXISTS pbs_servers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      url TEXT NOT NULL,
      token_id TEXT NOT NULL,
      secret TEXT NOT NULL,
      fingerprint TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`).catch((error) => { schemaReady = null; throw error; });
  }
  return schemaReady;
}

const normFingerprint = (value) => String(value || '').trim().toUpperCase().replace(/[^0-9A-F]/g, '').replace(/(..)(?!$)/g, '$1:');

function normalizeUrl(value) {
  let url = trimTrailingSlashes(String(value || '').trim());
  if (!url) throw httpError('The address of the Backup Server is required.');
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  let parsed;
  try { parsed = new URL(url); } catch (_) { throw httpError('The address of the Backup Server is invalid.'); }
  if (!parsed.port && parsed.protocol === 'https:') parsed.port = '8007';
  return `${parsed.protocol}//${parsed.host}`;
}

function validTokenId(value) {
  const token = String(value || '').trim();
  // user@realm!tokenname
  if (!/^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+![A-Za-z0-9._-]+$/.test(token)) throw httpError('The token ID must look like user@realm!name.');
  return token;
}

// A pinned fingerprint is checked exactly; without one a self-signed certificate is accepted
// (like the cluster connections), unless PBS_TLS_VERIFY=1 asks for a trusted certificate.
function agentFor(fingerprint) {
  const pinned = normFingerprint(fingerprint);
  const verify = ['1', 'true', 'yes', 'on'].includes(String(process.env.PBS_TLS_VERIFY || '').toLowerCase());
  return new https.Agent({
    rejectUnauthorized: verify && !pinned,
    checkServerIdentity: pinned ? (host, cert) => {
      const seen = normFingerprint(cert?.fingerprint256);
      if (seen !== pinned) return new Error(`The certificate fingerprint of the Backup Server does not match (${seen || 'none'}).`);
      return undefined;
    } : undefined
  });
}

function clientFor(server) {
  const client = axios.create({
    baseURL: `${server.url}/api2/json`,
    headers: { Authorization: `PBSAPIToken=${server.token_id}:${server.secretPlain}` },
    httpsAgent: agentFor(server.fingerprint),
    timeout: TIMEOUT_MS,
    validateStatus: () => true
  });
  return client;
}

// 1.5.149: errors of the Backup Server go to the browser as 424 with the reason. Before they were
// 502, which the browser (and a reverse proxy such as Pangolin) treats as "portal restarting" and
// so the real reason never showed. PBS sends its error text as a plain body, not as JSON.
const PBS_ERROR_STATUS = 424;
function failure(response, fallback) {
  const status = response?.status || 0;
  if (status === 401) return httpError('The Backup Server rejected the API token (401). Check the token ID and the secret.', PBS_ERROR_STATUS);
  if (status === 403) return httpError('The API token lacks a permission on the Backup Server (403). It needs at least Datastore.Audit, for changes Datastore.Modify.', PBS_ERROR_STATUS);
  const data = response?.data;
  let message = typeof data === 'string' ? data : (data?.message || '');
  if (data && typeof data === 'object' && data.errors && typeof data.errors === 'object') {
    const details = Object.entries(data.errors).map(([key, value]) => `${key}: ${String(value).trim()}`).join(', ');
    if (details) message = `${String(message || '').trim()} ${details}`.trim();
  }
  message = String(message || '').trim();
  return httpError(message ? message.slice(0, 400) : fallback, PBS_ERROR_STATUS);
}

async function call(server, method, path, data, params) {
  let response;
  try {
    response = await clientFor(server).request({ method, url: path, data, params });
  } catch (error) {
    const reason = error.code === 'ECONNREFUSED' ? 'connection refused' : error.code === 'ETIMEDOUT' || error.code === 'ECONNABORTED' ? 'timeout' : (error.message || 'no answer');
    throw httpError(`The Backup Server is not reachable (${reason}).`, PBS_ERROR_STATUS);
  }
  if (response.status >= 300) throw failure(response, `The Backup Server answered with HTTP ${response.status}.`);
  return response.data?.data;
}

// 1.5.158: one file (or a folder as zip) of a file-level backup as a stream, for the node backups.
// Takes the id of a stored Backup Server and reads its address from the database itself.
async function fileDownload(serverId, store, params) {
  const server = await serverById(serverId);
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params || {})) if (value !== undefined && value !== null) query.append(key, String(value));
  return axios.request({
    method: 'get',
    baseURL: `${server.url}/api2/json`,
    url: `/admin/datastore/${encodeURIComponent(validStore(store))}/pxar-file-download?${query.toString()}`,
    headers: { Authorization: `PBSAPIToken=${server.token_id}:${server.secretPlain}` },
    httpsAgent: agentFor(server.fingerprint),
    responseType: 'stream',
    timeout: 0,
    validateStatus: () => true
  });
}

function present(row) {
  return { id: row.id, name: row.name, url: row.url, tokenId: row.token_id, fingerprint: row.fingerprint || '', hasSecret: !!row.secret, createdAt: row.created_at };
}

async function listServers() {
  await ensureSchema();
  return (await all('SELECT * FROM pbs_servers ORDER BY name')).map(present);
}

async function serverById(id) {
  await ensureSchema();
  const row = await get('SELECT * FROM pbs_servers WHERE id = ?', [Number(id)]);
  if (!row) throw httpError('Backup Server not found.', 404);
  return { ...row, secretPlain: decrypt(row.secret) };
}

function draftFrom(input, existing) {
  const secret = String(input?.secret || '').trim();
  if (!secret && !existing) throw httpError('The secret of the API token is required.');
  return {
    name: String(input?.name || '').trim().slice(0, 60) || 'Backup Server',
    url: normalizeUrl(input?.url),
    token_id: validTokenId(input?.tokenId),
    fingerprint: input?.fingerprint ? normFingerprint(input.fingerprint) : '',
    secretPlain: secret || existing?.secretPlain
  };
}

async function testServer(input, id) {
  const existing = id ? await serverById(id) : null;
  const server = draftFrom(input, existing);
  const version = await call(server, 'get', '/version');
  const stores = await call(server, 'get', '/admin/datastore').catch(() => []);
  return { version: version?.version || '', release: version?.release || '', datastores: (stores || []).map((item) => item.store) };
}

async function saveServer(input, id) {
  await ensureSchema();
  const existing = id ? await serverById(id) : null;
  const server = draftFrom(input, existing);
  await call(server, 'get', '/version');
  if (existing) {
    await run('UPDATE pbs_servers SET name = ?, url = ?, token_id = ?, secret = ?, fingerprint = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [server.name, server.url, server.token_id, encrypt(server.secretPlain), server.fingerprint || null, existing.id]);
    return present(await get('SELECT * FROM pbs_servers WHERE id = ?', [existing.id]));
  }
  const result = await run('INSERT INTO pbs_servers (name, url, token_id, secret, fingerprint) VALUES (?, ?, ?, ?, ?)',
    [server.name, server.url, server.token_id, encrypt(server.secretPlain), server.fingerprint || null]);
  return present(await get('SELECT * FROM pbs_servers WHERE id = ?', [result.lastID || result.id]));
}

async function deleteServer(id) {
  await serverById(id);
  await run('DELETE FROM pbs_servers WHERE id = ?', [Number(id)]);
}

// fingerprint of the certificate the server presents (to pin it, and for the cluster storage entry)
async function readFingerprint(server) {
  const info = await call(server, 'get', '/nodes/localhost/certificates/info').catch(() => null);
  const entry = (info || []).find((item) => item.fingerprint) || null;
  if (entry?.fingerprint) return normFingerprint(entry.fingerprint);
  if (!server.url.startsWith('https:')) return '';
  return new Promise((resolve) => {
    const target = new URL(server.url);
    const request = https.request({ host: target.hostname, port: target.port || 8007, method: 'HEAD', path: '/', rejectUnauthorized: false, timeout: 8000 }, (response) => {
      const cert = response.socket.getPeerCertificate();
      resolve(normFingerprint(cert?.fingerprint256));
      response.resume();
    });
    request.on('error', () => resolve(''));
    request.on('timeout', () => { request.destroy(); resolve(''); });
    request.end();
  });
}

const typeOf = (value) => (['vm', 'ct', 'host'].includes(value) ? value : null);
const snapshotKey = (item) => `${item['backup-type']}/${item['backup-id']}/${item['backup-time']}`;

function snapshotParams(input) {
  const type = typeOf(input?.type);
  const id = String(input?.id || '').trim();
  const time = Number(input?.time);
  if (!type || !/^[A-Za-z0-9._-]{1,64}$/.test(id) || !Number.isFinite(time) || time <= 0) throw httpError('Backup not found.', 404);
  return { 'backup-type': type, 'backup-id': id, 'backup-time': time };
}

function validStore(store) {
  const name = String(store || '').trim();
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(name)) throw httpError('Datastore not found.', 404);
  return name;
}

async function overview(id) {
  const server = await serverById(id);
  const [version, stores, usage, tasks] = await Promise.all([
    call(server, 'get', '/version'),
    call(server, 'get', '/admin/datastore'),
    call(server, 'get', '/status/datastore-usage').catch(() => []),
    call(server, 'get', '/nodes/localhost/tasks', null, { limit: 30 }).catch(() => [])
  ]);
  const usageBy = new Map((usage || []).map((item) => [item.store, item]));
  const datastores = await Promise.all((stores || []).map(async (store) => {
    const status = await call(server, 'get', `/admin/datastore/${encodeURIComponent(store.store)}/status`).catch(() => null);
    const snapshots = await call(server, 'get', `/admin/datastore/${encodeURIComponent(store.store)}/snapshots`).catch(() => []);
    const fromUsage = usageBy.get(store.store) || {};
    const list = (snapshots || []).map((item) => ({
      key: snapshotKey(item), type: item['backup-type'], id: String(item['backup-id']), time: Number(item['backup-time']),
      size: Number(item.size || 0), protected: !!item.protected, comment: item.comment || '', owner: item.owner || '',
      verification: item.verification?.state || null
    })).sort((a, b) => b.time - a.time);
    return {
      store: store.store, comment: store.comment || '',
      total: Number(status?.total ?? fromUsage.total ?? 0), used: Number(status?.used ?? fromUsage.used ?? 0), avail: Number(status?.avail ?? fromUsage.avail ?? 0),
      gc: status?.['gc-status'] ? { removedBytes: Number(status['gc-status']['removed-bytes'] || 0), pendingBytes: Number(status['gc-status']['pending-bytes'] || 0), upid: status['gc-status'].upid || null } : null,
      estimatedFull: fromUsage['estimated-full-date'] ? Number(fromUsage['estimated-full-date']) : null,
      snapshots: list,
      groups: new Set(list.map((item) => `${item.type}/${item.id}`)).size,
      unverified: list.filter((item) => item.verification !== 'ok').length,
      failedVerification: list.filter((item) => item.verification === 'failed').length
    };
  }));
  return {
    server: present(server),
    version: version?.version || '', release: version?.release || '',
    datastores,
    tasks: (tasks || []).slice(0, 30).map((task) => ({ upid: task.upid, type: task['worker_type'] || task.type, id: task['worker_id'] || task.id || '', start: Number(task.starttime || 0), end: Number(task.endtime || 0), status: task.status || (task.endtime ? 'OK' : 'running') }))
  };
}

async function deleteSnapshot(id, store, input) {
  const server = await serverById(id);
  const params = snapshotParams(input);
  const list = await call(server, 'get', `/admin/datastore/${encodeURIComponent(validStore(store))}/snapshots`, null, { 'backup-type': params['backup-type'], 'backup-id': params['backup-id'] });
  const found = (list || []).find((item) => Number(item['backup-time']) === params['backup-time']);
  if (!found) throw httpError('Backup not found.', 404);
  if (found.protected) throw httpError('The backup is protected. Remove the protection first.', 409);
  await call(server, 'delete', `/admin/datastore/${encodeURIComponent(store)}/snapshots`, null, params);
}

async function setProtected(id, store, input, value) {
  const server = await serverById(id);
  await call(server, 'put', `/admin/datastore/${encodeURIComponent(validStore(store))}/protected`, { ...snapshotParams(input), protected: !!value });
}

async function setNotes(id, store, input, notes) {
  const server = await serverById(id);
  await call(server, 'put', `/admin/datastore/${encodeURIComponent(validStore(store))}/notes`, { ...snapshotParams(input), notes: String(notes || '').slice(0, 500) });
}

async function startGc(id, store) {
  const server = await serverById(id);
  return call(server, 'post', `/admin/datastore/${encodeURIComponent(validStore(store))}/gc`, {});
}

async function startVerify(id, store, input) {
  const server = await serverById(id);
  const params = input?.type ? snapshotParams(input) : {};
  return call(server, 'post', `/admin/datastore/${encodeURIComponent(validStore(store))}/verify`, params);
}

// keep-last/daily/weekly/monthly for one backup group; dry run shows what would go
async function prune(id, store, input) {
  const server = await serverById(id);
  const type = typeOf(input?.type);
  const groupId = String(input?.id || '').trim();
  if (!type || !/^[A-Za-z0-9._-]{1,64}$/.test(groupId)) throw httpError('Backup not found.', 404);
  const keep = {};
  ['keep-last', 'keep-daily', 'keep-weekly', 'keep-monthly', 'keep-yearly'].forEach((key) => {
    const value = Number.parseInt(input?.[key], 10);
    if (Number.isInteger(value) && value > 0) keep[key] = Math.min(value, 999);
  });
  if (!Object.keys(keep).length) throw httpError('Choose at least one number of backups to keep.');
  const result = await call(server, 'post', `/admin/datastore/${encodeURIComponent(validStore(store))}/prune`, { 'backup-type': type, 'backup-id': groupId, 'dry-run': !!input?.dryRun, ...keep });
  return (result || []).map((item) => ({ time: Number(item['backup-time']), keep: !!item.keep, protected: !!item.protected }));
}

// 1.5.114: pending package updates of every Backup Server for the Updates page (Nodes). Only listed:
// the PBS API has no call that installs them with an API token (the GUI upgrade runs as root@pam in a
// console). PBS refreshes its package list itself every day; the page shows the command to install.
// Needs Sys.Audit on / itself (role Audit, propagate false; 1.5.116: /system/updates is no valid ACL path in PBS), otherwise state 'forbidden' with a hint.
async function updatesAll() {
  const servers = await listServers();
  return Promise.all(servers.map(async (item) => {
    const base = { id: item.id, name: item.name, url: item.url, tokenId: item.tokenId, checkedAt: new Date().toISOString() };
    let server;
    try { server = await serverById(item.id); } catch (error) { return { ...base, state: 'error', message: error.message, updates: [] }; }
    let response;
    try {
      response = await clientFor(server).request({ method: 'get', url: '/nodes/localhost/apt/update' });
    } catch (error) {
      return { ...base, state: 'offline', message: 'The Backup Server is not reachable.', updates: [] };
    }
    const version = await call(server, 'get', '/version').catch(() => null);
    const withVersion = { ...base, version: version?.version || '' };
    if (response.status === 403) return { ...withVersion, state: 'forbidden', message: 'The API token may not read the updates (it needs the role Audit on /).', updates: [] };
    if (response.status >= 300) return { ...withVersion, state: 'error', message: failure(response, `The Backup Server answered with HTTP ${response.status}.`).message, updates: [] };
    const updates = (response.data?.data || []).map((pkg) => ({ name: String(pkg.Package || pkg.package || ''), from: String(pkg.OldVersion || ''), to: String(pkg.Version || ''), title: String(pkg.Title || '') }))
      .filter((pkg) => pkg.name).sort((a, b) => a.name.localeCompare(b.name));
    return { ...withVersion, state: updates.length ? 'updates' : 'current', updates };
  }));
}

module.exports = {
  updatesAll,
  ensureSchema, listServers, serverById, testServer, saveServer, deleteServer, readFingerprint, overview,
  deleteSnapshot, setProtected, setNotes, startGc, startVerify, prune, normFingerprint, httpError,
  call, clientFor, validStore, fileDownload // 1.5.158: used by the node backups (namespaces, catalog, file download)
};
