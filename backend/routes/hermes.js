const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { getDatabase, get, run, all } = require('../config/database');
const { HTTP_STATUS } = require('../config/constants');
const { AppError } = require('../middleware/errorHandler');
const { decrypt } = require('../services/cryptoService');
const { logAudit } = require('../services/auditService');
const { getHermesConfig } = require('../services/hermesService');
const { executeSshCommand } = require('../services/consoleService');
const {
  getAllContainers,
  getContainerDetails,
  getVmTasks,
  getTaskLog,
  powerAction,
  resizeSelfServiceLxc,
  getResourceAutostart,
  setResourceAutostart,
  POWER_ACTIONS
} = require('../services/proxmoxService');
const {
  getResourceBackupState,
  createSnapshot,
  restoreSnapshot,
  runBackup,
  removeSnapshot,
  removeBackup,
  restoreBackup
} = require('../services/backupService');
const { listShareRoles, roleDefinition } = require('../services/resourceShareService');
const { syncResourceAccessGrants } = require('../services/resourceAccessService');
const { sendEmail } = require('../services/emailService');
const { serviceShareTemplate, serviceOwnershipTransferTemplate } = require('../services/emailTemplates');
const {
  getPangolinConfig,
  createPublication,
  updatePublication,
  deletePublication
} = require('../services/pangolinService');
const { buildPangolinResourceName } = require('../utils/pangolinResourceName');
const appStore = require('../services/appStoreService');
const appTests = require('../services/hermesAppTestService');
const presence = require('../services/presenceService'); // 1.5.158

// Logos are binary data URLs; Hermes gets the portal logo URL instead.
// Fields with their own permission are removed from general app writes unless
// that permission is granted.
function guardedAppBody(req) {
  const body = { ...(req.body || {}) };
  const p = req.hermes?.permissions || {};
  if (!p.appsVerify) delete body.verified;
  if (!p.appsFileManager) { delete body.fileManagerEnabled; delete body.fileManagerPath; }
  return body;
}

function hermesApp(app) {
  if (!app) return app;
  const { icon, ...rest } = app;
  return rest;
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ''), 'utf8');
  const right = Buffer.from(String(b || ''), 'utf8');
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

router.use(async (req, res, next) => {
  try {
    const config = await getHermesConfig();
    const match = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
    const token = match?.[1]?.trim() || '';
    if (!config.enabled || !config.portalToken || !safeEqual(token, config.portalToken)) {
      return res.status(401).json({ error: 'Unauthorized', message: 'Invalid Hermes Portal token' });
    }
    req.hermes = config;
    req.user = { id: null, email: 'hermes-agent', role: 'agent', name: config.name || 'Orion' };
    next();
  } catch (err) {
    next(err);
  }
});

function requirePermission(permission) {
  return (req, res, next) => {
    if (!req.hermes?.permissions?.[permission]) {
      return res.status(403).json({ error: 'Forbidden', message: `Hermes permission ${permission} is disabled` });
    }
    next();
  };
}

function requireAnyPermission(...permissions) {
  return (req, res, next) => {
    if (!permissions.some((permission) => req.hermes?.permissions?.[permission])) {
      return res.status(403).json({ error: 'Forbidden', message: `Hermes requires one of: ${permissions.join(', ')}` });
    }
    next();
  };
}

function numericId(value, label = 'ID') {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new AppError(`${label} is invalid`, HTTP_STATUS.BAD_REQUEST);
  return id;
}

async function getHermesResource(resourceId, { live = false } = {}) {
  const id = numericId(resourceId, 'Service ID');
  const row = await get(`
    SELECT r.*, pc.name AS cluster_name, pc.url AS cluster_url, pc.api_token,
           COALESCE(pc.allow_publishing,1) AS allow_publishing,
           COALESCE(pc.allow_backups,0) AS allow_backups,
           COALESCE(pc.max_cores,2) AS max_cores,
           COALESCE(pc.max_memory_mb,2048) AS max_memory_mb,
           COALESCE(pc.max_disk_gb,20) AS max_disk_gb,
           pm.id AS provisioned_id, pm.user_id AS provisioned_user_id,
           pm.ip AS provisioned_ip, pm.vmid AS provisioned_vmid,
           u.name AS user_name, u.email AS user_email
    FROM resources r
    JOIN proxmox_clusters pc ON pc.id = r.cluster_id
    LEFT JOIN provisioned_machines pm
      ON pm.cluster_id = r.cluster_id AND CAST(pm.vmid AS TEXT) = CAST(r.container_id AS TEXT)
    LEFT JOIN users u ON u.id = r.user_id
    WHERE r.id = ?
  `, [id]);
  if (!row) throw new AppError('Service not found', HTTP_STATUS.NOT_FOUND);

  const result = {
    row,
    id: row.id,
    name: row.name || `Service ${row.container_id}`,
    clusterUrl: row.cluster_url,
    apiToken: decrypt(row.api_token),
    selfService: !!row.provisioned_id,
    ownerId: row.provisioned_user_id || row.user_id,
    primaryIp: String(row.provisioned_ip || row.manual_ip || '').split('/')[0].trim()
  };
  if (!live) return result;

  const resources = await getAllContainers(result.clusterUrl, result.apiToken);
  const current = resources.find((item) => String(item.vmid) === String(row.container_id));
  if (!current) throw new AppError('Selected Proxmox resource was not found', HTTP_STATUS.NOT_FOUND);
  return { ...result, live: current, node: current.node, type: current.type, vmid: current.vmid, status: current.status || 'unknown' };
}

function selfServiceLimits(row) {
  return {
    maxCores: Math.max(Number(row?.max_cores || 2), 1),
    maxMemoryMb: Math.max(Number(row?.max_memory_mb || 2048), 1024),
    maxDiskGb: Math.min(Math.max(Number(row?.max_disk_gb || 20), 4), 128)
  };
}

async function assertSelfService(resource) {
  if (!resource?.selfService) throw new AppError('This action is available for Self-service services only', HTTP_STATUS.BAD_REQUEST);
  return resource;
}

async function sendShareMail({ recipient, owner, resource, role }) {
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

async function sendTransferMail({ recipient, previousOwner, newOwner, resource, recipientKind }) {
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

function normalizePublishingProtocol(value) {
  const protocol = String(value || 'http').trim().toLowerCase();
  if (!['http', 'tcp', 'udp'].includes(protocol)) throw new AppError('Protocol must be http, tcp or udp', HTTP_STATUS.BAD_REQUEST);
  return protocol;
}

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
  return { protocol, targetPort, publicPort, subdomain, targetMethod };
}

async function assertPublicationSlotAvailable(input, publicationId = null, clusterId = null) {
  if (input.protocol === 'http') {
    const collision = await get(`
      SELECT rp.id FROM resource_publications rp
      JOIN resources r ON r.id = rp.resource_id
      WHERE rp.protocol = 'http' AND rp.subdomain = ?
        AND (? IS NULL OR rp.id != ?)
        AND (? IS NULL OR r.cluster_id = ?)
    `, [input.subdomain, publicationId, publicationId, clusterId, clusterId]);
    if (collision) throw new AppError('This subdomain is already in use on this cluster', HTTP_STATUS.CONFLICT);
    return;
  }
  const collision = await get(`
    SELECT rp.id FROM resource_publications rp
    JOIN resources r ON r.id = rp.resource_id
    WHERE rp.protocol = ? AND rp.public_port = ?
      AND (? IS NULL OR rp.id != ?)
      AND (? IS NULL OR r.cluster_id = ?)
  `, [input.protocol, input.publicPort, publicationId, publicationId, clusterId, clusterId]);
  if (collision) throw new AppError(`This ${input.protocol.toUpperCase()} public port is already in use on this cluster`, HTTP_STATUS.CONFLICT);
}

async function syncPrimaryPublicationUrl(resourceId) {
  // 1.4.67: same rule as the user routes (primary website, setup page while pending).
  await appStore.syncPrimaryUrl(resourceId);
}

function publicationDisplayName(resource, input) {
  return buildPangolinResourceName({
    userName: resource.row.user_name,
    userEmail: resource.row.user_email,
    userId: resource.row.user_id,
    containerName: resource.name,
    containerId: resource.row.container_id,
    protocol: input.protocol,
    targetPort: input.targetPort,
    publicPort: input.publicPort
  });
}

router.get('/capabilities', (req, res) => {
  const p = req.hermes.permissions || {};
  const endpoints = [];
  const add = (enabled, ...items) => { if (enabled) endpoints.push(...items); };

  add(p.overviewRead, { method: 'GET', path: '/context', capability: 'overviewRead' });
  add(p.servicesRead, { method: 'GET', path: '/services', capability: 'servicesRead' });
  add(p.clustersRead, { method: 'GET', path: '/clusters', capability: 'clustersRead' });
  add(p.serviceLogsRead,
    { method: 'GET', path: '/services/:id/tasks?limit=50', capability: 'serviceLogsRead' },
    { method: 'GET', path: '/services/:id/tasks/:upid/log', capability: 'serviceLogsRead' });
  add(p.servicePower, { method: 'POST', path: '/services/:id/power', capability: 'servicePower', body: { action: 'restart' } });
  add(p.serviceResize, { method: 'PUT', path: '/services/:id/resize', capability: 'serviceResize', body: { cores: 4, memoryGb: 8, diskGb: 50 }, note: 'Self-service LXC only; values can only increase and remain inside cluster Self-service limits.' });
  add(p.serviceAutostart,
    { method: 'GET', path: '/services/:id/autostart', capability: 'serviceAutostart' },
    { method: 'PUT', path: '/services/:id/autostart', capability: 'serviceAutostart', body: { enabled: true } });
  add(p.sharingRead, { method: 'GET', path: '/services/:id/shares', capability: 'sharingRead' });
  add(p.sharingManage,
    { method: 'POST', path: '/services/:id/shares', capability: 'sharingManage', body: { userId: 2, role: 'viewer' } },
    { method: 'PUT', path: '/services/:id/shares/:shareId', capability: 'sharingManage', body: { role: 'operator' } },
    { method: 'DELETE', path: '/services/:id/shares/:shareId', capability: 'sharingManage' });
  add(p.ownershipTransfer, { method: 'POST', path: '/services/:id/transfer', capability: 'ownershipTransfer', body: { userId: 2 }, note: 'Transfers full ownership; previous owner loses access.' });
  add(p.backupsRead, { method: 'GET', path: '/services/:id/backups', capability: 'backupsRead' });
  add(p.backupsManage,
    { method: 'POST', path: '/services/:id/backups/run', capability: 'backupsManage' },
    { method: 'POST', path: '/services/:id/snapshots', capability: 'backupsManage' },
    { method: 'DELETE', path: '/services/:id/backups', capability: 'backupsManage', body: { volid: 'storage:backup/vzdump-lxc-100.tar.zst' } },
    { method: 'DELETE', path: '/services/:id/snapshots/:name', capability: 'backupsManage' });
  add(p.backupsRestore,
    { method: 'POST', path: '/services/:id/backups/restore', capability: 'backupsRestore', body: { volid: 'storage:backup/vzdump-lxc-100.tar.zst' } },
    { method: 'POST', path: '/services/:id/snapshots/:name/restore', capability: 'backupsRestore' });
  add(p.publicAccessRead, { method: 'GET', path: '/services/:id/public-access', capability: 'publicAccessRead' });
  add(p.publicAccessManage,
    { method: 'POST', path: '/services/:id/public-access', capability: 'publicAccessManage', body: { protocol: 'http', subdomain: 'app', targetPort: 8080 } },
    { method: 'PUT', path: '/services/:id/public-access/:publicationId', capability: 'publicAccessManage' },
    { method: 'DELETE', path: '/services/:id/public-access/:publicationId', capability: 'publicAccessManage' });
  add(p.logsRead, { method: 'GET', path: '/logs?limit=100', capability: 'logsRead' });
  add(p.activityRead && presence.switchedOn(), { method: 'GET', path: '/activity', capability: 'activityRead', note: 'Users with an open portal tab right now: active (click or key press in the last minutes) or idle, the page they have open (view, tab, resourceName), since when, devices and their last audit action of the last 30 minutes. lastSeen: last request per user id. Read only; enabled is false in "Only for me" or when the portal switched it off.' });
  add(p.credentialsMetadataRead || p.credentialsRead, { method: 'GET', path: '/credentials', capability: p.credentialsRead ? 'credentialsRead' : 'credentialsMetadataRead', note: p.credentialsRead ? 'Secret values are included for administrator-managed credentials only.' : 'Only metadata is returned; secret values are hidden.' });
  add(p.sshAccess, { method: 'POST', path: '/services/:id/ssh', capability: 'sshAccess', body: { command: 'uptime' }, note: 'Only administrator-accessible SSH credentials are used.' });
  add(p.appsRead,
    { method: 'GET', path: '/apps', capability: 'appsRead', note: 'App Store catalog including disabled apps, recipes, variables, ports and credentials templates.' },
    { method: 'GET', path: '/apps/:id', capability: 'appsRead' },
    { method: 'GET', path: '/apps/settings', capability: 'appsRead' },
    { method: 'GET', path: '/apps/deployments?limit=50', capability: 'appsRead' });
  add(p.appsManage,
    { method: 'POST', path: '/apps', capability: 'appsManage', body: { slug: 'uptime-kuma', name: 'Uptime Kuma', category: 'Monitoring', summaryEn: 'Self-hosted monitoring', composeYaml: 'services:\n  app:\n    image: louislam/uptime-kuma:1\n    restart: unless-stopped\n    ports:\n      - "3001:3001"\n    volumes:\n      - ./data:/app/data\n', ports: [{ key: 'WEB', name: 'Web UI', protocol: 'http', targetPort: 3001, primary: true }], variables: [], credentials: [], enabled: false }, note: 'New apps start disabled unless enabled is true. Optional outputs: [{ key, labelEn, labelDe, pattern (regex with one capture group), secret }] read values such as admin keys from the app log after installation. Every enabled app needs a logo: pass logoUrl (direct image URL, downloaded and stored by the portal) or websiteUrl (logo is discovered automatically). Variables of type secret are generated per installation: { key, type: \'secret\', length (16-128, default 24), format: alnum (default) | hex (exactly length hex chars, like openssl rand -hex; length 64 = openssl rand -hex 32) | base64 } – use format hex when the app requires a hex key (e.g. Outline SECRET_KEY and UTILS_SECRET: hex, length 64). Placeholders use {{KEY}}; built-ins: HOSTNAME, CONTAINER_IP, APP_DIR, APP_SLUG, PUBLIC_URL, PUBLIC_HOST, TZ, URL_<PORT>, HOST_<PORT>, PUBLIC_PORT_<PORT>, MEMORY_MB (container RAM in MB), JAVA_MEMORY (Java heap such as 3072M = container RAM minus 25 %, at least 1 GB reserve – use it for Minecraft MEMORY / -Xmx instead of a fixed value; it follows a RAM resize automatically), JAVA_MEMORY_MB. Optional readiness check (when the installed app counts as ready, e.g. game servers that still download modpacks after the containers started): readiness: { type, value, timeoutMinutes }. type: auto (default – Docker healthcheck, else all app ports listening inside the containers, else no new log lines for 60 s), healthcheck, port (value = TCP/UDP port), log (value = text that appears in the app log when ready, e.g. "Done (" for Minecraft), command (value = shell command in the app folder that exits 0 when ready, max 300 chars), none. timeoutMinutes 1–360 (default 30): afterwards the app is shown as not answering yet and the portal keeps checking. Optional failureText (one line, max 120 chars): log text that means the start failed, e.g. \"Failed to create Steamworks\"; built-in crash patterns (supervisord FATAL, Minecraft crash report, restart loops) are always detected and shown as start failed. Set readiness whenever the app has a reliable ready signal. Optional Game Console for game servers: gameConsole: { enabled: true, command } – one line (max 250 chars) that runs in the app folder after the console login and opens the game console, e.g. "docker compose exec mc rcon-cli" for itzg/minecraft-server or "docker compose attach <service>" for servers with tty and stdin_open (leave with Ctrl+P Ctrl+Q). Users then see "Game Console" in the app menu.' },
    { method: 'PUT', path: '/apps/:id', capability: 'appsManage', note: 'Partial updates are merged with the stored recipe. Send logoUrl to replace the logo.' },
    { method: 'PUT', path: '/apps/:id/enabled', capability: 'appsManage', body: { enabled: true } },
    { method: 'DELETE', path: '/apps/:id', capability: 'appsManage', note: 'Removes the catalog entry only; installed services are not touched.' });
  add(p.appsRead,
    { method: 'GET', path: '/custom-apps?userId=', capability: 'appsRead', note: 'Custom apps (a user\'s own Docker Compose file, not in the catalog). Filter by userId.' },
    { method: 'GET', path: '/custom-apps/:id', capability: 'appsRead', note: 'Returns composeYaml, envTemplate (may contain passwords – never show them unless asked), webPort, publishWeb, status.' });
  add(p.appsManage,
    { method: 'POST', path: '/custom-apps', capability: 'appsManage', body: { userId: 0, name: 'My app', hostname: 'my-app', clusterId: 0, cores: 1, memoryMb: 2048, diskGb: 10, composeYaml: 'services:\n  web:\n    image: nginx:1.27\n    restart: unless-stopped\n    ports:\n      - "8080:80"\n', envTemplate: '', webPort: 8080, publishWeb: true, websiteUrl: 'https://nginx.org', logoUrl: '' }, note: 'websiteUrl and logoUrl (direct image URL) are optional – without logoUrl the logo is discovered from the website. Creates a Debian container for the user, installs Docker and runs the compose file in /opt/custom-<name>. Published host ports are detected from ports:. webPort (optional) is the host port of the web UI; with publishWeb it gets a Public Access subdomain. clusterId: an App Store cluster (GET /apps/settings). Docker Compose ${VAR} syntax works with envTemplate (KEY=value lines).' },
    { method: 'PUT', path: '/custom-apps/:id', capability: 'appsManage', body: { composeYaml: '...', envTemplate: '', webPort: 8080, publishWeb: true }, note: 'Saves and applies the changed file right away (compose up -d --remove-orphans); a failed custom app is installed again. Omitted fields stay unchanged.' });
  add(p.appsFileManager,
    { method: 'PUT', path: '/apps/:id/file-manager', capability: 'appsFileManager', body: { enabled: true, path: 'data/mods' }, note: 'Enable or disable the user file manager for an app. path is relative to /opt/<slug> or absolute; empty = app folder.' });
  add(p.appsVerify,
    { method: 'PUT', path: '/apps/:id/verified', capability: 'appsVerify', body: { verified: true }, note: 'Mark an app as tested & approved (badge in the catalog).' });
  // 1.5.15: test installations, logs and repair commands.
  const testsOn = appTests.featureEnabled();
  add(p.appsLogsRead,
    { method: 'GET', path: '/apps/deployments/:id', capability: 'appsLogsRead', note: 'One installation with all installation events including technical messages (errors, last log lines). Works for every installation.' },
    { method: 'GET', path: '/apps/deployments/:id/logs?tail=200', capability: 'appsLogsRead', note: 'docker compose ps and docker compose logs of the installation (tail 20 to 1000 lines). Read only, works for every installation with a container.' });
  add(p.appsTest && testsOn,
    { method: 'GET', path: '/apps/tests', capability: 'appsTest', note: 'Your test installations, the limit (max) and after how many hours they are removed automatically (ttlHours, 0 = never).' },
    { method: 'POST', path: '/apps/:id/test', capability: 'appsTest', body: { clusterId: null, cores: null, memoryMb: null, diskGb: null, values: {} }, note: 'Installs the app (also a disabled one) as a test installation for the test user the administrator selected. All body fields are optional; defaults of the app are used. values: answers for the app variables (secrets are generated). Returns the deployment; poll GET /apps/deployments/:id until status is ready or failed. Test containers carry the Proxmox tag app-test and are not billed.' },
    { method: 'POST', path: '/apps/deployments/:id/retry', capability: 'appsTest', note: 'Test installations only, status failed: runs the installation steps again with the stored recipe of that installation.' },
    { method: 'POST', path: '/apps/deployments/:id/cancel', capability: 'appsTest', note: 'Test installations only, while running.' },
    { method: 'DELETE', path: '/apps/deployments/:id', capability: 'appsTest', note: 'Test installations only: deletes the test container on Proxmox, its Public Access and the entry. Always delete a test installation when you are done.' });
  add(p.appsRepairProduction,
    { method: 'POST', path: '/apps/deployments/:id/relink', capability: 'appsRepairProduction', body: { vmid: null, republish: false }, note: 'When GET /apps/deployments/:id shows orphaned: true (the server entry was removed while the container still runs): links the installation to its container again and recreates the service entry if needed (vmid optional, taken from the installation). republish: true also creates the Public Access of the recipe again. The container is not changed. Afterwards the service appears in GET /services again. Refused with 409 when the guest of that VMID was not created for the app (no app-store tag and another name, or a VM): the VMID was reused; never pass force: true without the administrator.' },
    { method: 'GET', path: '/apps/link-warnings', capability: 'appsRepairProduction', note: 'Stale App Store links: kind vmid_reused (the container ID of an app now belongs to another guest; UPC already removed the link) or container_gone (the app container no longer exists in Proxmox). Each entry has resource (id, vmid, name, guestName, guestType, ip), deployment (id, appName, createdBy, createdAt), owner and creation (manual, app-store, self-service). ?check=1 checks again first.' },
    { method: 'POST', path: '/apps/link-warnings/:id/resolve', capability: 'appsRepairProduction', body: { action: 'keep' }, note: 'Only after the administrator agreed. action: keep (vmid_reused: the entry stays as a normal server of its owner), remove (removes the old server entry and the installation entry from UPC, the Proxmox guest is not touched), relink (vmid_reused: undo, the guest is the app after all), dismiss.' },
    { method: 'GET', path: '/apps/deployments/:id/settings', capability: 'appsRepairProduction', note: 'Values of an installation of a user (secrets hidden).' },
    { method: 'PUT', path: '/apps/deployments/:id/settings', capability: 'appsRepairProduction', body: { values: { ADMIN_URL: 'https://example.com/admin' } }, note: 'Changes values of an installation of a user and applies them: compose file and .env are written again and the app is restarted. Generated secrets cannot be changed. Poll GET /apps/deployments/:id (updateStatus).' },
    { method: 'POST', path: '/apps/deployments/:id/exec', capability: 'appsRepairProduction', body: { command: '$DC ps -a', timeoutSeconds: 120 }, note: 'Also for installations of users (live data!). Runs as root in /opt/<slug>. Use read-only commands first; restart with "$DC up -d" or "$DC restart". Every command is written to the audit log.' });
  add(p.appsManage,
    { method: 'POST', path: '/apps/deployments/:id/restore-app', capability: 'appsManage', note: 'When GET /apps/deployments/:id shows appMissing: true: creates the deleted catalog entry again from the recipe the installation was made with (disabled) and links all installations of that slug to it.' });
  add(p.appsRepair && testsOn,
    { method: 'POST', path: '/apps/deployments/:id/exec', capability: 'appsRepair', body: { command: '$DC ps -a', timeoutSeconds: 120 }, note: 'Test installations only. Runs a shell command as root inside the test container in the app folder /opt/<slug> (docker-compose.yml and .env are there). $DC is docker compose. Max 1500 characters, timeout 5 to 600 s. Use it to find the cause; then fix the recipe with PUT /apps/:id, delete the test installation and start a new test. Changes made inside a test container are lost and never reach users.' });

  res.json({
    agent: req.hermes.name,
    permissions: p,
    endpoints,
    rules: [
      'Use only endpoints listed in this response.',
      'Start with read-only inspection before a change.',
      'Ownership transfers, restores, secret access and system updates require an explicit administrator request even when the capability is enabled.',
      'Do not expose bearer tokens or stored secrets unless the administrator explicitly asks for that exact secret.',
      'Self-service user credentials and private SSH access remain private to the service owner.',
      'App testing workflow: create or fix the recipe (PUT /apps/:id), start a test installation, wait for ready or failed, read the events and logs, repair the recipe, delete the test installation and test again. Mark an app as tested only after a test installation reached status ready and its web page or port answered. Never change installations of real users.'
    ]
  });
});

router.get('/context', requirePermission('overviewRead'), async (req, res, next) => {
  try {
    const [services, clusters, users, shared] = await Promise.all([
      get('SELECT COUNT(*) AS count FROM resources'),
      get('SELECT COUNT(*) AS count FROM proxmox_clusters'),
      get('SELECT COUNT(*) AS count FROM users WHERE role = ?', ['user']),
      get('SELECT COUNT(DISTINCT resource_id) AS count FROM resource_shares')
    ]);
    res.json({
      services: services?.count || 0,
      clusters: clusters?.count || 0,
      users: users?.count || 0,
      sharedServices: shared?.count || 0
    });
  } catch (err) { next(err); }
});

router.get('/services', requirePermission('servicesRead'), async (req, res, next) => {
  try {
    const rows = await all(`
      SELECT r.id, r.name, r.container_id AS containerId, r.resource_type AS resourceType,
             r.cluster_id AS clusterId, pc.name AS clusterName,
             r.user_id AS userId, u.name AS userName, u.email AS userEmail,
             r.group_id AS groupId, cg.name AS groupName,
             COALESCE(r.manual_ip, pm.ip) AS ip, r.ssh_port AS sshPort,
             r.web_url AS webUrl, r.public_url AS publicUrl, r.admin_url AS adminUrl,
             COALESCE((SELECT COUNT(*) FROM resource_shares rs WHERE rs.resource_id = r.id),0) AS shareCount,
             CASE WHEN pm.id IS NOT NULL AND r.user_id IS NOT NULL AND CAST(pm.user_id AS TEXT) = CAST(r.user_id AS TEXT) THEN 1 ELSE 0 END AS selfService
      FROM resources r
      JOIN proxmox_clusters pc ON pc.id = r.cluster_id
      LEFT JOIN users u ON u.id = r.user_id
      LEFT JOIN customer_groups cg ON cg.id = r.group_id
      LEFT JOIN provisioned_machines pm ON pm.cluster_id = r.cluster_id AND CAST(pm.vmid AS TEXT) = CAST(r.container_id AS TEXT)
      ORDER BY r.name COLLATE NOCASE ASC
    `);
    res.json({ services: rows.map((row) => ({ ...row, selfService: Number(row.selfService || 0) === 1, shared: Number(row.shareCount || 0) > 0 })) });
  } catch (err) { next(err); }
});

router.get('/clusters', requirePermission('clustersRead'), async (req, res, next) => {
  try {
    const rows = await all(`SELECT id, name, url, location_label AS location, COALESCE(allow_provisioning,0) AS selfService, COALESCE(allow_publishing,1) AS publicAccess, COALESCE(allow_backups,0) AS backups, COALESCE(max_cores,2) AS maxCores, COALESCE(max_memory_mb,2048) AS maxMemoryMb, COALESCE(max_disk_gb,20) AS maxDiskGb FROM proxmox_clusters ORDER BY name COLLATE NOCASE ASC`);
    res.json({ clusters: rows.map((row) => ({ ...row, selfService: Number(row.selfService) === 1, publicAccess: Number(row.publicAccess) === 1, backups: Number(row.backups) === 1 })) });
  } catch (err) { next(err); }
});

router.get('/services/:id/tasks', requirePermission('serviceLogsRead'), async (req, res, next) => {
  try {
    const resource = await getHermesResource(req.params.id, { live: true });
    const limit = Math.max(1, Math.min(250, Number(req.query.limit) || 50));
    const tasks = await getVmTasks(resource.clusterUrl, resource.apiToken, resource.node, resource.vmid, limit, 0);
    res.json({ service: { id: resource.id, name: resource.name, vmid: resource.vmid, node: resource.node }, tasks });
  } catch (err) { next(err); }
});

router.get('/services/:id/tasks/:upid/log', requirePermission('serviceLogsRead'), async (req, res, next) => {
  try {
    const resource = await getHermesResource(req.params.id, { live: true });
    const tasks = await getVmTasks(resource.clusterUrl, resource.apiToken, resource.node, resource.vmid, 250, 0);
    const task = tasks.find((item) => String(item.upid) === String(req.params.upid));
    if (!task) throw new AppError('Task does not belong to this service or is no longer in recent history', HTTP_STATUS.NOT_FOUND);
    const lines = await getTaskLog(resource.clusterUrl, resource.apiToken, resource.node, task.upid, 0, 500);
    res.json({ task, log: lines });
  } catch (err) { next(err); }
});

router.post('/services/:id/power', requirePermission('servicePower'), async (req, res, next) => {
  try {
    const action = String(req.body?.action || '').trim().toLowerCase();
    if (!POWER_ACTIONS.includes(action)) throw new AppError('Invalid power action', HTTP_STATUS.BAD_REQUEST);
    const resource = await getHermesResource(req.params.id, { live: true });
    const result = await powerAction(resource.clusterUrl, resource.apiToken, resource.node, resource.type, resource.vmid, action);
    await logAudit(req, `hermes.power.${action}`, `resource:${resource.id}`, `${resource.name} (VMID ${resource.vmid})`);
    require('../services/appStoreService').markResourceReadiness(resource.id, action);
    require('../services/publicationHealthService').syncSoon(resource.id);
    res.json({ message: 'Power action started', upid: result.upid, node: resource.node });
  } catch (err) { next(err); }
});

router.get('/services/:id/autostart', requirePermission('serviceAutostart'), async (req, res, next) => {
  try {
    const resource = await assertSelfService(await getHermesResource(req.params.id, { live: true }));
    const enabled = await getResourceAutostart(resource.clusterUrl, resource.apiToken, resource.node, resource.type, resource.vmid);
    res.json({ enabled });
  } catch (err) { next(err); }
});

router.put('/services/:id/autostart', requirePermission('serviceAutostart'), async (req, res, next) => {
  try {
    if (typeof req.body?.enabled !== 'boolean') throw new AppError('Automatic start must be enabled or disabled', HTTP_STATUS.BAD_REQUEST);
    const resource = await assertSelfService(await getHermesResource(req.params.id, { live: true }));
    const result = await setResourceAutostart(resource.clusterUrl, resource.apiToken, resource.node, resource.type, resource.vmid, req.body.enabled);
    await logAudit(req, 'hermes.resource.autostart.update', `resource:${resource.id}`, `${resource.name} · ${result.enabled ? 'enabled' : 'disabled'}`);
    res.json({ message: 'Automatic start updated', enabled: result.enabled });
  } catch (err) { next(err); }
});

router.put('/services/:id/resize', requirePermission('serviceResize'), async (req, res, next) => {
  try {
    const resource = await assertSelfService(await getHermesResource(req.params.id, { live: true }));
    if (String(resource.type || '').toLowerCase() !== 'lxc') throw new AppError('Self-service resize is currently available for LXC containers only', HTTP_STATUS.BAD_REQUEST);

    const details = await getContainerDetails(resource.clusterUrl, resource.apiToken, resource.node, resource.type, resource.vmid);
    const coresNow = Math.max(Number(resource.live.maxcpu || details?.cpus || 1), 1);
    const memoryNowMb = Math.max(Math.ceil(Number(resource.live.maxmem || 0) / (1024 ** 2)), 1024);
    const diskNowGb = Math.max(Math.ceil(Number(resource.live.maxdisk || 0) / (1024 ** 3)), 1);
    const requestedCores = Number(req.body?.cores ?? coresNow);
    const memoryGb = Number(req.body?.memoryGb ?? Math.ceil(memoryNowMb / 1024));
    const requestedMemoryMb = memoryGb * 1024;
    const requestedDiskGb = Number(req.body?.diskGb ?? diskNowGb);
    if (![requestedCores, memoryGb, requestedDiskGb].every(Number.isInteger)) throw new AppError('CPU, memory and storage values must be whole numbers', HTTP_STATUS.BAD_REQUEST);
    const limits = selfServiceLimits(resource.row);
    if (requestedCores < coresNow || requestedMemoryMb < memoryNowMb || requestedDiskGb < diskNowGb) throw new AppError('Self-service resources can only be expanded, not reduced', HTTP_STATUS.BAD_REQUEST);
    if (requestedCores > limits.maxCores) throw new AppError(`Maximum Self-service CPU is ${limits.maxCores} cores`, HTTP_STATUS.BAD_REQUEST);
    if (requestedMemoryMb > limits.maxMemoryMb) throw new AppError(`Maximum Self-service memory is ${Math.floor(limits.maxMemoryMb / 1024)} GB`, HTTP_STATUS.BAD_REQUEST);
    if (requestedDiskGb > limits.maxDiskGb) throw new AppError(`Maximum Self-service storage is ${limits.maxDiskGb} GB`, HTTP_STATUS.BAD_REQUEST);

    await resizeSelfServiceLxc(resource.clusterUrl, resource.apiToken, resource.node, resource.vmid, {
      cores: requestedCores,
      memoryMb: requestedMemoryMb,
      diskGb: requestedDiskGb,
      currentDiskGb: diskNowGb
    });
    require('../services/appStoreService').onResourceResized(resource.id);
    await logAudit(req, 'hermes.resource.resize', `resource:${resource.id}`, `${resource.name} · ${coresNow}→${requestedCores} cores · ${Math.ceil(memoryNowMb / 1024)}→${memoryGb} GB RAM · ${diskNowGb}→${requestedDiskGb} GB`);
    res.json({ message: 'Resource allocation updated', resources: { cores: requestedCores, memoryGb, diskGb: requestedDiskGb }, limits: { maxCores: limits.maxCores, maxMemoryGb: Math.floor(limits.maxMemoryMb / 1024), maxDiskGb: limits.maxDiskGb } });
  } catch (err) { next(err); }
});

router.get('/services/:id/shares', requirePermission('sharingRead'), async (req, res, next) => {
  try {
    const resource = await assertSelfService(await getHermesResource(req.params.id));
    const [shares, candidates] = await Promise.all([
      all(`SELECT rs.id, rs.user_id AS userId, rs.role, rs.created_at AS createdAt, rs.updated_at AS updatedAt, u.name, u.email FROM resource_shares rs JOIN users u ON u.id = rs.user_id WHERE rs.resource_id = ? AND u.role = 'user' ORDER BY LOWER(u.name), LOWER(u.email)`, [resource.id]),
      all(`SELECT u.id, u.name, u.email FROM users u WHERE u.role = 'user' AND u.id != ? ORDER BY LOWER(u.name), LOWER(u.email)`, [resource.ownerId])
    ]);
    res.json({ ownerUserId: resource.ownerId, shares, candidates, roles: listShareRoles() });
  } catch (err) { next(err); }
});

router.post('/services/:id/shares', requirePermission('sharingManage'), async (req, res, next) => {
  try {
    const resource = await assertSelfService(await getHermesResource(req.params.id));
    const targetUserId = numericId(req.body?.userId, 'User ID');
    const role = String(req.body?.role || '').trim().toLowerCase();
    if (!roleDefinition(role)) throw new AppError('Invalid service role', HTTP_STATUS.BAD_REQUEST);
    if (String(targetUserId) === String(resource.ownerId)) throw new AppError('The current owner already has full access', HTTP_STATUS.BAD_REQUEST);
    const recipient = await get('SELECT id, name, email, role, preferred_language, preferred_theme FROM users WHERE id = ?', [targetUserId]);
    if (!recipient || recipient.role !== 'user') throw new AppError('Only regular users can be invited to a service', HTTP_STATUS.FORBIDDEN);
    const existing = await get('SELECT id FROM resource_shares WHERE resource_id = ? AND user_id = ?', [resource.id, targetUserId]);
    if (existing) throw new AppError('This user already has access to the service', HTTP_STATUS.CONFLICT);
    const result = await run('INSERT INTO resource_shares (resource_id, owner_user_id, user_id, role) VALUES (?, ?, ?, ?)', [resource.id, resource.ownerId, targetUserId, role]);
    await syncResourceAccessGrants(resource.id);
    const owner = await get('SELECT id, name, email FROM users WHERE id = ?', [resource.ownerId]);
    const mail = await sendShareMail({ recipient, owner: owner || { name: 'Service owner' }, resource: resource.row, role }).catch((error) => ({ success: false, message: error.message }));
    await logAudit(req, 'hermes.resource.share.create', `resource:${resource.id}`, `${recipient.email} · ${role}`);
    res.status(HTTP_STATUS.CREATED).json({ message: 'Service access shared', share: { id: result.lastID, userId: recipient.id, name: recipient.name, email: recipient.email, role }, emailSent: !!mail?.success, emailMessage: mail?.message || '' });
  } catch (err) { next(err); }
});

router.put('/services/:id/shares/:shareId', requirePermission('sharingManage'), async (req, res, next) => {
  try {
    const resource = await assertSelfService(await getHermesResource(req.params.id));
    const shareId = numericId(req.params.shareId, 'Share ID');
    const role = String(req.body?.role || '').trim().toLowerCase();
    if (!roleDefinition(role)) throw new AppError('Invalid service role', HTTP_STATUS.BAD_REQUEST);
    const share = await get(`SELECT rs.id, rs.user_id, u.name, u.email, u.preferred_language, u.preferred_theme FROM resource_shares rs JOIN users u ON u.id = rs.user_id WHERE rs.id = ? AND rs.resource_id = ? AND u.role = 'user'`, [shareId, resource.id]);
    if (!share) throw new AppError('Service share not found', HTTP_STATUS.NOT_FOUND);
    await run('UPDATE resource_shares SET role = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [role, share.id]);
    await syncResourceAccessGrants(resource.id);
    const owner = await get('SELECT id, name, email FROM users WHERE id = ?', [resource.ownerId]);
    const mail = await sendShareMail({ recipient: share, owner: owner || { name: 'Service owner' }, resource: resource.row, role }).catch((error) => ({ success: false, message: error.message }));
    await logAudit(req, 'hermes.resource.share.update', `resource:${resource.id}`, `${share.email} · ${role}`);
    res.json({ message: 'Service role updated', role, emailSent: !!mail?.success, emailMessage: mail?.message || '' });
  } catch (err) { next(err); }
});

router.delete('/services/:id/shares/:shareId', requirePermission('sharingManage'), async (req, res, next) => {
  try {
    const resource = await assertSelfService(await getHermesResource(req.params.id));
    const shareId = numericId(req.params.shareId, 'Share ID');
    const share = await get(`SELECT rs.id, rs.user_id, u.email FROM resource_shares rs JOIN users u ON u.id = rs.user_id WHERE rs.id = ? AND rs.resource_id = ?`, [shareId, resource.id]);
    if (!share) throw new AppError('Service share not found', HTTP_STATUS.NOT_FOUND);
    await run('DELETE FROM resource_shares WHERE id = ?', [share.id]);
    await syncResourceAccessGrants(resource.id);
    await logAudit(req, 'hermes.resource.share.delete', `resource:${resource.id}`, share.email || `user:${share.user_id}`);
    res.json({ message: 'Service access removed' });
  } catch (err) { next(err); }
});

router.post('/services/:id/transfer', requirePermission('ownershipTransfer'), async (req, res, next) => {
  try {
    const resource = await assertSelfService(await getHermesResource(req.params.id));
    const targetUserId = numericId(req.body?.userId, 'User ID');
    if (String(targetUserId) === String(resource.ownerId)) throw new AppError('The selected user already owns this service', HTTP_STATUS.BAD_REQUEST);
    const [previousOwner, newOwner] = await Promise.all([
      get('SELECT id, name, email, role, preferred_language, preferred_theme FROM users WHERE id = ?', [resource.ownerId]),
      get('SELECT id, name, email, role, preferred_language, preferred_theme FROM users WHERE id = ?', [targetUserId])
    ]);
    if (!previousOwner || previousOwner.role !== 'user') throw new AppError('Current Self-service owner could not be resolved', HTTP_STATUS.CONFLICT);
    if (!newOwner || newOwner.role !== 'user') throw new AppError('Only regular users can receive a transferred service', HTTP_STATUS.FORBIDDEN);
    await runOwnershipTransferTransaction({ resourceId: resource.id, provisionedId: resource.row.provisioned_id, previousOwnerId: previousOwner.id, newOwnerId: newOwner.id });
    require('../services/ownNetworkService').scheduleOwnNetworkSync();
    await syncResourceAccessGrants(resource.id);
    const [previousMail, newMail] = await Promise.all([
      sendTransferMail({ recipient: previousOwner, previousOwner, newOwner, resource: resource.row, recipientKind: 'previous' }).catch((error) => ({ success: false, message: error.message })),
      sendTransferMail({ recipient: newOwner, previousOwner, newOwner, resource: resource.row, recipientKind: 'new' }).catch((error) => ({ success: false, message: error.message }))
    ]);
    await logAudit(req, 'hermes.resource.ownership.transfer', `resource:${resource.id}`, `${previousOwner.email} -> ${newOwner.email}`);
    res.json({ message: 'Service ownership transferred', newOwner: { id: newOwner.id, name: newOwner.name, email: newOwner.email }, emailSent: { previousOwner: !!previousMail?.success, newOwner: !!newMail?.success } });
  } catch (err) { next(err); }
});

router.get('/services/:id/backups', requirePermission('backupsRead'), async (req, res, next) => {
  try {
    const resource = await getHermesResource(req.params.id);
    const state = await getResourceBackupState(resource.id, null);
    res.json({ service: { id: resource.id, name: resource.name }, ...state });
  } catch (err) { next(err); }
});

router.post('/services/:id/snapshots', requirePermission('backupsManage'), async (req, res, next) => {
  try {
    const resource = await getHermesResource(req.params.id);
    const result = await createSnapshot(resource.id, 'Hermes');
    await logAudit(req, 'hermes.backup.snapshot.create', `resource:${resource.id}`, result.name || 'snapshot');
    res.status(HTTP_STATUS.ACCEPTED).json({ message: 'Snapshot creation started', ...result });
  } catch (err) { next(err); }
});

router.delete('/services/:id/snapshots/:name', requirePermission('backupsManage'), async (req, res, next) => {
  try {
    const resource = await getHermesResource(req.params.id);
    const result = await removeSnapshot(resource.id, req.params.name);
    await logAudit(req, 'hermes.backup.snapshot.delete', `resource:${resource.id}`, req.params.name);
    res.json({ message: 'Snapshot deletion started', ...result });
  } catch (err) { next(err); }
});

router.post('/services/:id/snapshots/:name/restore', requirePermission('backupsRestore'), async (req, res, next) => {
  try {
    const resource = await getHermesResource(req.params.id);
    const result = await restoreSnapshot(resource.id, req.params.name);
    await logAudit(req, 'hermes.backup.snapshot.restore', `resource:${resource.id}`, req.params.name);
    res.status(HTTP_STATUS.ACCEPTED).json({ message: 'Snapshot restore started', ...result });
  } catch (err) { next(err); }
});

router.post('/services/:id/backups/run', requirePermission('backupsManage'), async (req, res, next) => {
  try {
    const resource = await getHermesResource(req.params.id);
    const result = await runBackup(resource.id, 'Hermes');
    await logAudit(req, 'hermes.backup.run', `resource:${resource.id}`, result.upid || 'backup');
    res.status(HTTP_STATUS.ACCEPTED).json({ message: 'Backup started', ...result });
  } catch (err) { next(err); }
});

router.delete('/services/:id/backups', requirePermission('backupsManage'), async (req, res, next) => {
  try {
    const resource = await getHermesResource(req.params.id);
    const volid = String(req.body?.volid || '').trim();
    if (!volid) throw new AppError('Backup volid is required', HTTP_STATUS.BAD_REQUEST);
    const result = await removeBackup(resource.id, volid);
    await logAudit(req, 'hermes.backup.delete', `resource:${resource.id}`, volid);
    res.json({ message: 'Backup deleted', ...result });
  } catch (err) { next(err); }
});

router.post('/services/:id/backups/restore', requirePermission('backupsRestore'), async (req, res, next) => {
  try {
    const resource = await getHermesResource(req.params.id);
    const volid = String(req.body?.volid || '').trim();
    if (!volid) throw new AppError('Backup volid is required', HTTP_STATUS.BAD_REQUEST);
    const result = await restoreBackup(resource.id, volid);
    await logAudit(req, 'hermes.backup.restore', `resource:${resource.id}`, volid);
    res.status(HTTP_STATUS.ACCEPTED).json({ message: 'Backup restore started', ...result });
  } catch (err) { next(err); }
});

router.get('/services/:id/public-access', requirePermission('publicAccessRead'), async (req, res, next) => {
  try {
    const resource = await assertSelfService(await getHermesResource(req.params.id));
    const publications = await all(`SELECT id, protocol, subdomain, public_port AS publicPort, target_port AS targetPort, target_method AS targetMethod, public_url AS publicUrl, status, last_error AS lastError, created_at AS createdAt, updated_at AS updatedAt FROM resource_publications WHERE resource_id = ? ORDER BY created_at, id`, [resource.id]);
    res.json({ primaryIp: resource.primaryIp, publications });
  } catch (err) { next(err); }
});

router.post('/services/:id/public-access', requirePermission('publicAccessManage'), async (req, res, next) => {
  try {
    const resource = await assertSelfService(await getHermesResource(req.params.id));
    if (Number(resource.row.allow_publishing || 0) !== 1) throw new AppError('Public Access is disabled for this cluster', HTTP_STATUS.FORBIDDEN);
    if (!resource.primaryIp) throw new AppError('No target IP is available for this service', HTTP_STATUS.CONFLICT);
    const config = await getPangolinConfig(resource.row.cluster_id);
    const input = normalizePublicationInput(req.body, config);
    await assertPublicationSlotAvailable(input, null, resource.row.cluster_id);
    const result = await createPublication(config, { name: publicationDisplayName(resource, input), ip: resource.primaryIp, ...input });
    try {
      const insert = await run(`INSERT INTO resource_publications (resource_id, pangolin_resource_id, pangolin_target_id, protocol, subdomain, public_port, target_port, target_method, public_url, status, last_error, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', '', CURRENT_TIMESTAMP)`, [resource.id, result.pangolinResourceId, result.pangolinTargetId, result.protocol, result.subdomain || null, result.publicPort, result.targetPort, result.targetMethod || null, result.publicUrl]);
      await syncPrimaryPublicationUrl(resource.id);
      await logAudit(req, 'hermes.resource.publication.create', `resource:${resource.id}:publication:${insert.lastID}`, result.publicUrl);
      res.status(HTTP_STATUS.CREATED).json({ message: 'Public access added', publication: { ...result, id: insert.lastID, resourceId: resource.id, status: 'active' } });
    } catch (dbError) {
      await deletePublication(config, { pangolin_resource_id: result.pangolinResourceId, pangolin_target_id: result.pangolinTargetId }).catch(() => {});
      throw dbError;
    }
  } catch (err) { next(err); }
});

router.put('/services/:id/public-access/:publicationId', requirePermission('publicAccessManage'), async (req, res, next) => {
  try {
    const resource = await assertSelfService(await getHermesResource(req.params.id));
    if (!resource.primaryIp) throw new AppError('No target IP is available for this service', HTTP_STATUS.CONFLICT);
    const publicationId = numericId(req.params.publicationId, 'Publication ID');
    const existing = await get('SELECT * FROM resource_publications WHERE id = ? AND resource_id = ?', [publicationId, resource.id]);
    if (!existing) throw new AppError('Publication not found', HTTP_STATUS.NOT_FOUND);
    const config = await getPangolinConfig(resource.row.cluster_id);
    const input = normalizePublicationInput({ ...req.body, protocol: existing.protocol }, config);
    await assertPublicationSlotAvailable(input, publicationId, resource.row.cluster_id);
    const result = await updatePublication(config, existing, { name: publicationDisplayName(resource, input), ip: resource.primaryIp, ...input });
    await run(`UPDATE resource_publications SET pangolin_resource_id = ?, pangolin_target_id = ?, protocol = ?, subdomain = ?, public_port = ?, target_port = ?, target_method = ?, public_url = ?, status = 'active', last_error = '', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND resource_id = ?`, [result.pangolinResourceId, result.pangolinTargetId, result.protocol, result.subdomain || null, result.publicPort, result.targetPort, result.targetMethod || null, result.publicUrl, publicationId, resource.id]);
    await syncPrimaryPublicationUrl(resource.id);
    await logAudit(req, 'hermes.resource.publication.update', `resource:${resource.id}:publication:${publicationId}`, result.publicUrl);
    res.json({ message: 'Public access saved', publication: { ...result, id: publicationId, resourceId: resource.id, status: 'active' } });
  } catch (err) { next(err); }
});

router.delete('/services/:id/public-access/:publicationId', requirePermission('publicAccessManage'), async (req, res, next) => {
  try {
    const resource = await assertSelfService(await getHermesResource(req.params.id));
    const publicationId = numericId(req.params.publicationId, 'Publication ID');
    const publication = await get('SELECT * FROM resource_publications WHERE id = ? AND resource_id = ?', [publicationId, resource.id]);
    if (!publication) throw new AppError('Publication not found', HTTP_STATUS.NOT_FOUND);
    const config = await getPangolinConfig(resource.row.cluster_id);
    await deletePublication(config, publication);
    await run('DELETE FROM resource_publications WHERE id = ? AND resource_id = ?', [publicationId, resource.id]);
    await syncPrimaryPublicationUrl(resource.id);
    await logAudit(req, 'hermes.resource.publication.delete', `resource:${resource.id}:publication:${publicationId}`, publication.public_url || '');
    res.json({ message: 'Public access removed' });
  } catch (err) { next(err); }
});

// 1.5.158: who is using the portal right now
router.get('/activity', requirePermission('activityRead'), async (req, res, next) => {
  try {
    res.json(await presence.snapshot());
  } catch (err) {
    next(err);
  }
});

router.get('/logs', requirePermission('logsRead'), async (req, res, next) => {
  try {
    const limit = Math.max(1, Math.min(250, Number(req.query.limit) || 100));
    const rows = await all(`SELECT id, user_email AS userEmail, action, target, details, ip, created_at AS createdAt FROM audit_log ORDER BY created_at DESC LIMIT ?`, [limit]);
    res.json({ logs: rows });
  } catch (err) { next(err); }
});

router.get('/credentials', requireAnyPermission('credentialsMetadataRead', 'credentialsRead'), async (req, res, next) => {
  try {
    const reveal = !!req.hermes.permissions?.credentialsRead;
    const adminCredentials = await all(`SELECT id, label, username, secret_encrypted, url, notes, cluster_id AS clusterId, user_id AS userId FROM admin_credentials ORDER BY label COLLATE NOCASE ASC`);
    const resourceCredentials = await all(`
      SELECT rc.id, rc.resource_id AS resourceId, rc.label, rc.username, rc.secret_encrypted, rc.url, rc.notes,
             rc.created_by_role AS createdByRole, COALESCE(rc.purpose,'general') AS purpose,
             COALESCE(rc.is_ssh_console,0) AS isSshConsole, r.name AS resourceName,
             CASE WHEN pm.id IS NOT NULL AND r.user_id IS NOT NULL AND CAST(pm.user_id AS TEXT) = CAST(r.user_id AS TEXT) THEN 1 ELSE 0 END AS selfService
      FROM resource_credentials rc
      JOIN resources r ON r.id = rc.resource_id
      LEFT JOIN provisioned_machines pm ON pm.cluster_id = r.cluster_id AND CAST(pm.vmid AS TEXT) = CAST(r.container_id AS TEXT)
      ORDER BY r.name COLLATE NOCASE ASC, rc.label COLLATE NOCASE ASC
    `);
    const clean = (row) => {
      const result = { ...row, hasSecret: !!row.secret_encrypted };
      if (reveal) result.secret = decrypt(row.secret_encrypted);
      delete result.secret_encrypted;
      return result;
    };
    res.json({
      secretsIncluded: reveal,
      adminCredentials: adminCredentials.map(clean),
      resourceCredentials: resourceCredentials.filter((row) => Number(row.selfService || 0) !== 1).map((row) => ({ ...clean(row), isSshConsole: Number(row.isSshConsole || 0) === 1, selfService: undefined }))
    });
  } catch (err) { next(err); }
});

router.post('/services/:id/ssh', requirePermission('sshAccess'), async (req, res, next) => {
  try {
    const command = String(req.body?.command || '').trim();
    if (!command) return res.status(400).json({ error: 'Bad Request', message: 'SSH command is required' });
    if (command.length > 4000) return res.status(400).json({ error: 'Bad Request', message: 'SSH command is too long' });
    const resource = await getHermesResource(req.params.id);
    if (resource.selfService) return res.status(403).json({ error: 'Forbidden', message: 'Self-service SSH access is private to the service owner' });
    if (!resource.primaryIp) return res.status(409).json({ error: 'Conflict', message: 'No SSH target IP is stored for this service' });
    const credential = await get(`SELECT username, secret_encrypted FROM resource_credentials WHERE resource_id = ? AND username IS NOT NULL AND secret_encrypted IS NOT NULL ORDER BY COALESCE(is_ssh_console,0) DESC, CASE WHEN LOWER(COALESCE(label,'')) LIKE '%ssh%' OR LOWER(COALESCE(label,'')) LIKE '%console%' THEN 0 ELSE 1 END, id ASC LIMIT 1`, [resource.id]);
    if (!credential?.username || !credential?.secret_encrypted) return res.status(409).json({ error: 'Conflict', message: 'No administrator-accessible SSH credentials are configured for this service' });
    const result = await executeSshCommand({ host: resource.primaryIp, port: Number(resource.row.ssh_port || 22), username: credential.username, password: decrypt(credential.secret_encrypted), command, timeout: 30000 });
    await logAudit(req, 'hermes.ssh.command', `resource:${resource.id}`, `${resource.name} (${resource.primaryIp})`);
    res.json({ service: { id: resource.id, name: resource.name, ip: resource.primaryIp }, ...result });
  } catch (err) { next(err); }
});

/* ------------------------------------------------------------ APP STORE */
router.get('/apps/settings', requirePermission('appsRead'), async (req, res, next) => {
  try { res.json({ settings: await appStore.getAppStoreSettings() }); }
  catch (err) { next(err); }
});

router.get('/apps/deployments', requirePermission('appsRead'), async (req, res, next) => {
  try { res.json({ deployments: await appStore.listDeployments({ limit: req.query.limit }) }); }
  catch (err) { next(err); }
});

// 1.5.15: test installations (owned by the administrator's test user),
// installation logs and repair commands. Placed before /apps/:id.
router.get('/apps/tests', requirePermission('appsTest'), async (req, res, next) => {
  try { res.json(await appTests.listTests()); }
  catch (err) { next(err); }
});

router.get('/apps/deployments/:id', requirePermission('appsLogsRead'), async (req, res, next) => {
  try {
    const deployment = await appStore.getDeployment(numericId(req.params.id, 'Installation ID'), { includeTechnical: true, includeSecrets: false });
    if (!deployment) throw new AppError('App installation not found', HTTP_STATUS.NOT_FOUND);
    res.json({ deployment: { ...deployment, test: deployment.requestedBy === appTests.TEST_SOURCE } });
  } catch (err) { next(err); }
});

router.get('/apps/deployments/:id/logs', requirePermission('appsLogsRead'), async (req, res, next) => {
  try { res.json(await appTests.readLogs(numericId(req.params.id, 'Installation ID'), { tail: req.query.tail })); }
  catch (err) { next(err); }
});

router.post('/apps/deployments/:id/retry', requirePermission('appsTest'), async (req, res, next) => {
  try {
    const deployment = await appTests.retryTest(numericId(req.params.id, 'Installation ID'));
    await logAudit(req, 'hermes.appstore.test.retry', `appdeployment:${deployment.id}`, `${deployment.appName} on ${deployment.hostname}`);
    res.json({ message: 'Test installation restarted', deployment });
  } catch (err) { next(err); }
});

router.post('/apps/deployments/:id/cancel', requirePermission('appsTest'), async (req, res, next) => {
  try {
    const deployment = await appTests.cancelTest(numericId(req.params.id, 'Installation ID'));
    await logAudit(req, 'hermes.appstore.test.cancel', `appdeployment:${deployment.id}`, `${deployment.appName} on ${deployment.hostname}`);
    res.json({ message: 'Test installation is being cancelled', deployment });
  } catch (err) { next(err); }
});

router.delete('/apps/deployments/:id', requirePermission('appsTest'), async (req, res, next) => {
  try {
    const result = await appTests.deleteTest(numericId(req.params.id, 'Installation ID'));
    res.json({ message: result.state === 'deleted' ? 'Test installation deleted' : 'Test installation is being cancelled; everything created is removed', ...result });
  } catch (err) { next(err); }
});

router.post('/apps/deployments/:id/exec', requireAnyPermission('appsRepair', 'appsRepairProduction'), async (req, res, next) => {
  try {
    const p = req.hermes.permissions || {};
    const id = numericId(req.params.id, 'Installation ID');
    const row = await appStore.getDeployment(id, { includeTechnical: false, includeSecrets: false });
    if (!row) throw new AppError('App installation not found', HTTP_STATUS.NOT_FOUND);
    const test = row.requestedBy === appTests.TEST_SOURCE;
    if (test && !p.appsRepair) throw new AppError('Hermes permission appsRepair is disabled', HTTP_STATUS.FORBIDDEN);
    res.json(await appTests.execInTest(id, req.body?.command, { timeoutSeconds: req.body?.timeoutSeconds, allowProduction: !!p.appsRepairProduction }));
  } catch (err) { next(err); }
});

// 1.5.30: repair installations of users. relink: the server entry was removed while the container
// still runs; restore-app: the catalog entry was deleted; settings: change values like ADMIN_URL and
// apply them (compose file written again, app restarted).
router.post('/apps/deployments/:id/relink', requirePermission('appsRepairProduction'), async (req, res, next) => {
  try {
    const result = await appStore.relinkDeployment(numericId(req.params.id, 'Installation ID'), { vmid: req.body?.vmid || null, republish: !!req.body?.republish, actor: 'hermes-agent' });
    res.json({ ...result, deployment: await appStore.getDeployment(numericId(req.params.id, 'Installation ID'), { includeTechnical: true, includeSecrets: false }) });
  } catch (err) { next(err); }
});

// 1.5.130: stale app links after a reused container ID.
router.get('/apps/link-warnings', requirePermission('appsRepairProduction'), async (req, res, next) => {
  try {
    const guard = require('../services/appLinkGuardService');
    if (req.query.check === '1') await guard.checkAppLinks({ trigger: 'orion' });
    res.json({ enabled: guard.guardEnabled(), warnings: await guard.listWarnings() });
  } catch (err) { next(err); }
});

router.post('/apps/link-warnings/:id/resolve', requirePermission('appsRepairProduction'), async (req, res, next) => {
  try {
    res.json(await require('../services/appLinkGuardService').resolveAction(numericId(req.params.id, 'Warning ID'), String(req.body?.action || ''), { actor: 'hermes-agent' }));
  } catch (err) {
    if (err.status && !(err instanceof AppError)) return next(new AppError(err.message, err.status));
    next(err);
  }
});

router.post('/apps/deployments/:id/restore-app', requirePermission('appsManage'), async (req, res, next) => {
  try {
    const result = await appStore.restoreAppFromDeployment(numericId(req.params.id, 'Installation ID'), { actor: 'hermes-agent' });
    res.json({ state: result.state, app: hermesApp(result.app) });
  } catch (err) { next(err); }
});

async function productionDeploymentOwner(id) {
  const row = await appStore.getDeployment(id, { includeTechnical: false, includeSecrets: false });
  if (!row) throw new AppError('App installation not found', HTTP_STATUS.NOT_FOUND);
  if (row.orphaned) throw new AppError('The installation is not linked to its server; link it again first (POST /apps/deployments/:id/relink)', HTTP_STATUS.CONFLICT);
  return row.userId;
}

router.get('/apps/deployments/:id/settings', requirePermission('appsRepairProduction'), async (req, res, next) => {
  try {
    const id = numericId(req.params.id, 'Installation ID');
    res.json(await appStore.getDeploymentSettings(id, { userId: await productionDeploymentOwner(id) }));
  } catch (err) { next(err); }
});

router.put('/apps/deployments/:id/settings', requirePermission('appsRepairProduction'), async (req, res, next) => {
  try {
    const id = numericId(req.params.id, 'Installation ID');
    const result = await appStore.saveDeploymentSettings(id, req.body?.values || {}, { userId: await productionDeploymentOwner(id) });
    await logAudit(req, 'hermes.appstore.production.settings', `appdeployment:${id}`, `changed=${result.changed ? 'yes' : 'no'} keys=${Object.keys(req.body?.values || {}).join(',').slice(0, 200)}`);
    res.json(result);
  } catch (err) { next(err); }
});

router.post('/apps/:id/test', requirePermission('appsTest'), async (req, res, next) => {
  try {
    const deployment = await appTests.startTest(req.hermes, numericId(req.params.id, 'App ID'), req.body || {});
    await logAudit(req, 'hermes.appstore.test.start', `appdeployment:${deployment.id}`, `${deployment.appName} on ${deployment.hostname}`);
    res.status(HTTP_STATUS.ACCEPTED).json({ message: 'Test installation queued', deployment });
  } catch (err) { next(err); }
});

router.get('/apps', requirePermission('appsRead'), async (req, res, next) => {
  try { res.json({ apps: await appStore.listApps() }); }
  catch (err) { next(err); }
});

router.get('/apps/:id', requirePermission('appsRead'), async (req, res, next) => {
  try { res.json({ app: hermesApp(await appStore.getApp(numericId(req.params.id, 'App ID'))) }); }
  catch (err) { next(err); }
});

router.post('/apps', requirePermission('appsManage'), async (req, res, next) => {
  try {
    const app = await appStore.createApp(guardedAppBody(req));
    await logAudit(req, 'hermes.appstore.app.create', `app:${app.id}`, `${app.name} (${app.slug})`);
    res.status(HTTP_STATUS.CREATED).json({ message: 'App created', app: hermesApp(app) });
  } catch (err) { next(err); }
});

router.put('/apps/:id/file-manager', requirePermission('appsFileManager'), async (req, res, next) => {
  try {
    const app = await appStore.setAppFileManager(numericId(req.params.id, 'App ID'), { enabled: req.body?.enabled, path: req.body?.path });
    await logAudit(req, 'hermes.appstore.app.file-manager', `app:${app.id}`, `${app.name}: ${app.fileManagerEnabled ? `enabled (${app.fileManagerPath || 'app folder'})` : 'disabled'}`);
    res.json({ message: app.fileManagerEnabled ? 'File manager enabled' : 'File manager disabled', app: hermesApp(app) });
  } catch (err) { next(err); }
});

router.put('/apps/:id/verified', requirePermission('appsVerify'), async (req, res, next) => {
  try {
    const app = await appStore.setAppVerified(numericId(req.params.id, 'App ID'), !!req.body?.verified);
    await logAudit(req, app.verified ? 'hermes.appstore.app.verify' : 'hermes.appstore.app.unverify', `app:${app.id}`, app.name);
    res.json({ message: app.verified ? 'App marked as tested & approved' : 'Approval removed', app: hermesApp(app) });
  } catch (err) { next(err); }
});

router.put('/apps/:id/enabled', requirePermission('appsManage'), async (req, res, next) => {
  try {
    const app = await appStore.setAppEnabled(numericId(req.params.id, 'App ID'), !!req.body?.enabled);
    await logAudit(req, app.enabled ? 'hermes.appstore.app.enable' : 'hermes.appstore.app.disable', `app:${app.id}`, app.name);
    res.json({ message: app.enabled ? 'App enabled' : 'App disabled', app: hermesApp(app) });
  } catch (err) { next(err); }
});

router.put('/apps/:id', requirePermission('appsManage'), async (req, res, next) => {
  try {
    const app = await appStore.updateApp(numericId(req.params.id, 'App ID'), guardedAppBody(req));
    await logAudit(req, 'hermes.appstore.app.update', `app:${app.id}`, `${app.name} (${app.slug}) revision ${app.revision}`);
    res.json({ message: 'App saved', app: hermesApp(app) });
  } catch (err) { next(err); }
});

// 1.3.162: custom apps – a user's own Docker Compose file.
router.get('/custom-apps', requirePermission('appsRead'), async (req, res, next) => {
  try {
    const userId = req.query.userId ? numericId(req.query.userId, 'User ID') : null;
    res.json({ customApps: await appStore.listCustomApps({ userId }) });
  } catch (err) { next(err); }
});

router.get('/custom-apps/:id', requirePermission('appsRead'), async (req, res, next) => {
  try { res.json({ customApp: await appStore.getCustomApp(numericId(req.params.id, 'Custom app ID')) }); }
  catch (err) { next(err); }
});

router.post('/custom-apps', requirePermission('appsManage'), async (req, res, next) => {
  try {
    const body = req.body || {};
    const deployment = await appStore.requestCustomDeployment({
      userId: numericId(body.userId, 'User ID'), name: body.name, hostname: body.hostname, composeYaml: body.composeYaml,
      envTemplate: body.envTemplate || '', webPort: body.webPort, publishWeb: body.publishWeb !== false, webHttps: !!body.webHttps, websiteUrl: body.websiteUrl || '', logoUrl: body.logoUrl || '',
      clusterId: body.clusterId, cores: body.cores, memoryMb: body.memoryMb, diskGb: body.diskGb, requestedBy: 'hermes'
    });
    await logAudit(req, 'hermes.custom_app.create', `appdeployment:${deployment.id}`, `${deployment.appName} on ${deployment.hostname} for user ${body.userId}`);
    res.status(HTTP_STATUS.ACCEPTED).json({ message: 'Custom app installation queued', deployment });
  } catch (err) { next(err); }
});

router.put('/custom-apps/:id', requirePermission('appsManage'), async (req, res, next) => {
  try {
    const app = await appStore.updateCustomApp(numericId(req.params.id, 'Custom app ID'), req.body || {});
    await logAudit(req, 'hermes.custom_app.update', `appdeployment:${app.id}`, `${app.name} revision ${app.revision}`);
    res.json({ message: 'Custom app saved and being applied', customApp: app });
  } catch (err) { next(err); }
});

router.delete('/apps/:id', requirePermission('appsManage'), async (req, res, next) => {
  try {
    const app = await appStore.deleteApp(numericId(req.params.id, 'App ID'));
    await logAudit(req, 'hermes.appstore.app.delete', `app:${app.id}`, `${app.name} (${app.slug})`);
    res.json({ message: 'App deleted' });
  } catch (err) { next(err); }
});


module.exports = router;
