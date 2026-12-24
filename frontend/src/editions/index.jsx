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
 *     Shell?: component({ where, user, fallback })                                 replaces the whole page
 *   }
 * Every key is optional. Keys of edition pages start with the edition id ("hosting-billing"),
 * so they never collide with core pages.
 */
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

export function EditionShell({ where, user, children }) {
  const edition = activeEdition(user);
  const Shell = edition?.Shell;
  if (!Shell) return children;
  return <Shell where={where} user={user} fallback={children} />;
}
