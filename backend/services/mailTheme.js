// 1.5.127: e-mails in the portal theme. The templates are written in the Neon kit; this module
// swaps the kit's colours, fonts, capitals and corners for those of the portal theme
// (services/themeService.getMailTheme). Neon leaves a mail unchanged.
// 1.5.130: colours, fonts and corners come from the portal's theme tokens (mailTokens.json, written by
// frontend/scripts/theme-mail-tokens.mjs from src/themes/themeCss.js; npm run theme-lint checks it is current).
const PALETTES = require('./mailTokens.json');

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

const BLACK = '#000000'; // theme-fest: Mischfarbe wie in themeCss.js
const WHITE = '#ffffff'; // theme-fest: Mischfarbe wie in themeCss.js

function ratio(a, b) {
  const lin = (h) => { const v = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const [x, y] = [lin(a), lin(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

/** Palette of a custom theme, built the same way as in the portal. */
function customPalette(custom) {
  const k = custom.colors;
  const lum = (h) => { const v = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
  const light = lum(k.bg) > 0.5;
  // text in the accent or a status colour stays readable on the card (WCAG 4.5:1), as in the portal
  const readable = (color) => { let c = color; for (let i = 0; i < 14 && ratio(c, k.surface) < 4.5; i += 1) c = mix(c, light ? BLACK : WHITE, 0.15); return c; };
  // 1.5.139: page and card of different brightness (or a text that fails on the card): the mail text takes the
  // card ink of the portal (chosen text, else turned toward black or white, 7:1)
  const extreme = (g) => (ratio(g, BLACK) >= ratio(g, WHITE) ? BLACK : WHITE);
  const twoInks = extreme(k.bg) !== extreme(k.surface) || ratio(k.text, k.bg) < 4.5 || ratio(k.text, k.surface) < 4.5;
  if (twoInks) {
    const toward = extreme(k.surface);
    let text = k.text;
    if (ratio(text, k.surface) < 4.5) for (let i = 0; i < 14 && ratio(text, k.surface) < 7; i += 1) text = mix(text, toward, 0.15);
    const heading = mix(text, toward, 0.45);
    let muted = mix(text, k.surface, 0.38);
    for (let i = 0; i < 14 && ratio(muted, k.surface) < 4.6; i += 1) muted = mix(muted, text, 0.15);
    const onCard = (color) => { let c = color; for (let i = 0; i < 14 && ratio(c, k.surface) < 4.5; i += 1) c = mix(c, heading, 0.15); return c; };
    // brand line and footer stand outside the card: the mail keeps one ground (the card colour) so they read too
    return {
      bg: k.surface, surface: k.surface, line: k.line, strong: mix(k.line, text, 0.3), heading, text, muted, accent: onCard(k.accent), fill: k.accent,
      on: lum(k.accent) > 0.45 ? mix(k.accent, BLACK, 0.82) : WHITE, ok: onCard(k.ok), warn: onCard(k.warn), danger: onCard(k.danger), caps: false, deco: 'none',
      radius: custom.radius, buttonRadius: custom.buttonRadius, fonts: [custom.fonts.heading, custom.fonts.text, custom.fonts.numbers], light: toward === BLACK
    };
  }
  return {
    bg: k.bg, surface: k.surface, line: k.line, strong: mix(k.line, k.text, 0.3), heading: mix(k.text, light ? BLACK : WHITE, 0.45),
    text: k.text, muted: mix(k.text, k.bg, 0.38), accent: readable(k.accent), fill: k.accent, on: lum(k.accent) > 0.45 ? mix(k.accent, BLACK, 0.82) : WHITE,
    ok: readable(k.ok), warn: readable(k.warn), danger: readable(k.danger), caps: false, deco: 'none', radius: custom.radius, buttonRadius: custom.buttonRadius,
    fonts: [custom.fonts.heading, custom.fonts.text, custom.fonts.numbers], light
  };
}

function paletteOf(theme) {
  if (!theme) return null;
  if (theme.id === 'custom' && theme.custom) return customPalette(theme.custom);
  if (PALETTES[theme.id]) return PALETTES[theme.id];
  // 1.5.141: themes of an edition bring their own mail values
  try { return require('../editions').themes()?.mailPalettes?.[theme.id] || null; } catch (_) { return null; }
}

/**
 * html: finished mail in the Neon kit. kit: the KIT colours, fonts: { sans, display, mono }.
 * Every kit colour and font is replaced by its counterpart in the theme.
 */
function applyMailTheme(html, theme, kit, fonts) {
  const p = paletteOf(theme);
  if (!p) return html;
  const pairs = [
    [kit.success, p.ok], [kit.field, p.bg], [kit.accentSoft, p.bg], [kit.buttonText, p.on], [kit.body, p.bg], [kit.shell, p.surface], [kit.card, p.surface],
    [kit.lineStrong, p.strong], [kit.line, p.line], [kit.heading, p.heading], [kit.text, p.text], [kit.muted, p.muted],
    [kit.warning, p.warn], [kit.danger, p.danger], [kit.info, p.accent],
    [fonts.display, stack(p.fonts[0])], [fonts.sans, stack(p.fonts[1])], [fonts.mono, stack(p.fonts[2])]
  ];
  let out = html;
  // the button: filled with the theme's fill colour and its corners
  out = out.split(`background:${kit.accent};border:1px solid ${kit.accent};`).join(`background:${p.fill};border:1px solid ${p.fill};border-radius:${p.buttonRadius}px;`);
  // the card: corners of the theme, no neon corner brackets when the theme is round
  out = out.split(`background:${kit.card};border:1px solid ${kit.line};padding:0;`).join(`background:${kit.card};border:1px solid ${kit.line};border-radius:${p.radius}px;padding:0;`);
  // 1.5.149: the status symbol above the title takes the control corners of the theme
  out = out.split('width:40px;height:40px;border-radius:0;').join(`width:40px;height:40px;border-radius:${p.buttonRadius}px;`);
  // corner brackets only where the portal has them (Blueprint, Phosphor; Neon is the template itself)
  if (p.radius || p.deco !== 'brackets') out = out.replace(/<div style="width:12px;height:12px;font-size:0;line-height:0;[^"]*">&nbsp;<\/div>/g, '');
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
