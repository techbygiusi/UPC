import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRightIcon } from './Icons';

const pad = (value) => String(value).padStart(2, '0');

function parseMonth(value) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(value || ''));
  const now = new Date();
  if (!match) return { year: now.getFullYear(), month: now.getMonth() + 1 };
  return { year: Number(match[1]), month: Math.min(Math.max(Number(match[2]), 1), 12) };
}

function CalendarGlyph() {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3.5" y="5" width="17" height="15.5" rx="3" /><path d="M3.5 10h17M8 3v4M16 3v4" />
    </svg>
  );
}

/**
 * Month picker in the portal style (replaces the browser's own month popup).
 * `value` and the `onChange` event use the same "YYYY-MM" format as
 * <input type="month">, so it is a drop-in replacement.
 */
export default function MonthPicker({ value, onChange, language = 'en', allowFuture = false, label = '' }) {
  const locale = language === 'de' ? 'de-DE' : 'en-GB';
  const selected = parseMonth(value);
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(selected.year);
  const rootRef = useRef(null);
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;

  const names = useMemo(() => Array.from({ length: 12 }, (_, index) => ({
    short: new Intl.DateTimeFormat(locale, { month: 'short' }).format(new Date(2024, index, 1)).replace('.', ''),
    long: new Intl.DateTimeFormat(locale, { month: 'long' }).format(new Date(2024, index, 1))
  })), [locale]);

  useEffect(() => { if (open) setYear(selected.year); }, [open, selected.year]);
  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event) => { if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false); };
    const onKey = (event) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('touchstart', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('touchstart', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const pick = (nextYear, nextMonth) => {
    onChange?.({ target: { value: `${nextYear}-${pad(nextMonth)}` } });
    setOpen(false);
  };
  const isFuture = (y, m) => !allowFuture && (y > currentYear || (y === currentYear && m > currentMonth));
  const canNextYear = allowFuture || year < currentYear;

  return (
    <span className={`month-picker ${open ? 'open' : ''}`} ref={rootRef}>
      <button type="button" className="month-picker-trigger" onClick={() => setOpen((current) => !current)} aria-haspopup="dialog" aria-expanded={open} aria-label={label || undefined}>
        <span>{names[selected.month - 1].long} {selected.year}</span>
        <CalendarGlyph />
      </button>
      {open ? (
        <div className="month-picker-popover" role="dialog" aria-label={label || (language === 'de' ? 'Monat wählen' : 'Select month')}>
          <div className="month-picker-year">
            <button type="button" className="month-picker-nav prev" onClick={() => setYear((current) => current - 1)} aria-label={language === 'de' ? 'Vorheriges Jahr' : 'Previous year'}><ChevronRightIcon size={16} /></button>
            <strong>{year}</strong>
            <button type="button" className="month-picker-nav" onClick={() => setYear((current) => current + 1)} disabled={!canNextYear} aria-label={language === 'de' ? 'Nächstes Jahr' : 'Next year'}><ChevronRightIcon size={16} /></button>
          </div>
          <div className="month-picker-grid">
            {names.map((name, index) => {
              const month = index + 1;
              const active = year === selected.year && month === selected.month;
              const today = year === currentYear && month === currentMonth;
              return (
                <button
                  key={month}
                  type="button"
                  className={`month-picker-month ${active ? 'active' : ''} ${today ? 'today' : ''}`}
                  onClick={() => pick(year, month)}
                  disabled={isFuture(year, month)}
                  aria-pressed={active}
                  title={`${name.long} ${year}`}
                >{name.short}</button>
              );
            })}
          </div>
          <div className="month-picker-footer">
            <button type="button" className="month-picker-today" onClick={() => pick(currentYear, currentMonth)}>{language === 'de' ? 'Aktueller Monat' : 'Current month'}</button>
          </div>
        </div>
      ) : null}
    </span>
  );
}
