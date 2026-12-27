import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import { portalConfirm } from '../services/confirm';

/**
 * 1.5.157: floating Save on the settings pages (Orion, Pangolin, Pocket ID, E-Mail, Self-Service,
 * Backups, App Store, Tiks, Files).
 *
 *  - A page registers its form with useFloatingSave({ value, ready, onSave, onReset }).
 *    onSave() returns true when it stored the value; onReset(snapshot) puts the stored state back.
 *  - As soon as one registered form differs from its stored state, "Discard changes" and "Save"
 *    appear bottom right: left of the Orion button (same height) when it is there, otherwise in its place.
 *  - With unsaved changes a click on a menu item, tab or link outside the page is stopped and the
 *    buttons shake. Closing or reloading the browser tab asks first. Ctrl+S saves.
 *  - The dock is one small React root of its own in <body>, so it also works in
 *    every window. Look only in selfhosted.css (.upc-float-save).
 */

const entries = new Map();
const listeners = new Set();
let version = 0;
let nextId = 1;
let shakeTick = 0;

function emit() { version += 1; listeners.forEach((fn) => fn()); }
function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function getVersion() { return version; }
function dirtyEntries() { return [...entries.values()].filter((entry) => entry.dirty); }

const NAV_SELECTOR = [
  'a[href]', '.portal-nav-item', '[role="tab"]', '[role="menuitem"]', '.svd-nav button', '.pill-tabs button',
  '.global-search-result', '.account-menu-item', '.mac-item', '.portal-logout', '[data-nav]'
].join(', ');

function onDocumentClick(event) {
  const open = dirtyEntries();
  if (!open.length) { onGuardedClick(event); return; }
  const target = event.target;
  if (!target?.closest) return;
  if (target.closest('.upc-float-save')) return;
  const nav = target.closest(NAV_SELECTOR);
  if (!nav) return;
  // a click inside the registered page (e.g. its own tabs) keeps the form, so it may go on
  // (unless it is marked data-leaves-form, like the cluster choice of Pangolin)
  if (!nav.closest('[data-leaves-form]') && open.every((entry) => entry.root && entry.root.contains(nav))) return;
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation?.();
  shakeTick += 1;
  emit();
}

// a page calls this instead of throwing its changes away (e.g. switching the cluster in a select)
export function shakeFloatingSave() { shakeTick += 1; emit(); }

/**
 * 1.5.158: forms with their own Save button (profile, open entry in the administration) have no floating Save.
 * Leaving them with changes asks once: "Discard" goes on to where the click led, "Keep editing" stays.
 * within: selector of navigation that keeps the form (e.g. the tabs of the server details).
 */
const guards = new Map();
function onGuardedClick(event) {
  const open = [...guards.values()].filter((guard) => guard.dirty);
  if (!open.length) return;
  const nav = event.target?.closest?.(NAV_SELECTOR);
  if (!nav || nav.matches('a[target="_blank"]')) return;
  if (open.every((guard) => guard.within && nav.closest(guard.within))) return;
  event.preventDefault();
  event.stopPropagation();
  event.stopImmediatePropagation?.();
  const de = String(document.documentElement.lang || '').toLowerCase().startsWith('de');
  portalConfirm(de ? 'Du hast etwas geändert, das noch nicht gespeichert ist.' : 'You changed something that is not saved yet.', {
    title: de ? 'Änderungen verwerfen?' : 'Discard changes?', confirmLabel: de ? 'Verwerfen' : 'Discard', cancelLabel: de ? 'Weiter bearbeiten' : 'Keep editing', danger: true
  }).then((ok) => {
    if (!ok) return;
    open.forEach((guard) => { guard.dirty = false; guard.onDiscard?.(); });
    window.setTimeout(() => { if (document.contains(nav)) nav.click(); }, 0);
  });
}

export function useLeaveGuard({ dirty, onDiscard, within = '' }) {
  const idRef = useRef(0);
  if (!idRef.current) { idRef.current = nextId; nextId += 1; }
  useEffect(() => { ensureDock(); }, []);
  useEffect(() => { guards.set(idRef.current, { dirty: !!dirty, onDiscard, within }); });
  useEffect(() => () => { guards.delete(idRef.current); }, []);
}

function onBeforeUnload(event) {
  if (!dirtyEntries().length && ![...guards.values()].some((guard) => guard.dirty)) return undefined;
  event.preventDefault();
  event.returnValue = '';
  return '';
}

let dockHost = null;
function ensureDock() {
  if (dockHost || typeof document === 'undefined') return;
  dockHost = document.createElement('div');
  dockHost.className = 'upc-float-save-host';
  document.body.appendChild(dockHost);
  createRoot(dockHost).render(<FloatingSaveDock />);
  document.addEventListener('click', onDocumentClick, true);
  window.addEventListener('beforeunload', onBeforeUnload);
}

const snapshot = (value) => { try { return JSON.stringify(value ?? null); } catch (_) { return ''; } };

export function useFloatingSave({ value, ready = true, onSave, onReset, key = '' }) {
  const idRef = useRef(0);
  if (!idRef.current) { idRef.current = nextId; nextId += 1; }
  const baseline = useRef(null);
  const lastKey = useRef(key);
  const rootRef = useRef(null);
  const latest = useRef({ value, onSave, onReset });
  latest.current = { value, onSave, onReset };
  const [, setRebase] = useState(0);
  const rebasePending = useRef(false);

  // the stored state: taken when the data has loaded, again after every successful save
  // key: what the form belongs to (e.g. the chosen cluster); another key starts from the stored state again
  if (lastKey.current !== key) { lastKey.current = key; baseline.current = null; }
  if (!ready) baseline.current = null;
  else if (baseline.current === null || rebasePending.current) { baseline.current = snapshot(value); rebasePending.current = false; }

  const dirty = !!ready && baseline.current !== null && snapshot(value) !== baseline.current;

  const save = useCallback(async (event) => {
    event?.preventDefault?.();
    const ok = await latest.current.onSave?.();
    if (ok === true) { rebasePending.current = true; setRebase((n) => n + 1); }
    return ok;
  }, []);
  const reset = useCallback(() => {
    if (baseline.current === null) return;
    try { latest.current.onReset?.(JSON.parse(baseline.current)); } catch (_) { /* nothing stored */ }
  }, []);

  useEffect(() => { ensureDock(); }, []);
  useEffect(() => {
    const id = idRef.current;
    const before = entries.get(id);
    entries.set(id, { id, dirty, save, reset, root: rootRef.current });
    if (!before || before.dirty !== dirty || before.root !== rootRef.current) emit();
  });
  useEffect(() => () => { entries.delete(idRef.current); emit(); }, []);

  const ref = useCallback((node) => {
    rootRef.current = node;
    const entry = entries.get(idRef.current);
    if (entry) entry.root = node;
  }, []);

  return { save, reset, dirty, ref };
}

function fabBox() {
  const fab = [...document.querySelectorAll('.hermes-chat-fab')].find((node) => node.getClientRects().length);
  if (!fab) return null;
  const r = fab.getBoundingClientRect();
  return { right: Math.max(0, Math.round(window.innerWidth - r.left)), bottom: Math.max(0, Math.round(window.innerHeight - r.bottom)), height: Math.round(r.height) };
}

function FloatingSaveDock() {
  useSyncExternalStore(subscribe, getVersion);
  const open = dirtyEntries();
  const visible = open.length > 0;
  const [busy, setBusy] = useState(false);
  const [box, setBox] = useState(null);
  const [shaking, setShaking] = useState(false);
  const lastShake = useRef(shakeTick);
  const de = String(document.documentElement.lang || '').toLowerCase().startsWith('de');

  useEffect(() => {
    if (!visible) return undefined;
    const measure = () => setBox((current) => {
      const next = fabBox();
      return JSON.stringify(next) === JSON.stringify(current) ? current : next;
    });
    measure();
    const timer = window.setInterval(measure, 400);
    window.addEventListener('resize', measure);
    return () => { window.clearInterval(timer); window.removeEventListener('resize', measure); };
  }, [visible]);

  useEffect(() => {
    if (shakeTick === lastShake.current) return undefined;
    lastShake.current = shakeTick;
    setShaking(false);
    const raf = window.requestAnimationFrame(() => setShaking(true));
    const timer = window.setTimeout(() => setShaking(false), 650);
    return () => { window.cancelAnimationFrame(raf); window.clearTimeout(timer); };
  });

  const saveAll = useCallback(async () => {
    if (busy) return;
    setBusy(true);
    try {
      for (const entry of dirtyEntries()) {
        // eslint-disable-next-line no-await-in-loop
        await entry.save();
      }
    } finally { setBusy(false); }
  }, [busy]);
  const discardAll = () => dirtyEntries().forEach((entry) => entry.reset());

  useEffect(() => {
    if (!visible) return undefined;
    const onKey = (event) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && String(event.key).toLowerCase() === 's') {
        event.preventDefault();
        event.stopPropagation();
        saveAll();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [visible, saveAll]);

  if (!visible) return null;
  const style = box
    ? { '--fs-right': `${box.right + 12}px`, '--fs-bottom': `${box.bottom}px`, '--fs-height': `${box.height}px` }
    : undefined;
  return (
    <div className={`upc-float-save${shaking ? ' is-shaking' : ''}${box ? ' beside-orion' : ''}`} style={style} role="region" aria-label={de ? 'Ungespeicherte Änderungen' : 'Unsaved changes'}>
      <button type="button" className="btn-secondary" onClick={discardAll} disabled={busy}><span className="fs-long">{de ? 'Änderungen verwerfen' : 'Discard changes'}</span><span className="fs-short">{de ? 'Verwerfen' : 'Discard'}</span></button>
      <button type="button" className="btn-primary" onClick={saveAll} disabled={busy}>{busy ? (de ? 'Speichert…' : 'Saving…') : (de ? 'Speichern' : 'Save')}</button>
    </div>
  );
}
