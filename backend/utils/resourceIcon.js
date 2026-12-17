// 1.5.120: own icon per server (resources.custom_icon).
// Stored either as "builtin:<key>" (an icon of the portal) or as the text of an uploaded SVG.
// The portal only ever shows an uploaded SVG as a CSS mask (an image, never inline markup),
// so it takes the colour of the theme and cannot run code. It is checked here anyway.
const { AppError } = require('../middleware/errorHandler');
const { HTTP_STATUS } = require('../config/constants');

const MAX_SVG_BYTES = 48 * 1024;
const FORBIDDEN = /<script|<foreignObject|<iframe|<object|<embed|<!ENTITY|<!DOCTYPE|javascript:|\son[a-z]+\s*=|(?:xlink:)?href\s*=\s*["']\s*(?!#)|@import/i;

function normalizeResourceIcon(value) {
  if (value === null || value === undefined) return null;
  const text = String(value).trim();
  if (!text) return null;
  if (text.startsWith('builtin:')) {
    if (!/^builtin:[a-z0-9-]{1,40}$/.test(text)) throw new AppError('Unknown icon', HTTP_STATUS.BAD_REQUEST);
    return text;
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_SVG_BYTES) throw new AppError('The SVG is too large (max. 48 KB)', HTTP_STATUS.BAD_REQUEST);
  const body = text.replace(/^<\?xml[^>]*\?>\s*/i, '').replace(/^(<!--[\s\S]*?-->\s*)+/, '');
  if (!/^<svg[\s>]/i.test(body) || !/<\/svg>\s*$/i.test(body)) throw new AppError('Only SVG files are allowed', HTTP_STATUS.BAD_REQUEST);
  if (FORBIDDEN.test(body)) throw new AppError('The SVG contains scripts, links or embedded content', HTTP_STATUS.BAD_REQUEST);
  return body;
}

module.exports = { normalizeResourceIcon, MAX_SVG_BYTES };
