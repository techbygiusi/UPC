// UPC website, Design page: the theme editor as real controls, and a live copy of the portal page "Custom theme".
// One draft drives everything: the controls in the editor parts, the portal copy (which has the same controls)
// and the theme file under "Share it as a file". Colours are derived the same way the portal does it, also the
// text per ground when page and card differ in brightness (--card-* tokens, design.css).
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const THEMES = window.UPC_THEMES || [];
  if (!THEMES.length || !$('[data-replica]')) return;
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches || (() => { try { return localStorage.getItem('upc-effects') === 'off'; } catch (_) { return false; } })();

  /* ------------------------------------------------------------ lists, as in the portal */
  const COLORS = [['bg', 'Page'], ['surface', 'Card'], ['chrome', 'Sidebar & menu'], ['line', 'Line'], ['text', 'Text'], ['accent', 'Accent'], ['ok', 'OK'], ['warn', 'Warning'], ['danger', 'Error']];
  const FONTS = ['Chakra Petch', 'IBM Plex Sans', 'JetBrains Mono', 'Archivo', 'Barlow', 'Barlow Condensed', 'DM Mono', 'Figtree', 'Inter', 'Lexend', 'Newsreader', 'Roboto Condensed', 'Share Tech Mono', 'Source Sans 3', 'Space Mono'];
  const BARS = [['squares', 'Squares'], ['dots', 'Dots'], ['lines', 'Lines'], ['diamonds', 'Diamonds'], ['center', 'Centre line'], ['solid', 'Solid']];
  const BGS = [['plain', 'Plain'], ['noise', 'Noise'], ['paper', 'Paper'], ['grid', 'Grid'], ['scanlines', 'Scanlines'], ['dots', 'Dots']];
  const EFFECTS = [['glitch', 'Glitch'], ['bloom', 'Bloom'], ['aurora', 'Aurora'], ['type', 'Typewriter'], ['draw', 'Sketch'], ['press', 'Press'], ['level', 'Level'], ['wave', 'Wave'], ['tube', 'Tube'], ['focus', 'Focus'], ['pulse', 'Pulse'], ['fade', 'Fade']];
  const FX_TEXT = { glitch: 'Stripes shift, colours split for a moment.', bloom: 'Windows grow in softly, a ring spreads around switches.', aurora: 'Content rises softly and glows for a moment.', type: 'Content appears from left to right as if typed.', draw: 'The frame appears first, then the content.', press: 'Content is printed from top to bottom.', level: 'Content swings like a VU meter and snaps in.', wave: 'A soft wave reveals content from below.', tube: 'Content switches on like an old screen.', focus: 'Content comes into focus from a slight blur.', pulse: 'Windows open with a short heartbeat, switches pulse twice.', fade: 'Content simply fades in.' };
  // the strength of the background pattern in per cent (100 = as designed), as in the portal
  const STRENGTH = { min: 0, max: 200, step: 5, start: 100 };
  // the spacing of the dots and grid patterns in per cent (100 = 14 px dots, 24 px grid), as in the portal
  const SPACING = { min: 50, max: 300, step: 10, start: 100 };
  const SPACED = ['dots', 'grid'];
  const SPACING_PX = { dots: 14, grid: 24 };
  const spacingOf = (d) => { const n = Number(d.backgroundSpacing); return d.backgroundSpacing == null || d.backgroundSpacing === '' || !Number.isFinite(n) ? SPACING.start : Math.max(SPACING.min, Math.min(SPACING.max, Math.round(n / SPACING.step) * SPACING.step)); };
  const isSolid = (d) => d.bars === 'solid' || d.bars === 'solid-round';
  // sidebar & menu: missing (older files) means the card colour
  const chromeOf = (k) => (HEX.test(k.chrome || '') ? k.chrome : k.surface);
  const strengthOf = (d) => { const n = Number(d.backgroundStrength); return d.backgroundStrength == null || d.backgroundStrength === '' || !Number.isFinite(n) ? STRENGTH.start : Math.max(STRENGTH.min, Math.min(STRENGTH.max, Math.round(n))); };
  const NOISE = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.95' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 .2 0 0 0 0 .2 0 0 0 0 .2 0 0 0 -.55 .36'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")";
  const PAPER = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='240' height='240'%3E%3Cfilter id='p'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.05 .5' numOctaves='3' seed='4' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 .35 0 0 0 0 .32 0 0 0 0 .25 0 0 0 -.9 .33'/%3E%3C/filter%3E%3Cpattern id='d' width='6' height='6' patternUnits='userSpaceOnUse' patternTransform='rotate(45)'%3E%3Ccircle cx='3' cy='3' r='.8' fill='%2314170f' fill-opacity='.05'/%3E%3C/pattern%3E%3Crect width='100%25' height='100%25' filter='url(%23p)'/%3E%3Crect width='100%25' height='100%25' fill='url(%23d)'/%3E%3C/svg%3E\")";

  /* ------------------------------------------------------------ colours, same rules as the portal */
  const HEX = /^#[0-9a-f]{6}$/i;
  const parts = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const toHex = (p) => `#${p.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
  const mix = (a, b, n) => { const x = parts(a); const y = parts(b); return toHex(x.map((v, i) => v + (y[i] - v) * n)); };
  const lum = (h) => { const [r, g, b] = parts(h).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  const readable = (c, bg, fg, min = 4.5) => { let o = c; for (let i = 0; i < 14 && contrast(o, bg) < min; i += 1) o = mix(o, fg, 0.15); return o; };
  const rgba = (h, a) => `rgba(${parts(h).join(', ')}, ${a})`;
  const f3 = (x) => String(Number(x.toFixed(3))).replace(/^0\./, '.').replace(/^-0\./, '-.');
  const a3 = (x) => Number(Math.min(1, x).toFixed(3));
  const noiseImage = (k) => (k === 1 ? NOISE : NOISE.replace('0 0 0 -.55 .36', `0 0 0 ${f3(-0.55 * k)} ${f3(0.36 * k)}`));
  const paperImage = (k) => (k === 1 ? PAPER : PAPER.replace('0 0 0 -.9 .33', `0 0 0 ${f3(-0.9 * k)} ${f3(0.33 * k)}`).replace("fill-opacity='.05'", `fill-opacity='${f3(Math.min(1, 0.05 * k))}'`));

  // Page and card can differ in brightness: then each ground gets its own text colours (ink), like in the portal.
  // The chosen text stays where it reads (4.5:1), else it turns toward black or white until it reads well (7:1).
  const extreme = (g) => (contrast(g, '#000000') >= contrast(g, '#ffffff') ? '#000000' : '#ffffff');
  const inkOn = (text, g) => (contrast(text, g) >= 4.5 ? text : readable(text, g, extreme(g), 7));
  const twoInks = (k) => extreme(k.bg) !== extreme(k.surface) || contrast(k.text, k.bg) < 4.5 || contrast(k.text, k.surface) < 4.5;
  function ink(k, g, one) {
    const light = lum(k.bg) > 0.45;
    const text = one ? k.text : inkOn(k.text, g);
    const heading = one ? mix(k.text, light ? '#000000' : '#ffffff', 0.45) : mix(text, extreme(g), 0.45);
    const strong = one ? readable(mix(k.line, k.text, 0.3), k.bg, k.text, 3) : readable(mix(k.line, text, 0.3), g, text, 3);
    const soft = one ? readable(mix(k.text, k.bg, 0.38), k.bg, k.text, 4.6) : readable(mix(text, g, 0.38), g, text, 4.6);
    if (one) {
      // page and card alike: the values as before (readable on both)
      const accentText = readable(k.accent, k.surface, heading, 4.5);
      const accent = readable(readable(accentText, mix(k.surface, accentText, 0.16), heading, 4.5), mix(k.bg, accentText, 0.16), heading, 4.5);
      const onSoft = (c) => readable(c, mix(k.surface, c, 0.12), heading, 4.5);
      return { heading, text, accent, strong: readable(readable(strong, k.surface, heading, 3), k.bg, heading, 3), soft: readable(soft, mix(k.surface, accent, 0.12), heading, 4.5), ok: onSoft(k.ok), warn: onSoft(k.warn), danger: onSoft(k.danger) };
    }
    const accent = readable(readable(readable(k.accent, g, heading, 4.5), mix(g, k.accent, 0.16), heading, 4.5), g, heading, 4.5);
    const onSoft = (c) => readable(c, mix(g, c, 0.12), heading, 4.5);
    return { heading, text, accent, strong: readable(strong, g, heading, 3), soft: readable(soft, mix(g, accent, 0.12), heading, 4.5), ok: onSoft(k.ok), warn: onSoft(k.warn), danger: onSoft(k.danger) };
  }
  const inkVars = (i, prefix) => ({
    [`--${prefix}heading`]: i.heading, [`--${prefix}text`]: i.text, [`--${prefix}text-soft`]: i.soft, [`--${prefix}line-strong`]: i.strong,
    [`--${prefix}neon`]: i.accent, [`--${prefix}neon-line`]: rgba(i.accent, 0.5), [`--${prefix}on-neon`]: contrast(i.accent, '#ffffff') >= 4.5 ? '#ffffff' : mix(i.accent, '#000000', 0.85),
    [`--${prefix}ok`]: i.ok, [`--${prefix}warn`]: i.warn, [`--${prefix}danger`]: i.danger
  });

  function tokens(d) {
    const k = d.colors;
    const light = lum(k.bg) > 0.45;
    const one = !twoInks(k);
    const page = ink(k, k.bg, one);
    const card = one ? page : ink(k, k.surface, false);
    // sidebar and account button with their own colour get their own text colours, like in the portal
    const chrome = chromeOf(k);
    const side = chrome === k.surface ? card : ink(k, chrome, false);
    const onFill = contrast(k.accent, '#ffffff') >= 4.5 ? '#ffffff' : mix(k.accent, '#000000', 0.82);
    const r = d.radius; const rb = r ? Math.min(d.buttonRadius, r) : d.buttonRadius;
    let pattern = ['none', 'auto'];
    const f = strengthOf(d) / 100;
    const sp = spacingOf(d) / 100;
    if (!f) d = { ...d, background: 'plain' };
    if (d.background === 'noise') pattern = [noiseImage(f), '180px 180px'];
    if (d.background === 'paper') pattern = [paperImage(f), '240px 240px'];
    if (d.background === 'grid') {
      const fine = rgba(k.line, a3(0.35 * f)); const major = rgba(k.line, a3(0.8 * f));
      const lines = (c) => `linear-gradient(${c} 1px, transparent 1px), linear-gradient(90deg, ${c} 1px, transparent 1px)`;
      const g = Math.round(SPACING_PX.grid * sp); const G = g * 5;
      pattern = [`${lines(major)}, ${lines(fine)}`, `${G}px ${G}px, ${G}px ${G}px, ${g}px ${g}px, ${g}px ${g}px`];
    }
    // dots: below 100 % the line colour fades, above it moves toward the text colour
    if (d.background === 'dots') pattern = [`radial-gradient(${f === 1 ? k.line : f < 1 ? rgba(k.line, a3(f)) : mix(k.line, k.text, Math.min(1, (f - 1) * 0.6))} 1.2px, transparent 1.6px)`, `${Math.round(SPACING_PX.dots * sp)}px ${Math.round(SPACING_PX.dots * sp)}px`];
    if (d.background === 'scanlines') pattern = [`repeating-linear-gradient(0deg, rgba(0, 0, 0, ${f === 1 ? (light ? '0.06' : '0.32') : a3((light ? 0.06 : 0.32) * f)}) 0 1px, transparent 1px 4px)`, 'auto'];
    return {
      '--bg': k.bg, '--surface': k.surface, '--field': k.bg, '--line': k.line,
      ...inkVars(page, ''), ...inkVars(card, 'card-'), ...inkVars(side, 'chrome-'), '--chrome': chrome,
      '--chrome-scheme': extreme(chrome) === '#000000' ? 'light' : 'dark',
      '--fill': k.accent, '--on-fill': onFill, '--line-off': k.line,
      '--r-card': `${r}px`, '--r-control': `${rb}px`, '--r-pill': r || rb ? '999px' : '0px',
      '--f-display': `"${d.fonts.heading}", sans-serif`, '--f-sans': `"${d.fonts.text}", sans-serif`, '--f-mono': `"${d.fonts.numbers}", monospace`,
      '--pattern': pattern[0], '--pattern-size': pattern[1], 'color-scheme': light ? 'light' : 'dark', '--card-scheme': extreme(k.surface) === '#000000' ? 'light' : 'dark'
    };
  }
  const bgSample = (id, bg) => {
    const s = { backgroundColor: bg, backgroundImage: 'none', backgroundSize: 'auto' };
    if (id === 'noise') Object.assign(s, { backgroundImage: NOISE, backgroundSize: '90px' });
    if (id === 'paper') Object.assign(s, { backgroundImage: PAPER, backgroundSize: '120px' });
    if (id === 'grid') Object.assign(s, { backgroundImage: 'linear-gradient(rgba(127,127,127,.4) 1px,transparent 1px),linear-gradient(90deg,rgba(127,127,127,.4) 1px,transparent 1px),linear-gradient(rgba(127,127,127,.25) 1px,transparent 1px),linear-gradient(90deg,rgba(127,127,127,.25) 1px,transparent 1px)', backgroundSize: '30px 30px,30px 30px,6px 6px,6px 6px' });
    if (id === 'scanlines') Object.assign(s, { backgroundImage: 'repeating-linear-gradient(0deg,rgba(255,255,255,.09) 0 1px,transparent 1px 3px)' });
    if (id === 'dots') Object.assign(s, { backgroundImage: 'radial-gradient(rgba(127,127,127,.55) 1px,transparent 1.3px)', backgroundSize: '8px 8px' });
    return s;
  };

  /* ------------------------------------------------------------ the draft */
  const byId = (id) => THEMES.find((t) => t.id === id) || THEMES[0];
  const copy = (o) => JSON.parse(JSON.stringify(o));
  // as in the portal: a new draft starts with sidebar & menu in the card colour
  const withChrome = (t) => ({ ...t, colors: { ...t.colors, chrome: t.colors.chrome || t.colors.surface } });
  const fromTheme = (id, name) => ({ name, ...withChrome(copy(byId(id).start)) });
  const START = { name: 'My design', ...withChrome(copy(byId('crimson').start)) };
  let draft = copy(START);
  const listeners = [];
  function set(patch, why) {
    draft = { ...draft, ...patch };
    listeners.forEach((fn) => fn(draft, why));
  }
  const setIn = (key, sub, value, why) => set({ [key]: { ...draft[key], [sub]: value } }, why);

  /* ------------------------------------------------------------ controls (used in the parts and in the portal copy) */
  const h = (tag, attrs = {}, ...kids) => {
    const el = document.createElement(tag);
    Object.entries(attrs).forEach(([k, v]) => { if (k === 'class') el.className = v; else if (k === 'text') el.textContent = v; else if (k.startsWith('on')) el.addEventListener(k.slice(2), v); else el.setAttribute(k, v); });
    kids.flat().forEach((kid) => kid != null && el.append(kid));
    return el;
  };
  const chev = () => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = '<path d="m6 9 6 6 6-6"/>'; s.classList.add('te-chev'); return s; };

  // a select like the portal's: a field with a list below, each font shown in itself
  let openSelect = null;
  function select(label, options, get, put, fontPreview) {
    const value = h('span', { class: 'te-select-value' });
    const list = h('div', { class: 'te-list', role: 'listbox', hidden: '' });
    const button = h('button', { type: 'button', class: 'te-select', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': label }, value, chev());
    const close = () => { list.hidden = true; button.setAttribute('aria-expanded', 'false'); if (openSelect === close) openSelect = null; };
    const choose = (v) => { put(v); close(); button.focus(); };
    options.forEach(([v, text]) => {
      const o = h('button', { type: 'button', role: 'option', class: 'te-opt', 'data-v': v, text, onclick: () => choose(v) });
      if (fontPreview) o.style.fontFamily = `"${v}", sans-serif`;
      list.append(o);
    });
    button.addEventListener('click', () => {
      if (!list.hidden) { close(); return; }
      if (openSelect) openSelect();
      list.hidden = false; button.setAttribute('aria-expanded', 'true'); openSelect = close;
      const on = $(`[data-v="${CSS.escape(get())}"]`, list); if (on) { list.scrollTop = on.offsetTop - list.clientHeight / 2 + on.offsetHeight / 2; on.focus(); }
    });
    list.addEventListener('keydown', (e) => {
      const opts = $$('.te-opt', list); const i = opts.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); opts[Math.min(i + 1, opts.length - 1)].focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); opts[Math.max(i - 1, 0)].focus(); }
      if (e.key === 'Escape' || e.key === 'Tab') { close(); if (e.key === 'Escape') button.focus(); }
    });
    const wrap = h('div', { class: 'te-select-wrap' }, button, list);
    const sync = () => {
      const v = get(); const o = options.find((x) => x[0] === v);
      value.textContent = o ? o[1] : v;
      if (fontPreview) value.style.fontFamily = `"${v}", sans-serif`;
      $$('.te-opt', list).forEach((x) => x.setAttribute('aria-selected', String(x.dataset.v === v)));
    };
    return { el: wrap, sync };
  }

  function field(label, control) { return h('label', { class: 'te-field' }, h('span', { text: label }), control); }

  const build = {
    name() {
      const input = h('input', { type: 'text', maxlength: '40', spellcheck: 'false', 'aria-label': 'Name' });
      input.addEventListener('input', () => set({ name: input.value.replace(/[<>]/g, '') }, 'name'));
      input.addEventListener('blur', () => { if (!draft.name.trim()) set({ name: 'Custom' }); });
      const base = select('Based on', THEMES.map((t) => [t.id, t.name]), () => draft.base, (v) => set({ ...fromTheme(v, draft.name), effect: draft.effect, logos: draft.logos, backgroundStrength: strengthOf(draft), backgroundSpacing: spacingOf(draft) }, 'base'));
      const el = h('div', { class: 'te-two' }, field('Name', input), h('div', { class: 'te-field' }, h('span', { text: 'Based on' }), base.el));
      return { el, sync: (d, why) => { if (why !== 'name') input.value = d.name; base.sync(); } };
    },
    colors() {
      const items = COLORS.map(([key, label]) => {
        const picker = h('input', { type: 'color', 'aria-label': label });
        const text = h('input', { type: 'text', maxlength: '7', spellcheck: 'false', 'aria-label': `${label} as hex code` });
        picker.addEventListener('input', () => setIn('colors', key, picker.value.toLowerCase(), `c-${key}`));
        const commit = () => { let v = text.value.trim(); if (!v.startsWith('#')) v = `#${v}`; if (HEX.test(v)) setIn('colors', key, v.toLowerCase()); else text.value = (key === 'chrome' ? chromeOf(draft.colors) : draft.colors[key]).toUpperCase(); };
        text.addEventListener('blur', commit);
        text.addEventListener('keydown', (e) => { if (e.key === 'Enter') text.blur(); });
        text.addEventListener('input', () => { let v = text.value.trim(); if (!v.startsWith('#')) v = `#${v}`; if (HEX.test(v)) setIn('colors', key, v.toLowerCase(), `t-${key}`); });
        const el = h('label', { class: 'te-color' }, h('span', { text: label }), h('span', { class: 'te-color-field' }, picker, text));
        return { el, sync: (d, why) => { const v = key === 'chrome' ? chromeOf(d.colors) : d.colors[key]; picker.value = v; if (why !== `t-${key}`) text.value = v.toUpperCase(); } };
      });
      return { el: h('div', { class: 'te-colors' }, items.map((i) => i.el)), sync: (d, why, real) => items.forEach((i) => i.sync(real || d, why)) };
    },
    fonts() {
      const items = [['heading', 'Headings'], ['text', 'Text'], ['numbers', 'Numbers']].map(([key, label]) => {
        const s = select(label, FONTS.map((f) => [f, f]), () => draft.fonts[key], (v) => setIn('fonts', key, v), true);
        return { el: h('div', { class: 'te-field' }, h('span', { text: label }), s.el), sync: s.sync };
      });
      return { el: h('div', { class: 'te-three' }, items.map((i) => i.el)), sync: () => items.forEach((i) => i.sync()) };
    },
    corners() {
      const items = [['radius', 'Cards'], ['buttonRadius', 'Buttons']].map(([key, label]) => {
        const range = h('input', { type: 'range', min: '0', max: '24', step: '1', 'aria-label': `${label} corners` });
        const out = h('output');
        range.addEventListener('input', () => set({ [key]: Number(range.value) }));
        return { el: h('div', { class: 'te-slider' }, h('span', { text: label }), range, out), sync: (d) => { range.value = d[key]; range.style.setProperty('--pct', `${(d[key] / 24) * 100}%`); out.textContent = `${d[key]} px`; } };
      });
      return { el: h('div', { class: 'te-sliders' }, items.map((i) => i.el)), sync: (d) => items.forEach((i) => i.sync(d)) };
    },
    bars() {
      const buttons = BARS.map(([id, label]) => {
        const sample = h('span', { class: `te-bar ${id}` }, id === 'solid' ? h('i') : Array.from({ length: 9 }, () => h('i')));
        // "Solid" stands for both solid styles, the switch Rounded picks the ends (as in the portal)
        return h('button', { type: 'button', role: 'radio', class: 'te-option', 'data-v': id, onclick: () => { if (!(id === 'solid' && isSolid(draft))) set({ bars: id }); } }, sample, h('span', { text: label }));
      });
      return { el: h('div', { class: 'te-options', role: 'radiogroup', 'aria-label': 'Bars' }, buttons), sync: (d) => buttons.forEach((b) => { const on = b.dataset.v === 'solid' ? isSolid(d) : b.dataset.v === d.bars; b.classList.toggle('active', on); b.setAttribute('aria-checked', String(on)); if (b.dataset.v === 'solid') $('.te-bar', b).classList.toggle('solid-round', d.bars === 'solid-round'); $$('i', b).forEach((i, n) => { i.style.background = b.dataset.v === 'center' || b.dataset.v === 'solid' || n < 6 ? d.colors.accent : d.colors.line; }); }) };
    },
    background() {
      const buttons = BGS.map(([id, label]) => h('button', { type: 'button', role: 'radio', class: 'te-option', 'data-v': id, onclick: () => set({ background: id }) }, h('span', { class: 'te-bg' }), h('span', { text: label })));
      return { el: h('div', { class: 'te-options', role: 'radiogroup', 'aria-label': 'Background' }, buttons), sync: (d) => buttons.forEach((b) => { const on = b.dataset.v === d.background; b.classList.toggle('active', on); b.setAttribute('aria-checked', String(on)); Object.assign($('.te-bg', b).style, bgSample(b.dataset.v, d.colors.bg)); }) };
    },
    strength() {
      const range = h('input', { type: 'range', min: String(STRENGTH.min), max: String(STRENGTH.max), step: String(STRENGTH.step), 'aria-label': 'Background strength' });
      const out = h('output');
      range.addEventListener('input', () => set({ backgroundStrength: Number(range.value) }));
      const el = h('div', { class: 'te-sliders' }, h('div', { class: 'te-slider' }, h('span', { text: 'Strength' }), range, out));
      return { el, sync: (d) => { const v = strengthOf(d); range.value = v; range.disabled = d.background === 'plain'; range.style.setProperty('--pct', `${((v - STRENGTH.min) / (STRENGTH.max - STRENGTH.min)) * 100}%`); out.textContent = `${v} %`; } };
    },
    round() {
      const input = h('input', { type: 'checkbox', role: 'switch', 'aria-label': 'Rounded bar ends' });
      input.addEventListener('change', () => set({ bars: input.checked ? 'solid-round' : 'solid' }));
      const el = h('label', { class: 'te-switch' }, input, h('span', { class: 'te-switch-track', 'aria-hidden': 'true' }), h('span', { text: 'Rounded ends on solid bars' }));
      return { el, sync: (d) => { input.checked = d.bars === 'solid-round'; input.disabled = !isSolid(d); el.classList.toggle('off', !isSolid(d)); } };
    },
    spacing() {
      const range = h('input', { type: 'range', min: String(SPACING.min), max: String(SPACING.max), step: String(SPACING.step), 'aria-label': 'Pattern spacing' });
      const out = h('output');
      range.addEventListener('input', () => set({ backgroundSpacing: Number(range.value) }));
      const el = h('div', { class: 'te-sliders' }, h('div', { class: 'te-slider' }, h('span', { text: 'Spacing' }), range, out));
      return { el, sync: (d) => { const v = spacingOf(d); const spaced = SPACED.includes(d.background); range.value = v; range.disabled = !spaced; range.style.setProperty('--pct', `${((v - SPACING.min) / (SPACING.max - SPACING.min)) * 100}%`); out.textContent = `${Math.round((SPACING_PX[spaced ? d.background : 'dots'] * v) / 100)} px`; } };
    },
    logos() {
      const input = h('input', { type: 'checkbox', role: 'switch', 'aria-label': 'App logos' });
      input.addEventListener('change', () => set({ logos: input.checked }, 'logos'));
      const el = h('label', { class: 'te-switch' }, input, h('span', { class: 'te-switch-track', 'aria-hidden': 'true' }), h('span', { text: 'Real app logos on the tiles' }));
      return { el, sync: (d) => { input.checked = !!d.logos; } };
    },
    effect() {
      const buttons = EFFECTS.map(([id, label]) => h('button', { type: 'button', role: 'radio', 'data-v': id, title: FX_TEXT[id], text: label, onclick: () => set({ effect: id }, 'effect') }));
      return { el: h('div', { class: 'te-seg', role: 'radiogroup', 'aria-label': 'Effect' }, buttons), sync: (d) => buttons.forEach((b) => { const on = b.dataset.v === d.effect; b.classList.toggle('active', on); b.setAttribute('aria-checked', String(on)); }) };
    }
  };

  // every themed area (the panels of the parts and the portal copy) gets the tokens of the draft
  const scopes = [];
  function paintScopes(d) {
    const t = tokens(d);
    scopes.forEach((el) => {
      Object.entries(t).forEach(([k, v]) => el.style.setProperty(k, v));
      el.dataset.shape = d.radius || d.buttonRadius ? 'round' : 'square';
      el.dataset.bars = d.bars;
    });
  }
  // the controls of the parts keep the look of the website (Neon); only the portal copy shows the draft
  const NEON = { accent: '#c5ff3a', line: '#2c3739', bg: '#070909' };
  function mount(kind, host, fixed) {
    const c = build[kind]();
    host.append(c.el);
    listeners.push(fixed ? (d, why) => c.sync({ ...d, colors: { ...d.colors, ...NEON } }, why, d) : c.sync);
    return c;
  }

  /* ------------------------------------------------------------ the editor parts */
  $$('[data-controls]').forEach((panel) => {
    panel.classList.add('te', 'te-neon');
    panel.dataset.controls.split(' ').forEach((kind) => mount(kind, panel.appendChild(h('div', { class: `te-part te-part-${kind}` })), true));
  });

  /* ------------------------------------------------------------ the portal copy */
  const ICONS = {
    dashboard: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>',
    server: '<rect x="3" y="4" width="18" height="7" rx="1"/><rect x="3" y="13" width="18" height="7" rx="1"/><path d="M7 7.5h.01M7 16.5h.01"/>',
    apps: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><circle cx="17.5" cy="17.5" r="3.5"/>',
    store: '<path d="M4 9h16l-1-5H5z"/><path d="M5 9v11h14V9"/><path d="M9 20v-6h6v6"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z"/>',
    backups: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/><path d="M8 12h.01"/>',
    tasks: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',
    ip: '<circle cx="12" cy="5" r="2"/><circle cx="5" cy="19" r="2"/><circle cx="19" cy="19" r="2"/><path d="M12 7v5M12 12l-6 5M12 12l6 5"/>',
    racks: '<rect x="5" y="3" width="14" height="18" rx="1"/><path d="M5 8h14M5 13h14M5 18h14"/>',
    updates: '<path d="M12 3 4 6v6c0 4.5 3.4 8 8 9 4.6-1 8-4.5 8-9V6z"/>',
    logs: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 11h6M9 15h6M9 7h3"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M2 12h3M19 12h3M4.9 19.1 7 17M17 7l2.1-2.1"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    side: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
    rocket: '<g transform="rotate(-45 12 12)"><path d="M12.5 15.5 8.5 11.5c1.6-4.4 4.8-7.2 10-7.9.3 0 .5.2.5.5-.7 5.2-3.5 8.4-7.9 10z"/><path d="M8.5 11.5H5.2l2.4-3.1c.4-.5 1-.8 1.6-.8h2.2"/><path d="M12.5 15.5v3.3l3.1-2.4c.5-.4.8-1 .8-1.6v-2.2"/><circle cx="15" cy="9" r="1.3"/></g>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>'
  };
  const icon = (n) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;
  const NAV = [['dashboard', 'Dashboard'], ['server', 'Server', 5], ['apps', 'Apps', 3], ['store', 'App Store'], ['globe', 'Public Access'], ['backups', 'Backups'], ['tasks', 'Tasks'], ['ip', 'IP addresses'], ['racks', 'Racks'], ['updates', 'Updates'], ['logs', 'Logs'], ['settings', 'Settings']];

  const stage = $('[data-replica]');
  const pr = h('div', { class: 'pr te', 'aria-label': 'Live copy of the UPC page Custom theme' });
  pr.innerHTML = `
    <aside class="pr-side" aria-hidden="true">
      <div class="pr-brand"><div><b>UPC<i>.</i></b><small>Ultimate Private Cloud</small></div>${icon('side')}</div>
      <nav>${NAV.map(([i, t, n]) => `<span class="pr-nav${i === 'settings' ? ' on' : ''}">${icon(i)}<span>${t}</span>${n ? `<em>${n}</em>` : ''}</span>`).join('')}</nav>
      <span class="pr-rocket">${icon('rocket')}</span>
    </aside>
    <div class="pr-main">
      <div class="pr-top" aria-hidden="true">
        <span class="pr-menu">${icon('menu')}</span>
        <span class="pr-search">${icon('search')}<span>Search servers, apps or pages...</span><kbd>Ctrl K</kbd></span>
        <span class="pr-user"><b>AB</b><span>Alex Beispiel</span>${chev().outerHTML}</span>
      </div>
      <div class="pr-page">
        <div class="pr-head"><span class="pr-back">‹ Settings</span><h1>Custom theme</h1><p>Your own colours, shapes and effects. Save or Cancel takes you back to the settings.</p></div>
        <div class="pr-live"><i></i>Live: the whole page shows your settings at once. Only Save keeps them, Cancel restores the previous theme.</div>
      </div>
    </div>`;
  stage.append(pr);
  scopes.push(pr);
  const page = $('.pr-page', pr);
  [['name', 'Name and base', 'Starts as a copy of an existing theme.'], ['colors', 'Colours', 'Page, card and sidebar & menu are the only backgrounds. Sidebar & menu colours the sidebar and the account menu, so they can stand apart from the cards.'], ['fonts', 'Fonts', 'Only fonts that ship with UPC.'], ['corners', 'Corners', '0 is square like Neon.'], ['bars', 'Bars', 'Shape of the segments in every bar.'], ['round', 'Rounded', 'On: solid bars have round ends. Off: square.'], ['background', 'Background', 'Pattern on the page colour, always subtle.'], ['strength', 'Background strength', 'How strong the pattern is. 100 % as designed, 0 % off.'], ['spacing', 'Pattern spacing', 'How far apart the dots or grid lines are. 100 % as designed.'], ['effect', 'Effect', 'Instead of glitch. Off: soft fades.'], ['logos', 'App logos', 'On: app tiles show the real logo. Off: monogram.']].forEach(([kind, title, text]) => {
    const control = h('div', { class: 'pr-control' });
    const small = h('small', { text });
    const row = h('div', { class: 'pr-row' }, h('div', { class: 'pr-label' }, h('strong', { text: title }), small), control);
    page.append(row);
    // as in the portal: Rounded only for solid bars, spacing only for dots and grid
    if (kind === 'round') listeners.push((d) => { row.hidden = !isSolid(d); });
    if (kind === 'spacing') listeners.push((d) => { row.hidden = !SPACED.includes(d.background); });
    // as in the portal: the colours say when the text adapts to page and card
    if (kind === 'strength') listeners.push((d) => { small.textContent = d.background === 'plain' ? `${text} Plain has no pattern.` : text; });
    if (kind === 'colors') listeners.push((d) => { small.textContent = twoInks(d.colors) ? 'Page, card and sidebar & menu are the only backgrounds. Light and dark mixed: the text adapts on each so it stays readable.' : text; });
    mount(kind, control);
  });

  // the copy is drawn at a fixed portal size and scaled to the frame; narrow screens get the phone layout
  function fit() {
    const w = stage.clientWidth; if (!w) return;
    const narrow = w < 720;
    const baseW = narrow ? 430 : 1920; const baseH = narrow ? 860 : 1080;
    pr.classList.toggle('narrow', narrow);
    pr.style.width = `${baseW}px`; pr.style.height = `${baseH}px`;
    const s = w / baseW;
    pr.style.transform = `scale(${s})`;
    stage.style.height = `${baseH * s}px`;
  }
  new ResizeObserver(fit).observe(stage);
  fit();

  // the effect of the theme plays on the page of the copy, like a window opening in the portal
  function play(fx) {
    if (still()) return;
    page.classList.remove(...[...page.classList].filter((c) => c.startsWith('fx-')));
    void page.offsetWidth;
    page.classList.add(`fx-${fx}`);
  }
  page.addEventListener('animationend', (e) => { if (e.target === page) page.className = 'pr-page'; });

  document.addEventListener('click', (e) => { if (openSelect && !e.target.closest('.te-select-wrap')) openSelect(); });

  /* ------------------------------------------------------------ the theme file of the draft */
  const PORTAL_ID = { clear: 'klar', 'northern-light': 'nordlicht', blueprint: 'blaupause', newsprint: 'zeitung', 'deep-sea': 'tiefsee' };
  const fileName = (n) => `${String(n || 'theme').toLowerCase().replace(/[^a-z0-9äöüß]+/g, '-').replace(/^-+|-+$/g, '') || 'theme'}.upc-theme.json`;
  const themeFile = (d) => ({ upcTheme: 1, name: d.name.trim() || 'Custom', base: PORTAL_ID[d.base] || d.base, colors: { bg: d.colors.bg, surface: d.colors.surface, chrome: chromeOf(d.colors), line: d.colors.line, text: d.colors.text, accent: d.colors.accent, ok: d.colors.ok, warn: d.colors.warn, danger: d.colors.danger }, fonts: d.fonts, radius: d.radius, buttonRadius: d.buttonRadius, bars: d.bars, background: d.background, backgroundStrength: strengthOf(d), backgroundSpacing: spacingOf(d), effect: d.effect, logos: !!d.logos });
  const code = $('#theme-json code'); const fileLabel = $('[data-file-name]'); const download = $('[data-download]');
  const card = download ? { name: $('[data-card-name]', download), text: $('[data-card-text]', download), sw: $('.file-sw', download) } : null;
  const fontList = (f) => [...new Set([f.heading, f.text, f.numbers])].join(', ');
  const pretty = (o) => JSON.stringify(o, null, 2)
    .replace(/"colors": \{\s*"bg": ("[^"]+"),\s*"surface": ("[^"]+"),\s*"chrome": ("[^"]+"),\s*"line": ("[^"]+"),\s*"text": ("[^"]+"),\s*"accent": ("[^"]+"),\s*"ok": ("[^"]+"),\s*"warn": ("[^"]+"),\s*"danger": ("[^"]+")\s*\}/,
      '"colors": {\n    "bg": $1, "surface": $2, "chrome": $3,\n    "line": $4, "text": $5,\n    "accent": $6, "ok": $7,\n    "warn": $8, "danger": $9\n  }')
    .replace(/"fonts": \{\s*"heading": ("[^"]+"),\s*"text": ("[^"]+"),\s*"numbers": ("[^"]+")\s*\}/, '"fonts": {\n    "heading": $1,\n    "text": $2, "numbers": $3\n  }');
  listeners.push((d) => {
    if (code) code.textContent = pretty(themeFile(d));
    if (fileLabel) fileLabel.textContent = fileName(d.name);
    if (card) {
      card.name.textContent = d.name.trim() || 'Custom';
      card.text.textContent = `Your design from the editor above, based on ${byId(d.base).name}: ${fontList(d.fonts)}, effect ${EFFECTS.find((e) => e[0] === d.effect)[1]}. Saved as ${fileName(d.name)}`;
      card.sw.style.cssText = `--a:${d.colors.accent};--b:${d.colors.bg};--c:${d.colors.surface};--d:${d.colors.ok}`;
    }
  });
  download?.addEventListener('click', (e) => {
    e.preventDefault();
    const url = URL.createObjectURL(new Blob([JSON.stringify(themeFile(draft), null, 2)], { type: 'application/json' }));
    const a = h('a', { href: url, download: fileName(draft.name) }); document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  $('[data-reset]')?.addEventListener('click', () => set(copy(START), 'base'));

  listeners.unshift(paintScopes);
  listeners.push((d, why) => { if (why === 'effect' || why === 'base') play(d.effect); });
  set({});
})();
