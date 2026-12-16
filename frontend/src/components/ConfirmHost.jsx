import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { registerConfirmHost } from '../services/confirm';
import { readStoredLanguage } from './LanguageSwitch';

// 1.4.199: renders the dialogs requested through services/confirm.js.
// Keyboard: Enter confirms, Escape cancels, Tab stays inside the dialog; the
// focus returns to where it was. Dangerous questions put the focus on "Cancel".
export default function ConfirmHost() {
  const [request, setRequest] = useState(null);
  const pending = useRef([]);
  const cardRef = useRef(null);
  const confirmRef = useRef(null);
  const cancelRef = useRef(null);
  const previousFocus = useRef(null);

  useEffect(() => registerConfirmHost((entry) => {
    setRequest((current) => {
      if (current) { pending.current.push(entry); return current; }
      return entry;
    });
  }), []);

  const finish = (value) => {
    request?.resolve(request.kind === 'alert' ? true : value);
    const next = pending.current.shift() || null;
    setRequest(next);
    if (!next) { try { previousFocus.current?.focus?.(); } catch (_) { /* element is gone */ } previousFocus.current = null; }
  };
  const finishRef = useRef(finish);
  finishRef.current = finish;

  useEffect(() => {
    if (!request) return undefined;
    if (!previousFocus.current) previousFocus.current = document.activeElement;
    const focusTarget = request.danger && request.kind !== 'alert' ? cancelRef.current : confirmRef.current;
    window.setTimeout(() => focusTarget?.focus(), 20);
    const onKeyDown = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finishRef.current(false); return; }
      if (event.key !== 'Tab') return;
      const focusable = [...(cardRef.current?.querySelectorAll('button:not([disabled])') || [])];
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      else if (!cardRef.current.contains(document.activeElement)) { event.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [request]);

  if (!request) return null;
  const de = readStoredLanguage() === 'de';
  const parts = request.message.split(/\n\s*\n/);
  const heading = request.title || (parts.length > 1 ? parts.shift() : (request.kind === 'alert' ? (de ? 'Hinweis' : 'Notice') : (de ? 'Bitte bestätigen' : 'Please confirm')));
  const body = parts.join('\n\n');

  return createPortal((
    <div className="modal-overlay active portal-confirm-overlay" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) finish(false); }}>
      <div ref={cardRef} className="modal-card portal-confirm" role="alertdialog" aria-modal="true" aria-labelledby="portal-confirm-title" aria-describedby={body ? 'portal-confirm-text' : undefined}>
        <h2 id="portal-confirm-title">{heading}</h2>
        {body ? <p id="portal-confirm-text">{body}</p> : null}
        <div className="portal-confirm-actions">
          {request.kind === 'alert' ? null : (
            <button ref={cancelRef} type="button" className="btn-secondary" onClick={() => finish(false)}>{request.cancelLabel || (de ? 'Abbrechen' : 'Cancel')}</button>
          )}
          <button ref={confirmRef} type="button" className={request.danger ? 'btn-danger' : 'btn-primary'} onClick={() => finish(true)}>
            {request.confirmLabel || (request.kind === 'alert' ? 'OK' : (de ? 'Bestätigen' : 'Confirm'))}
          </button>
        </div>
      </div>
    </div>
  ), document.body);
}
