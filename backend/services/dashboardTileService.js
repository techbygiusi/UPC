// 1.5.149: data of the new dashboard tiles (Admin › Overview, user dashboard, shared Dashboard).
// Every tile is loaded on its own with a time limit: a slow or missing source shows its own tile
// as unavailable and never holds up the others. Reads only; nothing here changes a system.
const { get, all, run } = require('../config/database');
const { decrypt } = require('./cryptoService');
const proxmox = require('./proxmoxService');
const taskWarnings = require('./taskWarnings');

const TILE_TIMEOUT_MS = 12000;
const CACHE_MS = 15000;
const HOURS = 24;
// tiles per place; "personal" tiles only exist in "Only for me" (IP addresses and racks live there)
const TILE_TYPES = {
  admin: ['attention', 'backups', 'updates', 'tasks', 'activity', 'availability', 'maintenance', 'ipusage', 'rack', 'topguests', 'network', 'forecast', 'publications', 'appupdates', 'note'],
  user: ['tasks', 'maintenance', 'publications', 'appupdates'],
  display: ['backups', 'updates', 'availability', 'maintenance', 'ipusage', 'rack', 'topguests', 'network', 'forecast', 'note']
};
const PERSONAL_ONLY = new Set(['ipusage', 'rack']);
const cache = new Map();

const withTimeout = (promise, ms = TILE_TIMEOUT_MS) => Promise.race([
  promise,
  new Promise((_, reject) => setTimeout(() => reject(new Error('The source did not answer in time.')), ms))
]);
const num = (value) => (Number.isFinite(Number(value)) ? Number(value) : 0);

async function clustersOf(clusterId = 0) {
  const rows = await all('SELECT id, name, url, api_token FROM proxmox_clusters ORDER BY name COLLATE NOCASE');
  return rows.filter((row) => !clusterId || Number(row.id) === Number(clusterId));
}

async function pveGet(cluster, path, timeout = 10000) {
  const client = proxmox.createProxmoxClient(String(cluster.url || '').replace(/\/+$/, ''), decrypt(cluster.api_token), timeout);
  const response = await client.get(`/api2/json${path}`);
  if (response.status >= 300) throw new Error(String(response.data?.message || `Proxmox answered with HTTP ${response.status}.`).trim());
  return response.data?.data;
}

// ---------- availability: hourly share of successful checks, written by the monitoring service ----------
let availabilityReady = null;
function ensureAvailability() {
  if (!availabilityReady) {
    availabilityReady = run(`CREATE TABLE IF NOT EXISTS availability_hours (
      key TEXT NOT NULL,
      label TEXT,
      kind TEXT,
      hour TEXT NOT NULL,
      checks INTEGER NOT NULL DEFAULT 0,
      ok INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (key, hour)
    )`).catch((error) => { availabilityReady = null; throw error; });
  }
  return availabilityReady;
}
const hourKey = (date) => date.toISOString().slice(0, 13);

/** One check of a node, cluster or Pangolin connection (online = reachable). DASHBOARD_AVAILABILITY=0 stops recording. */
async function recordAvailability(key, label, kind, online) {
  if (process.env.DASHBOARD_AVAILABILITY === '0') return;
  try {
    await ensureAvailability();
    await run(`INSERT INTO availability_hours (key, label, kind, hour, checks, ok) VALUES (?, ?, ?, ?, 1, ?)
      ON CONFLICT(key, hour) DO UPDATE SET checks = checks + 1, ok = ok + excluded.ok, label = excluded.label`,
    [String(key), String(label || key).slice(0, 80), String(kind || ''), hourKey(new Date()), online ? 1 : 0]);
    if (Math.random() < 0.005) await run('DELETE FROM availability_hours WHERE hour < ?', [hourKey(new Date(Date.now() - 8 * 86400000))]);
  } catch (error) {
    console.warn('[dashboard] availability not recorded:', error.message);
  }
}

async function availability(clusterId) {
  await ensureAvailability();
  const now = Date.now();
  const hours = Array.from({ length: HOURS }, (_, index) => hourKey(new Date(now - (HOURS - 1 - index) * 3600000)));
  const rows = await all('SELECT key, label, kind, hour, checks, ok FROM availability_hours WHERE hour >= ? ORDER BY kind, label', [hours[0]]);
  const rowsOf = new Map();
  rows.forEach((row) => {
    if (clusterId && !String(row.key).includes(`:${clusterId}`)) return;
    if (!rowsOf.has(row.key)) rowsOf.set(row.key, { key: row.key, label: row.label, kind: row.kind, hours: new Map() });
    rowsOf.get(row.key).hours.set(row.hour, row);
  });
  let checks = 0;
  let ok = 0;
  const order = { cluster: 0, node: 1, pangolin: 2 };
  const items = [...rowsOf.values()].sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9) || String(a.label).localeCompare(String(b.label), undefined, { numeric: true }))
    .slice(0, 12).map((item) => ({
      label: item.label,
      kind: item.kind,
      hours: hours.map((hour) => {
        const row = item.hours.get(hour);
        if (!row || !row.checks) return null;
        checks += row.checks; ok += row.ok;
        return Math.round((row.ok / row.checks) * 1000) / 1000;
      })
    }));
  return { items, percent: checks ? Math.round((ok / checks) * 1000) / 10 : null, from: hours[0] };
}

// ---------- backups: runs of the last 24 hours, next run, backup storages ----------
async function backups(clusterId) {
  const since = Date.now() / 1000 - 86400;
  const out = { ok: 0, warned: 0, failed: 0, running: 0, failures: [], warnings: [], nextRun: null, jobs: 0, storages: [], errors: [] };
  for (const cluster of await clustersOf(clusterId)) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const [tasks, jobs, config, usage] = await Promise.all([
        pveGet(cluster, '/cluster/tasks').catch(() => []),
        pveGet(cluster, '/cluster/backup').catch(() => []),
        pveGet(cluster, '/storage').catch(() => []),
        pveGet(cluster, '/cluster/resources?type=storage').catch(() => [])
      ]);
      (tasks || []).filter((task) => task.type === 'vzdump' && num(task.starttime) >= since).forEach((task) => {
        if (!task.endtime) { out.running += 1; return; }
        if (String(task.status || '') === 'OK') { out.ok += 1; return; }
        // 1.5.156: finished with warnings ("WARNINGS: 3"): the backups exist, it is no failure
        if (taskWarnings.isWarningStatus(task.status)) {
          out.warned += 1;
          out.warnings.push({ cluster, node: task.node, upid: task.upid, start: num(task.starttime), count: taskWarnings.warningCount(task.status), vmid: task.id ? String(task.id) : '', reasons: [] });
          return;
        }
        out.failed += 1;
        out.failures.push({ cluster: cluster.name, node: task.node, start: num(task.starttime), status: String(task.status || 'error').slice(0, 120), vmid: task.id ? String(task.id) : '' });
      });
      (jobs || []).filter((job) => Number(job.enabled ?? 1) === 1).forEach((job) => {
        out.jobs += 1;
        const next = num(job['next-run']);
        if (next && (!out.nextRun || next < out.nextRun)) out.nextRun = next;
      });
      const seen = new Set();
      (config || []).filter((item) => String(item.content || '').split(',').includes('backup') && !Number(item.disable || 0)).forEach((item) => {
        const shared = Number(item.shared || 0) === 1 || ['pbs', 'nfs', 'cifs', 'cephfs'].includes(item.type);
        const entries = (usage || []).filter((entry) => entry.storage === item.storage && num(entry.maxdisk) > 0);
        const list = shared ? entries.slice(0, 1) : entries;
        list.forEach((entry) => {
          const key = shared ? item.storage : `${item.storage}@${entry.node}`;
          if (seen.has(key)) return;
          seen.add(key);
          out.storages.push({ name: shared ? item.storage : `${item.storage} (${entry.node})`, type: item.type, cluster: cluster.name, used: num(entry.disk), total: num(entry.maxdisk) });
        });
      });
    } catch (error) {
      out.errors.push(`${cluster.name}: ${error.message}`);
    }
  }
  out.failures = out.failures.sort((a, b) => b.start - a.start).slice(0, 4);
  out.warnings = out.warnings.sort((a, b) => b.start - a.start).slice(0, 3);
  await Promise.all(out.warnings.map(async (item) => {
    if (/^[A-Za-z0-9._-]{1,63}$/.test(String(item.node)) && item.upid) {
      const log = await pveGet(item.cluster, `/nodes/${encodeURIComponent(item.node)}/tasks/${encodeURIComponent(item.upid)}/log?limit=2000`).catch(() => []);
      item.reasons = taskWarnings.parseWarnings(log, 2);
    }
    item.cluster = item.cluster.name;
    delete item.upid;
  }));
  out.storages = out.storages.sort((a, b) => (b.used / (b.total || 1)) - (a.used / (a.total || 1))).slice(0, 3);
  return out;
}

// ---------- attention (admin overview): servers without a recent backup ----------
// Listing the backups of every storage is slow on a PBS, so the result is kept for five minutes.
let attentionCache = { expires: 0, data: null };
async function attention() {
  if (process.env.BACKUP_CENTER === '0') return { backups: [] };
  if (attentionCache.data && attentionCache.expires > Date.now()) return attentionCache.data;
  const center = require('./backupCenterService');
  const lists = await Promise.all((await clustersOf()).map((cluster) => center.withoutRecentBackup(cluster.id).catch(() => null)));
  const data = { backups: lists.filter(Boolean).flat() };
  attentionCache = { data, expires: Date.now() + 5 * 60000 };
  return data;
}

// ---------- updates: what the last update check found (patch management) ----------
async function updates() {
  if (process.env.PATCH_MANAGEMENT === '0') return { disabled: true };
  const rows = await all('SELECT kind, cluster_id, node, vmid, name, state, updates_json, reboot_required, vuln_count, checked_at FROM patch_targets').catch(() => []);
  const names = new Map((await all('SELECT id, name FROM proxmox_clusters')).map((row) => [Number(row.id), row.name]));
  let total = 0;
  let vulnerable = 0;
  let lastCheck = null;
  const guests = { pending: 0, reboot: 0 };
  const nodes = [];
  rows.forEach((row) => {
    let count = 0;
    try { count = (JSON.parse(row.updates_json || '[]') || []).length; } catch (_) { count = 0; }
    const reboot = Number(row.reboot_required || 0) === 1;
    total += count;
    if (Number(row.vuln_count || 0) > 0) vulnerable += 1;
    if (row.checked_at && (!lastCheck || String(row.checked_at) > lastCheck)) lastCheck = String(row.checked_at);
    if (row.kind === 'node') nodes.push({ name: row.node, cluster: names.get(Number(row.cluster_id)) || '', updates: count, reboot, state: row.state || 'unknown' });
    else {
      if (count) guests.pending += 1;
      if (reboot) guests.reboot += 1;
    }
  });
  nodes.sort((a, b) => Number(b.reboot) - Number(a.reboot) || b.updates - a.updates || a.name.localeCompare(b.name, undefined, { numeric: true }));
  return { total, vulnerable, nodes: nodes.slice(0, 6), nodeCount: nodes.length, guests, lastCheck };
}

// ---------- tasks of the account ----------
async function tasks(userId) {
  const list = await require('./taskService').listTasks(userId);
  const ids = [...new Set(list.map((task) => Number(task.resourceId)).filter(Number.isInteger))];
  const names = new Map(ids.length ? (await all(`SELECT id, name FROM resources WHERE id IN (${ids.map(() => '?').join(',')})`, ids)).map((row) => [Number(row.id), row.name]) : []);
  const items = list.filter((task) => task.enabled)
    .sort((a, b) => String(a.nextRunAt || '9999').localeCompare(String(b.nextRunAt || '9999')))
    .slice(0, 6)
    .map((task) => ({ id: task.id, name: task.name, action: task.action, target: names.get(Number(task.resourceId)) || '', nextRunAt: task.nextRunAt, lastRunAt: task.lastRunAt, lastStatus: task.lastStatus, running: task.running }));
  return { items, total: list.length };
}

// ---------- last audit entries ----------
async function activity() {
  const rows = await all(`SELECT a.id, a.action, a.target, a.details, a.created_at, COALESCE(NULLIF(u.name, ''), a.user_email, '') AS who
    FROM audit_log a LEFT JOIN users u ON u.id = a.user_id WHERE a.action NOT LIKE 'auth.%' ORDER BY a.id DESC LIMIT 8`); // sign-ins would push every change out
  return { items: rows.map((row) => ({ id: row.id, action: row.action, target: String(row.target || '').slice(0, 80), details: String(row.details || '').slice(0, 120), who: String(row.who || '').split('@')[0], at: row.created_at })) };
}

// ---------- maintenance windows (active and next) ----------
async function maintenance() {
  const rows = await all('SELECT id, title, message, severity, starts_at, ends_at FROM maintenance_windows ORDER BY datetime(starts_at) ASC LIMIT 200');
  const now = Date.now();
  const time = (value) => new Date(value).getTime();
  const active = rows.filter((row) => time(row.starts_at) <= now && time(row.ends_at) >= now);
  const next = rows.filter((row) => time(row.starts_at) > now);
  const present = (row) => (row ? { id: row.id, title: row.title, message: String(row.message || '').slice(0, 200), severity: row.severity, startsAt: row.starts_at, endsAt: row.ends_at } : null);
  return { active: present(active[0]), next: present(next[0]), upcoming: next.length };
}

// ---------- IP addresses per network ("Only for me") ----------
async function ipusage(userId) {
  const ipam = require('./ipamService');
  if (!ipam.enabled()) return { disabled: true };
  const entries = await ipam.list(userId, { net: new Map() });
  const networks = new Map();
  entries.forEach((entry) => {
    const network = entry.network;
    if (!entry.ip || !network || network.family !== 4 || !network.cidr) return;
    if (!networks.has(network.cidr)) {
      const prefix = Number(network.prefix);
      const size = prefix >= 31 ? 2 ** (32 - prefix) : Math.max(2 ** (32 - prefix) - 2, 1);
      networks.set(network.cidr, { cidr: network.cidr, vlan: network.vlan || '', size, used: 0 });
    }
    networks.get(network.cidr).used += 1;
  });
  const list = [...networks.values()].map((item) => ({ ...item, free: Math.max(item.size - item.used, 0) }))
    .sort((a, b) => (b.used / b.size) - (a.used / a.size)).slice(0, 4);
  return { networks: list, total: entries.length };
}

// ---------- the first rack with a status light per component ("Only for me") ----------
async function rack(userId) {
  const racks = require('./rackService');
  if (!racks.enabled()) return { disabled: true };
  const list = await racks.list(userId);
  const first = list[0];
  if (!first) return { rack: null, count: 0 };
  const sizes = new Map(racks.COMPONENTS.map((item) => [item.kind, item.size]));
  const items = first.items.filter((item) => item.side === 'front' || item.fullDepth);
  const devices = items.flatMap((item) => (item.devices || []).filter(Boolean));
  const clusterIds = new Set();
  devices.forEach((device) => {
    if (device.type === 'node' || device.type === 'cluster') clusterIds.add(Number(String(device.ref).split(':')[0]));
  });
  const resourceIds = devices.filter((device) => device.type === 'resource').map((device) => Number(device.ref)).filter(Number.isInteger);
  const resourceRows = resourceIds.length ? await all(`SELECT id, cluster_id, container_id FROM resources WHERE id IN (${resourceIds.map(() => '?').join(',')})`, resourceIds) : [];
  resourceRows.forEach((row) => clusterIds.add(Number(row.cluster_id)));
  const nodeState = new Map();
  const guestState = new Map();
  const clusterState = new Map();
  for (const cluster of (await clustersOf()).filter((row) => clusterIds.has(Number(row.id)))) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const resources = await withTimeout(pveGet(cluster, '/cluster/resources'), 8000);
      clusterState.set(Number(cluster.id), true);
      (resources || []).forEach((entry) => {
        if (entry.type === 'node') nodeState.set(`${cluster.id}:${entry.node}`, entry.status === 'online');
        if (entry.type === 'qemu' || entry.type === 'lxc') guestState.set(`${cluster.id}:${entry.vmid}`, entry.status === 'running');
      });
    } catch (_) {
      clusterState.set(Number(cluster.id), false);
    }
  }
  const resourceKey = new Map(resourceRows.map((row) => [String(row.id), `${row.cluster_id}:${row.container_id}`]));
  const stateOf = (device) => {
    if (device.type === 'node') return nodeState.has(device.ref) ? nodeState.get(device.ref) : null;
    if (device.type === 'cluster') return clusterState.has(Number(device.ref)) ? clusterState.get(Number(device.ref)) : null;
    if (device.type === 'resource') { const key = resourceKey.get(String(device.ref)); return key && guestState.has(key) ? guestState.get(key) : null; }
    return null;
  };
  const rows = items.sort((a, b) => b.position - a.position).map((item) => {
    const states = (item.devices || []).filter(Boolean).map(stateOf).filter((value) => value !== null);
    const status = !states.length ? 'none' : states.every(Boolean) ? 'ok' : states.some(Boolean) ? 'warning' : 'down';
    const names = (item.devices || []).filter(Boolean).map((device) => device.name).filter(Boolean);
    return { position: item.position, size: sizes.get(item.kind) || 1, kind: item.kind, label: item.label || names.join(', ') || '', status, filler: /^blank-/.test(item.kind) };
  });
  const used = new Set();
  rows.forEach((row) => { for (let u = row.position; u < row.position + row.size; u += 1) used.add(u); });
  return { rack: { id: first.id, name: first.name, location: first.location, heightU: first.heightU, used: used.size }, items: rows, count: list.length };
}

// ---------- guests with the highest load ----------
async function topguests(clusterId) {
  const guests = [];
  for (const cluster of await clustersOf(clusterId)) {
    // eslint-disable-next-line no-await-in-loop
    const list = await pveGet(cluster, '/cluster/resources?type=vm').catch(() => []);
    (list || []).filter((entry) => entry.status === 'running' && !Number(entry.template)).forEach((entry) => {
      guests.push({ name: entry.name || `${entry.type} ${entry.vmid}`, vmid: num(entry.vmid), type: entry.type, node: entry.node, cluster: cluster.name, cpu: Math.round(num(entry.cpu) * 1000) / 10, mem: num(entry.maxmem) ? Math.round((num(entry.mem) / num(entry.maxmem)) * 1000) / 10 : 0 });
    });
  }
  return { items: guests.sort((a, b) => b.cpu - a.cpu || b.mem - a.mem).slice(0, 5), running: guests.length };
}

// ---------- network traffic of all nodes (Proxmox measurements, last 24 hours) ----------
async function network(clusterId) {
  const sums = new Map();
  for (const cluster of await clustersOf(clusterId)) {
    // eslint-disable-next-line no-await-in-loop
    const nodes = await pveGet(cluster, '/nodes').catch(() => []);
    // eslint-disable-next-line no-await-in-loop
    await Promise.all((nodes || []).filter((node) => node.status === 'online').slice(0, 16).map(async (node) => {
      const points = await pveGet(cluster, `/nodes/${encodeURIComponent(node.node)}/rrddata?timeframe=day&cf=AVERAGE`).catch(() => []);
      (points || []).forEach((point) => {
        const time = num(point.time);
        if (!time || point.netin === undefined) return;
        const slot = Math.round(time / 600) * 600; // nodes sample a few seconds apart
        const entry = sums.get(slot) || { time: slot, in: 0, out: 0 };
        entry.in += num(point.netin); entry.out += num(point.netout);
        sums.set(slot, entry);
      });
    }));
  }
  const points = [...sums.values()].sort((a, b) => a.time - b.time).slice(-96);
  return { points, unit: 'bytes/s' };
}

// ---------- when a storage gets full (linear trend of the last month) ----------
async function forecast(clusterId) {
  const items = [];
  for (const cluster of await clustersOf(clusterId)) {
    // eslint-disable-next-line no-await-in-loop
    const list = await pveGet(cluster, '/cluster/resources?type=storage').catch(() => []);
    const seen = new Set();
    const picks = (list || []).filter((entry) => entry.status === 'available' && num(entry.maxdisk) > 0).filter((entry) => {
      const key = Number(entry.shared || 0) === 1 ? entry.storage : `${entry.storage}@${entry.node}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 8);
    // eslint-disable-next-line no-await-in-loop
    await Promise.all(picks.map(async (entry) => {
      const points = await pveGet(cluster, `/nodes/${encodeURIComponent(entry.node)}/storage/${encodeURIComponent(entry.storage)}/rrddata?timeframe=month&cf=AVERAGE`).catch(() => []);
      const data = (points || []).filter((point) => point.used !== undefined && point.time).map((point) => [num(point.time), num(point.used)]);
      let perDay = null;
      if (data.length >= 6) {
        const n = data.length;
        const mx = data.reduce((sum, [x]) => sum + x, 0) / n;
        const my = data.reduce((sum, [, y]) => sum + y, 0) / n;
        const sxx = data.reduce((sum, [x]) => sum + (x - mx) ** 2, 0);
        const sxy = data.reduce((sum, [x, y]) => sum + (x - mx) * (y - my), 0);
        perDay = sxx ? (sxy / sxx) * 86400 : 0;
      }
      const used = num(entry.disk);
      const total = num(entry.maxdisk);
      const daysLeft = perDay && perDay > 0 ? Math.max(Math.round((total - used) / perDay), 0) : null;
      items.push({ name: Number(entry.shared || 0) === 1 ? entry.storage : `${entry.storage} (${entry.node})`, cluster: cluster.name, used, total, perDay, daysLeft, history: data.length });
    }));
  }
  items.sort((a, b) => (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity) || (b.used / b.total) - (a.used / a.total));
  return { items: items.slice(0, 4) };
}

// ---------- public addresses (Pangolin publications) ----------
async function publications(resourceIds) {
  const filter = Array.isArray(resourceIds) ? (resourceIds.length ? `WHERE p.resource_id IN (${resourceIds.map(() => '?').join(',')})` : 'WHERE 0') : '';
  const rows = await all(`SELECT p.id, p.protocol, p.public_url, p.subdomain, p.public_port, p.status, p.last_error, r.name AS resource_name
    FROM resource_publications p JOIN resources r ON r.id = p.resource_id ${filter} ORDER BY (p.status = 'active') ASC, r.name COLLATE NOCASE LIMIT 30`, Array.isArray(resourceIds) ? resourceIds : []);
  return {
    items: rows.slice(0, 8).map((row) => ({ id: row.id, protocol: row.protocol, url: row.public_url || '', address: row.public_url ? String(row.public_url).replace(/^https?:\/\//, '').replace(/\/$/, '') : `${row.protocol.toUpperCase()} ${row.public_port || ''}`.trim(), status: row.status, error: String(row.last_error || '').slice(0, 120), resource: row.resource_name || '' })),
    total: rows.length
  };
}

// ---------- installed apps with a newer version ----------
async function appupdates(resourceIds) {
  const filter = Array.isArray(resourceIds) ? (resourceIds.length ? `AND resource_id IN (${resourceIds.map(() => '?').join(',')})` : 'AND 0') : '';
  const rows = await all(`SELECT id, app_name, hostname, update_status, update_info_json, last_check_at FROM app_store_deployments WHERE status = 'ready' AND resource_id IS NOT NULL ${filter} ORDER BY app_name COLLATE NOCASE`, Array.isArray(resourceIds) ? resourceIds : []).catch(() => []);
  const items = rows.map((row) => {
    let info = null;
    try { info = JSON.parse(row.update_info_json || 'null'); } catch (_) { info = null; }
    return { id: row.id, name: row.app_name, hostname: row.hostname, available: !!info?.available, images: (info?.images || []).length, recipe: !!info?.recipe && !info.recipe.blocked, updating: row.update_status === 'updating', checkedAt: row.last_check_at };
  });
  const pending = items.filter((item) => item.available || item.updating);
  return { items: [...pending, ...items.filter((item) => !item.available && !item.updating)].slice(0, 5), pending: pending.length, total: items.length };
}

// ---------- own note per account and view ----------
const noteKey = (userId, scope) => `dashboard_note:${Number(userId)}:${scope === 'user' ? 'user' : 'admin'}`;
async function readNote(userId, scope) {
  const row = await get('SELECT value FROM settings WHERE key = ?', [noteKey(userId, scope)]).catch(() => null);
  return String(row?.value || '');
}
async function saveNote(userId, scope, text) {
  const value = String(text ?? '').replace(/\r\n/g, '\n').slice(0, 1000);
  await run('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)', [noteKey(userId, scope), value]);
  return value;
}

/**
 * requests: [{ type, clusterId }]; context: { scope, userId, personal, resourceIds (user scope), noteText (display) }.
 * Answer: { "<type>:<clusterId|0>": data | { error } }.
 */
async function tileData(requests, context = {}) {
  const scope = TILE_TYPES[context.scope] ? context.scope : 'user';
  const allowed = new Set(TILE_TYPES[scope].filter((type) => context.personal || !PERSONAL_ONLY.has(type)));
  const wanted = [];
  const seen = new Set();
  (requests || []).forEach((request) => {
    const type = String(request?.type || '');
    const clusterId = Number.isInteger(Number(request?.clusterId)) ? Number(request.clusterId) : 0;
    const key = `${type}:${clusterId}`;
    if (!allowed.has(type) || seen.has(key) || type === 'note') return;
    seen.add(key);
    wanted.push({ type, clusterId, key });
  });
  const cacheKey = `${scope}:${context.userId || 0}`;
  const stored = cache.get(cacheKey) || {};
  const now = Date.now();
  const result = {};
  await Promise.all(wanted.map(async ({ type, clusterId, key }) => {
    if (stored[key] && stored[key].expires > now) { result[key] = stored[key].data; return; }
    const loaders = {
      attention: () => attention(),
      backups: () => backups(clusterId),
      updates: () => updates(),
      tasks: () => tasks(context.userId),
      activity: () => activity(),
      availability: () => availability(clusterId),
      maintenance: () => maintenance(),
      ipusage: () => ipusage(context.userId),
      rack: () => rack(context.userId),
      topguests: () => topguests(clusterId),
      network: () => network(clusterId),
      forecast: () => forecast(clusterId),
      publications: () => publications(scope === 'user' ? (context.resourceIds || []) : null),
      appupdates: () => appupdates(scope === 'user' ? (context.resourceIds || []) : null)
    };
    try {
      const data = await withTimeout(loaders[type]());
      result[key] = data;
      stored[key] = { data, expires: now + CACHE_MS };
    } catch (error) {
      result[key] = { error: String(error.message || 'Not available').slice(0, 200) };
    }
  }));
  cache.set(cacheKey, stored);
  if ((requests || []).some((request) => request?.type === 'note') && allowed.has('note')) {
    result['note:0'] = { text: scope === 'display' ? String(context.noteText || '') : await readNote(context.userId, scope) };
  }
  return result;
}

module.exports = { TILE_TYPES, PERSONAL_ONLY, tileData, recordAvailability, readNote, saveNote };
