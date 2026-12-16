/**
 * 1.4.33: upload files into a self-service VM. They land in the "Downloads"
 * folder of the user that is logged in (or the most recently used profile).
 *
 * Flow: the browser uploads the file to the portal in chunks (each well below
 * proxy limits such as Cloudflare's 100 MB). The portal then asks the QEMU
 * Guest Agent to run a small script in the VM that downloads the file once
 * from a one-time transfer URL (the same mechanism the App Store file manager
 * uses) and saves it. The VM only needs internet access to the portal URL and
 * a running guest agent.
 */
const fs = require('fs');
const crypto = require('crypto');
const appFiles = require('./appFileService');
const { vmAgentOsInfo, vmAgentExec } = require('./proxmoxService');

const MAX_FILE_BYTES = Number(process.env.VM_UPLOAD_MAX_BYTES || 4 * 1024 * 1024 * 1024); // 4 GB
const MAX_CHUNK_BYTES = 16 * 1024 * 1024;
const UPLOAD_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_ACTIVE_PER_USER = 3;
const uploads = new Map();

function httpError(message, statusCode, code) {
  return Object.assign(new Error(message), { statusCode, code });
}

function cleanFileName(value) {
  const name = String(value || '').normalize('NFC').replace(/[\u0000-\u001f\u007f]/g, '').replace(/[\\/:*?"<>|]/g, '_').trim();
  if (!name || name === '.' || name === '..') throw httpError('Invalid file name', 400);
  return name.slice(0, 200);
}

function publicUpload(entry) {
  return {
    id: entry.id,
    name: entry.name,
    size: entry.size,
    received: entry.received,
    state: entry.state, // uploading | transferring | done | failed
    message: entry.message || '',
    code: entry.code || '',
    savedPath: entry.savedPath || ''
  };
}

function removeEntry(entry) {
  uploads.delete(entry.id);
  if (entry.token) appFiles.dropTransfer(entry.token);
  appFiles.removeFile(entry.file);
}

setInterval(() => {
  const now = Date.now();
  for (const entry of uploads.values()) {
    if (now - entry.updatedAt > UPLOAD_TTL_MS) removeEntry(entry);
  }
}, 10 * 60 * 1000).unref();

function startUpload({ userId, target, name, size }) {
  const bytes = Number(size);
  if (!Number.isFinite(bytes) || bytes <= 0) throw httpError('Empty files cannot be uploaded', 400);
  if (bytes > MAX_FILE_BYTES) throw httpError(`The file is too large (max ${Math.round(MAX_FILE_BYTES / 1024 / 1024 / 1024)} GB)`, 413);
  const active = [...uploads.values()].filter((entry) => entry.userId === userId && ['uploading', 'transferring'].includes(entry.state));
  if (active.length >= MAX_ACTIVE_PER_USER) throw httpError('Too many uploads at the same time', 429);
  const id = crypto.randomUUID();
  const file = appFiles.newTempFile();
  fs.writeFileSync(file, Buffer.alloc(0), { mode: 0o600 });
  const entry = {
    id, userId, name: cleanFileName(name), size: bytes, received: 0, nextSeq: 0,
    file, state: 'uploading', message: '', target, createdAt: Date.now(), updatedAt: Date.now()
  };
  uploads.set(id, entry);
  return publicUpload(entry);
}

function getEntry(userId, id) {
  const entry = uploads.get(String(id || ''));
  if (!entry || entry.userId !== userId) throw httpError('Upload not found', 404);
  return entry;
}

async function appendChunk({ userId, id, seq, data }) {
  const entry = getEntry(userId, id);
  if (entry.state !== 'uploading') throw httpError('Upload is not accepting data', 409);
  const sequence = Number(seq);
  if (!Number.isInteger(sequence) || sequence < 0) throw httpError('Invalid chunk number', 400);
  if (sequence < entry.nextSeq) return publicUpload(entry); // retry of a stored chunk
  if (sequence > entry.nextSeq) throw httpError('Chunk out of order', 409);
  if (!Buffer.isBuffer(data) || !data.length) throw httpError('Empty chunk', 400);
  if (data.length > MAX_CHUNK_BYTES) throw httpError('Chunk too large', 413);
  if (entry.received + data.length > entry.size) throw httpError('More data than announced', 400);
  if (entry.busy) throw httpError('Previous chunk still being stored', 409);
  entry.busy = true;
  try {
    await fs.promises.appendFile(entry.file, data);
    entry.received += data.length;
    entry.nextSeq = sequence + 1;
    entry.updatedAt = Date.now();
  } finally {
    entry.busy = false;
  }
  return publicUpload(entry);
}

function windowsScript(url, name) {
  const b64Name = Buffer.from(name, 'utf8').toString('base64');
  return [
    "$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'",
    'try{[Net.ServicePointManager]::SecurityProtocol=[Net.ServicePointManager]::SecurityProtocol -bor 3072}catch{}',
    `$name=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b64Name}'))`,
    '$p=$null',
    '$u=(Get-CimInstance Win32_ComputerSystem).UserName',
    'if($u){try{$sid=(New-Object Security.Principal.NTAccount($u)).Translate([Security.Principal.SecurityIdentifier]).Value;$p=(Get-CimInstance Win32_UserProfile|Where-Object{$_.SID -eq $sid}).LocalPath}catch{}}',
    "if(-not $p){$p=(Get-CimInstance Win32_UserProfile|Where-Object{-not $_.Special -and $_.LocalPath -like '*\\Users\\*'}|Sort-Object LastUseTime -Descending|Select-Object -First 1).LocalPath}",
    "if(-not $p){Write-Output 'NO_USER';exit 3}",
    "$d=Join-Path $p 'Downloads';if(-not(Test-Path -LiteralPath $d)){New-Item -ItemType Directory -Path $d|Out-Null}",
    '$b=[IO.Path]::GetFileNameWithoutExtension($name);$e=[IO.Path]::GetExtension($name);$t=Join-Path $d $name;$i=1',
    'while(Test-Path -LiteralPath $t){$t=Join-Path $d ("$b ($i)$e");$i++}',
    `Invoke-WebRequest -UseBasicParsing -Uri '${url}' -OutFile $t`,
    'Write-Output ("SAVED:"+$t)'
  ].join("\n");
}

function linuxScript(url, name) {
  const b64Name = Buffer.from(name, 'utf8').toString('base64');
  return [
    'set -e',
    `name=$(printf %s '${b64Name}' | base64 -d)`,
    "u=$(who 2>/dev/null | awk 'NR==1{print $1}')",
    "[ -z \"$u\" ] && u=$(getent passwd | awk -F: '$3>=1000 && $3<60000 && $6 ~ /^\\/home\\// {print $1; exit}')",
    '[ -z "$u" ] && { echo NO_USER; exit 3; }',
    'h=$(getent passwd "$u" | cut -d: -f6)',
    'd="$h/Downloads"',
    "if command -v xdg-user-dir >/dev/null 2>&1; then x=$(su -s /bin/sh \"$u\" -c 'xdg-user-dir DOWNLOAD' 2>/dev/null || true); if [ -n \"$x\" ] && [ \"$x\" != \"$h\" ]; then d=\"$x\"; fi; fi",
    'mkdir -p "$d"; chown "$u": "$d" 2>/dev/null || true',
    'case "$name" in *.*) b="${name%.*}"; e=".${name##*.}";; *) b="$name"; e="";; esac',
    't="$d/$name"; i=1; while [ -e "$t" ]; do t="$d/$b ($i)$e"; i=$((i+1)); done',
    `if command -v curl >/dev/null 2>&1; then curl -fsSL --retry 3 -o "$t" '${url}'; `
      + `elif command -v wget >/dev/null 2>&1; then wget -q -O "$t" '${url}'; `
      + `elif command -v python3 >/dev/null 2>&1; then python3 -c 'import sys,urllib.request; urllib.request.urlretrieve(sys.argv[1], sys.argv[2])' '${url}' "$t"; `
      + 'else echo NO_DOWNLOADER; exit 4; fi',
    'chown "$u": "$t" 2>/dev/null || true',
    'echo "SAVED:$t"'
  ].join("\n");
}

function friendlyFailure(result) {
  const text = `${result.out}\n${result.err}`;
  if (/NO_USER/.test(text)) return { code: 'NO_USER', message: 'No user profile found in the VM. Log in once (finish the setup) and try again.' };
  if (/NO_DOWNLOADER/.test(text)) return { code: 'NO_DOWNLOADER', message: 'The VM has neither curl, wget nor python3 to fetch the file.' };
  const line = text.split('\n').map((item) => item.trim()).filter(Boolean).slice(-2).join(' ');
  return { code: 'FETCH_FAILED', message: `The VM could not fetch the file${line ? `: ${line.slice(0, 300)}` : ''}. Is the VM network configured?` };
}

async function runTransfer(entry, apiBase) {
  const { clusterUrl, apiToken, node, vmid } = entry.target;
  try {
    const os = await vmAgentOsInfo(clusterUrl, apiToken, node, vmid);
    entry.token = appFiles.createTransfer({ kind: 'get', file: entry.file, size: entry.size, cleanup: false });
    const url = appFiles.transferUrl(apiBase, entry.token);
    const windows = os.id === 'mswindows' || /windows/i.test(os.name);
    const command = windows
      ? ['powershell.exe', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(windowsScript(url, entry.name), 'utf16le').toString('base64')]
      : ['/bin/sh', '-c', linuxScript(url, entry.name)];
    const result = await vmAgentExec(clusterUrl, apiToken, node, vmid, command);
    const saved = /SAVED:(.+)/.exec(result.out);
    if (result.exitcode !== 0 || !saved) { const failure = friendlyFailure(result); throw Object.assign(new Error(failure.message), { friendly: true, code: failure.code }); }
    entry.state = 'done';
    entry.savedPath = saved[1].trim();
    entry.message = '';
  } catch (error) {
    entry.state = 'failed';
    entry.code = error.code || 'FAILED';
    entry.message = error.code === 'NO_AGENT'
      ? 'The QEMU Guest Agent is not running in the VM (Windows: install virtio-win-guest-tools, Linux: install and start qemu-guest-agent).'
      : (error.friendly ? error.message : `Transfer failed: ${String(error.message || error).slice(0, 300)}`);
  } finally {
    entry.updatedAt = Date.now();
    if (entry.token) { appFiles.dropTransfer(entry.token); entry.token = null; }
    appFiles.removeFile(entry.file);
  }
}

function finishUpload({ userId, id, apiBase }) {
  const entry = getEntry(userId, id);
  if (entry.state !== 'uploading') return publicUpload(entry);
  if (entry.received !== entry.size) throw httpError('The upload is incomplete', 409);
  entry.state = 'transferring';
  entry.updatedAt = Date.now();
  runTransfer(entry, apiBase).catch(() => {});
  return publicUpload(entry);
}

function uploadStatus({ userId, id }) {
  return publicUpload(getEntry(userId, id));
}

function cancelUpload({ userId, id }) {
  const entry = getEntry(userId, id);
  if (entry.state === 'transferring') throw httpError('The file is already being copied into the VM', 409);
  removeEntry(entry);
  return true;
}

module.exports = { MAX_CHUNK_BYTES, MAX_FILE_BYTES, startUpload, appendChunk, finishUpload, uploadStatus, cancelUpload };
