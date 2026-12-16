const { get, run, all } = require('../config/database');

async function desiredUsersForResource(resourceId) {
  const resource = await get('SELECT id, user_id, group_id FROM resources WHERE id = ?', [resourceId]);
  if (!resource) return [];

  const desired = new Map();
  if (resource.user_id) desired.set(String(resource.user_id), { userId: Number(resource.user_id), source: 'direct' });

  if (resource.group_id) {
    const members = await all('SELECT user_id FROM user_groups WHERE group_id = ?', [resource.group_id]);
    for (const row of members) desired.set(String(row.user_id), { userId: Number(row.user_id), source: 'group' });
  }

  // Explicit Self-service invitations use the existing "direct" grant source
  // for access timestamps. Role/permissions remain authoritative in resource_shares.
  const shares = await all(`SELECT rs.user_id FROM resource_shares rs JOIN users u ON u.id = rs.user_id WHERE rs.resource_id = ? AND u.role = 'user'`, [resourceId]);
  for (const row of shares) {
    if (!desired.has(String(row.user_id))) desired.set(String(row.user_id), { userId: Number(row.user_id), source: 'direct' });
  }

  return [...desired.values()];
}

async function syncResourceAccessGrants(resourceId, { reset = false, assignedAt = null } = {}) {
  const desired = await desiredUsersForResource(resourceId);
  const desiredIds = new Set(desired.map((item) => String(item.userId)));

  if (reset) {
    await run('DELETE FROM backup_schedules WHERE resource_id = ?', [resourceId]);
    await run('DELETE FROM resource_access_grants WHERE resource_id = ?', [resourceId]);
  } else {
    const existing = await all('SELECT user_id FROM resource_access_grants WHERE resource_id = ?', [resourceId]);
    for (const row of existing) {
      if (!desiredIds.has(String(row.user_id))) {
        await run('DELETE FROM backup_schedules WHERE resource_id = ? AND user_id = ?', [resourceId, row.user_id]);
        await run('DELETE FROM resource_access_grants WHERE resource_id = ? AND user_id = ?', [resourceId, row.user_id]);
      }
    }
  }

  for (const item of desired) {
    await run(
      `INSERT OR IGNORE INTO resource_access_grants (resource_id, user_id, source, assigned_at)
       VALUES (?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))`,
      [resourceId, item.userId, item.source, assignedAt]
    );
    await run(
      'UPDATE resource_access_grants SET source = ? WHERE resource_id = ? AND user_id = ?',
      [item.source, resourceId, item.userId]
    );
  }
}

async function syncGroupResourceAccessGrants(groupId) {
  const resources = await all('SELECT id FROM resources WHERE group_id = ?', [groupId]);
  for (const resource of resources) {
    await syncResourceAccessGrants(resource.id);
  }
}

function portalDateToMillis(value) {
  const raw = String(value || '').trim();
  if (!raw) return 0;
  const normalized = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw) ? raw : `${raw.replace(' ', 'T')}Z`;
  const millis = Date.parse(normalized);
  return Number.isFinite(millis) ? millis : 0;
}

async function getResourceAccessStart(resourceId, userId, resourceCreatedAt = '') {
  let grant = await get(
    'SELECT assigned_at FROM resource_access_grants WHERE resource_id = ? AND user_id = ?',
    [resourceId, userId]
  );

  if (!grant) {
    await syncResourceAccessGrants(resourceId);
    grant = await get(
      'SELECT assigned_at FROM resource_access_grants WHERE resource_id = ? AND user_id = ?',
      [resourceId, userId]
    );
  }

  const share = !grant ? await get(
    'SELECT created_at AS assigned_at FROM resource_shares WHERE resource_id = ? AND user_id = ?',
    [resourceId, userId]
  ) : null;
  const safeAssignedAt = grant?.assigned_at || share?.assigned_at || new Date().toISOString();
  const assignedMillis = portalDateToMillis(safeAssignedAt);

  return {
    assignedAt: safeAssignedAt,
    startUnix: assignedMillis > 0 ? Math.floor(assignedMillis / 1000) : 0
  };
}

module.exports = {
  syncResourceAccessGrants,
  syncGroupResourceAccessGrants,
  getResourceAccessStart
};
