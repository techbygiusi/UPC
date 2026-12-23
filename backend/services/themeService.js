// 1.5.127: themes. 9 fixed themes plus one custom theme per account (only values: colours,
// fonts, corners, bars, background, effect; never CSS). "Only for me": every account chooses
// its own theme. "Share with friends": only an administrator chooses, in the admin mode under
// Portal settings, and the theme applies to everyone. E-mails use the portal theme
// (in "Only for me" the theme the owner chose last).
const { get, run } = require('../config/database');

const THEME_IDS = ['neon', 'klar', 'nordlicht', 'crimson', 'blaupause', 'zeitung', 'studio', 'tiefsee', 'phosphor'];
const COLOR_KEYS = ['bg', 'surface', 'line', 'text', 'accent', 'ok', 'warn', 'danger'];
const FONTS = ['Chakra Petch', 'IBM Plex Sans', 'JetBrains Mono', 'Archivo', 'Barlow', 'Barlow Condensed', 'DM Mono', 'Figtree', 'Inter', 'Lexend', 'Newsreader', 'Roboto Condensed', 'Share Tech Mono', 'Source Sans 3', 'Space Mono'];
const BARS = ['squares', 'dots', 'lines', 'diamonds', 'center', 'solid'];
const BACKGROUNDS = ['plain', 'noise', 'paper', 'grid', 'scanlines', 'dots'];
const EFFECTS = ['glitch', 'bloom', 'aurora', 'type', 'draw', 'press', 'level', 'wave', 'tube', 'focus', 'pulse', 'fade'];
const NEON = { bg: '#070909', surface: '#0d1011', line: '#222a2c', text: '#c3cdc9', accent: '#c5ff3a', ok: '#c5ff3a', warn: '#ffe500', danger: '#ff2d95' };

/** 'light' and 'dark' (before 1.5.127) and unknown values count as Neon. */
function normalizeThemeId(value) {
  const id = String(value || '').trim().toLowerCase();
  if (id === 'custom') return 'custom';
  return THEME_IDS.includes(id) ? id : 'neon';
}

/** Checks a custom theme (also imported files): known keys only, hex colours, known fonts. */
function normalizeCustomTheme(input) {
  let src = input;
  if (typeof src === 'string') { try { src = JSON.parse(src); } catch (_) { src = null; } }
  if (!src || typeof src !== 'object') return null;
  const colors = {};
  COLOR_KEYS.forEach((key) => {
    const value = String(src.colors?.[key] || '');
    colors[key] = /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : NEON[key];
  });
  const font = (value, fallback) => (FONTS.includes(value) ? value : fallback);
  const num = (value) => Math.max(0, Math.min(24, Math.round(Number(value) || 0)));
  return {
    name: String(src.name || 'Custom').replace(/[<>"'`]/g, '').trim().slice(0, 40) || 'Custom',
    base: THEME_IDS.includes(src.base) ? src.base : 'neon',
    colors,
    fonts: {
      heading: font(src.fonts?.heading, 'Chakra Petch'),
      text: font(src.fonts?.text, 'IBM Plex Sans'),
      numbers: font(src.fonts?.numbers, 'JetBrains Mono')
    },
    radius: num(src.radius),
    buttonRadius: num(src.buttonRadius),
    bars: BARS.includes(src.bars) ? src.bars : 'squares',
    background: BACKGROUNDS.includes(src.background) ? src.background : 'plain',
    effect: EFFECTS.includes(src.effect) ? src.effect : 'glitch'
  };
}

/** { id, custom } of an account row (users.preferred_theme, users.custom_theme). */
function themeOfUser(user) {
  const custom = normalizeCustomTheme(user?.custom_theme);
  let id = normalizeThemeId(user?.preferred_theme);
  if (id === 'custom' && !custom) id = 'neon';
  return { id, custom };
}

let mailTheme = { id: 'neon', custom: null };

async function getPortalTheme() {
  const rows = await Promise.all(['portal_theme', 'portal_custom_theme'].map((key) => get('SELECT value FROM settings WHERE key = ?', [key]).catch(() => null)));
  const custom = normalizeCustomTheme(rows[1]?.value);
  let id = normalizeThemeId(rows[0]?.value);
  if (id === 'custom' && !custom) id = 'neon';
  mailTheme = { id, custom };
  return { id, custom };
}

async function setPortalTheme({ id, custom }) {
  const theme = { id: normalizeThemeId(id), custom: normalizeCustomTheme(custom) };
  if (theme.id === 'custom' && !theme.custom) theme.id = 'neon';
  await run('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)', ['portal_theme', theme.id]);
  await run('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)', ['portal_custom_theme', theme.custom ? JSON.stringify(theme.custom) : '']);
  mailTheme = theme;
  return theme;
}

/** Theme for e-mails (kept in memory, loaded at start and after every change). */
function getMailTheme() {
  return mailTheme;
}

module.exports = { THEME_IDS, normalizeThemeId, normalizeCustomTheme, themeOfUser, getPortalTheme, setPortalTheme, getMailTheme };
