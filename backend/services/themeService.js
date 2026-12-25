// 1.5.127: themes. 9 fixed themes plus one custom theme per account (only values: colours,
// fonts, corners, bars, background, effect; never CSS). "Only for me": every account chooses
// its own theme. "Share with friends": the administrator sets the default theme in the admin mode
// under Portal settings; since 1.5.152 every other account may pick its own, which then wins.
// E-mails use the theme of the recipient (in "Only for me" the theme the owner chose last).
const { get, run } = require('../config/database');

const THEME_IDS = ['neon', 'klar', 'nordlicht', 'crimson', 'blaupause', 'zeitung', 'studio', 'tiefsee', 'phosphor'];
// 1.5.153: chrome = sidebar and account menu
const COLOR_KEYS = ['bg', 'surface', 'chrome', 'line', 'text', 'accent', 'ok', 'warn', 'danger'];
const FONTS = ['Chakra Petch', 'IBM Plex Sans', 'JetBrains Mono', 'Archivo', 'Barlow', 'Barlow Condensed', 'DM Mono', 'Figtree', 'Inter', 'Lexend', 'Newsreader', 'Roboto Condensed', 'Share Tech Mono', 'Source Sans 3', 'Space Mono'];
const BARS = ['squares', 'dots', 'lines', 'diamonds', 'center', 'solid', 'solid-round'];
const BACKGROUNDS = ['plain', 'noise', 'paper', 'grid', 'scanlines', 'dots'];
const EFFECTS = ['glitch', 'bloom', 'aurora', 'type', 'draw', 'press', 'level', 'wave', 'tube', 'focus', 'pulse', 'fade'];
// 1.5.141: an edition can bring its own fixed themes, a start theme, one theme per account in
// "Share with friends" and its own stored custom themes ("custom:<id>"). Plain UPC: none of it.
function editionThemes() {
  try { return require('../editions').themes(); } catch (_) { return null; }
}
const allIds = () => [...THEME_IDS, ...(editionThemes()?.ids || [])];
const defaultId = () => {
  const id = editionThemes()?.defaultId;
  return id && allIds().includes(id) ? id : 'neon';
};
const NEON = { bg: '#070909', surface: '#0d1011', line: '#222a2c', text: '#c3cdc9', accent: '#c5ff3a', ok: '#c5ff3a', warn: '#ffe500', danger: '#ff2d95' };

/** 'light' and 'dark' (before 1.5.127) and unknown values count as Neon (or the start theme of the edition). */
function normalizeThemeId(value) {
  let id = String(value || '').trim().toLowerCase();
  if (id === 'custom') return 'custom';
  // 1.5.141: old theme names of an edition
  const alias = editionThemes()?.aliases?.[id];
  if (alias) id = alias;
  return allIds().includes(id) ? id : defaultId();
}

/** Checks a custom theme (also imported files): known keys only, hex colours, known fonts. */
function normalizeCustomTheme(input) {
  let src = input;
  if (typeof src === 'string') { try { src = JSON.parse(src); } catch (_) { src = null; } }
  if (!src || typeof src !== 'object') return null;
  const colors = {};
  COLOR_KEYS.forEach((key) => {
    const value = String(src.colors?.[key] || '');
    // 1.5.153: a missing chrome colour (older themes and files) is the card colour, so they look as before
    const fallback = key === 'chrome' ? colors.surface : NEON[key];
    colors[key] = /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : fallback;
  });
  const font = (value, fallback) => (FONTS.includes(value) ? value : fallback);
  const num = (value) => Math.max(0, Math.min(24, Math.round(Number(value) || 0)));
  return {
    name: String(src.name || 'Custom').replace(/[<>"'`]/g, '').trim().slice(0, 40) || 'Custom',
    base: allIds().includes(src.base) ? src.base : 'neon',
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
    effect: EFFECTS.includes(src.effect) ? src.effect : 'glitch',
    // 1.5.142: app tiles with the real logo instead of the monogram
    logos: src.logos === true,
    // 1.5.145: strength of the background pattern in per cent (0 to 200); missing = 100 as before
    backgroundStrength: strengthOf(src.backgroundStrength),
    // 1.5.152: spacing of the dots and grid patterns in per cent (50 to 300); missing = 100 as before
    backgroundSpacing: spacingOf(src.backgroundSpacing)
  };
}

function spacingOf(value) {
  const n = Number(value);
  if (value === undefined || value === null || value === '' || !Number.isFinite(n)) return 100;
  return Math.max(50, Math.min(300, Math.round(n / 10) * 10));
}

function strengthOf(value) {
  const n = Number(value);
  if (value === undefined || value === null || value === '' || !Number.isFinite(n)) return 100;
  return Math.max(0, Math.min(200, Math.round(n)));
}

/** { id, custom } of an account row (users.preferred_theme, users.custom_theme). */
function themeOfUser(user) {
  // 1.5.141: a custom theme the edition keeps itself
  const stored = String(user?.preferred_theme || '').trim().toLowerCase();
  const ed = editionThemes();
  if (stored.startsWith('custom:') && ed?.customOfUser) {
    let own = null;
    try { own = normalizeCustomTheme(ed.customOfUser(user, stored)); } catch (_) { own = null; }
    if (own) return { id: 'custom', custom: own };
  }
  const custom = normalizeCustomTheme(user?.custom_theme);
  let id = normalizeThemeId(user?.preferred_theme);
  if (id === 'custom' && !custom) id = defaultId();
  return { id, custom };
}

/** 1.5.141: true when every account chooses its own theme although the portal is shared (edition). */
function themePerUser() {
  return !!editionThemes()?.perUser;
}

// 1.5.152: in "Share with friends" (and in an edition) the portal theme of the administrator is only the
// default. An account that picked its own theme keeps it; the administrator always uses the default.
// users.theme_own: 1 = own choice, 0 = follows the default, NULL = never saved since 1.5.152 (an edition
// with one theme per account keeps the stored choice, plain UPC follows the default).
// UPC_THEME_DEFAULT_ONLY=true brings back one theme for everyone (as before 1.5.152; edition: as 1.5.151).
function defaultOnly() {
  return String(process.env.UPC_THEME_DEFAULT_ONLY || '').trim().toLowerCase() === 'true';
}

/** true when the account may pick its own theme in a shared portal (never the administrator). */
function mayChooseOwn(user) {
  if (!user) return false;
  if (defaultOnly()) return themePerUser(); // as 1.5.151, the administrator of an edition included
  return user.role !== 'admin';
}

/** true when the account uses its own theme in a shared portal. */
function themeChosen(user) {
  if (!mayChooseOwn(user)) return false;
  if (defaultOnly()) return true; // edition as in 1.5.151
  const own = user.theme_own;
  if (own === null || own === undefined || own === '') return themePerUser();
  return Number(own) === 1;
}

/** { id, custom } that the account sees: "Only for me" its own, else its own choice or the portal default. */
async function effectiveThemeOfUser(user, personal) {
  if (personal) return themeOfUser(user);
  if (themeChosen(user)) return themeOfUser(user);
  return getPortalTheme();
}

let mailTheme = { id: 'neon', custom: null };

async function getPortalTheme() {
  const rows = await Promise.all(['portal_theme', 'portal_custom_theme'].map((key) => get('SELECT value FROM settings WHERE key = ?', [key]).catch(() => null)));
  const custom = normalizeCustomTheme(rows[1]?.value);
  let id = normalizeThemeId(rows[0]?.value);
  if (id === 'custom' && !custom) id = defaultId();
  mailTheme = { id, custom };
  return { id, custom };
}

async function setPortalTheme({ id, custom }) {
  const theme = { id: normalizeThemeId(id), custom: normalizeCustomTheme(custom) };
  if (theme.id === 'custom' && !theme.custom) theme.id = defaultId();
  await run('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)', ['portal_theme', theme.id]);
  await run('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)', ['portal_custom_theme', theme.custom ? JSON.stringify(theme.custom) : '']);
  mailTheme = theme;
  return theme;
}

/** Theme for e-mails (kept in memory, loaded at start and after every change). */
function getMailTheme() {
  return mailTheme;
}

module.exports = { THEME_IDS, normalizeThemeId, normalizeCustomTheme, themeOfUser, themePerUser, mayChooseOwn, themeChosen, effectiveThemeOfUser, getPortalTheme, setPortalTheme, getMailTheme };
