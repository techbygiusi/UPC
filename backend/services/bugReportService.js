/**
 * 1.5.9: bug reports ("Fehler melden").
 *
 * Users describe a problem and add screenshots. Every report is stored in the portal and sent
 * by e-mail to the administrators (switchable) and to the users the administrator picked as
 * additional recipients. Images are checked by their content (PNG, JPEG, GIF, WebP only, no
 * SVG), stored below data/bug-reports and only served to administrators.
 *
 * The administrator sets a report to open, in progress or done; the reporter gets a mail for
 * every change (switchable in the settings).
 *
 * Images are uploaded one by one first (raw body, returns a token) and named when the report
 * is sent, so a report never waits for a large JSON body. Unused uploads expire after an hour.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { get, run, all } = require('../config/database');
const { sendEmail } = require('./emailService');
const { bugReportTemplate, bugReportStatusTemplate } = require('./emailTemplates');

const SETTINGS_KEY = 'bug_report_settings';
const MAX_IMAGES = 6;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_MAIL_ATTACH_BYTES = 15 * 1024 * 1024;
const MAX_REPORTS_PER_HOUR = 10;
const MAX_UPLOADS_PER_HOUR = 40;
const UPLOAD_TTL_MS = 60 * 60 * 1000;
const TITLE_MAX = 120;
const DESCRIPTION_MAX = 5000;
const AREAS = ['classic', 'desktop', 'general'];
const cleanArea = (value) => (AREAS.includes(String(value || '')) ? String(value) : 'general');
// 1.5.19: a report is a problem ("bug") or a feature request ("feature").
// 1.5.20: or an App Store request ("app") with a link to the project.
const KINDS = ['bug', 'feature', 'app'];
const LINK_MAX = 300;
function cleanLink(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  let url;
  try { url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`); } catch (_) { return null; }
  if (!['http:', 'https:'].includes(url.protocol) || !url.hostname.includes('.')) return null;
  return url.toString().slice(0, LINK_MAX);
}
const cleanKind = (value) => (KINDS.includes(String(value || '')) ? String(value) : 'bug');
// 1.5.153: open, in progress (set by an administrator) or done. Every change reaches the reporter by mail.
const STATUSES = ['open', 'in_progress', 'done'];

// 1.5.12: always absolute. In Docker DB_PATH is relative (./data/hosting.db) and res.sendFile
// refuses relative paths, so images could not be shown in the portal.
const dataDir = () => path.resolve(path.dirname(process.env.DB_PATH || path.join(__dirname, '../data/hosting.db')), 'bug-reports');
const tempDir = () => path.join(dataDir(), 'tmp');

function httpError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

let schemaDone = false;
async function ensureSchema() {
  if (schemaDone) return;
  await run(`CREATE TABLE IF NOT EXISTS bug_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    user_name TEXT,
    user_email TEXT,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    page TEXT,
    context TEXT,
    status TEXT NOT NULL DEFAULT 'open',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    done_at TEXT,
    done_by INTEGER
  )`);
  await run(`CREATE TABLE IF NOT EXISTS bug_report_images (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    report_id INTEGER NOT NULL,
    file TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    name TEXT,
    created_at TEXT NOT NULL
  )`);
  await run('CREATE INDEX IF NOT EXISTS idx_bug_reports_status ON bug_reports (status, created_at)').catch(() => {});
  // 1.5.11: which part of the portal the report is about (classic, desktop or general)
  await run("ALTER TABLE bug_reports ADD COLUMN area TEXT NOT NULL DEFAULT 'general'").catch(() => {});
  await run("ALTER TABLE bug_reports ADD COLUMN kind TEXT NOT NULL DEFAULT 'bug'").catch(() => {});
  await run("ALTER TABLE bug_reports ADD COLUMN link TEXT NOT NULL DEFAULT ''").catch(() => {});
  await run('CREATE INDEX IF NOT EXISTS idx_bug_report_images_report ON bug_report_images (report_id)').catch(() => {});
  schemaDone = true;
}

/* ------------------------------------------------------------ settings */
async function getSettings() {
  const row = await get('SELECT value FROM settings WHERE key = ?', [SETTINGS_KEY]).catch(() => null);
  let stored = {};
  try { stored = JSON.parse(row?.value || '{}') || {}; } catch (_) { stored = {}; }
  return {
    enabled: stored.enabled !== false,
    notifyAdmins: stored.notifyAdmins !== false,
    notifyReporter: stored.notifyReporter !== false,
    recipientUserIds: Array.isArray(stored.recipientUserIds) ? stored.recipientUserIds.map(Number).filter(Number.isInteger) : []
  };
}

async function saveSettings(input = {}) {
  const current = await getSettings();
  const ids = input.recipientUserIds === undefined ? current.recipientUserIds
    : [...new Set((Array.isArray(input.recipientUserIds) ? input.recipientUserIds : []).map(Number).filter((id) => Number.isInteger(id) && id > 0))].slice(0, 50);
  if (ids.length) {
    const found = await all(`SELECT id FROM users WHERE id IN (${ids.map(() => '?').join(',')})`, ids);
    const known = new Set(found.map((item) => Number(item.id)));
    const missing = ids.filter((id) => !known.has(id));
    if (missing.length) throw httpError('A chosen recipient no longer exists.');
  }
  const next = {
    enabled: input.enabled === undefined ? current.enabled : !!input.enabled,
    notifyAdmins: input.notifyAdmins === undefined ? current.notifyAdmins : !!input.notifyAdmins,
    notifyReporter: input.notifyReporter === undefined ? current.notifyReporter : !!input.notifyReporter,
    recipientUserIds: ids
  };
  await run(`INSERT INTO settings (key, value, created_at, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`, [SETTINGS_KEY, JSON.stringify(next)]);
  return next;
}

/* -------------------------------------------------------------- images */
function imageType(buffer) {
  if (!buffer || buffer.length < 12) return null;
  if (buffer[0] === 0x89 && buffer.toString('ascii', 1, 4) === 'PNG') return { mime: 'image/png', ext: 'png' };
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (buffer.toString('ascii', 0, 4) === 'GIF8') return { mime: 'image/gif', ext: 'gif' };
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  return null;
}

const uploads = new Map(); // token → { userId, file, mime, ext, size, name, at }
const uploadLog = new Map(); // userId → [timestamps]

function sweepUploads() {
  const now = Date.now();
  for (const [token, item] of uploads) {
    if (now - item.at > UPLOAD_TTL_MS) {
      uploads.delete(token);
      fs.promises.unlink(item.file).catch(() => {});
    }
  }
}
setInterval(sweepUploads, 10 * 60 * 1000).unref();

function cleanName(value) {
  return String(value || '').replace(/[\u0000-\u001f\u007f/\\]+/g, ' ').trim().slice(0, 120);
}

async function storeUpload(userId, buffer, originalName = '') {
  const settings = await getSettings();
  if (!settings.enabled) throw httpError('Bug reports are switched off.', 404);
  if (!Buffer.isBuffer(buffer) || !buffer.length) throw httpError('The image is empty.');
  if (buffer.length > MAX_IMAGE_BYTES) throw httpError('The image is larger than 8 MB.', 413);
  const type = imageType(buffer);
  if (!type) throw httpError('Only PNG, JPEG, GIF and WebP images are allowed.');
  const now = Date.now();
  const log = (uploadLog.get(userId) || []).filter((at) => now - at < 60 * 60 * 1000);
  if (log.length >= MAX_UPLOADS_PER_HOUR) throw httpError('Too many images in a short time. Please try again later.', 429);
  log.push(now);
  uploadLog.set(userId, log);
  sweepUploads();
  await fs.promises.mkdir(tempDir(), { recursive: true, mode: 0o700 });
  const token = crypto.randomBytes(18).toString('hex');
  const file = path.join(tempDir(), `${token}.${type.ext}`);
  await fs.promises.writeFile(file, buffer, { mode: 0o600 });
  uploads.set(token, { userId, file, mime: type.mime, ext: type.ext, size: buffer.length, name: cleanName(originalName), at: now });
  return { token, size: buffer.length, type: type.mime };
}

/* ------------------------------------------------------------- reports */
function cleanContext(input = {}) {
  const pick = (value, max) => String(value ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, ' ').trim().slice(0, max);
  return {
    url: pick(input.url, 300),
    userAgent: pick(input.userAgent, 300),
    screen: pick(input.screen, 40),
    viewport: pick(input.viewport, 40),
    language: pick(input.language, 10),
    look: pick(input.look, 20),
    theme: pick(input.theme, 20),
    version: pick(input.version, 20)
  };
}

function publicReport(row, images = []) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    page: row.page || '',
    area: cleanArea(row.area),
    kind: cleanKind(row.kind),
    link: row.link || '',
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    doneAt: row.done_at || null,
    user: { id: row.user_id, name: row.user_name || '', email: row.user_email || '' },
    context: (() => { try { return JSON.parse(row.context || '{}'); } catch (_) { return {}; } })(),
    imageCount: row.image_count === undefined ? images.length : Number(row.image_count),
    images: images.map((image) => ({ id: image.id, mime: image.mime, size: image.size, name: image.name || '' }))
  };
}

async function createReport(user, input = {}, { portalUrl = '' } = {}) {
  await ensureSchema();
  const settings = await getSettings();
  if (!settings.enabled) throw httpError('Bug reports are switched off.', 404);
  const title = String(input.title || '').replace(/\s+/g, ' ').trim();
  const description = String(input.description || '').replace(/\r\n/g, '\n').trim();
  const kind = cleanKind(input.kind);
  const link = kind === 'app' ? cleanLink(input.link) : '';
  if (kind === 'app' && !link) throw httpError(link === null ? 'The project link is not a valid web address.' : 'Please add a link to the project.');
  if (title.length < 3) throw httpError(kind === 'app' ? 'Please enter the name of the app.' : kind === 'feature' ? 'Please give the request a short title.' : 'Please give the problem a short title.');
  if (title.length > TITLE_MAX) throw httpError(`The title may have at most ${TITLE_MAX} characters.`);
  if (description.length < 10) throw httpError(kind === 'app' ? 'Please describe in a few words what you want to use the app for.' : kind === 'feature' ? 'Please describe the request in a few words.' : 'Please describe the problem in a few words.');
  if (description.length > DESCRIPTION_MAX) throw httpError(`The description may have at most ${DESCRIPTION_MAX} characters.`);
  const tokens = [...new Set(Array.isArray(input.images) ? input.images.map(String) : [])];
  if (tokens.length > MAX_IMAGES) throw httpError(`At most ${MAX_IMAGES} images per report.`);
  const images = tokens.map((token) => uploads.get(token));
  if (images.some((item) => !item || item.userId !== user.id)) throw httpError('An image is no longer available. Please add it again.');
  const recent = await get("SELECT COUNT(*) AS count FROM bug_reports WHERE user_id = ? AND created_at > ?", [user.id, new Date(Date.now() - 60 * 60 * 1000).toISOString()]);
  if (Number(recent?.count || 0) >= MAX_REPORTS_PER_HOUR) throw httpError('You sent many reports in a short time. Please try again later.', 429);

  const context = cleanContext(input.context || {});
  const now = new Date().toISOString();
  const page = String(input.page || context.url || '').trim().slice(0, 300);
  const area = kind === 'app' ? 'general' : cleanArea(input.area);
  const result = await run(`INSERT INTO bug_reports (user_id, user_name, user_email, title, description, page, context, area, kind, link, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`, [user.id, user.name || '', user.email || '', title, description, page, JSON.stringify(context), area, kind, link, now, now]);
  const reportId = result.lastID;
  const folder = path.join(dataDir(), String(reportId));
  await fs.promises.mkdir(folder, { recursive: true, mode: 0o700 });
  const stored = [];
  for (const [index, item] of images.entries()) {
    const file = `${index + 1}-${crypto.randomBytes(6).toString('hex')}.${item.ext}`;
    await fs.promises.rename(item.file, path.join(folder, file)).catch(async () => {
      await fs.promises.copyFile(item.file, path.join(folder, file));
      await fs.promises.unlink(item.file).catch(() => {});
    });
    tokens.forEach((token) => { if (uploads.get(token) === item) uploads.delete(token); });
    const saved = await run('INSERT INTO bug_report_images (report_id, file, mime, size, name, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      [reportId, file, item.mime, item.size, item.name || '', now]);
    stored.push({ id: saved.lastID, file, mime: item.mime, size: item.size, name: item.name || '' });
  }
  const row = await get('SELECT * FROM bug_reports WHERE id = ?', [reportId]);
  const report = publicReport(row, stored);
  // Mail in the background: the user does not wait for the SMTP server.
  notify(report, stored, { portalUrl }).catch((error) => console.warn(`[bug-reports] mail for report ${reportId} failed: ${error.message}`));
  return report;
}

async function recipients(settings) {
  const list = [];
  if (settings.notifyAdmins) list.push(...await all("SELECT id, name, email, role, preferred_language, preferred_theme FROM users WHERE role = 'admin' AND admin_of_user_id IS NULL"));
  if (settings.recipientUserIds.length) {
    list.push(...await all(`SELECT id, name, email, role, preferred_language, preferred_theme FROM users WHERE id IN (${settings.recipientUserIds.map(() => '?').join(',')})`, settings.recipientUserIds));
  }
  const seen = new Set();
  return list.filter((user) => {
    const key = String(user.email || '').trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function notify(report, images, { portalUrl = '' } = {}) {
  const settings = await getSettings();
  const people = await recipients(settings);
  if (!people.length) return { sent: 0 };
  const folder = path.join(dataDir(), String(report.id));
  const attachments = [];
  let total = 0;
  let skipped = 0;
  for (const image of images) {
    if (total + image.size > MAX_MAIL_ATTACH_BYTES) { skipped += 1; continue; }
    total += image.size;
    attachments.push({ filename: image.name || `screenshot-${attachments.length + 1}.${image.file.split('.').pop()}`, path: path.join(folder, image.file), contentType: image.mime });
  }
  let sent = 0;
  for (const person of people) {
    const base = String(portalUrl || '').replace(/\/+$/, '');
    const link = person.role === 'admin' && base ? `${base}/admin?tab=bugreports&report=${report.id}` : '';
    const mail = bugReportTemplate({
      name: person.name,
      report,
      imageCount: images.length,
      skippedImages: skipped,
      link,
      language: person.preferred_language || 'en',
      theme: person.preferred_theme || 'light'
    });
    const result = await sendEmail(person.email, mail.subject, mail.text, mail.html, { attachments, replyTo: report.user.email || undefined });
    if (result?.success) sent += 1;
  }
  return { sent };
}

async function listOwn(userId) {
  await ensureSchema();
  const rows = await all(`SELECT r.*, (SELECT COUNT(*) FROM bug_report_images i WHERE i.report_id = r.id) AS image_count
    FROM bug_reports r WHERE r.user_id = ? ORDER BY r.created_at DESC LIMIT 20`, [userId]);
  return rows.map((row) => {
    const { id, title, status, area, kind, createdAt, doneAt, imageCount } = publicReport(row);
    return { id, title, status, area, kind, createdAt, doneAt, imageCount };
  });
}

async function listAll({ status = '' } = {}) {
  await ensureSchema();
  const where = STATUSES.includes(status) ? 'WHERE r.status = ?' : '';
  const rows = await all(`SELECT r.*, (SELECT COUNT(*) FROM bug_report_images i WHERE i.report_id = r.id) AS image_count
    FROM bug_reports r ${where} ORDER BY r.created_at DESC LIMIT 500`, where ? [status] : []);
  const counts = await all('SELECT status, COUNT(*) AS count FROM bug_reports GROUP BY status');
  const kinds = await all("SELECT kind, COUNT(*) AS count FROM bug_reports WHERE status = 'open' GROUP BY kind");
  return {
    reports: rows.map((row) => publicReport(row)),
    counts: { open: 0, in_progress: 0, done: 0, ...Object.fromEntries(counts.map((item) => [item.status, Number(item.count)])) },
    // 1.5.19: open reports per kind
    openKinds: { bug: 0, feature: 0, app: 0, ...Object.fromEntries(kinds.map((item) => [cleanKind(item.kind), Number(item.count)])) }
  };
}

async function getReport(id) {
  await ensureSchema();
  const row = await get('SELECT * FROM bug_reports WHERE id = ?', [id]);
  if (!row) throw httpError('Report not found', 404);
  const images = await all('SELECT * FROM bug_report_images WHERE report_id = ? ORDER BY id', [id]);
  return publicReport(row, images);
}

async function imageFile(reportId, imageId) {
  await ensureSchema();
  const image = await get('SELECT * FROM bug_report_images WHERE id = ? AND report_id = ?', [imageId, reportId]);
  if (!image) throw httpError('Image not found', 404);
  const file = path.join(dataDir(), String(reportId), path.basename(image.file));
  if (!fs.existsSync(file)) throw httpError('Image not found', 404);
  return { file, mime: image.mime, name: image.name || path.basename(image.file) };
}

async function setStatus(id, status, adminId, { portalUrl = '' } = {}) {
  if (!STATUSES.includes(status)) throw httpError('Unknown status');
  const before = await getReport(id);
  if (before.status === status) return { report: before, changed: false };
  const now = new Date().toISOString();
  await run('UPDATE bug_reports SET status = ?, updated_at = ?, done_at = ?, done_by = ? WHERE id = ?',
    [status, now, status === 'done' ? now : null, status === 'done' ? adminId : null, id]);
  const report = await getReport(id);
  // Mail in the background: the administrator does not wait for the SMTP server.
  notifyReporter(report, before.status, adminId, { portalUrl }).catch((error) => console.warn(`[bug-reports] status mail for report ${id} failed: ${error.message}`));
  return { report, changed: true };
}

// 1.5.153: the reporter learns every status change by mail (in their language and theme).
// No mail when the switch in the settings is off, when the reporter changed it themselves or
// when the account has no address.
async function notifyReporter(report, previousStatus, adminId, { portalUrl = '' } = {}) {
  const settings = await getSettings();
  if (!settings.notifyReporter) return { sent: 0, reason: 'off' };
  if (report.user?.id && Number(report.user.id) === Number(adminId)) return { sent: 0, reason: 'self' };
  const person = report.user?.id ? await get('SELECT id, name, email, preferred_language, preferred_theme FROM users WHERE id = ?', [report.user.id]).catch(() => null) : null;
  const email = String(person?.email || report.user?.email || '').trim();
  if (!email) return { sent: 0, reason: 'no-address' };
  const mail = bugReportStatusTemplate({
    name: person?.name || report.user?.name || '',
    report,
    previousStatus,
    link: String(portalUrl || '').replace(/\/+$/, ''),
    language: person?.preferred_language || 'en',
    theme: person?.preferred_theme || 'light'
  });
  const result = await sendEmail(email, mail.subject, mail.text, mail.html);
  return { sent: result?.success ? 1 : 0 };
}

async function deleteReport(id) {
  const report = await getReport(id);
  await run('DELETE FROM bug_report_images WHERE report_id = ?', [id]);
  await run('DELETE FROM bug_reports WHERE id = ?', [id]);
  await fs.promises.rm(path.join(dataDir(), String(id)), { recursive: true, force: true }).catch(() => {});
  return report;
}

module.exports = {
  ensureSchema, getSettings, saveSettings, storeUpload, createReport, listOwn, listAll, getReport, imageFile, setStatus, deleteReport,
  limits: { MAX_IMAGES, MAX_IMAGE_BYTES, TITLE_MAX, DESCRIPTION_MAX }, AREAS,
  STATUSES,
  _test: { imageType, uploads, notify, recipients, notifyReporter }
};
