/**
 * 1.4.171: SSH public keys per user.
 *
 * - Users store their public keys (never private keys) in the settings.
 * - Keys marked "auto" are written into new self-service containers at creation
 *   (Proxmox option ssh-public-keys, root user).
 * - Existing machines: a key is added to / removed from authorized_keys with the
 *   same ways as tasks (guest agent, Tiks, SSH; see taskService.runScriptNow).
 *   Linux: ~/.ssh/authorized_keys of the chosen user (default: root, or the stored SSH login).
 *   Windows (OpenSSH): administrators_authorized_keys for admins, else the user profile.
 */
const crypto = require('crypto');
const { trimChar } = require('../utils/safeText');
const { get, all, run } = require('../config/database');

const MAX_KEYS_PER_USER = 20;
const KEY_TYPES = [
  'ssh-ed25519',
  'ssh-rsa',
  'ecdsa-sha2-nistp256',
  'ecdsa-sha2-nistp384',
  'ecdsa-sha2-nistp521',
  'sk-ssh-ed25519@openssh.com',
  'sk-ecdsa-sha2-nistp256@openssh.com'
];

function httpError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

let schemaPromise = null;
function ensureSchema() {
  if (!schemaPromise) {
    schemaPromise = (async () => {
      await run(`CREATE TABLE IF NOT EXISTS user_ssh_keys (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        name TEXT NOT NULL,
        public_key TEXT NOT NULL,
        key_type TEXT NOT NULL,
        fingerprint TEXT NOT NULL,
        auto_add INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      )`);
      await run('CREATE UNIQUE INDEX IF NOT EXISTS idx_user_ssh_keys_fp ON user_ssh_keys (user_id, fingerprint)').catch(() => {});
      await run(`CREATE TABLE IF NOT EXISTS resource_ssh_keys (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        resource_id INTEGER NOT NULL,
        key_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        login_user TEXT NOT NULL DEFAULT '',
        deployed_at TEXT NOT NULL
      )`);
      await run('CREATE UNIQUE INDEX IF NOT EXISTS idx_resource_ssh_keys ON resource_ssh_keys (resource_id, key_id, login_user)').catch(() => {});
    })().catch((error) => { schemaPromise = null; throw error; });
  }
  return schemaPromise;
}

/** Parses and validates an OpenSSH public key line. Returns { type, blob, comment, line, fingerprint }. */
function parsePublicKey(raw) {
  const text = String(raw || '').replace(/\r/g, '').trim();
  if (!text) throw httpError('Please paste a public key.');
  if (/PRIVATE KEY/.test(text)) throw httpError('This is a private key. Only paste the public key (the .pub file); keep the private key on your computer.');
  if (text.includes('\n')) throw httpError('Please paste exactly one key (one line).');
  // Split by hand: type, key data, optional comment (a regex here was open to ReDoS).
  const typeEnd = text.search(/\s/);
  const rest = typeEnd > 0 ? text.slice(typeEnd).trimStart() : '';
  const blobEnd = rest.search(/\s/);
  const parts = [text.slice(0, Math.max(typeEnd, 0)), blobEnd < 0 ? rest : rest.slice(0, blobEnd), blobEnd < 0 ? '' : rest.slice(blobEnd).trimStart()];
  const match = typeEnd > 0 && /^[A-Za-z0-9+/]+={0,3}$/.test(parts[1]) ? [text, ...parts] : null;
  if (!match || !KEY_TYPES.includes(match[1])) throw httpError('Not a valid SSH public key. Supported: ed25519, RSA, ECDSA (with or without security key).');
  const [, type, blob] = match;
  let buffer;
  try { buffer = Buffer.from(blob, 'base64'); } catch (_) { throw httpError('The key data is not valid.'); }
  // The key blob starts with the length-prefixed type name.
  const nameLength = buffer.length >= 4 ? buffer.readUInt32BE(0) : 0;
  if (!nameLength || buffer.length < 4 + nameLength || buffer.slice(4, 4 + nameLength).toString('ascii') !== type) {
    throw httpError('The key data does not match the key type.');
  }
  if (type === 'ssh-rsa' && buffer.length < 270) throw httpError('RSA keys need at least 2048 bits; ed25519 is recommended.');
  const comment = trimChar(String(match[3] || '').replace(/[^A-Za-z0-9@._+:-]+/g, '-'), '-').slice(0, 100);
  const fingerprint = `SHA256:${crypto.createHash('sha256').update(buffer).digest('base64').replace(/=+$/, '')}`;
  return { type, blob, comment, line: comment ? `${type} ${blob} ${comment}` : `${type} ${blob}`, fingerprint };
}

function mapKey(row) {
  return {
    id: row.id,
    name: row.name,
    type: row.key_type,
    fingerprint: row.fingerprint,
    autoAdd: Number(row.auto_add) === 1,
    createdAt: row.created_at,
    preview: `${row.key_type} …${String(row.public_key).split(' ')[1]?.slice(-12) || ''}`
  };
}

async function listKeys(userId) {
  await ensureSchema();
  const rows = await all('SELECT * FROM user_ssh_keys WHERE user_id = ? ORDER BY id ASC', [userId]);
  return rows.map(mapKey);
}

async function addKey(userId, { name, publicKey, autoAdd = true } = {}) {
  await ensureSchema();
  const parsed = parsePublicKey(publicKey);
  const count = await get('SELECT COUNT(*) AS count FROM user_ssh_keys WHERE user_id = ?', [userId]);
  if (Number(count?.count || 0) >= MAX_KEYS_PER_USER) throw httpError(`At most ${MAX_KEYS_PER_USER} keys can be stored.`);
  const existing = await get('SELECT id FROM user_ssh_keys WHERE user_id = ? AND fingerprint = ?', [userId, parsed.fingerprint]);
  if (existing) throw httpError('This key is already stored.', 409);
  const cleanName = String(name || '').trim().slice(0, 60) || parsed.comment || parsed.type;
  const result = await run(
    'INSERT INTO user_ssh_keys (user_id, name, public_key, key_type, fingerprint, auto_add, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [userId, cleanName, parsed.line, parsed.type, parsed.fingerprint, autoAdd === false ? 0 : 1, new Date().toISOString()]
  );
  return mapKey(await get('SELECT * FROM user_ssh_keys WHERE id = ?', [result.lastID]));
}

async function updateKey(userId, keyId, { name, autoAdd } = {}) {
  await ensureSchema();
  const row = await get('SELECT * FROM user_ssh_keys WHERE id = ? AND user_id = ?', [keyId, userId]);
  if (!row) throw httpError('Key not found.', 404);
  const nextName = name === undefined ? row.name : (String(name || '').trim().slice(0, 60) || row.name);
  const nextAuto = autoAdd === undefined ? Number(row.auto_add) : (autoAdd ? 1 : 0);
  await run('UPDATE user_ssh_keys SET name = ?, auto_add = ? WHERE id = ?', [nextName, nextAuto, row.id]);
  return mapKey(await get('SELECT * FROM user_ssh_keys WHERE id = ?', [row.id]));
}

/** Removes the key from the account; machines keep it until it is removed there. */
async function deleteKey(userId, keyId) {
  await ensureSchema();
  const row = await get('SELECT id FROM user_ssh_keys WHERE id = ? AND user_id = ?', [keyId, userId]);
  if (!row) throw httpError('Key not found.', 404);
  await run('DELETE FROM user_ssh_keys WHERE id = ?', [row.id]);
  await run('DELETE FROM resource_ssh_keys WHERE key_id = ?', [row.id]).catch(() => {});
}

/** Public key lines for new containers (Proxmox ssh-public-keys). */
async function autoKeysFor(userId) {
  if (!userId) return '';
  try {
    await ensureSchema();
    const rows = await all('SELECT public_key FROM user_ssh_keys WHERE user_id = ? AND auto_add = 1 ORDER BY id ASC', [userId]);
    return rows.map((row) => row.public_key).join('\n');
  } catch (_) {
    return '';
  }
}

async function rememberAutoKeys(userId, resourceId) {
  try {
    await ensureSchema();
    const rows = await all('SELECT id FROM user_ssh_keys WHERE user_id = ? AND auto_add = 1', [userId]);
    const now = new Date().toISOString();
    for (const row of rows) {
      // eslint-disable-next-line no-await-in-loop
      await run('INSERT OR IGNORE INTO resource_ssh_keys (resource_id, key_id, user_id, login_user, deployed_at) VALUES (?, ?, ?, ?, ?)', [resourceId, row.id, userId, 'root', now]);
    }
  } catch (_) { /* best effort */ }
}

// 1.5.27: a cloned server carries the keys of the original on its disk.
async function copyResourceKeys(fromResourceId, toResourceId) {
  await ensureSchema();
  await run(`INSERT OR IGNORE INTO resource_ssh_keys (resource_id, key_id, user_id, login_user, deployed_at)
    SELECT ?, key_id, user_id, login_user, ? FROM resource_ssh_keys WHERE resource_id = ?`, [toResourceId, new Date().toISOString(), fromResourceId]);
}

function normalizeLoginUser(value) {
  const user = String(value || '').trim();
  if (!user) return '';
  if (!/^[a-z_][a-z0-9_.-]{0,31}$/i.test(user)) throw httpError('The user name may only contain letters, numbers, dot, dash and underscore.');
  return user;
}

/* Scripts: the key line is validated (base64 + safe comment), so single quoting is safe. */
function linuxScript(action, line, loginUser) {
  const user = loginUser ? `'${loginUser}'` : '"$(id -un)"';
  const change = action === 'add'
    ? `grep -qxF "$KEY" "$F" && echo KEY_PRESENT || { printf '%s\\n' "$KEY" >> "$F" && echo KEY_ADDED; }`
    : `if grep -qxF "$KEY" "$F"; then { grep -vxF "$KEY" "$F" || true; } > "$F.hp-tmp"; cat "$F.hp-tmp" > "$F"; rm -f "$F.hp-tmp"; echo KEY_REMOVED; else echo KEY_ABSENT; fi`;
  return [
    'set -e',
    `U=${user}`,
    `KEY='${line}'`,
    'H=$(getent passwd "$U" 2>/dev/null | cut -d: -f6)',
    '[ -n "$H" ] || { echo "USER_MISSING $U"; exit 3; }',
    'D="$H/.ssh"; F="$D/authorized_keys"',
    action === 'add' ? 'mkdir -p "$D"; touch "$F"; chmod 700 "$D"; chmod 600 "$F"' : '[ -f "$F" ] || { echo KEY_ABSENT; exit 0; }',
    change,
    'chown "$U" "$D" "$F" 2>/dev/null || true',
    // 1.4.172: make sure the SSH server runs and starts with the machine
    action === 'add' ? 'if command -v systemctl >/dev/null 2>&1; then systemctl enable --now ssh >/dev/null 2>&1 || systemctl enable --now sshd >/dev/null 2>&1 || true; elif command -v rc-service >/dev/null 2>&1; then rc-update add sshd default >/dev/null 2>&1; rc-service sshd start >/dev/null 2>&1 || true; fi' : ':',
    'command -v sshd >/dev/null 2>&1 || [ -x /usr/sbin/sshd ] || echo NO_SSHD'
  ].join('\n');
}

function windowsScript(action, line, loginUser) {
  const ps = (value) => `'${String(value).replace(/'/g, "''")}'`;
  return [
    "$ErrorActionPreference = 'Stop'",
    `$key = ${ps(line)}`,
    `$user = ${ps(loginUser || '')}`,
    "$svc = Get-Service sshd -ErrorAction SilentlyContinue",
    "if (-not $svc) { 'NO_SSHD' }",
    action === 'add' ? "if ($svc) { Set-Service sshd -StartupType Automatic; if ($svc.Status -ne 'Running') { Start-Service sshd } }" : "",
    "$admin = $true",
    "if ($user) { $admin = [bool](Get-LocalGroupMember -SID 'S-1-5-32-544' -ErrorAction SilentlyContinue | Where-Object { $_.Name -match ('\\\\' + [regex]::Escape($user) + '$') }) }",
    "if ($admin) { $file = Join-Path $env:ProgramData 'ssh\\administrators_authorized_keys' } else { $file = Join-Path ('C:\\Users\\' + $user) '.ssh\\authorized_keys' }",
    "$dir = Split-Path $file; if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }",
    "$lines = @(); if (Test-Path $file) { $lines = @(Get-Content $file | Where-Object { $_ -ne '' }) }",
    action === 'add'
      ? "if ($lines -contains $key) { 'KEY_PRESENT' } else { $lines += $key; Set-Content -Path $file -Value $lines -Encoding ascii; 'KEY_ADDED' }"
      : "if ($lines -contains $key) { Set-Content -Path $file -Value @($lines | Where-Object { $_ -ne $key }) -Encoding ascii; 'KEY_REMOVED' } else { 'KEY_ABSENT' }",
    "if ($admin -and (Test-Path $file)) { icacls $file /inheritance:r /grant '*S-1-5-32-544:F' /grant '*S-1-5-18:F' | Out-Null }"
  ].join('\r\n');
}

/**
 * Adds or removes one stored key on a machine. `runScriptNow` comes from taskService
 * (passed in to keep the modules independent).
 */
async function applyKey(runScriptNow, userId, resourceId, keyId, { action = 'add', loginUser = '' } = {}) {
  await ensureSchema();
  const row = await get('SELECT * FROM user_ssh_keys WHERE id = ? AND user_id = ?', [keyId, userId]);
  if (!row) throw httpError('Key not found.', 404);
  const storedUser = normalizeLoginUser(loginUser);
  const verb = action === 'remove' ? 'remove' : 'add';
  // 1.5.124: "Administrators" is the shared Windows key file, not an account; as an account name the key was not found
  const user = verb === 'remove' && storedUser === 'Administrators' ? '' : storedUser;
  const result = await runScriptNow(userId, resourceId, {
    linux: linuxScript(verb, row.public_key, user),
    windows: windowsScript(verb, row.public_key, user)
  }, { timeoutMs: 45000 });
  const output = `${result.out}\n${result.err}`;
  const missing = output.match(/USER_MISSING (\S+)/);
  if (missing) throw httpError(`The user ${missing[1]} does not exist on this machine.`);
  if (result.exitcode !== 0 || !/KEY_(ADDED|PRESENT|REMOVED|ABSENT)/.test(output)) {
    const detail = output.replace(/\s+/g, ' ').trim().slice(0, 300);
    throw httpError(`The key could not be ${verb === 'add' ? 'added' : 'removed'}${detail ? `: ${detail}` : '.'}`, 502);
  }
  const effectiveUser = storedUser || result.loginUser || (result.windows ? 'Administrators' : 'root');
  if (verb === 'add') {
    await run('INSERT OR IGNORE INTO resource_ssh_keys (resource_id, key_id, user_id, login_user, deployed_at) VALUES (?, ?, ?, ?, ?)', [resourceId, row.id, userId, effectiveUser, new Date().toISOString()]);
  } else {
    await run('DELETE FROM resource_ssh_keys WHERE resource_id = ? AND key_id = ? AND login_user = ?', [resourceId, row.id, effectiveUser]);
  }
  return {
    status: (output.match(/KEY_(ADDED|PRESENT|REMOVED|ABSENT)/) || [])[1].toLowerCase(),
    loginUser: effectiveUser,
    method: result.method,
    windows: result.windows,
    noSshServer: /NO_SSHD/.test(output)
  };
}

/** 1.5.124: keys of all users that UPC put on this machine and that are still there. */
async function countResourceKeys(resourceId) {
  await ensureSchema();
  return Number((await get('SELECT COUNT(*) AS count FROM resource_ssh_keys WHERE resource_id = ?', [resourceId]))?.count || 0);
}

/** The user's keys with the logins each one was added to on this machine. */
async function keysForResource(userId, resourceId) {
  await ensureSchema();
  const keys = await listKeys(userId);
  const deployed = await all('SELECT key_id, login_user, deployed_at FROM resource_ssh_keys WHERE resource_id = ? AND user_id = ?', [resourceId, userId]);
  return keys.map((key) => ({
    ...key,
    deployedTo: deployed.filter((item) => Number(item.key_id) === Number(key.id)).map((item) => ({ loginUser: item.login_user, deployedAt: item.deployed_at }))
  }));
}

module.exports = {
  ensureSchema, parsePublicKey, listKeys, addKey, updateKey, deleteKey,
  autoKeysFor, rememberAutoKeys, copyResourceKeys, applyKey, countResourceKeys, keysForResource, linuxScript, windowsScript
};
