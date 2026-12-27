import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { readStoredLanguage } from './LanguageSwitch';
import { portalConfirm } from '../services/confirm';
import { NoChapterFrame } from './chapterFrame.js';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// 1.4.199: keyboard handling. The focus moves into the dialog when it opens, Tab stays
// inside it, and the focus returns to the element that opened it. The dialog is named by its title.
// 1.5.12: hideTitle keeps the title for screen readers only (when the content starts with its own head).
// 1.5.24: hideClose drops the X in the header for dialogs whose content has its own Cancel/Close button
// (Escape and a click on the backdrop still close).
export default function Modal({ title, children, onClose, className = '', disableBackdropClose = false, closeLabel = '', hideTitle = false, hideClose = false }) {
  const cardRef = useRef(null);
  const titleId = useId();
  // 1.5.158: Escape, the X and a click beside the dialog ask first when something was typed into its form.
  // Cancel stays without a question.
  const typedRef = useRef(false);
  const askingRef = useRef(false);
  const closeSafely = async () => {
    if (askingRef.current) return;
    if (typedRef.current) {
      askingRef.current = true;
      const de = readStoredLanguage() === 'de';
      const ok = await portalConfirm(de ? 'Deine Eingaben gehen dabei verloren.' : 'What you entered will be lost.', {
        title: de ? 'Eingaben verwerfen?' : 'Discard your input?', confirmLabel: de ? 'Verwerfen' : 'Discard', cancelLabel: de ? 'Weiter bearbeiten' : 'Keep editing', danger: true
      });
      askingRef.current = false;
      if (!ok) return;
    }
    onClose?.();
  };
  const markTyped = (event) => {
    const field = event.target;
    if (field?.closest?.('form') && !field.matches('[type="search"], [data-no-guard]')) typedRef.current = true;
  };
  const onCloseRef = useRef(closeSafely);
  onCloseRef.current = closeSafely;

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement;
    document.body.style.overflow = 'hidden';
    document.body.classList.add('modal-open');

    // Keep a field that asked for the focus itself (autoFocus); otherwise take the first control of the content.
    const focusTimer = window.setTimeout(() => {
      const card = cardRef.current;
      if (!card || card.contains(document.activeElement)) return;
      const candidates = [...card.querySelectorAll(FOCUSABLE)].filter((element) => element.offsetParent !== null);
      let target = candidates.find((element) => !element.closest('.modal-header')) || candidates[0] || card;
      // On touch devices a focused text field would open the keyboard over the dialog at once.
      let touch = false;
      try { touch = window.matchMedia('(pointer: coarse)').matches; } catch (_) { /* noop */ }
      if (touch && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) target = card;
      try { target.focus({ preventScroll: true }); } catch (_) { /* noop */ }
    }, 30);

    const onKeyDown = (event) => {
      // A confirmation dialog above this one handles its own keys.
      if (document.querySelector('.portal-confirm-overlay')) return;
      if (event.key === 'Escape') { onCloseRef.current?.(); return; }
      if (event.key !== 'Tab') return;
      const card = cardRef.current;
      if (!card) return;
      const focusable = [...card.querySelectorAll(FOCUSABLE)].filter((element) => element.offsetParent !== null);
      if (!focusable.length) { event.preventDefault(); return; }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!card.contains(document.activeElement)) { event.preventDefault(); first.focus(); }
      else if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      window.clearTimeout(focusTimer);
      document.body.style.overflow = previousOverflow;
      document.body.classList.remove('modal-open');
      window.removeEventListener('keydown', onKeyDown);
      try { if (previousFocus && document.contains(previousFocus)) previousFocus.focus({ preventScroll: true }); } catch (_) { /* noop */ }
    };
  }, []);

  const handleBackdrop = (event) => {
    if (disableBackdropClose) return;
    if (event.target === event.currentTarget) closeSafely();
  };

  const modal = (
    <div className="modal-overlay active" role="dialog" aria-modal="true" aria-labelledby={titleId} onMouseDown={handleBackdrop}>
      <div ref={cardRef} className={`modal-card ${className}`.trim()} tabIndex={-1} onInput={markTyped}>
        <div className="sheet-handle" aria-hidden="true"></div>
        <div className={`modal-header ${hideTitle ? 'is-title-hidden' : ''}`.trim()}>
          <div className="modal-title-block">
            <h2 id={titleId} className={hideTitle ? 'visually-hidden' : undefined}>{title}</h2>
          </div>
          {hideClose ? null : (
            <button type="button" className="icon-button" onClick={closeSafely} aria-label={closeLabel || (readStoredLanguage() === 'de' ? 'Schließen' : 'Close')}>
              <span className="modal-close-icon" aria-hidden="true"></span>
            </button>
          )}
        </div>
        {children}
      </div>
    </div>
  );

  // Render dialogs at document level so fixed positioning cannot be trapped by
  // card-level backdrop filters, transforms or stacking contexts.
  // 1.5.156: tabs inside a popup stay in the popup (no chapter frame)
  const framed = <NoChapterFrame>{modal}</NoChapterFrame>;
  return typeof document !== 'undefined' ? createPortal(framed, document.body) : framed;
}
