import React, { forwardRef, useLayoutEffect, useRef } from 'react';
import { stripAnsi } from '../utils/ansi';

// 1.5.149: one wrapper for every log output in UPC.
// 1.5.153: logs cannot be edited, so they have no copy button any more: a click into the log
// copies its whole text (services/copyCommands.js, class upc-copy). Hovering shows "Click to copy"
// top right, a click turns it into "Copied". Selecting a part by dragging still works and copies nothing.
// Terminal control sequences (ESC[2K, colours) are removed from shown and copied text.
// <LogOutput className="bc-log" copyText={text}>{text}</LogOutput> renders the <pre> as before
// (same class, same styles). Placeholders like "No output." or "Loading…" (no copyText) are not copyable.
const LogOutput = forwardRef(function LogOutput({ className = '', copyText = '', children, ...rest }, ref) {
  const box = useRef(null);
  const wrap = useRef(null);
  const text = stripAnsi(String(copyText || '')).replace(/\n+$/, '');
  const copyable = !!text.trim();
  // the hint takes the background of its log (every theme paints logs differently), so log text
  // under the hint never shows through it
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
  return (
    <div ref={wrap} className={`upc-log${copyable ? ' upc-copy upc-copyable' : ''}`} data-copy-text={copyable ? text : undefined}>
      <pre ref={setPre} className={className} {...rest}>{typeof children === 'string' ? stripAnsi(children) : children}</pre>
    </div>
  );
});

export default LogOutput;
