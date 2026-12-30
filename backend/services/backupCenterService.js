// 1.5.102: backup center of a cluster for administrators ("Only for me": the owner; "Share with friends":
// the administrators). Backup jobs (Proxmox /cluster/backup), backups on every backup storage of the
// cluster (local, NFS, Proxmox Backup Server), restore, protection, notes and snapshots of the guests.
const { get, all } = require('../config/database');
const { decrypt } = require('./cryptoService');
const proxmox = require('./proxmoxService');
const pbs = require('./pbsService');
const taskWarnings = require('./taskWarnings');

const httpError = (message, status = 400) => Object.assign(new Error(message), { status, statusCode: status });
const enc = encodeURIComponent;

async function clusterById(id) {
  const row = await get('SELECT id, name, url, api_token FROM proxmox_clusters WHERE id = ?', [Number(id)]);
  if (!row) throw httpError('Cluster not found.', 404);
  return { ...row, token: decrypt(row.api_token) };
}

// 1.5.161: with several clusters the page preselects the first set-up one in alphabetical order:
// backupsReady = the cluster has a backup job or a Backup Server storage, nodeBackupsReady = node backups
// have server, datastore and token. Each cluster is asked once and in parallel, at most 5 s; a cluster
// that does not answer counts as not set up. BACKUP_CLUSTER_PROBE=0 skips the questions to Proxmox.
async function backupsReadyOf(row) {
  try {
    const client = clientOf({ ...row, token: decrypt(row.api_token) }, 5000);
    const [jobs, storages] = await Promise.all([pve(client, 'get', '/cluster/backup').catch(() => []), pve(client, 'get', '/storage').catch(() => [])]);
    return (jobs || []).length > 0 || (storages || []).some((item) => item.type === 'pbs');
  } catch (_) { return false; }
}

async function listClusters() {
  const rows = await all('SELECT id, name, url, api_token FROM proxmox_clusters ORDER BY name COLLATE NOCASE');
  if (rows.length < 2) return rows.map((row) => ({ id: row.id, name: row.name }));
  const nodeReady = new Set((await all(`SELECT cluster_id FROM node_backup_config
    WHERE pbs_server_id IS NOT NULL AND COALESCE(datastore, '') <> '' AND COALESCE(token_secret, '') <> ''`).catch(() => [])).map((row) => Number(row.cluster_id)));
  const probe = process.env.BACKUP_CLUSTER_PROBE !== '0';
  const ready = await Promise.all(rows.map((row) => (probe ? backupsReadyOf(row) : false)));
  return rows.map((row, index) => ({ id: row.id, name: row.name, backupsReady: ready[index], nodeBackupsReady: nodeReady.has(Number(row.id)) }));
}

function clientOf(cluster, timeout = 30000) {
  return proxmox.createProxmoxClient(cluster.url, cluster.token, timeout);
}

async function pve(client, method, path, data) {
  const response = await client.request({ method, url: `/api2/json${path}`, data });
  if (response.status >= 300) {
    const detail = response.data?.errors ? Object.values(response.data.errors).join(' ') : '';
    const message = String(response.data?.message || '').trim() || `Proxmox answered with HTTP ${response.status}.`;
    throw httpError(`${message}${detail ? ` ${detail}` : ''}`.trim(), response.status === 403 ? 403 : 424);
  }
  return response.data?.data;
}

const kindOf = (item) => {
  const text = `${item.volid || ''} ${item.format || ''} ${item.subtype || ''}`;
  if (/vzdump-qemu|:backup\/vm\/|pbs-vm|qemu/.test(text)) return 'qemu';
  if (/vzdump-lxc|:backup\/ct\/|pbs-ct|lxc/.test(text)) return 'lxc';
  return null;
};

function parseKeep(value) {
  const keep = {};
  String(value || '').split(',').forEach((part) => {
    const [key, raw] = part.split('=');
    const number = Number.parseInt(raw, 10);
    if (/^keep-(last|hourly|daily|weekly|monthly|yearly|all)$/.test(String(key || '').trim()) && Number.isInteger(number)) keep[key.trim()] = number;
  });
  return keep;
}

function presentJob(job) {
  return {
    id: job.id, enabled: job.enabled === undefined ? true : Number(job.enabled) === 1,
    schedule: job.schedule || (job.starttime ? `${job.dow ? `${job.dow} ` : ''}${job.starttime}` : ''),
    storage: job.storage || '', mode: job.mode || 'snapshot', compress: job.compress || '',
    all: Number(job.all || 0) === 1, vmids: String(job.vmid || '').split(',').map((value) => Number(value)).filter(Boolean),
    exclude: String(job.exclude || '').split(',').map((value) => Number(value)).filter(Boolean),
    node: job.node || '', comment: job.comment || '', notesTemplate: job['notes-template'] || '',
    keep: parseKeep(job['prune-backups']), nextRun: job['next-run'] ? Number(job['next-run']) : null
  };
}

const SCHEDULE = /^[A-Za-z0-9 ,:.*/\-]{1,60}$/;

function jobBody(input, { create }) {
  const body = {};
  const schedule = String(input?.schedule || '').trim();
  if (!SCHEDULE.test(schedule)) throw httpError('The schedule is invalid.');
  body.schedule = schedule;
  const storage = String(input?.storage || '').trim();
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(storage)) throw httpError('Choose a backup storage.');
  body.storage = storage;
  body.mode = ['snapshot', 'suspend', 'stop'].includes(input?.mode) ? input.mode : 'snapshot';
  body.enabled = input?.enabled === false ? 0 : 1;
  body.compress = 'zstd';
  if (input?.all) {
    body.all = 1;
    const exclude = (input.exclude || []).map(Number).filter((value) => Number.isInteger(value) && value > 0);
    if (exclude.length) body.exclude = exclude.join(','); else if (!create) body.delete = 'exclude,vmid';
  } else {
    const vmids = (input?.vmids || []).map(Number).filter((value) => Number.isInteger(value) && value > 0);
    if (!vmids.length) throw httpError('Choose at least one server or app.');
    body.vmid = vmids.join(',');
    if (!create) body.all = 0;
  }
  const keep = Object.entries(input?.keep || {})
    .map(([key, value]) => [key, Number.parseInt(value, 10)])
    .filter(([key, value]) => /^keep-(last|daily|weekly|monthly|yearly)$/.test(key) && Number.isInteger(value) && value > 0)
    .map(([key, value]) => `${key}=${Math.min(value, 999)}`);
  if (keep.length) body['prune-backups'] = keep.join(','); else if (!create) body.delete = [body.delete, 'prune-backups'].filter(Boolean).join(',');
  const comment = String(input?.comment || '').trim().slice(0, 120);
  if (comment) body.comment = comment; else if (!create) body.delete = [body.delete, 'comment'].filter(Boolean).join(',');
  body['notes-template'] = String(input?.notesTemplate || '{{guestname}}').slice(0, 120);
  return body;
}

async function guestsOf(client) {
  const resources = await pve(client, 'get', '/cluster/resources?type=vm');
  return (resources || []).filter((item) => !Number(item.template)).map((item) => ({
    vmid: Number(item.vmid), name: item.name || `${item.type} ${item.vmid}`, type: item.type, node: item.node, status: item.status
  })).sort((a, b) => a.vmid - b.vmid);
}

async function onlineNodes(client) {
  const list = await pve(client, 'get', '/nodes');
  return (list || []).filter((item) => item.status === 'online').map((item) => item.node).sort();
}

// backup capable storages with usage; shared ones (NFS, PBS, CIFS) once, local ones per node
async function backupStorages(client, nodes) {
  const config = await pve(client, 'get', '/storage');
  const list = (config || []).filter((item) => String(item.content || '').split(',').includes('backup') && !Number(item.disable || 0));
  const resources = await pve(client, 'get', '/cluster/resources?type=storage').catch(() => []);
  return list.map((item) => {
    const shared = Number(item.shared || 0) === 1 || ['pbs', 'nfs', 'cifs', 'cephfs'].includes(item.type);
    const restrict = item.nodes ? String(item.nodes).split(',').map((value) => value.trim()) : null;
    const usable = nodes.filter((node) => !restrict || restrict.includes(node));
    const usage = (resources || []).filter((entry) => entry.storage === item.storage && usable.includes(entry.node));
    const first = usage[0] || {};
    return {
      storage: item.storage, type: item.type, shared, nodes: shared ? usable.slice(0, 1) : usable,
      server: item.server || '', datastore: item.datastore || '', fingerprint: item.fingerprint || '',
      used: shared ? Number(first.disk || 0) : usage.reduce((sum, entry) => sum + Number(entry.disk || 0), 0),
      total: shared ? Number(first.maxdisk || 0) : usage.reduce((sum, entry) => sum + Number(entry.maxdisk || 0), 0)
    };
  });
}

async function backupsOn(client, storage) {
  const out = [];
  for (const node of storage.nodes) {
    // eslint-disable-next-line no-await-in-loop
    const items = await pve(client, 'get', `/nodes/${enc(node)}/storage/${enc(storage.storage)}/content?content=backup`).catch(() => []);
    (items || []).forEach((item) => {
      out.push({
        volid: item.volid, storage: storage.storage, storageType: storage.type, node, vmid: Number(item.vmid || 0),
        kind: kindOf(item), time: Number(item.ctime || 0), size: Number(item.size || 0), notes: item.notes || '',
        protected: Number(item.protected || 0) === 1, verification: item.verification?.state || null, format: item.format || ''
      });
    });
  }
  return out;
}

async function recentTasks(client) {
  const list = await pve(client, 'get', '/cluster/tasks').catch(() => []);
  const tasks = (list || []).filter((task) => ['vzdump', 'qmrestore', 'vzrestore', 'qmrollback', 'vzrollback'].includes(task.type))
    .sort((a, b) => Number(b.starttime || 0) - Number(a.starttime || 0)).slice(0, 40)
    .map((task) => {
      const status = task.status || (task.endtime ? 'OK' : 'running');
      return {
        upid: task.upid, node: task.node, type: task.type, vmid: task.id ? Number(task.id) || null : null, start: Number(task.starttime || 0), end: Number(task.endtime || 0), status,
        outcome: taskWarnings.taskOutcome(status, Boolean(task.endtime)), warningCount: taskWarnings.warningCount(status), warnings: []
      };
    });
  // 1.5.156: a run with warnings saved its guests; the reasons come from the log (only the shown runs)
  await Promise.all(tasks.slice(0, 15).filter((task) => task.outcome === 'warning' && /^[A-Za-z0-9._-]{1,63}$/.test(String(task.node))).map(async (task) => {
    const log = await pve(client, 'get', `/nodes/${enc(task.node)}/tasks/${enc(task.upid)}/log?limit=2000`).catch(() => []);
    task.warnings = taskWarnings.parseWarnings(log);
  }));
  return tasks;
}

// which stored PBS connection belongs to a cluster storage of type pbs (same host and port)
async function pbsLinks(storages) {
  const servers = await pbs.listServers().catch(() => []);
  const hostOf = (value) => { try { return new URL(/^https?:/.test(value) ? value : `https://${value}`).hostname.toLowerCase(); } catch (_) { return String(value || '').toLowerCase(); } };
  return storages.filter((item) => item.type === 'pbs').map((item) => {
    const match = servers.find((server) => hostOf(server.url) === hostOf(item.server));
    return { storage: item.storage, serverId: match ? match.id : null, datastore: item.datastore };
  });
}

async function state(clusterId) {
  const cluster = await clusterById(clusterId);
  const client = clientOf(cluster);
  const nodes = await onlineNodes(client);
  const [guests, storages, jobs, tasks] = await Promise.all([
    guestsOf(client), backupStorages(client, nodes), pve(client, 'get', '/cluster/backup').catch(() => []), recentTasks(client)
  ]);
  const backups = (await Promise.all(storages.map((storage) => backupsOn(client, storage)))).flat().sort((a, b) => b.time - a.time);
  return {
    cluster: { id: cluster.id, name: cluster.name }, nodes, guests, storages,
    jobs: (jobs || []).map(presentJob).sort((a, b) => String(a.id).localeCompare(String(b.id))),
    backups, tasks, pbsLinks: await pbsLinks(storages)
  };
}

// 1.5.153: servers of a cluster without a backup newer than `days` (admin overview). null when the cluster does not use
// backups or when a backup storage did not answer: a storage that is offline must not look like missing backups.
async function withoutRecentBackup(clusterId, days = 7) {
  const cluster = await clusterById(clusterId);
  const client = clientOf(cluster, 10000);
  const nodes = await onlineNodes(client);
  const [guests, storages, jobs] = await Promise.all([guestsOf(client), backupStorages(client, nodes), pve(client, 'get', '/cluster/backup').catch(() => [])]);
  const latest = new Map();
  for (const storage of storages) {
    if (!storage.nodes.length) return null;
    for (const node of storage.nodes) {
      // eslint-disable-next-line no-await-in-loop
      const items = await pve(client, 'get', `/nodes/${enc(node)}/storage/${enc(storage.storage)}/content?content=backup`);
      (items || []).forEach((item) => latest.set(Number(item.vmid), Math.max(latest.get(Number(item.vmid)) || 0, Number(item.ctime || 0))));
    }
  }
  if (!latest.size && !(jobs || []).some((job) => Number(job.enabled ?? 1) === 1)) return null;
  const limit = Date.now() / 1000 - days * 86400;
  return guests.filter((guest) => (latest.get(guest.vmid) || 0) < limit).map((guest) => ({ vmid: guest.vmid, name: guest.name, last: latest.get(guest.vmid) || null }));
}

async function createJob(clusterId, input) {
  const client = clientOf(await clusterById(clusterId));
  await pve(client, 'post', '/cluster/backup', jobBody(input, { create: true }));
}

async function updateJob(clusterId, jobId, input) {
  if (!/^[A-Za-z0-9._:-]{1,80}$/.test(String(jobId))) throw httpError('Backup job not found.', 404);
  const client = clientOf(await clusterById(clusterId));
  const body = jobBody(input, { create: false });
  await pve(client, 'put', `/cluster/backup/${enc(jobId)}`, body);
}

async function setJobEnabled(clusterId, jobId, enabled) {
  if (!/^[A-Za-z0-9._:-]{1,80}$/.test(String(jobId))) throw httpError('Backup job not found.', 404);
  const client = clientOf(await clusterById(clusterId));
  await pve(client, 'put', `/cluster/backup/${enc(jobId)}`, { enabled: enabled ? 1 : 0 });
}

async function deleteJob(clusterId, jobId) {
  if (!/^[A-Za-z0-9._:-]{1,80}$/.test(String(jobId))) throw httpError('Backup job not found.', 404);
  const client = clientOf(await clusterById(clusterId));
  await pve(client, 'delete', `/cluster/backup/${enc(jobId)}`);
}

// "Run now": one vzdump per node with the guests of the job that live there
async function runJob(clusterId, jobId) {
  const client = clientOf(await clusterById(clusterId));
  const job = (await pve(client, 'get', '/cluster/backup') || []).map(presentJob).find((item) => String(item.id) === String(jobId));
  if (!job) throw httpError('Backup job not found.', 404);
  const guests = await guestsOf(client);
  const chosen = job.all ? guests.filter((guest) => !job.exclude.includes(guest.vmid)) : guests.filter((guest) => job.vmids.includes(guest.vmid));
  const byNode = new Map();
  chosen.filter((guest) => !job.node || guest.node === job.node).forEach((guest) => byNode.set(guest.node, [...(byNode.get(guest.node) || []), guest.vmid]));
  if (!byNode.size) throw httpError('The job has no server or app to back up.');
  const started = [];
  for (const [node, vmids] of byNode) {
    // eslint-disable-next-line no-await-in-loop
    const upid = await pve(client, 'post', `/nodes/${enc(node)}/vzdump`, {
      vmid: vmids.join(','), storage: job.storage, mode: job.mode, compress: 'zstd', 'notes-template': job.notesTemplate || '{{guestname}}'
    });
    started.push({ node, upid, count: vmids.length });
  }
  return started;
}

// a single server or app backed up right now
async function backupNow(clusterId, input) {
  const client = clientOf(await clusterById(clusterId));
  const guest = (await guestsOf(client)).find((item) => item.vmid === Number(input?.vmid));
  if (!guest) throw httpError('Server not found.', 404);
  const storage = String(input?.storage || '').trim();
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(storage)) throw httpError('Choose a backup storage.');
  const upid = await pve(client, 'post', `/nodes/${enc(guest.node)}/vzdump`, {
    vmid: String(guest.vmid), storage, mode: ['snapshot', 'suspend', 'stop'].includes(input?.mode) ? input.mode : 'snapshot', compress: 'zstd',
    'notes-template': String(input?.notes || '').trim().slice(0, 120) || '{{guestname}}'
  });
  return { node: guest.node, upid };
}

async function findBackup(client, input) {
  const storages = await backupStorages(client, await onlineNodes(client));
  const storage = storages.find((item) => item.storage === String(input?.storage || ''));
  if (!storage) throw httpError('Backup not found.', 404);
  const backup = (await backupsOn(client, storage)).find((item) => item.volid === String(input?.volid || ''));
  if (!backup) throw httpError('Backup not found.', 404);
  return backup;
}

async function deleteBackup(clusterId, input) {
  const client = clientOf(await clusterById(clusterId));
  const backup = await findBackup(client, input);
  if (backup.protected) throw httpError('The backup is protected. Remove the protection first.', 409);
  return pve(client, 'delete', `/nodes/${enc(backup.node)}/storage/${enc(backup.storage)}/content/${enc(backup.volid)}`);
}

async function updateBackup(clusterId, input) {
  const client = clientOf(await clusterById(clusterId));
  const backup = await findBackup(client, input);
  const body = {};
  if (typeof input?.protected === 'boolean') body.protected = input.protected ? 1 : 0;
  if (typeof input?.notes === 'string') body.notes = input.notes.slice(0, 500);
  if (!Object.keys(body).length) return;
  await pve(client, 'put', `/nodes/${enc(backup.node)}/storage/${enc(backup.storage)}/content/${enc(backup.volid)}`, body);
}

async function waitStopped(client, guest) {
  if (guest.status === 'stopped') return;
  const upid = await pve(client, 'post', `/nodes/${enc(guest.node)}/${guest.type}/${guest.vmid}/status/stop`, {});
  await proxmox.waitForProxmoxTask(client, guest.node, upid, 180000);
}

// restore: replace the server (it is stopped first) or create a new one with a free ID
async function restore(clusterId, input) {
  const client = clientOf(await clusterById(clusterId), 120000);
  const backup = await findBackup(client, input);
  const kind = backup.kind;
  if (!kind) throw httpError('This backup cannot be restored here.');
  const guests = await guestsOf(client);
  const nodes = await onlineNodes(client);
  const asNew = input?.target === 'new';
  let vmid = backup.vmid;
  let node = String(input?.node || '');
  const existing = guests.find((item) => item.vmid === vmid);
  if (asNew) {
    vmid = Number(input?.newVmid) || Number(await pve(client, 'get', '/cluster/nextid'));
    if (guests.some((item) => item.vmid === vmid)) throw httpError(`The ID ${vmid} is already in use.`, 409);
    if (!nodes.includes(node)) node = existing?.node && nodes.includes(existing.node) ? existing.node : nodes[0];
  } else {
    if (existing && existing.type !== kind) throw httpError('The backup belongs to a different kind of server.', 409);
    node = existing?.node || (nodes.includes(node) ? node : nodes[0]);
    if (existing) await waitStopped(client, existing);
  }
  if (!node) throw httpError('No node of the cluster is online.', 409);
  const body = kind === 'qemu'
    ? { vmid, archive: backup.volid, force: asNew ? 0 : 1, unique: asNew ? 1 : 0 }
    : { vmid, ostemplate: backup.volid, restore: 1, force: asNew ? 0 : 1, unique: asNew ? 1 : 0 };
  const storage = String(input?.targetStorage || '').trim();
  if (storage && /^[A-Za-z0-9._-]{1,64}$/.test(storage)) body.storage = storage;
  if (input?.start) body.start = 1;
  const upid = await pve(client, 'post', `/nodes/${enc(node)}/${kind}`, body);
  return { node, vmid, upid };
}

/* ---------------------------------------------------------------- snapshots */
async function guestOf(client, vmid) {
  const guest = (await guestsOf(client)).find((item) => item.vmid === Number(vmid));
  if (!guest) throw httpError('Server not found.', 404);
  return guest;
}

async function snapshots(clusterId, vmid) {
  const client = clientOf(await clusterById(clusterId));
  const guest = await guestOf(client, vmid);
  const list = await pve(client, 'get', `/nodes/${enc(guest.node)}/${guest.type}/${guest.vmid}/snapshot`);
  return (list || []).filter((item) => item.name !== 'current').map((item) => ({
    name: item.name, description: item.description || '', time: Number(item.snaptime || 0), parent: item.parent || null, vmstate: !!item.vmstate
  })).sort((a, b) => b.time - a.time);
}

const SNAP_NAME = /^[A-Za-z][A-Za-z0-9_-]{1,39}$/;

async function createSnapshot(clusterId, vmid, input) {
  const client = clientOf(await clusterById(clusterId));
  const guest = await guestOf(client, vmid);
  const name = String(input?.name || '').trim() || `upc-${new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-')}`;
  if (!SNAP_NAME.test(name)) throw httpError('The snapshot name may contain letters, digits, - and _ and must start with a letter.');
  return pve(client, 'post', `/nodes/${enc(guest.node)}/${guest.type}/${guest.vmid}/snapshot`, { snapname: name, description: String(input?.description || '').slice(0, 200) });
}

async function rollbackSnapshot(clusterId, vmid, name, input) {
  if (!SNAP_NAME.test(String(name))) throw httpError('Snapshot not found.', 404);
  const client = clientOf(await clusterById(clusterId));
  const guest = await guestOf(client, vmid);
  const body = guest.type === 'qemu' || input?.start ? { start: input?.start ? 1 : 0 } : {};
  return pve(client, 'post', `/nodes/${enc(guest.node)}/${guest.type}/${guest.vmid}/snapshot/${enc(name)}/rollback`, body);
}

async function deleteSnapshot(clusterId, vmid, name) {
  if (!SNAP_NAME.test(String(name))) throw httpError('Snapshot not found.', 404);
  const client = clientOf(await clusterById(clusterId));
  const guest = await guestOf(client, vmid);
  return pve(client, 'delete', `/nodes/${enc(guest.node)}/${guest.type}/${guest.vmid}/snapshot/${enc(name)}`);
}

// a stored Backup Server becomes a backup storage of the cluster (type pbs)
async function attachPbs(clusterId, input) {
  const client = clientOf(await clusterById(clusterId));
  const server = await pbs.serverById(input?.serverId);
  const datastore = String(input?.datastore || '').trim();
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(datastore)) throw httpError('Datastore not found.', 404);
  const id = String(input?.storage || `pbs-${datastore}`).trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 40);
  if (!/^[a-z][a-z0-9_-]{1,39}$/.test(id)) throw httpError('The storage name is invalid.');
  const existing = await pve(client, 'get', '/storage');
  if ((existing || []).some((item) => item.storage === id)) throw httpError(`The cluster already has a storage named ${id}.`, 409);
  const target = new URL(server.url);
  const fingerprint = server.fingerprint || await pbs.readFingerprint(server);
  const body = { storage: id, type: 'pbs', server: target.hostname, datastore, username: server.token_id, password: server.secretPlain, content: 'backup' };
  if (target.port && target.port !== '8007') body.port = Number(target.port);
  if (fingerprint) body.fingerprint = fingerprint;
  await pve(client, 'post', '/storage', body);
  return { storage: id };
}

async function taskLog(clusterId, node, upid) {
  if (!/^[A-Za-z0-9._-]{1,63}$/.test(String(node)) || !/^UPID:[^\s/]{10,200}$/.test(String(upid))) throw httpError('Task not found.', 404);
  const client = clientOf(await clusterById(clusterId));
  const [status, log] = await Promise.all([
    pve(client, 'get', `/nodes/${enc(node)}/tasks/${enc(upid)}/status`).catch(() => null),
    pve(client, 'get', `/nodes/${enc(node)}/tasks/${enc(upid)}/log?limit=500`).catch(() => [])
  ]);
  return { status: status?.status || 'unknown', exitstatus: status?.exitstatus || null, outcome: status?.status === 'stopped' ? taskWarnings.taskOutcome(status.exitstatus) : 'running', lines: (log || []).map((line) => line.t) };
}

module.exports = {
  withoutRecentBackup,
  listClusters, state, createJob, updateJob, setJobEnabled, deleteJob, runJob, backupNow, deleteBackup, updateBackup, restore,
  snapshots, createSnapshot, rollbackSnapshot, deleteSnapshot, attachPbs, taskLog
};
