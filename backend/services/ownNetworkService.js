/**
 * 1.3.155: containers of the same owner may talk to each other.
 *
 * Every self-service container has a guest-level IP set "portal-peers" that is
 * allowed above the LAN DROP rules (see applyInternetOnlyIsolation). This
 * service fills each set with the IPs of the OTHER containers that belong to
 * the same owner – only when the owner's switch "own network" is on
 * (users.own_network_enabled, default on). Shared containers count for their
 * owner only. The user decides in Settings > Network (1.4.150: servers among each
 * other, apps among each other, servers <-> apps). Runs after relevant changes (debounced) and every 10 minutes.
 */
const { all } = require('../config/database');
const { decrypt } = require('./cryptoService');
const { getClusterResources, syncPeerIpset } = require('./proxmoxService');

let running = null;
let pendingTimer = null;
let intervalTimer = null;

function stripIp(value) {
  return String(value || '').split('/')[0].trim();
}

let rerun = false;

async function syncOwnNetworks() {
  // 1.3.167: a change during a running sync triggers one more run afterwards.
  if (running) { rerun = true; return running; }
  running = (async () => {
    // A portal resource decides the owner; a resource assigned to a group
    // (user_id NULL) has no private network at all.
    const rows = await all(`SELECT pm.vmid, pm.cluster_id, pm.ip,
        CASE WHEN r.id IS NOT NULL THEN r.user_id ELSE pm.user_id END AS owner_id,
        COALESCE(u.own_network_enabled, 1) AS own_network, COALESCE(u.own_network_apps, 0) AS own_network_apps,
        COALESCE(u.own_network_mixed, 0) AS own_network_mixed, pc.url, pc.api_token,
        CASE WHEN r.id IS NOT NULL AND EXISTS (SELECT 1 FROM app_store_deployments asd WHERE asd.resource_id = r.id) THEN 1 ELSE 0 END AS is_app
      FROM provisioned_machines pm
      JOIN proxmox_clusters pc ON pc.id = pm.cluster_id
      LEFT JOIN resources r ON r.cluster_id = pm.cluster_id AND CAST(r.container_id AS TEXT) = CAST(pm.vmid AS TEXT)
      LEFT JOIN users u ON u.id = CASE WHEN r.id IS NOT NULL THEN r.user_id ELSE pm.user_id END`);
    const byCluster = new Map();
    rows.forEach((row) => {
      if (!byCluster.has(row.cluster_id)) byCluster.set(row.cluster_id, []);
      byCluster.get(row.cluster_id).push(row);
    });
    const summary = { containers: 0, changed: 0, skipped: 0, failed: [] };
    for (const [, items] of byCluster) {
      let apiToken = '';
      let live = [];
      try {
        apiToken = decrypt(items[0].api_token);
        live = await getClusterResources(items[0].url, apiToken);
      } catch (error) {
        summary.failed.push({ vmid: '*', message: `cluster not reachable: ${error.message}` });
        continue;
      }
      for (const item of items) {
        const guest = live.find((entry) => String(entry.vmid) === String(item.vmid) && (entry.type === 'lxc' || entry.type === 'qemu'));
        if (!guest) continue;
        summary.containers += 1;
        // 1.4.150: three switches of the owner: servers among each other (own_network), apps among
        // each other (own_network_apps) and servers <-> apps (own_network_mixed).
        const itemIsApp = !!Number(item.is_app);
        const allowed = (other) => {
          const otherIsApp = !!Number(other.is_app);
          if (!itemIsApp && !otherIsApp) return Number(item.own_network) === 1;
          if (itemIsApp && otherIsApp) return Number(item.own_network_apps) === 1;
          return Number(item.own_network_mixed) === 1;
        };
        const peers = item.owner_id
          ? items.filter((other) => String(other.vmid) !== String(item.vmid) && other.owner_id === item.owner_id && stripIp(other.ip) && stripIp(other.ip) !== stripIp(item.ip) && allowed(other)).map((other) => stripIp(other.ip))
          : [];
        try {
          const result = await syncPeerIpset(items[0].url, apiToken, guest.node, item.vmid, peers, guest.type);
          if (result.skipped) summary.skipped += 1;
          else if (result.added || result.removed) summary.changed += 1;
        } catch (error) {
          summary.failed.push({ vmid: item.vmid, message: error.message });
        }
      }
    }
    if (summary.changed || summary.failed.length) {
      console.log(`[own-network] ${summary.changed} container IP sets updated, ${summary.skipped} without own-network rule, ${summary.failed.length} failed`);
      summary.failed.slice(0, 5).forEach((item) => console.warn(`  ! CT ${item.vmid}: ${item.message}`));
    }
    return summary;
  })();
  try { return await running; } finally {
    running = null;
    if (rerun) { rerun = false; setTimeout(() => syncOwnNetworks().catch(() => {}), 1000).unref?.(); }
  }
}

/** Debounced sync after a change (new container, transfer, switch, …). */
function scheduleOwnNetworkSync(delayMs = 5000) {
  if (pendingTimer) clearTimeout(pendingTimer);
  pendingTimer = setTimeout(() => {
    pendingTimer = null;
    syncOwnNetworks().catch((error) => console.warn('[own-network] sync failed:', error.message));
  }, delayMs);
  pendingTimer.unref?.();
}

function startOwnNetworkSync() {
  if (intervalTimer) return;
  scheduleOwnNetworkSync(150000);
  intervalTimer = setInterval(() => scheduleOwnNetworkSync(0), 10 * 60 * 1000);
  intervalTimer.unref?.();
}

module.exports = { syncOwnNetworks, scheduleOwnNetworkSync, startOwnNetworkSync };
