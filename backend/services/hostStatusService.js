/**
 * hostStatusService.js - 1.5.157: state of the server UPC itself runs on, for the three tiles at the top
 * of Portal settings: are all UPC services up, CPU and RAM of the host, free storage of the data folder.
 *
 * The backend runs in a container without the Docker socket, so the services are checked from inside
 * the compose network: database (query), frontend (HTTP), guacd (TCP), updater (heartbeat in
 * data/updater/status.json). The free storage is the file system of backend/data.
 * 1.5.160: /proc/stat and /proc/meminfo are right in a VM or on a real machine. When Docker runs in an LXC
 * they show the whole Proxmox node instead, so UPC looks for its own LXC in the connected clusters
 * and takes CPU, RAM and storage from there. Not found: cores (and RAM size) without a usage, never node values.
 * HOST_STATUS=0 switches the tiles off (the API answers { disabled: true }).
 */
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const http = require('http');
const { get, all } = require('../config/database');

const enabled = () => !['0', 'false', 'off', 'no'].includes(String(process.env.HOST_STATUS || '1').trim().toLowerCase());
const DATA_DIR = path.resolve(path.dirname(process.env.DB_PATH || './data/hosting.db'));
const FRONTEND_URL = process.env.HOST_STATUS_FRONTEND_URL || 'http://frontend/';
const GUACD_HOST = process.env.GUACD_HOST || 'guacd';
const GUACD_PORT = Number(process.env.GUACD_PORT || 4822);
const TIMEOUT_MS = 2500;

function readCpuTimes() {
  try {
    const line = fs.readFileSync('/proc/stat', 'utf8').split('\n').find((row) => row.startsWith('cpu '));
    const values = line.trim().split(/\s+/).slice(1).map(Number);
    const idle = (values[3] || 0) + (values[4] || 0);
    const total = values.reduce((sum, value) => sum + (Number.isFinite(value) ? value : 0), 0);
    return { idle, total };
  } catch (_) {
    const cpus = os.cpus();
    let idle = 0; let total = 0;
    cpus.forEach((cpu) => { Object.values(cpu.times).forEach((value) => { total += value; }); idle += cpu.times.idle; });
    return { idle, total };
  }
}

async function cpuPercent() {
  const a = readCpuTimes();
  await new Promise((resolve) => setTimeout(resolve, 400));
  const b = readCpuTimes();
  const total = b.total - a.total;
  if (total <= 0) return 0;
  return Math.min(100, Math.max(0, ((total - (b.idle - a.idle)) / total) * 100));
}

function memory() {
  try {
    const text = fs.readFileSync('/proc/meminfo', 'utf8');
    const kb = (key) => Number((text.match(new RegExp(`^${key}:\\s+(\\d+)`, 'm')) || [])[1] || 0) * 1024;
    const total = kb('MemTotal');
    const available = kb('MemAvailable') || kb('MemFree');
    if (total > 0) return { total, used: Math.max(0, total - available) };
  } catch (_) { /* not Linux */ }
  return { total: os.totalmem(), used: Math.max(0, os.totalmem() - os.freemem()) };
}

function storage() {
  try {
    const stats = fs.statfsSync(DATA_DIR);
    const total = Number(stats.blocks) * Number(stats.bsize);
    const free = Number(stats.bavail) * Number(stats.bsize);
    return { total, free, used: Math.max(0, total - Number(stats.bfree) * Number(stats.bsize)) };
  } catch (_) {
    return null;
  }
}

function tcpCheck(host, port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port, timeout: TIMEOUT_MS });
    const done = (ok) => { socket.destroy(); resolve(ok); };
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

function httpCheck(url) {
  return new Promise((resolve) => {
    try {
      const request = http.get(url, { timeout: TIMEOUT_MS }, (response) => {
        response.resume();
        resolve(response.statusCode > 0 && response.statusCode < 500);
      });
      request.once('timeout', () => { request.destroy(); resolve(false); });
      request.once('error', () => resolve(false));
    } catch (_) {
      resolve(false);
    }
  });
}

async function databaseCheck() {
  try { await get('SELECT 1 AS ok'); return true; } catch (_) { return false; }
}

function updaterCheck() {
  const updates = require('./systemUpdateService');
  if (!updates.enabled()) return 'off';
  return updates.updaterStatus().present ? 'ok' : 'down';
}

async function services() {
  const [database, frontend, guacd] = await Promise.all([databaseCheck(), httpCheck(FRONTEND_URL), tcpCheck(GUACD_HOST, GUACD_PORT)]);
  const state = (ok) => (ok ? 'ok' : 'down');
  return [
    { key: 'backend', name: 'Backend', state: 'ok' },
    { key: 'database', name: 'Database', state: state(database) },
    { key: 'frontend', name: 'Web interface', state: state(frontend) },
    { key: 'guacd', name: 'Remote desktop (guacd)', state: state(guacd) },
    { key: 'updater', name: 'Updater', state: updaterCheck() }
  ];
}

const round1 = (value) => Math.round(value * 10) / 10;
const near = (a, b) => a > 0 && b > 0 && Math.abs(a - b) <= Math.max(a, b) * 0.03;
const shortName = (value) => String(value || '').trim().toLowerCase().split('.')[0];

// What the updater read from Docker: the Docker daemon runs directly in the LXC or VM, so its name,
// cores and RAM are those of this server. Empty with an older updater or without one.
function dockerHost() {
  try {
    const host = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'updater', 'status.json'), 'utf8')).host || {};
    return { name: shortName(host.name), cores: Number(host.cores) || 0, memory: Number(host.memory) || 0 };
  } catch (_) {
    return { name: '', cores: 0, memory: 0 };
  }
}

// The disk below backend/data carries the ID of its LXC: subvol-105-disk-0, vm-105-disk-0, pve-vm--105--disk--0.
function vmidFromMounts(text) {
  let best = null;
  String(text || '').split('\n').forEach((line) => {
    const [left, right] = line.split(' - ');
    const point = (left || '').split(' ')[4];
    const vmid = Number((`${(left || '').split(' ')[3] || ''} ${(right || '').split(' ')[1] || ''}`.match(/(?:subvol|vm|base)-{1,2}(\d+)-{1,2}disk/) || [])[1]);
    if (!point || !vmid || !(point === '/' || DATA_DIR === point || DATA_DIR.startsWith(`${point}/`))) return;
    if (!best || point.length > best.point.length) best = { point, vmid };
  });
  return best ? best.vmid : 0;
}

/** Does this machine share the kernel of a Proxmox node, or see more RAM or cores than it may use? */
function sharesKernel(docker, cores) {
  if (/-pve$/.test(os.release())) return true;
  if (docker.memory) return docker.memory < memory().total * 0.97;
  return cores < os.cpus().length;
}

/** The LXC UPC runs in. Only a match that fits in two ways counts, a wrong server would be worse than none. */
function pickGuest(guests, { vmid, docker, cores }) {
  const running = guests.filter((guest) => guest.type === 'lxc' && guest.status === 'running');
  const sameName = (guest) => !!docker.name && shortName(guest.name) === docker.name;
  const sameSize = (guest) => (docker.memory ? near(guest.maxmem, docker.memory) : guest.maxcpu === cores);
  const byId = running.filter((guest) => vmid && Number(guest.vmid) === vmid && (sameName(guest) || sameSize(guest)));
  if (byId.length === 1) return byId[0];
  const byName = (byId.length ? byId : running).filter((guest) => sameName(guest) && sameSize(guest));
  return byName.length === 1 ? byName[0] : null;
}

async function clusterGuests() {
  const { decrypt } = require('./cryptoService');
  const proxmox = require('./proxmoxService');
  const clusters = await all('SELECT id, url, api_token FROM proxmox_clusters');
  const lists = await Promise.all(clusters.map((cluster) => {
    let timer = null;
    const limit = new Promise((resolve) => { timer = setTimeout(() => resolve([]), 6000); });
    const read = (async () => proxmox.getClusterResources(cluster.url, decrypt(cluster.api_token)))().catch(() => []);
    return Promise.race([read, limit]).finally(() => clearTimeout(timer));
  }));
  return lists.flat();
}

/** Cores, CPU, RAM and storage of the server UPC runs on. Unknown values are null. */
async function ownServer() {
  const cores = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
  const docker = dockerHost();
  if (sharesKernel(docker, cores)) {
    let mounts = '';
    try { mounts = fs.readFileSync('/proc/self/mountinfo', 'utf8'); } catch (_) { /* not Linux */ }
    const guest = pickGuest(await clusterGuests().catch((err) => { console.warn('Host status: own server not looked up:', err.message); return []; }), { vmid: vmidFromMounts(mounts), docker, cores });
    if (guest) {
      return {
        source: 'proxmox',
        cpu: { percent: round1(Math.min(100, guest.cpu * 100)), cores: guest.maxcpu || cores },
        memory: { total: guest.maxmem, used: guest.mem, percent: guest.maxmem ? round1((guest.mem / guest.maxmem) * 100) : 0 },
        storage: guest.maxdisk ? { total: guest.maxdisk, used: guest.disk, free: Math.max(0, guest.maxdisk - guest.disk) } : storage()
      };
    }
    // Docker installed directly on a node (its name is no LXC, it may use everything): the node is this server.
    const wholeNode = cores === os.cpus().length && near(docker.memory, memory().total);
    if (!wholeNode) {
      return { source: 'unknown', cpu: { percent: null, cores }, memory: { total: docker.memory || null, used: null, percent: null }, storage: storage() };
    }
  }
  const mem = memory();
  return {
    source: 'system',
    cpu: { percent: round1(await cpuPercent()), cores: os.cpus().length },
    memory: { total: mem.total, used: mem.used, percent: mem.total ? round1((mem.used / mem.total) * 100) : 0 },
    storage: storage()
  };
}

async function overview() {
  if (!enabled()) return { disabled: true };
  const [list, server] = await Promise.all([services(), ownServer()]);
  return { services: list, ...server, checkedAt: new Date().toISOString() };
}

module.exports = { overview, enabled, pickGuest, vmidFromMounts };
