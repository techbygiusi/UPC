/**
 * 1.5.4: file manager over SFTP – the way for VMs without a running QEMU Guest Agent, with
 * the stored SSH login of the server (the same login and address as tasks and the SSH
 * console).
 *
 * Path rules as everywhere: the root folder and every path are resolved by the server
 * (realpath, which follows links) and must stay below the root. Entries that are links
 * themselves are deleted or renamed as links, never followed; files are written to a temp
 * name and then renamed, so a link at the target is replaced, not written through.
 * Folders are downloaded as tar.gz over the same SSH connection (needs tar on the server).
 * Copying on the server is not possible over SFTP.
 */
const crypto = require('crypto');
const fs = require('fs');
const posix = require('path').posix;
const { Client } = require('ssh2');
const { AppError } = require('../../middleware/errorHandler');
const { HTTP_STATUS } = require('../../config/constants');

const bad = (message, status = HTTP_STATUS.BAD_REQUEST) => new AppError(message, status);
const IDLE_MS = 60000;
const pool = new Map();

const NO_SUCH_FILE = 2;
const PERMISSION_DENIED = 3;

function sftpError(error, failure) {
  if (error instanceof AppError) return error;
  if (error?.code === NO_SUCH_FILE) return bad(`${failure}: not found`);
  if (error?.code === PERMISSION_DENIED) return bad(`${failure}: permission denied on the server`);
  if (/No space|quota/i.test(String(error?.message))) return bad(`${failure}: the disk of the server is full`);
  const out = bad(failure);
  out.technical = String(error?.message || error).slice(0, 300);
  return out;
}

// One SSH connection per server login, shared and closed after a minute without use.
function session(t) {
  const { host, port, username, password } = t.ctx.ssh;
  const key = `${host}:${port}:${username}:${crypto.createHash('sha256').update(password).digest('hex').slice(0, 16)}`;
  let entry = pool.get(key);
  if (entry && !entry.closed) {
    clearTimeout(entry.timer);
    entry.users += 1;
    return entry.ready.then(() => entry);
  }
  entry = { users: 1, closed: false, timer: null, roots: new Map() };
  entry.release = () => {
    entry.users = Math.max(0, entry.users - 1);
    if (entry.users === 0) {
      clearTimeout(entry.timer);
      entry.timer = setTimeout(() => { entry.closed = true; pool.delete(key); try { entry.client.end(); } catch (_) { /* gone */ } }, IDLE_MS);
      entry.timer.unref?.();
    }
  };
  entry.ready = new Promise((resolve, reject) => {
    const client = new Client();
    entry.client = client;
    const fail = (error) => {
      entry.closed = true;
      pool.delete(key);
      const text = String(error?.message || error);
      if (/authentication/i.test(text)) reject(bad('The SSH login of the server was refused. Check the stored login.', HTTP_STATUS.CONFLICT));
      else reject(bad(`The server is not reachable over SSH (${host}:${port}): ${text.slice(0, 160)}`, HTTP_STATUS.CONFLICT));
    };
    client.on('ready', () => {
      client.sftp((error, sftp) => {
        if (error) { fail(new Error(`SFTP is not available: ${error.message}`)); try { client.end(); } catch (_) { /* gone */ } return; }
        entry.sftp = sftp;
        resolve();
      });
    });
    client.on('error', (error) => { if (!entry.sftp) fail(error); else { entry.closed = true; pool.delete(key); } });
    client.on('close', () => { entry.closed = true; pool.delete(key); });
    client.connect({ host, port, username, password, readyTimeout: 15000, keepaliveInterval: 15000 });
  });
  pool.set(key, entry);
  return entry.ready.then(() => entry);
}

async function withSftp(t, failure, work) {
  const entry = await session(t);
  try { return await work(entry.sftp, entry); }
  catch (error) { throw sftpError(error, failure); }
  finally { entry.release(); }
}

const call = (sftp, method, ...args) => new Promise((resolve, reject) => {
  sftp[method](...args, (error, value) => (error ? reject(error) : resolve(value)));
});
const exists = (sftp, target) => call(sftp, 'lstat', target).then((attrs) => attrs, (error) => { if (error.code === NO_SUCH_FILE) return null; throw error; });
const inside = (root, target) => (root === '/' ? target.startsWith('/') : target === root || target.startsWith(`${root}/`));
const outside = () => bad('The path is outside the file manager folder');

async function rootOf(sftp, entry, t) {
  if (entry.roots.has(t.root)) return entry.roots.get(t.root);
  let real;
  try { real = await call(sftp, 'realpath', t.root); }
  catch (error) { throw bad(error.code === NO_SUCH_FILE ? 'The folder of the file manager does not exist on the server' : 'The folder of the file manager cannot be opened'); }
  entry.roots.set(t.root, real);
  return real;
}

// The path of rel below the root; with leaf the last part is not followed (delete, rename).
async function resolve(sftp, entry, t, rel, { leaf = false, what = 'Entry' } = {}) {
  const root = await rootOf(sftp, entry, t);
  const full = rel ? posix.join(root, rel) : root;
  if (!inside(root, full)) throw outside();
  let real;
  if (leaf && rel) {
    let parent;
    try { parent = await call(sftp, 'realpath', posix.dirname(full)); }
    catch (error) { if (error.code === NO_SUCH_FILE) throw bad('Folder not found'); throw error; }
    if (!inside(root, parent)) throw outside();
    real = posix.join(parent, posix.basename(full));
  } else {
    try { real = await call(sftp, 'realpath', full); }
    catch (error) { if (error.code === NO_SUCH_FILE) throw bad(`${what} not found`); throw error; }
    if (!inside(root, real)) throw outside();
  }
  return real;
}

const modeOf = (attrs) => ((attrs.mode & 0o7777).toString(8).padStart(3, '0'));
const isDir = (attrs) => (attrs.mode & 0o170000) === 0o040000;
const isLink = (attrs) => (attrs.mode & 0o170000) === 0o120000;
const isFile = (attrs) => (attrs.mode & 0o170000) === 0o100000;
const version = (attrs) => `${Math.floor(Number(attrs.mtime) || 0)}.${Number(attrs.size) || 0}`;

async function entryOf(sftp, dir, name, attrs, pathName = null) {
  const link = isLink(attrs);
  let targetDir = false;
  let target = null;
  let broken = false;
  if (link) {
    try { target = await call(sftp, 'readlink', posix.join(dir, name)); } catch (_) { target = null; }
    try { targetDir = isDir(await call(sftp, 'stat', posix.join(dir, name))); } catch (_) { broken = true; }
  }
  const folder = isDir(attrs) || (link && targetDir);
  return {
    name,
    ...(pathName ? { path: pathName } : {}),
    type: folder ? 'dir' : 'file',
    link,
    target,
    broken,
    special: !isDir(attrs) && !isFile(attrs) && !link,
    size: folder ? null : Number(attrs.size) || 0,
    modified: attrs.mtime ? new Date(Number(attrs.mtime) * 1000).toISOString() : null,
    mode: modeOf(attrs),
    owner: attrs.uid !== undefined ? String(attrs.uid) : null,
    group: attrs.gid !== undefined ? String(attrs.gid) : null
  };
}

async function list(t, rel, max) {
  return withSftp(t, 'The folder could not be read', async (sftp, entry) => {
    const dir = await resolve(sftp, entry, t, rel, { what: 'Folder' });
    const attrs = await call(sftp, 'stat', dir);
    if (!isDir(attrs)) throw bad('Folder not found');
    const items = await call(sftp, 'readdir', dir);
    const entries = [];
    for (const item of items.slice(0, max + 1)) {
      if (item.filename === '.' || item.filename === '..') continue;
      entries.push(await entryOf(sftp, dir, item.filename, item.attrs));
    }
    return { entries: entries.slice(0, max), truncated: items.length > max };
  });
}

async function search(t, rel, term, max) {
  return withSftp(t, 'The search failed', async (sftp, entry) => {
    const start = await resolve(sftp, entry, t, rel, { what: 'Folder' });
    const needle = term.toLowerCase();
    const found = [];
    const queue = [[start, '']];
    const deadline = Date.now() + 25000;
    while (queue.length && found.length <= max && Date.now() < deadline) {
      const [dir, prefix] = queue.shift();
      let items;
      try { items = await call(sftp, 'readdir', dir); } catch (_) { continue; }
      for (const item of items) {
        if (item.filename === '.' || item.filename === '..') continue;
        const rel2 = prefix ? `${prefix}/${item.filename}` : item.filename;
        if (item.filename.toLowerCase().includes(needle)) {
          found.push(await entryOf(sftp, dir, item.filename, item.attrs, rel2));
          if (found.length > max) break;
        }
        if (isDir(item.attrs)) queue.push([posix.join(dir, item.filename), rel2]);
      }
    }
    return found;
  });
}

async function readRange(sftp, handle, position, length) {
  const buffer = Buffer.alloc(length);
  let got = 0;
  while (got < length) {
    const count = await new Promise((resolve, reject) => {
      sftp.read(handle, buffer, got, Math.min(length - got, 32768), position + got, (error, bytes) => (error ? reject(error) : resolve(bytes)));
    });
    if (!count) break;
    got += count;
  }
  return buffer.subarray(0, got);
}

async function read(t, rel, { tail = 0, maxBytes }) {
  return withSftp(t, 'The file could not be read', async (sftp, entry) => {
    const file = await resolve(sftp, entry, t, rel, { what: 'File' });
    const attrs = await call(sftp, 'stat', file);
    if (!isFile(attrs)) throw bad('File not found');
    const size = Number(attrs.size) || 0;
    const handle = await call(sftp, 'open', file, 'r');
    try {
      const sampleLength = Math.min(8000, size);
      const sample = await readRange(sftp, handle, tail ? size - sampleLength : 0, sampleLength);
      const binary = sample.includes(0);
      if (binary || (!tail && size > maxBytes)) return { size, binary, version: version(attrs), buffer: Buffer.alloc(0) };
      const take = tail ? Math.min(tail, size) : size;
      return { size, binary, version: version(attrs), buffer: await readRange(sftp, handle, size - take, take) };
    } finally {
      await call(sftp, 'close', handle).catch(() => {});
    }
  });
}

async function write(t, { parent, name, buffer, file, size, expect, progress, expected }) {
  return withSftp(t, 'The file could not be written', async (sftp, entry) => {
    const dir = await resolve(sftp, entry, t, parent, { what: 'Folder' });
    const target = posix.join(dir, name);
    const current = await exists(sftp, target);
    if (current && isLink(current)) throw outside();
    if (current && isDir(current)) throw bad('A folder with this name already exists');
    if (expect && current && version(current) !== expect) throw Object.assign(bad('CHANGED'), { portalCode: 'CHANGED' });
    const tmp = posix.join(dir, `.portal-upload-${crypto.randomBytes(6).toString('hex')}.tmp`);
    try {
      await new Promise((resolve, reject) => {
        const out = sftp.createWriteStream(tmp, { mode: current ? (current.mode & 0o7777) : 0o644 });
        const source = buffer ? require('stream').Readable.from([buffer]) : fs.createReadStream(file); // eslint-disable-line global-require
        let sent = 0;
        source.on('data', (chunk) => { sent += chunk.length; if (progress) progress.delivered = sent; });
        source.on('error', reject);
        out.on('error', reject);
        out.on('close', resolve);
        source.pipe(out);
      });
      const written = await call(sftp, 'stat', tmp);
      if (Number(written.size) !== size) throw Object.assign(bad('INCOMPLETE'), { portalCode: 'INCOMPLETE' });
      // Replace the target (a link at the target is replaced, not followed).
      try { await call(sftp, 'ext_openssh_rename', tmp, target); }
      catch (_) {
        if (current) await call(sftp, 'unlink', target);
        await call(sftp, 'rename', tmp, target);
      }
    } catch (error) {
      await call(sftp, 'unlink', tmp).catch(() => {});
      throw error;
    }
    const after = await call(sftp, 'lstat', target);
    return { version: version(after), sha: expected };
  });
}

async function mkdir(t, parent, name) {
  return withSftp(t, 'The folder could not be created', async (sftp, entry) => {
    const dir = await resolve(sftp, entry, t, parent, { what: 'Folder' });
    const target = posix.join(dir, name);
    if (await exists(sftp, target)) throw bad('An entry with this name already exists');
    await call(sftp, 'mkdir', target);
  });
}

async function rename(t, parent, name, newName) {
  return withSftp(t, 'The entry could not be renamed', async (sftp, entry) => {
    const dir = await resolve(sftp, entry, t, parent, { what: 'Folder' });
    const from = posix.join(dir, name);
    const to = posix.join(dir, newName);
    if (!(await exists(sftp, from))) throw bad('Entry not found');
    if (await exists(sftp, to)) throw bad('An entry with this name already exists');
    await call(sftp, 'rename', from, to);
  });
}

// Deletes without following links.
async function removeTree(sftp, target, attrs = null) {
  const own = attrs || await call(sftp, 'lstat', target);
  if (isDir(own)) {
    for (const item of await call(sftp, 'readdir', target)) {
      if (item.filename === '.' || item.filename === '..') continue;
      await removeTree(sftp, posix.join(target, item.filename), item.attrs);
    }
    await call(sftp, 'rmdir', target);
  } else {
    await call(sftp, 'unlink', target);
  }
}

async function batch(t, { action, items, target = '', overwrite = false }) {
  return withSftp(t, 'The entries could not be changed', async (sftp, entry) => {
    const destination = action === 'delete' ? null : await resolve(sftp, entry, t, target, { what: 'Target folder' });
    const states = [];
    for (const [parent, name] of items) {
      let from;
      try { from = await resolve(sftp, entry, t, parent ? `${parent}/${name}` : name, { leaf: true }); }
      catch (error) { if (/not found/i.test(error.message)) { states.push('?'); continue; } throw error; }
      const attrs = await exists(sftp, from);
      if (!attrs) { states.push('?'); continue; }
      try {
        if (action === 'delete') await removeTree(sftp, from, attrs);
        else if (action === 'copy') throw new Error('copy');
        else {
          const to = posix.join(destination, name);
          const there = await exists(sftp, to);
          if (there && !overwrite) { states.push('='); continue; }
          if (there) await removeTree(sftp, to, there);
          await call(sftp, 'rename', from, to);
        }
        states.push('+');
      } catch (_) {
        states.push('-');
      }
    }
    return states;
  });
}

async function stat(t, parent, names) {
  return withSftp(t, 'The selection could not be checked', async (sftp, entry) => {
    const dir = await resolve(sftp, entry, t, parent, { what: 'Folder' });
    let single = null;
    for (const name of names) {
      if (name === '.') continue;
      const attrs = await exists(sftp, posix.join(dir, name));
      if (!attrs) throw bad('Entry not found');
      if (names.length === 1 && isFile(attrs)) single = Number(attrs.size) || 0;
    }
    return { single: single !== null, size: single, zip: false, tar: true };
  });
}

const shellQuote = (value) => `'${String(value).replace(/'/g, "'\\''")}'`;

/** A readable stream of the download: the file itself, or tar.gz of folders over SSH. */
async function openRead(t, ticket, { maxBytes }) {
  const entry = await session(t);
  let released = false;
  const done = () => { if (!released) { released = true; entry.release(); } };
  try {
    const sftp = entry.sftp;
    if (ticket.single) {
      const file = await resolve(sftp, entry, t, ticket.parent ? `${ticket.parent}/${ticket.names[0]}` : ticket.names[0], { what: 'File' });
      const attrs = await call(sftp, 'stat', file);
      if (!isFile(attrs)) throw bad('File not found');
      if (Number(attrs.size) > maxBytes) throw Object.assign(bad('TOOLARGE'), { portalCode: 'TOOLARGE' });
      const stream = sftp.createReadStream(file, { highWaterMark: 256 * 1024 });
      return { size: Number(attrs.size) || 0, stream, close: done };
    }
    const dir = await resolve(sftp, entry, t, ticket.parent, { what: 'Folder' });
    const command = `cd -- ${shellQuote(dir)} && tar -czf - -- ${ticket.names.map(shellQuote).join(' ')}`;
    const stream = await new Promise((resolve, reject) => {
      entry.client.exec(command, (error, channel) => (error ? reject(bad('Folders cannot be downloaded: the SSH login may not run commands')) : resolve(channel)));
    });
    stream.stderr?.resume();
    return { size: null, stream, close: done };
  } catch (error) {
    done();
    throw sftpError(error, 'The download failed');
  }
}

module.exports = { list, search, read, write, mkdir, rename, batch, stat, openRead };
