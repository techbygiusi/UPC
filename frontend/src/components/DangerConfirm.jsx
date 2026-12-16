import React, { useEffect, useRef, useState } from 'react';
import { TrashIcon } from './Icons';

/**
 * 1.4.129: one inline delete confirmation for all desktop apps.
 * Optional confirmName: the action only unlocks after the exact name was typed.
 */
export default function DangerConfirm({ title, text, confirmName = '', confirmLabel, busy = false, onCancel, onConfirm, language = 'en' }) {
  const de = language === 'de';
  const [typed, setTyped] = useState('');
  const inputRef = useRef(null);
  useEffect(() => { inputRef.current?.focus(); }, []);
  const needsName = !!String(confirmName || '').trim();
  const ok = !needsName || typed.trim() === String(confirmName).trim();
  // 1.4.133: no <form> here: the box often sits inside an app form (Maintenance, Users,
  // Groups) and a nested form submitted the outer one (save + reload instead of delete).
  const confirm = () => { if (ok && !busy) onConfirm(); };
  const onKeyDown = (event) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onCancel(); }
    if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); confirm(); }
  };
  return (
    <div className="mac-danger-box" role="group" onKeyDown={onKeyDown}>
      <span className="mac-danger-box-icon" aria-hidden="true"><TrashIcon size={18} /></span>
      <div className="mac-danger-box-body">
        <strong>{title}</strong>
        {text ? <p>{text}</p> : null}
        {needsName ? (
          <label className="mac-danger-box-name">
            <span>{de ? <>Zum Bestätigen <b>{confirmName}</b> eingeben</> : <>Type <b>{confirmName}</b> to confirm</>}</span>
            <input ref={inputRef} className="mac-input" value={typed} onChange={(event) => setTyped(event.target.value)} placeholder={confirmName} autoComplete="off" spellCheck={false} />
          </label>
        ) : null}
      </div>
      <div className="mac-danger-box-actions">
        <button type="button" className="btn-secondary" onClick={onCancel}>{de ? 'Abbrechen' : 'Cancel'}</button>
        <button type="button" className="btn-danger" disabled={!ok || busy} onClick={confirm}>{busy ? (de ? 'Wird gelöscht…' : 'Deleting…') : (confirmLabel || (de ? 'Endgültig löschen' : 'Delete permanently'))}</button>
      </div>
    </div>
  );
}
