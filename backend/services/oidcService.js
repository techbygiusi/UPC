/**
 * 1.4.186: sign in with an OpenID Connect provider (made for Pocket ID, works with any
 * standard provider: Authorization Code flow with PKCE, ID token checked against the JWKS).
 *
 * Rules (decided by the owner):
 * - only existing portal accounts: linked by the provider's `sub`, the first time by the
 *   verified e-mail address or by linking in the account settings; no accounts are created
 * - the portal's own two-factor code is not asked (the provider uses passkeys)
 * - admins may use it too; the password login stays as fallback
 */
const crypto = require('crypto');
const { trimTrailingSlashes } = require('../utils/safeText');
const axios = require('axios');
const { get, run } = require('../config/database');
const { encrypt, decrypt } = require('./cryptoService');

const CONFIG_KEY = 'oidc_config';
const DISCOVERY_TTL = 10 * 60 * 1000;
const discoveryCache = new Map();
const jwksCache = new Map();

function httpError(message, statusCode = 400, code = '') {
  return Object.assign(new Error(message), { statusCode, code });
}

let schemaDone = false;
async function ensureSchema() {
  if (schemaDone) return;
  await run('ALTER TABLE users ADD COLUMN oidc_sub TEXT').catch(() => {});
  await run('ALTER TABLE users ADD COLUMN oidc_linked_at DATETIME').catch(() => {});
  await run('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_oidc_sub ON users (oidc_sub) WHERE oidc_sub IS NOT NULL').catch(() => {});
  schemaDone = true;
}

function cleanUrl(value) {
  // 1.4.188: the discovery address pasted as issuer is fine too
  let text = trimTrailingSlashes(String(value || '').trim());
  if (text.toLowerCase().endsWith('/.well-known/openid-configuration')) text = trimTrailingSlashes(text.slice(0, -'/.well-known/openid-configuration'.length));
  if (!text) return '';
  try {
    const url = new URL(text);
    if (!['https:', 'http:'].includes(url.protocol)) return '';
    return url.toString().replace(/\/+$/, '');
  } catch (_) { return ''; }
}

async function readStored() {
  const row = await get('SELECT value FROM settings WHERE key = ?', [CONFIG_KEY]).catch(() => null);
  try { return JSON.parse(row?.value || '{}') || {}; } catch (_) { return {}; }
}

/** Full config for the server (secret decrypted). */
async function getConfig() {
  const stored = await readStored();
  let clientSecret = '';
  try { clientSecret = stored.clientSecret ? decrypt(stored.clientSecret) : ''; } catch (_) { clientSecret = ''; }
  return {
    enabled: !!stored.enabled,
    issuer: cleanUrl(stored.issuer),
    clientId: String(stored.clientId || '').trim(),
    clientSecret,
    label: String(stored.label || '').trim() || 'Pocket ID',
    portalUrl: cleanUrl(stored.portalUrl),
    matchEmail: stored.matchEmail !== false,
    trustUnverified: !!stored.trustUnverified
  };
}

/** For the admin settings (never the secret). */
async function adminView() {
  const config = await getConfig();
  return {
    enabled: config.enabled, issuer: config.issuer, clientId: config.clientId, hasSecret: !!config.clientSecret,
    label: config.label, portalUrl: config.portalUrl, matchEmail: config.matchEmail, trustUnverified: config.trustUnverified,
    redirectUri: config.portalUrl ? `${config.portalUrl}/api/auth/oidc/callback` : ''
  };
}

async function saveConfig(input = {}) {
  const stored = await readStored();
  const next = {
    enabled: input.enabled === undefined ? !!stored.enabled : !!input.enabled,
    issuer: input.issuer === undefined ? stored.issuer || '' : cleanUrl(input.issuer),
    clientId: input.clientId === undefined ? stored.clientId || '' : String(input.clientId || '').trim().slice(0, 300),
    clientSecret: stored.clientSecret || '',
    label: input.label === undefined ? stored.label || '' : String(input.label || '').trim().slice(0, 60),
    portalUrl: input.portalUrl === undefined ? stored.portalUrl || '' : cleanUrl(input.portalUrl),
    matchEmail: input.matchEmail === undefined ? stored.matchEmail !== false : !!input.matchEmail,
    trustUnverified: input.trustUnverified === undefined ? !!stored.trustUnverified : !!input.trustUnverified
  };
  if (input.clientSecret !== undefined && String(input.clientSecret) !== '') next.clientSecret = encrypt(String(input.clientSecret).trim());
  if (input.clearSecret) next.clientSecret = '';
  if (next.enabled) {
    if (!next.issuer) throw httpError('The issuer URL (e.g. https://id.example.com) is required.');
    if (!next.clientId) throw httpError('The client ID is required.');
    if (!next.portalUrl) throw httpError('The portal address is required.');
  }
  await run(`INSERT INTO settings (key, value, created_at, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`, [CONFIG_KEY, JSON.stringify(next)]);
  discoveryCache.clear();
  jwksCache.clear();
  iconCache = { issuer: '', at: 0, icon: null };
  return adminView();
}

async function discover(issuer, { fresh = false } = {}) {
  const hit = discoveryCache.get(issuer);
  if (!fresh && hit && Date.now() - hit.at < DISCOVERY_TTL) return hit.doc;
  let response;
  try {
    response = await axios.get(`${issuer}/.well-known/openid-configuration`, { timeout: 8000 });
  } catch (err) {
    throw httpError(`The provider could not be reached (${err.response?.status || err.code || err.message}).`, 422);
  }
  const doc = response.data || {};
  if (!doc.authorization_endpoint || !doc.token_endpoint || !doc.jwks_uri) throw httpError('The provider did not return a valid OpenID configuration.', 422);
  if (doc.issuer && cleanUrl(doc.issuer) !== issuer) throw httpError(`The provider reports a different issuer (${doc.issuer}).`, 422);
  discoveryCache.set(issuer, { at: Date.now(), doc });
  return doc;
}

async function jwks(uri, { fresh = false } = {}) {
  const hit = jwksCache.get(uri);
  if (!fresh && hit && Date.now() - hit.at < DISCOVERY_TTL) return hit.keys;
  const response = await axios.get(uri, { timeout: 8000 });
  const keys = Array.isArray(response.data?.keys) ? response.data.keys : [];
  jwksCache.set(uri, { at: Date.now(), keys });
  return keys;
}

const b64url = (buffer) => Buffer.from(buffer).toString('base64url');

/** Builds the redirect to the provider; the returned `state` value goes into a signed cookie. */
async function buildAuthRequest(mode = 'login', userId = null) {
  const config = await getConfig();
  if (!config.enabled) throw httpError('Single sign-on is not enabled.', 404);
  const doc = await discover(config.issuer);
  const state = b64url(crypto.randomBytes(24));
  const nonce = b64url(crypto.randomBytes(24));
  const verifier = b64url(crypto.randomBytes(48));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  const url = new URL(doc.authorization_endpoint);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', `${config.portalUrl}/api/auth/oidc/callback`);
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', state);
  url.searchParams.set('nonce', nonce);
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return { url: url.toString(), cookie: { state, nonce, verifier, mode, userId: userId || null }, portalUrl: config.portalUrl };
}

function verifySignature(token, keys) {
  const [headerPart, payloadPart, signaturePart] = String(token || '').split('.');
  if (!headerPart || !payloadPart || !signaturePart) throw httpError('The ID token is malformed.', 422);
  const header = JSON.parse(Buffer.from(headerPart, 'base64url').toString('utf8'));
  const alg = String(header.alg || '');
  const candidates = keys.filter((key) => (!header.kid || key.kid === header.kid) && (!key.use || key.use === 'sig'));
  if (!candidates.length) throw httpError('No matching signing key was found at the provider.', 422);
  const data = Buffer.from(`${headerPart}.${payloadPart}`);
  const signature = Buffer.from(signaturePart, 'base64url');
  for (const jwk of candidates) {
    let key;
    try { key = crypto.createPublicKey({ key: jwk, format: 'jwk' }); } catch (_) { continue; }
    let ok = false;
    if (/^RS(256|384|512)$/.test(alg)) ok = crypto.verify(`sha${alg.slice(2)}`, data, key, signature);
    else if (/^PS(256|384|512)$/.test(alg)) ok = crypto.verify(`sha${alg.slice(2)}`, data, { key, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: crypto.constants.RSA_PSS_SALTLEN_DIGEST }, signature);
    else if (/^ES(256|384|512)$/.test(alg)) ok = crypto.verify(`sha${alg === 'ES512' ? '512' : alg.slice(2)}`, data, { key, dsaEncoding: 'ieee-p1363' }, signature);
    else if (alg === 'EdDSA') ok = crypto.verify(null, data, key, signature);
    else throw httpError(`Unsupported token algorithm ${alg}.`, 422);
    if (ok) return JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
  }
  throw httpError('The ID token signature is not valid.', 422);
}

/** Exchanges the code and checks the ID token. Returns { sub, email, emailVerified, name }. */
async function finishAuth(code, saved) {
  const config = await getConfig();
  if (!config.enabled) throw httpError('Single sign-on is not enabled.', 404);
  const doc = await discover(config.issuer);
  const body = new URLSearchParams({
    grant_type: 'authorization_code', code: String(code || ''),
    redirect_uri: `${config.portalUrl}/api/auth/oidc/callback`, client_id: config.clientId, code_verifier: saved.verifier
  });
  if (config.clientSecret) body.set('client_secret', config.clientSecret);
  let tokens;
  try {
    const response = await axios.post(doc.token_endpoint, body.toString(), { headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, timeout: 10000 });
    tokens = response.data || {};
  } catch (err) {
    const detail = err.response?.data?.error_description || err.response?.data?.error || err.response?.status || err.message;
    throw httpError(`The provider rejected the sign-in (${detail}).`, 422);
  }
  if (!tokens.id_token) throw httpError('The provider returned no ID token.', 422);
  let claims;
  try { claims = verifySignature(tokens.id_token, await jwks(doc.jwks_uri)); }
  catch (err) { claims = verifySignature(tokens.id_token, await jwks(doc.jwks_uri, { fresh: true })); } // key rotation
  const now = Math.floor(Date.now() / 1000);
  const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (cleanUrl(claims.iss) !== cleanUrl(doc.issuer || config.issuer)) throw httpError('The ID token comes from a different issuer.', 422);
  if (!audience.includes(config.clientId)) throw httpError('The ID token is not meant for this portal.', 422);
  if (Number(claims.exp || 0) < now - 60) throw httpError('The ID token has expired.', 422);
  if (claims.nbf !== undefined && Number(claims.nbf) > now + 60) throw httpError('The ID token is not valid yet.', 422);
  if (audience.length > 1 && claims.azp !== undefined && claims.azp !== config.clientId) throw httpError('The ID token is not meant for this portal.', 422);
  if (claims.nonce !== saved.nonce) throw httpError('The sign-in could not be verified (nonce).', 400);
  if (!claims.sub) throw httpError('The provider returned no user ID.', 422);
  return {
    sub: `${cleanUrl(claims.iss)}|${claims.sub}`,
    email: String(claims.email || '').trim().toLowerCase(),
    // 1.4.197: only an explicit "verified" counts; a missing claim is treated as unverified
    // (automatic linking by e-mail then needs the admin switch "Accept unverified e-mail addresses").
    emailVerified: claims.email_verified === true || claims.email_verified === 'true',
    name: String(claims.name || claims.preferred_username || '').trim()
  };
}

/**
 * The portal account for a provider identity (linking it on first use by e-mail).
 * 1.4.189: returns { user } or { reason } so the sign-in page can say what is missing.
 * Pocket ID marks e-mail addresses as unverified unless the admin turned that on there;
 * "trustUnverified" accepts them anyway (only sensible when users cannot change their e-mail).
 */
async function findUser(identity) {
  await ensureSchema();
  const config = await getConfig();
  const linked = await get('SELECT * FROM users WHERE oidc_sub = ?', [identity.sub]);
  if (linked) return { user: linked };
  if (!config.matchEmail) return { reason: 'not_linked' };
  if (!identity.email) return { reason: 'no_email' };
  const byEmail = await get('SELECT * FROM users WHERE LOWER(email) = ?', [identity.email]);
  if (!byEmail) return { reason: 'no_account' };
  if (!identity.emailVerified && !config.trustUnverified) return { reason: 'unverified_email' };
  if (byEmail.oidc_sub && byEmail.oidc_sub !== identity.sub) return { reason: 'linked_other' };
  await run('UPDATE users SET oidc_sub = ?, oidc_linked_at = CURRENT_TIMESTAMP WHERE id = ?', [identity.sub, byEmail.id]);
  return { user: { ...byEmail, oidc_sub: identity.sub } };
}

async function linkUser(userId, identity) {
  await ensureSchema();
  const other = await get('SELECT id FROM users WHERE oidc_sub = ? AND id != ?', [identity.sub, userId]);
  if (other) throw httpError('This identity is already linked to another portal account.', 409, 'taken');
  await run('UPDATE users SET oidc_sub = ?, oidc_linked_at = CURRENT_TIMESTAMP WHERE id = ?', [identity.sub, userId]);
}

async function unlinkUser(userId) {
  await ensureSchema();
  await run('UPDATE users SET oidc_sub = NULL, oidc_linked_at = NULL WHERE id = ?', [userId]);
}

async function linkState(userId) {
  await ensureSchema();
  const config = await getConfig();
  const row = await get('SELECT oidc_sub, oidc_linked_at FROM users WHERE id = ?', [userId]);
  return { enabled: config.enabled, label: config.label, linked: !!row?.oidc_sub, linkedAt: row?.oidc_linked_at || null };
}

async function testProvider(input = {}) {
  const stored = await getConfig();
  const issuer = cleanUrl(input.issuer) || stored.issuer;
  if (!issuer) throw httpError('The issuer URL is required.');
  const doc = await discover(issuer, { fresh: true });
  const keys = await jwks(doc.jwks_uri, { fresh: true });
  return { issuer: doc.issuer || issuer, keys: keys.length, pkce: (doc.code_challenge_methods_supported || ['S256']).includes('S256') };
}

/**
 * 1.5.7: the icon of the provider (its own favicon, e.g. the Pocket ID logo of the
 * configured instance) for the sign-in button and the settings. The portal never draws
 * a logo itself: it loads the icon the provider serves, keeps it in memory and serves
 * it from /api/auth/oidc/icon. Without an icon the UI shows the key symbol.
 * OIDC_PROVIDER_ICON=0 switches the lookup off.
 */
const ICON_TTL = 6 * 60 * 60 * 1000;
const ICON_MISS_TTL = 10 * 60 * 1000;
const ICON_MAX_BYTES = 256 * 1024;
const ICON_TYPES = /^image\/(png|jpeg|gif|webp|svg\+xml|x-icon|vnd\.microsoft\.icon)$/i;
let iconCache = { issuer: '', at: 0, icon: null };

async function fetchIcon(url) {
  const response = await axios.get(url, { timeout: 5000, responseType: 'arraybuffer', maxContentLength: ICON_MAX_BYTES, maxRedirects: 3, validateStatus: (status) => status === 200 });
  const type = String(response.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const buffer = Buffer.from(response.data || []);
  if (!ICON_TYPES.test(type) || !buffer.length || buffer.length > ICON_MAX_BYTES) return null;
  return { type, buffer };
}

async function lookupIcon(issuer) {
  const origin = new URL(issuer).origin;
  const candidates = [];
  try {
    // The start page names the icon (<link rel="icon" href="…">); the largest or the SVG is used first.
    const page = await axios.get(`${origin}/`, { timeout: 5000, responseType: 'text', maxContentLength: 512 * 1024, maxRedirects: 3 });
    const html = String(page.data || '');
    const links = [...html.matchAll(/<link\b[^>]*>/gi)].map((match) => match[0])
      .filter((tag) => /\brel=["']?[^"'>]*\b(icon|apple-touch-icon)\b/i.test(tag))
      .map((tag) => ({ href: (/\bhref=["']([^"']+)["']/i.exec(tag) || [])[1], svg: /svg/i.test(tag), apple: /apple-touch-icon/i.test(tag), size: Number((/\bsizes=["']?(\d+)/i.exec(tag) || [])[1] || 0) }))
      .filter((item) => item.href);
    links.sort((a, b) => (b.svg - a.svg) || (b.apple - a.apple) || (b.size - a.size));
    for (const item of links) {
      try { candidates.push(new URL(item.href, `${origin}/`).toString()); } catch (_) { /* ignore */ }
    }
  } catch (_) { /* no start page: try the default */ }
  candidates.push(`${origin}/favicon.ico`);
  for (const url of [...new Set(candidates)].slice(0, 5)) {
    if (new URL(url).origin !== origin) continue; // only icons of the provider itself
    try {
      const icon = await fetchIcon(url);
      if (icon) return icon;
    } catch (_) { /* next */ }
  }
  return null;
}

async function providerIcon() {
  if (process.env.OIDC_PROVIDER_ICON === '0') return null;
  const config = await getConfig();
  if (!config.issuer) return null;
  const fresh = iconCache.issuer === config.issuer && Date.now() - iconCache.at < (iconCache.icon ? ICON_TTL : ICON_MISS_TTL);
  if (fresh) return iconCache.icon;
  let icon = null;
  try { icon = await lookupIcon(config.issuer); } catch (_) { icon = null; }
  iconCache = { issuer: config.issuer, at: Date.now(), icon };
  return icon;
}

module.exports = {
  ensureSchema, getConfig, adminView, saveConfig, buildAuthRequest, finishAuth, findUser, linkUser, unlinkUser, linkState, testProvider,
  verifySignature, providerIcon,
  lookupIcon
};
