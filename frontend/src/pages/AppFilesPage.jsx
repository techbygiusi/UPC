import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import '../styles/globals.css';
import { getErrorMessage } from '../services/api';
import { readStoredLanguage } from '../components/LanguageSwitch';
import { ArrowLeftIcon, CloseIcon, RefreshIcon } from '../components/Icons';
import FileManager from '../components/files/FileManager';
import { appFileSource } from '../components/files/appFileSource';
import usePageTitle from '../hooks/usePageTitle';

/**
 * File manager of an App Store installation as its own page (/apps/:id/files).
 * 1.5.3: the explorer itself is components/files/FileManager.jsx – the same component the
 * desktop view shows as a window. This page only adds the top bar.
 */
export function restartAction(language) {
  const de = language === 'de';
  // The button the app source adds to the toolbar: apps load changed files after a restart.
  return function RestartButton({ source, setNotice, setError, busy, setBusy }) {
    const restart = async () => {
      setBusy('restart');
      setError('');
      try { await source.restart(); setNotice(de ? 'App neu gestartet.' : 'App restarted.'); }
      catch (err) { setError(getErrorMessage(err, 'The app could not be restarted')); }
      finally { setBusy(''); }
    };
    return (
      <button type="button" className="fm-btn" onClick={restart} disabled={!!busy} aria-label={de ? 'App neu starten' : 'Restart app'} title={de ? 'Die App lädt neue oder geänderte Dateien nach einem Neustart.' : 'The app loads new or changed files after a restart.'}>
        <RefreshIcon size={15} /><span>{busy === 'restart' ? (de ? 'Startet neu…' : 'Restarting…') : (de ? 'App neu starten' : 'Restart app')}</span>
      </button>
    );
  };
}

export default function AppFilesPage() {
  const { deploymentId } = useParams();
  const language = readStoredLanguage() === 'de' ? 'de' : 'en';
  const de = language === 'de';
  const [title, setTitle] = useState('');
  const source = useMemo(() => appFileSource(deploymentId), [deploymentId]);
  const extra = useMemo(() => restartAction(language), [language]);
  const onTitle = useCallback((name) => setTitle(name), []);
  usePageTitle(title || null, title ? (de ? 'Dateiverwaltung' : 'File manager') : null);

  useEffect(() => {
    document.body.classList.add('app-files-route');
    return () => document.body.classList.remove('app-files-route');
  }, []);

  // 1.5.141: shown in a frame of the portal (?embed=1, e.g. a desktop window of an edition): no back link,
  // closing tells the portal around it (same as the console)
  const embedded = (() => { try { return new URLSearchParams(window.location.search).get('embed') === '1' && window.parent !== window; } catch (_) { return false; } })();
  const closeTab = () => {
    if (embedded) {
      try { window.parent.postMessage({ type: 'portal-frame-close', path: window.location.pathname }, window.location.origin); } catch (_) { /* noop */ }
      return;
    }
    window.close();
    setTimeout(() => { window.location.href = '/dashboard'; }, 150);
  };

  return (
    <div className="app-page app-files-page files-v2 fm-page">
      <header className="console-v2-topbar">
        {embedded ? null : <Link className="console-v2-back" to="/dashboard?tab=apps" title={de ? 'Zurück' : 'Back'} aria-label={de ? 'Zurück' : 'Back'}><ArrowLeftIcon size={16} /></Link>}
        <div className="console-v2-crumb">
          <span className="console-v2-crumb-parent">Apps</span>
          <span className="console-v2-crumb-sep" aria-hidden="true">›</span>
          <strong title={title}>{title || (de ? 'Dateiverwaltung' : 'File manager')}</strong>
          <span className="console-v2-crumb-sep" aria-hidden="true">·</span>
          <span>{de ? 'Dateien' : 'Files'}</span>
        </div>
        <div className="console-v2-spacer" />
        <button type="button" className="console-v2-icon" onClick={closeTab} title={embedded ? (de ? 'Schließen' : 'Close') : (de ? 'Tab schließen' : 'Close tab')} aria-label={embedded ? (de ? 'Schließen' : 'Close') : (de ? 'Tab schließen' : 'Close tab')}><CloseIcon size={16} /></button>
      </header>
      <FileManager source={source} language={language} onTitle={onTitle} toolbarExtra={extra} />
    </div>
  );
}
