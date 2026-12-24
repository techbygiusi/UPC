'use strict';

/**
 * 1.5.140 (from the Hosting Portal): device name for the login alert mail and "Signed-in devices".
 *
 * Chrome on Android tablets (and phones with "Desktop site") sends a desktop
 * user agent ("X11; Linux x86_64") without the word Android, so the portal
 * named those devices "Linux". The client hint header Sec-CH-UA-Platform still
 * names the real platform. When it disagrees with the user agent, the hint is
 * appended as " Platform/<name>" to the stored user agent. Devices whose user
 * agent already matches keep the exact same string, so known devices stay known.
 */

const PLATFORMS = { android: 'Android', ios: 'iOS', windows: 'Windows', macos: 'macOS', linux: 'Linux', 'chrome os': 'ChromeOS', chromeos: 'ChromeOS' };

function osFromUserAgent(ua) {
  const text = String(ua || '');
  const hinted = /Platform\/(Android|iOS|Windows|macOS|Linux|ChromeOS)\b/.exec(text);
  if (hinted) return hinted[1];
  if (/Windows/.test(text)) return 'Windows';
  if (/iPhone|iPad|iPod/.test(text)) return 'iOS';
  // Android before Linux: Android user agents always contain "Linux" as well.
  if (/Android/.test(text)) return 'Android';
  if (/CrOS/.test(text)) return 'ChromeOS';
  if (/Mac OS X|Macintosh/.test(text)) return 'macOS';
  if (/Linux|X11/.test(text)) return 'Linux';
  return '';
}

function platformHint(req) {
  const raw = String(req?.headers?.['sec-ch-ua-platform'] || '').replace(/"/g, '').trim().toLowerCase();
  return PLATFORMS[raw] || '';
}

/** User agent as stored for a session (header plus platform hint when needed). */
function sessionUserAgent(req) {
  const ua = String(req?.headers?.['user-agent'] || '');
  const hint = platformHint(req);
  if (hint && hint !== osFromUserAgent(ua)) return `${ua.slice(0, 270)} Platform/${hint}`;
  return ua.slice(0, 300);
}

function describeDevice(userAgent) {
  const ua = String(userAgent || '');
  const browser = /Edg(A|iOS)?\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /SamsungBrowser\//.test(ua) ? 'Samsung Internet' : /Firefox\/|FxiOS\//.test(ua) ? 'Firefox' : /Chrome\/|CriOS\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return [browser, osFromUserAgent(ua)].filter(Boolean).join(' · ');
}

module.exports = { describeDevice, sessionUserAgent, osFromUserAgent };
