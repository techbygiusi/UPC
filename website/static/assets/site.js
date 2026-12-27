// UPC website: soft reveal on scroll, gallery, lightbox, copy buttons, mobile menu. No dependencies.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];

  // top bar border after scrolling
  const top = $('.top');
  const onScroll = () => top && top.classList.toggle('scrolled', window.scrollY > 8);
  window.addEventListener('scroll', onScroll, { passive: true }); onScroll();

  // reveal
  const items = $$('.reveal');
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
    items.forEach((el) => io.observe(el));
  } else items.forEach((el) => el.classList.add('in'));

  // mobile menu (home: top nav; docs: sidebar)
  const menu = $('[data-menu]');
  if (menu) {
    const target = $('[data-side]') || $('.top-nav');
    menu.addEventListener('click', () => {
      const open = !target.classList.contains('open');
      target.classList.toggle('open', open);
      menu.setAttribute('aria-expanded', String(open));
      menu.setAttribute('aria-label', open ? 'Close the menu' : 'Open the menu');
    });
    target.addEventListener('click', (e) => { if (e.target.closest('a')) { target.classList.remove('open'); menu.setAttribute('aria-expanded', 'false'); } });
  }

  // lightbox
  const box = $('[data-lightbox]');
  const openBox = (src, alt) => { if (!box) return; const img = $('img', box); img.src = src; img.alt = alt || ''; box.hidden = false; $('[data-close]', box).focus(); };
  const closeBox = () => { if (box) box.hidden = true; };
  if (box) { box.addEventListener('click', closeBox); document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeBox(); }); }

  // gallery
  const g = $('[data-gallery]');
  if (g) {
    const buttons = $$('[data-shot]', g);
    const img = $('[data-stage-img]', g);
    const cap = $('[data-caption]', g);
    const count = $('[data-count]', g);
    let i = 0; let timer;
    buttons.forEach((b) => { const pre = new Image(); pre.src = `shots/${b.dataset.shot}.webp`; });
    const show = (n) => {
      i = (n + buttons.length) % buttons.length;
      const b = buttons[i];
      img.classList.add('fading');
      setTimeout(() => { img.src = `shots/${b.dataset.shot}.webp`; img.alt = b.dataset.text; img.classList.remove('fading'); }, 220);
      cap.textContent = b.dataset.text;
      count.textContent = `${i + 1} / ${buttons.length}`;
      buttons.forEach((x, k) => x.setAttribute('aria-current', String(k === i)));
    };
    const auto = () => { clearInterval(timer); if (!matchMedia('(prefers-reduced-motion: reduce)').matches) timer = setInterval(() => show(i + 1), 6000); };
    buttons.forEach((b, k) => b.addEventListener('click', () => { show(k); auto(); }));
    $('[data-prev]', g).addEventListener('click', () => { show(i - 1); auto(); });
    $('[data-next]', g).addEventListener('click', () => { show(i + 1); auto(); });
    g.addEventListener('mouseenter', () => clearInterval(timer));
    g.addEventListener('mouseleave', auto);
    g.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft') show(i - 1); if (e.key === 'ArrowRight') show(i + 1); });
    img.addEventListener('click', () => openBox(img.src, img.alt));
    let x0 = null;
    img.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    img.addEventListener('touchend', (e) => { if (x0 === null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 40) { show(dx < 0 ? i + 1 : i - 1); auto(); } x0 = null; });
    show(0); auto();
  }

  // docs screenshots open in the lightbox, or a new tab without it
  $$('.shot a.zoom').forEach((a) => a.addEventListener('click', (e) => { if (box) { e.preventDefault(); openBox(a.href, $('img', a).alt); } }));
  if (!box && $('.prose')) {
    const lb = document.createElement('div'); lb.className = 'lightbox'; lb.hidden = true; lb.setAttribute('data-lightbox', '');
    lb.innerHTML = '<img alt=""><button aria-label="Close" data-close>Close</button>'; document.body.append(lb);
    lb.addEventListener('click', () => { lb.hidden = true; });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') lb.hidden = true; });
    $$('.shot a.zoom').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); const im = $('img', lb); im.src = a.href; lb.hidden = false; }));
  }

  // copying also works where the clipboard API is blocked
  window.upcCopy = async (text) => {
    try { await navigator.clipboard.writeText(text); return; } catch (_) { /* use the old way */ }
    const a = document.createElement('textarea'); a.value = text; a.style.cssText = 'position:fixed;opacity:0'; document.body.append(a); a.select();
    const ok = document.execCommand('copy'); a.remove(); if (!ok) throw new Error('copy');
  };

  // copy buttons
  const copy = async (btn, text) => {
    try { await window.upcCopy(text); btn.textContent = 'Copied'; btn.classList.add('done'); setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('done'); }, 1600); } catch (_) { /* clipboard blocked */ }
  };
  $$('[data-copy]').forEach((b) => b.addEventListener('click', () => copy(b, $(b.dataset.copy).innerText.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n').trim())));
  // the button sits next to the code, not inside the scrolling block, so it stays put when the code scrolls sideways
  $$('.prose pre').forEach((pre) => {
    const wrap = document.createElement('div'); wrap.className = 'code-wrap';
    pre.replaceWith(wrap); wrap.append(pre);
    const b = document.createElement('button'); b.className = 'copy'; b.textContent = 'Copy'; b.type = 'button';
    b.addEventListener('click', () => copy(b, ($('code', pre) || pre).innerText));
    wrap.append(b);
  });

  // docs: remember the usage mode; on the start page a #page hash opens that page in the chosen mode
  const MODE_KEY = 'upc-docs-mode';
  $$('[data-mode]').forEach((a) => a.addEventListener('click', () => { try { localStorage.setItem(MODE_KEY, a.dataset.mode); } catch (_) { /* private mode */ } }));
  if (document.body.classList.contains('chooser')) {
    const target = location.hash.replace(/^#/, '').replace(/[^a-z0-9-]/g, '');
    if (target) $$('main a[data-mode], .seg a[data-mode]').forEach((a) => { a.href = `${a.dataset.mode}/${target}.html`; });
    let last = null; try { last = localStorage.getItem(MODE_KEY); } catch (_) { /* private mode */ }
    const card = last && $(`.choice[data-mode="${last}"]`); if (card) card.classList.add('last');
    // pages that exist in both modes open in the mode used last
    if (last === 'shared') $$('.side-group a, .docs-tabs a, a[data-any-mode]').forEach((a) => { const h = a.getAttribute('href'); if (/^personal\/(?!index)/.test(h)) a.setAttribute('href', h.replace('personal/', 'shared/')); });
  }

  // docs: bring the current page into view in the side menu
  const side = $('.docs [data-side]');
  const here = side && $('a[aria-current="page"]', side);
  if (here) side.scrollTop = Math.max(0, here.offsetTop - side.clientHeight / 2);

  // docs: mark the section being read in "On this page"
  const toc = $('[data-toc]');
  if (toc) {
    const links = $$('a', toc);
    const heads = links.map((a) => document.getElementById(decodeURIComponent(a.hash.slice(1))));
    let active = null; let queued = false;
    const spy = () => {
      queued = false;
      const line = (top ? top.offsetHeight : 0) + 48;
      let n = 0;
      heads.forEach((h, k) => { if (h && h.getBoundingClientRect().top <= line) n = k; });
      // the last sections may be too short to reach the line
      if (window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) n = heads.length - 1;
      if (links[n] === active) return;
      if (active) active.removeAttribute('aria-current');
      active = links[n]; active.setAttribute('aria-current', 'true');
      if (active.offsetTop < toc.scrollTop || active.offsetTop + active.offsetHeight > toc.scrollTop + toc.clientHeight) toc.scrollTop = active.offsetTop - toc.clientHeight / 2;
    };
    const queue = () => { if (!queued) { queued = true; requestAnimationFrame(spy); } };
    window.addEventListener('scroll', queue, { passive: true });
    window.addEventListener('resize', queue);
    spy();
  }

  // docs: search (button or Ctrl K), index per usage mode
  const sb = $('[data-search]');
  if (sb && window.HTMLDialogElement) {
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    if (mac) $('kbd', sb).textContent = '⌘ K';
    let mode = sb.dataset.searchMode;
    if (!mode) { try { mode = localStorage.getItem(MODE_KEY); } catch (_) { /* private mode */ } }
    if (mode !== 'shared') mode = 'personal';
    const dlg = document.createElement('dialog'); dlg.className = 'search'; dlg.setAttribute('aria-label', 'Search the docs');
    dlg.innerHTML = '<div class="search-head"><input type="text" placeholder="Search the docs" aria-label="Search the docs" autocomplete="off" spellcheck="false" enterkeyhint="search"><button type="button">Close</button></div><p class="search-note" role="status"></p><div class="search-list"></div>';
    document.body.append(dlg);
    const input = $('input', dlg); const list = $('.search-list', dlg); const note = $('.search-note', dlg);
    let index = null; let sel = 0;
    const words = () => input.value.toLowerCase().split(/\s+/).filter(Boolean);
    const mark = (el, text, ws) => {
      const low = text.toLowerCase(); let pos = 0;
      while (pos < text.length) {
        let at = -1; let len = 0;
        ws.forEach((w) => { const k = low.indexOf(w, pos); if (k >= 0 && (at < 0 || k < at || (k === at && w.length > len))) { at = k; len = w.length; } });
        if (at < 0) break;
        const m = document.createElement('mark'); m.textContent = text.slice(at, at + len);
        el.append(text.slice(pos, at), m); pos = at + len;
      }
      el.append(text.slice(pos));
      return el;
    };
    const make = (tag, text, ws) => mark(document.createElement(tag), text, ws);
    const select = (n) => {
      const all = $$('a', list); if (!all.length) return;
      sel = (n + all.length) % all.length;
      all.forEach((a, k) => a.classList.toggle('sel', k === sel));
      all[sel].scrollIntoView({ block: 'nearest' });
    };
    const run = () => {
      const ws = words(); list.replaceChildren();
      if (!index) return;
      if (!ws.length) { note.textContent = 'Type to find pages and sections.'; return; }
      const hits = index.map((e) => {
        const t = e.t.toLowerCase(); const h = e.h.toLowerCase(); const x = e.x.toLowerCase();
        let score = e.h ? 0 : 1;
        for (const w of ws) {
          const s = (t.includes(w) ? (e.h ? 4 : 12) : 0) + (h.includes(w) ? 8 : 0) + (x.includes(w) ? 1 : 0);
          if (!s) return null;
          score += s;
        }
        return { e, score };
      }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, 20);
      note.textContent = hits.length ? '' : 'Nothing found.';
      hits.forEach(({ e }) => {
        const a = document.createElement('a'); a.href = `${sb.dataset.search}/${e.u}`;
        a.append(make('b', e.h || e.t, ws), make('small', e.h ? `${e.g} · ${e.t}` : e.g, []));
        if (e.x) {
          const found = ws.map((w) => e.x.toLowerCase().indexOf(w)).filter((k) => k >= 0);
          const from = found.length ? Math.max(0, Math.min(...found) - 40) : 0;
          a.append(make('span', (from ? '… ' : '') + e.x.slice(from, from + 150) + (e.x.length > from + 150 ? ' …' : ''), ws));
        }
        list.append(a);
      });
      list.scrollTop = 0; select(0);
    };
    const open = async () => {
      if (dlg.open) return;
      dlg.showModal(); input.focus(); input.select();
      if (!index) {
        note.textContent = 'Loading';
        try { const r = await fetch(`${sb.dataset.search}/search-${mode}.json?v=${sb.dataset.searchV}`); if (!r.ok) throw new Error(r.status); index = await r.json(); } catch (_) { note.textContent = 'The search could not be loaded. Close it and try again.'; return; }
      }
      run();
    };
    sb.addEventListener('click', open);
    document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); open(); } });
    input.addEventListener('input', run);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown') { e.preventDefault(); select(sel + 1); }
      if (e.key === 'ArrowUp') { e.preventDefault(); select(sel - 1); }
      if (e.key === 'Enter') { const a = $$('a', list)[sel]; if (a) { e.preventDefault(); a.click(); } }
    });
    $('button', dlg).addEventListener('click', () => dlg.close());
    dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.closest('a')) dlg.close(); });
  }

  // Rocket scrollbar for Firefox and Firefox based browsers (Zen, LibreWolf ...): Gecko cannot draw a picture in the
  // scrollbar thumb, so there the native bar is hidden and this draws the same rocket on top. Chromium and Safari
  // draw it with ::-webkit-scrollbar in site.css. Mouse only, touch devices keep their own overlay bars.
  if (window.CSS && CSS.supports('-moz-appearance', 'none')
      && matchMedia('(hover: hover) and (pointer: fine)').matches) {
    const root = document.documentElement; root.classList.add('rk-js');
    const bars = [];
    const make = (el) => {
      if (bars.some((b) => b.el === el)) return;
      const page = el === root;
      const rail = document.createElement('div'); rail.className = 'rk-bar'; rail.setAttribute('aria-hidden', 'true');
      const thumb = document.createElement('div'); thumb.className = 'rk-thumb'; rail.append(thumb);
      (page ? document.body : (el.closest('dialog') || document.body)).append(rail);
      const b = { el, page, rail, thumb, len: 0, size: 0 };
      const px = () => { const max = el.scrollHeight - el.clientHeight; return max > 0 && b.len > b.size ? max / (b.len - b.size) : 0; };
      thumb.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return; e.preventDefault(); thumb.setPointerCapture(e.pointerId);
        const y0 = e.clientY; const s0 = el.scrollTop; const k = px(); rail.classList.add('drag');
        const move = (ev) => { el.scrollTo({ top: s0 + (ev.clientY - y0) * k, behavior: 'instant' }); };
        const up = () => { rail.classList.remove('drag'); thumb.removeEventListener('pointermove', move); thumb.removeEventListener('pointerup', up); thumb.removeEventListener('pointercancel', up); };
        thumb.addEventListener('pointermove', move); thumb.addEventListener('pointerup', up); thumb.addEventListener('pointercancel', up);
      });
      // click on the free rail pages up or down, like a native bar
      rail.addEventListener('pointerdown', (e) => {
        if (e.target !== rail || e.button !== 0) return; e.preventDefault();
        const t = thumb.getBoundingClientRect(); el.scrollBy({ top: (e.clientY < t.top ? -1 : 1) * el.clientHeight * 0.9 });
      });
      if (!page) rail.addEventListener('wheel', (e) => { e.preventDefault(); el.scrollBy({ top: e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientHeight : 1) }); }, { passive: false });
      bars.push(b);
    };
    const draw = (b) => {
      const { el, page, rail, thumb } = b;
      const r = page ? { top: 0, right: innerWidth, height: innerHeight, width: innerWidth } : el.getBoundingClientRect();
      const view = page ? innerHeight : el.clientHeight; const full = el.scrollHeight;
      const show = el.isConnected && r.width > 0 && r.height > 0 && full - view > 1 && !(page && root.classList.contains('launching'));
      rail.hidden = !show; if (!show) return;
      b.len = r.height; b.size = Math.max(28, Math.round(b.len * view / full));
      const max = full - view; const y = max > 0 ? (el.scrollTop / max) * (b.len - b.size) : 0;
      rail.style.top = `${r.top}px`; rail.style.left = `${r.right - 16}px`; rail.style.height = `${b.len}px`;
      // inner lists: cut off the part that is under the top bar or outside the window, as the list itself is
      const bar = !page && !el.closest('dialog') && $('.top'); const lim = bar ? Math.max(0, bar.getBoundingClientRect().bottom) : 0;
      rail.style.clipPath = page ? '' : `inset(${Math.max(0, lim - r.top)}px 0 ${Math.max(0, r.top + r.height - innerHeight)}px 0)`;
      thumb.style.height = `${b.size}px`; thumb.style.transform = `translateY(${y}px)`;
    };
    let queued = false;
    const update = () => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; bars.forEach(draw); }); };
    const scan = () => { make(root); document.querySelectorAll('.find-res, .search-list').forEach(make); update(); };
    scan();
    addEventListener('scroll', update, { passive: true, capture: true });
    addEventListener('resize', update);
    if ('ResizeObserver' in window) { const ro = new ResizeObserver(update); ro.observe(document.body); bars.forEach((b) => b.page || ro.observe(b.el)); }
    new MutationObserver((ms) => { if (ms.some((m) => !(m.target.closest && m.target.closest('.rk-bar')))) update(); }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'open', 'hidden', 'style'] });
    addEventListener('load', update);
  }
})();
