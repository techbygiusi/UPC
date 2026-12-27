import React, { useCallback, useEffect, useMemo, useState } from 'react';
import SegmentBar from '../components/SegmentBar';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { settingsSearchItems, pageSettingsSearchItems, adminPagesFor, setupHintItem, goToSetting, appStoreSetupProblem, runQueuedSettingJump, placePath, searchPath } from '../utils/settingsSearch';
import { resourceActionItems, openActionItems } from '../utils/searchActions'; // 1.5.149
import OverviewBoard from '../components/OverviewBoard';
import { USER_TILES, ServerTile, tileModules, tileModuleType, useDashboardTiles } from '../components/dashboard/DashboardTiles'; // 1.5.149
import PortalShell from '../components/PortalShell';
import { rememberSearchVisit } from '../components/GlobalSearch';
import PageSkeleton from '../components/PageSkeleton';
import ServiceLogo from '../components/ServiceLogo';
import ResourceIconPicker from '../components/ResourceIconPicker'; // 1.5.120
import { ServerIcon, SettingsIcon, HomeIcon, UserIcon, ClockIcon, SearchIcon, ConsoleTypeIcon, LinkIcon, OpenExternalIcon, GlobeIcon, LogsIcon, BackupIcon, AppStoreIcon, ChevronRightIcon, StoreIcon, BookIcon, NetworkIcon, RackIcon } from '../components/Icons';
import { KeyIcon, FolderIcon, PatchIcon } from '../components/Icons';
import PatchManagement from '../components/PatchManagement';
import BackupCenter, { GuestSnapshots } from '../components/BackupCenter'; // 1.5.102
import { useClusterHealth, clusterModules } from '../components/ClusterOverview';
import { ActionMenu, Breadcrumb, DetailPanel, EmptyState, InlineNotice, SectionCard, StatCard, StatusBadge, statusLabel } from '../components/UiBits';
import useUrlTab from '../hooks/useUrlTab'; // 1.5.158
import { rowOpen } from '../utils/rowOpen';
import { confirmPower } from '../utils/confirmPower';
import { useLeaveGuard } from '../components/FloatingSave';
import PortalSelect from '../components/PortalSelect';
import { useAuth } from '../context/AuthContext';
import { userApi, adminApi, getErrorMessage } from '../services/api';
import { readStoredLanguage, storeLanguage } from '../components/LanguageSwitch';
import AvatarSettingsPanel from '../components/AvatarSettingsPanel';
import AccountEmailSettingsPanel from '../components/AccountEmailSettingsPanel';
import AccountPasswordSettingsPanel from '../components/AccountPasswordSettingsPanel';
import MfaSettingsPanel from '../components/MfaSettingsPanel';
import SessionsPanel from '../components/SessionsPanel';
import NotificationSettingsPanel from '../components/NotificationSettingsPanel';
import NetworkSettingsPanel from '../components/NetworkSettingsPanel';
import SshKeysSettingsPanel from '../components/SshKeysSettingsPanel';
import { OidcLinkPanel } from '../components/OidcSettingsPanels';
import AppearanceSettingsSection from '../components/AppearanceSettingsSection';
import { SettingsPage, SettingsSection, SettingsField, SettingsMessage } from '../components/SettingsLayout';
import CreateMachineModal from '../components/CreateMachineModal';
import CloneServerForm from '../components/CloneServerForm';
import UserLogs from '../components/UserLogs';
import UserTasks from '../components/UserTasks';
import UserIpam from '../components/ipam/UserIpam';
import UserRacks from '../components/racks/UserRacks';
import FeatureSettingsSection from '../components/FeatureSettingsSection';
import SearchSettingsSection from '../components/SearchSettingsSection'; // 1.5.149
import KeyboardShortcutsSection from '../components/KeyboardShortcutsSection'; // 1.5.157
import UserAddServerModal from '../components/ipam/UserAddServerModal';
import { ExternalServerDetail, externalAsResource, isExternalId, useExternalServers } from '../components/external/ExternalServers'; // 1.5.158
import UserBackups from '../components/UserBackups';
import UserPublicAccess, { canUsePublicAccess } from '../components/UserPublicAccess';
import UserAppStore from '../components/UserAppStore';
import { AppSettingsPanel, AppLogsPanel } from '../components/AppStoreManage'; // 1.5.149: app settings and logs in the app details
import ResourceAccessDetails from '../components/ResourceAccessDetails';
import ResourceSshKeys from '../components/ResourceSshKeys';
import { InstallLogView } from '../components/InstallLog';
import ResourceSharing from '../components/ResourceSharing';
import ResourceOwnershipTransfer from '../components/ResourceOwnershipTransfer';
import ResourceResize from '../components/ResourceResize';
import ResourceAutostart from '../components/ResourceAutostart';
import { useTheme } from '../components/ThemeButton';
import { copyTextToClipboard } from '../utils/clipboard';
import HermesChatBubble from '../components/HermesChatBubble';
import HelpApp from '../components/help/HelpApp';
import Modal from '../components/Modal';
import { CopyIcon } from '../components/Icons';
import { editionNavItems, renderEditionTab, isEditionTab, useEditionRefresh, EditionShell, withEditionOverview } from '../editions'; // 1.5.140, 1.5.141: refresh
import { openPortalTab } from '../services/portalContext';
import { useChapterTabs, useChapterPicker } from '../components/chapterFrame.js';

const USER_DASHBOARD_TABS = new Set([
  'help', // 1.4.154: user documentation (not in the menu)
  'dashboard',
  'services',
  'apps',
  'appstore',
  'public-access',
  'backups',
  'logs',
  'tasks',
  'ipam', // 1.5.67
  'racks', // 1.5.69
  'updates', // 1.5.96
  'settings'
]);

function formatBytes(value) {
  const bytes = Number(value || 0);
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let index = 0;
  let current = bytes;
  while (current >= 1024 && index < units.length - 1) {
    current /= 1024;
    index += 1;
  }
  return `${current.toFixed(current >= 10 || index === 0 ? 0 : 1)} ${units[index]}`;
}

function formatUptime(seconds) {
  const total = Number(seconds || 0);
  if (!Number.isFinite(total) || total <= 0) return '—';
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

// 1.3.112: apps (App Store) and servers are shown separately on the user side.
const isAppResource = (resource) => Boolean(resource?.appStoreApp);

function resourceTypeLabel(resource) {
  const raw = String(resource?.resourceType || resource?.type || '').toLowerCase();
  // 1.5.27: German label also inside composed texts (cards said "Virtual machine" in German)
  if (raw === 'qemu' || raw === 'vm') return readStoredLanguage() === 'de' ? 'Virtuelle Maschine' : 'Virtual machine';
  if (raw === 'lxc' || raw === 'ct') return 'Container';
  if (raw === 'website') return 'Website';
  if (raw === 'external') return readStoredLanguage() === 'de' ? 'Externer Server' : 'External server'; // 1.5.158
  return raw ? raw.toUpperCase() : 'Server';
}

function servicePrimaryUrl(resource) {
  return resource.publicUrl || resource.webUrl || '';
}

function percent(value, max) {
  const current = Number(value || 0);
  const total = Number(max || 0);
  if (!Number.isFinite(current) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.min(Math.max((current / total) * 100, 0), 100);
}

function cpuPercent(resource) {
  const value = Number(resource.cpu || 0);
  return value <= 1 ? Math.min(Math.max(value * 100, 0), 100) : Math.min(Math.max(value, 0), 100);
}

function isLxcResource(resource) {
  const type = String(resource?.resourceType || resource?.type || '').toLowerCase();
  return type === 'lxc' || type === 'ct' || type === 'container';
}

function allocatedStorageBytes(resource) {
  const configured = (Array.isArray(resource?.disks) ? resource.disks : [])
    .reduce((sum, disk) => sum + Number(disk?.maxdisk || 0), 0);
  return configured > 0 ? configured : Number(resource?.maxdisk || 0);
}

function chartValues(history, field, fallback) {
  const values = (Array.isArray(history) ? history : [])
    .map((point) => Number(point?.[field]))
    .filter((value) => Number.isFinite(value))
    .map((value) => Math.min(Math.max(value, 0), 100));
  if (values.length >= 2) return values.slice(-48);
  const safeFallback = Math.min(Math.max(Number(fallback || 0), 0), 100);
  return [safeFallback, safeFallback];
}

// 1.4.35: small generic glyphs for the overview stats.
function StatGlyph({ kind }) {
  const common = { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true };
  if (kind === 'cpu') return <svg {...common}><rect x="6" y="6" width="12" height="12" rx="2" /><rect x="9.5" y="9.5" width="5" height="5" rx="1" /><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" /></svg>;
  if (kind === 'ram') return <svg {...common}><rect x="3" y="7" width="18" height="9" rx="1.5" /><path d="M7 10v3M11 10v3M15 10v3M6 16v2M10 16v2M14 16v2M18 16v2" /></svg>;
  if (kind === 'disk') return <svg {...common}><ellipse cx="12" cy="6" rx="7" ry="2.5" /><path d="M5 6v12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6" /><path d="M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5" /></svg>;
  return <ClockIcon size={18} />;
}

function MetricSparkline({ label, value, history, field, large = false }) {
  const values = chartValues(history, field, value);
  const width = 100;
  const height = large ? 46 : 34;
  const line = values.map((item, index) => {
    const x = values.length === 1 ? width : (index / (values.length - 1)) * width;
    const y = height - (item / 100) * (height - 4) - 2;
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  }).join(' ');
  const area = `0,${height} ${line} ${width},${height}`;

  return (
    <div className={`metric-sparkline ${large ? 'large' : ''}`}>
      <div className="metric-sparkline-head"><span>{label}</span><strong>{Number(value || 0).toFixed(1)}%</strong></div>
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={`${label} usage over the last hour`}>
        <polygon className="metric-sparkline-area" points={area} />
        <polyline className="metric-sparkline-line" points={line} />
      </svg>
      <div className="metric-sparkline-axis"><span>1h</span><span>Now</span></div>
    </div>
  );
}

function storageChartValues(history, fallback) {
  const values = (Array.isArray(history) ? history : [])
    .map((point) => Number(point?.disk))
    .filter((value) => Number.isFinite(value) && value >= 0);
  if (values.length >= 2) return values.slice(-48);
  const safeFallback = Math.max(Number(fallback || 0), 0);
  return [safeFallback, safeFallback];
}

function StorageSparkline({ value, max, history, large = false }) {
  const values = storageChartValues(history, value);
  const width = 100;
  const height = large ? 46 : 34;
  const observedMin = Math.min(...values);
  const observedMax = Math.max(...values);
  const spread = Math.max(observedMax - observedMin, Math.max(observedMax * 0.02, 1));
  const floor = Math.max(0, observedMin - spread * 0.18);
  const ceiling = Math.max(floor + 1, observedMax + spread * 0.18);
  const line = values.map((item, index) => {
    const x = values.length === 1 ? width : (index / (values.length - 1)) * width;
    const normalized = Math.min(Math.max((item - floor) / (ceiling - floor), 0), 1);
    const y = height - normalized * (height - 4) - 2;
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  }).join(' ');
  const area = `0,${height} ${line} ${width},${height}`;
  const currentLabel = formatBytes(value);
  const maxLabel = formatBytes(max);
  const valueLabel = maxLabel === '—' ? currentLabel : `${currentLabel} / ${maxLabel}`;

  return (
    <div className={`metric-sparkline ${large ? 'large' : ''}`}>
      <div className="metric-sparkline-head"><span>Storage</span><strong>{valueLabel}</strong></div>
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={`Storage consumption over the last hour: ${valueLabel}`}>
        <polygon className="metric-sparkline-area" points={area} />
        <polyline className="metric-sparkline-line" points={line} />
      </svg>
      <div className="metric-sparkline-axis"><span>1h</span><span>Now</span></div>
    </div>
  );
}

// 1.4.45: last known guest disk data per VM, so the storage chart is there
// immediately when a detail page opens (prefetched with the server list).
const guestDiskMemo = new Map();
const isRunningVm = (item) => String(item?.type || '').toLowerCase() === 'qemu' && String(item?.status || '').toLowerCase().includes('run');
function loadGuestDisk(id) {
  return userApi.getGuestDisk(id).then((response) => {
    const value = response.data?.disk ? { ...response.data.disk, history: response.data.history || [] } : null;
    guestDiskMemo.set(String(id), value);
    return value;
  });
}

function StoragePlaceholder() {
  return (
    <div className="metric-sparkline large is-loading" aria-hidden="true">
      <div className="metric-sparkline-head"><span>Storage</span><strong>&nbsp;</strong></div>
      <svg viewBox="0 0 100 46" preserveAspectRatio="none"><polygon className="metric-sparkline-area" points="0,46 0,44 100,44 100,46" /></svg>
      <div className="metric-sparkline-axis"><span>1h</span><span>Now</span></div>
    </div>
  );
}

function ServiceCard({ resource, history = [], onDetails, onConsole, compact = false }) {
  const publicUrl = servicePrimaryUrl(resource);
  const adminUrl = resource.adminUrl || '';
  const canConsole = Boolean(resource?.capabilities?.canConsole);
  const cpu = cpuPercent(resource);
  const memory = percent(resource.mem, resource.maxmem);

  return (
    <article className={`service-tile is-row-link ${compact ? 'compact' : ''}`} onClick={rowOpen(() => onDetails(resource.id))}>
      <div className="service-tile-head">
        <ServiceLogo resource={resource} />
        <div className="service-tile-title">
          <strong>{resource.name}</strong>
          <span>{resource.appStoreApp ? `App · ${resource.appStoreApp}` : `${resourceTypeLabel(resource)} · ${resource.containerId || resource.id}`}</span>
        </div>
        <div className="service-tile-badges">
          {resource.isShared ? (
            <span
              className="status-badge neutral service-share-badge"
              title={resource.isOwner ? 'Shared with another user' : 'Shared with you'}
            >
              Shared
            </span>
          ) : null}
          {resource.external ? <span className="status-badge neutral service-external-badge" title={readStoredLanguage() === 'de' ? 'Gehört zu keinem Cluster' : 'Belongs to no cluster'}>{readStoredLanguage() === 'de' ? 'Extern' : 'External'}</span> : null}
          {resource.statusLabel ? <span className={`status-badge ${resource.status === 'running' ? 'success' : 'danger'}`}>{resource.statusLabel}</span> : <StatusBadge status={resource.status} />}
        </div>
      </div>

      <div className="service-tile-meta">
        <span>{resource.clusterName || 'Unknown cluster'}</span>
        <span>{resource.node || 'Unknown node'}</span>
      </div>

      {!compact ? (
        <div className="service-metric-charts">
          <MetricSparkline label="CPU" value={cpu} history={history} field="cpuPercent" />
          <MetricSparkline label="RAM" value={memory} history={history} field="memoryPercent" />
        </div>
      ) : null}
      {/* 1.5.153: phones show two bars in one row instead of the charts; the charts are in the details */}
      {!compact ? (
        <div className="service-tile-bars">
          <div><span>CPU</span><strong>{Math.round(cpu)} %</strong><SegmentBar value={cpu} size="small" label="CPU" /></div>
          <div><span>RAM</span><strong>{Math.round(memory)} %</strong><SegmentBar value={memory} size="small" label="RAM" /></div>
        </div>
      ) : null}

      {/* 1.5.31: four or more buttons show only their icons, so every card keeps one row of buttons
          and all cards in a row have the same height. Text stays as tooltip and for screen readers. */}
      {(() => {
        const de = readStoredLanguage() === 'de';
        const actions = [
          publicUrl ? { key: 'open', primary: true, href: publicUrl, icon: <OpenExternalIcon size={15} />, label: 'Open', title: de ? 'Öffnen' : 'Open' } : null,
          resource.setupUrl && !compact ? { key: 'setup', href: resource.setupUrl, icon: <SettingsIcon size={15} />, label: 'Setup', title: de ? 'Einrichtung' : 'Setup' } : null,
          adminUrl && !compact ? { key: 'admin', href: adminUrl, icon: <KeyIcon size={15} />, label: 'Admin', title: de ? 'Admin-Seite' : 'Admin page' } : null,
          canConsole ? { key: 'console', onClick: () => onConsole(resource.id), icon: <ConsoleTypeIcon resource={resource} size={15} />, label: 'Console', title: de ? 'Konsole' : 'Console' } : null,
          { key: 'details', onClick: () => onDetails(resource.id), icon: <ServerIcon size={15} />, label: 'Details', title: 'Details' },
        ].filter(Boolean);
        const iconOnly = actions.length >= 4;
        return (
          <div className={`service-tile-actions ${iconOnly ? 'icon-only' : ''}`}>
            {actions.map((action) => {
              const className = `${action.primary ? 'btn-primary' : 'btn-secondary'} btn-small`;
              // Without icon-only, Details keeps its old text-only look.
              const content = iconOnly ? action.icon : <>{['details', 'pin', 'setup', 'admin'].includes(action.key) ? null : action.icon}{action.label}</>;
              const common = { key: action.key, className, title: action.title, 'aria-label': action.title };
              return action.href
                ? <a {...common} href={action.href} target="_blank" rel="noreferrer">{content}</a>
                : <button {...common} type="button" onClick={action.onClick}>{content}</button>;
            })}
          </div>
        );
      })()}
    </article>
  );
}

// 1.5.88: small glyphs of the power group on the detail page
function PowerGlyph({ kind }) {
  if (kind === 'start') return <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l13-7.5z" /></svg>;
  if (kind === 'stop') return <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="5" y="5" width="14" height="14" /></svg>;
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="square" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.4-5.7" /><path d="M20 4v5h-5" /></svg>;
}

function ServiceDetailView({ resource, history = [], language = 'en', onBack, onConsole, onOpenFiles = null, onResourceUpdate, onDeleted, onTransferred, backLabel = '', onOpenPublicAccess, onClone = null, initialTab = '' }) {
  const [liveResource, setLiveResource] = useState(resource);
  const [iconOpen, setIconOpen] = useState(false); // 1.5.120
  const saveIcon = async (icon) => {
    const response = await userApi.setResourceIcon(liveResource.id, icon);
    const next = { ...liveResource, customIcon: response.data?.customIcon || '' };
    setLiveResource(next);
    onResourceUpdate?.(next);
  };
  const [powerBusy, setPowerBusy] = useState('');
  const [powerError, setPowerError] = useState('');
  const [powerNotice, setPowerNotice] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [detailTab, setDetailTab] = useUrlTab(''); // 1.5.158: in the address; '' = first tab (App or Overview)
  const detailTabReady = React.useRef(false);
  // 1.5.88: installation of an App Store app (App section of the detail page)
  const [appDeployment, setAppDeployment] = useState(null);
  const [appBusy, setAppBusy] = useState('');
  const [appError, setAppError] = useState('');
  useEffect(() => {
    setAppDeployment(null); setAppError('');
    const id = resource?.appStoreDeploymentId;
    if (!id) return undefined;
    let active = true;
    userApi.getAppStoreDeployment(id).then((response) => { if (active) setAppDeployment(response.data?.deployment || null); }).catch(() => {});
    return () => { active = false; };
  }, [resource?.appStoreDeploymentId]);
  // 1.4.184: installation log of self-created servers
  const [installJob, setInstallJob] = useState(null);
  useEffect(() => {
    setInstallJob(null);
    if (!resource?.id || !userApi.getProvisioningLog) return undefined;
    let active = true;
    userApi.getProvisioningLog(resource.id).then((response) => { if (active) setInstallJob(response.data?.job || null); }).catch(() => {});
    return () => { active = false; };
  }, [resource?.id]);
  const [ipCopied, setIpCopied] = useState(false);

  useEffect(() => { setLiveResource(resource); }, [resource]);
  // 1.5.153: initialTab, e.g. „Settings“ from the app menu; 1.5.158: without it the tab of the address stays on the first load
  useEffect(() => {
    if (detailTabReady.current || initialTab) setDetailTab(initialTab || '');
    detailTabReady.current = true;
  }, [resource?.id, initialTab]); // eslint-disable-line react-hooks/exhaustive-deps
  // 1.4.43: VMs report their disk usage through the QEMU Guest Agent.
  const guestDiskId = liveResource?.id;
  const guestDiskEligible = isRunningVm(liveResource);
  const [guestDisk, setGuestDisk] = useState(() => guestDiskMemo.get(String(resource?.id)) || null);
  const [guestDiskPending, setGuestDiskPending] = useState(() => isRunningVm(resource) && !guestDiskMemo.has(String(resource?.id)));
  useEffect(() => {
    const known = guestDiskMemo.has(String(guestDiskId));
    setGuestDisk(guestDiskEligible ? (guestDiskMemo.get(String(guestDiskId)) || null) : null);
    setGuestDiskPending(guestDiskEligible && !known);
    if (!guestDiskId || !guestDiskEligible) return undefined;
    let active = true;
    const load = () => loadGuestDisk(guestDiskId)
      .then((value) => { if (active) setGuestDisk(value); })
      .catch(() => {})
      .finally(() => { if (active) setGuestDiskPending(false); });
    load();
    const timer = window.setInterval(load, 60000);
    return () => { active = false; window.clearInterval(timer); };
  }, [guestDiskId, guestDiskEligible]);
  if (!liveResource) return null;

  const text = language === 'de'
    ? {
        back: 'Server', openService: 'Öffnen', publicAccess: 'Öffentlicher Zugriff', openAdmin: 'Admin öffnen', openSetup: 'Einrichtung öffnen', openConsole: 'Konsole öffnen',
        start: 'Starten', stop: 'Stoppen', restart: 'Neustarten', unavailable: 'Power-Steuerung ist mit dem aktuellen Proxmox-Token nicht verfügbar.',
        started: 'Aktion wurde gestartet.', failed: 'Power-Aktion konnte nicht ausgeführt werden.',
        dangerZone: 'Gefahrenzone', deleteTitle: 'Container dauerhaft löschen',
        deleteHint: 'Dieser Container wurde von dir über Self-Service erstellt. Beim Löschen wird er dauerhaft aus Proxmox und aus dem Portal entfernt. Diese Aktion kann nicht rückgängig gemacht werden.',
        deleteButton: 'Container löschen', deleteConfirmLabel: 'Zum Bestätigen den Namen eingeben',
        deletePermanent: 'Dauerhaft löschen', cancelDelete: 'Abbrechen', deleteFailed: 'Container konnte nicht gelöscht werden.',
        tabOverview: 'Übersicht', usageTitle: 'Auslastung', usageHint: 'CPU, RAM und Speicher der letzten Stunde.', detailsTitle: 'Details', detailsHint: 'Wo dieser Server läuft.', dangerHint: 'Diese Aktionen lassen sich nicht rückgängig machen.', statDisk: 'Speicher', statUptime: 'Laufzeit', copyIp: 'IP kopieren', copied: 'Kopiert', tabAccess: 'Zugriff & SSH', tabResources: 'Ressourcen & Start', tabSharing: 'Freigabe', tabDanger: 'Gefahrenzone', tabsLabel: 'Einstellungen'
      }
    : {
        back: 'Servers', openService: 'Open', publicAccess: 'Public Access', openAdmin: 'Open admin', openSetup: 'Open setup', openConsole: 'Open console',
        start: 'Start', stop: 'Stop', restart: 'Restart', unavailable: 'Power controls are unavailable with the current Proxmox token.',
        started: 'Power action started.', failed: 'Power action could not be started.',
        dangerZone: 'Danger zone', deleteTitle: 'Permanently delete container',
        deleteHint: 'This container was created by you through Self-service. Deleting it permanently removes it from Proxmox and from the portal. This action cannot be undone.',
        deleteButton: 'Delete container', deleteConfirmLabel: 'Type the name to confirm',
        deletePermanent: 'Delete permanently', cancelDelete: 'Cancel', deleteFailed: 'The container could not be deleted.',
        tabOverview: 'Overview', usageTitle: 'Usage', usageHint: 'CPU, memory and storage over the last hour.', detailsTitle: 'Details', detailsHint: 'Where this server runs.', dangerHint: 'These actions cannot be undone.', statDisk: 'Disk', statUptime: 'Uptime', copyIp: 'Copy IP', copied: 'Copied', tabAccess: 'Access & SSH', tabResources: 'Resources & start', tabSharing: 'Sharing', tabDanger: 'Danger zone', tabsLabel: 'Settings'
      };

  const publicUrl = servicePrimaryUrl(liveResource);
  const cpu = cpuPercent(liveResource);
  const memory = percent(liveResource.mem, liveResource.maxmem);
  const isLxc = isLxcResource(liveResource);
  const storageUsed = isLxc ? Math.max(Number(liveResource.disk || 0), 0) : 0;
  const allocatedStorage = allocatedStorageBytes(liveResource);
  const status = String(liveResource.status || '').toLowerCase();
  const running = status.includes('run');
  const canPower = liveResource?.capabilities?.canPower !== false;
  const values = [
    ['Cluster', liveResource.clusterName || '—'],
    ['Node', liveResource.node || '—'],
    ['Type', resourceTypeLabel(liveResource)],
    ['ID', liveResource.containerId || '—'],
    ['Status', statusLabel(liveResource.status, language === 'de')],
    ['Uptime', formatUptime(liveResource.uptime)],
    ['CPU', liveResource.maxcpu ? `${liveResource.maxcpu} cores` : '—'],
    ['RAM', liveResource.maxmem ? formatBytes(liveResource.maxmem) : '—'],
    ['Storage', allocatedStorage > 0 ? formatBytes(allocatedStorage) : '—'],
    [language === 'de' ? 'IP-Adresse' : 'IP address', liveResource.manualIp || liveResource.primaryIp || liveResource.ip || '—'],
    ['Operating system', liveResource.operatingSystem || '—'],
    [language === 'de' ? 'Zugriffsrolle' : 'Access role', liveResource.accessRoleLabel || (liveResource.isOwner ? (language === 'de' ? 'Ersteller' : 'Owner') : '—')]
  ];

  const deleteSelfServiceResource = async () => {
    if (!liveResource?.canDelete || deleteBusy) return;
    if (deleteConfirm.trim() !== String(liveResource.name || '').trim()) return;
    setDeleteBusy(true);
    setDeleteError('');
    try {
      await userApi.deleteMachine(liveResource.id);
      await onDeleted?.(liveResource);
    } catch (err) {
      setDeleteError(getErrorMessage(err, text.deleteFailed));
    } finally {
      setDeleteBusy(false);
    }
  };

  const runPowerAction = async (action) => {
    if (!canPower || powerBusy) return;
    if (!(await confirmPower(action, liveResource.name, language === 'de'))) return; // 1.5.158

    const previous = liveResource;
    const expected = action === 'start' ? 'running' : action === 'stop' ? 'stopped' : 'running';
    const optimisticStatus = expected;
    const optimistic = { ...liveResource, status: optimisticStatus };

    // Reflect the requested power state immediately so the action buttons and
    // dashboard/service cards react without requiring a manual page reload.
    setPowerBusy(action);
    setPowerError('');
    setPowerNotice('');
    setLiveResource(optimistic);
    onResourceUpdate?.(optimistic);

    try {
      await userApi.powerAction(liveResource.id, action);
      setPowerNotice(text.started);

      let lastResource = optimistic;
      for (let attempt = 0; attempt < 20; attempt += 1) {
        await new Promise((resolve) => window.setTimeout(resolve, attempt === 0 ? 650 : 900));
        try {
          const response = await userApi.getResourceDetails(liveResource.id);
          const next = response.data?.resource;
          if (!next) continue;
          lastResource = next;

          const nextStatus = String(next.status || '').toLowerCase();
          const reachedExpected = expected === 'running'
            ? nextStatus.includes('run')
            : nextStatus.includes('stop');

          // While Proxmox is still switching state, keep the requested state in
          // the UI. This prevents the buttons from jumping back to the old state
          // between polling requests.
          const displayed = reachedExpected ? next : { ...next, status: optimisticStatus };
          setLiveResource(displayed);
          onResourceUpdate?.(displayed);

          if (reachedExpected) break;
        } catch (_) {
          // Proxmox may briefly be unavailable while the guest changes state.
        }

        if (attempt === 19) {
          setLiveResource(lastResource);
          onResourceUpdate?.(lastResource);
        }
      }
    } catch (err) {
      // If the action itself could not be queued, restore the previous state.
      setLiveResource(previous);
      onResourceUpdate?.(previous);
      setPowerError(getErrorMessage(err, text.failed));
    } finally {
      setPowerBusy('');
    }
  };

  const serviceIp = liveResource.manualIp || liveResource.primaryIp || liveResource.ip || '';
  const copyIp = async () => {
    try {
      await copyTextToClipboard(serviceIp);
      setIpCopied(true);
      window.setTimeout(() => setIpCopied(false), 1500);
    } catch (_) { /* clipboard unavailable */ }
  };
  const diskPercent = isLxc && allocatedStorage > 0
    ? Math.min(100, (storageUsed / allocatedStorage) * 100)
    : (guestDisk?.total > 0 ? Math.min(100, (guestDisk.used / guestDisk.total) * 100) : null);
  const stats = [
    { key: 'cpu', label: 'vCPU', value: liveResource.maxcpu ? String(liveResource.maxcpu) : '—', usage: running ? cpu : null },
    { key: 'ram', label: 'RAM', value: liveResource.maxmem ? formatBytes(liveResource.maxmem) : '—', usage: running ? memory : null },
    { key: 'disk', label: text.statDisk, value: allocatedStorage > 0 ? formatBytes(allocatedStorage) : '—', usage: diskPercent, title: guestDisk ? `${formatBytes(guestDisk.used)} / ${formatBytes(guestDisk.total)}` : '' },
    { key: 'uptime', label: text.statUptime, value: running ? formatUptime(liveResource.uptime) : '—', usage: null }
  ];
  const usageTone = (value) => (value >= 90 ? 'is-high' : value >= 70 ? 'is-mid' : '');
  const details = values.filter(([label]) => !['CPU', 'RAM', 'Storage', 'Uptime'].includes(label));
  if (guestDisk) {
    const usedLabel = language === 'de' ? 'Speicher belegt' : 'Disk used';
    details.push([usedLabel, guestDisk.filesystems.length > 1
      ? guestDisk.filesystems.map((fs) => `${fs.mountpoint} ${formatBytes(fs.used)} / ${formatBytes(fs.total)}`).join(', ')
      : `${formatBytes(guestDisk.used)} / ${formatBytes(guestDisk.total)}`]);
  }
  // 1.5.103: "Only for me": the owner manages snapshots on the detail page (backup center switched on)
  const authUser = useAuth().user;
  const snapshotsEnabled = authUser?.portalMode === 'personal' && authUser?.role === 'admin' && authUser?.features?.backupCenter !== false && !!liveResource.clusterId && !!(liveResource.vmid || liveResource.containerId);
  const tabs = [
    ...(liveResource.appStoreApp ? [{ id: 'app', label: 'App' }] : []),
    // 1.5.153: app settings as their own menu entry instead of a block in the tab "App"
    ...(liveResource.appStoreApp && appDeployment?.hasSettings ? [{ id: 'settings', label: language === 'de' ? 'Einstellungen' : 'Settings' }] : []),
    { id: 'overview', label: liveResource.appStoreApp ? 'Container' : text.tabOverview },
    { id: 'access', label: text.tabAccess },
    ...(liveResource.canResize || liveResource.canManageAutostart ? [{ id: 'resources', label: text.tabResources }] : []),
    ...(snapshotsEnabled ? [{ id: 'snapshots', label: 'Snapshots' }] : []),
    ...(liveResource.canShare ? [{ id: 'sharing', label: text.tabSharing }] : []),
    ...(installJob ? [{ id: 'install', label: 'Installation' }] : []),
    ...(liveResource.canDelete ? [{ id: 'danger', label: text.tabDanger, danger: true }] : [])
  ];
  const current = tabs.some((item) => item.id === detailTab) ? detailTab : tabs[0].id;
  // 1.5.156: inside a window with its own side menu the chapters stand in the side menu under the chosen server
  const framed = useChapterTabs({ nested: true, tabs: tabs.map((item) => ({ key: item.id, label: item.label, danger: !!item.danger })), active: current, onChange: setDetailTab, label: text.tabsLabel });

  // 1.5.88: new detail page ("svd"): hero band, vertical section rail with facts, readouts with segment bars.
  const de = language === 'de';
  const isApp = !!liveResource.appStoreApp;
  // 1.5.149: the starred address (Access & SSH › Addresses) wins, then the app's own address
  const appUrl = (liveResource.adminManaged ? '' : liveResource.openUrl) || appDeployment?.publicUrl || publicUrl;
  const facts = [
    ['Cluster', liveResource.clusterName || '—'],
    ['Node', liveResource.node || '—'],
    ['ID', liveResource.containerId || '—'],
    [de ? 'Rolle' : 'Role', liveResource.accessRoleLabel || (liveResource.isOwner ? (de ? 'Ersteller' : 'Owner') : '—')]
  ];
  const refreshApp = (next) => { if (next) setAppDeployment(next); };
  const runAppAction = async (kind) => {
    if (!appDeployment || appBusy) return;
    setAppBusy(kind); setAppError('');
    try {
      if (kind === 'check') refreshApp((await userApi.checkAppStoreDeploymentUpdates(appDeployment.id)).data?.deployment);
      if (kind === 'auto') refreshApp((await userApi.setAppStoreDeploymentAutoUpdate(appDeployment.id, !appDeployment.autoUpdate)).data?.deployment);
    } catch (err) {
      setAppError(getErrorMessage(err, de ? 'Die Aktion ist fehlgeschlagen.' : 'The action failed.'));
    } finally {
      setAppBusy('');
    }
  };
  const updateLine = (() => {
    if (!appDeployment) return '';
    const when = appDeployment.lastCheckAt ? new Date(String(appDeployment.lastCheckAt).replace(' ', 'T') + (String(appDeployment.lastCheckAt).includes('Z') ? '' : 'Z')).toLocaleString(de ? 'de-DE' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' }) : '';
    const state = appDeployment.updateStatus;
    const base = state === 'available' ? (de ? 'Update verfügbar' : 'Update available')
      : state === 'checking' ? (de ? 'Wird geprüft' : 'Checking')
      : state === 'updating' ? (de ? 'Wird aktualisiert' : 'Updating')
      : state === 'failed' ? (appDeployment.updateMessage || (de ? 'Prüfung fehlgeschlagen' : 'Check failed'))
      : (de ? 'Aktuell' : 'Up to date');
    return when ? `${base}, ${de ? 'geprüft am' : 'checked'} ${when}` : base;
  })();
  const updateTone = appDeployment?.updateStatus === 'available' ? 'warn' : appDeployment?.updateStatus === 'failed' ? 'danger' : 'ok';

  return (
    <div className={`service-detail-page svd ${isApp ? 'is-app' : ''}`}>
      {iconOpen ? <ResourceIconPicker resource={liveResource} language={language} onClose={() => setIconOpen(false)} onSave={saveIcon} /> : null}
      <Breadcrumb parent={backLabel || text.back} current={liveResource.name} onBack={onBack} />
      <header className="svd-hero">
        <div className="svd-hero-id">
          <div className={`svd-emblem ${running ? 'on' : 'off'}`}>
            {/* 1.5.120: a click on the logo opens the icon dialog */}
            <button type="button" className="svd-emblem-button" onClick={() => setIconOpen(true)} title={de ? 'Icon ändern' : 'Change icon'} aria-label={de ? 'Icon ändern' : 'Change icon'}>
              <ServiceLogo resource={liveResource} size={34} box={60} className="svd-emblem-logo" showLogo />
            </button>
          </div>
          <div className="svd-hero-text">
            <span className="svd-kicker">
              {isApp ? `App · ${liveResource.appStoreApp}` : resourceTypeLabel(liveResource)}
              {liveResource.containerId ? <b>#{liveResource.containerId}</b> : null}
            </span>
            <h2>{liveResource.name}</h2>
            <div className="svd-hero-meta">
              <span className={`svd-state ${running ? 'on' : 'off'}`}><i aria-hidden="true" />{statusLabel(liveResource.status, language === 'de')}{running && liveResource.uptime ? <em>{formatUptime(liveResource.uptime)}</em> : null}</span>
              {serviceIp ? (
                <button type="button" className="svd-ip" onClick={copyIp} title={text.copyIp}>
                  <span>{ipCopied ? text.copied : serviceIp}</span><CopyIcon size={13} />
                </button>
              ) : null}
              {liveResource.operatingSystem ? <span className="svd-meta-item">{liveResource.operatingSystem}</span> : null}
            </div>
          </div>
        </div>
        {/* 1.5.153: phones: the two main actions and everything else in the menu, so the content starts on the first screen */}
        <div className="svd-phone-actions">
          {appUrl ? <a className="btn-primary" href={appUrl} target="_blank" rel="noreferrer"><OpenExternalIcon size={15} />{text.openService}</a> : null}
          {!running ? <button type="button" className={appUrl ? 'btn-secondary' : 'btn-primary'} disabled={!canPower || !!powerBusy} onClick={() => runPowerAction('start')}><PowerGlyph kind="start" />{powerBusy === 'start' ? '…' : text.start}</button>
            : liveResource?.capabilities?.canConsole ? <button type="button" className="btn-secondary" onClick={() => onConsole(liveResource.id)}><ConsoleTypeIcon resource={liveResource} size={16} />{de ? 'Konsole' : 'Console'}</button> : null}
          <ActionMenu
            label={de ? 'Weitere Aktionen' : 'More actions'}
            items={[
              running ? { key: 'reboot', label: text.restart, icon: <PowerGlyph kind="restart" />, disabled: !canPower || !!powerBusy, onClick: () => runPowerAction('reboot') } : null,
              running ? { key: 'stop', label: text.stop, icon: <PowerGlyph kind="stop" />, danger: true, disabled: !canPower || !!powerBusy, onClick: () => runPowerAction('stop') } : null,
              { separator: true },
              !running && liveResource?.capabilities?.canConsole ? { key: 'console', label: de ? 'Konsole' : 'Console', icon: <ConsoleTypeIcon resource={liveResource} size={16} />, onClick: () => onConsole(liveResource.id) } : null,
              onOpenFiles && liveResource?.canUseFiles && running ? { key: 'files', label: de ? 'Dateien' : 'Files', icon: <FolderIcon size={16} />, onClick: () => onOpenFiles(liveResource) } : null,
              onOpenPublicAccess && canUsePublicAccess(liveResource) ? { key: 'public', label: text.publicAccess, icon: <GlobeIcon size={16} />, onClick: () => onOpenPublicAccess(liveResource.id) } : null,
              onClone && liveResource?.canClone ? { key: 'clone', label: de ? 'Klonen' : 'Clone', icon: <CopyIcon size={16} />, onClick: () => onClone(liveResource) } : null,
              liveResource.setupUrl ? { key: 'setup', label: de ? 'Einrichtung' : 'Setup', icon: <OpenExternalIcon size={15} />, onClick: () => window.open(liveResource.setupUrl, '_blank', 'noopener,noreferrer') } : null,
              liveResource.adminUrl ? { key: 'admin', label: 'Admin', icon: <OpenExternalIcon size={15} />, onClick: () => window.open(liveResource.adminUrl, '_blank', 'noopener,noreferrer') } : null
            ]}
          />
        </div>
        <div className="svd-hero-actions">
          <div className="svd-power" role="group" aria-label={de ? 'Energie' : 'Power'} title={!canPower ? text.unavailable : ''}>
            <button type="button" disabled={!canPower || !!powerBusy || running} onClick={() => runPowerAction('start')}><PowerGlyph kind="start" />{powerBusy === 'start' ? '…' : text.start}</button>
            <button type="button" disabled={!canPower || !!powerBusy || !running} onClick={() => runPowerAction('reboot')}><PowerGlyph kind="restart" />{powerBusy === 'reboot' ? '…' : text.restart}</button>
            <button type="button" className="is-stop" disabled={!canPower || !!powerBusy || !running} onClick={() => runPowerAction('stop')}><PowerGlyph kind="stop" />{powerBusy === 'stop' ? '…' : text.stop}</button>
          </div>
          <div className="svd-tools">
            {liveResource?.capabilities?.canConsole ? <button type="button" className="btn-secondary" onClick={() => onConsole(liveResource.id)}><ConsoleTypeIcon resource={liveResource} size={16} />{de ? 'Konsole' : 'Console'}</button> : null}
            {onOpenFiles && liveResource?.canUseFiles && running ? <button type="button" className="btn-secondary" onClick={() => onOpenFiles(liveResource)}><FolderIcon size={16} />{de ? 'Dateien' : 'Files'}</button> : null}
            {onOpenPublicAccess && canUsePublicAccess(liveResource) ? <button type="button" className="btn-secondary" onClick={() => onOpenPublicAccess(liveResource.id)}><GlobeIcon size={16} />{text.publicAccess}</button> : null}
            {onClone && liveResource?.canClone ? <button type="button" className="btn-secondary" onClick={() => onClone(liveResource)}><CopyIcon size={16} />{de ? 'Klonen' : 'Clone'}</button> : null}
            {liveResource.setupUrl ? <a className="btn-secondary" href={liveResource.setupUrl} target="_blank" rel="noreferrer"><OpenExternalIcon size={15} />{de ? 'Einrichtung' : 'Setup'}</a> : null}
            {liveResource.adminUrl ? <a className="btn-secondary" href={liveResource.adminUrl} target="_blank" rel="noreferrer"><OpenExternalIcon size={15} />Admin</a> : null}
            {appUrl ? <a className="btn-primary" href={appUrl} target="_blank" rel="noreferrer"><OpenExternalIcon size={15} />{text.openService}</a> : null}
          </div>
        </div>
      </header>

      {powerError ? <InlineNotice tone="danger" persistent>{powerError}</InlineNotice> : null}
      {powerNotice ? <InlineNotice tone="success">{powerNotice}</InlineNotice> : null}

      <div className={`svd-body ${framed ? 'is-framed' : ''}`.trim()}>
        {framed ? null : <aside className="svd-rail">
          <nav className="svd-nav" role="tablist" aria-orientation="vertical" aria-label={text.tabsLabel}>
            {tabs.map((item, index) => (
              <button key={item.id} type="button" role="tab" aria-selected={current === item.id} className={`${current === item.id ? 'active' : ''} ${item.danger ? 'is-danger' : ''}`} onClick={() => setDetailTab(item.id)}>
                <span className="svd-nav-num">{String(index + 1).padStart(2, '0')}</span>
                <span className="svd-nav-label">{item.label}</span>
              </button>
            ))}
          </nav>
          <dl className="svd-facts">
            {facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>
        </aside>}

        <div className="svd-main">
          {current === 'app' && isApp ? (
            <section className="svd-app">
              {appError ? <InlineNotice tone="danger" persistent>{appError}</InlineNotice> : null}
              {/* 1.5.156: one list of rows (label, value with hint, control on the right in one width) instead of the big address and the grid */}
              <div className="svd-app-rows">
                <div className="svd-app-row">
                  <span className="svd-label">{de ? 'Adresse' : 'Address'}</span>
                  <div className="svd-app-row-value">
                    {appUrl ? <a className="svd-app-link" href={appUrl} target="_blank" rel="noreferrer">{appUrl.replace(/^https?:\/\//, '')}<OpenExternalIcon size={14} /></a> : <strong>{de ? 'Noch keine öffentliche Adresse' : 'No public address yet'}</strong>}
                    {(appDeployment?.urls || []).filter((item) => item.url && item.url !== appUrl).map((item) => <a key={item.url} className="svd-app-link is-more" href={item.url} target="_blank" rel="noreferrer">{item.url.replace(/^https?:\/\//, '')}<OpenExternalIcon size={13} /></a>)}
                    <p>{appUrl ? (de ? 'Ein Klick öffnet die App in einem neuen Tab.' : 'A click opens the app in a new tab.') : (de ? 'Eine Adresse bekommt die App über Public Access.' : 'The app gets an address through Public Access.')}</p>
                  </div>
                  <div className="svd-app-row-control" />
                </div>
                <div className="svd-app-row">
                  <span className="svd-label">Status</span>
                  <div className="svd-app-row-value">
                    <strong className={`svd-app-status ${appDeployment?.readiness === 'ready' || !appDeployment ? 'on' : 'off'}`}><i aria-hidden="true" />{appDeployment ? (appDeployment.readiness === 'ready' ? (de ? 'Bereit' : 'Ready') : (appDeployment.readinessMessage || appDeployment.readiness || appDeployment.status)) : '…'}</strong>
                    <p>{liveResource.appStoreApp} {de ? 'läuft im Container' : 'runs in container'} {liveResource.name}{liveResource.containerId ? ` (#${liveResource.containerId})` : ''}.</p>
                  </div>
                  <div className="svd-app-row-control" />
                </div>
                <div className="svd-app-row">
                  <span className="svd-label">Updates</span>
                  <div className="svd-app-row-value">
                    <strong className={`svd-update ${updateTone}`}><i aria-hidden="true" />{updateLine || '—'}</strong>
                  </div>
                  <div className="svd-app-row-control">
                    <button type="button" className="btn-secondary" disabled={!appDeployment?.updatable || !!appBusy} onClick={() => runAppAction('check')}>{appBusy === 'check' ? '…' : (de ? 'Jetzt prüfen' : 'Check now')}</button>
                  </div>
                </div>
                <div className="svd-app-row">
                  <span className="svd-label">{de ? 'Automatische Updates' : 'Automatic updates'}</span>
                  <div className="svd-app-row-value">
                    <strong>{appDeployment?.autoUpdate ? (de ? 'An' : 'On') : (de ? 'Aus' : 'Off')}</strong>
                    <p>{de ? 'Prüft täglich zwischen 3 und 6 Uhr und aktualisiert automatisch.' : 'Checks daily between 3 and 6 am and updates automatically.'}</p>
                  </div>
                  <div className="svd-app-row-control">
                    <button type="button" role="switch" aria-checked={!!appDeployment?.autoUpdate} aria-label={de ? 'Automatische Updates' : 'Automatic updates'} disabled={!appDeployment || !!appBusy}
                      className={`toggle-clean ${appDeployment?.autoUpdate ? 'active' : ''}`} onClick={() => runAppAction('auto')}><span /></button>
                  </div>
                </div>
                <div className="svd-app-row">
                  <span className="svd-label">{de ? 'Installiert' : 'Installed'}</span>
                  <div className="svd-app-row-value">
                    <strong>{appDeployment?.finishedAt ? new Date(String(appDeployment.finishedAt).replace(' ', 'T') + 'Z').toLocaleDateString(de ? 'de-DE' : 'en-GB', { dateStyle: 'medium' }) : '—'}</strong>
                    {liveResource.canDelete ? <p>{de ? 'Die App löschst du unter ' : 'Delete the app under '}<button type="button" className="svd-inline-link" onClick={() => setDetailTab('danger')}>{text.tabDanger}</button>.</p> : null}
                  </div>
                  <div className="svd-app-row-control" />
                </div>
              </div>
              {/* 1.5.149: logs of the app; 1.5.153: the settings moved to their own menu entry */}
              {appDeployment?.hasSettings ? (
                <section className="svd-section svd-app-logs">
                  <div className="svd-section-head"><h3>{de ? 'Protokolle' : 'Logs'}</h3><span>{de ? 'Ausgabe der Container dieser App.' : 'Output of the containers of this app.'}</span></div>
                  <AppLogsPanel deploymentId={appDeployment.id} language={language} />
                </section>
              ) : null}
            </section>
          ) : null}

          {current === 'settings' && isApp && appDeployment?.hasSettings ? (
            <section className="svd-section svd-app-settings">
              <div className="svd-section-head"><h3>{de ? 'Einstellungen' : 'Settings'}</h3><span>{de ? 'Werte der App ändern und die Konfiguration exportieren.' : 'Change the values of the app and export the configuration.'}</span></div>
              <AppSettingsPanel deploymentId={appDeployment.id} language={language} onApplied={() => userApi.getAppStoreDeployment(appDeployment.id).then((response) => refreshApp(response.data?.deployment)).catch(() => {})} />
            </section>
          ) : null}

          {current === 'overview' ? (
            <>
              <section className="svd-readouts" aria-label={text.usageTitle}>
                {stats.map((item) => (
                  <div key={item.key} className={`svd-readout ${usageTone(item.usage || 0)}`} title={item.title || undefined}>
                    <span className="svd-label">{item.label}</span>
                    <strong>{item.value}</strong>
                    {item.usage !== null ? (
                      <>
                        <SegmentBar value={item.usage} className="svd-segments" />
                        <em>{Math.round(item.usage)} % {de ? 'belegt' : 'in use'}</em>
                      </>
                    ) : <em>{item.key === 'uptime' ? (running ? (de ? 'seit dem letzten Start' : 'since the last start') : (de ? 'gestoppt' : 'stopped')) : '—'}</em>}
                  </div>
                ))}
              </section>
              {/* 1.5.90: no usage charts here, the readouts above show the same values */}
              <section className="svd-section">
                <div className="svd-section-head"><h3>{text.detailsTitle}</h3><span>{text.detailsHint}</span></div>
                <dl className="svd-spec">
                  {details.map(([label, value]) => (
                    <div key={label}><dt>{label}</dt><dd>{label === 'Status' ? <span className={`svd-state ${running ? 'on' : 'off'}`}><i aria-hidden="true" />{value}</span> : value}</dd></div>
                  ))}
                </dl>
              </section>
            </>
          ) : null}

          {current === 'access' ? <><ResourceAccessDetails resource={liveResource} language={language} onOpenPublicAccess={onOpenPublicAccess && canUsePublicAccess(liveResource) ? onOpenPublicAccess : null} onResourceUpdate={(nextResource) => { setLiveResource(nextResource); onResourceUpdate?.(nextResource); }} />{liveResource.capabilities?.canConsole ? <ResourceSshKeys resource={liveResource} language={language} /> : null}</> : null}
          {current === 'resources' && liveResource.canManageAutostart ? <ResourceAutostart resource={liveResource} language={language} /> : null}
          {current === 'resources' && liveResource.canResize ? <ResourceResize resource={liveResource} language={language} onResourceUpdate={(nextResource) => { setLiveResource(nextResource); onResourceUpdate?.(nextResource); }} /> : null}
          {current === 'snapshots' && snapshotsEnabled ? <GuestSnapshots clusterId={liveResource.clusterId} vmid={liveResource.vmid || liveResource.containerId} name={liveResource.name} status={liveResource.status} language={language} /> : null}
          {current === 'sharing' && liveResource.canShare ? <ResourceSharing resource={liveResource} language={language} /> : null}
          {current === 'install' && installJob ? <section className="svd-section svc-install-log"><div className="svd-section-head"><h3>{de ? 'Protokoll' : 'Log'}</h3><span>{de ? 'Alle Schritte der Erstellung.' : 'Every step of the creation.'}</span></div><div className="mac-app classic-embed"><InstallLogView job={installJob} language={language} /></div></section> : null}
          {current === 'danger' && liveResource.canDelete ? (
            <section className="svd-section svd-danger">
              <div className="svd-section-head"><h3>{text.dangerZone}</h3><span>{text.dangerHint}</span></div>
              {authUser?.portalMode === 'personal' ? null : <ResourceOwnershipTransfer resource={liveResource} language={language} onTransferred={onTransferred} />}
              <div className="service-danger-zone-row service-danger-zone-delete-row">
                <div className="service-danger-zone-row-copy">
                  <strong>{text.deleteTitle}</strong>
                  <p>{text.deleteHint}</p>
                </div>
                {!deleteOpen ? (
                  <button type="button" className="btn-danger" onClick={() => { setDeleteOpen(true); setDeleteError(''); }}>{text.deleteButton}</button>
                ) : (
                  <div className="service-danger-zone-confirm">
                    {deleteError ? <InlineNotice tone="danger" persistent>{deleteError}</InlineNotice> : null}
                    <label>
                      <span>{text.deleteConfirmLabel}: <strong>{liveResource.name}</strong></span>
                      <input value={deleteConfirm} onChange={(event) => setDeleteConfirm(event.target.value)} autoComplete="off" />
                    </label>
                    <div className="service-danger-zone-actions">
                      <button type="button" className="btn-secondary" disabled={deleteBusy} onClick={() => { setDeleteOpen(false); setDeleteConfirm(''); setDeleteError(''); }}>{text.cancelDelete}</button>
                      <button type="button" className="btn-danger" disabled={deleteBusy || deleteConfirm.trim() !== String(liveResource.name || '').trim()} onClick={deleteSelfServiceResource}>{deleteBusy ? '…' : text.deletePermanent}</button>
                    </div>
                  </div>
                )}
              </div>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );

}

// 1.5.97: with cluster health ("Only for me") these four tiles about the own servers leave the standard
// layout; they stay available under "Customize overview".
const OWN_TILES = ['stat-total', 'stat-running', 'stat-stopped', 'usage'];
const CLUSTER_TYPES = ['cluster-health', 'cluster-cpu', 'cluster-ram', 'cluster-storage', 'cluster-guests', 'cluster-ceph', 'cluster-nodes', 'cluster-storages'];
const CLUSTER_LAYOUT_REVISION = 2;

function UserOverview({ resources: allResources, metrics, language, onOpenProvisioning, onSelectService, onConsole, onOpenApps, onOpenServers, clusterHealth = null, onOpenUpdates = null, user = null, onOpenTab = null }) {
  const de = language === 'de';
  // 1.5.149: new tiles; only the ones on the board load their data
  const [activeModules, setActiveModules] = useState([]);
  const activeTiles = USER_TILES.filter((item) => !item.local && activeModules.includes(tileModuleType(item.type))).map((item) => item.type);
  const tileState = useDashboardTiles('user', activeTiles, activeTiles.length > 0);
  const apps = onOpenApps ? allResources.filter(isAppResource) : [];
  const servers = onOpenApps ? allResources.filter((item) => !isAppResource(item)) : allResources;
  // Totals (usage, running/stopped) still cover everything the user owns.
  const resources = allResources;
  const running = resources.filter((item) => String(item.status || '').toLowerCase().includes('run')).length;
  const stopped = resources.filter((item) => String(item.status || '').toLowerCase().includes('stop')).length;
  const clusters = new Set(resources.map((item) => item.clusterName).filter(Boolean));
  const totalCpu = resources.reduce((sum, item) => sum + Number(item.maxcpu || 0), 0);
  const usedCpu = resources.reduce((sum, item) => {
    const raw = Number(item.cpu || 0);
    const ratio = raw > 1 ? raw / 100 : raw;
    return sum + (Math.min(Math.max(ratio, 0), 1) * Number(item.maxcpu || 0));
  }, 0);
  const cpuUsage = totalCpu > 0 ? Math.min(Math.max((usedCpu / totalCpu) * 100, 0), 100) : 0;
  const usedMemory = resources.reduce((sum, item) => sum + Number(item.mem || 0), 0);
  const totalMemory = resources.reduce((sum, item) => sum + Number(item.maxmem || 0), 0);
  const memoryUsage = totalMemory > 0 ? Math.min(Math.max((usedMemory / totalMemory) * 100, 0), 100) : 0;
  const usedStorage = resources.reduce((sum, item) => sum + Number(item.disk || 0), 0);
  const totalStorage = resources.reduce((sum, item) => sum + Number(item.maxdisk || 0), 0);
  const storageUsage = totalStorage > 0 ? Math.min(Math.max((usedStorage / totalStorage) * 100, 0), 100) : 0;

  // 1.5.56: the overview is built from modules the user arranges (OverviewBoard).
  const modules = [
    { type: 'summary', label: 'Summary', de: 'Zusammenfassung', w: 12, h: 1, render: () => (
      <section className="hero-card-clean user-dashboard-hero-v4">
        <div>
          <p className="eyebrow-clean">Overview</p>
          <h2>{running === resources.length && resources.length ? (de ? 'Alles läuft.' : 'Everything is running.') : (de ? 'Deine Übersicht' : 'Your overview')}</h2>
          <p>{de
            ? `${servers.length} Server und ${apps.length} ${apps.length === 1 ? 'App' : 'Apps'} auf ${clusters.size} ${clusters.size === 1 ? 'Cluster' : 'Clustern'}.`
            : `${servers.length} ${servers.length === 1 ? 'server' : 'servers'} and ${apps.length} ${apps.length === 1 ? 'app' : 'apps'} across ${clusters.size} ${clusters.size === 1 ? 'cluster' : 'clusters'}.`}</p>
        </div>
        <div className="user-dashboard-hero-actions">
          <button type="button" className="btn-primary" onClick={onOpenProvisioning}>Create container</button>
        </div>
      </section>
    ) },
    { type: 'stat-total', label: 'Servers and apps', de: 'Server und Apps', w: 3, h: 1, render: () => <StatCard label={de ? 'Server & Apps' : 'Servers & apps'} value={resources.length} hint={de ? `${servers.length} Server · ${apps.length} Apps` : `${servers.length} servers · ${apps.length} apps`} /> },
    { type: 'stat-running', label: 'Running', de: 'Laufend', w: 3, h: 1, render: () => <StatCard label="Running" value={running} hint="Online" tone="success" /> },
    { type: 'stat-stopped', label: 'Stopped', de: 'Gestoppt', w: 3, h: 1, render: () => <StatCard label="Stopped" value={stopped} hint="Offline" tone={stopped ? 'danger' : 'neutral'} /> },
    { type: 'usage', label: 'Resource usage', de: 'Auslastung', w: 3, h: 1, render: () => (
        <div className="stat-card resource-usage-stat-card">
          <div className="dashboard-billing-card-head resource-usage-card-head">
            <span className="dashboard-billing-card-icon"><ServerIcon size={17} /></span>
            <span className="stat-label">Resource usage</span>
          </div>
          <div className="resource-usage-stat-list">
            <div className="resource-usage-stat-row">
              <div className="resource-usage-stat-head"><span>CPU</span><strong>{cpuUsage.toFixed(1)}%</strong></div>
              <SegmentBar value={cpuUsage} size="small" className="resource-usage-stat-track" />
            </div>
            <div className="resource-usage-stat-row">
              <div className="resource-usage-stat-head"><span>RAM</span><strong>{formatBytes(usedMemory)} / {formatBytes(totalMemory)}</strong></div>
              <SegmentBar value={memoryUsage} size="small" className="resource-usage-stat-track" />
            </div>
            <div className="resource-usage-stat-row">
              <div className="resource-usage-stat-head"><span>Storage</span><strong>{formatBytes(usedStorage)} / {formatBytes(totalStorage)}</strong></div>
              <SegmentBar value={storageUsage} size="small" className="resource-usage-stat-track" />
            </div>
          </div>
        </div>
    ) },
    onOpenApps ? { type: 'apps', label: 'Apps', de: 'Apps', w: 12, h: 2, render: () => (apps.length ? (
        <SectionCard
          title="Apps"
          className="user-dashboard-services-v4 user-dashboard-apps-v4"
          action={onOpenApps ? <button type="button" className="btn-secondary btn-small" onClick={onOpenApps}>{de ? 'Alle Apps' : 'All apps'}</button> : null}
        >
          <div className="service-card-grid dashboard-service-grid">
            {apps.slice(0, 6).map((resource) => (
              <ServiceCard key={resource.id} resource={resource} onDetails={onSelectService} onConsole={onConsole} compact />
            ))}
          </div>
        </SectionCard>
    ) : null) } : null,
    { type: 'servers', label: 'Servers', de: 'Server', w: 12, h: 2, render: () => (
      <SectionCard
        title="Server"
        className="user-dashboard-services-v4"
        action={onOpenServers && servers.length ? <button type="button" className="btn-secondary btn-small" onClick={onOpenServers}>{de ? 'Alle Server' : 'All servers'}</button> : null}
      >
        <div className="service-card-grid dashboard-service-grid">
          {servers.slice(0, 6).map((resource) => (
            <ServiceCard key={resource.id} resource={resource} history={metrics?.[String(resource.id)]?.points || []} onDetails={onSelectService} onConsole={onConsole} compact />
          ))}
          {!servers.length ? <EmptyState title={de ? 'Noch keine Server' : 'No servers yet'} text={de ? 'Zugewiesene und selbst erstellte Server erscheinen hier.' : 'Assigned and self-created servers will appear here.'} /> : null}
        </div>
      </SectionCard>
    ) },
    // 1.5.149: one server with status, IP and power buttons, then the new tiles
    { type: tileModuleType('server'), label: 'Server tile', de: 'Server-Kachel', w: 4, h: 2, standard: false, render: () => (
      <ServerTile resources={allResources} de={de} onDetails={onSelectService} onConsole={onConsole} onPower={async (id, action) => { const target = allResources.find((item) => String(item.id) === String(id)); if (await confirmPower(action, target?.name || `#${id}`, de)) await userApi.powerAction(id, action); }} />
    ) },
    ...tileModules(USER_TILES.filter((item) => !item.local), { tiles: tileState.tiles, de, scope: 'user', open: onOpenTab, reload: tileState.reload })
  ].filter(Boolean);

  const cluster = clusterHealth ? clusterModules(clusterHealth, { de, onOpenUpdates }) : [];
  if (cluster.length) {
    const own = modules.map((item) => (OWN_TILES.includes(item.type) ? { ...item, standard: false } : item));
    // Order = standard layout: cluster health, cluster tiles, Ceph and nodes, then what runs on the cluster.
    return <OverviewBoard scope="user" language={language} modules={[...cluster, ...own]} className="user-dashboard-v4 user-dashboard-cluster" revision={CLUSTER_LAYOUT_REVISION} retired={OWN_TILES} introduced={CLUSTER_TYPES} onActiveChange={setActiveModules} />;
  }
  // While the cluster data loads, nothing jumps: the board waits instead of showing the old tiles first.
  if (clusterHealth === undefined) return <div className="ov-board user-dashboard-v4" aria-busy="true" />;

  // 1.5.143: an edition may add own modules and standard places to the overview
  return <OverviewBoard scope="user" language={language} modules={withEditionOverview(modules, { scope: 'user', user, language, de, onOpenTab })} className="user-dashboard-v4" onActiveChange={setActiveModules} />;
}

function ViewGlyph({ type }) {
  return type === 'table' ? (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M4 6.5h16M4 12h16M4 17.5h16" /></svg>
  ) : (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5" rx="1.6" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6" /></svg>
  );
}

function UsageBar({ value }) {
  const safe = Math.min(Math.max(Number(value || 0), 0), 100);
  return (
    <span className="svc-table-usage">
      {/* 1.5.90: segment bar like the detail readouts; 1.5.130: the common SegmentBar */}
      <SegmentBar value={safe} size="small" tone={safe >= 90 ? 'high' : safe >= 70 ? 'mid' : ''} className="svc-table-usage-track svd-segments" />
      <strong>{safe.toFixed(1)}%</strong>
    </span>
  );
}

/** Table layout of the Services page (alternative to the tiles). */
function ServiceTable({ resources, language, onDetails, onConsole, onOpenPublicAccess }) {
  const de = language === 'de';
  return (
    <div className="svc-table-wrap">
    <div className="svc-table" role="table" aria-label="Servers">
      <div className="svc-table-row svc-table-head" role="row">
        <span role="columnheader">Server</span>
        <span role="columnheader" className="svc-col-type">{de ? 'Typ' : 'Type'}</span>
        <span role="columnheader" className="svc-col-cluster">Cluster</span>
        <span role="columnheader">CPU</span>
        <span role="columnheader">RAM</span>
        <span role="columnheader" className="svc-table-actions-head" />
      </div>
      {resources.map((resource) => {
        const publicUrl = servicePrimaryUrl(resource);
        const canConsole = Boolean(resource?.capabilities?.canConsole);
        const running = String(resource.status || '').toLowerCase().includes('run');
        return (
          <div key={resource.id} className="svc-table-row" role="row" tabIndex={0}
            onClick={() => onDetails(resource.id)}
            onKeyDown={(event) => { if (event.key === 'Enter') onDetails(resource.id); }}>
            <span role="cell" className="svc-table-name" data-label="Server">
              <span className="svc-table-logo">
                <ServiceLogo resource={resource} size={16} box={30} className="svc-table-logo-icon" />
                <span className={`svc-status-dot ${running ? 'on' : 'off'}`} title={resource.status || ''} aria-hidden="true" />
              </span>
              <strong title={resource.name}>{resource.name}</strong>
              {resource.appStoreApp ? <span className="status-badge neutral service-app-badge" title={`App Store: ${resource.appStoreApp}`}>App</span> : null}
              {resource.isShared ? <span className="status-badge neutral service-share-badge">Shared</span> : null}
              {resource.external ? <span className="status-badge neutral service-external-badge">{de ? 'Extern' : 'External'}</span> : null}
            </span>
            {/* Phones: one compact line instead of the columns below. */}
            <span className="svc-table-mobile-meta" aria-hidden="true">
              {[`CPU ${Math.min(Math.max(Number(cpuPercent(resource) || 0), 0), 100).toFixed(1)}%`, `RAM ${Math.min(Math.max(Number(percent(resource.mem, resource.maxmem) || 0), 0), 100).toFixed(1)}%`].join(' · ')}
            </span>
            <span role="cell" className="svc-col-type" data-label={de ? 'Typ' : 'Type'}>{resourceTypeLabel(resource)} · {resource.containerId || resource.id}</span>
            <span role="cell" className="svc-col-cluster" data-label="Cluster">{resource.clusterName || '—'}{resource.node ? ` · ${resource.node}` : ''}</span>
            <span role="cell" data-label="CPU"><UsageBar value={cpuPercent(resource)} /></span>
            <span role="cell" data-label="RAM"><UsageBar value={percent(resource.mem, resource.maxmem)} /></span>
            {/* 1.3.126: status is shown by the dot on the logo; secondary actions in "⋯". */}
            <span role="cell" className="svc-table-actions" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
              {publicUrl ? <a className="btn-primary btn-small" href={publicUrl} target="_blank" rel="noreferrer">{de ? 'Öffnen' : 'Open'}</a> : null}
              {canConsole ? <button type="button" className="btn-secondary btn-small svc-icon-button" onClick={() => onConsole(resource.id)} title={de ? 'Konsole' : 'Console'} aria-label={de ? 'Konsole' : 'Console'}><ConsoleTypeIcon resource={resource} size={16} /></button> : null}
              <ActionMenu
                label={de ? 'Weitere Aktionen' : 'More actions'}
                items={[
                  { key: 'details', label: 'Details', icon: <ServerIcon size={16} />, onClick: () => onDetails(resource.id) },
                  onOpenPublicAccess && canUsePublicAccess(resource) ? { key: 'public-access', label: readStoredLanguage() === 'de' ? 'Öffentlicher Zugriff' : 'Public Access', icon: <GlobeIcon size={16} />, onClick: () => onOpenPublicAccess(resource.id) } : null,
                  resource.setupUrl ? { key: 'setup', label: de ? 'Einrichtung' : 'Setup', icon: <OpenExternalIcon size={16} />, onClick: () => window.open(resource.setupUrl, '_blank', 'noopener,noreferrer') } : null,
                  resource.adminUrl ? { key: 'admin', label: 'Admin', icon: <OpenExternalIcon size={16} />, onClick: () => window.open(resource.adminUrl, '_blank', 'noopener,noreferrer') } : null
                ]}
              />
            </span>
          </div>
        );
      })}
    </div>
    </div>
  );
}

function UserServices({ external, onAddServer = null, resources, metrics, selectedId, detailOpen, language, onDetails, onCloseDetails, onConsole, onOpenProvisioning, onResourceUpdate, onResourceDeleted, onResourceTransferred, view = 'tiles', onViewChange, hideApps = true, onOpenPublicAccess, onOpenFiles = null, onClone = null, detailSection = '' }) {
  const personalView = useAuth().user?.portalMode === 'personal';
  const [filter, setFilter] = useState('');
  // 1.4.51: filter by origin – created by the user, assigned by an admin or
  // shared by another user. Remembered per browser.
  const [origin, setOriginState] = useState(() => {
    try { return window.localStorage.getItem('portal-server-origin') || 'all'; } catch (_) { return 'all'; }
  });
  const setOrigin = (value) => {
    setOriginState(value);
    try { window.localStorage.setItem('portal-server-origin', value); } catch (_) { /* storage unavailable */ }
  };
  // 1.5.158: servers without a cluster (SSH only) stand in the same list
  const externalResources = useMemo(() => external.servers.map((server) => externalAsResource(server, language)), [external.servers, language]);
  // Without App Store the apps stay in this list – otherwise they would be unreachable.
  const servers = useMemo(() => [...(hideApps ? resources.filter((item) => !isAppResource(item)) : resources), ...externalResources], [resources, hideApps, externalResources]);
  const originOf = (item) => (item.external ? 'external' : item.isShared && !item.isOwner && item.isSelfService ? 'shared' : item.isSelfService ? 'self' : 'admin');
  const originCounts = useMemo(() => servers.reduce((acc, item) => { acc[originOf(item)] += 1; return acc; }, { self: 0, admin: 0, shared: 0, external: 0 }), [servers]);
  const originOptions = [
    { key: 'all', label: language === 'de' ? 'Alle' : 'All', count: servers.length },
    { key: 'self', label: language === 'de' ? 'Selbst erstellt' : 'Self created', count: originCounts.self },
    // 1.5.53: "Only for me": there is no other administrator and no sharing.
    { key: 'admin', label: personalView ? (language === 'de' ? 'Aus Proxmox' : 'From Proxmox') : language === 'de' ? 'Vom Admin' : 'Admin assigned', count: originCounts.admin },
    { key: 'shared', label: language === 'de' ? 'Mit mir geteilt' : 'Shared with me', count: personalView ? 0 : originCounts.shared },
    { key: 'external', label: language === 'de' ? 'Extern' : 'External', count: originCounts.external }
  ].filter((option) => option.key === 'all' || option.count > 0);
  const activeOrigin = originOptions.some((option) => option.key === origin) ? origin : 'all';
  // 1.5.143: filter by Proxmox node, shown next to the search as soon as the
  // servers sit on more than one node. Remembered per browser.
  const [nodeFilter, setNodeFilterState] = useState(() => {
    try { return window.localStorage.getItem('portal-server-node') || 'all'; } catch (_) { return 'all'; }
  });
  const setNodeFilter = (value) => {
    setNodeFilterState(value);
    try { window.localStorage.setItem('portal-server-node', value); } catch (_) { /* storage unavailable */ }
  };
  const nodeKeyOf = (item) => (item.node && !item.external ? `${item.clusterName || ''}\u0000${item.node}` : ''); // 1.5.158: servers without a cluster have no node
  const byOrigin = useMemo(() => (activeOrigin === 'all' ? servers : servers.filter((item) => originOf(item) === activeOrigin)), [servers, activeOrigin]); // eslint-disable-line react-hooks/exhaustive-deps
  const nodeOptions = useMemo(() => {
    const groups = new Map();
    servers.forEach((item) => {
      const key = nodeKeyOf(item);
      if (!key) return;
      if (!groups.has(key)) groups.set(key, { key, node: String(item.node), cluster: String(item.clusterName || ''), count: 0 });
    });
    byOrigin.forEach((item) => { const entry = groups.get(nodeKeyOf(item)); if (entry) entry.count += 1; });
    const list = [...groups.values()].sort((a, b) => a.cluster.localeCompare(b.cluster) || a.node.localeCompare(b.node, undefined, { numeric: true }));
    const nameCount = list.reduce((acc, entry) => { acc[entry.node] = (acc[entry.node] || 0) + 1; return acc; }, {});
    return list.map((entry) => ({ ...entry, label: nameCount[entry.node] > 1 && entry.cluster ? `${entry.node} · ${entry.cluster}` : entry.node }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [servers, byOrigin]);
  const showNodeFilter = nodeOptions.length > 1;
  const activeNode = showNodeFilter && nodeOptions.some((option) => option.key === nodeFilter) ? nodeFilter : 'all';
  const filtered = useMemo(() => {
    const term = filter.trim().toLowerCase();
    const byNode = activeNode === 'all' ? byOrigin : byOrigin.filter((item) => nodeKeyOf(item) === activeNode);
    if (!term) return byNode;
    return byNode.filter((item) => [item.name, item.clusterName, item.node, item.status, item.containerId].some((field) => String(field || '').toLowerCase().includes(term)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [byOrigin, filter, activeNode]);
  const selected = resources.find((item) => String(item.id) === String(selectedId)) || externalResources.find((item) => String(item.id) === String(selectedId)) || null;

  // 1.5.156: inside a window with its own side menu the servers stand in the side menu ("All servers" = the list)
  const pickerItems = selected && !servers.some((item) => item.id === selected.id) ? [...servers, selected] : servers;
  useChapterPicker({
    label: hideApps && selected && isAppResource(selected) && detailOpen ? 'Apps' : (language === 'de' ? 'Server' : 'Servers'),
    allLabel: language === 'de' ? 'Alle Server' : 'All servers',
    items: pickerItems.map((item) => ({ id: item.id, label: item.name, status: String(item.status || '').toLowerCase() === 'running' ? 'on' : 'off' })),
    value: detailOpen && selected ? selected.id : '',
    onChange: (id) => { if (id) onDetails(id); else onCloseDetails(); }
  });
  if (detailOpen && selected?.external) {
    return <ExternalServerDetail key={selected.id} server={selected.server} language={language} onBack={onCloseDetails} onConsole={onConsole}
      onChanged={(next) => external.setServers((list) => list.map((item) => (item.id === next.id ? next : item)))}
      onDeleted={() => { external.reload(); onCloseDetails(); }} />;
  }
  if (detailOpen && selected && !isExternalId(selected.id)) {
    return <ServiceDetailView resource={selected} history={metrics?.[String(selected.id)]?.points || []} language={language} backLabel={hideApps && isAppResource(selected) ? 'Apps' : ''} onOpenPublicAccess={onOpenPublicAccess} onClone={onClone} onOpenFiles={onOpenFiles} initialTab={detailSection} onBack={onCloseDetails} onConsole={onConsole} onResourceUpdate={onResourceUpdate} onDeleted={onResourceDeleted} onTransferred={onResourceTransferred} />;
  }

  const de = language === 'de';
  const viewToggle = (extra = '') => (
    <div className={`svc-view-toggle${extra}`} role="group" aria-label={de ? 'Ansicht' : 'View'}>
      <button type="button" className={view === 'tiles' ? 'active' : ''} aria-pressed={view === 'tiles'} onClick={() => onViewChange?.('tiles')} title={de ? 'Kacheln' : 'Tiles'} aria-label={de ? 'Kacheln' : 'Tiles'}><ViewGlyph type="tiles" /></button>
      <button type="button" className={view === 'table' ? 'active' : ''} aria-pressed={view === 'table'} onClick={() => onViewChange?.('table')} title={de ? 'Tabelle' : 'Table'} aria-label={de ? 'Tabelle' : 'Table'}><ViewGlyph type="table" /></button>
    </div>
  );
  const createButtons = (
    <>
      {onAddServer ? <button type="button" className="btn-secondary" onClick={onAddServer}>{de ? 'Server hinzufügen' : 'Add server'}</button> : null}
      <button type="button" className="btn-primary" onClick={onOpenProvisioning}>Create container</button>
    </>
  );
  const showOriginFilter = originOptions.length > 2;

  // 1.5.153: on phones (up to 760 px) search and view toggle share one row, origin and node are two
  // dropdowns side by side instead of rows of chips, and "Create container" sits at the bottom right of the list.
  // The chips, the toggle and the buttons in the header stay for wider screens (CSS in selfhosted.css).
  return (
    <SectionCard className="svc-list-card" lead={(
      /* 1.4.53: search and origin chips like on the App Store page. */
      <div className="app-store-toolbar app-store-admin-toolbar svc-list-toolbar">
        <label className="app-store-search">
          <SearchIcon size={16} />
          <input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder={language === 'de' ? 'Server suchen…' : 'Search servers…'} />
        </label>
        {originOptions.length > 2 ? (
          <div className="app-store-categories" role="tablist" aria-label={language === 'de' ? 'Herkunft' : 'Origin'}>
            {originOptions.map((option) => (
              <button key={option.key} type="button" role="tab" aria-selected={activeOrigin === option.key} className={`app-store-chip ${activeOrigin === option.key ? 'active' : ''}`} onClick={() => setOrigin(option.key)}>
                {option.label} <span className="admin-filter-count">{option.count}</span>
              </button>
            ))}
          </div>
        ) : null}
        {showNodeFilter ? (
          /* 1.5.158: a select like in the administration, so search, filters and buttons stand in one row */
          <PortalSelect className="toolbar-filter-select svc-node-select" value={activeNode} onChange={(event) => setNodeFilter(event.target.value)} aria-label="Node">
            <option value="all">{language === 'de' ? 'Alle Nodes' : 'All nodes'}</option>
            {nodeOptions.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
          </PortalSelect>
        ) : null}
        {viewToggle(' svc-mobile-only svc-mobile-toggle')}
        {showOriginFilter || showNodeFilter ? (
          <div className="svc-mobile-only svc-mobile-filters">
            {showOriginFilter ? (
              <PortalSelect className="toolbar-filter-select" value={activeOrigin} onChange={(event) => setOrigin(event.target.value)} aria-label={de ? 'Herkunft' : 'Origin'}>
                {originOptions.map((option) => <option key={option.key} value={option.key}>{`${option.label} · ${option.count}`}</option>)}
              </PortalSelect>
            ) : null}
            {showNodeFilter ? (
              <PortalSelect className="toolbar-filter-select" value={activeNode} onChange={(event) => setNodeFilter(event.target.value)} aria-label="Node">
                <option value="all">{`${de ? 'Alle Nodes' : 'All nodes'} · ${byOrigin.length}`}</option>
                {nodeOptions.map((option) => <option key={option.key} value={option.key}>{`${option.label} · ${option.count}`}</option>)}
              </PortalSelect>
            ) : null}
          </div>
        ) : null}
      </div>
    )} action={(
      <div className="services-section-actions">
        {viewToggle()}
        {createButtons}
      </div>
    )}>
      {/* 1.5.158: above the list, so adding a server never needs scrolling */}
      <div className="svc-mobile-only svc-mobile-create">{createButtons}</div>
      {view === 'table' && filtered.length ? (
        <ServiceTable resources={filtered} language={language} onDetails={onDetails} onConsole={onConsole} onOpenPublicAccess={onOpenPublicAccess} />
      ) : (
        <div className="service-card-grid">
          {filtered.map((resource) => (
            <ServiceCard key={resource.id} resource={resource} history={metrics?.[String(resource.id)]?.points || []} onDetails={onDetails} onConsole={onConsole} />
          ))}
          {!filtered.length ? <EmptyState title={servers.length ? (language === 'de' ? 'Kein Server passt zum Filter' : 'No matching servers') : (language === 'de' ? 'Noch keine Server' : 'No servers yet')} text={servers.length ? (language === 'de' ? 'Anderen Filter versuchen.' : 'Try another filter.') : (language === 'de' ? 'Erstelle einen Container oder installiere eine App.' : 'Create a container or install an app.')} /> : null}
        </div>
      )}
    </SectionCard>
  );
}

function SettingsSummary({ profile, setProfile, saveProfile, savingProfile, error, notice, language }) {
  const de = language === 'de';
  return (
    <SettingsSection
      id="settings-profile"
      icon={UserIcon}
      title={de ? 'Profil' : 'Profile'}
      description={de ? 'Dein Anzeigename und die Zeitzone für Zeitangaben im Portal.' : 'Your display name and the time zone used for times in the portal.'}
      onSubmit={saveProfile}
      footer={<button type="submit" className="btn-primary" disabled={savingProfile}>{savingProfile ? (de ? 'Wird gespeichert…' : 'Saving…') : (de ? 'Profil speichern' : 'Save profile')}</button>}
    >
      <div className="settings-v8-fields cols-2">
        <SettingsField label="Name">
          <input value={profile.name || ''} onChange={(event) => setProfile((current) => ({ ...current, name: event.target.value }))} autoComplete="name" />
        </SettingsField>
        <SettingsField label={de ? 'Zeitzone' : 'Timezone'}>
          <input value={profile.timezone || ''} onChange={(event) => setProfile((current) => ({ ...current, timezone: event.target.value }))} placeholder="Europe/Berlin" />
        </SettingsField>
      </div>
      <SettingsMessage tone="danger">{error}</SettingsMessage>
      <SettingsMessage tone="success">{notice}</SettingsMessage>
    </SettingsSection>
  );
}

const profileKey = (profile) => JSON.stringify([profile?.name || '', profile?.timezone || '']);

export default function UserDashboard() {
  const { user, logout, applyUserPatch } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate(); // 1.5.102
  const requestedTabParam = searchParams.get('tab');
  useEditionRefresh(); // 1.5.141: an edition can update its menu (counts)
  const requestedTab = USER_DASHBOARD_TABS.has(requestedTabParam) || isEditionTab(user, requestedTabParam) ? requestedTabParam : 'dashboard';
  const requestedServiceId = searchParams.get('service') || '';
  const [activeTab, setActiveTab] = useState(requestedTab);
  const navItemsRef = React.useRef([]);
  const [resources, setResources] = useState([]);
  const external = useExternalServers(true); // 1.5.158: servers without a cluster (Server page and menu count)
  const [metrics, setMetrics] = useState({});
  const [profile, setProfile] = useState({});
  // 1.5.158: a changed name asks before it is lost (the section keeps its own Save button)
  const [savedProfile, setSavedProfile] = useState(null);
  useLeaveGuard({
    dirty: activeTab === 'settings' && savedProfile !== null && profileKey(profile) !== savedProfile,
    onDiscard: () => { const [name, timezone] = JSON.parse(savedProfile); setProfile((current) => ({ ...current, name, timezone })); }
  });
  const [loading, setLoading] = useState(true);
  const [navReady, setNavReady] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [selectedId, setSelectedId] = useState(requestedServiceId);
  const [detailOpen, setDetailOpen] = useState(requestedTab === 'services' && !!requestedServiceId);
  const [language, setLanguage] = useState(readStoredLanguage());
  const [provisioningOptions, setProvisioningOptions] = useState([]);
  const [createOpen, setCreateOpen] = useState(false);
  // 1.5.67: IPAM (IPAM=0 on the server hides it) and "Add server" in the mode Only for me
  // 1.5.69: both are options in the account settings (and can be switched off on the server)
  // 1.5.86: IP addresses and Racks only in the mode "Only for me", never in "Share with friends"
  const personalMode = user?.portalMode === 'personal';
  const ipamEnabled = personalMode && !!user?.features?.ipam;
  const racksEnabled = personalMode && !!user?.features?.racks;
  const patchesEnabled = personalMode && user?.role === 'admin';
  // 1.5.151: "Share with friends": every user updates his own servers (PATCH_USER=0 hides it)
  const ownPatchesEnabled = !personalMode && user?.features?.userPatches === true;
  // 1.5.102: in "Only for me" the owner gets the full backup center (Backup Server, jobs, restore)
  const backupCenterEnabled = personalMode && user?.role === 'admin' && user?.features?.backupCenter !== false;
  // 1.5.97: cluster health on the overview of the owner in "Only for me" (refreshed while the overview is open)
  const clusterHealth = useClusterHealth(patchesEnabled && activeTab === 'dashboard');
  const [addServerOpen, setAddServerOpen] = useState(false);
  useEffect(() => { window.__upcIpamOff = !ipamEnabled; }, [ipamEnabled]);
  const [cloneSource, setCloneSource] = useState(null); // 1.5.27: server to clone (classic dialog)
  const [savingProfile, setSavingProfile] = useState(false);
  const [activeProvisioningJob, setActiveProvisioningJob] = useState(null);
  const [appStoreEnabled, setAppStoreEnabled] = useState(false);
  const [appStoreCatalog, setAppStoreCatalog] = useState(true);
  const [customAppsEnabled, setCustomAppsEnabled] = useState(false);
  const navFlagKey = `portal-nav-flags-${user?.id || user?.email || 'user'}`;
  const [cachedNavFlags] = useState(() => { try { return JSON.parse(window.localStorage.getItem(navFlagKey) || 'null'); } catch (_) { return null; } });
  // Services layout: tiles (default) or table. Cached locally for an instant
  // first paint and stored in the user's profile so it follows the account.
  const [servicesView, setServicesView] = useState(() => {
    try { return window.localStorage.getItem('portal-services-view') === 'table' ? 'table' : 'tiles'; } catch (_) { return 'tiles'; }
  });
  const changeServicesView = useCallback((view) => {
    const next = view === 'table' ? 'table' : 'tiles';
    setServicesView(next);
    try { window.localStorage.setItem('portal-services-view', next); } catch (_) { /* storage unavailable */ }
    userApi.setServicesView(next).catch(() => {});
  }, []);
  const { theme, setTheme } = useTheme();

  const refreshMetrics = useCallback(async () => {
    try {
      const response = await userApi.getResourceMetrics('hour');
      setMetrics(response.data?.metrics || {});
    } catch (_) {
    }
  }, []);

  // 1.3.116: never stack polls – a slow response must not trigger parallel requests.
  const resourcesInFlight = React.useRef(null);
  const refreshResources = useCallback(async () => {
    if (resourcesInFlight.current) return resourcesInFlight.current;
    const run = (async () => {
    try {
      const response = await userApi.getResources();
      const nextResources = response.data?.resources || [];
      setResources((current) => {
        const currentSnapshot = JSON.stringify(current);
        const nextSnapshot = JSON.stringify(nextResources);
        return currentSnapshot === nextSnapshot ? current : nextResources;
      });
      setSelectedId((current) => current || nextResources[0]?.id || '');
      return nextResources;
    } catch (_) {
      // Keep the current service list during temporary background refresh failures.
      return null;
    }
    })();
    resourcesInFlight.current = run;
    try { return await run; } finally { resourcesInFlight.current = null; }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      // 1.4.1: provisioning options (Proxmox checks) no longer block the page.
      userApi.getProvisioningOptions()
        .then((optionsRes) => setProvisioningOptions(optionsRes.data?.clusters || optionsRes.data?.options || []))
        .catch(() => {});
      const [resourcesRes, profileRes, jobsRes, appStoreRes] = await Promise.all([
        userApi.getResources(),
        userApi.getProfile(),
        userApi.getProvisioningJobs(10).catch(() => ({ data: { jobs: [] } })),
        userApi.getAppStoreAvailability().catch(() => ({ data: { enabled: false } }))
      ]);
      const nextResources = resourcesRes.data?.resources || [];
      setResources(nextResources);
      // 1.4.45: prefetch guest disk data of running VMs (background).
      nextResources.filter(isRunningVm).slice(0, 12).forEach((item) => {
        if (!guestDiskMemo.has(String(item.id))) loadGuestDisk(item.id).catch(() => {});
      });
      // 1.5.23: the API answers with `user`; the name field in Settings stayed empty.
      const loadedProfile = profileRes.data?.profile || profileRes.data?.user || {};
      setProfile(loadedProfile);
      setSavedProfile(profileKey(loadedProfile));
      const storedView = profileRes.data?.user?.servicesView;
      if (storedView === 'table' || storedView === 'tiles') {
        setServicesView(storedView);
        try { window.localStorage.setItem('portal-services-view', storedView); } catch (_) { /* storage unavailable */ }
      }
      setActiveProvisioningJob((jobsRes.data?.jobs || []).find((item) => ['queued', 'running'].includes(item.status)) || null);
      setAppStoreEnabled(!!appStoreRes.data?.enabled);
      setAppStoreCatalog(appStoreRes.data?.catalog !== false);
      setCustomAppsEnabled(!!appStoreRes.data?.customApps);
      setSelectedId((current) => current || nextResources[0]?.id || '');
      refreshMetrics();
    } catch (err) {
      setError(getErrorMessage(err, 'The dashboard could not be loaded.'));
    } finally {
      setLoading(false);
      setNavReady(true);
    }
  }, [refreshMetrics]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    // Raised dark-mode panels (same look as the Settings page) on the main user pages.
    const elevatedTabs = ['dashboard', 'services', 'apps', 'appstore', 'public-access', 'backups', 'logs', 'tasks'];
    document.body.classList.toggle('ui-elevated-panels', elevatedTabs.includes(activeTab));
    return () => document.body.classList.remove('ui-elevated-panels');
  }, [activeTab]);
  useEffect(() => {
    let stopped = false;
    const refreshAvailability = async () => {
      if (document.visibilityState === 'hidden') return;
      try {
        const response = await userApi.getAppStoreAvailability();
        if (!stopped) {
          setAppStoreEnabled(!!response.data?.enabled);
          setAppStoreCatalog(response.data?.catalog !== false);
          setCustomAppsEnabled(!!response.data?.customApps);
        }
      } catch (_) {
        if (!stopped) setAppStoreEnabled(false);
      }
    };
    const timer = window.setInterval(refreshAvailability, 15000);
    document.addEventListener('visibilitychange', refreshAvailability);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshAvailability);
    };
  }, []);
  useEffect(() => {
    if (!loading && !appStoreEnabled && (['apps', 'appstore'].includes(requestedTab) || ['apps', 'appstore'].includes(activeTab))) {
      setActiveTab('dashboard');
      setSearchParams({});
    }
  }, [loading, appStoreEnabled, requestedTab, activeTab, setSearchParams]);
  const lastUrlStateRef = React.useRef(''); // 1.5.157
  useEffect(() => {
    if (['apps', 'appstore'].includes(requestedTab) && !appStoreEnabled) return;
    // 1.5.157: follow the address only when it really changed. Before, this also ran when selectTab
    // changed activeTab: the router updates the address a moment later (transition), the old tab was
    // still in it and was set again (first click on Dashboard reloaded the settings page once).
    const urlState = `${requestedTab}|${requestedServiceId}|${appStoreEnabled ? 1 : 0}`;
    if (lastUrlStateRef.current === urlState) return;
    lastUrlStateRef.current = urlState;
    if (requestedTab !== activeTab) setActiveTab(requestedTab);
    if (requestedTab === 'services' && requestedServiceId) {
      if (String(selectedId) !== String(requestedServiceId)) setSelectedId(requestedServiceId);
      if (!detailOpen) setDetailOpen(true);
    } else if (requestedTab !== 'services' || !requestedServiceId) {
      if (detailOpen) setDetailOpen(false);
    }
  }, [requestedTab, requestedServiceId, appStoreEnabled, activeTab, selectedId, detailOpen]);
  useEffect(() => {
    let stopped = false;
    const refreshVisibleResources = () => {
      if (stopped || document.visibilityState === 'hidden') return;
      refreshResources();
    };
    const timer = window.setInterval(refreshVisibleResources, 5000);
    document.addEventListener('visibilitychange', refreshVisibleResources);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshVisibleResources);
    };
  }, [refreshResources]);

  useEffect(() => {
    const timer = window.setInterval(refreshMetrics, 60000);
    return () => window.clearInterval(timer);
  }, [refreshMetrics]);

  // 1.5.47: file manager and console always open in a new tab (the desktop look was removed).
  const openServerFiles = (resource) => openPortalTab(`/servers/${resource.id}/files`);
  const openConsole = (resourceId) => openPortalTab(`/console/${resourceId}`);

  const selectTab = useCallback((key) => {
    const requestedKey = USER_DASHBOARD_TABS.has(key) || isEditionTab(user, key) ? key : 'dashboard';
    const nextKey = (['apps', 'appstore'].includes(requestedKey) && !appStoreEnabled) ? 'dashboard' : requestedKey;
    setActiveTab(nextKey);
    setDetailOpen(false);
    setSearchParams(nextKey === 'dashboard' ? {} : { tab: nextKey });
  }, [appStoreEnabled, setSearchParams, user]);

  // 1.4.186: back from linking Pocket ID: open the settings at that chapter
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const linked = params.get('sso_linked') === '1';
    const failed = params.get('sso_error');
    if (!linked && !failed) return;
    try { window.sessionStorage.setItem('hp-sso-result', linked ? 'linked' : `error:${failed}`); } catch (_) { /* storage unavailable */ }
    params.delete('sso_linked'); params.delete('sso_error');
    const query = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
    window.setTimeout(() => selectTab('settings'), 400);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 1.5.153: optional section of the detail page, e.g. 'settings' from the app menu „Settings“
  const [detailSection, setDetailSection] = useState('');
  const openServiceDetails = (resourceId, section = '') => {
    setDetailSection(typeof section === 'string' ? section : '');
    rememberSearchVisit(`${user?.id || 'user'}-user`, `service-${resourceId}`); // 1.5.149: recently visited in the search
    setSelectedId(resourceId);
    setDetailOpen(true);
    setActiveTab('services');
    setSearchParams({ tab: 'services', service: String(resourceId) });
  };

  // 1.3.113: jump from a server or app straight to its Public Access entry.
  const [publicAccessTarget, setPublicAccessTarget] = useState(() => (requestedTab === 'public-access' ? requestedServiceId : ''));
  const openPublicAccess = (resourceId) => {
    setPublicAccessTarget(String(resourceId));
    setDetailOpen(false);
    setActiveTab('public-access');
    setSearchParams({ tab: 'public-access', service: String(resourceId) });
  };

  // 1.3.136: installing from the App Store continues on the Apps page with the progress popup.
  const [startedInstall, setStartedInstall] = useState(null);
  const clearStartedInstall = useCallback(() => setStartedInstall(null), []);

  const closeServiceDetails = () => {
    setDetailOpen(false);
    // Apps open their server details from "Apps" – go back there.
    const current = resources.find((item) => String(item.id) === String(selectedId));
    if (isAppResource(current) && appStoreEnabled) {
      setActiveTab('apps');
      setSearchParams({ tab: 'apps' });
      return;
    }
    setSearchParams({ tab: 'services' });
  };

  const updateResource = useCallback((nextResource) => {
    if (!nextResource?.id) return;
    setResources((current) => current.map((item) => String(item.id) === String(nextResource.id) ? nextResource : item));
  }, []);

  const handleResourceDeleted = useCallback(async () => {
    setDetailOpen(false);
    setSelectedId('');
    setSearchParams({ tab: 'services' });
    await load();
  }, [load, setSearchParams]);

  const handleResourceTransferred = useCallback(async () => {
    setDetailOpen(false);
    setSelectedId('');
    setSearchParams({ tab: 'services' });
    await load();
  }, [load, setSearchParams]);

  const saveProfile = async (event) => {
    event.preventDefault();
    setSavingProfile(true);
    setError('');
    setNotice('');
    try {
      const response = await userApi.updateProfile({ name: profile.name, timezone: profile.timezone });
      const nextProfile = { ...profile, ...(response.data?.profile || response.data?.user || {}) };
      setProfile(nextProfile);
      applyUserPatch({ name: nextProfile.name || profile.name });
      setSavedProfile(profileKey(nextProfile)); // 1.5.158
      setNotice('Profile updated.');
    } catch (err) {
      setError(getErrorMessage(err, 'The profile could not be saved.'));
    } finally {
      setSavingProfile(false);
    }
  };

  const changeLanguage = async (value) => {
    setLanguage(value);
    storeLanguage(value);
    applyUserPatch({ preferredLanguage: value });
    try {
      await userApi.updateLanguage(value);
    } catch (_) {
    }
  };

  // 1.4.178: menu entries that depend on the loaded data (Apps, App Store, Backups) come from the
  // last visit while loading; they are greyed out until ready.
  // 1.5.87: Public Access only when at least one cluster of the account's servers allows publishing
  const loadedFlags = { appStore: appStoreEnabled, catalog: appStoreCatalog, backups: resources.some((resource) => resource.clusterBackupsEnabled), publicAccess: resources.some((resource) => resource.publishingClusterEnabled === true) };
  const flags = loading && cachedNavFlags ? cachedNavFlags : loadedFlags;
  const fromCache = loading && !!cachedNavFlags;
  const navItems = [
    { key: 'dashboard', label: 'Dashboard', icon: HomeIcon },
    { key: 'services', label: 'Servers', icon: ServerIcon, count: (appStoreEnabled ? resources.filter((item) => !isAppResource(item)).length : resources.length) + external.servers.length }, // 1.5.158: with servers without a cluster
    ...(flags.appStore ? [
      { key: 'apps', label: 'Apps', icon: AppStoreIcon, count: resources.filter(isAppResource).length || undefined, pending: fromCache },
      ...(flags.catalog ? [{ key: 'appstore', label: 'App Store', icon: StoreIcon, pending: fromCache }] : [])
    ] : []),
    // 1.5.149: grouped by topic: what you have, network and hardware, upkeep, then history and settings
    ...(flags.publicAccess ? [{ key: 'public-access', label: language === 'de' ? 'Öffentlicher Zugriff' : 'Public Access', icon: GlobeIcon, pending: fromCache }] : []),
    // 1.5.67: IPAM
    ...(ipamEnabled ? [{ key: 'ipam', label: language === 'de' ? 'IP-Adressen' : 'IP addresses', icon: NetworkIcon }] : []),
    ...(racksEnabled ? [{ key: 'racks', label: 'Racks', icon: RackIcon }] : []),
    ...(flags.backups || backupCenterEnabled ? [{ key: 'backups', label: language === 'de' ? 'Backups' : 'Backups', icon: BackupIcon, pending: fromCache }] : []),
    // 1.5.96: patch management for the owner in "Only for me"
    ...(patchesEnabled || (ownPatchesEnabled && resources.length > 0) ? [{ key: 'updates', label: 'Updates', icon: PatchIcon }] : []),
    // 1.4.58: scheduled tasks (updates, reboot, scripts)
    { key: 'tasks', label: language === 'de' ? 'Aufgaben' : 'Tasks', icon: ClockIcon },
    { key: 'logs', label: 'Logs', icon: LogsIcon },
    // 1.5.140: pages of the edition (none in plain UPC)
    ...editionNavItems({ where: 'user', user, language }),
    { key: 'settings', label: 'Settings', icon: SettingsIcon }
  ];

  navItemsRef.current = navItems;
  const flagsJson = JSON.stringify(loadedFlags);
  useEffect(() => {
    if (loading || error) return;
    try { window.localStorage.setItem(navFlagKey, flagsJson); } catch (_) { /* storage unavailable */ }
  }, [loading, error, flagsJson, navFlagKey]);
  // 1.5.87: ?tab=public-access without a cluster that allows publishing goes to the dashboard
  useEffect(() => {
    if (!loading && !error && activeTab === 'public-access' && !loadedFlags.publicAccess) selectTab('dashboard');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, error, activeTab, loadedFlags.publicAccess]);

  // 1.5.149: hidden because a setup is missing: the search says why and leads to the place (administrators only)
  const [appStoreProblem, setAppStoreProblem] = useState(null);
  useEffect(() => {
    if (loading || appStoreEnabled || user?.role !== 'admin' || user?.adminMode) { setAppStoreProblem(null); return undefined; }
    let stopped = false;
    adminApi.getAppStoreSettings().then((response) => { if (!stopped) setAppStoreProblem(response.data || null); }).catch(() => {});
    return () => { stopped = true; };
  }, [loading, appStoreEnabled, user?.role, user?.adminMode]);
  useEffect(() => { if (!loading) runQueuedSettingJump(); }, [loading]);
  const setupHints = useMemo(() => {
    const de = language === 'de';
    const hints = [];
    const isAdmin = user?.role === 'admin' && !user?.adminMode;
    const go = (target) => () => goToSetting(navigate, target);
    const store = isAdmin && !appStoreEnabled ? appStoreSetupProblem(appStoreProblem, de) : null;
    if (store) hints.push(setupHintItem({ id: 'appstore', de, title: 'App Store', reason: store.reason, goLabel: store.goLabel, keys: 'apps app store installieren install', go: go(store.target), place: placePath(store.target, de) }));
    if (isAdmin && !loading && resources.length && !loadedFlags.publicAccess) {
      hints.push(setupHintItem({ id: 'public-access', de, title: de ? 'Öffentlicher Zugriff' : 'Public Access', reason: de ? 'Kein Cluster deiner Server hat Pangolin verbunden.' : 'No cluster of your servers has Pangolin connected.', goLabel: de ? 'Pangolin öffnen' : 'Open Pangolin', keys: 'public access öffentlich veröffentlichen publish pangolin domain', go: go({ view: 'admin', page: 'pangolin', tab: ['Connection', 'Verbindung'], label: ['URL', 'URL'] }), place: placePath({ view: 'admin', page: 'pangolin', tab: ['Connection', 'Verbindung'] }, de) }));
    }
    if (personalMode && user?.features?.ipamAvailable && !ipamEnabled) {
      hints.push(setupHintItem({ id: 'ipam', de, title: de ? 'IP-Adressen' : 'IP addresses', reason: de ? 'In deinen Settings ausgeschaltet.' : 'Switched off in your settings.', goLabel: de ? 'Einschalten' : 'Turn on', keys: 'ip adressen ipam addresses', go: go({ view: 'user', page: 'settings', label: ['IP addresses', 'IP-Adressen'], section: 'settings-features' }), place: placePath({ view: 'user', page: 'settings', card: ['Features', 'Funktionen'] }, de) }));
    }
    if (personalMode && user?.features?.racksAvailable && !racksEnabled) {
      hints.push(setupHintItem({ id: 'racks', de, title: 'Racks', reason: de ? 'In deinen Settings ausgeschaltet.' : 'Switched off in your settings.', goLabel: de ? 'Einschalten' : 'Turn on', keys: 'racks schrank', go: go({ view: 'user', page: 'settings', label: ['Racks', 'Racks'], section: 'settings-features' }), place: placePath({ view: 'user', page: 'settings', card: ['Features', 'Funktionen'] }, de) }));
    }
    return hints;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language, appStoreEnabled, appStoreProblem, loading, loadedFlags.publicAccess, resources.length, personalMode, ipamEnabled, racksEnabled, user]);

  const searchItems = useMemo(() => {
    const serviceItems = resources.map((resource) => ({
      id: `service-${resource.id}`,
      label: resource.name,
      // 1.5.149: path in the menu (Server or Apps › cluster), then the type
      description: `${searchPath([isAppResource(resource) && appStoreEnabled ? 'Apps' : 'Server', resource.clusterName || 'Unknown cluster'], language === 'de')} · ${resourceTypeLabel(resource)}`,
      category: isAppResource(resource) ? 'App' : 'Server',
      icon: isAppResource(resource) ? AppStoreIcon : ServerIcon,
      keywords: `${resource.name} ${resource.clusterName || ''} ${resource.node || ''} ${resource.containerId || ''}`,
      onSelect: () => openServiceDetails(resource.id)
    }));
    // 1.5.158: servers without a cluster
    external.servers.forEach((server) => serviceItems.push({
      id: `service-ext-${server.id}`,
      label: server.name,
      description: `${searchPath(['Server', language === 'de' ? 'Kein Cluster' : 'No cluster'], language === 'de')} · ${server.host}`,
      category: 'Server',
      icon: ServerIcon,
      keywords: `${server.name} ${server.host} ${server.info?.hostname || ''} ${server.info?.os || ''} ssh extern external`,
      onSelect: () => openServiceDetails(`ext-${server.id}`)
    }));
    const helpItem = { id: 'menu-help', label: language === 'de' ? 'Hilfe & Dokumentation' : 'Help & documentation', description: language === 'de' ? 'Hilfe › Anleitungen zu allen Seiten' : 'Help › guides for every page', category: 'Apps', icon: BookIcon, keywords: 'hilfe help doku dokumentation documentation anleitung guide faq', onSelect: () => selectTab('help') };
    const de = language === 'de';
    const settingItems = settingsSearchItems({ where: 'user', de, openSettings: () => selectTab('settings') }); // 1.5.55
    if ((user?.edition?.id || 'upc') === 'upc' && user?.features?.onboardingAvailable !== false) settingItems.push({ id: 'onboarding-tour', label: de ? 'Einrichtungs-Rundgang' : 'Setup tour', description: de ? 'Startet den Rundgang durch die Menüs' : 'Starts the tour through the menus', category: 'Help', icon: BookIcon, keywords: 'rundgang tour onboarding einrichtung setup start hilfe help', onSelect: () => window.dispatchEvent(new CustomEvent('upc-onboarding-start')) }); // 1.5.156
    // 1.5.149: single settings of this view with their path, for administrators also those of the administration
    const isAdmin = user?.role === 'admin' && !user?.adminMode;
    const pageSettings = pageSettingsSearchItems({ where: 'user', de, personal: personalMode, pages: navItemsRef.current || [], open: (key) => selectTab(key) });
    const adminSettings = isAdmin ? pageSettingsSearchItems({
      where: 'admin', de, personal: personalMode, root: 'Admin', crossView: true, idPrefix: 'x-',
      pages: adminPagesFor({ personal: personalMode, edition: user?.edition?.id || 'upc', backupCenter: user?.features?.backupCenter !== false }),
      open: (key) => navigate(`/admin?tab=${key}`)
    }) : [];
    // 1.5.149: actions (User settings › Search › Actions in the search)
    const actionItems = [
      ...openActionItems({ de, onCreate: () => setCreateOpen(true), onAddServer: personalMode && user?.role === 'admin' ? () => setAddServerOpen(true) : null }),
      ...resourceActionItems({ resources, de, personalAdmin: backupCenterEnabled, onChanged: refreshResources })
    ];
    return [helpItem, ...serviceItems, ...settingItems, ...pageSettings, ...adminSettings, ...actionItems, ...setupHints];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resources, external.servers, language, setupHints, navReady, personalMode, user, backupCenterEnabled, appStoreEnabled]);

  const selectedResource = resources.find((item) => String(item.id) === String(selectedId));
  const appDetailOpen = appStoreEnabled && activeTab === 'services' && detailOpen && isAppResource(selectedResource);
  const activeTitle = appDetailOpen ? 'Apps' : { dashboard: 'Dashboard', services: 'Server', apps: 'Apps', appstore: 'App Store', 'public-access': language === 'de' ? 'Öffentlicher Zugriff' : 'Public Access', logs: 'Logs', tasks: language === 'de' ? 'Aufgaben' : 'Tasks', backups: 'Backups', settings: 'Settings', help: language === 'de' ? 'Hilfe' : 'Help', updates: 'Updates', ipam: language === 'de' ? 'IP-Adressen' : 'IP addresses', racks: 'Racks' }[activeTab] || navItems.find((item) => item.key === activeTab)?.label; // 1.5.111; 1.5.140: edition pages: Updates, IP addresses and Racks have a page title too

  // Page content per menu key.
  const renderTab = (tab) => {
    const de = language === 'de';
    const editionPage = renderEditionTab({ where: 'user', tab, user, language, selectTab }); // 1.5.140
    if (editionPage) return editionPage;
    if (tab === 'help') {
      // 1.5.23: the classic view has its own chapters and classic screenshots.
      return <div className="upc-help-page"><HelpApp language={language} user={user} where="user" onOpenApp={(key) => selectTab(key)} onOpenSettings={() => selectTab('settings')} /></div>;
    }
    if (tab === 'dashboard') {
      return <UserOverview
        resources={resources}
        metrics={metrics}
        language={language}
        onOpenProvisioning={() => setCreateOpen(true)}
        onSelectService={openServiceDetails}
        onConsole={openConsole}
        onOpenApps={appStoreEnabled ? () => selectTab('apps') : null}
        onOpenServers={() => selectTab('services')}
        clusterHealth={patchesEnabled ? clusterHealth : null}
        onOpenUpdates={patchesEnabled ? () => selectTab('updates') : null}
        user={user}
        onOpenTab={selectTab}
      />;
    } else if (tab === 'services') {
      return <UserServices external={external} onAddServer={user?.portalMode === 'personal' && user?.role === 'admin' ? () => setAddServerOpen(true) : null} onOpenFiles={openServerFiles} resources={resources} metrics={metrics} selectedId={selectedId} detailOpen={detailOpen} language={language} onDetails={openServiceDetails} onCloseDetails={closeServiceDetails} onConsole={openConsole} onOpenProvisioning={() => setCreateOpen(true)} onResourceUpdate={updateResource} onResourceDeleted={handleResourceDeleted} onResourceTransferred={handleResourceTransferred} view={servicesView} onViewChange={changeServicesView} hideApps={appStoreEnabled} onOpenPublicAccess={openPublicAccess} onClone={setCloneSource} detailSection={detailSection} />;
    } else if (tab === 'public-access') {
      if (!loading && !loadedFlags.publicAccess) return renderTab('dashboard'); // 1.5.87: no cluster allows publishing
      return <UserPublicAccess resources={resources} language={language} onResourceUpdate={updateResource} initialResourceId={publicAccessTarget} onOpenDetails={openServiceDetails} />;
    } else if (tab === 'logs') {
      return <UserLogs resources={resources} language={language} />;
    } else if (tab === 'tasks') {
      return <UserTasks resources={resources} language={language} />;
    } else if (tab === 'ipam' && ipamEnabled) {
      return <UserIpam resources={resources} language={language} />;
    } else if (tab === 'updates' && patchesEnabled) {
      return <PatchManagement language={language} />;
    } else if (tab === 'updates' && ownPatchesEnabled) {
      return <PatchManagement language={language} scope="user" />;
    } else if (tab === 'racks' && racksEnabled) {
      return <UserRacks language={language} />;
    } else if (tab === 'backups') {
      if (backupCenterEnabled) return <BackupCenter language={language} onOpenSettings={() => navigate('/admin?tab=pbs')} nodeBackups={user?.features?.nodeBackups === true} />;
      return <UserBackups language={language} />;
    } else if (tab === 'apps' && appStoreEnabled) {
      return <UserAppStore key="apps-mine" view="mine" language={language} resources={resources} onOpenService={openServiceDetails} onOpenPublicAccess={openPublicAccess} onChanged={refreshResources} onOpenStore={appStoreCatalog ? () => selectTab('appstore') : null} customAppsEnabled={customAppsEnabled} openDeploymentOnLoad={startedInstall} onDeploymentOpened={clearStartedInstall} />;
    } else if (tab === 'appstore' && appStoreEnabled) {
      return <UserAppStore key="apps-store" view="store" language={language} resources={resources} onOpenService={openServiceDetails} onOpenPublicAccess={openPublicAccess} onChanged={refreshResources} onOpenApps={() => selectTab('apps')} onInstallStarted={(deployment) => { setStartedInstall(deployment); selectTab('apps'); }} />;
    } else {
      return (
        <SettingsPage className="user-settings-v8">
          <button type="button" className="upc-help-entry" onClick={() => selectTab('help')}>
            <span className="upc-help-entry-icon"><BookIcon size={20} /></span>
            <span className="upc-help-entry-text"><strong>{de ? 'Hilfe & Dokumentation' : 'Help & documentation'}</strong><small>{de ? 'Anleitungen mit Bildern zu Servern, Apps, Backups und mehr.' : 'Guides with pictures for servers, apps, backups and more.'}</small></span>
            <ChevronRightIcon size={16} />
          </button>
          <SettingsSummary profile={profile} setProfile={setProfile} saveProfile={saveProfile} savingProfile={savingProfile} error={error} notice={notice} language={language} />
          <AvatarSettingsPanel language={language} />
          <AppearanceSettingsSection language={language} theme={theme} setTheme={setTheme} onLanguageChange={changeLanguage} />
          <FeatureSettingsSection language={language} />
          <SearchSettingsSection language={language} />
          <AccountEmailSettingsPanel language={language} />
          <AccountPasswordSettingsPanel language={language} />
          <MfaSettingsPanel language={language} />
          <SessionsPanel language={language} />
          <NotificationSettingsPanel language={language} />
          {/* 1.5.113: no firewall rules in "Only for me", so no network settings either */}
          {user?.portalMode === 'personal' && !user?.personalFirewall ? null : <NetworkSettingsPanel language={language} />}
          <SshKeysSettingsPanel language={language} />
          <OidcLinkPanel language={language} />
          <KeyboardShortcutsSection language={language} />
        </SettingsPage>
      );
    }
  
  };

  let content = loading ? <PageSkeleton variant={activeTab} /> : renderTab(activeTab);

  // 1.5.141: what an edition shell may use; unused in UPC
  const editionShell = {
    language, navItems, renderPage: renderTab, activeKey: appDetailOpen ? 'apps' : activeTab, selectTab, resources, loading, searchItems,
    installed: appStoreEnabled ? resources.filter(isAppResource) : [],
    onLogout: logout, openDetails: openServiceDetails, openConsole,
    openInstalled: (resource) => {
      const url = servicePrimaryUrl(resource);
      if (url) window.open(url, '_blank', 'noopener,noreferrer');
      else openServiceDetails(resource.id);
    }
  };

  return (
    <>
      <EditionShell where="user" user={user} shell={editionShell}>
      <PortalShell
        user={user}
        title={activeTitle}
        detailTitle={activeTab === 'services' && detailOpen ? (resources.find((item) => String(item.id) === String(selectedId))?.name || external.servers.find((item) => `ext-${item.id}` === String(selectedId))?.name || '') : ''}
        navItems={navItems}
        navLoading={!navReady}
        activeKey={appDetailOpen ? 'apps' : activeTab}
        onSelect={selectTab}
        onLogout={logout}
        onOpenSettings={() => selectTab('settings')}
        language={language}
        onLanguageChange={changeLanguage}
        searchItems={searchItems}
        searchPlaceholder={language === 'de' ? 'Server, Apps, Seiten, Einstellungen oder Aktionen suchen…' : 'Search servers, apps, pages, settings or actions…'}
        searchScope={`${user?.id || 'user'}-user`}
        searchActions={user?.features?.searchActions !== false}
      >
        {error && activeTab !== 'settings' ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
        {content}
      </PortalShell>
      </EditionShell>
      <HermesChatBubble language={language} mode="user" />

      {cloneSource ? (
        <Modal title={language === 'de' ? `${cloneSource.name} klonen` : `Clone ${cloneSource.name}`} onClose={() => setCloneSource(null)} className="create-machine-modal clone-server-modal" hideClose>
          <CloneServerForm
            resource={cloneSource}
            resources={resources}
            language={language}
            variant="classic"
            onCancel={() => setCloneSource(null)}
            onStarted={(job) => { setCloneSource(null); if (job) { setActiveProvisioningJob(job); setCreateOpen(true); } load(); }}
          />
        </Modal>
      ) : null}
      {createOpen ? (
        <CreateMachineModal
          options={provisioningOptions}
          initialJob={activeProvisioningJob}
          onClose={() => setCreateOpen(false)}
          onCreated={load}
          ipamEnabled={ipamEnabled}
        />
      ) : null}
      {addServerOpen ? (
        <UserAddServerModal
          language={language}
          ipamEnabled={ipamEnabled}
          existing={resources}
          onClose={() => setAddServerOpen(false)}
          onAdded={() => { setAddServerOpen(false); load(); }}
        />
      ) : null}
    </>
  );
}
