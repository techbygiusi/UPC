/**
 * 1.5.69: Racks. Every account plans its own racks: a rack has a height in U and a front
 * and a rear side; components from a fixed catalog (servers, switches, UPS, …) sit on a
 * height unit and hold one or more devices (cluster, node, server or an own object).
 * The layout is stored as JSON per rack and checked here (inside the rack, no overlaps).
 * RACKS=0 switches the feature off for everyone; each account turns it on in its settings.
 */
const { get, run, all } = require('../config/database');
const { AppError } = require('../middleware/errorHandler');

const COMPONENTS = [
  ['server-1u', 'compute', 1, 1], ['server-2u', 'compute', 2, 1], ['server-3u', 'compute', 3, 1], ['server-4u', 'compute', 4, 1],
  ['pc2-1u', 'compute', 1, 2], ['pc2-2u', 'compute', 2, 2], ['pc3-1u', 'compute', 1, 3], ['pc3-2u', 'compute', 2, 3],
  ['router-1u', 'network', 1, 1], ['router-2u', 'network', 2, 1], ['switch-1u', 'network', 1, 1], ['switch-2u', 'network', 2, 1],
  ['patch-1u', 'network', 1, 1], ['patch-2u', 'network', 2, 1], ['cable-1u', 'network', 1, 0],
  ['ups-1u', 'power', 1, 1], ['ups-2u', 'power', 2, 1], ['ups-3u', 'power', 3, 1], ['ups-4u', 'power', 4, 1],
  ['pdu-1u', 'power', 1, 1], ['pdu-2u', 'power', 2, 1], ['pdu-3u', 'power', 3, 1],
  ['kvm-1u', 'management', 1, 1], ['kvm-2u', 'management', 2, 1],
  // 1.5.78: shelves hold devices that are not rack mounted; full depth is a switch like on a server
  ['shelf-1u', 'shelf', 1, 2], ['shelf-2u', 'shelf', 2, 2],
  ['blank-1u', 'filler', 1, 0], ['blank-2u', 'filler', 2, 0], ['blank-3u', 'filler', 3, 0], ['blank-4u', 'filler', 4, 0]
].map(([kind, category, size, slots]) => ({ kind, category, size, slots }));
const BY_KIND = new Map(COMPONENTS.map((item) => [item.kind, item]));
// 1.5.78: these components may take the full depth; then the same units on the other side are blocked
const FULL_DEPTH = /^(server|shelf|pc2|pc3|router|ups|kvm)-/;
// 1.5.124: the half and full 1U shelves of 1.5.122 are one shelf with the full depth switch.
// Saved racks (and pages still open during the update) may contain the old kinds.
const OLD_SHELVES = { 'shelfh-1u': false, 'shelff-1u': true };
function upgradeItem(item) {
  if (!item || !Object.hasOwn(OLD_SHELVES, item.kind)) return item;
  return { ...item, kind: 'shelf-1u', fullDepth: OLD_SHELVES[item.kind] };
}
const DEVICE_TYPES = new Set(['cluster', 'node', 'resource', 'custom']);
// 1.5.74: switches, patch panels (1.5.75), PDUs and UPS can have several connected devices (other components of the rack too)
const LINK_TYPES = new Set(['item', 'cluster', 'node', 'resource', 'custom']);
const LINKABLE = /^(switch|patch|pdu|ups)-/; // 1.5.75: patch panels too
const MAX_LINKS = 96;

let ready = null;
function ensureTable() {
  if (!ready) {
    ready = (async () => {
      await run(`CREATE TABLE IF NOT EXISTS racks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        height_u INTEGER NOT NULL DEFAULT 42,
        location TEXT,
        layout_json TEXT NOT NULL DEFAULT '[]',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )`);
      await run('CREATE INDEX IF NOT EXISTS idx_racks_user ON racks(user_id)');
    })().catch((error) => { ready = null; throw error; });
  }
  return ready;
}

function enabled() {
  return String(process.env.RACKS ?? '1').trim() !== '0';
}

const bad = (message, status = 400) => new AppError(message, status);
const text = (value, max) => String(value ?? '').trim().slice(0, max);

function cleanDevice(device, types = DEVICE_TYPES) {
  if (!device || typeof device !== 'object') return null;
  const type = String(device.type || '');
  if (!types.has(type)) return null;
  const ref = text(device.ref, 120);
  const name = text(device.name, 80);
  if (type === 'custom' ? !name : !ref) return null;
  return { type, ref: type === 'custom' ? '' : ref, name };
}

/** Checks and cleans a layout: [{ id, kind, side, position, label, note, devices }]. */
function cleanLayout(items, heightU) {
  if (!Array.isArray(items)) throw bad('Invalid rack layout');
  if (items.length > 400) throw bad('Too many components');
  const used = { front: new Map(), rear: new Map() };
  return items.map(upgradeItem).map((raw, index) => {
    const component = BY_KIND.get(String(raw?.kind || ''));
    if (!component) throw bad('Unknown component');
    const side = raw.side === 'rear' ? 'rear' : 'front';
    const position = Number(raw.position);
    if (!Number.isInteger(position) || position < 1 || position + component.size - 1 > heightU) throw bad('A component does not fit into the rack');
    const fullDepth = FULL_DEPTH.test(component.kind) && raw.fullDepth === true;
    const sides = fullDepth ? ['front', 'rear'] : [side];
    for (let u = position; u < position + component.size; u += 1) {
      sides.forEach((taken) => {
        if (used[taken].has(u)) throw bad(`Height unit ${u} on the ${taken} is used twice`);
        used[taken].set(u, index);
      });
    }
    const devices = Array.isArray(raw.devices) ? raw.devices.slice(0, component.slots).map((device) => cleanDevice(device)) : [];
    while (devices.length < component.slots) devices.push(null);
    return {
      id: text(raw.id, 40) || `c${Date.now().toString(36)}${index}`,
      kind: component.kind,
      side,
      position,
      fullDepth,
      label: text(raw.label, 80),
      note: text(raw.note, 300),
      devices,
      links: LINKABLE.test(component.kind) && Array.isArray(raw.links)
        ? raw.links.slice(0, MAX_LINKS).map((link) => cleanDevice(link, LINK_TYPES)).filter(Boolean)
        : []
    };
  });
}

function present(row) {
  let layout = [];
  try { layout = JSON.parse(row.layout_json || '[]'); } catch (_) { layout = []; }
  if (Array.isArray(layout)) layout = layout.map(upgradeItem);
  return { id: row.id, name: row.name, heightU: row.height_u, location: row.location || '', items: layout, updatedAt: row.updated_at };
}

async function list(userId) {
  await ensureTable();
  return (await all('SELECT * FROM racks WHERE user_id = ? ORDER BY name COLLATE NOCASE, id', [userId])).map(present);
}

function cleanHeight(value) {
  const height = Number(value);
  if (!Number.isInteger(height) || height < 4 || height > 60) throw bad('The rack height must be between 4 and 60 U');
  return height;
}

async function create(userId, body = {}) {
  await ensureTable();
  const name = text(body.name, 80);
  if (!name) throw bad('Please enter a name for the rack');
  const count = await get('SELECT COUNT(*) AS n FROM racks WHERE user_id = ?', [userId]);
  if (Number(count?.n || 0) >= 50) throw bad('At most 50 racks per account');
  const height = cleanHeight(body.heightU ?? 42);
  const result = await run('INSERT INTO racks (user_id, name, height_u, location, layout_json) VALUES (?, ?, ?, ?, ?)', [userId, name, height, text(body.location, 120), '[]']);
  return present(await get('SELECT * FROM racks WHERE id = ?', [result.lastID]));
}

async function update(userId, id, body = {}) {
  await ensureTable();
  const row = await get('SELECT * FROM racks WHERE id = ? AND user_id = ?', [id, userId]);
  if (!row) throw bad('Rack not found', 404);
  const name = body.name !== undefined ? text(body.name, 80) : row.name;
  if (!name) throw bad('Please enter a name for the rack');
  const height = body.heightU !== undefined ? cleanHeight(body.heightU) : row.height_u;
  const items = body.items !== undefined ? body.items : JSON.parse(row.layout_json || '[]');
  const layout = cleanLayout(items, height);
  await run('UPDATE racks SET name = ?, height_u = ?, location = ?, layout_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
    [name, height, body.location !== undefined ? text(body.location, 120) : row.location, JSON.stringify(layout), row.id]);
  return present(await get('SELECT * FROM racks WHERE id = ?', [row.id]));
}

async function remove(userId, id) {
  await ensureTable();
  const result = await run('DELETE FROM racks WHERE id = ? AND user_id = ?', [id, userId]);
  if (!result.changes) throw bad('Rack not found', 404);
}

module.exports = { enabled, list, create, update, remove, COMPONENTS };
