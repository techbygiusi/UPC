// 1.5.149: several addresses per server. The list on the server page ("Addresses") is made of the server's
// Pangolin publications (http, automatic) and addresses that users add by hand. The starred address is the one
// the "Open" button takes; it is stored in resources.manual_public_url, so older versions keep opening it.
const { get, run, all } = require('../config/database');
const { trimTrailingSlashes } = require('../utils/safeText');

let schemaReady = null;

function normalizeUrl(value) {
  return trimTrailingSlashes(String(value || '').trim()).toLowerCase();
}

async function createSchema() {
  const existing = await get(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'resource_addresses'`);
  await run(`CREATE TABLE IF NOT EXISTS resource_addresses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    resource_id INTEGER NOT NULL,
    url TEXT NOT NULL,
    label TEXT,
    created_by INTEGER,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);
  await run('CREATE INDEX IF NOT EXISTS idx_resource_addresses_resource ON resource_addresses(resource_id)');
  if (existing) {
    // addresses of servers that were removed from the portal
    await run('DELETE FROM resource_addresses WHERE resource_id NOT IN (SELECT id FROM resources)').catch(() => {});
    return;
  }
  // First start with the table: a website link set by hand before becomes the first own address,
  // unless it is the address of a Pangolin publication (then it already shows up as such).
  const rows = await all(`SELECT r.id, r.manual_public_url AS url FROM resources r
    WHERE COALESCE(r.manual_public_url, '') <> ''`);
  for (const row of rows) {
    const pubs = await all('SELECT public_url FROM resource_publications WHERE resource_id = ?', [row.id]).catch(() => []);
    if (pubs.some((pub) => normalizeUrl(pub.public_url) === normalizeUrl(row.url))) continue;
    await run('INSERT INTO resource_addresses (resource_id, url, label) VALUES (?, ?, ?)', [row.id, row.url, '']);
  }
}

function ensureSchema() {
  if (!schemaReady) schemaReady = createSchema().catch((error) => { schemaReady = null; throw error; });
  return schemaReady;
}

async function manualAddressesFor(resourceIds) {
  const ids = (resourceIds || []).filter(Boolean);
  if (!ids.length) return {};
  await ensureSchema();
  const rows = await all(
    `SELECT id, resource_id, url, label, created_at FROM resource_addresses WHERE resource_id IN (${ids.map(() => '?').join(',')}) ORDER BY id ASC`,
    ids
  );
  return rows.reduce((acc, row) => {
    const key = String(row.resource_id);
    (acc[key] = acc[key] || []).push({ id: row.id, url: row.url, label: row.label || '', createdAt: row.created_at });
    return acc;
  }, {});
}

// Builds the list for one resource: Pangolin http publications first, then own addresses.
function buildAddressList(publications, manual, starredUrl) {
  const list = [];
  const seen = new Set();
  for (const pub of publications || []) {
    if (pub.protocol !== 'http' || !pub.publicUrl) continue;
    const key = normalizeUrl(pub.publicUrl);
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({
      key: `pangolin:${pub.id}`,
      source: 'pangolin',
      publicationId: pub.id,
      url: pub.publicUrl,
      label: pub.subdomain || '',
      targetPort: pub.targetPort || null,
      targetMethod: pub.targetMethod || '',
      status: pub.status || 'active'
    });
  }
  for (const item of manual || []) {
    const key = normalizeUrl(item.url);
    if (seen.has(key)) continue;
    seen.add(key);
    list.push({ key: `manual:${item.id}`, source: 'manual', id: item.id, url: item.url, label: item.label || '' });
  }
  const wanted = normalizeUrl(starredUrl);
  let open = wanted ? list.find((item) => normalizeUrl(item.url) === wanted) : null;
  if (!open) open = list[0] || null;
  return {
    addresses: list.map((item) => ({ ...item, starred: !!open && item.key === open.key })),
    openUrl: open ? open.url : ''
  };
}

async function addAddress(resourceId, url, label, userId) {
  await ensureSchema();
  const existing = await all('SELECT id, url FROM resource_addresses WHERE resource_id = ?', [resourceId]);
  const found = existing.find((row) => normalizeUrl(row.url) === normalizeUrl(url));
  if (found) return found.id;
  const result = await run(
    'INSERT INTO resource_addresses (resource_id, url, label, created_by) VALUES (?, ?, ?, ?)',
    [resourceId, url, String(label || '').trim().slice(0, 80), userId || null]
  );
  return result?.lastID || result?.lastInsertRowid || null;
}

async function removeAddress(resourceId, addressId) {
  await ensureSchema();
  const row = await get('SELECT id, url FROM resource_addresses WHERE id = ? AND resource_id = ?', [addressId, resourceId]);
  if (!row) return null;
  await run('DELETE FROM resource_addresses WHERE id = ? AND resource_id = ?', [addressId, resourceId]);
  // the star moves to the first remaining address
  await run(
    `UPDATE resources SET manual_public_url = '', updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND LOWER(RTRIM(COALESCE(manual_public_url, ''), '/')) = ?`,
    [resourceId, normalizeUrl(row.url)]
  );
  return row;
}

// Pangolin changed the address of a publication: a star on the old address follows it.
async function followRenamedUrl(resourceId, oldUrl, newUrl) {
  if (!resourceId || !oldUrl || !newUrl) return;
  await run(
    `UPDATE resources SET manual_public_url = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND LOWER(RTRIM(COALESCE(manual_public_url, ''), '/')) = ?`,
    [newUrl, resourceId, normalizeUrl(oldUrl)]
  );
}

module.exports = {
  ensureSchema,
  manualAddressesFor,
  buildAddressList,
  addAddress,
  removeAddress,
  followRenamedUrl,
  normalizeUrl
};
