function cleanOrigin(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol)) return '';
    return `${url.protocol}//${url.host}`.replace(/\/+$/, '');
  } catch (_) {
    return '';
  }
}

function configuredUrls(value) {
  return String(value || '')
    .split(',')
    .map(item => cleanOrigin(item))
    .filter(Boolean);
}

function firstConfiguredUrl(value) {
  return configuredUrls(value)[0] || '';
}

/** Portal address as the request presents it (Origin, Referer, forwarded host). */
function requestOrigin(req) {
  const origin = cleanOrigin(req?.headers?.origin);
  if (origin) return origin;

  const referer = cleanOrigin(req?.headers?.referer);
  if (referer) return referer;

  const forwardedHost = String(req?.headers?.['x-forwarded-host'] || '').split(',')[0].trim();
  const host = forwardedHost || String(req?.headers?.host || '').trim();
  if (host && /^[A-Za-z0-9.\-:[\]]+$/.test(host)) {
    const forwardedProto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim();
    const proto = forwardedProto === 'https' || (!forwardedProto && req?.secure) ? 'https' : 'http';
    return `${proto}://${host}`.replace(/\/+$/, '');
  }
  return '';
}

/**
 * Portal address for links in a request an authenticated user started
 * (invitations, share mails, OIDC redirects): configuration first, then the
 * address the user is using right now.
 */
function getPublicFrontendUrl(req) {
  const configuredFrontend = firstConfiguredUrl(process.env.FRONTEND_URL);
  if (configuredFrontend) return configuredFrontend;

  const configuredOrigin = firstConfiguredUrl(process.env.FRONTEND_ORIGIN);
  if (configuredOrigin) return configuredOrigin;

  return requestOrigin(req) || 'http://localhost:3000';
}

/* ------------------------------------------------------------------------
 * 1.4.197: learned portal address.
 *
 * Without FRONTEND_URL the address used to come from the request headers. For
 * mails that anyone can trigger without signing in (password reset) that is
 * dangerous: a forged Origin/Host header would put a foreign address into the
 * link, and the reset token would be delivered to it when the user clicks.
 * The portal therefore remembers the address an administrator really uses
 * (setting "portal_public_url") and uses that one for such mails.
 */
const SETTING_KEY = 'portal_public_url';
let learnedUrl = '';
let learnedLoaded = false;

function db() { return require('../config/database'); }

async function loadLearnedPortalUrl() {
  try {
    const row = await db().get('SELECT value FROM settings WHERE key = ?', [SETTING_KEY]);
    learnedUrl = cleanOrigin(row?.value);
  } catch (_) { /* table not ready yet */ }
  learnedLoaded = true;
  return learnedUrl;
}

/** Called for requests of a signed-in administrator only. */
async function rememberPortalUrl(req) {
  try {
    if (!learnedLoaded) await loadLearnedPortalUrl();
    const current = requestOrigin(req);
    if (!current || current === learnedUrl) return;
    // An https address is never replaced by an http one (admin working over the LAN address).
    if (learnedUrl.startsWith('https://') && !current.startsWith('https://')) return;
    learnedUrl = current;
    await db().run('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)', [SETTING_KEY, current]);
  } catch (_) { /* best effort */ }
}

/** Portal address for links in mails that an anonymous request can trigger. */
function getTrustedPortalUrl(req) {
  const configured = firstConfiguredUrl(process.env.FRONTEND_URL) || firstConfiguredUrl(process.env.FRONTEND_ORIGIN);
  if (configured) return configured;
  if (learnedUrl) return learnedUrl;
  // Nothing known yet (no administrator signed in since 1.4.197): as before.
  return requestOrigin(req) || 'http://localhost:3000';
}

/** All addresses the portal is known under (CORS and WebSocket origin checks). */
function knownPortalOrigins() {
  return [...new Set([
    ...configuredUrls(process.env.FRONTEND_URL),
    ...configuredUrls(process.env.FRONTEND_ORIGIN),
    learnedUrl
  ].filter(Boolean))];
}

function hostnameOf(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  try { return new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `http://${raw}`).hostname.toLowerCase(); } catch (_) { return ''; }
}

/**
 * True when `origin` (an Origin header) belongs to this portal: same host name
 * as the request (Host / X-Forwarded-Host; the port is ignored because nginx
 * passes the host without it) or one of the known portal addresses.
 */
function isOwnOrigin(origin, req) {
  const host = hostnameOf(origin);
  if (!host) return false;
  const candidates = [
    hostnameOf(req?.headers?.host),
    ...String(req?.headers?.['x-forwarded-host'] || '').split(',').map((item) => hostnameOf(item)),
    ...knownPortalOrigins().map((item) => hostnameOf(item))
  ].filter(Boolean);
  return candidates.includes(host);
}

module.exports = {
  getPublicFrontendUrl,
  getTrustedPortalUrl,
  rememberPortalUrl,
  loadLearnedPortalUrl,
  knownPortalOrigins,
  isOwnOrigin
};
