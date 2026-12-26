const { get, run, all } = require('../config/database');
const { spawn } = require('child_process');
const { encrypt, decrypt } = require('./cryptoService');
const { syncResourceAccessGrants } = require('./resourceAccessService');
const { isSystemUpdateDraining } = require('./updateDrainService');
const {
  getAllContainers, getContainerIps, getCapabilities, getClusterFirewallStatus,
  getClusterNodeAddresses, getOnlineNodes, getNodeTemplates, getPreparedLxcTemplates, getNodeStorages,
  getNextVmidInRange, createLxcContainer, clonePreparedLxcTemplate, getNodeIsos, createIsolatedIsoVm, normalizeDnsServers,
  createLxcSnapshot, deleteLxcSnapshot, getClusterResources
} = require('./proxmoxService');

let workerRunning = false;

const MAX_PROJECTED_NODE_MEMORY_USAGE = 0.95;
// 1.3.142: App Store apps (game servers) really use their RAM limit. The sum
// of the RAM limits of all running guests plus the new app must fit the node.
const MAX_APP_COMMITTED_NODE_MEMORY = 1.0;

function bytesFromMb(value) {
  return Math.max(Number(value || 0), 0) * 1024 * 1024;
}

function formatGiB(bytes) {
  return `${(Math.max(Number(bytes || 0), 0) / (1024 ** 3)).toFixed(1)} GiB`;
}

function formatPercent(ratio) {
  return `${(Math.max(Number(ratio || 0), 0) * 100).toFixed(1)}%`;
}

/**
 * Rank nodes by the RAM utilization they would have after the requested
 * container is placed. This deliberately uses projected utilization instead
 * of absolute free bytes: a large but already busy node must not win over an
 * otherwise idle node simply because it still has more GiB free. CPU load is
 * a secondary tie-breaker. Nodes that would exceed the physical RAM safety
 * ceiling are rejected before provisioning starts.
 */
function rankProvisioningNodes(nodes, requestedMemoryMb, { appJob = false } = {}) {
  const requestedBytes = bytesFromMb(requestedMemoryMb);
  return (nodes || []).map(node => {
    const maxMem = Math.max(Number(node.maxMem || 0), 0);
    const usedMem = Math.max(Number(node.usedMem || 0), 0);
    const projectedMem = usedMem + requestedBytes;
    const currentRatio = maxMem > 0 ? usedMem / maxMem : 1;
    const projectedRatio = maxMem > 0 ? projectedMem / maxMem : Number.POSITIVE_INFINITY;
    const committedMem = Math.max(Number(node.committedMem || 0), 0);
    const committedRatio = maxMem > 0 ? (committedMem + requestedBytes) / maxMem : Number.POSITIVE_INFINITY;
    const fitsCommitted = !appJob || committedRatio <= MAX_APP_COMMITTED_NODE_MEMORY;
    return {
      ...node,
      requestedBytes,
      projectedMem,
      currentRatio,
      projectedRatio,
      committedRatio,
      sortRatio: appJob ? Math.max(projectedRatio, committedRatio) : projectedRatio,
      freeAfter: Math.max(maxMem - projectedMem, 0),
      freeCommitted: Math.max(maxMem - committedMem, 0),
      fitsMemory: maxMem > 0 && projectedRatio <= MAX_PROJECTED_NODE_MEMORY_USAGE && fitsCommitted
    };
  }).sort((a, b) => {
    if (a.fitsMemory !== b.fitsMemory) return a.fitsMemory ? -1 : 1;
    const memoryDelta = a.sortRatio - b.sortRatio;
    if (Math.abs(memoryDelta) > 0.0001) return memoryDelta;
    const cpuDelta = Number(a.cpuUsage || 0) - Number(b.cpuUsage || 0);
    if (Math.abs(cpuDelta) > 0.0001) return cpuDelta;
    return b.freeAfter - a.freeAfter;
  });
}

function nodeCapacitySummary(nodes) {
  return (nodes || []).map(node => `${node.node}: ${formatPercent(node.currentRatio)} -> ${formatPercent(node.projectedRatio)} RAM, ${formatGiB(node.freeCommitted)} not allocated`).join('; ');
}

// 1.5.146: a node-local image (CT archive or ISO on "local") only exists on
// the nodes it was uploaded to. Placement checks every online node first and
// then only uses nodes that have the image, with a clear error otherwise.
async function findImageNodes(nodes, volid, listImages) {
  const found = new Set();
  for (const node of nodes || []) {
    const items = await listImages(node.node).catch(() => []);
    if (items.some(item => item.volid === volid)) found.add(node.node);
  }
  return found;
}

function imageNodeError(volid, imageNodes, rankedNodes, requestedMemoryMb) {
  const names = Array.from(imageNodes).join(', ');
  const summary = nodeCapacitySummary(rankedNodes.filter(item => imageNodes.has(item.node)));
  return new Error(`The image ${volid} is only on ${names}, and there is not enough free RAM for ${requestedMemoryMb} MB. Copy the image to more nodes or use a shared storage. ${summary}`);
}

function stripCidr(ip) { return String(ip || '').split('/')[0].trim(); }
function ipToLong(ip) {
  const parts = String(ip || '').split('.').map(Number);
  if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return null;
  return (((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3]) >>> 0;
}
function longToIp(value) {
  const num = Number(value) >>> 0;
  return [(num >>> 24) & 255, (num >>> 16) & 255, (num >>> 8) & 255, num & 255].join('.');
}
function pingIp(ip) {
  return new Promise((resolve, reject) => {
    const child = spawn('ping', ['-n', '-c', '1', '-W', '1', ip], {
      stdio: 'ignore'
    });

    child.once('error', error => {
      reject(new Error(`Unable to check IP availability with ping: ${error.message}`));
    });

    child.once('close', code => {
      if (code === 0) return resolve(true);
      if (code === 1) return resolve(false);
      reject(new Error(`Unable to check IP availability with ping (exit code ${code})`));
    });
  });
}

async function allocateIp(start, end, used) {
  const first = ipToLong(start); const last = ipToLong(end);
  if (first === null || last === null || first > last) return null;

  let checkedByPing = 0;
  let pingResponses = 0;

  for (let value = first; value <= last; value += 1) {
    const ip = longToIp(value);
    if (used.has(ip)) continue;

    checkedByPing += 1;
    const responds = await pingIp(ip);
    if (responds) {
      pingResponses += 1;
      used.add(ip);
      continue;
    }

    return { ip, checkedByPing, pingResponses };
  }

  return null;
}

async function addEvent(jobId, phase, messageEn, messageDe, technicalMessage = '', level = 'info', progress = null) {
  await run(`INSERT INTO provisioning_job_events (job_id, level, phase, message_en, message_de, technical_message)
    VALUES (?, ?, ?, ?, ?, ?)`, [jobId, level, phase, messageEn, messageDe, technicalMessage || '']);
  if (progress !== null) {
    await run('UPDATE provisioning_jobs SET phase = ?, progress = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [phase, progress, jobId]);
  }
}

async function getJob(jobId, userId = null) {
  const params = [jobId];
  let filter = 'j.id = ?';
  if (userId !== null) { filter += ' AND j.user_id = ?'; params.push(userId); }
  const job = await get(`
    SELECT j.*, c.name AS cluster_name, COALESCE(tp.display_name, asd.app_name, src.name) AS template_name,
      COALESCE(tp.profile_type, CASE WHEN j.app_deployment_id IS NOT NULL THEN 'docker' END) AS profile_type,
      tp.source_type AS template_source_type
    FROM provisioning_jobs j
    JOIN proxmox_clusters c ON c.id = j.cluster_id
    LEFT JOIN template_profiles tp ON tp.id = j.template_profile_id
    LEFT JOIN app_store_deployments asd ON asd.id = j.app_deployment_id
    LEFT JOIN resources src ON src.id = j.clone_source_resource_id
    WHERE ${filter}
  `, params);
  if (!job) return null;
  const events = await all(`SELECT id, level, phase, message_en, message_de, created_at
    FROM provisioning_job_events WHERE job_id = ? ORDER BY id ASC`, [jobId]);
  return {
    id: job.id, status: job.status, phase: job.phase, progress: job.progress,
    hostname: job.hostname, cores: job.requested_cores, memoryMb: job.requested_memory_mb,
    diskGb: job.requested_disk_gb, vmid: job.vmid, ip: job.ip, node: job.node,
    resourceId: job.resource_id, error: job.error_message, clusterName: job.cluster_name,
    templateName: job.template_name, profileType: job.profile_type, sourceType: job.template_source_type || 'archive',
    createdAt: job.created_at, startedAt: job.started_at, finishedAt: job.finished_at,
    appDeploymentId: job.app_deployment_id || null,
    cloneSourceResourceId: job.clone_source_resource_id || null,
    events: events.map(e => ({ id: e.id, level: e.level, phase: e.phase, messageEn: e.message_en, messageDe: e.message_de, createdAt: e.created_at }))
  };
}

async function listJobsForUser(userId, limit = 20) {
  const rows = await all(`
    SELECT id
    FROM provisioning_jobs
    WHERE user_id = ?
      AND (
        status IN ('queued','running')
        OR progress < 100
        OR finished_at IS NULL
        OR (status = 'success' AND finished_at > datetime('now', '-30 seconds'))
        OR (status = 'failed'  AND finished_at > datetime('now', '-300 seconds'))
      )
    ORDER BY id DESC
    LIMIT ?
  `, [userId, limit]);
  return Promise.all(rows.map(row => getJob(row.id, userId)));
}

async function createJob({ userId, clusterId, templateProfileId, hostname, cores, memoryMb, diskGb, rootPassword, appDeploymentId = null, appOsVersion = null, cloneSourceResourceId = null, custom = null }) {
  // 1.5.146: custom = network, node, CT ID and features from the form ("Only for me", UPC only)
  const result = await run(`INSERT INTO provisioning_jobs
    (user_id, cluster_id, template_profile_id, hostname, requested_cores, requested_memory_mb, requested_disk_gb, root_password_encrypted, app_deployment_id, app_os_version, clone_source_resource_id, custom_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [userId, clusterId, templateProfileId, hostname, cores, memoryMb, diskGb, encrypt(rootPassword), appDeploymentId, appOsVersion, cloneSourceResourceId, custom ? JSON.stringify(custom) : null]);
  await addEvent(result.lastID, 'queued', 'Provisioning job queued.', 'Bereitstellungsauftrag wurde eingereiht.', '', 'info', 0);
  queueWorker();
  return getJob(result.lastID, userId);
}

function parseCustom(value) {
  if (!value) return null;
  try { const parsed = JSON.parse(value); return parsed && typeof parsed === 'object' ? parsed : null; } catch (_) { return null; }
}

// 1.5.146: CT ID from the form; taken anywhere in the cluster (or by a queued job) = error
async function checkChosenVmid(clusterUrl, apiToken, vmid, reservedIds = []) {
  const resources = await getClusterResources(clusterUrl, apiToken);
  const used = new Set(resources.map(item => Number(item.vmid)).filter(Boolean));
  reservedIds.forEach(id => used.add(Number(id)));
  if (used.has(Number(vmid))) throw new Error(`CT ID ${vmid} is already in use`);
  return Number(vmid);
}

// 1.5.147: a queued job that already asked for this CT ID (containers and apps)
async function vmidQueued(clusterId, vmid) {
  const rows = await all(`SELECT custom_json FROM provisioning_jobs WHERE cluster_id = ? AND status IN ('queued','running') AND custom_json IS NOT NULL`, [clusterId]);
  return rows.some((row) => Number(parseCustom(row.custom_json)?.vmid) === Number(vmid));
}

function customProvisionOptions(custom) {
  const out = { customNetwork: custom.mode !== 'pool', features: custom.features || null, onboot: !!custom.onboot };
  if (custom.mode === 'static' || custom.mode === 'dhcp') {
    Object.assign(out, {
      bridge: custom.bridge || 'vmbr0', vlan: custom.vlan || null, mtu: custom.mtu || null,
      dnsServers: custom.dns || [], searchDomain: custom.searchDomain || '', dhcp: custom.mode === 'dhcp'
    });
  }
  if (custom.mode === 'static') Object.assign(out, { ip: custom.ip, ipPrefix: custom.prefix, gateway: custom.gateway || '' });
  return out;
}

async function waitForDhcpIp(clusterUrl, apiToken, node, vmid, attempts = 10) {
  for (let i = 0; i < attempts; i += 1) {
    const ips = await getContainerIps(clusterUrl, apiToken, node, 'lxc', vmid, 'running').catch(() => []);
    const found = ips.map(entry => stripCidr(entry.ipv4 || entry.ip || '')).find(Boolean);
    if (found) return found;
    await new Promise(resolve => setTimeout(resolve, 3000));
  }
  return null;
}

function queueWorker() {
  if (workerRunning || isSystemUpdateDraining()) return;
  workerRunning = true;
  setImmediate(processQueue);
}

async function processQueue() {
  try {
    let job;
    while (!isSystemUpdateDraining() && (job = await get(`SELECT * FROM provisioning_jobs WHERE status = 'queued' ORDER BY id ASC LIMIT 1`))) {
      // 1.3.167: claim atomically – a job cancelled in the meantime is skipped.
      const claimed = await run(`UPDATE provisioning_jobs SET status = 'running', started_at = COALESCE(started_at, CURRENT_TIMESTAMP), updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'queued'`, [job.id]);
      if (!claimed.changes) continue;
      try { await executeJob(job.id); }
      catch (error) {
        const message = String(error?.message || 'Provisioning failed').slice(0, 500);
        await addEvent(job.id, 'failed', 'Provisioning failed.', 'Bereitstellung fehlgeschlagen.', message, 'error', 100);
        await run(`UPDATE provisioning_jobs SET status = 'failed', phase = 'failed', progress = 100, error_message = ?, root_password_encrypted = '', finished_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [message, job.id]);
        if (job.app_deployment_id) {
          await require('./appStoreService').onProvisioningFailed(job.app_deployment_id, message).catch(() => {});
        }
      }
    }
  } finally {
    workerRunning = false;
    const pending = await get(`SELECT id FROM provisioning_jobs WHERE status = 'queued' LIMIT 1`);
    if (pending && !isSystemUpdateDraining()) queueWorker();
  }
}

async function executeJob(jobId) {
  const job = await get(`SELECT j.*, u.email AS user_email, c.*, tp.volid, tp.display_name, tp.profile_type, tp.tags,
      tp.enabled, tp.present, tp.source_type AS template_source_type, tp.source_node AS template_source_node, tp.os_kind AS template_os_kind,
      tp.source_vmid AS template_source_vmid, tp.min_disk_gb AS template_min_disk_gb
    FROM provisioning_jobs j
    JOIN users u ON u.id = j.user_id
    JOIN proxmox_clusters c ON c.id = j.cluster_id
    LEFT JOIN template_profiles tp ON tp.id = j.template_profile_id
    WHERE j.id = ?`, [jobId]);
  if (job?.clone_source_resource_id) return executeCloneJob(jobId, job);
  const isAppJob = !!job?.app_deployment_id;
  if (!job || (!isAppJob && (!job.volid || !job.enabled || !job.present))) throw new Error('The selected template is no longer available');
  if (!isAppJob && job.template_source_type === 'iso') return executeVmJob(jobId, job);
  const apiToken = decrypt(job.api_token);
  const password = decrypt(job.root_password_encrypted);

  // App Store jobs use the portal-managed Debian base image instead of a
  // Self-service template profile; it is resolved/downloaded per target node.
  const sourceType = isAppJob ? 'archive' : (job.template_source_type || 'archive');
  const appStore = isAppJob ? require('./appStoreService') : null;
  const appOsVersion = String(job.app_os_version || '12');
  let ostemplate = isAppJob ? '' : job.volid;
  await addEvent(jobId, 'validate', 'Checking limits and cluster permissions…', 'Limits und Cluster-Berechtigungen werden geprüft…', '', 'info', 8);
  const caps = await getCapabilities(job.url, apiToken);
  // 1.5.156: without UPC firewall rules ("Only for me") Sys.Audit is not needed; VM.Config.Network stays (Proxmox needs it for net0)
  const firewallOffNow = await require('./portalFirewallService').firewallOff();
  if (!caps.canProvision || !caps.canManageFirewall || (!caps.canVerifyFirewall && !firewallOffNow)) throw new Error('Required Proxmox permissions are missing');
  if (sourceType === 'lxc-template' && !caps.canClone) throw new Error('Prepared LXC templates require the Proxmox VM.Clone privilege');
  if (sourceType === 'lxc-template' && !caps.canConsole) throw new Error('Prepared LXC templates require the Proxmox VM.Console privilege to initialize the new root password');
  if (!firewallOffNow) {
    const firewall = await getClusterFirewallStatus(job.url, apiToken);
    if (!firewall.enabled) throw new Error('Proxmox datacenter firewall is disabled');
  }

  await addEvent(jobId, 'reserve', 'Reserving VMID and checking IP availability in the portal pool…', 'VMID wird reserviert und die IP-Verfügbarkeit im Portal-Pool geprüft…', '', 'info', 18);
  const reservedMachines = await all('SELECT vmid FROM provisioned_machines WHERE cluster_id = ?', [job.cluster_id]);
  const reservedJobs = await all(`SELECT vmid FROM provisioning_jobs WHERE cluster_id = ? AND id != ? AND status IN ('queued','running') AND vmid IS NOT NULL`, [job.cluster_id, jobId]);
  const custom = parseCustom(job.custom_json);
  const vmid = custom?.vmid
    ? await checkChosenVmid(job.url, apiToken, custom.vmid, [...reservedMachines, ...reservedJobs].map(r => r.vmid))
    : await getNextVmidInRange(job.url, apiToken, job.vmid_min, job.vmid_max, [...reservedMachines, ...reservedJobs].map(r => r.vmid));
  const usedIps = new Set((await all('SELECT ip FROM provisioned_machines WHERE cluster_id = ? AND ip IS NOT NULL', [job.cluster_id])).map(r => stripCidr(r.ip)).filter(Boolean));
  const activeJobIps = await all(`SELECT ip FROM provisioning_jobs WHERE cluster_id = ? AND id != ? AND status IN ('queued','running') AND ip IS NOT NULL`, [job.cluster_id, jobId]);
  activeJobIps.forEach(r => usedIps.add(stripCidr(r.ip)));
  const lateralDestinations = new Set();
  const liveResources = await getAllContainers(job.url, apiToken).catch(() => []);
  for (const item of liveResources) {
    const ips = await getContainerIps(job.url, apiToken, item.node, item.type, item.vmid).catch(() => []);
    ips.forEach(entry => { const ipv4 = stripCidr(entry.ipv4 || entry.ip || ''); if (ipv4) { usedIps.add(ipv4); lateralDestinations.add(ipv4); } });
  }
  (await getClusterNodeAddresses(job.url, apiToken).catch(() => [])).forEach(address => lateralDestinations.add(address));
  // 1.5.146: a static IP from the form is checked like a pool address (known guests and ping), DHCP has none yet
  let ipReservation;
  if (custom?.mode === 'static') {
    if (usedIps.has(custom.ip) || lateralDestinations.has(custom.ip)) throw new Error(`IP address ${custom.ip} is already in use`);
    if (await pingIp(custom.ip).catch(() => false)) throw new Error(`IP address ${custom.ip} is already in use`);
    ipReservation = { ip: custom.ip, checkedByPing: 1, pingResponses: 0 };
  } else if (custom?.mode === 'dhcp') {
    ipReservation = { ip: null, checkedByPing: 0, pingResponses: 0 };
  } else {
    // 1.5.147: in "Only for me" (UPC) the pool is optional
    if (!job.ip_start || !job.ip_end || !job.gateway) throw new Error('No IP pool is set for this cluster. Choose a static IP or DHCP, or set a pool under Self-Service.');
    ipReservation = await allocateIp(job.ip_start, job.ip_end, usedIps);
  }
  if (!ipReservation) throw new Error('No free IP address available in the configured range');
  let ip = ipReservation.ip;

  const nodes = await getOnlineNodes(job.url, apiToken);
  if (!nodes.length) throw new Error('No online node available');
  const onlineNodes = new Set(nodes.map(item => item.node));
  if (sourceType === 'lxc-template' && (!job.template_source_node || !onlineNodes.has(job.template_source_node))) {
    throw new Error('The node containing the prepared LXC template is not online');
  }

  if (sourceType === 'lxc-template') {
    const prepared = await getPreparedLxcTemplates(job.url, apiToken);
    const exists = prepared.some(item => item.sourceNode === job.template_source_node && Number(item.sourceVmid) === Number(job.template_source_vmid));
    if (!exists) throw new Error('Prepared LXC template is no longer present on Proxmox');
  }

  let imageNodes = null;
  if (!isAppJob && sourceType !== 'lxc-template') {
    imageNodes = await findImageNodes(nodes, job.volid, (nodeName) => getNodeTemplates(job.url, apiToken, nodeName, job.template_storage || 'local'));
    if (!imageNodes.size) throw new Error(`The image ${job.volid} is on no online node. Upload it again and use Sync from Proxmox.`);
    if (imageNodes.size < nodes.length) {
      await addEvent(jobId, 'reserve', `The image is only on ${Array.from(imageNodes).join(', ')}.`, `Das Image liegt nur auf ${Array.from(imageNodes).join(', ')}.`, `volid=${job.volid}`, 'info', 20);
    }
  }

  const rankedNodes = rankProvisioningNodes(nodes, job.requested_memory_mb, { appJob: isAppJob });
  // 1.5.146: a node chosen in the form is used even when the RAM headroom rule would skip it
  if (custom?.node && !onlineNodes.has(custom.node)) throw new Error(`Node ${custom.node} is not online`);
  if (custom?.node && imageNodes && !imageNodes.has(custom.node)) throw new Error(`The selected image is not on node ${custom.node}`);
  const memoryCandidates = custom?.node
    ? rankedNodes.filter(item => item.node === custom.node)
    : rankedNodes.filter(item => item.fitsMemory && (!imageNodes || imageNodes.has(item.node)));
  if (!memoryCandidates.length && imageNodes && imageNodes.size < nodes.length) {
    throw imageNodeError(job.volid, imageNodes, rankedNodes, job.requested_memory_mb);
  }
  if (!memoryCandidates.length) {
    throw new Error(isAppJob
      ? `No online node has ${job.requested_memory_mb} MB RAM that is not already allocated to running servers. ${nodeCapacitySummary(rankedNodes)}`
      : `No online node has enough RAM headroom for ${job.requested_memory_mb} MB. Placement keeps projected host RAM usage at or below ${Math.round(MAX_PROJECTED_NODE_MEMORY_USAGE * 100)}%. ${nodeCapacitySummary(rankedNodes)}`);
  }

  let selectedNode = null;
  let selectedStorage = '';
  const rejectedTargets = [];
  for (const candidate of memoryCandidates) {
    if (isAppJob) {
      try {
        ostemplate = await appStore.ensureAppBaseTemplate(job, apiToken, candidate.node, appOsVersion, async (template, storage) => {
          await addEvent(jobId, 'template', `Downloading the Debian ${appOsVersion} base image on ${candidate.node}…`, `Debian-${appOsVersion}-Basisimage wird auf ${candidate.node} heruntergeladen…`, `template=${template} storage=${storage}`, 'info', 22);
        });
      } catch (error) {
        rejectedTargets.push(`${candidate.node}: ${String(error.message || error).slice(0, 300)}`);
        continue;
      }
    } else if (imageNodes && !imageNodes.has(candidate.node)) {
      rejectedTargets.push(`${candidate.node}: template unavailable`);
      continue;
    }

    const storages = await getNodeStorages(job.url, apiToken, candidate.node, 'rootdir').catch(() => []);
    const storageNames = storages.map(item => item.storage);
    const targetStorage = storageNames.includes(job.storage || 'local') ? (job.storage || 'local') : storageNames[0];
    if (!targetStorage) {
      rejectedTargets.push(`${candidate.node}: no usable root storage`);
      continue;
    }

    selectedNode = candidate;
    selectedStorage = targetStorage;
    break;
  }

  if (!selectedNode) {
    const detail = rejectedTargets.length ? ` ${rejectedTargets.join('; ')}` : '';
    throw new Error(`No suitable node is available for this template and storage.${detail}`);
  }

  const node = selectedNode.node;
  await run('UPDATE provisioning_jobs SET vmid = ?, ip = ?, node = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [vmid, ip, node, jobId]);
  await addEvent(
    jobId,
    'reserve',
    ip ? `Reserved VMID ${vmid} and IP ${ip}.` : `Reserved VMID ${vmid}. The IP comes from DHCP.`,
    ip ? `VMID ${vmid} und IP ${ip} wurden reserviert.` : `VMID ${vmid} wurde reserviert. Die IP kommt per DHCP.`,
    `vmid=${vmid} ip=${ip} storage=${selectedStorage} pingChecks=${ipReservation.checkedByPing} pingResponses=${ipReservation.pingResponses}`,
    'info',
    28
  );

  const progressMap = {
    create: [42, 'Creating the LXC container from the CT archive…', 'LXC-Container wird aus dem CT-Archiv erstellt…', `template=${ostemplate}`],
    features: [43, 'The Proxmox token may only set nesting – creating the container with nesting enabled…', 'Der Proxmox-Token darf nur Nesting setzen – Container wird mit Nesting erstellt…', 'keyctl=1 requires root@pam; retried with nesting=1'],
    featuresDropped: [43, 'The Proxmox token may not set keyctl or FUSE – creating the container without these options…', 'Der Proxmox-Token darf keyctl und FUSE nicht setzen – Container wird ohne diese Optionen erstellt…', 'keyctl/fuse require root@pam; retried without features'],
    clone: [42, 'Creating a full clone of the prepared LXC template…', 'Vorbereitetes LXC-Template wird als Full Clone erstellt…', `source=${job.template_source_node}/${job.template_source_vmid}`],
    migrate: [48, 'Moving the cloned container to the selected node…', 'Geklonter Container wird auf die ausgewählte Node verschoben…', 'placement migration'],
    configure: [52, 'Applying hostname, CPU, RAM and network settings…', 'Hostname, CPU, RAM und Netzwerk werden neu gesetzt…', `hostname=${job.hostname}`],
    firewall: [64, 'Rebuilding firewall isolation…', 'Firewall-Isolation wird neu eingerichtet…', `blocked_destinations=${lateralDestinations.size}`],
    start: [74, 'Starting the container…', 'Container wird gestartet…', `node=${node} vmid=${vmid}`],
    filesystem: [82, 'Applying the requested container disk size…', 'Gewünschte Container-Speichergröße wird gesetzt…', `storage=${selectedStorage} disk=${job.requested_disk_gb}G`],
    password: [88, 'Setting the new root password inside the cloned container…', 'Neues Root-Passwort wird im geklonten Container gesetzt…', `node=${node} vmid=${vmid}`],
    restart: [93, 'Restarting the container to secure the console…', 'Container wird neu gestartet, um die Konsole abzusichern…', `node=${node} vmid=${vmid}`]
  };
  // 1.5.16: Hermes test installations get the extra Proxmox tag "app-test"
  // (HERMES_TEST_TAG sets another name, HERMES_TEST_TAG=0 none). The tag lives
  // as long as the test container; deleting the test removes the container.
  let appTags = 'app-store';
  if (isAppJob) {
    const testTag = String(process.env.HERMES_TEST_TAG ?? 'app-test').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
    if (testTag && testTag !== '0') {
      const deployment = await get('SELECT requested_by FROM app_store_deployments WHERE id = ?', [job.app_deployment_id]).catch(() => null);
      if (deployment?.requested_by === 'hermes-test') appTags = `app-store;${testTag}`;
    }
  }
  const provisionOptions = {
    vmid, node, hostname: job.hostname, storage: selectedStorage,
    diskGb: job.requested_disk_gb, cores: job.requested_cores, memoryMb: job.requested_memory_mb,
    password, bridge: job.bridge || 'vmbr0', ip, ipPrefix: job.ip_prefix || 24,
    gateway: job.gateway, tags: isAppJob ? appTags : (job.tags || ''), profileType: isAppJob ? 'docker' : (job.profile_type || 'base'), blockedDestinations: Array.from(lateralDestinations),
    onProgress: async phase => {
      const item = progressMap[phase];
      if (item) await addEvent(jobId, phase, item[1], item[2], item[3] || '', 'info', item[0]);
    }
  };
  if (custom) Object.assign(provisionOptions, customProvisionOptions(custom));

  // 1.4.171: SSH keys marked "new servers" go straight into containers created from a CT archive
  const sshPublicKeys = !isAppJob && sourceType !== 'lxc-template' ? await require('./sshKeyService').autoKeysFor(job.user_id) : '';
  if (sourceType === 'lxc-template') {
    await clonePreparedLxcTemplate(job.url, apiToken, job.template_source_node, job.template_source_vmid, provisionOptions);
  } else {
    await createLxcContainer(job.url, apiToken, node, { ...provisionOptions, ostemplate, sshPublicKeys });
  }
  // 1.5.146: with DHCP the address is known only once the container runs
  if (!ip && custom?.mode === 'dhcp') {
    ip = await waitForDhcpIp(job.url, apiToken, node, vmid);
    if (ip) await run('UPDATE provisioning_jobs SET ip = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [ip, jobId]);
  }

  const templateLabel = isAppJob ? `Debian ${appOsVersion}` : (job.display_name || 'LXC');
  await addEvent(jobId, 'verify', `Verifying ${templateLabel} container state…`, `${templateLabel}-Containerstatus wird geprüft…`, '', 'info', 94);
  await run('INSERT INTO provisioned_machines (cluster_id, vmid, ip, hostname, source_template, user_id) VALUES (?, ?, ?, ?, ?, ?)', [job.cluster_id, vmid, ip, job.hostname, ostemplate, job.user_id]);
  require('./ownNetworkService').scheduleOwnNetworkSync(30000);
  const resourceResult = await run(`INSERT INTO resources (name, container_id, cluster_id, user_id, web_url, public_url, admin_url, resource_type)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [job.hostname, String(vmid), job.cluster_id, job.user_id, '', '', '', 'lxc']);
  await syncResourceAccessGrants(resourceResult.lastID, { reset: true, assignedAt: job.started_at || job.created_at || null });
  // 1.5.130: UPC just created this guest, so an older app link on the same VMID is stale.
  require('./appLinkGuardService').checkVmid(job.cluster_id, vmid, { newResourceId: resourceResult.lastID, justCreated: true, trigger: 'provisioning' }).catch(() => {});
  if (sshPublicKeys) await require('./sshKeyService').rememberAutoKeys(job.user_id, resourceResult.lastID);
  await run(`INSERT INTO resource_credentials
    (resource_id, label, username, secret_encrypted, url, notes, created_by, created_by_role, purpose)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [resourceResult.lastID, 'Root-Passwort', 'root', encrypt(password), '', 'Automatisch beim Erstellen des Containers gespeichert.', job.user_id, 'user', 'general']);
  await run(`INSERT INTO audit_log (user_id, user_email, action, target, details, ip) VALUES (?, ?, ?, ?, ?, '')`, [job.user_id, job.user_email, 'machine.create', `resource:${resourceResult.lastID}`, `LXC ${job.hostname} (VMID ${vmid}, ${ip || 'DHCP'}, ${templateLabel})`]);
  await addEvent(jobId, 'complete', 'Container is ready.', 'Container ist bereit.', `resource_id=${resourceResult.lastID} node=${node} vmid=${vmid}`, 'success', 100);
  await run(`UPDATE provisioning_jobs SET status = 'success', phase = 'complete', progress = 100, resource_id = ?, finished_at = CURRENT_TIMESTAMP, root_password_encrypted = '', updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [resourceResult.lastID, jobId]);
  if (isAppJob) appStore.onProvisioningSucceeded(job.app_deployment_id, resourceResult.lastID);
}

/**
 * 1.5.27: "Server klonen" – a full copy of one of the user's own self-service containers.
 * Same reservation, placement and isolation as a new container: new VMID, new IP from the
 * portal pool, own firewall. A running original is cloned from a temporary snapshot that is
 * removed afterwards. Without a new root password the copy keeps the one of the original.
 */
async function executeCloneJob(jobId, job) {
  const apiToken = decrypt(job.api_token);
  const password = decrypt(job.root_password_encrypted || '');
  const source = await get(`SELECT r.*, pm.id AS provisioned_id FROM resources r
    JOIN provisioned_machines pm ON pm.cluster_id = r.cluster_id AND CAST(pm.vmid AS TEXT) = CAST(r.container_id AS TEXT)
    WHERE r.id = ?`, [job.clone_source_resource_id]);
  if (!source || Number(source.user_id) !== Number(job.user_id) || Number(source.cluster_id) !== Number(job.cluster_id)) {
    throw new Error('The server to clone is no longer available');
  }

  await addEvent(jobId, 'validate', 'Checking limits and cluster permissions…', 'Limits und Cluster-Berechtigungen werden geprüft…', '', 'info', 8);
  const caps = await getCapabilities(job.url, apiToken);
  // 1.5.156: without UPC firewall rules ("Only for me") Sys.Audit is not needed; VM.Config.Network stays (Proxmox needs it for net0)
  const firewallOffNow = await require('./portalFirewallService').firewallOff();
  if (!caps.canProvision || !caps.canManageFirewall || (!caps.canVerifyFirewall && !firewallOffNow)) throw new Error('Required Proxmox permissions are missing');
  if (!caps.canClone) throw new Error('Cloning requires the Proxmox VM.Clone privilege');
  if (!firewallOffNow) {
    const firewall = await getClusterFirewallStatus(job.url, apiToken);
    if (!firewall.enabled) throw new Error('Proxmox datacenter firewall is disabled');
  }

  const liveResources = await getAllContainers(job.url, apiToken).catch(() => []);
  const live = liveResources.find((item) => String(item.vmid) === String(source.container_id));
  if (!live) throw new Error('The server to clone was not found on Proxmox');
  if (live.type !== 'lxc') throw new Error('Only containers can be cloned');
  const sourceNode = live.node;
  const sourceVmid = live.vmid;

  await addEvent(jobId, 'reserve', 'Reserving VMID and checking IP availability in the portal pool…', 'VMID wird reserviert und die IP-Verfügbarkeit im Portal-Pool geprüft…', '', 'info', 14);
  const reservedMachines = await all('SELECT vmid FROM provisioned_machines WHERE cluster_id = ?', [job.cluster_id]);
  const reservedJobs = await all(`SELECT vmid FROM provisioning_jobs WHERE cluster_id = ? AND id != ? AND status IN ('queued','running') AND vmid IS NOT NULL`, [job.cluster_id, jobId]);
  const vmid = await getNextVmidInRange(job.url, apiToken, job.vmid_min, job.vmid_max, [...reservedMachines, ...reservedJobs].map(r => r.vmid));
  const usedIps = new Set((await all('SELECT ip FROM provisioned_machines WHERE cluster_id = ? AND ip IS NOT NULL', [job.cluster_id])).map(r => stripCidr(r.ip)).filter(Boolean));
  (await all(`SELECT ip FROM provisioning_jobs WHERE cluster_id = ? AND id != ? AND status IN ('queued','running') AND ip IS NOT NULL`, [job.cluster_id, jobId])).forEach(r => usedIps.add(stripCidr(r.ip)));
  const lateralDestinations = new Set();
  for (const item of liveResources) {
    const ips = await getContainerIps(job.url, apiToken, item.node, item.type, item.vmid).catch(() => []);
    ips.forEach(entry => { const ipv4 = stripCidr(entry.ipv4 || entry.ip || ''); if (ipv4) { usedIps.add(ipv4); lateralDestinations.add(ipv4); } });
  }
  (await getClusterNodeAddresses(job.url, apiToken).catch(() => [])).forEach(address => lateralDestinations.add(address));
  // 1.5.147: own IP of the copy ("Only for me", UPC), checked like a pool address; DHCP has none yet
  const custom = parseCustom(job.custom_json);
  let ipReservation;
  if (custom?.mode === 'static') {
    if (usedIps.has(custom.ip) || lateralDestinations.has(custom.ip)) throw new Error(`IP address ${custom.ip} is already in use`);
    if (await pingIp(custom.ip).catch(() => false)) throw new Error(`IP address ${custom.ip} is already in use`);
    ipReservation = { ip: custom.ip };
  } else if (custom?.mode === 'dhcp') {
    ipReservation = { ip: null };
  } else {
    if (!job.ip_start || !job.ip_end || !job.gateway) throw new Error('No IP pool is set for this cluster. Choose a static IP or DHCP, or set a pool under Self-Service.');
    ipReservation = await allocateIp(job.ip_start, job.ip_end, usedIps);
  }
  if (!ipReservation) throw new Error('No free IP address available in the configured range');
  let ip = ipReservation.ip;

  // Placement: next to the original when it has room (no migration), otherwise the best node.
  const nodes = await getOnlineNodes(job.url, apiToken);
  if (!nodes.length) throw new Error('No online node available');
  const ranked = rankProvisioningNodes(nodes, job.requested_memory_mb).filter(item => item.fitsMemory);
  if (!ranked.length) throw new Error(`No online node has enough RAM headroom for ${job.requested_memory_mb} MB. ${nodeCapacitySummary(rankProvisioningNodes(nodes, job.requested_memory_mb))}`);
  const target = ranked.find(item => item.node === sourceNode) || ranked[0];
  const storages = await getNodeStorages(job.url, apiToken, target.node, 'rootdir').catch(() => []);
  const storageNames = storages.map(item => item.storage);
  const targetStorage = storageNames.includes(job.storage || 'local') ? (job.storage || 'local') : storageNames[0];
  if (!targetStorage) throw new Error(`${target.node}: no usable root storage`);
  const node = target.node;

  await run('UPDATE provisioning_jobs SET vmid = ?, ip = ?, node = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [vmid, ip, node, jobId]);
  await addEvent(jobId, 'reserve', ip ? `Reserved VMID ${vmid} and IP ${ip}.` : `Reserved VMID ${vmid}. The IP comes from DHCP.`, ip ? `VMID ${vmid} und IP ${ip} wurden reserviert.` : `VMID ${vmid} wurde reserviert. Die IP kommt per DHCP.`, `vmid=${vmid} ip=${ip} storage=${targetStorage}`, 'info', 22);

  // A running container can only be fully cloned from a snapshot.
  let snapname = '';
  if (live.status === 'running') {
    snapname = `portal-clone-${jobId}`;
    await addEvent(jobId, 'snapshot', `Creating a temporary snapshot of ${source.name}…`, `Temporärer Snapshot von ${source.name} wird erstellt…`, `snapshot=${snapname}`, 'info', 28);
    try {
      await createLxcSnapshot(job.url, apiToken, sourceNode, sourceVmid, snapname, 'Temporary snapshot for a portal clone');
    } catch (error) {
      throw new Error(`The storage of ${source.name} does not support snapshots while it is running. Stop the server and clone it again. (${String(error.message || error).slice(0, 200)})`);
    }
  }

  const progressMap = {
    clone: [40, `Copying ${source.name}…`, `${source.name} wird kopiert…`, `source=${sourceNode}/${sourceVmid}`],
    migrate: [50, 'Moving the copy to the selected node…', 'Kopie wird auf die ausgewählte Node verschoben…', 'placement migration'],
    configure: [56, 'Applying hostname, CPU, RAM and network settings…', 'Hostname, CPU, RAM und Netzwerk werden gesetzt…', `hostname=${job.hostname}`],
    firewall: [66, 'Rebuilding firewall isolation…', 'Firewall-Isolation wird neu eingerichtet…', `blocked_destinations=${lateralDestinations.size}`],
    start: [76, 'Starting the copy…', 'Kopie wird gestartet…', `node=${node} vmid=${vmid}`],
    filesystem: [84, 'Applying the requested disk size…', 'Gewünschte Speichergröße wird gesetzt…', `storage=${targetStorage} disk=${job.requested_disk_gb}G`],
    password: [88, 'Setting the new root password…', 'Neues Root-Passwort wird gesetzt…', `node=${node} vmid=${vmid}`],
    restart: [93, 'Restarting the copy to secure the console…', 'Kopie wird neu gestartet, um die Konsole abzusichern…', `node=${node} vmid=${vmid}`]
  };
  try {
    await clonePreparedLxcTemplate(job.url, apiToken, sourceNode, sourceVmid, {
      vmid, node, hostname: job.hostname, storage: targetStorage,
      diskGb: job.requested_disk_gb, cores: job.requested_cores, memoryMb: job.requested_memory_mb,
      password, bridge: job.bridge || 'vmbr0', ip, ipPrefix: job.ip_prefix || 24, gateway: job.gateway,
      tags: '', blockedDestinations: Array.from(lateralDestinations), snapname, cloneLabel: 'Server',
      ...(custom && custom.mode !== 'pool' ? { ...customProvisionOptions(custom), features: null, onboot: undefined, keepSourceBridge: !!custom.keepSourceBridge } : {}),
      onProgress: async (phase) => {
        const item = progressMap[phase];
        if (item) await addEvent(jobId, phase, item[1], item[2], item[3] || '', 'info', item[0]);
      }
    });
  } finally {
    if (snapname) {
      await deleteLxcSnapshot(job.url, apiToken, sourceNode, sourceVmid, snapname).catch(async (error) => {
        await addEvent(jobId, 'snapshot', `The temporary snapshot ${snapname} could not be removed, please delete it under Backups.`, `Der temporäre Snapshot ${snapname} konnte nicht entfernt werden, bitte unter Backups löschen.`, String(error.message || error).slice(0, 300), 'warning', null).catch(() => {});
      });
    }
  }

  // 1.5.147: with DHCP the address of the copy is known only once it runs
  if (!ip && custom?.mode === 'dhcp') {
    ip = await waitForDhcpIp(job.url, apiToken, node, vmid);
    if (ip) await run('UPDATE provisioning_jobs SET ip = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [ip, jobId]);
  }
  await addEvent(jobId, 'verify', 'Saving the copy in the portal…', 'Kopie wird im Portal gespeichert…', '', 'info', 95);
  await run('INSERT INTO provisioned_machines (cluster_id, vmid, ip, hostname, source_template, user_id) VALUES (?, ?, ?, ?, ?, ?)', [job.cluster_id, vmid, ip, job.hostname, `clone:${source.id}`, job.user_id]);
  require('./ownNetworkService').scheduleOwnNetworkSync(30000);
  const resourceResult = await run(`INSERT INTO resources (name, container_id, cluster_id, user_id, web_url, public_url, admin_url, resource_type)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [job.hostname, String(vmid), job.cluster_id, job.user_id, '', '', '', 'lxc']);
  const newId = resourceResult.lastID;
  await syncResourceAccessGrants(newId, { reset: true, assignedAt: job.started_at || job.created_at || null });
  require('./appLinkGuardService').checkVmid(job.cluster_id, vmid, { newResourceId: newId, justCreated: true, trigger: 'clone' }).catch(() => {}); // 1.5.130
  // Same SSH keys (they are on the copied disk) and the owner's credentials of the original.
  await require('./sshKeyService').copyResourceKeys(source.id, newId).catch(() => {});
  const credentialFilter = password ? `AND NOT (LOWER(COALESCE(username, '')) = 'root' AND COALESCE(purpose, 'general') = 'general')` : '';
  await run(`INSERT INTO resource_credentials (resource_id, label, username, secret_encrypted, url, notes, created_by, created_by_role, purpose, is_ssh_console, is_rdp)
    SELECT ?, label, username, secret_encrypted, url, notes, created_by, created_by_role, purpose, is_ssh_console, is_rdp
    FROM resource_credentials WHERE resource_id = ? AND COALESCE(created_by_role, 'user') = 'user' AND created_by = ? ${credentialFilter}`, [newId, source.id, job.user_id]).catch(() => {});
  if (password) {
    await run(`INSERT INTO resource_credentials
      (resource_id, label, username, secret_encrypted, url, notes, created_by, created_by_role, purpose)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [newId, 'Root-Passwort', 'root', encrypt(password), '', 'Automatisch beim Klonen gespeichert.', job.user_id, 'user', 'general']);
  }
  await run(`INSERT INTO audit_log (user_id, user_email, action, target, details, ip) VALUES (?, ?, ?, ?, ?, '')`, [job.user_id, job.user_email, 'machine.clone', `resource:${newId}`, `${source.name} -> ${job.hostname} (VMID ${vmid}, ${ip || 'DHCP'})`]);
  await addEvent(jobId, 'complete', 'Copy is ready.', 'Kopie ist bereit.', `resource_id=${newId} node=${node} vmid=${vmid}`, 'success', 100);
  await run(`UPDATE provisioning_jobs SET status = 'success', phase = 'complete', progress = 100, resource_id = ?, finished_at = CURRENT_TIMESTAMP, root_password_encrypted = '', updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [newId, jobId]);
}

/**
 * 1.3.166: self-service VM from a local ISO image. Same reservation, placement
 * and isolation rules as containers; the user installs the OS in the web
 * console with the portal-assigned network values.
 */
async function executeVmJob(jobId, job) {
  const apiToken = decrypt(job.api_token);
  await addEvent(jobId, 'validate', 'Checking limits and cluster permissions…', 'Limits und Cluster-Berechtigungen werden geprüft…', '', 'info', 8);
  const caps = await getCapabilities(job.url, apiToken);
  // 1.5.156: without UPC firewall rules ("Only for me") Sys.Audit is not needed; VM.Config.Network stays (Proxmox needs it for net0)
  const firewallOffNow = await require('./portalFirewallService').firewallOff();
  if (!caps.canProvision || !caps.canManageFirewall || (!caps.canVerifyFirewall && !firewallOffNow)) throw new Error('Required Proxmox permissions are missing');
  if (!caps.canConsole) throw new Error('The Proxmox token needs the VM.Console privilege – the operating system is installed through the web console');
  if (!firewallOffNow) {
    const firewall = await getClusterFirewallStatus(job.url, apiToken);
    if (!firewall.enabled) throw new Error('Proxmox datacenter firewall is disabled');
  }

  await addEvent(jobId, 'reserve', 'Reserving VMID and checking IP availability in the portal pool…', 'VMID wird reserviert und die IP-Verfügbarkeit im Portal-Pool geprüft…', '', 'info', 18);
  const reservedMachines = await all('SELECT vmid FROM provisioned_machines WHERE cluster_id = ?', [job.cluster_id]);
  const reservedJobs = await all(`SELECT vmid FROM provisioning_jobs WHERE cluster_id = ? AND id != ? AND status IN ('queued','running') AND vmid IS NOT NULL`, [job.cluster_id, jobId]);
  const vmid = await getNextVmidInRange(job.url, apiToken, job.vmid_min, job.vmid_max, [...reservedMachines, ...reservedJobs].map(r => r.vmid));
  const usedIps = new Set((await all('SELECT ip FROM provisioned_machines WHERE cluster_id = ? AND ip IS NOT NULL', [job.cluster_id])).map(r => stripCidr(r.ip)).filter(Boolean));
  const activeJobIps = await all(`SELECT ip FROM provisioning_jobs WHERE cluster_id = ? AND id != ? AND status IN ('queued','running') AND ip IS NOT NULL`, [job.cluster_id, jobId]);
  activeJobIps.forEach(r => usedIps.add(stripCidr(r.ip)));
  const lateralDestinations = new Set();
  const liveResources = await getAllContainers(job.url, apiToken).catch(() => []);
  for (const item of liveResources) {
    const ips = await getContainerIps(job.url, apiToken, item.node, item.type, item.vmid).catch(() => []);
    ips.forEach(entry => { const ipv4 = stripCidr(entry.ipv4 || entry.ip || ''); if (ipv4) { usedIps.add(ipv4); lateralDestinations.add(ipv4); } });
  }
  (await getClusterNodeAddresses(job.url, apiToken).catch(() => [])).forEach(address => lateralDestinations.add(address));
  const ipReservation = await allocateIp(job.ip_start, job.ip_end, usedIps);
  if (!ipReservation) throw new Error('No free IP address available in the configured range');
  const ip = ipReservation.ip;

  const nodes = await getOnlineNodes(job.url, apiToken);
  if (!nodes.length) throw new Error('No online node available');
  const isoStorage = String(job.volid || '').split(':')[0] || job.iso_storage || 'local';
  const imageNodes = await findImageNodes(nodes, job.volid, (nodeName) => getNodeIsos(job.url, apiToken, nodeName, isoStorage));
  if (!imageNodes.size) throw new Error(`The image ${job.volid} is on no online node. Upload it again and use Sync from Proxmox.`);
  if (imageNodes.size < nodes.length) {
    await addEvent(jobId, 'reserve', `The ISO is only on ${Array.from(imageNodes).join(', ')}.`, `Das ISO liegt nur auf ${Array.from(imageNodes).join(', ')}.`, `volid=${job.volid}`, 'info', 20);
  }
  const rankedNodes = rankProvisioningNodes(nodes, job.requested_memory_mb, { appJob: true });
  const memoryCandidates = rankedNodes.filter(item => item.fitsMemory && imageNodes.has(item.node));
  if (!memoryCandidates.length && imageNodes.size < nodes.length) throw imageNodeError(job.volid, imageNodes, rankedNodes, job.requested_memory_mb);
  if (!memoryCandidates.length) throw new Error(`No online node has ${job.requested_memory_mb} MB RAM that is not already allocated to running servers. ${nodeCapacitySummary(rankedNodes)}`);

  // Windows: prefer a node that also has the VirtIO driver ISO.
  const osKindEarly = String(job.template_os_kind || 'linux');
  if (/^win/.test(osKindEarly) && memoryCandidates.length > 1) {
    const withDrivers = new Set();
    for (const candidate of memoryCandidates) {
      const isoStorages = await getNodeStorages(job.url, apiToken, candidate.node, 'iso').catch(() => []);
      for (const storage of isoStorages) {
        const isos = await getNodeIsos(job.url, apiToken, candidate.node, storage.storage).catch(() => []);
        if (isos.some(item => /virtio-win/i.test(String(item.name || item.volid || '')))) { withDrivers.add(candidate.node); break; }
      }
    }
    memoryCandidates.sort((a, b) => Number(withDrivers.has(b.node)) - Number(withDrivers.has(a.node)));
  }

  let selectedNode = null;
  let selectedStorage = '';
  const rejectedTargets = [];
  for (const candidate of memoryCandidates) {
    const storages = await getNodeStorages(job.url, apiToken, candidate.node, 'images').catch(() => []);
    const names = storages.map(item => item.storage);
    const preferred = job.storage || 'local-lvm';
    const target = names.includes(preferred) ? preferred : names[0];
    if (!target) { rejectedTargets.push(`${candidate.node}: no storage for VM disks`); continue; }
    selectedNode = candidate;
    selectedStorage = target;
    break;
  }
  if (!selectedNode) throw new Error(`No suitable node is available for this ISO.${rejectedTargets.length ? ` ${rejectedTargets.join('; ')}` : ''}`);
  const node = selectedNode.node;
  // 1.4.0: Windows – attach the VirtIO driver ISO when it is on this node.
  const osKind = String(job.template_os_kind || 'linux');
  const windows = /^win/.test(osKind);
  const drv = osKind === 'win10' ? 'w10' : 'w11';
  let virtioIso = '';
  if (windows) {
    const isoStorages = await getNodeStorages(job.url, apiToken, node, 'iso').catch(() => []);
    for (const storage of isoStorages) {
      const isos = await getNodeIsos(job.url, apiToken, node, storage.storage).catch(() => []);
      const found = isos.find(item => /virtio-win/i.test(String(item.name || item.volid || '')));
      if (found) { virtioIso = found.volid; break; }
    }
  }
  await run('UPDATE provisioning_jobs SET vmid = ?, ip = ?, node = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [vmid, ip, node, jobId]);
  await addEvent(jobId, 'reserve', `Reserved VMID ${vmid} and IP ${ip}.`, `VMID ${vmid} und IP ${ip} wurden reserviert.`, `vmid=${vmid} ip=${ip} storage=${selectedStorage}`, 'info', 28);

  const dnsServers = normalizeDnsServers();
  const progressMap = {
    create: [45, 'Creating the virtual machine…', 'Virtuelle Maschine wird erstellt…', `iso=${job.volid}`],
    firewall: [65, 'Setting up firewall isolation…', 'Firewall-Isolation wird eingerichtet…', `blocked_destinations=${lateralDestinations.size}`],
    start: [80, 'Starting the VM from the ISO…', 'VM wird vom ISO gestartet…', `node=${node} vmid=${vmid}`]
  };
  let machineId = null;
  try {
  await createIsolatedIsoVm(job.url, apiToken, node, {
    vmid, hostname: job.hostname, storage: selectedStorage, diskGb: job.requested_disk_gb, cores: job.requested_cores,
    memoryMb: job.requested_memory_mb, iso: job.volid, bridge: job.bridge || 'vmbr0', ip, ipPrefix: job.ip_prefix || 24,
    gateway: job.gateway, dnsServers: dnsServers.join(' '), blockedDestinations: Array.from(lateralDestinations), tags: job.tags || '', start: false,
    osKind, virtioIso,
    onCreated: async () => {
      const inserted = await run('INSERT INTO provisioned_machines (cluster_id, vmid, ip, hostname, source_template, user_id) VALUES (?, ?, ?, ?, ?, ?)', [job.cluster_id, vmid, ip, job.hostname, job.volid, job.user_id]);
      machineId = inserted.lastID;
    },
    onProgress: async phase => {
      const item = progressMap[phase];
      if (item) await addEvent(jobId, phase, item[1], item[2], item[3] || '', 'info', item[0]);
    }
  });
  } catch (error) {
    // The VM was removed again: release its VMID and IP. If it could not be
    // removed, the row stays so the IP is never handed out twice.
    if (machineId && !error.cleanupFailed) await run('DELETE FROM provisioned_machines WHERE id = ?', [machineId]).catch(() => {});
    throw error;
  }

  await addEvent(jobId, 'verify', 'Registering the VM in the portal…', 'VM wird im Portal eingetragen…', '', 'info', 94);
  require('./ownNetworkService').scheduleOwnNetworkSync(30000);
  const resourceResult = await run(`INSERT INTO resources (name, container_id, cluster_id, user_id, web_url, public_url, admin_url, resource_type)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, [job.hostname, String(vmid), job.cluster_id, job.user_id, '', '', '', 'qemu']);
  await syncResourceAccessGrants(resourceResult.lastID, { reset: true, assignedAt: job.started_at || job.created_at || null });
  require('./appLinkGuardService').checkVmid(job.cluster_id, vmid, { newResourceId: resourceResult.lastID, justCreated: true, trigger: 'provisioning' }).catch(() => {}); // 1.5.130
  const prefix = job.ip_prefix || 24;
  const networkNotes = [
    `IP: ${ip}/${prefix}`,
    `Gateway: ${job.gateway}`,
    `DNS: ${dnsServers.join(', ')}`,
    windows
      ? 'Nach der Windows-Installation unter Netzwerkadapter → IPv4 als statische Adresse eintragen. Andere Adressen werden von der Firewall blockiert. / After installing Windows, set these as static IPv4 values of the network adapter. Other addresses are blocked by the firewall.'
      : 'Diese Werte im Installer manuell eintragen (statische IP). Andere Adressen werden von der Firewall blockiert. / Enter these values in the installer (static IP). Other addresses are blocked by the firewall.',
    ...(windows && virtioIso ? ['Treiber / Drivers: Laufwerk „virtio-win“ – Festplatte: vioscsi\\' + drv + '\\amd64, Netzwerk: NetKVM\\' + drv + '\\amd64 (oder virtio-win-guest-tools.exe nach der Installation).'] : [])
  ].join('\n');
  await run(`INSERT INTO resource_credentials
    (resource_id, label, username, secret_encrypted, url, notes, created_by, created_by_role, purpose)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [resourceResult.lastID, 'Netzwerk für die Installation', '', null, '', networkNotes, job.user_id, 'user', 'general']).catch(() => {});
  await run(`INSERT INTO audit_log (user_id, user_email, action, target, details, ip) VALUES (?, ?, ?, ?, ?, '')`, [job.user_id, job.user_email, 'machine.create', `resource:${resourceResult.lastID}`, `VM ${job.hostname} (VMID ${vmid}, ${ip}, ISO ${job.volid})`]);
  if (windows) {
    await addEvent(jobId, 'complete', virtioIso
      ? 'Windows: if the installer shows no disk, click "Load driver" and choose the virtio-win drive (vioscsi\\' + drv + '\\amd64). Install the network driver later with virtio-win-guest-tools.exe from the same drive.'
      : 'Windows: the VM uses SATA and an Intel network card, no extra drivers are needed. Tip: put virtio-win.iso on the Proxmox ISO storage for faster VirtIO devices in new VMs.',
    virtioIso
      ? 'Windows: Zeigt der Installer keine Festplatte, „Treiber laden“ wählen und das Laufwerk virtio-win öffnen (vioscsi\\' + drv + '\\amd64). Den Netzwerktreiber danach mit virtio-win-guest-tools.exe vom selben Laufwerk installieren.'
      : 'Windows: Die VM nutzt SATA und eine Intel-Netzwerkkarte, es sind keine Zusatztreiber nötig. Tipp: virtio-win.iso auf den Proxmox-ISO-Speicher legen, dann bekommen neue VMs die schnelleren VirtIO-Geräte.',
    `os=${osKind} virtio=${virtioIso || 'none'}`, 'info', 99);
  }
  await addEvent(jobId, 'complete', `VM is ready. Open the console – the VM starts then and shows the boot menu. Install the operating system with IP ${ip}/${prefix}, gateway ${job.gateway} and DNS ${dnsServers.join(', ')}.`,
    `VM ist bereit. Öffne die Konsole – die VM startet dann und zeigt das Boot-Menü. Installiere das Betriebssystem mit IP ${ip}/${prefix}, Gateway ${job.gateway} und DNS ${dnsServers.join(', ')}.`,
    `resource_id=${resourceResult.lastID} node=${node} vmid=${vmid}`, 'success', 100);
  await run(`UPDATE provisioning_jobs SET status = 'success', phase = 'complete', progress = 100, resource_id = ?, finished_at = CURRENT_TIMESTAMP, root_password_encrypted = '', updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [resourceResult.lastID, jobId]);
}

async function resumeProvisioningJobs() {
  try {
    // 1.3.167: a VM job interrupted by a restart may have left a registered
    // machine without a portal resource. Remove that VM (only if its name still
    // matches the job) and its row, so nothing unknown keeps the IP.
    const interrupted = await all(`SELECT j.id, j.vmid, j.node, j.hostname, j.cluster_id, c.url, c.api_token
      FROM provisioning_jobs j JOIN proxmox_clusters c ON c.id = j.cluster_id
      LEFT JOIN template_profiles tp ON tp.id = j.template_profile_id
      WHERE j.status = 'running' AND j.vmid IS NOT NULL AND tp.source_type = 'iso'`).catch(() => []);
    for (const job of interrupted) {
      try {
        const resource = await get(`SELECT id FROM resources WHERE cluster_id = ? AND CAST(container_id AS TEXT) = CAST(? AS TEXT)`, [job.cluster_id, job.vmid]);
        if (resource) continue;
        const apiToken = decrypt(job.api_token);
        const live = (await getAllContainers(job.url, apiToken).catch(() => [])).find((item) => String(item.vmid) === String(job.vmid) && item.type === 'qemu');
        if (live && String(live.name || '') === String(job.hostname)) {
          await require('./proxmoxService').destroyProxmoxResource(job.url, apiToken, live.node, 'qemu', live.vmid);
        }
        if (!live || String(live.name || '') === String(job.hostname)) {
          await run('DELETE FROM provisioned_machines WHERE cluster_id = ? AND CAST(vmid AS TEXT) = CAST(? AS TEXT)', [job.cluster_id, job.vmid]);
        }
      } catch (error) {
        console.warn(`Cleanup of interrupted VM job ${job.id} failed: ${error.message}`);
      }
    }
    await run(`UPDATE provisioning_jobs SET status = 'failed', phase = 'failed', progress = 100, error_message = 'Backend restarted during provisioning', root_password_encrypted = '', finished_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE status = 'running'`);
    queueWorker();
  } catch (err) {
    console.error('Provisioning job recovery failed:', err.message);
  }
}

module.exports = { createJob, getJob, listJobsForUser, queueWorker, resumeProvisioningJobs, rankProvisioningNodes, checkChosenVmid, vmidQueued };
