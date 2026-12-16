import React, { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { authApi, getErrorMessage } from '../services/api';
import BrandLogo from '../components/BrandLogo';
import ThemeButton from '../components/ThemeButton';
import { InlineNotice } from '../components/UiBits';
import { readStoredLanguage } from '../components/LanguageSwitch';

export default function ResetPassword() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get('token') || '';
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // 1.4.36: follows the selected language.
  const L = (en, de) => (readStoredLanguage() === 'de' ? de : en);
  const tokenMissing = useMemo(() => !token, [token]);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      const response = await authApi.resetPassword(token, password);
      setSuccess(response.data?.message || L('Password reset successfully.', 'Passwort wurde zurückgesetzt.'));
      setTimeout(() => navigate('/login'), 1200);
    } catch (err) {
      setError(getErrorMessage(err, L('The password could not be reset.', 'Das Passwort konnte nicht zurückgesetzt werden.')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-layout reset-layout">
      <section className="auth-panel auth-panel-brand">
        <div className="auth-panel-toolbar right-only">
          <ThemeButton />
        </div>
        <BrandLogo />
        <div className="auth-panel-copy">
          <p className="eyebrow-clean">{L('Account recovery', 'Kontowiederherstellung')}</p>
          <h1>{L('Set a new password.', 'Neues Passwort festlegen.')}</h1>
          <p>{L('Choose a strong password and return to the portal.', 'Wähle ein sicheres Passwort und kehre zum Portal zurück.')}</p>
        </div>
      </section>

      <section className="auth-panel auth-panel-form">
        <div className="auth-card-clean">
          <div className="auth-card-head">
            <h2>{L('Reset password', 'Passwort zurücksetzen')}</h2>
            <p>{L('The link from your email opens this page with a secure token.', 'Der Link aus deiner E-Mail öffnet diese Seite mit einem sicheren Token.')}</p>
          </div>
          {tokenMissing ? <InlineNotice tone="danger">{L('The reset token is missing.', 'Der Token zum Zurücksetzen fehlt.')}</InlineNotice> : null}
          {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
          {success ? <InlineNotice tone="success">{success}</InlineNotice> : null}
          <form className="clean-form-grid" onSubmit={submit}>
            <label>
              <span>{L('New password', 'Neues Passwort')}</span>
              <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} required disabled={tokenMissing} autoComplete="new-password" />
            </label>
            <button type="submit" className="btn-primary" disabled={busy || tokenMissing}>{busy ? L('Saving…', 'Speichern…') : L('Save password', 'Passwort speichern')}</button>
          </form>
          <div className="auth-inline-links">
            <Link to="/login">{L('Back to login', 'Zurück zur Anmeldung')}</Link>
          </div>
        </div>
      </section>
    </div>
  );
}
