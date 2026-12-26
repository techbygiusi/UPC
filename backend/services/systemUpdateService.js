/**
 * 1.5.113: System update. Compares the running UPC version with the releases on GitHub and hands
 * an update or a rollback to the updater container (service "updater" in docker-compose.yml).
 * The portal never touches Docker itself: it only writes data/updater/request.json, the updater
 * reads it, does the work and reports in data/updater/status.json and update.log.
 */
const fs = require('fs');
const path = require('path');
const axios = require('axios');
const { AppError } = require('../middleware/errorHandler');

const REPO = /^[\w.-]+\/[\w.-]+$/.test(String(process.env.UPC_UPDATE_REPO || '')) ? process.env.UPC_UPDATE_REPO : 'techbygiusi/UPC';
const DIR = path.join(path.resolve(path.dirname(process.env.DB_PATH || './data/hosting.db')), 'updater');
const CACHE_MS = 30 * 60 * 1000;
const HEARTBEAT_MS = 30 * 1000;
const VERSION = /^\d+\.\d+\.\d+$/;
// 1.5.137: release lines. A release whose notes carry <!-- upc-line: N --> belongs to line N (no mark = line 1).
// A newer line wins over any version of an older line. UPC_UPDATE_LINES=false compares plain version numbers only.
const LINE_MARK = /<!--\s*upc-line:\s*(\d{1,3})\s*-->/i;

let cache = { at: 0, releases: [], error: '' };

const enabled = () => !['0', 'false', 'off', 'no'].includes(String(process.env.SYSTEM_UPDATES || '1').trim().toLowerCase());
const fail = (message, status = 400) => new AppError(message, status);

function compare(a, b) {
  const x = String(a).split('.').map(Number); const y = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i += 1) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); }
  return 0;
}

const linesOn = () => !['0', 'false', 'off', 'no'].includes(String(process.env.UPC_UPDATE_LINES || '1').trim().toLowerCase());

// release lines first, then the version number; both sides are { version, line }
function compareRelease(a, b) {
  if (linesOn() && (a.line || 1) !== (b.line || 1)) return (a.line || 1) - (b.line || 1);
  return compare(a.version, b.version);
}

// The line of the running version is the line of its release on GitHub. A version that is no longer
// on GitHub belongs to line 1.
function installedRelease(current, list) {
  const own = list.find((release) => release.version === current);
  return { version: current, line: own ? own.line : 1 };
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; }
}

function updaterStatus() {
  const status = readJson(path.join(DIR, 'status.json'));
  if (!status) return { present: false };
  const age = Date.now() - Date.parse(status.heartbeat || 0);
  return { ...status, present: Number.isFinite(age) && age < HEARTBEAT_MS, versions: Array.isArray(status.versions) ? status.versions : [] };
}

async function releases(force = false) {
  if (!force && cache.at && Date.now() - cache.at < CACHE_MS) return cache;
  // 1.5.140: an edition never gets the public UPC releases from GitHub, they would replace it with
  // plain UPC. It brings its own source (edition hook updates.releases()) or offers nothing.
  const edition = require('../editions').loadEdition();
  if (edition.id !== require('../editions').CORE) {
    const own = edition.module?.updates?.releases;
    if (typeof own !== 'function') {
      cache = { at: Date.now(), releases: [], error: 'Updates for this edition come from its own update server.' };
      return cache;
    }
    try {
      const list = (await own()) || [];
      cache = { at: Date.now(), releases: list.filter((release) => VERSION.test(String(release.version || ''))).sort((a, b) => compareRelease(b, a)), error: '' };
    } catch (err) {
      // 1.5.141: the edition may name the reason (missing key, bad signature, feed not set)
      cache = { at: Date.now(), releases: [], error: err?.editionMessage || 'The update server of this edition could not be reached.' };
    }
    return cache;
  }
  try {
    const response = await axios.get(`https://api.github.com/repos/${REPO}/releases?per_page=20`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'UPC-portal' }, timeout: 15000
    });
    const list = (Array.isArray(response.data) ? response.data : [])
      .filter((release) => !release.draft && !release.prerelease)
      .map((release) => {
        const version = String(release.tag_name || '').replace(/^v/i, '');
        const assets = (release.assets || []).map((asset) => asset.name);
        const body = String(release.body || '');
        const mark = body.match(LINE_MARK);
        return {
          version,
          name: String(release.name || `UPC ${version}`).slice(0, 120),
          publishedAt: release.published_at || null,
          line: mark ? Math.max(1, Number(mark[1])) : 1,
          notes: body.replace(LINE_MARK, '').trim().slice(0, 6000),
          url: String(release.html_url || ''),
          installable: assets.includes(`upc-${version}.tar.gz`) && assets.includes(`upc-${version}.tar.gz.sha256`)
        };
      })
      .filter((release) => VERSION.test(release.version))
      .sort((a, b) => compareRelease(b, a));
    cache = { at: Date.now(), releases: list, error: '' };
  } catch (err) {
    const status = err.response?.status;
    cache = { at: Date.now(), releases: cache.releases, error: status === 403 ? 'GitHub limits the requests right now. Try again later.' : 'GitHub could not be reached.' };
  }
  return cache;
}

async function overview({ force = false } = {}) {
  if (!enabled()) return { enabled: false };
  const updater = updaterStatus();
  const { releases: list, error, at } = await releases(force);
  const current = VERSION.test(String(updater.current || '')) ? updater.current : '';
  const latest = list.find((release) => release.installable) || list[0] || null;
  const installed = current ? installedRelease(current, list) : null;
  const newer = installed ? list.filter((release) => compareRelease(release, installed) > 0) : [];
  let log = '';
  try { log = fs.readFileSync(path.join(DIR, 'update.log'), 'utf8').split('\n').slice(-200).join('\n'); } catch (_) { log = ''; }
  return {
    enabled: true,
    repo: require('../editions').editionId() === 'upc' ? REPO : '',
    edition: require('../editions').editionId(), // 1.5.140
    checkedAt: at ? new Date(at).toISOString() : null,
    error,
    current,
    latest: latest ? latest.version : '',
    updateAvailable: !!(installed && latest && compareRelease(latest, installed) > 0),
    // 1.5.137: the update starts a new release line (the numbers begin again)
    lineRestart: !!(installed && latest && linesOn() && (latest.line || 1) > installed.line),
    newer,
    updater: {
      present: !!updater.present,
      state: updater.state || '',
      // 1.5.115: a request is written but the updater has not picked it up yet
      pending: fs.existsSync(path.join(DIR, 'request.json')),
      action: updater.action || '',
      target: updater.target || '',
      step: updater.step || '',
      message: updater.message || '',
      startedAt: updater.startedAt || null,
      finishedAt: updater.finishedAt || null,
      version: updater.updaterVersion || '',
      keep: Number(updater.keep || 5),
      dbBackups: Number(updater.dbBackups || 0)
    },
    // versions kept on this server for a rollback (newest first), without the running one
    versions: (updater.versions || []).filter((item) => VERSION.test(String(item.version)) && item.version !== current),
    log
  };
}

function writeRequest(action, version, user) {
  if (!enabled()) throw fail('System updates are switched off (SYSTEM_UPDATES=0).', 403);
  if (!VERSION.test(String(version || ''))) throw fail('Choose a version.');
  const updater = updaterStatus();
  if (!updater.present) throw fail('The updater is not running. Start it with "docker compose up -d updater" in the UPC folder.', 409);
  if (updater.state === 'working' || fs.existsSync(path.join(DIR, 'request.json'))) throw fail('An update is already running.', 409);
  fs.mkdirSync(DIR, { recursive: true });
  const tmp = path.join(DIR, `.request-${process.pid}.json`);
  fs.writeFileSync(tmp, JSON.stringify({ action, version, by: String(user?.email || ''), at: new Date().toISOString() }), { mode: 0o644 });
  fs.renameSync(tmp, path.join(DIR, 'request.json'));
}

async function startUpdate(version, user) {
  const { releases: list } = await releases(false);
  const release = list.find((item) => item.version === version);
  if (!release) throw fail(require('../editions').editionId() === 'upc' ? 'This version is not a release on GitHub.' : 'This version is not offered by the update server of this edition.');
  if (!release.installable) throw fail('This release has no installable archive (upc-X.Y.Z.tar.gz with .sha256).');
  const current = updaterStatus().current;
  if (current && compareRelease(release, installedRelease(current, list)) <= 0) throw fail('Choose a newer version. Older versions are installed with "Return to this version".');
  writeRequest('update', version, user);
}

function startRollback(version, user) {
  const kept = (updaterStatus().versions || []).some((item) => item.version === version);
  if (!kept) throw fail('This version is not kept on this server.');
  writeRequest('rollback', version, user);
}

module.exports = { overview, startUpdate, startRollback, enabled, compare, updaterStatus }; // 1.5.157: updaterStatus for the host status tiles
