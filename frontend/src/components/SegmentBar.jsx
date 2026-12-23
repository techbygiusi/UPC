import React from 'react';

// 1.5.130: the one segment bar of the portal. Usage, progress and upload bars all use it, so every bar
// follows the theme the same way: segment style (data-bars), rounding (--r-seg) and colours (--seg-*).
// The look lives in one rule in selfhosted.css (".upc-seg").

/** How many of `count` segments are lit for a value from 0 to 100 (at least one above 0 %). */
export function litSegments(value, count = 20) {
  const safe = Math.min(Math.max(Number(value) || 0, 0), 100);
  return safe > 0 ? Math.max(1, Math.round((safe / 100) * count)) : 0;
}

/**
 * value: 0 to 100. size: 'normal' (10 px), 'small' (7 px) or 'thin' (4 px).
 * tone: '' | 'mid' | 'high' (warning or danger colour for the lit segments).
 * busy: no known value, the segments run as a wave (indeterminate progress).
 * label: set for a real progress bar (role progressbar), leave out for a decorative one.
 */
export default function SegmentBar({ value = 0, count = 20, size = 'normal', tone = '', busy = false, label, className = '' }) {
  const lit = busy ? 0 : litSegments(value, count);
  const classes = ['upc-seg', `is-${size}`, tone ? `is-${tone}` : '', busy ? 'is-busy' : '', className].filter(Boolean).join(' ');
  const a11y = label
    ? { role: 'progressbar', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100, ...(busy ? {} : { 'aria-valuenow': Math.round(Math.min(Math.max(Number(value) || 0, 0), 100)) }) }
    : { 'aria-hidden': true };
  return (
    <span className={classes} style={{ '--seg-count': count }} {...a11y}>
      {Array.from({ length: count }, (_, index) => <i key={index} className={index < lit ? 'on' : ''} style={busy ? { '--seg-i': index } : undefined} />)}
    </span>
  );
}
