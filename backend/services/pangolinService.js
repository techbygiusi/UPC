const axios = require('axios');
const { trimTrailingSlashes } = require('../utils/safeText');
const http = require('http');
const https = require('https');
const { get, all, run } = require('../config/database');
const { encrypt, decrypt } = require('./cryptoService');
const { AppError } = require('../middleware/errorHandler');
const { HTTP_STATUS } = require('../config/constants');

const RAW_PORT_MIN = 20000;
const RAW_PORT_MAX = 26000;
const RAW_PORT_POLICY = `${RAW_PORT_MIN}-${RAW_PORT_MAX}`;
const HTTP_PORT_POLICY = '80,443,3000-9999';

const SETTING_KEYS = {
  enabled: 'pangolin_enabled',
  apiUrl: 'pangolin_api_url',
  apiKey: 'pangolin_api_key',
  orgId: 'pangolin_org_id',
  siteId: 'pangolin_site_id',
  domainId: 'pangolin_domain_id',
  baseDomain: 'pangolin_base_domain',
  httpEnabled: 'pangolin_http_enabled',
  tcpEnabled: 'pangolin_tcp_enabled',
  udpEnabled: 'pangolin_udp_enabled',
  allowedHttpPorts: 'pangolin_allowed_http_ports',
  allowedTcpPorts: 'pangolin_allowed_tcp_ports',
  allowedUdpPorts: 'pangolin_allowed_udp_ports',
  defaultTargetMethod: 'pangolin_default_target_method',
  reservedSubdomains: 'pangolin_reserved_subdomains',
  extraDomains: 'pangolin_extra_domains', // 1.4.163
  sites: 'pangolin_sites' // 1.4.166
};

const DEFAULTS = {
  enabled: false,
  apiUrl: '',
  apiKey: '',
  orgId: '',
  siteId: '',
  domainId: '',
  baseDomain: '',
  httpEnabled: true,
  tcpEnabled: true,
  udpEnabled: true,
  allowedHttpPorts: HTTP_PORT_POLICY,
  allowedTcpPorts: RAW_PORT_POLICY,
  allowedUdpPorts: RAW_PORT_POLICY,
  defaultTargetMethod: 'http',
  reservedSubdomains: 'www,api,admin,pangolin,pangolin-api,portal',
  extraDomains: [],
  sites: []
};

/* 1.4.163: more than one domain. The configured domain (domainId/baseDomain) is the default for
   everyone; extra domains can be enabled and limited to selected users (empty list = all users). */
function normalizeExtraDomains(value) {
  let list = value;
  if (typeof list === 'string') { try { list = JSON.parse(list || '[]'); } catch (_) { list = []; } }
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  return list.map((item) => ({
    id: String(item?.id ?? '').trim(),
    name: normalizeBaseDomain(item?.name || ''),
    users: Array.isArray(item?.users) ? [...new Set(item.users.map(Number).filter((id) => Number.isInteger(id) && id > 0))] : []
  })).filter((item) => item.id && item.name && /^[a-z0-9.-]+$/.test(item.name) && !seen.has(item.id) && seen.add(item.id)).slice(0, 50);
}

/* 1.4.166: several Pangolin sites (Standorte) per cluster. Every configured site is used to
   recognise existing endpoints; sites with selfService get a target for new endpoints (the same
   target on several sites = redundancy, as Pangolin shows it in its target list). */
function normalizeSites(value) {
  let list = value;
  if (typeof list === 'string') { try { list = JSON.parse(list || '[]'); } catch (_) { list = []; } }
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  return list.map((item) => ({ id: String(item?.id ?? '').trim(), name: String(item?.name || '').slice(0, 120), selfService: item?.selfService !== false }))
    .filter((item) => /^\d+$/.test(item.id) && !seen.has(item.id) && seen.add(item.id)).slice(0, 30);
}

function configuredSites(config) {
  const sites = normalizeSites(config.sites);
  if (sites.length) return sites;
  return /^\d+$/.test(String(config.siteId || '')) ? [{ id: String(config.siteId), name: '', selfService: true }] : [];
}

function selfServiceSiteIds(config) {
  const ids = configuredSites(config).filter((item) => item.selfService).map((item) => Number(item.id));
  return ids.length ? ids : (/^\d+$/.test(String(config.siteId || '')) ? [Number(config.siteId)] : []);
}

async function resourceTargets(config, resourceId) {
  return extractCollection(await request(config, 'get', `/resource/${resourceId}/targets`), ['targets']);
}

function listDomains(config) {
  const base = config.domainId && config.baseDomain ? [{ id: String(config.domainId), name: config.baseDomain, isDefault: true, users: [] }] : [];
  const extra = normalizeExtraDomains(config.extraDomains).filter((item) => item.id !== String(config.domainId)).map((item) => ({ ...item, isDefault: false }));
  return [...base, ...extra];
}

function domainsForUser(config, userId) {
  return listDomains(config).filter((item) => item.isDefault || !item.users.length || item.users.includes(Number(userId)));
}

/** Picks the domain for a publication; `keepId` allows the domain a publication already uses. */
function resolveDomain(config, domainId, userId, { keepId = '', keepName = '' } = {}) {
  const all = listDomains(config);
  const fallback = all[0] || { id: String(config.domainId || ''), name: config.baseDomain, isDefault: true, users: [] };
  if (!domainId) return fallback;
  const wanted = String(domainId);
  const kept = keepId && String(keepId) === wanted;
  const allowed = domainsForUser(config, userId).find((item) => item.id === wanted)
    || (kept ? (all.find((item) => item.id === wanted) || (keepName ? { id: wanted, name: keepName, isDefault: false, users: [] } : null)) : null);
  if (!allowed) throw new AppError('This domain is not available for your account', HTTP_STATUS.FORBIDDEN);
  return allowed;
}

function toBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
}

function normalizeApiUrl(value) {
  let url = trimTrailingSlashes(String(value || '').trim());
  url = url.replace(/\/v1\/docs\/?$/i, '/v1').replace(/\/v1\/openapi\.(json|yaml)$/i, '/v1');
  if (url && !/\/v1$/i.test(url)) url += '/v1';
  return url;
}

function normalizeBaseDomain(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/$/, '');
}

function normalizePortPolicy(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const normalized = raw
    .split(/[\s,;]+/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const match = part.match(/^(\d{1,5})(?:-(\d{1,5}))?$/);
      if (!match) throw new AppError(`Invalid port entry: ${part}`, HTTP_STATUS.BAD_REQUEST);
      const start = Number(match[1]);
      const end = match[2] ? Number(match[2]) : start;
      if (start < 1 || start > 65535 || end < 1 || end > 65535 || start > end) {
        throw new AppError(`Invalid port range: ${part}`, HTTP_STATUS.BAD_REQUEST);
      }
      return start === end ? String(start) : `${start}-${end}`;
    });
  return [...new Set(normalized)].join(',');
}

function parsePortPolicy(value) {
  const normalized = normalizePortPolicy(value);
  if (!normalized) return [];
  return normalized.split(',').map((part) => {
    const [start, end] = part.split('-').map(Number);
    return { start, end: end || start };
  });
}

function compactPortPolicy(value) {
  const ranges = parsePortPolicy(value);
  return ranges
    .filter((range, index) => {
      if (range.start !== range.end) return true;
      return !ranges.some((other, otherIndex) =>
        otherIndex !== index && other.start <= range.start && other.end >= range.end
      );
    })
    .map((range) => range.start === range.end ? String(range.start) : `${range.start}-${range.end}`)
    .join(',');
}

function isPortAllowed(port, policy) {
  const value = Number(port);
  if (!Number.isInteger(value) || value < 1 || value > 65535) return false;
  return parsePortPolicy(policy).some((range) => value >= range.start && value <= range.end);
}

// 1.5.29: public TCP/UDP ports are no longer fixed to 20000-26000. The administrator decides per
// cluster which ports are allowed (e.g. 25,465,993 for a mail server); each port must also exist on
// the Pangolin server (Gerbil port + Traefik entrypoint tcp-<port>/udp-<port>).
// RAW_PORT_POOL limits what may be entered at all (default 1-65535, "20000-26000" = old behaviour),
// RAW_PORT_RESERVED are never allowed (Pangolin's own ports: web, websecure, WireGuard).
function rawPortPool() {
  try { return parsePortPolicy(process.env.RAW_PORT_POOL || '1-65535'); } catch (_) { return [{ start: 1, end: 65535 }]; }
}
function rawPortReserved(protocol) {
  const fallback = protocol === 'udp' ? '51820,21820' : '80,443';
  const raw = protocol === 'udp' ? process.env.RAW_PORT_RESERVED_UDP : process.env.RAW_PORT_RESERVED_TCP;
  try { return new Set(parsePortPolicy(raw === undefined ? fallback : raw).flatMap((range) => Array.from({ length: Math.min(range.end - range.start + 1, 1000) }, (_, i) => range.start + i))); } catch (_) { return new Set(); }
}
function rawPortProblem(port, protocol) {
  const value = Number(port);
  if (!Number.isInteger(value) || value < 1 || value > 65535) return 'must be between 1 and 65535';
  if (!rawPortPool().some((range) => value >= range.start && value <= range.end)) return `is outside ${process.env.RAW_PORT_POOL || '1-65535'}`;
  if (rawPortReserved(protocol).has(value)) return 'is reserved for Pangolin itself';
  return '';
}

function validateRawPortPolicy(protocol, policy) {
  if (!policy) return;
  const pool = rawPortPool();
  const reserved = rawPortReserved(protocol);
  for (const range of parsePortPolicy(policy)) {
    if (!pool.some((item) => range.start >= item.start && range.end <= item.end)) {
      throw new AppError(`${protocol.toUpperCase()} port range ${range.start}${range.end !== range.start ? `-${range.end}` : ''} is outside ${process.env.RAW_PORT_POOL || '1-65535'}`, HTTP_STATUS.BAD_REQUEST);
    }
    const hit = [...reserved].find((port) => port >= range.start && port <= range.end);
    if (hit) throw new AppError(`${protocol.toUpperCase()} port ${hit} is reserved for Pangolin itself and cannot be allowed`, HTTP_STATUS.BAD_REQUEST);
  }
}

function assertRawPort(port, protocol) {
  const problem = rawPortProblem(port, protocol);
  if (problem) throw new AppError(`Public ${protocol.toUpperCase()} port ${port} ${problem}`, HTTP_STATUS.FORBIDDEN);
}

function normalizeSubdomain(value, { allowEmpty = false } = {}) {
  const subdomain = String(value || '').trim().toLowerCase();
  if (!subdomain && allowEmpty) return ''; // 1.4.170: endpoint directly on the domain (taken over from Pangolin)
  if (!subdomain) {
    throw new AppError('Subdomain is required', HTTP_STATUS.BAD_REQUEST);
  }
  if (subdomain.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(subdomain)) {
    throw new AppError('Subdomain may only contain lowercase letters, numbers and hyphens', HTTP_STATUS.BAD_REQUEST);
  }
  return subdomain;
}

function extractCollection(payload, keys = []) {
  const data = payload?.data?.data ?? payload?.data ?? payload;
  if (Array.isArray(data)) return data;
  for (const key of keys) {
    if (Array.isArray(data?.[key])) return data[key];
  }
  if (data && typeof data === 'object') {
    const firstArray = Object.values(data).find(Array.isArray);
    if (firstArray) return firstArray;
  }
  return [];
}

async function readSettingRows() {
  const values = Object.values(SETTING_KEYS);
  const placeholders = values.map(() => '?').join(',');
  const rows = await all(`SELECT key, value FROM settings WHERE key IN (${placeholders})`, values);
  return rows.reduce((acc, row) => {
    acc[row.key] = row.value;
    return acc;
  }, {});
}

function configFromRows(rows = {}) {
  const storedHttpPolicy = String(rows[SETTING_KEYS.allowedHttpPorts] ?? '').trim();
  const storedTcpPolicy = String(rows[SETTING_KEYS.allowedTcpPorts] ?? '').trim();
  const storedUdpPolicy = String(rows[SETTING_KEYS.allowedUdpPorts] ?? '').trim();
  const legacyPreparedRawState = !storedTcpPolicy && !storedUdpPolicy;

  return {
    enabled: toBoolean(rows[SETTING_KEYS.enabled], DEFAULTS.enabled),
    apiUrl: normalizeApiUrl(rows[SETTING_KEYS.apiUrl] ?? DEFAULTS.apiUrl),
    apiKey: decrypt(rows[SETTING_KEYS.apiKey] || ''),
    orgId: String(rows[SETTING_KEYS.orgId] ?? DEFAULTS.orgId).trim(),
    siteId: String(rows[SETTING_KEYS.siteId] ?? DEFAULTS.siteId).trim(),
    domainId: String(rows[SETTING_KEYS.domainId] ?? DEFAULTS.domainId).trim(),
    baseDomain: normalizeBaseDomain(rows[SETTING_KEYS.baseDomain] ?? DEFAULTS.baseDomain),
    httpEnabled: toBoolean(rows[SETTING_KEYS.httpEnabled], DEFAULTS.httpEnabled),
    // v3.1.49: turn the previous empty "prepared" raw state into the active fixed pool.
    tcpEnabled: legacyPreparedRawState ? true : toBoolean(rows[SETTING_KEYS.tcpEnabled], DEFAULTS.tcpEnabled),
    udpEnabled: legacyPreparedRawState ? true : toBoolean(rows[SETTING_KEYS.udpEnabled], DEFAULTS.udpEnabled),
    // Remove redundant single-port entries already covered by a configured range.
    allowedHttpPorts: storedHttpPolicy ? compactPortPolicy(storedHttpPolicy) : DEFAULTS.allowedHttpPorts,
    allowedTcpPorts: storedTcpPolicy || DEFAULTS.allowedTcpPorts,
    allowedUdpPorts: storedUdpPolicy || DEFAULTS.allowedUdpPorts,
    defaultTargetMethod: ['http', 'https', 'h2c'].includes(String(rows[SETTING_KEYS.defaultTargetMethod] || '').toLowerCase())
      ? String(rows[SETTING_KEYS.defaultTargetMethod]).toLowerCase()
      : DEFAULTS.defaultTargetMethod,
    reservedSubdomains: String(rows[SETTING_KEYS.reservedSubdomains] ?? DEFAULTS.reservedSubdomains),
    extraDomains: normalizeExtraDomains(rows[SETTING_KEYS.extraDomains] || '[]'),
    sites: normalizeSites(rows[SETTING_KEYS.sites] || '[]')
  };
}

async function readClusterConfigRow(clusterId) {
  if (!clusterId) return null;
  return get('SELECT * FROM pangolin_cluster_settings WHERE cluster_id = ?', [clusterId]);
}

function configFromClusterRow(row) {
  if (!row) return null;
  const storedHttpPolicy = String(row.allowed_http_ports || '').trim();
  const storedTcpPolicy = String(row.allowed_tcp_ports || '').trim();
  const storedUdpPolicy = String(row.allowed_udp_ports || '').trim();
  return {
    enabled: toBoolean(row.enabled, DEFAULTS.enabled),
    apiUrl: normalizeApiUrl(row.api_url || ''),
    apiKey: decrypt(row.api_key || ''),
    orgId: String(row.org_id || '').trim(),
    siteId: String(row.site_id || '').trim(),
    domainId: String(row.domain_id || '').trim(),
    baseDomain: normalizeBaseDomain(row.base_domain || ''),
    httpEnabled: toBoolean(row.http_enabled, DEFAULTS.httpEnabled),
    tcpEnabled: toBoolean(row.tcp_enabled, DEFAULTS.tcpEnabled),
    udpEnabled: toBoolean(row.udp_enabled, DEFAULTS.udpEnabled),
    allowedHttpPorts: storedHttpPolicy ? compactPortPolicy(storedHttpPolicy) : DEFAULTS.allowedHttpPorts,
    allowedTcpPorts: storedTcpPolicy || DEFAULTS.allowedTcpPorts,
    allowedUdpPorts: storedUdpPolicy || DEFAULTS.allowedUdpPorts,
    defaultTargetMethod: ['http', 'https', 'h2c'].includes(String(row.default_target_method || '').toLowerCase())
      ? String(row.default_target_method).toLowerCase()
      : DEFAULTS.defaultTargetMethod,
    reservedSubdomains: String(row.reserved_subdomains || DEFAULTS.reservedSubdomains),
    extraDomains: normalizeExtraDomains(row.extra_domains || '[]'),
    sites: normalizeSites(row.sites_json || '[]'),
    clusterConfigured: true,
    clusterId: Number(row.cluster_id)
  };
}

async function getPangolinConfig(clusterId = null) {
  if (clusterId) {
    const clusterConfig = configFromClusterRow(await readClusterConfigRow(clusterId));
    if (clusterConfig) return clusterConfig;
    const inherited = configFromRows(await readSettingRows());
    return { ...inherited, clusterConfigured: false, clusterId: Number(clusterId) };
  }
  return { ...configFromRows(await readSettingRows()), clusterConfigured: false, clusterId: null };
}

function mergeInputWithStored(input = {}, stored = DEFAULTS) {
  const submittedKey = String(input.apiKey || '').trim();
  const apiKey = !submittedKey || submittedKey === '***hidden***' ? stored.apiKey : submittedKey;
  return {
    enabled: toBoolean(input.enabled, stored.enabled),
    apiUrl: normalizeApiUrl(input.apiUrl ?? stored.apiUrl),
    apiKey,
    orgId: String(input.orgId ?? stored.orgId ?? '').trim(),
    siteId: String(input.siteId ?? stored.siteId ?? '').trim(),
    domainId: String(input.domainId ?? stored.domainId ?? '').trim(),
    baseDomain: normalizeBaseDomain(input.baseDomain ?? stored.baseDomain),
    httpEnabled: toBoolean(input.httpEnabled, stored.httpEnabled),
    tcpEnabled: toBoolean(input.tcpEnabled, stored.tcpEnabled),
    udpEnabled: toBoolean(input.udpEnabled, stored.udpEnabled),
    allowedHttpPorts: normalizePortPolicy(input.allowedHttpPorts ?? stored.allowedHttpPorts),
    allowedTcpPorts: normalizePortPolicy(input.allowedTcpPorts ?? stored.allowedTcpPorts),
    allowedUdpPorts: normalizePortPolicy(input.allowedUdpPorts ?? stored.allowedUdpPorts),
    defaultTargetMethod: ['http', 'https', 'h2c'].includes(String(input.defaultTargetMethod ?? stored.defaultTargetMethod).toLowerCase())
      ? String(input.defaultTargetMethod ?? stored.defaultTargetMethod).toLowerCase()
      : 'http',
    reservedSubdomains: String(input.reservedSubdomains ?? stored.reservedSubdomains ?? '').trim().toLowerCase(),
    extraDomains: normalizeExtraDomains(input.extraDomains !== undefined ? input.extraDomains : stored.extraDomains),
    sites: normalizeSites(input.sites !== undefined ? input.sites : stored.sites)
  };
}

function validateConfig(config, { requireSelection = true } = {}) {
  validateRawPortPolicy('tcp', config.allowedTcpPorts);
  validateRawPortPolicy('udp', config.allowedUdpPorts);
  if (!config.apiUrl || !/^https?:\/\//i.test(config.apiUrl)) {
    throw new AppError('Pangolin API URL must start with http:// or https://', HTTP_STATUS.BAD_REQUEST);
  }
  if (!config.apiKey) throw new AppError('Pangolin API key is required', HTTP_STATUS.BAD_REQUEST);
  if (!config.orgId) throw new AppError('Pangolin organization ID is required', HTTP_STATUS.BAD_REQUEST);
  if (requireSelection) {
    if (!/^\d+$/.test(String(config.siteId))) throw new AppError('Pangolin site ID is required', HTTP_STATUS.BAD_REQUEST);
    if (!config.domainId) throw new AppError('Pangolin domain ID is required', HTTP_STATUS.BAD_REQUEST);
    if (!config.baseDomain || !/^[a-z0-9.-]+$/.test(config.baseDomain)) {
      throw new AppError('Pangolin base domain is required', HTTP_STATUS.BAD_REQUEST);
    }
  }
  if (config.httpEnabled && !config.allowedHttpPorts) throw new AppError('Set at least one allowed HTTP port', HTTP_STATUS.BAD_REQUEST);
  if (config.tcpEnabled && !config.allowedTcpPorts) throw new AppError('Set at least one allowed TCP port', HTTP_STATUS.BAD_REQUEST);
  if (config.udpEnabled && !config.allowedUdpPorts) throw new AppError('Set at least one allowed UDP port', HTTP_STATUS.BAD_REQUEST);
  return config;
}

// 1.4.168: settings copied from another cluster bring that cluster's API key along.
async function withCopiedKey(input = {}) {
  const from = Number(input.copyFromClusterId || 0) || null;
  const key = String(input.apiKey || '').trim();
  if (!from || (key && key !== '***hidden***')) return input;
  const source = await getPangolinConfig(from);
  return source.apiKey ? { ...input, apiKey: source.apiKey } : input;
}

async function savePangolinConfig(rawInput = {}, clusterId = null) {
  const input = await withCopiedKey(rawInput);
  const normalizedClusterId = Number(clusterId || input.clusterId || 0) || null;
  const stored = await getPangolinConfig(normalizedClusterId);
  const config = mergeInputWithStored(input, stored);
  // 1.4.166: with several sites the primary site is the first self-service site
  if (config.sites.length) {
    const primary = config.sites.find((item) => item.selfService) || config.sites[0];
    config.siteId = primary.id;
  }
  validateRawPortPolicy('tcp', config.allowedTcpPorts);
  validateRawPortPolicy('udp', config.allowedUdpPorts);
  if (config.enabled) validateConfig(config);

  if (normalizedClusterId) {
    const cluster = await get('SELECT id, allow_publishing FROM proxmox_clusters WHERE id = ?', [normalizedClusterId]);
    if (!cluster) throw new AppError('Cluster not found', HTTP_STATUS.NOT_FOUND);
    if (Number(cluster.allow_publishing ?? 1) !== 1) {
      throw new AppError('Public access is disabled for this cluster', HTTP_STATUS.BAD_REQUEST);
    }
    await run(
      `INSERT INTO pangolin_cluster_settings (
        cluster_id, enabled, api_url, api_key, org_id, site_id, domain_id, base_domain,
        http_enabled, tcp_enabled, udp_enabled, allowed_http_ports, allowed_tcp_ports,
        allowed_udp_ports, default_target_method, reserved_subdomains, extra_domains, sites_json, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(cluster_id) DO UPDATE SET
        enabled = excluded.enabled,
        api_url = excluded.api_url,
        api_key = excluded.api_key,
        org_id = excluded.org_id,
        site_id = excluded.site_id,
        domain_id = excluded.domain_id,
        base_domain = excluded.base_domain,
        http_enabled = excluded.http_enabled,
        tcp_enabled = excluded.tcp_enabled,
        udp_enabled = excluded.udp_enabled,
        allowed_http_ports = excluded.allowed_http_ports,
        allowed_tcp_ports = excluded.allowed_tcp_ports,
        allowed_udp_ports = excluded.allowed_udp_ports,
        default_target_method = excluded.default_target_method,
        reserved_subdomains = excluded.reserved_subdomains,
        extra_domains = excluded.extra_domains,
        sites_json = excluded.sites_json,
        updated_at = CURRENT_TIMESTAMP`,
      [
        normalizedClusterId,
        config.enabled ? 1 : 0,
        config.apiUrl,
        config.apiKey ? encrypt(config.apiKey) : '',
        config.orgId,
        config.siteId,
        config.domainId,
        config.baseDomain,
        config.httpEnabled ? 1 : 0,
        config.tcpEnabled ? 1 : 0,
        config.udpEnabled ? 1 : 0,
        config.allowedHttpPorts,
        config.allowedTcpPorts,
        config.allowedUdpPorts,
        config.defaultTargetMethod,
        config.reservedSubdomains,
        JSON.stringify(config.extraDomains || []),
        JSON.stringify(config.sites || [])
      ]
    );
    return { ...config, clusterConfigured: true, clusterId: normalizedClusterId };
  }

  const entries = [
    [SETTING_KEYS.enabled, config.enabled ? '1' : '0'],
    [SETTING_KEYS.apiUrl, config.apiUrl],
    [SETTING_KEYS.apiKey, config.apiKey ? encrypt(config.apiKey) : ''],
    [SETTING_KEYS.orgId, config.orgId],
    [SETTING_KEYS.siteId, config.siteId],
    [SETTING_KEYS.domainId, config.domainId],
    [SETTING_KEYS.baseDomain, config.baseDomain],
    [SETTING_KEYS.httpEnabled, config.httpEnabled ? '1' : '0'],
    [SETTING_KEYS.tcpEnabled, config.tcpEnabled ? '1' : '0'],
    [SETTING_KEYS.udpEnabled, config.udpEnabled ? '1' : '0'],
    [SETTING_KEYS.allowedHttpPorts, config.allowedHttpPorts],
    [SETTING_KEYS.allowedTcpPorts, config.allowedTcpPorts],
    [SETTING_KEYS.allowedUdpPorts, config.allowedUdpPorts],
    [SETTING_KEYS.defaultTargetMethod, config.defaultTargetMethod],
    [SETTING_KEYS.reservedSubdomains, config.reservedSubdomains],
    [SETTING_KEYS.extraDomains, JSON.stringify(config.extraDomains || [])],
    [SETTING_KEYS.sites, JSON.stringify(config.sites || [])]
  ];

  for (const [key, value] of entries) {
    await run(
      `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`,
      [key, value]
    );
  }
  return config;
}

function publicConfig(config) {
  return {
    enabled: !!config.enabled,
    apiUrl: config.apiUrl,
    apiKey: config.apiKey ? '***hidden***' : '',
    apiKeyConfigured: !!config.apiKey,
    orgId: config.orgId,
    siteId: config.siteId,
    domainId: config.domainId,
    baseDomain: config.baseDomain,
    httpEnabled: !!config.httpEnabled,
    tcpEnabled: !!config.tcpEnabled,
    udpEnabled: !!config.udpEnabled,
    allowedHttpPorts: config.allowedHttpPorts,
    allowedTcpPorts: config.allowedTcpPorts,
    allowedUdpPorts: config.allowedUdpPorts,
    defaultTargetMethod: config.defaultTargetMethod,
    reservedSubdomains: config.reservedSubdomains,
    extraDomains: normalizeExtraDomains(config.extraDomains),
    sites: normalizeSites(config.sites),
    clusterConfigured: !!config.clusterConfigured,
    clusterId: config.clusterId || null
  };
}

function createClient(config) {
  validateConfig(config, { requireSelection: false });
  return axios.create({
    baseURL: config.apiUrl,
    timeout: 20000,
    maxRedirects: 5,
    httpAgent: new http.Agent({ keepAlive: true, family: 4 }),
    httpsAgent: new https.Agent({ keepAlive: true, family: 4 }),
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    }
  });
}

function pangolinError(err, fallback = 'Pangolin request failed') {
  const responseData = err?.response?.data;
  const responseMessage = typeof responseData === 'string'
    ? responseData.trim().slice(0, 500)
    : responseData?.message || responseData?.error?.message || responseData?.error;
  const status = err?.response?.status;
  const code = err?.code;
  let message = responseMessage || err?.message || fallback;

  if (!status && code === 'ENOTFOUND') message = 'Pangolin API hostname could not be resolved';
  if (!status && code === 'ECONNREFUSED') message = 'Pangolin API refused the connection';
  if (!status && ['ETIMEDOUT', 'ECONNABORTED'].includes(code)) message = 'Pangolin API connection timed out';
  if (!status && ['SELF_SIGNED_CERT_IN_CHAIN', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE'].includes(code)) {
    message = 'Pangolin API TLS certificate could not be verified';
  }

  const details = [status ? `HTTP ${status}` : '', code || ''].filter(Boolean).join(', ');
  return new AppError(details ? `${message} (${details})` : message, HTTP_STATUS.BAD_GATEWAY);
}

// A target without health check, used when Pangolin rejects the probe settings.
const NO_HEALTH_CHECK = { hcEnabled: false };

function isHealthCheckRejection(err) {
  return /\b400\b|\b422\b|hc[A-Z]|health/i.test(String(err?.message || ''));
}

async function putTarget(config, resourceId, body) {
  try { return await request(config, 'put', `/resource/${resourceId}/target`, body); }
  catch (err) {
    if (!body.hcEnabled || !isHealthCheckRejection(err)) throw err;
    return request(config, 'put', `/resource/${resourceId}/target`, { ...stripHealthCheck(body), ...NO_HEALTH_CHECK });
  }
}

async function postTarget(config, targetId, body) {
  try { return await request(config, 'post', `/target/${targetId}`, body); }
  catch (err) {
    if (!body.hcEnabled || !isHealthCheckRejection(err)) throw err;
    return request(config, 'post', `/target/${targetId}`, { ...stripHealthCheck(body), ...NO_HEALTH_CHECK });
  }
}

function stripHealthCheck(body) {
  return Object.fromEntries(Object.entries(body).filter(([key]) => !key.startsWith('hc')));
}

async function request(config, method, url, data) {
  try {
    const response = await createClient(config).request({ method, url, data });
    if (response.data?.success === false || response.data?.error === true) {
      throw new Error(response.data?.message || 'Pangolin returned an error');
    }
    return response.data?.data ?? response.data;
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw pangolinError(err);
  }
}

/* 1.4.164: Pangolin resources whose targets point to given IPs, including ones created directly in
   Pangolin. Resources and targets of an organisation are cached for 60 s per config. */
const targetCache = new Map();
async function pangolinResourcesWithTargets(config, { fresh = false } = {}) {
  const key = `${config.apiUrl}|${config.orgId}`;
  const hit = targetCache.get(key);
  if (!fresh && hit && Date.now() - hit.at < 60000) return hit.list;
  // 1.4.165: Pangolin rejects limit/offset here. The list uses page/pageSize (like sites);
  // older versions take no paging parameters at all.
  const base = `/org/${encodeURIComponent(config.orgId)}/resources`;
  const resources = [];
  let paged = true;
  for (let page = 1; page <= 20; page += 1) {
    let payload;
    try {
      payload = await request(config, 'get', paged ? `${base}?pageSize=200&page=${page}` : base);
    } catch (err) {
      if (paged && page === 1 && /\b400\b|validation|unrecognized/i.test(String(err.message || ''))) { paged = false; page = 0; continue; }
      throw err;
    }
    const items = extractCollection(payload, ['resources']);
    resources.push(...items);
    if (!paged || items.length < 200) break;
  }
  const list = [];
  const queue = [...resources];
  const worker = async () => {
    while (queue.length) {
      const item = queue.shift();
      const id = Number(item?.resourceId ?? item?.id);
      if (!id) continue;
      let targets = Array.isArray(item.targets) ? item.targets : null;
      if (!targets) {
        try { targets = extractCollection(await request(config, 'get', `/resource/${id}/targets`), ['targets']); }
        catch (_) { targets = []; }
      }
      list.push({ resource: item, id, targets });
    }
  };
  await Promise.all(Array.from({ length: Math.min(5, queue.length || 1) }, worker));
  targetCache.set(key, { at: Date.now(), list });
  return list;
}

function describePangolinResource(config, entry, target) {
  const item = entry.resource || {};
  const http = item.http === true || item.mode === 'http' || (!item.protocol && !item.proxyPort) || String(item.protocol || '').toLowerCase() === 'http';
  const protocol = http ? 'http' : (String(item.protocol || item.mode || 'tcp').toLowerCase() === 'udp' ? 'udp' : 'tcp');
  const fullDomain = String(item.fullDomain || (item.subdomain && item.baseDomain ? `${item.subdomain}.${item.baseDomain}` : '') || '').toLowerCase();
  const domains = listDomains(config);
  // 1.4.170: an endpoint can sit directly on the domain (no subdomain), e.g. https://tisinti.blog;
  // the longest matching domain wins, otherwise Pangolin's own subdomain field decides.
  const domain = domains
    .filter((d) => fullDomain === d.name || fullDomain.endsWith(`.${d.name}`))
    .sort((a, b) => b.name.length - a.name.length)[0] || null;
  const pangolinSub = item.subdomain === null || item.subdomain === undefined ? null : String(item.subdomain).toLowerCase();
  const subdomain = !http ? '' : domain
    ? (fullDomain === domain.name ? '' : fullDomain.slice(0, -(domain.name.length + 1)))
    : (pangolinSub || '');
  const baseName = domain?.name || (http ? (pangolinSub ? fullDomain.slice(pangolinSub.length + 1) : (String(item.baseDomain || '').toLowerCase() || fullDomain)) : '');
  const publicPort = http ? 443 : Number(item.proxyPort || 0) || null;
  const publicUrl = http
    ? (fullDomain ? `https://${fullDomain}` : '')
    : `${protocol}://${config.baseDomain || 'pangolin'}${publicPort ? `:${publicPort}` : ''}`;
  return {
    pangolinResourceId: entry.id,
    pangolinTargetId: Number(target?.targetId ?? target?.id) || null,
    name: String(item.name || ''),
    protocol,
    subdomain,
    domainId: String(item.domainId || domain?.id || ''),
    baseDomain: http ? baseName : '',
    publicPort,
    targetPort: Number(target?.port) || null,
    targetMethod: http ? String(target?.method || '').toLowerCase() : '',
    publicUrl,
    enabled: item.enabled !== false && target?.enabled !== false
  };
}

async function findPublicationsForIps(config, ips, options = {}) {
  const wanted = new Set((ips || []).map((ip) => String(ip || '').split('/')[0].trim()).filter(Boolean));
  if (!wanted.size || !config.enabled) return [];
  const list = await pangolinResourcesWithTargets(config, options);
  // 1.4.166: the same IP at another location is another machine, so only targets on this
  // cluster's sites count. One Pangolin resource with targets on several sites = one entry.
  const sites = configuredSites(config);
  const siteIds = new Set(sites.map((item) => String(item.id)));
  const siteName = (id) => sites.find((item) => String(item.id) === String(id))?.name || `Site ${id}`;
  const found = [];
  for (const entry of list) {
    const matches = entry.targets.filter((t) => wanted.has(String(t?.ip || '').trim()) && (!siteIds.size || t?.siteId === undefined || t?.siteId === null || siteIds.has(String(t.siteId))));
    if (!matches.length) continue;
    const item = describePangolinResource(config, entry, matches[0]);
    item.sites = [...new Set(matches.map((t) => (t?.siteId !== undefined && t?.siteId !== null ? siteName(t.siteId) : '')).filter(Boolean))];
    found.push(item);
  }
  return found;
}

/** 1.4.172: raw (TCP/UDP) public ports already taken in Pangolin, as "tcp:20022". */
async function pangolinUsedRawPorts(config) {
  const list = await pangolinResourcesWithTargets(config, { fresh: true });
  const used = new Set();
  for (const entry of list) {
    const item = entry.resource || {};
    const port = Number(item.proxyPort || 0);
    if (!port) continue;
    const protocol = String(item.protocol || item.mode || 'tcp').toLowerCase() === 'udp' ? 'udp' : 'tcp';
    used.add(`${protocol}:${port}`);
  }
  return used;
}

/**
 * 1.4.181: the current state in Pangolin of endpoints managed by the portal, so changes made
 * directly in Pangolin show up here. Returns Map(pangolinResourceId -> state | { gone: true }).
 * Only says "gone" when the full resource list was read.
 */
async function pangolinStateForPublications(config, publications = [], { fresh = false } = {}) {
  const states = new Map();
  if (!config.enabled || !publications.length) return states;
  const list = await pangolinResourcesWithTargets(config, { fresh });
  // an empty list is more likely a read/permission problem than "everything deleted"
  if (!list.length) return states;
  const byId = new Map(list.map((entry) => [Number(entry.id), entry]));
  for (const publication of publications) {
    const id = Number(publication.pangolin_resource_id);
    if (!id) continue;
    const entry = byId.get(id);
    if (!entry) { states.set(id, { gone: true }); continue; }
    const targets = Array.isArray(entry.targets) ? entry.targets : [];
    const target = targets.find((t) => Number(t?.targetId ?? t?.id) === Number(publication.pangolin_target_id)) || targets[0] || null;
    const described = describePangolinResource(config, entry, target);
    const hc = target && (target.hcEnabled !== undefined || target.hc_enabled !== undefined)
      ? !(target.hcEnabled === false || target.hcEnabled === 0 || target.hc_enabled === false || target.hc_enabled === 0)
      : null;
    states.set(id, { ...described, healthCheck: hc, targetFound: !!target });
  }
  return states;
}

function forgetPangolinTargets(config) { targetCache.delete(`${config.apiUrl}|${config.orgId}`); }

async function discoverPangolin(rawInput = {}) {
  const input = await withCopiedKey(rawInput);
  const clusterId = Number(input.clusterId || 0) || null;
  const stored = await getPangolinConfig(clusterId);
  const config = mergeInputWithStored(input, stored);
  validateConfig(config, { requireSelection: false });
  const [organization, domainsPayload, sitesPayload] = await Promise.all([
    request(config, 'get', `/org/${encodeURIComponent(config.orgId)}`),
    request(config, 'get', `/org/${encodeURIComponent(config.orgId)}/domains?limit=1000&offset=0`),
    request(config, 'get', `/org/${encodeURIComponent(config.orgId)}/sites?pageSize=100&page=1`)
  ]);
  const domains = extractCollection(domainsPayload, ['domains', 'orgDomains']).map((domain) => ({
    id: String(domain.domainId ?? domain.id ?? domain.niceId ?? ''),
    name: domain.baseDomain || domain.domain || domain.name || domain.fullDomain || ''
  })).filter((item) => item.id && item.name);
  const sites = extractCollection(sitesPayload, ['sites']).map((site) => ({
    id: String(site.siteId ?? site.id ?? ''),
    name: site.name || site.niceId || `Site ${site.siteId ?? site.id}`,
    type: site.type || ''
  })).filter((item) => item.id);
  return { organization, domains, sites };
}

async function testPangolinConnection(rawInput = {}) {
  const input = await withCopiedKey(rawInput);
  const clusterId = Number(input.clusterId || 0) || null;
  const stored = await getPangolinConfig(clusterId);
  const config = mergeInputWithStored(input, stored);
  validateConfig(config);

  // Test an authenticated endpoint that is also used by discovery and publishing.
  // Some Pangolin Integration API deployments intentionally do not expose a usable API-root response.
  await request(config, 'get', `/org/${encodeURIComponent(config.orgId)}`);

  return {
    success: true,
    message: 'Pangolin connection successful',
    apiUrl: config.apiUrl
  };
}

function assertPublishingEnabled(config, protocol, targetPort, publicPort = targetPort) {
  if (!Number.isInteger(Number(targetPort)) || Number(targetPort) < 1 || Number(targetPort) > 65535) {
    throw new AppError('Target port must be between 1 and 65535', HTTP_STATUS.BAD_REQUEST);
  }
  if (protocol === 'tcp' || protocol === 'udp') assertRawPort(publicPort, protocol);
  if (!config.enabled) throw new AppError('Public publishing is not configured', HTTP_STATUS.SERVICE_UNAVAILABLE);
  const enabledKey = `${protocol}Enabled`;
  if (!config[enabledKey]) throw new AppError(`${protocol.toUpperCase()} publishing is disabled`, HTTP_STATUS.FORBIDDEN);
  const policy = protocol === 'http' ? config.allowedHttpPorts : protocol === 'tcp' ? config.allowedTcpPorts : config.allowedUdpPorts;
  const policyPort = protocol === 'http' ? targetPort : publicPort;
  if (!isPortAllowed(policyPort, policy)) {
    const label = protocol === 'http' ? 'Port' : 'Public port';
    throw new AppError(`${label} ${policyPort} is outside the allowed ${protocol.toUpperCase()} port ranges`, HTTP_STATUS.FORBIDDEN);
  }
}

function reservedSubdomainSet(config) {
  return new Set(String(config.reservedSubdomains || '').split(/[\s,;]+/).map((item) => item.trim().toLowerCase()).filter(Boolean));
}

function targetHealthCheck(protocol, input, targetMethod = '') {
  // 1.4.61: health check switched off for this publication (e.g. Nextcloud
  // AIO, whose port only answers after the setup).
  if (input.healthCheck === false) return { hcEnabled: false };
  const targetPort = Number(input.targetPort);
  const common = {
    hcEnabled: true,
    hcHostname: input.ip,
    hcPort: targetPort,
    hcInterval: 30,
    hcUnhealthyInterval: 30,
    hcTimeout: 5,
    hcHealthyThreshold: 1,
    hcUnhealthyThreshold: 1
  };

  // 1.3.150: websites are checked with a TCP probe. An HTTP probe on "/" with
  // redirects followed broke every app whose start page redirects to its own
  // public URL (BookStack, Nextcloud, …): the probe went through Pangolin to a
  // target that was not healthy yet → "no available server" forever. Newt
  // only accepts 2xx, so login pages (401) and redirects (302) also failed.
  if (protocol === 'tcp' || protocol === 'http') {
    return {
      ...common,
      hcMode: 'tcp',
      hcPath: null,
      hcScheme: null,
      hcMethod: null,
      hcStatus: null,
      hcHeaders: [],
      hcFollowRedirects: null,
      hcTlsServerName: null
    };
  }

  // Pangolin exposes HTTP/TCP target health checks. A TCP probe is not a
  // meaningful check for an arbitrary UDP-only service, so UDP stays unchecked.
  return { hcEnabled: false };
}

async function createPublication(config, input) {
  validateConfig(config);
  const protocol = ['http', 'tcp', 'udp'].includes(input.protocol) ? input.protocol : 'http';
  const targetPort = Number(input.targetPort);
  const publicPort = Number(input.publicPort || targetPort);
  assertPublishingEnabled(config, protocol, targetPort, publicPort);

  const subdomain = normalizeSubdomain(input.subdomain);
  if (reservedSubdomainSet(config).has(subdomain)) {
    throw new AppError('This subdomain is reserved by the administrator', HTTP_STATUS.CONFLICT);
  }
  const domain = input.domain || { id: config.domainId, name: config.baseDomain };

  const resourceBody = protocol === 'http'
    ? {
        name: String(input.name || subdomain).slice(0, 255),
        subdomain,
        domainId: domain.id,
        mode: 'http',
        stickySession: false
      }
    : {
        name: String(input.name || `${protocol}-${publicPort}`).slice(0, 255),
        mode: protocol,
        proxyPort: publicPort
      };

  const pangolinResource = await request(config, 'put', `/org/${encodeURIComponent(config.orgId)}/resource`, resourceBody);
  const resourceId = Number(pangolinResource?.resourceId ?? pangolinResource?.id);
  if (!resourceId) throw new AppError('Pangolin did not return a resource ID', HTTP_STATUS.BAD_GATEWAY);

  try {
    if (protocol === 'http') {
      await request(config, 'post', `/resource/${resourceId}`, { sso: false });
    }

    const targetBody = {
      siteId: Number(config.siteId),
      ip: input.ip,
      mode: protocol,
      port: targetPort,
      enabled: true
    };
    if (protocol === 'http') targetBody.method = ['http', 'https', 'h2c'].includes(input.targetMethod) ? input.targetMethod : config.defaultTargetMethod;
    Object.assign(targetBody, targetHealthCheck(protocol, input, targetBody.method || ''));
    const siteIds = selfServiceSiteIds(config);
    const pangolinTarget = await putTarget(config, resourceId, { ...targetBody, siteId: siteIds[0] || Number(config.siteId) });
    const targetId = Number(pangolinTarget?.targetId ?? pangolinTarget?.id);
    if (!targetId) throw new Error('Pangolin did not return a target ID');
    // 1.4.166: the same target on every further self-service site
    for (const siteId of siteIds.slice(1)) await putTarget(config, resourceId, { ...targetBody, siteId });

    return {
      pangolinResourceId: resourceId,
      pangolinTargetId: targetId,
      protocol,
      subdomain,
      publicPort: protocol === 'http' ? 443 : publicPort,
      targetPort,
      targetMethod: protocol === 'http' ? targetBody.method : '',
      domainId: String(domain.id || ''),
      baseDomain: domain.name,
      publicUrl: protocol === 'http'
        ? `https://${subdomain}.${domain.name}`
        : `${protocol}://${subdomain}.${domain.name}:${publicPort}`
    };
  } catch (err) {
    await request(config, 'delete', `/resource/${resourceId}`).catch(() => {});
    if (err instanceof AppError) throw err;
    throw pangolinError(err, 'Pangolin target creation failed');
  }
}

async function updatePublication(config, publication, input) {
  validateConfig(config);
  const protocol = publication.protocol;
  const targetPort = Number(input.targetPort);
  const publicPort = Number(input.publicPort || publication.public_port || targetPort);
  assertPublishingEnabled(config, protocol, targetPort, publicPort);
  const domain = input.domain || { id: publication.domain_id || config.domainId, name: publication.base_domain || config.baseDomain };
  // 1.4.170: no hostname only for an endpoint that already sits directly on this same domain
  const apexKept = protocol === 'http' && !publication.subdomain && (!publication.domain_id || String(domain.id) === String(publication.domain_id));
  const subdomain = normalizeSubdomain(input.subdomain, { allowEmpty: apexKept });
  if (subdomain && reservedSubdomainSet(config).has(subdomain) && subdomain !== publication.subdomain) {
    throw new AppError('This subdomain is reserved by the administrator', HTTP_STATUS.CONFLICT);
  }

  if (protocol === 'http') {
    await request(config, 'post', `/resource/${publication.pangolin_resource_id}`, {
      name: String(input.name || subdomain || domain.name).slice(0, 255),
      subdomain: subdomain || null,
      domainId: domain.id,
      ssl: true,
      enabled: true,
      sso: false
    });
  } else {
    await request(config, 'post', `/resource/${publication.pangolin_resource_id}`, {
      name: String(input.name || `${protocol}-${publicPort}`).slice(0, 255),
      proxyPort: publicPort,
      enabled: true
    });
  }

  const targetBody = {
    siteId: Number(config.siteId),
    ip: input.ip,
    mode: protocol,
    port: targetPort,
    enabled: true
  };
  if (protocol === 'http') targetBody.method = ['http', 'https', 'h2c'].includes(input.targetMethod) ? input.targetMethod : config.defaultTargetMethod;
  Object.assign(targetBody, targetHealthCheck(protocol, input, targetBody.method || ''));
  // 1.4.166: update every target of the resource (each keeps its site) and add the
  // self-service sites that have no target yet. Fallback: only the stored target.
  let targets = null;
  try { targets = await resourceTargets(config, publication.pangolin_resource_id); } catch (_) { targets = null; }
  if (targets && targets.length) {
    const known = configuredSites(config).map((item) => Number(item.id));
    const ownIp = String(input.previousIp || '').trim();
    for (const target of targets) {
      const tid = Number(target?.targetId ?? target?.id);
      const siteId = Number(target?.siteId || config.siteId);
      // only targets on this cluster's sites (or pointing to this machine) belong to the endpoint
      if (!tid || (known.length && !known.includes(siteId) && String(target?.ip || '') !== ownIp && tid !== Number(publication.pangolin_target_id))) continue;
      await postTarget(config, tid, { ...targetBody, siteId });
    }
    const present = new Set(targets.map((target) => Number(target?.siteId)));
    for (const siteId of selfServiceSiteIds(config)) if (!present.has(siteId)) await putTarget(config, publication.pangolin_resource_id, { ...targetBody, siteId });
  } else {
    await postTarget(config, publication.pangolin_target_id, targetBody);
  }

  return {
    pangolinResourceId: Number(publication.pangolin_resource_id),
    pangolinTargetId: Number(publication.pangolin_target_id),
    protocol,
    subdomain,
    publicPort: protocol === 'http' ? 443 : publicPort,
    targetPort,
    targetMethod: protocol === 'http' ? targetBody.method : '',
    domainId: String(domain.id || ''),
    baseDomain: domain.name,
    publicUrl: protocol === 'http'
      ? `https://${subdomain ? `${subdomain}.` : ''}${domain.name}`
      : `${protocol}://${subdomain}.${domain.name}:${publicPort}`
  };
}

async function updatePublicationTargetIp(config, publication, ip) {
  validateConfig(config);
  const protocol = ['http', 'tcp', 'udp'].includes(String(publication?.protocol || ''))
    ? String(publication.protocol)
    : 'http';
  const targetPort = Number(publication?.target_port);
  if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
    throw new AppError('Stored Pangolin target port is invalid', HTTP_STATUS.BAD_REQUEST);
  }
  if (!publication?.pangolin_target_id) {
    throw new AppError('Stored Pangolin target ID is missing', HTTP_STATUS.BAD_REQUEST);
  }

  const targetMethod = protocol === 'http'
    ? (['http', 'https', 'h2c'].includes(String(publication?.target_method || '').toLowerCase())
      ? String(publication.target_method).toLowerCase()
      : config.defaultTargetMethod)
    : '';

  const targetBody = {
    siteId: Number(config.siteId),
    ip: String(ip || '').trim(),
    mode: protocol,
    port: targetPort,
    enabled: true
  };
  if (protocol === 'http') targetBody.method = targetMethod;
  Object.assign(targetBody, targetHealthCheck(protocol, { ip: targetBody.ip, targetPort, healthCheck: Number(publication.hc_off || 0) !== 1 }, targetMethod));

  // 1.4.166: every target of the endpoint gets the new IP (each on its own site)
  let targets = null;
  try { targets = await resourceTargets(config, publication.pangolin_resource_id); } catch (_) { targets = null; }
  const own = (targets || []).filter((target) => Number(target?.targetId ?? target?.id));
  if (own.length > 1) {
    const known = configuredSites(config).map((item) => Number(item.id));
    for (const target of own) {
      const siteId = Number(target?.siteId || config.siteId);
      if (known.length && !known.includes(siteId)) continue;
      await postTarget(config, Number(target.targetId ?? target.id), { ...targetBody, siteId });
    }
  } else {
    await postTarget(config, publication.pangolin_target_id, { ...targetBody, siteId: Number(own[0]?.siteId || config.siteId) });
  }
  return {
    pangolinTargetId: Number(publication.pangolin_target_id),
    protocol,
    targetPort,
    ip: targetBody.ip
  };
}

function getTarget(config, targetId) {
  return request(config, 'get', `/target/${targetId}`);
}

// 1.4.49: switch only the health check of an existing target on or off and
// keep everything else as Pangolin has it (used while a machine is stopped).
async function setTargetHealthCheck(config, publication, enabled) {
  const target = await request(config, 'get', `/target/${publication.pangolin_target_id}`);
  const protocol = ['http', 'tcp', 'udp'].includes(String(publication.protocol)) ? String(publication.protocol) : 'http';
  const ip = String(target?.ip || '').trim();
  const port = Number(target?.port || publication.target_port);
  if (!ip || !port) throw new Error('Pangolin target has no IP or port');
  const body = {
    siteId: Number(target?.siteId || config.siteId),
    ip,
    mode: protocol,
    port,
    enabled: target?.enabled !== false
  };
  if (protocol === 'http') body.method = target?.method || publication.target_method || config.defaultTargetMethod;
  Object.assign(body, enabled && Number(publication.hc_off || 0) !== 1 ? targetHealthCheck(protocol, { ip, targetPort: port }) : { hcEnabled: false });
  await postTarget(config, publication.pangolin_target_id, body);
}

async function deletePublication(config, publication) {
  if (!publication) return;
  if (publication.pangolin_target_id) {
    await request(config, 'delete', `/target/${publication.pangolin_target_id}`).catch((err) => {
      if (!/404/.test(err.message)) throw err;
    });
  }
  if (publication.pangolin_resource_id) {
    await request(config, 'delete', `/resource/${publication.pangolin_resource_id}`).catch((err) => {
      if (!/404/.test(err.message)) throw err;
    });
  }
}

// 1.3.150: switch the health checks of existing website targets from the old
// HTTP probe (which could lock itself out, see targetHealthCheck) to TCP.
async function repairHttpHealthChecks() {
  const { all } = require('../config/database');
  const rows = await all(`SELECT rp.id, rp.pangolin_target_id, rp.target_port, rp.target_method, r.cluster_id
    FROM resource_publications rp JOIN resources r ON r.id = rp.resource_id
    WHERE rp.protocol = 'http' AND rp.pangolin_target_id IS NOT NULL`);
  const summary = { total: rows.length, repaired: 0, failed: [] };
  for (const row of rows) {
    try {
      const config = await getPangolinConfig(row.cluster_id);
      if (!config.enabled) { summary.repaired += 1; continue; }
      const target = await request(config, 'get', `/target/${row.pangolin_target_id}`);
      const ip = String(target?.ip || '').trim();
      if (!ip) throw new Error('target has no IP');
      const port = Number(target?.port || row.target_port);
      const body = {
        siteId: Number(target?.siteId || config.siteId),
        ip,
        mode: 'http',
        port,
        enabled: target?.enabled !== false,
        method: target?.method || row.target_method || config.defaultTargetMethod,
        ...targetHealthCheck('http', { ip, targetPort: port })
      };
      await postTarget(config, row.pangolin_target_id, body);
      summary.repaired += 1;
    } catch (error) {
      if (/404/.test(String(error.message))) { summary.repaired += 1; continue; }
      summary.failed.push({ id: row.id, message: String(error.message || error).slice(0, 200) });
    }
  }
  return summary;
}

function scheduleHealthCheckRepair(delayMs = 60000) {
  const { get, run } = require('../config/database');
  const key = 'pangolin_hc_repair_1_3_150';
  const timer = setTimeout(async () => {
    try {
      if (await get('SELECT value FROM settings WHERE key = ?', [key])) return;
      const summary = await repairHttpHealthChecks();
      console.log(`✓ Pangolin health checks switched to TCP for ${summary.repaired}/${summary.total} website targets`);
      summary.failed.forEach((item) => console.warn(`  ! publication ${item.id}: ${item.message}`));
      if (!summary.failed.length) await run(`INSERT INTO settings (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`, [key, JSON.stringify({ at: new Date().toISOString(), ...summary })]);
    } catch (error) {
      console.warn('Pangolin health check repair failed:', error.message);
    }
  }, delayMs);
  timer.unref?.();
}

module.exports = {
  getTarget,
  setTargetHealthCheck,
  repairHttpHealthChecks,
  scheduleHealthCheckRepair,
  DEFAULTS,
  SETTING_KEYS,
  RAW_PORT_MIN,
  RAW_PORT_MAX,
  RAW_PORT_POLICY,
  getPangolinConfig,
  savePangolinConfig,
  publicConfig,
  mergeInputWithStored,
  validateConfig,
  testPangolinConnection,
  discoverPangolin,
  normalizePortPolicy,
  parsePortPolicy,
  isPortAllowed,
  validateRawPortPolicy,
  assertRawPort,
  normalizeSubdomain,
  normalizeExtraDomains,
  listDomains,
  domainsForUser,
  resolveDomain,
  findPublicationsForIps,
  normalizeSites,
  configuredSites,
  forgetPangolinTargets,
  pangolinUsedRawPorts,
  pangolinStateForPublications,
  createPublication,
  updatePublication,
  updatePublicationTargetIp,
  deletePublication
};
