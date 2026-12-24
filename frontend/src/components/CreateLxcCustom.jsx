import React, { useEffect, useMemo } from 'react';
import PortalSelect from './PortalSelect';

/**
 * 1.5.146: node, CT ID, network (VLAN, IP, subnet, gateway, DNS) and container options while
 * creating a container. Only in UPC and only in "Only for me": the backend sends cluster.custom
 * just then (LXC_CUSTOM_NETWORK=0 switches it off).
 */
export const LXC_CUSTOM_TEXT = {
  en: {
    placement: 'Placement', node: 'Node', autoNode: 'Automatic', freeRam: (gb) => `${gb} GB RAM free`,
    vmid: 'CT ID', vmidHint: 'Empty = next free ID',
    network: 'Network', pool: 'Portal pool', static: 'Static IP', dhcp: 'DHCP',
    poolHint: 'The container gets the next free address from the IP range of this cluster.',
    noPoolHint: 'No IP pool is set for this cluster. You can set one under Admin › Clusters › Containers.',
    dhcpHint: 'The DHCP server of the network hands out the address. UPC shows it once the container runs.',
    ip: 'IP address', subnet: 'Subnet mask', gateway: 'Gateway', bridge: 'Bridge', vlan: 'VLAN ID', vlanHint: 'Empty = untagged',
    dns: 'DNS servers', dnsHint: 'Up to 3, separated by spaces. Empty = settings of the host',
    search: 'Search domain', mtu: 'MTU', mtuHint: 'Empty = same as bridge', optional: 'optional',
    options: 'Container options',
    nesting: 'Nesting', nestingText: 'Needed for Docker and systemd services inside the container.',
    keyctl: 'keyctl', keyctlText: 'Needed for Docker in unprivileged containers. Proxmox allows it only for root@pam.',
    fuse: 'FUSE', fuseText: 'Allows FUSE file systems such as sshfs or rclone mount. Proxmox allows it only for root@pam.',
    onboot: 'Start on boot', onbootText: 'Starts the container when the node starts.',
    noBridges: 'No bridge found on this node.', isolationDhcp: 'DHCP is not possible while the container firewall isolation is on.'
  },
  de: {
    placement: 'Platzierung', node: 'Node', autoNode: 'Automatisch', freeRam: (gb) => `${gb} GB RAM frei`,
    vmid: 'CT-ID', vmidHint: 'Leer = nächste freie ID',
    network: 'Netzwerk', pool: 'Portal-Pool', static: 'Statische IP', dhcp: 'DHCP',
    poolHint: 'Der Container bekommt die nächste freie Adresse aus dem IP-Bereich dieses Clusters.',
    noPoolHint: 'Für diesen Cluster ist kein IP-Pool eingetragen. Du kannst einen unter Admin › Cluster › Container setzen.',
    dhcpHint: 'Der DHCP-Server im Netz vergibt die Adresse. UPC zeigt sie, sobald der Container läuft.',
    ip: 'IP-Adresse', subnet: 'Subnetzmaske', gateway: 'Gateway', bridge: 'Bridge', vlan: 'VLAN-ID', vlanHint: 'Leer = ohne Tag',
    dns: 'DNS-Server', dnsHint: 'Bis zu 3, mit Leerzeichen getrennt. Leer = Einstellungen des Hosts',
    search: 'Suchdomäne', mtu: 'MTU', mtuHint: 'Leer = wie die Bridge', optional: 'optional',
    options: 'Container-Optionen',
    nesting: 'Nesting', nestingText: 'Nötig für Docker und systemd-Dienste im Container.',
    keyctl: 'keyctl', keyctlText: 'Nötig für Docker in unprivilegierten Containern. Proxmox erlaubt es nur root@pam.',
    fuse: 'FUSE', fuseText: 'Erlaubt FUSE-Dateisysteme wie sshfs oder rclone mount. Proxmox erlaubt es nur root@pam.',
    onboot: 'Beim Booten starten', onbootText: 'Startet den Container, wenn die Node startet.',
    noBridges: 'Auf dieser Node wurde keine Bridge gefunden.', isolationDhcp: 'DHCP geht nicht, solange die Firewall-Isolation der Container an ist.'
  }
};

function maskFromPrefix(prefix) {
  const n = Math.min(Math.max(Number(prefix) || 24, 1), 32);
  const bits = '1'.repeat(n).padEnd(32, '0');
  return [0, 8, 16, 24].map(i => parseInt(bits.slice(i, i + 8), 2)).join('.');
}

export function initialLxcCustom(custom) {
  // 1.5.147: without an IP pool the form starts with a static IP; gateway and mask come from the bridge of the node
  const noPool = custom?.poolConfigured === false;
  const bridges = (custom?.nodes || []).flatMap(item => item.bridges || []);
  const bridge = bridges.find(item => item.name === (custom?.bridge || 'vmbr0')) || bridges.find(item => item.gateway) || null;
  const bridgePrefix = Number(String(bridge?.cidr || '').split('/')[1]) || 0;
  return {
    node: '', vmid: '', onboot: false,
    network: {
      mode: noPool ? 'static' : 'pool', ip: '', subnet: maskFromPrefix(noPool && bridgePrefix ? bridgePrefix : custom?.prefix),
      gateway: custom?.gateway || (noPool ? bridge?.gateway || '' : ''),
      bridge: custom?.bridge || bridge?.name || 'vmbr0', vlan: '', dns: custom?.dns || '', searchDomain: '', mtu: ''
    },
    features: { nesting: true, keyctl: false, fuse: false }
  };
}

/** What goes to POST /user/provisioning/create */
export function lxcCustomPayload(value) {
  if (!value) return {};
  const net = value.network || {};
  const network = net.mode === 'pool' ? { mode: 'pool' } : { ...net };
  if (net.mode === 'dhcp') { delete network.ip; delete network.subnet; delete network.gateway; }
  return { node: value.node, vmid: value.vmid, onboot: value.onboot, features: value.features, network };
}

function Toggle({ title, text, value, onChange }) {
  return (
    <div className="task-option">
      <div><strong>{title}</strong><span>{text}</span></div>
      <button type="button" className={`toggle-clean ${value ? 'active' : ''}`} onClick={() => onChange(!value)} aria-pressed={value} aria-label={title}><span /></button>
    </div>
  );
}

const digits = (v, max) => String(v || '').replace(/\D+/g, '').slice(0, max);

export default function CreateLxcCustom({ custom, value, onChange, language = 'en' }) {
  const t = LXC_CUSTOM_TEXT[language] || LXC_CUSTOM_TEXT.en;
  const net = value.network;
  const set = (patch) => onChange({ ...value, ...patch });
  const setNet = (patch) => onChange({ ...value, network: { ...net, ...patch } });
  const setFeature = (key, on) => onChange({ ...value, features: { ...value.features, [key]: on } });

  // bridges of the chosen node, else those of all nodes
  const bridges = useMemo(() => {
    const nodes = (custom?.nodes || []).filter(item => !value.node || item.node === value.node);
    const map = new Map();
    nodes.forEach(item => (item.bridges || []).forEach(bridge => { if (!map.has(bridge.name)) map.set(bridge.name, bridge); }));
    return Array.from(map.values());
  }, [custom, value.node]);
  useEffect(() => {
    if (bridges.length && !bridges.some(item => item.name === net.bridge)) setNet({ bridge: bridges[0].name });
  }, [bridges]); // eslint-disable-line react-hooks/exhaustive-deps

  const own = net.mode !== 'pool';
  const dhcpBlocked = custom?.isolation;

  return (
    <>
      <section className="task-form-section create-lxc-custom">
        <h3 className="task-form-heading">{t.placement}</h3>
        <div className="create-lxc-grid">
          <label className="form-group"><span>{t.node}</span>
            <PortalSelect value={value.node} onChange={e => set({ node: e.target.value })}>
              <option value="">{t.autoNode}</option>
              {(custom?.nodes || []).map(item => <option key={item.node} value={item.node}>{item.node} · {t.freeRam(Math.floor((item.freeMemMb || 0) / 1024))}</option>)}
            </PortalSelect>
          </label>
          <label className="form-group"><span>{t.vmid}</span><input value={value.vmid} inputMode="numeric" onChange={e => set({ vmid: digits(e.target.value, 9) })} placeholder={t.vmidHint} autoComplete="off" /></label>
        </div>
      </section>

      <section className="task-form-section create-lxc-custom">
        <h3 className="task-form-heading">{t.network}</h3>
        <div className={`task-seg ${custom?.poolConfigured === false ? 'create-lxc-seg-2' : 'task-seg-3'}`} role="tablist" aria-label={t.network}>
          {(custom?.poolConfigured === false ? ['static', 'dhcp'] : ['pool', 'static', 'dhcp']).map(mode => (
            <button key={mode} type="button" role="tab" aria-selected={net.mode === mode} className={net.mode === mode ? 'active' : ''} disabled={mode === 'dhcp' && dhcpBlocked} title={mode === 'dhcp' && dhcpBlocked ? t.isolationDhcp : undefined} onClick={() => setNet({ mode })}><span>{t[mode]}</span></button>
          ))}
        </div>
        {net.mode === 'pool' ? <small className="hint-text">{t.poolHint}</small> : null}
        {custom?.poolConfigured === false ? <small className="hint-text">{t.noPoolHint}</small> : null}
        {net.mode === 'dhcp' ? <small className="hint-text">{t.dhcpHint}</small> : null}
        {net.mode === 'static' ? (
          <div className="create-lxc-grid create-lxc-grid-3">
            <label className="form-group"><span>{t.ip}</span><input value={net.ip} onChange={e => setNet({ ip: e.target.value.trim() })} placeholder="192.168.20.50" autoComplete="off" inputMode="decimal" /></label>
            <label className="form-group"><span>{t.subnet}</span><input value={net.subnet} onChange={e => setNet({ subnet: e.target.value.trim() })} placeholder="255.255.255.0" autoComplete="off" /></label>
            <label className="form-group"><span>{t.gateway}</span><input value={net.gateway} onChange={e => setNet({ gateway: e.target.value.trim() })} placeholder="192.168.20.1" autoComplete="off" inputMode="decimal" /></label>
          </div>
        ) : null}
        {own ? (
          <>
            <div className="create-lxc-grid create-lxc-grid-3">
              <label className="form-group"><span>{t.bridge}</span>
                {bridges.length ? (
                  <PortalSelect value={net.bridge} onChange={e => setNet({ bridge: e.target.value })}>
                    {bridges.map(item => <option key={item.name} value={item.name}>{item.name}{item.cidr ? ` · ${item.cidr}` : ''}{item.comment ? ` · ${item.comment}` : ''}</option>)}
                  </PortalSelect>
                ) : <input value={net.bridge} onChange={e => setNet({ bridge: e.target.value.trim() })} placeholder="vmbr0" autoComplete="off" />}
              </label>
              <label className="form-group"><span>{t.vlan}</span><input value={net.vlan} inputMode="numeric" onChange={e => setNet({ vlan: digits(e.target.value, 4) })} placeholder={t.vlanHint} autoComplete="off" /></label>
              <label className="form-group"><span>{t.mtu}</span><input value={net.mtu} inputMode="numeric" onChange={e => setNet({ mtu: digits(e.target.value, 5) })} placeholder={t.mtuHint} autoComplete="off" /></label>
            </div>
            <div className="create-lxc-grid">
              <label className="form-group"><span>{t.dns}</span><input value={net.dns} onChange={e => setNet({ dns: e.target.value })} placeholder="192.168.20.1 1.1.1.1" autoComplete="off" /><small className="hint-text">{t.dnsHint}</small></label>
              <label className="form-group"><span>{t.search} · {t.optional}</span><input value={net.searchDomain} onChange={e => setNet({ searchDomain: e.target.value.trim().toLowerCase() })} placeholder="home.lan" autoComplete="off" /></label>
            </div>
          </>
        ) : null}
      </section>

      <section className="task-form-section task-form-options create-lxc-custom">
        <h3 className="task-form-heading create-lxc-options-heading">{t.options}</h3>
        <Toggle title={t.nesting} text={t.nestingText} value={value.features.nesting} onChange={on => setFeature('nesting', on)} />
        <Toggle title={t.keyctl} text={t.keyctlText} value={value.features.keyctl} onChange={on => setFeature('keyctl', on)} />
        <Toggle title={t.fuse} text={t.fuseText} value={value.features.fuse} onChange={on => setFeature('fuse', on)} />
        <Toggle title={t.onboot} text={t.onbootText} value={value.onboot} onChange={on => set({ onboot: on })} />
      </section>
    </>
  );
}
