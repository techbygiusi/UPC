import React, { useEffect, useState } from 'react';
import { adminFileManagerApi, getErrorMessage } from '../../services/api';
import { FolderIcon } from '../Icons';
import '../../styles/file-manager.css';
import { openPortalTab } from '../../services/portalContext';

/**
 * 1.5.4: per server: may its users use the file manager, and which folder is its root.
 * Self-service servers: on by default, the administrator may switch it off; their files
 * stay private (administrators cannot open them). Admin-assigned servers: off by default;
 * administrators can always open their files.
 */
export default function AdminFileManagerSettings({ resourceId, language = 'en', classic = false, saveRef = null }) {
  const de = language === 'de';
  const L = (en, german) => (de ? german : en);
  const [state, setState] = useState(null);
  const [enabled, setEnabled] = useState(false);
  const [folder, setFolder] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let alive = true;
    setState(null);
    setError('');
    adminFileManagerApi.get(resourceId).then((response) => {
      if (!alive) return;
      setState(response.data);
      setEnabled(!!response.data.enabled);
      setFolder(response.data.path || '');
    }).catch((err) => { if (alive) setError(getErrorMessage(err, 'The file manager settings could not be loaded')); });
    return () => { alive = false; };
  }, [resourceId]);

  useEffect(() => { if (!saved) return undefined; const timer = setTimeout(() => setSaved(false), 3000); return () => clearTimeout(timer); }, [saved]);

  const save = async () => {
    setBusy(true);
    setError('');
    try {
      // The default stays the default: an unchanged self-service switch is not stored.
      const explicit = state?.explicit || enabled !== !!state?.selfService;
      await adminFileManagerApi.save(resourceId, { enabled: explicit ? enabled : null, path: folder.trim() });
      setState((current) => ({ ...current, enabled, explicit, path: folder.trim() }));
      setSaved(true);
    } catch (err) {
      setError(getErrorMessage(err, 'The file manager settings could not be saved'));
    } finally {
      setBusy(false);
    }
  };

  // 1.5.77: inside a form with its own Save button the parent saves these settings too
  const changedNow = state && (enabled !== !!state.enabled || folder.trim() !== (state.path || ''));
  useEffect(() => {
    if (!saveRef) return undefined;
    // errors go up to the parent form, which shows them and keeps the editor open
    saveRef.current = async () => {
      if (!changedNow) return;
      const explicit = state?.explicit || enabled !== !!state?.selfService;
      await adminFileManagerApi.save(resourceId, { enabled: explicit ? enabled : null, path: folder.trim() });
    };
    return () => { saveRef.current = null; };
  });

  if (!state && !error) return <p className="mac-muted">{L('Loading…', 'Wird geladen…')}</p>;
  const changed = state && (enabled !== !!state.enabled || folder.trim() !== (state.path || ''));
  const placeholder = L('Default: / (Linux) or C:\\ (Windows)', 'Standard: / (Linux) oder C:\\ (Windows)');

  return (
    <div className={classic ? 'admin-fm-settings classic' : 'admin-fm-settings'}>
      {error ? <div className="mac-inline-error" role="alert">{error}</div> : null}
      {state ? (
        <>
          <dl className="mac-list mac-form-list">
            <div className="mac-toggle-row">
              <dt>
                <span>{L('File manager for users', 'Dateiverwaltung für Benutzer')}</span>
                <small>{state.selfService
                  ? L('Self-service: on by default for the owner and shares with console access.', 'Self-Service: Standardmäßig an für den Besitzer und Freigaben mit Konsolenzugriff.')
                  : L('Users with access to this server may browse, edit, upload and download files.', 'Benutzer mit Zugriff auf diesen Server dürfen Dateien ansehen, bearbeiten, hoch- und herunterladen.')}</small>
              </dt>
              <dd><button type="button" role="switch" aria-checked={enabled} aria-label={L('File manager for users', 'Dateiverwaltung für Benutzer')} className={`toggle-clean ${enabled ? 'active' : ''}`} onClick={() => setEnabled((value) => !value)}><span /></button></dd>
            </div>
            <div>
              <dt>{L('Start folder', 'Startordner')}<small>{L('The file manager opens here and only shows what is inside.', 'Die Dateiverwaltung öffnet hier und zeigt nur, was darin liegt.')}</small></dt>
              <dd><input className="mac-input mono" value={folder} onChange={(event) => setFolder(event.target.value)} placeholder={placeholder} aria-label={L('Start folder', 'Startordner')} spellCheck={false} maxLength={260} /></dd>
            </div>
          </dl>
          <div className="admin-fm-actions">
            {saved ? <span className="mac-muted" role="status">{L('Saved.', 'Gespeichert.')}</span> : null}
            {state.adminCanOpen ? (
              <button type="button" className="btn-secondary" onClick={() => openPortalTab(`/admin/servers/${resourceId}/files`)}>
                <FolderIcon size={15} /><span>{L('Open files', 'Dateien öffnen')}</span>
              </button>
            ) : null}
            {saveRef ? null : <button type="button" className="btn-primary" onClick={save} disabled={busy || !changed}>{busy ? L('Saving…', 'Speichert…') : L('Save', 'Speichern')}</button>}
          </div>
          {!state.adminCanOpen && state.selfService ? <p className="mac-muted admin-fm-note">{L('The files of a self-service server are private to its owner.', 'Die Dateien eines Self-Service-Servers gehören allein seinem Besitzer.')}</p> : null}
        </>
      ) : null}
    </div>
  );
}
