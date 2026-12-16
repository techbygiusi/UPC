/**
 * 1.5.67: IP address management (IPAM) for users.
 *
 * Every user keeps an own list of used IP addresses. An entry is either written by hand
 * (ip, name, note) or linked to a machine: a server the user can open, a container/VM
 * creation job or an App Store installation. Linked entries take name and IP from the
 * machine while it exists, so they stay correct after the job has finished.
 * IPAM=0 switches the feature off (no menu entry, API answers 404).
 */
const net = require('net');
const { get, run, all } = require('../config/database');
const { AppError } = require('../middleware/errorHandler');

let ready = null;
function ensureTable() {
  if (!ready) {
    ready = (async () => {
      await run(`CREATE TABLE IF NOT EXISTS ipam_entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        ip TEXT,
        label TEXT,
        note TEXT,
        resource_id INTEGER,
        job_id INTEGER,
        deployment_id INTEGER,
        source TEXT NOT NULL DEFAULT 'manual',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )`);
      await run('CREATE INDEX IF NOT EXISTS idx_ipam_entries_user ON ipam_entries(user_id)');
      // 1.5.68: optional subnet mask and gateway
      await run('ALTER TABLE ipam_entries ADD COLUMN subnet_mask TEXT').catch(() => {});
      await run('ALTER TABLE ipam_entries ADD COLUMN gateway TEXT').catch(() => {});
    })().catch((error) => { ready = null; throw error; });
  }
  return ready;
}

function enabled() {
  return String(process.env.IPAM ?? '1').trim() !== '0';
}

function httpError(message, status = 400) {
  return new AppError(message, status);
}

/** IPv4 or IPv6, optionally with a prefix (10.0.0.0/24). Returns the cleaned value or ''. */
function cleanIp(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const [address, prefix, extra] = raw.split('/');
  if (extra !== undefined) return null;
  const family = net.isIP(address);
  if (!family) return null;
  if (prefix !== undefined) {
    const bits = Number(prefix);
    if (!/^\d{1,3}$/.test(prefix) || bits > (family === 4 ? 32 : 128)) return null;
    return `${address.toLowerCase()}/${bits}`;
  }
  return address.toLowerCase();
}

/** 1.5.68: subnet mask as 255.255.255.0, /24 or 24 (IPv6: /64 or 64). Returns the cleaned value, '' or null. */
function cleanMask(value) {
  const raw = String(value || '').trim().replace(/^\//, '');
  if (!raw) return '';
  if (/^\d{1,3}$/.test(raw)) return Number(raw) <= 128 ? `/${Number(raw)}` : null;
  if (net.isIPv4(raw)) {
    const bits = raw.split('.').map((part) => Number(part).toString(2).padStart(8, '0')).join('');
    return /^1*0*$/.test(bits) ? raw : null;
  }
  return null;
}

/** 1.5.68: gateway is a plain IPv4/IPv6 address or ''. */
function cleanGateway(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  return net.isIP(raw) ? raw.toLowerCase() : null;
}

function networkFields(body, entry = {}) {
  const mask = body.subnetMask !== undefined ? cleanMask(body.subnetMask) : (entry.subnet_mask || '');
  if (mask === null) throw httpError('Please enter the subnet mask as 255.255.255.0 or /24.');
  const gateway = body.gateway !== undefined ? cleanGateway(body.gateway) : (entry.gateway || '');
  if (gateway === null) throw httpError('Please enter the gateway as an IP address.');
  return { mask, gateway };
}

function text(value, max) {
  return String(value ?? '').trim().slice(0, max);
}

const bare = (ip) => String(ip || '').split('/')[0];

async function resourceInfo(resourceId, live = new Map()) {
  if (!resourceId) return null;
  const row = await get(`SELECT r.id, r.name, r.container_id, COALESCE(NULLIF(r.manual_ip, ''), pm.ip) AS ip
    FROM resources r
    LEFT JOIN provisioned_machines pm ON pm.cluster_id = r.cluster_id AND CAST(pm.vmid AS TEXT) = CAST(r.container_id AS TEXT)
    WHERE r.id = ?`, [resourceId]).catch(() => null);
  // the IP Proxmox reports right now wins over stored ones
  if (row && live.get(String(row.id))) row.ip = live.get(String(row.id));
  return row;
}

/** Name, IP and state of the machine an entry is linked to. */
async function resolveLink(entry, live = new Map()) {
  if (entry.deployment_id) {
    const dep = await get('SELECT id, hostname, app_name, status, resource_id, job_id FROM app_store_deployments WHERE id = ? AND user_id = ?', [entry.deployment_id, entry.user_id]).catch(() => null);
    if (!dep) return { kind: 'app', state: 'missing' };
    const job = dep.job_id ? await get('SELECT ip FROM provisioning_jobs WHERE id = ?', [dep.job_id]).catch(() => null) : null;
    const res = await resourceInfo(dep.resource_id, live);
    return {
      kind: 'app',
      resourceId: res ? res.id : null,
      name: res?.name || dep.hostname,
      detail: dep.app_name,
      ip: res?.ip || job?.ip || '',
      state: dep.status === 'failed' ? 'failed' : dep.status === 'ready' ? (res ? 'ready' : 'missing') : 'pending'
    };
  }
  if (entry.job_id) {
    const job = await get('SELECT id, hostname, ip, status, resource_id FROM provisioning_jobs WHERE id = ? AND user_id = ?', [entry.job_id, entry.user_id]).catch(() => null);
    if (!job) return { kind: 'machine', state: 'missing' };
    const res = await resourceInfo(job.resource_id, live);
    return {
      kind: 'machine',
      resourceId: res ? res.id : null,
      name: res?.name || job.hostname,
      ip: res?.ip || job.ip || '',
      state: job.status === 'failed' ? 'failed' : job.status === 'success' ? (res ? 'ready' : 'missing') : 'pending'
    };
  }
  if (entry.resource_id) {
    const res = await resourceInfo(entry.resource_id, live);
    if (!res) return { kind: 'machine', state: 'missing' };
    return { kind: 'machine', resourceId: res.id, name: res.name || `VMID ${res.container_id}`, ip: res.ip || '', state: 'ready' };
  }
  return null;
}

async function present(entry, live) {
  const link = await resolveLink(entry, live);
  return {
    id: entry.id,
    ip: (link && link.ip) || entry.ip || '',
    label: entry.label || (link && link.name) || '',
    note: entry.note || '',
    subnetMask: entry.subnet_mask || '',
    gateway: entry.gateway || '',
    source: entry.source,
    link,
    createdAt: entry.created_at,
    updatedAt: entry.updated_at
  };
}

/** live: Map of resource id → IP that Proxmox reports now (from the route). */
async function list(userId, { live } = {}) {
  await ensureTable();
  const rows = await all('SELECT * FROM ipam_entries WHERE user_id = ? ORDER BY created_at DESC, id DESC', [userId]);
  return Promise.all(rows.map((row) => present(row, live)));
}

async function conflict(userId, ip, exceptId = null, live) {
  if (!ip) return null;
  const entries = await list(userId, { live });
  return entries.find((item) => item.id !== exceptId && item.ip && bare(item.ip) === bare(ip)) || null;
}

/**
 * Creates an entry. `canUseResource(id)` checks that the user may see the server.
 * body: { ip, label, note, resourceId } by hand, { jobId } or { deploymentId } automatically.
 */
async function create(userId, body = {}, { canUseResource, live } = {}) {
  await ensureTable();
  const jobId = Number(body.jobId) || null;
  const deploymentId = Number(body.deploymentId) || null;
  if (jobId || deploymentId) {
    const owner = jobId
      ? await get('SELECT id FROM provisioning_jobs WHERE id = ? AND user_id = ?', [jobId, userId])
      : await get('SELECT id FROM app_store_deployments WHERE id = ? AND user_id = ?', [deploymentId, userId]);
    if (!owner) throw httpError('Not found', 404);
    const existing = await get(`SELECT id FROM ipam_entries WHERE user_id = ? AND ${jobId ? 'job_id' : 'deployment_id'} = ?`, [userId, jobId || deploymentId]);
    if (existing) return present(await get('SELECT * FROM ipam_entries WHERE id = ?', [existing.id]), live);
    const auto = networkFields(body);
    const result = await run('INSERT INTO ipam_entries (user_id, job_id, deployment_id, label, note, subnet_mask, gateway, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [userId, jobId, deploymentId, text(body.label, 80), text(body.note, 500), auto.mask, auto.gateway, 'auto']);
    return present(await get('SELECT * FROM ipam_entries WHERE id = ?', [result.lastID]), live);
  }

  const ip = cleanIp(body.ip);
  if (ip === null) throw httpError('Please enter a valid IPv4 or IPv6 address.');
  const network = networkFields(body);
  const resourceId = Number(body.resourceId) || null;
  if (resourceId && !(canUseResource && await canUseResource(resourceId))) throw httpError('Server not found', 404);
  if (!ip && !resourceId) throw httpError('Please enter an IP address or choose a machine.');
  if (resourceId) {
    const linked = await get('SELECT id FROM ipam_entries WHERE user_id = ? AND resource_id = ?', [userId, resourceId]);
    if (linked) throw httpError('This machine is already in the list.', 409);
  }
  const effective = ip || (await resourceInfo(resourceId, live))?.ip || '';
  const taken = await conflict(userId, effective, null, live);
  if (taken) throw httpError(`${bare(effective)} is already used by ${taken.label || 'another entry'}.`, 409);
  const result = await run('INSERT INTO ipam_entries (user_id, ip, label, note, subnet_mask, gateway, resource_id, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [userId, ip, text(body.label, 80), text(body.note, 500), network.mask, network.gateway, resourceId, 'manual']);
  return present(await get('SELECT * FROM ipam_entries WHERE id = ?', [result.lastID]), live);
}

async function update(userId, id, body = {}, { live } = {}) {
  await ensureTable();
  const entry = await get('SELECT * FROM ipam_entries WHERE id = ? AND user_id = ?', [id, userId]);
  if (!entry) throw httpError('Not found', 404);
  const linked = !!(entry.resource_id || entry.job_id || entry.deployment_id);
  let ip = entry.ip;
  if (body.ip !== undefined) {
    ip = cleanIp(body.ip);
    if (ip === null) throw httpError('Please enter a valid IPv4 or IPv6 address.');
    if (!ip && !linked) throw httpError('Please enter an IP address.');
    const taken = await conflict(userId, ip, entry.id, live);
    if (taken) throw httpError(`${bare(ip)} is already used by ${taken.label || 'another entry'}.`, 409);
  }
  const network = networkFields(body, entry);
  await run('UPDATE ipam_entries SET ip = ?, subnet_mask = ?, gateway = ?, label = ?, note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
    [ip, network.mask, network.gateway, body.label !== undefined ? text(body.label, 80) : entry.label, body.note !== undefined ? text(body.note, 500) : entry.note, entry.id]);
  return present(await get('SELECT * FROM ipam_entries WHERE id = ?', [entry.id]), live);
}

async function remove(userId, id) {
  await ensureTable();
  const result = await run('DELETE FROM ipam_entries WHERE id = ? AND user_id = ?', [id, userId]);
  if (!result.changes) throw httpError('Not found', 404);
}

module.exports = { enabled, list, create, update, remove, cleanIp };
