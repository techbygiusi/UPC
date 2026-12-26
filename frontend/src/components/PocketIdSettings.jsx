import React, { useEffect, useState } from 'react';
import { adminApi, getErrorMessage } from '../services/api';
import { InlineNotice, SectionCard, SwitchCard, SwitchCards } from './UiBits';
import { CopyIcon } from './Icons';
import { copyTextToClipboard } from '../utils/clipboard';
import { useFloatingSave } from './FloatingSave';

/**
 * 1.4.194: classic admin page for Pocket ID in the same look as Email and Hermes Agent
 * (section cards with a two-column form, toggles, actions under the form).
 */
const EMPTY = { enabled: false, issuer: '', clientId: '', clientSecret: '', label: 'Pocket ID', portalUrl: '', matchEmail: true, trustUnverified: false, hasSecret: false };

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
    try { setNotice(await fn()); return true; }
    catch (err) { setError(getErrorMessage(err, L('Die Aktion ist fehlgeschlagen.', 'The action failed.'))); return false; }
    finally { setBusy(''); }
  };
  const save = (event) => {
    event?.preventDefault?.();
    return run('save', async () => {
      const payload = { enabled: form.enabled, issuer: form.issuer, clientId: form.clientId, label: form.label, portalUrl: form.portalUrl, matchEmail: form.matchEmail, trustUnverified: form.trustUnverified };
      if (form.clientSecret) payload.clientSecret = form.clientSecret;
      const response = await adminApi.saveOidcSettings(payload);
      setForm({ ...EMPTY, ...(response.data?.settings || {}), clientSecret: '' });
      return L('Pocket ID gespeichert.', 'Pocket ID saved.');
    });
  };
  // 1.5.157: Save floats next to the Orion button once something changed (FloatingSave)
  const { hasSecret, ...editable } = form; // eslint-disable-line no-unused-vars
  const floating = useFloatingSave({ value: editable, ready: !loading, onSave: save, onReset: (stored) => setForm((current) => ({ ...current, ...stored })) });
  const test = () => run('test', async () => {
    const result = (await adminApi.testOidcSettings({ issuer: form.issuer })).data?.result || {};
    return L(`Verbindung erfolgreich: ${result.issuer} (${result.keys} Signaturschlüssel${result.pkce ? ', PKCE' : ''}).`, `Connection works: ${result.issuer} (${result.keys} signing keys${result.pkce ? ', PKCE' : ''}).`);
  });
  const copyRedirect = async () => {
    try { await copyTextToClipboard(redirectUri); setCopied(true); window.setTimeout(() => setCopied(false), 1500); } catch (_) { /* clipboard unavailable */ }
  };

  // 1.5.149: every switch is a card of its own between the heading and the form panel (no box in a box)
  const switchCard = (field, title, hint) => (
    <SwitchCard key={field} title={title} hint={hint} checked={!!form[field]} onChange={(value) => update(field, value)} />
  );

  return (
    <div ref={floating.ref} className="settings-layout-clean pocket-id-settings">
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

      <SectionCard
        title={L('Pocket ID verbinden', 'Connect Pocket ID')}
        subtitle={L('Anmeldung mit Passkey über Pocket ID. Nur bestehende Portal-Konten, der Passwort-Login bleibt als Notzugang.', 'Sign-in with a passkey through Pocket ID. Existing portal accounts only, the password login stays as fallback.')}
        action={<span className={`status-badge ${form.enabled ? 'success' : 'neutral'}`}>{form.enabled ? L('Aktiv', 'Enabled') : L('Deaktiviert', 'Disabled')}</span>}
        before={loading ? null : (
          <SwitchCards>
            {switchCard('enabled', L('Anmeldung mit Pocket ID anbieten', 'Offer sign-in with Pocket ID'), L('Zeigt den Button auf der Anmeldeseite.', 'Shows the button on the sign-in page.'))}
            {switchCard('matchEmail', L('Über E-Mail-Adresse verknüpfen', 'Link by e-mail address'), L('Beim ersten Anmelden wird das Portal-Konto mit derselben bestätigten E-Mail-Adresse verknüpft. Aus: nur manuell in den Settings des Kontos.', 'On the first sign-in, the portal account with the same verified e-mail address is linked. Off: only manually in the account settings.'))}
            {form.matchEmail ? switchCard('trustUnverified', L('Auch unbestätigte E-Mail-Adressen', 'Accept unverified e-mail addresses'), L('Nur einschalten, wenn Benutzer ihre E-Mail-Adresse in Pocket ID nicht selbst ändern können.', 'Only turn on if users cannot change their e-mail address in Pocket ID themselves.')) : null}
          </SwitchCards>
        )}
      >
        {loading ? <div className="page-state-clean compact-state">{L('Pocket-ID-Einstellungen werden geladen…', 'Loading Pocket ID settings…')}</div> : (
          <form className="clean-form-grid two-up" onSubmit={floating.save}>
            <label><span>{L('Pocket-ID-Adresse (Issuer)', 'Pocket ID address (issuer)')}</span><input value={form.issuer} onChange={(event) => update('issuer', event.target.value)} placeholder="https://id.example.com" spellCheck="false" /></label>
            <label><span>{L('Name auf dem Button', 'Button label')}</span><input value={form.label} onChange={(event) => update('label', event.target.value)} placeholder="Pocket ID" maxLength={60} /></label>
            <label><span>Client ID</span><input value={form.clientId} onChange={(event) => update('clientId', event.target.value)} spellCheck="false" autoComplete="off" /></label>
            <label><span>Client Secret</span><input type="password" value={form.clientSecret} onChange={(event) => update('clientSecret', event.target.value)} placeholder={form.hasSecret ? L('Gespeichert, leer lassen zum Beibehalten', 'Stored, leave empty to keep') : L('Leer bei öffentlichem Client', 'Empty for a public client')} autoComplete="new-password" /></label>
            <label><span>{L('Adresse des Portals', 'Portal address')}</span><input value={form.portalUrl} onChange={(event) => update('portalUrl', event.target.value)} placeholder={origin} spellCheck="false" /></label>
            <label>
              <span>{L('Callback URL für Pocket ID', 'Callback URL for Pocket ID')}</span>
              <span className="sso-redirect-field">
                <code className="upc-copy sso-redirect-value" data-no-i18n="true">{redirectUri || '—'}</code>
              </span>
            </label>
            <div className="span-full hint-text">{L('Die Callback URL in Pocket ID unter OIDC Clients beim Client eintragen und PKCE aktivieren.', 'Enter the callback URL for the client in Pocket ID under OIDC Clients and enable PKCE.')}</div>
            <div className="form-actions span-full">
              <button type="button" className="btn-secondary" onClick={test} disabled={!!busy || !form.issuer}>{busy === 'test' ? L('Teste…', 'Testing…') : L('Verbindung testen', 'Test connection')}</button>
            </div>
          </form>
        )}
      </SectionCard>

    </div>
  );
}
