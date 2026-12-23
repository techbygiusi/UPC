// 1.5.51: usage "Only for me". The administrator works in the normal user view by default and
// switches to the administration with "Admin mode". So that the user view is not empty, it shows
// every server, container and VM of the connected clusters: guests that the portal does not
// know yet are added once as resources of this administrator (templates are skipped). Nothing is
// ever removed here; resources deleted in the administration are not added again because their
// vmid is remembered. PERSONAL_AUTO_IMPORT=0 switches the automatic adding off.
const { all, get, run } = require('../config/database');
const { decrypt } = require('./cryptoService');
const { getClusterResources } = require('./proxmoxService');
const { getPortalMode } = require('./portalModeService');

const SKIP_KEY = 'personal_import_skipped_v1';
let lastRun = 0;
let running = null;

function autoImportEnabled() {
  return String(process.env.PERSONAL_AUTO_IMPORT || '1').trim() !== '0';
}

/** true when this request comes from the administrator of a portal used "Only for me". */
async function isPersonalAdmin(user) {
  if (!user || user.role !== 'admin') return false;
  return (await getPortalMode()) === 'personal';
}

/** The same check by user id (for services that only get the id). */
async function isPersonalAdminId(userId) {
  if (!userId) return false;
  const row = await get('SELECT role FROM users WHERE id = ?', [userId]).catch(() => null);
  return isPersonalAdmin(row);
}

async function readSkipped() {
  const row = await get('SELECT value FROM settings WHERE key = ?', [SKIP_KEY]).catch(() => null);
  try { return new Set(JSON.parse(row?.value || '[]')); } catch (_) { return new Set(); }
}

/** Remember a guest the administrator deleted in the portal, so it is not added again. */
async function rememberRemoved(clusterId, vmid) {
  const skipped = await readSkipped();
  skipped.add(`${clusterId}:${vmid}`);
  await run('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)', [SKIP_KEY, JSON.stringify([...skipped].slice(-2000))]);
}

async function importGuests(adminId) {
  const clusters = await all('SELECT id, url, api_token FROM proxmox_clusters');
  const skipped = await readSkipped();
  let added = 0;
  let pruned = false;
  for (const cluster of clusters) {
    let guests = [];
    try { guests = await getClusterResources(String(cluster.url || '').replace(/\/+$/, ''), decrypt(cluster.api_token)); } catch (_) { continue; }
    const known = new Set((await all('SELECT container_id FROM resources WHERE cluster_id = ?', [cluster.id])).map((row) => String(row.container_id)));
    // 1.5.130: a removed guest that no longer exists in Proxmox is forgotten, so a new guest that
    // gets the same VMID later shows up again.
    const present = new Set(guests.map((guest) => String(guest.vmid)));
    for (const key of [...skipped]) {
      const [clusterId, vmid] = key.split(':');
      if (String(clusterId) === String(cluster.id) && !present.has(vmid)) { skipped.delete(key); pruned = true; }
    }
    for (const guest of guests) {
      const vmid = String(guest.vmid);
      if (Number(guest.template) === 1 || known.has(vmid) || skipped.has(`${cluster.id}:${vmid}`)) continue;
      const type = String(guest.type || '').toLowerCase();
      await run(
        'INSERT INTO resources (name, container_id, cluster_id, user_id, group_id, web_url, public_url, admin_url, manual_ip, ssh_port, resource_type) VALUES (?, ?, ?, ?, NULL, \'\', \'\', \'\', NULL, 22, ?)',
        [String(guest.name || `${type}-${vmid}`).slice(0, 120), vmid, cluster.id, adminId, type || null]
      );
      known.add(vmid);
      added += 1;
    }
  }
  if (pruned) await run('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)', [SKIP_KEY, JSON.stringify([...skipped].slice(-2000))]);
  // 1.5.130: entries whose VMID now belongs to another guest (app deleted outside UPC) become servers.
  await require('./appLinkGuardService').checkAppLinks({ trigger: 'import' }).catch(() => null);
  return added;
}

/** Called before the user view lists resources; runs at most once a minute. */
async function syncPersonalResources(user) {
  if (!autoImportEnabled() || !(await isPersonalAdmin(user))) return 0;
  if (running) return running;
  if (Date.now() - lastRun < 60000) return 0;
  lastRun = Date.now();
  running = importGuests(Number(user.id)).catch(() => 0).finally(() => { running = null; });
  return running;
}

module.exports = { isPersonalAdminId, isPersonalAdmin, syncPersonalResources, rememberRemoved };
