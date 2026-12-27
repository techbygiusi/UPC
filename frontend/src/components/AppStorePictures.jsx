import React, { useCallback, useEffect, useRef, useState } from 'react';
import { adminApi, apiAssetUrl, getErrorMessage } from '../services/api';
import { InlineNotice } from './UiBits';
import TrashButton from './TrashButton';
import { ChevronDownIcon } from './Icons';

/**
 * 1.5.158: pictures (screenshots) of an own App Store app, up to 5. Saved right away and without a new
 * revision, so installations get no update prompt. Big files are made smaller in the browser
 * (WebP, at most 1600 px wide). Apps of an App Store Server show the pictures of the server.
 */
const MAX = 5;

function shrinkPicture(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('The picture must be a PNG, JPEG or WebP image of at most 900 KB'));
    reader.onload = () => {
      const original = String(reader.result || '');
      const image = new Image();
      image.onerror = () => reject(new Error('The picture must be a PNG, JPEG or WebP image of at most 900 KB'));
      image.onload = () => {
        if (image.naturalWidth <= 1600 && file.size <= 900 * 1024 && /^image\/(png|jpeg|webp)$/.test(file.type)) { resolve(original); return; }
        const scale = Math.min(1, 1600 / (image.naturalWidth || 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext('2d');
        context.imageSmoothingQuality = 'high';
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        let out = canvas.toDataURL('image/webp', 0.86);
        if (!out.startsWith('data:image/webp')) out = canvas.toDataURL('image/jpeg', 0.86);
        resolve(out);
      };
      image.src = original;
    };
    reader.readAsDataURL(file);
  });
}

export default function AppStorePictures({ appId, fromSource = false, L, onCount }) {
  const [items, setItems] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dirty, setDirty] = useState(false);
  const fileRef = useRef(null);

  const apply = useCallback((list) => {
    setItems((list || []).map((item) => ({ ...item })));
    onCount?.((list || []).length);
  }, [onCount]);

  useEffect(() => {
    let alive = true;
    adminApi.getAppStorePictures(appId)
      .then((response) => { if (alive) apply(response.data?.screenshots); })
      .catch((err) => { if (alive) setError(getErrorMessage(err, L('The pictures could not be loaded.', 'Die Bilder konnten nicht geladen werden.'))); })
      .finally(() => { if (alive) setLoaded(true); });
    return () => { alive = false; };
  }, [appId, apply, L]);

  const run = async (task, fallback) => {
    setBusy(true); setError(''); setNotice('');
    try { await task(); } catch (err) { setError(getErrorMessage(err, fallback)); } finally { setBusy(false); }
  };

  const onFiles = (event) => {
    const files = Array.from(event.target.files || []).slice(0, Math.max(0, MAX - items.length));
    event.target.value = '';
    if (!files.length) return;
    run(async () => {
      for (const file of files) {
        const picture = await shrinkPicture(file);
        const response = await adminApi.addAppStorePicture(appId, { picture });
        apply(response.data?.screenshots);
      }
      setDirty(false);
    }, L('The picture could not be added.', 'Das Bild konnte nicht hinzugefügt werden.'));
  };

  const save = (list = items) => run(async () => {
    const response = await adminApi.saveAppStorePictures(appId, list.map(({ id, captionEn, captionDe }) => ({ id, captionEn, captionDe })));
    apply(response.data?.screenshots);
    setDirty(false);
    setNotice(L('Pictures saved.', 'Bilder gespeichert.'));
  }, L('The pictures could not be saved.', 'Die Bilder konnten nicht gespeichert werden.'));

  const move = (index, step) => {
    const other = index + step;
    if (other < 0 || other >= items.length) return;
    const next = items.slice();
    [next[index], next[other]] = [next[other], next[index]];
    setItems(next);
    save(next);
  };
  const edit = (index, field, value) => {
    setItems((current) => current.map((item, position) => (position === index ? { ...item, [field]: value } : item)));
    setDirty(true);
  };
  // Enter in a caption saves the captions, not the whole app form around it
  const onKey = (event) => { if (event.key === 'Enter') { event.preventDefault(); if (dirty) save(); } };
  const remove = (item) => run(async () => {
    const response = await adminApi.deleteAppStorePicture(appId, item.id);
    apply(response.data?.screenshots);
  }, L('The picture could not be deleted.', 'Das Bild konnte nicht gelöscht werden.'));

  return (
    <div className="asp-editor">
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
      {fromSource ? <InlineNotice tone="info">{L('The pictures of this app come from its App Store Server and are updated with it.', 'Die Bilder dieser App kommen von ihrem App Store Server und werden mit ihm aktualisiert.')}</InlineNotice> : null}
      {loaded && !items.length ? <p className="hint-text">{L('No pictures yet. The App Store then shows the monogram of the app.', 'Noch keine Bilder. Der App Store zeigt dann das Monogramm der App.')}</p> : null}
      {items.length ? (
        <ol className="asp-list">
          {items.map((item, index) => (
            <li key={item.id} className="asp-row">
              <img src={apiAssetUrl(item.url)} alt="" loading="lazy" />
              <div className="asp-fields clean-form-grid compact two-up">
                <label><span>{L('Caption (EN)', 'Bildunterschrift (EN)')}</span><input value={item.captionEn || ''} maxLength={140} onChange={(event) => edit(index, 'captionEn', event.target.value)} onKeyDown={onKey} disabled={fromSource} /></label>
                <label><span>{L('Caption (DE)', 'Bildunterschrift (DE)')}</span><input value={item.captionDe || ''} maxLength={140} onChange={(event) => edit(index, 'captionDe', event.target.value)} onKeyDown={onKey} disabled={fromSource} /></label>
              </div>
              {fromSource ? null : (
                <div className="asp-tools">
                  <button type="button" className="btn-secondary btn-small btn-icon asp-up" onClick={() => move(index, -1)} disabled={busy || index === 0} aria-label={L('Move up', 'Nach oben')} title={L('Move up', 'Nach oben')}><ChevronDownIcon size={16} /></button>
                  <button type="button" className="btn-secondary btn-small btn-icon asp-down" onClick={() => move(index, 1)} disabled={busy || index === items.length - 1} aria-label={L('Move down', 'Nach unten')} title={L('Move down', 'Nach unten')}><ChevronDownIcon size={16} /></button>
                  <TrashButton small label={L('Delete picture', 'Bild löschen')} onClick={() => remove(item)} disabled={busy} />
                </div>
              )}
            </li>
          ))}
        </ol>
      ) : null}
      {fromSource ? null : (
        <>
          <small className="hint-text">{L(`Up to ${MAX} pictures (PNG, JPEG or WebP). Big pictures are made smaller automatically. Saved right away, installed apps get no update for it.`, `Bis zu ${MAX} Bilder (PNG, JPEG oder WebP). Große Bilder werden automatisch verkleinert. Wird sofort gespeichert, installierte Apps bekommen dafür kein Update.`)}</small>
          <div className="form-actions">
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={onFiles} />
            {dirty ? <button type="button" className="btn-secondary" onClick={() => save()} disabled={busy}>{L('Save captions', 'Bildunterschriften speichern')}</button> : null}
            <button type="button" className="btn-primary" onClick={() => fileRef.current?.click()} disabled={busy || items.length >= MAX}>{busy ? '…' : L('Add pictures', 'Bilder hinzufügen')}</button>
          </div>
        </>
      )}
    </div>
  );
}
