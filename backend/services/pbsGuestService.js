// 1.5.161: a Proxmox Backup Server that runs as LXC container or VM on a connected cluster.
// The address of the Backup Server (host of its URL, a name is resolved) is compared with the
// addresses of the guests. The guest found is linked to the Backup Server: Updates lists it only
// under "Backup Servers" and checks and installs through the guest (Tik for containers, QEMU guest
// agent for VMs), like any other container or VM. Without a match nothing changes.
// A running guest wins over a stopped one with the same address (a PBS that moves between an LXC
// and a VM). The last match is kept in settings (pbs_guest_links), so it is confirmed with one call.
// PBS_GUEST_LINK=0 switches the link off (the Backup Server and the guest show as before 1.5.161).
const dns = require('dns');
const net = require('net');
const { get, all, run } = require('../config/database');
const { decrypt } = require('./cryptoService');
const proxmox = require('./proxmoxService');

const enabled = () => process.env.PBS_GUEST_LINK !== '0';
const TTL_MS = 10 * 60 * 1000;
const FIRST_WAIT_MS = 8000;
const HINT_KEY = 'pbs_guest_links';

let cache = null; // { at, sig, links: Map(pbsId -> link) }
let scanning = null;

const kindOf = (type) => (type === 'lxc' ? 'lxc' : 'vm');
const keyOf = (clusterId, guest) => `${kindOf(guest.type)}:${clusterId}:${guest.vmid}`;
const plainIp = (value) => String(value || '').trim().replace(/\/\d+$/, '').toLowerCase();

function hostOf(url) {
  try { return new URL(String(url || '')).hostname.replace(/^\[|\]$/g, ''); } catch (_) { return ''; }
}

function lookup(host) {
  if (!host) return Promise.resolve([]);
  if (net.isIP(host)) return Promise.resolve([host.toLowerCase()]);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve([]), 3000);
    dns.lookup(host, { all: true }, (error, addresses) => {
      clearTimeout(timer);
      resolve(error ? [] : (addresses || []).map((item) => String(item.address).toLowerCase()));
    });
  });
}

async function guestIps(cluster, guest) {
  const entries = await proxmox.getContainerIps(cluster.url, cluster.token, guest.node, guest.type, guest.vmid, guest.status).catch(() => []);
  return entries.flatMap((entry) => [entry.ipv4, entry.ipv6]).map(plainIp).filter(Boolean);
}

async function hints() {
  const row = await get('SELECT value FROM settings WHERE key = ?', [HINT_KEY]).catch(() => null);
  try { return JSON.parse(row?.value || '{}') || {}; } catch (_) { return {}; }
}

async function saveHints(links) {
  const value = JSON.stringify(Object.fromEntries([...links].map(([id, link]) => [id, { clusterId: link.clusterId, vmid: link.vmid }])));
  await run(`INSERT INTO settings (key, value, created_at, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`, [HINT_KEY, value]).catch(() => {});
}

// In "Share with friends" a guest that belongs to a user (not an administrator) is never patched by the administrator.
async function ownedByUser(clusterId, vmid) {
  const row = await get(`SELECT r.id FROM resources r JOIN users u ON u.id = r.user_id
    WHERE r.cluster_id = ? AND CAST(r.container_id AS TEXT) = ? AND u.role <> 'admin' LIMIT 1`, [Number(clusterId), String(vmid)]).catch(() => null);
  return !!row;
}

function linkFor(cluster, guest) {
  return { key: keyOf(cluster.id, guest), kind: kindOf(guest.type), clusterId: Number(cluster.id), clusterName: cluster.name, node: guest.node,
    vmid: Number(guest.vmid), name: guest.name || '', running: guest.status === 'running' };
}

async function scan() {
  const links = new Map();
  const servers = await all('SELECT id, url FROM pbs_servers').catch(() => []);
  if (!servers.length) return links;
  const wanted = new Map(); // pbsId -> Set of addresses
  for (const server of servers) {
    // eslint-disable-next-line no-await-in-loop
    const addresses = await lookup(hostOf(server.url));
    if (addresses.length) wanted.set(Number(server.id), new Set(addresses));
  }
  if (!wanted.size) return links;
  const clusterRows = await all('SELECT id, name, url, api_token FROM proxmox_clusters ORDER BY name').catch(() => []);
  const pool = []; // { cluster, guest }
  for (const row of clusterRows) {
    const cluster = { ...row, token: decrypt(row.api_token) };
    // eslint-disable-next-line no-await-in-loop
    const guests = await proxmox.getClusterResources(cluster.url, cluster.token).catch(() => []);
    guests.filter((guest) => (guest.type === 'lxc' || guest.type === 'qemu') && Number(guest.template || 0) !== 1)
      .forEach((guest) => pool.push({ cluster, guest }));
  }
  const matchOf = (ips) => [...wanted].filter(([id, set]) => !links.has(id) && ips.some((ip) => set.has(ip))).map(([id]) => id);
  const take = (ids, item) => ids.forEach((id) => links.set(id, linkFor(item.cluster, item.guest)));

  // 1. the guests found last time (one call each)
  const known = await hints();
  for (const [id, hint] of Object.entries(known)) {
    const item = pool.find((entry) => Number(entry.cluster.id) === Number(hint?.clusterId) && Number(entry.guest.vmid) === Number(hint?.vmid));
    if (!item || item.guest.status !== 'running' || !wanted.has(Number(id))) continue;
    // eslint-disable-next-line no-await-in-loop
    if (matchOf(await guestIps(item.cluster, item.guest)).includes(Number(id))) links.set(Number(id), linkFor(item.cluster, item.guest));
  }
  // 2. running guests (names with "pbs" or "backup" first), then stopped ones, 6 at a time; stops once all are found
  const rank = (item) => (item.guest.status === 'running' ? 0 : 2) + (/pbs|backup/i.test(item.guest.name || '') ? 0 : 1);
  const rest = pool.slice().sort((a, b) => rank(a) - rank(b));
  for (let index = 0; index < rest.length && links.size < wanted.size; index += 6) {
    const batch = rest.slice(index, index + 6);
    // eslint-disable-next-line no-await-in-loop
    const results = await Promise.all(batch.map(async (item) => ({ item, ips: await guestIps(item.cluster, item.guest) })));
    // a running guest wins over a stopped one in the same batch
    results.sort((a, b) => Number(b.item.guest.status === 'running') - Number(a.item.guest.status === 'running'))
      .forEach(({ item, ips }) => take(matchOf(ips), item));
  }
  for (const link of links.values()) {
    // eslint-disable-next-line no-await-in-loop
    link.owned = await ownedByUser(link.clusterId, link.vmid);
  }
  await saveHints(links);
  return links;
}

function refresh(sig) {
  if (!scanning) {
    scanning = scan()
      .then((links) => { cache = { at: Date.now(), sig, links }; return links; })
      .catch((error) => { console.warn('[pbs] guest link:', error.message); return cache?.links || new Map(); })
      .finally(() => { scanning = null; });
  }
  return scanning;
}

// Map pbsId -> { key, kind, clusterId, clusterName, node, vmid, name, running, owned }
async function links() {
  if (!enabled()) return new Map();
  // a Backup Server added, changed or removed: search again right away
  const sig = (await all('SELECT id, url FROM pbs_servers ORDER BY id').catch(() => [])).map((row) => `${row.id}=${row.url}`).join('|');
  if (!sig) return new Map();
  if (cache && cache.sig === sig && Date.now() - cache.at < TTL_MS) return cache.links;
  const work = refresh(sig);
  if (cache && cache.sig === sig) return cache.links; // stale for a moment, the new result follows on the next load
  return Promise.race([work, new Promise((resolve) => setTimeout(() => resolve(new Map()), FIRST_WAIT_MS).unref?.())]);
}

function forget() { cache = null; }

// target_key -> pbsId, for guests that Updates lists under "Backup Servers"
async function linkedKeys() {
  const map = new Map();
  (await links()).forEach((link, id) => map.set(link.key, Number(id)));
  return map;
}

module.exports = { enabled, links, linkedKeys, forget, hostOf };
