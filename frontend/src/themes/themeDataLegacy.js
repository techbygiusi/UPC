/* 1.5.130: the theme CSS of 1.5.129 (exception rules over the Neon kit), kept for the way back
   UPC_THEMES_LEGACY_CSS=true (docker-compose.yml). Not used otherwise; do not extend. */
/* 1.5.127: theme data (colours, fonts, shapes and extra rules per theme).
   Generated from the theme drafts; __R__ stands for the theme selector and __CARDS__ for the card
   elements, both are filled in by themeCss.js. Neon is the original look and needs no rules. */
export const NOISE = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.95' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 .2 0 0 0 0 .2 0 0 0 0 .2 0 0 0 -.55 .36'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")";
export const PAPER = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='240'%3E%3Cfilter id='p'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.05 .5' numOctaves='3' seed='4' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 .35 0 0 0 0 .32 0 0 0 0 .25 0 0 0 -.9 .33'/%3E%3C/filter%3E%3Cpattern id='d' width='6' height='6' patternUnits='userSpaceOnUse' patternTransform='rotate(45)'%3E%3Ccircle cx='3' cy='3' r='.8' fill='%2314170f' fill-opacity='.05'/%3E%3C/pattern%3E%3Crect width='100%25' height='100%25' filter='url(%23p)'/%3E%3Crect width='100%25' height='100%25' fill='url(%23d)'/%3E%3C/svg%3E\")";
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
  "x": "__R__ .btn-primary{background:#c3bff5!important;border-color:#c3bff5!important;color:#2b2947!important} __R__ :is(.avatar,.portal-avatar,.avatar-fallback){background:#c3bff5!important;color:#2b2947!important}\n __R__ .portal-nav-item.active{background:#e6e4fc!important;border-color:#e6e4fc!important;color:#2b2947!important} __R__ .portal-nav-item.active *{color:#2b2947!important}\n __R__ .coh-seg i.on{background:#c3bff5!important} __R__ .coh-seg i:not(.on){background:#eeedf5!important}\n __R__ .ov-cell:nth-child(2 of :has(.coh-tile)) .coh-seg i.on,__R__ .coh-node-row>:nth-child(3) i.on{background:#aed8f7!important}\n __R__ .ov-cell:nth-child(3 of :has(.coh-tile)) .coh-seg i.on,__R__ .coh-node-row>:nth-child(4) i.on{background:#ffcfa8!important}\n __R__ .stat-card.tone-guests .coh-seg i.on{background:#aee3cb!important}\n __R__ .coh-node-name i:not(.off){background:#8fd6b6!important}\n __R__ .coh-issues li::before{background:#ffcfa8!important;border-radius:50%!important} __R__ .coh-issues li.is-danger::before{background:#f9b8c5!important}\n __R__ .status-badge.success{background:#d3f1e3!important;border-color:#d3f1e3!important} __R__ .status-badge.danger{background:#fde0e6!important;border-color:#fde0e6!important} __R__ .coh-badge.is-warning{background:#ffe6d1!important;border-color:#ffe6d1!important}\n __R__ .service-tile svg:not(button svg,a svg,.service-tile-icon svg) :is(path,polyline,line){stroke:#a29ced!important} __R__ :is(.app-store-chip.active,.svc-view-toggle .active){background:#e6e4fc!important;border-color:#c3bff5!important} __R__ :is(.service-tile-icon,.app-store-icon,.task-method){background:#e6e4fc!important;border-color:#e6e4fc!important}\n __R__ :is(.task-seg button.active,.task-weekdays button.active,.patch-threshold .is-active){background:#c3bff5!important;border-color:#c3bff5!important;color:#2b2947!important}\n __R__ .preference-slider-thumb{background:#c3bff5!important} __R__ .toggle-clean.active{background:#c3bff5!important;border-color:#c3bff5!important}\n __R__ .patch-badge{border-color:transparent!important} __R__ .patch-badge.tone-warning{background:#ffe6d1!important} __R__ .patch-badge.tone-danger{background:#fde0e6!important} __R__ .patch-badge.tone-info{background:#dbeefc!important;color:#205a86!important} __R__ .patch-badge.tone-success{background:#d3f1e3!important}\n __R__ input:focus{box-shadow:0 0 0 3px #e6e4fc!important}",
  "fx": "bloom"
 },
 {
  "id": "nordlicht",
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
  "x": "__R__ __CARDS__,__R__ .btn-secondary,__R__ .btn-primary,__R__ .portal-sidebar,__R__ .global-search-trigger,__R__ .portal-nav-item,__R__ .app-store-chip,__R__ .app-store-search,__R__ .svc-view-toggle{border-width:2px!important}\n __R__ :is(.portal-nav-item,.btn-primary,.btn-secondary){font-size:14px!important;letter-spacing:-.02em!important} __R__ :is(h2,h3){letter-spacing:-.03em!important} __R__ .btn-small{font-size:13px!important}\n __R__ .portal-nav-item.active{background:var(--neon)!important;border-color:var(--neon)!important;color:var(--on-neon)!important} __R__ .portal-nav-item.active *{color:var(--on-neon)!important}\n __R__ :is(.stat-card strong,.coh-band-facts dd,.coh-facts dd){font-family:var(--font-display)!important;letter-spacing:-.04em!important}",
  "fx": "pulse"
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
  "grid": "rgba(255,255,255,.075)",
  "x": "__R__ __CARDS__{background:linear-gradient(#fff,#fff) top left/17px 1px no-repeat,linear-gradient(#fff,#fff) top left/1px 17px no-repeat,linear-gradient(#fff,#fff) bottom right/17px 1px no-repeat,linear-gradient(#fff,#fff) bottom right/1px 17px no-repeat,var(--surface)!important}\n __R__ .coh-seg i:not(.on){background:transparent!important;border:1px solid var(--line)}",
  "fx": "draw"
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
  "x": "html:root body.nx-t.nx-t:not(#x1):not(#x2){background-image:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='240'%3E%3Cfilter id='p'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.05 .5' numOctaves='3' seed='4' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 .35 0 0 0 0 .32 0 0 0 0 .25 0 0 0 -.9 .33'/%3E%3C/filter%3E%3Cpattern id='d' width='6' height='6' patternUnits='userSpaceOnUse' patternTransform='rotate(45)'%3E%3Ccircle cx='3' cy='3' r='.8' fill='%2314170f' fill-opacity='.05'/%3E%3C/pattern%3E%3Crect width='100%25' height='100%25' filter='url(%23p)'/%3E%3Crect width='100%25' height='100%25' fill='url(%23d)'/%3E%3C/svg%3E\")!important;background-size:240px 240px!important;background-attachment:fixed!important} html:root{background-image:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='240'%3E%3Cfilter id='p'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.05 .5' numOctaves='3' seed='4' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 .35 0 0 0 0 .32 0 0 0 0 .25 0 0 0 -.9 .33'/%3E%3C/filter%3E%3Cpattern id='d' width='6' height='6' patternUnits='userSpaceOnUse' patternTransform='rotate(45)'%3E%3Ccircle cx='3' cy='3' r='.8' fill='%2314170f' fill-opacity='.05'/%3E%3C/pattern%3E%3Crect width='100%25' height='100%25' filter='url(%23p)'/%3E%3Crect width='100%25' height='100%25' fill='url(%23d)'/%3E%3C/svg%3E\");background-size:240px} __R__ .portal-main-area,__R__ .portal-sidebar{background:transparent!important}\n __R__ __CARDS__{background:transparent!important;border:0!important;border-top:2px solid var(--heading)!important;padding-left:0!important;padding-right:0!important}\n \n __R__ .service-tile{padding-right:18px!important} __R__ :is(.task-modal,.portal-confirm){border:0!important;border-top:4px solid var(--heading)!important;border-bottom:1px solid var(--heading)!important} __R__ .portal-sidebar,__R__ .portal-main-area{border-width:0!important} __R__ .portal-sidebar{border-right:1px solid var(--line)!important}\n __R__ .portal-page-title,__R__ .portal-content h1{font-size:54px!important;letter-spacing:-.02em!important}\n __R__ .portal-nav-item{font-family:var(--font-sans)!important;font-size:16px!important} __R__ .portal-nav-item.active{background:transparent!important;border-color:transparent!important;text-decoration:underline;text-underline-offset:6px;text-decoration-thickness:2px}",
  "fx": "press"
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
  "x": "__R__ .btn-primary{border-radius:var(--r-button)!important} __R__ .btn-secondary{border-radius:var(--r-button)!important} __R__ .portal-nav-item.active{background:var(--heading)!important;border-color:var(--heading)!important;color:#fff!important} __R__ .portal-nav-item.active *{color:#fff!important} __R__ .coh-seg i{border-radius:1px!important} __R__ .coh-seg:not(.is-small){height:16px}\n __R__ .portal-nav-item.active svg{color:#ff7a45!important}\n html:root body.nx-t.nx-t:not(#x1):not(#x2){background-image:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.95' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 .2 0 0 0 0 .2 0 0 0 0 .2 0 0 0 -.55 .36'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")!important;background-size:180px 180px!important;background-attachment:fixed!important} html:root{background-image:url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.95' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 .2 0 0 0 0 .2 0 0 0 0 .2 0 0 0 -.55 .36'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\");background-size:180px} __R__ .portal-main-area{background:transparent!important}",
  "fx": "level"
 },
 {
  "id": "tiefsee",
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
  "x": "__R__ .portal-nav-item.active{background:rgba(255,143,120,.14)!important;border-color:transparent!important} __R__ .portal-nav-item.active *{color:var(--neon)!important}\n __R__ :is(h1,.portal-page-title){font-weight:700!important;letter-spacing:-.01em!important}",
  "fx": "wave"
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
  "x": "html:root body.nx-t::after{content:\"\";position:fixed;inset:0;z-index:9999;pointer-events:none;background:repeating-linear-gradient(0deg,rgba(0,0,0,.09) 0 1px,transparent 1px 4px)}\n __R__ .portal-nav-item.active,__R__ .btn-primary,__R__ .preference-slider-thumb,__R__ :is(.task-seg button.active,.task-weekdays button.active){background:var(--neon)!important;border-color:var(--neon)!important;color:var(--on-neon)!important} __R__ .portal-nav-item.active *{color:var(--on-neon)!important}\n __R__ __CARDS__{background:linear-gradient(var(--neon),var(--neon)) top left/1px 10px no-repeat,linear-gradient(var(--neon),var(--neon)) top right/1px 10px no-repeat,var(--surface)!important;border-color:var(--line)!important;border-top-color:var(--neon)!important}\n __R__ .coh-seg i:not(.on){background:transparent!important;border:1px solid var(--line)} __R__ :is(h1,h2,h3){letter-spacing:.06em!important}",
  "fx": "tube"
 }
];
