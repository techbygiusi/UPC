import React, { useEffect, useMemo, useState } from 'react';
import { adminApi, getErrorMessage } from '../services/api';
import { InlineNotice, SwitchCard, SwitchCards } from './UiBits';
import Modal from './Modal';
import SegmentBar from './SegmentBar';
import LogOutput from './LogOutput';
import { SearchIcon, LockIcon } from './Icons';

/*
 * 1.5.152: template management on the Templates page (both editions, both portal modes).
 * Install from the Proxmox catalog or a URL, copy an image to the nodes that miss it, clean up
 * unused files, and show the running jobs. Everything on the hosts goes through the Proxmox API,
 * a copy without a download source through a fixed Tik action (see templateManageService.js).
 */

export const sizeText = (bytes) => {
  const value = Number(bytes) || 0;
  if (!value) return '';
  if (value >= 1024 ** 3) return `${Math.round((value / 1024 ** 3) * 10) / 10} GB`;
  return `${Math.max(1, Math.round(value / 1024 ** 2))} MB`;
};

const OS_NAMES = { debian: 'Debian', ubuntu: 'Ubuntu', alpine: 'Alpine Linux', rockylinux: 'Rocky Linux', almalinux: 'AlmaLinux', archlinux: 'Arch Linux', fedora: 'Fedora', centos: 'CentOS', opensuse: 'openSUSE', devuan: 'Devuan', gentoo: 'Gentoo' };
const STATE_LABEL = { waiting: 'Waiting', running: 'Running', done: 'Done', failed: 'Failed' };
const JOB_LABEL = { install: 'Installing', copy: 'Copying', cleanup: 'Deleting' };
export const jobRunning = (job) => job && job.status === 'running';
export const jobPercent = (job) => {
  const list = job?.targets || [];
  if (!list.length) return 0;
  return Math.round(list.reduce((sum, item) => sum + (item.state === 'done' || item.state === 'failed' ? 100 : Number(item.percent) || 0), 0) / list.length);
};

export function JobStateBadge({ job }) {
  if (jobRunning(job)) return <span className="status-badge running">{JOB_LABEL[job.type] || 'Running'}</span>;
  if (job.status === 'done') return <span className="status-badge success">Finished</span>;
  if (job.status === 'partial') return <span className="status-badge warning">Partly failed</span>;
  return <span className="status-badge danger">Failed</span>;
}

/** Summary under the bar of a job row: "pve1 Done · pve2 64 % · pve3 Waiting". */
export function jobSummary(job) {
  return (job.targets || []).map((item, index) => (
    <React.Fragment key={item.node}>{index ? ' · ' : ''}<span>{item.node}</span> <span>{item.state === 'running' && item.percent ? `${item.percent} %` : (item.state === 'running' && item.message ? item.message : STATE_LABEL[item.state] || item.state)}</span></React.Fragment>
  ));
}

export function TemplateJobModal({ job, onClose }) {
  if (!job) return null;
  return (
    <Modal title={job.title} onClose={onClose} className="tpl-tool-modal">
      <div className="tpl-tool">
        <p className="tpl-tool-sub"><JobStateBadge job={job} /> <span className="mono">{job.volid}</span></p>
        <div className="tpl-tool-progress">
          {job.targets.map((item) => (
            <div key={item.node} className="tpl-tool-progress-row">
              <strong>{item.node}</strong>
              <SegmentBar value={item.state === 'done' ? 100 : item.percent} tone={item.state === 'failed' ? 'high' : ''} busy={item.state === 'running' && !item.percent} label={item.node} />
              <small className={item.state === 'failed' ? 'is-bad' : ''} title={item.message}>{item.state === 'running' && item.percent ? `${item.percent} %` : (item.message || STATE_LABEL[item.state])}</small>
            </div>
          ))}
        </div>
        {job.error ? <InlineNotice tone="danger" persistent>{job.error}</InlineNotice> : null}
        <LogOutput className="tpl-tool-log" copyText={job.log}>{job.log || 'No output yet.'}</LogOutput>
        <div className="svc-panel-actions">
          <button type="button" className="btn-secondary" onClick={onClose}>{jobRunning(job) ? 'Run in background' : 'Close'}</button>
        </div>
      </div>
    </Modal>
  );
}

function NodeSwitches({ nodes, chosen, onToggle, freeOf }) {
  return (
    <SwitchCards className="tpl-tool-nodes">
      {nodes.map((node) => (
        <SwitchCard key={node} title={node} hint={freeOf(node) ? `${sizeText(freeOf(node))} free` : ''} checked={chosen.includes(node)} onChange={() => onToggle(node)} />
      ))}
    </SwitchCards>
  );
}

export function InstallTemplateModal({ clusterId, initialKind = 'ct', onClose, onStarted }) {
  const [kind, setKind] = useState(initialKind);
  const [source, setSource] = useState(initialKind === 'vm' ? 'url' : 'catalog');
  const [catalog, setCatalog] = useState(null);
  const [catalogError, setCatalogError] = useState('');
  const [search, setSearch] = useState('');
  const [template, setTemplate] = useState('');
  const [url, setUrl] = useState('');
  const [fileName, setFileName] = useState('');
  const [checksum, setChecksum] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [osFamily, setOsFamily] = useState('');
  const [osVersion, setOsVersion] = useState('');
  const [chosen, setChosen] = useState(null);
  const [offer, setOffer] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    adminApi.getTemplateCatalog(clusterId)
      .then((response) => {
        if (!alive) return;
        setCatalog(response.data);
        if (response.data?.catalogError) setCatalogError(response.data.catalogError);
      })
      .catch((err) => { if (alive) setCatalogError(getErrorMessage(err, 'The Proxmox template catalog could not be read')); });
    return () => { alive = false; };
  }, [clusterId]);
  // nodes that have the storage for this kind (CT templates or ISO images); all of them are chosen
  const slot = kind === 'vm' ? 'iso' : 'ct';
  const nodeRows = (catalog?.nodes || []).filter((item) => item[slot]);
  const nodes = nodeRows.map((item) => item.node);
  const shared = nodeRows.some((item) => item[slot].shared);
  const nodeKey = `${slot}|${nodes.join(',')}`;
  useEffect(() => { setChosen(shared ? nodes.slice(0, 1) : nodes); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [nodeKey]);
  const picked = chosen || [];
  const freeOf = (node) => nodeRows.find((item) => item.node === node)?.[slot]?.avail || 0;
  const storageName = kind === 'vm' ? catalog?.isoStorage : catalog?.storage;

  const items = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return (catalog?.items || []).filter((item) => !needle || [item.template, item.os, item.headline].some((value) => String(value || '').toLowerCase().includes(needle)));
  }, [catalog, search]);

  const pick = (item) => {
    setTemplate(item.template);
    const key = String(item.os || item.template).split('-')[0].toLowerCase();
    const family = OS_NAMES[key] || (key ? key[0].toUpperCase() + key.slice(1) : '');
    const version = (item.template.match(/^[a-z]+-([0-9.]+)-/) || [])[1] || '';
    setDisplayName([family, version].filter(Boolean).join(' ') || item.headline || item.template);
    setOsFamily(family);
    setOsVersion(version);
  };
  const onUrl = (value) => {
    setUrl(value);
    try {
      const name = decodeURIComponent(new URL(value).pathname.split('/').pop() || '');
      if (name && (!fileName || fileName === url.split('/').pop())) setFileName(name);
    } catch (_) { /* not a URL yet */ }
  };
  const switchKind = (next) => { setKind(next); setSource(next === 'vm' ? 'url' : 'catalog'); };
  const toggle = (node) => setChosen((current) => ((current || []).includes(node) ? current.filter((entry) => entry !== node) : [...(current || []), node]));
  const ready = picked.length && (source === 'catalog' ? !!template : !!url.trim() && !!fileName.trim());

  const submit = async (event) => {
    event.preventDefault();
    if (!ready || busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await adminApi.installTemplate({
        clusterId, kind: kind === 'vm' ? 'iso' : 'ct', source, template,
        url: url.trim(), fileName: fileName.trim(), checksum: checksum.trim(),
        displayName: displayName.trim(), osFamily: osFamily.trim(), osVersion: source === 'catalog' ? osVersion : '', nodes: picked, offer
      });
      onStarted(response.data?.job);
    } catch (err) {
      setError(getErrorMessage(err, 'The download could not be started.'));
      setBusy(false);
    }
  };

  return (
    <Modal title="Install template" onClose={onClose} className="tpl-tool-modal" disableBackdropClose>
      <form className="tpl-tool" onSubmit={submit}>
        <p className="tpl-tool-sub">Proxmox downloads the file directly on every chosen node.</p>
        <div className="tpl-tool-pills" role="tablist" aria-label="Template type">
          <button type="button" role="tab" aria-selected={kind === 'ct'} className={`app-store-chip ${kind === 'ct' ? 'active' : ''}`} onClick={() => switchKind('ct')}>Container</button>
          <button type="button" role="tab" aria-selected={kind === 'vm'} className={`app-store-chip ${kind === 'vm' ? 'active' : ''}`} onClick={() => switchKind('vm')}>VM (ISO image)</button>
        </div>
        {kind === 'ct' ? (
          <div className="tpl-tool-pills" role="tablist" aria-label="Source">
            <button type="button" role="tab" aria-selected={source === 'catalog'} className={`app-store-chip ${source === 'catalog' ? 'active' : ''}`} onClick={() => setSource('catalog')}>Proxmox catalog</button>
            <button type="button" role="tab" aria-selected={source === 'url'} className={`app-store-chip ${source === 'url' ? 'active' : ''}`} onClick={() => setSource('url')}>From URL</button>
          </div>
        ) : null}

        {source === 'catalog' ? (
          <div className="tpl-tool-field">
            <div className="app-store-search tpl-tool-search">
              <SearchIcon size={16} />
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search the catalog (Debian, Ubuntu, Alpine, Rocky …)" aria-label="Search the catalog" />
            </div>
            {catalogError ? <InlineNotice tone="danger" persistent>{catalogError}</InlineNotice> : null}
            {!catalog && !catalogError ? <div className="page-state-clean compact-state">Loading catalog…</div> : null}
            {catalog ? (
              <div className="tpl-tool-catalog" role="radiogroup" aria-label="Catalog">
                {items.map((item) => (
                  <div key={item.template} role="radio" tabIndex={0} aria-checked={template === item.template} className={`tpl-tool-catalog-row ${template === item.template ? 'is-chosen' : ''}`} onClick={() => pick(item)} onKeyDown={(event) => { if (event.key === ' ' || event.key === 'Enter') { event.preventDefault(); pick(item); } }}>
                    <span className="tpl-tool-radio" aria-hidden="true" />
                    <span className="tpl-tool-catalog-name"><strong>{item.headline || item.template}</strong><small className="mono">{item.template}</small></span>
                    {item.present ? <span className="status-badge neutral">{item.presentOn.length ? `On ${item.presentOn.length} of ${nodes.length} nodes` : 'Present'}</span> : <span />}
                  </div>
                ))}
                {!items.length ? <div className="page-state-clean compact-state">No matches</div> : null}
              </div>
            ) : null}
            <small className="hint-text">The catalog of the Proxmox nodes, the same list as “Templates” in Proxmox. Proxmox checks the checksum of each download.</small>
          </div>
        ) : (
          <div className="svc-flat-grid">
            <label className="span-full"><span>Download URL</span><input value={url} onChange={(event) => onUrl(event.target.value)} placeholder="https://…/image.iso" inputMode="url" autoComplete="off" spellCheck={false} /></label>
            <label><span>File name on the storage</span><input value={fileName} onChange={(event) => setFileName(event.target.value)} placeholder={kind === 'vm' ? 'debian-13-amd64-netinst.iso' : 'my-template.tar.zst'} autoComplete="off" spellCheck={false} /></label>
            <label><span>Checksum (SHA-256, optional)</span><input value={checksum} onChange={(event) => setChecksum(event.target.value)} placeholder="64 hex characters" autoComplete="off" spellCheck={false} /></label>
            <small className="hint-text span-full">Only https. Proxmox loads the file itself, it does not pass through the portal.</small>
          </div>
        )}

        <fieldset className="tpl-editor-group">
          <legend>Name in UPC</legend>
          <div className="svc-flat-grid">
            <label><span>Display name</span><input value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="e.g. Debian 13" /></label>
            <label><span>Operating system</span><input value={osFamily} onChange={(event) => setOsFamily(event.target.value)} placeholder="e.g. Debian" /></label>
          </div>
        </fieldset>

        <fieldset className="tpl-editor-group">
          <legend>{storageName ? `Nodes · storage ${storageName}` : 'Nodes'}</legend>
          {!catalog ? <div className="page-state-clean compact-state">Checking the nodes…</div> : null}
          {catalog && !nodes.length ? <InlineNotice tone="warning" persistent>{`No online node has the storage ${storageName || 'local'} for ${kind === 'vm' ? 'ISO images' : 'CT templates'}.`}</InlineNotice> : null}
          {nodes.length ? <NodeSwitches nodes={shared ? nodes.slice(0, 1) : nodes} chosen={picked} onToggle={toggle} freeOf={freeOf} /> : null}
          <small className="hint-text">{shared ? 'The storage is shared by all nodes, the file is loaded once.' : 'Every online node with this storage is chosen.'}</small>
        </fieldset>

        <SwitchCards>
          <SwitchCard title="Offer to users right away" hint="Users can pick it in Self-service as soon as the download is finished." checked={offer} onChange={setOffer} />
        </SwitchCards>

        {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
        <div className="svc-panel-actions">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={!ready || busy}>{busy ? 'Starting…' : `Install on ${picked.length} ${picked.length === 1 ? 'node' : 'nodes'}`}</button>
        </div>
      </form>
    </Modal>
  );
}

const WAYS = [
  ['catalog', 'From the Proxmox catalog', 'The file is in the catalog: each node loads it again, checksum included.'],
  ['url', 'Same download URL', 'UPC installed it from a URL: each node loads it from there again.'],
  ['tik', 'Node to node via Tik', 'Uploaded by hand, no source known: the Tik of the node that has it sends the file to the portal, the portal uploads it to the other nodes through the Proxmox API and checks the SHA-256.']
];

export function CopyTemplateModal({ template, onClose, onStarted }) {
  const [plan, setPlan] = useState(null);
  const [chosen, setChosen] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    adminApi.getTemplateCopyPlan(template.id)
      .then((response) => { if (!alive) return; setPlan(response.data?.plan); setChosen((response.data?.plan?.missing || []).map((item) => item.node)); })
      .catch((err) => { if (alive) setError(getErrorMessage(err, 'The copy could not be prepared.')); });
    return () => { alive = false; };
  }, [template.id]);
  const toggle = (node) => setChosen((current) => (current.includes(node) ? current.filter((entry) => entry !== node) : [...current, node]));
  const free = (node) => plan?.missing.find((item) => item.node === node)?.avail || 0;
  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      const response = await adminApi.copyTemplate(template.id, chosen);
      onStarted(response.data?.job);
    } catch (err) {
      setError(getErrorMessage(err, 'The copy could not be started.'));
      setBusy(false);
    }
  };
  return (
    <Modal title="Copy to other nodes" onClose={onClose} className="tpl-tool-modal">
      <div className="tpl-tool">
        <p className="tpl-tool-sub"><span className="mono">{template.volid}</span>{plan ? <> · on {plan.on.join(', ')}{plan.sizeBytes ? ` · ${sizeText(plan.sizeBytes)}` : ''}</> : null}</p>
        {!plan && !error ? <div className="page-state-clean compact-state">Checking the nodes…</div> : null}
        {plan ? (
          <>
            <fieldset className="tpl-editor-group">
              <legend>Target nodes</legend>
              {plan.missing.length ? <NodeSwitches nodes={plan.missing.map((item) => item.node)} chosen={chosen} onToggle={toggle} freeOf={free} /> : <small className="hint-text">Every node with this storage already has the image.</small>}
            </fieldset>
            <fieldset className="tpl-editor-group">
              <legend>Way</legend>
              <ol className="tpl-tool-ways">
                {WAYS.map(([key, title, text]) => (
                  <li key={key} className={plan.way === key ? 'is-used' : ''}>
                    <div><strong>{title}</strong><small>{text}</small></div>
                    {plan.way === key ? <span className="status-badge success">Used</span> : <span />}
                  </li>
                ))}
              </ol>
              {plan.way === 'tik' && !plan.tikReady ? <InlineNotice tone="warning" persistent>{`The Tik on ${plan.on.join(', ')} must be updated to ${plan.tikVersion} first (Portal settings › Tiks).`}</InlineNotice> : null}
              {plan.way === 'tik' && plan.tikReady ? <small className="hint-text">{`From ${plan.sourceNode}. The portal needs free space for the file while it copies.`}</small> : null}
            </fieldset>
          </>
        ) : null}
        {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
        <div className="svc-panel-actions">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="button" className="btn-primary" disabled={!plan || !chosen.length || busy || (plan.way === 'tik' && !plan.tikReady)} onClick={submit}>{busy ? 'Starting…' : `Copy to ${chosen.length} ${chosen.length === 1 ? 'node' : 'nodes'}`}</button>
        </div>
      </div>
    </Modal>
  );
}

// every part in its own element, so the page translation finds each one as a whole
export function Parts({ list }) {
  return list.filter(Boolean).map((part, index) => <React.Fragment key={index}>{index ? ' · ' : ''}<span>{part}</span></React.Fragment>);
}
const cleanReason = (item) => [
  item.older ? `Older version, ${item.newer} is present` : '',
  item.sourceType === 'iso' ? 'Not attached to any VM' : 'Not offered, nothing uses it',
  item.nodes.length ? item.nodes.join(', ') : '',
  sizeText(item.sizeBytes)
];

export function CleanupTemplatesModal({ clusterId, onClose, onStarted }) {
  const [data, setData] = useState(null);
  const [chosen, setChosen] = useState([]);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let alive = true;
    adminApi.getTemplateCleanup(clusterId)
      .then((response) => { if (!alive) return; setData(response.data); setChosen((response.data?.candidates || []).filter((item) => item.preselect).map((item) => item.id)); })
      .catch((err) => { if (alive) setError(getErrorMessage(err, 'The templates could not be checked.')); });
    return () => { alive = false; };
  }, [clusterId]);
  const toggle = (id) => { setConfirm(false); setChosen((current) => (current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id])); };
  const picked = (data?.candidates || []).filter((item) => chosen.includes(item.id));
  const nodeCount = new Set(picked.flatMap((item) => item.nodes)).size;
  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      const response = await adminApi.cleanupTemplates(clusterId, chosen);
      onStarted(response.data?.job);
    } catch (err) {
      setError(getErrorMessage(err, 'The templates could not be deleted.'));
      setBusy(false);
      setConfirm(false);
    }
  };
  return (
    <Modal title="Clean up templates" onClose={onClose} className="tpl-tool-modal">
      <div className="tpl-tool">
        <p className="tpl-tool-sub">Only files nothing uses any more. Offered templates, the App Store base image, ISOs attached to a VM and prepared LXC templates stay.</p>
        {!data && !error ? <div className="page-state-clean compact-state">Checking where the templates are used…</div> : null}
        {data && !data.complete ? <InlineNotice tone="warning" persistent>Not every node or VM could be read. ISO images are kept until every VM can be checked.</InlineNotice> : null}
        {data ? (
          <>
            <fieldset className="tpl-editor-group">
              <legend>Can be deleted</legend>
              {data.candidates.length ? (
                <ul className="tpl-tool-clean">
                  {data.candidates.map((item) => (
                    <li key={item.id}>
                      <button type="button" role="switch" aria-checked={chosen.includes(item.id)} aria-label={`Delete ${item.name}`} className={`toggle-clean ${chosen.includes(item.id) ? 'active' : ''}`} onClick={() => toggle(item.id)}><span /></button>
                      <div><strong>{item.name}</strong><small><Parts list={cleanReason(item)} /></small></div>
                      {item.older ? <span className="status-badge warning">Older version</span> : <span className="status-badge neutral">Unused</span>}
                    </li>
                  ))}
                </ul>
              ) : <small className="hint-text">Nothing to clean up, every template is in use.</small>}
            </fieldset>
            {data.kept.length ? (
              <fieldset className="tpl-editor-group">
                <legend>Kept, still in use</legend>
                <ul className="tpl-tool-clean is-kept">
                  {data.kept.map((item) => (
                    <li key={item.id}>
                      <span className="tpl-tool-lock" aria-hidden="true"><LockIcon size={16} /></span>
                      <div><strong>{item.displayName || item.name}</strong><small><Parts list={item.usedBy} /></small></div>
                      <span className="status-badge success">In use</span>
                    </li>
                  ))}
                </ul>
              </fieldset>
            ) : null}
          </>
        ) : null}
        {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
        {confirm ? (
          <div className="tpl-tool-confirm" role="group">
            <span>{`Delete ${picked.length} ${picked.length === 1 ? 'file' : 'files'} on ${nodeCount} ${nodeCount === 1 ? 'node' : 'nodes'}? This cannot be undone.`}</span>
            <button type="button" className="btn-secondary" onClick={() => setConfirm(false)}>Cancel</button>
            <button type="button" className="btn-danger" disabled={busy} onClick={submit}>{busy ? 'Deleting…' : 'Yes, delete'}</button>
          </div>
        ) : (
          <div className="svc-panel-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button type="button" className="btn-danger" disabled={!picked.length} onClick={() => setConfirm(true)}>{`Delete ${picked.length} ${picked.length === 1 ? 'file' : 'files'}`}</button>
          </div>
        )}
      </div>
    </Modal>
  );
}
