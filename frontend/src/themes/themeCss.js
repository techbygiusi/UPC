/* 1.5.127: themes (9 fixed themes plus "Custom").
   1.5.130: a theme is only a set of tokens (CSS variables) plus a few attributes on <html>.
   buildThemeCss() returns one block of variables; the kit (styles/selfhosted.css) reads them everywhere.
   No rules for single classes, no exception lists: a new part of the UI follows every theme as soon as
   it uses the tokens. themeAttrs() gives data-deco, data-shape, data-cards, data-bars, data-bg and data-labels.
   Neon is the kit itself: no variables, only its attributes. */
import { THEMES, noiseImage, paperImage } from './themeData';

export { THEMES };
const rgb = (h) => [1, 3, 5].map((i) => parseInt(String(h).slice(i, i + 2), 16) || 0).join(', ');
const rgba = (h, a) => `rgba(${rgb(h)}, ${a})`;

/* Effects replace "Glitch" (styles/theme-effects.css); every theme has its own, a custom theme picks one. */
export const EFFECTS = [
  { id: 'glitch', de: 'Glitch', en: 'Glitch', deText: 'Streifen verrutschen, Farben spalten sich kurz auf.', enText: 'Stripes shift, colours split for a moment.' },
  { id: 'bloom', de: 'Aufblühen', en: 'Bloom', deText: 'Fenster wachsen sanft auf, um Schalter breitet sich ein Ring aus.', enText: 'Windows grow in softly, a ring spreads around switches.' },
  { id: 'aurora', de: 'Polarlicht', en: 'Aurora', deText: 'Inhalte steigen weich auf und leuchten kurz.', enText: 'Content rises softly and glows for a moment.' },
  { id: 'type', de: 'Schreibmaschine', en: 'Typewriter', deText: 'Inhalte erscheinen von links nach rechts wie getippt.', enText: 'Content appears from left to right as if typed.' },
  { id: 'draw', de: 'Zeichnen', en: 'Sketch', deText: 'Zuerst erscheint der Rahmen, dann der Inhalt.', enText: 'The frame appears first, then the content.' },
  { id: 'press', de: 'Druckwalze', en: 'Press', deText: 'Inhalte werden von oben nach unten gedruckt.', enText: 'Content is printed from top to bottom.' },
  { id: 'level', de: 'Pegel', en: 'Level', deText: 'Inhalte schlagen kurz aus wie ein VU-Meter und rasten ein.', enText: 'Content swings like a VU meter and snaps in.' },
  { id: 'wave', de: 'Welle', en: 'Wave', deText: 'Eine weiche Welle legt Inhalte von unten frei.', enText: 'A soft wave reveals content from below.' },
  { id: 'tube', de: 'Röhre', en: 'Tube', deText: 'Inhalte schalten sich an wie ein alter Bildschirm.', enText: 'Content switches on like an old screen.' },
  { id: 'focus', de: 'Fokus', en: 'Focus', deText: 'Inhalte werden aus einer leichten Unschärfe scharf.', enText: 'Content comes into focus from a slight blur.' },
  { id: 'pulse', de: 'Puls', en: 'Pulse', deText: 'Fenster öffnen mit einem kurzen Herzschlag, Schalter pulsieren zweimal.', enText: 'Windows open with a short heartbeat, switches pulse twice.' },
  { id: 'fade', de: 'Blende', en: 'Fade', deText: 'Inhalte blenden schlicht ein.', enText: 'Content simply fades in.' }
];
export const EFFECT_IDS = EFFECTS.map((e) => e.id);

export const BACKGROUNDS = [
  { id: 'plain', de: 'Glatt', en: 'Plain' },
  { id: 'noise', de: 'Rauschen', en: 'Noise' },
  { id: 'paper', de: 'Papier', en: 'Paper' },
  { id: 'grid', de: 'Raster', en: 'Grid' },
  { id: 'scanlines', de: 'Scanlines', en: 'Scanlines' },
  { id: 'dots', de: 'Punkte', en: 'Dots' }
];
// 1.5.145: strength of the background pattern in a custom theme, in per cent (100 = as designed)
export const BG_STRENGTH = { min: 0, max: 200, step: 5, start: 100 };
// 1.5.152: spacing of the dots and grid patterns in a custom theme, in per cent of the designed size (100 = 14 px dots, 24 px grid)
export const BG_SPACING = { min: 50, max: 300, step: 10, start: 100 };
export const BG_SPACED = ['dots', 'grid'];
export const BG_SPACING_PX = { dots: 14, grid: 24 };
export const BAR_STYLES = [
  { id: 'squares', de: 'Vierecke', en: 'Squares' },
  { id: 'dots', de: 'Punkte', en: 'Dots' },
  { id: 'lines', de: 'Striche', en: 'Lines' },
  { id: 'diamonds', de: 'Rauten', en: 'Diamonds' },
  { id: 'center', de: 'Mittellinie', en: 'Centre line' },
  { id: 'solid', de: 'Durchgehend', en: 'Solid' },
  // 1.5.152: solid with round ends; the editor shows it as the switch "Rounded" under Solid, not as its own tile
  { id: 'solid-round', de: 'Durchgehend rund', en: 'Solid rounded', hidden: true }
];
// Only fonts that ship with UPC (styles/theme-fonts.css and the kit fonts).
export const FONTS = ['Chakra Petch', 'IBM Plex Sans', 'JetBrains Mono', 'Archivo', 'Barlow', 'Barlow Condensed', 'DM Mono', 'Figtree', 'Inter', 'Lexend', 'Newsreader', 'Roboto Condensed', 'Share Tech Mono', 'Source Sans 3', 'Space Mono'];
// 1.5.153: chrome = sidebar and account menu (own ground, so a theme can set them apart from the cards)
export const COLOR_KEYS = ['bg', 'surface', 'chrome', 'line', 'text', 'accent', 'ok', 'warn', 'danger'];

// 1.5.128: English names (German names stay for German).
const NAMES_EN = { neon: 'Neon', klar: 'Clear', nordlicht: 'Northern Light', crimson: 'Crimson', blaupause: 'Blueprint', zeitung: 'Newsprint', studio: 'Studio', tiefsee: 'Deep Sea', phosphor: 'Phosphor' };
export function themeLabel(id, language = 'en') {
  const t = THEMES.find((item) => item.id === id);
  if (!t) return 'Neon';
  return language === 'de' ? t.name : (NAMES_EN[t.id] || t.nameEn || t.name); // 1.5.141: nameEn of edition themes
}

export function themeById(id) {
  return THEMES.find((t) => t.id === id) || null;
}

/* ---------------------------------------------------------------- colours */
const HEX = /^#[0-9a-f]{6}$/i;
const hex = (value, fallback) => (HEX.test(String(value || '')) ? String(value).toLowerCase() : fallback);
const parts = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const toHex = (p) => `#${p.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
export function mix(a, b, amount) {
  const x = parts(a); const y = parts(b);
  return toHex(x.map((v, i) => v + (y[i] - v) * amount));
}
export function luminance(h) {
  const [r, g, b] = parts(h).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/* --------------------------------------------------------------- custom */
/** Start values of a custom theme, copied from a fixed theme. */
export function customFromTheme(id, name = '') {
  const t = themeById(id) || THEMES[0];
  const c = t.c;
  const accent = t.id === 'klar' ? '#c3bff5' : (t.fill || c.accent);
  return normalizeCustom({
    name: name || `${t.name} 2`,
    base: t.id,
    colors: {
      bg: c.bg, surface: c.surface, chrome: c.chrome || c.surface, line: c.line, text: c.text || '#c3cdc9', accent,
      ok: t.ok || (t.id === 'neon' ? '#c5ff3a' : accent), warn: c.warn, danger: c.danger
    },
    fonts: { heading: t.d || 'Chakra Petch', text: t.s || 'IBM Plex Sans', numbers: t.m || 'JetBrains Mono' },
    radius: t.r || 0,
    buttonRadius: t.rb || 0,
    bars: t.seg >= 8 ? 'dots' : 'squares',
    background: t.id === 'studio' ? 'noise' : t.id === 'zeitung' ? 'paper' : t.id === 'phosphor' ? 'scanlines' : 'plain',
    effect: t.fx || 'glitch',
    logos: t.logos === 'real',
    backgroundStrength: BG_STRENGTH.start,
    backgroundSpacing: BG_SPACING.start
  });
}

/** Checks and cleans a custom theme (also used for imported files). Only values, never CSS. */
export function normalizeCustom(input) {
  const src = input && typeof input === 'object' ? input : {};
  const neon = { bg: '#070909', surface: '#0d1011', line: '#222a2c', text: '#c3cdc9', accent: '#c5ff3a', ok: '#c5ff3a', warn: '#ffe500', danger: '#ff2d95' };
  const colors = {};
  COLOR_KEYS.forEach((key) => { if (key !== 'chrome') colors[key] = hex(src.colors?.[key], neon[key]); });
  // 1.5.153: missing (older files and themes) = the card colour, so they look as before
  colors.chrome = hex(src.colors?.chrome, colors.surface);
  const font = (value, fallback) => (FONTS.includes(value) ? value : fallback);
  const num = (value, max) => Math.max(0, Math.min(max, Math.round(Number(value) || 0)));
  const pick = (value, list, fallback) => (list.some((item) => item.id === value) ? value : fallback);
  return {
    name: String(src.name || 'Custom').replace(/[<>]/g, '').trim().slice(0, 40) || 'Custom',
    base: themeById(src.base) ? src.base : 'neon',
    colors,
    fonts: {
      heading: font(src.fonts?.heading, 'Chakra Petch'),
      text: font(src.fonts?.text, 'IBM Plex Sans'),
      numbers: font(src.fonts?.numbers, 'JetBrains Mono')
    },
    radius: num(src.radius, 24),
    buttonRadius: num(src.buttonRadius, 24),
    bars: pick(src.bars, BAR_STYLES, 'squares'),
    background: pick(src.background, BACKGROUNDS, 'plain'),
    effect: EFFECT_IDS.includes(src.effect) ? src.effect : 'glitch',
    // 1.5.142: app tiles with the real logo instead of the monogram
    logos: src.logos === true,
    // 1.5.145: strength of the background pattern in per cent; missing (older files and themes) = 100
    backgroundStrength: strength(src.backgroundStrength),
    // 1.5.152: spacing of the dots and grid patterns in per cent; missing (older files and themes) = 100
    backgroundSpacing: spacing(src.backgroundSpacing)
  };
}
function spacing(value) {
  const n = Number(value);
  if (value === undefined || value === null || value === '' || !Number.isFinite(n)) return BG_SPACING.start;
  return Math.max(BG_SPACING.min, Math.min(BG_SPACING.max, Math.round(n / BG_SPACING.step) * BG_SPACING.step));
}
function strength(value) {
  const n = Number(value);
  if (value === undefined || value === null || value === '' || !Number.isFinite(n)) return BG_STRENGTH.start;
  return Math.max(BG_STRENGTH.min, Math.min(BG_STRENGTH.max, Math.round(n)));
}

/* 1.5.139: one text colour, two grounds. A custom theme may have a dark page and a light card (or the other way
   round). Then the chosen text cannot read on both: each ground gets its own ink (text, heading, soft text, accent
   and status colours as text), derived from the contrast. The page ink sits on :root, the card ink on every element
   that paints the card colour (utils/themeInk.js). Fixed themes and custom themes whose page and card are both
   dark or both light stay exactly as before. */
const extreme = (ground) => (contrast(ground, '#000000') >= contrast(ground, '#ffffff') ? '#000000' : '#ffffff');
/** The chosen text where it reads on `ground` (4.5:1), else turned toward black or white until it reads well (7:1). */
export function inkOn(text, ground) {
  return contrast(text, ground) >= 4.5 ? text : readable(text, ground, extreme(ground), 7);
}
/** Colours of the text on one ground (same rules as the page colours of a custom theme). */
function inkColors(k, ground) {
  const text = inkOn(k.text, ground);
  const heading = mix(text, extreme(ground), 0.45);
  const accent = readable(k.accent, ground, heading, 4.5);
  return {
    text, heading, soft: readable(mix(text, ground, 0.38), ground, text, 4.6), strong: readable(mix(k.line, text, 0.3), ground, text, 3),
    accent, on: contrast(accent, '#ffffff') >= 4.5 ? '#ffffff' : mix(accent, '#000000', 0.82)
  };
}
/** True when page and card need their own ink: one is dark and the other light, or the text fails on one of them. */
export function needsTwoInks(colors) {
  const k = colors || {};
  if (!HEX.test(k.bg || '') || !HEX.test(k.surface || '') || !HEX.test(k.text || '')) return false;
  return extreme(k.bg) !== extreme(k.surface) || contrast(k.text, k.bg) < 4.5 || contrast(k.text, k.surface) < 4.5;
}

/** Turns a custom theme into a theme definition (same fields as a fixed theme in themeData.js). */
function customToDefinition(custom) {
  const n = normalizeCustom(custom);
  const k = n.colors;
  const f = n.backgroundStrength / 100;
  const light = luminance(k.bg) > 0.45;
  const toward = light ? '#000000' : '#ffffff';
  const onAccent = contrast(k.accent, '#ffffff') >= 4.5 ? '#ffffff' : mix(k.accent, '#000000', 0.82);
  // the accent as text stays readable on the card; buttons, bars and the active entry keep the chosen colour (--fill)
  const accentText = readable(k.accent, k.surface, mix(k.text, toward, 0.45), 4.5);
  const onAccentText = contrast(accentText, '#ffffff') >= 4.5 ? '#ffffff' : mix(accentText, '#000000', 0.82);
  let c = {
    bg: k.bg, surface: k.surface, line: k.line, strong: readable(mix(k.line, k.text, 0.3), k.bg, k.text, 3), heading: mix(k.text, toward, 0.45),
    text: k.text, soft: readable(mix(k.text, k.bg, 0.38), k.bg, k.text, 4.6), accent: accentText, on: onAccentText, warn: k.warn, danger: k.danger
  };
  let card = null;
  if (needsTwoInks(k)) {
    // 1.5.139: page ink from the page colour, card ink from the card colour
    c = { ...c, ...inkColors(k, k.bg) };
    card = { ...c, ...inkColors(k, k.surface) };
  }
  // 1.5.153: sidebar and account menu with their own colour get their own ink (only when it differs from the card)
  let chrome = null;
  if (k.chrome !== k.surface) {
    c.chrome = k.chrome;
    chrome = { ...c, ...inkColors(k, k.chrome) };
  }
  return {
    id: 'custom', name: n.name, light: light ? 1 : 0, main: 'bg', r: n.radius, rb: n.buttonRadius, caps: 0, weight: 600,
    seg: 0, d: n.fonts.heading, s: n.fonts.text, m: n.fonts.numbers, ok: k.ok, fx: n.effect,
    deco: 'none', cards: 'box', pattern: n.background, bars: n.bars, logos: n.logos ? 'real' : 'monogram',
    // 1.5.135: the grid background is drawing paper too (fine lines, a stronger line every 5 cells)
    // 1.5.145: backgroundStrength scales the pattern (1 = as before)
    grid: rgba(k.line, Number(Math.min(1, 0.35 * f).toFixed(3))), gridMajor: rgba(k.line, Number(Math.min(1, 0.8 * f).toFixed(3))), gridSize: Math.round(BG_SPACING_PX.grid * n.backgroundSpacing / 100), gridEvery: 5, strength: f,
    dotSize: Math.round(BG_SPACING_PX.dots * n.backgroundSpacing / 100),
    c, card, chrome,
    v: { '--fill': k.accent, '--on-fill': onAccent, '--fill-soft': rgba(k.accent, 0.16), '--seg-on': 'var(--fill)', '--selection-bg': k.accent, '--selection-text': onAccent,
      '--nav-active-bg': 'var(--fill)', '--nav-active-fg': 'var(--on-fill)', '--nav-active-line': 'var(--fill)', '--nav-active-icon': 'var(--on-fill)' }
  };
}

/* ------------------------------------------------------------- tokens */
export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
/** Pushes a colour toward `fg` until it reaches the contrast `min` on `bg`. */
export function readable(color, bg, fg, min = 4.5) {
  let out = color;
  for (let step = 0; step < 14 && contrast(out, bg) < min; step += 1) out = mix(out, fg, 0.15);
  return out;
}
const MONO_FONTS = ['JetBrains Mono', 'DM Mono', 'Share Tech Mono', 'Space Mono'];
const svgRocket = (stroke) => `url("data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2024%2024%22%20fill%3D%22none%22%20stroke%3D%22%23${stroke.slice(1)}%22%20stroke-width%3D%221.8%22%20stroke-linecap%3D%22square%22%3E%3Cg%20transform%3D%22rotate%28-45%2012%2012%29%22%3E%3Cpath%20d%3D%22M12.5%2015.5%208.5%2011.5c1.6-4.4%204.8-7.2%2010-7.9.3%200%20.5.2.5.5-.7%205.2-3.5%208.4-7.9%2010z%22%2F%3E%3Cpath%20d%3D%22M8.5%2011.5H5.2l2.4-3.1c.4-.5%201-.8%201.6-.8h2.2%22%2F%3E%3Cpath%20d%3D%22M12.5%2015.5v3.3l3.1-2.4c.5-.4.8-1%20.8-1.6v-2.2%22%2F%3E%3Ccircle%20cx%3D%2215%22%20cy%3D%229%22%20r%3D%221.3%22%2F%3E%3Cpath%20d%3D%22M6.5%2015.5c-1.3.4-2%201.7-2%203.9%202.2%200%203.5-.7%203.9-2%22%2F%3E%3C%2Fg%3E%3C%2Fsvg%3E")`; // same rocket as selfhosted.css
// 1.5.145: t.strength (custom themes, 0 to 2) scales every pattern; fixed themes have none and stay as they are
const st = (t) => (Number.isFinite(t.strength) ? t.strength : 1);
const alpha = (a, t) => Number(Math.min(1, a * st(t)).toFixed(3));
const PATTERNS = {
  noise: (t) => [noiseImage(st(t)), '180px 180px'],
  paper: (t) => [paperImage(st(t)), '240px 240px'],
  // 1.5.135: drawing-paper grid like the Hosting Portal: fine lines every gridSize px, a main line every gridEvery
  // cells (gridMajor, drawn over the fine line). The size list matches the layers, so use longhands only.
  grid: (t) => {
    const s = t.gridSize || 28;
    const lines = (color) => `linear-gradient(${color} 1px, transparent 1px), linear-gradient(90deg, ${color} 1px, transparent 1px)`;
    if (!t.gridMajor) return [lines(t.gridLine), `${s}px ${s}px`];
    const m = s * (t.gridEvery || 5);
    return [`${lines(t.gridMajor)}, ${lines(t.gridLine)}`, `${m}px ${m}px, ${m}px ${m}px, ${s}px ${s}px, ${s}px ${s}px`];
  },
  // dots: below 1 the line colour fades, above 1 it moves toward the text colour (an opaque dot cannot get stronger)
  dots: (t) => {
    const k = st(t);
    const dot = k === 1 ? t.c.line : k < 1 ? rgba(t.c.line, Number(k.toFixed(3))) : mix(t.c.line, t.c.text || t.c.heading, Math.min(1, (k - 1) * 0.6));
    const size = t.dotSize || 14; // 1.5.152: spacing of a custom theme
    return [`radial-gradient(${dot} 1.2px, transparent 1.6px)`, `${size}px ${size}px`];
  },
  scanlines: (t) => [`repeating-linear-gradient(0deg, ${t.light ? `rgba(0, 0, 0, ${st(t) === 1 ? '0.06' : alpha(0.06, t)})` : `rgba(0, 0, 0, ${st(t) === 1 ? '0.32' : alpha(0.32, t)})`} 0 1px, transparent 1px 4px)`, 'auto']
};

/** Terminal colours: background and text of the page, cursor and selection in the accent, the 16 colours
    from the theme colours, pushed toward the text colour until they stay readable (light themes too). */
function terminalTokens(c, ok, light) {
  const bg = c.bg; const fg = c.text; const heading = c.heading; const accent = c.accent;
  const blue = mix(accent, light ? '#1d4ed8' : '#7cc4ff', 0.35);
  const normal = { red: c.danger, green: ok, yellow: c.warn, blue, magenta: mix(c.danger, accent, 0.5), cyan: mix(ok, blue, 0.5) };
  const out = {
    '--term-bg': bg, '--term-fg': fg, '--term-cursor': readable(accent, bg, heading, 3), '--term-cursor-accent': bg,
    '--term-selection': rgba(accent, light ? 0.22 : 0.3),
    '--term-black': readable(light ? heading : c.line, bg, heading, light ? 4.5 : 1), '--term-white': light ? readable(c.soft, bg, heading) : fg,
    '--term-bright-black': readable(c.soft, bg, heading, 3.2), '--term-bright-white': heading
  };
  Object.entries(normal).forEach(([name, color]) => {
    out[`--term-${name}`] = readable(color, bg, heading, 3.2);
    out[`--term-bright-${name}`] = readable(mix(color, light ? '#000000' : '#ffffff', 0.25), bg, heading, 3.2);
  });
  return out;
}

/** 1.5.139: the tokens that colour text, computed for one ground (the page or the card). */
function inkTokens(c, ground, okBase) {
  const onSoft = (col) => readable(col, mix(ground, col, 0.12), c.heading, 4.5);
  const ok = onSoft(okBase || c.accent);
  const info = onSoft(c.info || c.accent);
  const warn = onSoft(c.warn);
  const danger = onSoft(c.danger);
  const accent = readable(readable(c.accent, mix(ground, c.accent, 0.16), c.heading, 4.5), ground, c.heading, 4.5);
  const onAccent = contrast(accent, '#ffffff') >= 4.5 ? '#ffffff' : mix(accent, '#000000', 0.85);
  return {
    '--heading': c.heading, '--text': c.text, '--text-soft': readable(c.soft, mix(ground, accent, 0.12), c.heading, 4.5),
    '--text-faint': readable(c.strong, ground, c.heading, 4.5), '--line-strong': readable(c.strong, ground, c.heading, 3),
    '--neon': accent, '--neon-soft': rgba(accent, 0.12), '--neon-line': rgba(accent, 0.5), '--on-neon': onAccent,
    '--ok': ok, '--ok-soft': rgba(ok, 0.12), '--warn': warn, '--warn-soft': rgba(warn, 0.12),
    '--danger': danger, '--danger-text': danger, '--danger-soft': rgba(danger, 0.12),
    '--info': info, '--info-soft': rgba(info, 0.12), '--info-line': rgba(info, 0.4), '--caret': c.heading,
    '--scrollbar-thumb': c.soft, '--scrollbar-image': svgRocket(c.soft),
    'color-scheme': extreme(ground) === '#000000' ? 'light' : 'dark'
  };
}

/** 1.5.139: page and card ink of a selection, or null when one ink fits both (fixed themes, most custom themes).
    aliases: the tokens of the theme that point at other tokens (var(...)); utils/themeInk.js declares them again
    where the ink changes, so they follow it. */
export function inkScope(selection) {
  const t = definitionOf(selection);
  if (!t || (!t.card && !t.chrome)) return null;
  const all = themeTokens(t);
  const aliases = Object.fromEntries(Object.entries(all).filter(([, value]) => /var\(--/.test(String(value))));
  // 1.5.153: with one ink for page and card, both keep exactly the root values; only the chrome gets its own
  const root = (ground) => Object.fromEntries(Object.keys(inkTokens(t.c, ground, t.ok)).filter((name) => name in all).map((name) => [name, all[name]]));
  const page = t.card ? inkTokens(t.c, t.c.bg, t.ok) : root(t.c.bg);
  const card = t.card ? inkTokens(t.card, t.c.surface, t.ok) : root(t.c.surface);
  const chrome = t.chrome ? inkTokens(t.chrome, t.c.chrome, t.ok) : null;
  // backgrounds: every token of the theme, so utils/themeInk.js can tell which token ends in the card colour
  return { page, card, chrome, aliases, backgrounds: all };
}

/** Every token of a theme definition. A theme that leaves one out gets the derived value, never Neon's. */
export function themeTokens(t) {
  const c = t.c;
  const light = !!t.light;
  // status colours stay readable as text on their own soft background (12 % over the card), WCAG 4.5:1
  const onSoft = (col) => readable(col, mix(c.surface, col, 0.12), c.heading, 4.5);
  const ok = onSoft(t.ok || c.accent);
  const info = onSoft(c.info || c.accent);
  const warn = onSoft(c.warn);
  const danger = onSoft(c.danger);
  const big = t.big || 1;
  const caps = !!t.caps;
  const r = t.r || 0;
  // a button is never rounder than the card it sits in (tiles and emblems fill their card corner)
  const rb = r ? Math.min(t.rb || 0, r) : (t.rb || 0);
  const pattern = t.pattern && t.pattern !== 'plain' && t.strength !== 0 ? (PATTERNS[t.pattern] || (() => null))({ ...t, gridLine: t.grid || rgba(c.line, 0.6) }) : null;
  // 1.5.134: with a page pattern the main area stays see-through, so the pattern on the body runs behind the cards
  const mainBg = pattern && (t.main || 'bg') === 'bg' ? 'transparent' : { bg: 'var(--bg)', surface: 'var(--surface)', none: 'transparent' }[t.main || 'bg'];
  const onDanger = contrast(c.danger, '#ffffff') >= 4.5 ? '#ffffff' : mix(c.danger, '#000000', 0.85);
  // the accent is also text (links, active tabs, counts) on the card and on its own soft fill: keep it readable, 4.5:1
  // on the card and on the page (chips and counts sit on both)
  const accent = readable(readable(c.accent, mix(c.surface, c.accent, 0.16), c.heading, 4.5), mix(c.bg, c.accent, 0.16), c.heading, 4.5);
  const onAccent = accent === c.accent ? c.on : (contrast(accent, '#ffffff') >= 4.5 ? '#ffffff' : mix(accent, '#000000', 0.85));
  const tok = {
    '--bg': c.bg, '--surface': c.surface, '--surface-raised': 'var(--surface)', '--panel': 'var(--surface)', '--field': 'var(--bg)', '--track': 'var(--line)',
    '--line': c.line, '--line-strong': readable(readable(c.strong, c.surface, c.heading, 3), c.bg, c.heading, 3), '--text-faint': readable(readable(c.strong, c.surface, c.heading, 4.5), c.bg, c.heading, 4.5), '--heading': c.heading, '--text': c.text, '--text-soft': readable(c.soft, mix(c.surface, c.accent, 0.12), c.heading, 4.5), '--muted': 'var(--text-soft)',
    '--neon': accent, '--neon-soft': rgba(accent, 0.12), '--neon-line': rgba(accent, 0.5), '--on-neon': onAccent,
    '--fill': 'var(--neon)', '--on-fill': 'var(--on-neon)', '--fill-soft': 'var(--neon-soft)',
    '--ok': ok, '--ok-soft': rgba(ok, 0.12), '--warn': warn, '--warn-soft': rgba(warn, 0.12),
    '--danger': danger, '--danger-text': danger, '--danger-soft': rgba(danger, 0.12), '--on-danger': onDanger,
    '--info': info, '--info-soft': rgba(info, 0.12), '--info-line': rgba(info, 0.4),
    '--grid-line': t.grid || 'transparent', '--overlay': light ? 'rgba(40, 42, 50, 0.35)' : 'rgba(0, 0, 0, 0.72)',
    '--selection-bg': c.accent, '--selection-text': c.on, '--caret': c.heading,
    '--scrollbar-thumb': c.soft, '--scrollbar-thumb-hover': c.accent, '--scrollbar-track': 'transparent',
    '--scrollbar-image': svgRocket(c.soft), '--scrollbar-image-hover': svgRocket(c.accent),
    '--glow': 'none', '--glow-focus': '0 0 0 0 transparent', '--lift': 'none', '--status-light-glow': 'none',
    '--focus-ring': '0 0 0 2px var(--bg), 0 0 0 4px var(--neon)', '--portal-primary-strong': 'var(--neon)', '--portal-accent-strong': 'var(--neon)',
    '--sw-off': 'var(--field)', '--sw-knob': 'var(--text-soft)', '--sw-knob-on': t.knob || 'var(--on-fill)',
    '--nav-active-bg': 'var(--neon-soft)', '--nav-active-fg': 'var(--neon)', '--nav-active-line': 'color-mix(in srgb, var(--neon) 28%, var(--line))', '--nav-active-icon': 'var(--nav-active-fg)',
    '--nav-active-decoration': 'none', '--subnav-active-bg': 'var(--fill-soft)', '--subnav-active-fg': 'var(--heading)', '--nav-marker': 'none', '--nav-font': 'var(--font-display)',
    '--nav-size': `${Math.round((caps ? 14 : 15) * big)}px`, '--btn-size': `${Math.round((caps ? 14 : 15) * big)}px`,
    '--heading-spacing': caps ? '.04em' : '-.005em', '--title-spacing': caps ? '.03em' : '-.01em', '--type-zoom': String(big),
    '--label-transform': caps ? 'uppercase' : 'none', '--label-spacing': caps ? '1' : '0', '--label-size': caps ? '11px' : '13px', '--brand-sub-size': caps ? '9px' : '11px',
    '--seg-on': 'var(--neon)', '--seg-on-2': 'var(--seg-on)', '--seg-on-3': 'var(--seg-on)', '--seg-on-4': 'var(--seg-on)', '--seg-off': 'var(--line)', '--seg-off-line': 'transparent',
    '--status-light': 'var(--ok)', '--warn-mark': 'var(--warn)', '--danger-mark': 'var(--danger)', '--badge-fill': '0%',
    '--icon-accent': 'var(--neon)', '--icon-tile-bg': r ? 'var(--neon-soft)' : 'transparent', '--chip-active-bg': 'var(--neon-soft)', '--chip-active-line': 'var(--neon)',
    '--field-ring-color': 'var(--neon)', '--field-ring-width': '1px',
    '--bw-card': '1px', '--bw-control': '1px', '--card-line-top': 'var(--line)',
    '--main-area-bg': mainBg, '--main-area-line': t.main === 'bg' || t.main === 'none' ? 'transparent' : 'var(--line)',
    '--chrome-bg': c.chrome || 'var(--surface)', '--sidebar-bg': 'var(--chrome-bg)', '--sidebar-line': 'var(--line)',
    '--topbar-bg': mainBg === 'transparent' ? 'var(--bg)' : mainBg, '--topbar-sticky-bg': mainBg === 'transparent' ? 'var(--bg)' : mainBg, '--topbar-pattern': pattern && t.main !== 'surface' ? 'var(--page-pattern)' : 'none',
    '--page-pattern': pattern ? pattern[0] : 'none', '--page-pattern-size': pattern ? pattern[1] : 'auto',
    '--bk-a': 'var(--neon)', '--bk-b': 'var(--line-strong)', '--bk-size': '12px', '--bk-w': '2px',
    '--r-card': `${r}px`, '--r-control': `${rb}px`, '--r-button': 'var(--r-control)', '--r-small': `${Math.min(rb, 10)}px`,
    '--r-pill': r || rb ? '999px' : '0px', '--r-inner': `${Math.max(r - 4, 0)}px`, '--r-seg': `${t.seg || 0}px`,
    '--font-display': `"${t.d}", sans-serif`, '--font-sans': `"${t.s}", sans-serif`, '--font-mono': `"${t.m}", monospace`, '--font-numbers': 'var(--font-display)',
    '--term-font': `"${MONO_FONTS.includes(t.m) ? t.m : 'JetBrains Mono'}", ui-monospace, monospace`,
    '--chart-1': 'var(--neon)', '--chart-2': 'var(--info)', '--chart-3': 'var(--warn)', '--chart-4': 'var(--ok)', '--chart-5': 'var(--danger)', '--chart-6': 'var(--text-soft)', '--chart-grid': 'var(--line)',
    ...terminalTokens(c, ok, light),
    'color-scheme': light ? 'light' : 'dark'
  };
  // 1.5.139: page and card have their own ink: the root carries the page ink (cards get theirs from utils/themeInk.js)
  const page = t.card ? inkTokens(c, c.bg, t.ok) : null;
  if (page) delete page['color-scheme'];
  return { ...tok, ...(page || {}), ...(t.v || {}) };
}

/** Attributes on <html> for the style variants of a theme. */
export function themeAttrs(selection) {
  const t = definitionOf(selection);
  if (!t || t.id === 'neon') return { deco: 'neon', shape: 'square', cards: 'box', bars: 'squares', bg: 'grid', labels: 'caps', logos: 'monogram' };
  return {
    deco: t.deco || 'none',
    shape: (t.r || t.rb) ? 'round' : 'square',
    cards: t.cards || 'box',
    bars: t.bars || 'squares',
    bg: t.pattern || 'plain',
    // labels in capitals (Neon, Blueprint, Phosphor) or plain text at a readable size
    labels: t.caps ? 'caps' : 'plain',
    // 1.5.142: app tiles with the real logo (themes with logos: real) or the monogram
    logos: t.logos === 'real' ? 'real' : 'monogram'
  };
}

function definitionOf(selection) {
  if (selection && typeof selection === 'object') return customToDefinition(normalizeCustom(selection));
  return themeById(selection);
}

/** CSS for a fixed theme (by id) or a custom theme (object). Neon gives ''. */
export function buildThemeCss(selection) {
  const t = definitionOf(selection);
  if (!t || t.id === 'neon') return '';
  const body = Object.entries(themeTokens(t)).map(([name, value]) => `${name}:${value}`).join(';');
  // :root for the page itself, body for the kit (it repeats its tokens on html body)
  return `:root:root,html:root body.upc-th.upc-th{${body}}`;
}

/** Effect of a selection: fixed theme or custom theme. */
export function effectOf(selection) {
  if (selection && typeof selection === 'object') return normalizeCustom(selection).effect;
  return themeById(selection)?.fx || 'glitch';
}
