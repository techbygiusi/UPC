import React, { useEffect, useState } from 'react';

const STORAGE_KEY = 'site_theme';
const EVENT_NAME = 'portal-theme-change';

/** 1.4.173: `persist: false` = only apply (value came from the account or the local cache);
 *  only a real change by the user is saved to the account. */
// 1.5.49: the self-hosting edition has only one, dark theme (design kit UPC).
export function setDocumentTheme(theme, { persist = true } = {}) {
  if (typeof document === 'undefined') return;
  const nextTheme = 'dark';
  document.body.classList.remove('theme-light', 'theme-dark');
  document.body.classList.add(`theme-${nextTheme}`);
  localStorage.setItem(STORAGE_KEY, nextTheme);
  document.cookie = `site_theme=${nextTheme}; max-age=31536000; path=/`;
  window.dispatchEvent(new CustomEvent(EVENT_NAME, { detail: { theme: nextTheme, persist } }));
}

export function getSavedTheme() {
  return 'dark';
}

export function useDocumentTheme() {
  useEffect(() => {
    setDocumentTheme(getSavedTheme(), { persist: false });
  }, []);
}

export function useTheme() {
  const [theme, setThemeState] = useState(getSavedTheme);

  useEffect(() => {
    const handleChange = (event) => {
      const nextTheme = event?.detail?.theme || getSavedTheme();
      setThemeState(nextTheme);
    };
    window.addEventListener(EVENT_NAME, handleChange);
    return () => window.removeEventListener(EVENT_NAME, handleChange);
  }, []);

  const setTheme = (nextTheme) => setDocumentTheme(nextTheme);

  return { theme, setTheme };
}

// 1.5.49: no light theme any more, so there is nothing to switch.
export default function ThemeButton() {
  return null;
}
