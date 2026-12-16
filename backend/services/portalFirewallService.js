/**
 * 1.5.113: firewall rules depend on the usage of the portal.
 * "Only for me": the portal creates no firewall rules for its containers and VMs (nobody else
 * uses them, the owner's servers may talk to each other and to the LAN). Switching to it removes
 * the rules the portal created (comments "UPC:" or "Hosting Portal:", the IP sets portal-peers and
 * ipfilter-net0 it filled) and switches the guest firewall off again when no own rule is left.
 * "Share with friends": every container and VM the portal created gets its isolation again
 * (firewallRepairService.repairAll), as before.
 * PERSONAL_FIREWALL=1 keeps the rules in "Only for me" too (as before 1.5.113).
 */
const { all, get, run } = require('../config/database');
const { getPortalMode } = require('./portalModeService');

const STATE_KEY = 'portal_firewall_job';
let running = null;

function keepInPersonal() {
  return String(process.env.PERSONAL_FIREWALL || '0').trim() === '1';
}

/** true when no firewall rules may be created right now ("Only for me"). */
async function firewallOff() {
  if (keepInPersonal()) return false;
  return (await getPortalMode()) === 'personal';
}

async function saveState(state) {
  await run('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)', [STATE_KEY, JSON.stringify(state)]).catch(() => {});
}

async function jobState() {
  const row = await get('SELECT value FROM settings WHERE key = ?', [STATE_KEY]).catch(() => null);
  try { return { ...(JSON.parse(row?.value || 'null') || { state: 'idle' }), running: !!running }; } catch (_) { return { state: 'idle', running: !!running }; }
}

async function removeAll() {
  const { decrypt } = require('./cryptoService');
  const { getClusterResources, removePortalIsolation } = require('./proxmoxService');
  const rows = await all(`SELECT pm.vmid, pm.cluster_id, pm.hostname, pc.url, pc.api_token
    FROM provisioned_machines pm JOIN proxmox_clusters pc ON pc.id = pm.cluster_id`);
  const byCluster = new Map();
  rows.forEach((row) => { if (!byCluster.has(row.cluster_id)) byCluster.set(row.cluster_id, []); byCluster.get(row.cluster_id).push(row); });
  let done = 0; let failed = 0;
  for (const [, items] of byCluster) {
    let token = ''; let live = [];
    try { token = decrypt(items[0].api_token); live = await getClusterResources(items[0].url, token); } catch (_) { failed += items.length; continue; }
    for (const item of items) {
      const guest = live.find((entry) => Number(entry.vmid) === Number(item.vmid) && ['lxc', 'qemu'].includes(entry.type));
      if (!guest) continue;
      try {
        // eslint-disable-next-line no-await-in-loop
        await removePortalIsolation(items[0].url, token, guest.node, guest.vmid, guest.type);
        done += 1;
      } catch (error) {
        failed += 1;
        console.warn(`[firewall] rules of ${guest.type} ${guest.vmid} could not be removed: ${error.message}`);
      }
    }
  }
  return { done, failed };
}

/** Called after the usage changed. Runs in the background; the state is kept for the settings page. */
function onModeChange(previous, next) {
  if (previous === next || keepInPersonal()) return;
  const task = next === 'personal' ? 'remove' : 'create';
  const startedAt = new Date().toISOString();
  const work = async () => {
    await saveState({ state: 'working', task, startedAt });
    try {
      let summary;
      if (task === 'remove') summary = await removeAll();
      else {
        const results = await require('./firewallRepairService').repairAll();
        const list = Array.isArray(results) ? results : (results?.results || []);
        summary = { done: list.filter((item) => item.ok).length, failed: list.filter((item) => !item.ok).length };
      }
      await saveState({ state: summary.failed ? 'partial' : 'done', task, startedAt, finishedAt: new Date().toISOString(), ...summary });
    } catch (error) {
      await saveState({ state: 'failed', task, startedAt, finishedAt: new Date().toISOString(), message: String(error.message || error).slice(0, 300) });
    }
  };
  const current = (running || Promise.resolve()).then(work).finally(() => { if (running === current) running = null; });
  running = current;
}

const UPGRADE_KEY = 'personal_firewall_cleanup_1_5_113';

/** Once after the update to 1.5.113: an installation already in "Only for me" removes the rules UPC created. */
function scheduleUpgradeCleanup(delayMs = 120000) {
  const timer = setTimeout(async () => {
    try {
      if (await get('SELECT value FROM settings WHERE key = ?', [UPGRADE_KEY])) return;
      if (!(await firewallOff())) {
        await run('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)', [UPGRADE_KEY, JSON.stringify({ at: new Date().toISOString(), skipped: 'shared' })]);
        return;
      }
      onModeChange('shared', 'personal');
      await running;
      const state = await jobState();
      if (state.state === 'done') await run('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)', [UPGRADE_KEY, JSON.stringify({ at: new Date().toISOString(), done: state.done })]);
      console.log(`[firewall] "Only for me": rules of UPC removed on ${state.done || 0} servers${state.failed ? `, ${state.failed} failed (retried on the next start)` : ''}`);
    } catch (error) {
      console.warn('[firewall] cleanup after the update failed:', error.message);
    }
  }, delayMs);
  timer.unref?.();
}

module.exports = { firewallOff, keepInPersonal, onModeChange, jobState, removeAll, scheduleUpgradeCleanup };
