import React, { useEffect, useState } from 'react';
import { adminApi, authApi, getErrorMessage } from '../services/api';
import { CopyIcon } from './Icons';
import SsoIcon from './SsoIcon';
import { SettingsSection, SettingsField, SettingsMessage } from './SettingsLayout';
import { SettingsToggleRow } from './NotificationSettingsPanel';
import { copyTextToClipboard } from '../utils/clipboard';

/**
 * 1.4.186: single sign-on with Pocket ID (OpenID Connect).
 * OidcLinkPanel: every account links or unlinks its Pocket ID login.
 * OidcAdminPanel: the administrator connects the portal to Pocket ID.
 */

export function OidcLinkPanel({ language = 'en', hideWhenOff = true }) {
  const de = language === 'de';
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    authApi.oidcLinkState().then((response) => { if (active) setState(response.data || null); }).catch(() => { if (active) setState(null); });
    const params = new URLSearchParams(window.location.search);
    // the dashboards move the result from the address into the session (their tabs rewrite the query)
    let stored = '';
    try { stored = window.sessionStorage.getItem('hp-sso-result') || ''; window.sessionStorage.removeItem('hp-sso-result'); } catch (_) { stored = ''; }
    if (stored === 'linked') params.set('sso_linked', '1');
    else if (stored.startsWith('error:')) params.set('sso_error', stored.slice(6));
    if (params.get('sso_linked') === '1') setNotice(de ? 'Die Anmeldung ist jetzt verknüpft.' : 'The sign-in is linked now.');
    const failed = params.get('sso_error');
    if (failed) setError(failed === 'taken'
      ? (de ? 'Diese Anmeldung ist schon mit einem anderen Portal-Konto verknüpft.' : 'This sign-in is already linked to another portal account.')
      : (de ? 'Die Verknüpfung ist fehlgeschlagen.' : 'Linking failed.'));
    if (params.has('sso_linked') || params.has('sso_error')) {
      params.delete('sso_linked'); params.delete('sso_error');
      const query = params.toString();
      window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
    }
    return () => { active = false; };
  }, [de]);

  if (!state?.enabled) {
    if (hideWhenOff) return null;
    return (
      <SettingsSection id="settings-sso" icon={SsoIcon} title="Pocket ID" description={de ? 'Die Anmeldung mit Pocket ID ist im Portal nicht eingerichtet.' : 'Sign-in with Pocket ID is not set up in this portal.'}>
        <p className="settings-v8-hint">{de ? 'Sobald der Administrator sie einrichtet, kannst du dein Konto hier verknüpfen.' : 'Once the administrator sets it up, you can link your account here.'}</p>
      </SettingsSection>
    );
  }
  const label = state.label || 'Pocket ID';

  const link = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await authApi.oidcLinkStart();
      window.location.href = response.data.url;
    } catch (err) {
      setError(getErrorMessage(err, de ? 'Die Verknüpfung konnte nicht gestartet werden.' : 'Linking could not be started.'));
      setBusy(false);
    }
  };
  const unlink = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await authApi.oidcUnlink();
      setState(response.data);
      setNotice(de ? 'Verknüpfung entfernt.' : 'Link removed.');
    } catch (err) {
      setError(getErrorMessage(err, de ? 'Die Verknüpfung konnte nicht entfernt werden.' : 'The link could not be removed.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsSection
      id="settings-sso"
      icon={SsoIcon}
      title={de ? `Anmeldung mit ${label}` : `Sign in with ${label}`}
      description={de ? `Melde dich mit ${label} statt mit Passwort an. Die Zwei-Faktor-Abfrage des Portals entfällt dabei, ${label} nutzt Passkeys.` : `Sign in with ${label} instead of your password. The portal's two-factor code is skipped, ${label} uses passkeys.`}
      footer={state.linked
        ? <button type="button" className="btn-secondary" onClick={unlink} disabled={busy}>{de ? 'Verknüpfung entfernen' : 'Remove link'}</button>
        : <button type="button" className="btn-primary" onClick={link} disabled={busy}>{busy ? (de ? 'Weiterleitung…' : 'Redirecting…') : (de ? `Mit ${label} verknüpfen` : `Link ${label}`)}</button>}
    >
      <div className="settings-v8-rows">
        <div className="settings-v8-row">
          <div className="settings-v8-row-text">
            <strong>{state.linked ? (de ? 'Verknüpft' : 'Linked') : (de ? 'Nicht verknüpft' : 'Not linked')}</strong>
            <small>{state.linked
              ? (de ? `Du kannst dich auf der Anmeldeseite mit „Mit ${label} anmelden“ einloggen. Dein Passwort funktioniert weiterhin.` : `Use "Sign in with ${label}" on the sign-in page. Your password keeps working.`)
              : (de ? `Hat dein ${label}-Konto dieselbe E-Mail-Adresse, wird es beim ersten Anmelden automatisch verknüpft. Sonst hier verknüpfen.` : `If your ${label} account uses the same e-mail address, it is linked automatically on the first sign-in. Otherwise link it here.`)}</small>
          </div>
          <span className={`status-badge ${state.linked ? 'success' : 'neutral'}`}>{state.linked ? (de ? 'Aktiv' : 'Active') : (de ? 'Aus' : 'Off')}</span>
        </div>
      </div>
      <SettingsMessage tone="danger">{error}</SettingsMessage>
      <SettingsMessage tone="success">{notice}</SettingsMessage>
    </SettingsSection>
  );
}

const EMPTY = { enabled: false, issuer: '', clientId: '', clientSecret: '', label: 'Pocket ID', portalUrl: '', matchEmail: true, trustUnverified: false, hasSecret: false };

export function OidcAdminPanel({ language = 'en' }) {
  const de = language === 'de';
  const [form, setForm] = useState(null);
  const [initial, setInitial] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [copied, setCopied] = useState(false);
  const origin = typeof window !== 'undefined' ? window.location.origin : '';

  useEffect(() => {
    let active = true;
    adminApi.getOidcSettings()
      .then((response) => {
        if (!active) return;
        const data = { ...EMPTY, ...(response.data?.settings || {}), clientSecret: '' };
        if (!data.portalUrl) data.portalUrl = origin;
        setForm(data); setInitial(data);
      })
      .catch((err) => { if (active) { setForm({ ...EMPTY, portalUrl: origin }); setError(getErrorMessage(err, de ? 'Die Einstellungen konnten nicht geladen werden.' : 'The settings could not be loaded.')); } });
    return () => { active = false; };
  }, [de, origin]);

  const set = (key) => (value) => { setNotice(''); setForm((current) => ({ ...current, [key]: value })); };
  const redirectUri = form?.portalUrl ? `${String(form.portalUrl).replace(/\/+$/, '')}/api/auth/oidc/callback` : '';
  const dirty = !!form && !!initial && JSON.stringify({ ...form, clientSecret: '' }) !== JSON.stringify({ ...initial, clientSecret: '' }) || !!form?.clientSecret;

  const save = async (event) => {
    event?.preventDefault?.();
    setBusy('save'); setError(''); setNotice('');
    try {
      const payload = { enabled: form.enabled, issuer: form.issuer, clientId: form.clientId, label: form.label, portalUrl: form.portalUrl, matchEmail: form.matchEmail, trustUnverified: form.trustUnverified };
      if (form.clientSecret) payload.clientSecret = form.clientSecret;
      const response = await adminApi.saveOidcSettings(payload);
      const data = { ...EMPTY, ...(response.data?.settings || {}), clientSecret: '' };
      setForm(data); setInitial(data);
      setNotice(de ? 'Gespeichert.' : 'Saved.');
    } catch (err) {
      setError(getErrorMessage(err, de ? 'Die Einstellungen konnten nicht gespeichert werden.' : 'The settings could not be saved.'));
    } finally {
      setBusy('');
    }
  };
  const test = async () => {
    setBusy('test'); setError(''); setNotice('');
    try {
      const response = await adminApi.testOidcSettings({ issuer: form.issuer });
      const result = response.data?.result || {};
      setNotice(de ? `Verbindung erfolgreich: ${result.issuer} (${result.keys} Signaturschlüssel${result.pkce ? ', PKCE' : ''}).` : `Connection works: ${result.issuer} (${result.keys} signing keys${result.pkce ? ', PKCE' : ''}).`);
    } catch (err) {
      setError(getErrorMessage(err, de ? 'Der Anbieter ist nicht erreichbar.' : 'The provider could not be reached.'));
    } finally {
      setBusy('');
    }
  };
  const copyRedirect = async () => {
    try { await copyTextToClipboard(redirectUri); setCopied(true); window.setTimeout(() => setCopied(false), 1500); } catch (_) { /* clipboard unavailable */ }
  };

  return (
    <SettingsSection
      id="settings-sso-admin"
      icon={SsoIcon}
      title={de ? 'Single Sign-on (Pocket ID)' : 'Single sign-on (Pocket ID)'}
      description={de
        ? 'Benutzer und Admins können sich mit Pocket ID anmelden. Nur bestehende Portal-Konten: verknüpft über dieselbe bestätigte E-Mail-Adresse oder in den Settings des Kontos. Der Passwort-Login bleibt als Notzugang.'
        : 'Users and admins can sign in with Pocket ID. Existing portal accounts only: linked by the same verified e-mail address or in the account settings. The password login stays as fallback.'}
      onSubmit={save}
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={test} disabled={!!busy || !form?.issuer}>{busy === 'test' ? (de ? 'Prüft…' : 'Testing…') : (de ? 'Verbindung testen' : 'Test connection')}</button>
          <button type="submit" className="btn-primary" disabled={!!busy || !dirty}>{busy === 'save' ? (de ? 'Speichert…' : 'Saving…') : (de ? 'Speichern' : 'Save')}</button>
        </>
      )}
    >
      {!form ? <div className="loading inline-loading settings-v8-loading"><span className="spinner" /><span>{de ? 'Lädt…' : 'Loading…'}</span></div> : (
        <>
          <div className="settings-v8-rows">
            <SettingsToggleRow label={de ? 'Anmeldung mit Pocket ID anbieten' : 'Offer sign-in with Pocket ID'} description={de ? 'Zeigt den Button auf der Anmeldeseite.' : 'Shows the button on the sign-in page.'} checked={form.enabled} onChange={set('enabled')} disabled={!!busy} />
            <SettingsToggleRow label={de ? 'Über E-Mail-Adresse verknüpfen' : 'Link by e-mail address'} description={de ? 'Beim ersten Anmelden wird das Portal-Konto mit derselben bestätigten E-Mail-Adresse verknüpft. Aus: nur manuell in den Settings des Kontos.' : 'On the first sign-in, the portal account with the same verified e-mail address is linked. Off: only manually in the account settings.'} checked={form.matchEmail} onChange={set('matchEmail')} disabled={!!busy} />
            {form.matchEmail ? <SettingsToggleRow label={de ? 'Auch unbestätigte E-Mail-Adressen' : 'Accept unverified e-mail addresses'} description={de ? 'Viele Anbieter, auch Pocket ID je nach Einstellung, melden E-Mail-Adressen als unbestätigt. Dann wird nicht automatisch verknüpft. Nur einschalten, wenn Benutzer ihre E-Mail-Adresse beim Anbieter nicht selbst ändern können.' : 'Many providers, Pocket ID depending on its settings too, report e-mail addresses as unverified. Then nothing is linked automatically. Only turn on if users cannot change their e-mail address at the provider themselves.'} checked={form.trustUnverified} onChange={set('trustUnverified')} disabled={!!busy} /> : null}
          </div>
          <div className="settings-v8-fields cols-2">
            <SettingsField label={de ? 'Pocket-ID-Adresse (Issuer)' : 'Pocket ID address (issuer)'} hint={de ? 'z. B. https://id.example.com' : 'e.g. https://id.example.com'}>
              <input value={form.issuer} onChange={(event) => set('issuer')(event.target.value)} placeholder="https://id.example.com" disabled={!!busy} spellCheck="false" />
            </SettingsField>
            <SettingsField label={de ? 'Name auf dem Button' : 'Button label'}>
              <input value={form.label} onChange={(event) => set('label')(event.target.value)} placeholder="Pocket ID" maxLength={60} disabled={!!busy} />
            </SettingsField>
            <SettingsField label="Client ID">
              <input value={form.clientId} onChange={(event) => set('clientId')(event.target.value)} disabled={!!busy} spellCheck="false" autoComplete="off" />
            </SettingsField>
            <SettingsField label="Client Secret" hint={form.hasSecret ? (de ? 'Gespeichert. Leer lassen, um es zu behalten.' : 'Stored. Leave empty to keep it.') : (de ? 'Leer lassen bei einem öffentlichen Client (nur PKCE).' : 'Leave empty for a public client (PKCE only).')}>
              <input type="password" value={form.clientSecret} onChange={(event) => set('clientSecret')(event.target.value)} placeholder={form.hasSecret ? '••••••••' : ''} disabled={!!busy} autoComplete="new-password" />
            </SettingsField>
            <SettingsField label={de ? 'Adresse des Portals' : 'Portal address'} hint={de ? 'So wie Benutzer das Portal öffnen.' : 'As users open the portal.'}>
              <input value={form.portalUrl} onChange={(event) => set('portalUrl')(event.target.value)} placeholder={origin} disabled={!!busy} spellCheck="false" />
            </SettingsField>
            <SettingsField label={de ? 'Callback URL für Pocket ID' : 'Callback URL for Pocket ID'} hint={de ? 'In Pocket ID unter OIDC Clients beim Client eintragen.' : 'Enter it for the client in Pocket ID under OIDC Clients.'}>
              <span className="sso-redirect-field">
                <input value={redirectUri} readOnly />
                <button type="button" className="btn-secondary btn-small" onClick={copyRedirect} disabled={!redirectUri} title={de ? 'Kopieren' : 'Copy'} aria-label={de ? 'Kopieren' : 'Copy'}>{copied ? '✓' : <CopyIcon size={14} />}</button>
              </span>
            </SettingsField>
          </div>
        </>
      )}
      <SettingsMessage tone="danger">{error}</SettingsMessage>
      <SettingsMessage tone="success">{notice}</SettingsMessage>
    </SettingsSection>
  );
}
