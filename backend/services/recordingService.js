const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { get, all, run } = require('../config/database');

/**
 * 1.4.2: console session recordings (terminal and VM screen).
 *
 * The browser records the console canvas with MediaRecorder (WebM) and uploads
 * it in small, ordered chunks while recording, so a closed tab loses at most
 * the last few seconds. Files live in data/recordings and are deleted after
 * 14 days; they are only reachable for the user who made them.
 */
const DB_PATH = process.env.DB_PATH || path.join(__dirname, '../data/hosting.db');
const RECORDING_DIR = path.join(path.dirname(DB_PATH), 'recordings');
const RETENTION_DAYS = 14;
const RETENTION_MS = RETENTION_DAYS * 24 * 60 * 60 * 1000;
const MAX_RECORDING_BYTES = Number(process.env.RECORDING_MAX_BYTES || 1024 * 1024 * 1024); // 1 GB
const MAX_USER_BYTES = Number(process.env.RECORDING_USER_QUOTA_BYTES || 5 * 1024 * 1024 * 1024); // 5 GB
const MAX_CHUNK_BYTES = 12 * 1024 * 1024;
const MAX_ACTIVE_PER_USER = 3;
// 1.4.21: a running recording uploads a chunk every 3 s (or a heartbeat every
// 30 s while paused). Without either for 2 minutes the tab is gone.
const STALE_RECORDING_MS = 2 * 60 * 1000;

let schemaReady = null;
function ensureRecordingSchema() {
  if (!schemaReady) {
    schemaReady = (async () => {
      await run(`CREATE TABLE IF NOT EXISTS console_recordings (
        id TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        resource_id INTEGER,
        resource_name TEXT DEFAULT '',
        kind TEXT NOT NULL DEFAULT 'terminal',
        mime TEXT NOT NULL DEFAULT 'video/webm',
        status TEXT NOT NULL DEFAULT 'recording',
        next_seq INTEGER NOT NULL DEFAULT 0,
        size_bytes INTEGER NOT NULL DEFAULT 0,
        duration_ms INTEGER,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        finished_at TEXT,
        expires_at TEXT NOT NULL
      )`);
      await run('CREATE INDEX IF NOT EXISTS idx_console_recordings_user ON console_recordings(user_id, created_at)');
      await run('CREATE INDEX IF NOT EXISTS idx_console_recordings_expires ON console_recordings(expires_at)');
      // 1.4.28: MP4 conversion state (0 = pending/none, 1 = done, -1 = failed).
      await run('ALTER TABLE console_recordings ADD COLUMN mp4_state INTEGER NOT NULL DEFAULT 0').catch(() => {});
      fs.mkdirSync(RECORDING_DIR, { recursive: true });
    })().catch((err) => { schemaReady = null; throw err; });
  }
  return schemaReady;
}

function fileFor(id) {
  if (!/^[a-f0-9-]{36}$/.test(String(id))) throw Object.assign(new Error('Invalid recording id'), { statusCode: 400 });
  return path.join(RECORDING_DIR, `${id}.webm`);
}

function httpError(message, statusCode) {
  return Object.assign(new Error(message), { statusCode });
}

// 1.4.27: MP4 (H.264, plays natively everywhere) or WebM as fallback.
function cleanMime(value) {
  const mime = String(value || '').toLowerCase();
  return /^video\/(webm|mp4)(;\s*codecs=[a-z0-9.,]+)?$/.test(mime) ? mime : 'video/webm';
}
function recordingFormat(mime) {
  return /^video\/mp4/.test(String(mime || '')) ? { ext: 'mp4', type: 'video/mp4' } : { ext: 'webm', type: 'video/webm' };
}

function publicRecording(row) {
  if (!row) return null;
  return {
    id: row.id,
    resourceId: row.resource_id,
    resourceName: row.resource_name || '',
    kind: row.kind,
    format: recordingFormat(row.mime).ext,
    converting: row.status === 'ready' && Number(row.mp4_state || 0) === 0 && !/mp4/.test(String(row.mime || '')) && ffmpegAvailable !== false,
    status: row.status,
    sizeBytes: Number(row.size_bytes || 0),
    durationMs: row.duration_ms === null || row.duration_ms === undefined ? null : Number(row.duration_ms),
    createdAt: row.created_at,
    finishedAt: row.finished_at,
    expiresAt: row.expires_at
  };
}

async function usedBytes(userId) {
  const row = await get('SELECT COALESCE(SUM(size_bytes), 0) AS total FROM console_recordings WHERE user_id = ?', [userId]);
  return Number(row?.total || 0);
}

async function startRecording({ userId, resourceId, resourceName, kind, mime }) {
  await ensureRecordingSchema();
  // Finish abandoned recordings first, so they never block new ones.
  await finalizeStale(userId).catch(() => {});
  const active = await get("SELECT COUNT(*) AS count FROM console_recordings WHERE user_id = ? AND status = 'recording'", [userId]);
  if (Number(active?.count || 0) >= MAX_ACTIVE_PER_USER) throw httpError('Too many recordings are running at the same time', 429);
  if (await usedBytes(userId) >= MAX_USER_BYTES) throw httpError('Recording storage is full – download and delete older recordings first', 413);
  const id = crypto.randomUUID();
  const now = new Date();
  await run(`INSERT INTO console_recordings (id, user_id, resource_id, resource_name, kind, mime, status, created_at, updated_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, 'recording', ?, ?, ?)`, [
    id, userId, resourceId, String(resourceName || '').slice(0, 120), kind === 'vnc' ? 'vnc' : 'terminal', cleanMime(mime),
    now.toISOString(), now.toISOString(), new Date(now.getTime() + RETENTION_MS).toISOString()
  ]);
  fs.writeFileSync(fileFor(id), Buffer.alloc(0), { flag: 'wx', mode: 0o600 });
  return publicRecording(await get('SELECT * FROM console_recordings WHERE id = ?', [id]));
}

// Per-recording queue: chunks of one recording are appended strictly in order.
const appendLocks = new Map();
async function appendChunk({ userId, id, seq, data }) {
  await ensureRecordingSchema();
  const previous = appendLocks.get(id) || Promise.resolve();
  const task = previous.catch(() => {}).then(async () => {
    const row = await get('SELECT * FROM console_recordings WHERE id = ? AND user_id = ?', [id, userId]);
    if (!row) throw httpError('Recording not found', 404);
    if (row.status !== 'recording') throw httpError('Recording is already finished', 409);
    const sequence = Number(seq);
    if (!Number.isInteger(sequence) || sequence < 0) throw httpError('Invalid chunk number', 400);
    if (sequence < Number(row.next_seq)) return publicRecording(row); // retry of a stored chunk
    if (sequence > Number(row.next_seq)) throw httpError('Chunk out of order', 409);
    if (!Buffer.isBuffer(data) || data.length === 0) throw httpError('Empty chunk', 400);
    if (data.length > MAX_CHUNK_BYTES) throw httpError('Chunk too large', 413);
    const nextSize = Number(row.size_bytes || 0) + data.length;
    if (nextSize > MAX_RECORDING_BYTES) throw httpError('Recording reached the maximum size', 413);
    if (await usedBytes(userId) + data.length > MAX_USER_BYTES) throw httpError('Recording storage is full', 413);
    await fs.promises.appendFile(fileFor(id), data);
    await run('UPDATE console_recordings SET next_seq = ?, size_bytes = ?, updated_at = ? WHERE id = ?', [
      sequence + 1, nextSize, new Date().toISOString(), id
    ]);
    return publicRecording({ ...row, next_seq: sequence + 1, size_bytes: nextSize });
  });
  appendLocks.set(id, task);
  try { return await task; } finally { if (appendLocks.get(id) === task) appendLocks.delete(id); }
}

/**
 * 1.4.28: the browser records WebM (MP4 recording in the browser crashes some
 * Chrome/Edge versions). After a recording is finished the server converts it
 * to MP4 (H.264) with ffmpeg – plays natively on Windows, macOS, iOS and
 * Android. Without ffmpeg the WebM file simply stays. One job at a time, low
 * priority, the WebM is only replaced after a successful conversion.
 */
const { spawn } = require('child_process');
const conversionQueue = [];
let converting = false;
let ffmpegAvailable = null;

function checkFfmpeg() {
  if (ffmpegAvailable !== null) return Promise.resolve(ffmpegAvailable);
  return new Promise((resolve) => {
    let done = false;
    const finish = (ok) => { if (!done) { done = true; ffmpegAvailable = ok; resolve(ok); } };
    try {
      const probe = spawn('ffmpeg', ['-hide_banner', '-version'], { stdio: 'ignore' });
      probe.on('error', () => finish(false));
      probe.on('exit', (code) => finish(code === 0));
    } catch (_) { finish(false); }
  });
}

function runFfmpeg(input, output) {
  return new Promise((resolve, reject) => {
    // 1.4.47: regenerated timestamps and a key frame every ~2 s, so players
    // can seek quickly; remux mode only rewrites the WebM container (adds
    // duration and cues that MediaRecorder leaves out).
    const args = output.endsWith('.webm')
      ? ['-hide_banner', '-loglevel', 'error', '-y', '-fflags', '+genpts', '-i', input, '-c', 'copy', output]
      : ['-hide_banner', '-loglevel', 'error', '-y', '-fflags', '+genpts', '-i', input,
        '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-pix_fmt', 'yuv420p', '-g', '50',
        '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-movflags', '+faststart', output];
    const child = spawn('nice', ['-n', '15', 'ffmpeg', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-2000); });
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) { /* noop */ } }, 45 * 60 * 1000);
    child.on('error', (err) => { clearTimeout(timer); reject(err); });
    child.on('exit', (code) => { clearTimeout(timer); code === 0 ? resolve() : reject(new Error(stderr.trim() || `ffmpeg exited with ${code}`)); });
  });
}

const inFlight = new Map();
function convertOne(id) {
  if (inFlight.has(id)) return inFlight.get(id);
  const task = convertOneNow(id).finally(() => inFlight.delete(id));
  inFlight.set(id, task);
  return task;
}

/** 1.4.47: WebM without duration/cues cannot be seeked – rewrite the container. */
async function remuxWebm(id) {
  const source = fileFor(id);
  const temp = path.join(RECORDING_DIR, `${id}.remux.webm`);
  try {
    await runFfmpeg(source, temp);
    const stat = await fs.promises.stat(temp);
    if (!stat.size) throw new Error('empty WebM');
    await fs.promises.rename(temp, source);
    await run('UPDATE console_recordings SET size_bytes = ?, mp4_state = -2 WHERE id = ?', [stat.size, id]);
  } catch (error) {
    await fs.promises.unlink(temp).catch(() => {});
    console.warn(`[recordings] WebM repair of ${id} failed: ${error.message}`);
  }
}

async function convertOneNow(id) {
  const row = await get('SELECT * FROM console_recordings WHERE id = ?', [id]);
  if (!row || row.status !== 'ready' || Number(row.mp4_state) !== 0 || /mp4/.test(String(row.mime))) return;
  const source = fileFor(id);
  const temp = path.join(RECORDING_DIR, `${id}.converting.mp4`);
  try {
    await runFfmpeg(source, temp);
    const stat = await fs.promises.stat(temp);
    if (!stat.size) throw new Error('empty MP4');
    const still = await get('SELECT id FROM console_recordings WHERE id = ?', [id]);
    if (!still) { await fs.promises.unlink(temp).catch(() => {}); return; } // deleted meanwhile
    await fs.promises.rename(temp, source);
    await run("UPDATE console_recordings SET mime = 'video/mp4', size_bytes = ?, mp4_state = 1 WHERE id = ?", [stat.size, id]);
  } catch (error) {
    await fs.promises.unlink(temp).catch(() => {});
    await run('UPDATE console_recordings SET mp4_state = -1 WHERE id = ?', [id]).catch(() => {});
    console.warn(`[recordings] MP4 conversion of ${id} failed – the WebM file is kept: ${error.message}`);
    await remuxWebm(id);
  }
}

async function processConversions() {
  if (converting) return;
  converting = true;
  try {
    if (!(await checkFfmpeg())) { conversionQueue.length = 0; return; }
    while (conversionQueue.length) {
      const id = conversionQueue.shift();
      // eslint-disable-next-line no-await-in-loop
      await convertOne(id).catch(() => {});
    }
  } finally {
    converting = false;
  }
}

function queueConversion(id) {
  if (!id || conversionQueue.includes(id)) return;
  conversionQueue.push(id);
  setImmediate(() => processConversions().catch(() => {}));
}

async function queuePendingConversions() {
  await ensureRecordingSchema();
  const rows = await all("SELECT id FROM console_recordings WHERE status = 'ready' AND mp4_state = 0 AND mime NOT LIKE 'video/mp4%' ORDER BY created_at ASC LIMIT 200");
  rows.forEach((row) => queueConversion(row.id));
}

async function finishRecording({ userId, id, durationMs }) {
  await ensureRecordingSchema();
  await (appendLocks.get(id) || Promise.resolve()).catch(() => {});
  const row = await get('SELECT * FROM console_recordings WHERE id = ? AND user_id = ?', [id, userId]);
  if (!row) throw httpError('Recording not found', 404);
  if (row.status !== 'recording') return publicRecording(row);
  if (!Number(row.size_bytes)) {
    await deleteRecording({ userId, id });
    return null;
  }
  const duration = Math.max(0, Math.min(Number(durationMs) || 0, 24 * 60 * 60 * 1000));
  const now = new Date().toISOString();
  await run("UPDATE console_recordings SET status = 'ready', duration_ms = ?, finished_at = ?, updated_at = ? WHERE id = ?", [duration || null, now, now, id]);
  queueConversion(id);
  return publicRecording(await get('SELECT * FROM console_recordings WHERE id = ?', [id]));
}

async function listRecordings({ userId, resourceId = null }) {
  await ensureRecordingSchema();
  await finalizeStale(userId).catch(() => {});
  const rows = resourceId
    ? await all('SELECT * FROM console_recordings WHERE user_id = ? AND resource_id = ? ORDER BY created_at DESC LIMIT 200', [userId, resourceId])
    : await all('SELECT * FROM console_recordings WHERE user_id = ? ORDER BY created_at DESC LIMIT 200', [userId]);
  return {
    recordings: rows.map(publicRecording),
    usedBytes: await usedBytes(userId),
    quotaBytes: MAX_USER_BYTES,
    retentionDays: RETENTION_DAYS
  };
}

async function getRecordingFile({ userId, id }) {
  await ensureRecordingSchema();
  const row = await get('SELECT * FROM console_recordings WHERE id = ? AND user_id = ?', [id, userId]);
  if (!row) throw httpError('Recording not found', 404);
  const file = fileFor(id);
  if (!fs.existsSync(file)) throw httpError('Recording file is missing', 404);
  // 1.4.47: a WebM is never handed out unfinished. Convert now (up to 85 s,
  // below proxy limits such as Cloudflare's 100 s)
  // or at least repair the container so the video can be seeked.
  if (row.status === 'ready' && !/mp4/.test(String(row.mime || '')) && Number(row.mp4_state) !== -2 && (await checkFfmpeg())) {
    const work = Number(row.mp4_state) === 0 ? convertOne(id) : remuxWebm(id);
    await Promise.race([work.catch(() => {}), new Promise((resolve) => setTimeout(resolve, 85000))]);
    const fresh = await get('SELECT * FROM console_recordings WHERE id = ?', [id]);
    if (fresh) return { row: fresh, file };
  }
  return { row, file };
}

async function deleteRecording({ userId, id }) {
  await ensureRecordingSchema();
  const row = await get('SELECT id FROM console_recordings WHERE id = ? AND user_id = ?', [id, userId]);
  if (!row) throw httpError('Recording not found', 404);
  await run('DELETE FROM console_recordings WHERE id = ?', [id]);
  await fs.promises.unlink(fileFor(id)).catch(() => {});
  await fs.promises.unlink(path.join(RECORDING_DIR, `${id}.converting.mp4`)).catch(() => {});
  await fs.promises.unlink(path.join(RECORDING_DIR, `${id}.remux.webm`)).catch(() => {});
  return true;
}

// A tab closed while recording: keep what arrived (playable WebM) or drop it when empty.
async function finalizeStale(userId = null) {
  const staleBefore = new Date(Date.now() - STALE_RECORDING_MS).toISOString();
  const stale = userId
    ? await all("SELECT * FROM console_recordings WHERE status = 'recording' AND updated_at <= ? AND user_id = ?", [staleBefore, userId])
    : await all("SELECT * FROM console_recordings WHERE status = 'recording' AND updated_at <= ?", [staleBefore]);
  for (const row of stale) {
    if (!Number(row.size_bytes)) {
      await run('DELETE FROM console_recordings WHERE id = ?', [row.id]).catch(() => {});
      await fs.promises.unlink(fileFor(row.id)).catch(() => {});
    } else {
      const duration = Math.max(0, new Date(row.updated_at).getTime() - new Date(row.created_at).getTime());
      await run("UPDATE console_recordings SET status = 'ready', duration_ms = COALESCE(duration_ms, ?), finished_at = updated_at WHERE id = ?", [duration || null, row.id]).catch(() => {});
      queueConversion(row.id);
    }
  }
  return stale;
}

/** 1.4.21: keeps a paused recording alive (no chunks are uploaded while paused). */
async function heartbeatRecording({ userId, id }) {
  await ensureRecordingSchema();
  const row = await get("SELECT id FROM console_recordings WHERE id = ? AND user_id = ? AND status = 'recording'", [id, userId]);
  if (!row) throw httpError('Recording not found', 404);
  await run('UPDATE console_recordings SET updated_at = ? WHERE id = ?', [new Date().toISOString(), id]);
  return true;
}

async function cleanupRecordings() {
  await ensureRecordingSchema();
  const now = new Date().toISOString();
  // Expired recordings and recordings of deleted users.
  const expired = await all(`SELECT r.id FROM console_recordings r LEFT JOIN users u ON u.id = r.user_id
    WHERE r.expires_at <= ? OR u.id IS NULL`, [now]);
  for (const row of expired) {
    await run('DELETE FROM console_recordings WHERE id = ?', [row.id]).catch(() => {});
    await fs.promises.unlink(fileFor(row.id)).catch(() => {});
  }
  const stale = await finalizeStale();
  // Files without a database row (e.g. after a crash during start).
  try {
    const known = new Set((await all('SELECT id FROM console_recordings')).map((row) => `${row.id}.webm`));
    for (const name of await fs.promises.readdir(RECORDING_DIR)) {
      if (/^[a-f0-9-]{36}\.converting\.mp4$/.test(name) && !converting) {
        await fs.promises.unlink(path.join(RECORDING_DIR, name)).catch(() => {});
        continue;
      }
      if (/^[a-f0-9-]{36}\.webm$/.test(name) && !known.has(name)) {
        const stat = await fs.promises.stat(path.join(RECORDING_DIR, name)).catch(() => null);
        if (stat && Date.now() - stat.mtimeMs > STALE_RECORDING_MS) await fs.promises.unlink(path.join(RECORDING_DIR, name)).catch(() => {});
      }
    }
  } catch (_) { /* directory not readable */ }
  return { expired: expired.length, stale: stale.length };
}

let cleanupTimer = null;
function startRecordingCleanup() {
  if (cleanupTimer) return;
  setTimeout(() => queuePendingConversions().catch(() => {}), 60 * 1000).unref?.();
  const tick = () => cleanupRecordings().catch((err) => console.warn('[recordings] cleanup failed:', err.message));
  setTimeout(tick, 30 * 1000).unref?.();
  cleanupTimer = setInterval(tick, 10 * 60 * 1000);
  cleanupTimer.unref?.();
}

module.exports = {
  RETENTION_DAYS,
  recordingFormat,
  MAX_CHUNK_BYTES,
  ensureRecordingSchema,
  startRecording,
  appendChunk,
  finishRecording,
  listRecordings,
  getRecordingFile,
  deleteRecording,
  heartbeatRecording,
  queuePendingConversions,
  cleanupRecordings,
  startRecordingCleanup
};
