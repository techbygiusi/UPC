import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { userApi, getErrorMessage } from '../services/api';
import { ActionMenu, EmptyState, InlineNotice, SectionCard } from './UiBits';
import Modal from './Modal';
import PortalSelect from './PortalSelect';
import TimePicker from './TimePicker';
import ServiceLogo from './ServiceLogo';
import { SearchIcon, PlayIcon, SettingsIcon, LogsIcon, TrashIcon, DownloadIcon, RefreshIcon, TerminalIcon, ClockIcon, BackupIcon } from './Icons';
import LogOutput from './LogOutput';

/**
 * 1.4.58: scheduled tasks for the user's machines – updates, reboot or an own
 * script, once or recurring. VMs run through the QEMU Guest Agent (Linux and
 * Windows), containers via SSH with the stored login.
 * 1.4.66: containers the portal cannot reach run through the Tiks on their node.
 */
export const TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Berlin'; } catch (_) { return 'Europe/Berlin'; } })();
export const WEEKDAYS_DE = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
export const WEEKDAYS_EN = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function partsIn(iso, tz) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return { date: '', time: '' };
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(date).filter((x) => x.type !== 'literal').map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

export function formatDateTime(iso, de) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(de ? 'de-DE' : 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// 1.4.65: preview of the next run in the browser's time zone (same zone the task is saved with).
export function nextRunPreview(form) {
  const [hh, mm] = String(form.time || '').split(':').map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
  const now = new Date();
  const at = (date) => { const d = new Date(date); d.setHours(hh, mm, 0, 0); return d; };
  if (form.scheduleType === 'once') {
    const d = new Date(`${form.date}T${form.time}`);
    return Number.isNaN(d.getTime()) || d <= now ? null : d;
  }
  if (form.scheduleType === 'daily') {
    const d = at(now);
    if (d <= now) d.setDate(d.getDate() + 1);
    return d;
  }
  if (form.scheduleType === 'weekly') {
    const target = (Number(form.day) || 7) % 7;
    const d = at(now);
    let add = (target - d.getDay() + 7) % 7;
    if (add === 0 && d <= now) add = 7;
    d.setDate(d.getDate() + add);
    return d;
  }
  const day = Math.min(Math.max(Number(form.day) || 1, 1), 28);
  const d = new Date(now.getFullYear(), now.getMonth(), day, hh, mm, 0, 0);
  if (d <= now) d.setMonth(d.getMonth() + 1);
  return d;
}

export function formatNextRun(date, de) {
  return date.toLocaleString(de ? 'de-DE' : 'en-GB', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function emptyForm(resourceId = '', action = 'updates') {
  const inOneHour = new Date(Date.now() + 60 * 60 * 1000);
  const local = partsIn(inOneHour.toISOString(), TZ);
  return {
    id: null, name: '', resourceId: String(resourceId || ''), action, script: '', rebootAfter: true,
    scheduleType: action === 'backup' ? 'daily' : 'weekly', date: local.date, time: '03:00', day: 7, enabled: true,
    backupKeep: 7, backupDays: ''
  };
}

/**
 * 1.5.6: machines that may be backed up (backups enabled on the cluster, role allows it),
 * with the limits of their cluster: Map(resourceId → { maxBackups, backupRetentionDays, backupStorage }).
 */
export function useBackupTargets() {
  const [limits, setLimits] = useState(() => new Map());
  useEffect(() => {
    let active = true;
    userApi.getBackups()
      .then((response) => { if (active) setLimits(new Map((response.data?.resources || []).map((item) => [String(item.id), item.settings || {}]))); })
      .catch(() => { if (active) setLimits(new Map()); });
    return () => { active = false; };
  }, []);
  return limits;
}

/** Limits that apply to all chosen machines (the smallest values). */
export function backupLimitFor(limits, ids) {
  const list = ids.map((id) => limits.get(String(id))).filter(Boolean);
  if (!list.length) return null;
  return {
    maxBackups: Math.min(...list.map((item) => Number(item.maxBackups) || 1)),
    days: Math.min(...list.map((item) => Number(item.backupRetentionDays) || 1)),
    storage: list.length === 1 ? list[0].backupStorage : ''
  };
}

export function retentionLabel(task, de) {
  const keep = de ? `${task.backupKeep} behalten` : `keep ${task.backupKeep}`;
  if (!task.backupDays) return keep;
  return de ? `${keep}, höchstens ${task.backupDays} Tage` : `${keep}, at most ${task.backupDays} days`;
}

/** Keep and days of the form against the limits of the cluster; returns an error text or ''. */
export function retentionProblem(form, limit, de) {
  if (form.action !== 'backup' || !limit) return '';
  const keep = Number(form.backupKeep);
  if (!Number.isInteger(keep) || keep < 1) return de ? 'Gib an, wie viele Backups behalten werden (mindestens 1).' : 'Enter how many backups to keep (at least 1).';
  if (keep > limit.maxBackups) return de ? `Der Cluster erlaubt höchstens ${limit.maxBackups} Backups pro Maschine.` : `The cluster allows at most ${limit.maxBackups} backups per machine.`;
  if (form.backupDays !== '' && form.backupDays !== null && form.backupDays !== undefined) {
    const days = Number(form.backupDays);
    if (!Number.isInteger(days) || days < 1) return de ? 'Die Tage müssen mindestens 1 sein.' : 'Days must be at least 1.';
    if (days > limit.days) return de ? `Der Cluster bewahrt Backups höchstens ${limit.days} Tage auf.` : `The cluster keeps backups for at most ${limit.days} days.`;
  }
  return '';
}

export function backupPayload(form) {
  return form.action === 'backup'
    ? { backupKeep: Number(form.backupKeep), backupDays: form.backupDays === '' || form.backupDays === null ? null : Number(form.backupDays) }
    : {};
}

export default function UserTasks({ resources = [], language = 'en' }) {
  const de = language === 'de';
  const L = (deText, enText) => (de ? deText : enText);
  const weekdays = de ? WEEKDAYS_DE : WEEKDAYS_EN;
  const consoleMachines = useMemo(() => resources.filter((item) => item?.capabilities?.canConsole), [resources]);
  const byId = useMemo(() => new Map(resources.map((item) => [String(item.id), item])), [resources]);
  // 1.5.6: backups run through Proxmox, so they need the backup right instead of console access.
  const backupLimits = useBackupTargets();
  const backupMachines = useMemo(() => resources.filter((item) => backupLimits.has(String(item.id))), [resources, backupLimits]);

  const [tasks, setTasks] = useState([]);
  // 1.5.22: new backup tasks only when the server allows them (TASK_BACKUPS=1); recurring backups live under Backups
  const [backupTasks, setBackupTasks] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [target, setTarget] = useState(null); // { loading, method, windows, reason, running }
  const [history, setHistory] = useState(null); // { task, runs, open: run }
  const [confirmDelete, setConfirmDelete] = useState(null);

  const load = useCallback(async () => {
    try {
      const response = await userApi.getScheduledTasks();
      setTasks(response.data?.tasks || []);
      setBackupTasks(response.data?.backupTasks === true);
      setError('');
    } catch (err) {
      setError(getErrorMessage(err, L('Aufgaben konnten nicht geladen werden.', 'Tasks could not be loaded.')));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => { load(); }, [load]);
  // Refresh while a task runs.
  useEffect(() => {
    if (!tasks.some((task) => task.running)) return undefined;
    const timer = window.setInterval(load, 4000);
    return () => window.clearInterval(timer);
  }, [tasks, load]);
  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(''), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const machines = form?.action === 'backup' ? backupMachines : consoleMachines;
  const backupLimit = form?.action === 'backup' ? backupLimitFor(backupLimits, [form.resourceId, ...(form.id ? [] : (form.extraIds || []))]) : null;
  const chooseAction = (action) => setForm((current) => {
    const list = action === 'backup' ? backupMachines : consoleMachines;
    const keepMachine = list.some((item) => String(item.id) === String(current.resourceId));
    const resourceId = keepMachine ? current.resourceId : String(list[0]?.id || '');
    const limit = backupLimitFor(backupLimits, [resourceId]);
    return {
      ...current,
      action,
      resourceId,
      extraIds: (current.extraIds || []).filter((id) => list.some((item) => String(item.id) === String(id))),
      backupKeep: action === 'backup' && limit ? Math.min(Number(current.backupKeep) || 7, limit.maxBackups) : current.backupKeep
    };
  });

  // How will the chosen machine run commands?
  useEffect(() => {
    // 1.5.66: resolved for every action, so updates and scripts are hidden when the machine has no way to run them
    if (!form?.resourceId) { setTarget(null); return undefined; }
    let active = true;
    setTarget({ loading: true });
    userApi.getTaskTarget(form.resourceId)
      .then((response) => { if (active) setTarget(response.data || {}); })
      .catch(() => { if (active) setTarget(null); });
    return () => { active = false; };
  }, [form?.resourceId]);

  // 1.5.66: a hidden action is not kept selected
  useEffect(() => {
    if (target && !target.loading && target.running && !target.method && ['updates', 'script'].includes(form?.action)) {
      setForm((current) => (current ? { ...current, action: 'reboot' } : current));
    }
  }, [target, form?.action]);

  const actionLabel = (action) => ({
    updates: L('Updates', 'Updates'),
    reboot: L('Neustart', 'Reboot'),
    script: L('Eigenes Skript', 'Own script'),
    backup: L('Backup', 'Backup')
  })[action] || action;

  const scheduleLabel = (task) => {
    if (task.scheduleType === 'once') return `${L('Einmalig', 'Once')} ${formatDateTime(task.runAt, de)}`;
    if (task.scheduleType === 'daily') return `${L('Täglich', 'Daily')} ${task.time}`;
    if (task.scheduleType === 'weekly') return `${L('Wöchentlich', 'Weekly')} ${weekdays[(Number(task.day) || 1) - 1]} ${task.time}`;
    return `${L('Monatlich am', 'Monthly on day')} ${task.day}. ${task.time}`;
  };

  const statusBadge = (task) => {
    if (task.running) return <span className="status-badge warning">{L('Läuft', 'Running')}</span>;
    if (task.lastStatus === 'success') return <span className="status-badge success">{L('Erfolgreich', 'Succeeded')}</span>;
    if (task.lastStatus === 'failed') return <span className="status-badge danger">{L('Fehlgeschlagen', 'Failed')}</span>;
    return <span className="status-badge neutral">{L('Noch nicht gelaufen', 'Not run yet')}</span>;
  };

  const counts = useMemo(() => ({
    all: tasks.length,
    active: tasks.filter((task) => task.enabled).length,
    paused: tasks.filter((task) => !task.enabled).length,
    failed: tasks.filter((task) => task.lastStatus === 'failed').length
  }), [tasks]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return tasks.filter((task) => {
      if (statusFilter === 'active' && !task.enabled) return false;
      if (statusFilter === 'paused' && task.enabled) return false;
      if (statusFilter === 'failed' && task.lastStatus !== 'failed') return false;
      if (!needle) return true;
      const machine = byId.get(String(task.resourceId));
      return [task.name, actionLabel(task.action), machine?.name].some((value) => String(value || '').toLowerCase().includes(needle));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks, query, statusFilter, byId]);

  const openNew = () => {
    setFormError('');
    setForm(consoleMachines.length || !backupTasks ? emptyForm(consoleMachines[0]?.id || '') : emptyForm(backupMachines[0]?.id || '', 'backup'));
  };
  const openEdit = (task) => {
    setFormError('');
    const once = task.scheduleType === 'once' ? partsIn(task.runAt, task.timezone || TZ) : null;
    setForm({
      id: task.id, name: task.name, resourceId: String(task.resourceId), action: task.action, script: task.script || '',
      rebootAfter: task.rebootAfter, scheduleType: task.scheduleType,
      date: once?.date || emptyForm().date, time: once?.time || task.time || '03:00',
      day: task.day || (task.scheduleType === 'monthly' ? 1 : 7), enabled: task.enabled,
      backupKeep: task.backupKeep || 7, backupDays: task.backupDays || ''
    });
  };
  const setField = (key, value) => setForm((current) => ({ ...current, [key]: value }));

  const save = async (event) => {
    event.preventDefault();
    if (!form) return;
    const problem = retentionProblem(form, backupLimit, de);
    if (problem) { setFormError(problem); return; }
    setSaving(true);
    setFormError('');
    const payload = {
      name: form.name, resourceId: Number(form.resourceId), action: form.action, script: form.script,
      rebootAfter: form.rebootAfter, scheduleType: form.scheduleType, date: form.date, time: form.time,
      day: Number(form.day), enabled: form.enabled, timezone: TZ, ...backupPayload(form)
    };
    try {
      // 1.4.184: a new task can target several machines (one task per machine, like the desktop app)
      const extra = !form.id ? (form.extraIds || []).filter((id) => String(id) !== String(form.resourceId)) : [];
      if (form.id) await userApi.updateTask(form.id, payload);
      else await userApi.createTask(payload);
      const failed = [];
      for (const id of extra) {
        try { await userApi.createTask({ ...payload, resourceId: Number(id) }); }
        catch (err) { failed.push(`${machines.find((item) => String(item.id) === String(id))?.name || id}: ${getErrorMessage(err, '')}`); }
      }
      if (failed.length) {
        setFormError(L(`Nicht für alle Maschinen angelegt. ${failed.join(' · ')}`, `Not created for every machine. ${failed.join(' · ')}`));
        await load();
        return;
      }
      setForm(null);
      setNotice(L('Aufgabe gespeichert.', 'Task saved.'));
      await load();
    } catch (err) {
      setFormError(getErrorMessage(err, L('Aufgabe konnte nicht gespeichert werden.', 'The task could not be saved.')));
    } finally {
      setSaving(false);
    }
  };

  const runNow = async (task) => {
    try {
      await userApi.runTask(task.id);
      setNotice(L(`„${task.name}“ wurde gestartet.`, `"${task.name}" has been started.`));
      await load();
    } catch (err) {
      setError(getErrorMessage(err, L('Aufgabe konnte nicht gestartet werden.', 'The task could not be started.')));
    }
  };

  const toggleEnabled = async (task) => {
    try {
      await userApi.updateTask(task.id, {
        enabled: !task.enabled, timezone: task.timezone, scheduleType: task.scheduleType, time: task.scheduleType === 'once' ? partsIn(task.runAt, task.timezone || TZ).time : task.time,
        date: task.scheduleType === 'once' ? partsIn(task.runAt, task.timezone || TZ).date : undefined, day: task.day
      });
      await load();
    } catch (err) {
      setError(getErrorMessage(err, L('Aufgabe konnte nicht geändert werden.', 'The task could not be changed.')));
    }
  };

  const removeTask = async () => {
    const task = confirmDelete;
    setConfirmDelete(null);
    try {
      await userApi.deleteTask(task.id);
      setNotice(L('Aufgabe gelöscht.', 'Task deleted.'));
      await load();
    } catch (err) {
      setError(getErrorMessage(err, L('Aufgabe konnte nicht gelöscht werden.', 'The task could not be deleted.')));
    }
  };

  // History with output, refreshed while a run is active.
  const openHistory = async (task) => {
    setHistory({ task, runs: [], loading: true, open: null });
    try {
      const response = await userApi.getTaskRuns(task.id);
      const runs = response.data?.runs || [];
      setHistory({ task, runs, loading: false, open: null });
      if (runs[0]) openRun(task, runs, runs[0].id);
    } catch (err) {
      setHistory({ task, runs: [], loading: false, open: null, error: getErrorMessage(err, L('Verlauf konnte nicht geladen werden.', 'History could not be loaded.')) });
    }
  };
  const openRun = async (task, runs, runId) => {
    try {
      const response = await userApi.getTaskRun(runId);
      setHistory((current) => (current && current.task.id === task.id ? { ...current, runs: runs || current.runs, open: response.data?.run || null } : current));
    } catch (_) { /* keep list */ }
  };
  useEffect(() => {
    if (!history?.open || !['queued', 'running'].includes(history.open.status)) return undefined;
    const timer = window.setInterval(async () => {
      try {
        const [runsRes, runRes] = await Promise.all([userApi.getTaskRuns(history.task.id), userApi.getTaskRun(history.open.id)]);
        setHistory((current) => (current ? { ...current, runs: runsRes.data?.runs || current.runs, open: runRes.data?.run || current.open } : current));
      } catch (_) { /* retry */ }
    }, 3000);
    return () => window.clearInterval(timer);
  }, [history?.open?.id, history?.open?.status, history?.task?.id]);

  const runStatusLabel = (status) => ({
    queued: L('Wartet', 'Queued'), running: L('Läuft', 'Running'), success: L('Erfolgreich', 'Succeeded'), failed: L('Fehlgeschlagen', 'Failed')
  })[status] || status;
  const methodLabel = (method) => ({ agent: 'Guest Agent', ssh: 'SSH', proxmox: 'Proxmox', connector: L('Tiks', 'Tiks') })[method] || '';

  const targetHint = () => {
    if (form?.action === 'backup') return backupLimit?.storage
      ? L(`Läuft über Proxmox auf den Backup-Speicher ${backupLimit.storage}. Die Maschine muss dafür nicht laufen.`, `Runs through Proxmox to the backup storage ${backupLimit.storage}. The machine does not need to run.`)
      : L('Läuft über Proxmox auf den Backup-Speicher des Clusters. Die Maschine muss dafür nicht laufen.', 'Runs through Proxmox to the backup storage of the cluster. The machine does not need to run.');
    if (!target || form?.action === 'reboot') return form?.action === 'reboot' ? L('Der Neustart läuft über Proxmox und braucht keinen Zugang zur Maschine.', 'The reboot runs through Proxmox and needs no access to the machine.') : null;
    if (target.loading) return L('Prüfe, wie die Maschine erreicht wird…', 'Checking how the machine can be reached…');
    if (target.running === false) return L('Die Maschine ist gerade aus. Ob sie erreichbar ist, wird beim Ausführen geprüft.', 'The machine is stopped. Reachability is checked when the task runs.');
    if (target.method === 'agent') return target.windows ? L('Läuft über den QEMU Guest Agent mit PowerShell (Windows).', 'Runs through the QEMU Guest Agent with PowerShell (Windows).') : L('Läuft über den QEMU Guest Agent mit /bin/sh (Linux).', 'Runs through the QEMU Guest Agent with /bin/sh (Linux).');
    if (target.method === 'ssh') return L('Läuft per SSH mit der hinterlegten Anmeldung.', 'Runs via SSH with the stored login.');
    if (target.method === 'connector') return L('Läuft über den Tiks auf dem Proxmox Node, als root im Container. Keine SSH-Anmeldung nötig.', 'Runs through the Tiks on the Proxmox node, as root in the container. No SSH login needed.');
    return null;
  };
  const targetProblem = target && !target.loading && target.running && !target.method && !['reboot', 'backup'].includes(form?.action) ? target.reason : '';
  const canCreate = consoleMachines.length > 0 || (backupTasks && backupMachines.length > 0);
  const noCommandWay = !!(target && !target.loading && target.running && !target.method);
  const actionOptions = [['updates', DownloadIcon], ['reboot', RefreshIcon], ['backup', BackupIcon], ['script', TerminalIcon]]
    .filter(([key]) => !(noCommandWay && ['updates', 'script'].includes(key)))
    .filter(([key]) => (key === 'backup' ? (backupTasks && backupMachines.length > 0) || form?.action === 'backup' : consoleMachines.length > 0 || form?.action === key));

  return (
    <div className="settings-layout-clean user-tasks">
      {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

      {/* 1.5.122: no card title: it repeated the page title above */}
      <SectionCard
        subtitle={backupTasks
          ? L('Updates, Neustarts, Backups und eigene Skripte für deine Maschinen planen. VMs laufen über den Guest Agent, Container per SSH oder über den Tiks, Backups über Proxmox.', 'Schedule updates, reboots, backups and own scripts for your machines. VMs run through the guest agent, containers via SSH or the Tiks, backups through Proxmox.')
          : L('Updates, Neustarts und eigene Skripte für deine Maschinen planen. VMs laufen über den Guest Agent, Container per SSH oder über den Tiks. Regelmäßige Backups richtest du unter Backups ein.', 'Schedule updates, reboots and own scripts for your machines. VMs run through the guest agent, containers via SSH or the Tiks. Set up recurring backups under Backups.')}
        className="admin-services-list-card"
        action={<button type="button" className="btn-primary" onClick={openNew} disabled={!canCreate}>{L('Aufgabe erstellen', 'Create task')}</button>}
      >
        {tasks.length ? (
          <div className="app-store-toolbar app-store-admin-toolbar">
            <label className="app-store-search">
              <SearchIcon size={16} />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={L('Aufgaben suchen…', 'Search tasks…')} />
            </label>
            <div className="app-store-categories">
              {[['all', L('Alle', 'All')], ['active', L('Aktiv', 'Active')], ['paused', L('Pausiert', 'Paused')], ['failed', L('Fehlgeschlagen', 'Failed')]]
                .filter(([key]) => key === 'all' || counts[key] > 0)
                .map(([key, label]) => (
                  <button key={key} type="button" className={`app-store-chip ${statusFilter === key ? 'active' : ''}`} onClick={() => setStatusFilter(key)}>{label} <span className="admin-filter-count">{counts[key]}</span></button>
                ))}
            </div>
          </div>
        ) : null}

        {loading ? <div className="page-state-clean compact-state">{L('Wird geladen…', 'Loading…')}</div> : null}
        {!loading && !tasks.length ? (
          <EmptyState
            title={L('Noch keine Aufgaben', 'No tasks yet')}
            text={canCreate
              ? L('Plane z. B. wöchentliche Updates oder einen nächtlichen Neustart für eine VM oder einen Container.', 'Schedule e.g. weekly updates or a nightly reboot for a VM or a container.')
              : L('Du brauchst Konsolenzugriff auf mindestens einer Maschine.', 'You need console access on at least one machine.')}
          />
        ) : null}
        {!loading && tasks.length && !visible.length ? <EmptyState title={L('Keine Treffer', 'No matches')} text={L('Andere Suche oder anderen Filter versuchen.', 'Try another search or filter.')} /> : null}

        {visible.length ? (
          <div className="task-list">
            {visible.map((task) => {
              const machine = byId.get(String(task.resourceId));
              return (
                <article key={task.id} className={`task-row ${task.enabled ? '' : 'is-paused'}`}>
                  <div className="task-row-machine">
                    {machine ? <ServiceLogo resource={machine} size={16} box={34} /> : null}
                  </div>
                  <div className="task-row-main">
                    <div className="task-row-title">
                      <strong>{task.name}</strong>
                      {statusBadge(task)}
                      {!task.enabled ? <span className="status-badge neutral">{L('Pausiert', 'Paused')}</span> : null}
                    </div>
                    <span className="task-row-meta">
                      <span>{machine?.name || L('Maschine nicht mehr verfügbar', 'Machine no longer available')}</span>
                      <span>{actionLabel(task.action)}</span>
                      <span>{scheduleLabel(task)}</span>
                      {task.action === 'backup' && task.backupKeep ? <span>{retentionLabel(task, de)}</span> : null}
                    </span>
                  </div>
                  <div className="task-row-times">
                    <span><small>{L('Nächster Lauf', 'Next run')}</small>{task.nextRunAt ? formatDateTime(task.nextRunAt, de) : '—'}</span>
                    <span><small>{L('Letzter Lauf', 'Last run')}</small>{task.lastRunAt ? formatDateTime(task.lastRunAt, de) : '—'}</span>
                  </div>
                  <div className="task-row-actions">
                    <button type="button" className="btn-secondary btn-small" onClick={() => runNow(task)} disabled={task.running} title={L('Jetzt ausführen', 'Run now')}>
                      <PlayIcon size={14} />{L('Ausführen', 'Run')}
                    </button>
                    <ActionMenu
                      label={L('Weitere Aktionen', 'More actions')}
                      items={[
                        { key: 'history', label: L('Verlauf', 'History'), icon: <LogsIcon size={16} />, onClick: () => openHistory(task) },
                        { key: 'edit', label: L('Bearbeiten', 'Edit'), icon: <SettingsIcon size={16} />, onClick: () => openEdit(task) },
                        { key: 'toggle', label: task.enabled ? L('Pausieren', 'Pause') : L('Aktivieren', 'Enable'), icon: <PlayIcon size={16} />, onClick: () => toggleEnabled(task) },
                        { key: 'delete', label: L('Löschen', 'Delete'), icon: <TrashIcon size={16} />, onClick: () => setConfirmDelete(task), danger: true }
                      ]}
                    />
                  </div>
                </article>
              );
            })}
          </div>
        ) : null}
      </SectionCard>

      {form ? (
        <Modal title={form.id ? L('Aufgabe bearbeiten', 'Edit task') : L('Aufgabe erstellen', 'Create task')} onClose={() => setForm(null)} className="task-modal" disableBackdropClose>
          <form className="svc-flat-form task-form" onSubmit={save}>
            {formError ? <InlineNotice tone="danger" persistent>{formError}</InlineNotice> : null}

            <section className="task-form-section">
              <h3 className="task-form-heading">{L('Aufgabe', 'Task')}</h3>
              <div className="svc-flat-grid">
                <label><span>{L('Name', 'Name')}</span><input value={form.name} onChange={(event) => setField('name', event.target.value)} placeholder={L('z. B. Wöchentliche Updates', 'e.g. Weekly updates')} required maxLength={120} /></label>
                <label><span>{L('Maschine', 'Machine')}</span>
                  <PortalSelect value={form.resourceId} onChange={(event) => setField('resourceId', event.target.value)}>
                    {machines.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </PortalSelect>
                </label>
              </div>
              {!form.id && machines.length > 1 ? (
                <div className="task-field">
                  <span className="task-form-label">{L('Auch auf diesen Maschinen anlegen', 'Also create for these machines')}</span>
                  <div className="task-machine-chips" role="group">
                    {machines.filter((item) => String(item.id) !== String(form.resourceId)).map((item) => {
                      const on = (form.extraIds || []).includes(String(item.id));
                      return (
                        <button key={item.id} type="button" aria-pressed={on} className={`task-machine-chip ${on ? 'active' : ''}`}
                          onClick={() => setField('extraIds', on ? (form.extraIds || []).filter((id) => id !== String(item.id)) : [...(form.extraIds || []), String(item.id)])}>
                          {item.name}
                        </button>
                      );
                    })}
                  </div>
                  {(form.extraIds || []).length ? <small className="svc-muted">{L(`Wird für ${(form.extraIds || []).filter((id) => id !== String(form.resourceId)).length + 1} Maschinen angelegt, je eine Aufgabe.`, `Created for ${(form.extraIds || []).filter((id) => id !== String(form.resourceId)).length + 1} machines, one task each.`)}</small> : null}
                </div>
              ) : null}
              <div className="task-field">
                <span className="task-form-label">{L('Aktion', 'Action')}</span>
                <div className={`task-seg task-seg-${actionOptions.length}`} role="radiogroup" aria-label={L('Aktion', 'Action')}>
                  {actionOptions.map(([key, ActionIcon]) => (
                    <button key={key} type="button" role="radio" aria-checked={form.action === key} className={form.action === key ? 'active' : ''} onClick={() => chooseAction(key)}>
                      <ActionIcon size={16} /><span>{actionLabel(key)}</span>
                    </button>
                  ))}
                </div>
                {targetHint() ? (
                  <span className={`task-method ${target?.loading ? 'is-loading' : ''}`}>
                    {form.action === 'reboot' ? <RefreshIcon size={14} /> : form.action === 'backup' ? <BackupIcon size={14} /> : <TerminalIcon size={14} />}
                    {targetHint()}
                  </span>
                ) : null}
                {targetProblem ? <InlineNotice tone="warning" persistent>{targetProblem}</InlineNotice> : null}
              </div>
              {form.action === 'script' ? (
                <label className="task-field"><span className="task-form-label">{target?.windows ? L('Skript (PowerShell)', 'Script (PowerShell)') : L('Skript (sh, läuft als root)', 'Script (sh, runs as root)')}</span>
                  <textarea className="task-script" rows={8} value={form.script} onChange={(event) => setField('script', event.target.value)} spellCheck={false}
                    placeholder={target?.windows ? 'Get-Service | Where-Object Status -eq Stopped' : 'apt-get clean\ndf -h'} />
                </label>
              ) : null}
            </section>

            {form.action === 'backup' ? (
              <section className="task-form-section">
                <h3 className="task-form-heading">{L('Aufbewahrung', 'Retention')}</h3>
                <div className="svc-flat-grid">
                  <label><span>{L('Neueste behalten', 'Keep newest')}</span>
                    <input type="number" min="1" value={form.backupKeep} onChange={(event) => setField('backupKeep', event.target.value === '' ? '' : Number(event.target.value))} required />
                  </label>
                  <label><span>{L('Höchstens Tage aufbewahren', 'Keep at most days')}</span>
                    <input type="number" min="1" value={form.backupDays} onChange={(event) => setField('backupDays', event.target.value === '' ? '' : Number(event.target.value))} placeholder={backupLimit ? String(backupLimit.days) : ''} />
                  </label>
                </div>
                <small className="svc-muted task-retention-hint">
                  {backupLimit
                    ? L(`Gilt nur für die Backups dieser Aufgabe; das neueste bleibt immer. Grenze des Clusters: höchstens ${backupLimit.maxBackups} Backups und ${backupLimit.days} Tage pro Maschine. Leere Tage bedeuten die Grenze des Clusters.`, `Applies only to the backups of this task; the newest always stays. Cluster limit: at most ${backupLimit.maxBackups} backups and ${backupLimit.days} days per machine. Empty days mean the cluster limit.`)
                    : L('Gilt nur für die Backups dieser Aufgabe; das neueste bleibt immer.', 'Applies only to the backups of this task; the newest always stays.')}
                </small>
              </section>
            ) : null}

            <section className="task-form-section">
              <h3 className="task-form-heading">{L('Zeitplan', 'Schedule')}</h3>
              <div className="task-seg task-seg-4" role="radiogroup" aria-label={L('Zeitplan', 'Schedule')}>
                {[['once', L('Einmalig', 'Once')], ['daily', L('Täglich', 'Daily')], ['weekly', L('Wöchentlich', 'Weekly')], ['monthly', L('Monatlich', 'Monthly')]].map(([key, label]) => (
                  <button key={key} type="button" role="radio" aria-checked={form.scheduleType === key} className={form.scheduleType === key ? 'active' : ''} onClick={() => setForm((current) => ({ ...current, scheduleType: key, day: key === 'monthly' ? Math.min(Number(current.day) || 1, 28) : (key === 'weekly' ? Math.min(Number(current.day) || 7, 7) : current.day) }))}><span>{label}</span></button>
                ))}
              </div>
              {form.scheduleType === 'weekly' ? (
                <div className="task-field">
                  <span className="task-form-label">{L('Wochentag', 'Weekday')}</span>
                  <div className="task-weekdays" role="radiogroup" aria-label={L('Wochentag', 'Weekday')}>
                    {weekdays.map((label, index) => (
                      <button key={label} type="button" role="radio" aria-checked={Number(form.day) === index + 1} className={Number(form.day) === index + 1 ? 'active' : ''} onClick={() => setField('day', index + 1)}>{label}</button>
                    ))}
                  </div>
                </div>
              ) : null}
              <div className="svc-flat-grid task-schedule-grid">
                {form.scheduleType === 'once' ? <label><span>{L('Datum', 'Date')}</span><input type="date" value={form.date} onChange={(event) => setField('date', event.target.value)} required /></label> : null}
                {form.scheduleType === 'monthly' ? (
                  <label><span>{L('Tag im Monat', 'Day of month')}</span>
                    <PortalSelect value={String(form.day)} onChange={(event) => setField('day', Number(event.target.value))}>
                      {Array.from({ length: 28 }, (_, index) => <option key={index + 1} value={index + 1}>{`${index + 1}.`}</option>)}
                    </PortalSelect>
                  </label>
                ) : null}
                <label><span>{L('Uhrzeit', 'Time')}</span><TimePicker value={form.time} onChange={(event) => setField('time', event.target.value)} required aria-label={L('Uhrzeit', 'Time')} /></label>
              </div>
              <div className="task-next-run">
                <ClockIcon size={16} />
                <span>
                  {nextRunPreview(form)
                    ? <>{L('Nächster Lauf', 'Next run')} <strong>{formatNextRun(nextRunPreview(form), de)}</strong></>
                    : <>{L('Der Zeitpunkt liegt in der Vergangenheit.', 'This time is in the past.')}</>}
                </span>
                <small>{TZ}</small>
              </div>
            </section>

            <section className="task-form-section task-form-options">
              {form.action === 'updates' ? (
                <div className="task-option">
                  <div><strong>{L('Neu starten, wenn nötig', 'Restart if required')}</strong><span>{L('Startet die Maschine nach den Updates neu, wenn das System es verlangt.', 'Restarts the machine after the updates when the system requires it.')}</span></div>
                  <button type="button" className={`toggle-clean ${form.rebootAfter ? 'active' : ''}`} onClick={() => setField('rebootAfter', !form.rebootAfter)} aria-pressed={form.rebootAfter} aria-label={L('Neu starten, wenn nötig', 'Restart if required')}><span /></button>
                </div>
              ) : null}
              <div className="task-option">
                <div><strong>{L('Aktiv', 'Active')}</strong><span>{L('Pausierte Aufgaben laufen nicht nach Zeitplan, lassen sich aber von Hand starten.', 'Paused tasks do not run on schedule but can still be started by hand.')}</span></div>
                <button type="button" className={`toggle-clean ${form.enabled ? 'active' : ''}`} onClick={() => setField('enabled', !form.enabled)} aria-pressed={form.enabled} aria-label={L('Aktiv', 'Active')}><span /></button>
              </div>
            </section>

            <div className="svc-panel-actions">
              <button type="button" className="btn-secondary" onClick={() => setForm(null)}>{L('Abbrechen', 'Cancel')}</button>
              <button type="submit" className="btn-primary" disabled={saving || !form.resourceId}>{saving ? L('Speichern…', 'Saving…') : L('Speichern', 'Save')}</button>
            </div>
          </form>
        </Modal>
      ) : null}

      {history ? (
        <Modal title={`${L('Verlauf', 'History')}: ${history.task.name}`} onClose={() => setHistory(null)} className="task-history-modal">
          {history.error ? <InlineNotice tone="danger" persistent>{history.error}</InlineNotice> : null}
          {history.loading ? <div className="page-state-clean compact-state">{L('Wird geladen…', 'Loading…')}</div> : null}
          {!history.loading && !history.runs.length ? <EmptyState title={L('Noch keine Läufe', 'No runs yet')} text={L('Starte die Aufgabe oder warte auf den Zeitplan.', 'Start the task or wait for the schedule.')} /> : null}
          {history.runs.length ? (
            <div className="task-history">
              <div className="task-history-list" role="list">
                {history.runs.map((item) => (
                  <button key={item.id} type="button" role="listitem" className={`task-history-item ${history.open?.id === item.id ? 'active' : ''}`} onClick={() => openRun(history.task, null, item.id)}>
                    <strong>{formatDateTime(item.startedAt || item.createdAt, de)}</strong>
                    <span className={`task-run-status is-${item.status}`}>{runStatusLabel(item.status)}</span>
                    <small>{[item.trigger === 'manual' ? L('Von Hand', 'Manual') : L('Zeitplan', 'Schedule'), methodLabel(item.method)].filter(Boolean).join(' · ')}</small>
                  </button>
                ))}
              </div>
              <LogOutput className="task-output" copyText={history.open?.output || ''}>{history.open ? (history.open.output || (['queued', 'running'].includes(history.open.status) ? L('Läuft…', 'Running…') : L('Keine Ausgabe.', 'No output.'))) : ''}</LogOutput>
            </div>
          ) : null}
          <div className="svc-panel-actions">
            <button type="button" className="btn-secondary" onClick={() => setHistory(null)}>{L('Schließen', 'Close')}</button>
          </div>
        </Modal>
      ) : null}

      {confirmDelete ? (
        <Modal title={L('Aufgabe löschen', 'Delete task')} onClose={() => setConfirmDelete(null)} className="task-delete-modal">
          <p>{L(`„${confirmDelete.name}“ und ihr Verlauf werden gelöscht.`, `"${confirmDelete.name}" and its history will be deleted.`)}</p>
          <div className="svc-panel-actions">
            <button type="button" className="btn-secondary" onClick={() => setConfirmDelete(null)}>{L('Abbrechen', 'Cancel')}</button>
            <button type="button" className="btn-danger" onClick={removeTask}>{L('Löschen', 'Delete')}</button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
