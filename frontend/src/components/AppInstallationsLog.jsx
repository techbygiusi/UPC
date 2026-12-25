import React, { useCallback, useEffect, useMemo, useState } from 'react';
import SegmentBar from './SegmentBar';
import { portalConfirm } from '../services/confirm';
import Modal from './Modal';
import { EmptyState, InlineNotice } from './UiBits';
import { adminApi, getErrorMessage, translateMessage } from '../services/api';
import { AppIcon, DeploymentLog, deploymentStatusLabel, deploymentTone, AppImageList, AppLinkRow } from './AppStoreShared';

const ACTIVE = ['queued', 'provisioning', 'installing', 'publishing', 'cancelling'];
const CANCELLABLE = ['queued', 'provisioning', 'installing', 'publishing'];
const PAGE_SIZE = 50;

function splitTime(value) {
  if (!value) return { time: '—', date: '' };
  const date = new Date(String(value).replace(' ', 'T') + (String(value).includes('Z') || String(value).includes('T') ? '' : 'Z'));
  if (Number.isNaN(date.getTime())) return { time: String(value), date: '' };
  return {
    time: date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    date: date.toLocaleDateString(undefined, { day: '2-digit', month: '2-digit', year: 'numeric' })
  };
}

/**
 * 1.3.104: App Store installations of all users, shown in the audit log
 * (moved from the App Store admin page). Same row style as audit entries.
 */
export default function AppInstallationsLog({ search = '', language = 'en' }) {
  const L = (en, de) => (language === 'de' ? de : en);
  const [deployments, setDeployments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await adminApi.getAppStoreDeployments(200);
      const next = response.data?.deployments || [];
      setDeployments(next);
      setOpen((current) => (current ? next.find((item) => item.id === current.id) || current : current));
      setError('');
    } catch (err) {
      setError(getErrorMessage(err, 'Installations could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);
  const hasActive = deployments.some((item) => ACTIVE.includes(item.status));
  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState !== 'hidden') load(); }, hasActive ? 4000 : 30000);
    return () => window.clearInterval(timer);
  }, [hasActive, load]);
  useEffect(() => { setPage(1); }, [search]);

  const filtered = useMemo(() => {
    const needle = String(search || '').trim().toLowerCase();
    if (!needle) return deployments;
    return deployments.filter((item) => [item.appName, item.hostname, item.userEmail, item.clusterName, item.status].join(' ').toLowerCase().includes(needle));
  }, [deployments, search]);
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const visible = filtered.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);

  const act = async (task) => {
    setBusy(true);
    try { await task(); await load(); } catch (err) { setError(getErrorMessage(err, 'The action failed.')); } finally { setBusy(false); }
  };
  const retry = (deployment) => act(async () => {
    const response = await adminApi.retryAppStoreDeployment(deployment.id);
    setOpen(response.data?.deployment || deployment);
  });
  const cancel = async (deployment) => {
    if (!(await portalConfirm(`${deployment.appName} · ${deployment.hostname}\n\n${L('Cancel the installation? The container, Public Access entries and everything created so far will be removed.', 'Installation abbrechen? Der Container, seine öffentlichen Adressen und alles bisher Angelegte werden entfernt.')}`, { danger: true }))) return;
    act(async () => {
      const response = await adminApi.cancelAppStoreDeployment(deployment.id);
      setOpen(response.data?.deployment || deployment);
    });
  };
  const dismiss = (deployment) => act(async () => {
    await adminApi.dismissAppStoreDeployment(deployment.id);
    setOpen(null);
  });

  return (
    <>
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      {loading && !deployments.length ? <div className="page-state-clean compact-state">{L('Loading installations…', 'Installationen werden geladen…')}</div> : null}
      {!loading && !filtered.length ? <EmptyState title={L('No installations', 'Keine Installationen')} text={search ? L('No installation matches the current filter.', 'Keine Installation passt zum Filter.') : ''} /> : null}
      {visible.length ? (
        <div className="audit-log-v2 app-admin-list" role="list" aria-label="App installations">
          {visible.map((deployment) => {
            const time = splitTime(deployment.createdAt);
            return (
              <button type="button" key={deployment.id} className="audit-log-v2-row user-log-v2-row app-install-log-row" role="listitem" onClick={() => setOpen(deployment)}>
                <span className="audit-log-v2-time"><strong>{time.time}</strong><small>{time.date}</small></span>
                <span className="audit-log-v2-main app-install-log-main">
                  <span className="app-install-log-title">
                    <AppIcon src={deployment.appLogoUrl} name={deployment.appName} size={22} />
                    <strong>{deployment.appName}</strong>
                    <span className={`status-badge ${deploymentTone(deployment.status)}`}>{deploymentStatusLabel(deployment.status, language)}</span>
                    {deployment.warnings ? <span className="status-badge warning">{deployment.warnings}</span> : null}
                  </span>
                  <span className="audit-log-v2-detail">
                    {deployment.hostname} · {deployment.clusterName}{deployment.requestedBy === 'admin' ? ` · ${L('by admin', 'durch Admin')}` : ''}
                    {deployment.status === 'failed' && deployment.error ? ` · ${translateMessage(deployment.error)}` : ''}
                  </span>
                </span>
                <span className="audit-log-v2-who">
                  <span className="audit-log-v2-user" title={deployment.userEmail}>{deployment.userEmail}</span>
                  {ACTIVE.includes(deployment.status) ? <span className="audit-log-v2-ip">{deployment.progress || 0}%</span> : null}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
      {filtered.length > PAGE_SIZE ? (
        <div className="audit-pagination-clean">
          <button type="button" className="btn-secondary btn-small" disabled={current <= 1} onClick={() => setPage(current - 1)}>{L('Previous', 'Zurück')}</button>
          <span>{L('Page', 'Seite')} {current} {L('of', 'von')} {pages}</span>
          <button type="button" className="btn-secondary btn-small" disabled={current >= pages} onClick={() => setPage(current + 1)}>{L('Next', 'Weiter')}</button>
        </div>
      ) : null}

      {open ? (
        <Modal title={`${open.appName} · ${open.hostname}`} onClose={() => setOpen(null)} className="create-machine-modal app-store-modal">
          <div className="provisioning-live-view app-store-progress">
            <div className="provisioning-progress-head"><strong>{open.userEmail}</strong><span>{open.progress || 0}%</span></div>
            <SegmentBar value={open.progress || 0} label="Progress" className="progress-bar provisioning-progress" />
            <div className="provisioning-summary-chips">
              <span>{open.clusterName}</span>
              <span className={`status-badge ${deploymentTone(open.status)}`}>{deploymentStatusLabel(open.status, language)}</span>
              {open.vmid ? <span>VMID {open.vmid}</span> : null}
              {open.ip ? <span>{open.ip}</span> : null}
            </div>
            {open.status === 'failed' && open.error ? <div className="alert alert-danger" data-persistent="true">{translateMessage(open.error)}</div> : null}
            {/* 1.5.30: broken link to the server / deleted catalog entry */}
            {open.orphaned ? <InlineNotice tone="warning" persistent>{L('The server entry of this installation was removed. If the container still runs, “Link server again” brings the app back to the user (Public Access is created again).', 'Der Server-Eintrag dieser Installation wurde entfernt. Läuft der Container noch, holt „Server wieder verknüpfen“ die App zum Benutzer zurück (der öffentliche Zugriff wird neu angelegt).')}</InlineNotice> : null}
            {open.appMissing ? <InlineNotice tone="info" persistent>{L('The catalog entry of this app was deleted. It can be restored from the recipe of this installation (disabled).', 'Der Katalogeintrag dieser App wurde gelöscht. Er lässt sich aus dem Rezept dieser Installation wiederherstellen (deaktiviert).')}</InlineNotice> : null}
            {open.urls?.length ? (
              <div className="app-store-links">
                {open.urls.map((item) => <AppLinkRow key={item.key} item={item} language={language} />)}
              </div>
            ) : null}
            <DeploymentLog events={open.events || []} language={language} showTechnical />
            {!ACTIVE.includes(open.status) ? <AppImageList images={open.images} language={language} /> : null}
            <div className="form-actions">
              {CANCELLABLE.includes(open.status) ? <button type="button" className="btn-danger" onClick={() => cancel(open)} disabled={busy}>{L('Cancel installation', 'Installation abbrechen')}</button> : null}
              {open.retryable ? <button type="button" className="btn-secondary" onClick={() => retry(open)} disabled={busy}>{L('Retry', 'Erneut versuchen')}</button> : null}
              {open.appMissing ? <button type="button" className="btn-secondary" disabled={busy} onClick={() => act(async () => { const response = await adminApi.restoreAppFromDeployment(open.id); setOpen(response.data?.deployment || open); })}>{L('Restore catalog entry', 'Katalogeintrag wiederherstellen')}</button> : null}
              {open.orphaned ? <button type="button" className="btn-secondary" disabled={busy} onClick={() => act(async () => { const response = await adminApi.relinkAppStoreDeployment(open.id, { republish: true }); setOpen(response.data?.deployment || open); })}>{L('Link server again', 'Server wieder verknüpfen')}</button> : null}
              {['failed', 'cancelled'].includes(open.status) && !open.resourceId ? <button type="button" className="btn-secondary" onClick={() => dismiss(open)} disabled={busy}>{L('Remove entry', 'Eintrag entfernen')}</button> : null}
              <button type="button" className="btn-primary" onClick={() => setOpen(null)}>{L('Close', 'Schließen')}</button>
            </div>
          </div>
        </Modal>
      ) : null}
    </>
  );
}
