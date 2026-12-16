import React, { useEffect, useMemo, useState } from 'react';
import { homePathFor } from '../components/AdminModeSwitch';
import { Link, useSearchParams } from 'react-router-dom';
import { authApi, getErrorMessage } from '../services/api';
import BrandLogo from '../components/BrandLogo';
import ThemeButton from '../components/ThemeButton';
import { InlineNotice } from '../components/UiBits';
import { readStoredLanguage } from '../components/LanguageSwitch';
import MfaSettingsPanel from '../components/MfaSettingsPanel';

/**
 * 1.4.161: invitation of a new user. Step 1 sets the own password (the user is signed in
 * afterwards), step 2 offers two-factor authentication (optional unless the policy requires it).
 */
export default function SetPassword() {
  const [params] = useSearchParams();
  const token = params.get('token') || '';
  const [invite, setInvite] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [signedIn, setSignedIn] = useState(null); // user after step 1
  const [mfaDone, setMfaDone] = useState(false);

  const lang = (invite?.language || readStoredLanguage()) === 'de' ? 'de' : 'en';
  const L = (en, de) => (lang === 'de' ? de : en);
  const tokenMissing = useMemo(() => !token, [token]);

  useEffect(() => {
    if (!token) return;
    authApi.getInvite(token)
      .then((response) => setInvite(response.data || {}))
      .catch((err) => setLoadError(getErrorMessage(err, L('This invitation link is invalid or has expired.', 'Dieser Einladungslink ist ungültig oder abgelaufen.'))));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const home = (user) => homePathFor(user);
  const submit = async (event) => {
    event.preventDefault();
    if (password !== repeat) { setError(L('The passwords do not match.', 'Die Passwörter stimmen nicht überein.')); return; }
    setBusy(true);
    setError('');
    try {
      const response = await authApi.acceptInvite(token, password);
      const user = response.data?.user || {};
      // required two-factor: the portal shows its setup screen right after the reload
      if (user.mfaSetupRequired) { window.location.assign('/'); return; }
      setSignedIn(user);
    } catch (err) {
      setError(getErrorMessage(err, L('The password could not be saved.', 'Das Passwort konnte nicht gespeichert werden.')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-layout reset-layout invite-layout">
      <section className="auth-panel auth-panel-brand">
        <div className="auth-panel-toolbar right-only"><ThemeButton /></div>
        <BrandLogo />
        <div className="auth-panel-copy">
          <p className="eyebrow-clean">{L('Welcome', 'Willkommen')}</p>
          <h1>{signedIn ? L('Protect your account.', 'Konto absichern.') : L('Set up your account.', 'Zugang einrichten.')}</h1>
          <p>{signedIn
            ? L('Two-factor authentication adds a code from an authenticator app to your sign-in. You can also set it up later in the Settings.', 'Die Zwei-Faktor-Anmeldung ergänzt deine Anmeldung um einen Code aus einer Authenticator-App. Du kannst sie auch später in den Settings einrichten.')
            : L('Choose your own password. After that you can set up two-factor authentication.', 'Lege dein eigenes Passwort fest. Danach kannst du die Zwei-Faktor-Anmeldung einrichten.')}</p>
          <ol className="invite-steps">
            <li className={signedIn ? 'done' : 'active'}><span>1</span>{L('Password', 'Passwort')}</li>
            <li className={signedIn ? (mfaDone ? 'done' : 'active') : ''}><span>2</span>{L('Two-factor (optional)', 'Zwei-Faktor (optional)')}</li>
          </ol>
        </div>
      </section>

      <section className="auth-panel auth-panel-form">
        <div className={`auth-card-clean ${signedIn ? 'invite-mfa-card' : ''}`}>
          {!signedIn ? (
            <>
              <div className="auth-card-head">
                <h2>{L('Set password', 'Passwort festlegen')}</h2>
                <p>{invite?.email ? <>{L('Account', 'Konto')}: <strong>{invite.email}</strong></> : L('The link from your invitation opens this page.', 'Der Link aus deiner Einladung öffnet diese Seite.')}</p>
              </div>
              {tokenMissing ? <InlineNotice tone="danger">{L('The invitation token is missing.', 'Der Einladungs-Token fehlt.')}</InlineNotice> : null}
              {loadError ? <InlineNotice tone="danger" persistent>{loadError}</InlineNotice> : null}
              {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
              <form className="clean-form-grid" onSubmit={submit}>
                <label>
                  <span>{L('New password', 'Neues Passwort')}</span>
                  <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required minLength={8} disabled={tokenMissing || !!loadError} autoComplete="new-password" autoFocus />
                </label>
                <label>
                  <span>{L('Repeat password', 'Passwort wiederholen')}</span>
                  <input type="password" value={repeat} onChange={(event) => setRepeat(event.target.value)} required minLength={8} disabled={tokenMissing || !!loadError} autoComplete="new-password" />
                </label>
                <small className="hint-text">{L('At least 8 characters.', 'Mindestens 8 Zeichen.')}</small>
                <button type="submit" className="btn-primary" disabled={busy || tokenMissing || !!loadError || password.length < 8 || !repeat}>{busy ? L('Saving…', 'Speichern…') : L('Save password', 'Passwort speichern')}</button>
              </form>
              <div className="auth-inline-links"><Link to="/login">{L('Back to login', 'Zur Anmeldung')}</Link></div>
            </>
          ) : (
            <>
              <InlineNotice tone="success">{L('Your password is set and you are signed in.', 'Dein Passwort ist gespeichert und du bist angemeldet.')}</InlineNotice>
              <MfaSettingsPanel language={lang} onEnabled={() => setMfaDone(true)} />
              <div className="invite-finish">
                <button type="button" className={mfaDone ? 'btn-primary' : 'btn-secondary'} onClick={() => window.location.assign(home(signedIn))}>
                  {mfaDone ? L('Go to the portal', 'Zum Portal') : L('Skip and go to the portal', 'Überspringen und zum Portal')}
                </button>
              </div>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
