/**
 * 1.5.140: editions in the frontend. UPC is the core; an edition (for example the private
 * Hosting edition) adds menu items, pages and, if it wants, its own shell (desktop mode).
 *
 * Edition folders are found at build time with import.meta.glob. The public UPC repository has
 * no edition folder, so the glob is empty there and nothing changes. An edition is only used
 * when the backend says it runs (user.edition.id from /api/auth/me), so a build that contains
 * the folder still behaves like UPC with PORTAL_EDITION=upc.
 *
 * An edition module (editions/<id>/index.jsx) exports default:
 *   {
 *     id: 'hosting',
 *     navItems({ where, user, language }) -> [{ key, label, icon, section? }],   where = 'admin' | 'user'
 *     renderTab({ where, tab, user, language, selectTab }) -> element | null,     null = not mine
 *     Shell?: component({ where, user, shell, fallback })                          replaces the whole page (1.5.141: shell = data of the dashboard)
 *     tabAliases?: { oldKey: 'newKey' }                                         1.5.141: old links
 *     slots?: { topbar, sidebarFooter, accountMenu, appStoreFoot }: component({ user, language, where })  1.5.141: places
 *     brand?: { title, favicon, Logo, Login, Mark, hideRocket, manifest, appName, tileName }  1.5.141: name and logo (1.5.156: tileName on the theme tiles)
 *     helpArticles?({ user, where }) -> [article]   1.5.156: own help chapters (same key = replaces the core chapter; img blocks may carry url)
 *     overview?({ scope, user, language, de, onOpenTab }) -> { modules: [...], layout: { type: { x, y, w, h } } }  1.5.143: own overview modules and standard layout
 *   }
 * Every key is optional. Keys of edition pages start with the edition id ("hosting-billing"),
 * so they never collide with core pages.
 */
import { requestEditionRefresh } from './refresh';

const found = import.meta.glob('./*/index.jsx', { eager: true });

const MODULES = Object.fromEntries(
  Object.entries(found)
    .map(([file, mod]) => [file.split('/')[1], mod?.default])
    .filter(([, mod]) => mod && typeof mod === 'object')
);

export function activeEdition(user) {
  const id = user?.edition?.id;
  if (!id || id === 'upc') return null;
  return MODULES[id] || null;
}

// page keys of the active edition, so the dashboards accept them as tabs
export function isEditionTab(user, key) {
  const edition = activeEdition(user);
  return !!edition && typeof key === 'string' && key.startsWith(`${edition.id}-`);
}

export function editionFeature(user, feature) {
  return !!activeEdition(user) && Array.isArray(user?.edition?.features) && user.edition.features.includes(feature);
}

export function editionNavItems(ctx) {
  const edition = activeEdition(ctx?.user);
  if (!edition || typeof edition.navItems !== 'function') return [];
  try {
    const items = edition.navItems(ctx) || [];
    return items.filter((item) => item && typeof item.key === 'string' && item.key.startsWith(`${edition.id}-`));
  } catch (err) {
    console.error('Edition menu failed', err);
    return [];
  }
}

export function renderEditionTab(ctx) {
  const edition = activeEdition(ctx?.user);
  if (!edition || typeof edition.renderTab !== 'function' || !String(ctx?.tab || '').startsWith(`${edition.id}-`)) return null;
  try {
    return edition.renderTab(ctx) || null;
  } catch (err) {
    console.error('Edition page failed', err);
    return null;
  }
}

// 1.5.141: old page names of the edition (e.g. links in older mails) lead to its own pages
// 1.5.156: help chapters of the active edition (replace a core chapter with the same key, others follow the first chapter)
export function withEditionHelp(articles, ctx) {
  const edition = activeEdition(ctx?.user);
  if (!edition || typeof edition.helpArticles !== 'function') return articles;
  let own = [];
  try { own = (edition.helpArticles(ctx) || []).filter((item) => item && item.key && item.de && item.en); } catch (err) { console.error('Edition help failed', err); return articles; }
  if (!own.length) return articles;
  const byKey = new Map(own.map((item) => [item.key, item]));
  const merged = articles.map((item) => (byKey.has(item.key) ? byKey.get(item.key) : item));
  const added = own.filter((item) => !articles.some((core) => core.key === item.key));
  return added.length ? [merged[0], ...added, ...merged.slice(1)] : merged;
}

export function editionTabAlias(user, key) {
  const edition = activeEdition(user);
  const alias = edition?.tabAliases?.[key];
  return typeof alias === 'string' && alias.startsWith(`${edition.id}-`) ? alias : key;
}

// 1.5.141: places in the shell an edition can fill (topbar: next to the account menu,
// sidebarFooter: next to the rocket). Empty in UPC.
export function EditionSlot({ name, user, ...rest }) {
  const edition = activeEdition(user);
  const Slot = edition?.slots?.[name];
  return Slot ? <Slot user={user} {...rest} /> : null;
}

// 1.5.143: own modules of the overview (OverviewBoard) and the standard places of all modules
export function editionOverview(ctx) {
  const edition = activeEdition(ctx?.user);
  if (!edition || typeof edition.overview !== 'function') return null;
  try {
    const result = edition.overview(ctx) || null;
    if (!result) return null;
    const modules = (Array.isArray(result.modules) ? result.modules : []).filter((item) => item && typeof item.type === 'string' && item.type.startsWith(`${edition.id}-`) && typeof item.render === 'function');
    return { modules, layout: result.layout && typeof result.layout === 'object' ? result.layout : {} };
  } catch (err) {
    console.error('Edition overview failed', err);
    return null;
  }
}

// applies the edition's standard places to the modules (size and position), adds its own modules
export function withEditionOverview(modules, ctx) {
  const extra = editionOverview(ctx);
  if (!extra) return modules;
  const place = (item) => {
    const at = extra.layout[item.type];
    if (!at) return item;
    return { ...item, w: Number(at.w) || item.w, h: Number(at.h) || item.h, at: { x: Number(at.x) || 0, y: Number(at.y) || 0 } };
  };
  return [...modules, ...extra.modules].map(place);
}

export { useEditionRefresh } from './refresh';

/* 1.5.141: brand of the running edition, also before anyone signs in (login page, tab title, icon).
   Only builds that contain an edition folder ask the backend (GET /api/edition); plain UPC never does. */
let runningId = null;
let detection = null;
let detected = false;
/* 1.5.159: the last edition the backend named is kept in the browser, so the tab icon, the title and the
   loading mark of an edition are there from the first frame (no UPC logo flashes up before /api/edition answers). */
const EDITION_CACHE = 'portal-edition-v1';
try {
  const cached = typeof window !== 'undefined' ? window.localStorage.getItem(EDITION_CACHE) : null;
  if (cached && MODULES[cached]) runningId = cached;
} catch (_) { /* no storage */ }
if (runningId && typeof document !== 'undefined') applyEditionHead();
export function detectEdition() {
  if (detection || !Object.keys(MODULES).length || typeof window === 'undefined') return detection;
  detection = fetch('/api/edition', { credentials: 'same-origin' })
    .then((response) => (response.ok ? response.json() : null))
    .then((data) => {
      const id = data?.id && MODULES[data.id] ? data.id : null;
      try {
        if (id) window.localStorage.setItem(EDITION_CACHE, id);
        else window.localStorage.removeItem(EDITION_CACHE);
      } catch (_) { /* no storage */ }
      detected = true;
      if (id === runningId) { if (!id) requestEditionRefresh(); return; } // 1.5.159: show the UPC logo now
      runningId = id;
      if (!id) document.title = 'UPC';
      applyEditionHead();
      requestEditionRefresh();
    })
    .catch(() => { detected = true; requestEditionRefresh(); });
  return detection;
}
/* 1.5.159: true while a build with an edition folder does not know yet whether that edition runs.
   Then nobody shows the UPC logo yet (BrandMark, login brand, themed tab icon). */
export function editionPending() {
  return !runningId && !detected && Object.keys(MODULES).length > 0;
}
export function editionBrand() {
  const brand = runningId ? MODULES[runningId]?.brand : null;
  return brand && typeof brand === 'object' ? brand : null;
}
function applyEditionHead() {
  const brand = editionBrand();
  if (!brand) return;
  if (brand.title) document.title = brand.title;
  if (brand.favicon) {
    document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]').forEach((link) => {
      link.setAttribute('href', brand.favicon);
      link.removeAttribute('sizes');
      if (link.getAttribute('type') === 'image/svg+xml') link.setAttribute('type', 'image/png');
    });
  }
  // 1.5.141: own app name and icons when the portal is installed on a phone
  if (brand.manifest) document.querySelector('link[rel="manifest"]')?.setAttribute('href', brand.manifest);
  if (brand.appName) {
    let meta = document.querySelector('meta[name="apple-mobile-web-app-title"]');
    if (!meta) { meta = document.createElement('meta'); meta.setAttribute('name', 'apple-mobile-web-app-title'); document.head.appendChild(meta); }
    meta.setAttribute('content', brand.appName);
  }
}

// 1.5.141: shell = what the dashboard offers an own shell (desktop look): { language, navItems, renderPage(key),
// activeKey, selectTab(key), resources, installed, loading, searchItems, onLogout, openDetails, openConsole, openInstalled, admin }
export function EditionShell({ where, user, shell = null, children }) {
  const edition = activeEdition(user);
  const Shell = edition?.Shell;
  if (!Shell) return children;
  return <Shell where={where} user={user} shell={shell} fallback={children} />;
}
