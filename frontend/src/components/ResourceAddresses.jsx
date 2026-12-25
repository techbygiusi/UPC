import React, { useEffect, useState } from 'react';
import { CopyIcon, OpenExternalIcon, StarIcon, TrashIcon } from './Icons';
import { userApi, getErrorMessage } from '../services/api';
import { InlineNotice, DetailPanel } from './UiBits';

// 1.5.149: "Addresses" on the server page. Pangolin publications come in by themselves (source Public Access),
// own addresses are added here. The star chooses the address that the "Open" button takes.
const TEXT = {
  en: {
    title: 'Addresses',
    hint: 'The star sets which address the Open button takes.',
    address: 'Address', target: 'Target', source: 'Source', actions: 'Actions',
    pangolin: 'Public Access', own: 'Own', ownTarget: 'own address',
    starOn: 'Used by Open', starOff: 'Use for Open',
    copy: 'Copy address', copied: 'Address copied.',
    editInPublicAccess: 'Edit in Public Access',
    remove: 'Remove', removeAsk: 'Remove this address?', cancel: 'Cancel',
    add: 'Add address', adding: 'Adding…', urlLabel: 'Address', labelLabel: 'Label (optional)', labelPlaceholder: 'e.g. Webmail',
    emptyTitle: 'No address yet',
    emptyText: 'Publish the server under Public Access or add an own address. Then Open appears at the top.',
    emptyReadOnly: 'No address has been set for this server yet.',
    added: 'Address added.', removed: 'Address removed.', starred: 'Open now takes this address.',
    failed: 'The address could not be saved.'
  },
  de: {
    title: 'Adressen',
    hint: 'Der Stern legt fest, welche Adresse der Knopf „Öffnen“ nimmt.',
    address: 'Adresse', target: 'Ziel', source: 'Herkunft', actions: 'Aktionen',
    pangolin: 'Public Access', own: 'Eigene', ownTarget: 'eigene Adresse',
    starOn: 'Nimmt „Öffnen“', starOff: 'Für „Öffnen“ wählen',
    copy: 'Adresse kopieren', copied: 'Adresse kopiert.',
    editInPublicAccess: 'In Public Access bearbeiten',
    remove: 'Entfernen', removeAsk: 'Diese Adresse entfernen?', cancel: 'Abbrechen',
    add: 'Adresse hinzufügen', adding: 'Wird hinzugefügt…', urlLabel: 'Adresse', labelLabel: 'Bezeichnung (optional)', labelPlaceholder: 'z. B. Webmail',
    emptyTitle: 'Noch keine Adresse',
    emptyText: 'Veröffentliche den Server unter Public Access oder trage eine eigene Adresse ein. Dann erscheint „Öffnen“ oben.',
    emptyReadOnly: 'Für diesen Server ist noch keine Adresse hinterlegt.',
    added: 'Adresse hinzugefügt.', removed: 'Adresse entfernt.', starred: '„Öffnen“ nimmt jetzt diese Adresse.',
    failed: 'Die Adresse konnte nicht gespeichert werden.'
  }
};

function targetText(item, text) {
  if (item.source !== 'pangolin') return text.ownTarget;
  const method = String(item.targetMethod || 'http').toUpperCase();
  return item.targetPort ? `${method} → :${item.targetPort}` : method;
}

async function copyToClipboard(value) {
  try {
    await navigator.clipboard.writeText(value);
  } catch (_) {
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
}

export default function ResourceAddresses({ resource, language = 'en', canManage = false, onChanged, onOpenPublicAccess = null, mac = false }) {
  const text = TEXT[language] || TEXT.en;
  const [addresses, setAddresses] = useState(resource.addresses || []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [asking, setAsking] = useState(null);
  const [adding, setAdding] = useState(false);
  const [draftUrl, setDraftUrl] = useState('');
  const [draftLabel, setDraftLabel] = useState('');

  useEffect(() => {
    setAddresses(resource.addresses || []);
  }, [resource.id, resource.addresses]);

  useEffect(() => {
    setAsking(null);
    setAdding(false);
    setError('');
    setNotice('');
  }, [resource.id]);

  const apply = (data, message) => {
    const next = data?.addresses || [];
    setAddresses(next);
    if (message) setNotice(message);
    onChanged?.({ addresses: next, openUrl: data?.openUrl || '' });
  };

  const act = async (task, message) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await task();
      apply(response.data, message);
      return true;
    } catch (err) {
      setError(getErrorMessage(err, text.failed));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const star = (item) => {
    if (!canManage || item.starred || busy) return;
    act(() => userApi.setOpenAddress(resource.id, item.url), text.starred);
  };

  const remove = async (item) => {
    const ok = await act(() => userApi.removeResourceAddress(resource.id, item.id), text.removed);
    if (ok) setAsking(null);
  };

  const add = async (event) => {
    event.preventDefault();
    const url = draftUrl.trim();
    if (!url) return;
    const ok = await act(() => userApi.addResourceAddress(resource.id, { url, label: draftLabel.trim() }), text.added);
    if (ok) {
      setAdding(false);
      setDraftUrl('');
      setDraftLabel('');
    }
  };

  const copy = async (item) => {
    await copyToClipboard(item.url);
    setError('');
    setNotice(text.copied);
  };

  const rows = addresses.map((item) => {
    const isAsking = asking === item.key;
    return (
      <React.Fragment key={item.key}>
      <div className={`svd-addr-row ${item.starred ? 'is-starred' : ''}`}>
        <span className="svd-addr-star-cell">
          {canManage ? (
            <button type="button" className="svd-addr-star" aria-pressed={item.starred} aria-label={item.starred ? text.starOn : text.starOff} title={item.starred ? text.starOn : text.starOff} onClick={() => star(item)} disabled={busy && !item.starred}>
              <StarIcon size={19} filled={item.starred} />
            </button>
          ) : (
            <span className="svd-addr-star is-static" title={item.starred ? text.starOn : ''}>{item.starred ? <StarIcon size={19} filled /> : null}</span>
          )}
        </span>
        <span className="svd-addr-main">
          <a href={item.url} target="_blank" rel="noopener noreferrer">{item.url}</a>
          {item.label ? <span>{item.label}</span> : null}
        </span>
        <span className="svd-addr-target">{targetText(item, text)}</span>
        <span><span className={`status-badge svd-addr-source ${item.source === 'pangolin' ? 'success' : ''}`}>{item.source === 'pangolin' ? text.pangolin : text.own}</span></span>
        <span className="svd-addr-actions">
          <button type="button" className="svd-addr-btn" onClick={() => copy(item)} aria-label={text.copy} title={text.copy}><CopyIcon size={15} /></button>
          {item.source === 'manual' && canManage ? (
            <button type="button" className="svd-addr-btn is-danger" onClick={() => setAsking(isAsking ? null : item.key)} aria-label={text.remove} title={text.remove} aria-expanded={isAsking} disabled={busy}><TrashIcon size={15} /></button>
          ) : null}
          {item.source === 'pangolin' && onOpenPublicAccess ? (
            <button type="button" className="svd-addr-btn" onClick={() => onOpenPublicAccess(resource.id)} aria-label={text.editInPublicAccess} title={text.editInPublicAccess}><OpenExternalIcon size={15} /></button>
          ) : null}
        </span>
      </div>
      {isAsking ? (
        <div className="svd-addr-confirm">
          <span>{text.removeAsk}</span>
          <button type="button" className="btn-secondary btn-small" onClick={() => setAsking(null)} disabled={busy}>{text.cancel}</button>
          <button type="button" className="btn-danger btn-small" onClick={() => remove(item)} disabled={busy}>{text.remove}</button>
        </div>
      ) : null}
      </React.Fragment>
    );
  });

  const body = (
    <div className={`svd-addr ${mac ? 'is-mac' : ''}`}>
      {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
      {addresses.length ? (
        <div className="svd-addr-wrap">
          <div className="svd-addr-table">
            <div className="svd-addr-row svd-addr-head">
              <span aria-hidden="true" />
              <span>{text.address}</span><span>{text.target}</span><span>{text.source}</span><span className="svd-addr-actions-head">{text.actions}</span>
            </div>
            {rows}
          </div>
        </div>
      ) : (
        <div className="svd-addr-empty">
          <strong>{text.emptyTitle}</strong>
          <span>{canManage ? text.emptyText : text.emptyReadOnly}</span>
        </div>
      )}
      {canManage ? (adding ? (
        <form className="svd-addr-form" onSubmit={add}>
          <div className="svc-flat-grid svd-addr-form-grid">
            <label><span>{text.urlLabel}</span><input type="url" value={draftUrl} onChange={(event) => setDraftUrl(event.target.value)} placeholder="https://" required autoFocus /></label>
            <label><span>{text.labelLabel}</span><input value={draftLabel} onChange={(event) => setDraftLabel(event.target.value)} placeholder={text.labelPlaceholder} maxLength={80} /></label>
          </div>
          <div className="svd-addr-foot">
            <button type="button" className="btn-secondary" onClick={() => { setAdding(false); setDraftUrl(''); setDraftLabel(''); }} disabled={busy}>{text.cancel}</button>
            <button type="submit" className="btn-primary" disabled={busy || !draftUrl.trim()}>{busy ? text.adding : text.add}</button>
          </div>
        </form>
      ) : (
        <div className="svd-addr-foot"><button type="button" className="btn-primary" onClick={() => setAdding(true)}>{text.add}</button></div>
      )) : null}
    </div>
  );

  if (mac) {
    return (
      <>
        <h2 className="mac-section-title">{text.title}</h2>
        <p className="mac-note">{text.hint}</p>
        {body}
      </>
    );
  }
  return <DetailPanel title={text.title} hint={text.hint}>{body}</DetailPanel>;
}
