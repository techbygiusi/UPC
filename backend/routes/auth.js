const express = require('express');
const { trimTrailingSlashes } = require('../utils/safeText');
const bcryptjs = require('bcryptjs');
const jwt = require('jsonwebtoken');
const router = express.Router();

const { get, run, all } = require('../config/database');
const {
  authMiddleware, generateResetToken, verifyResetToken, verifyInviteToken, generateMfaToken, verifyMfaToken, passwordFingerprint,
  createSession, setSessionCookie, clearSessionCookie, revokeUserSessions, revokeSessionByHash, setSessionFlags, hashSid, clientIp
} = require('../middleware/auth');
const mfa = require('../services/mfaService');
const loginGuard = require('../services/loginGuardService');
const { AppError } = require('../middleware/errorHandler');
const { HTTP_STATUS, ERROR_MESSAGES, ROLES } = require('../config/constants');
const { sendEmail, testSmtpConnection, initializeEmailService, encryptString } = require('../services/emailService');
const { testConnection } = require('../services/proxmoxService');
const { passwordResetTemplate, loginAlertTemplate } = require('../services/emailTemplates');
const { logAudit } = require('../services/auditService');
const { getPublicFrontendUrl, getTrustedPortalUrl, rememberPortalUrl } = require('../utils/publicUrl');
const { assertNewPassword } = require('../middleware/validate');
const { buildAvatarUrl } = require('../services/avatarService');
const adminMode = require('../services/adminModeService');
const { getPortalMode, setPortalMode, MODES: PORTAL_MODES } = require('../services/portalModeService');
// 1.5.17: the admin mode account has no own password, second factor or Pocket ID link.
function denyAdminMode(req, res, next) {
  if (req.user?.adminModeOf) return next(new AppError('Not available in the admin mode. Change this in your own account.', HTTP_STATUS.FORBIDDEN));
  next();
}


const SETUP_KEYS = ['smtp_host', 'smtp_port', 'smtp_user', 'smtp_password'];

async function getSetupState() {
  const adminUser = await get(
    'SELECT id, email, name, role, preferred_language FROM users WHERE role = ? AND admin_of_user_id IS NULL ORDER BY id ASC LIMIT 1',
    [ROLES.ADMIN]
  );
  const proxmoxCluster = await get('SELECT id FROM proxmox_clusters ORDER BY id ASC LIMIT 1');
  const smtpRows = await all(
    `SELECT key, value FROM settings WHERE key IN (${SETUP_KEYS.map(() => '?').join(',')})`,
    SETUP_KEYS
  );

  const smtpSettings = smtpRows.reduce((acc, row) => {
    acc[row.key] = row.value;
    return acc;
  }, {});

  const adminConfigured = Boolean(adminUser);
  const proxmoxConfigured = Boolean(proxmoxCluster);
  const smtpConfigured = SETUP_KEYS.every(
    key => typeof smtpSettings[key] === 'string' && smtpSettings[key].trim() !== ''
  );

  // 1.4.197: the first-time setup is finished for good once it ran through. Before, deleting
  // the last cluster (or the SMTP settings) made the portal "need setup" again: nobody could
  // sign in and the open setup route handed an administrator session to whoever called it.
  // What is missing later is added in the admin area, never through the public setup.
  let completedBefore = (await get('SELECT value FROM settings WHERE key = ?', ['setup_complete']))?.value === 'true';
  if (!completedBefore && adminConfigured && proxmoxConfigured && smtpConfigured) {
    await run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['setup_complete', 'true']);
    completedBefore = true;
  }

  const missing = [];
  if (!completedBefore || !adminConfigured) {
    if (!adminConfigured) missing.push('admin');
    if (!proxmoxConfigured) missing.push('proxmox');
    if (!smtpConfigured) missing.push('smtp');
  }

  return {
    setupRequired: missing.length > 0,
    setupComplete: missing.length === 0,
    adminConfigured,
    proxmoxConfigured,
    smtpConfigured,
    missing,
    // internal only: never sent to the browser (see publicSetupState)
    adminUser: adminUser ? {
      id: adminUser.id,
      email: adminUser.email,
      name: adminUser.name,
      role: adminUser.role,
      preferredLanguage: adminUser.preferred_language || 'en',
      preferredTheme: adminUser.preferred_theme || 'light'
    } : null
  };
}

// 1.4.197: the public answer carries no account data (it used to include name and e-mail of the first administrator).
function publicSetupState(state) {
  const { adminUser, ...rest } = state;
  return rest;
}

async function assertSetupOpen() {
  const state = await getSetupState();
  if (state.setupComplete) {
    throw new AppError(ERROR_MESSAGES.SETUP_ALREADY_COMPLETED, HTTP_STATUS.CONFLICT);
  }
  return state;
}

/**
 * 1.4.197: an interrupted setup (administrator exists, cluster or mail still missing) can only be
 * continued by that administrator: e-mail and password are checked like a login (with lockout).
 */
async function assertSetupOperator(req, state) {
  if (!state.adminConfigured) return null;
  const email = String(req.body?.adminEmail || '').trim().toLowerCase();
  const password = req.body?.adminPassword;
  if (!email || typeof password !== 'string' || !password) {
    throw new AppError('Enter the e-mail address and password of the existing administrator to continue the setup', HTTP_STATUS.UNAUTHORIZED);
  }
  const ip = clientIp(req);
  const wait = await loginGuard.lockedFor(email, ip);
  if (wait) throw new AppError(lockMessage(wait), HTTP_STATUS.TOO_MANY_REQUESTS || 429);
  const admin = await get('SELECT * FROM users WHERE email = ? AND role = ?', [email, ROLES.ADMIN]);
  const match = await bcryptjs.compare(password, admin?.password_hash || DUMMY_HASH);
  if (!admin || !match) {
    await loginGuard.registerFailure(email, ip);
    await logAudit(req, 'auth.setup_denied', email);
    throw new AppError(ERROR_MESSAGES.INVALID_CREDENTIALS, HTTP_STATUS.UNAUTHORIZED);
  }
  await loginGuard.clearSuccess(email, ip);
  return admin;
}

function normalizeUrl(url) {
  if (!url || typeof url !== 'string') return '';
  return trimTrailingSlashes(url.trim());
}

function validateSmtp({ smtpHost, smtpPort, smtpUser, smtpPassword }) {
  if ([smtpHost, smtpUser, smtpPassword].some((value) => typeof value !== 'string') || !['string', 'number'].includes(typeof smtpPort)) {
    throw new AppError('SMTP host, port, user, and password are required', HTTP_STATUS.BAD_REQUEST);
  }
  if (!smtpHost || !smtpPort || !smtpUser || !smtpPassword) {
    throw new AppError('SMTP host, port, user, and password are required', HTTP_STATUS.BAD_REQUEST);
  }

  const parsedPort = Number(smtpPort);
  if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
    throw new AppError('SMTP port is invalid', HTTP_STATUS.BAD_REQUEST);
  }
}

function validateProxmox({ proxmoxName, proxmoxUrl, proxmoxApiToken }) {
  if ([proxmoxName, proxmoxUrl, proxmoxApiToken].some((value) => typeof value !== 'string')) {
    throw new AppError('Proxmox name, URL, and API token are required', HTTP_STATUS.BAD_REQUEST);
  }
  if (!proxmoxName || !proxmoxUrl || !proxmoxApiToken) {
    throw new AppError('Proxmox name, URL, and API token are required', HTTP_STATUS.BAD_REQUEST);
  }
  if (!/^https?:\/\//i.test(proxmoxUrl)) {
    throw new AppError('Proxmox URL must start with http:// or https://', HTTP_STATUS.BAD_REQUEST);
  }
}

router.get('/setup-required', async (req, res, next) => {
  try {
    const state = await getSetupState();
    res.json(publicSetupState(state));
  } catch (err) {
    next(err);
  }
});

router.post('/setup/test-smtp', async (req, res, next) => {
  try {
    await assertSetupOperator(req, await assertSetupOpen());
    const { smtpHost, smtpPort, smtpUser, smtpPassword } = req.body;
    validateSmtp({ smtpHost, smtpPort, smtpUser, smtpPassword });

    const result = await testSmtpConnection(
      smtpHost.trim(),
      String(smtpPort).trim(),
      smtpUser.trim(),
      smtpPassword
    );
    res.status(result.success ? HTTP_STATUS.OK : HTTP_STATUS.BAD_REQUEST).json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/setup/test-proxmox', async (req, res, next) => {
  try {
    await assertSetupOperator(req, await assertSetupOpen());
    const proxmoxName = req.body.proxmoxName || 'Proxmox';
    const proxmoxUrl = normalizeUrl(req.body.proxmoxUrl);
    const proxmoxApiToken = req.body.proxmoxApiToken;
    validateProxmox({ proxmoxName, proxmoxUrl, proxmoxApiToken });

    const result = await testConnection(proxmoxUrl, proxmoxApiToken.trim());
    res.status(result.success ? HTTP_STATUS.OK : HTTP_STATUS.BAD_REQUEST).json(result);
  } catch (err) {
    next(err);
  }
});

router.post('/setup', async (req, res, next) => {
  try {
    const state = await assertSetupOpen();
    const {
      adminName,
      adminEmail,
      adminPassword,
      proxmoxName,
      proxmoxUrl,
      proxmoxApiToken,
      smtpHost,
      smtpPort,
      smtpUser,
      smtpPassword,
      preferredLanguage,
      portalMode
    } = req.body;

    // 1.4.197: everything is checked and tested first, then written. Before, the administrator
    // was created before the Proxmox/SMTP tests, so a failed test left a half-finished setup.
    let adminUser = state.adminUser;
    const language = ['de', 'en'].includes(String(preferredLanguage || '').toLowerCase()) ? String(preferredLanguage).toLowerCase() : 'en';
    let newAdmin = null;

    if (!state.adminConfigured) {
      if (typeof adminName !== 'string' || typeof adminEmail !== 'string' || !adminName.trim() || !adminEmail.trim() || !adminPassword) {
        throw new AppError('Admin name, email, and password are required', HTTP_STATUS.BAD_REQUEST);
      }
      assertNewPassword(adminPassword, 'Admin password');
      const existingUser = await get('SELECT id FROM users WHERE email = ?', [adminEmail.trim().toLowerCase()]);
      if (existingUser) {
        throw new AppError(ERROR_MESSAGES.USER_EXISTS, HTTP_STATUS.CONFLICT);
      }
      newAdmin = { email: adminEmail.trim().toLowerCase(), name: adminName.trim() };
    } else {
      const operator = await assertSetupOperator(req, state);
      adminUser = {
        id: operator.id, email: operator.email, name: operator.name, role: operator.role,
        preferredLanguage: operator.preferred_language || 'en', preferredTheme: operator.preferred_theme || 'light'
      };
    }

    let normalizedProxmoxUrl = '';
    if (!state.proxmoxConfigured) {
      normalizedProxmoxUrl = normalizeUrl(proxmoxUrl);
      validateProxmox({ proxmoxName, proxmoxUrl: normalizedProxmoxUrl, proxmoxApiToken });
      const proxmoxTest = await testConnection(normalizedProxmoxUrl, proxmoxApiToken.trim());
      if (!proxmoxTest.success) {
        throw new AppError(`Proxmox test failed: ${proxmoxTest.message}`, HTTP_STATUS.BAD_REQUEST);
      }
    }

    if (!state.smtpConfigured) {
      validateSmtp({ smtpHost, smtpPort, smtpUser, smtpPassword });
      const smtpTest = await testSmtpConnection(
        smtpHost.trim(),
        String(smtpPort).trim(),
        smtpUser.trim(),
        smtpPassword
      );
      if (!smtpTest.success) {
        throw new AppError(`SMTP test failed: ${smtpTest.message}`, HTTP_STATUS.BAD_REQUEST);
      }
    }

    if (newAdmin) {
      const passwordHash = await bcryptjs.hash(adminPassword, 12);
      const result = await run(
        'INSERT INTO users (email, name, password_hash, role, preferred_language, preferred_theme) VALUES (?, ?, ?, ?, ?, ?)',
        [newAdmin.email, newAdmin.name, passwordHash, ROLES.ADMIN, language, 'light']
      );
      adminUser = { id: result.lastID, email: newAdmin.email, name: newAdmin.name, role: ROLES.ADMIN, preferredLanguage: language, preferredTheme: 'light' };
    }

    if (!state.proxmoxConfigured) {
      await run(
        'INSERT INTO proxmox_clusters (name, url, api_token) VALUES (?, ?, ?)',
        [proxmoxName.trim(), normalizedProxmoxUrl, encryptString(proxmoxApiToken.trim())]
      );
    }

    if (!state.smtpConfigured) {
      await run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['smtp_host', smtpHost.trim()]);
      await run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['smtp_port', String(smtpPort).trim()]);
      await run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['smtp_user', smtpUser.trim()]);
      await run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['smtp_password', encryptString(smtpPassword)]);
      await initializeEmailService();
    }

    const finalState = await getSetupState();
    if (finalState.setupRequired) {
      throw new AppError(`Setup incomplete. Missing: ${finalState.missing.join(', ')}`, HTTP_STATUS.BAD_REQUEST);
    }

    // 1.5.49: usage chosen in the first setup step (share with friends or personal use).
    if (PORTAL_MODES.includes(portalMode)) await setPortalMode(portalMode);
    await run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', ['setup_complete', 'true']);

    // 1.4.0: server-side session in an HttpOnly cookie.
    const session = await createSession(adminUser, req);
    setSessionCookie(req, res, session.token);
    await logAudit({ user: { id: adminUser.id, email: adminUser.email }, headers: req.headers, socket: req.socket, ip: req.ip }, 'auth.setup_completed', adminUser.email);
    rememberPortalUrl(req);

    res.status(HTTP_STATUS.CREATED).json({
      message: 'Setup completed successfully',
      setupComplete: true,
      user: { ...adminUser, portalMode: await getPortalMode(), portalTheme: await require('../services/themeService').getPortalTheme(), personalFirewall: String(process.env.PERSONAL_FIREWALL || '0').trim() === '1', themesLegacyCss: String(process.env.UPC_THEMES_LEGACY_CSS || '').trim().toLowerCase() === 'true' }
    });
  } catch (err) {
    next(err);
  }
});

// 1.4.0: login protection – persistent lockouts (loginGuardService), equal
// response time for unknown accounts, second factor and new-device alerts.
const DUMMY_HASH = bcryptjs.hashSync(`dummy-${Date.now()}`, 12);

function lockMessage(waitMs) {
  const minutes = Math.max(1, Math.ceil(waitMs / 60000));
  return `Too many failed attempts. Please try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`;
}

// 1.4.2: menu layout per account.
function normalizeNavStyle(value) {
  if (value === 'rail') return 'collapsible'; // 1.4.4: icon rail replaced
  return ['list', 'collapsible'].includes(value) ? value : 'list'; // 1.5.48: 'tabs' removed, shown as list
}

function onboardingAvailable() {
  try { return require('../services/onboardingService').available(); } catch (_) { return false; }
}

function searchActionsAvailable() {
  return String(process.env.SEARCH_ACTIONS ?? '1').trim() !== '0';
}

// 1.5.69: optional features of the account; the server switch (IPAM=0, RACKS=0) wins
function userFeatures(user = {}) {
  const ipamAvailable = String(process.env.IPAM ?? '1').trim() !== '0';
  const racksAvailable = String(process.env.RACKS ?? '1').trim() !== '0';
  return {
    ipamAvailable,
    racksAvailable,
    ipam: ipamAvailable && Number(user.ipam_enabled || 0) === 1,
    racks: racksAvailable && Number(user.racks_enabled || 0) === 1,
    // 1.5.102: BACKUP_CENTER=0 brings back the old backups page
    backupCenter: String(process.env.BACKUP_CENTER ?? '1').trim() !== '0',
    nodeBackups: String(process.env.BACKUP_CENTER ?? '1').trim() !== '0' && String(process.env.NODE_BACKUPS ?? '1').trim() !== '0', // 1.5.158
    // 1.5.158: start page (Dashboard); HOME_BOARD=0 brings back the grid dashboard
    homeBoard: String(process.env.HOME_BOARD ?? '1').trim() !== '0',
    // 1.5.149: actions in the search; SEARCH_ACTIONS=0 switches them off for everybody
    searchActionsAvailable: searchActionsAvailable(),
    searchActions: searchActionsAvailable() && Number(user.search_actions ?? 1) !== 0,
    // 1.5.156: setup tour after sign-in (UPC); ONBOARDING=0 switches it off, onboarding_hidden = "Don't show again"
    onboardingAvailable: onboardingAvailable(),
    onboarding: onboardingAvailable() && Number(user.onboarding_hidden ?? 0) !== 1,
    // 1.5.157: keyboard shortcuts of the account (services/shortcuts.js)
    shortcuts: require('../services/shortcuts').resolve(user.shortcuts),
    // 1.5.151: updates of the own servers in the user view ("Share with friends"); PATCH_USER=0 hides them
    userPatches: String(process.env.PATCH_MANAGEMENT ?? '1').trim() !== '0' && String(process.env.PATCH_USER ?? '1').trim() !== '0'
  };
}

function publicUser(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    preferredLanguage: user.preferred_language || 'en',
    preferredTheme: user.preferred_theme || 'light',
    navStyle: normalizeNavStyle(user.nav_style),
    motionStyle: user.motion_style === 'soft' ? 'soft' : 'glitch',
    ownTheme: require('../services/themeService').themeOfUser(user), // 1.5.127
    ownThemeChosen: require('../services/themeService').themeChosen(user), // 1.5.152
    ownThemeAllowed: require('../services/themeService').mayChooseOwn(user), // 1.5.152
    features: userFeatures(user),
    edition: require('../editions').publicEdition(), // 1.5.140
    avatarUrl: buildAvatarUrl(user),
    avatarUpdatedAt: user.avatar_updated_at || null
  };
}

// 1.5.140: device names live in utils/deviceInfo.js (Android tablets and "Desktop site" no longer show as Linux)
const { describeDevice, sessionUserAgent } = require('../utils/deviceInfo');

async function sendLoginAlertIfNew(user, req) {
  try {
    const policy = await mfa.getPolicy();
    if (!policy.loginAlerts) return;
    const ua = sessionUserAgent(req); // 1.5.140: same string as stored for the session
    const known = await get('SELECT COUNT(*) AS count FROM user_sessions WHERE user_id = ? AND user_agent = ?', [user.id, ua]);
    // The session of this login already exists – more than one means the device is known.
    if (Number(known?.count || 0) > 1) return;
    const anyBefore = await get('SELECT COUNT(*) AS count FROM user_sessions WHERE user_id = ?', [user.id]);
    if (Number(anyBefore?.count || 0) <= 1) return; // very first login after the update: no alert
    const template = loginAlertTemplate({
      name: user.name, when: new Date().toISOString(), ip: clientIp(req), device: describeDevice(ua),
      portalUrl: getTrustedPortalUrl(req), language: user.preferred_language || 'en', theme: user.preferred_theme || 'light'
    });
    await sendEmail(user.email, template.subject, template.text, template.html);
  } catch (error) {
    console.warn('Login alert could not be sent:', error.message);
  }
}

async function completeLogin(req, res, user, { mfaUsed = false } = {}) {
  // 1.5.17: admin mode accounts can never sign in on their own.
  if (user?.admin_of_user_id) throw new AppError(ERROR_MESSAGES.INVALID_CREDENTIALS, HTTP_STATUS.UNAUTHORIZED);
  const policy = await mfa.getPolicy();
  const needsSetup = !mfaUsed && Number(user.mfa_enabled) !== 1 && mfa.mfaRequiredFor(user, policy);
  const session = await createSession(user, req, { restricted: needsSetup, mfa: mfaUsed });
  setSessionCookie(req, res, session.token);
  await logAudit({ user: { id: user.id, email: user.email }, headers: req.headers, socket: req.socket, ip: req.ip }, mfaUsed ? 'auth.login_mfa' : 'auth.login', user.email);
  // 1.4.197: the address an administrator signs in at is the portal address for mails.
  if (user.role === ROLES.ADMIN) await rememberPortalUrl(req);
  sendLoginAlertIfNew(user, req);
  // 1.5.17: account menu shows "open administration" right after the sign-in
  const adminModeAvailable = needsSetup ? false : (await adminMode.availability({ id: user.id, mfaSession: mfaUsed }).catch(() => ({ available: false }))).available;
  return res.json({ user: { ...publicUser(user), assistantName: await require('../services/hermesService').getAssistantName(), portalMode: await getPortalMode(), portalTheme: await require('../services/themeService').getPortalTheme(), personalFirewall: String(process.env.PERSONAL_FIREWALL || '0').trim() === '1', themesLegacyCss: String(process.env.UPC_THEMES_LEGACY_CSS || '').trim().toLowerCase() === 'true', mfaSetupRequired: needsSetup, adminMode: false, adminModeAvailable } });
}

router.post('/login', async (req, res, next) => {
  try {
    const { email, password, preferredLanguage } = req.body;

    if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) {
      throw new AppError('Email and password required', HTTP_STATUS.BAD_REQUEST);
    }

    const setupState = await getSetupState();
    if (setupState.setupRequired) {
      throw new AppError(ERROR_MESSAGES.SETUP_REQUIRED, HTTP_STATUS.FORBIDDEN);
    }

    const normalizedEmail = String(email).trim().toLowerCase();
    const ip = clientIp(req);
    const wait = await loginGuard.lockedFor(normalizedEmail, ip);
    if (wait) throw new AppError(lockMessage(wait), HTTP_STATUS.TOO_MANY_REQUESTS || 429);

    const user = await get('SELECT * FROM users WHERE email = ?', [normalizedEmail]);
    // Same bcrypt work for unknown accounts, so the response time reveals nothing.
    const passwordMatch = await bcryptjs.compare(String(password), user?.password_hash || DUMMY_HASH);

    if (!user || !passwordMatch || user.admin_of_user_id) {
      await loginGuard.registerFailure(normalizedEmail, ip);
      await logAudit(req, 'auth.login_failed', normalizedEmail, user ? 'wrong password' : 'unknown user');
      throw new AppError(ERROR_MESSAGES.INVALID_CREDENTIALS, HTTP_STATUS.UNAUTHORIZED);
    }

    await loginGuard.clearSuccess(normalizedEmail, ip);
    // 1.4.173: the account's language wins; the login page language only fills it when none is stored yet.
    if (!user.preferred_language && ['en', 'de'].includes(String(preferredLanguage || '').toLowerCase())) {
      user.preferred_language = String(preferredLanguage).toLowerCase();
      await run('UPDATE users SET preferred_language = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [user.preferred_language, user.id]);
    }

    if (Number(user.mfa_enabled) === 1) {
      return res.json({ mfaRequired: true, mfaToken: generateMfaToken(user) });
    }
    return completeLogin(req, res, user);
  } catch (err) {
    next(err);
  }
});

// Second step of the login: TOTP code or recovery code.
router.post('/mfa/login', async (req, res, next) => {
  try {
    let decoded;
    try { decoded = verifyMfaToken(String(req.body?.mfaToken || '')); }
    catch (_) { throw new AppError('The sign-in step has expired. Please sign in again.', HTTP_STATUS.UNAUTHORIZED); }
    const user = await get('SELECT * FROM users WHERE id = ?', [decoded.id]);
    if (!user || Number(user.mfa_enabled) !== 1) throw new AppError(ERROR_MESSAGES.INVALID_CREDENTIALS, HTTP_STATUS.UNAUTHORIZED);
    const ip = clientIp(req);
    const guardKey = `mfa:${user.email}`;
    const wait = await loginGuard.lockedFor(guardKey, ip);
    if (wait) throw new AppError(lockMessage(wait), HTTP_STATUS.TOO_MANY_REQUESTS || 429);
    const result = await mfa.verifyUserSecondFactor(user.id, req.body?.code);
    if (!result.ok) {
      await loginGuard.registerFailure(guardKey, ip);
      await logAudit(req, 'auth.mfa_failed', user.email);
      throw new AppError('The code is not valid', HTTP_STATUS.UNAUTHORIZED);
    }
    await loginGuard.clearSuccess(guardKey, ip);
    if (result.method === 'recovery') await logAudit(req, 'auth.mfa_recovery_code_used', user.email, `${result.remaining} left`);
    return completeLogin(req, res, user, { mfaUsed: true });
  } catch (err) {
    next(err);
  }
});

router.get('/verify', authMiddleware, async (req, res, next) => {
  try {
    const setupState = await getSetupState();
    if (req.user.role === ROLES.ADMIN) rememberPortalUrl(req);
    const storedUser = await get('SELECT id, email, name, role, preferred_language, preferred_theme, custom_theme, custom_themes, theme_own, nav_style, motion_style, ipam_enabled, racks_enabled, search_actions, onboarding_hidden, shortcuts, avatar_mime, avatar_data, avatar_updated_at FROM users WHERE id = ?', [req.user.id]);
    res.json({
      valid: true,
      user: storedUser ? {
        id: storedUser.id,
        email: storedUser.email,
        name: storedUser.name,
        role: storedUser.role,
        preferredLanguage: storedUser.preferred_language || null,
        preferredTheme: storedUser.preferred_theme || 'light',
        navStyle: normalizeNavStyle(storedUser.nav_style),
        motionStyle: storedUser.motion_style === 'soft' ? 'soft' : 'glitch',
        ownTheme: require('../services/themeService').themeOfUser(storedUser), // 1.5.127
        ownThemeChosen: require('../services/themeService').themeChosen(storedUser), // 1.5.152
        ownThemeAllowed: require('../services/themeService').mayChooseOwn(storedUser), // 1.5.152
        // 1.5.157: the admin tab uses the shortcuts of the account it belongs to
        features: { ...userFeatures(storedUser), ...(req.user.adminModeOf ? { shortcuts: require('../services/shortcuts').resolve((await get('SELECT shortcuts FROM users WHERE id = ?', [req.user.adminModeOf]).catch(() => null))?.shortcuts) } : {}) },
        edition: require('../editions').publicEdition(), // 1.5.140
        assistantName: await require('../services/hermesService').getAssistantName(), // 1.5.156: own name of Orion for the pages
        portalMode: await getPortalMode(), portalTheme: await require('../services/themeService').getPortalTheme(), personalFirewall: String(process.env.PERSONAL_FIREWALL || '0').trim() === '1', themesLegacyCss: String(process.env.UPC_THEMES_LEGACY_CSS || '').trim().toLowerCase() === 'true',
        avatarUrl: buildAvatarUrl(storedUser),
        avatarUpdatedAt: storedUser.avatar_updated_at || null,
        mfaSetupRequired: !!req.user.restricted,
        // 1.5.17: admin mode (own tab) – active in this tab or available from the account menu
        adminMode: !!req.user.adminModeOf,
        adminModeOwnerEmail: req.user.adminModeOf ? ((await get('SELECT email FROM users WHERE id = ?', [req.user.adminModeOf]).catch(() => null))?.email || '') : undefined,
        adminModeAvailable: (await adminMode.availability(req.user).catch(() => ({ available: false }))).available
      } : req.user,
      setupRequired: setupState.setupRequired
    });
  } catch (err) {
    next(err);
  }
});

router.post('/change-password', authMiddleware, denyAdminMode, async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;

    if (typeof currentPassword !== 'string' || !currentPassword || !newPassword) {
      throw new AppError('Current and new password required', HTTP_STATUS.BAD_REQUEST);
    }
    assertNewPassword(newPassword);

    const user = await get('SELECT * FROM users WHERE id = ?', [req.user.id]);

    if (!user) {
      throw new AppError(ERROR_MESSAGES.USER_NOT_FOUND, HTTP_STATUS.NOT_FOUND);
    }

    await verifyCurrentPassword(req, user, currentPassword);

    const newPasswordHash = await bcryptjs.hash(newPassword, 12);

    await run(
      'UPDATE users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [newPasswordHash, req.user.id]
    );

    // 1.4.0: all other devices are signed out.
    await revokeUserSessions(req.user.id, { exceptSid: req.user.sid });
    await logAudit(req, 'auth.password_changed', req.user.email);

    res.json({ message: 'Password changed successfully' });
  } catch (err) {
    next(err);
  }
});

// 1.4.197: the answer is the same and equally fast whether the address exists or not (the mail
// is sent after the response), and the link uses the known portal address, never request headers.
const RESET_MESSAGE = 'If email exists, password reset link has been sent';
router.post('/forgot-password', async (req, res, next) => {
  try {
    const { email, preferredLanguage } = req.body || {};

    if (typeof email !== 'string' || !email.trim()) {
      throw new AppError('Email is required', HTTP_STATUS.BAD_REQUEST);
    }

    const normalizedEmail = email.trim().toLowerCase().slice(0, 254);
    const pageLanguage = ['en', 'de'].includes(String(preferredLanguage || '').toLowerCase()) ? String(preferredLanguage).toLowerCase() : '';
    const portalUrl = getTrustedPortalUrl(req);

    res.json({ message: RESET_MESSAGE });

    (async () => {
      const user = await get('SELECT * FROM users WHERE email = ?', [normalizedEmail]);
      if (!user) return;
      // 1.4.173: mail in the account's language; the page language is only a fallback (not saved)
      const language = user.preferred_language || pageLanguage || 'en';
      const resetToken = generateResetToken(user.id, user.email, user.password_hash);
      const resetLink = `${portalUrl}/reset-password?token=${encodeURIComponent(resetToken)}`;
      const template = passwordResetTemplate({ name: user.name, resetLink, language, theme: user.preferred_theme || 'light' });
      await sendEmail(user.email, template.subject, template.text, template.html);
      await logAudit(req, 'auth.password_reset_requested', user.email);
    })().catch((error) => console.warn('Password reset mail could not be sent:', error.message));
  } catch (err) {
    next(err);
  }
});

router.post('/reset-password', async (req, res, next) => {
  try {
    const { token, newPassword } = req.body;

    if (typeof token !== 'string' || !token || !newPassword) {
      throw new AppError('Token and new password required', HTTP_STATUS.BAD_REQUEST);
    }
    assertNewPassword(newPassword);

    let decoded;
    try {
      decoded = verifyResetToken(token);
    } catch (err) {
      throw new AppError(ERROR_MESSAGES.INVALID_TOKEN, HTTP_STATUS.UNAUTHORIZED);
    }
    const user = await get('SELECT * FROM users WHERE id = ?', [decoded.id]);

    // 1.4.0: a reset link works only once (bound to the current password).
    if (!user || !decoded.ph || decoded.ph !== passwordFingerprint(user.password_hash)) {
      throw new AppError(ERROR_MESSAGES.INVALID_TOKEN, HTTP_STATUS.UNAUTHORIZED);
    }

    const newPasswordHash = await bcryptjs.hash(newPassword, 12);

    await run(
      'UPDATE users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [newPasswordHash, user.id]
    );
    await revokeUserSessions(user.id);

    await logAudit(req, 'auth.password_reset_completed', user.email);
    res.json({ message: 'Password reset successfully' });
  } catch (err) {
    next(err);
  }
});

// 1.4.161: invitation link of a new user. GET shows who is invited, POST sets the password and
// signs the user in, so two-factor authentication can be set up right away (optional unless required).
async function inviteUser(token) {
  let decoded;
  try { decoded = verifyInviteToken(String(token || '')); }
  catch (_) { throw new AppError('This invitation link is invalid or has expired. Ask your administrator for a new one.', HTTP_STATUS.UNAUTHORIZED); }
  const user = await get('SELECT * FROM users WHERE id = ?', [decoded.id]);
  if (!user || !decoded.ph || decoded.ph !== passwordFingerprint(user.password_hash)) {
    throw new AppError('This invitation link was already used or replaced. Ask your administrator for a new one.', HTTP_STATUS.UNAUTHORIZED);
  }
  return user;
}

router.get('/invite', async (req, res, next) => {
  try {
    const user = await inviteUser(req.query.token);
    const policy = await mfa.getPolicy();
    res.json({ email: user.email, name: user.name, language: user.preferred_language || 'en', mfaRequired: mfa.mfaRequiredFor(user, policy) });
  } catch (err) { next(err); }
});

router.post('/accept-invite', async (req, res, next) => {
  try {
    const { token, newPassword } = req.body || {};
    const user = await inviteUser(token);
    assertNewPassword(newPassword);
    const passwordHash = await bcryptjs.hash(newPassword, 12);
    await run('UPDATE users SET password_hash = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [passwordHash, user.id]);
    await revokeUserSessions(user.id);
    await logAudit({ user: { id: user.id, email: user.email }, headers: req.headers, socket: req.socket, ip: req.ip }, 'auth.invite_accepted', user.email);
    return completeLogin(req, res, { ...user, password_hash: passwordHash });
  } catch (err) { next(err); }
});

router.post('/logout', async (req, res, next) => {
  // Logout works even with an already ended session: the cookie is always cleared.
  try {
    const { readSessionSid, selectCredential, ADMIN_COOKIE } = require('../middleware/auth');
    const sid = readSessionSid ? readSessionSid(req) : null;
    if (sid) await revokeSessionByHash(hashSid(sid));
    // 1.5.17: logging out in the admin mode tab only ends the admin mode.
    const credential = selectCredential(req);
    if (credential.cookieName === ADMIN_COOKIE) clearSessionCookie(req, res, ADMIN_COOKIE);
    else {
      clearSessionCookie(req, res);
      // the admin mode of this browser ends with the user's session anyway; remove its cookie too
      if (readCookie(req, ADMIN_COOKIE)) clearSessionCookie(req, res, ADMIN_COOKIE);
    }
    res.json({ message: 'Logged out successfully' });
  } catch (err) { next(err); }
});

/* ---------------------------------------------------------- admin mode (1.5.17) */
// Step 1 (user tab): one-time ticket for the new tab.
router.post('/admin-mode/ticket', authMiddleware, async (req, res, next) => {
  try { res.json({ ticket: await adminMode.createTicket(req.user) }); }
  catch (err) { next(err); }
});

// Step 2 (new tab, still with the user's cookie): exchanges the ticket for the admin mode session.
router.post('/admin-mode/start', authMiddleware, async (req, res, next) => {
  try {
    const { owner, shadow } = await adminMode.start(req, res, String(req.body?.ticket || ''));
    await logAudit(req, 'auth.admin_mode_start', owner.email, `admin account ${shadow.id}`);
    res.json({ ok: true });
  } catch (err) { next(err); }
});

/* --------------------------------------------------------------- MFA (1.4.0) */
/**
 * 1.4.197: checks of the current password or a second factor inside a session count against the
 * same lockout as the login, so a stolen session cannot be used to guess them without limit.
 */
async function guardedCheck(req, scope, check, failure) {
  const ip = clientIp(req);
  const guardKey = `${scope}:${req.user.id}`;
  const wait = await loginGuard.lockedFor(guardKey, ip);
  if (wait) throw new AppError(lockMessage(wait), HTTP_STATUS.TOO_MANY_REQUESTS || 429);
  if (!(await check())) {
    await loginGuard.registerFailure(guardKey, ip);
    throw new AppError(failure, HTTP_STATUS.UNAUTHORIZED);
  }
  await loginGuard.clearSuccess(guardKey, ip);
}

async function verifyCurrentPassword(req, user, password) {
  await guardedCheck(req, 'pw-check', () => bcryptjs.compare(String(password || ''), user.password_hash), 'Current password is incorrect');
}

async function verifySessionSecondFactor(req, user) {
  let result = null;
  await guardedCheck(req, 'mfa-check', async () => { result = await mfa.verifyUserSecondFactor(user.id, req.body?.code); return result.ok; }, 'The code is not valid');
  return result;
}

async function requirePasswordOrCode(req, { passwordRequired = false } = {}) {
  const user = await get('SELECT * FROM users WHERE id = ?', [req.user.id]);
  if (!user) throw new AppError(ERROR_MESSAGES.USER_NOT_FOUND, HTTP_STATUS.NOT_FOUND);
  if (passwordRequired) await verifyCurrentPassword(req, user, req.body?.password);
  return user;
}

router.get('/mfa/status', authMiddleware, async (req, res, next) => {
  try { res.json(await mfa.status(req.user.id)); } catch (err) { next(err); }
});

router.post('/mfa/setup', authMiddleware, denyAdminMode, async (req, res, next) => {
  try {
    const user = await requirePasswordOrCode(req);
    if (Number(user.mfa_enabled) === 1) throw new AppError('Two-factor authentication is already active', HTTP_STATUS.CONFLICT);
    res.json(await mfa.startSetup(user.id, user.email));
  } catch (err) { next(err); }
});

router.post('/mfa/enable', authMiddleware, denyAdminMode, async (req, res, next) => {
  try {
    const ip = clientIp(req);
    const guardKey = `mfa-setup:${req.user.id}`;
    const wait = await loginGuard.lockedFor(guardKey, ip);
    if (wait) throw new AppError(lockMessage(wait), HTTP_STATUS.TOO_MANY_REQUESTS || 429);
    const result = await mfa.finishSetup(req.user.id, req.body?.code);
    if (!result.ok) {
      await loginGuard.registerFailure(guardKey, ip);
      throw new AppError(result.reason === 'no-setup' ? 'Start the setup first' : 'The code is not valid – check the time on your phone', HTTP_STATUS.BAD_REQUEST);
    }
    await loginGuard.clearSuccess(guardKey, ip);
    await revokeUserSessions(req.user.id, { exceptSid: req.user.sid });
    await setSessionFlags(req.user.sid, { restricted: false, mfa: true });
    await logAudit(req, 'auth.mfa_enabled', req.user.email);
    res.json({ enabled: true, recoveryCodes: result.recoveryCodes });
  } catch (err) { next(err); }
});

router.post('/mfa/disable', authMiddleware, denyAdminMode, async (req, res, next) => {
  try {
    const user = await requirePasswordOrCode(req, { passwordRequired: true });
    const policy = await mfa.getPolicy();
    if (mfa.mfaRequiredFor(user, policy)) throw new AppError('Two-factor authentication is required for your account and cannot be turned off', HTTP_STATUS.FORBIDDEN);
    await verifySessionSecondFactor(req, user);
    await mfa.disable(user.id);
    await revokeUserSessions(user.id, { exceptSid: req.user.sid });
    await logAudit(req, 'auth.mfa_disabled', user.email);
    res.json({ enabled: false });
  } catch (err) { next(err); }
});

router.post('/mfa/recovery-codes', authMiddleware, denyAdminMode, async (req, res, next) => {
  try {
    const user = await requirePasswordOrCode(req);
    await verifySessionSecondFactor(req, user);
    const codes = await mfa.regenerateRecoveryCodes(user.id);
    await logAudit(req, 'auth.mfa_recovery_codes_regenerated', user.email);
    res.json({ recoveryCodes: codes });
  } catch (err) { next(err); }
});

/* ---------------------------------------------------------- SESSIONS (1.4.0) */
/* ------------------------------------------------------ SINGLE SIGN-ON (OIDC) ----
 * 1.4.186: sign in with Pocket ID (or another OpenID Connect provider). */
const oidc = require('../services/oidcService');
const { signPurposeToken, verifyPurposeToken, isSecureRequest, readCookie } = require('../middleware/auth');
const OIDC_COOKIE = 'hp_oidc';
const oidcCookieOptions = (req) => ({ httpOnly: true, secure: isSecureRequest(req), sameSite: 'lax', path: '/api/auth/oidc', maxAge: 10 * 60 * 1000 });

// 1.5.130: theme of the sign-in pages (login, set and reset password) before anyone is signed in, also on a new
// device. "Share with friends": the portal theme; "Only for me": the theme the owner chose last (PUT /user/theme
// keeps the portal theme in step). Only theme values, nothing about accounts.
router.get('/theme', async (req, res, next) => {
  try {
    const theme = await require('../services/themeService').getPortalTheme();
    res.set('Cache-Control', 'no-store');
    res.json({ theme, themesLegacyCss: String(process.env.UPC_THEMES_LEGACY_CSS || '').trim().toLowerCase() === 'true' });
  } catch (err) {
    next(err);
  }
});

router.get('/oidc/info', async (req, res, next) => {
  try {
    const config = await oidc.getConfig();
    res.json({ enabled: !!(config.enabled && config.issuer && config.clientId && config.portalUrl), label: config.label });
  } catch (err) { next(err); }
});

// 1.5.7: icon of the provider (public, like the sign-in button). Served with a strict policy,
// so an SVG can never run as a page of the portal.
router.get('/oidc/icon', async (req, res, next) => {
  try {
    const icon = await oidc.providerIcon();
    if (!icon) { res.status(404).end(); return; }
    res.set({
      'Content-Type': icon.type,
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'Cross-Origin-Resource-Policy': 'same-origin'
    });
    res.send(icon.buffer);
  } catch (err) { next(err); }
});

router.get('/oidc/start', async (req, res) => {
  const fallback = getPublicFrontendUrl(req);
  try {
    const request = await oidc.buildAuthRequest('login');
    res.cookie(OIDC_COOKIE, signPurposeToken(request.cookie, 'oidc'), oidcCookieOptions(req));
    res.redirect(302, request.url);
  } catch (err) {
    res.redirect(302, `${fallback}/login?sso_error=${encodeURIComponent(err.code || 'unavailable')}`);
  }
});

// linking from the account settings: the signed state carries the logged-in user
router.post('/oidc/link-start', authMiddleware, denyAdminMode, async (req, res, next) => {
  try {
    const request = await oidc.buildAuthRequest('link', req.user.id);
    res.cookie(OIDC_COOKIE, signPurposeToken(request.cookie, 'oidc'), oidcCookieOptions(req));
    res.json({ url: request.url });
  } catch (err) {
    next(err.statusCode && !(err instanceof AppError) ? new AppError(err.message, err.statusCode) : err);
  }
});

router.get('/oidc/link', authMiddleware, async (req, res, next) => {
  try { res.json(await oidc.linkState(req.user.id)); } catch (err) { next(err); }
});

router.delete('/oidc/link', authMiddleware, denyAdminMode, async (req, res, next) => {
  try {
    await oidc.unlinkUser(req.user.id);
    await logAudit(req, 'auth.oidc_unlink', req.user.email);
    res.json(await oidc.linkState(req.user.id));
  } catch (err) { next(err); }
});

router.get('/oidc/callback', async (req, res) => {
  const config = await oidc.getConfig().catch(() => ({}));
  const portal = config.portalUrl || getPublicFrontendUrl(req);
  const fail = (code, path = '/login') => res.redirect(302, `${portal}${path}?sso_error=${encodeURIComponent(code)}`);
  let saved;
  try { saved = verifyPurposeToken(readCookie(req, OIDC_COOKIE), 'oidc'); } catch (_) { saved = null; }
  res.clearCookie(OIDC_COOKIE, { ...oidcCookieOptions(req), maxAge: undefined });
  if (!saved) return fail('expired');
  const back = saved.mode === 'link' ? '/' : '/login';
  if (req.query.error) return fail(String(req.query.error).slice(0, 40), back);
  if (!req.query.code || String(req.query.state || '') !== saved.state) return fail('state', back);
  try {
    const identity = await oidc.finishAuth(req.query.code, saved);
    if (saved.mode === 'link') {
      const user = await get('SELECT id, email, role FROM users WHERE id = ?', [saved.userId]);
      if (!user) return fail('no_account');
      try { await oidc.linkUser(user.id, identity); } catch (err) { return fail(err.code || 'link_failed', '/'); }
      await logAudit({ user: { id: user.id, email: user.email }, headers: req.headers, socket: req.socket, ip: req.ip }, 'auth.oidc_link', user.email, identity.email || '');
      return res.redirect(302, `${portal}${user.role === ROLES.ADMIN ? '/admin' : '/dashboard'}?sso_linked=1`);
    }
    const setupState = await getSetupState();
    if (setupState.setupRequired) return fail('setup');
    const { user, reason } = await oidc.findUser(identity);
    if (user?.admin_of_user_id) return fail('no_account');
    if (!user) {
      await logAudit(req, 'auth.oidc_no_account', identity.email || identity.sub, `${reason} (email ${identity.email || 'missing'}, verified ${identity.emailVerified})`);
      return fail(reason || 'no_account');
    }
    // passkey sign-in at the provider counts as strong authentication: no extra portal code
    const session = await createSession(user, req, { restricted: false, mfa: true });
    setSessionCookie(req, res, session.token);
    await logAudit({ user: { id: user.id, email: user.email }, headers: req.headers, socket: req.socket, ip: req.ip }, 'auth.login_oidc', user.email);
    sendLoginAlertIfNew(user, req);
    return res.redirect(302, `${portal}/login?sso=1`);
  } catch (err) {
    console.warn('[oidc] sign-in failed:', err.message);
    await logAudit(req, 'auth.oidc_failed', '', String(err.message || '').slice(0, 200)).catch(() => {});
    return fail('provider', back);
  }
});

router.get('/sessions', authMiddleware, async (req, res, next) => {
  try {
    // 1.5.101: only sessions that still work: not signed out, not expired and not idle for longer than
    // SESSION_IDLE_HOURS (such sessions are rejected anyway, so they are signed out here too).
    const { SESSION_IDLE_MS } = require('../middleware/auth');
    const now = Date.now();
    await run('UPDATE user_sessions SET revoked_ms = ? WHERE user_id = ? AND revoked_ms IS NULL AND (expires_ms <= ? OR last_seen_ms < ?)', [now, req.user.id, now, now - SESSION_IDLE_MS]).catch(() => {});
    const rows = await all(`SELECT id, public_id, created_ms, last_seen_ms, ip, user_agent, mfa FROM user_sessions
      WHERE user_id = ? AND revoked_ms IS NULL AND expires_ms > ? AND last_seen_ms >= ? ORDER BY last_seen_ms DESC LIMIT 100`, [req.user.id, now, now - SESSION_IDLE_MS]);
    const current = hashSid(req.user.sid);
    res.json({ sessions: rows.map((row) => ({
      id: row.public_id, current: row.id === current, createdAt: new Date(Number(row.created_ms)).toISOString(),
      lastSeenAt: new Date(Number(row.last_seen_ms)).toISOString(), ip: row.ip || '', device: describeDevice(row.user_agent), mfa: Number(row.mfa) === 1
    })) });
  } catch (err) { next(err); }
});

router.delete('/sessions/:id', authMiddleware, async (req, res, next) => {
  try {
    const row = await get('SELECT id FROM user_sessions WHERE public_id = ? AND user_id = ?', [String(req.params.id), req.user.id]);
    if (!row) throw new AppError('Session not found', HTTP_STATUS.NOT_FOUND);
    await revokeSessionByHash(row.id);
    if (row.id === hashSid(req.user.sid)) clearSessionCookie(req, res);
    await logAudit(req, 'auth.session_revoked', req.user.email);
    res.json({ message: 'Signed out' });
  } catch (err) { next(err); }
});

router.post('/sessions/revoke-others', authMiddleware, async (req, res, next) => {
  try {
    await revokeUserSessions(req.user.id, { exceptSid: req.user.sid });
    await logAudit(req, 'auth.sessions_revoked_others', req.user.email);
    res.json({ message: 'All other devices were signed out' });
  } catch (err) { next(err); }
});

module.exports = router;
