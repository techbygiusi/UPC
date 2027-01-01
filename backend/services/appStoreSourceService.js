/**
 * 1.5.105: App Store Servers.
 *
 * The admin adds the address of one or more UPC App Store Servers. Their published apps are loaded
 * into app_store_apps with source_id set. Such apps are read only: the recipe comes from the server,
 * only enable, groups, order, "tested" and the file manager are local. Own apps stay untouched and
 * are shown apart from server apps.
 *
 * New apps arrive disabled, so nothing appears for users before the admin enables it.
 * A newer revision on the server updates the recipe; installations then get the usual update prompt.
 * Apps that disappear from the server are removed from the catalog (installations keep running).
 *
 * Way back: APP_STORE_SOURCES=0 switches off sync and the settings section.
 */
const axios = require('axios');
const { trimTrailingSlashes } = require('../utils/safeText');
const { get, run, all } = require('../config/database');
const { AppError } = require('../middleware/errorHandler');
const { HTTP_STATUS } = require('../config/constants');
const appStore = require('./appStoreService');

const SYNC_HOURS = Math.min(Math.max(Number(process.env.APP_STORE_SOURCES_SYNC_HOURS || 6), 1), 168);
const MAX_APPS = 500;

function sourcesEnabled() {
  return !['0', 'false', 'off', 'no'].includes(String(process.env.APP_STORE_SOURCES ?? '1').trim().toLowerCase());
}
function bad(message) { return new AppError(message, HTTP_STATUS.BAD_REQUEST); }

function catalogUrl(raw) {
  let text = trimTrailingSlashes(String(raw || '').trim());
  if (!text) throw bad('Enter the address of the App Store Server');
  let parsed;
  try { parsed = new URL(text); } catch (_) { throw bad('The address of the App Store Server is not valid'); }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) throw bad('The address of the App Store Server must start with http:// or https://');
  if (!/\/api\/v1\/catalog$/.test(parsed.pathname)) text = `${text}/api/v1/catalog`;
  return text;
}

function sourceFromRow(row) {
  if (!row) return null;
  let skipped = [];
  try { skipped = JSON.parse(row.skipped_json || '[]'); } catch (_) { skipped = []; }
  return {
    id: row.id, name: row.name, url: row.url, enabled: Number(row.enabled) === 1,
    lastSyncAt: row.last_sync_at, lastStatus: row.last_status || '', lastError: row.last_error || '',
    appCount: Number(row.app_count || 0), skipped, createdAt: row.created_at
  };
}

async function listSources() {
  return (await all('SELECT * FROM app_store_sources ORDER BY LOWER(name)')).map(sourceFromRow);
}
async function getSource(id) {
  const source = sourceFromRow(await get('SELECT * FROM app_store_sources WHERE id = ?', [Number(id)]));
  if (!source) throw new AppError('App Store Server not found', HTTP_STATUS.NOT_FOUND);
  return source;
}

async function fetchCatalog(url) {
  let response;
  try {
    response = await axios.get(url, { timeout: 20000, maxRedirects: 3, maxContentLength: 50 * 1024 * 1024, headers: { Accept: 'application/json', 'User-Agent': 'UPC-AppStoreSync/1.0' }, validateStatus: () => true });
  } catch (err) {
    throw bad(`The App Store Server is not reachable (${err.code || err.message})`);
  }
  if (response.status !== 200) throw bad(`The App Store Server answered with ${response.status}`);
  const data = response.data;
  if (!data || data.format !== 'upc-app-catalog' || !Array.isArray(data.apps)) throw bad('This address is not a UPC App Store Server catalog');
  return data;
}

async function addSource({ url, name } = {}) {
  const address = catalogUrl(url);
  if (await get('SELECT id FROM app_store_sources WHERE url = ?', [address])) throw new AppError('This App Store Server is already added', HTTP_STATUS.CONFLICT);
  const catalog = await fetchCatalog(address);
  const label = String(name || catalog.server?.name || new URL(address).host).trim().slice(0, 80);
  const result = await run('INSERT INTO app_store_sources (name, url) VALUES (?, ?)', [label, address]);
  return syncSource(result.lastID, catalog);
}

async function updateSource(id, { name, enabled } = {}) {
  const source = await getSource(id);
  const nextName = name === undefined ? source.name : String(name).trim().slice(0, 80) || source.name;
  const nextEnabled = enabled === undefined ? source.enabled : !!enabled;
  await run('UPDATE app_store_sources SET name = ?, enabled = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [nextName, nextEnabled ? 1 : 0, source.id]);
  if (!nextEnabled) await run('UPDATE app_store_apps SET enabled = 0 WHERE source_id = ?', [source.id]);
  return getSource(source.id);
}

async function removeSource(id) {
  const source = await getSource(id);
  const apps = await all('SELECT id FROM app_store_apps WHERE source_id = ?', [source.id]);
  for (const app of apps) {
    try { await appStore.deleteApp(app.id); } catch (_) { await run('UPDATE app_store_apps SET enabled = 0, source_id = NULL WHERE id = ?', [app.id]); }
  }
  await run('DELETE FROM app_store_sources WHERE id = ?', [source.id]);
  return source;
}

const SYNC_FIELDS = ['slug', 'name', 'category', 'summaryEn', 'summaryDe', 'descriptionEn', 'descriptionDe', 'websiteUrl', 'composeYaml', 'envTemplate', 'variables', 'ports',
  'credentials', 'outputs', 'postInstallEn', 'postInstallDe', 'postInstallCommands', 'readiness', 'minCores', 'minMemoryMb', 'minDiskGb', 'defaultCores', 'defaultMemoryMb', 'defaultDiskGb',
  'gameConsole']; // 1.5.153: Game Console

// 1.5.158: pictures of a server app; an error only notes the app as skipped, the old pictures stay.
async function syncPictures(appId, address, remote, skipped, slug) {
  try { await require('./appScreenshotService').syncSourcePictures(appId, address, remote?.screenshots); }
  catch (err) { skipped.push({ slug, name: String(remote?.name || slug), reason: `Pictures not loaded: ${String(err.message || err).slice(0, 200)}` }); }
}

// 1.5.159: own app (no source) with the slug of a server app becomes an app of that server. Only in editions
// with the feature "appstore-adopt-own"; APP_STORE_ADOPT_OWN=0 switches it off (the sync skips such apps again).
function adoptOwnEnabled() {
  if (String(process.env.APP_STORE_ADOPT_OWN || '').trim() === '0') return false;
  try { return require('../editions').publicEdition().features.includes('appstore-adopt-own'); } catch (_) { return false; }
}

async function adoptOwnApp(sourceId, slug) {
  if (!adoptOwnEnabled()) return null;
  const own = await get('SELECT id FROM app_store_apps WHERE slug = ? AND source_id IS NULL', [slug]);
  if (!own) return null;
  // source_revision 0: the next step always takes the recipe of the server
  await run('UPDATE app_store_apps SET source_id = ?, source_slug = ?, source_revision = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND source_id IS NULL', [sourceId, slug, own.id]);
  console.log(`[app-store] own app "${slug}" (#${own.id}) is now provided by App Store Server #${sourceId}`);
  return get('SELECT * FROM app_store_apps WHERE id = ? AND source_id = ?', [own.id, sourceId]);
}

/** Loads the catalog and brings the apps of this source up to date. Never throws for single apps. */
async function syncSource(id, preloaded = null) {
  const source = await getSource(id);
  let catalog;
  try {
    catalog = preloaded || await fetchCatalog(source.url);
  } catch (err) {
    await run("UPDATE app_store_sources SET last_sync_at = CURRENT_TIMESTAMP, last_status = 'error', last_error = ? WHERE id = ?", [String(err.message).slice(0, 300), source.id]);
    throw err;
  }
  const skipped = [];
  const adopted = [];
  const seen = new Set();
  let added = 0; let updated = 0;
  for (const remote of catalog.apps.slice(0, MAX_APPS)) {
    const slug = String(remote?.slug || '').trim();
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    let existing = await get('SELECT * FROM app_store_apps WHERE source_id = ? AND source_slug = ?', [source.id, slug]);
    // 1.5.159: editions with "appstore-adopt-own" turn an own app with the same short name into an app of this
    // server, so recipe and pictures follow the server. Same row: installations, logo, groups, file manager stay.
    if (!existing) {
      const own = await adoptOwnApp(source.id, slug);
      if (own) { existing = own; adopted.push({ slug, name: String(remote.name || slug) }); }
    }
    const revision = Number(remote.revision) || 1;
    // 1.5.158: pictures follow the server without a new revision (no update prompt for installations)
    if (existing && Number(existing.source_revision) === revision) { await syncPictures(existing.id, source.url, remote, skipped, slug); continue; }
    try {
      const input = {};
      for (const field of SYNC_FIELDS) if (remote[field] !== undefined) input[field] = remote[field];
      let icon = typeof remote.icon === 'string' && remote.icon.startsWith('data:') ? remote.icon : '';
      if (!icon && remote.logoUrl) {
        try { icon = (await require('./appLogoService').fetchLogo(remote.logoUrl)).dataUrl; } catch (_) { icon = ''; }
      }
      if (existing) {
        const current = await appStore.getApp(existing.id);
        const app = appStore.normalizeAppInput({ ...current, ...input, icon: icon || current.icon, enabled: current.enabled, groupIds: current.groupIds, sortOrder: current.sortOrder, verified: current.verified,
          fileManagerEnabled: current.fileManagerEnabled, fileManagerPath: current.fileManagerPath, slug: current.slug }, current);
        await run(`UPDATE app_store_apps SET name = ?, category = ?, icon = ?, summary_en = ?, summary_de = ?, description_en = ?, description_de = ?, website_url = ?,
          compose_yaml = ?, env_template = ?, variables_json = ?, ports_json = ?, credentials_json = ?, post_install_en = ?, post_install_de = ?,
          min_cores = ?, min_memory_mb = ?, min_disk_gb = ?, default_cores = ?, default_memory_mb = ?, default_disk_gb = ?, outputs_json = ?, post_install_commands_json = ?, readiness_json = ?,
          source_revision = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [
          app.name, app.category, app.icon, app.summaryEn, app.summaryDe, app.descriptionEn, app.descriptionDe, app.websiteUrl,
          app.composeYaml, app.envTemplate, JSON.stringify(app.variables), JSON.stringify(app.ports), JSON.stringify(app.credentials), app.postInstallEn, app.postInstallDe,
          app.minCores, app.minMemoryMb, app.minDiskGb, app.defaultCores, app.defaultMemoryMb, app.defaultDiskGb, JSON.stringify(app.outputs), JSON.stringify(app.postInstallCommands), JSON.stringify(app.readiness),
          revision, existing.id]);
        await run('UPDATE app_store_apps SET game_console_json = ? WHERE id = ?', [JSON.stringify(app.gameConsole), existing.id]);
        updated += 1;
      } else {
        const clash = await get('SELECT id, source_id FROM app_store_apps WHERE slug = ?', [slug]);
        if (clash) { skipped.push({ slug, name: String(remote.name || slug), reason: clash.source_id ? 'Another App Store Server already provides an app with this short name' : 'One of your own apps already uses this short name' }); continue; }
        const app = appStore.normalizeAppInput({ ...input, icon, enabled: false, verified: false, groupIds: [] });
        await run(`INSERT INTO app_store_apps
          (slug, name, category, icon, summary_en, summary_de, description_en, description_de, website_url, installer_type,
           compose_yaml, env_template, variables_json, ports_json, credentials_json, post_install_en, post_install_de,
           min_cores, min_memory_mb, min_disk_gb, default_cores, default_memory_mb, default_disk_gb, group_ids_json, enabled, sort_order, outputs_json, post_install_commands_json, verified,
           file_manager_enabled, file_manager_path, readiness_json, source_id, source_slug, source_revision)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', 0, ?, ?, ?, 0, 0, '', ?, ?, ?, ?)`, [
          app.slug, app.name, app.category, app.icon, app.summaryEn, app.summaryDe, app.descriptionEn, app.descriptionDe, app.websiteUrl, app.installerType,
          app.composeYaml, app.envTemplate, JSON.stringify(app.variables), JSON.stringify(app.ports), JSON.stringify(app.credentials), app.postInstallEn, app.postInstallDe,
          app.minCores, app.minMemoryMb, app.minDiskGb, app.defaultCores, app.defaultMemoryMb, app.defaultDiskGb, app.sortOrder,
          JSON.stringify(app.outputs), JSON.stringify(app.postInstallCommands), JSON.stringify(app.readiness), source.id, slug, revision]);
        await run('UPDATE app_store_apps SET game_console_json = ? WHERE source_id = ? AND source_slug = ?', [JSON.stringify(app.gameConsole), source.id, slug]);
        added += 1;
      }
      const stored = await get('SELECT id FROM app_store_apps WHERE source_id = ? AND source_slug = ?', [source.id, slug]);
      if (stored) await syncPictures(stored.id, source.url, remote, skipped, slug);
    } catch (err) {
      skipped.push({ slug, name: String(remote.name || slug), reason: String(err.message || err).slice(0, 240) });
    }
  }
  // apps no longer offered by the server leave the catalog
  let removed = 0;
  for (const row of await all('SELECT id, source_slug FROM app_store_apps WHERE source_id = ?', [source.id])) {
    if (seen.has(row.source_slug)) continue;
    try { await appStore.deleteApp(row.id); removed += 1; } catch (_) { await run('UPDATE app_store_apps SET enabled = 0 WHERE id = ?', [row.id]); }
  }
  const count = await get('SELECT COUNT(*) AS count FROM app_store_apps WHERE source_id = ?', [source.id]);
  await run("UPDATE app_store_sources SET last_sync_at = CURRENT_TIMESTAMP, last_status = ?, last_error = NULL, app_count = ?, skipped_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
    [skipped.length ? 'partial' : 'ok', Number(count?.count || 0), JSON.stringify(skipped.slice(0, 50)), source.id]);
  return { source: await getSource(source.id), added, updated, removed, skipped, adopted };
}

async function syncAll() {
  const results = [];
  for (const source of await listSources()) {
    if (!source.enabled) continue;
    try { results.push(await syncSource(source.id)); } catch (err) { results.push({ source, error: err.message }); }
  }
  return results;
}

let timer = null;
function startSourceSync() {
  if (!sourcesEnabled() || timer) return;
  const tick = () => syncAll().catch((err) => console.warn('[AppStoreSources] sync failed:', err.message));
  setTimeout(tick, 60 * 1000).unref?.();
  timer = setInterval(tick, SYNC_HOURS * 3600 * 1000);
  timer.unref?.();
}

module.exports = { sourcesEnabled, listSources, getSource, addSource, updateSource, removeSource, syncSource, syncAll, startSourceSync, catalogUrl };
