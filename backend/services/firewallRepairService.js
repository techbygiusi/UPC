/**
 * 1.3.134: re-apply the outbound firewall isolation of all self-service
 * containers (including App Store apps).
 *
 * Before 1.3.134 the rules were created without an explicit position. Proxmox
 * prepends rules in that case, so the final "allow public internet" rule ended
 * up first and containers could reach the local network. 1.3.135 writes the
 * rules in reverse order because Proxmox prepends every new rule. This service rebuilds
 * the rules in the correct order. It runs once automatically after the update
 * and can be started again by an administrator.
 */
const { all, get, run } = require('../config/database');
const { decrypt } = require('./cryptoService');
const { getClusterResources, reapplyContainerIsolation, reapplyVmIsolation } = require('./proxmoxService');

// 1.3.155: run again once – every container gets the "own containers" rule.
// 1.4.16: once more – existing VMs get the "no DHCP" setting.
const AUTO_KEY = 'firewall_isolation_repair_1_4_16';
let running = null;

async function repairAll() {
  if (running) return running;
  running = (async () => {
    const rows = await all(`SELECT pm.vmid, pm.cluster_id, pm.hostname, pm.ip, pc.ip_prefix, pc.url, pc.api_token, pc.name AS cluster_name
      FROM provisioned_machines pm JOIN proxmox_clusters pc ON pc.id = pm.cluster_id`);
    const byCluster = new Map();
    rows.forEach((row) => {
      if (!byCluster.has(row.cluster_id)) byCluster.set(row.cluster_id, []);
      byCluster.get(row.cluster_id).push(row);
    });
    const results = [];
    for (const [, items] of byCluster) {
      const first = items[0];
      let apiToken = '';
      let live = [];
      try {
        apiToken = decrypt(first.api_token);
        live = await getClusterResources(first.url, apiToken);
      } catch (error) {
        items.forEach((item) => results.push({ vmid: item.vmid, hostname: item.hostname, cluster: item.cluster_name, ok: false, message: `Cluster not reachable: ${error.message}` }));
        continue;
      }
      for (const item of items) {
        const guest = live.find((entry) => String(entry.vmid) === String(item.vmid) && (entry.type === 'lxc' || entry.type === 'qemu'));
        if (!guest) { results.push({ vmid: item.vmid, hostname: item.hostname, cluster: item.cluster_name, ok: false, message: 'Guest not found on Proxmox' }); continue; }
        try {
          // 1.3.167: VMs (from ISO) are repaired with their portal-assigned IP.
          const isolation = guest.type === 'qemu'
            ? await reapplyVmIsolation(first.url, apiToken, guest.node, item.vmid, { ip: item.ip, ipPrefix: item.ip_prefix || 24 })
            : await reapplyContainerIsolation(first.url, apiToken, guest.node, item.vmid);
          results.push({ vmid: item.vmid, hostname: item.hostname, cluster: item.cluster_name, ok: true, message: `${isolation.blockedDestinations.length} blocked networks` });
        } catch (error) {
          results.push({ vmid: item.vmid, hostname: item.hostname, cluster: item.cluster_name, ok: false, message: error.message });
        }
      }
    }
    require('./ownNetworkService').scheduleOwnNetworkSync(2000);
    return { total: results.length, repaired: results.filter((item) => item.ok).length, results };
  })();
  try { return await running; } finally { running = null; }
}

/** Runs the repair once after the update (in the background). */
function scheduleAutomaticRepair(delayMs = 90000) {
  const timer = setTimeout(async () => {
    try {
      const done = await get('SELECT value FROM settings WHERE key = ?', [AUTO_KEY]);
      if (done) return;
      const summary = await repairAll();
      // Only remember success – containers that failed are retried on the next start.
      if (summary.repaired === summary.total) await run(`INSERT INTO settings (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`, [AUTO_KEY, JSON.stringify({ at: new Date().toISOString(), total: summary.total, repaired: summary.repaired })]);
      console.log(`✓ Firewall isolation re-applied for ${summary.repaired}/${summary.total} self-service containers`);
      summary.results.filter((item) => !item.ok).forEach((item) => console.warn(`  ! CT ${item.vmid} (${item.hostname}): ${item.message}`));
    } catch (error) {
      console.warn('Firewall isolation repair failed:', error.message);
    }
  }, delayMs);
  timer.unref?.();
}

module.exports = { repairAll, scheduleAutomaticRepair };
