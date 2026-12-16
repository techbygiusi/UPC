import React, { useEffect, useMemo, useState } from 'react';
import { portalConfirm } from '../services/confirm';
import { safeHttpUrl } from '../utils/safeUrl';
import { adminApi, getErrorMessage } from '../services/api';
import { InlineNotice, SectionCard } from './UiBits';
import Modal from './Modal';
import { CopyIcon, EditIcon, EyeIcon, EyeOffIcon, TrashIcon } from './Icons';

const EMPTY_FORM = {
  id: null,
  label: '',
  username: '',
  secret: '',
  url: '',
  notes: '',
  purpose: 'general',
  useForSshConsole: false
};

export default function AdminResourceCredentials({ resourceId, adminUrl = '', mac = false, language = 'en' }) {
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [credentials, setCredentials] = useState([]);
  const [form, setForm] = useState(EMPTY_FORM);
  const [revealed, setRevealed] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editorOpen, setEditorOpen] = useState(false);

  const load = async () => {
    if (!resourceId) return;
    setLoading(true);
    setError('');
    try {
      const response = await adminApi.getResourceCredentials(resourceId);
      setCredentials(response.data?.credentials || []);
    } catch (err) {
      setError(getErrorMessage(err, 'Credentials could not be loaded.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setForm(EMPTY_FORM);
    setEditorOpen(false);
    setRevealed({});
    load();
  }, [resourceId]);

  const editing = useMemo(() => credentials.find((item) => String(item.id) === String(form.id)) || null, [credentials, form.id]);

  const startEdit = (credential) => {
    setError('');
    setNotice('');
    setForm({
      id: credential.id,
      label: credential.label || '',
      username: credential.username || '',
      secret: '',
      url: credential.url || '',
      notes: credential.notes || '',
      purpose: credential.purpose || 'general',
      useForSshConsole: !!credential.useForSshConsole
    });
    setEditorOpen(true);
  };

  const openNew = () => {
    setError('');
    setNotice('');
    setForm({ ...EMPTY_FORM });
    setEditorOpen(true);
  };

  const resetForm = () => {
    setForm({ ...EMPTY_FORM, url: '' });
    setEditorOpen(false);
  };

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const payload = {
        label: form.label,
        username: form.username,
        url: form.url,
        notes: form.notes,
        purpose: form.purpose || 'general',
        useForSshConsole: !!form.useForSshConsole
      };
      if (form.secret) payload.secret = form.secret;
      if (!form.id && form.useForSshConsole && !form.secret) payload.secret = form.secret;

      if (form.id) await adminApi.updateResourceCredential(resourceId, form.id, payload);
      else await adminApi.createResourceCredential(resourceId, payload);

      setNotice(form.id ? 'Credentials updated.' : 'Credentials added.');
      resetForm();
      await load();
    } catch (err) {
      setError(getErrorMessage(err, 'Credentials could not be saved.'));
    } finally {
      setSaving(false);
    }
  };

  const getSecret = async (credential) => {
    if (Object.prototype.hasOwnProperty.call(revealed, credential.id)) return revealed[credential.id];
    const response = await adminApi.revealResourceCredential(resourceId, credential.id);
    const secret = response.data?.secret || '';
    setRevealed((current) => ({ ...current, [credential.id]: secret }));
    return secret;
  };

  const toggleReveal = async (credential) => {
    if (Object.prototype.hasOwnProperty.call(revealed, credential.id)) {
      setRevealed((current) => {
        const next = { ...current };
        delete next[credential.id];
        return next;
      });
      return;
    }
    setError('');
    try {
      await getSecret(credential);
    } catch (err) {
      setError(getErrorMessage(err, 'Password could not be revealed.'));
    }
  };

  const copyText = async (value, fallback = 'Value') => {
    try {
      await navigator.clipboard.writeText(String(value || ''));
      setNotice(`${fallback} copied.`);
    } catch (_) {
      setError(`${fallback} could not be copied.`);
    }
  };

  const copyPassword = async (credential) => {
    setError('');
    try {
      const secret = await getSecret(credential);
      await copyText(secret, 'Password');
    } catch (err) {
      setError(getErrorMessage(err, 'Password could not be copied.'));
    }
  };

  const remove = async (credential) => {
    // 1.4.126: the desktop app confirms inline
    if (!mac && !(await portalConfirm(`Delete ${credential.label || 'these credentials'}?`, { danger: true }))) return;
    setConfirmDelete(null);
    setError('');
    setNotice('');
    try {
      await adminApi.deleteResourceCredential(resourceId, credential.id);
      if (String(form.id) === String(credential.id)) resetForm();
      setNotice('Credentials deleted.');
      await load();
    } catch (err) {
      setError(getErrorMessage(err, 'Credentials could not be deleted.'));
    }
  };

  if (mac) {
    const de = language === 'de';
    const L = (en, deText) => (de ? deText : en);
    const set = (key, value) => setForm((current) => ({ ...current, [key]: value }));
    const editor = editorOpen ? (
      <form className="mac-cred-editor" onSubmit={save}>
        {editing ? null : <h2 className="mac-section-title">{L('Add credentials', 'Zugangsdaten hinzufügen')}</h2>}
        <dl className="mac-list mac-form-list">
          <div><dt>{L('Label', 'Bezeichnung')}</dt><dd><input className="mac-input" value={form.label} onChange={(event) => set('label', event.target.value)} placeholder={L('SSH / application login', 'SSH / Anwendungs-Login')} required autoFocus /></dd></div>
          <div><dt>{L('Username', 'Benutzername')}</dt><dd><input className="mac-input" value={form.username} onChange={(event) => set('username', event.target.value)} autoComplete="off" /></dd></div>
          <div><dt>{L('Password', 'Passwort')}{editing ? <small>{L('Leave empty to keep the existing password.', 'Leer lassen, um das Passwort beizubehalten.')}</small> : null}</dt><dd><input className="mac-input" type="password" value={form.secret} onChange={(event) => set('secret', event.target.value)} autoComplete="new-password" /></dd></div>
          <div><dt>URL</dt><dd><input className="mac-input" value={form.url} onChange={(event) => set('url', event.target.value)} placeholder={adminUrl || 'https://example.com'} /></dd></div>
          <div className="mac-toggle-row"><dt><span>{L('Use for SSH console', 'Für SSH-Konsole verwenden')}</span><small>{L('Used for the browser SSH console.', 'Wird für die Browser-SSH-Konsole verwendet.')}</small></dt><dd><button type="button" role="switch" aria-checked={!!form.useForSshConsole} aria-label="SSH" className={`toggle-clean ${form.useForSshConsole ? 'active' : ''}`} onClick={() => set('useForSshConsole', !form.useForSshConsole)}><span /></button></dd></div>
        </dl>
        <div className="mac-list mac-textarea-card"><textarea rows="3" value={form.notes} onChange={(event) => set('notes', event.target.value)} placeholder={L('Notes (optional)', 'Notizen (optional)')} /></div>
        <div className="mac-actions-right">
          <button type="button" className="btn-secondary" onClick={resetForm}>{L('Cancel', 'Abbrechen')}</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? L('Saving…', 'Speichert…') : L('Save', 'Speichern')}</button>
        </div>
      </form>
    ) : null;
    return (
      <div className="mac-access">
        {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
        {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
        <div className="mac-section-head">
          <h2 className="mac-section-title">{L('Access credentials', 'Zugangsdaten')}{credentials.length ? <em className="mac-count">{credentials.length}</em> : null}</h2>
          {!editorOpen ? <button type="button" className="mac-tool" onClick={openNew}>+ {L('Add credentials', 'Zugangsdaten hinzufügen')}</button> : null}
        </div>
        {editorOpen && !editing ? editor : null}
        {loading ? <p className="mac-note">…</p> : null}
        {!loading && !credentials.length && !editorOpen ? <div className="mac-list"><div className="mac-log-empty">{L('No credentials configured yet.', 'Noch keine Zugangsdaten hinterlegt.')}</div></div> : null}
        {credentials.map((credential) => {
          if (editorOpen && editing && String(editing.id) === String(credential.id)) return <React.Fragment key={credential.id}>{editor}</React.Fragment>;
          const shown = Object.prototype.hasOwnProperty.call(revealed, credential.id);
          const asking = String(confirmDelete) === String(credential.id);
          const canReveal = credential.canReveal !== false;
          return (
            <div className="mac-list mac-cred" key={credential.id}>
              <div className="mac-cred-head">
                <div className="mac-cred-title"><strong>{credential.label}</strong><small>{credential.fromAdmin ? L('Administrator credential', 'Vom Administrator') : L('User credential', 'Vom Benutzer')}</small></div>
                <div className="mac-cred-tags">
                  {credential.useForSshConsole ? <span className="mac-pill done">SSH</span> : null}
                  {credential.canManage && !asking ? <button type="button" className="mac-icon-btn" title={L('Edit', 'Bearbeiten')} aria-label={L('Edit', 'Bearbeiten')} onClick={() => startEdit(credential)}><EditIcon size={14} /></button> : null}
                  {credential.canManage && !asking ? <button type="button" className="mac-icon-btn danger" title={L('Delete', 'Löschen')} aria-label={L('Delete', 'Löschen')} onClick={() => setConfirmDelete(credential.id)}><TrashIcon size={14} /></button> : null}
                </div>
              </div>
              {asking ? (
                <div className="mac-danger-confirm">
                  <p>{L(`Delete "${credential.label}"?`, `„${credential.label}“ löschen?`)}</p>
                  <div className="mac-danger-actions">
                    <button type="button" className="btn-secondary" onClick={() => setConfirmDelete(null)}>{L('Cancel', 'Abbrechen')}</button>
                    <button type="button" className="btn-danger" onClick={() => remove(credential)}>{L('Delete', 'Löschen')}</button>
                  </div>
                </div>
              ) : null}
              <div><dt>{L('Username', 'Benutzername')}</dt><dd className="mac-copy-cell">{credential.username || '—'}{credential.username ? <button type="button" className="mac-icon-btn" aria-label="Copy" onClick={() => copyText(credential.username, de ? 'Benutzername' : 'Username')}><CopyIcon size={13} /></button> : null}</dd></div>
              <div>
                <dt>{L('Password', 'Passwort')}</dt>
                <dd className="mac-copy-cell">
                  <code className="mac-cred-secret">{!canReveal ? L('Private user credential', 'Private Zugangsdaten des Benutzers') : (shown ? (revealed[credential.id] || '—') : '••••••••')}</code>
                  {canReveal ? <button type="button" className="mac-icon-btn" aria-label={shown ? 'Hide' : 'Show'} onClick={() => toggleReveal(credential)}>{shown ? <EyeOffIcon size={14} /> : <EyeIcon size={14} />}</button> : null}
                  {canReveal ? <button type="button" className="mac-icon-btn" aria-label="Copy" onClick={() => copyPassword(credential)}><CopyIcon size={13} /></button> : null}
                </dd>
              </div>
              {credential.url ? <div><dt>URL</dt><dd>{safeHttpUrl(credential.url) ? <a href={safeHttpUrl(credential.url)} target="_blank" rel="noopener noreferrer">{credential.url}</a> : <span>{credential.url}</span>}</dd></div> : null}
              {credential.notes ? <div className="mac-cred-notes"><p>{credential.notes}</p></div> : null}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <SectionCard title="Access credentials" action={<button type="button" className="btn-secondary" onClick={openNew}>+ Add credentials</button>}>
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

      <div className="admin-resource-credentials-layout">
        <div className="admin-resource-credential-list">
          {loading ? <span className="muted-table-value">Loading credentials…</span> : null}
          {!loading && !credentials.length ? <span className="muted-table-value">No credentials configured yet.</span> : null}
          {credentials.map((credential) => (
            <article className="admin-resource-credential-row" key={credential.id}>
              <div className="admin-resource-credential-main">
                <div>
                  <strong>{credential.label}</strong>
                  <span>{credential.fromAdmin ? 'Administrator credential' : 'User credential'}</span>
                </div>
                <div className="admin-resource-credential-badges">
                  {credential.useForSshConsole ? <span className="status-badge success">SSH</span> : null}
                  <span className={`status-badge ${credential.fromAdmin ? 'neutral' : 'warning'}`}>{credential.fromAdmin ? 'Admin' : 'User'}</span>
                </div>
              </div>
              {credential.url ? (safeHttpUrl(credential.url) ? <a href={safeHttpUrl(credential.url)} target="_blank" rel="noopener noreferrer" className="admin-resource-credential-url">{credential.url}</a> : <span className="admin-resource-credential-url">{credential.url}</span>) : null}
              {credential.notes ? <p>{credential.notes}</p> : null}
              <div className="admin-resource-credential-details">
                <div><span>Username</span><strong>{credential.username || '—'}</strong></div>
                <div>
                  <span>Password</span>
                  <code>{credential.canReveal === false
                    ? 'Private user credential'
                    : (Object.prototype.hasOwnProperty.call(revealed, credential.id) ? (revealed[credential.id] || '—') : '••••••••')}</code>
                </div>
              </div>
              <div className="admin-resource-credential-actions">
                {credential.canReveal !== false ? <button type="button" className="btn-secondary btn-small" onClick={() => toggleReveal(credential)}>{Object.prototype.hasOwnProperty.call(revealed, credential.id) ? 'Hide password' : 'Show password'}</button> : null}
                {credential.username ? <button type="button" className="btn-secondary btn-small" onClick={() => copyText(credential.username, 'Username')}>Copy username</button> : null}
                {credential.canReveal !== false ? <button type="button" className="btn-secondary btn-small" onClick={() => copyPassword(credential)}>Copy password</button> : null}
                {credential.canManage ? <button type="button" className="btn-secondary btn-small" onClick={() => startEdit(credential)}>Edit</button> : null}
                {credential.canManage ? <button type="button" className="btn-danger btn-small" onClick={() => remove(credential)}>Delete</button> : null}
              </div>
            </article>
          ))}
        </div>

        {editorOpen ? (
          <Modal title={editing ? 'Edit credentials' : 'Add credentials'} onClose={resetForm} className="credential-modal">
        <form className="clean-form-grid compact admin-resource-credential-form credential-modal-form" onSubmit={save}>
          <label><span>Label</span><input value={form.label} onChange={(event) => setForm((current) => ({ ...current, label: event.target.value }))} placeholder="SSH / Application login" required /></label>
          <label><span>Username</span><input value={form.username} onChange={(event) => setForm((current) => ({ ...current, username: event.target.value }))} /></label>
          <label><span>Password {editing ? '(leave empty to keep existing)' : ''}</span><input type="password" value={form.secret} onChange={(event) => setForm((current) => ({ ...current, secret: event.target.value }))} /></label>
          <label><span>URL</span><input value={form.url} onChange={(event) => setForm((current) => ({ ...current, url: event.target.value }))} placeholder={adminUrl || 'https://example.com'} /></label>
          <label className="span-full"><span>Notes</span><textarea rows="3" value={form.notes} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} /></label>
          <div className="cluster-toggle-card credential-ssh-toggle span-full">
            <div><strong>Use for SSH console</strong><span>Used for the browser SSH console.</span></div>
            <button type="button" className={`toggle-clean ${form.useForSshConsole ? 'active' : ''}`} onClick={() => setForm((current) => ({ ...current, useForSshConsole: !current.useForSshConsole }))} aria-pressed={!!form.useForSshConsole} aria-label="Use for SSH console"><span /></button>
          </div>
          <div className="form-actions span-full">
            <button type="button" className="btn-secondary" onClick={resetForm}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : editing ? 'Save credentials' : 'Add credentials'}</button>
          </div>
        </form>
          </Modal>
        ) : null}
      </div>
    </SectionCard>
  );
}
