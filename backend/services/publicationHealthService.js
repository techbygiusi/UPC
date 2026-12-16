/**
 * 1.4.49: Pangolin health checks follow the power state of the machine.
 *
 * A stopped machine with a public access otherwise shows "unhealthy" (red)
 * in Pangolin all the time. While a machine is stopped the health check of
 * its Pangolin targets is switched off; when it runs again it is switched on.
 * The target itself stays enabled. A reconciler runs every 2 minutes (covers
 * shutdowns from inside the VM or from Proxmox); power actions in the portal
 * trigger a check shortly after they were sent.
 */
const { all, run } = require('../config/database');
const { decrypt } = require('./cryptoService');
const pangolin = require('./pangolinService');

let schemaReady = null;
function ensureSchema() {
  if (!schemaReady) {
    schemaReady = (async () => {
      await run('ALTER TABLE resource_publications ADD COLUMN hc_paused INTEGER NOT NULL DEFAULT 0').catch(() => {});
      // 1.4.61: health check switched off on purpose for this publication.
      await run('ALTER TABLE resource_publications ADD COLUMN hc_off INTEGER NOT NULL DEFAULT 0').catch(() => {});
      // 1.4.163: the domain a publication uses (more than one Pangolin domain)
      await run('ALTER TABLE resource_publications ADD COLUMN domain_id TEXT').catch(() => {});
      await run('ALTER TABLE resource_publications ADD COLUMN base_domain TEXT').catch(() => {});
    })();
  }
  return schemaReady;
}

async function publicationsFor(resourceId = null) {
  return all(`SELECT rp.*, r.cluster_id, r.container_id, pc.url AS cluster_url, pc.api_token
    FROM resource_publications rp
    JOIN resources r ON r.id = rp.resource_id
    JOIN proxmox_clusters pc ON pc.id = r.cluster_id
    WHERE rp.pangolin_target_id IS NOT NULL AND rp.protocol IN ('http', 'tcp')
    ${resourceId ? 'AND rp.resource_id = ?' : ''}`, resourceId ? [resourceId] : []);
}

async function liveStatusMap(rows) {
  const { getAllContainers } = require('./proxmoxService');
  const byCluster = new Map();
  for (const row of rows) {
    if (!byCluster.has(row.cluster_id)) byCluster.set(row.cluster_id, row);
  }
  const statuses = new Map();
  for (const [clusterId, row] of byCluster) {
    try {
      const live = await getAllContainers(row.cluster_url, decrypt(row.api_token));
      for (const item of live || []) statuses.set(`${clusterId}:${item.vmid}`, String(item.status || '').toLowerCase());
    } catch (_) { /* cluster offline: leave its publications untouched */ }
  }
  return statuses;
}

async function applyOne(row, running) {
  if (Number(row.hc_off || 0) === 1) return false; // check disabled on purpose
  const pause = running ? 0 : 1;
  const config = await pangolin.getPangolinConfig(row.cluster_id);
  if (!config.enabled) return false;
  if (Number(row.hc_paused || 0) === pause) {
    if (!pause) return false;
    // Stopped and already paused: editing the publication re-enables the
    // check in Pangolin, so look at the target and pause again if needed.
    const target = await pangolin.getTarget(config, row.pangolin_target_id).catch(() => null);
    if (!target || target.hcEnabled === false || target.hcEnabled === 0) return false;
  }
  await pangolin.setTargetHealthCheck(config, row, !pause);
  await run('UPDATE resource_publications SET hc_paused = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [pause, row.id]);
  return true;
}

async function reconcile(resourceId = null) {
  await ensureSchema();
  const rows = await publicationsFor(resourceId);
  if (!rows.length) return { checked: 0, changed: 0 };
  const statuses = await liveStatusMap(rows);
  let changed = 0;
  for (const row of rows) {
    const status = statuses.get(`${row.cluster_id}:${row.container_id}`);
    if (!status) continue; // unknown (cluster offline or machine missing)
    try {
      // eslint-disable-next-line no-await-in-loop
      if (await applyOne(row, status === 'running')) changed += 1;
    } catch (error) {
      console.warn(`[publications] health check for publication ${row.id} not updated: ${error.message}`);
    }
  }
  return { checked: rows.length, changed };
}

/** Called after a power action: check again once the machine had time. */
function syncSoon(resourceId) {
  [20000, 75000].forEach((delay) => {
    const timer = setTimeout(() => { reconcile(resourceId).catch(() => {}); }, delay);
    timer.unref?.();
  });
}

function startPublicationHealthSync() {
  const tick = () => reconcile().catch((error) => console.warn('[publications] health sync failed:', error.message));
  const first = setTimeout(tick, 90000);
  first.unref?.();
  const timer = setInterval(tick, 2 * 60 * 1000);
  timer.unref?.();
}

module.exports = { reconcile, syncSoon, startPublicationHealthSync, ensureSchema };
