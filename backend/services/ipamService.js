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
      // 1.5.124: last IP Proxmox reported, so a stopped machine keeps its IP in the list
      await run('ALTER TABLE ipam_entries ADD COLUMN last_ip TEXT').catch(() => {});
      // 1.5.122: machines the user removed from the list are not added automatically again
      await run(`CREATE TABLE IF NOT EXISTS ipam_dismissed (
        user_id INTEGER NOT NULL,
        resource_id INTEGER NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, resource_id)
      )`);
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
// 1.5.156: null = row not found, undefined = the lookup failed (then nothing is removed)
const look = (sql, params) => get(sql, params).then((row) => row || null, () => undefined);

async function resourceInfo(resourceId, live = new Map()) {
  if (!resourceId) return null;
  const row = await look(`SELECT r.id, r.name, r.container_id, COALESCE(NULLIF(r.manual_ip, ''), pm.ip) AS ip
    FROM resources r
    LEFT JOIN provisioned_machines pm ON pm.cluster_id = r.cluster_id AND CAST(pm.vmid AS TEXT) = CAST(r.container_id AS TEXT)
    WHERE r.id = ?`, [resourceId]);
  // the IP Proxmox reports right now wins over stored ones
  if (row && live.get(String(row.id))) row.ip = live.get(String(row.id));
  return row;
}

/** Name, IP and state of the machine an entry is linked to. */
async function resolveLink(entry, live = new Map()) {
  if (entry.deployment_id) {
    const dep = await look('SELECT id, hostname, app_name, status, resource_id, job_id FROM app_store_deployments WHERE id = ? AND user_id = ?', [entry.deployment_id, entry.user_id]);
    if (dep === undefined) return { kind: 'app', state: 'pending' };
    if (!dep) return { kind: 'app', state: 'missing', gone: true };
    const job = dep.job_id ? await get('SELECT ip FROM provisioning_jobs WHERE id = ?', [dep.job_id]).catch(() => null) : null;
    const res = await resourceInfo(dep.resource_id, live);
    return {
      kind: 'app',
      resourceId: res ? res.id : null,
      name: res?.name || dep.hostname,
      detail: dep.app_name,
      ip: res?.ip || job?.ip || '',
      // 1.5.156: a cancelled or removed installation is no longer "being created"
      state: ['failed', 'cancelled', 'removed'].includes(dep.status) ? 'failed' : dep.status === 'ready' ? (res ? 'ready' : 'missing') : 'pending',
      // a failed installation can be retried while its container exists, so only one without container is gone
      gone: ['cancelled', 'removed'].includes(dep.status) || (res === null && ['failed', 'ready'].includes(dep.status))
    };
  }
  if (entry.job_id) {
    const job = await look('SELECT id, hostname, ip, status, resource_id FROM provisioning_jobs WHERE id = ? AND user_id = ?', [entry.job_id, entry.user_id]);
    if (job === undefined) return { kind: 'machine', state: 'pending' };
    if (!job) return { kind: 'machine', state: 'missing', gone: true };
    const res = await resourceInfo(job.resource_id, live);
    return {
      kind: 'machine',
      resourceId: res ? res.id : null,
      name: res?.name || job.hostname,
      ip: res?.ip || job.ip || '',
      state: job.status === 'failed' ? 'failed' : job.status === 'success' ? (res ? 'ready' : 'missing') : 'pending',
      gone: job.status === 'failed' || (job.status === 'success' && res === null)
    };
  }
  if (entry.resource_id) {
    const res = await resourceInfo(entry.resource_id, live);
    if (res === undefined) return { kind: 'machine', state: 'ready' };
    if (!res) return { kind: 'machine', state: 'missing', gone: true };
    return { kind: 'machine', resourceId: res.id, name: res.name || `VMID ${res.container_id}`, ip: res.ip || '', state: 'ready' };
  }
  return null;
}

/**
 * 1.5.140: network of an entry for the grouped IP addresses page. Order: subnet mask and gateway typed by the
 * user, then what Proxmox reports for the linked server (config, guest agent or network of the node), then a
 * network of another entry that holds the address, else /24 as an assumption. IP_NETWORKS=0 switches it off.
 */
const networksEnabled = () => String(process.env.IP_NETWORKS ?? '1').trim() !== '0';
const ipv4Number = (ip) => ip.split('.').reduce((sum, part) => (sum * 256) + Number(part), 0);
const numberIpv4 = (value) => [24, 16, 8, 0].map((shift) => (value >>> shift) & 255).join('.');
const prefixMask = (prefix) => (prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0);
function maskPrefix(mask) {
  const raw = String(mask || '').replace(/^\//, '');
  if (/^\d{1,2}$/.test(raw)) return Number(raw) <= 32 ? Number(raw) : null;
  if (!net.isIPv4(raw)) return null;
  const bits = raw.split('.').map((part) => Number(part).toString(2).padStart(8, '0')).join('');
  return /^1*0*$/.test(bits) ? (bits.indexOf('0') === -1 ? 32 : bits.indexOf('0')) : null;
}
function networkOf(ip, prefix) {
  const address = numberIpv4((ipv4Number(ip) & prefixMask(prefix)) >>> 0);
  return { cidr: `${address}/${prefix}`, address, prefix, mask: numberIpv4(prefixMask(prefix)) };
}
function inNetwork(ip, network) {
  return ((ipv4Number(ip) & prefixMask(network.prefix)) >>> 0) === ipv4Number(network.address);
}
function detectNetworks(items, netMap = new Map()) {
  if (!networksEnabled()) return items.map((item) => ({ ...item, network: null }));
  const first = items.map((item) => {
    const ip = bare(item.ip);
    if (!ip) return { ...item, network: null };
    if (!net.isIPv4(ip)) return { ...item, network: { family: 6, cidr: '', assumed: true, source: 'assumed', gateway: item.gateway || '' } };
    const found = item.link?.resourceId ? netMap.get(String(item.link.resourceId)) : null;
    const typed = item.subnetMask ? maskPrefix(item.subnetMask) : (String(item.ip).includes('/') ? Number(String(item.ip).split('/')[1]) : null);
    const detectedPrefix = found && found.prefix !== '' && found.prefix !== undefined && Number(found.prefix) <= 32 ? Number(found.prefix) : null;
    const prefix = typed !== null && typed !== undefined ? typed : detectedPrefix;
    const base = prefix === null ? networkOf(ip, 24) : networkOf(ip, prefix);
    return {
      ...item,
      detected: found ? { mask: detectedPrefix !== null ? numberIpv4(prefixMask(detectedPrefix)) : '', gateway: found.gateway || '', source: found.source || '' } : null,
      network: {
        family: 4,
        ...base,
        gateway: item.gateway || found?.gateway || '',
        bridge: found?.bridge || '',
        vlan: found?.vlan || '',
        source: typed !== null && typed !== undefined ? 'manual' : prefix !== null ? (found.source || 'config') : 'assumed',
        assumed: prefix === null
      }
    };
  });
  // an address without its own subnet joins a known network that holds it (the narrowest one)
  const known = first.filter((item) => item.network && item.network.family === 4 && !item.network.assumed).map((item) => item.network)
    .sort((a, b) => b.prefix - a.prefix);
  return first.map((item) => {
    if (!item.network || item.network.family !== 4 || !item.network.assumed) return item;
    const ip = bare(item.ip);
    const match = known.find((network) => inNetwork(ip, network));
    if (!match) return item;
    const gateway = item.gateway || match.gateway || (known.find((network) => network.cidr === match.cidr && network.gateway) || {}).gateway || '';
    return { ...item, network: { ...match, gateway, source: 'match', assumed: false } };
  });
}

async function present(entry, live) {
  const link = await resolveLink(entry, live);
  // 1.5.124: the last known IP only counts while the machine exists
  const known = (link && link.ip) || entry.ip || '';
  const lastIp = !known && link && link.state === 'ready' ? (entry.last_ip || '') : '';
  return {
    id: entry.id,
    ip: known || lastIp,
    remembered: !!lastIp,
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

/** live: Map of resource id → IP that Proxmox reports now (from the route); net: Map of resource id → network. */
async function list(userId, { live, net: netMap } = {}) {
  await ensureTable();
  const all0 = await all('SELECT * FROM ipam_entries WHERE user_id = ? ORDER BY created_at DESC, id DESC', [userId]);
  const presented = await Promise.all(all0.map((row) => present(row, live)));
  const keep = await dropOrphans(all0, presented);
  const rows = all0.filter((row, index) => keep[index]);
  const entries = presented.filter((item, index) => keep[index]);
  for (let i = 0; i < rows.length; i += 1) {
    const current = entries[i].link?.ip;
    if (current && current !== rows[i].last_ip) {
      // eslint-disable-next-line no-await-in-loop
      await run('UPDATE ipam_entries SET last_ip = ? WHERE id = ?', [current, rows[i].id]).catch(() => {});
    }
  }
  // a remembered IP that another entry uses by now is out of date
  const used = new Set(entries.filter((item) => item.ip && !item.remembered).map((item) => bare(item.ip)));
  const current = entries.map((item) => (item.remembered && used.has(bare(item.ip)) ? { ...item, ip: '', remembered: false } : item));
  return netMap ? detectNetworks(current, netMap) : current;
}

/**
 * 1.5.156: an entry whose machine never came or is gone again (creation failed or cancelled, App Store
 * installation cancelled or removed, server deleted) leaves the list by itself, so its IP is free again.
 * Automatic entries are deleted. A hand written entry that was linked to such a machine keeps the IP the user
 * typed and only loses the link; without an own IP it is deleted too. Nothing is removed while a lookup fails.
 * IPAM_AUTO_REMOVE=0 switches it off (the entries stay with "Failed" or "Machine removed" as before).
 * Returns one boolean per row: true = keep.
 */
const autoRemoveEnabled = () => String(process.env.IPAM_AUTO_REMOVE ?? '1').trim() !== '0';
async function dropOrphans(rows, entries) {
  if (!autoRemoveEnabled()) return rows.map(() => true);
  const keep = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const link = entries[i].link;
    if (!link || !link.gone) { keep.push(true); continue; }
    try {
      if (row.source === 'auto' || !String(row.ip || '').trim()) {
        // eslint-disable-next-line no-await-in-loop
        await run('DELETE FROM ipam_entries WHERE id = ? AND user_id = ?', [row.id, row.user_id]);
        keep.push(false);
      } else {
        // eslint-disable-next-line no-await-in-loop
        await run('UPDATE ipam_entries SET resource_id = NULL, job_id = NULL, deployment_id = NULL, last_ip = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?', [row.id, row.user_id]);
        entries[i] = { ...entries[i], link: null, label: row.label || entries[i].label, remembered: false, ip: row.ip };
        keep.push(true);
      }
    } catch (error) {
      console.warn('[ipam] removing an orphaned entry:', error.message);
      keep.push(true);
    }
  }
  return keep;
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
  // 1.5.124: a machine whose IP could not be detected has a hidden entry; the IP the user enters goes there
  const linked = resourceId ? (await list(userId, { live })).find((item) => item.link?.resourceId === resourceId) : null;
  if (linked && linked.ip) throw httpError('This machine is already in the list.', 409);
  const effective = ip || (await resourceInfo(resourceId, live))?.ip || '';
  if (!effective) throw httpError('The IP of this machine could not be detected. Please enter it.');
  const taken = await conflict(userId, effective, null, live);
  if (taken) throw httpError(`${bare(effective)} is already used by ${taken.label || 'another entry'}.`, 409);
  if (linked) {
    await run('UPDATE ipam_entries SET ip = ?, label = ?, note = ?, subnet_mask = ?, gateway = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?',
      [ip, text(body.label, 80) || (linked.label === linked.link.name ? '' : linked.label), text(body.note, 500) || linked.note, network.mask || linked.subnetMask, network.gateway || linked.gateway, linked.id, userId]);
    return present(await get('SELECT * FROM ipam_entries WHERE id = ?', [linked.id]), live);
  }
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
  const entry = await get('SELECT * FROM ipam_entries WHERE id = ? AND user_id = ?', [id, userId]);
  if (!entry) throw httpError('Not found', 404);
  // 1.5.122: remember the machine, so the automatic adding does not bring it back
  const linked = entry.resource_id
    || (entry.job_id ? (await get('SELECT resource_id FROM provisioning_jobs WHERE id = ?', [entry.job_id]).catch(() => null))?.resource_id : null)
    || (entry.deployment_id ? (await get('SELECT resource_id FROM app_store_deployments WHERE id = ?', [entry.deployment_id]).catch(() => null))?.resource_id : null);
  if (linked) await run('INSERT OR IGNORE INTO ipam_dismissed (user_id, resource_id) VALUES (?, ?)', [userId, Number(linked)]).catch(() => {});
  await run('DELETE FROM ipam_entries WHERE id = ? AND user_id = ?', [id, userId]);
}

/**
 * 1.5.122: every machine of the user that is not in the list yet is added (linked, source "auto"), also
 * machines found in the cluster that UPC did not create. A hand written entry with the same IP gets linked to
 * the machine instead, so no IP shows twice. Machines the user removed stay out. IPAM_AUTO_ADD=0 switches it off.
 * resources: [{ id }] the user can open; live: Map of resource id -> IP from Proxmox.
 */
const autoAddEnabled = () => String(process.env.IPAM_AUTO_ADD ?? '1').trim() !== '0';
async function syncResources(userId, resources = [], live = new Map()) {
  if (!autoAddEnabled() || !resources.length) return 0;
  await ensureTable();
  const linkedRows = await all(`SELECT resource_id AS id FROM ipam_entries WHERE user_id = ? AND resource_id IS NOT NULL
    UNION SELECT pj.resource_id FROM ipam_entries e JOIN provisioning_jobs pj ON pj.id = e.job_id WHERE e.user_id = ? AND pj.resource_id IS NOT NULL
    UNION SELECT d.resource_id FROM ipam_entries e JOIN app_store_deployments d ON d.id = e.deployment_id WHERE e.user_id = ? AND d.resource_id IS NOT NULL
    UNION SELECT resource_id FROM ipam_dismissed WHERE user_id = ?`, [userId, userId, userId, userId]).catch(() => []);
  const skip = new Set(linkedRows.map((row) => Number(row.id)));
  const manual = await all("SELECT id, ip FROM ipam_entries WHERE user_id = ? AND resource_id IS NULL AND job_id IS NULL AND deployment_id IS NULL AND COALESCE(ip, '') <> ''", [userId]);
  let added = 0;
  for (const resource of resources) {
    const resourceId = Number(resource.id);
    if (!resourceId || skip.has(resourceId)) continue;
    skip.add(resourceId);
    const ip = bare(live.get(String(resourceId)) || '');
    const same = ip ? manual.find((item) => bare(item.ip) === ip) : null;
    if (same) {
      // eslint-disable-next-line no-await-in-loop
      await run('UPDATE ipam_entries SET resource_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [resourceId, same.id]);
      manual.splice(manual.indexOf(same), 1);
    } else {
      // eslint-disable-next-line no-await-in-loop
      await run('INSERT INTO ipam_entries (user_id, resource_id, source) VALUES (?, ?, ?)', [userId, resourceId, 'auto']);
    }
    added += 1;
  }
  return added;
}

module.exports = { enabled, networksEnabled, detectNetworks, list, create, update, remove, cleanIp, syncResources, autoAddEnabled, autoRemoveEnabled };
