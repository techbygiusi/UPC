const fs = require('fs');
const path = require('path');
const { get } = require('../config/database');

const dataDir = path.resolve(process.env.DB_PATH ? path.dirname(process.env.DB_PATH) : path.join(__dirname, '..', 'data'));
const drainPath = path.join(dataDir, 'system-update-drain.json');

function safeJsonRead(filePath, fallback = null) {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); }
  catch (_) { return fallback; }
}

function writeJsonAtomic(filePath, payload) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(temporaryPath, JSON.stringify(payload, null, 2), { mode: 0o600 });
  fs.renameSync(temporaryPath, filePath);
}

function getDrainState() {
  const state = safeJsonRead(drainPath, null);
  return state && state.active ? state : null;
}

// 1.5.50: the built-in updater is gone, so nothing drains any more. A drain file left over from
// an update with an older version must not block installations forever.
function isSystemUpdateDraining() {
  return false;
}

function beginSystemUpdateDrain({ updateId, type, request }) {
  const state = {
    active: true,
    updateId: String(updateId || ''),
    type: String(type || ''),
    phase: 'waiting',
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    activity: { provisioningJobs: 0, total: 0 },
    request
  };
  writeJsonAtomic(drainPath, state);
  return state;
}

function updateSystemUpdateDrain(patch = {}) {
  const current = getDrainState();
  if (!current) return null;
  const next = { ...current, ...patch, active: true, updatedAt: new Date().toISOString() };
  writeJsonAtomic(drainPath, next);
  return next;
}

function clearSystemUpdateDrain() {
  try { fs.unlinkSync(drainPath); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

async function activeOperations() {
  const provisioning = await get("SELECT COUNT(*) AS count FROM provisioning_jobs WHERE status = 'running'");
  let appInstalls = 0;
  try { appInstalls = Number(require('./appStoreService').activeInstallCount?.() || 0); } catch (_) { /* startup/cycle */ }
  const activity = {
    provisioningJobs: Number(provisioning?.count || 0),
    appInstalls
  };
  activity.total = activity.provisioningJobs + activity.appInstalls;
  return activity;
}

function updateDrainError() {
  const error = new Error('A system update is waiting for running installations to finish. This change is saved and will continue after the update.');
  error.code = 'SYSTEM_UPDATE_DRAIN';
  return error;
}

function assertSystemUpdateMutationAllowed() {
  if (isSystemUpdateDraining()) throw updateDrainError();
}

module.exports = {
  getDrainState,
  isSystemUpdateDraining,
  beginSystemUpdateDrain,
  updateSystemUpdateDrain,
  clearSystemUpdateDrain,
  activeOperations,
  assertSystemUpdateMutationAllowed,
  updateDrainError
};
