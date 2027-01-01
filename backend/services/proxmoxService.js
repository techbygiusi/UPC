const axios = require('axios');
const { buildLxcNet0, buildLxcFeatures } = require('./lxcCustomOptions'); // 1.5.146
const crypto = require('crypto');
const https = require('https');
const WebSocket = require('ws');

// Proxmox ships with a self-signed certificate, so the certificate is not checked by default.
// 1.4.197: PROXMOX_TLS_VERIFY=true turns the check on for installations whose clusters use
// certificates the portal host trusts (public CA, or an own CA via NODE_EXTRA_CA_CERTS).
const PROXMOX_TLS_VERIFY = ['1', 'true', 'yes', 'on'].includes(String(process.env.PROXMOX_TLS_VERIFY || '').trim().toLowerCase());
const httpsAgent = new https.Agent({
  rejectUnauthorized: PROXMOX_TLS_VERIFY
});

const VM_DISK_KEY = /^(ide|sata|scsi|virtio)\d+$/;
const LXC_DISK_KEY = /^(rootfs|mp\d+)$/;

const DEFAULT_PROXMOX_REQUEST_TIMEOUT_MS = 30000;
const PROVISIONING_PROXMOX_REQUEST_TIMEOUT_MS = 120000;
const PROXMOX_TASK_POLL_REQUEST_TIMEOUT_MS = 30000;

function createProxmoxClient(baseURL, token, timeoutMs = DEFAULT_PROXMOX_REQUEST_TIMEOUT_MS) {
  const client = axios.create({
    baseURL,
    headers: {
      Authorization: `PVEAPIToken=${token}`,
      'Content-Type': 'application/json'
    },
    httpsAgent,
    timeout: timeoutMs,
    validateStatus: () => true
  });
  // 1.3.138: log slow or failing Proxmox API calls (performance diagnostics).
  const slowMs = Number(process.env.SLOW_PROXMOX_MS || 2000);
  const label = (config) => `${String(config?.method || 'get').toUpperCase()} ${String(config?.url || '').split('?')[0]}`;
  client.interceptors.request.use((config) => { config.metadata = { started: Date.now() }; return config; });
  client.interceptors.response.use((response) => {
    const ms = Date.now() - (response.config?.metadata?.started || Date.now());
    if (ms >= slowMs) console.warn(`[slow-proxmox] ${label(response.config)} ${response.status} ${ms} ms`);
    return response;
  }, (error) => {
    const ms = Date.now() - (error.config?.metadata?.started || Date.now());
    console.warn(`[proxmox-error] ${label(error.config)} ${error.code || error.message} after ${ms} ms`);
    return Promise.reject(error);
  });
  return client;
}

function proxmoxErrorDetails(response) {
  const data = response?.data;
  const details = [];

  if (typeof data?.message === 'string' && data.message.trim()) details.push(data.message.trim());
  if (data?.errors && typeof data.errors === 'object') {
    for (const [field, value] of Object.entries(data.errors)) {
      const message = typeof value === 'string' ? value : JSON.stringify(value);
      if (message) details.push(`${field}: ${message}`);
    }
  }
  if (typeof data?.data === 'string' && data.data.trim()) details.push(data.data.trim());

  return Array.from(new Set(details)).join('; ').slice(0, 900);
}

function ensureSuccess(response, fallbackMessage) {
  if (response.status >= 200 && response.status < 300) return;
  const details = proxmoxErrorDetails(response);
  throw new Error(`${fallbackMessage} HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ''}${details ? ` - ${details}` : ''}`);
}



function parseSizeToBytes(value) {
  if (value === undefined || value === null || value === '') return 0;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;

  const raw = String(value).trim();
  const match = raw.match(/^(\d+(?:\.\d+)?)([kmgtpe]?i?b?)?$/i);
  if (!match) return 0;

  const amount = Number(match[1]);
  const unit = (match[2] || '').toLowerCase().replace('ib', '').replace('b', '');
  const powers = { '': 0, k: 1, m: 2, g: 3, t: 4, p: 5, e: 6 };
  return Math.round(amount * Math.pow(1024, powers[unit] || 0));
}

function parseDiskDefinition(key, value) {
  const parts = String(value || '').split(',').map(part => part.trim()).filter(Boolean);
  const first = parts.shift() || '';
  const options = {};

  for (const part of parts) {
    const index = part.indexOf('=');
    if (index === -1) {
      options[part] = true;
    } else {
      options[part.slice(0, index)] = part.slice(index + 1);
    }
  }

  if (options.media === 'cdrom' || first.includes('cloudinit')) return null;

  const storage = first.includes(':') ? first.split(':')[0] : '';
  const volume = first.includes(':') ? first.slice(first.indexOf(':') + 1) : first;
  const size = parseSizeToBytes(options.size);

  return {
    id: key,
    name: key === 'rootfs' ? 'Root-Disk' : key.toUpperCase(),
    storage,
    volume,
    used: null,
    maxdisk: size,
    source: 'config'
  };
}

function normalizeClusterResource(item) {
  return {
    ...item,
    vmid: item.vmid,
    id: String(item.vmid),
    name: item.name || item.id || `${item.type || 'vm'}-${item.vmid}`,
    type: item.type,
    node: item.node || '',
    status: item.status || 'unknown',
    cpu: Number(item.cpu || 0),
    maxcpu: Number(item.maxcpu || 0),
    mem: Number(item.mem || 0),
    maxmem: Number(item.maxmem || 0),
    disk: Number(item.disk || 0),
    maxdisk: Number(item.maxdisk || 0),
    uptime: Number(item.uptime || 0)
  };
}

async function getClusterResources(clusterUrl, apiToken) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const response = await client.get('/api2/json/cluster/resources?type=vm');
  ensureSuccess(response, 'Proxmox Ressourcenabfrage fehlgeschlagen:');

  const resources = response.data?.data || [];
  if (!Array.isArray(resources)) {
    throw new Error('Proxmox hat eine unerwartete Antwort geliefert.');
  }

  return resources
    .filter(item => item.type === 'lxc' || item.type === 'qemu')
    .map(normalizeClusterResource)
    // 1.4.152: a VM in the middle of a portal restart (shutdown + start) keeps showing "running".
    .map((item) => (restartingGuests.has(restartKey(clusterUrl, item.vmid)) ? { ...item, status: 'running', restarting: true } : item))
    .sort((a, b) => Number(a.vmid) - Number(b.vmid));
}

/* 1.4.152: Windows VMs often ignore the ACPI reboot. The portal restarts them as shutdown
   (forced stop after 60 s) and start once Proxmox reports them stopped. Runs in the background;
   for the user it looks like a normal restart. */
const restartingGuests = new Map();
function restartKey(clusterUrl, vmid) { return `${String(clusterUrl || '').replace(/\/+$/, '')}|${vmid}`; }

async function needsStopStartRestart(clusterUrl, apiToken, node, type, vmid) {
  if (type === 'lxc') return false;
  try { return /^win/i.test(await getVmOsType(clusterUrl, apiToken, node, vmid)); } catch (_) { return false; }
}

function restartVmByStopStart(clusterUrl, apiToken, node, vmid) {
  const key = restartKey(clusterUrl, vmid);
  if (restartingGuests.has(key)) return { upid: '', restarting: true };
  restartingGuests.set(key, Date.now());
  const client = guestClient(clusterUrl, apiToken, 'qemu');
  const base = guestPath(client, node, vmid);
  const readStatus = async () => {
    const current = await client.get(`${base}/status/current`);
    ensureSuccess(current, 'VM status could not be read:');
    return String(current.data?.data?.status || '');
  };
  (async () => {
    try {
      if (await readStatus() === 'running') {
        const shutdown = await client.post(`${base}/status/shutdown`, { timeout: 60, forceStop: 1 });
        ensureSuccess(shutdown, 'VM could not be shut down:');
        await waitForProxmoxTask(client, node, shutdown.data?.data || '', 150000).catch(() => {});
        // wait until Proxmox reports the VM stopped; stop it hard if it still runs
        let status = await readStatus();
        for (let i = 0; i < 30 && status !== 'stopped'; i += 1) { await delay(2000); status = await readStatus(); }
        if (status !== 'stopped') {
          const stop = await client.post(`${base}/status/stop`, {});
          ensureSuccess(stop, 'VM could not be stopped:');
          await waitForProxmoxTask(client, node, stop.data?.data || '', 120000);
        }
      }
      const start = await client.post(`${base}/status/start`, {});
      ensureSuccess(start, 'VM could not be started:');
      await waitForProxmoxTask(client, node, start.data?.data || '', 120000);
    } catch (error) {
      console.warn(`[restart] VM ${vmid} on ${node}: ${error.message}`);
    } finally {
      restartingGuests.delete(key);
    }
  })();
  return { upid: '', restarting: true };
}

async function getAllContainers(clusterUrl, apiToken) {
  return getClusterResources(clusterUrl, apiToken);
}

async function getContainerDetails(clusterUrl, apiToken, node, type, vmid) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const endpoint = type === 'lxc'
    ? `/api2/json/nodes/${node}/lxc/${vmid}/status/current`
    : `/api2/json/nodes/${node}/qemu/${vmid}/status/current`;

  const response = await client.get(endpoint);
  ensureSuccess(response, 'Proxmox Detailabfrage fehlgeschlagen:');
  return response.data?.data || {};
}

async function getResourceRrdData(clusterUrl, apiToken, node, type, vmid, timeframe = 'hour') {
  const allowedTimeframes = new Set(['hour', 'day', 'week', 'month', 'year']);
  const safeTimeframe = allowedTimeframes.has(String(timeframe)) ? String(timeframe) : 'hour';
  const client = createProxmoxClient(clusterUrl, apiToken);
  const kind = type === 'lxc' ? 'lxc' : 'qemu';
  const response = await client.get(`/api2/json/nodes/${node}/${kind}/${vmid}/rrddata`, {
    params: { timeframe: safeTimeframe, cf: 'AVERAGE' }
  });
  ensureSuccess(response, 'Proxmox metric history query failed:');

  const rows = Array.isArray(response.data?.data) ? response.data.data : [];
  return rows
    .map((row) => {
      const time = Number(row?.time || 0);
      const cpuRaw = Number(row?.cpu);
      const mem = Number(row?.mem);
      const maxmem = Number(row?.maxmem);
      const disk = Number(row?.disk);
      const maxdisk = Number(row?.maxdisk);
      const cpuPercent = Number.isFinite(cpuRaw)
        ? Math.min(Math.max(cpuRaw <= 1 ? cpuRaw * 100 : cpuRaw, 0), 100)
        : null;
      const memoryPercent = Number.isFinite(mem) && Number.isFinite(maxmem) && maxmem > 0
        ? Math.min(Math.max((mem / maxmem) * 100, 0), 100)
        : null;
      const storagePercent = type === 'lxc' && Number.isFinite(disk) && Number.isFinite(maxdisk) && maxdisk > 0
        ? Math.min(Math.max((disk / maxdisk) * 100, 0), 100)
        : null;

      if (!Number.isFinite(time) || time <= 0) return null;
      return {
        time,
        cpuPercent,
        memoryPercent,
        storagePercent,
        mem: Number.isFinite(mem) ? mem : null,
        maxmem: Number.isFinite(maxmem) ? maxmem : null,
        disk: type === 'lxc' && Number.isFinite(disk) ? disk : null,
        maxdisk: type === 'lxc' && Number.isFinite(maxdisk) ? maxdisk : null
      };
    })
    .filter(Boolean);
}

async function getVmConfig(client, node, type, vmid) {
  const endpoint = type === 'lxc'
    ? `/api2/json/nodes/${node}/lxc/${vmid}/config`
    : `/api2/json/nodes/${node}/qemu/${vmid}/config`;

  const response = await client.get(endpoint);
  if (response.status < 200 || response.status >= 300) return {};
  return response.data?.data || {};
}

function getVmConfigDisks(config, type) {
  const matcher = type === 'lxc' ? LXC_DISK_KEY : VM_DISK_KEY;
  return Object.entries(config || {})
    .filter(([key]) => matcher.test(key))
    .map(([key, value]) => parseDiskDefinition(key, value))
    .filter(Boolean)
    .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));
}

async function getQemuGuestFilesystems(client, node, vmid) {
  const response = await client.get(`/api2/json/nodes/${node}/qemu/${vmid}/agent/get-fsinfo`);
  if (response.status < 200 || response.status >= 300) return [];

  const payload = response.data?.data?.result || response.data?.data || [];
  if (!Array.isArray(payload)) return [];

  return payload
    .map((item, index) => {
      const maxdisk = Number(item['total-bytes'] || item.totalBytes || 0);
      const used = Number(item['used-bytes'] || item.usedBytes || 0);
      if (!maxdisk) return null;
      return {
        id: item.mountpoint || item.name || `fs-${index}`,
        name: item.mountpoint || item.name || `Dateisystem ${index + 1}`,
        storage: item.type || '',
        volume: Array.isArray(item.disk) ? item.disk.map(disk => disk.dev || disk.serial || '').filter(Boolean).join(', ') : '',
        used,
        maxdisk,
        source: 'guest-agent'
      };
    })
    .filter(Boolean);
}


const LXC_OS_LABELS = {
  alpine: 'Alpine Linux',
  archlinux: 'Arch Linux',
  centos: 'CentOS',
  debian: 'Debian',
  devuan: 'Devuan',
  fedora: 'Fedora',
  gentoo: 'Gentoo Linux',
  nixos: 'NixOS',
  opensuse: 'openSUSE',
  ubuntu: 'Ubuntu',
  unmanaged: 'Unmanaged Linux container'
};

const QEMU_OS_LABELS = {
  other: 'Other operating system',
  wxp: 'Microsoft Windows XP',
  w2k: 'Microsoft Windows 2000',
  w2k3: 'Microsoft Windows Server 2003',
  w2k8: 'Microsoft Windows Server 2008',
  wvista: 'Microsoft Windows Vista',
  win7: 'Microsoft Windows 7 / Server 2008 R2',
  win8: 'Microsoft Windows 8 / Server 2012',
  win10: 'Microsoft Windows 10 / Server 2016 or later',
  win11: 'Microsoft Windows 11 / Server 2022 or later',
  l24: 'Linux 2.4 kernel',
  l26: 'Linux',
  solaris: 'Solaris'
};

function formatConfiguredOs(type, ostype) {
  const code = String(ostype || '').trim().toLowerCase();
  if (!code) return '';
  const labels = type === 'lxc' ? LXC_OS_LABELS : QEMU_OS_LABELS;
  return labels[code] || code;
}

/**
 * Query the QEMU Guest Agent for the installed operating system. Callers fall
 * back to the configured Proxmox OS type when the agent is unavailable.
 */
async function getQemuGuestOperatingSystem(client, node, vmid) {
  const response = await client.get(`/api2/json/nodes/${node}/qemu/${vmid}/agent/get-osinfo`);
  if (response.status < 200 || response.status >= 300) return '';
  const info = response.data?.data?.result || response.data?.data || {};
  return String(info['pretty-name'] || info.prettyName || info.name || '').trim();
}

function getConfiguredSystemInfo(type, config) {
  const operatingSystemCode = String(config?.ostype || '').trim();
  return {
    operatingSystem: formatConfiguredOs(type, operatingSystemCode),
    operatingSystemCode,
    sourceTemplate: String(config?.ostemplate || '').trim()
  };
}

async function getResourceDiskDetails(clusterUrl, apiToken, resource) {
  if (!resource?.node || !resource?.vmid || !resource?.type) {
    return { disks: [], filesystems: [], disk: Number(resource?.disk || 0), maxdisk: Number(resource?.maxdisk || 0) };
  }

  const client = createProxmoxClient(clusterUrl, apiToken);
  const type = resource.type;
  const vmid = resource.vmid;
  const node = resource.node;
  const config = await getVmConfig(client, node, type, vmid);
  const disks = getVmConfigDisks(config, type);
  const configuredSystemInfo = getConfiguredSystemInfo(type, config);
  const liveDisk = Number(resource.disk || 0);
  const liveMaxDisk = Number(resource.maxdisk || 0);

  if (type === 'qemu') {
    const [filesystems, detectedOperatingSystem] = await Promise.all([
      getQemuGuestFilesystems(client, node, vmid),
      getQemuGuestOperatingSystem(client, node, vmid)
    ]);
    const configuredTotal = disks.reduce((sum, disk) => sum + Number(disk.maxdisk || 0), 0);
    const fsUsed = filesystems.reduce((sum, disk) => sum + Number(disk.used || 0), 0);
    const fsTotal = filesystems.reduce((sum, disk) => sum + Number(disk.maxdisk || 0), 0);

    return {
      disks,
      filesystems,
      disk: fsUsed || liveDisk,
      maxdisk: fsTotal || configuredTotal || liveMaxDisk,
      systemInfo: {
        ...configuredSystemInfo,
        operatingSystem: detectedOperatingSystem || configuredSystemInfo.operatingSystem
      }
    };
  }

  const normalizedDisks = disks.map((disk, index) => {
    const shouldUseLiveValues = index === 0 && liveMaxDisk;
    return {
      ...disk,
      used: shouldUseLiveValues ? liveDisk : null,
      maxdisk: disk.maxdisk || (shouldUseLiveValues ? liveMaxDisk : 0)
    };
  });

  return {
    disks: normalizedDisks,
    filesystems: [],
    disk: liveDisk,
    maxdisk: liveMaxDisk || normalizedDisks.reduce((sum, disk) => sum + Number(disk.maxdisk || 0), 0),
    systemInfo: configuredSystemInfo
  };
}

function stripCidrAddress(value) {
  return String(value || '').split('/')[0].trim();
}

function isUsableIpv4(value) {
  const ip = stripCidrAddress(value);
  if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(ip)) return false;
  const parts = ip.split('.').map(Number);
  if (parts.some(part => part < 0 || part > 255)) return false;
  if (parts[0] === 127 || parts[0] === 0) return false;
  if (parts[0] === 169 && parts[1] === 254) return false;
  if (ip === '255.255.255.255') return false;
  return true;
}

function isUsableIpv6(value) {
  const ip = stripCidrAddress(value).toLowerCase();
  if (!ip || ip === '::1' || ip.startsWith('fe80:')) return false;
  return ip.includes(':');
}

function parseKeyValueOptions(value) {
  const options = {};
  String(value || '').split(',').map(part => part.trim()).filter(Boolean).forEach((part) => {
    const index = part.indexOf('=');
    if (index === -1) options[part] = true;
    else options[part.slice(0, index)] = part.slice(index + 1);
  });
  return options;
}

// 1.5.140: prefix length of "10.10.10.5/24" (or '' without one)
function cidrPrefix(value) {
  const match = String(value || '').match(/\/(\d{1,3})$/);
  return match ? Number(match[1]) : '';
}

// 1.5.140: network of a card: bridge and VLAN tag from "virtio=..,bridge=vmbr0,tag=20" or "name=eth0,bridge=vmbr0,tag=20"
function networkCardInfo(value) {
  const options = parseKeyValueOptions(value);
  const tag = /^\d{1,4}$/.test(String(options.tag || '')) ? String(options.tag) : '';
  return { bridge: String(options.bridge || ''), vlan: tag };
}

function parseLxcNetworkConfig(key, value) {
  const options = parseKeyValueOptions(value);
  const ipv4 = isUsableIpv4(options.ip) ? stripCidrAddress(options.ip) : '';
  const ipv6 = isUsableIpv6(options.ip6) ? stripCidrAddress(options.ip6) : '';
  if (!ipv4 && !ipv6) return null;
  const card = networkCardInfo(value);
  return {
    interface: options.name || key,
    ipv4,
    ipv6,
    source: 'config',
    // 1.5.140: subnet and gateway of the address (IP addresses page groups by network)
    prefix: ipv4 ? cidrPrefix(options.ip) : '',
    gateway: ipv4 && isUsableIpv4(options.gw) ? stripCidrAddress(options.gw) : '',
    bridge: card.bridge,
    vlan: card.vlan,
    netSource: ipv4 && cidrPrefix(options.ip) !== '' ? 'config' : ''
  };
}

function normalizeInterfaceIp(name, iface) {
  const interfaceName = iface?.name || name;
  const ipv4 = isUsableIpv4(iface?.inet) ? stripCidrAddress(iface.inet) : '';
  const ipv6 = isUsableIpv6(iface?.inet6) ? stripCidrAddress(iface.inet6) : '';
  if (!ipv4 && !ipv6) return null;
  const prefix = ipv4 ? cidrPrefix(iface.inet) : '';
  return {
    interface: interfaceName,
    ipv4,
    ipv6,
    source: 'live',
    prefix,
    netSource: prefix !== '' ? 'live' : ''
  };
}

function mergeIpEntries(...groups) {
  const seen = new Set();
  return groups.flat().filter((entry) => {
    if (!entry) return false;
    const key = `${entry.interface}|${entry.ipv4 || ''}|${entry.ipv6 || ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => {
    const aEth = /^(eth0|net0)$/i.test(a.interface || '') ? 0 : 1;
    const bEth = /^(eth0|net0)$/i.test(b.interface || '') ? 0 : 1;
    if (aEth !== bEth) return aEth - bEth;
    const aStatic = a.source === 'config' ? 0 : 1;
    const bStatic = b.source === 'config' ? 0 : 1;
    if (aStatic !== bStatic) return aStatic - bStatic;
    return String(a.interface || '').localeCompare(String(b.interface || ''), undefined, { numeric: true });
  });
}

async function getLxcConfigIps(client, node, vmid) {
  const response = await client.get(`/api2/json/nodes/${node}/lxc/${vmid}/config`);
  if (response.status < 200 || response.status >= 300) return [];
  const config = response.data?.data || {};
  return Object.entries(config)
    .filter(([key]) => /^net\d+$/.test(key))
    .map(([key, value]) => parseLxcNetworkConfig(key, value))
    .filter(Boolean);
}

// 1.5.140: bridge, VLAN and gateway of each LXC interface name (eth0 ...), for addresses read live
async function getLxcCardMap(client, node, vmid) {
  const response = await client.get(`/api2/json/nodes/${node}/lxc/${vmid}/config`);
  if (response.status < 200 || response.status >= 300) return {};
  const map = {};
  Object.entries(response.data?.data || {}).filter(([key]) => /^net\d+$/.test(key)).forEach(([key, value]) => {
    const options = parseKeyValueOptions(value);
    map[options.name || key] = { ...networkCardInfo(value), gateway: isUsableIpv4(options.gw) ? stripCidrAddress(options.gw) : '' };
  });
  return map;
}

async function getLxcLiveIps(client, node, vmid) {
  const response = await client.get(`/api2/json/nodes/${node}/lxc/${vmid}/interfaces`);
  if (response.status < 200 || response.status >= 300) return [];
  const interfaces = response.data?.data || {};
  return Object.entries(interfaces)
    .map(([name, iface]) => normalizeInterfaceIp(name, iface))
    .filter(Boolean);
}

// 1.5.124: IPs of a VM. The guest agent reports every interface (Docker bridges, VPNs, ...); only the ones
// whose MAC belongs to a network card of the VM count, in the order net0, net1, ... Without an answer the
// cloud-init address of the VM config is used. VM_GUEST_IPS=0 switches the guest agent query off.
const VIRTUAL_GUEST_INTERFACE = /^(lo|docker|br-|veth|virbr|cni|flannel|cali|tun|tap|wg|tailscale|zt|podman|lxc|lxd|loopback|vethernet)/i;

function qemuNetworkCards(config) {
  return Object.entries(config || {})
    .filter(([key]) => /^net\d+$/.test(key))
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([, value]) => (String(value).match(/([0-9a-f]{2}(?::[0-9a-f]{2}){5})/i) || [])[1])
    .filter(Boolean)
    .map((mac) => mac.toLowerCase());
}

function qemuAgentIps(interfaces, macs) {
  const list = (Array.isArray(interfaces) ? interfaces : []).map((iface) => ({
    name: String(iface?.name || ''),
    card: macs.indexOf(String(iface?.['hardware-address'] || '').toLowerCase()),
    addresses: Array.isArray(iface?.['ip-addresses']) ? iface['ip-addresses'] : []
  }));
  const known = list.filter((iface) => iface.card >= 0);
  const usable = known.length ? known : list.filter((iface) => !VIRTUAL_GUEST_INTERFACE.test(iface.name));
  return usable.flatMap((iface) => iface.addresses.map((item) => {
    const address = item?.['ip-address'];
    const ipv4 = isUsableIpv4(address) ? stripCidrAddress(address) : '';
    const ipv6 = !ipv4 && isUsableIpv6(address) ? stripCidrAddress(address) : '';
    const prefix = ipv4 && Number.isFinite(Number(item?.prefix)) && item?.prefix !== undefined ? Number(item.prefix) : '';
    return ipv4 || ipv6 ? { interface: iface.name, ipv4, ipv6, source: 'agent', order: Math.max(iface.card, 0), card: iface.card, prefix, netSource: prefix !== '' ? 'agent' : '' } : null;
  })).filter(Boolean).sort((a, b) => a.order - b.order);
}

// 1.5.140: bridge/VLAN of network card netN and the cloud-init gateway of ipconfigN
function qemuCardNetwork(config, index) {
  const card = config[`net${index}`] ? networkCardInfo(config[`net${index}`]) : { bridge: '', vlan: '' };
  const ipconfig = parseKeyValueOptions(config[`ipconfig${index}`]);
  return { ...card, gateway: isUsableIpv4(ipconfig.gw) ? stripCidrAddress(ipconfig.gw) : '' };
}

async function getQemuIps(client, node, vmid, status) {
  const config = await getVmConfig(client, node, 'qemu', vmid);
  return withNodeNetworks(client, node, await getQemuIpsFromConfig(client, node, vmid, status, config));
}

async function getQemuIpsFromConfig(client, node, vmid, status, config) {
  const agentEnabled = /^(1|enabled=1)(,|$)|,enabled=1(,|$)/.test(String(config.agent ?? ''));
  if (agentEnabled && status === 'running' && String(process.env.VM_GUEST_IPS ?? '1').trim() !== '0') {
    const response = await client.get(`/api2/json/nodes/${node}/qemu/${vmid}/agent/network-get-interfaces`).catch(() => null);
    const live = response && response.status >= 200 && response.status < 300
      ? qemuAgentIps(response.data?.data?.result, qemuNetworkCards(config))
      : [];
    if (live.some((entry) => entry.ipv4)) {
      return live.map((entry) => {
        const card = qemuCardNetwork(config, entry.card >= 0 ? entry.card : 0);
        return { ...entry, bridge: card.bridge, vlan: card.vlan, gateway: card.gateway };
      });
    }
  }
  return Object.entries(config)
    .filter(([key]) => /^ipconfig\d+$/.test(key))
    .map(([key, value]) => {
      const entry = parseLxcNetworkConfig(key.replace('ipconfig', 'net'), value);
      if (!entry) return null;
      const card = qemuCardNetwork(config, Number(key.slice(8)));
      return { ...entry, order: Number(key.slice(8)), bridge: card.bridge, vlan: card.vlan };
    })
    .filter(Boolean);
}

/**
 * 1.5.140: subnet and gateway from the network configuration of the node (GET /nodes/{node}/network).
 * An address without prefix or gateway (DHCP, guest agent) takes them from the bridge it is attached to, or
 * from the VLAN interface of that bridge (vmbr0.20, vlan20). The answer is kept 60 seconds per node.
 * IP_NETWORKS=0 switches the whole detection off (the IP addresses page then shows one list as before).
 */
function ipNetworksEnabled() {
  return String(process.env.IP_NETWORKS ?? '1').trim() !== '0';
}
const nodeNetworkCache = new Map();
async function getNodeNetworks(client, node) {
  const key = `${client.defaults?.baseURL || ''}|${node}`;
  const cached = nodeNetworkCache.get(key);
  if (cached && Date.now() - cached.at < 60000) return cached.promise;
  const promise = client.get(`/api2/json/nodes/${node}/network`)
    .then((response) => (response.status >= 200 && response.status < 300 && Array.isArray(response.data?.data) ? response.data.data : []))
    .catch(() => []);
  nodeNetworkCache.set(key, { at: Date.now(), promise });
  return promise;
}

function ipv4ToNumber(ip) {
  return stripCidrAddress(ip).split('.').reduce((sum, part) => (sum * 256) + Number(part), 0);
}
function sameIpv4Network(a, b, prefix) {
  if (!isUsableIpv4(a) || !isUsableIpv4(b) || !(prefix >= 0 && prefix <= 32)) return false;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return ((ipv4ToNumber(a) & mask) >>> 0) === ((ipv4ToNumber(b) & mask) >>> 0);
}
function nodeIfacePrefix(iface) {
  const fromCidr = cidrPrefix(iface?.cidr);
  if (fromCidr !== '') return fromCidr;
  const mask = String(iface?.netmask || '');
  if (/^\d{1,2}$/.test(mask)) return Number(mask);
  if (isUsableIpv4(mask) || mask === '255.255.255.255') {
    const bits = mask.split('.').map((part) => Number(part).toString(2).padStart(8, '0')).join('');
    if (/^1*0*$/.test(bits)) return bits.indexOf('0') === -1 ? 32 : bits.indexOf('0');
  }
  return '';
}

async function withNodeNetworks(client, node, entries) {
  if (!ipNetworksEnabled()) return entries.map(({ prefix, gateway, bridge, vlan, netSource, card, ...rest }) => rest);
  if (!entries.some((entry) => entry.ipv4 && (entry.prefix === '' || entry.prefix === undefined || !entry.gateway))) return entries;
  const ifaces = await getNodeNetworks(client, node);
  if (!ifaces.length) return entries;
  const gatewayOf = (iface) => (isUsableIpv4(iface?.gateway) ? stripCidrAddress(iface.gateway) : '');
  return entries.map((entry) => {
    if (!entry.ipv4) return entry;
    const bridge = entry.bridge || '';
    const vlan = entry.vlan || '';
    // the interface of the node that carries this network: VLAN interface of the bridge, else the bridge itself
    const candidates = ifaces.filter((iface) => iface && iface.iface && (vlan
      ? (iface.iface === `${bridge}.${vlan}` || (String(iface['vlan-id'] || '') === vlan && (!iface['vlan-raw-device'] || iface['vlan-raw-device'] === bridge)) || iface.iface === `vlan${vlan}`)
      : iface.iface === bridge));
    // otherwise any interface of the node whose subnet holds the address
    const own = candidates.find((iface) => nodeIfacePrefix(iface) !== '' && (!entry.prefix && entry.prefix !== 0 ? true : nodeIfacePrefix(iface) === entry.prefix))
      || ifaces.find((iface) => nodeIfacePrefix(iface) !== '' && iface.address && sameIpv4Network(entry.ipv4, iface.address || iface.cidr, nodeIfacePrefix(iface)));
    if (!own) return entry;
    const prefix = entry.prefix !== '' && entry.prefix !== undefined ? entry.prefix : nodeIfacePrefix(own);
    const ownAddress = stripCidrAddress(own.address || own.cidr || '');
    // the address must lie in the subnet of that interface, otherwise its values do not fit
    if (ownAddress && !sameIpv4Network(entry.ipv4, ownAddress, prefix)) return entry;
    // gateway: the one of that interface, else the default gateway of the node when it lies in the same subnet
    const defaultGateway = ifaces.map(gatewayOf).find((gw) => gw && sameIpv4Network(entry.ipv4, gw, prefix)) || '';
    return {
      ...entry,
      prefix,
      gateway: entry.gateway || gatewayOf(own) || defaultGateway,
      bridge: bridge || (own.type === 'bridge' || own.type === 'OVSBridge' ? own.iface : ''),
      netSource: entry.netSource || 'node'
    };
  });
}

async function getContainerIps(clusterUrl, apiToken, node, type, vmid, status = '') {
  try {
    const client = createProxmoxClient(clusterUrl, apiToken);
    if (type === 'qemu') return await getQemuIps(client, node, vmid, status);
    if (type !== 'lxc') return [];

    const [configIps, liveIps, cards] = await Promise.all([
      getLxcConfigIps(client, node, vmid).catch(() => []),
      getLxcLiveIps(client, node, vmid).catch(() => []),
      ipNetworksEnabled() ? getLxcCardMap(client, node, vmid).catch(() => ({})) : {}
    ]);
    // 1.5.140: live addresses (DHCP) get bridge, VLAN and gateway of their interface
    const liveWithCards = liveIps.map((entry) => {
      const card = cards[entry.interface];
      return card ? { ...entry, bridge: card.bridge, vlan: card.vlan, gateway: card.gateway } : entry;
    });

    // Prefer static LXC config because it is visible in Proxmox even when the
    // container has not fully reported guest interfaces yet. Loopback and
    // link-local addresses are filtered out before the UI sees them.
    return withNodeNetworks(client, node, mergeIpEntries(configIps, liveWithCards));
  } catch (error) {
    return [];
  }
}

async function testConnection(clusterUrl, apiToken) {
  try {
    const resources = await getClusterResources(clusterUrl, apiToken);
    return {
      success: true,
      message: `Connection successful. ${resources.length} resources found.`
    };
  } catch (error) {
    return {
      success: false,
      message: `Connection failed: ${error.message}`
    };
  }
}

/* ------------------------------------------------------------------ v2.0 */

const POWER_ACTIONS = ['start', 'stop', 'shutdown', 'reboot'];

/**
 * Start / stop / shutdown / reboot a VM or container. Returns the task UPID.
 */
async function powerAction(clusterUrl, apiToken, node, type, vmid, action) {
  if (!POWER_ACTIONS.includes(action)) {
    throw new Error(`Unsupported power action: ${action}`);
  }
  if (action === 'reboot' && await needsStopStartRestart(clusterUrl, apiToken, node, type, vmid)) {
    return restartVmByStopStart(clusterUrl, apiToken, node, vmid);
  }
  const client = createProxmoxClient(clusterUrl, apiToken);
  const kind = type === 'lxc' ? 'lxc' : 'qemu';
  const response = await client.post(`/api2/json/nodes/${node}/${kind}/${vmid}/status/${action}`, {});
  ensureSuccess(response, `Proxmox ${action} fehlgeschlagen:`);
  return { upid: response.data?.data || '' };
}

/**
 * Recent tasks for a specific VM/CT on its node.
 */
async function getVmTasks(clusterUrl, apiToken, node, vmid, limit = 30, start = 0) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  // 1.4.149: source=all also lists RUNNING tasks (the default "archive" only has finished ones),
  // e.g. a console session that is open right now.
  const response = await client.get(`/api2/json/nodes/${node}/tasks?vmid=${vmid}&source=all&start=${Math.max(Number(start) || 0, 0)}&limit=${limit}`);
  ensureSuccess(response, 'Proxmox Task-Abfrage fehlgeschlagen:');
  const tasks = response.data?.data || [];
  return tasks.map(task => ({
    upid: task.upid,
    type: task.type,
    status: task.status || (task.endtime ? 'unknown' : 'running'),
    exitstatus: task.exitstatus || null,
    user: task.user,
    starttime: task.starttime,
    endtime: task.endtime || null
  }));
}

/**
 * Log lines of a single task (UPID).
 */
async function getTaskLog(clusterUrl, apiToken, node, upid, start = 0, limit = 500) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const response = await client.get(
    `/api2/json/nodes/${node}/tasks/${encodeURIComponent(upid)}/log?start=${start}&limit=${limit}`
  );
  ensureSuccess(response, 'Proxmox Log-Abfrage fehlgeschlagen:');
  const lines = response.data?.data || [];
  return lines.map(line => ({ n: line.n, t: line.t }));
}

async function getTaskStatus(clusterUrl, apiToken, node, upid) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const response = await client.get(`/api2/json/nodes/${node}/tasks/${encodeURIComponent(upid)}/status`);
  ensureSuccess(response, 'Proxmox Task-Status fehlgeschlagen:');
  return response.data?.data || {};
}

/**
 * Read the permissions of the configured API token and derive portal capabilities.
 * Read-only tokens automatically hide power/console/provisioning in the UI.
 */
async function getCapabilities(clusterUrl, apiToken) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const response = await client.get('/api2/json/access/permissions');

  if (response.status < 200 || response.status >= 300) {
    // Older Proxmox or restricted token: assume read-only, portal stays usable
    return { readOnly: true, canPower: false, canConsole: false, canProvision: false, canConfigureOptions: false, canClone: false, canManageFirewall: false, canVerifyFirewall: false, privileges: [] };
  }

  const perms = response.data?.data || {};
  const privileges = new Set();
  for (const path of Object.keys(perms)) {
    for (const priv of Object.keys(perms[path] || {})) {
      if (perms[path][priv]) privileges.add(priv);
    }
  }

  const canPower = privileges.has('VM.PowerMgmt');
  const canConsole = privileges.has('VM.Console');
  const canProvision = privileges.has('VM.Allocate');
  const canConfigureOptions = privileges.has('VM.Config.Options');
  const canClone = privileges.has('VM.Clone');
  const canManageFirewall = privileges.has('VM.Config.Network');
  const canVerifyFirewall = privileges.has('Sys.Audit');

  return {
    readOnly: !canPower && !canConsole && !canProvision && !canConfigureOptions && !canClone && !canManageFirewall && !canVerifyFirewall,
    canPower,
    canConsole,
    canProvision,
    canConfigureOptions,
    canClone,
    canManageFirewall,
    canVerifyFirewall,
    privileges: Array.from(privileges).sort()
  };
}

/**
 * Create a termproxy session (xterm.js console) for a VM/CT.
 * Returns ticket, port and user needed to open the websocket.
 */
async function createTermProxy(clusterUrl, apiToken, node, type, vmid) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const kind = type === 'lxc' ? 'lxc' : 'qemu';
  const response = await client.post(`/api2/json/nodes/${node}/${kind}/${vmid}/termproxy`, {});
  ensureSuccess(response, 'Konsole konnte nicht geöffnet werden:');
  const data = response.data?.data || {};
  return { ticket: data.ticket, port: data.port, user: data.user };
}

/**
 * List online cluster nodes with the live capacity values used by the
 * self-service scheduler. Keep freeMem for older callers, but also expose the
 * absolute and relative RAM/CPU values so placement can evaluate the state
 * after the requested container has been added instead of only comparing the
 * number of currently free bytes.
 */
async function getOnlineNodes(clusterUrl, apiToken) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const response = await client.get('/api2/json/cluster/resources');
  ensureSuccess(response, 'Proxmox Node-Abfrage fehlgeschlagen:');
  const resources = response.data?.data || [];
  // 1.3.142: RAM promised to running guests (their limits), not only what they
  // use right now. A game server that just started uses little RAM but will
  // grow into its full limit a few minutes later.
  const committed = new Map();
  for (const item of resources) {
    if (!['lxc', 'qemu'].includes(item.type) || item.status !== 'running' || Number(item.template || 0) === 1) continue;
    committed.set(item.node, (committed.get(item.node) || 0) + Math.max(Number(item.maxmem || 0), 0));
  }
  const nodes = resources
    .filter(item => item.type === 'node' && item.status === 'online')
    .map(item => {
      const usedMem = Math.max(Number(item.mem || 0), 0);
      const maxMem = Math.max(Number(item.maxmem || 0), 0);
      const freeMem = Math.max(maxMem - usedMem, 0);
      return {
        node: item.node,
        usedMem,
        maxMem,
        freeMem,
        committedMem: committed.get(item.node) || 0,
        memoryUsage: maxMem > 0 ? usedMem / maxMem : 1,
        cpuUsage: Math.max(Number(item.cpu || 0), 0),
        maxCpu: Math.max(Number(item.maxcpu || 0), 0)
      };
    })
    .sort((a, b) => {
      const memoryDelta = a.memoryUsage - b.memoryUsage;
      if (Math.abs(memoryDelta) > 0.0001) return memoryDelta;
      const cpuDelta = a.cpuUsage - b.cpuUsage;
      if (Math.abs(cpuDelta) > 0.0001) return cpuDelta;
      return b.freeMem - a.freeMem;
    });
  return nodes;
}


/**
 * Lightweight node health list used by the background monitoring loop.
 * Unlike getClusterDashboardStats this intentionally avoids per-node sensor,
 * storage and status requests so infrastructure checks stay inexpensive.
 */
async function getClusterNodes(clusterUrl, apiToken) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const response = await client.get('/api2/json/cluster/resources?type=node');
  ensureSuccess(response, 'Proxmox Node-Abfrage fehlgeschlagen:');
  return (response.data?.data || [])
    .filter(item => item.type === 'node' && item.node)
    .map(item => ({ node: String(item.node), status: String(item.status || 'unknown') }))
    .sort((a, b) => a.node.localeCompare(b.node, undefined, { numeric: true }));
}


function safeNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function percentOf(value, max) {
  const used = safeNumber(value);
  const total = safeNumber(max);
  if (!total) return 0;
  return Math.min(Math.max((used / total) * 100, 0), 100);
}

function normalizeTemperatureValue(value) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value > -50 && value < 150 ? value : null;
  }

  if (typeof value === 'string') {
    const match = value.trim().match(/(-?\d+(?:\.\d+)?)\s*(?:°?\s*c|celsius)?/i);
    if (!match) return null;
    const parsed = Number(match[1]);
    return Number.isFinite(parsed) && parsed > -50 && parsed < 150 ? parsed : null;
  }

  return null;
}

function buildTemperatureSummary(values, source = 'proxmox') {
  const clean = (values || [])
    .map(normalizeTemperatureValue)
    .filter(value => value !== null);

  if (!clean.length) return null;

  const max = Math.max(...clean);
  const avg = clean.reduce((sum, value) => sum + value, 0) / clean.length;
  return {
    current: avg,
    max,
    count: clean.length,
    source
  };
}

function mergeTemperatureSummaries(...summaries) {
  const values = [];
  let source = '';

  summaries.filter(Boolean).forEach(summary => {
    if (summary.current !== undefined && summary.current !== null) values.push(summary.current);
    if (summary.max !== undefined && summary.max !== null) values.push(summary.max);
    if (!source && summary.source) source = summary.source;
  });

  return buildTemperatureSummary(values, source || 'proxmox');
}

function collectSensorTemperatures(value, list = [], trustedThermalState = false, parentKey = '') {
  if (value === null || value === undefined) return list;

  const keyName = String(parentKey || '').toLowerCase();
  const isTemperatureContext = trustedThermalState || /(temp|thermal|temperature|core|package|cpu|tctl|tdie|composite)/i.test(keyName);
  const isSensorReadingKey = /(temp|thermal|temperature)/i.test(keyName) && !/(crit|max|high|alarm|label|offset|lowest|highest|limit)/i.test(keyName);

  if (typeof value !== 'object') {
    const parsed = normalizeTemperatureValue(value);
    if (parsed !== null && (trustedThermalState || isSensorReadingKey || (isTemperatureContext && typeof value === 'string' && /(?:°?\s*c|celsius)/i.test(value)))) {
      list.push(parsed);
    }
    return list;
  }

  if (Array.isArray(value)) {
    value.forEach(item => collectSensorTemperatures(item, list, trustedThermalState, parentKey));
    return list;
  }

  Object.entries(value).forEach(([key, entry]) => {
    const childKey = String(key || '').toLowerCase();
    const childTrusted = trustedThermalState || /thermalstate|thermal_state/.test(childKey);

    if (entry && typeof entry === 'object') {
      const candidates = [entry.input, entry.value, entry.current, entry.temp, entry.temperature, entry.reading];
      candidates.forEach(candidate => {
        const parsed = normalizeTemperatureValue(candidate);
        if (parsed !== null && (childTrusted || /(temp|thermal|temperature|current|input|value|reading)/i.test(childKey))) {
          list.push(parsed);
        }
      });
    }

    collectSensorTemperatures(entry, list, childTrusted, childKey);
  });

  return list;
}

function extractStatusTemperatures(status) {
  const values = [];
  collectSensorTemperatures(status?.thermalstate, values, true, 'thermalstate');
  collectSensorTemperatures(status?.thermal_state, values, true, 'thermal_state');
  collectSensorTemperatures(status?.sensors, values, false, 'sensors');
  return buildTemperatureSummary(values, 'node-status');
}

async function getNodeSensors(client, node) {
  const endpoints = [
    `/api2/json/nodes/${node}/sensors`,
    `/api2/json/nodes/${node}/hardware/sensors`
  ];

  for (const endpoint of endpoints) {
    const response = await client.get(endpoint);
    if (response.status < 200 || response.status >= 300) continue;
    const values = collectSensorTemperatures(response.data?.data || [], [], false, 'sensors');
    const summary = buildTemperatureSummary(values, endpoint.includes('hardware') ? 'hardware-sensors' : 'sensors');
    if (summary) return summary;
  }

  return null;
}

function storageContentTokens(value) {
  return new Set(String(value || '')
    .toLowerCase()
    .split(/[\s,;]+/)
    .map(token => token.trim())
    .filter(Boolean));
}

function isCephStorageType(type) {
  return ['rbd', 'cephfs'].includes(String(type || '').toLowerCase());
}

function isDedicatedBackupStorage(item) {
  const type = String(item?.type || '').toLowerCase();
  const name = String(item?.storage || '').toLowerCase();
  const content = storageContentTokens(item?.content);

  // Proxmox Backup Server storage is always backup capacity and must never be
  // mixed into the VM/container storage total shown on the health dashboard.
  if (type === 'pbs') return true;

  // A storage whose configured content is only backup/snippets is a dedicated
  // backup target. Do not exclude "local" just because it can ALSO hold
  // backups; default local storage commonly contains backup + ISO + templates.
  const capacityContent = Array.from(content).filter(token => token !== 'snippets');
  if (capacityContent.length > 0 && capacityContent.every(token => token === 'backup')) return true;

  // Fallback for older Proxmox/API responses that omit the content field.
  // Only treat an obvious backup name as dedicated when it is on a storage
  // backend normally used as a backup target and has no workload content.
  const hasWorkloadContent = ['images', 'rootdir', 'iso', 'vztmpl'].some(token => content.has(token));
  if (!hasWorkloadContent && /(^|[-_.])(backup|pbs)([-_.]|$)/i.test(name) && ['dir', 'nfs', 'cifs'].includes(type)) return true;

  return false;
}

async function getClusterStorageConfig(client) {
  const response = await client.get('/api2/json/storage');
  if (response.status < 200 || response.status >= 300) return new Map();

  return new Map((response.data?.data || [])
    .filter(item => item && item.storage)
    .map(item => [String(item.storage), {
      storage: String(item.storage),
      type: String(item.type || ''),
      content: String(item.content || ''),
      pool: String(item.pool || ''),
      monhost: String(item.monhost || ''),
      server: String(item.server || '')
    }]));
}

async function getCephClusterStorageSummary(client) {
  const endpoints = [
    '/api2/json/cluster/ceph/df',
    '/api2/json/cluster/ceph/status'
  ];

  for (const endpoint of endpoints) {
    const response = await client.get(endpoint);
    if (response.status < 200 || response.status >= 300) continue;

    const data = response.data?.data || {};
    const candidates = [data.stats, data.pgmap, data].filter(Boolean);
    for (const stats of candidates) {
      const total = safeNumber(stats.total_bytes || stats.bytes_total || stats.total || stats.total_space || 0);
      const used = safeNumber(stats.total_used_bytes || stats.bytes_used || stats.total_used || stats.used_bytes || stats.used || 0);
      if (total <= 0) continue;

      return {
        storage: 'Ceph',
        type: 'ceph',
        shared: true,
        content: 'images,rootdir',
        used,
        total,
        percent: percentOf(used, total),
        source: endpoint.endsWith('/df') ? 'cluster-ceph-df' : 'cluster-ceph-status'
      };
    }
  }

  return null;
}

async function getNodeStorageSummary(client, node, storageConfig = new Map()) {
  const response = await client.get(`/api2/json/nodes/${node}/storage`);
  if (response.status < 200 || response.status >= 300) return { used: 0, total: 0, items: [] };

  const items = (response.data?.data || [])
    .filter(item => item && item.storage)
    .filter(item => item.enabled !== 0 && item.active !== 0 && item.status !== 'disabled')
    .map(item => {
      const config = storageConfig.get(String(item.storage)) || {};
      const total = safeNumber(item.total || item.maxdisk || 0);
      const used = safeNumber(item.used || item.disk || 0);
      const type = String(item.type || config.type || '');
      const content = String(item.content || config.content || '');
      return {
        storage: item.storage,
        type,
        content,
        pool: String(config.pool || ''),
        shared: item.shared === true || item.shared === 1 || item.shared === '1',
        managedCeph: isCephStorageType(type) && !String(config.monhost || '').trim() && !String(config.server || '').trim(),
        used,
        total,
        percent: percentOf(used, total)
      };
    })
    .filter(item => item.total > 0)
    .sort((a, b) => b.percent - a.percent);

  return {
    used: items.reduce((sum, item) => sum + item.used, 0),
    total: items.reduce((sum, item) => sum + item.total, 0),
    items
  };
}

function isSharedStorageItem(item) {
  const type = String(item?.type || '').toLowerCase();
  return item?.shared === true || item?.shared === 1 || item?.shared === '1' ||
    ['rbd', 'cephfs', 'nfs', 'cifs', 'pbs', 'iscsi', 'iscsidirect', 'glusterfs', 'zfs over iscsi'].includes(type);
}

function summarizeClusterStorage(nodes, cephSummary = null) {
  const unique = new Map();
  let hasManagedCephStorage = false;

  (nodes || []).forEach(node => {
    (node.storages || []).forEach(item => {
      const total = safeNumber(item?.total);
      if (!item || !item.storage || total <= 0 || isDedicatedBackupStorage(item)) return;

      // When Proxmox manages Ceph locally, /cluster/ceph/df is the authoritative
      // physical cluster total. Individual RBD/CephFS storages can otherwise
      // report the same backing capacity and be counted more than once.
      if (item.managedCeph && isCephStorageType(item.type) && cephSummary?.total > 0) {
        hasManagedCephStorage = true;
        return;
      }

      const storageKey = isSharedStorageItem(item)
        ? `shared:${item.storage}:${item.type || ''}`
        : `node:${node.node}:${item.storage}:${item.type || ''}`;

      if (!unique.has(storageKey)) {
        unique.set(storageKey, item);
        return;
      }

      const existing = unique.get(storageKey);
      if (safeNumber(item.total) > safeNumber(existing.total)) unique.set(storageKey, item);
    });
  });

  const items = Array.from(unique.values());
  if (hasManagedCephStorage && cephSummary?.total > 0) items.push(cephSummary);

  const used = items.reduce((sum, item) => sum + safeNumber(item.used), 0);
  const total = items.reduce((sum, item) => sum + safeNumber(item.total), 0);

  return {
    used,
    total,
    percent: percentOf(used, total),
    items
  };
}

async function getNodeStatusSummary(client, nodeResource, storageConfig = new Map()) {
  const nodeName = nodeResource.node;
  const isOnline = nodeResource.status === 'online';
  let status = {};
  let storage = { used: 0, total: 0, items: [] };
  let sensors = null;

  if (isOnline) {
    const [statusResult, storageResult, sensorResult] = await Promise.allSettled([
      client.get(`/api2/json/nodes/${nodeName}/status`),
      getNodeStorageSummary(client, nodeName, storageConfig),
      getNodeSensors(client, nodeName)
    ]);

    if (statusResult.status === 'fulfilled' && statusResult.value.status >= 200 && statusResult.value.status < 300) {
      status = statusResult.value.data?.data || {};
    }
    if (storageResult.status === 'fulfilled') storage = storageResult.value;
    if (sensorResult.status === 'fulfilled') sensors = sensorResult.value;

    const statusTemperatures = extractStatusTemperatures(status);
    if (statusTemperatures) sensors = mergeTemperatureSummaries(statusTemperatures, sensors);
  }

  const memory = status.memory || {};
  const rootfs = status.rootfs || {};
  const cpuinfo = status.cpuinfo || {};
  const cpu = safeNumber(status.cpu, safeNumber(nodeResource.cpu));
  const maxcpu = safeNumber(cpuinfo.cpus, safeNumber(nodeResource.maxcpu));
  const mem = safeNumber(memory.used, safeNumber(nodeResource.mem));
  const maxmem = safeNumber(memory.total, safeNumber(nodeResource.maxmem));
  const rootUsed = safeNumber(rootfs.used, safeNumber(nodeResource.disk));
  const rootTotal = safeNumber(rootfs.total, safeNumber(nodeResource.maxdisk));
  const uptime = safeNumber(status.uptime, safeNumber(nodeResource.uptime));

  return {
    node: nodeName,
    status: nodeResource.status || 'unknown',
    cpu,
    maxcpu,
    cpuPercent: Math.min(Math.max(cpu * 100, 0), 100),
    loadavg: Array.isArray(status.loadavg) ? status.loadavg.map(value => String(value)) : [],
    mem,
    maxmem,
    memPercent: percentOf(mem, maxmem),
    rootUsed,
    rootTotal,
    rootPercent: percentOf(rootUsed, rootTotal),
    storageUsed: storage.used,
    storageTotal: storage.total,
    storagePercent: percentOf(storage.used, storage.total),
    storages: storage.items,
    uptime,
    temperature: sensors
  };
}

async function getClusterDashboardStats(clusterUrl, apiToken) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const [response, storageConfig] = await Promise.all([
    client.get('/api2/json/cluster/resources?type=node'),
    getClusterStorageConfig(client)
  ]);
  ensureSuccess(response, 'Proxmox Node-Status konnte nicht geladen werden:');

  const nodeResources = (response.data?.data || [])
    .filter(item => item.type === 'node' && item.node)
    .sort((a, b) => String(a.node).localeCompare(String(b.node), undefined, { numeric: true }));

  const hasManagedCeph = Array.from(storageConfig.values()).some(item =>
    isCephStorageType(item.type) && !String(item.monhost || '').trim() && !String(item.server || '').trim()
  );

  const [settled, cephSummary] = await Promise.all([
    Promise.allSettled(nodeResources.map(item => getNodeStatusSummary(client, item, storageConfig))),
    hasManagedCeph ? getCephClusterStorageSummary(client) : Promise.resolve(null)
  ]);
  const nodes = settled.map((result, index) => {
    if (result.status === 'fulfilled') return result.value;
    const fallback = nodeResources[index] || {};
    return {
      node: fallback.node || 'unknown',
      status: fallback.status || 'unknown',
      cpu: safeNumber(fallback.cpu),
      maxcpu: safeNumber(fallback.maxcpu),
      cpuPercent: Math.min(Math.max(safeNumber(fallback.cpu) * 100, 0), 100),
      loadavg: [],
      mem: safeNumber(fallback.mem),
      maxmem: safeNumber(fallback.maxmem),
      memPercent: percentOf(fallback.mem, fallback.maxmem),
      rootUsed: safeNumber(fallback.disk),
      rootTotal: safeNumber(fallback.maxdisk),
      rootPercent: percentOf(fallback.disk, fallback.maxdisk),
      storageUsed: 0,
      storageTotal: 0,
      storagePercent: 0,
      storages: [],
      uptime: safeNumber(fallback.uptime),
      temperature: null,
      error: result.reason?.message || 'Node status unavailable'
    };
  });

  const totals = nodes.reduce((acc, node) => {
    acc.nodes += 1;
    if (node.status === 'online') acc.online += 1;
    acc.cpuPercentSum += safeNumber(node.cpuPercent);
    acc.cpuSamples += node.status === 'online' ? 1 : 0;
    acc.mem += safeNumber(node.mem);
    acc.maxmem += safeNumber(node.maxmem);
    acc.rootUsed += safeNumber(node.rootUsed);
    acc.rootTotal += safeNumber(node.rootTotal);
    return acc;
  }, { nodes: 0, online: 0, cpuPercentSum: 0, cpuSamples: 0, mem: 0, maxmem: 0, rootUsed: 0, rootTotal: 0 });

  const clusterStorage = summarizeClusterStorage(nodes, cephSummary);
  const responseNodes = nodes.map(node => ({
    ...node,
    storages: Array.isArray(node.storages) ? node.storages.slice(0, 4) : []
  }));

  return {
    nodes: responseNodes,
    totals: {
      nodes: totals.nodes,
      online: totals.online,
      cpuPercent: totals.cpuSamples ? totals.cpuPercentSum / totals.cpuSamples : 0,
      mem: totals.mem,
      maxmem: totals.maxmem,
      memPercent: percentOf(totals.mem, totals.maxmem),
      rootUsed: totals.rootUsed,
      rootTotal: totals.rootTotal,
      rootPercent: percentOf(totals.rootUsed, totals.rootTotal),
      storageUsed: clusterStorage.used,
      storageTotal: clusterStorage.total,
      storagePercent: clusterStorage.percent
    }
  };
}

/**
 * LXC templates available on a template storage of a node.
 */
async function getNodeTemplates(clusterUrl, apiToken, node, storage) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const response = await client.get(`/api2/json/nodes/${node}/storage/${storage}/content?content=vztmpl`);
  if (response.status < 200 || response.status >= 300) return [];
  return (response.data?.data || []).map(item => ({
    volid: item.volid,
    name: String(item.volid || '').split('/').pop()
  }));
}

/**
 * Prepared Proxmox LXC templates. These are existing CTs converted to a
 * template and are provisioned exclusively through a full clone.
 */
async function getPreparedLxcTemplates(clusterUrl, apiToken) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const resources = await getClusterResources(clusterUrl, apiToken);
  const templates = resources.filter(item => item.type === 'lxc' && Number(item.template) === 1);
  const result = [];

  for (const item of templates) {
    try {
      const configResponse = await client.get(`/api2/json/nodes/${item.node}/lxc/${item.vmid}/config`);
      ensureSuccess(configResponse, 'LXC template configuration could not be read:');
      const config = configResponse.data?.data || {};
      const rootfs = parseDiskDefinition('rootfs', config.rootfs);
      const rootBytes = Number(rootfs?.maxdisk || item.maxdisk || 0);
      const minDiskGb = Math.max(4, Math.ceil(rootBytes / (1024 ** 3)) || 4);
      const name = String(config.hostname || item.name || `LXC ${item.vmid}`).trim();
      const rootStorage = rootfs?.storage || '';
      result.push({
        volid: `lxc-template:${item.node}:${item.vmid}`,
        name,
        displayName: name,
        storage: rootStorage,
        description: String(config.description || '').trim(),
        tags: String(config.tags || '').trim(),
        osFamily: formatConfiguredOs('lxc', config.ostype || 'l26'),
        osVersion: '',
        sourceType: 'lxc-template',
        sourceNode: item.node,
        sourceVmid: Number(item.vmid),
        minDiskGb
      });
    } catch (_) {
      // A single inaccessible template must not hide the remaining catalog.
    }
  }

  return result.sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/**
 * ISO images available on a storage of a node (for VM provisioning).
 */
async function getNodeIsos(clusterUrl, apiToken, node, storage, { strict = false } = {}) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const response = await client.get(`/api2/json/nodes/${node}/storage/${storage}/content?content=iso`);
  if (response.status < 200 || response.status >= 300) {
    if (strict) throw new Error(`ISO list of ${node}/${storage} could not be read (HTTP ${response.status})`);
    return [];
  }
  return (response.data?.data || []).map(item => ({
    volid: item.volid,
    name: String(item.volid || '').split('/').pop()
  }));
}

/**
 * Storages of a node, optionally filtered by a content type (iso, vztmpl, images, rootdir).
 */
async function getNodeStorages(clusterUrl, apiToken, node, contentType = null, { strict = false } = {}) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const response = await client.get(`/api2/json/nodes/${node}/storage`);
  if (response.status < 200 || response.status >= 300) {
    if (strict) throw new Error(`Storages of ${node} could not be read (HTTP ${response.status})`);
    return [];
  }
  return (response.data?.data || [])
    .filter(item => item && item.storage)
    .filter(item => item.enabled !== 0 && item.active !== 0 && item.status !== 'disabled')
    .filter(item => !contentType || String(item.content || '').split(',').map(value => value.trim()).includes(contentType))
    .map(item => ({
      storage: item.storage,
      content: item.content,
      type: item.type,
      shared: Number(item.shared || 0) === 1,
      active: item.active,
      enabled: item.enabled
    }));
}

/**
 * Next free VMID within the admin-configured range, checked against live cluster IDs.
 */
async function getNextVmidInRange(clusterUrl, apiToken, min, max, reservedIds = []) {
  // 1.5.147: no range set ("Only for me" in UPC) = next free ID from 100 on, like Proxmox itself
  if (min === null || min === undefined || min === '' || max === null || max === undefined || max === '') { min = 100; max = 999999999; }
  const resources = await getClusterResources(clusterUrl, apiToken);
  const used = new Set(resources.map(item => Number(item.vmid)));
  reservedIds.forEach(id => used.add(Number(id)));

  for (let vmid = Number(min); vmid <= Number(max); vmid += 1) {
    if (!used.has(vmid)) return vmid;
  }
  throw new Error('No free VMID is available in the configured range.');
}

/**
 * Create an LXC container and return the task UPID.
 */
function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function isTransientProxmoxTransportError(error) {
  if (!error || error.response) return false;
  const code = String(error.code || '').toUpperCase();
  if (['ECONNABORTED', 'ETIMEDOUT', 'ECONNRESET', 'EPIPE', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH'].includes(code)) return true;
  return /timeout|timed out|socket hang up|network error/i.test(String(error.message || ''));
}

async function waitForProxmoxTask(client, node, upid, timeoutMs = 180000) {
  if (!upid) return;
  const deadline = Date.now() + timeoutMs;
  let transientErrors = 0;

  while (Date.now() < deadline) {
    try {
      const remaining = Math.max(deadline - Date.now(), 1000);
      const response = await client.get(`/api2/json/nodes/${node}/tasks/${encodeURIComponent(upid)}/status`, {
        timeout: Math.min(PROXMOX_TASK_POLL_REQUEST_TIMEOUT_MS, remaining)
      });
      ensureSuccess(response, 'Proxmox Task-Status konnte nicht gelesen werden:');
      transientErrors = 0;
      const task = response.data?.data || {};
      if (task.status === 'stopped') {
        if (task.exitstatus && task.exitstatus !== 'OK') {
          throw new Error(`Proxmox task failed: ${task.exitstatus}`);
        }
        return;
      }
    } catch (error) {
      if (!isTransientProxmoxTransportError(error)) throw error;
      transientErrors += 1;
      // A single slow Proxmox status request must never be interpreted as a
      // failed provisioning task. Keep polling until the task deadline; the
      // next request normally succeeds once pvedaemon/storage pressure clears.
      if (Date.now() >= deadline) break;
      await delay(Math.min(1000 + transientErrors * 500, 5000));
      continue;
    }
    await delay(1000);
  }

  const timeoutError = new Error('Proxmox task status could not be confirmed before the provisioning deadline');
  timeoutError.remoteStateUnknown = true;
  throw timeoutError;
}

function ipv4ToLong(ip) {
  const parts = String(ip || '').split('.').map(Number);
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}

function longToIpv4(value) {
  const num = Number(value) >>> 0;
  return [(num >>> 24) & 255, (num >>> 16) & 255, (num >>> 8) & 255, num & 255].join('.');
}

function ipv4NetworkCidr(ip, prefix) {
  const value = ipv4ToLong(ip);
  const bits = Number(prefix);
  if (value === null || !Number.isInteger(bits) || bits < 0 || bits > 32) return null;
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return `${longToIpv4(value & mask)}/${bits}`;
}

function ipv4InCidr(ip, cidr) {
  const [network, prefixValue] = String(cidr || '').split('/');
  const value = ipv4ToLong(ip);
  const networkValue = ipv4ToLong(network);
  const prefix = Number(prefixValue);
  if (value === null || networkValue === null || !Number.isInteger(prefix) || prefix < 0 || prefix > 32) return false;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (value & mask) === (networkValue & mask);
}

function normalizeDnsServers(value) {
  const configured = String(value || process.env.SELF_SERVICE_DNS_SERVERS || '1.1.1.1 1.0.0.1')
    .split(/[\s,;]+/)
    .map(item => item.trim())
    .filter(Boolean);
  const nonPublicRanges = [
    '0.0.0.0/8',
    '10.0.0.0/8',
    '100.64.0.0/10',
    '127.0.0.0/8',
    '169.254.0.0/16',
    '172.16.0.0/12',
    '192.168.0.0/16',
    '224.0.0.0/4',
    '240.0.0.0/4'
  ];
  const valid = configured.filter(item => (
    ipv4ToLong(item) !== null && !nonPublicRanges.some(range => ipv4InCidr(item, range))
  ));
  if (configured.length === 0 || valid.length !== configured.length) {
    throw new Error('Self-service DNS servers must be public IPv4 addresses');
  }
  return Array.from(new Set(valid)).slice(0, 3);
}

// 1.5.146: DNS servers the owner entered in "Only for me" (private ones allowed, empty = Proxmox/host default)
function normalizeCustomDnsServers(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(/[\s,;]+/);
  return Array.from(new Set(list.map(item => String(item || '').trim()).filter(item => ipv4ToLong(item) !== null))).slice(0, 3);
}

// 1.5.146: bridges of a node for the create form ("Only for me")
async function getNodeBridges(clusterUrl, apiToken, node) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const ifaces = await getNodeNetworks(client, node);
  return ifaces
    .filter(iface => iface && (iface.type === 'bridge' || iface.type === 'OVSBridge') && iface.iface)
    .map(iface => ({
      name: iface.iface,
      cidr: String(iface.cidr || (iface.address && iface.netmask ? `${iface.address}/${nodeIfacePrefix(iface)}` : '') || ''),
      gateway: isUsableIpv4(iface.gateway) ? stripCidrAddress(iface.gateway) : '',
      vlanAware: Number(iface['bridge_vlan_aware'] || 0) === 1,
      comment: String(iface.comments || '').trim().slice(0, 80)
    }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

function normalizeBlockedDestinations(value) {
  const values = Array.isArray(value)
    ? value
    : String(value || process.env.SELF_SERVICE_BLOCKED_NETWORKS || '')
      .split(/[\s,;]+/);

  return Array.from(new Set(values
    .map(item => String(item || '').trim())
    .filter(item => {
      if (!item) return false;
      const [network, prefixValue] = item.split('/');
      const prefix = prefixValue === undefined ? 32 : Number(prefixValue);
      return ipv4ToLong(network) !== null && Number.isInteger(prefix) && prefix >= 0 && prefix <= 32;
    })
    .map(item => item.includes('/') ? item : `${item}/32`)));
}

function getIsolationDestinations(ip, prefix, additionalDestinations = []) {
  const privateAndLocalRanges = [
    '0.0.0.0/8',
    '10.0.0.0/8',
    '100.64.0.0/10',
    '127.0.0.0/8',
    '169.254.0.0/16',
    '172.16.0.0/12',
    '192.168.0.0/16',
    '224.0.0.0/4',
    '240.0.0.0/4'
  ];
  const guestNetwork = ipv4NetworkCidr(ip, prefix);
  const configuredBlocks = normalizeBlockedDestinations(additionalDestinations);
  const environmentBlocks = normalizeBlockedDestinations(process.env.SELF_SERVICE_BLOCKED_NETWORKS || '');
  return Array.from(new Set([
    guestNetwork,
    ...privateAndLocalRanges,
    ...configuredBlocks,
    ...environmentBlocks
  ].filter(Boolean)));
}

async function getClusterFirewallStatus(clusterUrl, apiToken) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const response = await client.get('/api2/json/cluster/firewall/options');
  if (response.status < 200 || response.status >= 300) {
    throw new Error('Proxmox datacenter firewall status could not be verified');
  }
  return { enabled: Number(response.data?.data?.enable) === 1 };
}

/* 1.3.155: containers of the same owner may reach each other. Every
 * self-service container gets its own (guest-level) IP set "portal-peers" –
 * it moves with the container and is removed with it. The portal fills it
 * with the IPs of the other containers of the same owner (when the owner's
 * "own network" switch is on). An ACCEPT rule for this set sits above the
 * LAN DROP rules; an empty set matches nothing. */
const PEER_IPSET = 'portal-peers';

// 1.3.166: the firewall helpers work for containers and VMs. A client used for
// a VM carries guestKind = 'qemu'; everything else stays on the LXC path.
function guestPath(client, node, vmid) {
  return `/api2/json/nodes/${node}/${client.guestKind === 'qemu' ? 'qemu' : 'lxc'}/${vmid}`;
}

function guestClient(clusterUrl, apiToken, kind = 'lxc', timeout = undefined) {
  const client = timeout ? createProxmoxClient(clusterUrl, apiToken, timeout) : createProxmoxClient(clusterUrl, apiToken);
  client.guestKind = kind === 'qemu' ? 'qemu' : 'lxc';
  return client;
}

// 1.5.113: "Only for me" creates no firewall rules (portalFirewallService; PERSONAL_FIREWALL=1 keeps them).
async function portalFirewallOff() {
  try { return await require('./portalFirewallService').firewallOff(); } catch (_) { return false; }
}
const SKIPPED_ISOLATION = (options = {}) => ({ dnsServers: normalizeDnsServers(options.dnsServers), blockedDestinations: [], ownNetwork: false, skipped: true });
const PORTAL_RULE = /^(UPC|Hosting Portal):/;

/** 1.5.113: removes what the portal set up on a guest firewall (rules, IP sets) and switches the guest firewall off when no own rule is left. */
async function removePortalIsolation(clusterUrl, apiToken, node, vmid, kind = 'lxc') {
  const client = guestClient(clusterUrl, apiToken, kind);
  const base = guestPath(client, node, vmid);
  const rules = await client.get(`${base}/firewall/rules`);
  ensureSuccess(rules, 'Guest firewall rules could not be read:');
  const list = rules.data?.data || [];
  const portal = list.filter((rule) => PORTAL_RULE.test(String(rule.comment || ''))).map((rule) => Number(rule.pos)).filter(Number.isInteger).sort((a, b) => b - a);
  for (const position of portal) {
    const response = await client.delete(`${base}/firewall/rules/${position}`);
    ensureSuccess(response, 'Guest firewall rule could not be removed:');
  }
  const sets = await client.get(`${base}/firewall/ipset`);
  if (sets.status < 300) {
    for (const set of sets.data?.data || []) {
      const ours = set.name === PEER_IPSET || (set.name === 'ipfilter-net0' && PORTAL_RULE.test(String(set.comment || '')));
      if (!ours) continue;
      const members = await client.get(`${base}/firewall/ipset/${set.name}`);
      for (const member of members.data?.data || []) {
        await client.delete(`${base}/firewall/ipset/${set.name}/${encodeURIComponent(String(member.cidr || ''))}`).catch(() => null);
      }
      await client.delete(`${base}/firewall/ipset/${set.name}`).catch(() => null);
    }
  }
  const ownRulesLeft = list.length - portal.length;
  const options = ownRulesLeft > 0
    ? { policy_out: 'ACCEPT', ipfilter: 0, ...(kind === 'qemu' ? { dhcp: 1 } : {}) }
    : { enable: 0, policy_out: 'ACCEPT', ipfilter: 0, ...(kind === 'qemu' ? { dhcp: 1 } : {}) };
  const updated = await client.put(`${base}/firewall/options`, options);
  ensureSuccess(updated, 'Guest firewall options could not be changed:');
  return { removed: portal.length, ownRulesLeft };
}

async function ensurePeerIpset(client, node, vmid) {
  const list = await client.get(`${guestPath(client, node, vmid)}/firewall/ipset`);
  ensureSuccess(list, 'Container IP sets could not be read:');
  if ((list.data?.data || []).some((item) => item.name === PEER_IPSET)) return;
  const created = await client.post(`${guestPath(client, node, vmid)}/firewall/ipset`, {
    name: PEER_IPSET,
    comment: 'UPC: other containers of the same owner'
  });
  ensureSuccess(created, 'Container IP set could not be created:');
}

async function getPeerIpsetMembers(client, node, vmid) {
  const response = await client.get(`${guestPath(client, node, vmid)}/firewall/ipset/${PEER_IPSET}`);
  if (response.status === 404 || response.status === 500 || response.status === 400) return null;
  ensureSuccess(response, 'Container IP set could not be read:');
  return (response.data?.data || []).map((item) => String(item.cidr || '').replace(/\/32$/, '')).filter(Boolean);
}

/** Makes the peer IP set of one container contain exactly the given IPv4 addresses. */
async function syncPeerIpset(clusterUrl, apiToken, node, vmid, ips, kind = 'lxc') {
  if (await portalFirewallOff()) return { skipped: true };
  const client = guestClient(clusterUrl, apiToken, kind);
  const current = await getPeerIpsetMembers(client, node, vmid);
  if (current === null) return { skipped: true };
  const wanted = Array.from(new Set((ips || []).map((ip) => String(ip || '').split('/')[0].trim()).filter((ip) => ipv4ToLong(ip) !== null)));
  const add = wanted.filter((ip) => !current.includes(ip));
  const remove = current.filter((ip) => !wanted.includes(ip));
  for (const ip of add) {
    const response = await client.post(`${guestPath(client, node, vmid)}/firewall/ipset/${PEER_IPSET}`, { cidr: ip, comment: 'UPC: same owner' });
    ensureSuccess(response, 'IP could not be added to the container IP set:');
  }
  for (const ip of remove) {
    let response = await client.delete(`${guestPath(client, node, vmid)}/firewall/ipset/${PEER_IPSET}/${encodeURIComponent(ip)}`);
    if (response.status >= 400) response = await client.delete(`${guestPath(client, node, vmid)}/firewall/ipset/${PEER_IPSET}/${encodeURIComponent(`${ip}/32`)}`);
    ensureSuccess(response, 'IP could not be removed from the container IP set:');
  }
  return { added: add.length, removed: remove.length, total: wanted.length };
}

async function addContainerFirewallRule(client, node, vmid, rule, pos = undefined) {
  // 1.3.134: Proxmox PREPENDS new rules unless "pos" is given. Without it the
  // final "allow public internet" rule ended up first and allowed everything.
  const response = await client.post(`${guestPath(client, node, vmid)}/firewall/rules`, {
    enable: 1,
    iface: 'net0',
    ...rule,
    ...(Number.isInteger(pos) ? { pos } : {})
  });
  ensureSuccess(response, 'Container-Firewallregel konnte nicht erstellt werden:');
}

/** The "allow internet" rule must be the very last rule, after every DROP. */
async function isolationOrderValid(client, node, vmid, expectedCount = 0) {
  const response = await client.get(`${guestPath(client, node, vmid)}/firewall/rules`);
  ensureSuccess(response, 'Container firewall rules could not be verified:');
  const rules = (response.data?.data || []).slice().sort((a, b) => Number(a.pos) - Number(b.pos));
  if (expectedCount && rules.length !== expectedCount) return false;
  const last = rules[rules.length - 1];
  const lastIsAllow = last && String(last.action).toUpperCase() === 'ACCEPT' && String(last.dest) === '0.0.0.0/0';
  const firstDrop = rules.findIndex((rule) => String(rule.action).toUpperCase() === 'DROP');
  // Before the first DROP only DNS and (1.3.155) the "own containers" rule are allowed.
  const dnsBeforeDrops = rules.slice(0, Math.max(firstDrop, 0)).every((rule) => String(rule.dport || '') === '53'
    || (String(rule.action).toUpperCase() === 'ACCEPT' && String(rule.dest || '').includes(PEER_IPSET)));
  return Boolean(lastIsAllow && firstDrop !== -1 && dnsBeforeDrops);
}

async function verifyIsolationOrder(client, node, vmid, expectedCount = 0) {
  if (!(await isolationOrderValid(client, node, vmid, expectedCount))) {
    const response = await client.get(`${guestPath(client, node, vmid)}/firewall/rules`).catch(() => null);
    const rules = (response?.data?.data || []).slice().sort((a, b) => Number(a.pos) - Number(b.pos));
    const describe = (rule) => (rule ? `${rule.action} ${rule.dest || 'any'}${rule.dport ? `:${rule.dport}` : ''}` : '—');
    throw new Error(`Container firewall rules are in the wrong order – isolation could not be guaranteed (found ${rules.length}/${expectedCount} rules, first: ${describe(rules[0])}, last: ${describe(rules[rules.length - 1])})`);
  }
}

/**
 * 1.3.134: rebuild the isolation of an existing self-service container (repairs
 * containers created while rules were applied in the wrong order).
 */
async function reapplyContainerIsolation(clusterUrl, apiToken, node, vmid, { blockedDestinations = [] } = {}) {
  if (await portalFirewallOff()) return SKIPPED_ISOLATION();
  const client = createProxmoxClient(clusterUrl, apiToken);
  const configResponse = await client.get(`/api2/json/nodes/${node}/lxc/${vmid}/config`);
  ensureSuccess(configResponse, 'Container configuration could not be read:');
  const config = configResponse.data?.data || {};
  const net0 = String(config.net0 || '');
  const ipMatch = net0.match(/(?:^|,)ip=([0-9.]+)\/(\d{1,2})/);
  if (!ipMatch) throw new Error('Container has no static IPv4 address on net0');
  if (!/(?:^|,)firewall=1(?:,|$)/.test(net0)) {
    const fixed = net0.replace(/(?:^|,)firewall=\d/, '') + ',firewall=1';
    const setNet = await client.put(`/api2/json/nodes/${node}/lxc/${vmid}/config`, { net0: fixed.replace(/^,/, '') });
    ensureSuccess(setNet, 'Container firewall flag could not be enabled on net0:');
  }
  const nodeAddresses = await getClusterNodeAddresses(clusterUrl, apiToken).catch(() => []);
  return applyInternetOnlyIsolation(client, node, vmid, {
    ip: ipMatch[1],
    ipPrefix: Number(ipMatch[2]),
    dnsServers: (() => { try { return normalizeDnsServers(String(config.nameserver || '').trim() || undefined).join(' '); } catch (_) { return undefined; } })(),
    blockedDestinations: [...nodeAddresses, ...blockedDestinations]
  });
}

/**
 * 1.3.167: rebuild the isolation of a self-service VM. VMs have no IP in their
 * Proxmox config, so the portal-assigned address is passed in and pinned via
 * the "ipfilter-net0" set.
 */
/**
 * 1.4.17: graphics adapter of a VM. VirtIO-GPU (and QXL with driver) has a
 * hardware cursor that QEMU sends to noVNC – the mouse is then drawn in the
 * browser without delay. std VGA draws it into the picture (laggy).
 */
async function getVmDisplay(clusterUrl, apiToken, node, vmid) {
  const client = guestClient(clusterUrl, apiToken, 'qemu');
  const response = await client.get(`${guestPath(client, node, vmid)}/pending`);
  ensureSuccess(response, 'VM configuration could not be read:');
  const entries = response.data?.data || [];
  const vga = entries.find((item) => item.key === 'vga') || {};
  const ostype = String((entries.find((item) => item.key === 'ostype') || {}).value || '');
  const current = String(vga.value || 'std').split(',')[0] || 'std';
  const pending = vga.pending !== undefined ? String(vga.pending || 'std').split(',')[0] : (vga.delete ? 'std' : null);
  return { current, pending, windows: /^w/.test(ostype) };
}

async function setVmDisplay(clusterUrl, apiToken, node, vmid, vga) {
  if (!['virtio', 'std'].includes(vga)) throw new Error('Unsupported display type');
  const client = guestClient(clusterUrl, apiToken, 'qemu');
  const response = await client.put(`${guestPath(client, node, vmid)}/config`, { vga });
  ensureSuccess(response, 'VM display could not be changed:');
  return true;
}

/**
 * 1.4.30: hard restart (stop + start) so pending hardware changes such as the
 * display apply even when the guest ignores the ACPI reboot request (Windows
 * during setup does). Like pulling the plug – unsaved data in the VM is lost.
 */
async function hardRestartVm(clusterUrl, apiToken, node, vmid) {
  const client = guestClient(clusterUrl, apiToken, 'qemu');
  const current = await client.get(`${guestPath(client, node, vmid)}/status/current`);
  ensureSuccess(current, 'VM status could not be read:');
  if (current.data?.data?.status === 'running') {
    const stop = await client.post(`${guestPath(client, node, vmid)}/status/stop`, {});
    ensureSuccess(stop, 'VM could not be stopped:');
    await waitForProxmoxTask(client, node, stop.data?.data || '', 120000);
  }
  const start = await client.post(`${guestPath(client, node, vmid)}/status/start`, {});
  ensureSuccess(start, 'VM could not be started:');
  await waitForProxmoxTask(client, node, start.data?.data || '', 120000);
  return true;
}

/**
 * 1.4.33: run a command in a VM through the QEMU Guest Agent and wait for it.
 * Needs a running guest agent (Windows: virtio-win guest tools, Linux:
 * qemu-guest-agent) and the VM.Monitor / VM.GuestAgent permission.
 */
/** 1.4.52: Proxmox OS type of a VM (win11, win10, l26, …). */
async function getVmOsType(clusterUrl, apiToken, node, vmid) {
  const client = guestClient(clusterUrl, apiToken, 'qemu');
  const response = await client.get(`${guestPath(client, node, vmid)}/config`);
  ensureSuccess(response, 'VM configuration could not be read:');
  return String(response.data?.data?.ostype || '');
}

// 1.5.112: ostype from the VM config (win10, win11, w2k8 …); works also when the VM is stopped.
async function vmOsType(clusterUrl, apiToken, node, vmid) {
  const client = guestClient(clusterUrl, apiToken, 'qemu');
  const response = await client.get(`${guestPath(client, node, vmid)}/config`);
  if (response.status < 200 || response.status >= 300) return '';
  return String(response.data?.data?.ostype || '');
}

async function vmAgentOsInfo(clusterUrl, apiToken, node, vmid) {
  const client = guestClient(clusterUrl, apiToken, 'qemu');
  const response = await client.get(`${guestPath(client, node, vmid)}/agent/get-osinfo`);
  if (response.status < 200 || response.status >= 300) {
    // 1.4.147: keep the reason (not enabled, not running, missing permission) for clearer messages.
    const detail = String(response.data?.message || response.data?.errors?.message || response.statusText || '').trim();
    const error = new Error('QEMU Guest Agent is not running in the VM');
    error.code = response.status === 403 ? 'AGENT_FORBIDDEN' : 'NO_AGENT';
    error.status = response.status;
    error.detail = detail;
    throw error;
  }
  const info = response.data?.data?.result || response.data?.data || {};
  return { id: String(info.id || '').toLowerCase(), name: String(info['pretty-name'] || info.name || '') };
}

/**
 * 1.4.43: disk usage reported by the QEMU Guest Agent (guest-get-fsinfo).
 * Returns { used, total, filesystems } or null when the agent does not answer.
 * CD drives, ISO and memory file systems are ignored; each volume counts once.
 */
async function vmAgentDiskUsage(clusterUrl, apiToken, node, vmid) {
  const client = guestClient(clusterUrl, apiToken, 'qemu');
  const response = await client.get(`${guestPath(client, node, vmid)}/agent/get-fsinfo`);
  if (response.status < 200 || response.status >= 300) return null;
  const list = response.data?.data?.result || response.data?.data || [];
  if (!Array.isArray(list)) return null;
  const skip = /^(cdfs|udf|iso9660|squashfs|tmpfs|devtmpfs|overlay|ramfs|efivarfs|vfat|fat32)$/i;
  const seen = new Set();
  const filesystems = [];
  for (const item of list) {
    const total = Number(item?.['total-bytes']);
    const used = Number(item?.['used-bytes']);
    if (!Number.isFinite(total) || total <= 0 || !Number.isFinite(used)) continue;
    if (skip.test(String(item.type || ''))) continue;
    // Hidden partitions (EFI, recovery) have no mount point / drive letter.
    if (!String(item.mountpoint || '').trim()) continue;
    const key = String(item.name || item.mountpoint || '');
    if (seen.has(key)) continue;
    seen.add(key);
    filesystems.push({ mountpoint: String(item.mountpoint || item.name || ''), type: String(item.type || ''), used, total });
  }
  if (!filesystems.length) return null;
  return {
    used: filesystems.reduce((sum, item) => sum + item.used, 0),
    total: filesystems.reduce((sum, item) => sum + item.total, 0),
    filesystems
  };
}

// 1.5.4: `input` is passed as stdin ("input-data", at most 64 KB); `fast` polls quickly
// at first, for short interactive commands such as the file manager.
// 1.5.163: `lostAfter` ends the wait after that many error answers in a row for the process id (the guest
// agent was restarted and no longer knows it); the error then carries code GUEST_AGENT_LOST.
async function vmAgentExec(clusterUrl, apiToken, node, vmid, command, { timeoutMs = 60 * 60 * 1000, input = null, fast = false, lostAfter = 0 } = {}) {
  const client = guestClient(clusterUrl, apiToken, 'qemu');
  const body = { command };
  if (input !== null && input !== undefined) body['input-data'] = String(input);
  const started = await client.post(`${guestPath(client, node, vmid)}/agent/exec`, body);
  ensureSuccess(started, 'Command could not be started in the VM:');
  const pid = started.data?.data?.pid;
  if (pid === undefined || pid === null) throw new Error('The guest agent returned no process id');
  const deadline = Date.now() + timeoutMs;
  let delay = fast ? 100 : 1000;
  let failures = 0;
  while (Date.now() < deadline) {
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, delay));
    delay = fast ? Math.min(Math.round(delay * 1.5), 2000) : Math.min(delay + 500, 4000);
    // eslint-disable-next-line no-await-in-loop
    const status = await client.get(`${guestPath(client, node, vmid)}/agent/exec-status`, { params: { pid } }).catch(() => null);
    const data = status?.data?.data;
    if (status && status.status >= 300) failures += 1; else if (status) failures = 0;
    if (lostAfter > 0 && failures >= lostAfter) {
      const lost = new Error('The guest agent in the VM was restarted while the command was running');
      lost.code = 'GUEST_AGENT_LOST';
      throw lost;
    }
    if (data && data.exited) {
      return { exitcode: Number(data.exitcode ?? -1), out: String(data['out-data'] || ''), err: String(data['err-data'] || ''), truncated: !!(data['out-truncated'] || data['err-truncated']) };
    }
  }
  throw new Error('The command in the VM did not finish in time');
}

/**
 * 1.5.4: writes base64 content (at most 61440 characters) into a file in the VM through
 * the QEMU Guest Agent. The file manager uses it for parts of small files, so a Windows
 * VM needs no connection to the portal for them.
 */
async function vmAgentFileWrite(clusterUrl, apiToken, node, vmid, file, base64Content) {
  const client = guestClient(clusterUrl, apiToken, 'qemu');
  const response = await client.post(`${guestPath(client, node, vmid)}/agent/file-write`, { file, content: base64Content, encode: 0 });
  ensureSuccess(response, 'The file could not be written in the VM:');
}

async function reapplyVmIsolation(clusterUrl, apiToken, node, vmid, { ip, ipPrefix = 24, blockedDestinations = [] } = {}) {
  if (await portalFirewallOff()) return SKIPPED_ISOLATION();
  if (ipv4ToLong(String(ip || '').split('/')[0]) === null) throw new Error('VM has no portal IPv4 address');
  const cleanIp = String(ip).split('/')[0];
  const client = guestClient(clusterUrl, apiToken, 'qemu');
  const configResponse = await client.get(`${guestPath(client, node, vmid)}/config`);
  ensureSuccess(configResponse, 'VM configuration could not be read:');
  const net0 = String(configResponse.data?.data?.net0 || '');
  if (!net0) throw new Error('VM has no network interface net0');
  if (!/(?:^|,)firewall=1(?:,|$)/.test(net0)) {
    const fixed = `${net0.replace(/(?:^|,)firewall=\d/, '')},firewall=1`.replace(/^,/, '');
    const setNet = await client.put(`${guestPath(client, node, vmid)}/config`, { net0: fixed });
    ensureSuccess(setNet, 'VM firewall flag could not be enabled on net0:');
  }
  const sets = await client.get(`${guestPath(client, node, vmid)}/firewall/ipset`);
  ensureSuccess(sets, 'VM IP sets could not be read:');
  if (!(sets.data?.data || []).some((item) => item.name === 'ipfilter-net0')) {
    const created = await client.post(`${guestPath(client, node, vmid)}/firewall/ipset`, { name: 'ipfilter-net0', comment: 'UPC: assigned address' });
    ensureSuccess(created, 'VM IP filter could not be created:');
  }
  const members = await client.get(`${guestPath(client, node, vmid)}/firewall/ipset/ipfilter-net0`);
  ensureSuccess(members, 'VM IP filter could not be read:');
  const present = (members.data?.data || []).map((item) => String(item.cidr || '').replace(/\/32$/, ''));
  for (const other of present.filter((value) => value && value !== cleanIp)) {
    await client.delete(`${guestPath(client, node, vmid)}/firewall/ipset/ipfilter-net0/${encodeURIComponent(other)}`).catch(() => null);
  }
  if (!present.includes(cleanIp)) {
    const member = await client.post(`${guestPath(client, node, vmid)}/firewall/ipset/ipfilter-net0`, { cidr: cleanIp, comment: 'UPC: assigned address' });
    ensureSuccess(member, 'VM IP filter could not be filled:');
  }
  const nodeAddresses = await getClusterNodeAddresses(clusterUrl, apiToken).catch(() => []);
  return applyInternetOnlyIsolation(client, node, vmid, {
    ip: cleanIp, ipPrefix: Number(ipPrefix) || 24, blockedDestinations: [...nodeAddresses, ...blockedDestinations]
  });
}

async function getClusterNodeAddresses(clusterUrl, apiToken) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const addresses = new Set();

  try {
    const clusterStatus = await client.get('/api2/json/cluster/status');
    ensureSuccess(clusterStatus, 'Proxmox Cluster-Status konnte nicht gelesen werden:');
    for (const item of clusterStatus.data?.data || []) {
      if (item.type === 'node' && ipv4ToLong(item.ip) !== null) addresses.add(item.ip);
    }
  } catch (_) {
    // The configured API endpoint is still added below when it is an IPv4 address.
  }

  try {
    const hostname = new URL(clusterUrl).hostname;
    if (ipv4ToLong(hostname) !== null) addresses.add(hostname);
  } catch (_) { /* invalid URLs are handled by the normal Proxmox client path */ }

  return Array.from(addresses);
}

async function applyInternetOnlyIsolation(client, node, vmid, options) {
  if (await portalFirewallOff()) return SKIPPED_ISOLATION(options);
  // The Datacenter firewall is never disabled or modified here. The portal
  // enables only this container firewall and applies an outbound allow-list.
  const firewallOptions = await client.put(`${guestPath(client, node, vmid)}/firewall/options`, {
    enable: 1,
    policy_in: 'ACCEPT',
    policy_out: 'DROP',
    // ipfilter pins each interface to the IP(s) configured in the container's
    // network config (Proxmox auto-populates ipfilter-net0). Even if a root user
    // inside the container changes its IP, packets with a different source IP are
    // dropped at the bridge, so the assigned IP cannot be spoofed or swapped for
    // another container's address. macfilter (on by default) blocks MAC spoofing.
    ipfilter: 1,
    macfilter: 1,
    // 1.4.16: VMs (from ISO) must use their portal IP. A DHCP server in the
    // network would otherwise hand out a random address that ipfilter then
    // blocks, so DHCP is switched off for VMs. Containers are unaffected –
    // Proxmox configures their static IP directly.
    ...(client.guestKind === 'qemu' ? { dhcp: 0 } : {})
  });
  ensureSuccess(firewallOptions, 'Container-Firewall konnte nicht aktiviert werden:');

  // 1.3.135: build the complete, ordered rule list first. Proxmox inserts a new
  // rule at the TOP of the list (the "pos" parameter is ignored on create), so
  // the rules are added in reverse order. If a Proxmox version appends instead,
  // the order check below detects it and the rules are written forward.
  const dnsServers = normalizeDnsServers(options.dnsServers);
  const blockedDestinations = getIsolationDestinations(
    options.ip,
    options.ipPrefix,
    options.blockedDestinations || []
  );
  // 1.3.155: IP set for the other containers of the same owner. Without it
  // (old Proxmox, missing permission) the container is simply fully isolated.
  let peerSet = false;
  try { await ensurePeerIpset(client, node, vmid); peerSet = true; }
  catch (error) { console.warn(`Own-network IP set for CT ${vmid} unavailable – full isolation only: ${error.message}`); }

  const buildOrdered = (peerDest) => {
    const ordered = [];
    // 1.4.16: VMs never ask a DHCP server (see above) – explicit rule as well.
    if (client.guestKind === 'qemu') {
      ordered.push({ type: 'out', action: 'DROP', proto: 'udp', dport: '67', comment: 'UPC: no DHCP – VM uses its assigned static IP' });
    }
    for (const dns of dnsServers) {
      ordered.push({ type: 'out', action: 'ACCEPT', dest: dns, proto: 'udp', dport: '53', comment: 'UPC: allow external DNS' });
      ordered.push({ type: 'out', action: 'ACCEPT', dest: dns, proto: 'tcp', dport: '53', comment: 'UPC: allow external DNS over TCP' });
    }
    if (peerDest) ordered.push({ type: 'out', action: 'ACCEPT', dest: peerDest, comment: 'UPC: allow other containers of the same owner' });
    for (const destination of blockedDestinations) {
      ordered.push({ type: 'out', action: 'DROP', dest: destination, comment: 'UPC: block host, guests and non-public IPv4 networks' });
    }
    ordered.push({ type: 'out', action: 'DROP', dest: '::/0', comment: 'UPC: block all IPv6 egress' });
    // Rules are evaluated top-down before the default DROP policy. This last rule
    // permits public IPv4 destinations only after all local and lateral ones were dropped.
    ordered.push({ type: 'out', action: 'ACCEPT', dest: '0.0.0.0/0', comment: 'UPC: allow public IPv4 internet access' });
    return ordered;
  };

  const writeRules = async (list) => {
    await clearContainerFirewallRules(client, node, vmid);
    for (const rule of list) await addContainerFirewallRule(client, node, vmid, rule);
  };
  const applyOrdered = async (ordered) => {
    await writeRules(ordered.slice().reverse());
    if (!(await isolationOrderValid(client, node, vmid, ordered.length))) {
      await writeRules(ordered);
    }
    await verifyIsolationOrder(client, node, vmid, ordered.length);
  };
  // Proxmox versions name guest IP sets "+portal-peers" or "+guest/portal-peers".
  const attempts = peerSet ? [`+${PEER_IPSET}`, `+guest/${PEER_IPSET}`, null] : [null];
  let lastError = null;
  for (const peerDest of attempts) {
    try {
      await applyOrdered(buildOrdered(peerDest));
      return { dnsServers, blockedDestinations, ownNetwork: !!peerDest };
    } catch (error) {
      lastError = error;
      if (peerDest) console.warn(`Own-network rule "${peerDest}" rejected for CT ${vmid}: ${error.message}`);
    }
  }
  throw lastError;
}

/**
 * Create an LXC container, apply mandatory internet-only isolation and only
 * then start it. If isolation cannot be installed, the new container is
 * removed instead of being started without the required protection.
 */
async function createLxcContainer(clusterUrl, apiToken, node, options) {
  const client = createProxmoxClient(clusterUrl, apiToken, PROVISIONING_PROXMOX_REQUEST_TIMEOUT_MS);
  const firewallStatus = await getClusterFirewallStatus(clusterUrl, apiToken);
  if (!firewallStatus.enabled && !(await portalFirewallOff())) {
    throw new Error('Proxmox datacenter firewall is disabled');
  }

  // 1.5.146: own DNS servers (also private ones) when the owner set them in "Only for me"
  const dnsServers = options.customNetwork ? normalizeCustomDnsServers(options.dnsServers) : normalizeDnsServers(options.dnsServers);
  const customFeatures = buildLxcFeatures(options.features);
  const payload = {
    vmid: options.vmid,
    hostname: options.hostname,
    ostemplate: options.ostemplate,
    storage: options.storage,
    rootfs: `${options.storage}:${options.diskGb}`,
    cores: options.cores,
    memory: options.memoryMb,
    swap: 0,
    password: options.password,
    unprivileged: 1,
    tags: Array.from(new Set(['client-lxc', ...String(options.tags || '').split(/[;,]/).map(tag => tag.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')).filter(Boolean)])).join(';'),
    features: customFeatures !== null ? customFeatures : (options.profileType === 'docker' ? 'nesting=1,keyctl=1' : 'nesting=1'),
    nameserver: dnsServers.join(' '),
    net0: buildLxcNet0(options),
    onboot: options.onboot ? 1 : 0,
    start: 0
  };
  if (!payload.features) delete payload.features;
  if (!payload.nameserver) delete payload.nameserver;
  if (options.searchDomain) payload.searchdomain = options.searchDomain;
  // 1.4.171: the user's SSH public keys for root (one per line, OpenSSH format)
  if (options.sshPublicKeys) payload['ssh-public-keys'] = String(options.sshPublicKeys);

  if (typeof options.onProgress === 'function') await options.onProgress('create');
  let response = await client.post(`/api2/json/nodes/${node}/lxc`, payload);
  // Proxmox only lets root@pam set feature flags other than nesting. API
  // tokens are rejected for keyctl=1 before anything is created, so retry
  // once with nesting only – Docker runs in unprivileged LXC with nesting.
  if (response.status === 403 && /feature flags/i.test(JSON.stringify(response.data || '') + String(response.statusText || '')) && /keyctl|fuse/.test(payload.features || '')) {
    // 1.5.146: keep nesting only if it was asked for (keyctl/fuse chosen in the form need root@pam)
    if (/nesting=1/.test(payload.features)) payload.features = 'nesting=1'; else delete payload.features;
    if (typeof options.onProgress === 'function') await options.onProgress(payload.features ? 'features' : 'featuresDropped');
    response = await client.post(`/api2/json/nodes/${node}/lxc`, payload);
  }
  ensureSuccess(response, 'Container konnte nicht erstellt werden:');
  const createUpid = response.data?.data || '';

  try {
    if (typeof options.onProgress === 'function') await options.onProgress('filesystem');
    await waitForProxmoxTask(client, node, createUpid, 600000);
    if (typeof options.onProgress === 'function') await options.onProgress('firewall');
    const isolation = await applyInternetOnlyIsolation(client, node, options.vmid, { ...options, dnsServers });
    if (typeof options.onProgress === 'function') await options.onProgress('start');
    const startResponse = await client.post(`/api2/json/nodes/${node}/lxc/${options.vmid}/status/start`, {});
    ensureSuccess(startResponse, 'Container konnte nach der Absicherung nicht gestartet werden:');
    await waitForProxmoxTask(client, node, startResponse.data?.data || '', 300000);
    return {
      upid: startResponse.data?.data || createUpid,
      createUpid,
      node,
      isolation: 'internet-only',
      dnsServers: isolation.dnsServers,
      blockedDestinations: isolation.blockedDestinations
    };
  } catch (error) {
    let cleanupSucceeded = true;
    try {
      const deleteResponse = await client.delete(`/api2/json/nodes/${node}/lxc/${options.vmid}`, {
        params: { purge: 1, force: 1 }
      });
      ensureSuccess(deleteResponse, 'Ungeschützter Container konnte nicht entfernt werden:');
      await waitForProxmoxTask(client, node, deleteResponse.data?.data || '', 300000);
    } catch (cleanupError) {
      cleanupSucceeded = false;
      console.error(`Failed to remove stopped LXC ${options.vmid} after isolation error:`, cleanupError.message);
    }
    const isolationError = new Error(cleanupSucceeded
      ? 'Container network isolation failed'
      : 'Container network isolation failed and cleanup was unsuccessful');
    isolationError.cause = error;
    throw isolationError;
  }
}

function normalizeLxcTags(...values) {
  const tags = values
    .flatMap(value => String(value || '').split(/[;,]/))
    .map(tag => tag.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, ''))
    .filter(Boolean);
  return Array.from(new Set(['client-lxc', ...tags])).join(';');
}

function buildProxmoxWebSocketUrl(clusterUrl, path, query) {
  const url = new URL(clusterUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = path;
  url.search = new URLSearchParams(query).toString();
  url.hash = '';
  return url.toString();
}

function sendTermProxyInput(socket, value) {
  const input = String(value || '');
  socket.send(`0:${Buffer.byteLength(input, 'utf8')}:${input}`);
}

/**
 * A cloned LXC already contains an /etc/shadow file. Proxmox only accepts the
 * password option while creating/restoring a container, not while updating an
 * existing LXC config. Temporarily use Proxmox cmode=shell and the authenticated
 * termproxy to run chpasswd inside the new clone without requiring node SSH.
 */
async function setClonedLxcRootPassword(client, clusterUrl, apiToken, node, vmid, password) {
  const maxAttempts = 4;
  const attemptTimeoutMs = 25000;
  const retryDelayMs = 1800;
  let lastError = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const proxyResponse = await client.post(`/api2/json/nodes/${node}/lxc/${vmid}/termproxy`, {});
      ensureSuccess(proxyResponse, 'Temporary LXC shell could not be opened:');
      const proxy = proxyResponse.data?.data || {};
      if (!proxy.ticket || !proxy.port || !proxy.user) {
        throw new Error('Temporary LXC shell did not return a complete Proxmox ticket');
      }

      const readyToken = crypto.randomBytes(12).toString('hex');
      const successToken = crypto.randomBytes(12).toString('hex');
      const failureToken = crypto.randomBytes(12).toString('hex');
      const readyMarker = `__HOSTING_PORTAL_SHELL_READY_${readyToken}__`;
      const successMarker = `__HOSTING_PORTAL_PASSWORD_OK_${successToken}__`;
      const failureMarker = `__HOSTING_PORTAL_PASSWORD_FAILED_${failureToken}__`;
      const passwordPayload = Buffer.from(`root:${String(password)}\n`, 'utf8').toString('base64');

      // First wait until the cloned container really accepts shell commands. A
      // completed Proxmox start task only means pct start has returned; systemd
      // and the LXC console can still need several seconds before the shell is
      // usable. The complete marker is assembled from two variables so PTY echo
      // cannot make us mistake the echoed probe command for a successful probe.
      const readyCommand = `ready_a='__HOSTING_PORTAL_SHELL_READY_'; ready_b='${readyToken}__'; stty -echo >/dev/null 2>&1; printf '\\n%s%s\\n' "$ready_a" "$ready_b"`;
      const passwordCommand = `ok_a='__HOSTING_PORTAL_PASSWORD_OK_'; ok_b='${successToken}__'; fail_a='__HOSTING_PORTAL_PASSWORD_FAILED_'; fail_b='${failureToken}__'; printf '%s' '${passwordPayload}' | base64 -d | chpasswd && printf '\\n%s%s\\n' "$ok_a" "$ok_b" || printf '\\n%s%s\\n' "$fail_a" "$fail_b"`;
      const target = buildProxmoxWebSocketUrl(
        clusterUrl,
        `/api2/json/nodes/${node}/lxc/${vmid}/vncwebsocket`,
        { port: proxy.port, vncticket: proxy.ticket }
      );

      await new Promise((resolve, reject) => {
        const socket = new WebSocket(target, ['binary'], {
          rejectUnauthorized: PROXMOX_TLS_VERIFY,
          headers: { Authorization: `PVEAPIToken=${apiToken}` }
        });
        let settled = false;
        let output = '';
        let shellReady = false;
        let probeTimer = null;
        let passwordTimer = null;
        const timeout = setTimeout(
          () => finish(new Error(`Temporary LXC shell was not ready in time (attempt ${attempt}/${maxAttempts})`)),
          attemptTimeoutMs
        );

        function finish(error = null) {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          if (probeTimer) clearInterval(probeTimer);
          if (passwordTimer) clearTimeout(passwordTimer);
          try { socket.close(); } catch (_) { /* noop */ }
          if (error) reject(error); else resolve();
        }

        function sendProbe() {
          if (settled || shellReady || socket.readyState !== WebSocket.OPEN) return;
          // A leading CR wakes a console that has not printed a prompt yet.
          sendTermProxyInput(socket, `\r${readyCommand}\r`);
        }

        socket.on('open', () => {
          socket.send(`${proxy.user}:${proxy.ticket}\n`);
          socket.send('1:120:34:');
          // Do not assume the shell is ready 500 ms after the websocket opens.
          // Probe repeatedly until the shell itself confirms command execution.
          setTimeout(sendProbe, 700);
          probeTimer = setInterval(sendProbe, 2200);
        });

        socket.on('message', data => {
          output = (output + (Buffer.isBuffer(data) ? data.toString('utf8') : String(data || ''))).slice(-16000);

          if (output.includes(successMarker)) {
            try { sendTermProxyInput(socket, 'exit\r'); } catch (_) { /* noop */ }
            finish();
            return;
          }
          if (output.includes(failureMarker)) {
            finish(new Error('The cloned LXC root password could not be written inside the container'));
            return;
          }

          if (!shellReady && output.includes(readyMarker)) {
            shellReady = true;
            if (probeTimer) {
              clearInterval(probeTimer);
              probeTimer = null;
            }
            // stty -echo has now actually run in the container. Only after that
            // do we send the base64 password payload, preventing it from being
            // echoed into Proxmox or portal logs.
            passwordTimer = setTimeout(() => {
              if (socket.readyState === WebSocket.OPEN) {
                sendTermProxyInput(socket, `${passwordCommand}\r`);
              } else {
                finish(new Error('Temporary LXC shell disconnected before the password command could be sent'));
              }
            }, 120);
          }
        });

        socket.on('error', error => finish(new Error(`Temporary LXC shell connection failed: ${error.message || 'unknown error'}`)));
        socket.on('close', () => {
          if (!settled) finish(new Error('Temporary LXC shell closed before the root password was applied'));
        });
      });

      return;
    } catch (error) {
      lastError = error;
      if (attempt >= maxAttempts) break;
      await new Promise(resolve => setTimeout(resolve, retryDelayMs));
    }
  }

  throw new Error(`Timed out while setting the cloned LXC root password after ${maxAttempts} attempts${lastError?.message ? `: ${lastError.message}` : ''}`);
}

async function clearContainerFirewallRules(client, node, vmid) {
  const response = await client.get(`${guestPath(client, node, vmid)}/firewall/rules`);
  ensureSuccess(response, 'Existing container firewall rules could not be read:');
  const positions = (response.data?.data || [])
    .map(rule => Number(rule.pos))
    .filter(Number.isInteger)
    .sort((a, b) => b - a);
  for (const position of positions) {
    const deleteResponse = await client.delete(`${guestPath(client, node, vmid)}/firewall/rules/${position}`);
    ensureSuccess(deleteResponse, 'Existing container firewall rule could not be removed:');
  }
}

/**
 * Create a prepared Proxmox LXC template as a full clone, overwrite all
 * customer-specific resources and network settings, then apply the portal
 * firewall policy before the clone is started.
 */
// 1.5.27: temporary snapshot so a running container can be fully cloned ("Server klonen").
async function createLxcSnapshot(clusterUrl, apiToken, node, vmid, snapname, description = '') {
  const client = createProxmoxClient(clusterUrl, apiToken, PROVISIONING_PROXMOX_REQUEST_TIMEOUT_MS);
  const response = await client.post(`/api2/json/nodes/${node}/lxc/${vmid}/snapshot`, { snapname, description });
  ensureSuccess(response, 'Snapshot for the clone could not be created:');
  await waitForProxmoxTask(client, node, response.data?.data || '', 600000);
}

async function deleteLxcSnapshot(clusterUrl, apiToken, node, vmid, snapname) {
  const client = createProxmoxClient(clusterUrl, apiToken, PROVISIONING_PROXMOX_REQUEST_TIMEOUT_MS);
  const response = await client.delete(`/api2/json/nodes/${node}/lxc/${vmid}/snapshot/${encodeURIComponent(snapname)}`);
  ensureSuccess(response, 'Temporary clone snapshot could not be removed:');
  await waitForProxmoxTask(client, node, response.data?.data || '', 600000);
}

async function clonePreparedLxcTemplate(clusterUrl, apiToken, sourceNode, sourceVmid, options) {
  const client = createProxmoxClient(clusterUrl, apiToken, PROVISIONING_PROXMOX_REQUEST_TIMEOUT_MS);
  const firewallStatus = await getClusterFirewallStatus(clusterUrl, apiToken);
  if (!firewallStatus.enabled && !(await portalFirewallOff())) throw new Error('Proxmox datacenter firewall is disabled');

  const targetNode = options.node || sourceNode;
  // 1.5.27: also used to clone a user's own container ("Server klonen"): options.cloneLabel names the
  // source in errors, options.snapname clones from a temporary snapshot of a running container, and
  // without options.password the clone keeps the root password of the original (no password step).
  const sourceLabel = options.cloneLabel || 'Prepared LXC template';
  const setPassword = options.password !== undefined && options.password !== null && options.password !== '';
  const sourceResponse = await client.get(`/api2/json/nodes/${sourceNode}/lxc/${sourceVmid}/config`);
  ensureSuccess(sourceResponse, `${sourceLabel} could not be read:`);
  const sourceConfig = sourceResponse.data?.data || {};
  const dnsServers = options.customNetwork ? normalizeCustomDnsServers(options.dnsServers) : normalizeDnsServers(options.dnsServers);
  const clonePayload = {
    newid: options.vmid,
    full: 1,
    hostname: options.hostname
  };
  if (options.snapname) clonePayload.snapname = options.snapname;

  // A prepared template on node-local storage cannot be cloned directly to
  // another node. Always create the full clone beside the template first and,
  // when placement selected a different node, migrate the stopped clone after
  // the clone task has finished. Proxmox then copies local volumes correctly.
  if (targetNode === sourceNode && options.storage) clonePayload.storage = options.storage;

  if (typeof options.onProgress === 'function') await options.onProgress('clone');
  const cloneResponse = await client.post(`/api2/json/nodes/${sourceNode}/lxc/${sourceVmid}/clone`, clonePayload);
  ensureSuccess(cloneResponse, `${sourceLabel} could not be cloned:`);
  const cloneUpid = cloneResponse.data?.data || '';
  let activeNode = sourceNode;

  try {
    await waitForProxmoxTask(client, sourceNode, cloneUpid, 600000);

    if (targetNode !== sourceNode) {
      if (typeof options.onProgress === 'function') await options.onProgress('migrate');
      const migratePayload = { target: targetNode };
      if (options.storage) migratePayload['target-storage'] = options.storage;
      const migrateResponse = await client.post(`/api2/json/nodes/${sourceNode}/lxc/${options.vmid}/migrate`, migratePayload);
      ensureSuccess(migrateResponse, 'Prepared LXC clone could not be moved to the selected node:');
      await waitForProxmoxTask(client, sourceNode, migrateResponse.data?.data || '', 600000);
      activeNode = targetNode;
    }

    if (typeof options.onProgress === 'function') await options.onProgress('configure');

    const clonedResponse = await client.get(`/api2/json/nodes/${activeNode}/lxc/${options.vmid}/config`);
    ensureSuccess(clonedResponse, 'Cloned LXC configuration could not be read:');
    const clonedConfig = clonedResponse.data?.data || {};
    const extraNetworks = Object.keys(clonedConfig).filter(key => /^net\d+$/.test(key) && key !== 'net0');

    // Apply cloned-container settings after the full clone has completed. Keep
    // the requests separate so Proxmox can report the exact rejected setting
    // and so deleting inherited interfaces cannot invalidate the main update.
    if (extraNetworks.length) {
      const deleteNetworksResponse = await client.put(`/api2/json/nodes/${activeNode}/lxc/${options.vmid}/config`, {
        delete: extraNetworks.join(',')
      });
      ensureSuccess(deleteNetworksResponse, 'Inherited LXC network interfaces could not be removed:');
    }

    const identityPayload = {
      hostname: options.hostname,
      cores: options.cores,
      memory: options.memoryMb,
      swap: 0,
      tags: normalizeLxcTags(sourceConfig.tags, options.tags),
      onboot: options.onboot ? 1 : 0,
      console: 1,
      tty: 2,
      // Proxmox has no password field on the existing-LXC config endpoint.
      // Shell mode is used only for the backend-only password initialization
      // after startup and is changed back to tty before provisioning completes.
      cmode: 'shell'
    };
    if (!setPassword) identityPayload.cmode = 'tty';
    const identityResponse = await client.put(`/api2/json/nodes/${activeNode}/lxc/${options.vmid}/config`, identityPayload);
    ensureSuccess(identityResponse, 'Cloned LXC identity and resource settings could not be applied:');

    // 1.5.147: a copy with its own IP keeps bridge and VLAN of the original unless others were chosen
    if (options.keepSourceBridge) {
      const sourceNet = String(sourceConfig.net0 || '');
      const bridgeMatch = sourceNet.match(/(?:^|,)bridge=([^,]+)/);
      const tagMatch = sourceNet.match(/(?:^|,)tag=(\d+)/);
      if (bridgeMatch) options = { ...options, bridge: bridgeMatch[1] };
      if (tagMatch && !options.vlan) options = { ...options, vlan: Number(tagMatch[1]) };
    }
    const networkPayload = { net0: buildLxcNet0(options) };
    if (dnsServers.length) networkPayload.nameserver = dnsServers.join(' ');
    if (options.searchDomain) networkPayload.searchdomain = options.searchDomain;
    const networkResponse = await client.put(`/api2/json/nodes/${activeNode}/lxc/${options.vmid}/config`, networkPayload);
    ensureSuccess(networkResponse, 'Cloned LXC network settings could not be applied:');

    // 1.5.146: features chosen in the form ("Only for me"); without a choice the clone keeps the template's
    const cloneFeatures = buildLxcFeatures(options.features);
    if (cloneFeatures !== null) {
      const featurePayload = cloneFeatures ? { features: cloneFeatures } : { delete: 'features' };
      let featureResponse = await client.put(`/api2/json/nodes/${activeNode}/lxc/${options.vmid}/config`, featurePayload);
      if (featureResponse.status === 403 && /keyctl|fuse/.test(cloneFeatures)) {
        const fallback = /nesting=1/.test(cloneFeatures) ? { features: 'nesting=1' } : { delete: 'features' };
        if (typeof options.onProgress === 'function') await options.onProgress(fallback.features ? 'features' : 'featuresDropped');
        featureResponse = await client.put(`/api2/json/nodes/${activeNode}/lxc/${options.vmid}/config`, fallback);
      }
      ensureSuccess(featureResponse, 'Cloned LXC features could not be applied:');
    }

    // Validate the requested disk size against the template here, but perform the
    // actual resize online after the container has started (further below) so
    // Proxmox grows the ext4/xfs filesystem with resize2fs and not only the
    // underlying volume. An offline resize on dir/raw storage can leave the
    // filesystem at the template size even though the block device already
    // reports the larger size.
    const rootfs = parseDiskDefinition('rootfs', clonedConfig.rootfs);
    const currentDiskGb = Math.ceil(Number(rootfs?.maxdisk || 0) / (1024 ** 3));
    if (currentDiskGb && Number(options.diskGb) < currentDiskGb) {
      throw new Error(`Prepared LXC template requires at least ${currentDiskGb} GB disk space`);
    }

    if (typeof options.onProgress === 'function') await options.onProgress('firewall');
    await clearContainerFirewallRules(client, activeNode, options.vmid);
    const isolation = await applyInternetOnlyIsolation(client, activeNode, options.vmid, { ...options, dnsServers });

    if (typeof options.onProgress === 'function') await options.onProgress('start');
    const startResponse = await client.post(`/api2/json/nodes/${activeNode}/lxc/${options.vmid}/status/start`, {});
    ensureSuccess(startResponse, 'Cloned LXC could not be started after reconfiguration:');
    await waitForProxmoxTask(client, activeNode, startResponse.data?.data || '', 300000);

    // Grow the disk while the container is running so Proxmox runs resize2fs and
    // the root filesystem fills the requested size. Wait for the task so it
    // releases the container config lock before the next steps run.
    if (!currentDiskGb || Number(options.diskGb) > currentDiskGb) {
      if (typeof options.onProgress === 'function') await options.onProgress('filesystem');
      const resizeResponse = await client.put(`/api2/json/nodes/${activeNode}/lxc/${options.vmid}/resize`, {
        disk: 'rootfs',
        size: `${options.diskGb}G`
      });
      ensureSuccess(resizeResponse, 'Cloned LXC disk size could not be applied:');
      await waitForProxmoxTask(client, activeNode, resizeResponse.data?.data || '', 300000);
    }

    if (!setPassword) {
      return {
        upid: startResponse.data?.data || cloneUpid,
        cloneUpid,
        node: activeNode,
        isolation: 'internet-only',
        dnsServers: isolation.dnsServers,
        blockedDestinations: isolation.blockedDestinations
      };
    }

    if (typeof options.onProgress === 'function') await options.onProgress('password');
    await setClonedLxcRootPassword(client, clusterUrl, apiToken, activeNode, options.vmid, options.password);

    // Never leave a self-service container in no-login shell console mode.
    // tty gives the user the normal password-protected LXC console afterwards.
    const consoleResponse = await client.put(`/api2/json/nodes/${activeNode}/lxc/${options.vmid}/config`, {
      cmode: 'tty',
      console: 1,
      tty: 2
    });
    ensureSuccess(consoleResponse, 'The cloned LXC console mode could not be secured:');

    // cmode/console/tty are pending LXC settings: the running container keeps the
    // no-login shell console used for password initialization until it is fully
    // stopped and started again. Cycle it so the tty (login, password-protected)
    // console becomes active and the user's console opens at a normal login shell
    // (root@host:~#) instead of a raw /root shell with an unset HOME.
    if (typeof options.onProgress === 'function') await options.onProgress('restart');
    const stopResponse = await client.post(`/api2/json/nodes/${activeNode}/lxc/${options.vmid}/status/stop`, {});
    ensureSuccess(stopResponse, 'Cloned LXC could not be stopped to apply the console mode:');
    await waitForProxmoxTask(client, activeNode, stopResponse.data?.data || '', 120000);
    const restartResponse = await client.post(`/api2/json/nodes/${activeNode}/lxc/${options.vmid}/status/start`, {});
    ensureSuccess(restartResponse, 'Cloned LXC could not be started after applying the console mode:');
    await waitForProxmoxTask(client, activeNode, restartResponse.data?.data || '', 300000);

    return {
      upid: startResponse.data?.data || cloneUpid,
      cloneUpid,
      node: activeNode,
      isolation: 'internet-only',
      dnsServers: isolation.dnsServers,
      blockedDestinations: isolation.blockedDestinations
    };
  } catch (error) {
    let cleanupSucceeded = true;
    try {
      const deleteResponse = await client.delete(`/api2/json/nodes/${activeNode}/lxc/${options.vmid}`, {
        params: { purge: 1, force: 1 }
      });
      ensureSuccess(deleteResponse, 'Failed clone could not be removed:');
      await waitForProxmoxTask(client, activeNode, deleteResponse.data?.data || '', 300000);
    } catch (cleanupError) {
      cleanupSucceeded = false;
      console.error(`Failed to remove cloned LXC ${options.vmid}:`, cleanupError.message);
    }
    const cloneError = new Error(cleanupSucceeded
      ? String(error?.message || `${sourceLabel} clone failed`)
      : `${String(error?.message || `${sourceLabel} clone failed`)} and cleanup was unsuccessful`);
    cloneError.cause = error;
    throw cloneError;
  }
}

function getIpv4PrefixFromLxcNetwork(value, fallback = 24) {
  const options = parseKeyValueOptions(value);
  const match = String(options.ip || '').match(/\/(\d{1,2})$/);
  const parsed = match ? Number(match[1]) : Number(fallback);
  return Number.isInteger(parsed) && parsed >= 8 && parsed <= 32 ? parsed : 24;
}

function buildUpdatedLxcNet0(currentValue, options = {}) {
  const current = parseKeyValueOptions(currentValue);
  const prefix = Number(options.ipPrefix);
  const normalizedPrefix = Number.isInteger(prefix) && prefix >= 8 && prefix <= 32
    ? prefix
    : getIpv4PrefixFromLxcNetwork(currentValue, 24);
  const forced = {
    name: current.name || 'eth0',
    bridge: String(options.bridge || current.bridge || 'vmbr0').trim(),
    ip: `${String(options.ip || '').trim()}/${normalizedPrefix}`,
    gw: String(options.gateway || current.gw || '').trim(),
    firewall: '1'
  };
  if (!forced.gw) delete forced.gw;

  const preferredOrder = ['name', 'bridge', 'hwaddr', 'ip', 'gw', 'ip6', 'firewall', 'tag', 'trunks', 'rate', 'mtu', 'type'];
  const combined = { ...current, ...forced };
  const keys = [
    ...preferredOrder.filter(key => Object.prototype.hasOwnProperty.call(combined, key)),
    ...Object.keys(combined).filter(key => !preferredOrder.includes(key))
  ];
  return keys.map((key) => combined[key] === true ? key : `${key}=${combined[key]}`).join(',');
}

/**
 * Change the IPv4 address of a portal-managed Self-service LXC. The current
 * cluster Self-service network settings are applied, firewall isolation is
 * rebuilt, and a running container is restarted so the new network becomes
 * active immediately.
 */
async function updateSelfServiceLxcNetwork(clusterUrl, apiToken, node, vmid, options = {}) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const configResponse = await client.get(`/api2/json/nodes/${node}/lxc/${vmid}/config`);
  ensureSuccess(configResponse, 'LXC network configuration could not be read:');
  const currentConfig = configResponse.data?.data || {};
  const originalNet0 = String(currentConfig.net0 || '').trim();
  if (!originalNet0) throw new Error('The Self-service container has no net0 configuration');

  const currentOptions = parseKeyValueOptions(originalNet0);
  const oldIp = stripCidrAddress(currentOptions.ip || '');
  const oldPrefix = getIpv4PrefixFromLxcNetwork(originalNet0, options.ipPrefix || 24);
  const newIp = stripCidrAddress(options.ip || '');
  if (!isUsableIpv4(newIp)) throw new Error('The new container IP is not a valid IPv4 address');

  const nextNet0 = buildUpdatedLxcNet0(originalNet0, {
    ip: newIp,
    ipPrefix: options.ipPrefix,
    gateway: options.gateway,
    bridge: options.bridge
  });
  const wasRunning = String(options.status || '').toLowerCase() === 'running';
  let stoppedForChange = false;
  let networkChanged = false;

  try {
    if (wasRunning) {
      const stopResponse = await client.post(`/api2/json/nodes/${node}/lxc/${vmid}/status/stop`, {});
      ensureSuccess(stopResponse, 'Container could not be stopped before changing its IP address:');
      await waitForProxmoxTask(client, node, stopResponse.data?.data || '', 120000);
      stoppedForChange = true;
    }

    const networkResponse = await client.put(`/api2/json/nodes/${node}/lxc/${vmid}/config`, { net0: nextNet0 });
    ensureSuccess(networkResponse, 'Container IP address could not be applied:');
    networkChanged = true;

    await clearContainerFirewallRules(client, node, vmid);
    const isolation = await applyInternetOnlyIsolation(client, node, vmid, {
      ip: newIp,
      ipPrefix: Number(options.ipPrefix) || getIpv4PrefixFromLxcNetwork(nextNet0, 24),
      dnsServers: options.dnsServers,
      blockedDestinations: options.blockedDestinations || []
    });

    if (wasRunning) {
      const startResponse = await client.post(`/api2/json/nodes/${node}/lxc/${vmid}/status/start`, {});
      ensureSuccess(startResponse, 'Container could not be restarted after changing its IP address:');
      await waitForProxmoxTask(client, node, startResponse.data?.data || '', 120000);
      stoppedForChange = false;
    }

    return {
      node,
      vmid: Number(vmid),
      oldIp,
      ip: newIp,
      restarted: wasRunning,
      net0: nextNet0,
      isolation: 'internet-only',
      dnsServers: isolation.dnsServers,
      blockedDestinations: isolation.blockedDestinations
    };
  } catch (error) {
    if (networkChanged) {
      try {
        await client.put(`/api2/json/nodes/${node}/lxc/${vmid}/config`, { net0: originalNet0 });
        await clearContainerFirewallRules(client, node, vmid);
        if (oldIp) {
          await applyInternetOnlyIsolation(client, node, vmid, {
            ip: oldIp,
            ipPrefix: oldPrefix,
            dnsServers: options.dnsServers,
            blockedDestinations: options.blockedDestinations || []
          });
        }
      } catch (rollbackError) {
        console.error(`Failed to restore LXC ${vmid} network configuration:`, rollbackError.message);
      }
    }
    if (wasRunning && stoppedForChange) {
      try {
        const restartResponse = await client.post(`/api2/json/nodes/${node}/lxc/${vmid}/status/start`, {});
        ensureSuccess(restartResponse, 'Container rollback restart failed:');
      } catch (restartError) {
        console.error(`Failed to restart LXC ${vmid} after network update failure:`, restartError.message);
      }
    }
    throw error;
  }
}

/**
 * Destroy a VM or LXC and return the task UPID. Callers must verify that
 * the target is a portal-managed Self-service machine before using this.
 */
async function destroyProxmoxResource(clusterUrl, apiToken, node, type, vmid) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const kind = type === 'lxc' ? 'lxc' : 'qemu';
  const params = type === 'lxc'
    ? { purge: 1, force: 1 }
    : { purge: 1, 'destroy-unreferenced-disks': 1 }; // skiplock is root@pam only

  // 1.3.167: Proxmox refuses to destroy a running VM (containers use force=1).
  if (kind === 'qemu') {
    const current = await client.get(`/api2/json/nodes/${node}/qemu/${vmid}/status/current`).catch(() => null);
    if (current?.data?.data?.status === 'running') {
      const stop = await client.post(`/api2/json/nodes/${node}/qemu/${vmid}/status/stop`, {});
      ensureSuccess(stop, 'VM could not be stopped before deletion:');
      await waitForProxmoxTask(client, node, stop.data?.data || '', 120000);
    }
  }
  const response = await client.delete(`/api2/json/nodes/${node}/${kind}/${vmid}`, { params });
  ensureSuccess(response, 'Maschine konnte nicht gelöscht werden:');
  return { upid: response.data?.data || '', node };
}

/**
 * Create an empty QEMU VM booting from an ISO and return the task UPID.
 * Network is configured but the guest OS must be installed via the console.
 */
/**
 * 1.3.166: self-service VM from a local ISO. The VM is created stopped, gets
 * the same internet-only isolation as containers plus an IP filter for the
 * portal-assigned address (the guest OS is installed by the user via the web
 * console and must use exactly that address), and is only started afterwards.
 * If the isolation cannot be installed the VM is removed again.
 */
async function createIsolatedIsoVm(clusterUrl, apiToken, node, options) {
  const client = guestClient(clusterUrl, apiToken, 'qemu', PROVISIONING_PROXMOX_REQUEST_TIMEOUT_MS);
  const firewallStatus = await getClusterFirewallStatus(clusterUrl, apiToken);
  if (!firewallStatus.enabled && !(await portalFirewallOff())) throw new Error('Proxmox datacenter firewall is disabled');
  const dnsServers = normalizeDnsServers(options.dnsServers);
  const windows = /^win/.test(String(options.osKind || ''));
  // 1.4.0: Windows – q35 + UEFI (Secure Boot keys), TPM 2.0 for 11/2022+.
  // With the VirtIO driver ISO the fast virtio disk/NIC are used (drivers are
  // loaded in the installer); without it SATA + e1000e work out of the box.
  const useVirtio = !windows || !!options.virtioIso;
  const diskKey = useVirtio ? 'scsi0' : 'sata0';
  const payload = {
    vmid: options.vmid,
    name: options.hostname,
    cores: options.cores,
    sockets: 1,
    memory: options.memoryMb,
    ...(useVirtio ? { scsihw: 'virtio-scsi-single' } : {}),
    [diskKey]: `${options.storage}:${options.diskGb}${useVirtio ? ',iothread=1' : ''},discard=on`,
    ide2: `${options.iso},media=cdrom`,
    net0: `${useVirtio ? 'virtio' : 'e1000e'},bridge=${options.bridge},firewall=1`,
    ostype: windows ? options.osKind : 'l26',
    // 1.4.1: Linux gets VirtIO-GPU – it has a hardware cursor that QEMU sends
    // to noVNC, so the mouse is drawn locally in the browser without lag.
    // Windows keeps std VGA (no VirtIO-GPU driver in the installer).
    vga: windows ? 'std' : 'virtio',
    // Linux: disk first (falls through to the ISO while empty). Windows: ISO
    // first – after the installation its "press any key" prompt times out and
    // the disk boots.
    boot: windows ? `order=ide2;${diskKey}` : `order=${diskKey};ide2`,
    agent: 'enabled=1',
    ...(windows ? {
      machine: 'q35',
      bios: 'ovmf',
      cpu: 'x86-64-v2-AES',
      efidisk0: `${options.storage}:1,efitype=4m,pre-enrolled-keys=1`,
      ...(options.osKind === 'win11' ? { tpmstate0: `${options.storage}:1,version=v2.0` } : {}),
      ...(options.virtioIso ? { ide0: `${options.virtioIso},media=cdrom` } : {})
    } : {}),
    onboot: 0,
    // 1.3.169: optional template tags as for containers.
    tags: Array.from(new Set(['client-vm', ...String(options.tags || '').split(/[;,]/).map(tag => tag.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '')).filter(Boolean)])).join(';')
  };
  if (typeof options.onProgress === 'function') await options.onProgress('create');
  const response = await client.post(`/api2/json/nodes/${node}/qemu`, payload);
  ensureSuccess(response, 'VM could not be created:');
  const createUpid = response.data?.data || '';
  try {
    await waitForProxmoxTask(client, node, createUpid, 600000);
    // The caller registers the VM (VMID + IP) right away, so a backend restart
    // never leaves an unknown VM whose IP could be handed out again.
    if (typeof options.onCreated === 'function') await options.onCreated();
    if (typeof options.onProgress === 'function') await options.onProgress('firewall');
    // VMs have no IP in their Proxmox config, so the IP filter set is filled by the portal.
    const sets = await client.get(`${guestPath(client, node, options.vmid)}/firewall/ipset`);
    ensureSuccess(sets, 'VM IP sets could not be read:');
    if (!(sets.data?.data || []).some((item) => item.name === 'ipfilter-net0')) {
      const created = await client.post(`${guestPath(client, node, options.vmid)}/firewall/ipset`, { name: 'ipfilter-net0', comment: 'UPC: assigned address' });
      ensureSuccess(created, 'VM IP filter could not be created:');
    }
    const member = await client.post(`${guestPath(client, node, options.vmid)}/firewall/ipset/ipfilter-net0`, { cidr: options.ip, comment: 'UPC: assigned address' });
    if (member.status >= 400 && !/already exists/i.test(JSON.stringify(member.data || ''))) ensureSuccess(member, 'VM IP filter could not be filled:');
    const isolation = await applyInternetOnlyIsolation(client, node, options.vmid, { ...options, dnsServers });
    // 1.3.171: an ISO VM is left stopped by default and starts when the user
    // opens the console – otherwise the boot menu is missed (Debian starts its
    // speech-synthesis text installer after 30 s without input).
    if (options.start !== false) {
      if (typeof options.onProgress === 'function') await options.onProgress('start');
      const startResponse = await client.post(`${guestPath(client, node, options.vmid)}/status/start`, {});
      ensureSuccess(startResponse, 'VM could not be started after isolation:');
      await waitForProxmoxTask(client, node, startResponse.data?.data || '', 300000);
    }
    return { node, dnsServers: isolation.dnsServers, blockedDestinations: isolation.blockedDestinations };
  } catch (error) {
    let cleanupOk = false;
    try {
      const current = await client.get(`${guestPath(client, node, options.vmid)}/status/current`).catch(() => null);
      if (current?.data?.data?.status === 'running') {
        const stop = await client.post(`${guestPath(client, node, options.vmid)}/status/stop`, {});
        if (stop.status < 400) await waitForProxmoxTask(client, node, stop.data?.data || '', 120000);
      }
      const deleteResponse = await client.delete(`${guestPath(client, node, options.vmid)}`, { params: { purge: 1, 'destroy-unreferenced-disks': 1 } });
      ensureSuccess(deleteResponse, 'VM could not be removed:');
      await waitForProxmoxTask(client, node, deleteResponse.data?.data || '', 300000);
      cleanupOk = true;
    } catch (cleanupError) {
      console.error(`Failed to remove VM ${options.vmid} after an error:`, cleanupError.message);
    }
    const wrapped = new Error(`VM setup failed: ${error.message}${cleanupOk ? '' : ` – the unfinished VM ${options.vmid} could not be removed automatically, please delete it in Proxmox`}`);
    wrapped.cleanupFailed = !cleanupOk;
    wrapped.cause = error;
    throw wrapped;
  }
}

/** 1.4.0: presses a key in a VM (e.g. "press any key to boot from CD"). */
async function sendVmKey(clusterUrl, apiToken, node, vmid, key = 'spc') {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const response = await client.put(`/api2/json/nodes/${node}/qemu/${vmid}/sendkey`, { key });
  ensureSuccess(response, 'Key could not be sent to the VM:');
}

/** 1.3.166: graphical console (noVNC) session for a VM. The ticket is the VNC password. */
async function createVncProxy(clusterUrl, apiToken, node, vmid) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const response = await client.post(`/api2/json/nodes/${node}/qemu/${vmid}/vncproxy`, { websocket: 1 });
  ensureSuccess(response, 'Graphical console could not be opened:');
  const data = response.data?.data || {};
  return { ticket: data.ticket, port: data.port, user: data.user };
}

async function createQemuVm(clusterUrl, apiToken, node, options) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const payload = {
    vmid: options.vmid,
    name: options.hostname,
    cores: options.cores,
    sockets: 1,
    memory: options.memoryMb,
    scsihw: 'virtio-scsi-single',
    scsi0: `${options.storage}:${options.diskGb},iothread=1`,
    ide2: `${options.iso},media=cdrom`,
    net0: `virtio,bridge=${options.bridge},firewall=1`,
    ostype: 'l26',
    boot: 'order=ide2;scsi0',
    agent: 1
  };

  const response = await client.post(`/api2/json/nodes/${node}/qemu`, payload);
  ensureSuccess(response, 'VM konnte nicht erstellt werden:');
  return { upid: response.data?.data || '', node };
}



async function resizeSelfServiceLxc(clusterUrl, apiToken, node, vmid, options = {}) {
  const client = createProxmoxClient(clusterUrl, apiToken, PROVISIONING_PROXMOX_REQUEST_TIMEOUT_MS);
  const cores = Number(options.cores);
  const memoryMb = Number(options.memoryMb);
  const diskGb = Number(options.diskGb);
  const currentDiskGb = Number(options.currentDiskGb || 0);

  if (Number.isInteger(cores) && cores > 0 && Number.isInteger(memoryMb) && memoryMb >= 256) {
    const response = await client.put(`/api2/json/nodes/${node}/lxc/${vmid}/config`, {
      cores,
      memory: memoryMb
    });
    ensureSuccess(response, 'Container CPU/RAM resize failed:');
    const upid = response.data?.data;
    if (typeof upid === 'string' && upid.startsWith('UPID:')) {
      await waitForProxmoxTask(client, node, upid, 300000);
    }
  }

  if (Number.isFinite(diskGb) && diskGb > 0 && (!currentDiskGb || diskGb > currentDiskGb)) {
    const response = await client.put(`/api2/json/nodes/${node}/lxc/${vmid}/resize`, {
      disk: 'rootfs',
      size: `${diskGb}G`
    });
    ensureSuccess(response, 'Container disk resize failed:');
    const upid = response.data?.data;
    if (typeof upid === 'string' && upid.startsWith('UPID:')) {
      await waitForProxmoxTask(client, node, upid, 300000);
    }
  }

  return { cores, memoryMb, diskGb };
}



async function getResourceAutostart(clusterUrl, apiToken, node, type, vmid) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const kind = String(type || '').toLowerCase() === 'lxc' ? 'lxc' : 'qemu';
  const response = await client.get(`/api2/json/nodes/${node}/${kind}/${vmid}/config`);
  ensureSuccess(response, 'Autostart setting could not be read:');
  const config = response.data?.data || {};
  return Number(config.onboot || 0) === 1;
}

async function setResourceAutostart(clusterUrl, apiToken, node, type, vmid, enabled) {
  const client = createProxmoxClient(clusterUrl, apiToken, PROVISIONING_PROXMOX_REQUEST_TIMEOUT_MS);
  const kind = String(type || '').toLowerCase() === 'lxc' ? 'lxc' : 'qemu';
  const response = await client.put(`/api2/json/nodes/${node}/${kind}/${vmid}/config`, {
    onboot: enabled ? 1 : 0
  });
  ensureSuccess(response, 'Autostart setting could not be updated:');
  const upid = response.data?.data;
  if (typeof upid === 'string' && upid.startsWith('UPID:')) {
    await waitForProxmoxTask(client, node, upid, 300000);
  }
  return { enabled: !!enabled };
}

/* ------------------------------------------------------- backups/snapshots */
async function listResourceSnapshots(clusterUrl, apiToken, node, type, vmid) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const kind = type === 'lxc' ? 'lxc' : 'qemu';
  const response = await client.get(`/api2/json/nodes/${node}/${kind}/${vmid}/snapshot`);
  ensureSuccess(response, 'Proxmox snapshot query failed:');
  return (Array.isArray(response.data?.data) ? response.data.data : []).map((item) => ({
    name: item.name,
    description: item.description || '',
    snaptime: Number(item.snaptime || 0),
    vmstate: Number(item.vmstate || 0) === 1,
    parent: item.parent || ''
  }));
}

async function getResourceSnapshotCapability(clusterUrl, apiToken, node, type, vmid) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const kind = type === 'lxc' ? 'lxc' : 'qemu';
  const configResponse = await client.get(`/api2/json/nodes/${node}/${kind}/${vmid}/config`);
  ensureSuccess(configResponse, 'Proxmox snapshot capability check failed:');
  const config = configResponse.data?.data || {};
  const disks = getVmConfigDisks(config, kind);
  if (!disks.length) return { supported: true, reason: '', storages: [] };

  const storageConfig = await getClusterStorageConfig(client);
  const capableTypes = new Set(['lvmthin', 'zfspool', 'rbd', 'btrfs']);
  const details = disks.map((disk) => {
    const storage = storageConfig.get(String(disk.storage || '')) || {};
    const storageType = String(storage.type || '').toLowerCase();
    let supported = capableTypes.has(storageType);

    // QEMU can also snapshot qcow2 files on directory/NFS-style file storage.
    if (kind === 'qemu' && ['dir', 'nfs', 'cifs'].includes(storageType)) {
      supported = /\.qcow2$/i.test(String(disk.volume || ''));
    }

    return {
      disk: disk.id,
      storage: disk.storage || '',
      storageType,
      supported
    };
  });

  const unsupported = details.filter((item) => !item.supported);
  if (!unsupported.length) return { supported: true, reason: '', storages: details };

  const labels = unsupported.map((item) => item.storage ? `${item.storage}${item.storageType ? ` (${item.storageType})` : ''}` : `${item.disk} (non-snapshot mount)`);
  return {
    supported: false,
    reason: `Snapshots are not supported on ${[...new Set(labels)].join(', ')}. Create a backup instead.`,
    storages: details
  };
}

async function createResourceSnapshot(clusterUrl, apiToken, node, type, vmid, name, description = '') {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const kind = type === 'lxc' ? 'lxc' : 'qemu';
  const response = await client.post(`/api2/json/nodes/${node}/${kind}/${vmid}/snapshot`, {
    snapname: name,
    description
  });
  ensureSuccess(response, 'Proxmox snapshot creation failed:');
  return { upid: response.data?.data || '', node };
}

async function rollbackResourceSnapshot(clusterUrl, apiToken, node, type, vmid, name) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const kind = type === 'lxc' ? 'lxc' : 'qemu';
  const response = await client.post(`/api2/json/nodes/${node}/${kind}/${vmid}/snapshot/${encodeURIComponent(name)}/rollback`, {});
  ensureSuccess(response, 'Proxmox snapshot rollback failed:');
  return { upid: response.data?.data || '', node };
}

async function deleteResourceSnapshot(clusterUrl, apiToken, node, type, vmid, name) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const kind = type === 'lxc' ? 'lxc' : 'qemu';
  const response = await client.delete(`/api2/json/nodes/${node}/${kind}/${vmid}/snapshot/${encodeURIComponent(name)}`);
  ensureSuccess(response, 'Proxmox snapshot deletion failed:');
  return { upid: response.data?.data || '', node };
}

async function createResourceBackup(clusterUrl, apiToken, node, vmid, storage, options = {}) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const payload = {
    vmid: Number(vmid),
    storage,
    mode: options.mode || 'snapshot',
    compress: options.compress || 'zstd'
  };
  const response = await client.post(`/api2/json/nodes/${node}/vzdump`, payload);
  ensureSuccess(response, 'Proxmox backup creation failed:');
  return { upid: response.data?.data || '', node, storage };
}

async function listStorageBackups(clusterUrl, apiToken, node, storage) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const response = await client.get(`/api2/json/nodes/${node}/storage/${encodeURIComponent(storage)}/content`, {
    params: { content: 'backup' }
  });
  ensureSuccess(response, 'Proxmox backup query failed:');
  return (Array.isArray(response.data?.data) ? response.data.data : [])
    .map((item) => ({
      volid: item.volid,
      vmid: Number(item.vmid || 0),
      ctime: Number(item.ctime || 0),
      size: Number(item.size || 0),
      notes: item.notes || '',
      format: item.format || '',
      protected: Number(item.protected || 0) === 1
    }))
    .sort((a, b) => b.ctime - a.ctime);
}

async function listResourceBackups(clusterUrl, apiToken, node, storage, vmid) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const response = await client.get(`/api2/json/nodes/${node}/storage/${encodeURIComponent(storage)}/content`, {
    params: { content: 'backup', vmid: Number(vmid) }
  });
  ensureSuccess(response, 'Proxmox backup query failed:');
  return (Array.isArray(response.data?.data) ? response.data.data : [])
    .filter((item) => Number(item.vmid || vmid) === Number(vmid))
    .map((item) => ({
      volid: item.volid,
      vmid: Number(item.vmid || vmid),
      ctime: Number(item.ctime || 0),
      size: Number(item.size || 0),
      notes: item.notes || '',
      format: item.format || '',
      protected: Number(item.protected || 0) === 1
    }))
    .sort((a, b) => b.ctime - a.ctime);
}

async function deleteResourceBackup(clusterUrl, apiToken, node, storage, volid) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const response = await client.delete(`/api2/json/nodes/${node}/storage/${encodeURIComponent(storage)}/content/${encodeURIComponent(volid)}`);
  ensureSuccess(response, 'Proxmox backup deletion failed:');
  return { deleted: true };
}

async function restoreResourceBackup(clusterUrl, apiToken, node, type, vmid, volid) {
  const client = createProxmoxClient(clusterUrl, apiToken);
  const kind = type === 'lxc' ? 'lxc' : 'qemu';
  const payload = kind === 'lxc'
    ? { vmid: Number(vmid), ostemplate: volid, restore: 1, force: 1 }
    : { vmid: Number(vmid), archive: volid, force: 1 };
  const response = await client.post(`/api2/json/nodes/${node}/${kind}`, payload);
  ensureSuccess(response, 'Proxmox backup restore failed:');
  return { upid: response.data?.data || '', node };
}

module.exports = {
  PROXMOX_TLS_VERIFY,
  getNodeBridges,
  syncPeerIpset,
  PEER_IPSET,
  getAllContainers,
  getClusterResources,
  getContainerDetails,
  getResourceRrdData,
  getContainerIps,
  getResourceDiskDetails,
  testConnection,
  createProxmoxClient,
  waitForProxmoxTask,
  powerAction,
  getVmTasks,
  getTaskLog,
  getTaskStatus,
  getCapabilities,
  getClusterFirewallStatus,
  getClusterNodeAddresses,
  createTermProxy,
  getOnlineNodes,
  getClusterNodes,
  getClusterDashboardStats,
  getNodeTemplates,
  getPreparedLxcTemplates,
  getNodeIsos,
  getNodeStorages,
  getNextVmidInRange,
  createLxcContainer,
  reapplyContainerIsolation,
  clonePreparedLxcTemplate,
  createLxcSnapshot,
  deleteLxcSnapshot,
  createQemuVm,
  createIsolatedIsoVm,
  reapplyVmIsolation,
  removePortalIsolation,
  getVmDisplay,
  setVmDisplay,
  hardRestartVm,
  vmAgentOsInfo,
  vmOsType,
  getVmOsType,
  vmAgentDiskUsage,
  vmAgentExec,
  vmAgentFileWrite,
  createVncProxy,
  sendVmKey,
  normalizeDnsServers,
  destroyProxmoxResource,
  updateSelfServiceLxcNetwork,
  resizeSelfServiceLxc,
  getResourceAutostart,
  setResourceAutostart,
  POWER_ACTIONS,
  listResourceSnapshots,
  getResourceSnapshotCapability,
  createResourceSnapshot,
  rollbackResourceSnapshot,
  deleteResourceSnapshot,
  createResourceBackup,
  listStorageBackups,
  listResourceBackups,
  deleteResourceBackup,
  restoreResourceBackup
};
