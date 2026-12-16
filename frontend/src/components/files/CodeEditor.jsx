import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CloseIcon, SearchIcon } from '../Icons';
import { highlight, languageOf } from './highlight';

const HIGHLIGHT_LIMIT = 200000; // characters; larger files stay plain so typing stays fast

/**
 * 1.5.3: the text editor of the file manager. A textarea for typing, a coloured copy of
 * the text behind it, line numbers, search (Ctrl/Cmd+F) and save (Ctrl/Cmd+S).
 */
export default function CodeEditor({ value, onChange, name, readOnly = false, onSave, tx }) {
  const area = useRef(null);
  const paint = useRef(null);
  const gutter = useRef(null);
  const findInput = useRef(null);
  const [find, setFind] = useState(null); // null = closed, otherwise the search text
  const [hit, setHit] = useState(0);
  const language = useMemo(() => languageOf(name), [name]);
  const html = useMemo(() => (value.length <= HIGHLIGHT_LIMIT && language !== 'text' ? `${highlight(value, language)}\n` : null), [value, language]);
  const lines = useMemo(() => {
    let count = 1;
    for (let i = 0; i < value.length; i += 1) if (value.charCodeAt(i) === 10) count += 1;
    return count;
  }, [value]);
  const numbers = useMemo(() => Array.from({ length: lines }, (_, index) => index + 1).join('\n'), [lines]);

  const matches = useMemo(() => {
    if (!find) return [];
    const found = [];
    const hay = value.toLowerCase();
    const needle = find.toLowerCase();
    for (let at = hay.indexOf(needle); at !== -1 && found.length < 5000; at = hay.indexOf(needle, at + needle.length)) found.push(at);
    return found;
  }, [find, value]);

  const sync = () => {
    const el = area.current;
    if (!el) return;
    if (paint.current) { paint.current.scrollTop = el.scrollTop; paint.current.scrollLeft = el.scrollLeft; }
    if (gutter.current) gutter.current.scrollTop = el.scrollTop;
  };
  useEffect(sync, [html]);

  const show = (index) => {
    const el = area.current;
    if (!el || !matches.length) return;
    const at = matches[((index % matches.length) + matches.length) % matches.length];
    setHit(((index % matches.length) + matches.length) % matches.length);
    el.focus();
    el.setSelectionRange(at, at + find.length);
    // Bring the line of the match into view.
    const line = value.slice(0, at).split('\n').length - 1;
    const lineHeight = parseFloat(getComputedStyle(el).lineHeight) || 20;
    el.scrollTop = Math.max(0, line * lineHeight - el.clientHeight / 2);
    sync();
    findInput.current?.focus();
  };

  const onKeyDown = (event) => {
    const mod = event.ctrlKey || event.metaKey;
    if (mod && event.key.toLowerCase() === 's') { event.preventDefault(); if (!readOnly) onSave?.(); }
    if (mod && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      const el = area.current;
      const picked = el && el.selectionEnd > el.selectionStart ? value.slice(el.selectionStart, Math.min(el.selectionEnd, el.selectionStart + 100)) : '';
      setFind((current) => (picked && !picked.includes('\n') ? picked : current || ''));
      setTimeout(() => { findInput.current?.focus(); findInput.current?.select(); }, 0);
    }
    if (event.key === 'Escape' && find !== null) { event.preventDefault(); event.stopPropagation(); setFind(null); area.current?.focus(); }
  };

  return (
    <div className="fm-code" onKeyDown={onKeyDown}>
      {find !== null ? (
        <div className="fm-find">
          <SearchIcon size={15} />
          <input
            ref={findInput}
            value={find}
            onChange={(event) => { setFind(event.target.value); setHit(0); }}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); show(hit + (event.shiftKey ? -1 : 1)); } }}
            placeholder={tx('Find in file', 'In Datei suchen')}
            aria-label={tx('Find in file', 'In Datei suchen')}
          />
          <span className="fm-find-count" aria-live="polite">{find ? (matches.length ? `${Math.min(hit + 1, matches.length)} / ${matches.length}` : tx('No match', 'Kein Treffer')) : ''}</span>
          <button type="button" className="fm-icon-btn" onClick={() => show(hit - 1)} disabled={!matches.length} aria-label={tx('Previous match', 'Vorheriger Treffer')} title={tx('Previous match', 'Vorheriger Treffer')}>↑</button>
          <button type="button" className="fm-icon-btn" onClick={() => show(hit + 1)} disabled={!matches.length} aria-label={tx('Next match', 'Nächster Treffer')} title={tx('Next match', 'Nächster Treffer')}>↓</button>
          <button type="button" className="fm-icon-btn" onClick={() => { setFind(null); area.current?.focus(); }} aria-label={tx('Close search', 'Suche schließen')} title={tx('Close search', 'Suche schließen')}><CloseIcon size={14} /></button>
        </div>
      ) : null}
      <div className="fm-code-body">
        <div className="fm-code-gutter" ref={gutter} aria-hidden="true">{numbers}</div>
        <div className={`fm-code-stack ${html ? 'is-painted' : ''}`}>
          {html ? <pre className="fm-code-paint" ref={paint} aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} /> : null}
          <textarea
            ref={area}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onScroll={sync}
            readOnly={readOnly}
            spellCheck={false}
            wrap="off"
            autoCapitalize="off"
            autoCorrect="off"
            aria-label={name}
          />
        </div>
      </div>
    </div>
  );
}
