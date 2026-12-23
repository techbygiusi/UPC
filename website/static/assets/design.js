// UPC website, Design page: theme bar, picture per theme and page, effect of the theme, lightbox for the editor pictures.
// The themes come from upc-themes.js. A theme can be opened directly: design.html#crimson
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const THEMES = window.UPC_THEMES || [];
  const box = $('[data-lightbox]');
  const zoom = (src, alt) => { if (!box) return; const img = $('img', box); img.src = src; img.alt = alt || ''; box.hidden = false; $('[data-close]', box).focus(); };
  $$('a.zoom').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); zoom(a.getAttribute('href'), $('img', a)?.alt); }));

  const root = $('[data-themer]');
  if (!root || !THEMES.length) return;
  // the start page switch `effects off` and reduced motion keep the pictures still
  const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches || (() => { try { return localStorage.getItem('upc-effects') === 'off'; } catch (_) { return false; } })();
  if (still()) document.documentElement.dataset.fx = 'off';
  const bar = $('[data-bar]', root); const img = $('[data-img]', root); const frame = $('[data-frame]', root);
  const views = { dashboard: 'Dashboard', server: 'Server details' };
  let current = THEMES[0]; let view = 'dashboard';
  const src = (t, v) => `design/${t.id}-${v}.webp`;

  THEMES.forEach((t) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'theme-chip'; b.setAttribute('role', 'radio'); b.dataset.theme = t.id;
    const c = t.c;
    b.style.cssText = `--b:${c.bg};--s:${c.surface};--l:${c.line};--a:${c.accent}`;
    b.innerHTML = `<span class="sw" aria-hidden="true"><i></i><i></i><b><em style="background:${c.ok}"></em><em style="background:${c.warn}"></em><em style="background:${c.danger}"></em></b></span><span>${t.name}</span>`;
    b.addEventListener('click', () => show(t, true));
    bar.append(b);
  });
  // arrow keys move through the themes like a radio group
  bar.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!step) return;
    e.preventDefault(); const i = (THEMES.indexOf(current) + step + THEMES.length) % THEMES.length; show(THEMES[i], true); $(`[data-theme="${THEMES[i].id}"]`, bar).focus();
  });

  // load every picture once in the background, so a click switches without waiting
  const warm = () => THEMES.forEach((t) => Object.keys(views).forEach((v) => { const i = new Image(); i.src = src(t, v); }));
  if ('requestIdleCallback' in window) requestIdleCallback(warm, { timeout: 3000 }); else setTimeout(warm, 1500);

  let typing;
  function type(text) {
    const out = $('[data-cmd]', root); clearInterval(typing);
    if (still()) { out.textContent = text; return; }
    let n = 0; out.textContent = '';
    typing = setInterval(() => { out.textContent = text.slice(0, ++n); if (n >= text.length) clearInterval(typing); }, 35);
  }
  function paint(play) {
    const t = current;
    const next = src(t, view);
    const swap = () => {
      img.alt = `UPC ${views[view].toLowerCase()} in the theme ${t.name}`;
      img.className = '';
      if (play && !still()) { void img.offsetWidth; img.className = `fx-${t.fx}`; }
    };
    if (img.getAttribute('src') !== next) {
      const pre = new Image(); pre.onload = () => { img.src = next; swap(); }; pre.onerror = () => { img.src = next; swap(); }; pre.src = next;
    } else swap();
  }
  function show(t, play) {
    current = t;
    $$('.theme-chip', bar).forEach((b) => { const on = b.dataset.theme === t.id; b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; });
    // keep the active theme visible in the sideways scrolling bar (phones)
    const chip = $(`[data-theme="${t.id}"]`, bar);
    if (chip && bar.scrollWidth > bar.clientWidth) bar.scrollTo({ left: chip.offsetLeft - bar.offsetLeft - 2, behavior: play && !still() ? 'smooth' : 'auto' });
    $('[data-name]', root).textContent = t.name;
    $('[data-mood]', root).textContent = t.mood;
    $('[data-fonts]', root).textContent = t.fonts;
    $('[data-fx]', root).textContent = t.fxName;
    $('[data-fx]', root).title = t.fxText;
    $('[data-corners]', root).textContent = t.corners ? `${t.corners} px` : 'Square';
    type(t.id);
    paint(play);
    if (play) history.replaceState(null, '', `#${t.id}`);
  }
  // another page of the same theme: a short cross fade, the effect belongs to the theme change only
  $$('[data-view]', root).forEach((b) => b.addEventListener('click', () => {
    if (view === b.dataset.view) return;
    view = b.dataset.view;
    $$('[data-view]', root).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    const next = src(current, view); const pre = new Image();
    const swap = () => { img.src = next; img.alt = `UPC ${views[view].toLowerCase()} in the theme ${current.name}`; requestAnimationFrame(() => img.classList.remove('out')); };
    img.className = still() ? '' : 'out';
    pre.onload = pre.onerror = () => setTimeout(swap, still() ? 0 : 180); pre.src = next;
  }));
  img.addEventListener('click', () => zoom(img.src, img.alt));
  img.addEventListener('animationend', () => { img.className = ''; });

  const fromHash = () => THEMES.find((t) => `#${t.id}` === location.hash);
  const start = fromHash();
  show(start || THEMES[0], false);
  if (start) setTimeout(() => { $('#themes').scrollIntoView(); paint(true); }, 50);
  window.addEventListener('hashchange', () => { const t = fromHash(); if (t && t !== current) show(t, true); });
  frame.hidden = false;
})();
