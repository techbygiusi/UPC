/**
 * Bilingual HTML e-mail templates.
 * 1.5.50: design kit "UPC" (one dark look, neon green on near black, square
 * shapes, capitals for headings and labels). Every template still accepts theme: 'light' |
 * 'dark' for compatibility; both give the same dark mail. Mail clients do not load the
 * portal fonts, so the font stacks fall back to system fonts of the same kind.
 */

// 1.5.50: the self-hosting edition names itself and links to the own portal address
// (FRONTEND_URL or the learned address), not to a fixed host name.
// an edition can bring its own name; BRAND_NAME in .env still wins
const BRAND_NAME = process.env.BRAND_NAME || (() => { try { return require('../editions').loadEdition().module?.brandName || ''; } catch (_) { return ''; } })() || 'UPC';
function portalAddress() {
  try {
    const { getTrustedPortalUrl } = require('../utils/publicUrl');
    return `${getTrustedPortalUrl(null).replace(/\/+$/, '')}/`;
  } catch (_) {
    return 'http://localhost:3000/';
  }
}
const ACCENT = '#c5ff3a';

const FONT_SANS = "'IBM Plex Sans',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const FONT_DISPLAY = "'Chakra Petch','Arial Narrow','Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const FONT_MONO = "'JetBrains Mono',Consolas,'SFMono-Regular',Menlo,monospace";

// theme-fest: the Neon kit of the mails (same values as the tokens in selfhosted.css). Other themes swap
// every value for the portal theme's own (mailTheme.js, mailTokens.json).
const KIT = {
  body: '#070909',
  shell: '#141819',
  card: '#0d1011',
  cardAlt: '#070909',
  field: '#090c0d',
  line: '#222a2c',
  lineStrong: '#56676a',
  heading: '#f0f5ee',
  text: '#c3cdc9',
  muted: '#8b9895',
  border: '#222a2c',
  accent: ACCENT,
  accentSoft: 'rgba(197,255,58,0.10)',
  accentStrong: ACCENT,
  buttonText: '#060806',
  success: 'rgb(197,255,58)', // 1.5.130: the Neon green written differently, so other themes can give OK its own colour
  warning: '#ffe500',
  danger: '#ff2d95',
  info: '#46e0ff',
  shadow: 'none'
};
const THEMES = { light: KIT, dark: KIT };

// 1.5.127: the theme param of the templates stays for compatibility; the look comes from the portal theme.
// 1.5.141: when every account has its own theme (edition), the mail stays in the kit with a marker and
// emailService.sendEmail gives it the theme of the recipient (mailForRecipient). Since 1.5.152 for every mail.
const RECIPIENT_MARK = '<!--upc-mail-theme:recipient-->';
function themedMail(html) {
  // 1.5.152: accounts in "Share with friends" may have their own theme too, so every mail gets the marker;
  // without a single known recipient mailForRecipient uses the portal theme as before.
  return `${RECIPIENT_MARK}${html}`;
}

/** html with the marker: the theme ({ id, custom }) of the recipient, else the portal theme. */
function mailForRecipient(html, theme) {
  if (typeof html !== 'string' || !html.startsWith(RECIPIENT_MARK)) return html;
  const plain = html.slice(RECIPIENT_MARK.length);
  try {
    const { getMailTheme } = require('./themeService');
    const { applyMailTheme } = require('./mailTheme');
    return applyMailTheme(plain, theme || getMailTheme(), KIT, { sans: FONT_SANS, display: FONT_DISPLAY, mono: FONT_MONO });
  } catch (_) {
    return plain;
  }
}

function normalizeLanguage(language) {
  return String(language || '').toLowerCase() === 'de' ? 'de' : 'en';
}

function normalizeTheme(theme) {
  return String(theme || '').toLowerCase() === 'dark' ? 'dark' : 'light';
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function formatDateTime(value, language = 'en') {
  const lang = normalizeLanguage(language);
  try {
    const formatted = new Date(value).toLocaleString(lang === 'de' ? 'de-DE' : 'en-GB', {
      weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', timeZone: process.env.TZ || 'Europe/Berlin'
    });
    return lang === 'de' ? `${formatted} Uhr` : formatted;
  } catch (_) {
    return String(value);
  }
}

/**
 * 1.5.149: logo above the card. UPC: "UPC." with the line ULTIMATE PRIVATE CLOUD. An edition or BRAND_NAME with
 * its own name (for example "Acme Cloud Portal") shows that name instead, first word strong, the rest muted.
 */
function brandLogo(p) {
  if (BRAND_NAME === 'UPC') {
    return `<div style="font-family:${FONT_DISPLAY};font-size:22px;line-height:22px;font-weight:700;letter-spacing:.06em;color:${p.heading};text-transform:uppercase;">UPC<span style="color:${p.accent};">.</span></div>
      <div style="margin-top:4px;font-family:${FONT_MONO};font-size:10px;line-height:14px;letter-spacing:.24em;color:${p.muted};text-transform:uppercase;">ULTIMATE PRIVATE CLOUD</div>`;
  }
  const [first, ...rest] = String(BRAND_NAME).split(' ');
  return `<div style="font-family:${FONT_DISPLAY};font-size:22px;line-height:26px;font-weight:700;color:${p.heading};">${escapeHtml(first)}${rest.length ? ` <span style="font-family:${FONT_MONO};font-size:14px;font-weight:400;color:${p.muted};">${escapeHtml(rest.join(' '))}</span>` : ''}</div>`;
}

/**
 * 1.5.50: near black page, a 600px card with a 1px line and the kit's corner bracket (neon top
 * left), type logo UPC. with the mono line ULTIMATE PRIVATE CLOUD, square status mark, mono label,
 * display heading in capitals, text and a square neon button. Footer below the card.
 */
function baseLayout({ language = 'en', theme = 'light', preheader = '', title, eyebrow, bodyHtml, footerNote = '' }) {
  const lang = normalizeLanguage(language);
  const p = THEMES[normalizeTheme(theme)];
  const home = portalAddress();
  const homeLabel = escapeHtml(home.replace(/^https?:\/\//i, '').replace(/\/$/, ''));
  const footer = lang === 'de'
    ? `Automatisch versendet von deinem Portal <a href="${escapeHtml(home)}" style="color:${p.accent};text-decoration:none;">${homeLabel}</a>`
    : `Sent automatically by your portal <a href="${escapeHtml(home)}" style="color:${p.accent};text-decoration:none;">${homeLabel}</a>`;
  // status marker from statusPill(): becomes the square symbol above the title
  let status = null;
  const body = String(bodyHtml || '').replace(/<div[^>]{0,400}>\s{0,40}<!--HP_STATUS\|([^|]{0,40})\|([^|]{0,40})\|([^>]{0,300}?)-->\s{0,40}<\/div>|<!--HP_STATUS\|([^|]{0,40})\|([^|]{0,40})\|([^>]{0,300}?)-->/, (...m) => {
    status = { color: m[1] || m[4], symbol: m[2] || m[5], label: m[3] || m[6] };
    return '';
  });
  const showEyebrow = eyebrow && eyebrow !== BRAND_NAME;
  const symbol = status
    ? `<tr><td align="left" style="padding:28px 0 0;"><table role="presentation" cellpadding="0" cellspacing="0"><tr><td align="center" valign="middle" width="40" height="40" style="width:40px;height:40px;border-radius:0;border:1px solid ${status.color};background:${p.field};color:${status.color};font-family:${FONT_MONO};font-size:18px;font-weight:700;line-height:40px;text-align:center;">${status.symbol}</td></tr></table></td></tr>`
    : '';
  const kicker = status?.label || (showEyebrow ? eyebrow : '');
  const bracket = (color, side) => `<div style="width:12px;height:12px;font-size:0;line-height:0;border-${side}:2px solid ${color};border-left:${side === 'top' ? '2px solid ' + color : '0'};border-right:${side === 'bottom' ? '2px solid ' + color : '0'};${side === 'bottom' ? 'margin-left:auto;' : ''}">&nbsp;</div>`;

  // 1.5.127: colours, fonts and corners of the portal theme (Neon: unchanged)
  return themedMail(`<!DOCTYPE html>
<html lang="${lang}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:${p.body};font-family:${FONT_SANS};color:${p.text};-webkit-text-size-adjust:100%;">
<span style="display:none!important;visibility:hidden;opacity:0;height:0;width:0;overflow:hidden;">${escapeHtml(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${p.body};"><tr><td align="center" style="padding:32px 12px 40px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;">
    <tr><td style="padding:0 0 18px;">
      ${brandLogo(p)}
    </td></tr>
    <tr><td style="background:${p.card};border:1px solid ${p.line};padding:0;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        <tr><td style="padding:0;line-height:0;font-size:0;">${bracket(p.accent, 'top')}</td></tr>
        <tr><td style="padding:0 32px 30px;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            ${symbol}
            <tr><td align="left" style="padding:${status ? '16px' : '22px'} 0 0;">
              ${kicker ? `<div style="margin:0 0 8px;font-family:${FONT_MONO};font-size:11px;font-weight:600;letter-spacing:.14em;text-transform:uppercase;color:${status ? status.color : p.muted};">${escapeHtml(kicker)}</div>` : ''}
              <h1 style="margin:0;font-family:${FONT_DISPLAY};font-size:26px;line-height:1.2;font-weight:700;letter-spacing:.03em;text-transform:uppercase;color:${p.heading};">${escapeHtml(title)}</h1>
            </td></tr>
            <tr><td align="left" style="padding:18px 0 0;text-align:left;">${body}</td></tr>
          </table>
        </td></tr>
        <tr><td align="right" style="padding:0;line-height:0;font-size:0;">${bracket(p.lineStrong, 'bottom')}</td></tr>
      </table>
    </td></tr>
    <tr><td align="left" style="padding:18px 2px 0;font-family:${FONT_MONO};font-size:11px;line-height:1.8;letter-spacing:.04em;color:${p.muted};">${footer}${footerNote ? `<br>${escapeHtml(footerNote)}` : ''}</td></tr>
  </table>
</td></tr></table>
</body></html>`);
}

function button(href, label, theme = 'light') {
  const p = THEMES[normalizeTheme(theme)];
  return `<table role="presentation" align="left" cellpadding="0" cellspacing="0" style="margin:22px 0 4px;"><tr><td align="center" style="background:${p.accent};border:1px solid ${p.accent};"><a href="${escapeHtml(href)}" target="_blank" style="display:inline-block;padding:12px 24px;font-family:${FONT_DISPLAY};font-size:14px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:${p.buttonText};text-decoration:none;">${escapeHtml(label)}&nbsp;&rsaquo;</a></td></tr></table><div style="clear:both;line-height:0;font-size:0;">&nbsp;</div>`;
}
/** Details as a key/value list: mono labels on the left, values on the right, thin lines. */
function infoTable(rows, theme = 'light') {
  const p = THEMES[normalizeTheme(theme)];
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0 6px;border-top:1px solid ${p.line};">${rows.join('')}</table>`;
}
function infoRow(label, value, theme = 'light') {
  const p = THEMES[normalizeTheme(theme)];
  // 1.4.177: web addresses are links (e.g. the portal in the invitation)
  const text = String(value ?? '');
  const shown = /^https?:\/\//i.test(text)
    ? `<a href="${escapeHtml(text)}" target="_blank" style="color:${p.accent};text-decoration:none;">${escapeHtml(text.replace(/^https?:\/\//i, '').replace(/\/$/, ''))}</a>`
    : escapeHtml(text);
  return `<tr><td valign="top" style="padding:10px 12px 10px 0;border-bottom:1px solid ${p.line};font-family:${FONT_MONO};font-size:11px;line-height:20px;letter-spacing:.14em;text-transform:uppercase;color:${p.muted};white-space:nowrap;">${escapeHtml(label)}</td><td valign="top" align="right" style="padding:10px 0;border-bottom:1px solid ${p.line};font-family:${FONT_MONO};font-size:13px;line-height:20px;color:${p.heading};text-align:right;word-break:break-word;">${shown}</td></tr>`;
}
function paragraph(html, theme = 'light') {
  const p = THEMES[normalizeTheme(theme)];
  return `<p style="margin:0 0 12px;font-family:${FONT_SANS};font-size:15px;line-height:1.65;color:${p.text};text-align:left;">${html}</p>`;
}
/** 1.4.176: no pill any more; marks the mail status, drawn by baseLayout as the square symbol. */
function statusPill(text, color) {
  const label = String(text || '');
  const symbol = /OFFLINE|ERROR|FEHLER|DOWN|KRIT|CRIT/i.test(label) ? '!' : /ONLINE|OK|ERFOLG|SUCCESS/i.test(label) ? '&#10003;' : 'i';
  return `<!--HP_STATUS|${color}|${symbol}|${escapeHtml(label)}-->`;
}
function hello(name, lang) { return lang === 'de' ? `Hallo ${escapeHtml(name || '')},` : `Hello ${escapeHtml(name || '')},`; }

function passwordResetTemplate({ name, resetLink, language = 'en', theme = 'light' }) {
  const lang = normalizeLanguage(language); const de = lang === 'de';
  const subject = de ? `${BRAND_NAME}: Passwort zurücksetzen` : `${BRAND_NAME}: Reset your password`;
  const title = de ? 'Passwort zurücksetzen' : 'Reset your password';
  const html = baseLayout({ language: lang, theme, preheader: de ? 'Der Link ist 1 Stunde gültig.' : 'The link is valid for 1 hour.', title, eyebrow: BRAND_NAME, bodyHtml: `
    ${paragraph(hello(name, lang), theme)}
    ${paragraph(de ? 'Für dein Konto wurde das Zurücksetzen des Passworts angefordert. Klicke auf den Button, um ein neues Passwort festzulegen.' : 'A password reset was requested for your account. Use the button below to set a new password.', theme)}
    ${button(resetLink, de ? 'Neues Passwort festlegen' : 'Set new password', theme)}
    ${paragraph(de ? 'Der Link ist <strong>1 Stunde</strong> gültig. Falls du die Anfrage nicht gestellt hast, kannst du diese E-Mail ignorieren.' : 'The link is valid for <strong>1 hour</strong>. If you did not request this, you can ignore this email.', theme)}
    <p style="margin:14px 0 0;font-size:12px;line-height:1.6;color:${THEMES[normalizeTheme(theme)].muted};word-break:break-all;">${de ? 'Falls der Button nicht funktioniert' : 'If the button does not work'}: ${escapeHtml(resetLink)}</p>` });
  const text = de ? `Hallo ${name || ''},

für dein Konto wurde das Zurücksetzen des Passworts angefordert.

Link (1 Stunde gültig):
${resetLink}

${BRAND_NAME}` : `Hello ${name || ''},

a password reset was requested for your account.

Link (valid for 1 hour):
${resetLink}

${BRAND_NAME}`;
  return { subject, text, html };
}

// 1.4.161: invitation of a new user: set the own password (and optionally two-factor) via link.
function inviteTemplate({ name, email, inviteLink, loginUrl, days = 7, language = 'en', theme = 'light' }) {
  const lang = normalizeLanguage(language); const de = lang === 'de';
  const subject = de ? `Willkommen bei ${BRAND_NAME}: Zugang einrichten` : `Welcome to ${BRAND_NAME}: set up your account`;
  const title = de ? 'Willkommen in der UPC' : 'Welcome to UPC';
  const html = baseLayout({ language: lang, theme, preheader: de ? 'Lege dein Passwort fest, um loszulegen.' : 'Set your password to get started.', title, eyebrow: BRAND_NAME, bodyHtml: `
    ${paragraph(hello(name, lang), theme)}
    ${paragraph(de ? 'Für dich wurde ein Zugang zur UPC eingerichtet. Lege über den Button dein eigenes Passwort fest. Danach kannst du direkt die Zwei-Faktor-Anmeldung einrichten.' : 'An account has been created for you. Use the button to set your own password. Right after that you can set up two-factor authentication.', theme)}
    ${infoTable([infoRow(de ? 'Benutzername' : 'Username', email, theme), infoRow('Portal', loginUrl, theme)], theme)}
    ${button(inviteLink, de ? 'Passwort festlegen' : 'Set password', theme)}
    ${paragraph(de ? `Der Link ist <strong>${days} Tage</strong> gültig und funktioniert nur einmal.` : `The link is valid for <strong>${days} days</strong> and works only once.`, theme)}
    <p style="margin:14px 0 0;font-size:12px;line-height:1.6;color:${THEMES[normalizeTheme(theme)].muted};word-break:break-all;">${de ? 'Falls der Button nicht funktioniert' : 'If the button does not work'}: ${escapeHtml(inviteLink)}</p>` });
  const text = de
    ? `Hallo ${name || ''},\n\nfür dich wurde ein Zugang zu ${BRAND_NAME} eingerichtet.\n\nBenutzername: ${email}\nPasswort festlegen (${days} Tage gültig):\n${inviteLink}\n\n${BRAND_NAME}`
    : `Hello ${name || ''},\n\nan account has been created for you.\n\nUsername: ${email}\nSet your password (valid for ${days} days):\n${inviteLink}\n\n${BRAND_NAME}`;
  return { subject, text, html };
}

// 1.4.0: sign-in from a new device / browser.
function loginAlertTemplate({ name, when, ip, device, portalUrl = portalAddress(), language = 'en', theme = 'light' }) {
  const lang = normalizeLanguage(language); const de = lang === 'de';
  const subject = de ? `${BRAND_NAME}: Neue Anmeldung bei deinem Konto` : `${BRAND_NAME}: New sign-in to your account`;
  const title = de ? 'Neue Anmeldung' : 'New sign-in';
  const html = baseLayout({ language: lang, theme, preheader: de ? 'Anmeldung von einem neuen Gerät oder Browser.' : 'Sign-in from a new device or browser.', title, eyebrow: BRAND_NAME, bodyHtml: `
    ${paragraph(hello(name, lang), theme)}
    ${paragraph(de ? 'Dein Konto wurde gerade von einem Gerät oder Browser angemeldet, den wir bisher nicht kannten.' : 'Your account was just signed in from a device or browser we have not seen before.', theme)}
    ${infoTable([infoRow(de ? 'Zeitpunkt' : 'Time', formatDateTime(when, lang), theme), infoRow('IP', ip || '—', theme), infoRow(de ? 'Gerät' : 'Device', device || '—', theme)], theme)}
    ${paragraph(de ? 'Warst du das nicht? Ändere sofort dein Passwort und melde unter „Kontoeinstellungen → Angemeldete Geräte“ alle anderen Geräte ab. Aktiviere am besten die Zwei-Faktor-Anmeldung.' : 'Was this not you? Change your password right away and sign out all other devices under “Account settings → Signed-in devices”. We recommend enabling two-factor authentication.', theme)}
    ${button(portalUrl, de ? 'Zum Portal' : 'Open portal', theme)}` });
  const text = de
    ? `Hallo ${name || ''},\n\ndein Konto wurde von einem neuen Gerät angemeldet.\nZeit: ${formatDateTime(when, lang)}\nIP: ${ip || '-'}\nGerät: ${device || '-'}\n\nWarst du das nicht? Ändere sofort dein Passwort.\n\n${BRAND_NAME}`
    : `Hello ${name || ''},\n\nyour account was signed in from a new device.\nTime: ${formatDateTime(when, lang)}\nIP: ${ip || '-'}\nDevice: ${device || '-'}\n\nWas this not you? Change your password right away.\n\n${BRAND_NAME}`;
  return { subject, text, html };
}

function welcomeTemplate({ name, email, loginUrl, language = 'en', theme = 'light' }) {
  const lang = normalizeLanguage(language); const de = lang === 'de';
  const subject = de ? `Willkommen bei ${BRAND_NAME}` : `Welcome to ${BRAND_NAME}`;
  const title = de ? 'Willkommen in der UPC' : 'Welcome to UPC';
  const html = baseLayout({ language: lang, theme, preheader: de ? 'Dein Zugang wurde eingerichtet.' : 'Your account has been created.', title, eyebrow: BRAND_NAME, bodyHtml: `
    ${paragraph(hello(name, lang), theme)}
    ${paragraph(de ? 'Für dich wurde ein Zugang zur UPC eingerichtet. Dort kannst du deine Server einsehen, verwalten und überwachen.' : 'An account has been created for you. You can use the portal to view, manage and monitor your services.', theme)}
    ${infoTable([infoRow(de ? 'Benutzername' : 'Username', email, theme), infoRow('Portal', loginUrl, theme)], theme)}
    ${paragraph(de ? 'Dein Passwort hast du separat von deinem Administrator erhalten. Bitte ändere es nach der ersten Anmeldung.' : 'Your administrator provided your password separately. Please change it after your first sign-in.', theme)}
    ${button(loginUrl, de ? 'Zum Portal' : 'Open portal', theme)}` });
  const text = de ? `Hallo ${name || ''},

für dich wurde ein Zugang zu ${BRAND_NAME} eingerichtet.

Benutzername: ${email}
Portal: ${loginUrl}

${BRAND_NAME}` : `Hello ${name || ''},

an account has been created for you.

Username: ${email}
Portal: ${loginUrl}

${BRAND_NAME}`;
  return { subject, text, html };
}

function resourceDownTemplate({ name, resourceName, containerId, clusterName, since, language = 'en', theme = 'light' }) {
  const lang = normalizeLanguage(language); const de = lang === 'de'; const service = resourceName || containerId;
  const palette = THEMES[normalizeTheme(theme)];
  const subject = de ? `⚠ Server offline: ${service}` : `⚠ Server offline: ${service}`;
  const title = de ? 'Server offline' : 'Server offline';
  const html = baseLayout({ language: lang, theme, preheader: de ? `${service} ist nicht mehr erreichbar.` : `${service} is no longer available.`, title, eyebrow: de ? 'Statusmeldung' : 'Status update', bodyHtml: `
    <div style="margin:0 0 16px;">${statusPill('OFFLINE', palette.danger)}</div>
    ${paragraph(hello(name, lang), theme)}
    ${paragraph(de ? 'Einer deiner Server wird als <strong>gestoppt</strong> gemeldet:' : 'One of your servers is reported as <strong>stopped</strong>:', theme)}
    ${infoTable([infoRow('Server', service, theme), infoRow('ID', containerId, theme), infoRow('Cluster', clusterName || (de ? 'Unbekannt' : 'Unknown'), theme), infoRow(de ? 'Erkannt am' : 'Detected at', formatDateTime(since || new Date(), lang), theme)], theme)}
    ${paragraph(de ? 'Du kannst den Server im Portal prüfen und bei Bedarf neu starten.' : 'You can check the server in the portal and restart it if necessary.', theme)}
    ${button(portalAddress(), de ? 'Portal öffnen' : 'Open portal', theme)}` });
  const text = de ? `Hallo ${name || ''},

Server offline:
Server: ${service}
ID: ${containerId}
Cluster: ${clusterName || 'Unbekannt'}
Erkannt am: ${formatDateTime(since || new Date(), lang)}

Portal: ${portalAddress()}` : `Hello ${name || ''},

Server offline:
Server: ${service}
ID: ${containerId}
Cluster: ${clusterName || 'Unknown'}
Detected at: ${formatDateTime(since || new Date(), lang)}

Portal: ${portalAddress()}`;
  return { subject, text, html };
}

function resourceRecoveredTemplate({ name, resourceName, containerId, clusterName, since, language = 'en', theme = 'light' }) {
  const lang = normalizeLanguage(language); const de = lang === 'de'; const service = resourceName || containerId;
  const palette = THEMES[normalizeTheme(theme)];
  const subject = de ? `✓ Server wieder online: ${service}` : `✓ Server back online: ${service}`;
  const title = de ? 'Server wieder online' : 'Server back online';
  const html = baseLayout({ language: lang, theme, preheader: de ? `${service} läuft wieder.` : `${service} is running again.`, title, eyebrow: de ? 'Statusmeldung' : 'Status update', bodyHtml: `
    <div style="margin:0 0 16px;">${statusPill('ONLINE', palette.success)}</div>
    ${paragraph(hello(name, lang), theme)}
    ${paragraph(de ? 'Gute Nachricht - der folgende Server läuft wieder:' : 'Good news - the following server is running again:', theme)}
    ${infoTable([infoRow('Server', service, theme), infoRow('ID', containerId, theme), infoRow('Cluster', clusterName || (de ? 'Unbekannt' : 'Unknown'), theme), infoRow(de ? 'Erkannt am' : 'Detected at', formatDateTime(since || new Date(), lang), theme)], theme)}
    ${button(portalAddress(), de ? 'Portal öffnen' : 'Open portal', theme)}` });
  const text = de ? `Hallo ${name || ''},

Server wieder online:
Server: ${service}
ID: ${containerId}
Cluster: ${clusterName || 'Unbekannt'}

Portal: ${portalAddress()}` : `Hello ${name || ''},

Server back online:
Server: ${service}
ID: ${containerId}
Cluster: ${clusterName || 'Unknown'}

Portal: ${portalAddress()}`;
  return { subject, text, html };
}

function maintenanceTemplate({ name, title, message, startsAt, endsAt, severity, language = 'en', theme = 'light' }) {
  const lang = normalizeLanguage(language); const de = lang === 'de'; const palette = THEMES[normalizeTheme(theme)];
  const labels = de ? { critical: 'Kritische Wartung', warning: 'Wartung mit Einschränkungen', info: 'Geplante Wartung' } : { critical: 'Critical maintenance', warning: 'Maintenance with restrictions', info: 'Scheduled maintenance' };
  const severityLabel = labels[severity] || labels.info;
  const severityColor = severity === 'critical' ? palette.danger : severity === 'warning' ? palette.warning : palette.accentStrong;
  const subject = `🔧 ${severityLabel}: ${title}`;
  const html = baseLayout({ language: lang, theme, preheader: `${severityLabel}: ${formatDateTime(startsAt, lang)} ${de ? "bis" : "to"} ${formatDateTime(endsAt, lang)}.`, title, eyebrow: de ? 'Wartung' : 'Maintenance', bodyHtml: `
    <div style="margin:0 0 16px;">${statusPill(severityLabel.toUpperCase(), severityColor)}</div>
    ${paragraph(hello(name, lang), theme)}
    ${paragraph(de ? 'Für die UPC wurde eine Wartung angekündigt:' : 'Maintenance has been announced for UPC:', theme)}
    ${infoTable([infoRow(de ? 'Beginn' : 'Start', formatDateTime(startsAt, lang), theme), infoRow(de ? 'Ende' : 'End', formatDateTime(endsAt, lang), theme)], theme)}
    ${message ? paragraph(escapeHtml(message).replace(/\n/g, '<br>'), theme) : ''}
    ${paragraph(de ? 'Während der Wartung kann es zu Unterbrechungen kommen. Details findest du im Portal.' : 'Service interruptions may occur during maintenance. Details are available in the portal.', theme)}
    ${button(portalAddress(), de ? 'Portal öffnen' : 'Open portal', theme)}` });
  const text = de ? `Hallo ${name || ''},

${severityLabel}: ${title}

Beginn: ${formatDateTime(startsAt, lang)}
Ende: ${formatDateTime(endsAt, lang)}

${message || ''}

Portal: ${portalAddress()}` : `Hello ${name || ''},

${severityLabel}: ${title}

Start: ${formatDateTime(startsAt, lang)}
End: ${formatDateTime(endsAt, lang)}

${message || ''}

Portal: ${portalAddress()}`;
  return { subject, text, html };
}


function infrastructureDownTemplate({ name, kind = 'cluster', serviceName, clusterName = '', detail = '', language = 'en', theme = 'light' }) {
  const lang = normalizeLanguage(language);
  const de = lang === 'de';
  const palette = THEMES[normalizeTheme(theme)];
  const labels = {
    cluster: de ? 'Cluster' : 'Cluster',
    node: de ? 'Node' : 'Node',
    pangolin: 'Pangolin'
  };
  const typeLabel = labels[kind] || labels.cluster;
  const displayName = serviceName || typeLabel;
  const subject = de ? `⚠ ${typeLabel} nicht erreichbar: ${displayName}` : `⚠ ${typeLabel} unavailable: ${displayName}`;
  const title = de ? `${typeLabel} nicht erreichbar` : `${typeLabel} unavailable`;
  const rows = [
    infoRow(de ? 'Typ' : 'Type', typeLabel, theme),
    infoRow(de ? 'Name' : 'Name', displayName, theme)
  ];
  if (clusterName && kind !== 'cluster') rows.push(infoRow('Cluster', clusterName, theme));
  rows.push(infoRow(de ? 'Erkannt am' : 'Detected at', formatDateTime(new Date(), lang), theme));

  const html = baseLayout({ language: lang, theme, preheader: subject, title, eyebrow: de ? 'Infrastruktur' : 'Infrastructure', bodyHtml: `
    <div style="margin:0 0 16px;">${statusPill('OFFLINE', palette.danger)}</div>
    ${paragraph(hello(name, lang), theme)}
    ${paragraph(de ? 'Die UPC kann die folgende Infrastruktur-Komponente derzeit nicht erreichen:' : 'UPC cannot currently reach the following infrastructure component:', theme)}
    ${infoTable(rows, theme)}
    ${detail ? paragraph(`<strong>${de ? 'Details' : 'Details'}:</strong> ${escapeHtml(detail)}`, theme) : ''}
    ${button(portalAddress(), de ? 'Portal öffnen' : 'Open portal', theme)}` });

  const text = de
    ? `Hallo ${name || ''},

${typeLabel} nicht erreichbar: ${displayName}${clusterName && kind !== 'cluster' ? `
Cluster: ${clusterName}` : ''}${detail ? `
Details: ${detail}` : ''}

Portal: ${portalAddress()}`
    : `Hello ${name || ''},

${typeLabel} unavailable: ${displayName}${clusterName && kind !== 'cluster' ? `
Cluster: ${clusterName}` : ''}${detail ? `
Details: ${detail}` : ''}

Portal: ${portalAddress()}`;

  return { subject, text, html };
}


function serviceShareTemplate({ name, ownerName, resourceName, roleLabel, portalUrl = portalAddress(), language = 'en', theme = 'light' }) {
  const lang = normalizeLanguage(language);
  const de = lang === 'de';
  const subject = de ? `Service-Freigabe: ${resourceName}` : `Service shared with you: ${resourceName}`;
  const title = de ? 'Service für dich freigegeben' : 'A service was shared with you';
  const html = baseLayout({
    language: lang,
    theme,
    preheader: subject,
    title,
    eyebrow: BRAND_NAME,
    bodyHtml: `
      ${paragraph(hello(name, lang), theme)}
      ${paragraph(de
        ? `<strong>${escapeHtml(ownerName || 'Ein Benutzer')}</strong> hat den Service <strong>${escapeHtml(resourceName)}</strong> für dich freigegeben.`
        : `<strong>${escapeHtml(ownerName || 'A user')}</strong> shared the service <strong>${escapeHtml(resourceName)}</strong> with you.`, theme)}
      ${infoTable([
        infoRow(de ? 'Service' : 'Service', resourceName, theme),
        infoRow(de ? 'Rolle' : 'Role', roleLabel, theme)
      ], theme)}
      ${paragraph(de
        ? 'Die verfügbaren Aktionen richten sich nach der vergebenen Rolle. Übertragen und Löschen bleiben immer dem aktuellen Eigentümer vorbehalten; mit Vollzugriff dürfen weitere Benutzer eingeladen werden.'
        : 'Available actions depend on the assigned role. Transfer and deletion always remain reserved for the current owner; Full access may invite additional users.', theme)}
      ${button(portalUrl, de ? 'Service im Portal öffnen' : 'Open service in portal', theme)}`
  });
  const text = de
    ? `Hallo ${name || ''},\n\n${ownerName || 'Ein Benutzer'} hat den Service ${resourceName} für dich freigegeben.\nRolle: ${roleLabel}\n\nPortal: ${portalUrl}`
    : `Hello ${name || ''},\n\n${ownerName || 'A user'} shared the service ${resourceName} with you.\nRole: ${roleLabel}\n\nPortal: ${portalUrl}`;
  return { subject, text, html };
}

function serviceOwnershipTransferTemplate({ name, previousOwnerName, newOwnerName, resourceName, recipientKind = 'new', portalUrl = portalAddress(), language = 'en', theme = 'light' }) {
  const lang = normalizeLanguage(language);
  const de = lang === 'de';
  const isPreviousOwner = recipientKind === 'previous';
  const subject = de ? `Service übertragen: ${resourceName}` : `Service ownership transferred: ${resourceName}`;
  const title = isPreviousOwner
    ? (de ? 'Service erfolgreich übertragen' : 'Service transferred successfully')
    : (de ? 'Service an dich übertragen' : 'Service transferred to you');

  const bodyHtml = isPreviousOwner ? `
      ${paragraph(hello(name, lang), theme)}
      ${paragraph(de
        ? `Du hast den Service <strong>${escapeHtml(resourceName)}</strong> vollständig an <strong>${escapeHtml(newOwnerName || 'einen anderen Benutzer')}</strong> übertragen.`
        : `You transferred the service <strong>${escapeHtml(resourceName)}</strong> completely to <strong>${escapeHtml(newOwnerName || 'another user')}</strong>.`, theme)}
      ${infoTable([
        infoRow(de ? 'Service' : 'Service', resourceName, theme),
        infoRow(de ? 'Neuer Eigentümer' : 'New owner', newOwnerName || '', theme)
      ], theme)}
      ${paragraph(de
        ? 'Du hast keinen Zugriff mehr auf diesen Self-Service-Service. Der neue Eigentümer übernimmt alle Eigentümerrechte, einschließlich Freigaben und Löschen.'
        : 'You no longer have access to this Self-service service. The new owner now has all owner permissions, including sharing and deletion.', theme)}
      ${button(portalUrl, de ? 'Portal öffnen' : 'Open portal', theme)}` : `
      ${paragraph(hello(name, lang), theme)}
      ${paragraph(de
        ? `<strong>${escapeHtml(previousOwnerName || 'Ein Benutzer')}</strong> hat den Service <strong>${escapeHtml(resourceName)}</strong> vollständig an dich übertragen.`
        : `<strong>${escapeHtml(previousOwnerName || 'A user')}</strong> transferred the service <strong>${escapeHtml(resourceName)}</strong> completely to you.`, theme)}
      ${infoTable([
        infoRow(de ? 'Service' : 'Service', resourceName, theme),
        infoRow(de ? 'Vorheriger Eigentümer' : 'Previous owner', previousOwnerName || '', theme)
      ], theme)}
      ${paragraph(de
        ? 'Du bist jetzt Eigentümer des Self-Service-Services und hast alle Eigentümerrechte, einschließlich Ressourcenverwaltung, Freigaben und dauerhaftem Löschen.'
        : 'You are now the owner of this Self-service service and have all owner permissions, including resource management, sharing and permanent deletion.', theme)}
      ${button(portalUrl, de ? 'Service im Portal öffnen' : 'Open service in portal', theme)}`;

  const html = baseLayout({ language: lang, theme, preheader: subject, title, eyebrow: BRAND_NAME, bodyHtml });
  const text = isPreviousOwner
    ? (de
      ? `Hallo ${name || ''},

Du hast den Service ${resourceName} vollständig an ${newOwnerName || 'einen anderen Benutzer'} übertragen. Du hast keinen Zugriff mehr auf diesen Service.

Portal: ${portalUrl}`
      : `Hello ${name || ''},

You transferred the service ${resourceName} completely to ${newOwnerName || 'another user'}. You no longer have access to this service.

Portal: ${portalUrl}`)
    : (de
      ? `Hallo ${name || ''},

${previousOwnerName || 'Ein Benutzer'} hat den Service ${resourceName} vollständig an dich übertragen. Du bist jetzt Eigentümer und hast alle Eigentümerrechte.

Portal: ${portalUrl}`
      : `Hello ${name || ''},

${previousOwnerName || 'A user'} transferred the service ${resourceName} completely to you. You are now the owner and have all owner permissions.

Portal: ${portalUrl}`);
  return { subject, text, html };
}

function testMailTemplate({ name, language = 'en', theme = 'light' }) {
  const lang = normalizeLanguage(language); const de = lang === 'de'; const palette = THEMES[normalizeTheme(theme)];
  const subject = de ? `${BRAND_NAME}: Test-E-Mail` : `${BRAND_NAME}: Test email`;
  const title = de ? 'Test erfolgreich' : 'Test successful';
  const html = baseLayout({ language: lang, theme, preheader: de ? 'Die SMTP-Konfiguration funktioniert.' : 'The SMTP configuration works.', title, eyebrow: 'SMTP', bodyHtml: `
    <div style="margin:0 0 16px;">${statusPill('SMTP OK', palette.success)}</div>
    ${paragraph(hello(name, lang), theme)}
    ${paragraph(de ? 'Diese Test-E-Mail bestätigt, dass der E-Mail-Versand der UPC korrekt konfiguriert ist.' : 'This test email confirms that outgoing email for UPC is configured correctly.', theme)}` });
  const text = de ? `Hallo ${name || ''},

diese Test-E-Mail bestätigt, dass der E-Mail-Versand korrekt konfiguriert ist.

${BRAND_NAME}` : `Hello ${name || ''},

this test email confirms that outgoing email is configured correctly.

${BRAND_NAME}`;
  return { subject, text, html };
}

/** 1.5.9: a user reported a problem (to administrators and chosen recipients). */
function bugReportTemplate({ name, report, imageCount = 0, skippedImages = 0, link = '', language = 'en', theme = 'light' }) {
  const lang = normalizeLanguage(language);
  const de = lang === 'de';
  const palette = THEMES[normalizeTheme(theme)];
  const reporter = report.user?.name ? `${report.user.name} (${report.user.email || ''})` : (report.user?.email || '');
  // 1.5.149: the address as a link in the theme colour (mail clients would link it in their own blue or purple)
  const mailLink = (email) => (email ? `<a href="mailto:${escapeHtml(email)}" style="color:${palette.accent};text-decoration:none;">${escapeHtml(email)}</a>` : '');
  const reporterHtml = report.user?.name ? `${escapeHtml(report.user.name)} (${mailLink(report.user.email || '')})` : mailLink(report.user?.email || '');
  // 1.5.19: problem or feature request
  const feature = report.kind === 'feature';
  const appRequest = report.kind === 'app'; // 1.5.20
  const subject = appRequest ? (de ? `App-Wunsch: ${report.title}` : `App request: ${report.title}`)
    : feature ? (de ? `Funktionswunsch: ${report.title}` : `Feature request: ${report.title}`) : (de ? `Fehlermeldung: ${report.title}` : `Bug report: ${report.title}`);
  const title = appRequest ? (de ? 'Neuer App-Wunsch' : 'New app request') : feature ? (de ? 'Neuer Funktionswunsch' : 'New feature request') : (de ? 'Neue Fehlermeldung' : 'New bug report');
  const ctx = report.context || {};
  const description = escapeHtml(report.description || '').replace(/\n/g, '<br>');
  const images = imageCount
    ? (de ? `${imageCount} Bild${imageCount === 1 ? '' : 'er'} im Anhang` : `${imageCount} image${imageCount === 1 ? '' : 's'} attached`)
      + (skippedImages ? (de ? ` (${skippedImages} zu groß für die E-Mail, im Portal sichtbar)` : ` (${skippedImages} too large for the e-mail, visible in the portal)`) : '')
    : (de ? 'Keine' : 'None');
  const html = baseLayout({
    language: lang,
    theme,
    preheader: subject,
    title,
    eyebrow: BRAND_NAME,
    bodyHtml: `
      <div style="margin:0 0 16px;">${appRequest ? statusPill(de ? 'App gewünscht' : 'App requested', palette.accent || palette.warning) : feature ? statusPill(de ? 'Wunsch eingereicht' : 'Feature requested', palette.accent || palette.warning) : statusPill(de ? 'Fehler gemeldet' : 'Bug reported', palette.warning)}</div>
      ${paragraph(hello(name, lang), theme)}
      ${paragraph(appRequest
    ? (de ? `<strong>${reporterHtml}</strong> wünscht sich eine App im App Store.` : `<strong>${reporterHtml}</strong> requested an app for the App Store.`)
    : feature
    ? (de ? `<strong>${reporterHtml}</strong> wünscht sich eine Funktion.` : `<strong>${reporterHtml}</strong> requested a feature.`)
    : (de ? `<strong>${reporterHtml}</strong> hat einen Fehler gemeldet.` : `<strong>${reporterHtml}</strong> reported a problem.`), theme)}
      ${infoTable([
        infoRow(appRequest ? 'App' : (de ? 'Titel' : 'Title'), report.title, theme),
        ...(report.link ? [infoRow(de ? 'Projekt' : 'Project', report.link, theme)] : []),
        ...(appRequest ? [] : [infoRow(de ? 'Bereich' : 'Area', ({ classic: de ? 'Klassisch' : 'Classic', desktop: 'Desktop' })[report.area] || (de ? 'Allgemein' : 'General'), theme)]),
        infoRow(de ? 'Gemeldet' : 'Reported', formatDateTime(report.createdAt, lang), theme),
        infoRow(de ? 'Seite' : 'Page', report.page || '–', theme),
        infoRow(de ? 'Browser' : 'Browser', ctx.userAgent || '–', theme),
        infoRow(de ? 'Bildschirm' : 'Screen', [ctx.viewport, ctx.look, ctx.theme, ctx.version ? `v${ctx.version}` : ''].filter(Boolean).join(', ') || '–', theme),
        infoRow(de ? 'Bilder' : 'Images', images, theme)
      ], theme)}
      <div style="margin:16px 0 8px;padding:0;font-family:${FONT_SANS};font-size:15px;line-height:1.65;color:${palette.text};text-align:left;word-break:break-word;"><div style="font-family:${FONT_MONO};font-size:11px;line-height:20px;letter-spacing:.14em;text-transform:uppercase;color:${palette.muted};margin:0 0 6px;">${de ? 'Beschreibung' : 'Description'}</div>${description}</div>
      ${link ? button(link, de ? 'Im Portal öffnen' : 'Open in the portal', theme) : ''}`
  });
  const text = [
    de ? `Hallo ${name || ''},` : `Hello ${name || ''},`,
    '',
    appRequest ? (de ? `${reporter} wünscht sich eine App im App Store.` : `${reporter} requested an app for the App Store.`) : feature ? (de ? `${reporter} wünscht sich eine Funktion.` : `${reporter} requested a feature.`) : (de ? `${reporter} hat einen Fehler gemeldet.` : `${reporter} reported a problem.`),
    '',
    `${appRequest ? 'App' : (de ? 'Titel' : 'Title')}: ${report.title}`,
    ...(report.link ? [`${de ? 'Projekt' : 'Project'}: ${report.link}`] : []),
    ...(appRequest ? [] : [`${de ? 'Bereich' : 'Area'}: ${({ classic: de ? 'Klassisch' : 'Classic', desktop: 'Desktop' })[report.area] || (de ? 'Allgemein' : 'General')}`]),
    `${de ? 'Seite' : 'Page'}: ${report.page || '-'}`,
    `${de ? 'Browser' : 'Browser'}: ${ctx.userAgent || '-'}`,
    `${de ? 'Bilder' : 'Images'}: ${images}`,
    '',
    report.description || '',
    ...(link ? ['', link] : [])
  ].join('\n');
  return { subject, text, html };
}

// 1.5.153: the reporter learns that an administrator changed the status of their report or request.
function bugReportStatusTemplate({ name, report, previousStatus = '', link = '', language = 'en', theme = 'light' }) {
  const lang = normalizeLanguage(language);
  const de = lang === 'de';
  const palette = THEMES[normalizeTheme(theme)];
  const label = (status) => ({
    open: de ? 'Offen' : 'Open',
    in_progress: de ? 'In Bearbeitung' : 'In progress',
    done: de ? 'Erledigt' : 'Done'
  })[status] || (de ? 'Offen' : 'Open');
  const color = ({ open: palette.warning, in_progress: palette.info || palette.accent, done: palette.success })[report.status] || palette.warning;
  const kindName = report.kind === 'app' ? (de ? 'Dein App-Wunsch' : 'Your app request')
    : report.kind === 'feature' ? (de ? 'Dein Funktionswunsch' : 'Your feature request') : (de ? 'Deine Fehlermeldung' : 'Your bug report');
  const sentence = ({
    in_progress: de ? `${kindName} wird jetzt bearbeitet.` : `${kindName} is now being worked on.`,
    done: de ? `${kindName} ist erledigt.` : `${kindName} is done.`,
    open: previousStatus === 'done'
      ? (de ? `${kindName} wurde wieder geöffnet.` : `${kindName} was reopened.`)
      : (de ? `${kindName} steht wieder auf offen.` : `${kindName} is open again.`)
  })[report.status] || (de ? 'Der Status hat sich geändert.' : 'The status changed.');
  const subject = `${label(report.status)}: ${report.title}`;
  const portal = link || portalAddress();
  const html = baseLayout({
    language: lang,
    theme,
    preheader: sentence,
    title: de ? 'Neuer Status' : 'New status',
    eyebrow: de ? 'Statusmeldung' : 'Status update',
    bodyHtml: `
      <div style="margin:0 0 16px;">${statusPill(label(report.status), color)}</div>
      ${paragraph(hello(name, lang), theme)}
      ${paragraph(escapeHtml(sentence), theme)}
      ${infoTable([
        infoRow(report.kind === 'app' ? 'App' : (de ? 'Titel' : 'Title'), report.title, theme),
        infoRow(de ? 'Status' : 'Status', label(report.status), theme),
        ...(previousStatus ? [infoRow(de ? 'Vorher' : 'Before', label(previousStatus), theme)] : []),
        infoRow(de ? 'Gemeldet' : 'Reported', formatDateTime(report.createdAt, lang), theme),
        infoRow(de ? 'Geändert' : 'Changed', formatDateTime(report.updatedAt || new Date(), lang), theme)
      ], theme)}
      ${paragraph(de ? 'Den Stand deiner Meldungen siehst du auch im Portal unter Feedback.' : 'You can also see the state of your reports in the portal under Feedback.', theme)}
      ${portal ? button(portal, de ? 'Portal öffnen' : 'Open portal', theme) : ''}`
  });
  const text = [
    de ? `Hallo ${name || ''},` : `Hello ${name || ''},`,
    '',
    sentence,
    '',
    `${report.kind === 'app' ? 'App' : (de ? 'Titel' : 'Title')}: ${report.title}`,
    `Status: ${label(report.status)}`,
    ...(previousStatus ? [`${de ? 'Vorher' : 'Before'}: ${label(previousStatus)}`] : []),
    '',
    de ? 'Den Stand deiner Meldungen siehst du auch im Portal unter Feedback.' : 'You can also see the state of your reports in the portal under Feedback.',
    ...(portal ? ['', portal] : [])
  ].join('\n');
  return { subject, text, html };
}

// 1.5.100: nodes with a vulnerability at or above the threshold (update pending or restart missing).
function securityAlertTemplate({ name, nodes = [], threshold: limit = 8, path = 'dashboard?tab=updates', language = 'en', theme = 'light' }) {
  const lang = normalizeLanguage(language); const de = lang === 'de';
  const link = `${portalAddress()}${path}`;
  const threshold = Number(limit).toFixed(1);
  const count = nodes.length;
  const subject = de ? `${BRAND_NAME}: Sicherheitsupdates für ${count} ${count === 1 ? 'Node' : 'Nodes'}` : `${BRAND_NAME}: Security updates for ${count} ${count === 1 ? 'node' : 'nodes'}`;
  const line = (item) => {
    const what = item.reason === 'restart'
      ? (de ? 'installiert, Neustart nötig' : 'installed, restart required')
      : (de ? 'Update ausstehend' : 'update pending');
    return `CVSS ${Number(item.score).toFixed(1)}${item.cve ? ` · ${item.cve}` : ''} · ${what}`;
  };
  const html = baseLayout({ language: lang, theme, preheader: de ? `Schwachstellen ab CVSS ${threshold} auf deinen Nodes.` : `Vulnerabilities from CVSS ${threshold} on your nodes.`, title: de ? 'Sicherheitsupdates' : 'Security updates', eyebrow: BRAND_NAME, bodyHtml: `
    ${paragraph(hello(name, lang), theme)}
    ${paragraph(de ? `Auf diesen Nodes gibt es Schwachstellen mit CVSS ${threshold} oder höher. Nodes werden nie automatisch neu gestartet: Installiere die Updates und starte die Nodes nacheinander neu.` : `These nodes have vulnerabilities with CVSS ${threshold} or higher. Nodes are never restarted automatically: install the updates and restart the nodes one after another.`, theme)}
    ${infoTable(nodes.map((item) => infoRow(`${item.name}${item.clusterName ? ` (${item.clusterName})` : ''}`, line(item), theme)), theme)}
    ${button(link, de ? 'Zu den Updates' : 'Open updates', theme)}` });
  const text = (de ? `Hallo ${name || ''},\n\nauf diesen Nodes gibt es Schwachstellen mit CVSS ${threshold} oder höher:\n` : `Hello ${name || ''},\n\nthese nodes have vulnerabilities with CVSS ${threshold} or higher:\n`)
    + nodes.map((item) => `- ${item.name}${item.clusterName ? ` (${item.clusterName})` : ''}: ${line(item)}`).join('\n')
    + (de ? `\n\nNodes werden nie automatisch neu gestartet.\nZu den Updates: ${link}\n\n${BRAND_NAME}` : `\n\nNodes are never restarted automatically.\nOpen updates: ${link}\n\n${BRAND_NAME}`);
  return { subject, text, html };
}

// 1.5.158: the nightly backup of nodes failed (node backups, beta)
function nodeBackupFailedTemplate({ name, clusterName = '', nodes = [], path = 'dashboard?tab=backups', language = 'en', theme = 'light' }) {
  const lang = normalizeLanguage(language); const de = lang === 'de';
  const link = `${portalAddress()}${path}`;
  const count = nodes.length;
  const subject = de ? `${BRAND_NAME}: Node-Backup fehlgeschlagen (${count} ${count === 1 ? 'Node' : 'Nodes'})` : `${BRAND_NAME}: Node backup failed (${count} ${count === 1 ? 'node' : 'nodes'})`;
  const intro = de
    ? `Die geplante Sicherung dieser Nodes${clusterName ? ` im Cluster ${clusterName}` : ''} ist fehlgeschlagen. Die älteren Sicherungen bleiben erhalten.`
    : `The scheduled backup of these nodes${clusterName ? ` in the cluster ${clusterName}` : ''} failed. The older backups are kept.`;
  const html = baseLayout({ language: lang, theme, preheader: intro.split('. ')[0], title: de ? 'Node-Backup fehlgeschlagen' : 'Node backup failed', eyebrow: BRAND_NAME, bodyHtml: `
    ${paragraph(hello(name, lang), theme)}
    ${paragraph(intro, theme)}
    ${infoTable(nodes.map((item) => infoRow(item.node, item.message, theme)), theme)}
    ${button(link, de ? 'Zu den Node-Backups' : 'Open node backups', theme)}` });
  const text = `${de ? `Hallo ${name || ''},` : `Hello ${name || ''},`}\n\n${intro}\n\n${nodes.map((item) => `- ${item.node}: ${item.message}`).join('\n')}\n\n${de ? 'Zu den Node-Backups' : 'Open node backups'}: ${link}\n\n${BRAND_NAME}`;
  return { subject, text, html };
}

// 1.5.121: Windows VMs that need a restart after updates. UPC never restarts them by itself.
function windowsRestartTemplate({ name, vms = [], path = 'dashboard?tab=updates', language = 'en', theme = 'light' }) {
  const lang = normalizeLanguage(language); const de = lang === 'de';
  const link = `${portalAddress()}${path}`;
  const count = vms.length;
  const subject = de ? `${BRAND_NAME}: ${count} Windows ${count === 1 ? 'VM braucht' : 'VMs brauchen'} einen Neustart` : `${BRAND_NAME}: ${count} Windows ${count === 1 ? 'VM needs' : 'VMs need'} a restart`;
  const what = de ? 'Updates installiert, Neustart nötig' : 'updates installed, restart required';
  const intro = de
    ? 'Auf diesen Windows VMs wurden Updates installiert. Sie wirken erst nach einem Neustart. UPC startet Windows nie selbst neu: Starte die VMs zu einer passenden Zeit unter Updates oder in Windows neu.'
    : 'Updates were installed on these Windows VMs. They take effect only after a restart. UPC never restarts Windows by itself: restart the VMs at a suitable time under Updates or in Windows.';
  const label = (item) => `${item.name}${item.clusterName ? ` (${item.clusterName})` : ''}`;
  const html = baseLayout({ language: lang, theme, preheader: intro.split('. ')[0], title: de ? 'Neustart nötig' : 'Restart required', eyebrow: BRAND_NAME, bodyHtml: `
    ${paragraph(hello(name, lang), theme)}
    ${paragraph(intro, theme)}
    ${infoTable(vms.map((item) => infoRow(label(item), what, theme)), theme)}
    ${button(link, de ? 'Zu den Updates' : 'Open updates', theme)}` });
  const text = `${de ? `Hallo ${name || ''},` : `Hello ${name || ''},`}\n\n${intro}\n\n${vms.map((item) => `- ${label(item)}: ${what}`).join('\n')}\n\n${de ? 'Zu den Updates' : 'Open updates'}: ${link}\n\n${BRAND_NAME}`;
  return { subject, text, html };
}

module.exports = { nodeBackupFailedTemplate, securityAlertTemplate, windowsRestartTemplate, loginAlertTemplate, passwordResetTemplate, welcomeTemplate, inviteTemplate, resourceDownTemplate, resourceRecoveredTemplate, maintenanceTemplate, infrastructureDownTemplate, serviceShareTemplate, serviceOwnershipTransferTemplate, testMailTemplate, bugReportTemplate, bugReportStatusTemplate, mailForRecipient, RECIPIENT_MARK };
