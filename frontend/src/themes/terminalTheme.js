// 1.5.128: terminal colours from the active theme. Background and text follow the page,
// cursor and selection the accent, the 16 ANSI colours are built from the theme colours and
// pushed toward the text colour until they stay readable on the background (light themes too).
import { mix, luminance } from './themeCss';

const HEX = /^#[0-9a-f]{6}$/i;
const contrast = (a, b) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
function readable(color, bg, fg, min = 3.2) {
  let out = color;
  for (let step = 0; step < 10 && contrast(out, bg) < min; step += 1) out = mix(out, fg, 0.18);
  return out;
}
const toRgba = (h, a) => `rgba(${[1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(', ')}, ${a})`;

/** Theme for xterm.js; `base` is the Neon kit palette used when no theme colours are readable. */
export function terminalTheme(base) {
  try {
    if (document.documentElement.getAttribute('data-theme') === 'neon' || !document.body.classList.contains('upc-th')) return { ...base };
    const css = getComputedStyle(document.body);
    const v = (name, fallback) => { const value = css.getPropertyValue(name).trim(); return HEX.test(value) ? value.toLowerCase() : fallback; };
    const bg = v('--bg', base.background);
    const fg = v('--text', base.foreground);
    const heading = v('--heading', fg);
    const accent = v('--neon', base.cursor);
    const ok = v('--ok', accent);
    const warn = v('--warn', base.yellow);
    const danger = v('--danger', base.red);
    const line = v('--line', base.black);
    const soft = v('--text-soft', fg);
    const light = luminance(bg) > 0.45;
    const blue = mix(accent, light ? '#1d4ed8' : '#7cc4ff', 0.35);
    const magenta = mix(danger, accent, 0.5);
    const cyan = mix(ok, blue, 0.5);
    const normal = { red: danger, green: ok, yellow: warn, blue, magenta, cyan };
    const theme = {
      background: bg,
      foreground: fg,
      cursor: readable(accent, bg, heading, 2),
      cursorAccent: bg,
      selectionBackground: toRgba(accent, light ? 0.22 : 0.3),
      selectionInactiveBackground: toRgba(accent, 0.14),
      black: light ? heading : line,
      white: light ? soft : fg,
      brightBlack: readable(soft, bg, heading),
      brightWhite: heading
    };
    Object.entries(normal).forEach(([name, color]) => {
      theme[name] = readable(color, bg, heading);
      const bright = mix(color, light ? '#000000' : '#ffffff', 0.25);
      theme[`bright${name[0].toUpperCase()}${name.slice(1)}`] = readable(bright, bg, heading);
    });
    if (light) theme.black = readable(theme.black, bg, heading);
    return theme;
  } catch (_) {
    return { ...base };
  }
}
