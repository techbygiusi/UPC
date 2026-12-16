/**
 * 1.5.15: App Store test installations for the Hermes agent.
 *
 * Hermes may install catalog apps (also disabled ones) as test installations
 * for one fixed regular user chosen by the administrator (Hermes settings,
 * "test user"). Test installations are marked with requested_by = 'hermes-test'.
 * Only these installations can be retried, cancelled, deleted or repaired with
 * commands by Hermes; installations of real users stay read-only (logs).
 *
 * Environment:
 *   HERMES_APP_TESTS=0              switches the whole feature off (endpoints answer 403)
 *   HERMES_APP_TEST_MAX=5           test installations that may exist at the same time
 *   HERMES_APP_TEST_TTL_HOURS=24    test installations are removed automatically after this time (0 = never)
 */
const crypto = require('crypto');
const { get, run, all } = require('../config/database');
const { decrypt } = require('./cryptoService');
const { AppError } = require('../middleware/errorHandler');
const { HTTP_STATUS } = require('../config/constants');

const TEST_SOURCE = 'hermes-test';
const ACTIVE = ['queued', 'provisioning', 'installing', 'publishing', 'cancelling'];
const CANCELLABLE = ['queued', 'provisioning', 'installing', 'publishing'];
const MAX_COMMAND = 1500;

function appStore() { return require('./appStoreService'); }

function featureEnabled() {
  return String(process.env.HERMES_APP_TESTS || '1').trim() !== '0';
}

function maxTests() {
  const value = Number(process.env.HERMES_APP_TEST_MAX || 5);
  return Number.isInteger(value) && value > 0 ? Math.min(value, 50) : 5;
}

function ttlHours() {
  const value = Number(process.env.HERMES_APP_TEST_TTL_HOURS ?? 24);
  return Number.isFinite(value) && value >= 0 ? value : 24;
}

function assertFeature() {
  if (!featureEnabled()) throw new AppError('App test installations are switched off on this portal (HERMES_APP_TESTS=0)', HTTP_STATUS.FORBIDDEN);
}

async function testUser(config) {
  const userId = Number(config?.appTestUserId || 0);
  if (!userId) throw new AppError('No test user is set. The administrator selects one in the Hermes settings (Permissions).', HTTP_STATUS.CONFLICT);
  const user = await get('SELECT id, email, name, role FROM users WHERE id = ?', [userId]);
  if (!user || user.role !== 'user') throw new AppError('The selected test user no longer exists or is not a regular user', HTTP_STATUS.CONFLICT);
  return user;
}

function testHostname(slug) {
  const base = String(slug || 'app').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'app';
  return `test-${base}-${crypto.randomBytes(2).toString('hex')}`;
}

async function startTest(config, appId, body = {}) {
  assertFeature();
  const user = await testUser(config);
  const store = appStore();
  const app = await store.getApp(appId);
  if (!app) throw new AppError('App not found', HTTP_STATUS.NOT_FOUND);
  const existing = await get(`SELECT COUNT(*) AS count FROM app_store_deployments WHERE requested_by = ? AND (resource_id IS NOT NULL OR status IN (${ACTIVE.map(() => '?').join(',')}))`, [TEST_SOURCE, ...ACTIVE]);
  if (Number(existing?.count || 0) >= maxTests()) {
    throw new AppError(`At most ${maxTests()} test installations may exist at the same time. Delete an old test installation first.`, HTTP_STATUS.CONFLICT);
  }
  let clusterId = body.clusterId;
  if (!clusterId) {
    const clusters = await store.eligibleClusters(await store.getAppStoreSettings());
    const usable = clusters.find((item) => item.available);
    if (!usable) throw new AppError('No App Store cluster is available for a test installation', HTTP_STATUS.CONFLICT);
    clusterId = usable.clusterId;
  }
  return store.requestDeployment({
    userId: user.id,
    appId: app.id,
    clusterId,
    hostname: body.hostname || testHostname(app.slug),
    cores: body.cores,
    memoryMb: body.memoryMb,
    diskGb: body.diskGb,
    values: body.values && typeof body.values === 'object' ? body.values : {},
    requestedBy: TEST_SOURCE,
    allowDisabled: true
  });
}

async function testRow(deploymentId) {
  const row = await get('SELECT * FROM app_store_deployments WHERE id = ?', [deploymentId]);
  if (!row) throw new AppError('App installation not found', HTTP_STATUS.NOT_FOUND);
  if (row.requested_by !== TEST_SOURCE) throw new AppError('Only test installations created by Hermes can be changed. Installations of users are read only.', HTTP_STATUS.FORBIDDEN);
  return row;
}

async function listTests() {
  const rows = await all(`SELECT id FROM app_store_deployments WHERE requested_by = ? ORDER BY id DESC LIMIT 50`, [TEST_SOURCE]);
  const store = appStore();
  const list = [];
  for (const row of rows) {
    const dep = await store.getDeployment(row.id, { includeTechnical: false, includeSecrets: false });
    if (dep) list.push({ ...dep, events: undefined });
  }
  return { tests: list, max: maxTests(), ttlHours: ttlHours() };
}

async function retryTest(deploymentId) {
  assertFeature();
  await testRow(deploymentId);
  return appStore().retryDeployment(deploymentId);
}

async function cancelTest(deploymentId) {
  assertFeature();
  await testRow(deploymentId);
  return appStore().cancelDeployment(deploymentId);
}

// Removes the test container on Proxmox, its Public Access entries and all
// portal records. Running installations are cancelled instead (the portal then
// removes everything that was created).
async function deleteTest(deploymentId, { reason = 'hermes' } = {}) {
  const row = await testRow(deploymentId);
  const store = appStore();
  if (ACTIVE.includes(row.status)) {
    if (row.status === 'cancelling') return { state: 'cancelling' };
    if (CANCELLABLE.includes(row.status)) {
      await store.cancelDeployment(row.id);
      return { state: 'cancelling' };
    }
  }
  if (row.resource_id) {
    const resource = await get(`SELECT r.*, pc.url AS cluster_url, pc.api_token, pm.id AS provisioned_id, pm.user_id AS provisioned_user_id
      FROM resources r
      JOIN proxmox_clusters pc ON pc.id = r.cluster_id
      LEFT JOIN provisioned_machines pm ON pm.cluster_id = r.cluster_id AND CAST(pm.vmid AS TEXT) = CAST(r.container_id AS TEXT)
      WHERE r.id = ?`, [row.resource_id]);
    if (resource) {
      if (!resource.provisioned_id || String(resource.provisioned_user_id || '') !== String(resource.user_id || '')) {
        throw new AppError('This container was not created by the portal; it is not deleted automatically', HTTP_STATUS.CONFLICT);
      }
      const { getPangolinConfig, deletePublication } = require('./pangolinService');
      const { getAllContainers, destroyProxmoxResource } = require('./proxmoxService');
      const publications = await all('SELECT * FROM resource_publications WHERE resource_id = ?', [resource.id]);
      if (publications.length) {
        const publishingConfig = await getPangolinConfig(resource.cluster_id);
        for (const publication of publications) await deletePublication(publishingConfig, publication);
        await run('DELETE FROM resource_publications WHERE resource_id = ?', [resource.id]);
      }
      const apiToken = decrypt(resource.api_token);
      const live = (await getAllContainers(resource.cluster_url, apiToken)).find((item) => String(item.vmid) === String(resource.container_id));
      if (live) await destroyProxmoxResource(resource.cluster_url, apiToken, live.node, live.type, live.vmid);
      await run('DELETE FROM resource_credentials WHERE resource_id = ?', [resource.id]);
      await run('DELETE FROM resources WHERE id = ?', [resource.id]);
      await run('DELETE FROM provisioned_machines WHERE id = ?', [resource.provisioned_id]);
      try { require('./ownNetworkService').scheduleOwnNetworkSync(); } catch (_) { /* optional */ }
    }
  }
  await run('DELETE FROM app_store_deployment_events WHERE deployment_id = ?', [row.id]);
  await run('DELETE FROM app_store_deployments WHERE id = ?', [row.id]);
  await run(`INSERT INTO audit_log (user_id, user_email, action, target, details, ip) VALUES (NULL, 'hermes-agent', 'hermes.appstore.test.delete', ?, ?, '')`,
    [`appdeployment:${row.id}`, `${row.app_name} on ${row.hostname} (${reason})`]).catch(() => {});
  return { state: 'deleted' };
}

async function contextFor(row) {
  if (!row.resource_id) throw new AppError('This installation has no container (yet)', HTTP_STATUS.CONFLICT);
  return appStore().loadDeploymentContext(row.id);
}

// Node or agent problems (offline, container stopped) are reported as 502 with
// the original message instead of an internal server error.
async function channel(promise) {
  try { return await promise; } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(`Command channel: ${error.message}`, HTTP_STATUS.BAD_GATEWAY || 502);
  }
}

function clean(text, max) {
  const value = String(text || '').replace(/\x1b\[[0-9;]*m/g, '');
  return value.length > max ? value.slice(-max) : value;
}

// Container status and app logs of any App Store installation (read only).
async function readLogs(deploymentId, { tail = 200 } = {}) {
  const row = await get('SELECT * FROM app_store_deployments WHERE id = ?', [deploymentId]);
  if (!row) throw new AppError('App installation not found', HTTP_STATUS.NOT_FOUND);
  const store = appStore();
  const ctx = await channel(contextFor(row));
  const recipe = JSON.parse(ctx.recipe_json || '{}');
  const lines = Math.min(Math.max(Number(tail) || 200, 20), 1000);
  const dir = `/opt/${recipe.slug}`;
  const result = await channel(store.execInContainer(ctx,
    `cd ${dir} 2>/dev/null || { echo "app folder ${dir} is missing"; exit 1; }; ${store.COMPOSE} echo '### docker compose ps'; $DC ps -a 2>&1 | tail -c 3000; echo; echo '### docker compose logs'; $DC logs --no-color --timestamps --tail ${lines} 2>&1 | tail -c 26000`,
    90000, { priority: 'interactive' }));
  return {
    deploymentId: row.id,
    test: row.requested_by === TEST_SOURCE,
    status: row.status,
    output: clean(result.stdout, 30000),
    error: Number(result.exitCode) === 0 ? '' : clean(result.stderr, 1500),
    exitCode: Number(result.exitCode),
    fetchedAt: new Date().toISOString()
  };
}

// A shell command inside a test container, run in the app folder /opt/<slug>.
// $DC is set to "docker compose" (or docker-compose on old systems).
// 1.5.30: allowProduction (Hermes permission appsRepairProduction) also allows installations of users.
async function execInTest(deploymentId, command, { timeoutSeconds = 120, allowProduction = false } = {}) {
  const any = await get('SELECT requested_by FROM app_store_deployments WHERE id = ?', [deploymentId]);
  if (!any) throw new AppError('App installation not found', HTTP_STATUS.NOT_FOUND);
  const production = any.requested_by !== TEST_SOURCE;
  if (!production) assertFeature();
  if (production && !allowProduction) throw new AppError('Only test installations created by Hermes can be changed. Installations of users need the permission appsRepairProduction.', HTTP_STATUS.FORBIDDEN);
  const row = production ? await get('SELECT * FROM app_store_deployments WHERE id = ?', [deploymentId]) : await testRow(deploymentId);
  if (production && (row.status !== 'ready' || !row.resource_id)) throw new AppError('The installation is not linked to a running server; link it again first (POST /apps/deployments/:id/relink)', HTTP_STATUS.CONFLICT);
  const text = String(command || '').replace(/\r\n/g, '\n').trim();
  if (!text) throw new AppError('Command is required', HTTP_STATUS.BAD_REQUEST);
  if (text.length > MAX_COMMAND) throw new AppError(`Command is too long (max ${MAX_COMMAND} characters)`, HTTP_STATUS.BAD_REQUEST);
  const store = appStore();
  const ctx = await contextFor(row);
  const recipe = JSON.parse(ctx.recipe_json || '{}');
  const timeout = Math.min(Math.max(Number(timeoutSeconds) || 120, 5), 600) * 1000;
  const result = await channel(store.execInContainer(ctx, `mkdir -p /opt/${recipe.slug} && cd /opt/${recipe.slug} && ${store.COMPOSE} ${text}`, timeout, { priority: 'interactive' }));
  await run(`INSERT INTO audit_log (user_id, user_email, action, target, details, ip) VALUES (NULL, 'hermes-agent', ?, ?, ?, '')`,
    [production ? 'hermes.appstore.production.exec' : 'hermes.appstore.test.exec', `appdeployment:${row.id}`, text.slice(0, 500)]).catch(() => {});
  return {
    exitCode: Number(result.exitCode),
    stdout: clean(result.stdout, 20000),
    stderr: clean(result.stderr, 6000),
    channel: result.channel || ''
  };
}

// Old test installations are removed automatically (HERMES_APP_TEST_TTL_HOURS).
let cleanupTimer = null;
async function cleanupOldTests() {
  const hours = ttlHours();
  if (!hours || !featureEnabled()) return;
  const rows = await all(`SELECT id FROM app_store_deployments WHERE requested_by = ? AND created_at < datetime('now', ?)
    AND status NOT IN (${ACTIVE.map(() => '?').join(',')})`, [TEST_SOURCE, `-${Math.round(hours * 60)} minutes`, ...ACTIVE]);
  for (const row of rows) {
    try { await deleteTest(row.id, { reason: `older than ${hours} h` }); }
    catch (error) { console.error(`Hermes test installation ${row.id} could not be removed:`, error.message); }
  }
}

function startTestCleanup() {
  if (cleanupTimer) return;
  cleanupTimer = setInterval(() => { cleanupOldTests().catch((error) => console.error('Hermes test cleanup failed:', error.message)); }, 60 * 60 * 1000);
  if (cleanupTimer.unref) cleanupTimer.unref();
}

module.exports = {
  TEST_SOURCE,
  featureEnabled,
  maxTests,
  ttlHours,
  startTest,
  listTests,
  retryTest,
  cancelTest,
  deleteTest,
  readLogs,
  execInTest,
  startTestCleanup,
  cleanupOldTests
};
