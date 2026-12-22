// 1.5.127: e-mails in the portal theme. The templates are written in the Neon kit; this module
// swaps the kit's colours, fonts, capitals and corners for those of the portal theme
// (services/themeService.getMailTheme). Neon leaves a mail unchanged.
const PALETTES = 
{
 "klar": {
  "bg": "#f5f4fb",
  "surface": "#ffffff",
  "line": "#e4e2f0",
  "strong": "#bdb9d6",
  "heading": "#2b2947",
  "text": "#46445f",
  "muted": "#686583",
  "accent": "#504a9e",
  "fill": "#c3bff5",
  "on": "#2b2947",
  "ok": "#1f684b",
  "warn": "#875200",
  "danger": "#a5344e",
  "caps": false,
  "radius": 12,
  "buttonRadius": 9,
  "fonts": [
   "Figtree",
   "Figtree",
   "Figtree"
  ],
  "light": true
 },
 "nordlicht": {
  "bg": "#0d1120",
  "surface": "#161b30",
  "line": "#2a3150",
  "strong": "#525d86",
  "heading": "#eef5ff",
  "text": "#c6cfe4",
  "muted": "#8f9bbd",
  "accent": "#a8d2ff",
  "fill": "#a8d2ff",
  "on": "#0c1a2e",
  "ok": "#7ee0b0",
  "warn": "#f4c56a",
  "danger": "#ff8fa3",
  "caps": false,
  "radius": 18,
  "buttonRadius": 20,
  "fonts": [
   "Lexend",
   "Lexend",
   "Lexend"
  ],
  "light": false
 },
 "crimson": {
  "bg": "#121214",
  "surface": "#1a1a1c",
  "line": "#3a3a3f",
  "strong": "#55555c",
  "heading": "#f5f3f3",
  "text": "#cfcccd",
  "muted": "#a09da1",
  "accent": "#e08088",
  "fill": "#e08088",
  "on": "#1a1012",
  "ok": "#7cc7ac",
  "warn": "#e9c27a",
  "danger": "#ff5468",
  "caps": false,
  "radius": 14,
  "buttonRadius": 12,
  "fonts": [
   "Space Mono",
   "Inter",
   "Inter"
  ],
  "light": false
 },
 "blaupause": {
  "bg": "#0b3a82",
  "surface": "#0f438f",
  "line": "#5b8ace",
  "strong": "#9dbde8",
  "heading": "#ffffff",
  "text": "#dce9fb",
  "muted": "#b3cdf0",
  "accent": "#ffffff",
  "fill": "#ffffff",
  "on": "#0b3a82",
  "ok": "#93efb4",
  "warn": "#ffd84a",
  "danger": "#ffb3a6",
  "caps": true,
  "radius": 0,
  "buttonRadius": 0,
  "fonts": [
   "Barlow Condensed",
   "Barlow",
   "Share Tech Mono"
  ],
  "light": false
 },
 "zeitung": {
  "bg": "#efede6",
  "surface": "#efede6",
  "line": "#c3c7bf",
  "strong": "#6d736a",
  "heading": "#14170f",
  "text": "#33382e",
  "muted": "#5c6257",
  "accent": "#14523a",
  "fill": "#14523a",
  "on": "#ffffff",
  "ok": "#1f6b45",
  "warn": "#8a5a00",
  "danger": "#b3261e",
  "caps": false,
  "radius": 0,
  "buttonRadius": 0,
  "fonts": [
   "Newsreader",
   "Source Sans 3",
   "Source Sans 3"
  ],
  "light": true
 },
 "studio": {
  "bg": "#c9cbc8",
  "surface": "#dfe0dd",
  "line": "#aeb1ad",
  "strong": "#6f736f",
  "heading": "#1a1b1a",
  "text": "#343634",
  "muted": "#535753",
  "accent": "#d63c00",
  "fill": "#d63c00",
  "on": "#ffffff",
  "ok": "#1c6136",
  "warn": "#7a5200",
  "danger": "#a3123a",
  "caps": false,
  "radius": 6,
  "buttonRadius": 99,
  "fonts": [
   "Archivo",
   "Archivo",
   "DM Mono"
  ],
  "light": true
 },
 "tiefsee": {
  "bg": "#06191d",
  "surface": "#0b252a",
  "line": "#17404a",
  "strong": "#3b6f78",
  "heading": "#e9fbf8",
  "text": "#bfe1dd",
  "muted": "#7fa9a6",
  "accent": "#ff8f78",
  "fill": "#ff8f78",
  "on": "#2a0d07",
  "ok": "#5fe0c0",
  "warn": "#ffd27a",
  "danger": "#ff5f7e",
  "caps": false,
  "radius": 14,
  "buttonRadius": 22,
  "fonts": [
   "Barlow",
   "Barlow",
   "DM Mono"
  ],
  "light": false
 },
 "phosphor": {
  "bg": "#060b04",
  "surface": "#0b1608",
  "line": "#22461b",
  "strong": "#3a8a2c",
  "heading": "#52f03c",
  "text": "#43d034",
  "muted": "#2f9126",
  "accent": "#52f03c",
  "fill": "#52f03c",
  "on": "#071204",
  "ok": "#9cf06a",
  "warn": "#ffc94a",
  "danger": "#ff6a4a",
  "caps": true,
  "radius": 0,
  "buttonRadius": 0,
  "fonts": [
   "Roboto Condensed",
   "Share Tech Mono",
   "Share Tech Mono"
  ],
  "light": false
 }
}
;

const FALLBACK = {
  Newsreader: "Georgia,'Times New Roman',serif",
  'Space Mono': "Consolas,'Courier New',monospace",
  'Share Tech Mono': "Consolas,'Courier New',monospace",
  'DM Mono': "Consolas,'Courier New',monospace",
  'JetBrains Mono': "Consolas,'SFMono-Regular',Menlo,monospace"
};
const stack = (font) => `'${font}',${FALLBACK[font] || "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"}`;

function mix(a, b, amount) {
  const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const x = p(a); const y = p(b);
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * amount).toString(16).padStart(2, '0')).join('')}`;
}

/** Palette of a custom theme, built the same way as in the portal. */
function customPalette(custom) {
  const k = custom.colors;
  const lum = (h) => { const v = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const light = lum(k.bg) > 0.5;
  return {
    bg: k.bg, surface: k.surface, line: k.line, strong: mix(k.line, k.text, 0.3), heading: mix(k.text, light ? '#000000' : '#ffffff', 0.45),
    text: k.text, muted: mix(k.text, k.bg, 0.38), accent: k.accent, fill: k.accent, on: lum(k.accent) > 0.45 ? mix(k.accent, '#000000', 0.82) : '#ffffff',
    ok: k.ok, warn: k.warn, danger: k.danger, caps: false, radius: custom.radius, buttonRadius: custom.buttonRadius,
    fonts: [custom.fonts.heading, custom.fonts.text, custom.fonts.numbers], light
  };
}

function paletteOf(theme) {
  if (!theme) return null;
  if (theme.id === 'custom' && theme.custom) return customPalette(theme.custom);
  return PALETTES[theme.id] || null;
}

/**
 * html: finished mail in the Neon kit. kit: the KIT colours, fonts: { sans, display, mono }.
 * Every kit colour and font is replaced by its counterpart in the theme.
 */
function applyMailTheme(html, theme, kit, fonts) {
  const p = paletteOf(theme);
  if (!p) return html;
  const pairs = [
    [kit.accentSoft, p.bg], [kit.buttonText, p.on], [kit.body, p.bg], [kit.shell, p.surface], [kit.card, p.surface],
    [kit.lineStrong, p.strong], [kit.line, p.line], [kit.heading, p.heading], [kit.text, p.text], [kit.muted, p.muted],
    [kit.warning, p.warn], [kit.danger, p.danger], [kit.info, p.accent],
    [fonts.display, stack(p.fonts[0])], [fonts.sans, stack(p.fonts[1])], [fonts.mono, stack(p.fonts[2])]
  ];
  let out = html;
  // the button: filled with the theme's fill colour and its corners
  out = out.split(`background:${kit.accent};border:1px solid ${kit.accent};`).join(`background:${p.fill};border:1px solid ${p.fill};border-radius:${p.buttonRadius}px;`);
  // the card: corners of the theme, no neon corner brackets when the theme is round
  out = out.split(`background:${kit.card};border:1px solid ${kit.line};padding:0;`).join(`background:${kit.card};border:1px solid ${kit.line};border-radius:${p.radius}px;padding:0;`);
  if (p.radius) out = out.replace(/<div style="width:12px;height:12px;font-size:0;line-height:0;[^"]*">&nbsp;<\/div>/g, '');
  out = out.split(kit.accent).join(p.accent);
  for (const [from, to] of pairs) if (from && to) out = out.split(from).join(to);
  if (p.light) out = out.split('content="dark"').join('content="light"');
  if (!p.caps) {
    out = out.replace(/text-transform:uppercase;?/g, '').replace(/letter-spacing:\.(14|24|08|06|04|03)em;?/g, '')
      .replace('ULTIMATE PRIVATE CLOUD', 'Ultimate Private Cloud');
  }
  return out;
}

module.exports = { applyMailTheme, paletteOf };
