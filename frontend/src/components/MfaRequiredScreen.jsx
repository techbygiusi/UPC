import React from 'react';
import { useAuth } from '../context/AuthContext';
import MfaSettingsPanel from './MfaSettingsPanel';
import { readStoredLanguage } from './LanguageSwitch';
import { editionBrand } from '../editions'; // 1.5.159: name of an edition

// 1.4.0: shown when the security policy requires 2FA and it is not set up yet.
export default function MfaRequiredScreen() {
  const { refreshUser, logout } = useAuth();
  const language = readStoredLanguage();
  const de = language === 'de';
  return (
    <div className="mfa-required-page">
      <div className="mfa-required-card">
        <p className="eyebrow">{editionBrand()?.title || 'UPC · Ultimate Private Cloud'}</p>
        <h1>{de ? 'Zwei-Faktor-Anmeldung einrichten' : 'Set up two-factor authentication'}</h1>
        <p>{de ? 'Für dein Konto ist eine Zwei-Faktor-Anmeldung vorgeschrieben. Richte sie jetzt ein, danach geht es direkt weiter.' : 'Two-factor authentication is required for your account. Set it up now and you can continue right away.'}</p>
        <MfaSettingsPanel language={language} forced onEnabled={() => refreshUser().then(() => window.location.reload())} />
        <div className="form-actions">
          <button type="button" className="btn-secondary" onClick={() => logout().then(() => { window.location.href = '/login'; })}>{de ? 'Abmelden' : 'Sign out'}</button>
        </div>
      </div>
    </div>
  );
}
