/**
 * 1.5.158: pictures (screenshots) of App Store apps.
 *
 * Up to five pictures per app, stored locally as data URLs (like the logos) and served by the
 * portal itself, so the App Store keeps working when a project site or the App Store Server is
 * offline. Own apps: the administrator uploads them in Admin › App Store. Apps of an App Store
 * Server: the sync copies the server's pictures; they never bump the recipe revision, so a new
 * picture never offers an app update.
 *
 * Way back: APP_STORE_PICTURES=0 hides the pictures in the catalog (nothing is deleted).
 */
const crypto = require('crypto');
const axios = require('axios');
const { get, run, all } = require('../config/database');
const { AppError } = require('../middleware/errorHandler');
const { HTTP_STATUS } = require('../config/constants');

const MAX_PICTURES = 5;
const MAX_BYTES = 900 * 1024;
const DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;

function picturesEnabled() {
  return !['0', 'false', 'off', 'no'].includes(String(process.env.APP_STORE_PICTURES ?? '1').trim().toLowerCase());
}
function bad(message) { return new AppError(message, HTTP_STATUS.BAD_REQUEST); }

async function ensureScreenshotSchema() {
  await run(`CREATE TABLE IF NOT EXISTS app_store_screenshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app_id INTEGER NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    data TEXT NOT NULL,
    hash TEXT NOT NULL,
    caption_en TEXT NOT NULL DEFAULT '',
    caption_de TEXT NOT NULL DEFAULT '',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (app_id) REFERENCES app_store_apps(id) ON DELETE CASCADE
  )`);
  await run('CREATE INDEX IF NOT EXISTS idx_app_store_screenshots_app ON app_store_screenshots(app_id, position)');
  // what the App Store Server last delivered (ids and hashes), so the sync only downloads changes
  try { await run(`ALTER TABLE app_store_apps ADD COLUMN screenshots_key TEXT NOT NULL DEFAULT ''`); } catch (_) { /* present */ }
}

function sniff(buffer) {
  if (buffer.length >= 8 && buffer.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 12 && buffer.slice(0, 4).toString('ascii') === 'RIFF' && buffer.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

/** Accepts a data URL with a PNG, JPEG or WebP picture of at most 900 KB; the bytes decide the type. */
function parsePicture(value) {
  const match = DATA_URL.exec(String(value || '').trim());
  if (!match) return null;
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length || buffer.length > MAX_BYTES) return null;
  const type = sniff(buffer);
  return type ? { type, buffer } : null;
}

function cleanCaption(value) {
  return String(value ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 140);
}

function pictureFromRow(row) {
  return {
    id: row.id,
    position: Number(row.position || 0),
    url: `/app-store/screenshots/${row.id}?v=${row.hash}`,
    captionEn: row.caption_en || '',
    captionDe: row.caption_de || ''
  };
}

async function listPictures(appId) {
  const rows = await all('SELECT id, position, hash, caption_en, caption_de FROM app_store_screenshots WHERE app_id = ? ORDER BY position ASC, id ASC', [Number(appId)]);
  return rows.map(pictureFromRow);
}

/** Pictures of many apps at once (catalog): Map appId -> [picture]. */
async function picturesByApp() {
  const map = new Map();
  if (!picturesEnabled()) return map;
  const rows = await all('SELECT id, app_id, position, hash, caption_en, caption_de FROM app_store_screenshots ORDER BY app_id ASC, position ASC, id ASC');
  for (const row of rows) {
    const key = Number(row.app_id);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(pictureFromRow(row));
  }
  return map;
}

async function getPicture(id) {
  const numericId = Number(id);
  if (!Number.isSafeInteger(numericId) || numericId <= 0 || !picturesEnabled()) return null;
  const row = await get('SELECT data FROM app_store_screenshots WHERE id = ?', [numericId]);
  return row ? parsePicture(row.data) : null;
}

async function ownApp(appId) {
  const row = await get('SELECT id, source_id FROM app_store_apps WHERE id = ?', [Number(appId)]);
  if (!row) throw new AppError('App not found', HTTP_STATUS.NOT_FOUND);
  if (row.source_id) throw bad('Pictures of this app come from its App Store Server');
  return row;
}

async function addPicture(appId, { picture, captionEn = '', captionDe = '' } = {}) {
  const app = await ownApp(appId);
  const count = await get('SELECT COUNT(*) AS count, MAX(position) AS last FROM app_store_screenshots WHERE app_id = ?', [app.id]);
  if (Number(count?.count || 0) >= MAX_PICTURES) throw bad('An app can have at most 5 pictures');
  const parsed = parsePicture(picture);
  if (!parsed) throw bad('The picture must be a PNG, JPEG or WebP image of at most 900 KB');
  const hash = crypto.createHash('sha256').update(parsed.buffer).digest('hex').slice(0, 16);
  await run('INSERT INTO app_store_screenshots (app_id, position, data, hash, caption_en, caption_de) VALUES (?, ?, ?, ?, ?, ?)',
    [app.id, Number(count?.last ?? -1) + 1, `data:${parsed.type};base64,${parsed.buffer.toString('base64')}`, hash, cleanCaption(captionEn), cleanCaption(captionDe)]);
  return listPictures(app.id);
}

async function updatePictures(appId, items = []) {
  const app = await ownApp(appId);
  const current = await all('SELECT id FROM app_store_screenshots WHERE app_id = ?', [app.id]);
  const known = new Set(current.map((row) => Number(row.id)));
  const list = Array.isArray(items) ? items : [];
  let position = 0;
  for (const item of list) {
    const id = Number(item?.id);
    if (!known.has(id)) continue;
    await run('UPDATE app_store_screenshots SET position = ?, caption_en = ?, caption_de = ? WHERE id = ? AND app_id = ?',
      [position, cleanCaption(item.captionEn), cleanCaption(item.captionDe), id, app.id]);
    position += 1;
  }
  return listPictures(app.id);
}

async function removePicture(appId, pictureId) {
  const app = await ownApp(appId);
  const result = await run('DELETE FROM app_store_screenshots WHERE id = ? AND app_id = ?', [Number(pictureId), app.id]);
  if (!result?.changes) throw new AppError('Picture not found', HTTP_STATUS.NOT_FOUND);
  return listPictures(app.id);
}

async function removeAllPictures(appId) {
  await run('DELETE FROM app_store_screenshots WHERE app_id = ?', [Number(appId)]);
}

/**
 * Brings the pictures of an app from an App Store Server up to date. Pictures are only loaded from
 * the server of the catalog itself (same address), at most 900 KB each. On any error the old
 * pictures stay; the next sync tries again.
 */
async function syncSourcePictures(appId, catalogAddress, remoteList) {
  const list = (Array.isArray(remoteList) ? remoteList : [])
    .filter((item) => Number.isSafeInteger(Number(item?.id)) && Number(item.id) > 0)
    .slice(0, MAX_PICTURES);
  const key = list.map((item) => `${Number(item.id)}:${String(item.sha256 || '').slice(0, 64)}:${cleanCaption(item.captionEn)}:${cleanCaption(item.captionDe)}`).join('|');
  const row = await get('SELECT screenshots_key, source_slug FROM app_store_apps WHERE id = ?', [Number(appId)]);
  if (!row || row.screenshots_key === key) return false;
  const slug = String(row.source_slug || '');
  if (!/^[a-z0-9-]{1,60}$/.test(slug)) return false;
  const base = String(catalogAddress || '').replace(/\/api\/v1\/catalog$/, '');
  const loaded = [];
  for (const item of list) {
    const response = await axios.get(`${base}/api/v1/apps/${encodeURIComponent(slug)}/screenshots/${Number(item.id)}`, {
      timeout: 20000, maxRedirects: 0, responseType: 'arraybuffer', maxContentLength: MAX_BYTES, maxBodyLength: MAX_BYTES,
      headers: { Accept: 'image/webp,image/png,image/jpeg', 'User-Agent': 'UPC-AppStoreSync/1.0' }, validateStatus: (status) => status === 200
    });
    const buffer = Buffer.from(response.data || []);
    const type = sniff(buffer);
    if (!type || buffer.length > MAX_BYTES) throw new Error('A picture of the App Store Server is not a PNG, JPEG or WebP image');
    loaded.push({ buffer, type, captionEn: cleanCaption(item.captionEn), captionDe: cleanCaption(item.captionDe) });
  }
  await removeAllPictures(appId);
  let position = 0;
  for (const item of loaded) {
    const hash = crypto.createHash('sha256').update(item.buffer).digest('hex').slice(0, 16);
    await run('INSERT INTO app_store_screenshots (app_id, position, data, hash, caption_en, caption_de) VALUES (?, ?, ?, ?, ?, ?)',
      [Number(appId), position, `data:${item.type};base64,${item.buffer.toString('base64')}`, hash, item.captionEn, item.captionDe]);
    position += 1;
  }
  await run('UPDATE app_store_apps SET screenshots_key = ? WHERE id = ?', [key, Number(appId)]);
  return true;
}

module.exports = {
  MAX_PICTURES, MAX_BYTES, picturesEnabled, ensureScreenshotSchema, parsePicture, listPictures, picturesByApp, getPicture,
  addPicture, updatePictures, removePicture, removeAllPictures, syncSourcePictures
};
