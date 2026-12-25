import React, { useEffect, useRef, useState } from 'react';

// 1.5.149: one tab bar for every page with tabs. Pills (styles: .svc-tabs in selfhosted.css).
// On a PC at most `max` tabs stand in the bar, the rest go into "More ▾" so the bar never wraps;
// the chosen tab from the menu takes the place of "More". On phones all tabs form one swipeable row.
// tabs: [{ key, label, count?, danger? }]
export default function PillTabs({ tabs = [], active, onChange, label = 'Tabs', className = '', max = 5, language = 'en' }) {
  const de = language === 'de';
  const [open, setOpen] = useState(false);
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && window.matchMedia?.('(max-width: 760px)').matches);
  const ref = useRef(null);
  useEffect(() => {
    const query = window.matchMedia?.('(max-width: 760px)');
    if (!query) return undefined;
    const update = () => setPhone(query.matches);
    query.addEventListener?.('change', update);
    return () => query.removeEventListener?.('change', update);
  }, []);
  useEffect(() => {
    if (!open) return undefined;
    const close = (event) => { if (!ref.current?.contains(event.target)) setOpen(false); };
    const key = (event) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', close); document.removeEventListener('keydown', key); };
  }, [open]);
  const overflow = !phone && tabs.length > max;
  const shown = overflow ? tabs.slice(0, max - 1) : tabs;
  const rest = overflow ? tabs.slice(max - 1) : [];
  const restActive = rest.find((item) => item.key === active);
  const tab = (item) => (
    <button key={item.key} type="button" role="tab" aria-selected={active === item.key} className={`svc-tab ${active === item.key ? 'active' : ''} ${item.danger ? 'is-danger' : ''}`.trim()} onClick={() => onChange(item.key)}>
      {item.label}{item.count !== undefined && item.count !== null ? <span className="pg-tab-count">{item.count}</span> : null}
    </button>
  );
  return (
    <nav ref={ref} className={`svc-tabs ${className}`.trim()} role="tablist" aria-label={label}>
      {shown.map(tab)}
      {rest.length ? (
        <span className="svc-tab-more">
          <button type="button" className={`svc-tab ${restActive ? 'active' : ''}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
            {restActive ? restActive.label : (de ? 'Mehr' : 'More')}
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg>
          </button>
          {open ? (
            <span className="svc-tab-menu" role="menu">
              {rest.map((item) => (
                <button key={item.key} type="button" role="menuitem" className={active === item.key ? 'active' : ''} onClick={() => { onChange(item.key); setOpen(false); }}>
                  {item.label}{item.count !== undefined && item.count !== null ? <span className="pg-tab-count">{item.count}</span> : null}
                </button>
              ))}
            </span>
          ) : null}
        </span>
      ) : null}
    </nav>
  );
}
