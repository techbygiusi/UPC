// 1.5.127: editor for the own theme. Takes the whole content area like the App Store page and
// has no preview box: the whole portal shows the draft live. Save keeps it, Cancel restores the
// theme that was active before. Export and import use a .upc-theme.json file with values only.
import React, { useEffect, useRef, useState } from 'react';
import PortalSelect from './PortalSelect';
import { THEMES, EFFECTS, BACKGROUNDS, BG_STRENGTH, BG_SPACING, BG_SPACED, BG_SPACING_PX, BAR_STYLES, FONTS, COLOR_KEYS, customFromTheme, needsTwoInks, normalizeCustom, themeLabel } from '../themes/themeCss';
import { NOISE, PAPER } from '../themes/themeData';
import { applyTheme } from '../utils/theme';

const TEXT = {
  de: {
    back: 'Einstellungen', title: 'Eigenes Theme', intro: 'Eigene Farben, Formen und Effekte. Speichern oder Abbrechen bringt dich zurück zu den Einstellungen.',
    live: 'Live: Die ganze Seite zeigt deine Einstellungen sofort. Erst Speichern übernimmt sie, Abbrechen stellt das vorige Theme wieder her.',
    nameTitle: 'Name und Basis', nameText: 'Startet als Kopie eines vorhandenen Themes.', name: 'Name', base: 'Ausgehend von',
    colorsTitle: 'Farben', colorsText: 'Seite, Karte sowie Leiste und Menü sind die einzigen Hintergründe. Leiste und Menü färben Seitenleiste und Kontomenü, so lassen sie sich von den Karten absetzen.',
    colorsTextTwo: 'Seite, Karte sowie Leiste und Menü sind die einzigen Hintergründe. Hell und dunkel gemischt: die Schrift passt sich auf jeder Fläche an, damit sie lesbar bleibt.',
    colors: { bg: 'Seite', surface: 'Karte', chrome: 'Leiste und Menü', line: 'Linie', text: 'Text', accent: 'Akzent', ok: 'OK', warn: 'Warnung', danger: 'Fehler' },
    fontsTitle: 'Schriften', fontsText: 'Nur lokal mitgelieferte Schriften.', heading: 'Überschriften', body: 'Text', numbers: 'Zahlen',
    radiusTitle: 'Rundung', radiusText: '0 ist eckig wie Neon.', cards: 'Karten', buttons: 'Knöpfe',
    barsTitle: 'Leisten', barsText: 'Form der Segmente in allen Balken.',
    roundTitle: 'Abgerundet', roundText: 'An: durchgehende Balken haben runde Enden. Aus: eckig.',
    bgTitle: 'Hintergrund', bgText: 'Muster auf der Seitenfarbe, immer dezent.',
    spacingTitle: 'Abstand Muster', spacingText: 'Wie weit Punkte oder Rasterlinien auseinander liegen. 100 % wie vorgesehen.', spacing: 'Abstand',
    strengthTitle: 'Stärke Hintergrund', strengthText: 'Wie kräftig das Muster ist. 100 % wie vorgesehen, 0 % aus.', strengthPlain: 'Bei „Glatt“ gibt es kein Muster.', strength: 'Stärke',
    fxTitle: 'Effekt', fxText: 'Statt Glitch. Aus: sanfte Übergänge.', logosTitle: 'App-Logos', logosText: 'An: App-Kacheln zeigen das echte Logo. Aus: Monogramm.',
    file: 'Datei', import: 'Importieren', export: 'Exportieren', cancel: 'Abbrechen', save: 'Speichern', saving: 'Speichert…',
    badFile: 'Die Datei ist kein UPC-Theme.',
    remove: 'Theme löschen', removeAsk: (name) => `„${name}“ löschen? Kachel und Werte werden geleert, Neon wird aktiv.`,
    removeAskInactive: (name) => `„${name}“ löschen? Kachel und Werte werden geleert, das aktive Theme bleibt.`,
    removeYes: 'Löschen', removing: 'Löscht…'
  },
  en: {
    back: 'Settings', title: 'Custom theme', intro: 'Your own colours, shapes and effects. Save or Cancel takes you back to the settings.',
    live: 'Live: the whole page shows your settings at once. Only Save keeps them, Cancel restores the previous theme.',
    nameTitle: 'Name and base', nameText: 'Starts as a copy of an existing theme.', name: 'Name', base: 'Based on',
    colorsTitle: 'Colours', colorsText: 'Page, card and sidebar & menu are the only backgrounds. Sidebar & menu colours the sidebar and the account menu, so they can stand apart from the cards.',
    colorsTextTwo: 'Page, card and sidebar & menu are the only backgrounds. Light and dark mixed: the text adapts on each so it stays readable.',
    colors: { bg: 'Page', surface: 'Card', chrome: 'Sidebar & menu', line: 'Line', text: 'Text', accent: 'Accent', ok: 'OK', warn: 'Warning', danger: 'Error' },
    fontsTitle: 'Fonts', fontsText: 'Only fonts that ship with UPC.', heading: 'Headings', body: 'Text', numbers: 'Numbers',
    radiusTitle: 'Corners', radiusText: '0 is square like Neon.', cards: 'Cards', buttons: 'Buttons',
    barsTitle: 'Bars', barsText: 'Shape of the segments in every bar.',
    roundTitle: 'Rounded', roundText: 'On: solid bars have round ends. Off: square.',
    bgTitle: 'Background', bgText: 'Pattern on the page colour, always subtle.',
    spacingTitle: 'Pattern spacing', spacingText: 'How far apart the dots or grid lines are. 100 % as designed.', spacing: 'Spacing',
    strengthTitle: 'Background strength', strengthText: 'How strong the pattern is. 100 % as designed, 0 % off.', strengthPlain: 'Plain has no pattern.', strength: 'Strength',
    fxTitle: 'Effect', fxText: 'Instead of glitch. Off: soft fades.', logosTitle: 'App logos', logosText: 'On: app tiles show the real logo. Off: monogram.',
    file: 'File', import: 'Import', export: 'Export', cancel: 'Cancel', save: 'Save', saving: 'Saving…',
    badFile: 'This file is not a UPC theme.',
    remove: 'Delete theme', removeAsk: (name) => `Delete "${name}"? The tile and its values are cleared and Neon becomes active.`,
    removeAskInactive: (name) => `Delete "${name}"? The tile and its values are cleared, the active theme stays.`,
    removeYes: 'Delete', removing: 'Deleting…'
  }
};

const fileName = (name) => `${String(name || 'theme').toLowerCase().replace(/[^a-z0-9äöüß]+/g, '-').replace(/^-+|-+$/g, '') || 'theme'}.upc-theme.json`;

function BarSample({ kind, color, line }) {
  if (kind === 'solid' || kind === 'solid-round') return <span className={`upc-te-bar ${kind}`}><i style={{ background: color }} /></span>;
  return (
    <span className={`upc-te-bar ${kind}`}>
      {Array.from({ length: 9 }, (_, index) => <i key={index} style={{ background: kind === 'center' || index < 6 ? color : line }} />)}
    </span>
  );
}

function backgroundSample(id, bg) {
  const style = { backgroundColor: bg };
  if (id === 'noise') Object.assign(style, { backgroundImage: NOISE, backgroundSize: '90px' });
  if (id === 'paper') Object.assign(style, { backgroundImage: PAPER, backgroundSize: '120px' });
  if (id === 'grid') Object.assign(style, { backgroundImage: 'linear-gradient(rgba(127,127,127,.4) 1px,transparent 1px),linear-gradient(90deg,rgba(127,127,127,.4) 1px,transparent 1px),linear-gradient(rgba(127,127,127,.25) 1px,transparent 1px),linear-gradient(90deg,rgba(127,127,127,.25) 1px,transparent 1px)', backgroundSize: '30px 30px,30px 30px,6px 6px,6px 6px' });
  if (id === 'scanlines') Object.assign(style, { backgroundImage: 'repeating-linear-gradient(0deg,rgba(255,255,255,.09) 0 1px,transparent 1px 3px)' });
  if (id === 'dots') Object.assign(style, { backgroundImage: 'radial-gradient(rgba(127,127,127,.55) 1px,transparent 1.3px)', backgroundSize: '8px 8px' });
  return style;
}

/**
 * initial: custom theme to start with (or null: copy of `startFrom`).
 * previous: { id, custom } that was active before (restored on cancel).
 * onSave(custom) → Promise. onClose(): back to the settings.
 * 1.5.134: onDelete() → Promise (only when a custom theme is stored): clears the custom theme;
 * the footer asks inline before it deletes.
 */
export default function ThemeEditor({ language = 'en', initial = null, startFrom = 'neon', previous, onSave, onDelete, onClose }) {
  const text = TEXT[language] || TEXT.en;
  const de = language === 'de';
  const [draft, setDraft] = useState(() => normalizeCustom(initial || customFromTheme(startFrom, de ? 'Mein Theme' : 'My theme')));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [asking, setAsking] = useState(false);
  const fileRef = useRef(null);
  const savedRef = useRef(false);

  // Live view: the whole portal shows the draft, nothing is stored yet.
  useEffect(() => { applyTheme({ id: 'custom', custom: draft }, { remember: false }); }, [draft]);
  // Leaving without saving (other tab, browser back) restores the previous theme.
  useEffect(() => () => { if (!savedRef.current) applyTheme(previous || { id: 'neon' }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { window.scrollTo?.(0, 0); document.querySelector('.portal-main-area')?.scrollTo?.(0, 0); }, []);

  const set = (patch) => setDraft((current) => normalizeCustom({ ...current, ...patch }));
  const setColor = (key, value) => setDraft((current) => normalizeCustom({ ...current, colors: { ...current.colors, [key]: value } }));
  const setFont = (key, value) => setDraft((current) => normalizeCustom({ ...current, fonts: { ...current.fonts, [key]: value } }));

  const exportFile = () => {
    const { name, base, colors, fonts, radius, buttonRadius, bars, background, backgroundStrength, backgroundSpacing, effect, logos } = draft;
    const blob = new Blob([JSON.stringify({ upcTheme: 1, name, base, colors, fonts, radius, buttonRadius, bars, background, backgroundStrength, backgroundSpacing, effect, logos }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName(draft.name);
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const importFile = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError('');
    try {
      if (file.size > 20000) throw new Error('size');
      const data = JSON.parse(await file.text());
      if (!data || typeof data !== 'object' || !data.colors || typeof data.colors !== 'object') throw new Error('shape');
      setDraft(normalizeCustom(data));
    } catch (_) {
      setError(text.badFile);
    }
  };

  const cancel = () => {
    applyTheme(previous || { id: 'neon' });
    savedRef.current = true;
    onClose();
  };

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await onSave(draft);
      savedRef.current = true;
      onClose();
    } catch (err) {
      setError(err?.message || String(err));
      setSaving(false);
    }
  };

  // 1.5.134: delete the stored custom theme. The parent stores the fallback and applies it,
  // so the unmount must not bring back the previous (custom) theme.
  const remove = async () => {
    setSaving(true);
    setError('');
    try {
      await onDelete();
      savedRef.current = true;
      onClose();
    } catch (err) {
      setError(err?.message || String(err));
      setSaving(false);
    }
  };
  const storedName = initial?.name || draft.name;
  const askText = previous?.id === 'custom' ? text.removeAsk(storedName) : text.removeAskInactive(storedName);

  const row = (title, description, children, className = '') => (
    <div className="upc-te-row">
      <div className="upc-te-label"><strong>{title}</strong><small>{description}</small></div>
      <div className={`upc-te-control ${className}`.trim()}>{children}</div>
    </div>
  );
  const effectName = (effect) => (de ? effect.de : effect.en);
  const solid = draft.bars === 'solid' || draft.bars === 'solid-round';

  return (
    <div className="upc-te glitch-in">
      <div className="upc-te-head">
        <button type="button" className="upc-te-back" onClick={cancel}>‹ {text.back}</button>
        <h1>{text.title}</h1>
        <p>{text.intro}</p>
      </div>
      <div className="upc-te-live"><i aria-hidden="true" />{text.live}</div>

      {row(text.nameTitle, text.nameText, (
        <>
          <label className="upc-te-field"><span>{text.name}</span><input value={draft.name} maxLength={40} onChange={(event) => setDraft((current) => ({ ...current, name: event.target.value.replace(/[<>]/g, '') }))} onBlur={() => set({})} /></label>
          <label className="upc-te-field"><span>{text.base}</span>
            <PortalSelect value={draft.base} onChange={(event) => setDraft(normalizeCustom({ ...customFromTheme(event.target.value, draft.name), effect: draft.effect, logos: draft.logos, backgroundStrength: draft.backgroundStrength, backgroundSpacing: draft.backgroundSpacing }))}>
              {THEMES.map((t) => <option key={t.id} value={t.id}>{themeLabel(t.id, language)}</option>)}
            </PortalSelect>
          </label>
        </>
      ), 'two')}

      {row(text.colorsTitle, needsTwoInks(draft.colors) ? text.colorsTextTwo : text.colorsText, COLOR_KEYS.map((key) => (
        <label key={key} className="upc-te-color">
          <span>{text.colors[key]}</span>
          <span className="upc-te-color-field">
            <input type="color" aria-label={text.colors[key]} value={draft.colors[key]} onChange={(event) => setColor(key, event.target.value)} />
            <input type="text" spellCheck={false} maxLength={7} defaultValue={draft.colors[key].toUpperCase()} key={draft.colors[key]} onBlur={(event) => setColor(key, event.target.value.trim().startsWith('#') ? event.target.value.trim() : `#${event.target.value.trim()}`)} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
          </span>
        </label>
      )), 'colors')}

      {row(text.fontsTitle, text.fontsText, [['heading', text.heading], ['text', text.body], ['numbers', text.numbers]].map(([key, label]) => (
        <label key={key} className="upc-te-field"><span>{label}</span>
          <PortalSelect value={draft.fonts[key]} onChange={(event) => setFont(key, event.target.value)}>
            {FONTS.map((font) => <option key={font} value={font}>{font}</option>)}
          </PortalSelect>
        </label>
      )), 'three')}

      {row(text.radiusTitle, text.radiusText, [['radius', text.cards], ['buttonRadius', text.buttons]].map(([key, label]) => (
        <div key={key} className="upc-te-slider">
          <span>{label}</span>
          <input type="range" min="0" max="24" step="1" value={draft[key]} aria-label={label} style={{ '--pct': `${(draft[key] / 24) * 100}%` }} onChange={(event) => set({ [key]: Number(event.target.value) })} />
          <output>{draft[key]} px</output>
        </div>
      )))}

      {row(text.barsTitle, text.barsText, BAR_STYLES.filter((bar) => !bar.hidden).map((bar) => {
        // 1.5.152: "Solid" stands for both solid styles, the switch below picks the ends
        const active = bar.id === 'solid' ? solid : draft.bars === bar.id;
        return (
          <button key={bar.id} type="button" role="radio" aria-checked={active} className={`upc-te-option${active ? ' active' : ''}`} onClick={() => { if (!active) set({ bars: bar.id }); }}>
            <BarSample kind={bar.id === 'solid' && solid ? draft.bars : bar.id} color={draft.colors.accent} line={draft.colors.line} />
            <span>{de ? bar.de : bar.en}</span>
          </button>
        );
      }), 'options')}

      {/* 1.5.152: round or square ends, only for solid bars */}
      {solid ? row(text.roundTitle, text.roundText, (
        <button type="button" role="switch" aria-checked={draft.bars === 'solid-round'} aria-label={text.roundTitle} className={`toggle-clean ${draft.bars === 'solid-round' ? 'active' : ''}`} onClick={() => set({ bars: draft.bars === 'solid-round' ? 'solid' : 'solid-round' })}><span /></button>
      )) : null}

      {row(text.bgTitle, text.bgText, BACKGROUNDS.map((bg) => (
        <button key={bg.id} type="button" role="radio" aria-checked={draft.background === bg.id} className={`upc-te-option${draft.background === bg.id ? ' active' : ''}`} onClick={() => set({ background: bg.id })}>
          <span className="upc-te-bg" style={backgroundSample(bg.id, draft.colors.bg)} />
          <span>{de ? bg.de : bg.en}</span>
        </button>
      )), 'options')}

      {/* 1.5.145: strength of the background pattern (grid, noise, paper, scanlines, dots) */}
      {row(text.strengthTitle, draft.background === 'plain' ? `${text.strengthText} ${text.strengthPlain}` : text.strengthText, (
        <div className="upc-te-slider upc-te-strength">
          <span>{text.strength}</span>
          <input type="range" min={BG_STRENGTH.min} max={BG_STRENGTH.max} step={BG_STRENGTH.step} value={draft.backgroundStrength} aria-label={text.strengthTitle} disabled={draft.background === 'plain'} style={{ '--pct': `${((draft.backgroundStrength - BG_STRENGTH.min) / (BG_STRENGTH.max - BG_STRENGTH.min)) * 100}%` }} onChange={(event) => set({ backgroundStrength: Number(event.target.value) })} />
          <output>{draft.backgroundStrength} %</output>
        </div>
      ))}

      {/* 1.5.152: spacing of the pattern, only for dots and grid */}
      {BG_SPACED.includes(draft.background) ? row(text.spacingTitle, text.spacingText, (
        <div className="upc-te-slider upc-te-spacing">
          <span>{text.spacing}</span>
          <input type="range" min={BG_SPACING.min} max={BG_SPACING.max} step={BG_SPACING.step} value={draft.backgroundSpacing} aria-label={text.spacingTitle} style={{ '--pct': `${((draft.backgroundSpacing - BG_SPACING.min) / (BG_SPACING.max - BG_SPACING.min)) * 100}%` }} onChange={(event) => set({ backgroundSpacing: Number(event.target.value) })} />
          <output>{Math.round((BG_SPACING_PX[draft.background] * draft.backgroundSpacing) / 100)} px</output>
        </div>
      )) : null}

      {row(text.fxTitle, text.fxText, (
        <div className="upc-te-seg" role="radiogroup" aria-label={text.fxTitle}>
          {EFFECTS.map((effect) => (
            <button key={effect.id} type="button" role="radio" aria-checked={draft.effect === effect.id} title={de ? effect.deText : effect.enText} className={draft.effect === effect.id ? 'active' : ''} onClick={() => set({ effect: effect.id })}>{effectName(effect)}</button>
          ))}
        </div>
      ))}

      {row(text.logosTitle, text.logosText, (
        <button type="button" role="switch" aria-checked={!!draft.logos} aria-label={text.logosTitle} className={`toggle-clean ${draft.logos ? 'active' : ''}`} onClick={() => set({ logos: !draft.logos })}><span /></button>
      ))}

      {error ? <p className="upc-te-error" role="alert">{error}</p> : null}
      {asking ? (
        <div className="upc-te-foot upc-te-ask" role="group" onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); setAsking(false); } }}>
          <span className="upc-te-ask-text">{askText}</span>
          <button type="button" className="btn-secondary" onClick={() => setAsking(false)} disabled={saving}>{text.cancel}</button>
          <button type="button" className="btn-danger" onClick={remove} disabled={saving} autoFocus>{saving ? text.removing : text.removeYes}</button>
        </div>
      ) : (
        <div className="upc-te-foot">
          <span className="upc-te-hint">{text.file}: {fileName(draft.name)}</span>
          <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={importFile} />
          {initial && onDelete ? <button type="button" className="btn-danger" onClick={() => { setError(''); setAsking(true); }} disabled={saving}>{text.remove}</button> : null}
          <button type="button" className="btn-secondary" onClick={() => fileRef.current?.click()}>{text.import}</button>
          <button type="button" className="btn-secondary" onClick={exportFile}>{text.export}</button>
          <button type="button" className="btn-secondary" onClick={cancel} disabled={saving}>{text.cancel}</button>
          <button type="button" className="btn-primary" onClick={save} disabled={saving}>{saving ? text.saving : text.save}</button>
        </div>
      )}
    </div>
  );
}
