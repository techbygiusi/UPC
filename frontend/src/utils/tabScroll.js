// 1.5.153: on phones the tab bars (svc-tabs, server details, nav-like pills) scroll sideways.
// A tapped tab moves fully into view, and the selected tab of a bar is shown when the bar appears,
// so a tab at the end of the bar is never cut off. Only runs where the bar actually scrolls.
const BAR = '.svc-tabs, .svd-nav';
const ACTIVE = '[aria-selected="true"], .active, .is-active';

function reveal(tab) {
  const bar = tab?.closest(BAR);
  if (!bar || bar.scrollWidth <= bar.clientWidth + 1) return;
  const b = bar.getBoundingClientRect();
  const t = tab.getBoundingClientRect();
  const pad = 24;
  if (t.left < b.left + pad) bar.scrollBy({ left: t.left - b.left - pad, behavior: 'smooth' });
  else if (t.right > b.right - pad) bar.scrollBy({ left: t.right - b.right + pad, behavior: 'smooth' });
}

export function installTabScroll() {
  if (typeof document === 'undefined' || document.documentElement.dataset.upcTabScroll) return;
  document.documentElement.dataset.upcTabScroll = '1';
  document.addEventListener('click', (event) => {
    const tab = event.target?.closest?.(`${BAR.split(', ').map((bar) => `${bar} > *`).join(', ')}`);
    if (tab) window.setTimeout(() => reveal(tab), 30);
  }, true);
  // a bar that appears (page change) shows its selected tab
  let timer = 0;
  const scan = () => {
    timer = 0;
    document.querySelectorAll(BAR).forEach((bar) => {
      if (bar.dataset.upcRevealed) return;
      bar.dataset.upcRevealed = '1';
      const tab = bar.querySelector(`:scope > :is(${ACTIVE})`);
      if (tab) reveal(tab);
    });
  };
  new MutationObserver(() => { if (!timer) timer = window.setTimeout(scan, 120); }).observe(document.body, { childList: true, subtree: true });
}
