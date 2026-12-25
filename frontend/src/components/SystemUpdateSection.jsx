import React, { useCallback, useEffect, useRef, useState } from 'react';
import { adminApi, getErrorMessage } from '../services/api';
import { portalConfirm } from '../services/confirm';
import { SettingsSection, SettingsMessage } from './SettingsLayout';
import { CloseIcon, DownloadIcon, OpenExternalIcon, RefreshIcon } from './Icons';
import LogOutput from './LogOutput';

/*
 * 1.5.113: System update. Shows the running UPC version and the releases on GitHub, starts an
 * update and returns to one of the versions kept on this server (the updater keeps the last 5).
 * The work is done by the updater container; this section only asks for it and shows its progress.
 */

function when(value, de) {
  if (!value) return '';
  try {
    return new Date(value).toLocaleString(de ? 'de-DE' : 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch (_) { return String(value); }
}

export default function SystemUpdateSection({ language = 'en' }) {
  const de = language === 'de';
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [restarting, setRestarting] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [hiddenFailure, setHiddenFailure] = useState('');
  // 1.5.115: while an update or rollback runs the page watches UPC restart. Errors in that time (no answer,
  // 502/503 of a proxy, a signed out session) only mean "restarting". Once UPC answers again with the update
  // finished, the page reloads itself, so the new version of the interface is loaded.
  const watch = useRef(null); // { from: version before, since: ms, down: UPC did not answer in between }
  const [watching, setWatching] = useState(false);

  const load = useCallback(async (refresh = false) => {
    try {
      const response = await adminApi.getSystemUpdate(refresh);
      const next = response.data;
      const runningNow = next?.updater?.state === 'working' || next?.updater?.pending === true
        || (watch.current && Date.now() - watch.current.since < 20000);
      if (runningNow && !watch.current) { watch.current = { from: next.current, since: Date.now(), down: false }; setWatching(true); }
      if (!runningNow && watch.current) {
        const before = watch.current;
        watch.current = null;
        setWatching(false);
        if (before.down || (next?.current && before.from && next.current !== before.from)) {
          window.location.reload();
          return next;
        }
      }
      setData(next);
      setRestarting(false);
      setError('');
      return next;
    } catch (err) {
      if (watch.current && Date.now() - watch.current.since < 20 * 60 * 1000) {
        watch.current.down = true;
        setRestarting(true);
        return null;
      }
      watch.current = null;
      setWatching(false);
      setRestarting(false);
      setError(getErrorMessage(err, de ? 'Der Update-Status konnte nicht geladen werden.' : 'The update status could not be loaded.'));
      return null;
    }
  }, [de]);

  useEffect(() => { load(false); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const working = data?.updater?.state === 'working' || data?.updater?.pending === true || restarting || watching;
  useEffect(() => {
    if (!working) return undefined;
    const id = window.setInterval(() => load(false), 3000);
    return () => window.clearInterval(id);
  }, [working, load]);

  if (data && data.enabled === false) return null;

  // 1.5.126: update and return are confirmed in the centered portal dialog, not in a strip at the top of the card
  const askAndRun = async (action, version) => {
    const update = action === 'update';
    const confirmed = await portalConfirm(de
      ? 'UPC ist dabei einige Minuten nicht erreichbar. Laufende Server und Apps auf Proxmox laufen weiter. Startet die neue Version nicht, kehrt UPC von selbst zurück.'
      : 'UPC is unreachable for a few minutes. Servers and apps on Proxmox keep running. If the new version does not start, UPC returns by itself.', {
      title: update ? (de ? `UPC auf ${version} aktualisieren?` : `Update UPC to ${version}?`) : (de ? `Zu ${version} zurückkehren?` : `Return to ${version}?`),
      confirmLabel: update ? (de ? 'Jetzt aktualisieren' : 'Update now') : (de ? 'Zurückkehren' : 'Return'),
      cancelLabel: de ? 'Abbrechen' : 'Cancel'
    });
    if (!confirmed) return;
    setBusy(action);
    setError('');
    try {
      const response = update
        ? await adminApi.startSystemUpdate(version)
        : await adminApi.startSystemRollback(version);
      watch.current = { from: data?.current || '', since: Date.now(), down: false };
      setWatching(true);
      setData(response.data?.overview || data);
      window.setTimeout(() => load(false), 1500);
    } catch (err) {
      setError(getErrorMessage(err, de ? 'Das Update konnte nicht gestartet werden.' : 'The update could not be started.'));
    } finally {
      setBusy('');
    }
  };

  const check = async () => {
    setBusy('check');
    await load(true);
    setBusy('');
  };

  const updater = data?.updater || {};
  const newest = data?.newer?.[0] || null;
  const versions = data?.versions || [];
  const footer = (
    <>
      <button type="button" className="btn-secondary" onClick={check} disabled={!!busy || working}>
        <RefreshIcon size={15} /> {busy === 'check' ? (de ? 'Prüft…' : 'Checking…') : (de ? 'Jetzt prüfen' : 'Check now')}
      </button>
      {data?.updateAvailable && updater.present ? (
        <button type="button" className="btn-primary" onClick={() => askAndRun('update', data.latest)} disabled={!!busy || working}>
          <DownloadIcon size={15} /> {busy === 'update' ? (de ? 'Startet…' : 'Starting…') : de ? `${data.latest} installieren` : `Install ${data.latest}`}
        </button>
      ) : null}
    </>
  );

  let stateText = '';
  if (!data) stateText = de ? 'Lädt…' : 'Loading…';
  else if (!data.current) stateText = de ? 'Unbekannt' : 'Unknown';
  else if (data.updateAvailable) stateText = de ? `Update auf ${data.latest} verfügbar` : `Update to ${data.latest} available`;
  else if (data.latest) stateText = de ? 'Aktuell' : 'Up to date';

  return (
    <SettingsSection
      id="settings-system-update"
      icon={DownloadIcon}
      title={de ? 'System-Update' : 'System update'}
      description={data?.edition && data.edition !== 'upc' ? (de
        // 1.5.141: an edition updates from its own signed update server, never from GitHub
        ? `Neue Versionen kommen signiert vom Update-Server dieser Edition. Vor jedem Update werden die laufende Version und die Datenbank gesichert. Zu den letzten ${updater.keep || 5} Versionen kannst du zurückkehren.`
        : `New versions come signed from the update server of this edition. Before every update the running version and the database are saved. You can return to the last ${updater.keep || 5} versions.`) : de
        ? `Neue Versionen von UPC kommen als Releases auf GitHub (${data?.repo || 'techbygiusi/UPC'}). Vor jedem Update werden die laufende Version und die Datenbank gesichert. Zu den letzten ${updater.keep || 5} Versionen kannst du zurückkehren.`
        : `New versions of UPC come as releases on GitHub (${data?.repo || 'techbygiusi/UPC'}). Before every update the running version and the database are saved. You can return to the last ${updater.keep || 5} versions.`}
      footer={footer}
      footerNote={data?.checkedAt ? (de ? `Geprüft ${when(data.checkedAt, de)}` : `Checked ${when(data.checkedAt, de)}`) : ''}
    >
      <div className="sysupd">
        <div className="sysupd-facts">
          <div><span>{de ? 'Installiert' : 'Installed'}</span><strong>{data?.current || '–'}</strong></div>
          <div><span>{de ? 'Neuestes Release' : 'Latest release'}</span><strong>{data?.latest || '–'}</strong></div>
          <div><span>Status</span><strong className={data?.updateAvailable ? 'is-new' : ''}>{stateText}</strong></div>
        </div>

        {data && !updater.present ? (
          <SettingsMessage tone="warning">
            {de ? 'Der Updater läuft nicht. Updates und Rückkehr gehen erst, wenn er läuft. Im UPC-Ordner auf dem Server: ' : 'The updater is not running. Updates and rollbacks need it. In the UPC folder on the server: '}
            <code className="upc-copy">docker compose up -d --build updater</code>
          </SettingsMessage>
        ) : null}
        {data?.error ? <SettingsMessage tone="warning">{data.error}</SettingsMessage> : null}
        {data?.updateAvailable && data?.lineRestart ? (
          <SettingsMessage tone="info">
            {de
              ? `Die Versionsnummern von UPC beginnen neu. ${data.latest} ist neuer als deine ${data.current} und folgt auf sie.`
              : `The version numbers of UPC start again. ${data.latest} is newer than your ${data.current} and follows it.`}
          </SettingsMessage>
        ) : null}

        {working ? (
          <div className="sysupd-progress" role="status">
            <span className="spinner" aria-hidden="true" />
            <div>
              <strong>{updater.action === 'rollback' ? (de ? `Rückkehr zu ${updater.target}` : `Returning to ${updater.target}`) : (de ? `Update auf ${updater.target}` : `Updating to ${updater.target}`)}</strong>
              <small>{restarting ? (de ? 'UPC startet neu. Die Seite verbindet sich gleich wieder.' : 'UPC restarts. The page reconnects in a moment.') : (updater.step || (de ? 'Startet…' : 'Starting…'))}</small>
            </div>
          </div>
        ) : null}
        {!working && updater.state === 'done' && updater.message ? <SettingsMessage tone="success">{updater.message}</SettingsMessage> : null}
        {!working && updater.state === 'failed' && updater.message && hiddenFailure !== updater.finishedAt ? (
          <div className="settings-v8-message is-danger sysupd-failure" role="alert">
            <span>{updater.message}</span>
            <button type="button" className="sysupd-close" onClick={() => setHiddenFailure(updater.finishedAt)} aria-label={de ? 'Schließen' : 'Close'}><CloseIcon size={14} /></button>
          </div>
        ) : null}

        {newest && data?.updateAvailable ? (
          <div className="sysupd-notes">
            <div className="sysupd-notes-head">
              <strong>{newest.name}</strong>
              {newest.url ? <a className="btn-secondary btn-small" href={newest.url} target="_blank" rel="noreferrer"><OpenExternalIcon size={14} /> GitHub</a> : null}
            </div>
            <small>{when(newest.publishedAt, de)}</small>
            {newest.notes ? <pre>{newest.notes}</pre> : null}
          </div>
        ) : null}

        {versions.length ? (
          <div className="sysupd-versions">
            <span className="sysupd-label">{de ? 'Gesicherte Versionen' : 'Saved versions'}</span>
            {versions.map((item) => (
              <div className="sysupd-version" key={item.version}>
                <div><strong>{item.version}</strong><small>{de ? `Gesichert ${when(item.savedAt, de)}` : `Saved ${when(item.savedAt, de)}`}</small></div>
                <button type="button" className="btn-secondary btn-small" onClick={() => askAndRun('rollback', item.version)} disabled={!!busy || working || !updater.present}>
                  {de ? 'Zu dieser Version zurückkehren' : 'Return to this version'}
                </button>
              </div>
            ))}
          </div>
        ) : null}

        {data?.log ? (
          <div className="sysupd-log">
            <button type="button" className="btn-secondary btn-small" onClick={() => setShowLog((value) => !value)}>{showLog ? (de ? 'Update-Protokoll ausblenden' : 'Hide update log') : (de ? 'Update-Protokoll zeigen' : 'Show update log')}</button>
            {showLog ? <LogOutput copyText={data.log}>{data.log}</LogOutput> : null}
          </div>
        ) : null}
        <SettingsMessage tone="danger">{error}</SettingsMessage>
      </div>
    </SettingsSection>
  );
}
