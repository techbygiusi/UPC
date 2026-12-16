/**
 * App Store logos.
 *
 * Logos are always stored locally (as a data URL in app_store_apps.icon) and
 * served by the portal itself, so they keep working regardless of hotlink
 * protection, offline project sites or changed URLs. Remote images are only
 * downloaded on explicit administrator/Hermes input and through an SSRF-safe
 * fetcher: public HTTP(S) only, standard ports, every DNS answer (including
 * those used for the actual connection) must be a public address, bounded
 * size, bounded redirects and image content verified by magic bytes.
 */
const axios = require('axios');
const dns = require('dns');
const net = require('net');
const http = require('http');
const https = require('https');
const crypto = require('crypto');

const MAX_LOGO_BYTES = 512 * 1024;
const MAX_HTML_BYTES = 1024 * 1024;
const MAX_REDIRECTS = 4;
const USER_AGENT = 'UPC-AppStore-LogoFetcher/1.0 (+https://github.com/techbygiusi/UPC)';
const IMAGE_TYPES = {
  'image/png': 'image/png',
  'image/jpeg': 'image/jpeg',
  'image/jpg': 'image/jpeg',
  'image/webp': 'image/webp',
  'image/gif': 'image/gif',
  'image/svg+xml': 'image/svg+xml',
  'image/x-icon': 'image/x-icon',
  'image/vnd.microsoft.icon': 'image/x-icon',
  'image/ico': 'image/x-icon'
};
const DATA_URL = /^data:(image\/(?:png|jpeg|webp|gif|svg\+xml|x-icon));base64,([A-Za-z0-9+/=]+)$/;

function privateIpv4(ip) {
  const [a, b, c] = ip.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 0 && c === 2) || (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) ||
    (a === 203 && b === 0 && c === 113) || a >= 224;
}

function privateIp(address) {
  const value = String(address || '').toLowerCase();
  const family = net.isIP(value);
  if (family === 4) return privateIpv4(value);
  if (family !== 6) return true;
  const mapped = value.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return privateIpv4(mapped[1]);
  return value === '::' || value === '::1' || value.startsWith('fc') || value.startsWith('fd') || /^fe[89ab]/.test(value) ||
    value.startsWith('ff') || value.startsWith('2001:db8') || value.startsWith('64:ff9b');
}

// Used for the real socket connection, so a DNS answer cannot change to a
// private address between validation and connect (DNS rebinding).
function safeLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true, verbatim: true }, (error, addresses) => {
    if (error) return callback(error);
    const list = Array.isArray(addresses) ? addresses : [{ address: addresses, family: options?.family || 4 }];
    if (!list.length || list.some((entry) => privateIp(entry.address))) {
      return callback(Object.assign(new Error('Private or local addresses are not allowed'), { code: 'EPRIVATEADDR' }));
    }
    if (options?.all) return callback(null, list);
    return callback(null, list[0].address, list[0].family);
  });
}

const httpAgent = new http.Agent({ lookup: safeLookup, keepAlive: false });
const httpsAgent = new https.Agent({ lookup: safeLookup, keepAlive: false });

function assertPublicUrl(value) {
  let parsed;
  try { parsed = new URL(String(value || '').trim()); }
  catch (_) { throw new Error('The logo address is not a valid URL'); }
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Logos can only be loaded from http(s) addresses');
  if (parsed.username || parsed.password) throw new Error('URLs containing credentials are not allowed');
  const port = parsed.port ? Number(parsed.port) : (parsed.protocol === 'https:' ? 443 : 80);
  if (![80, 443].includes(port)) throw new Error('Logos can only be loaded from standard HTTP/HTTPS ports');
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host === 'localhost' || /\.(?:localhost|local|internal|lan|home|test|invalid)$/.test(host)) throw new Error('Private or local addresses are not allowed');
  if (net.isIP(host.replace(/^\[|\]$/g, '')) && privateIp(host.replace(/^\[|\]$/g, ''))) throw new Error('Private or local addresses are not allowed');
  return parsed;
}

async function request(url, { accept, maxBytes, responseType }) {
  let current = assertPublicUrl(url);
  for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
    const response = await axios.get(current.toString(), {
      headers: { 'User-Agent': USER_AGENT, Accept: accept },
      timeout: 12000,
      maxRedirects: 0,
      maxContentLength: maxBytes,
      maxBodyLength: maxBytes,
      responseType,
      proxy: false,
      httpAgent,
      httpsAgent,
      validateStatus: (status) => status >= 200 && status < 400
    });
    if (response.status >= 300) {
      const location = response.headers?.location;
      if (!location || redirect >= MAX_REDIRECTS) throw new Error('The logo address redirected too many times');
      current = assertPublicUrl(new URL(location, current).toString());
      continue;
    }
    return { url: current.toString(), data: response.data, contentType: String(response.headers?.['content-type'] || '').split(';')[0].trim().toLowerCase() };
  }
  throw new Error('The logo could not be loaded');
}

function sniffImageType(buffer, declared) {
  if (buffer.length >= 8 && buffer.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length >= 6 && /^GIF8[79]a$/.test(buffer.slice(0, 6).toString('ascii'))) return 'image/gif';
  if (buffer.length >= 12 && buffer.slice(0, 4).toString('ascii') === 'RIFF' && buffer.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  if (buffer.length >= 4 && buffer[0] === 0 && buffer[1] === 0 && buffer[2] === 1 && buffer[3] === 0) return 'image/x-icon';
  const head = buffer.slice(0, 1024).toString('utf8').replace(/^﻿/, '').trimStart().toLowerCase();
  if ((head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg')) || (head.startsWith('<!--') && head.includes('<svg'))) &&
      (!declared || declared === 'image/svg+xml' || declared === 'text/xml' || declared === 'application/xml' || declared === 'text/plain' || declared === 'application/octet-stream')) {
    return 'image/svg+xml';
  }
  return null;
}

function toDataUrl(buffer, type) {
  return `data:${type};base64,${buffer.toString('base64')}`;
}

async function fetchLogo(url) {
  const response = await request(url, {
    accept: 'image/svg+xml,image/png,image/webp,image/*;q=0.8,*/*;q=0.1',
    maxBytes: MAX_LOGO_BYTES,
    responseType: 'arraybuffer'
  });
  const buffer = Buffer.from(response.data || []);
  if (!buffer.length) throw new Error('The logo file is empty');
  if (buffer.length > MAX_LOGO_BYTES) throw new Error('The logo file is larger than 512 KB');
  const type = sniffImageType(buffer, response.contentType);
  if (!type) throw new Error(`The address does not point to a supported image (${response.contentType || 'unknown type'})`);
  return { dataUrl: toDataUrl(buffer, type), sourceUrl: response.url, type, bytes: buffer.length };
}

function attr(tag, name) {
  const match = new RegExp(`${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return match ? (match[1] ?? match[2] ?? match[3] ?? '').trim() : '';
}

function iconCandidates(html, baseUrl) {
  const candidates = [];
  const push = (href, score) => {
    if (!href || /^data:/i.test(href)) return;
    try { candidates.push({ url: new URL(href.replace(/&amp;/g, '&'), baseUrl).toString(), score }); } catch (_) { /* ignore */ }
  };
  for (const [tag] of String(html || '').matchAll(/<link\b[^>]*>/gi)) {
    const rel = attr(tag, 'rel').toLowerCase();
    if (!/\b(icon|apple-touch-icon|apple-touch-icon-precomposed|mask-icon)\b/.test(rel)) continue;
    if (rel.includes('mask-icon')) continue; // monochrome silhouettes
    const href = attr(tag, 'href');
    const type = attr(tag, 'type').toLowerCase();
    const sizes = attr(tag, 'sizes').toLowerCase();
    const size = sizes === 'any' ? 512 : Math.max(0, ...sizes.split(/\s+/).map((item) => Number(item.split('x')[0]) || 0));
    let score = size || 32;
    if (type.includes('svg') || /\.svg(\?|$)/i.test(href)) score = Math.max(score, 400);
    if (rel.includes('apple-touch-icon')) score = Math.max(score, 180);
    push(href, score);
  }
  for (const [tag] of String(html || '').matchAll(/<meta\b[^>]*>/gi)) {
    const key = (attr(tag, 'property') || attr(tag, 'name')).toLowerCase();
    if (key === 'msapplication-tileimage') push(attr(tag, 'content'), 120);
  }
  try { candidates.push({ url: new URL('/apple-touch-icon.png', baseUrl).toString(), score: 20 }); } catch (_) { /* ignore */ }
  try { candidates.push({ url: new URL('/favicon.ico', baseUrl).toString(), score: 10 }); } catch (_) { /* ignore */ }
  const seen = new Set();
  return candidates.sort((a, b) => b.score - a.score).filter((item) => (seen.has(item.url) ? false : seen.add(item.url)));
}

/**
 * Find the project logo for a website. GitHub/GitLab repository URLs use the
 * owner's (organisation) avatar; other sites use their declared icons.
 */
async function discoverLogo(websiteUrl) {
  const parsed = assertPublicUrl(websiteUrl);
  const host = parsed.hostname.toLowerCase();
  const errors = [];
  if (host === 'github.com' || host === 'www.github.com') {
    const owner = parsed.pathname.split('/').filter(Boolean)[0];
    if (owner && /^[A-Za-z0-9-]{1,39}$/.test(owner)) {
      try { return await fetchLogo(`https://github.com/${owner}.png?size=256`); }
      catch (error) { errors.push(error.message); }
    }
  }
  let page;
  try {
    page = await request(parsed.toString(), { accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1', maxBytes: MAX_HTML_BYTES, responseType: 'text' });
  } catch (error) {
    throw new Error(`The website could not be loaded: ${error.message}`);
  }
  for (const candidate of iconCandidates(page.data, page.url).slice(0, 6)) {
    try { return await fetchLogo(candidate.url); }
    catch (error) { errors.push(`${candidate.url}: ${error.message}`); }
  }
  throw new Error(`No usable logo was found on the website${errors.length ? ` (${errors.slice(0, 2).join('; ')})` : ''}`);
}

function parseDataUrl(value) {
  const match = DATA_URL.exec(String(value || '').trim());
  if (!match) return null;
  const buffer = Buffer.from(match[2], 'base64');
  if (!buffer.length || buffer.length > MAX_LOGO_BYTES) return null;
  const type = sniffImageType(buffer, match[1]);
  if (!type) return null;
  return { type, buffer };
}

function logoHash(value) {
  return value ? crypto.createHash('sha1').update(String(value)).digest('hex').slice(0, 12) : '';
}

module.exports = { fetchLogo, discoverLogo, parseDataUrl, logoHash, MAX_LOGO_BYTES };
