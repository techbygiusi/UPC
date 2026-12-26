import { useEffect, useRef } from 'react';
import { isPersonalAdmin } from '../components/AdminModeSwitch';

/**
 * 1.5.157: keyboard shortcuts of the account (User settings › Keyboard shortcuts).
 * A new shortcut = one entry in SHORTCUTS below (id, default, texts, who has it) plus the id and default in
 * backend/services/shortcuts.js, and useShortcut(shortcutOf(user, '<id>'), handler) where it acts.
 * The settings section lists every entry whose available(user) is true, nothing else has to change.
 * Stored per account (features.shortcuts) as modifiers plus the physical key (KeyboardEvent.code), e.g.
 * "Ctrl+Alt+KeyA"; an empty string means off.
 */
export const SHORTCUTS = [
  {
    id: 'adminMode',
    fallback: 'Ctrl+Alt+KeyA',
    title: ['Admin mode', 'Adminmodus'],
    description: (user) => (isPersonalAdmin(user)
      ? ['Switches between your own view and the administration, both ways.', 'Wechselt zwischen deiner Ansicht und der Administration, in beide Richtungen.']
      : ['Opens the admin mode in its own tab. In the admin tab the same keys close it again.', 'Öffnet den Adminmodus in einem eigenen Tab. Im Admin-Tab schließt dasselbe Kürzel ihn wieder.']),
    // only accounts that can reach the admin mode
    available: (user) => isPersonalAdmin(user) || !!user?.adminModeAvailable
  },
  {
    id: 'sidebar',
    fallback: 'Ctrl+Alt+KeyS',
    title: ['Sidebar', 'Seitenleiste'],
    description: () => ['Collapses the menu on the left to icons and expands it again. On small screens it opens and closes the menu.', 'Klappt das Menü links auf Symbole ein und wieder aus. Auf kleinen Bildschirmen öffnet und schließt es das Menü.'],
    available: () => true
  }
];

const MODS = ['Ctrl', 'Alt', 'Shift', 'Meta'];
const KEY = /^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-2])|Period|Comma|Slash|Backslash|Semicolon|Quote|BracketLeft|BracketRight|Minus|Equal|Backquote)$/;
const KEY_LABELS = { Period: '.', Comma: ',', Slash: '/', Backslash: '\\', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Minus: '-', Equal: '=', Backquote: '`' };
// combinations the browser keeps for itself (new tab, close tab, reload, ...); the portal never sees them
const BROWSER = ['Ctrl+KeyT', 'Ctrl+KeyW', 'Ctrl+KeyN', 'Ctrl+Shift+KeyN', 'Ctrl+Shift+KeyT', 'Ctrl+Shift+KeyW', 'Ctrl+KeyR', 'Ctrl+KeyL', 'Ctrl+KeyQ', 'Meta+KeyT', 'Meta+KeyW', 'Meta+KeyN', 'Meta+KeyQ', 'Meta+KeyR', 'Meta+KeyL', 'Meta+Shift+KeyT', 'Meta+Shift+KeyN', 'Alt+F4'];

export const isMac = () => /Mac|iPhone|iPad/.test((typeof navigator !== 'undefined' && (navigator.userAgentData?.platform || navigator.platform)) || '');

export function shortcutOf(user, id) {
  const entry = SHORTCUTS.find((item) => item.id === id);
  const value = user?.features?.shortcuts?.[id];
  return value === undefined || value === null ? (entry?.fallback || '') : String(value);
}

// what a key press would be stored as; null while only modifiers are held
export function comboFromEvent(event) {
  const code = String(event.code || '');
  if (!code || /^(Control|Alt|Shift|Meta|OS)/.test(code)) return null;
  const mods = [];
  if (event.ctrlKey) mods.push('Ctrl');
  if (event.altKey) mods.push('Alt');
  if (event.shiftKey) mods.push('Shift');
  if (event.metaKey) mods.push('Meta');
  return [...mods, code].join('+');
}

// '' when usable, otherwise the reason as [en, de]
export function comboProblem(combo) {
  const parts = String(combo || '').split('+');
  const key = parts.pop();
  if (!KEY.test(key || '')) return ['Use a letter, digit or F key.', 'Nimm einen Buchstaben, eine Ziffer oder eine F-Taste.'];
  if (!parts.some((mod) => mod !== 'Shift') && !/^F/.test(key)) return ['Hold Ctrl, Alt or Cmd as well, otherwise typing would trigger it.', 'Halte dazu Ctrl, Alt oder Cmd, sonst löst schon das Tippen es aus.'];
  if (key === 'KeyK' && parts.length === 1 && (parts[0] === 'Ctrl' || parts[0] === 'Meta')) return ['Ctrl K opens the search.', 'Ctrl K öffnet schon die Suche.'];
  if (BROWSER.includes(combo)) return ['The browser keeps this combination for itself.', 'Diese Kombination behält der Browser für sich.'];
  return '';
}

export function shortcutParts(combo, mac = isMac()) {
  if (!combo) return [];
  const parts = String(combo).split('+');
  const key = parts.pop();
  const names = mac ? { Ctrl: 'Control', Alt: 'Option', Shift: 'Shift', Meta: 'Cmd' } : { Ctrl: 'Ctrl', Alt: 'Alt', Shift: 'Shift', Meta: 'Win' };
  const label = KEY_LABELS[key] || key.replace(/^Key|^Digit/, '');
  return [...MODS.filter((mod) => parts.includes(mod)).map((mod) => names[mod]), label];
}

export const shortcutText = (combo, mac) => shortcutParts(combo, mac).join(' ');

// AltGr is Ctrl+Alt on Windows: a typed character in a field (e.g. ą) is not a shortcut
function typesInField(event) {
  const target = event.target;
  const editable = target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName || ''));
  if (!editable) return false;
  return String(event.key || '').length === 1 && event.key.toLowerCase() !== String(event.code || '').replace(/^Key|^Digit/, '').toLowerCase();
}

export const recordingShortcut = () => !!document.querySelector('[data-shortcut-recorder="on"]');

export function matchesShortcut(event, combo) {
  if (!combo || event.repeat || recordingShortcut()) return false;
  if (comboFromEvent(event) !== combo) return false;
  return !typesInField(event);
}

// Runs handler on the combination (capture phase, before other listeners). combo '' or enabled false: nothing.
export function useShortcut(combo, handler, enabled = true) {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;
  useEffect(() => {
    if (!combo || !enabled) return undefined;
    const onKey = (event) => {
      if (!matchesShortcut(event, combo)) return;
      event.preventDefault();
      event.stopPropagation();
      handlerRef.current?.(event);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [combo, enabled]);
}
