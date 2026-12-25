import React, { forwardRef, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { copyTextToClipboard } from '../utils/clipboard';

// 1.5.149: every log output in UPC has a copy button in its bottom right corner.
// <LogOutput className="bc-log" copyText={text}>{text}</LogOutput> renders the <pre> as before
// (same class, same styles) inside a wrapper that holds the button. The button only shows when
// there is real output (copyText), never for placeholders like "No output." or "Loading…".
const german = () => String(document.documentElement.lang || '').toLowerCase().startsWith('de');

const LogOutput = forwardRef(function LogOutput({ className = '', copyText = '', children, ...rest }, ref) {
  const [state, setState] = useState('idle');
  const timer = useRef(null);
  const box = useRef(null);
  const wrap = useRef(null);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const text = String(copyText || '').replace(/\n+$/, '');
  // the button takes the background of its log (every theme paints logs differently), so log text
  // that scrolls under the button never shows through it
  useLayoutEffect(() => {
    const pre = box.current; const holder = wrap.current;
    if (!pre || !holder) return;
    const colour = window.getComputedStyle(pre).backgroundColor;
    if (colour && colour !== 'transparent' && !/^rgba\(.*,\s*0\)$/.test(colour)) holder.style.setProperty('--upc-log-bg', colour);
    else holder.style.removeProperty('--upc-log-bg');
  });
  const setPre = (node) => {
    box.current = node;
    if (typeof ref === 'function') ref(node); else if (ref) ref.current = node;
  };
  const de = german();
  const copy = async () => {
    const ok = await copyTextToClipboard(text);
    setState(ok ? 'copied' : 'failed');
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState('idle'), 1600);
  };
  const label = state === 'copied' ? (de ? 'Kopiert' : 'Copied') : state === 'failed' ? (de ? 'Kopieren nicht möglich' : 'Copy failed') : (de ? 'Kopieren' : 'Copy');
  return (
    <div ref={wrap} className={`upc-log${text.trim() ? ' has-copy' : ''}`}>
      <pre ref={setPre} className={className} {...rest}>{children}</pre>
      {text.trim() ? (
        <button type="button" className={`btn-secondary btn-small upc-log-copy is-${state}`} onClick={copy} aria-live="polite">{label}</button>
      ) : null}
    </div>
  );
});

export default LogOutput;
