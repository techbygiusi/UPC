import { SlidersIcon, AlertIcon } from '../components/Icons';
import { translatePortalText } from '../i18n';

// 1.5.55: the search also finds single settings under Settings. Each entry opens the Settings
// page and scrolls to its section. Only sections that are really on the page are offered
// (checked by the caller with `where`).
// 1.5.149: every setting of every menu is found (PAGE_SETTINGS below). The result shows the path
// ("Admin › Self-Service › Storage & limits"); a click opens the page and the tab and lets the
// field light up for a moment (jumpToSetting). The field is found by the text the page shows, in
// English and German, so no component needs an extra id.
const ENTRIES = [
  { id: 'settings-usage', where: ['admin'], portal: true, en: 'Usage', de: 'Nutzung', keys: 'usage nutzung only for me shared mode modus single user friends freunde' },
  { id: 'settings-appearance', where: ['admin', 'user'], en: 'Appearance', de: 'Darstellung', keys: 'appearance darstellung theme dark light hell dunkel language sprache glitch menu menü stil style' },
  { id: 'settings-avatar', where: ['admin', 'user'], en: 'Profile picture', de: 'Profilbild', keys: 'avatar profile profil bild picture foto photo' },
  { id: 'account-email-settings', where: ['admin', 'user'], en: 'E-mail address', de: 'E-Mail-Adresse', keys: 'email e-mail mail adresse address' },
  { id: 'account-password-settings', where: ['admin', 'user'], en: 'Password', de: 'Passwort', keys: 'password passwort kennwort' },
  { id: 'account-mfa-settings', where: ['admin', 'user'], en: 'Two-factor authentication', de: 'Zwei-Faktor-Anmeldung', keys: '2fa mfa two factor zwei faktor authenticator totp' },
  { id: 'account-sessions', where: ['admin', 'user'], en: 'Sessions', de: 'Sitzungen', keys: 'sessions sitzungen devices geräte sign out abmelden' },
  { id: 'settings-security-policy', where: ['admin'], portal: true, en: 'Sign-in security', de: 'Anmeldesicherheit', keys: 'security sicherheit sign-in anmeldung login alert neues gerät new device 2fa pflicht' },
  { id: 'settings-sso', where: ['admin', 'user'], en: 'Pocket ID sign-in', de: 'Anmeldung mit Pocket ID', keys: 'pocket id sso oidc passkey link verknüpfen' },
  { id: 'settings-ssh-keys', where: ['user'], en: 'SSH keys', de: 'SSH-Schlüssel', keys: 'ssh key schlüssel public' },
  { id: 'settings-notifications', where: ['admin', 'user'], en: 'Service notifications', de: 'Dienst-Benachrichtigungen', keys: 'notifications benachrichtigungen mail alerts warnungen service' },
  { id: 'settings-admin-notifications', where: ['admin'], portal: true, en: 'Administrator notifications', de: 'Administrator-Benachrichtigungen', keys: 'cluster node pangolin unavailable ausfall notifications benachrichtigungen' },
  { id: 'settings-search', where: ['admin', 'user'], en: 'Search', de: 'Suche', keys: 'search suche ctrl k aktionen actions favoriten favorites' }
];

// 1.5.153: the tab a section stands in, as [en, de]
const SECTION_TABS = {
  'settings-usage': ['General', 'Allgemein'], 'settings-appearance': ['Appearance', 'Darstellung'], 'settings-search': ['Appearance', 'Darstellung'],
  'settings-avatar': ['Account', 'Konto'], 'account-email-settings': ['Account', 'Konto'],
  'account-password-settings': ['Security', 'Sicherheit'], 'account-mfa-settings': ['Security', 'Sicherheit'], 'account-sessions': ['Security', 'Sicherheit'],
  'settings-security-policy': ['Security', 'Sicherheit'], 'settings-sso': ['Security', 'Sicherheit'], 'settings-ssh-keys': ['Security', 'Sicherheit'],
  'settings-notifications': ['Notifications', 'Benachrichtigungen'], 'settings-admin-notifications': ['Notifications', 'Benachrichtigungen']
};

// 1.5.149: headings of the sections on the settings pages, where they differ from the entry's name
const SECTION_HEADS = { 'settings-appearance': 'Appearance & language', 'account-sessions': ['Signed-in devices', 'Angemeldete Geräte'], 'settings-sso': 'Pocket ID', 'settings-notifications': { admin: 'Service notifications', user: ['Notifications', 'Benachrichtigungen'] } };

// 1.5.149: single settings. page = menu key, tab = [en, de] of the tab on the page (none: no tabs),
// label = [en, de] as the page shows it (alt: other texts of the same field, e.g. in "Only for me").
// only: 'personal' or 'shared' (portal mode). Pages that are not in the menu are left out by the caller.
const S = (page, tab, label, keys = '', extra = {}) => ({ page, tab, label, keys, ...extra });
const TAB = {
  net: ['Network & IDs', 'Netzwerk & IDs'],
  storage: ['Storage & limits', 'Speicher & Grenzen'],
  rdp: ['Remote desktop gateway', 'Remote-Desktop-Gateway'],
  fw: ['Firewall isolation', 'Firewall-Isolation'],
  pgConn: ['Connection', 'Verbindung'],
  pgRoute: ['Routing and domain', 'Routing und Domain'],
  pgDomains: ['More domains', 'Weitere Domains'],
  pgProto: ['Protocols', 'Protokolle'],
  dashLayout: ['Layout', 'Layout'],
  dashDisplay: ['Display', 'Anzeige'],
  dashShare: ['Sharing', 'Teilen'],
  // 1.5.153: tabs of the settings pages (SettingsTabs)
  setAccount: ['Account', 'Konto'],
  setLook: ['Appearance', 'Darstellung'],
  setSecurity: ['Security', 'Sicherheit'],
  setNotify: ['Notifications', 'Benachrichtigungen'],
  setGeneral: ['General', 'Allgemein'],
  setUpdate: ['System update', 'System-Update']
};
export const PAGE_SETTINGS = {
  admin: [
    S('selfservice', TAB.net, ['VMID from', 'VMID von'], 'vmid id bereich range container'),
    S('selfservice', TAB.net, ['VMID to', 'VMID bis'], 'vmid id bereich range container'),
    S('selfservice', TAB.net, ['IP from', 'IP von'], 'ip pool start adresse address apps app store'),
    S('selfservice', TAB.net, ['IP to', 'IP bis'], 'ip pool ende adresse address apps app store'),
    S('selfservice', TAB.net, ['Prefix (CIDR)', 'Präfix (CIDR)'], 'cidr netmask netzmaske prefix subnet'),
    S('selfservice', TAB.net, ['Gateway', 'Gateway'], 'gateway router ip'),
    S('selfservice', TAB.net, ['Bridge', 'Bridge'], 'bridge vmbr netzwerk network'),
    S('selfservice', TAB.storage, ['Disk storage', 'Disk-Speicher'], 'disk storage speicher local-lvm zfs ceph'),
    S('selfservice', TAB.storage, ['Template storage', 'Template-Speicher'], 'template storage speicher vorlagen'),
    S('selfservice', TAB.storage, ['Maximum CPU cores', 'Maximale CPU-Kerne'], 'cpu cores kerne limit grenze maximum max'),
    S('selfservice', TAB.storage, ['Maximum memory (MB)', 'Maximaler Arbeitsspeicher (MB)'], 'ram memory arbeitsspeicher mb limit grenze maximum max'),
    S('selfservice', TAB.storage, ['Maximum disk (GB)', 'Maximaler Speicher (GB)'], 'disk festplatte speicher gb limit grenze maximum max'),
    S('selfservice', TAB.rdp, ['Gateway host', 'Gateway-Host'], 'rdp remote desktop guacd gateway host'),
    S('selfservice', TAB.rdp, ['Certificate fingerprint (SHA-256, for self-signed certificates)', 'Zertifikat-Fingerprint (SHA-256, für selbst signierte Zertifikate)'], 'rdp guacd zertifikat certificate fingerprint sha256'),
    S('selfservice', TAB.fw, ['Firewall isolation', 'Firewall-Isolation'], 'firewall isolation regeln rules', { only: 'shared', tabOnly: true }),
    S('appstore', null, ['Enable App Store', 'App Store aktivieren'], 'app store aktivieren enable apps'),
    S('appstore', null, ['Allow custom apps', 'Eigene Apps erlauben'], 'custom apps eigene docker compose'),
    S('appstore', null, ['Base image', 'Basisimage'], 'base image basisimage template vorbereiten'),
    S('appstore', null, ['Clusters', 'Cluster'], 'cluster app store ip pool'),
    S('pangolin', TAB.pgConn, ['URL', 'URL'], 'pangolin api url integration'),
    S('pangolin', TAB.pgConn, ['Organization API key', 'Organization API Key'], 'pangolin api key schlüssel token'),
    S('pangolin', TAB.pgConn, ['Organization ID', 'Organization ID'], 'pangolin org organisation organization id'),
    S('pangolin', TAB.pgRoute, ['Pangolin site / connector', 'Pangolin-Standort / Connector'], 'pangolin site standort connector newt'),
    S('pangolin', TAB.pgRoute, ['Pangolin domain', 'Pangolin-Domain'], 'pangolin domain'),
    S('pangolin', TAB.pgRoute, ['Base domain for users', 'Basisdomain für Benutzer'], 'base domain basisdomain subdomain', { alt: [['Base domain', 'Basisdomain']] }),
    S('pangolin', TAB.pgRoute, ['Default backend protocol', 'Standard-Backendprotokoll'], 'backend protocol protokoll http https'),
    S('pangolin', TAB.pgRoute, ['Reserved subdomains', 'Reservierte Subdomains'], 'reserved reserviert subdomains namen'),
    S('pangolin', TAB.pgDomains, ['Main domain', 'Haupt-Domain'], 'domains weitere more main haupt'),
    S('pangolin', TAB.pgProto, ['HTTP / HTTPS', 'HTTP / HTTPS'], 'http https tls protokoll protocol web'),
    S('pangolin', TAB.pgProto, ['TCP', 'TCP'], 'tcp port protokoll protocol'),
    S('pangolin', TAB.pgProto, ['UDP', 'UDP'], 'udp port protokoll protocol'),
    S('healthdisplay', TAB.dashDisplay, ['Title', 'Titel'], 'dashboard titel title kiosk'),
    S('healthdisplay', TAB.dashDisplay, ['Language', 'Sprache'], 'dashboard sprache language kacheln'),
    S('healthdisplay', TAB.dashDisplay, ['Refresh', 'Aktualisierung'], 'dashboard refresh aktualisierung intervall'),
    S('healthdisplay', TAB.dashDisplay, ['Resolution', 'Auflösung'], 'dashboard auflösung resolution bildschirm screen 1920 4k'),
    S('healthdisplay', TAB.dashDisplay, ['Grid', 'Raster'], 'dashboard raster grid spalten zeilen'),
    S('healthdisplay', TAB.dashShare, ['Share publicly', 'Öffentlich teilen'], 'dashboard teilen share link kiosk public öffentlich'),
    S('healthdisplay', TAB.dashLayout, ['Layout', 'Layout'], 'dashboard layout kacheln tiles', { tabOnly: true }),
    S('sso', null, ['Offer sign-in with Pocket ID', 'Anmeldung mit Pocket ID anbieten'], 'pocket id sso oidc button anmeldung login'),
    S('sso', null, ['Link by e-mail address', 'Über E-Mail-Adresse verknüpfen'], 'pocket id verknüpfen link email'),
    S('sso', null, ['Accept unverified e-mail addresses', 'Auch unbestätigte E-Mail-Adressen'], 'pocket id unverified unbestätigt email'),
    S('sso', null, ['Pocket ID address (issuer)', 'Pocket-ID-Adresse (Issuer)'], 'pocket id issuer adresse url'),
    S('sso', null, ['Button label', 'Name auf dem Button'], 'pocket id button label name'),
    S('sso', null, ['Client ID', 'Client ID'], 'pocket id oidc client id'),
    S('sso', null, ['Client Secret', 'Client Secret'], 'pocket id oidc client secret'),
    S('sso', null, ['Callback URL for Pocket ID', 'Callback URL für Pocket ID'], 'pocket id callback redirect url'),
    S('hermes', null, ['Enable Orion', 'Orion aktivieren'], 'orion assistent assistant ai ki chat aktivieren'),
    S('hermes', null, ['Model', 'Modell'], 'orion modell model ai ki llm'),
    S('hermes', null, ['API URL', 'API URL'], 'orion api url'),
    S('hermes', null, ['API Key', 'API Key'], 'orion api key schlüssel token'),
    S('hermes', null, ['Portal instruction', 'Portal-Anweisung'], 'orion anweisung instruction prompt kontext'),
    S('hermes', null, ['Permissions', 'Berechtigungen'], 'orion berechtigungen permissions rechte'),
    S('hermes', null, ['Test user', 'Testbenutzer'], 'orion test user testbenutzer'),
    S('hermes', null, ['Connection command', 'Verbindungs-Command'], 'orion verbindung command token agent hermes openclaw'),
    S('email', null, ['Email provider', 'E-Mail-Anbieter'], 'email mail anbieter provider smtp cloudflare'),
    S('email', null, ['SMTP host', 'SMTP-Host'], 'smtp host server mail'),
    S('email', null, ['SMTP port', 'SMTP-Port'], 'smtp port mail'),
    S('email', null, ['SMTP user', 'SMTP-Benutzer'], 'smtp user benutzer mail'),
    S('email', null, ['SMTP password', 'SMTP-Passwort'], 'smtp passwort password mail'),
    S('email', null, ['Cloudflare API token', 'Cloudflare-API-Token'], 'cloudflare email token api'),
    S('email', null, ['Sender name', 'Absendername'], 'absender sender name mail'),
    S('email', null, ['Sender email', 'Absender-E-Mail'], 'absender sender email adresse address'),
    S('email', null, ['Test delivery', 'Testversand'], 'test mail email senden send'),
    S('backups', null, ['Backup storage', 'Backup-Speicher'], 'backup speicher storage'),
    S('backups', null, ['Maximum backups per service', 'Maximale Backups pro Dienst'], 'backup maximum max anzahl dienst service'),
    S('backups', null, ['Maximum snapshots per service', 'Maximale Snapshots pro Dienst'], 'snapshot maximum max anzahl dienst service'),
    S('backups', null, ['Backup retention', 'Aufbewahrung der Backups'], 'backup aufbewahrung retention tage days'),
    S('backups', null, ['Snapshot retention', 'Aufbewahrung der Snapshots'], 'snapshot aufbewahrung retention tage days'),
    S('backups', null, ['Allowed backup schedules', 'Erlaubte Backup-Zeitpläne'], 'backup zeitplan schedule'),
    S('pbs', null, ['Connections', 'Verbindungen'], 'backup server pbs proxmox backup server verbindung token datastore'),
    S('updates', null, ['Install security updates automatically', 'Sicherheitsupdates automatisch installieren'], 'updates automatisch security sicherheit cve auto install'),
    S('updates', null, ['From CVSS score', 'Ab CVSS-Wert'], 'cvss score schwachstellen vulnerabilities'),
    S('updates', null, ['Mail to the administrators', 'Mail an die Administratoren'], 'updates mail schwachstellen admins'),
    S('portalsettings', TAB.setGeneral, ['Theme', 'Theme'], 'theme farben colours colors portal alle benutzer standard default', { section: 'settings-portal-theme' }),
    S('portalsettings', TAB.setUpdate, ['System update', 'System-Update'], 'update aktualisieren version system release zurück', { section: 'settings-system-update' }),
    S('portalsettings', TAB.setSecurity, ['Two-factor authentication for administrators', 'Zwei-Faktor-Anmeldung für Administratoren'], '2fa mfa pflicht admins', { alt: [['Two-factor authentication', 'Zwei-Faktor-Anmeldung']] }),
    S('portalsettings', TAB.setSecurity, ['Two-factor authentication for all users', 'Zwei-Faktor-Anmeldung für alle Benutzer'], '2fa mfa pflicht benutzer users', { only: 'shared' }),
    S('portalsettings', TAB.setSecurity, ['E-mail on sign-in from a new device', 'E-Mail bei Anmeldung von neuem Gerät'], 'neues gerät new device mail anmeldung login'),
    S('portalsettings', TAB.setNotify, ['Cluster unavailable', 'Cluster nicht erreichbar'], 'cluster ausfall offline mail benachrichtigung'),
    S('portalsettings', TAB.setNotify, ['Node unavailable', 'Node nicht erreichbar'], 'node ausfall offline mail benachrichtigung'),
    S('portalsettings', TAB.setNotify, ['Pangolin unavailable', 'Pangolin nicht erreichbar'], 'pangolin ausfall offline mail benachrichtigung'),
    S('settings', TAB.setLook, ['Language', 'Sprache'], 'sprache language deutsch english englisch'),
    S('settings', TAB.setLook, ['Admin menu', 'Admin-Menü'], 'menü menu liste list einklappbar collapsible'),
    S('settings', TAB.setLook, ['Effect', 'Effekt'], 'effekt glitch animation bewegung motion'),
    S('settings', TAB.setLook, ['Theme', 'Theme'], 'theme farben colours dark hell dunkel eigenes custom standard default', { section: 'settings-appearance' }),
    S('settings', TAB.setNotify, ['Service offline', 'Dienst offline'], 'benachrichtigung notification mail offline'),
    S('settings', TAB.setNotify, ['Service online again', 'Dienst wieder online'], 'benachrichtigung notification mail online'),
    S('settings', TAB.setLook, ['Actions in the search', 'Aktionen in der Suche'], 'suche search aktionen actions neu starten snapshot ctrl k')
  ],
  user: [
    S('updates', null, ['Install security updates automatically', 'Sicherheitsupdates automatisch installieren'], 'updates automatisch security sicherheit cve auto install', { only: 'personal' }),
    S('updates', null, ['From CVSS score', 'Ab CVSS-Wert'], 'cvss score schwachstellen vulnerabilities', { only: 'personal' }),
    S('updates', null, ['Mail to the administrators', 'Mail an die Administratoren'], 'updates mail schwachstellen admins', { only: 'personal' }),
    S('settings', TAB.setLook, ['Language', 'Sprache'], 'sprache language deutsch english englisch'),
    S('settings', TAB.setLook, ['Effect', 'Effekt'], 'effekt glitch animation bewegung motion'),
    S('settings', TAB.setLook, ['Theme', 'Theme'], 'theme farben colours dark hell dunkel eigenes custom standard default', { section: 'settings-appearance' }),
    S('settings', TAB.setLook, ['IP addresses', 'IP-Adressen'], 'ip adressen ipam funktion feature einschalten', { only: 'personal', section: 'settings-features' }),
    S('settings', TAB.setLook, ['Racks', 'Racks'], 'racks funktion feature einschalten', { only: 'personal', section: 'settings-features' }),
    S('settings', TAB.setNotify, ['Service offline', 'Dienst offline'], 'benachrichtigung notification mail offline'),
    S('settings', TAB.setNotify, ['Service online again', 'Dienst wieder online'], 'benachrichtigung notification mail online'),
    S('settings', TAB.setNotify, ['Maintenance announcements', 'Wartungsankündigungen'], 'wartung maintenance mail benachrichtigung', { only: 'shared' }),
    S('settings', TAB.setLook, ['Actions in the search', 'Aktionen in der Suche'], 'suche search aktionen actions neu starten snapshot ctrl k')
  ]
};

// 1.5.149: the card or section on the page a setting sits in (as the page names it), for the path.
// Left out where the tab already says it or the field is the heading itself.
const CO = ['Connect Orion', 'Orion verbinden'];
const AC = ['Agent command', 'Agent-Anweisung'];
const CARDS = {
  admin: {
    pangolin: { URL: 'Integration API', 'Organization API key': 'Integration API', 'Organization ID': 'Integration API' },
    sso: { '*': ['Connect Pocket ID', 'Pocket ID verbinden'] },
    hermes: { 'Enable Orion': CO, Model: CO, 'API URL': CO, 'API Key': CO, 'Portal instruction': AC, 'Test user': 'Permissions' },
    backups: { '*': 'Cluster backup policy' },
    portalsettings: { 'Two-factor authentication for administrators': 'Sign-in security', 'Two-factor authentication for all users': 'Sign-in security', 'E-mail on sign-in from a new device': 'Sign-in security', 'Cluster unavailable': 'Administrator notifications', 'Node unavailable': 'Administrator notifications', 'Pangolin unavailable': 'Administrator notifications' },
    settings: { Language: 'Appearance & language', 'Admin menu': 'Appearance & language', Effect: 'Appearance & language', Theme: 'Appearance & language', 'Service offline': 'Service notifications', 'Service online again': 'Service notifications', 'Actions in the search': ['Search', 'Suche'] }
  },
  user: {
    updates: { '*': ['Vulnerabilities', 'Schwachstellen'] },
    settings: { Language: 'Appearance & language', Effect: 'Appearance & language', Theme: 'Appearance & language', 'IP addresses': ['Features', 'Funktionen'], Racks: ['Features', 'Funktionen'], 'Service offline': ['Notifications', 'Benachrichtigungen'], 'Service online again': ['Notifications', 'Benachrichtigungen'], 'Maintenance announcements': ['Notifications', 'Benachrichtigungen'], 'Actions in the search': ['Search', 'Suche'] }
  }
};
const cardOf = (where, entry) => {
  const cards = CARDS[where]?.[entry.page];
  if (!cards) return '';
  const en = Array.isArray(entry.label) ? entry.label[0] : entry.label;
  return cards[en] || cards['*'] || ''; // a name or [en, de] where the page has its own German text
};

const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
const both = (pair) => (Array.isArray(pair) ? pair : [pair, pair]);
const textsOf = (pair) => {
  const [en, de] = both(pair);
  return [...new Set([en, de, translatePortalText(en, 'de')].map(norm).filter(Boolean))];
};

// 1.5.149: every result shows where it is ("Admin › Self-Service › Storage & limits"). Parts are the English
// names the page shows; in German they go through the same translation as the page, so both say the same.
export const deName = (pair, de) => {
  const [en, own] = both(pair);
  if (!de) return en;
  const shown = translatePortalText(en, 'de');
  return shown && shown !== en ? shown : own;
};
export function searchPath(parts, de) {
  // a section named like its tab is shown once
  return parts.filter(Boolean).map((part) => deName(part, de)).filter((name, index, all) => name !== all[index - 1]).join(' › ');
}
// names of the menu pages, for paths of results that lead to another view
const PAGE_NAMES = {
  admin: { selfservice: 'Self-Service', appstore: 'App Store', pangolin: 'Pangolin', clusters: 'Clusters', email: 'Email', healthdisplay: 'Dashboard', sso: 'Pocket ID', hermes: 'Orion', updates: 'Node updates', portalsettings: 'Portal settings', settings: 'User settings', pbs: 'Backup Server', backups: 'Backups', users: 'Users', groups: 'Groups' },
  user: { settings: 'Settings', services: 'Server', apps: 'Apps', appstore: 'App Store', 'public-access': 'Public Access', updates: 'Updates', backups: 'Backups' }
};
/** Path of a place that goToSetting opens ({ view, page, tab }). */
export function placePath(target, de) {
  if (!target) return '';
  const view = target.view === 'admin' ? 'admin' : 'user';
  return searchPath([view === 'admin' ? 'Admin' : '', PAGE_NAMES[view][target.page] || target.page, target.tab || '', target.card || ''], de);
}

// ---------------------------------------------------------------- jump ----
const JUMP_KEY = 'upc-setting-jump';
const visible = (element) => !!(element && element.isConnected && element.getClientRects().length);

function findTab(pair) {
  const wanted = textsOf(pair);
  return [...document.querySelectorAll('[role="tab"]')].find((tab) => {
    if (!visible(tab) || tab.closest('.global-search-backdrop')) return false;
    // the tab text without counters ("Publications 3")
    const own = norm([...tab.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.nodeValue).join(' '));
    return wanted.includes(own) || wanted.includes(norm(tab.textContent)) || wanted.includes(norm(tab.textContent).replace(/\s*\d+$/, ''));
  }) || null;
}

const LABEL_SELECTOR = 'label > span, label, legend, strong, h2, h3, h4, dt, th';
const HOLDER_SELECTOR = '.switch-card, .settings-v8-row, .patch-security-row, label, .pg-row, .pg-field, .settings-v8-section, .section-card, section';

// 1.5.153: a field in a settings tab that is not shown right now: show the tab, the caller tries again
function revealHiddenTab(spec) {
  const wanted = new Set([spec.label, ...(spec.alt || [])].filter((pair) => pair && both(pair)[0]).flatMap(textsOf));
  const byId = spec.section ? document.getElementById(`${spec.section}-title`) || document.getElementById(spec.section) : null;
  const element = byId || [...document.querySelectorAll('.settings-v8-tabpanel[hidden]')].flatMap((panel) => [...panel.querySelectorAll(LABEL_SELECTOR)]).find((item) => wanted.has(norm(item.textContent)));
  if (!element?.closest('.settings-v8-tabpanel[hidden]')) return false;
  element.dispatchEvent(new CustomEvent('upc-show-settings-tab', { bubbles: true }));
  return true;
}

function findField(spec) {
  const pairs = [spec.label, ...(spec.alt || [])].filter((pair) => both(pair)[0]);
  if (!pairs.length) return null;
  const wanted = new Set(pairs.flatMap(textsOf));
  const scope = document.querySelector('.portal-main') || document.querySelector('main') || document.body;
  const candidates = [...scope.querySelectorAll(LABEL_SELECTOR)].filter((element) => visible(element) && !element.closest('.global-search-backdrop'));
  const hit = candidates.find((element) => wanted.has(norm(element.textContent)))
    || candidates.find((element) => [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && wanted.has(norm(node.nodeValue))));
  if (!hit) return null;
  return hit.closest(HOLDER_SELECTOR) || hit;
}

function lightUp(element) {
  if (!element) return;
  element.scrollIntoView({ behavior: 'smooth', block: 'center' });
  // Only the field itself lights up (its own border in the accent colour), no extra frame around label and field.
  const control = element.matches('input, select, textarea, button, [role="tab"]') ? element : element.querySelector('input:not([type="hidden"]), select, textarea, [role="switch"], .portal-select-trigger, .toggle-clean');
  // a switch that is its own card: the card's border lights up (the card is the field there)
  const card = element.closest('.switch-card');
  const target = (card && control && control.matches('[role="switch"], .toggle-clean')) ? card : (control || element);
  // 1.5.153: a whole block without its own border (e.g. "Tik updates") gets a frame around it instead:
  // theme rounding and the same gap to the content on all four sides (is-area in selfhosted.css)
  const area = target === element && !target.matches('input, select, textarea, button, [role="tab"], .switch-card, .portal-select-trigger');
  const HIT = ['upc-search-hit', 'is-area', 'is-area-pos', 'is-area-outline', 'is-area-frame'];
  target.classList.remove(...HIT);
  void target.offsetWidth; // restarts the animation when the same field is chosen twice
  target.classList.add('upc-search-hit');
  if (area) {
    // the frame is drawn by ::after; an element that already uses ::after gets an outline instead
    const free = getComputedStyle(target, '::after').content === 'none';
    target.classList.add('is-area', free ? 'is-area-frame' : 'is-area-outline');
    const style = getComputedStyle(target);
    if (free && style.position === 'static') target.classList.add('is-area-pos');
    // same gap to the content on every side, whatever padding the block has itself
    ['top', 'right', 'bottom', 'left'].forEach((side) => target.style.setProperty(`--upc-hit-pad-${side}`, style[`padding-${side}`] || '0px'));
  }
  window.setTimeout(() => {
    target.classList.remove(...HIT);
    ['top', 'right', 'bottom', 'left'].forEach((side) => target.style.removeProperty(`--upc-hit-pad-${side}`));
  }, 3200);
}

/** Opens the tab and lets the field light up. Waits up to 6 s for a page that is still loading. */
export function jumpToSetting(spec, tries = 50) {
  if (!spec || typeof document === 'undefined') return;
  if (spec.tab) {
    const tab = findTab(spec.tab);
    if (tab) {
      const next = { ...spec, tab: null, tabWanted: spec.tab };
      if (tab.getAttribute('aria-selected') !== 'true') {
        tab.click();
        window.setTimeout(() => jumpToSetting(next, tries), 160);
      } else {
        jumpToSetting(next, tries);
      }
      return;
    }
    // no tabs (yet): wait a moment for the page, then look for the field directly (some pages have no tabs there)
    if (tries > 30) { window.setTimeout(() => jumpToSetting(spec, tries - 1), 120); return; }
    spec = { ...spec, tab: null, tabWanted: spec.tab };
  }
  if (revealHiddenTab(spec) && tries > 0) { window.setTimeout(() => jumpToSetting(spec, tries - 1), 120); return; }
  if (spec.tabOnly) {
    const tab = spec.tabWanted ? findTab(spec.tabWanted) : null;
    if (tab) lightUp(tab);
    else if (tries > 0) window.setTimeout(() => jumpToSetting(spec, tries - 1), 120);
    return;
  }
  const byId = spec.section ? document.getElementById(`${spec.section}-title`) || document.getElementById(spec.section) : null;
  const target = findField(spec) || (byId ? byId.closest('section') || byId : null);
  if (target) { lightUp(target); return; }
  if (tries > 0) window.setTimeout(() => jumpToSetting(spec, tries - 1), 120);
}

/** For a jump into the other view (user view → administration): kept until that page runs it. */
export function queueSettingJump(spec) {
  try { window.sessionStorage.setItem(JUMP_KEY, JSON.stringify({ ...spec, at: Date.now() })); } catch (_) { /* storage off */ }
}

export function runQueuedSettingJump() {
  let spec = null;
  try {
    spec = JSON.parse(window.sessionStorage.getItem(JUMP_KEY) || 'null');
    window.sessionStorage.removeItem(JUMP_KEY);
  } catch (_) { spec = null; }
  if (spec && Date.now() - Number(spec.at || 0) < 30000) window.setTimeout(() => jumpToSetting(spec), 300);
}

export function scrollToSettingsSection(id) {
  jumpToSetting({ section: id, label: ['', ''] });
}

/** Search items for the settings sections. where: 'admin' or 'user'. openSettings(): shows the Settings page. */
// 1.5.94: entries marked portal open the admin Portal settings (openPortalSettings) instead.
export function settingsSearchItems({ where, de, openSettings, openPortalSettings, skip = [] }) {
  // 1.5.149: path = page › section as the page names it ("User settings › Pocket ID")
  const page = (entry) => (entry.portal && openPortalSettings ? 'Portal settings' : (where === 'admin' ? 'User settings' : 'Settings'));
  const heading = (entry) => {
    const head = SECTION_HEADS[entry.id];
    const en = head && !Array.isArray(head) && typeof head === 'object' ? head[where] : head;
    if (Array.isArray(en)) return en[0] !== entry.en ? en : '';
    return en && en !== entry.en ? [en, translatePortalText(en, 'de')] : '';
  };
  return ENTRIES.filter((entry) => entry.where.includes(where) && !skip.includes(entry.id)).map((entry) => ({
    id: `setting-${entry.id}`,
    label: de ? entry.de : entry.en,
    description: searchPath([page(entry), SECTION_TABS[entry.id], heading(entry)], de),
    category: de ? 'Einstellung' : 'Setting',
    group: 'setting',
    icon: SlidersIcon,
    keywords: `${entry.en} ${entry.de} ${entry.keys} settings einstellungen`,
    onSelect: () => { (entry.portal && openPortalSettings ? openPortalSettings : openSettings)(); window.setTimeout(() => scrollToSettingsSection(entry.id), 150); }
  }));
}

/**
 * 1.5.149: single settings of all menus.
 * pages: [{ key, label }] of the menu that is shown (hidden pages give no results).
 * open(key): shows the page. root: first part of the path ('Admin' or '').
 * crossView: the entries belong to the other view; open(key) leaves the page and the jump runs there.
 */
export function pageSettingsSearchItems({ where, de, personal, pages = [], open, root = '', crossView = false, idPrefix = '' }) {
  const pageLabel = new Map(pages.map((page) => [page.key, page.label]));
  const pageIcon = new Map(pages.map((page) => [page.key, page.icon]));
  const tr = (en) => (de ? translatePortalText(en, 'de') : en);
  return (PAGE_SETTINGS[where] || [])
    .map((entry, index) => ({ entry, index }))
    .filter(({ entry }) => pageLabel.has(entry.page))
    .filter(({ entry }) => !entry.only || (entry.only === 'personal') === !!personal)
    .map(({ entry, index }) => {
      const [en, ownDe] = both(entry.label);
      // the German name as the page shows it (DOM translation), so search and page say the same
      const shownDe = translatePortalText(en, 'de');
      const deLabel = shownDe && shownDe !== en ? shownDe : ownDe;
      const path = [root, tr(pageLabel.get(entry.page)), entry.tab ? deName(entry.tab, de) : '', deName(cardOf(where, entry), de)].filter((name, index, all) => name && name !== all[index - 1]).join(' › ');
      const spec = { tab: entry.tab, label: entry.label, alt: entry.alt, section: entry.section, tabOnly: entry.tabOnly };
      return {
        id: `${idPrefix}pset-${where}-${entry.page}-${index}`,
        label: de ? deLabel : en,
        description: path,
        category: de ? 'Einstellung' : 'Setting',
        group: 'setting',
        icon: SlidersIcon,
        tileIcon: typeof pageIcon.get(entry.page) === 'function' ? pageIcon.get(entry.page) : undefined, // favourite tile: icon of the page
        keywords: `${en} ${deLabel} ${ownDe} ${entry.keys} ${path} ${entry.tab ? entry.tab.join(' ') : ''}`,
        onSelect: () => {
          if (crossView) { queueSettingJump(spec); open(entry.page); return; }
          open(entry.page);
          window.setTimeout(() => jumpToSetting(spec), 180);
        }
      };
    });
}

/** Admin pages that the menu of the administration shows (for entries from the user view). */
export function adminPagesFor({ personal, edition = 'upc', backupCenter = true }) {
  const hidden = personal ? (edition === 'upc' ? ['users', 'groups', 'maintenance', 'updates'] : ['users', 'groups', 'selfservice', 'maintenance', 'updates']) : [];
  return [
    ['selfservice', 'Self-Service'], ['appstore', 'App Store'], ['pangolin', 'Pangolin'], ['healthdisplay', 'Dashboard'], ['sso', 'Pocket ID'],
    ['hermes', 'Orion'], ['email', 'Email'], ['updates', 'Node updates'], ['portalsettings', 'Portal settings'],
    ...(backupCenter ? [['pbs', 'Backup Server']] : [])
  ].filter(([key]) => !hidden.includes(key)).map(([key, label]) => ({ key, label }));
}

/**
 * 1.5.149: something is hidden or does not work because a setup is missing. In the search the entry
 * says why and leads straight to the place.
 */
export function setupHintItem({ id, de, title, reason, goLabel, keys = '', go, place = '' }) {
  return {
    id: `hint-${id}`,
    label: title,
    description: place ? `${place} · ${reason}` : reason, // place: where the button leads
    category: de ? 'Nicht eingerichtet' : 'Not set up',
    group: 'hint',
    icon: AlertIcon,
    hint: reason,
    goLabel,
    keywords: `${title} ${keys} nicht eingerichtet not set up setup einrichten`,
    onSelect: go
  };
}

/**
 * 1.5.149: open a setting from anywhere (a hint on a page, the search). view: 'admin' or 'user'.
 * In the same view the tab changes and the field lights up; in the other view the jump runs after loading.
 */
export function goToSetting(navigate, { view = 'admin', page, ...spec }) {
  const base = view === 'admin' ? '/admin' : '/dashboard';
  const inAdmin = window.location.pathname.startsWith('/admin');
  const here = view === 'admin' ? inAdmin : !inAdmin;
  const url = page && page !== 'dashboard' ? `${base}?tab=${encodeURIComponent(page)}` : base;
  if (here) {
    navigate(url);
    window.setTimeout(() => jumpToSetting(spec), 250);
  } else {
    queueSettingJump(spec);
    navigate(url);
  }
}

/**
 * 1.5.149: why users do not see the App Store (same checks as eligibleClusters in the backend) and where to fix it.
 * data: answer of GET /admin/app-store/settings. Returns null when the App Store is available.
 */
export function appStoreSetupProblem(data, de) {
  if (!data) return null;
  const settings = data.settings || {};
  const clusters = Array.isArray(data.clusters) ? data.clusters : [];
  const chosen = clusters.filter((cluster) => (settings.clusterIds || []).map(Number).includes(Number(cluster.id)));
  if (!settings.enabled) return { reason: de ? 'Der App Store ist ausgeschaltet.' : 'The App Store is switched off.', goLabel: de ? 'App Store einschalten' : 'Turn on the App Store', target: { view: 'admin', page: 'appstore', label: ['Enable App Store', 'App Store aktivieren'] } };
  if (!chosen.length) return { reason: de ? 'Für Apps ist noch kein Cluster gewählt.' : 'No cluster is chosen for apps yet.', goLabel: de ? 'Cluster wählen' : 'Choose a cluster', target: { view: 'admin', page: 'appstore', label: ['Clusters', 'Cluster'] } };
  const ready = chosen.filter((cluster) => cluster.selfService && cluster.poolConfigured !== false && cluster.vmidConfigured !== false);
  if (ready.length) return null;
  const noPool = chosen.find((cluster) => cluster.selfService && cluster.poolConfigured === false);
  if (noPool) return { reason: de ? `Apps brauchen für den Cluster ${noPool.name} einen IP-Pool.` : `Apps need an IP pool for the cluster ${noPool.name}.`, goLabel: de ? 'IP-Pool einrichten' : 'Set up the IP pool', target: { view: 'admin', page: 'selfservice', tab: ['Network & IDs', 'Netzwerk & IDs'], label: ['IP from', 'IP von'] } };
  const noVmid = chosen.find((cluster) => cluster.selfService && cluster.vmidConfigured === false);
  if (noVmid) return { reason: de ? `Apps brauchen für den Cluster ${noVmid.name} einen VMID-Bereich.` : `Apps need a VMID range for the cluster ${noVmid.name}.`, goLabel: de ? 'VMID-Bereich einrichten' : 'Set up the VMID range', target: { view: 'admin', page: 'selfservice', tab: ['Network & IDs', 'Netzwerk & IDs'], label: ['VMID from', 'VMID von'] } };
  return { reason: de ? 'Für den gewählten Cluster ist Self-Service aus.' : 'Self-service is off for the chosen cluster.', goLabel: de ? 'Cluster öffnen' : 'Open clusters', target: { view: 'admin', page: 'clusters' } };
}
