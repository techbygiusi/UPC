import React, { useEffect, useState } from 'react';
import { portalConfirm } from '../services/confirm';
import { SectionCard } from './UiBits';
import PortalSelect from './PortalSelect';
import { adminApi, getErrorMessage } from '../services/api';
import { useFloatingSave } from './FloatingSave';

// 1.4.130: shared with the Clusters desktop app (Agents tab).
export function tiksNodeSteps({ clusterId, node, token, latestHelperSha256 = '', latestConnectorSha256 = '', fallbackUrl = '' }) {
  const helperHash = /^[a-f0-9]{64}$/i.test(latestHelperSha256) ? latestHelperSha256.toLowerCase() : 'c8792d60f73ef02eb4c4c95c684c7a0409a1eb222957fcfadc8b6e68e4686b10';
  const connectorHash = /^[a-f0-9]{64}$/i.test(latestConnectorSha256) ? latestConnectorSha256.toLowerCase() : '91d84d16302deb9ff1e01aded587068dd48672d5e3c4d905e66fca785dd820cb';
  return [
    {
      title: 'Download the two scripts',
      description: 'Run this on the Proxmox host, not in a container. It downloads the public scripts over HTTPS and checks both files against their release SHA-256 hashes. No key is included in these files.',
      command: `hostname -s\ncurl -fLsS --proto '=https' --proto-redir '=https' --tlsv1.2 -o /root/tiks-pct-exec.py ${window.location.origin}/api/tiks-connector/download/tiks-pct-exec.py\ncurl -fLsS --proto '=https' --proto-redir '=https' --tlsv1.2 -o /root/tiks-node-connector.py ${window.location.origin}/api/tiks-connector/download/tiks-node-connector.py\necho '${helperHash}  /root/tiks-pct-exec.py' | sha256sum -c -\necho '${connectorHash}  /root/tiks-node-connector.py' | sha256sum -c -`,
      note: `The hostname returned by the first command must be ${node}; both checksum lines must show OK. The node needs outbound HTTPS to this Portal.`
    },
    {
      title: 'Install on the Proxmox host',
      description: 'Install the downloaded files on the Proxmox host after the checksums show OK.',
      command: `echo '${helperHash}  /root/tiks-pct-exec.py' | sha256sum -c - &&\necho '${connectorHash}  /root/tiks-node-connector.py' | sha256sum -c - &&\ninstall -o root -g root -m 0755 /root/tiks-pct-exec.py /usr/local/sbin/portal-tiks-exec &&\ninstall -o root -g root -m 0755 /root/tiks-node-connector.py /usr/local/sbin/portal-tiks-connector`
    },
    {
      title: 'Save this node’s key',
      description: token ? 'The copied command includes the newly issued key for this node and writes it to a root-only file. Keep this command private; the key is never part of the public downloads.' : 'Create a node key above first. An existing key cannot be recovered from the Portal; rotate it only if you no longer have it and the node is not already connected.',
      command: token ? `set +o history\ninstall -o root -g root -m 0600 /dev/null /etc/portal-tiks-connector.env\ncat > /etc/portal-tiks-connector.env <<'TIKS_NODE_CONFIG'\nPORTAL_URL=${window.location.origin}\nTIKS_CLUSTER_ID=${clusterId}\nTIKS_NODE_NAME=${node}\nTIKS_CONNECTOR_TOKEN=${token}\n${fallbackUrl ? `PORTAL_FALLBACK_URL=${fallbackUrl}\n` : ''}TIKS_NODE_CONFIG\nset -o history` : ''
    },
    {
      title: 'Create the systemd service',
      description: 'Create the systemd service directly with this command.',
      command: "cat > /etc/systemd/system/portal-tiks-connector.service <<'TIKS_NODE_SERVICE'\n[Unit]\nDescription=Tiks\nAfter=network-online.target\nWants=network-online.target\n\n[Service]\nType=simple\nUser=root\nEnvironmentFile=/etc/portal-tiks-connector.env\nExecStart=/usr/local/sbin/portal-tiks-connector\nRestart=always\nRestartSec=10\n\n[Install]\nWantedBy=multi-user.target\nTIKS_NODE_SERVICE"
    },
    {
      title: 'Start and verify',
      description: 'After starting, this node should show Connected above. If it does not, use the log command below. Repeat with a separate key on every node that may host Self-service containers.',
      command: 'systemctl daemon-reload\nsystemctl enable --now portal-tiks-connector\nsystemctl status portal-tiks-connector --no-pager',
      template: 'journalctl -u portal-tiks-connector -n 50 --no-pager'
    }
  ];
}

function TiksNodeTutorial({ clusterId, node, token, latestHelperSha256 = '', latestConnectorSha256 = '', fallbackUrl = '' }) {
  const [step, setStep] = useState(0);
  const [copied, setCopied] = useState('');
  const steps = tiksNodeSteps({ clusterId, node, token, latestHelperSha256, latestConnectorSha256, fallbackUrl });
  const copy = async (value) => {
    try { await navigator.clipboard.writeText(value); setCopied('Copied'); }
    catch { setCopied('Copy failed; select and copy the text manually.'); }
  };
  const current = steps[step];
  return <section className="tiks-tutorial span-full" aria-label="Tik installation tutorial">
    <header><div><strong>Installation on {node}</strong><p>Step {step + 1} of {steps.length} · One Tik per Proxmox node</p></div>
      <nav aria-label="Installation steps">{steps.map((item, index) => <button key={item.title} type="button" className={index === step ? 'active' : ''} aria-current={index === step ? 'step' : undefined} aria-label={`Step ${index + 1}: ${item.title}`} onClick={() => { setStep(index); setCopied(''); }}>{index + 1}</button>)}</nav>
    </header>
    <h3>{current.title}</h3><p>{current.description}</p>
    {current.command ? <div className="tiks-tutorial-code"><pre>{current.command}</pre></div> : null}
    {current.template ? <div className="tiks-tutorial-code"><pre>{current.template}</pre></div> : null}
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

// 1.5.121: shows whether a Tik reaches UPC over its domain or over an IP address (fallback)
export function TiksRouteFlag({ route }) {
  if (!route || !route.kind) return null;
  const ip = route.kind === 'ip';
  return <span className={`tiks-route-flag ${ip ? 'ip' : 'domain'}`} title={ip ? 'This Tik reaches UPC over an IP address, for example the fallback address in the local network.' : 'This Tik reaches UPC over its domain.'}>
    {ip ? 'Via IP' : 'Via domain'}{route.host ? <code>{route.host}</code> : null}
  </span>;
}

function TiksConnectorUpdateBox({ clusterId, fallbackUrl = '' }) {
  const [data, setData] = useState(null);
  const [busyNode, setBusyNode] = useState('');
  const [message, setMessage] = useState('');

  const load = async () => {
    try {
      const response = await adminApi.getTiksConnectorStatuses(clusterId);
      setData(response.data || null);
    } catch (_) {
      setData(null);
    }
  };

  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      try {
        const response = await adminApi.getTiksConnectorStatuses(clusterId);
        if (alive) setData(response.data || null);
      } catch (_) { if (alive) setData(null); }
    };
    refresh();
    const timer = setInterval(refresh, 10000);
    return () => { alive = false; clearInterval(timer); };
  }, [clusterId]);

  const bootstrapCommand = (item) => {
    const helperHash = String(data?.latest?.helperSha256 || '').toLowerCase();
    const connectorHash = String(data?.latest?.connectorSha256 || '').toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(helperHash) || !/^[a-f0-9]{64}$/.test(connectorHash)) return '';
    // 1.5.151: a Tik on the fallback address (Via IP) loads the files over that address, because the
    // domain does not answer from the node. Plain http only there (private IP), the SHA-256 check stays.
    const base = (item?.route?.kind === 'ip' && fallbackUrl) ? fallbackUrl.replace(/\/+$/, '') : window.location.origin;
    const curl = base.startsWith('https://') ? "curl -fLsS --proto '=https' --proto-redir '=https' --tlsv1.2" : 'curl -fsS';
    // 1.5.106: nodes installed before keep the buddy file and service names; the command finds them.
    return `n=tiks; [ -e /usr/local/sbin/portal-tiks-connector ] || n=buddy
`
      + `${curl} -o /root/tiks-pct-exec.py ${base}/api/tiks-connector/download/tiks-pct-exec.py && \
`
      + `${curl} -o /root/tiks-node-connector.py ${base}/api/tiks-connector/download/tiks-node-connector.py && \
`
      + `echo '${helperHash}  /root/tiks-pct-exec.py' | sha256sum -c - && \
`
      + `echo '${connectorHash}  /root/tiks-node-connector.py' | sha256sum -c - && \
`
      + `install -o root -g root -m 0755 /root/tiks-pct-exec.py /usr/local/sbin/portal-$n-exec && \
`
      + `install -o root -g root -m 0755 /root/tiks-node-connector.py /usr/local/sbin/portal-$n-connector && \
`
      + `systemctl restart portal-$n-connector && sleep 3 && systemctl status portal-$n-connector --no-pager`;
  };

  const copyBootstrap = async (item) => {
    const node = item.node;
    const command = bootstrapCommand(item);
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
      for (const item of targets) await adminApi.updateTiksConnector(clusterId, item.node);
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
      await adminApi.updateTiksConnector(clusterId, node);
      setMessage(`Update queued for ${node}.`);
      await load();
    } catch (err) { setMessage(getErrorMessage(err, `Could not update ${node}.`)); }
    finally { setBusyNode(''); }
  };

  const rows = data?.nodes || [];
  const latestVersion = displayVersion(data?.latest?.connectorVersion, '—');
  const updateableCount = rows.filter(item => item.connected && item.selfUpdateSupported && (item.connectorVersion !== item.latestConnectorVersion || item.helperVersion !== item.latestHelperVersion)).length;
  return <section className="tiks-update-box span-full" aria-label="Tik updates">
    <div className="tiks-update-head">
      <div><strong>Tik updates</strong><p>Track the version on every registered Proxmox node and update the Tiks over their existing outbound connection.</p></div>
      <div className="tiks-update-actions"><span className="tiks-version-pill">Latest {latestVersion}</span><button type="button" className="btn-secondary" disabled={!updateableCount || busyNode === '*'} onClick={updateAll}>{busyNode === '*' ? 'Queueing…' : `Update all${updateableCount ? ` (${updateableCount})` : ''}`}</button></div>
    </div>
    {!rows.length ? <p className="tiks-update-empty">No registered Tiks found yet.</p> : <div className="tiks-update-list">
      {rows.map(item => {
        const current = displayVersion(item.connectorVersion);
        const helper = displayVersion(item.helperVersion);
        const upToDate = current === item.latestConnectorVersion && helper === item.latestHelperVersion;
        const state = item.update?.status;
        return <div className="tiks-update-row" key={item.node}>
          <div className={`tiks-update-dot ${item.connected ? 'online' : 'offline'}`} aria-hidden="true" />
          <div className="tiks-update-node"><strong>{item.node}</strong><span>{item.connected ? 'Connected' : 'Offline'}</span>{item.connected ? <TiksRouteFlag route={item.route} /> : null}{item.connected && item.tasksSupported ? <span className={`tiks-managed-flag ${item.allowManaged ? 'on' : ''}`}>{item.allowManaged ? 'Tasks in portal-managed containers' : 'Tasks only in self-service containers'}</span> : null}</div>
          <div className="tiks-update-version"><span>Tik</span><strong>{current}</strong></div>
          <div className="tiks-update-version"><span>Helper</span><strong>{helper}</strong></div>
          <div className={`tiks-update-state ${upToDate ? 'ok' : 'warn'}`}><strong>{state === 'queued' || state === 'claimed' ? 'Updating…' : state === 'failed' ? 'Update failed' : upToDate ? 'Up to date' : item.selfUpdateSupported ? 'Update available' : 'Manual bootstrap required'}</strong>{item.update?.message ? <span>{item.update.message}</span> : !item.selfUpdateSupported && !upToDate ? <span>Upgrade once to 1.0.4; future Tik updates can then run from the Portal.</span> : null}</div>
          <div className="tiks-update-buttons">
            {item.selfUpdateSupported ? <button type="button" className="btn-secondary" disabled={!item.connected || upToDate || busyNode === item.node || state === 'queued' || state === 'claimed'} onClick={() => updateNode(item.node)}>{busyNode === item.node || state === 'queued' || state === 'claimed' ? 'Updating…' : 'Update'}</button> : null}
            {!upToDate && (!item.selfUpdateSupported || state === 'failed') ? <button type="button" className="btn-secondary" onClick={() => copyBootstrap(item)} title="Copy the manual update command for this node">{item.selfUpdateSupported ? 'Copy manual update' : 'Copy bootstrap'}</button> : null}
          </div>
        </div>;
      })}
    </div>}
    {message ? <p role="status" className="tiks-update-message">{message}</p> : null}
    <TiksManagedTasks onMessage={setMessage} />
  </section>;
}

// 1.4.66 / agent 1.3.0: scheduled tasks in admin-assigned containers. The node
// opts in itself; a tag alone is not enough because the Portal's API token can set tags.
export const MANAGED_ENABLE_COMMAND = "f=/etc/portal-tiks-connector.env; s=portal-tiks-connector; p=TIKS\n[ -f $f ] || { f=/etc/portal-buddy-connector.env; s=portal-buddy-connector; p=BUDDY; }\ngrep -q \"^${p}_ALLOW_MANAGED=\" $f \\\n  && sed -i \"s/^${p}_ALLOW_MANAGED=.*/${p}_ALLOW_MANAGED=1/\" $f \\\n  || echo \"${p}_ALLOW_MANAGED=1\" >> $f\nsystemctl restart $s";
export const MANAGED_TAG_COMMAND = "VMID=105\nt=$(pct config $VMID | sed -n 's/^tags: //p')\npct set $VMID --tags \"${t:+$t;}portal-managed\"";

function TiksManagedTasks({ onMessage }) {
  const [open, setOpen] = useState(false);
  const copy = async (value, label) => {
    try { await navigator.clipboard.writeText(value); onMessage(`${label} copied.`); }
    catch (_) { onMessage('Could not copy. Select the command and copy it manually.'); }
  };
  return <div className="tiks-managed">
    <div className="tiks-managed-head">
      <div>
        <strong>Tasks in admin-assigned containers</strong>
        <p>Containers the Portal cannot reach run their scheduled tasks through the Tik on their node (Tik 1.3.0 or newer). Self-service containers work right away. Admin-assigned containers need the tag portal-managed and the node must allow it once. That switch lives on the node because the Portal can change tags itself.</p>
      </div>
      <button type="button" className="btn-secondary" onClick={() => setOpen((value) => !value)}>{open ? 'Hide setup guide' : 'Setup guide'}</button>
    </div>
    {open ? <>
    <div className="tiks-managed-step">
      <span>1. Allow it on the node (as root on the Proxmox host)</span>
      <div className="tiks-tutorial-code"><pre>{MANAGED_ENABLE_COMMAND}</pre></div>
    </div>
    <div className="tiks-managed-step">
      <span>2. Tag the container (change VMID, or add the tag in the Proxmox UI)</span>
      <div className="tiks-tutorial-code"><pre>{MANAGED_TAG_COMMAND}</pre></div>
    </div>
    </> : null}
  </div>;
}

// 1.5.114: second address of UPC for the Tiks (normally its IP in the local network). Same for every cluster.
function useTiksFallback() {
  const [state, setState] = useState({ saved: '', draft: '', enabled: true, loaded: false });
  useEffect(() => {
    let alive = true;
    adminApi.getTiksFallback().then((response) => {
      if (!alive) return;
      const url = response.data?.url || '';
      setState({ saved: url, draft: url, enabled: response.data?.enabled !== false, loaded: true });
    }).catch(() => { if (alive) setState((current) => ({ ...current, loaded: true })); });
    return () => { alive = false; };
  }, []);
  return [state, setState];
}

function TiksFallbackField({ fallback, setFallback }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const host = window.location.hostname;
  const suggestion = /^(\d{1,3}\.){3}\d{1,3}$/.test(host) ? window.location.origin : '';
  const save = async (value) => {
    setBusy(true); setMessage(null);
    try {
      const response = await adminApi.setTiksFallback(value);
      const url = response.data?.url || '';
      setFallback((current) => ({ ...current, saved: url, draft: url }));
      setMessage({ tone: 'ok', text: url ? 'Saved. The Tiks get the address with their next contact (Tik 1.7.1 or newer).' : 'Removed. The Tiks forget the address with their next contact.' });
      return true;
    } catch (err) { setMessage({ tone: 'error', text: getErrorMessage(err, 'The address could not be saved.') }); return false; }
    finally { setBusy(false); }
  };
  // 1.5.157: Save floats next to the Orion button once the address changed (FloatingSave)
  useFloatingSave({ value: fallback.draft, ready: fallback.loaded && fallback.enabled, onSave: () => save(fallback.draft), onReset: (draft) => setFallback((current) => ({ ...current, draft })) });
  if (!fallback.loaded) return null;
  return <div className="tiks-fallback span-full">
    <div className="tiks-fallback-text">
      <strong>Fallback address</strong><span className="tiks-fallback-scope">Same for all clusters</span>
      <p>Tiks always connect to the portal URL. When it cannot be reached (DNS, tunnel or reverse proxy down) they try this address, usually the IP of UPC in the local network, and switch back to the URL every 5 minutes. http only works with a private IP address; the node key travels with every request, so use it only in a network you trust.</p>
      {!fallback.enabled ? <p className="tiks-fallback-off">Switched off with TIKS_IP_FALLBACK=0.</p> : null}
    </div>
    <label className="tiks-fallback-input"><span>Address of UPC in the local network</span>
      <input value={fallback.draft} onChange={(event) => setFallback((current) => ({ ...current, draft: event.target.value }))} placeholder={suggestion || 'http://192.168.1.20:3000'} spellCheck={false} autoComplete="off" disabled={!fallback.enabled} />
    </label>
    <div className="tiks-fallback-actions">
      {suggestion && !fallback.draft ? <button type="button" className="btn-secondary" disabled={busy || !fallback.enabled} onClick={() => setFallback((current) => ({ ...current, draft: suggestion }))}>Use {suggestion}</button> : null}
      {fallback.saved ? <button type="button" className="btn-secondary" disabled={busy || !fallback.enabled} onClick={() => save('')}>Remove</button> : null}
    </div>
    {message ? <p role="status" className={`tiks-fallback-message ${message.tone === 'error' ? 'is-error' : ''}`}>{message.text}</p> : null}
  </div>;
}

// 1.5.115: portal address for the Tiks (agent 1.8.0). After a change of the domain the Tiks move to it by themselves.
function TiksPortalUrlField() {
  const [state, setState] = useState({ saved: '', draft: '', enabled: true, loaded: false });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  useEffect(() => {
    let alive = true;
    adminApi.getTiksPortalUrl().then((response) => {
      if (!alive) return;
      const url = response.data?.url || '';
      setState({ saved: url, draft: url, enabled: response.data?.enabled !== false, loaded: true });
    }).catch(() => { if (alive) setState((current) => ({ ...current, loaded: true })); });
    return () => { alive = false; };
  }, []);
  const suggestion = window.location.protocol === 'https:' ? window.location.origin : '';
  const save = async (value) => {
    setBusy(true); setMessage(null);
    try {
      const response = await adminApi.setTiksPortalUrl(value);
      const url = response.data?.url || '';
      setState((current) => ({ ...current, saved: url, draft: url }));
      setMessage({ tone: 'ok', text: url ? 'Saved. Tiks 1.8.0 or newer check the address with their next contact and switch to it once it answers.' : 'Removed. The Tiks keep the address they use now.' });
      return true;
    } catch (err) { setMessage({ tone: 'error', text: getErrorMessage(err, 'The address could not be saved.') }); return false; }
    finally { setBusy(false); }
  };
  // 1.5.157: Save floats next to the Orion button once the address changed (FloatingSave)
  useFloatingSave({ value: state.draft, ready: state.loaded && state.enabled, onSave: () => save(state.draft), onReset: (draft) => setState((current) => ({ ...current, draft })) });
  if (!state.loaded) return null;
  return <div className="tiks-fallback span-full">
    <div className="tiks-fallback-text">
      <strong>Portal address</strong><span className="tiks-fallback-scope">Same for all clusters</span>
      <p>Moving UPC to a new domain? Save the new address here while the old one still works. Every Tik checks that the new address answers, switches to it and keeps it after a restart. Only https; the Tiks never take it over the fallback address.</p>
      {!state.enabled ? <p className="tiks-fallback-off">Switched off with TIKS_URL_UPDATE=0.</p> : null}
    </div>
    <label className="tiks-fallback-input"><span>Address of UPC for the Tiks</span>
      <input value={state.draft} onChange={(event) => setState((current) => ({ ...current, draft: event.target.value }))} placeholder={suggestion || 'https://upc.example.com'} spellCheck={false} autoComplete="off" disabled={!state.enabled} />
    </label>
    <div className="tiks-fallback-actions">
      {suggestion && !state.draft ? <button type="button" className="btn-secondary" disabled={busy || !state.enabled} onClick={() => setState((current) => ({ ...current, draft: suggestion }))}>Use {suggestion}</button> : null}
      {state.saved ? <button type="button" className="btn-secondary" disabled={busy || !state.enabled} onClick={() => save('')}>Remove</button> : null}
    </div>
    {message ? <p role="status" className={`tiks-fallback-message ${message.tone === 'error' ? 'is-error' : ''}`}>{message.text}</p> : null}
  </div>;
}

export default function TiksConnectorSettings({ clusterId, nodes = [] }) {
  const [fallback, setFallback] = useTiksFallback();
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
    const refresh = () => adminApi.getTiksConnectorStatus(clusterId, selectedNode)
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
      const response = await adminApi.issueTiksConnectorKey(clusterId, selectedNode);
      setToken({ node: selectedNode, value: response.data.token });
      setGuide(true);
      setStatus({ registered: true, connected: false, _node: selectedNode });
    } catch (err) { setError(getErrorMessage(err, 'Could not create the Tik key.')); }
    finally { setBusy(false); }
  };

  const guideOpen = guide ?? (!!visibleToken || (!!selectedStatus && !selectedStatus.connected));
  return <SectionCard title="Tiks" subtitle="Small helpers on the Proxmox nodes for work on the nodes and inside containers.">
    {/* 1.5.55: when Tiks are needed (explain exactly what for and when to install) */}
    <div className="tiks-explain">
      <p><strong>Without Tiks</strong> everything that goes through the Proxmox API works: create, start, stop and delete containers, the console, backups and statistics.</p>
      <p><strong>With Tiks</strong> UPC can also install updates on the nodes (Updates), show the full cluster health and work inside containers it cannot reach directly over the network: App Store installations, tasks and scripts, SSH keys and the file manager.</p>
      <p><strong>Install Tiks</strong> on every node when you want to update the nodes from UPC, and when this cluster is at another site or behind NAT and you use Self-service, the App Store or the file manager. Self-service does not have to be on for this. A Tik connects itself to UPC, outbound over HTTPS; no port has to be opened and no SSH access to the node is needed.</p>
    </div>
    <div className="clean-form-grid compact">
      <label><span>Proxmox node (cluster ID: {clusterId})</span><PortalSelect value={selectedNode} onChange={event => setNode(event.target.value)} disabled={!nodeNames.length}>
        {!nodeNames.length ? <option value="">No nodes available</option> : null}
        {nodeNames.map(name => <option value={name} key={name}>{name}</option>)}
      </PortalSelect></label>
      <button type="button" className="btn-secondary tiks-refresh-nodes" onClick={refreshNodes} disabled={refreshing}>{refreshing ? 'Loading…' : 'Refresh nodes'}</button>
      {nodeError ? <p role="alert" className="span-full">{nodeError}</p> : null}
      {!selectedNode ? <p className="span-full">Check the Proxmox cluster connection, then refresh the node list.</p> : null}
      {selectedNode ? <div className="cluster-api-test-row span-full"><div><strong>{checking ? 'Checking…' : selectedStatus?.connected ? 'Connected' : selectedStatus?.registered ? 'Key created; waiting for the Tik' : selectedStatus ? 'Not configured' : 'Status unavailable'}</strong><span>Each Proxmox node has its own key. Install the Tik on {selectedNode}.</span>{selectedStatus?.connected ? <TiksRouteFlag route={selectedStatus.route} /> : null}</div>
        <div className="tiks-node-actions">
          <button type="button" className="btn-secondary" onClick={() => setGuide(!guideOpen)}>{guideOpen ? 'Hide setup guide' : 'Setup guide'}</button>
          <button type="button" className="btn-secondary" onClick={issue} disabled={busy || checking || !selectedStatus}>{busy ? 'Generating…' : selectedStatus?.registered ? 'Rotate node key' : 'Create node key'}</button>
        </div>
      </div>
      : null}
      {visibleToken ? <label className="span-full"><span>Key for {selectedNode} — copy now; shown only once</span><input readOnly value={visibleToken} onFocus={event => event.target.select()} autoComplete="off" /></label> : null}
      {error ? <p role="alert" className="span-full">{error}</p> : null}
      {selectedNode && guideOpen ? <TiksNodeTutorial key={selectedNode} clusterId={clusterId} node={selectedNode} token={visibleToken} latestHelperSha256={selectedStatus?.latestHelperSha256} latestConnectorSha256={selectedStatus?.latestConnectorSha256} fallbackUrl={fallback.saved} /> : null}
      <TiksConnectorUpdateBox clusterId={clusterId} fallbackUrl={fallback.saved} />
      <TiksPortalUrlField />
      <TiksFallbackField fallback={fallback} setFallback={setFallback} />
    </div>
  </SectionCard>;
}
