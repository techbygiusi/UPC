import React, { useEffect, useState } from 'react';
import { adminApi, getErrorMessage } from '../services/api';
import { EditIcon, PlusIcon } from './Icons';
import { EmptyState, InlineNotice, SectionCard } from './UiBits';
import DangerConfirm from './DangerConfirm';
import TrashButton from './TrashButton';

// 1.5.102: connections to Proxmox Backup Servers (address, API token, optional certificate fingerprint).
// The secret is stored encrypted and never shown again; leaving it empty when editing keeps it.
const EMPTY = { name: '', url: '', tokenId: '', secret: '', fingerprint: '' };

// 1.5.114: user name and datastore are typed once; every command below uses them right away.
// A name without a realm gets @pbs. Only characters PBS allows are kept, so a command stays harmless.
const cleanUser = (value) => {
  const text = String(value || '').trim().replace(/[^A-Za-z0-9._@-]/g, '');
  if (!text) return 'backup@pbs';
  return text.includes('@') ? text : `${text}@pbs`;
};
const cleanStore = (value) => String(value || '').trim().replace(/[^A-Za-z0-9._-]/g, '') || 'store1';

function TokenHelp({ de, onUseTokenId, folded = false }) {
  // 1.5.149: once a Backup Server is set up the commands are folded; they can be opened again
  const [open, setOpen] = useState(!folded);
  const [user, setUser] = useState('backup');
  const [store, setStore] = useState('store1');
  const auth = cleanUser(user);
  const datastore = cleanStore(store);
  const tokenId = `${auth}!upc`;
  const commands = [
    `proxmox-backup-manager user create ${auth}`,
    `proxmox-backup-manager user generate-token ${auth} upc`,
    `proxmox-backup-manager acl update /datastore/${datastore} DatastoreAdmin --auth-id ${auth}`,
    `proxmox-backup-manager acl update /datastore/${datastore} DatastoreAdmin --auth-id '${tokenId}'`
  ];
  // 1.5.116: PBS checks Sys.Audit on / itself for the APT API; /system/updates is no valid ACL path.
  // propagate false: the role only applies to / and gives no read access to datastores or other paths.
  const updates = [
    `proxmox-backup-manager acl update / Audit --auth-id ${auth} --propagate false`,
    `proxmox-backup-manager acl update / Audit --auth-id '${tokenId}' --propagate false`
  ];
  return (
    <div className={`span-full bc-token-help ${open ? '' : 'is-folded'}`.trim()}>
      <div className="bc-token-help-head">
        <strong>{de ? 'Token anlegen' : 'Create the token'}</strong>
        <button type="button" className="btn-secondary btn-small" aria-expanded={open} onClick={() => setOpen((value) => !value)}>{open ? (de ? 'Befehle ausblenden' : 'Hide commands') : (de ? 'Befehle anzeigen' : 'Show commands')}</button>
      </div>
      {open ? <>
      <p>{de ? 'In der Shell des Backup Servers. Trage Benutzer und Datastore ein, die Befehle passen sich sofort an. Ein Klick auf einen Befehl kopiert ihn. Benutzer und Token brauchen beide die Rolle, denn ein Token hat nie mehr Rechte als sein Benutzer.' : 'In the shell of the Backup Server. Enter the user and the datastore, the commands follow right away. Click a command to copy it. The user and the token both need the role, as a token never has more rights than its user.'}</p>
      <div className="bc-token-fields">
        <label className="form-group"><span>{de ? 'Benutzer' : 'User name'}</span><input value={user} onChange={(event) => setUser(event.target.value)} placeholder="backup" maxLength={64} spellCheck={false} autoComplete="off" /><small>{de ? `Wird zu ${auth}` : `Becomes ${auth}`}</small></label>
        <label className="form-group"><span>Datastore</span><input value={store} onChange={(event) => setStore(event.target.value)} placeholder="store1" maxLength={64} spellCheck={false} autoComplete="off" /><small>{de ? 'Name wie in der Oberfläche des Backup Servers' : 'Name as shown in the Backup Server'}</small></label>
      </div>
      {commands.map((command) => <pre key={command} className="nx-code">{command}</pre>)}
      <p>{de ? <>Die Token-ID ist dann <code>{tokenId}</code>, das Secret zeigt der zweite Befehl nur einmal. Nur lesen reicht? Dann <code>DatastoreAudit</code> statt <code>DatastoreAdmin</code>.</> : <>The token ID is then <code>{tokenId}</code>; the second command shows the secret only once. Read only is enough? Use <code>DatastoreAudit</code> instead of <code>DatastoreAdmin</code>.</>}</p>
      <div className="bc-token-use"><button type="button" className="btn-secondary" onClick={() => onUseTokenId(tokenId)}>{de ? 'Als Token-ID eintragen' : 'Use as token ID'}</button></div>
      <p>{de ? 'Damit UPC unter Updates die ausstehenden Updates dieses Servers zeigt (optional). Die Rolle Audit gilt nur für / selbst und gibt keinen Zugriff auf andere Datastores:' : 'So UPC shows the pending updates of this server under Updates (optional). The role Audit only applies to / itself and gives no access to other datastores:'}</p>
      {updates.map((command) => <pre key={command} className="nx-code">{command}</pre>)}
      <p>{de ? 'Den Fingerprint zeigt:' : 'The fingerprint comes from:'}</p>
      <pre className="nx-code">proxmox-backup-manager cert info | grep Fingerprint</pre>
      </> : null}
    </div>
  );
}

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

  // 1.5.158: the server being edited is shown in the form above, not a second time in the list
  const listed = (servers || []).filter((server) => server.id !== form?.id);

  return (
    <SectionCard
      title={de ? 'Verbindungen' : 'Connections'}
      subtitle={de ? 'Proxmox Backup Server mit API-Token. Der Token braucht auf dem Datastore mindestens die Rolle DatastoreAudit, zum Löschen, Schützen und Aufräumen DatastoreAdmin.' : 'Proxmox Backup Servers with an API token. On the datastore the token needs at least the role DatastoreAudit, for deleting, protecting and pruning DatastoreAdmin.'}
      action={form ? null : <button type="button" className="btn-secondary" onClick={() => { setForm({ ...EMPTY }); setTestResult(null); }}><PlusIcon size={15} />{de ? 'Backup Server hinzufügen' : 'Add Backup Server'}</button>}
    >
      {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
      {form ? (
        <form className="bc-form pbs-server-form" onSubmit={save}>
          <div className="bc-form-grid">
            <label className="form-group"><span>{de ? 'Name' : 'Name'}</span><input {...field('name')} placeholder="pbs-01" maxLength={60} /></label>
            <label className="form-group"><span>{de ? 'Adresse' : 'Address'}</span><input {...field('url')} placeholder="https://pbs.example.lan:8007" required /></label>
            <label className="form-group"><span>{de ? 'Token-ID' : 'Token ID'}</span><input {...field('tokenId')} placeholder="backup@pbs!upc" required autoComplete="off" spellCheck={false} /></label>
            <label className="form-group"><span>{de ? 'Secret' : 'Secret'}</span><input {...field('secret')} type="password" placeholder={form.id ? (de ? 'Leer lassen, um es zu behalten' : 'Leave empty to keep it') : 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx'} required={!form.id} autoComplete="new-password" /></label>
            <label className="form-group span-full"><span>{de ? 'Fingerprint (optional)' : 'Fingerprint (optional)'}</span><input {...field('fingerprint')} placeholder="AA:BB:CC:…" spellCheck={false} /><small>{de ? 'Mit Fingerprint wird genau dieses Zertifikat erwartet. Ohne wird ein selbst signiertes Zertifikat angenommen.' : 'With a fingerprint exactly this certificate is expected. Without one a self-signed certificate is accepted.'}</small></label>
            {/* 1.5.112: how to create the token; 1.5.114: user and datastore as fields, the commands follow live */}
            <TokenHelp de={de} folded={!!form.id || (servers || []).length > 0} onUseTokenId={(tokenId) => { setTestResult(null); setForm((current) => ({ ...current, tokenId })); }} />
          </div>
          {testResult ? <InlineNotice tone="success">{de ? `Verbunden: Proxmox Backup Server ${testResult.version}, Datastores: ${testResult.datastores.join(', ') || 'keine'}.` : `Connected: Proxmox Backup Server ${testResult.version}, datastores: ${testResult.datastores.join(', ') || 'none'}.`}</InlineNotice> : null}
          <div className="form-actions">
            <button type="button" className="btn-secondary" onClick={() => { setForm(null); setTestResult(null); }} disabled={busy}>{de ? 'Abbrechen' : 'Cancel'}</button>
            <button type="button" className="btn-secondary" onClick={test} disabled={busy || !form.url || !form.tokenId}>{de ? 'Verbindung testen' : 'Test connection'}</button>
            <button type="submit" className="btn-primary" disabled={busy}>{busy ? (de ? 'Speichert…' : 'Saving…') : (de ? 'Speichern' : 'Save')}</button>
          </div>
        </form>
      ) : null}
      {servers === null ? null : listed.length ? (
        <div className="bc-list pbs-server-list admin-service-list">
          {listed.map((server) => (
            <div className="bc-row" key={server.id}>
              <div className="bc-row-main bc-server-row">
                <div className="patch-row-name"><strong>{server.name}</strong><span>{server.url}</span></div>
                <div className="patch-row-name"><span>{de ? 'Token' : 'Token'}</span><strong className="bc-mono">{server.tokenId}</strong></div>
                <div className="patch-row-name"><span>{de ? 'Zertifikat' : 'Certificate'}</span><strong className="bc-mono">{server.fingerprint ? `${server.fingerprint.slice(0, 23)}…` : (de ? 'nicht festgelegt' : 'not pinned')}</strong></div>
                <div className="patch-row-actions">
                  <button type="button" className="btn-secondary" onClick={() => { setForm({ id: server.id, name: server.name, url: server.url, tokenId: server.tokenId, secret: '', fingerprint: server.fingerprint }); setTestResult(null); }} disabled={busy}><EditIcon size={14} />{de ? 'Bearbeiten' : 'Edit'}</button>
                  <TrashButton label={de ? 'Entfernen' : 'Remove'} onClick={() => setConfirmDelete(server)} disabled={busy} />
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
