import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { StartPageIcon } from '../Icons';

// 1.5.158: opens the start page (/board), next to the account menu. The start page leads back to the page it was opened from.
export default function HomeBoardButton({ user, language, newTab = false }) {
  const location = useLocation();
  if (user?.features?.homeBoard === false) return null;
  const label = language === 'de' ? 'Startseite' : 'Home';
  const target = newTab ? { target: '_blank', rel: 'noopener' } : {};
  return (
    <Link to="/board" state={{ from: `${location.pathname}${location.search}` }} className="upc-topbar-button" title={label} aria-label={label} data-no-i18n="true" {...target}>
      <StartPageIcon size={20} />
    </Link>
  );
}
