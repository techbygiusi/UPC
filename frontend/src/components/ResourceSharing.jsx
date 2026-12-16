import React, { useEffect, useMemo, useState } from 'react';
import { portalConfirm } from '../services/confirm';
import { userApi, getErrorMessage } from '../services/api';
import { InlineNotice, DetailPanel } from './UiBits';
import PortalSelect from './PortalSelect';
import Avatar from './Avatar';
import { TrashIcon } from './Icons';
import DangerConfirm from './DangerConfirm';

const TEXT = {
  en: {
    title: 'Share',
    subtitle: 'Invite another portal user and choose exactly what they are allowed to do. Administrators cannot be invited.',
    user: 'User', role: 'Role', invite: 'Invite user', inviting: 'Inviting…',
    sharedWith: 'Shared with', noShares: 'Not shared with another user yet.',
    remove: 'Remove access', updateFailed: 'Role could not be updated.', loadFailed: 'Sharing settings could not be loaded.',
    inviteFailed: 'User could not be invited.', removeFailed: 'Access could not be removed.',
    invited: 'User invited. An email notification was sent.', invitedNoMail: 'User invited, but the notification email could not be sent.',
    updated: 'Role updated.', updatedNoMail: 'Role updated, but the notification email could not be sent.', removed: 'Access removed.',
    selectUser: 'Select user', selectRole: 'Select role',
    viewer: 'View only', operator: 'Operator', console: 'Console operator', manager: 'Resource manager', full: 'Full access',
    viewerHint: 'View status, metrics, links and logs.',
    operatorHint: 'View + start, stop and restart.',
    consoleHint: 'Operator + console access.',
    managerHint: 'Console operator + CPU/RAM/storage expansion and backups.',
    fullHint: 'Everything the owner can do except transferring or deleting. Full access may also invite other regular users.'
  },
  de: {
    title: 'Freigeben',
    subtitle: 'Lade einen anderen Portal-Benutzer ein und lege genau fest, was er darf. Administratoren können nicht eingeladen werden.',
    user: 'Benutzer', role: 'Rolle', invite: 'Benutzer einladen', inviting: 'Wird eingeladen…',
    sharedWith: 'Freigegeben für', noShares: 'Aktuell für keinen weiteren Benutzer freigegeben.',
    remove: 'Zugriff entfernen', updateFailed: 'Rolle konnte nicht aktualisiert werden.', loadFailed: 'Freigaben konnten nicht geladen werden.',
    inviteFailed: 'Benutzer konnte nicht eingeladen werden.', removeFailed: 'Zugriff konnte nicht entfernt werden.',
    invited: 'Benutzer wurde eingeladen. Eine E-Mail wurde versendet.', invitedNoMail: 'Benutzer wurde eingeladen, die E-Mail konnte aber nicht versendet werden.',
    updated: 'Rolle aktualisiert.', updatedNoMail: 'Rolle aktualisiert, die E-Mail konnte aber nicht versendet werden.', removed: 'Zugriff entfernt.',
    selectUser: 'Benutzer auswählen', selectRole: 'Rolle auswählen',
    viewer: 'Nur anzeigen', operator: 'Operator', console: 'Console Operator', manager: 'Ressourcen-Manager', full: 'Vollzugriff',
    viewerHint: 'Status, Metriken, Links und Logs ansehen.',
    operatorHint: 'Anzeigen + Starten, Stoppen und Neustarten.',
    consoleHint: 'Operator + Konsolenzugriff.',
    managerHint: 'Console Operator + CPU/RAM/Speicher erweitern und Backups verwalten.',
    fullHint: 'Alles wie der Eigentümer, außer Übertragen oder Löschen. Vollzugriff darf auch weitere normale Benutzer einladen.'
  }
};

function roleHint(role, text) {
  return text[`${role}Hint`] || '';
}

export default function ResourceSharing({ resource, language = 'en', mac = false }) {
  const [removeAsk, setRemoveAsk] = useState(null);
  const text = TEXT[language === 'de' ? 'de' : 'en'];
  const [shares, setShares] = useState([]);
  const [candidates, setCandidates] = useState([]);
  const [roles, setRoles] = useState([]);
  const [userId, setUserId] = useState('');
  const [role, setRole] = useState('viewer');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const response = await userApi.getResourceShares(resource.id);
      setShares(response.data?.shares || []);
      setCandidates(response.data?.candidates || []);
      setRoles(response.data?.roles || []);
      if (!(response.data?.roles || []).some((item) => item.key === role)) setRole('viewer');
    } catch (err) {
      setError(getErrorMessage(err, text.loadFailed));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setUserId('');
    setRole('viewer');
    setNotice('');
    setError('');
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resource.id]);

  const selectedRole = useMemo(() => roles.find((item) => item.key === role), [roles, role]);

  const invite = async (event) => {
    event.preventDefault();
    if (!userId || !role) return;
    setBusy('invite');
    setError('');
    setNotice('');
    try {
      const response = await userApi.shareResource(resource.id, { userId: Number(userId), role });
      setNotice(response.data?.emailSent ? text.invited : text.invitedNoMail);
      setUserId('');
      await load();
    } catch (err) {
      setError(getErrorMessage(err, text.inviteFailed));
    } finally {
      setBusy('');
    }
  };

  const updateRole = async (share, nextRole) => {
    setBusy(`role-${share.id}`);
    setError('');
    setNotice('');
    try {
      const response = await userApi.updateResourceShare(resource.id, share.id, { role: nextRole });
      setShares((current) => current.map((item) => item.id === share.id ? { ...item, role: nextRole } : item));
      setNotice(response.data?.emailSent ? text.updated : text.updatedNoMail);
    } catch (err) {
      setError(getErrorMessage(err, text.updateFailed));
    } finally {
      setBusy('');
    }
  };

  const remove = async (share) => {
    if (!mac && !(await portalConfirm(`${text.remove}: ${share.name}?`, { danger: true }))) return;
    setRemoveAsk(null);
    setBusy(`remove-${share.id}`);
    setError('');
    setNotice('');
    try {
      await userApi.removeResourceShare(resource.id, share.id);
      setShares((current) => current.filter((item) => item.id !== share.id));
      setNotice(text.removed);
      await load();
    } catch (err) {
      setError(getErrorMessage(err, text.removeFailed));
    } finally {
      setBusy('');
    }
  };

  if (mac) {
    const de = language === 'de';
    return (
      <div className="mac-access">
        {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
        {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
        <h2 className="mac-section-title">{text.invite}</h2>
        <p className="mac-note">{text.subtitle}</p>
        <form className="mac-access-links" onSubmit={invite}>
          <dl className="mac-list mac-form-list">
            <div>
              <dt>{text.user}</dt>
              <dd>
                <PortalSelect className="mac-select" value={userId} onChange={(event) => setUserId(event.target.value)} disabled={loading || !!busy}>
                  <option value="">{text.selectUser}</option>
                  {candidates.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
                </PortalSelect>
              </dd>
            </div>
            <div>
              <dt>{text.role}<small>{roleHint(selectedRole?.key || role, text)}</small></dt>
              <dd>
                <PortalSelect className="mac-select" value={role} onChange={(event) => setRole(event.target.value)} disabled={loading || !!busy}>
                  {roles.map((item) => <option key={item.key} value={item.key}>{text[item.key] || item.label}</option>)}
                </PortalSelect>
              </dd>
            </div>
          </dl>
          <div className="mac-actions-right"><button type="submit" className="btn-primary" disabled={!userId || !role || !!busy}>{busy === 'invite' ? text.inviting : text.invite}</button></div>
        </form>

        <h2 className="mac-section-title">{text.sharedWith}{shares.length ? <em className="mac-count">{shares.length}</em> : null}</h2>
        {removeAsk ? (
          <DangerConfirm language={language} busy={busy === `remove-${removeAsk.id}`} onCancel={() => setRemoveAsk(null)} onConfirm={() => remove(removeAsk)} confirmLabel={text.remove}
            title={de ? 'Zugriff entfernen?' : 'Remove access?'}
            text={de ? `${removeAsk.name} kann danach nicht mehr auf diesen Server zugreifen.` : `${removeAsk.name} can no longer access this server afterwards.`} />
        ) : null}
        <dl className="mac-list mac-form-list">
          {loading ? <div><dt>…</dt></div> : null}
          {!loading && !shares.length ? <div><dt>{text.noShares}</dt></div> : null}
          {shares.map((share) => (
            <div key={share.id} className="mac-member-row">
              <dt><Avatar name={share.name} size={28} /><span className="mac-member-text"><span>{share.name}</span><small>{roleHint(share.role, text)}</small></span></dt>
              <dd>
                <PortalSelect className="mac-select" value={share.role} onChange={(event) => updateRole(share, event.target.value)} disabled={!!busy}>
                  {roles.map((item) => <option key={item.key} value={item.key}>{text[item.key] || item.label}</option>)}
                </PortalSelect>
                <button type="button" className="mac-icon-btn danger" title={text.remove} aria-label={text.remove} disabled={!!busy} onClick={() => setRemoveAsk(share)}><TrashIcon size={14} /></button>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    );
  }

  return (
    <DetailPanel title={text.title} hint={text.subtitle}>
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

      <form className="svc-share-invite" onSubmit={invite}>
        <label>
          <span>{text.user}</span>
          <PortalSelect value={userId} onChange={(event) => setUserId(event.target.value)} disabled={loading || !!busy}>
            <option value="">{text.selectUser}</option>
            {candidates.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
          </PortalSelect>
        </label>
        <label>
          <span>{text.role}</span>
          <PortalSelect value={role} onChange={(event) => setRole(event.target.value)} disabled={loading || !!busy}>
            {roles.map((item) => <option key={item.key} value={item.key}>{text[item.key] || item.label}</option>)}
          </PortalSelect>
          <small>{roleHint(selectedRole?.key || role, text)}</small>
        </label>
        <button type="submit" className="btn-primary" disabled={!userId || !role || !!busy}>{busy === 'invite' ? text.inviting : text.invite}</button>
      </form>

      <div className="svc-subhead">{text.sharedWith}</div>
      {loading ? <p className="svc-muted">…</p> : null}
      {!loading && !shares.length ? <p className="svc-muted">{text.noShares}</p> : null}
      <div className="svc-share-list">
        {shares.map((share) => (
          <article className="svc-share-row" key={share.id}>
            <div className="resource-share-user"><strong>{share.name}</strong></div>
            <div className="resource-share-role">
              <PortalSelect value={share.role} onChange={(event) => updateRole(share, event.target.value)} disabled={!!busy}>
                {roles.map((item) => <option key={item.key} value={item.key}>{text[item.key] || item.label}</option>)}
              </PortalSelect>
              <small>{roleHint(share.role, text)}</small>
            </div>
            <button type="button" className="btn-danger btn-small" disabled={!!busy} onClick={() => remove(share)}>{text.remove}</button>
          </article>
        ))}
      </div>
    </DetailPanel>
  );
}
