/**
 * 1.4.198: console settings per user and machine, stored in the account
 * (scaling, quality, toolbar, preferred connection) so they follow the user to
 * every browser. Only a fixed set of small values is accepted.
 */
const { get, run } = require('../config/database');

let ready = null;
function ensureTable() {
  if (!ready) {
    ready = run(`CREATE TABLE IF NOT EXISTS console_prefs (
      user_id INTEGER NOT NULL,
      resource_id INTEGER NOT NULL,
      data TEXT NOT NULL DEFAULT '{}',
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (user_id, resource_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (resource_id) REFERENCES resources(id) ON DELETE CASCADE
    )`).catch((error) => { ready = null; throw error; });
  }
  return ready;
}

const CHOICES = {
  scale: ['fit', 'actual', 'remote'],
  quality: ['auto', 'high', 'balanced', 'low'],
  connection: ['auto', 'rdp', 'vnc'],
  layout: ['de', 'us']
};
const FLAGS = ['barPinned', 'dotCursor'];

function clean(input) {
  const out = {};
  const source = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  Object.entries(CHOICES).forEach(([key, allowed]) => {
    if (allowed.includes(source[key])) out[key] = source[key];
  });
  FLAGS.forEach((key) => { if (typeof source[key] === 'boolean') out[key] = source[key]; });
  return out;
}

async function readPrefs(userId, resourceId) {
  await ensureTable();
  const row = await get('SELECT data FROM console_prefs WHERE user_id = ? AND resource_id = ?', [userId, resourceId]);
  try { return clean(JSON.parse(row?.data || '{}')); } catch (_) { return {}; }
}

async function writePrefs(userId, resourceId, patch) {
  const next = { ...(await readPrefs(userId, resourceId)), ...clean(patch) };
  await run(
    `INSERT INTO console_prefs (user_id, resource_id, data, updated_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)
     ON CONFLICT(user_id, resource_id) DO UPDATE SET data = excluded.data, updated_at = CURRENT_TIMESTAMP`,
    [userId, resourceId, JSON.stringify(next)]
  );
  return next;
}

module.exports = { readPrefs, writePrefs };
