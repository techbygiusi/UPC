/**
 * 1.5.158: servers outside a cluster ("external servers").
 *
 * A server that does not run in a connected Proxmox cluster but answers over SSH
 * (a Raspberry Pi, a VPS, a NAS, a machine in another network) can be added to the
 * portal. It belongs to no cluster, so everything that needs Proxmox or a Tik
 * (power actions, updates, file manager, backups, snapshots, public access) is not
 * offered. What works: the SSH console, a stored SSH login and basic information
 * (reachable, host name, operating system, uptime, CPU, memory, disk).
 *
 * The information is read with one fixed, read-only command over SSH; the portal
 * never sends other command text. Access:
 *  - "Only for me": the administrator owns every external server.
 *  - "Share with friends": the administrator adds them in the administration and
 *    assigns a user or a group; that user (or the group) sees and uses them.
 * EXTERNAL_SERVERS=0 hides the feature (stored servers stay in the database).
 */
const net = require('net');
const { get, run, all } = require('../config/database');
const { AppError } = require('../middleware/errorHandler');
const { HTTP_STATUS } = require('../config/constants');
const { encrypt, decrypt } = require('./cryptoService');
const { isPersonalAdmin } = require('./personalViewService');

const REACH_TTL_MS = 30 * 1000;
const INFO_TTL_MS = 5 * 60 * 1000;
const reachCache = new Map();
const infoRunning = new Map();

function enabled() {
  return String(process.env.EXTERNAL_SERVERS ?? '1').trim() !== '0';
}

function assertEnabled() {
  if (!enabled()) throw new AppError('Servers without a cluster are switched off', HTTP_STATUS.NOT_FOUND);
}

let ready = null;
function ensureTables() {
  if (!ready) {
    ready = (async () => {
      await run(`CREATE TABLE IF NOT EXISTS external_servers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        host TEXT NOT NULL,
        ssh_port INTEGER NOT NULL DEFAULT 22,
        user_id INTEGER,
        group_id INTEGER,
        public_url TEXT,
        admin_url TEXT,
        info_json TEXT,
        info_at DATETIME,
        created_by INTEGER,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL,
        FOREIGN KEY (group_id) REFERENCES customer_groups(id) ON DELETE SET NULL
      )`);
      // One shared login per server (user_id NULL, set by the administrator) and
      // optionally an own login per user. The password is stored encrypted and never
      // leaves the backend.
      await run(`CREATE TABLE IF NOT EXISTS external_server_logins (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        server_id INTEGER NOT NULL,
        user_id INTEGER,
        username TEXT NOT NULL,
        secret_encrypted TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (server_id) REFERENCES external_servers(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )`);
      await run('CREATE INDEX IF NOT EXISTS idx_external_logins_server ON external_server_logins(server_id)');
    })().catch((error) => { ready = null; throw error; });
  }
  return ready;
}

/* ------------------------------------------------------------ validation */

const HOSTNAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i;

function cleanHost(value) {
  const raw = String(value ?? '').trim().replace(/^\[|\]$/g, '');
  if (!raw) throw new AppError('Enter the address of the server (IP or host name)', HTTP_STATUS.BAD_REQUEST);
  if (net.isIP(raw)) return raw;
  if (HOSTNAME.test(raw)) return raw.toLowerCase();
  throw new AppError('The address must be an IP address or a host name without http://', HTTP_STATUS.BAD_REQUEST);
}

function cleanPort(value) {
  if (value === undefined || value === null || value === '') return 22;
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new AppError('SSH port must be between 1 and 65535', HTTP_STATUS.BAD_REQUEST);
  return port;
}

function cleanName(value, host) {
  const name = String(value ?? '').trim().slice(0, 80);
  return name || host;
}

function cleanUsername(value) {
  const username = String(value ?? '').trim();
  if (!username) throw new AppError('Enter the SSH user name', HTTP_STATUS.BAD_REQUEST);
  if (username.length > 64 || /[\s:/\\]/.test(username)) throw new AppError('The SSH user name contains invalid characters', HTTP_STATUS.BAD_REQUEST);
  return username;
}

async function cleanAssignment(userId, groupId) {
  const cleanUserId = userId ? Number(userId) : null;
  const cleanGroupId = groupId ? Number(groupId) : null;
  if (cleanUserId && cleanGroupId) throw new AppError('Choose either a user or a group, not both', HTTP_STATUS.BAD_REQUEST);
  if (cleanUserId && !(await get('SELECT id FROM users WHERE id = ?', [cleanUserId]))) throw new AppError('User not found', HTTP_STATUS.NOT_FOUND);
  if (cleanGroupId && !(await get('SELECT id FROM customer_groups WHERE id = ?', [cleanGroupId]))) throw new AppError('Group not found', HTTP_STATUS.NOT_FOUND);
  return { userId: cleanUserId, groupId: cleanGroupId };
}

/* ------------------------------------------------------------ reachability */

function probePort(host, port, timeout = 2500) {
  return new Promise((resolve) => {
    const started = Date.now();
    const socket = net.connect({ host, port });
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve({ ok, ms: Date.now() - started });
    };
    socket.setTimeout(timeout, () => finish(false));
    socket.once('connect', () => finish(true));
    socket.once('error', () => finish(false));
  });
}

async function reachability(row, { fresh = false } = {}) {
  const key = `${row.id}:${row.host}:${row.ssh_port}`;
  const hit = reachCache.get(key);
  if (!fresh && hit && Date.now() - hit.at < REACH_TTL_MS) return hit;
  const result = await probePort(row.host, Number(row.ssh_port || 22));
  const entry = { ...result, at: Date.now() };
  reachCache.set(key, entry);
  return entry;
}

/* ------------------------------------------------------------ logins */

async function loginFor(serverId, userId) {
  const rows = await all(
    'SELECT id, user_id, username, secret_encrypted FROM external_server_logins WHERE server_id = ? AND (user_id IS NULL OR user_id = ?) ORDER BY CASE WHEN user_id IS NULL THEN 1 ELSE 0 END, id DESC',
    [serverId, userId || 0]
  );
  for (const row of rows) {
    const password = decrypt(row.secret_encrypted);
    if (password) return { username: row.username, password, own: row.user_id !== null };
  }
  return null;
}

async function loginSummary(serverId, userId) {
  const rows = await all('SELECT user_id, username FROM external_server_logins WHERE server_id = ? AND (user_id IS NULL OR user_id = ?)', [serverId, userId || 0]);
  const own = rows.find((row) => row.user_id !== null);
  const shared = rows.find((row) => row.user_id === null);
  return {
    username: (own || shared)?.username || '',
    own: !!own,
    shared: shared ? shared.username : ''
  };
}

async function saveLogin(serverId, ownerUserId, { username, password }) {
  const name = cleanUsername(username);
  const where = ownerUserId ? 'server_id = ? AND user_id = ?' : 'server_id = ? AND user_id IS NULL';
  const params = ownerUserId ? [serverId, ownerUserId] : [serverId];
  const current = await get(`SELECT id FROM external_server_logins WHERE ${where}`, params);
  const secret = String(password ?? '');
  if (!current && !secret) throw new AppError('Enter the SSH password', HTTP_STATUS.BAD_REQUEST);
  if (current) {
    if (secret) await run('UPDATE external_server_logins SET username = ?, secret_encrypted = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [name, encrypt(secret), current.id]);
    else await run('UPDATE external_server_logins SET username = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [name, current.id]);
  } else {
    await run('INSERT INTO external_server_logins (server_id, user_id, username, secret_encrypted) VALUES (?, ?, ?, ?)', [serverId, ownerUserId || null, name, encrypt(secret)]);
  }
  // New login: read the information again soon.
  await run('UPDATE external_servers SET info_at = NULL WHERE id = ?', [serverId]);
}

async function deleteLogin(serverId, ownerUserId) {
  if (ownerUserId) await run('DELETE FROM external_server_logins WHERE server_id = ? AND user_id = ?', [serverId, ownerUserId]);
  else await run('DELETE FROM external_server_logins WHERE server_id = ? AND user_id IS NULL', [serverId]);
}

/* ------------------------------------------------------------ information */

// Fixed, read-only command (POSIX sh). Lines KEY=value, parsed below.
const INFO_COMMAND = [
  'printf "H=%s\\n" "$(hostname 2>/dev/null)"',
  '( . /etc/os-release 2>/dev/null; printf "OS=%s\\n" "${PRETTY_NAME:-$(uname -s 2>/dev/null)}" )',
  'printf "K=%s\\n" "$(uname -r 2>/dev/null)"',
  'printf "A=%s\\n" "$(uname -m 2>/dev/null)"',
  'printf "U=%s\\n" "$(cut -d" " -f1 /proc/uptime 2>/dev/null)"',
  'printf "C=%s\\n" "$(nproc 2>/dev/null || getconf _NPROCESSORS_ONLN 2>/dev/null)"',
  'printf "L=%s\\n" "$(cut -d" " -f1-3 /proc/loadavg 2>/dev/null)"',
  'printf "S1=%s\\n" "$(head -n1 /proc/stat 2>/dev/null)"',
  'sleep 1',
  'printf "S2=%s\\n" "$(head -n1 /proc/stat 2>/dev/null)"',
  'awk \'/^MemTotal:/{print "MT="$2} /^MemAvailable:/{print "MA="$2}\' /proc/meminfo 2>/dev/null',
  'df -kP / 2>/dev/null | awk \'NR==2{print "DT="$2; print "DU="$3}\'',
  'printf "IP=%s\\n" "$(hostname -I 2>/dev/null)"'
].join('; ');

function parseInfo(stdout) {
  const map = {};
  String(stdout || '').split(/\r?\n/).forEach((line) => {
    const index = line.indexOf('=');
    if (index > 0) map[line.slice(0, index).trim()] = line.slice(index + 1).trim();
  });
  const num = (value) => { const n = Number(value); return Number.isFinite(n) ? n : null; };
  const cpuTimes = (line) => String(line || '').split(/\s+/).slice(1).map(Number).filter(Number.isFinite);
  let cpu = null;
  const a = cpuTimes(map.S1);
  const b = cpuTimes(map.S2);
  if (a.length >= 4 && b.length === a.length) {
    const idle = (b[3] + (b[4] || 0)) - (a[3] + (a[4] || 0));
    const total = b.reduce((sum, v) => sum + v, 0) - a.reduce((sum, v) => sum + v, 0);
    if (total > 0) cpu = Math.min(Math.max(1 - idle / total, 0), 1);
  }
  const memTotal = num(map.MT);
  const memAvail = num(map.MA);
  const diskTotal = num(map.DT);
  const diskUsed = num(map.DU);
  return {
    hostname: map.H || '',
    os: map.OS || '',
    kernel: map.K || '',
    arch: map.A || '',
    uptime: num(map.U) !== null ? Math.round(num(map.U)) : null,
    cores: num(map.C),
    load: map.L || '',
    cpu,
    memTotal: memTotal !== null ? memTotal * 1024 : null,
    memUsed: memTotal !== null && memAvail !== null ? (memTotal - memAvail) * 1024 : null,
    diskTotal: diskTotal !== null ? diskTotal * 1024 : null,
    diskUsed: diskUsed !== null ? diskUsed * 1024 : null,
    addresses: String(map.IP || '').split(/\s+/).filter(Boolean).slice(0, 8)
  };
}

function storedInfo(row) {
  try { return row.info_json ? JSON.parse(row.info_json) : null; } catch (_) { return null; }
}

async function readInfo(row, userId) {
  const login = await loginFor(row.id, userId);
  if (!login) return { ok: false, reason: 'login' };
  const { executeSshCommand } = require('./consoleService');
  try {
    const result = await executeSshCommand({ host: row.host, port: Number(row.ssh_port || 22), username: login.username, password: login.password, command: INFO_COMMAND, timeout: 15000 });
    const info = parseInfo(result.stdout);
    await run('UPDATE external_servers SET info_json = ?, info_at = CURRENT_TIMESTAMP WHERE id = ?', [JSON.stringify(info), row.id]);
    return { ok: true, info };
  } catch (err) {
    const message = String(err?.message || '');
    const reason = /authentication/i.test(message) || err?.level === 'client-authentication' ? 'auth' : 'ssh';
    // Remember the attempt so a failing server is not asked on every list refresh.
    await run('UPDATE external_servers SET info_at = CURRENT_TIMESTAMP WHERE id = ?', [row.id]);
    return { ok: false, reason };
  }
}

function refreshInfoInBackground(row, userId) {
  const age = row.info_at ? Date.now() - Date.parse(`${String(row.info_at).replace(' ', 'T')}Z`) : Infinity;
  if (age < INFO_TTL_MS || infoRunning.has(row.id)) return;
  const job = readInfo(row, userId).catch(() => null).finally(() => infoRunning.delete(row.id));
  infoRunning.set(row.id, job);
}

/* ------------------------------------------------------------ access */

const SELECT = `
  SELECT es.*, u.name AS user_name, u.email AS user_email, cg.name AS group_name
  FROM external_servers es
  LEFT JOIN users u ON u.id = es.user_id
  LEFT JOIN customer_groups cg ON cg.id = es.group_id`;

async function rowsForUser(user, serverId = null) {
  await ensureTables();
  const personal = await isPersonalAdmin(user);
  const params = [];
  let where = '';
  if (personal) {
    where = 'WHERE 1 = 1';
  } else {
    // Assigned to the user, to one of the user's groups, or (administrators) not assigned yet.
    where = `WHERE (es.user_id = ? OR (es.group_id IS NOT NULL AND es.group_id IN (SELECT group_id FROM user_groups WHERE user_id = ?))${user.role === 'admin' ? ' OR (es.user_id IS NULL AND es.group_id IS NULL)' : ''})`;
    params.push(user.id, user.id);
  }
  if (serverId) { where += ' AND es.id = ?'; params.push(serverId); }
  return all(`${SELECT} ${where} ORDER BY LOWER(es.name)`, params);
}

async function accessibleRow(user, serverId) {
  assertEnabled();
  const id = Number(serverId);
  if (!Number.isInteger(id) || id <= 0) throw new AppError('Server not found', HTTP_STATUS.NOT_FOUND);
  const rows = await rowsForUser(user, id);
  if (rows[0]) return rows[0];
  // Administrators may open every external server (also those of other users) from the administration.
  if (user.role === 'admin') {
    await ensureTables();
    const row = await get(`${SELECT} WHERE es.id = ?`, [id]);
    if (row) return row;
  }
  throw new AppError('Server not found', HTTP_STATUS.NOT_FOUND);
}

async function canManage(user) {
  return user?.role === 'admin';
}

async function present(row, user, { probe = true } = {}) {
  const reach = probe ? await reachability(row) : null;
  const login = await loginSummary(row.id, user?.id);
  const info = storedInfo(row);
  return {
    id: row.id,
    external: true,
    name: row.name,
    host: row.host,
    sshPort: Number(row.ssh_port || 22),
    publicUrl: row.public_url || '',
    adminUrl: row.admin_url || '',
    userId: row.user_id || null,
    groupId: row.group_id || null,
    userName: row.user_name || row.user_email || '',
    groupName: row.group_name || '',
    reachable: reach ? !!reach.ok : null,
    latencyMs: reach?.ok ? reach.ms : null,
    login,
    info,
    infoAt: row.info_at || null,
    canManage: await canManage(user),
    createdAt: row.created_at
  };
}

/* ------------------------------------------------------------ public API */

async function listForUser(user) {
  if (!enabled()) return [];
  const rows = await rowsForUser(user);
  rows.forEach((row) => refreshInfoInBackground(row, user.id));
  return Promise.all(rows.map((row) => present(row, user)));
}

async function listAll(user) {
  if (!enabled()) return [];
  await ensureTables();
  const rows = await all(`${SELECT} ORDER BY LOWER(es.name)`);
  return Promise.all(rows.map((row) => present(row, user)));
}

async function getForUser(user, serverId) {
  const row = await accessibleRow(user, serverId);
  refreshInfoInBackground(row, user.id);
  return present(row, user);
}

async function refreshForUser(user, serverId) {
  const row = await accessibleRow(user, serverId);
  const reach = await reachability(row, { fresh: true });
  let result = { ok: false, reason: 'offline' };
  if (reach.ok) result = await readInfo(row, user.id);
  const fresh = await accessibleRow(user, serverId);
  return { server: await present(fresh, user), result };
}

async function create(user, body = {}) {
  assertEnabled();
  await ensureTables();
  const { cleanLinkUrl } = require('../middleware/validate');
  const host = cleanHost(body.host);
  const sshPort = cleanPort(body.sshPort);
  const personal = await isPersonalAdmin(user);
  const assignment = personal ? { userId: user.id, groupId: null } : await cleanAssignment(body.userId, body.groupId);
  const result = await run(
    'INSERT INTO external_servers (name, host, ssh_port, user_id, group_id, public_url, admin_url, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [cleanName(body.name, host), host, sshPort, assignment.userId, assignment.groupId, cleanLinkUrl(body.publicUrl, { field: 'Website link' }) || null, cleanLinkUrl(body.adminUrl, { field: 'Admin link' }) || null, user.id]
  );
  const id = result.lastID;
  if (String(body.username || '').trim()) await saveLogin(id, null, { username: body.username, password: body.password });
  const row = await get(`${SELECT} WHERE es.id = ?`, [id]);
  return present(row, user);
}

async function update(user, serverId, body = {}) {
  assertEnabled();
  await ensureTables();
  const { cleanLinkUrl } = require('../middleware/validate');
  const row = await get('SELECT * FROM external_servers WHERE id = ?', [Number(serverId)]);
  if (!row) throw new AppError('Server not found', HTTP_STATUS.NOT_FOUND);
  const host = body.host !== undefined ? cleanHost(body.host) : row.host;
  const sshPort = body.sshPort !== undefined ? cleanPort(body.sshPort) : Number(row.ssh_port || 22);
  const personal = await isPersonalAdmin(user);
  const assignment = personal
    ? { userId: row.user_id || user.id, groupId: null }
    : (body.userId !== undefined || body.groupId !== undefined ? await cleanAssignment(body.userId, body.groupId) : { userId: row.user_id, groupId: row.group_id });
  await run(
    'UPDATE external_servers SET name = ?, host = ?, ssh_port = ?, user_id = ?, group_id = ?, public_url = ?, admin_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
    [
      body.name !== undefined ? cleanName(body.name, host) : row.name,
      host, sshPort, assignment.userId, assignment.groupId,
      body.publicUrl !== undefined ? (cleanLinkUrl(body.publicUrl, { field: 'Website link' }) || null) : row.public_url,
      body.adminUrl !== undefined ? (cleanLinkUrl(body.adminUrl, { field: 'Admin link' }) || null) : row.admin_url,
      row.id
    ]
  );
  if (host !== row.host || sshPort !== Number(row.ssh_port || 22)) {
    await run('UPDATE external_servers SET info_json = NULL, info_at = NULL WHERE id = ?', [row.id]);
  }
  if (String(body.username || '').trim()) await saveLogin(row.id, null, { username: body.username, password: body.password });
  const next = await get(`${SELECT} WHERE es.id = ?`, [row.id]);
  return present(next, user);
}

async function remove(serverId) {
  assertEnabled();
  await ensureTables();
  const row = await get('SELECT id, name, host FROM external_servers WHERE id = ?', [Number(serverId)]);
  if (!row) throw new AppError('Server not found', HTTP_STATUS.NOT_FOUND);
  await run('DELETE FROM external_server_logins WHERE server_id = ?', [row.id]);
  await run('DELETE FROM external_servers WHERE id = ?', [row.id]);
  return row;
}

/** Login of the user on this server. "Only for me" and administrators change the shared login. */
async function saveLoginForUser(user, serverId, body = {}, { shared = false } = {}) {
  const row = await accessibleRow(user, serverId);
  const personal = await isPersonalAdmin(user);
  const owner = shared || personal ? null : user.id;
  if (shared && user.role !== 'admin') throw new AppError('Access denied', HTTP_STATUS.FORBIDDEN);
  await saveLogin(row.id, owner, body);
  return present(await accessibleRow(user, serverId), user);
}

async function deleteLoginForUser(user, serverId) {
  const row = await accessibleRow(user, serverId);
  const personal = await isPersonalAdmin(user);
  await deleteLogin(row.id, personal ? null : user.id);
  return present(await accessibleRow(user, serverId), user);
}

async function consoleTarget(user, serverId) {
  const row = await accessibleRow(user, serverId);
  const login = await loginFor(row.id, user.id);
  if (!login) throw new AppError('Add an SSH login with user name and password before opening the console', HTTP_STATUS.BAD_REQUEST);
  return { row, login };
}

module.exports = {
  enabled, ensureTables, listForUser, listAll, getForUser, refreshForUser,
  create, update, remove, saveLoginForUser, deleteLoginForUser, consoleTarget,
  parseInfo, INFO_COMMAND
};
