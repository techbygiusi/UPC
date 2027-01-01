const crypto = require('crypto');
const { trimTrailingSlashes, looksLikeEmail } = require('../utils/safeText');
const express = require('express');
const tiksConnector = require('../services/tiksConnectorService');
const net = require('net');
const bcryptjs = require('bcryptjs');
const router = express.Router();
const { registerIdParams, assertNewPassword, cleanLinkUrl } = require('../middleware/validate');
registerIdParams(router, ['id', 'credId', 'publicationId', 'publication', 'resourceId']);

const { get, run, all } = require('../config/database');
const { adminMiddleware, revokeUserSessions, generateInviteToken, INVITE_DAYS } = require('../middleware/auth');
const { AppError } = require('../middleware/errorHandler');
const { HTTP_STATUS, ROLES } = require('../config/constants');
const { getAllContainers, getClusterResources, getResourceRrdData, testConnection, getCapabilities, getClusterFirewallStatus, getClusterNodeAddresses, getOnlineNodes, getNodeTemplates, getNodeIsos, getNodeStorages, getClusterDashboardStats, destroyProxmoxResource, updateSelfServiceLxcNetwork } = require('../services/proxmoxService');
const { enrichResources } = require('../services/resourceService');
const { sendEmail, testSmtpConnection, initializeEmailService, encryptString, decryptString } = require('../services/emailService');
const { welcomeTemplate, inviteTemplate, maintenanceTemplate, testMailTemplate } = require('../services/emailTemplates');
const { encrypt, decrypt } = require('../services/cryptoService');
const { logAudit } = require('../services/auditService');
const { getPublicFrontendUrl } = require('../utils/publicUrl');
const {
  getPangolinConfig,
  savePangolinConfig,
  publicConfig: getPublicPangolinConfig,
  testPangolinConnection,
  discoverPangolin,
  updatePublicationTargetIp,
  deletePublication
} = require('../services/pangolinService');
const { syncClusterTemplates, ensureClusterTemplates, listClusterTemplates, parseSourceNodes } = require('../services/templateService');
const { getClusterHealthDisplayConfig, saveClusterHealthDisplayConfig } = require('../services/clusterHealthDisplayService');
const { getHermesConfig, saveHermesConfig, regeneratePortalToken, buildConnectionCommand, testHermesConnection } = require('../services/hermesService');
const { registerHermesChatRoutes } = require('../services/hermesChatRoutes');
const { syncResourceAccessGrants, syncGroupResourceAccessGrants } = require('../services/resourceAccessService');
const { listEnabledClusterSettings, saveClusterBackupSettings } = require('../services/backupService');
const { getPortalMode, setPortalMode, MODES: PORTAL_MODES } = require('../services/portalModeService');

router.use(adminMiddleware);

function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function normalizeUrl(url) {
  return trimTrailingSlashes(String(url || '').trim());
}

function validateRole(role) {
  if (!Object.values(ROLES).includes(role)) {
    throw new AppError('Invalid role', HTTP_STATUS.BAD_REQUEST);
  }
}

function validatePassword(password, required = true) {
  if (!password && !required) return;
  // 1.4.197: same rules as everywhere else (text value, 8 to 200 characters, no well-known passwords)
  assertNewPassword(password, 'Password');
}

function validateSmtp({ smtpHost, smtpPort, smtpUser, smtpPassword }, passwordRequired = true) {
  if (!smtpHost || !smtpPort || !smtpUser || (passwordRequired && !smtpPassword)) {
    throw new AppError('SMTP host, port, user, and password are required', HTTP_STATUS.BAD_REQUEST);
  }

  const parsedPort = Number(smtpPort);
  if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
    throw new AppError('SMTP port is invalid', HTTP_STATUS.BAD_REQUEST);
  }
}

async function getStoredSmtpSettings() {
  const rows = await all(
    "SELECT key, value FROM settings WHERE key IN ('smtp_host', 'smtp_port', 'smtp_user', 'smtp_password')"
  );

  return rows.reduce((acc, row) => {
    acc[row.key] = row.value;
    return acc;
  }, {});
}

function resolveSmtpSettings(input, stored = {}) {
  const providedPassword = String(input.smtpPassword || '').trim();
  const shouldUseStoredPassword = !providedPassword || providedPassword === '***hidden***';

  return {
    smtpHost: String(input.smtpHost || stored.smtp_host || '').trim(),
    smtpPort: String(input.smtpPort || stored.smtp_port || '').trim(),
    smtpUser: String(input.smtpUser || stored.smtp_user || '').trim(),
    smtpPassword: shouldUseStoredPassword ? decryptString(stored.smtp_password || '') : input.smtpPassword
  };
}

function validateWebUrl(webUrl, label = 'Link') {
  if (!webUrl) return '';
  const normalized = String(webUrl).trim();
  if (!/^https?:\/\//i.test(normalized)) {
    throw new AppError(`${label} must start with http:// or https://`, HTTP_STATUS.BAD_REQUEST);
  }
  return normalized;
}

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

async function requirePangolinClusterAccess(clusterId) {
  const normalizedClusterId = Number(clusterId || 0) || null;
  if (!normalizedClusterId) return null;
  const cluster = await get('SELECT id, allow_publishing FROM proxmox_clusters WHERE id = ?', [normalizedClusterId]);
  if (!cluster) throw new AppError('Cluster not found', HTTP_STATUS.NOT_FOUND);
  if (Number(cluster.allow_publishing ?? 1) !== 1) {
    throw new AppError('Public access is disabled for this cluster', HTTP_STATUS.BAD_REQUEST);
  }
  return cluster;
}

function normalizeClusterLocation(input = {}) {
  const label = String(input.locationLabel || input.location_label || '').trim();
  const latRaw = input.locationLat ?? input.location_lat;
  const lonRaw = input.locationLon ?? input.location_lon;
  const lat = latRaw === '' || latRaw === null || latRaw === undefined ? null : Number(latRaw);
  const lon = lonRaw === '' || lonRaw === null || lonRaw === undefined ? null : Number(lonRaw);

  if (!label) {
    return { locationLabel: '', locationLat: null, locationLon: null };
  }
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    throw new AppError('Please select a valid location from the search results', HTTP_STATUS.BAD_REQUEST);
  }
  return {
    locationLabel: label,
    locationLat: lat,
    locationLon: lon
  };
}

async function searchLocations(query) {
  const search = String(query || '').trim();
  if (!search || search.length < 3) return [];

  const url = new URL('https://nominatim.openstreetmap.org/search');
  url.searchParams.set('q', search);
  url.searchParams.set('format', 'jsonv2');
  url.searchParams.set('addressdetails', '1');
  url.searchParams.set('limit', '5');

  const response = await fetch(url.toString(), {
    headers: {
      'User-Agent': 'UPC/3.1.0 (TechByGiusi)',
      'Accept': 'application/json'
    }
  });

  if (!response.ok) {
    throw new AppError('Location search failed', HTTP_STATUS.BAD_GATEWAY);
  }

  const results = await response.json();
  return (Array.isArray(results) ? results : []).map(item => ({
    label: item.display_name,
    lat: Number(item.lat),
    lon: Number(item.lon)
  })).filter(item => item.label && Number.isFinite(item.lat) && Number.isFinite(item.lon));
}

async function resolveClusterTestData(input) {
  const clusterId = input.clusterId || input.id;
  if (clusterId) {
    const cluster = await get('SELECT * FROM proxmox_clusters WHERE id = ?', [clusterId]);
    if (!cluster) throw new AppError('Cluster not found', HTTP_STATUS.NOT_FOUND);

    return {
      url: normalizeUrl(input.url || cluster.url),
      apiToken: String(input.apiToken || decrypt(cluster.api_token) || '').trim()
    };
  }

  return {
    url: normalizeUrl(input.url),
    apiToken: String(input.apiToken || '').trim()
  };
}


async function getResourceOwnership(resourceId) {
  const row = await get(`
    SELECT
      r.id,
      r.user_id,
      pm.id AS provisioned_id,
      pm.user_id AS provisioned_user_id
    FROM resources r
    LEFT JOIN provisioned_machines pm
      ON pm.cluster_id = r.cluster_id
     AND CAST(pm.vmid AS TEXT) = CAST(r.container_id AS TEXT)
    WHERE r.id = ?
  `, [resourceId]);

  if (!row) return null;

  return {
    exists: true,
    isSelfService: !!row.provisioned_id && String(row.provisioned_user_id || '') === String(row.user_id || '')
  };
}

async function assertResourceEditableByAdmin(resourceId, action = 'edited') {
  const ownership = await getResourceOwnership(resourceId);
  if (!ownership) throw new AppError('Resource not found', HTTP_STATUS.NOT_FOUND);
  if (ownership.isSelfService) {
    throw new AppError(`User-managed services cannot be ${action} by the admin`, HTTP_STATUS.FORBIDDEN);
  }
  return ownership;
}

async function getResourceRows(resourceId = null) {
  const where = resourceId === null ? '' : 'WHERE r.id = ?';
  const params = resourceId === null ? [] : [resourceId];
  return all(`
    SELECT
      r.*,
      pc.name as cluster_name,
      pc.url as cluster_url,
      pc.api_token,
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
      (
        SELECT asd.app_name FROM app_store_deployments asd
        WHERE asd.resource_id = r.id ORDER BY asd.id DESC LIMIT 1
      ) as app_store_app_name,
      (
        SELECT COALESCE(asd.app_id, 0) || ':' || (CASE WHEN a.icon IS NOT NULL THEN COALESCE(CAST(strftime('%s', a.updated_at) AS INTEGER), 1) ELSE 0 END) || ':' || asd.id
        FROM app_store_deployments asd
        LEFT JOIN app_store_apps a ON a.id = asd.app_id
        WHERE asd.resource_id = r.id ORDER BY asd.id DESC LIMIT 1
      ) as app_store_logo_ref
    FROM resources r
    JOIN proxmox_clusters pc ON r.cluster_id = pc.id
    LEFT JOIN users u ON r.user_id = u.id
    LEFT JOIN customer_groups cg ON r.group_id = cg.id
    LEFT JOIN provisioned_machines pm ON pm.cluster_id = r.cluster_id AND CAST(pm.vmid AS TEXT) = CAST(r.container_id AS TEXT)
    ${where}
    ORDER BY r.created_at DESC
  `, params);
}

// 1.5.158: who is using the portal right now ("Share with friends"; PRESENCE=0 switches it off)
router.get('/presence', async (req, res, next) => {
  try {
    res.json(await require('../services/presenceService').snapshot());
  } catch (err) {
    next(err);
  }
});

router.get('/users', async (req, res, next) => {
  try {
    const users = await all('SELECT id, email, name, role, preferred_language, preferred_theme, COALESCE(hermes_chat_enabled, 0) AS hermes_chat_enabled, COALESCE(hermes_apps_manage, 0) AS hermes_apps_manage, COALESCE(own_network_enabled, 1) AS own_network_enabled, COALESCE(mfa_enabled, 0) AS mfa_enabled, COALESCE(admin_mode_allowed, 0) AS admin_mode_allowed, CASE WHEN oidc_sub IS NULL THEN 0 ELSE 1 END AS oidc_linked, created_at FROM users WHERE admin_of_user_id IS NULL ORDER BY created_at DESC');
    res.json({ users });
  } catch (err) {
    next(err);
  }
});

// 1.4.161: invitation mail with a one-time link to set the own password (and optionally 2FA).
async function sendInviteMail(req, user) {
  const token = generateInviteToken(user.id, user.email, user.password_hash);
  const inviteLink = `${getPublicFrontendUrl(req)}/set-password?token=${encodeURIComponent(token)}`;
  const template = inviteTemplate({
    name: user.name, email: user.email, inviteLink, loginUrl: getPublicFrontendUrl(req), days: INVITE_DAYS,
    language: user.preferred_language || 'en', theme: user.preferred_theme || 'light'
  });
  try {
    await sendEmail(user.email, template.subject, template.text, template.html);
    return { sent: true, inviteLink };
  } catch (err) {
    console.error('Invite mail failed:', err.message);
    return { sent: false, error: err.message, inviteLink };
  }
}

router.post('/users', async (req, res, next) => {
  try {
    const { email, name, role = ROLES.USER, preferredLanguage = 'en', preferredTheme = 'light' } = req.body;
    // 1.4.161: either the admin sets the password (welcome mail) or the user gets an invitation link.
    const invite = req.body?.invite === true || req.body?.passwordMode === 'invite';
    const password = invite ? require('crypto').randomBytes(32).toString('base64url') : req.body?.password;
    const hermesChat = req.body?.hermes_chat_enabled === true || Number(req.body?.hermes_chat_enabled) === 1;
    const appsManage = hermesChat && (req.body?.hermes_apps_manage === true || Number(req.body?.hermes_apps_manage) === 1);
    // 1.4.146: new users start with their own network on; they change it themselves.
    const ownNetwork = true;
    const normalizedEmail = normalizeEmail(email);

    if (!normalizedEmail || !name) {
      throw new AppError('Email and name are required', HTTP_STATUS.BAD_REQUEST);
    }

    validateRole(role);
    validatePassword(password, true);

    const passwordHash = await bcryptjs.hash(password, 12);
    const existing = await get('SELECT id FROM users WHERE email = ?', [normalizedEmail]);
    if (existing) throw new AppError('A user with this email already exists', HTTP_STATUS.CONFLICT || 409);
    const result = await run(
      'INSERT INTO users (email, name, password_hash, role, preferred_language, preferred_theme, hermes_chat_enabled, hermes_apps_manage, own_network_enabled) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [normalizedEmail, String(name).trim(), passwordHash, role, ['de', 'en'].includes(String(preferredLanguage).toLowerCase()) ? String(preferredLanguage).toLowerCase() : 'en', ['light', 'dark'].includes(String(preferredTheme).toLowerCase()) ? String(preferredTheme).toLowerCase() : 'light', hermesChat ? 1 : 0, appsManage ? 1 : 0, ownNetwork ? 1 : 0]
    );

    await logAudit(req, 'admin.user_created', normalizedEmail);
    if (hermesChat) await logAudit(req, 'admin.user_hermes_chat.enable', normalizedEmail);
    if (appsManage) await logAudit(req, 'admin.user_hermes_apps_manage.enable', normalizedEmail);

    // 1.4.161: every new user gets a mail.
    const lang = ['de', 'en'].includes(String(preferredLanguage).toLowerCase()) ? String(preferredLanguage).toLowerCase() : 'en';
    const theme = ['light', 'dark'].includes(String(preferredTheme).toLowerCase()) ? String(preferredTheme).toLowerCase() : 'light';
    let mail;
    if (invite) {
      mail = await sendInviteMail(req, { id: result.lastID, email: normalizedEmail, name: String(name).trim(), password_hash: passwordHash, preferred_language: lang, preferred_theme: theme });
      await logAudit(req, 'admin.user_invited', normalizedEmail, mail.sent ? 'mail sent' : `mail failed: ${mail.error}`);
    } else {
      const template = welcomeTemplate({ name: String(name).trim(), email: normalizedEmail, loginUrl: getPublicFrontendUrl(req), language: lang, theme });
      try { await sendEmail(normalizedEmail, template.subject, template.text, template.html); mail = { sent: true }; }
      catch (err) { console.error('Welcome mail failed:', err.message); mail = { sent: false, error: err.message }; }
    }

    res.status(HTTP_STATUS.CREATED).json({
      user: {
        id: result.lastID,
        email: normalizedEmail,
        name: String(name).trim(),
        role,
        preferredLanguage: ['de', 'en'].includes(String(preferredLanguage).toLowerCase()) ? String(preferredLanguage).toLowerCase() : 'en',
        preferredTheme: ['light', 'dark'].includes(String(preferredTheme).toLowerCase()) ? String(preferredTheme).toLowerCase() : 'light'
      },
      invite,
      mail: { sent: !!mail?.sent, error: mail?.sent ? undefined : mail?.error },
      // the link is returned only when the mail could not be sent, so the admin can pass it on
      inviteLink: invite && !mail?.sent ? mail?.inviteLink : undefined
    });
  } catch (err) {
    next(err);
  }
});

// 1.4.161: send a new invitation link (the old one stops working).
router.post('/users/:id/invite', async (req, res, next) => {
  try {
    const user = await get('SELECT id, email, name, password_hash, preferred_language, preferred_theme FROM users WHERE id = ?', [req.params.id]);
    if (!user) throw new AppError('User not found', HTTP_STATUS.NOT_FOUND);
    // a fresh random password: the previous link and any old password stop working
    const passwordHash = await bcryptjs.hash(require('crypto').randomBytes(32).toString('base64url'), 12);
    await run('UPDATE users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [passwordHash, user.id]);
    await revokeUserSessions(user.id);
    const mail = await sendInviteMail(req, { ...user, password_hash: passwordHash });
    await logAudit(req, 'admin.user_invited', user.email, mail.sent ? 'mail sent (again)' : `mail failed: ${mail.error}`);
    res.json({ mail: { sent: mail.sent, error: mail.sent ? undefined : mail.error }, inviteLink: mail.sent ? undefined : mail.inviteLink });
  } catch (err) { next(err); }
});

router.put('/users/:id', async (req, res, next) => {
  try {
    const userId = req.params.id;
    const { email, name, role, password, changePassword = false } = req.body;

    const user = await get('SELECT * FROM users WHERE id = ?', [userId]);
    // 1.5.17: admin mode accounts are managed through the user they belong to.
    if (!user || user.admin_of_user_id) {
      throw new AppError('User not found', HTTP_STATUS.NOT_FOUND);
    }

    const nextEmail = email !== undefined ? normalizeEmail(email) : user.email;
    const nextName = name !== undefined ? String(name || '').trim() : user.name;
    const nextRole = role || user.role;

    if (!nextEmail || !nextName) {
      throw new AppError('Email and name are required', HTTP_STATUS.BAD_REQUEST);
    }
    validateRole(nextRole);
    // 1.4.197: the portal always keeps one administrator. Without one nobody could manage it
    // and the first-time setup would open again.
    if (user.role === ROLES.ADMIN && nextRole !== ROLES.ADMIN) {
      const admins = await get('SELECT COUNT(*) AS n FROM users WHERE role = ? AND admin_of_user_id IS NULL', [ROLES.ADMIN]);
      if (Number(admins?.n || 0) <= 1) throw new AppError('The last administrator cannot be changed to a normal user', HTTP_STATUS.BAD_REQUEST);
    }

    const duplicate = await get(
      'SELECT id FROM users WHERE email = ? AND id != ?',
      [nextEmail, userId]
    );
    if (duplicate) {
      throw new AppError('A user with this email address already exists', HTTP_STATUS.CONFLICT);
    }

    let passwordHash = user.password_hash;
    if (changePassword === true) {
      validatePassword(password, true);
      passwordHash = await bcryptjs.hash(password, 12);
    }

    const hermesChat = req.body?.hermes_chat_enabled === undefined
      ? Number(user.hermes_chat_enabled || 0) === 1
      : (req.body.hermes_chat_enabled === true || Number(req.body.hermes_chat_enabled) === 1);
    const previousAppsManage = Number(user.hermes_apps_manage || 0) === 1;
    const appsManage = hermesChat && (req.body?.hermes_apps_manage === undefined
      ? previousAppsManage
      : (req.body.hermes_apps_manage === true || Number(req.body.hermes_apps_manage) === 1));
    const previousOwnNetwork = user.own_network_enabled === null || user.own_network_enabled === undefined ? true : Number(user.own_network_enabled) === 1;
    // 1.4.146: the user decides about his own network (Settings > Network); admin saves keep it.
    const ownNetwork = previousOwnNetwork;
    // 1.5.17: "allow switching to the administration" (admin mode, own tab) – regular users only.
    const previousAdminMode = Number(user.admin_mode_allowed || 0) === 1;
    const adminModeAllowed = nextRole === ROLES.USER && (req.body?.admin_mode_allowed === undefined
      ? previousAdminMode
      : (req.body.admin_mode_allowed === true || Number(req.body.admin_mode_allowed) === 1));
    const result = await run(
      `UPDATE users
       SET email = ?, name = ?, role = ?, password_hash = ?, hermes_chat_enabled = ?, hermes_apps_manage = ?, own_network_enabled = ?, admin_mode_allowed = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [nextEmail, nextName, nextRole, passwordHash, hermesChat ? 1 : 0, appsManage ? 1 : 0, ownNetwork ? 1 : 0, adminModeAllowed ? 1 : 0, userId]
    );
    if (adminModeAllowed !== previousAdminMode) {
      await logAudit(req, adminModeAllowed ? 'admin.user_admin_mode.enable' : 'admin.user_admin_mode.disable', nextEmail);
    }
    if (!adminModeAllowed || nextRole !== ROLES.USER) await require('../services/adminModeService').endForOwner(user.id);
    if (appsManage !== previousAppsManage) {
      await logAudit(req, appsManage ? 'admin.user_hermes_apps_manage.enable' : 'admin.user_hermes_apps_manage.disable', nextEmail);
    }
    // 1.4.0: a new role, e-mail or password ends all sessions of that user.
    if (user.id !== req.user.id && (nextRole !== user.role || passwordHash !== user.password_hash || nextEmail !== user.email)) {
      await revokeUserSessions(user.id);
    } else if (user.id === req.user.id && passwordHash !== user.password_hash) {
      await revokeUserSessions(user.id, { exceptSid: req.user.sid });
    }
    if (ownNetwork !== previousOwnNetwork) {
      await logAudit(req, ownNetwork ? 'admin.user_own_network.enable' : 'admin.user_own_network.disable', nextEmail);
      require('../services/ownNetworkService').scheduleOwnNetworkSync(1000);
    }
    if (hermesChat !== (Number(user.hermes_chat_enabled || 0) === 1)) {
      await logAudit(req, hermesChat ? 'admin.user_hermes_chat.enable' : 'admin.user_hermes_chat.disable', nextEmail);
    }

    if (result.changes !== 1) {
      throw new AppError('User could not be updated', HTTP_STATUS.INTERNAL_SERVER_ERROR);
    }

    const updated = await get(
      'SELECT id, email, name, role, preferred_language, COALESCE(hermes_chat_enabled, 0) AS hermes_chat_enabled, COALESCE(hermes_apps_manage, 0) AS hermes_apps_manage, COALESCE(own_network_enabled, 1) AS own_network_enabled, created_at, updated_at FROM users WHERE id = ?',
      [userId]
    );

    if (!updated || updated.email !== nextEmail) {
      throw new AppError('User email could not be updated', HTTP_STATUS.INTERNAL_SERVER_ERROR);
    }

    const emailChange = user.email !== updated.email ? `${user.email} -> ${updated.email}` : updated.email;
    await logAudit(req, 'admin.user_updated', emailChange);

    res.json({ user: updated });
  } catch (err) {
    next(err);
  }
});

// 1.4.0: security – reset a user's second factor, MFA policy.
router.post('/users/:id/mfa-reset', async (req, res, next) => {
  try {
    const user = await get('SELECT id, email FROM users WHERE id = ?', [req.params.id]);
    if (!user) throw new AppError('User not found', HTTP_STATUS.NOT_FOUND);
    await require('../services/mfaService').disable(user.id);
    await revokeUserSessions(user.id, { exceptSid: user.id === req.user.id ? req.user.sid : null });
    await logAudit(req, 'admin.user_mfa.reset', user.email);
    res.json({ message: 'Two-factor authentication was reset' });
  } catch (err) { next(err); }
});

router.get('/security-policy', async (req, res, next) => {
  try { res.json({ policy: await require('../services/mfaService').getPolicy() }); }
  catch (err) { next(err); }
});

router.put('/security-policy', async (req, res, next) => {
  try {
    // 1.5.18: the sign-in security of the portal is not changed from the admin mode of a user.
    if (req.user.adminModeOf) throw new AppError('Not available in the admin mode. Change this in your own account.', HTTP_STATUS.FORBIDDEN);
    const mfaService = require('../services/mfaService');
    const policy = await mfaService.savePolicy(req.body || {});
    await logAudit(req, 'admin.security_policy.update', 'security', `mfaAdmins=${policy.mfaAdmins} mfaUsers=${policy.mfaUsers} loginAlerts=${policy.loginAlerts}`);
    res.json({ policy });
  } catch (err) { next(err); }
});

// 1.4.186: single sign-on with Pocket ID (OpenID Connect)
const oidcError = (err) => (err.statusCode && !(err instanceof AppError) ? new AppError(err.message, err.statusCode) : err);
router.get('/oidc-settings', async (req, res, next) => {
  try { res.json({ settings: await require('../services/oidcService').adminView() }); }
  catch (err) { next(oidcError(err)); }
});
router.put('/oidc-settings', async (req, res, next) => {
  try {
    const settings = await require('../services/oidcService').saveConfig(req.body || {});
    await logAudit(req, 'admin.oidc.update', 'sso', `enabled=${settings.enabled} issuer=${settings.issuer} client=${settings.clientId}`);
    res.json({ settings });
  } catch (err) { next(oidcError(err)); }
});
router.post('/oidc-settings/test', async (req, res, next) => {
  try { res.json({ result: await require('../services/oidcService').testProvider(req.body || {}) }); }
  catch (err) { next(oidcError(err)); }
});

router.delete('/users/:id', async (req, res, next) => {
  try {
    const userId = req.params.id;
    const user = await get('SELECT * FROM users WHERE id = ?', [userId]);

    if (!user) {
      throw new AppError('User not found', HTTP_STATUS.NOT_FOUND);
    }

    if (user.admin_of_user_id) throw new AppError('User not found', HTTP_STATUS.NOT_FOUND);
    if (user.id === req.user.id || Number(user.id) === Number(req.user.adminModeOf)) {
      throw new AppError('Cannot delete your own account', HTTP_STATUS.BAD_REQUEST);
    }
    if (user.role === ROLES.ADMIN) {
      const admins = await get('SELECT COUNT(*) AS n FROM users WHERE role = ? AND admin_of_user_id IS NULL', [ROLES.ADMIN]);
      if (Number(admins?.n || 0) <= 1) throw new AppError('The last administrator cannot be deleted', HTTP_STATUS.BAD_REQUEST);
    }

    await revokeUserSessions(user.id);
    await require('../services/adminModeService').deleteForOwner(user.id);
    await run('DELETE FROM users WHERE id = ?', [userId]);
    await logAudit(req, 'admin.user.delete', user.email);
    require('../services/presenceService').forgetUser(user.id); // 1.5.158
    res.json({ message: 'User deleted successfully' });
  } catch (err) {
    next(err);
  }
});


router.get('/geocode', async (req, res, next) => {
  try {
    const results = await searchLocations(req.query.q || '');
    res.json({ results });
  } catch (err) {
    next(err);
  }
});

router.get('/clusters', async (req, res, next) => {
  try {
    const clusters = await all(`
      SELECT id, name, url, created_at,
             allow_provisioning, allow_publishing, allow_backups, COALESCE(allow_node_patch, 1) AS allow_node_patch, allow_types, vmid_min, vmid_max, ip_start, ip_end, ip_prefix,
             gateway, bridge, storage, template_storage, iso_storage, max_cores, max_memory_mb, max_disk_gb,
             location_label, location_lat, location_lon
      FROM proxmox_clusters ORDER BY created_at DESC
    `);
    res.json({ clusters });
  } catch (err) {
    next(err);
  }
});

router.post('/clusters/:id/tiks-connector-key', async (req, res, next) => {
  try {
    const node = String(req.body?.node || '');
    const token = await tiksConnector.issueToken(req.params.id, node);
    await logAudit(req, 'tiks.connector.key.issue', `cluster:${req.params.id}`, `node:${node}`);
    res.set('Cache-Control', 'no-store');
    res.json({ node, token, message: 'Copy this node key now. Creating another key for the same node invalidates the old one.' });
  } catch (error) { next(error); }
});

router.get('/clusters/:id/tiks-connector/:node', async (req, res, next) => {
  try {
    const cluster = await get('SELECT id FROM proxmox_clusters WHERE id = ?', [req.params.id]);
    if (!cluster) return res.status(404).json({ error: 'Cluster not found' });
    res.json(await tiksConnector.status(req.params.id, req.params.node));
  } catch (error) { next(error); }
});

// 1.5.151: Tiks with an older version on all clusters, for the banner on the administrator overview
function plainTikVersion(value) { return String(value || '').trim().replace(/^v(?=\d)/i, ''); }
router.get('/tiks-updates', async (req, res, next) => {
  try {
    const latest = tiksConnector.latest();
    const clusters = await all('SELECT id, name FROM proxmox_clusters ORDER BY id');
    const result = [];
    for (const cluster of clusters) {
      const state = await tiksConnector.statusAll(cluster.id, []).catch(() => ({ nodes: [] }));
      const nodes = (state.nodes || [])
        .filter((item) => item.connected && (plainTikVersion(item.connectorVersion) !== plainTikVersion(latest.connectorVersion) || plainTikVersion(item.helperVersion) !== plainTikVersion(latest.helperVersion)))
        .map((item) => item.node);
      if (nodes.length) result.push({ id: cluster.id, name: cluster.name, nodes });
    }
    res.json({ total: result.reduce((sum, item) => sum + item.nodes.length, 0), latest: plainTikVersion(latest.connectorVersion), clusters: result });
  } catch (error) { next(error); }
});

router.get('/clusters/:id/tiks-connectors', async (req, res, next) => {
  try {
    const cluster = await get('SELECT id FROM proxmox_clusters WHERE id = ?', [req.params.id]);
    if (!cluster) return res.status(404).json({ error: 'Cluster not found' });
    const result = await tiksConnector.statusAll(req.params.id, []);
    res.json({ ...result, latest: tiksConnector.latest() });
  } catch (error) { next(error); }
});

// 1.5.114: fallback address of the portal for all Tiks (for example its IP in the local network)
router.get('/tiks-fallback', async (req, res, next) => {
  try { res.json({ url: await tiksConnector.fallbackUrl(), ...tiksConnector.fallbackInfo() }); } catch (error) { next(error); }
});
router.put('/tiks-fallback', async (req, res, next) => {
  try {
    const url = await tiksConnector.setFallbackUrl(req.body?.url || '');
    await logAudit(req, 'tiks.fallback.update', 'tiks', url || 'none');
    res.json({ url, ...tiksConnector.fallbackInfo() });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
});

// 1.5.115: portal address for all Tiks (agent 1.8.0 moves to it after a change of the domain)
router.get('/tiks-portal-url', async (req, res, next) => {
  try { res.json({ url: await tiksConnector.portalUrl(), ...tiksConnector.portalUrlInfo() }); } catch (error) { next(error); }
});
router.put('/tiks-portal-url', async (req, res, next) => {
  try {
    const url = await tiksConnector.setPortalUrl(req.body?.url || '');
    await logAudit(req, 'tiks.portal_url.update', 'tiks', url || 'none');
    res.json({ url, ...tiksConnector.portalUrlInfo() });
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
});

router.post('/clusters/:id/tiks-connector/:node/update', async (req, res, next) => {
  try {
    const cluster = await get('SELECT id FROM proxmox_clusters WHERE id = ?', [req.params.id]);
    if (!cluster) return res.status(404).json({ error: 'Cluster not found' });
    const result = await tiksConnector.requestUpdate(req.params.id, req.params.node);
    await logAudit(req, 'tiks.connector.update', `cluster:${req.params.id}`, `node:${req.params.node}`);
    res.json(result);
  } catch (error) { next(error); }
});

// 1.4.1: cluster stats (all nodes, storages) are cached – fresh for 15 s,
// up to 5 minutes old they are returned at once and refreshed in the
// background, so the admin dashboard no longer waits for Proxmox each time.
const clusterStatsCache = new Map();
function cachedClusterDashboardStats(cluster) {
  const key = `${cluster.id}|${cluster.url}`;
  const hit = clusterStatsCache.get(key);
  const age = hit ? Date.now() - hit.at : Infinity;
  if (hit?.value && age < 15 * 1000) return Promise.resolve(hit.value);
  const refresh = () => {
    if (hit?.refreshing) return hit.refreshing;
    const promise = getClusterDashboardStats(normalizeUrl(cluster.url), decrypt(cluster.api_token))
      .then((value) => { clusterStatsCache.set(key, { at: Date.now(), value }); return value; })
      .catch((err) => { if (hit) hit.refreshing = null; throw err; });
    if (hit) hit.refreshing = promise;
    return promise;
  };
  if (hit?.value && age < 5 * 60 * 1000) {
    refresh().catch(() => { /* keep the cached value */ });
    return Promise.resolve(hit.value);
  }
  return refresh();
}

router.get('/cluster-stats', async (req, res, next) => {
  try {
    const clusters = await all('SELECT id, name, url, api_token, location_label, location_lat, location_lon FROM proxmox_clusters ORDER BY created_at DESC');
    const settled = await Promise.allSettled(clusters.map(async (cluster) => {
      const stats = await cachedClusterDashboardStats(cluster);
      return {
        id: cluster.id,
        name: cluster.name,
        url: cluster.url,
        location_label: cluster.location_label || '',
        location_lat: cluster.location_lat,
        location_lon: cluster.location_lon,
        ...stats
      };
    }));

    const clusterStats = settled.map((result, index) => {
      const cluster = clusters[index];
      if (result.status === 'fulfilled') return result.value;
      return {
        id: cluster.id,
        name: cluster.name,
        url: cluster.url,
        location_label: cluster.location_label || '',
        location_lat: cluster.location_lat,
        location_lon: cluster.location_lon,
        nodes: [],
        totals: { nodes: 0, online: 0, cpuPercent: 0, mem: 0, maxmem: 0, memPercent: 0, rootUsed: 0, rootTotal: 0, rootPercent: 0, storageUsed: 0, storageTotal: 0, storagePercent: 0 },
        error: result.reason?.message || 'Cluster status unavailable'
      };
    });

    res.json({ clusters: clusterStats });
  } catch (err) {
    next(err);
  }
});

// 1.5.97: cluster health for the overview of "Only for me" (quorum, nodes, guests, storage, Ceph).
// CLUSTER_HEALTH=0 switches it off (the overview shows the tiles of 1.5.96 again).
router.get('/cluster-health', async (req, res, next) => {
  try {
    if (process.env.CLUSTER_HEALTH === '0') return res.json({ disabled: true, clusters: [] });
    const health = require('../services/clusterHealthService');
    const clusters = await all('SELECT id, name, url, api_token FROM proxmox_clusters ORDER BY created_at ASC');
    const list = await Promise.all(clusters.map(async (cluster) => {
      const url = normalizeUrl(cluster.url);
      try {
        const [stats, extras] = await Promise.all([cachedClusterDashboardStats(cluster), health.clusterExtras(url, decrypt(cluster.api_token))]);
        const nodes = (stats.nodes || []).map((node) => ({
          node: node.node, status: node.status, cpuPercent: node.cpuPercent, maxcpu: node.maxcpu, mem: node.mem, maxmem: node.maxmem, memPercent: node.memPercent,
          rootUsed: node.rootUsed, rootTotal: node.rootTotal, rootPercent: node.rootPercent, uptime: node.uptime, loadavg: node.loadavg || [],
          temperature: node.temperature?.max ?? node.temperature?.current ?? null, error: node.error || null
        }));
        const cores = nodes.reduce((sum, node) => sum + Number(node.maxcpu || 0), 0);
        return { id: cluster.id, name: cluster.name, error: null, quorate: extras.quorate, clusterName: extras.clusterName, nodes,
          totals: { ...stats.totals, cores }, guests: extras.guests, storages: health.storageList(stats.nodes || []), ceph: extras.ceph };
      } catch (err) {
        return { id: cluster.id, name: cluster.name, error: err.message || 'Cluster status unavailable', nodes: [], totals: null, guests: null, storages: [], ceph: null };
      }
    }));
    let patches = null;
    try {
      const row = await get(`SELECT SUM(CASE WHEN state = 'updates' THEN 1 ELSE 0 END) AS pending, SUM(reboot_required) AS restart FROM patch_targets WHERE state != 'windows' AND ${require('../services/patchService').NODE_OFF_FILTER}`).catch(() => get("SELECT SUM(CASE WHEN state = 'updates' THEN 1 ELSE 0 END) AS pending, SUM(reboot_required) AS restart FROM patch_targets WHERE state != 'windows'"));
      patches = { systems: Number(row?.pending || 0), restart: Number(row?.restart || 0) };
    } catch (_) { patches = null; } // table does not exist before the first check
    let security = null;
    try { security = await require('../services/patchService').securityAlerts(); } catch (_) { security = null; } // 1.5.100
    res.json({ clusters: list, patches, security });
  } catch (err) { next(err); }
});

router.get('/dashboard-summary', async (req, res, next) => {
  try {
    const [publicationRow, provisioningRow, maintenanceRows] = await Promise.all([
      get('SELECT COUNT(*) AS total FROM resource_publications'),
      get("SELECT COUNT(*) AS total FROM provisioning_jobs WHERE status IN ('queued', 'running', 'processing')"),
      all(`SELECT id, title, message, severity, starts_at, ends_at, notify_users
           FROM maintenance_windows
           ORDER BY starts_at DESC
           LIMIT 100`)
    ]);

    res.json({
      publicationCount: Number(publicationRow?.total || 0),
      activeProvisioning: Number(provisioningRow?.total || 0),
      maintenance: maintenanceRows || []
    });
  } catch (err) {
    next(err);
  }
});

router.post('/clusters', async (req, res, next) => {
  try {
    const { name, url, apiToken } = req.body;
    const normalizedUrl = normalizeUrl(url);
    const location = normalizeClusterLocation(req.body || {});

    if (!name || !normalizedUrl || !apiToken) {
      throw new AppError('Name, URL, and API token are required', HTTP_STATUS.BAD_REQUEST);
    }

    const testResult = await testConnection(normalizedUrl, String(apiToken).trim());
    if (!testResult.success) {
      throw new AppError(`Failed to connect to Proxmox: ${testResult.message}`, HTTP_STATUS.BAD_REQUEST);
    }

    const allowProvisioning = req.body.allowProvisioning ? 1 : 0;
    const allowPublishing = req.body.allowPublishing !== undefined ? (req.body.allowPublishing ? 1 : 0) : 1;
    const allowBackups = req.body.allowBackups ? 1 : 0;
    const allowNodePatch = req.body.allowNodePatch === false ? 0 : 1; // 1.5.140

    const result = await run(
      'INSERT INTO proxmox_clusters (name, url, api_token, allow_provisioning, allow_publishing, allow_backups, allow_node_patch, location_label, location_lat, location_lon) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [String(name).trim(), normalizedUrl, encrypt(String(apiToken).trim()), allowProvisioning, allowPublishing, allowBackups, allowNodePatch, location.locationLabel || null, location.locationLat, location.locationLon]
    );

    await logAudit(req, 'cluster.create', `cluster:${result.lastID}`, String(name).trim());

    res.status(HTTP_STATUS.CREATED).json({
      cluster: {
        id: result.lastID,
        name: String(name).trim(),
        url: normalizedUrl,
        location_label: location.locationLabel || '',
        location_lat: location.locationLat,
        location_lon: location.locationLon,
        allow_publishing: allowPublishing,
        allow_backups: allowBackups,
        allow_node_patch: allowNodePatch
      }
    });
  } catch (err) {
    next(err);
  }
});

/* ------------------------------------------------------------ BACKUPS ---- */
router.get('/backup-settings', async (req, res, next) => {
  try {
    res.json({ clusters: await listEnabledClusterSettings() });
  } catch (err) {
    next(err);
  }
});

router.put('/backup-settings/:clusterId', async (req, res, next) => {
  try {
    const settings = await saveClusterBackupSettings(req.params.clusterId, req.body || {});
    await logAudit(req, 'settings.backups.update', `cluster:${req.params.clusterId}:backups`, `storage=${settings.backupStorage}; backups=${settings.maxBackups}; snapshots=${settings.maxSnapshots}`);
    res.json({ settings });
  } catch (err) {
    if (/not found/i.test(err.message)) return next(new AppError(err.message, HTTP_STATUS.NOT_FOUND));
    if (/disabled|required|allowed|schedule/i.test(err.message)) return next(new AppError(err.message, HTTP_STATUS.BAD_REQUEST));
    next(err);
  }
});

/**
 * Provisioning config is separated from the base cluster form.
 * It lives under Settings and is edited via PUT /clusters/:id/provisioning.
 */
function safeParseList(json) {
  try {
    const parsed = JSON.parse(json || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function normalizeProvisioning(body, existing = {}, { optionalPools = false } = {}) {
  const toInt = (value, fallback = null) => {
    const parsed = parseInt(value, 10);
    return Number.isInteger(parsed) ? parsed : fallback;
  };
  const isIp = (value) => /^(\d{1,3}\.){3}\d{1,3}$/.test(String(value || '').trim());

  const allowProvisioning = (body.allowProvisioning ?? existing.allow_provisioning) ? 1 : 0;
  // Self-service is intentionally limited to LXC containers. VM creation
  // remains an admin-only task in Proxmox.
  const allowTypes = 'ct';

  const vmidMin = toInt(body.vmidMin ?? existing.vmid_min);
  const vmidMax = toInt(body.vmidMax ?? existing.vmid_max);
  const ipStart = body.ipStart ?? existing.ip_start;
  const ipEnd = body.ipEnd ?? existing.ip_end;
  const gateway = body.gateway ?? existing.gateway;

  // 1.5.147: in "Only for me" (UPC) both are optional: empty VMID range = next free ID, empty pool = static IP or DHCP per container
  const blank = (value) => value === null || value === undefined || String(value).trim() === '';
  const noVmidRange = optionalPools && blank(vmidMin) && blank(vmidMax);
  const noIpPool = optionalPools && blank(ipStart) && blank(ipEnd) && blank(gateway);
  if (allowProvisioning) {
    if (!noVmidRange && (!vmidMin || !vmidMax || vmidMin < 100 || vmidMax < vmidMin)) {
      throw new AppError('VMID range is invalid', HTTP_STATUS.BAD_REQUEST);
    }
    if (!noIpPool && (!isIp(ipStart) || !isIp(ipEnd) || !isIp(gateway))) {
      throw new AppError('IP range or gateway is invalid', HTTP_STATUS.BAD_REQUEST);
    }
  }

  const toJsonList = (value, fallbackJson) => {
    if (value === undefined) return fallbackJson ?? null;
    if (!Array.isArray(value)) return fallbackJson ?? null;
    const clean = value.map(v => String(v)).filter(Boolean);
    return clean.length ? JSON.stringify(clean) : null;
  };

  const allowedTemplates = toJsonList(body.allowedTemplates, existing.allowed_templates ?? null);
  // Which templates users may deploy is decided per template on the Templates page
  // (template_profiles.enabled). allowed_templates is only kept as the initial
  // default for newly discovered templates, so it is no longer required here.

  return {
    allowProvisioning,
    allowTypes,
    vmidMin,
    vmidMax,
    ipStart: isIp(ipStart) ? String(ipStart).trim() : null,
    ipEnd: isIp(ipEnd) ? String(ipEnd).trim() : null,
    ipPrefix: Math.min(Math.max(toInt(body.ipPrefix ?? existing.ip_prefix, 24), 8), 32),
    gateway: isIp(gateway) ? String(gateway).trim() : null,
    bridge: String(body.bridge ?? existing.bridge ?? 'vmbr0').trim(),
    storage: String(body.storage ?? existing.storage ?? 'local').trim(),
    templateStorage: String(body.templateStorage ?? existing.template_storage ?? 'local').trim(),
    isoStorage: String(existing.iso_storage ?? 'local').trim(),
    allowedTemplates,
    allowedIsos: null,
    maxCores: Math.min(Math.max(toInt(body.maxCores ?? existing.max_cores, 2), 1), 64),
    maxMemoryMb: Math.min(Math.max(toInt(body.maxMemoryMb ?? existing.max_memory_mb, 2048), 256), 262144),
    maxDiskGb: Math.min(Math.max(toInt(body.maxDiskGb ?? existing.max_disk_gb, 20), 4), 128)
  };
}

router.put('/clusters/:id', async (req, res, next) => {
  try {
    const clusterId = req.params.id;
    const { name, url, apiToken } = req.body;
    const cluster = await get('SELECT * FROM proxmox_clusters WHERE id = ?', [clusterId]);

    if (!cluster) {
      throw new AppError('Cluster not found', HTTP_STATUS.NOT_FOUND);
    }

    const nextName = String(name || cluster.name).trim();
    const nextUrl = normalizeUrl(url || cluster.url);
    const nextToken = String(apiToken || decrypt(cluster.api_token)).trim();
    const location = normalizeClusterLocation({
      locationLabel: req.body.locationLabel !== undefined ? req.body.locationLabel : cluster.location_label,
      locationLat: req.body.locationLat !== undefined ? req.body.locationLat : cluster.location_lat,
      locationLon: req.body.locationLon !== undefined ? req.body.locationLon : cluster.location_lon
    });

    if (!nextName || !nextUrl || !nextToken) {
      throw new AppError('Name, URL, and API token are required', HTTP_STATUS.BAD_REQUEST);
    }

    const connectionChanged = nextUrl !== normalizeUrl(cluster.url) || !!String(apiToken || '').trim();
    if (connectionChanged) {
      const testResult = await testConnection(nextUrl, nextToken);
      if (!testResult.success) {
        throw new AppError(`Failed to connect to Proxmox: ${testResult.message}`, HTTP_STATUS.BAD_REQUEST);
      }
    }

    // Toggle-only changes, including publishing, remain possible while a cluster is temporarily offline.
    // Detailed provisioning config is managed under Settings.
    const allowProvisioning = req.body.allowProvisioning !== undefined
      ? (req.body.allowProvisioning ? 1 : 0)
      : cluster.allow_provisioning;
    const allowPublishing = req.body.allowPublishing !== undefined
      ? (req.body.allowPublishing ? 1 : 0)
      : Number(cluster.allow_publishing ?? 1);
    const allowBackups = req.body.allowBackups !== undefined
      ? (req.body.allowBackups ? 1 : 0)
      : Number(cluster.allow_backups ?? 0);
    const allowNodePatch = req.body.allowNodePatch !== undefined
      ? (req.body.allowNodePatch ? 1 : 0)
      : Number(cluster.allow_node_patch ?? 1); // 1.5.140

    await run(
      'UPDATE proxmox_clusters SET name = ?, url = ?, api_token = ?, allow_provisioning = ?, allow_publishing = ?, allow_backups = ?, allow_node_patch = ?, location_label = ?, location_lat = ?, location_lon = ? WHERE id = ?',
      [nextName, nextUrl, encrypt(nextToken), allowProvisioning, allowPublishing, allowBackups, allowNodePatch, location.locationLabel || null, location.locationLat, location.locationLon, clusterId]
    );
    if (!allowBackups) {
      await run('UPDATE backup_schedules SET enabled = 0, updated_at = CURRENT_TIMESTAMP WHERE resource_id IN (SELECT id FROM resources WHERE cluster_id = ?)', [clusterId]);
    }

    await logAudit(req, 'cluster.update', `cluster:${clusterId}`, `${nextName}; publishing=${allowPublishing ? 'enabled' : 'disabled'}; backups=${allowBackups ? 'enabled' : 'disabled'}`);
    res.json({ cluster: { id: Number(clusterId), name: nextName, url: nextUrl, location_label: location.locationLabel || '', location_lat: location.locationLat, location_lon: location.locationLon, allow_node_patch: allowNodePatch, allow_publishing: allowPublishing, allow_backups: allowBackups } });
  } catch (err) {
    next(err);
  }
});

/**
 * Full provisioning config for a cluster (Settings → Self-Service).
 */
router.get('/clusters/:id/provisioning', async (req, res, next) => {
  try {
    const cluster = await get('SELECT * FROM proxmox_clusters WHERE id = ?', [req.params.id]);
    if (!cluster) throw new AppError('Cluster not found', HTTP_STATUS.NOT_FOUND);
    if (!cluster.allow_provisioning) {
      throw new AppError('Self-service is disabled for this cluster. Enable it in Cluster settings first.', HTTP_STATUS.BAD_REQUEST);
    }

    res.json({
      provisioning: {
        allowProvisioning: true,
        allowTypes: 'ct',
        vmidMin: cluster.vmid_min ?? '',
        vmidMax: cluster.vmid_max ?? '',
        ipStart: cluster.ip_start || '',
        ipEnd: cluster.ip_end || '',
        ipPrefix: cluster.ip_prefix ?? 24,
        gateway: cluster.gateway || '',
        bridge: cluster.bridge || 'vmbr0',
        storage: cluster.storage || 'local',
        templateStorage: cluster.template_storage || 'local',
        isoStorage: cluster.iso_storage || 'local',
        allowedTemplates: safeParseList(cluster.allowed_templates),
        allowedIsos: safeParseList(cluster.allowed_isos),
        maxCores: cluster.max_cores ?? 2,
        maxMemoryMb: cluster.max_memory_mb ?? 2048,
        maxDiskGb: Math.min(cluster.max_disk_gb ?? 20, 128),
        rdpGatewayHost: cluster.rdp_gateway_host || '',
        rdpGatewayPort: cluster.rdp_gateway_port ?? 4822,
        rdpGatewayTls: Number(cluster.rdp_gateway_tls ?? 1) === 1,
        rdpGatewayFingerprint: cluster.rdp_gateway_fingerprint || ''
      }
    });
  } catch (err) {
    next(err);
  }
});

// 1.4.38: test a remote desktop gateway before saving it.
router.post('/clusters/:id/rdp-gateway/test', async (req, res, next) => {
  try {
    const rdp = require('../services/rdpService');
    const host = String(req.body?.host || '').trim();
    if (!host || !/^[A-Za-z0-9.-]{1,253}$/.test(host)) throw new AppError('Invalid gateway host', HTTP_STATUS.BAD_REQUEST);
    const gateway = rdp.gatewayFromCluster({ rdp_gateway_host: host, rdp_gateway_port: req.body?.port, rdp_gateway_tls: 1, rdp_gateway_fingerprint: req.body?.fingerprint });
    const result = await rdp.probeGateway(gateway, 4000);
    let fingerprint = '';
    if (result === 'cert' || result === 'ok') {
      // Show the presented fingerprint so the admin can pin it.
      fingerprint = await new Promise((resolve) => {
        const socket = require('tls').connect({ host: gateway.host, port: gateway.port, rejectUnauthorized: false, servername: require('net').isIP(gateway.host) ? undefined : gateway.host });
        const timer = setTimeout(() => { socket.destroy(); resolve(''); }, 4000);
        socket.once('secureConnect', () => { clearTimeout(timer); const value = socket.getPeerCertificate()?.fingerprint256 || ''; socket.destroy(); resolve(value); });
        socket.once('error', () => { clearTimeout(timer); resolve(''); });
      });
    }
    res.json({ result, fingerprint });
  } catch (err) { next(err); }
});

// 1.3.134: re-apply outbound isolation for all self-service containers and apps.
router.post('/self-service/firewall-repair', async (req, res, next) => {
  try {
    const summary = await require('../services/firewallRepairService').repairAll();
    await logAudit(req, 'admin.selfservice.firewall_repair', 'self-service', `${summary.repaired}/${summary.total} containers`);
    res.json(summary);
  } catch (err) { next(err); }
});

router.put('/clusters/:id/provisioning', async (req, res, next) => {
  try {
    const cluster = await get('SELECT * FROM proxmox_clusters WHERE id = ?', [req.params.id]);
    if (!cluster) throw new AppError('Cluster not found', HTTP_STATUS.NOT_FOUND);

    if (!cluster.allow_provisioning) {
      throw new AppError('Self-service is disabled for this cluster. Enable it in Cluster settings first.', HTTP_STATUS.BAD_REQUEST);
    }

    const optionalPools = await require('../services/lxcCustomOptions').personalUpc(); // 1.5.147
    const provisioning = normalizeProvisioning({ ...req.body, allowProvisioning: true }, cluster, { optionalPools });
    const effectiveAllowProvisioning = 1;
    const activationWarning = null;

    await run(
      `UPDATE proxmox_clusters SET
        allow_provisioning = ?, allow_types = ?, vmid_min = ?, vmid_max = ?, ip_start = ?, ip_end = ?, ip_prefix = ?,
        gateway = ?, bridge = ?, storage = ?, template_storage = ?, iso_storage = ?, allowed_templates = ?, allowed_isos = ?, max_cores = ?, max_memory_mb = ?, max_disk_gb = ?
      WHERE id = ?`,
      [
        effectiveAllowProvisioning, provisioning.allowTypes, provisioning.vmidMin, provisioning.vmidMax,
        provisioning.ipStart, provisioning.ipEnd, provisioning.ipPrefix,
        provisioning.gateway, provisioning.bridge, provisioning.storage,
        provisioning.templateStorage, provisioning.isoStorage,
        provisioning.allowedTemplates, provisioning.allowedIsos,
        provisioning.maxCores, provisioning.maxMemoryMb, provisioning.maxDiskGb,
        req.params.id
      ]
    );

    // 1.4.38: optional remote desktop gateway (guacd near the cluster).
    if (req.body.rdpGatewayHost !== undefined) {
      const gwHost = String(req.body.rdpGatewayHost || '').trim();
      if (gwHost && !/^[A-Za-z0-9.-]{1,253}$/.test(gwHost)) throw new AppError('Invalid gateway host', HTTP_STATUS.BAD_REQUEST);
      const gwPort = Math.round(Number(req.body.rdpGatewayPort || 4822));
      if (!Number.isInteger(gwPort) || gwPort < 1 || gwPort > 65535) throw new AppError('Invalid gateway port', HTTP_STATUS.BAD_REQUEST);
      const gwFingerprint = String(req.body.rdpGatewayFingerprint || '').replace(/[^a-fA-F0-9]/g, '').toUpperCase();
      if (gwFingerprint && gwFingerprint.length !== 64) throw new AppError('The fingerprint must be a SHA-256 fingerprint (64 hex characters)', HTTP_STATUS.BAD_REQUEST);
      const gwTls = req.body.rdpGatewayTls === false ? 0 : 1;
      if (gwHost && !gwTls) throw new AppError('A remote gateway must use TLS', HTTP_STATUS.BAD_REQUEST);
      await run('UPDATE proxmox_clusters SET rdp_gateway_host = ?, rdp_gateway_port = ?, rdp_gateway_tls = ?, rdp_gateway_fingerprint = ? WHERE id = ?',
        [gwHost || null, gwPort, gwTls, gwFingerprint || null, req.params.id]);
    }

    // Optional default root password for newly provisioned machines
    if (req.body.defaultPassword !== undefined && req.body.defaultPassword !== '') {
      await run('UPDATE proxmox_clusters SET default_password_encrypted = ? WHERE id = ?',
        [encrypt(String(req.body.defaultPassword)), req.params.id]);
    }

    await logAudit(req, 'cluster.provisioning', `cluster:${req.params.id}`, cluster.name);
    res.json({
      message: 'Provisioning updated',
      allowProvisioning: !!effectiveAllowProvisioning,
      activationWarning
    });
  } catch (err) {
    next(err);
  }
});

router.delete('/clusters/:id', async (req, res, next) => {
  try {
    const clusterId = req.params.id;
    const cluster = await get('SELECT * FROM proxmox_clusters WHERE id = ?', [clusterId]);

    if (!cluster) {
      throw new AppError('Cluster not found', HTTP_STATUS.NOT_FOUND);
    }
    // 1.4.74: deleting a cluster removes all its servers and apps from the portal,
    // so the exact cluster name must be confirmed.
    const confirmName = String(req.body?.confirmName ?? req.query?.confirmName ?? '').trim();
    if (confirmName !== String(cluster.name || '').trim()) {
      throw new AppError('Type the exact cluster name to confirm the deletion', HTTP_STATUS.BAD_REQUEST);
    }

    await run('DELETE FROM proxmox_clusters WHERE id = ?', [clusterId]);
    await run('DELETE FROM settings WHERE key LIKE ?', [`buddy_connector_${clusterId}_%`]);
    res.json({ message: 'Cluster deleted successfully' });
  } catch (err) {
    next(err);
  }
});

router.get('/clusters/:id/containers', async (req, res, next) => {
  try {
    const clusterId = req.params.id;
    const cluster = await get('SELECT * FROM proxmox_clusters WHERE id = ?', [clusterId]);

    if (!cluster) {
      throw new AppError('Cluster not found', HTTP_STATUS.NOT_FOUND);
    }

    const containers = await getClusterResources(cluster.url, decrypt(cluster.api_token));
    res.json({ containers });
  } catch (err) {
    next(err);
  }
});

/**
 * Live permissions of the configured API token - shows in the UI which
 * portal features (power, console, provisioning) the token allows.
 */
router.get('/clusters/:id/capabilities', async (req, res, next) => {
  try {
    const cluster = await get('SELECT * FROM proxmox_clusters WHERE id = ?', [req.params.id]);
    if (!cluster) throw new AppError('Cluster not found', HTTP_STATUS.NOT_FOUND);

    const capabilities = await getCapabilities(cluster.url, decrypt(cluster.api_token));
    res.json({ capabilities });
  } catch (err) {
    next(err);
  }
});

router.get('/clusters/:id/templates', async (req, res, next) => {
  try {
    const cluster = await get('SELECT * FROM proxmox_clusters WHERE id = ?', [req.params.id]);
    if (!cluster) throw new AppError('Cluster not found', HTTP_STATUS.NOT_FOUND);

    const apiToken = decrypt(cluster.api_token);
    const nodes = await getOnlineNodes(cluster.url, apiToken);
    if (nodes.length === 0) return res.json({ templates: [] });

    const storage = req.query.storage || cluster.template_storage || 'local';
    const templates = await getNodeTemplates(cluster.url, apiToken, nodes[0].node, storage);
    res.json({ templates });
  } catch (err) {
    next(err);
  }
});

router.get('/clusters/:id/isos', async (req, res, next) => {
  try {
    const cluster = await get('SELECT * FROM proxmox_clusters WHERE id = ?', [req.params.id]);
    if (!cluster) throw new AppError('Cluster not found', HTTP_STATUS.NOT_FOUND);

    const apiToken = decrypt(cluster.api_token);
    const nodes = await getOnlineNodes(cluster.url, apiToken);
    if (nodes.length === 0) return res.json({ isos: [] });

    const storage = req.query.storage || cluster.iso_storage || 'local';
    const isos = await getNodeIsos(cluster.url, apiToken, nodes[0].node, storage);
    res.json({ isos });
  } catch (err) {
    next(err);
  }
});

/**
 * Storages available across all online nodes, optionally filtered by content type.
 * A cluster can expose node-local storages on only some nodes, so querying just the
 * first online node would hide valid self-service targets from the admin UI.
 */
router.get('/clusters/:id/storages', async (req, res, next) => {
  try {
    const cluster = await get('SELECT * FROM proxmox_clusters WHERE id = ?', [req.params.id]);
    if (!cluster) throw new AppError('Cluster not found', HTTP_STATUS.NOT_FOUND);

    const apiToken = decrypt(cluster.api_token);
    const nodes = await getOnlineNodes(cluster.url, apiToken);
    if (nodes.length === 0) return res.json({ storages: [] });

    const contentType = req.query.content || null;
    const results = await Promise.all(nodes.map(async (node) => {
      const storages = await getNodeStorages(cluster.url, apiToken, node.node, contentType).catch(() => []);
      return storages.map((storage) => ({ ...storage, node: node.node }));
    }));

    const merged = new Map();
    for (const storage of results.flat()) {
      const key = String(storage.storage || '');
      if (!key) continue;
      const existing = merged.get(key);
      if (!existing) {
        merged.set(key, { ...storage, nodes: storage.node ? [storage.node] : [] });
        continue;
      }
      if (storage.node && !existing.nodes.includes(storage.node)) existing.nodes.push(storage.node);
      if (!existing.type && storage.type) existing.type = storage.type;
      if (!existing.content && storage.content) existing.content = storage.content;
    }

    const storages = [...merged.values()]
      .map(({ node, ...storage }) => ({ ...storage, nodes: storage.nodes.sort() }))
      .sort((a, b) => String(a.storage).localeCompare(String(b.storage)));

    res.json({ storages });
  } catch (err) {
    next(err);
  }
});

/* --------------------------------------------- ADMIN CREDENTIAL VAULT -- */
router.get('/credentials', async (req, res, next) => {
  try {
    const rows = await all(`
      SELECT ac.id, ac.label, ac.username, ac.url, ac.notes, ac.cluster_id, ac.user_id,
             ac.created_at, ac.updated_at,
             pc.name as cluster_name, u.name as user_name, u.email as user_email
      FROM admin_credentials ac
      LEFT JOIN proxmox_clusters pc ON ac.cluster_id = pc.id
      LEFT JOIN users u ON ac.user_id = u.id
      ORDER BY ac.label
    `);
    res.json({ credentials: rows.map(row => ({ ...row, hasSecret: true })) });
  } catch (err) {
    next(err);
  }
});

router.get('/credentials/:id/reveal', async (req, res, next) => {
  try {
    const cred = await get('SELECT id, label, secret_encrypted FROM admin_credentials WHERE id = ?', [req.params.id]);
    if (!cred) throw new AppError('Credential not found', HTTP_STATUS.NOT_FOUND);

    await logAudit(req, 'admin.credential.reveal', `credential:${cred.id}`, cred.label);
    res.json({ secret: decrypt(cred.secret_encrypted) });
  } catch (err) {
    next(err);
  }
});

router.post('/credentials', async (req, res, next) => {
  try {
    const { label, username, secret, url, notes, clusterId, userId } = req.body;
    if (!label || !String(label).trim()) {
      throw new AppError('Label is required', HTTP_STATUS.BAD_REQUEST);
    }

    const result = await run(
      'INSERT INTO admin_credentials (label, username, secret_encrypted, url, notes, cluster_id, user_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      [String(label).trim(), String(username || '').trim(), encrypt(secret || ''), cleanLinkUrl(url), String(notes || '').trim(), clusterId || null, userId || null, req.user.id]
    );

    await logAudit(req, 'admin.credential.create', `credential:${result.lastID}`, String(label).trim());
    res.status(HTTP_STATUS.CREATED).json({ id: result.lastID, message: 'Credential saved' });
  } catch (err) {
    next(err);
  }
});

router.put('/credentials/:id', async (req, res, next) => {
  try {
    const cred = await get('SELECT * FROM admin_credentials WHERE id = ?', [req.params.id]);
    if (!cred) throw new AppError('Credential not found', HTTP_STATUS.NOT_FOUND);

    const { label, username, secret, url, notes, clusterId, userId } = req.body;
    const nextLabel = String(label ?? cred.label).trim();
    if (!nextLabel) throw new AppError('Label is required', HTTP_STATUS.BAD_REQUEST);

    const nextSecret = secret !== undefined && secret !== '' ? encrypt(secret) : cred.secret_encrypted;

    await run(
      'UPDATE admin_credentials SET label = ?, username = ?, secret_encrypted = ?, url = ?, notes = ?, cluster_id = ?, user_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [
        nextLabel, String(username ?? cred.username ?? '').trim(), nextSecret,
        cleanLinkUrl(url ?? cred.url ?? ''), String(notes ?? cred.notes ?? '').trim(),
        clusterId !== undefined ? (clusterId || null) : cred.cluster_id,
        userId !== undefined ? (userId || null) : cred.user_id,
        req.params.id
      ]
    );

    await logAudit(req, 'admin.credential.update', `credential:${req.params.id}`, nextLabel);
    res.json({ message: 'Credential saved' });
  } catch (err) {
    next(err);
  }
});

router.delete('/credentials/:id', async (req, res, next) => {
  try {
    const cred = await get('SELECT id, label FROM admin_credentials WHERE id = ?', [req.params.id]);
    if (!cred) throw new AppError('Credential not found', HTTP_STATUS.NOT_FOUND);

    await run('DELETE FROM admin_credentials WHERE id = ?', [req.params.id]);
    await logAudit(req, 'admin.credential.delete', `credential:${req.params.id}`, cred.label);
    res.json({ message: 'Credential deleted' });
  } catch (err) {
    next(err);
  }
});

/* --------------------------- ADMIN → RESOURCE-ATTACHED CREDENTIALS ------ */
/**
 * The admin can attach credentials only to administrator-created resources.
 * These show up in the assigned user's resource credential list. Rules:
 * - Self-service resources are fully user-managed; the admin receives no
 *   credential list, password reveal or SSH access through this API.
 * - On administrator-created resources, admin-created credentials are managed
 *   here and user-added credentials may be revealed for support purposes.
 * - Only credentials created by the admin may be edited/deleted by the admin.
 */
router.get('/resources/:id/credentials', async (req, res, next) => {
  try {
    const ownership = await getResourceOwnership(req.params.id);
    if (!ownership) throw new AppError('Resource not found', HTTP_STATUS.NOT_FOUND);

    // Self-service resources are user-managed. Administrators may monitor the
    // infrastructure entry, but they must not receive credentials or SSH data.
    if (ownership.isSelfService) {
      return res.json({ credentials: [], userManaged: true });
    }

    const rows = await all(
      `SELECT id, label, username, url, notes, created_by_role, COALESCE(purpose, 'general') AS purpose,
              COALESCE(is_ssh_console, 0) AS is_ssh_console, created_at, updated_at
       FROM resource_credentials
       WHERE resource_id = ?
       ORDER BY CASE WHEN COALESCE(purpose, 'general') = 'management' THEN 0 ELSE 1 END, label`,
      [req.params.id]
    );
    res.json({
      credentials: rows.map(row => {
        const fromAdmin = row.created_by_role === 'admin';
        return {
          ...row,
          hasSecret: true,
          fromAdmin,
          canManage: fromAdmin,
          canReveal: fromAdmin || !ownership.isSelfService,
          useForSshConsole: Number(row.is_ssh_console || 0) === 1
        };
      })
    });
  } catch (err) {
    next(err);
  }
});

router.get('/resources/:id/credentials/:credId/reveal', async (req, res, next) => {
  try {
    const ownership = await getResourceOwnership(req.params.id);
    if (!ownership) throw new AppError('Resource not found', HTTP_STATUS.NOT_FOUND);
    const cred = await get(
      "SELECT id, label, secret_encrypted, created_by_role, COALESCE(purpose, 'general') AS purpose FROM resource_credentials WHERE id = ? AND resource_id = ?",
      [req.params.credId, req.params.id]
    );
    if (!cred) throw new AppError('Credential not found', HTTP_STATUS.NOT_FOUND);
    if (ownership.isSelfService) {
      throw new AppError('This service is user-managed. Credential and SSH access is private to the service owner.', HTTP_STATUS.FORBIDDEN);
    }
    const canReveal = cred.created_by_role === 'admin' || !ownership.isSelfService;
    if (!canReveal) {
      throw new AppError('User-managed credentials are private', HTTP_STATUS.FORBIDDEN);
    }
    await logAudit(req, 'admin.resource_credential.reveal', `resource:${req.params.id}`, cred.label);
    res.json({ secret: decrypt(cred.secret_encrypted) });
  } catch (err) {
    next(err);
  }
});

router.post('/resources/:id/credentials', async (req, res, next) => {
  try {
    await assertResourceEditableByAdmin(req.params.id, 'managed');
    const resource = await get('SELECT id, name, admin_url FROM resources WHERE id = ?', [req.params.id]);
    if (!resource) throw new AppError('Resource not found', HTTP_STATUS.NOT_FOUND);

    const { label, username, secret, url, notes, purpose: requestedPurpose, useForSshConsole } = req.body;
    const purpose = requestedPurpose === 'management' ? 'management' : 'general';
    const sshConsole = purpose === 'general' && useForSshConsole === true ? 1 : 0;
    const nextLabel = String(label || (purpose === 'management' ? 'Verwaltungsseite' : '')).trim();
    if (!nextLabel) {
      throw new AppError('Label is required', HTTP_STATUS.BAD_REQUEST);
    }

    const nextUrl = cleanLinkUrl(url || (purpose === 'management' ? (resource.admin_url || '') : ''));

    if (purpose === 'management') {
      const existing = await get(
        "SELECT * FROM resource_credentials WHERE resource_id = ? AND COALESCE(purpose, 'general') = 'management'",
        [req.params.id]
      );
      if (existing) {
        const nextSecret = secret !== undefined && secret !== '' ? encrypt(secret) : existing.secret_encrypted;
        await run(
          'UPDATE resource_credentials SET label = ?, username = ?, secret_encrypted = ?, url = ?, notes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
          [nextLabel, String(username ?? existing.username ?? '').trim(), nextSecret, nextUrl, String(notes ?? existing.notes ?? '').trim(), existing.id]
        );
        await logAudit(req, 'admin.resource_credential.update', `resource:${req.params.id}`, `${resource.name}: ${nextLabel}`);
        return res.json({ id: existing.id, message: 'Credential saved' });
      }
    }

    if (sshConsole) {
      if (!String(username || '').trim() || !String(secret || '')) {
        throw new AppError('SSH console credentials require a username and password', HTTP_STATUS.BAD_REQUEST);
      }
      await run('UPDATE resource_credentials SET is_ssh_console = 0 WHERE resource_id = ?', [req.params.id]);
    }

    const result = await run(
      "INSERT INTO resource_credentials (resource_id, label, username, secret_encrypted, url, notes, created_by, created_by_role, purpose, is_ssh_console) VALUES (?, ?, ?, ?, ?, ?, ?, 'admin', ?, ?)",
      [req.params.id, nextLabel, String(username || '').trim(), encrypt(secret || ''), nextUrl, String(notes || '').trim(), req.user.id, purpose, sshConsole]
    );

    await logAudit(req, 'admin.resource_credential.create', `resource:${req.params.id}`, `${resource.name}: ${nextLabel}`);
    res.status(HTTP_STATUS.CREATED).json({ id: result.lastID, message: 'Credential saved' });
  } catch (err) {
    next(err);
  }
});

router.put('/resources/:id/credentials/:credId', async (req, res, next) => {
  try {
    await assertResourceEditableByAdmin(req.params.id, 'managed');
    const cred = await get(
      'SELECT * FROM resource_credentials WHERE id = ? AND resource_id = ?',
      [req.params.credId, req.params.id]
    );
    if (!cred) throw new AppError('Credential not found', HTTP_STATUS.NOT_FOUND);
    if (cred.created_by_role !== 'admin') {
      throw new AppError('This credential belongs to the user and cannot be edited', HTTP_STATUS.FORBIDDEN);
    }

    const { label, username, secret, url, notes, purpose: requestedPurpose, useForSshConsole } = req.body;
    const purpose = cred.purpose === 'management' || requestedPurpose === 'management' ? 'management' : 'general';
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
      await run('UPDATE resource_credentials SET is_ssh_console = 0 WHERE resource_id = ? AND id != ?', [req.params.id, req.params.credId]);
    }

    await run(
      'UPDATE resource_credentials SET label = ?, username = ?, secret_encrypted = ?, url = ?, notes = ?, purpose = ?, is_ssh_console = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [nextLabel, nextUsername, nextSecret, cleanLinkUrl(url ?? cred.url ?? ''), String(notes ?? cred.notes ?? '').trim(), purpose, sshConsole, req.params.credId]
    );

    await logAudit(req, 'admin.resource_credential.update', `resource:${req.params.id}`, nextLabel);
    res.json({ message: 'Credential saved' });
  } catch (err) {
    next(err);
  }
});

router.delete('/resources/:id/credentials/:credId', async (req, res, next) => {
  try {
    await assertResourceEditableByAdmin(req.params.id, 'managed');
    const cred = await get(
      "SELECT id, label, created_by_role, COALESCE(purpose, 'general') AS purpose FROM resource_credentials WHERE id = ? AND resource_id = ?",
      [req.params.credId, req.params.id]
    );
    if (!cred) throw new AppError('Credential not found', HTTP_STATUS.NOT_FOUND);
    // Shared management credentials may be removed by admin or authorized users.
    if (cred.created_by_role !== 'admin') {
      throw new AppError('This credential belongs to the user and cannot be deleted', HTTP_STATUS.FORBIDDEN);
    }

    await run('DELETE FROM resource_credentials WHERE id = ?', [req.params.credId]);
    await logAudit(req, 'admin.resource_credential.delete', `resource:${req.params.id}`, cred.label);
    res.json({ message: 'Credential deleted' });
  } catch (err) {
    next(err);
  }
});

/* -------------------------------------------------------------- GROUPS -- */
router.get('/groups', async (req, res, next) => {
  try {
    const groups = await all(`
      SELECT cg.id, cg.name, cg.created_at,
        (SELECT COUNT(*) FROM user_groups ug WHERE ug.group_id = cg.id) as member_count,
        (SELECT COUNT(*) FROM resources r WHERE r.group_id = cg.id) as resource_count
      FROM customer_groups cg ORDER BY cg.name
    `);

    const memberships = await all(`
      SELECT ug.group_id, u.id, u.name, u.email
      FROM user_groups ug JOIN users u ON ug.user_id = u.id
    `);

    res.json({
      groups: groups.map(group => ({
        ...group,
        members: memberships.filter(member => member.group_id === group.id)
          .map(member => ({ id: member.id, name: member.name, email: member.email }))
      }))
    });
  } catch (err) {
    next(err);
  }
});

router.post('/groups', async (req, res, next) => {
  try {
    const name = String(req.body.name || '').trim();
    if (!name) throw new AppError('Group name is required', HTTP_STATUS.BAD_REQUEST);

    const result = await run('INSERT INTO customer_groups (name) VALUES (?)', [name]);
    const memberIds = Array.isArray(req.body.memberIds) ? req.body.memberIds : [];
    for (const memberId of memberIds) {
      const user = await get("SELECT id FROM users WHERE id = ? AND role = 'user'", [memberId]);
      if (user) {
        await run('INSERT OR IGNORE INTO user_groups (user_id, group_id) VALUES (?, ?)', [memberId, result.lastID]);
      }
    }

    const members = await all(`
      SELECT u.id, u.name, u.email
      FROM user_groups ug JOIN users u ON ug.user_id = u.id
      WHERE ug.group_id = ?
      ORDER BY u.name, u.email
    `, [result.lastID]);

    await logAudit(req, 'group.create', `group:${result.lastID}`, `${name}; members=${members.length}`);
    res.status(HTTP_STATUS.CREATED).json({ group: { id: result.lastID, name, members, member_count: members.length } });
  } catch (err) {
    next(err);
  }
});

router.put('/groups/:id', async (req, res, next) => {
  try {
    const group = await get('SELECT * FROM customer_groups WHERE id = ?', [req.params.id]);
    if (!group) throw new AppError('Group not found', HTTP_STATUS.NOT_FOUND);

    const name = String(req.body.name || group.name).trim();
    if (!name) throw new AppError('Group name is required', HTTP_STATUS.BAD_REQUEST);

    await run('UPDATE customer_groups SET name = ? WHERE id = ?', [name, req.params.id]);

    if (Array.isArray(req.body.memberIds)) {
      await run('DELETE FROM user_groups WHERE group_id = ?', [req.params.id]);
      for (const memberId of req.body.memberIds) {
        const user = await get("SELECT id FROM users WHERE id = ? AND role = 'user'", [memberId]);
        if (user) {
          await run('INSERT OR IGNORE INTO user_groups (user_id, group_id) VALUES (?, ?)', [memberId, req.params.id]);
        }
      }
      await syncGroupResourceAccessGrants(req.params.id);
    }

    await logAudit(req, 'group.update', `group:${req.params.id}`, name);
    res.json({ group: { id: Number(req.params.id), name } });
  } catch (err) {
    next(err);
  }
});

router.delete('/groups/:id', async (req, res, next) => {
  try {
    const group = await get('SELECT * FROM customer_groups WHERE id = ?', [req.params.id]);
    if (!group) throw new AppError('Group not found', HTTP_STATUS.NOT_FOUND);
    const groupedResources = await all('SELECT id FROM resources WHERE group_id = ?', [req.params.id]);

    await run('DELETE FROM customer_groups WHERE id = ?', [req.params.id]);
    for (const resource of groupedResources) {
      await run('DELETE FROM resource_access_grants WHERE resource_id = ?', [resource.id]);
    }
    await logAudit(req, 'group.delete', `group:${req.params.id}`, group.name);
    res.json({ message: 'Group deleted successfully' });
  } catch (err) {
    next(err);
  }
});

/* --------------------------------------------------------------- AUDIT -- */
router.get('/audit', async (req, res, next) => {
  try {
    const limit = Math.min(parseInt(req.query.limit, 10) || 50, 50);
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const offset = (page - 1) * limit;
    const search = String(req.query.search || '').trim();
    const where = [];
    const params = [];

    if (search) {
      where.push('(action LIKE ? OR target LIKE ? OR details LIKE ? OR user_email LIKE ? OR ip LIKE ?)');
      const like = `%${search}%`;
      params.push(like, like, like, like, like);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const countRow = await get(`SELECT COUNT(*) AS total FROM audit_log ${whereSql}`, params);
    const total = Number(countRow?.total || 0);
    const entries = await all(
      `SELECT id, user_id, user_email, action, target, details, ip, created_at
       FROM audit_log ${whereSql}
       ORDER BY id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    );

    res.json({
      entries,
      pagination: {
        total,
        page,
        limit,
        pages: Math.max(1, Math.ceil(total / limit))
      }
    });
  } catch (err) {
    next(err);
  }
});

router.get('/resources/:id/metrics', async (req, res, next) => {
  try {
    const allowedTimeframes = new Set(['hour', 'day', 'week', 'month', 'year']);
    const timeframe = allowedTimeframes.has(String(req.query.timeframe || 'hour'))
      ? String(req.query.timeframe || 'hour')
      : 'hour';
    const rows = await getResourceRows(req.params.id);
    if (!rows.length) throw new AppError('Resource not found', HTTP_STATUS.NOT_FOUND);

    const resources = await enrichResources(rows);
    const resource = resources[0];
    const row = rows[0];
    let points = [];

    if (resource?.node && ['lxc', 'qemu'].includes(String(resource.type || '').toLowerCase())) {
      try {
        points = await getResourceRrdData(
          row.cluster_url,
          decrypt(row.api_token),
          resource.node,
          resource.type,
          resource.vmid || row.container_id,
          timeframe
        );
      } catch (_) {
        // Fall back to a current-value point below. The admin detail view must
        // remain useful even when Proxmox RRD history is temporarily unavailable.
      }
    }

    if (!points.length && resource) {
      const cpuRaw = Number(resource.cpu || 0);
      const cpuPercent = Math.min(Math.max(cpuRaw <= 1 ? cpuRaw * 100 : cpuRaw, 0), 100);
      const memoryPercent = Number(resource.maxmem || 0) > 0
        ? Math.min(Math.max((Number(resource.mem || 0) / Number(resource.maxmem)) * 100, 0), 100)
        : 0;
      const isLxc = String(resource.type || '').toLowerCase() === 'lxc';
      const storagePercent = isLxc && Number(resource.maxdisk || 0) > 0
        ? Math.min(Math.max((Number(resource.disk || 0) / Number(resource.maxdisk)) * 100, 0), 100)
        : null;
      points = [{
        time: Math.floor(Date.now() / 1000),
        cpuPercent,
        memoryPercent,
        storagePercent,
        disk: isLxc ? Number(resource.disk || 0) : null,
        maxdisk: isLxc ? Number(resource.maxdisk || 0) : null
      }];
    }

    res.json({ timeframe, resource, metrics: { points } });
  } catch (err) {
    next(err);
  }
});

router.get('/resources', async (req, res, next) => {
  try {
    const rows = await getResourceRows();
    const resources = await enrichResources(rows);
    const clusterIds = [...new Set(resources.map((resource) => resource.clusterId).filter(Boolean))];
    const configEntries = await Promise.all(clusterIds.map(async (clusterId) => [String(clusterId), await getPangolinConfig(clusterId)]));
    const publishingByCluster = Object.fromEntries(configEntries);
    res.json({
      resources: resources.map((resource) => {
        const publishingConfig = publishingByCluster[String(resource.clusterId)] || { enabled: false };
        const pangolinAvailable = !!publishingConfig.enabled && resource.clusterPublishingEnabled !== false;
        const effectivePublicUrl = pangolinAvailable
          ? (resource.publicUrl || resource.webUrl || '')
          : (resource.manualPublicUrl || resource.publicUrl || resource.webUrl || '');
        return { ...resource, publicUrl: effectivePublicUrl, webUrl: effectivePublicUrl };
      })
    });
  } catch (err) {
    next(err);
  }
});

router.post('/resources', async (req, res, next) => {
  try {
    const { name, containerId, clusterId, userId, groupId, publicUrl, adminUrl, manualIp, sshPort } = req.body;

    const cleanUserId = userId || null;
    const requestedGroupId = groupId || null;

    if (!containerId || !clusterId || (!cleanUserId && !requestedGroupId)) {
      throw new AppError('Resource, cluster, and either user or group are required', HTTP_STATUS.BAD_REQUEST);
    }
    if (cleanUserId && requestedGroupId) {
      throw new AppError('Choose either a user or a group, not both', HTTP_STATUS.BAD_REQUEST);
    }

    const cluster = await get('SELECT * FROM proxmox_clusters WHERE id = ?', [clusterId]);
    if (!cluster) {
      throw new AppError('Cluster not found', HTTP_STATUS.NOT_FOUND);
    }

    if (cleanUserId) {
      const user = await get('SELECT id FROM users WHERE id = ?', [cleanUserId]);
      if (!user) {
        throw new AppError('User not found', HTTP_STATUS.NOT_FOUND);
      }
    }

    let cleanGroupId = null;
    if (requestedGroupId) {
      const group = await get('SELECT id FROM customer_groups WHERE id = ?', [requestedGroupId]);
      if (!group) throw new AppError('Group not found', HTTP_STATUS.NOT_FOUND);
      cleanGroupId = group.id;
    }

    let resourceName = String(name || '').trim();
    let selectedResource = null;
    try {
      const containers = await getClusterResources(cluster.url, decrypt(cluster.api_token));
      selectedResource = containers.find(item => String(item.vmid) === String(containerId));
      if (!selectedResource) {
        throw new AppError('Selected Proxmox resource was not found', HTTP_STATUS.BAD_REQUEST);
      }
      if (!resourceName) resourceName = selectedResource.name || `Ressource ${containerId}`;
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (!resourceName) resourceName = `Ressource ${containerId}`;
    }

    const resourceType = String(selectedResource?.type || '').toLowerCase();

    const cleanPublicUrl = validateWebUrl(publicUrl, 'Website link');
    const cleanAdminUrl = validateWebUrl(adminUrl, 'Admin link');
    const suppliedManualIp = normalizeManualIpv4(manualIp);
    if (suppliedManualIp && resourceType !== 'qemu') {
      throw new AppError('Manual service IPs are only available for administrator-assigned QEMU VMs', HTTP_STATUS.BAD_REQUEST);
    }
    const cleanManualIp = resourceType === 'qemu' ? suppliedManualIp : '';
    const cleanSshPort = resourceType === 'qemu' ? normalizeSshPort(sshPort) : 22;

    const result = await run(
      'INSERT INTO resources (name, container_id, cluster_id, user_id, group_id, web_url, public_url, admin_url, manual_ip, ssh_port, resource_type) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [resourceName, String(containerId), clusterId, cleanUserId, cleanGroupId, cleanPublicUrl, cleanPublicUrl, cleanAdminUrl, cleanManualIp || null, cleanSshPort, resourceType || null]
    );

    await syncResourceAccessGrants(result.lastID, { reset: true });
    await logAudit(req, 'resource.create', `resource:${result.lastID}`, resourceName);
    // 1.5.130: an older app entry of this VMID must not keep showing the guest to its former owner.
    await require('../services/appLinkGuardService').checkVmid(clusterId, containerId, { newResourceId: result.lastID, trigger: 'assign' }).catch(() => 0);

    const rows = await getResourceRows(result.lastID);
    const resources = await enrichResources(rows);
    res.status(HTTP_STATUS.CREATED).json({ resource: resources[0] });
  } catch (err) {
    next(err);
  }
});

// 1.5.120: own icon of an administrator-assigned server (built-in icon or uploaded SVG).
router.put('/resources/:id/icon', async (req, res, next) => {
  try {
    const resource = await get('SELECT id, name FROM resources WHERE id = ?', [req.params.id]);
    if (!resource) throw new AppError('Resource not found', HTTP_STATUS.NOT_FOUND);
    await assertResourceEditableByAdmin(resource.id, 'edited');
    const { normalizeResourceIcon } = require('../utils/resourceIcon');
    const icon = normalizeResourceIcon(req.body?.icon);
    await run('UPDATE resources SET custom_icon = ? WHERE id = ?', [icon, resource.id]);
    await logAudit(req, 'resource.icon', `resource:${resource.id}`, `${resource.name} → ${icon ? (icon.startsWith('builtin:') ? icon : 'svg') : 'default'}`);
    res.json({ customIcon: icon || '' });
  } catch (err) { next(err); }
});

router.put('/resources/:id', async (req, res, next) => {
  try {
    const resourceId = req.params.id;
    const { name, containerId, clusterId, userId, groupId, publicUrl, adminUrl, manualIp, sshPort } = req.body;
    const resource = await get('SELECT * FROM resources WHERE id = ?', [resourceId]);

    if (!resource) {
      throw new AppError('Resource not found', HTTP_STATUS.NOT_FOUND);
    }

    await assertResourceEditableByAdmin(resourceId, 'edited');

    const nextClusterId = clusterId || resource.cluster_id;
    const nextContainerId = String(containerId || resource.container_id);
    const nextUserId = userId !== undefined ? (userId || null) : resource.user_id;

    let nextGroupId = resource.group_id;
    if (groupId !== undefined) {
      if (groupId === null || groupId === '' || groupId === 0) {
        nextGroupId = null;
      } else {
        const group = await get('SELECT id FROM customer_groups WHERE id = ?', [groupId]);
        if (!group) throw new AppError('Group not found', HTTP_STATUS.NOT_FOUND);
        nextGroupId = group.id;
      }
    }

    if (!nextUserId && !nextGroupId) {
      throw new AppError('Either a user or a group is required', HTTP_STATUS.BAD_REQUEST);
    }
    if (nextUserId && nextGroupId) {
      throw new AppError('Choose either a user or a group, not both', HTTP_STATUS.BAD_REQUEST);
    }

    const cluster = await get('SELECT * FROM proxmox_clusters WHERE id = ?', [nextClusterId]);
    if (!cluster) throw new AppError('Cluster not found', HTTP_STATUS.NOT_FOUND);

    if (nextUserId) {
      const user = await get('SELECT id FROM users WHERE id = ?', [nextUserId]);
      if (!user) throw new AppError('User not found', HTTP_STATUS.NOT_FOUND);
    }

    let nextName = String(name || resource.name || '').trim();
    if (!nextName) nextName = `Ressource ${nextContainerId}`;

    let resourceType = String(resource.resource_type || '').toLowerCase();
    try {
      const containers = await getClusterResources(cluster.url, decrypt(cluster.api_token));
      const selectedResource = containers.find(item => String(item.vmid) === nextContainerId);
      if (!selectedResource) {
        throw new AppError('Selected Proxmox resource was not found', HTTP_STATUS.BAD_REQUEST);
      }
      resourceType = String(selectedResource.type || resourceType).toLowerCase();
      if (!name && selectedResource.name) nextName = selectedResource.name;
    } catch (err) {
      if (err instanceof AppError) throw err;
    }

    const suppliedManualIp = manualIp !== undefined ? normalizeManualIpv4(manualIp) : '';
    if (suppliedManualIp && resourceType !== 'qemu') {
      throw new AppError('Manual service IPs are only available for administrator-assigned QEMU VMs', HTTP_STATUS.BAD_REQUEST);
    }

    const cleanPublicUrl = validateWebUrl(publicUrl ?? resource.public_url ?? resource.web_url, 'Website link');
    const cleanAdminUrl = validateWebUrl(adminUrl ?? resource.admin_url, 'Admin link');
    const cleanManualIp = resourceType === 'qemu'
      ? normalizeManualIpv4(manualIp !== undefined ? manualIp : resource.manual_ip)
      : '';
    const cleanSshPort = resourceType === 'qemu'
      ? normalizeSshPort(sshPort !== undefined ? sshPort : resource.ssh_port)
      : 22;
    const assignmentChanged = String(resource.user_id || '') !== String(nextUserId || '')
      || String(resource.group_id || '') !== String(nextGroupId || '');

    await run(
      'UPDATE resources SET name = ?, container_id = ?, cluster_id = ?, user_id = ?, group_id = ?, web_url = ?, public_url = ?, admin_url = ?, manual_ip = ?, ssh_port = ?, resource_type = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [nextName, nextContainerId, nextClusterId, nextUserId, nextGroupId, cleanPublicUrl, cleanPublicUrl, cleanAdminUrl, cleanManualIp || null, cleanSshPort, resourceType || null, resourceId]
    );
    await syncResourceAccessGrants(resourceId, { reset: assignmentChanged });
    // 1.3.167: the owner decides the private network of the machine.
    if (assignmentChanged) require('../services/ownNetworkService').scheduleOwnNetworkSync();

    await logAudit(req, 'resource.update', `resource:${resourceId}`, nextName);

    const rows = await getResourceRows(resourceId);
    const resources = await enrichResources(rows);
    res.json({ resource: resources[0] });
  } catch (err) {
    next(err);
  }
});

/* ---------------------------------------------- FILE MANAGER (1.5.4) */
// Per resource: is the file manager allowed for its users, and which folder is the root.
// enabled: null = default (Self-service on, admin-assigned off).
router.get('/resources/:id/file-manager', async (req, res, next) => {
  try {
    const row = await get(`SELECT r.id, r.file_manager_enabled, r.file_manager_path, r.resource_type, pm.id AS provisioned_id
      FROM resources r LEFT JOIN provisioned_machines pm ON pm.cluster_id = r.cluster_id AND CAST(pm.vmid AS TEXT) = CAST(r.container_id AS TEXT)
      WHERE r.id = ?`, [req.params.id]);
    if (!row) throw new AppError('Resource not found', HTTP_STATUS.NOT_FOUND);
    const selfService = !!row.provisioned_id;
    const flag = row.file_manager_enabled === null || row.file_manager_enabled === undefined ? null : Number(row.file_manager_enabled);
    res.json({
      enabled: flag === null ? selfService : flag === 1,
      explicit: flag !== null,
      path: row.file_manager_path || '',
      selfService,
      // Self-service servers are private to their owner; admins cannot open their files.
      adminCanOpen: !selfService && process.env.FILE_MANAGER_SERVERS !== '0'
    });
  } catch (err) { next(err); }
});

router.put('/resources/:id/file-manager', async (req, res, next) => {
  try {
    const row = await get('SELECT id, name FROM resources WHERE id = ?', [req.params.id]);
    if (!row) throw new AppError('Resource not found', HTTP_STATUS.NOT_FOUND);
    const enabled = req.body?.enabled === null ? null : (req.body?.enabled === true ? 1 : 0);
    let folder = String(req.body?.path ?? '').trim();
    if (folder.length > 260) throw new AppError('File manager path is too long (max 260 characters)', HTTP_STATUS.BAD_REQUEST);
    if (folder) {
      const linux = /^\/[^\0]*$/.test(folder);
      const windows = /^[A-Za-z]:[\\/]/.test(folder);
      if (!linux && !windows) throw new AppError('The folder must be an absolute path, e.g. /srv/data or C:\\Data', HTTP_STATUS.BAD_REQUEST);
      if (folder.split(/[\\/]/).includes('..')) throw new AppError('File manager path must not contain ".."', HTTP_STATUS.BAD_REQUEST);
      // eslint-disable-next-line no-control-regex
      if (/[\x00-\x1f]/.test(folder)) throw new AppError('Invalid path', HTTP_STATUS.BAD_REQUEST);
    }
    await run('UPDATE resources SET file_manager_enabled = ?, file_manager_path = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [enabled, folder || null, req.params.id]);
    await logAudit(req, 'resource.file_manager.update', `resource:${req.params.id}`, `enabled=${enabled === null ? 'default' : enabled} path=${folder || 'default'}`);
    res.json({ message: 'File manager settings saved' });
  } catch (err) { next(err); }
});

// The file manager itself for admin-assigned resources.
router.use('/resources/:id/files', require('./fileRoutes').serverFileRouter({ admin: true }));
router.use('/external-servers', require('./externalServerRoutes').adminRouter); // 1.5.158: servers without a cluster
router.use('/bug-reports', require('./bugReportRoutes').adminRouter);

// 1.5.113: System update (GitHub releases, update and rollback through the updater container)
const systemUpdate = () => require('../services/systemUpdateService');
// 1.5.143: the admin mode of a user account is recognised by adminModeOf (adminMode was never set here);
// an edition can allow updates from the admin mode (feature admin-mode-update)
function realAdminOnly(req) {
  if (!req.user?.adminModeOf) return;
  if (require('../editions').publicEdition().features.includes('admin-mode-update')) return;
  throw new AppError('Only the administrator account can update UPC.', HTTP_STATUS.FORBIDDEN);
}
// 1.5.157: state of the UPC server (services, CPU/RAM, free storage) for the tiles in Portal settings.
router.get('/host-status', async (req, res, next) => {
  try { res.json(await require('../services/hostStatusService').overview()); } catch (err) { next(err); }
});
router.get('/system-update', async (req, res, next) => {
  try { res.json(await systemUpdate().overview({ force: req.query.refresh === '1' })); } catch (err) { next(err); }
});
router.post('/system-update/update', async (req, res, next) => {
  try {
    realAdminOnly(req);
    const version = String(req.body?.version || '');
    await systemUpdate().startUpdate(version, req.user);
    await logAudit(req, 'system.update.start', 'upc', version);
    res.status(202).json({ message: 'Update started', overview: await systemUpdate().overview() });
  } catch (err) { next(err); }
});
router.post('/system-update/rollback', async (req, res, next) => {
  try {
    realAdminOnly(req);
    const version = String(req.body?.version || '');
    systemUpdate().startRollback(version, req.user);
    await logAudit(req, 'system.update.rollback', 'upc', version);
    res.status(202).json({ message: 'Rollback started', overview: await systemUpdate().overview() });
  } catch (err) { next(err); }
});
// 1.5.96: patch management (Proxmox nodes and Linux VMs). Set PATCH_MANAGEMENT=0 to switch it off.
router.get('/patches', async (req, res, next) => {
  try {
    if (process.env.PATCH_MANAGEMENT === '0') return res.json({ disabled: true, targets: [] });
    res.json(await require('../services/patchService').overview());
  } catch (err) { next(err); }
});
router.post('/patches/check', async (req, res, next) => {
  try {
    if (process.env.PATCH_MANAGEMENT === '0') return res.status(404).json({ message: 'Patch management is switched off.' });
    require('../services/patchService').startCheckAll();
    await logAudit(req, 'patches.check_all', 'all');
    res.json({ started: true });
  } catch (err) { next(err); }
});
// 1.5.100: automatic security updates and the mail about vulnerable nodes
router.put('/patches/security', async (req, res, next) => {
  try {
    if (process.env.PATCH_MANAGEMENT === '0') return res.status(404).json({ message: 'Patch management is switched off.' });
    const body = req.body || {};
    const settings = await require('../services/patchService').setSecuritySettings({
      autoInstall: typeof body.autoInstall === 'boolean' ? body.autoInstall : undefined,
      notify: typeof body.notify === 'boolean' ? body.notify : undefined,
      threshold: body.threshold
    });
    await logAudit(req, 'patches.security', JSON.stringify(settings));
    res.json(settings);
  } catch (err) { next(err); }
});

/* -------------------------------------------- 1.5.102: Proxmox Backup Server and backup center */
// BACKUP_CENTER=0 hides both again (the old per cluster backup settings stay).
const backupCenterOn = () => process.env.BACKUP_CENTER !== '0';
const pbsSvc = () => require('../services/pbsService');
const bcSvc = () => require('../services/backupCenterService');
const bcRoute = (handler, audit) => async (req, res, next) => {
  try {
    if (!backupCenterOn()) return res.status(404).json({ message: 'The backup center is switched off.' });
    const result = await handler(req);
    if (audit) await logAudit(req, audit, String(req.params.id || req.params.clusterId || '')).catch(() => {});
    res.json(result === undefined ? { ok: true } : result);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
};
router.get('/pbs', bcRoute(async () => ({ servers: await pbsSvc().listServers() })));
// 1.5.114: pending updates of the Backup Servers (Updates page, Nodes). PBS_UPDATES=0 hides them.
// 1.5.161: guest = the LXC or VM the Backup Server runs on (pbsGuestService); its updates then go through the guest.
router.get('/pbs-updates', bcRoute(async () => {
  if (process.env.PBS_UPDATES === '0') return { disabled: true, servers: [] };
  const [servers, links, personal] = await Promise.all([
    pbsSvc().updatesAll(),
    require('../services/pbsGuestService').links().catch(() => new Map()),
    get("SELECT value FROM settings WHERE key = 'portal_mode'").then((row) => String(row?.value || '') === 'personal').catch(() => true)
  ]);
  return { servers: servers.map((server) => {
    const link = links.get(Number(server.id));
    // in "Share with friends" a guest that belongs to a user is shown, but not patched by the administrator
    return link ? { ...server, guest: { ...link, patchable: personal || !link.owned } } : server;
  }) };
}));
router.post('/pbs/test', bcRoute(async (req) => pbsSvc().testServer(req.body || {}, req.body?.id || null)));
router.post('/pbs', bcRoute(async (req) => pbsSvc().saveServer(req.body || {}), 'pbs.server_add'));
router.put('/pbs/:id', bcRoute(async (req) => pbsSvc().saveServer(req.body || {}, req.params.id), 'pbs.server_update'));
router.delete('/pbs/:id', bcRoute(async (req) => pbsSvc().deleteServer(req.params.id), 'pbs.server_delete'));
router.get('/pbs/:id/overview', bcRoute(async (req) => pbsSvc().overview(req.params.id)));
router.post('/pbs/:id/datastores/:store/gc', bcRoute(async (req) => ({ upid: await pbsSvc().startGc(req.params.id, req.params.store) }), 'pbs.gc'));
router.post('/pbs/:id/datastores/:store/verify', bcRoute(async (req) => ({ upid: await pbsSvc().startVerify(req.params.id, req.params.store, req.body || {}) }), 'pbs.verify'));
router.post('/pbs/:id/datastores/:store/prune', bcRoute(async (req) => ({ result: await pbsSvc().prune(req.params.id, req.params.store, req.body || {}) }), 'pbs.prune'));
router.post('/pbs/:id/datastores/:store/snapshots/delete', bcRoute(async (req) => pbsSvc().deleteSnapshot(req.params.id, req.params.store, req.body || {}), 'pbs.snapshot_delete'));
router.put('/pbs/:id/datastores/:store/snapshots', bcRoute(async (req) => {
  const body = req.body || {};
  if (typeof body.protected === 'boolean') await pbsSvc().setProtected(req.params.id, req.params.store, body, body.protected);
  if (typeof body.notes === 'string') await pbsSvc().setNotes(req.params.id, req.params.store, body, body.notes);
}, 'pbs.snapshot_update'));
router.get('/backup-center', bcRoute(async () => ({ clusters: await bcSvc().listClusters() })));
router.get('/backup-center/:clusterId', bcRoute(async (req) => bcSvc().state(req.params.clusterId)));
router.post('/backup-center/:clusterId/jobs', bcRoute(async (req) => bcSvc().createJob(req.params.clusterId, req.body || {}), 'backup.job_create'));
router.put('/backup-center/:clusterId/jobs/:jobId', bcRoute(async (req) => (typeof req.body?.enabled === 'boolean' && Object.keys(req.body).length === 1
  ? bcSvc().setJobEnabled(req.params.clusterId, req.params.jobId, req.body.enabled)
  : bcSvc().updateJob(req.params.clusterId, req.params.jobId, req.body || {})), 'backup.job_update'));
router.delete('/backup-center/:clusterId/jobs/:jobId', bcRoute(async (req) => bcSvc().deleteJob(req.params.clusterId, req.params.jobId), 'backup.job_delete'));
router.post('/backup-center/:clusterId/jobs/:jobId/run', bcRoute(async (req) => ({ started: await bcSvc().runJob(req.params.clusterId, req.params.jobId) }), 'backup.job_run'));
router.post('/backup-center/:clusterId/backup-now', bcRoute(async (req) => bcSvc().backupNow(req.params.clusterId, req.body || {}), 'backup.run'));
router.post('/backup-center/:clusterId/backups/delete', bcRoute(async (req) => bcSvc().deleteBackup(req.params.clusterId, req.body || {}), 'backup.delete'));
router.put('/backup-center/:clusterId/backups', bcRoute(async (req) => bcSvc().updateBackup(req.params.clusterId, req.body || {}), 'backup.update'));
router.post('/backup-center/:clusterId/restore', bcRoute(async (req) => bcSvc().restore(req.params.clusterId, req.body || {}), 'backup.restore'));
router.get('/backup-center/:clusterId/guests/:vmid/snapshots', bcRoute(async (req) => ({ snapshots: await bcSvc().snapshots(req.params.clusterId, req.params.vmid) })));
router.post('/backup-center/:clusterId/guests/:vmid/snapshots', bcRoute(async (req) => bcSvc().createSnapshot(req.params.clusterId, req.params.vmid, req.body || {}), 'snapshot.create'));
router.post('/backup-center/:clusterId/guests/:vmid/snapshots/:name/rollback', bcRoute(async (req) => bcSvc().rollbackSnapshot(req.params.clusterId, req.params.vmid, req.params.name, req.body || {}), 'snapshot.rollback'));
router.delete('/backup-center/:clusterId/guests/:vmid/snapshots/:name', bcRoute(async (req) => bcSvc().deleteSnapshot(req.params.clusterId, req.params.vmid, req.params.name), 'snapshot.delete'));
router.post('/backup-center/:clusterId/attach-pbs', bcRoute(async (req) => bcSvc().attachPbs(req.params.clusterId, req.body || {}), 'pbs.attach'));
router.get('/backup-center/:clusterId/tasks/:node/:upid', bcRoute(async (req) => bcSvc().taskLog(req.params.clusterId, req.params.node, req.params.upid)));
/* -------------------------------------------- 1.5.158: node backups (beta) */
// The system disk of the Proxmox nodes themselves, to a Backup Server. Admin only (this router),
// every action lands in the audit log, also each file that leaves a backup. NODE_BACKUPS=0 hides it.
const nbSvc = () => require('../services/nodeBackupService');
const nbRoute = (handler, audit) => async (req, res, next) => {
  try {
    if (!backupCenterOn() || !nbSvc().enabled()) return res.status(404).json({ message: 'Node backups are switched off.' });
    const result = await handler(req, res);
    if (audit) {
      const target = [req.params.clusterId, req.params.node].filter(Boolean).join('/');
      await logAudit(req, audit, target, typeof result?.auditDetails === 'string' ? result.auditDetails : undefined).catch(() => {});
    }
    if (res.headersSent) return;
    if (result && result.auditDetails !== undefined) delete result.auditDetails;
    res.json(result === undefined ? { ok: true } : result);
  } catch (error) {
    if (audit && /restore|download|key/.test(audit)) await logAudit(req, `${audit}_failed`, [req.params.clusterId, req.params.node].filter(Boolean).join('/'), String(error.message || '').slice(0, 200)).catch(() => {});
    if (res.headersSent) return res.end();
    if (error.status) return res.status(error.status).json({ message: error.message });
    next(error);
  }
};
const nbAttachment = (res, name, type = 'application/octet-stream') => {
  const safe = String(name || 'file').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 120) || 'file';
  res.setHeader('Content-Type', type);
  res.setHeader('Content-Disposition', `attachment; filename="${safe}"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
};
router.get('/node-backups/:clusterId', nbRoute(async (req) => nbSvc().state(req.params.clusterId)));
router.get('/node-backups/:clusterId/datastores/:serverId', nbRoute(async (req) => ({ datastores: await nbSvc().datastoresOf(req.params.serverId) })));
router.put('/node-backups/:clusterId/config', nbRoute(async (req) => ({ config: await nbSvc().saveConfig(req.params.clusterId, req.body || {}) }), 'node_backup.config'));
router.post('/node-backups/:clusterId/test', nbRoute(async (req) => nbSvc().testSetup(req.params.clusterId), 'node_backup.test_setup'));
router.post('/node-backups/:clusterId/key', nbRoute(async (req) => ({ key: await nbSvc().createKey(req.params.clusterId) }), 'node_backup.key_create'));
router.post('/node-backups/:clusterId/key/confirm', nbRoute(async (req) => nbSvc().confirmKey(req.params.clusterId), 'node_backup.key_confirm'));
router.get('/node-backups/:clusterId/key/download', nbRoute(async (req, res) => {
  const file = await nbSvc().exportKey(req.params.clusterId);
  nbAttachment(res, file.filename, 'application/json');
  res.send(file.text);
}, 'node_backup.key_download'));
router.post('/node-backups/:clusterId/run', nbRoute(async (req) => nbSvc().runNow(req.params.clusterId, req.body || {}, req.user?.email), 'node_backup.run'));
router.get('/node-backups/:clusterId/runs/:runId', nbRoute(async (req) => nbSvc().runById(req.params.clusterId, req.params.runId)));
router.get('/node-backups/:clusterId/nodes/:node/files', nbRoute(async (req) => nbSvc().listFiles(req.params.clusterId, req.params.node, req.query || {})));
router.get('/node-backups/:clusterId/nodes/:node/preview', nbRoute(async (req) => {
  const file = await nbSvc().previewFile(req.params.clusterId, req.params.node, req.query || {});
  return { ...file, auditDetails: String(req.query.path || '').slice(0, 300) };
}, 'node_backup.file_view'));
router.get('/node-backups/:clusterId/nodes/:node/download', nbRoute(async (req, res) => {
  const file = await nbSvc().readFile(req.params.clusterId, req.params.node, req.query || {});
  await logAudit(req, 'node_backup.file_download', `${req.params.clusterId}/${req.params.node}`, String(req.query.path || '').slice(0, 300)).catch(() => {});
  nbAttachment(res, file.name);
  if (file.buffer) return void res.send(file.buffer);
  await new Promise((resolve) => { file.stream.on('error', resolve); res.on('close', resolve); file.stream.pipe(res); });
}));
router.post('/node-backups/:clusterId/nodes/:node/restore', nbRoute(async (req) => {
  const result = await nbSvc().restoreFiles(req.params.clusterId, req.params.node, req.body || {}, req.user?.email);
  return { ...result, auditDetails: `${req.body?.where === 'original' ? 'original' : 'folder'}: ${(req.body?.paths || []).join(', ').slice(0, 400)}` };
}, 'node_backup.restore'));
router.post('/node-backups/:clusterId/nodes/:node/test', nbRoute(async (req) => nbSvc().testRestore(req.params.clusterId, req.params.node, req.body || {}, req.user?.email), 'node_backup.restore_test'));
// 1.5.146: "Install all" for one list (node, linux, windows, lxc), one system after another
router.post('/patches/install-all/:group', async (req, res, next) => {
  try {
    if (process.env.PATCH_MANAGEMENT === '0') return res.status(404).json({ message: 'Patch management is switched off.' });
    const result = await require('../services/patchService').installAll(String(req.params.group || ''));
    await logAudit(req, 'patches.install_all', `${req.params.group}:${result.count}`);
    res.json(result);
  } catch (err) {
    if (err.status) return res.status(err.status).json({ message: err.message });
    next(err);
  }
});
router.post('/patches/:kind/:clusterId/:target/:action', async (req, res, next) => {
  try {
    if (process.env.PATCH_MANAGEMENT === '0') return res.status(404).json({ message: 'Patch management is switched off.' });
    const { kind, clusterId, target: id, action } = req.params;
    const result = await require('../services/patchService').act(kind, clusterId, id, action);
    if (action !== 'check') await logAudit(req, `patches.${action}`, `${kind}:${clusterId}:${id}`);
    res.json(result || { ok: true });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ message: err.message });
    next(err);
  }
});
// 1.5.56: own overview layout, stored per account (same in every browser).
router.get('/overview-layout', async (req, res, next) => {
  try { res.json({ layout: await require('../services/overviewLayoutService').getOverviewLayout(req.user.id, 'admin') }); } catch (err) { next(err); }
});
router.put('/overview-layout', async (req, res, next) => {
  try { res.json({ layout: await require('../services/overviewLayoutService').saveOverviewLayout(req.user.id, 'admin', req.body?.reset ? null : req.body) }); } catch (err) { next(err); }
});
 // 1.5.9: bug reports

router.put('/resources/:id/self-service-ip', async (req, res, next) => {
  try {
    const resourceId = req.params.id;
    const newIp = normalizeManualIpv4(req.body?.ip);
    if (!newIp) throw new AppError('A new IPv4 address is required', HTTP_STATUS.BAD_REQUEST);

    const resource = await get(`
      SELECT
        r.*,
        pc.name AS cluster_name,
        pc.url AS cluster_url,
        pc.api_token,
        pc.ip_start,
        pc.ip_end,
        pc.ip_prefix,
        pc.gateway,
        pc.bridge,
        pm.id AS provisioned_id,
        pm.ip AS provisioned_ip,
        pm.user_id AS provisioned_user_id
      FROM resources r
      JOIN proxmox_clusters pc ON pc.id = r.cluster_id
      LEFT JOIN provisioned_machines pm
        ON pm.cluster_id = r.cluster_id
       AND CAST(pm.vmid AS TEXT) = CAST(r.container_id AS TEXT)
      WHERE r.id = ?
    `, [resourceId]);

    if (!resource) throw new AppError('Resource not found', HTTP_STATUS.NOT_FOUND);
    const selfService = !!resource.provisioned_id
      && String(resource.provisioned_user_id || '') === String(resource.user_id || '');
    if (!selfService) {
      throw new AppError('Only Self-service containers use this IP maintenance action', HTTP_STATUS.BAD_REQUEST);
    }

    const reserved = await all(
      'SELECT id, ip FROM provisioned_machines WHERE cluster_id = ? AND id != ? AND ip IS NOT NULL',
      [resource.cluster_id, resource.provisioned_id]
    );
    const collision = reserved.find((row) => String(row.ip || '').split('/')[0].trim() === newIp);
    if (collision) throw new AppError('This IP address is already assigned to another Self-service container', HTTP_STATUS.CONFLICT);

    const apiToken = decrypt(resource.api_token);
    const capabilities = await getCapabilities(resource.cluster_url, apiToken);
    // 1.5.156: Sys.Audit only while UPC sets firewall rules (not in "Only for me")
    const firewallOffNow = await require('../services/portalFirewallService').firewallOff();
    if (!capabilities.canManageFirewall || (!capabilities.canVerifyFirewall && !firewallOffNow)) {
      throw new AppError('The Proxmox API token is missing the network/firewall permissions required to change Self-service IP addresses', HTTP_STATUS.FORBIDDEN);
    }

    const liveResources = await getClusterResources(resource.cluster_url, apiToken);
    const live = liveResources.find((item) => String(item.vmid) === String(resource.container_id));
    if (!live) throw new AppError('The Self-service container was not found in Proxmox', HTTP_STATUS.NOT_FOUND);
    if (String(live.type || '').toLowerCase() !== 'lxc') {
      throw new AppError('Self-service IP maintenance is currently available for LXC containers only', HTTP_STATUS.BAD_REQUEST);
    }
    if (String(live.status || '').toLowerCase() === 'running' && !capabilities.canPower) {
      throw new AppError('The Proxmox API token needs VM.PowerMgmt to restart a running container after changing its IP address', HTTP_STATUS.FORBIDDEN);
    }

    const blockedDestinations = new Set(
      reserved.map((row) => String(row.ip || '').split('/')[0].trim()).filter(Boolean)
    );
    const nodeAddresses = await getClusterNodeAddresses(resource.cluster_url, apiToken).catch(() => []);
    nodeAddresses.forEach((ip) => blockedDestinations.add(ip));

    const networkResult = await updateSelfServiceLxcNetwork(
      resource.cluster_url,
      apiToken,
      live.node,
      resource.container_id,
      {
        status: live.status,
        ip: newIp,
        ipPrefix: resource.ip_prefix ?? 24,
        gateway: resource.gateway || '',
        bridge: resource.bridge || 'vmbr0',
        blockedDestinations: Array.from(blockedDestinations)
      }
    );

    await run(
      'UPDATE provisioned_machines SET ip = ? WHERE id = ?',
      [newIp, resource.provisioned_id]
    );

    const publications = await all(
      'SELECT * FROM resource_publications WHERE resource_id = ? ORDER BY id ASC',
      [resourceId]
    );
    let pangolinUpdated = 0;
    const pangolinErrors = [];

    if (publications.length > 0) {
      const publishingConfig = await getPangolinConfig(resource.cluster_id);
      for (const publication of publications) {
        try {
          await updatePublicationTargetIp(publishingConfig, publication, newIp);
          await run(
            `UPDATE resource_publications
             SET status = 'active', last_error = '', updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [publication.id]
          );
          pangolinUpdated += 1;
        } catch (publicationError) {
          const message = String(publicationError?.message || 'Pangolin target update failed').slice(0, 1000);
          pangolinErrors.push({ id: publication.id, message });
          await run(
            `UPDATE resource_publications
             SET status = 'error', last_error = ?, updated_at = CURRENT_TIMESTAMP
             WHERE id = ?`,
            [message, publication.id]
          );
        }
      }
    }

    const oldIp = String(resource.provisioned_ip || '').split('/')[0].trim();
    await logAudit(
      req,
      'admin.selfservice.ip.change',
      `resource:${resourceId}`,
      `${resource.name || resource.container_id}: ${oldIp || 'unknown'} -> ${newIp}; Pangolin ${pangolinUpdated}/${publications.length}`
    );

    const rows = await getResourceRows(resourceId);
    const enriched = await enrichResources(rows);
    const failedCount = pangolinErrors.length;
    res.json({
      resource: enriched[0],
      network: networkResult,
      pangolin: {
        found: publications.length,
        updated: pangolinUpdated,
        failed: failedCount,
        errors: pangolinErrors
      },
      message: publications.length
        ? `Container IP changed to ${newIp}. ${pangolinUpdated} Pangolin target${pangolinUpdated === 1 ? '' : 's'} updated.`
        : `Container IP changed to ${newIp}.`,
      warning: failedCount
        ? `${failedCount} Pangolin target${failedCount === 1 ? '' : 's'} could not be updated automatically. The publication is marked with an error.`
        : ''
    });
  } catch (err) {
    next(err);
  }
});

router.delete('/resources/:id/portal-entry', async (req, res, next) => {
  try {
    const resourceId = req.params.id;
    const resource = await get(`
      SELECT
        r.*,
        pm.id AS provisioned_id,
        pm.user_id AS provisioned_user_id
      FROM resources r
      LEFT JOIN provisioned_machines pm
        ON pm.cluster_id = r.cluster_id
       AND CAST(pm.vmid AS TEXT) = CAST(r.container_id AS TEXT)
      WHERE r.id = ?
    `, [resourceId]);

    if (!resource) {
      throw new AppError('Resource not found', HTTP_STATUS.NOT_FOUND);
    }

    const selfService = !!resource.provisioned_id
      && String(resource.provisioned_user_id || '') === String(resource.user_id || '');

    if (selfService) {
      throw new AppError(
        'Self-service machines cannot be removed with the portal-only delete action',
        HTTP_STATUS.BAD_REQUEST
      );
    }

    const publications = await all('SELECT * FROM resource_publications WHERE resource_id = ?', [resourceId]);
    if (publications.length > 0) {
      const publishingConfig = await getPangolinConfig(resource.cluster_id);
      for (const publication of publications) {
        await deletePublication(publishingConfig, publication);
      }
      await run('DELETE FROM resource_publications WHERE resource_id = ?', [resourceId]);
    }

    await run('DELETE FROM resource_credentials WHERE resource_id = ?', [resourceId]);
    await run('DELETE FROM resources WHERE id = ?', [resourceId]);

    await logAudit(
      req,
      'resource.delete',
      `resource:${resourceId}`,
      `${resource.name || resource.container_id} (portal entry only; Proxmox machine untouched)`
    );

    res.json({
      message: 'Service entry deleted successfully',
      machineDeleted: false
    });
  } catch (err) {
    next(err);
  }
});

router.delete('/resources/:id', async (req, res, next) => {
  try {
    const resourceId = req.params.id;
    const resource = await get(`
      SELECT
        r.*,
        pc.url AS cluster_url,
        pc.api_token,
        pm.id AS provisioned_id,
        pm.user_id AS provisioned_user_id
      FROM resources r
      JOIN proxmox_clusters pc ON pc.id = r.cluster_id
      LEFT JOIN provisioned_machines pm
        ON pm.cluster_id = r.cluster_id
       AND CAST(pm.vmid AS TEXT) = CAST(r.container_id AS TEXT)
      WHERE r.id = ?
    `, [resourceId]);

    if (!resource) {
      throw new AppError('Resource not found', HTTP_STATUS.NOT_FOUND);
    }

    const selfService = !!resource.provisioned_id
      && String(resource.provisioned_user_id || '') === String(resource.user_id || '');


    let selfServiceApiToken = '';
    if (selfService) {
      selfServiceApiToken = decrypt(resource.api_token);
      const capabilities = await getCapabilities(resource.cluster_url, selfServiceApiToken);
      if (!capabilities.canProvision) {
        throw new AppError('Machine deletion is not permitted for this cluster token', HTTP_STATUS.FORBIDDEN);
      }
    }

    const publications = await all('SELECT * FROM resource_publications WHERE resource_id = ?', [resourceId]);
    if (publications.length > 0) {
      const publishingConfig = await getPangolinConfig(resource.cluster_id);
      for (const publication of publications) {
        await deletePublication(publishingConfig, publication);
      }
      await run('DELETE FROM resource_publications WHERE resource_id = ?', [resourceId]);
    }

    // Administrator-created resources are only portal assignments. Deleting
    // them keeps the underlying Proxmox VM/CT untouched. Self-service machines
    // are different: they belong to the portal lifecycle, so an administrator
    // deletion destroys the actual VM/CT and then removes the portal records.
    if (selfService) {
      const apiToken = selfServiceApiToken;
      const liveResources = await getAllContainers(resource.cluster_url, apiToken);
      const live = liveResources.find((item) => String(item.vmid) === String(resource.container_id));
      let upid = '';
      let node = live?.node || '';

      if (live) {
        const result = await destroyProxmoxResource(resource.cluster_url, apiToken, live.node, live.type, live.vmid);
        upid = result.upid || '';
        node = result.node || live.node;
      }

      await run('DELETE FROM resource_credentials WHERE resource_id = ?', [resourceId]);
      await run('DELETE FROM resources WHERE id = ?', [resourceId]);
      await run('DELETE FROM provisioned_machines WHERE id = ?', [resource.provisioned_id]);
      // 1.5.32: the App Store installation goes with its container (as for the user delete), so an
      // old installation never points at a later server with the same container ID.
      const appDeployments = await all('SELECT id FROM app_store_deployments WHERE resource_id = ?', [resourceId]);
      for (const deployment of appDeployments) {
        await run('DELETE FROM app_store_deployment_events WHERE deployment_id = ?', [deployment.id]).catch(() => {});
        await run('DELETE FROM app_store_deployments WHERE id = ?', [deployment.id]);
      }
      require('../services/ownNetworkService').scheduleOwnNetworkSync();

      await logAudit(
        req,
        'admin.machine.delete',
        `resource:${resourceId}`,
        `${resource.name || resource.container_id} (VMID ${resource.container_id})`
      );
      return res.json({ message: 'Self-service machine deletion started', upid, node });
    }

    await run('DELETE FROM resources WHERE id = ?', [resourceId]);
    // 1.5.51: "Only for me" adds unknown Proxmox guests to the user view; a guest removed here stays removed.
    // 1.5.130: only when the guest itself stays. A destroyed self-service machine (above) is not remembered,
    // otherwise a later guest that gets the same VMID would never show up.
    await require('../services/personalViewService').rememberRemoved(resource.cluster_id, resource.container_id).catch(() => {});
    await logAudit(req, 'resource.delete', `resource:${resourceId}`, resource.name || String(resource.container_id));
    res.json({ message: 'Resource deleted successfully' });
  } catch (err) {
    next(err);
  }
});

router.get('/assignments', async (req, res, next) => {
  try {
    const assignments = await all(`
      SELECT
        ca.*,
        pc.name as cluster_name,
        u.email as assigned_to_name,
        u.name as assigned_user_name
      FROM container_assignments ca
      LEFT JOIN proxmox_clusters pc ON ca.cluster_id = pc.id
      LEFT JOIN users u ON ca.assigned_to_id = u.id
      WHERE ca.assigned_to_type = 'user'
      ORDER BY ca.created_at DESC
    `);

    res.json({ assignments });
  } catch (err) {
    next(err);
  }
});

router.post('/assignments', async (req, res, next) => {
  try {
    const { containerId, clusterId, assignedToId } = req.body;

    if (!containerId || !clusterId || !assignedToId) {
      throw new AppError('Missing required fields', HTTP_STATUS.BAD_REQUEST);
    }

    const user = await get('SELECT id FROM users WHERE id = ?', [assignedToId]);
    if (!user) {
      throw new AppError('User not found', HTTP_STATUS.NOT_FOUND);
    }

    const cluster = await get('SELECT id FROM proxmox_clusters WHERE id = ?', [clusterId]);
    if (!cluster) {
      throw new AppError('Cluster not found', HTTP_STATUS.NOT_FOUND);
    }

    const result = await run(
      'INSERT INTO container_assignments (container_id, cluster_id, assigned_to_type, assigned_to_id) VALUES (?, ?, ?, ?)',
      [String(containerId), clusterId, 'user', assignedToId]
    );

    res.status(HTTP_STATUS.CREATED).json({
      assignment: {
        id: result.lastID,
        containerId: String(containerId),
        clusterId,
        assignedToType: 'user',
        assignedToId
      }
    });
  } catch (err) {
    next(err);
  }
});

router.delete('/assignments/:id', async (req, res, next) => {
  try {
    const assignmentId = req.params.id;
    const assignment = await get('SELECT * FROM container_assignments WHERE id = ?', [assignmentId]);

    if (!assignment) {
      throw new AppError('Assignment not found', HTTP_STATUS.NOT_FOUND);
    }

    await run('DELETE FROM container_assignments WHERE id = ?', [assignmentId]);
    res.json({ message: 'Assignment deleted successfully' });
  } catch (err) {
    next(err);
  }
});

router.get('/pangolin-publications', async (req, res, next) => {
  try {
    const clusterId = Number(req.query.clusterId || 0) || null;
    if (clusterId) await requirePangolinClusterAccess(clusterId);
    const publications = await all(`
      SELECT
        rp.*,
        r.name AS resource_name,
        r.container_id,
        r.cluster_id,
        u.name AS user_name,
        u.email AS user_email,
        pc.name AS cluster_name
      FROM resource_publications rp
      JOIN resources r ON r.id = rp.resource_id
      LEFT JOIN users u ON u.id = r.user_id
      JOIN proxmox_clusters pc ON pc.id = r.cluster_id
      ${clusterId ? 'WHERE r.cluster_id = ?' : ''}
      ORDER BY rp.updated_at DESC
    `, clusterId ? [clusterId] : []);
    res.json({
      publications: publications.map((item) => ({
        id: item.id,
        resourceId: item.resource_id,
        resourceName: item.resource_name,
        containerId: item.container_id,
        userName: item.user_name,
        userEmail: item.user_email,
        clusterName: item.cluster_name,
        clusterId: item.cluster_id,
        protocol: item.protocol,
        subdomain: item.subdomain || '',
        publicPort: item.public_port,
        targetPort: item.target_port,
        targetMethod: item.target_method || '',
        publicUrl: item.public_url || '',
        status: item.status || 'active',
        lastError: item.last_error || '',
        updatedAt: item.updated_at
      }))
    });
  } catch (err) {
    next(err);
  }
});

router.delete('/pangolin-publications/:publicationId', async (req, res, next) => {
  try {
    const publication = await get(`
      SELECT rp.*, r.cluster_id
      FROM resource_publications rp
      JOIN resources r ON r.id = rp.resource_id
      WHERE rp.id = ?
    `, [req.params.publicationId]);
    if (!publication) throw new AppError('Publication not found', HTTP_STATUS.NOT_FOUND);
    const config = await getPangolinConfig(publication.cluster_id);
    await deletePublication(config, publication);
    await run('DELETE FROM resource_publications WHERE id = ?', [publication.id]);
    await require('../services/appStoreService').syncPrimaryUrl(publication.resource_id);
    await logAudit(req, 'resource.publication.admin-remove', `resource:${publication.resource_id}:publication:${publication.id}`);
    res.json({ message: 'Public access removed' });
  } catch (err) {
    next(err);
  }
});

router.get('/pangolin-settings', async (req, res, next) => {
  try {
    const clusterId = Number(req.query.clusterId || 0) || null;
    if (clusterId) await requirePangolinClusterAccess(clusterId);
    const config = await getPangolinConfig(clusterId);
    const publicationCount = clusterId
      ? await get(`SELECT COUNT(*) AS total FROM resource_publications rp JOIN resources r ON r.id = rp.resource_id WHERE r.cluster_id = ?`, [clusterId])
      : await get('SELECT COUNT(*) AS total FROM resource_publications');
    res.json({
      settings: getPublicPangolinConfig(config),
      publicationCount: Number(publicationCount?.total || 0)
    });
  } catch (err) {
    next(err);
  }
});

router.put('/pangolin-settings', async (req, res, next) => {
  try {
    const clusterId = Number(req.body?.clusterId || req.query.clusterId || 0) || null;
    if (clusterId) await requirePangolinClusterAccess(clusterId);
    const config = await savePangolinConfig(req.body || {}, clusterId);
    await logAudit(req, 'settings.pangolin.update', clusterId ? `cluster:${clusterId}:pangolin` : 'pangolin', `enabled=${config.enabled}`);
    res.json({ message: 'Pangolin settings updated successfully', settings: getPublicPangolinConfig(config) });
  } catch (err) {
    next(err);
  }
});

router.post('/pangolin-settings/test', async (req, res, next) => {
  try {
    const clusterId = Number(req.body?.clusterId || 0) || null;
    if (clusterId) await requirePangolinClusterAccess(clusterId);
    const result = await testPangolinConnection(req.body || {});
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/pangolin-settings/discover', async (req, res, next) => {
  try {
    const clusterId = Number(req.body?.clusterId || 0) || null;
    if (clusterId) await requirePangolinClusterAccess(clusterId);
    const result = await discoverPangolin(req.body || {});
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.get('/settings', async (req, res, next) => {
  try {
    const settings = await all('SELECT key, value FROM settings');
    const settingsObj = {};

    settings.forEach(setting => {
      settingsObj[setting.key] = ['smtp_password', 'cloudflare_email_token', 'pangolin_api_key'].includes(setting.key) ? '***hidden***' : setting.value;
    });

    res.json({ settings: settingsObj });
  } catch (err) {
    next(err);
  }
});

router.put('/settings', async (req, res, next) => {
  try {
    const {
      emailProvider,
      smtpHost,
      smtpPort,
      smtpUser,
      smtpPassword,
      cloudflareToken,
      senderName,
      senderEmail
    } = req.body;

    const provider = String(emailProvider || 'smtp').trim().toLowerCase() === 'cloudflare' ? 'cloudflare' : 'smtp';
    const normalizedSenderName = String(senderName || '').trim().slice(0, 120);
    const normalizedSenderEmail = String(senderEmail || '').trim();
    if (normalizedSenderEmail && !looksLikeEmail(normalizedSenderEmail)) {
      throw new AppError('Sender email is invalid', HTTP_STATUS.BAD_REQUEST);
    }

    if (provider === 'cloudflare') {
      if (!normalizedSenderEmail) {
        throw new AppError('Sender email is required for Cloudflare Email', HTTP_STATUS.BAD_REQUEST);
      }
      const currentToken = await get('SELECT value FROM settings WHERE key = ?', ['cloudflare_email_token']);
      const tokenProvided = cloudflareToken && cloudflareToken !== '***hidden***';
      if (!currentToken?.value && !tokenProvided) {
        throw new AppError('Cloudflare API token is required', HTTP_STATUS.BAD_REQUEST);
      }
      if (tokenProvided) {
        await run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['cloudflare_email_token', encryptString(String(cloudflareToken).trim())]);
      }
    } else {
      const currentPassword = await get('SELECT value FROM settings WHERE key = ?', ['smtp_password']);
      const passwordRequired = !currentPassword?.value || (smtpPassword && smtpPassword !== '***hidden***');
      validateSmtp({ smtpHost, smtpPort, smtpUser, smtpPassword }, passwordRequired);

      await run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['smtp_host', String(smtpHost).trim()]);
      await run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['smtp_port', String(smtpPort).trim()]);
      await run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['smtp_user', String(smtpUser).trim()]);
      if (smtpPassword && smtpPassword !== '***hidden***') {
        await run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['smtp_password', encryptString(smtpPassword)]);
      }
    }

    await run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['email_provider', provider]);
    await run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['smtp_from_name', normalizedSenderName]);
    await run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['smtp_from_email', normalizedSenderEmail]);

    await initializeEmailService();
    res.json({ message: provider === 'cloudflare' ? 'Cloudflare Email settings updated successfully' : 'SMTP settings updated successfully' });
  } catch (err) {
    next(err);
  }
});

// 1.5.49: usage of the portal: 'shared' (with friends: users, groups, self-service) or
// 'personal' (only the owner; user and group parts hidden, nothing is deleted).
router.get('/settings/portal-mode', async (req, res, next) => {
  try {
    const firewall = require('../services/portalFirewallService');
    res.json({ portalMode: await getPortalMode(), firewall: await firewall.jobState(), firewallInPersonal: firewall.keepInPersonal() });
  } catch (err) {
    next(err);
  }
});

router.put('/settings/portal-mode', async (req, res, next) => {
  try {
    const mode = String(req.body?.portalMode || '');
    if (!PORTAL_MODES.includes(mode)) throw new AppError('Unsupported portal mode', HTTP_STATUS.BAD_REQUEST);
    // 1.5.156: editions with "shared-only" have no "Only for me"
    if (mode === 'personal' && require('../services/portalModeService').sharedOnly()) throw new AppError('This edition always runs in the mode "Share with friends"', HTTP_STATUS.BAD_REQUEST);
    const previous = await getPortalMode();
    const saved = await setPortalMode(mode);
    await logAudit(req, 'admin.portal_mode', saved);
    // 1.5.113: "Only for me" removes the firewall rules of the portal, "Share with friends" creates them again
    const firewall = require('../services/portalFirewallService');
    firewall.onModeChange(previous, saved);
    res.json({ portalMode: saved, firewall: await firewall.jobState() });
  } catch (err) {
    next(err);
  }
});

// 1.5.127: theme of the whole portal ("Share with friends"; in "Only for me" every account chooses).
router.get('/settings/portal-theme', async (req, res, next) => {
  try {
    res.json({ theme: await require('../services/themeService').getPortalTheme() });
  } catch (err) {
    next(err);
  }
});

router.put('/settings/portal-theme', async (req, res, next) => {
  try {
    const themes = require('../services/themeService');
    const current = await themes.getPortalTheme();
    const custom = req.body?.custom === undefined ? current.custom : req.body.custom;
    const saved = await themes.setPortalTheme({ id: req.body?.theme, custom });
    await logAudit(req, 'admin.portal_theme', saved.id);
    res.json({ theme: saved });
  } catch (err) {
    next(err);
  }
});

router.get('/settings/infrastructure-notifications', async (req, res, next) => {
  try {
    const row = await get(
      `SELECT notify_cluster_down, notify_node_down, notify_pangolin_down
       FROM users WHERE id = ? AND role = 'admin'`,
      [req.user.id]
    );
    if (!row) throw new AppError('Administrator not found', HTTP_STATUS.NOT_FOUND);
    res.json({
      preferences: {
        notifyClusterDown: !!row.notify_cluster_down,
        notifyNodeDown: !!row.notify_node_down,
        notifyPangolinDown: !!row.notify_pangolin_down
      }
    });
  } catch (err) {
    next(err);
  }
});

router.put('/settings/infrastructure-notifications', async (req, res, next) => {
  try {
    const notifyClusterDown = req.body?.notifyClusterDown === true;
    const notifyNodeDown = req.body?.notifyNodeDown === true;
    const notifyPangolinDown = req.body?.notifyPangolinDown === true;

    await run(
      `UPDATE users
       SET notify_cluster_down = ?, notify_node_down = ?, notify_pangolin_down = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND role = 'admin'`,
      [notifyClusterDown ? 1 : 0, notifyNodeDown ? 1 : 0, notifyPangolinDown ? 1 : 0, req.user.id]
    );

    await logAudit(
      req,
      'admin.infrastructure_notifications_updated',
      req.user.email || String(req.user.id),
      `cluster=${notifyClusterDown}; node=${notifyNodeDown}; pangolin=${notifyPangolinDown}`
    );

    res.json({
      message: 'Infrastructure notification settings updated',
      preferences: { notifyClusterDown, notifyNodeDown, notifyPangolinDown }
    });
  } catch (err) {
    next(err);
  }
});

router.post('/settings/test-smtp', async (req, res, next) => {
  try {
    const provider = String(req.body?.emailProvider || 'smtp').trim().toLowerCase() === 'cloudflare' ? 'cloudflare' : 'smtp';
    let result;
    if (provider === 'cloudflare') {
      const storedToken = await get('SELECT value FROM settings WHERE key = ?', ['cloudflare_email_token']);
      const providedToken = String(req.body?.cloudflareToken || '').trim();
      const token = (!providedToken || providedToken === '***hidden***')
        ? decryptString(storedToken?.value || '')
        : providedToken;
      if (!token) throw new AppError('Cloudflare API token is required', HTTP_STATUS.BAD_REQUEST);
      result = await testSmtpConnection('smtp.mx.cloudflare.net', '465', 'api_token', token);
    } else {
      const storedSmtp = await getStoredSmtpSettings();
      const smtp = resolveSmtpSettings(req.body, storedSmtp);
      validateSmtp(smtp, true);
      result = await testSmtpConnection(smtp.smtpHost, smtp.smtpPort, smtp.smtpUser, smtp.smtpPassword);
    }
    res.status(result.success ? HTTP_STATUS.OK : HTTP_STATUS.BAD_REQUEST).json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/clusters/test-connection', async (req, res, next) => {
  try {
    const { url, apiToken } = await resolveClusterTestData(req.body);
    const result = await testConnection(url, apiToken);
    res.status(result.success ? HTTP_STATUS.OK : HTTP_STATUS.BAD_REQUEST).json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/settings/test-proxmox', async (req, res, next) => {
  try {
    const { url, apiToken } = await resolveClusterTestData(req.body);
    const result = await testConnection(url, apiToken);
    res.status(result.success ? HTTP_STATUS.OK : HTTP_STATUS.BAD_REQUEST).json(result);
  } catch (err) {
    next(err);
  }
});


/* ------------------------------------------------------------------------
 * v3.0: Maintenance windows (announcements)
 * ---------------------------------------------------------------------- */

function validateMaintenanceInput({ title, startsAt, endsAt, severity }) {
  if (!title || !String(title).trim()) {
    throw new AppError('Maintenance title is required', HTTP_STATUS.BAD_REQUEST);
  }
  const starts = new Date(startsAt);
  const ends = new Date(endsAt);
  if (Number.isNaN(starts.getTime()) || Number.isNaN(ends.getTime()) || ends <= starts) {
    throw new AppError('Maintenance time window is invalid', HTTP_STATUS.BAD_REQUEST);
  }
  if (severity && !['info', 'warning', 'critical'].includes(severity)) {
    throw new AppError('Maintenance severity is invalid', HTTP_STATUS.BAD_REQUEST);
  }
  return { starts, ends };
}

async function notifyMaintenance(windowRow) {
  const users = await all('SELECT id, email, name, preferred_language, preferred_theme FROM users WHERE notify_maintenance = 1 AND admin_of_user_id IS NULL');
  for (const user of users) {
    const template = maintenanceTemplate({
      name: user.name,
      title: windowRow.title,
      message: windowRow.message,
      startsAt: windowRow.starts_at,
      endsAt: windowRow.ends_at,
      severity: windowRow.severity,
      language: user.preferred_language || 'en',
      theme: user.preferred_theme || 'light'
    });
    try {
      await sendEmail(user.email, template.subject, template.text, template.html);
    } catch (err) {
      console.error(`Maintenance mail to ${user.email} failed:`, err.message);
    }
  }
  return users.length;
}

router.get('/maintenance', async (req, res, next) => {
  try {
    const windows = await all(
      `SELECT m.*, u.name AS created_by_name
       FROM maintenance_windows m
       LEFT JOIN users u ON u.id = m.created_by
       ORDER BY datetime(m.starts_at) DESC
       LIMIT 100`
    );
    res.json({ windows });
  } catch (err) {
    next(err);
  }
});

router.post('/maintenance', async (req, res, next) => {
  try {
    const { title, message = '', startsAt, endsAt, severity = 'info', notifyUsers = false } = req.body;
    const { starts, ends } = validateMaintenanceInput({ title, startsAt, endsAt, severity });

    const result = await run(
      `INSERT INTO maintenance_windows (title, message, severity, starts_at, ends_at, notify_users, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [String(title).trim(), String(message || '').trim(), severity, starts.toISOString(), ends.toISOString(), notifyUsers ? 1 : 0, req.user.id]
    );

    await logAudit(req, 'admin.maintenance_created', String(title).trim(), `${starts.toISOString()} - ${ends.toISOString()}`);

    const windowRow = await get('SELECT * FROM maintenance_windows WHERE id = ?', [result.lastID]);

    let notified = 0;
    if (notifyUsers) {
      notified = await notifyMaintenance(windowRow);
      await run('UPDATE maintenance_windows SET notified_at = CURRENT_TIMESTAMP WHERE id = ?', [result.lastID]);
    }

    res.status(HTTP_STATUS.CREATED).json({ message: 'Maintenance window created', window: windowRow, notified });
  } catch (err) {
    next(err);
  }
});

router.put('/maintenance/:id', async (req, res, next) => {
  try {
    const existing = await get('SELECT * FROM maintenance_windows WHERE id = ?', [req.params.id]);
    if (!existing) {
      throw new AppError('Maintenance window not found', HTTP_STATUS.NOT_FOUND);
    }

    const { title = existing.title, message = existing.message, startsAt = existing.starts_at, endsAt = existing.ends_at, severity = existing.severity, notifyUsers } = req.body;
    const { starts, ends } = validateMaintenanceInput({ title, startsAt, endsAt, severity });

    await run(
      `UPDATE maintenance_windows
       SET title = ?, message = ?, severity = ?, starts_at = ?, ends_at = ?, updated_at = CURRENT_TIMESTAMP
       WHERE id = ?`,
      [String(title).trim(), String(message || '').trim(), severity, starts.toISOString(), ends.toISOString(), req.params.id]
    );

    await logAudit(req, 'admin.maintenance_updated', String(title).trim());

    const windowRow = await get('SELECT * FROM maintenance_windows WHERE id = ?', [req.params.id]);

    let notified = 0;
    if (notifyUsers) {
      notified = await notifyMaintenance(windowRow);
      await run('UPDATE maintenance_windows SET notified_at = CURRENT_TIMESTAMP WHERE id = ?', [req.params.id]);
    }

    res.json({ message: 'Maintenance window updated', window: windowRow, notified });
  } catch (err) {
    next(err);
  }
});

router.delete('/maintenance/:id', async (req, res, next) => {
  try {
    const existing = await get('SELECT * FROM maintenance_windows WHERE id = ?', [req.params.id]);
    if (!existing) {
      throw new AppError('Maintenance window not found', HTTP_STATUS.NOT_FOUND);
    }
    await run('DELETE FROM maintenance_windows WHERE id = ?', [req.params.id]);
    await logAudit(req, 'admin.maintenance_deleted', existing.title);
    res.json({ message: 'Maintenance window deleted' });
  } catch (err) {
    next(err);
  }
});

/* ------------------------------------------------------------------------
 * v3.0: Status events from the monitoring service
 * ---------------------------------------------------------------------- */

// 1.5.149: data of the new tiles of Admin › Overview (?types=backups,updates,…), each tile on its own
router.get('/dashboard-tiles', async (req, res, next) => {
  try {
    const tiles = require('../services/dashboardTileService');
    const types = String(req.query.types || '').split(',').map((type) => type.trim()).filter(Boolean).slice(0, 20);
    const personal = (await getPortalMode()) === 'personal';
    res.set('Cache-Control', 'no-store');
    res.json({ tiles: await tiles.tileData(types.map((type) => ({ type, clusterId: 0 })), { scope: 'admin', userId: req.user.id, personal }), personal });
  } catch (err) { next(err); }
});
router.put('/dashboard-note', async (req, res, next) => {
  try {
    const text = await require('../services/dashboardTileService').saveNote(req.user.id, 'admin', req.body?.text);
    res.json({ text });
  } catch (err) { next(err); }
});

router.get('/status-events', async (req, res, next) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit || '25', 10) || 25, 1), 100);
    const events = await all(
      `SELECT e.*, c.name AS cluster_name
       FROM status_events e
       LEFT JOIN proxmox_clusters c ON c.id = e.cluster_id
       ORDER BY datetime(e.created_at) DESC
       LIMIT ?`,
      [limit]
    );
    res.json({ events });
  } catch (err) {
    next(err);
  }
});

/* ------------------------------------------------------------------------
 * v3.0: Send a branded test e-mail to the current admin
 * ---------------------------------------------------------------------- */

router.post('/settings/send-test-mail', async (req, res, next) => {
  try {
    const admin = await get('SELECT email, name, preferred_language, preferred_theme FROM users WHERE id = ?', [req.user.id]);
    const template = testMailTemplate({ name: admin?.name || 'Admin', language: admin?.preferred_language || 'en', theme: admin?.preferred_theme || 'light' });
    const result = await sendEmail(admin.email, template.subject, template.text, template.html);
    if (!result.success) {
      throw new AppError(result.message || 'Email service not configured', HTTP_STATUS.BAD_REQUEST);
    }
    await logAudit(req, 'admin.test_mail_sent', admin.email);
    res.json({ success: true, message: 'Test email sent', to: admin.email });
  } catch (err) {
    next(err);
  }
});


/* --------------------------------------------------------- TEMPLATES ---- */
router.get('/templates', async (req, res, next) => {
  try {
    const clusterId = Number(req.query.clusterId);
    if (!clusterId) throw new AppError('Cluster is required', HTTP_STATUS.BAD_REQUEST);
    const cluster = await get('SELECT id FROM proxmox_clusters WHERE id = ?', [clusterId]);
    if (!cluster) throw new AppError('Cluster not found', HTTP_STATUS.NOT_FOUND);
    let templates = await ensureClusterTemplates(clusterId);
    // 1.5.146: rows from older versions do not know on which nodes a
    // node-local image lies yet; one scan fills that in.
    if (templates.some(item => item.present && item.sourceType !== 'lxc-template' && !item.sourceNodes)) {
      templates = await syncClusterTemplates(clusterId).catch(() => templates);
    }
    res.json({ templates });
  } catch (err) { next(err); }
});

router.post('/templates/sync', async (req, res, next) => {
  try {
    const clusterId = Number(req.body.clusterId);
    if (!clusterId) throw new AppError('Cluster is required', HTTP_STATUS.BAD_REQUEST);
    const templates = await syncClusterTemplates(clusterId);
    await logAudit(req, 'template.sync', `cluster:${clusterId}`, `${templates.length} templates`);
    res.json({ templates });
  } catch (err) { next(err); }
});

router.put('/templates/:id', async (req, res, next) => {
  try {
    const current = await get('SELECT * FROM template_profiles WHERE id = ?', [req.params.id]);
    if (!current) throw new AppError('Template not found', HTTP_STATUS.NOT_FOUND);
    const displayName = String(req.body.displayName || '').trim();
    if (!displayName) throw new AppError('Display name is required', HTTP_STATUS.BAD_REQUEST);
    // 1.3.166: ISO templates (VMs) have an adjustable minimum disk size.
    const minDiskGb = current.source_type === 'iso' && req.body.minDiskGb !== undefined
      ? Math.min(Math.max(parseInt(req.body.minDiskGb, 10) || 20, 4), 128)
      : current.min_disk_gb;
    const osKind = current.source_type === 'iso' && ['linux', 'win11', 'win10', 'driver'].includes(req.body.osKind) ? req.body.osKind : current.os_kind;
    // The VirtIO driver ISO is attached automatically and never offered as a VM.
    const enabled = osKind === 'driver' ? 0 : (req.body.enabled ? 1 : 0);
    // 1.4.12: optional logo (data URL, '' removes it, missing keeps it).
    let logo = current.logo || '';
    if (req.body.logo !== undefined) {
      const raw = String(req.body.logo || '').trim();
      if (!raw) logo = '';
      else {
        const parsed = require('../services/appLogoService').parseDataUrl(raw);
        if (!parsed) throw new AppError('The logo must be a PNG, JPEG, WebP, GIF, SVG or ICO image of at most 512 KB', HTTP_STATUS.BAD_REQUEST);
        logo = `data:${parsed.type};base64,${parsed.buffer.toString('base64')}`;
      }
    }
    const logoVersion = logo !== (current.logo || '') ? Number(current.logo_version || 0) + 1 : Number(current.logo_version || 0);
    await run(`UPDATE template_profiles SET display_name = ?, os_family = ?, os_version = ?, description = ?, tags = ?, enabled = ?, min_disk_gb = ?, os_kind = ?, logo = ?, logo_version = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [
      displayName, String(req.body.osFamily || '').trim(), String(req.body.osVersion || '').trim(),
      String(req.body.description || '').trim(), String(req.body.tags || '').trim(), enabled, minDiskGb, osKind, logo, logoVersion, req.params.id
    ]);
    const updated = await get(`SELECT id, cluster_id AS clusterId, volid, storage, display_name AS displayName,
      os_family AS osFamily, os_version AS osVersion, description, tags, enabled, present,
      source_type AS sourceType, source_node AS sourceNode, source_vmid AS sourceVmid, min_disk_gb AS minDiskGb, os_kind AS osKind,
      source_nodes AS sourceNodes,
      CASE WHEN COALESCE(logo, '') <> '' THEN '/app-store/logos/template/' || id || '?v=' || logo_version ELSE '' END AS logoUrl
      FROM template_profiles WHERE id = ?`, [req.params.id]);
    if (updated) updated.sourceNodes = parseSourceNodes(updated.sourceNodes);
    require('../services/resourceService').invalidateFamilyLogos();
    await logAudit(req, 'template.update', `template:${req.params.id}`, displayName);
    res.json({ template: updated });
  } catch (err) { next(err); }
});

// 1.5.152: install templates from the Proxmox catalog or a URL, copy them to other nodes and
// clean up unused ones (templateManageService). Long work runs as jobs, the page polls /templates/jobs.
const templateManage = require('../services/templateManageService');
const clusterParam = (value) => {
  const clusterId = Number(value);
  if (!Number.isSafeInteger(clusterId) || clusterId < 1) throw new AppError('Cluster is required', HTTP_STATUS.BAD_REQUEST);
  return clusterId;
};

router.get('/templates/catalog', async (req, res, next) => {
  try { res.json(await templateManage.catalog(clusterParam(req.query.clusterId))); } catch (err) { next(err); }
});

router.get('/templates/jobs', async (req, res, next) => {
  try { res.json({ jobs: templateManage.listJobs(clusterParam(req.query.clusterId)) }); } catch (err) { next(err); }
});

router.get('/templates/usage', async (req, res, next) => {
  try { res.json(await templateManage.analyse(clusterParam(req.query.clusterId))); } catch (err) { next(err); }
});

router.post('/templates/install', async (req, res, next) => {
  try {
    const body = req.body || {};
    const job = await templateManage.startInstall({
      clusterId: clusterParam(body.clusterId), kind: body.kind, source: body.source, template: body.template,
      url: body.url, fileName: body.fileName, checksum: body.checksum, displayName: body.displayName,
      osFamily: body.osFamily, osVersion: body.osVersion, nodes: body.nodes, offer: !!body.offer
    });
    await logAudit(req, 'template.install', `cluster:${job.clusterId}`, `${job.volid} on ${job.targets.map((item) => item.node).join(', ')}`);
    res.status(202).json({ job });
  } catch (err) { next(err); }
});

router.get('/templates/cleanup', async (req, res, next) => {
  try { res.json(await templateManage.cleanupList(clusterParam(req.query.clusterId))); } catch (err) { next(err); }
});

router.post('/templates/cleanup', async (req, res, next) => {
  try {
    const clusterId = clusterParam(req.body?.clusterId);
    const job = await templateManage.startCleanup(clusterId, req.body?.ids);
    await logAudit(req, 'template.cleanup', `cluster:${clusterId}`, job.log.split('\n')[0] || job.title);
    res.status(202).json({ job });
  } catch (err) { next(err); }
});

router.get('/templates/:id/copy-plan', async (req, res, next) => {
  try { res.json({ plan: await templateManage.copyPlan(req.params.id) }); } catch (err) { next(err); }
});

router.post('/templates/:id/copy', async (req, res, next) => {
  try {
    const job = await templateManage.startCopy(req.params.id, { nodes: req.body?.nodes });
    await logAudit(req, 'template.copy', `template:${req.params.id}`, `${job.volid} to ${job.targets.map((item) => item.node).join(', ')}`);
    res.status(202).json({ job });
  } catch (err) { next(err); }
});

router.get('/provisioning-jobs', async (req, res, next) => {
  try {
    const rows = await all(`SELECT j.id, j.status, j.phase, j.progress, j.hostname, j.vmid, j.ip, j.node, j.error_message AS error, j.created_at AS createdAt, j.finished_at AS finishedAt, u.name AS userName, u.email AS userEmail, c.name AS clusterName, tp.display_name AS templateName FROM provisioning_jobs j JOIN users u ON u.id = j.user_id JOIN proxmox_clusters c ON c.id = j.cluster_id LEFT JOIN template_profiles tp ON tp.id = j.template_profile_id ORDER BY j.id DESC LIMIT 100`);
    for (const job of rows) {
      job.events = await all(`SELECT id, level, phase, message_en AS messageEn, message_de AS messageDe, technical_message AS technicalMessage, created_at AS createdAt FROM provisioning_job_events WHERE job_id = ? ORDER BY id ASC`, [job.id]);
    }
    res.json({ jobs: rows });
  } catch (err) { next(err); }
});


// 1.5.50: the built-in system and portal updater is gone; the self-hosting edition is updated
// with a new Docker image (docker compose pull / up -d --build).

router.get('/cluster-health-display', async (req, res, next) => {
  try {
    res.json({ config: await getClusterHealthDisplayConfig() });
  } catch (err) {
    next(err);
  }
});

router.put('/cluster-health-display', async (req, res, next) => {
  try {
    const config = await saveClusterHealthDisplayConfig(req.body || {});
    await logAudit(req, 'cluster-health-display.update', 'cluster-health-display', JSON.stringify({
      enabled: config.enabled,
      title: config.title,
      public: config.public,
      resolution: `${config.width}x${config.height}`,
      grid: `${config.columns}x${config.rows}`,
      refreshSeconds: config.refreshSeconds,
      widgets: config.widgets.length
    }));
    res.json({ config, message: 'Custom dashboard saved' });
  } catch (err) {
    next(new AppError(err.message || 'Custom dashboard could not be saved', HTTP_STATUS.BAD_REQUEST));
  }
});

// 1.5.51: a new share link; the old link stops working at once.
router.post('/cluster-health-display/share-token', async (req, res, next) => {
  try {
    const current = await getClusterHealthDisplayConfig();
    const config = await saveClusterHealthDisplayConfig(current, { regenerateToken: true });
    await logAudit(req, 'cluster-health-display.share-link', 'cluster-health-display', JSON.stringify({ public: config.public }));
    res.json({ config, message: 'New share link created' });
  } catch (err) {
    next(new AppError(err.message || 'Share link could not be created', HTTP_STATUS.BAD_REQUEST));
  }
});


/* -------------------------------------------------------- HERMES AGENT ---- */
router.get('/hermes/settings', async (req, res, next) => {
  try {
    const config = await getHermesConfig();
    const portalOrigin = getPublicFrontendUrl(req);
    res.json({
      settings: {
        enabled: config.enabled,
        provider: config.provider, // 1.5.54
        personal: config.personal,
        name: config.name,
        apiUrl: config.apiUrl,
        apiKey: '',
        apiKeyConfigured: config.apiKeyConfigured,
        model: config.model,
        command: config.command,
        permissions: config.permissions,
        appTestUserId: config.appTestUserId,
        portalToken: config.portalToken,
        portalApiUrl: `${portalOrigin.replace(/\/+$/, '')}/api/hermes`,
        connectionCommand: buildConnectionCommand(config, portalOrigin)
      }
    });
  } catch (err) { next(err); }
});

router.put('/hermes/settings', async (req, res, next) => {
  try {
    const saved = await saveHermesConfig(req.body || {});
    const portalOrigin = getPublicFrontendUrl(req);
    await logAudit(req, 'hermes.settings.update', 'hermes-agent', `Enabled: ${saved.enabled ? 'yes' : 'no'}`);
    res.json({
      message: 'Orion settings saved',
      settings: {
        enabled: saved.enabled, provider: saved.provider, personal: saved.personal, name: saved.name, apiUrl: saved.apiUrl, apiKey: '', apiKeyConfigured: saved.apiKeyConfigured,
        model: saved.model, command: saved.command, permissions: saved.permissions, appTestUserId: saved.appTestUserId, portalToken: saved.portalToken,
        portalApiUrl: `${portalOrigin.replace(/\/+$/, '')}/api/hermes`,
        connectionCommand: buildConnectionCommand(saved, portalOrigin)
      }
    });
  } catch (err) {
    if (err.message?.startsWith('Orion API URL') || err.message?.startsWith('Test user')) return next(new AppError(err.message, HTTP_STATUS.BAD_REQUEST));
    next(err);
  }
});

router.post('/hermes/settings/regenerate-token', async (req, res, next) => {
  try {
    await regeneratePortalToken();
    const config = await getHermesConfig();
    const portalOrigin = getPublicFrontendUrl(req);
    await logAudit(req, 'hermes.token.rotate', 'hermes-agent');
    res.json({ portalToken: config.portalToken, connectionCommand: buildConnectionCommand(config, portalOrigin) });
  } catch (err) { next(err); }
});

router.post('/hermes/settings/test', async (req, res, next) => {
  try {
    const current = await getHermesConfig();
    const candidate = {
      apiUrl: req.body?.apiUrl || current.apiUrl,
      apiKey: String(req.body?.apiKey || '').trim() || current.apiKey
    };
    const result = await testHermesConnection(candidate);
    res.json({ message: 'Orion connection successful', ...result });
  } catch (err) {
    res.json({ ok: false, stage: 'models', message: err.message || 'Orion connection failed' });
  }
});

// 1.3.146: chat routes shared with the user chat (services/hermesChatRoutes.js).
registerHermesChatRoutes(router, { auditPrefix: 'hermes.chat' });

module.exports = router;
