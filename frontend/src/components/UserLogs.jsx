import React, { useEffect, useMemo, useState } from 'react';
import { InstallLogView } from './InstallLog';
import { userApi, getErrorMessage } from '../services/api';
import { EmptyState, InlineNotice, SectionCard } from './UiBits';
import Modal from './Modal';
import PortalSelect from './PortalSelect';
import { useChapterPicker } from './chapterFrame.js';
import { SearchIcon } from './Icons';
import LogOutput from './LogOutput';
import { readStoredLanguage } from './LanguageSwitch';

export function formatDate(value, language = 'en') {
  if (!value) return '—';
  const date = typeof value === 'number' ? new Date(value * 1000) : new Date(String(value).replace(' ', 'T') + (String(value).includes('T') ? '' : 'Z'));
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(language === 'de' ? 'de-DE' : 'en-GB', {
    dateStyle: 'medium', timeStyle: 'short'
  }).format(date);
}

export function splitTime(value, language = 'en') {
  if (!value) return { time: '—', date: '' };
  const date = typeof value === 'number' ? new Date(value * 1000) : new Date(String(value).replace(' ', 'T') + (String(value).includes('T') ? '' : 'Z'));
  if (Number.isNaN(date.getTime())) return { time: '—', date: '' };
  const locale = language === 'de' ? 'de-DE' : 'en-GB';
  return {
    time: date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    date: date.toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: 'numeric' })
  };
}

// 1.5.119: Proxmox puts the whole error text into exitstatus ("CT is locked (snapshot-delete)"). The list only
// shows a short state; the text is shown when the entry is opened.
export function taskResult(task) {
  const raw = String(task?.exitstatus || task?.status || '').trim();
  const normalized = raw.toLowerCase();
  if (normalized === 'ok' || normalized === 'success') return { state: 'ok', message: '' };
  if (!task?.endtime && (!raw || normalized === 'running' || normalized === 'active')) return { state: 'running', message: '' };
  if (normalized.startsWith('warnings')) return { state: 'warning', message: raw };
  if (!raw || normalized === 'stopped') return { state: 'done', message: '' };
  return { state: 'error', message: raw };
}

function taskTone(task) {
  const { state } = taskResult(task);
  if (state === 'ok') return 'info';
  if (state === 'error') return 'danger';
  return 'neutral';
}

const PAGE_SIZE = 50;

// 1.4.142: console sessions (noVNC, xterm.js, SPICE) are kept apart from the other log entries.
// 1.4.149: portal-rdp / portal-ssh are RDP and SSH sessions through the portal (from the audit log).
const CONSOLE_TYPES = new Set(['vncproxy', 'vncshell', 'spiceshell', 'spiceproxy', 'termproxy', 'vncwebsocket', 'portal-rdp', 'portal-ssh', 'portal-console']);
export function isConsoleTask(task) {
  return CONSOLE_TYPES.has(String(task?.type || '').toLowerCase());
}

// 1.5.153: German names; callers with another language get the English ones as before
const TASK_LABELS_DE = {
  qmstart: 'VM starten', qmstop: 'VM stoppen', qmshutdown: 'VM herunterfahren', qmreboot: 'VM neu starten',
  vzstart: 'Container starten', vzstop: 'Container stoppen', vzshutdown: 'Container herunterfahren', vzreboot: 'Container neu starten',
  qmcreate: 'VM erstellen', vzcreate: 'Container erstellen', qmclone: 'VM klonen', vzclone: 'Container klonen', vzdump: 'Backup',
  qmigrate: 'VM verschieben', vzmigrate: 'Container verschieben', qmrestore: 'VM wiederherstellen', vzrestore: 'Container wiederherstellen',
  vzsnapshot: 'Snapshot', qmsnapshot: 'Snapshot', vzdelsnapshot: 'Snapshot löschen', qmdelsnapshot: 'Snapshot löschen', vzrollback: 'Snapshot wiederherstellen', qmrollback: 'Snapshot wiederherstellen',
  vncproxy: 'Konsolensitzung', vncshell: 'Konsolensitzung', spiceshell: 'Konsolensitzung', spiceproxy: 'Konsolensitzung', termproxy: 'Konsolensitzung', vncwebsocket: 'Konsolensitzung',
  'portal-rdp': 'RDP-Sitzung', 'portal-ssh': 'SSH-Sitzung', 'portal-console': 'Konsolensitzung'
};

export function taskLabel(type, language = readStoredLanguage()) {
  const german = language === 'de' ? TASK_LABELS_DE[String(type || '').toLowerCase()] : '';
  if (german) return german;
  const labels = {
    qmstart: 'Start VM', qmstop: 'Stop VM', qmshutdown: 'Shutdown VM', qmreboot: 'Reboot VM',
    vzstart: 'Start container', vzstop: 'Stop container', vzshutdown: 'Shutdown container', vzreboot: 'Reboot container',
    qmcreate: 'Create VM', vzcreate: 'Create container', qmclone: 'Clone VM', vzdump: 'Backup',
    qmigrate: 'Migrate VM', vzmigrate: 'Migrate container', qmrestore: 'Restore VM', vzrestore: 'Restore container',
    vzsnapshot: 'Snapshot', qmsnapshot: 'Snapshot', vzdelsnapshot: 'Delete snapshot', qmdelsnapshot: 'Delete snapshot', vzrollback: 'Restore snapshot', qmrollback: 'Restore snapshot',
    vncproxy: 'Console session', vncshell: 'Console session', spiceshell: 'Console session', spiceproxy: 'Console session', termproxy: 'Console session', vncwebsocket: 'Console session',
    'portal-rdp': 'RDP session', 'portal-ssh': 'SSH session', 'portal-console': 'Console session'
  };
  return labels[String(type || '').toLowerCase()] || String(type || 'Task');
}


export function TaskStatus({ task, language = 'en' }) {
  const de = language === 'de';
  const { state } = taskResult(task);
  const tone = { ok: 'success', running: 'neutral', warning: 'warning', error: 'danger', done: 'neutral' }[state];
  const label = {
    ok: 'OK', running: de ? 'Läuft' : 'Running', warning: de ? 'Warnungen' : 'Warnings', error: de ? 'Fehler' : 'Error', done: de ? 'Fertig' : 'Finished'
  }[state];
  return <span className={`status-badge ${tone}`}>{label}</span>;
}

export default function UserLogs({ resources = [], language = 'en' }) {
  const de = language === 'de';
  const [resourceId, setResourceId] = useState(resources[0]?.id ? String(resources[0].id) : '');
  const [tasks, setTasks] = useState([]);
  const [assignedAt, setAssignedAt] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selectedTask, setSelectedTask] = useState(null);
  const [logLines, setLogLines] = useState([]);
  const [logLoading, setLogLoading] = useState(false);
  const [logError, setLogError] = useState('');
  const [search, setSearch] = useState('');
  const [kind, setKind] = useState('tasks');
  // 1.4.184: installation log of a self-created server (like the desktop Logs app)
  const [installJob, setInstallJob] = useState(null);
  useEffect(() => {
    setInstallJob(null);
    if (!resourceId || !userApi.getProvisioningLog) return undefined;
    let active = true;
    userApi.getProvisioningLog(resourceId).then((response) => { if (active) setInstallJob(response.data?.job || null); }).catch(() => {});
    return () => { active = false; };
  }, [resourceId]);
  useEffect(() => { if (kind === 'install' && !installJob) setKind('tasks'); }, [kind, installJob]);
  const [page, setPage] = useState(1);
  // 1.5.156: inside a window with its own side menu the server list stands in the side menu
  const picked = useChapterPicker({ label: de ? 'Server und Apps' : 'Servers and apps', items: resources.map((item) => ({ id: item.id, label: item.name, hint: item.appStoreApp ? 'App' : (item.clusterName || ''), status: String(item.status || '').toLowerCase() === 'running' ? 'on' : 'off' })), value: resourceId, onChange: (id) => { if (id) { setResourceId(String(id)); setPage(1); } } });

  useEffect(() => {
  if (!resources.length) {
      setResourceId('');
      return;
    }
    if (!resources.some((item) => String(item.id) === String(resourceId))) {
      setResourceId(String(resources[0].id));
    }
  }, [resources, resourceId]);

  const selectedResource = useMemo(
    () => resources.find((item) => String(item.id) === String(resourceId)) || null,
    [resources, resourceId]
  );

  useEffect(() => {
    if (!resourceId) {
      setTasks([]);
      return;
    }
    let active = true;
    setLoading(true);
    setError('');
    setSelectedTask(null);
    setLogLines([]);
    userApi.getTasks(resourceId, 5000)
      .then((response) => {
        if (!active) return;
        setTasks(response.data?.tasks || []);
        setAssignedAt(response.data?.assignedAt || response.data?.resourceCreatedAt || '');
      })
      .catch((err) => { if (active) setError(getErrorMessage(err, de ? 'Logs konnten nicht geladen werden.' : 'Logs could not be loaded.')); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [resourceId, de]);

  const openLog = async (task) => {
    if (!resourceId || !task?.upid) return;
    setSelectedTask(task);
    setLogLoading(true);
    setLogError('');
    setLogLines([]);
    try {
      const response = await userApi.getTaskLog(resourceId, task.upid);
      setLogLines(response.data?.log || []);
    } catch (err) {
      setLogError(getErrorMessage(err, de ? 'Log konnte nicht geladen werden.' : 'Log could not be loaded.'));
    } finally {
      setLogLoading(false);
    }
  };

  if (!resources.length) {
    return <EmptyState title={de ? 'Keine Server oder Apps' : 'No servers or apps'} text={de ? 'Dir sind aktuell keine Server oder Apps zugewiesen.' : 'No servers or apps are currently assigned to you.'} />;
  }

  const query = search.trim().toLowerCase();
  const consoleCount = tasks.filter(isConsoleTask).length;
  const ofKind = tasks.filter((task) => (kind === 'console' ? isConsoleTask(task) : !isConsoleTask(task)));
  const filtered = query
    ? ofKind.filter((task) => `${taskLabel(task.type)} ${task.user || ''} ${task.node || ''} ${task.exitstatus || task.status || ''}`.toLowerCase().includes(query))
    : ofKind;
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, pages);
  const visible = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  return (
    <div className="settings-layout-clean user-logs-v2">
      <SectionCard
        title="Filter"
        subtitle={de ? 'Logs sind ab Erstellung bzw. Zuweisung des Servers oder der App verfügbar.' : 'Logs are available from the creation or assignment of the server or app.'}
        className="audit-filter-section"
      >
        {/* 1.4.57: search first, filter to the right (same as every list). */}
        <div className="app-store-toolbar app-store-admin-toolbar user-logs-toolbar">
          <label className="app-store-search">
            <SearchIcon size={16} />
            <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder={de ? 'Logs durchsuchen…' : 'Search logs…'} />
          </label>
          <PortalSelect id="user-log-kind" className="user-logs-kind-select" value={kind} onChange={(event) => { setKind(event.target.value); setPage(1); }}>
            <option value="tasks">{de ? 'Aktivitäten' : 'Activity'}</option>
            <option value="console">{de ? `Konsolensitzungen (${consoleCount})` : `Console sessions (${consoleCount})`}</option>
            {installJob ? <option value="install">Installation</option> : null}
          </PortalSelect>
          {picked ? null : <PortalSelect id="user-log-service" className="user-logs-service-select" value={resourceId} onChange={(event) => { setResourceId(event.target.value); setPage(1); }}>
            {resources.map((resource) => <option key={resource.id} value={resource.id}>{resource.name} · {resource.appStoreApp ? 'App' : (resource.clusterName || 'Cluster')}</option>)}
          </PortalSelect>}
        </div>
      </SectionCard>

      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}

      {kind === 'install' && installJob ? (
        <SectionCard title="Installation" className="audit-entries-section">
          <div className="mac-app classic-embed"><InstallLogView job={installJob} language={language} /></div>
        </SectionCard>
      ) : (
      <SectionCard
        title={de ? 'Einträge' : 'Entries'}
        subtitle={`${filtered.length} ${de ? 'Einträge' : 'entries'} · ${de ? 'seit' : 'since'} ${formatDate(assignedAt, language)}`}
        className="audit-entries-section"
      >
        {loading ? <div className="page-state-clean compact-state">{de ? 'Logs werden geladen…' : 'Loading logs…'}</div> : null}
        {!loading && !filtered.length ? <EmptyState title={de ? 'Keine Logs vorhanden' : 'No logs available'} text={de ? 'Hierfür gibt es noch keine Einträge.' : 'There are no entries yet.'} /> : null}
        {!loading && visible.length ? (
          <div className="audit-log-v2 app-admin-list" role="list" aria-label="Logs">
            {visible.map((task) => {
              const time = splitTime(task.starttime, language);
              return (
                <button type="button" key={task.upid} className="audit-log-v2-row user-log-v2-row" role="listitem" onClick={() => openLog(task)}>
                  <span className="audit-log-v2-time"><strong>{time.time}</strong><small>{time.date}</small></span>
                  <span className="audit-log-v2-main">
                    <span className={`audit-log-v2-action tone-${taskTone(task)}`}>{taskLabel(task.type)}</span>
                    <span className="audit-log-v2-detail">{task.node ? `${de ? 'Node' : 'Node'} ${task.node}` : (selectedResource?.name || '')}</span>
                  </span>
                  <span className="audit-log-v2-who">
                    <TaskStatus task={task} language={language} />
                    <span className="audit-log-v2-user">{task.user || 'System'}</span>
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}
        {!loading && filtered.length > PAGE_SIZE ? (
          <div className="audit-pagination-clean">
            <button type="button" className="btn-secondary btn-small" disabled={currentPage <= 1} onClick={() => setPage(currentPage - 1)}>{de ? 'Zurück' : 'Previous'}</button>
            <span>{de ? 'Seite' : 'Page'} {currentPage} {de ? 'von' : 'of'} {pages}</span>
            <button type="button" className="btn-secondary btn-small" disabled={currentPage >= pages} onClick={() => setPage(currentPage + 1)}>{de ? 'Weiter' : 'Next'}</button>
          </div>
        ) : null}
      </SectionCard>
      )}

      {selectedTask ? (
        <Modal title={taskLabel(selectedTask.type)} onClose={() => setSelectedTask(null)} className="create-machine-modal user-log-modal">
          <p className="user-log-modal-meta">{selectedResource?.name || 'Server'} · {formatDate(selectedTask.starttime, language)}</p>
          {taskResult(selectedTask).message ? <InlineNotice tone={taskResult(selectedTask).state === 'warning' ? 'warning' : 'danger'}>{taskResult(selectedTask).message}</InlineNotice> : null}
          {logError ? <InlineNotice tone="danger">{logError}</InlineNotice> : null}
          {logLoading ? <div className="page-state-clean compact-state">{de ? 'Log wird geladen…' : 'Loading log…'}</div> : null}
          {!logLoading && !logError ? (
            <LogOutput className="user-service-log-output" copyText={logLines.map((line) => line.t).join('\n')}>{logLines.length ? logLines.map((line) => line.t).join('\n') : (de ? 'Keine Log-Ausgabe vorhanden.' : 'No log output available.')}</LogOutput>
          ) : null}
          <div className="form-actions"><button type="button" className="btn-primary" onClick={() => setSelectedTask(null)}>{de ? 'Schließen' : 'Close'}</button></div>
        </Modal>
      ) : null}
    </div>
  );
}
