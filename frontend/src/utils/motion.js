// 1.5.49: motion of the interface (design kit "UPC").
// 'glitch' = short glitch effects on state changes (switches, menus, page changes),
// 'soft'   = the same moments as soft fades. Stored per account (users.motion_style),
// mirrored in localStorage so theme-boot.js can set it before the first paint.
const STORAGE_KEY = 'portal-motion';

export function normalizeMotion(style) {
  return style === 'soft' ? 'soft' : 'glitch';
}

export function getMotion() {
  if (typeof document === 'undefined') return 'glitch';
  return normalizeMotion(document.documentElement.getAttribute('data-motion'));
}

/** Apply a motion style. `persist: true` asks AuthContext to save it to the account. */
export function applyMotion(style, { persist = false } = {}) {
  if (typeof document === 'undefined') return;
  const next = normalizeMotion(style);
  document.documentElement.setAttribute('data-motion', next);
  try { localStorage.setItem(STORAGE_KEY, next); } catch (_) { /* storage unavailable */ }
  window.dispatchEvent(new CustomEvent('portal-motion-change', { detail: { style: next, persist } }));
}

/** Run one effect on an element: 'in' (content builds up), 'shake' (switch), 'text' (menu entry). */
export function glitch(element, kind = 'in') {
  if (!element || !element.classList) return;
  const className = `glitch-${kind}`;
  element.classList.remove(className);
  // restart the animation
  void element.offsetWidth; // eslint-disable-line no-void
  element.classList.add(className);
  const done = () => {
    element.classList.remove(className);
    element.removeEventListener('animationend', done);
  };
  element.addEventListener('animationend', done);
  window.setTimeout(done, 450);
}

let wired = false;
/** Wire the automatic effects once: switches shake, menu entries flicker when clicked. */
export function installMotionWiring() {
  if (wired || typeof document === 'undefined') return;
  wired = true;
  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const toggle = target.closest('[role="switch"], .toggle-switch, .app-store-switch, .toggle-clean');
    if (toggle) {
      const visible = toggle.matches('input') ? (toggle.closest('.toggle-switch, label') || toggle) : toggle;
      glitch(visible, 'shake');
    }
    const navItem = target.closest('.portal-nav-item');
    if (navItem) glitch(navItem, 'text');
  }, true);
}
