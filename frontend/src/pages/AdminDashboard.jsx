import AdminFileManagerSettings from '../components/files/AdminFileManagerSettings';
import SsoIcon from '../components/SsoIcon';
import PangolinIcon from '../components/PangolinIcon';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import SegmentBar from '../components/SegmentBar';
import { portalConfirm, portalAlert } from '../services/confirm';
import { useNavigate, useSearchParams } from 'react-router-dom';
import PortalShell from '../components/PortalShell';
import { openPortalTab } from '../services/portalContext'; // 1.5.141: console from the desktop look
import PageSkeleton from '../components/PageSkeleton';
import {
  DashboardIcon,
  StartPageIcon,
  ServerIcon,
  UserIcon,
  SettingsIcon,
  UserSettingsIcon,
  GlobeIcon,
  HomeIcon,
  BellIcon,
  LockIcon,
  LinkIcon,
  BotIcon,
  BackupIcon,
  BackupServerIcon,
  NodeBackupIcon,
  AppStoreIcon,
  MailIcon,
  ClockIcon,
  RocketIcon,
  SearchIcon
} from '../components/Icons';
import { BookIcon, OpenExternalIcon, PatchIcon, TemplateIcon } from '../components/Icons';
import PatchManagement from '../components/PatchManagement';
import BackupCenter from '../components/BackupCenter'; // 1.5.102
import NodeBackups from '../components/NodeBackups'; // 1.5.158
import PbsServers from '../components/PbsServers';
import HelpApp from '../components/help/HelpApp';
import PangolinApp from '../components/PangolinApp';
import { settingsSearchItems, pageSettingsSearchItems, setupHintItem, runQueuedSettingJump, searchPath, jumpToSetting } from '../utils/settingsSearch';
import { PlusIcon } from '../components/Icons'; // 1.5.149
import OverviewBoard from '../components/OverviewBoard';
import { ADMIN_TILES, tileModules, tileModuleType, useDashboardTiles } from '../components/dashboard/DashboardTiles'; // 1.5.149
import PocketIdSettings from '../components/PocketIdSettings';

import { ActionMenu, Breadcrumb, EmptyState, InlineNotice, SectionCard, StatCard, StatusBadge, statusLabel } from '../components/UiBits';
import useUrlTab from '../hooks/useUrlTab'; // 1.5.158
import { rowOpen } from '../utils/rowOpen';
import { useLeaveGuard } from '../components/FloatingSave';
import { useAuth } from '../context/AuthContext';
import { adminApi, getErrorMessage } from '../services/api';
import { readStoredLanguage, storeLanguage } from '../components/LanguageSwitch';
import AdminEmailSettings from '../components/AdminEmailSettings';
import AdminAccountSettings from '../components/AdminAccountSettings';
import SelfServiceSettings from '../components/SelfServiceSettings';
import TemplateManager from '../components/TemplateManager';
import AppStoreAdmin from '../components/AppStoreAdmin';
import MaintenanceManager from '../components/MaintenanceManager';
import AuditLog from '../components/AuditLog';
import AdminBackupSettings from '../components/AdminBackupSettings';
import ClusterHealthDisplaySettings from '../components/ClusterHealthDisplaySettings';
import HomeBoardEditor from '../components/homeboard/HomeBoardEditor'; // 1.5.158
import AdminResourceCredentials from '../components/AdminResourceCredentials';
import HermesAgentSettings from '../components/HermesAgentSettings';
import TiksConnectorSettings from '../components/TiksConnectorSettings';
import AttentionPanel from '../components/AttentionPanel'; // 1.5.153
import HermesChatBubble from '../components/HermesChatBubble';
import PortalSelect from '../components/PortalSelect';
import ChipFilter from '../components/ChipFilter';
import Modal from '../components/Modal';
import ServiceLogo from '../components/ServiceLogo';
import ResourceIconPicker from '../components/ResourceIconPicker'; // 1.5.120
import { editionNavItems, renderEditionTab, editionTabAlias, useEditionRefresh, EditionShell } from '../editions'; // 1.5.140, 1.5.141: aliases, refresh
import AppLinkWarnings from '../components/AppLinkWarnings'; // 1.5.130
import TrashButton from '../components/TrashButton';
import { ActiveNowBody, usePresence, userPresence } from '../components/ActiveUsers'; // 1.5.158
import { ChapterPicker, ChapterRail } from '../components/chapterFrame.js';
import { AdminExternalServers } from '../components/external/ExternalServers'; // 1.5.158: servers without a cluster
import { defaultCluster, sortClusters } from '../utils/clusterOrder'; // 1.5.161

function formatPercent(value) {
  const number = Number(value || 0);
  if (!Number.isFinite(number)) return '—';
  return `${number.toFixed(number >= 10 ? 0 : 1)}%`;
}


function CrudTable({ columns, rows, renderActions, emptyText = 'Nothing here yet.', className = '' }) {
  if (!rows.length) return <EmptyState title="No entries" text={emptyText} />;
  return (
    <div className={`crud-table-wrap ${className ? `${className}-wrap` : ''}`.trim()}>
      <table className={`crud-table-clean ${className}`.trim()}>
        <thead>
          <tr>
            {columns.map((column) => <th key={column.key} className={`crud-col-${column.key}`}>{column.label}</th>)}
            {renderActions ? <th>Actions</th> : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              {columns.map((column) => <td key={column.key} className={`crud-col-${column.key}`} data-label={typeof column.label === 'string' ? column.label : ''}>{column.render ? column.render(row) : row[column.key]}</td>)}
              {renderActions ? <td className="actions-cell" data-label="Actions">{renderActions(row)}</td> : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}


function formatJoinDate(value) {
  if (!value) return '—';
  const date = new Date(String(value).replace(' ', 'T') + (String(value).includes('Z') || String(value).includes('+') ? '' : 'Z'));
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString();
}

/* Users and groups in the same list style as the admin service list. */
function AdminEntityList({ type, rows, resources = [], groups = [], users = [], onEdit, onDelete, emptyText, presence = null }) {
  const memberId = (member) => String(typeof member === 'object' && member !== null ? (member.id ?? member.user_id ?? member.userId) : member);
  const memberLabel = (member) => {
    if (typeof member === 'object' && member !== null && (member.name || member.email)) return member.name || member.email;
    const found = users.find((user) => String(user.id) === memberId(member));
    return found ? (found.name || found.email) : '';
  };
  if (!rows.length) return <EmptyState title="No entries" text={emptyText} />;
  return (
    <div className="admin-service-list admin-entity-list">
      {rows.map((row) => {
        if (type === 'user') {
          const serviceCount = resources.filter((item) => String(item.user_id ?? item.userId ?? '') === String(row.id)).length;
          const groupNames = groups.filter((group) => (group.members || []).some((member) => memberId(member) === String(row.id))).map((group) => group.name);
          const isAdmin = String(row.role || '').toLowerCase() === 'admin';
          return (
            <article className="admin-service-list-item admin-entity-list-item is-row-link" key={row.id} onClick={rowOpen(() => onEdit(row))}>
              <div className="admin-service-list-identity">
                <div className="admin-service-list-title">
                  <strong title={row.name || row.email || ''}>{row.name || row.email || `User ${row.id}`}</strong>
                  <span className={`status-badge admin-role-badge ${isAdmin ? 'is-admin' : ''}`}>{isAdmin ? 'Admin' : 'User'}</span>
                </div>
                <span title={row.email || ''}>{row.email || '—'}</span>
              </div>
              <div className="admin-service-list-metrics" aria-label="User overview">
                <div><span>Servers</span><strong>{serviceCount}</strong></div>
                <div><span>Since</span><strong>{formatJoinDate(row.created_at || row.createdAt)}</strong></div>
                {(() => {
                  // 1.5.158: who is using the portal right now ("Share with friends")
                  const de = readStoredLanguage() === 'de';
                  const status = userPresence(presence, row.id, de);
                  if (!status) return null;
                  const text = [status.label, status.place].filter(Boolean).join(' · ');
                  return (
                    <div className="upc-presence-metric"><span>{de ? 'Aktivität' : 'Activity'}</span>
                      <strong className="upc-presence" title={[text, status.since].filter(Boolean).join(' · ')}>
                        {status.tone !== 'off' ? <i className={`dt-dot ${status.tone === 'ok' ? 'is-ok' : 'is-off'}`} aria-hidden="true" /> : null}
                        <span>{text}</span>
                      </strong>
                    </div>
                  );
                })()}
              </div>
              <div className="admin-service-list-assignment">
                <div><span>Groups</span><strong title={groupNames.join(', ')}>{groupNames.length ? groupNames.join(', ') : '—'}</strong></div>
              </div>
              <div className="admin-service-list-action">
                <button type="button" className="btn-secondary btn-small" onClick={() => onEdit(row)}>Edit</button>
                <TrashButton label="Delete" small onClick={() => onDelete(row)} />
              </div>
            </article>
          );
        }
        const members = row.members || [];
        const memberCount = members.length || Number(row.member_count || 0);
        const serviceCount = resources.filter((item) => String(item.group_id ?? item.groupId ?? '') === String(row.id)).length || Number(row.resource_count || 0);
        const memberNames = members.map(memberLabel).filter(Boolean);
        return (
          <article className="admin-service-list-item admin-entity-list-item is-row-link" key={row.id} onClick={rowOpen(() => onEdit(row))}>
            <div className="admin-service-list-identity">
              <div className="admin-service-list-title">
                <strong title={row.name || ''}>{row.name || `Group ${row.id}`}</strong>
              </div>
              <span>{memberCount} {memberCount === 1 ? 'member' : 'members'}</span>
            </div>
            <div className="admin-service-list-metrics" aria-label="Group overview">
              <div><span>Servers</span><strong>{serviceCount}</strong></div>
            </div>
            <div className="admin-service-list-assignment">
              <div><span>Members</span><strong title={memberNames.join(', ')}>{memberNames.length ? memberNames.join(', ') : 'No members'}</strong></div>
            </div>
            <div className="admin-service-list-action">
              <button type="button" className="btn-secondary btn-small" onClick={() => onEdit(row)}>Edit</button>
              <TrashButton label="Delete" small onClick={() => onDelete(row)} />
            </div>
          </article>
        );
      })}
    </div>
  );
}

/* Clusters in the same list style as users, groups and services. */
// 1.4.72: clusters as cards with live load (CPU, RAM, storage), nodes and features.
function formatClusterSize(value) {
  const bytes = Number(value || 0);
  const tb = bytes / (1024 ** 4);
  if (tb >= 1) return `${tb >= 10 ? tb.toFixed(0) : tb.toFixed(1).replace(/\.0$/, '')} TB`;
  return formatResourceCapacity(bytes);
}

function ClusterMetric({ label, percent, detail, offline }) {
  const value = Math.min(Math.max(Number(percent) || 0, 0), 100);
  const tone = offline ? 'off' : value >= 90 ? 'danger' : value >= 75 ? 'warning' : 'ok';
  return (
    <div className={`cluster-card-metric tone-${tone}`}>
      <div className="cluster-card-metric-head">
        <span>{label}</span>
        <strong>{offline ? '—' : `${Math.round(value)} %`}</strong>
      </div>
      <SegmentBar value={offline ? 0 : value} size="small" tone={tone === 'danger' ? 'high' : tone === 'warning' ? 'mid' : ''} label={label} className="cluster-card-bar" />
      <small>{offline ? 'No data' : detail}</small>
    </div>
  );
}

// 1.4.74: deleting a cluster needs its exact name typed in.
function ClusterDeleteModal({ cluster, serviceCount, onCancel, onConfirm }) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const name = String(cluster?.name || '').trim();
  const matches = typed.trim() === name && name !== '';
  const submit = async (event) => {
    event.preventDefault();
    if (!matches || busy) return;
    setBusy(true);
    try { await onConfirm(typed.trim()); } finally { setBusy(false); }
  };
  return (
    <Modal title="Delete cluster" onClose={onCancel} className="cluster-delete-modal" disableBackdropClose>
      <form className="svc-flat-form cluster-delete-form" onSubmit={submit}>
        <p>
          <strong>{name}</strong> is removed from the portal together with its {serviceCount} {serviceCount === 1 ? 'server or app' : 'servers and apps'} and the agent keys of its nodes.
          Proxmox and Pangolin are not changed: no container or VM is deleted, Public Access resources in Pangolin stay until you remove them there.
        </p>
        <div className="svc-flat-grid">
          <label className="span-full">
            <span>Type <strong>{name}</strong> to confirm</span>
            <input value={typed} onChange={(event) => setTyped(event.target.value)} autoFocus autoComplete="off" spellCheck={false} aria-label={`Type ${name} to confirm`} />
          </label>
        </div>
        <div className="svc-panel-actions">
          <button type="button" className="btn-secondary" onClick={onCancel}>Cancel</button>
          <button type="submit" className="btn-danger" disabled={!matches || busy}>{busy ? 'Deleting…' : 'Delete cluster'}</button>
        </div>
      </form>
    </Modal>
  );
}

function AdminClusterList({ rows, clusterStats = [], resources = [], onEdit, onDelete }) {
  const [deleting, setDeleting] = useState(null);
  if (!rows.length) return <EmptyState title="No entries" text="Add a Proxmox cluster to start managing infrastructure." />;
  const countFor = (row) => resources.filter((item) => String(item.cluster_id ?? item.clusterId ?? '') === String(row.id)).length;
  return (
    <>
    {deleting ? <ClusterDeleteModal cluster={deleting} serviceCount={countFor(deleting)} onCancel={() => setDeleting(null)} onConfirm={async (name) => { await onDelete(deleting, name); setDeleting(null); }} /> : null}
    <div className="cluster-card-grid">
      {rows.map((row) => {
        const stats = clusterStats.find((item) => String(item.id) === String(row.id));
        const offline = !stats || !!stats.error;
        const healthTone = stats?.error ? 'danger' : stats ? 'success' : 'neutral';
        const healthLabel = stats?.error ? 'Offline' : stats ? 'Online' : 'Checking';
        const totals = stats?.totals || {};
        const nodeList = Array.isArray(stats?.nodes) ? stats.nodes : [];
        const nodes = totals.nodes ?? nodeList.length;
        const online = totals.online ?? nodeList.filter((node) => node.status === 'online').length;
        const cores = nodeList.filter((node) => node.status === 'online').reduce((sum, node) => sum + (Number(node.maxcpu) || 0), 0);
        const serviceCount = resources.filter((item) => String(item.cluster_id ?? item.clusterId ?? '') === String(row.id)).length;
        const on = (value) => Number(value ?? 0) === 1;
        const features = [
          on(row.allow_provisioning) ? 'Self-service' : null,
          on(row.allow_publishing) ? 'Public access' : null,
          on(row.allow_backups ?? row.allowBackups) ? 'Backups' : null
        ].filter(Boolean);
        return (
          <article
            className={`cluster-card ${offline ? 'is-offline' : ''}`}
            key={row.id}
            role="button"
            tabIndex={0}
            onClick={() => onEdit(row)}
            onKeyDown={(event) => { if (event.key === 'Enter') onEdit(row); }}
          >
            <header className="cluster-card-head">
              <span className={`cluster-admin-icon tone-${healthTone}`} aria-hidden="true"><ServerIcon size={18} /></span>
              <div className="cluster-card-title">
                <strong title={row.name || ''}>{row.name || `Cluster ${row.id}`}</strong>
                <small title={row.location_label || row.url || ''}>{row.location_label || row.url || '—'}</small>
              </div>
              <span className={`cluster-admin-state tone-${healthTone}`}><span aria-hidden="true" />{healthLabel}</span>
            </header>

            <div className="cluster-card-metrics">
              <ClusterMetric label="CPU" percent={totals.cpuPercent} detail={cores ? `${cores} cores` : 'Average of online nodes'} offline={offline} />
              <ClusterMetric label="RAM" percent={totals.memPercent} detail={`${formatClusterSize(totals.mem)} of ${formatClusterSize(totals.maxmem)}`} offline={offline} />
              <ClusterMetric label="Storage" percent={totals.storagePercent} detail={totals.storageTotal ? `${formatClusterSize(totals.storageUsed)} of ${formatClusterSize(totals.storageTotal)}` : 'No shared storage data'} offline={offline} />
            </div>

            <div className="cluster-card-facts">
              <span><strong>{offline ? '—' : `${online}/${nodes}`}</strong> nodes online</span>
              <span><strong>{serviceCount}</strong> {serviceCount === 1 ? 'server or app' : 'servers & apps'}</span>
            </div>
            {stats?.error ? <small className="cluster-card-error" title={stats.error}>{stats.error}</small> : null}

            <footer className="cluster-card-foot" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
              <div className="cluster-admin-features">
                {features.length ? features.map((item) => <span key={item}>{item}</span>) : <em>No features</em>}
              </div>
              <div className="cluster-card-actions">
                <button type="button" className="btn-secondary btn-small" onClick={() => onEdit(row)}>Edit</button>
                <TrashButton label="Delete" small onClick={() => setDeleting(row)} />
              </div>
            </footer>
          </article>
        );
      })}
    </div>
    </>
  );
}

function formatResourceCapacity(value) {
  const bytes = Number(value || 0);
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  const gb = bytes / (1024 ** 3);
  if (gb >= 10) return `${gb.toFixed(0)} GB`;
  if (gb >= 1) return `${gb.toFixed(1).replace(/\.0$/, '')} GB`;
  const mb = bytes / (1024 ** 2);
  return `${Math.max(1, Math.round(mb))} MB`;
}

function formatResourceUptime(seconds) {
  const total = Number(seconds || 0);
  if (!Number.isFinite(total) || total <= 0) return '—';
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function adminPercent(value, max) {
  const current = Number(value || 0);
  const total = Number(max || 0);
  if (!Number.isFinite(current) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.min(Math.max((current / total) * 100, 0), 100);
}

function adminCpuPercent(resource) {
  const value = Number(resource?.cpu || 0);
  return value <= 1 ? Math.min(Math.max(value * 100, 0), 100) : Math.min(Math.max(value, 0), 100);
}

function isAdminLxcResource(resource) {
  const type = String(resource?.resourceType || resource?.type || '').toLowerCase();
  return type === 'lxc' || type === 'ct' || type === 'container';
}

function adminAllocatedStorageBytes(resource) {
  const configured = (Array.isArray(resource?.disks) ? resource.disks : [])
    .reduce((sum, disk) => sum + Number(disk?.maxdisk || 0), 0);
  return configured > 0 ? configured : Number(resource?.maxdisk || 0);
}

function adminChartValues(history, field, fallback) {
  const values = (Array.isArray(history) ? history : [])
    .map((point) => Number(point?.[field]))
    .filter((value) => Number.isFinite(value))
    .map((value) => Math.min(Math.max(value, 0), 100));
  if (values.length >= 2) return values.slice(-48);
  const safeFallback = Math.min(Math.max(Number(fallback || 0), 0), 100);
  return [safeFallback, safeFallback];
}

/** 1.5.95: usage readouts with 20 segments (same look as the user server details, .svd-readouts). */
function AdminUsageReadouts({ items }) {
  const tone = (value) => (value >= 90 ? 'is-high' : value >= 70 ? 'is-mid' : '');
  return (
    <section className="svd-readouts admin-usage-readouts" aria-label="Usage">
      {items.map((item) => {
        const usage = item.usage === null || item.usage === undefined ? null : Math.max(0, Math.min(100, Number(item.usage) || 0));
        return (
          <div key={item.key} className={`svd-readout ${usage === null ? '' : tone(usage)}`}>
            <span className="svd-label">{item.label}</span>
            <strong>{item.value}</strong>
            {usage !== null ? <SegmentBar value={usage} className="svd-segments" /> : null}
            <em>{usage === null ? (item.note || '—') : `${Math.round(usage)} % in use`}</em>
          </div>
        );
      })}
    </section>
  );
}

// 1.3.120: apps (App Store) and servers are listed separately in the admin area.
const isAppResource = (row) => Boolean(row?.appStoreApp);

// 1.3.122: search (and for servers a VM/container filter) above the lists.
// 1.5.158: action = button at the end of the row with search and filters (Add server)
function AdminResourceFilter({ rows, withType = false, placeholder, children, action = null }) {
  const [query, setQuery] = useState('');
  const [type, setType] = useState('all');
  // 1.4.57: filter by cluster (only shown with more than one cluster).
  const [cluster, setCluster] = useState('all');
  const clusterOf = (row) => String(row.clusterName || row.cluster_name || '');
  const clusterNames = useMemo(() => [...new Set(rows.map(clusterOf).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [rows]);
  const activeCluster = cluster !== 'all' && clusterNames.includes(cluster) ? cluster : 'all';
  // 1.5.143: filter by node (only shown with more than one node in the chosen cluster).
  const [node, setNode] = useState('all');
  const nodeKeyOf = (row) => (row.node ? `${clusterOf(row)}\u0000${row.node}` : '');
  const nodeOptions = useMemo(() => {
    const seen = new Map();
    rows.forEach((row) => {
      const key = nodeKeyOf(row);
      if (!key || seen.has(key) || (activeCluster !== 'all' && clusterOf(row) !== activeCluster)) return;
      seen.set(key, { key, node: String(row.node), cluster: clusterOf(row) });
    });
    const list = [...seen.values()].sort((a, b) => a.cluster.localeCompare(b.cluster) || a.node.localeCompare(b.node, undefined, { numeric: true }));
    const nameCount = list.reduce((acc, entry) => { acc[entry.node] = (acc[entry.node] || 0) + 1; return acc; }, {});
    return list.map((entry) => ({ ...entry, label: nameCount[entry.node] > 1 && entry.cluster ? `${entry.node} · ${entry.cluster}` : entry.node }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, activeCluster]);
  const activeNode = nodeOptions.length > 1 && nodeOptions.some((option) => option.key === node) ? node : 'all';
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      const kind = String(row.type || row.resource_type || '').toLowerCase();
      if (withType && type === 'vm' && kind !== 'qemu') return false;
      if (withType && type === 'ct' && kind !== 'lxc') return false;
      if (activeCluster !== 'all' && clusterOf(row) !== activeCluster) return false;
      if (activeNode !== 'all' && nodeKeyOf(row) !== activeNode) return false;
      if (!needle) return true;
      return [row.name, row.appStoreApp, row.clusterName || row.cluster_name, row.userName || row.user_name, row.userEmail, row.groupName || row.group_name, row.containerId || row.container_id, row.node, row.status]
        .some((value) => String(value || '').toLowerCase().includes(needle));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, query, type, withType, activeCluster, activeNode]);
  const scoped = rows.filter((row) => (activeCluster === 'all' || clusterOf(row) === activeCluster) && (activeNode === 'all' || nodeKeyOf(row) === activeNode));
  const counts = {
    all: scoped.length,
    vm: scoped.filter((row) => String(row.type || row.resource_type || '').toLowerCase() === 'qemu').length,
    ct: scoped.filter((row) => String(row.type || row.resource_type || '').toLowerCase() === 'lxc').length
  };
  return (
    <>
      {!rows.length && action ? <div className="app-store-toolbar app-store-admin-toolbar admin-resource-toolbar"><div className="toolbar-end">{action}</div></div> : null}
      {rows.length ? (
        <div className="app-store-toolbar app-store-admin-toolbar admin-resource-toolbar">
          <label className="app-store-search">
            <SearchIcon size={16} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={placeholder} aria-label={placeholder} />
          </label>
          {withType ? (
            <ChipFilter label="Type" value={type} onChange={setType} options={[['all', 'All'], ['vm', 'VMs'], ['ct', 'Containers']].map(([key, label]) => ({ value: key, label, count: counts[key] }))} />
          ) : null}
          {clusterNames.length > 1 ? (
            <PortalSelect className="toolbar-filter-select" value={activeCluster} onChange={(event) => setCluster(event.target.value)} aria-label="Cluster">
              <option value="all">All clusters</option>
              {clusterNames.map((name) => <option key={name} value={name}>{name}</option>)}
            </PortalSelect>
          ) : null}
          {nodeOptions.length > 1 ? (
            <PortalSelect className="toolbar-filter-select" value={activeNode} onChange={(event) => setNode(event.target.value)} aria-label="Node">
              <option value="all">All nodes</option>
              {nodeOptions.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
            </PortalSelect>
          ) : null}
          {action ? <div className="toolbar-end">{action}</div> : null}
        </div>
      ) : null}
      {rows.length && !filtered.length ? <EmptyState title="No matches" text="Try another search or filter." /> : children(filtered)}
    </>
  );
}

function AdminServiceList({ rows, onEdit, emptyTitle = 'No servers', emptyText = 'Assign the first server to a user or a group.' }) {
  if (!rows.length) return <EmptyState title={emptyTitle} text={emptyText} />;

  return (
    <div className="admin-service-list">
      {rows.map((row) => {
        const userManaged = row.isSelfService === true || row.source === 'self-service';
        const owner = row.userName || row.user_name || row.groupName || row.group_name || '—';
        const cluster = row.clusterName || row.cluster_name || '—';
        const cpu = Number(row.maxcpu || 0) > 0 ? Number(row.maxcpu) : '—';
        return (
          <article className="admin-service-list-item is-row-link" key={row.id} onClick={rowOpen(() => onEdit(row))}>
            <div className="admin-service-list-identity has-logo">
              <ServiceLogo resource={row} size={18} box={36} className="admin-service-list-logo" />
              <div className="admin-service-list-identity-text">
                <div className="admin-service-list-title">
                  <strong title={row.name || ''}>{row.name || `Server ${row.containerId || row.container_id || ''}`}</strong>
                  <StatusBadge status={row.status} />
                </div>
                <span>{row.appStoreApp ? `App · ${row.appStoreApp}` : `${String(row.type || 'server').toUpperCase()} ${row.containerId || row.container_id || '—'}`}</span>
              </div>
            </div>

            <div className="admin-service-list-metrics" aria-label="Allocated resources">
              <div><span>CPU</span><strong>{cpu}</strong></div>
              <div><span>RAM</span><strong>{formatResourceCapacity(row.maxmem)}</strong></div>
              <div><span>Storage</span><strong>{formatResourceCapacity(row.maxdisk)}</strong></div>
            </div>

            <div className="admin-service-list-assignment">
              <div><span>Cluster</span><strong title={cluster}>{cluster}</strong></div>
              <div><span>Owner</span><strong title={owner}>{owner}</strong></div>
              <small>{userManaged ? 'Self-service' : 'Assigned'}</small>
            </div>

            <div className="admin-service-list-action">
              <button type="button" className="btn-secondary btn-small" onClick={() => onEdit(row)}>Details</button>
            </div>
          </article>
        );
      })}
    </div>
  );
}


function ClusterToggle({ label, hint, checked, onChange }) {
  return (
    <div className="cluster-toggle-card">
      <div>
        <strong>{label}</strong>
        <span>{hint}</span>
      </div>
      <button type="button" className={`toggle-clean ${checked ? 'active' : ''}`} onClick={() => onChange(!checked)} role="switch" aria-checked={checked} aria-label={label}>
        <span />
      </button>
    </div>
  );
}

function ClusterLocationField({ data, onChange }) {
  const [query, setQuery] = useState(data.locationLabel || data.location_label || '');
  const [results, setResults] = useState([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setQuery(data.locationLabel || data.location_label || '');
    setResults([]);
  }, [data.id]);

  useEffect(() => {
    const value = query.trim();
    if (value.length < 3 || value === String(data.locationLabel || data.location_label || '').trim()) {
      setResults([]);
      return undefined;
    }
    let active = true;
    const timer = window.setTimeout(async () => {
      setBusy(true);
      try {
        const response = await adminApi.searchLocations(value);
        if (active) setResults(response.data?.results || []);
      } catch (_) {
        if (active) setResults([]);
      } finally {
        if (active) setBusy(false);
      }
    }, 350);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query, data.locationLabel, data.location_label]);

  const choose = (item) => {
    setQuery(item.label);
    setResults([]);
    onChange({ locationLabel: item.label, locationLat: item.lat, locationLon: item.lon });
  };

  const clear = () => {
    setQuery('');
    setResults([]);
    onChange({ locationLabel: '', locationLat: null, locationLon: null });
  };

  return (
    <div className="form-group span-full cluster-location-field">
      <span>Location</span>
      <div className="cluster-location-input-row">
        <input
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            onChange({ locationLabel: '', locationLat: null, locationLon: null });
          }}
          placeholder="Search city or location…"
          autoComplete="off"
        />
        {query ? <button type="button" className="btn-secondary" onClick={clear}>Clear</button> : null}
      </div>
      {busy ? <small className="hint-text">Searching…</small> : null}
      {results.length ? (
        <div className="cluster-location-results">
          {results.map((item) => (
            <button type="button" key={`${item.lat}-${item.lon}-${item.label}`} onClick={() => choose(item)}>
              <strong>{item.label}</strong>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ClusterLoadBar({ label, value }) {
  const numeric = Math.max(0, Math.min(100, Number(value || 0)));
  return (
    <div className="admin-cluster-load-row">
      <div><span>{label}</span><strong>{formatPercent(numeric)}</strong></div>
      <SegmentBar value={numeric} size="small" className="admin-cluster-load-track" />
    </div>
  );
}

function AdminOverview({ users, clusters, resources, groups, clusterStats, overviewData, onOpen, onOpenTiks, onOpenUserPage, backupCenter = true, personal = false, selfId = null, onOpenUser = null }) {
  // 1.5.149: new tiles; only the ones on the board load their data
  const [activeModules, setActiveModules] = useState([]);
  const tileDefinitions = ADMIN_TILES.filter((item) => personal || !item.personal);
  const activeTiles = tileDefinitions.filter((item) => activeModules.includes(tileModuleType(item.type))).map((item) => item.type);
  const tileState = useDashboardTiles('admin', activeTiles, activeTiles.length > 0);
  // 1.5.158: "Active now" only loads while it is on the board
  const presenceState = usePresence(!personal && activeModules.includes('active-now'));
  const onlineClusters = clusterStats.filter((item) => !item.error).length;
  const totalNodes = clusterStats.reduce((sum, item) => sum + Number(item.totals?.nodes || 0), 0);
  const runningServices = resources.filter((item) => String(item.status || '').toLowerCase().includes('run')).length;
  const stoppedServices = Math.max(resources.length - runningServices, 0);
  const selfServiceServices = resources.filter((item) => item.isSelfService === true || item.source === 'self-service').length;
  const backupClusters = clusters.filter((item) => Number(item.allow_backups ?? item.allowBackups ?? 0) === 1).length;
  const maintenance = Array.isArray(overviewData?.maintenance) ? overviewData.maintenance : [];
  const publicationCount = Math.max(Number(overviewData?.publicationCount || 0), 0);
  const activeProvisioning = Math.max(Number(overviewData?.activeProvisioning || 0), 0);
  const now = Date.now();
  const activeMaintenance = maintenance.filter((item) => {
    const start = new Date(item.starts_at || item.startsAt).getTime();
    const end = new Date(item.ends_at || item.endsAt).getTime();
    return Number.isFinite(start) && Number.isFinite(end) && start <= now && end >= now;
  });
  const nextMaintenance = maintenance
    .filter((item) => new Date(item.starts_at || item.startsAt).getTime() > now)
    .sort((a, b) => new Date(a.starts_at || a.startsAt) - new Date(b.starts_at || b.startsAt))[0] || null;
  const unhealthyClusters = Math.max(clusters.length - onlineClusters, 0);

  const quickActions = [
    { key: 'services', label: 'Servers', hint: `${resources.filter((entry) => !isAppResource(entry)).length} servers` },
    { key: 'apps', label: 'Apps', hint: `${resources.filter(isAppResource).length} installed apps` },
    { key: 'backups', label: 'Backups', hint: `${backupClusters} enabled clusters`, hidden: !backupClusters },
    { key: 'maintenance', hidden: personal, label: 'Maintenance', hint: activeMaintenance.length ? `${activeMaintenance.length} active window${activeMaintenance.length === 1 ? '' : 's'}` : 'Plan maintenance' },
    { key: 'pangolin', label: 'Public access', hint: `${publicationCount} publication${publicationCount === 1 ? '' : 's'}` },
    { key: 'audit', label: 'Audit log', hint: 'Review recent changes' }
  ].filter((item) => !item.hidden);

  // 1.5.56: the overview is built from modules the administrator arranges (OverviewBoard).
  // 1.5.93: "Share with friends" shows 8 key figures: 6 per row left 2 alone and pulled Operations up
  // beside them. With more than 6 the standard layout uses 4 per row (two full rows).
  const statWidth = personal ? 2 : 3;
  const stat = (type, label, de, render, hidden = false) => (hidden ? null : { type, label, de, w: statWidth, h: 1, render }); // 1.5.60: six per row
  const modules = [
    // 1.5.153: what needs a decision, instead of the large "7 of 8" card
    { type: 'summary', label: 'Needs attention', de: 'Braucht Aufmerksamkeit', w: 12, h: 1, autoHeight: true, render: () => (
      <AttentionPanel language={readStoredLanguage()} personal={personal} backupCenter={backupCenter} resources={resources} clusterStats={clusterStats} nodeCount={totalNodes} publicationCount={publicationCount} onOpen={onOpen} onOpenUserPage={onOpenUserPage} onOpenTiks={onOpenTiks} />
    ) },
    // 1.5.158: who is using the portal right now; joins saved layouts once (autoAdd), "Share with friends" only
    personal ? null : { type: 'active-now', label: 'Active now', de: 'Gerade aktiv', w: 12, h: 2, autoAdd: true, render: () => (
      <SectionCard title={readStoredLanguage() === 'de' ? 'Gerade aktiv' : 'Active now'} className="dt-card dt-card-active-now">
        <ActiveNowBody state={presenceState} de={readStoredLanguage() === 'de'} selfId={selfId} onOpenUser={onOpenUser} onOpenUsers={() => onOpen('users')} />
      </SectionCard>
    ) },
    stat('stat-server', 'Server count', 'Anzahl Server', () => <StatCard label="Server" value={resources.filter((entry) => !isAppResource(entry)).length} hint="Containers and VMs" />),
    stat('stat-users', 'Users', 'Benutzer', () => <StatCard label="Users" value={users.length} hint="Portal accounts" />, personal),
    stat('stat-clusters', 'Clusters', 'Cluster', () => <StatCard label="Clusters" value={clusters.length} hint={`${onlineClusters} reachable`} tone={clusters.length && onlineClusters === clusters.length ? 'success' : 'neutral'} />),
    stat('stat-groups', 'Groups', 'Gruppen', () => <StatCard label="Groups" value={groups.length} hint="Access groups" />, personal),
    stat('stat-nodes', 'Nodes', 'Nodes', () => <StatCard label="Nodes" value={totalNodes} hint="Proxmox nodes" />),
    stat('stat-selfservice', 'Self-service', 'Self-Service', () => <StatCard label="Self-service" value={selfServiceServices} hint="User-created services" />, personal),
    stat('stat-public', 'Public access', 'Öffentlicher Zugriff', () => <StatCard label="Public access" value={publicationCount} hint="Published endpoints" />),
    stat('stat-backups', 'Backups', 'Backups', () => <StatCard label="Backups" value={backupClusters} hint="Enabled clusters" />),
    { type: 'clusters', label: 'Cluster utilization', de: 'Cluster-Auslastung', w: 12, h: 1, render: () => (
      <SectionCard title="Cluster utilization" className="admin-cluster-capacity-v9">
        <div className="admin-cluster-grid-v9">
          {clusterStats.map((cluster) => (
            <article key={cluster.id} className="admin-cluster-graph-card-v9">
              <div className="cluster-stat-head">
                <div>
                  <strong>{cluster.name}</strong>
                  <span>{`· ${cluster.totals?.nodes || 0} ${readStoredLanguage() === 'de' ? 'Nodes' : 'nodes'}`}</span>
                </div>
                <span className={`status-badge ${cluster.error ? 'danger' : 'success'}`}>{cluster.error ? 'Offline' : 'Online'}</span>
              </div>
              {cluster.error ? (
                <InlineNotice tone="danger" persistent>{cluster.error}</InlineNotice>
              ) : (
                <div className="admin-cluster-load-grid-v9">
                  <ClusterLoadBar label="CPU" value={cluster.totals?.cpuPercent} />
                  <ClusterLoadBar label="RAM" value={cluster.totals?.memPercent} />
                  <ClusterLoadBar label="Storage" value={cluster.totals?.storagePercent} />
                </div>
              )}
            </article>
          ))}
          {!clusterStats.length ? <EmptyState title="No cluster stats" text="Add a cluster to view live utilization." /> : null}
        </div>
      </SectionCard>
    ) },
    { type: 'operations', label: 'Operations', de: 'Betrieb', w: 6, h: 2, render: () => (
      <SectionCard title="Operations" subtitle="Current platform activity and items that may need attention." className="admin-operations-v9">
        <div className="admin-operations-grid-v9">
          <article className="admin-operation-card-v9">
            <div><span>Service state</span><strong>{runningServices} running</strong></div>
            <p>{stoppedServices ? `${stoppedServices} stopped or unavailable` : 'All services currently report running.'}</p>
            <button type="button" className="btn-secondary btn-small" onClick={() => onOpen('services')}>Open servers</button>
          </article>
          <article className={`admin-operation-card-v9 ${unhealthyClusters ? 'attention' : ''}`}>
            <div><span>Infrastructure</span><strong>{unhealthyClusters ? `${unhealthyClusters} cluster issue${unhealthyClusters === 1 ? '' : 's'}` : 'All clusters reachable'}</strong></div>
            <p>{totalNodes} Proxmox nodes across {clusters.length} configured cluster{clusters.length === 1 ? '' : 's'}.</p>
            <button type="button" className="btn-secondary btn-small" onClick={() => onOpen('clusters')}>Open clusters</button>
          </article>
          {!personal ? <>
          <article className={`admin-operation-card-v9 ${activeMaintenance.length ? 'attention' : ''}`}>
            <div><span>Maintenance</span><strong>{activeMaintenance.length ? `${activeMaintenance.length} active` : nextMaintenance ? 'Scheduled' : 'None planned'}</strong></div>
            <p>{activeMaintenance[0]?.title || nextMaintenance?.title || 'No upcoming maintenance window.'}</p>
            <button type="button" className="btn-secondary btn-small" onClick={() => onOpen('maintenance')}>Open maintenance</button>
          </article>
          <article className="admin-operation-card-v9">
            <div><span>Provisioning</span><strong>{activeProvisioning ? `${activeProvisioning} active` : 'Idle'}</strong></div>
            <p>{activeProvisioning ? 'Self-service provisioning work is currently queued or running.' : 'No active provisioning jobs.'}</p>
            <button type="button" className="btn-secondary btn-small" onClick={() => onOpen('selfservice')}>Open Self-service</button>
          </article>
          </> : null}
        </div>
      </SectionCard>
    ) },
    { type: 'quick', label: 'Quick access', de: 'Schnellzugriff', w: 6, h: 2, render: () => (
      <SectionCard title="Quick access" subtitle="Jump directly to frequently used areas." className="admin-quick-access-v9">
        <div className="admin-shortcut-grid-v9">
          {quickActions.map((item) => (
            <button type="button" key={item.key} onClick={() => onOpen(item.key)}>
              <strong>{item.label}</strong>
              <span>{item.hint}</span>
            </button>
          ))}
        </div>
      </SectionCard>
    ) },
    ...tileModules(tileDefinitions, { tiles: tileState.tiles, de: readStoredLanguage() === 'de', scope: 'admin', open: onOpen, reload: tileState.reload })
  ].filter(Boolean);
  // 1.5.60: default layout: summary, cluster utilization, key figures in one row, then operations and quick access side by side
  const ADMIN_DEFAULT_ORDER = ['summary', 'active-now', 'clusters', 'stat-server', 'stat-clusters', 'stat-nodes', 'stat-backups', 'stat-public', 'stat-users', 'stat-groups', 'stat-selfservice', 'operations', 'quick'];
  const orderOf = (type) => (ADMIN_DEFAULT_ORDER.includes(type) ? ADMIN_DEFAULT_ORDER.indexOf(type) : ADMIN_DEFAULT_ORDER.length); // 1.5.149: new tiles after the standard modules
  modules.sort((a, b) => orderOf(a.type) - orderOf(b.type));

  return (
    <>
      <AppLinkWarnings language={readStoredLanguage()} personal={personal} onChanged={overviewData?.onLinkChange} />
      <OverviewBoard scope="admin" language={readStoredLanguage()} modules={modules} className="admin-overview-v9" onActiveChange={setActiveModules} />
    </>
  );
}

// 1.5.149: the Orion page is called "orion" in the address; old links with tab=hermes still open it
// 1.5.158: what the user can change in an open entry; live values of a server and side actions do not count
const EDITOR_SKIP = ['inviteNotice', 'mfa_enabled', 'customIcon'];
function editorSnapshot(editor) {
  const data = editor?.data || {};
  if (editor?.type !== 'resource') return JSON.stringify(data, (key, value) => (EDITOR_SKIP.includes(key) ? undefined : value));
  if (data.isSelfService === true || data.source === 'self-service') return '';
  const pick = (...keys) => String(keys.map((key) => data[key]).find((value) => value !== undefined && value !== null && value !== '') ?? '');
  return JSON.stringify([pick('name'), pick('containerId', 'container_id'), pick('clusterId', 'cluster_id'), pick('userId', 'user_id'), pick('groupId', 'group_id'), String(data.publicUrl ?? ''), String(data.adminUrl ?? ''), String(data.manualIp ?? ''), String(data.sshPort ?? '')]);
}

const TAB_URL_NAMES = { hermes: 'orion' };
const tabFromUrl = (value) => (value === 'orion' ? 'hermes' : value);

export default function AdminDashboard() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedTab = editionTabAlias(user, tabFromUrl(searchParams.get('tab'))) || 'overview'; // 1.5.141: old edition links
  const [activeTab, setActiveTab] = useState(requestedTab);
  const activeTabRef = useRef(activeTab); activeTabRef.current = activeTab; // 1.5.157
  const lastUrlTabRef = useRef(searchParams.get('tab'));
  useEditionRefresh(); // 1.5.141: an edition can update its menu (counts)
  useEffect(() => {
    // Raised dark-mode panels (same look as the Settings page) on all admin pages except Settings and the Health Display editor.
    document.body.classList.toggle('ui-elevated-panels', activeTab !== 'settings' && activeTab !== 'portalsettings');
    return () => document.body.classList.remove('ui-elevated-panels');
  }, [activeTab]);
  const [language, setLanguage] = useState(readStoredLanguage());
  const [loading, setLoading] = useState(true);
  const [navReady, setNavReady] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [users, setUsers] = useState([]);
  const [clusters, setClusters] = useState([]);
  const [resources, setResources] = useState([]);
  const [iconTarget, setIconTarget] = useState(null); // 1.5.120: icon dialog of a server
  const saveResourceIcon = async (icon) => {
    const id = iconTarget.id;
    const response = await adminApi.setResourceIcon(id, icon);
    const customIcon = response.data?.customIcon || '';
    setResources((current) => current.map((item) => String(item.id) === String(id) ? { ...item, customIcon } : item));
    setEditor((current) => current?.data && String(current.data.id) === String(id) ? { ...current, data: { ...current.data, customIcon } } : current);
  };
  const [groups, setGroups] = useState([]);
  const [clusterStats, setClusterStats] = useState([]);
  const [editor, setEditor] = useState(null);
  const [externalCreate, setExternalCreate] = useState(null); // 1.5.158: "No cluster" chosen in Add server
  // 1.5.95: open section of the admin server details (same layout as the user server details)
  const [detailTab, setDetailTab] = useUrlTab('overview');

  // 1.5.158: the open entry stands in the address (?tab=services&entry=5): reloading keeps it and Back
  // returns to the list. The address bar is read directly, the router renders a change a moment later.
  const openEntry = editor?.mode === 'edit' && editor.data?.id !== undefined ? String(editor.data.id) : '';
  const lastEntryRef = useRef('');
  useEffect(() => {
    const before = lastEntryRef.current;
    if (before === openEntry) return;
    lastEntryRef.current = openEntry;
    const params = new URLSearchParams(window.location.search);
    if ((params.get('entry') || '') !== openEntry) {
      if (openEntry) params.set('entry', openEntry); else params.delete('entry');
      params.delete('view');
      setSearchParams(params);
    }
    if (before) setDetailTab('overview');
  }, [openEntry]); // eslint-disable-line react-hooks/exhaustive-deps
  const urlEntry = searchParams.get('entry') || '';
  const lastUrlEntryRef = useRef('');
  useEffect(() => {
    if (loading || lastUrlEntryRef.current === urlEntry) return;
    lastUrlEntryRef.current = urlEntry;
    if (urlEntry === lastEntryRef.current) return;
    if (!urlEntry) { if (lastEntryRef.current) setEditor(null); return; }
    const [rows, open] = { users: [users, openUserEditor], groups: [groups, openGroupEditor], clusters: [clusters, openClusterEditor], services: [resources, openResourceEditor], apps: [resources, openResourceEditor] }[activeTab] || [[], null];
    const row = rows.find((item) => String(item.id) === urlEntry);
    if (row && open) open(row);
  }, [urlEntry, loading, activeTab]); // eslint-disable-line react-hooks/exhaustive-deps

  // 1.5.158: changes in an open entry ask before they are lost (menu, breadcrumb, tabs of the browser)
  const entryKey = openEntry ? `${editor.type}:${openEntry}` : '';
  const entryBaseRef = useRef({ key: '', value: '' });
  const entryValue = entryKey ? editorSnapshot(editor) : '';
  if (entryBaseRef.current.key !== entryKey) entryBaseRef.current = { key: entryKey, value: entryValue };
  useLeaveGuard({ dirty: !!entryKey && entryValue !== entryBaseRef.current.value, onDiscard: () => setEditor(null), within: '.svd-nav' });
  const [saving, setSaving] = useState(false);
  // 1.5.77: the file manager settings of a server are saved with the main Save button
  const fileManagerSaveRef = useRef(null);
  const [testingCluster, setTestingCluster] = useState(false);
  const [resourceMetrics, setResourceMetrics] = useState({});
  const [overviewData, setOverviewData] = useState({ maintenance: [], publicationCount: 0, activeProvisioning: 0 });

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [usersRes, clustersRes, resourcesRes, groupsRes, statsRes, dashboardRes] = await Promise.all([
        adminApi.getUsers(),
        adminApi.getClusters(),
        adminApi.getResources(),
        adminApi.getGroups(),
        adminApi.getClusterStats().catch(() => ({ data: { clusters: [] } })),
        adminApi.getDashboardSummary().catch(() => ({ data: null }))
      ]);
      setUsers(usersRes.data?.users || []);
      setClusters(clustersRes.data?.clusters || []);
      setResources(resourcesRes.data?.resources || []);
      setGroups(groupsRes.data?.groups || []);
      setClusterStats(statsRes.data?.clusters || []);
      setOverviewData({
        maintenance: dashboardRes.data?.maintenance || [],
        publicationCount: Number(dashboardRes.data?.publicationCount || 0),
        activeProvisioning: Number(dashboardRes.data?.activeProvisioning || 0)
      });
    } catch (err) {
      setError(getErrorMessage(err, 'The admin dashboard could not be loaded.'));
    } finally {
      setLoading(false);
      setNavReady(true);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    // 1.5.95: live values for every server in the admin details; portal-managed entries only take
    // the runtime values so that unsaved changes in the settings form stay untouched.
    const resourceId = editor?.type === 'resource' && editor?.mode === 'edit' ? editor.data.id : null;
    if (!resourceId) return undefined;

    let active = true;
    const refresh = async () => {
      try {
        const response = await adminApi.getResourceMetrics(resourceId, 'hour');
        if (!active) return;
        const nextResource = response.data?.resource || null;
        const points = response.data?.metrics?.points || [];
        setResourceMetrics((current) => ({ ...current, [String(resourceId)]: { points } }));
        if (nextResource) {
          setResources((current) => current.map((item) => String(item.id) === String(resourceId) ? { ...item, ...nextResource } : item));
          setEditor((current) => {
            if (!current || current.type !== 'resource' || String(current.data?.id) !== String(resourceId)) return current;
            const selfService = current.data?.isSelfService === true || current.data?.source === 'self-service';
            const runtime = selfService ? nextResource : Object.fromEntries(['status', 'uptime', 'cpu', 'mem', 'maxmem', 'disk', 'maxdisk', 'maxcpu', 'primaryIp', 'detectedIp', 'operatingSystem', 'node']
              .filter((key) => nextResource[key] !== undefined).map((key) => [key, nextResource[key]]));
            return {
              ...current,
              data: {
                ...current.data,
                ...runtime,
                ...(selfService ? { selfServiceIp: current.data.selfServiceIp || nextResource.primaryIp || nextResource.detectedIp || '' } : {})
              }
            };
          });
        }
      } catch (_) {
        // Keep the last successful monitoring snapshot visible during a
        // temporary Proxmox/API issue.
      }
    };

    refresh();
    const timer = window.setInterval(refresh, 60000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [editor?.type, editor?.mode, editor?.data?.id, editor?.data?.isSelfService, editor?.data?.source]);

  useEffect(() => {
    const urlTab = searchParams.get('tab');
    if (urlTab && TAB_URL_NAMES[urlTab]) {
      // 1.5.149: old name in the address (tab=hermes) becomes the new one (tab=orion), other parameters stay
      const next = new URLSearchParams(searchParams);
      next.set('tab', TAB_URL_NAMES[urlTab]);
      setSearchParams(next, { replace: true });
    }
    // 1.5.157: follow the address only when the tab in it really changed. Before, this also ran when
    // selectTab changed activeTab: the router updates the address a moment later (transition), the old
    // tab was still in it and was set again (first click on Overview reloaded Portal settings).
    if (lastUrlTabRef.current === urlTab) return;
    lastUrlTabRef.current = urlTab;
    const requested = editionTabAlias(user, tabFromUrl(urlTab)) || 'overview';
    if (requested !== activeTabRef.current) {
      setActiveTab(requested);
      setEditor(null);
    }
  }, [searchParams, user]);

  const navItemsRef = useRef([]);
  const selectTab = (key) => {
    setActiveTab(key);
    setEditor(null);
    setSearchParams(key === 'overview' ? {} : { tab: TAB_URL_NAMES[key] || key });
  };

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

  const changeLanguage = (value) => {
    setLanguage(value);
    storeLanguage(value);
  };

  const openUserEditor = (entry = null) => setEditor({ type: 'user', mode: entry ? 'edit' : 'create', data: entry ? { ...entry, password: '' } : { name: '', email: '', password: '', role: 'user' } });
  const openClusterEditor = (entry = null) => setEditor({
    type: 'cluster',
    mode: entry ? 'edit' : 'create',
    data: entry ? {
      ...entry,
      apiToken: '',
      allowProvisioning: Number(entry.allow_provisioning ?? entry.allowProvisioning ?? 0) === 1,
      allowPublishing: Number(entry.allow_publishing ?? entry.allowPublishing ?? 1) === 1,
      allowBackups: Number(entry.allow_backups ?? entry.allowBackups ?? 0) === 1,
      allowNodePatch: Number(entry.allow_node_patch ?? entry.allowNodePatch ?? 1) === 1, // 1.5.140
      locationLabel: entry.location_label || entry.locationLabel || '',
      locationLat: entry.location_lat ?? entry.locationLat ?? null,
      locationLon: entry.location_lon ?? entry.locationLon ?? null
    } : {
      name: '',
      url: '',
      apiToken: '',
      allowProvisioning: false,
      allowPublishing: true,
      allowBackups: false,
      allowNodePatch: true,
      locationLabel: '',
      locationLat: null,
      locationLon: null
    }
  });
  // 1.5.151: banner on the overview: open the cluster with the Tik updates and light up that area
  const openTiksUpdates = (clusterId) => {
    const entry = clusters.find((item) => Number(item.id) === Number(clusterId));
    selectTab('clusters');
    if (!entry) return;
    openClusterEditor(entry);
    jumpToSetting({ label: ['Tik updates', 'Aktualisierungen der Tiks'] });
  };
  // 1.5.156: the setup tour opens the first cluster with its Tiks
  useEffect(() => {
    const openTiks = () => {
      const entry = defaultCluster(clusters); // 1.5.161: first in alphabetical order
      if (!entry) return;
      if (editor?.type === 'cluster' && Number(editor.data?.id) === Number(entry.id)) return;
      openClusterEditor(entry);
    };
    window.addEventListener('upc-onboarding-open-tiks', openTiks);
    return () => window.removeEventListener('upc-onboarding-open-tiks', openTiks);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clusters, editor]);
  const openGroupEditor = (entry = null) => setEditor({ type: 'group', mode: entry ? 'edit' : 'create', data: entry ? { ...entry, memberIds: (entry.members || []).map((member) => member.id) } : { name: '', memberIds: [] } });
  const openResourceEditor = (entry = null) => setEditor({
    type: 'resource',
    mode: entry ? 'edit' : 'create',
    data: entry ? {
      ...entry,
      publicUrl: entry.publicUrl ?? entry.public_url ?? entry.webUrl ?? entry.web_url ?? '',
      adminUrl: entry.adminUrl ?? entry.admin_url ?? '',
      manualIp: entry.manualIp ?? entry.manual_ip ?? '',
      sshPort: entry.sshPort ?? entry.ssh_port ?? 22,
      selfServiceIp: entry.primaryIp || entry.detectedIp || ''
    } : {
      name: '',
      containerId: '',
      clusterId: defaultCluster(clusters)?.id || '', // 1.5.161
      userId: '',
      groupId: '',
      publicUrl: '',
      adminUrl: '',
      manualIp: '',
      sshPort: 22
    }
  });

  const testClusterConnection = async () => {
    if (!editor || editor.type !== 'cluster') return;
    setTestingCluster(true);
    setError('');
    setNotice('');
    try {
      const data = editor.data || {};
      const response = await adminApi.testProxmox({
        clusterId: editor.mode === 'edit' ? data.id : undefined,
        url: data.url,
        apiToken: data.apiToken || undefined
      });
      setNotice(response.data?.message || 'Proxmox API connection successful.');
    } catch (err) {
      setError(getErrorMessage(err, 'Proxmox API connection test failed.'));
    } finally {
      setTestingCluster(false);
    }
  };

  const saveEditor = async (event) => {
    event.preventDefault();
    if (!editor) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const { type, mode, data } = editor;
      if (type === 'user') {
        const payload = { ...data };
        delete payload.inviteNotice;
        if (mode === 'edit' && !payload.password) delete payload.password;
        // 1.4.161: invitation by email is the default for new users
        if (mode === 'create') {
          payload.invite = payload.invite !== false;
          if (payload.invite) delete payload.password;
          const response = await adminApi.createUser(payload);
          if (response?.data?.mail && !response.data.mail.sent) {
            window.setTimeout(() => setError(`${language === 'de' ? 'Benutzer angelegt, aber die Mail konnte nicht gesendet werden.' : 'User created, but the mail could not be sent.'}${response.data.inviteLink ? ` ${language === 'de' ? 'Einladungslink' : 'Invitation link'}: ${response.data.inviteLink}` : ''}`), 0);
          }
        }
        else await adminApi.updateUser(data.id, payload);
      }
      if (type === 'cluster') {
        const payload = { ...data };
        if (mode === 'edit' && !payload.apiToken) delete payload.apiToken;
        if (mode === 'create') await adminApi.createCluster(payload);
        else await adminApi.updateCluster(data.id, payload);
      }
      if (type === 'group') {
        if (mode === 'create') await adminApi.createGroup(data);
        else await adminApi.updateGroup(data.id, data);
      }
      if (type === 'resource') {
        const payload = {
          ...data,
          containerId: data.containerId || data.container_id,
          clusterId: data.clusterId || data.cluster_id,
          userId: data.userId || data.user_id || null,
          groupId: data.groupId || data.group_id || null,
          publicUrl: data.publicUrl ?? data.public_url ?? data.webUrl ?? data.web_url ?? '',
          adminUrl: data.adminUrl ?? data.admin_url ?? '',
          manualIp: data.manualIp ?? data.manual_ip ?? '',
          sshPort: data.sshPort ?? data.ssh_port ?? 22
        };
        if (mode === 'create') await adminApi.createResource(payload);
        else {
          await adminApi.updateResource(data.id, payload);
          if (fileManagerSaveRef.current) await fileManagerSaveRef.current();
        }
      }
      setNotice('Saved successfully.');
      setEditor(null);
      await load();
    } catch (err) {
      setError(getErrorMessage(err, 'The entry could not be saved.'));
    } finally {
      setSaving(false);
    }
  };

  const saveSelfServiceIp = async (event) => {
    event.preventDefault();
    if (!editor || editor.type !== 'resource' || editor.mode !== 'edit') return;
    const ip = String(editor.data.selfServiceIp || '').trim();
    if (!ip) {
      setError('Enter the new IPv4 address for this container.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await adminApi.updateSelfServiceResourceIp(editor.data.id, ip);
      const updated = response.data?.resource || {};
      setEditor((current) => current ? {
        ...current,
        data: {
          ...current.data,
          ...updated,
          selfServiceIp: updated.primaryIp || ip
        }
      } : current);
      entryBaseRef.current = { key: '', value: '' }; // 1.5.158: stored, nothing to lose
      setNotice(response.data?.message || `Container IP changed to ${ip}.`);
      if (response.data?.warning) setError(response.data.warning);
      await load();
    } catch (err) {
      setError(getErrorMessage(err, 'The Self-service container IP could not be changed.'));
    } finally {
      setSaving(false);
    }
  };

  const removeEntry = async (kind, entry, { confirmed = false, confirmName = '' } = {}) => {
    const userManagedMachine = kind === 'resource' && (entry.isSelfService === true || entry.source === 'self-service');
    const label = entry.name || entry.email || 'this entry';
    const question = userManagedMachine
      ? `Permanently delete ${label} from Proxmox and the portal? This cannot be undone.`
      : `Delete ${label}?`;
    if (!confirmed && !(await portalConfirm(question, { danger: true }))) return;
    setError('');
    setNotice('');
    try {
      if (kind === 'user') await adminApi.deleteUser(entry.id);
      if (kind === 'cluster') await adminApi.deleteCluster(entry.id, confirmName);
      if (kind === 'group') await adminApi.deleteGroup(entry.id);
      if (kind === 'resource') await adminApi.deleteResource(entry.id);
      if (editor?.type === kind && editor?.data?.id === entry.id) setEditor(null);
      setNotice(userManagedMachine ? 'Container deletion started successfully.' : 'Deleted successfully.');
      await load();
    } catch (err) {
      setError(getErrorMessage(err, userManagedMachine ? 'The container could not be deleted.' : 'The entry could not be deleted.'));
    }
  };


  const deletePortalServiceEntry = async (entry) => {
    if (!entry?.id) return;
    const label = entry.name || `Service ${entry.containerId || entry.container_id || entry.id}`;
    if (!(await portalConfirm(`Delete ${label} from UPC? The underlying Proxmox VM/CT will remain untouched.`, { danger: true }))) return;
    setError('');
    setNotice('');
    try {
      await adminApi.deletePortalResourceEntry(entry.id);
      if (editor?.type === 'resource' && editor?.data?.id === entry.id) setEditor(null);
      setNotice('Service entry deleted. The Proxmox machine was not changed.');
      await load();
    } catch (err) {
      setError(getErrorMessage(err, 'The service entry could not be deleted.'));
    }
  };

  // 1.5.49: personal use (Admin · Settings · Usage) hides users, groups and self-service.
  const personalMode = user?.portalMode === 'personal';
  const usersPresence = usePresence(!personalMode && requestedTab === 'users'); // 1.5.158: column "Activity" in Admin › Users
  // 1.5.50: maintenance windows only matter when friends use the portal.
  // 1.5.148: in "Only for me" UPC keeps Self-Service (container settings: VMID range, IP pool, limits); other editions hide it as before
  const personalUpc = personalMode && (user?.edition?.id || 'upc') === 'upc';
  const PERSONAL_HIDDEN = personalUpc
    ? ['users', 'groups', 'maintenance', 'updates', 'nodebackups']
    : ['users', 'groups', 'selfservice', 'maintenance', 'updates', 'nodebackups'];  // 1.5.99: in "Only for me" updates live in the user view only
  // 1.5.158: menu sorted by what belongs together; the three backup pages have a section of their own
  // (each with its own icon). Node backups (beta): only "Share with friends", in "Only for me" they are a
  // tab of the backup center in the user view.
  const navItems = [
    { key: 'overview', label: 'Overview', icon: HomeIcon, section: 'Workspace' },
    { key: 'services', label: 'Servers', icon: ServerIcon, section: 'Workspace', count: resources.filter((entry) => !isAppResource(entry)).length },
    { key: 'apps', label: 'Apps', icon: AppStoreIcon, section: 'Workspace', count: resources.filter(isAppResource).length },
    { key: 'users', label: 'Users', icon: UserIcon, section: 'Workspace', count: users.length },
    { key: 'groups', label: 'Groups', icon: DashboardIcon, section: 'Workspace', count: groups.length },
    { key: 'clusters', label: 'Clusters', icon: GlobeIcon, section: 'Infrastructure', count: clusters.length },
    { key: 'templates', label: 'Templates', icon: TemplateIcon, section: 'Infrastructure' },
    { key: 'selfservice', label: 'Self-Service', icon: RocketIcon, section: 'Infrastructure' },
    { key: 'updates', label: 'Node updates', icon: PatchIcon, section: 'Infrastructure' }, // 1.5.96; 1.5.124: named after what it does here, only the nodes are patched in "Share with friends"
    ...(clusters.some((cluster) => Number(cluster.allow_backups ?? cluster.allowBackups ?? 0) === 1) ? [{ key: 'backups', label: 'Backups', icon: BackupIcon, section: 'Backup & recovery' }] : []),
    ...(user?.features?.nodeBackups === true ? [{ key: 'nodebackups', label: 'Node backups', icon: NodeBackupIcon, section: 'Backup & recovery', beta: true }] : []),
    ...(user?.features?.backupCenter !== false ? [{ key: 'pbs', label: 'Backup Server', icon: BackupServerIcon, section: 'Backup & recovery' }] : []), // 1.5.102
    { key: 'appstore', label: 'App Store', icon: AppStoreIcon, section: 'Platform' },
    { key: 'healthdisplay', label: 'Dashboard', icon: StartPageIcon, section: 'Platform' },
    { key: 'maintenance', label: 'Maintenance', icon: ClockIcon, section: 'Platform' },
    { key: 'audit', label: 'Audit Log', icon: LockIcon, section: 'Platform' },
    { key: 'email', label: 'Email', icon: MailIcon, section: 'Integrations' },
    // 1.4.192: Pocket ID / single sign-on is an integration, not part of the own account settings
    { key: 'sso', label: 'Pocket ID', icon: SsoIcon, section: 'Integrations' },
    { key: 'pangolin', label: 'Pangolin', icon: PangolinIcon, section: 'Integrations' },
    { key: 'hermes', label: 'Orion', icon: BotIcon, section: 'Integrations' },
    // 1.5.94: settings split into the own account and the whole portal
    { key: 'settings', label: 'User settings', icon: UserSettingsIcon, section: 'Account' },
    { key: 'portalsettings', label: 'Portal settings', icon: SettingsIcon, section: 'Account' }
  ];
  // 1.5.140: pages of the edition (none in plain UPC), before the account settings
  navItems.splice(navItems.findIndex((item) => item.key === 'settings'), 0, ...editionNavItems({ where: 'admin', user, language }));
  if (personalMode) navItems.splice(0, navItems.length, ...navItems.filter((item) => !PERSONAL_HIDDEN.includes(item.key)));
  navItemsRef.current = navItems;



  const searchItems = useMemo(() => {
    // 1.5.149: every result says where it is (menu page › …), in German as the page says it
    const dePath = language === 'de';
    const pageName = (key, fallback) => (navItemsRef.current || []).find((item) => item.key === key)?.label || fallback;
    const at = (...parts) => searchPath(parts, dePath);
    const serviceItems = resources.map((entry) => ({
      id: `service-${entry.id}`,
      label: entry.name,
      description: `${at(pageName(isAppResource(entry) ? 'apps' : 'services', isAppResource(entry) ? 'Apps' : 'Servers'), entry.clusterName || entry.cluster_name || 'Unknown cluster')} · ID ${entry.containerId || entry.container_id || ''}`,
      category: isAppResource(entry) ? 'App' : 'Server',
      icon: isAppResource(entry) ? AppStoreIcon : ServerIcon,
      keywords: `${entry.name || ''} ${entry.clusterName || entry.cluster_name || ''} ${entry.node || ''} ${entry.containerId || entry.container_id || ''}`,
      onSelect: () => { selectTab(isAppResource(entry) ? 'apps' : 'services'); openResourceEditor(entry); }
    }));
    const userItems = users.map((entry) => ({
      id: `user-${entry.id}`,
      label: entry.name || entry.email,
      description: `${at(pageName('users', 'Users'))} · ${entry.email || ''}`,
      category: 'User',
      icon: UserIcon,
      keywords: `${entry.name || ''} ${entry.email || ''} ${entry.role || ''}`,
      onSelect: () => { selectTab('users'); openUserEditor(entry); }
    }));
    const clusterItems = clusters.map((entry) => ({
      id: `cluster-${entry.id}`,
      label: entry.name,
      description: [at(pageName('clusters', 'Clusters')), entry.location_label || entry.url].filter(Boolean).join(' · '),
      category: 'Cluster',
      icon: GlobeIcon,
      keywords: `${entry.name || ''} ${entry.url || ''} ${entry.location_label || ''}`,
      onSelect: () => { selectTab('clusters'); openClusterEditor(entry); }
    }));
    const groupItems = groups.map((entry) => ({
      id: `group-${entry.id}`,
      label: entry.name,
      description: `${at(pageName('groups', 'Groups'))} · ${(entry.members || []).length} ${dePath ? ((entry.members || []).length === 1 ? 'Mitglied' : 'Mitglieder') : `member${(entry.members || []).length === 1 ? '' : 's'}`}`,
      category: 'Group',
      icon: DashboardIcon,
      keywords: entry.name || '',
      onSelect: () => { selectTab('groups'); openGroupEditor(entry); }
    }));
    const settingItems = settingsSearchItems({ where: 'admin', de: language === 'de', openSettings: () => selectTab('settings'), openPortalSettings: () => selectTab('portalsettings'), skip: (Array.isArray(user?.edition?.features) && user.edition.features.includes('shared-only')) ? ['settings-usage'] : [] }); // 1.5.55, 1.5.156: no usage choice in "shared-only" editions
    // 1.5.58: the help is reachable from the administration too
    if ((user?.edition?.id || 'upc') === 'upc' && user?.features?.onboardingAvailable !== false) settingItems.push({ id: 'onboarding-tour', label: language === 'de' ? 'Einrichtungs-Rundgang' : 'Setup tour', description: language === 'de' ? 'Startet den Rundgang durch die Einrichtung' : 'Starts the tour through the setup', category: 'Help', icon: BookIcon, keywords: 'rundgang tour onboarding einrichtung setup start hilfe help', onSelect: () => window.dispatchEvent(new CustomEvent('upc-onboarding-start')) }); // 1.5.156
    settingItems.push({ id: 'admin-help', label: language === 'de' ? 'Hilfe & Dokumentation' : 'Help & documentation', description: language === 'de' ? 'Hilfe › Anleitungen zu allen Seiten' : 'Help › guides for every page', category: 'Help', icon: BookIcon, keywords: 'hilfe help doku dokumentation documentation anleitung guide orion tiks setup', onSelect: () => selectTab('help') });
    // 1.5.149: single settings of every admin page with their path, actions that open a form, missing setup
    const de = language === 'de';
    const pageSettings = pageSettingsSearchItems({ where: 'admin', de, personal: personalMode, pages: navItemsRef.current || [], open: (key) => selectTab(key) });
    const actionItems = [
      ...(personalMode ? [] : [{ id: 'act-add-user', group: 'action', icon: PlusIcon, label: de ? 'Benutzer anlegen' : 'Add user', description: `${at(pageName('users', 'Users'))} · ${de ? 'öffnet das Formular' : 'opens the form'}`, keywords: 'benutzer anlegen neu user add new konto account', onSelect: () => { selectTab('users'); openUserEditor(); } }]),
      { id: 'act-add-cluster', group: 'action', icon: PlusIcon, label: de ? 'Cluster hinzufügen' : 'Add cluster', description: `${at(pageName('clusters', 'Clusters'))} · ${de ? 'öffnet das Formular' : 'opens the form'}`, keywords: 'cluster hinzufügen neu add new proxmox', onSelect: () => { selectTab('clusters'); openClusterEditor(); } }
    ];
    const hints = [];
    if (!personalMode && clusters.length && !clusters.some((cluster) => Number(cluster.allow_backups ?? cluster.allowBackups ?? 0) === 1)) {
      hints.push(setupHintItem({ id: 'admin-backups', de, title: 'Backups', reason: de ? 'Kein Cluster erlaubt Backups für Benutzer.' : 'No cluster allows backups for users.', goLabel: de ? 'Cluster öffnen' : 'Open clusters', keys: 'backups sicherung snapshot benutzer', go: () => selectTab('clusters'), place: at(pageName('clusters', 'Clusters')) }));
    }
    return personalMode ? [...serviceItems, ...clusterItems, ...settingItems, ...pageSettings, ...actionItems, ...hints] : [...serviceItems, ...userItems, ...clusterItems, ...groupItems, ...settingItems, ...pageSettings, ...actionItems, ...hints];
  }, [resources, users, clusters, groups, language, navigate, personalMode, navReady]);
  // 1.5.149: a setting chosen in the search of the user view opens here
  useEffect(() => { if (!loading) runQueuedSettingJump(); }, [loading]);

  // 1.5.95: admin server details in the layout of the user server details (.svd): hero, numbered
  // sections on the left with key facts, segment readouts and the detail list in the overview.
  const renderServerDetail = ({ listTitle, resourceName, managedBy, usage, details, tabs }) => {
    const data = editor.data;
    const running = String(data.status || '').toLowerCase() === 'running';
    const ip = data.manualIp || data.manual_ip || data.primaryIp || data.detectedIp || '';
    const typeLabel = String(data.type || data.resourceType || data.resource_type || '').toLowerCase() === 'qemu' || /vm/i.test(String(data.type || data.resourceType || '')) ? 'Virtual machine' : 'Container';
    const current = tabs.some((item) => item.id === detailTab) ? detailTab : 'overview';
    const active = tabs.find((item) => item.id === current);
    const facts = [
      ['Cluster', data.clusterName || data.cluster_name || '—'],
      ['Node', data.node || '—'],
      ['ID', data.containerId || data.container_id || '—'],
      ['Managed', managedBy === 'user' ? 'User' : 'Portal']
    ];
    const websiteUrl = data.publicUrl ?? data.public_url ?? data.webUrl ?? data.web_url ?? '';
    const adminUrl = data.adminUrl ?? data.admin_url ?? '';
    return (
      <div className="admin-editor-replacement service-detail-page svd admin-svd">
        {iconTarget ? <ResourceIconPicker resource={iconTarget} language={language} onClose={() => setIconTarget(null)} onSave={saveResourceIcon} /> : null}
        <Breadcrumb parent={listTitle} current={resourceName} onBack={() => setEditor(null)} />
        <header className="svd-hero">
          <div className="svd-hero-id">
            <div className={`svd-emblem ${running ? 'on' : 'off'}`}>
              {/* 1.5.120: icon dialog; self-service machines belong to their user */}
              {data.isSelfService === true || data.source === 'self-service'
                ? <ServiceLogo resource={data} size={34} box={60} className="svd-emblem-logo" showLogo />
                : (
                  <button type="button" className="svd-emblem-button" onClick={() => setIconTarget(data)} title={language === 'de' ? 'Icon ändern' : 'Change icon'} aria-label={language === 'de' ? 'Icon ändern' : 'Change icon'}>
                    <ServiceLogo resource={data} size={34} box={60} className="svd-emblem-logo" showLogo />
                  </button>
                )}
            </div>
            <div className="svd-hero-text">
              <span className="svd-kicker">{data.appStoreApp ? `App · ${data.appStoreApp}` : typeLabel}{data.containerId || data.container_id ? <b>#{data.containerId || data.container_id}</b> : null}</span>
              <h2>{resourceName}</h2>
              <div className="svd-hero-meta">
                <span className={`svd-state ${running ? 'on' : 'off'}`}><i aria-hidden="true" />{statusLabel(data.status, language === 'de')}{running && data.uptime ? <em>{formatResourceUptime(data.uptime)}</em> : null}</span>
                {ip ? <span className="svd-meta-item">{ip}</span> : null}
                {data.operatingSystem ? <span className="svd-meta-item">{data.operatingSystem}</span> : null}
                {managedBy === 'user' ? <span className="svd-meta-item admin-svd-managed"><LockIcon size={13} />User managed</span> : null}
              </div>
            </div>
          </div>
          {websiteUrl || adminUrl ? (
            <div className="svd-hero-actions">
              <div className="svd-tools">
                {adminUrl ? <a className="btn-secondary" href={adminUrl} target="_blank" rel="noreferrer"><OpenExternalIcon size={15} />Admin</a> : null}
                {websiteUrl ? <a className="btn-primary" href={websiteUrl} target="_blank" rel="noreferrer"><OpenExternalIcon size={15} />Open</a> : null}
              </div>
            </div>
          ) : null}
        </header>
        <div className="svd-body">
          {/* 1.5.156: inside a window with its own side menu the sections stand in the side menu */}
          <ChapterRail tabs={tabs.map((item) => ({ key: item.id, label: item.label, danger: !!item.danger }))} active={current} onChange={setDetailTab} label="Sections">
          <aside className="svd-rail">
            <nav className="svd-nav" role="tablist" aria-orientation="vertical" aria-label="Sections">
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
          </aside>
          </ChapterRail>
          <div className="svd-main">
            {current === 'overview' ? (
              <>
                <AdminUsageReadouts items={[
                  { key: 'cpu', label: 'CPU', value: Number(data.maxcpu || 0) > 0 ? `${Number(data.maxcpu)} cores` : '—', usage: usage.cpuUsage },
                  { key: 'memory', label: 'RAM', value: formatResourceCapacity(data.maxmem), usage: usage.memoryUsage },
                  { key: 'storage', label: 'Storage', value: usage.allocatedStorage > 0 ? formatResourceCapacity(usage.allocatedStorage) : '—', usage: usage.isLxc && usage.allocatedStorage > 0 ? (usage.storageUsed / usage.allocatedStorage) * 100 : null },
                  { key: 'uptime', label: 'Uptime', value: running ? formatResourceUptime(data.uptime) : '—', usage: null, note: running ? 'since the last start' : 'stopped' }
                ]} />
                <section className="svd-section">
                  <div className="svd-section-head"><h3>Details</h3><span>Where this server runs.</span></div>
                  <dl className="svd-spec">
                    {details.map(([label, value]) => (
                      <div key={label}><dt>{label}</dt><dd>{label === 'Status' ? <span className={`svd-state ${running ? 'on' : 'off'}`}><i aria-hidden="true" />{value}</span> : value}</dd></div>
                    ))}
                  </dl>
                </section>
              </>
            ) : active?.render ? active.render() : null}
          </div>
        </div>
      </div>
    );
  };

  const renderEditorPage = (type, listTitle) => {
    if (!editor || editor.type !== type) return null;

    const userManagedResource = type === 'resource'
      && editor.mode === 'edit'
      && (editor.data.isSelfService === true || editor.data.source === 'self-service');

    if (userManagedResource) {
      const resourceName = editor.data.name || `Service ${editor.data.containerId || editor.data.container_id || ''}`;
      const cpuUsage = adminCpuPercent(editor.data);
      const memoryUsage = adminPercent(editor.data.mem, editor.data.maxmem);
      const isLxc = isAdminLxcResource(editor.data);
      const storageUsed = isLxc ? Math.max(Number(editor.data.disk || 0), 0) : 0;
      const allocatedStorage = adminAllocatedStorageBytes(editor.data);
      const owner = editor.data.userName || editor.data.user_name || editor.data.userEmail || editor.data.user_email || '—';
      const resourceValues = [
        ['Cluster', editor.data.clusterName || editor.data.cluster_name || '—'],
        ['Owner', owner],
        ['Node', editor.data.node || '—'],
        ['Type', editor.data.type || editor.data.resourceType || editor.data.resource_type || '—'],
        ['ID', editor.data.containerId || editor.data.container_id || '—'],
        ['Status', statusLabel(editor.data.status, language === 'de')],
        ['Uptime', formatResourceUptime(editor.data.uptime)],
        ['CPU', Number(editor.data.maxcpu || 0) > 0 ? `${Number(editor.data.maxcpu)} cores` : '—'],
        ['RAM', formatResourceCapacity(editor.data.maxmem)],
        ['Storage', allocatedStorage > 0 ? formatResourceCapacity(allocatedStorage) : '—'],
        ['IP address', editor.data.primaryIp || editor.data.detectedIp || '—'],
        ['Operating system', editor.data.operatingSystem || '—'],
        ['Origin', 'Self-service']
      ];
      return renderServerDetail({
        listTitle,
        resourceName,
        managedBy: 'user',
        usage: { cpuUsage, memoryUsage, isLxc, storageUsed, allocatedStorage },
        details: resourceValues,
        tabs: [
          { id: 'overview', label: 'Overview' },
          { id: 'network', label: 'Network', render: () => (
            <section className="svd-section">
              <div className="svd-section-head"><h3>Container network</h3><span>Maintenance access for Self-service container networking.</span></div>
              <form className="admin-self-service-ip-form" onSubmit={saveSelfServiceIp}>
                            <div className="admin-self-service-ip-copy">
                              <strong>Change container IP address</strong>
                              <p>The current Self-service prefix, gateway and bridge from this cluster are applied. Existing Pangolin publications are detected and their targets are moved to the new IP automatically.</p>
                            </div>
                            <label>
                              <span>IPv4 address</span>
                              <input
                                value={editor.data.selfServiceIp || ''}
                                onChange={(event) => setEditor((current) => ({ ...current, data: { ...current.data, selfServiceIp: event.target.value } }))}
                                placeholder="10.10.20.10"
                                inputMode="decimal"
                                required
                              />
                            </label>
                            <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Applying…' : 'Change IP'}</button>
                          </form>
            </section>
          ) },
          { id: 'danger', label: 'Danger zone', danger: true, render: () => (
            <section className="svd-section svd-danger">
              <div className="svd-section-head"><h3>Danger zone</h3><span>Actions that cannot be undone.</span></div>
              <div className="service-danger-zone-row service-danger-zone-delete-row">
                <div className="service-danger-zone-row-copy">
                  <strong>Delete user-created container</strong>
                  <p>This permanently destroys the Self-service VM/CT in Proxmox and removes it from the portal. User credentials remain private and are not exposed before deletion.</p>
                </div>
                <button type="button" className="btn-danger" onClick={() => removeEntry('resource', editor.data)}>Delete container</button>
              </div>
            </section>
          ) }
        ]
      });
    }

    const title = `${editor.mode === 'create' ? 'Create' : 'Edit'} ${type}`;
    const formNode = (
          <form className={`clean-form-grid compact admin-editor-form admin-editor-form-${type}`} onSubmit={saveEditor}>
            {type === 'user' ? <>
              <label><span>Name</span><input value={editor.data.name || ''} onChange={(event) => setEditor((current) => ({ ...current, data: { ...current.data, name: event.target.value } }))} required /></label>
              <label><span>Email</span><input type="email" value={editor.data.email || ''} onChange={(event) => setEditor((current) => ({ ...current, data: { ...current.data, email: event.target.value } }))} required /></label>
              <label><span>Role</span><PortalSelect value={editor.data.role || 'user'} onChange={(event) => setEditor((current) => ({ ...current, data: { ...current.data, role: event.target.value } }))}><option value="user">User</option><option value="admin">Admin</option></PortalSelect></label>
              {editor.mode === 'create' ? (
                <ClusterToggle
                  label={language === 'de' ? 'Einladung per E-Mail' : 'Invitation by email'}
                  hint={language === 'de' ? 'Der Benutzer legt sein Passwort über einen Link selbst fest (7 Tage gültig) und kann direkt die Zwei-Faktor-Anmeldung einrichten. Aus: du legst das Passwort fest, der Benutzer bekommt eine Willkommens-Mail.' : 'The user sets the own password via a link (valid for 7 days) and can set up two-factor right away. Off: you set the password, the user gets a welcome mail.'}
                  checked={editor.data.invite !== false}
                  onChange={(value) => setEditor((current) => ({ ...current, data: { ...current.data, invite: value } }))}
                />
              ) : null}
              {editor.mode !== 'create' || editor.data.invite === false ? (
                <label><span>Password {editor.mode === 'edit' ? '(optional)' : ''}</span><input type="password" value={editor.data.password || ''} onChange={(event) => setEditor((current) => ({ ...current, data: { ...current.data, password: event.target.value } }))} required={editor.mode === 'create'} /></label>
              ) : null}
              {editor.mode === 'edit' ? (
                <div className="admin-user-mfa-row">
                  <span>
                    <strong>{language === 'de' ? 'Einladung' : 'Invitation'}</strong>
                    <small>{editor.data.inviteNotice || (language === 'de' ? 'Neuer Link zum Festlegen des Passworts (7 Tage gültig). Altes Passwort und alter Link gelten danach nicht mehr.' : 'New link to set the password (valid for 7 days). The old password and link stop working.')}</small>
                  </span>
                  <button
                    type="button"
                    className="btn-secondary btn-small"
                    onClick={async () => {
                      // 1.4.184: send a new invitation
                      try {
                        const response = await adminApi.resendUserInvite(editor.data.id);
                        const mail = response?.data?.mail || {};
                        const link = response?.data?.inviteLink || '';
                        const message = mail.sent
                          ? (language === 'de' ? `Neue Einladung an ${editor.data.email} gesendet.` : `New invitation sent to ${editor.data.email}.`)
                          : `${language === 'de' ? 'Die Mail konnte nicht gesendet werden.' : 'The mail could not be sent.'}${link ? ` ${language === 'de' ? 'Link' : 'Link'}: ${link}` : ''}`;
                        setEditor((current) => ({ ...current, data: { ...current.data, inviteNotice: message } }));
                      } catch (err) {
                        setEditor((current) => ({ ...current, data: { ...current.data, inviteNotice: getErrorMessage(err, language === 'de' ? 'Die Aktion ist fehlgeschlagen.' : 'The action failed.') } }));
                      }
                    }}
                  >{language === 'de' ? 'Neue Einladung senden' : 'Send new invitation'}</button>
                </div>
              ) : null}
              {editor.mode === 'edit' ? (
                <div className="admin-user-mfa-row">
                  <span>
                    <strong>{language === 'de' ? 'Zwei-Faktor-Anmeldung' : 'Two-factor authentication'}</strong>
                    <small>{Number(editor.data.mfa_enabled || 0) === 1 ? (language === 'de' ? 'Aktiv' : 'Active') : (language === 'de' ? 'Nicht eingerichtet' : 'Not set up')}</small>
                  </span>
                  {Number(editor.data.mfa_enabled || 0) === 1 ? (
                    <button
                      type="button"
                      className="btn-secondary btn-small"
                      onClick={async () => {
                        if (!(await portalConfirm(language === 'de' ? 'Zwei-Faktor-Anmeldung dieses Benutzers zurücksetzen? Er wird überall abgemeldet und muss sie neu einrichten.' : 'Reset this user’s two-factor authentication? The user is signed out everywhere and has to set it up again.', { danger: true }))) return;
                        try {
                          await adminApi.resetUserMfa(editor.data.id);
                          setEditor((current) => ({ ...current, data: { ...current.data, mfa_enabled: 0 } }));
                        } catch (err) { await portalAlert(getErrorMessage(err, 'Reset failed.')); }
                      }}
                    >{language === 'de' ? 'Zurücksetzen' : 'Reset'}</button>
                  ) : null}
                </div>
              ) : null}
              {(editor.data.role || 'user') === 'user' ? (
                <div className="admin-user-hermes-toggle">
                  <ClusterToggle
                    label={language === 'de' ? 'Orion-Chat' : 'Orion chat'}
                    hint={language === 'de'
                      ? 'Zeigt diesem Benutzer den Chat unten rechts. Achtung: Es ist derselbe Orion mit Admin-Zugriff auf das Portal – nur für Test-Benutzer oder dein eigenes Konto aktivieren.'
                      : 'Shows the chat in the bottom right corner to this user. Caution: it is the same Orion with administrator access to the portal – only enable it for test users or your own account.'}
                    checked={Number(editor.data.hermes_chat_enabled || 0) === 1 || editor.data.hermes_chat_enabled === true}
                    onChange={(value) => setEditor((current) => ({ ...current, data: { ...current.data, hermes_chat_enabled: value } }))}
                  />
                  {editor.mode === 'edit' ? (
                    <ClusterToggle
                      label={language === 'de' ? 'Wechsel zur Administration erlauben' : 'Allow switching to the administration'}
                      hint={(language === 'de'
                        ? 'Der Benutzer kann im Kontomenü die Administration in einem eigenen Tab öffnen und dort alles verwalten. Nur mit Zwei-Faktor oder Pocket ID und einer Anmeldung damit.'
                        : 'The user can open the administration in an own tab from the account menu and manage everything there. Only with two-factor or Pocket ID and a sign-in with it.')
                        + ((Number(editor.data.mfa_enabled || 0) !== 1 && Number(editor.data.oidc_linked || 0) !== 1)
                          ? (language === 'de' ? ' Dieser Benutzer hat noch keinen zweiten Faktor und kein Pocket ID.' : ' This user has no second factor and no Pocket ID yet.')
                          : '')}
                      checked={Number(editor.data.admin_mode_allowed || 0) === 1 || editor.data.admin_mode_allowed === true}
                      onChange={(value) => setEditor((current) => ({ ...current, data: { ...current.data, admin_mode_allowed: value } }))}
                    />
                  ) : null}
                  {(Number(editor.data.hermes_chat_enabled || 0) === 1 || editor.data.hermes_chat_enabled === true) ? (
                    <ClusterToggle
                      label={language === 'de' ? 'Orion darf App Store bearbeiten' : 'Orion may edit the App Store'}
                      hint={language === 'de'
                        ? 'Orion darf für diesen Benutzer App-Rezepte anlegen und ändern, Apps aktivieren/deaktivieren und als getestet markieren (Löschen nicht). Rezepte laufen als root auf den Nodes – nur für dich oder Test-Benutzer.'
                        : 'Orion may create and edit app recipes, enable/disable apps and mark them as tested for this user (no deleting). Recipes run as root on the nodes – only for you or test users.'}
                      checked={Number(editor.data.hermes_apps_manage || 0) === 1 || editor.data.hermes_apps_manage === true}
                      onChange={(value) => setEditor((current) => ({ ...current, data: { ...current.data, hermes_apps_manage: value } }))}
                    />
                  ) : null}
                </div>
              ) : null}
            </> : null}

            {type === 'cluster' ? <>
              <label><span>Name</span><input value={editor.data.name || ''} onChange={(event) => setEditor((current) => ({ ...current, data: { ...current.data, name: event.target.value } }))} required /></label>
              <label><span>URL</span><input value={editor.data.url || ''} onChange={(event) => setEditor((current) => ({ ...current, data: { ...current.data, url: event.target.value } }))} required /></label>
              <ClusterLocationField
                key={editor.data.id || 'new-cluster'}
                data={editor.data}
                onChange={(patch) => setEditor((current) => ({ ...current, data: { ...current.data, ...patch } }))}
              />
              <div className="cluster-api-config-grid span-full">
                <span className="cluster-api-field-label">Proxmox API</span>
                <label className="cluster-api-token-field">
                  <span>API token {editor.mode === 'edit' ? '(leave empty to keep existing)' : ''}</span>
                  <textarea rows="3" value={editor.data.apiToken || ''} onChange={(event) => setEditor((current) => ({ ...current, data: { ...current.data, apiToken: event.target.value } }))} required={editor.mode === 'create'} placeholder="root@pam!upc=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" spellCheck={false} autoComplete="off" />
                  <small className="cluster-api-token-hint">User, token ID and secret together, for example <code>root@pam!upc=&lt;secret&gt;</code></small>
                </label>
              </div>
              <div className="cluster-feature-grid span-full">
                <span className="cluster-api-field-label">Features</span>
                <ClusterToggle
                  label="Self-service"
                  hint={personalMode ? "Create LXC containers in the user view." : "Users can create LXC containers."}
                  checked={!!editor.data.allowProvisioning}
                  onChange={(value) => setEditor((current) => ({ ...current, data: { ...current.data, allowProvisioning: value } }))}
                />
                <ClusterToggle
                  label="Public access / Pangolin"
                  hint="Allow publishing via Pangolin."
                  checked={!!editor.data.allowPublishing}
                  onChange={(value) => setEditor((current) => ({ ...current, data: { ...current.data, allowPublishing: value } }))}
                />
                <ClusterToggle
                  label="Backups"
                  hint={personalMode ? "Snapshots and backups in the user view." : "Users can create snapshots and backups."}
                  checked={!!editor.data.allowBackups}
                  onChange={(value) => setEditor((current) => ({ ...current, data: { ...current.data, allowBackups: value } }))}
                />
                <ClusterToggle
                  label="Node updates"
                  hint="Updates of the Proxmox nodes of this cluster on the Updates page. Servers on these nodes are not affected."
                  checked={editor.data.allowNodePatch !== false}
                  onChange={(value) => setEditor((current) => ({ ...current, data: { ...current.data, allowNodePatch: value } }))}
                />
              </div>
            </> : null}

            {type === 'group' ? <>
              <label className="span-full"><span>Name</span><input value={editor.data.name || ''} onChange={(event) => setEditor((current) => ({ ...current, data: { ...current.data, name: event.target.value } }))} required /></label>
              <div className="group-member-editor span-full">
                <div className="group-member-editor-head">
                  <div><strong>Users in this group</strong><span>Select the members.</span></div>
                  <span className="pill pill-neutral">{(editor.data.memberIds || []).length} selected</span>
                </div>
                <div className="group-member-picker-grid">
                  {users.filter((entry) => entry.role === 'user').map((entry) => {
                    const selected = (editor.data.memberIds || []).some((id) => String(id) === String(entry.id));
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        className={`group-member-picker ${selected ? 'selected' : ''}`}
                        onClick={() => setEditor((current) => {
                          const currentIds = current.data.memberIds || [];
                          const nextIds = selected
                            ? currentIds.filter((id) => String(id) !== String(entry.id))
                            : [...currentIds, entry.id];
                          return { ...current, data: { ...current.data, memberIds: nextIds } };
                        })}
                      >
                        <span className="group-member-check">{selected ? '✓' : ''}</span>
                        <span><strong>{entry.name || entry.email}</strong><small>{entry.email}</small></span>
                      </button>
                    );
                  })}
                  {!users.some((entry) => entry.role === 'user') ? <span className="muted-table-value">No user accounts available.</span> : null}
                </div>
              </div>
            </> : null}

            {type === 'resource' ? <>
              <label><span>Name</span><input value={editor.data.name || ''} onChange={(event) => setEditor((current) => ({ ...current, data: { ...current.data, name: event.target.value } }))} /></label>
              <label><span>VM or container ID</span><input value={editor.data.containerId || editor.data.container_id || ''} onChange={(event) => setEditor((current) => ({ ...current, data: { ...current.data, containerId: event.target.value } }))} required /></label>
              <label><span>Cluster</span><PortalSelect value={editor.data.clusterId || editor.data.cluster_id || ''} onChange={(event) => {
                // 1.5.158: "No cluster" continues in the dialog for servers outside a cluster
                if (event.target.value === 'external') {
                  const data = editor.data;
                  setExternalCreate({ name: data.name || '', host: data.manualIp ?? data.manual_ip ?? '', sshPort: String(data.sshPort ?? data.ssh_port ?? 22), publicUrl: data.publicUrl ?? data.public_url ?? '', adminUrl: data.adminUrl ?? data.admin_url ?? '', userId: data.userId ? String(data.userId) : '', groupId: data.groupId ? String(data.groupId) : '', username: '', password: '' });
                  setEditor(null);
                  return;
                }
                setEditor((current) => ({ ...current, data: { ...current.data, clusterId: event.target.value } }));
              }} required><option value="">Select cluster</option>{sortClusters(clusters).map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}{editor.mode === 'create' ? <option value="external">{readStoredLanguage() === 'de' ? 'Kein Cluster (Server per SSH)' : 'No cluster (server over SSH)'}</option> : null}</PortalSelect></label>
              {!personalMode ? <>
                <label><span>User</span><PortalSelect value={editor.data.userId || editor.data.user_id || ''} onChange={(event) => setEditor((current) => ({ ...current, data: { ...current.data, userId: event.target.value, user_id: '', groupId: '', group_id: '' } }))}><option value="">No direct user</option>{users.filter((entry) => entry.role === 'user').map((entry) => <option key={entry.id} value={entry.id}>{entry.name} · {entry.email}</option>)}</PortalSelect></label>
                <label><span>Group</span><PortalSelect value={editor.data.groupId || editor.data.group_id || ''} onChange={(event) => setEditor((current) => ({ ...current, data: { ...current.data, groupId: event.target.value, group_id: '', userId: '', user_id: '' } }))}><option value="">No group</option>{groups.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}</PortalSelect></label>
              </> : null}
              <label><span>Website URL</span><input value={editor.data.publicUrl ?? editor.data.public_url ?? editor.data.webUrl ?? editor.data.web_url ?? ''} onChange={(event) => setEditor((current) => ({ ...current, data: { ...current.data, publicUrl: event.target.value } }))} placeholder="https://service.example.com" /></label>
              <label><span>Admin URL</span><input value={editor.data.adminUrl ?? editor.data.admin_url ?? ''} onChange={(event) => setEditor((current) => ({ ...current, data: { ...current.data, adminUrl: event.target.value } }))} placeholder="https://admin.example.com" /></label>
              <label><span>Server IP</span><input value={editor.data.manualIp ?? editor.data.manual_ip ?? ''} onChange={(event) => setEditor((current) => ({ ...current, data: { ...current.data, manualIp: event.target.value } }))} placeholder="10.10.20.20" /></label>
              <label><span>SSH port</span><input inputMode="numeric" value={editor.data.sshPort ?? editor.data.ssh_port ?? 22} onChange={(event) => setEditor((current) => ({ ...current, data: { ...current.data, sshPort: event.target.value.replace(/[^0-9]/g, '').slice(0, 5) } }))} /></label>
              {editor.data.id ? (
                <div className="span-full admin-fm-classic">
                  <h4>{readStoredLanguage() === 'de' ? 'Dateiverwaltung' : 'File manager'}</h4>
                  <AdminFileManagerSettings resourceId={editor.data.id} language={readStoredLanguage() === 'de' ? 'de' : 'en'} classic saveRef={fileManagerSaveRef} />
                </div>
              ) : null}
            </> : null}

            <div className="form-actions span-full">
              {type === 'cluster' ? (
                <button type="button" className="btn-secondary upc-foot-left" onClick={testClusterConnection} disabled={testingCluster || !editor.data.url || (editor.mode === 'create' && !editor.data.apiToken)} title="Check URL and token before saving.">
                  {testingCluster ? 'Testing…' : 'Test connection'}
                </button>
              ) : null}
              <button type="button" className="btn-secondary" onClick={() => setEditor(null)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
            </div>
          </form>
    );
    if (editor.mode === 'create') {
      return (
        <Modal title={`Add ${type === 'resource' ? 'server' : type}`} onClose={() => setEditor(null)} className="credential-modal admin-create-modal">
          {formNode}
        </Modal>
      );
    }
    if (type === 'resource' && editor.mode === 'edit') {
      const cpuUsage = adminCpuPercent(editor.data);
      const memoryUsage = adminPercent(editor.data.mem, editor.data.maxmem);
      const isLxc = isAdminLxcResource(editor.data);
      const storageUsed = isLxc ? Math.max(Number(editor.data.disk || 0), 0) : 0;
      const allocatedStorage = adminAllocatedStorageBytes(editor.data);
      const assignedUser = users.find((entry) => String(entry.id) === String(editor.data.userId || editor.data.user_id || ''));
      const assignedGroup = groups.find((entry) => String(entry.id) === String(editor.data.groupId || editor.data.group_id || ''));
      const details = [
        ['Cluster', editor.data.clusterName || editor.data.cluster_name || '—'],
        ['Node', editor.data.node || '—'],
        ['Type', editor.data.type || editor.data.resourceType || editor.data.resource_type || '—'],
        ['ID', editor.data.containerId || editor.data.container_id || '—'],
        ['Status', statusLabel(editor.data.status, language === 'de')],
        ['Uptime', formatResourceUptime(editor.data.uptime)],
        ['CPU', Number(editor.data.maxcpu || 0) > 0 ? `${Number(editor.data.maxcpu)} cores` : '—'],
        ['RAM', formatResourceCapacity(editor.data.maxmem)],
        ['Storage', allocatedStorage > 0 ? formatResourceCapacity(allocatedStorage) : '—'],
        ['IP address', editor.data.manualIp || editor.data.manual_ip || editor.data.primaryIp || editor.data.detectedIp || '—'],
        ['Operating system', editor.data.operatingSystem || '—'],
        ...(!personalMode ? [['User', assignedUser?.name || assignedUser?.email || '—'], ['Group', assignedGroup?.name || '—']] : []),
        ['Origin', 'Portal']
      ];
      return renderServerDetail({
        listTitle,
        resourceName: editor.data.name || `Service ${editor.data.containerId || editor.data.container_id || ''}`,
        managedBy: 'portal',
        usage: { cpuUsage, memoryUsage, isLxc, storageUsed, allocatedStorage },
        details,
        tabs: [
          { id: 'overview', label: 'Overview' },
          { id: 'settings', label: 'Settings', render: () => (
            <section className="svd-section">
              <div className="svd-section-head"><h3>Settings</h3><span>Name, assignment, addresses and file manager of this entry.</span></div>
              {formNode}
            </section>
          ) },
          { id: 'access', label: 'Access', render: () => (
            <AdminResourceCredentials resourceId={editor.data.id} adminUrl={editor.data.adminUrl ?? editor.data.admin_url ?? ''} />
          ) },
          { id: 'danger', label: 'Danger zone', danger: true, render: () => (
            <section className="svd-section svd-danger">
              <div className="svd-section-head"><h3>Danger zone</h3><span>Actions that cannot be undone.</span></div>
              <div className="service-danger-zone-row service-danger-zone-delete-row">
                <div className="service-danger-zone-row-copy">
                  <strong>Delete service</strong>
                  <p>This removes only the service entry and its portal-managed access data. The underlying Proxmox VM/CT is never stopped, changed or deleted.</p>
                </div>
                <button type="button" className="btn-danger" onClick={() => deletePortalServiceEntry(editor.data)}>Delete service</button>
              </div>
            </section>
          ) }
        ]
      });
    }
    return (
      <div className="admin-editor-replacement">
        <Breadcrumb parent={listTitle} current={editor.data.name || editor.data.email || title} onBack={() => setEditor(null)} />
        <SectionCard title={title} subtitle={editor.data.name || editor.data.email ? `Edit the entry “${editor.data.name || editor.data.email}”.` : 'Edit this entry.'}>
          {formNode}
        </SectionCard>
        {/* 1.5.112: Tiks are offered for every cluster, not only with Self-service (node updates, tasks, App Store) */}
        {type === 'cluster' && editor.mode === 'edit' ? (
          <TiksConnectorSettings key={editor.data.id} clusterId={editor.data.id} nodes={clusterStats.find(item => Number(item.id) === Number(editor.data.id))?.nodes || []} />
        ) : null}
      </div>
    );
  };

  const renderCrudWorkspace = ({ type, title, subtitle, addLabel, columns, rows, onAdd, onEdit, emptyText, tableClassName = '' }) => {
    if (editor?.type === type) return renderEditorPage(type, title);
    return (
      <SectionCard action={<button type="button" className="btn-primary" onClick={onAdd}>{addLabel}</button>}>
        <CrudTable
          columns={columns}
          rows={rows}
          renderActions={(entry) => {
            const userManaged = type === 'resource' && (entry.isSelfService === true || entry.source === 'self-service');
            if (type === 'resource') {
              return (
                <button type="button" className="btn-secondary btn-small" onClick={() => onEdit(entry)}>{userManaged ? 'View' : 'Edit'}</button>
              );
            }
            return (
              <>
                <button type="button" className="btn-secondary btn-small" onClick={() => onEdit(entry)}>Edit</button>
                <TrashButton label="Delete" small onClick={() => removeEntry(type, entry)} />
              </>
            );
          }}
          emptyText={emptyText}
          className={tableClassName}
        />
      </SectionCard>
    );
  };

  // 1.5.156: inside a window with its own side menu the entries of a list page stand in the side menu ("All …" = the list)
  const deUi = language === 'de';
  const entryPicker = (type, label, allLabel, rows, open, nameOf = (entry) => entry.name || entry.email || `#${entry.id}`, statusOf = null) => (
    <ChapterPicker
      label={label}
      allLabel={allLabel}
      items={rows.map((entry) => ({ id: entry.id, label: nameOf(entry), status: statusOf ? statusOf(entry) : '' }))}
      value={editor?.type === type && editor.mode !== 'create' ? editor.data?.id ?? '' : ''}
      onChange={(id) => { const entry = rows.find((item) => String(item.id) === String(id)); if (entry) open(entry); else setEditor(null); }}
    />
  );
  const runState = (entry) => (String(entry.status || '').toLowerCase() === 'running' ? 'on' : 'off');

  const renderTabContent = (requestedTab) => {
  const tab = personalMode && PERSONAL_HIDDEN.includes(requestedTab) ? 'overview' : requestedTab;
  let content = null;
  if (loading && ['overview', 'services', 'apps', 'users', 'groups', 'clusters'].includes(tab)) {
    content = <PageSkeleton variant={tab} />;
  } else if (tab === 'overview') {
    content = <AdminOverview users={users} clusters={clusters} resources={resources} groups={groups} clusterStats={clusterStats} overviewData={{ ...overviewData, language, onLinkChange: load }} onOpen={selectTab} onOpenTiks={openTiksUpdates} onOpenUserPage={(key) => navigate(`/dashboard?tab=${key}`)} backupCenter={user?.features?.backupCenter !== false} personal={personalMode} selfId={user?.id ?? null} onOpenUser={(id) => { const entry = users.find((item) => String(item.id) === String(id)); selectTab('users'); if (entry) openUserEditor(entry); }} />;
  } else if (tab === 'users') {
    content = editor?.type === 'user' && editor.mode !== 'create' ? renderEditorPage('user', 'Users') : (
      <>
      {editor?.type === 'user' ? renderEditorPage('user', 'Users') : null}
      <SectionCard className="admin-services-list-card" title={`${users.length} ${users.length === 1 ? 'user' : 'users'}`} subtitle="Portal accounts and access" action={<button type="button" className="btn-primary" onClick={() => openUserEditor()}>Add user</button>}>
        <AdminEntityList type="user" rows={users} resources={resources} groups={groups} onEdit={openUserEditor} onDelete={(entry) => removeEntry('user', entry)} emptyText="Create the first portal user." presence={usersPresence.data} />
      </SectionCard>
      </>
    );
  } else if (tab === 'clusters') {
    content = editor?.type === 'cluster' && editor.mode !== 'create' ? renderEditorPage('cluster', 'Clusters') : (
      <>
      {editor?.type === 'cluster' ? renderEditorPage('cluster', 'Clusters') : null}
      <SectionCard className="admin-services-list-card cluster-cards-section" title={`${clusters.length} ${clusters.length === 1 ? 'cluster' : 'clusters'}`} subtitle="Connected Proxmox backends" action={<button type="button" className="btn-primary" onClick={() => openClusterEditor()}>Add cluster</button>}>
        <AdminClusterList rows={clusters} clusterStats={clusterStats} resources={resources} onEdit={openClusterEditor} onDelete={(entry, confirmName) => removeEntry('cluster', entry, { confirmed: true, confirmName })} />
      </SectionCard>
      </>
    );
  } else if (tab === 'groups') {
    content = editor?.type === 'group' && editor.mode !== 'create' ? renderEditorPage('group', 'Groups') : (
      <>
      {editor?.type === 'group' ? renderEditorPage('group', 'Groups') : null}
      <SectionCard className="admin-services-list-card" title={`${groups.length} ${groups.length === 1 ? 'group' : 'groups'}`} subtitle="Groups give several users access to the same servers" action={<button type="button" className="btn-primary" onClick={() => openGroupEditor()}>Add group</button>}>
        <AdminEntityList type="group" rows={groups} resources={resources} users={users} onEdit={openGroupEditor} onDelete={(entry) => removeEntry('group', entry)} emptyText="Groups help you assign services to teams or customers." />
      </SectionCard>
      </>
    );
  } else if (tab === 'services') {
    const servers = resources.filter((entry) => !isAppResource(entry));
    const resourceHere = editor?.type === 'resource';
    content = resourceHere && editor.mode !== 'create' ? renderEditorPage('resource', 'Server') : (
      <>
      {resourceHere ? renderEditorPage('resource', 'Server') : null}
      <SectionCard className="admin-services-list-card" title={`${servers.length} ${servers.length === 1 ? 'server' : 'servers'}`} subtitle="Assigned and self-created containers and virtual machines">
        <AdminResourceFilter rows={servers} withType placeholder="Search servers…" action={<button type="button" className="btn-primary" onClick={() => openResourceEditor()}>Add server</button>}>
          {(rows) => <AdminServiceList rows={rows} onEdit={openResourceEditor} {...(personalMode ? { emptyText: 'Add your first server from Proxmox.' } : {})} />}
        </AdminResourceFilter>
        <AdminExternalServers language={readStoredLanguage() === 'de' ? 'de' : 'en'} users={users} groups={groups} personal={personalMode} createRequest={externalCreate} onCreateHandled={() => setExternalCreate(null)} onOpenConsole={(id) => openPortalTab(`/console/${id}`)} />
      </SectionCard>
      </>
    );
  } else if (tab === 'apps') {
    const apps = resources.filter(isAppResource);
    const appEditorHere = editor?.type === 'resource' && editor.mode !== 'create';
    content = appEditorHere ? renderEditorPage('resource', 'Apps') : (
      <SectionCard className="admin-services-list-card" title={`${apps.length} ${apps.length === 1 ? 'app' : 'apps'}`} subtitle={personalMode ? "Apps installed from the App Store" : "Apps installed by users from the App Store"} action={<button type="button" className="btn-secondary" onClick={() => selectTab('appstore')}>App Store settings</button>}>
        <AdminResourceFilter rows={apps} placeholder="Search apps…">
          {(rows) => <AdminServiceList rows={rows} onEdit={openResourceEditor} emptyTitle="No apps" emptyText="Apps installed from the App Store appear here." />}
        </AdminResourceFilter>
      </SectionCard>
    );
  } else if (tab === 'templates') {
    content = <TemplateManager clusters={clusters} />;
  } else if (tab === 'appstore') {
    content = <AppStoreAdmin users={users} groups={groups} language={language} />;
  } else if (tab === 'selfservice') {
    content = <SelfServiceSettings clusters={clusters} personal={personalUpc} />;
  } else if (tab === 'updates') {
    content = <PatchManagement language={language} />;
  } else if (tab === 'pbs') {
    // 1.5.102: "Only for me": only the connection here, the owner manages backups on the Backups page.
    // 1.5.149: without the info notice above the connections.
    // "Share with friends": the whole backup center for the administrators.
    content = personalMode
      ? <div className="patch-page"><PbsServers language={language} /></div>
      : <BackupCenter language={language} showSettings />;
  } else if (tab === 'nodebackups' && user?.features?.nodeBackups === true) {
    content = <NodeBackups language={language} />;
  } else if (tab === 'backups') {
    content = <AdminBackupSettings personal={personalMode} />;
  } else if (tab === 'maintenance') {
    content = <MaintenanceManager />;
  } else if (tab === 'healthdisplay') {
    // 1.5.158: start page; HOME_BOARD=0 keeps the grid dashboard
    content = user?.features?.homeBoard !== false ? <HomeBoardEditor language={language} /> : <ClusterHealthDisplaySettings clusters={clusters} clusterStats={clusterStats} language={language} />;
  } else if (tab === 'email') {
    content = <AdminEmailSettings />;
  } else if (tab === 'pangolin') {
    // 1.4.184: classic shows the same Pangolin app (several clusters, sites, domains, copying) in a frame
    content = <PangolinApp language={language} clusters={clusters} users={users} variant="classic" />; // 1.5.11: own classic look
  } else if (tab === 'sso') {
    // 1.4.193: Pocket ID like the other classic pages
    content = <PocketIdSettings language={language} />;
  } else if (tab === 'hermes') {
    content = <HermesAgentSettings language={language} />;
  } else if (tab === 'audit') {
    content = <AuditLog language={language} />;
  } else if (tab === 'settings') {
    content = <AdminAccountSettings language={language} onLanguageChange={changeLanguage} scope="user" />;
  } else if (tab === 'portalsettings') {
    content = <AdminAccountSettings language={language} onLanguageChange={changeLanguage} scope="portal" />;
  } else if (tab === 'help') {
    // 1.5.58: help in the administration ("Open page" leads to the admin pages)
    content = <div className="upc-help-page"><HelpApp language={language} user={user} where="admin" onOpenApp={(key) => selectTab(key)} onOpenSettings={() => selectTab('settings')} /></div>;
  } else {
    content = renderEditionTab({ where: 'admin', tab, user, language, selectTab }); // 1.5.140
  }
  if (!loading && content) {
    const pickers = {
      users: () => entryPicker('user', deUi ? 'Benutzer' : 'Users', deUi ? 'Alle Benutzer' : 'All users', users, openUserEditor),
      groups: () => entryPicker('group', deUi ? 'Gruppen' : 'Groups', deUi ? 'Alle Gruppen' : 'All groups', groups, openGroupEditor),
      clusters: () => entryPicker('cluster', 'Cluster', deUi ? 'Alle Cluster' : 'All clusters', clusters, openClusterEditor),
      services: () => entryPicker('resource', deUi ? 'Server' : 'Servers', deUi ? 'Alle Server' : 'All servers', resources.filter((entry) => !isAppResource(entry)), openResourceEditor, undefined, runState),
      apps: () => entryPicker('resource', 'Apps', deUi ? 'Alle Apps' : 'All apps', resources.filter(isAppResource), openResourceEditor, undefined, runState)
    };
    if (pickers[tab]) content = <>{pickers[tab]()}{content}</>;
  }
  return content;
  };
  const content = renderTabContent(activeTab);

  const activeItem = navItems.find((item) => item.key === activeTab);
  const activeSubtitle = '';

  // 1.5.141: what an edition shell may use; unused in UPC
  const editionShell = {
    language, navItems, renderPage: renderTabContent, activeKey: activeTab, selectTab, resources, loading, searchItems,
    installed: [], onLogout: logout,
    // 1.5.156: a server in a widget opens its details, not only the list
    openDetails: (id) => { const resource = resources.find((item) => String(item.id) === String(id)); if (resource) { selectTab(isAppResource(resource) ? 'apps' : 'services'); openResourceEditor(resource); } },
    openConsole: (id) => openPortalTab(`/console/${id}`),
    admin: { users, groups, clusters, clusterStats, overview: overviewData, openCluster: () => selectTab('clusters') }
  };

  return (
    <>
      <EditionShell where="admin" user={user} shell={editionShell}>
      <PortalShell
        user={user}
        title={activeItem?.label || (activeTab === 'help' ? (language === 'de' ? 'Hilfe' : 'Help') : 'Overview')}
        subtitle={activeSubtitle}
        detailTitle={editor?.mode === 'edit' ? (editor.data?.name || editor.data?.email || '') : ''}
        navItems={navItems}
        navLoading={!navReady}
        activeKey={activeTab}
        onSelect={selectTab}
        onLogout={logout}
        onOpenSettings={() => selectTab('settings')}
        language={language}
        onLanguageChange={changeLanguage}
        searchItems={searchItems}
        searchPlaceholder={language === 'de' ? 'Server, Benutzer, Seiten, Einstellungen oder Aktionen suchen…' : 'Search servers, users, pages, settings or actions…'}
        searchScope={`${user?.id || 'user'}-admin`}
        searchActions={user?.features?.searchActions !== false}
      >
        {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
        {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
        {content}
      </PortalShell>
      </EditionShell>
      <HermesChatBubble language={language} />
    </>
  );
}
