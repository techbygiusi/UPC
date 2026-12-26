/* Applies the theme and the motion setting before the app renders (no flash).
   1.4.197: its own file instead of an inline script, so the Content-Security-Policy
   can forbid inline scripts altogether.
   1.5.49: data-motion="soft" turns the effects into soft fades (user setting).
   1.5.127: themes. The last applied theme (CSS built by the app, see utils/theme.js) comes
   from localStorage; the setup always shows Neon.
   1.5.130: also the style attributes (data-deco, data-shape, data-cards, data-bars, data-bg),
   so neither the Neon corners nor its grid flash up while the app loads.
   1.5.157: the admin mode tab reads its own cache (portal-theme-admin-v1). */
(function () {
  var root = document.documentElement;
  var neon = { deco: 'neon', shape: 'square', cards: 'box', bars: 'squares', bg: 'grid', labels: 'caps' };
  var names = ['deco', 'shape', 'cards', 'bars', 'bg', 'labels'];
  var setAttrs = function (attrs) {
    for (var i = 0; i < names.length; i += 1) root.setAttribute('data-' + names[i], String((attrs && attrs[names[i]]) || neon[names[i]]));
  };
  document.body.classList.add('theme-dark');
  var bg = '#070909';
  try {
    root.setAttribute('data-motion', localStorage.getItem('portal-motion') === 'soft' ? 'soft' : 'glitch');
  } catch (_) {
    root.setAttribute('data-motion', 'glitch');
  }
  try {
    // 1.5.157: the admin mode tab (sessionStorage portal-context=admin) has its own cache, see utils/theme.js
    var adminTab = false;
    try { adminTab = window.sessionStorage.getItem('portal-context') === 'admin' || /^\/admin-mode/.test(window.location.pathname); } catch (_) { adminTab = false; }
    var saved = JSON.parse(localStorage.getItem(adminTab ? 'portal-theme-admin-v1' : 'portal-theme-v1') || 'null');
    if (saved && saved.css && !/^\/setup/.test(window.location.pathname)) {
      var style = document.createElement('style');
      style.id = 'upc-theme-css';
      style.textContent = String(saved.css);
      document.head.appendChild(style);
      document.body.classList.add('upc-th');
      root.setAttribute('data-theme', String(saved.id || 'neon'));
      root.setAttribute('data-fx', String(saved.fx || 'glitch'));
      setAttrs(saved.attrs);
      if (/^#[0-9a-f]{6}$/i.test(saved.bg || '')) bg = saved.bg;
    } else {
      root.setAttribute('data-theme', 'neon');
      root.setAttribute('data-fx', 'glitch');
      setAttrs(neon);
    }
  } catch (_) { setAttrs(neon); /* storage unavailable: Neon */ }
  try {
    document.querySelector('meta[name="theme-color"]').setAttribute('content', bg);
  } catch (_) { /* no meta tag */ }
})();
