// 1.5.127: theme menu. One tile per theme with a small view in its colours and shapes, plus the
// tile "Custom" that opens the theme editor. Tiles take the corners of the active theme.
import React from 'react';
import { THEMES, EFFECTS, themeById, themeLabel } from '../themes/themeCss';
import { noiseImage, paperImage } from '../themes/themeData';
import { useAuth } from '../context/AuthContext';
import { editionBrand } from '../editions';

const TEXT = {
  de: { custom: 'Eigenes', customTile: 'Eigenes Theme', active: 'Aktiv', edit: 'Bearbeiten', isNew: 'Neu' },
  en: { custom: 'Custom', customTile: 'Custom theme', active: 'Active', edit: 'Edit', isNew: 'New' }
};

function bar(count, color, line, round) {
  return (
    <span className="upc-tt-bar">
      {Array.from({ length: 8 }, (_, index) => <i key={index} style={{ background: index < count ? color : line, '--r': round ? '1px' : '0px' }} />)}
    </span>
  );
}

/** Small portal view in the colours of a theme (fixed id or custom object). */
export function ThemeMini({ theme }) {
  const custom = theme && typeof theme === 'object' ? theme : null;
  const t = custom ? null : themeById(theme) || THEMES[0];
  const c = custom ? { bg: custom.colors.bg, surface: custom.colors.surface, chrome: custom.colors.chrome, line: custom.colors.line, heading: custom.colors.text } : t.c;
  const accent = custom ? custom.colors.accent : (t.pal ? '#c3bff5' : (t.fill || c.accent));
  const ok = custom ? custom.colors.ok : (t.pal ? '#aee3cb' : (t.ok || c.accent));
  const warn = custom ? custom.colors.warn : (t.pal ? '#ffcfa8' : c.warn);
  const danger = custom ? custom.colors.danger : (t.pal ? '#f9b8c5' : c.danger);
  const radius = custom ? custom.radius : (t.r || 0);
  const buttonRadius = custom ? custom.buttonRadius : (t.rb || 0);
  const r = radius ? Math.max(2, Math.round(radius / 3)) : 0;
  const br = buttonRadius ? Math.max(2, Math.round(buttonRadius / 3)) : 0;
  const flat = !custom && t.id === 'zeitung';
  const background = custom ? custom.background : ({ studio: 'noise', zeitung: 'paper' }[t.id] || 'plain');
  const font = custom ? custom.fonts.heading : (t.d || 'Chakra Petch');
  const barColor = custom ? accent : (t.bar || accent);
  const card = (content) => (
    <span className="upc-tt-card" style={{ background: c.surface, border: flat ? 0 : `1px solid ${c.line}`, borderTop: flat ? `2px solid ${c.heading}` : undefined, '--r': `${r}px`, paddingLeft: flat ? 0 : undefined }}>{content}</span>
  );
  // 1.5.145: a custom tile shows its background at the chosen strength
  const k = custom && Number.isFinite(Number(custom.backgroundStrength)) ? Number(custom.backgroundStrength) / 100 : 1;
  const pattern = !k ? {} : background === 'noise' ? { backgroundImage: noiseImage(k), backgroundSize: '120px' } : background === 'paper' ? { backgroundImage: paperImage(k), backgroundSize: '160px' } : {};
  return (
    <span className="upc-tt-view" style={{ background: c.bg, ...pattern }} aria-hidden="true">
      <span className="upc-tt-side" style={{ background: c.chrome || c.surface, border: flat ? 0 : `1px solid ${c.line}`, borderRight: `1px solid ${c.line}`, '--r': `${r}px` }}>
        <b style={{ background: accent, '--r': `${br}px` }} /><b style={{ background: c.line }} /><b style={{ background: c.line }} /><b style={{ background: c.line }} />
      </span>
      <span className="upc-tt-main">
        <span className="upc-tt-title" style={{ color: c.heading, fontFamily: `"${font}"` }}>{editionBrand()?.tileName || 'UPC'}<em style={{ color: custom ? accent : (t.dot || (t.pal ? c.accent : accent)) }}>.</em></span>
        <span className="upc-tt-cards">{card(bar(3, barColor, c.line, radius))}{card(bar(6, custom ? accent : (t.pal ? '#aed8f7' : barColor), c.line, radius))}</span>
        <span className="upc-tt-foot">
          <span className="upc-tt-dots"><i style={{ background: ok }} /><i style={{ background: warn }} /><i style={{ background: danger }} /></span>
          <span className="upc-tt-btn" style={{ background: accent, '--r': `${br}px` }} />
        </span>
      </span>
    </span>
  );
}

/**
 * value: active id ('custom' for the own theme). custom: the own theme (or null).
 * onSelect(id), onCustom(): open the editor. rounded: corners of the active theme.
 */
export default function ThemePicker({ value, custom, onSelect, onCustom, language = 'en', disabled = false, rounded = false }) {
  const text = TEXT[language] || TEXT.en;
  const { user } = useAuth();
  // 1.5.141: themes of an edition only while that edition runs
  const list = THEMES.filter((t) => !t.edition || t.edition === user?.edition?.id);
  return (
    <div className={`upc-theme-grid${rounded ? ' is-rounded' : ''}`} role="radiogroup" aria-label="Theme">
      {list.map((t) => (
        <button key={t.id} type="button" role="radio" aria-checked={value === t.id} disabled={disabled} className={`upc-tt${value === t.id ? ' active' : ''}`} onClick={() => onSelect(t.id)}>
          <ThemeMini theme={t.id} />
          <span className="upc-tt-name">{themeLabel(t.id, language)}{value === t.id ? <small>{text.active}</small> : null}</span>
        </button>
      ))}
      {custom ? (
        <button type="button" role="radio" aria-checked={value === 'custom'} disabled={disabled} className={`upc-tt${value === 'custom' ? ' active' : ''}`} onClick={() => (value === 'custom' ? onCustom() : onSelect('custom'))}>
          <ThemeMini theme={custom} />
          <span className="upc-tt-name">{custom.name}<small>{value === 'custom' ? text.active : ''}</small></span>
          <span className="upc-tt-edit" role="link" tabIndex={-1} onClick={(event) => { event.stopPropagation(); onCustom(); }}>{text.edit}</span>
        </button>
      ) : (
        <button type="button" className="upc-tt upc-tt-add" disabled={disabled} onClick={onCustom}>
          <span className="upc-tt-view upc-tt-plus"><span>+</span><small>{text.customTile}</small></span>
          <span className="upc-tt-name">{text.custom}<small className="muted">{text.isNew}</small></span>
        </button>
      )}
    </div>
  );
}

export function effectName(id, language = 'en') {
  const effect = EFFECTS.find((item) => item.id === id) || EFFECTS[0];
  return { name: language === 'de' ? effect.de : effect.en, text: language === 'de' ? effect.deText : effect.enText };
}
