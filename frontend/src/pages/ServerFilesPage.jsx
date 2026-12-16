import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import '../styles/globals.css';
import { readStoredLanguage } from '../components/LanguageSwitch';
import { ArrowLeftIcon, CloseIcon } from '../components/Icons';
import FileManager from '../components/files/FileManager';
import { serverFileSource } from '../components/files/serverFileSource';
import usePageTitle from '../hooks/usePageTitle';

/**
 * 1.5.4: file manager of a server as its own page: /servers/:resourceId/files for users,
 * /admin/servers/:resourceId/files for administrators (admin-assigned servers).
 */
export default function ServerFilesPage({ admin = false }) {
  const { resourceId } = useParams();
  const language = readStoredLanguage() === 'de' ? 'de' : 'en';
  const de = language === 'de';
  const [title, setTitle] = useState('');
  const source = useMemo(() => serverFileSource(resourceId, { admin }), [resourceId, admin]);
  const onTitle = useCallback((name) => setTitle(name), []);
  usePageTitle(title || null, title ? (de ? 'Dateiverwaltung' : 'File manager') : null);

  useEffect(() => {
    document.body.classList.add('app-files-route');
    return () => document.body.classList.remove('app-files-route');
  }, []);

  const closeTab = () => {
    window.close();
    setTimeout(() => { window.location.href = admin ? '/admin' : '/dashboard'; }, 150);
  };

  return (
    <div className="app-page app-files-page files-v2 fm-page">
      <header className="console-v2-topbar">
        <Link className="console-v2-back" to={admin ? '/admin' : '/dashboard?tab=services'} title={de ? 'Zurück' : 'Back'} aria-label={de ? 'Zurück' : 'Back'}><ArrowLeftIcon size={16} /></Link>
        <div className="console-v2-crumb">
          <span className="console-v2-crumb-parent">{de ? 'Server' : 'Servers'}</span>
          <span className="console-v2-crumb-sep" aria-hidden="true">›</span>
          <strong title={title}>{title || (de ? 'Dateiverwaltung' : 'File manager')}</strong>
          <span className="console-v2-crumb-sep" aria-hidden="true">·</span>
          <span>{de ? 'Dateien' : 'Files'}</span>
        </div>
        <div className="console-v2-spacer" />
        <button type="button" className="console-v2-icon" onClick={closeTab} title={de ? 'Tab schließen' : 'Close tab'} aria-label={de ? 'Tab schließen' : 'Close tab'}><CloseIcon size={16} /></button>
      </header>
      <FileManager source={source} language={language} onTitle={onTitle} />
    </div>
  );
}
