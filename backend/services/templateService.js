const { get, run, all } = require('../config/database');
const { decrypt } = require('./cryptoService');
const { getOnlineNodes, getNodeTemplates, getPreparedLxcTemplates, getNodeIsos, getNodeStorages } = require('./proxmoxService');

function parseAllowedTemplates(value) {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
}

function cleanVersion(value) {
  return String(value || '').replace(/[_-]+/g, '.').replace(/\.+/g, '.').replace(/^\.|\.$/g, '');
}

function inferTemplateMetadata(value) {
  const file = String(value || '').split('/').pop() || String(value || '');
  const lower = file.toLowerCase();
  let osFamily = 'Linux';
  let osVersion = '';
  if (lower.includes('debian')) {
    osFamily = 'Debian';
    osVersion = cleanVersion((lower.match(/debian[-_]?([0-9]+(?:[._-][0-9]+)?)/) || [])[1]);
  } else if (lower.includes('ubuntu')) {
    osFamily = 'Ubuntu';
    osVersion = cleanVersion((lower.match(/ubuntu[-_]?([0-9]+(?:[._-][0-9]+)?)/) || [])[1]);
  } else if (lower.includes('alpine')) {
    osFamily = 'Alpine Linux';
    osVersion = cleanVersion((lower.match(/alpine[-_]?([0-9]+(?:[._-][0-9]+)?)/) || [])[1]);
  }
  if (/desktop|gnome|kde|xfce|cinnamon|mate|plasma/.test(lower)) osVersion = `${osVersion}${osVersion ? ' ' : ''}Desktop`;
  else if (/server|netinst|live-server/.test(lower) && /\.iso$/.test(lower)) osVersion = `${osVersion}${osVersion ? ' ' : ''}Server`;
  if (lower.includes('fedora')) { osFamily = 'Fedora'; osVersion = cleanVersion((lower.match(/fedora[^0-9]*([0-9]+)/) || [])[1]); }
  else if (lower.includes('mint')) { osFamily = 'Linux Mint'; osVersion = cleanVersion((lower.match(/mint[-_]?([0-9]+(?:[._-][0-9]+)?)/) || [])[1]); }
  else if (lower.includes('rocky')) { osFamily = 'Rocky Linux'; osVersion = cleanVersion((lower.match(/rocky[-_]?([0-9]+(?:[._-][0-9]+)?)/) || [])[1]); }
  else if (lower.includes('alma')) { osFamily = 'AlmaLinux'; osVersion = cleanVersion((lower.match(/alma(?:linux)?[-_]?([0-9]+(?:[._-][0-9]+)?)/) || [])[1]); }
  let profileType = 'base';
  if (lower.includes('docker')) profileType = 'docker';
  else if (lower.includes('nginx')) profileType = 'nginx';
  const profileSuffix = profileType === 'docker' ? ' with Docker' : profileType === 'nginx' ? ' with Nginx' : '';
  const displayName = `${osFamily}${osVersion ? ` ${osVersion}` : ''}${profileSuffix}`;
  return { displayName, osFamily, osVersion, profileType };
}

// 1.4.0: Windows ISOs get Windows VM settings (UEFI, TPM for 11/2022+).
function inferOsKind(item) {
  if (item.sourceType !== 'iso') return null;
  const name = String(item.name || item.volid || '').toLowerCase();
  if (/virtio-win/.test(name)) return 'driver';
  if (!/win|windows/.test(name)) return 'linux';
  if (/win(dows)?[ _.-]?10|server[ _.-]?(2016|2019)|ws2016|ws2019/.test(name)) return 'win10';
  return 'win11';
}

async function upsertTemplate(clusterId, item, allowed) {
  const inferred = inferTemplateMetadata(`${item.name || item.volid} ${item.tags || ''} ${item.description || ''}`);
  const displayName = item.displayName || item.name || inferred.displayName;
  const osFamily = item.osFamily || inferred.osFamily;
  const osVersion = item.osVersion || inferred.osVersion;
  const profileType = item.profileType || inferred.profileType;
  const enabled = allowed.has(item.volid) ? 1 : 0;
  await run(`
    INSERT INTO template_profiles
      (cluster_id, volid, storage, display_name, os_family, os_version, profile_type,
       description, tags, enabled, present, source_type, source_node, source_vmid, min_disk_gb, os_kind)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
    ON CONFLICT(cluster_id, volid) DO UPDATE SET
      storage = excluded.storage,
      source_type = excluded.source_type,
      source_node = excluded.source_node,
      source_vmid = excluded.source_vmid,
      min_disk_gb = CASE WHEN excluded.source_type = 'iso' AND template_profiles.source_type = 'iso' THEN template_profiles.min_disk_gb ELSE excluded.min_disk_gb END,
      os_kind = COALESCE(template_profiles.os_kind, excluded.os_kind),
      present = 1,
      updated_at = CURRENT_TIMESTAMP
  `, [
    clusterId, item.volid, item.storage || '', displayName, osFamily, osVersion, profileType,
    item.description || '', item.tags || '', enabled, item.sourceType || 'archive', item.sourceNode || '',
    item.sourceVmid || null, Math.max(Number(item.minDiskGb) || 4, 4), inferOsKind(item)
  ]);
}

// 1.3.167: one sync per cluster at a time – parallel syncs (several users
// opening the create dialog) could otherwise delete each other's rows.
const runningSyncs = new Map();
const lastSyncAt = new Map();
function syncClusterTemplates(clusterId) {
  const key = String(clusterId);
  if (runningSyncs.has(key)) return runningSyncs.get(key);
  const promise = syncClusterTemplatesNow(clusterId)
    .then((rows) => { lastSyncAt.set(key, Date.now()); return rows; })
    .finally(() => runningSyncs.delete(key));
  runningSyncs.set(key, promise);
  return promise;
}

async function syncClusterTemplatesNow(clusterId) {
  const cluster = await get('SELECT * FROM proxmox_clusters WHERE id = ?', [clusterId]);
  if (!cluster) throw new Error('Cluster not found');
  const token = decrypt(cluster.api_token);
  const nodes = await getOnlineNodes(cluster.url, token);
  if (!nodes.length) throw new Error('No online node available');
  const storage = cluster.template_storage || 'local';
  const allowed = new Set(parseAllowedTemplates(cluster.allowed_templates));
  const discovered = new Map();
  // Orphaned templates are only removed after a complete scan, so a node or
  // storage that is briefly unreachable never deletes template settings.
  let completeScan = true;

  for (const node of nodes) {
    const archives = await getNodeTemplates(cluster.url, token, node.node, storage).catch(() => { completeScan = false; return []; });
    for (const archive of archives) {
      if (discovered.has(archive.volid)) continue;
      discovered.set(archive.volid, {
        ...archive,
        storage,
        sourceType: 'archive',
        sourceNode: node.node,
        sourceVmid: null,
        minDiskGb: 4
      });
    }
  }

  // 1.3.166: ISO images on every ISO storage of every node become VM templates.
  for (const node of nodes) {
    const isoStorages = await getNodeStorages(cluster.url, token, node.node, 'iso', { strict: true }).catch(() => { completeScan = false; return []; });
    for (const isoStorage of isoStorages) {
      const isos = await getNodeIsos(cluster.url, token, node.node, isoStorage.storage, { strict: true }).catch(() => { completeScan = false; return []; });
      for (const iso of isos) {
        if (discovered.has(iso.volid)) continue;
        const windows = /win/i.test(String(iso.name || iso.volid || '')) && !/virtio-win/i.test(String(iso.name || ''));
        discovered.set(iso.volid, {
          ...iso,
          storage: isoStorage.storage,
          sourceType: 'iso',
          sourceNode: node.node,
          sourceVmid: null,
          minDiskGb: windows ? 64 : 20,
          ...(windows ? { osFamily: 'Windows' } : {})
        });
      }
    }
  }

  const preparedTemplates = await getPreparedLxcTemplates(cluster.url, token).catch(() => { completeScan = false; return []; });
  for (const template of preparedTemplates) discovered.set(template.volid, template);

  await run('UPDATE template_profiles SET present = 0, updated_at = CURRENT_TIMESTAMP WHERE cluster_id = ?', [clusterId]);
  for (const item of discovered.values()) await upsertTemplate(clusterId, item, allowed);
  if (completeScan) {
    await run(`UPDATE provisioning_jobs SET template_profile_id = NULL
      WHERE template_profile_id IN (SELECT id FROM template_profiles WHERE cluster_id = ? AND present = 0)`, [clusterId]).catch(() => {});
    await run('DELETE FROM template_profiles WHERE cluster_id = ? AND present = 0', [clusterId]);
  }
  return listClusterTemplates(clusterId);
}

// 1.4.1: the user dashboard must not wait for a full Proxmox scan (all nodes,
// storages and ISOs) on every page load. Fresh data (< maxAgeMs) is returned
// from the database; older data is returned at once and refreshed in the
// background (stale-while-revalidate). Only an empty table waits for a scan.
async function getClusterTemplatesCached(clusterId, maxAgeMs = 5 * 60 * 1000) {
  const key = String(clusterId);
  const age = Date.now() - (lastSyncAt.get(key) || 0);
  if (age < maxAgeMs) return listClusterTemplates(clusterId);
  const count = await get('SELECT COUNT(*) AS count FROM template_profiles WHERE cluster_id = ?', [clusterId]);
  if (!Number(count?.count || 0)) return syncClusterTemplates(clusterId);
  syncClusterTemplates(clusterId).catch(() => { /* cluster may be temporarily offline */ });
  return listClusterTemplates(clusterId);
}

async function ensureClusterTemplates(clusterId) {
  const count = await get('SELECT COUNT(*) AS count FROM template_profiles WHERE cluster_id = ?', [clusterId]);
  if (!Number(count?.count || 0)) {
    try { await syncClusterTemplates(clusterId); } catch (_) { /* cluster may be temporarily offline */ }
  }
  return listClusterTemplates(clusterId);
}

async function listClusterTemplates(clusterId) {
  return all(`
    SELECT id, cluster_id AS clusterId, volid, storage, display_name AS displayName,
      os_family AS osFamily, os_version AS osVersion, profile_type AS profileType,
      description, tags, enabled, present, source_type AS sourceType,
      source_node AS sourceNode, source_vmid AS sourceVmid, min_disk_gb AS minDiskGb, os_kind AS osKind,
      CASE WHEN COALESCE(logo, '') <> '' THEN '/app-store/logos/template/' || id || '?v=' || logo_version ELSE '' END AS logoUrl,
      created_at AS createdAt, updated_at AS updatedAt
    FROM template_profiles
    WHERE cluster_id = ?
    ORDER BY present DESC, enabled DESC, source_type DESC, display_name COLLATE NOCASE
  `, [clusterId]);
}

module.exports = { inferTemplateMetadata, syncClusterTemplates, getClusterTemplatesCached, ensureClusterTemplates, listClusterTemplates };
