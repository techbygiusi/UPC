import React, { useState } from 'react';
import { KeyIcon } from './Icons';

// 1.5.92: official Pocket ID logo (unchanged file, public/brand/pocket-id.svg, see the README there)
const FALLBACK_LOGO = '/brand/pocket-id.svg';

/**
 * 1.5.7: icon of the sign-in provider (e.g. the Pocket ID logo of the configured instance).
 * The portal does not draw the logo; the backend loads the icon the provider serves itself
 * (/api/auth/oidc/icon). 1.5.92: without it (no instance configured, provider not reachable,
 * OIDC_PROVIDER_ICON=0) the official Pocket ID logo is shown like the Pangolin logo, and only if
 * that file is missing too the key symbol as before.
 */
export default function SsoIcon({ size = 18, className = '' }) {
  const [stage, setStage] = useState(0);
  if (stage >= 2) return <KeyIcon size={size} />;
  const fallback = stage === 1;
  return (
    <img
      key={stage}
      src={fallback ? FALLBACK_LOGO : '/api/auth/oidc/icon'}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      className={`${fallback ? 'brand-app-icon' : 'sso-provider-icon'} ${className}`.trim()}
      style={fallback ? { objectFit: 'contain' } : undefined}
      onError={() => setStage((value) => value + 1)}
      draggable={false}
    />
  );
}

/**
 * 1.5.42: header tile of the Pocket ID window: the provider logo fills the rounded tile like
 * on the desktop. 1.5.92: without the provider logo the official Pocket ID logo on a dark tile,
 * without that the purple tile with the key symbol as before.
 */
export function SsoLogoTile({ className = 'mac-form-icon' }) {
  const [stage, setStage] = useState(0);
  if (stage >= 2) {
    return <span className={className} style={{ background: 'linear-gradient(160deg, var(--app-a, #7c3aed), var(--app-b, #5b21b6))' }}><KeyIcon size={22} /></span>;
  }
  if (stage === 1) {
    return (
      <span className={className} style={{ background: 'linear-gradient(160deg, #2a2b2f, #141518)' }}>
        <img src={FALLBACK_LOGO} alt="" aria-hidden="true" width={22} height={22} className="brand-app-icon" style={{ objectFit: 'contain' }} draggable={false} onError={() => setStage(2)} />
      </span>
    );
  }
  return (
    <span className={`${className} is-logo`}>
      <img src="/api/auth/oidc/icon" alt="" aria-hidden="true" draggable={false} onError={() => setStage(1)} />
    </span>
  );
}
