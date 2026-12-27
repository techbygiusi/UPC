import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import SegmentBar from './SegmentBar';
import LogOutput from './LogOutput';
import IpamAutoToggle, { readIpamAuto } from './ipam/IpamAutoToggle';
import { portalConfirm } from '../services/confirm';
import { confirmPower } from '../utils/confirmPower';
import Modal from './Modal';
import PageSkeleton from './PageSkeleton';
import PortalSelect from './PortalSelect';
import MarkdownView from './MarkdownView';
import { ActionMenu, EmptyState, InlineNotice, SectionCard } from './UiBits';
import { ChapterRail } from './chapterFrame.js';
import { canUsePublicAccess } from './UserPublicAccess';
import { AppStoreIcon, BookIcon, FolderIcon, GamepadIcon, GlobeIcon, LinkIcon, OpenExternalIcon, LogsIcon, PlayIcon, RefreshIcon, SearchIcon, ServerIcon, SettingsIcon, StopIcon, TerminalIcon, TrashIcon } from './Icons';
import { userApi, getErrorMessage, translateMessage } from '../services/api';
import {
  AppIcon, AppDeployFields, DeployExportButton, DeploymentEvents, formatEventTime, deploymentStatusLabel, deploymentTone, deploymentReadiness,
  initialDeployForm, validateDeployForm, DeploymentUpdateBar, AppImageList, AppPostInstall, AppVerifiedBadge, AppLinkRow,
  appGroups, APP_GROUP_LABELS, appCategoryLabel
} from './AppStoreShared';
import { AppOutputValues, AppSettingsPanel, AppLogsPanel } from './AppStoreManage';
import CustomAppModal from './CustomAppModal';
import { openPortalTab } from '../services/portalContext';
import { useAuth } from '../context/AuthContext';
import ChipFilter from './ChipFilter';
import { EditionSlot } from '../editions'; // 1.5.141: place for an edition below the store (empty in UPC)
import { AppShowcase, AppDetailPage, useInstallState } from './AppStoreShowcase'; // 1.5.158
import useUrlTab from '../hooks/useUrlTab';

const TEXT = {
  en: {
    myApps: 'My apps', myAppsHint: 'Installations you started from the App Store.', installApp: 'Install app', openStore: 'Open App Store', noInstalled: 'No apps installed yet', noInstalledText: 'Pick an application in the App Store – the portal sets everything up automatically.',
    catalog: 'Available apps', catalogHint: 'Choose an application. The portal creates a dedicated container, installs the app and sets up public access and credentials automatically.',
    search: 'Search apps…', all: 'All', install: 'Install', details: 'Details', open: 'Open', openSetup: 'Open setup', service: 'App details', retry: 'Retry', remove: 'Remove', deleteApp: 'Delete app', deleteConfirm: 'Delete this app including its container and all data? This cannot be undone.', customApp: 'Custom app', customBadge: 'Custom', editCustom: 'Edit compose file', cancelInstall: 'Cancel installation', cancelConfirm: 'Cancel the installation? The container, Public Access entries and everything created so far will be removed.', cancelling: 'The installation is being cancelled. Everything created so far is removed – this can take a minute.', cancelled: 'The installation was cancelled and everything was removed.', cancelledTitle: 'Installation cancelled', cancelFailed: 'The installation could not be cancelled.', deleteFailed: 'The app could not be deleted.', log: 'Progress',
    noApps: 'No apps available', noAppsText: 'There are currently no applications you can install.', noMatch: 'No app matches your search.',
    unavailable: 'Currently not installable (no cluster with enough resources).', requirements: 'Minimum resources', ports: 'Ports',
    cancel: 'Cancel', installing: 'Installation in progress', failedTitle: 'Installation failed', readyTitle: 'Installation complete', close: 'Close', website: 'Project website',
    started: 'The installation has started. You can close this window – it continues in the background.',
    ready: 'The app is ready.', failed: 'The installation failed.', warnings: 'Finished with warnings – see the progress log.',
    notes: 'Next steps', credentialsHint: 'Generated credentials are stored under App details → Access & SSH.', progress: 'Progress',
    public: 'public', local: 'local only',
    logs: 'Logs', settings: 'Settings', installLog: 'Installation log', appLogs: 'App logs', appSettings: 'App settings', back: 'Back', more: 'More actions', files: 'Files', console: 'Console', gameConsole: 'Game Console', start: 'Start', stop: 'Stop', restart: 'Restart', publicAccess: 'Public Access', powerFailed: 'The action failed.'
  },
  de: {
    myApps: 'Meine Apps', myAppsHint: 'Installationen, die du aus dem App Store gestartet hast.', installApp: 'App installieren', openStore: 'App Store öffnen', noInstalled: 'Noch keine Apps installiert', noInstalledText: 'Wähle eine Anwendung im App Store – das Portal richtet alles automatisch ein.',
    catalog: 'Verfügbare Apps', catalogHint: 'Wähle eine Anwendung. Das Portal erstellt einen eigenen Container, installiert die App und richtet öffentlichen Zugriff und Zugangsdaten automatisch ein.',
    search: 'Apps durchsuchen…', all: 'Alle', install: 'Installieren', details: 'Details', open: 'Öffnen', openSetup: 'Einrichtung öffnen', service: 'App-Details', retry: 'Erneut versuchen', remove: 'Entfernen', deleteApp: 'App löschen', deleteConfirm: 'Diese App inklusive Container und aller Daten löschen? Das kann nicht rückgängig gemacht werden.', customApp: 'Eigene App', customBadge: 'Eigene App', editCustom: 'Compose-Datei bearbeiten', cancelInstall: 'Installation abbrechen', cancelConfirm: 'Installation abbrechen? Der Container, seine öffentlichen Adressen und alles bisher Angelegte werden entfernt.', cancelling: 'Die Installation wird abgebrochen. Alles bisher Angelegte wird entfernt – das kann eine Minute dauern.', cancelled: 'Die Installation wurde abgebrochen und alles wurde entfernt.', cancelledTitle: 'Installation abgebrochen', cancelFailed: 'Die Installation konnte nicht abgebrochen werden.', deleteFailed: 'Die App konnte nicht gelöscht werden.', log: 'Fortschritt',
    noApps: 'Keine Apps verfügbar', noAppsText: 'Aktuell gibt es keine Anwendungen, die du installieren kannst.', noMatch: 'Keine App passt zu deiner Suche.',
    unavailable: 'Derzeit nicht installierbar (kein Cluster mit ausreichend Ressourcen).', requirements: 'Mindestressourcen', ports: 'Ports',
    cancel: 'Abbrechen', installing: 'Installation läuft', failedTitle: 'Installation fehlgeschlagen', readyTitle: 'Installation abgeschlossen', close: 'Schließen', website: 'Projekt-Website',
    started: 'Die Installation wurde gestartet. Du kannst dieses Fenster schließen – sie läuft im Hintergrund weiter.',
    ready: 'Die App ist bereit.', failed: 'Die Installation ist fehlgeschlagen.', warnings: 'Mit Warnungen abgeschlossen – siehe Fortschrittsprotokoll.',
    notes: 'Nächste Schritte', credentialsHint: 'Erzeugte Zugangsdaten findest du unter App-Details → Zugriff & SSH.', progress: 'Fortschritt',
    public: 'öffentlich', local: 'nur lokal',
    logs: 'Logs', settings: 'Einstellungen', installLog: 'Installationsprotokoll', appLogs: 'App-Logs', appSettings: 'App-Einstellungen', back: 'Zurück', more: 'Weitere Aktionen', files: 'Dateien', console: 'Konsole', gameConsole: 'Game Console', start: 'Starten', stop: 'Stoppen', restart: 'Neustarten', publicAccess: 'Public Access', powerFailed: 'Die Aktion ist fehlgeschlagen.'
  }
};

const ACTIVE = ['queued', 'provisioning', 'installing', 'publishing', 'cancelling'];
const CANCELLABLE = ['queued', 'provisioning', 'installing', 'publishing'];

function confirmCancel(deployment, t) {
  return (portalConfirm(`${deployment.appName} · ${deployment.hostname}\n\n${t.cancelConfirm}`, { danger: true }));
}

function resourceSummary(app, language) {
  const de = language === 'de';
  return `${app.minCores} ${de ? (app.minCores === 1 ? 'Kern' : 'Kerne') : (app.minCores === 1 ? 'core' : 'cores')} · ${Math.round(app.minMemoryMb / 1024)} GB RAM · ${app.minDiskGb} GB ${de ? 'Speicher' : 'disk'}`;
}

// 1.5.149: Schritte der App-Installation. Die Phase kommt vom Backend (appStoreService event(phase, …)).
const INSTALL_STEPS = [
  { phases: ['queued', 'provisioning', 'connect'], en: 'Create container', de: 'Container erstellen' },
  { phases: ['network', 'features', 'prerequisites'], en: 'Network and Docker', de: 'Netzwerk und Docker' },
  { phases: ['files', 'pull'], en: 'Load the app', de: 'App laden' },
  { phases: ['start', 'verify'], en: 'Start the app', de: 'App starten' },
  { phases: ['publishing', 'outputs', 'ready'], en: 'Set up access', de: 'Zugang einrichten' }
];

function InstallSteps({ deployment, language }) {
  const de = language === 'de';
  const ready = deployment.status === 'ready';
  const stopped = ['failed', 'cancelled'].includes(deployment.status);
  let current = INSTALL_STEPS.findIndex((step) => step.phases.includes(deployment.phase));
  if (current < 0) {
    const progress = Number(deployment.progress || 0);
    current = progress >= 90 ? 4 : progress >= 80 ? 3 : progress >= 66 ? 2 : progress >= 49 ? 1 : 0;
  }
  return (
    <ol className="app-install-steps">
      {INSTALL_STEPS.map((step, index) => {
        const state = ready || index < current ? 'done' : index === current ? (stopped ? 'failed' : 'active') : 'todo';
        return (
          <li key={step.en} className={`is-${state}`}>
            <i aria-hidden="true">{state === 'done' ? '✓' : state === 'failed' ? '!' : index + 1}</i>
            <span>{de ? step.de : step.en}</span>
          </li>
        );
      })}
    </ol>
  );
}

function DeploymentProgress({ deployment, language, t, onRetry, onCancel, onOpenService, onClose, busy }) {
  const listRef = useRef(null);
  const followRef = useRef(true);
  useEffect(() => {
    const list = listRef.current;
    if (!list || !followRef.current) return;
    window.requestAnimationFrame(() => { list.scrollTop = list.scrollHeight; });
  }, [deployment?.events?.length]);
  const onScroll = () => {
    const list = listRef.current;
    if (list) followRef.current = list.scrollHeight - list.scrollTop - list.clientHeight < 36;
  };
  if (!deployment) return null;
  const notes = language === 'de' ? (deployment.postInstallDe || deployment.postInstallEn) : (deployment.postInstallEn || deployment.postInstallDe);
  return (
    <div className="provisioning-live-view app-store-progress app-install-run">
      {/* 1.5.149: Kopf mit App, Ziel und Prozent, Segmentbalken, darunter die
          Schritte der Installation (aus der Phase des Backends) und das Protokoll. */}
      <div className="app-install-run-head">
        <div>
          <strong>{deployment.appName} · {deployment.hostname}</strong>
          <small>{[deployment.clusterName, deployment.vmid ? `ID ${deployment.vmid}` : '', deployment.ip || ''].filter(Boolean).join(' · ')}</small>
        </div>
        <span className={`status-badge ${deploymentTone(deployment.status)}`}>{deploymentStatusLabel(deployment.status, language)}</span>
        <em className="app-install-run-pct">{deployment.progress || 0}%</em>
      </div>
      <SegmentBar value={deployment.progress || 0} label="Progress" className="progress-bar provisioning-progress" />
      <InstallSteps deployment={deployment} language={language} />
      {CANCELLABLE.includes(deployment.status) ? <div className="inline-notice info" data-persistent="true">{t.started}</div> : null}
      {deployment.status === 'cancelling' ? <div className="inline-notice warning" data-persistent="true">{t.cancelling}</div> : null}
      {deployment.status === 'cancelled' ? <div className={`inline-notice ${deployment.error ? 'warning' : 'info'}`} data-persistent="true">{t.cancelled}{deployment.error ? <small className="provisioning-failure-detail">{deployment.error}</small> : null}</div> : null}
      {deployment.status === 'failed' ? <div className="alert alert-danger" data-persistent="true">{t.failed}{deployment.error ? <small className="provisioning-failure-detail">{translateMessage(deployment.error)}</small> : null}</div> : null}
      {deployment.status === 'ready' && deploymentReadiness(deployment, language) ? (() => {
        const readiness = deploymentReadiness(deployment, language);
        return (
          <div className={`inline-notice ${readiness.tone === 'danger' ? 'danger' : 'warning'} app-readiness-notice is-${readiness.state}`} data-persistent="true">
            <strong>{readiness.state === 'starting' ? <span className="app-readiness-spinner" aria-hidden="true" /> : null}{readiness.label}</strong>
            <span>{readiness.hint}</span>
            {readiness.message ? <code className="app-readiness-log" data-no-i18n="true">{readiness.message}</code> : null}
          </div>
        );
      })() : null}
      {deployment.status === 'ready' && !deploymentReadiness(deployment, language) ? <div className="alert alert-success" data-persistent="true">{t.ready}{deployment.warnings ? <small className="provisioning-failure-detail">{t.warnings}</small> : null}</div> : null}
      {deployment.status === 'ready' && deployment.urls?.length ? (
        <div className="app-store-links">
          {deployment.urls.map((item) => <AppLinkRow key={item.key} item={item} language={language} publicLabel={t.public} localLabel={t.local} />)}
        </div>
      ) : null}
      {deployment.status === 'ready' && (deployment.outputs || []).length ? (
        <AppOutputValues deploymentId={deployment.id} outputs={deployment.outputs} language={language} />
      ) : null}
      {deployment.status === 'ready' && (notes || (deployment.postInstallCommands || []).length) ? (
        <div className="app-store-notes">
          <AppPostInstall notesEn={deployment.postInstallEn} notesDe={deployment.postInstallDe} commands={deployment.postInstallCommands} language={language} title={t.notes} />
          <small className="hint-text">{t.credentialsHint}</small>
        </div>
      ) : null}
      <h4 className="app-install-log-title">{ACTIVE.includes(deployment.status) ? t.progress : t.installLog}</h4>
      {/* 1.5.149: das Protokoll ist ein Log-Feld (Zeit, Meldung) mit Kopierknopf unten rechts statt einzelner Kästen */}
      {(() => {
        const events = deployment.events || [];
        const install = events.filter((event) => !event.afterInstall);
        const later = events.filter((event) => event.afterInstall);
        const text = install.map((event) => {
          const line = `${formatEventTime(event.createdAt, language)}  ${language === 'de' ? event.messageDe : event.messageEn}`;
          return event.level === 'error' && event.technical ? `${line}\n${String(event.technical).replace(/^/gm, '    ')}` : line;
        }).join('\n');
        return (
          <>
            <LogOutput ref={listRef} onScroll={onScroll} className="app-install-log" copyText={text} data-no-i18n="true">{text || '…'}</LogOutput>
            {later.length ? (
              <details className="app-store-notes-disclosure app-store-later-events" open={['updating', 'failed'].includes(deployment.updateStatus) || undefined}>
                <summary>{language === 'de' ? `Updates & Änderungen (${later.length})` : `Updates & changes (${later.length})`}</summary>
                <DeploymentEvents events={later} language={language} />
              </details>
            ) : null}
          </>
        );
      })()}
      {/* 1.5.5: the images only after the installation, below the log */}
      {!ACTIVE.includes(deployment.status) ? <AppImageList images={deployment.images} language={language} /> : null}
      <div className="form-actions">
        {onCancel && CANCELLABLE.includes(deployment.status) ? <button type="button" className="btn-danger" onClick={() => onCancel(deployment)} disabled={busy}>{t.cancelInstall}</button> : null}
        {deployment.retryable ? <button type="button" className="btn-secondary" onClick={() => onRetry(deployment)} disabled={busy}>{t.retry}</button> : null}
        {deployment.resourceId && deployment.status === 'ready' ? <button type="button" className="btn-secondary" onClick={() => onOpenService(deployment.resourceId)}>{t.service}</button> : null}
        {onClose ? <button type="button" className="btn-primary" onClick={onClose}>{t.close}</button> : null}
      </div>
    </div>
  );
}

function AppInstallModal({ app, language, t, takenHostnames, onClose, onDeployed, onOpenService, onStarted, initialMode = 'install' }) {
  const [mode, setMode] = useState(initialMode);
  const { user: installUser } = useAuth();
  // 1.5.147: CT ID only in "Only for me" in UPC (the backend checks it again)
  const vmidChoice = installUser?.portalMode === 'personal' && (installUser?.edition?.id || 'upc') === 'upc';
  const [form, setForm] = useState(() => initialDeployForm(app, app.clusters || [], takenHostnames));
  const [ipamAuto, setIpamAuto] = useState(readIpamAuto()); // 1.5.67
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [deployment, setDeployment] = useState(null);
  const description = language === 'de' ? (app.descriptionDe || app.descriptionEn) : (app.descriptionEn || app.descriptionDe);

  useEffect(() => {
    if (!deployment || !ACTIVE.includes(deployment.status)) return undefined;
    const timer = window.setInterval(async () => {
      try {
        const response = await userApi.getAppStoreDeployment(deployment.id);
        setDeployment(response.data?.deployment || deployment);
        if (!ACTIVE.includes(response.data?.deployment?.status)) onDeployed?.();
      } catch (_) { /* keep last state */ }
    }, 2000);
    return () => window.clearInterval(timer);
  }, [deployment, onDeployed]);

  const submit = async (event) => {
    event.preventDefault();
    const problem = validateDeployForm(app, form, language);
    if (problem) { setError(problem); return; }
    setBusy(true);
    setError('');
    try {
      const response = await userApi.deployAppStoreApp({ appId: app.id, ...form });
      const started = response.data?.deployment || null;
      // 1.5.67: note the app in IP addresses
      if (ipamAuto && window.__upcIpamOff === false && started?.id) userApi.addIpamEntry({ deploymentId: started.id }).catch(() => null);
      // 1.3.136: hand the progress over to the Apps page (opened in the background).
      if (started && onStarted) { onStarted(started); return; }
      setDeployment(started);
      onDeployed?.();
    } catch (err) {
      setError(getErrorMessage(err, language === 'de' ? 'Die Installation konnte nicht gestartet werden.' : 'The installation could not be started.'));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (item) => {
    if (!(await confirmCancel(item, t))) return;
    setBusy(true);
    try {
      const response = await userApi.cancelAppStoreDeployment(item.id);
      setDeployment(response.data?.deployment || item);
    } catch (err) {
      setError(getErrorMessage(err, t.cancelFailed));
    } finally {
      setBusy(false);
    }
  };

  const retry = async (item) => {
    setBusy(true);
    try {
      const response = await userApi.retryAppStoreDeployment(item.id);
      setDeployment(response.data?.deployment || item);
    } catch (err) {
      setError(getErrorMessage(err, 'Retry failed.'));
    } finally {
      setBusy(false);
    }
  };

  if (deployment) {
    return (
      <Modal title={deployment.status === 'failed' ? t.failedTitle : deployment.status === 'ready' ? t.readyTitle : deployment.status === 'cancelled' ? t.cancelledTitle : t.installing} onClose={onClose} className="create-machine-modal app-store-modal app-install-modal">
        {error ? <div className="alert alert-danger">{error}</div> : null}
        <DeploymentProgress deployment={deployment} language={language} t={t} onRetry={retry} onCancel={cancel} onOpenService={(id) => { onClose(); onOpenService(id); }} onClose={onClose} busy={busy} />
      </Modal>
    );
  }

  const head = (
    <div className="app-store-detail-head">
      <AppIcon src={app.logoUrl} name={app.name} size={64} />
      <div>
        <strong>{app.name}</strong>
        <small>{[appCategoryLabel(app.category, language), resourceSummary(app, language)].filter(Boolean).join(' · ')}</small>
        {app.websiteUrl ? <a href={app.websiteUrl} target="_blank" rel="noopener noreferrer">{t.website}</a> : null}
      </div>
    </div>
  );

  if (mode === 'details') {
    return (
      <Modal title={`${t.details}: ${app.name}`} hideTitle onClose={onClose} className="create-machine-modal app-store-modal app-store-details-modal">
        <div className="form-stack">
          {head}
          {description ? <div className="app-store-description"><MarkdownView content={description} language={language} /></div> : null}
          {app.ports?.length ? (
            <p className="upc-modal-hint"><GlobeIcon size={14} /><span>{app.ports.map((port) => `${port.name} · ${port.protocol.toUpperCase()} ${port.targetPort}`).join(', ')}</span></p>
          ) : null}
          <AppPostInstall notesEn={app.postInstallEn} notesDe={app.postInstallDe} commands={app.postInstallCommands} language={language} preview ports={app.ports} slug={app.slug} />
          <AppImageList images={app.images} language={language} />
          {!app.available ? <InlineNotice tone="warning" persistent>{t.unavailable}</InlineNotice> : null}
          <div className="form-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>{t.close}</button>
            <button type="button" className="btn-primary" onClick={() => setMode('install')} disabled={!app.available}>{t.install}</button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={t.install} hideTitle onClose={onClose} className="create-machine-modal app-store-modal app-install-modal">
      <form className="form-stack create-machine-form app-install-form" onSubmit={submit}>
        {head}
        {error ? <div className="alert alert-danger">{error}</div> : null}
        {app.available ? (
          <AppDeployFields app={app} clusters={app.clusters || []} form={form} setForm={setForm} language={language} PortalSelect={PortalSelect} vmidChoice={vmidChoice} sections hideExport />
        ) : <InlineNotice tone="warning" persistent>{t.unavailable}</InlineNotice>}
        {app.available ? <section className="app-install-section app-install-options"><h4>{language === 'de' ? 'Optionen' : 'Options'}</h4><div className="upc-switch-cards"><IpamAutoToggle value={ipamAuto} onChange={setIpamAuto} language={language} /></div></section> : null}
        <div className="form-actions">
          {app.available ? <DeployExportButton app={app} clusters={app.clusters || []} form={form} language={language} className="upc-foot-left" /> : null}
          <button type="button" className="btn-secondary" onClick={initialMode === 'details' ? () => setMode('details') : onClose}>{initialMode === 'details' ? t.back : t.cancel}</button>
          <button type="submit" className="btn-primary" disabled={busy || !app.available}>{busy ? '…' : t.install}</button>
        </div>
      </form>
    </Modal>
  );
}

// 1.5.105: own apps first, then one section per App Store Server (headings only when there is more than one section).
function catalogSections(apps, language) {
  const own = apps.filter((app) => !app.sourceId);
  const bySource = new Map();
  apps.filter((app) => app.sourceId).forEach((app) => {
    if (!bySource.has(app.sourceId)) bySource.set(app.sourceId, { key: `source-${app.sourceId}`, name: app.sourceName, apps: [] });
    bySource.get(app.sourceId).apps.push(app);
  });
  const sections = [];
  if (own.length) sections.push({ key: 'own', title: language === 'de' ? 'Apps dieses Portals' : 'Apps of this portal', apps: own });
  bySource.forEach((entry) => sections.push({ key: entry.key, title: language === 'de' ? `Apps von ${entry.name}` : `Apps from ${entry.name}`, apps: entry.apps }));
  if (sections.length === 1) sections[0].title = '';
  return sections;
}

// 1.3.128: view = 'mine' (Apps: installed apps) or 'store' (App Store catalog).
export default function UserAppStore({ language = 'en', resources = [], onOpenService, onOpenPublicAccess, onChanged, view = 'mine', onOpenStore, onOpenApps, onInstallStarted, openDeploymentOnLoad = null, onDeploymentOpened, customAppsEnabled = false }) {
  const { user: authUser } = useAuth();
  const t = TEXT[language] || TEXT.en;
  const [apps, setApps] = useState([]);
  const [deployments, setDeployments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [selectedApp, setSelectedApp] = useState(null);
  const [openDeployment, setOpenDeployment] = useState(null);
  const [logsFor, setLogsFor] = useState(null);
  const [settingsFor, setSettingsFor] = useState(null);
  const [customModal, setCustomModal] = useState(null); // { id } edit, {} create
  const [busy, setBusy] = useState(false);
  // 1.5.158: showcase with detail pages (APP_STORE_SHOWCASE=0 → grid as before); the open app stands in the address (?app=)
  const [layout, setLayout] = useState('showcase');
  const [detailId, setDetailId] = useUrlTab('', null, 'app');

  const loadDeployments = useCallback(async () => {
    try {
      const response = await userApi.getAppStoreDeployments();
      const next = response.data?.deployments || [];
      setDeployments(next);
    } catch (_) { /* keep list */ }
  }, []);

  // The detail endpoint includes the owner's values read from the app log.
  const openProgress = useCallback(async (deployment) => {
    setOpenDeployment(deployment);
    try {
      const response = await userApi.getAppStoreDeployment(deployment.id);
      if (response.data?.deployment) setOpenDeployment(response.data.deployment);
    } catch (_) { /* keep list data */ }
  }, []);
  // A freshly started installation from the App Store: show its progress here.
  // 1.5.157: the dashboard keeps the started installation until its window is closed
  // (onDeploymentOpened runs on close), so a re-mount of this page while the tab
  // switches still shows the window; it stays open until it is clicked away.
  const shownOnLoadRef = useRef(null);
  useEffect(() => {
    if (!openDeploymentOnLoad) { shownOnLoadRef.current = null; return; }
    if (shownOnLoadRef.current === openDeploymentOnLoad.id) return;
    shownOnLoadRef.current = openDeploymentOnLoad.id;
    // 1.3.143: show the new installation in the list right away (not only
    // after the next refresh) and load the current list in the background.
    setDeployments((current) => (current.some((item) => item.id === openDeploymentOnLoad.id) ? current : [openDeploymentOnLoad, ...current]));
    openProgress(openDeploymentOnLoad);
    loadDeployments();
  }, [openDeploymentOnLoad, openProgress, loadDeployments]);
  const closeProgress = useCallback(() => {
    setOpenDeployment(null);
    if (openDeploymentOnLoad) onDeploymentOpened?.();
  }, [openDeploymentOnLoad, onDeploymentOpened]);

  // The progress popup polls its installation more often than the list:
  // mirror every update into the list behind it.
  useEffect(() => {
    if (!openDeployment?.id) return;
    setDeployments((current) => {
      const index = current.findIndex((item) => item.id === openDeployment.id);
      if (index === -1) return [openDeployment, ...current];
      if (current[index] === openDeployment) return current;
      const next = current.slice();
      next[index] = { ...current[index], ...openDeployment };
      return next;
    });
  }, [openDeployment]);

  useEffect(() => {
    if (!openDeployment) return undefined;
    const busyState = ACTIVE.includes(openDeployment.status) || ['checking', 'updating'].includes(openDeployment.updateStatus);
    if (!busyState) return undefined;
    const timer = window.setInterval(async () => {
      try {
        const response = await userApi.getAppStoreDeployment(openDeployment.id);
        if (response.data?.deployment) setOpenDeployment(response.data.deployment);
      } catch (_) { /* keep */ }
    }, 3000);
    return () => window.clearInterval(timer);
  }, [openDeployment]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [catalogRes, deploymentsRes] = await Promise.all([userApi.getAppStoreCatalog(), userApi.getAppStoreDeployments()]);
      setApps(catalogRes.data?.apps || []);
      setLayout(catalogRes.data?.layout === 'grid' ? 'grid' : 'showcase');
      setDeployments(deploymentsRes.data?.deployments || []);
      // Check installed apps for updates in the background; the list refreshes
      // automatically while checks are running.
      userApi.checkAllAppStoreUpdates().then((response) => { if (response.data?.started) loadDeployments(); }).catch(() => {});
    } catch (err) {
      setError(getErrorMessage(err, language === 'de' ? 'Der App Store konnte nicht geladen werden.' : 'The App Store could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, [language, loadDeployments]);

  useEffect(() => { load(); }, [load]);

  const hasActive = deployments.some((item) => ACTIVE.includes(item.status) || ['checking', 'updating'].includes(item.updateStatus));
  const hasStarting = deployments.some((item) => item.status === 'ready' && item.readiness === 'starting');
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') loadDeployments();
    }, hasActive ? 3000 : (hasStarting ? 5000 : 20000));
    return () => window.clearInterval(timer);
  }, [hasActive, hasStarting, loadDeployments]);

  const previousActive = useRef(hasActive);
  useEffect(() => {
    if (previousActive.current && !hasActive) onChanged?.();
    previousActive.current = hasActive;
  }, [hasActive, onChanged]);

  const grouping = useMemo(() => appGroups(apps), [apps]);
  const categories = grouping.groups.map(([key]) => key);
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return apps.filter((app) => (!category || grouping.groupOf(app) === category) && (!needle || [app.name, app.category, app.summaryEn, app.summaryDe, app.slug].join(' ').toLowerCase().includes(needle)));
  }, [apps, query, category, grouping]);
  const installState = useInstallState(deployments);
  const detailApp = view === 'store' && layout === 'showcase' && detailId ? apps.find((app) => String(app.id) === String(detailId)) || null : null;
  // opening or leaving a detail page starts at the top (the page can scroll in the main area, not the window)
  const detailKey = detailApp ? detailApp.id : '';
  useEffect(() => {
    if (view !== 'store') return;
    window.scrollTo?.(0, 0);
    let node = document.querySelector('.app-store-page');
    while (node) { if (node.scrollTop) node.scrollTop = 0; node = node.parentElement; }
  }, [detailKey, view]);
  const takenHostnames = useMemo(() => [...resources.map((item) => item.name), ...deployments.map((item) => item.hostname)], [resources, deployments]);

  const cancelInstall = async (deployment) => {
    if (!(await confirmCancel(deployment, t))) return;
    setBusy(true);
    setError('');
    try {
      const response = await userApi.cancelAppStoreDeployment(deployment.id);
      if (openDeployment) setOpenDeployment(response.data?.deployment || deployment);
      await loadDeployments();
    } catch (err) {
      setError(getErrorMessage(err, t.cancelFailed));
    } finally {
      setBusy(false);
    }
  };

  const retry = async (deployment) => {
    setBusy(true);
    setError('');
    try {
      const response = await userApi.retryAppStoreDeployment(deployment.id);
      if (openDeployment) setOpenDeployment(response.data?.deployment || deployment);
      await loadDeployments();
    } catch (err) {
      setError(getErrorMessage(err, 'Retry failed.'));
    } finally {
      setBusy(false);
    }
  };

  const dismiss = async (deployment) => {
    setBusy(true);
    try {
      await userApi.dismissAppStoreDeployment(deployment.id);
      await loadDeployments();
    } catch (err) {
      setError(getErrorMessage(err, 'The entry could not be removed.'));
    } finally {
      setBusy(false);
    }
  };

  // 1.3.111: apps are managed here directly – start/stop/restart their container.
  const [powerBusy, setPowerBusy] = useState(null);
  const resourceFor = (deployment) => (deployment.resourceId ? resources.find((item) => String(item.id) === String(deployment.resourceId)) || null : null);
  const runPower = async (deployment, action) => {
    if (powerBusy) return;
    if (!(await confirmPower(action, deployment.appName, language === 'de'))) return; // 1.5.158
    setPowerBusy(`${deployment.id}:${action}`);
    setError('');
    try {
      await userApi.powerAction(deployment.resourceId, action);
      const want = action === 'stop' ? 'stop' : 'run';
      for (let attempt = 0; attempt < 15; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, attempt === 0 ? 800 : 1200));
        const next = await onChanged?.();
        const list = Array.isArray(next) ? next : null;
        const current = list ? list.find((item) => String(item.id) === String(deployment.resourceId)) : null;
        if (!list || (current && String(current.status || '').toLowerCase().includes(want) && (action !== 'reboot' || attempt >= 2))) break;
      }
    } catch (err) {
      setError(getErrorMessage(err, t.powerFailed));
    } finally {
      setPowerBusy(null);
      loadDeployments();
    }
  };

  // App with a container (ready or failed): delete the service (same path as
  // deleting it under Services), then remove the installation entry.
  const deleteFailed = async (deployment) => {
    if (!(await portalConfirm(`${deployment.appName} · ${deployment.hostname}\n\n${t.deleteConfirm}`, { danger: true }))) return;
    setBusy(true);
    setError('');
    try {
      // Deleting the service also removes its App Store entry.
      await userApi.deleteMachine(deployment.resourceId);
      await loadDeployments();
      onChanged?.();
    } catch (err) {
      setError(getErrorMessage(err, t.deleteFailed));
      await loadDeployments().catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  const progressModal = (
      openDeployment ? (
        <Modal title={openDeployment.status === 'failed' ? t.failedTitle : openDeployment.status === 'ready' ? t.readyTitle : openDeployment.status === 'cancelled' ? t.cancelledTitle : t.installing} onClose={closeProgress} className="create-machine-modal app-store-modal app-install-modal">
          <DeploymentProgress deployment={openDeployment} language={language} t={t} onRetry={retry} onCancel={cancelInstall} onOpenService={(id) => { closeProgress(); onOpenService?.(id); }} onClose={closeProgress} busy={busy} />
        </Modal>
      ) : null
  );

  const mineActions = (onOpenStore || customAppsEnabled) ? (
    <div className="app-store-mine-actions">
      {customAppsEnabled ? <button type="button" className="btn-secondary" onClick={() => setCustomModal({})}>{t.customApp}</button> : null}
      {onOpenStore ? <button type="button" className="btn-primary" onClick={onOpenStore}>{t.installApp}</button> : null}
    </div>
  ) : null;

  const customModalNode = customModal ? (
    <CustomAppModal
      language={language}
      deploymentId={customModal.id || null}
      takenHostnames={takenHostnames}
      onClose={() => setCustomModal(null)}
      onSaved={() => loadDeployments()}
      onStarted={(deployment) => { setCustomModal(null); if (deployment) setOpenDeployment(deployment); loadDeployments(); onChanged?.(); }}
    />
  ) : null;

  if (loading) return <>{<PageSkeleton variant="apps" />}{progressModal}</>;

  return (
    <div className="app-store-page">
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}

      {view === 'mine' && !deployments.length ? (
        <SectionCard title={t.myApps} subtitle={t.myAppsHint} className="app-store-deployments-card" action={mineActions}>
          <EmptyState title={t.noInstalled} text={t.noInstalledText} action={onOpenStore ? <button type="button" className="btn-primary" onClick={onOpenStore}>{t.openStore}</button> : null} />
        </SectionCard>
      ) : null}

      {view === 'mine' && deployments.length ? (
        <SectionCard title={t.myApps} subtitle={t.myAppsHint} className="app-store-deployments-card" action={mineActions}>
          <div className="app-store-deployment-list">
            {deployments.map((deployment) => (
              <article
                key={deployment.id}
                className={`app-store-deployment status-${deployment.status} ${deployment.status === 'ready' && deployment.resourceId ? 'is-clickable' : ''}`}
                // 1.3.119: click the app row to open its details (like servers); controls keep their own action.
                onClick={(event) => {
                  if (deployment.status !== 'ready' || !deployment.resourceId) return;
                  if (event.target.closest('a, button, input, label, select, [role="menu"], .action-menu, .app-store-update-bar')) return;
                  onOpenService?.(deployment.resourceId);
                }}
              >
                <AppIcon src={deployment.appLogoUrl} name={deployment.appName} size={44} />
                <div className="app-store-deployment-main">
                  <div className="app-store-deployment-title">
                    <strong>{deployment.appName}</strong>
                    {deployment.custom ? <span className="pill pill-neutral app-store-custom-pill">{t.customBadge}</span> : null}
                    {(() => {
                      // A finished app whose container is not running is shown as stopped, not "Ready".
                      const resource = resourceFor(deployment);
                      const stopped = deployment.status === 'ready' && resource && resource.status && !String(resource.status).toLowerCase().includes('run');
                      const readiness = deploymentReadiness(deployment, language);
                      if (stopped) return <span className="status-badge danger">{language === 'de' ? 'Gestoppt' : 'Stopped'}</span>;
                      if (readiness) return <span className={`status-badge ${readiness.tone} app-readiness-badge is-${readiness.state}`} title={readiness.hint}>{readiness.state === 'starting' ? <span className="app-readiness-spinner" aria-hidden="true" /> : null}{readiness.label}</span>;
                      return <span className={`status-badge ${deploymentTone(deployment.status)}`}>{deploymentStatusLabel(deployment.status, language)}</span>;
                    })()}
                  </div>
                  <small>{deployment.hostname} · {deployment.clusterName}</small>
                  {(() => {
                    const readiness = deploymentReadiness(deployment, language);
                    const resource = resourceFor(deployment);
                    const stopped = resource && resource.status && !String(resource.status).toLowerCase().includes('run');
                    if (!readiness || stopped || !readiness.message) return null;
                    return <small className="app-readiness-line" data-no-i18n="true" title={readiness.message}>{readiness.message}</small>;
                  })()}
                  {deployment.setupPending && deployment.setupUrl && deployment.readiness === 'ready' ? <small className="app-readiness-line">{language === 'de' ? 'Zuerst die Einrichtung abschließen. „Öffnen“ funktioniert erst danach.' : 'Finish the setup first. "Open" works after that.'}</small> : null}
                  {ACTIVE.includes(deployment.status) ? <SegmentBar value={deployment.progress || 0} size="small" label="Progress" className="progress-bar" /> : null}
                  {deployment.status === 'failed' && deployment.error ? <small className="app-store-error-line">{translateMessage(deployment.error)}</small> : null}
                </div>
                <div className="app-store-deployment-actions">
                  {/* One visible main action, everything else in the "⋯" menu. */}
                  {ACTIVE.includes(deployment.status) ? <button type="button" className="btn-secondary btn-small" onClick={() => openProgress(deployment)}>{t.log}</button> : null}
                  {CANCELLABLE.includes(deployment.status) ? <button type="button" className="btn-danger btn-small" onClick={() => cancelInstall(deployment)} disabled={busy}>{t.cancelInstall}</button> : null}
                  {(() => {
                    if (deployment.status !== 'ready' || !deployment.resourceId) return null;
                    const resource = resourceFor(deployment);
                    const isRunning = !resource || String(resource.status || '').toLowerCase().includes('run');
                    const canPower = !!resource?.capabilities?.canPower;
                    if (!isRunning && canPower) {
                      return <button type="button" className="btn-primary btn-small" onClick={() => runPower(deployment, 'start')} disabled={!!powerBusy}>{powerBusy === `${deployment.id}:start` ? '…' : t.start}</button>;
                    }
                    // While the app is still starting, "Open" would only show an error page.
                    if (deployment.readiness === 'starting' || deployment.readiness === 'failed') {
                      return deployment.hasSettings
                        ? <button type="button" className="btn-secondary btn-small" onClick={() => setLogsFor(deployment)}>{t.logs}</button>
                        : <button type="button" className="btn-secondary btn-small" onClick={() => onOpenService?.(deployment.resourceId)}>{t.service}</button>;
                    }
                    // 1.4.69: setup page first, the app itself next to it (switches once it answers).
                    if (deployment.setupPending && deployment.setupUrl) {
                      return <>
                        <a className="btn-primary btn-small" href={deployment.setupUrl} target="_blank" rel="noopener noreferrer">{t.openSetup}</a>
                        {deployment.publicUrl ? <a className="btn-secondary btn-small" href={deployment.publicUrl} target="_blank" rel="noopener noreferrer">{t.open}</a> : null}
                      </>;
                    }
                    if (deployment.publicUrl) return <a className="btn-primary btn-small" href={deployment.publicUrl} target="_blank" rel="noopener noreferrer">{t.open}</a>;
                    return <button type="button" className="btn-secondary btn-small" onClick={() => onOpenService?.(deployment.resourceId)}>{t.service}</button>;
                  })()}
                  {deployment.retryable ? <button type="button" className="btn-secondary btn-small" onClick={() => retry(deployment)} disabled={busy}>{t.retry}</button> : null}
                  {!ACTIVE.includes(deployment.status) ? (
                    <ActionMenu
                      label={t.more}
                      items={(() => {
                        const resource = resourceFor(deployment);
                        const ready = deployment.status === 'ready' && !!deployment.resourceId;
                        const canPower = ready && !!resource?.capabilities?.canPower;
                        const isRunning = !resource || String(resource.status || '').toLowerCase().includes('run');
                        return [
                        canPower && isRunning ? { key: 'restart', label: t.restart, icon: <RefreshIcon size={16} />, onClick: () => runPower(deployment, 'reboot'), disabled: !!powerBusy } : null,
                        canPower && isRunning ? { key: 'stop', label: t.stop, icon: <StopIcon size={16} />, onClick: () => runPower(deployment, 'stop'), disabled: !!powerBusy } : null,
                        canPower && !isRunning ? { key: 'start', label: t.start, icon: <PlayIcon size={16} />, onClick: () => runPower(deployment, 'start'), disabled: !!powerBusy } : null,
                        canPower ? { separator: true } : null,
                        ready ? { key: 'service', label: t.service, icon: <ServerIcon size={16} />, onClick: () => onOpenService?.(deployment.resourceId) } : null,
                        ready && deployment.setupUrl && !deployment.setupPending ? { key: 'setup', label: t.openSetup, icon: <OpenExternalIcon size={16} />, onClick: () => window.open(deployment.setupUrl, '_blank', 'noopener,noreferrer') } : null,
                        ready && onOpenPublicAccess && canUsePublicAccess(resource) ? { key: 'public-access', label: t.publicAccess, icon: <GlobeIcon size={16} />, onClick: () => onOpenPublicAccess(deployment.resourceId) } : null,
                        // 1.5.149: settings and logs live in the app details (no separate popup any more)
                        deployment.hasSettings && ready ? { key: 'settings', label: t.settings, icon: <SettingsIcon size={16} />, onClick: () => onOpenService?.(deployment.resourceId, 'settings') } : null, // 1.5.153: straight to the menu entry „Settings“
                        // 1.5.153: Game Console (command from the App Store recipe, typed after the login)
                        deployment.gameConsole && deployment.resourceId && deployment.status === 'ready' ? { key: 'game-console', label: t.gameConsole, icon: <GamepadIcon size={16} />, onClick: () => openPortalTab(`/console/${deployment.resourceId}?game=1`) } : null,
                        deployment.resourceId && deployment.status === 'ready' ? { key: 'console', label: t.console, icon: <TerminalIcon size={16} />, onClick: () => openPortalTab(`/console/${deployment.resourceId}`) } : null,
                        deployment.fileManager ? { key: 'files', label: t.files, icon: <FolderIcon size={16} />, onClick: () => openPortalTab(`/apps/${deployment.id}/files`) } : null,
                        deployment.custom && deployment.resourceId && ['ready', 'failed'].includes(deployment.status) ? { key: 'edit-custom', label: t.editCustom, icon: <SettingsIcon size={16} />, onClick: () => setCustomModal({ id: deployment.id }), disabled: ['checking', 'updating'].includes(deployment.updateStatus) } : null,
                        { key: 'install-log', label: t.installLog, icon: <BookIcon size={16} />, onClick: () => openProgress(deployment) },
                        { separator: true },
                        ['failed', 'cancelled'].includes(deployment.status) && !deployment.resourceId ? { key: 'remove', label: t.remove, icon: <TrashIcon size={16} />, onClick: () => dismiss(deployment), disabled: busy } : null,
                        ['failed', 'ready'].includes(deployment.status) && deployment.resourceId ? { key: 'delete', label: t.deleteApp, icon: <TrashIcon size={16} />, danger: true, onClick: () => deleteFailed(deployment), disabled: busy || ['checking', 'updating'].includes(deployment.updateStatus) } : null
                        ];
                      })()}
                    />
                  ) : null}
                </div>
                <DeploymentUpdateBar
                  deployment={deployment}
                  language={language}
                  actions={{ check: userApi.checkAppStoreDeploymentUpdates, update: userApi.updateAppStoreDeployment, setAuto: userApi.setAppStoreDeploymentAutoUpdate }}
                  onChanged={() => loadDeployments()}
                />
              </article>
            ))}
          </div>
        </SectionCard>
      ) : null}

      {view === 'store' && detailApp ? (
        <AppDetailPage app={detailApp} state={installState.get(Number(detailApp.id))} language={language} onBack={() => setDetailId('')} onInstall={(app) => setSelectedApp({ app, mode: 'install' })} />
      ) : null}

      {view === 'store' && layout === 'showcase' && !detailApp ? (
        <div className="asx-page">
          {apps.length ? (
            <div className="app-store-toolbar app-store-admin-toolbar asx-toolbar">
              <label className="app-store-search">
                <SearchIcon size={16} />
                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t.search} aria-label={t.search} />
              </label>
              {onOpenApps && deployments.length ? <div className="toolbar-end"><button type="button" className="btn-secondary" onClick={onOpenApps}>{t.myApps} ({deployments.length})</button></div> : null}
            </div>
          ) : null}
          {categories.length ? (
            <ChapterRail nested={false} head={false} label={language === 'de' ? 'Kategorie' : 'Category'} tabs={[{ key: '', label: t.all, iconKey: 'all' }, ...categories.map((item) => ({ key: item, label: APP_GROUP_LABELS[language === 'de' ? 'de' : 'en'][item] }))]} active={category} onChange={setCategory}>
              <ChipFilter
                label={language === 'de' ? 'Kategorie' : 'Category'}
                value={category}
                onChange={setCategory}
                className="asx-pills"
                options={[{ value: '', label: t.all, count: apps.length }, ...categories.map((item) => ({ value: item, label: APP_GROUP_LABELS[language === 'de' ? 'de' : 'en'][item], count: apps.filter((app) => grouping.groupOf(app) === item).length }))]}
              />
            </ChapterRail>
          ) : null}
          {!apps.length ? <EmptyState title={t.noApps} text={t.noAppsText} /> : (
            <AppShowcase apps={apps} filtered={filtered} grouping={grouping} categories={categories} category={category} setCategory={setCategory} query={query}
              installState={installState} language={language} onDetails={(app) => setDetailId(String(app.id))} onInstall={(app) => setSelectedApp({ app, mode: 'install' })} />
          )}
          <EditionSlot name="appStoreFoot" user={authUser} language={language} />
        </div>
      ) : null}

      {view === 'store' && layout === 'grid' ? (
      <SectionCard title={t.catalog} subtitle={t.catalogHint} className="app-store-catalog-card" action={onOpenApps && deployments.length ? <button type="button" className="btn-secondary" onClick={onOpenApps}>{t.myApps} ({deployments.length})</button> : null}>
        {apps.length ? (
          <div className="app-store-toolbar app-store-admin-toolbar">
            <label className="app-store-search">
              <SearchIcon size={16} />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t.search} />
            </label>
            {categories.length ? (
              // 1.5.156: inside a window with its own side menu the categories stand in the side menu
              <ChapterRail nested={false} head={false} label={language === 'de' ? 'Kategorie' : 'Category'} tabs={[{ key: '', label: t.all, iconKey: 'all' }, ...categories.map((item) => ({ key: item, label: APP_GROUP_LABELS[language === 'de' ? 'de' : 'en'][item] }))]} active={category} onChange={setCategory}>
              <ChipFilter
                label={language === 'de' ? 'Kategorie' : 'Category'}
                value={category}
                onChange={setCategory}
                options={[{ value: '', label: t.all }, ...categories.map((item) => ({ value: item, label: APP_GROUP_LABELS[language === 'de' ? 'de' : 'en'][item] }))]}
              />
              </ChapterRail>
            ) : null}
          </div>
        ) : null}
        {!apps.length ? <EmptyState title={t.noApps} text={t.noAppsText} /> : null}
        {apps.length && !filtered.length ? <EmptyState title={t.noMatch} text="" /> : null}
        {/* 1.5.105: apps from App Store Servers are shown apart from the administrators' own apps */}
        {catalogSections(filtered, language).map((section) => (
          <div key={section.key} className="app-store-source-section">
            {section.title ? <h3 className="app-store-source-head">{section.title}</h3> : null}
            <div className="app-store-grid">
              {section.apps.map((app) => (
                <article key={app.id} className={`app-store-card ${app.available ? '' : 'unavailable'}`} tabIndex={app.available ? undefined : 0} aria-describedby={app.available ? undefined : `app-unavailable-${app.id}`}>
                  <div className="app-store-card-head">
                    <AppIcon src={app.logoUrl} name={app.name} size={52} />
                    <div>
                      <h3>{app.name}</h3>
                      {app.category ? <span className="app-store-category">{appCategoryLabel(app.category, language)}</span> : null}
                    </div>
                    {app.verified ? <AppVerifiedBadge language={language} /> : null}
                  </div>
                  <p>{(language === 'de' ? (app.summaryDe || app.summaryEn) : (app.summaryEn || app.summaryDe)) || ' '}</p>
                  <small className="app-store-requirements">{t.requirements}: {resourceSummary(app, language)}</small>
                  <div className="app-store-card-actions">
                    <button type="button" className="btn-secondary btn-small" onClick={() => setSelectedApp({ app, mode: 'details' })}>{t.details}</button>
                    <button type="button" className="btn-primary btn-small" onClick={() => setSelectedApp({ app, mode: 'install' })} disabled={!app.available}>{t.install}</button>
                  </div>
                  {!app.available ? <span className="app-store-unavailable-tip" role="tooltip" id={`app-unavailable-${app.id}`}>{t.unavailable}</span> : null}
                </article>
              ))}
            </div>
          </div>
        ))}
        <EditionSlot name="appStoreFoot" user={authUser} language={language} />
      </SectionCard>
      ) : null}

      {selectedApp ? (
        <AppInstallModal
          key={`${selectedApp.app.id}-${selectedApp.mode}`}
          app={selectedApp.app}
          initialMode={selectedApp.mode}
          language={language}
          t={t}
          takenHostnames={takenHostnames}
          onClose={() => { setSelectedApp(null); loadDeployments(); }}
          onDeployed={() => { loadDeployments(); onChanged?.(); }}
          onStarted={onInstallStarted ? (started) => { setSelectedApp(null); onChanged?.(); onInstallStarted(started); } : undefined}
          onOpenService={(id) => onOpenService?.(id)}
        />
      ) : null}

      {progressModal}
      {customModalNode}

      {logsFor ? (
        <Modal title={`${t.appLogs} · ${logsFor.appName}`} onClose={() => setLogsFor(null)} className="create-machine-modal app-store-modal app-store-wide-modal">
          <AppLogsPanel deploymentId={logsFor.id} language={language} />
          <div className="form-actions"><button type="button" className="btn-primary" onClick={() => setLogsFor(null)}>{t.close}</button></div>
        </Modal>
      ) : null}

      {settingsFor ? (
        <Modal title={`${t.appSettings} · ${settingsFor.appName}`} onClose={() => setSettingsFor(null)} className="create-machine-modal app-store-modal">
          <AppSettingsPanel deploymentId={settingsFor.id} language={language} onApplied={() => loadDeployments()} />
          <div className="form-actions"><button type="button" className="btn-secondary" onClick={() => setSettingsFor(null)}>{t.close}</button></div>
        </Modal>
      ) : null}
    </div>
  );
}
