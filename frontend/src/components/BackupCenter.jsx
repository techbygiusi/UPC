import useUrlTab from '../hooks/useUrlTab'; // 1.5.158
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import PillTabs from './PillTabs';
import { adminApi, getErrorMessage, translateMessage } from '../services/api';
import { ChevronDownIcon, ChevronRightIcon, EditIcon, LockIcon, PlayIcon, PlusIcon, RefreshIcon, RestoreIcon } from './Icons';
import { EmptyState, InlineNotice, SectionCard } from './UiBits';
import PortalSelect from './PortalSelect';
import TimePicker from './TimePicker';
import DangerConfirm from './DangerConfirm';
import PageSkeleton from './PageSkeleton';
import PbsServers from './PbsServers';
import { Segments } from './ClusterOverview';
import LogOutput from './LogOutput';
import SegmentBar from './SegmentBar';
import TrashButton from './TrashButton';
import NodeBackups from './NodeBackups';
import { defaultClusterId, sortClusters } from '../utils/clusterOrder'; // 1.5.161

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

// 1.5.114: weekly jobs may run on several days ("mon,wed,fri 02:00", also "mon..fri 02:00").
function expandDays(text) {
  const days = new Set();
  for (const part of text.split(',')) {
    const range = part.match(/^(mon|tue|wed|thu|fri|sat|sun)\.\.(mon|tue|wed|thu|fri|sat|sun)$/);
    if (range) {
      let index = WEEKDAYS.indexOf(range[1]); const end = WEEKDAYS.indexOf(range[2]);
      for (let guard = 0; guard < 7; guard += 1) { days.add(WEEKDAYS[index]); if (index === end) break; index = (index + 1) % 7; }
    } else if (WEEKDAYS.includes(part)) days.add(part);
    else return null;
  }
  return WEEKDAYS.filter((day) => days.has(day));
}
function parseSchedule(value) {
  const text = String(value || '').trim();
  let match = text.match(/^(\d{1,2}):(\d{2})$/);
  if (match) return { kind: 'daily', time: `${match[1].padStart(2, '0')}:${match[2]}`, weekday: 'sun', days: ['sun'], raw: text };
  match = text.match(/^([a-z.,]+) (\d{1,2}):(\d{2})$/);
  const days = match ? expandDays(match[1]) : null;
  if (match && days && days.length) {
    const time = `${match[2].padStart(2, '0')}:${match[3]}`;
    if (days.length === 7) return { kind: 'daily', time, weekday: 'sun', days: ['sun'], raw: text };
    return { kind: 'weekly', weekday: days[0], days, time, raw: text };
  }
  return { kind: 'custom', time: '02:00', weekday: 'sun', days: ['sun'], raw: text };
}
function buildSchedule(form) {
  if (form.kind === 'daily') return form.time;
  if (form.kind === 'weekly') {
    const days = WEEKDAYS.filter((day) => (form.days || [form.weekday]).includes(day));
    if (days.length === 7) return form.time;
    if (days.join(',') === 'mon,tue,wed,thu,fri') return `mon..fri ${form.time}`;
    return `${(days.length ? days : ['sun']).join(',')} ${form.time}`;
  }
  return form.raw;
}
const WEEKDAY_SHORT_DE = { mon: 'Mo', tue: 'Di', wed: 'Mi', thu: 'Do', fri: 'Fr', sat: 'Sa', sun: 'So' };
const WEEKDAY_SHORT_EN = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };
function scheduleText(value, de) {
  const parsed = parseSchedule(value);
  if (parsed.kind === 'daily') return de ? `Täglich um ${parsed.time} Uhr` : `Daily at ${parsed.time}`;
  if (parsed.kind === 'weekly') {
    if (parsed.days.join(',') === 'mon,tue,wed,thu,fri') return de ? `Montag bis Freitag um ${parsed.time} Uhr` : `Monday to Friday at ${parsed.time}`;
    if (parsed.days.length === 1) return de ? `${WEEKDAY_DE[parsed.weekday]}s um ${parsed.time} Uhr` : `${WEEKDAY_EN[parsed.weekday]}s at ${parsed.time}`;
    const short = parsed.days.map((day) => (de ? WEEKDAY_SHORT_DE[day] : WEEKDAY_SHORT_EN[day])).join(', ');
    return de ? `${short} um ${parsed.time} Uhr` : `${short} at ${parsed.time}`;
  }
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
// 1.5.114: the job editor reads top to bottom in four steps (When, What, Where, Keep), each on its own
// line with the step on the left and the choices on the right. A sentence at the bottom says what the
// job will do before it is saved. Saved jobs are unchanged (same Proxmox job fields).
const KEEP_PRESETS = [
  { id: 'week', keep: { 'keep-daily': 7 }, de: '1 Woche', en: '1 week', hintDe: 'die letzten 7 Tage', hintEn: 'the last 7 days' },
  { id: 'month', keep: { 'keep-daily': 7, 'keep-weekly': 4 }, de: '1 Monat', en: '1 month', hintDe: '7 Tage und 4 Wochen', hintEn: '7 days and 4 weeks' },
  { id: 'half', keep: { 'keep-daily': 7, 'keep-weekly': 4, 'keep-monthly': 6 }, de: '6 Monate', en: '6 months', hintDe: '7 Tage, 4 Wochen, 6 Monate', hintEn: '7 days, 4 weeks, 6 months' },
  { id: 'year', keep: { 'keep-daily': 7, 'keep-weekly': 4, 'keep-monthly': 12 }, de: '1 Jahr', en: '1 year', hintDe: '7 Tage, 4 Wochen, 12 Monate', hintEn: '7 days, 4 weeks, 12 months' }
];
const KEEP_KEYS = ['keep-last', 'keep-daily', 'keep-weekly', 'keep-monthly'];
const sameKeep = (a, b) => KEEP_KEYS.every((key) => Number(a[key] || 0) === Number(b[key] || 0));
const keepNumbers = (keep) => Object.fromEntries(Object.entries(keep).filter(([, value]) => Number(value) > 0).map(([key, value]) => [key, Number(value)]));

function JobStep({ index, title, hint, children }) {
  return (
    <section className="bcj-step">
      <header><span className="bcj-index">{String(index).padStart(2, '0')}</span><div><strong>{title}</strong>{hint ? <small>{hint}</small> : null}</div></header>
      <div className="bcj-body">{children}</div>
    </section>
  );
}

function JobEditor({ job, state, de, busy, onCancel, onSave }) {
  const parsed = parseSchedule(job?.schedule || '02:00');
  const backupStorages = state.storages;
  const initialKeep = { 'keep-last': '', 'keep-daily': '', 'keep-weekly': '', 'keep-monthly': '', ...Object.fromEntries(Object.entries(job?.keep || { 'keep-daily': 7, 'keep-weekly': 4 }).map(([key, value]) => [key, String(value)])) };
  const [form, setForm] = useState(() => ({
    kind: parsed.kind, time: parsed.time, weekday: parsed.weekday, days: parsed.days, raw: parsed.raw,
    storage: job?.storage || backupStorages.find((item) => item.type === 'pbs')?.storage || backupStorages[0]?.storage || '',
    scope: !job || (job.all && !job.exclude.length) ? 'all' : job.all ? 'except' : 'only',
    vmids: job?.vmids || [], exclude: job?.exclude || [],
    mode: job?.mode || 'snapshot', enabled: job ? job.enabled : true, comment: job?.comment || '',
    keep: initialKeep,
    keepPreset: KEEP_PRESETS.find((preset) => sameKeep(preset.keep, initialKeep))?.id || 'custom'
  }));
  const [search, setSearch] = useState('');
  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const listKey = form.scope === 'except' ? 'exclude' : 'vmids';
  const picked = form[listKey];
  const toggleGuest = (vmid) => set({ [listKey]: picked.includes(vmid) ? picked.filter((item) => item !== vmid) : [...picked, vmid] });
  const toggleDay = (day) => {
    const days = form.days.includes(day) ? form.days.filter((item) => item !== day) : [...form.days, day];
    set({ days: days.length ? days : [day] });
  };
  const query = search.trim().toLowerCase();
  const shown = state.guests.filter((guest) => !query || String(guest.vmid).includes(query) || String(guest.name || '').toLowerCase().includes(query));
  const total = state.guests.length;
  const count = form.scope === 'all' ? total : form.scope === 'except' ? Math.max(0, total - form.exclude.length) : form.vmids.length;
  const storage = backupStorages.find((item) => item.storage === form.storage);
  const keepNow = keepNumbers(form.keep);
  const perServer = Object.values(keepNow).reduce((sum, value) => sum + value, 0);
  const schedule = buildSchedule(form);
  const invalid = !form.storage || (form.scope === 'only' && !form.vmids.length) || (form.kind === 'custom' && !String(form.raw || '').trim());
  const submit = (event) => {
    event.preventDefault();
    if (invalid) return;
    const all = form.scope !== 'only';
    onSave({
      schedule, storage: form.storage, all, vmids: all ? [] : form.vmids, exclude: form.scope === 'except' ? form.exclude : [], mode: form.mode, enabled: form.enabled,
      comment: form.comment, keep: keepNow
    });
  };
  const sentence = de
    ? `${form.kind === 'custom' ? `Nach Zeitplan „${schedule || '…'}“` : scheduleText(schedule, de)} werden ${form.scope === 'all' ? `alle ${total} Server und Apps (auch neue)` : `${count} von ${total} Servern`} auf ${form.storage || '…'} gesichert${perServer ? `, je Server bleiben bis zu ${perServer} Backups` : ''}.`
    : `${form.kind === 'custom' ? `On the schedule "${schedule || '…'}"` : scheduleText(schedule, de)}, ${form.scope === 'all' ? `all ${total} servers and apps (new ones too)` : `${count} of ${total} servers`} ${form.scope === 'all' || count !== 1 ? 'are' : 'is'} backed up to ${form.storage || '…'}${perServer ? `; up to ${perServer} backups stay per server` : ''}.`;

  return (
    <form className="bc-form bcj" onSubmit={submit}>
      <JobStep index={1} title={de ? 'Wann' : 'When'} hint={de ? 'Zeit der Nodes' : 'Node time'}>
        <Seg value={form.kind} label={de ? 'Wann' : 'When'} onChange={(kind) => set({ kind })} options={[{ value: 'daily', label: de ? 'Täglich' : 'Daily' }, { value: 'weekly', label: de ? 'An Wochentagen' : 'On weekdays' }, { value: 'custom', label: de ? 'Eigener Zeitplan' : 'Custom' }]} />
        {form.kind === 'custom' ? (
          <label className="form-group bcj-wide"><span>{de ? 'Zeitplan (Proxmox-Kalender)' : 'Schedule (Proxmox calendar)'}</span><input value={form.raw} onChange={(event) => set({ raw: event.target.value })} placeholder="mon..fri 22:00" required spellCheck={false} /><small>{de ? 'Zum Beispiel „mon..fri 22:00“, „12,22:00“ (12 und 22 Uhr) oder „*-*-01 03:00“ (am Ersten des Monats).' : 'For example "mon..fri 22:00", "12,22:00" (at 12:00 and 22:00) or "*-*-01 03:00" (on the first of the month).'}</small></label>
        ) : (
          <div className="bcj-when">
            {form.kind === 'weekly' ? (
              <div className="bcj-days" role="group" aria-label={de ? 'Wochentage' : 'Weekdays'}>
                {WEEKDAYS.map((day) => <button key={day} type="button" aria-pressed={form.days.includes(day)} className={form.days.includes(day) ? 'is-active' : ''} onClick={() => toggleDay(day)} title={de ? WEEKDAY_DE[day] : WEEKDAY_EN[day]}>{de ? WEEKDAY_SHORT_DE[day] : WEEKDAY_SHORT_EN[day]}</button>)}
              </div>
            ) : null}
            <label className="bcj-time"><span>{de ? 'um' : 'at'}</span><TimePicker value={form.time} onChange={(value) => set({ time: value })} aria-label={de ? 'Uhrzeit' : 'Time'} /></label>
          </div>
        )}
      </JobStep>

      <JobStep index={2} title={de ? 'Was' : 'What'} hint={form.scope === 'all' ? (de ? `${total} Server und Apps` : `${total} servers and apps`) : (de ? `${count} von ${total} ausgewählt` : `${count} of ${total} selected`)}>
        <Seg value={form.scope} label={de ? 'Was' : 'What'} onChange={(scope) => set({ scope })} options={[{ value: 'all', label: de ? 'Alle' : 'All' }, { value: 'only', label: de ? 'Nur ausgewählte' : 'Only selected' }, { value: 'except', label: de ? 'Alle außer' : 'All except' }]} />
        <small className="bcj-note">{form.scope === 'all' ? (de ? 'Alle Server und Apps des Clusters, auch die, die später dazukommen.' : 'Every server and app of the cluster, also the ones added later.') : form.scope === 'except' ? (de ? 'Alle außer den markierten. Neue Server kommen automatisch dazu.' : 'Everything except the marked ones. New servers are included automatically.') : (de ? 'Nur die markierten. Neue Server musst du selbst hinzufügen.' : 'Only the marked ones. Add new servers yourself.')}</small>
        {form.scope !== 'all' ? (
          <div className="bcj-guests">
            <div className="bcj-guest-tools">
              <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={de ? 'Name oder ID suchen' : 'Search name or ID'} aria-label={de ? 'Server suchen' : 'Search servers'} />
              <button type="button" className="btn-secondary" onClick={() => set({ [listKey]: [...new Set([...picked, ...shown.map((guest) => guest.vmid)])] })}>{de ? 'Alle markieren' : 'Mark all'}</button>
              <button type="button" className="btn-secondary" disabled={!picked.length} onClick={() => set({ [listKey]: query ? picked.filter((id) => !shown.some((guest) => guest.vmid === id)) : [] })}>{de ? 'Keine' : 'None'}</button>
            </div>
            <div className="bc-chips">
              {shown.map((guest) => {
                const on = picked.includes(guest.vmid);
                return <button key={guest.vmid} type="button" aria-pressed={on} className={`bc-chip ${on ? (form.scope === 'except' ? 'is-excluded' : 'is-picked') : ''} ${guest.status && guest.status !== 'running' ? 'is-stopped' : ''}`.trim()} onClick={() => toggleGuest(guest.vmid)} title={`${kindLabel(guest.type === 'qemu' ? 'qemu' : guest.type)} ${guest.vmid}${guest.node ? ` · ${guest.node}` : ''}${guest.status ? ` · ${guest.status}` : ''}`}><b>{guest.vmid}</b>{guest.name}</button>;
              })}
              {!shown.length ? <span className="bcj-note">{de ? 'Nichts gefunden.' : 'Nothing found.'}</span> : null}
            </div>
          </div>
        ) : null}
      </JobStep>

      <JobStep index={3} title={de ? 'Wohin' : 'Where'} hint={storage ? storageLabel(storage, de) : ''}>
        <div className="bcj-targets" role="radiogroup" aria-label={de ? 'Ziel' : 'Target'}>
          {backupStorages.map((item) => (
            <button key={item.storage} type="button" role="radio" aria-checked={form.storage === item.storage} className={form.storage === item.storage ? 'is-active' : ''} onClick={() => set({ storage: item.storage })}>
              <strong>{item.storage}</strong><span>{item.type === 'pbs' ? 'Backup Server' : item.shared ? (de ? 'gemeinsam' : 'shared') : (de ? 'je Node' : 'per node')}</span>
            </button>
          ))}
        </div>
        <div className="bcj-mode">
          <Seg value={form.mode} label={de ? 'Modus' : 'Mode'} onChange={(mode) => set({ mode })} options={Object.entries(MODE).map(([value, item]) => ({ value, label: de ? item.de : item.en }))} />
          <small className="bcj-note">{de ? `${MODE[form.mode].de}: der Server ${MODE[form.mode].hintDe}.` : `${MODE[form.mode].en}: the server ${MODE[form.mode].hintEn === 'safest' ? 'is stopped, the safest' : MODE[form.mode].hintEn}.`}</small>
        </div>
      </JobStep>

      <JobStep index={4} title={de ? 'Aufbewahren' : 'Keep'} hint={perServer ? (de ? `bis zu ${perServer} Backups je Server` : `up to ${perServer} backups per server`) : (de ? 'Einstellung des Speichers' : 'storage default')}>
        <Seg value={form.keepPreset} label={de ? 'Aufbewahren' : 'Keep'} onChange={(keepPreset) => {
          const preset = KEEP_PRESETS.find((item) => item.id === keepPreset);
          set(preset ? { keepPreset, keep: { 'keep-last': '', 'keep-daily': '', 'keep-weekly': '', 'keep-monthly': '', ...Object.fromEntries(Object.entries(preset.keep).map(([key, value]) => [key, String(value)])) } } : { keepPreset });
        }} options={[...KEEP_PRESETS.map((preset) => ({ value: preset.id, label: de ? preset.de : preset.en })), { value: 'custom', label: de ? 'Eigene Werte' : 'Custom' }]} />
        {form.keepPreset === 'custom' ? (
          <div className="bc-keep">
            {[['keep-last', de ? 'Letzte' : 'Last'], ['keep-daily', de ? 'Tage' : 'Daily'], ['keep-weekly', de ? 'Wochen' : 'Weekly'], ['keep-monthly', de ? 'Monate' : 'Monthly']].map(([key, label]) => (
              <label key={key}><input inputMode="numeric" value={form.keep[key]} onChange={(event) => set({ keep: { ...form.keep, [key]: numeric(event.target.value) } })} placeholder="0" aria-label={label} /><span>{label}</span></label>
            ))}
          </div>
        ) : null}
        <small className="bcj-note">{(() => { const preset = KEEP_PRESETS.find((item) => item.id === form.keepPreset); return preset ? (de ? `Behält ${preset.hintDe}. ` : `Keeps ${preset.hintEn}. `) : ''; })()}{de ? 'Ältere Backups dieses Jobs löscht Proxmox nach jedem Lauf. Geschützte Backups bleiben immer.' : 'Proxmox deletes older backups of this job after every run. Protected backups always stay.'}</small>
      </JobStep>

      <JobStep index={5} title={de ? 'Name' : 'Name'} hint={de ? 'optional' : 'optional'}>
        <div className="bcj-name">
          <input value={form.comment} maxLength={120} onChange={(event) => set({ comment: event.target.value })} placeholder={de ? 'z. B. Nachts auf den Backup Server' : 'e.g. Nightly to the Backup Server'} aria-label={de ? 'Bezeichnung' : 'Label'} />
          <div className="bc-inline-switch"><Switch on={form.enabled} label={de ? 'Aktiv' : 'Active'} onChange={(enabled) => set({ enabled })} /><span>{form.enabled ? (de ? 'Job ist aktiv' : 'Job is active') : (de ? 'Job ist pausiert' : 'Job is paused')}</span></div>
        </div>
      </JobStep>

      <div className="bcj-footer">
        <p className="bcj-summary">{sentence}</p>
        <div className="form-actions">
          <button type="button" className="btn-secondary" onClick={onCancel} disabled={busy}>{de ? 'Abbrechen' : 'Cancel'}</button>
          <button type="submit" className="btn-primary" disabled={busy || invalid}>{busy ? (de ? 'Speichert…' : 'Saving…') : (job ? (de ? 'Job speichern' : 'Save job') : (de ? 'Job anlegen' : 'Create job'))}</button>
        </div>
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
      <SectionCard title={de ? 'Backup-Jobs' : 'Backup jobs'} subtitle={de ? 'Geplante Backups des Clusters. Proxmox führt sie selbst aus, auch wenn das Portal aus ist.' : 'Scheduled backups of the cluster. Proxmox runs them itself, also while the portal is off.'}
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
                      <TrashButton label={de ? 'Löschen' : 'Delete'} disabled={busy} onClick={() => setConfirm(job.id)} />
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
              // 1.5.156: "WARNINGS: n" is no failure: the backups were written, the reason comes from the log
              const outcome = taskOutcomeOf(task);
              const count = task.warningCount || 1;
              const badge = {
                running: ['info', de ? 'Läuft' : 'Running'],
                ok: ['success', 'OK'],
                warning: ['warning', de ? `${count} ${count === 1 ? 'Warnung' : 'Warnungen'}` : `${count} warning${count === 1 ? '' : 's'}`],
                failed: ['danger', de ? 'Fehler' : 'Failed']
              }[outcome];
              const reasons = outcome === 'warning' ? (task.warnings || []) : [];
              return (
                <div key={task.upid} className={`bc-task${outcome === 'warning' ? ' is-warning' : ''}`}>
                  <button type="button" className="bc-task-main" onClick={() => openLog(task)} aria-expanded={log?.upid === task.upid}>
                    <span className={`status-badge ${badge[0]}`}>{badge[1]}</span>
                    <strong>{taskName(task)}{task.vmid ? ` · ${names.get(task.vmid) || task.vmid}` : ''}</strong>
                    <span>{task.node} · {formatDate(task.start, de)}{task.end ? ` · ${Math.max(1, task.end - task.start)} s` : ''}</span>
                  </button>
                  {reasons.length ? (
                    <ul className="bc-task-reasons">
                      {reasons.map((item) => (
                        <li key={item.text}>
                          {item.vmids?.length ? <strong>{item.vmids.map((vmid) => names.get(vmid) || vmid).join(', ')}</strong> : null}
                          <span>{translateMessage(item.text)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {log?.upid === task.upid ? <LogOutput className="bc-log" copyText={log.lines.join('\n')}>{log.lines.join('\n') || '—'}</LogOutput> : null}
                </div>
              );
            })}
          </div>
        ) : <p className="patch-row-empty">{de ? 'Noch keine Läufe.' : 'No runs yet.'}</p>}
      </SectionCard>
    </>
  );
}

// 1.5.156: outcome of a run; the backend sends it, older answers only carry the status text
function taskOutcomeOf(task) {
  if (task.outcome) return task.outcome;
  if (task.status === 'running') return 'running';
  if (task.status === 'OK') return 'ok';
  return /^WARNINGS?(:\s*\d+)?$/i.test(String(task.status || '').trim()) ? 'warning' : 'failed';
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
          <TrashButton label={de ? 'Löschen' : 'Delete'} disabled={busy || backup.protected} onClick={() => setMode('delete')} title={backup.protected ? (de ? 'Erst den Schutz entfernen' : 'Remove the protection first') : (de ? 'Löschen' : 'Delete')} />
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
              <TrashButton label={de ? 'Löschen' : 'Delete'} disabled={busy} onClick={() => setConfirm({ name: snap.name, action: 'delete' })} />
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
        <div className="patch-row-name"><strong>{guest ? guest.name : (latest?.notes || `${vmid}`)}</strong><span>{guest ? `${vmid} · ${kindLabel(guest.type === 'qemu' ? 'qemu' : 'lxc')} · ${guest.node}` : `${vmid} · ${de ? 'nicht mehr vorhanden' : 'no longer exists'}`}</span>
          {/* 1.5.153: narrow screens have no room for the two columns, the same facts stand in one line below the name */}
          <span className={`bc-guest-brief ${failed ? 'is-danger' : stale ? 'is-warning' : ''}`}>{!latest ? (de ? 'Kein Backup' : 'No backup')
            : `${backups.length} ${backups.length === 1 ? 'Backup' : 'Backups'}, ${formatAgo(latest.time, de)}`}{failed ? (de ? `, ${failed} Prüfung fehlgeschlagen` : `, ${failed} verify failed`) : ''}</span>
        </div>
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
          <Segments value={used} />
          <span>{formatBytes(store.used)} / {formatBytes(store.total)} · {used} %{store.estimatedFull && store.estimatedFull - Date.now() / 1000 < 3 * 365 * DAY ? (de ? ` · voll ${formatIn(store.estimatedFull, de)}` : ` · full ${formatIn(store.estimatedFull, de)}`) : ''}</span>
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
// 1.5.149: snapshots on the server detail page: readouts like the overview tab, then one list row per
// snapshot like the server list (name and description, created, age, type, memory, actions), and an empty state.
const SNAP_AUTO_PREFIX = 'portal-';
function SnapshotIcon({ size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" />
    </svg>
  );
}
function snapAge(seconds, de) {
  if (!seconds) return '—';
  const diff = Math.max(0, Date.now() / 1000 - seconds);
  if (diff < 3600) { const m = Math.max(1, Math.round(diff / 60)); return de ? `${m} Min.` : `${m} min`; }
  if (diff < DAY) { const h = Math.round(diff / 3600); return de ? `${h} Std.` : `${h} h`; }
  const d = Math.round(diff / DAY); return de ? `${d} ${d === 1 ? 'Tag' : 'Tage'}` : `${d} d`;
}

export function GuestSnapshots({ clusterId, vmid, name = '', status = '', language = 'en' }) {
  const de = language === 'de';
  const guestName = name || `#${vmid}`;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [list, setList] = useState(null);
  const [limits, setLimits] = useState({ maxSnapshots: 3, snapshotRetentionDays: 14 });
  const [confirm, setConfirm] = useState(null); // { name, action }
  const [creating, setCreating] = useState(false);
  const [snapName, setSnapName] = useState('');
  const [description, setDescription] = useState('');
  const load = useCallback(async () => {
    try { setList((await adminApi.guestSnapshots(clusterId, vmid)).data?.snapshots || []); } catch (_) { setList([]); }
  }, [clusterId, vmid]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    let alive = true;
    adminApi.getBackupSettings().then((response) => {
      const hit = (response.data?.clusters || []).find((item) => String(item.clusterId) === String(clusterId));
      if (alive && hit) setLimits({ maxSnapshots: hit.maxSnapshots || 3, snapshotRetentionDays: hit.snapshotRetentionDays || 14 });
    }).catch(() => {});
    return () => { alive = false; };
  }, [clusterId]);
  const act = useCallback(async (task, success) => {
    setBusy(true); setError(''); setNotice('');
    try { await task(); if (success) setNotice(success); return true; }
    catch (err) { setError(translateMessage(getErrorMessage(err, de ? 'Die Aktion ist fehlgeschlagen.' : 'The action failed.'))); return false; }
    finally { setBusy(false); }
  }, [de]);
  const run = async (task, message) => { const ok = await act(task, message); await load(); return ok; };

  const snaps = list || [];
  const max = limits.maxSnapshots;
  const newest = snaps[0];
  const oldest = snaps[snaps.length - 1];
  const none = de ? 'noch keiner' : 'none yet';
  const readouts = [
    { key: 'count', label: 'Snapshots', value: list === null ? '…' : String(snaps.length), usage: Math.min(100, (snaps.length / max) * 100), tone: snaps.length > max ? 'mid' : '', hint: de ? `${snaps.length} von ${max}, Limit des Clusters` : `${snaps.length} of ${max}, the cluster limit` },
    { key: 'newest', label: de ? 'Neuester' : 'Newest', value: newest ? snapAge(newest.time, de) : '—', hint: newest ? formatDate(newest.time, de) : none },
    { key: 'oldest', label: de ? 'Ältester' : 'Oldest', value: oldest ? snapAge(oldest.time, de) : '—', hint: oldest ? formatDate(oldest.time, de) : none },
    { key: 'kept', label: de ? 'Aufbewahrung' : 'Kept for', value: de ? `${limits.snapshotRetentionDays} ${limits.snapshotRetentionDays === 1 ? 'Tag' : 'Tage'}` : `${limits.snapshotRetentionDays} d`, hint: de ? 'danach werden automatische entfernt' : 'then automatic ones are removed' }
  ];

  return (
    <div className="bc-page bc-embedded svd-snaps">
      <section className="svd-readouts" aria-label="Snapshots">
        {readouts.map((item) => (
          <div key={item.key} className="svd-readout">
            <span className="svd-label">{item.label}</span>
            <strong>{item.value}</strong>
            {item.usage !== undefined ? <SegmentBar value={item.usage} tone={item.tone} className="svd-segments" /> : null}
            <em>{item.hint}</em>
          </div>
        ))}
      </section>
      <section className="svd-section">
        <div className="svd-section-head"><h3>Snapshots</h3><span>{de ? 'Stand des Servers sichern und später dorthin zurückkehren. Rollback überschreibt den aktuellen Zustand.' : 'Save the state of the server and return to it later. A rollback overwrites the current state.'}</span></div>
        {error ? <InlineNotice tone="danger" onClose={() => setError('')}>{error}</InlineNotice> : null}
        {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
        {list === null ? null : snaps.length ? (
          <div className="svd-snap-wrap">
            <div className="svd-snap-table">
              <div className="svd-snap-row svd-snap-head">
                <span>Name</span><span>{de ? 'Erstellt' : 'Created'}</span><span>{de ? 'Alter' : 'Age'}</span><span>{de ? 'Typ' : 'Type'}</span><span>{de ? 'Arbeitsspeicher' : 'Memory'}</span><span className="svd-snap-actions-head">{de ? 'Aktionen' : 'Actions'}</span>
              </div>
              {snaps.map((snap) => {
                const auto = String(snap.name || '').startsWith(SNAP_AUTO_PREFIX);
                return (
                  <React.Fragment key={snap.name}>
                    <div className="svd-snap-row">
                      <span className="svd-snap-name">
                        <span className="svd-snap-icon"><SnapshotIcon /></span>
                        <span className="svd-snap-text"><strong>{snap.name}</strong><span>{snap.description || '—'}</span></span>
                      </span>
                      <span className="svd-snap-created">{formatDate(snap.time, de)}</span>
                      <span>{snapAge(snap.time, de)}</span>
                      <span><span className={`status-badge ${auto ? '' : 'svd-snap-manual'}`}>{auto ? (de ? 'Automatisch' : 'Automatic') : (de ? 'Manuell' : 'Manual')}</span></span>
                      <span>{snap.vmstate ? (de ? 'Mit RAM' : 'With RAM') : (de ? 'Nur Disk' : 'Disk only')}</span>
                      <span className="svd-snap-actions bc-actions">
                        <button type="button" className="bc-icon-btn" disabled={busy} onClick={() => setConfirm({ name: snap.name, action: 'rollback' })} aria-label="Rollback" title="Rollback"><RestoreIcon size={15} /></button>
                        <TrashButton label={de ? 'Löschen' : 'Delete'} disabled={busy} onClick={() => setConfirm({ name: snap.name, action: 'delete' })} />
                      </span>
                    </div>
                    {confirm?.name === snap.name && confirm.action === 'rollback' ? (
                      <div className="svd-snap-confirm patch-confirm is-danger">
                        <p>{de ? `${guestName} wird auf den Stand von „${snap.name}“ zurückgesetzt. Alles, was danach geändert wurde, geht verloren.` : `${guestName} is reset to the state of "${snap.name}". Everything changed after it is lost.`}</p>
                        <div className="patch-confirm-actions">
                          <button type="button" className="btn-secondary" onClick={() => setConfirm(null)} disabled={busy}>{de ? 'Abbrechen' : 'Cancel'}</button>
                          <button type="button" className="btn-danger" disabled={busy} onClick={async () => { await run(() => adminApi.guestSnapshotRollback(clusterId, vmid, snap.name, { start: status === 'running' }), de ? 'Der Rollback läuft.' : 'The rollback is running.'); setConfirm(null); }}>Rollback</button>
                        </div>
                      </div>
                    ) : null}
                    {confirm?.name === snap.name && confirm.action === 'delete' ? (
                      <div className="svd-snap-confirm">
                        <DangerConfirm language={language} busy={busy} title={de ? `Snapshot „${snap.name}“ löschen?` : `Delete snapshot "${snap.name}"?`} onCancel={() => setConfirm(null)}
                          onConfirm={async () => { await run(() => adminApi.guestSnapshotDelete(clusterId, vmid, snap.name), de ? 'Der Snapshot wird gelöscht.' : 'The snapshot is being deleted.'); setConfirm(null); }} />
                      </div>
                    ) : null}
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="svd-snap-empty">
            <span className="svd-snap-icon is-large"><SnapshotIcon size={26} /></span>
            <strong>{de ? 'Noch keine Snapshots' : 'No snapshots yet'}</strong>
            <span>{de ? 'Vor einem Update oder einer Konfigurationsänderung einen Snapshot machen. Mit einem Klick geht es dorthin zurück.' : 'Take a snapshot before an update or a config change. You can roll back to it in one click.'}</span>
          </div>
        )}
        {creating ? (
          <form className="bc-notes-edit bc-snapshot-new" onSubmit={async (event) => { event.preventDefault(); const ok = await run(() => adminApi.guestSnapshotCreate(clusterId, vmid, { name: snapName.trim(), description }), de ? 'Der Snapshot wird erstellt.' : 'The snapshot is being created.'); if (ok) { setCreating(false); setSnapName(''); setDescription(''); } }}>
            <input value={snapName} onChange={(event) => setSnapName(event.target.value.replace(/[^A-Za-z0-9_-]/g, ''))} placeholder={de ? 'Name (leer = automatisch)' : 'Name (empty = automatic)'} maxLength={40} aria-label="Name" />
            <input value={description} onChange={(event) => setDescription(event.target.value)} placeholder={de ? 'Beschreibung' : 'Description'} maxLength={200} aria-label={de ? 'Beschreibung' : 'Description'} />
            <button type="button" className="btn-secondary" onClick={() => setCreating(false)} disabled={busy}>{de ? 'Abbrechen' : 'Cancel'}</button>
            <button type="submit" className="btn-primary" disabled={busy}>{de ? 'Erstellen' : 'Create'}</button>
          </form>
        ) : (
          <div className="bc-snapshot-foot"><button type="button" className="btn-primary" disabled={busy} onClick={() => setCreating(true)}>{de ? 'Snapshot erstellen' : 'Create snapshot'}</button></div>
        )}
      </section>
    </div>
  );
}

export default function BackupCenter({ language = 'en', showSettings = false, onOpenSettings = null, nodeBackups = false }) {
  const de = language === 'de';
  const [clusters, setClusters] = useState(null);
  // 1.5.161: until the administrator picks one, the first set-up cluster in alphabetical order is shown
  // (node backups: set up for node backups; the other views: backup job or Backup Server storage)
  const [pickedCluster, setClusterId] = useState('');
  const [state, setState] = useState(null);
  const [view, setView] = useUrlTab('backups', ['backups', 'jobs', 'server', ...(nodeBackups ? ['nodes'] : [])]);
  const clusterId = useMemo(() => {
    if (!clusters?.length) return '';
    if (pickedCluster && clusters.some((cluster) => String(cluster.id) === String(pickedCluster))) return String(pickedCluster);
    return defaultClusterId(clusters, view === 'nodes' ? (cluster) => cluster.nodeBackupsReady : (cluster) => cluster.backupsReady);
  }, [clusters, pickedCluster, view]);
  const [refreshKey, setRefreshKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    adminApi.backupCenterClusters().then((response) => {
      const list = response.data?.clusters || [];
      setClusters(sortClusters(list));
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
    const recentRuns = state.tasks.filter((task) => task.type === 'vzdump' && now - task.start < 7 * DAY);
    const failedTasks = recentRuns.filter((task) => taskOutcomeOf(task) === 'failed').length;
    const warnedTasks = recentRuns.filter((task) => taskOutcomeOf(task) === 'warning').length;
    const failedVerify = state.backups.filter((item) => item.verification === 'failed').length;
    return { latest, stale, next, failedTasks, warnedTasks, failedVerify, size: state.backups.reduce((sum, item) => sum + item.size, 0), names: new Map(state.guests.map((guest) => [guest.vmid, guest.name])) };
  }, [state]);

  // 1.5.158: node backups (beta) are a tab of the backup center in "Only for me"; the page brings its own
  // summary and puts these tabs into its toolbar
  const viewTabs = <PillTabs label={de ? 'Ansicht' : 'View'} language={de ? 'de' : 'en'} active={view} onChange={setView} tabs={[{ key: 'backups', label: 'Backups' }, { key: 'jobs', label: de ? 'Backup-Jobs' : 'Backup jobs' }, ...(nodeBackups ? [{ key: 'nodes', label: de ? 'Node-Backups' : 'Node backups', count: 'Beta' }] : []), { key: 'server', label: 'Backup Server' }]} />;
  if (nodeBackups && view === 'nodes' && clusters !== null && clusters.length) return <NodeBackups language={language} embedded outerTabs={viewTabs} clusters={clusters} clusterId={clusterId} onCluster={setClusterId} />;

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
          <div className={summary.failedTasks || summary.failedVerify ? 'is-alert' : summary.warnedTasks ? 'is-warn' : ''}><span>{de ? 'Fehler' : 'Problems'}</span><strong>{summary.failedTasks + summary.failedVerify}</strong><small>{de ? `${summary.failedTasks} Läufe, ${summary.failedVerify} Prüfungen${summary.warnedTasks ? `, ${summary.warnedTasks} mit Warnungen` : ''}` : `${summary.failedTasks} runs, ${summary.failedVerify} verifications${summary.warnedTasks ? `, ${summary.warnedTasks} with warnings` : ''}`}</small></div>
        </div>
      ) : null}

      <div className="bc-toolbar">
        {viewTabs}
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
