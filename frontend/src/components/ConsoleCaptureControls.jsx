import React, { useCallback, useEffect, useRef, useState } from 'react';
import Modal from './Modal';
import { CameraIcon, RecordIcon, FilmIcon, DownloadIcon, TrashIcon, PlayIcon, CloseIcon } from './Icons';
import { userApi, getErrorMessage } from '../services/api';
import { readStoredLanguage } from './LanguageSwitch';
import { createConsoleRecorder, recordingSupported, takeScreenshot, MAX_RECORDING_MS } from '../services/consoleCapture';

// 1.4.2: screenshot, manual session recording and the recordings list for the
// web console (terminal and VM screen). Recordings are kept 14 days.
const zl = (de, en) => (readStoredLanguage() === 'de' ? de : en);

function formatDuration(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const pad = (value) => String(value).padStart(2, '0');
  const h = Math.floor(total / 3600);
  return h ? `${h}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}` : `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 * 1024 * 1024) return `${(value / 1024 / 1024 / 1024).toFixed(1)} GB`;
  if (value >= 1024 * 1024) return `${(value / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(value / 1024))} KB`;
}

function daysLeft(expiresAt) {
  const ms = new Date(expiresAt).getTime() - Date.now();
  return Math.max(0, Math.ceil(ms / (24 * 60 * 60 * 1000)));
}

function RecordingsModal({ resourceId, activeId = null, onClose }) {
  const [scope, setScope] = useState('resource');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const language = readStoredLanguage();

  const load = useCallback(async () => {
    try {
      setError('');
      const response = await userApi.listRecordings(scope === 'resource' ? resourceId : null);
      setData(response.data || null);
    } catch (err) {
      setError(getErrorMessage(err, zl('Aufnahmen konnten nicht geladen werden.', 'Recordings could not be loaded.')));
    }
  }, [resourceId, scope]);

  useEffect(() => { load(); }, [load]);

  const remove = async (id) => {
    setBusyId(id);
    try { await userApi.deleteRecording(id); await load(); } catch (err) {
      setError(getErrorMessage(err, zl('Aufnahme konnte nicht gelöscht werden.', 'Recording could not be deleted.')));
    } finally { setBusyId(''); }
  };

  const recordings = data?.recordings || [];
  const dateFormat = new Intl.DateTimeFormat(language === 'de' ? 'de-DE' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <Modal title={zl('Aufnahmen', 'Recordings')} onClose={onClose} className="console-recordings-modal" closeLabel={zl('Schließen', 'Close')}>
      <div className="console-recordings-head">
        <p className="muted">{zl(
          `Aufnahmen bleiben ${data?.retentionDays || 14} Tage gespeichert und werden danach automatisch gelöscht. Bitte rechtzeitig herunterladen.`,
          `Recordings are kept for ${data?.retentionDays || 14} days and deleted automatically afterwards. Please download them in time.`
        )}</p>
        <div className="app-store-categories console-recordings-scope" role="tablist">
          <button type="button" role="tab" aria-selected={scope === 'resource'} className={`app-store-chip ${scope === 'resource' ? 'active' : ''}`} onClick={() => setScope('resource')}>{zl('Diese Maschine', 'This machine')}</button>
          <button type="button" role="tab" aria-selected={scope === 'all'} className={`app-store-chip ${scope === 'all' ? 'active' : ''}`} onClick={() => setScope('all')}>{zl('Alle', 'All')}</button>
        </div>
      </div>
      {error ? <div className="alert alert-danger">{error}</div> : null}
      {!data && !error ? <div className="console-recordings-empty"><span className="spinner" /></div> : null}
      {data && recordings.length === 0 ? <div className="console-recordings-empty muted">{zl('Noch keine Aufnahmen vorhanden.', 'No recordings yet.')}</div> : null}
      {recordings.length > 0 ? (
        <ul className="console-recordings-list">
          {recordings.map((item) => {
            const left = daysLeft(item.expiresAt);
            return (
              <li key={item.id}>
                <div className="console-recordings-main">
                  <strong>{item.resourceName || zl('Konsole', 'Console')}</strong>
                  <span className="muted">
                    {dateFormat.format(new Date(item.createdAt))}
                    {' · '}{item.kind === 'vnc' ? zl('Grafisch', 'Graphical') : 'Terminal'}
                    {item.format ? ` · ${String(item.format).toUpperCase()}` : ''}
                    {item.converting ? zl(' · wird zu MP4 umgewandelt', ' · converting to MP4') : ''}
                    {item.durationMs ? ` · ${formatDuration(item.durationMs)}` : ''}
                    {' · '}{formatBytes(item.sizeBytes)}
                  </span>
                </div>
                <span className={`console-recordings-expiry ${left <= 2 ? 'is-soon' : ''}`}>
                  {item.status === 'recording' ? zl('Läuft…', 'Recording…') : zl(`noch ${left} ${left === 1 ? 'Tag' : 'Tage'}`, `${left} ${left === 1 ? 'day' : 'days'} left`)}
                </span>
                <div className="console-recordings-actions">
                  <a className={`btn-secondary btn-small ${item.status !== 'ready' ? 'is-disabled' : ''}`} href={item.status === 'ready' ? userApi.recordingDownloadUrl(item.id) : undefined} download aria-disabled={item.status !== 'ready'}>
                    <DownloadIcon size={15} /> {zl('Herunterladen', 'Download')}
                  </a>
                  <button type="button" className="btn-secondary btn-small console-recordings-delete" onClick={() => remove(item.id)} disabled={busyId === item.id || item.id === activeId} aria-label={item.status === 'recording' ? zl('Abbrechen und löschen', 'Cancel and delete') : zl('Löschen', 'Delete')} title={item.id === activeId ? zl('Läuft in diesem Tab, oben beenden oder abbrechen', 'Running in this tab, stop or cancel it above') : (item.status === 'recording' ? zl('Abbrechen und löschen', 'Cancel and delete') : zl('Löschen', 'Delete'))}>
                    <TrashIcon size={15} />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
      {/* 1.4.26: like the other popups – no X, the close button sits bottom right. */}
      <div className="form-actions console-recordings-actions-row">
        {data ? <span className="console-recordings-foot muted">{zl('Belegt', 'Used')}: {formatBytes(data.usedBytes)} / {formatBytes(data.quotaBytes)}</span> : <span />}
        <button type="button" className="btn-primary" onClick={onClose}>{zl('Schließen', 'Close')}</button>
      </div>
    </Modal>
  );
}

const PauseGlyph = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6.5" y="5" width="3.6" height="14" rx="1.2" /><rect x="13.9" y="5" width="3.6" height="14" rx="1.2" /></svg>
);

export default function ConsoleCaptureControls({ resourceId, resourceName, getSource, available, onRecordingChange, onAttention }) {
  const [state, setState] = useState('idle'); // idle | starting | recording | paused | saving | cancelling
  const [startedAt, setStartedAt] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [notice, setNotice] = useState('');
  const [noticeSticky, setNoticeSticky] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const recorderRef = useRef(null);
  const noticeTimer = useRef(null);
  const supported = recordingSupported();

  // 1.4.23: errors stay until closed and bring the (hidden) bar into view.
  const attentionRef = useRef(onAttention);
  attentionRef.current = onAttention;
  const showNotice = useCallback((text, { sticky = false } = {}) => {
    setNotice(text);
    setNoticeSticky(!!sticky);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    if (sticky) attentionRef.current?.();
    else noticeTimer.current = setTimeout(() => setNotice(''), 6000);
  }, []);

  // The REC pill shows the recorded time (pauses excluded).
  useEffect(() => {
    onRecordingChange?.(['recording', 'paused'].includes(state)
      ? { paused: state === 'paused', base: recorderRef.current?.elapsed() || 0, at: Date.now() }
      : null);
  }, [state, startedAt, onRecordingChange]);

  useEffect(() => {
    if (state !== 'recording') return undefined;
    const timer = setInterval(() => setElapsed(recorderRef.current?.elapsed() || 0), 500);
    return () => clearInterval(timer);
  }, [state, startedAt]);

  // Leaving the page stops the recording; closing the tab finishes it best effort.
  useEffect(() => {
    const onPageHide = () => recorderRef.current?.abandon();
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      recorderRef.current?.stop();
      if (noticeTimer.current) clearTimeout(noticeTimer.current);
    };
  }, []);

  const screenshot = async () => {
    const ok = await takeScreenshot(getSource(), resourceName).catch(() => false);
    if (!ok) showNotice(zl('Kein Bild verfügbar. Ist die Konsole verbunden?', 'No picture available. Is the console connected?'));
  };

  const togglePause = () => {
    const recorder = recorderRef.current;
    if (!recorder) return;
    if (state === 'paused') recorder.resume();
    else if (state === 'recording') recorder.pause();
  };
  const cancelRecording = () => { recorderRef.current?.cancel(); };

  const toggleRecording = async () => {
    if (state === 'recording' || state === 'paused') {
      await recorderRef.current?.stop();
      return;
    }
    if (state !== 'idle') return;
    if (!supported) {
      showNotice(zl('Dieser Browser unterstützt keine Aufnahme.', 'This browser does not support recording.'));
      return;
    }
    setState('starting');
    const recorder = createConsoleRecorder({
      getSource,
      api: userApi,
      resourceId,
      onStateChange: (event) => {
        if (event.state === 'recording') { setStartedAt(Date.now()); setElapsed(event.elapsed || 0); setState('recording'); }
        if (event.state === 'paused') { setElapsed(event.elapsed || 0); setState('paused'); }
        if (event.state === 'saving') setState('saving');
        if (event.state === 'cancelling') setState('cancelling');
        if (event.state === 'idle') {
          setState('idle');
          recorderRef.current = null;
          if (event.cancelled) showNotice(zl('Aufnahme abgebrochen und verworfen.', 'Recording cancelled and discarded.'));
          else if (event.recording) showNotice(zl('Aufnahme gespeichert. Unter „Aufnahmen“ 14 Tage herunterladbar.', 'Recording saved. Downloadable under “Recordings” for 14 days.'));
        }
        if (event.state === 'error') {
          showNotice(`${zl('Aufnahme beendet, Upload fehlgeschlagen', 'Recording stopped, upload failed')}: ${getErrorMessage(event.error, zl('unbekannter Fehler', 'unknown error'))}. ${zl('Der bisherige Teil wurde gespeichert.', 'The part recorded so far was saved.')}`, { sticky: true });
          if (!recorderRef.current?.isRecording()) { setState('idle'); recorderRef.current = null; }
        }
      }
    });
    recorderRef.current = recorder;
    try {
      await recorder.start();
    } catch (err) {
      recorderRef.current = null;
      setState('idle');
      showNotice(getErrorMessage(err, zl('Aufnahme konnte nicht gestartet werden.', 'Recording could not be started.')), { sticky: true });
    }
  };

  const recording = state === 'recording' || state === 'paused';
  const remaining = MAX_RECORDING_MS - elapsed;

  return (
    <>
      <div className="console-capture" role="group" aria-label={zl('Aufnahme', 'Capture')}>
        <button type="button" className="console-v2-icon" onClick={screenshot} disabled={!available} title={zl('Screenshot speichern', 'Save screenshot')} aria-label={zl('Screenshot speichern', 'Save screenshot')}>
          <CameraIcon size={16} />
        </button>
        <button
          type="button"
          className={`console-v2-icon console-record-button ${recording ? 'is-recording' : ''} ${state === 'paused' ? 'is-paused' : ''}`}
          onClick={toggleRecording}
          disabled={(!available && !recording) || ['starting', 'saving', 'cancelling'].includes(state)}
          title={recording ? zl('Aufnahme beenden', 'Stop recording') : zl('Sitzung aufnehmen', 'Record session')}
          aria-label={recording ? zl('Aufnahme beenden', 'Stop recording') : zl('Sitzung aufnehmen', 'Record session')}
          aria-pressed={recording}
        >
          <RecordIcon size={16} />
          {recording ? <span className="console-record-time" title={remaining < 5 * 60 * 1000 ? zl('Endet automatisch nach 2 Stunden', 'Stops automatically after 2 hours') : undefined}>{formatDuration(elapsed)}</span> : null}
          {state === 'saving' ? <span className="console-record-time">{zl('Speichert…', 'Saving…')}</span> : null}
          {state === 'cancelling' ? <span className="console-record-time">{zl('Verwirft…', 'Discarding…')}</span> : null}
        </button>
        {recording ? (
          <>
            <button type="button" className="console-v2-icon console-record-pause" onClick={togglePause} title={state === 'paused' ? zl('Aufnahme fortsetzen', 'Resume recording') : zl('Aufnahme pausieren', 'Pause recording')} aria-label={state === 'paused' ? zl('Aufnahme fortsetzen', 'Resume recording') : zl('Aufnahme pausieren', 'Pause recording')} aria-pressed={state === 'paused'}>
              {state === 'paused' ? <PlayIcon size={15} /> : <PauseGlyph />}
            </button>
            <button type="button" className="console-v2-icon console-record-cancel" onClick={cancelRecording} title={zl('Aufnahme abbrechen (verwerfen)', 'Cancel recording (discard)')} aria-label={zl('Aufnahme abbrechen (verwerfen)', 'Cancel recording (discard)')}>
              <CloseIcon size={15} />
            </button>
          </>
        ) : null}
        <button type="button" className="console-v2-icon" onClick={() => setListOpen(true)} title={zl('Aufnahmen', 'Recordings')} aria-label={zl('Aufnahmen', 'Recordings')}>
          <FilmIcon size={16} />
        </button>
        {notice ? (
          <div className="console-capture-notice" role="status">
            <span>{notice}</span>
            {/* 1.4.27: only lasting (error) notices get a close button. */}
            {noticeSticky ? <button type="button" className="console-capture-notice-close" onClick={() => setNotice('')} aria-label={zl('Schließen', 'Close')}><CloseIcon size={13} /></button> : null}
          </div>
        ) : null}
      </div>
      {listOpen ? <RecordingsModal resourceId={resourceId} activeId={recorderRef.current?.currentId?.() || null} onClose={() => setListOpen(false)} /> : null}
    </>
  );
}
