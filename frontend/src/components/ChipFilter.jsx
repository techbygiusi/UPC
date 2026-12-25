import React from 'react';
import PortalSelect from './PortalSelect';
import { readStoredLanguage } from './LanguageSwitch';
import { translatePortalText } from '../i18n';

/**
 * 1.5.153: a filter as a row of chips; on phones (up to 760 px) the same filter is one dropdown
 * over the full width instead of chips that wrap over several rows (CSS: .chip-filter-* in selfhosted.css).
 * options: [{ value, label, count }] (count optional, shown as "Label · 3" in the dropdown).
 */
export default function ChipFilter({ options, value, onChange, label = '', className = '' }) {
  // 1.5.153: "All · 5" is one text, so the page translation does not find "All" in it: translate the label first
  const shown = (text) => (typeof text === 'string' ? translatePortalText(text, readStoredLanguage()) : text);
  return (
    <>
      <div className={`app-store-categories chip-filter-chips ${className}`.trim()} role="tablist" aria-label={label || undefined}>
        {options.map((option) => (
          <button key={option.value} type="button" role="tab" aria-selected={value === option.value} className={`app-store-chip ${value === option.value ? 'active' : ''}`} onClick={() => onChange(option.value)}>
            {option.label}{option.count !== undefined && option.count !== null ? <> <span className="admin-filter-count">{option.count}</span></> : null}
          </button>
        ))}
      </div>
      <div className="chip-filter-select">
        <PortalSelect className="toolbar-filter-select" value={value} onChange={(event) => onChange(event.target.value)} aria-label={label || undefined}>
          {options.map((option) => (
            <option key={option.value} value={option.value}>{option.count !== undefined && option.count !== null ? `${shown(option.label)} · ${option.count}` : option.label}</option>
          ))}
        </PortalSelect>
      </div>
    </>
  );
}
