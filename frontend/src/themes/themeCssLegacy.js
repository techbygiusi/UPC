/* 1.5.130: the theme CSS of 1.5.129 (exception rules over the Neon kit), kept for the way back
   UPC_THEMES_LEGACY_CSS=true (docker-compose.yml). Not used otherwise; do not extend. */
/* 1.5.127: themes. Builds the CSS of the active theme (9 fixed themes plus "Custom") in the
   browser. Only one theme is active at a time; utils/theme.js puts its CSS into one <style>
   element and marks <body> with the class upc-th. Neon is the original look: no extra rules. */
import { THEMES, NOISE, PAPER } from './themeDataLegacy';

export { THEMES };
// Wins against selfhosted.css (html body …) without touching it.
const R = 'html body.upc-th.upc-th:not(#x1):not(#x2)';
// 1.5.128: only boxes that are cards in Neon too (same structure in every theme).
const CARDS = ':is(.panel-card,.stat-card,.service-tile,.coh-band,.patch-page:not(.bc-page) > .section-card:not(.has-header),.patch-summary > div,.app-store-card,.settings-v8-panel:not(:has(> .settings-v8-body > :only-child:is(.nx-choice, .settings-v8-avatar))))';
const rgb = (h) => [1, 3, 5].map((i) => parseInt(String(h).slice(i, i + 2), 16) || 0).join(',');
const fill = (x) => String(x || '').split('__R__').join(R).split('__CARDS__').join(CARDS).split('nx-t').join('upc-th');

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
export const BAR_STYLES = [
  { id: 'squares', de: 'Vierecke', en: 'Squares' },
  { id: 'dots', de: 'Punkte', en: 'Dots' },
  { id: 'lines', de: 'Striche', en: 'Lines' },
  { id: 'diamonds', de: 'Rauten', en: 'Diamonds' },
  { id: 'center', de: 'Mittellinie', en: 'Centre line' },
  { id: 'solid', de: 'Durchgehend', en: 'Solid' }
];
// Only fonts that ship with UPC (styles/theme-fonts.css and the kit fonts).
export const FONTS = ['Chakra Petch', 'IBM Plex Sans', 'JetBrains Mono', 'Archivo', 'Barlow', 'Barlow Condensed', 'DM Mono', 'Figtree', 'Inter', 'Lexend', 'Newsreader', 'Roboto Condensed', 'Share Tech Mono', 'Source Sans 3', 'Space Mono'];
export const COLOR_KEYS = ['bg', 'surface', 'line', 'text', 'accent', 'ok', 'warn', 'danger'];

// 1.5.128: English names (German names stay for German).
const NAMES_EN = { neon: 'Neon', klar: 'Clear', nordlicht: 'Northern Light', crimson: 'Crimson', blaupause: 'Blueprint', zeitung: 'Newsprint', studio: 'Studio', tiefsee: 'Deep Sea', phosphor: 'Phosphor' };
export function themeLabel(id, language = 'en') {
  const t = THEMES.find((item) => item.id === id);
  if (!t) return 'Neon';
  return language === 'de' ? t.name : (NAMES_EN[t.id] || t.name);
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
      bg: c.bg, surface: c.surface, line: c.line, text: c.text || '#c3cdc9', accent,
      ok: t.ok || (t.id === 'neon' ? '#c5ff3a' : accent), warn: c.warn, danger: c.danger
    },
    fonts: { heading: t.d || 'Chakra Petch', text: t.s || 'IBM Plex Sans', numbers: t.m || 'JetBrains Mono' },
    radius: t.r || 0,
    buttonRadius: t.rb || 0,
    bars: t.seg >= 8 ? 'dots' : 'squares',
    background: t.id === 'studio' ? 'noise' : t.id === 'zeitung' ? 'paper' : t.id === 'phosphor' ? 'scanlines' : 'plain',
    effect: t.fx || 'glitch'
  });
}

/** Checks and cleans a custom theme (also used for imported files). Only values, never CSS. */
export function normalizeCustom(input) {
  const src = input && typeof input === 'object' ? input : {};
  const neon = { bg: '#070909', surface: '#0d1011', line: '#222a2c', text: '#c3cdc9', accent: '#c5ff3a', ok: '#c5ff3a', warn: '#ffe500', danger: '#ff2d95' };
  const colors = {};
  COLOR_KEYS.forEach((key) => { colors[key] = hex(src.colors?.[key], neon[key]); });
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
    effect: EFFECT_IDS.includes(src.effect) ? src.effect : 'glitch'
  };
}

/** Turns a custom theme into a theme definition for baseCss. */
function customToDefinition(custom) {
  const k = normalizeCustom(custom).colors;
  const light = luminance(k.bg) > 0.45;
  const toward = light ? '#000000' : '#ffffff';
  const onAccent = luminance(k.accent) > 0.35 ? mix(k.accent, '#000000', 0.82) : '#ffffff';
  const n = normalizeCustom(custom);
  return {
    id: 'custom', name: n.name, light: light ? 1 : 0, main: 'bg', r: n.radius, rb: n.buttonRadius, caps: 0, weight: 600,
    seg: n.bars === 'dots' ? 9 : 0, d: n.fonts.heading, s: n.fonts.text, m: n.fonts.numbers, ok: k.ok, fx: n.effect,
    c: {
      bg: k.bg, surface: k.surface, line: k.line, strong: mix(k.line, k.text, 0.3), heading: mix(k.text, toward, 0.45),
      text: k.text, soft: mix(k.text, k.bg, 0.38), accent: k.accent, on: onAccent, warn: k.warn, danger: k.danger
    },
    x: `__R__ .portal-nav-item.active,__R__ .btn-primary,__R__ .preference-slider-thumb,__R__ :is(.task-seg button.active,.task-weekdays button.active){background:var(--neon)!important;border-color:var(--neon)!important;color:var(--on-neon)!important} __R__ .portal-nav-item.active *{color:var(--on-neon)!important}`
  };
}

/* ------------------------------------------------------- shared extras */
function backgroundCss(kind, t) {
  const body = 'html:root body.upc-th.upc-th:not(#x1):not(#x2)';
  const line = t.c.line;
  const image = {
    noise: [NOISE, '180px 180px'],
    paper: [PAPER, '240px 240px'],
    grid: [`linear-gradient(${line} 1px,transparent 1px),linear-gradient(90deg,${line} 1px,transparent 1px)`, '28px 28px'],
    dots: [`radial-gradient(${line} 1.2px,transparent 1.6px)`, '14px 14px']
  }[kind];
  if (kind === 'scanlines') return `html:root body.upc-th.upc-th::after{content:"";position:fixed;inset:0;z-index:9999;pointer-events:none;background:repeating-linear-gradient(0deg,rgba(0,0,0,.09) 0 1px,transparent 1px 4px)}`;
  if (!image) return '';
  return `${body}{background-image:${image[0]}!important;background-size:${image[1]}!important;background-attachment:fixed!important} ${R} .portal-main-area{background:transparent!important} ${R}{--page-pattern:${image[0]};--page-pattern-size:${image[1]}}`;
}

function barCss(kind) {
  const bar = `${R} .coh-seg`;
  switch (kind) {
    case 'dots': return `${bar} i{border-radius:50%!important;aspect-ratio:1/1;height:100%;width:auto;justify-self:center}`;
    case 'lines': return `${bar} i{width:38%;justify-self:center;border-radius:0!important}`;
    case 'diamonds': return `${bar} i{height:70%;width:auto;aspect-ratio:1/1;align-self:center;justify-self:center;transform:rotate(45deg);border-radius:0!important}`;
    case 'center': return `${bar} i{border-radius:0!important} ${bar} i:not(.on){height:34%;align-self:center}`;
    case 'solid': return `${bar}{gap:0!important} ${bar} i{border-radius:0!important}`;
    default: return `${bar} i{border-radius:0!important}`;
  }
}


/* ------------------------------------------------ shapes, all pages (1.5.128) */
// Boxes that stand alone on the page (cards, rows, dialogs, menus): corners of the cards.
const BOXES = ':is(.section-card-content,.audit-log-v2-row,.cd-card,.cd-cell,.cd-editor-frame,.cdw-node,.cd-palette-item,.hermes-permission-card,.hermes-endpoint-row,.app-admin-row,.app-store-settings-list,.app-store-deployment,.app-store-select-card,.admin-operation-card-v9,.admin-cluster-graph-card-v9,.admin-service-list-item,.task-row,.cluster-card,.settings-toggle-clean,.settings-toggle-card,.settings-section-card,.unified-settings-panel,.cluster-stat-card,.service-row-card,.admin-services-list-card,.public-access-list-card,.public-access-form-card,.maintenance-card-clean,.template-card-clean,.modal-card,.modal-clean,.auth-card-clean,.health-check-card,.pangolin-config-card,.pangolin-publications-card,.empty-state-clean,.page-state-clean,.settings-v8-card,.nx-card,.nx-choice-tile,.inline-notice,.backup-policy-note,.action-description-row,.settings-v8-message,.global-search-dialog,.portal-select-menu,.action-menu-panel,.account-menu-panel,.console-v2-window,.svd-emblem,.upc-help-item,.upc-help-figure,.upc-help-figure img,.upc-help-figure > a,.nav-style-option,.backup-schedule-choice,.login-form-card-v4,.mfa-qr,.pa-row,.ov-cell)';
// Controls and small marks: corners of the buttons.
const CONTROLS = ':is(button,textarea,select,input:not([type="checkbox"]):not([type="radio"]):not([type="range"]),[role="button"],.portal-select-option,.action-menu-item,.global-search-input-row,.public-access-domain-input,.upc-help-search,.bc-seg,.pa-protocol,.svc-view-toggle,.nx-btn,.global-search-result-icon,.global-search-result-category,.pa-row-icon,.cluster-admin-icon,.hermes-permission-icon,.upc-help-entry-icon,.settings-v8-avatar,.nav-style-preview,.backup-number-suffix,.cd-live,.app-admin-approved,.public-access-count,.pg-tab-count,.nx-choice-mark,.nx-choice-tag,.ov-handle,.cd-palette-item > span,.admin-overview-hero-pills-v9 > span,.app-store-select-meta > span,.cluster-admin-features > span,.svd-power,.mac-pill,.tiks-version-pill,.patch-badge)';
const NOT_SHAPED = ':not(.svd-nav button):not(.toggle-clean):not(.toggle-switch):not(.portal-nav-item):not(.upc-tt):not(.coh-seg i)';
// Neon kit details: corner brackets painted as backgrounds, cut corners (clip-path), bracket pseudo elements.
const BRACKET_BG = ':is(.panel-card,.section-card,.settings-section-card,.unified-settings-panel,.stat-card,.cluster-stat-card,.hero-card-clean,.service-tile,.service-row-card,.admin-services-list-card,.admin-cluster-graph-card-v9,.admin-operation-card-v9,.public-access-list-card,.public-access-form-card,.app-store-card,.maintenance-card-clean,.template-card-clean,.modal-card,.modal-clean,.auth-card-clean,.health-check-card,.pangolin-config-card,.pangolin-publications-card,.settings-toggle-card,.empty-state-clean,.page-state-clean,.user-dashboard-stats-v4 > *,.settings-v8-card,.nx-card,.cd-card,.login-form-card-v4,.nx-choice-tile,.cluster-card,.app-store-select-card,.app-store-deployment,.app-store-icon.is-monogram)';
const CLIPPED = ':is(.svd-emblem,.btn-primary,.avatar,.portal-avatar,.nx-btn,.mfa-qr,.ov-resize)';
const BRACKET_PSEUDO = ':is(.svd-emblem,.console-v2-window,.upc-help-figure a)';

function shapeCss(t, plain) {
  const r = t.r || 0;
  const rb = t.rb || 0;
  const out = [];
  if (plain) {
    // no Neon brackets and cut corners in this theme
    out.push(`${R} ${BRACKET_BG}{background-image:none!important}`);
    out.push(`${R} ${CLIPPED}{clip-path:none!important}`);
    out.push(`${R} ${BRACKET_PSEUDO}::before,${R} ${BRACKET_PSEUDO}::after{display:none!important}`);
    out.push(`${R} .svd-emblem{background:var(--surface)!important} ${R} .svd-hero{background-image:none!important} ${R} .svd-hero::after{box-shadow:none!important}`);
  }
  if (r || rb) {
    out.push(`${R} ${CONTROLS}${NOT_SHAPED}{border-radius:var(--r-control)!important}`);
    out.push(`${R} ${BOXES}:not(#x3){border-radius:var(--r-card)!important}`);
    out.push(`${R} :is(.global-search-dialog,.bc-seg,.svc-view-toggle,.console-v2-window){overflow:hidden} ${R} :is(.portal-select-menu,.action-menu-panel,.account-menu-panel){overflow-x:hidden;overflow-y:auto}`); // 1.5.130: menus scroll again
    out.push(`${R} :is(.toggle-switch,.toggle-knob){border-radius:var(--r-pill)!important}`);
    // small status lights are round in round themes
    out.push(`${R} :is(.svd-state i,.cd-live i,.cdw-dot,.app-store-update-dot,.status-dot,.coh-node-name i,.nx-status::before){border-radius:50%!important}`);
    out.push(`${R} :is(.hermes-chat-fab){border-radius:var(--r-button)!important}`);
    out.push(`${R} .svd-emblem{border-radius:var(--r-card)!important}`);
    out.push(`${R} .svd-nav button{border-radius:0 var(--r-control) var(--r-control) 0!important}`);
  }
  if (!t.caps) {
    // sentence case everywhere: the Neon kit sets capitals on many small labels
    out.push(`${R} *:not(code):not(pre):not(kbd):not(.xterm *){text-transform:none!important}`);
    out.push(`${R} :is(small,label,dt,th,span,p,strong,b,button,a,div,h1,h2,h3,h4,h5,h6,li,td):not(.brand-copy span){letter-spacing:normal!important}`);
  }
  // tags without a tone keep their frame, as in Neon
  out.push(`${R} :is(.patch-badge:not([class*="tone-"]),.patch-badge.tone-neutral):not(#x3){border-color:var(--line-strong)!important}`);
  // segmented tabs: only the active segment is filled, as in Neon
  out.push(`${R} .bc-seg button:not(.is-active){background:transparent!important}`);
  // dashed frames: whole pixels, so the dashes meet in the corners
  out.push(`${R} .settings-v8-avatar{border:1px dashed var(--line-strong)!important;background:transparent!important} ${R} .settings-v8-avatar.is-dragging{border-color:var(--neon)!important;background:var(--neon-soft)!important} ${R} .settings-v8-avatar-preview{outline-color:var(--line)!important}`);
  // the bar at the top keeps the page colour, so nothing shows through it while scrolling
  const found = /body\.nx-t\.nx-t:not\(#x1\):not\(#x2\)\{background-image:(url\(.*?\))!important;background-size:([^!;]+)!important/.exec(t.x || '');
  const pattern = found ? [found[1], found[2]] : null;
  out.push(`${R} .portal-topbar{background-color:var(--main-bg,var(--bg))!important;background-image:var(--page-pattern,none)!important;background-size:var(--page-pattern-size,auto)!important;background-attachment:fixed!important}`);
  if (pattern && t.main !== 'surface') out.push(`${R}{--page-pattern:${pattern[0]};--page-pattern-size:${pattern[1]}}`);
  return out.join('\n');
}

/* ------------------------------------------------------------ base css */
function baseCss(t) {
  if (t.id === 'neon') return '';
  const c=t.c,a=rgb(c.accent),d=rgb(c.danger),w=rgb(c.warn); const caps=t.caps?'uppercase':'none';
const main={bg:'var(--bg)',surface:'var(--surface)',none:'transparent'}[t.main];
return `
:root:root,html:root body.upc-th.upc-th.upc-th{--bg:${c.bg};--surface:${c.surface};--surface-raised:${c.surface};--field:${c.bg};--track:${c.line};--line:${c.line};--line-strong:${c.strong};--heading:${c.heading};--text:${c.text};--text-soft:${c.soft};--muted:${c.soft};--panel:${c.surface};
--neon:${c.accent};--neon-soft:rgba(${a},.12);--neon-line:rgba(${a},.5);--on-neon:${c.on};--ok:${t.ok||c.accent};--sw-off:var(--field);--sw-knob:var(--text-soft);--sw-knob-on:var(--on-neon);--warn:${c.warn};--warn-soft:rgba(${w},.12);--danger:${c.danger};--danger-text:${c.danger};--danger-soft:rgba(${d},.12);--grid-line:${t.grid||'transparent'};--portal-primary-strong:${c.accent};--portal-accent-strong:${c.accent};--glow:none;
--label-transform:${t.caps?'uppercase':'none'};--r-card:${t.r||0}px;--r-button:${t.rb||0}px;--r-control:${Math.min(t.rb||0,12)}px;--r-small:${Math.min(t.rb||0,10)}px;--r-pill:${(t.r||t.rb)?'999px':'0px'};--r-inner:${Math.max((t.r||0)-4,0)}px;
--font-display:"${t.d}",sans-serif;--font-sans:"${t.s}",sans-serif;--font-mono:"${t.m}",monospace;color-scheme:${t.light?'light':'dark'}}
html:root{background:${c.bg}}
${R}{--main-bg:${main==='transparent'?'var(--bg)':main}} ${R} .portal-main-area{background:${main}!important;${t.main==='bg'&&t.id!=='kontrast'?'border-color:transparent!important;':''}}
${R} :is(.task-modal,.portal-confirm){background:var(--surface)!important;border:1px solid var(--line-strong)!important;border-radius:var(--r-card)!important}
${R} .modal-overlay{background:${t.light?'rgba(40,42,50,.35)':'rgba(0,0,0,.72)'}!important}
${R} :is(.portal-select-trigger,.task-seg,.task-method,.task-weekdays button,.task-machine-chip,.patch-threshold,.app-store-icon,.task-next-run small){border-radius:var(--r-control)!important} ${R} :is(.task-seg,.patch-threshold){overflow:hidden} ${R} .task-seg button{border-radius:max(calc(var(--r-control) - 3px),0px)!important}
${t.r?`${R} .app-store-icon{background:var(--neon-soft)!important} ${R} .app-store-icon::before,${R} .app-store-icon::after{display:none!important}`:''}
${R} .settings-v8-icon{border-radius:var(--r-control)!important} ${R} :is(.preference-slider,.preference-slider-thumb){border-radius:var(--r-control)!important}
${R} :is(.patch-badge,.app-store-unavailable-tip){border-radius:var(--r-small)!important}
${R} .portal-confirm{box-shadow:none!important}
${R} .toggle-clean{border-radius:var(--r-pill)!important} ${R} .toggle-clean>span{border-radius:var(--r-pill)!important;background:var(--text-soft)!important} ${R} .toggle-clean.active>span{background:${t.knob||'var(--on-neon)'}!important}
${R} .patch-badge.tone-info{color:var(--neon)!important}${t.ok?` ${R} .patch-badge.tone-success{color:${t.ok}!important;border-color:currentColor!important;background:transparent!important}`:''}
${t.caps?'':`${R} :is(.patch-summary span,label>span){text-transform:none!important;letter-spacing:0!important;font-size:13px!important}`}
${R} .patch-page:not(.bc-page) > .section-card:not(.has-header){border-color:var(--line)!important}
${R} .portal-topbar{background:transparent!important} ${R} kbd{background:transparent!important}
${R} :is(.app-store-chip,.service-tile-icon,.svc-view-toggle,.app-store-search){border-radius:var(--r-control)!important} ${R} .svc-view-toggle{overflow:hidden} ${R} .service-tile span:not(.status-badge){border-radius:var(--r-small)!important}
${R} :is(h1,.portal-page-title){letter-spacing:${t.caps?'.03em':'-.01em'}!important}
${t.ok?`${R} :is(dd.is-ok,.status-badge.success){color:${t.ok}!important} ${R} .status-badge.success{border-color:${t.ok}!important} ${R} .coh-node-name i:not(.off){background:${t.ok}!important}`:''}
${t.r?`${R} .portal-sidebar{border-radius:calc(var(--r-card) + 4px)!important}`:''}
${R} ${CARDS}{background:var(--surface)!important;border-radius:var(--r-card)!important}
${R} :is(.btn-primary,.btn-secondary,.btn-danger,.portal-nav-item,.global-search-trigger,input,.topbar-user-chip,.account-menu-trigger,.avatar,.portal-avatar,.avatar-fallback,.pill,.chip,.services-filter button){border-radius:var(--r-button)!important}
${R} :is(.status-badge,.coh-badge,kbd){border-radius:var(--r-small)!important}
${R} .coh-seg i{border-radius:${t.seg}px!important} ${R} .coh-seg i,${R} .coh-node-name i{box-shadow:none!important} ${R} .coh-node-name i{border-radius:${t.r>6?9:0}px!important}
${R} :is(.btn-primary,.avatar,.portal-avatar){clip-path:none!important} ${R} .btn-primary{padding-right:16px!important}
${R} .status-badge{text-shadow:none!important}
${R} .portal-nav-item.active::before{display:none!important}
${R} .coh-band{border-left:1px solid var(--line)!important}
${R} :is(h1,h2,h3,h4,.portal-nav-item,.btn-primary,.btn-secondary,.btn-danger,.portal-page-title){text-transform:${caps}!important;${t.caps?'':'letter-spacing:-.005em!important;'}${t.weight?`font-weight:${t.weight}!important;`:''}}
${t.caps?'':`${R} :is(.portal-nav-item,.btn-primary,.btn-secondary){font-size:15px!important}`}
${t.caps?'':`${R} :is(dt,.coh-eyebrow,.stat-card-label,.stat-card>span,.metric-label,.status-badge,.coh-badge,.coh-node-row.is-head,.coh-node-row.is-head *,.brand-copy span){text-transform:none!important;letter-spacing:0!important;font-size:13px!important}
${R} .brand-copy span{font-size:11px!important}`}
${t.big?`${R} :is(.portal-nav-item,.btn-primary,.btn-secondary){font-size:${Math.round(15*t.big)}px!important} ${R} :is(h2,h3,.stat-card strong){zoom:${t.big}}`:''}
${(t.r||t.rb)?'':`html body.upc-th *:not(#nx-none):not([class*="spinner"]):not([class*="loader"]):not([class*="pulse"]):not([class*="ring"]),html body.upc-th *:not(#nx-none):not([class*="spinner"]):not([class*="loader"]):not([class*="pulse"]):not([class*="ring"])::before,html body.upc-th *:not(#nx-none):not([class*="spinner"]):not([class*="loader"]):not([class*="pulse"]):not([class*="ring"])::after{border-radius:0!important}`}
${shapeCss(t, t.id !== 'blaupause' && t.id !== 'phosphor')}
${fill(t.x)}`;
}
/** CSS for a fixed theme (by id) or a custom theme (object). Neon gives ''. */
export function buildThemeCss(selection) {
  if (selection && typeof selection === 'object') {
    const n = normalizeCustom(selection);
    const t = customToDefinition(n);
    return `${baseCss(t)}\n${backgroundCss(n.background, t)}\n${barCss(n.bars)}`;
  }
  const t = themeById(selection);
  if (!t || t.id === 'neon') return '';
  return baseCss(t);
}

/** Effect of a selection: fixed theme or custom theme. */
export function effectOf(selection) {
  if (selection && typeof selection === 'object') return normalizeCustom(selection).effect;
  return themeById(selection)?.fx || 'glitch';
}
