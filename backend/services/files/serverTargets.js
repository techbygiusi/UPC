/**
 * 1.5.4: file manager for servers (containers and VMs).
 *
 * Decides who may open the files of a resource and which way the portal reaches them:
 *
 *   container (LXC)     -> the same way as App Store installations: file actions of the
 *                          Tiks, shell commands through the agent / SSH bridge,
 *                          or SSH as root (appStoreService.execInContainer)
 *   VM with Linux       -> QEMU Guest Agent, shell commands through /bin/sh (the same scripts)
 *   VM with Windows     -> QEMU Guest Agent, PowerShell (windowsDriver.js)
 *   VM without agent    -> SFTP with the stored SSH login (sftpDriver.js)
 *
 * Rights:
 *   Self-service:    owner, and share partners whose role has the permission "files"
 *                    (console operator, resource manager, full access). On by default; the
 *                    administrator can switch it off per resource.
 *   Admin-assigned:  users with access, only when the administrator switched the file
 *                    manager on for the resource.
 *   Administrators:  admin-assigned resources only. Self-service servers are private to
 *                    their owner, as for credentials and SSH.
 *   "Only for me":   the administrator is also the owner of the servers created in the portal
 *                    and gets the owner's rights for them. Servers of other users stay private.
 *
 * FILE_MANAGER_SERVERS=0 switches the file manager for servers off; FILE_MANAGER_SFTP=0
 * switches the SFTP fallback off.
 */
const { get } = require('../../config/database');
const { AppError } = require('../../middleware/errorHandler');
const { HTTP_STATUS } = require('../../config/constants');
const { decrypt } = require('../cryptoService');
const { getAllContainers, vmAgentOsInfo, vmAgentExec } = require('../proxmoxService');
const { resourceAccessForRow } = require('../resourceShareService');

const bad = (message, status = HTTP_STATUS.BAD_REQUEST) => new AppError(message, status);
const PRIVATE = 'This service is user-managed. Credential and SSH access is private to the service owner.';
const OS_CACHE_MS = 60000;
const osCache = new Map();

const serversEnabled = () => process.env.FILE_MANAGER_SERVERS !== '0';
const sftpEnabled = () => process.env.FILE_MANAGER_SFTP !== '0';

// The same access rule as the server list of the user (direct, group, share).
const ACCESS = `(
  r.user_id = ?
  OR (r.group_id IS NOT NULL AND r.group_id IN (SELECT group_id FROM user_groups WHERE user_id = ?))
  OR EXISTS (SELECT 1 FROM resource_shares rsf JOIN users rsu ON rsu.id = rsf.user_id AND rsu.role = 'user' WHERE rsf.resource_id = r.id AND rsf.user_id = ?)
  OR EXISTS (SELECT 1 FROM provisioned_machines pmo WHERE pmo.cluster_id = r.cluster_id AND CAST(pmo.vmid AS TEXT) = CAST(r.container_id AS TEXT) AND pmo.user_id = ?)
)`;

async function loadRow(resourceId, userId, admin) {
  const id = Number(resourceId);
  if (!Number.isSafeInteger(id) || id <= 0) throw bad('Server not found', HTTP_STATUS.NOT_FOUND);
  const select = `SELECT r.*, pc.url AS cluster_url, pc.api_token, pc.name AS cluster_name,
      rs_access.role AS share_role, pm.id AS provisioned_id, pm.ip AS provisioned_ip, pm.user_id AS provisioned_user_id
    FROM resources r
    JOIN proxmox_clusters pc ON pc.id = r.cluster_id
    LEFT JOIN resource_shares rs_access ON rs_access.resource_id = r.id AND rs_access.user_id = ?
    LEFT JOIN provisioned_machines pm ON pm.cluster_id = r.cluster_id AND CAST(pm.vmid AS TEXT) = CAST(r.container_id AS TEXT)
    WHERE r.id = ?`;
  const row = admin
    ? await get(select, [userId, id])
    : await get(`${select} AND ${ACCESS} AND r.stale_vmid_at IS NULL`, [userId, id, userId, userId, userId, userId]); // 1.5.130: hidden after VMID reuse
  if (!row) throw bad('Server not found', HTTP_STATUS.NOT_FOUND);
  return row;
}

/**
 * Is the file manager available for this row and user? Returns { allowed, reason }.
 * Also used for the flag `canUseFiles` of the server list.
 * `personal`: the portal runs as "Only for me" and userId is its administrator.
 */
function fileAccess(row, userId, { admin = false, personal = false } = {}) {
  if (!serversEnabled()) return { allowed: false, reason: 'The file manager for servers is switched off' };
  const selfService = !!row.provisioned_id;
  const flag = row.file_manager_enabled === null || row.file_manager_enabled === undefined ? null : Number(row.file_manager_enabled);
  const ownServer = personal && selfService && String(row.provisioned_user_id ?? row.user_id ?? '') === String(userId);
  if (admin && !ownServer) {
    if (selfService) return { allowed: false, reason: PRIVATE };
    return { allowed: true };
  }
  if (selfService) {
    if (flag === 0) return { allowed: false, reason: 'The administrator has switched off the file manager for this server' };
    const access = resourceAccessForRow(row, userId);
    if (access.permissions?.files !== true) return { allowed: false, reason: 'Your role does not allow using the file manager' };
    return { allowed: true };
  }
  if (flag !== 1) return { allowed: false, reason: 'The file manager is not enabled for this server' };
  const access = resourceAccessForRow(row, userId);
  if (access.permissions?.console !== true) return { allowed: false, reason: 'Your role does not allow using the file manager' };
  return { allowed: true };
}

// The folder the file manager starts in and never leaves.
function rootFor(row, windows) {
  const raw = String(row.file_manager_path || '').trim();
  if (windows) {
    const value = raw && /^[A-Za-z]:[\\/]/.test(raw) ? raw.replace(/\//g, '\\') : 'C:\\';
    return value.length > 3 ? value.replace(/\\+$/, '') : value;
  }
  if (raw && raw.startsWith('/') && !raw.split('/').includes('..')) return raw.length > 1 ? raw.replace(/\/+$/, '') : '/';
  return '/';
}

async function osOf(row, live, apiToken) {
  const key = `${row.cluster_id}:${live.vmid}`;
  const cached = osCache.get(key);
  if (cached && cached.expires > Date.now()) return cached.value;
  let value;
  try {
    const info = await vmAgentOsInfo(row.cluster_url, apiToken, live.node, live.vmid);
    value = { agent: true, windows: info.id === 'mswindows' || /windows/i.test(info.name), name: info.name };
  } catch (error) {
    value = { agent: false, code: error.code || 'NO_AGENT', detail: error.detail || '' };
  }
  osCache.set(key, { value, expires: Date.now() + (value.agent ? OS_CACHE_MS : 15000) });
  return value;
}

/**
 * Opens the files of a server for one user. Returns what appFileService needs:
 *   { dep, ctx, root, kind, driver }
 * `dep` mirrors the fields of an app installation (id = cache key, names for the page).
 */
async function openServer(ref, userId) {
  // 1.5.53: in "Only for me" the user view of the administrator has the rights of the administration.
  const personal = await require('../personalViewService').isPersonalAdminId(userId);
  const admin = ref.admin === true || personal;
  const row = await loadRow(ref.server, userId, admin);
  const access = fileAccess(row, userId, { admin, personal });
  if (!access.allowed) throw bad(access.reason, HTTP_STATUS.FORBIDDEN);

  const apiToken = decrypt(row.api_token);
  let live;
  try {
    live = (await getAllContainers(row.cluster_url, apiToken)).find((item) => String(item.vmid) === String(row.container_id));
  } catch (error) {
    throw bad(`The cluster is not reachable: ${String(error.message || error).slice(0, 200)}`, HTTP_STATUS.CONFLICT);
  }
  if (!live) throw bad('The server no longer exists on Proxmox', HTTP_STATUS.CONFLICT);
  if (live.status !== 'running') throw bad('The server is not running. Start it to use the file manager.', HTTP_STATUS.CONFLICT);

  const ip = String(row.provisioned_id ? row.provisioned_ip : row.manual_ip || '').split('/')[0].trim();
  const dep = {
    id: `r${row.id}${admin ? 'a' : ''}`,
    resource_id: row.id,
    app_name: row.name || `VMID ${row.container_id}`,
    app_slug: String(row.name || `vm-${row.container_id}`).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'files',
    hostname: row.name || `VMID ${row.container_id}`,
    app_id: null,
    server: true
  };
  const target = { row: { ...row, id: row.id }, clusterUrl: row.cluster_url, apiToken, node: live.node, type: live.type, vmid: live.vmid, userId };

  if (live.type === 'lxc') {
    const ctx = { id: dep.id, cluster_id: row.cluster_id, vmid: live.vmid, cluster_url: row.cluster_url, apiToken, resource_id: row.id, ip };
    return { dep, ctx, root: rootFor(row, false), kind: 'lxc', target };
  }

  const os = await osOf(row, live, apiToken);
  if (os.agent && os.windows) {
    const ctx = { id: dep.id, ga: { clusterUrl: row.cluster_url, apiToken, node: live.node, vmid: live.vmid } };
    // eslint-disable-next-line global-require
    return { dep, ctx, root: rootFor(row, true), kind: 'windows', driver: require('./windowsDriver'), target };
  }
  if (os.agent) {
    // Linux VM: the shell commands of the file manager run through the guest agent.
    const executor = async (command, timeout) => {
      const result = await vmAgentExec(row.cluster_url, apiToken, live.node, live.vmid, ['/bin/sh', '-c', command], { timeoutMs: Math.max(timeout || 60000, 5000), fast: true });
      return { exitCode: result.exitcode, stdout: result.out, stderr: result.err };
    };
    const ctx = { id: dep.id, executor, pageSize: 900000, vm: true };
    return { dep, ctx, root: rootFor(row, false), kind: 'vm', target };
  }

  // No guest agent: SFTP with the SSH login of the server.
  if (sftpEnabled()) {
    // eslint-disable-next-line global-require
    const tasks = require('../taskService');
    const host = await tasks.machineHost(target);
    const login = host ? await tasks.sshCredentialFor(target, userId) : null;
    if (host && login) {
      const ctx = { id: dep.id, ssh: { host, port: Number(row.ssh_port || 22) || 22, username: login.username, password: login.password } };
      // eslint-disable-next-line global-require
      return { dep, ctx, root: rootFor(row, false), kind: 'sftp', driver: require('./sftpDriver'), target };
    }
  }
  if (os.code === 'AGENT_FORBIDDEN') throw bad('The Proxmox API token may not use the QEMU Guest Agent (VM.Monitor or VM.GuestAgent.* is missing).', HTTP_STATUS.CONFLICT);
  throw bad('The QEMU Guest Agent is not running in the VM and no SSH login is stored. Install the guest agent (Windows: virtio-win-guest-tools, Linux: qemu-guest-agent) or store an SSH login for this server.', HTTP_STATUS.CONFLICT);
}

module.exports = { openServer, fileAccess, loadRow, rootFor };
