/**
 * hostStatusService.js - 1.5.157: state of the server UPC itself runs on, for the three tiles at the top
 * of Portal settings: are all UPC services up, CPU and RAM of the host, free storage of the data folder.
 *
 * The backend runs in a container without the Docker socket, so the services are checked from inside
 * the compose network: database (query), frontend (HTTP), guacd (TCP), updater (heartbeat in
 * data/updater/status.json). /proc/stat and /proc/meminfo of a container show the host; the free
 * storage is the file system of backend/data, which lies on the host.
 * HOST_STATUS=0 switches the tiles off (the API answers { disabled: true }).
 */
const fs = require('fs');
const os = require('os');
const net = require('net');
const path = require('path');
const http = require('http');
const { get } = require('../config/database');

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

async function overview() {
  if (!enabled()) return { disabled: true };
  const [list, cpu] = await Promise.all([services(), cpuPercent()]);
  const mem = memory();
  return {
    services: list,
    cpu: { percent: Math.round(cpu * 10) / 10, cores: os.cpus().length, load: os.loadavg().map((value) => Math.round(value * 100) / 100) },
    memory: { total: mem.total, used: mem.used, percent: mem.total ? Math.round((mem.used / mem.total) * 1000) / 10 : 0 },
    storage: storage(),
    checkedAt: new Date().toISOString()
  };
}

module.exports = { overview, enabled };
