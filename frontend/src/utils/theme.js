// 1.5.127: applies a theme to the page. One <style id="upc-theme-css"> holds the CSS of the active
// theme (themes/themeCss.js), <body> gets the class upc-th, <html> data-theme and data-fx
// (effect, styles/theme-effects.css). The result is cached in localStorage so that
// theme-boot.js can apply it before the first paint.
// 1.5.130: the CSS is only a block of tokens; the style variants are attributes on <html>
// (data-deco, data-shape, data-cards, data-bars, data-bg, data-labels). After every change the event
// "upc-theme-change" (and the older "portal-theme-applied") tells canvases, the terminal and
// charts to read the tokens again. Another tab that changes the theme updates this one too.
// UPC_THEMES_LEGACY_CSS=true (backend, sent as user.themesLegacyCss) brings back the CSS of 1.5.129.
// 1.5.139: a custom theme with a dark page and a light card (or the other way round) also gets the text tokens
// per ground (utils/themeInk.js), so text reads on both.
// 1.5.145: globals.css no longer has the old dark-mode catch-all rules (no shadow anywhere, body background with
// !important). UPC_THEMES_LEGACY_CSS=true puts these two rules back as a way back (<style id="upc-legacy-rules">).
import { buildThemeCss, effectOf, normalizeCustom, themeAttrs, themeById } from '../themes/themeCss';
import { buildThemeCss as buildLegacyCss } from '../themes/themeCssLegacy';
import { API_BASE_URL } from '../services/api';
import { inkScopeCss, watchStylesheets } from './themeInk';
import { isAdminContext } from '../services/portalContext';

// 1.5.157: the admin mode tab keeps its own cache (the administrator always uses the default theme), so a theme
// chosen in a user tab no longer shows in the admin mode tab and a reload of the admin mode tab no longer
// puts the default theme into the user tabs. theme-boot.js picks the same key.
const USER_STORAGE_KEY = 'portal-theme-v1';
const ADMIN_STORAGE_KEY = 'portal-theme-admin-v1';
function storageKey() {
  return isAdminContext() ? ADMIN_STORAGE_KEY : USER_STORAGE_KEY;
}
const ATTRS = ['deco', 'shape', 'cards', 'bars', 'bg', 'labels', 'logos'];
let legacyCss = false;
let lastApplied = null;
// 1.5.141: counts applied themes, so a late answer for the sign-in page cannot replace the theme of the account
let generation = 0;

/** Theme that applies to this account: "Only for me" its own; "Share with friends" its own choice, else the portal theme. */
export function effectiveTheme(user) {
  if (!user) return { id: 'neon', custom: null };
  legacyCss = !!user.themesLegacyCss;
  const own = user.portalMode === 'personal' || ownThemeChosen(user);
  const source = own ? user.ownTheme : user.portalTheme;
  const fallback = themeById(user.edition?.defaultTheme) ? user.edition.defaultTheme : 'neon';
  const id = source?.id === 'custom' && source?.custom ? 'custom' : (themeById(source?.id) ? source.id : fallback);
  return { id, custom: source?.custom ? normalizeCustom(source.custom) : null };
}

/**
 * 1.5.152: true when the account uses its own theme in "Share with friends" (the backend decides; the
 * administrator always uses the portal theme, the default). An older backend without the field: as 1.5.151.
 */
export function ownThemeChosen(user) {
  if (!user || user.portalMode === 'personal') return false;
  if (typeof user.ownThemeChosen === 'boolean') return user.ownThemeChosen;
  return !!user.edition?.themePerUser;
}

/** { id, custom } → selection for themeCss (an id or the custom object). */
function selectionOf(theme) {
  if (theme?.id === 'custom' && theme.custom) return normalizeCustom(theme.custom);
  return themeById(theme?.id) ? theme.id : 'neon';
}

const LEGACY_RULES = 'body.theme-dark *{box-shadow:none!important;text-shadow:none!important}body.theme-dark{background:var(--portal-bg)!important}';
function legacyRules(on) {
  let style = document.getElementById('upc-legacy-rules');
  if (!on) { if (style) style.remove(); return; }
  if (!style) {
    style = document.createElement('style');
    style.id = 'upc-legacy-rules';
    document.head.appendChild(style);
  }
  if (style.textContent !== LEGACY_RULES) style.textContent = LEGACY_RULES;
}

/** Puts CSS, class and attributes on the page (also used for a change in another tab). */
function paint({ id, fx, css, bg, attrs }) {
  let style = document.getElementById('upc-theme-css');
  if (!style) {
    style = document.createElement('style');
    style.id = 'upc-theme-css';
    document.head.appendChild(style);
  }
  if (style.textContent !== css) style.textContent = css;
  document.body.classList.toggle('upc-th', !!css);
  const root = document.documentElement;
  root.setAttribute('data-theme', id);
  root.setAttribute('data-fx', fx);
  ATTRS.forEach((name) => root.setAttribute(`data-${name}`, attrs[name]));
  try { document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg); } catch (_) { /* no meta tag */ }
  window.dispatchEvent(new CustomEvent('portal-theme-applied', { detail: { id, fx } }));
  window.dispatchEvent(new CustomEvent('upc-theme-change', { detail: { id, fx } }));
}

/** Apply a theme. `remember: false` = only for this moment (live view in the theme editor). */
export function applyTheme(theme, { remember = true } = {}) {
  if (typeof document === 'undefined') return;
  const selection = selectionOf(theme);
  const id = typeof selection === 'object' ? 'custom' : selection;
  const base = legacyCss ? buildLegacyCss(selection) : buildThemeCss(selection);
  const ink = legacyCss ? '' : inkScopeCss(selection);
  const css = ink ? `${base}\n${ink}` : base;
  lastApplied = ink ? { theme, remember } : null;
  const fx = effectOf(selection);
  // the 1.5.129 CSS removes the Neon decoration itself, so the kit keeps all of it there
  const attrs = legacyCss ? { ...themeAttrs(selection), deco: 'neon', shape: id === 'neon' ? 'square' : 'legacy' } : themeAttrs(selection);
  const bg = typeof selection === 'object' ? selection.colors.bg : (themeById(id)?.c?.bg || '#070909');
  const state = { id, fx, css, bg, attrs };
  generation += 1;
  paint(state);
  legacyRules(legacyCss);
  if (remember) {
    try { localStorage.setItem(storageKey(), JSON.stringify(state)); } catch (_) { /* storage full or unavailable */ }
  }
}

/**
 * 1.5.130: sign-in pages (login, set and reset password) before anyone is signed in: the theme from the server
 * ("Share with friends": portal theme, "Only for me": the owner's last choice), so a new device shows it too.
 * The setup stays Neon.
 */
export async function applyPublicTheme() {
  if (typeof window === 'undefined' || /^\/setup/.test(window.location.pathname)) return;
  const started = generation;
  try {
    const response = await fetch(`${API_BASE_URL}/auth/theme`, { credentials: 'same-origin' });
    if (!response.ok) return;
    const data = await response.json();
    // 1.5.141: someone signed in meanwhile (their theme is applied already)
    if (generation !== started) return;
    legacyCss = !!data.themesLegacyCss;
    if (data.theme && !/^\/setup/.test(window.location.pathname)) applyTheme(data.theme);
  } catch (_) { /* offline: keep the theme from the last visit */ }
}

/** Back to Neon (setup). */
export function resetTheme() {
  applyTheme({ id: 'neon' }, { remember: false });
}

// 1.5.139: a page that loads its own CSS later gets the card ink too
if (typeof window !== 'undefined') {
  watchStylesheets(() => { if (lastApplied) applyTheme(lastApplied.theme, { remember: lastApplied.remember }); });
}

// a theme chosen in another tab (for example the console in its own window) applies here at once;
// 1.5.157: only from a tab of the same kind (user tabs among themselves, admin mode tabs among themselves)
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== storageKey() || !event.newValue || /^\/setup/.test(window.location.pathname)) return;
    try {
      const state = JSON.parse(event.newValue);
      if (state && typeof state.css === 'string' && state.attrs) paint(state);
    } catch (_) { /* ignore broken values */ }
  });
}
