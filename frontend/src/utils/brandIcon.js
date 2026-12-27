/* 1.5.158: the browser tab icon follows the theme: the new logo (U punched out of a box) in the accent
   colour of the active theme, corners from the theme. Editions with an own favicon keep theirs. */
import { detectEdition, editionBrand, editionPending } from '../editions';

const U_PATH = 'M8 8H14V27A5 5 0 0 0 24 27V8H30V27A11 11 0 0 1 8 27Z';

function boxPath(r) {
  if (r <= 0) return 'M0 0H38V46H0Z';
  return `M${r} 0H${38 - r}A${r} ${r} 0 0 1 38 ${r}V${46 - r}A${r} ${r} 0 0 1 ${38 - r} 46H${r}A${r} ${r} 0 0 1 0 ${46 - r}V${r}A${r} ${r} 0 0 1 ${r} 0Z`;
}

export function brandIconSvg(color, radius = 0) {
  const r = Math.max(0, Math.min(8, Math.round(radius)));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 0 46 46"><path fill="${color}" fill-rule="evenodd" d="${boxPath(r)} ${U_PATH}"/></svg>`;
}

function updateFavicon() {
  try {
    // 1.5.159: no UPC icon while the edition is still unknown; an edition with an own favicon keeps it
    if (editionPending() || editionBrand()?.favicon) return;
    const styles = window.getComputedStyle(document.body);
    const color = styles.getPropertyValue('--neon').trim();
    if (!/^(#[0-9a-f]{3,8}|rgba?\([^)]*\))$/i.test(color)) return;
    const radius = (parseFloat(styles.getPropertyValue('--r-small')) || 0) * 0.6;
    const href = `data:image/svg+xml,${encodeURIComponent(brandIconSvg(color, radius))}`;
    document.querySelectorAll('link[rel="icon"]').forEach((link) => {
      if (link.getAttribute('href') === href) return;
      link.setAttribute('href', href);
      link.setAttribute('type', 'image/svg+xml');
      link.removeAttribute('sizes');
    });
  } catch (_) { /* no DOM or no styles yet */ }
}

export function installThemedFavicon() {
  if (typeof window === 'undefined') return;
  window.addEventListener('upc-theme-change', () => window.requestAnimationFrame(updateFavicon));
  window.requestAnimationFrame(updateFavicon);
  // 1.5.159: once the backend has named the edition (or none), set the icon again
  const detection = detectEdition();
  if (detection) detection.then(() => window.requestAnimationFrame(updateFavicon));
}
