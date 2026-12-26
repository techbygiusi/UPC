import React, { useEffect, useMemo, useState } from 'react';
import { portalConfirm } from '../services/confirm';
import { userApi, getErrorMessage, translateMessage } from '../services/api';
import { BackupIcon } from './Icons';
import { EmptyState, InlineNotice, SectionCard } from './UiBits';
import PortalSelect from './PortalSelect';
import { useChapterPicker } from './chapterFrame.js';
import TimePicker from './TimePicker';
import PageSkeleton from './PageSkeleton';
import TrashButton from './TrashButton';

function formatBytes(value) {
  const bytes = Number(value || 0);
  if (!bytes) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = bytes; let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i += 1; }
  return `${n.toFixed(n >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}
function formatDate(unix) {
  const n = Number(unix || 0);
  if (!n) return '—';
  return new Date(n * 1000).toLocaleString();
}
const sleep = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));


export default function UserBackups({ language = 'en' }) {
  const de = language === 'de';
  const [resources, setResources] = useState([]);
  const [resourceId, setResourceId] = useState('');
  const [state, setState] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [warning, setWarning] = useState('');
  const [schedule, setSchedule] = useState({ scheduleType: 'daily', time: '03:00', weekday: 1, monthday: 1 });

  const selected = useMemo(() => resources.find((item) => String(item.id) === String(resourceId)) || null, [resources, resourceId]);

  const loadState = async (id) => {
    if (!id) return null;
    try {
      const response = await userApi.getBackupState(id);
      const next = response.data || null;
      setState(next);
      if (next?.schedule) setSchedule({
        scheduleType: next.schedule.scheduleType || 'daily',
        time: next.schedule.time || '03:00',
        weekday: next.schedule.weekday ?? 1,
        monthday: next.schedule.monthday ?? 1
      });
      else setSchedule((current) => ({ ...current, scheduleType: next?.settings?.allowedSchedules?.[0] || 'daily' }));
      return next;
    } catch (err) {
      setError(getErrorMessage(err, 'Backup details could not be loaded.'));
      return null;
    }
  };

  const loadOptions = async () => {
    setLoading(true); setError('');
    try {
      const response = await userApi.getBackups();
      const items = response.data?.resources || [];
      setResources(items);
      const nextId = items.some((item) => String(item.id) === String(resourceId)) ? resourceId : (items[0]?.id || '');
      setResourceId(nextId);
      if (nextId) await loadState(nextId);
      else setState(null);
    } catch (err) { setError(getErrorMessage(err, 'Backup settings could not be loaded.')); }
    finally { setLoading(false); }
  };

  useEffect(() => { loadOptions(); }, []);

  const choose = async (id) => { setResourceId(id); setError(''); setNotice(''); setWarning(''); setState(null); await loadState(id); };

  const waitForTask = async (response) => {
    const upid = response?.data?.upid || response?.upid || '';
    if (!upid) return;
    const started = Date.now();
    let transientErrors = 0;
    while (Date.now() - started < 10 * 60 * 1000) {
      try {
        const taskResponse = await userApi.getTaskLog(resourceId, upid);
        const task = taskResponse.data?.status || {};
        transientErrors = 0;
        if (task.status === 'stopped') {
          // 1.5.156: "WARNINGS: n" – the task did its work and only logged warnings
          if (/^WARNINGS?(:\s*\d+)?$/i.test(String(task.exitstatus || '').trim())) {
            const lines = Array.isArray(taskResponse.data?.log) ? taskResponse.data.log : [];
            const reasons = [...new Set(lines.map((line) => String(line?.t || '').match(/(?:^|\s)WARN(?:ING)?:\s*(.+)$/)).filter(Boolean).map((match) => match[1].trim()))];
            return { warnings: reasons.length ? reasons : [String(task.exitstatus)] };
          }
          if (task.exitstatus && task.exitstatus !== 'OK') {
            const lines = Array.isArray(taskResponse.data?.log) ? taskResponse.data.log : [];
            const lastError = [...lines].reverse().find((line) => /TASK ERROR|ERROR:/i.test(String(line?.t || '')));
            throw new Error(lastError?.t || `Proxmox task failed: ${task.exitstatus}`);
          }
          return;
        }
      } catch (err) {
        const status = Number(err?.response?.status || 0);
        if (status === 401) throw err;
        if (!status && /Proxmox task failed|TASK ERROR|ERROR:/i.test(String(err?.message || ''))) throw err;
        transientErrors += 1;
        if (transientErrors > 25) throw err;
      }
      await sleep(1200);
    }
    throw new Error(de ? 'Der Proxmox-Vorgang dauert länger als erwartet. Bitte später erneut prüfen.' : 'The Proxmox operation is taking longer than expected. Please check again later.');
  };

  const act = async (key, fn, success) => {
    if (!resourceId || busy) return;
    setBusy(key); setError(''); setNotice(''); setWarning('');
    try {
      const response = await fn();
      const finished = await waitForTask(response);
      await loadState(resourceId);
      if (finished?.warnings?.length) {
        setWarning(`${de ? 'Fertig mit Warnungen von Proxmox' : 'Finished with warnings from Proxmox'}: ${finished.warnings.map((text) => translateMessage(text)).join(' ')}`);
      } else setNotice(success);
    } catch (err) { setError(getErrorMessage(err, 'Backup operation failed.')); }
    finally { setBusy(''); }
  };

  const saveSchedule = async (event) => {
    event.preventDefault();
    await act('schedule', () => userApi.saveBackupSchedule(resourceId, schedule), de ? 'Backup-Zeitplan gespeichert.' : 'Backup schedule saved.');
  };

  const confirmSnapshotRestore = async (item) => {
    const ok = (await portalConfirm(de
      ? `Snapshot „${item.name}“ wirklich wiederherstellen? Der aktuelle Stand des Services wird dadurch ersetzt.`
      : `Restore snapshot “${item.name}”? The current service state will be replaced.`, { danger: true }));
    if (!ok) return;
    act(`restore-snap-${item.name}`, () => userApi.restoreSnapshot(resourceId, item.name), de ? 'Snapshot wurde wiederhergestellt.' : 'Snapshot restored.');
  };

  const confirmBackupRestore = async (item) => {
    const ok = (await portalConfirm(de
      ? `Backup vom ${formatDate(item.ctime)} wirklich wiederherstellen? Der aktuelle Service wird mit diesem Backup überschrieben.`
      : `Restore the backup from ${formatDate(item.ctime)}? The current service will be overwritten with this backup.`, { danger: true }));
    if (!ok) return;
    act(`restore-backup-${item.volid}`, () => userApi.restoreBackup(resourceId, item.volid), de ? 'Backup wurde wiederhergestellt.' : 'Backup restored.');
  };

  // Same skeleton as the page-level loader, so the page does not show a second, different loading state.
  // 1.5.156: inside a window with its own side menu the server list stands in the side menu
  const picked = useChapterPicker({ label: de ? 'Server und Apps' : 'Servers and apps', items: resources.map((item) => ({ id: item.id, label: item.name, hint: item.appStoreApp ? 'App' : (item.clusterName || ''), status: String(item.status || '').toLowerCase() === 'running' ? 'on' : 'off' })), value: resourceId, onChange: (id) => { if (id) choose(id); } });
  if (loading) return <PageSkeleton variant="backups" />;
  if (!resources.length) return <SectionCard><EmptyState title={de ? 'Keine Backups verfügbar' : 'No backups available'} text={de ? 'Für deine Server und Apps ist aktuell kein Cluster mit aktivierten Backups verfügbar.' : 'None of your servers or apps currently belongs to a cluster with backups enabled and configured.'} /></SectionCard>;

  const limits = state?.settings || selected?.settings || {};
  const allowed = limits.allowedSchedules || ['daily'];
  const snapshotSupported = state?.snapshotCapability?.supported !== false;
  // 1.4.86: short, plain message instead of the technical storage reason.
  const snapshotReason = de ? 'Snapshots werden nicht unterstützt.' : 'Snapshots are not supported.';
  // 1.5.5: without snapshot support the snapshot parts are not shown at all (existing snapshots stay visible).
  const showSnapshots = snapshotSupported || (state?.snapshots?.length || 0) > 0;

  return (
    <div className="user-backups-page">
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
      {warning ? <InlineNotice tone="warning" persistent>{warning}</InlineNotice> : null}

      {picked ? null : <SectionCard title={de ? 'Server oder App auswählen' : 'Choose server or app'} subtitle={de ? 'Backups und Snapshots gelten immer für den ausgewählten Server bzw. die ausgewählte App.' : 'Backups and snapshots always apply to the selected server or app.'}>
        <label className="form-group user-backup-service-select"><span>{de ? 'Server oder App' : 'Server or app'}</span><PortalSelect value={resourceId} onChange={(e) => choose(e.target.value)}>{resources.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.appStoreApp ? 'App' : item.clusterName}</option>)}</PortalSelect></label>
      </SectionCard>}

      {state ? <>
        <div className={`backup-limit-grid ${showSnapshots ? 'is-three' : 'is-two'}`}>
          <div><span>{de ? 'Backups' : 'Backups'}</span><strong>{state.backups?.length || 0} / {limits.maxBackups}</strong><small>{de ? `max. ${limits.backupRetentionDays} Tage` : `max. ${limits.backupRetentionDays} days`}</small></div>
          {showSnapshots ? <div><span>{de ? 'Snapshots' : 'Snapshots'}</span><strong>{state.snapshots?.length || 0} / {limits.maxSnapshots}</strong><small>{snapshotSupported ? (de ? `max. ${limits.snapshotRetentionDays} Tage` : `max. ${limits.snapshotRetentionDays} days`) : snapshotReason}</small></div> : null}
          <div><span>{de ? 'Backup-Speicher' : 'Backup storage'}</span><strong>{limits.backupStorage || '—'}</strong><small>{selected?.clusterName || ''}</small></div>
        </div>

        <div className={`backup-user-actions-grid ${snapshotSupported ? '' : 'is-single'}`}>
          {snapshotSupported ? <SectionCard title={de ? 'Snapshot erstellen' : 'Create snapshot'} subtitle={snapshotSupported ? (de ? 'Erstellt einen schnellen Proxmox-Snapshot. Alte Snapshots werden automatisch entfernt.' : 'Create a fast Proxmox snapshot. Old snapshots are removed automatically.') : snapshotReason} action={<BackupIcon size={22} />}>
            <button className="btn-primary" type="button" disabled={!!busy || !snapshotSupported} onClick={() => act('snapshot', () => userApi.createSnapshot(resourceId), de ? 'Snapshot wurde erstellt.' : 'Snapshot created.')}>{busy === 'snapshot' ? (de ? 'Wird erstellt…' : 'Creating…') : (de ? 'Snapshot erstellen' : 'Create snapshot')}</button>
          </SectionCard> : null}
          <SectionCard title={de ? 'Backup jetzt ausführen' : 'Run backup now'} subtitle={de ? 'Erstellt ein vollständiges Backup auf dem vom Administrator ausgewählten Storage.' : 'Create a full backup on the storage selected by the administrator.'} action={<BackupIcon size={22} />}>
            <button className="btn-primary" type="button" disabled={!!busy} onClick={() => act('backup', () => userApi.runBackup(resourceId), de ? 'Backup wurde erstellt.' : 'Backup created.')}>{busy === 'backup' ? (de ? 'Backup läuft…' : 'Backup running…') : (de ? 'Backup starten' : 'Start backup')}</button>
          </SectionCard>
        </div>

        <SectionCard title={de ? 'Regelmäßiger Backup-Plan' : 'Recurring backup schedule'} subtitle={de ? 'Du kannst nur Zeitpläne verwenden, die der Administrator für diesen Cluster erlaubt hat.' : 'You can only use schedule types allowed by the administrator for this cluster.'}>
          <form className="backup-schedule-form" onSubmit={saveSchedule}>
            <label className="form-group"><span>{de ? 'Zeitplan' : 'Schedule'}</span><PortalSelect value={schedule.scheduleType} onChange={(e) => setSchedule((c) => ({ ...c, scheduleType: e.target.value }))}>{allowed.map((value) => <option key={value} value={value}>{(de ? { hourly: 'Stündlich', daily: 'Täglich', weekly: 'Wöchentlich', monthly: 'Monatlich' } : { hourly: 'Hourly', daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' })[value] || (value[0].toUpperCase() + value.slice(1))}</option>)}</PortalSelect></label>
            <label className="form-group"><span>{de ? 'Uhrzeit' : 'Time'}</span><TimePicker value={schedule.time} onChange={(e) => setSchedule((c) => ({ ...c, time: e.target.value }))} aria-label={de ? 'Uhrzeit' : 'Time'} /></label>
            {schedule.scheduleType === 'weekly' ? <label className="form-group"><span>{de ? 'Wochentag' : 'Weekday'}</span><PortalSelect value={schedule.weekday} onChange={(e) => setSchedule((c) => ({ ...c, weekday: Number(e.target.value) }))}>{(de ? ['Sonntag','Montag','Dienstag','Mittwoch','Donnerstag','Freitag','Samstag'] : ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']).map((d,i) => ({ d, i })).sort((a, b) => ((a.i + 6) % 7) - ((b.i + 6) % 7)).map(({ d, i }) => <option key={i} value={i}>{d}</option>)}</PortalSelect></label> : null}
            {schedule.scheduleType === 'monthly' ? <label className="form-group"><span>{de ? 'Tag im Monat' : 'Day of month'}</span><input type="number" min="1" max="28" value={schedule.monthday} onChange={(e) => setSchedule((c) => ({ ...c, monthday: Number(e.target.value) }))} /></label> : null}
            <div className="backup-schedule-actions">{state.schedule ? <button type="button" className="btn-secondary" disabled={!!busy} onClick={() => act('remove-schedule', () => userApi.deleteBackupSchedule(resourceId), de ? 'Zeitplan entfernt.' : 'Schedule removed.')}>{de ? 'Zeitplan entfernen' : 'Remove schedule'}</button> : null}<button type="submit" className="btn-primary" disabled={!!busy}>{busy === 'schedule' ? 'Saving…' : (de ? 'Zeitplan speichern' : 'Save schedule')}</button></div>
          </form>
        </SectionCard>

        <div className={`backup-lists-grid ${showSnapshots ? '' : 'is-single'}`}>
          {showSnapshots ? <SectionCard title={de ? 'Snapshots' : 'Snapshots'}>
            <div className="backup-item-list">{state.snapshots?.length ? state.snapshots.map((item) => <div className="backup-item-row" key={item.name}><div><strong>{item.name}</strong><span>{formatDate(item.snaptime)}</span></div><div className="backup-item-actions">{item.portalManaged ? <><button type="button" className="btn-secondary backup-restore-button" disabled={!!busy} onClick={() => confirmSnapshotRestore(item)}>{de ? 'Wiederherstellen' : 'Restore'}</button><TrashButton label={de ? 'Snapshot löschen' : 'Delete snapshot'} disabled={!!busy} onClick={() => act(`del-snap-${item.name}`, () => userApi.deleteSnapshot(resourceId, item.name), de ? 'Snapshot wurde gelöscht.' : 'Snapshot deleted.')} /></> : <span className="status-badge neutral">External</span>}</div></div>) : <EmptyState title={de ? 'Keine Snapshots' : 'No snapshots'} text={snapshotSupported ? (de ? 'Noch keine Snapshots vorhanden.' : 'No snapshots yet.') : snapshotReason} />}</div>
          </SectionCard> : null}
          <SectionCard title={de ? 'Gespeicherte Backups' : 'Saved backups'}>
            <div className="backup-item-list">{state.backups?.length ? state.backups.map((item) => <div className="backup-item-row" key={item.volid}><div><strong>{formatDate(item.ctime)}</strong><span>{formatBytes(item.size)} · {item.volid}</span></div><div className="backup-item-actions"><button type="button" className="btn-secondary backup-restore-button" disabled={!!busy} onClick={() => confirmBackupRestore(item)}>{de ? 'Wiederherstellen' : 'Restore'}</button>{item.protected ? <span className="status-badge neutral">Protected</span> : <TrashButton label={de ? 'Backup löschen' : 'Delete backup'} disabled={!!busy} onClick={() => act(`del-backup-${item.volid}`, () => userApi.deleteBackup(resourceId, item.volid), de ? 'Backup gelöscht.' : 'Backup deleted.')} />}</div></div>) : <EmptyState title={de ? 'Keine Backups' : 'No backups'} text={de ? 'Noch keine Backups vorhanden.' : 'No backups yet.'} />}</div>
          </SectionCard>
        </div>
      </> : <SectionCard><div className="page-state-clean">{de ? 'Backup-Status wird geladen…' : 'Loading backup state…'}</div></SectionCard>}
    </div>
  );
}
