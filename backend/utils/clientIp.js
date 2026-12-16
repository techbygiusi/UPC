/**
 * 1.4.197: one place that decides which address counts as "the client".
 *
 * Behind Cloudflare (tunnel or proxy) every visitor reaches the portal from an
 * edge address, so the real one is taken from CF-Connecting-IP. That header is
 * only trustworthy when the portal can be reached through Cloudflare alone:
 * anyone who reaches the portal port directly can send it himself and would get
 * a fresh rate limit / lockout counter with every value.
 *
 * TRUSTED_IP_HEADER=cf-connecting-ip  (default, as before)
 * TRUSTED_IP_HEADER=none              (portal is not behind Cloudflare: use the proxy chain only)
 * TRUSTED_IP_HEADER=x-real-ip         (another reverse proxy that sets this header itself)
 */
const net = require('net');

const HEADER = String(process.env.TRUSTED_IP_HEADER ?? 'cf-connecting-ip').trim().toLowerCase();
const USE_HEADER = HEADER && !['none', 'off', 'false', '0'].includes(HEADER);

function clientIp(req) {
  if (USE_HEADER) {
    const value = String(req?.headers?.[HEADER] || '').split(',')[0].trim();
    // Only a well-formed address is accepted, never free text.
    if (value && net.isIP(value)) return value;
  }
  return String(req?.ip || req?.socket?.remoteAddress || '').slice(0, 64);
}

module.exports = { clientIp };
