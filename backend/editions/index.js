/**
 * 1.5.140: editions. UPC is the core; an edition adds its own parts on top without
 * changing the core for everybody.
 *
 *  - PORTAL_EDITION picks the edition (default "upc" = core only).
 *  - An edition lives in backend/editions/<id>/index.js and frontend/src/editions/<id>/index.jsx.
 *    The public repository only contains this file and the frontend registry, never an
 *    edition folder. Without the folder the portal runs as plain UPC, even if
 *    PORTAL_EDITION names an edition.
 *  - An edition module exports { id, name, features: [], migrate(db), routes(app, ctx), start(ctx), updates }.
 *    db = config/database.js ({ run, get, all }). updates.releases() returns the releases of the
 *    edition's own update server; without it an edition is offered no system updates at all
 *    (never the public UPC releases).
 *    Every hook is optional. migrate() may only add tables and columns, never drop or rename,
 *    so the database stays readable by older packages.
 */
const fs = require('fs');
const path = require('path');

const CORE = 'upc';
let loaded = null;

function requestedEdition() {
  const raw = String(process.env.PORTAL_EDITION || CORE).trim().toLowerCase();
  return /^[a-z][a-z0-9-]{0,31}$/.test(raw) ? raw : CORE;
}

function loadEdition() {
  if (loaded) return loaded;
  const id = requestedEdition();
  loaded = { id: CORE, module: null, requested: id, missing: false };
  if (id === CORE) return loaded;
  const file = path.join(__dirname, id, 'index.js');
  if (!fs.existsSync(file)) {
    loaded.missing = true;
    console.warn(`⚠ PORTAL_EDITION=${id}, but backend/editions/${id} is not part of this package; running as UPC.`);
    return loaded;
  }
  try {
    const mod = require(file);
    loaded = { id, module: mod || {}, requested: id, missing: false };
    console.log(`✓ Edition ${mod?.name || id} loaded`);
  } catch (err) {
    loaded.missing = true;
    console.error(`✗ Edition ${id} could not be loaded, running as UPC:`, err.message);
  }
  return loaded;
}

function editionId() { return loadEdition().id; }
function isEdition(id) { return editionId() === id; }

// What the frontend may know: id, name and the switched-on features. No paths, no secrets.
// 1.5.141: themes of the edition: { ids: [...], defaultId, perUser, customOfUser(userRow, key), aliases } or null
function themes() {
  const t = loadEdition().module?.themes;
  if (!t || typeof t !== 'object') return null;
  return {
    ids: Array.isArray(t.ids) ? t.ids.filter((id) => typeof id === 'string' && /^[a-z0-9-]{1,30}$/.test(id)) : [],
    defaultId: typeof t.defaultId === 'string' ? t.defaultId : null,
    perUser: !!t.perUser,
    customOfUser: typeof t.customOfUser === 'function' ? t.customOfUser : null,
    // 1.5.141: mail colours of the edition's own themes (same fields as services/mailTokens.json)
    mailPalettes: t.mailPalettes && typeof t.mailPalettes === 'object' ? t.mailPalettes : {},
    // old stored names -> theme id
    aliases: t.aliases && typeof t.aliases === 'object' ? Object.fromEntries(Object.entries(t.aliases).filter(([k, v]) => /^[a-z0-9-]{1,30}$/.test(k) && typeof v === 'string')) : {}
  };
}

function publicEdition() {
  const ed = loadEdition();
  const t = themes();
  return {
    id: ed.id,
    name: ed.module?.name || 'UPC',
    features: Array.isArray(ed.module?.features) ? ed.module.features.filter((f) => typeof f === 'string') : [],
    // 1.5.141: start theme and whether every account chooses its own theme in "Share with friends"
    ...(t ? { defaultTheme: t.defaultId, themePerUser: t.perUser } : {})
  };
}

async function runHook(name, ...args) {
  const ed = loadEdition();
  const hook = ed.module && ed.module[name];
  if (typeof hook !== 'function') return;
  try {
    await hook(...args);
  } catch (err) {
    console.error(`✗ Edition ${ed.id} ${name}() failed:`, err.message);
  }
}

module.exports = {
  CORE,
  loadEdition,
  editionId,
  isEdition,
  publicEdition,
  themes,
  // database schema of the edition, after the core schema
  migrate: (db) => runHook('migrate', db),
  // routes of the edition, before the 404 handler; ctx = { authMiddleware }
  routes: (app, ctx) => {
    const ed = loadEdition();
    if (typeof ed.module?.routes !== 'function') return;
    try { ed.module.routes(app, ctx); } catch (err) { console.error(`✗ Edition ${ed.id} routes() failed:`, err.message); }
  },
  // background jobs of the edition, after the core jobs
  start: (ctx) => runHook('start', ctx),
  // 1.5.141: events of the core for the edition (module.hooks.<name>), never throws, plain UPC does nothing:
  //   clusterSample(cluster, liveResources)   after every monitoring round of a cluster
  //   resourceTransferred({ resourceId, provisionedId, previousOwnerId, newOwnerId })   after an ownership transfer
  hook: async (name, ...args) => {
    const ed = loadEdition();
    const fn = ed.module?.hooks && ed.module.hooks[name];
    if (typeof fn !== 'function') return;
    try { await fn(...args); } catch (err) { console.error(`✗ Edition ${ed.id} hook ${name} failed:`, err.message); }
  }
};
