import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { presenceApi } from '../services/api';

/*
 * 1.5.158: tells the portal which page this tab shows, so administrators see who is using the portal
 * right now (Admin › Overview "Active now"). Only the address of the page and the seconds since the
 * last click or key press are sent; nothing of what is typed. "Only for me" sends nothing.
 * Reports when the page changes, once a minute while the tab is visible and right after a pause.
 */
const HEARTBEAT_MS = 60 * 1000;
const WAKE_AFTER_MS = 60 * 1000;
const makeTabId = () => {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(16);
  try { window.crypto.getRandomValues(bytes); } catch (_) { bytes.forEach((_, i) => { bytes[i] = Math.floor(Math.random() * 256); }); }
  return Array.from(bytes, (byte) => chars[byte % chars.length]).join('');
};
const TAB_ID = makeTabId();

export default function PresenceReporter() {
  const { user, isAuthenticated } = useAuth();
  const location = useLocation();
  const on = !!(isAuthenticated && user?.id && user.portalMode !== 'personal' && !user.mfaSetupRequired);
  const stateRef = useRef({ lastInput: Date.now(), lastSent: 0, stopped: false, path: '', search: '' });
  stateRef.current.path = location.pathname;
  stateRef.current.search = location.search;

  const send = useRef(null);
  send.current = () => {
    const state = stateRef.current;
    if (!on || state.stopped || document.hidden) return;
    // while an embedded window (iframe) has the focus, that window reports itself
    if (window.top === window && document.activeElement && document.activeElement.tagName === 'IFRAME') return;
    state.lastSent = Date.now();
    presenceApi.report({ tab: TAB_ID, path: state.path, search: state.search, idleSeconds: Math.round((Date.now() - state.lastInput) / 1000) })
      .then((response) => { if (response?.data?.recorded === false) state.stopped = true; })
      .catch(() => {});
  };

  useEffect(() => { stateRef.current.stopped = false; }, [on, user?.portalMode]);
  useEffect(() => { send.current(); }, [location.pathname, location.search, on]);

  useEffect(() => {
    if (!on) return undefined;
    const state = stateRef.current;
    const input = () => {
      const now = Date.now();
      const wasIdle = now - state.lastInput > WAKE_AFTER_MS;
      state.lastInput = now;
      if (wasIdle && now - state.lastSent > 5000) send.current();
    };
    const visible = () => { if (!document.hidden) send.current(); };
    const leave = () => { if (!state.stopped) presenceApi.leave(TAB_ID); };
    const timer = setInterval(() => send.current(), HEARTBEAT_MS);
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'];
    events.forEach((name) => window.addEventListener(name, input, { passive: true, capture: true }));
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('pagehide', leave);
    return () => {
      clearInterval(timer);
      events.forEach((name) => window.removeEventListener(name, input, { capture: true }));
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('pagehide', leave);
    };
  }, [on]);

  return null;
}
