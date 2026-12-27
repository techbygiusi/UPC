/**
 * App Store
 *
 * Administrators maintain a catalog of Docker Compose "recipes". A user picks an
 * app, the portal provisions a fresh portal-managed Debian LXC (the base image
 * is downloaded from the Proxmox appliance index and is independent of the
 * Self-service template switches), installs Docker, deploys the recipe,
 * verifies the declared ports and finally creates the declared Public Access
 * publications and credentials.
 *
 * Security boundaries:
 *  - Recipes are administrator-authored. Users only supply values for declared
 *    variables; every value is validated against a strict per-type charset and
 *    may never contain newlines, quotes, `$` or backslashes.
 *  - Container creation reuses the regular provisioning job (VMID range, IP
 *    pool, firewall isolation, resource limits, ownership).
 *  - Commands run through the Tiks / node bridge with the
 *    same 2000 character limit; files are transferred as gzip+base64 chunks and
 *    verified with SHA-256 before use.
 */
const crypto = require('crypto');
const { get, run, all } = require('../config/database');
const { encrypt, decrypt } = require('./cryptoService');
const { AppError } = require('../middleware/errorHandler');
const { HTTP_STATUS } = require('../config/constants');
const {
  getAllContainers, getOnlineNodes, createProxmoxClient, waitForProxmoxTask, powerAction
} = require('./proxmoxService');
const tiksConnector = require('./tiksConnectorService');
const { executeViaNode } = require('./tiksNodeService');
const { executeSshCommand } = require('./consoleService');
const {
  getPangolinConfig, createPublication, isPortAllowed, parsePortPolicy, normalizeSubdomain
} = require('./pangolinService');
const { buildPangolinResourceName } = require('../utils/pangolinResourceName');
const { isSystemUpdateDraining } = require('./updateDrainService');
const { fetchLogo, discoverLogo, parseDataUrl, logoHash } = require('./appLogoService');

const SETTINGS_KEY = 'app_store_config_v1';
const SUPPORTED_DEBIAN_VERSIONS = ['12', '13'];
const PLACEHOLDER = /\{\{\s*([A-Z][A-Z0-9_]{0,63})\s*\}\}/g;
const KEY_PATTERN = /^[A-Z][A-Z0-9_]{0,47}$/;
const PORT_KEY_PATTERN = /^[A-Z][A-Z0-9_]{0,23}$/;
const SLUG_PATTERN = /^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/;
const HOSTNAME_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;
const VARIABLE_TYPES = ['text', 'email', 'password', 'secret', 'number', 'select'];
const SECRET_FORMATS = ['alnum', 'hex', 'base64'];
const PROTOCOLS = ['http', 'tcp', 'udp'];
const TARGET_METHODS = ['http', 'https', 'h2c'];
const RESERVED_KEYS = new Set(['HOSTNAME', 'CONTAINER_IP', 'APP_DIR', 'APP_SLUG', 'PUBLIC_URL', 'PUBLIC_HOST', 'TZ', 'MEMORY_MB', 'JAVA_MEMORY', 'JAVA_MEMORY_MB']);
const RESERVED_PREFIXES = ['URL_', 'HOST_', 'PUBLIC_PORT_'];
const TEXT_VALUE = /^[^\r\n\t"'`$\\<>]{0,200}$/;
const PASSWORD_VALUE = /^[A-Za-z0-9!%&()*+,\-./:;<=>?@[\]^_{|}~]{8,128}$/;
// 1.3.154: passwords from third parties (SMTP, API logins) are taken as they
// are – any printable character except the single quote and line breaks – as
// long as the recipe only uses them as a whole .env value, where the portal
// writes them single-quoted (no interpolation, no comments).
const EXTERNAL_PASSWORD_VALUE = /^[^\r\n\t\0']{1,256}$/;
const ENV_SAFE_VALUE = /^[A-Za-z0-9_@%+=:,./-]*$/;

function envWholeValueLine(key) {
  return new RegExp(`^\\s*(?:export\\s+)?[A-Za-z_][A-Za-z0-9_]*\\s*=\\s*(['"]?)\\{\\{\\s*${key}\\s*\\}\\}\\1\\s*$`);
}

// True when every use of the variable is a complete .env value (KEY={{VAR}}).
function externalPasswordAllowed(recipe, key) {
  if (!recipe || !key) return false;
  const placeholder = new RegExp(`\\{\\{\\s*${key}\\s*\\}\\}`);
  if (placeholder.test(String(recipe.composeYaml || ''))) return false;
  const lines = String(recipe.envTemplate || '').split('\n').filter((line) => placeholder.test(line));
  if (!lines.length) return false;
  const whole = envWholeValueLine(key);
  return lines.every((line) => whole.test(line));
}

function passwordAllowed(recipe, variable, value) {
  if (PASSWORD_VALUE.test(value)) return true;
  return externalPasswordAllowed(recipe, variable.key) && EXTERNAL_PASSWORD_VALUE.test(value);
}

function passwordRuleMessage(recipe, variable) {
  return externalPasswordAllowed(recipe, variable.key)
    ? `${variable.labelEn} must not contain single quotes or line breaks`
    : `${variable.labelEn} must be 8-128 characters without spaces, quotes, $, # or backslashes`;
}

// .env rendering: a value with special characters that fills a whole line
// (KEY={{VAR}}) is written single-quoted, so docker compose takes it literally.
function renderEnv(template, values) {
  return String(template || '').split('\n').map((line) => {
    const match = /^(\s*(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=\s*)(['"]?)\{\{\s*([A-Z][A-Z0-9_]{0,63})\s*\}\}\2\s*$/.exec(line);
    if (match) {
      const value = values[match[3]] === undefined ? '' : String(values[match[3]]);
      if (!ENV_SAFE_VALUE.test(value) && !value.includes("'") && !/[\r\n]/.test(value)) return `${match[1]}'${value}'`;
      if (match[2]) return `${match[1]}${match[2]}${value}${match[2]}`;
      return `${match[1]}${value}`;
    }
    return render(line, values);
  }).join('\n');
}
const EMAIL_VALUE = /^[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,190}\.[A-Za-z]{2,24}$/;
const HEALTH_PATH = /^\/[A-Za-z0-9._~/?=&%-]{0,199}$/;
const MAX_COMPOSE_BYTES = 64 * 1024;
const MAX_ENV_BYTES = 16 * 1024;
const MAX_ACTIVE_DEPLOYMENTS_PER_USER = 3;
const UPLOAD_CHUNK = 1700;
const ACTIVE_STATUSES = ['queued', 'provisioning', 'installing', 'publishing', 'cancelling'];
const CANCELLABLE_STATUSES = ['queued', 'provisioning', 'installing', 'publishing'];

const activeInstalls = new Set();
// 1.3.160: installations the user cancelled; every step checks this set.
const cancelRequested = new Set();
const rollingBack = new Set();

/* ------------------------------------------------------------------ SCHEMA */

async function ensureAppStoreSchema() {
  await run(`CREATE TABLE IF NOT EXISTS app_store_apps (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    slug TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    category TEXT,
    icon TEXT,
    summary_en TEXT, summary_de TEXT,
    description_en TEXT, description_de TEXT,
    website_url TEXT,
    installer_type TEXT NOT NULL DEFAULT 'docker-compose',
    compose_yaml TEXT NOT NULL,
    env_template TEXT,
    variables_json TEXT NOT NULL DEFAULT '[]',
    ports_json TEXT NOT NULL DEFAULT '[]',
    credentials_json TEXT NOT NULL DEFAULT '[]',
    post_install_en TEXT, post_install_de TEXT,
    min_cores INTEGER NOT NULL DEFAULT 1,
    min_memory_mb INTEGER NOT NULL DEFAULT 1024,
    min_disk_gb INTEGER NOT NULL DEFAULT 8,
    default_cores INTEGER NOT NULL DEFAULT 1,
    default_memory_mb INTEGER NOT NULL DEFAULT 1024,
    default_disk_gb INTEGER NOT NULL DEFAULT 8,
    group_ids_json TEXT NOT NULL DEFAULT '[]',
    enabled INTEGER NOT NULL DEFAULT 0,
    sort_order INTEGER NOT NULL DEFAULT 100,
    revision INTEGER NOT NULL DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
  )`);
  await run(`CREATE TABLE IF NOT EXISTS app_store_deployments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    app_id INTEGER,
    app_slug TEXT NOT NULL,
    app_name TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    cluster_id INTEGER NOT NULL,
    job_id INTEGER,
    resource_id INTEGER,
    hostname TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'queued',
    phase TEXT NOT NULL DEFAULT 'queued',
    progress INTEGER NOT NULL DEFAULT 0,
    error_message TEXT,
    warnings INTEGER NOT NULL DEFAULT 0,
    values_encrypted TEXT,
    recipe_json TEXT NOT NULL,
    result_json TEXT,
    requested_by TEXT NOT NULL DEFAULT 'user',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    started_at DATETIME,
    finished_at DATETIME,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (app_id) REFERENCES app_store_apps(id) ON DELETE SET NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (cluster_id) REFERENCES proxmox_clusters(id) ON DELETE CASCADE,
    FOREIGN KEY (resource_id) REFERENCES resources(id) ON DELETE SET NULL
  )`);
  await run(`CREATE TABLE IF NOT EXISTS app_store_deployment_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    deployment_id INTEGER NOT NULL,
    level TEXT NOT NULL DEFAULT 'info',
    phase TEXT NOT NULL,
    message_en TEXT NOT NULL,
    message_de TEXT NOT NULL,
    technical_message TEXT,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (deployment_id) REFERENCES app_store_deployments(id) ON DELETE CASCADE
  )`);
  // 1.3.16: values read from the app logs after installation (e.g. admin keys).
  try { await run(`ALTER TABLE app_store_apps ADD COLUMN outputs_json TEXT NOT NULL DEFAULT '[]'`); } catch (_) { /* present */ }
  try { await run(`ALTER TABLE app_store_apps ADD COLUMN post_install_commands_json TEXT NOT NULL DEFAULT '[]'`); } catch (_) { /* present */ }
  // Administrator mark "tested / approved" shown as a badge in the catalog.
  try { await run(`ALTER TABLE app_store_apps ADD COLUMN verified INTEGER NOT NULL DEFAULT 0`); } catch (_) { /* present */ }
  // 1.5.158: shown in the highlight of the App Store (portal setting, also for apps of an App Store Server, no revision)
  try { await run(`ALTER TABLE app_store_apps ADD COLUMN featured INTEGER NOT NULL DEFAULT 0`); } catch (_) { /* present */ }
  try { await run('ALTER TABLE app_store_deployments ADD COLUMN outputs_encrypted TEXT'); } catch (_) { /* present */ }
  // 1.3.89: optional file manager for installations (e.g. game server mods).
  try { await run('ALTER TABLE app_store_apps ADD COLUMN file_manager_enabled INTEGER NOT NULL DEFAULT 0'); } catch (_) { /* present */ }
  try { await run('ALTER TABLE app_store_apps ADD COLUMN file_manager_path TEXT'); } catch (_) { /* present */ }
  // 1.3.140: readiness check – an installation only counts as reachable once
  // the app really finished starting (modpacks, server files, world creation).
  try { await run(`ALTER TABLE app_store_apps ADD COLUMN readiness_json TEXT NOT NULL DEFAULT '{}'`); } catch (_) { /* present */ }
  // 1.5.153: optional Game Console (command typed into the console after the login, e.g. rcon-cli).
  try { await run(`ALTER TABLE app_store_apps ADD COLUMN game_console_json TEXT NOT NULL DEFAULT '{}'`); } catch (_) { /* present */ }
  // 1.5.105: apps imported from App Store Servers (read only, kept apart from own apps).
  await run(`CREATE TABLE IF NOT EXISTS app_store_sources (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, url TEXT NOT NULL UNIQUE, enabled INTEGER NOT NULL DEFAULT 1,
    last_sync_at DATETIME, last_status TEXT, last_error TEXT, app_count INTEGER NOT NULL DEFAULT 0, skipped_json TEXT NOT NULL DEFAULT '[]',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP, updated_at DATETIME DEFAULT CURRENT_TIMESTAMP)`);
  for (const column of ['source_id INTEGER', 'source_slug TEXT', 'source_revision INTEGER']) {
    try { await run(`ALTER TABLE app_store_apps ADD COLUMN ${column}`); } catch (_) { /* present */ }
  }
  for (const column of ['readiness TEXT', 'readiness_message TEXT', 'readiness_started_at DATETIME', 'readiness_checked_at DATETIME']) {
    try { await run(`ALTER TABLE app_store_deployments ADD COLUMN ${column}`); } catch (_) { /* present */ }
  }
  // 1.4.67: setup page (e.g. Nextcloud AIO interface) until the main website answers.
  try { await run(`ALTER TABLE app_store_deployments ADD COLUMN setup_state TEXT NOT NULL DEFAULT ''`); } catch (_) { /* present */ }
  // 1.3.6: update checks and automatic updates per installation.
  for (const column of [
    'auto_update INTEGER NOT NULL DEFAULT 0',
    "update_status TEXT NOT NULL DEFAULT 'idle'",
    'update_message TEXT',
    'update_info_json TEXT',
    'last_check_at DATETIME',
    'last_update_at DATETIME',
    'last_auto_run_at DATETIME'
  ]) {
    try { await run(`ALTER TABLE app_store_deployments ADD COLUMN ${column}`); } catch (_) { /* already present */ }
  }
  await run('CREATE INDEX IF NOT EXISTS idx_app_store_deployments_user ON app_store_deployments(user_id, created_at DESC)');
  await run('CREATE INDEX IF NOT EXISTS idx_app_store_deployments_status ON app_store_deployments(status)');
  // 1.3.117: the resource list looks up the deployment of every resource.
  await run('CREATE INDEX IF NOT EXISTS idx_app_store_deployments_resource ON app_store_deployments(resource_id, id)');
  await run('CREATE INDEX IF NOT EXISTS idx_app_store_deployment_events ON app_store_deployment_events(deployment_id, id)');
  // Old routine "up to date" entries only cluttered the logs.
  try { await run(`DELETE FROM app_store_deployment_events WHERE phase = 'update-check' AND message_en = 'The app is up to date.'`); } catch (_) { /* table missing on first start */ }
  // 1.5.158: pictures of the apps (screenshots)
  await require('./appScreenshotService').ensureScreenshotSchema();
}

/* ---------------------------------------------------------------- SETTINGS */

function defaultSettings() {
  return { enabled: false, debianVersion: '12', clusterIds: [], customApps: true };
}

async function getAppStoreSettings() {
  const row = await get('SELECT value FROM settings WHERE key = ?', [SETTINGS_KEY]);
  if (!row?.value) return defaultSettings();
  try {
    const parsed = JSON.parse(row.value);
    return {
      enabled: !!parsed.enabled,
      debianVersion: SUPPORTED_DEBIAN_VERSIONS.includes(String(parsed.debianVersion)) ? String(parsed.debianVersion) : '12',
      clusterIds: Array.isArray(parsed.clusterIds) ? parsed.clusterIds.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0) : [],
      customApps: parsed.customApps === undefined ? true : !!parsed.customApps
    };
  } catch (_) {
    return defaultSettings();
  }
}

async function saveAppStoreSettings(input = {}) {
  const current = await getAppStoreSettings();
  const debianVersion = String(input.debianVersion ?? current.debianVersion);
  if (!SUPPORTED_DEBIAN_VERSIONS.includes(debianVersion)) throw new AppError('Unsupported Debian version', HTTP_STATUS.BAD_REQUEST);
  const clusterIds = Array.isArray(input.clusterIds) ? input.clusterIds : current.clusterIds;
  const cleanIds = [...new Set(clusterIds.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))].slice(0, 100);
  if (cleanIds.length) {
    const found = await all(`SELECT id FROM proxmox_clusters WHERE id IN (${cleanIds.map(() => '?').join(',')})`, cleanIds);
    if (found.length !== cleanIds.length) throw new AppError('Unknown cluster selected', HTTP_STATUS.BAD_REQUEST);
  }
  const next = { enabled: input.enabled === undefined ? current.enabled : !!input.enabled, debianVersion, clusterIds: cleanIds, customApps: input.customApps === undefined ? current.customApps : !!input.customApps };
  await run(`INSERT INTO settings (key, value, created_at, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`, [SETTINGS_KEY, JSON.stringify(next)]);
  return next;
}

/* -------------------------------------------------------------- VALIDATION */

function bad(message) {
  return new AppError(message, HTTP_STATUS.BAD_REQUEST);
}

function cleanText(value, max, label, { required = false, multiline = false } = {}) {
  const text = String(value ?? '').replace(/\r\n/g, '\n');
  const trimmed = multiline ? text.trim() : text.replace(/\s+/g, ' ').trim();
  if (required && !trimmed) throw bad(`${label} is required`);
  if (trimmed.length > max) throw bad(`${label} is too long (max ${max} characters)`);
  return trimmed;
}

function cleanInt(value, min, max, label, fallback) {
  const number = value === undefined || value === null || value === '' ? fallback : Number(value);
  if (!Number.isInteger(number) || number < min || number > max) throw bad(`${label} must be a whole number between ${min} and ${max}`);
  return number;
}

function parseJsonArray(value, label) {
  if (Array.isArray(value)) return value;
  if (value === undefined || value === null || value === '') return [];
  try {
    const parsed = JSON.parse(String(value));
    if (!Array.isArray(parsed)) throw new Error('not an array');
    return parsed;
  } catch (_) {
    throw bad(`${label} must be a JSON list`);
  }
}

function reservedKey(key) {
  return RESERVED_KEYS.has(key) || RESERVED_PREFIXES.some((prefix) => key.startsWith(prefix));
}

function normalizeVariables(value) {
  const list = parseJsonArray(value, 'Variables');
  if (list.length > 30) throw bad('An app can define at most 30 variables');
  const seen = new Set();
  return list.map((raw, index) => {
    if (!raw || typeof raw !== 'object') throw bad(`Variable ${index + 1} is invalid`);
    const key = String(raw.key || '').trim().toUpperCase();
    if (!KEY_PATTERN.test(key)) throw bad(`Variable ${index + 1}: key must use A-Z, 0-9 and _ and start with a letter`);
    if (reservedKey(key)) throw bad(`Variable ${key} uses a reserved built-in name`);
    if (seen.has(key)) throw bad(`Variable ${key} is defined twice`);
    seen.add(key);
    const type = VARIABLE_TYPES.includes(raw.type) ? raw.type : 'text';
    const variable = {
      key,
      type,
      labelEn: cleanText(raw.labelEn || raw.label || key, 80, `Variable ${key} label`),
      labelDe: cleanText(raw.labelDe || raw.labelEn || raw.label || key, 80, `Variable ${key} label`),
      hintEn: cleanText(raw.hintEn, 200, `Variable ${key} hint`),
      hintDe: cleanText(raw.hintDe, 200, `Variable ${key} hint`),
      required: type === 'secret' ? true : !!raw.required
    };
    if (type === 'secret') {
      variable.length = cleanInt(raw.length, 16, 128, `Variable ${key} length`, 24);
      // 1.3.157: some apps need a special secret format (Outline: 64 hex chars).
      variable.format = SECRET_FORMATS.includes(raw.format) ? raw.format : 'alnum';
    } else if (type === 'number') {
      variable.min = cleanInt(raw.min, -1000000000, 1000000000, `Variable ${key} minimum`, 0);
      variable.max = cleanInt(raw.max, variable.min, 1000000000, `Variable ${key} maximum`, 1000000);
      if (raw.default !== undefined && raw.default !== '') variable.default = String(cleanInt(raw.default, variable.min, variable.max, `Variable ${key} default`, variable.min));
    } else if (type === 'select') {
      const options = Array.isArray(raw.options) ? raw.options : String(raw.options || '').split(/[\n,]/);
      variable.options = options.map((item) => String(item).trim()).filter(Boolean).slice(0, 30);
      if (!variable.options.length) throw bad(`Variable ${key} needs at least one option`);
      variable.options.forEach((option) => { if (!TEXT_VALUE.test(option) || !option) throw bad(`Variable ${key} has an invalid option`); });
      variable.default = variable.options.includes(String(raw.default)) ? String(raw.default) : variable.options[0];
    } else if (type !== 'password' && raw.default !== undefined && raw.default !== '') {
      const def = String(raw.default);
      if (!TEXT_VALUE.test(def)) throw bad(`Variable ${key} default contains unsupported characters`);
      if (type === 'email' && !EMAIL_VALUE.test(def)) throw bad(`Variable ${key} default is not a valid email address`);
      variable.default = def;
    }
    return variable;
  });
}

function normalizePorts(value) {
  const list = parseJsonArray(value, 'Ports');
  if (list.length > 10) throw bad('An app can define at most 10 ports');
  const seen = new Set();
  let primarySeen = false;
  const ports = list.map((raw, index) => {
    if (!raw || typeof raw !== 'object') throw bad(`Port ${index + 1} is invalid`);
    const key = String(raw.key || '').trim().toUpperCase();
    if (!PORT_KEY_PATTERN.test(key)) throw bad(`Port ${index + 1}: key must use A-Z, 0-9 and _ (max 24)`);
    if (seen.has(key)) throw bad(`Port ${key} is defined twice`);
    seen.add(key);
    const protocol = PROTOCOLS.includes(raw.protocol) ? raw.protocol : 'http';
    const port = {
      key,
      name: cleanText(raw.name || key, 60, `Port ${key} name`),
      protocol,
      targetPort: cleanInt(raw.targetPort, 1, 65535, `Port ${key} container port`),
      publish: raw.publish === undefined ? true : !!raw.publish,
      check: raw.check === undefined ? protocol !== 'udp' : (!!raw.check && protocol !== 'udp'),
      // 1.4.61: Pangolin health check for the public access of this port.
      healthCheck: protocol === 'udp' ? false : raw.healthCheck !== false
    };
    if (protocol === 'http') {
      port.targetMethod = TARGET_METHODS.includes(raw.targetMethod) ? raw.targetMethod : 'http';
      const healthPath = String(raw.healthPath || '').trim();
      if (healthPath && !HEALTH_PATH.test(healthPath)) throw bad(`Port ${key}: health path must start with / and use URL-safe characters`);
      port.healthPath = healthPath;
      port.primary = !!raw.primary && !primarySeen;
      if (port.primary) primarySeen = true;
      // 1.4.67: setup page shown until the primary website answers.
      port.setup = !!raw.setup;
    } else if (raw.publicPort !== undefined && raw.publicPort !== '' && raw.publicPort !== null) {
      port.publicPort = cleanInt(raw.publicPort, 1, 65535, `Port ${key} preferred public port`);
      // 1.5.29: exactly this public port (e.g. SMTP 25) instead of a free port from the allowed range
      if (raw.publicPortStrict) port.publicPortStrict = true;
    }
    return port;
  });
  if (!primarySeen) {
    const firstHttp = ports.find((item) => item.protocol === 'http' && !item.setup) || ports.find((item) => item.protocol === 'http');
    if (firstHttp) firstHttp.primary = true;
  }
  // Only one setup page, never the primary website itself.
  let setupSeen = false;
  for (const port of ports) {
    if (port.protocol !== 'http') { delete port.setup; continue; }
    port.setup = port.setup && !port.primary && !setupSeen;
    if (port.setup) setupSeen = true;
  }
  return ports;
}

function normalizeCredentials(value) {
  const list = parseJsonArray(value, 'Credentials');
  if (list.length > 10) throw bad('An app can define at most 10 credentials');
  let managementSeen = false;
  return list.map((raw, index) => {
    if (!raw || typeof raw !== 'object') throw bad(`Credential ${index + 1} is invalid`);
    const credential = {
      label: cleanText(raw.label, 80, `Credential ${index + 1} label`, { required: true }),
      username: cleanText(raw.username, 200, `Credential ${index + 1} username`),
      secret: cleanText(raw.secret, 200, `Credential ${index + 1} secret`),
      url: cleanText(raw.url, 300, `Credential ${index + 1} URL`),
      notes: cleanText(raw.notes, 500, `Credential ${index + 1} notes`, { multiline: true }),
      management: !!raw.management && !managementSeen
    };
    if (credential.management) managementSeen = true;
    return credential;
  });
}

function normalizeOutputs(value, variables) {
  const list = parseJsonArray(value, 'Values from logs');
  if (list.length > 10) throw bad('An app can read at most 10 values from its logs');
  const taken = new Set(variables.map((item) => item.key));
  const seen = new Set();
  return list.map((raw, index) => {
    if (!raw || typeof raw !== 'object') throw bad(`Log value ${index + 1} is invalid`);
    const key = String(raw.key || '').trim().toUpperCase();
    if (!KEY_PATTERN.test(key)) throw bad(`Log value ${index + 1}: key must use A-Z, 0-9 and _ and start with a letter`);
    if (seen.has(key) || taken.has(key) || reservedKey(key)) throw bad(`Log value ${key} collides with another key`);
    seen.add(key);
    const pattern = String(raw.pattern || '').trim();
    if (!pattern || pattern.length > 300) throw bad(`Log value ${key}: a pattern of up to 300 characters is required`);
    let compiled;
    try { compiled = new RegExp(pattern, 'm'); } catch (error) { throw bad(`Log value ${key}: invalid pattern (${error.message})`); }
    if (!/\((?!\?[:=!<])/.test(pattern) && !/\(\?<[A-Za-z]/.test(pattern)) throw bad(`Log value ${key}: the pattern needs one capture group ( … ) for the value`);
    void compiled;
    return {
      key,
      labelEn: cleanText(raw.labelEn || raw.label || key, 80, `Log value ${key} label`),
      labelDe: cleanText(raw.labelDe || raw.labelEn || raw.label || key, 80, `Log value ${key} label`),
      hintEn: cleanText(raw.hintEn, 200, `Log value ${key} hint`),
      hintDe: cleanText(raw.hintDe, 200, `Log value ${key} hint`),
      pattern,
      secret: raw.secret === undefined ? true : !!raw.secret
    };
  });
}

// Commands a user may need after the installation (e.g. reading a key from
// the logs). They are only displayed with a copy button, never executed.
function normalizePostInstallCommands(value) {
  const list = parseJsonArray(value, 'Post-install commands');
  if (list.length > 15) throw bad('An app can list at most 15 post-install commands');
  return list.map((raw, index) => {
    if (!raw || typeof raw !== 'object') throw bad(`Post-install command ${index + 1} is invalid`);
    const command = String(raw.command || '').replace(/\r\n/g, '\n').trim();
    if (!command) throw bad(`Post-install command ${index + 1}: the command is required`);
    if (command.length > 1000) throw bad(`Post-install command ${index + 1} is too long (max 1000 characters)`);
    return {
      labelEn: cleanText(raw.labelEn || raw.label || '', 120, `Post-install command ${index + 1} label`),
      labelDe: cleanText(raw.labelDe || raw.labelEn || raw.label || '', 120, `Post-install command ${index + 1} label`),
      command
    };
  });
}

const READINESS_TYPES = ['auto', 'healthcheck', 'port', 'log', 'command', 'none'];

// 1.3.140: how the portal decides that an installed app finished starting.
// "auto" uses Docker health checks, then TCP ports, then a quiet log.
function normalizeReadiness(value) {
  let raw = value;
  if (typeof raw === 'string') {
    try { raw = raw.trim() ? JSON.parse(raw) : {}; } catch (_) { throw bad('Readiness check must be a JSON object'); }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) raw = {};
  const type = String(raw.type || 'auto').trim().toLowerCase();
  if (!READINESS_TYPES.includes(type)) throw bad(`Readiness check type must be one of: ${READINESS_TYPES.join(', ')}`);
  let readinessValue = String(raw.value ?? '').replace(/\r\n/g, '\n').trim();
  if (type === 'port') {
    const port = Number(readinessValue);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw bad('Readiness check: enter a TCP or UDP port between 1 and 65535');
    readinessValue = String(port);
  } else if (type === 'log') {
    if (!readinessValue) throw bad('Readiness check: enter the log text that marks the app as ready');
    if (readinessValue.length > 200 || /\n/.test(readinessValue)) throw bad('Readiness check: the log text must be one line (max 200 characters)');
  } else if (type === 'command') {
    if (!readinessValue) throw bad('Readiness check: enter the command that exits with 0 when the app is ready');
    if (readinessValue.length > 250) throw bad('Readiness check: the command is too long (max 250 characters)');
  } else {
    readinessValue = '';
  }
  const timeoutMinutes = cleanInt(raw.timeoutMinutes, 1, 360, 'Readiness timeout', 30);
  // 1.3.142: optional log text that means the start failed (besides the built-in crash patterns).
  const failureText = String(raw.failureText ?? '').trim();
  if (failureText.length > 120 || /[\r\n]/.test(failureText)) throw bad('Readiness check: the failure text must be one line (max 120 characters)');
  return { type, value: readinessValue, timeoutMinutes, failureText };
}

// 1.5.153: Game Console. A command that runs in the app folder /opt/<slug> inside the
// container, typed by the portal into the normal console right after the login
// (e.g. "docker compose exec mc rcon-cli"). Part of the app recipe, never user input.
function normalizeGameConsole(value) {
  let raw = value;
  if (typeof raw === 'string') {
    try { raw = raw.trim() ? JSON.parse(raw) : {}; } catch (_) { throw bad('Game Console must be a JSON object'); }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) raw = {};
  const enabled = !!raw.enabled;
  const command = String(raw.command ?? '').trim();
  if (command.length > 250 || /[\r\n]/.test(command)) throw bad('Game Console: the command must be one line (max 250 characters)');
  if (enabled && !command) throw bad('Game Console: enter the command that opens the game console');
  return { enabled: enabled && !!command, command };
}

function gameConsoleFromRow(value) {
  try { return normalizeGameConsole(safeJson(value, {}) || {}); } catch (_) { return { enabled: false, command: '' }; }
}

function normalizeIcon(value) {
  const icon = String(value || '').trim();
  if (!icon) return '';
  const parsed = parseDataUrl(icon);
  if (!parsed) throw bad('The logo must be a PNG, JPEG, WebP, GIF, SVG or ICO image of at most 512 KB');
  return `data:${parsed.type};base64,${parsed.buffer.toString('base64')}`;
}

/**
 * Turn the logo input into a locally stored image. Accepts an uploaded data
 * URL, an http(s) image address (downloaded once) or nothing – then the logo
 * is discovered from the project website when one is configured.
 */
async function resolveLogoInput(body = {}, existing = null) {
  const raw = body.icon !== undefined ? body.icon : body.logoUrl;
  const websiteUrl = String(body.websiteUrl !== undefined ? body.websiteUrl : (existing?.websiteUrl || '')).trim();
  if (raw === undefined && existing?.icon) return existing.icon;
  const value = String(raw || '').trim();
  if (value.startsWith('data:')) return value;
  if (/^https?:\/\//i.test(value)) {
    try { return (await fetchLogo(value)).dataUrl; }
    catch (error) { throw bad(`The logo could not be downloaded: ${error.message}`); }
  }
  if (value) throw bad('The logo must be an uploaded image or an image URL');
  if (websiteUrl && /^https?:\/\//i.test(websiteUrl)) {
    try { return (await discoverLogo(websiteUrl)).dataUrl; }
    catch (_) { return ''; }
  }
  return '';
}

function appLogoPath(app) {
  return app?.icon ? `/app-store/logos/app/${app.id}?v=${logoHash(app.icon)}` : '';
}

function placeholdersIn(text) {
  const keys = new Set();
  String(text || '').replace(PLACEHOLDER, (_, key) => { keys.add(key); return ''; });
  return keys;
}

function assertKnownPlaceholders(texts, variables, ports) {
  const known = new Set([...RESERVED_KEYS, ...variables.map((item) => item.key)]);
  ports.forEach((port) => { known.add(`URL_${port.key}`); known.add(`HOST_${port.key}`); known.add(`PUBLIC_PORT_${port.key}`); });
  for (const [label, text] of texts) {
    for (const key of placeholdersIn(text)) {
      if (!known.has(key)) throw bad(`${label} uses the unknown placeholder {{${key}}}`);
    }
  }
}

// File manager root: a path relative to the app directory (/opt/<slug>) or an
// absolute path inside the container. No "..", no shell metacharacters.
function normalizeFileManagerPath(value) {
  const raw = String(value || '').trim().replace(/\/+/g, '/');
  if (!raw || raw === '.' || raw === './') return '';
  if (raw.length > 200) throw bad('File manager path is too long (max 200 characters)');
  if (!/^[A-Za-z0-9._\/-]+$/.test(raw)) throw bad('File manager path may only contain letters, numbers, ".", "_", "-" and "/"');
  const parts = raw.split('/').filter((part) => part && part !== '.');
  if (parts.some((part) => part === '..')) throw bad('File manager path must not contain ".."');
  if (raw.startsWith('/') && !parts.length) throw bad('The container root "/" cannot be used as file manager path');
  return (raw.startsWith('/') ? '/' : '') + parts.join('/');
}

function normalizeAppInput(body = {}, existing = null) {
  const pick = (key, fallback) => (body[key] === undefined ? fallback : body[key]);
  const slug = String(pick('slug', existing?.slug || '')).trim().toLowerCase();
  if (!SLUG_PATTERN.test(slug)) throw bad('Slug must use lowercase letters, numbers and hyphens (max 40)');
  const composeYaml = String(pick('composeYaml', existing?.composeYaml || '')).replace(/\r\n/g, '\n');
  if (!composeYaml.trim()) throw bad('Docker Compose file is required');
  if (Buffer.byteLength(composeYaml) > MAX_COMPOSE_BYTES) throw bad('Docker Compose file is too large (max 64 KB)');
  if (/\t/.test(composeYaml)) throw bad('Docker Compose file must use spaces for indentation, not tabs');
  if (!/^services\s*:/m.test(composeYaml)) throw bad('Docker Compose file must contain a top-level services: section');
  const envTemplate = String(pick('envTemplate', existing?.envTemplate || '')).replace(/\r\n/g, '\n');
  if (Buffer.byteLength(envTemplate) > MAX_ENV_BYTES) throw bad('.env template is too large (max 16 KB)');
  envTemplate.split('\n').forEach((line, index) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return;
    if (!/^[A-Za-z_][A-Za-z0-9_]*=/.test(trimmed)) throw bad(`.env template line ${index + 1} must look like KEY=value`);
  });
  const variables = normalizeVariables(pick('variables', existing?.variables || []));
  const ports = normalizePorts(pick('ports', existing?.ports || []));
  const credentials = normalizeCredentials(pick('credentials', existing?.credentials || []));
  const outputs = normalizeOutputs(pick('outputs', existing?.outputs || []), variables);
  const postInstallEn = cleanText(pick('postInstallEn', existing?.postInstallEn || ''), 4000, 'Post-install notes (EN)', { multiline: true });
  const postInstallDe = cleanText(pick('postInstallDe', existing?.postInstallDe || ''), 4000, 'Post-install notes (DE)', { multiline: true });
  const postInstallCommands = normalizePostInstallCommands(pick('postInstallCommands', existing?.postInstallCommands || []));
  const readiness = normalizeReadiness(pick('readiness', existing?.readiness || {}));
  const gameConsole = normalizeGameConsole(pick('gameConsole', existing?.gameConsole || {}));
  const builtinOnly = variables.filter(() => false);
  assertKnownPlaceholders([
    ['Post-install notes', `${postInstallEn}\n${postInstallDe}`],
    ...postInstallCommands.map((item, index) => [`Post-install command ${index + 1}`, item.command])
  ], builtinOnly, ports);
  assertKnownPlaceholders([
    ['Docker Compose file', composeYaml],
    ['.env template', envTemplate],
    ...credentials.flatMap((item, index) => [[`Credential ${index + 1}`, `${item.username} ${item.secret} ${item.url} ${item.notes}`]])
  ], variables, ports);

  const minCores = cleanInt(pick('minCores', existing?.minCores), 1, 64, 'Minimum CPU cores', 1);
  const minMemoryMb = cleanInt(pick('minMemoryMb', existing?.minMemoryMb), 1024, 262144, 'Minimum RAM', 1024);
  const minDiskGb = cleanInt(pick('minDiskGb', existing?.minDiskGb), 4, 128, 'Minimum disk', 8);
  if (minMemoryMb % 1024 !== 0) throw bad('Minimum RAM must be a whole GB');
  const defaultCores = cleanInt(pick('defaultCores', existing?.defaultCores), minCores, 64, 'Default CPU cores', minCores);
  const defaultMemoryMb = cleanInt(pick('defaultMemoryMb', existing?.defaultMemoryMb), minMemoryMb, 262144, 'Default RAM', minMemoryMb);
  const defaultDiskGb = cleanInt(pick('defaultDiskGb', existing?.defaultDiskGb), minDiskGb, 128, 'Default disk', minDiskGb);
  if (defaultMemoryMb % 1024 !== 0) throw bad('Default RAM must be a whole GB');

  const groupIds = parseJsonArray(pick('groupIds', existing?.groupIds || []), 'Groups')
    .map(Number).filter((id) => Number.isSafeInteger(id) && id > 0).slice(0, 200);
  const websiteUrl = cleanText(pick('websiteUrl', existing?.websiteUrl || ''), 300, 'Website');
  if (websiteUrl && !/^https?:\/\/[^\s"'<>]+$/i.test(websiteUrl)) throw bad('Website must be an http(s) URL');

  const icon = normalizeIcon(pick('icon', existing?.icon || ''));
  const fileManagerEnabled = body.fileManagerEnabled === undefined ? !!existing?.fileManagerEnabled : !!body.fileManagerEnabled;
  const fileManagerPath = normalizeFileManagerPath(pick('fileManagerPath', existing?.fileManagerPath || ''));
  const enabled = body.enabled === undefined ? !!existing?.enabled : !!body.enabled;
  const verified = body.verified === undefined ? !!existing?.verified : !!body.verified;
  if (enabled && !icon) throw bad('An app needs a logo before it can be enabled. Upload one, enter an image URL or set the project website so the logo can be loaded automatically.');
  return {
    slug,
    name: cleanText(pick('name', existing?.name), 80, 'Name', { required: true }),
    category: cleanText(pick('category', existing?.category || ''), 40, 'Category'),
    icon,
    summaryEn: cleanText(pick('summaryEn', existing?.summaryEn || ''), 200, 'Short description (EN)'),
    summaryDe: cleanText(pick('summaryDe', existing?.summaryDe || ''), 200, 'Short description (DE)'),
    descriptionEn: cleanText(pick('descriptionEn', existing?.descriptionEn || ''), 8000, 'Description (EN)', { multiline: true }),
    descriptionDe: cleanText(pick('descriptionDe', existing?.descriptionDe || ''), 8000, 'Description (DE)', { multiline: true }),
    websiteUrl,
    installerType: 'docker-compose',
    composeYaml,
    envTemplate,
    variables,
    ports,
    credentials,
    outputs,
    postInstallEn,
    postInstallDe,
    postInstallCommands,
    readiness,
    gameConsole,
    minCores, minMemoryMb, minDiskGb, defaultCores, defaultMemoryMb, defaultDiskGb,
    groupIds,
    enabled,
    verified,
    fileManagerEnabled,
    fileManagerPath,
    sortOrder: cleanInt(pick('sortOrder', existing?.sortOrder), 0, 100000, 'Sort order', 100)
  };
}

/**
 * Container images used by a recipe, with a link to the image's registry
 * page so users can see exactly what is deployed.
 */
function imageRegistryUrl(reference) {
  const withoutDigest = reference.split('@')[0];
  const lastSlash = withoutDigest.lastIndexOf('/');
  const colon = withoutDigest.indexOf(':', lastSlash + 1);
  const name = colon >= 0 ? withoutDigest.slice(0, colon) : withoutDigest;
  const parts = name.split('/');
  const hasRegistry = parts.length > 1 && (/[.:]/.test(parts[0]) || parts[0] === 'localhost');
  const registry = hasRegistry ? parts[0].toLowerCase() : 'docker.io';
  const path = (hasRegistry ? parts.slice(1) : parts).join('/');
  if (!path || !/^[a-z0-9._/-]+$/i.test(path)) return '';
  if (['docker.io', 'index.docker.io', 'registry-1.docker.io'].includes(registry)) {
    const clean = path.replace(/^library\//, '');
    return clean.includes('/') ? `https://hub.docker.com/r/${clean}` : `https://hub.docker.com/_/${clean}`;
  }
  if (registry === 'lscr.io') return `https://hub.docker.com/r/${path}`;
  if (registry === 'quay.io') return `https://quay.io/repository/${path}`;
  if (registry === 'registry.gitlab.com') return `https://gitlab.com/${path.split('/').slice(0, 2).join('/')}/container_registry`;
  if (registry === 'mcr.microsoft.com') return `https://mcr.microsoft.com/artifact/mar/${path}`;
  if (registry === 'localhost' || /^\d+\.\d+\.\d+\.\d+(:\d+)?$/.test(registry)) return '';
  return `https://${registry}/${path}`;
}

// 1.3.159: {{VAR}} in an image reference (e.g. crafty-4:{{VERSION}}) is shown
// with the installation's value or the variable's default – never as raw text.
function imageValues(variables = [], values = {}) {
  const out = {};
  for (const variable of Array.isArray(variables) ? variables : []) {
    if (!variable?.key || ['secret', 'password'].includes(variable.type)) continue;
    const value = values?.[variable.key] !== undefined && String(values[variable.key]) !== '' ? values[variable.key] : variable.default;
    if (value !== undefined && String(value) !== '') out[variable.key] = String(value);
  }
  return out;
}

function extractImages(composeYaml, variables = [], values = {}) {
  const images = [];
  const seen = new Set();
  const known = imageValues(variables, values);
  for (const match of String(composeYaml || '').matchAll(/^\s*image\s*:\s*["']?([^"'\s#]+)["']?/gm)) {
    const reference = match[1].trim().replace(/\{\{\s*([A-Z][A-Z0-9_]*)\s*\}\}/g, (raw, key) => (known[key] !== undefined ? known[key] : raw));
    if (!reference || seen.has(reference)) continue;
    seen.add(reference);
    const dynamic = /\{\{|\$\{/.test(reference);
    const lastSlash = reference.lastIndexOf('/');
    const at = reference.indexOf('@');
    const colon = reference.indexOf(':', lastSlash + 1);
    const tag = at >= 0 ? reference.slice(at + 1) : (colon >= 0 ? reference.slice(colon + 1) : 'latest');
    const name = at >= 0 ? reference.slice(0, at) : (colon >= 0 ? reference.slice(0, colon) : reference);
    const nameDynamic = /\{\{|\$\{/.test(name);
    const tagDynamic = /\{\{|\$\{/.test(tag);
    images.push({ image: reference, name, tag: tagDynamic ? '' : tag, tagDynamic, url: dynamic && nameDynamic ? '' : imageRegistryUrl(dynamic ? name : reference) });
  }
  return images.slice(0, 20);
}

function safeJson(value, fallback) {
  try { return JSON.parse(value); } catch (_) { return fallback; }
}

function appFromRow(row, { includeIcon = true } = {}) {
  if (!row) return null;
  const logoPath = row.icon ? `/app-store/logos/app/${row.id}?v=${logoHash(row.icon)}` : '';
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    category: row.category || '',
    ...(includeIcon ? { icon: row.icon || '' } : {}),
    hasLogo: !!row.icon,
    logoUrl: logoPath,
    summaryEn: row.summary_en || '',
    summaryDe: row.summary_de || '',
    descriptionEn: row.description_en || '',
    descriptionDe: row.description_de || '',
    websiteUrl: row.website_url || '',
    installerType: row.installer_type || 'docker-compose',
    composeYaml: row.compose_yaml || '',
    envTemplate: row.env_template || '',
    variables: safeJson(row.variables_json, []),
    ports: safeJson(row.ports_json, []),
    credentials: safeJson(row.credentials_json, []),
    outputs: safeJson(row.outputs_json, []),
    postInstallEn: row.post_install_en || '',
    postInstallDe: row.post_install_de || '',
    postInstallCommands: safeJson(row.post_install_commands_json, []) || [],
    readiness: (() => { try { return normalizeReadiness(safeJson(row.readiness_json, {}) || {}); } catch (_) { return { type: 'auto', value: '', timeoutMinutes: 30 }; } })(),
    gameConsole: gameConsoleFromRow(row.game_console_json),
    minCores: row.min_cores,
    minMemoryMb: row.min_memory_mb,
    minDiskGb: row.min_disk_gb,
    defaultCores: row.default_cores,
    defaultMemoryMb: row.default_memory_mb,
    defaultDiskGb: row.default_disk_gb,
    groupIds: safeJson(row.group_ids_json, []),
    images: extractImages(row.compose_yaml, safeJson(row.variables_json, [])),
    enabled: Number(row.enabled) === 1,
    verified: Number(row.verified || 0) === 1,
    featured: Number(row.featured || 0) === 1, // 1.5.158
    fileManagerEnabled: Number(row.file_manager_enabled || 0) === 1,
    fileManagerPath: row.file_manager_path || '',
    sortOrder: row.sort_order,
    revision: row.revision,
    sourceId: row.source_id || null,
    sourceName: row.source_name || '',
    sourceSlug: row.source_slug || '',
    sourceRevision: row.source_revision || null,
    deploymentCount: row.deployment_count === undefined ? undefined : Number(row.deployment_count || 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

/* ------------------------------------------------------------ CATALOG CRUD */

async function listApps({ includeIcon = false } = {}) {
  const rows = await all(`SELECT a.*, (SELECT COUNT(*) FROM app_store_deployments d WHERE d.app_id = a.id AND d.resource_id IS NOT NULL) AS deployment_count
      , s.name AS source_name
    FROM app_store_apps a LEFT JOIN app_store_sources s ON s.id = a.source_id ORDER BY a.sort_order ASC, LOWER(a.name) ASC`);
  return rows.map((row) => appFromRow(row, { includeIcon }));
}

async function getApp(id) {
  const appId = Number(id);
  if (!Number.isSafeInteger(appId) || appId <= 0) throw bad('App ID is invalid');
  const app = appFromRow(await get('SELECT a.*, s.name AS source_name FROM app_store_apps a LEFT JOIN app_store_sources s ON s.id = a.source_id WHERE a.id = ?', [appId]));
  if (!app) throw new AppError('App not found', HTTP_STATUS.NOT_FOUND);
  return app;
}

async function assertSlugFree(slug, ignoreId = null) {
  const row = await get('SELECT id FROM app_store_apps WHERE slug = ? AND (? IS NULL OR id != ?)', [slug, ignoreId, ignoreId]);
  if (row) throw new AppError('Another app already uses this slug', HTTP_STATUS.CONFLICT);
}

async function createApp(body) {
  const app = normalizeAppInput({ ...body, icon: await resolveLogoInput(body) });
  await assertSlugFree(app.slug);
  const result = await run(`INSERT INTO app_store_apps
    (slug, name, category, icon, summary_en, summary_de, description_en, description_de, website_url, installer_type,
     compose_yaml, env_template, variables_json, ports_json, credentials_json, post_install_en, post_install_de,
     min_cores, min_memory_mb, min_disk_gb, default_cores, default_memory_mb, default_disk_gb, group_ids_json, enabled, sort_order, outputs_json, post_install_commands_json, verified,
     file_manager_enabled, file_manager_path, readiness_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
    app.slug, app.name, app.category, app.icon, app.summaryEn, app.summaryDe, app.descriptionEn, app.descriptionDe, app.websiteUrl, app.installerType,
    app.composeYaml, app.envTemplate, JSON.stringify(app.variables), JSON.stringify(app.ports), JSON.stringify(app.credentials), app.postInstallEn, app.postInstallDe,
    app.minCores, app.minMemoryMb, app.minDiskGb, app.defaultCores, app.defaultMemoryMb, app.defaultDiskGb, JSON.stringify(app.groupIds), app.enabled ? 1 : 0, app.sortOrder,
    JSON.stringify(app.outputs), JSON.stringify(app.postInstallCommands), app.verified ? 1 : 0,
    app.fileManagerEnabled ? 1 : 0, app.fileManagerPath, JSON.stringify(app.readiness)
  ]);
  await run('UPDATE app_store_apps SET game_console_json = ? WHERE id = ?', [JSON.stringify(app.gameConsole), result.lastID]);
  return getApp(result.lastID);
}

async function updateApp(id, body) {
  const existing = await getApp(id);
  // 1.5.105: an app from an App Store Server keeps its recipe; only local settings change.
  if (existing.sourceId) {
    const pick = (key) => (body[key] === undefined ? existing[key] : body[key]);
    const local = normalizeAppInput({ ...existing, enabled: !!pick('enabled'), groupIds: pick('groupIds'), sortOrder: pick('sortOrder'), verified: !!pick('verified'),
      fileManagerEnabled: !!pick('fileManagerEnabled'), fileManagerPath: pick('fileManagerPath') }, existing);
    await run(`UPDATE app_store_apps SET group_ids_json = ?, enabled = ?, sort_order = ?, verified = ?, file_manager_enabled = ?, file_manager_path = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
      [JSON.stringify(local.groupIds), local.enabled ? 1 : 0, local.sortOrder, local.verified ? 1 : 0, local.fileManagerEnabled ? 1 : 0, local.fileManagerPath, existing.id]);
    return getApp(existing.id);
  }
  const app = normalizeAppInput({ ...body, icon: await resolveLogoInput(body, existing) }, existing);
  await assertSlugFree(app.slug, existing.id);
  await run(`UPDATE app_store_apps SET
    slug = ?, name = ?, category = ?, icon = ?, summary_en = ?, summary_de = ?, description_en = ?, description_de = ?, website_url = ?,
    compose_yaml = ?, env_template = ?, variables_json = ?, ports_json = ?, credentials_json = ?, post_install_en = ?, post_install_de = ?,
    min_cores = ?, min_memory_mb = ?, min_disk_gb = ?, default_cores = ?, default_memory_mb = ?, default_disk_gb = ?,
    group_ids_json = ?, enabled = ?, sort_order = ?, outputs_json = ?, post_install_commands_json = ?, verified = ?,
    file_manager_enabled = ?, file_manager_path = ?, readiness_json = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?`, [
    app.slug, app.name, app.category, app.icon, app.summaryEn, app.summaryDe, app.descriptionEn, app.descriptionDe, app.websiteUrl,
    app.composeYaml, app.envTemplate, JSON.stringify(app.variables), JSON.stringify(app.ports), JSON.stringify(app.credentials), app.postInstallEn, app.postInstallDe,
    app.minCores, app.minMemoryMb, app.minDiskGb, app.defaultCores, app.defaultMemoryMb, app.defaultDiskGb,
    JSON.stringify(app.groupIds), app.enabled ? 1 : 0, app.sortOrder, JSON.stringify(app.outputs), JSON.stringify(app.postInstallCommands), app.verified ? 1 : 0,
    app.fileManagerEnabled ? 1 : 0, app.fileManagerPath, JSON.stringify(app.readiness), existing.id
  ]);
  await run('UPDATE app_store_apps SET game_console_json = ? WHERE id = ?', [JSON.stringify(app.gameConsole), existing.id]);
  return getApp(existing.id);
}

async function setAppEnabled(id, enabled) {
  const existing = await getApp(id);
  if (enabled && !existing.icon) throw bad('An app needs a logo before it can be enabled');
  await run('UPDATE app_store_apps SET enabled = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [enabled ? 1 : 0, existing.id]);
  return getApp(existing.id);
}

// 1.3.98: single-field changes (Hermes permissions appsFileManager / appsVerify).
// They do not bump the recipe revision, so installations get no update prompt.
async function setAppFileManager(id, { enabled, path } = {}) {
  const existing = await getApp(id);
  const nextEnabled = enabled === undefined ? !!existing.fileManagerEnabled : !!enabled;
  const nextPath = path === undefined ? (existing.fileManagerPath || '') : normalizeFileManagerPath(path);
  await run('UPDATE app_store_apps SET file_manager_enabled = ?, file_manager_path = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [nextEnabled ? 1 : 0, nextPath, existing.id]);
  return getApp(existing.id);
}

// 1.5.158: highlight of the App Store; saved right away, no new revision (no update prompt for installations)
async function setAppFeatured(id, featured) {
  const existing = await getApp(id);
  await run('UPDATE app_store_apps SET featured = ? WHERE id = ?', [featured ? 1 : 0, existing.id]);
  return getApp(existing.id);
}

async function setAppVerified(id, verified) {
  const existing = await getApp(id);
  await run('UPDATE app_store_apps SET verified = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [verified ? 1 : 0, existing.id]);
  return getApp(existing.id);
}

async function deleteApp(id) {
  const existing = await getApp(id);
  const active = await get(`SELECT COUNT(*) AS count FROM app_store_deployments WHERE app_id = ? AND status IN (${ACTIVE_STATUSES.map(() => '?').join(',')})`, [existing.id, ...ACTIVE_STATUSES]);
  if (Number(active?.count || 0) > 0) throw new AppError('This app is currently being installed; delete it after the installation finished', HTTP_STATUS.CONFLICT);
  await require('./appScreenshotService').removeAllPictures(existing.id); // 1.5.158
  await run('DELETE FROM app_store_apps WHERE id = ?', [existing.id]);
  return existing;
}

/* ------------------------------------------------------- USER AVAILABILITY */

async function userGroupIds(userId) {
  return (await all('SELECT group_id FROM user_groups WHERE user_id = ?', [userId])).map((row) => Number(row.group_id));
}

function appVisibleForGroups(app, groups) {
  if (!app.enabled) return false;
  if (!Array.isArray(app.groupIds) || !app.groupIds.length) return true;
  return app.groupIds.some((id) => groups.includes(Number(id)));
}

async function eligibleClusters(settings) {
  if (!settings.clusterIds.length) return [];
  const rows = await all(`SELECT * FROM proxmox_clusters WHERE allow_provisioning = 1 AND id IN (${settings.clusterIds.map(() => '?').join(',')}) ORDER BY name`, settings.clusterIds);
  const vmidOptional = await require('./lxcCustomOptions').personalUpc(); // 1.5.147: next free ID in "Only for me" (UPC)
  return rows.map((cluster) => {
    let unavailableReason = '';
    if (!vmidOptional && (cluster.vmid_min === null || cluster.vmid_max === null)) unavailableReason = 'Self-service VMID limits are not configured';
    else if (!cluster.ip_start || !cluster.ip_end || !cluster.gateway) unavailableReason = 'Self-service network range is not configured';
    return {
      row: cluster,
      clusterId: cluster.id,
      clusterName: cluster.name,
      maxCores: Math.max(Number(cluster.max_cores || 2), 1),
      maxMemoryMb: Math.max(Math.floor(Number(cluster.max_memory_mb || 2048) / 1024) * 1024, 1024),
      maxDiskGb: Math.min(Number(cluster.max_disk_gb || 20), 128),
      available: !unavailableReason,
      unavailableReason
    };
  });
}

async function getUserAvailability(userId) {
  const settings = await getAppStoreSettings();
  if (!settings.enabled) return { enabled: false };
  const clusters = (await eligibleClusters(settings)).filter((item) => item.available);
  if (!clusters.length) return { enabled: false };
  const groups = await userGroupIds(userId);
  const apps = (await listApps()).filter((app) => appVisibleForGroups(app, groups));
  // 1.3.162: custom apps (own Docker Compose files) keep "Apps" available
  // even without catalog apps.
  return { enabled: apps.length > 0 || settings.customApps, catalog: apps.length > 0, customApps: !!settings.customApps };
}

async function assertUserAppStoreEnabled(userId) {
  const availability = await getUserAvailability(userId);
  if (!availability.enabled) throw new AppError('Not found', HTTP_STATUS.NOT_FOUND);
}

function publicVariable(variable, app = null) {
  if (variable.type === 'secret') return null;
  const { key, type, labelEn, labelDe, hintEn, hintDe, required, min, max, options } = variable;
  return {
    key, type, labelEn, labelDe, hintEn, hintDe, required, min, max, options, default: variable.default,
    // 1.3.154: a password from a third party (no length rule, no generator).
    ...(type === 'password' && externalPasswordAllowed(app, key) ? { external: true } : {}),
    // Credentials issued by someone else (mail host, API provider) are never generated.
    ...(type === 'password' && (externalPasswordAllowed(app, key) || /SMTP|MAIL|IMAP|POP3|API|TOKEN|LICEN[CS]E|OAUTH|CLIENT_SECRET/i.test(`${key} ${labelEn || ''}`)) ? { noGenerate: true } : {})
  };
}

function publicApp(app, clusters) {
  const fitting = clusters.filter((cluster) => cluster.available
    && cluster.maxCores >= app.minCores && cluster.maxMemoryMb >= app.minMemoryMb && cluster.maxDiskGb >= app.minDiskGb)
    .map((cluster) => ({
      clusterId: cluster.clusterId,
      clusterName: cluster.clusterName,
      maxCores: cluster.maxCores,
      maxMemoryMb: cluster.maxMemoryMb,
      maxDiskGb: cluster.maxDiskGb
    }));
  return {
    id: app.id,
    slug: app.slug,
    name: app.name,
    category: app.category,
    logoUrl: app.logoUrl,
    summaryEn: app.summaryEn,
    summaryDe: app.summaryDe,
    descriptionEn: app.descriptionEn,
    descriptionDe: app.descriptionDe,
    websiteUrl: app.websiteUrl,
    verified: !!app.verified,
    featured: !!app.featured,
    sourceId: app.sourceId || null,
    sourceName: app.sourceName || '',
    variables: app.variables.map((variable) => publicVariable(variable, app)).filter(Boolean),
    ports: app.ports.map(({ key, name, protocol, targetPort, publish }) => ({ key, name, protocol, targetPort, publish })),
    images: app.images || [],
    postInstallEn: app.postInstallEn || '',
    postInstallDe: app.postInstallDe || '',
    postInstallCommands: app.postInstallCommands || [],
    minCores: app.minCores,
    minMemoryMb: app.minMemoryMb,
    minDiskGb: app.minDiskGb,
    defaultCores: app.defaultCores,
    defaultMemoryMb: app.defaultMemoryMb,
    defaultDiskGb: app.defaultDiskGb,
    clusters: fitting,
    available: fitting.length > 0
  };
}

async function getUserCatalog(userId) {
  await assertUserAppStoreEnabled(userId);
  const settings = await getAppStoreSettings();
  const clusters = await eligibleClusters(settings);
  const groups = await userGroupIds(userId);
  // 1.5.158: pictures of the apps for the new catalog (empty list when APP_STORE_PICTURES=0)
  const pictures = await require('./appScreenshotService').picturesByApp();
  const apps = (await listApps()).filter((app) => appVisibleForGroups(app, groups))
    .map((app) => ({ ...publicApp(app, clusters), screenshots: pictures.get(Number(app.id)) || [], updatedAt: app.updatedAt, fileManager: !!app.fileManagerEnabled }));
  // 1.5.158: APP_STORE_SHOWCASE=0 shows the catalog as plain grid like up to 1.5.157
  const showcase = !['0', 'false', 'off', 'no'].includes(String(process.env.APP_STORE_SHOWCASE ?? '1').trim().toLowerCase());
  return { apps, layout: showcase ? 'showcase' : 'grid' };
}

/* ----------------------------------------------------------- VALUE HANDLING */

// Format and length of a generated secret. Recipes saved before 1.3.157 have no
// format; Outline's SECRET_KEY/UTILS_SECRET must be 64 hex characters.
function secretSpec(variable, recipe = null) {
  let format = SECRET_FORMATS.includes(variable.format) ? variable.format : 'alnum';
  let length = Number(variable.length) || 24;
  if (format === 'alnum' && ['SECRET_KEY', 'UTILS_SECRET'].includes(variable.key)
    && /outlinewiki\/outline|getoutline\.com\/outline/i.test(String(recipe?.composeYaml || ''))) {
    format = 'hex'; length = 64;
  }
  return { format, length };
}

function secretMatchesSpec(value, spec) {
  const text = String(value ?? '');
  if (!text) return false;
  if (spec.format === 'hex') return text.length === spec.length && /^[0-9a-f]+$/i.test(text);
  if (spec.format === 'base64') return /^[A-Za-z0-9+/]+=*$/.test(text);
  return true;
}

function generateSecretFor(variable, recipe = null) {
  const spec = secretSpec(variable, recipe);
  if (spec.format === 'hex') return crypto.randomBytes(Math.ceil(spec.length / 2)).toString('hex').slice(0, spec.length);
  if (spec.format === 'base64') return crypto.randomBytes(Math.max(16, Math.floor(spec.length * 3 / 4))).toString('base64');
  return generateSecret(spec.length);
}

function generateSecret(length) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(length * 2);
  let out = '';
  for (let i = 0; i < bytes.length && out.length < length; i += 1) {
    if (bytes[i] < 256 - (256 % alphabet.length)) out += alphabet[bytes[i] % alphabet.length];
  }
  return out.length === length ? out : generateSecret(length);
}

function resolveUserValues(app, input = {}) {
  const values = {};
  for (const variable of app.variables) {
    if (variable.type === 'secret') {
      values[variable.key] = generateSecretFor(variable, app);
      continue;
    }
    const raw = input[variable.key];
    let value = raw === undefined || raw === null ? '' : String(raw).trim();
    if (!value && variable.default !== undefined) value = String(variable.default);
    if (!value) {
      if (variable.required) throw bad(`${variable.labelEn || variable.key} is required`);
      values[variable.key] = '';
      continue;
    }
    if (variable.type === 'email' && !EMAIL_VALUE.test(value)) throw bad(`${variable.labelEn} must be a valid email address`);
    if (variable.type === 'password' && !passwordAllowed(app, variable, value)) throw bad(passwordRuleMessage(app, variable));
    if (variable.type === 'number') {
      const number = Number(value);
      if (!Number.isInteger(number) || number < variable.min || number > variable.max) throw bad(`${variable.labelEn} must be between ${variable.min} and ${variable.max}`);
      value = String(number);
    }
    if (variable.type === 'select' && !variable.options.includes(value)) throw bad(`${variable.labelEn} has an invalid selection`);
    if (['text', 'select'].includes(variable.type) && !TEXT_VALUE.test(value)) throw bad(`${variable.labelEn} contains unsupported characters`);
    values[variable.key] = value;
  }
  return values;
}

function render(template, values) {
  return String(template || '').replace(PLACEHOLDER, (_, key) => (values[key] === undefined ? '' : String(values[key])));
}

/* ---------------------------------------------------------- BASE TEMPLATES */

function debianTemplatePattern(version) {
  return new RegExp(`^debian-${version}-standard_[0-9][0-9.+~-]*_amd64\\.tar\\.(zst|gz|xz)$`);
}

function sortTemplateNames(names) {
  return [...names].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

/**
 * Make sure the portal-managed Debian base image exists on the given node's
 * template storage and return its volid. Downloads it from the Proxmox
 * appliance index when missing (requires Datastore.AllocateTemplate).
 */
async function ensureAppBaseTemplate(cluster, apiToken, node, version, onDownload = null) {
  const storage = cluster.template_storage || 'local';
  const client = createProxmoxClient(cluster.url, apiToken, 120000);
  const pattern = debianTemplatePattern(version);
  const listStored = async () => {
    const response = await client.get(`/api2/json/nodes/${encodeURIComponent(node)}/storage/${encodeURIComponent(storage)}/content`, { params: { content: 'vztmpl' } });
    if (response.status < 200 || response.status >= 300) throw new Error(`Template storage ${storage} on ${node} could not be read (HTTP ${response.status})`);
    return (response.data?.data || []).map((item) => String(item.volid || '')).filter((volid) => pattern.test(volid.split('/').pop()));
  };
  const stored = await listStored();
  if (stored.length) return sortTemplateNames(stored).pop();

  const index = await client.get(`/api2/json/nodes/${encodeURIComponent(node)}/aplinfo`);
  if (index.status < 200 || index.status >= 300) throw new Error(`Proxmox appliance index on ${node} could not be read (HTTP ${index.status})`);
  const candidates = (index.data?.data || []).map((item) => String(item.template || '')).filter((name) => pattern.test(name));
  if (!candidates.length) throw new Error(`Debian ${version} is not offered by the Proxmox appliance index on ${node}; run "pveam update" on the node or choose another Debian version`);
  const template = sortTemplateNames(candidates).pop();
  if (typeof onDownload === 'function') await onDownload(template, storage);
  const download = await client.post(`/api2/json/nodes/${encodeURIComponent(node)}/aplinfo`, { storage, template });
  if (download.status < 200 || download.status >= 300) {
    const detail = download.data?.errors ? JSON.stringify(download.data.errors) : (download.data?.message || download.statusText || '');
    throw new Error(`Debian base image could not be downloaded on ${node} (HTTP ${download.status}${detail ? `: ${detail}` : ''}). The Proxmox token needs Datastore.AllocateTemplate on storage ${storage}.`);
  }
  await waitForProxmoxTask(client, node, download.data?.data || '', 900000);
  const after = await listStored();
  if (!after.length) throw new Error(`Debian base image download on ${node} finished but the template is not visible on storage ${storage}`);
  return sortTemplateNames(after).pop();
}

let baseImageState = { running: false, startedAt: null, finishedAt: null, debianVersion: null, results: [] };

function getBaseImageState() {
  return { ...baseImageState, results: [...baseImageState.results] };
}

// Runs in the background: template downloads regularly take longer than the
// reverse-proxy request timeout. The admin UI polls getBaseImageState().
function startBaseImagePreparation() {
  if (baseImageState.running) return getBaseImageState();
  baseImageState = { running: true, startedAt: new Date().toISOString(), finishedAt: null, debianVersion: null, results: [] };
  setImmediate(async () => {
    try {
      const outcome = await prepareBaseImages((item) => { baseImageState.results.push(item); });
      baseImageState.debianVersion = outcome.debianVersion;
    } catch (error) {
      baseImageState.results.push({ clusterId: null, clusterName: '', node: '', ok: false, message: String(error.message || error).slice(0, 500) });
    } finally {
      baseImageState.running = false;
      baseImageState.finishedAt = new Date().toISOString();
    }
  });
  return getBaseImageState();
}

async function prepareBaseImages(onResult = () => {}) {
  const settings = await getAppStoreSettings();
  const clusters = await eligibleClusters(settings);
  const results = [];
  if (!clusters.length) {
    const item = { clusterId: null, clusterName: '', node: '', ok: false, message: 'No App Store cluster with Self-service enabled is selected' };
    results.push(item); onResult(item);
  }
  for (const cluster of clusters) {
    const apiToken = decrypt(cluster.row.api_token);
    let nodes = [];
    try { nodes = await getOnlineNodes(cluster.row.url, apiToken); }
    catch (error) { const item = { clusterId: cluster.clusterId, clusterName: cluster.clusterName, node: '', ok: false, message: error.message }; results.push(item); onResult(item); continue; }
    for (const node of nodes) {
      try {
        const volid = await ensureAppBaseTemplate(cluster.row, apiToken, node.node, settings.debianVersion);
        const item = { clusterId: cluster.clusterId, clusterName: cluster.clusterName, node: node.node, ok: true, message: volid };
        results.push(item); onResult(item);
      } catch (error) {
        const item = { clusterId: cluster.clusterId, clusterName: cluster.clusterName, node: node.node, ok: false, message: String(error.message || error).slice(0, 500) };
        results.push(item); onResult(item);
      }
    }
  }
  return { debianVersion: settings.debianVersion, results };
}

/* ---------------------------------------------------------------- DEPLOYING */

async function addDeploymentEvent(deploymentId, phase, messageEn, messageDe, technical = '', level = 'info', progress = null, status = null) {
  await run(`INSERT INTO app_store_deployment_events (deployment_id, level, phase, message_en, message_de, technical_message)
    VALUES (?, ?, ?, ?, ?, ?)`, [deploymentId, level, phase, messageEn, messageDe, String(technical || '').slice(0, 4000)]);
  const sets = ['phase = ?', 'updated_at = CURRENT_TIMESTAMP'];
  const params = [phase];
  if (progress !== null) { sets.push('progress = ?'); params.push(progress); }
  // A cancelled installation keeps "cancelling" until the rollback is done.
  if (status && !(cancelRequested.has(Number(deploymentId)) && status !== 'cancelling')) { sets.push('status = ?'); params.push(status); }
  if (level === 'warning') sets.push('warnings = warnings + 1');
  params.push(deploymentId);
  await run(`UPDATE app_store_deployments SET ${sets.join(', ')} WHERE id = ?`, params);
}

async function failDeployment(deploymentId, message, technical = '') {
  // A cancelled installation stays cancelled (late errors of the old run).
  const current = await get('SELECT status FROM app_store_deployments WHERE id = ?', [deploymentId]);
  if (current && current.status === 'cancelled') return;
  const clean = String(message || 'Installation failed').slice(0, 800);
  await run(`INSERT INTO app_store_deployment_events (deployment_id, level, phase, message_en, message_de, technical_message)
    VALUES (?, 'error', 'failed', ?, ?, ?)`, [deploymentId, `Installation failed: ${clean}`, `Installation fehlgeschlagen: ${clean}`, String(technical || '').slice(0, 4000)]);
  await run(`UPDATE app_store_deployments SET status = 'failed', phase = 'failed', error_message = ?, finished_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [clean, deploymentId]);
}

// 1.3.142: refuse an app right away when no node has enough RAM that is not
// already allocated to running servers (same rule as the placement later).
async function assertClusterRamForApp(cluster, memoryMb) {
  let nodes;
  try { nodes = await getOnlineNodes(cluster.row.url, decrypt(cluster.row.api_token)); }
  catch (_) { return; } // Placement checks again; never block on a temporary API error.
  if (!nodes.length) return;
  const { rankProvisioningNodes } = require('./provisioningJobService');
  const ranked = rankProvisioningNodes(nodes, memoryMb, { appJob: true });
  if (ranked.some((node) => node.fitsMemory)) return;
  const best = Math.max(0, ...ranked.map((node) => Math.floor(Number(node.freeCommitted || 0) / (1024 ** 3))));
  throw new AppError(`Not enough free RAM on this cluster: the app needs ${Math.round(memoryMb / 1024)} GB, but at most ${best} GB per node is still unallocated. Choose less RAM, stop another server or ask the administrator.`, HTTP_STATUS.CONFLICT);
}

// 1.5.147: CT ID chosen for an app in "Only for me" (UPC); empty = next free ID. A taken ID is refused right away.
async function chosenAppVmid(cluster, vmid) {
  const raw = String(vmid ?? '').trim();
  if (!raw) return null;
  const options = require('./lxcCustomOptions');
  if (!(await options.customLxcAllowed())) return null;
  let clean;
  try { clean = options.normalizeCustomLxc({ vmid: raw }).vmid; }
  catch (err) { throw bad(err.message); }
  const { checkChosenVmid, vmidQueued } = require('./provisioningJobService');
  const reserved = (await all(`SELECT vmid FROM provisioned_machines WHERE cluster_id = ? UNION SELECT vmid FROM provisioning_jobs WHERE cluster_id = ? AND status IN ('queued','running') AND vmid IS NOT NULL`, [cluster.clusterId, cluster.clusterId])).map((r) => r.vmid);
  const queuedSame = await vmidQueued(cluster.clusterId, clean);
  if (queuedSame) throw new AppError(`CT ID ${clean} is already in use`, HTTP_STATUS.CONFLICT);
  try { await checkChosenVmid(cluster.row.url, decrypt(cluster.row.api_token), clean, reserved); }
  catch (err) { throw new AppError(err.message, /already in use/.test(err.message) ? HTTP_STATUS.CONFLICT : HTTP_STATUS.BAD_REQUEST); }
  return { mode: 'pool', vmid: clean };
}

// 1.5.150: in "Only for me" (UPC) the administrator is the only person and installs apps for themselves.
async function appOwnerAllowed(user) {
  if (!user) return false;
  if (user.role === 'user') return true;
  return user.role === 'admin' && await require('./lxcCustomOptions').personalUpc();
}

async function requestDeployment({ userId, appId, clusterId, hostname, cores, memoryMb, diskGb, values: inputValues = {}, requestedBy = 'user', allowDisabled = false, vmid = null }) {
  if (isSystemUpdateDraining()) throw new AppError('A portal update is waiting to be installed. Please try again in a few minutes.', HTTP_STATUS.SERVICE_UNAVAILABLE || 503);
  const settings = await getAppStoreSettings();
  if (!settings.enabled && requestedBy === 'user') throw new AppError('Not found', HTTP_STATUS.NOT_FOUND);
  const user = await get('SELECT id, role FROM users WHERE id = ?', [userId]);
  if (!(await appOwnerAllowed(user))) throw bad('Apps can only be deployed for regular users');
  const app = await getApp(appId);
  const groups = await userGroupIds(userId);
  if (!allowDisabled && !appVisibleForGroups(app, groups)) throw new AppError('App not found', HTTP_STATUS.NOT_FOUND);

  const cluster = (await eligibleClusters(settings)).find((item) => Number(item.clusterId) === Number(clusterId));
  if (!cluster) throw bad('Choose a cluster that is enabled for the App Store');
  if (!cluster.available) throw bad(cluster.unavailableReason);

  const cleanHostname = String(hostname || '').trim().toLowerCase();
  if (!HOSTNAME_PATTERN.test(cleanHostname)) throw bad('Hostname is invalid');
  const safeCores = cleanInt(cores, app.minCores, cluster.maxCores, 'CPU cores', Math.min(Math.max(app.defaultCores, app.minCores), cluster.maxCores));
  const safeMemory = cleanInt(memoryMb, app.minMemoryMb, cluster.maxMemoryMb, 'RAM', Math.min(Math.max(app.defaultMemoryMb, app.minMemoryMb), cluster.maxMemoryMb));
  if (safeMemory % 1024 !== 0) throw bad('RAM must be a whole GB');
  const safeDisk = cleanInt(diskGb, app.minDiskGb, cluster.maxDiskGb, 'Disk', Math.min(Math.max(app.defaultDiskGb, app.minDiskGb), cluster.maxDiskGb));

  await assertClusterRamForApp(cluster, safeMemory);
  const custom = await chosenAppVmid(cluster, vmid); // 1.5.147

  const active = await get(`SELECT COUNT(*) AS count FROM app_store_deployments WHERE user_id = ? AND status IN (${ACTIVE_STATUSES.map(() => '?').join(',')})`, [userId, ...ACTIVE_STATUSES]);
  if (Number(active?.count || 0) >= MAX_ACTIVE_DEPLOYMENTS_PER_USER) throw new AppError(`At most ${MAX_ACTIVE_DEPLOYMENTS_PER_USER} app installations can run at the same time`, HTTP_STATUS.CONFLICT);

  const values = resolveUserValues(app, inputValues && typeof inputValues === 'object' ? inputValues : {});
  const recipe = { ...app, deploymentCount: undefined };
  const result = await run(`INSERT INTO app_store_deployments
    (app_id, app_slug, app_name, user_id, cluster_id, hostname, status, phase, progress, values_encrypted, recipe_json, requested_by)
    VALUES (?, ?, ?, ?, ?, ?, 'queued', 'queued', 0, ?, ?, ?)`,
  [app.id, app.slug, app.name, userId, cluster.clusterId, cleanHostname, encrypt(JSON.stringify(values)), JSON.stringify(recipe), requestedBy]);
  const deploymentId = result.lastID;
  await addDeploymentEvent(deploymentId, 'queued', `${app.name} installation requested.`, `Installation von ${app.name} angefordert.`, `revision=${app.revision}`, 'info', 1);

  // Lazy require: provisioningJobService calls back into this module.
  const { createJob } = require('./provisioningJobService');
  const rootPassword = generateSecret(24);
  let job;
  try {
    job = await createJob({
      userId, clusterId: cluster.clusterId, templateProfileId: null, hostname: cleanHostname,
      cores: safeCores, memoryMb: safeMemory, diskGb: safeDisk, rootPassword,
      appDeploymentId: deploymentId, appOsVersion: settings.debianVersion, custom
    });
  } catch (error) {
    await failDeployment(deploymentId, `Container provisioning could not be queued: ${error.message}`);
    throw error;
  }
  await run(`UPDATE app_store_deployments SET job_id = ?, status = 'provisioning', phase = 'provisioning', started_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [job.id, deploymentId]);
  return getDeployment(deploymentId);
}

async function onProvisioningFailed(deploymentId, message) {
  if (!deploymentId) return;
  if (cancelRequested.has(Number(deploymentId))) { await rollbackDeployment(deploymentId); return; }
  await failDeployment(deploymentId, `Container provisioning failed: ${message}`);
}

function onProvisioningSucceeded(deploymentId, resourceId) {
  if (!deploymentId) return;
  if (cancelRequested.has(Number(deploymentId))) {
    run('UPDATE app_store_deployments SET resource_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [resourceId, deploymentId])
      .then(() => rollbackDeployment(deploymentId))
      .catch((error) => console.error(`App Store rollback ${deploymentId} failed:`, error.message));
    return;
  }
  // Reserve synchronously so a system-update drain never sees a gap between
  // the finished provisioning job and the start of the app installation.
  if (activeInstalls.has(Number(deploymentId))) return;
  activeInstalls.add(Number(deploymentId));
  run('UPDATE app_store_deployments SET resource_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [resourceId, deploymentId])
    .then(async () => {
      const row = await get('SELECT status FROM app_store_deployments WHERE id = ?', [deploymentId]);
      if (row && ['cancelled', 'cancelling'].includes(row.status)) {
        activeInstalls.delete(Number(deploymentId));
        if (row.status === 'cancelling') { cancelRequested.add(Number(deploymentId)); await rollbackDeployment(deploymentId); }
        return;
      }
      startInstall(deploymentId, { reserved: true });
    })
    .catch((error) => {
      activeInstalls.delete(Number(deploymentId));
      console.error(`App Store deployment ${deploymentId} could not start:`, error.message);
    });
}

function startInstall(deploymentId, { reserved = false } = {}) {
  if (!reserved) {
    if (activeInstalls.has(Number(deploymentId))) return false;
    activeInstalls.add(Number(deploymentId));
  }
  setImmediate(async () => {
    try {
      assertNotCancelled(deploymentId);
      await runInstall(deploymentId);
      // Cancelled during the last step: the app is installed but still goes.
      if (cancelRequested.has(Number(deploymentId))) throw cancelledError();
    } catch (error) {
      if (error.cancelled || cancelRequested.has(Number(deploymentId))) {
        activeInstalls.delete(Number(deploymentId));
        await rollbackDeployment(deploymentId).catch((rollbackError) => console.error(`App Store rollback ${deploymentId} failed:`, rollbackError.message));
        return;
      }
      await failDeployment(deploymentId, error.userMessage || error.message, error.technical || '').catch(() => {});
    } finally {
      activeInstalls.delete(Number(deploymentId));
    }
  });
  return true;
}

/* -------------------------------------------------------- CONTAINER EXEC */

async function loadDeploymentContext(deploymentId) {
  const dep = await get(`SELECT d.*, r.container_id AS vmid, r.name AS resource_name, pm.ip AS ip,
      (SELECT j.requested_memory_mb FROM provisioning_jobs j WHERE j.id = d.job_id) AS requested_memory_mb,
      c.url AS cluster_url, c.api_token, COALESCE(c.allow_publishing, 1) AS allow_publishing, c.name AS cluster_name,
      u.name AS user_name, u.email AS user_email
    FROM app_store_deployments d
    JOIN resources r ON r.id = d.resource_id
    JOIN provisioned_machines pm ON pm.cluster_id = r.cluster_id AND CAST(pm.vmid AS TEXT) = CAST(r.container_id AS TEXT)
    JOIN proxmox_clusters c ON c.id = d.cluster_id
    JOIN users u ON u.id = d.user_id
    WHERE d.id = ?`, [deploymentId]);
  if (!dep) throw new Error('The container of this app installation no longer exists');
  let recipeJson = dep.recipe_json;
  const parsed = safeJson(recipeJson, null);
  if (parsed?.custom && parsed.customEnvEncrypted) recipeJson = JSON.stringify({ ...parsed, envTemplate: decrypt(parsed.customEnvEncrypted) });
  return { ...dep, recipe_json: recipeJson, ip: String(dep.ip || '').split('/')[0].trim(), apiToken: decrypt(dep.api_token) };
}

// 1.3.91: the node of a running container is remembered for a minute, so
// interactive commands (file manager, logs) do not query the whole cluster
// before every single command.
const liveNodeCache = new Map();
const LIVE_NODE_TTL_MS = 60000;

async function liveNode(ctx, { fresh = false } = {}) {
  const cacheKey = `${ctx.cluster_id}:${ctx.vmid}`;
  const cached = liveNodeCache.get(cacheKey);
  if (!fresh && cached && cached.expires > Date.now()) return cached.node;
  const live = (await getAllContainers(ctx.cluster_url, ctx.apiToken)).find((item) => String(item.vmid) === String(ctx.vmid) && item.type === 'lxc');
  if (!live || !live.node) { liveNodeCache.delete(cacheKey); throw new Error('The container is no longer present on Proxmox'); }
  if (live.status !== 'running') { liveNodeCache.delete(cacheKey); throw new Error('The container is not running'); }
  liveNodeCache.set(cacheKey, { node: live.node, expires: Date.now() + LIVE_NODE_TTL_MS });
  return live.node;
}

async function execInContainer(ctx, command, timeout = 60000, { priority = 'normal' } = {}) {
  if (command.length > 2000) throw new Error('Internal App Store command exceeds the 2000 character limit');
  const cacheKey = `${ctx.cluster_id}:${ctx.vmid}`;
  const fromCache = !!(liveNodeCache.get(cacheKey)?.expires > Date.now());
  const staleNode = (text) => /Container is not running|not an eligible self-service LXC|connector on Proxmox node .* is offline/i.test(String(text || ''));
  let result;
  try {
    result = await execOnNode(ctx, await liveNode(ctx), command, timeout, priority);
  } catch (error) {
    if (!fromCache || !staleNode(error.message)) throw error;
    result = null;
  }
  // A cached node can be stale after a migration or restart: retry once with a
  // fresh lookup when the node reports the container as missing or stopped.
  if (result && !(fromCache && Number(result.exitCode) !== 0 && staleNode(result.stderr))) return result;
  liveNodeCache.delete(cacheKey);
  return execOnNode(ctx, await liveNode(ctx, { fresh: true }), command, timeout, priority);
}

/**
 * 1.5.2: a file action through the node agent (agent 1.4.0 or newer). Returns null when
 * the node has no such agent, so the caller uses shell commands as before.
 * FILE_MANAGER_AGENT_FS=0 switches this path off.
 */
async function execFsOnAgent(ctx, request, { timeout = 60000, transfer = false, onProgress = null } = {}) {
  if (process.env.FILE_MANAGER_AGENT_FS === '0') return null;
  const cacheKey = `${ctx.cluster_id}:${ctx.vmid}`;
  const fromCache = !!(liveNodeCache.get(cacheKey)?.expires > Date.now());
  const stale = (text) => /Container is not running|not an eligible self-service LXC/i.test(String(text || ''));
  const run = async (node) => {
    if (!(await tiksConnector.fsSupport(ctx.cluster_id, node))) return null;
    return tiksConnector.runFs({ clusterId: ctx.cluster_id, node, vmid: ctx.vmid, request, timeoutMs: timeout, transfer, onProgress });
  };
  const result = await run(await liveNode(ctx));
  // A cached node can be stale after a migration: ask Proxmox again once.
  if (!result || !(fromCache && Number(result.exitCode) !== 0 && stale(result.stderr)) || transfer) return result;
  liveNodeCache.delete(cacheKey);
  return run(await liveNode(ctx, { fresh: true }));
}

async function execOnNode(ctx, node, command, timeout, priority) {
  if ((await tiksConnector.status(ctx.cluster_id, node)).registered) {
    let lastError;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const result = await tiksConnector.dispatch({ clusterId: ctx.cluster_id, node, vmid: ctx.vmid, command, timeout, priority });
        return { ...result, channel: 'Tik' };
      } catch (error) {
        lastError = error;
        if (!/did not pick up the command/i.test(String(error.message || '')) || attempt >= 2) throw error;
        await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
      }
    }
    throw lastError;
  }
  const viaNode = executeViaNode({ clusterId: ctx.cluster_id, node, vmid: ctx.vmid, command, timeout });
  if (viaNode) return { ...(await viaNode), channel: 'Tik (SSH bridge)' };
  const credential = await get(`SELECT username, secret_encrypted FROM resource_credentials
    WHERE resource_id = ? AND username = 'root' AND secret_encrypted IS NOT NULL ORDER BY id ASC LIMIT 1`, [ctx.resource_id]);
  if (!credential || !ctx.ip) throw new Error('No command channel is available. Install the Tiks on the Proxmox nodes of this cluster.');
  const result = await executeSshCommand({ host: ctx.ip, port: 22, username: 'root', password: decrypt(credential.secret_encrypted), command, timeout });
  return { ...result, channel: 'SSH' };
}

function tail(text, max = 1500) {
  const value = String(text || '').trim();
  return value.length > max ? value.slice(-max) : value;
}

function cancelledError() {
  const error = new Error('Installation cancelled');
  error.cancelled = true;
  return error;
}

function assertNotCancelled(deploymentId) {
  if (cancelRequested.has(Number(deploymentId))) throw cancelledError();
}

async function step(ctx, command, timeout, failureEn) {
  assertNotCancelled(ctx.id);
  const result = await execInContainer(ctx, command, timeout);
  assertNotCancelled(ctx.id);
  if (Number(result.exitCode) !== 0) {
    const error = new Error(failureEn);
    error.userMessage = failureEn;
    error.technical = `exit=${result.exitCode} channel=${result.channel}\n${tail(result.stderr)}\n${tail(result.stdout, 800)}`.trim();
    throw error;
  }
  return result;
}

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'"'"'`)}'`;
}

async function uploadFile(ctx, appDir, fileName, content) {
  const payload = require('zlib').gzipSync(Buffer.from(content, 'utf8')).toString('base64');
  const expected = crypto.createHash('sha256').update(Buffer.from(content, 'utf8')).digest('hex');
  const staging = `${appDir}/.portal-upload.b64`;
  await step(ctx, `umask 077; mkdir -p ${appDir} && rm -f ${staging}`, 30000, `Could not prepare ${appDir}`);
  for (let offset = 0; offset < payload.length; offset += UPLOAD_CHUNK) {
    await step(ctx, `printf '%s' '${payload.slice(offset, offset + UPLOAD_CHUNK)}' >> ${staging}`, 30000, `Could not transfer ${fileName}`);
  }
  const target = `${appDir}/${fileName}`;
  const result = await step(ctx, `umask 077; base64 -d ${staging} | gunzip > ${target}.tmp && mv ${target}.tmp ${target} && rm -f ${staging} && sha256sum ${target}`, 30000, `Could not write ${fileName}`);
  const actual = String(result.stdout || '').trim().split(/\s+/)[0];
  if (actual !== expected) throw Object.assign(new Error(`${fileName} checksum mismatch after transfer`), { technical: `expected=${expected} actual=${actual}` });
}

/* ------------------------------------------------------ PUBLICATION PLANNING */

async function subdomainTaken(clusterId, subdomain) {
  const row = await get(`SELECT rp.id FROM resource_publications rp JOIN resources r ON r.id = rp.resource_id
    WHERE r.cluster_id = ? AND rp.protocol = 'http' AND LOWER(COALESCE(rp.subdomain,'')) = ? LIMIT 1`, [clusterId, subdomain]);
  return !!row;
}

async function freeSubdomain(clusterId, base, reserved, planned) {
  const clean = normalizeSubdomainSafe(base);
  for (let index = 0; index < 50; index += 1) {
    const suffix = index === 0 ? '' : `-${index + 1}`;
    const candidate = `${clean.slice(0, 63 - suffix.length).replace(/-+$/g, '')}${suffix}`;
    if (reserved.has(candidate) || planned.has(candidate)) continue;
    if (!(await subdomainTaken(clusterId, candidate))) return candidate;
  }
  throw new Error('No free subdomain could be found');
}

function normalizeSubdomainSafe(value) {
  const slug = String(value || '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '') || 'app';
  try { return normalizeSubdomain(slug); } catch (_) { return slug.slice(0, 63); }
}

async function freeRawPort(clusterId, protocol, preferred, policy, planned, strict = false) {
  const used = new Set((await all(`SELECT rp.public_port FROM resource_publications rp JOIN resources r ON r.id = rp.resource_id
    WHERE r.cluster_id = ? AND rp.protocol = ? AND rp.public_port IS NOT NULL`, [clusterId, protocol])).map((row) => Number(row.public_port)));
  const taken = (port) => used.has(port) || planned.has(`${protocol}:${port}`);
  if (preferred && isPortAllowed(preferred, policy) && !taken(preferred)) return preferred;
  if (strict && preferred) return null;
  // 1.5.29: a free port is only taken from real ranges (e.g. 20000-20100); single ports such as 25 or
  // 993 are reserved for apps that ask for exactly that port.
  for (const range of parsePortPolicy(policy).filter((item) => item.end > item.start)) {
    for (let port = range.start; port <= range.end; port += 1) {
      if (!taken(port)) return port;
    }
  }
  return null;
}

async function planPublications(ctx, recipe) {
  const config = await getPangolinConfig(ctx.cluster_id);
  const clusterPublishing = Number(ctx.allow_publishing) === 1 && !!config.enabled;
  const reserved = new Set(String(config.reservedSubdomains || '').split(/[\s,;]+/).map((item) => item.trim().toLowerCase()).filter(Boolean));
  const plannedSubdomains = new Set();
  const plannedPorts = new Set();
  const plans = [];
  const existingPublications = ctx.resource_id
    ? await all('SELECT protocol, subdomain, public_port, target_port, public_url FROM resource_publications WHERE resource_id = ?', [ctx.resource_id])
    : [];
  for (const port of recipe.ports || []) {
    const plan = { ...port, publishable: false, reason: '' };
    // Keep the public address of an already published port (retry/update):
    // the app configuration was rendered with exactly that URL.
    const existing = existingPublications.find((item) => item.protocol === port.protocol && Number(item.target_port) === Number(port.targetPort));
    if (existing && existing.public_url) {
      plan.publishable = true;
      plan.existing = true;
      plan.subdomain = existing.subdomain || '';
      plan.publicPort = Number(existing.public_port) || (port.protocol === 'http' ? 443 : port.targetPort);
      plan.publicUrl = existing.public_url;
      try { plan.publicHost = new URL(existing.public_url).hostname; } catch (_) { plan.publicHost = existing.subdomain ? `${existing.subdomain}.${config.baseDomain}` : ctx.ip; }
      if (plan.subdomain) plannedSubdomains.add(plan.subdomain);
      if (port.protocol !== 'http') plannedPorts.add(`${port.protocol}:${plan.publicPort}`);
      plans.push(plan);
      continue;
    }
    if (!port.publish) plan.reason = 'not published by recipe';
    else if (!clusterPublishing) plan.reason = 'Public Access is disabled for this cluster';
    else if (!config[`${port.protocol}Enabled`]) plan.reason = `${port.protocol.toUpperCase()} publishing is disabled`;
    if (!plan.reason && port.protocol === 'http') {
      if (!isPortAllowed(port.targetPort, config.allowedHttpPorts)) plan.reason = `container port ${port.targetPort} is outside the allowed HTTP port ranges`;
      else {
        const base = port.primary ? ctx.hostname : `${ctx.hostname}-${port.key.toLowerCase().replace(/_/g, '-')}`;
        plan.subdomain = await freeSubdomain(ctx.cluster_id, base, reserved, plannedSubdomains);
        plannedSubdomains.add(plan.subdomain);
        plan.publicUrl = `https://${plan.subdomain}.${config.baseDomain}`;
        plan.publicHost = `${plan.subdomain}.${config.baseDomain}`;
        plan.publicPort = 443;
        plan.publishable = true;
      }
    } else if (!plan.reason) {
      const policy = port.protocol === 'tcp' ? config.allowedTcpPorts : config.allowedUdpPorts;
      const publicPort = await freeRawPort(ctx.cluster_id, port.protocol, port.publicPort, policy, plannedPorts, !!port.publicPortStrict);
      if (!publicPort) {
        plan.reason = port.publicPortStrict && port.publicPort
          ? `public ${port.protocol.toUpperCase()} port ${port.publicPort} is not allowed for this cluster or already in use`
          : `no free public ${port.protocol.toUpperCase()} port is available`;
      }
      else {
        plannedPorts.add(`${port.protocol}:${publicPort}`);
        const subdomain = normalizeSubdomainSafe(ctx.hostname);
        plan.subdomain = subdomain;
        plan.publicPort = publicPort;
        plan.publicHost = config.baseDomain ? `${subdomain}.${config.baseDomain}` : ctx.ip;
        plan.publicUrl = `${port.protocol}://${plan.publicHost}:${publicPort}`;
        plan.publishable = true;
      }
    }
    if (!plan.publishable) {
      plan.publicHost = ctx.ip;
      plan.publicPort = port.targetPort;
      plan.publicUrl = port.protocol === 'http'
        ? `${port.targetMethod === 'https' ? 'https' : 'http'}://${ctx.ip}:${port.targetPort}`
        : `${port.protocol}://${ctx.ip}:${port.targetPort}`;
    }
    plans.push(plan);
  }
  return { config, plans };
}

function builtinValues(ctx, recipe, plans) {
  const primary = plans.find((plan) => plan.protocol === 'http' && plan.primary) || plans.find((plan) => plan.protocol === 'http');
  const values = {
    HOSTNAME: ctx.hostname,
    CONTAINER_IP: ctx.ip,
    APP_SLUG: recipe.slug,
    APP_DIR: `/opt/${recipe.slug}`,
    TZ: process.env.TZ || 'Europe/Berlin',
    PUBLIC_URL: primary?.publicUrl || `http://${ctx.ip}`,
    PUBLIC_HOST: primary ? primary.publicHost : ctx.ip
  };
  // 1.3.142: Java heap derived from the container RAM, so a Minecraft server
  // never takes the memory the page cache needs (that made the node read the
  // mod files from disk all the time). Reserve: 25 %, at least 1 GB.
  const memoryMb = Math.max(Math.floor(Number(ctx.memory_mb) || 0), 0);
  if (memoryMb) {
    const javaMb = Math.max(512, memoryMb - Math.max(1024, Math.round(memoryMb * 0.25)));
    values.MEMORY_MB = String(memoryMb);
    values.JAVA_MEMORY_MB = String(javaMb);
    values.JAVA_MEMORY = `${javaMb}M`;
  } else {
    // RAM unknown (should not happen): a conservative value instead of an empty one.
    values.MEMORY_MB = '2048';
    values.JAVA_MEMORY_MB = '1024';
    values.JAVA_MEMORY = '1024M';
  }
  for (const plan of plans) {
    values[`URL_${plan.key}`] = plan.publicUrl;
    values[`HOST_${plan.key}`] = plan.publicHost;
    values[`PUBLIC_PORT_${plan.key}`] = String(plan.publicPort);
  }
  return values;
}

// Current RAM limit of the app container (live from Proxmox, else the request).
async function withContainerMemory(ctx) {
  try {
    const live = (await getAllContainers(ctx.cluster_url, ctx.apiToken)).find((item) => String(item.vmid) === String(ctx.vmid) && item.type === 'lxc');
    const mb = Math.round(Number(live?.maxmem || 0) / (1024 ** 2));
    if (mb > 0) ctx.memory_mb = mb;
  } catch (_) { /* keep the requested value */ }
  if (!ctx.memory_mb && ctx.requested_memory_mb) ctx.memory_mb = Number(ctx.requested_memory_mb);
  return ctx;
}

function recipeUsesMemory(recipe) {
  return /\{\{\s*(JAVA_MEMORY|JAVA_MEMORY_MB|MEMORY_MB)\s*\}\}/.test(`${recipe?.composeYaml || ''}\n${recipe?.envTemplate || ''}`);
}

// After a resize the Java heap follows the new RAM limit.
async function onResourceResized(resourceId) {
  try {
    const dep = await get(`SELECT id, recipe_json, update_status FROM app_store_deployments WHERE resource_id = ? AND status = 'ready' ORDER BY id DESC LIMIT 1`, [resourceId]);
    if (!dep || !recipeUsesMemory(safeJson(dep.recipe_json, {}))) return;
    if (UPDATE_ACTIVE.includes(dep.update_status) || activeUpdates.has(Number(dep.id))) {
      await addDeploymentEvent(dep.id, 'settings', 'RAM changed while an update was running – apply the settings again to use the new memory.', 'RAM wurde während eines Updates geändert – Einstellungen erneut speichern, um den neuen Speicher zu nutzen.', '', 'warning');
      return;
    }
    await addDeploymentEvent(dep.id, 'settings', 'RAM changed – the app is restarted with the new memory settings.', 'RAM geändert – die App wird mit den neuen Speicherwerten neu gestartet.', '', 'info');
    await setUpdateState(dep.id, 'updating', null);
    runUpdateTask(dep.id, () => performReconfigure(dep.id));
  } catch (error) {
    console.error('App memory could not be updated after resize:', error.message);
  }
}

/**
 * 1.4.67: a recipe can mark one HTTP port as setup page (e.g. the Nextcloud
 * AIO interface). Until the primary website answers, "Open" leads to the setup
 * page; afterwards to the primary website.
 */
function setupInfo(recipe) {
  const ports = (recipe?.ports || []).filter((port) => port.protocol === 'http' && Number(port.targetPort) > 0);
  const setup = ports.find((port) => port.setup);
  const primary = ports.find((port) => port.primary && !port.setup);
  if (!setup || !primary || Number(setup.targetPort) === Number(primary.targetPort)) return null;
  return { setup, primary };
}

/**
 * Picks the URL behind "Open": the primary website of an app (or the setup
 * page while its setup is pending), otherwise the oldest HTTP publication.
 */
async function resolvePrimaryUrl(resourceId) {
  const pubs = await all(`SELECT public_url, target_port FROM resource_publications WHERE resource_id = ? AND protocol = 'http' AND status = 'active'
    ORDER BY created_at ASC, id ASC`, [resourceId]);
  if (!pubs.length) return '';
  const dep = await get(`SELECT recipe_json, setup_state FROM app_store_deployments WHERE resource_id = ? AND status NOT IN ('failed', 'cancelled', 'removed')
    ORDER BY id DESC LIMIT 1`, [resourceId]).catch(() => null);
  const recipe = dep ? (safeJson(dep.recipe_json, {}) || {}) : null;
  const byPort = (port) => pubs.find((pub) => Number(pub.target_port) === Number(port));
  const info = recipe ? setupInfo(recipe) : null;
  // 1.4.69: "Open" is always the primary website; the setup page has its own button.
  const primary = (recipe?.ports || []).find((port) => port.protocol === 'http' && port.primary);
  const primaryPub = primary ? byPort(primary.targetPort) : null;
  if (primaryPub) return primaryPub.public_url || '';
  const notSetup = info ? pubs.find((pub) => Number(pub.target_port) !== Number(info.setup.targetPort)) : null;
  return (notSetup || pubs[0]).public_url || '';
}

/**
 * 1.4.69: setup page URLs per resource ({ url, pending }) for apps whose recipe
 * has a setup port with an active Public Access.
 */
async function setupUrlsFor(resourceIds = []) {
  const ids = [...new Set(resourceIds.map(Number).filter((id) => Number.isSafeInteger(id) && id > 0))];
  if (!ids.length) return {};
  const marks = ids.map(() => '?').join(',');
  const deps = await all(`SELECT d.resource_id, d.recipe_json, d.setup_state FROM app_store_deployments d
    WHERE d.resource_id IN (${marks}) AND d.status = 'ready'
      AND d.id = (SELECT MAX(x.id) FROM app_store_deployments x WHERE x.resource_id = d.resource_id AND x.status = 'ready')`, ids);
  const result = {};
  for (const dep of deps) {
    const info = setupInfo(safeJson(dep.recipe_json, {}) || {});
    if (!info) continue;
    const pub = await get(`SELECT public_url FROM resource_publications WHERE resource_id = ? AND protocol = 'http' AND status = 'active' AND target_port = ?
      ORDER BY id LIMIT 1`, [dep.resource_id, Number(info.setup.targetPort)]);
    if (pub?.public_url) result[String(dep.resource_id)] = { url: pub.public_url, pending: dep.setup_state === 'pending' };
  }
  return result;
}

/** 1.4.182: an address changed in Pangolin replaces the old one in the app's saved addresses. */
async function replaceDeploymentUrl(resourceId, oldUrl, newUrl) {
  if (!resourceId || !oldUrl || !newUrl || oldUrl === newUrl) return;
  const rows = await all('SELECT id, result_json FROM app_store_deployments WHERE resource_id = ?', [resourceId]);
  const strip = (value) => String(value || '').replace(/\/+$/, '').toLowerCase();
  for (const row of rows) {
    const result = safeJson(row.result_json, null);
    if (!result || !Array.isArray(result.urls)) continue;
    let touched = false;
    result.urls = result.urls.map((item) => {
      if (strip(item.url) !== strip(oldUrl)) return item;
      touched = true;
      return { ...item, url: newUrl };
    });
    if (!touched) continue;
    // post-install notes may contain the address too
    for (const field of ['postInstallEn', 'postInstallDe']) {
      if (typeof result[field] === 'string') result[field] = result[field].split(oldUrl).join(newUrl);
    }
    // eslint-disable-next-line no-await-in-loop
    await run('UPDATE app_store_deployments SET result_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [JSON.stringify(result), row.id]);
  }
}

/**
 * 1.4.182: addresses of an app that no longer exist as Public Access entry are matched to the
 * entry of the same protocol nobody refers to (e.g. after a change in Pangolin). Only when that
 * match is unambiguous. Returns true when something changed.
 */
async function repairDeploymentUrls(resourceId) {
  const rows = await all('SELECT id, result_json FROM app_store_deployments WHERE resource_id = ?', [resourceId]);
  if (!rows.length) return false;
  const pubs = await all('SELECT protocol, public_url FROM resource_publications WHERE resource_id = ? AND public_url IS NOT NULL', [resourceId]);
  const norm = (value) => String(value || '').replace(/\/+$/, '').toLowerCase();
  let any = false;
  for (const row of rows) {
    const result = safeJson(row.result_json, null);
    if (!result || !Array.isArray(result.urls)) continue;
    const known = new Set(pubs.map((pub) => norm(pub.public_url)));
    const used = new Set(result.urls.map((item) => norm(item.url)));
    let touched = false;
    result.urls = result.urls.map((item) => {
      if (!item.public || !item.url || known.has(norm(item.url))) return item;
      const free = pubs.filter((pub) => pub.protocol === item.protocol && !used.has(norm(pub.public_url)));
      if (free.length !== 1) return item;
      used.add(norm(free[0].public_url));
      touched = true;
      return { ...item, url: free[0].public_url };
    });
    if (!touched) continue;
    any = true;
    // eslint-disable-next-line no-await-in-loop
    await run('UPDATE app_store_deployments SET result_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [JSON.stringify(result), row.id]);
  }
  return any;
}

async function syncPrimaryUrl(resourceId) {
  const url = await resolvePrimaryUrl(resourceId);
  await run('UPDATE resources SET web_url = ?, public_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [url, url, resourceId]);
  return url;
}

async function createPlannedPublications(ctx, config, plans) {
  const created = [];
  for (const plan of plans.filter((item) => item.publishable)) {
    const existing = await get(`SELECT id, public_url FROM resource_publications WHERE resource_id = ? AND protocol = ? AND target_port = ? LIMIT 1`,
      [ctx.resource_id, plan.protocol, plan.targetPort]);
    if (existing) { created.push({ key: plan.key, url: existing.public_url, existing: true }); continue; }
    try {
      const input = {
        protocol: plan.protocol,
        targetPort: plan.targetPort,
        publicPort: plan.protocol === 'http' ? plan.targetPort : plan.publicPort,
        subdomain: plan.subdomain,
        targetMethod: plan.protocol === 'http' ? plan.targetMethod : '',
        healthCheck: plan.healthCheck !== false
      };
      const name = buildPangolinResourceName({
        userName: ctx.user_name, userEmail: ctx.user_email, userId: ctx.user_id,
        containerName: ctx.resource_name || ctx.hostname, containerId: ctx.vmid,
        protocol: input.protocol, targetPort: input.targetPort, publicPort: input.publicPort
      });
      const result = await createPublication(config, { ...input, name, ip: ctx.ip });
      await require('./publicationHealthService').ensureSchema();
      await run(`INSERT INTO resource_publications
        (resource_id, pangolin_resource_id, pangolin_target_id, protocol, subdomain, public_port, target_port, target_method, public_url, status, last_error, hc_off, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', '', ?, CURRENT_TIMESTAMP)`,
      [ctx.resource_id, result.pangolinResourceId, result.pangolinTargetId, result.protocol, result.subdomain || null, result.publicPort, result.targetPort, result.targetMethod || null, result.publicUrl, input.healthCheck === false ? 1 : 0]);
      created.push({ key: plan.key, url: result.publicUrl });
    } catch (error) {
      await addDeploymentEvent(ctx.id, 'publishing', `Public Access for ${plan.name} could not be created.`, `Öffentlicher Zugriff für ${plan.name} konnte nicht erstellt werden.`, String(error.message || error), 'warning');
    }
  }
  await syncPrimaryUrl(ctx.resource_id);
  return created;
}

/* ------------------------------------------------------------ INSTALL FLOW */

async function waitForCommands(ctx, attempts = 12) {
  let lastError = '';
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const probe = await execInContainer(ctx, 'printf ready', 30000);
      if (Number(probe.exitCode) === 0) return probe;
    } catch (error) { lastError = error.message; }
    await new Promise((resolve) => setTimeout(resolve, 10000));
  }
  throw Object.assign(new Error('The container did not accept commands'), { technical: lastError });
}

/**
 * Docker in an unprivileged LXC needs keyctl=1, which Proxmox only lets
 * root@pam set. The portal agent (1.1.0+) / node helper runs as root on the
 * node and exposes one fixed action for exactly this, so the portal enables it
 * itself and restarts the container. Returns a short state for diagnostics.
 */
async function ensureDockerFeatures(ctx, event) {
  const node = await liveNode(ctx);
  const client = createProxmoxClient(ctx.cluster_url, ctx.apiToken);
  const configResponse = await client.get(`/api2/json/nodes/${encodeURIComponent(node)}/lxc/${ctx.vmid}/config`).catch(() => null);
  const features = String(configResponse?.data?.data?.features || '');
  if (/(^|,)keyctl=1(,|$)/.test(features)) return 'present';
  let result;
  try {
    if ((await tiksConnector.status(ctx.cluster_id, node)).registered) {
      result = await tiksConnector.enableDockerFeatures({ clusterId: ctx.cluster_id, node, vmid: ctx.vmid });
    } else {
      const viaNode = executeViaNode({ clusterId: ctx.cluster_id, node, vmid: ctx.vmid, action: 'lxc_docker_features', timeout: 60000 });
      if (!viaNode) return 'no-channel';
      result = await viaNode;
    }
  } catch (error) {
    if (error.code === 'CONNECTOR_TOO_OLD') {
      await event('features', 'The Tik on this node is older than 1.1.0 and cannot enable Docker support (keyctl) automatically. Update it in the admin area.', 'Der Portal-Agent auf dieser Node ist älter als 1.1.0 und kann die Docker-Unterstützung (keyctl) nicht automatisch aktivieren. Bitte im Admin-Bereich aktualisieren.', null, '', 'warning');
      return 'connector-too-old';
    }
    await event('features', 'Docker support (keyctl) could not be enabled automatically.', 'Docker-Unterstützung (keyctl) konnte nicht automatisch aktiviert werden.', null, String(error.message || error), 'warning');
    return 'failed';
  }
  if (Number(result?.exitCode) !== 0) {
    const detail = String(result?.stderr || '');
    await event('features', 'Docker support (keyctl) could not be enabled automatically.', 'Docker-Unterstützung (keyctl) konnte nicht automatisch aktiviert werden.', null, /Invalid (Buddy|Tiks) request/.test(detail) ? 'The node helper is older than 1.1.0' : detail, 'warning');
    return /Invalid (Buddy|Tiks) request/.test(detail) ? 'connector-too-old' : 'failed';
  }
  if (String(result.stdout || '').includes('already-enabled')) return 'present';
  await event('features', 'Docker support (keyctl) enabled – restarting the container…', 'Docker-Unterstützung (keyctl) aktiviert – Container wird neu gestartet…', null, String(result.stdout || ''));
  const reboot = await powerAction(ctx.cluster_url, ctx.apiToken, node, 'lxc', ctx.vmid, 'reboot');
  await waitForProxmoxTask(createProxmoxClient(ctx.cluster_url, ctx.apiToken, 120000), node, reboot.upid, 300000);
  await waitForCommands(ctx);
  await event('features', 'Container restarted with Docker support.', 'Container mit Docker-Unterstützung neu gestartet.', null);
  return 'enabled';
}

async function runHealthChecks(ctx, recipe, appDir, event, progress) {
  // 1.4.67: with a setup page the primary website only exists after the setup.
  const afterSetup = setupInfo(recipe)?.primary;
  const checks = (recipe.ports || []).filter((port) => port.check && port.protocol !== 'udp' && port !== afterSetup);
  if (checks.length) await event('verify', 'Waiting until the app answers…', 'Warte, bis die App antwortet…', progress);
  for (const port of checks) {
    const command = port.protocol === 'http' && port.healthPath
      ? `i=0; code=''; while [ "$i" -lt 90 ]; do code=$(curl -ks -o /dev/null -w '%{http_code}' --max-time 5 ${shellQuote(`${port.targetMethod === 'https' ? 'https' : 'http'}://127.0.0.1:${port.targetPort}${port.healthPath}`)} || true); case "$code" in 2*|3*|401|403) exit 0;; esac; i=$((i+1)); sleep 4; done; echo "last HTTP status: $code" >&2; exit 1`
      : `bash -c 'for i in $(seq 1 90); do (exec 3<>/dev/tcp/127.0.0.1/${port.targetPort}) 2>/dev/null && exit 0; sleep 4; done; exit 1'`;
    try {
      await step(ctx, command, 420000, `${port.name} (port ${port.targetPort}) did not become reachable`);
      await event('verify', `${port.name} answers on port ${port.targetPort}.`, `${port.name} antwortet auf Port ${port.targetPort}.`, Math.min(progress + 2, 99));
    } catch (error) {
      const logs = await execInContainer(ctx, `cd ${appDir} && ${COMPOSE} $DC ps 2>&1 | tail -c 1200; ${COMPOSE} $DC logs --tail 40 2>&1 | tail -c 2500`, 60000).catch(() => null);
      error.technical = `${error.technical || ''}\n${tail(logs?.stdout, 3500)}`.trim();
      throw error;
    }
  }
}

const COMPOSE = 'DC="docker compose"; docker compose version >/dev/null 2>&1 || DC=docker-compose;';

// 1.3.142: one app installation per Proxmox node at a time. Installs pull
// images and download server files; several at once saturated the disk of a
// node. The slot is kept until the app finished starting (max. 30 minutes),
// because that is when game servers download the largest amounts of data.
const nodeInstallSlots = new Map();
const NODE_SLOT_HOLD_MS = 30 * 60 * 1000;

function acquireNodeSlot(key) {
  let slot = nodeInstallSlots.get(key);
  if (!slot) { slot = { busy: false, queue: [] }; nodeInstallSlots.set(key, slot); }
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    const next = slot.queue.shift();
    if (next) next();
    else { slot.busy = false; nodeInstallSlots.delete(key); }
  };
  if (!slot.busy) { slot.busy = true; return { wait: null, release }; }
  return { wait: new Promise((resolve) => slot.queue.push(resolve)), release };
}

async function holdSlotUntilStarted(deploymentId, release) {
  const deadline = Date.now() + NODE_SLOT_HOLD_MS;
  try {
    while (Date.now() < deadline) {
      const row = await get('SELECT status, readiness FROM app_store_deployments WHERE id = ?', [deploymentId]);
      if (!row || row.status !== 'ready' || row.readiness !== 'starting') break;
      await new Promise((resolve) => setTimeout(resolve, 15000));
    }
  } catch (_) { /* release anyway */ } finally { release(); }
}

async function runInstall(deploymentId) {
  let slotKey = '';
  let node = '';
  try {
    const ctx = await loadDeploymentContext(deploymentId);
    for (let attempt = 0; attempt < 10 && !node; attempt += 1) {
      try { node = await liveNode(ctx); } catch (_) { await new Promise((resolve) => setTimeout(resolve, 5000)); }
    }
    if (node) slotKey = `${ctx.cluster_id}:${node}`;
  } catch (_) { /* the install itself reports a missing container */ }
  if (!slotKey) return runInstallSteps(deploymentId);
  const slot = acquireNodeSlot(slotKey);
  if (slot.wait) {
    await addDeploymentEvent(deploymentId, 'queued', `Waiting for another app installation on node ${node} to finish…`, `Warte, bis eine andere App-Installation auf Node ${node} fertig ist…`, '', 'info', 45);
    await slot.wait;
    await addDeploymentEvent(deploymentId, 'queued', 'Node is free – the installation continues.', 'Node ist frei – die Installation geht weiter.', '', 'info', 45);
  }
  let ok = false;
  try {
    await runInstallSteps(deploymentId);
    ok = true;
  } finally {
    if (ok) holdSlotUntilStarted(deploymentId, slot.release);
    else slot.release();
  }
}

async function runInstallSteps(deploymentId) {
  const ctx = await withContainerMemory(await loadDeploymentContext(deploymentId));
  const recipe = safeJson(ctx.recipe_json, null);
  if (!recipe || !recipe.slug) throw new Error('The stored app recipe is invalid');
  const values = safeJson(decrypt(ctx.values_encrypted || ''), {}) || {};
  const appDir = `/opt/${recipe.slug}`;
  const event = (phase, en, de, progress, technical = '', level = 'info', status = null) =>
    addDeploymentEvent(deploymentId, phase, en, de, technical, level, progress, status);

  await run(`UPDATE app_store_deployments SET status = 'installing', error_message = NULL, finished_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [deploymentId]);
  await event('connect', 'Waiting for the container to accept commands…', 'Warte, bis der Container Befehle annimmt…', 45);
  let ready = false;
  let lastError = '';
  for (let attempt = 0; attempt < 12 && !ready; attempt += 1) {
    try {
      const probe = await execInContainer(ctx, 'printf ready', 30000);
      ready = Number(probe.exitCode) === 0;
      if (ready) await event('connect', `Command channel ready (${probe.channel}).`, `Befehlskanal bereit (${probe.channel}).`, 48);
    } catch (error) { lastError = error.message; }
    if (!ready) await new Promise((resolve) => setTimeout(resolve, 10000));
  }
  if (!ready) throw Object.assign(new Error('The container did not accept commands'), { technical: lastError });

  await event('network', 'Checking Internet access…', 'Internetzugang wird geprüft…', 50);
  await step(ctx, 'i=0; until getent hosts deb.debian.org >/dev/null 2>&1; do i=$((i+1)); [ "$i" -ge 45 ] && exit 1; sleep 2; done', 120000, 'The container has no working DNS/Internet access');

  await event('features', 'Checking Docker support of the container…', 'Docker-Unterstützung des Containers wird geprüft…', 53);
  const featureState = await ensureDockerFeatures(ctx, event);

  await event('prerequisites', 'Installing Docker and Docker Compose…', 'Docker und Docker Compose werden installiert…', 55);
  await step(ctx, [
    'set -e; export DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8 LC_ALL=C.UTF-8;',
    'if ! command -v docker >/dev/null 2>&1 || ! { docker compose version >/dev/null 2>&1 || command -v docker-compose >/dev/null 2>&1; }; then',
    'apt-get update -q; pkgs="docker.io docker-compose ca-certificates curl gzip";',
    // Debian 13 ships the docker CLI as its own package (only recommended by docker.io).
    'if apt-cache show docker-cli >/dev/null 2>&1; then pkgs="$pkgs docker-cli"; fi;',
    'apt-get install -y -q --no-install-recommends $pkgs; fi;',
    'if ! command -v docker >/dev/null 2>&1 && apt-cache show docker-cli >/dev/null 2>&1; then apt-get install -y -q --no-install-recommends docker-cli; fi;',
    'command -v docker >/dev/null 2>&1 || { echo "The docker command-line tool is missing after the installation" >&2; exit 1; }'
  ].join(' '), 900000, 'Docker could not be installed');
  await event('prerequisites', 'Starting the Docker service…', 'Docker-Dienst wird gestartet…', 60);
  let prereq;
  try {
    prereq = await step(ctx, [
      'export LANG=C.UTF-8 LC_ALL=C.UTF-8;',
      'systemctl enable --now docker >/dev/null 2>&1 || service docker start >/dev/null 2>&1 || true;',
      'i=0; until docker info >/dev/null 2>&1; do i=$((i+1));',
      'if [ "$i" -eq 20 ]; then systemctl restart docker >/dev/null 2>&1 || true; fi;',
      'if [ "$i" -ge 45 ]; then echo "Docker daemon did not start (service: $(systemctl is-active docker 2>/dev/null || echo unknown))" >&2; docker info 2>&1 | tail -n 3 >&2;',
      '(journalctl -u docker -u containerd -n 30 --no-pager -o cat 2>/dev/null || systemctl status docker --no-pager 2>/dev/null) | tail -c 1300 >&2; exit 1; fi;',
      'sleep 2; done; docker --version; docker compose version 2>/dev/null || docker-compose version --short'
    ].join(' '), 300000, 'The Docker service did not start');
  } catch (error) {
    const log = String(error.technical || '');
    const vmid = ctx.vmid;
    if (/iptables|nf_tables|nat chain|xtables/i.test(log)) {
      error.userMessage = `Docker could not set up its network rules (iptables) in the container. Load the kernel modules on the Proxmox host (modprobe nf_tables iptable_nat ip_tables br_netfilter), then use Retry.`;
    } else if (featureState === 'connector-too-old') {
      error.userMessage = `Docker needs the keyctl container feature. Update the Tik on the Proxmox node to 1.1.0 (it then enables it automatically) or run as root on the node: pct set ${vmid} --features nesting=1,keyctl=1 && pct reboot ${vmid} – then use Retry.`;
    } else if (featureState === 'present' || featureState === 'enabled') {
      error.userMessage = 'The Docker service did not start although nesting and keyctl are enabled. See the log below for details, then use Retry.';
    } else {
      error.userMessage = `Docker needs the keyctl container feature. On the Proxmox node run as root: pct set ${vmid} --features nesting=1,keyctl=1 && pct reboot ${vmid} – then use Retry.`;
    }
    error.message = error.userMessage;
    throw error;
  }
  await event('prerequisites', 'Docker is ready.', 'Docker ist bereit.', 65, tail(prereq.stdout, 300));

  const { config, plans } = await planPublications(ctx, recipe);
  const allValues = { ...builtinValues(ctx, recipe, plans), ...values };

  await event('files', 'Writing the app configuration…', 'App-Konfiguration wird geschrieben…', 68, `dir=${appDir}`);
  await uploadFile(ctx, appDir, 'docker-compose.yml', `${render(recipe.composeYaml, allValues).replace(/\s+$/, '')}\n`);
  if (String(recipe.envTemplate || '').trim()) {
    await uploadFile(ctx, appDir, '.env', `${renderEnv(recipe.envTemplate, allValues).replace(/\s+$/, '')}\n`);
  }
  await step(ctx, `cd ${appDir} && ${COMPOSE} $DC config -q`, 60000, 'The Docker Compose file is not valid');

  await event('pull', 'Downloading container images…', 'Container-Images werden heruntergeladen…', 72);
  await step(ctx, `cd ${appDir} && ${COMPOSE} $DC pull -q`, 900000, 'Container images could not be downloaded');

  await event('start', 'Starting the app…', 'App wird gestartet…', 82);
  try {
    await step(ctx, `cd ${appDir} && ${COMPOSE} $DC up -d --remove-orphans`, 600000, 'The app could not be started');
  } catch (error) {
    const logs = await execInContainer(ctx, `cd ${appDir} && ${COMPOSE} $DC logs --tail 40 2>&1 | tail -c 3000`, 60000).catch(() => null);
    error.technical = `${error.technical || ''}\n${tail(logs?.stdout, 3000)}`.trim();
    throw error;
  }

  await runHealthChecks(ctx, recipe, appDir, event, 86);

  await event('publishing', 'Creating Public Access and credentials…', 'Öffentlicher Zugriff und Zugangsdaten werden eingerichtet…', 92, '', 'info', 'publishing');
  // 1.4.67: "Open" leads to the setup page until the primary website answers.
  await run('UPDATE app_store_deployments SET setup_state = ? WHERE id = ?', [setupInfo(recipe) ? 'pending' : '', deploymentId]);
  const published = await createPlannedPublications(ctx, config, plans);
  for (const plan of plans.filter((item) => item.publish && !item.publishable)) {
    await addDeploymentEvent(deploymentId, 'publishing', `${plan.name} was not published: ${plan.reason}.`, `${plan.name} wurde nicht veröffentlicht: ${plan.reason}.`, '', 'warning');
  }
  const primaryPlan = plans.find((plan) => plan.protocol === 'http' && plan.primary);
  if (primaryPlan && !primaryPlan.publishable) {
    await run(`UPDATE resources SET manual_public_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND COALESCE(manual_public_url,'') = ''`, [primaryPlan.publicUrl, ctx.resource_id]);
  }

  const finalValues = { ...allValues };
  const primaryPublished = published.find((item) => primaryPlan && item.key === primaryPlan.key);
  if (primaryPublished) finalValues.PUBLIC_URL = primaryPublished.url;
  await storeCredentials(ctx, recipe, finalValues);
  if ((recipe.outputs || []).length) {
    await event('outputs', 'Reading important values from the app log…', 'Wichtige Werte werden aus dem App-Log gelesen…', 96);
    const found = await extractOutputs(ctx, recipe, { attempts: 6 });
    const missing = recipe.outputs.filter((item) => !found[item.key]).map((item) => item.labelEn || item.key);
    if (missing.length) await addDeploymentEvent(deploymentId, 'outputs', `Not found in the log yet: ${missing.join(', ')}. You can read them again later in the app settings.`, `Noch nicht im Log gefunden: ${missing.join(', ')}. Sie können später in den App-Einstellungen erneut gelesen werden.`, '', 'warning');
  }

  const urls = plans.map((plan) => ({
    key: plan.key, name: plan.name, protocol: plan.protocol,
    url: published.find((item) => item.key === plan.key)?.url || plan.publicUrl,
    public: !!published.find((item) => item.key === plan.key)
  }));
  // Post-install notes only see built-in values (never user input or secrets).
  const noteValues = { ...builtinValues(ctx, recipe, plans), PUBLIC_URL: finalValues.PUBLIC_URL };
  published.forEach((item) => { noteValues[`URL_${item.key}`] = item.url; });
  const result = {
    urls,
    postInstallEn: render(recipe.postInstallEn, noteValues),
    postInstallDe: render(recipe.postInstallDe, noteValues),
    postInstallCommands: renderPostInstallCommands(recipe, noteValues)
  };
  assertNotCancelled(deploymentId);
  await run(`UPDATE app_store_deployments SET status = 'ready', phase = 'ready', progress = 100, result_json = ?, finished_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
    [JSON.stringify(result), deploymentId]);
  await addDeploymentEvent(deploymentId, 'ready', `${recipe.name} is installed.`, `${recipe.name} ist installiert.`, '', 'success', 100);
  await markReadinessStarting(deploymentId, { recipe });
  await run(`INSERT INTO audit_log (user_id, user_email, action, target, details, ip) VALUES (?, ?, 'appstore.deploy.ready', ?, ?, '')`,
    [ctx.user_id, ctx.user_email, `resource:${ctx.resource_id}`, `${recipe.name} (${recipe.slug}) on ${ctx.hostname}`]);
}

/* ------------------------------------------------------- VALUES FROM LOGS */

function readOutputs(dep) {
  try { return JSON.parse(decrypt(dep.outputs_encrypted || '')) || {}; } catch (_) { return {}; }
}

// Reads the first and the latest part of the app logs (one-time keys such as
// the TeamSpeak privilege key are printed at the very first start) and applies
// the administrator-defined patterns. Found values are stored encrypted and as
// credentials of the service.
async function extractOutputs(ctx, recipe, { attempts = 1 } = {}) {
  const outputs = recipe.outputs || [];
  const dep = await get('SELECT outputs_encrypted FROM app_store_deployments WHERE id = ?', [ctx.id]);
  const found = readOutputs(dep || {});
  if (!outputs.length) return found;
  const appDir = `/opt/${recipe.slug}`;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const logs = await execInContainer(ctx, `cd ${appDir} && ${COMPOSE} $DC logs --no-color 2>&1 | head -c 20000; echo; ${COMPOSE} $DC logs --no-color --tail 200 2>&1 | tail -c 8000`, 60000).catch(() => null);
    const text = `${logs?.stdout || ''}\n${logs?.stderr || ''}`.replace(/\x1b\[[0-9;]*m/g, '');
    for (const output of outputs) {
      if (found[output.key]) continue;
      try {
        const match = new RegExp(output.pattern, 'm').exec(text);
        const value = match ? String(match.groups ? Object.values(match.groups).find(Boolean) || match[1] || '' : match[1] || '').trim() : '';
        if (value && value.length <= 2000) found[output.key] = value;
      } catch (_) { /* invalid pattern was rejected on save */ }
    }
    if (outputs.every((item) => found[item.key])) break;
    if (attempt + 1 < attempts) await new Promise((resolve) => setTimeout(resolve, 10000));
  }
  await run('UPDATE app_store_deployments SET outputs_encrypted = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [encrypt(JSON.stringify(found)), ctx.id]);
  for (const output of outputs) {
    const value = found[output.key];
    if (!value) continue;
    const label = (output.labelEn || output.key).slice(0, 80);
    const existing = await get(`SELECT id FROM resource_credentials WHERE resource_id = ? AND label = ? AND purpose = 'general'`, [ctx.resource_id, label]);
    if (existing) await run('UPDATE resource_credentials SET secret_encrypted = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [encrypt(value), existing.id]);
    else {
      await run(`INSERT INTO resource_credentials (resource_id, label, username, secret_encrypted, url, notes, created_by, created_by_role, purpose)
        VALUES (?, ?, '', ?, '', ?, ?, 'user', 'general')`, [ctx.resource_id, label, encrypt(value), `App Store: ${recipe.name} (read from the app log)`, ctx.user_id]);
    }
  }
  return found;
}

function renderPostInstallCommands(recipe, values) {
  return (recipe.postInstallCommands || []).map((item) => ({ labelEn: item.labelEn || '', labelDe: item.labelDe || '', command: render(item.command, values) }));
}

// Every password/secret the recipe asks for (or generates) is also shown in the
// service credentials, so nothing entered during the installation gets lost.
// A matching user/email variable (ADMIN_PASSWORD -> ADMIN_USER / ADMIN_EMAIL …)
// is used as the username. Values already covered by an admin-defined
// credential ({{KEY}} in its secret) are not duplicated.
const CREDENTIAL_VARIABLE_TYPES = ['password', 'secret'];
function variableCredentialUsername(variable, variables, values) {
  const base = String(variable.key).replace(/_(PASSWORD|PASSWD|PASS|PW|PWD|SECRET|TOKEN|KEY)$/i, '');
  if (base === variable.key) return '';
  const candidates = ['USER', 'USERNAME', 'LOGIN', 'EMAIL', 'MAIL', 'NAME'].map((suffix) => `${base}_${suffix}`);
  const match = candidates.find((key) => variables.some((item) => item.key === key) && String(values[key] ?? '').trim());
  return match ? String(values[match]).trim().slice(0, 200) : '';
}

async function storeVariableCredentials(ctx, recipe, values) {
  const variables = recipe.variables || [];
  const covered = (recipe.credentials || []).map((item) => String(item.secret || '')).join('\n');
  const takenLabels = new Set((recipe.credentials || []).map((item) => render(item.label, values).slice(0, 80)));
  for (const variable of variables) {
    if (!CREDENTIAL_VARIABLE_TYPES.includes(variable.type)) continue;
    const secret = String(values[variable.key] ?? '');
    if (!secret) continue;
    if (new RegExp(`\\{\\{\\s*${variable.key}\\s*\\}\\}`).test(covered)) continue;
    let label = String(variable.labelEn || variable.key).slice(0, 80);
    if (takenLabels.has(label)) label = `${label} (${variable.key})`.slice(0, 80);
    const username = variableCredentialUsername(variable, variables, values);
    const notes = `App Store: ${recipe.name} · ${variable.key}`;
    const existing = await get(`SELECT id FROM resource_credentials WHERE resource_id = ? AND purpose = 'general' AND (notes = ? OR label = ?)`, [ctx.resource_id, notes, label]);
    if (existing) {
      await run(`UPDATE resource_credentials SET label = ?, username = ?, secret_encrypted = ?, notes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [label, username, encrypt(secret), notes, existing.id]);
    } else {
      await run(`INSERT INTO resource_credentials (resource_id, label, username, secret_encrypted, url, notes, created_by, created_by_role, purpose)
        VALUES (?, ?, ?, ?, '', ?, ?, 'user', 'general')`, [ctx.resource_id, label, username, encrypt(secret), notes, ctx.user_id]);
    }
  }
}

async function storeCredentials(ctx, recipe, values) {
  await storeVariableCredentials(ctx, recipe, values);
  for (const credential of recipe.credentials || []) {
    const label = render(credential.label, values).slice(0, 80);
    const username = render(credential.username, values).slice(0, 200);
    const secret = render(credential.secret, values);
    const url = render(credential.url, values).slice(0, 300);
    const notes = render(credential.notes, values).slice(0, 500) || `App Store: ${recipe.name}`;
    if (credential.management) {
      const existing = await get(`SELECT id FROM resource_credentials WHERE resource_id = ? AND purpose = 'management'`, [ctx.resource_id]);
      if (existing) {
        await run(`UPDATE resource_credentials SET label = ?, username = ?, secret_encrypted = ?, url = ?, notes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
          ['Management page', username, secret ? encrypt(secret) : null, url, notes, existing.id]);
      } else {
        await run(`INSERT INTO resource_credentials (resource_id, label, username, secret_encrypted, url, notes, created_by, created_by_role, purpose)
          VALUES (?, 'Management page', ?, ?, ?, ?, ?, 'user', 'management')`, [ctx.resource_id, username, secret ? encrypt(secret) : null, url, notes, ctx.user_id]);
      }
      if (url) await run('UPDATE resources SET admin_url = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [url, ctx.resource_id]);
      continue;
    }
    const existing = await get(`SELECT id FROM resource_credentials WHERE resource_id = ? AND label = ? AND purpose = 'general'`, [ctx.resource_id, label]);
    if (existing) {
      await run(`UPDATE resource_credentials SET username = ?, secret_encrypted = ?, url = ?, notes = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`,
        [username, secret ? encrypt(secret) : null, url, notes, existing.id]);
    } else {
      await run(`INSERT INTO resource_credentials (resource_id, label, username, secret_encrypted, url, notes, created_by, created_by_role, purpose)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'user', 'general')`, [ctx.resource_id, label, username, secret ? encrypt(secret) : null, url, notes, ctx.user_id]);
    }
  }
}

/* --------------------------------------------------------------- READ MODEL */

async function getDeployment(deploymentId, { userId = null, includeTechnical = false, includeSecrets = userId !== null } = {}) {
  const params = [deploymentId];
  let filter = 'd.id = ?';
  if (userId !== null) { filter += ' AND d.user_id = ?'; params.push(userId); }
  const row = await get(`SELECT d.*, c.name AS cluster_name, u.email AS user_email, u.name AS user_name,
      j.progress AS job_progress, j.status AS job_status, j.vmid AS job_vmid, j.ip AS job_ip,
      a.icon AS app_icon, a.file_manager_enabled AS app_file_manager, a.game_console_json AS app_game_console, r.public_url AS resource_public_url,
      r.id AS resource_exists, a.id AS app_exists
    FROM app_store_deployments d
    JOIN proxmox_clusters c ON c.id = d.cluster_id
    JOIN users u ON u.id = d.user_id
    LEFT JOIN provisioning_jobs j ON j.id = d.job_id
    LEFT JOIN app_store_apps a ON a.id = d.app_id
    LEFT JOIN resources r ON r.id = d.resource_id
    WHERE ${filter}`, params);
  if (!row) return null;
  // 1.4.69: setup page (e.g. Nextcloud AIO interface) with its own button.
  const setupLink = row.status === 'ready' && row.resource_id ? (await setupUrlsFor([row.resource_id]).catch(() => ({})))[String(row.resource_id)] : null;
  const recipe = safeJson(row.recipe_json, {});
  const jobEvents = row.job_id ? await all(`SELECT id, level, phase, message_en, message_de, technical_message, created_at FROM provisioning_job_events WHERE job_id = ? ORDER BY id`, [row.job_id]) : [];
  const ownEvents = await all(`SELECT id, level, phase, message_en, message_de, technical_message, created_at FROM app_store_deployment_events WHERE deployment_id = ? ORDER BY id`, [row.id]);
  const events = [
    ...jobEvents.map((event) => ({ ...event, source: 'job' })),
    ...ownEvents.map((event) => ({ ...event, source: 'app' }))
  ].sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || (a.source === b.source ? a.id - b.id : (a.source === 'job' ? -1 : 1)))
    .map((event, index, list) => ({
      id: `${event.source}-${event.id}`,
      source: event.source,
      level: event.level,
      phase: event.phase,
      // Everything after the first "ready" entry happened after the installation
      // (updates, settings changes) and is shown separately from the install log.
      afterInstall: list.findIndex((item) => item.source === 'app' && item.phase === 'ready') !== -1
        && index > list.findIndex((item) => item.source === 'app' && item.phase === 'ready'),
      messageEn: event.message_en,
      messageDe: event.message_de,
      ...(includeTechnical || (event.level === 'error' && event.source === 'app') ? { technical: event.technical_message || '' } : {}),
      createdAt: event.created_at
    }));
  let progress = Number(row.progress || 0);
  if (row.status === 'provisioning') progress = Math.max(progress, Math.round(Number(row.job_progress || 0) * 0.4));
  const result = safeJson(row.result_json, {}) || {};
  return {
    id: row.id,
    appId: row.app_id,
    appSlug: row.app_slug,
    appName: row.app_name,
    appLogoUrl: row.app_icon
      ? `/app-store/logos/app/${row.app_id}?v=${logoHash(row.app_icon)}`
      : (recipe.icon && String(recipe.icon).startsWith('data:') ? `/app-store/logos/deployment/${row.id}?v=${logoHash(recipe.icon)}` : ''),
    userId: row.user_id,
    userEmail: row.user_email,
    userName: row.user_name,
    clusterId: row.cluster_id,
    clusterName: row.cluster_name,
    hostname: row.hostname,
    status: row.status,
    phase: row.phase,
    progress,
    error: row.error_message || '',
    warnings: Number(row.warnings || 0),
    jobId: row.job_id,
    resourceId: row.resource_id,
    vmid: row.job_vmid || null,
    ip: row.job_ip || '',
    urls: Array.isArray(result.urls) ? result.urls : [],
    publicUrl: row.resource_public_url || (Array.isArray(result.urls) ? (result.urls.find((item) => item.protocol === 'http')?.url || '') : ''),
    postInstallEn: row.status === 'ready' ? (result.postInstallEn ?? recipe.postInstallEn ?? '') : '',
    postInstallDe: row.status === 'ready' ? (result.postInstallDe ?? recipe.postInstallDe ?? '') : '',
    postInstallCommands: row.status === 'ready' ? (Array.isArray(result.postInstallCommands) ? result.postInstallCommands : (recipe.postInstallCommands || [])) : [],
    retryable: row.status === 'failed' && !!row.resource_id,
    // 1.5.30: the server entry of a finished installation was removed (container may still run)
    orphaned: ['ready', 'failed'].includes(row.status) && !!row.resource_id && !row.resource_exists,
    // 1.5.30: the catalog entry was deleted; it can be restored from the stored recipe
    appMissing: !recipe.custom && !!row.app_id && !row.app_exists,
    custom: !!recipe.custom,
    images: extractImages(recipe.composeYaml, recipe.variables || [], (() => {
      try { return row.values_encrypted ? (safeJson(decrypt(row.values_encrypted), {}) || {}) : {}; } catch (_) { return {}; }
    })()),
    outputs: (() => {
      const values = includeSecrets ? readOutputs(row) : {};
      return (recipe.outputs || []).map((output) => ({
        key: output.key, labelEn: output.labelEn, labelDe: output.labelDe, hintEn: output.hintEn || '', hintDe: output.hintDe || '',
        secret: output.secret !== false,
        found: includeSecrets ? !!values[output.key] : undefined,
        ...(includeSecrets && values[output.key] ? { value: values[output.key] } : {})
      }));
    })(),
    hasSettings: row.status === 'ready' && !!row.resource_id,
    fileManager: row.status === 'ready' && !!row.resource_id && Number(row.app_file_manager || 0) === 1,
    gameConsole: row.status === 'ready' && !!row.resource_id && gameConsoleFromRow(row.app_game_console).enabled,
    readiness: row.status === 'ready' ? (row.readiness || 'ready') : '',
    setupPending: row.status === 'ready' && row.setup_state === 'pending' && !!setupLink,
    setupUrl: setupLink?.url || '',
    readinessMessage: row.status === 'ready' ? (row.readiness_message || '') : '',
    readinessSince: row.status === 'ready' ? (row.readiness_started_at || null) : null,
    autoUpdate: Number(row.auto_update || 0) === 1,
    updateStatus: row.update_status || 'idle',
    updateMessage: row.update_message || '',
    updateInfo: safeJson(row.update_info_json, null),
    lastCheckAt: row.last_check_at || null,
    lastUpdateAt: row.last_update_at || null,
    updatable: row.status === 'ready' && !!row.resource_id,
    requestedBy: row.requested_by,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
    events
  };
}

async function listDeployments({ userId = null, limit = 50, includeTechnical = false } = {}) {
  const params = [];
  let filter = '1 = 1';
  if (userId !== null) {
    filter = `d.user_id = ? AND ((d.resource_id IS NOT NULL AND EXISTS (SELECT 1 FROM resources r WHERE r.id = d.resource_id)) OR d.status IN (${ACTIVE_STATUSES.map(() => '?').join(',')}) OR (d.status = 'failed' AND d.updated_at > datetime('now', '-7 days')))`;
    params.push(userId, ...ACTIVE_STATUSES);
  }
  params.push(Math.min(Math.max(Number(limit) || 50, 1), 200));
  const rows = await all(`SELECT d.id FROM app_store_deployments d WHERE ${filter} ORDER BY d.id DESC LIMIT ?`, params);
  // 1.5.43: a user sees per server only the installation that really belongs to it.
  // Older or wrongly linked installations of the same server are hidden (see staleAppLinks).
  const hidden = userId !== null && staleLinkCheckEnabled() ? await staleAppLinks().catch(() => new Map()) : new Map();
  const items = [];
  for (const row of rows) {
    if (hidden.has(Number(row.id))) continue;
    items.push(await getDeployment(row.id, { includeTechnical }));
  }
  return items.filter(Boolean);
}

/* -------------------------------------------------------------- CUSTOM APPS */

// 1.3.162: a user's own Docker Compose file. It runs through the normal
// installation (own Debian container, Docker, compose up) but is not part of
// the catalog; the recipe lives only in the installation.
const CUSTOM_MAX_PORTS = 10;

function customSlug(name) {
  const base = String(name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30).replace(/-+$/g, '');
  return `custom-${base || 'app'}`;
}

// Published host ports of a compose file ("8080:80", "127.0.0.1:8080:80/udp",
// long syntax "published: 8080"). Ranges and container-only ports are skipped.
function composeHostPorts(composeYaml) {
  const lines = String(composeYaml || '').split('\n');
  const found = [];
  let portsIndent = -1;
  let pendingLong = null;
  const push = (port, protocol) => {
    const number = Number(port);
    if (!Number.isInteger(number) || number < 1 || number > 65535) return;
    if (!found.some((item) => item.port === number && item.protocol === protocol)) found.push({ port: number, protocol });
  };
  const flushLong = () => { if (pendingLong && pendingLong.port) push(pendingLong.port, pendingLong.protocol); pendingLong = null; };
  for (const line of lines) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const indent = line.length - line.trimStart().length;
    const header = line.match(/^(\s*)ports\s*:\s*(?:#.*)?$/);
    if (header) { flushLong(); portsIndent = header[1].length; continue; }
    if (portsIndent < 0) continue;
    if (indent <= portsIndent && !line.trim().startsWith('-')) { flushLong(); portsIndent = -1; continue; }
    if (indent < portsIndent) { flushLong(); portsIndent = -1; continue; }
    const text = line.trim();
    const shortForm = text.match(/^-\s*["']?(\d{1,5})(?::(\d{1,5}))?(?:\/(tcp|udp))?["']?\s*(?:#.*)?$/);
    const withIp = text.match(/^-\s*["']?[\d.]+:(\d{1,5}):(\d{1,5})(?:\/(tcp|udp))?["']?\s*(?:#.*)?$/);
    if (withIp) { flushLong(); push(withIp[1], withIp[3] || 'tcp'); continue; }
    if (shortForm) {
      flushLong();
      if (shortForm[2]) push(shortForm[1], shortForm[3] || 'tcp'); // HOST:CONTAINER
      continue;
    }
    if (/^-\s*/.test(text)) { flushLong(); pendingLong = { port: null, protocol: 'tcp' }; }
    const published = text.replace(/^-\s*/, '').match(/^published\s*:\s*["']?(\d{1,5})["']?/);
    const protocol = text.replace(/^-\s*/, '').match(/^protocol\s*:\s*["']?(tcp|udp)["']?/);
    if (pendingLong && published) pendingLong.port = published[1];
    if (pendingLong && protocol) pendingLong.protocol = protocol[1];
  }
  flushLong();
  return found;
}

function buildCustomRecipe(input = {}, existing = null) {
  const name = cleanText(input.name ?? existing?.name, 60, 'Name', { required: true });
  const composeYaml = String(input.composeYaml ?? existing?.composeYaml ?? '').replace(/\r\n/g, '\n');
  const envTemplate = String(input.envTemplate ?? (existing?.customEnvEncrypted ? decrypt(existing.customEnvEncrypted) : (existing?.envTemplate || ''))).replace(/\r\n/g, '\n');
  const webPortRaw = input.webPort === undefined ? existing?.customWebPort : input.webPort;
  const webPort = webPortRaw === null || webPortRaw === undefined || webPortRaw === '' ? null : cleanInt(webPortRaw, 1, 65535, 'Web port', null);
  const publishWeb = input.publishWeb === undefined ? (existing ? existing.customPublishWeb !== false : true) : !!input.publishWeb;
  const ports = [];
  if (webPort) ports.push({ key: 'WEB', name: 'Web', protocol: 'http', targetPort: webPort, publish: publishWeb, check: true, primary: true, targetMethod: input.webHttps === undefined ? ((existing?.ports || []).find((item) => item.key === 'WEB')?.targetMethod || 'http') : (input.webHttps ? 'https' : 'http') });
  for (const item of composeHostPorts(composeYaml)) {
    if (ports.length >= CUSTOM_MAX_PORTS) break;
    if (webPort && item.port === webPort && item.protocol === 'tcp') continue;
    ports.push({ key: `P${item.port}${item.protocol === 'udp' ? 'U' : ''}`, name: `Port ${item.port}${item.protocol === 'udp' ? ' (UDP)' : ''}`, protocol: item.protocol, targetPort: item.port, publish: false, check: false });
  }
  // Same validation as catalog recipes (compose size, tabs, services:, .env lines, placeholders).
  const normalized = normalizeAppInput({
    slug: existing?.slug || customSlug(name), name, composeYaml, envTemplate, ports, variables: [], credentials: [], outputs: [],
    readiness: { type: 'auto' }, enabled: false, minCores: 1, minMemoryMb: 1024, minDiskGb: 4
  });
  // The .env of a custom app can hold passwords: stored encrypted, decrypted
  // only for the installation (loadDeploymentContext) and the editor.
  return {
    ...normalized,
    envTemplate: '',
    customEnvEncrypted: normalized.envTemplate ? encrypt(normalized.envTemplate) : '',
    id: null,
    custom: true,
    customWebPort: webPort,
    customPublishWeb: publishWeb,
    category: 'Custom',
    revision: (Number(existing?.revision) || 0) + 1
  };
}

// Logo and website of a custom app: an image URL is downloaded once and kept
// in the recipe (served by /app-store/logos/deployment/:id); without one the
// logo is discovered from the website.
async function withCustomBranding(recipe, input = {}, existing = null) {
  const websiteUrl = cleanText(input.websiteUrl === undefined ? (existing?.websiteUrl || '') : input.websiteUrl, 300, 'Website');
  if (websiteUrl && !/^https?:\/\/[^\s"'<>]+$/i.test(websiteUrl)) throw bad('Website must be an http(s) URL');
  const logoUrl = cleanText(input.logoUrl === undefined ? (existing?.customLogoUrl || '') : input.logoUrl, 500, 'Logo URL');
  if (logoUrl && !/^https?:\/\/[^\s"'<>]+$/i.test(logoUrl)) throw bad('Logo must be an http(s) image URL');
  let icon = '';
  const logoChanged = logoUrl !== (existing?.customLogoUrl || '');
  const websiteChanged = websiteUrl !== (existing?.websiteUrl || '');
  if (!logoChanged && !websiteChanged && existing?.icon) icon = existing.icon;
  else if (logoUrl) {
    try { icon = (await fetchLogo(logoUrl)).dataUrl; }
    catch (error) { throw bad(`The logo could not be downloaded: ${error.message}`); }
  } else if (websiteUrl) {
    try { icon = (await discoverLogo(websiteUrl)).dataUrl; } catch (_) { icon = ''; }
  }
  return { ...recipe, websiteUrl, customLogoUrl: logoUrl, icon };
}

async function requestCustomDeployment({ userId, name, hostname, composeYaml, envTemplate = '', webPort = null, publishWeb = true, webHttps = false, websiteUrl = '', logoUrl = '', clusterId, cores, memoryMb, diskGb, requestedBy = 'user' }) {
  if (isSystemUpdateDraining()) throw new AppError('A portal update is waiting to be installed. Please try again in a few minutes.', HTTP_STATUS.SERVICE_UNAVAILABLE || 503);
  const settings = await getAppStoreSettings();
  if (!settings.enabled || !settings.customApps) throw new AppError('Custom apps are not enabled', HTTP_STATUS.FORBIDDEN);
  const user = await get('SELECT id, role FROM users WHERE id = ?', [userId]);
  if (!(await appOwnerAllowed(user))) throw bad('Custom apps can only be created for regular users');
  const recipe = await withCustomBranding(buildCustomRecipe({ name, composeYaml, envTemplate, webPort, publishWeb, webHttps }), { websiteUrl, logoUrl });
  const cluster = (await eligibleClusters(settings)).find((item) => Number(item.clusterId) === Number(clusterId));
  if (!cluster) throw bad('Choose a cluster that is enabled for apps');
  if (!cluster.available) throw bad(cluster.unavailableReason);
  const cleanHostname = String(hostname || '').trim().toLowerCase();
  if (!HOSTNAME_PATTERN.test(cleanHostname)) throw bad('Hostname is invalid');
  const safeCores = cleanInt(cores, 1, cluster.maxCores, 'CPU cores', 1);
  const safeMemory = cleanInt(memoryMb, 1024, cluster.maxMemoryMb, 'RAM', Math.min(2048, cluster.maxMemoryMb));
  if (safeMemory % 1024 !== 0) throw bad('RAM must be a whole GB');
  const safeDisk = cleanInt(diskGb, 4, cluster.maxDiskGb, 'Disk', Math.min(10, cluster.maxDiskGb));
  await assertClusterRamForApp(cluster, safeMemory);
  const active = await get(`SELECT COUNT(*) AS count FROM app_store_deployments WHERE user_id = ? AND status IN (${ACTIVE_STATUSES.map(() => '?').join(',')})`, [userId, ...ACTIVE_STATUSES]);
  if (Number(active?.count || 0) >= MAX_ACTIVE_DEPLOYMENTS_PER_USER) throw new AppError(`At most ${MAX_ACTIVE_DEPLOYMENTS_PER_USER} app installations can run at the same time`, HTTP_STATUS.CONFLICT);

  const result = await run(`INSERT INTO app_store_deployments
    (app_id, app_slug, app_name, user_id, cluster_id, hostname, status, phase, progress, values_encrypted, recipe_json, requested_by)
    VALUES (NULL, ?, ?, ?, ?, ?, 'queued', 'queued', 0, ?, ?, ?)`,
  [recipe.slug, recipe.name, userId, cluster.clusterId, cleanHostname, encrypt(JSON.stringify({})), JSON.stringify(recipe), requestedBy]);
  const deploymentId = result.lastID;
  await addDeploymentEvent(deploymentId, 'queued', `Custom app ${recipe.name} requested.`, `Eigene App ${recipe.name} angefordert.`, `ports=${recipe.ports.map((item) => `${item.targetPort}/${item.protocol}`).join(',') || 'none'}`, 'info', 1);
  const { createJob } = require('./provisioningJobService');
  let job;
  try {
    job = await createJob({
      userId, clusterId: cluster.clusterId, templateProfileId: null, hostname: cleanHostname,
      cores: safeCores, memoryMb: safeMemory, diskGb: safeDisk, rootPassword: generateSecret(24),
      appDeploymentId: deploymentId, appOsVersion: settings.debianVersion
    });
  } catch (error) {
    await failDeployment(deploymentId, `Container provisioning could not be queued: ${error.message}`);
    throw error;
  }
  await run(`UPDATE app_store_deployments SET job_id = ?, status = 'provisioning', phase = 'provisioning', started_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [job.id, deploymentId]);
  return getDeployment(deploymentId);
}

async function customAppClusters() {
  const settings = await getAppStoreSettings();
  if (!settings.enabled || !settings.customApps) return [];
  return (await eligibleClusters(settings)).filter((item) => item.available)
    .map(({ clusterId, clusterName, maxCores, maxMemoryMb, maxDiskGb }) => ({ clusterId, clusterName, maxCores, maxMemoryMb, maxDiskGb }));
}

async function customDeploymentRow(deploymentId, userId = null) {
  const row = await get(`SELECT * FROM app_store_deployments WHERE id = ?${userId !== null ? ' AND user_id = ?' : ''}`, userId !== null ? [deploymentId, userId] : [deploymentId]);
  if (!row) throw new AppError('App installation not found', HTTP_STATUS.NOT_FOUND);
  const recipe = safeJson(row.recipe_json, {}) || {};
  if (!recipe.custom) throw new AppError('This is not a custom app', HTTP_STATUS.BAD_REQUEST);
  return { row, recipe };
}

async function getCustomApp(deploymentId, { userId = null } = {}) {
  const { row, recipe } = await customDeploymentRow(deploymentId, userId);
  return {
    id: row.id, userId: row.user_id, name: recipe.name, hostname: row.hostname, status: row.status,
    composeYaml: recipe.composeYaml || '', envTemplate: recipe.customEnvEncrypted ? decrypt(recipe.customEnvEncrypted) : (recipe.envTemplate || ''),
    webPort: recipe.customWebPort || null, publishWeb: recipe.customPublishWeb !== false,
    webHttps: (recipe.ports || []).some((item) => item.key === 'WEB' && item.targetMethod === 'https'),
    ports: (recipe.ports || []).map(({ key, name, protocol, targetPort, publish }) => ({ key, name, protocol, targetPort, publish })),
    revision: recipe.revision || 1, updateStatus: row.update_status || 'idle',
    websiteUrl: recipe.websiteUrl || '', logoUrl: recipe.customLogoUrl || '',
    logoPath: recipe.icon ? `/app-store/logos/deployment/${row.id}?v=${logoHash(recipe.icon)}` : ''
  };
}

async function listCustomApps({ userId = null } = {}) {
  const rows = await all(`SELECT id FROM app_store_deployments WHERE app_id IS NULL AND recipe_json LIKE '%"custom":true%'${userId !== null ? ' AND user_id = ?' : ''} AND status != 'cancelled' ORDER BY id DESC LIMIT 200`, userId !== null ? [userId] : []);
  const items = [];
  for (const row of rows) { try { items.push(await getCustomApp(row.id)); } catch (_) { /* skip */ } }
  return items;
}

// Saves a changed compose file / .env and applies it: a running app is
// reconfigured (compose up --remove-orphans), a failed one is installed again.
async function updateCustomApp(deploymentId, input = {}, { userId = null } = {}) {
  if (isSystemUpdateDraining()) throw new AppError('A portal update is waiting to be installed. Please try again in a few minutes.', HTTP_STATUS.SERVICE_UNAVAILABLE || 503);
  const { row, recipe } = await customDeploymentRow(deploymentId, userId);
  if (ACTIVE_STATUSES.includes(row.status)) throw new AppError('The app is still being installed', HTTP_STATUS.CONFLICT);
  if (UPDATE_ACTIVE.includes(row.update_status) || activeUpdates.has(Number(row.id))) throw new AppError('An update or settings change is already running for this app', HTTP_STATUS.CONFLICT);
  if (!row.resource_id) throw new AppError('The container of this app no longer exists; create the app again', HTTP_STATUS.CONFLICT);
  const next = await withCustomBranding(buildCustomRecipe(input, recipe), input, recipe);
  await run('UPDATE app_store_deployments SET recipe_json = ?, app_name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [JSON.stringify(next), next.name, row.id]);
  await addDeploymentEvent(row.id, 'settings', `Custom app changed (revision ${next.revision}).`, `Eigene App geändert (Revision ${next.revision}).`, '', 'info');
  if (row.status === 'failed') {
    await addDeploymentEvent(row.id, 'retry', 'Installation restarted with the changed file.', 'Installation wird mit der geänderten Datei neu gestartet.', '', 'info', 45, 'installing');
    startInstall(row.id);
  } else {
    await setUpdateState(row.id, 'updating', null);
    runUpdateTask(row.id, () => performReconfigure(row.id));
  }
  return getCustomApp(row.id);
}

/**
 * 1.3.160: cancel a running installation and take everything back: the
 * provisioning job, Public Access entries (Pangolin), the container on
 * Proxmox and all portal records of it. A command that is running right now
 * is stopped by stopping the container; the install loop then rolls back.
 */
async function cancelDeployment(deploymentId, { userId = null } = {}) {
  const dep = await getDeployment(deploymentId, { userId });
  if (!dep) throw new AppError('App installation not found', HTTP_STATUS.NOT_FOUND);
  if (dep.status === 'cancelling') return dep;
  if (!CANCELLABLE_STATUSES.includes(dep.status)) throw new AppError('Only running installations can be cancelled', HTTP_STATUS.CONFLICT);
  const id = Number(dep.id);
  cancelRequested.add(id);
  await addDeploymentEvent(id, 'cancelling', 'Cancelling – everything that was created is being removed…', 'Wird abgebrochen – alles, was angelegt wurde, wird entfernt…', '', 'warning', null, 'cancelling');

  // Still waiting in the provisioning queue: nothing exists yet.
  if (dep.jobId) {
    const queued = await run(`UPDATE provisioning_jobs SET status = 'failed', phase = 'cancelled', error_message = 'Cancelled by the user', root_password_encrypted = '', finished_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND status = 'queued'`, [dep.jobId]);
    if (queued.changes) { await rollbackDeployment(id); return getDeployment(id, { userId }); }
    const job = await get('SELECT status FROM provisioning_jobs WHERE id = ?', [dep.jobId]);
    // The container is being created right now: Proxmox tasks cannot be
    // interrupted safely, the rollback follows when the job has finished.
    if (job && job.status === 'running') return getDeployment(id, { userId });
  }

  if (activeInstalls.has(id)) {
    // Stop the container so a long command (image download) ends right away.
    try {
      const ctx = await loadDeploymentContext(id);
      const live = (await getAllContainers(ctx.cluster_url, ctx.apiToken)).find((item) => String(item.vmid) === String(ctx.vmid) && item.type === 'lxc');
      if (live?.node && live.status === 'running') await powerAction(ctx.cluster_url, ctx.apiToken, live.node, 'lxc', live.vmid, 'stop');
    } catch (_) { /* the rollback removes it anyway */ }
    // Safety net: if the install loop does not finish, roll back anyway.
    setTimeout(() => {
      if (cancelRequested.has(id) && !rollingBack.has(id)) {
        activeInstalls.delete(id);
        rollbackDeployment(id).catch(() => {});
      }
    }, 10 * 60 * 1000).unref?.();
    return getDeployment(id, { userId });
  }

  await rollbackDeployment(id);
  return getDeployment(id, { userId });
}

async function rollbackDeployment(deploymentId) {
  const id = Number(deploymentId);
  if (rollingBack.has(id)) return;
  rollingBack.add(id);
  const problems = [];
  try {
    const dep = await get('SELECT * FROM app_store_deployments WHERE id = ?', [id]);
    if (!dep) return;
    if (!dep.resource_id && dep.job_id) {
      const finished = await get(`SELECT resource_id FROM provisioning_jobs WHERE id = ? AND status = 'success'`, [dep.job_id]);
      if (finished?.resource_id) dep.resource_id = finished.resource_id;
    }
    const resource = dep.resource_id ? await get(`SELECT r.*, c.url AS cluster_url, c.api_token, pm.id AS provisioned_id
      FROM resources r JOIN proxmox_clusters c ON c.id = r.cluster_id
      LEFT JOIN provisioned_machines pm ON pm.cluster_id = r.cluster_id AND CAST(pm.vmid AS TEXT) = CAST(r.container_id AS TEXT)
      WHERE r.id = ?`, [dep.resource_id]) : null;
    if (resource) {
      const publications = await all('SELECT * FROM resource_publications WHERE resource_id = ?', [resource.id]);
      if (publications.length) {
        const { deletePublication } = require('./pangolinService');
        const config = await getPangolinConfig(resource.cluster_id).catch(() => null);
        for (const publication of publications) {
          try { if (config) await deletePublication(config, publication); }
          catch (error) { problems.push(`Public Access ${publication.subdomain || publication.id}: ${error.message}`); }
        }
        await run('DELETE FROM resource_publications WHERE resource_id = ?', [resource.id]);
      }
      try {
        const apiToken = decrypt(resource.api_token);
        const live = (await getAllContainers(resource.cluster_url, apiToken)).find((item) => String(item.vmid) === String(resource.container_id) && item.type === 'lxc');
        if (live) {
          const { destroyProxmoxResource } = require('./proxmoxService');
          const result = await destroyProxmoxResource(resource.cluster_url, apiToken, live.node, 'lxc', live.vmid);
          if (result.upid) await waitForProxmoxTask(createProxmoxClient(resource.cluster_url, apiToken), live.node, result.upid, 180000).catch(() => {});
        }
      } catch (error) { problems.push(`Container ${resource.container_id}: ${error.message}`); }
      await run('DELETE FROM resource_credentials WHERE resource_id = ?', [resource.id]);
      await run('DELETE FROM resources WHERE id = ?', [resource.id]);
      if (resource.provisioned_id) await run('DELETE FROM provisioned_machines WHERE id = ?', [resource.provisioned_id]);
      require('./ownNetworkService').scheduleOwnNetworkSync();
      liveNodeCache.delete(`${resource.cluster_id}:${resource.container_id}`);
    } else if (dep.job_id) {
      // The job failed half-way: remove a container it may have left behind.
      const job = await get('SELECT j.vmid, c.url, c.api_token FROM provisioning_jobs j JOIN proxmox_clusters c ON c.id = j.cluster_id WHERE j.id = ?', [dep.job_id]);
      if (job?.vmid) {
        try {
          const apiToken = decrypt(job.api_token);
          const live = (await getAllContainers(job.url, apiToken)).find((item) => String(item.vmid) === String(job.vmid) && item.type === 'lxc');
          const known = await get('SELECT id FROM provisioned_machines WHERE cluster_id = ? AND CAST(vmid AS TEXT) = CAST(? AS TEXT)', [dep.cluster_id, job.vmid]);
          if (live && !known) {
            const { destroyProxmoxResource } = require('./proxmoxService');
            await destroyProxmoxResource(job.url, apiToken, live.node, 'lxc', live.vmid);
          }
        } catch (error) { problems.push(`Container ${job.vmid}: ${error.message}`); }
      }
    }
    const technical = problems.join('\n');
    await run(`INSERT INTO app_store_deployment_events (deployment_id, level, phase, message_en, message_de, technical_message)
      VALUES (?, ?, 'cancelled', ?, ?, ?)`, [id, problems.length ? 'warning' : 'success',
      problems.length ? 'Installation cancelled. Some parts could not be removed automatically (see details).' : 'Installation cancelled – the container and everything created for it were removed.',
      problems.length ? 'Installation abgebrochen. Einige Teile konnten nicht automatisch entfernt werden (siehe Details).' : 'Installation abgebrochen – der Container und alles, was dafür angelegt wurde, wurden entfernt.',
      technical.slice(0, 4000)]);
    await run(`UPDATE app_store_deployments SET status = 'cancelled', phase = 'cancelled', resource_id = NULL, error_message = ?, update_status = 'idle',
      finished_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [problems.length ? problems.join('; ').slice(0, 800) : null, id]);
  } finally {
    rollingBack.delete(id);
    cancelRequested.delete(id);
  }
}

async function retryDeployment(deploymentId, { userId = null } = {}) {
  if (isSystemUpdateDraining()) throw new AppError('A portal update is waiting to be installed. Please try again in a few minutes.', HTTP_STATUS.SERVICE_UNAVAILABLE || 503);
  const dep = await getDeployment(deploymentId, { userId });
  if (!dep) throw new AppError('App installation not found', HTTP_STATUS.NOT_FOUND);
  if (dep.status !== 'failed') throw new AppError('Only failed installations can be retried', HTTP_STATUS.CONFLICT);
  if (!dep.resourceId) throw new AppError('The container of this installation no longer exists; install the app again', HTTP_STATUS.CONFLICT);
  await addDeploymentEvent(dep.id, 'retry', 'Installation restarted.', 'Installation wird erneut gestartet.', '', 'info', 45, 'installing');
  startInstall(dep.id);
  return getDeployment(dep.id, { userId });
}

async function dismissDeployment(deploymentId, { userId = null } = {}) {
  const dep = await getDeployment(deploymentId, { userId });
  if (!dep) throw new AppError('App installation not found', HTTP_STATUS.NOT_FOUND);
  if (ACTIVE_STATUSES.includes(dep.status)) throw new AppError('Running installations cannot be removed from the list', HTTP_STATUS.CONFLICT);
  // The entry can be removed once its service is gone (e.g. deleted together
  // with a failed installation).
  if (dep.resourceId && await get('SELECT id FROM resources WHERE id = ?', [dep.resourceId])) {
    throw new AppError('Delete the service first; the installation entry is removed with it', HTTP_STATUS.CONFLICT);
  }
  await run('DELETE FROM app_store_deployments WHERE id = ?', [dep.id]);
  return true;
}

async function resumeAppStoreDeployments() {
  try {
    // 1.3.160: a cancellation interrupted by a restart is finished now.
    const cancelling = await all(`SELECT d.id, j.status AS job_status FROM app_store_deployments d LEFT JOIN provisioning_jobs j ON j.id = d.job_id WHERE d.status = 'cancelling'`);
    for (const row of cancelling) {
      cancelRequested.add(Number(row.id));
      if (row.job_status === 'running') continue; // the job reports back when it ends
      if (row.job_status === 'queued') await run(`UPDATE provisioning_jobs SET status = 'failed', phase = 'cancelled', error_message = 'Cancelled by the user', finished_at = CURRENT_TIMESTAMP WHERE id = (SELECT job_id FROM app_store_deployments WHERE id = ?) AND status = 'queued'`, [row.id]);
      rollbackDeployment(row.id).catch((error) => console.error(`App Store rollback ${row.id} failed:`, error.message));
    }
    await run(`UPDATE app_store_deployments SET update_status = 'failed', update_message = 'Backend restarted during the update; start it again'
      WHERE update_status IN ('checking','updating')`);
    await run(`UPDATE app_store_deployments SET status = 'failed', phase = 'failed', error_message = 'Backend restarted during the installation; use Retry to continue',
      finished_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE status IN ('installing','publishing')`);
    await run(`UPDATE app_store_deployments SET status = 'failed', phase = 'failed', error_message = COALESCE((SELECT error_message FROM provisioning_jobs j WHERE j.id = app_store_deployments.job_id), 'Container provisioning failed'),
      finished_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
      WHERE status IN ('queued','provisioning') AND (job_id IS NULL OR EXISTS (SELECT 1 FROM provisioning_jobs j WHERE j.id = app_store_deployments.job_id AND j.status = 'failed'))`);
    const succeeded = await all(`SELECT d.id, j.resource_id FROM app_store_deployments d JOIN provisioning_jobs j ON j.id = d.job_id
      WHERE d.status = 'provisioning' AND j.status = 'success' AND j.resource_id IS NOT NULL`);
    succeeded.forEach((row) => onProvisioningSucceeded(row.id, row.resource_id));
  } catch (error) {
    console.error('App Store recovery failed:', error.message);
  }
}

/* ----------------------------------------------------------------- UPDATES */

const activeUpdates = new Set();
const UPDATE_ACTIVE = ['checking', 'updating'];

async function setUpdateState(deploymentId, status, message = null, extra = {}) {
  const sets = ['update_status = ?', 'update_message = ?', 'updated_at = CURRENT_TIMESTAMP'];
  const params = [status, message];
  for (const [column, value] of Object.entries(extra)) {
    if (!['update_info_json', 'last_check_at', 'last_update_at', 'last_auto_run_at'].includes(column)) continue;
    if (value === 'NOW') sets.push(`${column} = CURRENT_TIMESTAMP`);
    else { sets.push(`${column} = ?`); params.push(value); }
  }
  params.push(deploymentId);
  await run(`UPDATE app_store_deployments SET ${sets.join(', ')} WHERE id = ?`, params);
}

// Compares the stored recipe snapshot with the current catalog entry and
// reports whether it can be applied without new user input.
async function recipeUpdateInfo(dep) {
  const recipe = safeJson(dep.recipe_json, {}) || {};
  if (!dep.app_id) return { available: false };
  const row = await get('SELECT * FROM app_store_apps WHERE id = ?', [dep.app_id]);
  if (!row) return { available: false };
  const app = appFromRow(row);
  if (Number(app.revision) <= Number(recipe.revision || 0)) return { available: false, currentRevision: recipe.revision || 1 };
  const values = safeJson(decrypt(dep.values_encrypted || ''), {}) || {};
  const missing = app.variables
    .filter((variable) => variable.type !== 'secret' && variable.required && variable.default === undefined && !String(values[variable.key] ?? '').trim())
    .map((variable) => variable.labelEn || variable.key);
  if (recipe.slug && app.slug !== recipe.slug) {
    return { available: true, currentRevision: recipe.revision || 1, revision: app.revision, blocked: 'The app slug changed; reinstall the app to use the new recipe' };
  }
  return {
    available: true,
    currentRevision: recipe.revision || 1,
    revision: app.revision,
    ...(missing.length ? { blocked: `Fill in the new settings in the app settings: ${missing.join(', ')}` } : {})
  };
}

async function assertUpdatable(deploymentId, userId) {
  if (isSystemUpdateDraining()) throw new AppError('A portal update is waiting to be installed. Please try again in a few minutes.', HTTP_STATUS.SERVICE_UNAVAILABLE || 503);
  const dep = await get(`SELECT * FROM app_store_deployments WHERE id = ? AND (? IS NULL OR user_id = ?)`, [deploymentId, userId, userId]);
  if (!dep) throw new AppError('App installation not found', HTTP_STATUS.NOT_FOUND);
  if (dep.status !== 'ready' || !dep.resource_id) throw new AppError('Only finished installations can be updated', HTTP_STATUS.CONFLICT);
  if (UPDATE_ACTIVE.includes(dep.update_status) || activeUpdates.has(Number(dep.id))) throw new AppError('An update check or update is already running for this app', HTTP_STATUS.CONFLICT);
  return dep;
}

function runUpdateTask(deploymentId, task) {
  activeUpdates.add(Number(deploymentId));
  setImmediate(async () => {
    try { await task(); }
    catch (error) {
      const message = String(error.userMessage || error.message || 'Update failed').slice(0, 500);
      await addDeploymentEvent(deploymentId, 'update', `Update failed: ${message}`, `Update fehlgeschlagen: ${message}`, error.technical || '', 'error').catch(() => {});
      await setUpdateState(deploymentId, 'failed', message).catch(() => {});
    } finally {
      activeUpdates.delete(Number(deploymentId));
    }
  });
}

// 1.5.32: never write an app into a server that does not hold it (e.g. a wrongly linked installation).
async function assertAppFolder(ctx, appDir) {
  try {
    await step(ctx, `test -f ${appDir}/docker-compose.yml || test -f ${appDir}/compose.yml || test -f ${appDir}/docker-compose.yaml || test -f ${appDir}/compose.yaml`, 60000, 'The app was not found on this server');
  } catch (error) {
    const err = new AppError(`The app was not found on this server (${appDir} is missing)`, HTTP_STATUS.CONFLICT);
    err.userMessage = 'The app was not found on this server';
    err.technical = error.technical || error.message || '';
    throw err;
  }
}

async function performUpdateCheck(deploymentId) {
  const ctx = await loadDeploymentContext(deploymentId);
  const recipe = safeJson(ctx.recipe_json, {}) || {};
  const appDir = `/opt/${recipe.slug}`;
  await setUpdateState(deploymentId, 'checking', null);
  await assertAppFolder(ctx, appDir);
  // Pulling is the only portable way to learn about new image versions with
  // both Compose v1 and v2; the downloaded images make the update itself fast.
  const result = await step(ctx, [
    `cd ${appDir} && ${COMPOSE}`,
    '$DC pull -q >/dev/null 2>&1 || { echo "Image download failed" >&2; exit 3; };',
    'n=0; for c in $($DC ps -q); do set -- $(docker inspect -f \'{{.Image}} {{.Config.Image}}\' "$c");',
    'cur=$(docker image inspect -f \'{{.Id}}\' "$2" 2>/dev/null);',
    'if [ -n "$cur" ] && [ "$cur" != "$1" ]; then echo "UPDATE $2"; n=$((n+1)); fi; done; echo "COUNT $n"'
  ].join(' '), 900000, 'Could not check the container images for updates');
  const images = String(result.stdout || '').split('\n').filter((line) => line.startsWith('UPDATE ')).map((line) => line.slice(7).trim()).filter(Boolean);
  // New fields of a changed recipe are added to the installation right away
  // (defaults, generated secrets); required ones without default appear in
  // the app settings for the user to fill in.
  await mergeNewRecipeValues(ctx);
  const recipeInfo = await recipeUpdateInfo(await loadDeploymentContext(deploymentId));
  const info = {
    images: [...new Set(images)],
    recipe: recipeInfo.available ? { revision: recipeInfo.revision, currentRevision: recipeInfo.currentRevision, blocked: recipeInfo.blocked || '' } : null,
    checkedAt: new Date().toISOString()
  };
  info.available = info.images.length > 0 || !!(info.recipe && !info.recipe.blocked);
  await setUpdateState(deploymentId, 'idle', null, { update_info_json: JSON.stringify(info), last_check_at: 'NOW' });
  // Routine "up to date" results are not logged (the last check time is shown
  // on the app); only checks that found something leave an entry.
  if (info.available || info.recipe?.blocked) {
    await addDeploymentEvent(deploymentId, 'update-check',
      info.available ? 'Updates are available.' : `A new recipe is available but cannot be applied automatically: ${info.recipe.blocked}.`,
      info.available ? 'Updates sind verfügbar.' : `Ein neues Rezept ist verfügbar, kann aber nicht automatisch angewendet werden: ${info.recipe.blocked}.`,
      [info.images.length ? `images=${info.images.join(', ')}` : '', info.recipe ? `recipe ${info.recipe.currentRevision} -> ${info.recipe.revision}` : ''].filter(Boolean).join('\n'));
  }
  return info;
}

async function performUpdate(deploymentId, { source = 'user' } = {}) {
  const ctx = await withContainerMemory(await loadDeploymentContext(deploymentId));
  let recipe = safeJson(ctx.recipe_json, {}) || {};
  const appDir = `/opt/${recipe.slug}`;
  let values = safeJson(decrypt(ctx.values_encrypted || ''), {}) || {};
  const event = (phase, en, de, progress, technical = '', level = 'info') => addDeploymentEvent(deploymentId, phase, en, de, technical, level);
  await assertAppFolder(ctx, appDir);
  await setUpdateState(deploymentId, 'updating', null);
  await event('update', source === 'auto' ? 'Automatic update started.' : 'Update started.', source === 'auto' ? 'Automatisches Update gestartet.' : 'Update gestartet.', null);

  const recipeInfo = await recipeUpdateInfo(ctx);
  let recipeChanged = false;
  if (recipeInfo.available && !recipeInfo.blocked) {
    const next = await getApp(ctx.app_id);
    const nextValues = { ...values };
    for (const variable of next.variables) {
      // A secret in a format the app rejects (e.g. Outline SECRET_KEY) is replaced.
      if (variable.type === 'secret' && String(nextValues[variable.key] ?? '') !== ''
        && !secretMatchesSpec(nextValues[variable.key], secretSpec(variable, next))) {
        nextValues[variable.key] = generateSecretFor(variable, next);
        continue;
      }
      if (nextValues[variable.key] !== undefined && String(nextValues[variable.key]) !== '') continue;
      if (variable.type === 'secret') nextValues[variable.key] = generateSecretFor(variable, next);
      else if (variable.default !== undefined) nextValues[variable.key] = String(variable.default);
      else nextValues[variable.key] = '';
    }
    const { plans } = await planPublications(ctx, next);
    const allValues = { ...builtinValues(ctx, next, plans), ...nextValues };
    await event('update', `Applying recipe revision ${next.revision}…`, `Rezept-Revision ${next.revision} wird angewendet…`, null);
    await uploadFile(ctx, appDir, 'docker-compose.yml', `${render(next.composeYaml, allValues).replace(/\s+$/, '')}\n`);
    if (String(next.envTemplate || '').trim()) await uploadFile(ctx, appDir, '.env', `${renderEnv(next.envTemplate, allValues).replace(/\s+$/, '')}\n`);
    await step(ctx, `cd ${appDir} && ${COMPOSE} $DC config -q`, 60000, 'The new Docker Compose file is not valid');
    recipe = { ...next, deploymentCount: undefined };
    values = nextValues;
    recipeChanged = true;
  } else if (recipeInfo.blocked) {
    await event('update', `New recipe skipped: ${recipeInfo.blocked}.`, `Neues Rezept übersprungen: ${recipeInfo.blocked}.`, null, '', 'warning');
  }

  await event('update', 'Downloading container images…', 'Container-Images werden heruntergeladen…', null);
  await step(ctx, `cd ${appDir} && ${COMPOSE} $DC pull -q`, 900000, 'Container images could not be downloaded');
  await event('update', 'Restarting the app with the new version…', 'App wird mit der neuen Version neu gestartet…', null);
  try {
    await step(ctx, `cd ${appDir} && ${COMPOSE} $DC up -d --remove-orphans`, 600000, 'The app could not be restarted');
  } catch (error) {
    const logs = await execInContainer(ctx, `cd ${appDir} && ${COMPOSE} $DC logs --tail 40 2>&1 | tail -c 3000`, 60000).catch(() => null);
    error.technical = `${error.technical || ''}\n${tail(logs?.stdout, 3000)}`.trim();
    throw error;
  }
  await runHealthChecks(ctx, recipe, appDir, event, null);
  await execInContainer(ctx, 'docker image prune -f >/dev/null 2>&1 || true', 120000).catch(() => null);

  if (recipeChanged) {
    const { config, plans } = await planPublications(ctx, recipe);
    const published = await createPlannedPublications(ctx, config, plans);
    const allValues = { ...builtinValues(ctx, recipe, plans), ...values };
    const primary = plans.find((plan) => plan.protocol === 'http' && plan.primary);
    const primaryPublished = published.find((item) => primary && item.key === primary.key);
    if (primaryPublished) allValues.PUBLIC_URL = primaryPublished.url;
    await storeCredentials(ctx, recipe, allValues);
    const noteValues = { ...builtinValues(ctx, recipe, plans), PUBLIC_URL: allValues.PUBLIC_URL };
    published.forEach((item) => { noteValues[`URL_${item.key}`] = item.url; });
    const urls = plans.map((plan) => ({
      key: plan.key, name: plan.name, protocol: plan.protocol,
      url: published.find((item) => item.key === plan.key)?.url || plan.publicUrl,
      public: !!published.find((item) => item.key === plan.key)
    }));
    await run(`UPDATE app_store_deployments SET recipe_json = ?, values_encrypted = ?, result_json = ?, app_name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [
      JSON.stringify(recipe), encrypt(JSON.stringify(values)),
      JSON.stringify({ urls, postInstallEn: render(recipe.postInstallEn, noteValues), postInstallDe: render(recipe.postInstallDe, noteValues), postInstallCommands: renderPostInstallCommands(recipe, noteValues) }),
      recipe.name, deploymentId
    ]);
  }
  const info = { images: [], recipe: recipeInfo.blocked ? { revision: recipeInfo.revision, currentRevision: recipeInfo.currentRevision, blocked: recipeInfo.blocked } : null, available: false, checkedAt: new Date().toISOString() };
  await setUpdateState(deploymentId, 'idle', null, { update_info_json: JSON.stringify(info), last_update_at: 'NOW', last_check_at: 'NOW' });
  await event('update', 'The app was updated successfully.', 'Die App wurde erfolgreich aktualisiert.', null, '', 'success');
  await markReadinessStarting(deploymentId, { recipe });
  await run(`INSERT INTO audit_log (user_id, user_email, action, target, details, ip) VALUES (?, ?, ?, ?, ?, '')`,
    [ctx.user_id, ctx.user_email, source === 'auto' ? 'appstore.update.auto' : 'appstore.update', `resource:${ctx.resource_id}`, `${recipe.name} on ${ctx.hostname}${recipeChanged ? ` (recipe revision ${recipe.revision})` : ''}`]);
}

async function checkDeploymentUpdates(deploymentId, { userId = null } = {}) {
  const dep = await assertUpdatable(deploymentId, userId);
  await setUpdateState(dep.id, 'checking', null);
  runUpdateTask(dep.id, () => performUpdateCheck(dep.id));
  return getDeployment(dep.id, { userId });
}

async function updateDeployment(deploymentId, { userId = null } = {}) {
  const dep = await assertUpdatable(deploymentId, userId);
  await setUpdateState(dep.id, 'updating', null);
  runUpdateTask(dep.id, () => performUpdate(dep.id, { source: userId === null ? 'admin' : 'user' }));
  return getDeployment(dep.id, { userId });
}

async function setDeploymentAutoUpdate(deploymentId, enabled, { userId = null } = {}) {
  const dep = await get('SELECT id, status FROM app_store_deployments WHERE id = ? AND (? IS NULL OR user_id = ?)', [deploymentId, userId, userId]);
  if (!dep) throw new AppError('App installation not found', HTTP_STATUS.NOT_FOUND);
  await run('UPDATE app_store_deployments SET auto_update = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [enabled ? 1 : 0, dep.id]);
  return getDeployment(dep.id, { userId });
}

// Automatic updates run once per day in the night window (03:00–05:59 portal
// time), one installation at a time, and never during a system-update drain.
let autoUpdateTimer = null;
let autoUpdateRunning = false;
async function runAutoUpdates() {
  if (autoUpdateRunning || isSystemUpdateDraining()) return;
  const hour = new Date().getHours();
  if (hour < 3 || hour > 5) return;
  autoUpdateRunning = true;
  try {
    const due = await all(`SELECT id FROM app_store_deployments
      WHERE auto_update = 1 AND status = 'ready' AND resource_id IS NOT NULL AND update_status NOT IN ('checking','updating')
        AND (last_auto_run_at IS NULL OR last_auto_run_at < datetime('now', '-20 hours'))
      ORDER BY id LIMIT 20`);
    for (const row of due) {
      if (isSystemUpdateDraining()) break;
      if (activeUpdates.has(Number(row.id))) continue;
      await setUpdateState(row.id, 'idle', null, { last_auto_run_at: 'NOW' });
      activeUpdates.add(Number(row.id));
      try {
        const info = await performUpdateCheck(row.id);
        if (info.available) await performUpdate(row.id, { source: 'auto' });
      } catch (error) {
        const message = String(error.userMessage || error.message || 'Automatic update failed').slice(0, 500);
        await addDeploymentEvent(row.id, 'update', `Automatic update failed: ${message}`, `Automatisches Update fehlgeschlagen: ${message}`, error.technical || '', 'error').catch(() => {});
        await setUpdateState(row.id, 'failed', message).catch(() => {});
      } finally {
        activeUpdates.delete(Number(row.id));
      }
    }
  } catch (error) {
    console.error('App Store auto-update run failed:', error.message);
  } finally {
    autoUpdateRunning = false;
  }
}

function startAppStoreAutoUpdates() {
  if (autoUpdateTimer) return;
  autoUpdateTimer = setInterval(() => { runAutoUpdates(); }, 15 * 60 * 1000);
  autoUpdateTimer.unref?.();
}

/* ------------------------------------------------------- READINESS CHECK */

// 1.3.140: "installed" is not "playable". Game servers such as Minecraft
// modpacks or Enshrouded keep downloading server files after Docker reports
// the containers as started. Installations therefore stay in "starting" until
// the configured readiness check passes; after the timeout they are shown as
// "not answering yet" and the portal keeps checking in the background.
const READINESS_INTERVAL_MS = 15000;
let readinessTimer = null;
let readinessRunning = false;
const readinessLastCheck = new Map();

function readinessConfig(recipe) {
  try { return normalizeReadiness(recipe?.readiness || {}); } catch (_) { return { type: 'auto', value: '', timeoutMinutes: 30 }; }
}

function readinessPorts(recipe) {
  const afterSetup = setupInfo(recipe)?.primary;
  const ports = (recipe.ports || []).filter((port) => Number(port.targetPort) > 0 && port !== afterSetup);
  const checked = ports.filter((port) => port.check);
  return [...new Set((checked.length ? checked : ports)
    .map((port) => `${Number(port.targetPort)}/${port.protocol === 'udp' ? 'udp' : 'tcp'}`))].slice(0, 8);
}

// One shell script, printed result: "LAST=<last log line>" and "STATE=ready|starting".
// Ports are checked inside the network namespace of the app containers
// (/proc/<pid>/net/*), because Docker's port proxy accepts connections on the
// published port even while the server inside is still downloading.
// Lines in the app log that mean "the server crashed" instead of "still starting".
const READINESS_FAILURE_PATTERN = 'entered FATAL state|gave up: .* FATAL|Crash report saved|Failed to start the minecraft server|Exception in server tick loop|Segmentation fault|^panic: |Address already in use';

// The check script is stored in the container once (it is longer than the
// 2000 characters a single agent command may have) and called with the start
// time ($1, RFC 3339) and the seconds since the start ($2).
const READINESS_DIR = '/var/lib/hosting-portal';

function readinessScript(recipe, cfg) {
  const since = '"$1"';
  const lines = [
    '#!/bin/sh',
    '# UPC readiness check – generated, do not edit.',
    `cd ${shellQuote(`/opt/${recipe.slug}`)} 2>/dev/null || { echo STATE=starting; exit 0; }`,
    // Every Docker call is bounded, so a busy Docker daemon can never keep a
    // command (and a Portal agent worker) waiting.
    'D=$(command -v docker) || { echo STATE=starting; exit 0; }; docker(){ timeout 12 "$D" "$@"; }',
    COMPOSE,
    'AGE=${2:-0}',
    `fail(){ echo "FAIL=$1"; echo STATE=failed; exit 0; }`,
    `L=$($DC logs --no-color --since ${since} 2>&1 | tr -d '\\033' | sed 's/^[^|]*| //' | tail -n 300)`,
    `echo "LAST=$(printf '%s\\n' "$L" | grep -v '^[[:space:]]*$' | tail -n 1 | cut -c1-220)"`,
    `F=$(printf '%s\\n' "$L" | grep -E -i -m1 -- '${READINESS_FAILURE_PATTERN}' | cut -c1-220); [ -n "$F" ] && fail "$F"`,
    ...(cfg.failureText ? [`F=$(printf '%s\\n' "$L" | grep -F -m1 -- ${shellQuote(cfg.failureText)} | cut -c1-220); [ -n "$F" ] && fail "$F"`] : []),
    'IDS=$($DC ps -q 2>/dev/null); if [ -z "$IDS" ]; then [ "$AGE" -ge 120 ] && [ -n "$($DC ps -a -q 2>/dev/null)" ] && fail "The app containers stopped"; echo STATE=starting; exit 0; fi',
    `ST=$(docker inspect -f '{{.State.Status}} {{.RestartCount}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' $IDS 2>/dev/null)`,
    `echo "$ST" | awk '$1=="restarting" && $2>=3 {x=1} END{exit !x}' && fail "A container keeps restarting"`,
    `if [ -z "$ST" ] || echo "$ST" | grep -qv '^running '; then echo STATE=starting; exit 0; fi`,
    `hc(){ echo "$ST" | grep -Eq ' (starting|unhealthy)$' && return 1; echo "$ST" | grep -q ' healthy$'; }`,
    `lp(){ for i in $IDS; do m=$(docker port $i 2>/dev/null | grep -E "^[0-9]+/$2 -> .*:$1\\$" | head -n1 | cut -d/ -f1); [ -n "$m" ] || { [ "$(docker inspect -f '{{.HostConfig.NetworkMode}}' $i 2>/dev/null)" = host ] && m=$1; }; [ -n "$m" ] || continue; pid=$(docker inspect -f '{{.State.Pid}}' $i 2>/dev/null); h=$(printf ':%04X' "$m"); if [ "$2" = udp ]; then f="/proc/$pid/net/udp /proc/$pid/net/udp6"; s=; else f="/proc/$pid/net/tcp /proc/$pid/net/tcp6"; s=0A; fi; cat $f 2>/dev/null | awk -v h="$h" -v s="$s" 'substr($2,length($2)-4)==h && (s=="" || $4==s){x=1} END{exit !x}' && return 0; done; return 1; }`,
    `idle(){ [ "$AGE" -ge 90 ] && [ "$($DC logs --no-color --since 60s 2>/dev/null | grep -c .)" = 0 ]; }`,
    'R=0'
  ];
  const ports = readinessPorts(recipe).join(' ');
  const hcOrElse = (fallback) => `if echo "$ST" | grep -qv ' none$'; then hc && R=1; else ${fallback}; fi`;
  if (cfg.type === 'auto') lines.push(hcOrElse(ports ? `R=1; for x in ${ports}; do lp \${x%/*} \${x#*/} || R=0; done` : 'idle && R=1'));
  else if (cfg.type === 'healthcheck') lines.push(hcOrElse('idle && R=1'));
  else if (cfg.type === 'port') lines.push(`{ lp ${Number(cfg.value)} tcp || lp ${Number(cfg.value)} udp; } && R=1`);
  else if (cfg.type === 'log') lines.push(`$DC logs --no-color --since ${since} 2>/dev/null | grep -F -q -- ${shellQuote(cfg.value)} && R=1`);
  else if (cfg.type === 'command') lines.push(`timeout 25 sh -c ${shellQuote(cfg.value)} >/dev/null 2>&1 && R=1`);
  else lines.push('R=1');
  lines.push('[ "$R" = 1 ] && echo STATE=ready || echo STATE=starting');
  return lines.join('\n');
}

async function runReadinessScript(ctx, recipe, cfg, sinceIso, ageSeconds) {
  const script = `${readinessScript(recipe, cfg)}\n`;
  const hash = crypto.createHash('sha256').update(Buffer.from(script, 'utf8')).digest('hex');
  const file = `${READINESS_DIR}/readiness-${recipe.slug}.sh`;
  const call = `F=${shellQuote(file)}; [ "$(sha256sum "$F" 2>/dev/null | cut -c1-64)" = ${hash} ] || { echo STATE=upload; exit 0; }; sh "$F" ${shellQuote(sinceIso)} ${Math.max(0, Math.floor(Number(ageSeconds) || 0))}`;
  let result = await execInContainer(ctx, call, 45000);
  if (/^STATE=upload/m.test(String(result?.stdout || ''))) {
    await uploadFile(ctx, READINESS_DIR, `readiness-${recipe.slug}.sh`, script);
    result = await execInContainer(ctx, call, 45000);
  }
  return result;
}

function sqliteToIso(value, offsetSeconds = 0) {
  const date = new Date(`${String(value || '').replace(' ', 'T')}Z`);
  if (Number.isNaN(date.getTime())) return new Date(Date.now() - 3600000).toISOString().replace(/\.\d+Z$/, 'Z');
  return new Date(date.getTime() + offsetSeconds * 1000).toISOString().replace(/\.\d+Z$/, 'Z');
}

async function markReadinessStarting(deploymentId, { recipe = null } = {}) {
  try {
    let source = recipe;
    if (!source) {
      const row = await get('SELECT recipe_json FROM app_store_deployments WHERE id = ?', [deploymentId]);
      source = safeJson(row?.recipe_json, {}) || {};
    }
    const cfg = readinessConfig(source);
    readinessLastCheck.delete(Number(deploymentId));
    if (cfg.type === 'none') {
      await run(`UPDATE app_store_deployments SET readiness = 'ready', readiness_message = '', readiness_started_at = CURRENT_TIMESTAMP, readiness_checked_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'ready'`, [deploymentId]);
      return;
    }
    await run(`UPDATE app_store_deployments SET readiness = 'starting', readiness_message = '', readiness_started_at = CURRENT_TIMESTAMP, readiness_checked_at = NULL WHERE id = ? AND status = 'ready'`, [deploymentId]);
    await addDeploymentEvent(deploymentId, 'starting',
      'The app is starting – waiting until it is ready (server files and mods may still be downloading).',
      'Die App startet – es wird gewartet, bis sie bereit ist (Serverdateien und Mods werden evtl. noch geladen).', '', 'info');
    const timer = setTimeout(() => { runReadinessChecks(); }, 5000);
    timer.unref?.();
  } catch (error) {
    console.error('Readiness check could not be started:', error.message);
  }
}

// Power actions on the container of an app (start, restart, stop).
async function markResourceReadiness(resourceId, action) {
  try {
    const dep = await get(`SELECT id FROM app_store_deployments WHERE resource_id = ? AND status = 'ready' ORDER BY id DESC LIMIT 1`, [resourceId]);
    if (!dep) return;
    if (['stop', 'shutdown', 'suspend'].includes(action)) {
      await run(`UPDATE app_store_deployments SET readiness = 'stopped', readiness_message = '' WHERE id = ?`, [dep.id]);
      readinessLastCheck.delete(Number(dep.id));
      return;
    }
    if (['start', 'reboot', 'reset', 'resume'].includes(action)) await markReadinessStarting(dep.id);
  } catch (error) {
    console.error('Readiness state could not be updated:', error.message);
  }
}

async function checkDeploymentReadiness(row) {
  const recipe = safeJson(row.recipe_json, {}) || {};
  const cfg = readinessConfig(recipe);
  const age = Math.max(0, Number(row.age) || 0);
  let state = 'starting';
  let last = '';
  let failure = '';
  try {
    const ctx = await loadDeploymentContext(row.id);
    const result = await runReadinessScript(ctx, recipe, cfg, sqliteToIso(row.readiness_started_at, -30), age);
    const out = String(result?.stdout || '');
    state = (/^STATE=(\w+)/m.exec(out) || [])[1] || 'starting';
    last = ((/^LAST=(.*)$/m.exec(out) || [])[1] || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 220);
    failure = ((/^FAIL=(.*)$/m.exec(out) || [])[1] || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 220);
  } catch (_) {
    // Container stopped, node offline or agent busy: back off for a minute.
    readinessLastCheck.set(Number(row.id), Date.now() + 45000);
  }
  if (state === 'ready') {
    await run(`UPDATE app_store_deployments SET readiness = 'ready', readiness_message = '', readiness_checked_at = CURRENT_TIMESTAMP WHERE id = ? AND readiness IN ('starting','timeout')`, [row.id]);
    await addDeploymentEvent(row.id, 'started', `${recipe.name || 'The app'} is ready.`, `${recipe.name || 'Die App'} ist bereit.`, '', 'success');
    readinessLastCheck.delete(Number(row.id));
    return;
  }
  if (state === 'failed') {
    // Checked no further: the crash stays in the log until the app is restarted
    // (restart, update or settings change start a new check).
    await run(`UPDATE app_store_deployments SET readiness = 'failed', readiness_message = ?, readiness_checked_at = CURRENT_TIMESTAMP WHERE id = ? AND readiness IN ('starting','timeout')`, [failure || last, row.id]);
    await addDeploymentEvent(row.id, 'started',
      `${recipe.name || 'The app'} could not start. Look at the app logs; restart the app after fixing the cause.`,
      `${recipe.name || 'Die App'} konnte nicht starten. Sieh in die App-Logs und starte die App neu, nachdem die Ursache behoben ist.`,
      failure || last, 'error');
    readinessLastCheck.delete(Number(row.id));
    return;
  }
  if (row.readiness === 'starting' && age >= cfg.timeoutMinutes * 60) {
    await run(`UPDATE app_store_deployments SET readiness = 'timeout', readiness_message = ?, readiness_checked_at = CURRENT_TIMESTAMP WHERE id = ? AND readiness = 'starting'`, [last, row.id]);
    await addDeploymentEvent(row.id, 'started',
      `The app did not report ready within ${cfg.timeoutMinutes} minutes. It may still be starting – the portal keeps checking.`,
      `Die App hat sich nach ${cfg.timeoutMinutes} Minuten noch nicht als bereit gemeldet. Sie startet evtl. noch – das Portal prüft weiter.`,
      last, 'warning');
    return;
  }
  await run('UPDATE app_store_deployments SET readiness_message = ?, readiness_checked_at = CURRENT_TIMESTAMP WHERE id = ?', [last, row.id]);
}

async function runReadinessChecks() {
  if (readinessRunning) return;
  readinessRunning = true;
  try {
    const rows = await all(`SELECT id, recipe_json, readiness, readiness_started_at,
        CAST((julianday('now') - julianday(COALESCE(readiness_started_at, updated_at))) * 86400 AS INTEGER) AS age
      FROM app_store_deployments
      WHERE status = 'ready' AND resource_id IS NOT NULL AND readiness IN ('starting', 'timeout')
      ORDER BY id LIMIT 40`);
    for (const row of rows) {
      // After the timeout the check slows down: every 2 minutes for two hours, then every 10 minutes.
      const interval = row.readiness === 'timeout' ? (Number(row.age) > 7200 ? 600000 : 120000) : READINESS_INTERVAL_MS;
      const lastRun = readinessLastCheck.get(Number(row.id)) || 0;
      if (Date.now() - lastRun < interval - 1000) continue;
      readinessLastCheck.set(Number(row.id), Date.now());
      await checkDeploymentReadiness(row).catch((error) => console.error(`Readiness check for deployment ${row.id} failed:`, error.message));
    }
  } catch (error) {
    console.error('Readiness check run failed:', error.message);
  } finally {
    readinessRunning = false;
  }
}

/* ----------------------------------------------- SETUP PAGE (1.4.67) */
// While the setup of an app is pending, the portal checks every 30 seconds
// whether something answers on the primary website port inside the app
// containers (checked in their network namespace, like the readiness check;
// containers started later by the app itself count too). Then "Open" switches
// to the primary website and the setup page's Public Access can be removed.
const SETUP_INTERVAL_MS = 30000;
const setupLastCheck = new Map();
let setupRunning = false;

// 1.4.69: a port that merely listens is not enough (Nextcloud AIO briefly runs
// a domain check container on the same port). The primary website counts as
// there when it listens AND answers HTTP on its health path (or "/"), on two
// checks in a row.
function setupCheckCommand(port, { healthPath = '', method = 'http' } = {}) {
  const p = Number(port);
  const path = /^\/[A-Za-z0-9._~!$&'()*+,;=:@%/?-]*$/.test(String(healthPath || '')) ? healthPath : '/';
  const url = `${method === 'https' ? 'https' : 'http'}://127.0.0.1:${p}${path}`;
  const accept = '2*|3*|401|403';
  return [
    `P=${p}; D=$(command -v docker) || { echo SETUP=wait; exit 0; }; dk(){ timeout 12 "$D" "$@"; }; up=0; seen=0`,
    `lis(){ cat $1 2>/dev/null | awk -v h="$(printf ':%04X' "$2")" 'substr($2,length($2)-4)==h && $4=="0A"{x=1} END{exit !x}'; }`,
    'for i in $(dk ps -q 2>/dev/null); do',
    `  m=$(dk port $i 2>/dev/null | grep -E "^[0-9]+/tcp -> .*:$P\$" | head -n1 | cut -d/ -f1)`,
    `  [ -n "$m" ] || { [ "$(dk inspect -f '{{.HostConfig.NetworkMode}}' $i 2>/dev/null)" = host ] && m=$P; }`,
    '  [ -n "$m" ] || continue; seen=1',
    `  pid=$(dk inspect -f '{{.State.Pid}}' $i 2>/dev/null); [ -n "$pid" ] && [ "$pid" != 0 ] || continue`,
    '  lis "/proc/$pid/net/tcp /proc/$pid/net/tcp6" $m && { up=1; break; }',
    'done',
    '[ "$seen" = 0 ] && lis "/proc/net/tcp /proc/net/tcp6" $P && up=1',
    '[ "$up" = 1 ] || { echo SETUP=wait; exit 0; }',
    `command -v curl >/dev/null 2>&1 || { echo SETUP=wait; exit 0; }`,
    `c=$(curl -ks -o /dev/null -w '%{http_code}' --max-time 8 ${shellQuote(url)} 2>/dev/null)`,
    `case "$c" in ${accept}) echo SETUP=done;; *) echo "SETUP=wait HTTP=$c";; esac`
  ].join('\n');
}

const setupHits = new Map();

async function finishSetup(row, recipe, info) {
  const changed = await run(`UPDATE app_store_deployments SET setup_state = 'done', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND setup_state = 'pending'`, [row.id]);
  if (changed && changed.changes === 0) return;
  await addDeploymentEvent(row.id, 'setup',
    `${info.primary.name} answers now. "Open" leads to the app; the setup page stays available under its own button.`,
    `${info.primary.name} antwortet jetzt. „Öffnen“ führt zur App, die Einrichtungsseite bleibt über ihren eigenen Button erreichbar.`, '', 'success');
}

async function runSetupChecks() {
  if (setupRunning) return;
  setupRunning = true;
  try {
    const rows = await all(`SELECT d.id, d.recipe_json, d.resource_id, r.cluster_id FROM app_store_deployments d
      JOIN resources r ON r.id = d.resource_id
      WHERE d.status = 'ready' AND d.setup_state = 'pending' ORDER BY d.id LIMIT 40`);
    for (const row of rows) {
      const last = setupLastCheck.get(Number(row.id)) || 0;
      if (Date.now() - last < SETUP_INTERVAL_MS - 1000) continue;
      setupLastCheck.set(Number(row.id), Date.now());
      const recipe = safeJson(row.recipe_json, {}) || {};
      const info = setupInfo(recipe);
      if (!info) { await run(`UPDATE app_store_deployments SET setup_state = '' WHERE id = ?`, [row.id]); continue; }
      try {
        const ctx = await loadDeploymentContext(row.id);
        const result = await execInContainer(ctx, setupCheckCommand(info.primary.targetPort, { healthPath: info.primary.healthPath, method: info.primary.targetMethod }), 45000);
        if (/^SETUP=done/m.test(String(result?.stdout || ''))) {
          const hits = (setupHits.get(Number(row.id)) || 0) + 1;
          setupHits.set(Number(row.id), hits);
          if (hits >= 2) { setupHits.delete(Number(row.id)); await finishSetup(row, recipe, info); }
        } else {
          setupHits.delete(Number(row.id));
        }
      } catch (_) {
        // Container stopped or agent busy: try again later.
        setupLastCheck.set(Number(row.id), Date.now() + 60000);
      }
    }
  } catch (error) {
    console.error('Setup check run failed:', error.message);
  } finally {
    setupRunning = false;
  }
}

function startReadinessMonitor() {
  if (readinessTimer) return;
  readinessTimer = setInterval(() => { runReadinessChecks(); runSetupChecks(); }, READINESS_INTERVAL_MS);
  readinessTimer.unref?.();
}

/* ------------------------------------------------ SETTINGS, LOGS, VALUES */

async function ownedReadyDeployment(deploymentId, userId) {
  const dep = await get('SELECT * FROM app_store_deployments WHERE id = ? AND user_id = ?', [deploymentId, userId]);
  if (!dep) throw new AppError('App installation not found', HTTP_STATUS.NOT_FOUND);
  if (dep.status !== 'ready' || !dep.resource_id) throw new AppError('The app is not installed completely', HTTP_STATUS.CONFLICT);
  return dep;
}

// The variables a settings form shows: the installed recipe, or – when the
// administrator published a newer revision of the same app – the new one, so
// fields added later appear for existing installations too.
async function effectiveRecipeVariables(dep) {
  const recipe = safeJson(dep.recipe_json, {}) || {};
  const installed = recipe.variables || [];
  if (!dep.app_id) return { variables: installed, newKeys: new Set(), pending: false };
  const row = await get('SELECT * FROM app_store_apps WHERE id = ?', [dep.app_id]);
  const app = row ? appFromRow(row) : null;
  if (!app || Number(app.revision) <= Number(recipe.revision || 0) || (recipe.slug && app.slug !== recipe.slug)) {
    return { variables: installed, newKeys: new Set(), pending: false };
  }
  const known = new Set(installed.map((item) => item.key));
  return { variables: app.variables, newKeys: new Set(app.variables.filter((item) => !known.has(item.key)).map((item) => item.key)), pending: true };
}

// Adds values for variables a newer recipe introduced (generated secrets and
// defaults). Fields without a default stay empty until the user fills them in.
async function mergeNewRecipeValues(dep) {
  const { variables, newKeys } = await effectiveRecipeVariables(dep);
  if (!newKeys.size) return false;
  const values = safeJson(decrypt(dep.values_encrypted || ''), {}) || {};
  let changed = false;
  for (const variable of variables) {
    if (!newKeys.has(variable.key) || String(values[variable.key] ?? '') !== '') continue;
    if (variable.type === 'secret') { values[variable.key] = generateSecretFor(variable, safeJson(dep.recipe_json, null)); changed = true; }
    else if (variable.default !== undefined && String(variable.default) !== '') { values[variable.key] = String(variable.default); changed = true; }
  }
  if (changed) await run('UPDATE app_store_deployments SET values_encrypted = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [encrypt(JSON.stringify(values)), dep.id]);
  return changed;
}

async function getDeploymentSettings(deploymentId, { userId }) {
  let dep = await ownedReadyDeployment(deploymentId, userId);
  if (await mergeNewRecipeValues(dep)) dep = await ownedReadyDeployment(deploymentId, userId);
  const values = safeJson(decrypt(dep.values_encrypted || ''), {}) || {};
  const { variables, newKeys, pending } = await effectiveRecipeVariables(dep);
  return {
    recipeUpdatePending: pending,
    variables: variables.map((variable) => {
      const { key, type, labelEn, labelDe, hintEn, hintDe, required, min, max, options } = variable;
      const hidden = type === 'secret' || type === 'password';
      return { key, type, labelEn, labelDe, hintEn, hintDe, required, min, max, options, isNew: newKeys.has(key),
        hasValue: !!String(values[key] ?? '').length, ...(hidden ? {} : { value: values[key] ?? '' }) };
    }),
    ...await (async () => {
      const info = await getDeployment(dep.id, { userId });
      return { outputs: info.outputs, postInstallEn: info.postInstallEn, postInstallDe: info.postInstallDe, postInstallCommands: info.postInstallCommands };
    })(),
    updateStatus: dep.update_status || 'idle'
  };
}

async function revealDeploymentValue(deploymentId, key, { userId }) {
  const dep = await ownedReadyDeployment(deploymentId, userId);
  const recipe = safeJson(dep.recipe_json, {}) || {};
  const { variables } = await effectiveRecipeVariables(dep);
  const variable = [...(recipe.variables || []), ...variables].find((item) => item.key === key);
  if (variable) return String((safeJson(decrypt(dep.values_encrypted || ''), {}) || {})[key] ?? '');
  if ((recipe.outputs || []).some((item) => item.key === key)) return String(readOutputs(dep)[key] ?? '');
  throw new AppError('Unknown value', HTTP_STATUS.NOT_FOUND);
}

// Plain-text export of one installation: every setting (passwords and
// generated secrets in clear text), values read from the log and the service
// credentials. Owner only; the route writes an audit entry.
async function exportDeploymentConfig(deploymentId, { userId }) {
  const dep = await ownedReadyDeployment(deploymentId, userId);
  const recipe = safeJson(dep.recipe_json, {}) || {};
  const values = safeJson(decrypt(dep.values_encrypted || ''), {}) || {};
  const outputs = readOutputs(dep);
  const info = await getDeployment(dep.id, { userId });
  const credentials = await all(`SELECT label, username, secret_encrypted, url, notes FROM resource_credentials
    WHERE resource_id = ? ORDER BY CASE WHEN COALESCE(purpose, 'general') = 'management' THEN 0 ELSE 1 END, id`, [dep.resource_id]);
  const clean = (value) => String(value ?? '').replace(/\r?\n/g, ' ').trim();
  const lines = [];
  const section = (title) => { lines.push('', title, '-'.repeat(title.length)); };
  lines.push(`${recipe.name || info.appName} – configuration export`);
  lines.push(`Exported: ${new Date().toISOString()}`);
  lines.push('WARNING: This file contains passwords and secrets in clear text. Store it safely.');
  section('Installation');
  lines.push(`App: ${info.appName}`, `Hostname: ${info.hostname}`, `Cluster: ${info.clusterName}`);
  if (info.vmid) lines.push(`VMID: ${info.vmid}`);
  if (info.ip) lines.push(`IP: ${info.ip}`);
  if (info.publicUrl) lines.push(`Public URL: ${info.publicUrl}`);
  (info.urls || []).filter((item) => item.url && item.url !== info.publicUrl).forEach((item) => lines.push(`URL (${item.protocol || 'link'}): ${item.url}`));
  if ((recipe.variables || []).length) {
    section('Settings');
    for (const variable of recipe.variables) {
      const label = variable.labelEn || variable.key;
      lines.push(`${label} (${variable.key}): ${clean(values[variable.key])}`);
    }
  }
  const foundOutputs = (recipe.outputs || []).filter((item) => outputs[item.key]);
  if (foundOutputs.length) {
    section('Values from the app log');
    foundOutputs.forEach((item) => lines.push(`${item.labelEn || item.key} (${item.key}): ${clean(outputs[item.key])}`));
  }
  if (credentials.length) {
    section('Credentials');
    credentials.forEach((row, index) => {
      if (index) lines.push('');
      lines.push(`${clean(row.label) || 'Credential'}`);
      if (row.username) lines.push(`  Username: ${clean(row.username)}`);
      if (row.secret_encrypted) { let secret = ''; try { secret = decrypt(row.secret_encrypted); } catch (_) {} lines.push(`  Password: ${clean(secret)}`); }
      if (row.url) lines.push(`  URL: ${clean(row.url)}`);
      if (row.notes) lines.push(`  Notes: ${clean(row.notes)}`);
    });
  }
  const slug = String(recipe.slug || info.appSlug || 'app').replace(/[^a-z0-9-]/gi, '') || 'app';
  const host = String(info.hostname || '').replace(/[^a-z0-9-]/gi, '');
  return { filename: `${slug}${host ? `-${host}` : ''}-config.txt`, text: `${lines.join('\n')}\n` };
}

function validateSettingValue(variable, raw, recipe = null) {
  let value = String(raw ?? '').trim();
  if (!value) {
    if (variable.required) throw bad(`${variable.labelEn || variable.key} is required`);
    return '';
  }
  if (variable.type === 'email' && !EMAIL_VALUE.test(value)) throw bad(`${variable.labelEn} must be a valid email address`);
  if (['password', 'secret'].includes(variable.type) && !passwordAllowed(recipe, variable, value)) throw bad(passwordRuleMessage(recipe, variable));
  if (variable.type === 'number') {
    const number = Number(value);
    if (!Number.isInteger(number) || number < variable.min || number > variable.max) throw bad(`${variable.labelEn} must be between ${variable.min} and ${variable.max}`);
    value = String(number);
  }
  if (variable.type === 'select' && !variable.options.includes(value)) throw bad(`${variable.labelEn} has an invalid selection`);
  if (['text', 'select'].includes(variable.type) && !TEXT_VALUE.test(value)) throw bad(`${variable.labelEn} contains unsupported characters`);
  return value;
}

async function performReconfigure(deploymentId) {
  const ctx = await withContainerMemory(await loadDeploymentContext(deploymentId));
  const recipe = safeJson(ctx.recipe_json, {}) || {};
  const values = safeJson(decrypt(ctx.values_encrypted || ''), {}) || {};
  const appDir = `/opt/${recipe.slug}`;
  const event = (phase, en, de, progress, technical = '', level = 'info') => addDeploymentEvent(deploymentId, phase, en, de, technical, level);
  await assertAppFolder(ctx, appDir);
  await event('settings', 'Applying the new settings…', 'Neue Einstellungen werden angewendet…', null);
  const { plans } = await planPublications(ctx, recipe);
  const allValues = { ...builtinValues(ctx, recipe, plans), ...values };
  await uploadFile(ctx, appDir, 'docker-compose.yml', `${render(recipe.composeYaml, allValues).replace(/\s+$/, '')}\n`);
  if (String(recipe.envTemplate || '').trim()) await uploadFile(ctx, appDir, '.env', `${renderEnv(recipe.envTemplate, allValues).replace(/\s+$/, '')}\n`);
  await step(ctx, `cd ${appDir} && ${COMPOSE} $DC config -q`, 60000, 'The Docker Compose file is not valid');
  await step(ctx, `cd ${appDir} && ${COMPOSE} $DC up -d --remove-orphans`, 600000, 'The app could not be restarted');
  await runHealthChecks(ctx, recipe, appDir, event, null);
  const primary = plans.find((plan) => plan.protocol === 'http' && plan.primary);
  if (primary) allValues.PUBLIC_URL = primary.publicUrl;
  await storeCredentials(ctx, recipe, allValues);
  await setUpdateState(deploymentId, 'idle', null);
  await event('settings', 'The new settings are active.', 'Die neuen Einstellungen sind aktiv.', null, '', 'success');
  await markReadinessStarting(deploymentId, { recipe });
}

async function saveDeploymentSettings(deploymentId, input = {}, { userId }) {
  if (isSystemUpdateDraining()) throw new AppError('A portal update is waiting to be installed. Please try again in a few minutes.', HTTP_STATUS.SERVICE_UNAVAILABLE || 503);
  const dep = await ownedReadyDeployment(deploymentId, userId);
  if (UPDATE_ACTIVE.includes(dep.update_status) || activeUpdates.has(Number(dep.id))) throw new AppError('An update or settings change is already running for this app', HTTP_STATUS.CONFLICT);
  const { variables: effectiveVariables, pending } = await effectiveRecipeVariables(dep);
  const current = safeJson(decrypt(dep.values_encrypted || ''), {}) || {};
  const next = { ...current };
  const incoming = input && typeof input === 'object' ? input : {};
  for (const variable of effectiveVariables) {
    if (!Object.prototype.hasOwnProperty.call(incoming, variable.key)) continue;
    const raw = incoming[variable.key];
    // Generated secrets (e.g. database passwords) are already baked into the
    // app's data and can only be revealed, never changed here.
    if (variable.type === 'secret') continue;
    // An empty password field means "keep the current value".
    if (variable.type === 'password' && !String(raw ?? '').trim()) continue;
    next[variable.key] = validateSettingValue(variable, raw, safeJson(dep.recipe_json, {}) || {});
  }
  const changed = Object.keys(next).some((key) => String(next[key] ?? '') !== String(current[key] ?? ''));
  if (!changed) return { changed: false, deployment: await getDeployment(dep.id, { userId }) };
  await run('UPDATE app_store_deployments SET values_encrypted = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [encrypt(JSON.stringify(next)), dep.id]);
  await setUpdateState(dep.id, 'updating', null);
  // Once all fields of a newer recipe are filled in, saving applies that
  // recipe right away (same path as "Update now").
  const recipeReady = pending && !(await recipeUpdateInfo({ ...dep, values_encrypted: encrypt(JSON.stringify(next)) })).blocked;
  runUpdateTask(dep.id, () => (recipeReady ? performUpdate(dep.id, { source: 'settings' }) : performReconfigure(dep.id)));
  return { changed: true, deployment: await getDeployment(dep.id, { userId }) };
}

async function refreshDeploymentOutputs(deploymentId, { userId }) {
  const dep = await ownedReadyDeployment(deploymentId, userId);
  const recipe = safeJson(dep.recipe_json, {}) || {};
  if (!(recipe.outputs || []).length) return getDeploymentSettings(dep.id, { userId });
  const ctx = await loadDeploymentContext(dep.id);
  // Re-read everything, including values that were found before.
  await run('UPDATE app_store_deployments SET outputs_encrypted = NULL WHERE id = ?', [dep.id]);
  await extractOutputs({ ...ctx, outputs_encrypted: null }, recipe, { attempts: 1 });
  return getDeploymentSettings(dep.id, { userId });
}

// Example "docker compose logs" output for test environments (APP_LOGS_SAMPLE=1). Never used otherwise.
function sampleAppLogs(slug, lines) {
  const name = String(slug).replace(/[^a-z0-9-]/gi, '').toLowerCase() || 'app';
  const pool = [
    ['app', 'INFO', 'Server listening on 0.0.0.0:8080'],
    ['app', 'INFO', 'GET /api/status 200 4ms'],
    ['app', 'INFO', 'GET / 200 12ms'],
    ['app', 'INFO', 'POST /api/login 200 87ms'],
    ['app', 'WARN', 'Slow request: GET /api/files took 1240ms'],
    ['app', 'INFO', 'Background job "cleanup" finished in 312ms'],
    ['db', 'LOG', 'checkpoint complete: wrote 42 buffers (0.3%)'],
    ['db', 'LOG', 'database system is ready to accept connections'],
    ['redis', 'NOTICE', 'DB saved on disk'],
    ['app', 'INFO', 'Health check ok'],
    ['app', 'ERROR', 'Upstream timeout after 30s, retrying (1/3)'],
    ['app', 'INFO', 'Upstream reachable again']
  ];
  const now = Date.now();
  const count = Math.min(lines, 120);
  const out = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    const at = new Date(now - i * 37000 - (i % 7) * 1300).toISOString();
    const [svc, level, text] = pool[(i * 7 + 3) % pool.length];
    out.push(`${name}-${svc}-1  | ${at} ${level.padEnd(6)} ${text}`);
  }
  return out.join('\n');
}

/**
 * 1.5.153: the Game Console command of the app installed in this server, or null.
 * Access to the server is checked by the caller (console route). Comes from the
 * current catalog entry, so a change in the App Store applies to old installations.
 */
async function gameConsoleCommand(resourceId) {
  const id = Number(resourceId);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const row = await get(`SELECT d.recipe_json, a.game_console_json FROM app_store_deployments d
    JOIN app_store_apps a ON a.id = d.app_id
    WHERE d.resource_id = ? AND d.status = 'ready' ORDER BY d.id DESC LIMIT 1`, [id]);
  if (!row) return null;
  const cfg = gameConsoleFromRow(row.game_console_json);
  const slug = String((safeJson(row.recipe_json, {}) || {}).slug || '');
  if (!cfg.enabled || !SLUG_PATTERN.test(slug)) return null;
  return `cd /opt/${slug} && ${cfg.command}`;
}

async function getDeploymentLogs(deploymentId, { userId, tail = 200 }) {
  const dep = await ownedReadyDeployment(deploymentId, userId);
  const recipe = safeJson(dep.recipe_json, {}) || {};
  const lines = Math.min(Math.max(Number(tail) || 200, 20), 1000);
  // 1.5.88: test environments without a Tik can show example output (APP_LOGS_SAMPLE=1, off by default).
  if (process.env.APP_LOGS_SAMPLE === '1') return { logs: sampleAppLogs(recipe.slug || dep.hostname || 'app', lines), error: '', fetchedAt: new Date().toISOString() };
  const ctx = await loadDeploymentContext(dep.id);
  const result = await execInContainer(ctx, `cd /opt/${recipe.slug} && ${COMPOSE} $DC logs --no-color --timestamps --tail ${lines} 2>&1 | tail -c 28000`, 60000, { priority: 'interactive' });
  return {
    logs: String(result.stdout || '').replace(/\x1b\[[0-9;]*m/g, ''),
    error: Number(result.exitCode) === 0 ? '' : String(result.stderr || '').slice(-600),
    fetchedAt: new Date().toISOString()
  };
}

// Called when a user opens the App Store: checks their finished apps for
// updates in the background unless they were checked within the last 30 min.
async function checkAllDeploymentsForUser(userId) {
  if (isSystemUpdateDraining()) return { started: 0 };
  const rows = await all(`SELECT id FROM app_store_deployments
    WHERE user_id = ? AND status = 'ready' AND resource_id IS NOT NULL AND update_status NOT IN ('checking','updating')
      AND (last_check_at IS NULL OR last_check_at < datetime('now', '-30 minutes'))`, [userId]);
  let started = 0;
  for (const row of rows) {
    if (activeUpdates.has(Number(row.id))) continue;
    await setUpdateState(row.id, 'checking', null);
    runUpdateTask(row.id, () => performUpdateCheck(row.id));
    started += 1;
  }
  return { started };
}

async function getLogo(kind, id) {
  const numericId = Number(id);
  if (!Number.isSafeInteger(numericId) || numericId <= 0) return null;
  let value = '';
  if (kind === 'app') {
    value = (await get('SELECT icon FROM app_store_apps WHERE id = ?', [numericId]))?.icon || '';
  } else if (kind === 'deployment') {
    const row = await get('SELECT recipe_json FROM app_store_deployments WHERE id = ?', [numericId]);
    value = safeJson(row?.recipe_json, {})?.icon || '';
  } else if (kind === 'template') {
    // 1.4.12: template / ISO logos uploaded by the admin.
    value = (await get('SELECT logo FROM template_profiles WHERE id = ?', [numericId]))?.logo || '';
  }
  return parseDataUrl(value);
}

async function discoverLogoForAdmin({ url = '', websiteUrl = '' } = {}) {
  try {
    const result = url ? await fetchLogo(url) : await discoverLogo(websiteUrl);
    return { dataUrl: result.dataUrl, sourceUrl: result.sourceUrl, bytes: result.bytes };
  } catch (error) {
    throw bad(error.message);
  }
}

// 1.3.0 accepted emoji and remote URLs as icons. Store every logo locally so
// the App Store always shows one; best effort and in the background.
// One-time backfill for installations made before 1.3.40: add their
// password/secret values to the service credentials.
async function backfillVariableCredentials() {
  const KEY = 'appstore_variable_credentials_backfill_v1';
  try {
    if (await get('SELECT value FROM settings WHERE key = ?', [KEY])) return;
    const rows = await all(`SELECT d.id, d.resource_id, d.user_id, d.recipe_json, d.values_encrypted FROM app_store_deployments d
      JOIN resources r ON r.id = d.resource_id WHERE d.status = 'ready'`);
    for (const row of rows) {
      try {
        const recipe = safeJson(row.recipe_json, {}) || {};
        const values = safeJson(decrypt(row.values_encrypted || ''), {}) || {};
        await storeVariableCredentials({ resource_id: row.resource_id, user_id: row.user_id }, recipe, values);
      } catch (error) {
        console.error(`App Store credential backfill failed for installation ${row.id}:`, error.message);
      }
    }
    await run(`INSERT INTO settings (key, value, updated_at) VALUES (?, '1', CURRENT_TIMESTAMP)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`, [KEY]);
  } catch (error) {
    console.error('App Store credential backfill failed:', error.message);
  }
}

async function migrateAppLogos() {
  try {
    const rows = await all(`SELECT id, icon, website_url FROM app_store_apps WHERE COALESCE(icon, '') NOT LIKE 'data:image/%'`);
    for (const row of rows) {
      let icon = '';
      const current = String(row.icon || '').trim();
      if (/^https?:\/\//i.test(current)) {
        try { icon = (await fetchLogo(current)).dataUrl; } catch (_) { icon = ''; }
      }
      if (!icon && row.website_url) {
        try { icon = (await discoverLogo(row.website_url)).dataUrl; } catch (_) { icon = ''; }
      }
      await run('UPDATE app_store_apps SET icon = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [icon, row.id]);
    }
  } catch (error) {
    console.error('App Store logo migration failed:', error.message);
  }
}

function activeInstallCount() {
  return activeInstalls.size + activeUpdates.size;
}


/* ----------------------------------------------------- 1.5.30: DATA REPAIR */
// An installation keeps a reference to its server (resources row). When that row was removed
// (e.g. "remove from portal" or a reassignment) while the container keeps running, the app
// vanished from the user's Apps and every repair endpoint answered "not found". These helpers
// link the installation to its container again. The container itself is never changed.

async function repairEvent(deploymentId, messageEn, messageDe, technical = '') {
  // Own insert: addDeploymentEvent would also change the phase of the installation.
  await run(`INSERT INTO app_store_deployment_events (deployment_id, level, phase, message_en, message_de, technical_message)
    VALUES (?, 'info', 'repair', ?, ?, ?)`, [deploymentId, messageEn, messageDe, String(technical || '').slice(0, 4000)]);
}

async function deploymentRepairRow(deploymentId) {
  const dep = await get(`SELECT d.*, j.vmid AS job_vmid, j.ip AS job_ip, c.url AS cluster_url, c.api_token, c.name AS cluster_name,
      r.id AS resource_exists, a.id AS app_exists
    FROM app_store_deployments d
    JOIN proxmox_clusters c ON c.id = d.cluster_id
    LEFT JOIN provisioning_jobs j ON j.id = d.job_id
    LEFT JOIN resources r ON r.id = d.resource_id
    LEFT JOIN app_store_apps a ON a.id = d.app_id
    WHERE d.id = ?`, [deploymentId]);
  if (!dep) throw new AppError('App installation not found', HTTP_STATUS.NOT_FOUND);
  return dep;
}

async function relinkDeployment(deploymentId, { vmid: wantedVmid = null, republish = false, actor = 'admin', force = false } = {}) {
  const dep = await deploymentRepairRow(deploymentId);
  if (dep.resource_id && dep.resource_exists) {
    return { state: 'linked', resourceId: dep.resource_id, created: false, message: 'The installation is linked to its server' };
  }
  if (!['ready', 'failed'].includes(dep.status)) throw new AppError('Only finished installations can be linked again', HTTP_STATUS.CONFLICT);
  const pmByHost = await get('SELECT vmid FROM provisioned_machines WHERE cluster_id = ? AND hostname = ? ORDER BY id DESC LIMIT 1', [dep.cluster_id, dep.hostname]);
  const vmid = String(wantedVmid || dep.job_vmid || pmByHost?.vmid || '').trim();
  if (!/^\d+$/.test(vmid)) throw new AppError('The container ID (vmid) of this installation is unknown; pass it as vmid', HTTP_STATUS.BAD_REQUEST);

  const apiToken = decrypt(dep.api_token);
  const live = (await getAllContainers(dep.cluster_url, apiToken)).find((item) => String(item.vmid) === vmid);
  if (!live) throw new AppError(`Container ${vmid} was not found on cluster ${dep.cluster_name}`, HTTP_STATUS.NOT_FOUND);
  if (live.type !== 'lxc') throw new AppError(`${vmid} is a virtual machine; app installations run in containers`, HTTP_STATUS.BAD_REQUEST);
  // 1.5.130: never link an installation to a guest that was created for something else (reused VMID).
  const guard = require('./appLinkGuardService');
  if (guard.guardEnabled() && !force && !guard.guestFitsDeployment(dep, live).fits) {
    throw new AppError(`Container ${vmid} (${live.name || '?'}) was not created for this installation: it has no app-store tag and another name. Pass force: true to link it anyway`, HTTP_STATUS.CONFLICT);
  }

  let resource = await get('SELECT * FROM resources WHERE cluster_id = ? AND CAST(container_id AS TEXT) = ? ORDER BY id LIMIT 1', [dep.cluster_id, vmid]);
  if (resource) {
    const other = await get(`SELECT id, app_name FROM app_store_deployments WHERE resource_id = ? AND id != ? AND status NOT IN ('failed','cancelled','removed') LIMIT 1`, [resource.id, dep.id]);
    if (other) throw new AppError(`Server ${resource.name} already belongs to the installation ${other.app_name} (#${other.id})`, HTTP_STATUS.CONFLICT);
  }

  // The portal record of the container (needed for IP, firewall and app commands).
  let pm = await get('SELECT * FROM provisioned_machines WHERE cluster_id = ? AND CAST(vmid AS TEXT) = ?', [dep.cluster_id, vmid]);
  if (!pm) {
    const { getContainerIps } = require('./proxmoxService');
    const ips = await getContainerIps(dep.cluster_url, apiToken, live.node, 'lxc', live.vmid).catch(() => []);
    const ip = String(dep.job_ip || ips.map((entry) => entry.ipv4 || entry.ip || '').find(Boolean) || '').trim();
    if (!ip) throw new AppError(`The IP address of container ${vmid} could not be determined`, HTTP_STATUS.CONFLICT);
    await run('INSERT INTO provisioned_machines (cluster_id, vmid, ip, hostname, source_template, user_id) VALUES (?, ?, ?, ?, ?, ?)',
      [dep.cluster_id, Number(vmid), ip, dep.hostname, `app:${dep.app_slug}`, dep.user_id]);
    pm = await get('SELECT * FROM provisioned_machines WHERE cluster_id = ? AND CAST(vmid AS TEXT) = ?', [dep.cluster_id, vmid]);
  } else if (!pm.user_id) {
    await run('UPDATE provisioned_machines SET user_id = ? WHERE id = ?', [dep.user_id, pm.id]);
  }

  let created = false;
  if (!resource) {
    const inserted = await run(`INSERT INTO resources (name, container_id, cluster_id, user_id, web_url, public_url, admin_url, resource_type)
      VALUES (?, ?, ?, ?, '', '', '', 'lxc')`, [dep.hostname || live.name || `app-${vmid}`, vmid, dep.cluster_id, dep.user_id]);
    const { syncResourceAccessGrants } = require('./resourceAccessService');
    await syncResourceAccessGrants(inserted.lastID, { reset: true, assignedAt: dep.finished_at || dep.created_at || null }).catch(() => {});
    resource = await get('SELECT * FROM resources WHERE id = ?', [inserted.lastID]);
    created = true;
    try { require('./ownNetworkService').scheduleOwnNetworkSync(); } catch (_) { /* optional */ }
  }
  await run('UPDATE app_store_deployments SET resource_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [resource.id, dep.id]);
  liveNodeCache.delete(`${dep.cluster_id}:${vmid}`);
  await repairEvent(dep.id,
    `Installation linked to server ${resource.name} (container ${vmid}) again${created ? '; the server entry was recreated' : ''}.`,
    `Installation wieder mit Server ${resource.name} (Container ${vmid}) verknüpft${created ? ', der Server-Eintrag wurde neu angelegt' : ''}.`,
    `previous_resource_id=${dep.resource_id || ''} resource_id=${resource.id} actor=${actor}`);
  await run(`INSERT INTO audit_log (user_id, user_email, action, target, details, ip) VALUES (NULL, ?, 'appstore.deployment.relink', ?, ?, '')`,
    [actor, `appdeployment:${dep.id}`, `${dep.app_name} on ${dep.hostname}: resource ${dep.resource_id || '-'} -> ${resource.id} (VMID ${vmid})`]).catch(() => {});

  // Optional: create the Public Access of the recipe again (the old entries were removed with the server).
  let publications = [];
  if (republish && dep.status === 'ready') {
    const ctx = await loadDeploymentContext(dep.id);
    const recipe = safeJson(ctx.recipe_json, {}) || {};
    const { config, plans } = await planPublications(ctx, recipe);
    publications = await createPlannedPublications(ctx, config, plans);
    for (const plan of plans.filter((item) => item.publish && !item.publishable)) {
      await repairEvent(dep.id, `${plan.name} was not published: ${plan.reason}.`, `${plan.name} wurde nicht veröffentlicht: ${plan.reason}.`);
    }
    await repairDeploymentUrls(resource.id).catch(() => {});
  }
  return { state: 'relinked', resourceId: resource.id, created, vmid: Number(vmid), publications, message: 'Installation linked to its server again' };
}

// Links installations whose server entry was removed and later added again (same cluster and
// container ID) automatically. Nothing is created here; that needs relinkDeployment.
// 1.5.32: Proxmox reuses container IDs. 1.5.30 linked every old installation whose former
// container ID now belongs to another server, so apps appeared that do not exist. Now a link
// is only made when the server carries the hostname of the installation and exactly one old
// installation matches. APP_AUTO_RELINK=0 switches the automatic link off.
const AUTO_RELINK_EN = 'Installation linked to its server again (server entry found).';
function autoRelinkEnabled() {
  return !['0', 'false', 'off', 'no'].includes(String(process.env.APP_AUTO_RELINK ?? '1').trim().toLowerCase());
}
function sameHost(a, b) {
  const clean = (value) => String(value || '').trim().toLowerCase().split('.')[0];
  return !!clean(a) && clean(a) === clean(b);
}
async function autoRelinkDeployments() {
  if (!autoRelinkEnabled()) return 0;
  const rows = await all(`SELECT d.id, d.cluster_id, d.app_name, d.hostname, d.created_at, j.vmid AS job_vmid,
      r2.id AS candidate, r2.name AS candidate_name, r2.created_at AS candidate_created,
      (SELECT pm.hostname FROM provisioned_machines pm WHERE pm.cluster_id = d.cluster_id AND CAST(pm.vmid AS TEXT) = CAST(j.vmid AS TEXT) ORDER BY pm.id DESC LIMIT 1) AS pm_hostname
    FROM app_store_deployments d
    LEFT JOIN resources r ON r.id = d.resource_id
    JOIN provisioning_jobs j ON j.id = d.job_id
    JOIN resources r2 ON r2.cluster_id = d.cluster_id AND CAST(r2.container_id AS TEXT) = CAST(j.vmid AS TEXT)
    WHERE d.status = 'ready' AND r.id IS NULL AND r2.stale_vmid_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM app_store_deployments o WHERE o.resource_id = r2.id AND o.id != d.id AND o.status NOT IN ('failed','cancelled','removed'))
      AND NOT EXISTS (SELECT 1 FROM app_store_deployment_events e WHERE e.deployment_id = d.id AND e.phase = 'repair' AND e.technical_message LIKE '${STALE_LINK_MARK}%')`);
  const matching = rows.filter((row) => sameHost(row.hostname, row.candidate_name) || sameHost(row.hostname, row.pm_hostname));
  const perResource = new Map();
  for (const row of matching) perResource.set(row.candidate, [...(perResource.get(row.candidate) || []), row]);
  let linked = 0;
  for (const [candidate, list] of perResource) {
    if (list.length !== 1) continue; // several old installations fit: only a manual link decides
    const row = list[0];
    // 1.5.130: the live guest must still be the app container (tag app-store or its hostname, LXC).
    const guard = require('./appLinkGuardService');
    if (guard.guardEnabled()) {
      // eslint-disable-next-line no-await-in-loop
      const live = await guard.guestFitsVmid(row.cluster_id, row.job_vmid, row).catch(() => ({ fits: false }));
      if (!live.fits) continue;
    }
    // eslint-disable-next-line no-await-in-loop
    await run('UPDATE app_store_deployments SET resource_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND (resource_id IS NULL OR resource_id NOT IN (SELECT id FROM resources))', [candidate, row.id]);
    // eslint-disable-next-line no-await-in-loop
    await repairEvent(row.id, AUTO_RELINK_EN, 'Installation wieder mit ihrem Server verknüpft (Server-Eintrag gefunden).', `resource_id=${candidate} auto=1`).catch(() => {});
    linked += 1;
  }
  return linked;
}

// 1.5.32: undoes the wrong automatic links of 1.5.30/1.5.31 once. An automatic link stays only
// when the server carries the hostname of the installation and no other installation of that
// server is the original one. Undone links only drop the reference (as before 1.5.30); the
// containers are not touched. APP_RELINK_CLEANUP=0 skips this.
async function cleanupWrongAutoRelinks() {
  const KEY = 'appstore_auto_relink_cleanup_v1';
  if (['0', 'false', 'off', 'no'].includes(String(process.env.APP_RELINK_CLEANUP ?? '1').trim().toLowerCase())) return 0;
  if (await get('SELECT value FROM settings WHERE key = ?', [KEY])) return 0;
  const rows = await all(`SELECT d.id, d.resource_id, d.hostname, d.app_name, d.created_at, r.name AS resource_name, r.container_id, r.cluster_id,
      (SELECT pm.hostname FROM provisioned_machines pm WHERE pm.cluster_id = r.cluster_id AND CAST(pm.vmid AS TEXT) = CAST(r.container_id AS TEXT) ORDER BY pm.id DESC LIMIT 1) AS pm_hostname
    FROM app_store_deployments d
    JOIN resources r ON r.id = d.resource_id
    WHERE EXISTS (SELECT 1 FROM app_store_deployment_events e WHERE e.deployment_id = d.id AND e.phase = 'repair' AND e.message_en = ?)`, [AUTO_RELINK_EN]);
  let undone = 0;
  const kept = new Set();
  // Newest installation first: when several old ones point at one server, the newest that fits stays.
  rows.sort((a, b) => Number(b.id) - Number(a.id));
  for (const row of rows) {
    const fits = sameHost(row.hostname, row.resource_name) || sameHost(row.hostname, row.pm_hostname);
    // eslint-disable-next-line no-await-in-loop
    const original = await get(`SELECT id FROM app_store_deployments o WHERE o.resource_id = ? AND o.id != ? AND o.status NOT IN ('failed','cancelled','removed')
      AND NOT EXISTS (SELECT 1 FROM app_store_deployment_events e WHERE e.deployment_id = o.id AND e.phase = 'repair' AND e.message_en = ?) LIMIT 1`,
    [row.resource_id, row.id, AUTO_RELINK_EN]);
    if (fits && !original && !kept.has(row.resource_id)) { kept.add(row.resource_id); continue; }
    // eslint-disable-next-line no-await-in-loop
    await run('UPDATE app_store_deployments SET resource_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [row.id]);
    // eslint-disable-next-line no-await-in-loop
    await repairEvent(row.id,
      `Automatic link to server ${row.resource_name} (container ${row.container_id}) undone: the container ID was reused by another server.`,
      `Automatische Verknüpfung mit Server ${row.resource_name} (Container ${row.container_id}) aufgehoben: die Container-ID gehört inzwischen einem anderen Server.`,
      `resource_id=${row.resource_id} hostname=${row.hostname || ''} resource_name=${row.resource_name || ''}`).catch(() => {});
    undone += 1;
  }
  await run(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`, [KEY, String(undone)]);
  if (undone) console.log(`[appstore] ${undone} wrong automatic installation link(s) undone`);
  return undone;
}

// 1.5.43: installations that point at a server which is not theirs. A container holds exactly one
// App Store installation (every installation creates its own container, and a relink onto a server
// with another active installation is refused). Leftovers of manual relinks (Hermes, Audit) or of
// 1.5.30/1.5.31 still showed in Apps as "The app was not found on this server" while the sidebar
// count (newest installation per server) was right. Per server one installation stays:
//   3 = its provisioning job created this server, 2 = hostname fits the server,
//   1 = other link, 0 = not created here and the last check found no app folder.
// Ties: ready before other states, then the newest. A lone installation is stale only with rank 0.
// APP_STALE_LINK_CLEANUP=0 turns hiding and unlinking off (behaviour of 1.5.42).
const STALE_LINK_MARK = 'stale_link=1';
const APP_NOT_FOUND_TEXT = 'The app was not found on this server';
function staleLinkCheckEnabled() {
  return !['0', 'false', 'off', 'no'].includes(String(process.env.APP_STALE_LINK_CLEANUP ?? '1').trim().toLowerCase());
}
function appLinkRank(row) {
  if (row.job_resource_id && Number(row.job_resource_id) === Number(row.resource_id)) return 3;
  if (String(row.update_message || '').startsWith(APP_NOT_FOUND_TEXT)) return 0;
  if (sameHost(row.hostname, row.resource_name) || sameHost(row.hostname, row.pm_hostname)) return 2;
  return 1;
}
// Map deployment id -> { row, keep } of every installation that is not the one of its server.
async function staleAppLinks() {
  const rows = await all(`SELECT d.id, d.resource_id, d.hostname, d.app_name, d.status, d.update_message, d.user_id,
      j.resource_id AS job_resource_id, r.name AS resource_name, r.container_id,
      (SELECT pm.hostname FROM provisioned_machines pm WHERE pm.cluster_id = r.cluster_id AND CAST(pm.vmid AS TEXT) = CAST(r.container_id AS TEXT) ORDER BY pm.id DESC LIMIT 1) AS pm_hostname
    FROM app_store_deployments d
    JOIN resources r ON r.id = d.resource_id
    LEFT JOIN provisioning_jobs j ON j.id = d.job_id
    WHERE d.status NOT IN ('cancelled', 'removed')`);
  const perResource = new Map();
  for (const row of rows) {
    row.rank = appLinkRank(row);
    perResource.set(row.resource_id, [...(perResource.get(row.resource_id) || []), row]);
  }
  const stale = new Map();
  for (const list of perResource.values()) {
    list.sort((a, b) => (b.rank - a.rank) || ((b.status === 'ready') - (a.status === 'ready')) || (Number(b.id) - Number(a.id)));
    const [keep, ...rest] = list;
    if (keep.rank === 0) stale.set(Number(keep.id), { row: keep, keep: null });
    for (const row of rest) stale.set(Number(row.id), { row, keep });
  }
  return stale;
}
// Drops the server reference of stale installations (resource_id = NULL, as before 1.5.30). The
// containers and the server entries are not touched. Runs at every start; idempotent.
async function cleanupStaleAppLinks() {
  if (!staleLinkCheckEnabled()) return 0;
  const stale = await staleAppLinks();
  let undone = 0;
  for (const [id, { row, keep }] of stale) {
    // Active installations are never touched.
    if (ACTIVE_STATUSES.includes(row.status)) continue;
    // eslint-disable-next-line no-await-in-loop
    const changed = await run('UPDATE app_store_deployments SET resource_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND resource_id = ?', [id, row.resource_id]);
    if (!changed || !changed.changes) continue;
    const why = keep
      ? [`the server belongs to the installation ${keep.app_name} (#${keep.id})`, `der Server gehört zur Installation ${keep.app_name} (#${keep.id})`]
      : ['the app was not found on this server', 'die App wurde auf diesem Server nicht gefunden'];
    // eslint-disable-next-line no-await-in-loop
    await repairEvent(id,
      `Link to server ${row.resource_name} (container ${row.container_id}) removed: ${why[0]}.`,
      `Verknüpfung mit Server ${row.resource_name} (Container ${row.container_id}) gelöst: ${why[1]}.`,
      `${STALE_LINK_MARK} resource_id=${row.resource_id} rank=${row.rank} keep=${keep ? keep.id : ''}`).catch(() => {});
    // eslint-disable-next-line no-await-in-loop
    await run(`INSERT INTO audit_log (user_id, user_email, action, target, details, ip) VALUES (NULL, 'system', 'appstore.deployment.unlink', ?, ?, '')`,
      [`appdeployment:${id}`, `${row.app_name} on ${row.hostname || '-'}: resource ${row.resource_id} -> none (${keep ? `server belongs to #${keep.id}` : 'app not found'})`]).catch(() => {});
    undone += 1;
  }
  if (undone) console.log(`[appstore] ${undone} installation link(s) to a foreign server removed`);
  return undone;
}

let autoRelinkTimer = null;
function startAutoRelink() {
  if (autoRelinkTimer) return;
  const tick = () => autoRelinkDeployments().catch((error) => console.warn('[appstore] auto relink:', error.message));
  setTimeout(() => cleanupWrongAutoRelinks().catch((error) => console.warn('[appstore] relink cleanup:', error.message))
    .then(() => cleanupStaleAppLinks().catch((error) => console.warn('[appstore] stale link cleanup:', error.message)))
    .then(tick), 30000);
  autoRelinkTimer = setInterval(tick, 10 * 60 * 1000);
  if (autoRelinkTimer.unref) autoRelinkTimer.unref();
}

// Creates the catalog entry again from the recipe the installation was made with (disabled).
async function restoreAppFromDeployment(deploymentId, { actor = 'admin' } = {}) {
  const dep = await deploymentRepairRow(deploymentId);
  const recipe = safeJson(dep.recipe_json, null);
  if (!recipe || !recipe.composeYaml) throw new AppError('This installation has no stored recipe to restore from', HTTP_STATUS.CONFLICT);
  if (recipe.custom) throw new AppError('Custom apps are not part of the catalog; edit them as a custom app', HTTP_STATUS.BAD_REQUEST);
  if (dep.app_id && dep.app_exists) return { state: 'exists', app: await getApp(dep.app_id) };
  const existing = await get('SELECT id FROM app_store_apps WHERE slug = ?', [recipe.slug || dep.app_slug]);
  let app;
  let created = false;
  if (existing) {
    app = await getApp(existing.id);
  } else {
    const { id, revision, deploymentCount, createdAt, updatedAt, ...body } = recipe;
    app = await createApp({ ...body, slug: recipe.slug || dep.app_slug, enabled: false });
    created = true;
  }
  // All installations of this slug whose catalog entry is gone point to it again.
  await run(`UPDATE app_store_deployments SET app_id = ? WHERE app_slug = ? AND (app_id IS NULL OR app_id NOT IN (SELECT id FROM app_store_apps))
    AND recipe_json NOT LIKE '%"custom":true%'`, [app.id, app.slug]);
  await repairEvent(dep.id, `Catalog entry ${app.name} ${created ? 'restored from this installation (disabled)' : 'linked again'}.`,
    `Katalogeintrag ${app.name} ${created ? 'aus dieser Installation wiederhergestellt (deaktiviert)' : 'wieder verknüpft'}.`, `app_id=${app.id}`);
  await run(`INSERT INTO audit_log (user_id, user_email, action, target, details, ip) VALUES (NULL, ?, 'appstore.app.restore', ?, ?, '')`,
    [actor, `app:${app.id}`, `${app.name} (${app.slug}) from installation #${dep.id}`]).catch(() => {});
  return { state: created ? 'restored' : 'linked', app };
}

module.exports = {
  relinkDeployment,
  autoRelinkDeployments,
  cleanupWrongAutoRelinks,
  cleanupStaleAppLinks,
  staleAppLinks,
  startAutoRelink,
  restoreAppFromDeployment,
  resolvePrimaryUrl,
  syncPrimaryUrl,
  replaceDeploymentUrl,
  repairDeploymentUrls,
  setupUrlsFor,
  runSetupChecks,
  setupCheckCommand,
  activeInstallCount,
  loadDeploymentContext,
  execInContainer,
  execFsOnAgent,
  shellQuote,
  COMPOSE,
  ensureAppStoreSchema,
  getAppStoreSettings,
  saveAppStoreSettings,
  listApps,
  getApp,
  createApp,
  updateApp,
  setAppEnabled,
  setAppFileManager,
  setAppVerified,
  deleteApp,
  getUserAvailability,
  assertUserAppStoreEnabled,
  getUserCatalog,
  setAppFeatured,
  requestDeployment,
  onProvisioningFailed,
  onProvisioningSucceeded,
  ensureAppBaseTemplate,
  startBaseImagePreparation,
  getBaseImageState,
  getDeployment,
  listDeployments,
  retryDeployment,
  cancelDeployment,
  requestCustomDeployment,
  customAppClusters,
  getCustomApp,
  listCustomApps,
  updateCustomApp,
  composeHostPorts,
  dismissDeployment,
  resumeAppStoreDeployments,
  eligibleClusters,
  getLogo,
  discoverLogoForAdmin,
  migrateAppLogos,
  backfillVariableCredentials,
  checkDeploymentUpdates,
  checkAllDeploymentsForUser,
  getDeploymentSettings,
  saveDeploymentSettings,
  revealDeploymentValue,
  exportDeploymentConfig,
  refreshDeploymentOutputs,
  getDeploymentLogs,
  updateDeployment,
  setDeploymentAutoUpdate,
  startAppStoreAutoUpdates,
  markReadinessStarting,
  markResourceReadiness,
  onResourceResized,
  startReadinessMonitor,
  appLogoPath,
  normalizeAppInput,
  normalizeGameConsole,
  gameConsoleCommand,
  assertSlugFree
};
