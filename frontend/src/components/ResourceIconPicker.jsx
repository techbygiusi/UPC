import React, { useRef, useState } from 'react';
import Modal from './Modal';
import { InlineNotice } from './UiBits';
import { UploadIcon } from './Icons';
import { RESOURCE_ICONS, CustomResourceIcon } from './ResourceIcons';
import { getErrorMessage } from '../services/api';

const MAX_SVG = 48 * 1024;

/**
 * 1.5.120: centred dialog to give a server its own icon: one of the portal's icons or an own SVG.
 * Both are drawn in the colour of the theme. "Default" goes back to the automatic logo.
 */
export default function ResourceIconPicker({ resource, language = 'en', onClose, onSave }) {
  const de = language === 'de';
  const current = String(resource?.customIcon || '');
  const [value, setValue] = useState(current);
  const [upload, setUpload] = useState(current && !current.startsWith('builtin:') ? current : '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const fileRef = useRef(null);

  const readFile = async (file) => {
    setError('');
    if (!file) return;
    if (file.size > MAX_SVG) { setError(de ? 'Die SVG ist zu groß (max. 48 KB).' : 'The SVG is too large (max. 48 KB).'); return; }
    const text = (await file.text()).trim();
    const body = text.replace(/^<\?xml[^>]*\?>\s*/i, '').replace(/^(<!--[\s\S]*?-->\s*)+/, '');
    if (!/^<svg[\s>]/i.test(body)) { setError(de ? 'Bitte eine SVG-Datei wählen.' : 'Please choose an SVG file.'); return; }
    setUpload(body);
    setValue(body);
  };

  const save = async (next) => {
    setSaving(true); setError('');
    try { await onSave(next); onClose(); }
    catch (err) { setError(getErrorMessage(err, de ? 'Das Icon konnte nicht gespeichert werden.' : 'The icon could not be saved.')); }
    finally { setSaving(false); }
  };

  return (
    <Modal title={de ? 'Icon wählen' : 'Choose icon'} onClose={onClose} className="resource-icon-modal" hideClose>
      <div className="resource-icon-picker">
        <div className="resource-icon-grid" role="radiogroup" aria-label={de ? 'Icons' : 'Icons'}>
          {RESOURCE_ICONS.map((item) => {
            const key = `builtin:${item.key}`;
            return (
              <button key={item.key} type="button" role="radio" aria-checked={value === key} className={`resource-icon-choice ${value === key ? 'is-active' : ''}`} onClick={() => setValue(key)} title={item.label}>
                <item.Icon size={24} />
              </button>
            );
          })}
          {upload ? (
            <button type="button" role="radio" aria-checked={value === upload} className={`resource-icon-choice ${value === upload ? 'is-active' : ''}`} onClick={() => setValue(upload)} title={de ? 'Eigenes SVG' : 'Own SVG'}>
              <CustomResourceIcon value={upload} size={24} />
            </button>
          ) : null}
        </div>
        <div className="resource-icon-upload">
          <div>
            <strong>{de ? 'Eigenes SVG' : 'Own SVG'}</strong>
            <small>{de ? 'Wird einfarbig in der Farbe des Themes angezeigt. Max. 48 KB, ohne Skripte und Links.' : 'Shown in one colour, the colour of the theme. Max. 48 KB, no scripts or links.'}</small>
          </div>
          <button type="button" className="btn-secondary" onClick={() => fileRef.current?.click()}><UploadIcon size={16} />{de ? 'SVG hochladen' : 'Upload SVG'}</button>
          <input ref={fileRef} type="file" accept=".svg,image/svg+xml" hidden onChange={(event) => { readFile(event.target.files?.[0]); event.target.value = ''; }} />
        </div>
        {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
        <div className="form-actions resource-icon-actions">
          {current ? <button type="button" className="btn-secondary" disabled={saving} onClick={() => save(null)}>{de ? 'Standard' : 'Default'}</button> : null}
          <button type="button" className="btn-secondary" disabled={saving} onClick={onClose}>{de ? 'Abbrechen' : 'Cancel'}</button>
          <button type="button" className="btn-primary" disabled={saving || !value || value === current} onClick={() => save(value)}>{saving ? (de ? 'Speichern…' : 'Saving…') : (de ? 'Speichern' : 'Save')}</button>
        </div>
      </div>
    </Modal>
  );
}
