require('dotenv').config();
const http = require('http');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const bodyParser = require('body-parser');
const rateLimit = require('express-rate-limit');

const { initDatabase } = require('./config/database');
const authRoutes = require('./routes/auth');
const adminRoutes = require('./routes/admin');
const userRoutes = require('./routes/user');
const announcementRoutes = require('./routes/announcements');
const displayRoutes = require('./routes/display');
const homeBoardRoutes = require('./routes/homeBoard');
const hermesRoutes = require('./routes/hermes');
const tiksConnectorRoutes = require('./routes/tiksConnector');
const { adminRouter: appStoreAdminRoutes, userRouter: appStoreUserRoutes, publicRouter: appStorePublicRoutes } = require('./routes/appStore');
const { authMiddleware } = require('./middleware/auth');
const { errorHandler } = require('./middleware/errorHandler');
const { sanitizeRequest } = require('./middleware/validate');
const { attachConsoleProxy } = require('./services/consoleService');
const { startMonitoring } = require('./services/monitoringService');
const { resumeProvisioningJobs } = require('./services/provisioningJobService');
const { ensureAppStoreSchema, resumeAppStoreDeployments } = require('./services/appStoreService');
const { startBackupScheduler } = require('./services/backupService');
const editions = require('./editions'); // 1.5.140: PORTAL_EDITION

const app = express();
const PORT = process.env.BACKEND_PORT || 3001;

// Behind nginx / a reverse proxy: trust X-Forwarded-For for rate limiting & audit IPs
app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS || 1));

// 1.4.197: the backend only answers API calls (JSON, images, downloads); the pages come from
// nginx, which sends the Content-Security-Policy for the application itself. API responses get
// the strictest possible policy, so a response that a browser would render (an error page, an
// uploaded image opened directly) can never run script or be framed by another site.
// API_CSP=off restores the previous behaviour (no policy on API responses).
const apiCspOff = ['0', 'off', 'false', 'no'].includes(String(process.env.API_CSP || '').trim().toLowerCase());
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: apiCspOff ? false : {
    useDefaults: false,
    directives: {
      defaultSrc: ["'none'"],
      imgSrc: ["'self'", 'data:'],
      styleSrc: ["'unsafe-inline'"],
      baseUri: ["'none'"],
      formAction: ["'none'"],
      frameAncestors: ["'none'"]
    }
  },
  crossOriginResourcePolicy: { policy: 'same-site' },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' }
}));

// CORS: restrict to the configured frontend origin(s) in production.
// FRONTEND_ORIGIN can be a comma-separated list, e.g. "https://portal.example.com"
const allowedOrigins = String(process.env.FRONTEND_ORIGIN || '')
  .split(',')
  .map(origin => origin.trim())
  .filter(Boolean);

// 1.4.197: without FRONTEND_ORIGIN the portal no longer answers every origin with
// "allowed, with credentials". Only its own address is accepted (same host name as the request,
// FRONTEND_URL, or the address an administrator signed in at). The portal itself is same-origin
// and never needs CORS; this only matters for other pages calling the API from a browser.
const { isOwnOrigin, loadLearnedPortalUrl } = require('./utils/publicUrl');
const { clientIp } = require('./utils/clientIp');
const development = process.env.NODE_ENV !== 'production';

app.use(cors((req, callback) => {
  const origin = String(req.headers.origin || '');
  let allowed = false;
  if (!origin) allowed = false; // no CORS headers needed
  else if (allowedOrigins.length > 0) allowed = allowedOrigins.includes(origin);
  else allowed = development || isOwnOrigin(origin, req);
  callback(null, { origin: allowed ? origin : false, credentials: true });
}));

// 1.3.138: log slow API requests so performance problems can be located.
app.use((req, res, next) => {
  const started = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - started) / 1e6;
    if (ms >= Number(process.env.SLOW_REQUEST_MS || 1500)) {
      console.warn(`[slow-request] ${req.method} ${req.originalUrl.split('?')[0]} ${res.statusCode} ${Math.round(ms)} ms`);
    }
  });
  next();
});

// 1.5.158: pictures of App Store apps arrive as data URL (at most 900 KB, about 1.2 MB as text)
app.use('/api/admin/app-store/apps/:id/screenshots', bodyParser.json({ limit: '2mb' }));
app.use(bodyParser.json({ limit: '1mb' }));
app.use(bodyParser.urlencoded({ limit: '1mb', extended: true }));

// Reject structurally hostile or excessively complex input before it reaches routes.
app.use(sanitizeRequest);

// Rate limiting: strict on auth (brute force), generous on the rest of the API
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  // 1.4.0: behind Cloudflare count per real visitor, not per edge IP (1.4.197: utils/clientIp.js).
  keyGenerator: (req) => clientIp(req),
  validate: false,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests', message: 'Too many login attempts. Please try again later.' }
});

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 600,
  // Node connectors authenticate with their own per-node key and poll
  // continuously; one-time file transfer URLs are used by app containers.
  // Neither must share the per-IP budget of the web UI (behind a reverse proxy
  // many clients can appear with the same address).
  skip: (req) => req.path.startsWith('/tiks-connector/') || req.path.startsWith('/buddy-connector/') || req.path.startsWith('/app-store/file-transfer/'),
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  // 1.3.138: behind Cloudflare every visitor would otherwise share the edge IP.
  keyGenerator: (req) => clientIp(req),
  validate: false,
  handler: (req, res, next, options) => {
    console.warn(`[rate-limit] ${req.method} ${req.originalUrl.split('?')[0]} for ${clientIp(req)}`);
    res.status(options.statusCode).json(options.message);
  },
  message: { error: 'Too many requests', message: 'Rate limit exceeded.' }
});

app.use('/api/auth/login', authLimiter);
app.use('/api/auth/mfa/login', authLimiter);
app.use('/api/auth/forgot-password', authLimiter);
app.use('/api/auth/reset-password', authLimiter);
app.use('/api/auth/invite', authLimiter); // 1.4.161
app.use('/api/auth/accept-invite', authLimiter);
// 1.4.197: every route that checks a password, a code or starts an outgoing connection without a session
// (own counter, so they do not use up the login attempts of everyone behind the same address).
const sensitiveLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  keyGenerator: (req) => clientIp(req),
  validate: false,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests', message: 'Too many attempts. Please try again later.' }
});
app.use('/api/auth/setup', sensitiveLimiter);
app.use('/api/auth/change-password', sensitiveLimiter);
app.use('/api/auth/mfa/enable', sensitiveLimiter);
app.use('/api/auth/mfa/disable', sensitiveLimiter);
app.use('/api/auth/mfa/recovery-codes', sensitiveLimiter);
app.use('/api/auth/oidc/start', sensitiveLimiter);
app.use('/api/auth/oidc/callback', sensitiveLimiter);
app.use('/api/user/change-password', sensitiveLimiter);
app.use('/api', apiLimiter);

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

initDatabase().then(async () => {
  console.log('✓ Database initialized');
  await loadLearnedPortalUrl(); // 1.4.197: portal address for mails and origin checks
  // 1.4.0: server-side sessions and persistent login protection.
  await require('./middleware/auth').ensureSessionSchema();
  await require('./services/loginGuardService').ensureSchema();
  await require('./services/oidcService').ensureSchema(); // 1.4.186: single sign-on links
  // 1.4.2: console recordings (kept 14 days).
  await require('./services/recordingService').ensureRecordingSchema();
  startMonitoring();
  return ensureAppStoreSchema()
    .then(() => resumeProvisioningJobs())
    .then(() => resumeAppStoreDeployments())
    .then(() => {
      const appStoreService = require('./services/appStoreService');
      appStoreService.migrateAppLogos();
      appStoreService.backfillVariableCredentials();
      appStoreService.startAppStoreAutoUpdates();
      appStoreService.startReadinessMonitor();
      appStoreService.startAutoRelink(); // 1.5.30
      require('./services/appLinkGuardService').startAppLinkGuard(); // 1.5.130: reused container IDs
      require('./services/appStoreSourceService').startSourceSync(); // 1.5.105
      require('./services/hermesAppTestService').startTestCleanup();
    });
}).then(() => {
  startBackupScheduler();
  // 1.3.134: rebuild self-service firewall isolation once (rule-order fix).
  require('./services/firewallRepairService').scheduleAutomaticRepair();
  // 1.5.113: installations in "Only for me" lose the firewall rules UPC created, once after the update
  require('./services/portalFirewallService').scheduleUpgradeCleanup();
  require('./services/pangolinService').scheduleHealthCheckRepair();
  require('./services/publicationHealthService').ensureSchema().catch(() => {});
  require('./services/publicationHealthService').startPublicationHealthSync();
  require('./services/taskService').startTaskScheduler();
  require('./services/ownNetworkService').startOwnNetworkSync();
  require('./services/recordingService').startRecordingCleanup();
  require('./services/patchService').startPatchScheduler(); // 1.5.96: daily update check of nodes and Linux VMs
  require('./services/nodeBackupService').startNodeBackupScheduler(); // 1.5.158: daily backups of the nodes themselves (beta), NODE_BACKUPS=0 switches them off
  // 1.5.140: schema and jobs of the edition (nothing in plain UPC)
  return editions.migrate(require('./config/database'))
    .then(() => editions.start({}));
}).catch(err => {
  console.error('✗ Database initialization failed:', err);
  process.exit(1);
});

app.use('/api/auth', authRoutes);
app.use('/api/app-store', appStorePublicRoutes);
app.use('/api/admin/app-store', appStoreAdminRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/user/app-store', authMiddleware, appStoreUserRoutes);
app.use('/api/user', authMiddleware, userRoutes);
// Public: maintenance announcements for the top banner (also on login screen)
app.use('/api/announcements', announcementRoutes);
// Public read-only kiosk display. It exposes only the administrator-selected aggregate cluster health data.
app.use('/api/display', displayRoutes);
// 1.5.158: the start page (/board): public link, signed in accounts and its administration.
app.use('/api/home-board', homeBoardRoutes);
// Hermes Agent: token-authenticated, permission-scoped API used by the configured agent.
app.use('/api/hermes', hermesRoutes);
// The node connector authenticates with a per-cluster, per-node secret, never a user's JWT.
app.use('/api/tiks-connector', tiksConnectorRoutes);
// 1.5.106: agents before 1.6.0 keep using the old address
app.use('/api/buddy-connector', tiksConnectorRoutes);
// 1.5.140: which edition runs (public, also for the login page: id, name, features only)
app.get('/api/edition', (req, res) => res.json(editions.publicEdition()));
// 1.5.140: routes of the edition; plain UPC adds none
editions.routes(app, { authMiddleware });

app.use((req, res) => {
  res.status(404).json({
    error: 'Not Found',
    message: 'Route not found'
  });
});

app.use(errorHandler);

// HTTP server (instead of app.listen) so the console WebSocket proxy can attach
const server = http.createServer(app);
attachConsoleProxy(server);

server.listen(PORT, '0.0.0.0', () => {
  // 1.5.127: theme for e-mails (portal theme) into memory
  setTimeout(() => require('./services/themeService').getPortalTheme().catch(() => {}), 1500);
  console.log(`
╔═══════════════════════════════════════════════╗
║   🚀 UPC Backend started             ║
║   Port: ${PORT}                                 ║
║   Environment: ${process.env.NODE_ENV || 'development'}              ║
║   API: http://localhost:${PORT}/api           ║
╚═══════════════════════════════════════════════╝
  `);
});

module.exports = app;
