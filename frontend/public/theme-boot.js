/* Applies the theme and the motion setting before the app renders (no flash).
   1.4.197: its own file instead of an inline script, so the Content-Security-Policy
   can forbid inline scripts altogether.
   1.5.49: data-motion="soft" turns the effects into soft fades (user setting).
   1.5.127: themes. The last applied theme (CSS built by the app, see utils/theme.js) comes
   from localStorage; the setup always shows Neon. */
(function () {
  document.body.classList.add('theme-dark');
  var bg = '#070909';
  try {
    document.documentElement.setAttribute('data-motion', localStorage.getItem('portal-motion') === 'soft' ? 'soft' : 'glitch');
  } catch (_) {
    document.documentElement.setAttribute('data-motion', 'glitch');
  }
  try {
    var saved = JSON.parse(localStorage.getItem('portal-theme-v1') || 'null');
    if (saved && saved.css && !/^\/setup/.test(window.location.pathname)) {
      var style = document.createElement('style');
      style.id = 'upc-theme-css';
      style.textContent = String(saved.css);
      document.head.appendChild(style);
      document.body.classList.add('upc-th');
      document.documentElement.setAttribute('data-theme', String(saved.id || 'neon'));
      document.documentElement.setAttribute('data-fx', String(saved.fx || 'glitch'));
      if (/^#[0-9a-f]{6}$/i.test(saved.bg || '')) bg = saved.bg;
    } else {
      document.documentElement.setAttribute('data-theme', 'neon');
      document.documentElement.setAttribute('data-fx', 'glitch');
    }
  } catch (_) { /* storage unavailable: Neon */ }
  try {
    document.querySelector('meta[name="theme-color"]').setAttribute('content', bg);
  } catch (_) { /* no meta tag */ }
})();
