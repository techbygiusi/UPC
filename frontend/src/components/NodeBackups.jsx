import useUrlTab from '../hooks/useUrlTab'; // 1.5.158
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import PillTabs from './PillTabs';
import { adminApi, getErrorMessage, translateMessage } from '../services/api';
import { ChevronDownIcon, ChevronRightIcon, DownloadIcon, FileIcon, FolderIcon, LockIcon, PlayIcon, RefreshIcon, RestoreIcon } from './Icons';
import { EmptyState, InlineNotice, SectionCard, SwitchCard, SwitchCards } from './UiBits';
import PortalSelect from './PortalSelect';
import TimePicker from './TimePicker';
import PageSkeleton from './PageSkeleton';
import LogOutput from './LogOutput';
import Modal from './Modal';
import { useFloatingSave, shakeFloatingSave } from './FloatingSave';
import { defaultClusterId, sortClusters } from '../utils/clusterOrder'; // 1.5.161

// 1.5.158: node backups (beta). Backs up the system disk of the Proxmox nodes themselves to a Backup
// Server and brings single files back. "Only for me": a tab of the backup center of the owner (the five
// views sit in a dropdown on the right). "Share with friends": the administrators' menu item Node backups.
// Only administrators reach the API. NODE_BACKUPS=0 hides everything.

const DAY = 86400;
const VIEWS = ['nodes', 'files', 'schedule', 'restore', 'setup'];
const viewLabel = (key, de) => ({ nodes: 'Nodes', files: de ? 'Dateien' : 'Files', schedule: de ? 'Zeitplan' : 'Schedule', restore: de ? 'Wiederherstellung' : 'Recovery', setup: de ? 'Einrichtung' : 'Setup' }[key]);
const RETENTION = [
  { id: '7d', de: '1 Woche (7 Tage)', en: '1 week (7 days)' },
  { id: '1m', de: '1 Monat (7 Tage und 4 Wochen)', en: '1 month (7 days and 4 weeks)' },
  { id: '3m', de: '3 Monate (7 Tage, 4 Wochen, 3 Monate)', en: '3 months (7 days, 4 weeks, 3 months)' },
  { id: '1y', de: '1 Jahr (7 Tage, 4 Wochen, 12 Monate)', en: '1 year (7 days, 4 weeks, 12 months)' }
];

function formatBytes(value) {
  const bytes = Number(value || 0);
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let index = 0; let current = bytes;
  while (current >= 1024 && index < units.length - 1) { current /= 1024; index += 1; }
  return `${current >= 100 || index === 0 ? Math.round(current) : current.toFixed(1)} ${units[index]}`;
}
function formatDate(seconds, de) {
  if (!seconds) return '';
  return new Date(seconds * 1000).toLocaleString(de ? 'de-DE' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' });
}
function formatAgo(seconds, de) {
  if (!seconds) return de ? 'nie' : 'never';
  const diff = Math.max(0, Date.now() / 1000 - seconds);
  if (diff < 3600) { const m = Math.max(1, Math.round(diff / 60)); return de ? `vor ${m} Min.` : `${m} min ago`; }
  if (diff < DAY) { const h = Math.round(diff / 3600); return de ? `vor ${h} Std.` : `${h} h ago`; }
  const d = Math.round(diff / DAY); return de ? `vor ${d} ${d === 1 ? 'Tag' : 'Tagen'}` : `${d} day${d === 1 ? '' : 's'} ago`;
}

// errors of downloads arrive as a blob
async function errorText(err, fallback) {
  const data = err?.response?.data;
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    try { const parsed = JSON.parse(await data.text()); if (parsed?.message) return translateMessage(parsed.message) || fallback; } catch (_) { /* not JSON */ }
    return fallback;
  }
  return getErrorMessage(err, fallback);
}

function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = name;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

const Badge = ({ tone = '', children }) => <span className={`patch-badge ${tone ? `tone-${tone}` : ''}`.trim()}>{children}</span>;

/* ------------------------------------------------------------------ run window */
function RunModal({ clusterId, runId, de, onClose }) {
  const [run, setRun] = useState(null);
  useEffect(() => {
    let stop = false; let timer = null;
    const poll = async () => {
      try {
        const next = (await adminApi.nodeBackupRunState(clusterId, runId)).data;
        if (stop) return;
        setRun(next);
        if (next.status === 'running') timer = setTimeout(poll, 1500);
      } catch (_) { if (!stop) timer = setTimeout(poll, 3000); }
    };
    poll();
    return () => { stop = true; clearTimeout(timer); };
  }, [clusterId, runId]);
  const status = run?.status || 'running';
  const title = run ? (de ? `${run.node} wird gesichert` : `Backing up ${run.node}`) : (de ? 'Backup' : 'Backup');
  return (
    <Modal title={status === 'running' ? title : (de ? `Backup von ${run.node}` : `Backup of ${run.node}`)} onClose={onClose} className="nb-modal">
      <div className="nb-stack">
        <div className="nb-run-head">
          <div className="patch-row-name">
            <strong>{status === 'running' ? (de ? 'Das Backup läuft' : 'The backup is running') : status === 'failed' ? (de ? 'Fehlgeschlagen' : 'Failed') : (de ? 'Fertig' : 'Done')}</strong>
            <span>{status === 'running' ? (de ? 'Du kannst das Fenster schließen, das Backup läuft weiter.' : 'You can close this window, the backup keeps running.') : (run?.message ? translateMessage(run.message) : (de ? 'Das Backup liegt auf dem Backup Server.' : 'The backup is on the Backup Server.'))}</span>
          </div>
          <Badge tone={status === 'running' ? 'warning' : status === 'failed' ? 'danger' : status === 'warning' ? 'warning' : 'success'}>{status === 'running' ? (de ? 'Läuft' : 'Running') : status === 'failed' ? (de ? 'Fehler' : 'Failed') : status === 'warning' ? (de ? 'Hinweis' : 'Note') : 'OK'}</Badge>
        </div>
        <LogOutput className="bc-log" copyText={run?.log || ''}>{run?.log || (de ? 'Warte auf die Ausgabe des Nodes …' : 'Waiting for the output of the node …')}</LogOutput>
        <div className="form-actions"><button type="button" className="btn-secondary" onClick={onClose}>{status === 'running' ? (de ? 'Im Hintergrund weiter' : 'Continue in the background') : (de ? 'Schließen' : 'Close')}</button></div>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ nodes */
function SnapshotRow({ node, snapshot, de, busy, onBrowse, onTest }) {
  return (
    <div className="bc-row">
      <div className="bc-row-main nb-snap-row">
        <div className="patch-row-name"><strong>{formatDate(snapshot.time, de)}</strong><span>{formatBytes(snapshot.size)}</span></div>
        <div className="patch-row-state">
          {snapshot.encrypted ? <Badge tone="info"><LockIcon size={11} />{de ? 'Verschlüsselt' : 'Encrypted'}</Badge> : <Badge>{de ? 'Unverschlüsselt' : 'Not encrypted'}</Badge>}
          {snapshot.verification === 'ok' ? <Badge tone="success">{de ? 'Geprüft' : 'Verified'}</Badge> : snapshot.verification === 'failed' ? <Badge tone="danger">{de ? 'Prüfung fehlgeschlagen' : 'Verify failed'}</Badge> : null}
        </div>
        <div className="bc-actions">
          <button type="button" className="bc-small-btn" onClick={() => onBrowse(node.node, snapshot.time, 'root')}><FolderIcon size={13} />{de ? 'Durchsuchen' : 'Browse'}</button>
          {snapshot.profile ? <button type="button" className="bc-small-btn" onClick={() => onBrowse(node.node, snapshot.time, 'facts')}><FileIcon size={13} />{de ? 'Steckbrief' : 'Profile'}</button> : null}
          <button type="button" className="bc-small-btn" disabled={busy || !node.supported} onClick={() => onTest(node.node, snapshot.time)}><RestoreIcon size={13} />{de ? 'Test' : 'Test'}</button>
        </div>
      </div>
    </div>
  );
}

function NodeRow({ node, state, de, busy, onRun, onBrowse, onTest, onWatch }) {
  const [open, setOpen] = useState(false);
  const latest = node.snapshots[0];
  const count = node.snapshots.length;
  const ready = state.config.pbsServerId && state.config.datastore && state.config.hasSecret;
  const info = node.gone ? (de ? 'nicht mehr im Cluster' : 'no longer in the cluster')
    : [node.online ? 'online' : 'offline', node.tikVersion ? `Tik ${node.tikVersion}` : (de ? 'kein Tik' : 'no Tik')].join(' · ');
  return (
    <div className="bc-row">
      <div className="bc-row-main bc-guest-row">
        <button type="button" className="patch-row-toggle" onClick={() => setOpen((value) => !value)} aria-expanded={open} aria-label="Details">{open ? <ChevronDownIcon size={16} /> : <ChevronRightIcon size={16} />}</button>
        <div className="patch-row-name"><strong>{node.node}</strong><span>{info}</span>
          <span className={`bc-guest-brief ${node.stale ? 'is-warning' : ''}`}>{latest ? `${count} ${count === 1 ? (de ? 'Backup' : 'backup') : (de ? 'Backups' : 'backups')}, ${formatAgo(latest.time, de)}` : (de ? 'Kein Backup' : 'No backup')}</span>
        </div>
        <div className="patch-row-state">
          <Badge tone={count ? '' : 'warning'}>{count} {count === 1 ? (de ? 'Backup' : 'backup') : (de ? 'Backups' : 'backups')}</Badge>
          {latest?.encrypted ? <Badge tone="info"><LockIcon size={11} />{de ? 'Verschlüsselt' : 'Encrypted'}</Badge> : null}
          {node.running ? <Badge tone="warning">{de ? 'Läuft' : 'Running'}</Badge> : null}
          {!node.gone && !node.supported ? <Badge tone="warning">{node.tikConnected ? (de ? 'Tik aktualisieren' : 'Update Tik') : (de ? 'Tik offline' : 'Tik offline')}</Badge> : null}
          {node.lastRun?.status === 'failed' ? <Badge tone="danger">{de ? 'Letzter Lauf fehlgeschlagen' : 'Last run failed'}</Badge> : null}
          {node.lastTest ? <Badge tone={node.lastTest.status === 'ok' ? 'success' : 'danger'}>{node.lastTest.status === 'ok' ? (de ? 'Test bestanden' : 'Test passed') : (de ? 'Test fehlgeschlagen' : 'Test failed')}</Badge> : null}
        </div>
        <div className="patch-row-name"><span>{de ? 'Letztes Backup' : 'Last backup'}</span><strong className={node.stale ? 'is-stale' : ''}>{latest ? formatAgo(latest.time, de) : (de ? 'keins' : 'none')}</strong></div>
        <div className="bc-actions">
          {node.running ? <button type="button" className="bc-small-btn" onClick={() => onWatch(node.running.id)}>{de ? 'Ansehen' : 'Watch'}</button>
            : !node.gone ? <button type="button" className="bc-small-btn" disabled={busy || !node.supported || !ready} onClick={() => onRun(node.node)}><PlayIcon size={13} />{de ? 'Jetzt sichern' : 'Back up now'}</button> : null}
        </div>
      </div>
      {open ? (
        <div className="patch-row-detail">
          {node.lastRun?.status === 'failed' && node.lastRun.message ? <p className="patch-row-empty">{de ? 'Letzter Lauf: ' : 'Last run: '}{translateMessage(node.lastRun.message)}</p> : null}
          {count ? <div className="bc-list">{node.snapshots.map((snapshot) => <SnapshotRow key={snapshot.time} node={node} snapshot={snapshot} de={de} busy={busy} onBrowse={onBrowse} onTest={onTest} />)}</div>
            : <p className="patch-row-empty">{de ? 'Noch kein Backup.' : 'No backup yet.'}</p>}
        </div>
      ) : null}
    </div>
  );
}

function NodesView({ state, de, busy, onRun, onBrowse, onTest, onWatch, onSetup }) {
  const ready = state.config.pbsServerId && state.config.datastore && state.config.hasSecret;
  const capable = state.nodes.filter((node) => node.supported).length;
  return (
    <SectionCard title="Nodes" subtitle={de ? 'Systemplatte, Konfiguration und Steckbrief jedes Nodes. VMs und Container bleiben bei den normalen Backups.' : 'System disk, configuration and profile of each node. VMs and containers stay with the normal backups.'}>
      <div className="nb-stack">
        {!ready ? <EmptyState title={de ? 'Noch nicht eingerichtet' : 'Not set up yet'} text={de ? 'Wähle unter Einrichtung den Backup Server und trage den Token für die Nodes ein.' : 'Choose the Backup Server under Setup and enter the token for the nodes.'} action={<button type="button" className="btn-primary" onClick={onSetup}>{de ? 'Zur Einrichtung' : 'Open setup'}</button>} /> : null}
        <div className="bc-list">
          {state.nodes.map((node) => <NodeRow key={node.node} node={node} state={state} de={de} busy={busy} onRun={onRun} onBrowse={onBrowse} onTest={onTest} onWatch={onWatch} />)}
        </div>
        {ready ? <div className="form-actions"><button type="button" className="btn-primary" disabled={busy || !capable || state.nodes.some((node) => node.running)} onClick={() => onRun('')}><PlayIcon size={13} />{de ? 'Alle jetzt sichern' : 'Back up all now'}</button></div> : null}
      </div>
    </SectionCard>
  );
}

/* ------------------------------------------------------------------ files */
function RestoreModal({ de, target, node, snapshot, busy, onCancel, onRestore, result }) {
  const [where, setWhere] = useState('folder');
  const name = target.path.split('/').pop();
  const blocked = /^\/etc\/(pve|ceph)(\/|$)/.test(target.path) || !/^\/(etc|root|home|usr\/local|opt|srv|var\/spool\/cron)(\/|$)/.test(target.path);
  return (
    <Modal title={target.type === 'd' ? (de ? 'Ordner zurückspielen' : 'Restore folder') : (de ? 'Datei zurückspielen' : 'Restore file')} onClose={onCancel} className="nb-modal">
      {result ? (
        <div className="nb-stack">
          <InlineNotice tone="success" persistent>{result.original ? (de ? 'Zurückgespielt an den Originalort. Die vorherige Fassung liegt als .upc-bak daneben.' : 'Restored to the original place. The previous version lies next to it as .upc-bak.') : (de ? 'Zurückgespielt in den Restore-Ordner auf dem Node.' : 'Restored into the restore folder on the node.')}</InlineNotice>
          <label className="form-group"><span>{de ? 'Ordner auf dem Node (Klick kopiert)' : 'Folder on the node (click to copy)'}</span><pre className="nx-code upc-copy">{result.folder}</pre></label>
          {result.report?.length ? <LogOutput className="bc-log" copyText={result.report.join('\n')}>{result.report.join('\n')}</LogOutput> : null}
          <div className="form-actions"><button type="button" className="btn-primary" onClick={onCancel}>{de ? 'Schließen' : 'Close'}</button></div>
        </div>
      ) : (
        <form className="nb-stack" onSubmit={(event) => { event.preventDefault(); onRestore(where); }}>
          <label className="form-group"><span>{target.type === 'd' ? (de ? 'Ordner' : 'Folder') : (de ? 'Datei' : 'File')}</span><input type="text" value={target.path} readOnly /></label>
          <label className="form-group"><span>{de ? 'Aus dem Backup' : 'From the backup'}</span><input type="text" value={`${node}, ${formatDate(snapshot.time, de)}`} readOnly /></label>
          <label className="form-group"><span>{de ? 'Wohin' : 'Where to'}</span>
            <PortalSelect value={where} onChange={(event) => setWhere(event.target.value)}>
              <option value="folder">{de ? 'In den Restore-Ordner' : 'Into the restore folder'}</option>
              <option value="original" disabled={blocked}>{de ? 'An den Originalort' : 'To the original place'}</option>
            </PortalSelect>
            <small>{where === 'folder'
              ? (de ? `Landet auf ${node} unter /root/upc-restore/. Nichts wird überschrieben.` : `Goes to /root/upc-restore/ on ${node}. Nothing is overwritten.`)
              : (de ? `Ersetzt ${target.path} auf ${node}. Die vorhandene Fassung bleibt als ${name}.upc-bak daneben liegen. Kein Dienst wird neu gestartet.` : `Replaces ${target.path} on ${node}. The existing version stays next to it as ${name}.upc-bak. No service is restarted.`)}
            {blocked ? (de ? ' An den Originalort geht hier nicht: /etc/pve, /etc/ceph und Systemordner gehen nur in den Restore-Ordner.' : ' The original place is not possible here: /etc/pve, /etc/ceph and system folders only go into the restore folder.') : ''}</small>
          </label>
          <div className="form-actions">
            <button type="button" className="btn-secondary" onClick={onCancel} disabled={busy}>{de ? 'Abbrechen' : 'Cancel'}</button>
            <button type="submit" className="btn-primary" disabled={busy}>{busy ? (de ? 'Läuft …' : 'Running …') : (de ? 'Zurückspielen' : 'Restore')}</button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function FilesView({ state, de, clusterId, selection, setSelection, setError }) {
  const nodes = state.nodes.filter((node) => node.snapshots.length);
  const node = nodes.find((item) => item.node === selection.node) || nodes[0] || null;
  const snapshot = node ? (node.snapshots.find((item) => item.time === selection.time) || node.snapshots[0]) : null;
  const archive = selection.archive === 'facts' && snapshot?.profile ? 'facts' : 'root';
  const [dir, setDir] = useState('/');
  const [listing, setListing] = useState(null);
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState(null);
  const [restore, setRestore] = useState(null);
  const [working, setWorking] = useState(false);
  const key = node && snapshot ? `${node.node}/${snapshot.time}/${archive}` : '';
  const lastKey = useRef('');

  useEffect(() => { if (lastKey.current !== key) { lastKey.current = key; setDir('/'); setPreview(null); } }, [key]);
  useEffect(() => {
    if (!key) return undefined;
    let stale = false;
    setLoading(true);
    adminApi.nodeBackupFiles(clusterId, node.node, { time: snapshot.time, dir, ...(archive === 'facts' ? { archive } : {}) })
      .then((response) => { if (!stale) { setListing(response.data); setError(''); } })
      .catch((err) => { if (!stale) { setListing({ entries: [], failed: true }); setError(getErrorMessage(err, de ? 'Der Ordner konnte nicht gelesen werden.' : 'The folder could not be read.')); } })
      .finally(() => { if (!stale) setLoading(false); });
    return () => { stale = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, dir, clusterId]);

  if (!node || !snapshot) return <SectionCard title={de ? 'Dateien eines Backups' : 'Files of a backup'}><EmptyState title={de ? 'Noch kein Backup' : 'No backup yet'} text={de ? 'Sobald ein Node gesichert ist, kannst du hier seine Dateien ansehen.' : 'As soon as a node is backed up you can look at its files here.'} /></SectionCard>;

  const params = (path) => ({ time: snapshot.time, path, ...(archive === 'facts' ? { archive } : {}) });
  const join = (name) => (dir === '/' ? `/${name}` : `${dir}/${name}`);
  const up = dir === '/' ? null : (dir.split('/').slice(0, -1).join('/') || '/');
  const open = async (entry) => {
    const path = join(entry.name);
    if (entry.type === 'd') { setDir(path); return; }
    if (entry.type !== 'f') return;
    setPreview({ path, loading: true });
    try { setPreview({ path, ...(await adminApi.nodeBackupPreview(clusterId, node.node, params(path))).data }); }
    catch (err) { setPreview({ path, error: getErrorMessage(err, de ? 'Die Datei konnte nicht gelesen werden.' : 'The file could not be read.') }); }
  };
  const download = async (path, folder = false) => {
    setWorking(true);
    try {
      const response = await adminApi.nodeBackupDownload(clusterId, node.node, { ...params(path), ...(folder ? { folder: 1 } : {}) });
      saveBlob(response.data, `${path === '/' ? node.node : path.split('/').pop()}${folder ? '.zip' : ''}`);
    } catch (err) { setError(await errorText(err, de ? 'Der Download ist fehlgeschlagen.' : 'The download failed.')); }
    finally { setWorking(false); }
  };
  const doRestore = async (where) => {
    setWorking(true);
    try {
      const response = await adminApi.nodeBackupRestore(clusterId, node.node, { time: snapshot.time, paths: [restore.path], where });
      setRestore((current) => ({ ...current, result: response.data }));
    } catch (err) { setError(getErrorMessage(err, de ? 'Das Zurückspielen ist fehlgeschlagen.' : 'The restore failed.')); setRestore(null); }
    finally { setWorking(false); }
  };
  const canRestore = archive === 'root' && node.supported;
  const viaNode = snapshot.encrypted;

  return (
    <SectionCard title={de ? 'Dateien eines Backups' : 'Files of a backup'} subtitle={de ? 'Einzelne Dateien und Ordner ansehen, laden oder auf den Node zurückspielen.' : 'Look at single files and folders, download them or restore them on the node.'}>
      <div className="nb-stack">
        <div className="nb-grid nb-grid-3 nb-filters">
          <label className="form-group"><span>Node</span><PortalSelect value={node.node} onChange={(event) => setSelection({ node: event.target.value, time: 0, archive: 'root' })} aria-label="Node">{nodes.map((item) => <option key={item.node} value={item.node}>{item.node}</option>)}</PortalSelect></label>
          <label className="form-group"><span>{de ? 'Backup' : 'Backup'}</span><PortalSelect value={String(snapshot.time)} onChange={(event) => setSelection({ node: node.node, time: Number(event.target.value), archive })} aria-label={de ? 'Backup' : 'Backup'}>{node.snapshots.map((item) => <option key={item.time} value={item.time}>{formatDate(item.time, de)}</option>)}</PortalSelect></label>
          <label className="form-group"><span>{de ? 'Inhalt' : 'Content'}</span><PortalSelect value={archive} disabled={!snapshot.profile} onChange={(event) => setSelection({ node: node.node, time: snapshot.time, archive: event.target.value })} aria-label={de ? 'Inhalt' : 'Content'}><option value="root">{de ? 'Dateien' : 'Files'}</option><option value="facts">{de ? 'Steckbrief' : 'Profile'}</option></PortalSelect></label>
        </div>
        {viaNode ? <InlineNotice tone="info" persistent>{de ? `Dieses Backup ist verschlüsselt. ${node.node} öffnet es mit dem Schlüssel; laden lassen sich einzelne Dateien bis 500 KB, größere spielst du in den Restore-Ordner zurück.` : `This backup is encrypted. ${node.node} opens it with the key; single files up to 500 KB can be downloaded, restore larger ones into the restore folder.`}</InlineNotice> : null}
        <div className="nb-files">
          <div className="nb-stack">
            <label className="form-group"><span>{de ? 'Pfad' : 'Path'}</span><input type="text" value={dir} readOnly /></label>
            <div className="bc-list nb-file-list" aria-busy={loading}>
              {up ? <div className="bc-row"><div className="bc-row-main nb-file-row"><FolderIcon size={16} /><div className="patch-row-name"><button type="button" className="nb-link" onClick={() => setDir(up)}>..</button></div></div></div> : null}
              {(listing?.entries || []).map((entry) => {
                const path = join(entry.name);
                return (
                  <div className="bc-row" key={entry.name}>
                    <div className="bc-row-main nb-file-row">
                      {entry.type === 'd' ? <FolderIcon size={16} /> : <FileIcon size={16} />}
                      <div className="patch-row-name">{entry.type === 'd' || entry.type === 'f' ? <button type="button" className={`nb-link ${preview?.path === path ? 'is-current' : ''}`} onClick={() => open(entry)}>{entry.name}</button> : <strong>{entry.name}</strong>}</div>
                      <div className="patch-row-name nb-file-meta"><span>{entry.type === 'd' ? (de ? 'Ordner' : 'Folder') : entry.type === 'l' ? 'Link' : entry.size != null ? formatBytes(entry.size) : ''}</span></div>
                      <div className="patch-row-name nb-file-meta"><span>{entry.mtime ? formatDate(entry.mtime, de) : ''}</span></div>
                      <div className="bc-actions">
                        {entry.type === 'f' ? <button type="button" className="bc-small-btn" disabled={working || (viaNode && entry.size > 500 * 1024)} onClick={() => download(path)}><DownloadIcon size={13} />{de ? 'Laden' : 'Download'}</button> : null}
                        {entry.type === 'd' && !viaNode ? <button type="button" className="bc-small-btn" disabled={working} onClick={() => download(path, true)}><DownloadIcon size={13} />ZIP</button> : null}
                        {canRestore && (entry.type === 'f' || entry.type === 'd') ? <button type="button" className="bc-small-btn" disabled={working} onClick={() => setRestore({ path, type: entry.type })}><RestoreIcon size={13} />{de ? 'Zurückspielen' : 'Restore'}</button> : null}
                      </div>
                    </div>
                  </div>
                );
              })}
              {listing && !listing.entries.length && !loading ? <p className="patch-row-empty">{listing.failed ? (de ? 'Nicht lesbar.' : 'Not readable.') : (de ? 'Leerer Ordner.' : 'Empty folder.')}</p> : null}
              {!listing && loading ? <p className="patch-row-empty">{de ? 'Lädt …' : 'Loading …'}</p> : null}
              {listing?.more ? <p className="patch-row-empty">{de ? 'Die Liste ist gekürzt, der Ordner hat mehr Einträge.' : 'The list is shortened, the folder has more entries.'}</p> : null}
            </div>
          </div>
          <label className="form-group nb-preview"><span>{preview ? `${de ? 'Vorschau' : 'Preview'}: ${preview.path}` : (de ? 'Vorschau' : 'Preview')}</span>
            {preview?.loading ? <LogOutput className="bc-log">{de ? 'Lädt …' : 'Loading …'}</LogOutput>
              : preview?.error ? <LogOutput className="bc-log">{translateMessage(preview.error)}</LogOutput>
                : preview?.binary ? <LogOutput className="bc-log">{de ? `Binärdatei, ${formatBytes(preview.size)}. Lade sie herunter, um sie zu öffnen.` : `Binary file, ${formatBytes(preview.size)}. Download it to open it.`}</LogOutput>
                  : preview ? <LogOutput className="bc-log" copyText={preview.text}>{preview.text || (de ? 'Leere Datei.' : 'Empty file.')}</LogOutput>
                    : <LogOutput className="bc-log">{de ? 'Klicke auf eine Datei, um ihren Inhalt zu sehen.' : 'Click a file to see its content.'}</LogOutput>}
          </label>
        </div>
      </div>
      {restore ? <RestoreModal de={de} target={restore} node={node.node} snapshot={snapshot} busy={working} result={restore.result} onCancel={() => setRestore(null)} onRestore={doRestore} /> : null}
    </SectionCard>
  );
}

/* ------------------------------------------------------------------ schedule and setup (one form, floating save) */
function ScheduleView({ state, de, form, setForm }) {
  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const hasKey = !!state.config.key;
  return (
    <>
      <SectionCard title={de ? 'Zeitplan' : 'Schedule'} subtitle={de ? `Die Nodes eines Clusters werden nacheinander gesichert, nie gleichzeitig. Uhrzeit in ${state.timezone}.` : `The nodes of a cluster are backed up one after the other, never at the same time. Time in ${state.timezone}.`}>
        <div className="nb-grid nb-grid-3">
          <label className="form-group"><span>{de ? 'Uhrzeit' : 'Time'}</span><TimePicker value={form.time} onChange={(value) => set({ time: value?.target ? value.target.value : value })} aria-label={de ? 'Uhrzeit' : 'Time'} /></label>
          <label className="form-group"><span>{de ? 'Aufbewahrung' : 'Retention'}</span><PortalSelect value={form.retention} onChange={(event) => set({ retention: event.target.value })}>{RETENTION.map((item) => <option key={item.id} value={item.id}>{de ? item.de : item.en}</option>)}</PortalSelect></label>
          <label className="form-group"><span>{de ? 'Warnen ohne Backup seit' : 'Warn without a backup for'}</span><div className="backup-number-suffix"><input type="text" inputMode="numeric" value={form.warnDays} onChange={(event) => set({ warnDays: event.target.value.replace(/[^0-9]/g, '').slice(0, 2) })} /><span>{de ? 'Tagen' : 'days'}</span></div></label>
        </div>
      </SectionCard>
      <SectionCard title={de ? 'Umfang' : 'Scope'}>
        <SwitchCards>
          <SwitchCard title={de ? 'Backups aktiv' : 'Backups active'} hint={de ? 'Täglich zur gewählten Uhrzeit, bei Fehlern mit Mail an die Administratoren. Aus: nur noch von Hand über „Jetzt sichern“.' : 'Daily at the chosen time, with a mail to the administrators on errors. Off: only by hand with "Back up now".'} checked={form.enabled} onChange={(value) => set({ enabled: value })} />
          <SwitchCard title={de ? 'Verschlüsseln' : 'Encrypt'} hint={hasKey ? (de ? 'Die Nodes verschlüsseln vor dem Senden. Ohne den Schlüssel ist keine Wiederherstellung möglich.' : 'The nodes encrypt before sending. Without the key no restore is possible.') : (de ? 'Erzeuge zuerst unter Einrichtung den Schlüssel.' : 'Create the key under Setup first.')} checked={form.encrypt} disabled={!hasKey} onChange={(value) => set({ encrypt: value })} />
          <SwitchCard title={de ? 'ISOs und Vorlagen mitsichern' : 'Include ISOs and templates'} hint={de ? 'Nimmt /var/lib/vz mit (ohne VM-Platten und Backups). Braucht deutlich mehr Platz.' : 'Includes /var/lib/vz (without VM disks and backups). Needs much more space.'} checked={form.includeVz} onChange={(value) => set({ includeVz: value })} />
        </SwitchCards>
      </SectionCard>
      <SectionCard title={de ? 'Immer ausgenommen' : 'Always left out'}>
        <div className="bc-list">
          {[[de ? 'VM- und Container-Daten' : 'VM and container data', de ? 'Kommen aus den normalen Backups.' : 'They come from the normal backups.'],
            [de ? 'Ceph: OSD-Daten und Monitor-Datenbank' : 'Ceph: OSD data and monitor database', de ? 'Werden nie gesichert und nie zurückgespielt. ceph.conf und die Schlüssel sind dabei.' : 'Never backed up and never restored. ceph.conf and the keys are included.'],
            ['/tmp, /var/tmp, /var/cache/apt, Swap', de ? 'Kein Wert für eine Wiederherstellung.' : 'No value for a restore.']].map((row) => (
            <div className="bc-row" key={row[0]}><div className="bc-row-main nb-two"><div className="patch-row-name"><strong>{row[0]}</strong></div><div className="patch-row-name"><span>{row[1]}</span></div></div></div>
          ))}
        </div>
      </SectionCard>
    </>
  );
}

function SetupView({ state, de, form, setForm, dirty, busy, clusterId, act, datastores, reload }) {
  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const configured = state.config.pbsServerId && state.config.datastore && state.config.hasSecret;
  const [showCommands, setShowCommands] = useState(!configured);
  const store = form.datastore || 'DATASTORE';
  const commands = [
    'proxmox-backup-manager user create nodes@pbs',
    'proxmox-backup-manager user generate-token nodes@pbs backup',
    `proxmox-backup-manager acl update /datastore/${store}/${state.rootNamespace} DatastoreBackup --auth-id nodes@pbs`,
    `proxmox-backup-manager acl update /datastore/${store}/${state.rootNamespace} DatastoreBackup --auth-id 'nodes@pbs!backup'`
  ].join('\n');
  const key = state.config.key;
  const outdated = state.nodes.filter((node) => !node.gone && !node.supported);
  const downloadKey = async () => {
    await act(async () => { const response = await adminApi.nodeBackupKeyDownload(clusterId); saveBlob(response.data, `upc-node-backup-key-cluster-${clusterId}.json`); });
  };
  return (
    <>
      <SectionCard title={de ? 'Token für die Nodes' : 'Token for the nodes'} subtitle={de ? 'Die Nodes sichern mit einem eigenen Token, der nur sichern darf. Löschen und Aufräumen kann er nicht, das macht UPC über die eigene Verbindung.' : 'The nodes back up with a token of their own that may only back up. It cannot delete or prune, UPC does that with its own connection.'}
        action={<Badge tone={configured ? 'success' : 'warning'}>{configured ? (de ? 'Eingerichtet' : 'Set up') : (de ? 'Offen' : 'Open')}</Badge>}>
        <div className="nb-stack">
          {!state.servers.length ? <InlineNotice tone="warning" persistent>{de ? 'Verbinde zuerst einen Backup Server (Backup Server).' : 'Connect a Backup Server first (Backup Server).'}</InlineNotice> : null}
          <div className="nb-grid nb-grid-4">
            <label className="form-group"><span>Backup Server</span><PortalSelect value={form.pbsServerId ? String(form.pbsServerId) : ''} onChange={(event) => set({ pbsServerId: event.target.value ? Number(event.target.value) : null, datastore: '' })}><option value="">{de ? 'Bitte wählen' : 'Please choose'}</option>{state.servers.map((server) => <option key={server.id} value={server.id}>{server.name}</option>)}</PortalSelect></label>
            <label className="form-group"><span>Datastore</span><PortalSelect value={form.datastore} onChange={(event) => set({ datastore: event.target.value })} disabled={!form.pbsServerId}><option value="">{de ? 'Bitte wählen' : 'Please choose'}</option>{datastores.map((name) => <option key={name} value={name}>{name}</option>)}</PortalSelect></label>
            <label className="form-group"><span>Token-ID</span><input type="text" value={form.tokenId} placeholder="nodes@pbs!backup" autoComplete="off" spellCheck="false" onChange={(event) => set({ tokenId: event.target.value })} /></label>
            <label className="form-group"><span>Secret</span><input type="password" value={form.secret} placeholder={state.config.hasSecret ? (de ? 'gespeichert' : 'stored') : ''} autoComplete="new-password" onChange={(event) => set({ secret: event.target.value })} /></label>
          </div>
          {showCommands ? <label className="form-group"><span>{de ? 'Befehle für den Backup Server (Klick kopiert)' : 'Commands for the Backup Server (click to copy)'}</span><pre className="nx-code upc-copy">{commands}</pre><small>{de ? `Der zweite Befehl zeigt das Secret einmal an. Der Token gilt nur für den Namespace ${state.rootNamespace}; den Namespace legt UPC beim Test selbst an.` : `The second command shows the secret once. The token is only valid for the namespace ${state.rootNamespace}; UPC creates the namespace itself during the test.`}</small></label> : null}
          <div className="form-actions">
            <button type="button" className="btn-secondary" onClick={() => setShowCommands((value) => !value)}>{showCommands ? (de ? 'Befehle ausblenden' : 'Hide commands') : (de ? 'Befehle anzeigen' : 'Show commands')}</button>
            <button type="button" className="btn-secondary" disabled={busy || dirty || !configured} title={dirty ? (de ? 'Erst speichern' : 'Save first') : ''} onClick={() => act(async () => { const response = await adminApi.nodeBackupTest(clusterId); return response; }, (response) => (de ? `Verbindung steht: ${response.data.node} erreicht den Backup Server (Client ${response.data.client}).` : `Connected: ${response.data.node} reaches the Backup Server (client ${response.data.client}).`))}>{de ? 'Verbindung testen' : 'Test connection'}</button>
          </div>
        </div>
      </SectionCard>
      <SectionCard title={de ? 'Schlüssel' : 'Key'} subtitle={de ? 'Ohne diesen Schlüssel lässt sich kein verschlüsseltes Backup öffnen, auch nicht von UPC. Lege ihn außerhalb des Clusters ab.' : 'Without this key no encrypted backup can be opened, not even by UPC. Store it outside the cluster.'}
        action={key ? <Badge tone={key.confirmed ? 'success' : 'warning'}>{key.confirmed ? (de ? 'Abgelegt' : 'Stored') : (de ? 'Nicht bestätigt' : 'Not confirmed')}</Badge> : <Badge>{de ? 'Kein Schlüssel' : 'No key'}</Badge>}>
        <div className="nb-stack">
          {key ? (
            <div className="bc-list"><div className="bc-row"><div className="bc-row-main nb-key-row">
              <div className="patch-row-name"><strong>{state.cluster.name}</strong><span>{de ? 'Erzeugt am ' : 'Created on '}{formatDate(Date.parse(key.createdAt) / 1000, de)}</span></div>
              <div className="patch-row-name"><span>Fingerprint</span><strong className="bc-mono upc-copy">{key.fingerprint}</strong></div>
              <div className="bc-actions"><button type="button" className="bc-small-btn" disabled={busy} onClick={downloadKey}><DownloadIcon size={13} />{de ? 'Schlüssel laden' : 'Download key'}</button></div>
            </div></div></div>
          ) : <p className="patch-row-empty">{de ? 'Für verschlüsselte Backups erzeugt ein Node einmal einen Schlüssel. UPC bewahrt ihn verschlüsselt auf und gibt ihn den Nodes nur für die Dauer eines Laufs.' : 'For encrypted backups a node creates a key once. UPC keeps it encrypted and hands it to the nodes only for the duration of a run.'}</p>}
          <div className="form-actions">
            {!key ? <button type="button" className="btn-primary" disabled={busy || !state.nodes.some((node) => node.supported)} onClick={() => act(() => adminApi.nodeBackupKeyCreate(clusterId), de ? 'Der Schlüssel ist erzeugt. Lade ihn jetzt herunter und lege ihn sicher ab.' : 'The key was created. Download it now and store it safely.')}>{de ? 'Schlüssel erzeugen' : 'Create key'}</button> : null}
            {key && !key.confirmed ? <button type="button" className="btn-primary" disabled={busy} onClick={() => act(() => adminApi.nodeBackupKeyConfirm(clusterId))}>{de ? 'Ich habe den Schlüssel sicher abgelegt' : 'I have stored the key safely'}</button> : null}
          </div>
        </div>
      </SectionCard>
      <SectionCard title={de ? 'Voraussetzungen' : 'Requirements'}>
        <div className="bc-list">
          {[[de ? 'Backup Server verbunden' : 'Backup Server connected', state.config.pbsServerId ? `${(state.servers.find((server) => server.id === state.config.pbsServerId) || {}).name || ''}, Datastore ${state.config.datastore}` : (de ? 'Noch keiner gewählt' : 'None chosen yet'), state.config.pbsServerId && !state.pbsError, state.pbsError],
            [`Namespace ${state.namespace}`, de ? 'Legt UPC beim Test und vor jedem Backup an' : 'Created by UPC during the test and before each backup', null, ''],
            [de ? `Tik ${state.minTik} auf allen Nodes` : `Tik ${state.minTik} on all nodes`, outdated.length ? outdated.map((node) => `${node.node}${node.tikVersion ? ` (${node.tikVersion})` : ''}`).join(', ') : (de ? 'Alle Nodes bereit' : 'All nodes ready'), !outdated.length, ''],
            ['proxmox-backup-client', de ? 'Ist auf Proxmox VE vorinstalliert; der Test prüft es.' : 'Preinstalled on Proxmox VE; the test checks it.', null, '']].map((row) => (
            <div className="bc-row" key={row[0]}><div className="bc-row-main nb-req-row"><div className="patch-row-name"><strong>{row[0]}</strong></div><div className="patch-row-name"><span>{row[3] ? translateMessage(row[3]) : row[1]}</span></div><div className="patch-row-state">{row[2] === null ? null : <Badge tone={row[2] ? 'success' : 'warning'}>{row[2] ? 'OK' : (de ? 'Offen' : 'Open')}</Badge>}</div></div></div>
          ))}
        </div>
      </SectionCard>
    </>
  );
}

/* ------------------------------------------------------------------ recovery of a whole node (guide, the guided flow follows later) */
function RecoveryView({ de }) {
  const steps = de ? [
    ['Proxmox VE neu installieren', 'Gleicher Name und gleiche IP wie zuvor. Beides steht im Steckbrief des Backups (Dateien, Inhalt „Steckbrief“).'],
    ['Tik installieren', 'Clusters, Tiks: den Befehl für diesen Node kopieren und auf dem Node ausführen. Danach erscheint er hier wieder.'],
    ['Dateien zurückspielen', 'Unter Dateien das Backup wählen und /etc, /root und eigene Ordner in den Restore-Ordner zurückspielen. Von dort übernimmst du, was du brauchst.'],
    ['Cluster und Speicher', 'Die Dateien aus /etc/pve liegen im Restore-Ordner. Trat der Node einem Cluster bei, nimm ihn neu auf (pvecm add), statt /etc/pve zu überschreiben.'],
    ['Neustart', 'Machst du selbst, UPC startet nie einen Node neu.']
  ] : [
    ['Install Proxmox VE again', 'Same name and same IP as before. Both are in the profile of the backup (Files, content "Profile").'],
    ['Install the Tik', 'Clusters, Tiks: copy the command for this node and run it on the node. It then shows up here again.'],
    ['Restore files', 'Choose the backup under Files and restore /etc, /root and your own folders into the restore folder. Take from there what you need.'],
    ['Cluster and storage', 'The files of /etc/pve are in the restore folder. If the node was part of a cluster, join it again (pvecm add) instead of overwriting /etc/pve.'],
    ['Restart', 'You do that yourself, UPC never restarts a node.']
  ];
  const ceph = de ? [
    ['ceph.conf und Schlüssel', 'Sind im Backup und landen mit /etc im Restore-Ordner.'],
    ['OSDs', 'Die Daten liegen unverändert auf den OSD-Platten. Nach der Neuinstallation: ceph-volume lvm activate --all'],
    ['Monitor und Manager', 'Werden aus den anderen Nodes neu angelegt, nie aus dem Backup.']
  ] : [
    ['ceph.conf and keys', 'They are in the backup and land in the restore folder with /etc.'],
    ['OSDs', 'The data stays untouched on the OSD disks. After the new installation: ceph-volume lvm activate --all'],
    ['Monitor and manager', 'They are created again from the other nodes, never from the backup.']
  ];
  return (
    <>
      <SectionCard title={de ? 'Ganzen Node wiederherstellen' : 'Recover a whole node'} subtitle={de ? 'Für eine neue Systemplatte. Der geführte Ablauf mit Rettungs-Stick folgt in einer späteren Version, bis dahin gilt diese Anleitung.' : 'For a new system disk. The guided flow with a rescue stick follows in a later version, until then this guide applies.'} action={<Badge>{de ? 'Anleitung' : 'Guide'}</Badge>}>
        <div className="bc-list">{steps.map((row, index) => <div className="bc-row" key={row[0]}><div className="bc-row-main nb-step-row"><strong>{index + 1}</strong><div className="patch-row-name"><strong>{row[0]}</strong><span>{row[1]}</span></div></div></div>)}</div>
      </SectionCard>
      <SectionCard title="Ceph" subtitle={de ? 'UPC fasst keine OSD-Platte an und spielt nie eine Monitor-Datenbank zurück.' : 'UPC never touches an OSD disk and never restores a monitor database.'}>
        <div className="bc-list">{ceph.map((row) => <div className="bc-row" key={row[0]}><div className="bc-row-main nb-two"><div className="patch-row-name"><strong>{row[0]}</strong></div><div className="patch-row-name"><span>{row[1]}</span></div></div></div>)}</div>
      </SectionCard>
    </>
  );
}

/* ------------------------------------------------------------------ page */
const formOf = (config) => ({ pbsServerId: config.pbsServerId, datastore: config.datastore, tokenId: config.tokenId, secret: '', time: config.time, retention: config.retention, warnDays: String(config.warnDays), enabled: config.enabled, encrypt: config.encrypt, includeVz: config.includeVz });

export default function NodeBackups({ language = 'en', embedded = false, outerTabs = null, clusters: givenClusters = null, clusterId: givenCluster = '', onCluster = null }) {
  const de = language === 'de';
  const [ownClusters, setOwnClusters] = useState(givenClusters);
  const clusters = givenClusters || ownClusters;
  const [ownCluster, setOwnCluster] = useState('');
  // 1.5.161: without a choice the first cluster set up for node backups (alphabetical), else the first one
  const clusterId = givenCluster || (ownCluster && clusters?.some((cluster) => String(cluster.id) === String(ownCluster)) ? String(ownCluster) : defaultClusterId(clusters, (cluster) => cluster.nodeBackupsReady));
  const [state, setState] = useState(null);
  const [view, setView] = useUrlTab('nodes', VIEWS, 'part');
  const [form, setForm] = useState(null);
  const [datastores, setDatastores] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [watch, setWatch] = useState(null);
  const [selection, setSelection] = useState({ node: '', time: 0, archive: 'root' });

  useEffect(() => {
    if (givenClusters) return;
    adminApi.backupCenterClusters().then((response) => {
      const list = response.data?.clusters || [];
      setOwnClusters(sortClusters(list));
    }).catch((err) => { setOwnClusters([]); setError(getErrorMessage(err, de ? 'Die Cluster konnten nicht geladen werden.' : 'The clusters could not be loaded.')); });
  }, [givenClusters, de]);

  const load = useCallback(async (quiet = false) => {
    if (!clusterId) return null;
    try {
      const next = (await adminApi.nodeBackups(clusterId)).data;
      setState(next);
      setForm((current) => current || formOf(next.config));
      if (!quiet) setError('');
      return next;
    } catch (err) {
      setError(getErrorMessage(err, de ? 'Die Node-Backups konnten nicht geladen werden.' : 'The node backups could not be loaded.'));
      setState((current) => current || { failed: true });
      return null;
    }
  }, [clusterId, de]);
  useEffect(() => { setState(null); setForm(null); load(); }, [load]);
  const anyRunning = !!state?.nodes?.some((node) => node.running);
  useEffect(() => { const timer = setInterval(() => load(true), anyRunning ? 4000 : 30000); return () => clearInterval(timer); }, [load, anyRunning]);

  useEffect(() => {
    if (!form?.pbsServerId || !clusterId) { setDatastores([]); return undefined; }
    let stale = false;
    adminApi.nodeBackupDatastores(clusterId, form.pbsServerId).then((response) => { if (!stale) setDatastores(response.data?.datastores || []); }).catch(() => { if (!stale) setDatastores(form.datastore ? [form.datastore] : []); });
    return () => { stale = true; };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form?.pbsServerId, clusterId]);

  const act = useCallback(async (task, success) => {
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await task();
      const text = typeof success === 'function' ? success(result) : success;
      if (text) setNotice(text);
      await load(true);
      return result || true;
    } catch (err) {
      setError(await errorText(err, de ? 'Die Aktion ist fehlgeschlagen.' : 'The action failed.'));
      return false;
    } finally { setBusy(false); }
  }, [load, de]);

  const save = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await adminApi.nodeBackupSave(clusterId, { ...form, warnDays: Number(form.warnDays) || 3 });
      setForm(formOf(response.data.config));
      setNotice(de ? 'Gespeichert.' : 'Saved.');
      await load(true);
      return true;
    } catch (err) {
      setError(getErrorMessage(err, de ? 'Die Einstellungen konnten nicht gespeichert werden.' : 'The settings could not be saved.'));
      return false;
    } finally { setBusy(false); }
  };
  const floating = useFloatingSave({ value: form, ready: !!form && !!state && !state.failed, key: String(clusterId), onSave: save, onReset: setForm });

  const runNow = (node) => act(async () => {
    const response = await adminApi.nodeBackupRun(clusterId, node);
    setWatch(response.data.runId);
    return response;
  });
  const testRestore = (node, time) => act(() => adminApi.nodeBackupRestoreTest(clusterId, node, time), de ? `Wiederherstellungs-Test bestanden: ${node} hat eine Datei aus dem Backup zurückgelesen.` : `Restore test passed: ${node} read a file back from the backup.`);
  const browse = (node, time, archive) => { setSelection({ node, time, archive }); setView('files'); };
  const changeView = (next) => { if (floating.dirty && (next !== 'schedule' && next !== 'setup')) { shakeFloatingSave(); return; } setView(next); };
  const changeCluster = (value) => { if (floating.dirty) { shakeFloatingSave(); return; } if (onCluster) onCluster(value); else setOwnCluster(value); };

  const summary = useMemo(() => {
    if (!state || state.failed) return null;
    const live = state.nodes.filter((node) => !node.gone);
    const saved = live.filter((node) => node.snapshots.length);
    const all = state.nodes.flatMap((node) => node.snapshots.map((snapshot) => ({ ...snapshot, node: node.node })));
    const latest = all.sort((a, b) => b.time - a.time)[0] || null;
    const tested = live.filter((node) => node.lastTest?.status === 'ok').length;
    const stale = live.filter((node) => node.stale);
    return { live, saved, latest, tested, stale, count: all.length, size: all.reduce((sum, item) => sum + item.size, 0) };
  }, [state]);

  if (clusters === null || (clusterId && !state)) return <PageSkeleton variant="backups" />;
  if (!clusters.length) return <SectionCard><EmptyState title={de ? 'Kein Cluster verbunden' : 'No cluster connected'} text={de ? 'Verbinde zuerst einen Proxmox Cluster.' : 'Connect a Proxmox cluster first.'} /></SectionCard>;

  const viewSelect = (
    <div className="nb-view-select">
      <PortalSelect value={view} onChange={(event) => changeView(event.target.value)} aria-label={de ? 'Ansicht' : 'View'}>
        {VIEWS.map((key) => <option key={key} value={key}>{viewLabel(key, de)}</option>)}
      </PortalSelect>
    </div>
  );

  return (
    <div ref={floating.ref} className="patch-page bc-page nb-page">
      {error ? <InlineNotice tone="danger" persistent>{translateMessage(error)}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
      {state?.pbsError && !error ? <InlineNotice tone="warning" persistent>{de ? 'Der Backup Server antwortet nicht: ' : 'The Backup Server does not answer: '}{translateMessage(state.pbsError)}</InlineNotice> : null}

      {summary ? (
        <div className="patch-summary bc-summary">
          <div className={summary.saved.length < summary.live.length ? 'is-warn' : ''}><span>{de ? 'Gesicherte Nodes' : 'Nodes backed up'}</span><strong>{de ? `${summary.saved.length} von ${summary.live.length}` : `${summary.saved.length} of ${summary.live.length}`}</strong><small>{state.cluster.name}</small></div>
          <div className={summary.stale.length ? 'is-alert' : ''}><span>{de ? 'Letztes Backup' : 'Last backup'}</span><strong>{summary.latest ? formatAgo(summary.latest.time, de) : (de ? 'keins' : 'none')}</strong><small>{summary.stale.length ? (de ? `Zu alt: ${summary.stale.map((node) => node.node).join(', ')}` : `Too old: ${summary.stale.map((node) => node.node).join(', ')}`) : summary.latest ? `${summary.latest.node}, ${formatDate(summary.latest.time, de)}` : ''}</small></div>
          <div><span>{de ? 'Zeitplan' : 'Schedule'}</span><strong>{state.config.enabled ? state.config.time : (de ? 'aus' : 'off')}</strong><small>{state.config.enabled ? (de ? 'täglich, Nodes nacheinander' : 'daily, node after node') : (de ? 'nur von Hand' : 'by hand only')}</small></div>
          <div className={summary.saved.length && summary.tested < summary.saved.length ? 'is-warn' : ''}><span>{de ? 'Wiederherstellungs-Test' : 'Restore test'}</span><strong>{de ? `${summary.tested} von ${summary.live.length}` : `${summary.tested} of ${summary.live.length}`}</strong><small>{state.config.key && !state.config.key.confirmed ? (de ? 'Schlüssel nicht bestätigt' : 'Key not confirmed') : (de ? 'Nodes mit bestandenem Test' : 'nodes with a passed test')}</small></div>
          <div><span>{de ? 'Auf dem Backup Server' : 'On the Backup Server'}</span><strong>{formatBytes(summary.size)}</strong><small>{de ? `${summary.count} Backups in ${state.namespace}` : `${summary.count} backups in ${state.namespace}`}</small></div>
        </div>
      ) : null}

      <div className="bc-toolbar">
        {embedded ? outerTabs : <PillTabs label={de ? 'Ansicht' : 'View'} language={de ? 'de' : 'en'} active={view} onChange={changeView} tabs={VIEWS.map((key) => ({ key, label: viewLabel(key, de) }))} />}
        <div className="bc-toolbar-end">
          {clusters.length > 1 ? (
            <PortalSelect value={clusterId} onChange={(event) => changeCluster(event.target.value)} aria-label="Cluster">
              {clusters.map((cluster) => <option key={cluster.id} value={cluster.id}>{cluster.name}</option>)}
            </PortalSelect>
          ) : null}
          {embedded ? viewSelect : null}
          <button type="button" className="btn-secondary" onClick={() => load()} disabled={busy}><RefreshIcon size={15} />{de ? 'Aktualisieren' : 'Refresh'}</button>
        </div>
      </div>

      {state?.failed || !form ? null : view === 'nodes' ? <NodesView state={state} de={de} busy={busy} onRun={runNow} onBrowse={browse} onTest={testRestore} onWatch={setWatch} onSetup={() => setView('setup')} />
        : view === 'files' ? <FilesView state={state} de={de} clusterId={clusterId} selection={selection} setSelection={setSelection} setError={setError} />
          : view === 'schedule' ? <ScheduleView state={state} de={de} form={form} setForm={setForm} />
            : view === 'restore' ? <RecoveryView de={de} />
              : <SetupView state={state} de={de} form={form} setForm={setForm} dirty={floating.dirty} busy={busy} clusterId={clusterId} act={act} datastores={datastores} reload={load} />}

      {watch ? <RunModal clusterId={clusterId} runId={watch} de={de} onClose={() => { setWatch(null); load(true); }} /> : null}
    </div>
  );
}
