import useUrlTab from '../hooks/useUrlTab'; // 1.5.158
import React, { useEffect, useMemo, useState } from 'react';
import PillTabs from './PillTabs';
import { adminApi, getErrorMessage } from '../services/api';
import { EmptyState, InlineNotice, SectionCard } from './UiBits';
import PortalSelect from './PortalSelect';
import { useAuth } from '../context/AuthContext';
import { useSearchParams } from 'react-router-dom'; // 1.5.149
import { useFloatingSave, shakeFloatingSave } from './FloatingSave';
import { sortClusters } from '../utils/clusterOrder'; // 1.5.161

const emptyForm = {
  vmidMin: '',
  vmidMax: '',
  ipStart: '',
  ipEnd: '',
  ipPrefix: '24',
  gateway: '',
  bridge: 'vmbr0',
  storage: 'local',
  templateStorage: 'local',
  allowedTemplates: [],
  maxCores: '2',
  maxMemoryMb: '2048',
  maxDiskGb: '20',
  rdpGatewayHost: '',
  rdpGatewayPort: '4822',
  rdpGatewayFingerprint: ''
};


// 1.4.76: step-by-step setup of the remote desktop gateway (same style as the node agent guide).
const RDP_GATEWAY_COMPOSE = `services:
  certgen:
    image: alpine:3.20
    # One line on purpose: in a folded YAML block, more-indented lines keep
    # their line breaks and split the shell command (exit 127).
    command: ["sh", "-c", "apk add --no-cache openssl >/dev/null && if [ ! -f /certs/cert.pem ]; then openssl req -x509 -newkey rsa:3072 -sha256 -days 3650 -nodes -subj /CN=hosting-portal-rdp-gateway -keyout /certs/key.pem -out /certs/cert.pem; fi && chown 1000:1000 /certs/key.pem /certs/cert.pem && chmod 600 /certs/key.pem && openssl x509 -in /certs/cert.pem -noout -fingerprint -sha256"]
    volumes:
      - ./certs:/certs
    restart: "no"

  guacd:
    image: guacamole/guacd:1.5.5
    container_name: hosting-portal-rdp-gateway
    depends_on:
      certgen:
        condition: service_completed_successfully
    command: ["/bin/sh", "-c", "/opt/guacamole/sbin/guacd -b 0.0.0.0 -L info -f -C /certs/cert.pem -K /certs/key.pem"]
    volumes:
      - ./certs:/certs:ro
    ports:
      - "4822:4822"
    restart: unless-stopped`;

// 1.4.128: shared with the Self-service desktop app.
export function rdpGatewaySteps(clusterName) {
  return [
    {
      title: 'Start the gateway at the cluster site',
      description: 'Run this as root on any Docker host at the cluster site that can reach the VM network on port 3389 (a small VM or LXC with Docker is enough). It creates the folder, writes the compose file, starts guacd with a self-signed certificate and prints its SHA-256 fingerprint.',
      command: `mkdir -p /opt/rdp-gateway && cd /opt/rdp-gateway\ncat > docker-compose.yml <<'RDP_GATEWAY'\n${RDP_GATEWAY_COMPOSE}\nRDP_GATEWAY\ndocker compose up -d\ndocker compose logs certgen | grep -i fingerprint`,
      note: 'Copy the fingerprint from the last line (sha256 Fingerprint=…). You enter it in step 3.'
    },
    {
      title: 'Make port 4822 reachable for the portal only',
      description: 'guacd has no login of its own, so port 4822 must only be reachable from the portal. Choose one way. Option A: forward TCP 4822 on the router of that site to the gateway host and allow only the public IP of the portal host (replace PORTAL_IP). Docker bypasses ufw, therefore the rule goes into the DOCKER-USER chain.',
      command: 'iptables -I DOCKER-USER -p tcp --dport 4822 ! -s PORTAL_IP -j DROP\napt install -y iptables-persistent && netfilter-persistent save',
      note: 'Option B: publish it through Pangolin as a raw TCP resource on port 4822 (target: IP of the gateway host, port 4822, through the site of this cluster) and allow inbound TCP 4822 in the firewall of the Pangolin server. Then the gateway host is the Pangolin domain.'
    },
    {
      title: 'Enter it here and test',
      description: `Enter the public name or IP of the site (or the Pangolin domain) as gateway host, port 4822 and the fingerprint from step 1. Click "Test connection"; if the certificate is not trusted yet, "Use this fingerprint" takes it over. Then save the self-service settings${clusterName ? ` for ${clusterName}` : ''}.`,
      note: 'Afterwards the console of a Windows VM on this cluster detects RDP through the gateway and opens remote desktop. Leave the host empty to use the local guacd of the portal again.'
    }
  ];
}

function RdpGatewayTutorial({ clusterName }) {
  const [step, setStep] = useState(0);
  const [copied, setCopied] = useState('');
  const steps = rdpGatewaySteps(clusterName);
  const copy = async (value) => {
    try { await navigator.clipboard.writeText(value); setCopied('Copied'); }
    catch (_) { setCopied('Copy failed; select and copy the text manually.'); }
  };
  const current = steps[step];
  return (
    <section className="tiks-tutorial rdp-gateway-tutorial" aria-label="Remote desktop gateway setup guide">
      <header>
        <div><strong>Gateway setup</strong><p>Step {step + 1} of {steps.length} · one gateway per cluster site</p></div>
        <nav aria-label="Setup steps">{steps.map((item, index) => <button key={item.title} type="button" className={index === step ? 'active' : ''} aria-current={index === step ? 'step' : undefined} aria-label={`Step ${index + 1}: ${item.title}`} onClick={() => { setStep(index); setCopied(''); }}>{index + 1}</button>)}</nav>
      </header>
      <h3>{current.title}</h3>
      <p>{current.description}</p>
      {current.command ? <div className="tiks-tutorial-code"><pre>{current.command}</pre></div> : null}
      {current.note ? <p>{current.note}</p> : null}
      {copied ? <p role="status">{copied}</p> : null}
      <footer>
        <button className="btn-secondary" type="button" disabled={!step} onClick={() => { setStep((value) => value - 1); setCopied(''); }}>Back</button>
        {step < steps.length - 1 ? <button className="btn-primary" type="button" onClick={() => { setStep((value) => value + 1); setCopied(''); }}>Next step</button> : null}
      </footer>
    </section>
  );
}

// 1.5.147: personal = "Only for me" in UPC (1.5.148: own menu item Self-Service again): card "Containers", VMID range and IP pool optional, no firewall isolation
export default function SelfServiceSettings({ clusters = [], personal = false }) {
  // 1.5.148: the chapters are tabs (like the Pangolin page); 1.5.156: in every edition
  const { user } = useAuth();
  const [, setSearchParams] = useSearchParams(); // 1.5.149: hint without self-service clusters leads to Clusters
  const tabsOn = true;
  // 1.5.156: without UPC firewall rules ("Only for me", PERSONAL_FIREWALL off) Sys.Audit is not needed
  const firewallRules = !personal || user?.personalFirewall === true;
  const [tab, setTab] = useUrlTab('network', ['network', 'storage', 'rdp', ...(personal ? [] : ['firewall'])]);
  const tabs = [
    { key: 'network', label: 'Network & IDs' },
    { key: 'storage', label: 'Storage & limits' },
    { key: 'rdp', label: 'Remote desktop gateway' },
    ...(personal ? [] : [{ key: 'firewall', label: 'Firewall isolation' }])
  ];
  const show = (key) => !tabsOn || tab === key;
  const [gatewayGuide, setGatewayGuide] = useState(null); // null = automatic (open while no gateway is set)
  const enabledClusters = useMemo(
    () => sortClusters(clusters.filter((cluster) => Number(cluster.allow_provisioning ?? cluster.allowProvisioning ?? 0) === 1)), // 1.5.161: alphabetical
    [clusters]
  );
  const [clusterId, setClusterId] = useState(String(enabledClusters[0]?.id || ''));
  const [repairing, setRepairing] = useState(false);
  const [repairResult, setRepairResult] = useState(null);
  const repairFirewall = async () => {
    setRepairing(true);
    setError('');
    try {
      const response = await adminApi.repairSelfServiceFirewall();
      setRepairResult(response.data);
      setNotice(`Firewall rules re-applied for ${response.data.repaired} of ${response.data.total} containers.`);
    } catch (err) {
      setError(getErrorMessage(err, 'The firewall rules could not be re-applied.'));
    } finally {
      setRepairing(false);
    }
  };
  const [form, setForm] = useState(emptyForm);
  const [storages, setStorages] = useState([]);
  const [caps, setCaps] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loadedFor, setLoadedFor] = useState(''); // 1.5.157: cluster whose settings are in the form
  const [gatewayTest, setGatewayTest] = useState(null); // { busy, result, fingerprint, error }
  const testGateway = async () => {
    setGatewayTest({ busy: true });
    try {
      const response = await adminApi.testRdpGateway(clusterId, { host: form.rdpGatewayHost, port: form.rdpGatewayPort, fingerprint: form.rdpGatewayFingerprint });
      setGatewayTest({ busy: false, ...response.data });
    } catch (err) {
      setGatewayTest({ busy: false, error: getErrorMessage(err, 'The gateway could not be tested.') });
    }
  };

  useEffect(() => {
    const stillAvailable = enabledClusters.some((cluster) => String(cluster.id) === String(clusterId));
    if (!stillAvailable) setClusterId(String(enabledClusters[0]?.id || ''));
  }, [enabledClusters, clusterId]);

  useEffect(() => {
    if (!clusterId) {
      setForm(emptyForm);
      setStorages([]);

      setCaps(null);
      return;
    }

    let active = true;
    setLoading(true);
    setError('');
    setNotice('');

    Promise.all([
      adminApi.getClusterProvisioning(clusterId),
      adminApi.getClusterCapabilities(clusterId).catch(() => ({ data: { capabilities: null } })),
      adminApi.getClusterStorages(clusterId, 'rootdir').catch(() => ({ data: { storages: [] } }))
    ]).then(([provisioningRes, capsRes, storageRes]) => {
      if (!active) return;
      const p = provisioningRes.data?.provisioning || {};
      setForm({
        vmidMin: p.vmidMin ?? '',
        vmidMax: p.vmidMax ?? '',
        ipStart: p.ipStart || '',
        ipEnd: p.ipEnd || '',
        ipPrefix: String(p.ipPrefix ?? 24),
        gateway: p.gateway || '',
        bridge: p.bridge || 'vmbr0',
        storage: p.storage || 'local',
        templateStorage: p.templateStorage || 'local',
        allowedTemplates: Array.isArray(p.allowedTemplates) ? p.allowedTemplates : [],
        maxCores: String(p.maxCores ?? 2),
        maxMemoryMb: String(p.maxMemoryMb ?? 2048),
        maxDiskGb: String(p.maxDiskGb ?? 20),
        rdpGatewayHost: p.rdpGatewayHost || '',
        rdpGatewayPort: String(p.rdpGatewayPort ?? 4822),
        rdpGatewayFingerprint: p.rdpGatewayFingerprint || ''
      });
      setGatewayTest(null);
      setLoadedFor(String(clusterId));
      setCaps(capsRes.data?.capabilities || null);
      setStorages(storageRes.data?.storages || []);
    }).catch((err) => {
      if (active) setError(getErrorMessage(err, 'Self-service configuration could not be loaded.'));
    }).finally(() => {
      if (active) setLoading(false);
    });

    return () => { active = false; };
  }, [clusterId]);

  const selectedCluster = useMemo(() => enabledClusters.find((item) => String(item.id) === String(clusterId)), [enabledClusters, clusterId]);
  const setField = (field, value) => setForm((current) => ({ ...current, [field]: value }));

  const save = async (event) => {
    event?.preventDefault?.();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await adminApi.updateClusterProvisioning(clusterId, { ...form, rdpGatewayTls: true });
      setNotice(personal ? 'Container settings saved.' : 'Self-service configuration saved.');
      return true;
    } catch (err) {
      setError(getErrorMessage(err, 'Self-service configuration could not be saved.'));
      return false;
    } finally {
      setSaving(false);
    }
  };
  // 1.5.157: Save floats next to the Orion button once something changed (FloatingSave); another cluster only after saving or discarding
  const floating = useFloatingSave({ value: form, ready: !!clusterId && !loading && loadedFor === String(clusterId), onSave: save, onReset: setForm });
  const chooseCluster = (next) => { if (floating.dirty) { shakeFloatingSave(); return; } setClusterId(next); };

  return (
    <div ref={floating.ref} className="settings-layout-clean">
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

      <SectionCard title={personal ? 'Containers' : 'Cluster'} subtitle={personal ? 'Settings for new containers and apps, per cluster. Only clusters with self-service enabled appear here.' : 'Self-service is configured per cluster. Only clusters with self-service enabled appear here.'} className="self-service-cluster-card">
        <div className="clean-form-grid compact">
          <label>
            <span>Cluster</span>
            <PortalSelect value={clusterId} onChange={(event) => chooseCluster(event.target.value)}>
              <option value="">Select cluster</option>
              {enabledClusters.map((cluster) => <option key={cluster.id} value={cluster.id}>{cluster.name}</option>)}
            </PortalSelect>
          </label>
        </div>

        {!enabledClusters.length ? <EmptyState title="No self-service clusters" text="Enable self-service in the cluster settings first. Only enabled clusters appear here." action={<button type="button" className="btn-primary" onClick={() => setSearchParams({ tab: 'clusters' })}>Open clusters</button>} /> : null}
        {clusterId && caps && !caps.canProvision ? <InlineNotice tone="danger">The API token for {selectedCluster?.name || 'this cluster'} is missing the provisioning permissions required for self-service.</InlineNotice> : null}
        {clusterId && caps?.canProvision && !caps?.canManageFirewall ? <InlineNotice tone="danger">{firewallRules ? 'VM.Config.Network is missing. The required network isolation cannot be created safely.' : 'VM.Config.Network is missing. Proxmox needs it to give new containers their network card.'}</InlineNotice> : null}
        {clusterId && firewallRules && caps?.canProvision && caps?.canManageFirewall && !caps?.canVerifyFirewall ? <InlineNotice tone="danger">Sys.Audit is missing. The datacenter firewall status cannot be verified safely.</InlineNotice> : null}
        {clusterId && loading ? <div className="page-state-clean">Loading cluster configuration…</div> : null}
      </SectionCard>

      {tabsOn && clusterId && !loading ? (
        <PillTabs className="self-service-tabs" label="Self-Service" tabs={tabs.map((item) => ({ key: item.key, label: item.label }))} active={tab} onChange={setTab} />
      ) : null}

      {clusterId && !loading && (show('network') || show('storage') || show('rdp')) ? (
        <form className="self-service-page-form" onSubmit={floating.save}>
          {personal || !show('network') ? null : <InlineNotice tone="info">Which templates users may deploy is managed on the Templates page (Infrastructure → Templates). Enabled templates there are offered in Self-service.</InlineNotice>}
          {show('network') ? <SectionCard title={tabsOn ? "" : "Network & IDs"} subtitle={personal ? 'Optional. Without a VMID range UPC takes the next free ID (or the CT ID you enter). Without an IP pool you enter a static IP or use DHCP when creating a container. Apps need the IP pool.' : 'VMID range and IP pool used for new containers.'}>
            <div className="clean-form-grid compact two-up self-service-form">
              <label><span>VMID from</span><input type="number" min="100" value={form.vmidMin} onChange={(event) => setField('vmidMin', event.target.value)} /></label>
              <label><span>VMID to</span><input type="number" min="100" value={form.vmidMax} onChange={(event) => setField('vmidMax', event.target.value)} /></label>
              <label><span>IP from</span><input value={form.ipStart} onChange={(event) => setField('ipStart', event.target.value)} placeholder="10.0.10.100" /></label>
              <label><span>IP to</span><input value={form.ipEnd} onChange={(event) => setField('ipEnd', event.target.value)} placeholder="10.0.10.150" /></label>
              <label><span>Prefix (CIDR)</span><input type="number" min="8" max="32" value={form.ipPrefix} onChange={(event) => setField('ipPrefix', event.target.value)} /></label>
              <label><span>Gateway</span><input value={form.gateway} onChange={(event) => setField('gateway', event.target.value)} /></label>
              <label><span>Bridge</span><input value={form.bridge} onChange={(event) => setField('bridge', event.target.value)} /></label>
            </div>
          </SectionCard> : null}

          {show('storage') ? <SectionCard title={tabsOn ? "" : "Storage & limits"} subtitle="Where containers are created and the maximum resources a user can choose.">
            <div className="clean-form-grid compact two-up self-service-form">
              <label>
                <span>Disk storage</span>
                <PortalSelect value={form.storage} onChange={(event) => setField('storage', event.target.value)}>
                  {form.storage && !storages.some((storage) => storage.storage === form.storage) ? <option value={form.storage}>{form.storage}</option> : null}
                  {storages.length ? storages.map((storage) => <option key={storage.storage} value={storage.storage}>{storage.storage}{storage.type ? ` · ${storage.type}` : ''}</option>) : <option value={form.storage}>{form.storage || 'local'}</option>}
                </PortalSelect>
              </label>
              <label><span>Template storage</span><input value={form.templateStorage} onChange={(event) => setField('templateStorage', event.target.value)} /></label>
              <label><span>Maximum CPU cores</span><input type="number" min="1" value={form.maxCores} onChange={(event) => setField('maxCores', event.target.value)} /></label>
              <label><span>Maximum memory (MB)</span><input type="number" min="256" step="256" value={form.maxMemoryMb} onChange={(event) => setField('maxMemoryMb', event.target.value)} /></label>
              <label><span>Maximum disk (GB)</span><input type="number" min="4" max="128" value={form.maxDiskGb} onChange={(event) => setField('maxDiskGb', event.target.value)} /></label>
            </div>
          </SectionCard> : null}

          {/* 1.4.38: guacd at the cluster's site when the portal cannot reach the VM network. */}
          {show('rdp') ? <SectionCard className="rdp-gateway-card" title={tabsOn ? "" : "Remote desktop gateway"} subtitle="Optional. Needed when the portal host cannot reach the VM network directly (other site). Leave empty to use the local guacd of the portal.">
            {(gatewayGuide ?? !String(form.rdpGatewayHost || '').trim()) ? <RdpGatewayTutorial clusterName={selectedCluster?.name} /> : null}
            <div className="clean-form-grid compact two-up self-service-form">
              <label><span>Gateway host</span><input value={form.rdpGatewayHost} onChange={(event) => { setField('rdpGatewayHost', event.target.value); setGatewayTest(null); }} placeholder="rdp-gw.example.com" autoComplete="off" /></label>
              <label><span>Port</span><input type="number" min="1" max="65535" value={form.rdpGatewayPort} onChange={(event) => { setField('rdpGatewayPort', event.target.value); setGatewayTest(null); }} /></label>
              <label className="full-width"><span>Certificate fingerprint (SHA-256, for self-signed certificates)</span><input value={form.rdpGatewayFingerprint} onChange={(event) => { setField('rdpGatewayFingerprint', event.target.value); setGatewayTest(null); }} placeholder="AB:CD:…" autoComplete="off" spellCheck={false} /></label>
            </div>
            {gatewayTest && !gatewayTest.busy ? (
              gatewayTest.error ? <InlineNotice tone="danger">{gatewayTest.error}</InlineNotice>
                : gatewayTest.result === 'ok' ? <InlineNotice tone="success">The gateway is reachable and the certificate is trusted.</InlineNotice>
                  : gatewayTest.result === 'cert' ? (
                    <InlineNotice tone="danger">
                      The gateway answers, but its certificate is not trusted{form.rdpGatewayFingerprint ? ' (fingerprint does not match)' : ''}.
                      {gatewayTest.fingerprint ? <> Presented fingerprint: <code className="rdp-gateway-fp">{gatewayTest.fingerprint}</code></> : null}
                    </InlineNotice>
                  ) : <InlineNotice tone="danger">The gateway is not reachable. Check host, port and the firewall at the gateway site.</InlineNotice>
            ) : null}
            <div className="svc-panel-actions">
              {gatewayTest?.result === 'cert' && gatewayTest.fingerprint ? <button type="button" className="btn-secondary" onClick={() => { setField('rdpGatewayFingerprint', gatewayTest.fingerprint); setGatewayTest(null); }}>Use this fingerprint</button> : null}
              <button type="button" className="btn-secondary" onClick={() => setGatewayGuide(!(gatewayGuide ?? !String(form.rdpGatewayHost || '').trim()))}>{(gatewayGuide ?? !String(form.rdpGatewayHost || '').trim()) ? 'Hide setup guide' : 'Setup guide'}</button>
              <button type="button" className="btn-secondary" onClick={testGateway} disabled={!form.rdpGatewayHost.trim() || gatewayTest?.busy}>{gatewayTest?.busy ? 'Testing…' : 'Test connection'}</button>
            </div>
          </SectionCard> : null}


        </form>
      ) : null}

      {/* 1.3.134: rebuild outbound isolation of existing containers and apps. */}
      {personal || !show('firewall') ? null : <SectionCard
        title={tabsOn ? "" : "Firewall isolation"}
        subtitle="Every self-service container and app may only reach the public internet – no host, other guests or private networks. Re-apply the rules to all existing containers."
        className="admin-services-list-card"
        action={<button type="button" className="btn-secondary" onClick={repairFirewall} disabled={repairing}>{repairing ? 'Applying…' : 'Re-apply firewall rules'}</button>}
      >
        {repairResult ? (
          <div className="admin-service-list">
            {repairResult.results.map((item) => (
              <article key={`${item.cluster}-${item.vmid}`} className="admin-service-list-item firewall-repair-row">
                <div className="admin-service-list-identity"><div className="admin-service-list-title"><strong>{item.hostname || `CT ${item.vmid}`}</strong><span className={`status-badge ${item.ok ? 'success' : 'danger'}`}>{item.ok ? 'Isolated' : 'Error'}</span></div><span>{item.cluster} · CT {item.vmid}</span></div>
                <div className="firewall-repair-message">{item.message}</div>
              </article>
            ))}
          </div>
        ) : null}
      </SectionCard>}
    </div>
  );
}
