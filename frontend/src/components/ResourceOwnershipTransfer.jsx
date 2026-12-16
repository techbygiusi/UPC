import React, { useEffect, useState } from 'react';
import { portalConfirm } from '../services/confirm';
import { userApi, getErrorMessage } from '../services/api';
import { InlineNotice } from './UiBits';
import PortalSelect from './PortalSelect';

const TEXT = {
  en: {
    title: 'Transfer ownership',
    subtitle: 'Transfer this server or app completely to another regular user. You immediately lose all access and the new owner receives all owner permissions including deletion.',
    user: 'New owner', select: 'Select new owner', button: 'Transfer ownership', transferring: 'Transferring…',
    confirm: 'Transfer completely to', confirmEnd: '? You will no longer have access afterwards.',
    loadFailed: 'Transfer options could not be loaded.', failed: 'Ownership could not be transferred.',
    transferred: 'Ownership transferred. Both users were notified by email.',
    transferredNoMail: 'Ownership transferred, but one or both notification emails could not be sent.'
  },
  de: {
    title: 'Eigentum übertragen',
    subtitle: 'Übertrage diesen Server bzw. diese App vollständig an einen anderen normalen Benutzer. Du verlierst sofort jeden Zugriff und der neue Eigentümer erhält alle Eigentümerrechte einschließlich Löschen.',
    user: 'Neuer Eigentümer', select: 'Neuen Eigentümer auswählen', button: 'Eigentum übertragen', transferring: 'Wird übertragen…',
    confirm: 'Vollständig übertragen an', confirmEnd: '? Du hast danach keinen Zugriff mehr.',
    loadFailed: 'Übertragungsoptionen konnten nicht geladen werden.', failed: 'Das Eigentum konnte nicht übertragen werden.',
    transferred: 'Eigentum übertragen. Beide Benutzer wurden per E-Mail benachrichtigt.',
    transferredNoMail: 'Eigentum übertragen, aber eine oder beide Benachrichtigungs-E-Mails konnten nicht versendet werden.'
  }
};

export default function ResourceOwnershipTransfer({ resource, language = 'en', onTransferred, variant = '' }) {
  const text = TEXT[language === 'de' ? 'de' : 'en'];
  const [candidates, setCandidates] = useState([]);
  const [canTransfer, setCanTransfer] = useState(false);
  const [userId, setUserId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setUserId('');
    setError('');
    setNotice('');
    userApi.getResourceShares(resource.id)
      .then((response) => {
        if (cancelled) return;
        setCandidates(response.data?.transferCandidates || []);
        setCanTransfer(response.data?.canTransfer === true);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(getErrorMessage(err, text.loadFailed));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [resource.id, text.loadFailed]);

  if (!loading && !canTransfer) return null;

  const transfer = async (confirmed = false) => {
    const target = candidates.find((candidate) => String(candidate.id) === String(userId));
    if (!target || busy) return;
    setConfirming(false);
    if (!confirmed && !(await portalConfirm(`${text.confirm} ${target.name}${text.confirmEnd}`))) return;

    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await userApi.transferResource(resource.id, { userId: Number(target.id) });
      const emails = response.data?.emailSent || {};
      setNotice(emails.previousOwner && emails.newOwner ? text.transferred : text.transferredNoMail);
      setUserId('');
      window.setTimeout(() => onTransferred?.(response.data), 700);
    } catch (err) {
      setError(getErrorMessage(err, text.failed));
    } finally {
      setBusy(false);
    }
  };

  // 1.4.119: desktop app look (grouped row, inline confirmation, button bottom right).
  if (variant === 'mac') {
    const target = candidates.find((candidate) => String(candidate.id) === String(userId));
    return (
      <>
        <h2 className="mac-section-title">{text.title}</h2>
        <dl className="mac-list mac-form-list">
          <div>
            <dt>{text.user}<small>{text.subtitle}</small></dt>
            <dd>
              <PortalSelect className="mac-select" value={userId} onChange={(event) => { setUserId(event.target.value); setConfirming(false); }} disabled={loading || busy}>
                <option value="">{text.select}</option>
                {candidates.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
              </PortalSelect>
            </dd>
          </div>
        </dl>
        {confirming && target ? (
          <div className="mac-list mac-pa-list"><div className="mac-pa-row asking"><div className="mac-pa-confirm">
            <span>{text.confirm} {target.name}{text.confirmEnd}</span>
            <button type="button" className="btn-secondary" onClick={() => setConfirming(false)}>{language === 'de' ? 'Abbrechen' : 'Cancel'}</button>
            <button type="button" className="btn-danger" disabled={busy} onClick={() => transfer(true)}>{busy ? text.transferring : text.button}</button>
          </div></div></div>
        ) : (
          <div className="mac-inline-actions"><button type="button" className="btn-danger" disabled={!userId || loading || busy} onClick={() => setConfirming(true)}>{busy ? text.transferring : text.button}</button></div>
        )}
        {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
        {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
      </>
    );
  }

  return (
    <div className="service-danger-zone-row service-danger-zone-transfer-row">
      <div className="service-danger-zone-row-copy">
        <strong>{text.title}</strong>
        <p>{text.subtitle}</p>
      </div>
      <label className="service-danger-zone-transfer-control">
        <span>{text.user}</span>
        <PortalSelect value={userId} onChange={(event) => setUserId(event.target.value)} disabled={loading || busy}>
          <option value="">{text.select}</option>
          {candidates.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
        </PortalSelect>
      </label>
      <button type="button" className="btn-danger" disabled={!userId || loading || busy} onClick={() => transfer()}>{busy ? text.transferring : text.button}</button>
      {error ? <div className="service-danger-zone-feedback"><InlineNotice tone="danger">{error}</InlineNotice></div> : null}
      {notice ? <div className="service-danger-zone-feedback"><InlineNotice tone="success">{notice}</InlineNotice></div> : null}
    </div>
  );
}
