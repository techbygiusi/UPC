import React from "react";
import { editionBrand, useEditionRefresh } from "../editions"; // 1.5.141: brand of an edition

// Bump when logo files change so browsers never show a cached old logo.
export const BRAND_ASSET_VERSION = "1.5.51";

export function BrandMark({ className = '', size = 40 }) {
  useEditionRefresh();
  const brand = editionBrand();
  if (brand?.Mark) return <brand.Mark className={className} size={size} />;
  return (
    <img
      src={`/favicon.png?v=${BRAND_ASSET_VERSION}`}
      alt="UPC"
      className={`brand-mark ${className}`.trim()}
      style={{ width: size, height: size }}
      draggable="false"
    />
  );
}

// 1.5.49: the self-hosting edition has no picture logo: the brand is type (design kit
// "UPC"): UPC with a neon dot, below the mono line Ultimate Private Cloud.
export default function BrandLogo({ compact = false, className = '' }) {
  useEditionRefresh();
  const brand = editionBrand();
  if (brand?.Logo) return <brand.Logo compact={compact} className={className} />;
  return (
    <div className={`brand-logo nx-brand${compact ? ' compact' : ''} no-mark ${className}`.trim()}>
      <div className="brand-copy">
        <strong>UPC<em>.</em></strong>
        <span>Ultimate Private Cloud</span>
      </div>
    </div>
  );
}
