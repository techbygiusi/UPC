const { get, run, all } = require('../config/database');
const { decrypt } = require('./cryptoService');
const { getClusterDashboardStats } = require('./proxmoxService');
const { getPangolinConfig, testPangolinConnection } = require('./pangolinService');
const tiksConnector = require('./tiksConnectorService');
const { getHermesConfig, testHermesConnection } = require('./hermesService');

const SETTING_KEY = 'cluster_health_display_v1';
// 1.5.149: new tiles (data from dashboardTileService): backups, updates, availability, maintenance,
// IP usage and rack ("Only for me"), top guests, network, storage forecast and a note
const TILE_TYPES = ['backups', 'updates', 'availability', 'maintenance', 'ipusage', 'rack', 'topguests', 'network', 'forecast', 'note'];
const ALLOWED_TYPES = new Set(['cluster', 'cpu', 'memory', 'storage', 'nodes', 'uptime', 'clock', 'logo', 'pangolin', 'services', 'location', 'connectors', 'selfservice', 'publicaccess', 'adminagent', ...TILE_TYPES]);
const GLOBAL_TYPES = new Set(['clock', 'logo', 'adminagent', 'updates', 'availability', 'maintenance', 'ipusage', 'rack', 'note']);
// 1.5.51: "Custom Dashboard". The grid and the resolution are free; 8 x 4 at 800 x 480 stays the default
// so dashboards saved by older versions look the same.
const GRID_COLUMNS = 8;
const GRID_ROWS = 4;
const MAX_COLUMNS = 24;
const MAX_ROWS = 16;
const MIN_WIDTH = 320;
const MAX_WIDTH = 7680;
const MIN_HEIGHT = 240;
const MAX_HEIGHT = 4320;
const MIN_SIZE = { nodes: { w: 2, h: 1 }, cluster: { w: 2, h: 1 } };
const DEFAULT_TIME_ZONE = 'Europe/Berlin';
const DEFAULT_TIME_FORMAT = '24h';

const DEFAULT_CONFIG = {
  enabled: true,
  title: 'Cluster Health',
  theme: 'neon',
  public: false,
  shareToken: '',
  language: 'en',
  refreshSeconds: 10,
  columns: GRID_COLUMNS,
  rows: GRID_ROWS,
  width: 800,
  height: 480,
  widgets: []
};

function toInt(value, fallback, min, max) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function normalizeTimeZone(value) {
  const timezone = String(value || DEFAULT_TIME_ZONE).trim().slice(0, 80) || DEFAULT_TIME_ZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date());
    return timezone;
  } catch (_) {
    return DEFAULT_TIME_ZONE;
  }
}

function defaultSize(type) {
  if (type === 'nodes') return { w: 8, h: 1 };
  if (type === 'cluster') return { w: 4, h: 1 };
  return { w: 2, h: 1 };
}

// 1.5.51: every tile can take any size inside the grid (at least its minimum).
function sanitizeSize(type, w, h, columns = GRID_COLUMNS, rows = GRID_ROWS) {
  const min = MIN_SIZE[type] || { w: 1, h: 1 };
  const width = toInt(w, defaultSize(type).w, Math.min(min.w, columns), columns);
  const height = toInt(h, defaultSize(type).h, Math.min(min.h, rows), rows);
  return { w: width, h: height };
}

function sanitizeWidget(widget = {}, index = 0, columns = GRID_COLUMNS, rows = GRID_ROWS) {
  const type = ALLOWED_TYPES.has(String(widget.type || '')) ? String(widget.type) : 'cluster';
  const size = sanitizeSize(type, widget.w, widget.h, columns, rows);
  const w = size.w;
  const h = size.h;
  const x = toInt(widget.x, 0, 0, Math.max(0, columns - w));
  const y = toInt(widget.y, 0, 0, Math.max(0, rows - h));
  const clusterId = GLOBAL_TYPES.has(type) ? null : (Number.isInteger(Number(widget.clusterId)) ? Number(widget.clusterId) : null);
  return {
    id: String(widget.id || `widget-${Date.now()}-${index}`).slice(0, 80),
    type,
    clusterId,
    label: String(widget.label || '').trim().slice(0, 80),
    x,
    y,
    w,
    h,
    ...(type === 'clock' ? {
      timezone: normalizeTimeZone(widget.timezone),
      timeFormat: widget.timeFormat === '12h' ? '12h' : DEFAULT_TIME_FORMAT
    } : {}),
    ...(type === 'note' ? { text: String(widget.text || '').replace(/\r\n/g, '\n').slice(0, 600) } : {})
  };
}

function normalizeShareToken(value) {
  const token = String(value || '').trim();
  return /^[A-Za-z0-9_-]{24,64}$/.test(token) ? token : '';
}

function newShareToken() {
  return require('crypto').randomBytes(24).toString('base64url');
}

function normalizeConfig(input = {}) {
  const columns = toInt(input.columns, GRID_COLUMNS, 1, MAX_COLUMNS);
  const rows = toInt(input.rows, GRID_ROWS, 1, MAX_ROWS);
  const widgets = Array.isArray(input.widgets)
    ? input.widgets.filter((widget) => widget?.type !== 'useragent').slice(0, 96).map((widget, index) => sanitizeWidget(widget, index, columns, rows))
    : [];
  return {
    enabled: input.enabled !== false,
    title: String(input.title || DEFAULT_CONFIG.title).trim().slice(0, 80) || DEFAULT_CONFIG.title,
    // 1.5.51: one neon look only; the light theme is gone.
    theme: 'neon',
    public: input.public === true,
    shareToken: normalizeShareToken(input.shareToken),
    language: input.language === 'de' ? 'de' : 'en',
    refreshSeconds: toInt(input.refreshSeconds, DEFAULT_CONFIG.refreshSeconds, 5, 120),
    columns,
    rows,
    width: toInt(input.width, 800, MIN_WIDTH, MAX_WIDTH),
    height: toInt(input.height, 480, MIN_HEIGHT, MAX_HEIGHT),
    widgets
  };
}

/** 1.5.51: the old tokenless public kiosk URL, only when the operator asks for it. */
function legacyOpenDisplay() {
  return ['1', 'true', 'yes'].includes(String(process.env.CUSTOM_DASHBOARD_OPEN || '').trim().toLowerCase());
}

/** Public payload: the share token stays on the server. */
function publicConfig(config) {
  const { shareToken, ...rest } = config;
  return rest;
}

async function getClusterHealthDisplayConfig() {
  const row = await get('SELECT value FROM settings WHERE key = ?', [SETTING_KEY]);
  if (!row?.value) return { ...DEFAULT_CONFIG, widgets: [] };
  try {
    return normalizeConfig(JSON.parse(row.value));
  } catch (_) {
    return { ...DEFAULT_CONFIG, widgets: [] };
  }
}

async function saveClusterHealthDisplayConfig(input, { regenerateToken = false } = {}) {
  const previous = await getClusterHealthDisplayConfig();
  // The share token is made on the server and never taken from the browser.
  const config = { ...normalizeConfig(input), shareToken: previous.shareToken || '' };
  if (regenerateToken || (config.public && !config.shareToken)) config.shareToken = newShareToken();
  const clusterIds = Array.from(new Set(config.widgets.map((widget) => widget.clusterId).filter(Boolean)));
  if (clusterIds.length) {
    const placeholders = clusterIds.map(() => '?').join(',');
    const rows = await all(`SELECT id FROM proxmox_clusters WHERE id IN (${placeholders})`, clusterIds);
    const existing = new Set(rows.map((row) => Number(row.id)));
    for (const clusterId of clusterIds) {
      if (!existing.has(Number(clusterId))) throw new Error(`Cluster ${clusterId} does not exist`);
    }
  }

  await run(`
    INSERT INTO settings (key, value, updated_at)
    VALUES (?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP
  `, [SETTING_KEY, JSON.stringify(config)]);
  return config;
}

async function getPangolinWidgetStatus(clusterId) {
  try {
    const config = await getPangolinConfig(clusterId);
    if (!config.enabled) {
      return {
        state: 'disabled',
        baseDomain: config.baseDomain || '',
        message: 'Publishing disabled'
      };
    }

    const configured = !!(config.apiUrl && config.apiKey && config.orgId && config.siteId && config.domainId && config.baseDomain);
    if (!configured) {
      return {
        state: 'unconfigured',
        baseDomain: config.baseDomain || '',
        message: 'Pangolin configuration incomplete'
      };
    }

    await testPangolinConnection({ clusterId });
    return {
      state: 'online',
      baseDomain: config.baseDomain || '',
      message: 'Pangolin API reachable'
    };
  } catch (err) {
    return {
      state: 'offline',
      baseDomain: '',
      message: 'Pangolin API unavailable'
    };
  }
}


async function getAgentWidgetStatus() {
  const config = await getHermesConfig();
  const check = async (enabled, name, apiUrl, apiKey, model) => {
    if (!enabled) return { state: 'disabled', name, model };
    if (!apiUrl || !apiKey) return { state: 'unconfigured', name, model };
    try {
      await Promise.race([
        testHermesConnection({ apiUrl, apiKey }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 3500))
      ]);
      return { state: 'online', name, model };
    } catch (_) {
      return { state: 'offline', name, model };
    }
  };
  const adminAgent = await check(config.enabled, config.name || 'Orion', config.apiUrl, config.apiKey, config.model);
  return { adminAgent };
}

function emptyClusterData(cluster, error = '') {
  return {
    id: Number(cluster.id),
    name: cluster.name,
    location: cluster.location_label || '',
    nodes: [],
    totals: {
      nodes: 0,
      online: 0,
      cpuPercent: 0,
      mem: 0,
      maxmem: 0,
      memPercent: 0,
      storageUsed: 0,
      storageTotal: 0,
      storagePercent: 0
    },
    error: error || 'Cluster unavailable'
  };
}

let cache = { key: '', expiresAt: 0, data: null };

// 1.5.149: data of the new tiles; IP usage and rack belong to the owner ("Only for me": the first administrator)
async function displayTiles(config) {
  const requests = config.widgets.filter((widget) => TILE_TYPES.includes(widget.type) && widget.type !== 'note')
    .map((widget) => ({ type: widget.type, clusterId: widget.clusterId || 0 }));
  if (!requests.length) return {};
  const personal = (await require('./portalModeService').getPortalMode()) === 'personal';
  const owner = personal ? await get("SELECT id FROM users WHERE role = 'admin' AND admin_of_user_id IS NULL ORDER BY id LIMIT 1").catch(() => null) : null;
  return require('./dashboardTileService').tileData(requests, { scope: 'display', userId: owner?.id || 0, personal: personal && !!owner });
}

async function getClusterHealthDisplayData(preloadedConfig = null) {
  const config = preloadedConfig || await getClusterHealthDisplayConfig();
  const tiles = await displayTiles(config).catch(() => ({}));
  return { ...(await clusterDisplayData(config)), tiles };
}

async function clusterDisplayData(config) {
  const clusterIds = Array.from(new Set(config.widgets.map((widget) => widget.clusterId).filter(Boolean))).sort((a, b) => a - b);
  const pangolinClusterIds = Array.from(new Set(config.widgets.filter((widget) => widget.type === 'pangolin').map((widget) => widget.clusterId).filter(Boolean))).sort((a, b) => a - b);
  const needsServiceCounts = config.widgets.some((widget) => widget.type === 'services');
  const needsConnectors = config.widgets.some((widget) => widget.type === 'connectors');
  const needsAgentStatus = config.widgets.some((widget) => widget.type === 'adminagent');
  const cacheKey = JSON.stringify({ clusterIds, pangolinClusterIds, needsServiceCounts, needsConnectors, needsAgentStatus });

  if (cache.data && cache.key === cacheKey && cache.expiresAt > Date.now()) {
    return { config: publicConfig(config), clusters: cache.data.clusters, system: cache.data.system };
  }

  const system = needsAgentStatus ? await getAgentWidgetStatus() : {};
  if (!clusterIds.length) return { config: publicConfig(config), clusters: [], system };
  const placeholders = clusterIds.map(() => '?').join(',');
  const clusters = await all(`
    SELECT id, name, url, api_token, location_label, allow_provisioning, allow_publishing
    FROM proxmox_clusters
    WHERE id IN (${placeholders})
    ORDER BY name COLLATE NOCASE
  `, clusterIds);

  const serviceCounts = new Map();
  if (needsServiceCounts) {
    // Count the same managed resource rows that back the Admin/User Services views.
    // A correlated lookup per selected cluster avoids stale/mismatched grouping when
    // older databases contain mixed SQLite affinity values in cluster_id.
    await Promise.all(clusterIds.map(async (clusterId) => {
      const row = await get('SELECT COUNT(*) AS total FROM resources WHERE CAST(cluster_id AS INTEGER) = ?', [Number(clusterId)]);
      serviceCounts.set(Number(clusterId), Number(row?.total || 0));
    }));
  }

  const pangolinSet = new Set(pangolinClusterIds.map(Number));
  const data = await Promise.all(clusters.map(async (cluster) => {
    const clusterId = Number(cluster.id);
    const [statsResult, pangolinResult] = await Promise.allSettled([
      getClusterDashboardStats(String(cluster.url || '').replace(/\/+$/, ''), decrypt(cluster.api_token)),
      pangolinSet.has(clusterId) ? getPangolinWidgetStatus(clusterId) : Promise.resolve(null)
    ]);

    const base = statsResult.status === 'fulfilled'
      ? {
          id: clusterId,
          name: cluster.name,
          location: cluster.location_label || '',
          ...statsResult.value
        }
      : emptyClusterData(cluster, statsResult.reason?.message || 'Cluster unavailable');

    let connectors = { total: 0, connected: 0, registered: 0, nodes: [] };
    if (needsConnectors) {
      // Merge live Proxmox node names with every connector key actually registered
      // for the cluster. This keeps the widget accurate even when node discovery is
      // temporarily incomplete or registration casing differs from Proxmox output.
      const expectedNodes = (base.nodes || []).map((node) => node.node).filter(Boolean);
      connectors = await tiksConnector.statusAll(clusterId, expectedNodes).catch(() => ({ total: expectedNodes.length, connected: 0, registered: 0, nodes: [] }));
    }

    return {
      ...base,
      selfServiceEnabled: Number(cluster.allow_provisioning || 0) === 1,
      publicAccessEnabled: Number(cluster.allow_publishing ?? 1) === 1,
      connectors,
      portalServices: serviceCounts.get(clusterId) || 0,
      pangolin: pangolinResult.status === 'fulfilled' ? pangolinResult.value : {
        state: 'offline',
        baseDomain: '',
        message: 'Pangolin API unavailable'
      }
    };
  }));

  cache = { key: cacheKey, expiresAt: Date.now() + 5000, data: { clusters: data, system } };
  return { config: publicConfig(config), clusters: data, system };
}

module.exports = {
  DEFAULT_CONFIG,
  getClusterHealthDisplayConfig,
  saveClusterHealthDisplayConfig,
  getClusterHealthDisplayData,
  legacyOpenDisplay,
  publicConfig
};
