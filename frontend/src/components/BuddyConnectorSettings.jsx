import React, { useEffect, useState } from 'react';
import { portalConfirm } from '../services/confirm';
import { SectionCard } from './UiBits';
import PortalSelect from './PortalSelect';
import { adminApi, getErrorMessage } from '../services/api';

// 1.4.130: shared with the Clusters desktop app (Agents tab).
export function buddyNodeSteps({ clusterId, node, token, latestHelperSha256 = '', latestConnectorSha256 = '' }) {
  const helperHash = /^[a-f0-9]{64}$/i.test(latestHelperSha256) ? latestHelperSha256.toLowerCase() : '42539b0554e1478b9e625861990bea422b8a3e9a9db0a4079e0181af2e3f4a3e';
  const connectorHash = /^[a-f0-9]{64}$/i.test(latestConnectorSha256) ? latestConnectorSha256.toLowerCase() : '9f27ac47db663ece2430dc9b25a2366511f687cd90d34dfb8befdbecb617f841';
  return [
    {
      title: 'Download the two scripts',
      description: 'Run this on the Proxmox host, not in a container. It downloads the public scripts over HTTPS and checks both files against their release SHA-256 hashes. No key is included in these files.',
      command: `hostname -s\ncurl -fLsS --proto '=https' --proto-redir '=https' --tlsv1.2 -o /root/buddy-pct-exec.py ${window.location.origin}/api/buddy-connector/download/buddy-pct-exec.py\ncurl -fLsS --proto '=https' --proto-redir '=https' --tlsv1.2 -o /root/buddy-node-connector.py ${window.location.origin}/api/buddy-connector/download/buddy-node-connector.py\necho '${helperHash}  /root/buddy-pct-exec.py' | sha256sum -c -\necho '${connectorHash}  /root/buddy-node-connector.py' | sha256sum -c -`,
      note: `The hostname returned by the first command must be ${node}; both checksum lines must show OK. The node needs outbound HTTPS to this Portal.`
    },
    {
      title: 'Install on the Proxmox host',
      description: 'Install the downloaded files on the Proxmox host after the checksums show OK.',
      command: `echo '${helperHash}  /root/buddy-pct-exec.py' | sha256sum -c - &&\necho '${connectorHash}  /root/buddy-node-connector.py' | sha256sum -c - &&\ninstall -o root -g root -m 0755 /root/buddy-pct-exec.py /usr/local/sbin/portal-buddy-exec &&\ninstall -o root -g root -m 0755 /root/buddy-node-connector.py /usr/local/sbin/portal-buddy-connector`
    },
    {
      title: 'Save this node’s key',
      description: token ? 'The copied command includes the newly issued key for this node and writes it to a root-only file. Keep this command private; the key is never part of the public downloads.' : 'Create a node key above first. An existing key cannot be recovered from the Portal; rotate it only if you no longer have it and the node is not already connected.',
      command: token ? `set +o history\ninstall -o root -g root -m 0600 /dev/null /etc/portal-buddy-connector.env\ncat > /etc/portal-buddy-connector.env <<'BUDDY_NODE_CONFIG'\nPORTAL_URL=${window.location.origin}\nBUDDY_CLUSTER_ID=${clusterId}\nBUDDY_NODE_NAME=${node}\nBUDDY_CONNECTOR_TOKEN=${token}\nBUDDY_NODE_CONFIG\nset -o history` : ''
    },
    {
      title: 'Create the systemd service',
      description: 'Create the systemd service directly with this command.',
      command: "cat > /etc/systemd/system/portal-buddy-connector.service <<'BUDDY_NODE_SERVICE'\n[Unit]\nDescription=Tiks\nAfter=network-online.target\nWants=network-online.target\n\n[Service]\nType=simple\nUser=root\nEnvironmentFile=/etc/portal-buddy-connector.env\nExecStart=/usr/local/sbin/portal-buddy-connector\nRestart=always\nRestartSec=10\n\n[Install]\nWantedBy=multi-user.target\nBUDDY_NODE_SERVICE"
    },
    {
      title: 'Start and verify',
      description: 'After starting, this node should show Connected above. If it does not, use the log command below. Repeat with a separate key on every node that may host Self-service containers.',
      command: 'systemctl daemon-reload\nsystemctl enable --now portal-buddy-connector\nsystemctl status portal-buddy-connector --no-pager',
      template: 'journalctl -u portal-buddy-connector -n 50 --no-pager'
    }
  ];
}

function BuddyNodeTutorial({ clusterId, node, token, latestHelperSha256 = '', latestConnectorSha256 = '' }) {
  const [step, setStep] = useState(0);
  const [copied, setCopied] = useState('');
  const steps = buddyNodeSteps({ clusterId, node, token, latestHelperSha256, latestConnectorSha256 });
  const copy = async (value) => {
    try { await navigator.clipboard.writeText(value); setCopied('Copied'); }
    catch { setCopied('Copy failed; select and copy the text manually.'); }
  };
  const current = steps[step];
  return <section className="buddy-tutorial span-full" aria-label="Tik installation tutorial">
    <header><div><strong>Installation on {node}</strong><p>Step {step + 1} of {steps.length} · One Tik per Proxmox node</p></div>
      <nav aria-label="Installation steps">{steps.map((item, index) => <button key={item.title} type="button" className={index === step ? 'active' : ''} aria-current={index === step ? 'step' : undefined} aria-label={`Step ${index + 1}: ${item.title}`} onClick={() => { setStep(index); setCopied(''); }}>{index + 1}</button>)}</nav>
    </header>
    <h3>{current.title}</h3><p>{current.description}</p>
    {current.command ? <div className="buddy-tutorial-code"><pre>{current.command}</pre><button className="btn-secondary" type="button" onClick={() => copy(current.command)}>Copy commands</button></div> : null}
    {current.template ? <div className="buddy-tutorial-code"><pre>{current.template}</pre><button className="btn-secondary" type="button" onClick={() => copy(current.template)}>Copy {step === 4 ? 'log command' : 'template'}</button></div> : null}
    {current.note ? <p>{current.note}</p> : null}
    {copied ? <p role="status">{copied}</p> : null}
    <footer><button className="btn-secondary" type="button" disabled={!step} onClick={() => { setStep(value => value - 1); setCopied(''); }}>Back</button>{step < steps.length - 1 ? <button className="btn-primary" type="button" onClick={() => { setStep(value => value + 1); setCopied(''); }}>Next step</button> : null}</footer>
  </section>;
}



export function displayVersion(value, fallback = 'unknown') {
  const text = String(value || '').trim();
  if (!text) return fallback;
  return text.replace(/^v(?=\d)/i, '');
}

function BuddyConnectorUpdateBox({ clusterId }) {
  const [data, setData] = useState(null);
  const [busyNode, setBusyNode] = useState('');
  const [message, setMessage] = useState('');

  const load = async () => {
    try {
      const response = await adminApi.getBuddyConnectorStatuses(clusterId);
      setData(response.data || null);
    } catch (_) {
      setData(null);
    }
  };

  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      try {
        const response = await adminApi.getBuddyConnectorStatuses(clusterId);
        if (alive) setData(response.data || null);
      } catch (_) { if (alive) setData(null); }
    };
    refresh();
    const timer = setInterval(refresh, 10000);
    return () => { alive = false; clearInterval(timer); };
  }, [clusterId]);

  const bootstrapCommand = () => {
    const helperHash = String(data?.latest?.helperSha256 || '').toLowerCase();
    const connectorHash = String(data?.latest?.connectorSha256 || '').toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(helperHash) || !/^[a-f0-9]{64}$/.test(connectorHash)) return '';
    return `curl -fLsS --proto '=https' --proto-redir '=https' --tlsv1.2 -o /root/buddy-pct-exec.py ${window.location.origin}/api/buddy-connector/download/buddy-pct-exec.py && \
`
      + `curl -fLsS --proto '=https' --proto-redir '=https' --tlsv1.2 -o /root/buddy-node-connector.py ${window.location.origin}/api/buddy-connector/download/buddy-node-connector.py && \
`
      + `echo '${helperHash}  /root/buddy-pct-exec.py' | sha256sum -c - && \
`
      + `echo '${connectorHash}  /root/buddy-node-connector.py' | sha256sum -c - && \
`
      + `install -o root -g root -m 0755 /root/buddy-pct-exec.py /usr/local/sbin/portal-buddy-exec && \
`
      + `install -o root -g root -m 0755 /root/buddy-node-connector.py /usr/local/sbin/portal-buddy-connector && \
`
      + `systemctl restart portal-buddy-connector && sleep 3 && systemctl status portal-buddy-connector --no-pager`;
  };

  const copyBootstrap = async (node) => {
    const command = bootstrapCommand();
    if (!command) { setMessage('Could not build the bootstrap command. Refresh the Tik status and try again.'); return; }
    try {
      await navigator.clipboard.writeText(command);
      setMessage(`Manual update command copied for ${node}. Run it as root on that Proxmox node; the Tik restarts with the latest version.`);
    } catch (_) {
      setMessage('Could not copy the bootstrap command. Use the Installation steps above instead.');
    }
  };

  const updateAll = async () => {
    const targets = (data?.nodes || []).filter(item => item.connected && item.selfUpdateSupported && (item.connectorVersion !== item.latestConnectorVersion || item.helperVersion !== item.latestHelperVersion));
    if (!targets.length) return;
    if (!(await portalConfirm(`Update ${targets.length} Tik${targets.length === 1 ? '' : 's'}? Each Tik restarts automatically.`))) return;
    setBusyNode('*');
    setMessage('');
    try {
      for (const item of targets) await adminApi.updateBuddyConnector(clusterId, item.node);
      setMessage(`Queued updates for ${targets.length} Tik${targets.length === 1 ? '' : 's'}.`);
      await load();
    } catch (err) { setMessage(getErrorMessage(err, 'Could not queue all Tik updates.')); }
    finally { setBusyNode(''); }
  };

  const updateNode = async (node) => {
    if (!(await portalConfirm(`Update the Tik on ${node}? It restarts automatically.`))) return;
    setBusyNode(node);
    setMessage('');
    try {
      await adminApi.updateBuddyConnector(clusterId, node);
      setMessage(`Update queued for ${node}.`);
      await load();
    } catch (err) { setMessage(getErrorMessage(err, `Could not update ${node}.`)); }
    finally { setBusyNode(''); }
  };

  const rows = data?.nodes || [];
  const latestVersion = displayVersion(data?.latest?.connectorVersion, '—');
  const updateableCount = rows.filter(item => item.connected && item.selfUpdateSupported && (item.connectorVersion !== item.latestConnectorVersion || item.helperVersion !== item.latestHelperVersion)).length;
  return <section className="buddy-update-box span-full" aria-label="Tik updates">
    <div className="buddy-update-head">
      <div><strong>Tik updates</strong><p>Track the version on every registered Proxmox node and update the Tiks over their existing outbound connection.</p></div>
      <div className="buddy-update-actions"><span className="buddy-version-pill">Latest {latestVersion}</span><button type="button" className="btn-secondary" disabled={!updateableCount || busyNode === '*'} onClick={updateAll}>{busyNode === '*' ? 'Queueing…' : `Update all${updateableCount ? ` (${updateableCount})` : ''}`}</button></div>
    </div>
    {!rows.length ? <p className="buddy-update-empty">No registered Tiks found yet.</p> : <div className="buddy-update-list">
      {rows.map(item => {
        const current = displayVersion(item.connectorVersion);
        const helper = displayVersion(item.helperVersion);
        const upToDate = current === item.latestConnectorVersion && helper === item.latestHelperVersion;
        const state = item.update?.status;
        return <div className="buddy-update-row" key={item.node}>
          <div className={`buddy-update-dot ${item.connected ? 'online' : 'offline'}`} aria-hidden="true" />
          <div className="buddy-update-node"><strong>{item.node}</strong><span>{item.connected ? 'Connected' : 'Offline'}</span>{item.connected && item.tasksSupported ? <span className={`buddy-managed-flag ${item.allowManaged ? 'on' : ''}`}>{item.allowManaged ? 'Tasks in portal-managed containers' : 'Tasks only in self-service containers'}</span> : null}</div>
          <div className="buddy-update-version"><span>Tik</span><strong>{current}</strong></div>
          <div className="buddy-update-version"><span>Helper</span><strong>{helper}</strong></div>
          <div className={`buddy-update-state ${upToDate ? 'ok' : 'warn'}`}><strong>{state === 'queued' || state === 'claimed' ? 'Updating…' : state === 'failed' ? 'Update failed' : upToDate ? 'Up to date' : item.selfUpdateSupported ? 'Update available' : 'Manual bootstrap required'}</strong>{item.update?.message ? <span>{item.update.message}</span> : !item.selfUpdateSupported && !upToDate ? <span>Upgrade once to 1.0.4; future Tik updates can then run from the Portal.</span> : null}</div>
          <div className="buddy-update-buttons">
            {item.selfUpdateSupported ? <button type="button" className="btn-secondary" disabled={!item.connected || upToDate || busyNode === item.node || state === 'queued' || state === 'claimed'} onClick={() => updateNode(item.node)}>{busyNode === item.node || state === 'queued' || state === 'claimed' ? 'Updating…' : 'Update'}</button> : null}
            {!upToDate && (!item.selfUpdateSupported || state === 'failed') ? <button type="button" className="btn-secondary" onClick={() => copyBootstrap(item.node)} title="Copy the manual update command for this node">{item.selfUpdateSupported ? 'Copy manual update' : 'Copy bootstrap'}</button> : null}
          </div>
        </div>;
      })}
    </div>}
    {message ? <p role="status" className="buddy-update-message">{message}</p> : null}
    <BuddyManagedTasks onMessage={setMessage} />
  </section>;
}

// 1.4.66 / agent 1.3.0: scheduled tasks in admin-assigned containers. The node
// opts in itself; a tag alone is not enough because the Portal's API token can set tags.
export const MANAGED_ENABLE_COMMAND = "grep -q '^BUDDY_ALLOW_MANAGED=' /etc/portal-buddy-connector.env \\\n  && sed -i 's/^BUDDY_ALLOW_MANAGED=.*/BUDDY_ALLOW_MANAGED=1/' /etc/portal-buddy-connector.env \\\n  || echo 'BUDDY_ALLOW_MANAGED=1' >> /etc/portal-buddy-connector.env\nsystemctl restart portal-buddy-connector";
export const MANAGED_TAG_COMMAND = "VMID=105\nt=$(pct config $VMID | sed -n 's/^tags: //p')\npct set $VMID --tags \"${t:+$t;}portal-managed\"";

function BuddyManagedTasks({ onMessage }) {
  const [open, setOpen] = useState(false);
  const copy = async (value, label) => {
    try { await navigator.clipboard.writeText(value); onMessage(`${label} copied.`); }
    catch (_) { onMessage('Could not copy. Select the command and copy it manually.'); }
  };
  return <div className="buddy-managed">
    <div className="buddy-managed-head">
      <div>
        <strong>Tasks in admin-assigned containers</strong>
        <p>Containers the Portal cannot reach run their scheduled tasks through the Tik on their node (Tik 1.3.0 or newer). Self-service containers work right away. Admin-assigned containers need the tag portal-managed and the node must allow it once. That switch lives on the node because the Portal can change tags itself.</p>
      </div>
      <button type="button" className="btn-secondary" onClick={() => setOpen((value) => !value)}>{open ? 'Hide setup guide' : 'Setup guide'}</button>
    </div>
    {open ? <>
    <div className="buddy-managed-step">
      <span>1. Allow it on the node (as root on the Proxmox host)</span>
      <div className="buddy-tutorial-code"><pre>{MANAGED_ENABLE_COMMAND}</pre><button type="button" className="btn-secondary" onClick={() => copy(MANAGED_ENABLE_COMMAND, 'Node command')}>Copy</button></div>
    </div>
    <div className="buddy-managed-step">
      <span>2. Tag the container (change VMID, or add the tag in the Proxmox UI)</span>
      <div className="buddy-tutorial-code"><pre>{MANAGED_TAG_COMMAND}</pre><button type="button" className="btn-secondary" onClick={() => copy(MANAGED_TAG_COMMAND, 'Tag command')}>Copy</button></div>
    </div>
    </> : null}
  </div>;
}

export default function BuddyConnectorSettings({ clusterId, nodes = [] }) {
  const [node, setNode] = useState('');
  const [refreshedNodes, setRefreshedNodes] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [nodeError, setNodeError] = useState('');
  const nodeNames = [...new Set((refreshedNodes ?? nodes).map(entry => typeof entry === 'string' ? entry : entry?.node).filter(Boolean))];
  const selectedNode = nodeNames.includes(node) ? node : nodeNames[0] || '';
  const [status, setStatus] = useState(null);
  const selectedStatus = status?._node === selectedNode ? status : null;
  const [checking, setChecking] = useState(false);
  const [token, setToken] = useState(null);
  const visibleToken = token?.node === selectedNode && /^[a-f0-9]{64}$/i.test(token.value) ? token.value : '';
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  // 1.4.77: the install guide opens by itself only while the node is not connected
  // (or a new key was just created); otherwise behind "Setup guide".
  const [guide, setGuide] = useState(null);
  useEffect(() => {
    setToken(null);
    setStatus(null);
    setGuide(null);
    if (!selectedNode) return;
    let valid = true;
    setChecking(true);
    const refresh = () => adminApi.getBuddyConnectorStatus(clusterId, selectedNode)
      .then(response => { if (valid) { setStatus({ ...response.data, _node: selectedNode }); setError(''); } })
      .catch(() => { if (valid) { setStatus(null); setError('Could not check this node.'); } })
      .finally(() => { if (valid) setChecking(false); });
    refresh();
    const interval = setInterval(refresh, 30000);
    return () => { valid = false; clearInterval(interval); };
  }, [clusterId, selectedNode]);

  const refreshNodes = async () => {
    setRefreshing(true);
    setNodeError('');
    try {
      const response = await adminApi.getClusterStats();
      const cluster = (response.data?.clusters || []).find(entry => Number(entry.id) === Number(clusterId));
      if (!cluster || cluster.error) throw new Error(cluster?.error || 'Cluster not found');
      setRefreshedNodes(cluster.nodes || []);
    } catch (err) { setNodeError(getErrorMessage(err, 'Could not load the Proxmox nodes.')); }
    finally { setRefreshing(false); }
  };

  const issue = async () => {
    if (!selectedNode || !selectedStatus) return;
    setBusy(true);
    setError('');
    try {
      const response = await adminApi.issueBuddyConnectorKey(clusterId, selectedNode);
      setToken({ node: selectedNode, value: response.data.token });
      setGuide(true);
      setStatus({ registered: true, connected: false, _node: selectedNode });
    } catch (err) { setError(getErrorMessage(err, 'Could not create the Tik key.')); }
    finally { setBusy(false); }
  };

  const guideOpen = guide ?? (!!visibleToken || (!!selectedStatus && !selectedStatus.connected));
  return <SectionCard title="Tiks" subtitle="Small helpers on the Proxmox nodes for work inside containers.">
    {/* 1.5.55: when Tiks are needed (explain exactly what for and when to install) */}
    <div className="tiks-explain">
      <p><strong>Without Tiks</strong> everything that goes through the Proxmox API works: create, start, stop and delete containers, the console, backups and statistics.</p>
      <p><strong>With Tiks</strong> UPC can also work inside containers it cannot reach directly over the network: App Store installations, tasks and scripts, SSH keys and the file manager.</p>
      <p><strong>Install Tiks</strong> when this cluster is at another site or behind NAT and you use Self-service, the App Store or the file manager. Install one on every node that hosts Self-service containers. A Tik connects itself to UPC, outbound over HTTPS; no port has to be opened and no SSH access to the node is needed.</p>
    </div>
    <div className="clean-form-grid compact">
      <label><span>Proxmox node (cluster ID: {clusterId})</span><PortalSelect value={selectedNode} onChange={event => setNode(event.target.value)} disabled={!nodeNames.length}>
        {!nodeNames.length ? <option value="">No nodes available</option> : null}
        {nodeNames.map(name => <option value={name} key={name}>{name}</option>)}
      </PortalSelect></label>
      <button type="button" className="btn-secondary buddy-refresh-nodes" onClick={refreshNodes} disabled={refreshing}>{refreshing ? 'Loading…' : 'Refresh nodes'}</button>
      {nodeError ? <p role="alert" className="span-full">{nodeError}</p> : null}
      {!selectedNode ? <p className="span-full">Check the Proxmox cluster connection, then refresh the node list.</p> : null}
      {selectedNode ? <div className="cluster-api-test-row span-full"><div><strong>{checking ? 'Checking…' : selectedStatus?.connected ? 'Connected' : selectedStatus?.registered ? 'Key created; waiting for the Tik' : selectedStatus ? 'Not configured' : 'Status unavailable'}</strong><span>Each Proxmox node has its own key. Install the Tik on {selectedNode}.</span></div>
        <div className="buddy-node-actions">
          <button type="button" className="btn-secondary" onClick={() => setGuide(!guideOpen)}>{guideOpen ? 'Hide setup guide' : 'Setup guide'}</button>
          <button type="button" className="btn-secondary" onClick={issue} disabled={busy || checking || !selectedStatus}>{busy ? 'Generating…' : selectedStatus?.registered ? 'Rotate node key' : 'Create node key'}</button>
        </div>
      </div>
      : null}
      {visibleToken ? <label className="span-full"><span>Key for {selectedNode} — copy now; shown only once</span><input readOnly value={visibleToken} onFocus={event => event.target.select()} autoComplete="off" /></label> : null}
      {error ? <p role="alert" className="span-full">{error}</p> : null}
      {selectedNode && guideOpen ? <BuddyNodeTutorial key={selectedNode} clusterId={clusterId} node={selectedNode} token={visibleToken} latestHelperSha256={selectedStatus?.latestHelperSha256} latestConnectorSha256={selectedStatus?.latestConnectorSha256} /> : null}
      <BuddyConnectorUpdateBox clusterId={clusterId} />
    </div>
  </SectionCard>;
}
