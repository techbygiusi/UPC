import React, { useId, useRef } from 'react';
import { ChapterNestContext, useChapterSection } from './chapterFrame.js';

/*
 * Shared layout for the account settings pages (user and administrator).
 * Each section shows its title/description in a side column and the
 * controls in a bordered panel with an optional action footer.
 */

export function SettingsPage({ children, className = '' }) {
  return <div className={`settings-v8 ${className}`.trim()}>{children}</div>;
}

export function SettingsSection({
  id,
  icon: IconComponent,
  title,
  description,
  children,
  footer,
  footerNote,
  onSubmit,
  className = ''
}) {
  const headingId = id ? `${id}-title` : undefined;
  const PanelTag = onSubmit ? 'form' : 'div';
  const sectionRef = useRef(null);
  const autoKey = useId();
  // 1.5.156: inside a chapter frame (a window with its own side menu) each section is a chapter of the side menu.
  const { chapter, hidden } = useChapterSection(id || autoKey, { title, description, icon: IconComponent }, sectionRef);
  return (
    <ChapterNestContext.Provider value>
    <section ref={sectionRef} data-chapter-key={id || autoKey} hidden={hidden || undefined} className={`settings-v8-section ${chapter ? 'is-chapter' : ''} ${className}`.trim()} aria-labelledby={headingId}>
      <header className="settings-v8-aside">
        {IconComponent ? <span className="settings-v8-icon"><IconComponent size={18} /></span> : null}
        <div>
          <h3 id={headingId}>{title}</h3>
          {description ? <p>{description}</p> : null}
        </div>
      </header>
      <PanelTag className="settings-v8-panel" onSubmit={onSubmit}>
        <div className="settings-v8-body">{children}</div>
        {footer ? (
          <div className="settings-v8-footer">
            <span className="settings-v8-footer-note">{footerNote || ''}</span>
            <div className="settings-v8-footer-actions">{footer}</div>
          </div>
        ) : null}
      </PanelTag>
    </section>
    </ChapterNestContext.Provider>
  );
}

export function SettingsField({ label, hint, children, className = '' }) {
  return (
    <label className={`settings-v8-field ${className}`.trim()}>
      <span className="settings-v8-label">{label}</span>
      {children}
      {hint ? <small className="settings-v8-hint">{hint}</small> : null}
    </label>
  );
}

export function SettingsRow({ title, description, children, className = '' }) {
  return (
    <div className={`settings-v8-row ${className}`.trim()}>
      <div className="settings-v8-row-text">
        <strong>{title}</strong>
        {description ? <small>{description}</small> : null}
      </div>
      <div className="settings-v8-row-control">{children}</div>
    </div>
  );
}

export function SettingsMessage({ tone = 'info', children }) {
  if (!children) return null;
  return <div className={`settings-v8-message is-${tone}`} role={tone === 'danger' ? 'alert' : 'status'}>{children}</div>;
}
