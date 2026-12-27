import React, { useEffect, useState } from 'react';
import { homePathFor } from '../components/AdminModeSwitch';
import SsoIcon from '../components/SsoIcon';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { authApi, getErrorMessage } from '../services/api';
import MaintenanceBanner from '../components/MaintenanceBanner';
import { InlineNotice } from '../components/UiBits';
import { readStoredLanguage } from '../components/LanguageSwitch';
import { editionBrand, editionPending, useEditionRefresh } from '../editions'; // 1.5.141: brand of an edition
import { UpcWord } from '../components/BrandLogo'; // 1.5.158: new logo in the word mark

export default function Login() {
  useEditionRefresh();
  const LoginBrand = editionBrand()?.Login || null;
  // 1.5.143: an edition may put its own brand panel beside the sign-in box, with its own line under "Sign in"
  const LoginHero = editionBrand()?.LoginHero || null;
  const loginSubtitle = editionBrand()?.loginSubtitle || null;
  const navigate = useNavigate();
  const { login, verifyMfaLogin, completeSsoLogin, error: authError } = useAuth();
  // 1.4.0: second step with an authenticator code or recovery code.
  const [mfaToken, setMfaToken] = useState('');
  const [mfaCode, setMfaCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotEmail, setForgotEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [forgotBusy, setForgotBusy] = useState(false);
  const [forgotSent, setForgotSent] = useState('');
  const [localError, setLocalError] = useState('');
  const language = readStoredLanguage();
  const error = localError || authError || '';
  // 1.4.36: the whole login page follows the selected language.
  const L = (en, de) => (language === 'de' ? de : en);

  // 1.4.186: sign in with Pocket ID (OpenID Connect)
  const [sso, setSso] = useState(null);
  const [ssoBusy, setSsoBusy] = useState(false);
  useEffect(() => {
    let active = true;
    authApi.oidcInfo().then((response) => { if (active) setSso(response.data?.enabled ? response.data : null); }).catch(() => {});
    const params = new URLSearchParams(window.location.search);
    const ssoError = params.get('sso_error');
    if (params.get('sso') === '1') {
      setSsoBusy(true);
      completeSsoLogin()
        .then((user) => navigate(homePathFor(user), { replace: true }))
        .catch(() => { if (active) { setSsoBusy(false); setLocalError(L('The sign-in could not be completed.', 'Die Anmeldung konnte nicht abgeschlossen werden.')); } });
    } else if (ssoError) {
      const messages = {
        no_account: L('No portal account is linked to this login. Sign in with your password once and link it in the settings, or ask the administrator.', 'Mit dieser Anmeldung ist kein Portal-Konto verknüpft. Melde dich einmal mit Passwort an und verknüpfe sie in den Settings, oder frag den Administrator.'),
        expired: L('The sign-in took too long. Please try again.', 'Die Anmeldung hat zu lange gedauert. Bitte erneut versuchen.'),
        access_denied: L('The sign-in was cancelled.', 'Die Anmeldung wurde abgebrochen.'),
        setup: L('The portal is not set up yet.', 'Das Portal ist noch nicht eingerichtet.'),
        unverified_email: L('Your e-mail address is not marked as verified at the identity provider, so it is not linked automatically. Sign in with your password once and link the account in the settings, or ask the administrator.', 'Deine E-Mail-Adresse ist beim Identitätsanbieter nicht als bestätigt markiert und wird deshalb nicht automatisch verknüpft. Melde dich einmal mit Passwort an und verknüpfe das Konto in den Settings, oder frag den Administrator.'),
        no_email: L('The identity provider did not send an e-mail address. Link the account in the settings after signing in with your password.', 'Der Identitätsanbieter hat keine E-Mail-Adresse gesendet. Verknüpfe das Konto nach der Anmeldung mit Passwort in den Settings.'),
        not_linked: L('This login is not linked to a portal account yet. Sign in with your password once and link it in the settings.', 'Diese Anmeldung ist noch mit keinem Portal-Konto verknüpft. Melde dich einmal mit Passwort an und verknüpfe sie in den Settings.'),
        linked_other: L('The portal account with this e-mail address is already linked to another login.', 'Das Portal-Konto mit dieser E-Mail-Adresse ist schon mit einer anderen Anmeldung verknüpft.')
      };
      setLocalError(messages[ssoError] || L('The sign-in with the identity provider failed.', 'Die Anmeldung über den Identitätsanbieter ist fehlgeschlagen.'));
      window.history.replaceState(null, '', window.location.pathname);
    }
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setLocalError('');
    try {
      const result = await login(email, password);
      if (result?.mfaRequired) {
        setMfaToken(result.mfaToken);
        setMfaCode('');
        setPassword('');
        return;
      }
      navigate(homePathFor(result));
    } catch (err) {
      setLocalError(err.message || L('Login failed.', 'Anmeldung fehlgeschlagen.'));
    } finally {
      setBusy(false);
    }
  };

  const submitMfa = async (event) => {
    event.preventDefault();
    setBusy(true);
    setLocalError('');
    try {
      const user = await verifyMfaLogin(mfaToken, mfaCode.trim());
      navigate(homePathFor(user));
    } catch (err) {
      const message = err.message || L('Sign-in failed.', 'Anmeldung fehlgeschlagen.');
      setLocalError(message);
      if (/expired|abgelaufen/i.test(message)) { setMfaToken(''); setMfaCode(''); }
    } finally {
      setBusy(false);
    }
  };

  const sendReset = async (event) => {
    event.preventDefault();
    setForgotBusy(true);
    setForgotSent('');
    setLocalError('');
    try {
      const target = forgotEmail || email;
      const response = await authApi.forgotPassword(target, language);
      setForgotSent(response.data?.message || L('If the account exists, a reset link was sent.', 'Falls das Konto existiert, wurde ein Link zum Zurücksetzen gesendet.'));
    } catch (err) {
      setLocalError(getErrorMessage(err, L('The reset email could not be sent.', 'Die E-Mail zum Zurücksetzen konnte nicht gesendet werden.')));
    } finally {
      setForgotBusy(false);
    }
  };

  return (
    <div className={`login-page-v4 nx-login${LoginHero ? ' has-hero' : ''}`}>
      {LoginHero ? <LoginHero language={language} /> : null}
      {/* 1.5.49: one sign-in box in the middle of the page (phone and desktop), no second brand panel. */}
      <main className="nx-login-shell">
        <MaintenanceBanner language={language} />
        <section className="nx-login-card">
          <div className="login-form-card-v4">
            {LoginHero ? null : LoginBrand ? <LoginBrand /> : editionPending() ? <div className="nx-login-brand" aria-hidden="true" /> : <div className="nx-login-brand"><strong aria-label="UPC"><UpcWord /></strong><span>Ultimate Private Cloud</span><small>for Proxmox VE</small></div>}
            {/* 1.5.62: the reset view has its own heading instead of "Sign in" */}
            {forgotOpen
              ? <div className="auth-card-head"><h2>{L('Reset password', 'Passwort zurücksetzen')}</h2><p>{L('We will send a reset link to your email address.', 'Wir senden dir einen Link zum Zurücksetzen an deine E-Mail-Adresse.')}</p></div>
              : <div className="auth-card-head"><h2>{L('Sign in', 'Anmelden')}</h2><p>{loginSubtitle ? (language === 'de' ? loginSubtitle.de : loginSubtitle.en) : L('Sign in to manage your servers.', 'Melde dich an, um deine Server zu verwalten.')}</p></div>}
            {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
            {forgotSent ? <InlineNotice tone="success">{forgotSent}</InlineNotice> : null}

            {mfaToken ? (
              <form className="clean-form-grid" onSubmit={submitMfa}>
                <div className="login-reset-head-v4"><strong>{language === 'de' ? 'Zwei-Faktor-Anmeldung' : 'Two-factor authentication'}</strong><span>{useRecovery
                  ? (language === 'de' ? 'Gib einen deiner Wiederherstellungscodes ein.' : 'Enter one of your recovery codes.')
                  : (language === 'de' ? 'Gib den 6-stelligen Code aus deiner Authenticator-App ein.' : 'Enter the 6-digit code from your authenticator app.')}</span></div>
                <label><span>{useRecovery ? (language === 'de' ? 'Wiederherstellungscode' : 'Recovery code') : 'Code'}</span>
                  <input value={mfaCode} onChange={(event) => setMfaCode(event.target.value)} inputMode={useRecovery ? 'text' : 'numeric'} autoComplete="one-time-code" maxLength={useRecovery ? 11 : 7} placeholder={useRecovery ? 'XXXXX-XXXXX' : '123456'} required autoFocus />
                </label>
                <button type="submit" className="btn-primary login-submit-v4" disabled={busy}>{busy ? (language === 'de' ? 'Prüfe…' : 'Checking…') : (language === 'de' ? 'Bestätigen' : 'Verify')}</button>
                <button type="button" className="login-text-button-v4" onClick={() => { setUseRecovery((value) => !value); setMfaCode(''); }}>{useRecovery ? (language === 'de' ? 'Code aus der App verwenden' : 'Use the code from the app') : (language === 'de' ? 'Wiederherstellungscode verwenden' : 'Use a recovery code')}</button>
                <button type="button" className="btn-secondary" onClick={() => { setMfaToken(''); setMfaCode(''); setUseRecovery(false); }}>{language === 'de' ? 'Zurück' : 'Back'}</button>
              </form>
            ) : !forgotOpen ? (
              <form className="clean-form-grid" onSubmit={submit}>
                <label><span>{L('Email', 'E-Mail')}</span><input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required autoFocus /></label>
                <label><span>{L('Password', 'Passwort')}</span><input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required /></label>
                <button type="submit" className="btn-primary login-submit-v4" disabled={busy}>{busy ? L('Signing in…', 'Anmeldung läuft…') : L('Sign in', 'Anmelden')}</button>
                <button type="button" className="login-text-button-v4" onClick={() => { setForgotEmail(email); setForgotOpen(true); }}>{L('Forgot your password?', 'Passwort vergessen?')}</button>
                {sso ? (
                  <>
                    <div className="login-sso-divider"><span>{L('or', 'oder')}</span></div>
                    <button type="button" className="btn-secondary login-sso-button" disabled={ssoBusy} onClick={() => { setSsoBusy(true); window.location.href = '/api/auth/oidc/start'; }}>
                      <span className="login-sso-icon" aria-hidden="true"><SsoIcon size={20} /></span>
                      {ssoBusy ? L('Redirecting…', 'Weiterleitung…') : L(`Sign in with ${sso.label || 'Pocket ID'}`, `Mit ${sso.label || 'Pocket ID'} anmelden`)}
                    </button>
                  </>
                ) : null}
              </form>
            ) : (
              <form className="clean-form-grid" onSubmit={sendReset}>
                
                <label><span>{L('Email', 'E-Mail')}</span><input type="email" value={forgotEmail} onChange={(event) => setForgotEmail(event.target.value)} autoComplete="email" required autoFocus /></label>
                <button type="submit" className="btn-primary" disabled={forgotBusy}>{forgotBusy ? L('Sending…', 'Wird gesendet…') : L('Send reset link', 'Link senden')}</button>
                <button type="button" className="btn-secondary" onClick={() => setForgotOpen(false)}>{L('Back to sign in', 'Zurück zur Anmeldung')}</button>
              </form>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
