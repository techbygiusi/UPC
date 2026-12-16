import React, { useEffect, useState } from 'react';
import { adminApi, getErrorMessage } from '../services/api';
import { InlineNotice, SectionCard } from './UiBits';
import { CopyIcon } from './Icons';
import { copyTextToClipboard } from '../utils/clipboard';

/**
 * 1.4.194: classic admin page for Pocket ID in the same look as Email and Hermes Agent
 * (section cards with a two-column form, toggles, actions under the form).
 */
const EMPTY = { enabled: false, issuer: '', clientId: '', clientSecret: '', label: 'Pocket ID', portalUrl: '', matchEmail: true, trustUnverified: false, hasSecret: false };

function Toggle({ checked, onChange, label }) {
  return (
    <button type="button" className={`toggle-clean ${checked ? 'active' : ''}`} onClick={() => onChange(!checked)} aria-pressed={checked} aria-label={label}>
      <span />
    </button>
  );
}

export default function PocketIdSettings({ language = 'en' }) {
  const de = language === 'de';
  const L = (deText, enText) => (de ? deText : enText);
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const [form, setForm] = useState(EMPTY);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    adminApi.getOidcSettings()
      .then((response) => {
        if (!active) return;
        const data = { ...EMPTY, ...(response.data?.settings || {}), clientSecret: '' };
        if (!data.portalUrl) data.portalUrl = origin;
        setForm(data);
      })
      .catch((err) => { if (active) { setForm({ ...EMPTY, portalUrl: origin }); setError(getErrorMessage(err, L('Die Einstellungen konnten nicht geladen werden.', 'The settings could not be loaded.'))); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const update = (field, value) => { setNotice(''); setForm((current) => ({ ...current, [field]: value })); };
  const redirectUri = form.portalUrl ? `${String(form.portalUrl).replace(/\/+$/, '')}/api/auth/oidc/callback` : '';
  const run = async (key, fn) => {
    setBusy(key); setError(''); setNotice('');
    try { setNotice(await fn()); }
    catch (err) { setError(getErrorMessage(err, L('Die Aktion ist fehlgeschlagen.', 'The action failed.'))); }
    finally { setBusy(''); }
  };
  const save = (event) => {
    event.preventDefault();
    run('save', async () => {
      const payload = { enabled: form.enabled, issuer: form.issuer, clientId: form.clientId, label: form.label, portalUrl: form.portalUrl, matchEmail: form.matchEmail, trustUnverified: form.trustUnverified };
      if (form.clientSecret) payload.clientSecret = form.clientSecret;
      const response = await adminApi.saveOidcSettings(payload);
      setForm({ ...EMPTY, ...(response.data?.settings || {}), clientSecret: '' });
      return L('Pocket ID gespeichert.', 'Pocket ID saved.');
    });
  };
  const test = () => run('test', async () => {
    const result = (await adminApi.testOidcSettings({ issuer: form.issuer })).data?.result || {};
    return L(`Verbindung erfolgreich: ${result.issuer} (${result.keys} Signaturschlüssel${result.pkce ? ', PKCE' : ''}).`, `Connection works: ${result.issuer} (${result.keys} signing keys${result.pkce ? ', PKCE' : ''}).`);
  });
  const copyRedirect = async () => {
    try { await copyTextToClipboard(redirectUri); setCopied(true); window.setTimeout(() => setCopied(false), 1500); } catch (_) { /* clipboard unavailable */ }
  };

  const toggleRow = (field, title, hint) => (
    <div className="settings-toggle-clean span-full">
      <span><strong>{title}</strong><small>{hint}</small></span>
      <Toggle checked={!!form[field]} onChange={(value) => update(field, value)} label={title} />
    </div>
  );

  return (
    <div className="settings-layout-clean pocket-id-settings">
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

      <SectionCard
        title={L('Pocket ID verbinden', 'Connect Pocket ID')}
        subtitle={L('Anmeldung mit Passkey über Pocket ID. Nur bestehende Portal-Konten, der Passwort-Login bleibt als Notzugang.', 'Sign-in with a passkey through Pocket ID. Existing portal accounts only, the password login stays as fallback.')}
        action={<span className={`status-badge ${form.enabled ? 'success' : 'neutral'}`}>{form.enabled ? L('Aktiv', 'Enabled') : L('Deaktiviert', 'Disabled')}</span>}
      >
        {loading ? <div className="page-state-clean compact-state">{L('Pocket-ID-Einstellungen werden geladen…', 'Loading Pocket ID settings…')}</div> : (
          <form className="clean-form-grid two-up" onSubmit={save}>
            {toggleRow('enabled', L('Anmeldung mit Pocket ID anbieten', 'Offer sign-in with Pocket ID'), L('Zeigt den Button auf der Anmeldeseite.', 'Shows the button on the sign-in page.'))}
            {toggleRow('matchEmail', L('Über E-Mail-Adresse verknüpfen', 'Link by e-mail address'), L('Beim ersten Anmelden wird das Portal-Konto mit derselben bestätigten E-Mail-Adresse verknüpft. Aus: nur manuell in den Settings des Kontos.', 'On the first sign-in, the portal account with the same verified e-mail address is linked. Off: only manually in the account settings.'))}
            {form.matchEmail ? toggleRow('trustUnverified', L('Auch unbestätigte E-Mail-Adressen', 'Accept unverified e-mail addresses'), L('Nur einschalten, wenn Benutzer ihre E-Mail-Adresse in Pocket ID nicht selbst ändern können.', 'Only turn on if users cannot change their e-mail address in Pocket ID themselves.')) : null}
            <label><span>{L('Pocket-ID-Adresse (Issuer)', 'Pocket ID address (issuer)')}</span><input value={form.issuer} onChange={(event) => update('issuer', event.target.value)} placeholder="https://id.example.com" spellCheck="false" /></label>
            <label><span>{L('Name auf dem Button', 'Button label')}</span><input value={form.label} onChange={(event) => update('label', event.target.value)} placeholder="Pocket ID" maxLength={60} /></label>
            <label><span>Client ID</span><input value={form.clientId} onChange={(event) => update('clientId', event.target.value)} spellCheck="false" autoComplete="off" /></label>
            <label><span>Client Secret</span><input type="password" value={form.clientSecret} onChange={(event) => update('clientSecret', event.target.value)} placeholder={form.hasSecret ? L('Gespeichert, leer lassen zum Beibehalten', 'Stored, leave empty to keep') : L('Leer bei öffentlichem Client', 'Empty for a public client')} autoComplete="new-password" /></label>
            <label><span>{L('Adresse des Portals', 'Portal address')}</span><input value={form.portalUrl} onChange={(event) => update('portalUrl', event.target.value)} placeholder={origin} spellCheck="false" /></label>
            <label>
              <span>{L('Callback URL für Pocket ID', 'Callback URL for Pocket ID')}</span>
              <span className="sso-redirect-field">
                <input value={redirectUri} readOnly />
                <button type="button" className="btn-secondary btn-small" onClick={copyRedirect} disabled={!redirectUri} title={L('Kopieren', 'Copy')} aria-label={L('Kopieren', 'Copy')}>{copied ? '✓' : <CopyIcon size={14} />}</button>
              </span>
            </label>
            <div className="span-full hint-text">{L('Die Callback URL in Pocket ID unter OIDC Clients beim Client eintragen und PKCE aktivieren.', 'Enter the callback URL for the client in Pocket ID under OIDC Clients and enable PKCE.')}</div>
            <div className="form-actions span-full">
              <button type="button" className="btn-secondary" onClick={test} disabled={!!busy || !form.issuer}>{busy === 'test' ? L('Teste…', 'Testing…') : L('Verbindung testen', 'Test connection')}</button>
              <button type="submit" className="btn-primary" disabled={!!busy}>{busy === 'save' ? L('Speichert…', 'Saving…') : L('Pocket ID speichern', 'Save Pocket ID')}</button>
            </div>
          </form>
        )}
      </SectionCard>

    </div>
  );
}
