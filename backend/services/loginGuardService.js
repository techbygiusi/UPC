/**
 * 1.4.0: persistent brute-force protection for logins and second factors.
 * Counters per account+IP (5 failures → 15 min), per IP (30 → 30 min) and per
 * account across all IPs (25 → 10 min). Survives backend restarts.
 */
const { get, run } = require('../config/database');

const RULES = {
  pair: { max: 5, lockMs: 15 * 60 * 1000 },
  ip: { max: 30, lockMs: 30 * 60 * 1000 },
  account: { max: 25, lockMs: 10 * 60 * 1000 }
};
const WINDOW_MS = 30 * 60 * 1000;

async function ensureSchema() {
  await run(`CREATE TABLE IF NOT EXISTS login_guard (
    key TEXT PRIMARY KEY, failures INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0, updated_ms INTEGER NOT NULL DEFAULT 0
  )`);
  await run('DELETE FROM login_guard WHERE updated_ms < ? AND locked_until < ?', [Date.now() - 86400000, Date.now()]).catch(() => {});
}

function keys(account, ip) {
  const a = String(account || '').toLowerCase().slice(0, 200);
  const i = String(ip || 'unknown').slice(0, 64);
  return [['pair', `pair:${a}|${i}`], ['ip', `ip:${i}`], ['account', `acct:${a}`]];
}

/** Throws-free check: returns the remaining lock in ms (0 = allowed). */
async function lockedFor(account, ip) {
  const now = Date.now();
  let wait = 0;
  for (const [, key] of keys(account, ip)) {
    const row = await get('SELECT locked_until FROM login_guard WHERE key = ?', [key]).catch(() => null);
    if (row && Number(row.locked_until) > now) wait = Math.max(wait, Number(row.locked_until) - now);
  }
  return wait;
}

async function registerFailure(account, ip) {
  const now = Date.now();
  for (const [rule, key] of keys(account, ip)) {
    const row = await get('SELECT failures, updated_ms FROM login_guard WHERE key = ?', [key]).catch(() => null);
    let failures = row && now - Number(row.updated_ms) < WINDOW_MS ? Number(row.failures) + 1 : 1;
    let lockedUntil = 0;
    if (failures >= RULES[rule].max) { lockedUntil = now + RULES[rule].lockMs; failures = 0; }
    await run(`INSERT INTO login_guard (key, failures, locked_until, updated_ms) VALUES (?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET failures = excluded.failures, locked_until = MAX(login_guard.locked_until, excluded.locked_until), updated_ms = excluded.updated_ms`,
    [key, failures, lockedUntil, now]).catch(() => {});
  }
}

async function clearSuccess(account, ip) {
  const [[, pairKey], , [, accountKey]] = keys(account, ip);
  await run('DELETE FROM login_guard WHERE key IN (?, ?)', [pairKey, accountKey]).catch(() => {});
}

module.exports = { ensureSchema, lockedFor, registerFailure, clearSuccess };
