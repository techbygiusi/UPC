/**
 * 1.5.130: guard against stale App Store links after a container ID (VMID) was reused.
 *
 * An installation (app_store_deployments) points at its server entry (resources.id) and the server
 * entry points at the Proxmox guest by VMID. When the app container is deleted outside UPC (Proxmox
 * web UI, pct destroy, restore over it) the portal rows stay, and Proxmox hands the free VMID to the
 * next guest created there. The old rows then showed that manual guest as the app: in "Only for me"
 * it landed in Apps (with the old app name) instead of Servers, in "Share with friends" the former
 * app owner kept seeing and controlling it.
 *
 * Here UPC checks every linked installation against the live guest:
 *   - the guest is a VM, or it carries no "app-store" tag and another name than the installation
 *     → the VMID was reused: the link is removed at once (resource_id = NULL), the server entry stays
 *       as a normal server ("Only for me") or is hidden from users until the administrator decides
 *       ("Share with friends").
 *   - no guest with that VMID (cluster answered, twice in a row) → the app container is gone; only a
 *     warning, nothing is changed automatically.
 * Each finding is a warning for the administrator (dashboard) with resource, installation, owner,
 * kind of creation and actions. Proxmox guests are never changed here.
 * UPC_APP_LINK_GUARD=false switches the check, the automatic unlink and the warnings off.
 */
const { get, run, all } = require('../config/database');
const { decrypt } = require('./cryptoService');
const { getClusterResources } = require('./proxmoxService');

const STALE_LINK_MARK = 'stale_link=1'; // same mark as appStoreService: automatic relinks skip these
const ACTIVE = ['queued', 'provisioning', 'installing', 'publishing', 'cancelling'];
const KINDS = { reused: 'vmid_reused', gone: 'container_gone' };

function guardEnabled() {
  return !['0', 'false', 'off', 'no'].includes(String(process.env.UPC_APP_LINK_GUARD ?? 'true').trim().toLowerCase());
}

let schemaReady = null;
function ensureSchema() {
  if (!schemaReady) {
    schemaReady = (async () => {
      await run(`CREATE TABLE IF NOT EXISTS app_link_warnings (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL,
        cluster_id INTEGER NOT NULL,
        vmid TEXT NOT NULL,
        resource_id INTEGER,
        deployment_id INTEGER,
        info_json TEXT NOT NULL DEFAULT '{}',
        misses INTEGER NOT NULL DEFAULT 1,
        auto_action TEXT NOT NULL DEFAULT '',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        resolved_at DATETIME,
        resolved_by TEXT,
        resolution TEXT
      )`);
      await run('CREATE INDEX IF NOT EXISTS idx_app_link_warnings_open ON app_link_warnings(resolved_at, kind)');
      try { await run('ALTER TABLE resources ADD COLUMN stale_vmid_at DATETIME'); } catch (_) { /* present */ }
    })().catch((error) => { schemaReady = null; throw error; });
  }
  return schemaReady;
}

function cleanHost(value) {
  return String(value || '').trim().toLowerCase().split('.')[0];
}
function sameHost(a, b) {
  return !!cleanHost(a) && cleanHost(a) === cleanHost(b);
}
function guestTags(guest) {
  return String(guest?.tags || '').split(/[;,\s]+/).map((tag) => tag.trim().toLowerCase()).filter(Boolean);
}

/** How a guest was created, read from the tags UPC sets. */
function creationOf(guest) {
  const tags = guestTags(guest);
  if (tags.includes('app-store')) return 'app-store';
  if (tags.includes('client-lxc') || tags.includes('client-vm')) return 'self-service';
  return 'manual';
}

/**
 * Does this live guest belong to the installation? App containers are always LXC and always carry
 * the tag "app-store". A guest without the tag is only accepted when it still has the hostname of
 * the installation (containers of very old installations).
 */
function guestFitsDeployment(dep, guest) {
  if (!guest) return { fits: false, reason: 'missing' };
  if (String(guest.type || '').toLowerCase() !== 'lxc') return { fits: false, reason: 'not-lxc' };
  if (guestTags(guest).includes('app-store')) return { fits: true, reason: 'tag' };
  if (sameHost(dep.hostname, guest.name)) return { fits: true, reason: 'hostname' };
  return { fits: false, reason: 'no-tag-other-name' };
}

async function personalMode() {
  try { return (await require('./portalModeService').getPortalMode()) === 'personal'; } catch (_) { return false; }
}

async function guestIp(cluster, guest, pmRow) {
  if (pmRow?.ip) return String(pmRow.ip);
  try {
    const { getContainerIps } = require('./proxmoxService');
    const ips = await getContainerIps(String(cluster.url || '').replace(/\/+$/, ''), decrypt(cluster.api_token), guest.node, guest.type, guest.vmid);
    return String((ips || []).map((entry) => entry.ipv4 || entry.ip || '').find(Boolean) || '');
  } catch (_) { return ''; }
}

async function openWarning(kind, clusterId, vmid, deploymentId) {
  return get(`SELECT * FROM app_link_warnings WHERE kind = ? AND cluster_id = ? AND vmid = ? AND COALESCE(deployment_id, 0) = ? AND resolved_at IS NULL ORDER BY id DESC LIMIT 1`,
    [kind, clusterId, String(vmid), Number(deploymentId || 0)]);
}

async function addEvent(deploymentId, en, de, technical) {
  await run(`INSERT INTO app_store_deployment_events (deployment_id, level, phase, message_en, message_de, technical_message)
    VALUES (?, 'warning', 'repair', ?, ?, ?)`, [deploymentId, en, de, String(technical || '').slice(0, 4000)]).catch(() => {});
}

async function audit(action, target, details, actor = 'system') {
  await run(`INSERT INTO audit_log (user_id, user_email, action, target, details, ip) VALUES (NULL, ?, ?, ?, ?, '')`, [actor, action, target, details]).catch(() => {});
}

/** The rows a check works on: every installation linked to a server entry of this cluster. */
function linkedRows(clusterId) {
  return all(`SELECT d.id AS deployment_id, d.app_name, d.app_slug, d.hostname, d.status, d.requested_by,
      d.user_id AS dep_user_id, du.name AS dep_user_name, d.created_at AS dep_created_at,
      r.id AS resource_id, r.name AS resource_name, r.container_id, r.user_id AS owner_id, r.group_id,
      ou.name AS owner_name, cg.name AS group_name, r.stale_vmid_at,
      EXISTS (SELECT 1 FROM app_store_deployment_events e WHERE e.deployment_id = d.id AND e.phase = 'repair'
        AND e.technical_message LIKE 'link_confirmed=1%'
        AND e.technical_message LIKE '%resource_id=' || r.id) AS confirmed
    FROM app_store_deployments d
    JOIN resources r ON r.id = d.resource_id
    LEFT JOIN users du ON du.id = d.user_id
    LEFT JOIN users ou ON ou.id = r.user_id
    LEFT JOIN customer_groups cg ON cg.id = r.group_id
    WHERE r.cluster_id = ? AND d.status NOT IN ('cancelled', 'removed', ${ACTIVE.map(() => '?').join(',')})`, [clusterId, ...ACTIVE]);
}

function infoOf(row, guest, extra = {}) {
  return {
    resource: { id: row.resource_id, name: row.resource_name, vmid: String(row.container_id), guestName: guest?.name || '', guestType: guest?.type || '', node: guest?.node || '', ip: extra.ip || '' },
    deployment: { id: row.deployment_id, appName: row.app_name, appSlug: row.app_slug, hostname: row.hostname, status: row.status, createdBy: row.dep_user_name || '', createdById: row.dep_user_id, requestedBy: row.requested_by || 'user', createdAt: row.dep_created_at },
    owner: { id: row.owner_id, name: row.owner_name || '', group: row.group_name || '' },
    creation: guest ? creationOf(guest) : '',
    ...extra.more
  };
}

/**
 * Removes the link of one installation to a server entry whose VMID now belongs to another guest.
 * The installation stays (as "orphaned" in the App installations log); the server entry stays too.
 */
async function unlinkReused(cluster, row, guest, { trigger = 'check', personal = false } = {}) {
  const changed = await run('UPDATE app_store_deployments SET resource_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND resource_id = ?', [row.deployment_id, row.resource_id]);
  if (!changed || !changed.changes) return null;
  // The portal record of the deleted app container (keeps the VMID reserved, makes the former owner
  // look like the creator of the new guest and lets them delete it). Only removed when it carries
  // the hostname of the installation and not that of the live guest.
  const pmRows = await all('SELECT * FROM provisioned_machines WHERE cluster_id = ? AND CAST(vmid AS TEXT) = ?', [cluster.id, String(row.container_id)]);
  const stalePm = pmRows.filter((pm) => sameHost(pm.hostname, row.hostname) && !sameHost(pm.hostname, guest.name));
  for (const pm of stalePm) await run('DELETE FROM provisioned_machines WHERE id = ?', [pm.id]); // eslint-disable-line no-await-in-loop
  const livePm = pmRows.find((pm) => !stalePm.includes(pm)) || null;
  let resourceAction;
  if (personal) {
    // "Only for me": the administrator owns everything; the entry simply becomes the server it is.
    await run('UPDATE resources SET name = ?, resource_type = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [String(guest.name || row.resource_name).slice(0, 120), guest.type || null, row.resource_id]);
    resourceAction = 'renamed';
  } else {
    // "Share with friends": the former app owner must not see the foreign guest; the administrator decides.
    await run('UPDATE resources SET stale_vmid_at = CURRENT_TIMESTAMP WHERE id = ? AND stale_vmid_at IS NULL', [row.resource_id]);
    resourceAction = 'hidden';
  }
  const ip = await guestIp(cluster, guest, livePm);
  const info = infoOf(row, guest, { ip, more: { trigger, removedProvisionedMachines: stalePm.map((pm) => ({ id: pm.id, ip: pm.ip, hostname: pm.hostname, userId: pm.user_id, sourceTemplate: pm.source_template })) } });
  await run(`INSERT INTO app_link_warnings (kind, cluster_id, vmid, resource_id, deployment_id, info_json, auto_action) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [KINDS.reused, cluster.id, String(row.container_id), row.resource_id, row.deployment_id, JSON.stringify(info), `unlinked;resource=${resourceAction}`]);
  await addEvent(row.deployment_id,
    `Link to server ${row.resource_name} removed: container ID ${row.container_id} now belongs to the guest ${guest.name || '?'} (${creationOf(guest)}), not to this app.`,
    `Verknüpfung mit Server ${row.resource_name} gelöst: Container-ID ${row.container_id} gehört jetzt dem Gast ${guest.name || '?'} (${creationOf(guest) === 'manual' ? 'manuell erstellt' : creationOf(guest)}), nicht dieser App.`,
    `${STALE_LINK_MARK} vmid_reused=1 resource_id=${row.resource_id} guest=${guest.name || ''} type=${guest.type || ''} tags=${guestTags(guest).join(';')} trigger=${trigger}`);
  await audit('appstore.deployment.unlink', `appdeployment:${row.deployment_id}`,
    `${row.app_name} on ${row.hostname || '-'}: resource ${row.resource_id} -> none (VMID ${row.container_id} reused by ${guest.name || '?'}, ${creationOf(guest)})`);
  console.warn(`[app-link-guard] VMID ${row.container_id} on cluster ${cluster.id} was reused by ${guest.name || '?'}; link of installation #${row.deployment_id} removed`);
  return info;
}

async function noteGone(cluster, row) {
  const existing = await openWarning(KINDS.gone, cluster.id, row.container_id, row.deployment_id);
  if (existing) {
    await run('UPDATE app_link_warnings SET misses = misses + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [existing.id]);
    return;
  }
  const pm = await get('SELECT ip FROM provisioned_machines WHERE cluster_id = ? AND CAST(vmid AS TEXT) = ? ORDER BY id DESC LIMIT 1', [cluster.id, String(row.container_id)]).catch(() => null);
  await run(`INSERT INTO app_link_warnings (kind, cluster_id, vmid, resource_id, deployment_id, info_json, misses) VALUES (?, ?, ?, ?, ?, ?, 1)`,
    [KINDS.gone, cluster.id, String(row.container_id), row.resource_id, row.deployment_id, JSON.stringify(infoOf(row, null, { ip: pm?.ip || '' }))]);
}

async function resolveWarning(id, resolution, actor) {
  await run('UPDATE app_link_warnings SET resolved_at = CURRENT_TIMESTAMP, resolved_by = ?, resolution = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND resolved_at IS NULL', [actor, resolution, id]);
}

let running = null;
/** Checks every linked installation against the live guests. Idempotent; runs at most once at a time. */
async function checkAppLinks({ trigger = 'check' } = {}) {
  if (!guardEnabled()) return { unlinked: 0, gone: 0 };
  if (running) return running;
  running = (async () => {
    await ensureSchema();
    const personal = await personalMode();
    const clusters = await all('SELECT id, name, url, api_token FROM proxmox_clusters');
    let unlinked = 0;
    let gone = 0;
    for (const cluster of clusters) {
      let guests;
      // eslint-disable-next-line no-await-in-loop
      try { guests = await getClusterResources(String(cluster.url || '').replace(/\/+$/, ''), decrypt(cluster.api_token)); } catch (_) { continue; }
      const byVmid = new Map(guests.map((guest) => [String(guest.vmid), guest]));
      // eslint-disable-next-line no-await-in-loop
      const rows = await linkedRows(cluster.id);
      for (const row of rows) {
        const guest = byVmid.get(String(row.container_id));
        if (!guest) {
          await noteGone(cluster, row); // eslint-disable-line no-await-in-loop
          gone += 1;
          continue;
        }
        // eslint-disable-next-line no-await-in-loop
        const open = await openWarning(KINDS.gone, cluster.id, row.container_id, row.deployment_id);
        if (open) await resolveWarning(open.id, 'container found again', 'system'); // eslint-disable-line no-await-in-loop
        if (row.confirmed || guestFitsDeployment(row, guest).fits) continue;
        // eslint-disable-next-line no-await-in-loop
        if (await unlinkReused(cluster, row, guest, { trigger, personal })) unlinked += 1;
      }
    }
    return { unlinked, gone };
  })().finally(() => { running = null; });
  return running;
}

/**
 * Called right after a server entry was created for a VMID (provisioning, assignment, import).
 * Older entries of the same VMID that still carry an app link are checked at once against the
 * live guest. justCreated: UPC itself just created the guest, so any older link is stale for sure.
 */
async function checkVmid(clusterId, vmid, { newResourceId = null, justCreated = false, trigger = 'create' } = {}) {
  if (!guardEnabled()) return 0;
  await ensureSchema();
  const cluster = await get('SELECT id, name, url, api_token FROM proxmox_clusters WHERE id = ?', [clusterId]);
  if (!cluster) return 0;
  const rows = (await linkedRows(cluster.id)).filter((row) => String(row.container_id) === String(vmid) && Number(row.resource_id) !== Number(newResourceId || 0));
  if (!rows.length) return 0;
  let guest = null;
  try {
    const guests = await getClusterResources(String(cluster.url || '').replace(/\/+$/, ''), decrypt(cluster.api_token));
    guest = guests.find((item) => String(item.vmid) === String(vmid)) || null;
  } catch (_) { /* cluster not reachable: the periodic check takes over */ }
  if (!guest) return 0;
  const personal = await personalMode();
  let unlinked = 0;
  for (const row of rows) {
    if (!justCreated && (row.confirmed || guestFitsDeployment(row, guest).fits)) continue;
    // eslint-disable-next-line no-await-in-loop
    if (await unlinkReused(cluster, row, guest, { trigger, personal })) unlinked += 1;
  }
  return unlinked;
}

/** true when the live guest of this VMID may be linked to the installation (relink, auto relink). */
async function guestFitsVmid(clusterId, vmid, dep) {
  const cluster = await get('SELECT url, api_token FROM proxmox_clusters WHERE id = ?', [clusterId]);
  if (!cluster) return { fits: false, reason: 'cluster' };
  const guests = await getClusterResources(String(cluster.url || '').replace(/\/+$/, ''), decrypt(cluster.api_token));
  const guest = guests.find((item) => String(item.vmid) === String(vmid)) || null;
  return { ...guestFitsDeployment(dep, guest), guest };
}

function warningView(row) {
  let info = {};
  try { info = JSON.parse(row.info_json || '{}'); } catch (_) { info = {}; }
  return {
    id: row.id,
    kind: row.kind,
    clusterId: row.cluster_id,
    clusterName: row.cluster_name || '',
    vmid: row.vmid,
    resourceId: row.resource_id,
    resourceExists: !!row.resource_exists,
    resourceHidden: !!row.resource_hidden,
    deploymentId: row.deployment_id,
    deploymentExists: !!row.deployment_exists,
    autoAction: row.auto_action || '',
    misses: Number(row.misses || 0),
    createdAt: row.created_at,
    ...info
  };
}

/** Open warnings for the administrator. A missing container counts after two checks in a row. */
async function listWarnings() {
  if (!guardEnabled()) return [];
  await ensureSchema();
  const rows = await all(`SELECT w.*, c.name AS cluster_name, r.id AS resource_exists, r.stale_vmid_at AS resource_hidden, d.id AS deployment_exists
    FROM app_link_warnings w
    LEFT JOIN proxmox_clusters c ON c.id = w.cluster_id
    LEFT JOIN resources r ON r.id = w.resource_id
    LEFT JOIN app_store_deployments d ON d.id = w.deployment_id
    WHERE w.resolved_at IS NULL AND (w.kind != ? OR w.misses >= 2)
    ORDER BY w.id DESC LIMIT 100`, [KINDS.gone]);
  return rows.map(warningView);
}

async function deleteServerEntry(resourceId) {
  const resource = await get('SELECT * FROM resources WHERE id = ?', [resourceId]);
  if (!resource) return false;
  const publications = await all('SELECT * FROM resource_publications WHERE resource_id = ?', [resource.id]).catch(() => []);
  if (publications.length) {
    try {
      const { getPangolinConfig, deletePublication } = require('./pangolinService');
      const config = await getPangolinConfig(resource.cluster_id);
      for (const publication of publications) await deletePublication(config, publication).catch(() => {}); // eslint-disable-line no-await-in-loop
    } catch (_) { /* Pangolin not configured */ }
    await run('DELETE FROM resource_publications WHERE resource_id = ?', [resource.id]);
  }
  await run('DELETE FROM resource_credentials WHERE resource_id = ?', [resource.id]);
  await run('DELETE FROM resources WHERE id = ?', [resource.id]);
  try { require('./ownNetworkService').scheduleOwnNetworkSync(); } catch (_) { /* optional */ }
  return true;
}

async function deleteDeploymentEntry(deploymentId) {
  if (!deploymentId) return;
  await run('DELETE FROM app_store_deployment_events WHERE deployment_id = ?', [deploymentId]).catch(() => {});
  await run('DELETE FROM app_store_deployments WHERE id = ?', [deploymentId]);
}

/**
 * Administrator actions (Proxmox guests are never touched):
 *   keep    (vmid_reused)    the server entry stays as a normal server of its owner, under the guest's name.
 *   remove  (both)           removes the old server entry and the installation entry from UPC.
 *                            "Only for me" adds the guest again as a new server at the next refresh.
 *   relink  (vmid_reused)    undoes the automatic unlink (the guest is the app after all).
 *   dismiss (both)           closes the warning without a change.
 */
async function resolveAction(id, action, { actor = 'admin' } = {}) {
  await ensureSchema();
  const warning = await get('SELECT * FROM app_link_warnings WHERE id = ?', [id]);
  if (!warning) { const error = new Error('Warning not found'); error.status = 404; throw error; }
  if (warning.resolved_at) return { state: 'resolved' };
  const view = warningView(warning);
  const target = `applinkwarning:${warning.id}`;
  const allowed = warning.kind === KINDS.reused ? ['keep', 'remove', 'relink', 'dismiss'] : ['remove', 'dismiss'];
  if (!allowed.includes(action)) { const error = new Error('This action is not available for this warning'); error.status = 400; throw error; }

  if (action === 'keep') {
    if (warning.resource_id) {
      await run('UPDATE resources SET stale_vmid_at = NULL, name = COALESCE(NULLIF(?, \'\'), name), updated_at = CURRENT_TIMESTAMP WHERE id = ?', [String(view.resource?.guestName || '').slice(0, 120), warning.resource_id]);
    }
  } else if (action === 'remove') {
    if (warning.kind === KINDS.gone && warning.resource_id) {
      // The app container is gone: its portal record goes too (frees VMID and IP in the portal pool).
      const resource = await get('SELECT cluster_id, container_id FROM resources WHERE id = ?', [warning.resource_id]);
      const live = resource ? await guestFitsVmid(resource.cluster_id, resource.container_id, { hostname: view.deployment?.hostname }).catch(() => null) : null;
      if (live?.guest) { const error = new Error('A guest with this container ID exists again; check the warning again'); error.status = 409; throw error; }
      if (resource) await run('DELETE FROM provisioned_machines WHERE cluster_id = ? AND CAST(vmid AS TEXT) = ?', [resource.cluster_id, String(resource.container_id)]);
    }
    if (warning.resource_id) await deleteServerEntry(warning.resource_id);
    await deleteDeploymentEntry(warning.deployment_id);
  } else if (action === 'relink') {
    const resource = warning.resource_id ? await get('SELECT id FROM resources WHERE id = ?', [warning.resource_id]) : null;
    const dep = warning.deployment_id ? await get('SELECT id, resource_id FROM app_store_deployments WHERE id = ?', [warning.deployment_id]) : null;
    if (!resource || !dep) { const error = new Error('The server entry or the installation no longer exists'); error.status = 409; throw error; }
    const other = await get(`SELECT id FROM app_store_deployments WHERE resource_id = ? AND id != ? AND status NOT IN ('failed','cancelled','removed') LIMIT 1`, [resource.id, dep.id]);
    if (other) { const error = new Error('The server already belongs to another installation'); error.status = 409; throw error; }
    await run('UPDATE app_store_deployments SET resource_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [resource.id, dep.id]);
    await run('UPDATE resources SET stale_vmid_at = NULL WHERE id = ?', [resource.id]);
    // The event below marks the link as confirmed: later checks do not remove it again.
    await run(`INSERT INTO app_store_deployment_events (deployment_id, level, phase, message_en, message_de, technical_message)
      VALUES (?, 'info', 'repair', ?, ?, ?)`, [dep.id, 'Link to the server restored by the administrator.', 'Verknüpfung mit dem Server vom Administrator wiederhergestellt.', `link_confirmed=1 resource_id=${resource.id}`]);
  }
  await resolveWarning(warning.id, action, actor);
  if (actor === 'hermes-agent') await audit(`appstore.linkwarning.${action}`, target, `${warning.kind} VMID ${warning.vmid}: deployment ${warning.deployment_id || '-'} resource ${warning.resource_id || '-'}`, actor);
  return { state: action };
}

let timer = null;
function startAppLinkGuard() {
  if (timer || !guardEnabled()) return;
  const tick = () => checkAppLinks({ trigger: 'check' }).catch((error) => console.warn('[app-link-guard]', error.message));
  setTimeout(tick, 45000);
  timer = setInterval(tick, 5 * 60 * 1000);
  if (timer.unref) timer.unref();
}

module.exports = {
  guardEnabled,
  ensureSchema,
  guestFitsDeployment,
  guestFitsVmid,
  creationOf,
  checkAppLinks,
  checkVmid,
  listWarnings,
  resolveAction,
  startAppLinkGuard,
  STALE_LINK_MARK
};
