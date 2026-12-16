/* Applies the theme and the motion setting before the app renders (no flash).
   1.4.197: its own file instead of an inline script, so the Content-Security-Policy
   can forbid inline scripts altogether.
   1.5.49: the self-hosting edition has only the dark theme; data-motion="soft" turns the
   glitch effects into soft fades (user setting "Glitch effects"). */
(function () {
  document.body.classList.add('theme-dark');
  try {
    document.querySelector('meta[name="theme-color"]').setAttribute('content', '#070909');
  } catch (_) { /* no meta tag */ }
  try {
    document.documentElement.setAttribute('data-motion', localStorage.getItem('portal-motion') === 'soft' ? 'soft' : 'glitch');
  } catch (_) {
    document.documentElement.setAttribute('data-motion', 'glitch');
  }
})();
