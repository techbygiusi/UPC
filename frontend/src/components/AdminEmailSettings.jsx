import React, { useEffect, useState } from 'react';
import { adminApi, getErrorMessage } from '../services/api';
import { InlineNotice, SectionCard } from './UiBits';
import PortalSelect from './PortalSelect';
import { useFloatingSave } from './FloatingSave';

export default function AdminEmailSettings() {
  const [form, setForm] = useState({
    emailProvider: 'smtp',
    smtpHost: '',
    smtpPort: '587',
    smtpUser: '',
    smtpPassword: '',
    cloudflareToken: '',
    senderName: '',
    senderEmail: ''
  });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const response = await adminApi.getSettings();
      const settings = response.data?.settings || {};
      setForm({
        emailProvider: settings.email_provider === 'cloudflare' ? 'cloudflare' : 'smtp',
        smtpHost: settings.smtp_host || '',
        smtpPort: settings.smtp_port || '587',
        smtpUser: settings.smtp_user || '',
        smtpPassword: settings.smtp_password || '',
        cloudflareToken: settings.cloudflare_email_token || '',
        senderName: settings.smtp_from_name || '',
        senderEmail: settings.smtp_from_email || ''
      });
    } catch (err) {
      setError(getErrorMessage(err, 'Email settings could not be loaded.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const update = (field, value) => setForm((current) => ({ ...current, [field]: value }));

  const save = async (event) => {
    event?.preventDefault?.();
    setBusy('save');
    setError('');
    setNotice('');
    try {
      await adminApi.updateSettings(form);
      setNotice(form.emailProvider === 'cloudflare' ? 'Cloudflare Email settings saved.' : 'SMTP settings saved.');
      await load();
      return true;
    } catch (err) {
      setError(getErrorMessage(err, 'Email settings could not be saved.'));
      return false;
    } finally {
      setBusy('');
    }
  };
  // 1.5.157: Save floats next to the Orion button once something changed (FloatingSave)
  const floating = useFloatingSave({ value: form, ready: !loading, onSave: save, onReset: setForm });

  const test = async () => {
    setBusy('test');
    setError('');
    setNotice('');
    try {
      const response = await adminApi.testSmtp(form);
      setNotice(response.data?.message || 'Email connection successful.');
    } catch (err) {
      setError(getErrorMessage(err, 'Email connection test failed.'));
    } finally {
      setBusy('');
    }
  };

  const sendTestMail = async () => {
    setBusy('mail');
    setError('');
    setNotice('');
    try {
      await adminApi.sendTestMail();
      setNotice('Test email sent to your administrator account.');
    } catch (err) {
      setError(getErrorMessage(err, 'The test email could not be sent.'));
    } finally {
      setBusy('');
    }
  };

  const cloudflare = form.emailProvider === 'cloudflare';

  return (
    <div ref={floating.ref} className="settings-layout-clean">
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

      <SectionCard>
        {loading ? <div className="page-state-clean">Loading email settings…</div> : (
          <form className="clean-form-grid compact two-up" onSubmit={floating.save}>
            <label className="span-full">
              <span>Email provider</span>
              <PortalSelect value={form.emailProvider} onChange={(event) => update('emailProvider', event.target.value)}>
                <option value="smtp">Standard SMTP</option>
                <option value="cloudflare">Cloudflare Email</option>
              </PortalSelect>
            </label>

            {cloudflare ? (
              <>
                <div className="span-full email-provider-note">
                  <strong>Cloudflare Email</strong>
                  <span>Uses Cloudflare Email Service over authenticated SMTP. The connection values are fixed to smtp.mx.cloudflare.net:465 with username api_token.</span>
                  <span>First onboard your domain in Cloudflare under Compute → Email Service → Email Sending, then create an API token with Email Sending: Edit.</span>
                </div>
                <label className="span-full"><span>Cloudflare API token</span><input type="password" value={form.cloudflareToken} onChange={(event) => update('cloudflareToken', event.target.value)} placeholder="Paste the Email Sending API token" /></label>
                <label><span>Sender name</span><input value={form.senderName} onChange={(event) => update('senderName', event.target.value)} placeholder="UPC" /></label>
                <label><span>Sender email</span><input type="email" value={form.senderEmail} onChange={(event) => update('senderEmail', event.target.value)} placeholder="upc@example.com" required /></label>
                <div className="span-full hint-text">The sender domain must be onboarded in Cloudflare Email Sending. A mailbox for the sender address is not required for outbound delivery.</div>
              </>
            ) : (
              <>
                <label><span>SMTP host</span><input value={form.smtpHost} onChange={(event) => update('smtpHost', event.target.value)} placeholder="smtp.example.com" /></label>
                <label><span>SMTP port</span><input value={form.smtpPort} onChange={(event) => update('smtpPort', event.target.value)} placeholder="587" /></label>
                <label><span>SMTP user</span><input value={form.smtpUser} onChange={(event) => update('smtpUser', event.target.value)} placeholder="noreply@example.com" /></label>
                <label><span>SMTP password</span><input type="password" value={form.smtpPassword} onChange={(event) => update('smtpPassword', event.target.value)} placeholder="Leave hidden value unchanged to keep the password" /></label>
                <label><span>Sender name</span><input value={form.senderName} onChange={(event) => update('senderName', event.target.value)} placeholder="UPC" /></label>
                <label><span>Sender email</span><input type="email" value={form.senderEmail} onChange={(event) => update('senderEmail', event.target.value)} placeholder={form.smtpUser || 'noreply@example.com'} /></label>
                <div className="span-full hint-text">Leave sender email empty to use the SMTP user. Some providers, including STRATO, may reject a different sender address.</div>
              </>
            )}

            <div className="form-actions span-full">
              <button type="button" className="btn-secondary" onClick={test} disabled={!!busy}>{busy === 'test' ? 'Testing…' : 'Test connection'}</button>
            </div>
          </form>
        )}
      </SectionCard>

      <SectionCard title="Test delivery" subtitle="Send one real message using the stored configuration">
        <div className="action-description-row">
          <div>
            <strong>Send a test email to me</strong>
            <p>This uses the administrator account currently signed in.</p>
          </div>
          <button type="button" className="btn-secondary" onClick={sendTestMail} disabled={!!busy || loading}>{busy === 'mail' ? 'Sending…' : 'Send test email'}</button>
        </div>
      </SectionCard>
    </div>
  );
}
