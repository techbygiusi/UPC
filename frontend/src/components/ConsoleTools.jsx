import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { readStoredLanguage } from './LanguageSwitch';
import { KEY_COMBOS, QUALITY_CHOICES, isTouchDevice, latencyLevel } from '../services/consoleSession';
import { copyTextToClipboard } from '../utils/clipboard';

// 1.4.198: the tools of the graphical consoles (VNC and RDP) in one place:
// key combinations, clipboard, view (scaling, quality, keyboard layout),
// on-screen keyboard on touch devices and "disconnect". Each button opens a
// small glass panel below the bar; only one is open at a time.
const zl = (de, en) => (readStoredLanguage() === 'de' ? de : en);
const lang = () => (readStoredLanguage() === 'de' ? 'de' : 'en');

const Icon = ({ children }) => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
);
const KeysIcon = () => <Icon><rect x="2.5" y="6" width="19" height="12" rx="2.5" /><path d="M6.5 10h.01M10 10h.01M13.5 10h.01M17 10h.01M7.5 14h9" /></Icon>;
const ClipIcon = () => <Icon><rect x="5" y="4.5" width="14" height="16" rx="2.5" /><path d="M9 4.5V3.6c0-.6.5-1.1 1.1-1.1h3.8c.6 0 1.1.5 1.1 1.1v.9M9 11h6M9 15h4" /></Icon>;
const ViewIcon = () => <Icon><rect x="3" y="4.5" width="18" height="12" rx="2" /><path d="M8.5 20h7M12 16.5V20" /></Icon>;
const TouchKeysIcon = () => <Icon><rect x="2.5" y="5" width="19" height="10" rx="2.5" /><path d="M6.5 9h.01M10 9h.01M13.5 9h.01M17 9h.01M12 18.5v2.5M9.5 19.5 12 22l2.5-2.5" /></Icon>;
// "leave the session" (a door with an arrow), deliberately not a power symbol: the VM keeps running
const LeaveIcon = () => <Icon><path d="M14 4h4.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H14M10 8l-4 4 4 4M6 12h9" /></Icon>;

export const SCALE_LABELS = {
  fit: { de: 'Einpassen', en: 'Fit to window' },
  actual: { de: 'Originalgröße (1:1)', en: 'Actual size (1:1)' },
  remote: { de: 'Auflösung anpassen', en: 'Match resolution' }
};
const SCALE_HINTS = {
  fit: { de: 'Das Bild wird auf das Fenster skaliert.', en: 'The picture is scaled to the window.' },
  actual: { de: 'Ein Pixel der VM ist ein Pixel im Browser, bei Bedarf mit Rollbalken.', en: 'One VM pixel is one browser pixel, with scroll bars if needed.' },
  remote: { de: 'Die VM stellt ihre Auflösung auf die Fenstergröße ein.', en: 'The VM changes its resolution to the window size.' }
};
const QUALITY_LABELS = {
  auto: { de: 'Automatisch', en: 'Automatic' },
  high: { de: 'Hoch', en: 'High' },
  balanced: { de: 'Ausgewogen', en: 'Balanced' },
  low: { de: 'Sparsam', en: 'Low bandwidth' }
};

function usePopover() {
  const [open, setOpen] = useState(null); // null or { name, top, left }
  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event) => { if (!event.target.closest?.('.console-pop, .console-tool')) setOpen(null); };
    const onKey = (event) => { if (event.key === 'Escape') setOpen(null); };
    const close = () => setOpen(null);
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);
  const toggle = (name, width) => (event) => {
    if (open?.name === name) { setOpen(null); return; }
    const rect = event.currentTarget.getBoundingClientRect();
    // same distance below the bar as the other console menus
    const bar = event.currentTarget.closest('.console-v2-topbar');
    const bottom = bar ? bar.getBoundingClientRect().bottom : rect.bottom;
    const panel = Math.min(width, window.innerWidth - 16);
    setOpen({ name, width: panel, top: Math.round(bottom + 10), left: Math.round(Math.max(8, Math.min(rect.left + rect.width / 2 - panel / 2, window.innerWidth - panel - 8))) });
  };
  return [open, toggle, () => setOpen(null)];
}

/** Connection state with the measured round trip to the portal. */
export function ConsoleStatus({ state, label, latency }) {
  const level = latencyLevel(latency);
  return (
    <span className={`terminal-status terminal-status-${state}`} title={state === 'open' && latency != null ? zl(`Antwortzeit zum Portal: ${latency} ms`, `Round trip to the portal: ${latency} ms`) : undefined}>
      {label}
      {state === 'open' && latency != null ? <span className={`console-latency console-latency-${level}`}>{latency} ms</span> : null}
    </span>
  );
}

export default function ConsoleTools({
  kind, onCombo,
  scale, scaleChoices = ['fit', 'actual'], onScale,
  quality = 'auto', effectiveQuality = '', onQuality, qualityNote = '',
  layout = '', onLayout = null,
  remoteClipboard = '', onSendClipboard = null, onTypeText = null, typing = false,
  onKeyboard = null, onDisconnect
}) {
  const [open, toggle, close] = usePopover();
  const [draft, setDraft] = useState('');
  const [copied, setCopied] = useState(false);
  const draftRef = useRef(null);
  const language = lang();
  const touch = isTouchDevice();

  useEffect(() => { if (open?.name === 'clip') window.setTimeout(() => draftRef.current?.focus(), 30); }, [open?.name]);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const style = open ? { top: open.top, left: open.left, width: open.width } : undefined;
  const combos = KEY_COMBOS.filter((combo) => kind === 'vnc' || !combo.vncOnly);
  const tool = (name, width, label, icon) => (
    <button type="button" className={`console-v2-icon console-tool ${open?.name === name ? 'is-active' : ''}`} onClick={toggle(name, width)} aria-expanded={open?.name === name} aria-haspopup="dialog" title={label} aria-label={label}>{icon}</button>
  );

  return (
    <>
      {tool('keys', 300, zl('Tastenkombinationen', 'Key combinations'), <KeysIcon />)}
      {tool('clip', 340, zl('Zwischenablage', 'Clipboard'), <ClipIcon />)}
      {tool('view', 372, zl('Ansicht und Qualität', 'View and quality'), <ViewIcon />)}
      {touch && onKeyboard ? (
        <button type="button" className="console-v2-icon console-tool" onClick={() => { close(); onKeyboard(); }} title={zl('Bildschirmtastatur', 'On-screen keyboard')} aria-label={zl('Bildschirmtastatur', 'On-screen keyboard')}><TouchKeysIcon /></button>
      ) : null}
      <button type="button" className="console-v2-icon console-tool console-tool-danger" onClick={() => { close(); onDisconnect?.(); }} title={zl('Verbindung trennen (die VM läuft weiter)', 'Disconnect (the VM keeps running)')} aria-label={zl('Verbindung trennen', 'Disconnect')}><LeaveIcon /></button>

      {open?.name === 'keys' ? createPortal((
        <div className="console-pop" role="dialog" aria-label={zl('Tastenkombinationen', 'Key combinations')} style={style}>
          <div className="console-pop-list" role="menu">
            {combos.map((combo) => (
              <button key={combo.id} type="button" role="menuitem" onClick={() => { close(); onCombo?.(combo); }}>
                <strong>{combo.label[language]}</strong>
                {combo.hint[language] ? <small>{combo.hint[language]}</small> : null}
              </button>
            ))}
          </div>
          {onLayout ? (
            <div className="console-pop-section">
              <span className="console-pop-label">{zl('Tastaturlayout der VM', 'Keyboard layout of the VM')}</span>
              <div className="console-pop-choices" role="radiogroup" aria-label={zl('Tastaturlayout der VM', 'Keyboard layout of the VM')}>
                {[['de', zl('Deutsch', 'German')], ['us', zl('Englisch (US)', 'English (US)')]].map(([key, label]) => (
                  <button key={key} type="button" role="radio" aria-checked={layout === key} className={layout === key ? 'is-active' : ''} onClick={() => onLayout(key)}>{label}</button>
                ))}
              </div>
              <small className="console-pop-note">{kind === 'rdp'
                ? zl('Muss zum Layout in der VM passen, damit Umlaute, @ und € stimmen. Die Sitzung verbindet sich dafür neu.', 'Must match the layout inside the VM so umlauts, @ and € are right. The session reconnects for this.')
                : zl('Gilt für eingefügten und getippten Text. Muss zum Layout in der VM passen.', 'Used for pasted and typed text. Must match the layout inside the VM.')}</small>
            </div>
          ) : null}
        </div>
      ), document.body) : null}

      {open?.name === 'clip' ? createPortal((
        <div className="console-pop" role="dialog" aria-label={zl('Zwischenablage', 'Clipboard')} style={style}>
          <div className="console-pop-section">
            <label className="console-pop-label" htmlFor="console-clip-draft">{zl('Text an die VM senden', 'Send text to the VM')}</label>
            <textarea id="console-clip-draft" ref={draftRef} value={draft} onChange={(event) => setDraft(event.target.value)} rows={4} spellCheck={false} placeholder={zl('Text hier einfügen oder schreiben', 'Paste or write text here')} />
            <div className="console-pop-actions">
              {onTypeText ? <button type="button" className="btn-secondary btn-small" disabled={!draft || typing} onClick={() => { const text = draft; close(); onTypeText(text); }}>{typing ? zl('Tippt…', 'Typing…') : zl('Als Tasten tippen', 'Type as keys')}</button> : null}
              {onSendClipboard ? <button type="button" className="btn-primary btn-small" disabled={!draft} onClick={() => { onSendClipboard(draft); close(); }}>{zl('In die Zwischenablage der VM', 'To the VM clipboard')}</button> : null}
            </div>
          </div>
          <div className="console-pop-section">
            <span className="console-pop-label">{zl('Zuletzt in der VM kopiert', 'Last copied inside the VM')}</span>
            {remoteClipboard
              ? <pre className="console-pop-remote">{remoteClipboard.length > 4000 ? `${remoteClipboard.slice(0, 4000)}…` : remoteClipboard}</pre>
              : <small className="console-pop-note">{kind === 'rdp'
                ? zl('Noch nichts. In der VM kopierter Text erscheint hier.', 'Nothing yet. Text copied inside the VM appears here.')
                : zl('Noch nichts. Die VNC-Konsole überträgt kopierten Text nur, wenn die Zwischenablage für die VM eingerichtet ist.', 'Nothing yet. The VNC console only transfers copied text when the clipboard is set up for the VM.')}</small>}
            {remoteClipboard ? (
              <div className="console-pop-actions">
                <button type="button" className="btn-secondary btn-small" onClick={async () => { if (await copyTextToClipboard(remoteClipboard)) setCopied(true); }}>{copied ? zl('Kopiert', 'Copied') : zl('Kopieren', 'Copy')}</button>
              </div>
            ) : null}
          </div>
        </div>
      ), document.body) : null}

      {open?.name === 'view' ? createPortal((
        <div className="console-pop" role="dialog" aria-label={zl('Ansicht und Qualität', 'View and quality')} style={style}>
          <div className="console-pop-section">
            <span className="console-pop-label">{zl('Skalierung', 'Scaling')}</span>
            <div className="console-pop-choices is-stacked" role="radiogroup" aria-label={zl('Skalierung', 'Scaling')}>
              {scaleChoices.map((key) => (
                <button key={key} type="button" role="radio" aria-checked={scale === key} className={scale === key ? 'is-active' : ''} onClick={() => onScale?.(key)}>{SCALE_LABELS[key][language]}</button>
              ))}
            </div>
            <small className="console-pop-note">{SCALE_HINTS[scale]?.[language] || ''}</small>
          </div>
          <div className="console-pop-section">
            <span className="console-pop-label">{zl('Qualität und Bandbreite', 'Quality and bandwidth')}</span>
            <div className="console-pop-choices is-stacked" role="radiogroup" aria-label={zl('Qualität und Bandbreite', 'Quality and bandwidth')}>
              {QUALITY_CHOICES.map((key) => (
                <button key={key} type="button" role="radio" aria-checked={quality === key} className={quality === key ? 'is-active' : ''} onClick={() => onQuality?.(key)}>
                  {QUALITY_LABELS[key][language]}{key === 'auto' && quality === 'auto' && effectiveQuality ? ` (${QUALITY_LABELS[effectiveQuality][language]})` : ''}
                </button>
              ))}
            </div>
            {qualityNote ? <small className="console-pop-note">{qualityNote}</small> : null}
          </div>
        </div>
      ), document.body) : null}
    </>
  );
}

/**
 * Hidden input that raises the on-screen keyboard on touch devices and passes
 * what is typed on to the console. `onText(text)` for characters,
 * `onKey(keysym, code)` for Backspace, Enter and Tab.
 */
export function TouchKeyboardInput({ inputRef, onText, onKey }) {
  const SENTINEL = '  ';
  return (
    <textarea
      ref={inputRef}
      className="console-touch-input"
      aria-label={zl('Tastatureingabe für die Konsole', 'Keyboard input for the console')}
      autoCapitalize="off" autoCorrect="off" autoComplete="off" spellCheck={false}
      defaultValue={SENTINEL}
      onInput={(event) => {
        const native = event.nativeEvent || {};
        const element = event.currentTarget;
        if (native.isComposing) return;
        if (native.inputType === 'deleteContentBackward') onKey?.(0xff08, 'Backspace');
        else if (native.inputType === 'insertLineBreak') onKey?.(0xff0d, 'Enter');
        else {
          const text = element.value.length > SENTINEL.length ? element.value.slice(SENTINEL.length) : '';
          if (text) onText?.(text);
        }
        element.value = SENTINEL;
        try { element.setSelectionRange(SENTINEL.length, SENTINEL.length); } catch (_) { /* noop */ }
      }}
      onCompositionEnd={(event) => {
        const element = event.currentTarget;
        const text = element.value.length > SENTINEL.length ? element.value.slice(SENTINEL.length) : (event.data || '');
        if (text) onText?.(text);
        element.value = SENTINEL;
      }}
      onKeyDown={(event) => {
        if (event.key === 'Tab') { event.preventDefault(); onKey?.(0xff09, 'Tab'); }
        if (event.key === 'Escape') { event.preventDefault(); onKey?.(0xff1b, 'Escape'); }
      }}
    />
  );
}
