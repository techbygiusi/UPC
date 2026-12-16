/**
 * 1.5.4: file manager in Windows VMs through the QEMU Guest Agent.
 *
 * Every operation runs windowsFiles.ps1 with PowerShell. The script and its values travel
 * as base64 JSON on stdin ("input-data" of the guest agent, at most 64 KB), so no value is
 * ever part of a command line. The script answers with one line (OK / ERR).
 *
 * Content: small files go along with the request; files up to 1 MB are written in parts
 * with the file-write call of the guest agent (no network needed in the VM); larger files
 * are loaded by the VM from the one-time transfer address of the portal. Downloads are
 * sent by the VM in parts to the transfer address (the same relay as for containers).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { AppError } = require('../../middleware/errorHandler');
const { HTTP_STATUS } = require('../../config/constants');
const { vmAgentExec, vmAgentFileWrite } = require('../proxmoxService');

const SCRIPT = fs.readFileSync(path.join(__dirname, 'windowsFiles.ps1'), 'utf8');
const BOOT = [
  "$ErrorActionPreference='Stop'",
  '$i=[Console]::OpenStandardInput();$m=New-Object IO.MemoryStream;$i.CopyTo($m)',
  '$j=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Text.Encoding]::ASCII.GetString($m.ToArray()).Trim()))|ConvertFrom-Json',
  '& ([ScriptBlock]::Create($j.s)) $j.a'
].join(';');
const COMMAND = ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(BOOT, 'utf16le').toString('base64')];
const MAX_INPUT = 63000;
const INLINE_BYTES = 16 * 1024;
const PART_RAW = 45000; // base64 of this stays below the 61440 characters of file-write
const PARTS_MAX_BYTES = 1024 * 1024;
const TRANSFER_MS = 3 * 60 * 60 * 1000;

const bad = (message, status = HTTP_STATUS.BAD_REQUEST) => new AppError(message, status);
const files = () => require('../appFileService'); // eslint-disable-line global-require

const NO_ROUTE = 'The VM could not load the file from the portal. Files larger than 1 MB need a connection from the VM to the portal address. Check DNS and the firewall of the VM.';
const NO_ROUTE_DOWN = 'The VM could not send the data to the portal. It needs a connection to the portal address. Check DNS and the firewall of the VM.';

async function ps(t, op, args, { timeout = 60000, failure = 'The file operation failed' } = {}) {
  const payload = Buffer.from(JSON.stringify({ s: SCRIPT, a: { ...args, op, root: t.root } }), 'utf8').toString('base64');
  if (payload.length > MAX_INPUT) throw bad('The selection is too large for one action. Choose fewer entries.');
  const { ga } = t.ctx;
  let result;
  try {
    result = await vmAgentExec(ga.clusterUrl, ga.apiToken, ga.node, ga.vmid, COMMAND, { input: payload, timeoutMs: timeout, fast: true });
  } catch (error) {
    if (/did not finish in time/i.test(String(error.message))) throw bad(`${failure}: it took too long`);
    throw bad(error.message || 'The VM is not available', HTTP_STATUS.CONFLICT);
  }
  const line = String(result.out || '').split(/\r?\n/).reverse().find((item) => item.startsWith('OK:') || item.startsWith('ERR:'));
  if (!line) {
    const error = bad(/is not recognized|not found|cannot find/i.test(String(result.err || '')) ? `${failure}: PowerShell is not available in the VM` : failure);
    error.technical = String(result.err || result.out || '').slice(-600);
    throw error;
  }
  if (line.startsWith('ERR:')) {
    const text = line.slice(4).trim();
    if (text.startsWith('!')) {
      const reason = { '!denied': 'permission denied in the VM', '!full': 'the disk of the VM is full', '!busy': 'the file is in use' }[text];
      const error = bad(reason ? `${failure}: ${reason}` : failure);
      error.technical = text.slice(1, 600);
      if (!reason) console.warn(`[files:windows] ${op} in VM ${ga.vmid}: ${error.technical.slice(0, 300)}`);
      throw error;
    }
    const error = bad(text);
    error.portalCode = text;
    throw error;
  }
  const rest = line.slice(3);
  const cut = rest.indexOf(':');
  const head = cut < 0 ? '' : rest.slice(0, cut);
  const encoded = cut < 0 ? rest : rest.slice(cut + 1);
  let data;
  try { data = encoded.trim() ? zlib.gunzipSync(Buffer.from(encoded.trim(), 'base64')) : Buffer.alloc(0); }
  catch (_) { throw bad(failure); }
  return { head, data };
}

async function list(t, rel, max) {
  const { data } = await ps(t, 'list', { path: rel, max }, { failure: 'The folder could not be read' });
  const entries = files().parseEntries(data);
  return { entries: entries.slice(0, max), truncated: entries.length > max };
}

async function search(t, rel, term, max) {
  const { data } = await ps(t, 'search', { path: rel, term, max }, { timeout: 45000, failure: 'The search failed' });
  return files().parseEntries(data).map((entry) => ({ ...entry, path: entry.path || entry.name }));
}

async function read(t, rel, { tail = 0, maxBytes }) {
  const { head, data } = await ps(t, 'read', { path: rel, mode: tail ? 'tail' : 'text', limit: tail || maxBytes }, { failure: 'The file could not be read' });
  const [size, sample, clean, version] = head.trim().split(/\s+/);
  return { size: Number(size) || 0, binary: Number(sample) !== Number(clean), version: /^\d+\.\d+$/.test(version || '') ? version : null, buffer: data };
}

async function write(t, { parent, name, buffer, file, size, expect, progress, apiBase }) {
  const base = { parent, name, expect: expect || '', size };
  const failure = 'The file could not be written';
  const done = (data) => {
    const [version, sha] = data.toString('utf8').trim().split(/\s+/);
    if (progress) progress.delivered = size;
    return { version: /^\d+\.\d+$/.test(version || '') ? version : null, sha };
  };
  const content = () => buffer || fs.readFileSync(file);
  if (size <= INLINE_BYTES) {
    return done((await ps(t, 'write', { ...base, content: content().toString('base64') }, { failure })).data);
  }
  // Checks the target first, so a long transfer does not end with "the file was changed".
  const temp = (await ps(t, 'prepare', base, { failure })).data.toString('utf8').trim();
  if (size <= PARTS_MAX_BYTES) {
    const { ga } = t.ctx;
    const all = content();
    const stamp = crypto.randomBytes(8).toString('hex');
    const parts = [];
    try {
      for (let offset = 0; offset < all.length; offset += PART_RAW) {
        const part = `${temp}${/[\\/]$/.test(temp) ? '' : (temp.includes('\\') ? '\\' : '/')}portal-${stamp}-${parts.length}.part`;
        parts.push(part);
        await vmAgentFileWrite(ga.clusterUrl, ga.apiToken, ga.node, ga.vmid, part, all.subarray(offset, offset + PART_RAW).toString('base64'));
        if (progress) progress.delivered = Math.min(offset + PART_RAW, size);
      }
    } catch (error) {
      throw bad(`${failure}: ${String(error.message || error).slice(0, 200)}`);
    }
    return done((await ps(t, 'write', { ...base, parts }, { failure })).data);
  }
  const helper = files();
  let source = file;
  let spool = null;
  if (!source) { spool = helper.newTempFile(); fs.writeFileSync(spool, buffer, { mode: 0o600 }); source = spool; }
  const token = helper.createTransfer({ kind: 'get', file: source, size, progress });
  try {
    const url = helper.transferUrl(apiBase, token);
    return done((await ps(t, 'write', { ...base, url }, { timeout: TRANSFER_MS, failure })).data);
  } catch (error) {
    if (error.portalCode === 'FETCHFAIL') throw bad(NO_ROUTE);
    throw error;
  } finally {
    helper.dropTransfer(token);
    helper.removeFile(spool);
  }
}

async function mkdir(t, parent, name) {
  await ps(t, 'mkdir', { parent, name }, { failure: 'The folder could not be created' });
}

async function rename(t, parent, name, newName) {
  await ps(t, 'rename', { parent, name, newName }, { failure: 'The entry could not be renamed' });
}

// Long selections are split so each request stays below the 64 KB of stdin.
async function batch(t, { action, items, target = '', overwrite = false }) {
  const states = [];
  let chunk = [];
  let length = 0;
  const flush = async () => {
    if (!chunk.length) return;
    const { data } = await ps(t, 'batch', { action, target, overwrite, items: chunk }, { timeout: 600000, failure: 'The entries could not be changed' });
    const found = new Map();
    for (const line of data.toString('utf8').split('\n')) {
      const match = /^([+\-=?])(\d+)$/.exec(line.trim());
      if (match) found.set(Number(match[2]), match[1]);
    }
    chunk.forEach((_, index) => states.push(found.get(index + 1) || '-'));
    chunk = [];
    length = 0;
  };
  for (const item of items) {
    const cost = Buffer.byteLength(JSON.stringify(item)) + 4;
    if (length + cost > 30000) await flush();
    chunk.push(item);
    length += cost;
  }
  await flush();
  return states;
}

async function stat(t, parent, names) {
  const { data } = await ps(t, 'stat', { parent, names }, { failure: 'The selection could not be checked' });
  const text = data.toString('utf8').trim();
  return { single: /^\d+$/.test(text), size: /^\d+$/.test(text) ? Number(text) : null, zip: true, tar: false };
}

async function download(t, { parent, names, single, url, partBytes, maxBytes }) {
  try {
    await ps(t, 'download', { parent, names, single, url, partBytes, maxBytes }, { timeout: TRANSFER_MS, failure: 'The download failed' });
  } catch (error) {
    if (error.portalCode === 'TOOLARGE') throw error;
    if (!error.portalCode && /Unable to connect|could not be resolved|timed out|actively refused|Die Verbindung|Remotename/i.test(String(error.technical || ''))) throw bad(NO_ROUTE_DOWN);
    throw error;
  }
}

module.exports = { list, search, read, write, mkdir, rename, batch, stat, download };
