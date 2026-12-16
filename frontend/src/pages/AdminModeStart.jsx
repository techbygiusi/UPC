import React, { useEffect, useRef, useState } from 'react';
import { authApi, getErrorMessage } from '../services/api';
import { setAdminContext, clearAdminContext, userStorageKey } from '../services/portalContext';
import { BrandMark } from '../components/BrandLogo';
import { readStoredLanguage } from '../components/LanguageSwitch';

/**
 * 1.5.17: first page of the admin mode tab. It is opened by the account menu
 * with a one-time ticket (#t=…), exchanges it for the admin mode session of
 * this browser, marks this tab as admin tab and opens the administration.
 */
export default function AdminModeStart() {
  const [error, setError] = useState('');
  const started = useRef(false);
  const de = readStoredLanguage() === 'de';

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const ticket = new URLSearchParams(String(window.location.hash || '').replace(/^#/, '')).get('t') || '';
    window.history.replaceState({}, document.title, '/admin-mode');
    (async () => {
      try {
        if (!ticket) throw new Error(de ? 'Der Adminbereich lässt sich nur über das Kontomenü öffnen.' : 'The administration can only be opened from the account menu.');
        clearAdminContext();
        await authApi.adminModeStart(ticket);
        setAdminContext();
        const response = await authApi.verify();
        if (response.data?.user?.role !== 'admin') throw new Error(de ? 'Der Adminbereich konnte nicht geöffnet werden.' : 'The administration could not be opened.');
        try { localStorage.setItem(userStorageKey(), JSON.stringify(response.data.user)); } catch (_) { /* storage unavailable */ }
        window.location.replace('/admin');
      } catch (err) {
        clearAdminContext();
        setError(getErrorMessage(err, de ? 'Der Adminbereich konnte nicht geöffnet werden.' : 'The administration could not be opened.'));
      }
    })();
  }, [de]);

  return (
    <div className="app-loader app-boot-loader admin-mode-start" role="status" aria-live="polite">
      <div className="app-boot-mark" aria-hidden="true"><BrandMark size={54} /></div>
      {error ? (
        <div className="admin-mode-start-error">
          <p className="form-error">{error}</p>
          <div className="form-actions">
            <button type="button" className="btn-primary" onClick={() => { try { window.close(); } catch (_) { /* not closable */ } window.setTimeout(() => window.location.replace('/'), 150); }}>
              {de ? 'Schließen' : 'Close'}
            </button>
          </div>
        </div>
      ) : (
        <div className="app-boot-dots" aria-hidden="true"><span /><span /><span /></div>
      )}
    </div>
  );
}
