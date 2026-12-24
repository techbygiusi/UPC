/**
 * 1.5.17: admin mode tab. A regular user may open the administration in an own
 * browser tab (account menu). That tab is marked in sessionStorage (only this
 * tab, kept across reloads) and sends "X-Portal-Context: admin", so the server
 * uses the admin mode session of this browser; all other tabs send "user".
 */
const KEY = 'portal-context';

export function isAdminContext() {
  try { return window.sessionStorage.getItem(KEY) === 'admin'; } catch (_) { return false; }
}

export function setAdminContext() {
  try { window.sessionStorage.setItem(KEY, 'admin'); } catch (_) { /* storage unavailable */ }
}

export function clearAdminContext() {
  try { window.sessionStorage.removeItem(KEY); } catch (_) { /* storage unavailable */ }
}

export function contextHeader() {
  return isAdminContext() ? 'admin' : 'user';
}

// The cached account of the tab: the admin mode tab keeps its own, so the
// user's tabs never show the administrator account and the other way round.
export function userStorageKey() {
  return isAdminContext() ? 'portal-admin-mode-user' : 'user';
}

// Opens a portal page in a new tab. From the admin mode tab the new tab keeps
// the admin mode: the browser copies sessionStorage into a tab opened with an
// opener, which is removed right after opening.
// 1.5.141: an edition can show a portal page somewhere else (e.g. as a
// window). The handler returns true when it took the page; otherwise the page opens in a new tab as before.
let tabHandler = null;
export function setPortalTabHandler(fn) {
  tabHandler = typeof fn === 'function' ? fn : null;
  return () => { if (tabHandler === fn) tabHandler = null; };
}

export function openPortalTab(url) {
  try { if (tabHandler && tabHandler(String(url || ''))) return null; } catch (_) { /* open as a tab */ }
  if (!isAdminContext()) return window.open(url, '_blank', 'noopener,noreferrer');
  const opened = window.open(url, '_blank');
  try { if (opened) opened.opener = null; } catch (_) { /* cross origin */ }
  return opened;
}
