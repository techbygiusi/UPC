/*
 * 1.5.152: manage templates from the portal (CT archives and ISO images).
 *
 * - Install: from the Proxmox appliance catalog (aplinfo) or from a download URL; every chosen
 *   node loads the file itself (Proxmox API, no shell). On a shared storage it is loaded once.
 * - Copy: a node-local image that only lies on some nodes is put on the others: again from the
 *   catalog or the stored download URL, otherwise the Tik of a node that has it sends the file to
 *   the portal (fixed action node_template_send) and the portal uploads it to the other nodes
 *   through the Proxmox API.
 * - Clean up: lists files nothing uses any more (not offered, no running order, no VM with the
 *   ISO attached, not the App Store base image) and deletes the chosen ones after confirmation.
 *   Prepared LXC templates are never touched.
 *
 * Work runs as jobs in the background (downloads take longer than a proxy request); the admin
 * page polls listJobs(). Jobs live in memory and are gone after a restart of the portal.
 */
const crypto = require('crypto');
const fs = require('fs');
const { Readable } = require('stream');
const { get, run, all } = require('../config/database');
const { decrypt } = require('./cryptoService');
const { createProxmoxClient, getOnlineNodes, getClusterResources } = require('./proxmoxService');
const { syncClusterTemplates, listClusterTemplates, parseSourceNodes } = require('./templateService');

const JOB_KEEP_MS = 30 * 60 * 1000;
const TASK_DEADLINE_MS = 3 * 60 * 60 * 1000;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,200}$/;
const CT_FILE = /\.tar\.(gz|xz|zst)$/i;
const ISO_FILE = /\.(iso|img)$/i;
const SHA256 = /^[a-f0-9]{64}$/i;
const VM_DISK_KEY = /^(ide|sata|scsi|virtio)\d+$/;

const jobs = new Map();
const usageCache = new Map();

const enc = encodeURIComponent;
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fileOf = (volid) => String(volid || '').split('/').pop();
const byName = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });

function fail(message, status = 400) {
  return Object.assign(new Error(message), { statusCode: status, status });
}

function proxmoxDetail(response) {
  const data = response?.data || {};
  if (data.errors && typeof data.errors === 'object') return Object.entries(data.errors).map(([key, value]) => `${key}: ${String(value).trim()}`).join('; ');
  return String(data.message || response?.statusText || '').trim();
}

function ensureOk(response, message) {
  if (response.status >= 200 && response.status < 300) return response.data?.data;
  const detail = proxmoxDetail(response);
  const hint = response.status === 403 ? ' The Proxmox token needs Datastore.AllocateTemplate on the storage (downloads from a URL also Sys.Modify on the node).' : '';
  throw fail(`${message} (HTTP ${response.status}${detail ? `: ${detail}` : ''}).${hint}`, 424);
}

async function clusterContext(clusterId) {
  const cluster = await get('SELECT * FROM proxmox_clusters WHERE id = ?', [Number(clusterId)]);
  if (!cluster) throw fail('Cluster not found', 404);
  const token = decrypt(cluster.api_token);
  const nodes = (await getOnlineNodes(cluster.url, token)).map((item) => String(item.node)).sort(byName);
  if (!nodes.length) throw fail('No online node available', 424);
  return { cluster, token, nodes, client: createProxmoxClient(cluster.url, token, 120000) };
}

function storageFor(cluster, content) {
  return content === 'iso' ? (cluster.iso_storage || 'local') : (cluster.template_storage || 'local');
}

/** Storage of every online node: { node: { active, shared, avail } } (missing when the node lacks it). */
async function storageOnNodes(ctx, storage, content) {
  const result = {};
  await Promise.all(ctx.nodes.map(async (node) => {
    try {
      const response = await ctx.client.get(`/api2/json/nodes/${enc(node)}/storage`);
      const list = response.status >= 200 && response.status < 300 ? (response.data?.data || []) : [];
      const item = list.find((entry) => entry.storage === storage);
      if (!item || item.enabled === 0 || item.active === 0) return;
      const contents = String(item.content || '').split(',').map((value) => value.trim());
      if (!contents.includes(content)) return;
      result[node] = { active: true, shared: Number(item.shared || 0) === 1, avail: Number(item.avail || 0) };
    } catch (_) { /* node counts as without this storage */ }
  }));
  return result;
}

async function listContent(ctx, node, storage, content) {
  const response = await ctx.client.get(`/api2/json/nodes/${enc(node)}/storage/${enc(storage)}/content`, { params: { content } });
  if (response.status < 200 || response.status >= 300) throw fail(`Content of ${storage} on ${node} could not be read (HTTP ${response.status})`, 424);
  return (response.data?.data || []).map((item) => ({ volid: String(item.volid || ''), size: Number(item.size || 0) }));
}

/* ------------------------------------------------------------------ JOBS */

function newJob({ clusterId, type, title, volid, targets }) {
  for (const [id, entry] of jobs) if (entry.finishedAt && Date.now() - entry.finishedAt > JOB_KEEP_MS) jobs.delete(id);
  const busy = [...jobs.values()].find((entry) => !entry.finishedAt && entry.clusterId === Number(clusterId) && volid && entry.volid === volid);
  if (busy) throw fail('This template is already being installed, copied or deleted. Wait until that job has finished.', 409);
  const job = {
    id: crypto.randomBytes(8).toString('hex'),
    clusterId: Number(clusterId), type, title, volid: volid || '',
    status: 'running', error: '', log: [], createdAt: Date.now(), finishedAt: null,
    targets: targets.map((node) => ({ node, state: 'waiting', percent: 0, message: '' }))
  };
  jobs.set(job.id, job);
  return job;
}

function say(job, line) {
  const stamp = new Date().toISOString().slice(11, 19);
  job.log.push(`${stamp}  ${line}`);
  if (job.log.length > 400) job.log.splice(0, job.log.length - 400);
}

function target(job, node) {
  return job.targets.find((entry) => entry.node === node);
}

function finish(job) {
  const failed = job.targets.filter((entry) => entry.state === 'failed');
  job.status = failed.length ? (failed.length === job.targets.length ? 'failed' : 'partial') : 'done';
  if (failed.length && !job.error) job.error = failed.map((entry) => `${entry.node}: ${entry.message}`).join(' · ');
  job.finishedAt = Date.now();
  usageCache.delete(job.clusterId);
}

function jobView(job) {
  return {
    id: job.id, clusterId: job.clusterId, type: job.type, title: job.title, volid: job.volid,
    status: job.status, error: job.error, log: job.log.join('\n'),
    createdAt: new Date(job.createdAt).toISOString(), finishedAt: job.finishedAt ? new Date(job.finishedAt).toISOString() : null,
    targets: job.targets.map((entry) => ({ ...entry }))
  };
}

function listJobs(clusterId) {
  return [...jobs.values()]
    .filter((job) => job.clusterId === Number(clusterId) && (!job.finishedAt || Date.now() - job.finishedAt < JOB_KEEP_MS))
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(jobView);
}

function runInBackground(job, work) {
  setImmediate(async () => {
    try { await work(); } catch (error) {
      job.error = String(error.message || error).slice(0, 500);
      say(job, `error: ${job.error}`);
      for (const entry of job.targets) if (['waiting', 'running'].includes(entry.state)) { entry.state = 'failed'; entry.message = entry.message || job.error; }
    } finally {
      finish(job);
    }
  });
}

/** Follows a Proxmox task to its end; the last percentage in its log becomes the progress. */
async function followTask(ctx, job, node, upid) {
  const entry = target(job, node);
  if (!upid) return;
  const deadline = Date.now() + TASK_DEADLINE_MS;
  let logStart = 0;
  while (Date.now() < deadline) {
    await delay(2000);
    try {
      const log = await ctx.client.get(`/api2/json/nodes/${enc(node)}/tasks/${enc(upid)}/log`, { params: { start: logStart, limit: 200 } });
      const lines = log.status >= 200 && log.status < 300 ? (log.data?.data || []) : [];
      for (const line of lines) {
        logStart = Math.max(logStart, Number(line.n || 0));
        const text = String(line.t || '');
        const percent = [...text.matchAll(/(\d{1,3}(?:\.\d+)?)\s?%/g)].pop();
        if (percent) entry.percent = Math.min(99, Math.max(entry.percent, Math.round(Number(percent[1]))));
        if (text && text !== 'no content' && !/^\s*[\d.]+[KMG]?\s+[.\s]+\d+%/.test(text)) say(job, `${node}  ${text.slice(0, 300)}`);
      }
      const status = await ctx.client.get(`/api2/json/nodes/${enc(node)}/tasks/${enc(upid)}/status`);
      const task = status.status >= 200 && status.status < 300 ? (status.data?.data || {}) : {};
      if (task.status === 'stopped') {
        if (task.exitstatus && task.exitstatus !== 'OK') throw fail(`Proxmox task failed: ${task.exitstatus}`, 424);
        return;
      }
    } catch (error) {
      if (error.statusCode) throw error;
      // a single slow status request does not end the download
    }
  }
  throw fail('The Proxmox task did not finish in time', 424);
}

/* --------------------------------------------------------------- CATALOG */

async function catalog(clusterId) {
  const ctx = await clusterContext(clusterId);
  const storage = storageFor(ctx.cluster, 'vztmpl');
  let response = null;
  for (const node of ctx.nodes) {
    response = await ctx.client.get(`/api2/json/nodes/${enc(node)}/aplinfo`).catch(() => null);
    if (response && response.status >= 200 && response.status < 300) break;
  }
  let list = [];
  let catalogError = '';
  try { list = ensureOk(response || { status: 0, data: {} }, 'The Proxmox template catalog could not be read') || []; }
  catch (error) { catalogError = error.message; }
  const rows = await listClusterTemplates(clusterId);
  const present = new Map(rows.filter((row) => row.sourceType === 'archive' && row.present).map((row) => [fileOf(row.volid), row]));
  const items = list
    .filter((item) => item && item.template && (!item.type || item.type === 'lxc'))
    .map((item) => {
      const row = present.get(String(item.template));
      const info = row ? parseSourceNodes(row.sourceNodes) || row.sourceNodes : null;
      return {
        template: String(item.template),
        os: String(item.os || ''),
        version: String(item.version || ''),
        section: String(item.section || ''),
        headline: String(item.headline || ''),
        description: String(item.description || '').slice(0, 400),
        present: !!row,
        presentOn: info?.on || [],
        templateId: row?.id || null
      };
    })
    .sort((a, b) => (a.section === 'system' ? 0 : 1) - (b.section === 'system' ? 0 : 1) || byName(b.template, a.template));
  const isoStorage = storageFor(ctx.cluster, 'iso');
  const [onCt, onIso] = await Promise.all([storageOnNodes(ctx, storage, 'vztmpl'), storageOnNodes(ctx, isoStorage, 'iso')]);
  const nodes = ctx.nodes.map((node) => ({
    node,
    ct: onCt[node] ? { avail: onCt[node].avail, shared: onCt[node].shared } : null,
    iso: onIso[node] ? { avail: onIso[node].avail, shared: onIso[node].shared } : null
  }));
  return { storage, isoStorage, nodes, items, catalogError };
}

/* --------------------------------------------------------------- INSTALL */

function metaFor(name) {
  const { inferTemplateMetadata } = require('./templateService');
  return inferTemplateMetadata(name);
}

async function startInstall(input = {}) {
  const ctx = await clusterContext(input.clusterId);
  const content = input.kind === 'iso' ? 'iso' : 'vztmpl';
  const source = input.source === 'catalog' && content === 'vztmpl' ? 'catalog' : 'url';
  let fileName = '';
  let url = '';
  let checksum = '';
  if (source === 'catalog') {
    fileName = String(input.template || '').trim();
    if (!FILE_NAME.test(fileName) || !CT_FILE.test(fileName)) throw fail('Choose a template from the catalog');
    const offered = await catalog(input.clusterId);
    if (offered.catalogError) throw fail(offered.catalogError, 424);
    if (!offered.items.some((item) => item.template === fileName)) throw fail('This template is not in the Proxmox catalog of the nodes');
  } else {
    url = String(input.url || '').trim();
    let parsed;
    try { parsed = new URL(url); } catch (_) { throw fail('Enter a valid download URL'); }
    if (parsed.protocol !== 'https:') throw fail('The download URL must start with https://');
    fileName = String(input.fileName || fileOf(decodeURIComponent(parsed.pathname))).trim();
    if (!FILE_NAME.test(fileName)) throw fail('The file name may only contain letters, digits, dots, plus, minus and underscores');
    if (content === 'iso' && !ISO_FILE.test(fileName)) throw fail('An ISO image needs a file name ending in .iso or .img');
    if (content === 'vztmpl' && !CT_FILE.test(fileName)) throw fail('A CT archive needs a file name ending in .tar.gz, .tar.xz or .tar.zst');
    checksum = String(input.checksum || '').trim().toLowerCase();
    if (checksum && !SHA256.test(checksum)) throw fail('The checksum must be a SHA-256 value (64 hex characters)');
  }
  const storage = storageFor(ctx.cluster, content);
  const storages = await storageOnNodes(ctx, storage, content);
  const wanted = Array.isArray(input.nodes) && input.nodes.length ? input.nodes.map(String) : ctx.nodes;
  let targets = wanted.filter((node) => storages[node]);
  if (!targets.length) throw fail(`None of the chosen nodes has the storage ${storage} for ${content === 'iso' ? 'ISO images' : 'CT templates'}`);
  // a shared storage is the same for every node: load the file once
  if (storages[targets[0]].shared) targets = [targets[0]];
  const volid = `${storage}:${content}/${fileName}`;
  const job = newJob({ clusterId: ctx.cluster.id, type: 'install', title: String(input.displayName || '').trim() || fileName, volid, targets });
  say(job, `install ${fileName} on ${targets.join(', ')} (storage ${storage}, ${source === 'catalog' ? 'Proxmox catalog' : url})`);

  runInBackground(job, async () => {
    await Promise.all(targets.map(async (node) => {
      const entry = target(job, node);
      try {
        const existing = await listContent(ctx, node, storage, content);
        if (existing.some((item) => item.volid === volid)) {
          entry.state = 'done'; entry.percent = 100; entry.message = 'Already present';
          say(job, `${node}  already present, skipped`);
          return;
        }
        entry.state = 'running';
        const response = source === 'catalog'
          ? await ctx.client.post(`/api2/json/nodes/${enc(node)}/aplinfo`, { storage, template: fileName })
          : await ctx.client.post(`/api2/json/nodes/${enc(node)}/storage/${enc(storage)}/download-url`, {
            url, filename: fileName, content, 'verify-certificates': 1,
            ...(checksum ? { checksum, 'checksum-algorithm': 'sha256' } : {})
          });
        const upid = ensureOk(response, `The download could not be started on ${node}`);
        await followTask(ctx, job, node, upid);
        entry.state = 'done'; entry.percent = 100; entry.message = 'Downloaded';
        say(job, `${node}  done`);
      } catch (error) {
        entry.state = 'failed'; entry.message = String(error.message || error).slice(0, 300);
        say(job, `${node}  failed: ${entry.message}`);
      }
    }));
    if (!job.targets.some((entry) => entry.state === 'done')) return;
    await syncClusterTemplates(ctx.cluster.id).catch(() => {});
    const row = await get('SELECT id FROM template_profiles WHERE cluster_id = ? AND volid = ?', [ctx.cluster.id, volid]);
    if (!row) return;
    const inferred = metaFor(fileName);
    const displayName = String(input.displayName || '').trim().slice(0, 120);
    const osFamily = String(input.osFamily || '').trim().slice(0, 80);
    await run(`UPDATE template_profiles SET
        display_name = COALESCE(NULLIF(?, ''), display_name), os_family = COALESCE(NULLIF(?, ''), os_family), os_version = COALESCE(NULLIF(?, ''), os_version),
        enabled = CASE WHEN ? = 1 AND COALESCE(os_kind, '') <> 'driver' THEN 1 ELSE enabled END,
        source_catalog = ?, source_url = ?, source_checksum = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?`, [
      displayName, osFamily, osFamily ? String(input.osVersion || '').trim().slice(0, 40) : '',
      input.offer ? 1 : 0,
      source === 'catalog' ? fileName : null, source === 'url' ? url : null, checksum || null, row.id
    ]);
    if (!displayName) await run('UPDATE template_profiles SET display_name = ? WHERE id = ? AND display_name = ?', [inferred.displayName, row.id, fileName]).catch(() => {});
  });
  return jobView(job);
}

/* ------------------------------------------------------------------ COPY */

async function loadTemplate(templateId) {
  const row = await get('SELECT * FROM template_profiles WHERE id = ?', [Number(templateId)]);
  if (!row) throw fail('Template not found', 404);
  if (!['archive', 'iso'].includes(row.source_type)) throw fail('Only CT archives and ISO images can be copied');
  if (!row.present) throw fail('The template is missing in Proxmox');
  return row;
}

/** How a copy would run: way catalog | url | tik, source node, missing nodes with free space. */
async function copyPlan(templateId) {
  const row = await loadTemplate(templateId);
  const ctx = await clusterContext(row.cluster_id);
  const content = row.source_type === 'iso' ? 'iso' : 'vztmpl';
  const info = parseSourceNodes(row.source_nodes) || { on: [], missing: [], unknown: [], offline: [], shared: false };
  if (info.shared) throw fail('This image lies on a shared storage and is available on every node');
  const on = info.on.filter((node) => ctx.nodes.includes(node));
  if (!on.length) throw fail('No online node has this image; use Sync from Proxmox');
  const storages = await storageOnNodes(ctx, row.storage || storageFor(ctx.cluster, content), content);
  const missing = ctx.nodes.filter((node) => !on.includes(node) && storages[node]).map((node) => ({ node, avail: storages[node].avail }));
  const name = fileOf(row.volid);
  let way = 'tik';
  if (content === 'vztmpl') {
    const offered = await catalog(row.cluster_id).catch(() => ({ items: [] }));
    if (row.source_catalog === name || offered.items.some((item) => item.template === name)) way = 'catalog';
  }
  if (way === 'tik' && row.source_url) way = 'url';
  const tiks = require('./tiksConnectorService');
  const tikSource = on.find((node) => tiks.supportsTemplateSend(row.cluster_id, node)) || '';
  let sizeBytes = 0;
  try { sizeBytes = (await listContent(ctx, on[0], row.storage, content)).find((item) => item.volid === row.volid)?.size || 0; } catch (_) { /* size unknown */ }
  return {
    templateId: row.id, volid: row.volid, name, way, sourceNode: way === 'tik' ? (tikSource || on[0]) : on[0], on, missing, sizeBytes,
    tikReady: way !== 'tik' || !!tikSource,
    tikVersion: tiks.TEMPLATE_SEND_MIN_VERSION
  };
}

function multipartBody(file, size, name, content, checksum, onBytes) {
  const boundary = `----upc${crypto.randomBytes(12).toString('hex')}`;
  const field = (key, value) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`);
  const head = Buffer.concat([
    field('content', content),
    field('checksum-algorithm', 'sha256'),
    field('checksum', checksum),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="filename"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`)
  ]);
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  async function* parts() {
    yield head;
    let sent = 0;
    for await (const chunk of fs.createReadStream(file, { highWaterMark: 1024 * 1024 })) {
      sent += chunk.length;
      onBytes(sent);
      yield chunk;
    }
    yield tail;
  }
  return { stream: Readable.from(parts()), length: head.length + size + tail.length, type: `multipart/form-data; boundary=${boundary}` };
}

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (chunk) => hash.update(chunk)).on('end', () => resolve(hash.digest('hex'))).on('error', reject);
  });
}

async function startCopy(templateId, input = {}) {
  const plan = await copyPlan(templateId);
  const row = await loadTemplate(templateId);
  const ctx = await clusterContext(row.cluster_id);
  const content = row.source_type === 'iso' ? 'iso' : 'vztmpl';
  const storage = row.storage || storageFor(ctx.cluster, content);
  const allowed = plan.missing.map((item) => item.node);
  const targets = (Array.isArray(input.nodes) && input.nodes.length ? input.nodes.map(String) : allowed).filter((node) => allowed.includes(node));
  if (!targets.length) throw fail('Choose at least one node without this image');
  if (plan.way === 'tik' && !plan.tikReady) throw fail(`The Tik on ${plan.on.join(', ')} must be updated to ${plan.tikVersion} to copy this image`);
  const name = plan.name;
  const job = newJob({ clusterId: row.cluster_id, type: 'copy', title: row.display_name || name, volid: row.volid, targets });
  say(job, `copy ${name} from ${plan.sourceNode} to ${targets.join(', ')} (${plan.way === 'catalog' ? 'Proxmox catalog' : plan.way === 'url' ? 'stored download URL' : 'via Tik and portal'})`);

  runInBackground(job, async () => {
    if (plan.way !== 'tik') {
      await Promise.all(targets.map(async (node) => {
        const entry = target(job, node);
        try {
          entry.state = 'running';
          const response = plan.way === 'catalog'
            ? await ctx.client.post(`/api2/json/nodes/${enc(node)}/aplinfo`, { storage, template: name })
            : await ctx.client.post(`/api2/json/nodes/${enc(node)}/storage/${enc(storage)}/download-url`, {
              url: row.source_url, filename: name, content, 'verify-certificates': 1,
              ...(row.source_checksum ? { checksum: row.source_checksum, 'checksum-algorithm': 'sha256' } : {})
            });
          await followTask(ctx, job, node, ensureOk(response, `The download could not be started on ${node}`));
          entry.state = 'done'; entry.percent = 100; entry.message = 'Copied';
          say(job, `${node}  done`);
        } catch (error) {
          entry.state = 'failed'; entry.message = String(error.message || error).slice(0, 300);
          say(job, `${node}  failed: ${entry.message}`);
        }
      }));
    } else {
      await copyViaTik(ctx, job, row, plan, targets, storage, content);
    }
    await syncClusterTemplates(row.cluster_id).catch(() => {});
  });
  return jobView(job);
}

async function copyViaTik(ctx, job, row, plan, targets, storage, content) {
  const appFiles = require('./appFileService');
  const tiks = require('./tiksConnectorService');
  const size = Number(plan.sizeBytes) || 0;
  fs.mkdirSync(appFiles.TRANSFER_DIR, { recursive: true, mode: 0o700 });
  if (size && typeof fs.statfsSync === 'function') {
    const stats = fs.statfsSync(appFiles.TRANSFER_DIR);
    const free = Number(stats.bavail) * Number(stats.bsize);
    if (free < size + 512 * 1024 * 1024) throw fail(`The portal needs ${Math.ceil(size / 1024 ** 3)} GB of free space for the copy; only ${Math.floor(free / 1024 ** 3)} GB are free`, 507);
  }
  const file = appFiles.newTempFile();
  const token = appFiles.createTransfer({ kind: 'file', file, bytes: 0, maxBytes: size ? size : 64 * 1024 ** 3, onBytes: (bytes) => {
    for (const entry of job.targets) if (entry.state !== 'failed') { entry.state = 'running'; entry.message = `Reading from ${plan.sourceNode}`; entry.percent = size ? Math.min(49, Math.round((bytes / size) * 50)) : entry.percent; }
  } });
  try {
    say(job, `${plan.sourceNode}  Tik sends ${plan.name} to the portal`);
    for (const entry of job.targets) { entry.state = 'running'; entry.message = `Reading from ${plan.sourceNode}`; }
    const result = await tiks.sendNodeTemplate({ clusterId: row.cluster_id, node: plan.sourceNode, volid: row.volid, token });
    if (result.exitCode !== 0) throw fail(String(result.stderr || 'The Tik could not send the file').replace(/^PORTAL:/, '').trim(), 424);
    const [sentSize, sentSha] = String(result.stdout || '').trim().split(/\s+/);
    const entryInfo = appFiles.getTransfer(token);
    if (!entryInfo?.finished || Number(sentSize) !== entryInfo.bytes) throw fail('The file did not arrive completely at the portal', 424);
    const sha = await sha256File(file);
    if (!SHA256.test(String(sentSha || '')) || sha !== String(sentSha).toLowerCase()) throw fail('Checksum of the copied file does not match', 424);
    say(job, `portal  received ${Math.round(entryInfo.bytes / 1024 / 1024)} MB, SHA-256 ok`);
    const bytes = entryInfo.bytes;
    const upload = createProxmoxClient(ctx.cluster.url, ctx.token, 0);
    for (const node of targets) {
      const entry = target(job, node);
      try {
        entry.state = 'running'; entry.message = 'Uploading'; entry.percent = 50;
        const body = multipartBody(file, bytes, plan.name, content, sha, (done) => { entry.percent = 50 + Math.min(45, Math.round((done / Math.max(bytes, 1)) * 45)); });
        const response = await upload.post(`/api2/json/nodes/${enc(node)}/storage/${enc(storage)}/upload`, body.stream, {
          headers: { 'Content-Type': body.type, 'Content-Length': String(body.length) },
          maxBodyLength: Infinity, maxContentLength: Infinity
        });
        const upid = ensureOk(response, `The upload to ${node} failed`);
        await followTask(ctx, job, node, upid);
        entry.state = 'done'; entry.percent = 100; entry.message = 'Copied';
        say(job, `${node}  done`);
      } catch (error) {
        entry.state = 'failed'; entry.message = String(error.message || error).slice(0, 300);
        say(job, `${node}  failed: ${entry.message}`);
      }
    }
  } finally {
    appFiles.dropTransfer(token);
    appFiles.removeFile(file);
  }
}

/* ---------------------------------------------------------------- USAGE */

function archiveKey(name) {
  const match = /^(.+?)_([^_]+)_([^_.]+)\.tar\.(gz|xz|zst)$/i.exec(name);
  return match ? { group: `${match[1]}|${match[3]}`, version: match[2] } : null;
}

/**
 * Which templates are in use and which could go. Returns
 * { complete, usage: { [id]: { inUse, usedBy[], unused, older, newer, sizeBytes, nodes[] } } }.
 */
async function analyse(clusterId, { fresh = false } = {}) {
  const key = Number(clusterId);
  const cached = usageCache.get(key);
  if (!fresh && cached && Date.now() - cached.at < 60000) return cached.data;
  const ctx = await clusterContext(clusterId);
  const rows = (await listClusterTemplates(clusterId)).filter((row) => row.present);
  let complete = true;

  // sizes per node (template and ISO storages that hold the rows)
  const sizes = new Map();
  const pairs = new Set(rows.filter((row) => ['archive', 'iso'].includes(row.sourceType)).map((row) => `${row.storage}|${row.sourceType === 'iso' ? 'iso' : 'vztmpl'}`));
  const perNode = new Map(); // node -> [archive names] for the App Store check
  for (const pair of pairs) {
    const [storage, content] = pair.split('|');
    await Promise.all(ctx.nodes.map(async (node) => {
      try {
        for (const item of await listContent(ctx, node, storage, content)) {
          sizes.set(item.volid, (sizes.get(item.volid) || 0) + item.size);
          if (content === 'vztmpl') { if (!perNode.has(node)) perNode.set(node, []); perNode.get(node).push(item.volid); }
        }
      } catch (_) { complete = false; }
    }));
  }

  // ISOs attached to VMs (also VM templates)
  const attached = new Map();
  try {
    const vms = (await getClusterResources(ctx.cluster.url, ctx.token)).filter((item) => item.type === 'qemu');
    const queue = [...vms];
    await Promise.all(Array.from({ length: Math.min(6, queue.length) }, async () => {
      while (queue.length) {
        const vm = queue.shift();
        try {
          const response = await ctx.client.get(`/api2/json/nodes/${enc(vm.node)}/qemu/${enc(vm.vmid)}/config`);
          if (response.status < 200 || response.status >= 300) { complete = false; continue; }
          for (const [field, value] of Object.entries(response.data?.data || {})) {
            if (!VM_DISK_KEY.test(field)) continue;
            const volume = String(value || '').split(',')[0];
            if (!attached.has(volume)) attached.set(volume, []);
            attached.get(volume).push(`VM ${vm.vmid}${vm.name ? ` (${vm.name})` : ''}`);
          }
        } catch (_) { complete = false; }
      }
    }));
  } catch (_) { complete = false; }

  // App Store base image: newest debian-<version>-standard archive of each node
  const appBase = new Set();
  try {
    const appStore = require('./appStoreService');
    const settings = await appStore.getAppStoreSettings();
    if (settings.enabled && settings.clusterIds.includes(Number(clusterId))) {
      const pattern = new RegExp(`^debian-${settings.debianVersion}-standard_[0-9][0-9.+~-]*_amd64\\.tar\\.(zst|gz|xz)$`);
      for (const volids of perNode.values()) {
        const newest = volids.filter((volid) => pattern.test(fileOf(volid))).sort((a, b) => byName(fileOf(a), fileOf(b))).pop();
        if (newest) appBase.add(newest);
      }
    }
  } catch (_) { complete = false; }

  const activeJobs = await all(`SELECT DISTINCT template_profile_id AS id FROM provisioning_jobs WHERE status IN ('queued','running') AND cluster_id = ? AND template_profile_id IS NOT NULL`, [clusterId]).catch(() => []);
  const ordered = new Set(activeJobs.map((item) => Number(item.id)));
  const running = new Set([...jobs.values()].filter((job) => !job.finishedAt && job.clusterId === key).map((job) => job.volid));

  // older versions of the same CT archive (same name before the version, same architecture)
  const newest = new Map();
  for (const row of rows) {
    if (row.sourceType !== 'archive') continue;
    const parsed = archiveKey(fileOf(row.volid));
    if (!parsed) continue;
    const current = newest.get(parsed.group);
    if (!current || byName(parsed.version, current.version) > 0) newest.set(parsed.group, { version: parsed.version, name: fileOf(row.volid) });
  }

  const usage = {};
  for (const row of rows) {
    const name = fileOf(row.volid);
    const usedBy = [];
    if (row.sourceType === 'lxc-template') usedBy.push('Prepared LXC template (managed in Proxmox)');
    if (row.enabled) usedBy.push('Offered to users');
    if (row.osKind === 'driver') usedBy.push('Attached to Windows VMs automatically');
    if (ordered.has(Number(row.id))) usedBy.push('A server is being created from it');
    if (running.has(row.volid)) usedBy.push('A template job is running');
    if (appBase.has(row.volid) || [...appBase].some((volid) => fileOf(volid) === name && row.sourceType === 'archive')) usedBy.push('Base image of the App Store');
    if (attached.has(row.volid)) usedBy.push(`Attached to ${attached.get(row.volid).slice(0, 4).join(', ')}${attached.get(row.volid).length > 4 ? ' …' : ''}`);
    const parsed = row.sourceType === 'archive' ? archiveKey(name) : null;
    const top = parsed ? newest.get(parsed.group) : null;
    const older = !!(top && top.name !== name);
    const info = row.sourceNodes || null;
    usage[row.id] = {
      inUse: usedBy.length > 0,
      usedBy,
      // ISOs only count as unused when every VM config could be read
      unused: !usedBy.length && (row.sourceType !== 'iso' || complete),
      older,
      newer: older ? top.name : '',
      sizeBytes: sizes.get(row.volid) || 0,
      nodes: info?.on || [],
      shared: !!info?.shared
    };
  }
  const data = { complete, usage };
  usageCache.set(key, { at: Date.now(), data });
  return data;
}

async function cleanupList(clusterId) {
  await syncClusterTemplates(clusterId).catch(() => {});
  const { complete, usage } = await analyse(clusterId, { fresh: true });
  const rows = (await listClusterTemplates(clusterId)).filter((row) => row.present);
  const candidates = [];
  const kept = [];
  for (const row of rows) {
    const item = usage[row.id];
    if (!item) continue;
    const base = { id: row.id, volid: row.volid, name: fileOf(row.volid) || row.volid, displayName: row.displayName, sourceType: row.sourceType, nodes: item.nodes, sizeBytes: item.sizeBytes, older: item.older, newer: item.newer };
    if (['archive', 'iso'].includes(row.sourceType) && item.unused) candidates.push({ ...base, preselect: item.older });
    else if (item.inUse) kept.push({ ...base, usedBy: item.usedBy });
  }
  candidates.sort((a, b) => Number(b.older) - Number(a.older) || byName(a.name, b.name));
  return { complete, candidates, kept };
}

async function startCleanup(clusterId, ids = []) {
  const wanted = new Set((Array.isArray(ids) ? ids : []).map(Number).filter(Boolean));
  if (!wanted.size) throw fail('Choose at least one template to delete');
  const ctx = await clusterContext(clusterId);
  const list = await cleanupList(clusterId);
  // only files that are still unused right now; everything else is left alone
  const chosen = list.candidates.filter((item) => wanted.has(Number(item.id)));
  if (!chosen.length) throw fail('None of the chosen templates can be deleted any more; they are in use or gone');
  const rows = await all(`SELECT id, volid, storage, source_nodes FROM template_profiles WHERE COALESCE(enabled, 0) = 0 AND id IN (${chosen.map(() => '?').join(',')})`, chosen.map((item) => item.id)); // 1.5.155: an offered template is never deleted, even if it was switched on after the check
  const nodes = [...new Set(chosen.flatMap((item) => item.nodes))].filter((node) => ctx.nodes.includes(node)).sort(byName);
  const job = newJob({ clusterId: ctx.cluster.id, type: 'cleanup', title: `${chosen.length} ${chosen.length === 1 ? 'file' : 'files'}`, volid: '', targets: nodes.length ? nodes : [ctx.nodes[0]] });
  say(job, `delete ${chosen.map((item) => item.name).join(', ')}`);
  // 1.5.155: real progress per node (deleted files of all files on that node), so the bar fills in the theme's
  // segments instead of running as a wave the whole time. A node waits until its first file is due.
  const nodesOf = (row) => {
    const info = parseSourceNodes(row.source_nodes) || { on: [], shared: false };
    const on = info.shared ? info.on.slice(0, 1) : info.on;
    return on.filter((name) => ctx.nodes.includes(name));
  };
  for (const entry of job.targets) {
    entry.total = rows.filter((row) => nodesOf(row).includes(entry.node)).length;
    entry.handled = 0;
    if (entry.total) entry.message = `0 of ${entry.total} deleted`;
  }
  const step = (entry) => {
    if (!entry || !entry.total) return;
    entry.handled += 1;
    entry.percent = Math.min(99, Math.round((entry.handled / entry.total) * 100));
    if (entry.state !== 'failed') entry.message = `${entry.handled} of ${entry.total} deleted`;
  };
  runInBackground(job, async () => {
    for (const row of rows) {
      for (const node of nodesOf(row)) {
        const entry = target(job, node);
        if (entry && entry.state === 'waiting') entry.state = 'running';
        try {
          const response = await ctx.client.delete(`/api2/json/nodes/${enc(node)}/storage/${enc(row.storage)}/content/${enc(row.volid)}`);
          const upid = ensureOk(response, `${fileOf(row.volid)} could not be deleted on ${node}`);
          if (typeof upid === 'string' && upid.startsWith('UPID:')) await followTask(ctx, job, node, upid);
          say(job, `${node}  deleted ${fileOf(row.volid)}`);
          step(entry);
        } catch (error) {
          if (entry) { entry.state = 'failed'; entry.message = String(error.message || error).slice(0, 300); }
          say(job, `${node}  failed: ${String(error.message || error).slice(0, 300)}`);
          step(entry);
        }
      }
    }
    for (const entry of job.targets) if (entry.state === 'running' || entry.state === 'waiting') { entry.state = 'done'; entry.percent = 100; entry.message = entry.total ? `${entry.total} deleted` : 'Deleted'; }
    await syncClusterTemplates(ctx.cluster.id).catch(() => {});
  });
  return jobView(job);
}

module.exports = { catalog, startInstall, copyPlan, startCopy, analyse, cleanupList, startCleanup, listJobs };
