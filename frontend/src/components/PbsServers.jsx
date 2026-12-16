import React, { useEffect, useState } from 'react';
import { adminApi, getErrorMessage } from '../services/api';
import { EditIcon, PlusIcon, TrashIcon } from './Icons';
import { EmptyState, InlineNotice, SectionCard } from './UiBits';
import DangerConfirm from './DangerConfirm';

// 1.5.102: connections to Proxmox Backup Servers (address, API token, optional certificate fingerprint).
// The secret is stored encrypted and never shown again; leaving it empty when editing keeps it.
const EMPTY = { name: '', url: '', tokenId: '', secret: '', fingerprint: '' };

export default function PbsServers({ language = 'en', onChanged }) {
  const de = language === 'de';
  const [servers, setServers] = useState(null);
  const [form, setForm] = useState(null); // { id?, ...fields }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [testResult, setTestResult] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(null);

  const load = async () => {
    try { setServers((await adminApi.pbsServers()).data?.servers || []); }
    catch (err) { setError(getErrorMessage(err, de ? 'Die Backup Server konnten nicht geladen werden.' : 'The Backup Servers could not be loaded.')); setServers([]); }
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const field = (key) => ({ value: form?.[key] || '', onChange: (event) => { setTestResult(null); setForm((current) => ({ ...current, [key]: event.target.value })); } });
  const run = async (task, success) => {
    setBusy(true); setError(''); setNotice('');
    try { const result = await task(); if (success) setNotice(success); return result; }
    catch (err) { setError(getErrorMessage(err, de ? 'Die Aktion ist fehlgeschlagen.' : 'The action failed.')); return null; }
    finally { setBusy(false); }
  };
  const test = async () => {
    const response = await run(() => adminApi.pbsTest({ ...form }));
    if (response) setTestResult(response.data);
  };
  const save = async (event) => {
    event.preventDefault();
    const response = await run(() => adminApi.pbsSave(form, form.id), de ? 'Der Backup Server wurde gespeichert.' : 'The Backup Server was saved.');
    if (response) { setForm(null); setTestResult(null); await load(); onChanged?.(); }
  };
  const remove = async (server) => {
    const response = await run(() => adminApi.pbsDelete(server.id), de ? 'Die Verbindung wurde entfernt.' : 'The connection was removed.');
    setConfirmDelete(null);
    if (response) { await load(); onChanged?.(); }
  };

  return (
    <SectionCard
      title={de ? 'Verbindungen' : 'Connections'}
      subtitle={de ? 'Proxmox Backup Server mit API-Token. Der Token braucht auf dem Datastore mindestens die Rolle DatastoreAudit, zum Löschen, Schützen und Aufräumen DatastoreAdmin.' : 'Proxmox Backup Servers with an API token. On the datastore the token needs at least the role DatastoreAudit, for deleting, protecting and pruning DatastoreAdmin.'}
      action={form ? null : <button type="button" className="btn-secondary" onClick={() => { setForm({ ...EMPTY }); setTestResult(null); }}><PlusIcon size={15} />{de ? 'Backup Server hinzufügen' : 'Add Backup Server'}</button>}
    >
      {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
      {form ? (
        <form className="bc-form" onSubmit={save}>
          <div className="bc-form-grid">
            <label className="form-group"><span>{de ? 'Name' : 'Name'}</span><input {...field('name')} placeholder="pbs-01" maxLength={60} /></label>
            <label className="form-group"><span>{de ? 'Adresse' : 'Address'}</span><input {...field('url')} placeholder="https://pbs.example.lan:8007" required /></label>
            <label className="form-group"><span>{de ? 'Token-ID' : 'Token ID'}</span><input {...field('tokenId')} placeholder="backup@pbs!upc" required autoComplete="off" spellCheck={false} /></label>
            <label className="form-group"><span>{de ? 'Secret' : 'Secret'}</span><input {...field('secret')} type="password" placeholder={form.id ? (de ? 'Leer lassen, um es zu behalten' : 'Leave empty to keep it') : 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'} required={!form.id} autoComplete="new-password" /></label>
            <label className="form-group span-full"><span>{de ? 'Fingerprint (optional)' : 'Fingerprint (optional)'}</span><input {...field('fingerprint')} placeholder="AA:BB:CC:…" spellCheck={false} /><small>{de ? 'Mit Fingerprint wird genau dieses Zertifikat erwartet. Ohne wird ein selbst signiertes Zertifikat angenommen.' : 'With a fingerprint exactly this certificate is expected. Without one a self-signed certificate is accepted.'}</small></label>
            {/* 1.5.112: how to create the token, in the shell of the Backup Server (like the Proxmox token in the setup) */}
            <div className="span-full bc-token-help">
              <strong>{de ? 'Token anlegen' : 'Create the token'}</strong>
              <p>{de ? <>In der Shell des Backup Servers. Ersetze <code>store1</code> durch den Namen deines Datastores. Der Benutzer und der Token brauchen beide die Rolle, denn der Token hat nie mehr Rechte als sein Benutzer.</> : <>In the shell of the Backup Server. Replace <code>store1</code> with the name of your datastore. The user and the token both need the role, as a token never has more rights than its user.</>}</p>
              <pre className="nx-code">proxmox-backup-manager user create backup@pbs</pre>
              <pre className="nx-code">proxmox-backup-manager user generate-token backup@pbs upc</pre>
              <pre className="nx-code">proxmox-backup-manager acl update /datastore/store1 DatastoreAdmin --auth-id backup@pbs</pre>
              <pre className="nx-code">proxmox-backup-manager acl update /datastore/store1 DatastoreAdmin --auth-id 'backup@pbs!upc'</pre>
              <p>{de ? <>Token-ID ist dann <code>backup@pbs!upc</code>, das Secret zeigt der zweite Befehl nur einmal. Nur lesen reicht? Dann <code>DatastoreAudit</code> statt <code>DatastoreAdmin</code>. Den Fingerprint zeigt:</> : <>The token ID is then <code>backup@pbs!upc</code>; the second command shows the secret only once. Read only is enough? Use <code>DatastoreAudit</code> instead of <code>DatastoreAdmin</code>. The fingerprint comes from:</>}</p>
              <pre className="nx-code">proxmox-backup-manager cert info | grep Fingerprint</pre>
            </div>
          </div>
          {testResult ? <InlineNotice tone="success">{de ? `Verbunden: Proxmox Backup Server ${testResult.version}, Datastores: ${testResult.datastores.join(', ') || 'keine'}.` : `Connected: Proxmox Backup Server ${testResult.version}, datastores: ${testResult.datastores.join(', ') || 'none'}.`}</InlineNotice> : null}
          <div className="form-actions">
            <button type="button" className="btn-secondary" onClick={() => { setForm(null); setTestResult(null); }} disabled={busy}>{de ? 'Abbrechen' : 'Cancel'}</button>
            <button type="button" className="btn-secondary" onClick={test} disabled={busy || !form.url || !form.tokenId}>{de ? 'Verbindung testen' : 'Test connection'}</button>
            <button type="submit" className="btn-primary" disabled={busy}>{busy ? (de ? 'Speichert…' : 'Saving…') : (de ? 'Speichern' : 'Save')}</button>
          </div>
        </form>
      ) : null}
      {servers === null ? null : servers.length ? (
        <div className="bc-list">
          {servers.map((server) => (
            <div className="bc-row" key={server.id}>
              <div className="bc-row-main bc-server-row">
                <div className="patch-row-name"><strong>{server.name}</strong><span>{server.url}</span></div>
                <div className="patch-row-name"><span>{de ? 'Token' : 'Token'}</span><strong className="bc-mono">{server.tokenId}</strong></div>
                <div className="patch-row-name"><span>{de ? 'Zertifikat' : 'Certificate'}</span><strong className="bc-mono">{server.fingerprint ? `${server.fingerprint.slice(0, 23)}…` : (de ? 'nicht festgelegt' : 'not pinned')}</strong></div>
                <div className="patch-row-actions">
                  <button type="button" className="btn-secondary" onClick={() => { setForm({ id: server.id, name: server.name, url: server.url, tokenId: server.tokenId, secret: '', fingerprint: server.fingerprint }); setTestResult(null); }} disabled={busy}><EditIcon size={14} />{de ? 'Bearbeiten' : 'Edit'}</button>
                  <button type="button" className="btn-secondary" onClick={() => setConfirmDelete(server)} disabled={busy} aria-label={de ? 'Entfernen' : 'Remove'}><TrashIcon size={14} /></button>
                </div>
              </div>
              {confirmDelete?.id === server.id ? (
                <DangerConfirm language={language} busy={busy} title={de ? `Verbindung zu ${server.name} entfernen?` : `Remove the connection to ${server.name}?`}
                  text={de ? 'Die Backups auf dem Server bleiben erhalten. Ein Speicher im Cluster, der auf ihn zeigt, bleibt ebenfalls bestehen.' : 'The backups on the server stay. A cluster storage that points to it stays as well.'}
                  confirmLabel={de ? 'Entfernen' : 'Remove'} onCancel={() => setConfirmDelete(null)} onConfirm={() => remove(server)} />
              ) : null}
            </div>
          ))}
        </div>
      ) : (form ? null : <EmptyState title={de ? 'Noch kein Backup Server' : 'No Backup Server yet'} text={de ? 'Füge einen Proxmox Backup Server mit API-Token hinzu.' : 'Add a Proxmox Backup Server with an API token.'} />)}
    </SectionCard>
  );
}
