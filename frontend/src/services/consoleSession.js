// 1.4.198: shared pieces of the graphical consoles (VNC and RDP):
// settings stored in the account, latency measurement, picture quality and
// the key combinations a browser cannot send itself.
import { useCallback, useEffect, useRef, useState } from 'react';
import { userApi } from './api';

/* ------------------------------------------------------------ settings */

const cacheKey = (resourceId) => `portal-console-prefs-${resourceId}`;

function readCache(resourceId) {
  try {
    const value = JSON.parse(window.localStorage.getItem(cacheKey(resourceId)) || 'null');
    return value && typeof value === 'object' ? value : null;
  } catch (_) { return null; }
}

/**
 * Console settings of one machine. The account is the source of truth; the
 * browser copy only makes the page start with the right values at once.
 * Returns [prefs, update, ready].
 */
export function useConsolePrefs(resourceId) {
  const cached = useRef(readCache(resourceId));
  const [prefs, setPrefs] = useState(() => cached.current || {});
  const [ready, setReady] = useState(() => !!cached.current);
  const saveTimer = useRef(null);
  const pending = useRef({});
  const touched = useRef({}); // everything changed here since the page opened

  useEffect(() => {
    let active = true;
    // Never hold the console back for long when the answer is slow.
    const fallback = window.setTimeout(() => { if (active) setReady(true); }, 1500);
    userApi.getConsolePrefs(resourceId)
      .then((response) => {
        if (!active) return;
        const next = response.data?.prefs || {};
        const merged = { ...next, ...touched.current };
        setPrefs(merged);
        try { window.localStorage.setItem(cacheKey(resourceId), JSON.stringify(merged)); } catch (_) { /* storage unavailable */ }
      })
      .catch(() => { /* keep the browser copy */ })
      .finally(() => { if (active) { window.clearTimeout(fallback); setReady(true); } });
    return () => { active = false; window.clearTimeout(fallback); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resourceId]);

  const update = useCallback((patch) => {
    setPrefs((current) => {
      const next = { ...current, ...patch };
      try { window.localStorage.setItem(cacheKey(resourceId), JSON.stringify(next)); } catch (_) { /* storage unavailable */ }
      return next;
    });
    pending.current = { ...pending.current, ...patch };
    touched.current = { ...touched.current, ...patch };
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      const body = pending.current;
      pending.current = {};
      userApi.saveConsolePrefs(resourceId, body).catch(() => { /* stays in this browser */ });
    }, 600);
  }, [resourceId]);

  useEffect(() => () => {
    // Save what is still waiting when the console closes.
    if (saveTimer.current && Object.keys(pending.current).length) {
      window.clearTimeout(saveTimer.current);
      userApi.saveConsolePrefs(resourceId, pending.current).catch(() => {});
    }
  }, [resourceId]);

  return [prefs, update, ready];
}

/* ------------------------------------------------------------- latency */

async function pingOnce() {
  const started = performance.now();
  const response = await fetch(`/api/health?t=${Date.now()}`, { cache: 'no-store', credentials: 'omit' });
  if (!response.ok) throw new Error('health');
  await response.text();
  return performance.now() - started;
}

/** One measurement right away (used to pick the quality before connecting). */
export async function measureLatency() {
  try {
    await pingOnce(); // the first request may include connection setup
    return Math.round(await pingOnce());
  } catch (_) { return null; }
}

/**
 * Round trip browser → portal in milliseconds, measured every few seconds
 * while the page is visible. `null` until the first answer or when offline.
 */
export function useLatency(active = true, intervalMs = 5000) {
  const [latency, setLatency] = useState(null);
  useEffect(() => {
    if (!active) { setLatency(null); return undefined; }
    let stopped = false;
    let timer = null;
    const samples = [];
    const tick = async () => {
      if (stopped) return;
      if (document.visibilityState === 'visible') {
        try {
          samples.push(await pingOnce());
          if (samples.length > 3) samples.shift();
          const sorted = [...samples].sort((a, b) => a - b);
          if (!stopped) setLatency(Math.round(sorted[Math.floor(sorted.length / 2)]));
        } catch (_) {
          samples.length = 0;
          if (!stopped) setLatency(null);
        }
      }
      timer = window.setTimeout(tick, intervalMs);
    };
    tick();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [active, intervalMs]);
  return latency;
}

export function latencyLevel(latency) {
  if (latency == null) return 'unknown';
  if (latency < 60) return 'good';
  if (latency < 160) return 'ok';
  return 'poor';
}

/* ------------------------------------------------------------- quality */

export const QUALITY_CHOICES = ['auto', 'high', 'balanced', 'low'];

/** The profile "auto" stands for, from the latency and what the browser knows about the line. */
export function resolveQuality(choice, latency) {
  if (['high', 'balanced', 'low'].includes(choice)) return choice;
  const line = navigator.connection || {};
  if (line.saveData || ['slow-2g', '2g', '3g'].includes(line.effectiveType) || (Number(line.downlink) > 0 && Number(line.downlink) < 1.5)) return 'low';
  if (latency == null) return 'balanced';
  if (latency < 45) return 'high';
  if (latency < 140) return 'balanced';
  return 'low';
}

/** noVNC levels per profile: JPEG quality 0–9, compression 0–9. */
export const VNC_QUALITY = {
  high: { quality: 9, compression: 0 },
  balanced: { quality: 6, compression: 2 },
  low: { quality: 3, compression: 6 }
};

/* ---------------------------------------------------- key combinations */

const K = {
  ctrl: { keysym: 0xffe3, code: 'ControlLeft' },
  alt: { keysym: 0xffe9, code: 'AltLeft' },
  shift: { keysym: 0xffe1, code: 'ShiftLeft' },
  win: { keysym: 0xffeb, code: 'MetaLeft' },
  del: { keysym: 0xffff, code: 'Delete' },
  tab: { keysym: 0xff09, code: 'Tab' },
  esc: { keysym: 0xff1b, code: 'Escape' },
  f1: { keysym: 0xffbe, code: 'F1' },
  f2: { keysym: 0xffbf, code: 'F2' },
  f4: { keysym: 0xffc1, code: 'F4' },
  print: { keysym: 0xff61, code: 'PrintScreen' },
  r: { keysym: 0x72, code: 'KeyR' },
  l: { keysym: 0x6c, code: 'KeyL' },
  e: { keysym: 0x65, code: 'KeyE' }
};

// label: shown as is (key names); de/en: what it does.
export const KEY_COMBOS = [
  { id: 'cad', label: { de: 'Strg + Alt + Entf', en: 'Ctrl + Alt + Del' }, hint: { de: 'Anmelden, Sperren, Task-Manager', en: 'Sign in, lock, task manager' }, keys: [K.ctrl, K.alt, K.del] },
  { id: 'win', label: { de: 'Windows-Taste', en: 'Windows key' }, hint: { de: 'Startmenü', en: 'Start menu' }, keys: [K.win] },
  { id: 'alttab', label: { de: 'Alt + Tab', en: 'Alt + Tab' }, hint: { de: 'Fenster wechseln', en: 'Switch windows' }, keys: [K.alt, K.tab] },
  { id: 'altf4', label: { de: 'Alt + F4', en: 'Alt + F4' }, hint: { de: 'Fenster schließen', en: 'Close window' }, keys: [K.alt, K.f4] },
  { id: 'taskmgr', label: { de: 'Strg + Umschalt + Esc', en: 'Ctrl + Shift + Esc' }, hint: { de: 'Task-Manager', en: 'Task manager' }, keys: [K.ctrl, K.shift, K.esc] },
  { id: 'run', label: { de: 'Windows + R', en: 'Windows + R' }, hint: { de: 'Ausführen', en: 'Run' }, keys: [K.win, K.r] },
  { id: 'explorer', label: { de: 'Windows + E', en: 'Windows + E' }, hint: { de: 'Explorer', en: 'Explorer' }, keys: [K.win, K.e] },
  { id: 'lock', label: { de: 'Windows + L', en: 'Windows + L' }, hint: { de: 'Sperren', en: 'Lock' }, keys: [K.win, K.l] },
  { id: 'esc', label: { de: 'Esc', en: 'Esc' }, hint: { de: '', en: '' }, keys: [K.esc] },
  { id: 'print', label: { de: 'Druck', en: 'Print screen' }, hint: { de: '', en: '' }, keys: [K.print] },
  { id: 'tty1', label: { de: 'Strg + Alt + F1', en: 'Ctrl + Alt + F1' }, hint: { de: 'Linux: erste Konsole', en: 'Linux: first console' }, keys: [K.ctrl, K.alt, K.f1], vncOnly: true },
  { id: 'tty2', label: { de: 'Strg + Alt + F2', en: 'Ctrl + Alt + F2' }, hint: { de: 'Linux: zweite Konsole', en: 'Linux: second console' }, keys: [K.ctrl, K.alt, K.f2], vncOnly: true }
];

/** Presses the keys in order and releases them in reverse. `send(key, down)`. */
export function sendCombo(combo, send) {
  combo.keys.forEach((key) => send(key, true));
  [...combo.keys].reverse().forEach((key) => send(key, false));
}

/** True on devices whose main input is touch (they need the on-screen keyboard button). */
export function isTouchDevice() {
  try { return window.matchMedia('(pointer: coarse)').matches || (navigator.maxTouchPoints || 0) > 0; } catch (_) { return false; }
}

/** Delays for automatic reconnects after a drop, in milliseconds. */
export const RECONNECT_DELAYS = [1000, 2000, 4000, 8000, 10000, 15000, 15000];

/**
 * Quality for "auto" without flapping: the current profile is kept while the
 * latency stays near its range and only changes when it clearly leaves it.
 */
export function steadyQuality(previous, choice, latency) {
  if (choice !== 'auto' || latency == null || !previous) return resolveQuality(choice, latency);
  if (previous === 'high' && latency < 65) return 'high';
  if (previous === 'balanced' && latency >= 30 && latency < 180) return 'balanced';
  if (previous === 'low' && latency >= 105) return 'low';
  return resolveQuality(choice, latency);
}
