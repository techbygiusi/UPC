// 1.5.114: every command in UPC can be copied with one click. Hovering a command block shows
// "Click to copy"; a click copies its text (without the "$ " prompt, which is only CSS) and the hint
// turns into "Copied". Works for every block below without changes in the components:
//   pre.nx-code             commands in setup, Backup Server, Updates
//   .tiks-tutorial-code pre the step by step guides (Tiks, RDP gateway)
//   .upc-copy               any other element that holds exactly one command
// Selecting text by dragging still works: a click that ends a selection copies nothing.
const SELECTOR = 'pre.nx-code, .tiks-tutorial-code pre, .upc-copy';

const german = () => String(document.documentElement.lang || '').toLowerCase().startsWith('de');
const hint = () => (german() ? 'Klicken zum Kopieren' : 'Click to copy');
const done = () => (german() ? 'Kopiert' : 'Copied');
const failed = () => (german() ? 'Kopieren nicht möglich' : 'Copy failed');

async function writeText(text) {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch (_) { /* fall back below (plain http has no clipboard API) */ }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (_) { ok = false; }
  area.remove();
  return ok;
}

function prepare(element) {
  if (!element || element.dataset.copyReady === '1') return;
  element.dataset.copyReady = '1';
  element.classList.add('upc-copyable');
  element.setAttribute('role', 'button');
  element.setAttribute('tabindex', '0');
}

async function copy(element) {
  const text = (element.innerText || element.textContent || '').replace(/ /g, ' ').replace(/\n+$/, '');
  if (!text.trim()) return;
  const ok = await writeText(text);
  element.dataset.copyHint = ok ? done() : failed();
  element.classList.add(ok ? 'is-copied' : 'is-copy-failed');
  window.clearTimeout(element._upcCopyTimer);
  element._upcCopyTimer = window.setTimeout(() => {
    element.classList.remove('is-copied', 'is-copy-failed');
    element.dataset.copyHint = hint();
  }, 1600);
}

export function installCommandCopy() {
  if (typeof document === 'undefined' || window.__upcCommandCopy) return;
  window.__upcCommandCopy = true;
  // new blocks become focusable at once (keyboard: Tab, then Enter copies)
  let queued = false;
  const scan = () => { queued = false; document.querySelectorAll(SELECTOR).forEach(prepare); };
  new MutationObserver(() => { if (!queued) { queued = true; window.requestAnimationFrame(scan); } }).observe(document.body, { childList: true, subtree: true });
  document.addEventListener('mouseover', (event) => {
    const element = event.target.closest?.(SELECTOR);
    if (!element) return;
    prepare(element);
    if (!element.classList.contains('is-copied')) element.dataset.copyHint = hint();
  });
  document.addEventListener('focusin', (event) => {
    const element = event.target.closest?.(SELECTOR);
    if (element && !element.classList.contains('is-copied')) element.dataset.copyHint = hint();
  });
  document.addEventListener('click', (event) => {
    const element = event.target.closest?.(SELECTOR);
    if (!element) return;
    const selection = window.getSelection?.();
    if (selection && String(selection).length && element.contains(selection.anchorNode)) return;
    prepare(element);
    copy(element);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const element = event.target.closest?.(SELECTOR);
    if (!element || event.target !== element) return;
    event.preventDefault();
    copy(element);
  });
}
