import React, { useEffect, useMemo, useRef, useState } from 'react';
import { adminApi, getErrorMessage } from '../services/api';
import { EmptyState, InlineNotice, SectionCard } from './UiBits';
import PortalSelect from './PortalSelect';
import Modal from './Modal';
import { AppIcon } from './AppStoreShared';
import { ServerIcon, SearchIcon, RefreshIcon } from './Icons';
import { shrinkLogo } from '../utils/logo';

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

export default function TemplateManager({ clusters = [] }) {
  const [clusterId, setClusterId] = useState(String(clusters[0]?.id || ''));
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

  useEffect(() => {
    if (!clusterId && clusters[0]) setClusterId(String(clusters[0].id));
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
  const setEdit = (field, value) => setEditing((current) => ({ ...current, [field]: value }));
  const onLogoFile = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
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
        action={(
          <button type="button" className="btn-secondary tpl-sync-button" disabled={!clusterId || busy} onClick={() => load(true)}>
            <span className={`tpl-sync-icon ${syncing ? 'is-spinning' : ''}`} aria-hidden="true"><RefreshIcon size={15} /></span>{syncing ? 'Syncing…' : 'Sync from Proxmox'}
          </button>
        )}
      >
        {!clusters.length ? <EmptyState title="No clusters configured" text="Add a Proxmox cluster before managing templates." /> : (
          <>
            <div className="app-store-toolbar app-store-admin-toolbar">
              <label className="app-store-search">
                <SearchIcon size={16} />
                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search templates…" />
              </label>
              <div className="app-store-categories" role="tablist" aria-label="Template type">
                <button type="button" role="tab" aria-selected={kind === 'ct'} className={`app-store-chip ${kind === 'ct' ? 'active' : ''}`} onClick={() => { setKind('ct'); setState('all'); }}>Containers <span className="admin-filter-count">{containerCount}</span></button>
                <button type="button" role="tab" aria-selected={kind === 'vm'} className={`app-store-chip ${kind === 'vm' ? 'active' : ''}`} onClick={() => { setKind('vm'); setState('all'); }}>ISO images <span className="admin-filter-count">{isoCount}</span></button>
              </div>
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

            {visible.length ? (
              <div className="admin-service-list tpl-list">
                {visible.map((item) => (
                  <article key={item.id} className={`admin-service-list-item tpl-item ${!item.present ? 'is-missing' : ''} ${item.enabled ? '' : 'is-off'}`}>
                    <div className="admin-service-list-identity has-logo">
                      {logoOf(item) ? <span className="tpl-logo"><AppIcon src={logoOf(item)} name={item.displayName} size={36} logo /></span> : <span className="tpl-logo-empty" aria-hidden="true"><ServerIcon size={18} /></span>}
                      <div className="admin-service-list-identity-text">
                        <div className="admin-service-list-title">
                          <strong title={item.displayName || item.name || item.volid}>{item.displayName || item.name || item.volid}</strong>
                          {!item.present ? <span className="status-badge danger">Missing</span> : item.enabled ? <span className="status-badge success">Offered</span> : <span className="status-badge neutral">Not offered</span>}
                          {item.present && imageNodes(item)?.partial ? <span className="status-badge warning" title={`Missing on ${imageNodes(item).missing.join(', ')}`}>Not on all nodes</span> : null}
                        </div>
                        <span className="mono" title={item.volid}>{item.volid}</span>
                      </div>
                    </div>

                    <div className="admin-service-list-metrics" aria-label="Template details">
                      <div><span>Type</span><strong>{typeLabel(item)}</strong></div>
                      <div><span>System</span><strong title={[item.osFamily, item.osVersion].filter(Boolean).join(' ')}>{[item.osFamily, item.osVersion].filter(Boolean).join(' ') || '—'}</strong></div>
                      <div><span>Min. disk</span><strong>{`${Math.max(Number(item.minDiskGb) || 4, 4)} GB`}</strong></div>
                    </div>

                    <div className="admin-service-list-assignment">
                      <div><span>Storage</span><strong title={item.storage || 'local'}>{item.storage || 'local'}</strong></div>
                      <div><span>Cluster</span><strong>{selectedClusterRow?.name || '—'}</strong></div>
                      {imageNodes(item) ? <div><span>Nodes</span><strong title={imageNodes(item).on.join(', ')}>{`${imageNodes(item).on.length} of ${imageNodes(item).total}`}</strong></div> : null}
                      {needsMoreDisk(item) ? <small className="tpl-warn" title={`Users can request at most ${clusterDiskLimit} GB on this cluster.`}>Needs more disk than the self-service limit ({clusterDiskLimit} GB)</small> : null}
                    </div>

                    <div className="admin-service-list-action tpl-item-action">
                      {item.present ? (
                        <button type="button" className={`toggle-clean ${item.enabled ? 'active' : ''}`} onClick={() => toggleEnabled(item)} disabled={savingId === item.id || item.osKind === 'driver'} aria-pressed={!!item.enabled} aria-label={`Offer ${item.displayName || item.name} to users`} title={item.osKind === 'driver' ? 'Driver ISOs are attached to Windows VMs automatically' : (item.enabled ? 'Offered to users' : 'Not offered')}><span /></button>
                      ) : null}
                      <button type="button" className="btn-secondary btn-small" onClick={() => { setLogoUrlInput(''); setEditing({ ...item }); }}>Edit</button>
                    </div>
                  </article>
                ))}
              </div>
            ) : null}
          </>
        )}
      </SectionCard>

      <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif,image/x-icon" hidden onChange={onLogoFile} />
      {editing ? (
        <Modal title="Edit template" onClose={() => setEditing(null)} className="tpl-editor-modal" disableBackdropClose>
          <form className="tpl-editor" onSubmit={saveEditor}>
            <div className="tpl-editor-head">
              {logoOf(editing) ? <AppIcon src={logoOf(editing)} name={editing.displayName} size={56} logo /> : <span className="tpl-logo-empty is-large" aria-hidden="true"><ServerIcon size={24} /></span>}
              <div>
                <strong>{editing.displayName || editing.name || editing.volid}</strong>
                <small className="mono">{editing.storage || 'local'} · {editing.volid}</small>
                <span className="tpl-type">{typeLabel(editing)}{editing.sourceType === 'lxc-template' ? ` · VMID ${editing.sourceVmid}` : ''}</span>
              </div>
            </div>

            <NodeAvailability item={editing} />

            <fieldset className="tpl-editor-group">
              <legend>Logo</legend>
              <div className="tpl-logo-controls">
                <input value={logoUrlInput} onChange={(event) => setLogoUrlInput(event.target.value)} placeholder="Image URL (https://…/logo.svg)" />
                <button type="button" className="btn-secondary btn-small" onClick={loadLogoUrl} disabled={logoBusy || !logoUrlInput.trim()}>{logoBusy ? 'Loading…' : 'Load'}</button>
                <button type="button" className="btn-secondary btn-small" onClick={() => fileInput.current?.click()}>Upload</button>
                {logoOf(editing) ? <button type="button" className="btn-secondary btn-small" onClick={() => setEdit('logoDraft', '')}>Remove</button> : null}
              </div>
              <small className="hint-text">Shown in the create dialog and on every server created from this template. PNG, SVG, JPEG, WebP, GIF or ICO, max. 512 KB.{editing.logoDraft !== undefined ? ' Not saved yet.' : ''}</small>
            </fieldset>

            <fieldset className="tpl-editor-group">
              <legend>Details</legend>
              <div className="svc-flat-grid">
                <label className="span-full"><span>Display name</span><input value={editing.displayName || ''} onChange={(event) => setEdit('displayName', event.target.value)} /></label>
                <label><span>Operating system</span><input value={editing.osFamily || ''} onChange={(event) => setEdit('osFamily', event.target.value)} placeholder="Debian" /></label>
                <label><span>Version</span><input value={editing.osVersion || ''} onChange={(event) => setEdit('osVersion', event.target.value)} placeholder="13" /></label>
                <label className="span-full"><span>Description</span><textarea rows="3" value={editing.description || ''} onChange={(event) => setEdit('description', event.target.value)} /></label>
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

            <fieldset className="tpl-editor-group">
              <legend>Proxmox</legend>
              <div className="svc-flat-grid">
                <label className="span-full"><span>Additional tags</span><input value={editing.tags || ''} onChange={(event) => setEdit('tags', event.target.value)} placeholder="optional, e.g. web;team-a" /></label>
              </div>
              <small className="hint-text">Separated by ;. {editing.sourceType === 'iso' ? 'VMs always get “client-vm”.' : 'Containers always get “client-lxc”.'}</small>
            </fieldset>

            <div className="cluster-toggle-card credential-ssh-toggle">
              <div><strong>Offer to users</strong><span>{editing.present ? 'Users can pick this template when they create a machine.' : 'Missing in Proxmox, cannot be offered.'}</span></div>
              <button type="button" className={`toggle-clean ${editing.enabled ? 'active' : ''}`} onClick={() => setEdit('enabled', editing.enabled ? 0 : 1)} disabled={!editing.present || editing.osKind === 'driver'} aria-pressed={!!editing.enabled} aria-label="Offer to users"><span /></button>
            </div>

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
