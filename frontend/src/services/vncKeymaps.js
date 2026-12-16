// 1.4.29: typing text into a VM in the layout the VM uses.
//
// QEMU passes key presses on as physical keys (scancodes). The guest then
// turns them into characters with ITS keyboard layout – so for a German
// Windows a '"' must be sent as Shift + 2, not as the US quote key (which
// gives 'Ä'). Each layout maps a character to the physical key (KeyboardEvent
// .code) plus the modifiers needed on that layout.

const LETTERS = 'abcdefghijklmnopqrstuvwxyz'.split('');
const DIGITS = '1234567890'.split('');

function base() {
  const map = {};
  LETTERS.forEach((letter) => {
    const code = `Key${letter.toUpperCase()}`;
    map[letter] = { code };
    map[letter.toUpperCase()] = { code, shift: true };
  });
  DIGITS.forEach((digit) => { map[digit] = { code: `Digit${digit}` }; });
  map[' '] = { code: 'Space' };
  map['\n'] = { code: 'Enter', keysym: 0xff0d };
  map['\t'] = { code: 'Tab', keysym: 0xff09 };
  return map;
}

function usLayout() {
  const map = base();
  const shiftedDigits = { '!': '1', '@': '2', '#': '3', $: '4', '%': '5', '^': '6', '&': '7', '*': '8', '(': '9', ')': '0' };
  Object.entries(shiftedDigits).forEach(([char, digit]) => { map[char] = { code: `Digit${digit}`, shift: true }; });
  Object.assign(map, {
    '-': { code: 'Minus' }, _: { code: 'Minus', shift: true },
    '=': { code: 'Equal' }, '+': { code: 'Equal', shift: true },
    '[': { code: 'BracketLeft' }, '{': { code: 'BracketLeft', shift: true },
    ']': { code: 'BracketRight' }, '}': { code: 'BracketRight', shift: true },
    '\\': { code: 'Backslash' }, '|': { code: 'Backslash', shift: true },
    ';': { code: 'Semicolon' }, ':': { code: 'Semicolon', shift: true },
    "'": { code: 'Quote' }, '"': { code: 'Quote', shift: true },
    '`': { code: 'Backquote' }, '~': { code: 'Backquote', shift: true },
    ',': { code: 'Comma' }, '<': { code: 'Comma', shift: true },
    '.': { code: 'Period' }, '>': { code: 'Period', shift: true },
    '/': { code: 'Slash' }, '?': { code: 'Slash', shift: true }
  });
  return map;
}

function deLayout() {
  const map = base();
  // Y and Z are swapped on German keyboards.
  map.y = { code: 'KeyZ' }; map.Y = { code: 'KeyZ', shift: true };
  map.z = { code: 'KeyY' }; map.Z = { code: 'KeyY', shift: true };
  const shiftedDigits = { '!': '1', '"': '2', '§': '3', $: '4', '%': '5', '&': '6', '/': '7', '(': '8', ')': '9', '=': '0' };
  Object.entries(shiftedDigits).forEach(([char, digit]) => { map[char] = { code: `Digit${digit}`, shift: true }; });
  Object.assign(map, {
    ß: { code: 'Minus' }, '?': { code: 'Minus', shift: true }, '\\': { code: 'Minus', altgr: true },
    ü: { code: 'BracketLeft' }, Ü: { code: 'BracketLeft', shift: true },
    '+': { code: 'BracketRight' }, '*': { code: 'BracketRight', shift: true }, '~': { code: 'BracketRight', altgr: true },
    ö: { code: 'Semicolon' }, Ö: { code: 'Semicolon', shift: true },
    ä: { code: 'Quote' }, Ä: { code: 'Quote', shift: true },
    '#': { code: 'Backslash' }, "'": { code: 'Backslash', shift: true },
    ',': { code: 'Comma' }, ';': { code: 'Comma', shift: true },
    '.': { code: 'Period' }, ':': { code: 'Period', shift: true },
    '-': { code: 'Slash' }, _: { code: 'Slash', shift: true },
    '<': { code: 'IntlBackslash' }, '>': { code: 'IntlBackslash', shift: true }, '|': { code: 'IntlBackslash', altgr: true },
    '@': { code: 'KeyQ', altgr: true }, '€': { code: 'KeyE', altgr: true },
    '{': { code: 'Digit7', altgr: true }, '[': { code: 'Digit8', altgr: true },
    ']': { code: 'Digit9', altgr: true }, '}': { code: 'Digit0', altgr: true },
    '²': { code: 'Digit2', altgr: true }, '³': { code: 'Digit3', altgr: true },
    '°': { code: 'Backquote', shift: true }
  });
  return map;
}

export const VNC_LAYOUTS = {
  de: { label: 'Deutsch', map: deLayout() },
  us: { label: 'English (US)', map: usLayout() }
};

const STORAGE_KEY = 'portal-vnc-layout';

export function readVncLayout() {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (VNC_LAYOUTS[stored]) return stored;
  } catch (_) { /* storage unavailable */ }
  const lang = String(navigator.language || '').toLowerCase();
  return lang.startsWith('de') ? 'de' : 'us';
}

export function storeVncLayout(layout) {
  if (!VNC_LAYOUTS[layout]) return;
  try { window.localStorage.setItem(STORAGE_KEY, layout); } catch (_) { /* storage unavailable */ }
  window.dispatchEvent(new CustomEvent('portal-vnc-layout-change', { detail: { layout } }));
}

/** The key presses for one character, or null when the layout cannot type it. */
export function keyForChar(char, layout) {
  if (char === '\r') return null;
  const entry = (VNC_LAYOUTS[layout] || VNC_LAYOUTS.us).map[char];
  if (!entry) return null;
  const point = char.codePointAt(0);
  const keysym = entry.keysym || (point >= 0x20 && point <= 0xff ? point : 0);
  return { ...entry, keysym };
}
