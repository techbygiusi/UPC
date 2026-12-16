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

  // copy buttons
  const copy = async (btn, text) => {
    try { await navigator.clipboard.writeText(text); btn.textContent = 'Copied'; btn.classList.add('done'); setTimeout(() => { btn.textContent = 'Copy'; btn.classList.remove('done'); }, 1600); } catch (_) { /* clipboard blocked */ }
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
    if (target) $$('a[data-mode]').forEach((a) => { a.href = `${a.dataset.mode}/${target}.html`; });
    let last = null; try { last = localStorage.getItem(MODE_KEY); } catch (_) { /* private mode */ }
    const card = last && $(`.choice[data-mode="${last}"]`); if (card) card.classList.add('last');
  }
})();
