import React, { useCallback, useEffect, useState } from 'react';
import { portalConfirm } from '../services/confirm';
import { safeHttpUrl } from '../utils/safeUrl';
import { CopyIcon, EditIcon, EyeIcon, EyeOffIcon, TrashIcon } from './Icons';
import { userApi, getErrorMessage } from '../services/api';
import { InlineNotice, DetailPanel } from './UiBits';
import Modal from './Modal';
import ResourceAddresses from './ResourceAddresses';

const EMPTY_FORM = {
  id: null,
  label: '',
  username: '',
  secret: '',
  url: '',
  notes: '',
  purpose: 'general',
  useForSshConsole: false,
  useForRdp: false
};

const TEXT = {
  en: {
    title: 'Access & SSH',
    website: 'Website',
    admin: 'Admin page',
    ssh: 'SSH',
    ip: 'IP address',
    credentials: 'Credentials',
    noCredentials: 'No credentials configured.',
    username: 'Username',
    password: 'Password',
    reveal: 'Show password',
    hide: 'Hide password',
    copyUsername: 'Copy username',
    copyPassword: 'Copy password',
    copied: 'Copied to clipboard.',
    open: 'Open',
    provided: 'Provided by administrator',
    userProvided: 'Your credential',
    sshLogin: 'SSH login',
    rdpLogin: 'Remote desktop',
    rdpChoice: 'Use for remote desktop',
    rdpChoiceHint: 'Filled in automatically at the remote desktop login.',
    readOnly: 'Administrator-provided access details are read-only. You can still view and copy the credentials.',
    personalHint: 'Credentials you add here are only visible to you. Entries from the administrator are read-only.',
    personalOnly: 'Only visible to you',
    roleNoCredentials: 'Your role does not include access to stored credentials.',
    loadFailed: 'Access credentials could not be loaded.',
    manageTitle: 'Manage credentials',
    addTitle: 'Add credentials',
    editTitle: 'Edit credentials',
    label: 'Label',
    url: 'URL (optional)',
    notes: 'Notes (optional)',
    passwordHint: 'Leave blank to keep the current password',
    sshChoice: 'Use for SSH console',
    sshChoiceHint: 'Used for the browser SSH console.',
    add: 'Add credentials',
    save: 'Save credentials',
    saving: 'Saving…',
    cancel: 'Cancel',
    edit: 'Edit',
    remove: 'Delete',
    saved: 'Credentials saved.',
    deleted: 'Credentials deleted.',
    saveFailed: 'Credentials could not be saved.',
    deleteFailed: 'Credentials could not be deleted.',
    deleteConfirm: 'Delete these credentials?',
    linksTitle: 'Links',
    linksHint: 'Set the website and admin page shown here.',
    websiteUrl: 'Website URL',
    adminUrl: 'Admin page URL',
    saveLinks: 'Save links',
    linksSaved: 'Links saved.',
    linksRemoved: 'Links removed.',
    linksFailed: 'Links could not be saved.',
    removeWebsite: 'Remove website',
    removeAdmin: 'Remove admin page',
    websiteAutoHint: 'Leave blank to use the automatic Public Access website.',
    adminHint: 'Set the admin page of this server.'
  },
  de: {
    title: 'Zugriff & SSH',
    website: 'Webseite',
    admin: 'Admin-Seite',
    ssh: 'SSH',
    ip: 'IP-Adresse',
    credentials: 'Zugangsdaten',
    noCredentials: 'Keine Zugangsdaten hinterlegt.',
    username: 'Benutzername',
    password: 'Passwort',
    reveal: 'Passwort anzeigen',
    hide: 'Passwort ausblenden',
    copyUsername: 'Benutzername kopieren',
    copyPassword: 'Passwort kopieren',
    copied: 'In die Zwischenablage kopiert.',
    open: 'Öffnen',
    provided: 'Vom Administrator hinterlegt',
    userProvided: 'Eigene Zugangsdaten',
    sshLogin: 'SSH-Zugang',
    rdpLogin: 'Remote Desktop',
    rdpChoice: 'Für Remote Desktop verwenden',
    rdpChoiceHint: 'Wird bei der Remote-Desktop-Anmeldung automatisch genutzt.',
    readOnly: 'Vom Administrator hinterlegte Zugriffsdaten sind schreibgeschützt. Du kannst sie aber ansehen und kopieren.',
    personalHint: 'Anmeldedaten, die du hier anlegst, siehst nur du. Einträge vom Administrator sind schreibgeschützt.',
    personalOnly: 'Nur für dich sichtbar',
    roleNoCredentials: 'Deine Rolle enthält keinen Zugriff auf gespeicherte Zugangsdaten.',
    loadFailed: 'Zugangsdaten konnten nicht geladen werden.',
    manageTitle: 'Zugangsdaten verwalten',
    addTitle: 'Zugangsdaten hinzufügen',
    editTitle: 'Zugangsdaten bearbeiten',
    label: 'Bezeichnung',
    url: 'URL (optional)',
    notes: 'Notizen (optional)',
    passwordHint: 'Leer lassen, um das aktuelle Passwort beizubehalten',
    sshChoice: 'Für SSH-Konsole verwenden',
    sshChoiceHint: 'Wird für die Browser-SSH-Konsole verwendet.',
    add: 'Zugangsdaten hinzufügen',
    save: 'Zugangsdaten speichern',
    saving: 'Speichert…',
    cancel: 'Abbrechen',
    edit: 'Bearbeiten',
    remove: 'Löschen',
    saved: 'Zugangsdaten gespeichert.',
    deleted: 'Zugangsdaten gelöscht.',
    saveFailed: 'Zugangsdaten konnten nicht gespeichert werden.',
    deleteFailed: 'Zugangsdaten konnten nicht gelöscht werden.',
    deleteConfirm: 'Diese Zugangsdaten wirklich löschen?',
    linksTitle: 'Links',
    linksHint: 'Lege die Webseite und Admin-Seite fest, die hier angezeigt werden.',
    websiteUrl: 'Webseiten-URL',
    adminUrl: 'Admin-Seiten-URL',
    saveLinks: 'Links speichern',
    linksSaved: 'Links gespeichert.',
    linksRemoved: 'Link entfernt.',
    linksFailed: 'Links konnten nicht gespeichert werden.',
    removeWebsite: 'Webseite entfernen',
    removeAdmin: 'Admin-Seite entfernen',
    websiteAutoHint: 'Leer lassen, um automatisch die Public-Access-Webseite zu verwenden.',
    adminHint: 'Lege die Admin-Seite dieses Servers fest.'
  }
};

function copyFallback(value) {
  const area = document.createElement('textarea');
  area.value = value;
  area.setAttribute('readonly', '');
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  document.execCommand('copy');
  document.body.removeChild(area);
}

export default function ResourceAccessDetails({ resource, language = 'en', onResourceUpdate, mac = false, onOpenPublicAccess = null }) {
  const text = TEXT[language] || TEXT.en;
  const [credentials, setCredentials] = useState([]);
  const [revealed, setRevealed] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [editorOpen, setEditorOpen] = useState(false);
  const [linkSaving, setLinkSaving] = useState(false);
  const [websiteUrl, setWebsiteUrl] = useState(resource.manualPublicUrl || '');
  const [adminPageUrl, setAdminPageUrl] = useState(resource.adminUrl || '');
  const [managementPage, setManagementPage] = useState({ username: '', notes: '', fromAdmin: false });
  const [confirmDelete, setConfirmDelete] = useState(null);

  const canManageCredentials = resource.canManageCredentials === true;
  const canViewCredentials = resource.canViewCredentials !== false;
  const adminManaged = resource.adminManaged === true || resource.source === 'admin';
  const canManageServiceLinks = resource.canManagePublicPage === true;
  // 1.5.149: own servers show the list "Addresses" (Pangolin + own, star = Open) instead of one website field
  const showAddresses = !adminManaged && Array.isArray(resource.addresses);
  const addressesChanged = ({ addresses, openUrl }) => {
    onResourceUpdate?.({ ...resource, addresses, openUrl, publicUrl: openUrl, webUrl: openUrl });
  };
  const addressList = showAddresses ? (
    <ResourceAddresses resource={resource} language={language} canManage={canManageServiceLinks} onChanged={addressesChanged} onOpenPublicAccess={onOpenPublicAccess} mac={mac} />
  ) : null;

  const loadCredentials = useCallback(async () => {
    if (!canViewCredentials) {
      setCredentials([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const response = await userApi.getCredentials(resource.id);
      setCredentials(response.data?.credentials || []);
    } catch (err) {
      setError(getErrorMessage(err, text.loadFailed));
    } finally {
      setLoading(false);
    }
  }, [resource.id, canViewCredentials, text.loadFailed]);

  useEffect(() => {
    setCredentials([]);
    setRevealed({});
    setError('');
    setNotice('');
    setForm(EMPTY_FORM);
    setEditorOpen(false);
    setWebsiteUrl(resource.manualPublicUrl || '');
    setAdminPageUrl(resource.adminUrl || '');
    setManagementPage({ username: '', notes: '', fromAdmin: false });
    loadCredentials();
    if (canManageServiceLinks) {
      userApi.getManagementPage(resource.id)
        .then((response) => {
          const page = response.data?.managementPage || {};
          setManagementPage({ username: page.username || '', notes: page.notes || '', fromAdmin: !!page.fromAdmin });
          if (page.url) setAdminPageUrl(page.url);
        })
        .catch(() => {});
    }
  }, [resource.id, resource.manualPublicUrl, resource.publicUrl, resource.webUrl, resource.adminUrl, canManageServiceLinks, loadCredentials]);

  const copyText = async (value) => {
    const safe = String(value || '');
    if (!safe) return;
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(safe);
      else copyFallback(safe);
      setNotice(text.copied);
    } catch (_) {
      copyFallback(safe);
      setNotice(text.copied);
    }
  };

  const getSecret = async (credential) => {
    if (Object.prototype.hasOwnProperty.call(revealed, credential.id)) return revealed[credential.id];
    const response = await userApi.revealCredential(resource.id, credential.id);
    const secret = response.data?.secret || '';
    setRevealed((current) => ({ ...current, [credential.id]: secret }));
    return secret;
  };

  const toggleSecret = async (credential) => {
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
      setError(getErrorMessage(err, text.loadFailed));
    }
  };

  const copySecret = async (credential) => {
    setError('');
    try {
      const secret = await getSecret(credential);
      await copyText(secret);
    } catch (err) {
      setError(getErrorMessage(err, text.loadFailed));
    }
  };

  const editCredential = (credential) => {
    if (!credential.canManage) return;
    setForm({
      id: credential.id,
      label: credential.label || '',
      username: credential.username || '',
      secret: '',
      url: credential.url || '',
      notes: credential.notes || '',
      purpose: credential.purpose || 'general',
      useForSshConsole: !!credential.useForSshConsole,
      useForRdp: !!credential.useForRdp
    });
    setEditorOpen(true);
    setError('');
    setNotice('');
  };

  const resetForm = ({ close = false } = {}) => {
    setForm(EMPTY_FORM);
    if (close) setEditorOpen(false);
  };

  const openNewCredential = () => {
    setForm(EMPTY_FORM);
    setEditorOpen(true);
    setError('');
    setNotice('');
  };

  const saveCredential = async (event) => {
    event.preventDefault();
    if (!canManageCredentials) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const payload = {
        label: form.label,
        username: form.username,
        url: form.url,
        notes: form.notes,
        purpose: form.purpose,
        useForSshConsole: !!form.useForSshConsole,
        useForRdp: !!form.useForRdp
      };
      if (form.secret !== '') payload.secret = form.secret;
      if (form.id) await userApi.updateCredential(resource.id, form.id, payload);
      else await userApi.createCredential(resource.id, payload);
      resetForm({ close: true });
      setRevealed({});
      await loadCredentials();
      setNotice(text.saved);
    } catch (err) {
      setError(getErrorMessage(err, text.saveFailed));
    } finally {
      setSaving(false);
    }
  };

  const deleteCredential = async (credential) => {
    // 1.4.121: the desktop app confirms inline (no window.confirm)
    if (!credential.canManage || (!mac && !(await portalConfirm(text.deleteConfirm, { danger: true })))) return;
    setConfirmDelete(null);
    setError('');
    setNotice('');
    try {
      await userApi.deleteCredential(resource.id, credential.id);
      if (String(form.id) === String(credential.id)) resetForm({ close: true });
      setRevealed((current) => {
        const next = { ...current };
        delete next[credential.id];
        return next;
      });
      await loadCredentials();
      setNotice(text.deleted);
    } catch (err) {
      setError(getErrorMessage(err, text.deleteFailed));
    }
  };

  const refreshResource = async () => {
    try {
      const response = await userApi.getResourceDetails(resource.id);
      const nextResource = response.data?.resource;
      if (nextResource) onResourceUpdate?.(nextResource);
    } catch (_) {
      // The links are already saved; a later dashboard refresh will reconcile the resource.
    }
  };

  const saveServiceLinks = async (event) => {
    event.preventDefault();
    if (!canManageServiceLinks) return;
    setLinkSaving(true);
    setError('');
    setNotice('');
    try {
      const cleanWebsite = String(websiteUrl || '').trim();
      const cleanAdmin = String(adminPageUrl || '').trim();
      if (!showAddresses) {
        if (cleanWebsite) await userApi.saveManualPublicPage(resource.id, cleanWebsite);
        else await userApi.removeManualPublicPage(resource.id).catch((err) => {
          if (err.response?.status !== 404) throw err;
        });
      }
      if (!managementPage.fromAdmin) {
        if (cleanAdmin) {
          await userApi.saveManagementPage(resource.id, {
            url: cleanAdmin,
            username: managementPage.username || '',
            notes: managementPage.notes || ''
          });
        } else {
          await userApi.removeManagementPage(resource.id).catch((err) => {
            if (err.response?.status !== 404) throw err;
          });
        }
      }
      await refreshResource();
      setNotice(text.linksSaved);
    } catch (err) {
      setError(getErrorMessage(err, text.linksFailed));
    } finally {
      setLinkSaving(false);
    }
  };

  const removeWebsiteLink = async () => {
    if (!canManageServiceLinks) return;
    setLinkSaving(true);
    setError('');
    setNotice('');
    try {
      await userApi.removeManualPublicPage(resource.id);
      setWebsiteUrl('');
      await refreshResource();
      setNotice(text.linksRemoved);
    } catch (err) {
      setError(getErrorMessage(err, text.linksFailed));
    } finally {
      setLinkSaving(false);
    }
  };

  const removeAdminLink = async () => {
    if (!canManageServiceLinks || managementPage.fromAdmin) return;
    setLinkSaving(true);
    setError('');
    setNotice('');
    try {
      await userApi.removeManagementPage(resource.id);
      setAdminPageUrl('');
      await refreshResource();
      setNotice(text.linksRemoved);
    } catch (err) {
      setError(getErrorMessage(err, text.linksFailed));
    } finally {
      setLinkSaving(false);
    }
  };

  const serviceIp = resource.manualIp || resource.primaryIp || resource.detectedIp || resource.ip || '';
  const publicUrl = canManageServiceLinks ? (websiteUrl || resource.publicUrl || resource.webUrl || '') : (resource.publicUrl || resource.webUrl || '');
  const adminUrl = canManageServiceLinks ? (adminPageUrl || resource.adminUrl || '') : (resource.adminUrl || '');

  const connTitle = language === 'de' ? 'Verbindung' : 'Connection';

  if (mac) {
    const set = (key, value) => setForm((current) => ({ ...current, [key]: value }));
    const credentialEditor = canManageCredentials && editorOpen ? (
      <form className="mac-cred-editor" onSubmit={saveCredential}>
        {form.id ? null : <h2 className="mac-section-title">{text.addTitle}</h2>}
        <dl className="mac-list mac-form-list">
          <div><dt>{text.label}</dt><dd><input className="mac-input" value={form.label} onChange={(event) => set('label', event.target.value)} required autoFocus /></dd></div>
          <div><dt>{text.username}</dt><dd><input className="mac-input" value={form.username} onChange={(event) => set('username', event.target.value)} autoComplete="off" /></dd></div>
          <div><dt>{text.password}{form.id ? <small>{text.passwordHint}</small> : null}</dt><dd><input className="mac-input" type="password" value={form.secret} onChange={(event) => set('secret', event.target.value)} autoComplete="new-password" /></dd></div>
          <div><dt>{text.url}</dt><dd><input className="mac-input" value={form.url} onChange={(event) => set('url', event.target.value)} placeholder="https://" /></dd></div>
          {form.purpose !== 'management' ? (
            <div className="mac-toggle-row"><dt><span>{text.sshChoice}</span><small>{text.sshChoiceHint}</small></dt><dd><button type="button" role="switch" aria-checked={!!form.useForSshConsole} aria-label={text.sshChoice} className={`toggle-clean ${form.useForSshConsole ? 'active' : ''}`} onClick={() => set('useForSshConsole', !form.useForSshConsole)}><span /></button></dd></div>
          ) : null}
          {form.purpose !== 'management' && resource?.type === 'qemu' ? (
            <div className="mac-toggle-row"><dt><span>{text.rdpChoice}</span><small>{text.rdpChoiceHint}</small></dt><dd><button type="button" role="switch" aria-checked={!!form.useForRdp} aria-label={text.rdpChoice} className={`toggle-clean ${form.useForRdp ? 'active' : ''}`} onClick={() => set('useForRdp', !form.useForRdp)}><span /></button></dd></div>
          ) : null}
        </dl>
        <div className="mac-list mac-textarea-card"><textarea rows="3" value={form.notes} onChange={(event) => set('notes', event.target.value)} placeholder={text.notes} /></div>
        <div className="mac-actions-right">
          <button type="button" className="btn-secondary" onClick={() => resetForm({ close: true })}>{text.cancel}</button>
          <button type="submit" className="btn-primary" disabled={saving}>{saving ? text.saving : form.id ? text.save : text.add}</button>
        </div>
      </form>
    ) : null;

    return (
      <div className="mac-access">
        {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
        {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

        {addressList}
        <h2 className="mac-section-title">{connTitle}</h2>
        <dl className="mac-list">
          {showAddresses ? null : <div><dt>{text.website}</dt><dd>{publicUrl ? <a href={publicUrl} target="_blank" rel="noreferrer">{text.open} ↗</a> : '—'}</dd></div>}
          <div><dt>{text.admin}</dt><dd>{adminUrl ? <a href={adminUrl} target="_blank" rel="noreferrer">{text.open} ↗</a> : '—'}</dd></div>
          <div><dt>{text.ip}</dt><dd className="mac-copy-cell">{serviceIp || '—'}{serviceIp ? <button type="button" className="mac-icon-btn" title={text.copied} aria-label="Copy" onClick={() => copyText(serviceIp)}><CopyIcon size={13} /></button> : null}</dd></div>
          <div><dt>{text.ssh}</dt><dd className="mac-copy-cell">{serviceIp ? `${serviceIp}:${resource.sshPort || 22}` : '—'}{serviceIp ? <button type="button" className="mac-icon-btn" aria-label="Copy" onClick={() => copyText(`${serviceIp}:${resource.sshPort || 22}`)}><CopyIcon size={13} /></button> : null}</dd></div>
        </dl>

        {canManageServiceLinks ? (
          <form onSubmit={saveServiceLinks} className="mac-access-links">
            <h2 className="mac-section-title">{text.linksTitle}</h2>
            <dl className="mac-list mac-form-list">
              {showAddresses ? null : (
              <div>
                <dt>{text.websiteUrl}<small>{text.websiteAutoHint}</small></dt>
                <dd><input className="mac-input" type="url" value={websiteUrl} onChange={(event) => setWebsiteUrl(event.target.value)} placeholder="https://" />{websiteUrl ? <button type="button" className="mac-icon-btn danger" title={text.removeWebsite} aria-label={text.removeWebsite} onClick={removeWebsiteLink} disabled={linkSaving}><TrashIcon size={14} /></button> : null}</dd>
              </div>
              )}
              <div>
                <dt>{text.adminUrl}{managementPage.fromAdmin ? <small>{text.readOnly}</small> : null}</dt>
                <dd><input className="mac-input" type="url" value={adminPageUrl} onChange={(event) => setAdminPageUrl(event.target.value)} placeholder="https://" disabled={managementPage.fromAdmin} />{adminPageUrl && !managementPage.fromAdmin ? <button type="button" className="mac-icon-btn danger" title={text.removeAdmin} aria-label={text.removeAdmin} onClick={removeAdminLink} disabled={linkSaving}><TrashIcon size={14} /></button> : null}</dd>
              </div>
            </dl>
            <div className="mac-actions-right"><button type="submit" className="btn-primary" disabled={linkSaving}>{linkSaving ? text.saving : text.saveLinks}</button></div>
          </form>
        ) : null}

        <div className="mac-section-head">
          <h2 className="mac-section-title">{text.credentials}{credentials.length ? <em className="mac-count">{credentials.length}</em> : null}</h2>
          {canManageCredentials && !editorOpen ? <button type="button" className="mac-tool" onClick={openNewCredential}>+ {text.add}</button> : null}
        </div>
        {adminManaged && !canManageCredentials ? <p className="mac-note">{text.readOnly}</p> : null}
        {resource.personalCredentials && canManageCredentials ? <p className="mac-note">{text.personalHint}</p> : null}
        {!canViewCredentials ? <p className="mac-note">{text.roleNoCredentials}</p> : null}
        {/* 1.4.124: a new entry opens on top; editing replaces the entry in place */}
        {editorOpen && !form.id ? credentialEditor : null}
        {canViewCredentials ? (
          <>
            {loading ? <p className="mac-note">…</p> : null}
            {!loading && !credentials.length && !editorOpen ? <div className="mac-list"><div className="mac-log-empty">{text.noCredentials}</div></div> : null}
            {credentials.map((credential) => {
              const secretVisible = Object.prototype.hasOwnProperty.call(revealed, credential.id);
              const asking = String(confirmDelete) === String(credential.id);
              if (editorOpen && form.id && String(form.id) === String(credential.id)) return <React.Fragment key={credential.id}>{credentialEditor}</React.Fragment>;
              return (
                <div className="mac-list mac-cred" key={credential.id}>
                  <div className="mac-cred-head">
                    <div className="mac-cred-title">
                      <strong>{credential.label}</strong>
                      <small>{credential.fromAdmin ? text.provided : credential.personal ? text.personalOnly : text.userProvided}</small>
                    </div>
                    <div className="mac-cred-tags">
                      {credential.useForSshConsole ? <span className="mac-pill done">{text.sshLogin}</span> : null}
                      {credential.useForRdp ? <span className="mac-pill done">{text.rdpLogin}</span> : null}
                      {credential.canManage && !asking ? <button type="button" className="mac-icon-btn" title={text.edit} aria-label={text.edit} onClick={() => editCredential(credential)}><EditIcon size={14} /></button> : null}
                      {credential.canManage && !asking ? <button type="button" className="mac-icon-btn danger" title={text.remove} aria-label={text.remove} onClick={() => setConfirmDelete(credential.id)}><TrashIcon size={14} /></button> : null}
                    </div>
                  </div>
                  {asking ? (
                    <div className="mac-danger-confirm">
                      <p>{text.deleteConfirm}</p>
                      <div className="mac-danger-actions">
                        <button type="button" className="btn-secondary" onClick={() => setConfirmDelete(null)}>{text.cancel}</button>
                        <button type="button" className="btn-danger" onClick={() => deleteCredential(credential)}>{text.remove}</button>
                      </div>
                    </div>
                  ) : null}
                  <div>
                    <dt>{text.username}</dt>
                    <dd className="mac-copy-cell">{credential.username || '—'}{credential.username ? <button type="button" className="mac-icon-btn" title={text.copyUsername} aria-label={text.copyUsername} onClick={() => copyText(credential.username)}><CopyIcon size={13} /></button> : null}</dd>
                  </div>
                  <div>
                    <dt>{text.password}</dt>
                    <dd className="mac-copy-cell">
                      <code className="mac-cred-secret">{secretVisible ? (revealed[credential.id] || '—') : '••••••••'}</code>
                      <button type="button" className="mac-icon-btn" title={secretVisible ? text.hide : text.reveal} aria-label={secretVisible ? text.hide : text.reveal} onClick={() => toggleSecret(credential)}>{secretVisible ? <EyeOffIcon size={14} /> : <EyeIcon size={14} />}</button>
                      <button type="button" className="mac-icon-btn" title={text.copyPassword} aria-label={text.copyPassword} onClick={() => copySecret(credential)}><CopyIcon size={13} /></button>
                    </dd>
                  </div>
                  {credential.url ? <div><dt>URL</dt><dd>{safeHttpUrl(credential.url) ? <a href={safeHttpUrl(credential.url)} target="_blank" rel="noopener noreferrer">{credential.url}</a> : <span>{credential.url}</span>}</dd></div> : null}
                  {credential.notes ? <div className="mac-cred-notes"><p>{credential.notes}</p></div> : null}
                </div>
              );
            })}
          </>
        ) : null}
      </div>
    );
  }

  return (
    <div className="svc-access">
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

      {addressList}

      {/* 1 — how to reach the service */}
      <DetailPanel title={connTitle}>
        <dl className="svc-facts">
          {showAddresses ? null : <div><dt>{text.website}</dt><dd>{publicUrl ? <a href={publicUrl} target="_blank" rel="noreferrer">{text.open} ↗</a> : '—'}</dd></div>}
          <div><dt>{text.admin}</dt><dd>{adminUrl ? <a href={adminUrl} target="_blank" rel="noreferrer">{text.open} ↗</a> : '—'}</dd></div>
          <div><dt>{text.ip}</dt><dd>{serviceIp || '—'}</dd></div>
          <div><dt>{text.ssh}</dt><dd>{serviceIp ? `${serviceIp}:${resource.sshPort || 22}` : '—'}</dd></div>
        </dl>
      </DetailPanel>

      {/* 2 — links shown for this service */}
      {canManageServiceLinks ? (
        <DetailPanel title={showAddresses ? text.adminUrl : text.linksTitle} hint={showAddresses ? text.adminHint : text.linksHint}>
          <form className="svc-flat-form" onSubmit={saveServiceLinks}>
            <div className="svc-flat-grid">
              {showAddresses ? null : (
              <label>
                <span>{text.websiteUrl}</span>
                <input type="url" value={websiteUrl} onChange={(event) => setWebsiteUrl(event.target.value)} placeholder="https://" />
                <small>{text.websiteAutoHint}</small>
                {websiteUrl ? <button type="button" className="resource-link-remove" onClick={removeWebsiteLink} disabled={linkSaving}>{text.removeWebsite}</button> : null}
              </label>
              )}
              <label>
                <span>{text.adminUrl}</span>
                <input type="url" value={adminPageUrl} onChange={(event) => setAdminPageUrl(event.target.value)} placeholder="https://" disabled={managementPage.fromAdmin} />
                {adminPageUrl && !managementPage.fromAdmin ? <button type="button" className="resource-link-remove" onClick={removeAdminLink} disabled={linkSaving}>{text.removeAdmin}</button> : null}
              </label>
            </div>
            {managementPage.fromAdmin ? <p className="svc-muted">{text.readOnly}</p> : null}
            <div className="svc-panel-actions">
              <button type="submit" className="btn-primary" disabled={linkSaving}>{linkSaving ? text.saving : text.saveLinks}</button>
            </div>
          </form>
        </DetailPanel>
      ) : null}

      {/* 3 — credentials */}
      {/* 1.5.27: the hint sits under the heading like on the other sections, the panel only holds the entries */}
      <DetailPanel
        title={text.credentials}
        hint={canViewCredentials ? (adminManaged && !canManageCredentials ? text.readOnly : resource.personalCredentials && canManageCredentials ? text.personalHint : undefined) : undefined}
        action={canManageCredentials && !editorOpen ? <button type="button" className="btn-secondary" onClick={openNewCredential}>+ {text.add}</button> : null}
      >
        {!canViewCredentials ? <p className="svc-muted">{text.roleNoCredentials}</p> : null}
        {canViewCredentials ? (
          <div className="svc-credential-list">
            {loading ? <span className="svc-muted">…</span> : null}
            {!loading && !credentials.length ? <span className="svc-muted">{text.noCredentials}</span> : null}
            {credentials.map((credential) => {
              const secretVisible = Object.prototype.hasOwnProperty.call(revealed, credential.id);
              return (
                <article className="svc-credential" key={credential.id}>
                  <div className="svc-credential-main">
                    <div className="svc-credential-title">
                      <strong>{credential.label}</strong>
                      {credential.useForSshConsole ? <span className="status-badge success">{text.sshLogin}</span> : null}
                      {credential.useForRdp ? <span className="status-badge success">{text.rdpLogin}</span> : null}
                      <small>{credential.fromAdmin ? text.provided : credential.personal ? text.personalOnly : text.userProvided}</small>
                    </div>
                    <dl className="svc-credential-values">
                      <div><dt>{text.username}</dt><dd>{credential.username || '—'}</dd></div>
                      <div><dt>{text.password}</dt><dd><code>{secretVisible ? (revealed[credential.id] || '—') : '••••••••'}</code></dd></div>
                    </dl>
                    {credential.url ? (safeHttpUrl(credential.url) ? <a className="svc-credential-url" href={safeHttpUrl(credential.url)} target="_blank" rel="noopener noreferrer">{credential.url}</a> : <span className="svc-credential-url">{credential.url}</span>) : null}
                    {credential.notes ? <p className="svc-muted">{credential.notes}</p> : null}
                  </div>
                  <div className="svc-credential-actions">
                    <button type="button" className="btn-secondary btn-small" onClick={() => toggleSecret(credential)}>{secretVisible ? text.hide : text.reveal}</button>
                    {credential.username ? <button type="button" className="btn-secondary btn-small" onClick={() => copyText(credential.username)}><CopyIcon size={14} />{text.copyUsername}</button> : null}
                    <button type="button" className="btn-secondary btn-small" onClick={() => copySecret(credential)}><CopyIcon size={14} />{text.copyPassword}</button>
                    {credential.canManage ? <button type="button" className="btn-secondary btn-small" onClick={() => editCredential(credential)}>{text.edit}</button> : null}
                    {credential.canManage ? <button type="button" className="btn-danger btn-small" onClick={() => deleteCredential(credential)}>{text.remove}</button> : null}
                  </div>
                </article>
              );
            })}
          </div>
        ) : null}

        {canManageCredentials && editorOpen ? (
          <Modal title={form.id ? text.editTitle : text.addTitle} onClose={() => resetForm({ close: true })} className="credential-modal">
          <form className="svc-flat-form svc-credential-editor credential-modal-form" onSubmit={saveCredential}>
            <div className="svc-flat-grid">
              <label><span>{text.label}</span><input value={form.label} onChange={(event) => setForm((current) => ({ ...current, label: event.target.value }))} required /></label>
              <label><span>{text.username}</span><input value={form.username} onChange={(event) => setForm((current) => ({ ...current, username: event.target.value }))} autoComplete="off" /></label>
              <label><span>{text.password}</span><input type="password" value={form.secret} onChange={(event) => setForm((current) => ({ ...current, secret: event.target.value }))} placeholder={form.id ? text.passwordHint : ''} autoComplete="new-password" /></label>
              <label><span>{text.url}</span><input value={form.url} onChange={(event) => setForm((current) => ({ ...current, url: event.target.value }))} placeholder="https://" /></label>
              <label className="span-full"><span>{text.notes}</span><textarea rows="3" value={form.notes} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} /></label>
              {form.purpose !== 'management' ? (
                <div className="cluster-toggle-card credential-ssh-toggle span-full">
                  <div><strong>{text.sshChoice}</strong><span>{text.sshChoiceHint}</span></div>
                  <button type="button" className={`toggle-clean ${form.useForSshConsole ? 'active' : ''}`} onClick={() => setForm((current) => ({ ...current, useForSshConsole: !current.useForSshConsole }))} aria-pressed={!!form.useForSshConsole} aria-label={text.sshChoice}><span /></button>
                </div>
              ) : null}
              {form.purpose !== 'management' && resource?.type === 'qemu' ? (
                <div className="cluster-toggle-card credential-ssh-toggle span-full">
                  <div><strong>{text.rdpChoice}</strong><span>{text.rdpChoiceHint}</span></div>
                  <button type="button" className={`toggle-clean ${form.useForRdp ? 'active' : ''}`} onClick={() => setForm((current) => ({ ...current, useForRdp: !current.useForRdp }))} aria-pressed={!!form.useForRdp} aria-label={text.rdpChoice}><span /></button>
                </div>
              ) : null}
            </div>
            <div className="svc-panel-actions">
              <button type="button" className="btn-secondary" onClick={() => resetForm({ close: true })}>{text.cancel}</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? text.saving : form.id ? text.save : text.add}</button>
            </div>
          </form>
          </Modal>
        ) : null}
      </DetailPanel>
    </div>
  );
}
