// 1.5.127: applies a theme to the page. One <style id="upc-theme-css"> holds the CSS of the active
// theme (themes/themeCss.js), <body> gets the class upc-th, <html> data-theme and data-fx
// (effect, styles/theme-effects.css). The result is cached in localStorage so that
// theme-boot.js can apply it before the first paint.
import { buildThemeCss, effectOf, normalizeCustom, themeById } from '../themes/themeCss';

const STORAGE_KEY = 'portal-theme-v1';

/** Theme that applies to this account: in "Share with friends" the portal theme, else its own. */
export function effectiveTheme(user) {
  if (!user) return { id: 'neon', custom: null };
  const source = user.portalMode === 'personal' ? user.ownTheme : user.portalTheme;
  const id = source?.id === 'custom' && source?.custom ? 'custom' : (themeById(source?.id) ? source.id : 'neon');
  return { id, custom: source?.custom ? normalizeCustom(source.custom) : null };
}

/** { id, custom } → selection for themeCss (an id or the custom object). */
function selectionOf(theme) {
  if (theme?.id === 'custom' && theme.custom) return normalizeCustom(theme.custom);
  return themeById(theme?.id) ? theme.id : 'neon';
}

/** Apply a theme. `remember: false` = only for this moment (live view in the theme editor). */
export function applyTheme(theme, { remember = true } = {}) {
  if (typeof document === 'undefined') return;
  const selection = selectionOf(theme);
  const id = typeof selection === 'object' ? 'custom' : selection;
  const css = buildThemeCss(selection);
  const fx = effectOf(selection);
  let style = document.getElementById('upc-theme-css');
  if (!style) {
    style = document.createElement('style');
    style.id = 'upc-theme-css';
    document.head.appendChild(style);
  }
  if (style.textContent !== css) style.textContent = css;
  document.body.classList.toggle('upc-th', !!css);
  document.documentElement.setAttribute('data-theme', id);
  document.documentElement.setAttribute('data-fx', fx);
  const bg = typeof selection === 'object' ? selection.colors.bg : (themeById(id)?.c?.bg || '#070909');
  try { document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg); } catch (_) { /* no meta tag */ }
  if (remember) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ id, fx, css, bg })); } catch (_) { /* storage full or unavailable */ }
  }
  window.dispatchEvent(new CustomEvent('portal-theme-applied', { detail: { id, fx } }));
}

/** Back to Neon (setup, sign-in page before an account is known). */
export function resetTheme() {
  applyTheme({ id: 'neon' }, { remember: false });
}
