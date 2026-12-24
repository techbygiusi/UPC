const { getClusterResources, getResourceDiskDetails, getContainerIps } = require('./proxmoxService');
const { decrypt } = require('./cryptoService');
const { scheduleOsDetection, lacksVersion, cleanOsName } = require('./osDetectService');
const { all } = require('../config/database');

function stripCidr(ip) {
  return String(ip || '').split('/')[0].trim();
}

function isUsableIpv4(ip) {
  const value = stripCidr(ip);
  if (!/^(\d{1,3}\.){3}\d{1,3}$/.test(value)) return false;
  const parts = value.split('.').map(Number);
  if (parts.some(part => part < 0 || part > 255)) return false;
  if (parts[0] === 127 || parts[0] === 0) return false;
  if (parts[0] === 169 && parts[1] === 254) return false;
  return value !== '255.255.255.255';
}

function normalizeIpEntries(entries = []) {
  return entries
    .map((entry) => {
      const ipv4 = stripCidr(entry.ipv4 || entry.ip || '');
      const ipv6 = String(entry.ipv6 || '').trim();
      if (!isUsableIpv4(ipv4) && !ipv6) return null;
      return {
        interface: entry.interface || entry.name || '',
        ipv4: isUsableIpv4(ipv4) ? ipv4 : '',
        ipv6,
        source: entry.source || '',
        order: Number(entry.order || 0),
        // 1.5.140: network of the address (IP addresses page)
        prefix: entry.prefix === '' || entry.prefix === undefined || entry.prefix === null ? '' : Number(entry.prefix),
        gateway: entry.gateway || '',
        bridge: entry.bridge || '',
        vlan: entry.vlan || '',
        netSource: entry.netSource || ''
      };
    })
    .filter(Boolean)
    .sort((a, b) => {
      if (a.order !== b.order) return a.order - b.order; // 1.5.124: network cards of a VM: net0 first
      const aEth = /^(eth0|net0)$/i.test(a.interface || '') ? 0 : 1;
      const bEth = /^(eth0|net0)$/i.test(b.interface || '') ? 0 : 1;
      if (aEth !== bEth) return aEth - bEth;
      return String(a.interface || '').localeCompare(String(b.interface || ''), undefined, { numeric: true });
    });
}


function templateDisplayName(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const withoutStorage = raw.includes(':') ? raw.slice(raw.indexOf(':') + 1) : raw;
  return withoutStorage.replace(/^vztmpl\//i, '');
}

function inferOperatingSystemFromTemplate(value) {
  const filename = templateDisplayName(value).toLowerCase();
  if (!filename) return '';
  const labels = [
    ['ubuntu', 'Ubuntu'], ['debian', 'Debian'], ['alpine', 'Alpine Linux'],
    ['archlinux', 'Arch Linux'], ['centos', 'CentOS'], ['rockylinux', 'Rocky Linux'],
    ['rocky', 'Rocky Linux'], ['alma', 'AlmaLinux'], ['fedora', 'Fedora'],
    ['opensuse', 'openSUSE'], ['devuan', 'Devuan'], ['gentoo', 'Gentoo Linux'],
    ['nixos', 'NixOS']
  ];
  const match = labels.find(([needle]) => filename.includes(needle));
  if (!match) return '';
  const version = filename.match(/(?:^|[-_])(\d+(?:\.\d+){0,2})(?:[-_]|$)/)?.[1];
  return version ? `${match[1]} ${version}` : match[1];
}

// App Store logo of the app installed in this resource (shared by admin and user lists).
function appStoreLogoUrl(row) {
  const [appId, version, deploymentId] = String(row?.app_store_logo_ref || '').split(':').map(Number);
  if (appId > 0 && version > 0) return `/app-store/logos/app/${appId}?v=${version}`;
  if (deploymentId > 0) return `/app-store/logos/deployment/${deploymentId}`;
  return '';
}

// 1.4.12: logo the admin uploaded for the template/ISO the machine came from.
function templateLogoUrl(row) {
  const [id, version] = String(row?.template_logo_ref || '').split(':').map(Number);
  return id > 0 ? `/app-store/logos/template/${id}?v=${version || 0}` : '';
}

// 1.4.15: machines without a direct template match (admin-assigned, created
// before, other template) get the uploaded logo of a template with the same
// operating system family – like the automatic Debian/Ubuntu icons before.
// More specific names first (Linux Mint before Ubuntu, CachyOS before Arch).
const OS_FAMILIES = [
  ['windows', /windows|(^|[^a-z])win ?(7|8|10|11|20\d\d)(?![0-9])/],
  ['mint', /\bmint\b|linuxmint/], ['cachyos', /cachy/], ['manjaro', /manjaro/], ['endeavouros', /endeavour/],
  ['popos', /pop[!_ -]?os/], ['kali', /\bkali\b/], ['zorin', /zorin/], ['elementary', /elementary/],
  ['ubuntu', /ubuntu|kubuntu|xubuntu|lubuntu/], ['debian', /debian/], ['fedora', /fedora/],
  ['rocky', /rocky/], ['alma', /alma ?linux|\balma\b/], ['centos', /centos/], ['rhel', /red ?hat|\brhel\b/],
  ['opensuse', /opensuse|suse/], ['alpine', /alpine/], ['arch', /arch ?linux|\barch\b/], ['nixos', /nixos/],
  ['gentoo', /gentoo/], ['proxmox', /proxmox/], ['truenas', /truenas/], ['freebsd', /freebsd/]
];
function osFamilyOf(...values) {
  const hint = values.map((value) => String(value || '').toLowerCase()).join(' ');
  if (!hint.trim()) return '';
  const hit = OS_FAMILIES.find(([, pattern]) => pattern.test(hint));
  return hit ? hit[0] : '';
}

const FAMILY_LOGO_TTL_MS = 30 * 1000;
let familyLogoCache = { at: 0, value: null, promise: null };
async function familyLogoMap() {
  if (familyLogoCache.value && Date.now() - familyLogoCache.at < FAMILY_LOGO_TTL_MS) return familyLogoCache.value;
  if (familyLogoCache.promise) return familyLogoCache.promise;
  familyLogoCache.promise = all(`SELECT id, cluster_id, logo_version, os_family, display_name, volid, enabled
      FROM template_profiles WHERE COALESCE(logo, '') <> '' ORDER BY enabled DESC, updated_at DESC, id DESC`)
    .then((rows) => {
      const map = new Map();
      for (const row of rows || []) {
        const family = osFamilyOf(row.os_family, row.display_name, row.volid);
        if (!family) continue;
        const url = `/app-store/logos/template/${row.id}?v=${Number(row.logo_version) || 0}`;
        const clusterKey = `${row.cluster_id}|${family}`;
        if (!map.has(clusterKey)) map.set(clusterKey, url);
        if (!map.has(`*|${family}`)) map.set(`*|${family}`, url);
      }
      familyLogoCache = { at: Date.now(), value: map, promise: null };
      return map;
    })
    .catch(() => { familyLogoCache.promise = null; return new Map(); });
  return familyLogoCache.promise;
}
function invalidateFamilyLogos() { familyLogoCache = { at: 0, value: null, promise: null }; }

function normalizeResourceRow(row, liveResource = null, error = null, diskInfo = null, ipEntries = [], systemInfo = null) {
  const liveName = liveResource?.name || liveResource?.id || liveResource?.vmid;
  const disks = Array.isArray(diskInfo?.disks) ? diskInfo.disks : [];
  const filesystems = Array.isArray(diskInfo?.filesystems) ? diskInfo.filesystems : [];
  const ips = normalizeIpEntries(ipEntries);
  const manualIp = stripCidr(row.manual_ip || '');
  const provisionedIp = stripCidr(row.provisioned_ip || '');
  // 1.5.124: the address the user stored for this machine under "IP addresses" (only "Only for me").
  // It picks the right one of several reported addresses and is used when nothing is reported.
  const storedIp = isUsableIpv4(row.ipam_ip) ? stripCidr(row.ipam_ip) : '';
  const liveEntry = ips.find(item => storedIp && item.ipv4 === storedIp) || ips.find(item => item.ipv4) || null;
  const detectedIp = provisionedIp || liveEntry?.ipv4 || storedIp;
  const isSelfService = !!row.provisioned_id && String(row.provisioned_user_id || '') === String(row.user_id || '');
  const resourceType = String(liveResource?.type || row.resource_type || row.container_type || 'unknown').toLowerCase();
  // Manual service IPs are intentionally limited to administrator-assigned
  // QEMU VMs. LXC addresses remain API/provisioning managed and self-service
  // containers continue using their automatically allocated pool address.
  const canConfigureManualIp = !row.provisioned_id && resourceType === 'qemu';
  const effectiveManualIp = canConfigureManualIp && isUsableIpv4(manualIp) ? manualIp : '';
  const primaryIp = effectiveManualIp || detectedIp;
  const ipSource = effectiveManualIp ? 'manual' : provisionedIp ? 'provisioned' : liveEntry ? (liveEntry.source || 'live') : storedIp ? 'ipam' : '';
  // The guest agent answer comes from inside the VM: whoever is root there can report any address. With other
  // users on the portal it is only shown, never used as target for Public Access.
  const publishIp = ipSource === 'agent' && Number(row.personal_owner) !== 1 ? '' : primaryIp;
  const sourceTemplate = String(row.provisioned_template || systemInfo?.sourceTemplate || '').trim();
  const reportedOperatingSystem = String(systemInfo?.operatingSystem || inferOperatingSystemFromTemplate(sourceTemplate) || '').trim();
  // 1.3.107/1.3.109: use the exact OS read from the guest when Proxmox only reports "Linux"/"Debian".
  const operatingSystem = cleanOsName(lacksVersion(reportedOperatingSystem) && row.detected_os ? row.detected_os : reportedOperatingSystem);

  if (provisionedIp && !ips.some(item => item.ipv4 === provisionedIp)) {
    ips.unshift({ interface: 'reserved', ipv4: provisionedIp, ipv6: '' });
  }
  if (effectiveManualIp && !ips.some(item => item.ipv4 === effectiveManualIp)) {
    ips.unshift({ interface: 'manual', ipv4: effectiveManualIp, ipv6: '' });
  }
  if (ipSource === 'ipam') ips.unshift({ interface: 'stored', ipv4: storedIp, ipv6: '' });

  return {
    id: row.id,
    name: row.name || liveName || `Ressource ${row.container_id}`,
    containerId: String(row.container_id),
    vmid: liveResource?.vmid || row.container_id,
    type: resourceType,
    status: liveResource?.status || 'unknown',
    node: liveResource?.node || row.node || '',
    cpu: Number(liveResource?.cpu || 0),
    maxcpu: Number(liveResource?.maxcpu || 0),
    mem: Number(liveResource?.mem || 0),
    maxmem: Number(liveResource?.maxmem || 0),
    disk: Number(diskInfo?.disk ?? liveResource?.disk ?? 0),
    maxdisk: Number(diskInfo?.maxdisk ?? liveResource?.maxdisk ?? 0),
    disks,
    filesystems,
    uptime: Number(liveResource?.uptime || 0),
    ips,
    primaryIp,
    ipSource,
    publishIp,
    detectedIp,
    manualIp: effectiveManualIp,
    canConfigureManualIp,
    sshPort: Number(row.ssh_port || 22),
    clusterId: row.cluster_id,
    clusterName: row.cluster_name || '',
    clusterPublishingEnabled: Number(row.allow_publishing ?? 1) === 1,
    clusterBackupsEnabled: Number(row.allow_backups ?? 0) === 1,
    userId: row.user_id,
    userName: row.user_name || '',
    userEmail: row.user_email || '',
    groupId: row.group_id || null,
    groupName: row.group_name || '',
    appStoreApp: row.app_store_app_name || '',
    appStoreLogoUrl: appStoreLogoUrl(row),
    templateLogoUrl: templateLogoUrl(row),
    customIcon: row.custom_icon || '', // 1.5.120
    operatingSystem,
    operatingSystemCode: String(systemInfo?.operatingSystemCode || '').trim(),
    sourceTemplate,
    sourceTemplateName: templateDisplayName(sourceTemplate),
    manualPublicUrl: row.manual_public_url || '',
    webUrl: row.public_url || row.web_url || '',
    publicUrl: row.public_url || row.web_url || '',
    adminUrl: row.admin_url || '',
    canDelete: !!row.provisioned_id,
    isSelfService,
    adminReadOnly: isSelfService,
    source: isSelfService ? 'self-service' : 'admin',
    monitorError: error || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

// 1.3.116: speed. The resource list is polled every few seconds by every open
// portal tab. Proxmox per-guest details (config, guest agent, IPs) change
// rarely, so they are cached briefly and fetched in parallel; the live state
// (status, CPU, RAM) still comes fresh from one cluster-wide call.
const CLUSTER_TTL_MS = 2500;
const DETAIL_TTL_MS = 20000;
const DETAIL_PARALLEL = 6;
const clusterCache = new Map();
const detailCache = new Map();

function cachedClusterResources(clusterUrl, apiToken) {
  const key = clusterUrl;
  const hit = clusterCache.get(key);
  if (hit && (hit.promise || Date.now() - hit.at < CLUSTER_TTL_MS)) return hit.promise || Promise.resolve(hit.value);
  const promise = getClusterResources(clusterUrl, apiToken)
    .then((value) => { clusterCache.set(key, { at: Date.now(), value }); return value; })
    .catch((error) => { clusterCache.delete(key); throw error; });
  clusterCache.set(key, { at: Date.now(), promise });
  return promise;
}

// 1.4.1: stale-while-revalidate. Details up to 10 minutes old are returned at
// once and refreshed in the background, so a slow guest agent (VM without
// agent, busy node) no longer blocks the dashboard. Only a first load waits.
const DETAIL_STALE_MS = 10 * 60 * 1000;
function cachedDetails(clusterUrl, apiToken, liveResource) {
  const key = `${clusterUrl}|${liveResource.type}|${liveResource.vmid}|${liveResource.node}|${liveResource.status}`;
  const hit = detailCache.get(key);
  const age = hit ? Date.now() - hit.at : Infinity;
  if (hit && hit.value && age < DETAIL_TTL_MS) return Promise.resolve(hit.value);
  if (hit && hit.promise && !hit.value) return hit.promise;
  const promise = hit?.refreshing || Promise.allSettled([
    getResourceDiskDetails(clusterUrl, apiToken, liveResource),
    getContainerIps(clusterUrl, apiToken, liveResource.node, liveResource.type, liveResource.vmid, liveResource.status)
  ]).then((value) => {
    detailCache.set(key, { at: Date.now(), value });
    if (detailCache.size > 2000) detailCache.delete(detailCache.keys().next().value);
    return value;
  });
  if (hit && hit.value && age < DETAIL_STALE_MS) {
    hit.refreshing = promise;
    return Promise.resolve(hit.value);
  }
  detailCache.set(key, { at: Date.now(), promise });
  return promise;
}

/** Drop cached guest details (e.g. after a resize) so the next poll is fresh. */
function invalidateResourceDetails() {
  detailCache.clear();
}

async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let next = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(runners);
  return results;
}

// 1.5.124: "Only for me": addresses stored under "IP addresses", per machine. Only while the page is switched on.
async function attachStoredIps(rows) {
  const own = rows.filter((row) => Number(row.personal_owner) === 1);
  if (!own.length || String(process.env.IPAM ?? '1').trim() === '0') return;
  const entries = await all(`SELECT e.resource_id, e.ip FROM ipam_entries e
    JOIN users u ON u.id = e.user_id AND u.role = 'admin' AND COALESCE(u.ipam_enabled, 0) = 1
    WHERE e.resource_id IS NOT NULL AND COALESCE(e.ip, '') <> '' ORDER BY e.updated_at ASC, e.id ASC`).catch(() => []);
  const byResource = new Map(entries.map((entry) => [String(entry.resource_id), entry.ip]));
  own.forEach((row) => { row.ipam_ip = byResource.get(String(row.id)) || ''; });
}

async function enrichResources(rows) {
  await attachStoredIps(rows);
  const grouped = rows.reduce((acc, row) => {
    const key = String(row.cluster_id);
    if (!acc[key]) {
      acc[key] = {
        clusterUrl: row.cluster_url,
        apiToken: decrypt(row.api_token),
        rows: []
      };
    }
    acc[key].rows.push(row);
    return acc;
  }, {});

  const detectionCandidates = [];
  const groups = await Promise.all(Object.values(grouped).map(async (group) => {
    let liveResources = [];
    let clusterError = null;
    try {
      liveResources = await cachedClusterResources(group.clusterUrl, group.apiToken);
    } catch (err) {
      clusterError = err.message || 'Monitoring konnte nicht geladen werden.';
    }

    return mapLimit(group.rows, DETAIL_PARALLEL, async (row) => {
      const liveResource = liveResources.find(item => String(item.vmid) === String(row.container_id));
      let diskInfo = null;
      let ipEntries = [];
      let rowError = clusterError;

      if (liveResource && !clusterError) {
        const [diskResult, ipResult] = await cachedDetails(group.clusterUrl, group.apiToken, liveResource);
        if (diskResult.status === 'fulfilled') diskInfo = diskResult.value;
        else rowError = diskResult.reason?.message || 'Disk-Informationen konnten nicht geladen werden.';
        if (ipResult.status === 'fulfilled') ipEntries = ipResult.value;
      }

      const normalized = normalizeResourceRow(row, liveResource, rowError, diskInfo, ipEntries, diskInfo?.systemInfo || null);
      if (liveResource && !rowError) detectionCandidates.push({ row, resource: normalized, guestOs: diskInfo?.systemInfo?.operatingSystem || '' });
      return normalized;
    });
  }));

  try { scheduleOsDetection(detectionCandidates); } catch (_) { /* background only */ }
  // 1.4.15: logo by operating system family when no template logo matched.
  const logos = await familyLogoMap();
  if (logos.size) {
    for (const item of groups.flat()) {
      if (!item || item.templateLogoUrl || item.appStoreLogoUrl) continue;
      const family = osFamilyOf(item.operatingSystemCode, item.operatingSystem, item.sourceTemplateName, item.sourceTemplate);
      if (!family) continue;
      item.templateLogoUrl = logos.get(`${item.clusterId}|${family}`) || logos.get(`*|${family}`) || '';
    }
  }
  // Keep the original row order.
  const byId = new Map(groups.flat().map((item) => [String(item.id), item]));
  return rows.map((row) => byId.get(String(row.id))).filter(Boolean);
}

module.exports = {
  enrichResources,
  invalidateResourceDetails,
  invalidateFamilyLogos,
  osFamilyOf
};
