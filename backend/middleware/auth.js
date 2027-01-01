const jwt = require('jsonwebtoken');
const { bearerToken } = require('../utils/safeText');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { HTTP_STATUS, ERROR_MESSAGES, ROLES } = require('../config/constants');

/**
 * JWT secret resolution (no hardcoded fallback):
 * 1. JWT_SECRET env - recommended for production
 * 2. Auto-generated secret persisted at data/.jwt-secret (chmod 600)
 */
function resolveJwtSecret() {
  const envSecret = String(process.env.JWT_SECRET || '').trim();
  if (envSecret) return envSecret;

  const dataDir = path.dirname(process.env.DB_PATH || path.join(__dirname, '../data/hosting.db'));
  const secretFile = path.join(dataDir, '.jwt-secret');

  try {
    if (fs.existsSync(secretFile)) {
      const stored = fs.readFileSync(secretFile, 'utf8').trim();
      if (stored.length >= 32) return stored;
    }
  } catch (err) {
    console.error('Could not read JWT secret file:', err.message);
  }

  const generated = crypto.randomBytes(48).toString('hex');
  try {
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(secretFile, generated, { mode: 0o600 });
    console.log('✓ Generated new JWT secret at', secretFile);
  } catch (err) {
    console.error('Could not persist JWT secret - set JWT_SECRET env!', err.message);
  }
  return generated;
}

const JWT_SECRET = resolveJwtSecret();

/* ------------------------------------------------------------------ SESSIONS
 * 1.4.0: every login creates a server-side session (table user_sessions).
 * The JWT only carries the session id; each request checks the session and
 * loads the CURRENT role from the database, so logout, password change, role
 * change, MFA change or deleting a user end access immediately.
 * The token travels in an HttpOnly cookie (not readable by scripts); state
 * changing cookie requests need the X-Portal-Request header (CSRF guard).
 */
const SESSION_COOKIE = 'portal_session';
// 1.5.17: session of the admin mode tab. The tab sends "X-Portal-Context: admin".
const ADMIN_COOKIE = 'portal_admin_session';
const IDLE_MS = Math.max(Number(process.env.SESSION_IDLE_HOURS || 12), 1) * 3600 * 1000;
const ABSOLUTE_MS = Math.max(Number(process.env.SESSION_MAX_DAYS || 7), 1) * 86400 * 1000;
const TOUCH_MS = 60 * 1000;
const CACHE_MS = 15 * 1000;
const sessionCache = new Map(); // sidHash -> { at, row }

// Restricted sessions (MFA setup required by policy) may only use these.
const RESTRICTED_ALLOWED = ['/api/auth/mfa/', '/api/auth/verify', '/api/auth/logout', '/api/auth/sessions'];

function db() { return require('../config/database'); }
function hashSid(sid) { return crypto.createHash('sha256').update(String(sid)).digest('hex'); }

async function ensureSessionSchema() {
  const { run } = db();
  await run(`CREATE TABLE IF NOT EXISTS user_sessions (
    id TEXT PRIMARY KEY,
    public_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    created_ms INTEGER NOT NULL,
    last_seen_ms INTEGER NOT NULL,
    expires_ms INTEGER NOT NULL,
    revoked_ms INTEGER,
    restricted INTEGER NOT NULL DEFAULT 0,
    mfa INTEGER NOT NULL DEFAULT 0,
    ip TEXT,
    user_agent TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`);
  await run('CREATE INDEX IF NOT EXISTS idx_user_sessions_user ON user_sessions(user_id, revoked_ms)');
  // 1.5.17: admin mode. A regular user may open the administration in an own tab;
  // that tab signs in with a linked admin account (users.admin_of_user_id) and a
  // session bound to the user's session (parent_sid).
  await run('ALTER TABLE user_sessions ADD COLUMN parent_sid TEXT').catch(() => {});
  await run('ALTER TABLE users ADD COLUMN admin_mode_allowed INTEGER NOT NULL DEFAULT 0').catch(() => {});
  await run('ALTER TABLE users ADD COLUMN admin_of_user_id INTEGER').catch(() => {});
  await run('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_admin_of ON users (admin_of_user_id) WHERE admin_of_user_id IS NOT NULL').catch(() => {});
  // Old sessions are kept 30 days for "new device" detection, then removed.
  await run('DELETE FROM user_sessions WHERE expires_ms < ?', [Date.now() - 30 * 86400 * 1000]).catch(() => {});
}

// 1.4.197: shared with the rate limiter and the audit log (utils/clientIp.js).
const { clientIp } = require('../utils/clientIp');

const { sessionUserAgent } = require('../utils/deviceInfo'); // 1.5.140

async function createSession(user, req, { restricted = false, mfa = false } = {}) {
  const { run } = db();
  const sid = crypto.randomBytes(32).toString('hex');
  const publicId = crypto.randomBytes(9).toString('base64url');
  const now = Date.now();
  await run(`INSERT INTO user_sessions (id, public_id, user_id, created_ms, last_seen_ms, expires_ms, restricted, mfa, ip, user_agent)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  [hashSid(sid), publicId, user.id, now, now, now + ABSOLUTE_MS, restricted ? 1 : 0, mfa ? 1 : 0, clientIp(req), sessionUserAgent(req)]); // 1.5.140: platform hint for tablets
  const token = jwt.sign({ id: user.id, sid }, JWT_SECRET, { expiresIn: Math.floor(ABSOLUTE_MS / 1000), algorithm: 'HS256' });
  return { token, publicId };
}

function isSecureRequest(req) {
  return !!(req.secure || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https');
}

function setSessionCookie(req, res, token, name = SESSION_COOKIE) {
  // 1.5.101: a new sign-in in the same browser replaces its old session: the old one is signed out
  // instead of staying in "Signed-in devices" without a browser that still uses it.
  try {
    const previous = readCookie(req, name);
    if (previous && previous !== token) {
      const decoded = jwt.verify(previous, JWT_SECRET, { algorithms: ['HS256'], ignoreExpiration: true });
      if (decoded && !decoded.purpose && decoded.sid) revokeSessionByHash(hashSid(decoded.sid)).catch(() => {});
    }
  } catch (_) { /* unreadable old cookie: nothing to sign out */ }
  res.cookie(name, token, {
    httpOnly: true, secure: isSecureRequest(req), sameSite: 'strict', path: '/api', maxAge: ABSOLUTE_MS
  });
}

function clearSessionCookie(req, res, name = SESSION_COOKIE) {
  res.clearCookie(name, { httpOnly: true, secure: isSecureRequest(req), sameSite: 'strict', path: '/api' });
}

function readCookie(req, name) {
  const header = String(req.headers.cookie || '');
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) {
      try { return decodeURIComponent(part.slice(index + 1).trim()); } catch (_) { return ''; }
    }
  }
  return '';
}

function dropCache(predicate) {
  for (const [key, entry] of sessionCache) if (predicate(key, entry)) sessionCache.delete(key);
}

async function revokeSessionByHash(sidHash) {
  await db().run('UPDATE user_sessions SET revoked_ms = ? WHERE id = ? AND revoked_ms IS NULL', [Date.now(), sidHash]);
  sessionCache.delete(sidHash);
}

/** Ends all sessions of a user, optionally except the current one. */
async function revokeUserSessions(userId, { exceptSid = null } = {}) {
  const exceptHash = exceptSid ? hashSid(exceptSid) : '';
  await db().run('UPDATE user_sessions SET revoked_ms = ? WHERE user_id = ? AND revoked_ms IS NULL AND id != ?', [Date.now(), userId, exceptHash]);
  dropCache((key, entry) => Number(entry.row?.user_id) === Number(userId) && key !== exceptHash);
}

async function setSessionFlags(sid, { restricted, mfa } = {}) {
  const sets = [];
  const params = [];
  if (restricted !== undefined) { sets.push('restricted = ?'); params.push(restricted ? 1 : 0); }
  if (mfa !== undefined) { sets.push('mfa = ?'); params.push(mfa ? 1 : 0); }
  if (!sets.length) return;
  params.push(hashSid(sid));
  await db().run(`UPDATE user_sessions SET ${sets.join(', ')} WHERE id = ?`, params);
  sessionCache.delete(hashSid(sid));
}

async function loadSession(sidHash) {
  const cached = sessionCache.get(sidHash);
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.row;
  // 1.5.17: admin mode sessions also load the linked user and its session.
  const row = await db().get(`SELECT s.*, u.email AS user_email, u.role AS user_role, u.admin_of_user_id AS admin_of_user_id,
      o.role AS owner_role, o.admin_mode_allowed AS owner_allowed, o.mfa_enabled AS owner_mfa, o.oidc_sub AS owner_oidc,
      ps.revoked_ms AS parent_revoked_ms, ps.expires_ms AS parent_expires_ms, ps.user_id AS parent_user_id
    FROM user_sessions s JOIN users u ON u.id = s.user_id
    LEFT JOIN users o ON o.id = u.admin_of_user_id
    LEFT JOIN user_sessions ps ON ps.id = s.parent_sid
    WHERE s.id = ?`, [sidHash]);
  sessionCache.set(sidHash, { at: Date.now(), row: row || null });
  if (sessionCache.size > 5000) sessionCache.clear();
  return row || null;
}

/**
 * 1.5.17: an admin mode session is only valid while the user's own session is
 * alive, the administrator still allows the admin mode for this user and the
 * user still has a second factor or Pocket ID.
 */
function adminModeSessionValid(session, now = Date.now()) {
  if (!session?.admin_of_user_id) return true;
  if (!adminModeEnabled()) return false;
  if (!session.parent_sid || session.parent_revoked_ms || !session.parent_expires_ms || now > Number(session.parent_expires_ms)) return false;
  if (Number(session.parent_user_id) !== Number(session.admin_of_user_id)) return false;
  if (session.owner_role !== 'user' || Number(session.owner_allowed) !== 1) return false;
  return Number(session.owner_mfa) === 1 || !!session.owner_oidc;
}

function adminModeEnabled() {
  return String(process.env.ADMIN_MODE || '1').trim() !== '0';
}

function headerContext(req) {
  const value = String(req.headers['x-portal-context'] || '').trim().toLowerCase();
  return value === 'admin' || value === 'user' ? value : '';
}

// Requests without the header (images, downloads, links) come from the admin
// tab when the page they were loaded from is the administration (/admin).
function refererIsAdmin(req) {
  try {
    const ref = new URL(String(req.headers.referer || ''));
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    // compare host names only: nginx passes $host without the port
    const hostname = host.replace(/^\[|\](:\d+)?$/g, '').replace(/:\d+$/, '').toLowerCase();
    return (!hostname || ref.hostname.toLowerCase() === hostname) && (ref.pathname === '/admin' || ref.pathname.startsWith('/admin/'));
  } catch (_) { return false; }
}

/**
 * 1.5.17: which credential a request uses. Bearer tokens win. A request with
 * "X-Portal-Context: admin" uses the admin mode cookie, "user" the normal
 * cookie; without the header the admin cookie is used only for requests from
 * the administration page.
 */
function selectCredential(req) {
  const bearer = bearerToken(req.headers.authorization);
  if (bearer) return { token: bearer, via: 'bearer', cookieName: '' };
  const context = headerContext(req);
  const adminToken = readCookie(req, ADMIN_COOKIE);
  if (context === 'admin') return { token: adminToken, via: 'cookie', cookieName: ADMIN_COOKIE, adminContext: true };
  if (!context && adminToken && refererIsAdmin(req)) return { token: adminToken, via: 'cookie', cookieName: ADMIN_COOKIE, adminContext: true };
  return { token: readCookie(req, SESSION_COOKIE), via: 'cookie', cookieName: SESSION_COOKIE, adminContext: false };
}

/** Session id from the cookie/Bearer token without further checks (logout). */
function readSessionSid(req) {
  const token = selectCredential(req).token;
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'], ignoreExpiration: true });
    return decoded.purpose ? null : (decoded.sid || null);
  } catch (_) { return null; }
}

/**
 * 1.4.197: checks a session token outside the HTTP middleware (WebSocket upgrade).
 * Returns { userId, sidHash } for a live session, otherwise null.
 */
async function verifySessionToken(token) {
  if (!token) return null;
  let decoded;
  try { decoded = jwt.verify(String(token), JWT_SECRET, { algorithms: ['HS256'] }); } catch (_) { return null; }
  if (decoded.purpose || !decoded.sid) return null;
  const sidHash = hashSid(decoded.sid);
  const session = await loadSession(sidHash);
  const now = Date.now();
  if (!session || session.revoked_ms || Number(session.user_id) !== Number(decoded.id)
    || now > Number(session.expires_ms) || now - Number(session.last_seen_ms) > IDLE_MS) return null;
  if (!adminModeSessionValid(session, now)) return null;
  return { userId: Number(session.user_id), sidHash };
}

function unauthorized(res, message = ERROR_MESSAGES.INVALID_TOKEN) {
  return res.status(HTTP_STATUS.UNAUTHORIZED).json({ error: 'Invalid token', message });
}

/**
 * Authentication middleware - verifies the session (cookie or Bearer token).
 */
async function authMiddleware(req, res, next) {
  try {
    const credential = selectCredential(req);
    const token = credential.token;
    const cookieToken = credential.via === 'cookie' ? token : '';
    if (!token) {
      if (credential.adminContext) return unauthorized(res, 'The admin mode has ended. Open it again from your account menu.');
      return res.status(HTTP_STATUS.UNAUTHORIZED).json({ error: 'No token provided', message: ERROR_MESSAGES.UNAUTHORIZED });
    }
    let decoded;
    try { decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] }); }
    catch (_) { return unauthorized(res); }
    // Purpose-bound tokens (password reset, MFA step) and pre-1.4 tokens without a session are not accepted.
    if (decoded.purpose || !decoded.sid) return unauthorized(res);

    // CSRF: a browser sends the cookie automatically, a custom header it cannot.
    if (cookieToken && !['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers['x-portal-request'] !== '1') {
      return res.status(HTTP_STATUS.FORBIDDEN).json({ error: 'Forbidden', message: 'Request blocked (missing request header)' });
    }

    const sidHash = hashSid(decoded.sid);
    const session = await loadSession(sidHash);
    const now = Date.now();
    if (!session || session.revoked_ms || Number(session.user_id) !== Number(decoded.id)
      || now > Number(session.expires_ms) || now - Number(session.last_seen_ms) > IDLE_MS) {
      return unauthorized(res, 'Your session has ended. Please sign in again.');
    }
    // 1.5.17: admin mode accounts only work through the admin mode cookie.
    if (session.admin_of_user_id && (credential.cookieName !== ADMIN_COOKIE || !adminModeSessionValid(session, now))) {
      return unauthorized(res, 'The admin mode has ended. Open it again from your account menu.');
    }
    if (Number(session.restricted) === 1) {
      const path = String(req.originalUrl || '').split('?')[0];
      if (!RESTRICTED_ALLOWED.some((prefix) => path.startsWith(prefix))) {
        return res.status(HTTP_STATUS.FORBIDDEN).json({ error: 'Forbidden', code: 'MFA_SETUP_REQUIRED', message: 'Two-factor authentication must be set up first' });
      }
    }
    if (now - Number(session.last_seen_ms) > TOUCH_MS) {
      session.last_seen_ms = now;
      db().run('UPDATE user_sessions SET last_seen_ms = ?, ip = ? WHERE id = ?', [now, clientIp(req), sidHash]).catch(() => {});
    }
    req.user = { id: session.user_id, email: session.user_email, role: session.user_role, sid: decoded.sid, restricted: Number(session.restricted) === 1,
      mfaSession: Number(session.mfa) === 1, adminModeOf: session.admin_of_user_id ? Number(session.admin_of_user_id) : null };
    req.authVia = cookieToken ? 'cookie' : 'bearer';
    req.authCookie = credential.cookieName || '';
    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Admin-only middleware
 */
function adminMiddleware(req, res, next) {
  authMiddleware(req, res, (error) => {
    if (error) return next(error);
    if (req.user.role !== ROLES.ADMIN) {
      return res.status(HTTP_STATUS.FORBIDDEN).json({
        error: 'Access denied',
        message: ERROR_MESSAGES.FORBIDDEN
      });
    }
    next();
  });
}

/** Short-lived token between password and second factor (no session). */
function generateMfaToken(user) {
  return jwt.sign({ id: user.id, purpose: 'mfa-login', n: crypto.randomBytes(8).toString('hex') }, JWT_SECRET, { expiresIn: '5m', algorithm: 'HS256' });
}

function verifyMfaToken(token) {
  const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
  if (decoded.purpose !== 'mfa-login') throw new Error('Invalid token purpose');
  return decoded;
}

function passwordFingerprint(passwordHash) {
  return crypto.createHash('sha256').update(`pw:${passwordHash || ''}`).digest('hex').slice(0, 16);
}

/**
 * Short-lived, purpose-bound password reset token (1 hour). 1.4.0: it carries
 * a fingerprint of the current password hash, so it works only once.
 */
function generateResetToken(userId, email, passwordHash = '') {
  return jwt.sign(
    { id: userId, email, purpose: 'password-reset', ph: passwordFingerprint(passwordHash) },
    JWT_SECRET,
    { expiresIn: '1h', algorithm: 'HS256' }
  );
}

function verifyResetToken(token) {
  const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
  if (decoded.purpose !== 'password-reset') throw new Error('Invalid token purpose');
  return decoded;
}

/**
 * 1.4.161: invitation link for a new user (7 days). Bound to the current (random) password
 * hash, so it works only once and becomes invalid when the admin sets a password.
 */
const INVITE_DAYS = 7;
function generateInviteToken(userId, email, passwordHash = '') {
  return jwt.sign(
    { id: userId, email, purpose: 'invite', ph: passwordFingerprint(passwordHash) },
    JWT_SECRET,
    { expiresIn: `${INVITE_DAYS}d`, algorithm: 'HS256' }
  );
}

function verifyInviteToken(token) {
  const decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
  if (decoded.purpose !== 'invite') throw new Error('Invalid token purpose');
  return decoded;
}

/** Legacy helper (pre-1.4); kept for callers outside the login flow. */
function generateToken(userId, email, role) {
  return jwt.sign({ id: userId, email, role, purpose: 'legacy' }, JWT_SECRET, { expiresIn: '5m', algorithm: 'HS256' });
}

/** 1.4.186: short-lived signed values (OIDC login state); `purpose` keeps them apart from session tokens. */
function signPurposeToken(payload, purpose, expiresIn = '10m') {
  return jwt.sign({ ...payload, purpose }, JWT_SECRET, { expiresIn, algorithm: 'HS256' });
}
function verifyPurposeToken(token, purpose) {
  const data = jwt.verify(String(token || ''), JWT_SECRET, { algorithms: ['HS256'] });
  if (data.purpose !== purpose) throw new Error('Wrong token purpose');
  return data;
}

module.exports = {
  SESSION_IDLE_MS: IDLE_MS,
  verifySessionToken,
  signPurposeToken,
  verifyPurposeToken,
  isSecureRequest,
  readCookie,
  authMiddleware,
  adminMiddleware,
  generateToken,
  generateResetToken,
  verifyResetToken,
  generateInviteToken,
  verifyInviteToken,
  INVITE_DAYS,
  generateMfaToken,
  verifyMfaToken,
  passwordFingerprint,
  ensureSessionSchema,
  createSession,
  setSessionCookie,
  clearSessionCookie,
  revokeUserSessions,
  revokeSessionByHash,
  setSessionFlags,
  hashSid,
  clientIp,
  readSessionSid,
  selectCredential,
  adminModeEnabled,
  SESSION_COOKIE,
  ADMIN_COOKIE
};
