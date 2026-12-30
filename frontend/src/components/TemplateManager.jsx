import React, { useEffect, useMemo, useRef, useState } from 'react';
import { adminApi, getErrorMessage } from '../services/api';
import { EmptyState, InlineNotice, SectionCard } from './UiBits';
import { ChapterRail } from './chapterFrame.js';
import PortalSelect from './PortalSelect';
import Modal from './Modal';
import { AppIcon } from './AppStoreShared';
import { TemplateIcon, SearchIcon, RefreshIcon, EditIcon, UploadIcon, MonitorIcon } from './Icons';
import { shrinkLogo } from '../utils/logo';
import SegmentBar from './SegmentBar';
import { defaultClusterId, sortClusters } from '../utils/clusterOrder'; // 1.5.161
import { InstallTemplateModal, CopyTemplateModal, CleanupTemplatesModal, TemplateJobModal, JobStateBadge, jobRunning, jobPercent, jobSummary } from './TemplateTools';

/*
 * 1.4.60: templates and ISO images as a compact list (logo, name, source,
 * type, disk, availability) with an editor popup instead of large cards.
 * Availability is switched directly in the list.
 */
export const typeLabel = (item) => {
  if (item.sourceType === 'iso') {
    if (item.osKind === 'driver') return 'VirtIO drivers';
    return /^win/.test(item.osKind || '') ? 'ISO · Windows' : 'ISO · Linux';
  }
  return item.sourceType === 'lxc-template' ? 'LXC template' : 'CT archive';
};

/*
 * 1.5.146: a node-local image (e.g. on "local") only exists on the nodes it
 * was uploaded to. sourceNodes = { on, missing, unknown, offline, shared }
 * from the last scan; null for prepared LXC templates.
 */
export const imageNodes = (item) => {
  const info = item?.sourceNodes;
  if (!info || item.sourceType === 'lxc-template') return null;
  const total = info.on.length + info.missing.length + info.unknown.length;
  return { ...info, total, partial: info.missing.length > 0 };
};

function NodeAvailability({ item }) {
  const info = imageNodes(item);
  if (!info) return null;
  const rows = [
    ...info.on.map((name) => [name, 'success', 'Image present']),
    ...info.missing.map((name) => [name, 'warning', 'Missing']),
    ...info.unknown.map((name) => [name, 'neutral', 'Not checked']),
    ...info.offline.map((name) => [name, 'neutral', 'Offline'])
  ];
  return (
    <fieldset className="tpl-editor-group tpl-nodes">
      <legend>Nodes</legend>
      <dl className="nx-kv tpl-node-list">
        {rows.map(([name, tone, label]) => (
          <React.Fragment key={name}>
            <dt>{name}</dt>
            <dd><span className={`status-badge ${tone}`}>{label}</span></dd>
          </React.Fragment>
        ))}
      </dl>
      {info.partial ? (
        <small className="hint-text tpl-node-hint is-warn">{`Servers from this image are only placed on ${info.on.join(', ')}. Upload the image to ${info.missing.join(', ')} as well or put it on a shared storage.`}</small>
      ) : info.shared ? (
        <small className="hint-text tpl-node-hint">{`On the shared storage ${item.storage || 'local'}, available on every node.`}</small>
      ) : (
        <small className="hint-text tpl-node-hint">Available on every online node.</small>
      )}
    </fieldset>
  );
}

// 1.5.161: clusters in alphabetical order, preselected is the first with a template storage
const templateReady = (cluster) => !!cluster.template_storage;

export default function TemplateManager({ clusters: clusterList = [] }) {
  const clusters = useMemo(() => sortClusters(clusterList), [clusterList]);
  const [clusterId, setClusterId] = useState(() => defaultClusterId(clusterList, templateReady));
  const [templates, setTemplates] = useState([]);
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [kind, setKind] = useState('ct');
  const [query, setQuery] = useState('');
  const [state, setState] = useState('all');
  const [editing, setEditing] = useState(null);
  const [savingId, setSavingId] = useState(null);
  // 1.5.152: install, copy, clean up (TemplateTools.jsx), jobs and usage of every template
  const [tool, setTool] = useState(null); // 'install' | 'cleanup' | { copy: template }
  const [jobs, setJobs] = useState([]);
  const [jobOpen, setJobOpen] = useState(null);
  const [usage, setUsage] = useState({});
  const [renaming, setRenaming] = useState(null); // { id, value }

  useEffect(() => {
    if (!clusterId && clusters[0]) setClusterId(defaultClusterId(clusters, templateReady));
  }, [clusters, clusterId]);
  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(''), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const load = async (sync = false, { silent = false } = {}) => {
    if (!clusterId) return;
    if (sync && !silent) setSyncing(true);
    setBusy(true);
    setError('');
    try {
      let response;
      if (sync && silent) {
        // Opening the page syncs automatically; if Proxmox is unreachable the stored list is shown.
        response = await adminApi.syncTemplates(clusterId).catch(() => adminApi.getTemplates(clusterId));
      } else {
        response = sync ? await adminApi.syncTemplates(clusterId) : await adminApi.getTemplates(clusterId);
      }
      setTemplates(response.data?.templates || []);
      if (sync && !silent) setNotice('Templates refreshed from Proxmox.');
      adminApi.getTemplateUsage(clusterId).then((result) => setUsage(result.data?.usage || {})).catch(() => {});
    } catch (err) {
      setError(getErrorMessage(err, 'Templates could not be loaded.'));
    } finally {
      setBusy(false);
      setSyncing(false);
    }
  };

  useEffect(() => {
    if (clusterId) load(true, { silent: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clusterId]);

  // Jobs: every 2 s while one runs, otherwise every 15 s; a finished job reloads the list once.
  const runningCount = jobs.filter(jobRunning).length;
  useEffect(() => {
    if (!clusterId) return undefined;
    let alive = true;
    let before = null;
    const poll = async () => {
      try {
        const response = await adminApi.getTemplateJobs(clusterId);
        if (!alive) return;
        const next = response.data?.jobs || [];
        const running = next.filter(jobRunning).map((job) => job.id);
        if (before && before.some((id) => !running.includes(id))) load(false);
        before = running;
        setJobs(next);
      } catch (_) { /* next round */ }
    };
    poll();
    const timer = window.setInterval(poll, runningCount ? 2000 : 15000);
    return () => { alive = false; window.clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clusterId, runningCount > 0]);
  const started = (job) => {
    setTool(null);
    if (!job) return;
    setJobs((current) => [job, ...current.filter((entry) => entry.id !== job.id)]);
    setJobOpen(job.id);
  };
  const saveRename = async (item) => {
    const value = String(renaming?.value || '').trim();
    if (!value) return;
    const ok = await persist({ ...item, displayName: value }, `Renamed to ${value}.`);
    if (ok) setRenaming(null);
  };

  const persist = async (template, message) => {
    setSavingId(template.id);
    setError('');
    try {
      const { logoDraft, logoUrl, ...rest } = template;
      // 1.4.12: the logo is only sent when it was changed ('' removes it).
      await adminApi.updateTemplate(template.id, logoDraft !== undefined ? { ...rest, logo: logoDraft } : rest);
      if (message) setNotice(message);
      await load(false);
      return true;
    } catch (err) {
      setError(getErrorMessage(err, 'Template could not be saved.'));
      return false;
    } finally {
      setSavingId(null);
    }
  };

  const toggleEnabled = (item) => {
    const next = { ...item, enabled: item.enabled ? 0 : 1 };
    setTemplates((current) => current.map((entry) => (entry.id === item.id ? next : entry)));
    persist(next, `${item.displayName || item.name || 'Template'} ${next.enabled ? 'enabled' : 'disabled'}.`);
  };

  // Editor (popup) with logo upload or image URL.
  const [logoUrlInput, setLogoUrlInput] = useState('');
  const [logoBusy, setLogoBusy] = useState(false);
  const fileInput = useRef(null);
  const [logoDrag, setLogoDrag] = useState(false);
  const setEdit = (field, value) => setEditing((current) => ({ ...current, [field]: value }));
  const onLogoFile = (event) => {
    const file = event.target.files?.[0];
    if (event.target.value) event.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { setError('The logo file is too large.'); return; }
    const reader = new FileReader();
    reader.onload = async () => {
      const shrunk = await shrinkLogo(String(reader.result || ''));
      if (shrunk.length > 690000) { setError('The logo must be smaller than 512 KB.'); return; }
      setEdit('logoDraft', shrunk);
    };
    reader.readAsDataURL(file);
  };
  const loadLogoUrl = async () => {
    const url = logoUrlInput.trim();
    if (!url) return;
    setLogoBusy(true);
    setError('');
    try {
      const response = await adminApi.discoverAppStoreLogo({ url });
      setEdit('logoDraft', await shrinkLogo(response.data?.logo?.dataUrl || ''));
      setLogoUrlInput('');
    } catch (err) {
      setError(getErrorMessage(err, 'The logo could not be loaded.'));
    } finally {
      setLogoBusy(false);
    }
  };
  const saveEditor = async (event) => {
    event.preventDefault();
    const ok = await persist(editing, `${editing.displayName || editing.name || 'Template'} saved.`);
    if (ok) setEditing(null);
  };

  const isoCount = templates.filter((item) => item.sourceType === 'iso').length;
  const containerCount = templates.length - isoCount;
  const selectedClusterRow = clusters.find((entry) => String(entry.id) === String(clusterId));
  // 1.4.3: warn when an image needs more disk than users may request.
  const clusterDiskLimit = Math.min(Number(selectedClusterRow?.max_disk_gb) || 20, 128);
  const ofKind = templates.filter((item) => (item.sourceType === 'iso') === (kind === 'vm'));
  const stateCounts = {
    all: ofKind.length,
    enabled: ofKind.filter((item) => item.enabled && item.present).length,
    disabled: ofKind.filter((item) => !item.enabled && item.present).length,
    missing: ofKind.filter((item) => !item.present).length
  };
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return ofKind.filter((item) => {
      if (state === 'enabled' && !(item.enabled && item.present)) return false;
      if (state === 'disabled' && !(!item.enabled && item.present)) return false;
      if (state === 'missing' && item.present) return false;
      if (!needle) return true;
      return [item.displayName, item.name, item.volid, item.osFamily, item.osVersion, item.storage].some((value) => String(value || '').toLowerCase().includes(needle));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templates, kind, query, state]);

  const cleanupCount = Object.entries(usage).filter(([id, entry]) => entry.unused && templates.some((item) => String(item.id) === String(id) && item.present && ['archive', 'iso'].includes(item.sourceType))).length;

  const needsMoreDisk = (item) => item.enabled && item.osKind !== 'driver' && Math.max(Number(item.minDiskGb) || 4, 4) > clusterDiskLimit;
  const logoOf = (item) => (item.logoDraft !== undefined ? item.logoDraft : item.logoUrl);

  return (
    <div className="settings-layout-clean tpl-admin">
      {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

      <SectionCard
        className="admin-services-list-card"
        title={kind === 'vm' ? `${isoCount} ${isoCount === 1 ? 'ISO image' : 'ISO images'}` : `${containerCount} container ${containerCount === 1 ? 'template' : 'templates'}`}
        subtitle={kind === 'vm'
          ? `Offered images let users create a VM and install the system in the graphical console${selectedClusterRow ? ` · ${selectedClusterRow.name}` : ''}`
          : `Offered templates appear in Self-service when users create a container${selectedClusterRow ? ` · ${selectedClusterRow.name}` : ''}`}
      >
        {!clusters.length ? <EmptyState title="No clusters configured" text="Add a Proxmox cluster before managing templates." /> : (
          <>
            <div className="app-store-toolbar app-store-admin-toolbar">
              <label className="app-store-search">
                <SearchIcon size={16} />
                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search templates…" />
              </label>
              {/* 1.5.156: inside a window with its own side menu the two kinds stand in the side menu */}
              <ChapterRail nested={false} head={false} label="Template type" tabs={[{ key: 'ct', label: 'Containers', count: containerCount, icon: TemplateIcon }, { key: 'vm', label: 'ISO images', count: isoCount, icon: MonitorIcon }]} active={kind} onChange={(key) => { setKind(key); setState('all'); }}>
              <div className="app-store-categories" role="tablist" aria-label="Template type">
                <button type="button" role="tab" aria-selected={kind === 'ct'} className={`app-store-chip ${kind === 'ct' ? 'active' : ''}`} onClick={() => { setKind('ct'); setState('all'); }}>Containers <span className="admin-filter-count">{containerCount}</span></button>
                <button type="button" role="tab" aria-selected={kind === 'vm'} className={`app-store-chip ${kind === 'vm' ? 'active' : ''}`} onClick={() => { setKind('vm'); setState('all'); }}>ISO images <span className="admin-filter-count">{isoCount}</span></button>
              </div>
              </ChapterRail>
              <PortalSelect className="toolbar-filter-select" value={state} onChange={(event) => setState(event.target.value)} aria-label="Availability">
                <option value="all">All states ({stateCounts.all})</option>
                <option value="enabled">Offered to users ({stateCounts.enabled})</option>
                <option value="disabled">Not offered ({stateCounts.disabled})</option>
                {stateCounts.missing ? <option value="missing">Missing in Proxmox ({stateCounts.missing})</option> : null}
              </PortalSelect>
              {clusters.length > 1 ? (
                <PortalSelect className="toolbar-filter-select" value={clusterId} onChange={(event) => setClusterId(event.target.value)} aria-label="Cluster">
                  {clusters.map((cluster) => <option key={cluster.id} value={cluster.id}>{cluster.name}</option>)}
                </PortalSelect>
              ) : null}
            </div>

            {busy && !templates.length ? <div className="page-state-clean compact-state">Loading templates…</div> : null}
            {!busy && !ofKind.length ? (kind === 'vm'
              ? <EmptyState title="No ISO images found" text="Upload ISO images to an ISO storage in Proxmox (e.g. local → ISO Images) and use Sync from Proxmox." />
              : <EmptyState title="No templates found" text="Use Sync from Proxmox to discover CT archives and prepared LXC templates." />) : null}
            {ofKind.length && !visible.length ? <EmptyState title="No matches" text="Try another search or filter." /> : null}

            {jobs.filter((job) => jobRunning(job) || job.status !== 'done').length ? (
              <div className="tpl-jobs">
                {jobs.filter((job) => jobRunning(job) || job.status !== 'done').map((job) => (
                  <div key={job.id} className={`tpl-jobline is-${job.status}`}>
                    <span className="tpl-jobline-dot" aria-hidden="true" />
                    <strong title={job.title}>{job.title}</strong>
                    <JobStateBadge job={job} />
                    <SegmentBar value={jobRunning(job) ? jobPercent(job) : 100} size="small" tone={job.status === 'failed' ? 'high' : job.status === 'partial' ? 'mid' : ''} label={job.title} />
                    <small className="tpl-jobline-nodes">{jobSummary(job)}</small>
                    <button type="button" className="btn-secondary btn-small" onClick={() => setJobOpen(job.id)}>Details</button>
                  </div>
                ))}
              </div>
            ) : null}

            {visible.length ? (
              <div className="admin-service-list tpl-list" aria-label="Templates">
                {visible.map((item) => {
                  const nodesInfo = imageNodes(item);
                  const use = usage[item.id] || {};
                  const name = item.displayName || item.name || item.volid;
                  // at most one hint per row: missing, too large for self-service, older version, unused
                  const hint = !item.present ? ['bad', 'Missing in Proxmox']
                    : needsMoreDisk(item) ? ['warn', `Needs more disk than the self-service limit (${clusterDiskLimit} GB)`]
                      : use.older ? ['warn', `Older version, ${use.newer} is present`]
                        : use.unused && item.sourceType !== 'lxc-template' ? ['soft', 'Unused'] : null;
                  const system = [item.osFamily, item.osVersion].filter(Boolean).join(' ') || '—';
                  return (
                    <article key={item.id} className={`admin-service-list-item tpl-list-item ${!item.present ? 'is-missing' : ''} ${item.enabled ? '' : 'is-off'}`}>
                      <div className="admin-service-list-identity has-logo">
                        <span className="admin-service-list-logo tpl-list-logo">{logoOf(item) ? <AppIcon src={logoOf(item)} name={item.displayName} size={36} logo /> : <span className="tpl-logo-empty" aria-hidden="true"><TemplateIcon size={18} /></span>}</span>
                        <div className="admin-service-list-identity-text">
                          {renaming?.id === item.id ? (
                            <form className="tpl-rename" onSubmit={(event) => { event.preventDefault(); saveRename(item); }}>
                              <input value={renaming.value} onChange={(event) => setRenaming({ id: item.id, value: event.target.value })} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setRenaming(null); } }} aria-label="Display name" autoFocus maxLength={120} />
                              <button type="submit" className="btn-primary btn-small" disabled={savingId === item.id || !renaming.value.trim()}>Save</button>
                              <button type="button" className="btn-secondary btn-small" onClick={() => setRenaming(null)}>Cancel</button>
                            </form>
                          ) : (
                            <div className="admin-service-list-title">
                              <strong title={name}>{name}</strong>
                              <button type="button" className="tpl-rename-button" onClick={() => setRenaming({ id: item.id, value: name })} aria-label="Rename" title="Rename"><EditIcon size={17} /></button>
                            </div>
                          )}
                          <span className="mono tpl-list-volid" title={item.volid}>{item.volid}</span>
                          {hint ? <small className={`tpl-list-hint is-${hint[0]}`}>{hint[1]}</small> : null}
                        </div>
                      </div>

                      <div className="admin-service-list-metrics" aria-label="Template">
                        <div><span>System</span><strong title={system}>{system}</strong></div>
                        <div><span>Type</span><strong>{typeLabel(item)}</strong></div>
                        <div><span>Disk</span><strong>{`${Math.max(Number(item.minDiskGb) || 4, 4)} GB`}</strong></div>
                      </div>

                      <div className="admin-service-list-assignment tpl-list-assignment">
                        <div>
                          <span>Nodes</span>
                          {nodesInfo ? (
                            <strong className="tpl-list-nodes" title={nodesInfo.on.join(', ')}>
                              <span>{nodesInfo.shared ? item.storage || 'shared' : `${nodesInfo.on.length} / ${nodesInfo.total}`}</span>
                              {item.present && nodesInfo.partial && !nodesInfo.shared ? (
                                <button type="button" className="tpl-grid-link" onClick={() => setTool({ copy: item })} title={`Missing on ${nodesInfo.missing.join(', ')}`}>
                                  {nodesInfo.missing.length === 1 ? <><span>Copy to</span> <span>{nodesInfo.missing[0]}</span></> : `Copy to ${nodesInfo.missing.length} nodes`}
                                </button>
                              ) : null}
                            </strong>
                          ) : <strong title={item.storage}>{item.storage || '—'}</strong>}
                        </div>
                        <div className="tpl-list-offer">
                          <span>Offered</span>
                          {item.present ? (
                            <button type="button" className={`toggle-clean ${item.enabled ? 'active' : ''}`} onClick={() => toggleEnabled(item)} disabled={savingId === item.id || item.osKind === 'driver'} aria-pressed={!!item.enabled} aria-label={`Offer ${name} to users`} title={item.osKind === 'driver' ? 'Driver ISOs are attached to Windows VMs automatically' : (item.enabled ? 'Offered to users' : 'Not offered')}><span /></button>
                          ) : <strong>—</strong>}
                        </div>
                      </div>

                      <div className="admin-service-list-action">
                        <button type="button" className="btn-secondary btn-small" onClick={() => { setLogoUrlInput(''); setEditing({ ...item }); }}>Edit</button>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : null}

            <div className="svc-panel-actions tpl-list-actions">
              <button type="button" className="btn-secondary tpl-sync-button" disabled={!clusterId || busy} onClick={() => load(true)}>
                <span className={`tpl-sync-icon ${syncing ? 'is-spinning' : ''}`} aria-hidden="true"><RefreshIcon size={15} /></span>{syncing ? 'Syncing…' : 'Sync from Proxmox'}
              </button>
              <button type="button" className="btn-secondary" disabled={!clusterId} onClick={() => setTool('cleanup')}>{cleanupCount ? `Clean up (${cleanupCount})` : 'Clean up'}</button>
              <button type="button" className="btn-primary" disabled={!clusterId} onClick={() => setTool('install')}>Install template</button>
            </div>
          </>
        )}
      </SectionCard>

      {tool === 'install' ? <InstallTemplateModal clusterId={clusterId} initialKind={kind} onClose={() => setTool(null)} onStarted={started} /> : null}
      {tool === 'cleanup' ? <CleanupTemplatesModal clusterId={clusterId} onClose={() => setTool(null)} onStarted={started} /> : null}
      {tool?.copy ? <CopyTemplateModal template={tool.copy} onClose={() => setTool(null)} onStarted={started} /> : null}
      {jobOpen && jobs.find((job) => job.id === jobOpen) ? <TemplateJobModal job={jobs.find((job) => job.id === jobOpen)} onClose={() => setJobOpen(null)} /> : null}

      <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif,image/x-icon" hidden onChange={onLogoFile} />
      {editing ? (
        <Modal title="Edit template" onClose={() => setEditing(null)} className="tpl-editor-modal" disableBackdropClose>
          <form className="tpl-editor" onSubmit={saveEditor}>
            <div className="tpl-editor-head">
              {logoOf(editing) ? <AppIcon src={logoOf(editing)} name={editing.displayName} size={56} logo /> : <span className="tpl-logo-empty is-large" aria-hidden="true"><TemplateIcon size={24} /></span>}
              <div>
                <strong>{editing.displayName || editing.name || editing.volid}</strong>
                <span className="tpl-type">{typeLabel(editing)}{editing.sourceType === 'lxc-template' ? ` · VMID ${editing.sourceVmid}` : ''}</span>
              </div>
            </div>

            <code className="upc-copy tpl-volid-field" title="Click to copy">{`${editing.storage || 'local'} · ${editing.volid}`}</code>

            <NodeAvailability item={editing} />

            <fieldset className="tpl-editor-group">
              <legend>Logo</legend>
              <div className={`tpl-logo-drop ${logoDrag ? 'is-drag' : ''}`}
                onDragOver={(event) => { event.preventDefault(); setLogoDrag(true); }}
                onDragLeave={() => setLogoDrag(false)}
                onDrop={(event) => { event.preventDefault(); setLogoDrag(false); onLogoFile({ target: { files: event.dataTransfer?.files, value: '' } }); }}>
                <span className="tpl-logo-drop-icon" aria-hidden="true"><UploadIcon size={18} /></span>
                <div className="tpl-logo-drop-main">
                  <input value={logoUrlInput} onChange={(event) => setLogoUrlInput(event.target.value)} placeholder="Drop an image here or paste its URL" aria-label="Logo URL" />
                  <small className="hint-text">PNG, SVG, JPEG, WebP, GIF or ICO, max. 512 KB.{editing.logoDraft !== undefined ? ' Not saved yet.' : ''}</small>
                </div>
                <div className="tpl-logo-drop-actions">
                  {logoUrlInput.trim() ? <button type="button" className="btn-secondary btn-small" onClick={loadLogoUrl} disabled={logoBusy}>{logoBusy ? 'Loading…' : 'Load'}</button> : null}
                  <button type="button" className="btn-secondary btn-small" onClick={() => fileInput.current?.click()}>Upload</button>
                  {logoOf(editing) ? <button type="button" className="btn-secondary btn-small" onClick={() => setEdit('logoDraft', '')}>Remove</button> : null}
                </div>
              </div>
            </fieldset>

            <fieldset className="tpl-editor-group">
              <legend>Details</legend>
              <div className="svc-flat-grid">
                <label className="span-full"><span>Display name</span><input value={editing.displayName || ''} onChange={(event) => setEdit('displayName', event.target.value)} /></label>
                <label><span>Operating system</span><input value={editing.osFamily || ''} onChange={(event) => setEdit('osFamily', event.target.value)} placeholder="Debian" /></label>
                <label><span>Version</span><input value={editing.osVersion || ''} onChange={(event) => setEdit('osVersion', event.target.value)} placeholder="13" /></label>
                <label className="span-full"><span>Description</span><textarea rows="3" value={editing.description || ''} onChange={(event) => setEdit('description', event.target.value)} /></label>
                <label className="span-full"><span>Additional tags</span><input value={editing.tags || ''} onChange={(event) => setEdit('tags', event.target.value)} placeholder="optional, e.g. web;team-a" />
                  <small className="hint-text">Separated by ;. {editing.sourceType === 'iso' ? 'VMs always get “client-vm”.' : 'Containers always get “client-lxc”.'}</small>
                </label>
              </div>
            </fieldset>

            {editing.sourceType === 'iso' ? (
              <fieldset className="tpl-editor-group">
                <legend>Virtual machine</legend>
                <div className="svc-flat-grid">
                  <label><span>Operating system type</span>
                    <PortalSelect value={editing.osKind || 'linux'} onChange={(event) => setEdit('osKind', event.target.value)}>
                      <option value="linux">Linux</option>
                      <option value="win11">Windows 11 / Server 2022+ (UEFI, TPM 2.0)</option>
                      <option value="win10">Windows 10 / Server 2016 to 2019 (UEFI)</option>
                      <option value="driver">VirtIO driver ISO (attached to Windows VMs)</option>
                    </PortalSelect>
                  </label>
                  <label><span>Minimum disk (GB)</span><input type="number" min="4" max="128" value={editing.minDiskGb || 20} onChange={(event) => setEdit('minDiskGb', Number(event.target.value))} /></label>
                </div>
                {needsMoreDisk(editing) ? <small className="hint-text template-disk-warning">Not selectable for users: needs {Math.max(Number(editing.minDiskGb) || 4, 4)} GB, the self-service disk limit of this cluster is {clusterDiskLimit} GB.</small> : null}
              </fieldset>
            ) : null}


            <div className="upc-switch-cards tpl-offer-card"><div className="cluster-toggle-card credential-ssh-toggle">
              <div><strong>Offer to users</strong><span>{editing.present ? 'Users can pick this template when they create a machine.' : 'Missing in Proxmox, cannot be offered.'}</span></div>
              <button type="button" className={`toggle-clean ${editing.enabled ? 'active' : ''}`} onClick={() => setEdit('enabled', editing.enabled ? 0 : 1)} disabled={!editing.present || editing.osKind === 'driver'} aria-pressed={!!editing.enabled} aria-label="Offer to users"><span /></button>
            </div></div>

            <div className="svc-panel-actions">
              <button type="button" className="btn-secondary" onClick={() => setEditing(null)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={savingId === editing.id}>{savingId === editing.id ? 'Saving…' : 'Save template'}</button>
            </div>
          </form>
        </Modal>
      ) : null}
    </div>
  );
}
