import React, { useState } from 'react';
import { LinkIcon } from './Icons';

/**
 * 1.5.40: Pangolin logo (unchanged official file, public/brand/pangolin.svg, see the README
 * there). Shown on a dark tile like the other desktop apps. If the file cannot be loaded the
 * link symbol is shown as before.
 */
export default function PangolinIcon({ size = 18, className = '' }) {
  const [failed, setFailed] = useState(false);
  if (failed) return <LinkIcon size={size} />;
  return (
    <img
      src="/brand/pangolin.svg"
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      className={`brand-app-icon ${className}`.trim()}
      style={{ objectFit: 'contain' }}
      onError={() => setFailed(true)}
      draggable={false}
    />
  );
}
