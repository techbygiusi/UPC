/**
 * 1.5.156: setup tour after sign-in (UPC only). It walks through the menus that the portal needs
 * and shows for every step whether it is set up. This service only reads; it never changes a setting.
 * The tour comes back after every sign-in until the account picks "Don't show again"
 * (users.onboarding_hidden). ONBOARDING=0 switches the tour off for everybody.
 */
const { get, all, run } = require('../config/database');
const { getPortalMode } = require('./portalModeService');
const { decrypt } = require('./cryptoService');

const OK = 'ok';
const OPEN = 'open';
const OPTIONAL = 'optional';

function available() {
  if (String(process.env.ONBOARDING ?? '1').trim() === '0') return false;
  try { return require('../editions').editionId() === 'upc'; } catch (_) { return true; }
}

async function setting(key) {
  const row = await get('SELECT value FROM settings WHERE key = ?', [key]).catch(() => null);
  return row?.value ?? null;
}

/** Node names of a cluster from Proxmox; on any error only the nodes with a registered Tik count. */
async function clusterNodes(cluster) {
  try {
    const proxmox = require('./proxmoxService');
    const client = proxmox.createProxmoxClient(String(cluster.url || '').replace(/\/+$/, ''), decrypt(cluster.api_token), 4000);
    const response = await client.get('/api2/json/nodes');
    if (response.status >= 300) return [];
    return (response.data?.data || []).map((entry) => String(entry.node || '')).filter(Boolean);
  } catch (_) {
    return [];
  }
}

async function tiksState(clusters) {
  if (!clusters.length) return { state: OPEN, clusters: 0, total: 0, connected: 0 };
  const tiks = require('./tiksConnectorService');
  let total = 0;
  let connected = 0;
  for (const cluster of clusters) {
    const nodes = await clusterNodes(cluster);
    const result = await tiks.statusAll(cluster.id, nodes).catch(() => ({ total: nodes.length, connected: 0 }));
    total += Number(result.total || 0);
    connected += Number(result.connected || 0);
  }
  return { state: total > 0 && connected >= total ? OK : OPEN, clusters: clusters.length, total, connected };
}

async function emailConfigured() {
  const provider = String(await setting('email_provider') || 'smtp').trim().toLowerCase();
  if (provider === 'cloudflare') return !!(await setting('cloudflare_email_token'));
  return !!String(await setting('smtp_host') || '').trim();
}

async function adminSteps(user, personal) {
  const clusters = await all('SELECT * FROM proxmox_clusters ORDER BY name COLLATE NOCASE').catch(() => []);
  const selfService = clusters.filter((cluster) => Number(cluster.allow_provisioning ?? 0) === 1);
  const steps = {};

  steps.clusters = await tiksState(clusters);

  // Self-service: network and IDs. "Only for me" needs no VMID range; the IP pool is needed for the App Store.
  const vmidMissing = !personal && selfService.some((cluster) => cluster.vmid_min === null || cluster.vmid_max === null);
  const poolMissing = selfService.some((cluster) => !cluster.ip_start || !cluster.ip_end || !cluster.gateway);
  steps['ss-net'] = {
    state: selfService.length && !vmidMissing && !poolMissing ? OK : OPEN,
    selfService: selfService.length,
    vmidMissing,
    poolMissing
  };
  const first = selfService[0];
  steps['ss-storage'] = first
    ? { state: OK, storage: first.storage || 'local', cores: Number(first.max_cores || 2), memoryMb: Number(first.max_memory_mb || 2048), diskGb: Math.min(Number(first.max_disk_gb || 20), 128) }
    : { state: OPEN, selfService: 0 };
  steps['ss-rdp'] = { state: clusters.some((cluster) => String(cluster.rdp_gateway_host || '').trim()) ? OK : OPTIONAL };
  if (!personal) steps['ss-fw'] = { state: selfService.length ? OK : OPTIONAL };

  const pangolin = await get("SELECT COUNT(*) AS n FROM pangolin_cluster_settings WHERE enabled = 1 AND COALESCE(api_url, '') <> ''").catch(() => ({ n: 0 }));
  steps.pangolin = { state: Number(pangolin?.n || 0) > 0 ? OK : OPTIONAL };

  let pocketId = false;
  try { pocketId = !!(await require('./oidcService').getConfig()).enabled; } catch (_) { pocketId = false; }
  const mfa = Number(user.mfa_enabled || 0) === 1;
  steps.signin = { state: pocketId || mfa ? OK : OPEN, pocketId, mfa };

  if (!personal) {
    const counts = await get("SELECT (SELECT COUNT(*) FROM users WHERE role = 'user') AS users, (SELECT COUNT(*) FROM customer_groups) AS groups").catch(() => ({ users: 0, groups: 0 }));
    steps.users = { state: Number(counts?.users || 0) > 0 ? OK : OPEN, users: Number(counts?.users || 0), groups: Number(counts?.groups || 0) };
  }

  let pbsCount = 0;
  try { pbsCount = (await require('./pbsService').listServers()).length; } catch (_) { pbsCount = 0; }
  steps.pbs = { state: pbsCount ? OK : OPTIONAL, servers: pbsCount };

  let store = { state: OPEN, reason: 'off' };
  try {
    const appStore = require('./appStoreService');
    const settings = await appStore.getAppStoreSettings();
    if (!settings.enabled) store = { state: OPEN, reason: 'off' };
    else if (!settings.clusterIds.length) store = { state: OPEN, reason: 'no-cluster' };
    else {
      const usable = selfService.filter((cluster) => settings.clusterIds.includes(Number(cluster.id)) && cluster.ip_start && cluster.ip_end && cluster.gateway);
      store = usable.length ? { state: OK } : { state: OPEN, reason: 'pool' };
    }
  } catch (_) { store = { state: OPEN, reason: 'off' }; }
  steps.appstore = store;

  steps.email = { state: (await emailConfigured()) ? OK : OPEN };

  let orion = false;
  try { orion = !!(await require('./hermesService').getHermesConfig()).enabled; } catch (_) { orion = false; }
  steps.hermes = { state: orion ? OK : OPTIONAL };

  if (personal) {
    const ipam = Number(user.ipam_enabled || 0) === 1;
    const racks = Number(user.racks_enabled || 0) === 1;
    steps.features = { state: ipam || racks ? OK : OPTIONAL, ipam, racks };
  }
  return steps;
}

async function userSteps(user) {
  const steps = {};
  const servers = await get('SELECT COUNT(*) AS n FROM resources WHERE user_id = ?', [user.id]).catch(() => ({ n: 0 }));
  steps.services = { state: OK, servers: Number(servers?.n || 0) };
  let store = false;
  try { store = !!(await require('./appStoreService').getUserAvailability(user.id))?.enabled; } catch (_) { store = false; }
  steps.appstore = { state: store ? OK : OPTIONAL };
  steps.public = { state: OPTIONAL };
  steps.security = { state: Number(user.mfa_enabled || 0) === 1 ? OK : OPEN, mfa: Number(user.mfa_enabled || 0) === 1 };
  return steps;
}

async function state(userId, role) {
  if (!available()) return { available: false };
  const user = await get('SELECT id, role, mfa_enabled, ipam_enabled, racks_enabled, onboarding_hidden FROM users WHERE id = ?', [userId]);
  if (!user) return { available: false };
  const personal = (await getPortalMode()) === 'personal';
  const admin = role === 'admin' || user.role === 'admin';
  return {
    available: true,
    hidden: Number(user.onboarding_hidden || 0) === 1,
    mode: personal ? 'personal' : 'shared',
    role: admin ? 'admin' : 'user',
    steps: admin ? await adminSteps(user, personal) : await userSteps(user)
  };
}

async function setHidden(userId, hidden) {
  await run('UPDATE users SET onboarding_hidden = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [hidden ? 1 : 0, userId]);
  return { hidden: !!hidden };
}

module.exports = { available, state, setHidden };
