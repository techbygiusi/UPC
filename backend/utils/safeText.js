/**
 * Small string helpers without backtracking regular expressions.
 * Used for values from requests (URLs, headers, e-mail addresses), so a long
 * crafted value cannot keep the event loop busy (ReDoS).
 */

// "https://host///" -> "https://host"
function trimTrailingSlashes(value) {
  const text = String(value ?? '');
  let end = text.length;
  while (end > 0 && text.charCodeAt(end - 1) === 47) end -= 1;
  return text.slice(0, end);
}

// Removes every leading and trailing occurrence of one character.
function trimChar(value, char) {
  const text = String(value ?? '');
  let start = 0;
  let end = text.length;
  while (start < end && text[start] === char) start += 1;
  while (end > start && text[end - 1] === char) end -= 1;
  return text.slice(start, end);
}

// Token from an "Authorization: Bearer <token>" header, '' when there is none.
function bearerToken(header) {
  const text = String(header ?? '');
  if (text.length < 8 || text.slice(0, 6).toLowerCase() !== 'bearer' || !/\s/.test(text[6])) return '';
  return text.slice(7).trim();
}

// Same rule as /^[^\s@]+@[^\s@]+\.[^\s@]+$/: one @, no whitespace, a dot inside the domain.
function looksLikeEmail(value) {
  const text = String(value ?? '');
  if (!text || /\s/.test(text)) return false;
  const at = text.indexOf('@');
  if (at <= 0 || at !== text.lastIndexOf('@')) return false;
  const domain = text.slice(at + 1);
  return domain.length >= 3 && domain.slice(1, -1).includes('.');
}

module.exports = { trimTrailingSlashes, trimChar, bearerToken, looksLikeEmail };
