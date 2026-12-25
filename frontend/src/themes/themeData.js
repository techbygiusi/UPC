/* 1.5.127: theme data (colours, fonts, shapes per theme).
   1.5.130: only values. Every theme gives its colours (c), fonts (d, s, m), corners (r cards, rb buttons and
   fields), capitals (caps), segment rounding (seg), effect (fx) and, where it differs from the defaults that
   themeCss.js derives, single token values (v). deco: neon | brackets | none, cards: box | rule,
   pattern: plain | grid | noise | paper | scanlines | dots. No CSS rules here.
   1.5.142: logos: real = app tiles show the real logo (unchanged, no filter) instead of the monogram.
   1.5.145: noiseImage()/paperImage() give the same patterns at another strength (1 = NOISE/PAPER). */
export const NOISE = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.95' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 .2 0 0 0 0 .2 0 0 0 0 .2 0 0 0 -.55 .36'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")";
export const PAPER = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='240'%3E%3Cfilter id='p'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.05 .5' numOctaves='3' seed='4' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 .35 0 0 0 0 .32 0 0 0 0 .25 0 0 0 -.9 .33'/%3E%3C/filter%3E%3Cpattern id='d' width='6' height='6' patternUnits='userSpaceOnUse' patternTransform='rotate(45)'%3E%3Ccircle cx='3' cy='3' r='.8' fill='%2314170f' fill-opacity='.05'/%3E%3C/pattern%3E%3Crect width='100%25' height='100%25' filter='url(%23p)'/%3E%3Crect width='100%25' height='100%25' fill='url(%23d)'/%3E%3C/svg%3E\")";
const f3 = (x) => String(Number(x.toFixed(3))).replace(/^0\./, '.').replace(/^-0\./, '-.');
/** The noise pattern with its strength k (0 to 2): only the alpha row of the filter is scaled. */
export function noiseImage(k = 1) {
  if (k === 1) return NOISE;
  return NOISE.replace("0 0 0 -.55 .36", `0 0 0 ${f3(-0.55 * k)} ${f3(0.36 * k)}`);
}
/** The paper pattern with its strength k (0 to 2): fibres and dots get k times their opacity. */
export function paperImage(k = 1) {
  if (k === 1) return PAPER;
  return PAPER.replace("0 0 0 -.9 .33", `0 0 0 ${f3(-0.9 * k)} ${f3(0.33 * k)}`).replace("fill-opacity='.05'", `fill-opacity='${f3(Math.min(1, 0.05 * k))}'`);
}
export const THEMES = [
 {
  "id": "neon",
  "name": "Neon",
  "mood": "Hacker-Look: fast schwarz, Neongrün, eckig",
  "fonts": "Chakra Petch, IBM Plex Sans, JetBrains Mono",
  "c": {
   "bg": "#070909",
   "surface": "#0d1011",
   "line": "#222a2c",
   "heading": "#f0f5ee",
   "soft": "#8b9895",
   "accent": "#c5ff3a",
   "warn": "#ffe500",
   "danger": "#ff2d95"
  },
  "fx": "glitch"
 },
 {
  "id": "klar",
  "logos": "real",
  "name": "Klar",
  "mood": "Hell und ruhig: Pastellfarben, weiche Ecken",
  "fonts": "Figtree",
  "d": "Figtree",
  "s": "Figtree",
  "m": "Figtree",
  "c": {
   "bg": "#f5f4fb",
   "surface": "#ffffff",
   "line": "#e4e2f0",
   "strong": "#bdb9d6",
   "heading": "#2b2947",
   "text": "#46445f",
   "soft": "#686583",
   "accent": "#504a9e",
   "on": "#2b2947",
   "warn": "#875200",
   "danger": "#a5344e"
  },
  "pal": [
   [
    "Seite",
    "#f5f4fb"
   ],
   [
    "Karte",
    "#ffffff"
   ],
   [
    "Akzent",
    "#c3bff5"
   ],
   [
    "OK",
    "#aee3cb"
   ],
   [
    "Warnung",
    "#ffcfa8"
   ],
   [
    "Fehler",
    "#f9b8c5"
   ],
   [
    "Info",
    "#aed8f7"
   ]
  ],
  "ok": "#1f684b",
  "light": 1,
  "main": "bg",
  "r": 12,
  "rb": 9,
  "caps": 0,
  "seg": 3,
  "fx": "bloom",
  "v": {
   "--fill": "#c3bff5",
   "--on-fill": "#2b2947",
   "--fill-soft": "#e6e4fc",
   "--on-neon": "#ffffff",
   "--nav-active-bg": "#e6e4fc",
   "--nav-active-fg": "#2b2947",
   "--nav-active-line": "#e6e4fc",
   "--nav-active-icon": "#2b2947",
   "--seg-on": "#c3bff5",
   "--seg-off": "#eeedf5",
   "--seg-on-2": "#aed8f7",
   "--seg-on-3": "#ffcfa8",
   "--seg-on-4": "#aee3cb",
   "--status-light": "#8fd6b6",
   "--warn-mark": "#ffcfa8",
   "--danger-mark": "#f9b8c5",
   "--ok-soft": "#d3f1e3",
   "--danger-soft": "#fde0e6",
   "--warn-soft": "#ffe6d1",
   "--info": "#205a86",
   "--info-soft": "#dbeefc",
   "--badge-fill": "100%",
   "--icon-accent": "#a29ced",
   "--chip-active-bg": "#e6e4fc",
   "--chip-active-line": "#c3bff5",
   "--icon-tile-bg": "#e6e4fc",
   "--field-ring-color": "#e6e4fc",
   "--field-ring-width": "3px",
   "--selection-bg": "#c3bff5",
   "--selection-text": "#2b2947"
  },
  "deco": "none"
 },
 {
  "id": "nordlicht",
  "logos": "real",
  "name": "Nordlicht",
  "mood": "Polarnacht: Nachtblau, Pastell-Hellblau, runde Formen",
  "fonts": "Lexend",
  "d": "Lexend",
  "s": "Lexend",
  "m": "Lexend",
  "c": {
   "bg": "#0d1120",
   "surface": "#161b30",
   "line": "#2a3150",
   "strong": "#525d86",
   "heading": "#eef5ff",
   "text": "#c6cfe4",
   "soft": "#8f9bbd",
   "accent": "#a8d2ff",
   "on": "#0c1a2e",
   "warn": "#f4c56a",
   "danger": "#ff8fa3"
  },
  "ok": "#7ee0b0",
  "main": "bg",
  "r": 18,
  "rb": 20,
  "caps": 0,
  "seg": 9,
  "weight": 500,
  "fx": "aurora"
 },
 {
  "id": "crimson",
  "logos": "real",
  "name": "Crimson",
  "mood": "Dunkelgrau mit Pastellrot, kräftige Rahmen",
  "fonts": "Space Mono, Inter",
  "d": "Space Mono",
  "s": "Inter",
  "m": "Inter",
  "c": {
   "bg": "#121214",
   "surface": "#1a1a1c",
   "line": "#3a3a3f",
   "strong": "#55555c",
   "heading": "#f5f3f3",
   "text": "#cfcccd",
   "soft": "#a09da1",
   "accent": "#e08088",
   "on": "#1a1012",
   "warn": "#e9c27a",
   "danger": "#ff5468"
  },
  "ok": "#7cc7ac",
  "main": "bg",
  "r": 14,
  "rb": 12,
  "caps": 0,
  "seg": 3,
  "weight": 700,
  "fx": "pulse",
  "v": {
   "--bw-card": "1px",
   "--bw-control": "2px",
   "--nav-size": "14px",
   "--btn-size": "14px",
   "--heading-spacing": "-.03em",
   "--nav-active-bg": "var(--neon)",
   "--nav-active-fg": "var(--on-neon)",
   "--nav-active-line": "var(--neon)"
  }
 },
 {
  "id": "blaupause",
  "name": "Blaupause",
  "mood": "Technische Zeichnung: weiße Linien auf Blau",
  "fonts": "Barlow Condensed, Barlow, Share Tech Mono",
  "d": "Barlow Condensed",
  "s": "Barlow",
  "m": "Share Tech Mono",
  "c": {
   "bg": "#0b3a82",
   "surface": "#0f438f",
   "line": "#5b8ace",
   "strong": "#9dbde8",
   "heading": "#ffffff",
   "text": "#dce9fb",
   "soft": "#b3cdf0",
   "accent": "#ffffff",
   "on": "#0b3a82",
   "warn": "#ffd84a",
   "danger": "#ffb3a6"
  },
  "ok": "#93efb4",
  "main": "none",
  "r": 0,
  "rb": 0,
  "caps": 1,
  "seg": 0,
  "big": 1.12,
  "grid": "rgba(255,255,255,.05)",
  "gridMajor": "rgba(255,255,255,.18)",
  "gridSize": 24,
  "gridEvery": 5,
  "fx": "draw",
  "v": {
   "--bk-a": "#ffffff",
   "--bk-b": "#ffffff",
   "--bk-size": "17px",
   "--bk-w": "1px",
   "--seg-off": "transparent",
   "--seg-off-line": "var(--line)"
  },
  "deco": "brackets",
  "pattern": "grid"
 },
 {
  "id": "zeitung",
  "name": "Zeitung",
  "mood": "Gedruckte Seite: Serifen, Linien statt Kästen",
  "fonts": "Newsreader, Source Sans 3",
  "d": "Newsreader",
  "s": "Source Sans 3",
  "m": "Source Sans 3",
  "c": {
   "bg": "#efede6",
   "surface": "#efede6",
   "line": "#c3c7bf",
   "strong": "#6d736a",
   "heading": "#14170f",
   "text": "#33382e",
   "soft": "#5c6257",
   "accent": "#14523a",
   "on": "#ffffff",
   "warn": "#8a5a00",
   "danger": "#b3261e"
  },
  "ok": "#1f6b45",
  "light": 1,
  "main": "bg",
  "r": 0,
  "rb": 0,
  "caps": 0,
  "seg": 0,
  "big": 1.12,
  "weight": 600,
  "fx": "press",
  "v": {
   "--main-area-bg": "transparent",
   "--sidebar-bg": "transparent",
   "--sidebar-line": "transparent",
   "--sidebar-line-end": "var(--line)",
   "--title-size": "54px",
   "--title-spacing": "-.02em",
   "--nav-font": "var(--font-sans)",
   "--nav-size": "16px",
   "--nav-active-bg": "transparent",
   "--nav-active-line": "transparent",
   "--nav-active-fg": "var(--heading)",
   "--nav-active-decoration": "underline"
  },
  "cards": "rule",
  "pattern": "paper"
 },
 {
  "id": "studio",
  "name": "Studio",
  "mood": "Wie ein Hifi-Gerät: Gehäusegrau, Signalorange",
  "fonts": "Archivo, DM Mono",
  "d": "Archivo",
  "s": "Archivo",
  "m": "DM Mono",
  "c": {
   "bg": "#c9cbc8",
   "surface": "#dfe0dd",
   "line": "#aeb1ad",
   "strong": "#6f736f",
   "heading": "#1a1b1a",
   "text": "#343634",
   "soft": "#535753",
   "accent": "#d63c00",
   "on": "#ffffff",
   "warn": "#7a5200",
   "danger": "#a3123a"
  },
  "light": 1,
  "ok": "#1c6136",
  "main": "bg",
  "r": 6,
  "rb": 6,
  "caps": 0,
  "seg": 1,
  "fx": "level",
  "v": {
   "--nav-active-bg": "var(--heading)",
   "--nav-active-line": "var(--heading)",
   "--nav-active-fg": "#ffffff",
   "--nav-active-icon": "#ff7a45",
   "--r-seg": "1px"
  },
  "pattern": "noise"
 },
 {
  "id": "tiefsee",
  "logos": "real",
  "name": "Tiefsee",
  "mood": "Unter Wasser: dunkles Petrol, Korallenrot, weiche Formen",
  "fonts": "Barlow, DM Mono",
  "d": "Barlow",
  "s": "Barlow",
  "m": "DM Mono",
  "c": {
   "bg": "#06191d",
   "surface": "#0b252a",
   "line": "#17404a",
   "strong": "#3b6f78",
   "heading": "#e9fbf8",
   "text": "#bfe1dd",
   "soft": "#7fa9a6",
   "accent": "#ff8f78",
   "on": "#2a0d07",
   "warn": "#ffd27a",
   "danger": "#ff5f7e"
  },
  "ok": "#5fe0c0",
  "main": "bg",
  "r": 14,
  "rb": 22,
  "caps": 0,
  "seg": 5,
  "weight": 600,
  "fx": "wave",
  "v": {
   "--nav-active-bg": "rgba(255, 143, 120, 0.14)",
   "--nav-active-line": "transparent",
   "--nav-active-fg": "var(--neon)",
   "--title-spacing": "-.01em"
  }
 },
 {
  "id": "phosphor",
  "name": "Phosphor",
  "mood": "Grüner Röhrenbildschirm: Phosphorgrün, Scanlines, Terminal",
  "fonts": "Roboto Condensed, Share Tech Mono",
  "d": "Roboto Condensed",
  "s": "Share Tech Mono",
  "m": "Share Tech Mono",
  "c": {
   "bg": "#060b04",
   "surface": "#0b1608",
   "line": "#22461b",
   "strong": "#3a8a2c",
   "heading": "#52f03c",
   "text": "#43d034",
   "soft": "#2f9126",
   "accent": "#52f03c",
   "on": "#071204",
   "warn": "#ffc94a",
   "danger": "#ff6a4a"
  },
  "ok": "#9cf06a",
  "main": "bg",
  "r": 0,
  "rb": 0,
  "caps": 1,
  "seg": 0,
  "weight": 700,
  "big": 1.08,
  "fx": "tube",
  "v": {
   "--bk-a": "var(--neon)",
   "--bk-b": "var(--neon)",
   "--bk-size": "10px",
   "--bk-w": "1px",
   "--card-line-top": "var(--neon)",
   "--modal-line-top": "var(--neon)",
   "--seg-off": "transparent",
   "--seg-off-line": "var(--line)",
   "--heading-spacing": ".06em",
   "--nav-active-bg": "var(--neon)",
   "--nav-active-fg": "var(--on-neon)",
   "--nav-active-line": "var(--neon)"
  },
  "deco": "brackets",
  "pattern": "scanlines"
 }
];

/**
 * 1.5.141: an edition adds its own fixed themes (in front of the UPC themes). They carry `edition: '<id>'`
 * and are only offered while that edition runs (ThemePicker); plain UPC adds none.
 */
export function addThemes(list = []) {
  const fresh = list.filter((t) => t && typeof t.id === 'string' && !THEMES.some((item) => item.id === t.id));
  THEMES.unshift(...fresh);
}
