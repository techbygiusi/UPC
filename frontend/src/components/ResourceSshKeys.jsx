import React, { useCallback, useEffect, useState } from 'react';
import { userApi, getErrorMessage } from '../services/api';
import { InlineNotice, DetailPanel } from './UiBits';
import { KeyIcon, CopyIcon } from './Icons';
import { copyTextToClipboard } from '../utils/clipboard';

/**
 * 1.4.171: put the user's SSH public keys on this server (authorized_keys) or take them off.
 * Runs like tasks: guest agent (VMs), Tiks (containers) or SSH with the stored login.
 */
const TEXT = {
  en: {
    title: 'SSH keys',
    intro: 'Log in by SSH with your own key instead of a password. Keys are managed in Settings → SSH keys.',
    user: 'User', userHint: 'Account the key is added to. Empty = root (or the stored SSH login).',
    noKeys: 'No SSH key stored yet. Add one in Settings → SSH keys.',
    openSettings: 'Open settings',
    on: 'On server', add: 'Add to server', adding: 'Adding…', remove: 'Remove', removing: 'Removing…',
    added: 'Key added for {user}.', present: 'The key was already on the server for {user}.',
    removed: 'Key removed for {user}.', absent: 'The key was not on the server for {user}.',
    noSshd: 'No SSH server was found on the machine. Install OpenSSH server so you can log in.',
    stopped: 'Start the server to add or remove keys.',
    reach: 'From outside, SSH needs a TCP endpoint on port 22 in Public Access (or a VPN into the network). It is created automatically when you add a key.',
    outside: 'SSH from outside', command: 'Command', config: 'Without port',
    configHint: 'Many servers share one public address, so each gets its own port. Put these lines into ~/.ssh/config on your computer, then {cmd} is enough.',
    created: 'SSH endpoint created in Public Access (port {port}).', noEndpoint: 'No SSH endpoint was created: {reason}',
    endpointRemoved: 'The SSH endpoint in Public Access was removed too.', endpointNotRemoved: 'The SSH endpoint in Public Access could not be removed: {reason}',
    endpointKept: 'An SSH endpoint you created yourself stays in Public Access. Delete it there if you no longer need it.',
    copy: 'Copy', copied: 'Copied',
    failed: 'The key could not be changed.', loadFailed: 'The keys could not be loaded.'
  },
  de: {
    title: 'SSH-Keys',
    intro: 'Per SSH mit deinem eigenen Key statt Passwort anmelden. Die Keys verwaltest du in den Settings unter SSH-Keys.',
    user: 'Benutzer', userHint: 'Konto, für das der Key eingetragen wird. Leer = root (oder der hinterlegte SSH-Login).',
    noKeys: 'Noch kein SSH-Key hinterlegt. Lege einen in den Settings unter SSH-Keys an.',
    openSettings: 'Settings öffnen',
    on: 'Auf dem Server', add: 'Auf Server übertragen', adding: 'Wird übertragen…', remove: 'Entfernen', removing: 'Wird entfernt…',
    added: 'Key für {user} eingetragen.', present: 'Der Key war für {user} schon auf dem Server.',
    removed: 'Key für {user} entfernt.', absent: 'Der Key war für {user} nicht auf dem Server.',
    noSshd: 'Auf der Maschine wurde kein SSH-Server gefunden. Installiere den OpenSSH-Server, damit du dich anmelden kannst.',
    stopped: 'Starte den Server, um Keys zu übertragen oder zu entfernen.',
    reach: 'Von außen braucht SSH einen TCP-Zugang auf Port 22 in Public Access (oder ein VPN ins Netz). Er wird beim Übertragen eines Keys automatisch angelegt.',
    outside: 'SSH von außen', command: 'Befehl', config: 'Ohne Port',
    configHint: 'Viele Server teilen sich eine öffentliche Adresse, deshalb bekommt jeder einen eigenen Port. Trag diese Zeilen auf deinem Rechner in ~/.ssh/config ein, dann reicht {cmd}.',
    created: 'SSH-Zugang in Public Access angelegt (Port {port}).', noEndpoint: 'Es wurde kein SSH-Zugang angelegt: {reason}',
    endpointRemoved: 'Der SSH-Zugang in Public Access wurde mit entfernt.', endpointNotRemoved: 'Der SSH-Zugang in Public Access konnte nicht entfernt werden: {reason}',
    endpointKept: 'Ein selbst angelegter SSH-Zugang bleibt in Public Access bestehen. Lösche ihn dort, wenn du ihn nicht mehr brauchst.',
    copy: 'Kopieren', copied: 'Kopiert',
    failed: 'Der Key konnte nicht geändert werden.', loadFailed: 'Die Keys konnten nicht geladen werden.'
  }
};

export default function ResourceSshKeys({ resource, language = 'en', mac = false, onOpenSettings }) {
  const de = language === 'de';
  const text = TEXT[de ? 'de' : 'en'];
  const [keys, setKeys] = useState(null);
  const [loginUser, setLoginUser] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [warning, setWarning] = useState('');
  const [endpoint, setEndpoint] = useState(null); // 1.4.172: Public Access TCP -> 22
  const [copied, setCopied] = useState('');
  const running = String(resource?.status || '').toLowerCase().includes('run');
  const resourceId = resource?.id;

  const load = useCallback(async () => {
    try {
      const response = await userApi.getResourceSshKeys(resourceId);
      setKeys(response.data?.keys || []);
      setEndpoint(response.data?.sshEndpoint || null);
    } catch (err) {
      setKeys([]);
      setError(getErrorMessage(err, text.loadFailed));
    }
  }, [resourceId, text.loadFailed]);
  useEffect(() => { setKeys(null); setError(''); setNotice(''); setWarning(''); load(); }, [load]);

  const user = loginUser.trim();
  const deployedFor = (key) => (key.deployedTo || []).find((item) => (user ? item.loginUser === user : true)) || null;

  const apply = async (key, action) => {
    const entry = deployedFor(key);
    setBusy(`${action}-${key.id}`); setError(''); setNotice(''); setWarning('');
    try {
      const response = await userApi.applyResourceSshKey(resourceId, key.id, { action, loginUser: action === 'remove' && !user && entry ? entry.loginUser : user });
      const data = response.data || {};
      const message = { added: text.added, present: text.present, removed: text.removed, absent: text.absent }[data.status] || text.added;
      setNotice(message.replace('{user}', data.loginUser || 'root'));
      if (data.noSshServer) setWarning(text.noSshd);
      else if (action === 'add' && data.sshEndpointReason) setWarning(text.noEndpoint.replace('{reason}', data.sshEndpointReason));
      if (action === 'remove') {
        if (data.sshEndpointReason) setWarning(text.endpointNotRemoved.replace('{reason}', data.sshEndpointReason));
        else if (data.sshEndpointKept) setWarning(text.endpointKept);
        if (data.sshEndpointRemoved) setNotice(`${message.replace('{user}', data.loginUser || 'root')} ${text.endpointRemoved}`);
      }
      if (data.sshEndpointCreated && data.sshEndpoint) setNotice(`${message.replace('{user}', data.loginUser || 'root')} ${text.created.replace('{port}', data.sshEndpoint.port)}`);
      await load();
    } catch (err) {
      setError(getErrorMessage(err, text.failed));
    } finally {
      setBusy('');
    }
  };

  const sshUser = user || (keys || []).flatMap((key) => (key.deployedTo || []).map((item) => item.loginUser)).find((name) => name && name !== 'Administrators') || 'root';
  const alias = String(resource?.name || 'server').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'server';
  const sshCommand = endpoint?.host && endpoint?.port ? `ssh -p ${endpoint.port} ${sshUser}@${endpoint.host}` : '';
  const sshConfig = sshCommand ? `Host ${alias}\n  HostName ${endpoint.host}\n  Port ${endpoint.port}\n  User ${sshUser}` : '';
  const copy = async (key, value) => {
    try { await copyTextToClipboard(value); setCopied(key); window.setTimeout(() => setCopied(''), 1500); } catch (_) { /* clipboard unavailable */ }
  };
  const endpointBlock = sshCommand ? (
    <>
      <h2 className="mac-section-title">{text.outside}</h2>
      <div className="mac-list ssh-endpoint">
        <div className="ssh-endpoint-row">
          <span className="ssh-endpoint-label">{text.command}</span>
          <code className="upc-copy">{sshCommand}</code>
          <button type="button" className="mac-tool icon" onClick={() => copy('cmd', sshCommand)} title={text.copy} aria-label={text.copy}>{copied === 'cmd' ? <span className="mac-copied">✓</span> : <CopyIcon size={15} />}</button>
        </div>
        <div className="ssh-endpoint-row">
          <span className="ssh-endpoint-label">{text.config}<small>{text.configHint.replace('{cmd}', `ssh ${alias}`)}</small></span>
          <pre className="upc-copy">{sshConfig}</pre>
          <button type="button" className="mac-tool icon" onClick={() => copy('cfg', sshConfig)} title={text.copy} aria-label={text.copy}>{copied === 'cfg' ? <span className="mac-copied">✓</span> : <CopyIcon size={15} />}</button>
        </div>
      </div>
    </>
  ) : null;

  const rows = (keys || []).map((key) => {
    const entry = deployedFor(key);
    const users = (key.deployedTo || []).map((item) => item.loginUser);
    return (
      <div key={key.id} className="mac-pa-row ssh-key-server-row">
        <span className="mac-pa-badge ssh"><KeyIcon size={15} /></span>
        <span className="mac-pa-main">
          <b>{key.name}</b>
          <small><code>{key.fingerprint}</code>{users.length ? ` · ${text.on}: ${users.join(', ')}` : ''}</small>
        </span>
        <span className={`mac-pill ${entry ? 'done' : 'muted'}`}>{entry ? (de ? 'Eingetragen' : 'Added') : (de ? 'Nicht eingetragen' : 'Not added')}</span>
        <span className="mac-pa-actions">
          {entry
            ? <button type="button" className="btn-secondary" disabled={!running || !!busy} onClick={() => apply(key, 'remove')}>{busy === `remove-${key.id}` ? text.removing : text.remove}</button>
            : <button type="button" className="btn-primary" disabled={!running || !!busy} onClick={() => apply(key, 'add')}>{busy === `add-${key.id}` ? text.adding : text.add}</button>}
        </span>
      </div>
    );
  });

  const body = (
    <>
      {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
      {warning ? <InlineNotice tone="warning" persistent>{warning}</InlineNotice> : null}
      {keys && keys.length && !running ? <p className="mac-note">{text.stopped}</p> : null}
      {keys === null ? <div className="mac-list mac-log-rows"><div className="mac-log-empty">…</div></div> : null}
      {keys && !keys.length ? (
        <div className="mac-list ssh-key-none">
          <span>{text.noKeys}</span>
          {onOpenSettings ? <button type="button" className="btn-secondary" onClick={onOpenSettings}>{text.openSettings}</button> : null}
        </div>
      ) : null}
      {keys && keys.length ? (
        <>
          <dl className="mac-list mac-form-list">
            <div>
              <dt>{text.user}<small>{text.userHint}</small></dt>
              <dd><input className="mac-input" value={loginUser} onChange={(event) => setLoginUser(event.target.value.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 32))} placeholder="root" autoComplete="off" spellCheck="false" disabled={!!busy} /></dd>
            </div>
          </dl>
          <div className="mac-list mac-pa-list">{rows}</div>
          {endpointBlock || <p className="mac-note">{text.reach}</p>}
        </>
      ) : null}
    </>
  );

  if (mac) {
    return (
      <>
        <h2 className="mac-section-title">{text.title}</h2>
        <p className="mac-note">{text.intro}</p>
        {body}
      </>
    );
  }
  // classic page: same data, classic list markup
  return (
    <DetailPanel title={text.title} hint={text.intro} className="ssh-key-panel">
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
      {warning ? <InlineNotice tone="warning">{warning}</InlineNotice> : null}
      {keys && !keys.length ? <p className="svc-muted">{text.noKeys}</p> : null}
      {keys && keys.length ? (
        <>
          {!running ? <p className="svc-muted">{text.stopped}</p> : null}
          <div className="svc-flat-grid ssh-key-user-grid">
            <label>
              <span>{text.user}</span>
              <input value={loginUser} onChange={(event) => setLoginUser(event.target.value.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 32))} placeholder="root" autoComplete="off" spellCheck="false" disabled={!!busy} />
              <small>{text.userHint}</small>
            </label>
          </div>
          <div className="ssh-key-list ssh-key-server-list">
            {keys.map((key) => {
              const entry = deployedFor(key);
              const users = (key.deployedTo || []).map((item) => item.loginUser);
              return (
                <div key={key.id} className="ssh-key-row ssh-key-server-classic">
                  <span className="ssh-key-badge"><KeyIcon size={15} /></span>
                  <span className="ssh-key-text">
                    <strong>{key.name}</strong>
                    <small><code>{key.fingerprint}</code>{users.length ? ` · ${text.on}: ${users.join(', ')}` : ''}</small>
                  </span>
                  <span className={`status-badge ${entry ? 'success' : 'neutral'}`}>{entry ? (de ? 'Eingetragen' : 'Added') : (de ? 'Nicht eingetragen' : 'Not added')}</span>
                  {entry
                    ? <button type="button" className="btn-secondary btn-small" disabled={!running || !!busy} onClick={() => apply(key, 'remove')}>{busy === `remove-${key.id}` ? text.removing : text.remove}</button>
                    : <button type="button" className="btn-primary btn-small" disabled={!running || !!busy} onClick={() => apply(key, 'add')}>{busy === `add-${key.id}` ? text.adding : text.add}</button>}
                </div>
              );
            })}
          </div>
          {endpointBlock || <p className="svc-muted ssh-key-reach">{text.reach}</p>}
        </>
      ) : null}
    </DetailPanel>
  );
}
