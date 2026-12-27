// 1.5.158: the "Dashboard" as a start page in the style of a homelab homepage (/board, menu item "Home").
// The administrator arranges groups of apps and links once. Who sees what:
//   me      "Only for me": one page for the owner.
//   person  "Share with friends", per person: one arrangement, everybody only sees their own apps in it.
//   general "Share with friends", general: one page, the same for everybody who is signed in.
// Every layout is stored on its own, so switching the mode never shows an app nobody put there.
// The public link (/board/<key>) only shows apps that are marked for it, technical values only when switched on.
// HOME_BOARD=0 brings back the grid dashboard from before 1.5.158 (its settings stay stored).
const { get, run, all } = require('../config/database');
const { decrypt } = require('./cryptoService');
const proxmox = require('./proxmoxService');
const { getPortalMode } = require('./portalModeService');
const resourceAddresses = require('./resourceAddressService');

const SETTING_KEY = 'home_board_v1';
const OLD_SETTING_KEY = 'cluster_health_display_v1';
const LAYOUTS = ['me', 'person', 'general'];
const ACCESS = ['me', 'shared', 'all'];
const VALUES = ['none', 'load', 'full'];
const BLOCKS = ['greeting', 'clock', 'usage', 'search', 'nodes', 'links'];
const LINKS_GROUP = 'links';
const SERVERS_GROUP = 'servers';
const MAX_GROUPS = 24;
const MAX_ITEMS = 400;
const LIVE_MS = 8000;
const BACKUP_MS = 5 * 60000;

const enabled = () => String(process.env.HOME_BOARD ?? '1').trim() !== '0';
const text = (value, max) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);

// typed without a scheme: devices in the local network (router, NAS) mostly answer on http only
const LOCAL_HOST = /^(?:10\.|127\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|[^./:?#]+(?:[:/?#]|$)|[^/:?#]+\.(?:local|lan|home|internal|fritz\.box)(?:[:/?#]|$))/i;

function httpUrl(value) {
  const raw = String(value || '').trim().slice(0, 500);
  if (!raw || /[\u0000-\u001f\u007f\s]/.test(raw)) return '';
  const candidate = /^https?:\/\//i.test(raw) ? raw : (/^[a-z][a-z0-9+.-]*:(?!\d{1,5}(?:[/?#]|$))/i.test(raw) ? '' : `${LOCAL_HOST.test(raw) ? 'http' : 'https'}://${raw}`);
  try {
    const parsed = new URL(candidate);
    return ['http:', 'https:'].includes(parsed.protocol) && parsed.hostname && !parsed.username && !parsed.password ? candidate : '';
  } catch (_) { return ''; }
}

const shareToken = (value) => (/^[A-Za-z0-9_-]{24,64}$/.test(String(value || '')) ? String(value) : '');
const newShareToken = () => require('crypto').randomBytes(24).toString('base64url');

function normalizeGroup(input) {
  const id = String(input?.id || '');
  if (!/^[a-zA-Z0-9:_-]{1,80}$/.test(id)) return null;
  // category: name of an automatic group, shown in the reader's language until the administrator renames it
  return { id, name: text(input.name, 40), category: text(input.category, 40) };
}

function normalizeItem(input, groupIds) {
  const kind = input?.kind === 'link' ? 'link' : 'app';
  const group = groupIds.has(input?.group) ? input.group : null; // null: not on the page
  const base = {
    kind,
    group,
    name: text(input?.name, 60),
    description: input?.description === null || input?.description === undefined ? null : text(input.description, 120),
    url: httpUrl(input?.url),
    access: ACCESS.includes(input?.access) ? input.access : 'shared',
    public: input?.public === true
  };
  if (kind === 'link') {
    if (!/^l[a-zA-Z0-9_-]{4,40}$/.test(String(input?.id || '')) || !base.name || !base.url || !group) return null;
    return { id: String(input.id), ...base, values: 'none' };
  }
  const resourceId = Number(input?.resourceId);
  if (!Number.isInteger(resourceId) || resourceId < 1) return null;
  return { id: `r${resourceId}`, resourceId, ...base, values: VALUES.includes(input?.values) ? input.values : 'full' };
}

function normalizeLayout(input) {
  if (!input || typeof input !== 'object') return null;
  const seen = new Set();
  const once = (entry) => { if (!entry || seen.has(entry.id)) return false; seen.add(entry.id); return true; };
  const groups = (Array.isArray(input.groups) ? input.groups : []).map(normalizeGroup).filter(once).slice(0, MAX_GROUPS);
  const ids = new Set(groups.map((group) => group.id));
  seen.clear();
  const items = (Array.isArray(input.items) ? input.items : []).slice(0, MAX_ITEMS).map((item) => normalizeItem(item, ids)).filter(once);
  const blocks = {};
  BLOCKS.forEach((key) => { blocks[key] = input.blocks?.[key] !== false; });
  return { groups, items, blocks, autoAdd: input.autoAdd === true };
}

function normalizeConfig(input = {}) {
  const layouts = {};
  LAYOUTS.forEach((key) => { layouts[key] = normalizeLayout(input.layouts?.[key]); });
  return {
    shareMode: input.shareMode === 'general' ? 'general' : 'person',
    public: input.public === true,
    publicValues: input.publicValues === true,
    shareToken: shareToken(input.shareToken),
    layouts
  };
}

async function readConfig() {
  const row = await get('SELECT value FROM settings WHERE key = ?', [SETTING_KEY]);
  if (row?.value) {
    try { return normalizeConfig(JSON.parse(row.value)); } catch (_) { /* unreadable: start again below */ }
  }
  // First start: a link that was shared before keeps working. It shows nothing until an app is marked for it.
  const old = await get('SELECT value FROM settings WHERE key = ?', [OLD_SETTING_KEY]).catch(() => null);
  let before = {};
  try { before = JSON.parse(old?.value || '{}') || {}; } catch (_) { before = {}; }
  return normalizeConfig({ public: before.public === true && before.enabled !== false, shareToken: before.shareToken });
}

async function writeConfig(config) {
  await run(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`, [SETTING_KEY, JSON.stringify(config)]);
  return config;
}

async function layoutKey(config) {
  return (await getPortalMode()) === 'personal' ? 'me' : config.shareMode;
}

// ---------- what can stand on the page: servers and apps of the portal with address, app and access ----------
const plain = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');

async function catalog() {
  const rows = await all(`
    SELECT r.id, r.name, r.container_id, r.cluster_id, r.user_id, r.group_id, r.web_url, r.public_url, r.manual_public_url,
      u.role AS owner_role, pm.id AS provisioned_id, pc.name AS cluster_name,
      asd.id AS deployment_id, asd.app_name, asd.app_id, a.category, a.summary_en, a.summary_de,
      CASE WHEN a.icon IS NOT NULL THEN COALESCE(CAST(strftime('%s', a.updated_at) AS INTEGER), 1) ELSE 0 END AS logo_version
    FROM resources r
    JOIN proxmox_clusters pc ON pc.id = r.cluster_id
    LEFT JOIN users u ON u.id = r.user_id
    LEFT JOIN provisioned_machines pm ON pm.cluster_id = r.cluster_id AND CAST(pm.vmid AS TEXT) = CAST(r.container_id AS TEXT)
    LEFT JOIN app_store_deployments asd ON asd.id = (SELECT MAX(id) FROM app_store_deployments WHERE resource_id = r.id)
    LEFT JOIN app_store_apps a ON a.id = asd.app_id
    WHERE r.stale_vmid_at IS NULL
    GROUP BY r.id
    ORDER BY r.name COLLATE NOCASE`);
  const [publications, shares] = await Promise.all([
    all("SELECT id, resource_id, protocol, public_url, subdomain, status FROM resource_publications WHERE protocol = 'http' ORDER BY created_at, id"),
    all("SELECT s.resource_id, s.user_id FROM resource_shares s JOIN users u ON u.id = s.user_id AND u.role = 'user'")
  ]);
  const manual = await resourceAddresses.manualAddressesFor(rows.map((row) => row.id)).catch(() => ({}));
  const of = (list, id) => list.filter((entry) => Number(entry.resource_id) === Number(id));
  return rows.map((row) => {
    const { openUrl } = resourceAddresses.buildAddressList(
      of(publications, row.id).map((pub) => ({ id: pub.id, protocol: pub.protocol, publicUrl: pub.public_url || '', subdomain: pub.subdomain, status: pub.status })),
      manual[String(row.id)] || [], row.manual_public_url || ''
    );
    const users = new Set(of(shares, row.id).map((share) => Number(share.user_id)));
    if (row.user_id && row.owner_role === 'user') users.add(Number(row.user_id));
    let logo = '';
    if (row.app_id && Number(row.logo_version) > 0) logo = `/app-store/logos/app/${row.app_id}?v=${row.logo_version}`;
    else if (row.deployment_id) logo = `/app-store/logos/deployment/${row.deployment_id}`;
    return {
      resourceId: Number(row.id),
      // the host name of an app ("uptime-kuma") reads better as the name of the app ("Uptime Kuma")
      name: row.app_name && plain(row.app_name) === plain(row.name) ? row.app_name : (row.name || `Server ${row.container_id}`),
      app: row.app_name || '',
      category: row.app_name ? (row.category || '') : '',
      descriptionEn: row.summary_en || '',
      descriptionDe: row.summary_de || row.summary_en || '',
      url: httpUrl((row.provisioned_id ? '' : (row.public_url || row.web_url)) || openUrl),
      logo,
      cluster: row.cluster_name,
      clusterId: Number(row.cluster_id),
      vmid: String(row.container_id),
      ownedByUser: row.owner_role === 'user' || !!row.group_id,
      users: [...users],
      groupId: row.group_id ? Number(row.group_id) : null
    };
  });
}

// The categories of the App Store are free text, so automatic groups use the same few fixed groups as the store.
const APP_GROUPS = [
  ['productivity', 'Productivity', /productiv|produktiv|office|note|notiz|document|dokument|haushalt|household|financ|finanz|file|datei|cloud|storage|speicher|chat|communic|kommunik|collab|wiki|knowledge|wissen/],
  ['development', 'Development & AI', /develop|entwickl|code|git|\b(ai|ki)\b|artificial|automat|workflow|tool|werkzeug|util|devops/],
  ['media', 'Media & games', /media|medien|photo|foto|video|music|musik|game|spiel|entertain|stream/],
  ['operations', 'Operations & security', /monitor|uptime|analytic|statisti|infra|network|netzwerk|hosting|web|secur|sicher|password|passwort|backup|server|dns|proxy/]
];
function autoGroup(entry) {
  if (!entry.app) return { id: SERVERS_GROUP, name: '', category: 'Servers' };
  const hit = APP_GROUPS.find(([, , pattern]) => pattern.test(entry.category.toLowerCase()));
  return { id: hit ? hit[0] : 'more', name: '', category: hit ? hit[1] : 'More' };
}

/**
 * The stored layout plus everything it does not know yet. New apps (and servers with a web address) go to the
 * group of their category while "add new apps" is on, all others to "not on the page" (group null).
 */
function completeLayout(stored, entries, key) {
  const first = !stored;
  const layout = stored ? { ...stored, groups: [...stored.groups], items: [...stored.items] }
    : { groups: [], items: [], blocks: Object.fromEntries(BLOCKS.map((name) => [name, true])), autoAdd: key !== 'general' };
  const byId = new Map(entries.map((entry) => [entry.resourceId, entry]));
  layout.items = layout.items.filter((item) => item.kind === 'link' || byId.has(item.resourceId));
  const known = new Set(layout.items.map((item) => item.resourceId));
  entries.forEach((entry) => {
    if (known.has(entry.resourceId)) return;
    const wanted = !!(entry.app || entry.url);
    // the general page starts without the servers of friends: everybody would see them
    const add = wanted && (first ? !(key === 'general' && entry.ownedByUser) : layout.autoAdd);
    let group = null;
    // the groups are there from the start, also where the general page still waits for its apps
    if (add || (first && wanted)) {
      const target = autoGroup(entry);
      if (!layout.groups.some((item) => item.id === target.id)) {
        const at = layout.groups.findIndex((item) => item.id === LINKS_GROUP);
        if (at < 0) layout.groups.push(target); else layout.groups.splice(at, 0, target);
      }
      if (add) group = target.id;
    }
    layout.items.push({ id: `r${entry.resourceId}`, resourceId: entry.resourceId, kind: 'app', group, name: '', description: null, url: '', access: 'shared', public: false, values: 'full' });
  });
  if (!layout.groups.some((item) => item.id === LINKS_GROUP)) layout.groups.push({ id: LINKS_GROUP, name: '', category: 'Links' });
  return layout;
}

// ---------- live values, shared by all viewers and kept for a few seconds ----------
const live = new Map();
function cached(key, ms, load) {
  const entry = live.get(key) || {};
  if (entry.data !== undefined && entry.expires > Date.now()) return Promise.resolve(entry.data);
  if (!entry.pending) {
    entry.pending = load().then((data) => { live.set(key, { data, expires: Date.now() + ms }); return data; })
      .catch((error) => { live.set(key, { data: null, expires: Date.now() + ms }); console.warn('[home-board]', key, error.message); return null; });
    live.set(key, entry);
  }
  return entry.pending;
}
const within = (promise, ms) => Promise.race([promise, new Promise((resolve) => { setTimeout(() => resolve(null), ms).unref?.(); })]);

async function clusterRows() {
  return all('SELECT id, name, url, api_token FROM proxmox_clusters ORDER BY name COLLATE NOCASE');
}
const guestsOf = (cluster) => cached(`guests:${cluster.id}`, LIVE_MS, async () => {
  const list = await proxmox.getClusterResources(String(cluster.url || '').replace(/\/+$/, ''), decrypt(cluster.api_token));
  return new Map(list.map((guest) => [String(guest.vmid), guest]));
});
const statsOf = (cluster) => cached(`stats:${cluster.id}`, LIVE_MS, () => proxmox.getClusterDashboardStats(String(cluster.url || '').replace(/\/+$/, ''), decrypt(cluster.api_token)));
const missingBackupsOf = (cluster) => cached(`backups:${cluster.id}`, BACKUP_MS, async () => {
  const list = await require('./backupCenterService').withoutRecentBackup(cluster.id);
  return list ? new Set(list.map((guest) => String(guest.vmid))) : null;
});

const percent = (part, total) => (total > 0 ? Math.min(Math.max((part / total) * 100, 0), 100) : 0);

async function usageAndNodes(clusters, apps, want) {
  const result = { usage: null, nodes: [] };
  if (!want.usage && !want.nodes) return result;
  const stats = await Promise.all(clusters.map((cluster) => within(statsOf(cluster), 9000)));
  const nodes = stats.flatMap((item) => item?.nodes || []);
  if (want.nodes) {
    result.nodes = nodes.map((node) => ({ name: node.node, online: node.status === 'online', cpu: Math.round(Number(node.cpuPercent) || 0), memory: Math.round(Number(node.memPercent) || 0) }));
  }
  if (want.usage && nodes.length) {
    const online = nodes.filter((node) => node.status === 'online');
    const cores = online.reduce((sum, node) => sum + (Number(node.maxcpu) || 1), 0);
    const sum = (key) => stats.reduce((total, item) => total + Number(item?.totals?.[key] || 0), 0);
    result.usage = {
      cpu: cores ? Math.round(online.reduce((total, node) => total + (Number(node.cpuPercent) || 0) * (Number(node.maxcpu) || 1), 0) / cores) : 0,
      memory: Math.round(percent(sum('mem'), sum('maxmem'))),
      storage: Math.round(percent(sum('storageUsed'), sum('storageTotal'))),
      backups: null
    };
    if (process.env.BACKUP_CENTER !== '0' && apps.length) {
      const missing = new Map(await Promise.all(clusters.map(async (cluster) => [Number(cluster.id), await within(missingBackupsOf(cluster), 2500)])));
      const counted = apps.filter((app) => missing.get(app.clusterId));
      if (counted.length) result.usage.backups = { saved: counted.filter((app) => !missing.get(app.clusterId).has(app.vmid)).length, total: counted.length };
    }
  }
  return result;
}

/** May this viewer see the item? viewer: { role: 'admin' | 'user' | 'group' | 'guest', userId, groupIds } */
function visible(item, entry, viewer, key) {
  if (viewer.role === 'guest') return key === 'person' ? item.access === 'all' : item.public;
  if (viewer.role === 'admin' || key === 'general') return true;
  if (key !== 'person') return false; // "Only for me": other accounts have no page
  if (item.access === 'all') return true;
  if (item.access === 'me' || item.kind === 'link') return false;
  if (viewer.userId && entry.users.includes(viewer.userId)) return true;
  return entry.groupId !== null && viewer.groupIds.includes(entry.groupId);
}

async function maintenance() {
  const data = await require('./dashboardTileService').tileData([{ type: 'maintenance' }], { scope: 'user', userId: 0 }).catch(() => ({}));
  return data['maintenance:0']?.active || null;
}

async function boardFor(config, viewer) {
  const key = await layoutKey(config);
  const entries = await catalog();
  const byId = new Map(entries.map((entry) => [entry.resourceId, entry]));
  const layout = completeLayout(config.layouts[key], entries, key);
  const guest = viewer.role === 'guest';
  const owner = viewer.role === 'admin';
  // technical values: administrators, everybody on the general page, guests only when switched on
  const technical = guest ? config.publicValues && key !== 'person' : owner || key === 'general';
  const shown = layout.items.filter((item) => item.group && visible(item, byId.get(item.resourceId), viewer, key));
  const apps = shown.filter((item) => item.kind === 'app').map((item) => ({ item, entry: byId.get(item.resourceId) }));
  const clusters = await clusterRows();
  const needed = new Set(apps.map((app) => app.entry.clusterId));
  const guests = new Map(await Promise.all(clusters.filter((cluster) => needed.has(Number(cluster.id)))
    .map(async (cluster) => [Number(cluster.id), await within(guestsOf(cluster), 9000)])));
  const system = await usageAndNodes(clusters, apps.map((app) => app.entry), { usage: technical && layout.blocks.usage, nodes: technical && layout.blocks.nodes });

  const present = (item) => {
    if (item.kind === 'link') return { id: item.id, kind: 'link', name: item.name, descriptionEn: item.description || '', descriptionDe: item.description || '', url: item.url, logo: '', status: '', values: null };
    const entry = byId.get(item.resourceId);
    const machine = guests.get(entry.clusterId)?.get(entry.vmid);
    const status = machine ? (machine.status === 'running' ? 'running' : 'stopped') : 'unknown';
    return {
      id: item.id,
      kind: 'app',
      name: item.name || entry.name,
      descriptionEn: item.description === null ? entry.descriptionEn : item.description,
      descriptionDe: item.description === null ? entry.descriptionDe : item.description,
      url: item.url || entry.url,
      logo: entry.logo,
      status,
      values: technical && item.values !== 'none' && status === 'running'
        ? { cpu: Math.round(machine.cpu * 100), memory: Math.round(percent(machine.mem, machine.maxmem)), uptime: item.values === 'full' ? machine.uptime : null }
        : null
    };
  };
  const groups = layout.groups
    .filter((group) => group.id !== LINKS_GROUP || layout.blocks.links)
    .map((group) => ({ ...group, links: group.id === LINKS_GROUP, items: shown.filter((item) => item.group === group.id).map(present) }))
    .filter((group) => group.items.length);
  return {
    mode: key,
    viewer: { role: viewer.role, name: guest ? '' : (viewer.name || '') },
    blocks: layout.blocks,
    usage: system.usage,
    nodes: system.nodes,
    maintenance: !guest && key !== 'me' ? await maintenance() : null,
    groups
  };
}

async function viewerOf(user) {
  const row = await get('SELECT id, name, role FROM users WHERE id = ?', [user.id]);
  const groups = await all('SELECT group_id FROM user_groups WHERE user_id = ?', [user.id]);
  return { role: row?.role === 'admin' ? 'admin' : 'user', userId: Number(user.id), groupIds: groups.map((item) => Number(item.group_id)), name: row?.name || '' };
}

/** The page of a signed in account. */
async function boardForUser(user) {
  return boardFor(await readConfig(), await viewerOf(user));
}

/** The page behind the public link; null when the key does not fit or sharing is off. */
async function boardForKey(key) {
  const config = await readConfig();
  // CUSTOM_DASHBOARD_OPEN=true (since 1.5.51): /board works without a key and shows what a guest may see
  if (key === 'open' && require('./clusterHealthDisplayService').legacyOpenDisplay()) return boardFor(config, { role: 'guest' });
  const crypto = require('crypto');
  const left = Buffer.from(String(key || ''));
  const right = Buffer.from(config.shareToken);
  if (!config.public || !right.length || left.length !== right.length || !crypto.timingSafeEqual(left, right)) return null;
  return boardFor(config, { role: 'guest' });
}

// ---------- administration ----------
async function adminState() {
  const config = await readConfig();
  const key = await layoutKey(config);
  const entries = await catalog();
  const layouts = {};
  (key === 'me' ? ['me'] : ['person', 'general']).forEach((name) => { layouts[name] = completeLayout(config.layouts[name], entries, name); });
  const [users, groups] = key === 'me' ? [[], []] : await Promise.all([
    all("SELECT id, name, email FROM users WHERE role = 'user' ORDER BY name COLLATE NOCASE"),
    all('SELECT id, name FROM customer_groups ORDER BY name COLLATE NOCASE')
  ]);
  const members = users.length ? await all('SELECT user_id, group_id FROM user_groups') : [];
  return {
    config: { shareMode: config.shareMode, public: config.public, publicValues: config.publicValues, shareToken: config.shareToken, layouts },
    personal: key === 'me',
    catalog: entries.map(({ vmid, clusterId, ownedByUser, ...entry }) => entry),
    people: [
      ...users.map((user) => ({ type: 'user', id: Number(user.id), name: user.name || String(user.email || '').split('@')[0], groupIds: members.filter((row) => Number(row.user_id) === Number(user.id)).map((row) => Number(row.group_id)) })),
      ...groups.map((group) => ({ type: 'group', id: Number(group.id), name: group.name, groupIds: [Number(group.id)] }))
    ]
  };
}

/** Only the layouts of the current mode come from the browser, the share token never does. */
async function mergeDraft(input) {
  const stored = await readConfig();
  const personal = (await getPortalMode()) === 'personal';
  const draft = normalizeConfig(input);
  const layouts = { ...stored.layouts };
  (personal ? ['me'] : ['person', 'general']).forEach((name) => { if (draft.layouts[name]) layouts[name] = draft.layouts[name]; });
  return { shareMode: personal ? stored.shareMode : draft.shareMode, public: draft.public, publicValues: draft.publicValues, shareToken: stored.shareToken, layouts };
}

async function save(input) {
  const config = await mergeDraft(input);
  if (config.public && !config.shareToken) config.shareToken = newShareToken();
  await writeConfig(config);
  return adminState();
}

async function renewShareToken() {
  const config = await readConfig();
  config.shareToken = newShareToken();
  await writeConfig(config);
  return config.shareToken;
}

/** The unsaved page as somebody else sees it. as: 'me' | 'guest' | 'user:<id>' | 'group:<id>' */
async function preview(input, as, admin) {
  const config = await mergeDraft(input);
  const [type, id] = String(as || 'me').split(':');
  if (type === 'guest') return boardFor(config, { role: 'guest' });
  if (type === 'user') {
    const user = await get("SELECT id FROM users WHERE id = ? AND role = 'user'", [Number(id) || 0]);
    if (user) return boardFor(config, await viewerOf(user));
  }
  if (type === 'group') {
    const group = await get('SELECT id, name FROM customer_groups WHERE id = ?', [Number(id) || 0]);
    if (group) return boardFor(config, { role: 'group', userId: null, groupIds: [Number(group.id)], name: group.name });
  }
  return boardFor(config, await viewerOf(admin));
}

module.exports = { enabled, boardForUser, boardForKey, adminState, save, renewShareToken, preview, normalizeConfig, completeLayout, visible };
