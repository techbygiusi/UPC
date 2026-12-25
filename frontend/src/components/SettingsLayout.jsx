import React, { useEffect, useRef, useState } from 'react';
import PillTabs from './PillTabs';

/*
 * Shared layout for the account settings pages (user and administrator).
 * Each section shows its title/description in a side column and the
 * controls in a bordered panel with an optional action footer.
 */

export function SettingsPage({ children, className = '' }) {
  return <div className={`settings-v8 ${className}`.trim()}>{children}</div>;
}

/**
 * 1.5.153: settings pages in tabs. tabs: [{ key, label, content }]. All panels stay mounted (unsaved input survives a
 * change of the tab); the others are hidden. The event "upc-show-settings-tab" from inside a panel shows its tab
 * (a jump from the search to a field in a hidden panel, see settingsSearch.js).
 */
export function SettingsTabs({ tabs = [], language = 'en', label = '' }) {
  const list = tabs.filter(Boolean);
  const [active, setActive] = useState(() => {
    // back from connecting Pocket ID: its result stands in the security tab (OidcSettingsPanels.jsx)
    try { if (window.sessionStorage.getItem('hp-sso-result') && list.some((item) => item.key === 'security')) return 'security'; } catch (_) { /* storage unavailable */ }
    return list[0]?.key;
  });
  const ref = useRef(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const show = (event) => {
      const key = event.target.closest?.('[data-settings-tab]')?.dataset.settingsTab;
      if (key) setActive(key);
    };
    node.addEventListener('upc-show-settings-tab', show);
    return () => node.removeEventListener('upc-show-settings-tab', show);
  }, []);
  const current = list.some((item) => item.key === active) ? active : list[0]?.key;
  return (
    <div className="settings-v8-tabs" ref={ref}>
      <PillTabs tabs={list.map(({ key, label: name }) => ({ key, label: name }))} active={current} onChange={setActive} language={language} label={label || (language === 'de' ? 'Einstellungen' : 'Settings')} />
      {list.map((item) => <div key={item.key} className="settings-v8-tabpanel" role="tabpanel" data-settings-tab={item.key} hidden={item.key !== current}>{item.content}</div>)}
    </div>
  );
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
  return (
    <section className={`settings-v8-section ${className}`.trim()} aria-labelledby={headingId}>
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
