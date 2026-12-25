/**
 * 1.3.89: File manager for App Store installations.
 *
 * The administrator enables it per app (e.g. game servers that load mods from
 * a folder) and sets the root folder. Users can browse that folder, upload,
 * download, create, rename, delete and edit text files.
 *
 * All operations run as shell commands inside the app container over the
 * existing command channel (portal agent / node bridge / SSH). Every path
 * is resolved with realpath inside the container and must stay below the root
 * folder. Large files are not pushed through the command channel (2000 chars
 * per command): the container downloads uploads from / uploads downloads to a
 * one-time transfer URL of the portal instead. Small files fall back to
 * chunked base64 transfer if the container cannot reach the portal.
 *
 * 1.5.1 (file manager, part 1 of 4: transport):
 * - The node agent returns only the last 30000 bytes of a command's output. Listings and
 *   file content therefore travel in pages of RESULT_PAGE characters (gzip + base64), so
 *   large folders are complete and file names may contain any character but a line break.
 * - Listings carry mode, owner, group and link target and are cached for a few seconds.
 * - Several entries are deleted, moved or copied in one command (batchEntries).
 * - Uploads are resumable sessions (start, chunks with offset, finish, status); the delivery
 *   into the container runs in the background and reports its progress.
 * - Downloads are relayed: the container sends the file (or a tar.gz / zip of folders) in
 *   parts to the transfer URL and the portal pipes them straight into the browser response.
 *   No temp file, first byte after about a second. FILE_MANAGER_STREAMING=0 switches back.
 * - Text files carry a version (mtime.size) that is checked again when saving.
 *
 * 1.5.2 (part 2 of 4: agent): when the node runs Tiks 1.4.0 or newer,
 * every action goes through its fixed file actions (`agent(...)`) instead of shell text:
 * one round trip per action without the 2000 character and 30000 byte limits, names with
 * line breaks work, and uploads and downloads flow through the node itself, so the
 * container needs neither curl nor a route to the portal and a transfer may take up to
 * three hours. Older agents, the SSH bridge and SSH keep the shell path of 1.5.1.
 * FILE_MANAGER_AGENT_FS=0 switches the agent path off.
 *
 * 1.5.4 (part 4 of 4: servers): every exported function takes a *reference* instead of
 * the id of an app installation: a number (app installation, as before) or
 * { server: <resource id>, admin: <bool> } for containers and VMs (files/serverTargets.js).
 * Containers use the same paths as apps; Linux VMs run the same shell scripts through the
 * QEMU Guest Agent (ctx.executor); Windows VMs and SFTP have their own driver
 * (files/windowsDriver.js, files/sftpDriver.js) with the same operations.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { get } = require('../config/database');
const { AppError } = require('../middleware/errorHandler');
const { HTTP_STATUS } = require('../config/constants');
const appStore = require('./appStoreService');
const serverTargets = require('./files/serverTargets');
const { resourceAccessForRow } = require('./resourceShareService');

const envMb = (name, fallback, min, max) => {
  const value = Number(process.env[name]);
  return Math.round(Math.min(Math.max(Number.isFinite(value) && value > 0 ? value : fallback, min), max) * 1024 * 1024);
};
const MAX_LIST_ENTRIES = 10000;
const LEGACY_LIST_ENTRIES = 2000;
const MAX_EDIT_BYTES = 512 * 1024;
// The node agent keeps only the last 30000 bytes of stdout: one page must stay below that.
const RESULT_PAGE = 27000;
const PAGE = RESULT_PAGE;
const READ_CHUNK = 20000; // base64 of this is one result page
const LEGACY_UPLOAD_BYTES = 200 * 1024 * 1024; // single request upload (old clients)
const MAX_UPLOAD_BYTES = envMb('FILE_MANAGER_MAX_UPLOAD_MB', 2048, 1, 16384);
const MAX_DOWNLOAD_BYTES = envMb('FILE_MANAGER_MAX_DOWNLOAD_MB', 4096, 1, 65536);
const PART_BYTES = envMb('FILE_MANAGER_PART_MB', 16, 1, 90); // container -> portal, below proxy body limits
const SPOOL_BYTES = envMb('FILE_MANAGER_SPOOL_MB', 8192, 64, 131072); // all waiting uploads together
const UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024; // browser -> portal
const MAX_UPLOAD_CHUNK = 64 * 1024 * 1024;
const UPLOAD_IDLE_MS = 30 * 60 * 1000;
const MAX_UPLOADS_PER_USER = 12;
const MAX_STREAMS_PER_USER = 4;
const TICKET_TTL_MS = 2 * 60 * 1000;
const LIST_CACHE_MS = 8000;
const TRANSFER_SECONDS = 870; // the node agent ends a command after 890 seconds
const STREAMING = process.env.FILE_MANAGER_STREAMING !== '0';
const AGENT = 'HostingPortal-FileTransfer';
const MAX_CHUNKED_UPLOAD = 192 * 1024;
const DIRECT_PUSH_BYTES = 16 * 1024; // tiny files skip the transfer URL
const MAX_CHUNKED_DOWNLOAD = 4 * 1024 * 1024;
const TRANSFER_TTL_MS = 20 * 60 * 1000;
const TRANSFER_DIR = path.join(__dirname, '..', 'data', 'file-transfers');
const transfers = new Map();

const q = (value) => appStore.shellQuote(value);
const bad = (message, status = HTTP_STATUS.BAD_REQUEST) => new AppError(message, status);
const sizeLabel = (bytes) => (bytes >= 1024 * 1024 * 1024 ? `${Math.round((bytes / (1024 * 1024 * 1024)) * 10) / 10} GB` : `${Math.round(bytes / (1024 * 1024))} MB`);

/* ----------------------------------------------------------- TRANSFERS */

function ensureTransferDir() {
  fs.mkdirSync(TRANSFER_DIR, { recursive: true, mode: 0o700 });
}

function clearTransferDir() {
  try {
    ensureTransferDir();
    for (const name of fs.readdirSync(TRANSFER_DIR)) fs.rmSync(path.join(TRANSFER_DIR, name), { force: true });
  } catch (_) { /* best effort */ }
}
clearTransferDir();

function newTempFile() {
  ensureTransferDir();
  return path.join(TRANSFER_DIR, crypto.randomBytes(16).toString('hex'));
}

function removeFile(file) {
  if (file) fs.rm(file, { force: true }, () => {});
}

function createTransfer(entry) {
  const token = crypto.randomBytes(32).toString('hex');
  transfers.set(token, { ...entry, expires: Date.now() + TRANSFER_TTL_MS });
  return token;
}

function dropTransfer(token) {
  transfers.delete(token);
}

setInterval(() => {
  const now = Date.now();
  for (const [token, entry] of transfers) {
    if (entry.expires < now) {
      transfers.delete(token);
      if (entry.cleanup) removeFile(entry.file);
    }
  }
}, 60000).unref();

function transferUrl(apiBase, token) {
  return `${String(apiBase).replace(/\/+$/, '')}/app-store/file-transfer/${token}`;
}

// GET from the container: serve an uploaded file. 1.5.1: a Range request continues an
// interrupted download (curl -C -), and the bytes served are reported to the upload.
function serveTransfer(token, reqOrRes, maybeRes) {
  const res = maybeRes || reqOrRes;
  const req = maybeRes ? reqOrRes : null;
  const entry = transfers.get(String(token || ''));
  if (!entry || entry.kind !== 'get' || entry.expires < Date.now()) throw bad('Not found', HTTP_STATUS.NOT_FOUND);
  const range = /^bytes=(\d+)-$/.exec(String(req?.headers?.range || ''));
  const start = range ? Number(range[1]) : 0;
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Accept-Ranges', 'bytes');
  if (start > 0 && start >= entry.size) {
    res.status(416).setHeader('Content-Range', `bytes */${entry.size}`);
    res.end();
    return;
  }
  if (start > 0) {
    res.status(206);
    res.setHeader('Content-Range', `bytes ${start}-${entry.size - 1}/${entry.size}`);
  }
  res.setHeader('Content-Length', String(entry.size - start));
  let sent = start;
  const stream = start > 0 ? fs.createReadStream(entry.file, { start }) : fs.createReadStream(entry.file);
  stream.on('data', (chunk) => { sent += chunk.length; if (entry.progress) entry.progress.delivered = Math.max(entry.progress.delivered || 0, sent); });
  stream.on('error', () => res.destroy()).pipe(res);
}

// 1.5.1: one part of a relayed download. The parts arrive one after the other (split in
// the container) and are piped straight into the waiting browser response.
function relayPart(entry, req) {
  return new Promise((resolve, reject) => {
    const gone = () => reject(bad('Not found', HTTP_STATUS.NOT_FOUND));
    if (entry.expires < Date.now() || entry.finished || entry.aborted || entry.failed) { req.resume(); gone(); return; }
    const begin = (size) => {
      if (entry.started) return;
      entry.started = true;
      entry.size = size;
      try { entry.begin(size); } catch (_) { entry.aborted = true; }
    };
    if (req.query?.done !== undefined) {
      req.resume();
      const total = String(req.query.done) === '' ? null : Number(req.query.done);
      if (total !== null && total !== entry.bytes) { entry.failed = true; entry.res.destroy(); reject(bad('Size mismatch', HTTP_STATUS.CONFLICT)); return; }
      begin(total);
      entry.finished = true;
      entry.res.end();
      resolve();
      return;
    }
    if (entry.busy) { req.resume(); reject(bad('Busy', HTTP_STATUS.CONFLICT)); return; }
    entry.busy = true;
    const declared = req.query?.size === undefined || String(req.query.size) === '' ? null : Number(req.query.size);
    begin(Number.isFinite(declared) ? declared : null);
    if (entry.aborted) { entry.busy = false; req.resume(); gone(); return; }
    const fail = (error) => {
      if (!entry.busy) return;
      entry.busy = false;
      entry.failed = true;
      req.unpipe(entry.res);
      entry.res.destroy();
      req.resume();
      reject(error);
    };
    entry.current = req;
    req.on('data', (chunk) => {
      entry.bytes += chunk.length;
      if (entry.bytes > entry.maxBytes) fail(bad('File is too large', 413));
    });
    req.on('end', () => { if (!entry.busy) return; entry.busy = false; entry.current = null; resolve(); });
    req.on('error', () => fail(bad('Transfer interrupted', HTTP_STATUS.BAD_REQUEST)));
    req.on('aborted', () => fail(bad('Transfer interrupted', HTTP_STATUS.BAD_REQUEST)));
    req.on('close', () => { if (!req.complete) fail(bad('Transfer interrupted', HTTP_STATUS.BAD_REQUEST)); });
    req.pipe(entry.res, { end: false });
  });
}

// 1.5.152: parts of a file a Tik sends from its node (template copy). Each PUT carries the next
// part (?size=<total>), the last one ends the transfer (?done=<total>); the parts are appended to
// entry.file, entry.bytes counts them and entry.finished is set when the total matches.
function filePart(entry, req) {
  return new Promise((resolve, reject) => {
    if (entry.expires < Date.now() || entry.finished || entry.failed) { req.resume(); reject(bad('Not found', HTTP_STATUS.NOT_FOUND)); return; }
    entry.expires = Date.now() + TRANSFER_TTL_MS;
    if (req.query?.done !== undefined) {
      req.resume();
      const total = Number(req.query.done);
      if (!Number.isFinite(total) || total !== entry.bytes) { entry.failed = true; reject(bad('Size mismatch', HTTP_STATUS.CONFLICT)); return; }
      entry.finished = true;
      resolve();
      return;
    }
    if (entry.busy) { req.resume(); reject(bad('Busy', HTTP_STATUS.CONFLICT)); return; }
    entry.busy = true;
    const out = fs.createWriteStream(entry.file, { flags: 'a', mode: 0o600 });
    let failed = false;
    const fail = (error) => {
      if (failed) return;
      failed = true;
      entry.busy = false;
      entry.failed = true;
      out.destroy();
      req.resume();
      reject(error);
    };
    req.on('data', (chunk) => {
      entry.bytes += chunk.length;
      if (entry.bytes > entry.maxBytes) fail(bad('File is too large', 413));
    });
    req.on('error', () => fail(bad('Transfer interrupted', HTTP_STATUS.BAD_REQUEST)));
    req.on('aborted', () => fail(bad('Transfer interrupted', HTTP_STATUS.BAD_REQUEST)));
    out.on('error', () => fail(bad('The portal could not store the file', 507)));
    out.on('finish', () => { if (failed) return; entry.busy = false; if (typeof entry.onBytes === 'function') entry.onBytes(entry.bytes); resolve(); });
    req.pipe(out);
  });
}

// PUT from the container: receive a file for download.
function receiveTransfer(token, req) {
  const relay = transfers.get(String(token || ''));
  if (relay && relay.kind === 'relay') return relayPart(relay, req);
  if (relay && relay.kind === 'file') return filePart(relay, req);
  return new Promise((resolve, reject) => {
    const entry = transfers.get(String(token || ''));
    if (!entry || entry.kind !== 'put' || entry.expires < Date.now() || entry.received) {
      reject(bad('Not found', HTTP_STATUS.NOT_FOUND));
      return;
    }
    let bytes = 0;
    const out = fs.createWriteStream(entry.file, { mode: 0o600 });
    req.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > entry.maxBytes) {
        req.destroy();
        out.destroy();
        removeFile(entry.file);
        reject(bad('File is too large', 413));
      }
    });
    req.pipe(out);
    out.on('finish', () => { entry.received = bytes; resolve(); });
    out.on('error', reject);
    req.on('error', reject);
  });
}

/* --------------------------------------------------------------- ACCESS */

function cleanRel(value) {
  const raw = String(value || '').replace(/\\/g, '/');
  if (raw.includes('\0')) throw bad('Invalid path');
  const parts = raw.split('/').filter((part) => part && part !== '.');
  if (parts.some((part) => part === '..')) throw bad('Invalid path');
  const rel = parts.join('/');
  if (rel.length > 400) throw bad('Path is too long (max 400 characters)');
  return rel;
}

function cleanName(value) {
  // 1.5.2: existing names are taken as they are (leading blanks, line breaks); names the
  // user types for something new are trimmed by newName().
  const name = String(value ?? '');
  if (!name.trim() || name === '.' || name === '..' || /[/\\\0]/.test(name) || name.length > 255) throw bad('Invalid name');
  return name;
}

function newName(value) {
  const name = cleanName(String(value ?? '').trim());
  if (/[\r\n]/.test(name)) throw bad('Invalid name');
  return name;
}

function splitRel(rel) {
  const parts = rel.split('/');
  const name = parts.pop();
  return { parent: parts.join('/'), name };
}

// 1.5.4: the key of a reference (list cache, uploads, download tickets).
const isServer = (ref) => !!ref && typeof ref === 'object' && ref.server !== undefined;
const refKey = (ref) => (isServer(ref) ? `r${Number(ref.server)}${ref.admin === true ? 'a' : ''}` : String(Number(ref)));

async function openFiles(ref, userId) {
  if (isServer(ref)) return serverTargets.openServer(ref, userId);
  const deploymentId = Number(ref);
  const dep = await get(`SELECT d.id, d.user_id, d.app_id, d.status, d.resource_id, d.app_slug, d.app_name, d.hostname,
      a.file_manager_enabled, a.file_manager_path
    FROM app_store_deployments d LEFT JOIN app_store_apps a ON a.id = d.app_id
    WHERE d.id = ?`, [deploymentId]);
  if (!dep) throw bad('App installation not found', HTTP_STATUS.NOT_FOUND);
  // 1.5.4: share partners whose role allows the file manager may open the app files too.
  if (Number(dep.user_id) !== Number(userId)) {
    let row = null;
    try { row = dep.resource_id ? await serverTargets.loadRow(dep.resource_id, userId, false) : null; } catch (_) { row = null; }
    if (!row || resourceAccessForRow(row, userId).permissions?.files !== true) throw bad('App installation not found', HTTP_STATUS.NOT_FOUND);
  }
  if (Number(dep.file_manager_enabled || 0) !== 1) throw bad('The file manager is not enabled for this app', HTTP_STATUS.FORBIDDEN);
  if (dep.status !== 'ready' || !dep.resource_id) throw bad('The app is not installed completely', HTTP_STATUS.CONFLICT);
  if (!/^[a-z0-9-]+$/.test(String(dep.app_slug || ''))) throw bad('Invalid app installation', HTTP_STATUS.CONFLICT);
  const appDir = `/opt/${dep.app_slug}`;
  const sub = String(dep.file_manager_path || '');
  const root = sub.startsWith('/') ? sub : (sub ? `${appDir}/${sub}` : appDir);
  let ctx;
  try { ctx = await appStore.loadDeploymentContext(dep.id); }
  catch (error) { throw bad(error.message || 'The container is not available', HTTP_STATUS.CONFLICT); }
  return { dep, ctx, root, appDir, kind: 'app' };
}

// Resolves <root>/<rel> inside the container into $<name> and aborts unless it
// stays below the (resolved) root folder $R.
function guard(root, rel, name = 'P') {
  const full = rel ? `${root}/${rel}` : root;
  // 1.5.4: with the root "/" every absolute path is inside ($R becomes empty).
  return `R=$(realpath -m -- ${q(root)}); [ "$R" = / ] && R=; ${name}=$(realpath -m -- ${q(full)}); case "$${name}" in "$R"|"$R"/*) ;; *) echo "PORTAL:The path is outside the file manager folder" >&2; exit 3;; esac;`;
}

const NOT_FOUND = (what) => `{ echo "PORTAL:${what} not found" >&2; exit 4; }`;

// 1.5.1: the usual causes get a plain reason instead of "failed".
function reasonFrom(stderr) {
  const text = String(stderr || '');
  if (/No space left on device|Disk quota exceeded/i.test(text)) return 'the disk of the container is full';
  if (/Read-only file system/i.test(text)) return 'the folder is read-only';
  if (/Permission denied|Operation not permitted/i.test(text)) return 'permission denied in the container';
  if (/Container command timed out/i.test(text)) return 'it took longer than 15 minutes';
  if (/Text file busy/i.test(text)) return 'the file is in use';
  // 1.5.2: reasons reported by the node agent
  if (/Container is not running/i.test(text)) return 'the container is not running';
  if (/not an eligible self-service LXC|does not allow it/i.test(text)) return 'the agent on the node does not allow this container';
  if (/was interrupted/i.test(text)) return 'the transfer was interrupted';
  if (/file action timed out/i.test(text)) return 'it took too long';
  if (/result is too large/i.test(text)) return 'the result is too large';
  return '';
}

// A result with a non-zero exit code becomes an error with the message of the script
// (PORTAL:...), a plain reason, or the general failure text.
function checked(result, failure) {
  if (Number(result.exitCode) !== 0) {
    const stderr = String(result.stderr || '');
    const own = stderr.split('\n').reverse().find((line) => line.startsWith('PORTAL:'));
    const reason = own ? '' : reasonFrom(stderr);
    const error = bad(own ? own.slice(7) : (reason ? `${failure}: ${reason}` : failure));
    error.technical = stderr.slice(-600);
    error.portalCode = own ? own.slice(7) : '';
    error.stdout = String(result.stdout || '');
    throw error;
  }
  return result;
}

async function exec(ctx, command, { timeout = 60000, failure = 'The file operation failed' } = {}) {
  if (command.length > 2000) throw bad('The path or the selection is too long for this operation');
  // eslint-disable-next-line no-control-regex
  if (!ctx.executor && /[\x00-\x08\x0b-\x1f]/.test(command)) throw bad('Names with line breaks or control characters need Tiks 1.4.0 or newer on the node');
  let result;
  try {
    // 1.5.4: Linux VMs run the command through the QEMU Guest Agent.
    result = ctx.executor ? await ctx.executor(command, timeout) : await appStore.execInContainer(ctx, command, timeout, { priority: 'interactive' });
  } catch (error) {
    throw bad(error.message || 'The container is not available', HTTP_STATUS.CONFLICT);
  }
  return checked(result, failure);
}

/**
 * 1.5.2: one fixed file action of the node agent. Returns null when this node has no agent
 * with file actions – the caller then uses shell commands as before.
 */
async function agent(ctx, request, { timeout = 60000, transfer = false, failure = 'The file operation failed' } = {}) {
  if (ctx.executor) return null; // VMs: no node agent
  let result;
  try {
    result = await appStore.execFsOnAgent(ctx, request, { timeout, transfer });
  } catch (error) {
    throw bad(error.message || 'The container is not available', error.code === 'FS_BUSY' ? 429 : HTTP_STATUS.CONFLICT);
  }
  if (!result) return null;
  return checked(result, failure);
}
const unpack = (encoded, failure) => {
  const text = String(encoded || '').trim();
  try { return text ? zlib.gunzipSync(Buffer.from(text, 'base64')) : Buffer.alloc(0); }
  catch (_) { throw bad(failure || 'The file operation failed'); }
};

/* ----------------------------------------------------------- OPERATIONS */

/* 1.5.1: output of any size in pages. The command writes gzip+base64 into a temp file in
   the container, the first answer carries its size and the first page, further pages are
   fetched with tail/head. `prefix` runs the checks (and may print exactly one header line
   when `header` is set), `pipeline` produces the data. */
const MAX_PAGES = 40;
async function readPaged(ctx, prefix, pipeline, { failure, header = false, timeout = 60000 } = {}) {
  const RESULT_PAGE = ctx.pageSize || PAGE; // 1.5.4: the guest agent returns far more per call
  const tmp = `/tmp/.portal-out-${crypto.randomBytes(8).toString('hex')}`;
  const first = await exec(ctx, `${prefix} ( umask 077; ${pipeline} | gzip -c | base64 -w0 > ${tmp} ); S=$(wc -c < ${tmp}); echo "$S"; head -c ${RESULT_PAGE} ${tmp}; [ "$S" -le ${RESULT_PAGE} ] && rm -f ${tmp}; true`, { failure, timeout });
  let output = String(first.stdout || '');
  let headerLine = '';
  if (header) {
    const cut = output.indexOf('\n');
    headerLine = cut < 0 ? output : output.slice(0, cut);
    output = cut < 0 ? '' : output.slice(cut + 1);
  }
  const cut = output.indexOf('\n');
  const total = Number(cut < 0 ? output : output.slice(0, cut));
  if (!Number.isSafeInteger(total) || total < 0) throw bad(failure || 'The file operation failed');
  let encoded = cut < 0 ? '' : output.slice(cut + 1).trim();
  if (total > RESULT_PAGE * MAX_PAGES) {
    await exec(ctx, `rm -f ${tmp}`).catch(() => {});
    throw bad('The result is too large to be loaded here');
  }
  try {
    for (let offset = RESULT_PAGE; offset < total; offset += RESULT_PAGE) {
      const last = offset + RESULT_PAGE >= total;
      const page = await exec(ctx, `tail -c +${offset + 1} ${tmp} | head -c ${RESULT_PAGE}${last ? `; rm -f ${tmp}` : ''}`, { failure });
      encoded += String(page.stdout || '').trim();
    }
  } catch (error) {
    await exec(ctx, `rm -f ${tmp}`).catch(() => {});
    throw error;
  }
  if (encoded.length !== total) throw bad(failure || 'The file operation failed');
  let buffer;
  try { buffer = total ? zlib.gunzipSync(Buffer.from(encoded, 'base64')) : Buffer.alloc(0); }
  catch (_) { throw bad(failure || 'The file operation failed'); }
  return { header: headerLine, buffer };
}

/* Short cache of folder listings: going back and forth does not ask the container again.
   Every change through the file manager drops the entries of that installation. */
const listCache = new Map();
function invalidate(deploymentId) {
  const prefix = `${deploymentId}:`;
  for (const key of listCache.keys()) if (key.startsWith(prefix)) listCache.delete(key);
}
function sortEntries(entries) {
  return entries.sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) : (a.type === 'dir' ? -1 : 1)));
}

// Name, type, size, time, mode, owner, group and link target in one command, NUL separated.
async function listRich(ctx, root, rel) {
  const prefix = `${guard(root, rel)} ${rel ? '' : 'mkdir -p -- "$P";'} [ -d "$P" ] || ${NOT_FOUND('Folder')}; cd -- "$P" || { echo "PORTAL:The folder cannot be opened" >&2; exit 4; };`;
  const pipeline = `find . -mindepth 1 -maxdepth 1 -printf '%y\\0%Y\\0%s\\0%T@\\0%m\\0%u\\0%g\\0%l\\0%f\\0' 2>/dev/null | head -z -n ${9 * (MAX_LIST_ENTRIES + 1)}`;
  const viaAgent = await agent(ctx, { op: 'list', root, path: rel, max: MAX_LIST_ENTRIES }, { failure: 'The folder could not be read' });
  const buffer = viaAgent ? unpack(viaAgent.stdout, 'The folder could not be read')
    : (await readPaged(ctx, prefix, pipeline, { failure: 'The folder could not be read' })).buffer;
  const entries = parseEntries(buffer);
  return { entries: entries.slice(0, MAX_LIST_ENTRIES), truncated: entries.length > MAX_LIST_ENTRIES, transport: viaAgent ? 'agent' : 'shell' };
}

// Nine NUL separated fields per entry; the last one is the name (listing) or the path
// below the searched folder (search).
function parseEntries(buffer) {
  const fields = buffer.toString('utf8').split('\0');
  const entries = [];
  for (let i = 0; i + 8 < fields.length; i += 9) {
    const [kind, targetKind, size, mtime, mode, owner, group, target, last] = fields.slice(i, i + 9);
    if (!last) continue;
    const name = last.slice(last.lastIndexOf('/') + 1);
    const link = kind === 'l';
    const isDir = kind === 'd' || (link && targetKind === 'd');
    entries.push({
      name,
      ...(last !== name ? { path: last } : {}),
      type: isDir ? 'dir' : 'file',
      link,
      target: link ? target : null,
      broken: link && !['d', 'f'].includes(targetKind),
      special: !['d', 'f', 'l'].includes(kind),
      size: isDir ? null : Number(size) || 0,
      modified: Number(mtime) ? new Date(Number(mtime) * 1000).toISOString() : null,
      mode: /^[0-7]{3,4}$/.test(mode) ? mode : null,
      owner: owner || null,
      group: group || null
    });
  }
  return entries;
}

/**
 * 1.5.3: recursive search by name below a folder (case-insensitive, part of the name).
 * At most MAX_SEARCH_RESULTS entries; the search ends after 30 seconds.
 */
const MAX_SEARCH_RESULTS = 500;
async function searchFolder(deploymentId, { userId, path: relInput = '', query }) {
  const t = await openFiles(deploymentId, userId);
  const { ctx, root } = t;
  const rel = cleanRel(relInput);
  const term = String(query || '').trim();
  if (term.length < 2) throw bad('Enter at least two characters to search');
  if (term.length > 100 || /[\0\r\n/]/.test(term)) throw bad('Invalid search term');
  // The term is taken literally: characters with a meaning for find are escaped.
  const pattern = `*${term.replace(/[\\*?[\]]/g, '\\$&')}*`;
  const failure = 'The search failed';
  if (t.driver) {
    const found = await t.driver.search(t, rel, term, MAX_SEARCH_RESULTS);
    return { path: rel, query: term, entries: sortEntries(found.slice(0, MAX_SEARCH_RESULTS)), truncated: found.length > MAX_SEARCH_RESULTS };
  }
  const viaAgent = await agent(ctx, { op: 'search', root, path: rel, max: MAX_SEARCH_RESULTS, pattern }, { timeout: 30000, failure });
  let buffer;
  if (viaAgent) buffer = unpack(viaAgent.stdout, failure);
  else {
    const prefix = `${guard(root, rel)} [ -d "$P" ] || ${NOT_FOUND('Folder')}; cd -- "$P" || { echo "PORTAL:The folder cannot be opened" >&2; exit 4; };`;
    const pipeline = `find . -mindepth 1 -iname ${q(pattern)} -printf '%y\\0%Y\\0%s\\0%T@\\0%m\\0%u\\0%g\\0%l\\0%P\\0' 2>/dev/null | head -z -n ${9 * (MAX_SEARCH_RESULTS + 1)}`;
    buffer = (await readPaged(ctx, prefix, pipeline, { failure, timeout: 30000 })).buffer;
  }
  const entries = parseEntries(buffer).map((entry) => ({ ...entry, path: entry.path || entry.name }));
  return { path: rel, query: term, entries: sortEntries(entries.slice(0, MAX_SEARCH_RESULTS)), truncated: entries.length > MAX_SEARCH_RESULTS };
}

// The listing before 1.5.1 (containers without GNU head -z): at most about 500 entries
// arrive completely through the node agent.
async function listLegacy(ctx, root, rel) {
  const command = `${guard(root, rel)} ${rel ? '' : 'mkdir -p -- "$P";'} [ -d "$P" ] || ${NOT_FOUND('Folder')}; cd -- "$P" && find . -mindepth 1 -maxdepth 1 -printf '%y\\t%Y\\t%s\\t%T@\\t%f\\n' 2>/dev/null | head -n ${LEGACY_LIST_ENTRIES + 1}`;
  const result = await exec(ctx, command, { failure: 'The folder could not be read' });
  const output = String(result.stdout || '');
  const lines = output.split('\n').filter(Boolean);
  const entries = lines.slice(0, LEGACY_LIST_ENTRIES).map((line) => {
    const [type, target, size, mtime, ...nameParts] = line.split('\t');
    const name = nameParts.join('\t');
    const isDir = type === 'd' || (type === 'l' && target === 'd');
    return { name, type: isDir ? 'dir' : 'file', link: type === 'l', target: null, broken: false, special: false,
      size: isDir ? null : Number(size) || 0, modified: Number(mtime) ? new Date(Number(mtime) * 1000).toISOString() : null, mode: null, owner: null, group: null };
  }).filter((entry) => entry.name && entry.modified);
  return { entries, truncated: lines.length > LEGACY_LIST_ENTRIES || output.startsWith('[earlier output omitted') };
}

async function listFolder(deploymentId, { userId, path: relInput = '', fresh = false }) {
  const t = await openFiles(deploymentId, userId);
  const { ctx, root, dep } = t;
  const rel = cleanRel(relInput);
  const cacheKey = `${dep.id}:${rel}`;
  const cached = listCache.get(cacheKey);
  let listing = !fresh && cached && Date.now() - cached.at < LIST_CACHE_MS ? cached.listing : null;
  const fromCache = !!listing;
  if (!listing) {
    try {
      listing = t.driver ? { ...(await t.driver.list(t, rel, MAX_LIST_ENTRIES)), transport: t.kind } : await listRich(ctx, root, rel);
      if (!t.driver && t.kind === 'vm') listing.transport = 'vm';
    } catch (error) {
      if (t.driver) throw error;
      // Own messages (not found, outside the folder) and a missing channel are final.
      if (error.portalCode || error.statusCode === HTTP_STATUS.CONFLICT || error.status === HTTP_STATUS.CONFLICT) throw error;
      listing = await listLegacy(ctx, root, rel);
    }
    sortEntries(listing.entries);
    if (listCache.size > 300) listCache.clear();
    listCache.set(cacheKey, { at: Date.now(), listing });
  }
  return {
    app: dep.server
      ? { id: dep.id, name: dep.app_name, hostname: dep.hostname, resourceId: dep.resource_id, server: true }
      : { id: dep.id, name: dep.app_name, hostname: dep.hostname, resourceId: dep.resource_id || null, logoUrl: dep.app_id ? `/app-store/logos/app/${dep.app_id}` : `/app-store/logos/deployment/${dep.id}` },
    kind: t.kind,
    windows: t.kind === 'windows',
    root,
    path: rel,
    entries: listing.entries,
    truncated: listing.truncated,
    cached: fromCache,
    limits: { editBytes: MAX_EDIT_BYTES, uploadBytes: MAX_UPLOAD_BYTES, downloadBytes: MAX_DOWNLOAD_BYTES, chunkBytes: UPLOAD_CHUNK_BYTES },
    transport: listing.transport || 'shell',
    capabilities: { batch: true, resumableUpload: true, streamDownload: STREAMING, archive: STREAMING, versions: true, tail: true, search: true, preview: STREAMING,
      // 1.5.4: Windows packs folders as zip; SFTP cannot copy on the server side
      archiveFormat: t.kind === 'windows' ? 'zip' : 'tar.gz', copy: t.kind !== 'sftp', restart: t.kind === 'app' }
  };
}

async function readChunks(ctx, root, rel, size) {
  const parts = [];
  for (let offset = 0; offset < size; offset += READ_CHUNK) {
    const result = await exec(ctx, `${guard(root, rel)} tail -c +${offset + 1} -- "$P" | head -c ${READ_CHUNK} | base64 -w0`, { failure: 'The file could not be read' });
    parts.push(Buffer.from(String(result.stdout || '').trim(), 'base64'));
  }
  return Buffer.concat(parts);
}

const BINARY_CHECK = (source) => `A=$(${source} | wc -c); B=$(${source} | tr -d '\\000' | wc -c)`;
const MAX_TAIL_BYTES = 256 * 1024;

async function readTextFile(deploymentId, { userId, path: relInput, apiBase, tail = 0 }) {
  const t = await openFiles(deploymentId, userId);
  const { ctx, root } = t;
  const rel = cleanRel(relInput);
  if (!rel) throw bad('Choose a file');
  const tailBytes = Number(tail) > 0 ? Math.min(Math.max(Math.floor(Number(tail)), 1024), MAX_TAIL_BYTES) : 0;
  if (t.driver) {
    const file = await t.driver.read(t, rel, { tail: tailBytes, maxBytes: MAX_EDIT_BYTES });
    if (file.binary) throw bad('This is a binary file and cannot be edited here. Download it instead.');
    if (!tailBytes && file.size > MAX_EDIT_BYTES) throw bad('The file is too large to edit here (max 512 KB). Download it or open only the end of it.');
    return { path: rel, size: tailBytes ? file.size : file.buffer.length, content: file.buffer.toString('utf8'), version: file.version || null,
      truncated: !!tailBytes && file.size > file.buffer.length, ...(tailBytes ? { tail: tailBytes } : {}) };
  }
  // 1.5.2: one action of the agent for every size (no transfer URL, no pages).
  const viaAgent = await agent(ctx, { op: 'read', root, path: rel, mode: tailBytes ? 'tail' : 'text', limit: tailBytes || MAX_EDIT_BYTES }, { failure: 'The file could not be read' });
  if (viaAgent) {
    const output = String(viaAgent.stdout || '');
    const newline = output.indexOf('\n');
    const head = output.slice(0, newline < 0 ? undefined : newline).trim().split(/\s+/);
    const [size, sample, clean] = head.slice(0, 3).map(Number);
    if (![size, sample, clean].every(Number.isFinite)) throw bad('The file could not be read');
    if (sample !== clean) throw bad('This is a binary file and cannot be edited here. Download it instead.');
    if (!tailBytes && size > MAX_EDIT_BYTES) throw bad('The file is too large to edit here (max 512 KB). Download it or open only the end of it.');
    const buffer = unpack(newline < 0 ? '' : output.slice(newline + 1), 'The file could not be read');
    return { path: rel, size: tailBytes ? size : buffer.length, content: buffer.toString('utf8'), version: /^\d+\.\d+$/.test(head[3] || '') ? head[3] : null,
      truncated: !!tailBytes && size > buffer.length, ...(tailBytes ? { tail: tailBytes } : {}) };
  }
  if (tailBytes) {
    // 1.5.1: only the end of a large file (logs); "load more" asks for a larger tail.
    const prefix = `${guard(root, rel)} [ -f "$P" ] || ${NOT_FOUND('File')}; ${BINARY_CHECK('tail -c 8000 -- "$P"')}; [ "$A" = "$B" ] || { echo "PORTAL:BINARY" >&2; exit 8; }; echo "$(stat -c '%s %Y.%s' -- "$P")";`;
    let paged;
    try { paged = await readPaged(ctx, prefix, `tail -c ${tailBytes} -- "$P"`, { failure: 'The file could not be read', header: true }); }
    catch (error) {
      if (error.portalCode === 'BINARY') throw bad('This is a binary file and cannot be edited here. Download it instead.');
      throw error;
    }
    const [size, version] = paged.header.trim().split(/\s+/);
    return { path: rel, size: Number(size) || paged.buffer.length, content: paged.buffer.toString('utf8'), version: version || null, truncated: Number(size) > paged.buffer.length, tail: tailBytes };
  }
  // One command: size, binary check, version and – for files up to one page – the content.
  const inline = ctx.pageSize ? MAX_EDIT_BYTES : READ_CHUNK; // 1.5.4: VMs return the whole file at once
  const command = `${guard(root, rel)} [ -f "$P" ] || ${NOT_FOUND('File')}; S=$(stat -c %s -- "$P"); ${BINARY_CHECK('head -c 8000 -- "$P"')}; echo "$S $A $B $(stat -c %Y.%s -- "$P")"; if [ "$S" -le ${inline} ] && [ "$A" = "$B" ]; then head -c ${inline} -- "$P" | base64 -w0; fi`;
  const result = await exec(ctx, command, { failure: 'The file could not be read' });
  const output = String(result.stdout || '');
  const newline = output.indexOf('\n');
  const head = output.slice(0, newline < 0 ? undefined : newline).trim().split(/\s+/);
  const [size, sample, clean] = head.slice(0, 3).map(Number);
  const version = /^\d+\.\d+$/.test(head[3] || '') ? head[3] : null;
  if (![size, sample, clean].every(Number.isFinite)) throw bad('The file could not be read');
  if (sample !== clean) throw bad('This is a binary file and cannot be edited here. Download it instead.');
  if (size > MAX_EDIT_BYTES) throw bad('The file is too large to edit here (max 512 KB). Download it or open only the end of it.');
  let buffer;
  if (size <= inline) {
    buffer = Buffer.from(newline < 0 ? '' : output.slice(newline + 1).trim(), 'base64');
  } else {
    const file = await fetchToTemp(ctx, root, rel, apiBase, { maxBytes: MAX_EDIT_BYTES, textCheck: true });
    try { buffer = fs.readFileSync(file); } finally { removeFile(file); }
  }
  return { path: rel, size: buffer.length, content: buffer.toString('utf8'), version, truncated: false };
}

// Shell snippet: resolve the parent folder below the root into $D, check it and
// that the target name is not an existing folder, then cd into it.
// 1.5.1: the name is set once as $N (long names no longer blow the command limit); with
// `expect` (mtime.size from reading) an existing file must still be that version.
const ENTER_TARGET = (root, parentRel, name, expect = '') => `N=${q(name)}; ${guard(root, parentRel, 'D')} [ -d "$D" ] || ${NOT_FOUND('Folder')}; [ -d "$D/$N" ] && { echo "PORTAL:A folder with this name already exists" >&2; exit 5; }; cd -- "$D" || exit 4;${expect ? ` if [ -e "$N" ] && [ "$(stat -c %Y.%s -- "$N")" != ${q(expect)} ]; then echo "PORTAL:CHANGED" >&2; exit 10; fi;` : ''}`;

// Moves the temp file $T onto $N (in the current folder): keeps owner and mode
// of an existing file, new files get the owner of the folder.
const FINALIZE = (tmp) => `T=${q(tmp)}; if [ -e "$N" ]; then chown --reference="$N" "$T" 2>/dev/null; chmod --reference="$N" "$T" 2>/dev/null; else chown --reference=. "$T" 2>/dev/null; chmod 644 "$T"; fi; mv -f -- "$T" "$N" && stat -c 'V %Y.%s' -- "$N" && sha256sum -- "$N"`;

const MAX_COMMAND = 1950;
const shaFrom = (stdout) => String(stdout || '').trim().split('\n').pop().trim().split(/\s+/)[0];
const versionFrom = (stdout) => (/^V (\d+\.\d+)$/m.exec(String(stdout || '')) || [])[1] || null;
const written = (stdout) => ({ sha: shaFrom(stdout), version: versionFrom(stdout) });

// Chunked base64 transfer through the command channel (small files). The
// first chunk travels with the folder checks; a file that fits into one
// command is written completely in a single command.
async function pushChunks(ctx, root, parentRel, name, buffer, expect = '') {
  const id = crypto.randomBytes(6).toString('hex');
  const staging = `.portal-upload-${id}.b64`;
  const tmp = `.portal-upload-${id}.tmp`;
  const payload = zlib.gzipSync(buffer).toString('base64');
  const enter = ENTER_TARGET(root, parentRel, name, expect);
  const decode = `base64 -d ${staging} | gunzip > ${tmp} && rm -f -- ${staging} && ${FINALIZE(tmp)}`;
  const single = `${enter} printf '%s' '${payload}' > ${staging} && ${decode}`;
  if (single.length <= MAX_COMMAND) {
    return written((await exec(ctx, single, { failure: 'The file could not be written' })).stdout);
  }
  const firstRoom = MAX_COMMAND - enter.length - staging.length - 60;
  if (firstRoom < 200) throw bad('Path is too long');
  const first = await exec(ctx, `${enter} printf '%s' '${payload.slice(0, firstRoom)}' > ${staging} && printf '%s' "$D"`, { failure: 'The file could not be transferred' });
  const dir = String(first.stdout || '');
  if (!dir.startsWith('/')) throw bad('The target folder could not be prepared');
  const stagingPath = `${dir}/${staging}`;
  const chunkSize = Math.min(1800, MAX_COMMAND - q(stagingPath).length - 30);
  if (chunkSize < 200) throw bad('Path is too long');
  try {
    for (let offset = firstRoom; offset < payload.length; offset += chunkSize) {
      await exec(ctx, `printf '%s' '${payload.slice(offset, offset + chunkSize)}' >> ${q(stagingPath)}`, { failure: 'The file could not be transferred' });
    }
    return written((await exec(ctx, `N=${q(name)}; cd -- ${q(dir)} && ${decode}`, { failure: 'The file could not be written' })).stdout);
  } catch (error) {
    await exec(ctx, `rm -f -- ${q(stagingPath)} ${q(`${dir}/${tmp}`)}`).catch(() => {});
    throw error;
  }
}

const FETCH_FAILED = ['NOFETCH', 'FETCHFAIL'];

// The container downloads the file from a one-time portal URL – one command. 1.5.1: an
// interrupted download continues where it stopped (up to three attempts) and the bytes
// served are reported to `progress.delivered`.
async function pullFromPortal(ctx, root, parentRel, name, file, size, apiBase, { expect = '', progress = null } = {}) {
  const token = createTransfer({ kind: 'get', file, size, progress });
  const tmp = `.portal-upload-${crypto.randomBytes(6).toString('hex')}.tmp`;
  try {
    const url = transferUrl(apiBase, token);
    const command = `${ENTER_TARGET(root, parentRel, name, expect)} U=${q(url)}; T=${q(tmp)}; if command -v curl >/dev/null 2>&1; then n=0; until curl -fsSL -A ${AGENT} -C - --max-time ${TRANSFER_SECONDS} -o "$T" "$U"; do n=$((n+1)); [ "$n" -ge 3 ] && { rm -f -- "$T"; echo "PORTAL:FETCHFAIL" >&2; exit 6; }; sleep 2; done; elif command -v wget >/dev/null 2>&1; then wget -q -U ${AGENT} -T ${TRANSFER_SECONDS} -O "$T" "$U" || { rm -f -- "$T"; echo "PORTAL:FETCHFAIL" >&2; exit 6; }; else echo "PORTAL:NOFETCH" >&2; exit 6; fi; ${FINALIZE(tmp)}`;
    const result = await exec(ctx, command, { timeout: 890000, failure: 'The file could not be written' });
    return written(result.stdout);
  } finally {
    dropTransfer(token);
  }
}

function fileSha256(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (chunk) => hash.update(chunk)).on('end', () => resolve(hash.digest('hex'))).on('error', reject);
  });
}

// 1.5.2: content up to 512 KB travels with the request; larger files are loaded by the
// agent from the transfer URL and piped into the container. null = no such agent.
const AGENT_INLINE_BYTES = 512 * 1024;
const AGENT_TRANSFER_MS = 3 * 60 * 60 * 1000;
async function agentWrite({ ctx, root, parent, name, buffer, file, size, expect, progress }) {
  const base = { root, parent, name, expect: expect || '', size };
  if (size <= AGENT_INLINE_BYTES) {
    const content = buffer || fs.readFileSync(file);
    const result = await agent(ctx, { ...base, op: 'write', content: zlib.gzipSync(content).toString('base64') }, { failure: 'The file could not be written' });
    return result ? written(result.stdout) : null;
  }
  let temp = null;
  let source = file;
  if (!source) { temp = newTempFile(); fs.writeFileSync(temp, buffer, { mode: 0o600 }); source = temp; }
  const token = createTransfer({ kind: 'get', file: source, size, progress });
  try {
    const result = await agent(ctx, { ...base, op: 'upload', token }, { timeout: AGENT_TRANSFER_MS, transfer: true, failure: 'The file could not be written' });
    return result ? written(result.stdout) : null;
  } finally {
    dropTransfer(token);
    removeFile(temp);
  }
}

async function writeBuffer({ ctx, root, rel, buffer = null, file = null, size, apiBase, expect = '', progress = null, expectedSha = '', target = null }) {
  const { parent, name } = splitRel(rel);
  cleanName(name);
  const expected = expectedSha || (buffer ? crypto.createHash('sha256').update(buffer).digest('hex') : await fileSha256(file));
  let actual;
  try {
    // 1.5.4: Windows VMs and SFTP write through their driver.
    actual = target?.driver ? await target.driver.write(target, { parent, name, buffer, file, size, expect, progress, apiBase, expected }) : null;
    if (!actual) actual = await agentWrite({ ctx, root, parent, name, buffer, file, size, expect, progress });
    if (actual) { /* written through the node agent */ }
    // Tiny files go along with the command itself; everything else is fetched
    // by the container in one command (chunks only as fallback).
    else if (buffer && size <= DIRECT_PUSH_BYTES && zlib.gzipSync(buffer).length <= 900) {
      actual = await pushChunks(ctx, root, parent, name, buffer, expect);
    } else {
      let source = file;
      let temp = null;
      if (!source) { temp = newTempFile(); fs.writeFileSync(temp, buffer, { mode: 0o600 }); source = temp; }
      try {
        actual = await pullFromPortal(ctx, root, parent, name, source, size, apiBase, { expect, progress });
      } catch (error) {
        if (!FETCH_FAILED.includes(error.portalCode)) throw error;
        if (size > MAX_CHUNKED_UPLOAD) {
          throw bad('The container could not download the file from the portal. Files larger than 192 KB need a connection from the container to the portal address. Check DNS and the firewall of the container.');
        }
        actual = await pushChunks(ctx, root, parent, name, buffer || fs.readFileSync(source), expect);
      } finally {
        removeFile(temp);
      }
    }
  } catch (error) {
    if (error.portalCode === 'CHANGED') throw bad('The file was changed in the meantime. Load it again or save once more to overwrite it.', HTTP_STATUS.CONFLICT);
    if (error.portalCode === 'INCOMPLETE') throw bad('The transfer was interrupted. Please try again.');
    throw error;
  }
  if (actual.sha !== expected) throw bad('The file was damaged during the transfer. Please try again.');
  return { path: rel, size, version: actual.version, sha256: expected };
}

async function writeTextFile(deploymentId, { userId, path: relInput, content, apiBase, version = '' }) {
  const t = await openFiles(deploymentId, userId);
  const { ctx, root, dep } = t;
  const rel = cleanRel(relInput);
  if (!rel) throw bad('Choose a file');
  if (typeof content !== 'string') throw bad('Content is missing');
  const buffer = Buffer.from(content, 'utf8');
  if (buffer.length > MAX_EDIT_BYTES) throw bad('The file is too large (max 512 KB)');
  const expect = /^\d+\.\d+$/.test(String(version || '')) ? String(version) : '';
  try { return await writeBuffer({ ctx, root, rel, buffer, size: buffer.length, apiBase, expect, target: t }); }
  finally { invalidate(dep.id); }
}

// The route stores the request body in a temp file first.
async function storeUpload(req) {
  const declared = Number(req.get('content-length') || 0);
  if (declared > LEGACY_UPLOAD_BYTES) throw bad('The file is too large (max 200 MB)', 413);
  const file = newTempFile();
  await new Promise((resolve, reject) => {
    let bytes = 0;
    const out = fs.createWriteStream(file, { mode: 0o600 });
    req.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > LEGACY_UPLOAD_BYTES) { req.destroy(); out.destroy(); reject(bad('The file is too large (max 200 MB)', 413)); }
    });
    req.pipe(out);
    out.on('finish', resolve);
    out.on('error', reject);
    req.on('error', reject);
  }).catch((error) => { removeFile(file); throw error; });
  return { file, size: fs.statSync(file).size };
}

async function uploadFile(deploymentId, { userId, folder = '', name, file, size, apiBase }) {
  try {
    const { ctx, root, dep } = await openFiles(deploymentId, userId);
    const parent = cleanRel(folder);
    const fileName = newName(name);
    const rel = parent ? `${parent}/${fileName}` : fileName;
    const buffer = size <= MAX_CHUNKED_UPLOAD ? fs.readFileSync(file) : null;
    invalidate(dep.id);
    return await writeBuffer({ ctx, root, rel, buffer, file: buffer ? null : file, size, apiBase });
  } finally {
    removeFile(file);
  }
}

// Copies a file from the container into a local temp file. One command: the
// container reports the size and sends the file to a one-time portal URL;
// chunked reading is the fallback for small files.
async function fetchToTemp(ctx, root, rel, apiBase, { maxBytes = LEGACY_UPLOAD_BYTES, textCheck = false } = {}) {
  const file = newTempFile();
  const token = createTransfer({ kind: 'put', file, maxBytes });
  try {
    const url = transferUrl(apiBase, token);
    const check = textCheck
      ? `A=$(head -c 8000 -- "$P" | wc -c); B=$(head -c 8000 -- "$P" | tr -d '\\000' | wc -c); [ "$A" = "$B" ] || { echo "PORTAL:This is a binary file and cannot be edited here. Download it instead." >&2; exit 8; };`
      : '';
    const command = `${guard(root, rel)} [ -f "$P" ] || ${NOT_FOUND('File')}; S=$(stat -c %s -- "$P"); echo "$S"; [ "$S" -le ${maxBytes} ] || { echo "PORTAL:TOOLARGE" >&2; exit 7; }; ${check} U=${q(url)}; if command -v curl >/dev/null 2>&1; then curl -fsS -A HostingPortal-FileTransfer --max-time 870 -T "$P" "$U" >/dev/null; elif command -v wget >/dev/null 2>&1; then wget -q -U HostingPortal-FileTransfer -T 870 --method=PUT --header='Content-Type: application/octet-stream' --body-file="$P" -O /dev/null "$U"; else echo "PORTAL:NOFETCH" >&2; exit 6; fi || { echo "PORTAL:FETCHFAIL" >&2; exit 6; }`;
    let size = 0;
    try {
      const result = await exec(ctx, command, { timeout: 890000, failure: 'The file could not be read' });
      size = Number(String(result.stdout || '').trim().split('\n')[0]) || 0;
      const entry = transfers.get(token);
      if (!entry || entry.received !== size) throw Object.assign(bad('The file could not be read'), { portalCode: 'FETCHFAIL', stdout: result.stdout });
    } catch (error) {
      if (error.portalCode === 'TOOLARGE') throw bad(textCheck ? 'The file is too large to edit here (max 512 KB). Download it instead.' : 'The file is too large to download here (max 200 MB)');
      if (!FETCH_FAILED.includes(error.portalCode)) throw error;
      size = Number(String(error.stdout || '').trim().split('\n')[0]) || 0;
      if (size > MAX_CHUNKED_DOWNLOAD) throw bad('The container could not send the file to the portal. Files larger than 4 MB need a connection from the container to the portal.');
      fs.writeFileSync(file, await readChunks(ctx, root, rel, size), { mode: 0o600 });
    }
    return file;
  } catch (error) {
    removeFile(file);
    throw error;
  } finally {
    dropTransfer(token);
  }
}

// Returns a local temp file with the content; the caller streams and deletes it.
async function downloadFile(deploymentId, { userId, path: relInput, apiBase }) {
  const { ctx, root } = await openFiles(deploymentId, userId);
  const rel = cleanRel(relInput);
  if (!rel) throw bad('Choose a file');
  const file = await fetchToTemp(ctx, root, rel, apiBase);
  return { file, name: splitRel(rel).name, size: fs.statSync(file).size };
}

async function createFolder(deploymentId, { userId, folder = '', name }) {
  const t = await openFiles(deploymentId, userId);
  const { ctx, root, dep } = t;
  invalidate(dep.id);
  const parent = cleanRel(folder);
  const folderName = newName(name);
  if (t.driver) { await t.driver.mkdir(t, parent, folderName); return { path: parent ? `${parent}/${folderName}` : folderName }; }
  if (await agent(ctx, { op: 'mkdir', root, parent, name: folderName }, { failure: 'The folder could not be created' })) return { path: parent ? `${parent}/${folderName}` : folderName };
  await exec(ctx, `${guard(root, parent, 'D')} [ -d "$D" ] || ${NOT_FOUND('Folder')}; cd -- "$D" && { [ -e ${q(folderName)} ] && { echo "PORTAL:An entry with this name already exists" >&2; exit 5; }; mkdir -- ${q(folderName)} && chown --reference=. ${q(folderName)} 2>/dev/null; true; }`, { failure: 'The folder could not be created' });
  return { path: parent ? `${parent}/${folderName}` : folderName };
}

async function renameEntry(deploymentId, { userId, path: relInput, name }) {
  const t = await openFiles(deploymentId, userId);
  const { ctx, root, dep } = t;
  invalidate(dep.id);
  const rel = cleanRel(relInput);
  if (!rel) throw bad('The file manager folder itself cannot be renamed');
  const { parent, name: oldName } = splitRel(rel);
  const renamed = newName(name);
  if (t.driver) { await t.driver.rename(t, parent, oldName, renamed); return { path: parent ? `${parent}/${renamed}` : renamed }; }
  if (!(await agent(ctx, { op: 'rename', root, parent, name: oldName, newName: renamed }, { failure: 'The entry could not be renamed' }))) {
    await exec(ctx, `${guard(root, parent, 'D')} [ -d "$D" ] || ${NOT_FOUND('Folder')}; cd -- "$D" && { [ -e ${q(oldName)} ] || [ -L ${q(oldName)} ] || ${NOT_FOUND('Entry')}; [ -e ${q(renamed)} ] && { echo "PORTAL:An entry with this name already exists" >&2; exit 5; }; mv -- ${q(oldName)} ${q(renamed)}; }`, { failure: 'The entry could not be renamed' });
  }
  return { path: parent ? `${parent}/${renamed}` : renamed };
}

async function deleteEntry(deploymentId, { userId, path: relInput }) {
  const t = await openFiles(deploymentId, userId);
  const { ctx, root, dep } = t;
  invalidate(dep.id);
  const rel = cleanRel(relInput);
  if (!rel) throw bad('The file manager folder itself cannot be deleted');
  const { parent, name } = splitRel(rel);
  const viaAgent = t.driver
    ? { stdout: (await t.driver.batch(t, { action: 'delete', items: [[parent, name]], target: '', overwrite: false })).map((state, index) => `${state}${index + 1}`).join('\n') }
    : await agent(ctx, { op: 'batch', root, action: 'delete', target: '', overwrite: false, items: [[parent, name]] }, { timeout: 300000, failure: 'The entry could not be deleted' });
  if (viaAgent) {
    const state = String(viaAgent.stdout || '').trim();
    if (state === '?1') throw bad('Entry not found');
    if (state !== '+1') throw bad('The entry could not be deleted');
    return { path: rel };
  }
  await exec(ctx, `${guard(root, parent, 'D')} [ -d "$D" ] || ${NOT_FOUND('Folder')}; cd -- "$D" && { [ -e ${q(name)} ] || [ -L ${q(name)} ] || ${NOT_FOUND('Entry')}; rm -rf -- ${q(name)}; }`, { timeout: 300000, failure: 'The entry could not be deleted' });
  return { path: rel };
}

/* ------------------------------------------------- BATCH (1.5.1) */

// Shell function g: resolves <root>/$1 into $p and aborts unless it stays below the root.
const GUARD_FN = (root) => `R=$(realpath -m -- ${q(root)}); [ "$R" = / ] && R=; g(){ p=$(realpath -m -- "$R/$1"); case "$p" in "$R"|"$R"/*) ;; *) echo "PORTAL:The path is outside the file manager folder" >&2; exit 3;; esac; };`;
const MAX_BATCH = 500;

/**
 * Deletes, moves or copies several entries with as few commands as possible. Entries of
 * the same folder share one command; a command is cut before the 2000 character limit.
 * Result per entry: done, exists (target name taken), missing or failed.
 */
async function batchEntries(deploymentId, { userId, action, paths, target = '', overwrite = false }) {
  const t = await openFiles(deploymentId, userId);
  const { ctx, root, dep } = t;
  if (!['delete', 'move', 'copy'].includes(action)) throw bad('Unknown file action');
  const list = [...new Set((Array.isArray(paths) ? paths : []).map(cleanRel))];
  if (!list.length) throw bad('Choose at least one entry');
  if (list.length > MAX_BATCH) throw bad(`At most ${MAX_BATCH} entries per action`);
  if (list.includes('')) throw bad('The file manager folder itself cannot be changed');
  const targetRel = action === 'delete' ? '' : cleanRel(target);
  if (action !== 'delete') {
    for (const rel of list) {
      if (targetRel === rel || targetRel.startsWith(`${rel}/`)) throw bad('A folder cannot be moved or copied into itself');
      if (action === 'move' && splitRel(rel).parent === targetRel) throw bad('The entry is already in this folder');
    }
  }
  const groups = new Map();
  for (const rel of list) {
    const { parent, name } = splitRel(rel);
    cleanName(name);
    if (!groups.has(parent)) groups.set(parent, []);
    groups.get(parent).push({ rel, name });
  }
  const operation = {
    delete: 'rm -rf -- "$n"',
    move: `mv ${overwrite ? '-f' : '-n'} -- "$n" "$T/"`,
    copy: `cp -a ${overwrite ? '-f' : '-n'} -- "$n" "$T/"`
  }[action];
  const exists = action === 'delete' || overwrite ? '' : 'if [ -e "$T/$n" ] || [ -L "$T/$n" ]; then echo "=$i"; continue; fi; ';
  const results = [];
  invalidate(dep.id);
  const stateOf = (state) => (state === '+' ? 'done' : state === '=' ? 'exists' : state === '?' ? 'missing' : 'failed');
  // 1.5.2: all entries in one action of the agent, whatever their number or names.
  const ordered = [...groups].flatMap(([parent, items]) => items.map((item) => ({ ...item, parent })));
  const viaAgent = t.driver
    ? { stdout: (await t.driver.batch(t, { action, target: targetRel, overwrite: overwrite === true, items: ordered.map((item) => [item.parent, item.name]) })).map((state, index) => `${state}${index + 1}`).join('\n') }
    : await agent(ctx, { op: 'batch', root, action, target: targetRel, overwrite: overwrite === true, items: ordered.map((item) => [item.parent, item.name]) },
      { timeout: 600000, failure: 'The entries could not be changed' });
  if (viaAgent) {
    const states = new Map();
    for (const line of String(viaAgent.stdout || '').split('\n')) {
      const match = /^([+\-=?])(\d+)$/.exec(line.trim());
      if (match) states.set(Number(match[2]), match[1]);
    }
    ordered.forEach((item, index) => results.push({ path: item.rel, status: stateOf(states.get(index + 1)) }));
    groups.clear();
  }
  for (const [parent, items] of groups) {
    const head = `${GUARD_FN(root)}${action === 'delete' ? '' : ` g ${q(targetRel)}; T=$p; [ -d "$T" ] || ${NOT_FOUND('Target folder')};`} g ${q(parent)}; cd -- "$p" || ${NOT_FOUND('Folder')}; i=0; for n in`;
    const tail = `; do i=$((i+1)); if [ ! -e "$n" ] && [ ! -L "$n" ]; then echo "?$i"; continue; fi; ${exists}if ${operation} 2>/dev/null; then echo "+$i"; else echo "-$i"; fi; done`;
    let batch = [];
    let length = head.length + tail.length;
    const flush = async () => {
      if (!batch.length) return;
      const current = batch;
      batch = [];
      length = head.length + tail.length;
      const result = await exec(ctx, `${head} ${current.map((item) => q(item.name)).join(' ')}${tail}`, { timeout: 600000, failure: 'The entries could not be changed' });
      const states = new Map();
      for (const line of String(result.stdout || '').split('\n')) {
        const match = /^([+\-=?])(\d+)$/.exec(line.trim());
        if (match) states.set(Number(match[2]), match[1]);
      }
      current.forEach((item, index) => {
        const state = states.get(index + 1);
        results.push({ path: item.rel, status: stateOf(state) });
      });
    };
    for (const item of items) {
      const cost = q(item.name).length + 1;
      if (head.length + tail.length + cost > MAX_COMMAND) throw bad('The path is too long for this operation');
      if (length + cost > MAX_COMMAND) await flush();
      batch.push(item);
      length += cost;
    }
    await flush();
  }
  invalidate(dep.id);
  return {
    action,
    target: targetRel,
    done: results.filter((item) => item.status === 'done').map((item) => item.path),
    failed: results.filter((item) => item.status !== 'done').map((item) => ({ path: item.path, reason: item.status }))
  };
}

/* ----------------------------------- RESUMABLE UPLOADS (1.5.1) */

const uploads = new Map();
const uploadView = (entry) => ({
  id: entry.id,
  name: entry.name,
  path: entry.rel,
  size: entry.size,
  received: entry.received,
  delivered: Math.min(entry.delivered || 0, entry.size),
  state: entry.state,
  error: entry.error || '',
  sha256: entry.sha256 || '',
  chunkBytes: UPLOAD_CHUNK_BYTES
});

function dropUpload(entry) {
  uploads.delete(entry.id);
  removeFile(entry.file);
}

setInterval(() => {
  const now = Date.now();
  for (const entry of uploads.values()) {
    if (entry.state === 'delivering') continue;
    if (now - entry.touched > (entry.state === 'receiving' ? UPLOAD_IDLE_MS : 5 * 60 * 1000)) dropUpload(entry);
  }
}, 60000).unref();

function ownUpload(id, userId) {
  const entry = uploads.get(String(id || ''));
  if (!entry || entry.userId !== userId) throw bad('Upload not found. Start it again.', HTTP_STATUS.NOT_FOUND);
  entry.touched = Date.now();
  return entry;
}

async function startUpload(deploymentId, { userId, folder = '', name, size }) {
  const { dep } = await openFiles(deploymentId, userId);
  const ref = deploymentId;
  const parent = cleanRel(folder);
  const fileName = newName(name);
  const bytes = Number(size);
  if (!Number.isSafeInteger(bytes) || bytes < 0) throw bad('The file size is missing');
  if (bytes > MAX_UPLOAD_BYTES) throw bad(`The file is too large (max ${sizeLabel(MAX_UPLOAD_BYTES)})`, 413);
  const rel = parent ? `${parent}/${fileName}` : fileName;
  if (rel.length > 400) throw bad('Path is too long (max 400 characters)');
  let mine = 0;
  let spooled = 0;
  for (const entry of uploads.values()) {
    if (entry.state === 'done' || entry.state === 'failed') continue;
    spooled += entry.size;
    if (entry.userId === userId) mine += 1;
  }
  if (mine >= MAX_UPLOADS_PER_USER) throw bad('Too many uploads at the same time. Wait until some are finished.', 429);
  if (spooled + bytes > SPOOL_BYTES) throw bad('The portal has no room for another upload right now. Try again when running uploads are finished.', 429);
  const entry = { id: crypto.randomBytes(16).toString('hex'), userId, deploymentId: dep.id, ref, rel, name: fileName, size: bytes, received: 0, delivered: 0,
    state: 'receiving', error: '', file: newTempFile(), busy: false, touched: Date.now() };
  fs.writeFileSync(entry.file, '', { mode: 0o600 });
  uploads.set(entry.id, entry);
  return uploadView(entry);
}

// One chunk at `offset`. A wrong offset answers 409 with the bytes received so far, so the
// browser continues from there after an interruption.
async function appendUpload(id, { userId, offset, req }) {
  const entry = ownUpload(id, userId);
  if (entry.state !== 'receiving') throw bad('This upload is already being finished', HTTP_STATUS.CONFLICT);
  if (entry.busy) throw bad('Another part of this upload is still running', HTTP_STATUS.CONFLICT);
  const start = Number(offset);
  if (!Number.isSafeInteger(start) || start !== entry.received) {
    req.resume();
    const error = bad('The upload continues at another position', HTTP_STATUS.CONFLICT);
    error.received = entry.received;
    throw error;
  }
  entry.busy = true;
  const before = entry.received;
  try {
    await new Promise((resolve, reject) => {
      let bytes = 0;
      let failed = false;
      const out = fs.createWriteStream(entry.file, { flags: 'r+', start: before, mode: 0o600 });
      const fail = (error) => { if (failed) return; failed = true; req.unpipe(out); out.destroy(); req.resume(); reject(error); };
      req.on('data', (chunk) => {
        bytes += chunk.length;
        if (bytes > MAX_UPLOAD_CHUNK || before + bytes > entry.size) fail(bad('The part is larger than announced', 413));
      });
      req.on('aborted', () => fail(bad('The connection was interrupted', HTTP_STATUS.BAD_REQUEST)));
      req.on('error', () => fail(bad('The connection was interrupted', HTTP_STATUS.BAD_REQUEST)));
      req.on('close', () => { if (!req.complete) fail(bad('The connection was interrupted', HTTP_STATUS.BAD_REQUEST)); });
      out.on('error', (error) => fail(/ENOSPC/.test(String(error.code)) ? bad('The disk of the portal is full', 507) : error));
      out.on('finish', () => { if (!failed) { entry.received = before + bytes; resolve(); } });
      req.pipe(out);
    });
  } catch (error) {
    // Keep exactly what was acknowledged before, so the next attempt starts clean.
    try { fs.truncateSync(entry.file, before); } catch (_) { /* file is gone */ }
    entry.received = before;
    throw error;
  } finally {
    entry.busy = false;
    entry.touched = Date.now();
  }
  return uploadView(entry);
}

// Starts the delivery into the container and returns at once; the browser asks for the
// status (bytes delivered, done, failed with reason).
async function finishUpload(id, { userId, apiBase, onDone = null }) {
  const entry = ownUpload(id, userId);
  if (entry.state !== 'receiving') return uploadView(entry);
  if (entry.busy) throw bad('Another part of this upload is still running', HTTP_STATUS.CONFLICT);
  if (entry.received !== entry.size) {
    const error = bad('The upload is not complete yet', HTTP_STATUS.CONFLICT);
    error.received = entry.received;
    throw error;
  }
  const t = await openFiles(entry.ref, userId);
  const { ctx, root } = t;
  entry.state = 'delivering';
  (async () => {
    try {
      const small = entry.size <= MAX_CHUNKED_UPLOAD ? fs.readFileSync(entry.file) : null;
      const result = await writeBuffer({ ctx, root, rel: entry.rel, buffer: small, file: small ? null : entry.file, size: entry.size, apiBase, progress: entry, target: t });
      entry.sha256 = result.sha256;
      entry.delivered = entry.size;
      entry.state = 'done';
      if (onDone) await Promise.resolve(onDone({ path: entry.rel, size: entry.size, sha256: result.sha256 })).catch(() => {});
    } catch (error) {
      entry.state = 'failed';
      entry.error = error instanceof AppError ? error.message : 'The file could not be written';
    } finally {
      removeFile(entry.file);
      entry.touched = Date.now();
      invalidate(entry.deploymentId);
    }
  })();
  return uploadView(entry);
}

function uploadStatus(id, { userId }) {
  return uploadView(ownUpload(id, userId));
}

function cancelUpload(id, { userId }) {
  const entry = ownUpload(id, userId);
  if (entry.state === 'delivering') throw bad('The file is already being written into the container', HTTP_STATUS.CONFLICT);
  dropUpload(entry);
  return { cancelled: true };
}

/* ---------------------------------- STREAMED DOWNLOADS (1.5.1) */

const tickets = new Map();
const activeStreams = new Map(); // userId -> count

setInterval(() => {
  const now = Date.now();
  for (const [id, ticket] of tickets) if (ticket.expires < now) tickets.delete(id);
}, 60000).unref();

const NO_CURL = 'curl is missing in the container. Install it (apt-get install -y curl) to download files larger than 4 MB or folders.';
const NO_ROUTE = 'The container could not send the data to the portal. It needs a connection to the portal address. Check DNS and the firewall of the container.';

/**
 * Checks the selection in the container (one command) and returns a ticket for the
 * download itself. Problems are reported here, as a normal message, not as a broken
 * download. One file is sent as it is, folders or several entries as tar.gz or zip.
 */
// 1.5.3: images may be shown in the page instead of being saved. Only these types, never
// SVG or HTML (they could run script on the portal address).
// 1.5.139: also PDF, audio and video for the preview of the file manager (the page reads
// them as a blob; the strict policy of API responses stays, so a PDF opened directly can't
// run script either).
const INLINE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', ico: 'image/x-icon', avif: 'image/avif',
  pdf: 'application/pdf',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg', mov: 'video/quicktime' };
const MAX_INLINE_BYTES = 25 * 1024 * 1024;

async function createDownloadTicket(deploymentId, { userId, paths, format = 'tar.gz', apiBase = '', inline = false }) {
  const t = await openFiles(deploymentId, userId);
  const { ctx, root, dep } = t;
  if (!STREAMING) throw bad('Streamed downloads are switched off (FILE_MANAGER_STREAMING=0)', HTTP_STATUS.CONFLICT);
  const list = [...new Set((Array.isArray(paths) ? paths : [paths]).map(cleanRel))];
  if (!list.length) throw bad('Choose at least one entry');
  if (list.length > MAX_BATCH) throw bad(`At most ${MAX_BATCH} entries per action`);
  const wholeFolder = list.length === 1 && list[0] === '';
  const parent = wholeFolder ? '' : splitRel(list[0]).parent;
  const names = wholeFolder ? ['.'] : list.map((rel) => {
    const part = splitRel(rel);
    if (!rel || part.parent !== parent) throw bad('Choose entries from one folder');
    return cleanName(part.name);
  });
  // 1.5.4: Windows VMs pack folders as zip.
  const archive = t.kind === 'windows' ? 'zip' : (['zip', 'tar.gz'].includes(format) ? format : 'tar.gz');
  const quoted = names.map(q).join(' ');
  const command = `${guard(root, parent, 'D')} cd -- "$D" || ${NOT_FOUND('Folder')}; for n in ${quoted}; do [ -e "$n" ] || [ -L "$n" ] || ${NOT_FOUND('Entry')}; done; command -v curl >/dev/null 2>&1 && echo CURL; command -v zip >/dev/null 2>&1 && echo ZIP; ${names.length === 1 ? `if [ -f ${quoted} ]; then echo "F $(stat -c %s -- ${quoted})"; fi;` : ''} true`;
  let lines;
  let hasCurl;
  if (t.driver) {
    const info = await t.driver.stat(t, parent, names);
    lines = [info.single ? `F ${info.size}` : '', info.zip ? 'ZIP' : '', info.tar === false && archive === 'tar.gz' ? 'NOTAR' : ''];
    hasCurl = true; // the driver sends the data itself
  } else {
    const viaAgent = await agent(ctx, { op: 'stat', root, parent, names }, { failure: 'The selection could not be checked' });
    const result = viaAgent || await exec(ctx, command, { failure: 'The selection could not be checked' });
    lines = String(result.stdout || '').split('\n').map((line) => line.trim());
    hasCurl = !!viaAgent || lines.includes('CURL'); // the agent sends the data itself
  }
  const fileLine = lines.find((line) => /^F \d+$/.test(line));
  const single = !!fileLine;
  const size = single ? Number(fileLine.slice(2)) : null;
  if (!single && lines.includes('NOTAR')) throw bad('tar is not available on the server, folders cannot be downloaded as an archive');
  if (single && size > MAX_DOWNLOAD_BYTES) throw bad(`The file is too large to download here (max ${sizeLabel(MAX_DOWNLOAD_BYTES)})`, 413);
  if (!hasCurl && (!single || size > MAX_CHUNKED_DOWNLOAD)) throw bad(NO_CURL);
  if (!single && archive === 'zip' && !lines.includes('ZIP')) throw bad('zip is not installed in the container. Choose tar.gz instead.');
  let inlineType = '';
  if (inline) {
    inlineType = single ? INLINE_TYPES[String(names[0]).split('.').pop().toLowerCase()] || '' : '';
    if (!inlineType) throw bad('This file cannot be shown as a preview');
    if (size > MAX_INLINE_BYTES) throw bad(/^image\//.test(inlineType) ? 'The image is too large for a preview (max 25 MB). Download it instead.' : 'The file is too large for a preview (max 25 MB). Download it instead.', 413);
  }
  const base = wholeFolder ? (splitRel(root.replace(/[\\/]+$/, '').replace(/\\/g, '/')).name.replace(/:$/, '') || dep.app_slug) : (names.length === 1 ? names[0] : (splitRel(parent).name || dep.app_slug || 'files'));
  const id = crypto.randomBytes(32).toString('hex');
  tickets.set(id, { userId, key: refKey(deploymentId), ref: deploymentId, parent, names, single, size, format: archive, apiBase, inlineType, name: single ? names[0] : `${base}.${archive}`, expires: Date.now() + TICKET_TTL_MS });
  return { ticket: id, name: tickets.get(id).name, size, kind: single ? 'file' : 'archive', format: single ? null : archive, count: names.length };
}

/**
 * Runs the download of a ticket: the container sends the data in parts to a transfer URL
 * and every part is piped into `res` as it arrives. `onStart` is called once the first
 * bytes are on their way (audit entry).
 */
async function streamDownload(deploymentId, { userId, ticket: ticketId, apiBase }, res, { onStart = null } = {}) {
  const ticket = tickets.get(String(ticketId || ''));
  if (!ticket || ticket.userId !== userId || ticket.key !== refKey(deploymentId) || ticket.expires < Date.now()) {
    throw bad('This download link has expired. Start the download again.', HTTP_STATUS.NOT_FOUND);
  }
  tickets.delete(String(ticketId));
  const running = activeStreams.get(userId) || 0;
  if (running >= MAX_STREAMS_PER_USER) throw bad('Too many downloads at the same time. Wait until one is finished.', 429);
  const t = await openFiles(ticket.ref, userId);
  const { ctx, root } = t;
  activeStreams.set(userId, running + 1);
  const headers = (size) => {
    res.status(200).set({
      'Content-Type': ticket.inlineType || (ticket.single ? 'application/octet-stream' : (ticket.format === 'zip' ? 'application/zip' : 'application/gzip')),
      'Content-Disposition': `${ticket.inlineType ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(ticket.name)}`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    if (size !== null && size !== undefined) res.set('Content-Length', String(size));
  };
  // 1.5.4: SFTP reads the file (or a tar.gz over SSH) as a stream; no relay needed.
  if (t.driver?.openRead) {
    let opened;
    try { opened = await t.driver.openRead(t, ticket, { maxBytes: MAX_DOWNLOAD_BYTES }); }
    catch (error) { activeStreams.set(userId, Math.max(0, (activeStreams.get(userId) || 1) - 1)); throw error; }
    try {
      headers(opened.size);
      res.flushHeaders();
      if (onStart) Promise.resolve(onStart({ name: ticket.name, size: opened.size, count: ticket.names.length, inline: !!ticket.inlineType })).catch(() => {});
      await new Promise((resolve) => {
        let bytes = 0;
        const stop = () => { try { opened.stream.destroy(); } catch (_) { /* gone */ } opened.close?.(); resolve(); };
        opened.stream.on('data', (chunk) => { bytes += chunk.length; if (bytes > MAX_DOWNLOAD_BYTES) { res.destroy(); stop(); } });
        opened.stream.on('error', () => { res.destroy(); stop(); });
        opened.stream.on('end', () => { opened.close?.(); });
        res.on('close', stop);
        res.on('finish', resolve);
        opened.stream.pipe(res);
      });
    } finally {
      const left = (activeStreams.get(userId) || 1) - 1;
      if (left > 0) activeStreams.set(userId, left); else activeStreams.delete(userId);
    }
    return;
  }
  const entry = { kind: 'relay', res, bytes: 0, maxBytes: MAX_DOWNLOAD_BYTES, started: false, finished: false, aborted: false, failed: false, busy: false, current: null,
    begin: (size) => { headers(size); res.flushHeaders(); if (onStart) Promise.resolve(onStart({ name: ticket.name, size, count: ticket.names.length, inline: !!ticket.inlineType })).catch(() => {}); } };
  const token = createTransfer(entry);
  const onClose = () => {
    if (entry.finished) return;
    entry.aborted = true;
    if (entry.current) { entry.current.unpipe(res); entry.current.resume(); }
  };
  res.on('close', onClose);
  const url = transferUrl(ticket.apiBase || apiBase, token);
  const put = `curl -fsS -A ${AGENT} --max-time ${TRANSFER_SECONDS}`;
  const failed = '{ echo "PORTAL:FETCHFAIL" >&2; exit 6; }';
  const enter = `${guard(root, ticket.parent, 'D')} cd -- "$D" || ${NOT_FOUND('Folder')}; command -v curl >/dev/null 2>&1 || { echo "PORTAL:NOFETCH" >&2; exit 6; }; export U=${q(url)};`;
  let command;
  if (ticket.single) {
    command = `${enter} N=${q(ticket.names[0])}; [ -f "$N" ] || ${NOT_FOUND('File')}; export S=$(stat -c %s -- "$N"); [ "$S" -le ${MAX_DOWNLOAD_BYTES} ] || { echo "PORTAL:TOOLARGE" >&2; exit 7; }; head -c "$S" -- "$N" | split -b ${PART_BYTES} --filter='${put} -T - "$U?size=$S" >/dev/null' - p || ${failed}; ${put} -X PUT "$U?done=$S" >/dev/null || ${failed}`;
  } else {
    const status = `/tmp/.portal-pack-${crypto.randomBytes(8).toString('hex')}`;
    const pack = ticket.format === 'zip' ? `zip -q -r -y - ${ticket.names.map((name) => q(`./${name}`)).join(' ')}` : `tar -czf - -- ${ticket.names.map(q).join(' ')}`;
    command = `${enter} E=${status}; { ${pack} 2>/dev/null; echo $? > "$E"; } | split -b ${PART_BYTES} --filter='${put} -T - "$U" >/dev/null' - p || { rm -f "$E"; echo "PORTAL:FETCHFAIL" >&2; exit 6; }; RC=$(cat "$E" 2>/dev/null); rm -f "$E"; [ "\${RC:-2}" -le 1 ] || { echo "PORTAL:PACKFAIL" >&2; exit 9; }; ${put} -X PUT "$U?done=" >/dev/null || ${failed}`;
  }
  try {
    // 1.5.2: the node agent reads the file or packs the folder and sends it to the transfer
    // URL itself; the shell path (curl in the container) is the fallback.
    // 1.5.4: Windows VMs send the parts with PowerShell.
    const viaAgent = t.driver
      ? await t.driver.download(t, { parent: ticket.parent, names: ticket.names, single: ticket.single, format: ticket.format, url, partBytes: PART_BYTES, maxBytes: MAX_DOWNLOAD_BYTES }).then(() => true)
      : await agent(ctx, { op: 'download', root, parent: ticket.parent, names: ticket.names, kind: ticket.single ? 'file' : 'archive',
        format: ticket.format, token, partBytes: PART_BYTES, maxBytes: MAX_DOWNLOAD_BYTES }, { timeout: AGENT_TRANSFER_MS, transfer: true, failure: 'The download failed' });
    if (!viaAgent) await exec(ctx, command, { timeout: 890000, failure: 'The download failed' });
    if (!entry.finished) throw Object.assign(bad('The download failed'), { portalCode: 'FETCHFAIL' });
  } catch (error) {
    if (entry.started || res.headersSent) { if (!entry.finished) res.destroy(); return; }
    if (entry.aborted) return;
    if (error.portalCode === 'TOOLARGE') throw bad(`The file is too large to download here (max ${sizeLabel(MAX_DOWNLOAD_BYTES)})`, 413);
    if (error.portalCode === 'PACKFAIL') throw bad('The archive could not be created in the container');
    if (error.portalCode === 'NOZIP') throw bad('zip is not installed in the container. Choose tar.gz instead.');
    if (t.driver || !FETCH_FAILED.includes(error.portalCode)) throw error;
    // Without curl or without a way to the portal: small files through the command channel.
    if (!ticket.single || ticket.size > MAX_CHUNKED_DOWNLOAD) throw bad(error.portalCode === 'NOFETCH' ? NO_CURL : NO_ROUTE);
    const rel = ticket.parent ? `${ticket.parent}/${ticket.names[0]}` : ticket.names[0];
    const buffer = await readChunks(ctx, root, rel, ticket.size);
    entry.finished = true;
    headers(buffer.length);
    if (onStart) Promise.resolve(onStart({ name: ticket.name, size: buffer.length, count: 1, inline: !!ticket.inlineType })).catch(() => {});
    res.end(buffer);
  } finally {
    res.off('close', onClose);
    dropTransfer(token);
    const left = (activeStreams.get(userId) || 1) - 1;
    if (left > 0) activeStreams.set(userId, left); else activeStreams.delete(userId);
  }
}

async function restartApp(deploymentId, { userId }) {
  if (isServer(deploymentId)) throw bad('Only apps can be restarted here');
  const { ctx, appDir } = await openFiles(deploymentId, userId);
  await exec(ctx, `cd -- ${q(appDir)} && ${appStore.COMPOSE} $DC restart 2>&1 | tail -c 1500`, { timeout: 300000, failure: 'The app could not be restarted' });
  await appStore.markReadinessStarting(deploymentId);
  return { restarted: true };
}

module.exports = {
  // 1.5.152: transfer files for template copies between nodes (templateManageService)
  createTransfer,
  dropTransfer,
  getTransfer: (token) => transfers.get(String(token || '')),
  newTempFile,
  removeFile,
  TRANSFER_DIR,
  isServer,
  refKey,
  // 1.5.4: shared with the drivers for Windows VMs and SFTP
  checked,
  sortEntries,
  parseEntries,
  sizeLabel,
  MAX_EDIT_BYTES,
  listFolder,
  readTextFile,
  writeTextFile,
  storeUpload,
  uploadFile,
  downloadFile,
  createFolder,
  renameEntry,
  deleteEntry,
  restartApp,
  batchEntries,
  searchFolder,
  startUpload,
  appendUpload,
  finishUpload,
  uploadStatus,
  cancelUpload,
  createDownloadTicket,
  streamDownload,
  serveTransfer,
  receiveTransfer,
  removeFile,
  // 1.4.33: shared with the VM file upload (vmFileService).
  createTransfer,
  dropTransfer,
  transferUrl,
  newTempFile
};
