import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AppStoreIcon, BugIcon, CloseIcon, ImageIcon, WandIcon } from './Icons';
import { InlineNotice } from './UiBits';
import { bugReportApi, getErrorMessage } from '../services/api';

/**
 * 1.5.9: "Fehler melden". Title, description and up to six screenshots (choose, drop or
 * paste with Ctrl+V). Images are uploaded right away and named when the report is sent.
 * Page, browser and window size are added automatically.
 */
const TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

function contextInfo() {
  const body = typeof document !== 'undefined' ? document.body : null;
  return {
    url: window.location.href,
    userAgent: navigator.userAgent,
    screen: `${window.screen?.width || 0}x${window.screen?.height || 0}`,
    viewport: `${window.innerWidth}x${window.innerHeight}`,
    language: document.documentElement.lang || navigator.language || '',
    look: 'classic',
    theme: body?.classList.contains('theme-dark') ? 'dark' : 'light'
  };
}

// 1.5.11: which part of the portal the report is about (older reports may say "desktop").
export const AREA_LABELS = { classic: ['Klassisch', 'Classic'], desktop: ['Desktop', 'Desktop'], general: ['Allgemein', 'General'] };
export const areaLabel = (area, de) => (AREA_LABELS[area] || AREA_LABELS.general)[de ? 0 : 1];
// 1.5.19: problem or feature request.
// 1.5.20: and App Store requests with a link to the project.
export const KIND_LABELS = { bug: ['Fehler', 'Problem'], feature: ['Wunsch', 'Feature request'], app: ['App-Wunsch', 'App request'] };
const KIND_ICONS = { bug: BugIcon, feature: WandIcon, app: AppStoreIcon };
// Texts of the form per kind: [German, English]
const KIND_TEXT = {
  bug: {
    choice: ['Fehler melden', 'Report a problem'], heading: ['Fehler melden', 'Report a problem'],
    intro: ['Beschreibe, was nicht funktioniert. Bildschirmfotos helfen sehr.', 'Describe what does not work. Screenshots help a lot.'],
    title: ['Titel', 'Title'], titlePh: ['z. B. Konsole bleibt schwarz', 'e.g. Console stays black'],
    descPh: ['Was hast du gemacht, was ist passiert und was hättest du erwartet?', 'What did you do, what happened and what did you expect?'],
    titleErr: ['Gib dem Problem einen kurzen Titel.', 'Please give the problem a short title.'], descErr: ['Beschreibe das Problem in ein paar Worten.', 'Please describe the problem in a few words.'],
    send: ['Meldung senden', 'Send report'], thanks: ['Danke, deine Meldung ist angekommen.', 'Thank you, your report was sent.']
  },
  feature: {
    choice: ['Funktion wünschen', 'Request a feature'], heading: ['Funktion wünschen', 'Request a feature'],
    intro: ['Beschreibe, was dir fehlt und wofür du es brauchst. Skizzen oder Bildschirmfotos helfen.', 'Describe what you are missing and what you need it for. Sketches or screenshots help.'],
    title: ['Titel', 'Title'], titlePh: ['z. B. Server nach Namen sortieren', 'e.g. Sort servers by name'],
    descPh: ['Was soll die Funktion können, und wobei würde sie dir helfen?', 'What should the feature do, and how would it help you?'],
    titleErr: ['Gib deinem Wunsch einen kurzen Titel.', 'Please give the request a short title.'], descErr: ['Beschreibe deinen Wunsch in ein paar Worten.', 'Please describe the request in a few words.'],
    send: ['Wunsch senden', 'Send request'], thanks: ['Danke, dein Wunsch ist angekommen.', 'Thank you, your request was sent.']
  },
  app: {
    choice: ['App wünschen', 'Request an app'], heading: ['App für den App Store wünschen', 'Request an app for the App Store'],
    intro: ['Welche App soll es im App Store geben? Mit dem Link zum Projekt können die Administratoren sie schnell prüfen.', 'Which app should be in the App Store? With the link to the project the administrators can check it quickly.'],
    title: ['Name der App', 'Name of the app'], titlePh: ['z. B. Immich', 'e.g. Immich'],
    descPh: ['Wofür möchtest du die App nutzen? Gibt es etwas Besonderes, z. B. eine bestimmte Version oder Erweiterung?', 'What do you want to use the app for? Anything special, e.g. a certain version or extension?'],
    titleErr: ['Gib den Namen der App ein.', 'Please enter the name of the app.'], descErr: ['Beschreibe in ein paar Worten, wofür du die App nutzen möchtest.', 'Please describe in a few words what you want to use the app for.'],
    send: ['App wünschen', 'Request app'], thanks: ['Danke, dein App-Wunsch ist angekommen.', 'Thank you, your app request was sent.']
  }
};
export const kindLabel = (kind, de) => (KIND_LABELS[kind] || KIND_LABELS.bug)[de ? 0 : 1];

function formatDate(value, de) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(de ? 'de-DE' : 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export default function BugReportForm(props) {
  return <BugReportFormInner {...props} />;
}

function BugReportFormInner({ language = 'en', variant = 'classic', onClose = null, page = '', initialKind = 'bug' }) {
  const de = language === 'de';
  const L = (deText, enText) => (de ? deText : enText);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [images, setImages] = useState([]);
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(null);
  const [own, setOwn] = useState([]);
  const [limits, setLimits] = useState({ enabled: true, MAX_IMAGES: 6, MAX_IMAGE_BYTES: 8 * 1024 * 1024 });
  const [dragging, setDragging] = useState(false);
  const [kind, setKind] = useState(() => (KIND_LABELS[initialKind] ? initialKind : 'bug'));
  const [link, setLink] = useState('');
  const appRequest = kind === 'app';
  const T = (key) => L(...KIND_TEXT[kind][key]);
  // 1.5.47: only one look remains, reports are filed as "general".
  const area = 'general';
  const fileRef = useRef(null);
  const imagesRef = useRef([]);
  imagesRef.current = images;

  const loadOwn = useCallback(() => {
    bugReportApi.list().then((response) => setOwn(response.data?.reports || [])).catch(() => setOwn([]));
  }, []);
  useEffect(() => {
    bugReportApi.config().then((response) => setLimits((current) => ({ ...current, ...(response.data || {}) }))).catch(() => {});
    loadOwn();
  }, [loadOwn]);
  // Free the previews when the form closes.
  useEffect(() => () => imagesRef.current.forEach((item) => URL.revokeObjectURL(item.preview)), []);

  const patchImage = (key, patch) => setImages((list) => list.map((item) => (item.key === key ? { ...item, ...patch } : item)));

  const addFiles = (fileList) => {
    const files = Array.from(fileList || []).filter((file) => file && file.type?.startsWith('image/'));
    if (!files.length) return;
    setError('');
    const room = Math.max(0, (limits.MAX_IMAGES || 6) - imagesRef.current.length);
    if (!room) { setError(L(`Höchstens ${limits.MAX_IMAGES} Bilder pro Meldung.`, `At most ${limits.MAX_IMAGES} images per report.`)); return; }
    if (files.length > room) setError(L(`Höchstens ${limits.MAX_IMAGES} Bilder pro Meldung, ${files.length - room} wurden weggelassen.`, `At most ${limits.MAX_IMAGES} images per report, ${files.length - room} were left out.`));
    for (const file of files.slice(0, room)) {
      const key = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const name = file.name && file.name !== 'image.png' ? file.name : L('Bildschirmfoto.png', 'Screenshot.png');
      if (!TYPES.includes(file.type)) {
        setError(L('Nur PNG, JPEG, GIF und WebP.', 'Only PNG, JPEG, GIF and WebP.'));
        continue;
      }
      if (file.size > (limits.MAX_IMAGE_BYTES || 8 * 1024 * 1024)) {
        setError(L(`${name} ist größer als 8 MB.`, `${name} is larger than 8 MB.`));
        continue;
      }
      const item = { key, name, size: file.size, preview: URL.createObjectURL(file), status: 'uploading', progress: 0, token: '' };
      setImages((list) => [...list, item]);
      const upload = new File([file], name, { type: file.type });
      bugReportApi.uploadImage(upload, (event) => {
        if (event.total) patchImage(key, { progress: Math.round((event.loaded / event.total) * 100) });
      })
        .then((response) => patchImage(key, { status: 'ready', token: response.data?.token || '', progress: 100 }))
        .catch((err) => patchImage(key, { status: 'error', error: getErrorMessage(err, L('Hochladen fehlgeschlagen', 'Upload failed')) }));
    }
  };

  const removeImage = (key) => setImages((list) => {
    const item = list.find((entry) => entry.key === key);
    if (item) URL.revokeObjectURL(item.preview);
    return list.filter((entry) => entry.key !== key);
  });

  const onPaste = (event) => {
    const files = Array.from(event.clipboardData?.items || []).filter((item) => item.kind === 'file').map((item) => item.getAsFile()).filter(Boolean);
    if (files.some((file) => file.type.startsWith('image/'))) {
      event.preventDefault();
      addFiles(files);
    }
  };
  const onDrop = (event) => {
    event.preventDefault();
    setDragging(false);
    addFiles(event.dataTransfer?.files);
  };

  const uploading = images.some((item) => item.status === 'uploading');
  const broken = images.some((item) => item.status === 'error');

  const submit = async (event) => {
    event.preventDefault();
    if (uploading) return;
    if (title.trim().length < 3) { setError(T('titleErr')); return; }
    if (appRequest && !/^(https?:\/\/)?[^\s/]+\.[^\s]+$/i.test(link.trim())) { setError(L('Gib einen Link zum Projekt an, z. B. die Webseite oder das GitHub Repository.', 'Please add a link to the project, e.g. the website or the GitHub repository.')); return; }
    if (description.trim().length < 10) { setError(T('descErr')); return; }
    setSending(true);
    setError('');
    try {
      const response = await bugReportApi.create({
        title: title.trim(),
        description: description.trim(),
        page: page || window.location.href,
        images: images.filter((item) => item.status === 'ready').map((item) => item.token),
        area,
        kind,
        link: appRequest ? link.trim() : '',
        context: contextInfo()
      });
      images.forEach((item) => URL.revokeObjectURL(item.preview));
      setImages([]);
      setTitle('');
      setLink('');
      setDescription('');
      setSent({ ...(response.data?.report || { title }), kind });
      loadOwn();
    } catch (err) {
      setError(getErrorMessage(err, L('Die Meldung konnte nicht gesendet werden.', 'The report could not be sent.')));
    } finally {
      setSending(false);
    }
  };

  const statusLabel = (status) => (status === 'done' ? L('Erledigt', 'Done') : L('Offen', 'Open'));
  const history = own.length ? (
    <>
      <h3 className="bug-section-title">{L('Deine letzten Meldungen', 'Your recent reports')}</h3>
      <ul className="bug-own-list">
        {own.slice(0, 5).map((item) => (
          <li key={item.id}>
            <span className="bug-own-title">{item.title}<small><span className={`bug-kind bug-kind-${item.kind || 'bug'}`}>{kindLabel(item.kind, de)}</span>{item.kind === 'app' ? null : <span className={`bug-area bug-area-${item.area || 'general'}`}>{areaLabel(item.area, de)}</span>}{formatDate(item.createdAt, de)}{item.imageCount ? ` · ${item.imageCount} ${item.imageCount === 1 ? L('Bild', 'image') : L('Bilder', 'images')}` : ''}</small></span>
            <span className={`bug-status bug-status-${item.status}`}>{statusLabel(item.status)}</span>
          </li>
        ))}
      </ul>
    </>
  ) : null;

  if (!limits.enabled) {
    return (
      <div className={`bug-form bug-form-${variant}`}>
        <InlineNotice tone="info" persistent>{L('Fehler melden ist zurzeit ausgeschaltet.', 'Bug reports are switched off at the moment.')}</InlineNotice>
        {onClose ? <div className="bug-actions"><button type="button" className="btn-secondary" onClick={onClose}>{L('Schließen', 'Close')}</button></div> : null}
      </div>
    );
  }

  if (sent) {
    return (
      <div className={`bug-form bug-form-${variant} bug-form-sent`}>
        <div className="bug-sent">
          <span className={`bug-sent-icon bug-admin-icon-${sent.kind || 'bug'}`} aria-hidden="true">{React.createElement(KIND_ICONS[sent.kind] || BugIcon, { size: 26 })}</span>
          <h3>{L(...(KIND_TEXT[sent.kind] || KIND_TEXT.bug).thanks)}</h3>
          <p>{L('Die Administratoren wurden per E-Mail informiert. Den Stand siehst du hier unter deinen Meldungen.', 'The administrators were informed by e-mail. You can follow the state below in your reports.')}</p>
        </div>
        {history}
        <div className="bug-actions">
          {onClose ? <button type="button" className="btn-secondary" onClick={onClose}>{L('Schließen', 'Close')}</button> : null}
          <button type="button" className="btn-primary" onClick={() => setSent(null)}>{L('Weitere Meldung', 'Report another')}</button>
        </div>
      </div>
    );
  }

  return (
    <form className={`bug-form bug-form-${variant}`} onSubmit={submit} onPaste={onPaste}>
      <div className="bug-form-body">
        <p className="bug-intro">{T('intro')}</p>

        <div className="bug-field">
          <span>{L('Art', 'Type')}</span>
          <div className="app-store-categories bug-kind-choice" role="radiogroup" aria-label={L('Art', 'Type')}>
            {['bug', 'feature', 'app'].map((key) => (
              <button key={key} type="button" role="radio" aria-checked={kind === key} className={`app-store-chip ${kind === key ? 'active' : ''}`} onClick={() => { setKind(key); setError(''); }}>
                {L(...KIND_TEXT[key].choice)}
              </button>
            ))}
          </div>
        </div>
        <label className="bug-field">
          <span>{T('title')}</span>
          <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={limits.TITLE_MAX || 120} placeholder={T('titlePh')} required autoFocus />
        </label>
        {appRequest ? (
          <label className="bug-field">
            <span>{L('Link zum Projekt', 'Link to the project')}</span>
            <input type="text" inputMode="url" autoComplete="url" className="bug-link-input" value={link} onChange={(event) => setLink(event.target.value)} maxLength={300} placeholder="https://github.com/…" required />
            <small className="bug-field-hint">{L('Webseite, GitHub Repository oder Docker Image der App.', 'Website, GitHub repository or Docker image of the app.')}</small>
          </label>
        ) : null}
        <label className="bug-field">
          <span>{L('Beschreibung', 'Description')}</span>
          <textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={limits.DESCRIPTION_MAX || 5000} rows={6} placeholder={T('descPh')} required />
          <small className="bug-count">{description.length} / {limits.DESCRIPTION_MAX || 5000}</small>
        </label>

        <div className="bug-field">
          <span>{L('Bilder', 'Images')} <em>{images.length} / {limits.MAX_IMAGES || 6}</em></span>
          <div
            className={`bug-drop ${dragging ? 'is-dragging' : ''}`}
            onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
          >
            {images.map((item) => (
              <figure key={item.key} className={`bug-thumb is-${item.status}`}>
                <img src={item.preview} alt={item.name} />
                {item.status === 'uploading' ? <span className="bug-thumb-progress" style={{ width: `${item.progress}%` }} /> : null}
                {item.status === 'error' ? <figcaption>{item.error}</figcaption> : null}
                <button type="button" className="bug-thumb-remove" onClick={() => removeImage(item.key)} aria-label={L(`${item.name} entfernen`, `Remove ${item.name}`)}><CloseIcon size={12} /></button>
              </figure>
            ))}
            {images.length < (limits.MAX_IMAGES || 6) ? (
              <button type="button" className="bug-add" onClick={() => fileRef.current?.click()}>
                <ImageIcon size={20} />
                <span>{L('Bild hinzufügen', 'Add image')}</span>
                <small>{L('oder hierher ziehen oder mit Strg+V einfügen', 'or drop here or paste with Ctrl+V')}</small>
              </button>
            ) : null}
          </div>
          <input ref={fileRef} type="file" accept={TYPES.join(',')} multiple hidden onChange={(event) => { addFiles(event.target.files); event.target.value = ''; }} />
        </div>

        <p className="bug-context-hint">{L('Mitgesendet werden die aktuelle Seite, dein Browser und die Fenstergröße.', 'The current page, your browser and the window size are sent along.')}</p>
        {broken ? <InlineNotice tone="warning" persistent>{L('Ein Bild konnte nicht hochgeladen werden. Entferne es oder füge es erneut hinzu.', 'An image could not be uploaded. Remove it or add it again.')}</InlineNotice> : null}
        {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
        {history}
      </div>
      <footer className="bug-actions">
        {onClose ? <button type="button" className="btn-secondary" onClick={onClose} disabled={sending}>{L('Abbrechen', 'Cancel')}</button> : null}
        <button type="submit" className="btn-primary" disabled={sending || uploading || broken}>
          {sending ? L('Wird gesendet…', 'Sending…') : uploading ? L('Bilder werden hochgeladen…', 'Uploading images…') : T('send')}
        </button>
      </footer>
    </form>
  );
}
