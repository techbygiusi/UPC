'use strict';

/*
 * 1.5.158: who is using the portal right now ("Share with friends" and editions that always share).
 *
 * Every open portal tab reports the page it shows (POST /api/presence) when the page changes and once a
 * minute while it is visible, together with the seconds since the last click or key press in it.
 * The portal keeps this only in memory: nothing is written to the database, a restart starts empty.
 * A tab that stops reporting leaves the list after STALE_MS; closing the tab removes it right away.
 *
 * Administrators read it under Admin › Overview (tile "Active now") and Admin › Users,
 * Orion with the switch "Read user activity" (GET /api/hermes/activity).
 * PRESENCE=0 switches it off: no reports are accepted and the admin view says so.
 * "Only for me" has no other users: nothing is recorded there.
 */
const { all } = require('../config/database');
const { getPortalMode } = require('./portalModeService');
const { describeDevice } = require('../utils/deviceInfo');

const STALE_MS = 150 * 1000; // a visible tab reports every 60 s
const IDLE_MS = 5 * 60 * 1000; // no click or key press for 5 minutes = idle
const MAX_ENTRIES = 5000;
const MAX_PER_SESSION = 12;
const LAST_ACTION_MINUTES = 30;

const entries = new Map(); // `${sid}:${tab}` -> entry

function switchedOn() {
  return String(process.env.PRESENCE ?? '1').trim() !== '0';
}

async function available() {
  if (!switchedOn()) return false;
  return (await getPortalMode().catch(() => 'shared')) === 'shared';
}

const TAB_RE = /^[a-z0-9-]{1,40}$/;

/** Turns the reported address into a known place. Free text from the browser is never stored. */
function placeOf(path, search) {
  const p = String(path || '').slice(0, 200);
  let tab = '';
  try { tab = new URLSearchParams(String(search || '').slice(0, 300)).get('tab') || ''; } catch (_) { tab = ''; }
  tab = TAB_RE.test(tab) ? tab : '';
  let m;
  if (p === '/dashboard' || p === '/dashboard/') {
    let service = '';
    try { service = new URLSearchParams(String(search || '').slice(0, 300)).get('service') || ''; } catch (_) { service = ''; }
    return { view: 'user', tab: tab || 'dashboard', resourceId: /^\d{1,9}$/.test(service) ? Number(service) : null };
  }
  if (p === '/admin' || p === '/admin/') return { view: 'admin', tab: tab || 'overview', resourceId: null };
  if ((m = /^\/console\/(\d{1,9})\/?$/.exec(p))) return { view: 'console', tab: '', resourceId: Number(m[1]) };
  if ((m = /^\/console\/ext-(\d{1,9})\/?$/.exec(p))) return { view: 'console', tab: '', resourceId: null, externalId: Number(m[1]) };
  if ((m = /^\/(admin\/)?servers\/(\d{1,9})\/files\/?$/.exec(p))) return { view: 'files', tab: '', resourceId: Number(m[2]) };
  if ((m = /^\/apps\/(\d{1,9})\/files\/?$/.exec(p))) return { view: 'appfiles', tab: '', resourceId: null, deploymentId: Number(m[1]) };
  if (p === '/board' || p.startsWith('/board/')) return { view: 'board', tab: '', resourceId: null };
  return { view: 'other', tab: '', resourceId: null };
}

function prune(now = Date.now()) {
  for (const [key, entry] of entries) {
    if (now - entry.seenAt > STALE_MS) entries.delete(key);
  }
}

/**
 * One report of a tab. body: { tab, path, search, idleSeconds, leave }.
 * Returns false when the portal does not record activity.
 */
async function report(req, body = {}) {
  if (!(await available())) return false;
  const tabId = String(body.tab || '');
  if (!/^[a-zA-Z0-9]{8,32}$/.test(tabId) || !req.user?.id || !req.user?.sid) return true;
  const sid = require('crypto').createHash('sha256').update(String(req.user.sid)).digest('hex').slice(0, 24);
  const key = `${sid}:${tabId}`;
  if (body.leave === true) { entries.delete(key); return true; }
  const now = Date.now();
  if (entries.size >= MAX_ENTRIES) prune(now);
  if (!entries.has(key)) {
    if (entries.size >= MAX_ENTRIES) return true;
    let own = 0;
    for (const entryKey of entries.keys()) if (entryKey.startsWith(`${sid}:`)) own += 1;
    if (own >= MAX_PER_SESSION) return true;
  }
  const place = placeOf(body.path, body.search);
  const idle = Math.min(Math.max(Math.round(Number(body.idleSeconds) || 0), 0), 7 * 86400) * 1000;
  const previous = entries.get(key);
  const samePlace = previous && previous.place.view === place.view && previous.place.tab === place.tab
    && previous.place.resourceId === place.resourceId && previous.place.externalId === place.externalId && previous.place.deploymentId === place.deploymentId;
  entries.set(key, {
    userId: Number(req.user.id),
    sid,
    place,
    enteredAt: samePlace ? previous.enteredAt : now,
    seenAt: now,
    activeAt: now - idle,
    device: describeDevice(req.headers?.['user-agent'] || ''),
    adminContext: !!req.user.adminModeOf
  });
  return true;
}

/** Removes every tab of a user (account deleted). */
function forgetUser(userId) {
  for (const [key, entry] of entries) if (entry.userId === Number(userId)) entries.delete(key);
}

const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

/**
 * What administrators see: { enabled, reason, activeCount, idleCount, users: [...], lastSeen: { userId: iso } }.
 * Users are sorted active first, then by their last click.
 */
async function snapshot({ withLastSeen = true } = {}) {
  if (!switchedOn()) return { enabled: false, reason: 'off', activeCount: 0, idleCount: 0, users: [], lastSeen: {} };
  if (!(await available())) return { enabled: false, reason: 'personal', activeCount: 0, idleCount: 0, users: [], lastSeen: {} };
  const now = Date.now();
  prune(now);
  const byUser = new Map();
  for (const entry of entries.values()) {
    if (!byUser.has(entry.userId)) byUser.set(entry.userId, []);
    byUser.get(entry.userId).push(entry);
  }
  const ids = [...byUser.keys()];
  const placeholders = ids.map(() => '?').join(',');
  const users = ids.length ? await all(`SELECT id, name, email, role, admin_of_user_id FROM users WHERE id IN (${placeholders})`, ids).catch(() => []) : [];
  const userOf = new Map(users.map((row) => [Number(row.id), row]));
  const resourceIds = [...new Set([...entries.values()].map((entry) => entry.place.resourceId).filter((id) => Number.isInteger(id)))];
  const resources = resourceIds.length
    ? await all(`SELECT id, name FROM resources WHERE id IN (${resourceIds.map(() => '?').join(',')})`, resourceIds).catch(() => [])
    : [];
  const resourceName = new Map(resources.map((row) => [Number(row.id), row.name || '']));
  const externalIds = [...new Set([...entries.values()].map((entry) => entry.place.externalId).filter((id) => Number.isInteger(id)))];
  const externals = externalIds.length
    ? await all(`SELECT id, name FROM external_servers WHERE id IN (${externalIds.map(() => '?').join(',')})`, externalIds).catch(() => [])
    : [];
  const externalName = new Map(externals.map((row) => [Number(row.id), row.name || '']));
  const actions = ids.length ? await all(`SELECT user_id, action, target, created_at FROM audit_log
    WHERE user_id IN (${placeholders}) AND created_at >= datetime('now', ?) ORDER BY id DESC LIMIT 500`, [...ids, `-${LAST_ACTION_MINUTES} minutes`]).catch(() => []) : [];
  const lastAction = new Map();
  actions.forEach((row) => { if (!lastAction.has(Number(row.user_id))) lastAction.set(Number(row.user_id), row); });

  const list = [];
  byUser.forEach((tabs, userId) => {
    const row = userOf.get(userId);
    if (!row) return;
    const sorted = [...tabs].sort((a, b) => b.activeAt - a.activeAt);
    const main = sorted[0];
    const active = now - main.activeAt <= IDLE_MS;
    const place = (entry) => ({
      view: entry.place.view,
      tab: entry.place.tab,
      resourceId: entry.place.resourceId ?? null,
      resourceName: Number.isInteger(entry.place.resourceId) ? (resourceName.get(entry.place.resourceId) || '') : Number.isInteger(entry.place.externalId) ? (externalName.get(entry.place.externalId) || '') : ''
    });
    const action = lastAction.get(userId);
    list.push({
      id: userId,
      name: row.name || row.email || `User ${userId}`,
      email: row.email || '',
      role: row.role === 'admin' ? 'admin' : 'user',
      adminMode: !!row.admin_of_user_id,
      active,
      place: place(main),
      since: iso(main.enteredAt),
      lastInputAt: iso(main.activeAt),
      tabs: sorted.length,
      devices: [...new Set(sorted.map((entry) => entry.device).filter(Boolean))].slice(0, 3),
      otherPlaces: sorted.slice(1, 4).map(place),
      lastAction: action ? { action: String(action.action || ''), target: String(action.target || '').slice(0, 120), at: action.created_at } : null
    });
  });
  list.sort((a, b) => (Number(b.active) - Number(a.active)) || String(b.lastInputAt).localeCompare(String(a.lastInputAt)));

  let lastSeen = {};
  if (withLastSeen) {
    const rows = await all('SELECT user_id, MAX(last_seen_ms) AS seen FROM user_sessions GROUP BY user_id').catch(() => []);
    lastSeen = Object.fromEntries(rows.filter((item) => item.seen).map((item) => [String(item.user_id), iso(Number(item.seen))]));
  }
  return {
    enabled: true,
    reason: '',
    idleMinutes: IDLE_MS / 60000,
    activeCount: list.filter((item) => item.active).length,
    idleCount: list.filter((item) => !item.active).length,
    users: list,
    lastSeen
  };
}

module.exports = { report, snapshot, forgetUser, placeOf, switchedOn, available, IDLE_MS, STALE_MS };
