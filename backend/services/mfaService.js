/**
 * 1.4.0: two-factor authentication with authenticator apps (TOTP, RFC 6238:
 * HMAC-SHA1, 30 s, 6 digits) and one-time recovery codes. No external library.
 */
const crypto = require('crypto');
const { get, run } = require('../config/database');
const { encrypt, decrypt } = require('./cryptoService');

const ISSUER = process.env.MFA_ISSUER || 'UPC';
const POLICY_KEY = 'security_policy';
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buffer) {
  let bits = 0; let value = 0; let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { output += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) output += ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

function base32Decode(text) {
  const clean = String(text || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0; let value = 0; const bytes = [];
  for (const char of clean) {
    value = (value << 5) | ALPHABET.indexOf(char); bits += 5;
    if (bits >= 8) { bytes.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(bytes);
}

function hotp(secret, counter) {
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', secret).update(buffer).digest();
  const offset = hmac[hmac.length - 1] & 15;
  const code = ((hmac[offset] & 127) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(code % 1000000).padStart(6, '0');
}

/** Returns the matching time step (±1 step) or 0. Codes of an already used step are rejected. */
function verifyTotp(secretBase32, code, lastStep = 0) {
  const clean = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean)) return 0;
  const secret = base32Decode(secretBase32);
  const now = Math.floor(Date.now() / 30000);
  for (const step of [now - 1, now, now + 1]) {
    if (step <= Number(lastStep || 0)) continue;
    const expected = hotp(secret, step);
    if (crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(clean))) return step;
  }
  return 0;
}

function newSecret() { return base32Encode(crypto.randomBytes(20)); }

function otpauthUrl(secretBase32, email) {
  const label = encodeURIComponent(`${ISSUER}:${email}`);
  return `otpauth://totp/${label}?secret=${secretBase32}&issuer=${encodeURIComponent(ISSUER)}&algorithm=SHA1&digits=6&period=30`;
}

function hashCode(code) { return crypto.createHash('sha256').update(`rc:${String(code).replace(/[^A-Za-z0-9]/g, '').toUpperCase()}`).digest('hex'); }

function newRecoveryCodes(count = 10) {
  const codes = [];
  for (let i = 0; i < count; i += 1) {
    const raw = base32Encode(crypto.randomBytes(7)).slice(0, 10);
    codes.push(`${raw.slice(0, 5)}-${raw.slice(5)}`);
  }
  return codes;
}

async function getPolicy() {
  const row = await get('SELECT value FROM settings WHERE key = ?', [POLICY_KEY]).catch(() => null);
  let parsed = {};
  try { parsed = JSON.parse(row?.value || '{}') || {}; } catch (_) { parsed = {}; }
  return { mfaAdmins: !!parsed.mfaAdmins, mfaUsers: !!parsed.mfaUsers, loginAlerts: parsed.loginAlerts !== false };
}

async function savePolicy(input = {}) {
  const current = await getPolicy();
  const next = {
    mfaAdmins: input.mfaAdmins === undefined ? current.mfaAdmins : !!input.mfaAdmins,
    mfaUsers: input.mfaUsers === undefined ? current.mfaUsers : !!input.mfaUsers,
    loginAlerts: input.loginAlerts === undefined ? current.loginAlerts : !!input.loginAlerts
  };
  await run(`INSERT INTO settings (key, value, created_at, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`, [POLICY_KEY, JSON.stringify(next)]);
  return next;
}

function mfaRequiredFor(user, policy) {
  return user?.role === 'admin' ? policy.mfaAdmins : policy.mfaUsers;
}

/** Checks a TOTP code or a recovery code; consumes it on success. */
async function verifyUserSecondFactor(userId, code) {
  const user = await get('SELECT id, mfa_enabled, mfa_secret_encrypted, mfa_recovery_json, mfa_last_step FROM users WHERE id = ?', [userId]);
  if (!user || Number(user.mfa_enabled) !== 1 || !user.mfa_secret_encrypted) return { ok: false };
  const text = String(code || '').trim();
  if (/^\d{3}\s?\d{3}$/.test(text)) {
    const step = verifyTotp(decrypt(user.mfa_secret_encrypted), text, user.mfa_last_step);
    if (!step) return { ok: false };
    const updated = await run('UPDATE users SET mfa_last_step = ? WHERE id = ? AND COALESCE(mfa_last_step, 0) < ?', [step, userId, step]);
    return { ok: updated.changes > 0, method: 'totp' };
  }
  let codes = [];
  try { codes = JSON.parse(user.mfa_recovery_json || '[]') || []; } catch (_) { codes = []; }
  const hashed = hashCode(text);
  if (!codes.includes(hashed)) return { ok: false };
  const remaining = codes.filter((item) => item !== hashed);
  await run('UPDATE users SET mfa_recovery_json = ? WHERE id = ?', [JSON.stringify(remaining), userId]);
  return { ok: true, method: 'recovery', remaining: remaining.length };
}

async function startSetup(userId, email) {
  const secret = newSecret();
  await run('UPDATE users SET mfa_pending_encrypted = ? WHERE id = ?', [encrypt(secret), userId]);
  return { secret, otpauthUrl: otpauthUrl(secret, email) };
}

async function finishSetup(userId, code) {
  const user = await get('SELECT mfa_pending_encrypted FROM users WHERE id = ?', [userId]);
  if (!user?.mfa_pending_encrypted) return { ok: false, reason: 'no-setup' };
  const secret = decrypt(user.mfa_pending_encrypted);
  const step = verifyTotp(secret, code, 0);
  if (!step) return { ok: false, reason: 'code' };
  const codes = newRecoveryCodes();
  await run(`UPDATE users SET mfa_enabled = 1, mfa_secret_encrypted = ?, mfa_pending_encrypted = NULL, mfa_recovery_json = ?,
    mfa_last_step = ?, mfa_enabled_at = CURRENT_TIMESTAMP WHERE id = ?`, [encrypt(secret), JSON.stringify(codes.map(hashCode)), step, userId]);
  return { ok: true, recoveryCodes: codes };
}

async function regenerateRecoveryCodes(userId) {
  const codes = newRecoveryCodes();
  await run('UPDATE users SET mfa_recovery_json = ? WHERE id = ?', [JSON.stringify(codes.map(hashCode)), userId]);
  return codes;
}

async function disable(userId) {
  await run(`UPDATE users SET mfa_enabled = 0, mfa_secret_encrypted = NULL, mfa_pending_encrypted = NULL,
    mfa_recovery_json = NULL, mfa_last_step = 0, mfa_enabled_at = NULL WHERE id = ?`, [userId]);
}

async function status(userId) {
  const user = await get('SELECT role, mfa_enabled, mfa_recovery_json, mfa_enabled_at FROM users WHERE id = ?', [userId]);
  let left = 0;
  try { left = (JSON.parse(user?.mfa_recovery_json || '[]') || []).length; } catch (_) { left = 0; }
  const policy = await getPolicy();
  return { enabled: Number(user?.mfa_enabled) === 1, required: mfaRequiredFor(user, policy), recoveryCodesLeft: left, enabledAt: user?.mfa_enabled_at || null };
}

module.exports = {
  verifyTotp, base32Encode, base32Decode, hotp, getPolicy, savePolicy, mfaRequiredFor, verifyUserSecondFactor,
  startSetup, finishSetup, regenerateRecoveryCodes, disable, status
};
