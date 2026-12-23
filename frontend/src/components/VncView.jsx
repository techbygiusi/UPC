import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import RFB from '@novnc/novnc/core/rfb';
import { userApi, getErrorMessage } from '../services/api';
import { readStoredLanguage } from './LanguageSwitch';
import { keyForChar, readVncLayout, storeVncLayout } from '../services/vncKeymaps';
import ConsoleTools, { ConsoleStatus, TouchKeyboardInput } from './ConsoleTools';
import { RECONNECT_DELAYS, VNC_QUALITY, sendCombo, steadyQuality, useLatency } from '../services/consoleSession';

// 1.3.166: graphical web console for VMs (Proxmox VNC through the portal's
// one-time WebSocket proxy, rendered with noVNC). No terminal, no RDP client.
const zl = (de, en) => (readStoredLanguage() === 'de' ? de : en);

// 1.4.29: text is typed as physical keys in the keyboard layout of the VM
// (see vncKeymaps) – the guest's layout turns them into characters.
// 1.4.198: shared tools (keys, clipboard, view, quality), automatic reconnect
// after short drops, centred states, settings from the account (`prefs`).
export default function VncView({ resourceId, toolbarTarget = null, prefs = {}, onPrefsChange, onConnectionClosed, onSessionCloserReady, onCaptureSourceReady, onTyperReady, onUseRdp }) {
  const containerRef = useRef(null);
  const rfbRef = useRef(null);
  const touchInputRef = useRef(null);
  const [status, setStatus] = useState('connecting'); // connecting | open | reconnecting | closed | error
  const [message, setMessage] = useState('');
  const [notice, setNotice] = useState('');
  const [reconnectKey, setReconnectKey] = useState(0);
  const [typing, setTyping] = useState(false);
  const [remoteClipboard, setRemoteClipboard] = useState('');
  const [attempt, setAttempt] = useState(0);
  const attemptRef = useRef(0);
  const retryTimer = useRef(null);
  const userClosedRef = useRef(false);

  const scale = ['fit', 'actual', 'remote'].includes(prefs.scale) ? prefs.scale : 'fit';
  const qualityChoice = prefs.quality || 'auto';
  const layout = prefs.layout || readVncLayout();
  const latency = useLatency(status === 'open');
  const qualityRef = useRef('');
  const effectiveQuality = steadyQuality(qualityRef.current, qualityChoice, latency);
  qualityRef.current = effectiveQuality;

  const reconnectNow = () => {
    window.clearTimeout(retryTimer.current);
    attemptRef.current = 0;
    setAttempt(0);
    userClosedRef.current = false;
    setReconnectKey((key) => key + 1);
  };

  useEffect(() => {
    let disposed = false;
    let rfb = null;
    let opened = false;
    let ended = false; // noVNC logs an error when a finished session is disconnected again
    setStatus(attemptRef.current > 0 ? 'reconnecting' : 'connecting');
    setMessage('');

    // 1.4.198: a drop of a running session is retried a few times on its own.
    const dropped = (reason) => {
      if (disposed) return;
      if (attemptRef.current < RECONNECT_DELAYS.length && (opened || attemptRef.current > 0)) {
        const delay = RECONNECT_DELAYS[attemptRef.current];
        attemptRef.current += 1;
        setAttempt(attemptRef.current);
        setStatus('reconnecting');
        retryTimer.current = window.setTimeout(() => { if (!disposed) setReconnectKey((key) => key + 1); }, delay);
        return;
      }
      setStatus('error');
      setMessage(attemptRef.current > 0
        ? zl('Die Verbindung wurde unterbrochen und konnte nicht wiederhergestellt werden. Prüfe, ob die VM läuft und das Portal erreichbar ist.', 'The connection was lost and could not be restored. Check that the VM is running and the portal is reachable.')
        : reason);
    };

    (async () => {
      try {
        const response = await userApi.openConsole(resourceId);
        if (disposed) return;
        const { wsPath, password } = response.data || {};
        if (!wsPath) throw new Error(zl('Keine Konsolensitzung erhalten.', 'No console session received.'));
        const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
        rfb = new RFB(containerRef.current, `${protocol}://${window.location.host}${wsPath}`, {
          credentials: { password: password || '' },
          wsProtocols: ['binary']
        });
        rfbRef.current = rfb;
        rfb.scaleViewport = true;
        rfb.resizeSession = false;
        rfb.background = getComputedStyle(document.body).getPropertyValue('--term-bg').trim() || 'black'; // 1.5.130: terminal background of the theme beside the VM picture
        rfb.focusOnClick = true;
        // 1.4.1: smoother mouse. A local dot cursor gives instant feedback when
        // the guest draws its own cursor (std VGA, Windows).
        rfb.showDotCursor = true;
        const level = VNC_QUALITY[qualityRef.current] || VNC_QUALITY.balanced;
        rfb.qualityLevel = level.quality;
        rfb.compressionLevel = level.compression;
        rfb.addEventListener('connect', () => {
          if (disposed) return;
          opened = true;
          attemptRef.current = 0;
          setAttempt(0);
          setStatus('open');
          rfb.focus();
        });
        rfb.addEventListener('disconnect', (event) => {
          ended = true;
          if (disposed) return;
          const clean = !!event?.detail?.clean;
          if (userClosedRef.current) { setStatus('closed'); return; }
          if (opened && attemptRef.current === 0) onConnectionClosed?.({ rebootRequested: false });
          if (clean && !opened) { dropped(zl('Die Konsole hat die Verbindung beendet.', 'The console closed the connection.')); return; }
          dropped(zl('Verbindung unterbrochen', 'Connection lost'));
        });
        rfb.addEventListener('credentialsrequired', () => rfb.sendCredentials({ password: password || '' }));
        rfb.addEventListener('securityfailure', (event) => {
          if (disposed) return;
          attemptRef.current = RECONNECT_DELAYS.length; // a rejected login is not retried
          setStatus('error');
          setMessage(event?.detail?.reason || zl('Anmeldung an der Konsole fehlgeschlagen', 'Console authentication failed'));
        });
        // 1.4.198: text copied inside the VM (needs the VNC clipboard of the VM)
        rfb.addEventListener('clipboard', (event) => {
          const text = String(event?.detail?.text || '');
          if (!text || disposed) return;
          setRemoteClipboard(text);
          navigator.clipboard?.writeText?.(text).catch(() => {});
        });
        onSessionCloserReady?.(() => { if (!ended) { try { rfb.disconnect(); } catch (_) { /* noop */ } } });
        // 1.4.2: screenshots / recordings read the noVNC canvas.
        onCaptureSourceReady?.({ kind: 'vnc', getCanvas: () => containerRef.current?.querySelector('canvas') || null });
      } catch (err) {
        if (disposed) return;
        dropped(getErrorMessage(err, zl('Konsole konnte nicht geöffnet werden.', 'The console could not be opened.')));
      }
    })();
    return () => {
      disposed = true;
      window.clearTimeout(retryTimer.current);
      if (!ended) { try { rfb?.disconnect(); } catch (_) { /* noop */ } }
      rfbRef.current = null;
      onCaptureSourceReady?.(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resourceId, reconnectKey]);

  // Scaling: fit to the window, 1:1, or let the VM follow the window size.
  useEffect(() => {
    const rfb = rfbRef.current;
    if (!rfb) return;
    try {
      rfb.resizeSession = scale === 'remote';
      rfb.scaleViewport = scale !== 'actual';
      rfb.clipViewport = false;
    } catch (_) { /* disconnected */ }
  }, [scale, status]);

  // Quality follows the choice, or the measured connection with "automatic".
  useEffect(() => {
    const rfb = rfbRef.current;
    if (!rfb || status !== 'open') return;
    const level = VNC_QUALITY[effectiveQuality] || VNC_QUALITY.balanced;
    try {
      if (rfb.qualityLevel !== level.quality) rfb.qualityLevel = level.quality;
      if (rfb.compressionLevel !== level.compression) rfb.compressionLevel = level.compression;
    } catch (_) { /* disconnected */ }
  }, [effectiveQuality, status]);

  const pressKey = (keysym, code, down) => { try { rfbRef.current?.sendKey(keysym, code, down); } catch (_) { /* disconnected */ } };
  const runCombo = (combo) => {
    const rfb = rfbRef.current;
    if (!rfb) return;
    if (combo.id === 'cad') { try { rfb.sendCtrlAltDel(); } catch (_) { /* noop */ } }
    else sendCombo(combo, (key, down) => pressKey(key.keysym, key.code, down));
    rfb.focus();
  };

  // Types text as key presses (works everywhere, also in login screens).
  const typeText = async (text, { refocus = true } = {}) => {
    const rfb = rfbRef.current;
    if (!rfb || !text) return false;
    setTyping(true);
    let skipped = 0;
    try {
      for (const char of String(text).slice(0, 2000)) {
        const key = keyForChar(char, layout);
        if (!key) { if (char !== '\r') skipped += 1; continue; }
        if (key.shift) pressKey(0xffe1, 'ShiftLeft', true);
        if (key.altgr) pressKey(0xfe03, 'AltRight', true);
        pressKey(key.keysym, key.code, true);
        pressKey(key.keysym, key.code, false);
        if (key.altgr) pressKey(0xfe03, 'AltRight', false);
        if (key.shift) pressKey(0xffe1, 'ShiftLeft', false);
        // A short pause keeps slow installers from dropping keys.
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => setTimeout(resolve, 14));
      }
      if (skipped) setNotice(zl(`${skipped} Zeichen gibt es im gewählten Tastaturlayout nicht, sie wurden ausgelassen.`, `${skipped} characters do not exist in the selected keyboard layout and were skipped.`));
      return true;
    } finally {
      setTyping(false);
      if (refocus) rfb.focus();
    }
  };
  const typeTextRef = useRef(typeText);
  typeTextRef.current = typeText;

  // 1.4.6: the console page can type values (e.g. network settings) into the VM.
  useEffect(() => {
    if (status !== 'open') { onTyperReady?.(null); return undefined; }
    onTyperReady?.((text) => typeTextRef.current(text));
    return () => onTyperReady?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(''), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // Types the clipboard text as key presses (for passwords, commands, URLs).
  const typeClipboard = async () => {
    if (!rfbRef.current) return;
    let text = '';
    try { text = await navigator.clipboard.readText(); } catch (_) {
      setNotice(zl('Zwischenablage nicht lesbar. Erlaube den Zugriff im Browser oder nutze das Feld unter Zwischenablage.', 'Clipboard not readable. Allow access in the browser or use the field under Clipboard.'));
      return;
    }
    await typeText(text);
  };

  const sendClipboard = (text) => {
    try { rfbRef.current?.clipboardPasteFrom(String(text)); } catch (_) { /* noop */ }
    setNotice(zl('Text an die Zwischenablage der VM gesendet. Klappt das Einfügen dort nicht, nutze „Als Tasten tippen“.', 'Text sent to the VM clipboard. If pasting there does not work, use “Type as keys”.'));
    rfbRef.current?.focus();
  };

  const disconnect = () => {
    userClosedRef.current = true;
    window.clearTimeout(retryTimer.current);
    try { rfbRef.current?.disconnect(); } catch (_) { /* noop */ }
    rfbRef.current = null;
    setStatus('closed');
  };

  const changeLayout = (next) => { storeVncLayout(next); onPrefsChange?.({ layout: next }); };

  const statusLabel = {
    connecting: zl('Verbinden…', 'Connecting…'),
    reconnecting: zl('Verbindet neu…', 'Reconnecting…'),
    open: zl('Verbunden (VNC)', 'Connected (VNC)'),
    closed: zl('Getrennt', 'Disconnected'),
    error: zl('Fehler', 'Error')
  }[status];

  const toolbar = (
    <div className={`terminal-toolbar ${toolbarTarget ? 'terminal-toolbar-external' : ''}`}>
      <ConsoleStatus state={status === 'reconnecting' ? 'connecting' : status} label={statusLabel} latency={latency} />
      <div className="terminal-toolbar-actions">
        {status === 'open' ? (
          <>
            <button type="button" className="btn-secondary btn-small" onClick={typeClipboard} disabled={typing} title={zl('Text aus der Zwischenablage in die VM tippen', 'Type the clipboard text into the VM')}>
              {typing ? zl('Tippt…', 'Typing…') : zl('Einfügen', 'Paste')}
            </button>
            <ConsoleTools
              kind="vnc"
              onCombo={runCombo}
              scale={scale}
              scaleChoices={['fit', 'actual', 'remote']}
              onScale={(next) => onPrefsChange?.({ scale: next })}
              quality={qualityChoice}
              effectiveQuality={effectiveQuality}
              onQuality={(next) => onPrefsChange?.({ quality: next })}
              qualityNote={zl('Wirkt sofort. Automatisch richtet sich nach der gemessenen Antwortzeit.', 'Takes effect at once. Automatic follows the measured response time.')}
              layout={layout}
              onLayout={changeLayout}
              remoteClipboard={remoteClipboard}
              onSendClipboard={sendClipboard}
              onTypeText={(text) => typeText(text)}
              typing={typing}
              onKeyboard={() => touchInputRef.current?.focus()}
              onDisconnect={disconnect}
            />
          </>
        ) : null}
        {onUseRdp ? <button type="button" className="btn-secondary btn-small" onClick={onUseRdp} title={zl('Flüssigere Sitzung über Remote Desktop (RDP)', 'Smoother session via remote desktop (RDP)')}>RDP</button> : null}
      </div>
    </div>
  );

  return (
    <div className={`terminal-wrapper terminal-wrapper-fullscreen vnc-wrapper ${toolbarTarget ? 'terminal-wrapper-external-toolbar' : ''}`}>
      {toolbarTarget ? createPortal(toolbar, toolbarTarget) : toolbar}
      <div ref={containerRef} className={`vnc-container ${scale !== 'actual' ? 'is-scaled' : ''}`} />
      <TouchKeyboardInput
        inputRef={touchInputRef}
        onText={(text) => typeTextRef.current(text, { refocus: false })}
        onKey={(keysym, code) => { pressKey(keysym, code, true); pressKey(keysym, code, false); }}
      />
      {notice ? <div className="rdp-clip-notice" role="status">{notice}</div> : null}
      {status === 'connecting' || status === 'reconnecting' ? (
        <div className="console-overlay" role="status">
          <div className="console-overlay-state">
            <span className="spinner" aria-hidden="true" />
            <strong>{status === 'reconnecting' ? zl('Verbindung unterbrochen', 'Connection lost') : zl('Konsole wird verbunden', 'Connecting to the console')}</strong>
            {status === 'reconnecting' ? <span>{zl(`Neuer Versuch ${attempt} von ${RECONNECT_DELAYS.length}`, `Attempt ${attempt} of ${RECONNECT_DELAYS.length}`)}</span> : null}
          </div>
        </div>
      ) : null}
      {status === 'closed' || status === 'error' ? (
        <div className="console-overlay">
          <div className="console-overlay-card" role={status === 'error' ? 'alert' : 'status'}>
            <h2>{status === 'error' ? zl('Konsole nicht verbunden', 'Console not connected') : zl('Verbindung getrennt', 'Disconnected')}</h2>
            <p>{status === 'error'
              ? (message || zl('Die Konsole konnte nicht geöffnet werden.', 'The console could not be opened.'))
              : zl('Die VM läuft weiter. Du kannst dich jederzeit wieder verbinden.', 'The VM keeps running. You can reconnect at any time.')}</p>
            <div className="form-actions">
              {onUseRdp ? <button type="button" className="btn-secondary" onClick={onUseRdp}>{zl('Remote Desktop nutzen', 'Use remote desktop')}</button> : null}
              <button type="button" className="btn-primary" onClick={reconnectNow}>{zl('Neu verbinden', 'Reconnect')}</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
