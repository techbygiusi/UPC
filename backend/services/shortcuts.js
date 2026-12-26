/**
 * 1.5.157: keyboard shortcuts of an account, stored as JSON in users.shortcuts ({id: combo}).
 * A missing id uses its default, an empty string switches it off. Combination = modifiers plus the physical key
 * (KeyboardEvent.code) joined with "+", e.g. "Ctrl+Alt+KeyA". Same list in frontend/src/utils/shortcuts.js:
 * a new shortcut needs an entry in both lists (id and default), everything else comes from the frontend list.
 */
const DEFAULTS = {
  adminMode: 'Ctrl+Alt+KeyA',
  sidebar: 'Ctrl+Alt+KeyS'
};
const MODS = ['Ctrl', 'Alt', 'Shift', 'Meta'];
const KEY = /^(Key[A-Z]|Digit[0-9]|F([1-9]|1[0-2])|Period|Comma|Slash|Backslash|Semicolon|Quote|BracketLeft|BracketRight|Minus|Equal|Backquote)$/;

// Returns the stored form, '' for off, or undefined when the value is not usable.
function normalize(input) {
  const text = String(input ?? '').trim();
  if (!text) return '';
  const parts = text.split('+').map((part) => part.trim()).filter(Boolean);
  const key = parts.pop();
  if (!key || !KEY.test(key)) return undefined;
  const mods = MODS.filter((mod) => parts.includes(mod));
  if (mods.length !== parts.length || new Set(parts).size !== parts.length) return undefined;
  // a letter or digit needs Ctrl, Alt or Cmd, otherwise typing would trigger it
  if (!mods.some((mod) => mod !== 'Shift') && !/^F/.test(key)) return undefined;
  // Ctrl K / Cmd K is the portal search
  if (key === 'KeyK' && mods.length === 1 && (mods[0] === 'Ctrl' || mods[0] === 'Meta')) return undefined;
  return [...mods, key].join('+');
}

function parse(stored) {
  try {
    const value = typeof stored === 'string' ? JSON.parse(stored) : stored;
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch (_) {
    return {};
  }
}

// every known shortcut with its current combination ('' = off)
function resolve(stored) {
  const own = parse(stored);
  const result = {};
  for (const [id, fallback] of Object.entries(DEFAULTS)) {
    const value = Object.prototype.hasOwnProperty.call(own, id) ? normalize(own[id]) : undefined;
    result[id] = value === undefined ? fallback : value;
  }
  return result;
}

// stored JSON after a change, or null when a value is not usable or two shortcuts would collide
function merge(stored, changes) {
  if (!changes || typeof changes !== 'object' || Array.isArray(changes)) return null;
  const own = parse(stored);
  for (const [id, raw] of Object.entries(changes)) {
    if (!Object.prototype.hasOwnProperty.call(DEFAULTS, id)) return null;
    if (raw === null || raw === undefined) { delete own[id]; continue; }
    const value = normalize(raw);
    if (value === undefined) return null;
    if (value === DEFAULTS[id]) delete own[id]; else own[id] = value;
  }
  const used = Object.values(resolve(own)).filter(Boolean);
  if (new Set(used).size !== used.length) return null;
  return JSON.stringify(own);
}

module.exports = { DEFAULTS, normalize, resolve, merge };
