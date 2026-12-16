import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ClockIcon } from './Icons';

// 1.5.35: time field in the look of PortalSelect. Replaces <input type="time">, whose picker
// is drawn by the browser (unstyled list on Android, own look on every system). The value
// stays "HH:MM" and onChange gets an event-like object, so callers keep their handlers.
const pad = (n) => String(n).padStart(2, '0');
const HOURS = Array.from({ length: 24 }, (_, i) => pad(i));
const MINUTES = Array.from({ length: 60 }, (_, i) => pad(i));

function splitTime(value) {
  const match = /^(\d{1,2}):(\d{1,2})/.exec(String(value || ''));
  if (!match) return { h: '', m: '' };
  return { h: pad(Math.min(23, Number(match[1]))), m: pad(Math.min(59, Number(match[2]))) };
}

export default function TimePicker({ value, onChange, disabled = false, required = false, className = '', id, name, 'aria-label': ariaLabel, title }) {
  const rootRef = useRef(null);
  const buttonRef = useRef(null);
  const menuRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState({});
  const { h, m } = splitTime(value);

  const measure = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const gap = 6;
    const width = Math.max(180, Math.min(rect.width, 260));
    const below = window.innerHeight - rect.bottom - gap - 10;
    const above = rect.top - gap - 10;
    const maxHeight = Math.max(160, Math.min(300, Math.max(below, above)));
    const useAbove = below < 220 && above > below;
    const left = Math.max(10, Math.min(rect.left, window.innerWidth - width - 10));
    setMenuStyle(useAbove
      ? { left, width, height: maxHeight, bottom: Math.max(10, window.innerHeight - rect.top + gap) }
      : { left, width, height: maxHeight, top: rect.bottom + gap });
  };

  useLayoutEffect(() => {
    if (!open) return;
    measure();
  }, [open]);

  // The selected hour and minute start in view.
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      menuRef.current?.querySelectorAll('.portal-time-col').forEach((col) => {
        const selected = col.querySelector('.selected');
        if (selected) col.scrollTop = selected.offsetTop - col.clientHeight / 2 + selected.offsetHeight / 2;
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const closeOnOutside = (event) => {
      if (rootRef.current?.contains(event.target) || menuRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    const onScroll = (event) => {
      if (menuRef.current && event.target instanceof Node && menuRef.current.contains(event.target)) return;
      const rect = buttonRef.current?.getBoundingClientRect();
      if (!rect || rect.bottom < 0 || rect.top > window.innerHeight) { setOpen(false); return; }
      measure();
    };
    const onKey = (event) => { if (event.key === 'Escape') { setOpen(false); buttonRef.current?.focus(); } };
    const onResize = () => setOpen(false);
    document.addEventListener('pointerdown', closeOnOutside);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  const emit = (next) => {
    const target = { value: next, name, id };
    onChange?.({ target, currentTarget: target, type: 'change' });
  };
  const pickHour = (hour) => emit(`${hour}:${m || '00'}`);
  const pickMinute = (minute) => { emit(`${h || '00'}:${minute}`); setOpen(false); buttonRef.current?.focus(); };

  // Arrow keys on the closed field change the minute (Shift: hour), like a native time field.
  const onKeyDown = (event) => {
    if (disabled) return;
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setOpen((c) => !c); return; }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const step = event.key === 'ArrowUp' ? 1 : -1;
      const total = (Number(h || 0) * 60 + Number(m || 0) + (event.shiftKey ? 60 : 1) * step + 1440) % 1440;
      emit(`${pad(Math.floor(total / 60))}:${pad(total % 60)}`);
    }
  };

  const column = (items, current, pick, label) => (
    <div className="portal-time-col" role="listbox" aria-label={label}>
      {items.map((item) => (
        <button
          type="button"
          key={item}
          role="option"
          aria-selected={item === current}
          className={`portal-select-option portal-time-option${item === current ? ' selected' : ''}`}
          onClick={() => pick(item)}
        >
          <span>{item}</span>
        </button>
      ))}
    </div>
  );

  const menu = open && typeof document !== 'undefined' ? createPortal(
    <div ref={menuRef} className="portal-select-menu portal-time-menu" style={menuStyle}>
      {column(HOURS, h, pickHour, 'Hour')}
      {column(MINUTES, m, pickMinute, 'Minute')}
    </div>,
    document.body
  ) : null;

  return (
    <div ref={rootRef} className={`portal-select portal-time${open ? ' open' : ''}${disabled ? ' disabled' : ''}`} data-required={required ? 'true' : undefined}>
      <button
        ref={buttonRef}
        id={id}
        type="button"
        className={`portal-select-trigger${className ? ` ${className}` : ''}`}
        disabled={disabled}
        title={title}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-required={required || undefined}
        onClick={() => setOpen((c) => !c)}
        onKeyDown={onKeyDown}
      >
        <span className={`portal-select-value${h ? '' : ' placeholder'}`}>{h ? `${h}:${m}` : '--:--'}</span>
        <ClockIcon size={16} className="portal-select-chevron portal-time-icon" />
      </button>
      {name ? <input type="hidden" name={name} value={h ? `${h}:${m}` : ''} /> : null}
      {menu}
    </div>
  );
}
