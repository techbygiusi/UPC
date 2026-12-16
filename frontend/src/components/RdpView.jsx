import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Guacamole from 'guacamole-common-js';
import { userApi, getErrorMessage } from '../services/api';
import { readStoredLanguage } from './LanguageSwitch';
import { readVncLayout, storeVncLayout } from '../services/vncKeymaps';
import ConsoleTools, { ConsoleStatus, TouchKeyboardInput } from './ConsoleTools';
import { RECONNECT_DELAYS, measureLatency, resolveQuality, sendCombo, useLatency } from '../services/consoleSession';

// 1.4.34: remote desktop (RDP) in the browser through guacd. Much smoother
// than VNC for Windows: efficient codecs and the mouse pointer is drawn by
// the browser. Clipboard works both ways while the window has focus.
const zl = (de, en) => (readStoredLanguage() === 'de' ? de : en);

const STATE = { IDLE: 0, CONNECTING: 1, WAITING: 2, CONNECTED: 3, DISCONNECTING: 4, DISCONNECTED: 5 };

// 1.4.198: a reason the user can act on, and whether trying again can help.
// Guacamole status codes: 0x02xx server side, 0x03xx client side.
function rdpError(status) {
  const code = Number(status?.code);
  const raw = String(status?.message || '');
  if (code === 0x0301 || code === 0x0303 || /auth|credential|logon/i.test(raw)) {
    return { retry: false, login: true, text: zl('Anmeldung fehlgeschlagen. Prüfe Benutzername, Passwort und Domäne.', 'Login failed. Check user name, password and domain.') };
  }
  if (/guacd|gateway/i.test(raw)) {
    // a missing guacd may be back in a moment (restart); a wrong certificate is not
    return { retry: !/certificate/i.test(raw), text: /certificate/i.test(raw)
      ? zl('Das Zertifikat des Remote-Desktop-Gateways passt nicht zum hinterlegten Fingerabdruck. Bitte den Administrator informieren.', 'The certificate of the remote desktop gateway does not match the stored fingerprint. Please inform the administrator.')
      : zl('Der Remote-Desktop-Dienst des Portals (guacd) ist nicht erreichbar. Bitte den Administrator informieren oder die grafische Konsole nutzen.', 'The remote desktop service of the portal (guacd) is not reachable. Please inform the administrator or use the graphical console.') };
  }
  if (code === 0x0207 || code === 0x0208 || code === 0x0202 || code === 0x0204) {
    return { retry: true, text: zl('Die VM antwortet nicht auf Remote Desktop. Prüfe, ob die VM gestartet und Remote Desktop in der VM aktiviert ist.', 'The VM does not answer remote desktop. Check that the VM is running and remote desktop is enabled inside the VM.') };
  }
  if (code === 0x0209 || code === 0x0205) {
    return { retry: false, text: zl('Die Sitzung wurde von einer anderen Anmeldung übernommen.', 'The session was taken over by another login.') };
  }
  if (code === 0x020a || code === 0x020b || code === 0x0206) {
    return { retry: false, text: zl('Die Sitzung wurde in der VM beendet (abgemeldet oder Zeitüberschreitung).', 'The session was ended inside the VM (logged off or timed out).') };
  }
  if (code === 0x0201) {
    return { retry: true, text: zl('Der Remote-Desktop-Dienst ist gerade ausgelastet. Bitte gleich noch einmal versuchen.', 'The remote desktop service is busy. Please try again in a moment.') };
  }
  if (code === 0x0308 || code === 0x0200 || code === 0x0203) {
    return { retry: true, text: zl('Die Verbindung zum Remote Desktop wurde unterbrochen.', 'The connection to the remote desktop was lost.') };
  }
  return { retry: true, text: raw && !/^\d+$/.test(raw) ? raw : zl('Die Verbindung zum Remote Desktop wurde beendet.', 'The connection to the remote desktop was closed.') };
}

// 1.4.42: keysym for a character (guacd maps it to the server layout).
function keysymFor(char) {
  if (char === '\n') return 0xff0d;
  if (char === '\t') return 0xff09;
  const code = char.codePointAt(0);
  if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) return code;
  return 0x01000000 | code;
}

// 1.4.198: shared tools, quality profiles, scaling modes, automatic reconnect with the login
// kept on the server (`resume`), settings from the account (`prefs`).
export default function RdpView({ resourceId, toolbarTarget = null, prefs = {}, onPrefsChange, onConnectionClosed, onSessionCloserReady, onCaptureSourceReady, onUseVnc, onTyperReady }) {
  const storageKey = `portal-rdp-user-${resourceId}`;
  const containerRef = useRef(null);
  const clientRef = useRef(null);
  const [form, setForm] = useState(() => {
    let saved = {};
    try { saved = JSON.parse(window.localStorage.getItem(storageKey) || '{}') || {}; } catch (_) { saved = {}; }
    return { username: saved.username || '', domain: saved.domain || '', password: '' };
  });
  const [phase, setPhase] = useState('loading'); // loading | login | connecting | reconnecting | open | closed | error
  const scale = ['remote', 'fit', 'actual'].includes(prefs.scale) ? prefs.scale : 'remote';
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const qualityChoice = prefs.quality || 'auto';
  const layout = prefs.layout || readVncLayout();
  const prefsRef = useRef({ qualityChoice, layout });
  prefsRef.current = { qualityChoice, layout };
  const [effectiveQuality, setEffectiveQuality] = useState('');
  const [remoteClipboard, setRemoteClipboard] = useState('');
  const [attempt, setAttempt] = useState(0);
  const attemptRef = useRef(0);
  const retryTimer = useRef(null);
  const resumeRef = useRef('');
  const userClosedRef = useRef(false);
  const applyViewRef = useRef(null);
  const touchInputRef = useRef(null);
  const latency = useLatency(phase === 'open');
  const [message, setMessage] = useState('');
  const [connectKey, setConnectKey] = useState(0);
  const credentialsRef = useRef(null);
  const elementRef = useRef(null);
  const [typing, setTyping] = useState(false);
  const [pasteMenu, setPasteMenu] = useState(null); // null or { top, left }
  const openPasteMenu = (event) => {
    if (pasteMenu) { setPasteMenu(null); return; }
    // Fixed position from the button group, so a scrolling bar cannot clip it.
    const rect = event.currentTarget.closest('.rdp-paste-split').getBoundingClientRect();
    // 1.4.56: same distance below the bar as the recording notices (24 px
    // below the bar's action buttons).
    const actions = event.currentTarget.closest('.console-v2-topbar')?.querySelector('.console-v2-actions');
    const anchorBottom = actions ? actions.getBoundingClientRect().bottom : rect.bottom;
    setPasteMenu({ top: Math.round(anchorBottom + 24), left: Math.round(Math.max(8, Math.min(rect.left, window.innerWidth - 288))) });
  };
  useEffect(() => {
    if (!pasteMenu) return undefined;
    const close = (event) => { if (!event.target.closest?.('.rdp-paste-split, .rdp-paste-menu')) setPasteMenu(null); };
    const closeNow = () => setPasteMenu(null);
    document.addEventListener('pointerdown', close);
    window.addEventListener('resize', closeNow);
    return () => { document.removeEventListener('pointerdown', close); window.removeEventListener('resize', closeNow); };
  }, [pasteMenu]);
  const [clipNotice, setClipNotice] = useState('');
  // 1.4.41: saved login (stored as credential "Remote Desktop", editable under
  // Access & SSH). The password stays on the server.
  const [login, setLogin] = useState({ canSave: false, saved: null });
  const [saveCredentials, setSaveCredentials] = useState(false);
  const autoTriedRef = useRef(false);

  const startConnect = (creds, { retry = false } = {}) => {
    window.clearTimeout(retryTimer.current);
    if (!retry) { attemptRef.current = 0; setAttempt(0); }
    userClosedRef.current = false;
    credentialsRef.current = creds;
    setMessage('');
    setPhase(retry ? 'reconnecting' : 'connecting');
    setConnectKey((key) => key + 1);
  };
  // Reconnect with the login the portal keeps for this session (never stored in the browser).
  const reconnectWithResume = (options) => {
    if (resumeRef.current) startConnect({ resume: resumeRef.current }, options);
    else if (login.saved?.hasPassword) startConnect({ useSaved: true }, options);
    else { setPhase('login'); setMessage(''); }
  };

  useEffect(() => {
    let active = true;
    userApi.getRdpLogin(resourceId)
      .then((response) => {
        if (!active) return;
        const data = response.data || {};
        setLogin({ canSave: !!data.canSave, saved: data.saved || null });
        if (data.saved) {
          setForm((current) => ({ ...current, username: data.saved.username || current.username, domain: data.saved.domain || '' }));
          setSaveCredentials(true);
          // Saved login with password: connect right away (once).
          if (data.saved.hasPassword && !autoTriedRef.current) {
            autoTriedRef.current = true;
            startConnect({ useSaved: true });
            return;
          }
        }
        setPhase('login');
      })
      .catch(() => { if (active) setPhase('login'); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resourceId]);

  const submit = (event) => {
    event.preventDefault();
    if (!form.username.trim()) return;
    try { window.localStorage.setItem(storageKey, JSON.stringify({ username: form.username.trim(), domain: form.domain.trim() })); } catch (_) { /* storage unavailable */ }
    const creds = { ...form, save: login.canSave && saveCredentials };
    setForm((current) => ({ ...current, password: '' }));
    startConnect(creds);
  };

  useEffect(() => {
    if (!connectKey || !credentialsRef.current) return undefined;
    const container = containerRef.current;
    let disposed = false;
    let client = null;
    let keyboard = null;
    let resizeObserver = null;
    let resizeTimer = null;
    let fitFrame = 0;
    let lastClipboard = '';
    let opened = false;
    let failure = null; // { retry, login, text } from the last error
    let serverEnded = false; // the RDP side ended the session itself (logged off, disconnected in the VM)
    let lastSent = '';

    // 1.4.41: the remote screen uses the real device pixels of the window
    // (sharp on HiDPI) and is scaled to fill the area exactly.
    const pixelRatio = Math.min(Math.max(window.devicePixelRatio || 1, 1), 2);
    const remoteSize = () => {
      const even = (value) => Math.max(2, Math.round(value / 2) * 2);
      return {
        width: Math.min(even(Math.max(640, container.clientWidth || 1280) * pixelRatio), 7680),
        height: Math.min(even(Math.max(480, container.clientHeight || 720) * pixelRatio), 4320)
      };
    };
    const fit = () => {
      if (!client || !container) return;
      const display = client.getDisplay();
      const width = display.getWidth();
      const height = display.getHeight();
      if (!width || !height || !container.clientWidth) return;
      // 1:1 keeps the remote pixels, the other modes fill the area.
      const factor = scaleRef.current === 'actual' ? 1 : Math.min(container.clientWidth / width, container.clientHeight / height);
      display.scale(Math.max(factor, 0.05));
    };
    // One fit per frame while the window is dragged, the resolution follows once it rests.
    const scheduleFit = () => {
      if (fitFrame) return;
      fitFrame = window.requestAnimationFrame(() => { fitFrame = 0; fit(); });
    };
    const sendRemoteSize = () => {
      if (!client || !container.clientWidth || scaleRef.current !== 'remote') return;
      const size = remoteSize();
      const key = `${size.width}x${size.height}`;
      if (key === lastSent) return;
      lastSent = key;
      try { client.sendSize(size.width, size.height); } catch (_) { /* noop */ }
    };
    // 1.4.198: after the drop of a running session the portal reconnects on its own.
    const dropped = () => {
      if (disposed) return;
      if (serverEnded && !failure && !userClosedRef.current) {
        setMessage(zl('Die Sitzung wurde in der VM beendet.', 'The session was ended inside the VM.'));
        setPhase('closed');
        return;
      }
      const canRetry = (opened || attemptRef.current > 0) && !userClosedRef.current && (!failure || failure.retry)
        && attemptRef.current < RECONNECT_DELAYS.length && !!resumeRef.current;
      if (canRetry) {
        const delay = RECONNECT_DELAYS[attemptRef.current];
        attemptRef.current += 1;
        setAttempt(attemptRef.current);
        setPhase('reconnecting');
        retryTimer.current = window.setTimeout(() => { if (!disposed) startConnect({ resume: resumeRef.current }, { retry: true }); }, delay);
        return;
      }
      if (userClosedRef.current) { setPhase('closed'); return; }
      if (attemptRef.current > 0 && (!failure || failure.retry)) {
        setMessage(zl('Die Verbindung wurde unterbrochen und konnte nicht wiederhergestellt werden. Prüfe, ob die VM läuft und das Portal erreichbar ist.', 'The connection was lost and could not be restored. Check that the VM is running and the portal is reachable.'));
        setPhase('error');
        return;
      }
      if (failure) setMessage(failure.text);
      setPhase((current) => (current === 'error' ? current : (failure ? 'error' : 'closed')));
    };

    const syncClipboardToRemote = async () => {
      if (!client || document.visibilityState !== 'visible') return;
      try {
        const text = await navigator.clipboard.readText();
        if (!text || text === lastClipboard) return;
        lastClipboard = text;
        const stream = client.createClipboardStream('text/plain');
        const writer = new Guacamole.StringWriter(stream);
        writer.sendText(text);
        writer.sendEnd();
      } catch (_) { /* clipboard permission denied */ }
    };

    (async () => {
      try {
        const creds = credentialsRef.current;
        credentialsRef.current = null;
        // Quality profile: the chosen one, or from a quick measurement with "automatic".
        const choice = prefsRef.current.qualityChoice;
        const quality = resolveQuality(choice, choice === 'auto' ? await measureLatency() : null);
        if (disposed) return;
        const common = {
          quality,
          layout: prefsRef.current.layout,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Berlin'
        };
        const response = await userApi.openRdp(resourceId, creds.resume ? { resume: creds.resume, ...common } : creds.useSaved ? { useSaved: true, ...common } : {
          username: creds.username.trim(),
          password: creds.password,
          domain: creds.domain.trim(),
          save: !!creds.save,
          ...common
        });
        if (disposed) return;
        resumeRef.current = response.data?.resume || '';
        setEffectiveQuality(response.data?.quality || quality);
        if (response.data?.saved) {
          setLogin((current) => ({ ...current, saved: { username: creds.username.trim(), domain: creds.domain.trim(), hasPassword: true } }));
        }
        const { wsPath, token } = response.data || {};
        const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
        const tunnel = new Guacamole.WebSocketTunnel(`${protocol}://${window.location.host}${wsPath}`);
        tunnel.receiveTimeout = 30000;
        client = new Guacamole.Client(tunnel);
        clientRef.current = client;
        // 1.4.198: the client does not notice a tunnel that simply closes (portal restarted,
        // guacd gone) and would show a frozen picture. A session the VM ended on purpose
        // ("disconnect" from the server) is not reconnected.
        const forward = tunnel.oninstruction;
        tunnel.oninstruction = (opcode, args) => { if (opcode === 'disconnect') serverEnded = true; forward?.(opcode, args); };
        tunnel.onstatechange = (state) => {
          if (state === Guacamole.Tunnel.State.CLOSED && !disposed) { try { client.disconnect(); } catch (_) { /* noop */ } }
        };
        const display = client.getDisplay();
        const element = display.getElement();
        element.classList.add('rdp-display');
        elementRef.current = element;
        container.innerHTML = '';
        container.appendChild(element);

        // Mouse: the pointer image from the server becomes the native cursor.
        const mouse = new Guacamole.Mouse(element);
        const sendMouse = (event) => { client.sendMouseState(event.state, true); };
        mouse.onEach(['mousedown', 'mousemove', 'mouseup'], sendMouse);
        display.oncursor = (canvas, x, y) => { mouse.setCursor(canvas, x, y); };
        display.showCursor(false);
        display.onresize = () => scheduleFit();

        // Keyboard only while the remote screen has focus.
        element.tabIndex = 0;
        keyboard = new Guacamole.Keyboard(element);
        keyboard.onkeydown = (keysym) => { client.sendKeyEvent(1, keysym); return false; };
        keyboard.onkeyup = (keysym) => { client.sendKeyEvent(0, keysym); };
        element.addEventListener('mousedown', () => element.focus());
        element.addEventListener('focus', syncClipboardToRemote);
        window.addEventListener('focus', syncClipboardToRemote);

        client.onclipboard = (stream, mimetype) => {
          if (!/^text\//.test(mimetype)) return;
          const reader = new Guacamole.StringReader(stream);
          let data = '';
          reader.ontext = (text) => { data += text; };
          reader.onend = () => { lastClipboard = data; if (!disposed) setRemoteClipboard(data); navigator.clipboard?.writeText(data).catch(() => {}); };
        };

        client.onstatechange = (state) => {
          if (disposed) return;
          if (state === STATE.CONNECTED) {
            opened = true;
            attemptRef.current = 0;
            setAttempt(0);
            setPhase('open');
            fit();
            element.focus();
            onCaptureSourceReady?.({ kind: 'vnc', getCanvas: () => display.getDefaultLayer().getCanvas() });
          }
          if (state === STATE.DISCONNECTED) {
            onCaptureSourceReady?.(null);
            if (opened && attemptRef.current === 0) onConnectionClosed?.({ rebootRequested: false });
            dropped();
          }
        };
        client.onerror = (status) => {
          if (disposed) return;
          failure = rdpError(status);
          // Errors that another try cannot fix are shown at once; the others after the retries.
          if (!failure.retry || !opened) { setMessage(failure.text); setPhase('error'); }
          if (failure.login) resumeRef.current = '';
        };
        // guacd asks for credentials the server rejected or that are missing.
        client.onrequired = () => {
          if (disposed) return;
          failure = { retry: false, login: true, text: zl('Anmeldung fehlgeschlagen. Prüfe Benutzername, Passwort und Domäne.', 'Login failed. Check user name, password and domain.') };
          resumeRef.current = '';
          setMessage(failure.text);
          setPhase('error');
          try { client.disconnect(); } catch (_) { /* noop */ }
        };

        const { width, height } = remoteSize();
        const dpi = Math.round(96 * pixelRatio);
        lastSent = `${width}x${height}`;
        client.connect(`token=${encodeURIComponent(token)}&width=${width}&height=${height}&dpi=${dpi}`);
        onSessionCloserReady?.(() => { userClosedRef.current = true; try { client.disconnect(); } catch (_) { /* noop */ } });

        // Follow the window size: the picture is fitted every frame, Windows adapts its
        // resolution (display update) once the size rests.
        resizeObserver = new ResizeObserver(() => {
          scheduleFit();
          clearTimeout(resizeTimer);
          resizeTimer = setTimeout(sendRemoteSize, 300);
        });
        resizeObserver.observe(container);
        applyViewRef.current = () => { fit(); sendRemoteSize(); };
      } catch (err) {
        if (disposed) return;
        // An expired server-side login (409) needs the login form again.
        if (err?.response?.status === 409) { resumeRef.current = ''; setMessage(getErrorMessage(err, '')); setPhase('login'); return; }
        if (attemptRef.current > 0) { failure = null; dropped(); return; }
        setMessage(getErrorMessage(err, zl('Remote Desktop konnte nicht geöffnet werden.', 'Remote desktop could not be opened.')));
        setPhase('error');
      }
    })();

    return () => {
      disposed = true;
      clearTimeout(resizeTimer);
      window.clearTimeout(retryTimer.current);
      if (fitFrame) window.cancelAnimationFrame(fitFrame);
      applyViewRef.current = null;
      try { resizeObserver?.disconnect(); } catch (_) { /* noop */ }
      window.removeEventListener('focus', syncClipboardToRemote);
      try { keyboard?.reset(); } catch (_) { /* noop */ }
      try { client?.disconnect(); } catch (_) { /* noop */ }
      clientRef.current = null;
      onCaptureSourceReady?.(null);
      onSessionCloserReady?.(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connectKey]);

  // Scaling changes apply to the running session.
  useEffect(() => { applyViewRef.current?.(); }, [scale]);
  // The portal forgets the kept login when the console is left.
  useEffect(() => () => { if (resumeRef.current) userApi.forgetRdp(resourceId, resumeRef.current).catch(() => {}); }, [resourceId]);

  const runCombo = (combo) => {
    const client = clientRef.current;
    if (!client) return;
    sendCombo(combo, (key, down) => client.sendKeyEvent(down ? 1 : 0, key.keysym));
    elementRef.current?.focus();
  };
  const disconnect = () => {
    userClosedRef.current = true;
    window.clearTimeout(retryTimer.current);
    try { clientRef.current?.disconnect(); } catch (_) { /* noop */ }
    if (resumeRef.current) { userApi.forgetRdp(resourceId, resumeRef.current).catch(() => {}); resumeRef.current = ''; }
    setMessage('');
    setPhase('closed');
  };
  // Quality and keyboard layout are part of the RDP login: a change reconnects the session.
  const changeQuality = (next) => {
    onPrefsChange?.({ quality: next });
    prefsRef.current = { ...prefsRef.current, qualityChoice: next };
    if (phase === 'open') reconnectWithResume();
  };
  const changeLayout = (next) => {
    storeVncLayout(next);
    onPrefsChange?.({ layout: next });
    prefsRef.current = { ...prefsRef.current, layout: next };
    if (phase === 'open') reconnectWithResume();
  };

  // 1.4.42: paste from the local clipboard and type text as key presses.
  const sendRemoteClipboard = (client, text) => {
    const stream = client.createClipboardStream('text/plain');
    const writer = new Guacamole.StringWriter(stream);
    writer.sendText(text);
    writer.sendEnd();
  };
  const readLocalClipboard = async () => {
    try { return await navigator.clipboard.readText(); } catch (_) {
      setClipNotice(zl('Zwischenablage nicht lesbar. Bitte Browser-Berechtigung erlauben.', 'Clipboard not readable. Please allow the browser permission.'));
      return null;
    }
  };
  const pasteClipboard = async () => {
    const client = clientRef.current;
    if (!client) return;
    const text = await readLocalClipboard();
    if (!text) return;
    sendRemoteClipboard(client, text);
    elementRef.current?.focus();
    // Let the remote clipboard update, then press Ctrl+V in the focused app.
    window.setTimeout(() => {
      client.sendKeyEvent(1, 0xffe3); client.sendKeyEvent(1, 0x76);
      client.sendKeyEvent(0, 0x76); client.sendKeyEvent(0, 0xffe3);
    }, 250);
  };
  const typeText = async (text, { refocus = true } = {}) => {
    const client = clientRef.current;
    if (!client || !text) return;
    setTyping(true);
    if (refocus) elementRef.current?.focus();
    try {
      for (const char of Array.from(String(text).replace(/\r\n?/g, '\n'))) {
        const keysym = keysymFor(char);
        client.sendKeyEvent(1, keysym);
        client.sendKeyEvent(0, keysym);
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => setTimeout(resolve, 12));
      }
    } finally { setTyping(false); }
  };
  const typeClipboard = async () => {
    const text = await readLocalClipboard();
    if (text) await typeText(text);
  };
  const typeTextRef = useRef(typeText);
  typeTextRef.current = typeText;
  useEffect(() => {
    if (phase !== 'open') { onTyperReady?.(null); return undefined; }
    onTyperReady?.((text) => typeTextRef.current(text));
    return () => onTyperReady?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase]);
  useEffect(() => {
    if (!clipNotice) return undefined;
    const timer = window.setTimeout(() => setClipNotice(''), 5000);
    return () => window.clearTimeout(timer);
  }, [clipNotice]);

  const statusLabel = {
    loading: zl('Remote Desktop', 'Remote desktop'),
    login: zl('Remote Desktop', 'Remote desktop'),
    connecting: zl('Verbinden…', 'Connecting…'),
    reconnecting: zl('Verbindet neu…', 'Reconnecting…'),
    open: zl('Verbunden (RDP)', 'Connected (RDP)'),
    closed: zl('Getrennt', 'Disconnected'),
    error: zl('Fehler', 'Error')
  }[phase];

  const toolbar = (
    <div className={`terminal-toolbar ${toolbarTarget ? 'terminal-toolbar-external' : ''}`}>
      <ConsoleStatus state={phase === 'open' ? 'open' : (phase === 'error' || phase === 'closed') ? 'error' : 'connecting'} label={statusLabel} latency={latency} />
      <div className="terminal-toolbar-actions">
        {phase === 'open' ? (
          <>
            {/* 1.4.46: one paste button; typing as key presses is in its menu. */}
            <span className={`rdp-paste-split ${pasteMenu ? 'is-open' : ''}`}>
              <button type="button" className="btn-secondary btn-small rdp-paste-main" onClick={pasteClipboard} disabled={typing} title={zl('Zwischenablage in die VM einfügen (wie Strg+V)', 'Paste the clipboard into the VM (like Ctrl+V)')}>{typing ? zl('Tippt…', 'Typing…') : zl('Einfügen', 'Paste')}</button>
              <button type="button" className="btn-secondary btn-small rdp-paste-more" onClick={openPasteMenu} aria-expanded={!!pasteMenu} aria-label={zl('Weitere Einfügeoptionen', 'More paste options')} title={zl('Weitere Einfügeoptionen', 'More paste options')}>
                <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
              </button>
              {pasteMenu ? createPortal((
                <span className="rdp-paste-menu" role="menu" style={{ top: pasteMenu.top, left: pasteMenu.left }}>
                  <button type="button" role="menuitem" onClick={() => { setPasteMenu(null); typeClipboard(); }}>
                    <strong>{zl('Als Tastendrücke tippen', 'Type as key presses')}</strong>
                    <small>{zl('Für Anmeldefenster und Dialoge, in denen Einfügen nicht geht.', 'For login screens and dialogs where paste does not work.')}</small>
                  </button>
                </span>
              ), document.body) : null}
            </span>
            <ConsoleTools
              kind="rdp"
              onCombo={runCombo}
              scale={scale}
              scaleChoices={['remote', 'fit', 'actual']}
              onScale={(next) => onPrefsChange?.({ scale: next })}
              quality={qualityChoice}
              effectiveQuality={effectiveQuality}
              onQuality={changeQuality}
              qualityNote={zl('Eine Änderung verbindet die Sitzung kurz neu. Offene Programme bleiben erhalten.', 'A change briefly reconnects the session. Open programs are kept.')}
              layout={layout}
              onLayout={changeLayout}
              remoteClipboard={remoteClipboard}
              onSendClipboard={(text) => { const client = clientRef.current; if (client) { sendRemoteClipboard(client, text); setClipNotice(zl('Text liegt in der Zwischenablage der VM. Dort mit Strg+V einfügen.', 'The text is in the VM clipboard. Paste it there with Ctrl+V.')); elementRef.current?.focus(); } }}
              onTypeText={(text) => typeText(text)}
              typing={typing}
              onKeyboard={() => touchInputRef.current?.focus()}
              onDisconnect={disconnect}
            />
          </>
        ) : null}
        {onUseVnc ? <button type="button" className="btn-secondary btn-small" onClick={onUseVnc} title={zl('Zur grafischen Konsole (VNC) wechseln', 'Switch to the graphical console (VNC)')}>VNC</button> : null}
      </div>
    </div>
  );

  return (
    <div className={`terminal-wrapper terminal-wrapper-fullscreen vnc-wrapper rdp-wrapper ${toolbarTarget ? 'terminal-wrapper-external-toolbar' : ''}`}>
      {toolbarTarget ? createPortal(toolbar, toolbarTarget) : toolbar}
      <div ref={containerRef} className={`vnc-container rdp-container ${scale === 'actual' ? 'is-actual' : 'is-scaled'}`} hidden={phase === 'login' || phase === 'loading'} />
      <TouchKeyboardInput
        inputRef={touchInputRef}
        onText={(text) => typeTextRef.current(text, { refocus: false })}
        onKey={(keysym) => { const client = clientRef.current; if (client) { client.sendKeyEvent(1, keysym); client.sendKeyEvent(0, keysym); } }}
      />
      {phase === 'connecting' || phase === 'reconnecting' ? (
        <div className="console-overlay" role="status">
          <div className="console-overlay-state">
            <span className="spinner" aria-hidden="true" />
            <strong>{phase === 'reconnecting' ? zl('Verbindung unterbrochen', 'Connection lost') : zl('Remote Desktop wird verbunden', 'Connecting to the remote desktop')}</strong>
            {phase === 'reconnecting' && attempt ? <span>{zl(`Neuer Versuch ${attempt} von ${RECONNECT_DELAYS.length}`, `Attempt ${attempt} of ${RECONNECT_DELAYS.length}`)}</span> : null}
          </div>
        </div>
      ) : null}
      {clipNotice ? <div className="rdp-clip-notice" role="status">{clipNotice}</div> : null}
      {phase === 'loading' ? <div className="console-mode-checking"><span className="spinner" aria-hidden="true" /></div> : null}
      {phase === 'login' || phase === 'error' || phase === 'closed' ? (
        <div className="rdp-login">
          <form className="rdp-login-card" onSubmit={submit}>
            <h2>{zl('Remote Desktop', 'Remote desktop')}</h2>
            <p className="muted">{login.saved
              ? zl('Gespeicherte Anmeldung. Passwort leer lassen, um das gespeicherte zu verwenden.', 'Saved login. Leave the password empty to use the stored one.')
              : zl('Anmeldung mit dem Benutzer der VM, z. B. dem Windows-Konto.', 'Log in with the VM user, e.g. the Windows account.')}</p>
            {message ? <div className="alert alert-danger">{message}</div> : null}
            <label className="form-group"><span>{zl('Benutzername', 'User name')}</span><input value={form.username} onChange={(event) => setForm((current) => ({ ...current, username: event.target.value }))} autoComplete="username" required autoFocus /></label>
            <label className="form-group"><span>{zl('Passwort', 'Password')}</span><input type="password" value={form.password} onChange={(event) => setForm((current) => ({ ...current, password: event.target.value }))} autoComplete="current-password" placeholder={login.saved?.hasPassword ? zl('Gespeichert', 'Saved') : ''} /></label>
            <label className="form-group"><span>{zl('Domäne (optional)', 'Domain (optional)')}</span><input value={form.domain} onChange={(event) => setForm((current) => ({ ...current, domain: event.target.value }))} /></label>
            {login.canSave ? (
              <div className="cluster-toggle-card rdp-save-toggle">
                <div><strong>{zl('Anmeldedaten speichern', 'Save credentials')}</strong><span>{zl('Unter Zugriff & SSH bei den Anmeldedaten. Änderungen dort gelten auch hier.', 'Stored under Access & SSH credentials. Changes there apply here too.')}</span></div>
                <button type="button" className={`toggle-clean ${saveCredentials ? 'active' : ''}`} onClick={() => setSaveCredentials((value) => !value)} aria-pressed={saveCredentials} aria-label={zl('Anmeldedaten speichern', 'Save credentials')}><span /></button>
              </div>
            ) : null}
            <div className="form-actions">
              {onUseVnc ? <button type="button" className="btn-secondary" onClick={onUseVnc}>{zl('Grafische Konsole', 'Graphical console')}</button> : null}
              {phase !== 'login' && resumeRef.current ? <button type="button" className="btn-secondary" onClick={() => reconnectWithResume()}>{zl('Wie zuvor verbinden', 'Connect as before')}</button> : null}
              <button type="submit" className="btn-primary">{zl('Verbinden', 'Connect')}</button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
