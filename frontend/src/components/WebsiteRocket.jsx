import React, { useEffect, useRef, useState } from 'react';
import { RocketIcon } from './Icons';
import { getMotion } from '../utils/motion';

// 1.5.125: rocket at the bottom left of the menu. A click starts it, then the UPC website opens in a new tab.
const WEBSITE_URL = 'https://upc.techbygiusi.com';
// Keep this below one second: browsers (Safari first) only allow a new tab shortly after the click.
const FLIGHT_MS = 900;
const SIZE = 84;

function openWebsite() {
  const link = document.createElement('a');
  link.href = WEBSITE_URL;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.click();
}

function spark(x, y, warn) {
  const dot = document.createElement('span');
  dot.className = `rocket-spark${warn ? ' is-warn' : ''}`;
  dot.style.left = `${x}px`;
  dot.style.top = `${y}px`;
  document.body.append(dot);
  window.setTimeout(() => dot.remove(), 600);
}

/** Flies a copy of the icon from its place in the menu across the page and out at the top right. */
function fly(icon, onDone) {
  const box = icon.getBoundingClientRect();
  const W = window.innerWidth;
  const H = window.innerHeight;
  const start = [box.left + box.width / 2, box.top + box.height / 2];
  const points = [start, [start[0] + W * 0.05, H * 0.45], [W * 0.45, H * 0.55], [W + SIZE, -SIZE]];
  const at = (t, i) => {
    const m = 1 - t;
    return m * m * m * points[0][i] + 3 * m * m * t * points[1][i] + 3 * m * t * t * points[2][i] + t * t * t * points[3][i];
  };
  const rocket = document.createElement('div');
  rocket.className = 'rocket-flight';
  rocket.setAttribute('aria-hidden', 'true');
  rocket.append(icon.cloneNode(true));
  document.body.append(rocket);

  const began = performance.now();
  let lastSpark = 0;
  const step = (now) => {
    const p = Math.min(1, Math.max(0, (now - began) / FLIGHT_MS));
    const t = p * p * (1.6 - 0.6 * p);
    const x = at(t, 0);
    const y = at(t, 1);
    const angle = Math.atan2(at(t + 0.01, 1) - y, at(t + 0.01, 0) - x);
    const scale = Math.min(1, box.width / SIZE + p * 2.5);
    // the icon itself points to the top right (-45 degrees)
    rocket.style.transform = `translate(${x - SIZE / 2}px, ${y - SIZE / 2}px) rotate(${angle * 180 / Math.PI + 45}deg) scale(${scale})`;
    if (now - lastSpark > 22) {
      lastSpark = now;
      const side = (Math.random() - 0.5) * 20 * scale;
      const back = SIZE * 0.5 * scale;
      spark(x - Math.cos(angle) * back - Math.sin(angle) * side, y - Math.sin(angle) * back + Math.cos(angle) * side, Math.random() > 0.7);
    }
    if (p < 1) window.requestAnimationFrame(step);
    else { rocket.remove(); onDone(); }
  };
  window.requestAnimationFrame(step);
}

export default function WebsiteRocket({ language }) {
  const linkRef = useRef(null);
  const mounted = useRef(true);
  const [flying, setFlying] = useState(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const launch = (event) => {
    // Without glitch effects or with reduced motion it is a normal link; so are Ctrl, Shift and middle click.
    const still = getMotion() === 'soft' || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (still || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const icon = linkRef.current?.querySelector('svg');
    if (flying || !icon) return;
    setFlying(true);
    fly(icon, () => { if (mounted.current) setFlying(false); });
    window.setTimeout(openWebsite, FLIGHT_MS);
  };

  const label = language === 'de' ? 'UPC Webseite öffnen' : 'Open the UPC website';
  return (
    <a ref={linkRef} className={`portal-rocket${flying ? ' is-flying' : ''}`} href={WEBSITE_URL} target="_blank" rel="noopener noreferrer" title={label} aria-label={label} onClick={launch}>
      <RocketIcon size={24} />
    </a>
  );
}
