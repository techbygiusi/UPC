import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useChapterTabs } from './chapterFrame.js';

// 1.5.149: one tab bar for every page with tabs. Pills (styles: .svc-tabs in selfhosted.css).
// On a PC at most `max` tabs stand in the bar, the rest go into "More ▾" so the bar never wraps;
// the chosen tab from the menu takes the place of "More". On phones all tabs form one swipeable row.
// 1.5.153: the menu opens in document.body with a fixed position (like PortalSelect). Inside a card
// with overflow hidden (App Store › Edit app) the menu was cut off and "More" seemed to do nothing.
// tabs: [{ key, label, count?, danger? }]
// 1.5.156: inside a chapter frame (a window with its own side menu) the tabs go into the side menu of the window.
export default function PillTabs(props) {
  const taken = useChapterTabs({ tabs: props.tabs || [], active: props.active, onChange: props.onChange, label: props.label });
  if (taken) return null;
  return <PillTabsBar {...props} />;
}

function PillTabsBar({ tabs = [], active, onChange, label = 'Tabs', className = '', max = 5, language = 'en' }) {
  const de = language === 'de';
  const [open, setOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState(null);
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(max-width: 760px)').matches);
  const ref = useRef(null);
  const buttonRef = useRef(null);
  const menuRef = useRef(null);
  useEffect(() => {
    const query = window.matchMedia?.('(max-width: 760px)');
    if (!query) return undefined;
    const update = () => setPhone(query.matches);
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);
  const measure = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const gap = 6;
    const width = rect.width;
    const left = Math.max(10, Math.min(rect.left, window.innerWidth - width - 10));
    const below = window.innerHeight - rect.bottom - gap - 10;
    const above = rect.top - gap - 10;
    const useAbove = below < 180 && above > below;
    setMenuStyle(useAbove
      ? { left, minWidth: width, maxHeight: Math.max(120, above), bottom: window.innerHeight - rect.top + gap }
      : { left, minWidth: width, maxHeight: Math.max(120, below), top: rect.bottom + gap });
  };
  useLayoutEffect(() => { if (open) measure(); }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const close = (event) => { if (!ref.current?.contains(event.target) && !menuRef.current?.contains(event.target)) setOpen(false); };
    const key = (event) => { if (event.key === 'Escape') setOpen(false); };
    const scroll = (event) => {
      if (menuRef.current && event.target instanceof Node && menuRef.current.contains(event.target)) return;
      const rect = buttonRef.current?.getBoundingClientRect();
      if (!rect || rect.bottom < 0 || rect.top > window.innerHeight) { setOpen(false); return; }
      measure();
    };
    const resize = () => setOpen(false);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', key);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', resize);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', key);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', resize);
    };
  }, [open]);
  const overflow = !phone && tabs.length > max;
  useEffect(() => { if (!overflow) setOpen(false); }, [overflow]);
  const shown = overflow ? tabs.slice(0, max - 1) : tabs;
  const rest = overflow ? tabs.slice(max - 1) : [];
  const restActive = rest.find((item) => item.key === active);
  const tab = (item) => (
    <button key={item.key} type="button" role="tab" aria-selected={active === item.key} className={`svc-tab ${active === item.key ? 'active' : ''} ${item.danger ? 'is-danger' : ''}`.trim()} onClick={() => onChange(item.key)}>
      {item.label}{item.count !== undefined && item.count !== null ? <span className="pg-tab-count">{item.count}</span> : null}
    </button>
  );
  const menu = open && menuStyle && typeof document !== 'undefined' ? createPortal(
    <div ref={menuRef} className="svc-tab-menu" role="menu" aria-label={label} style={menuStyle}>
      {rest.map((item) => (
        <button key={item.key} type="button" role="menuitem" className={active === item.key ? 'active' : ''} onClick={() => { onChange(item.key); setOpen(false); buttonRef.current?.focus(); }}>
          {item.label}{item.count !== undefined && item.count !== null ? <span className="pg-tab-count">{item.count}</span> : null}
        </button>
      ))}
    </div>,
    document.body
  ) : null;
  return (
    <nav ref={ref} className={`svc-tabs ${className}`.trim()} role="tablist" aria-label={label}>
      {shown.map(tab)}
      {rest.length ? (
        <span className="svc-tab-more">
          <button ref={buttonRef} type="button" className={`svc-tab ${restActive ? 'active' : ''}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
            {restActive ? restActive.label : (de ? 'Mehr' : 'More')}
            {restActive && restActive.count !== undefined && restActive.count !== null ? <span className="pg-tab-count">{restActive.count}</span> : null}
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
          </button>
        </span>
      ) : null}
      {menu}
    </nav>
  );
}
