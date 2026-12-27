import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChapterNestContext, useChapterSection } from './chapterFrame.js';
import { createPortal } from 'react-dom';
import { MoreIcon, ArrowLeftIcon, ChevronRightIcon } from './Icons';

export function StatCard({ label, value, hint, tone = 'neutral' }) {
  return (
    <div className={`stat-card tone-${tone}`}>
      <span className="stat-label">{label}</span>
      <strong className="stat-value">{value}</strong>
      {hint ? <small className="stat-hint">{hint}</small> : null}
    </div>
  );
}

export function SectionCard({ title, subtitle, action, lead = null, before = null, children, className = '' }) {
  const hasHeader = !!(title || subtitle || action || lead);
  const hasContent = children !== null && children !== undefined && children !== false;
  // 1.5.156: inside a chapter frame (a window with its own side menu) cards with a title can be chapters of the side menu
  const cardRef = useRef(null);
  const cardKey = useId();
  const { chapter, hidden } = useChapterSection(cardKey, { title, description: subtitle }, cardRef, 'card');
  return (
    <ChapterNestContext.Provider value>
    <section ref={cardRef} data-chapter-key={cardKey} hidden={hidden || undefined} className={`section-card ${hasHeader ? 'has-header' : ''} ${chapter ? 'is-chapter' : ''} ${className}`.replace(/\s+/g, ' ').trim()}>
      {hasHeader ? (
        <header className="section-card-header">
          <div>
            {title ? <h2>{title}</h2> : null}
            {subtitle ? <p>{subtitle}</p> : null}
            {lead}
          </div>
          {action ? <div className="section-card-action">{action}</div> : null}
        </header>
      ) : null}
      {/* The content wrapper is layout-neutral (display: contents) unless a page
          places the heading outside the panel (ui-elevated-panels). */}
      {/* 1.5.149: switch cards (SwitchCards) stand between the heading and the panel, never inside it */}
      {before}
      {hasHeader ? (hasContent ? <div className="section-card-content">{children}</div> : null) : children}
    </section>
    </ChapterNestContext.Provider>
  );
}

/**
 * 1.5.149: a switch as a card of its own (no box in a box). Title and switch on top, the explanation below.
 * Several of them sit side by side in SwitchCards and move below each other on narrow screens.
 * Without onChange the card shows children (for example a select) in place of the switch.
 */
export function SwitchCards({ children, className = '' }) {
  return <div className={`switch-cards ${className}`.trim()}>{children}</div>;
}

export function SwitchCard({ title, hint, checked, onChange, disabled = false, icon = null, tone = '', className = '', children = null }) {
  const isSwitch = typeof onChange === 'function';
  return (
    <div className={`switch-card ${isSwitch && checked ? 'is-on' : ''} ${tone ? `is-${tone}` : ''} ${className}`.replace(/\s+/g, ' ').trim()}>
      <div className="switch-card-head">
        {icon ? <span className="switch-card-icon" aria-hidden="true">{icon}</span> : null}
        <strong>{title}</strong>
        {isSwitch ? (
          <button type="button" role="switch" aria-checked={!!checked} aria-label={title} disabled={disabled} className={`toggle-clean ${checked ? 'active' : ''}`} onClick={() => onChange(!checked)}><span /></button>
        ) : null}
      </div>
      {hint ? <small>{hint}</small> : null}
      {!isSwitch && children ? <div className="switch-card-body">{children}</div> : null}
    </div>
  );
}

/**
 * Section on the service detail page: heading and text sit directly on the
 * page (like the Backups page), the content below is one flat panel without
 * nested boxes.
 */
export function DetailPanel({ title, hint, action, children, className = '' }) {
  return (
    <SectionCard title={title} subtitle={hint} action={action} className={`svc-section ${className}`.trim()}>
      {children}
    </SectionCard>
  );
}

export function EmptyState({ title, text, action }) {
  return (
    <div className="empty-state-clean">
      <h3>{title}</h3>
      <p>{text}</p>
      {action ? <div className="empty-state-action">{action}</div> : null}
    </div>
  );
}

/** 1.5.158: the state of a server as a word in the language of the portal (the API answers "running" or "stopped"). */
export function statusLabel(status, de) {
  const value = String(status || '').toLowerCase();
  if (!value) return '—';
  if (value.includes('run')) return de ? 'Läuft' : 'Running';
  if (value.includes('stop')) return de ? 'Gestoppt' : 'Stopped';
  if (value.includes('pause') || value.includes('suspend')) return de ? 'Pausiert' : 'Paused';
  if (value === 'unknown') return de ? 'Unbekannt' : 'Unknown';
  return status;
}

export function StatusBadge({ status }) {
  const normalized = String(status || '').toLowerCase();
  let tone = 'neutral';
  let label = status || 'Unknown';

  if (normalized.includes('run') || normalized === 'online' || normalized === 'ok') {
    tone = 'success';
    label = 'Running';
  } else if (normalized.includes('stop') || normalized === 'offline') {
    tone = 'danger';
    label = 'Stopped';
  } else if (normalized.includes('maint')) {
    tone = 'warning';
    label = 'Maintenance';
  } else if (normalized.includes('pend') || normalized.includes('build') || normalized.includes('start')) {
    tone = 'neutral';
    label = status;
  }

  return <span className={`status-badge ${tone}`}>{label}</span>;
}

export function InlineNotice({ tone = 'info', children, persistent = false }) {
  const [visible, setVisible] = useState(true);
  const plainText = useMemo(() => {
    if (typeof children === 'string' || typeof children === 'number') return String(children);
    return '';
  }, [children]);
  const connectivityIssue = /(?:not reachable|unreachable|offline|connection refused|refused the connection|timed out|timeout|could not be resolved|backend unavailable|backend is unavailable|nicht erreichbar|verbindung abgelehnt|zeitüberschreitung|konnte nicht aufgelöst werden|ist offline)/i.test(plainText);

  useEffect(() => {
    setVisible(true);
    if (persistent || connectivityIssue) return undefined;
    const timeout = tone === 'success' ? 10000 : tone === 'danger' ? 30000 : 0;
    if (!timeout) return undefined;
    const timer = window.setTimeout(() => setVisible(false), timeout);
    return () => window.clearTimeout(timer);
  }, [tone, children, persistent, connectivityIssue]);

  if (!visible) return null;
  return <div className={`inline-notice ${tone}`} data-persistent={persistent || connectivityIssue ? 'true' : undefined}>{children}</div>;
}

/**
 * "⋯" button with a small menu for secondary actions of a tile.
 * items: { key, label, icon, onClick, danger, disabled } or { separator: true }
 */
export function ActionMenu({ label = 'More actions', items = [] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const panelRef = useRef(null);
  // 1.5.119: the panel is drawn on document.body with a fixed position, so a card or list with overflow hidden
  // can no longer cut it off. It opens below the button, or above it when there is no room below.
  const [position, setPosition] = useState(null);
  useLayoutEffect(() => {
    if (!open) { setPosition(null); return undefined; }
    const place = () => {
      const trigger = ref.current?.getBoundingClientRect();
      const panel = panelRef.current;
      if (!trigger || !panel) return;
      const width = panel.offsetWidth;
      const height = panel.offsetHeight;
      const gap = 6;
      const below = window.innerHeight - trigger.bottom - gap;
      const top = below >= height || trigger.top - gap < height ? Math.min(trigger.bottom + gap, Math.max(8, window.innerHeight - height - 8)) : trigger.top - gap - height;
      const left = Math.min(Math.max(8, trigger.right - width), window.innerWidth - width - 8);
      setPosition({ top: Math.max(8, top), left });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const close = (event) => {
      if (ref.current?.contains(event.target) || panelRef.current?.contains(event.target)) return;
      setOpen(false);
    };
    const key = (event) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('touchstart', close);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('touchstart', close);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  // No leading, trailing or doubled separators.
  const list = items.filter(Boolean).filter((item, index, all) => !item.separator
    || (index > 0 && index < all.length - 1 && !all[index - 1].separator));
  if (!list.some((item) => !item.separator)) return null;
  return (
    <div className={`action-menu ${open ? 'open' : ''}`} ref={ref}>
      <button type="button" className="action-menu-trigger" aria-haspopup="menu" aria-expanded={open} aria-label={label} title={label} onClick={() => setOpen((value) => !value)}>
        <MoreIcon size={18} />
      </button>
      {open ? createPortal(
        <div className="action-menu-panel action-menu-floating" role="menu" ref={panelRef}
          style={{ position: 'fixed', top: position ? position.top : -9999, left: position ? position.left : -9999, right: 'auto', bottom: 'auto', zIndex: 3000, visibility: position ? 'visible' : 'hidden' }}>
          {list.map((item, index) => (item.separator
            ? <div key={`separator-${index}`} className="action-menu-separator" role="separator" />
            : (
              <button
                key={item.key || item.label}
                type="button"
                role="menuitem"
                className={`action-menu-item ${item.danger ? 'danger' : ''}`}
                disabled={item.disabled}
                onClick={() => { setOpen(false); item.onClick?.(); }}
              >
                {item.icon ? <span className="action-menu-icon" aria-hidden="true">{item.icon}</span> : null}
                <span>{item.label}</span>
              </button>
            )))}
        </div>,
        document.body
      ) : null}
    </div>
  );
}

/** Breadcrumb back navigation: "← Services › current page". */
export function Breadcrumb({ parent, current, onBack, backLabel }) {
  return (
    <nav className="portal-breadcrumb" aria-label="Breadcrumb">
      <button type="button" data-nav data-leaves-form className="portal-breadcrumb-back" onClick={onBack} aria-label={backLabel || parent}>
        <ArrowLeftIcon size={16} />
      </button>
      <button type="button" data-nav data-leaves-form className="portal-breadcrumb-link" onClick={onBack}>{parent}</button>
      {current ? <><ChevronRightIcon size={14} className="portal-breadcrumb-sep" /><span className="portal-breadcrumb-current">{current}</span></> : null}
    </nav>
  );
}
