// 1.5.49: how the portal is used, chosen in the setup and changeable by an administrator.
// 'shared'   = share servers, containers, VMs and apps with friends (users, groups, self-service).
// 'personal' = only for the owner: the user and group parts are hidden in the interface.
// Installations without the setting (set up before 1.5.49) count as 'shared'. Hiding is only
// a view: no user, group or assignment is deleted, switching back shows everything again.
const { get, run } = require('../config/database');

const MODES = ['shared', 'personal'];

function normalizePortalMode(value) {
  return MODES.includes(value) ? value : 'shared';
}

async function getPortalMode() {
  const row = await get('SELECT value FROM settings WHERE key = ?', ['portal_mode']).catch(() => null);
  return normalizePortalMode(row?.value);
}

async function setPortalMode(mode) {
  const next = normalizePortalMode(mode);
  await run('INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)', ['portal_mode', next]);
  return next;
}

module.exports = { MODES, normalizePortalMode, getPortalMode, setPortalMode };
