const { get, all, run } = require('../config/database');
const { decrypt } = require('./cryptoService');
const {
  getClusterResources,
  listResourceSnapshots,
  getResourceSnapshotCapability,
  createResourceSnapshot,
  rollbackResourceSnapshot,
  deleteResourceSnapshot,
  createResourceBackup,
  listResourceBackups,
  deleteResourceBackup,
  restoreResourceBackup,
  powerAction,
  getTaskStatus
} = require('./proxmoxService');

const DEFAULT_SETTINGS = {
  backupStorage: '',
  maxBackups: 3,
  maxSnapshots: 3,
  backupRetentionDays: 30,
  snapshotRetentionDays: 14,
  allowedSchedules: ['daily', 'weekly']
};

function clampInt(value, min, max, fallback) {
  const n = Number.parseInt(value, 10);
  return Number.isInteger(n) ? Math.min(Math.max(n, min), max) : fallback;
}

function parseJsonList(value, fallback = []) {
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed : fallback;
  } catch (_) {
    return fallback;
  }
}

function normalizeSettings(row = {}) {
  const allowed = parseJsonList(row.allowed_schedules, DEFAULT_SETTINGS.allowedSchedules)
    .map((v) => String(v).toLowerCase())
    .filter((v) => ['daily', 'weekly', 'monthly'].includes(v));
  return {
    clusterId: Number(row.cluster_id || row.id || 0),
    clusterName: row.cluster_name || row.name || '',
    backupStorage: String(row.backup_storage || DEFAULT_SETTINGS.backupStorage),
    maxBackups: clampInt(row.max_backups, 1, 50, DEFAULT_SETTINGS.maxBackups),
    maxSnapshots: clampInt(row.max_snapshots, 1, 50, DEFAULT_SETTINGS.maxSnapshots),
    backupRetentionDays: clampInt(row.backup_retention_days, 1, 3650, DEFAULT_SETTINGS.backupRetentionDays),
    snapshotRetentionDays: clampInt(row.snapshot_retention_days, 1, 3650, DEFAULT_SETTINGS.snapshotRetentionDays),
    allowedSchedules: allowed.length ? allowed : ['daily']
  };
}

async function getClusterBackupSettings(clusterId) {
  const row = await get(`
    SELECT pc.id, pc.name, pc.allow_backups,
           bcs.cluster_id, bcs.backup_storage, bcs.max_backups, bcs.max_snapshots,
           bcs.backup_retention_days, bcs.snapshot_retention_days, bcs.allowed_schedules
    FROM proxmox_clusters pc
    LEFT JOIN backup_cluster_settings bcs ON bcs.cluster_id = pc.id
    WHERE pc.id = ?
  `, [clusterId]);
  if (!row || Number(row.allow_backups || 0) !== 1) return null;
  return normalizeSettings({ ...row, cluster_id: row.id, cluster_name: row.name });
}

async function listEnabledClusterSettings() {
  const rows = await all(`
    SELECT pc.id, pc.name, pc.allow_backups,
           bcs.cluster_id, bcs.backup_storage, bcs.max_backups, bcs.max_snapshots,
           bcs.backup_retention_days, bcs.snapshot_retention_days, bcs.allowed_schedules
    FROM proxmox_clusters pc
    LEFT JOIN backup_cluster_settings bcs ON bcs.cluster_id = pc.id
    WHERE COALESCE(pc.allow_backups, 0) = 1
    ORDER BY pc.name COLLATE NOCASE ASC
  `);
  return rows.map((row) => normalizeSettings({ ...row, cluster_id: row.id, cluster_name: row.name }));
}

async function saveClusterBackupSettings(clusterId, input = {}) {
  const cluster = await get('SELECT id, name, allow_backups FROM proxmox_clusters WHERE id = ?', [clusterId]);
  if (!cluster) throw new Error('Cluster not found');
  if (Number(cluster.allow_backups || 0) !== 1) throw new Error('Backups are disabled for this cluster');

  const allowedSchedules = Array.isArray(input.allowedSchedules)
    ? input.allowedSchedules.map((v) => String(v).toLowerCase()).filter((v) => ['daily', 'weekly', 'monthly'].includes(v))
    : DEFAULT_SETTINGS.allowedSchedules;
  if (!allowedSchedules.length) throw new Error('At least one backup schedule must be allowed');

  const settings = {
    backupStorage: String(input.backupStorage || '').trim(),
    maxBackups: clampInt(input.maxBackups, 1, 50, DEFAULT_SETTINGS.maxBackups),
    maxSnapshots: clampInt(input.maxSnapshots, 1, 50, DEFAULT_SETTINGS.maxSnapshots),
    backupRetentionDays: clampInt(input.backupRetentionDays, 1, 3650, DEFAULT_SETTINGS.backupRetentionDays),
    snapshotRetentionDays: clampInt(input.snapshotRetentionDays, 1, 3650, DEFAULT_SETTINGS.snapshotRetentionDays),
    allowedSchedules
  };
  if (!settings.backupStorage) throw new Error('Backup storage is required');

  await run(`
    INSERT INTO backup_cluster_settings (
      cluster_id, backup_storage, max_backups, max_snapshots,
      backup_retention_days, snapshot_retention_days, allowed_schedules, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(cluster_id) DO UPDATE SET
      backup_storage = excluded.backup_storage,
      max_backups = excluded.max_backups,
      max_snapshots = excluded.max_snapshots,
      backup_retention_days = excluded.backup_retention_days,
      snapshot_retention_days = excluded.snapshot_retention_days,
      allowed_schedules = excluded.allowed_schedules,
      updated_at = CURRENT_TIMESTAMP
  `, [
    clusterId, settings.backupStorage, settings.maxBackups, settings.maxSnapshots,
    settings.backupRetentionDays, settings.snapshotRetentionDays, JSON.stringify(settings.allowedSchedules)
  ]);
  return { clusterId: Number(clusterId), clusterName: cluster.name, ...settings };
}

async function resolvePortalResource(resourceId) {
  const row = await get(`
    SELECT r.*, pc.name AS cluster_name, pc.url AS cluster_url, pc.api_token,
           COALESCE(pc.allow_backups, 0) AS allow_backups
    FROM resources r
    JOIN proxmox_clusters pc ON pc.id = r.cluster_id
    WHERE r.id = ?
  `, [resourceId]);
  if (!row) throw new Error('Resource not found');
  if (Number(row.allow_backups || 0) !== 1) throw new Error('Backups are disabled for this cluster');
  const settings = await getClusterBackupSettings(row.cluster_id);
  if (!settings || !settings.backupStorage) throw new Error('Backup settings are not configured for this cluster');
  const apiToken = decrypt(row.api_token);
  const live = (await getClusterResources(row.cluster_url, apiToken)).find((item) => String(item.vmid) === String(row.container_id));
  if (!live) throw new Error('Selected Proxmox resource was not found');
  return { row, settings, apiToken, live };
}

function snapshotCreatedUnix(snapshot) {
  return Number(snapshot.snaptime || snapshot.createdAt || 0);
}
function backupCreatedUnix(backup) {
  return Number(backup.ctime || backup.createdAt || 0);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitForTask(clusterUrl, apiToken, node, upid, timeoutMs = 120000) {
  if (!upid) return;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = await getTaskStatus(clusterUrl, apiToken, node, upid);
    if (status?.status === 'stopped') {
      if (status.exitstatus && status.exitstatus !== 'OK') {
        throw new Error(`Proxmox task failed: ${status.exitstatus}`);
      }
      return;
    }
    await sleep(800);
  }
  throw new Error('Timed out while stopping the service before restore');
}

async function ensureStopped(resolved) {
  if (String(resolved.live.status || '').toLowerCase() === 'stopped') return;
  const stopTask = await powerAction(
    resolved.row.cluster_url,
    resolved.apiToken,
    resolved.live.node,
    resolved.live.type,
    resolved.live.vmid,
    'stop'
  );
  await waitForTask(resolved.row.cluster_url, resolved.apiToken, resolved.live.node, stopTask?.upid, 120000);
}

async function enforceResourceRetention(resolved) {
  const { row, settings, apiToken, live } = resolved;
  const now = Math.floor(Date.now() / 1000);

  const snapshots = (await listResourceSnapshots(row.cluster_url, apiToken, live.node, live.type, live.vmid))
    .filter((item) => item.name !== 'current')
    .sort((a, b) => snapshotCreatedUnix(b) - snapshotCreatedUnix(a));
  const snapshotCutoff = now - settings.snapshotRetentionDays * 86400;
  const snapshotsToDelete = snapshots.filter((item, index) => String(item.name || '').startsWith('portal-') && (snapshotCreatedUnix(item) < snapshotCutoff || index >= settings.maxSnapshots));
  for (const item of snapshotsToDelete) {
    try { await deleteResourceSnapshot(row.cluster_url, apiToken, live.node, live.type, live.vmid, item.name); } catch (err) { console.warn('Snapshot cleanup failed:', err.message); }
  }

  const backups = (await listResourceBackups(row.cluster_url, apiToken, live.node, settings.backupStorage, live.vmid))
    .sort((a, b) => backupCreatedUnix(b) - backupCreatedUnix(a));
  const backupCutoff = now - settings.backupRetentionDays * 86400;
  const backupsToDelete = backups.filter((item, index) => !item.protected && (backupCreatedUnix(item) < backupCutoff || index >= settings.maxBackups));
  for (const item of backupsToDelete) {
    try { await deleteResourceBackup(row.cluster_url, apiToken, live.node, settings.backupStorage, item.volid); } catch (err) { console.warn('Backup cleanup failed:', err.message); }
  }
}

async function getResourceBackupState(resourceId, userId = null) {
  const resolved = await resolvePortalResource(resourceId);
  const { row, settings, apiToken, live } = resolved;
  await enforceResourceRetention(resolved);
  const [snapshots, backups, schedule, snapshotCapability] = await Promise.all([
    listResourceSnapshots(row.cluster_url, apiToken, live.node, live.type, live.vmid),
    listResourceBackups(row.cluster_url, apiToken, live.node, settings.backupStorage, live.vmid),
    userId ? get('SELECT * FROM backup_schedules WHERE resource_id = ? AND user_id = ?', [resourceId, userId]) : null,
    getResourceSnapshotCapability(row.cluster_url, apiToken, live.node, live.type, live.vmid).catch((err) => ({ supported: false, reason: err.message || 'Snapshot capability could not be verified.', storages: [] }))
  ]);
  return {
    settings,
    resourceStatus: live.status || 'unknown',
    snapshotCapability,
    snapshots: snapshots.filter((item) => item.name !== 'current').map((item) => ({ ...item, portalManaged: String(item.name || '').startsWith('portal-') })),
    backups,
    schedule: schedule ? {
      id: schedule.id,
      enabled: !!schedule.enabled,
      scheduleType: schedule.schedule_type,
      time: `${String(schedule.hour).padStart(2, '0')}:${String(schedule.minute).padStart(2, '0')}`,
      weekday: schedule.weekday,
      monthday: schedule.monthday,
      lastRunAt: schedule.last_run_at || null
    } : null
  };
}

async function createSnapshot(resourceId, userId) {
  const resolved = await resolvePortalResource(resourceId);
  await enforceResourceRetention(resolved);
  const { row, settings, apiToken, live } = resolved;
  const capability = await getResourceSnapshotCapability(row.cluster_url, apiToken, live.node, live.type, live.vmid);
  if (!capability.supported) throw new Error(capability.reason || 'Snapshots are not supported for this service');
  const existing = (await listResourceSnapshots(row.cluster_url, apiToken, live.node, live.type, live.vmid))
    .filter((item) => item.name !== 'current');
  if (existing.length >= settings.maxSnapshots) throw new Error(`Snapshot limit reached (${settings.maxSnapshots})`);
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+$/, '').replace('T', '-');
  const name = `portal-${stamp}`.slice(0, 40);
  try {
    const result = await createResourceSnapshot(row.cluster_url, apiToken, live.node, live.type, live.vmid, name, `UPC snapshot by user ${userId}`);
    return { ...result, name };
  } catch (err) {
    if (/snapshot feature is not available/i.test(String(err?.message || ''))) {
      throw new Error('Snapshots are not supported on this storage. Create a backup instead.');
    }
    throw err;
  }
}

async function restoreSnapshot(resourceId, snapshotName) {
  const resolved = await resolvePortalResource(resourceId);
  const name = String(snapshotName || '').trim();
  if (!name || name === 'current') throw new Error('Snapshot not found');
  if (!/^portal-[A-Za-z0-9_-]{1,60}$/.test(name)) throw new Error('Only portal-created snapshots can be restored here');
  await ensureStopped(resolved);
  const snapshots = await listResourceSnapshots(resolved.row.cluster_url, resolved.apiToken, resolved.live.node, resolved.live.type, resolved.live.vmid);
  if (!snapshots.some((item) => String(item.name) === name)) throw new Error('Snapshot not found');
  return rollbackResourceSnapshot(resolved.row.cluster_url, resolved.apiToken, resolved.live.node, resolved.live.type, resolved.live.vmid, name);
}

async function runBackup(resourceId, userId) {
  const resolved = await resolvePortalResource(resourceId);
  await enforceResourceRetention(resolved);
  const { row, settings, apiToken, live } = resolved;
  const existing = await listResourceBackups(row.cluster_url, apiToken, live.node, settings.backupStorage, live.vmid);
  if (existing.length >= settings.maxBackups) {
    // The oldest backup is deleted before starting a new one so the configured
    // maximum remains a hard limit even while the new task is running.
    const oldest = [...existing].filter((item) => !item.protected).sort((a, b) => backupCreatedUnix(a) - backupCreatedUnix(b))[0];
    if (!oldest) throw new Error(`Backup limit reached (${settings.maxBackups})`);
    await deleteResourceBackup(row.cluster_url, apiToken, live.node, settings.backupStorage, oldest.volid);
  }
  return createResourceBackup(row.cluster_url, apiToken, live.node, live.vmid, settings.backupStorage, {
    mode: 'snapshot',
    compress: 'zstd',
    notes: `UPC backup by user ${userId}`
  });
}


async function removeSnapshot(resourceId, snapshotName) {
  const resolved = await resolvePortalResource(resourceId);
  const name = String(snapshotName || '').trim();
  if (!name || name === 'current') throw new Error('Snapshot not found');
  if (!/^portal-[A-Za-z0-9_-]{1,60}$/.test(name)) throw new Error('Only portal-created snapshots can be deleted here');
  return deleteResourceSnapshot(resolved.row.cluster_url, resolved.apiToken, resolved.live.node, resolved.live.type, resolved.live.vmid, name);
}

async function removeBackup(resourceId, volid) {
  const resolved = await resolvePortalResource(resourceId);
  const id = String(volid || '').trim();
  if (!id) throw new Error('Backup not found');
  const backups = await listResourceBackups(resolved.row.cluster_url, resolved.apiToken, resolved.live.node, resolved.settings.backupStorage, resolved.live.vmid);
  const backup = backups.find((item) => String(item.volid) === id);
  if (!backup) throw new Error('Backup not found');
  if (backup.protected) throw new Error('Protected backups cannot be deleted by portal users');
  return deleteResourceBackup(resolved.row.cluster_url, resolved.apiToken, resolved.live.node, resolved.settings.backupStorage, id);
}

async function restoreBackup(resourceId, volid) {
  const resolved = await resolvePortalResource(resourceId);
  const id = String(volid || '').trim();
  if (!id) throw new Error('Backup not found');
  await ensureStopped(resolved);
  const backups = await listResourceBackups(resolved.row.cluster_url, resolved.apiToken, resolved.live.node, resolved.settings.backupStorage, resolved.live.vmid);
  const backup = backups.find((item) => String(item.volid) === id);
  if (!backup) throw new Error('Backup not found');
  return restoreResourceBackup(resolved.row.cluster_url, resolved.apiToken, resolved.live.node, resolved.live.type, resolved.live.vmid, id);
}

function parseTime(value) {
  const match = String(value || '').match(/^(\d{1,2}):(\d{2})$/);
  if (!match) throw new Error('Backup time must use HH:MM');
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) throw new Error('Backup time is invalid');
  return { hour, minute };
}

async function saveSchedule(resourceId, userId, input = {}) {
  const resolved = await resolvePortalResource(resourceId);
  const type = String(input.scheduleType || 'daily').toLowerCase();
  if (!resolved.settings.allowedSchedules.includes(type)) throw new Error('This backup schedule is not allowed by the administrator');
  const { hour, minute } = parseTime(input.time || '03:00');
  const weekday = type === 'weekly' ? clampInt(input.weekday, 0, 6, 0) : null;
  const monthday = type === 'monthly' ? clampInt(input.monthday, 1, 28, 1) : null;
  await run(`
    INSERT INTO backup_schedules (resource_id, user_id, schedule_type, hour, minute, weekday, monthday, enabled, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1, CURRENT_TIMESTAMP)
    ON CONFLICT(resource_id, user_id) DO UPDATE SET
      schedule_type = excluded.schedule_type,
      hour = excluded.hour,
      minute = excluded.minute,
      weekday = excluded.weekday,
      monthday = excluded.monthday,
      enabled = 1,
      updated_at = CURRENT_TIMESTAMP
  `, [resourceId, userId, type, hour, minute, weekday, monthday]);
  return get('SELECT * FROM backup_schedules WHERE resource_id = ? AND user_id = ?', [resourceId, userId]);
}

async function deleteSchedule(resourceId, userId) {
  await run('DELETE FROM backup_schedules WHERE resource_id = ? AND user_id = ?', [resourceId, userId]);
}

function scheduleIsDue(schedule, now) {
  if (!schedule.enabled) return false;
  if (Number(schedule.hour) !== now.getHours() || Number(schedule.minute) !== now.getMinutes()) return false;
  if (schedule.schedule_type === 'weekly' && Number(schedule.weekday) !== now.getDay()) return false;
  if (schedule.schedule_type === 'monthly' && Number(schedule.monthday) !== now.getDate()) return false;
  if (schedule.last_run_at) {
    const last = new Date(String(schedule.last_run_at).replace(' ', 'T') + (String(schedule.last_run_at).includes('T') ? '' : 'Z'));
    if (Number.isFinite(last.getTime()) && Date.now() - last.getTime() < 50 * 60 * 1000) return false;
  }
  return true;
}

let schedulerStarted = false;
let schedulerBusy = false;
async function schedulerTick() {
  if (schedulerBusy) return;
  schedulerBusy = true;
  try {
    const now = new Date();
    const schedules = await all(`
      SELECT bs.* FROM backup_schedules bs
      JOIN resources r ON r.id = bs.resource_id
      JOIN proxmox_clusters pc ON pc.id = r.cluster_id
      WHERE bs.enabled = 1
        AND COALESCE(pc.allow_backups,0) = 1
        AND (
          r.user_id = bs.user_id
          OR (r.group_id IS NOT NULL AND r.group_id IN (SELECT ug.group_id FROM user_groups ug WHERE ug.user_id = bs.user_id))
        )
    `);
    for (const schedule of schedules) {
      if (!scheduleIsDue(schedule, now)) continue;
      try {
        await runBackup(schedule.resource_id, schedule.user_id);
        await run('UPDATE backup_schedules SET last_run_at = CURRENT_TIMESTAMP WHERE id = ?', [schedule.id]);
      } catch (err) {
        console.error(`Scheduled backup failed for resource ${schedule.resource_id}:`, err.message);
      }
    }

    // Cleanup once per hour near minute 17 to avoid doing expensive calls every minute.
    if (now.getMinutes() === 17) {
      const resources = await all(`
        SELECT r.id FROM resources r
        JOIN proxmox_clusters pc ON pc.id = r.cluster_id
        JOIN backup_cluster_settings bcs ON bcs.cluster_id = pc.id
        WHERE COALESCE(pc.allow_backups,0) = 1
      `);
      for (const item of resources) {
        try { await enforceResourceRetention(await resolvePortalResource(item.id)); } catch (err) { console.warn(`Backup retention cleanup failed for resource ${item.id}:`, err.message); }
      }
    }
  } finally {
    schedulerBusy = false;
  }
}

function startBackupScheduler() {
  if (schedulerStarted) return;
  schedulerStarted = true;
  setTimeout(() => schedulerTick().catch(() => {}), 15000);
  setInterval(() => schedulerTick().catch(() => {}), 60000).unref?.();
}

module.exports = {
  getClusterBackupSettings,
  listEnabledClusterSettings,
  saveClusterBackupSettings,
  getResourceBackupState,
  createSnapshot,
  restoreSnapshot,
  runBackup,
  removeSnapshot,
  removeBackup,
  restoreBackup,
  saveSchedule,
  deleteSchedule,
  enforceResourceRetention,
  resolvePortalResource,
  startBackupScheduler
};
