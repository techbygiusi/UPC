// 1.5.97: cluster health for the overview of "Only for me": quorum, guests and Ceph.
// The node values (CPU, RAM, disks, temperature) come from the existing cluster stats; this
// service adds what they do not have. Every Proxmox call is read-only and cached for 15 s.
const { createProxmoxClient } = require('./proxmoxService');

const CACHE_MS = 15 * 1000;
const cache = new Map();

const num = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};
const percent = (used, total) => (total > 0 ? Math.min(Math.max((used / total) * 100, 0), 100) : 0);

async function read(client, path) {
  const response = await client.get(path).catch(() => null);
  if (!response || response.status < 200 || response.status >= 300) return { ok: false, status: response?.status || 0, data: null };
  return { ok: true, status: response.status, data: response.data?.data };
}

function parseQuorum(entries) {
  if (!Array.isArray(entries)) return { quorate: null, clusterName: '', nodes: [] };
  const cluster = entries.find((item) => item.type === 'cluster');
  const nodes = entries.filter((item) => item.type === 'node').map((item) => ({ node: String(item.name || ''), online: Number(item.online || 0) === 1 }));
  // A single node without a cluster has no "cluster" entry: there is no quorum to lose.
  return { quorate: cluster ? Number(cluster.quorate || 0) === 1 : null, clusterName: cluster ? String(cluster.name || '') : '', nodes };
}

function parseGuests(resources) {
  const list = Array.isArray(resources) ? resources.filter((item) => (item.type === 'qemu' || item.type === 'lxc') && Number(item.template || 0) !== 1) : [];
  const running = list.filter((item) => item.status === 'running');
  return {
    total: list.length,
    running: running.length,
    stopped: list.length - running.length,
    vms: list.filter((item) => item.type === 'qemu').length,
    containers: list.filter((item) => item.type === 'lxc').length,
    vmsRunning: running.filter((item) => item.type === 'qemu').length,
    containersRunning: running.filter((item) => item.type === 'lxc').length
  };
}

function parseCeph(status) {
  if (!status || typeof status !== 'object') return null;
  const health = status.health || {};
  const checks = Object.entries(health.checks || {}).map(([code, check]) => ({
    code,
    severity: String(check?.severity || '').replace(/^HEALTH_/, '').toLowerCase() || 'warn',
    message: String(check?.summary?.message || check?.summary || code).slice(0, 240)
  }));
  const osdmapRaw = status.osdmap || {};
  const osdmap = osdmapRaw.osdmap || osdmapRaw;
  const pgmap = status.pgmap || {};
  const states = (pgmap.pgs_by_state || []).map((item) => ({ name: String(item.state_name || ''), count: num(item.count) }));
  const activeClean = states.filter((item) => /^active\+clean(\+|$)/.test(item.name)).reduce((sum, item) => sum + item.count, 0);
  const monmap = status.monmap || {};
  const mons = Array.isArray(monmap.mons) ? monmap.mons.length : num(monmap.num_mons);
  const quorum = Array.isArray(status.quorum_names) ? status.quorum_names.length : (Array.isArray(status.quorum) ? status.quorum.length : 0);
  const used = num(pgmap.bytes_used || pgmap.raw_bytes_used);
  const total = num(pgmap.bytes_total || pgmap.raw_bytes);
  return {
    health: String(health.status || health.overall_status || 'HEALTH_UNKNOWN'),
    checks,
    osds: { total: num(osdmap.num_osds), up: num(osdmap.num_up_osds), in: num(osdmap.num_in_osds) },
    pgs: { total: num(pgmap.num_pgs), activeClean, states: states.sort((a, b) => b.count - a.count).slice(0, 6) },
    mons: { total: mons, quorum },
    usage: { used, total, percent: percent(used, total) },
    io: { read: num(pgmap.read_bytes_sec), write: num(pgmap.write_bytes_sec), readOps: num(pgmap.read_op_per_sec), writeOps: num(pgmap.write_op_per_sec) }
  };
}

// 1.5.100: a single failed Ceph read (timeout, busy node) does not hide the Ceph part: the last
// good status is kept for 10 minutes. Without Ceph the call never succeeds, so nothing is kept.
const lastCeph = new Map();
const CEPH_KEEP_MS = 10 * 60 * 1000;

async function loadExtras(url, token) {
  const client = createProxmoxClient(url, token, 15000);
  const [clusterStatus, resources, ceph] = await Promise.all([
    read(client, '/api2/json/cluster/status'),
    read(client, '/api2/json/cluster/resources?type=vm'),
    read(client, '/api2/json/cluster/ceph/status')
  ]);
  return {
    ...parseQuorum(clusterStatus.data),
    guests: parseGuests(resources.data),
    // Without Ceph Proxmox answers this call with an error; then there is simply no Ceph part.
    ceph: cephFor(String(url), ceph)
  };
}

function cephFor(key, ceph) {
  if (ceph.ok) {
    const parsed = parseCeph(ceph.data);
    lastCeph.set(key, { at: Date.now(), value: parsed });
    return parsed;
  }
  const kept = lastCeph.get(key);
  return kept && Date.now() - kept.at < CEPH_KEEP_MS ? kept.value : null;
}

function clusterExtras(url, token) {
  const key = String(url);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.promise;
  const promise = loadExtras(url, token);
  cache.set(key, { at: Date.now(), promise });
  promise.catch(() => cache.delete(key));
  return promise;
}

/** Cluster wide storage list from the node storages of the cluster stats (shared storages once). */
function storageList(nodes = []) {
  const unique = new Map();
  nodes.forEach((node) => (node.storages || []).forEach((item) => {
    if (!item?.storage || !(num(item.total) > 0)) return;
    const shared = item.shared === true || ['rbd', 'cephfs', 'nfs', 'cifs', 'pbs', 'iscsi', 'glusterfs'].includes(String(item.type || '').toLowerCase());
    const key = shared ? `shared:${item.storage}` : `${node.node}:${item.storage}`;
    if (unique.has(key)) return;
    unique.set(key, { storage: item.storage, node: shared ? '' : node.node, type: item.type || '', shared, used: num(item.used), total: num(item.total), percent: percent(num(item.used), num(item.total)) });
  }));
  return [...unique.values()].sort((a, b) => b.percent - a.percent);
}

module.exports = { clusterExtras, storageList, parseCeph, parseQuorum };
