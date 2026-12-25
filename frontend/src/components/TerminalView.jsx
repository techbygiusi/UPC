import { terminalTheme, terminalFont } from '../themes/terminalTheme';
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { userApi, getErrorMessage } from '../services/api';
import { readStoredLanguage } from './LanguageSwitch';
import { translatePortalText } from '../i18n';

function zl(de, en) {
  return readStoredLanguage() === 'de' ? de : en;
}

function terminalText(value) {
  return translatePortalText(value, readStoredLanguage());
}

// 1.5.61: terminal colours from the neon design kit (was Nord).
// 1.5.130: only used when the tokens cannot be read; the colours come from --term-* (themes/terminalTheme.js).
const NORD_TERMINAL_BASE = Object.freeze({
  background: '#070909', // theme-fest: Ersatz, falls die Tokens fehlen
  foreground: '#c3cdc9', // theme-fest: Ersatz, falls die Tokens fehlen
  black: '#222a2c', // theme-fest: Ersatz, falls die Tokens fehlen
  red: '#ff6bb5', // theme-fest: Ersatz, falls die Tokens fehlen
  green: '#c5ff3a', // theme-fest: Ersatz, falls die Tokens fehlen
  yellow: '#ffe500', // theme-fest: Ersatz, falls die Tokens fehlen
  blue: '#46e0ff', // theme-fest: Ersatz, falls die Tokens fehlen
  magenta: '#d08bff', // theme-fest: Ersatz, falls die Tokens fehlen
  cyan: '#46e0ff', // theme-fest: Ersatz, falls die Tokens fehlen
  white: '#c3cdc9', // theme-fest: Ersatz, falls die Tokens fehlen
  brightBlack: '#56676a', // theme-fest: Ersatz, falls die Tokens fehlen
  brightRed: '#ff8cc6', // theme-fest: Ersatz, falls die Tokens fehlen
  brightGreen: '#d8ff7a', // theme-fest: Ersatz, falls die Tokens fehlen
  brightYellow: '#fff16b', // theme-fest: Ersatz, falls die Tokens fehlen
  brightBlue: '#8beeff', // theme-fest: Ersatz, falls die Tokens fehlen
  brightMagenta: '#e2b3ff', // theme-fest: Ersatz, falls die Tokens fehlen
  brightCyan: '#8beeff', // theme-fest: Ersatz, falls die Tokens fehlen
  brightWhite: '#f0f5ee', // theme-fest: Ersatz, falls die Tokens fehlen
  cursor: '#c5ff3a', // theme-fest: Ersatz, falls die Tokens fehlen
  cursorAccent: '#070909', // theme-fest: Ersatz, falls die Tokens fehlen
  selectionBackground: 'rgba(197, 255, 58, 0.28)', // theme-fest: Ersatz, falls die Tokens fehlen
  selectionInactiveBackground: 'rgba(197, 255, 58, 0.14)' // theme-fest: Ersatz, falls die Tokens fehlen
});

// Keys that phone keyboards do not offer; shown below the terminal on small/touch screens.
const MOBILE_KEYS = [
  { label: 'Esc', send: '\x1b' },
  { label: 'Tab', send: '\t' },
  { label: 'Ctrl', ctrl: true },
  { label: 'Ctrl+C', send: '\x03' },
  { label: '↑', send: '\x1b[A' },
  { label: '↓', send: '\x1b[B' },
  { label: '←', send: '\x1b[D' },
  { label: '→', send: '\x1b[C' },
  { label: '|', send: '|' },
  { label: '/', send: '/' },
  { label: '-', send: '-' },
  { label: '~', send: '~' }
];

// 1.5.128: colours follow the active theme (themes/terminalTheme.js); Neon keeps the kit palette.
function getTerminalTheme() {
  return terminalTheme(NORD_TERMINAL_BASE);
}

export default function TerminalView({ resourceId, resourceName, fullscreen = false, onRebootDetected, onConnectionClosed, toolbarTarget = null, onSessionCloserReady, onCaptureSourceReady }) {
  const containerRef = useRef(null);
  const [status, setStatus] = useState('connecting');
  const [message, setMessage] = useState('');
  const [reconnectKey, setReconnectKey] = useState(0);
  const [canPasteUserPassword, setCanPasteUserPassword] = useState(false);
  const [passwordPasteState, setPasswordPasteState] = useState('idle');
  const consoleControlRef = useRef(null);
  const consoleInputRef = useRef(null);
  const ctrlActiveRef = useRef(false);
  const [ctrlActive, setCtrlActive] = useState(false);
  // 1.3.133: terminal-only zoom (font size), independent of the browser zoom.
  const readZoom = () => { try { return Math.max(-6, Math.min(12, Number(localStorage.getItem('portal-terminal-zoom') || 0) || 0)); } catch (_) { return 0; } };
  const zoomRef = useRef(readZoom());
  const zoomApplyRef = useRef(null);
  const [zoom, setZoom] = useState(zoomRef.current);
  const changeZoom = (step) => {
    const next = step === 0 ? 0 : Math.max(-6, Math.min(12, zoomRef.current + step));
    zoomRef.current = next;
    setZoom(next);
    try { localStorage.setItem('portal-terminal-zoom', String(next)); } catch (_) { /* private mode */ }
    zoomApplyRef.current?.();
  };

  useEffect(() => {
    let disposed = false;
    let ws = null;
    let pingTimer = null;
    let selectionCopyTimer = null;
    let selectionDisposable = null;
    let pasteTarget = null;
    let onPaste = null;
    let onContextMenu = null;
    let lastCopiedSelection = '';
    let promptStabilized = false;
    let wakeAttempted = false;
    let commandBuffer = '';
    let rebootCommandAt = 0;
    const autoLoginWakeTimers = [];
    setCanPasteUserPassword(false);
    setPasswordPasteState('idle');
    consoleControlRef.current = null;

    const getResponsiveFontSize = () => {
      if (!fullscreen) return 14;
      const width = containerRef.current?.clientWidth || window.innerWidth || 1200;
      const height = containerRef.current?.clientHeight || window.innerHeight || 720;
      const byWidth = width / 100 / 0.62;
      const byHeight = height / 34 / 1.25;
      const minimum = width < 600 ? 12 : 14;
      const base = Math.max(minimum, Math.min(22, Math.floor(Math.min(byWidth, byHeight))));
      return Math.max(8, Math.min(34, base + zoomRef.current));
    };

    const term = new Terminal({
      cursorBlink: true,
      fontSize: getResponsiveFontSize(),
      fontFamily: terminalFont('"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'),
      lineHeight: fullscreen ? 1.16 : 1,
      scrollback: 5000,
      theme: getTerminalTheme()
    });
    const onThemeApplied = () => { try { term.options.theme = getTerminalTheme(); term.options.fontFamily = terminalFont(term.options.fontFamily); } catch (_) { /* terminal gone */ } };
    window.addEventListener('upc-theme-change', onThemeApplied);
    const fit = new FitAddon();
    term.loadAddon(fit);
    const terminalHost = containerRef.current;
    term.open(terminalHost);
    fit.fit();
    // 1.5.61: the kit's mono font may load after the terminal opened; measure again then
    try { document.fonts?.load?.('14px "JetBrains Mono"').then(() => { if (disposed) return; try { term.options.fontFamily = term.options.fontFamily; fit.fit(); } catch (_) { /* noop */ } }).catch(() => {}); } catch (_) { /* noop */ }
    // 1.4.2: screenshots / recordings paint this terminal's buffer.
    onCaptureSourceReady?.({ kind: 'terminal', term });

    const updateTerminalFit = () => {
      if (disposed) return;
      try {
        const nextFontSize = getResponsiveFontSize();
        if (Math.abs((term.options.fontSize || 14) - nextFontSize) >= 1) {
          term.options.fontSize = nextFontSize;
        }
        fit.fit();
      } catch (_) { /* noop */ }
    };

    const sendResize = () => {
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(`1:${term.cols}:${term.rows}:`);
      }
    };

    const fitAndResize = () => {
      updateTerminalFit();
      sendResize();
    };

    const onWindowResize = () => fitAndResize();
    window.addEventListener('resize', onWindowResize);
    zoomApplyRef.current = () => { fitAndResize(); try { term.focus(); } catch (_) { /* noop */ } };
    // Ctrl/Cmd + plus/minus/0 and Ctrl + mouse wheel zoom only the terminal.
    const zoomStep = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
      const key = event.key;
      const code = event.code;
      let step = null;
      if (key === '+' || key === '=' || code === 'NumpadAdd') step = 1;
      else if (key === '-' || key === '_' || code === 'NumpadSubtract') step = -1;
      else if (key === '0' || code === 'Numpad0') step = 0;
      if (step === null) return;
      event.preventDefault();
      event.stopPropagation();
      changeZoom(step);
    };
    const zoomWheel = (event) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      changeZoom(event.deltaY < 0 ? 1 : -1);
    };
    window.addEventListener('keydown', zoomStep, true);
    terminalHost?.addEventListener('wheel', zoomWheel, { passive: false });

    let resizeObserver = null;
    if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
      resizeObserver = new ResizeObserver(() => fitAndResize());
      resizeObserver.observe(containerRef.current);
    }

    (async () => {
      try {
        // 1.5.153: "?game=1" (Game Console in the app menu) – the portal types the
        // console command of the app after the login.
        let gameConsoleWanted = false;
        try { gameConsoleWanted = new URLSearchParams(window.location.search).get('game') === '1'; } catch (_) { gameConsoleWanted = false; }
        const res = await userApi.openConsole(resourceId, { gameConsole: gameConsoleWanted });
        if (disposed) return;

        const { wsPath, user, ticket, autoLogin, mode = 'proxmox', canPasteUserPassword: canPasteStoredPassword = false, gameConsole = false } = res.data;
        setCanPasteUserPassword(!!canPasteStoredPassword);
        const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
        ws = new WebSocket(`${protocol}://${window.location.host}${wsPath}`);
        ws.binaryType = 'arraybuffer';
        onSessionCloserReady?.(() => {
          try {
            if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
              ws.close(1000, 'portal-console-closed');
            }
          } catch (_) { /* noop */ }
        });

        const sendConsoleInput = (input) => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            const bytes = new TextEncoder().encode(input);
            ws.send(`0:${bytes.length}:${input}`);
          }
        };
        consoleInputRef.current = (input) => {
          sendConsoleInput(input);
          term.focus();
        };
        consoleControlRef.current = (command) => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(command);
            term.focus();
          }
        };

        // 1.4.197: the stored password never reaches the browser. The portal types it itself
        // when asked with the control frame "3:paste-user-password".
        const autoLoginPossible = mode !== 'ssh' && !!(autoLogin?.username && canPasteStoredPassword);
        const autoLoginState = {
          enabled: autoLoginPossible,
          username: autoLogin?.username || 'root',
          buffer: '',
          sentUsername: false,
          sentSecret: false,
          suppressTerminalReplies: autoLoginPossible
        };
        const stripAnsi = (value) => String(value || '')
          .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '')
          .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
          .replace(/\x1b[@-_]/g, '');
        const normalizeConsoleText = (value) => stripAnsi(value)
          .replace(/\r/g, '\n')
          .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');
        const stripTerminalStatusReplies = (value) => String(value || '')
          .replace(/\x1b\[(?:\?|>|!)*[0-9;]*R/g, '')
          .replace(/\x1b\[(?:\?|>|!)*[0-9;]*[cn]/g, '');
        const readVisibleTerminalTail = () => {
          try {
            const active = term.buffer.active;
            const cursorLine = active.baseY + active.cursorY;
            const firstLine = Math.max(0, cursorLine - 10);
            const lines = [];
            for (let index = firstLine; index <= cursorLine; index += 1) {
              const line = active.getLine(index);
              if (line) lines.push(line.translateToString(true));
            }
            return lines.join('\n');
          } catch (_) {
            return '';
          }
        };
        const readCurrentTerminalLine = () => {
          try {
            const active = term.buffer.active;
            const cursorLine = active.baseY + active.cursorY;
            return active.getLine(cursorLine)?.translateToString(true) || '';
          } catch (_) {
            return '';
          }
        };
        const cancelAutoLoginWakeTimers = () => {
          autoLoginWakeTimers.splice(0).forEach(timer => clearTimeout(timer));
        };
        const stabilizeInteractivePrompt = () => {
          if (promptStabilized) return true;
          const currentLine = stripAnsi(readCurrentTerminalLine()).trimEnd();
          if (!currentLine || currentLine.length > 180 || !/[#$]\s*$/.test(currentLine)) {
            return false;
          }

          promptStabilized = true;
          autoLoginState.enabled = false;
          autoLoginState.sentUsername = true;
          autoLoginState.sentSecret = true;
          autoLoginState.suppressTerminalReplies = false;
          cancelAutoLoginWakeTimers();

          // Keep only the active shell prompt. Proxmox can return an existing
          // terminal screen with blank rows or repeated prompts from an older
          // session; xterm.clear() promotes the current prompt to the first row
          // without sending another Enter key to the guest.
          try {
            term.clear();
            term.scrollToBottom();
          } catch (_) { /* noop */ }

          requestAnimationFrame(() => {
            fitAndResize();
            term.focus();
          });
          // 1.5.153: Game Console – the shell is ready, the portal types the app's command.
          if (gameConsole && ws && ws.readyState === WebSocket.OPEN) {
            setTimeout(() => { if (ws && ws.readyState === WebSocket.OPEN) ws.send('3:game-console'); }, 120);
          }
          return true;
        };
        const maybeSendAutoLogin = (chunk, replaceBuffer = false) => {
          if (!autoLoginState.enabled || autoLoginState.sentSecret) return;
          const normalized = normalizeConsoleText(chunk);
          autoLoginState.buffer = replaceBuffer
            ? normalized.slice(-2000)
            : (autoLoginState.buffer + normalized).slice(-2000);
          const visible = autoLoginState.buffer;
          if (!autoLoginState.sentUsername && /(?:^|\n)[^\n]{0,120}(?:login|username)\s*:\s*$/i.test(visible)) {
            autoLoginState.sentUsername = true;
            autoLoginState.buffer = '';
            // Clear the current getty input line before submitting the stored
            // username, regardless of whether the terminal had focus before.
            setTimeout(() => sendConsoleInput(`\x15${autoLoginState.username}\r`), 180);
            return;
          }
          if (autoLoginState.sentUsername && !autoLoginState.sentSecret && /(?:^|\n)[^\n]{0,120}password\s*:\s*$/i.test(visible)) {
            autoLoginState.sentSecret = true;
            autoLoginState.buffer = '';
            setTimeout(() => {
              // clear the input line, then let the portal type the stored password
              sendConsoleInput('\x15');
              if (ws && ws.readyState === WebSocket.OPEN) ws.send('3:paste-user-password');
              // Keep filtering xterm device-status replies briefly while the
              // login program validates the submitted password.
              setTimeout(() => { autoLoginState.suppressTerminalReplies = false; }, 1500);
            }, 180);
          }
        };
        const inspectRenderedPrompt = () => {
          if (stabilizeInteractivePrompt()) return;
          maybeSendAutoLogin(readVisibleTerminalTail(), true);
        };
        const wakeAutoLoginPrompt = () => {
          if (!autoLoginState.enabled || autoLoginState.sentUsername || disposed || promptStabilized) return;
          inspectRenderedPrompt();
          if (autoLoginState.sentUsername || promptStabilized || wakeAttempted) return;

          // Wake a completely blank getty exactly once. Repeated synthetic
          // carriage returns caused extra empty shell prompts whenever the
          // console was already logged in.
          if (!readVisibleTerminalTail().trim()) {
            wakeAttempted = true;
            sendConsoleInput('\r');
          }
        };

        const rememberConsoleCommand = (input) => {
          for (const char of String(input || '')) {
            if (char === '\r' || char === '\n') {
              const command = commandBuffer.trim();
              commandBuffer = '';
              if (/^(?:(?:sudo|doas)\s+)?(?:reboot(?:\s+.*)?|systemctl\s+reboot(?:\s+.*)?|shutdown\s+-r(?:\s+.*)?|init\s+6)$/i.test(command)) {
                rebootCommandAt = Date.now();
              }
              continue;
            }
            if (char === '\x7f' || char === '\b') {
              commandBuffer = commandBuffer.slice(0, -1);
              continue;
            }
            if (char === '\x15') {
              commandBuffer = '';
              continue;
            }
            if (char >= ' ' && char !== '\x1b') commandBuffer = (commandBuffer + char).slice(-500);
          }
        };

        ws.onopen = () => {
          if (mode !== 'ssh') {
            setStatus('open');
            ws.send(`${user}:${ticket}\n`);
          } else {
            setStatus('connecting');
          }
          fitAndResize();
          setTimeout(fitAndResize, 150);
          setTimeout(fitAndResize, 700);
          setTimeout(fitAndResize, 1500);
          term.focus();
          if (autoLoginState.enabled) {
            // Some getty sessions remain completely blank until the first
            // carriage return. Perform one delayed blank-screen wake-up only;
            // an existing shell prompt is detected and focused instead.
            autoLoginWakeTimers.push(setTimeout(wakeAutoLoginPrompt, 1400));
          }
          pingTimer = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) ws.send('2');
          }, 30 * 1000);
        };

        ws.onmessage = (event) => {
          const data = typeof event.data === 'string'
            ? event.data
            : new TextDecoder().decode(event.data);

          // SSH bridge control messages are handled by the portal and are not
          // rendered inside the terminal. This lets the UI wait for the real
          // SSH shell instead of treating the browser WebSocket itself as ready.
          if (data.startsWith('\x1ePORTAL:')) {
            const control = data.slice('\x1ePORTAL:'.length);
            if (control === 'ssh-ready') {
              setStatus('open');
              fitAndResize();
              term.focus();
            } else if (control === 'password-pasted') {
              setPasswordPasteState('pasted');
              window.setTimeout(() => setPasswordPasteState('idle'), 1200);
              term.focus();
            }
            return;
          }

          maybeSendAutoLogin(data);
          term.write(data, inspectRenderedPrompt);
        };

        ws.onclose = () => {
          onSessionCloserReady?.(null);
          setStatus('closed');
          setCanPasteUserPassword(false);
          setPasswordPasteState('idle');
          consoleControlRef.current = null;
          const rebootWasJustRequested = rebootCommandAt > 0 && (Date.now() - rebootCommandAt) < 60 * 1000;
          if (rebootWasJustRequested) onRebootDetected?.();
          onConnectionClosed?.({ rebootRequested: rebootWasJustRequested });
          term.write(`\r\n\x1b[90m${terminalText('[Verbindung beendet]')}\x1b[0m\r\n`);
        };

        ws.onerror = () => {
          setStatus('error');
          setMessage(terminalText('Verbindung zur Konsole fehlgeschlagen.'));
        };

        term.onData((rawInput) => {
          let input = rawInput;
          // Mobile key bar: a latched Ctrl turns the next letter into its control code.
          if (ctrlActiveRef.current && input.length === 1 && /[a-z@\[\]\\^_]/i.test(input)) {
            input = String.fromCharCode(input.toUpperCase().charCodeAt(0) & 0x1f);
            ctrlActiveRef.current = false;
            setCtrlActive(false);
          }
          rememberConsoleCommand(input);
          const outgoing = autoLoginState.suppressTerminalReplies
            ? stripTerminalStatusReplies(input)
            : input;
          if (outgoing) sendConsoleInput(outgoing);
        });

        const fallbackCopy = (text) => {
          const textarea = document.createElement('textarea');
          textarea.value = text;
          textarea.setAttribute('readonly', '');
          textarea.style.position = 'fixed';
          textarea.style.inset = '-9999px auto auto -9999px';
          document.body.appendChild(textarea);
          textarea.select();
          try { document.execCommand('copy'); } catch (_) { /* noop */ }
          textarea.remove();
          term.focus();
        };

        const copySelection = async () => {
          const selection = term.getSelection();
          if (!selection) {
            lastCopiedSelection = '';
            return;
          }
          if (selection === lastCopiedSelection) return;
          lastCopiedSelection = selection;
          try {
            if (navigator.clipboard?.writeText && window.isSecureContext) {
              await navigator.clipboard.writeText(selection);
            } else {
              fallbackCopy(selection);
            }
          } catch (_) {
            fallbackCopy(selection);
          }
        };

        selectionDisposable = term.onSelectionChange(() => {
          if (selectionCopyTimer) clearTimeout(selectionCopyTimer);
          selectionCopyTimer = setTimeout(copySelection, 120);
        });

        term.attachCustomKeyEventHandler((event) => {
          if (event.type !== 'keydown') return true;
          const modifier = event.ctrlKey || event.metaKey;
          const key = String(event.key || '').toLowerCase();
          if (modifier && key === 'c' && term.hasSelection()) {
            copySelection();
            return false;
          }
          // Let the browser emit its native paste event. The handler below
          // feeds the clipboard content through xterm exactly once.
          if (modifier && key === 'v') return false;
          return true;
        });

        pasteTarget = terminalHost;
        onPaste = (event) => {
          const text = event.clipboardData?.getData('text/plain');
          if (!text) return;
          event.preventDefault();
          event.stopPropagation();
          term.focus();
          term.paste(text);
        };
        onContextMenu = async (event) => {
          event.preventDefault();
          term.focus();
          try {
            const text = await navigator.clipboard?.readText?.();
            if (text) term.paste(text);
          } catch (_) {
            // Clipboard read permissions vary by browser. Ctrl/Cmd+V remains
            // available through the native paste event when access is denied.
          }
        };
        pasteTarget?.addEventListener('paste', onPaste, true);
        pasteTarget?.addEventListener('contextmenu', onContextMenu);
      } catch (err) {
        setStatus('error');
        setMessage(getErrorMessage(err, 'Konsole konnte nicht geöffnet werden.'));
      }
    })();

    return () => {
      disposed = true;
      window.removeEventListener('resize', onWindowResize);
      window.removeEventListener('keydown', zoomStep, true);
      terminalHost?.removeEventListener('wheel', zoomWheel);
      zoomApplyRef.current = null;
      try { resizeObserver?.disconnect(); } catch (_) { /* noop */ }
      if (pingTimer) clearInterval(pingTimer);
      if (selectionCopyTimer) clearTimeout(selectionCopyTimer);
      try { selectionDisposable?.dispose(); } catch (_) { /* noop */ }
      if (pasteTarget && onPaste) pasteTarget.removeEventListener('paste', onPaste, true);
      if (pasteTarget && onContextMenu) pasteTarget.removeEventListener('contextmenu', onContextMenu);
      autoLoginWakeTimers.forEach(timer => clearTimeout(timer));
      consoleControlRef.current = null;
      consoleInputRef.current = null;
      onSessionCloserReady?.(null);
      onCaptureSourceReady?.(null);
      try { ws?.close(1000, 'portal-console-unmounted'); } catch (_) { /* noop */ }
      window.removeEventListener('upc-theme-change', onThemeApplied);
      term.dispose();
    };
  }, [resourceId, reconnectKey, fullscreen, onRebootDetected, onConnectionClosed, onSessionCloserReady]);

  const toolbar = (
    <div className={`terminal-toolbar ${toolbarTarget ? 'terminal-toolbar-external' : ''}`}>
      <span className={`terminal-status terminal-status-${status}`}>
        {status === 'connecting' && terminalText('Verbinden...')}
        {status === 'open' && (toolbarTarget ? terminalText('Verbunden') : `${terminalText('Verbunden')} · ${resourceName}`)}
        {status === 'closed' && terminalText('Getrennt')}
        {status === 'error' && (message || terminalText('Fehler'))}
      </span>
      <div className="terminal-toolbar-actions">
        {fullscreen ? (
          <div className="terminal-zoom" role="group" aria-label={zl('Schriftgröße', 'Font size')}>
            <button type="button" onClick={() => changeZoom(-1)} disabled={zoom <= -6} title={`${zl('Verkleinern', 'Zoom out')} (Ctrl −)`} aria-label={zl('Verkleinern', 'Zoom out')}>−</button>
            <button type="button" className="terminal-zoom-value" onClick={() => changeZoom(0)} title={`${zl('Zurücksetzen', 'Reset')} (Ctrl 0)`}>{`${Math.round((1 + zoom / 14) * 100)}%`}</button>
            <button type="button" onClick={() => changeZoom(1)} disabled={zoom >= 12} title={`${zl('Vergrößern', 'Zoom in')} (Ctrl +)`} aria-label={zl('Vergrößern', 'Zoom in')}>+</button>
          </div>
        ) : null}
        {status === 'open' && canPasteUserPassword && (
          <button
            type="button"
            className="btn-secondary btn-small"
            disabled={passwordPasteState === 'sending'}
            onClick={() => {
              setPasswordPasteState('sending');
              consoleControlRef.current?.('3:paste-user-password');
            }}
          >
            {passwordPasteState === 'pasted'
              ? terminalText('Passwort eingefügt')
              : terminalText('Benutzer-Passwort einfügen')}
          </button>
        )}
        {(status === 'closed' || status === 'error') && (
          <button type="button" className="btn-secondary btn-small" onClick={() => { setStatus('connecting'); setMessage(''); setReconnectKey(key => key + 1); }}>
            {terminalText('Neu verbinden')}
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className={`${fullscreen ? 'terminal-wrapper terminal-wrapper-fullscreen' : 'terminal-wrapper'} ${toolbarTarget ? 'terminal-wrapper-external-toolbar' : ''}`}>
      {toolbarTarget ? createPortal(toolbar, toolbarTarget) : toolbar}
      <div ref={containerRef} className="terminal-container"></div>
      {status === 'open' ? (
        <div className="terminal-mobile-keys" role="toolbar" aria-label={terminalText('Sondertasten')}>
          {MOBILE_KEYS.map((key) => (
            <button
              key={key.label}
              type="button"
              className={key.ctrl && ctrlActive ? 'is-active' : ''}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                if (key.ctrl) {
                  ctrlActiveRef.current = !ctrlActiveRef.current;
                  setCtrlActive(ctrlActiveRef.current);
                  return;
                }
                consoleInputRef.current?.(key.send);
              }}
              aria-pressed={key.ctrl ? ctrlActive : undefined}
            >
              {key.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
