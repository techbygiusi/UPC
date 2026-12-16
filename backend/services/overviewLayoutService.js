// 1.5.56: own overview layout per account and view ("user" = user view, "admin" = administration).
// Stored on the server (settings table), so it is the same in every browser. A fixed grid of
// 12 columns; modules are placed with x, y, w, h. Unknown module types are kept out by the
// frontend registry; here only the shape is checked.
const { get, run } = require('../config/database');

const COLUMNS = 12;
const MAX_ROWS = 80;
const MAX_MODULES = 40;
const key = (userId, scope) => `overview_layout_v1:${Number(userId)}:${scope === 'admin' ? 'admin' : 'user'}`;
const int = (value, min, max) => Math.min(Math.max(Math.round(Number(value) || 0), min), max);

function normalizeLayout(input) {
  const list = Array.isArray(input?.modules) ? input.modules : [];
  const seen = new Set();
  const modules = [];
  for (const item of list.slice(0, MAX_MODULES)) {
    const type = String(item?.type || '').trim();
    if (!/^[a-z0-9-]{1,40}$/.test(type) || seen.has(type)) continue;
    seen.add(type);
    const w = int(item.w, 1, COLUMNS);
    const h = int(item.h, 1, 8);
    modules.push({ type, x: int(item.x, 0, COLUMNS - w), y: int(item.y, 0, MAX_ROWS), w, h });
  }
  // 1.5.97: revision of the standard layout the user saw when saving (new standard modules are added once)
  const revision = int(input?.revision, 0, 1000);
  // 1.5.100: standard modules the user switched off (modules that appear later are added unless listed here)
  const removed = [...new Set((Array.isArray(input?.removed) ? input.removed : []).map((type) => String(type || '').trim()).filter((type) => /^[a-z0-9-]{1,40}$/.test(type)))].slice(0, MAX_MODULES);
  return { version: 1, ...(revision ? { revision } : {}), ...(removed.length ? { removed } : {}), modules };
}

async function getOverviewLayout(userId, scope) {
  const row = await get('SELECT value FROM settings WHERE key = ?', [key(userId, scope)]).catch(() => null);
  if (!row?.value) return null;
  try { return normalizeLayout(JSON.parse(row.value)); } catch (_) { return null; }
}

async function saveOverviewLayout(userId, scope, input) {
  if (input === null || input?.reset === true) {
    await run('DELETE FROM settings WHERE key = ?', [key(userId, scope)]);
    return null;
  }
  const layout = normalizeLayout(input);
  await run(`INSERT INTO settings (key, value, created_at, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`, [key(userId, scope), JSON.stringify(layout)]);
  return layout;
}

module.exports = { getOverviewLayout, saveOverviewLayout, normalizeLayout };
