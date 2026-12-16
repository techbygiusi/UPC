/**
 * 1.5.17: admin mode for regular users.
 *
 * An administrator can allow a regular user to open the administration
 * (users.admin_mode_allowed). The user needs a second factor or a linked
 * Pocket ID account, and the current sign-in must have used one of them.
 * The administration then opens in its own browser tab that signs in with a
 * linked admin account (users.admin_of_user_id = user id). That account has its
 * own settings (classic or desktop look, layout, theme, language) like any
 * administrator, cannot sign in on its own and only lives as long as the
 * user's session.
 *
 * Environment:
 *   ADMIN_MODE=0                    switches the admin mode off (button hidden, admin tabs end)
 *   ADMIN_MODE_REQUIRE_STRONG=0     also allows sessions that were signed in with the password only
 */
const crypto = require('crypto');
const bcryptjs = require('bcryptjs');
const { get, run } = require('../config/database');
const { AppError } = require('../middleware/errorHandler');
const { HTTP_STATUS, ROLES } = require('../config/constants');

const TICKET_PURPOSE = 'admin-mode';
const usedTickets = new Map(); // jti -> expiry ms

function auth() { return require('../middleware/auth'); }

function strongRequired() {
  return String(process.env.ADMIN_MODE_REQUIRE_STRONG || '1').trim() !== '0';
}

function shadowEmail(userId) {
  // .invalid never receives mail and can never belong to a real account.
  return `admin-mode-${Number(userId)}@admin-mode.invalid`;
}

function isShadow(user) {
  return !!(user && user.admin_of_user_id);
}

/** Why the admin mode is (not) available for this user and session. */
async function availability(reqUser) {
  if (!auth().adminModeEnabled() || !reqUser || reqUser.adminModeOf) return { available: false };
  const user = await get('SELECT id, role, admin_mode_allowed, mfa_enabled, oidc_sub FROM users WHERE id = ?', [reqUser.id]);
  if (!user || user.role !== ROLES.USER || Number(user.admin_mode_allowed) !== 1) return { available: false };
  const factor = Number(user.mfa_enabled) === 1 || !!user.oidc_sub;
  if (!factor) return { available: false, reason: 'factor' };
  return { available: true, strongSession: !!reqUser.mfaSession || !strongRequired() };
}

async function assertAvailable(reqUser) {
  const state = await availability(reqUser);
  if (!state.available) {
    throw new AppError(state.reason === 'factor'
      ? 'Set up two-factor authentication or link Pocket ID to use the admin mode'
      : 'The admin mode is not available for your account', HTTP_STATUS.FORBIDDEN);
  }
  if (!state.strongSession) {
    throw new AppError('Sign in with your second factor or Pocket ID to open the admin mode', HTTP_STATUS.FORBIDDEN);
  }
  return state;
}

/** One-time ticket (2 minutes) for the new tab; bound to the user's session. */
async function createTicket(reqUser) {
  await assertAvailable(reqUser);
  const { signPurposeToken, hashSid } = auth();
  return signPurposeToken({ uid: reqUser.id, ps: hashSid(reqUser.sid), jti: crypto.randomBytes(12).toString('hex') }, TICKET_PURPOSE, '2m');
}

function consumeTicket(ticket) {
  const { verifyPurposeToken } = auth();
  let data;
  try { data = verifyPurposeToken(ticket, TICKET_PURPOSE); }
  catch (_) { throw new AppError('The link has expired. Open the admin mode again from your account menu.', HTTP_STATUS.UNAUTHORIZED); }
  const now = Date.now();
  for (const [key, expires] of usedTickets) if (expires < now) usedTickets.delete(key);
  if (usedTickets.has(data.jti)) throw new AppError('This link was already used. Open the admin mode again from your account menu.', HTTP_STATUS.UNAUTHORIZED);
  usedTickets.set(data.jti, now + 5 * 60 * 1000);
  return data;
}

/** The linked admin account of a user; created on first use, name kept in sync. */
async function shadowFor(owner) {
  // same name as the user; the account menu of the tab says "Admin mode", the
  // audit log tells it apart by the address admin-mode-<id>@admin-mode.invalid
  const name = String(owner.name || owner.email || 'User').trim().slice(0, 120);
  const existing = await get('SELECT * FROM users WHERE admin_of_user_id = ?', [owner.id]);
  if (existing) {
    if (existing.name !== name || existing.role !== ROLES.ADMIN) {
      await run('UPDATE users SET name = ?, role = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [name, ROLES.ADMIN, existing.id]);
    }
    return { ...existing, name, role: ROLES.ADMIN };
  }
  const passwordHash = await bcryptjs.hash(crypto.randomBytes(32).toString('base64url'), 12);
  const result = await run(`INSERT INTO users (email, name, password_hash, role, preferred_language, preferred_theme, admin_of_user_id, notify_maintenance)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0)`,
  [shadowEmail(owner.id), name, passwordHash, ROLES.ADMIN, owner.preferred_language || 'en', owner.preferred_theme || 'light', owner.id]);
  return get('SELECT * FROM users WHERE id = ?', [result.lastID]);
}

/** Exchanges the ticket for the admin mode session of this browser. */
async function start(req, res, ticket) {
  const data = consumeTicket(ticket);
  const { hashSid, createSession, setSessionCookie, ADMIN_COOKIE } = auth();
  if (Number(data.uid) !== Number(req.user.id) || data.ps !== hashSid(req.user.sid) || req.authCookie !== auth().SESSION_COOKIE) {
    throw new AppError('This link belongs to another session. Open the admin mode again from your account menu.', HTTP_STATUS.FORBIDDEN);
  }
  await assertAvailable(req.user);
  const owner = await get('SELECT * FROM users WHERE id = ?', [req.user.id]);
  const shadow = await shadowFor(owner);
  const session = await createSession(shadow, req, { restricted: false, mfa: true });
  await run('UPDATE user_sessions SET parent_sid = ? WHERE public_id = ?', [hashSid(req.user.sid), session.publicId]);
  setSessionCookie(req, res, session.token, ADMIN_COOKIE);
  return { shadow, owner };
}

/** Ends all admin mode sessions of a user (admin mode switched off, user deleted, role changed). */
async function endForOwner(ownerId) {
  const shadow = await get('SELECT id FROM users WHERE admin_of_user_id = ?', [ownerId]);
  if (shadow) await auth().revokeUserSessions(shadow.id);
  return shadow;
}

async function deleteForOwner(ownerId) {
  const shadow = await endForOwner(ownerId);
  if (shadow) await run('DELETE FROM users WHERE id = ?', [shadow.id]);
}

module.exports = {
  availability,
  createTicket,
  start,
  endForOwner,
  deleteForOwner,
  isShadow,
  shadowEmail
};
