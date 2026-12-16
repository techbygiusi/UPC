import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { adminApi, getErrorMessage, translateMessage } from '../services/api';
import { ChevronDownIcon, ChevronRightIcon, EditIcon, LockIcon, PlayIcon, PlusIcon, RefreshIcon, RestoreIcon, TrashIcon } from './Icons';
import { EmptyState, InlineNotice, SectionCard } from './UiBits';
import PortalSelect from './PortalSelect';
import TimePicker from './TimePicker';
import DangerConfirm from './DangerConfirm';
import PageSkeleton from './PageSkeleton';
import PbsServers from './PbsServers';

// 1.5.102: backup center. "Only for me": the owner's Backups page. "Share with friends": the administrators'
// page Backup Server (the users keep their Backups page with backups and snapshots of their own servers).

const DAY = 86400;
const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const WEEKDAY_DE = { mon: 'Montag', tue: 'Dienstag', wed: 'Mittwoch', thu: 'Donnerstag', fri: 'Freitag', sat: 'Samstag', sun: 'Sonntag' };
const WEEKDAY_EN = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };

function formatBytes(value) {
  const bytes = Number(value || 0);
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let index = 0; let current = bytes;
  while (current >= 1024 && index < units.length - 1) { current /= 1024; index += 1; }
  return `${current >= 100 || index === 0 ? Math.round(current) : current.toFixed(1)} ${units[index]}`;
}
function formatDate(seconds, de) {
  if (!seconds) return '—';
  return new Date(seconds * 1000).toLocaleString(de ? 'de-DE' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' });
}
function formatAgo(seconds, de) {
  if (!seconds) return de ? 'nie' : 'never';
  const diff = Math.max(0, Date.now() / 1000 - seconds);
  if (diff < 3600) { const m = Math.max(1, Math.round(diff / 60)); return de ? `vor ${m} Min.` : `${m} min ago`; }
  if (diff < DAY) { const h = Math.round(diff / 3600); return de ? `vor ${h} Std.` : `${h} h ago`; }
  const d = Math.round(diff / DAY); return de ? `vor ${d} ${d === 1 ? 'Tag' : 'Tagen'}` : `${d} day${d === 1 ? '' : 's'} ago`;
}
function formatIn(seconds, de) {
  if (!seconds) return '—';
  const diff = seconds - Date.now() / 1000;
  if (diff <= 0) return de ? 'jetzt' : 'now';
  if (diff < 3600) { const m = Math.max(1, Math.round(diff / 60)); return de ? `in ${m} Min.` : `in ${m} min`; }
  if (diff < DAY) { const h = Math.round(diff / 3600); return de ? `in ${h} Std.` : `in ${h} h`; }
  const d = Math.round(diff / DAY); return de ? `in ${d} ${d === 1 ? 'Tag' : 'Tagen'}` : `in ${d} day${d === 1 ? '' : 's'}`;
}

function parseSchedule(value) {
  const text = String(value || '').trim();
  let match = text.match(/^(\d{1,2}):(\d{2})$/);
  if (match) return { kind: 'daily', time: `${match[1].padStart(2, '0')}:${match[2]}`, weekday: 'sun', raw: text };
  match = text.match(/^(mon|tue|wed|thu|fri|sat|sun) (\d{1,2}):(\d{2})$/);
  if (match) return { kind: 'weekly', weekday: match[1], time: `${match[2].padStart(2, '0')}:${match[3]}`, raw: text };
  return { kind: 'custom', time: '02:00', weekday: 'sun', raw: text };
}
function buildSchedule(form) {
  if (form.kind === 'daily') return form.time;
  if (form.kind === 'weekly') return `${form.weekday} ${form.time}`;
  return form.raw;
}
function scheduleText(value, de) {
  const parsed = parseSchedule(value);
  if (parsed.kind === 'daily') return de ? `Täglich um ${parsed.time} Uhr` : `Daily at ${parsed.time}`;
  if (parsed.kind === 'weekly') return de ? `${WEEKDAY_DE[parsed.weekday]}s um ${parsed.time} Uhr` : `${WEEKDAY_EN[parsed.weekday]}s at ${parsed.time}`;
  return value || '—';
}
function keepText(keep, de) {
  const parts = [];
  if (keep['keep-last']) parts.push(de ? `letzte ${keep['keep-last']}` : `last ${keep['keep-last']}`);
  if (keep['keep-daily']) parts.push(de ? `${keep['keep-daily']} Tage` : `${keep['keep-daily']} daily`);
  if (keep['keep-weekly']) parts.push(de ? `${keep['keep-weekly']} Wochen` : `${keep['keep-weekly']} weekly`);
  if (keep['keep-monthly']) parts.push(de ? `${keep['keep-monthly']} Monate` : `${keep['keep-monthly']} monthly`);
  if (keep['keep-yearly']) parts.push(de ? `${keep['keep-yearly']} Jahre` : `${keep['keep-yearly']} yearly`);
  return parts.length ? parts.join(', ') : (de ? 'Einstellung des Speichers' : 'storage default');
}
const MODE = {
  snapshot: { de: 'Snapshot', en: 'Snapshot', hintDe: 'läuft weiter', hintEn: 'keeps running' },
  suspend: { de: 'Pausieren', en: 'Suspend', hintDe: 'kurz angehalten', hintEn: 'briefly paused' },
  stop: { de: 'Stoppen', en: 'Stop', hintDe: 'am sichersten', hintEn: 'safest' }
};
const storageLabel = (storage, de) => {
  if (!storage) return '';
  if (storage.type === 'pbs') return `${storage.storage} · Backup Server`;
  return `${storage.storage} · ${storage.shared ? (de ? 'gemeinsam' : 'shared') : (de ? 'je Node' : 'per node')}`;
};
const kindLabel = (kind) => (kind === 'qemu' ? 'VM' : kind === 'lxc' ? 'LXC' : '');
const numeric = (value) => String(value || '').replace(/[^0-9]/g, '').slice(0, 3);

function Switch({ on, label, disabled, onChange }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={`toggle-clean ${on ? 'active' : ''}`} onClick={() => onChange(!on)}><span /></button>;
}

function Seg({ value, options, onChange, label, disabled }) {
  return (
    <div className="bc-seg" role="radiogroup" aria-label={label}>
      {options.map((option) => (
        <button key={option.value} type="button" role="radio" aria-checked={value === option.value} className={value === option.value ? 'is-active' : ''} disabled={disabled} onClick={() => onChange(option.value)}>{option.label}</button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ jobs */
function JobEditor({ job, state, de, busy, onCancel, onSave }) {
  const parsed = parseSchedule(job?.schedule || '02:00');
  const backupStorages = state.storages;
  const [form, setForm] = useState(() => ({
    kind: parsed.kind, time: parsed.time, weekday: parsed.weekday, raw: parsed.raw,
    storage: job?.storage || backupStorages.find((item) => item.type === 'pbs')?.storage || backupStorages[0]?.storage || '',
    all: job ? job.all : true, vmids: job?.vmids || [], exclude: job?.exclude || [],
    mode: job?.mode || 'snapshot', enabled: job ? job.enabled : true, comment: job?.comment || '',
    keep: { 'keep-last': '', 'keep-daily': '', 'keep-weekly': '', 'keep-monthly': '', ...Object.fromEntries(Object.entries(job?.keep || { 'keep-daily': 7, 'keep-weekly': 4 }).map(([key, value]) => [key, String(value)])) }
  }));
  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const toggleGuest = (vmid) => {
    const key = form.all ? 'exclude' : 'vmids';
    const list = form[key];
    set({ [key]: list.includes(vmid) ? list.filter((item) => item !== vmid) : [...list, vmid] });
  };
  const submit = (event) => {
    event.preventDefault();
    onSave({
      schedule: buildSchedule(form), storage: form.storage, all: form.all, vmids: form.vmids, exclude: form.exclude, mode: form.mode, enabled: form.enabled,
      comment: form.comment, keep: Object.fromEntries(Object.entries(form.keep).filter(([, value]) => Number(value) > 0).map(([key, value]) => [key, Number(value)]))
    });
  };
  return (
    <form className="bc-form bc-job-editor" onSubmit={submit}>
      <div className="bc-form-grid">
        <label className="form-group span-full"><span>{de ? 'Bezeichnung' : 'Label'}</span><input value={form.comment} maxLength={120} onChange={(event) => set({ comment: event.target.value })} placeholder={de ? 'z. B. Nachts auf den Backup Server' : 'e.g. Nightly to the Backup Server'} /></label>
        <div className="form-group"><span>{de ? 'Wann' : 'When'}</span>
          <Seg value={form.kind} label={de ? 'Wann' : 'When'} onChange={(kind) => set({ kind })} options={[{ value: 'daily', label: de ? 'Täglich' : 'Daily' }, { value: 'weekly', label: de ? 'Wöchentlich' : 'Weekly' }, { value: 'custom', label: de ? 'Eigener Zeitplan' : 'Custom' }]} />
        </div>
        {form.kind === 'custom' ? (
          <label className="form-group"><span>{de ? 'Zeitplan (Proxmox-Kalender)' : 'Schedule (Proxmox calendar)'}</span><input value={form.raw} onChange={(event) => set({ raw: event.target.value })} placeholder="mon..fri 22:00" required spellCheck={false} /><small>{de ? 'Zum Beispiel „mon..fri 22:00“ oder „*-*-01 03:00“.' : 'For example "mon..fri 22:00" or "*-*-01 03:00".'}</small></label>
        ) : (
          <div className="form-group bc-when">
            <span>{de ? 'Uhrzeit (Zeit der Nodes)' : 'Time (node time)'}</span>
            <div className="bc-when-row">
              {form.kind === 'weekly' ? (
                <PortalSelect value={form.weekday} onChange={(event) => set({ weekday: event.target.value })} aria-label={de ? 'Wochentag' : 'Weekday'}>
                  {WEEKDAYS.map((day) => <option key={day} value={day}>{de ? WEEKDAY_DE[day] : WEEKDAY_EN[day]}</option>)}
                </PortalSelect>
              ) : null}
              <TimePicker value={form.time} onChange={(value) => set({ time: value })} aria-label={de ? 'Uhrzeit' : 'Time'} />
            </div>
          </div>
        )}
        <label className="form-group"><span>{de ? 'Ziel' : 'Target'}</span>
          <PortalSelect value={form.storage} onChange={(event) => set({ storage: event.target.value })} required>
            {backupStorages.map((storage) => <option key={storage.storage} value={storage.storage}>{storageLabel(storage, de)}</option>)}
          </PortalSelect>
        </label>
        <div className="form-group"><span>{de ? 'Modus' : 'Mode'}</span>
          <Seg value={form.mode} label={de ? 'Modus' : 'Mode'} onChange={(mode) => set({ mode })} options={Object.entries(MODE).map(([value, item]) => ({ value, label: de ? item.de : item.en }))} />
          <small>{de ? `${MODE[form.mode].de}: ${MODE[form.mode].hintDe}.` : `${MODE[form.mode].en}: ${MODE[form.mode].hintEn}.`}</small>
        </div>
        <div className="form-group span-full">
          <div className="bc-inline-switch"><Switch on={form.all} label={de ? 'Alle Server und Apps' : 'All servers and apps'} onChange={(all) => set({ all })} /><span>{de ? 'Alle Server und Apps, auch neue' : 'All servers and apps, new ones too'}</span></div>
          <small>{form.all ? (de ? 'Ausgewählte werden ausgenommen.' : 'Selected ones are left out.') : (de ? 'Nur die ausgewählten werden gesichert.' : 'Only the selected ones are backed up.')}</small>
          <div className="bc-chips">
            {state.guests.map((guest) => {
              const picked = form.all ? form.exclude.includes(guest.vmid) : form.vmids.includes(guest.vmid);
              return <button key={guest.vmid} type="button" aria-pressed={picked} className={`bc-chip ${picked ? (form.all ? 'is-excluded' : 'is-picked') : ''}`} onClick={() => toggleGuest(guest.vmid)}><b>{guest.vmid}</b>{guest.name}</button>;
            })}
          </div>
        </div>
        <div className="form-group span-full"><span>{de ? 'Aufbewahren' : 'Keep'}</span>
          <div className="bc-keep">
            {[['keep-last', de ? 'Letzte' : 'Last'], ['keep-daily', de ? 'Tage' : 'Daily'], ['keep-weekly', de ? 'Wochen' : 'Weekly'], ['keep-monthly', de ? 'Monate' : 'Monthly']].map(([key, label]) => (
              <label key={key}><input inputMode="numeric" value={form.keep[key]} onChange={(event) => set({ keep: { ...form.keep, [key]: numeric(event.target.value) } })} placeholder="0" aria-label={label} /><span>{label}</span></label>
            ))}
          </div>
          <small>{de ? 'Ältere Backups dieses Jobs löscht Proxmox nach jedem Lauf. Geschützte Backups bleiben immer.' : 'Proxmox deletes older backups of this job after every run. Protected backups always stay.'}</small>
        </div>
        <div className="form-group span-full"><div className="bc-inline-switch"><Switch on={form.enabled} label={de ? 'Aktiv' : 'Active'} onChange={(enabled) => set({ enabled })} /><span>{de ? 'Job ist aktiv' : 'Job is active'}</span></div></div>
      </div>
      <div className="form-actions">
        <button type="button" className="btn-secondary" onClick={onCancel} disabled={busy}>{de ? 'Abbrechen' : 'Cancel'}</button>
        <button type="submit" className="btn-primary" disabled={busy || !form.storage}>{busy ? (de ? 'Speichert…' : 'Saving…') : (de ? 'Job speichern' : 'Save job')}</button>
      </div>
    </form>
  );
}

function JobsView({ state, de, language, busy, act, clusterId }) {
  const [editing, setEditing] = useState(null); // 'new' | job id
  const [confirm, setConfirm] = useState(null);
  const [log, setLog] = useState(null);
  const names = useMemo(() => new Map(state.guests.map((guest) => [guest.vmid, guest.name])), [state.guests]);
  const what = (job) => {
    if (job.all) return job.exclude.length ? (de ? `Alle außer ${job.exclude.map((id) => names.get(id) || id).join(', ')}` : `All except ${job.exclude.map((id) => names.get(id) || id).join(', ')}`) : (de ? 'Alle Server und Apps' : 'All servers and apps');
    return job.vmids.map((id) => names.get(id) || id).join(', ');
  };
  const save = async (input) => {
    const ok = await act(() => adminApi.backupJobSave(clusterId, input, editing === 'new' ? null : editing), de ? 'Der Backup-Job wurde gespeichert.' : 'The backup job was saved.');
    if (ok) setEditing(null);
  };
  const openLog = async (task) => {
    if (log?.upid === task.upid) { setLog(null); return; }
    try { const response = await adminApi.backupTaskLog(clusterId, task.node, task.upid); setLog({ upid: task.upid, lines: response.data?.lines || [] }); }
    catch (err) { setLog({ upid: task.upid, lines: [getErrorMessage(err, de ? 'Das Protokoll konnte nicht geladen werden.' : 'The log could not be loaded.')] }); }
  };
  const taskName = (task) => ({ vzdump: 'Backup', qmrestore: de ? 'Wiederherstellung' : 'Restore', vzrestore: de ? 'Wiederherstellung' : 'Restore', qmrollback: 'Rollback', vzrollback: 'Rollback' }[task.type] || task.type);
  return (
    <>
      <SectionCard title={de ? 'Backup-Jobs' : 'Backup jobs'} subtitle={de ? 'Geplante Sicherungen des Clusters. Proxmox führt sie selbst aus, auch wenn das Portal aus ist.' : 'Scheduled backups of the cluster. Proxmox runs them itself, also while the portal is off.'}
        action={editing ? null : <button type="button" className="btn-secondary" onClick={() => setEditing('new')} disabled={!state.storages.length}><PlusIcon size={15} />{de ? 'Neuer Job' : 'New job'}</button>}>
        {editing === 'new' ? <JobEditor state={state} de={de} busy={busy} onCancel={() => setEditing(null)} onSave={save} /> : null}
        {state.jobs.length ? (
          <div className="bc-list">
            {state.jobs.map((job) => (
              <div className="bc-row" key={job.id}>
                {editing === job.id ? <JobEditor job={job} state={state} de={de} busy={busy} onCancel={() => setEditing(null)} onSave={save} /> : (
                  <div className="bc-row-main bc-job-row">
                    <Switch on={job.enabled} label={de ? 'Job aktiv' : 'Job active'} disabled={busy} onChange={(value) => act(() => adminApi.backupJobEnabled(clusterId, job.id, value), value ? (de ? 'Der Job ist aktiv.' : 'The job is active.') : (de ? 'Der Job ist pausiert.' : 'The job is paused.'))} />
                    <div className="patch-row-name"><strong>{job.comment || scheduleText(job.schedule, de)}</strong><span>{job.comment ? scheduleText(job.schedule, de) : what(job)}</span></div>
                    <div className="patch-row-name"><span>{de ? 'Was' : 'What'}</span><strong>{what(job)}</strong></div>
                    <div className="patch-row-name"><span>{de ? 'Ziel und Aufbewahrung' : 'Target and retention'}</span><strong>{job.storage} · {keepText(job.keep, de)}</strong></div>
                    <div className="patch-row-name"><span>{de ? 'Nächster Lauf' : 'Next run'}</span><strong>{job.enabled ? (job.nextRun ? `${formatDate(job.nextRun, de)} (${formatIn(job.nextRun, de)})` : '—') : (de ? 'pausiert' : 'paused')}</strong></div>
                    <div className="bc-actions">
                      <button type="button" className="bc-small-btn" disabled={busy} onClick={() => act(() => adminApi.backupJobRun(clusterId, job.id), de ? 'Der Job wurde gestartet.' : 'The job was started.')}><PlayIcon size={13} />{de ? 'Jetzt ausführen' : 'Run now'}</button>
                      <button type="button" className="bc-icon-btn" disabled={busy} onClick={() => setEditing(job.id)} aria-label={de ? 'Bearbeiten' : 'Edit'} title={de ? 'Bearbeiten' : 'Edit'}><EditIcon size={14} /></button>
                      <button type="button" className="bc-icon-btn is-danger" disabled={busy} onClick={() => setConfirm(job.id)} aria-label={de ? 'Löschen' : 'Delete'} title={de ? 'Löschen' : 'Delete'}><TrashIcon size={14} /></button>
                    </div>
                  </div>
                )}
                {confirm === job.id ? (
                  <DangerConfirm language={language} busy={busy} title={de ? 'Backup-Job löschen?' : 'Delete the backup job?'} text={de ? 'Die bisherigen Backups bleiben erhalten.' : 'The existing backups stay.'}
                    confirmLabel={de ? 'Job löschen' : 'Delete job'} onCancel={() => setConfirm(null)} onConfirm={async () => { await act(() => adminApi.backupJobDelete(clusterId, job.id), de ? 'Der Job wurde gelöscht.' : 'The job was deleted.'); setConfirm(null); }} />
                ) : null}
              </div>
            ))}
          </div>
        ) : (editing === 'new' ? null : <EmptyState title={de ? 'Noch kein Backup-Job' : 'No backup job yet'} text={de ? 'Lege einen Job an, damit deine Server regelmäßig gesichert werden.' : 'Create a job so your servers are backed up regularly.'} />)}
      </SectionCard>
      <SectionCard title={de ? 'Letzte Läufe' : 'Recent runs'} subtitle={de ? 'Backups, Wiederherstellungen und Rollbacks der letzten Zeit.' : 'Recent backups, restores and rollbacks.'}>
        {state.tasks.length ? (
          <div className="bc-tasks">
            {state.tasks.slice(0, 15).map((task) => {
              const ok = task.status === 'OK'; const runningTask = task.status === 'running';
              return (
                <div key={task.upid} className="bc-task">
                  <button type="button" className="bc-task-main" onClick={() => openLog(task)} aria-expanded={log?.upid === task.upid}>
                    <span className={`patch-badge ${runningTask ? 'tone-info' : ok ? 'tone-success' : 'tone-danger'}`}>{runningTask ? (de ? 'Läuft' : 'Running') : ok ? 'OK' : (de ? 'Fehler' : 'Failed')}</span>
                    <strong>{taskName(task)}{task.vmid ? ` · ${names.get(task.vmid) || task.vmid}` : ''}</strong>
                    <span>{task.node} · {formatDate(task.start, de)}{task.end ? ` · ${Math.max(1, task.end - task.start)} s` : ''}</span>
                  </button>
                  {log?.upid === task.upid ? <pre className="bc-log">{log.lines.join('\n') || '—'}</pre> : null}
                </div>
              );
            })}
          </div>
        ) : <p className="patch-row-empty">{de ? 'Noch keine Läufe.' : 'No runs yet.'}</p>}
      </SectionCard>
    </>
  );
}

/* ---------------------------------------------------------------- backups */
function RestorePanel({ backup, guest, state, de, busy, onCancel, onRestore }) {
  const [target, setTarget] = useState(guest ? 'replace' : 'new');
  const [newVmid, setNewVmid] = useState('');
  const [node, setNode] = useState(guest?.node || state.nodes[0] || '');
  const [start, setStart] = useState(guest ? guest.status === 'running' : false);
  const replaceText = guest
    ? (de ? `${guest.name} wird gestoppt und mit dem Stand vom ${formatDate(backup.time, de)} überschrieben. Änderungen danach gehen verloren.` : `${guest.name} is stopped and overwritten with the state of ${formatDate(backup.time, de)}. Changes made after it are lost.`)
    : (de ? 'Der Server existiert nicht mehr und wird mit seiner alten ID neu angelegt.' : 'The server no longer exists and is created again with its old ID.');
  return (
    <div className={`patch-confirm bc-restore ${target === 'replace' && guest ? 'is-danger' : ''}`}>
      <div className="bc-restore-body">
        <Seg value={target} label={de ? 'Wiederherstellen als' : 'Restore as'} onChange={setTarget} options={[{ value: 'replace', label: guest ? (de ? 'Server ersetzen' : 'Replace server') : (de ? 'Mit alter ID' : 'With old ID') }, { value: 'new', label: de ? 'Als neuer Server' : 'As new server' }]} />
        {target === 'replace' ? <p>{replaceText}</p> : (
          <div className="bc-restore-new">
            <label><span>{de ? 'Neue ID' : 'New ID'}</span><input inputMode="numeric" value={newVmid} onChange={(event) => setNewVmid(String(event.target.value).replace(/[^0-9]/g, '').slice(0, 9))} placeholder={de ? 'automatisch' : 'automatic'} /></label>
            <label><span>Node</span><PortalSelect value={node} onChange={(event) => setNode(event.target.value)}>{state.nodes.map((item) => <option key={item} value={item}>{item}</option>)}</PortalSelect></label>
            <p>{de ? 'Der neue Server bekommt neue MAC-Adressen. Prüfe danach IP-Adresse und Namen, damit er sich nicht mit dem Original überschneidet.' : 'The new server gets new MAC addresses. Check its IP address and name afterwards so it does not clash with the original.'}</p>
          </div>
        )}
        <div className="bc-inline-switch"><Switch on={start} label={de ? 'Danach starten' : 'Start afterwards'} onChange={setStart} /><span>{de ? 'Danach starten' : 'Start afterwards'}</span></div>
      </div>
      <div className="patch-confirm-actions">
        <button type="button" className="btn-secondary" onClick={onCancel} disabled={busy}>{de ? 'Abbrechen' : 'Cancel'}</button>
        <button type="button" className={target === 'replace' && guest ? 'btn-danger' : 'btn-primary'} disabled={busy} onClick={() => onRestore({ storage: backup.storage, volid: backup.volid, target, newVmid: newVmid ? Number(newVmid) : undefined, node, start })}>
          {busy ? (de ? 'Startet…' : 'Starting…') : (de ? 'Wiederherstellen' : 'Restore')}
        </button>
      </div>
    </div>
  );
}

function BackupItem({ backup, guest, state, de, language, busy, act, clusterId }) {
  const [mode, setMode] = useState(null); // 'restore' | 'delete' | 'notes'
  const [notes, setNotes] = useState(backup.notes || '');
  const verify = backup.verification === 'ok' ? <span className="patch-badge tone-success">{de ? 'geprüft' : 'verified'}</span>
    : backup.verification === 'failed' ? <span className="patch-badge tone-danger">{de ? 'Prüfung fehlgeschlagen' : 'verify failed'}</span>
      : backup.storageType === 'pbs' ? <span className="patch-badge">{de ? 'ungeprüft' : 'not verified'}</span> : null;
  return (
    <div className="bc-backup">
      <div className="bc-backup-main">
        <div className="patch-row-name"><strong>{formatDate(backup.time, de)}</strong><span>{formatAgo(backup.time, de)}</span></div>
        <div className="patch-row-name"><span>{de ? 'Speicher' : 'Storage'}</span><strong>{backup.storage}</strong></div>
        <div className="patch-row-name"><span>{de ? 'Größe' : 'Size'}</span><strong>{formatBytes(backup.size)}</strong></div>
        <div className="bc-backup-notes">{mode === 'notes' ? (
          <form className="bc-notes-edit" onSubmit={async (event) => { event.preventDefault(); const ok = await act(() => adminApi.backupUpdate(clusterId, { storage: backup.storage, volid: backup.volid, notes }), de ? 'Die Notiz wurde gespeichert.' : 'The note was saved.'); if (ok) setMode(null); }}>
            <input value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={500} aria-label={de ? 'Notiz' : 'Note'} autoFocus />
            <button type="submit" className="btn-secondary" disabled={busy}>{de ? 'Speichern' : 'Save'}</button>
          </form>
        ) : (
          <button type="button" className="bc-notes" onClick={() => setMode('notes')} title={de ? 'Notiz bearbeiten' : 'Edit note'}>{backup.notes || <em>{de ? 'Notiz hinzufügen' : 'Add note'}</em>}</button>
        )}</div>
        <div className="patch-row-state">{verify}</div>
        <div className="bc-actions">
          <button type="button" className={`bc-icon-btn ${backup.protected ? 'is-on' : ''}`.trim()} disabled={busy} aria-pressed={!!backup.protected}
            aria-label={backup.protected ? (de ? 'Schutz entfernen' : 'Remove protection') : (de ? 'Schützen' : 'Protect')}
            title={backup.protected ? (de ? 'Geschützt. Klicken entfernt den Schutz.' : 'Protected. Click to remove the protection.') : (de ? 'Schützen: weder ein Job noch das Aufräumen löscht dieses Backup.' : 'Protect: neither a job nor pruning deletes this backup.')}
            onClick={() => act(() => adminApi.backupUpdate(clusterId, { storage: backup.storage, volid: backup.volid, protected: !backup.protected }), !backup.protected ? (de ? 'Das Backup ist geschützt.' : 'The backup is protected.') : (de ? 'Der Schutz wurde entfernt.' : 'The protection was removed.'))}><LockIcon size={15} /></button>
          <button type="button" className={`bc-icon-btn ${mode === 'restore' ? 'is-open' : ''}`.trim()} disabled={busy || !backup.kind} onClick={() => setMode(mode === 'restore' ? null : 'restore')} aria-label={de ? 'Wiederherstellen' : 'Restore'} title={de ? 'Wiederherstellen' : 'Restore'}><RestoreIcon size={15} /></button>
          <button type="button" className="bc-icon-btn is-danger" disabled={busy || backup.protected} onClick={() => setMode('delete')} aria-label={de ? 'Löschen' : 'Delete'} title={backup.protected ? (de ? 'Erst den Schutz entfernen' : 'Remove the protection first') : (de ? 'Löschen' : 'Delete')}><TrashIcon size={15} /></button>
        </div>
      </div>
      {mode === 'restore' ? <RestorePanel backup={backup} guest={guest} state={state} de={de} busy={busy} onCancel={() => setMode(null)} onRestore={async (input) => { const ok = await act(() => adminApi.backupRestore(clusterId, input), de ? 'Die Wiederherstellung läuft. Den Fortschritt siehst du unter Backup-Jobs bei „Letzte Läufe“.' : 'The restore is running. Its progress is shown under Backup jobs in "Recent runs".'); if (ok) setMode(null); }} /> : null}
      {mode === 'delete' ? (
        <DangerConfirm language={language} busy={busy} title={de ? `Backup vom ${formatDate(backup.time, de)} löschen?` : `Delete the backup of ${formatDate(backup.time, de)}?`}
          text={de ? 'Das Backup wird auf dem Speicher gelöscht und kann nicht zurückgeholt werden.' : 'The backup is deleted on the storage and cannot be brought back.'}
          onCancel={() => setMode(null)} onConfirm={async () => { await act(() => adminApi.backupDelete(clusterId, { storage: backup.storage, volid: backup.volid }), de ? 'Das Backup wurde gelöscht.' : 'The backup was deleted.'); setMode(null); }} />
      ) : null}
    </div>
  );
}

function Snapshots({ guest, de, language, busy, act, clusterId, embedded = false }) {
  const [list, setList] = useState(null);
  const [confirm, setConfirm] = useState(null); // { name, action }
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const load = useCallback(async () => {
    try { setList((await adminApi.guestSnapshots(clusterId, guest.vmid)).data?.snapshots || []); } catch (_) { setList([]); }
  }, [clusterId, guest.vmid]);
  useEffect(() => { load(); }, [load]);
  const run = async (task, message) => { const ok = await act(task, message, { quiet: true }); await load(); return ok; };
  return (
    <div className="bc-snapshots">
      {embedded ? null : <div className="bc-subhead"><strong>Snapshots</strong></div>}
      {list === null ? null : list.length ? list.map((snap) => (
        <div key={snap.name} className="bc-snapshot">
          <div className="bc-snapshot-main">
            <div className="patch-row-name"><strong>{snap.name}</strong><span>{snap.description || '—'}</span></div>
            <div className="patch-row-name"><span>{de ? 'Erstellt' : 'Created'}</span><strong>{formatDate(snap.time, de)}</strong></div>
            <div className="bc-actions">
              <button type="button" className="bc-icon-btn" disabled={busy} onClick={() => setConfirm({ name: snap.name, action: 'rollback' })} aria-label="Rollback" title="Rollback"><RestoreIcon size={15} /></button>
              <button type="button" className="bc-icon-btn is-danger" disabled={busy} onClick={() => setConfirm({ name: snap.name, action: 'delete' })} aria-label={de ? 'Löschen' : 'Delete'} title={de ? 'Löschen' : 'Delete'}><TrashIcon size={15} /></button>
            </div>
          </div>
          {confirm?.name === snap.name && confirm.action === 'rollback' ? (
            <div className="patch-confirm is-danger">
              <p>{de ? `${guest.name} wird auf den Stand von „${snap.name}“ zurückgesetzt. Alles, was danach geändert wurde, geht verloren.` : `${guest.name} is reset to the state of "${snap.name}". Everything changed after it is lost.`}</p>
              <div className="patch-confirm-actions">
                <button type="button" className="btn-secondary" onClick={() => setConfirm(null)} disabled={busy}>{de ? 'Abbrechen' : 'Cancel'}</button>
                <button type="button" className="btn-danger" disabled={busy} onClick={async () => { await run(() => adminApi.guestSnapshotRollback(clusterId, guest.vmid, snap.name, { start: guest.status === 'running' }), de ? 'Der Rollback läuft.' : 'The rollback is running.'); setConfirm(null); }}>Rollback</button>
              </div>
            </div>
          ) : null}
          {confirm?.name === snap.name && confirm.action === 'delete' ? (
            <DangerConfirm language={language} busy={busy} title={de ? `Snapshot „${snap.name}“ löschen?` : `Delete snapshot "${snap.name}"?`} onCancel={() => setConfirm(null)}
              onConfirm={async () => { await run(() => adminApi.guestSnapshotDelete(clusterId, guest.vmid, snap.name), de ? 'Der Snapshot wird gelöscht.' : 'The snapshot is being deleted.'); setConfirm(null); }} />
          ) : null}
        </div>
      )) : <p className="patch-row-empty">{de ? 'Keine Snapshots.' : 'No snapshots.'}</p>}
      {creating ? (
        <form className="bc-notes-edit bc-snapshot-new" onSubmit={async (event) => { event.preventDefault(); const ok = await run(() => adminApi.guestSnapshotCreate(clusterId, guest.vmid, { name: name.trim(), description }), de ? 'Der Snapshot wird erstellt.' : 'The snapshot is being created.'); if (ok) { setCreating(false); setName(''); setDescription(''); } }}>
          <input value={name} onChange={(event) => setName(event.target.value.replace(/[^A-Za-z0-9_-]/g, ''))} placeholder={de ? 'Name (leer = automatisch)' : 'Name (empty = automatic)'} maxLength={40} aria-label="Name" />
          <input value={description} onChange={(event) => setDescription(event.target.value)} placeholder={de ? 'Beschreibung' : 'Description'} maxLength={200} aria-label={de ? 'Beschreibung' : 'Description'} />
          <button type="button" className="btn-secondary" onClick={() => setCreating(false)} disabled={busy}>{de ? 'Abbrechen' : 'Cancel'}</button>
          <button type="submit" className="btn-primary" disabled={busy}>{de ? 'Erstellen' : 'Create'}</button>
        </form>
      ) : (
        <div className="bc-snapshot-foot"><button type="button" className={embedded ? 'btn-primary' : 'bc-small-btn'} disabled={busy} onClick={() => setCreating(true)}>{embedded ? null : <PlusIcon size={13} />}{de ? 'Snapshot erstellen' : 'Create snapshot'}</button></div>
      )}
    </div>
  );
}

function GuestRow({ group, state, de, language, busy, act, clusterId, defaultStorage }) {
  const [open, setOpen] = useState(false);
  const [confirmNow, setConfirmNow] = useState(false);
  const [target, setTarget] = useState(defaultStorage);
  const { guest, vmid, backups } = group;
  const latest = backups[0];
  const stale = !latest || Date.now() / 1000 - latest.time > 7 * DAY;
  const protectedCount = backups.filter((item) => item.protected).length;
  const failed = backups.filter((item) => item.verification === 'failed').length;
  return (
    <div className="bc-row">
      <div className="bc-row-main bc-guest-row">
        <button type="button" className="patch-row-toggle" onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-label={de ? 'Details' : 'Details'}>{open ? <ChevronDownIcon size={16} /> : <ChevronRightIcon size={16} />}</button>
        <div className="patch-row-name"><strong>{guest ? guest.name : (latest?.notes || `${vmid}`)}</strong><span>{guest ? `${vmid} · ${kindLabel(guest.type === 'qemu' ? 'qemu' : 'lxc')} · ${guest.node}` : `${vmid} · ${de ? 'nicht mehr vorhanden' : 'no longer exists'}`}</span></div>
        <div className="patch-row-state">
          <span className={`patch-badge ${backups.length ? '' : 'tone-warning'}`}>{backups.length} {backups.length === 1 ? 'Backup' : 'Backups'}</span>
          {protectedCount ? <span className="patch-badge tone-info"><LockIcon size={11} />{protectedCount}</span> : null}
          {failed ? <span className="patch-badge tone-danger">{de ? `${failed} Prüfung fehlgeschlagen` : `${failed} verify failed`}</span> : null}
        </div>
        <div className="patch-row-name"><span>{de ? 'Letztes Backup' : 'Last backup'}</span><strong className={stale ? 'is-stale' : ''}>{latest ? formatAgo(latest.time, de) : (de ? 'keins' : 'none')}</strong></div>
        <div className="bc-actions">{guest ? <button type="button" className="bc-small-btn" disabled={busy || !state.storages.length} onClick={() => setConfirmNow((value) => !value)}><PlayIcon size={13} />{de ? 'Jetzt sichern' : 'Back up now'}</button> : null}</div>
      </div>
      {confirmNow ? (
        <div className="patch-confirm">
          <p>{de ? `${guest.name} jetzt sichern nach` : `Back up ${guest.name} now to`}</p>
          <PortalSelect value={target} onChange={(event) => setTarget(event.target.value)} aria-label={de ? 'Ziel' : 'Target'}>{state.storages.map((storage) => <option key={storage.storage} value={storage.storage}>{storageLabel(storage, de)}</option>)}</PortalSelect>
          <div className="patch-confirm-actions">
            <button type="button" className="btn-secondary" onClick={() => setConfirmNow(false)} disabled={busy}>{de ? 'Abbrechen' : 'Cancel'}</button>
            <button type="button" className="btn-primary" disabled={busy} onClick={async () => { const ok = await act(() => adminApi.backupNow(clusterId, { vmid, storage: target }), de ? 'Das Backup wurde gestartet.' : 'The backup was started.'); if (ok) setConfirmNow(false); }}>{de ? 'Sichern' : 'Back up'}</button>
          </div>
        </div>
      ) : null}
      {open ? (
        <div className="patch-row-detail">
          {backups.length ? <div className="bc-backups">{backups.map((backup) => <BackupItem key={backup.volid} backup={backup} guest={guest} state={state} de={de} language={language} busy={busy} act={act} clusterId={clusterId} />)}</div>
            : <p className="patch-row-empty">{de ? 'Noch kein Backup.' : 'No backup yet.'}</p>}
          {guest ? <Snapshots guest={guest} de={de} language={language} busy={busy} act={act} clusterId={clusterId} /> : null}
        </div>
      ) : null}
    </div>
  );
}

function BackupsView({ state, de, language, busy, act, clusterId }) {
  const [storage, setStorage] = useState('');
  const [query, setQuery] = useState('');
  const defaultStorage = state.storages.find((item) => item.type === 'pbs')?.storage || state.storages[0]?.storage || '';
  const groups = useMemo(() => {
    const list = state.backups.filter((item) => !storage || item.storage === storage);
    const byVmid = new Map();
    state.guests.forEach((guest) => byVmid.set(guest.vmid, { vmid: guest.vmid, guest, backups: [] }));
    list.forEach((item) => {
      if (!byVmid.has(item.vmid)) byVmid.set(item.vmid, { vmid: item.vmid, guest: null, backups: [] });
      byVmid.get(item.vmid).backups.push(item);
    });
    const needle = query.trim().toLowerCase();
    return [...byVmid.values()]
      .filter((group) => !needle || `${group.vmid} ${group.guest?.name || ''} ${group.backups.map((b) => b.notes).join(' ')}`.toLowerCase().includes(needle))
      .filter((group) => group.guest || group.backups.length)
      .sort((a, b) => (a.guest ? 0 : 1) - (b.guest ? 0 : 1) || a.vmid - b.vmid);
  }, [state, storage, query]);
  return (
    <SectionCard title={de ? 'Server und Apps' : 'Servers and apps'} subtitle={de ? 'Alle Backups des Clusters auf allen Backup-Speichern. Aufklappen zeigt die einzelnen Stände und die Snapshots.' : 'All backups of the cluster on every backup storage. Expand to see the single backups and the snapshots.'}
      action={(
        <div className="bc-filters">
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={de ? 'Suchen…' : 'Search…'} aria-label={de ? 'Suchen' : 'Search'} />
          <PortalSelect value={storage} onChange={(event) => setStorage(event.target.value)} aria-label={de ? 'Speicher' : 'Storage'}>
            <option value="">{de ? 'Alle Speicher' : 'All storages'}</option>
            {state.storages.map((item) => <option key={item.storage} value={item.storage}>{item.storage}</option>)}
          </PortalSelect>
        </div>
      )}>
      {groups.length ? <div className="bc-list">{groups.map((group) => <GuestRow key={group.vmid} group={group} state={state} de={de} language={language} busy={busy} act={act} clusterId={clusterId} defaultStorage={defaultStorage} />)}</div>
        : <EmptyState title={de ? 'Nichts gefunden' : 'Nothing found'} text={de ? 'Keine Server und keine Backups passen zur Auswahl.' : 'No servers and no backups match the selection.'} />}
    </SectionCard>
  );
}

/* ---------------------------------------------------------- Backup Server */
function DatastoreRow({ server, store, link, state, de, busy, act, clusterId, onReload }) {
  const [open, setOpen] = useState(false);
  const [prune, setPrune] = useState(null); // { group, keepLast, preview }
  const used = store.total ? Math.round((store.used / store.total) * 100) : 0;
  const groups = useMemo(() => {
    const map = new Map();
    store.snapshots.forEach((item) => { const key = `${item.type}/${item.id}`; map.set(key, [...(map.get(key) || []), item]); });
    return [...map.entries()].map(([key, list]) => ({ key, type: list[0].type, id: list[0].id, list, name: list.find((x) => x.comment)?.comment || list[0].id }));
  }, [store.snapshots]);
  const preview = async (group, keepLast) => {
    try {
      const response = await adminApi.pbsPrune(server.id, store.store, { type: group.type, id: group.id, 'keep-last': Number(keepLast), dryRun: true });
      setPrune({ group, keepLast, preview: response.data?.result || [] });
    } catch (err) { setPrune({ group, keepLast, error: getErrorMessage(err, de ? 'Die Vorschau ist fehlgeschlagen.' : 'The preview failed.') }); }
  };
  return (
    <div className="bc-row">
      <div className="bc-row-main bc-store-row">
        <button type="button" className="patch-row-toggle" onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-label="Details">{open ? <ChevronDownIcon size={16} /> : <ChevronRightIcon size={16} />}</button>
        <div className="patch-row-name"><strong>{store.store}</strong><span>{store.comment || server.name}</span></div>
        <div className="bc-usage">
          <div className="bc-bar" aria-hidden="true"><i style={{ width: `${Math.min(100, used)}%` }} className={used >= 85 ? 'is-high' : ''} /></div>
          <span>{formatBytes(store.used)} / {formatBytes(store.total)} · {used} %{store.estimatedFull ? (de ? ` · voll ${formatIn(store.estimatedFull, de)}` : ` · full ${formatIn(store.estimatedFull, de)}`) : ''}</span>
        </div>
        <div className="patch-row-state">
          <span className="patch-badge">{store.snapshots.length} Backups · {store.groups} {de ? 'Server' : 'servers'}</span>
          {store.failedVerification ? <span className="patch-badge tone-danger">{de ? `${store.failedVerification} Prüfung fehlgeschlagen` : `${store.failedVerification} verify failed`}</span> : null}
          {store.unverified - store.failedVerification > 0 ? <span className="patch-badge tone-warning">{store.unverified - store.failedVerification} {de ? 'ungeprüft' : 'not verified'}</span> : null}
          {link ? <span className="patch-badge tone-success">{de ? `im Cluster als ${link.storage}` : `in the cluster as ${link.storage}`}</span> : null}
        </div>
        <div className="patch-row-actions">
          {link ? null : <button type="button" className="btn-secondary" disabled={busy || !clusterId} onClick={() => act(() => adminApi.attachPbs(clusterId, { serverId: server.id, datastore: store.store }), de ? `Der Datastore ist jetzt im Cluster als pbs-${store.store} eingebunden.` : `The datastore is now attached to the cluster as pbs-${store.store}.`)}>{de ? 'Im Cluster einbinden' : 'Attach to cluster'}</button>}
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => act(() => adminApi.pbsVerify(server.id, store.store), de ? 'Die Prüfung läuft auf dem Backup Server.' : 'The verification is running on the Backup Server.', { after: onReload })}>{de ? 'Prüfen' : 'Verify'}</button>
          <button type="button" className="btn-secondary" disabled={busy} onClick={() => act(() => adminApi.pbsGc(server.id, store.store), de ? 'Die Speicherbereinigung läuft.' : 'The garbage collection is running.', { after: onReload })} title={de ? 'Gibt Platz frei, den gelöschte Backups belegt haben' : 'Frees the space deleted backups used'}>{de ? 'Bereinigen' : 'Clean up'}</button>
        </div>
      </div>
      {open ? (
        <div className="patch-row-detail">
          {store.gc ? <p className="patch-row-empty">{de ? `Letzte Speicherbereinigung: ${formatBytes(store.gc.removedBytes)} frei geworden, ${formatBytes(store.gc.pendingBytes)} warten noch.` : `Last garbage collection: ${formatBytes(store.gc.removedBytes)} freed, ${formatBytes(store.gc.pendingBytes)} still pending.`}</p> : null}
          <div className="bc-groups">
            <div className="bc-groups-head"><span>{de ? 'Server' : 'Server'}</span><span>Backups</span><span>{de ? 'Neuestes' : 'Newest'}</span><span>{de ? 'Größe' : 'Size'}</span><span>{de ? 'Aufräumen' : 'Prune'}</span></div>
            {groups.map((group) => (
              <React.Fragment key={group.key}>
                <div className="bc-groups-row">
                  <span><b>{group.name}</b> <em>{group.type}/{group.id}</em></span>
                  <span>{group.list.length}{group.list.some((x) => x.protected) ? ` · ${group.list.filter((x) => x.protected).length} ${de ? 'geschützt' : 'protected'}` : ''}</span>
                  <span>{formatAgo(group.list[0].time, de)}</span>
                  <span>{formatBytes(group.list.reduce((sum, x) => sum + x.size, 0))}</span>
                  <span><button type="button" className="patch-log-toggle" disabled={busy} onClick={() => (prune?.group.key === group.key ? setPrune(null) : preview(group, 3))}>{de ? 'Nur die letzten behalten…' : 'Keep only the last…'}</button></span>
                </div>
                {prune?.group.key === group.key ? (
                  <div className="patch-confirm is-danger bc-prune">
                    <div className="bc-prune-body">
                      <label><span>{de ? 'Behalten' : 'Keep'}</span><input inputMode="numeric" value={prune.keepLast} onChange={(event) => { const value = numeric(event.target.value) || '1'; preview(group, value); }} aria-label={de ? 'Anzahl behalten' : 'Number to keep'} /></label>
                      <p>{prune.error || (de ? `${prune.preview.filter((x) => !x.keep).length} von ${prune.preview.length} Backups werden gelöscht. Geschützte bleiben.` : `${prune.preview.filter((x) => !x.keep).length} of ${prune.preview.length} backups are deleted. Protected ones stay.`)}</p>
                    </div>
                    <div className="patch-confirm-actions">
                      <button type="button" className="btn-secondary" onClick={() => setPrune(null)} disabled={busy}>{de ? 'Abbrechen' : 'Cancel'}</button>
                      <button type="button" className="btn-danger" disabled={busy || !prune.preview || !prune.preview.some((x) => !x.keep)} onClick={async () => { const ok = await act(() => adminApi.pbsPrune(server.id, store.store, { type: group.type, id: group.id, 'keep-last': Number(prune.keepLast) }), de ? 'Die alten Backups wurden gelöscht.' : 'The old backups were deleted.', { after: onReload }); if (ok) setPrune(null); }}>{de ? 'Löschen' : 'Delete'}</button>
                    </div>
                  </div>
                ) : null}
              </React.Fragment>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ServerView({ state, de, language, busy, act, clusterId, showSettings, onOpenSettings, refreshKey }) {
  const [servers, setServers] = useState(null);
  const [overviews, setOverviews] = useState({});
  const loadAll = useCallback(async () => {
    let list = [];
    try { list = (await adminApi.pbsServers()).data?.servers || []; } catch (_) { list = []; }
    setServers(list);
    const entries = await Promise.all(list.map(async (server) => {
      try { return [server.id, (await adminApi.pbsOverview(server.id)).data]; }
      catch (err) { return [server.id, { error: getErrorMessage(err, de ? 'Der Backup Server ist nicht erreichbar.' : 'The Backup Server is not reachable.') }]; }
    }));
    setOverviews(Object.fromEntries(entries));
  }, [de]);
  useEffect(() => { loadAll(); }, [loadAll, refreshKey]);
  const linkFor = (server, store) => state?.pbsLinks?.find((item) => item.serverId === server.id && item.datastore === store);
  return (
    <>
      {servers === null ? <PageSkeleton variant="backups" /> : servers.map((server) => {
        const overview = overviews[server.id];
        return (
          <SectionCard key={server.id} title={server.name} subtitle={overview?.version ? `Proxmox Backup Server ${overview.version} · ${server.url}` : server.url}>
            {!overview ? <p className="patch-row-empty">{de ? 'Lädt…' : 'Loading…'}</p> : overview.error ? <InlineNotice tone="danger" persistent>{translateMessage(overview.error)}</InlineNotice> : (
              <div className="bc-list">
                {overview.datastores.map((store) => <DatastoreRow key={store.store} server={server} store={store} link={linkFor(server, store.store)} state={state} de={de} busy={busy} act={act} clusterId={clusterId} onReload={loadAll} />)}
              </div>
            )}
          </SectionCard>
        );
      })}
      {servers && !servers.length && !showSettings ? (
        <SectionCard><EmptyState title={de ? 'Kein Backup Server verbunden' : 'No Backup Server connected'} text={de ? 'Ein Administrator hinterlegt den Proxmox Backup Server mit API-Token in den Admin-Einstellungen unter Backup Server.' : 'An administrator stores the Proxmox Backup Server with an API token in the admin settings under Backup Server.'}
          action={onOpenSettings ? <button type="button" className="btn-secondary" onClick={onOpenSettings}>{de ? 'Zu den Admin-Einstellungen' : 'Open admin settings'}</button> : null} /></SectionCard>
      ) : null}
      {showSettings ? <PbsServers language={language} onChanged={loadAll} /> : null}
    </>
  );
}

/* ------------------------------------------------------------------- page */
// 1.5.103: snapshots of one server or app on its detail page ("Only for me", owner only)
export function GuestSnapshots({ clusterId, vmid, name = '', status = '', language = 'en' }) {
  const de = language === 'de';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const act = useCallback(async (task, success) => {
    setBusy(true); setError(''); setNotice('');
    try { await task(); if (success) setNotice(success); return true; }
    catch (err) { setError(translateMessage(getErrorMessage(err, de ? 'Die Aktion ist fehlgeschlagen.' : 'The action failed.'))); return false; }
    finally { setBusy(false); }
  }, [de]);
  return (
    <div className="bc-page bc-embedded">
      {error ? <InlineNotice tone="danger" onClose={() => setError('')}>{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
      <Snapshots guest={{ vmid: Number(vmid), name: name || `#${vmid}`, status }} de={de} language={language} busy={busy} act={act} clusterId={clusterId} embedded />
    </div>
  );
}

export default function BackupCenter({ language = 'en', showSettings = false, onOpenSettings = null }) {
  const de = language === 'de';
  const [clusters, setClusters] = useState(null);
  const [clusterId, setClusterId] = useState('');
  const [state, setState] = useState(null);
  const [view, setView] = useState('backups');
  const [refreshKey, setRefreshKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    adminApi.backupCenterClusters().then((response) => {
      const list = response.data?.clusters || [];
      setClusters(list);
      setClusterId((current) => current || (list[0] ? String(list[0].id) : ''));
    }).catch((err) => { setClusters([]); setError(getErrorMessage(err, de ? 'Die Cluster konnten nicht geladen werden.' : 'The clusters could not be loaded.')); });
  }, [de]);

  const load = useCallback(async (quiet = false) => {
    if (!clusterId) return;
    try { setState((await adminApi.backupCenter(clusterId)).data); if (!quiet) setError(''); }
    catch (err) { setError(getErrorMessage(err, de ? 'Die Backups konnten nicht geladen werden.' : 'The backups could not be loaded.')); setState((current) => current || { failed: true }); }
  }, [clusterId, de]);
  useEffect(() => { setState(null); load(); }, [load]);
  useEffect(() => { const timer = setInterval(() => load(true), 30000); return () => clearInterval(timer); }, [load]);

  const act = useCallback(async (task, success, options = {}) => {
    setBusy(true); setError(''); setNotice('');
    try {
      await task();
      if (success) setNotice(success);
      if (!options.quiet) await load(true);
      if (options.after) await options.after();
      if (options.quiet) await load(true);
      return true;
    } catch (err) {
      setError(getErrorMessage(err, de ? 'Die Aktion ist fehlgeschlagen.' : 'The action failed.'));
      return false;
    } finally { setBusy(false); }
  }, [load, de]);

  const summary = useMemo(() => {
    if (!state || state.failed) return null;
    const now = Date.now() / 1000;
    const latest = state.backups[0] || null;
    const lastBy = new Map();
    state.backups.forEach((item) => { if (!lastBy.has(item.vmid)) lastBy.set(item.vmid, item.time); });
    const stale = state.guests.filter((guest) => !lastBy.has(guest.vmid) || now - lastBy.get(guest.vmid) > 7 * DAY);
    const next = state.jobs.filter((job) => job.enabled && job.nextRun).sort((a, b) => a.nextRun - b.nextRun)[0] || null;
    const failedTasks = state.tasks.filter((task) => task.type === 'vzdump' && task.status !== 'OK' && task.status !== 'running' && now - task.start < 7 * DAY).length;
    const failedVerify = state.backups.filter((item) => item.verification === 'failed').length;
    return { latest, stale, next, failedTasks, failedVerify, size: state.backups.reduce((sum, item) => sum + item.size, 0), names: new Map(state.guests.map((guest) => [guest.vmid, guest.name])) };
  }, [state]);

  if (clusters === null || (clusterId && !state)) return <PageSkeleton variant="backups" />;
  if (!clusters.length) return <SectionCard><EmptyState title={de ? 'Kein Cluster verbunden' : 'No cluster connected'} text={de ? 'Verbinde zuerst einen Proxmox Cluster.' : 'Connect a Proxmox cluster first.'} /></SectionCard>;

  return (
    <div className="patch-page bc-page">
      {error ? <InlineNotice tone="danger" persistent>{translateMessage(error)}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

      {summary ? (
        <div className="patch-summary bc-summary">
          <div><span>Backups</span><strong>{state.backups.length}</strong><small>{de ? `${formatBytes(summary.size)} auf ${state.storages.length} Speichern` : `${formatBytes(summary.size)} on ${state.storages.length} storage${state.storages.length === 1 ? '' : 's'}`}</small></div>
          <div><span>{de ? 'Letztes Backup' : 'Last backup'}</span><strong>{summary.latest ? formatAgo(summary.latest.time, de) : (de ? 'keins' : 'none')}</strong><small>{summary.latest ? (summary.names.get(summary.latest.vmid) || summary.latest.vmid) : '—'}</small></div>
          <div><span>{de ? 'Nächster Lauf' : 'Next run'}</span><strong>{summary.next ? formatIn(summary.next.nextRun, de) : '—'}</strong><small>{summary.next ? (summary.next.comment || scheduleText(summary.next.schedule, de)) : (de ? 'kein aktiver Job' : 'no active job')}</small></div>
          <div className={summary.stale.length ? 'is-alert' : ''}><span>{de ? 'Ohne aktuelles Backup' : 'Without recent backup'}</span><strong>{summary.stale.length}</strong><small>{summary.stale.length ? summary.stale.slice(0, 3).map((guest) => guest.name).join(', ') + (summary.stale.length > 3 ? ' …' : '') : (de ? 'alle in den letzten 7 Tagen' : 'all within the last 7 days')}</small></div>
          <div className={summary.failedTasks || summary.failedVerify ? 'is-alert' : ''}><span>{de ? 'Fehler' : 'Problems'}</span><strong>{summary.failedTasks + summary.failedVerify}</strong><small>{de ? `${summary.failedTasks} Läufe, ${summary.failedVerify} Prüfungen` : `${summary.failedTasks} runs, ${summary.failedVerify} verifications`}</small></div>
        </div>
      ) : null}

      <div className="bc-toolbar">
        <Seg value={view} label={de ? 'Ansicht' : 'View'} onChange={setView} options={[{ value: 'backups', label: 'Backups' }, { value: 'jobs', label: de ? 'Backup-Jobs' : 'Backup jobs' }, { value: 'server', label: 'Backup Server' }]} />
        <div className="bc-toolbar-end">
          {clusters.length > 1 ? (
            <PortalSelect value={clusterId} onChange={(event) => setClusterId(event.target.value)} aria-label="Cluster">
              {clusters.map((cluster) => <option key={cluster.id} value={cluster.id}>{cluster.name}</option>)}
            </PortalSelect>
          ) : null}
          <button type="button" className="btn-secondary" onClick={() => { load(); setRefreshKey((value) => value + 1); }} disabled={busy}><RefreshIcon size={15} />{de ? 'Aktualisieren' : 'Refresh'}</button>
        </div>
      </div>

      {state?.failed ? null : view === 'backups' ? <BackupsView state={state} de={de} language={language} busy={busy} act={act} clusterId={clusterId} />
        : view === 'jobs' ? <JobsView state={state} de={de} language={language} busy={busy} act={act} clusterId={clusterId} />
          : <ServerView state={state} de={de} language={language} busy={busy} act={act} clusterId={clusterId} showSettings={showSettings} onOpenSettings={onOpenSettings} refreshKey={refreshKey} />}
    </div>
  );
}
