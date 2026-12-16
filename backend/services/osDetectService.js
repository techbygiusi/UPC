/**
 * 1.3.107: detect the operating system of VMs without a QEMU guest agent.
 *
 * Proxmox only knows "Linux" for such VMs. When the service has stored SSH
 * credentials and a service IP, the portal reads /etc/os-release once over
 * SSH and remembers the result in resources.detected_os. Runs in the
 * background, never blocks a request, and is throttled per resource.
 */
const { get, run } = require('../config/database');
const { decrypt } = require('./cryptoService');
const { executeSshCommand } = require('./consoleService');

const SUCCESS_RECHECK_MS = 7 * 24 * 60 * 60 * 1000;
const FAILURE_RECHECK_MS = 6 * 60 * 60 * 1000;
const MAX_PARALLEL = 2;

const running = new Set();
const queue = [];

function isGenericOs(value) {
  const text = String(value || '').trim().toLowerCase();
  return !text || text === 'linux' || text === 'other' || text.startsWith('linux ') || text === 'l26' || text === 'unknown';
}

/** True when the reported OS has no version number ("Linux", "Debian"). */
function lacksVersion(value) {
  return isGenericOs(value) || !/\d/.test(String(value || ''));
}

/** One display format everywhere: "Debian 13 (trixie)", "Ubuntu 24.04 LTS". */
function cleanOsName(value) {
  return String(value || '').replace(/\s+GNU\/Linux\b/i, '').replace(/\s+/g, ' ').trim();
}

function parseOsRelease(text) {
  const values = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const match = line.match(/^([A-Z_]+)=(.*)$/);
    if (!match) continue;
    values[match[1]] = match[2].trim().replace(/^["']|["']$/g, '');
  }
  const name = values.PRETTY_NAME || [values.NAME, values.VERSION_ID].filter(Boolean).join(' ');
  return String(name || '').replace(/[^\w .()/+-]/g, '').replace(/\s+GNU\/Linux\b/i, '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

async function credentialFor(resourceId) {
  const row = await get(
    `SELECT username, secret_encrypted FROM resource_credentials
     WHERE resource_id = ? AND COALESCE(purpose, 'general') != 'management'
       AND TRIM(COALESCE(username, '')) != '' AND secret_encrypted IS NOT NULL
     ORDER BY CASE WHEN COALESCE(is_ssh_console, 0) = 1 THEN 0 ELSE 1 END,
       CASE WHEN LOWER(TRIM(COALESCE(username, ''))) = 'root' THEN 0 ELSE 1 END,
       id DESC
     LIMIT 1`,
    [resourceId]
  );
  if (!row) return null;
  const password = decrypt(row.secret_encrypted);
  return password ? { username: String(row.username).trim(), password } : null;
}

const OS_RELEASE_COMMAND = 'cat /etc/os-release 2>/dev/null || cat /usr/lib/os-release 2>/dev/null';

async function detect(job) {
  let detected = '';
  try {
    if (job.mode === 'lxc') {
      // 1.3.109: self-service/App containers – run inside the container via the Portal agent.
      const appStore = require('./appStoreService');
      const result = await appStore.execInContainer(job.ctx, OS_RELEASE_COMMAND, 20000);
      detected = Number(result?.exitCode) === 0 ? parseOsRelease(result?.stdout) : '';
    } else {
    const credential = await credentialFor(job.id);
    if (credential) {
      const result = await executeSshCommand({
        host: job.host,
        port: job.port,
        username: credential.username,
        password: credential.password,
        command: OS_RELEASE_COMMAND,
        timeout: 12000
      });
      detected = parseOsRelease(result?.stdout);
    }
    }
  } catch (_) {
    detected = '';
  }
  try {
    if (detected) await run('UPDATE resources SET detected_os = ?, detected_os_checked_at = CURRENT_TIMESTAMP WHERE id = ?', [detected, job.id]);
    else await run('UPDATE resources SET detected_os_checked_at = CURRENT_TIMESTAMP WHERE id = ?', [job.id]);
  } catch (_) { /* best effort */ }
}

function pump() {
  while (running.size < MAX_PARALLEL && queue.length) {
    const job = queue.shift();
    running.add(job.id);
    detect(job).finally(() => {
      running.delete(job.id);
      pump();
    });
  }
}

function due(row) {
  const checked = row.detected_os_checked_at ? Date.parse(String(row.detected_os_checked_at).replace(' ', 'T') + 'Z') : 0;
  if (!checked || Number.isNaN(checked)) return true;
  return Date.now() - checked > (row.detected_os ? SUCCESS_RECHECK_MS : FAILURE_RECHECK_MS);
}

/** Queue detection for VMs whose OS is unknown. `items` = [{ row, resource, guestOs }]. */
function scheduleOsDetection(items = []) {
  for (const { row, resource, guestOs } of items) {
    if (!row || !resource) continue;
    if (!String(resource.status || '').toLowerCase().includes('run')) continue;
    if (!due(row) || running.has(row.id) || queue.some((job) => job.id === row.id)) continue;
    if (resource.type === 'qemu') {
      if (!isGenericOs(guestOs) || !resource.primaryIp) continue;
      queue.push({ id: row.id, mode: 'ssh', host: resource.primaryIp, port: Number(row.ssh_port || 22) });
    } else if (resource.type === 'lxc') {
      // Proxmox only reports the family ("debian") for containers – read the exact version.
      if (!lacksVersion(guestOs)) continue;
      if (!row.provisioned_id) {
        // 1.3.110: admin-assigned containers – SSH with the stored credentials (like VMs).
        if (resource.primaryIp) queue.push({ id: row.id, mode: 'ssh', host: resource.primaryIp, port: Number(row.ssh_port || 22) });
        continue;
      }
      if (!row.cluster_url || !row.api_token) continue;
      let apiToken = '';
      try { apiToken = decrypt(row.api_token); } catch (_) { apiToken = ''; }
      if (!apiToken) continue;
      queue.push({
        id: row.id,
        mode: 'lxc',
        ctx: { cluster_id: row.cluster_id, cluster_url: row.cluster_url, apiToken, vmid: row.container_id, resource_id: row.id, ip: resource.primaryIp || '' }
      });
    }
  }
  pump();
}

module.exports = { scheduleOsDetection, isGenericOs, lacksVersion, parseOsRelease, cleanOsName };
