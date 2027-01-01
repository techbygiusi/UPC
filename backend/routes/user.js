const express = require('express');
const { looksLikeEmail } = require('../utils/safeText');
const net = require('net');
const bcryptjs = require('bcryptjs');
const router = express.Router();
const { registerIdParams, assertNewPassword, cleanLinkUrl } = require('../middleware/validate');
registerIdParams(router);

const { getDatabase, get, run, all } = require('../config/database');
// 1.5.67 / 1.5.69: IP addresses and Racks
const ipam = require('../services/ipamService');
const { getPortalMode } = require('../services/portalModeService'); // 1.5.86
const racks = require('../services/rackService');
const resourceAddresses = require('../services/resourceAddressService'); // 1.5.149
const { HTTP_STATUS } = require('../config/constants');
const { AppError } = require('../middleware/errorHandler');
const {
  getAllContainers,
  getResourceRrdData,
  getContainerDetails,
  getContainerIps,
  powerAction,
  getVmTasks,
  getTaskLog,
  getTaskStatus,
  getCapabilities,
  getClusterFirewallStatus,
  getClusterNodeAddresses,
  createTermProxy,
  getOnlineNodes,
  getNodeBridges,
  getClusterNodes,
  getNodeTemplates,
  getNodeStorages,
  getNextVmidInRange,
  createLxcContainer,
  destroyProxmoxResource,
  resizeSelfServiceLxc,
  getResourceAutostart,
  setResourceAutostart,
  POWER_ACTIONS
} = require('../services/proxmoxService');
const { enrichResources, invalidateResourceDetails } = require('../services/resourceService');
const serverFiles = require('../services/files/serverTargets');
const { encrypt, decrypt } = require('../services/cryptoService');
const { createConsoleSession, testSshConnection, sessionOwner } = require('../services/consoleService');
const { logAudit } = require('../services/auditService');
const { buildPangolinResourceName } = require('../utils/pangolinResourceName');
const {
  getPangolinConfig,
  publicConfig: getPublicPangolinConfig,
  createPublication,
  updatePublication,
  deletePublication,
  domainsForUser,
  resolveDomain,
  findPublicationsForIps,
  forgetPangolinTargets,
  listDomains,
  pangolinUsedRawPorts,
  parsePortPolicy,
  pangolinStateForPublications
} = require('../services/pangolinService');
const { ensureClusterTemplates, getClusterTemplatesCached } = require('../services/templateService');
const { createJob, getJob: getProvisioningJob, listJobsForUser, checkChosenVmid, vmidQueued } = require('../services/provisioningJobService');
const { personalUpc, customLxcAllowed, normalizeCustomLxc, isPrivateIpv4 } = require('../services/lxcCustomOptions'); // 1.5.146, 1.5.147
const { buildAvatarUrl, saveAvatarForUser, deleteAvatarForUser } = require('../services/avatarService');
const { generateToken, revokeUserSessions } = require('../middleware/auth');
const { sendEmail } = require('../services/emailService');
const { testMailTemplate, serviceShareTemplate, serviceOwnershipTransferTemplate } = require('../services/emailTemplates');
const { getResourceAccessStart, syncResourceAccessGrants } = require('../services/resourceAccessService');
const { listShareRoles, roleDefinition, resourceAccessForRow, hasResourcePermission } = require('../services/resourceShareService');
const { isPersonalAdmin, syncPersonalResources } = require('../services/personalViewService');
const {
  getClusterBackupSettings,
  getResourceBackupState,
  createSnapshot,
  restoreSnapshot,
  runBackup,
  removeSnapshot,
  removeBackup,
  restoreBackup,
  saveSchedule,
  deleteSchedule
} = require('../services/backupService');

/**
 * A user can access a resource if they own it, inherit it through an existing
 * customer-group assignment, or have an explicit Self-service invitation.
 */
const ACCESS_FILTER = `(
  r.user_id = ?
  OR (r.group_id IS NOT NULL AND r.group_id IN (SELECT group_id FROM user_groups WHERE user_id = ?))
  OR EXISTS (SELECT 1 FROM resource_shares rsf JOIN users rsu ON rsu.id = rsf.user_id AND rsu.role = 'user' WHERE rsf.resource_id = r.id AND rsf.user_id = ?)
)`;

function normalizeManualIpv4(value) {
  const normalized = String(value || '').trim();
  if (!normalized) return '';
  if (net.isIP(normalized) !== 4) {
    throw new AppError('The service IP must be a valid IPv4 address', HTTP_STATUS.BAD_REQUEST);
  }
  return normalized;
}

function normalizeSshPort(value) {
  const port = value === '' || value === null || value === undefined ? 22 : Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new AppError('The SSH port must be between 1 and 65535', HTTP_STATUS.BAD_REQUEST);
  }
  return port;
}


async function getResourceRowsForUser(userId, resourceId = null) {
  const params = [userId, userId, userId, userId];
  // 1.5.130: an entry whose VMID now belongs to another guest stays hidden until the administrator decides.
  let filter = `WHERE ${ACCESS_FILTER} AND r.stale_vmid_at IS NULL`;
  // 1.5.51: "Only for me": the administrator sees every resource in the user view and owns it there.
  let personalOwner = false;
  const viewer = await get('SELECT role FROM users WHERE id = ?', [userId]).catch(() => null);
  if (viewer?.role === 'admin' && await isPersonalAdmin({ role: 'admin' })) {
    filter = 'WHERE 1 = 1';
    params.length = 1; // only rs_access.user_id remains
    personalOwner = true;
  }

  if (resourceId) {
    filter += ' AND r.id = ?';
    params.push(resourceId);
  }

  return all(`
    SELECT
      r.*,
      pc.name as cluster_name,
      pc.url as cluster_url,
      pc.api_token,
      COALESCE(pc.allow_publishing, 1) as allow_publishing,
      COALESCE(pc.allow_backups, 0) as allow_backups,
      COALESCE(pc.max_cores, 2) as max_cores,
      COALESCE(pc.max_memory_mb, 2048) as max_memory_mb,
      COALESCE(pc.max_disk_gb, 20) as max_disk_gb,
      CASE WHEN pc.ip_start IS NOT NULL AND pc.ip_end IS NOT NULL AND pc.gateway IS NOT NULL THEN 1 ELSE 0 END as pool_configured,
      rs_access.role as share_role,
      (
        SELECT COUNT(*)
        FROM resource_shares rs_count
        JOIN users rs_user ON rs_user.id = rs_count.user_id AND rs_user.role = 'user'
        WHERE rs_count.resource_id = r.id
      ) as share_count,
      (
        SELECT COUNT(*) FROM user_groups ug_count WHERE r.group_id IS NOT NULL AND ug_count.group_id = r.group_id
      ) as group_member_count,
      (
        SELECT asd.app_name
        FROM app_store_deployments asd
        WHERE asd.resource_id = r.id
        ORDER BY asd.id DESC
        LIMIT 1
      ) as app_store_app_name,
      (
        SELECT COALESCE(asd.app_id, 0) || ':' || (CASE WHEN a.icon IS NOT NULL THEN COALESCE(CAST(strftime('%s', a.updated_at) AS INTEGER), 1) ELSE 0 END) || ':' || asd.id
        FROM app_store_deployments asd
        LEFT JOIN app_store_apps a ON a.id = asd.app_id
        WHERE asd.resource_id = r.id
        ORDER BY asd.id DESC
        LIMIT 1
      ) as app_store_logo_ref,
      (
        SELECT asd.id
        FROM app_store_deployments asd
        WHERE asd.resource_id = r.id AND asd.status = 'ready'
        ORDER BY asd.id DESC
        LIMIT 1
      ) as app_store_deployment_id,
      u.name as user_name,
      u.email as user_email,
      cg.name as group_name,
      (
        SELECT tp.id || ':' || tp.logo_version FROM template_profiles tp
        WHERE tp.cluster_id = r.cluster_id AND tp.volid = pm.source_template AND COALESCE(tp.logo, '') <> ''
        LIMIT 1
      ) as template_logo_ref,
      pm.id as provisioned_id,
      pm.ip as provisioned_ip,
      pm.source_template as provisioned_template,
      pm.user_id as provisioned_user_id,
      ${personalOwner ? 1 : 0} as personal_owner
    FROM resources r
    JOIN proxmox_clusters pc ON r.cluster_id = pc.id
    LEFT JOIN resource_shares rs_access ON rs_access.resource_id = r.id AND rs_access.user_id = ?
    LEFT JOIN users u ON r.user_id = u.id
    LEFT JOIN customer_groups cg ON r.group_id = cg.id
    LEFT JOIN provisioned_machines pm ON pm.cluster_id = r.cluster_id AND CAST(pm.vmid AS TEXT) = CAST(r.container_id AS TEXT)
    ${filter}
    ORDER BY r.created_at DESC
  `, params);
}

/**
 * Load one accessible resource with decrypted cluster credentials and its
 * live node/type from Proxmox. Used by power/log/console endpoints.
 */
async function getAccessibleResource(userId, resourceId) {
  const rows = await getResourceRowsForUser(userId, resourceId);
  if (rows.length === 0) {
    throw new AppError('Resource not accessible', HTTP_STATUS.FORBIDDEN);
  }

  const row = rows[0];
  const apiToken = decrypt(row.api_token);
  const containers = await getAllContainers(row.cluster_url, apiToken);
  const live = containers.find(item => String(item.vmid) === String(row.container_id));

  if (!live) {
    throw new AppError('Selected Proxmox resource was not found', HTTP_STATUS.NOT_FOUND);
  }

  return {
    row,
    clusterUrl: row.cluster_url,
    apiToken,
    node: live.node,
    type: live.type,
    vmid: live.vmid,
    name: row.name || live.name,
    status: live.status || 'unknown',
    tags: String(live.tags || '')
  };
}


function selfServiceLimitsForRow(row) {
  return {
    maxCores: Math.max(Number(row?.max_cores || 2), 1),
    maxMemoryMb: Math.max(Number(row?.max_memory_mb || 2048), 256),
    maxDiskGb: Math.min(Math.max(Number(row?.max_disk_gb || 20), 4), 128),
    poolConfigured: row?.pool_configured === undefined ? true : Number(row.pool_configured) === 1 // 1.5.147: clone without pool needs an own IP
  };
}

// 1.3.105: service cards show the App Store logo of the installed app.
function appStoreLogoUrl(row) {
  const [appId, iconLength, deploymentId] = String(row?.app_store_logo_ref || '').split(':').map(Number);
  if (appId > 0 && iconLength > 0) return `/app-store/logos/app/${appId}?v=${iconLength}`;
  if (deploymentId > 0) return `/app-store/logos/deployment/${deploymentId}`;
  return '';
}

// 1.5.66
// Containers with a stored root login can still be reached over SSH without a Tik.
async function markRootLogins(rows) {
  try {
    const ids = new Set((await all("SELECT DISTINCT resource_id FROM resource_credentials WHERE username = 'root' AND secret_encrypted IS NOT NULL")).map((item) => String(item.resource_id)));
    rows.forEach((row) => { if (row) row.root_login = ids.has(String(row.id)); });
  } catch (_) { /* table missing on very old databases: no SSH way */ }
}

function tikReachable(clusterId, node) {
  if (process.env.HIDE_TIK_FEATURES === '0') return true;
  // eslint-disable-next-line global-require
  return !!node && require('../services/tiksConnectorService').reachable(clusterId, node);
}

function decorateResourceForUser(resource, row, userId, caps = {}, publishingConfig = {}, portalMode = "shared") {
  const access = resourceAccessForRow(row, userId);
  const selfService = !!row.provisioned_id;
  const adminManaged = resource.source === 'admin';
  const clusterPublishingEnabled = resource.clusterPublishingEnabled !== false;
  const pangolinAvailable = !!publishingConfig.enabled && clusterPublishingEnabled;
  const mayPublish = selfService ? access.permissions.publicAccess === true : true; // 1.4.163: admin-assigned resources too
  const canPublish = mayPublish && !!resource.publishIp && pangolinAvailable;
  const canManageManualPublicPage = mayPublish && !pangolinAvailable;
  const effectivePublicUrl = adminManaged
    ? (resource.adminPublicUrl || resource.publicUrl || resource.webUrl || '')
    : (resource.openUrl ?? (resource.manualPublicUrl || resource.pangolinPublicUrl || ''));
  const manualConsole = !!(resource.canConfigureManualIp && resource.manualIp && !isWindowsResource(resource));

  return {
    ...resource,
    // 1.4.197: other users are shown by name only; the owner's e-mail address is sent to the owner alone.
    userEmail: String(row.user_id || '') === String(userId || '') ? (resource.userEmail || '') : '',
    publicUrl: effectivePublicUrl,
    webUrl: effectivePublicUrl,
    publicAccessMode: adminManaged ? 'admin' : (pangolinAvailable ? 'pangolin' : 'manual'),
    adminManaged,
    accessRole: access.role,
    accessRoleLabel: access.roleLabel,
    isOwner: access.isOwner,
    // 1.4.179: also admin-assigned resources: shared when other users get them through shares or a group
    isShared: Number(row.share_count || 0) > 0 || Boolean(row.share_role) || Number(row.group_member_count || 0) > 1,
    sharedWithUserCount: selfService ? Number(row.share_count || 0) : 0,
    sharedGroup: Number(row.group_member_count || 0) > 1 ? (row.group_name || '') : '',
    appStoreApp: row.app_store_app_name || '',
    appStoreLogoUrl: appStoreLogoUrl(row),
    appStoreDeploymentId: access.isOwner && row.app_store_deployment_id ? Number(row.app_store_deployment_id) : null,
    permissions: access.permissions,
    // 1.5.90: "Only for me" has no other users, so nothing to share
    canShare: selfService && portalMode !== "personal" && access.permissions.share === true,
    canResize: selfService && access.permissions.resize === true && !!caps.canProvision,
    canManageAutostart: selfService && access.permissions.autostart === true && !!caps.canConfigureOptions,
    selfServiceLimits: selfService ? selfServiceLimitsForRow(row) : null,
    canManageManualPublicPage,
    canManageServiceIp: !adminManaged && access.permissions.serviceIp === true && !!resource.canConfigureManualIp,
    canManagePublicPage: !adminManaged && access.permissions.serviceLinks === true,
    // 1.4.54: on admin-assigned resources users keep personal credentials
    // (only visible to themselves) next to the administrator's ones.
    canManageCredentials: adminManaged ? true : access.permissions.credentials === true,
    personalCredentials: adminManaged,
    canViewCredentials: adminManaged || access.permissions.credentials === true,
    canManageBackups: access.permissions.backups === true,
    canPublish,
    publishingClusterEnabled: clusterPublishingEnabled,
    canDelete: selfService && access.isOwner && !!caps.canProvision,
    // 1.5.27: own self-service containers (not App Store apps) can be cloned
    canClone: selfService && access.isOwner && !row.app_store_deployment_id && String(resource.type || '').toLowerCase() === 'lxc' && !!caps.canProvision && !!caps.canClone && cloneServersEnabled(),
    // 1.5.4: file manager for the server (rights and admin switch; the way is chosen when it opens)
    // 1.5.66: containers need an online Tik (or the SSH bridge) on their node, otherwise the button is hidden
    canUseFiles: serverFiles.fileAccess(row, userId, { admin: Number(row.personal_owner) === 1, personal: Number(row.personal_owner) === 1 }).allowed
      && (String(resource.type || '').toLowerCase() !== 'lxc' || !!row.root_login || tikReachable(resource.clusterId, resource.node)),
    // 1.4.52: Windows VMs get the graphical console (and RDP), never SSH.
    consoleMode: resource.canConfigureManualIp && resource.manualIp && !isWindowsResource(resource) ? 'ssh' : 'proxmox',
    capabilities: {
      ...caps,
      canPower: !!caps.canPower && access.permissions.power === true,
      canConsole: access.permissions.console === true && (manualConsole || !!caps.canConsole)
    }
  };
}

function isWindowsResource(resource) {
  const code = String(resource?.operatingSystemCode || '').toLowerCase();
  return /^(win|w2k|wxp|wvista)/.test(code) || /windows/i.test(String(resource?.operatingSystem || '')) || /windows/i.test(String(resource?.sourceTemplateName || ''));
}

// 1.4.163: Public Access also for resources the admin assigned (no self-service row):
// whoever has access to such a resource may publish it. Self-service keeps its role check.
function requirePublicAccessPermission(row, userId) {
  if (!row?.provisioned_id) return null;
  return requireSelfServicePermission(row, userId, 'publicAccess', 'Your role does not allow managing Public Access');
}

function requireSelfServicePermission(row, userId, permission, message = 'This action is not permitted for your role') {
  if (!row?.provisioned_id || !hasResourcePermission(row, userId, permission)) {
    throw new AppError(message, HTTP_STATUS.FORBIDDEN);
  }
  return resourceAccessForRow(row, userId);
}


const RESOURCE_CREATION_TASK_TYPES = new Set([
  'vzcreate',
  'qmcreate',
  'qmclone',
  'vzrestore',
  'qmrestore'
]);

/**
 * Convert SQLite's UTC `YYYY-MM-DD HH:mm:ss` timestamps to Unix seconds.
 * Portal resource rows are recreated when a VMID is assigned again, which
 * gives us a reliable lower boundary for the current machine lifecycle.
 */
function portalTimestampToUnix(value) {
  const raw = String(value || '').trim();
  if (!raw) return 0;
  const normalized = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)
    ? raw
    : `${raw.replace(' ', 'T')}Z`;
  const millis = Date.parse(normalized);
  return Number.isFinite(millis) ? Math.floor(millis / 1000) : 0;
}

/**
 * Keep only tasks belonging to the current VM/CT lifecycle. Proxmox reuses
 * task history by VMID, so a deleted machine and a later replacement with the
 * same ID would otherwise expose the old machine's tasks and logs.
 *
 * The newest create/clone/restore task near or after the portal resource's
 * creation time is the preferred boundary. The portal creation timestamp is
 * used as a safe fallback for manually assigned resources.
 */
function filterTasksForCurrentLifecycle(tasks, resourceRow, accessStartUnix = 0) {
  const list = Array.isArray(tasks) ? tasks : [];
  const portalCreatedAt = portalTimestampToUnix(resourceRow?.created_at);
  const createLookupFloor = Number(accessStartUnix || 0) > 0 && Number(accessStartUnix) < portalCreatedAt
    ? Math.max(Number(accessStartUnix) - 60, 0)
    : (portalCreatedAt > 0 ? portalCreatedAt - (10 * 60) : 0);

  const latestCreate = list.reduce((latest, task) => {
    const started = Number(task?.starttime || 0);
    if (!RESOURCE_CREATION_TASK_TYPES.has(String(task?.type || ''))) return latest;
    if (createLookupFloor > 0 && started < createLookupFloor) return latest;
    return started > latest ? started : latest;
  }, 0);

  const lifecycleStart = latestCreate || portalCreatedAt;
  const effectiveStart = Math.max(lifecycleStart || 0, Number(accessStartUnix || 0));
  if (!effectiveStart) return list;

  return list.filter(task => Number(task?.starttime || task?.endtime || 0) >= effectiveStart);
}

async function getCurrentLifecycleTasks(target, limit = 30, accessStartUnix = 0) {
  const requestedLimit = Math.min(Math.max(Number(limit) || 30, 1), 5000);
  const portalCreatedAt = portalTimestampToUnix(target.row?.created_at);
  const lowerBoundary = Number(accessStartUnix || 0) > 0
    ? Number(accessStartUnix)
    : Math.max(portalCreatedAt - (10 * 60), 0);
  const pageSize = 250;
  const tasks = [];
  let start = 0;

  while (tasks.length < requestedLimit) {
    const currentLimit = Math.min(pageSize, requestedLimit - tasks.length);
    const page = await getVmTasks(
      target.clusterUrl,
      target.apiToken,
      target.node,
      target.vmid,
      currentLimit,
      start
    );
    if (!page.length) break;
    tasks.push(...page);
    if (page.length < currentLimit) break;

    const oldest = page.reduce((value, task) => {
      const timestamp = Number(task?.starttime || task?.endtime || 0);
      return timestamp > 0 ? Math.min(value, timestamp) : value;
    }, Number.MAX_SAFE_INTEGER);
    if (lowerBoundary && oldest < lowerBoundary) break;
    start += page.length;
  }

  return filterTasksForCurrentLifecycle(tasks, target.row, accessStartUnix).slice(0, requestedLimit);
}

// 1.4.149: RDP and SSH sessions through the portal create no Proxmox task; they come from the
// audit log and show up as console sessions (user shown by name only).
const PORTAL_SESSION_TYPES = { 'console.rdp': 'portal-rdp', 'console.open.ssh': 'portal-ssh' };
async function getPortalConsoleSessions(target, resourceId, accessStartUnix = 0, limit = 500) {
  const lower = Number(accessStartUnix || 0) > 0 ? Number(accessStartUnix) : Math.max(portalTimestampToUnix(target.row?.created_at) - 600, 0);
  const rows = await all(
    `SELECT a.id, a.action, a.details, a.created_at, u.name AS user_name
       FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
      WHERE a.target IN (?, ?) AND a.action IN ('console.rdp', 'console.open.ssh')
      ORDER BY a.id DESC LIMIT ?`,
    [`resource:${resourceId}`, `resource:${target.row?.id}`, Math.min(Math.max(Number(limit) || 500, 1), 5000)]
  ).catch(() => []);
  return rows
    .map((row) => {
      const when = portalTimestampToUnix(row.created_at);
      return {
        upid: `portal-${row.id}`,
        type: PORTAL_SESSION_TYPES[row.action] || 'portal-console',
        status: 'OK',
        exitstatus: 'OK',
        user: row.user_name || 'Portal',
        starttime: when,
        endtime: when,
        portal: true,
        details: row.details || ''
      };
    })
    .filter((task) => task.starttime >= lower);
}

async function getTasksWithPortalSessions(target, resourceId, limit, accessStartUnix) {
  const [tasks, sessions] = await Promise.all([
    getCurrentLifecycleTasks(target, limit, accessStartUnix),
    getPortalConsoleSessions(target, resourceId, accessStartUnix, limit)
  ]);
  return [...tasks, ...sessions].sort((a, b) => Number(b.starttime || 0) - Number(a.starttime || 0)).slice(0, limit);
}

async function getCompleteTaskLog(target, upid, maxLines = 5000) {
  const lines = [];
  let start = 0;
  const pageSize = 500;
  while (lines.length < maxLines) {
    const currentLimit = Math.min(pageSize, maxLines - lines.length);
    const page = await getTaskLog(target.clusterUrl, target.apiToken, target.node, upid, start, currentLimit);
    if (!page.length) break;
    lines.push(...page);
    if (page.length < currentLimit) break;
    start += page.length;
  }
  return lines;
}

// Capability cache per cluster (60s) to avoid hammering /access/permissions
const capabilityCache = new Map();
// 1.4.1: datacenter firewall status cached for 60 s (only "enabled" results,
// so a freshly enabled firewall is picked up on the next request).
const firewallStatusCache = new Map();
async function getCachedFirewallEnabled(clusterId, clusterUrl, apiToken) {
  const cached = firewallStatusCache.get(clusterId);
  if (cached && Date.now() - cached < 60 * 1000) return true;
  const enabled = !!(await getClusterFirewallStatus(clusterUrl, apiToken)).enabled;
  if (enabled) firewallStatusCache.set(clusterId, Date.now());
  else firewallStatusCache.delete(clusterId);
  return enabled;
}

async function getClusterCapabilities(clusterId, clusterUrl, apiToken) {
  const cached = capabilityCache.get(clusterId);
  if (cached && Date.now() - cached.time < 60 * 1000) return cached.value;

  let value;
  try {
    value = await getCapabilities(clusterUrl, apiToken);
  } catch (err) {
    value = { readOnly: true, canPower: false, canConsole: false, canProvision: false, canConfigureOptions: false, canClone: false, canManageFirewall: false, canVerifyFirewall: false, privileges: [] };
  }
  capabilityCache.set(clusterId, { time: Date.now(), value });
  return value;
}


async function attachSharedManagementUrls(resources) {
  if (!Array.isArray(resources) || resources.length === 0) return resources;

  const ids = resources.map(resource => resource.id).filter(Boolean);
  if (ids.length === 0) return resources;

  const placeholders = ids.map(() => '?').join(',');
  const rows = await all(
    `SELECT resource_id, url
     FROM resource_credentials
     WHERE COALESCE(purpose, 'general') = 'management'
       AND resource_id IN (${placeholders})`,
    ids
  );

  const credentialUrls = rows.reduce((acc, row) => {
    acc[String(row.resource_id)] = row.url || '';
    return acc;
  }, {});

  // 1.4.69: setup page of apps (e.g. Nextcloud AIO interface) as its own button.
  const setupUrls = await require('../services/appStoreService').setupUrlsFor(ids).catch(() => ({}));
  return resources.map(resource => ({
    ...resource,
    adminUrl: credentialUrls[String(resource.id)] || resource.adminUrl || '',
    setupUrl: setupUrls[String(resource.id)]?.url || '',
    setupPending: !!setupUrls[String(resource.id)]?.pending
  }));
}

function mapPublicationRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    resourceId: row.resource_id,
    pangolinResourceId: row.pangolin_resource_id,
    pangolinTargetId: row.pangolin_target_id,
    protocol: row.protocol,
    subdomain: row.subdomain || '',
    publicPort: row.public_port || null,
    targetPort: row.target_port,
    targetMethod: row.target_method || '',
    publicUrl: row.public_url || '',
    status: row.status || 'active',
    lastError: row.last_error || '',
    healthCheck: row.protocol !== 'udp' && Number(row.hc_off || 0) !== 1,
    domainId: row.domain_id || '',
    baseDomain: row.base_domain || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

async function attachPublications(resources) {
  if (!Array.isArray(resources) || resources.length === 0) return resources;
  const ids = resources.map(resource => resource.id).filter(Boolean);
  if (ids.length === 0) return resources;
  const placeholders = ids.map(() => '?').join(',');
  const rows = await all(
    `SELECT *
     FROM resource_publications
     WHERE resource_id IN (${placeholders})
     ORDER BY CASE protocol WHEN 'http' THEN 0 WHEN 'tcp' THEN 1 ELSE 2 END,
              created_at ASC,
              id ASC`,
    ids
  );
  const byResource = rows.reduce((acc, row) => {
    const key = String(row.resource_id);
    if (!acc[key]) acc[key] = [];
    acc[key].push(mapPublicationRow(row));
    return acc;
  }, {});
  const manualByResource = await resourceAddresses.manualAddressesFor(ids).catch(() => ({}));
  return resources.map(resource => {
    const publications = byResource[String(resource.id)] || [];
    const primaryHttpPublication = publications.find(item => item.protocol === 'http' && item.publicUrl) || null;
    const pangolinPublicUrl = primaryHttpPublication?.publicUrl || '';
    const manualPublicUrl = resource.manualPublicUrl || '';
    const adminPublicUrl = resource.source === 'admin' ? (resource.publicUrl || resource.webUrl || '') : '';
    // 1.5.149: list of addresses (Pangolin + own), the starred one is the "Open" address
    const { addresses, openUrl } = resourceAddresses.buildAddressList(publications, manualByResource[String(resource.id)] || [], manualPublicUrl);
    return {
      ...resource,
      publications,
      publication: publications[0] || null,
      publicationCount: publications.length,
      pangolinPublicUrl,
      manualPublicUrl,
      adminPublicUrl,
      addresses,
      openUrl,
      publicUrl: adminPublicUrl || openUrl,
      webUrl: adminPublicUrl || openUrl
    };
  });
}

async function getOwnedPublishableResource(userId, resourceId, { requireClusterPublishing = false } = {}) {
  const rows = await getResourceRowsForUser(userId, resourceId);
  if (rows.length === 0) throw new AppError('Resource not accessible', HTTP_STATUS.FORBIDDEN);
  requirePublicAccessPermission(rows[0], userId);
  if (requireClusterPublishing && Number(rows[0].allow_publishing ?? 1) !== 1) {
    throw new AppError('Public publishing is disabled for this cluster', HTTP_STATUS.FORBIDDEN);
  }
  const enriched = await attachPublications(await enrichResources(rows));
  const resource = enriched[0];
  if (!resource.publishIp) {
    throw new AppError('No reachable IPv4 address was found for this service', HTTP_STATUS.BAD_REQUEST);
  }
  return resource;
}

function normalizePublishingProtocol(value) {
  const protocol = String(value || 'http').trim().toLowerCase();
  if (!['http', 'tcp', 'udp'].includes(protocol)) {
    throw new AppError('Unsupported publishing protocol', HTTP_STATUS.BAD_REQUEST);
  }
  return protocol;
}


function serializeProfileUser(user, groups) {
  if (!user) return null;
  const profile = {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    preferredLanguage: user.preferred_language || 'en',
    preferredTheme: user.preferred_theme || 'light',
    servicesView: user.services_view === 'table' ? 'table' : 'tiles',
    avatarUrl: buildAvatarUrl(user),
    avatarUpdatedAt: user.avatar_updated_at || null,
    created_at: user.created_at,
    updated_at: user.updated_at
  };
  if (groups !== undefined) profile.groups = groups;
  return profile;
}

/* ----------------------------------------------------------- PROFILE ---- */
router.get('/profile', async (req, res, next) => {
  try {
    const user = await get(
      'SELECT id, email, name, role, preferred_language, preferred_theme, services_view, avatar_mime, avatar_data, avatar_updated_at, created_at, updated_at FROM users WHERE id = ?',
      [req.user.id]
    );
    if (!user) throw new AppError('User not found', HTTP_STATUS.NOT_FOUND);

    const groups = await all(`
      SELECT cg.id, cg.name FROM customer_groups cg
      JOIN user_groups ug ON ug.group_id = cg.id
      WHERE ug.user_id = ?
    `, [req.user.id]);

    res.json({ user: serializeProfileUser(user, groups) });
  } catch (err) {
    next(err);
  }
});

router.put('/profile', async (req, res, next) => {
  try {
    const { name } = req.body;
    if (!name) throw new AppError('Name is required', HTTP_STATUS.BAD_REQUEST);

    await run(
      'UPDATE users SET name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [String(name).trim(), req.user.id]
    );

    const user = await get(
      'SELECT id, email, name, role, preferred_language, preferred_theme, services_view, avatar_mime, avatar_data, avatar_updated_at, created_at, updated_at FROM users WHERE id = ?',
      [req.user.id]
    );
    res.json({ user: serializeProfileUser(user) });
  } catch (err) {
    next(err);
  }
});


// Remembers how the user wants the Services page laid out.
router.put('/preferences/services-view', async (req, res, next) => {
  try {
    const view = req.body?.view === 'table' ? 'table' : 'tiles';
    await run('UPDATE users SET services_view = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [view, req.user.id]);
    res.json({ servicesView: view });
  } catch (err) {
    next(err);
  }
});

// 1.5.47: the desktop look (and its /desktop routes) was removed. Stored rows in user_desktop and
// user_desktop_wallpapers stay untouched so that a rollback to 1.5.46 keeps them.

// 1.5.49: motion of the interface per account: 'glitch' (glitch effects) or 'soft' (soft fades).
router.put('/preferences/motion', async (req, res, next) => {
  try {
    const style = String(req.body?.style || '');
    if (!['glitch', 'soft'].includes(style)) throw new AppError('Unsupported motion style', HTTP_STATUS.BAD_REQUEST);
    await run('UPDATE users SET motion_style = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [style, req.user.id]);
    res.json({ motionStyle: style });
  } catch (err) {
    next(err);
  }
});

// 1.5.69: optional features of the account (IP addresses, Racks), switched in the settings.
router.put('/preferences/features', async (req, res, next) => {
  try {
    // 1.5.86: IP addresses and Racks are not offered in the mode "Share with friends"
    if (await getPortalMode() !== 'personal') throw new AppError('IP addresses and Racks are only available in the mode "Only for me"', HTTP_STATUS.BAD_REQUEST);
    const sets = [];
    const values = [];
    for (const [key, column] of [['ipam', 'ipam_enabled'], ['racks', 'racks_enabled']]) {
      if (req.body?.[key] === undefined) continue;
      sets.push(`${column} = ?`);
      values.push(req.body[key] === true ? 1 : 0);
    }
    if (!sets.length) throw new AppError('Nothing to change', HTTP_STATUS.BAD_REQUEST);
    await run(`UPDATE users SET ${sets.join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [...values, req.user.id]);
    const row = await get('SELECT ipam_enabled, racks_enabled FROM users WHERE id = ?', [req.user.id]);
    await logAudit(req, 'profile.features', `user:${req.user.id}`, JSON.stringify(req.body || {}));
    res.json({
      features: {
        ipamAvailable: ipam.enabled(),
        racksAvailable: racks.enabled(),
        ipam: ipam.enabled() && Number(row?.ipam_enabled || 0) === 1,
        racks: racks.enabled() && Number(row?.racks_enabled || 0) === 1
      }
    });
  } catch (err) {
    next(err);
  }
});

// 1.5.156: setup tour after sign-in (UPC). GET reads the state of every step, PUT stores "Don't show again".
router.get('/onboarding', async (req, res, next) => {
  try {
    res.json(await require('../services/onboardingService').state(req.user.id, req.user.role));
  } catch (err) {
    next(err);
  }
});

router.put('/onboarding', async (req, res, next) => {
  try {
    const onboarding = require('../services/onboardingService');
    if (!onboarding.available()) throw new AppError('The setup tour is switched off on this server (ONBOARDING=0)', HTTP_STATUS.BAD_REQUEST);
    const hidden = req.body?.hidden === true;
    const result = await onboarding.setHidden(req.user.id, hidden);
    await logAudit(req, 'profile.onboarding', `user:${req.user.id}`, hidden ? 'hidden' : 'shown');
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// 1.5.157: keyboard shortcuts of the account. Body {shortcuts: {id: combo}}; null = default, '' = off.
// Only known ids (services/shortcuts.js); two shortcuts may not share one combination.
router.put('/preferences/shortcuts', async (req, res, next) => {
  try {
    const shortcuts = require('../services/shortcuts');
    const row = await get('SELECT shortcuts FROM users WHERE id = ?', [req.user.id]);
    const stored = shortcuts.merge(row?.shortcuts, req.body?.shortcuts);
    if (!stored) throw new AppError('This key combination cannot be used', HTTP_STATUS.BAD_REQUEST);
    await run('UPDATE users SET shortcuts = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [stored, req.user.id]);
    await logAudit(req, 'profile.shortcuts', `user:${req.user.id}`, Object.keys(req.body?.shortcuts || {}).join(', '));
    res.json({ features: { shortcuts: shortcuts.resolve(stored) } });
  } catch (err) {
    next(err);
  }
});

// 1.5.149: actions in the portal search (Ctrl K), per account; SEARCH_ACTIONS=0 switches them off for everybody.
router.put('/preferences/search-actions', async (req, res, next) => {
  try {
    const available = String(process.env.SEARCH_ACTIONS ?? '1').trim() !== '0';
    if (!available) throw new AppError('Actions in the search are switched off on this server (SEARCH_ACTIONS=0)', HTTP_STATUS.BAD_REQUEST);
    const enabled = req.body?.enabled === true;
    await run('UPDATE users SET search_actions = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [enabled ? 1 : 0, req.user.id]);
    await logAudit(req, 'profile.search-actions', `user:${req.user.id}`, enabled ? 'on' : 'off');
    res.json({ features: { searchActionsAvailable: true, searchActions: enabled } });
  } catch (err) {
    next(err);
  }
});

// 1.4.2: layout of the sectioned menu (admin area): list, collapsible (1.4.4) or tabs.
router.put('/preferences/nav-style', async (req, res, next) => {
  try {
    const style = String(req.body?.style || '');
    if (!['list', 'collapsible'].includes(style)) throw new AppError('Unsupported menu style', HTTP_STATUS.BAD_REQUEST);
    await run('UPDATE users SET nav_style = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [style, req.user.id]);
    res.json({ navStyle: style });
  } catch (err) {
    next(err);
  }
});

/* ----------------------------------------------------------- AVATAR ---- */
router.put('/avatar', async (req, res, next) => {
  try {
    const avatar = await saveAvatarForUser(req.user.id, req.body?.avatar);
    await logAudit(req, 'profile.avatar.update', `user:${req.user.id}`);
    res.json(avatar);
  } catch (err) {
    next(err);
  }
});

router.delete('/avatar', async (req, res, next) => {
  try {
    const avatar = await deleteAvatarForUser(req.user.id);
    await logAudit(req, 'profile.avatar.delete', `user:${req.user.id}`);
    res.json(avatar);
  } catch (err) {
    next(err);
  }
});



/* ------------------------------------------------------------ EMAIL ---- */
router.put('/email', async (req, res, next) => {
  try {
    // 1.5.18: the admin mode account keeps its fixed address.
    if (req.user.adminModeOf) throw new AppError('Not available in the admin mode. Change this in your own account.', HTTP_STATUS.FORBIDDEN);
    const email = String(req.body?.email || '').trim().toLowerCase();
    const validEmail = email.length <= 254 && looksLikeEmail(email);
    if (!validEmail) {
      throw new AppError('Invalid email address', HTTP_STATUS.BAD_REQUEST);
    }

    const currentUser = await get('SELECT id, email, role FROM users WHERE id = ?', [req.user.id]);
    if (!currentUser) {
      throw new AppError('User not found', HTTP_STATUS.NOT_FOUND);
    }

    const duplicate = await get(
      'SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id <> ?',
      [email, req.user.id]
    );
    if (duplicate) {
      throw new AppError('User with this email already exists', HTTP_STATUS.CONFLICT);
    }

    if (String(currentUser.email || '').toLowerCase() !== email) {
      await run(
        'UPDATE users SET email = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [email, req.user.id]
      );
      // 1.4.197: a new sign-in address ends the sessions on all other devices.
      await revokeUserSessions(req.user.id, { exceptSid: req.user.sid });
      await logAudit(req, 'profile.email.update', `user:${req.user.id}`, `${currentUser.email} -> ${email}`);
    }

    // 1.4.0: the session reads the e-mail from the database – no new token needed.
    res.json({ email });
  } catch (err) {
    next(err);
  }
});

/* --------------------------------------------------------- LANGUAGE ---- */
router.put('/language', async (req, res, next) => {
  try {
    const language = String(req.body?.language || '').trim().toLowerCase();
    if (!['en', 'de'].includes(language)) {
      throw new AppError('Unsupported language', HTTP_STATUS.BAD_REQUEST);
    }

    await run(
      'UPDATE users SET preferred_language = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [language, req.user.id]
    );

    res.json({ preferredLanguage: language });
  } catch (err) {
    next(err);
  }
});


/* ----------------------------------------------------------- THEME ---- */
// 1.5.127: theme of the account ("Only for me"). In "Share with friends" the administrator sets
// the default theme (PUT /admin/settings/portal-theme).
// 1.5.152: in "Share with friends" every account except the administrator may pick its own theme, which
// wins over the default. theme "default" goes back to the default of the administrator.
router.put('/theme', async (req, res, next) => {
  try {
    const themes = require('../services/themeService');
    const personal = (await getPortalMode()) === 'personal';
    const account = await get('SELECT id, role FROM users WHERE id = ?', [req.user.id]);
    if (!personal && !themes.mayChooseOwn(account || req.user)) throw new AppError('The theme is set by the administrator', HTTP_STATUS.FORBIDDEN);
    if (!personal && String(req.body?.theme || '').trim().toLowerCase() === 'default') {
      await run('UPDATE users SET theme_own = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [req.user.id]);
      const row = await get('SELECT preferred_theme, custom_theme, custom_themes, theme_own, role FROM users WHERE id = ?', [req.user.id]);
      return res.json({ preferredTheme: themes.themeOfUser(row).id, ownTheme: themes.themeOfUser(row), ownThemeChosen: false });
    }
    const id = themes.normalizeThemeId(req.body?.theme);
    const custom = req.body?.custom === undefined ? undefined : themes.normalizeCustomTheme(req.body.custom);
    if (id === 'custom' && !custom) {
      const row = await get('SELECT custom_theme FROM users WHERE id = ?', [req.user.id]);
      if (!themes.normalizeCustomTheme(row?.custom_theme)) throw new AppError('Custom theme missing', HTTP_STATUS.BAD_REQUEST);
    }
    if (custom !== undefined) {
      await run('UPDATE users SET preferred_theme = ?, custom_theme = ?, theme_own = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [id, custom ? JSON.stringify(custom) : null, req.user.id]);
    } else {
      await run('UPDATE users SET preferred_theme = ?, theme_own = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [id, req.user.id]);
    }
    const row = await get('SELECT preferred_theme, custom_theme, custom_themes, theme_own, role FROM users WHERE id = ?', [req.user.id]);
    const theme = themes.themeOfUser(row);
    // "Only for me": e-mails follow the owner's theme
    if (personal) await themes.setPortalTheme(theme);
    res.json({ preferredTheme: theme.id, ownTheme: theme, ownThemeChosen: personal ? true : themes.themeChosen(row) });
  } catch (err) {
    next(err);
  }
});

/* ------------------------------------------------------ OWN NETWORK ---- */
// 1.4.146: the user decides whether his own servers (containers and VMs) may reach each other.
// App Store apps are never part of it (see ownNetworkService).
router.get('/network', async (req, res, next) => {
  try {
    const row = await get('SELECT COALESCE(own_network_enabled, 1) AS servers, COALESCE(own_network_apps, 0) AS apps, COALESCE(own_network_mixed, 0) AS mixed FROM users WHERE id = ?', [req.user.id]);
    if (!row) throw new AppError('User not found', HTTP_STATUS.NOT_FOUND);
    res.json({ ownNetwork: Number(row.servers) === 1, apps: Number(row.apps) === 1, mixed: Number(row.mixed) === 1 });
  } catch (err) {
    next(err);
  }
});

// 1.4.150: three switches (servers among each other, apps among each other, servers <-> apps).
router.put('/network', async (req, res, next) => {
  try {
    const on = (value) => value === true || Number(value) === 1;
    const before = await get('SELECT COALESCE(own_network_enabled, 1) AS servers, COALESCE(own_network_apps, 0) AS apps, COALESCE(own_network_mixed, 0) AS mixed FROM users WHERE id = ?', [req.user.id]);
    if (!before) throw new AppError('User not found', HTTP_STATUS.NOT_FOUND);
    const wanted = {
      servers: req.body?.ownNetwork === undefined ? Number(before.servers) === 1 : on(req.body.ownNetwork),
      apps: req.body?.apps === undefined ? Number(before.apps) === 1 : on(req.body.apps),
      mixed: req.body?.mixed === undefined ? Number(before.mixed) === 1 : on(req.body.mixed)
    };
    await run('UPDATE users SET own_network_enabled = ?, own_network_apps = ?, own_network_mixed = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [wanted.servers ? 1 : 0, wanted.apps ? 1 : 0, wanted.mixed ? 1 : 0, req.user.id]);
    try { await logAudit(req, 'user.own_network.update', `user:${req.user.id}`, `servers=${wanted.servers ? 'on' : 'off'} apps=${wanted.apps ? 'on' : 'off'} servers-apps=${wanted.mixed ? 'on' : 'off'}`); } catch (_) { /* audit is best effort */ }
    require('../services/ownNetworkService').scheduleOwnNetworkSync(1000);
    res.json({ ownNetwork: wanted.servers, apps: wanted.apps, mixed: wanted.mixed });
  } catch (err) {
    next(err);
  }
});

/* ------------------------------------------- NOTIFICATION PREFERENCES ---- */
router.get('/notifications', async (req, res, next) => {
  try {
    const row = await get(
      'SELECT notify_resource_down, notify_resource_recovered, notify_maintenance, preferred_language FROM users WHERE id = ?',
      [req.user.id]
    );
    if (!row) throw new AppError('User not found', HTTP_STATUS.NOT_FOUND);
    res.json({
      preferences: {
        notifyResourceDown: !!row.notify_resource_down,
        notifyResourceRecovered: !!row.notify_resource_recovered,
        notifyMaintenance: !!row.notify_maintenance
      },
      preferredLanguage: row.preferred_language || 'en'
    });
  } catch (err) {
    next(err);
  }
});

router.put('/notifications', async (req, res, next) => {
  try {
    const { notifyResourceDown, notifyResourceRecovered, notifyMaintenance } = req.body;

    await run(
      `UPDATE users
       SET notify_resource_down = ?, notify_resource_recovered = ?, notify_maintenance = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [notifyResourceDown ? 1 : 0, notifyResourceRecovered ? 1 : 0, notifyMaintenance ? 1 : 0, req.user.id]
    );

    res.json({
      message: 'Notification preferences updated',
      preferences: {
        notifyResourceDown: !!notifyResourceDown,
        notifyResourceRecovered: !!notifyResourceRecovered,
        notifyMaintenance: !!notifyMaintenance
      }
    });
  } catch (err) {
    next(err);
  }
});


router.post('/notifications/send-test-mail', async (req, res, next) => {
  try {
    const user = await get(
      'SELECT email, name, preferred_language, preferred_theme FROM users WHERE id = ?',
      [req.user.id]
    );
    if (!user) throw new AppError('User not found', HTTP_STATUS.NOT_FOUND);

    const template = testMailTemplate({
      name: user.name || user.email,
      language: user.preferred_language || 'en',
      theme: user.preferred_theme || 'light'
    });
    const result = await sendEmail(user.email, template.subject, template.text, template.html);
    if (!result.success) {
      throw new AppError(result.message || 'Email service not configured', HTTP_STATUS.BAD_REQUEST);
    }

    await logAudit(req, 'user.test_mail_sent', user.email);
    res.json({ success: true, message: 'Test email sent', to: user.email });
  } catch (err) {
    next(err);
  }
});

/* --------------------------------------------------------- RESOURCES ---- */
router.get('/resources', async (req, res, next) => {
  try {
    await syncPersonalResources(req.user).catch(() => 0); // 1.5.51: "Only for me"
    const rows = await getResourceRowsForUser(req.user.id);
    let resources = await attachPublications(await attachSharedManagementUrls(await enrichResources(rows)));
    // 1.4.182: pick up changes made directly in Pangolin (at most once a minute per user, max 4 s)
    if (await syncAllPublicationsFromPangolin(req, resources)) {
      resources = await attachPublications(await attachSharedManagementUrls(await enrichResources(rows)));
    }

    // Attach capabilities per cluster so the UI knows which actions to show
    const clusterIds = [...new Set(rows.map(row => row.cluster_id))];
    const capsByCluster = {};
    for (const clusterId of clusterIds) {
      const row = rows.find(item => item.cluster_id === clusterId);
      capsByCluster[clusterId] = await getClusterCapabilities(clusterId, row.cluster_url, decrypt(row.api_token));
    }

    const publishingConfigs = Object.fromEntries(await Promise.all(clusterIds.map(async (clusterId) => [String(clusterId), await getPangolinConfig(clusterId)])));
    const portalMode = await getPortalMode();
    await markRootLogins(rows);
    const rowsById = new Map(rows.map((row) => [String(row.id), row]));
    res.json({
      resources: resources.map((resource) => decorateResourceForUser(
        resource,
        rowsById.get(String(resource.id)) || {},
        req.user.id,
        capsByCluster[resource.clusterId] || { readOnly: true },
        publishingConfigs[String(resource.clusterId)] || { enabled: false },
        portalMode
      ))
    });
  } catch (err) {
    next(err);
  }
});


// 1.5.149: data of the new tiles of the user dashboard (tasks, maintenance, public links, app updates)
router.get('/dashboard-tiles', async (req, res, next) => {
  try {
    const tiles = require('../services/dashboardTileService');
    const types = String(req.query.types || '').split(',').map((type) => type.trim()).filter(Boolean).slice(0, 20);
    const rows = await getResourceRowsForUser(req.user.id);
    const resourceIds = [...new Set(rows.map((row) => Number(row.id)).filter(Number.isInteger))];
    res.set('Cache-Control', 'no-store');
    res.json({ tiles: await tiles.tileData(types.map((type) => ({ type, clusterId: 0 })), { scope: 'user', userId: req.user.id, resourceIds }) });
  } catch (err) { next(err); }
});

router.get('/resource-metrics', async (req, res, next) => {
  try {
    const allowedTimeframes = new Set(['hour', 'day', 'week', 'month', 'year']);
    const timeframe = allowedTimeframes.has(String(req.query.timeframe || 'hour'))
      ? String(req.query.timeframe || 'hour')
      : 'hour';
    const rows = await getResourceRowsForUser(req.user.id);
    const clusterCache = new Map();

    for (const row of rows) {
      const key = String(row.cluster_id);
      if (clusterCache.has(key)) continue;
      const apiToken = decrypt(row.api_token);
      try {
        const liveResources = await getAllContainers(row.cluster_url, apiToken);
        clusterCache.set(key, { apiToken, liveResources });
      } catch (_) {
        clusterCache.set(key, { apiToken, liveResources: [] });
      }
    }

    const entries = await Promise.all(rows.map(async (row) => {
      const cluster = clusterCache.get(String(row.cluster_id));
      const live = cluster?.liveResources?.find((item) => String(item.vmid) === String(row.container_id));
      if (!cluster || !live) return [String(row.id), { points: [] }];

      try {
        const points = await getResourceRrdData(
          row.cluster_url,
          cluster.apiToken,
          live.node,
          live.type,
          live.vmid,
          timeframe
        );
        return [String(row.id), { points }];
      } catch (_) {
        const cpuRaw = Number(live.cpu || 0);
        const cpuPercent = Math.min(Math.max(cpuRaw <= 1 ? cpuRaw * 100 : cpuRaw, 0), 100);
        const memoryPercent = Number(live.maxmem || 0) > 0
          ? Math.min(Math.max((Number(live.mem || 0) / Number(live.maxmem)) * 100, 0), 100)
          : 0;
        const storagePercent = String(live.type || '').toLowerCase() === 'lxc' && Number(live.maxdisk || 0) > 0
          ? Math.min(Math.max((Number(live.disk || 0) / Number(live.maxdisk)) * 100, 0), 100)
          : null;
        const isLxc = String(live.type || '').toLowerCase() === 'lxc';
        return [String(row.id), {
          points: [{
            time: Math.floor(Date.now() / 1000),
            cpuPercent,
            memoryPercent,
            storagePercent,
            disk: isLxc ? Number(live.disk || 0) : null,
            maxdisk: isLxc ? Number(live.maxdisk || 0) : null
          }]
        }];
      }
    }));

    res.json({ timeframe, metrics: Object.fromEntries(entries) });
  } catch (err) {
    next(err);
  }
});

router.get('/resources/:id', async (req, res, next) => {
  try {
    const rows = await getResourceRowsForUser(req.user.id, req.params.id);
    if (rows.length === 0) throw new AppError('Resource not accessible', HTTP_STATUS.FORBIDDEN);

    const resources = await attachPublications(await attachSharedManagementUrls(await enrichResources(rows)));
    const caps = await getClusterCapabilities(rows[0].cluster_id, rows[0].cluster_url, decrypt(rows[0].api_token));
    const publishingConfig = await getPangolinConfig(rows[0].cluster_id);
    const resource = resources[0];
    await markRootLogins(rows);
    res.json({
      resource: decorateResourceForUser(resource, rows[0], req.user.id, caps, publishingConfig, await getPortalMode())
    });
  } catch (err) {
    next(err);
  }
});


router.get('/publishing/options', async (req, res, next) => {
  try {
    let clusterEnabled = true;
    let clusterId = null;

    if (req.query.resourceId) {
      const rows = await getResourceRowsForUser(req.user.id, req.query.resourceId);
      if (rows.length === 0) throw new AppError('Resource not accessible', HTTP_STATUS.FORBIDDEN);
      requirePublicAccessPermission(rows[0], req.user.id);
      clusterEnabled = Number(rows[0].allow_publishing ?? 1) === 1;
      clusterId = rows[0].cluster_id;
    }

    const config = await getPangolinConfig(clusterId);
    const visible = getPublicPangolinConfig(config);

    res.json({
      publishing: {
        enabled: visible.enabled && clusterEnabled,
        globalEnabled: visible.enabled,
        clusterEnabled,
        manualLinkEnabled: !visible.enabled || !clusterEnabled,
        clusterId,
        clusterConfigured: !!visible.clusterConfigured,
        baseDomain: visible.baseDomain,
        defaultTargetMethod: visible.defaultTargetMethod,
        // 1.4.163: domains this user may use (default first)
        domains: visible.enabled ? domainsForUser(config, req.user.id).map((item) => ({ id: item.id, name: item.name, isDefault: item.isDefault })) : [],
        protocols: {
          http: { enabled: visible.httpEnabled, allowedPorts: visible.allowedHttpPorts },
          tcp: { enabled: visible.tcpEnabled, allowedPorts: visible.allowedTcpPorts },
          udp: { enabled: visible.udpEnabled, allowedPorts: visible.allowedUdpPorts }
        }
      }
    });
  } catch (err) {
    next(err);
  }
});

function normalizePublicationInput(body, config) {
  const protocol = normalizePublishingProtocol(body?.protocol);
  const targetPort = Number(body?.targetPort);
  const publicPort = Number(body?.publicPort || targetPort);
  const subdomain = String(body?.subdomain || '').trim().toLowerCase();
  const targetMethod = protocol === 'http'
    ? String(body?.targetMethod || config.defaultTargetMethod || 'http').trim().toLowerCase()
    : '';

  if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
    throw new AppError('Target port must be between 1 and 65535', HTTP_STATUS.BAD_REQUEST);
  }
  if (protocol !== 'http' && (!Number.isInteger(publicPort) || publicPort < 1 || publicPort > 65535)) {
    throw new AppError('Public port must be between 1 and 65535', HTTP_STATUS.BAD_REQUEST);
  }

  // 1.4.61: Pangolin health check can be switched off per publication.
  const healthCheck = protocol !== 'udp' && body?.healthCheck !== false;
  const domainId = String(body?.domainId || '').trim(); // 1.4.163
  return { protocol, targetPort, publicPort, subdomain, targetMethod, healthCheck, domainId };
}

async function assertPublicationSlotAvailable(input, publicationId = null, clusterId = null) {
  const clusterFilter = clusterId ? 'AND r.cluster_id = ?' : '';
  if (input.protocol === 'http') {
    // 1.4.163: a subdomain is taken per domain (NULL = the default domain of older publications)
    const domainName = input.domain?.name || '';
    const isDefault = input.domain ? !!input.domain.isDefault : true;
    const params = [input.subdomain, publicationId, publicationId, domainName, isDefault ? 1 : 0];
    if (clusterId) params.push(clusterId);
    const collision = await get(
      `SELECT rp.id
       FROM resource_publications rp
       JOIN resources r ON r.id = rp.resource_id
       WHERE rp.protocol = 'http'
         AND rp.subdomain = ?
         AND (? IS NULL OR rp.id != ?)
         AND (COALESCE(rp.base_domain, '') = ? OR (COALESCE(rp.base_domain, '') = '' AND ? = 1))
         ${clusterFilter}`,
      params
    );
    if (collision) throw new AppError('This subdomain is already in use on this cluster', HTTP_STATUS.CONFLICT);
    return;
  }

  const params = [input.protocol, input.publicPort, publicationId, publicationId];
  if (clusterId) params.push(clusterId);
  const collision = await get(
    `SELECT rp.id
     FROM resource_publications rp
     JOIN resources r ON r.id = rp.resource_id
     WHERE rp.protocol = ?
       AND rp.public_port = ?
       AND (? IS NULL OR rp.id != ?)
       ${clusterFilter}`,
    params
  );
  if (collision) {
    throw new AppError(`This ${input.protocol.toUpperCase()} public port is already in use on this cluster`, HTTP_STATUS.CONFLICT);
  }
}

async function syncResourcePrimaryPublicationUrl(resourceId) {
  // 1.4.163: admin-assigned resources keep the address the administrator entered.
  const selfService = await get(
    `SELECT pm.id FROM resources r JOIN provisioned_machines pm ON pm.cluster_id = r.cluster_id AND CAST(pm.vmid AS TEXT) = CAST(r.container_id AS TEXT) WHERE r.id = ?`,
    [resourceId]
  );
  if (!selfService) return '';
  // 1.4.67: one rule for "Open" (primary website of an app, setup page while pending).
  return require('../services/appStoreService').syncPrimaryUrl(resourceId);
}

function publicationDisplayName(resource, input) {
  return buildPangolinResourceName({
    userName: resource.userName,
    userEmail: resource.userEmail,
    userId: resource.userId,
    containerName: resource.name,
    containerId: resource.containerId,
    protocol: input.protocol,
    targetPort: input.targetPort,
    publicPort: input.publicPort
  });
}

async function createResourcePublication(req, resource, config, input) {
  await require('../services/publicationHealthService').ensureSchema();
  if (input.protocol === 'http' || input.domainId) input.domain = resolveDomain(config, input.domainId, req.user.id);
  await assertPublicationSlotAvailable(input, null, resource.clusterId);
  const result = await createPublication(config, {
    name: publicationDisplayName(resource, input),
    ip: resource.primaryIp,
    ...input
  });

  try {
    await require('../services/publicationHealthService').ensureSchema();
    const insertResult = await run(
      `INSERT INTO resource_publications
        (resource_id, pangolin_resource_id, pangolin_target_id, protocol, subdomain, public_port, target_port, target_method, public_url, status, last_error, hc_off, domain_id, base_domain, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', '', ?, ?, ?, CURRENT_TIMESTAMP)`,
      [resource.id, result.pangolinResourceId, result.pangolinTargetId, result.protocol, result.subdomain || null, result.publicPort, result.targetPort, result.targetMethod || null, result.publicUrl, input.healthCheck === false ? 1 : 0, result.domainId || null, result.baseDomain || null]
    );
    await syncResourcePrimaryPublicationUrl(resource.id);
    const publication = { ...result, id: insertResult.lastID, resourceId: resource.id, status: 'active', lastError: '' };
    await logAudit(req, 'resource.publication.create', `resource:${resource.id}:publication:${insertResult.lastID}`, result.publicUrl);
    forgetPangolinTargets(config);
    return publication;
  } catch (databaseError) {
    await deletePublication(config, {
      pangolin_resource_id: result.pangolinResourceId,
      pangolin_target_id: result.pangolinTargetId
    }).catch(() => {});
    throw databaseError;
  }
}

async function updateResourcePublication(req, resource, config, existing, input) {
  if (existing.protocol !== input.protocol) {
    throw new AppError('The protocol of an existing publication cannot be changed', HTTP_STATUS.BAD_REQUEST);
  }
  await require('../services/publicationHealthService').ensureSchema();
  // 1.4.163: keep the publication's domain unless another (allowed) one is chosen
  const currentDomainId = existing.domain_id || config.domainId;
  input.domain = resolveDomain(config, input.domainId || currentDomainId, req.user.id, { keepId: currentDomainId, keepName: existing.base_domain || '' });
  await assertPublicationSlotAvailable(input, existing.id, resource.clusterId);
  const result = await updatePublication(config, existing, {
    name: publicationDisplayName(resource, input),
    ip: resource.primaryIp,
    ...input
  });

  await run(
    `UPDATE resource_publications
     SET pangolin_resource_id = ?,
         pangolin_target_id = ?,
         protocol = ?,
         subdomain = ?,
         public_port = ?,
         target_port = ?,
         target_method = ?,
         public_url = ?,
         status = 'active',
         last_error = '',
         hc_off = ?,
         hc_paused = 0,
         domain_id = ?,
         base_domain = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ? AND resource_id = ?`,
    [result.pangolinResourceId, result.pangolinTargetId, result.protocol, result.subdomain || null, result.publicPort, result.targetPort, result.targetMethod || null, result.publicUrl, input.healthCheck === false ? 1 : 0, result.domainId || null, result.baseDomain || null, existing.id, resource.id]
  );
  await syncResourcePrimaryPublicationUrl(resource.id);
  if (existing.public_url && result.publicUrl && existing.public_url !== result.publicUrl) {
    await resourceAddresses.followRenamedUrl(resource.id, existing.public_url, result.publicUrl).catch(() => {});
  }
  await logAudit(req, 'resource.publication.update', `resource:${resource.id}:publication:${existing.id}`, result.publicUrl);
  return { ...result, id: existing.id, resourceId: resource.id, status: 'active', lastError: '' };
}

async function deleteResourcePublication(req, resource, publication) {
  const config = await getPangolinConfig(resource.clusterId);
  await deletePublication(config, publication);
  forgetPangolinTargets(config);
  await run('DELETE FROM resource_publications WHERE id = ? AND resource_id = ?', [publication.id, resource.id]);
  await syncResourcePrimaryPublicationUrl(resource.id);
  await logAudit(req, 'resource.publication.remove', `resource:${resource.id}:publication:${publication.id}`, publication.public_url || '');
}

async function getOwnedResourceWithoutIpRequirement(userId, resourceId) {
  const rows = await getResourceRowsForUser(userId, resourceId);
  if (rows.length === 0) throw new AppError('Resource not accessible', HTTP_STATUS.FORBIDDEN);
  requirePublicAccessPermission(rows[0], userId);
  const enriched = await attachPublications(await enrichResources(rows));
  return enriched[0];
}

// 1.4.164: Pangolin resources that point to this machine but are not managed by the portal
// (e.g. created directly in Pangolin). Shown read-only and can be taken over.
/**
 * 1.4.181: endpoints managed here but changed directly in Pangolin (address, domain, ports,
 * method, health check) are updated in the portal; ones deleted in Pangolin are removed here.
 * Best effort: when Pangolin cannot be read, the stored values stay.
 */
async function syncPublicationsFromPangolin(req, resource) {
  const rows = await all('SELECT * FROM resource_publications WHERE resource_id = ? AND pangolin_resource_id IS NOT NULL', [resource.id]);
  if (!rows.length) return false;
  let config;
  let states;
  try {
    config = await getPangolinConfig(resource.clusterId);
    states = await pangolinStateForPublications(config, rows);
  } catch (_) {
    return false;
  }
  let changed = false;
  for (const row of rows) {
    const state = states.get(Number(row.pangolin_resource_id));
    if (!state) continue;
    if (state.gone) {
      await run('DELETE FROM resource_publications WHERE id = ?', [row.id]);
      try { await logAudit(req, 'resource.publication.removed_in_pangolin', `resource:${resource.id}:publication:${row.id}`, row.public_url || ''); } catch (_) { /* best effort */ }
      changed = true;
      continue;
    }
    if (state.protocol !== row.protocol) continue; // a different kind of resource now: leave it alone
    const next = {
      subdomain: row.subdomain,
      base_domain: row.base_domain,
      domain_id: row.domain_id,
      public_port: row.public_port,
      target_port: row.target_port,
      target_method: row.target_method,
      public_url: row.public_url,
      hc_off: row.hc_off,
      pangolin_target_id: row.pangolin_target_id
    };
    if (row.protocol === 'http') {
      if (state.publicUrl) {
        next.subdomain = state.subdomain || null;
        next.base_domain = state.baseDomain || row.base_domain;
        next.domain_id = state.domainId || row.domain_id;
        next.public_url = state.publicUrl;
      }
      if (state.targetMethod) next.target_method = state.targetMethod;
    } else if (state.publicPort) {
      next.public_port = state.publicPort;
      next.public_url = String(row.public_url || '').replace(/:\d+$/, `:${state.publicPort}`) || row.public_url;
    }
    if (state.targetPort) next.target_port = state.targetPort;
    if (state.pangolinTargetId && state.targetFound) next.pangolin_target_id = state.pangolinTargetId;
    if (state.healthCheck !== null && state.healthCheck !== undefined && row.protocol !== 'udp') next.hc_off = state.healthCheck ? 0 : 1;
    const diff = Object.keys(next).filter((key) => String(next[key] ?? '') !== String(row[key] ?? ''));
    if (!diff.length) continue;
    if (diff.includes('public_url') && row.public_url && next.public_url) {
      await require('../services/appStoreService').replaceDeploymentUrl(resource.id, row.public_url, next.public_url).catch(() => {});
      await resourceAddresses.followRenamedUrl(resource.id, row.public_url, next.public_url).catch(() => {});
    }
    await run(
      `UPDATE resource_publications SET ${diff.map((key) => `${key} = ?`).join(', ')}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [...diff.map((key) => next[key]), row.id]
    );
    try { await logAudit(req, 'resource.publication.synced_from_pangolin', `resource:${resource.id}:publication:${row.id}`, `${diff.join(',')} ${next.public_url || ''}`.trim()); } catch (_) { /* best effort */ }
    changed = true;
  }
  // 1.4.182: app addresses follow the Public Access entries (also fixes ones changed before)
  if (await require('../services/appStoreService').repairDeploymentUrls(resource.id).catch(() => false)) changed = true;
  if (changed) {
    await syncResourcePrimaryPublicationUrl(resource.id).catch(() => {});
    const [reloaded] = await attachPublications([{ id: resource.id }]);
    resource.publications = reloaded?.publications || [];
  }
  return changed;
}

const pangolinSyncAt = new Map();
async function syncAllPublicationsFromPangolin(req, resources) {
  const key = String(req.user.id);
  if (Date.now() - (pangolinSyncAt.get(key) || 0) < 60000) return false;
  pangolinSyncAt.set(key, Date.now());
  const withPublications = resources.filter((item) => (item.publications || []).some((pub) => pub.pangolinResourceId));
  if (!withPublications.length) return false;
  const work = (async () => {
    let changed = false;
    for (const resource of withPublications) {
      // eslint-disable-next-line no-await-in-loop
      if (await syncPublicationsFromPangolin(req, { id: resource.id, clusterId: resource.clusterId })) changed = true;
    }
    return changed;
  })().catch(() => false);
  return Promise.race([work, new Promise((resolve) => setTimeout(() => resolve(false), 4000))]);
}

async function externalPublicationsFor(resource, options = {}) {
  if (!resource.publishIp) return [];
  const config = await getPangolinConfig(resource.clusterId);
  if (!config.enabled) return [];
  const found = await findPublicationsForIps(config, [resource.publishIp], options);
  if (!found.length) return [];
  const known = await all(`SELECT pangolin_resource_id FROM resource_publications WHERE pangolin_resource_id IN (${found.map(() => '?').join(',')})`, found.map((item) => item.pangolinResourceId));
  const knownIds = new Set(known.map((row) => Number(row.pangolin_resource_id)));
  return found.filter((item) => !knownIds.has(Number(item.pangolinResourceId)));
}

router.get('/resources/:id/publications', async (req, res, next) => {
  try {
    const resource = await getOwnedResourceWithoutIpRequirement(req.user.id, req.params.id);
    let external = [];
    let externalError = '';
    await repairApexPublications(resource);
    await syncPublicationsFromPangolin(req, resource);
    try { external = await externalPublicationsFor(resource); }
    catch (err) { externalError = String(err.message || 'Pangolin could not be read').slice(0, 300); }
    res.json({ publications: resource.publications || [], external, externalError, primaryIp: resource.primaryIp || '', manualPublicUrl: resource.manualPublicUrl || '' });
  } catch (err) {
    next(err);
  }
});

// 1.4.170: endpoints taken over before this version that sit directly on a domain
// (https://example.com) were stored with the first label as subdomain and the TLD as domain.
async function repairApexPublications(resource) {
  const list = resource.publications || [];
  if (!list.some((item) => item.protocol === 'http' && item.subdomain)) return;
  let domains = [];
  try { domains = listDomains(await getPangolinConfig(resource.clusterId)); } catch (_) { domains = []; }
  for (const item of list) {
    if (item.protocol !== 'http' || !item.subdomain) continue;
    let host = '';
    try { host = new URL(item.publicUrl).hostname.toLowerCase(); } catch (_) { continue; }
    const known = domains.find((d) => d.name === host) && !domains.some((d) => d.name === item.baseDomain) ? domains.find((d) => d.name === host) : null;
    const broken = `${item.subdomain}.${item.baseDomain}` === host && !String(item.baseDomain || '').includes('.');
    if (!known && !broken) continue;
    const domainId = known?.id || item.domainId || null;
    await run('UPDATE resource_publications SET subdomain = NULL, base_domain = ?, domain_id = ? WHERE id = ?', [host, domainId, item.id]).catch(() => {});
    Object.assign(item, { subdomain: '', baseDomain: host, domainId: domainId || '' });
  }
}

// 1.4.164: take over a Pangolin resource that targets this machine, so it can be edited here.
router.post('/resources/:id/publications/adopt', async (req, res, next) => {
  try {
    const resource = await getOwnedPublishableResource(req.user.id, req.params.id, { requireClusterPublishing: true });
    await require('../services/publicationHealthService').ensureSchema();
    const wanted = Number(req.body?.pangolinResourceId);
    const external = await externalPublicationsFor(resource, { fresh: true });
    const item = external.find((entry) => Number(entry.pangolinResourceId) === wanted);
    if (!item) throw new AppError('This Pangolin resource does not point to this machine or is already managed', HTTP_STATUS.NOT_FOUND);
    if (!item.pangolinTargetId || !item.targetPort) throw new AppError('The Pangolin resource has no usable target', HTTP_STATUS.BAD_REQUEST);
    const result = await run(
      `INSERT INTO resource_publications
        (resource_id, pangolin_resource_id, pangolin_target_id, protocol, subdomain, public_port, target_port, target_method, public_url, status, last_error, hc_off, domain_id, base_domain, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', '', 0, ?, ?, CURRENT_TIMESTAMP)`,
      [resource.id, item.pangolinResourceId, item.pangolinTargetId, item.protocol, item.subdomain || null, item.publicPort, item.targetPort, item.targetMethod || null, item.publicUrl, item.domainId || null, item.baseDomain || null]
    );
    await syncResourcePrimaryPublicationUrl(resource.id);
    await logAudit(req, 'resource.publication.adopt', `resource:${resource.id}:publication:${result.lastID}`, item.publicUrl);
    res.status(HTTP_STATUS.CREATED).json({ message: 'Public access taken over', publicationId: result.lastID });
  } catch (err) {
    next(err);
  }
});

router.post('/resources/:id/publications', async (req, res, next) => {
  try {
    const resource = await getOwnedPublishableResource(req.user.id, req.params.id, { requireClusterPublishing: true });
    const config = await getPangolinConfig(resource.clusterId);
    const input = normalizePublicationInput(req.body, config);
    const publication = await createResourcePublication(req, resource, config, input);
    res.status(HTTP_STATUS.CREATED).json({ message: 'Public access added', publication });
  } catch (err) {
    next(err);
  }
});

router.put('/resources/:id/publications/:publicationId', async (req, res, next) => {
  try {
    const resource = await getOwnedPublishableResource(req.user.id, req.params.id, { requireClusterPublishing: true });
    const existing = await get(
      'SELECT * FROM resource_publications WHERE id = ? AND resource_id = ?',
      [req.params.publicationId, resource.id]
    );
    if (!existing) throw new AppError('Publication not found', HTTP_STATUS.NOT_FOUND);
    const config = await getPangolinConfig(resource.clusterId);
    const input = normalizePublicationInput(req.body, config);
    const publication = await updateResourcePublication(req, resource, config, existing, input);
    res.json({ message: 'Public access saved', publication });
  } catch (err) {
    try {
      await run(
        `UPDATE resource_publications
         SET status = 'error', last_error = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND resource_id = ?`,
        [String(err.message || 'Publishing failed').slice(0, 1000), req.params.publicationId, req.params.id]
      );
    } catch (_) {}
    next(err);
  }
});

router.delete('/resources/:id/publications/:publicationId', async (req, res, next) => {
  try {
    const resource = await getOwnedResourceWithoutIpRequirement(req.user.id, req.params.id);
    const publication = await get(
      'SELECT * FROM resource_publications WHERE id = ? AND resource_id = ?',
      [req.params.publicationId, resource.id]
    );
    if (!publication) throw new AppError('Publication not found', HTTP_STATUS.NOT_FOUND);
    await deleteResourcePublication(req, resource, publication);
    res.json({ message: 'Public access removed' });
  } catch (err) {
    next(err);
  }
});

// Backward-compatible singular endpoints for older cached frontends.
router.get('/resources/:id/publication', async (req, res, next) => {
  try {
    const resource = await getOwnedResourceWithoutIpRequirement(req.user.id, req.params.id);
    res.json({ publication: resource.publications?.[0] || null, publications: resource.publications || [], primaryIp: resource.primaryIp || '', manualPublicUrl: resource.manualPublicUrl || '' });
  } catch (err) {
    next(err);
  }
});

router.put('/resources/:id/publication', async (req, res, next) => {
  try {
    const resource = await getOwnedPublishableResource(req.user.id, req.params.id, { requireClusterPublishing: true });
    const config = await getPangolinConfig(resource.clusterId);
    const input = normalizePublicationInput(req.body, config);
    const existing = await get(
      'SELECT * FROM resource_publications WHERE resource_id = ? ORDER BY created_at ASC, id ASC LIMIT 1',
      [resource.id]
    );
    const publication = existing && existing.protocol === input.protocol
      ? await updateResourcePublication(req, resource, config, existing, input)
      : await createResourcePublication(req, resource, config, input);
    res.json({ message: 'Public access saved', publication });
  } catch (err) {
    next(err);
  }
});

router.delete('/resources/:id/publication', async (req, res, next) => {
  try {
    const resource = await getOwnedResourceWithoutIpRequirement(req.user.id, req.params.id);
    const publications = await all('SELECT * FROM resource_publications WHERE resource_id = ?', [resource.id]);
    for (const publication of publications) {
      await deleteResourcePublication(req, resource, publication);
    }
    res.json({ message: 'Public access removed' });
  } catch (err) {
    next(err);
  }
});

function normalizeManualPublicUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) throw new AppError('Public page URL is required', HTTP_STATUS.BAD_REQUEST);

  let parsed;
  try {
    parsed = new URL(raw);
  } catch (_) {
    throw new AppError('Public page URL must be a valid http:// or https:// URL', HTTP_STATUS.BAD_REQUEST);
  }

  if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname) {
    throw new AppError('Public page URL must be a valid http:// or https:// URL', HTTP_STATUS.BAD_REQUEST);
  }
  if (parsed.username || parsed.password) {
    throw new AppError('Public page URL must not contain login credentials', HTTP_STATUS.BAD_REQUEST);
  }
  return parsed.toString();
}


function normalizeManagementPageUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) throw new AppError('Management page URL is required', HTTP_STATUS.BAD_REQUEST);

  let parsed;
  try {
    parsed = new URL(raw);
  } catch (_) {
    throw new AppError('Management page URL must be a valid http:// or https:// URL', HTTP_STATUS.BAD_REQUEST);
  }

  if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname) {
    throw new AppError('Management page URL must be a valid http:// or https:// URL', HTTP_STATUS.BAD_REQUEST);
  }
  if (parsed.username || parsed.password) {
    throw new AppError('Management page URL must not contain login credentials', HTTP_STATUS.BAD_REQUEST);
  }
  return parsed.toString();
}

async function getOwnedManualPublicPageResource(userId, resourceId) {
  const rows = await getResourceRowsForUser(userId, resourceId);
  if (rows.length === 0) throw new AppError('Resource not accessible', HTTP_STATUS.FORBIDDEN);
  requireSelfServicePermission(rows[0], userId, 'serviceLinks', 'Your role does not allow changing service links');
  // Self-created services may always define a preferred website link. When
  // Pangolin is available this acts as the service's display/open URL while
  // publications remain managed separately under Public Access.
  return rows[0];
}

router.put('/resources/:id/public-page', async (req, res, next) => {
  try {
    const resource = await getOwnedManualPublicPageResource(req.user.id, req.params.id);
    const publicUrl = normalizeManualPublicUrl(req.body?.url);
    // 1.5.149: an address set this way also lands in the address list
    if (publicUrl) {
      const pubs = await all('SELECT public_url FROM resource_publications WHERE resource_id = ?', [resource.id]);
      if (!pubs.some((pub) => resourceAddresses.normalizeUrl(pub.public_url) === resourceAddresses.normalizeUrl(publicUrl))) {
        await resourceAddresses.addAddress(resource.id, publicUrl, '', req.user.id);
      }
    }
    await run(
      'UPDATE resources SET manual_public_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [publicUrl, resource.id]
    );
    await logAudit(req, 'resource.public-page.save', `resource:${resource.id}`, publicUrl);
    res.json({ message: 'Public page saved', publicUrl });
  } catch (err) {
    next(err);
  }
});

router.delete('/resources/:id/public-page', async (req, res, next) => {
  try {
    const resource = await getOwnedManualPublicPageResource(req.user.id, req.params.id);
    await run(
      "UPDATE resources SET manual_public_url = '', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
      [resource.id]
    );
    await logAudit(req, 'resource.public-page.remove', `resource:${resource.id}`);
    res.json({ message: 'Public page removed' });
  } catch (err) {
    next(err);
  }
});


// 1.5.149: list of addresses per server ("Addresses"): Pangolin publications come in by themselves,
// own addresses are added and removed here, the star chooses the address of the "Open" button.
async function addressStateFor(userId, resourceId) {
  const rows = await getResourceRowsForUser(userId, resourceId);
  if (!rows.length) throw new AppError('Resource not accessible', HTTP_STATUS.FORBIDDEN);
  const [resource] = await attachPublications(await enrichResources(rows));
  return { addresses: resource?.addresses || [], openUrl: resource?.openUrl || '' };
}

router.get('/resources/:id/addresses', async (req, res, next) => {
  try {
    res.json(await addressStateFor(req.user.id, req.params.id));
  } catch (err) {
    next(err);
  }
});

router.post('/resources/:id/addresses', async (req, res, next) => {
  try {
    const resource = await getOwnedManualPublicPageResource(req.user.id, req.params.id);
    let url = normalizeManualPublicUrl(req.body?.url);
    if (!url) throw new AppError('Address must be a valid http:// or https:// URL', HTTP_STATUS.BAD_REQUEST);
    // shown as typed: no slash after the host alone
    const parsedUrl = new URL(url);
    if (parsedUrl.pathname === '/' && !parsedUrl.search && !parsedUrl.hash) url = url.replace(/\/$/, '');
    const label = String(req.body?.label || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 80);
    await resourceAddresses.addAddress(resource.id, url, label, req.user.id);
    if (req.body?.star === true) {
      await run('UPDATE resources SET manual_public_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [url, resource.id]);
    }
    await logAudit(req, 'resource.address.add', `resource:${resource.id}`, url);
    res.json({ message: 'Address added', ...(await addressStateFor(req.user.id, resource.id)) });
  } catch (err) {
    next(err);
  }
});

router.delete('/resources/:id/addresses/:addressId', async (req, res, next) => {
  try {
    const resource = await getOwnedManualPublicPageResource(req.user.id, req.params.id);
    const removed = await resourceAddresses.removeAddress(resource.id, Number(req.params.addressId));
    if (!removed) throw new AppError('Address not found', HTTP_STATUS.NOT_FOUND);
    await logAudit(req, 'resource.address.remove', `resource:${resource.id}`, removed.url);
    res.json({ message: 'Address removed', ...(await addressStateFor(req.user.id, resource.id)) });
  } catch (err) {
    next(err);
  }
});

router.put('/resources/:id/open-address', async (req, res, next) => {
  try {
    const resource = await getOwnedManualPublicPageResource(req.user.id, req.params.id);
    const state = await addressStateFor(req.user.id, resource.id);
    const wanted = resourceAddresses.normalizeUrl(req.body?.url);
    const match = state.addresses.find((item) => resourceAddresses.normalizeUrl(item.url) === wanted);
    if (!match) throw new AppError('Address not found', HTTP_STATUS.NOT_FOUND);
    await run('UPDATE resources SET manual_public_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [match.url, resource.id]);
    await logAudit(req, 'resource.address.open', `resource:${resource.id}`, match.url);
    res.json({ message: 'Open address saved', ...(await addressStateFor(req.user.id, resource.id)) });
  } catch (err) {
    next(err);
  }
});

async function assertSelfServiceShareManager(userId, resourceId) {
  const rows = await getResourceRowsForUser(userId, resourceId);
  if (!rows.length) throw new AppError('Resource not accessible', HTTP_STATUS.FORBIDDEN);
  const row = rows[0];
  if (!row.provisioned_id) {
    throw new AppError('Only Self-service services can be shared', HTTP_STATUS.FORBIDDEN);
  }
  requireSelfServicePermission(row, userId, 'share', 'Your role does not allow sharing this service');
  return row;
}

async function sendResourceShareMail({ recipient, owner, resource, role }) {
  const definition = roleDefinition(role);
  if (!definition) return { success: false, message: 'Unknown role' };
  const language = recipient.preferred_language || 'en';
  const germanRoleLabels = {
    viewer: 'Nur anzeigen',
    operator: 'Operator',
    console: 'Console Operator',
    manager: 'Ressourcen-Manager',
    full: 'Vollzugriff'
  };
  const mail = serviceShareTemplate({
    name: recipient.name,
    ownerName: owner.name,
    resourceName: resource.name || `Service ${resource.container_id}`,
    roleLabel: language === 'de' ? (germanRoleLabels[definition.key] || definition.label) : definition.label,
    language,
    theme: recipient.preferred_theme || 'light'
  });
  return sendEmail(recipient.email, mail.subject, mail.text, mail.html);
}

async function sendResourceOwnershipTransferMail({ recipient, previousOwner, newOwner, resource, recipientKind }) {
  const mail = serviceOwnershipTransferTemplate({
    name: recipient.name,
    previousOwnerName: previousOwner.name,
    newOwnerName: newOwner.name,
    resourceName: resource.name || `Service ${resource.container_id}`,
    recipientKind,
    language: recipient.preferred_language || 'en',
    theme: recipient.preferred_theme || 'light'
  });
  return sendEmail(recipient.email, mail.subject, mail.text, mail.html);
}

async function assertSelfServiceOwner(userId, resourceId) {
  const rows = await getResourceRowsForUser(userId, resourceId);
  if (!rows.length) throw new AppError('Resource not accessible', HTTP_STATUS.FORBIDDEN);
  const row = rows[0];
  const isOwner = !!row.provisioned_id
    && String(row.user_id || '') === String(userId || '')
    && String(row.provisioned_user_id || '') === String(userId || '');
  if (!isOwner) {
    throw new AppError('Only the current Self-service owner can transfer this service', HTTP_STATUS.FORBIDDEN);
  }
  return row;
}

function runOwnershipTransferTransaction({ resourceId, provisionedId, previousOwnerId, newOwnerId }) {
  const numeric = [resourceId, provisionedId, previousOwnerId, newOwnerId].map(Number);
  if (numeric.some((value) => !Number.isSafeInteger(value) || value <= 0)) {
    throw new AppError('Invalid ownership transfer data', HTTP_STATUS.BAD_REQUEST);
  }
  const [rid, pid, oldId, nextId] = numeric;
  const database = getDatabase();
  const sql = `
    BEGIN IMMEDIATE;
    UPDATE resources
      SET user_id = ${nextId}, group_id = NULL, updated_at = CURRENT_TIMESTAMP
      WHERE id = ${rid} AND user_id = ${oldId}
        AND EXISTS (
          SELECT 1 FROM provisioned_machines
          WHERE id = ${pid} AND user_id = ${oldId}
        );
    UPDATE provisioned_machines
      SET user_id = ${nextId}
      WHERE id = ${pid} AND user_id = ${oldId}
        AND EXISTS (
          SELECT 1 FROM resources
          WHERE id = ${rid} AND user_id = ${nextId}
        );
    DELETE FROM resource_shares
      WHERE resource_id = ${rid} AND user_id IN (${oldId}, ${nextId})
        AND EXISTS (
          SELECT 1 FROM resources r
          JOIN provisioned_machines pm ON pm.id = ${pid}
          WHERE r.id = ${rid} AND r.user_id = ${nextId} AND pm.user_id = ${nextId}
        );
    UPDATE resource_shares
      SET owner_user_id = ${nextId}, updated_at = CURRENT_TIMESTAMP
      WHERE resource_id = ${rid}
        AND EXISTS (
          SELECT 1 FROM resources r
          JOIN provisioned_machines pm ON pm.id = ${pid}
          WHERE r.id = ${rid} AND r.user_id = ${nextId} AND pm.user_id = ${nextId}
        );
    DELETE FROM backup_schedules
      WHERE resource_id = ${rid} AND user_id = ${nextId}
        AND EXISTS (
          SELECT 1 FROM backup_schedules
          WHERE resource_id = ${rid} AND user_id = ${oldId}
        )
        AND EXISTS (
          SELECT 1 FROM resources r
          JOIN provisioned_machines pm ON pm.id = ${pid}
          WHERE r.id = ${rid} AND r.user_id = ${nextId} AND pm.user_id = ${nextId}
        );
    UPDATE backup_schedules
      SET user_id = ${nextId}, updated_at = CURRENT_TIMESTAMP
      WHERE resource_id = ${rid} AND user_id = ${oldId}
        AND EXISTS (
          SELECT 1 FROM resources r
          JOIN provisioned_machines pm ON pm.id = ${pid}
          WHERE r.id = ${rid} AND r.user_id = ${nextId} AND pm.user_id = ${nextId}
        );
    COMMIT;
  `;
  return new Promise((resolve, reject) => {
    database.exec(sql, (error) => {
      if (!error) {
        // 1.5.141: editions move their own data along
        require('../editions').hook('resourceTransferred', { resourceId: rid, provisionedId: pid, previousOwnerId: oldId, newOwnerId: nextId }).finally(resolve);
        return;
      }
      database.exec('ROLLBACK;', () => reject(error));
    });
  });
}

router.get('/resources/:id/shares', async (req, res, next) => {
  try {
    const resource = await assertSelfServiceShareManager(req.user.id, req.params.id);
    const shares = await all(`
      SELECT rs.id, rs.user_id, rs.role, rs.created_at, rs.updated_at,
             u.name
      FROM resource_shares rs
      JOIN users u ON u.id = rs.user_id
      WHERE rs.resource_id = ? AND u.role = 'user'
      ORDER BY LOWER(u.name), rs.id
    `, [resource.id]);
    // 1.4.134: sharing shows other users by name only; email addresses are not sent.
    const candidates = (await all(`
      SELECT u.id, u.name
      FROM users u
      WHERE u.role = 'user'
        AND u.id != ?
        AND NOT EXISTS (
          SELECT 1 FROM resource_shares rs
          WHERE rs.resource_id = ? AND rs.user_id = u.id
        )
      ORDER BY LOWER(u.name), u.id
    `, [resource.provisioned_user_id || resource.user_id, resource.id])).map((row) => ({ id: row.id, name: row.name || `User ${row.id}` }));
    const isOwner = String(resource.user_id || '') === String(req.user.id || '')
      && String(resource.provisioned_user_id || '') === String(req.user.id || '');
    // 1.4.131: transfer candidates are shown by name only; other users' email addresses are not sent.
    const transferCandidates = isOwner ? (await all(`
      SELECT u.id, u.name
      FROM users u
      WHERE u.role = 'user' AND u.id != ?
      ORDER BY LOWER(u.name), u.id
    `, [req.user.id])).map((row) => ({ id: row.id, name: row.name || `User ${row.id}` })) : [];

    res.json({
      shares: shares.map((share) => ({
        id: share.id,
        userId: share.user_id,
        name: share.name || `User ${share.user_id}`,
        role: share.role,
        createdAt: share.created_at,
        updatedAt: share.updated_at
      })),
      candidates,
      transferCandidates,
      canTransfer: isOwner,
      roles: listShareRoles()
    });
  } catch (err) {
    next(err);
  }
});

router.post('/resources/:id/shares', async (req, res, next) => {
  try {
    if (await getPortalMode() === 'personal') throw new AppError('Sharing is not available in the mode "Only for me"', HTTP_STATUS.BAD_REQUEST); // 1.5.90
    const resource = await assertSelfServiceShareManager(req.user.id, req.params.id);
    const targetUserId = Number(req.body?.userId);
    const role = String(req.body?.role || '').trim().toLowerCase();
    const definition = roleDefinition(role);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      throw new AppError('Please select a user', HTTP_STATUS.BAD_REQUEST);
    }
    if (!definition) throw new AppError('Invalid service role', HTTP_STATUS.BAD_REQUEST);
    if (String(targetUserId) === String(resource.provisioned_user_id || resource.user_id)) {
      throw new AppError('The current owner already has full access', HTTP_STATUS.BAD_REQUEST);
    }

    const recipient = await get(
      `SELECT id, name, email, role, preferred_language, preferred_theme
       FROM users WHERE id = ?`,
      [targetUserId]
    );
    if (!recipient || recipient.role !== 'user') {
      throw new AppError('Only regular users can be invited to a service', HTTP_STATUS.FORBIDDEN);
    }
    const existing = await get('SELECT id FROM resource_shares WHERE resource_id = ? AND user_id = ?', [resource.id, targetUserId]);
    if (existing) throw new AppError('This user already has access to the service', HTTP_STATUS.CONFLICT);

    const result = await run(
      `INSERT INTO resource_shares (resource_id, owner_user_id, user_id, role)
       VALUES (?, ?, ?, ?)`,
      [resource.id, resource.provisioned_user_id || resource.user_id, targetUserId, role]
    );
    await syncResourceAccessGrants(resource.id);
    const owner = await get('SELECT id, name, email FROM users WHERE id = ?', [req.user.id]);
    const mailResult = await sendResourceShareMail({ recipient, owner: owner || req.user, resource, role }).catch((error) => ({ success: false, message: error.message }));
    await logAudit(req, 'resource.share.create', `resource:${resource.id}`, `${recipient.email} · ${role}`);

    res.status(HTTP_STATUS.CREATED).json({
      message: 'Service access shared',
      share: { id: result.lastID, userId: recipient.id, name: recipient.name, role },
      emailSent: !!mailResult?.success,
      emailMessage: mailResult?.message || ''
    });
  } catch (err) {
    next(err);
  }
});

router.put('/resources/:id/shares/:shareId', async (req, res, next) => {
  try {
    const resource = await assertSelfServiceShareManager(req.user.id, req.params.id);
    const role = String(req.body?.role || '').trim().toLowerCase();
    const definition = roleDefinition(role);
    if (!definition) throw new AppError('Invalid service role', HTTP_STATUS.BAD_REQUEST);

    const share = await get(`
      SELECT rs.id, rs.user_id, u.name, u.email, u.preferred_language, u.preferred_theme
      FROM resource_shares rs
      JOIN users u ON u.id = rs.user_id
      WHERE rs.id = ? AND rs.resource_id = ? AND u.role = 'user'
    `, [req.params.shareId, resource.id]);
    if (!share) throw new AppError('Service share not found', HTTP_STATUS.NOT_FOUND);

    await run('UPDATE resource_shares SET role = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [role, share.id]);
    const owner = await get('SELECT id, name, email FROM users WHERE id = ?', [req.user.id]);
    const mailResult = await sendResourceShareMail({ recipient: share, owner: owner || req.user, resource, role }).catch((error) => ({ success: false, message: error.message }));
    await logAudit(req, 'resource.share.update', `resource:${resource.id}`, `${share.email} · ${role}`);
    res.json({ message: 'Service role updated', role, emailSent: !!mailResult?.success, emailMessage: mailResult?.message || '' });
  } catch (err) {
    next(err);
  }
});

router.post('/resources/:id/transfer', async (req, res, next) => {
  try {
    const resource = await assertSelfServiceOwner(req.user.id, req.params.id);
    const targetUserId = Number(req.body?.userId);
    if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
      throw new AppError('Please select a user', HTTP_STATUS.BAD_REQUEST);
    }
    if (String(targetUserId) === String(req.user.id)) {
      throw new AppError('You cannot transfer a service to yourself', HTTP_STATUS.BAD_REQUEST);
    }

    const [previousOwner, newOwner] = await Promise.all([
      get(`SELECT id, name, email, role, preferred_language, preferred_theme FROM users WHERE id = ?`, [req.user.id]),
      get(`SELECT id, name, email, role, preferred_language, preferred_theme FROM users WHERE id = ?`, [targetUserId])
    ]);
    if (!previousOwner || previousOwner.role !== 'user') {
      throw new AppError('Only the current Self-service owner can transfer this service', HTTP_STATUS.FORBIDDEN);
    }
    if (!newOwner || newOwner.role !== 'user') {
      throw new AppError('Only regular users can receive a transferred service', HTTP_STATUS.FORBIDDEN);
    }

    await runOwnershipTransferTransaction({
      resourceId: resource.id,
      provisionedId: resource.provisioned_id,
      previousOwnerId: previousOwner.id,
      newOwnerId: newOwner.id
    });
    require('../services/ownNetworkService').scheduleOwnNetworkSync();

    const verification = await get(`
      SELECT r.user_id, pm.user_id AS provisioned_user_id
      FROM resources r
      JOIN provisioned_machines pm
        ON pm.cluster_id = r.cluster_id AND CAST(pm.vmid AS TEXT) = CAST(r.container_id AS TEXT)
      WHERE r.id = ? AND pm.id = ?
    `, [resource.id, resource.provisioned_id]);
    if (!verification
        || String(verification.user_id || '') !== String(newOwner.id)
        || String(verification.provisioned_user_id || '') !== String(newOwner.id)) {
      throw new AppError('Service ownership transfer could not be verified', HTTP_STATUS.INTERNAL_SERVER_ERROR);
    }

    await syncResourceAccessGrants(resource.id);

    const [previousOwnerMail, newOwnerMail] = await Promise.all([
      sendResourceOwnershipTransferMail({ recipient: previousOwner, previousOwner, newOwner, resource, recipientKind: 'previous' })
        .catch((error) => ({ success: false, message: error.message })),
      sendResourceOwnershipTransferMail({ recipient: newOwner, previousOwner, newOwner, resource, recipientKind: 'new' })
        .catch((error) => ({ success: false, message: error.message }))
    ]);

    await logAudit(
      req,
      'resource.ownership.transfer',
      `resource:${resource.id}`,
      `${previousOwner.email} -> ${newOwner.email}`
    );

    res.json({
      message: 'Service ownership transferred',
      newOwner: { id: newOwner.id, name: newOwner.name },
      emailSent: {
        previousOwner: !!previousOwnerMail?.success,
        newOwner: !!newOwnerMail?.success
      }
    });
  } catch (err) {
    next(err);
  }
});

router.delete('/resources/:id/shares/:shareId', async (req, res, next) => {
  try {
    const resource = await assertSelfServiceShareManager(req.user.id, req.params.id);
    const share = await get(`
      SELECT rs.id, rs.user_id, u.email
      FROM resource_shares rs
      JOIN users u ON u.id = rs.user_id
      WHERE rs.id = ? AND rs.resource_id = ?
    `, [req.params.shareId, resource.id]);
    if (!share) throw new AppError('Service share not found', HTTP_STATUS.NOT_FOUND);
    await run('DELETE FROM resource_shares WHERE id = ?', [share.id]);
    await syncResourceAccessGrants(resource.id);
    await logAudit(req, 'resource.share.delete', `resource:${resource.id}`, share.email || `user:${share.user_id}`);
    res.json({ message: 'Service access removed' });
  } catch (err) {
    next(err);
  }
});


router.delete('/resources/:id', async (req, res, next) => {
  try {
    const row = await get(`
      SELECT
        r.*,
        pc.name as cluster_name,
        pc.url as cluster_url,
        pc.api_token,
        pm.id as provisioned_id,
        pm.vmid as provisioned_vmid,
        pm.ip as provisioned_ip,
        pm.user_id as provisioned_user_id
      FROM resources r
      JOIN proxmox_clusters pc ON r.cluster_id = pc.id
      JOIN provisioned_machines pm ON pm.cluster_id = r.cluster_id AND CAST(pm.vmid AS TEXT) = CAST(r.container_id AS TEXT)
      WHERE r.id = ? AND r.user_id = ? AND pm.user_id = ? AND r.stale_vmid_at IS NULL
    `, [req.params.id, req.user.id, req.user.id]);

    if (!row) {
      throw new AppError('Only self-created machines can be deleted by the user', HTTP_STATUS.FORBIDDEN);
    }

    // Never delete a container while its App Store installation, update or
    // settings change is still running.
    const busyApp = await get(`SELECT id FROM app_store_deployments WHERE resource_id = ?
      AND (status IN ('queued','provisioning','installing','publishing','cancelling') OR update_status IN ('checking','updating'))`, [row.id]);
    if (busyApp) {
      throw new AppError('The app on this service is still being installed or updated; delete it after that finished', HTTP_STATUS.CONFLICT);
    }

    const apiToken = decrypt(row.api_token);
    const caps = await getClusterCapabilities(row.cluster_id, row.cluster_url, apiToken);
    if (!caps.canProvision) {
      throw new AppError('Machine deletion is not permitted for this cluster token', HTTP_STATUS.FORBIDDEN);
    }

    const publications = await all('SELECT * FROM resource_publications WHERE resource_id = ?', [row.id]);
    if (publications.length > 0) {
      const publishingConfig = await getPangolinConfig(row.cluster_id);
      for (const publication of publications) {
        await deletePublication(publishingConfig, publication);
      }
      await run('DELETE FROM resource_publications WHERE resource_id = ?', [row.id]);
    }

    const liveResources = await getAllContainers(row.cluster_url, apiToken);
    const live = liveResources.find(item => String(item.vmid) === String(row.container_id));
    let upid = '';
    let node = live?.node || '';

    if (live) {
      const result = await destroyProxmoxResource(row.cluster_url, apiToken, live.node, live.type, live.vmid);
      upid = result.upid || '';
      node = result.node || live.node;
    }

    await run('DELETE FROM resource_credentials WHERE resource_id = ?', [req.params.id]);
    await run('DELETE FROM resources WHERE id = ?', [req.params.id]);
    await run('DELETE FROM provisioned_machines WHERE id = ?', [row.provisioned_id]);
    require('../services/ownNetworkService').scheduleOwnNetworkSync();
    // The App Store entry of this service goes with it (events cascade or are orphan-safe).
    const appDeployments = await all('SELECT id FROM app_store_deployments WHERE resource_id = ?', [row.id]);
    for (const deployment of appDeployments) {
      await run('DELETE FROM app_store_deployment_events WHERE deployment_id = ?', [deployment.id]).catch(() => {});
      await run('DELETE FROM app_store_deployments WHERE id = ?', [deployment.id]);
    }

    await logAudit(req, 'machine.delete', `resource:${req.params.id}`, `${row.name || row.hostname || row.container_id} (VMID ${row.container_id})`);

    res.json({ message: 'Machine deleted', upid, node });
  } catch (err) {
    next(err);
  }
});

/* ------------------------------------------------- 1.5.151 UPDATES ---- */
// "Share with friends": updates of the own VMs and containers (menu item Updates in the user view).
// Listed: every server the user can see; check, install and restart need the console right of the
// server (owner, Full access, Resource manager, Console operator, servers assigned by the administrator),
// restart also the power right. PATCH_USER=0 or PATCH_MANAGEMENT=0 switch it off.
const userPatches = () => require('../services/patchService');
async function userPatchEntries(userId) {
  const rows = await getResourceRowsForUser(userId);
  return rows.filter((row) => row.container_id !== null && row.container_id !== undefined && row.container_id !== '').map((row) => {
    const permissions = resourceAccessForRow(row, userId).permissions || {};
    return { resourceId: row.id, clusterId: row.cluster_id, vmid: Number(row.container_id), name: row.name || row.hostname || '',
      canManage: permissions.console === true, canRestart: permissions.console === true && permissions.power === true };
  }).filter((entry) => Number.isFinite(entry.vmid) && entry.vmid > 0);
}
function requireUserPatches() {
  if (!userPatches().userPatchEnabled()) throw new AppError('Updates of the own servers are switched off.', HTTP_STATUS.NOT_FOUND);
}
router.get('/patches', async (req, res, next) => {
  try {
    if (!userPatches().userPatchEnabled()) return res.json({ disabled: true, targets: [] });
    res.json(await userPatches().userOverview(req.user.id, await userPatchEntries(req.user.id)));
  } catch (err) { next(err); }
});
router.post('/patches/check', async (req, res, next) => {
  try {
    requireUserPatches();
    const entries = (await userPatchEntries(req.user.id)).filter((entry) => entry.canManage);
    res.json(await userPatches().userCheckAll(req.user.id, entries));
  } catch (err) { next(err); }
});
// 1.5.152: "Install all" per list (linux, windows, lxc), only the own servers the user may update
router.post('/patches/install-all/:group', async (req, res, next) => {
  try {
    requireUserPatches();
    const group = String(req.params.group || '');
    const entries = (await userPatchEntries(req.user.id)).filter((entry) => entry.canManage);
    const result = await userPatches().userInstallAll(req.user.id, group, entries);
    await logAudit(req, 'patches.user_install_all', `patches:${group}`, (result.names || []).join(', ').slice(0, 300));
    res.json(result);
  } catch (err) {
    if (err.status && !(err instanceof AppError)) return res.status(err.status).json({ message: err.message });
    next(err);
  }
});
router.post('/patches/:resourceId/:action', async (req, res, next) => {
  try {
    requireUserPatches();
    const action = String(req.params.action || '');
    if (!['check', 'install', 'reboot'].includes(action)) throw new AppError('Unknown action.', HTTP_STATUS.BAD_REQUEST);
    const entry = (await userPatchEntries(req.user.id)).find((item) => String(item.resourceId) === String(req.params.resourceId));
    if (!entry) throw new AppError('Resource not accessible', HTTP_STATUS.FORBIDDEN);
    if (!entry.canManage) throw new AppError('Your role does not allow updating this server', HTTP_STATUS.FORBIDDEN);
    if (action === 'reboot' && !entry.canRestart) throw new AppError('Your role does not allow power actions', HTTP_STATUS.FORBIDDEN);
    const result = await userPatches().userAct(entry, action);
    if (action !== 'check') await logAudit(req, `patches.user_${action}`, `resource:${entry.resourceId}`, `${entry.name} (VMID ${entry.vmid})`);
    res.json(result || { ok: true });
  } catch (err) {
    if (err.status && !(err instanceof AppError)) return res.status(err.status).json({ message: err.message });
    next(err);
  }
});

/* ------------------------------------------------------------- POWER ---- */
router.post('/resources/:id/power', async (req, res, next) => {
  try {
    const { action } = req.body;
    if (!POWER_ACTIONS.includes(action)) {
      throw new AppError('Invalid power action', HTTP_STATUS.BAD_REQUEST);
    }

    const target = await getAccessibleResource(req.user.id, req.params.id);
    if (target.row.provisioned_id) {
      requireSelfServicePermission(target.row, req.user.id, 'power', 'Your role does not allow power actions');
    }
    const caps = await getClusterCapabilities(target.row.cluster_id, target.clusterUrl, target.apiToken);
    if (!caps.canPower) {
      throw new AppError('Power management is not permitted for this cluster token', HTTP_STATUS.FORBIDDEN);
    }

    const result = await powerAction(target.clusterUrl, target.apiToken, target.node, target.type, target.vmid, action);
    await logAudit(req, `power.${action}`, `resource:${req.params.id}`, `${target.name} (VMID ${target.vmid})`);
    // 1.3.140: an app counts as "starting" again until its readiness check passes.
    require('../services/appStoreService').markResourceReadiness(target.row.id, action);
    // 1.4.49: Pangolin health checks follow the power state.
    require('../services/publicationHealthService').syncSoon(target.row.id);

    res.json({ message: 'Power action started', upid: result.upid, node: target.node });
  } catch (err) {
    next(err);
  }
});



/* ------------------------------------------------------- DISPLAY ---- */
// 1.4.17: switch a self-service VM to VirtIO-GPU (hardware cursor = smooth
// mouse in the graphical console). Takes effect after a Proxmox reboot.
async function displayTarget(req) {
  const target = await getAccessibleResource(req.user.id, req.params.id);
  if (String(target.type) !== 'qemu' || !target.row.provisioned_id) throw new AppError('Only available for self-service VMs', HTTP_STATUS.BAD_REQUEST);
  requireSelfServicePermission(target.row, req.user.id, 'power', 'Your role does not allow changing the VM');
  return target;
}

router.get('/resources/:id/display', async (req, res, next) => {
  try {
    const target = await displayTarget(req);
    const { getVmDisplay } = require('../services/proxmoxService');
    const display = await getVmDisplay(target.clusterUrl, target.apiToken, target.node, target.vmid);
    res.json({ ...display, running: target.status === 'running' });
  } catch (err) { next(err); }
});

router.put('/resources/:id/display', async (req, res, next) => {
  try {
    const vga = req.body?.vga === 'std' ? 'std' : 'virtio';
    const target = await displayTarget(req);
    const { setVmDisplay, getVmDisplay } = require('../services/proxmoxService');
    await setVmDisplay(target.clusterUrl, target.apiToken, target.node, target.vmid, vga);
    await logAudit(req, 'machine.display', `resource:${req.params.id}`, `${target.name} → ${vga}`);
    const display = await getVmDisplay(target.clusterUrl, target.apiToken, target.node, target.vmid);
    res.json({ ...display, running: target.status === 'running' });
  } catch (err) { next(err); }
});

// 1.4.30: apply a pending display change with a hard restart (stop + start)
// when the guest ignored the normal reboot.
router.post('/resources/:id/display/hard-restart', async (req, res, next) => {
  try {
    const target = await displayTarget(req);
    const caps = await getClusterCapabilities(target.row.cluster_id, target.clusterUrl, target.apiToken);
    if (!caps.canPower) throw new AppError('Power management is not permitted for this cluster token', HTTP_STATUS.FORBIDDEN);
    const { hardRestartVm, getVmDisplay } = require('../services/proxmoxService');
    await hardRestartVm(target.clusterUrl, target.apiToken, target.node, target.vmid);
    await logAudit(req, 'power.hard-restart', `resource:${req.params.id}`, `${target.name} (display change)`);
    const display = await getVmDisplay(target.clusterUrl, target.apiToken, target.node, target.vmid);
    res.json({ ...display, running: true });
  } catch (err) { next(err); }
});

/* ------------------------------------------------- REMOTE DESKTOP ---- */
// 1.4.34: RDP through guacd for self-service VMs. The console uses RDP when
// port 3389 of the VM answers, otherwise the graphical (VNC) console.
async function rdpTarget(req) {
  const target = await getAccessibleResource(req.user.id, req.params.id);
  if (String(target.type) !== 'qemu') {
    throw new AppError('Remote desktop is only available for virtual machines', HTTP_STATUS.BAD_REQUEST);
  }
  if (target.row.provisioned_id) {
    requireSelfServicePermission(target.row, req.user.id, 'console', 'Your role does not allow console access');
  }
  // 1.4.52: self-service VMs use their portal IP, admin-assigned VMs the
  // service IP the administrator entered. 1.4.37: strip a prefix length.
  const host = target.row.provisioned_id
    ? String(target.row.provisioned_ip || '').split('/')[0].trim()
    : normalizeManualIpv4(target.row.manual_ip || '');
  if (!host) throw new AppError('Remote desktop needs an IP address for this VM', HTTP_STATUS.BAD_REQUEST);
  target.rdpHost = host;
  return target;
}

// 1.4.38: remote desktop gateway of the resource's cluster (guacd at the
// cluster's site). 1.4.52: if the portal reaches the VM itself (local guacd
// and port 3389 answer), the direct way is used and the gateway is skipped.
const rdpRouteCache = new Map();
async function rdpGatewayFor(target) {
  const rdp = require('../services/rdpService');
  const cluster = await get('SELECT rdp_gateway_host, rdp_gateway_port, rdp_gateway_tls, rdp_gateway_fingerprint FROM proxmox_clusters WHERE id = ?', [target.row.cluster_id]);
  const remote = rdp.gatewayFromCluster(cluster);
  if (!remote.remote) return remote;
  const local = rdp.gatewayFromCluster(null);
  const key = `${target.row.cluster_id}|${target.rdpHost}`;
  const hit = rdpRouteCache.get(key);
  if (hit && Date.now() - hit.at < 60000) return hit.direct ? local : remote;
  const [guacd, port] = await Promise.all([rdp.probeGateway(local, 1000), rdp.probeTcp(target.rdpHost, 3389, 1200)]);
  const direct = guacd === 'ok' && port;
  rdpRouteCache.set(key, { at: Date.now(), direct });
  return direct ? local : remote;
}
const rdpAgentCache = new Map();
function rdpAgentCheck(target) {
  return async () => {
    const key = `${target.row.cluster_id}:${target.vmid}`;
    const cached = rdpAgentCache.get(key);
    if (cached && Date.now() - cached.at < 15000) return cached.value;
    const { vmAgentOsInfo, vmAgentExec } = require('../services/proxmoxService');
    let value = null;
    try {
      const os = await vmAgentOsInfo(target.clusterUrl, target.apiToken, target.node, target.vmid);
      const windows = os.id === 'mswindows' || /windows/i.test(os.name || '');
      const command = windows
        ? ['powershell.exe', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from("if(Get-NetTCPConnection -LocalPort 3389 -State Listen -ErrorAction SilentlyContinue){'RDP_ON'}else{'RDP_OFF'}", 'utf16le').toString('base64')]
        : ['/bin/sh', '-c', "(ss -ltn 2>/dev/null || netstat -ltn 2>/dev/null) | grep -q ':3389 ' && echo RDP_ON || echo RDP_OFF"];
      const result = await vmAgentExec(target.clusterUrl, target.apiToken, target.node, target.vmid, command, { timeoutMs: 20000 });
      value = /RDP_ON/.test(result.out) ? true : /RDP_OFF/.test(result.out) ? false : null;
    } catch (_) { value = null; }
    rdpAgentCache.set(key, { at: Date.now(), value });
    return value;
  };
}

router.get('/resources/:id/rdp-status', async (req, res, next) => {
  try {
    const target = await rdpTarget(req);
    if (target.status !== 'running') return res.json({ available: false, reason: 'stopped' });
    const gateway = await rdpGatewayFor(target);
    res.json(await require('../services/rdpService').rdpAvailability(target.rdpHost, { gateway, agentCheck: rdpAgentCheck(target) }));
  } catch (err) { next(err); }
});

// 1.4.43: disk usage inside a VM via the QEMU Guest Agent (cached 60 s).
// 1.4.44: Proxmox keeps no disk history for VMs, so the portal keeps the
// samples of the last hour itself (in memory, one per minute while viewed).
const guestDiskCache = new Map();
const guestDiskHistory = new Map();
function guestDiskSamples(key) {
  const cutoff = Math.floor(Date.now() / 1000) - 3600;
  const list = (guestDiskHistory.get(key) || []).filter((point) => point.time >= cutoff);
  guestDiskHistory.set(key, list);
  return list;
}
router.get('/resources/:id/guest-disk', async (req, res, next) => {
  try {
    const target = await getAccessibleResource(req.user.id, req.params.id);
    if (String(target.type) !== 'qemu' || target.status !== 'running') return res.json({ disk: null, history: [] });
    const key = `${target.row.cluster_id}:${target.vmid}`;
    const hit = guestDiskCache.get(key);
    if (hit && Date.now() - hit.at < 60000) return res.json({ disk: hit.value, history: guestDiskSamples(key) });
    let value = null;
    try { value = await require('../services/proxmoxService').vmAgentDiskUsage(target.clusterUrl, target.apiToken, target.node, target.vmid); } catch (_) { value = null; }
    guestDiskCache.set(key, { at: Date.now(), value });
    const history = guestDiskSamples(key);
    if (value) history.push({ time: Math.floor(Date.now() / 1000), disk: value.used, maxdisk: value.total });
    res.json({ disk: value, history });
  } catch (err) { next(err); }
});

// 1.4.198: the browser forgets the server-side login of a session the user ended.
router.post('/resources/:id/rdp/forget', async (req, res, next) => {
  try {
    const target = await rdpTarget(req);
    const rdpService = require('../services/rdpService');
    if (rdpService.takeResume(req.body?.resume, sessionOwner(req), target.row.id)) rdpService.forgetResume(req.body.resume);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// 1.5.120: own icon of a server (built-in icon or uploaded SVG). Allowed for the owner in "Only for me",
// for administrators and for self-service machines whose role may manage the machine.
router.put('/resources/:id/icon', async (req, res, next) => {
  try {
    const rows = await getResourceRowsForUser(req.user.id, req.params.id);
    if (rows.length === 0) throw new AppError('Resource not accessible', HTTP_STATUS.FORBIDDEN);
    const row = rows[0];
    const allowed = Number(row.personal_owner) === 1 || req.user.role === 'admin'
      || (row.provisioned_id && hasResourcePermission(row, req.user.id, 'power'));
    if (!allowed) throw new AppError('Your role does not allow changing the icon', HTTP_STATUS.FORBIDDEN);
    const { normalizeResourceIcon } = require('../utils/resourceIcon');
    const icon = normalizeResourceIcon(req.body?.icon);
    await run('UPDATE resources SET custom_icon = ? WHERE id = ?', [icon, row.id]);
    await logAudit(req, 'resource.icon', `resource:${row.id}`, `${row.name} → ${icon ? (icon.startsWith('builtin:') ? icon : 'svg') : 'default'}`);
    res.json({ customIcon: icon || '' });
  } catch (err) { next(err); }
});

// 1.4.198: console settings per user and machine, kept in the account.
router.get('/resources/:id/console-prefs', async (req, res, next) => {
  try {
    // access check only (no Proxmox call needed for settings)
    const rows = await getResourceRowsForUser(req.user.id, req.params.id);
    if (rows.length === 0) throw new AppError('Resource not accessible', HTTP_STATUS.FORBIDDEN);
    res.json({ prefs: await require('../services/consolePrefsService').readPrefs(req.user.id, rows[0].id) });
  } catch (err) { next(err); }
});

router.put('/resources/:id/console-prefs', async (req, res, next) => {
  try {
    // access check only (no Proxmox call needed for settings)
    const rows = await getResourceRowsForUser(req.user.id, req.params.id);
    if (rows.length === 0) throw new AppError('Resource not accessible', HTTP_STATUS.FORBIDDEN);
    res.json({ prefs: await require('../services/consolePrefsService').writePrefs(req.user.id, rows[0].id, req.body?.prefs) });
  } catch (err) { next(err); }
});

// 1.4.41: saved RDP login (a credential flagged is_rdp, also visible and
// editable under Access & SSH → Credentials). The password never goes back
// to the browser; the portal uses it server-side when the login asks for it.
function rdpCredentialAllowed(target, userId) {
  // 1.4.54: on admin-assigned VMs the saved login is a personal credential.
  if (!target.row.provisioned_id) return true;
  try { requireSelfServicePermission(target.row, userId, 'credentials', 'no'); return true; } catch (_) { return false; }
}
// 1.4.52: admin-assigned VMs: credentials are read-only for users, so a saved
// RDP login (set by the administrator) can be used but not changed.
function rdpCredentialUsable(target, userId) {
  return !target.row.provisioned_id || rdpCredentialAllowed(target, userId);
}
async function getRdpCredential(resourceId, userId = null) {
  // userId set = admin-assigned VM: own login first, then the administrator's.
  const scope = userId ? credentialScope(true, userId) : { sql: '', params: [] };
  const row = await get(
    `SELECT id, username, secret_encrypted, created_by, created_by_role FROM resource_credentials
     WHERE resource_id = ? AND COALESCE(is_rdp, 0) = 1 AND TRIM(COALESCE(username, '')) != ''${scope.sql}
     ORDER BY ${userId ? "CASE WHEN created_by_role = 'user' THEN 0 ELSE 1 END," : ''} id DESC LIMIT 1`,
    [resourceId, ...scope.params]
  );
  if (!row) return null;
  const full = String(row.username || '').trim();
  const slash = full.indexOf('\\');
  return {
    id: row.id,
    fromAdmin: row.created_by_role === 'admin',
    username: slash > 0 ? full.slice(slash + 1) : full,
    domain: slash > 0 ? full.slice(0, slash) : '',
    password: row.secret_encrypted ? (decrypt(row.secret_encrypted) || '') : ''
  };
}

router.get('/resources/:id/rdp-login', async (req, res, next) => {
  try {
    const target = await rdpTarget(req);
    const allowed = rdpCredentialAllowed(target, req.user.id);
    const saved = rdpCredentialUsable(target, req.user.id) ? await getRdpCredential(target.row.id, target.row.provisioned_id ? null : req.user.id) : null;
    res.json({
      canSave: allowed,
      saved: saved ? { username: saved.username, domain: saved.domain, hasPassword: !!saved.password } : null
    });
  } catch (err) { next(err); }
});

router.post('/resources/:id/rdp', async (req, res, next) => {
  try {
    const target = await rdpTarget(req);
    const allowed = rdpCredentialAllowed(target, req.user.id);
    let username = String(req.body?.username || '').trim().slice(0, 120);
    let password = String(req.body?.password || '').slice(0, 256);
    let domain = String(req.body?.domain || '').trim().slice(0, 120);
    const saved = rdpCredentialUsable(target, req.user.id) ? await getRdpCredential(target.row.id, target.row.provisioned_id ? null : req.user.id) : null;
    const rdpService = require('../services/rdpService');
    const owner = sessionOwner(req);
    // 1.4.198: reconnect after a short drop with the login kept on the server (never in the browser)
    const resumed = req.body?.resume ? rdpService.takeResume(req.body.resume, owner, target.row.id) : null;
    if (req.body?.resume && !resumed) {
      throw new AppError('The remote desktop session has expired. Please log in again.', HTTP_STATUS.CONFLICT);
    }
    if (resumed) {
      ({ username, password, domain } = resumed);
    } else if (req.body?.useSaved === true) {
      if (!saved) throw new AppError('No saved remote desktop login', HTTP_STATUS.BAD_REQUEST);
      ({ username, password, domain } = saved);
    } else if (!password && saved && saved.username.toLowerCase() === username.toLowerCase()) {
      // Same user, password left empty: use the stored one.
      password = saved.password;
    }
    if (!username) throw new AppError('Username is required', HTTP_STATUS.BAD_REQUEST);

    let savedNow = false;
    if (req.body?.save === true && allowed && req.body?.useSaved !== true && !resumed) {
      const storedName = domain ? `${domain}\\${username}` : username;
      if (saved && !saved.fromAdmin) {
        // (for admin-assigned VMs `saved` is the user's own entry here)
        const secret = password ? encrypt(password) : null;
        await run(
          `UPDATE resource_credentials SET username = ?, secret_encrypted = COALESCE(?, secret_encrypted), updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
          [storedName, secret, saved.id]
        );
      } else {
        if (target.row.provisioned_id) await run('UPDATE resource_credentials SET is_rdp = 0 WHERE resource_id = ?', [target.row.id]);
        else await run("UPDATE resource_credentials SET is_rdp = 0 WHERE resource_id = ? AND created_by = ? AND created_by_role = 'user'", [target.row.id, req.user.id]);
        await run(
          `INSERT INTO resource_credentials (resource_id, label, username, secret_encrypted, url, notes, created_by, created_by_role, purpose, is_ssh_console, is_rdp)
           VALUES (?, ?, ?, ?, '', '', ?, 'user', 'general', 0, 1)`,
          [target.row.id, 'Remote Desktop', storedName, encrypt(password || ''), req.user.id]
        );
      }
      savedNow = true;
      await logAudit(req, 'credential.update', `resource:${req.params.id}`, 'Remote Desktop');
    }

    const quality = ['high', 'balanced', 'low'].includes(req.body?.quality) ? req.body.quality : 'balanced';
    const token = rdpService.createRdpSession({
      // 1.4.197: bound to the sign-in that asked for it; the end of the session is logged
      owner, auditTarget: `resource:${req.params.id}`, auditLabel: target.name,
      host: target.rdpHost,
      gateway: await rdpGatewayFor(target),
      username, password, domain,
      quality,
      layout: req.body?.layout === 'us' ? 'us' : 'de',
      timezone: String(req.body?.timezone || '').replace(/[^A-Za-z0-9_+\-/]/g, '').slice(0, 64) || 'Europe/Berlin'
    });
    // An automatic reconnect is the same session for the audit log: no second "opened" entry.
    if (!resumed) await logAudit(req, 'console.rdp', `resource:${req.params.id}`, `${target.name} as ${username}`);
    const resume = resumed ? String(req.body.resume) : rdpService.rememberResume({ owner, resourceId: target.row.id, username, password, domain });
    res.json({ wsPath: '/api/rdp/ws', token, saved: savedNow, resume, quality });
  } catch (err) { next(err); }
});

/* ------------------------------------------------------ TASKS ---- */
// 1.4.58: scheduled tasks (updates, reboot, own script) for the user's machines.
const taskService = require('../services/taskService');
taskService.configure({ getAccessibleResource });
const taskError = (err) => (err.statusCode && !(err instanceof AppError) ? new AppError(err.message, err.statusCode) : err);

router.get('/tasks', async (req, res, next) => {
  try { res.json({ tasks: await taskService.listTasks(req.user.id), backupTasks: taskService.backupTasksEnabled() }); } catch (err) { next(taskError(err)); }
});
router.post('/tasks', async (req, res, next) => {
  try {
    const task = await taskService.createTask(req.user.id, req.body || {});
    await logAudit(req, 'task.create', `resource:${task.resourceId}`, `${task.name} (${task.action})`);
    res.status(HTTP_STATUS.CREATED).json({ task });
  } catch (err) { next(taskError(err)); }
});
router.put('/tasks/:id', async (req, res, next) => {
  try {
    const task = await taskService.updateTask(req.user.id, req.params.id, req.body || {});
    await logAudit(req, 'task.update', `resource:${task.resourceId}`, task.name);
    res.json({ task });
  } catch (err) { next(taskError(err)); }
});
router.delete('/tasks/:id', async (req, res, next) => {
  try {
    await taskService.deleteTask(req.user.id, req.params.id);
    await logAudit(req, 'task.delete', `task:${req.params.id}`);
    res.json({ success: true });
  } catch (err) { next(taskError(err)); }
});
router.post('/tasks/:id/run', async (req, res, next) => {
  try {
    const runId = await taskService.runNow(req.user.id, req.params.id);
    await logAudit(req, 'task.run', `task:${req.params.id}`);
    res.json({ runId });
  } catch (err) { next(taskError(err)); }
});
router.get('/tasks/:id/runs', async (req, res, next) => {
  try { res.json({ runs: await taskService.listRuns(req.user.id, req.params.id) }); } catch (err) { next(taskError(err)); }
});
router.get('/task-runs/:runId', async (req, res, next) => {
  try {
    const runId = Number(req.params.runId);
    if (!Number.isInteger(runId)) throw new AppError('Invalid run', HTTP_STATUS.BAD_REQUEST);
    res.json({ run: await taskService.getRun(req.user.id, runId) });
  } catch (err) { next(taskError(err)); }
});
router.get('/resources/:id/task-target', async (req, res, next) => {
  try { res.json(await taskService.describeTarget(req.user.id, Number(req.params.id))); } catch (err) { next(taskError(err)); }
});

/* -------------------------------------------------- VM FILE UPLOAD ---- */
// 1.4.33: files uploaded here land in the Downloads folder of the VM user.
// Parameter names avoid ":id" for the upload (UUID, see registerIdParams).
const vmFiles = require('../services/vmFileService');
const vmUploadChunkParser = require('express').raw({ type: () => true, limit: vmFiles.MAX_CHUNK_BYTES });
function vmApiBase(req) {
  const header = String(req.get('x-portal-api-base') || '').trim();
  if (/^https?:\/\/[^\s"'<>]+$/i.test(header) && header.length < 300) return header.replace(/\/+$/, '');
  const proto = String(req.get('x-forwarded-proto') || req.protocol || 'http').split(',')[0].trim();
  const host = String(req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
  return `${proto}://${host}/api`;
}

router.post('/resources/:id/vm-uploads', async (req, res, next) => {
  try {
    const target = await getAccessibleResource(req.user.id, req.params.id);
    if (String(target.type) !== 'qemu') throw new AppError('File upload is only available for virtual machines', HTTP_STATUS.BAD_REQUEST);
    // 1.4.57: admin-assigned VMs too – the transfer runs via the QEMU Guest
    // Agent through Proxmox, independent of the network path.
    if (target.row.provisioned_id) requireSelfServicePermission(target.row, req.user.id, 'console', 'Your role does not allow console access');
    else if (resourceAccessForRow(target.row, req.user.id).permissions.console !== true) throw new AppError('Your role does not allow console access', HTTP_STATUS.FORBIDDEN);
    if (target.status !== 'running') throw new AppError('The VM is not running', HTTP_STATUS.BAD_REQUEST);
    const upload = vmFiles.startUpload({
      userId: req.user.id,
      target: { clusterUrl: target.clusterUrl, apiToken: target.apiToken, node: target.node, vmid: target.vmid },
      name: req.body?.name,
      size: req.body?.size
    });
    await logAudit(req, 'machine.file-upload', `resource:${req.params.id}`, `${target.name}: ${upload.name} (${upload.size} bytes)`);
    res.status(201).json({ upload, chunkSize: 8 * 1024 * 1024 });
  } catch (err) { next(err); }
});

router.put('/vm-uploads/:uploadId/chunks/:seq', vmUploadChunkParser, async (req, res, next) => {
  try { res.json({ upload: await vmFiles.appendChunk({ userId: req.user.id, id: req.params.uploadId, seq: req.params.seq, data: req.body }) }); }
  catch (err) { next(err); }
});

router.post('/vm-uploads/:uploadId/finish', async (req, res, next) => {
  try { res.json({ upload: vmFiles.finishUpload({ userId: req.user.id, id: req.params.uploadId, apiBase: vmApiBase(req) }) }); }
  catch (err) { next(err); }
});

router.get('/vm-uploads/:uploadId', async (req, res, next) => {
  try { res.json({ upload: vmFiles.uploadStatus({ userId: req.user.id, id: req.params.uploadId }) }); }
  catch (err) { next(err); }
});

router.delete('/vm-uploads/:uploadId', async (req, res, next) => {
  try { vmFiles.cancelUpload({ userId: req.user.id, id: req.params.uploadId }); res.json({ success: true }); }
  catch (err) { next(err); }
});

/* ------------------------------------------------------ AUTOSTART ---- */
router.get('/resources/:id/autostart', async (req, res, next) => {
  try {
    const target = await getAccessibleResource(req.user.id, req.params.id);
    if (!target.row.provisioned_id) {
      throw new AppError('Autostart is available for Self-service services only', HTTP_STATUS.BAD_REQUEST);
    }
    const access = resourceAccessForRow(target.row, req.user.id);
    const caps = await getClusterCapabilities(target.row.cluster_id, target.clusterUrl, target.apiToken);
    const enabled = await getResourceAutostart(target.clusterUrl, target.apiToken, target.node, target.type, target.vmid);
    res.json({
      enabled,
      canManage: access.permissions.autostart === true && !!caps.canConfigureOptions
    });
  } catch (err) {
    next(err);
  }
});

router.put('/resources/:id/autostart', async (req, res, next) => {
  try {
    const target = await getAccessibleResource(req.user.id, req.params.id);
    requireSelfServicePermission(target.row, req.user.id, 'autostart', 'Your role does not allow changing automatic start');
    const caps = await getClusterCapabilities(target.row.cluster_id, target.clusterUrl, target.apiToken);
    if (!caps.canConfigureOptions) {
      throw new AppError('Automatic start is not permitted for this cluster token', HTTP_STATUS.FORBIDDEN);
    }
    if (typeof req.body?.enabled !== 'boolean') {
      throw new AppError('Automatic start must be enabled or disabled', HTTP_STATUS.BAD_REQUEST);
    }

    const result = await setResourceAutostart(
      target.clusterUrl,
      target.apiToken,
      target.node,
      target.type,
      target.vmid,
      req.body.enabled
    );
    await logAudit(
      req,
      'resource.autostart.update',
      `resource:${req.params.id}`,
      `${target.name} · ${result.enabled ? 'enabled' : 'disabled'}`
    );
    res.json({ message: 'Automatic start updated', enabled: result.enabled });
  } catch (err) {
    next(err);
  }
});

/* ---------------------------------------------------------- RESIZE ---- */
router.put('/resources/:id/resize', async (req, res, next) => {
  try {
    invalidateResourceDetails();
    const target = await getAccessibleResource(req.user.id, req.params.id);
    requireSelfServicePermission(target.row, req.user.id, 'resize', 'Your role does not allow changing allocated resources');
    if (String(target.type || '').toLowerCase() !== 'lxc') {
      throw new AppError('Self-service resize is currently available for LXC containers only', HTTP_STATUS.BAD_REQUEST);
    }

    const caps = await getClusterCapabilities(target.row.cluster_id, target.clusterUrl, target.apiToken);
    if (!caps.canProvision) {
      throw new AppError('Resource resizing is not permitted for this cluster token', HTTP_STATUS.FORBIDDEN);
    }

    const limits = selfServiceLimitsForRow(target.row);
    const currentCores = Math.max(Number((await getContainerDetails(target.clusterUrl, target.apiToken, target.node, target.type, target.vmid))?.cpus || 0), 0) || 0;
    const liveResources = await getAllContainers(target.clusterUrl, target.apiToken);
    const live = liveResources.find((item) => String(item.vmid) === String(target.vmid)) || {};
    const coresNow = Math.max(Number(live.maxcpu || currentCores || 1), 1);
    const memoryNowMb = Math.max(Math.ceil(Number(live.maxmem || 0) / (1024 ** 2)), 256);
    const diskNowGb = Math.max(Math.ceil(Number(live.maxdisk || 0) / (1024 ** 3)), 1);

    const requestedCores = Number(req.body?.cores ?? coresNow);
    const requestedMemoryMb = Number(req.body?.memoryMb ?? memoryNowMb);
    const requestedDiskGb = Number(req.body?.diskGb ?? diskNowGb);
    if (!Number.isInteger(requestedCores) || !Number.isInteger(requestedMemoryMb) || !Number.isInteger(requestedDiskGb)) {
      throw new AppError('CPU, memory and storage values must be whole numbers', HTTP_STATUS.BAD_REQUEST);
    }
    if (requestedMemoryMb % 1024 !== 0) {
      throw new AppError('Self-service RAM must be selected in whole GB', HTTP_STATUS.BAD_REQUEST);
    }
    if (requestedCores < coresNow || requestedMemoryMb < memoryNowMb || requestedDiskGb < diskNowGb) {
      throw new AppError('Self-service resources can only be expanded, not reduced', HTTP_STATUS.BAD_REQUEST);
    }
    if (requestedCores > coresNow && requestedCores > limits.maxCores) {
      throw new AppError(`Maximum Self-service CPU is ${limits.maxCores} cores`, HTTP_STATUS.BAD_REQUEST);
    }
    if (requestedMemoryMb > memoryNowMb && requestedMemoryMb > limits.maxMemoryMb) {
      throw new AppError(`Maximum Self-service memory is ${Math.max(Math.floor(limits.maxMemoryMb / 1024), 1)} GB`, HTTP_STATUS.BAD_REQUEST);
    }
    if (requestedDiskGb > diskNowGb && requestedDiskGb > limits.maxDiskGb) {
      throw new AppError(`Maximum Self-service storage is ${limits.maxDiskGb} GB`, HTTP_STATUS.BAD_REQUEST);
    }

    await resizeSelfServiceLxc(target.clusterUrl, target.apiToken, target.node, target.vmid, {
      cores: requestedCores,
      memoryMb: requestedMemoryMb,
      diskGb: requestedDiskGb,
      currentDiskGb: diskNowGb
    });
    // 1.3.142: apps with {{JAVA_MEMORY}} follow the new RAM limit.
    require('../services/appStoreService').onResourceResized(target.row.id);
    await logAudit(
      req,
      'resource.resize',
      `resource:${req.params.id}`,
      `${target.name} · ${coresNow}→${requestedCores} cores · ${Math.ceil(memoryNowMb / 1024)}→${requestedMemoryMb / 1024} GB RAM · ${diskNowGb}→${requestedDiskGb} GB`
    );
    res.json({
      message: 'Resource allocation updated',
      resources: { cores: requestedCores, memoryMb: requestedMemoryMb, diskGb: requestedDiskGb },
      limits
    });
  } catch (err) {
    next(err);
  }
});

/* -------------------------------------------------------- TASKS/LOGS ---- */
router.get('/resources/:id/tasks', async (req, res, next) => {
  try {
    const target = await getAccessibleResource(req.user.id, req.params.id);
    const access = await getResourceAccessStart(target.row.id, req.user.id, target.row.created_at);
    const limit = Math.min(Math.max(Number(req.query.limit) || 500, 1), 5000);
    const tasks = await getTasksWithPortalSessions(target, req.params.id, limit, access.startUnix);
    res.json({ tasks, node: target.node, assignedAt: access.assignedAt, resourceCreatedAt: target.row.created_at });
  } catch (err) {
    next(err);
  }
});

// 1.4.112: the installation (provisioning) log of a machine stays viewable.
// Only the user who created the machine sees it; users who received access
// later never get logs from before their access (same rule as task logs).
router.get('/resources/:id/provisioning-log', async (req, res, next) => {
  try {
    const target = await getAccessibleResource(req.user.id, req.params.id);
    const row = await get(`SELECT id FROM provisioning_jobs WHERE resource_id = ? AND user_id = ? ORDER BY id DESC LIMIT 1`, [target.row.id, req.user.id]);
    const job = row ? await getProvisioningJob(row.id, req.user.id) : null;
    res.json({ job });
  } catch (err) {
    next(err);
  }
});

router.get('/resources/:id/tasks/:upid/log', async (req, res, next) => {
  try {
    const target = await getAccessibleResource(req.user.id, req.params.id);
    const upid = String(req.params.upid || '');

    // Validate against both the current machine lifecycle and the moment this
    // user received access. Newly assigned users never receive older logs.
    const access = await getResourceAccessStart(target.row.id, req.user.id, target.row.created_at);
    if (upid.startsWith('portal-')) {
      const sessions = await getPortalConsoleSessions(target, req.params.id, access.startUnix, 5000);
      const session = sessions.find((task) => task.upid === upid);
      if (!session) throw new AppError('Task log is older than this user access or does not belong to this machine', HTTP_STATUS.FORBIDDEN);
      const kind = session.type === 'portal-rdp' ? 'RDP' : 'SSH';
      const log = [
        { n: 1, t: `${kind} session opened through UPC by ${session.user}` },
        { n: 2, t: `Started: ${new Date(session.starttime * 1000).toISOString()}` },
        ...(session.details ? [{ n: 3, t: `Details: ${session.details}` }] : []),
        { n: 4, t: 'The session runs through the portal gateway, Proxmox has no task log for it.' }
      ];
      res.json({ log, status: { status: 'stopped', exitstatus: 'OK' } });
      return;
    }
    const tasks = await getCurrentLifecycleTasks(target, 5000, access.startUnix);
    if (!tasks.some(task => task.upid === upid)) {
      throw new AppError('Task log is older than this user access or does not belong to the current machine lifecycle', HTTP_STATUS.FORBIDDEN);
    }

    const [log, status] = await Promise.all([
      getCompleteTaskLog(target, upid),
      getTaskStatus(target.clusterUrl, target.apiToken, target.node, upid).catch(() => ({}))
    ]);
    res.json({ log, status });
  } catch (err) {
    next(err);
  }
});

/* 1.5.158: which page an open portal tab shows (Admin › Overview "Active now"). Kept in memory only. */
router.post('/presence', async (req, res, next) => {
  try {
    const recorded = await require('../services/presenceService').report(req, req.body || {});
    res.json({ recorded });
  } catch (err) {
    next(err);
  }
});

/* --------------------------------------------- FILE MANAGER (1.5.4) ---- */
router.use('/resources/:id/files', require('./fileRoutes').serverFileRouter());
router.use('/external-servers', require('./externalServerRoutes').userRouter); // 1.5.158: servers without a cluster
router.use('/bug-reports', require('./bugReportRoutes').userRouter);
// 1.5.56: own overview layout, stored per account (same in every browser).
router.get('/overview-layout', async (req, res, next) => {
  try { res.json({ layout: await require('../services/overviewLayoutService').getOverviewLayout(req.user.id, 'user') }); } catch (err) { next(err); }
});
router.put('/overview-layout', async (req, res, next) => {
  try { res.json({ layout: await require('../services/overviewLayoutService').saveOverviewLayout(req.user.id, 'user', req.body?.reset ? null : req.body) }); } catch (err) { next(err); }
});
 // 1.5.9: bug reports

/* ------------------------------------------------------ SERVICE IP ---- */
router.put('/resources/:id/service-ip', async (req, res, next) => {
  try {
    invalidateResourceDetails();
    const target = await getAccessibleResource(req.user.id, req.params.id);
    if (!target.row.provisioned_id) {
      throw new AppError('Administrator-provided service IP and SSH settings are read-only', HTTP_STATUS.FORBIDDEN);
    }
    requireSelfServicePermission(target.row, req.user.id, 'serviceIp', 'Your role does not allow changing the service IP');
    if (String(target.type || '').toLowerCase() !== 'qemu') {
      throw new AppError('Manual service IPs are only available for supported QEMU VMs', HTTP_STATUS.BAD_REQUEST);
    }

    const manualIp = normalizeManualIpv4(req.body?.ip);
    const sshPort = normalizeSshPort(req.body?.sshPort);
    await run(
      'UPDATE resources SET manual_ip = ?, ssh_port = ?, resource_type = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [manualIp || null, sshPort, 'qemu', req.params.id]
    );

    await logAudit(
      req,
      manualIp ? 'resource.service_ip.update' : 'resource.service_ip.clear',
      `resource:${req.params.id}`,
      manualIp ? `${manualIp}:${sshPort}` : target.row.name || `VMID ${target.row.container_id}`
    );

    res.json({ manualIp, sshPort, message: manualIp ? 'Service IP saved' : 'Service IP removed' });
  } catch (err) {
    next(err);
  }
});

const vmOsTypeCache = new Map();
async function vmIsWindows(target) {
  const key = `${target.row.cluster_id}:${target.vmid}`;
  const hit = vmOsTypeCache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.value;
  let value = false;
  try {
    const ostype = await require('../services/proxmoxService').getVmOsType(target.clusterUrl, target.apiToken, target.node, target.vmid);
    value = /^(win|w2k|wxp|wvista)/i.test(ostype);
  } catch (_) { value = false; }
  vmOsTypeCache.set(key, { at: Date.now(), value });
  return value;
}

async function getSshConsoleCredential(resourceId, userId = null) {
  // 1.4.54: admin-assigned resources: only the administrator's and the
  // user's own credentials count (others' personal ones stay private).
  const scope = userId ? credentialScope(true, userId) : { sql: '', params: [] };
  const credential = await get(
    `SELECT id, label, username, secret_encrypted, COALESCE(is_ssh_console, 0) AS is_ssh_console
     FROM resource_credentials
     WHERE resource_id = ?${scope.sql}
       AND COALESCE(purpose, 'general') != 'management'
       AND TRIM(COALESCE(username, '')) != ''
       AND secret_encrypted IS NOT NULL
     ORDER BY
       CASE WHEN COALESCE(is_ssh_console, 0) = 1 THEN 0 ELSE 1 END,
       CASE WHEN created_by_role = 'user' THEN 0 ELSE 1 END,
       CASE WHEN LOWER(COALESCE(label, '')) LIKE '%ssh%' OR LOWER(COALESCE(label, '')) LIKE '%console%' THEN 0 ELSE 1 END,
       CASE WHEN LOWER(TRIM(COALESCE(username, ''))) = 'root' THEN 0 ELSE 1 END,
       id DESC
     LIMIT 1`,
    [resourceId, ...scope.params]
  );

  if (!credential) return null;
  const password = decrypt(credential.secret_encrypted);
  if (!password) return null;
  return { username: String(credential.username || '').trim(), password };
}

/* ----------------------------------------------------------- CONSOLE ---- */
router.get('/resources/:id/console-readiness', async (req, res, next) => {
  try {
    const target = await getAccessibleResource(req.user.id, req.params.id);
    if (target.row.provisioned_id) {
      requireSelfServicePermission(target.row, req.user.id, 'console', 'Your role does not allow console access');
    }
    const running = String(target.status || '').toLowerCase() === 'running';
    const manualIpEligible = !target.row.provisioned_id && String(target.type || '').toLowerCase() === 'qemu';
    const manualIp = manualIpEligible ? normalizeManualIpv4(target.row.manual_ip || '') : '';
    const mode = manualIp ? 'ssh' : 'proxmox';

    if (!running) {
      return res.json({ ready: false, powerReady: false, mode, phase: 'power' });
    }

    if (!manualIp) {
      return res.json({ ready: true, powerReady: true, mode, phase: 'ready' });
    }

    const sshCredential = await getSshConsoleCredential(req.params.id, req.user.id);
    if (!sshCredential) {
      return res.json({ ready: false, powerReady: true, mode, phase: 'credentials' });
    }

    const sshPort = normalizeSshPort(target.row.ssh_port);
    const probe = await testSshConnection({
      host: manualIp,
      port: sshPort,
      username: sshCredential.username,
      password: sshCredential.password,
      timeout: 5500
    });

    return res.json({
      ready: !!probe.ready,
      powerReady: true,
      mode,
      phase: probe.ready ? 'ready' : 'ssh'
    });
  } catch (err) {
    next(err);
  }
});

// 1.4.0: Windows ISOs wait for "press any key to boot from CD". Right after
// the first start from the console the portal presses Space for a few seconds.
router.post('/resources/:id/boot-keys', async (req, res, next) => {
  try {
    const target = await getAccessibleResource(req.user.id, req.params.id);
    if (target.row.provisioned_id) requireSelfServicePermission(target.row, req.user.id, 'power', 'Your role does not allow power actions');
    if (String(target.type || '').toLowerCase() !== 'qemu') return res.json({ sent: false });
    const machine = await get('SELECT source_template FROM provisioned_machines WHERE cluster_id = ? AND CAST(vmid AS TEXT) = CAST(? AS TEXT)', [target.row.cluster_id, target.vmid]);
    const profile = machine?.source_template ? await get('SELECT os_kind FROM template_profiles WHERE cluster_id = ? AND volid = ?', [target.row.cluster_id, machine.source_template]) : null;
    if (!/^win/.test(String(profile?.os_kind || ''))) return res.json({ sent: false });
    const { sendVmKey } = require('../services/proxmoxService');
    let count = 0;
    const timer = setInterval(() => {
      count += 1;
      sendVmKey(target.clusterUrl, target.apiToken, target.node, target.vmid, 'spc').catch(() => {});
      if (count >= 16) clearInterval(timer);
    }, 700);
    timer.unref?.();
    res.json({ sent: true });
  } catch (err) { next(err); }
});

// 1.4.6: network values a self-service VM must use (static IP from the
// portal pool). Computed live, so it also works for VMs created earlier.
function prefixToNetmask(prefix) {
  const bits = Math.min(Math.max(Number(prefix) || 24, 0), 32);
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return [24, 16, 8, 0].map((shift) => (mask >>> shift) & 255).join('.');
}

router.get('/resources/:id/network-setup', async (req, res, next) => {
  try {
    const rows = await getResourceRowsForUser(req.user.id, req.params.id);
    if (!rows.length) throw new AppError('Resource not accessible', HTTP_STATUS.FORBIDDEN);
    const row = rows[0];
    if (!row.provisioned_id || !row.provisioned_ip || String(row.resource_type || '').toLowerCase() !== 'qemu') {
      return res.json({ available: false });
    }
    const cluster = await get('SELECT ip_prefix, gateway FROM proxmox_clusters WHERE id = ?', [row.cluster_id]);
    const profile = row.provisioned_template
      ? await get('SELECT os_kind, display_name FROM template_profiles WHERE cluster_id = ? AND volid = ?', [row.cluster_id, row.provisioned_template])
      : null;
    const prefix = Number(cluster?.ip_prefix) || 24;
    const { normalizeDnsServers } = require('../services/proxmoxService');
    res.json({
      available: true,
      hostname: row.name || '',
      ip: row.provisioned_ip,
      prefix,
      netmask: prefixToNetmask(prefix),
      gateway: cluster?.gateway || '',
      dns: normalizeDnsServers(),
      osKind: profile?.os_kind || (/win/i.test(String(row.provisioned_template || '')) ? 'win11' : 'linux'),
      osName: profile?.display_name || '',
      templateVolid: row.provisioned_template || ''
    });
  } catch (err) { next(err); }
});

// 1.4.2: console session recordings (manual, WebM, kept 14 days).
// 1.4.25: the parameter is "recordingId" – ":id" is validated as a number
// for all user routes, recording ids are UUIDs.
const recordingService = require('../services/recordingService');
const recordingChunkParser = require('express').raw({ type: () => true, limit: recordingService.MAX_CHUNK_BYTES });

router.get('/recordings', async (req, res, next) => {
  try {
    const resourceId = req.query.resourceId ? Number(req.query.resourceId) : null;
    res.json(await recordingService.listRecordings({ userId: req.user.id, resourceId: Number.isInteger(resourceId) && resourceId > 0 ? resourceId : null }));
  } catch (err) { next(err); }
});

router.post('/recordings', async (req, res, next) => {
  try {
    const resourceId = Number(req.body?.resourceId);
    if (!Number.isInteger(resourceId) || resourceId <= 0) throw new AppError('Resource is required', HTTP_STATUS.BAD_REQUEST);
    const rows = await getResourceRowsForUser(req.user.id, resourceId);
    if (!rows.length) throw new AppError('Resource not accessible', HTTP_STATUS.FORBIDDEN);
    const row = rows[0];
    if (row.provisioned_id) requireSelfServicePermission(row, req.user.id, 'console', 'Your role does not allow console access');
    const recording = await recordingService.startRecording({
      userId: req.user.id,
      resourceId,
      resourceName: row.name || '',
      kind: req.body?.kind === 'vnc' ? 'vnc' : 'terminal',
      mime: req.body?.mime
    });
    res.status(201).json({ recording, retentionDays: recordingService.RETENTION_DAYS });
  } catch (err) { next(err); }
});

router.put('/recordings/:recordingId/chunks/:seq', recordingChunkParser, async (req, res, next) => {
  try {
    const recording = await recordingService.appendChunk({ userId: req.user.id, id: req.params.recordingId, seq: req.params.seq, data: req.body });
    res.json({ recording });
  } catch (err) { next(err); }
});

router.post('/recordings/:recordingId/heartbeat', async (req, res, next) => {
  try {
    await recordingService.heartbeatRecording({ userId: req.user.id, id: req.params.recordingId });
    res.json({ success: true });
  } catch (err) { next(err); }
});

router.post('/recordings/:recordingId/finish', async (req, res, next) => {
  try {
    const recording = await recordingService.finishRecording({ userId: req.user.id, id: req.params.recordingId, durationMs: req.body?.durationMs });
    res.json({ recording });
  } catch (err) { next(err); }
});

router.get('/recordings/:recordingId/download', async (req, res, next) => {
  try {
    const { row, file } = await recordingService.getRecordingFile({ userId: req.user.id, id: req.params.recordingId });
    const stamp = String(row.created_at || '').replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    const base = String(row.resource_name || 'console').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || 'console';
    const format = recordingService.recordingFormat(row.mime);
    res.setHeader('Content-Type', format.type);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.download(file, `${base}-${stamp}.${format.ext}`);
  } catch (err) { next(err); }
});

router.delete('/recordings/:recordingId', async (req, res, next) => {
  try {
    await recordingService.deleteRecording({ userId: req.user.id, id: req.params.recordingId });
    res.json({ success: true });
  } catch (err) { next(err); }
});

router.post('/resources/:id/console', async (req, res, next) => {
  try {
    const target = await getAccessibleResource(req.user.id, req.params.id);
    if (target.row.provisioned_id) {
      requireSelfServicePermission(target.row, req.user.id, 'console', 'Your role does not allow console access');
    }
    const languageRow = await get('SELECT preferred_language FROM users WHERE id = ?', [req.user.id]);
    const language = languageRow?.preferred_language === 'de' ? 'de' : 'en';
    const manualIpEligible = !target.row.provisioned_id && String(target.type || '').toLowerCase() === 'qemu';
    const manualIp = manualIpEligible ? normalizeManualIpv4(target.row.manual_ip || '') : '';
    // 1.4.52: Windows VMs with a service IP open the graphical console.
    const windowsVm = manualIp ? await vmIsWindows(target) : false;

    if (manualIp && !windowsVm) {
      const sshCredential = await getSshConsoleCredential(req.params.id, req.user.id);
      if (!sshCredential) {
        throw new AppError(
          'Add SSH credentials with a username and password in the Credentials tab before opening the IP console',
          HTTP_STATUS.BAD_REQUEST
        );
      }

      const sshPort = normalizeSshPort(target.row.ssh_port);
      const sessionToken = createConsoleSession({
        owner: sessionOwner(req), auditTarget: `resource:${req.params.id}`, auditLabel: target.name,
        mode: 'ssh',
        host: manualIp,
        sshPort,
        username: sshCredential.username,
        password: sshCredential.password,
        language
      });

      await logAudit(req, 'console.open.ssh', `resource:${req.params.id}`, `${target.name} (${manualIp}:${sshPort})`);
      return res.json({
        mode: 'ssh',
        sessionToken,
        wsPath: `/api/console/ws?token=${sessionToken}`,
        target: `${manualIp}:${sshPort}`,
        canPasteUserPassword: true
      });
    }

    const caps = await getClusterCapabilities(target.row.cluster_id, target.clusterUrl, target.apiToken);
    if (!caps.canConsole) {
      throw new AppError('Console access is not permitted for this cluster token', HTTP_STATUS.FORBIDDEN);
    }

    // 1.3.166: VMs get the graphical console (noVNC) instead of a terminal.
    if (String(target.type || '').toLowerCase() === 'qemu') {
      const vnc = await require('../services/proxmoxService').createVncProxy(target.clusterUrl, target.apiToken, target.node, target.vmid);
      const vncToken = createConsoleSession({
        owner: sessionOwner(req), auditTarget: `resource:${req.params.id}`, auditLabel: target.name,
        mode: 'proxmox', clusterUrl: target.clusterUrl, apiToken: target.apiToken, node: target.node,
        type: 'qemu', vmid: target.vmid, port: vnc.port, ticket: vnc.ticket, language, raw: true
      });
      await logAudit(req, 'console.open.vnc', `resource:${req.params.id}`, `${target.name} (VMID ${target.vmid})`);
      return res.json({ mode: 'vnc', sessionToken: vncToken, wsPath: `/api/console/ws?token=${vncToken}`, password: vnc.ticket });
    }

    const term = await createTermProxy(target.clusterUrl, target.apiToken, target.node, target.type, target.vmid);
    const autoLogin = target.type === 'lxc' ? await getRootConsoleCredential(req.params.id, target.row.provisioned_id ? null : req.user.id) : null;
    // 1.5.153: Game Console – the command comes from the App Store recipe of the installed app,
    // the portal types it after the login when the browser asks with "3:game-console".
    const gameConsoleCommand = target.type === 'lxc' && req.body?.gameConsole === true
      ? await require('../services/appStoreService').gameConsoleCommand(req.params.id).catch(() => null)
      : null;
    const sessionToken = createConsoleSession({
      owner: sessionOwner(req), auditTarget: `resource:${req.params.id}`, auditLabel: target.name,
      mode: 'proxmox',
      clusterUrl: target.clusterUrl,
      apiToken: target.apiToken,
      node: target.node,
      type: target.type,
      vmid: target.vmid,
      port: term.port,
      ticket: term.ticket,
      language,
      pastePassword: autoLogin?.secret || '',
      gameConsoleCommand: gameConsoleCommand || ''
    });

    await logAudit(req, 'console.open', `resource:${req.params.id}`, `${target.name} (VMID ${target.vmid})${gameConsoleCommand ? ' · Game Console' : ''}`);

    res.json({
      mode: 'proxmox',
      sessionToken,
      user: term.user,
      ticket: term.ticket,
      wsPath: `/api/console/ws?token=${sessionToken}`,
      // 1.4.197: the stored password stays on the server. The browser only learns that an
      // automatic login is possible and asks the portal to type it ("3:paste-user-password").
      autoLogin: autoLogin ? { username: autoLogin.username, serverSide: true } : null,
      canPasteUserPassword: !!autoLogin?.secret,
      gameConsole: !!gameConsoleCommand
    });
  } catch (err) {
    next(err);
  }
});

/* ------------------------------------------------------- CREDENTIALS ---- */
async function assertResourceAccess(userId, resourceId) {
  const rows = await getResourceRowsForUser(userId, resourceId);
  if (rows.length === 0) throw new AppError('Resource not accessible', HTTP_STATUS.FORBIDDEN);
  return rows[0];
}

async function assertSelfCreatedResourceOwner(userId, resourceId) {
  const resource = await assertResourceAccess(userId, resourceId);
  requireSelfServicePermission(resource, userId, 'credentials', 'Your role does not allow managing credentials');
  return resource;
}

// 1.4.54: admin-assigned resources: every user may add personal credentials,
// sees only the administrator's and his own and can change only his own.
async function assertCredentialWriter(userId, resourceId) {
  const resource = await assertResourceAccess(userId, resourceId);
  if (!resource.provisioned_id) return { resource, personal: true };
  requireSelfServicePermission(resource, userId, 'credentials', 'Your role does not allow managing credentials');
  return { resource, personal: false };
}
function credentialScope(personal, userId, alias = '') {
  const col = (name) => (alias ? `${alias}.${name}` : name);
  return personal
    ? { sql: ` AND (${col('created_by_role')} = 'admin' OR ${col('created_by')} = ?)`, params: [userId] }
    : { sql: '', params: [] };
}

async function getManagementPageRecord(resourceId) {
  return get(
    `SELECT id, label, username, url, notes, created_by_role, created_at, updated_at,
            CASE WHEN secret_encrypted IS NOT NULL AND secret_encrypted != '' THEN 1 ELSE 0 END AS has_secret
     FROM resource_credentials
     WHERE resource_id = ? AND COALESCE(purpose, 'general') = 'management'
     ORDER BY id DESC
     LIMIT 1`,
    [resourceId]
  );
}

router.get('/resources/:id/management-page', async (req, res, next) => {
  try {
    const resource = await assertResourceAccess(req.user.id, req.params.id);
    if (resource.provisioned_id) {
      requireSelfServicePermission(resource, req.user.id, 'serviceLinks', 'Your role does not allow viewing management access');
    }
    const credential = await getManagementPageRecord(req.params.id);
    res.json({
      managementPage: {
        id: credential?.id || null,
        url: credential?.url || resource.admin_url || '',
        username: credential?.username || '',
        notes: credential?.notes || '',
        hasSecret: !!credential?.has_secret,
        fromAdmin: credential?.created_by_role === 'admin'
      }
    });
  } catch (err) {
    next(err);
  }
});

router.put('/resources/:id/management-page', async (req, res, next) => {
  try {
    const resource = await assertSelfCreatedResourceOwner(req.user.id, req.params.id);
    const url = normalizeManagementPageUrl(req.body?.url);
    const username = String(req.body?.username || '').trim();
    const notes = String(req.body?.notes || '').trim();
    const secretProvided = req.body?.secret !== undefined && String(req.body.secret) !== '';
    const existing = await getManagementPageRecord(req.params.id);

    if (existing?.created_by_role === 'admin') {
      throw new AppError('Administrator-provided management access is read-only', HTTP_STATUS.FORBIDDEN);
    }

    if (existing) {
      const encryptedSecret = secretProvided
        ? encrypt(String(req.body.secret))
        : (await get('SELECT secret_encrypted FROM resource_credentials WHERE id = ?', [existing.id]))?.secret_encrypted;
      await run(
        `UPDATE resource_credentials
         SET label = ?, username = ?, secret_encrypted = ?, url = ?, notes = ?, purpose = 'management', updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND resource_id = ?`,
        ['Management page', username, encryptedSecret || null, url, notes, existing.id, resource.id]
      );
    } else {
      await run(
        `INSERT INTO resource_credentials
         (resource_id, label, username, secret_encrypted, url, notes, created_by, created_by_role, purpose)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'user', 'management')`,
        [resource.id, 'Management page', username, secretProvided ? encrypt(String(req.body.secret)) : null, url, notes, req.user.id]
      );
    }

    await run('UPDATE resources SET admin_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [url, resource.id]);
    await logAudit(req, 'resource.management-page.save', `resource:${resource.id}`, url);
    const saved = await getManagementPageRecord(resource.id);
    res.json({
      message: 'Management page saved',
      managementPage: {
        id: saved?.id || null,
        url,
        username,
        notes,
        hasSecret: !!saved?.has_secret,
        fromAdmin: saved?.created_by_role === 'admin'
      }
    });
  } catch (err) {
    next(err);
  }
});

router.delete('/resources/:id/management-page', async (req, res, next) => {
  try {
    const resource = await assertSelfCreatedResourceOwner(req.user.id, req.params.id);
    const existing = await getManagementPageRecord(req.params.id);
    if (existing?.created_by_role === 'admin') {
      throw new AppError('Administrator-provided management access is read-only', HTTP_STATUS.FORBIDDEN);
    }
    await run("DELETE FROM resource_credentials WHERE resource_id = ? AND COALESCE(purpose, 'general') = 'management'", [resource.id]);
    await run("UPDATE resources SET admin_url = '', updated_at = CURRENT_TIMESTAMP WHERE id = ?", [resource.id]);
    await logAudit(req, 'resource.management-page.remove', `resource:${resource.id}`);
    res.json({ message: 'Management page removed' });
  } catch (err) {
    next(err);
  }
});


async function getRootConsoleCredential(resourceId, userId = null) {
  const scope = userId ? credentialScope(true, userId) : { sql: '', params: [] };
  const rows = await all(
    `SELECT id, label, username, secret_encrypted
     FROM resource_credentials
     WHERE resource_id = ?${scope.sql}
       AND COALESCE(purpose, 'general') != 'management'
       AND secret_encrypted IS NOT NULL
       AND (
         LOWER(TRIM(COALESCE(username, ''))) = 'root'
         OR LOWER(COALESCE(label, '')) LIKE '%root%'
       )
     ORDER BY CASE WHEN LOWER(TRIM(COALESCE(username, ''))) = 'root' THEN 0 ELSE 1 END, id DESC
     LIMIT 1`,
    [resourceId, ...scope.params]
  );
  const cred = rows[0];
  if (!cred) return null;
  const secret = decrypt(cred.secret_encrypted);
  if (!secret) return null;
  return { username: cred.username || 'root', secret };
}

router.get('/resources/:id/credentials', async (req, res, next) => {
  try {
    const resource = await assertResourceAccess(req.user.id, req.params.id);
    const access = resourceAccessForRow(resource, req.user.id);
    if (resource.provisioned_id && access.permissions.credentials !== true) {
      throw new AppError('Your role does not allow viewing credentials', HTTP_STATUS.FORBIDDEN);
    }
    const personal = !resource.provisioned_id;
    const canManageCredentials = personal || access.permissions.credentials === true;
    const scope = credentialScope(personal, req.user.id);
    const rows = await all(
      `SELECT id, label, username, url, notes, created_by, created_by_role, COALESCE(purpose, 'general') AS purpose,
              COALESCE(is_ssh_console, 0) AS is_ssh_console, COALESCE(is_rdp, 0) AS is_rdp, created_at, updated_at
       FROM resource_credentials
       WHERE resource_id = ?${scope.sql}
       ORDER BY CASE WHEN COALESCE(purpose, 'general') = 'management' THEN 0 ELSE 1 END, label`,
      [req.params.id, ...scope.params]
    );
    res.json({
      credentials: rows.map(row => ({
        ...row,
        hasSecret: true,
        fromAdmin: row.created_by_role === 'admin',
        canManage: canManageCredentials && row.created_by_role !== 'admin' && (!personal || Number(row.created_by) === Number(req.user.id)),
        personal: personal && row.created_by_role !== 'admin',
        useForSshConsole: Number(row.is_ssh_console || 0) === 1,
        useForRdp: Number(row.is_rdp || 0) === 1
      }))
    });
  } catch (err) {
    next(err);
  }
});

router.get('/resources/:id/credentials/:credId/reveal', async (req, res, next) => {
  try {
    const resource = await assertResourceAccess(req.user.id, req.params.id);
    if (resource.provisioned_id) {
      requireSelfServicePermission(resource, req.user.id, 'credentials', 'Your role does not allow viewing credentials');
    }
    const revealScope = credentialScope(!resource.provisioned_id, req.user.id);
    const cred = await get(
      `SELECT id, label, secret_encrypted FROM resource_credentials WHERE id = ? AND resource_id = ?${revealScope.sql}`,
      [req.params.credId, req.params.id, ...revealScope.params]
    );
    if (!cred) throw new AppError('Credential not found', HTTP_STATUS.NOT_FOUND);

    await logAudit(req, 'credential.reveal', `resource:${req.params.id}`, cred.label);
    res.json({ secret: decrypt(cred.secret_encrypted) });
  } catch (err) {
    next(err);
  }
});

router.post('/resources/:id/credentials', async (req, res, next) => {
  try {
    const { resource, personal } = await assertCredentialWriter(req.user.id, req.params.id);
    const { label, username, secret, url, notes, purpose: requestedPurpose, useForSshConsole, useForRdp } = req.body;
    // Personal credentials (admin-assigned resources) are always general ones.
    const purpose = requestedPurpose === 'management' && !personal ? 'management' : 'general';
    const ownScope = personal ? { sql: " AND created_by = ? AND created_by_role = 'user'", params: [req.user.id] } : { sql: '', params: [] };
    const sshConsole = purpose === 'general' && useForSshConsole === true ? 1 : 0;
    const rdpLogin = purpose === 'general' && useForRdp === true ? 1 : 0;
    const nextLabel = String(label || (purpose === 'management' ? 'Verwaltungsseite' : '')).trim();

    if (!nextLabel) {
      throw new AppError('Label is required', HTTP_STATUS.BAD_REQUEST);
    }

    // 1.4.197: only http(s) addresses are stored (the URL is shown as a link to other users and admins)
    const nextUrl = cleanLinkUrl(url || (purpose === 'management' ? (resource.admin_url || '') : ''));

    if (purpose === 'management') {
      const existing = await get(
        "SELECT * FROM resource_credentials WHERE resource_id = ? AND COALESCE(purpose, 'general') = 'management'",
        [req.params.id]
      );
      if (existing) {
        // 1.4.197: administrator-provided management access stays read-only here as well
        if (existing.created_by_role === 'admin') throw new AppError('Admin-provided credentials cannot be edited', HTTP_STATUS.FORBIDDEN);
        const nextSecret = secret !== undefined && secret !== '' ? encrypt(secret) : existing.secret_encrypted;
        await run(
          'UPDATE resource_credentials SET label = ?, username = ?, secret_encrypted = ?, url = ?, notes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
          [nextLabel, String(username ?? existing.username ?? '').trim(), nextSecret, nextUrl, String(notes ?? existing.notes ?? '').trim(), existing.id]
        );
        await logAudit(req, 'credential.update', `resource:${req.params.id}`, nextLabel);
        return res.json({ id: existing.id, message: 'Credential saved' });
      }
    }

    if (sshConsole) {
      if (!String(username || '').trim() || !String(secret || '')) {
        throw new AppError('SSH console credentials require a username and password', HTTP_STATUS.BAD_REQUEST);
      }
      await run(`UPDATE resource_credentials SET is_ssh_console = 0 WHERE resource_id = ?${ownScope.sql}`, [req.params.id, ...ownScope.params]);
    }

    if (rdpLogin) {
      if (!String(username || '').trim()) throw new AppError('Remote desktop credentials require a username', HTTP_STATUS.BAD_REQUEST);
      await run(`UPDATE resource_credentials SET is_rdp = 0 WHERE resource_id = ?${ownScope.sql}`, [req.params.id, ...ownScope.params]);
    }

    const result = await run(
      'INSERT INTO resource_credentials (resource_id, label, username, secret_encrypted, url, notes, created_by, created_by_role, purpose, is_ssh_console, is_rdp) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [req.params.id, nextLabel, String(username || '').trim(), encrypt(secret || ''), nextUrl, String(notes || '').trim(), req.user.id, 'user', purpose, sshConsole, rdpLogin]
    );

    await logAudit(req, 'credential.create', `resource:${req.params.id}`, nextLabel);
    res.status(HTTP_STATUS.CREATED).json({ id: result.lastID, message: 'Credential saved' });
  } catch (err) {
    next(err);
  }
});

router.put('/resources/:id/credentials/:credId', async (req, res, next) => {
  try {
    const { resource, personal } = await assertCredentialWriter(req.user.id, req.params.id);
    const { label, username, secret, url, notes, purpose: requestedPurpose, useForSshConsole, useForRdp } = req.body;
    const ownScope = personal ? { sql: " AND created_by = ? AND created_by_role = 'user'", params: [req.user.id] } : { sql: '', params: [] };
    const cred = await get(
      'SELECT * FROM resource_credentials WHERE id = ? AND resource_id = ?',
      [req.params.credId, req.params.id]
    );
    if (!cred) throw new AppError('Credential not found', HTTP_STATUS.NOT_FOUND);
    // Management-page credentials are shared between admin and authorized users.
    // Other admin-provided credentials stay read-only for users.
    if (personal && cred.created_by_role !== 'admin' && Number(cred.created_by) !== Number(req.user.id)) {
      throw new AppError('Credential not found', HTTP_STATUS.NOT_FOUND);
    }
    if (cred.created_by_role === 'admin') {
      throw new AppError('Admin-provided credentials cannot be edited', HTTP_STATUS.FORBIDDEN);
    }
    const purpose = cred.purpose === 'management' || (requestedPurpose === 'management' && !personal) ? 'management' : 'general';
    const nextLabel = String(label ?? cred.label ?? (purpose === 'management' ? 'Verwaltungsseite' : '')).trim();
    if (!nextLabel) throw new AppError('Label is required', HTTP_STATUS.BAD_REQUEST);

    if (purpose === 'management') {
      const duplicate = await get(
        "SELECT id FROM resource_credentials WHERE resource_id = ? AND COALESCE(purpose, 'general') = 'management' AND id != ?",
        [req.params.id, req.params.credId]
      );
      if (duplicate) throw new AppError('Management credential already exists', HTTP_STATUS.BAD_REQUEST);
    }

    const nextSecret = secret !== undefined && secret !== '' ? encrypt(secret) : cred.secret_encrypted;
    const nextUsername = String(username ?? cred.username ?? '').trim();
    const sshConsole = purpose === 'general' && useForSshConsole === true ? 1 : 0;

    if (sshConsole) {
      if (!nextUsername || !nextSecret) {
        throw new AppError('SSH console credentials require a username and password', HTTP_STATUS.BAD_REQUEST);
      }
      await run(`UPDATE resource_credentials SET is_ssh_console = 0 WHERE resource_id = ? AND id != ?${ownScope.sql}`, [req.params.id, req.params.credId, ...ownScope.params]);
    }

    const rdpLogin = purpose === 'general' && (useForRdp === undefined ? Number(cred.is_rdp || 0) === 1 : useForRdp === true) ? 1 : 0;
    if (rdpLogin) {
      if (!nextUsername) throw new AppError('Remote desktop credentials require a username', HTTP_STATUS.BAD_REQUEST);
      await run(`UPDATE resource_credentials SET is_rdp = 0 WHERE resource_id = ? AND id != ?${ownScope.sql}`, [req.params.id, req.params.credId, ...ownScope.params]);
    }

    await run(
      'UPDATE resource_credentials SET label = ?, username = ?, secret_encrypted = ?, url = ?, notes = ?, purpose = ?, is_ssh_console = ?, is_rdp = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [nextLabel, nextUsername, nextSecret, cleanLinkUrl(url ?? cred.url ?? ''), String(notes ?? cred.notes ?? '').trim(), purpose, sshConsole, rdpLogin, req.params.credId]
    );

    await logAudit(req, 'credential.update', `resource:${req.params.id}`, nextLabel);
    res.json({ message: 'Credential saved' });
  } catch (err) {
    next(err);
  }
});

router.delete('/resources/:id/credentials/:credId', async (req, res, next) => {
  try {
    const { resource, personal } = await assertCredentialWriter(req.user.id, req.params.id);
    const cred = await get(
      'SELECT id, label, created_by, created_by_role FROM resource_credentials WHERE id = ? AND resource_id = ?',
      [req.params.credId, req.params.id]
    );
    if (!cred) throw new AppError('Credential not found', HTTP_STATUS.NOT_FOUND);
    if (personal && cred.created_by_role !== 'admin' && Number(cred.created_by) !== Number(req.user.id)) {
      throw new AppError('Credential not found', HTTP_STATUS.NOT_FOUND);
    }
    if (cred.created_by_role === 'admin') {
      throw new AppError('Admin-provided credentials cannot be deleted', HTTP_STATUS.FORBIDDEN);
    }

    await run('DELETE FROM resource_credentials WHERE id = ?', [req.params.credId]);
    await logAudit(req, 'credential.delete', `resource:${req.params.id}`, cred.label);
    res.json({ message: 'Credential deleted' });
  } catch (err) {
    next(err);
  }
});


/* ---------------------------------------------------------- BACKUPS ---- */
async function requireUserBackupResource(userId, resourceId) {
  const rows = await getResourceRowsForUser(userId, resourceId);
  if (!rows.length) throw new AppError('Resource not accessible', HTTP_STATUS.FORBIDDEN);
  const row = rows[0];
  if (row.provisioned_id) {
    requireSelfServicePermission(row, userId, 'backups', 'Your role does not allow backup management');
  }
  if (Number(row.allow_backups || 0) !== 1) throw new AppError('Backups are disabled for this cluster', HTTP_STATUS.BAD_REQUEST);
  const settings = await getClusterBackupSettings(row.cluster_id);
  if (!settings || !settings.backupStorage) throw new AppError('Backup settings are not configured for this cluster', HTTP_STATUS.BAD_REQUEST);
  return { row, settings };
}

function backupError(err) {
  const message = String(err?.message || 'Backup operation failed');
  const status = /not found/i.test(message) ? HTTP_STATUS.NOT_FOUND
    : /not accessible|only portal-created|protected backups cannot/i.test(message) ? HTTP_STATUS.FORBIDDEN
      : HTTP_STATUS.BAD_REQUEST;
  return new AppError(message, status);
}

router.get('/backups', async (req, res, next) => {
  try {
    const rows = await getResourceRowsForUser(req.user.id);
    const settingsByCluster = new Map();
    for (const clusterId of [...new Set(rows.filter((row) => Number(row.allow_backups || 0) === 1).map((row) => row.cluster_id))]) {
      settingsByCluster.set(String(clusterId), await getClusterBackupSettings(clusterId));
    }
    const resources = rows
      .filter((row) => settingsByCluster.get(String(row.cluster_id))?.backupStorage)
      .filter((row) => !row.provisioned_id || hasResourcePermission(row, req.user.id, 'backups'))
      .map((row) => ({
        id: row.id,
        name: row.name || `Service ${row.container_id}`,
        containerId: String(row.container_id),
        clusterId: row.cluster_id,
        clusterName: row.cluster_name,
        settings: settingsByCluster.get(String(row.cluster_id))
      }));
    res.json({ resources });
  } catch (err) {
    next(err);
  }
});

router.get('/backups/:resourceId', async (req, res, next) => {
  try {
    await requireUserBackupResource(req.user.id, req.params.resourceId);
    res.json(await getResourceBackupState(req.params.resourceId, req.user.id));
  } catch (err) {
    next(err instanceof AppError ? err : backupError(err));
  }
});

router.post('/backups/:resourceId/snapshots', async (req, res, next) => {
  try {
    const { row } = await requireUserBackupResource(req.user.id, req.params.resourceId);
    const result = await createSnapshot(req.params.resourceId, req.user.id);
    await logAudit(req, 'backup.snapshot.create', `resource:${req.params.resourceId}`, row.name || `VMID ${row.container_id}`);
    res.status(202).json({ message: 'Snapshot creation started', ...result });
  } catch (err) {
    next(err instanceof AppError ? err : backupError(err));
  }
});

router.delete('/backups/:resourceId/snapshots/:snapshotName', async (req, res, next) => {
  try {
    const { row } = await requireUserBackupResource(req.user.id, req.params.resourceId);
    const result = await removeSnapshot(req.params.resourceId, req.params.snapshotName);
    await logAudit(req, 'backup.snapshot.delete', `resource:${req.params.resourceId}`, `${row.name || row.container_id}: ${req.params.snapshotName}`);
    res.json({ message: 'Snapshot deletion started', ...result });
  } catch (err) {
    next(err instanceof AppError ? err : backupError(err));
  }
});

router.post('/backups/:resourceId/snapshots/:snapshotName/restore', async (req, res, next) => {
  try {
    const { row } = await requireUserBackupResource(req.user.id, req.params.resourceId);
    const result = await restoreSnapshot(req.params.resourceId, req.params.snapshotName);
    await logAudit(req, 'backup.snapshot.restore', `resource:${req.params.resourceId}`, `${row.name || row.container_id}: ${req.params.snapshotName}`);
    res.status(202).json({ message: 'Snapshot restore started', ...result });
  } catch (err) {
    next(err instanceof AppError ? err : backupError(err));
  }
});

router.post('/backups/:resourceId/run', async (req, res, next) => {
  try {
    const { row } = await requireUserBackupResource(req.user.id, req.params.resourceId);
    const result = await runBackup(req.params.resourceId, req.user.id);
    await logAudit(req, 'backup.create', `resource:${req.params.resourceId}`, row.name || `VMID ${row.container_id}`);
    res.status(202).json({ message: 'Backup started', ...result });
  } catch (err) {
    next(err instanceof AppError ? err : backupError(err));
  }
});

router.post('/backups/:resourceId/delete', async (req, res, next) => {
  try {
    const { row } = await requireUserBackupResource(req.user.id, req.params.resourceId);
    await removeBackup(req.params.resourceId, req.body?.volid);
    await logAudit(req, 'backup.delete', `resource:${req.params.resourceId}`, `${row.name || row.container_id}: ${String(req.body?.volid || '')}`);
    res.json({ message: 'Backup deleted' });
  } catch (err) {
    next(err instanceof AppError ? err : backupError(err));
  }
});

router.post('/backups/:resourceId/restore', async (req, res, next) => {
  try {
    const { row } = await requireUserBackupResource(req.user.id, req.params.resourceId);
    const result = await restoreBackup(req.params.resourceId, req.body?.volid);
    await logAudit(req, 'backup.restore', `resource:${req.params.resourceId}`, `${row.name || row.container_id}: ${String(req.body?.volid || '')}`);
    res.status(202).json({ message: 'Backup restore started', ...result });
  } catch (err) {
    next(err instanceof AppError ? err : backupError(err));
  }
});

router.put('/backups/:resourceId/schedule', async (req, res, next) => {
  try {
    const { row } = await requireUserBackupResource(req.user.id, req.params.resourceId);
    const schedule = await saveSchedule(req.params.resourceId, req.user.id, req.body || {});
    await logAudit(req, 'backup.schedule.update', `resource:${req.params.resourceId}`, `${row.name || row.container_id}: ${schedule.schedule_type} ${schedule.hour}:${String(schedule.minute).padStart(2, '0')}`);
    res.json({ message: 'Backup schedule saved', schedule });
  } catch (err) {
    next(err instanceof AppError ? err : backupError(err));
  }
});

router.delete('/backups/:resourceId/schedule', async (req, res, next) => {
  try {
    const { row } = await requireUserBackupResource(req.user.id, req.params.resourceId);
    await deleteSchedule(req.params.resourceId, req.user.id);
    await logAudit(req, 'backup.schedule.delete', `resource:${req.params.resourceId}`, row.name || `VMID ${row.container_id}`);
    res.json({ message: 'Backup schedule removed' });
  } catch (err) {
    next(err instanceof AppError ? err : backupError(err));
  }
});

/* ------------------------------------------------------ PROVISIONING ---- */
/**
 * Clusters where self-service provisioning is enabled AND the API token
 * actually has VM.Allocate. Self-service intentionally exposes only LXC
 * containers; VM creation stays an admin-only Proxmox task.
 */
router.get('/provisioning/options', async (req, res, next) => {
  try {
    const clusters = await all("SELECT * FROM proxmox_clusters WHERE allow_provisioning = 1");
    const customAllowed = await customLxcAllowed(); // 1.5.146
    const vmidOptional = await personalUpc(); // 1.5.147: no VMID range needed in "Only for me" (UPC)
    const portalFirewallOffNow = await require('../services/portalFirewallService').firewallOff().catch(() => false);
    const customFirewallOff = customAllowed ? await require('../services/portalFirewallService').firewallOff() : true;
    // 1.4.1: clusters are checked in parallel instead of one after another.
    const options = await Promise.all(clusters.map(async (cluster) => {
      const apiToken = decrypt(cluster.api_token);
      let caps = {};
      let unavailableReason = '';
      try {
        caps = await getClusterCapabilities(cluster.id, cluster.url, apiToken);
      } catch (_) {
        unavailableReason = 'Proxmox API capabilities could not be verified';
      }

      // 1.5.156: Sys.Audit only matters while UPC sets firewall rules (not in "Only for me")
      if (!unavailableReason && (!caps.canProvision || !caps.canManageFirewall || (!caps.canVerifyFirewall && !portalFirewallOffNow))) {
        unavailableReason = 'The Proxmox API token is missing required self-service permissions';
      }
      if (!unavailableReason && !vmidOptional && (cluster.vmid_min === null || cluster.vmid_max === null)) {
        unavailableReason = 'Self-service VMID limits are not configured';
      }

      let firewallEnabled = false;
      if (!unavailableReason && portalFirewallOffNow) firewallEnabled = true; // 1.5.156: no datacenter firewall query without UPC rules
      else if (!unavailableReason) {
        try {
          firewallEnabled = await getCachedFirewallEnabled(cluster.id, cluster.url, apiToken);
          // 1.5.146: like the job itself, "Only for me" (no UPC firewall rules) works without the datacenter firewall
          if (!firewallEnabled && portalFirewallOffNow) firewallEnabled = true;
          if (!firewallEnabled) unavailableReason = 'Proxmox datacenter firewall is disabled';
        } catch (_) {
          unavailableReason = 'Proxmox datacenter firewall status could not be verified';
        }
      }

      let profiles = [];
      if (!unavailableReason || caps.canProvision) {
        try { profiles = await getClusterTemplatesCached(cluster.id); }
        catch (_) {
          try { profiles = await ensureClusterTemplates(cluster.id); }
          catch (_) { profiles = []; }
        }
      }

      const maxDiskGb = Math.min(cluster.max_disk_gb || 20, 128);
      const templates = profiles
        .filter(item => Number(item.enabled) === 1 && Number(item.present) === 1 && item.osKind !== 'driver')
        .filter(item => item.sourceType !== 'lxc-template' || caps.canClone)
        // 1.4.3: images that need more disk than the cluster's self-service
        // limit stay visible (disabled, with the reason) instead of vanishing.
        .map(item => ({
          blockedReason: Math.max(Number(item.minDiskGb) || 4, 4) > maxDiskGb ? 'disk' : '',
          id: item.id, volid: item.volid, name: item.displayName, displayName: item.displayName,
          osFamily: item.osFamily, osVersion: item.osVersion,
          description: item.description || '', logoUrl: item.logoUrl || '', sourceType: item.sourceType || 'archive', osKind: item.osKind || (item.sourceType === 'iso' ? 'linux' : null),
          minDiskGb: Math.max(Number(item.minDiskGb) || 4, 4)
        }));
      const usableTemplates = templates.filter((item) => !item.blockedReason);
      if (!unavailableReason && usableTemplates.length === 0) unavailableReason = 'No approved container template is currently available';

      const maxMemoryMb = Math.floor(Number(cluster.max_memory_mb || 2048) / 1024) * 1024;
      if (!unavailableReason && maxMemoryMb < 1024) unavailableReason = 'Self-service RAM limit must allow at least 1 GB';
      // 1.5.146: "Only for me" in UPC: nodes with their bridges and the pool values as defaults for the form
      let custom = null;
      if (customAllowed && !unavailableReason) {
        const onlineNodes = await getOnlineNodes(cluster.url, apiToken).catch(() => []);
        const nodes = await Promise.all(onlineNodes.map(async item => ({
          node: item.node,
          freeMemMb: Math.round(Math.max(Number(item.maxMem || 0) - Number(item.usedMem || 0), 0) / 1048576),
          bridges: await getNodeBridges(cluster.url, apiToken, item.node).catch(() => [])
        })));
        custom = {
          nodes: nodes.sort((a, b) => a.node.localeCompare(b.node, undefined, { numeric: true })),
          bridge: cluster.bridge || 'vmbr0', gateway: cluster.gateway || '', prefix: Number(cluster.ip_prefix) || 24,
          dns: String(process.env.SELF_SERVICE_DNS_SERVERS || '1.1.1.1 1.0.0.1').trim(),
          isolation: !customFirewallOff,
          poolConfigured: !!(cluster.ip_start && cluster.ip_end && cluster.gateway) // 1.5.147: without a pool the form starts with a static IP
        };
      }
      return {
        clusterId: cluster.id, clusterName: cluster.name, allowTypes: templates.some((item) => item.sourceType === 'iso') ? 'ct,vm' : 'ct',
        available: !unavailableReason && firewallEnabled && usableTemplates.length > 0, unavailableReason,
        hasDefaultPassword: !!cluster.default_password_encrypted,
        maxCores: cluster.max_cores || 2, maxMemoryMb,
        maxDiskGb, templates, custom
      };
    }));
    res.json({ clusters: options, options });
  } catch (err) { next(err); }
});

router.get('/provisioning/jobs', async (req, res, next) => {
  try { res.json({ jobs: await listJobsForUser(req.user.id, Math.min(Number(req.query.limit) || 20, 50)) }); }
  catch (err) { next(err); }
});

router.get('/provisioning/jobs/:id', async (req, res, next) => {
  try {
    const job = await getProvisioningJob(req.params.id, req.user.id);
    if (!job) throw new AppError('Provisioning job not found', HTTP_STATUS.NOT_FOUND);
    res.json({ job });
  } catch (err) { next(err); }
});

// 1.5.67: IPAM – the user's own list of used IP addresses (IPAM=0 switches it off)
function ipamGuard(req, res, next) {
  if (!ipam.enabled()) return next(new AppError('Not found', HTTP_STATUS.NOT_FOUND));
  // 1.5.86: IP addresses only in the mode "Only for me"
  // 1.5.69: only when the account turned IP addresses on in its settings
  return getPortalMode()
    .then((mode) => (mode === 'personal' ? get('SELECT ipam_enabled FROM users WHERE id = ?', [req.user.id]) : { ipam_enabled: 0 }))
    .then((row) => next(Number(row?.ipam_enabled || 0) === 1 ? undefined : new AppError('IP addresses are switched off in your settings', HTTP_STATUS.NOT_FOUND)))
    .catch(next);
}
// live IPs of the user's servers as Proxmox reports them (empty map when Proxmox does not answer)
// 1.5.124: an address that comes from the list itself is not a live one, otherwise it would hide a new entry
const liveIpMap = (resources) => new Map(resources.map((item) => [String(item.id), item.ipSource === 'ipam' ? '' : (item.primaryIp || item.manualIp || '')]));
// 1.5.140: subnet, gateway, bridge and VLAN of the address of each server (from Proxmox, see proxmoxService)
const liveNetMap = (resources) => new Map(resources.map((item) => {
  const ip = item.ipSource === 'ipam' ? '' : (item.primaryIp || item.manualIp || '');
  const ips = Array.isArray(item.ips) ? item.ips : [];
  const hit = ips.find((entry) => entry.ipv4 === ip && entry.prefix !== '') || ips.find((entry) => entry.ipv4 === ip && (entry.gateway || entry.bridge));
  return [String(item.id), hit ? { prefix: hit.prefix, gateway: hit.gateway || '', bridge: hit.bridge || '', vlan: hit.vlan || '', source: hit.netSource || '' } : null];
}).filter(([, value]) => value));
async function ipamLiveBoth(userId) {
  try {
    const rows = await getResourceRowsForUser(userId);
    const resources = await enrichResources(rows);
    return { live: liveIpMap(resources), net: liveNetMap(resources) };
  } catch (_) {
    return { live: new Map(), net: new Map() };
  }
}
async function ipamLive(userId) {
  return (await ipamLiveBoth(userId)).live;
}
const ipamCanUse = (userId) => async (resourceId) => (await getResourceRowsForUser(userId, resourceId)).length > 0;
// 1.5.122: machines of the user (also those found in the cluster) are added to the list automatically
const ipamSynced = new Map(); // user id -> last sync (ms)
router.get('/ipam', ipamGuard, async (req, res, next) => {
  try {
    let live;
    let net;
    if (ipam.autoAddEnabled() && Date.now() - (ipamSynced.get(req.user.id) || 0) > 60000) {
      try {
        const rows = await getResourceRowsForUser(req.user.id);
        const resources = await enrichResources(rows);
        live = liveIpMap(resources);
        net = liveNetMap(resources);
        await ipam.syncResources(req.user.id, rows.map((row) => ({ id: row.id })), live);
        ipamSynced.set(req.user.id, Date.now());
      } catch (error) {
        console.warn('[ipam] automatic adding:', error.message);
      }
    }
    if (!live) ({ live, net } = await ipamLiveBoth(req.user.id));
    res.json({ entries: await ipam.list(req.user.id, { live, net }), autoAdd: ipam.autoAddEnabled(), networks: ipam.networksEnabled() });
  } catch (err) { next(err); }
});
router.post('/ipam', ipamGuard, async (req, res, next) => {
  try {
    const entry = await ipam.create(req.user.id, req.body || {}, { canUseResource: ipamCanUse(req.user.id), live: await ipamLive(req.user.id) });
    await logAudit(req, 'ipam.create', `ipam:${entry.id}`, entry.ip || entry.label || '');
    res.status(201).json({ entry });
  } catch (err) { next(err); }
});
router.put('/ipam/:id', ipamGuard, async (req, res, next) => {
  try {
    const entry = await ipam.update(req.user.id, Number(req.params.id), req.body || {}, { live: await ipamLive(req.user.id) });
    await logAudit(req, 'ipam.update', `ipam:${entry.id}`, entry.ip || entry.label || '');
    res.json({ entry });
  } catch (err) { next(err); }
});
router.delete('/ipam/:id', ipamGuard, async (req, res, next) => {
  try {
    await ipam.remove(req.user.id, Number(req.params.id));
    ipamSynced.delete(req.user.id);
    await logAudit(req, 'ipam.delete', `ipam:${req.params.id}`, '');
    res.json({ ok: true });
  } catch (err) { next(err); }
});

// 1.5.69: Racks (RACKS=0 switches them off; each account turns them on in its settings)
function racksGuard(req, res, next) {
  if (!racks.enabled()) return next(new AppError('Not found', HTTP_STATUS.NOT_FOUND));
  // 1.5.86: Racks only in the mode "Only for me"
  return getPortalMode()
    .then((mode) => (mode === 'personal' ? get('SELECT racks_enabled FROM users WHERE id = ?', [req.user.id]) : { racks_enabled: 0 }))
    .then((row) => next(Number(row?.racks_enabled || 0) === 1 ? undefined : new AppError('Racks are switched off in your settings', HTTP_STATUS.NOT_FOUND)))
    .catch(next);
}
router.get('/racks', racksGuard, async (req, res, next) => {
  try { res.json({ racks: await racks.list(req.user.id), components: racks.COMPONENTS }); } catch (err) { next(err); }
});
router.post('/racks', racksGuard, async (req, res, next) => {
  try {
    const rack = await racks.create(req.user.id, req.body || {});
    await logAudit(req, 'rack.create', `rack:${rack.id}`, rack.name);
    res.status(201).json({ rack });
  } catch (err) { next(err); }
});
router.put('/racks/:id', racksGuard, async (req, res, next) => {
  try { res.json({ rack: await racks.update(req.user.id, Number(req.params.id), req.body || {}) }); } catch (err) { next(err); }
});
router.delete('/racks/:id', racksGuard, async (req, res, next) => {
  try {
    await racks.remove(req.user.id, Number(req.params.id));
    await logAudit(req, 'rack.delete', `rack:${req.params.id}`, '');
    res.json({ ok: true });
  } catch (err) { next(err); }
});
// Devices that can be mapped onto components: own servers, their clusters and nodes;
// administrators also get every cluster with all its nodes.
router.get('/racks/devices', racksGuard, async (req, res, next) => {
  try {
    const rows = await getResourceRowsForUser(req.user.id);
    const resources = await enrichResources(rows).catch(() => []);
    const clusters = new Map();
    const nodes = new Map();
    for (const item of resources) {
      if (item.clusterId) clusters.set(String(item.clusterId), item.clusterName || `Cluster ${item.clusterId}`);
      if (item.clusterId && item.node) nodes.set(`${item.clusterId}:${item.node}`, { ref: `${item.clusterId}:${item.node}`, name: item.node, cluster: item.clusterName || '' });
    }
    if (req.user.role === 'admin') {
      const all_ = await all('SELECT id, name, url, api_token FROM proxmox_clusters ORDER BY name');
      await Promise.all(all_.map(async (cluster) => {
        clusters.set(String(cluster.id), cluster.name);
        try {
          const list = await Promise.race([
            getClusterNodes(cluster.url, decrypt(cluster.api_token)),
            new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 6000))
          ]);
          list.forEach((node) => nodes.set(`${cluster.id}:${node.node}`, { ref: `${cluster.id}:${node.node}`, name: node.node, cluster: cluster.name }));
        } catch (_) { /* cluster not reachable: its nodes are left out */ }
      }));
    }
    res.json({
      clusters: [...clusters].map(([ref, name]) => ({ ref, name })),
      nodes: [...nodes.values()].sort((a, b) => `${a.cluster}${a.name}`.localeCompare(`${b.cluster}${b.name}`, undefined, { numeric: true })),
      resources: resources.map((item) => ({ ref: String(item.id), name: item.name || `VMID ${item.containerId}`, type: item.type, node: item.node || '', ip: item.primaryIp || item.manualIp || '' }))
    });
  } catch (err) { next(err); }
});

router.post('/provisioning/create', async (req, res, next) => {
  try {
    const { clusterId, templateProfileId, hostname, cores, memoryMb, diskGb, rootPassword } = req.body;
    const cluster = await get('SELECT * FROM proxmox_clusters WHERE id = ? AND allow_provisioning = 1', [clusterId]);
    if (!cluster) throw new AppError('Cluster not found', HTTP_STATUS.NOT_FOUND);
    const cleanHostname = String(hostname || '').trim().toLowerCase();
    if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(cleanHostname)) throw new AppError('Hostname is invalid', HTTP_STATUS.BAD_REQUEST);
    const profile = await get('SELECT * FROM template_profiles WHERE id = ? AND cluster_id = ? AND enabled = 1 AND present = 1', [templateProfileId, cluster.id]);
    if (!profile) throw new AppError('Template is not allowed', HTTP_STATUS.BAD_REQUEST);
    // 1.3.166: a VM from an ISO gets its passwords in the OS installer.
    const isIsoVm = profile.source_type === 'iso';
    let password = rootPassword;
    if (isIsoVm) password = require('crypto').randomBytes(18).toString('base64url');
    if (!password && cluster.default_password_encrypted) password = decrypt(cluster.default_password_encrypted);
    if (!password || String(password).length < 8) throw new AppError('Root password must be at least 8 characters', HTTP_STATUS.BAD_REQUEST);
    const safeCores = Math.min(Math.max(parseInt(cores, 10) || 1, 1), cluster.max_cores || 2);
    const requestedMemoryMb = Number(memoryMb);
    const maxMemoryMb = Math.floor(Number(cluster.max_memory_mb || 2048) / 1024) * 1024;
    if (!Number.isInteger(requestedMemoryMb) || requestedMemoryMb < 1024 || requestedMemoryMb > maxMemoryMb || requestedMemoryMb % 1024 !== 0) {
      throw new AppError(`RAM must be a whole GB between 1 and ${Math.max(Math.floor(maxMemoryMb / 1024), 1)} GB`, HTTP_STATUS.BAD_REQUEST);
    }
    const safeMemory = requestedMemoryMb;
    // 1.4.0: Windows needs at least 4 GB RAM.
    if (isIsoVm && /^win/.test(String(profile.os_kind || '')) && safeMemory < 4096) {
      throw new AppError('Windows needs at least 4 GB RAM', HTTP_STATUS.BAD_REQUEST);
    }
    if (isIsoVm && profile.os_kind === 'driver') throw new AppError('Template is not allowed', HTTP_STATUS.BAD_REQUEST);
    const minTemplateDisk = Math.max(Number(profile.min_disk_gb) || 4, 4);
    const maxClusterDisk = Math.min(cluster.max_disk_gb || 20, 128);
    if (minTemplateDisk > maxClusterDisk) throw new AppError('Template disk size exceeds the portal limit', HTTP_STATUS.BAD_REQUEST);
    const safeDisk = Math.min(Math.max(parseInt(diskGb, 10) || minTemplateDisk, minTemplateDisk), maxClusterDisk);
    // 1.5.146: network, node, CT ID and features from the form, only for containers in "Only for me" (UPC)
    let custom = null;
    if (!isIsoVm && (req.body.network || req.body.features || req.body.vmid || req.body.node || req.body.onboot) && await customLxcAllowed()) {
      try { custom = normalizeCustomLxc(req.body); }
      catch (err) { throw new AppError(err.message, HTTP_STATUS.BAD_REQUEST); }
      const isolation = !(await require('../services/portalFirewallService').firewallOff());
      if (isolation && custom.mode === 'dhcp') throw new AppError('DHCP is not possible while the container firewall isolation is on (PERSONAL_FIREWALL=1).', HTTP_STATUS.BAD_REQUEST);
      if (isolation && (custom.dns || []).some(isPrivateIpv4)) throw new AppError('Private DNS servers are not possible while the container firewall isolation is on (PERSONAL_FIREWALL=1).', HTTP_STATUS.BAD_REQUEST);
      if (custom.vmid) {
        const reserved = (await all(`SELECT vmid FROM provisioned_machines WHERE cluster_id = ? UNION SELECT vmid FROM provisioning_jobs WHERE cluster_id = ? AND status IN ('queued','running') AND vmid IS NOT NULL`, [cluster.id, cluster.id])).map(r => r.vmid);
        const queuedSame = await vmidQueued(cluster.id, custom.vmid);
        if (queuedSame) throw new AppError(`CT ID ${custom.vmid} is already in use`, HTTP_STATUS.CONFLICT || 409);
        try { await checkChosenVmid(cluster.url, decrypt(cluster.api_token), custom.vmid, reserved); }
        catch (err) { throw new AppError(err.message, /already in use/.test(err.message) ? (HTTP_STATUS.CONFLICT || 409) : HTTP_STATUS.BAD_REQUEST); }
      }
      if (custom.node) {
        const online = await getOnlineNodes(cluster.url, decrypt(cluster.api_token)).catch(() => []);
        if (!online.some(item => item.node === custom.node)) throw new AppError(`Node ${custom.node} is not online`, HTTP_STATUS.BAD_REQUEST);
      }
    }
    // 1.5.147: the portal pool is optional in "Only for me" (UPC); without one a container needs a static IP or DHCP
    if (!isIsoVm && (!custom || custom.mode === 'pool') && !(cluster.ip_start && cluster.ip_end && cluster.gateway)) {
      throw new AppError('No IP pool is set for this cluster. Choose a static IP or DHCP, or set a pool under Self-Service.', HTTP_STATUS.BAD_REQUEST);
    }
    const job = await createJob({ userId: req.user.id, clusterId: cluster.id, templateProfileId: profile.id, hostname: cleanHostname, cores: safeCores, memoryMb: safeMemory, diskGb: safeDisk, rootPassword: password, custom });
    await logAudit(req, 'provisioning.queue', `job:${job.id}`, `${cleanHostname} · ${profile.display_name}`);
    res.status(HTTP_STATUS.ACCEPTED || 202).json({ message: 'Provisioning job queued', job });
  } catch (err) { next(err); }
});

// 1.5.27: "Server klonen" – full copy of one of the user's own self-service containers.
// New name, VMID and IP; same content, SSH keys and (unless a new one is given) root password.
// CLONE_SERVERS=0 switches it off.
function cloneServersEnabled() { return String(process.env.CLONE_SERVERS ?? '1').trim() !== '0'; }
router.post('/resources/:id/clone', async (req, res, next) => {
  try {
    if (!cloneServersEnabled()) throw new AppError('Cloning servers is switched off', HTTP_STATUS.FORBIDDEN);
    const target = await getAccessibleResource(req.user.id, req.params.id);
    const access = resourceAccessForRow(target.row, req.user.id);
    if (!target.row.provisioned_id || !access.isOwner) throw new AppError('Only the owner of a self-created server can clone it', HTTP_STATUS.FORBIDDEN);
    if (target.row.app_store_deployment_id) throw new AppError('Apps from the App Store cannot be cloned, install the app again instead', HTTP_STATUS.BAD_REQUEST);
    if (String(target.type || '').toLowerCase() !== 'lxc') throw new AppError('Only containers can be cloned', HTTP_STATUS.BAD_REQUEST);
    const cluster = await get('SELECT * FROM proxmox_clusters WHERE id = ? AND allow_provisioning = 1', [target.row.cluster_id]);
    if (!cluster) throw new AppError('Self-service is not enabled for this cluster', HTTP_STATUS.FORBIDDEN);
    const caps = await getClusterCapabilities(target.row.cluster_id, target.clusterUrl, target.apiToken);
    if (!caps.canProvision || !caps.canClone) throw new AppError('Cloning is not permitted for this cluster token', HTTP_STATUS.FORBIDDEN);

    const cleanHostname = String(req.body?.hostname || '').trim().toLowerCase();
    if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(cleanHostname)) throw new AppError('Hostname is invalid', HTTP_STATUS.BAD_REQUEST);
    const password = String(req.body?.rootPassword || '');
    if (password && password.length < 8) throw new AppError('Root password must be at least 8 characters', HTTP_STATUS.BAD_REQUEST);

    const liveResources = await getAllContainers(target.clusterUrl, target.apiToken);
    const live = liveResources.find((item) => String(item.vmid) === String(target.vmid)) || {};
    const diskNowGb = Math.max(Math.ceil(Number(live.maxdisk || 0) / (1024 ** 3)), 1);
    const maxCores = cluster.max_cores || 2;
    const maxMemoryMb = Math.floor(Number(cluster.max_memory_mb || 2048) / 1024) * 1024;
    const maxDiskGb = Math.min(cluster.max_disk_gb || 20, 128);
    if (diskNowGb > maxDiskGb) throw new AppError(`The disk of this server (${diskNowGb} GB) is larger than the self-service limit of ${maxDiskGb} GB`, HTTP_STATUS.BAD_REQUEST);
    const cores = Math.min(Math.max(parseInt(req.body?.cores, 10) || Number(live.maxcpu) || 1, 1), maxCores);
    const memoryMb = Number(req.body?.memoryMb);
    if (!Number.isInteger(memoryMb) || memoryMb < 1024 || memoryMb > maxMemoryMb || memoryMb % 1024 !== 0) {
      throw new AppError(`RAM must be a whole GB between 1 and ${Math.max(Math.floor(maxMemoryMb / 1024), 1)} GB`, HTTP_STATUS.BAD_REQUEST);
    }
    const diskGb = Math.min(Math.max(parseInt(req.body?.diskGb, 10) || diskNowGb, diskNowGb), maxDiskGb);

    // 1.5.147: "Only for me" (UPC): the copy can get its own IP (static or DHCP) instead of one from the pool
    let custom = null;
    if (req.body?.network && await customLxcAllowed()) {
      let parsed;
      try { parsed = normalizeCustomLxc({ network: req.body.network }); }
      catch (err) { throw new AppError(err.message, HTTP_STATUS.BAD_REQUEST); }
      if (parsed.mode !== 'pool') {
        const isolation = !(await require('../services/portalFirewallService').firewallOff());
        if (isolation && parsed.mode === 'dhcp') throw new AppError('DHCP is not possible while the container firewall isolation is on (PERSONAL_FIREWALL=1).', HTTP_STATUS.BAD_REQUEST);
        if (isolation && (parsed.dns || []).some(isPrivateIpv4)) throw new AppError('Private DNS servers are not possible while the container firewall isolation is on (PERSONAL_FIREWALL=1).', HTTP_STATUS.BAD_REQUEST);
        const { features, onboot, ...network } = parsed;
        // bridge and VLAN stay those of the original unless the form sends them
        custom = { ...network, keepSourceBridge: !String(req.body.network.bridge || '').trim() };
      }
    }
    if ((!custom || custom.mode === 'pool') && !(cluster.ip_start && cluster.ip_end && cluster.gateway)) {
      throw new AppError('No IP pool is set for this cluster. Choose a static IP or DHCP, or set a pool under Self-Service.', HTTP_STATUS.BAD_REQUEST);
    }

    const job = await createJob({
      userId: req.user.id, clusterId: cluster.id, templateProfileId: null, hostname: cleanHostname,
      cores, memoryMb, diskGb, rootPassword: password, cloneSourceResourceId: Number(target.row.id), custom
    });
    await logAudit(req, 'provisioning.clone', `resource:${target.row.id}`, `${target.name} -> ${cleanHostname}`);
    res.status(202).json({ message: 'Clone queued', job });
  } catch (err) { next(err); }
});

function stripCidr(ip) {
  return String(ip || '').split('/')[0].trim();
}

function ipToLong(ip) {
  const parts = String(ip || '').split('.').map(Number);
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

function longToIp(long) {
  return [(long >>> 24) & 255, (long >>> 16) & 255, (long >>> 8) & 255, long & 255].join('.');
}

function allocateIp(start, end, usedIps) {
  const from = ipToLong(start);
  const to = ipToLong(end);
  if (from === null || to === null || from > to) return null;

  for (let current = from; current <= to; current += 1) {
    const candidate = longToIp(current);
    if (!usedIps.has(candidate)) return candidate;
  }
  return null;
}

/* --------------------------------------------- LEGACY CONTAINER ROUTES -- */
async function getAssignedContainersFallback(userId) {
  const assignments = await all(`
    SELECT ca.*, pc.url, pc.api_token, pc.name as cluster_name
    FROM container_assignments ca
    JOIN proxmox_clusters pc ON ca.cluster_id = pc.id
    WHERE ca.assigned_to_type = 'user' AND ca.assigned_to_id = ?
  `, [userId]);

  const containers = [];
  for (const assignment of assignments) {
    try {
      const apiToken = decrypt(assignment.api_token);
      const allContainers = await getAllContainers(assignment.url, apiToken);
      const container = allContainers.find(item => String(item.vmid) === String(assignment.container_id));

      if (container) {
        const ips = await getContainerIps(assignment.url, apiToken, container.node, container.type, container.vmid);
        containers.push({
          id: container.vmid,
          name: container.name,
          containerId: String(container.vmid),
          type: container.type,
          status: container.status,
          node: container.node,
          cpu: container.cpu || 0,
          maxcpu: container.maxcpu || 0,
          mem: container.mem || 0,
          maxmem: container.maxmem || 0,
          disk: container.disk || 0,
          maxdisk: container.maxdisk || 0,
          ips,
          clusterId: assignment.cluster_id,
          clusterName: assignment.cluster_name,
          webUrl: ''
        });
      }
    } catch (error) {
      console.error(`Error fetching container ${assignment.container_id}:`, error.message);
    }
  }
  return containers;
}

router.get('/containers', async (req, res, next) => {
  try {
    const rows = await getResourceRowsForUser(req.user.id);
    if (rows.length > 0) {
      const resources = (await enrichResources(rows)).map(resource => ({ ...resource, adminUrl: '' }));
      res.json({ containers: resources });
      return;
    }
    const containers = await getAssignedContainersFallback(req.user.id);
    res.json({ containers });
  } catch (err) {
    next(err);
  }
});

/* ---------------------------------------------------------- PASSWORD ---- */
router.post('/change-password', async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (typeof currentPassword !== 'string' || !currentPassword || !newPassword) {
      throw new AppError('Current and new password required', HTTP_STATUS.BAD_REQUEST);
    }
    assertNewPassword(newPassword);

    const user = await get('SELECT * FROM users WHERE id = ?', [req.user.id]);
    if (!user) throw new AppError('User not found', HTTP_STATUS.NOT_FOUND);
    const passwordMatch = await bcryptjs.compare(currentPassword, user.password_hash);
    if (!passwordMatch) {
      throw new AppError('Current password is incorrect', HTTP_STATUS.UNAUTHORIZED);
    }

    const newPasswordHash = await bcryptjs.hash(newPassword, 12);
    await run('UPDATE users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [newPasswordHash, req.user.id]);
    // 1.4.197: like /auth/change-password, all other devices are signed out.
    await revokeUserSessions(req.user.id, { exceptSid: req.user.sid });

    await logAudit(req, 'password.change', `user:${req.user.id}`);
    res.json({ message: 'Password changed successfully' });
  } catch (err) {
    next(err);
  }
});


/* ------------------------------------------------ HERMES CHAT (1.3.146) */
// Only for users an administrator explicitly enabled (default off). The chat
// uses the same Hermes Agent as administrators, with user-scoped instructions.
async function hermesUserGuard(req) {
  const { getHermesConfig } = require('../services/hermesService');
  const row = await get('SELECT id, name, email, role, COALESCE(hermes_chat_enabled, 0) AS hermes_chat_enabled, COALESCE(hermes_apps_manage, 0) AS hermes_apps_manage FROM users WHERE id = ?', [req.user.id]);
  if (!row || Number(row.hermes_chat_enabled) !== 1) throw new AppError('The chat is not enabled for your account', HTTP_STATUS.FORBIDDEN);
  const config = await getHermesConfig();
  if (!config.enabled || !config.apiUrl || !config.apiKey) throw new AppError('The chat is currently not available', HTTP_STATUS.CONFLICT);
  return { userContext: { id: row.id, name: row.name, email: row.email, appsManage: Number(row.hermes_apps_manage) === 1 }, config };
}

router.get('/hermes/status', async (req, res, next) => {
  try {
    const result = await hermesUserGuard(req).catch(() => null);
    res.json({ enabled: !!result, name: result?.config?.name || 'Orion' });
  } catch (err) { next(err); }
});

require('../services/hermesChatRoutes').registerHermesChatRoutes(router, { guard: hermesUserGuard, auditPrefix: 'hermes.user_chat' });


/* ------------------------------------------------------ SSH KEYS ---- */
// 1.4.171: users store public keys; new containers get them, existing machines on request.
const sshKeyService = require('../services/sshKeyService');
const keyError = (err) => (err.statusCode && !(err instanceof AppError) ? new AppError(err.message, err.statusCode) : err);

router.get('/ssh-keys', async (req, res, next) => {
  try { res.json({ keys: await sshKeyService.listKeys(req.user.id) }); } catch (err) { next(keyError(err)); }
});
router.post('/ssh-keys', async (req, res, next) => {
  try {
    const key = await sshKeyService.addKey(req.user.id, { name: req.body?.name, publicKey: req.body?.publicKey, autoAdd: req.body?.autoAdd !== false });
    try { await logAudit(req, 'user.ssh_key.add', `user:${req.user.id}`, `${key.name} ${key.fingerprint}`); } catch (_) { /* best effort */ }
    res.status(HTTP_STATUS.CREATED).json({ key });
  } catch (err) { next(keyError(err)); }
});
router.put('/ssh-keys/:keyId', async (req, res, next) => {
  try {
    const key = await sshKeyService.updateKey(req.user.id, Number(req.params.keyId), { name: req.body?.name, autoAdd: req.body?.autoAdd });
    res.json({ key });
  } catch (err) { next(keyError(err)); }
});
router.delete('/ssh-keys/:keyId', async (req, res, next) => {
  try {
    await sshKeyService.deleteKey(req.user.id, Number(req.params.keyId));
    try { await logAudit(req, 'user.ssh_key.delete', `user:${req.user.id}`, `key:${req.params.keyId}`); } catch (_) { /* best effort */ }
    res.json({ ok: true });
  } catch (err) { next(keyError(err)); }
});
// 1.4.172: SSH from outside = a Public Access TCP endpoint to port 22 of the machine.
function sshEndpointOf(publications = []) {
  const item = publications.find((publication) => publication.protocol === 'tcp' && Number(publication.targetPort) === 22);
  if (!item) return null;
  let host = '';
  try { host = new URL(String(item.publicUrl).replace(/^tcp:/, 'http:')).hostname; } catch (_) { host = ''; }
  return { id: item.id, host, port: Number(item.publicPort) || null, publicUrl: item.publicUrl, status: item.status };
}

/** Creates the SSH endpoint when the machine has none yet. Never throws; returns { endpoint } or { reason }. */
async function ensureSshPublication(req, resourceId) {
  let resource;
  try {
    resource = await getOwnedPublishableResource(req.user.id, resourceId, { requireClusterPublishing: true });
  } catch (err) {
    return { reason: err.message || 'Public Access is not available for this machine' };
  }
  const existing = sshEndpointOf(resource.publications || []);
  if (existing) return { endpoint: existing, created: false };
  try {
    const config = await getPangolinConfig(resource.clusterId);
    if (!config.enabled) return { reason: 'Public Access is not set up for this cluster' };
    if (!config.tcpEnabled) return { reason: 'TCP endpoints are switched off by the administrator' };
    const taken = new Set((await all("SELECT public_port FROM resource_publications WHERE protocol = 'tcp' AND public_port IS NOT NULL")).map((row) => Number(row.public_port)));
    let pangolinTaken = new Set();
    try { pangolinTaken = await pangolinUsedRawPorts(config); } catch (_) { pangolinTaken = new Set(); }
    // prefer ports ending in 22 (20022, 20122, ...), then any free port of the allowed ranges
    const ranges = parsePortPolicy(config.allowedTcpPorts).map((range) => ({ start: Math.max(range.start, 20000), end: Math.min(range.end, 26000) })).filter((range) => range.start <= range.end);
    const free = (port) => !taken.has(port) && !pangolinTaken.has(`tcp:${port}`);
    const candidates = [];
    for (const range of ranges) for (let port = range.start; port <= range.end && candidates.length < 400; port += 1) if (free(port)) candidates.push(port);
    candidates.sort((a, b) => (a % 100 === 22 ? 0 : 1) - (b % 100 === 22 ? 0 : 1) || a - b);
    if (!candidates.length) return { reason: 'No free TCP port is left in the allowed ranges' };
    const base = String(resource.name || 'server').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'server';
    let lastError = null;
    for (const publicPort of candidates.slice(0, 3)) {
      try {
        // eslint-disable-next-line no-await-in-loop
        const publication = await createResourcePublication(req, resource, config, { protocol: 'tcp', targetPort: 22, publicPort, subdomain: `ssh-${base}`.slice(0, 63).replace(/-+$/, ''), targetMethod: '', healthCheck: true, domainId: '' });
        return { endpoint: sshEndpointOf([publication]), created: true };
      } catch (err) {
        lastError = err;
        if (!/port|in use|conflict|exists/i.test(String(err.message || ''))) break;
      }
    }
    return { reason: lastError?.message || 'The SSH endpoint could not be created' };
  } catch (err) {
    return { reason: err.message || 'The SSH endpoint could not be created' };
  }
}

/**
 * 1.5.124: the counterpart of ensureSshPublication. When the last key is off the machine, the endpoint that came
 * with the key goes too (recognised by the address "ssh-..."). Endpoints made by hand with another address stay.
 * SSH_KEY_REMOVE_ENDPOINT=0 keeps every endpoint. Never throws; returns { removed, kept, reason }.
 */
async function removeSshPublication(req, resourceId) {
  if (String(process.env.SSH_KEY_REMOVE_ENDPOINT ?? '1').trim() === '0') return {};
  try {
    if (await sshKeyService.countResourceKeys(resourceId)) return {};
    const rows = (await all("SELECT * FROM resource_publications WHERE resource_id = ? AND protocol = 'tcp' AND target_port = 22", [resourceId]));
    if (!rows.length) return {};
    const automatic = rows.filter((row) => (sshEndpointOf([mapPublicationRow(row)])?.host || '').startsWith('ssh-'));
    if (!automatic.length) return { kept: true };
    const resource = await getOwnedResourceWithoutIpRequirement(req.user.id, resourceId);
    for (const row of automatic) {
      // eslint-disable-next-line no-await-in-loop
      await deleteResourcePublication(req, resource, row);
    }
    return { removed: true, kept: automatic.length < rows.length };
  } catch (err) {
    return { reason: err.message || 'The SSH endpoint could not be removed' };
  }
}

router.get('/resources/:id/ssh-keys', async (req, res, next) => {
  try {
    await getAccessibleResource(req.user.id, req.params.id);
    const publications = (await all('SELECT * FROM resource_publications WHERE resource_id = ?', [Number(req.params.id)])).map(mapPublicationRow);
    res.json({ keys: await sshKeyService.keysForResource(req.user.id, Number(req.params.id)), sshEndpoint: sshEndpointOf(publications) });
  } catch (err) { next(keyError(err)); }
});
router.post('/resources/:id/ssh-keys/:keyId', async (req, res, next) => {
  try {
    const action = req.body?.action === 'remove' ? 'remove' : 'add';
    const result = await sshKeyService.applyKey(taskService.runScriptNow, req.user.id, Number(req.params.id), Number(req.params.keyId), { action, loginUser: req.body?.loginUser || '' });
    try { await logAudit(req, action === 'add' ? 'resource.ssh_key.add' : 'resource.ssh_key.remove', `resource:${req.params.id}`, `key:${req.params.keyId} user:${result.loginUser} via ${result.method}`); } catch (_) { /* best effort */ }
    // 1.4.172: a key on the machine = SSH from outside, so the TCP endpoint to port 22 comes with it
    const ssh = action === 'add' && !result.noSshServer ? await ensureSshPublication(req, Number(req.params.id)) : {};
    const cleanup = action === 'remove' ? await removeSshPublication(req, Number(req.params.id)) : {};
    res.json({ ...result, sshEndpoint: ssh.endpoint || null, sshEndpointCreated: !!ssh.created, sshEndpointReason: ssh.reason || cleanup.reason || '', sshEndpointRemoved: !!cleanup.removed, sshEndpointKept: !!cleanup.kept });
  } catch (err) { next(keyError(err)); }
});

module.exports = router;
