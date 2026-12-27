import React, { useCallback, useEffect, useRef, useState } from 'react';
import Modal from '../Modal';
import PortalSelect from '../PortalSelect';
import SegmentBar from '../SegmentBar';
import DangerConfirm from '../DangerConfirm';
import TrashButton from '../TrashButton';
import { rowOpen } from '../../utils/rowOpen';
import { Breadcrumb, EmptyState, InlineNotice } from '../UiBits';
import { useFloatingSave } from '../FloatingSave';
import { ConsoleTypeIcon, OpenExternalIcon, RefreshIcon, ServerIcon } from '../Icons';
import { adminApi, userApi, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';

/**
 * 1.5.158: servers outside a cluster ("external servers").
 * They answer over SSH but belong to no Proxmox cluster, so only the SSH console, a stored
 * SSH login and basic information (reachable, host name, system, uptime, CPU, memory, disk)
 * are offered. Power actions, updates, file manager, backups and snapshots need a cluster.
 * In lists and in the console they use the id "ext-<id>".
 */

export const EXTERNAL_PREFIX = 'ext-';
// fired after a server without a cluster was added, changed or removed
export const EXTERNAL_CHANGED = 'upc-external-servers-changed';
export const notifyExternalChanged = () => window.dispatchEvent(new Event(EXTERNAL_CHANGED));
export const isExternalId = (value) => String(value || '').startsWith(EXTERNAL_PREFIX);

const T = (language) => (deText, enText) => (language === 'de' ? deText : enText);

function formatBytes(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let size = n;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit += 1; }
  return `${size >= 100 || unit === 0 ? Math.round(size) : size.toFixed(1)} ${units[unit]}`;
}

function formatUptime(seconds, language) {
  const s = Number(seconds);
  if (!Number.isFinite(s) || s <= 0) return '—';
  const L = T(language);
  const days = Math.floor(s / 86400);
  const hours = Math.floor((s % 86400) / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  if (days) return `${days} ${L(days === 1 ? 'Tag' : 'Tage', days === 1 ? 'day' : 'days')} ${hours} h`;
  if (hours) return `${hours} h ${minutes} min`;
  return `${minutes} min`;
}

function formatWhen(value, language) {
  if (!value) return '';
  const date = new Date(`${String(value).replace(' ', 'T')}${/Z|[+-]\d\d:?\d\d$/.test(String(value)) ? '' : 'Z'}`);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(language === 'de' ? 'de-DE' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' });
}

const pct = (used, total) => {
  const u = Number(used);
  const t = Number(total);
  return Number.isFinite(u) && Number.isFinite(t) && t > 0 ? Math.min(Math.max((u / t) * 100, 0), 100) : null;
};

/** The fields a server card, the table and the search use for a cluster server. */
export function externalAsResource(server, language = 'en') {
  const L = T(language);
  const info = server.info || {};
  return {
    id: `${EXTERNAL_PREFIX}${server.id}`,
    externalId: server.id,
    external: true,
    name: server.name,
    status: server.reachable === false ? 'stopped' : 'running',
    statusLabel: server.reachable === false ? L('Nicht erreichbar', 'Not reachable') : L('Erreichbar', 'Reachable'),
    type: 'external',
    resourceType: 'external',
    containerId: server.host,
    clusterName: L('Kein Cluster', 'No cluster'),
    node: info.hostname || server.host,
    cpu: Number.isFinite(Number(info.cpu)) ? Number(info.cpu) : 0,
    mem: info.memUsed || 0,
    maxmem: info.memTotal || 0,
    operatingSystem: info.os || '',
    publicUrl: server.publicUrl || '',
    adminUrl: server.adminUrl || '',
    capabilities: { canConsole: !!server.login?.username },
    isSelfService: false,
    server
  };
}

/** Servers without a cluster of the signed-in user, refreshed every 30 s. */
export function useExternalServers(active = true) {
  const [servers, setServers] = useState([]);
  const [enabled, setEnabled] = useState(false);
  const load = useCallback(async () => {
    try {
      const response = await userApi.getExternalServers();
      setEnabled(response.data?.enabled !== false);
      const next = response.data?.servers || [];
      setServers((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
    } catch (_) { /* keep the list on a temporary error */ }
  }, []);
  useEffect(() => {
    if (!active) return undefined;
    load();
    const timer = window.setInterval(load, 30000);
    window.addEventListener(EXTERNAL_CHANGED, load);
    return () => { window.clearInterval(timer); window.removeEventListener(EXTERNAL_CHANGED, load); };
  }, [active, load]);
  return { servers, enabled, reload: load, setServers };
}

/* ------------------------------------------------------------------ form fields */

export function emptyExternalForm(extra = {}) {
  return { name: '', host: '', sshPort: '22', publicUrl: '', adminUrl: '', userId: '', groupId: '', username: '', password: '', ...extra };
}

/** Fields of a server without a cluster (inside a svc-flat-grid). */
export function ExternalServerFields({ form, setForm, language = 'en', users = null, groups = null, editing = false, showLogin = true }) {
  const L = T(language);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  return (
    <>
      <label className="span-full"><span>{L('Name', 'Name')}</span><input value={form.name} onChange={set('name')} maxLength={80} placeholder={form.host || L('z. B. Raspberry Pi', 'e.g. Raspberry Pi')} /></label>
      <label><span>{L('Adresse (IP oder Hostname)', 'Address (IP or host name)')}</span><input value={form.host} onChange={set('host')} placeholder="192.168.1.50" autoComplete="off" spellCheck={false} required /></label>
      <label><span>{L('SSH-Port', 'SSH port')}</span><input inputMode="numeric" value={form.sshPort} onChange={(event) => setForm((current) => ({ ...current, sshPort: event.target.value.replace(/[^0-9]/g, '').slice(0, 5) }))} placeholder="22" /></label>
      {showLogin ? (
        <>
          <label><span>{L('SSH-Benutzer', 'SSH user')}</span><input value={form.username} onChange={set('username')} placeholder="root" autoComplete="off" spellCheck={false} /></label>
          <label><span>{L('SSH-Passwort', 'SSH password')}</span><input type="password" value={form.password} onChange={set('password')} autoComplete="new-password" placeholder={editing ? L('Leer lassen = unverändert', 'Leave empty = unchanged') : ''} /></label>
        </>
      ) : null}
      <label><span>{L('Webseite (optional)', 'Website (optional)')}</span><input value={form.publicUrl} onChange={set('publicUrl')} placeholder="https://service.example.com" /></label>
      <label><span>{L('Admin-Seite (optional)', 'Admin page (optional)')}</span><input value={form.adminUrl} onChange={set('adminUrl')} placeholder="https://admin.example.com" /></label>
      {users ? (
        <label><span>{L('Benutzer', 'User')}</span>
          <PortalSelect value={form.userId} onChange={(event) => setForm((current) => ({ ...current, userId: event.target.value, groupId: '' }))}>
            <option value="">{L('Kein Benutzer', 'No user')}</option>
            {users.map((entry) => <option key={entry.id} value={entry.id}>{entry.name || entry.email}</option>)}
          </PortalSelect>
        </label>
      ) : null}
      {groups ? (
        <label><span>{L('Gruppe', 'Group')}</span>
          <PortalSelect value={form.groupId} onChange={(event) => setForm((current) => ({ ...current, groupId: event.target.value, userId: '' }))}>
            <option value="">{L('Keine Gruppe', 'No group')}</option>
            {groups.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </PortalSelect>
        </label>
      ) : null}
    </>
  );
}

export function externalPayload(form, { withAssignment = false } = {}) {
  const payload = {
    name: form.name.trim(),
    host: form.host.trim(),
    sshPort: form.sshPort ? Number(form.sshPort) : 22,
    publicUrl: form.publicUrl.trim(),
    adminUrl: form.adminUrl.trim()
  };
  if (withAssignment) { payload.userId = form.userId || null; payload.groupId = form.groupId || null; }
  if (form.username.trim()) { payload.username = form.username.trim(); payload.password = form.password; }
  return payload;
}

/** Hint which parts are missing without a cluster, once per form. */
export function ExternalServerHint({ language = 'en' }) {
  const L = T(language);
  return (
    <p className="hint-text">
      {L(
        'Für Server außerhalb eines Clusters, die das Portal per SSH erreicht. Es gibt Konsole, SSH-Login und Basisinfos; Updates, Dateimanager, Backups und Energie-Aktionen brauchen einen Cluster.',
        'For servers outside a cluster that the portal reaches over SSH. You get the console, an SSH login and basic information; updates, file manager, backups and power actions need a cluster.'
      )}
    </p>
  );
}

/** Add or edit dialog of the administration ("Share with friends" with user and group). */
export function ExternalServerModal({ language = 'en', server = null, initial = null, users = null, groups = null, onClose, onSaved }) {
  const L = T(language);
  const editing = !!server;
  const [form, setForm] = useState(() => emptyExternalForm(server ? {
    name: server.name || '', host: server.host || '', sshPort: String(server.sshPort || 22), publicUrl: server.publicUrl || '', adminUrl: server.adminUrl || '',
    userId: server.userId ? String(server.userId) : '', groupId: server.groupId ? String(server.groupId) : '', username: server.login?.shared || ''
  } : (initial || {})));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const submit = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = externalPayload(form, { withAssignment: !!(users || groups) });
      const response = editing ? await adminApi.updateExternalServer(server.id, payload) : await adminApi.createExternalServer(payload);
      onSaved?.(response.data?.server);
    } catch (err) {
      setError(getErrorMessage(err, L('Der Server konnte nicht gespeichert werden.', 'The server could not be saved.')));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal title={editing ? L('Server ohne Cluster bearbeiten', 'Edit server without cluster') : L('Server ohne Cluster hinzufügen', 'Add server without cluster')} onClose={onClose} className="task-modal add-server-modal external-server-modal" disableBackdropClose>
      <form className="svc-flat-form task-form" onSubmit={submit}>
        <ExternalServerHint language={language} />
        {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
        <div className="svc-flat-grid">
          <ExternalServerFields form={form} setForm={setForm} language={language} users={users} groups={groups} editing={editing} />
        </div>
        <div className="svc-panel-actions">
          <button type="button" className="btn-secondary" onClick={onClose}>{L('Abbrechen', 'Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving || !form.host.trim()}>{saving ? L('Wird gespeichert…', 'Saving…') : editing ? L('Speichern', 'Save') : L('Hinzufügen', 'Add')}</button>
        </div>
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------ admin list */

/** Admin › Server: second list with the servers without a cluster. */
export function AdminExternalServers({ language = 'en', users = [], groups = [], personal = false, createRequest = null, onCreateHandled, onOpenConsole }) {
  const L = T(language);
  const [servers, setServers] = useState([]);
  const [enabled, setEnabled] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [editor, setEditor] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(async () => {
    try {
      const response = await adminApi.getExternalServers();
      setEnabled(response.data?.enabled !== false);
      setServers(response.data?.servers || []);
    } catch (err) {
      setError(getErrorMessage(err, L('Die Server ohne Cluster konnten nicht geladen werden.', 'The servers without a cluster could not be loaded.')));
    } finally {
      setLoaded(true);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!createRequest) return;
    setEditor({ mode: 'create', initial: createRequest });
    onCreateHandled?.();
  }, [createRequest]); // eslint-disable-line react-hooks/exhaustive-deps

  const remove = async () => {
    setBusy(true);
    try {
      await adminApi.deleteExternalServer(deleting.id);
      setDeleting(null);
      await load();
      notifyExternalChanged();
    } catch (err) {
      setError(getErrorMessage(err, L('Der Server konnte nicht gelöscht werden.', 'The server could not be deleted.')));
    } finally {
      setBusy(false);
    }
  };

  if (!enabled) return null;
  const userList = personal ? null : users.filter((entry) => entry.role === 'user' || entry.role === 'admin');
  const groupList = personal ? null : groups;
  return (
    <>
      {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
      {loaded && servers.length ? (
        <div className="admin-service-list external-server-admin-list">
          {servers.map((server) => {
            const owner = server.userName || server.groupName || (personal ? '' : L('Nicht zugewiesen', 'Not assigned'));
            return (
              <React.Fragment key={server.id}>
                <article className="admin-service-list-item is-row-link" onClick={rowOpen(() => setEditor({ mode: 'edit', server }))}>
                  <div className="admin-service-list-identity has-logo">
                    <div className="service-tile-icon admin-service-list-logo"><ServerIcon size={18} /></div>
                    <div className="admin-service-list-identity-text">
                      <div className="admin-service-list-title">
                        <strong title={server.name}>{server.name}</strong>
                        <span className={`status-badge ${server.reachable === false ? 'danger' : 'success'}`}>{server.reachable === false ? L('Nicht erreichbar', 'Not reachable') : L('Erreichbar', 'Reachable')}</span>
                        <span className="status-badge neutral service-external-badge">{L('Extern', 'External')}</span>
                      </div>
                      <span className="mono">{`${server.host}:${server.sshPort}`}</span>
                    </div>
                  </div>
                  <div className="admin-service-list-metrics">
                    <div><span>CPU</span><strong>{server.info?.cores || '—'}</strong></div>
                    <div><span>RAM</span><strong>{formatBytes(server.info?.memTotal)}</strong></div>
                    <div><span>{L('Speicher', 'Storage')}</span><strong>{formatBytes(server.info?.diskTotal)}</strong></div>
                  </div>
                  <div className="admin-service-list-assignment">
                    <div><span>Cluster</span><strong>{L('Kein Cluster', 'No cluster')}</strong></div>
                    {personal ? <div><span>{L('System', 'System')}</span><strong title={server.info?.os || ''}>{server.info?.os || '—'}</strong></div> : <div><span>{L('Besitzer', 'Owner')}</span><strong title={owner}>{owner}</strong></div>}
                    <small>{server.login?.shared ? L(`SSH-Login: ${server.login.shared}`, `SSH login: ${server.login.shared}`) : L('Kein SSH-Login', 'No SSH login')}</small>
                  </div>
                  <div className="admin-service-list-action">
                    {server.login?.username && onOpenConsole ? <button type="button" className="btn-secondary btn-small" onClick={() => onOpenConsole(`${EXTERNAL_PREFIX}${server.id}`)}>{L('Konsole', 'Console')}</button> : null}
                    <button type="button" className="btn-secondary btn-small" onClick={() => setEditor({ mode: 'edit', server })}>{L('Bearbeiten', 'Edit')}</button>
                    <TrashButton small label={L('Löschen', 'Delete')} onClick={() => setDeleting(server)} />
                  </div>
                </article>
                {deleting?.id === server.id ? (
                  <DangerConfirm
                    language={language}
                    title={L(`${server.name} aus dem Portal entfernen?`, `Remove ${server.name} from the portal?`)}
                    text={L('Nur der Eintrag und der gespeicherte SSH-Login werden gelöscht, der Server selbst bleibt unverändert.', 'Only the entry and the stored SSH login are deleted, the server itself stays unchanged.')}
                    confirmLabel={L('Entfernen', 'Remove')}
                    busy={busy}
                    onCancel={() => setDeleting(null)}
                    onConfirm={remove}
                  />
                ) : null}
              </React.Fragment>
            );
          })}
        </div>
      ) : null}
      {editor ? (
        <ExternalServerModal
          language={language}
          server={editor.mode === 'edit' ? editor.server : null}
          initial={editor.mode === 'create' ? editor.initial : null}
          users={userList}
          groups={groupList}
          onClose={() => setEditor(null)}
          onSaved={() => { setEditor(null); load(); notifyExternalChanged(); }}
        />
      ) : null}
    </>
  );
}

/* ------------------------------------------------------------------ details */

/** Detail page of a server without a cluster in the user view. */
export function ExternalServerDetail({ server: initialServer, language = 'en', onBack, onConsole, onChanged, onDeleted }) {
  const L = T(language);
  const personal = useAuth().user?.portalMode === 'personal';
  const [server, setServer] = useState(initialServer);
  const [tab, setTab] = useState('overview');
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState(null);
  const firstLoad = useRef(true);
  useEffect(() => { setServer(initialServer); }, [initialServer]);
  const update = (next) => { if (next) { setServer(next); onChanged?.(next); } };

  const refresh = useCallback(async ({ quiet = false } = {}) => {
    setRefreshing(true);
    if (!quiet) setNotice(null);
    try {
      const response = await userApi.refreshExternalServer(server.id);
      update(response.data?.server);
      const result = response.data?.result || {};
      if (!quiet && !result.ok) {
        const text = {
          offline: L('Der Server antwortet nicht auf dem SSH-Port.', 'The server does not answer on the SSH port.'),
          login: L('Ohne SSH-Login gibt es nur die Erreichbarkeit. Hinterlege den Login im Reiter SSH-Login.', 'Without an SSH login there is only the reachability. Add the login in the SSH login tab.'),
          auth: L('Der SSH-Login wurde abgelehnt. Prüfe Benutzer und Passwort.', 'The SSH login was refused. Check user and password.'),
          ssh: L('Die SSH-Verbindung ist fehlgeschlagen.', 'The SSH connection failed.')
        }[result.reason] || L('Die Infos konnten nicht gelesen werden.', 'The information could not be read.');
        setNotice({ tone: 'danger', text });
      }
    } catch (err) {
      if (!quiet) setNotice({ tone: 'danger', text: getErrorMessage(err, L('Die Infos konnten nicht gelesen werden.', 'The information could not be read.')) });
    } finally {
      setRefreshing(false);
    }
  }, [server.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fresh values when the page opens (the list keeps them up to five minutes).
  useEffect(() => {
    if (!firstLoad.current) return;
    firstLoad.current = false;
    if (server.login?.username) refresh({ quiet: true });
  }, [refresh, server.login?.username]);

  const info = server.info || {};
  const reachable = server.reachable !== false;
  const canConsole = !!server.login?.username;
  const memUse = pct(info.memUsed, info.memTotal);
  const diskUse = pct(info.diskUsed, info.diskTotal);
  const cpuUse = Number.isFinite(Number(info.cpu)) && info.cpu !== null ? Number(info.cpu) * 100 : null;
  const tone = (value) => (value === null ? '' : value >= 90 ? 'is-high' : value >= 70 ? 'is-mid' : '');
  const readouts = [
    { key: 'cpu', label: 'CPU', value: info.cores ? `${info.cores} ${L(info.cores === 1 ? 'Kern' : 'Kerne', info.cores === 1 ? 'core' : 'cores')}` : '—', usage: cpuUse },
    { key: 'mem', label: 'RAM', value: info.memTotal ? `${formatBytes(info.memUsed)} / ${formatBytes(info.memTotal)}` : '—', usage: memUse },
    { key: 'disk', label: L('Festplatte /', 'Disk /'), value: info.diskTotal ? `${formatBytes(info.diskUsed)} / ${formatBytes(info.diskTotal)}` : '—', usage: diskUse },
    { key: 'uptime', label: L('Laufzeit', 'Uptime'), value: formatUptime(info.uptime, language), usage: null }
  ];
  const details = [
    [L('Adresse', 'Address'), `${server.host}:${server.sshPort}`],
    ['Status', reachable ? L('Erreichbar', 'Reachable') : L('Nicht erreichbar', 'Not reachable')],
    [L('Antwortzeit', 'Response time'), server.latencyMs !== null && server.latencyMs !== undefined ? `${server.latencyMs} ms` : '—'],
    [L('Hostname', 'Host name'), info.hostname || '—'],
    [L('Betriebssystem', 'Operating system'), info.os || '—'],
    ['Kernel', [info.kernel, info.arch].filter(Boolean).join(' · ') || '—'],
    [L('Last (1, 5, 15 min)', 'Load (1, 5, 15 min)'), info.load ? info.load.split(' ').join(', ') : '—'],
    [L('IP-Adressen', 'IP addresses'), (info.addresses || []).join(', ') || '—'],
    ['Cluster', L('Kein Cluster', 'No cluster')],
    [L('Zuletzt gelesen', 'Last read'), formatWhen(server.infoAt, language) || '—']
  ];
  const tabs = [
    { id: 'overview', label: L('Übersicht', 'Overview') },
    { id: 'login', label: L('SSH-Login', 'SSH login') },
    server.canManage ? { id: 'settings', label: L('Einstellungen', 'Settings') } : null,
    server.canManage ? { id: 'danger', label: L('Entfernen', 'Remove'), danger: true } : null
  ].filter(Boolean);
  const current = tabs.some((item) => item.id === tab) ? tab : 'overview';

  return (
    <div className="service-detail-page svd external-server-detail">
      <Breadcrumb parent={L('Server', 'Servers')} current={server.name} onBack={onBack} />
      <header className="svd-hero">
        <div className="svd-hero-id">
          <div className={`svd-emblem ${reachable ? 'on' : 'off'}`}>
            <div className="service-tile-icon svd-emblem-logo"><ServerIcon size={34} /></div>
          </div>
          <div className="svd-hero-text">
            <span className="svd-kicker">{L('Server ohne Cluster', 'Server without cluster')}</span>
            <h2>{server.name}</h2>
            <div className="svd-hero-meta">
              <span className={`svd-state ${reachable ? 'on' : 'off'}`}><i aria-hidden="true" />{reachable ? L('Erreichbar', 'Reachable') : L('Nicht erreichbar', 'Not reachable')}{reachable && info.uptime ? <em>{formatUptime(info.uptime, language)}</em> : null}</span>
              <span className="svd-ip upc-copy" data-copy-text={server.host}><span>{server.host}</span></span>
              {info.os ? <span className="svd-meta-item">{info.os}</span> : null}
            </div>
          </div>
        </div>
        <div className="svd-hero-actions">
          <div className="svd-tools">
            <button type="button" className="btn-secondary" disabled={refreshing} onClick={() => refresh()}><RefreshIcon size={15} />{refreshing ? L('Wird gelesen…', 'Reading…') : L('Aktualisieren', 'Refresh')}</button>
            {server.adminUrl ? <a className="btn-secondary" href={server.adminUrl} target="_blank" rel="noreferrer"><OpenExternalIcon size={15} />Admin</a> : null}
            {canConsole ? <button type="button" className={server.publicUrl ? 'btn-secondary' : 'btn-primary'} onClick={() => onConsole(`${EXTERNAL_PREFIX}${server.id}`)}><ConsoleTypeIcon resource={{ type: 'external' }} size={16} />{L('Konsole', 'Console')}</button> : null}
            {server.publicUrl ? <a className="btn-primary" href={server.publicUrl} target="_blank" rel="noreferrer"><OpenExternalIcon size={15} />{L('Öffnen', 'Open')}</a> : null}
          </div>
        </div>
      </header>

      {notice ? <InlineNotice tone={notice.tone} persistent={notice.tone === 'danger'}>{notice.text}</InlineNotice> : null}

      <div className="svd-body">
        <aside className="svd-rail">
          <nav className="svd-nav" role="tablist" aria-orientation="vertical" aria-label={L('Bereiche', 'Sections')}>
            {tabs.map((item, index) => (
              <button key={item.id} type="button" role="tab" aria-selected={current === item.id} className={`${current === item.id ? 'active' : ''} ${item.danger ? 'is-danger' : ''}`} onClick={() => setTab(item.id)}>
                <span className="svd-nav-num">{String(index + 1).padStart(2, '0')}</span>
                <span className="svd-nav-label">{item.label}</span>
              </button>
            ))}
          </nav>
          <dl className="svd-facts">
            <div><dt>Cluster</dt><dd>{L('Kein Cluster', 'No cluster')}</dd></div>
            <div><dt>{L('SSH-Port', 'SSH port')}</dt><dd>{server.sshPort}</dd></div>
            <div><dt>{L('SSH-Login', 'SSH login')}</dt><dd>{server.login?.username || '—'}</dd></div>
            {!personal && (server.groupName || server.userName) ? <div><dt>{L('Zugewiesen', 'Assigned')}</dt><dd>{server.groupName || server.userName}</dd></div> : null}
          </dl>
        </aside>

        <div className="svd-main">
          {current === 'overview' ? (
            <>
              <section className="svd-readouts" aria-label={L('Auslastung', 'Usage')}>
                {readouts.map((item) => (
                  <div key={item.key} className={`svd-readout ${tone(item.usage)}`}>
                    <span className="svd-label">{item.label}</span>
                    <strong>{item.value}</strong>
                    {item.usage !== null ? (
                      <>
                        <SegmentBar value={item.usage} className="svd-segments" />
                        <em>{Math.round(item.usage)} % {L('belegt', 'in use')}</em>
                      </>
                    ) : <em>{item.key === 'uptime' && info.uptime ? L('seit dem letzten Start', 'since the last start') : (canConsole ? '—' : L('braucht einen SSH-Login', 'needs an SSH login'))}</em>}
                  </div>
                ))}
              </section>
              <section className="svd-section">
                <div className="svd-section-head"><h3>{L('Details', 'Details')}</h3><span>{L('Per SSH gelesen, ohne Proxmox.', 'Read over SSH, without Proxmox.')}</span></div>
                <dl className="svd-spec">
                  {details.map(([label, value]) => (
                    <div key={label}><dt>{label}</dt><dd>{label === 'Status' ? <span className={`svd-state ${reachable ? 'on' : 'off'}`}><i aria-hidden="true" />{value}</span> : value}</dd></div>
                  ))}
                </dl>
              </section>
              <section className="svd-section">
                <div className="svd-section-head"><h3>{L('Ohne Cluster', 'Without cluster')}</h3><span>{L('Dieser Server gehört zu keinem Proxmox-Cluster. Updates, Dateimanager, Backups, Snapshots und Energie-Aktionen gibt es deshalb hier nicht.', 'This server belongs to no Proxmox cluster. Updates, file manager, backups, snapshots and power actions are therefore not available here.')}</span></div>
              </section>
            </>
          ) : null}
          {current === 'login' ? <ExternalLoginSection server={server} language={language} onSaved={(next) => { update(next); refresh({ quiet: true }); }} /> : null}
          {current === 'settings' && server.canManage ? <ExternalSettingsSection server={server} language={language} onSaved={update} /> : null}
          {current === 'danger' && server.canManage ? <ExternalDangerSection server={server} language={language} onDeleted={onDeleted} /> : null}
        </div>
      </div>
    </div>
  );
}

function ExternalLoginSection({ server, language, onSaved }) {
  const L = T(language);
  const stored = { username: server.login?.username || '', password: '' };
  const [form, setForm] = useState(stored);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [removing, setRemoving] = useState(false);
  useEffect(() => { setForm({ username: server.login?.username || '', password: '' }); }, [server.id, server.login?.username]);
  const save = async () => {
    setError('');
    setNotice('');
    try {
      const response = await userApi.saveExternalServerLogin(server.id, { username: form.username, password: form.password });
      onSaved?.(response.data?.server);
      setForm({ username: form.username.trim(), password: '' });
      setNotice(L('Der SSH-Login ist gespeichert.', 'The SSH login is saved.'));
      return true;
    } catch (err) {
      setError(getErrorMessage(err, L('Der SSH-Login konnte nicht gespeichert werden.', 'The SSH login could not be saved.')));
      return false;
    }
  };
  const floating = useFloatingSave({ value: form, ready: true, key: String(server.id), onSave: save, onReset: setForm });
  const removeOwn = async () => {
    try {
      const response = await userApi.deleteExternalServerLogin(server.id);
      onSaved?.(response.data?.server);
      setRemoving(false);
    } catch (err) {
      setError(getErrorMessage(err, L('Der SSH-Login konnte nicht entfernt werden.', 'The SSH login could not be removed.')));
    }
  };
  const personal = useAuth().user?.portalMode === 'personal';
  const shared = !personal && server.login?.shared && !server.login?.own;
  const canRemove = server.login?.own || (personal && !!server.login?.shared);
  return (
    <section ref={floating.ref} className="svd-section">
      <div className="svd-section-head">
        <h3>{L('SSH-Login', 'SSH login')}</h3>
        <span>{shared
          ? L(`Die Konsole nutzt den Login ${server.login.shared}, den der Administrator hinterlegt hat. Mit einem eigenen Login meldest du dich als dein Benutzer an.`, `The console uses the login ${server.login.shared} stored by the administrator. With an own login you sign in as your own user.`)
          : L('Die Konsole und die Basisinfos melden sich damit an. Das Passwort bleibt im Portal und kommt nie in den Browser.', 'The console and the basic information sign in with it. The password stays in the portal and never reaches the browser.')}</span>
      </div>
      {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
      <form className="svc-flat-form" onSubmit={floating.save}>
        <div className="svc-flat-grid">
          <label><span>{L('Benutzername', 'User name')}</span><input value={form.username} onChange={(event) => setForm((current) => ({ ...current, username: event.target.value }))} placeholder="root" autoComplete="off" spellCheck={false} /></label>
          <label><span>{L('Passwort', 'Password')}</span><input type="password" value={form.password} onChange={(event) => setForm((current) => ({ ...current, password: event.target.value }))} autoComplete="new-password" placeholder={server.login?.username ? L('Leer lassen = unverändert', 'Leave empty = unchanged') : ''} /></label>
        </div>
      </form>
      {canRemove ? (
        removing ? (
          <DangerConfirm language={language} title={L('SSH-Login entfernen?', 'Remove the SSH login?')} text={L('Danach geht die Konsole erst wieder mit einem neuen Login.', 'The console only works again with a new login.')} confirmLabel={L('Entfernen', 'Remove')} onCancel={() => setRemoving(false)} onConfirm={removeOwn} />
        ) : (
          <div className="svc-panel-actions"><button type="button" className="btn-secondary" onClick={() => setRemoving(true)}>{L('Login entfernen', 'Remove login')}</button></div>
        )
      ) : null}
    </section>
  );
}

function ExternalSettingsSection({ server, language, onSaved }) {
  const L = T(language);
  const fromServer = (item) => emptyExternalForm({ name: item.name || '', host: item.host || '', sshPort: String(item.sshPort || 22), publicUrl: item.publicUrl || '', adminUrl: item.adminUrl || '' });
  const [form, setForm] = useState(() => fromServer(server));
  const [error, setError] = useState('');
  useEffect(() => { setForm(fromServer(server)); }, [server.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    setError('');
    try {
      const response = await adminApi.updateExternalServer(server.id, externalPayload(form));
      onSaved?.(response.data?.server);
      return true;
    } catch (err) {
      setError(getErrorMessage(err, L('Die Einstellungen konnten nicht gespeichert werden.', 'The settings could not be saved.')));
      return false;
    }
  };
  const floating = useFloatingSave({ value: form, ready: true, key: String(server.id), onSave: save, onReset: setForm });
  return (
    <section ref={floating.ref} className="svd-section">
      <div className="svd-section-head"><h3>{L('Einstellungen', 'Settings')}</h3><span>{L('Name, Adresse und Links des Servers.', 'Name, address and links of the server.')}</span></div>
      {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
      <form className="svc-flat-form" onSubmit={floating.save}>
        <div className="svc-flat-grid">
          <ExternalServerFields form={form} setForm={setForm} language={language} showLogin={false} />
        </div>
      </form>
    </section>
  );
}

function ExternalDangerSection({ server, language, onDeleted }) {
  const L = T(language);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const remove = async () => {
    setBusy(true);
    setError('');
    try {
      await adminApi.deleteExternalServer(server.id);
      onDeleted?.(server);
    } catch (err) {
      setError(getErrorMessage(err, L('Der Server konnte nicht entfernt werden.', 'The server could not be removed.')));
      setBusy(false);
    }
  };
  return (
    <section className="svd-section svd-danger">
      <div className="svd-section-head"><h3>{L('Aus dem Portal entfernen', 'Remove from the portal')}</h3><span>{L('Nur der Eintrag und der gespeicherte SSH-Login werden gelöscht, der Server selbst bleibt unverändert.', 'Only the entry and the stored SSH login are deleted, the server itself stays unchanged.')}</span></div>
      {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
      {open ? (
        <DangerConfirm language={language} title={L(`${server.name} entfernen?`, `Remove ${server.name}?`)} confirmName={server.name} confirmLabel={L('Entfernen', 'Remove')} busy={busy} onCancel={() => setOpen(false)} onConfirm={remove} />
      ) : (
        <div className="svc-panel-actions"><button type="button" className="btn-danger" onClick={() => setOpen(true)}>{L('Entfernen', 'Remove')}</button></div>
      )}
    </section>
  );
}

export function ExternalEmpty({ language = 'en' }) {
  const L = T(language);
  return <EmptyState title={L('Keine Server ohne Cluster', 'No servers without cluster')} text={L('Füge einen Server hinzu, der per SSH erreichbar ist.', 'Add a server that is reachable over SSH.')} />;
}
