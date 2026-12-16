/**
 * 1.4.197: addresses that users typed in (credential URL) are only turned into a
 * link when they are plain http(s). Anything else ("javascript:", "data:" …)
 * would run in the portal of whoever clicks it, so it is shown as text instead.
 */
export function safeHttpUrl(value) {
  const raw = String(value || '').trim();
  if (!raw || /[\u0000-\u001f\u007f\s]/.test(raw)) return '';
  let candidate = raw;
  if (!/^https?:\/\//i.test(candidate)) {
    if (/^[a-z][a-z0-9+.-]*:(?!\d{1,5}(?:[/?#]|$))/i.test(candidate)) return '';
    candidate = `https://${candidate.replace(/^\/+/, '')}`;
  }
  try {
    const parsed = new URL(candidate);
    return ['http:', 'https:'].includes(parsed.protocol) && parsed.hostname ? candidate : '';
  } catch (_) {
    return '';
  }
}
