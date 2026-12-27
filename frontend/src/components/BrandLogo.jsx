import React from "react";
import { editionBrand, editionPending, useEditionRefresh } from "../editions"; // 1.5.141: brand of an edition

// Bump when logo files change so browsers never show a cached old logo.
export const BRAND_ASSET_VERSION = "1.5.158";

// 1.5.158: new logo, not bound to a theme: an U punched out of a box as wide as a letter ("K2").
// Drawn by CSS (.upc-mark: accent colour, corners from the theme, mask with the U), so every theme
// and every own theme gets it in its own colours.
export function BrandMark({ className = '', size = 40 }) {
  useEditionRefresh();
  const brand = editionBrand();
  if (brand?.Mark) return <brand.Mark className={className} size={size} />;
  // 1.5.159: edition still unknown: keep the place free instead of showing the UPC logo
  if (editionPending()) return <span aria-hidden="true" className={`brand-mark ${className}`.trim()} style={{ width: size, height: size }} />;
  return (
    <span
      role="img"
      aria-label="UPC"
      className={`brand-mark upc-mark ${className}`.trim()}
      style={{ width: Math.round(size * 38 / 46), height: size }}
    />
  );
}

// 1.5.158: the word mark UPC with the logo as its first letter (box in cap height, see .upc-u in selfhosted.css).
// Put it into an element that carries aria-label="UPC".
export function UpcWord() {
  return <><i className="upc-u" aria-hidden="true" />PC</>;
}

// 1.5.49: the self-hosting edition has no picture logo: the brand is type.
// 1.5.158: the box with the U is the first letter of the word mark, as high as P and C (cap height).
export default function BrandLogo({ compact = false, className = '' }) {
  useEditionRefresh();
  const brand = editionBrand();
  if (brand?.Logo) return <brand.Logo compact={compact} className={className} />;
  if (editionPending()) return <div className={`brand-logo nx-brand${compact ? ' compact' : ''} no-mark ${className}`.trim()} aria-hidden="true" />;
  return (
    <div className={`brand-logo nx-brand${compact ? ' compact' : ''} no-mark ${className}`.trim()}>
      <div className="brand-copy">
        <strong aria-label="UPC"><UpcWord /></strong>
        <span>Ultimate Private Cloud</span>
      </div>
    </div>
  );
}
