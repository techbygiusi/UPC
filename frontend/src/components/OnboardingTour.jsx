import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { userApi } from '../services/api';
import { readStoredLanguage } from './LanguageSwitch';
import { findSettingTab } from '../utils/settingsSearch';
import { withAssistantName } from '../i18n';
import { CheckIcon, SearchIcon, BookIcon } from './Icons';
import '../styles/onboarding.css';

/**
 * 1.5.156: setup tour after sign-in (UPC only). After every sign-in a
 * popup walks step by step through the menus the portal needs and shows for every step whether it is
 * set up. It comes back after each sign-in until "Don't show again"; "Done" and "Set up" only hide it
 * until the next sign-in ("Set up" leaves "Continue tour" at the bottom right). Not on phones (below
 * 761 px). ONBOARDING=0 switches it off. The search starts it again ("Setup tour").
 */
const MIN_WIDTH = 761;
const OK = 'ok';
const OPEN = 'open';
const SESSION_KEY = 'upc-onboarding-session';
export const ONBOARDING_START_EVENT = 'upc-onboarding-start';

const readSession = (userId) => {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(SESSION_KEY) || 'null');
    return value && Number(value.user) === Number(userId) ? value : null;
  } catch (_) { return null; }
};
const writeSession = (userId, value) => {
  try { window.sessionStorage.setItem(SESSION_KEY, JSON.stringify({ ...value, user: userId })); } catch (_) { /* storage unavailable */ }
};
export const clearOnboardingSession = () => {
  try { window.sessionStorage.removeItem(SESSION_KEY); } catch (_) { /* storage unavailable */ }
};

const T = (de, en) => ({ de, en });

/** The steps; the state of each comes from GET /user/onboarding. */
function buildSteps(data) {
  if (!data) return [];
  const personal = data.mode === 'personal';
  const s = data.steps || {};
  if (data.role !== 'admin') {
    return [
      { id: 'welcome', center: true },
      { id: 'search', target: 'search', short: T('Suche', 'Search'), eyebrow: T('Suche', 'Search'), title: T('Alles über die Suche', 'Everything through the search'), path: T('Oben auf jeder Seite · Ctrl K', 'Top of every page · Ctrl K'), text: T('Mit Ctrl K findest du Server, Apps, Seiten und jede Einstellung. Unter jedem Treffer steht, wo er liegt.', 'Ctrl K finds servers, apps, pages and every setting. Each result shows where it is.'), search: true },
      { id: 'services', view: 'user', page: 'services', card: 'first', eyebrow: T('Server', 'Server'), title: T('Deine Server', 'Your servers'), path: T('Server', 'Server'), text: T('Hier erstellst du Container und VMs im Rahmen, den der Administrator freigegeben hat, und öffnest Konsole, Dateien und Backups.', 'Create containers and VMs within the limits the administrator allows, and open console, files and backups.'), state: s.services },
      { id: 'appstore', view: 'user', page: 'appstore', card: 'first', eyebrow: T('App Store', 'App Store'), title: T('Apps mit einem Klick', 'Apps in one click'), path: T('App Store', 'App Store'), text: T('Fertige Apps wie Nextcloud oder Immich installieren. Fortschritt und Log stehen im Installationsfenster.', 'Install ready-made apps such as Nextcloud or Immich. Progress and log are shown in the installation window.'), state: s.appstore },
      { id: 'public', view: 'user', page: 'public-access', card: 'first', eyebrow: T('Öffentlicher Zugriff', 'Public Access'), title: T('Öffentlich erreichbar machen', 'Make it reachable from the internet'), path: T('Öffentlicher Zugriff', 'Public Access'), text: T('Eine App unter einer eigenen Adresse im Internet veröffentlichen. Das läuft über Pangolin des Administrators.', 'Publish an app under its own address on the internet. This runs through the administrator’s Pangolin.'), state: s.public },
      { id: 'security', view: 'user', page: 'settings', section: 'account-mfa-settings', eyebrow: T('Einstellungen', 'Settings'), title: T('Konto absichern', 'Secure your account'), path: T('Einstellungen › Zwei-Faktor-Anmeldung', 'Settings › Two-factor authentication'), text: T('Zwei-Faktor-Anmeldung einschalten, SSH-Schlüssel hinterlegen und das Theme wählen.', 'Turn on two-factor authentication, add SSH keys and choose your theme.'), state: s.security },
      { id: 'end', center: true }
    ];
  }
  const net = s['ss-net'] || {};
  return [
    { id: 'welcome', center: true },
    { id: 'search', target: 'search', short: T('Suche', 'Search'), eyebrow: T('Suche', 'Search'), title: T('Erst mal: die Suche', 'First of all: the search'), path: T('Oben auf jeder Seite · Ctrl K', 'Top of every page · Ctrl K'), text: T('Mit Ctrl K erreichst du jede Seite und jede einzelne Einstellung, ohne die Menüs zu kennen. Unter jedem Treffer steht der Pfad, ein Klick öffnet Seite und Reiter und lässt das Feld kurz aufleuchten.', 'Ctrl K reaches every page and every single setting without knowing the menus. Each result shows its path; a click opens page and tab and lets the field light up for a moment.'), search: true },
    { id: 'clusters', view: 'admin', page: 'clusters', event: 'upc-onboarding-open-tiks', card: T('Tiks', 'Tiks'), short: T('Cluster und Tiks', 'Clusters and Tiks'), eyebrow: T('Proxmox anbinden', 'Connect Proxmox'), title: T('Cluster und Tiks', 'Clusters and Tiks'), path: T('Admin › Cluster › Cluster bearbeiten › Tiks', 'Admin › Clusters › Edit cluster › Tiks'), text: T('Tiks sind kleine Helfer auf jedem Proxmox-Node. UPC braucht sie für Node-Updates, Arbeiten in Containern und App-Installationen.', 'Tiks are small helpers on every Proxmox node. UPC needs them for node updates, work inside containers and app installations.'), points: [T('Befehl anklicken, er wird kopiert', 'Click the command, it is copied'), T('Auf jedem Node in der Shell ausführen', 'Run it in the shell of every node'), T('Der Tik meldet sich hier mit seiner Version', 'The Tik reports here with its version')], state: s.clusters },
    { id: 'ss-net', view: 'admin', page: 'selfservice', tab: T('Netzwerk und IDs', 'Network & IDs'), card: 'first', short: T('Netzwerk und IDs', 'Network and IDs'), eyebrow: T('Self-Service', 'Self-Service'), title: T('Netzwerk und IDs', 'Network and IDs'), path: T('Admin › Self-Service › Netzwerk und IDs', 'Admin › Self-Service › Network & IDs'), text: personal ? T('VMID-Bereich, IP-Pool, Gateway und Bridge für neue Container. Der IP-Pool ist optional, der App Store braucht ihn aber.', 'VMID range, IP pool, gateway and bridge for new containers. The IP pool is optional, but the App Store needs it.') : T('Damit Benutzer selbst Server anlegen können: VMID-Bereich, IP-Pool, Gateway und Bridge.', 'So users can create servers themselves: VMID range, IP pool, gateway and bridge.'), state: net },
    { id: 'ss-storage', view: 'admin', page: 'selfservice', tab: T('Speicher und Limits', 'Storage & limits'), card: 'first', short: T('Speicher und Limits', 'Storage and limits'), eyebrow: T('Self-Service', 'Self-Service'), title: T('Speicher und Limits', 'Storage and limits'), path: T('Admin › Self-Service › Speicher und Limits', 'Admin › Self-Service › Storage & limits'), text: T('Wo neue Disks und Vorlagen liegen und wie viele Kerne, RAM und Speicher ein Server höchstens bekommt.', 'Where new disks and templates are stored and how many cores, RAM and disk a server gets at most.'), state: s['ss-storage'] },
    { id: 'ss-rdp', view: 'admin', page: 'selfservice', tab: T('Remote-Desktop-Gateway', 'Remote desktop gateway'), card: 'first', short: T('Remote-Desktop-Gateway', 'Remote desktop gateway'), eyebrow: T('Self-Service', 'Self-Service'), title: T('Remote-Desktop-Gateway', 'Remote desktop gateway'), path: T('Admin › Self-Service › Remote-Desktop-Gateway', 'Admin › Self-Service › Remote desktop gateway'), text: T('Für Windows-VMs: Die Konsole öffnet dann Remote Desktop statt nur den Bildschirm. Ohne Gateway nutzt UPC den eigenen guacd, das reicht im selben Netz.', 'For Windows VMs: the console then opens remote desktop instead of only the screen. Without a gateway UPC uses its own guacd, which is enough in the same network.'), state: s['ss-rdp'] },
    ...(!personal ? [{ id: 'ss-fw', view: 'admin', page: 'selfservice', tab: T('Firewall-Isolierung', 'Firewall isolation'), card: 'first', short: T('Firewall-Isolierung', 'Firewall isolation'), eyebrow: T('Self-Service', 'Self-Service'), title: T('Firewall-Isolierung', 'Firewall isolation'), path: T('Admin › Self-Service › Firewall-Isolierung', 'Admin › Self-Service › Firewall isolation'), text: T('Trennt die Server der Benutzer voneinander. UPC setzt nur eigene Regeln mit dem Kommentar UPC: und löscht nur diese.', 'Separates the servers of the users from each other. UPC only sets its own rules with the comment UPC: and only deletes those.'), state: s['ss-fw'] }] : []),
    { id: 'pangolin', view: 'admin', page: 'pangolin', tab: T('Verbindung', 'Connection'), card: 'first', short: T('Pangolin', 'Pangolin'), eyebrow: T('Integrationen', 'Integrations'), title: T('Pangolin für öffentlichen Zugriff', 'Pangolin for public access'), path: T('Admin › Pangolin › Verbindung', 'Admin › Pangolin › Connection'), text: T('Verbinde deinen Pangolin-Server, damit Apps und das Portal unter einer eigenen Domain erreichbar sind. Danach unter „Routing und Domain“ die Domain wählen.', 'Connect your Pangolin server so apps and the portal are reachable under your own domain. Then choose the domain under “Routing and domain”.'), state: s.pangolin },
    { id: 'signin', view: 'admin', page: 'sso', card: 'first', short: T('Anmeldung', 'Sign-in'), eyebrow: T('Sicherheit', 'Security'), title: T('Anmeldung absichern', 'Secure the sign-in'), path: T('Admin › Pocket ID oder Benutzereinstellungen › Zwei-Faktor-Anmeldung', 'Admin › Pocket ID or User settings › Two-factor authentication'), text: T('Sichere die Anmeldung mit einem der beiden Wege ab: Pocket ID (Passkey über deinen Pocket-ID-Server) oder Zwei-Faktor-Anmeldung (MFA) mit einer Authenticator-App. Einer reicht.', 'Secure the sign-in in one of two ways: Pocket ID (passkey through your Pocket ID server) or two-factor authentication (MFA) with an authenticator app. One is enough.'), points: [T('Pocket ID: hier verbinden', 'Pocket ID: connect it here'), T('MFA: unter Benutzereinstellungen › Zwei-Faktor-Anmeldung einschalten', 'MFA: turn it on under User settings › Two-factor authentication')], state: s.signin },
    ...(!personal ? [{ id: 'users', view: 'admin', page: 'users', card: 'first', short: T('Erster Benutzer', 'First user'), eyebrow: T('Share with friends', 'Share with friends'), title: T('Lege deinen ersten Benutzer an', 'Create your first user'), path: T('Admin › Benutzer', 'Admin › Users'), text: T('Lade den ersten Freund ein: Name und E-Mail eintragen, er bekommt eine Mail mit dem Link zum Passwort. Danach kannst du Gruppen anlegen und festlegen, wer wie viel Self-Service bekommt.', 'Invite your first friend: enter name and email, they get a mail with the link to set the password. Then create groups and decide who gets how much self-service.'), points: [T('Unten rechts in der Liste „Benutzer anlegen“', '“Add user” at the bottom right of the list'), T('Name, E-Mail und Gruppe wählen', 'Choose name, email and group'), T('Die Einladung geht per Mail raus', 'The invitation goes out by mail')], state: s.users }] : []),
    { id: 'pbs', view: 'admin', page: 'pbs', card: 'first', short: T('Backup Server', 'Backup Server'), eyebrow: T('Infrastruktur', 'Infrastructure'), title: T('Backup Server', 'Backup Server'), path: T('Admin › Backup Server', 'Admin › Backup Server'), text: T('Proxmox Backup Server anbinden, dann zeigt das Backup Center Läufe, Speicherplatz und Wiederherstellungen.', 'Connect Proxmox Backup Server; the Backup Center then shows runs, space and restores.'), state: s.pbs },
    { id: 'appstore', view: 'admin', page: 'appstore', card: 'first', short: T('App Store', 'App Store'), eyebrow: T('Plattform', 'Platform'), title: T('App Store', 'App Store'), path: T('Admin › App Store', 'Admin › App Store'), text: T('Cluster für den App Store wählen und Apps freigeben. Er erscheint im Menü, sobald ein gewählter Cluster einen IP-Pool hat.', 'Choose clusters for the App Store and approve apps. It shows up in the menu as soon as a chosen cluster has an IP pool.'), state: s.appstore },
    { id: 'email', view: 'admin', page: 'email', card: 'first', short: T('E-Mail', 'Email'), eyebrow: T('Integrationen', 'Integrations'), title: T('E-Mail', 'Email'), path: T('Admin › E-Mail', 'Admin › Email'), text: T('Über diesen Zugang schickt UPC Warnungen, zum Beispiel wenn ein Node neu gestartet werden muss.', 'UPC sends warnings through this account, for example when a node needs a restart.'), state: s.email },
    { id: 'hermes', view: 'admin', page: 'hermes', card: 'first', short: T('Orion', 'Orion'), eyebrow: T('Integrationen', 'Integrations'), title: T('Orion, dein Admin-Assistent', 'Orion, your admin assistant'), path: T('Admin › Orion', 'Admin › Orion'), text: T('Orion beantwortet Fragen zum Portal und erledigt Aufgaben nur mit den Rechten, die du hier einzeln freigibst.', 'Orion answers questions about the portal and does tasks only with the permissions you grant here one by one.'), state: s.hermes },
    ...(personal ? [{ id: 'features', view: 'user', page: 'settings', section: 'settings-features', short: T('IP-Adressen und Racks', 'IP addresses and racks'), eyebrow: T('Only for me', 'Only for me'), title: T('IP-Adressen und Racks', 'IP addresses and racks'), path: T('Einstellungen › Funktionen', 'Settings › Features'), text: T('Nur bei „Only for me“: deine Netze mit allen Adressen und deine Racks mit den Geräten. Hier einschalten, dann erscheinen sie im Menü.', 'Only in “Only for me”: your networks with all addresses and your racks with their devices. Switch them on here and they appear in the menu.'), state: s.features }] : []),
    { id: 'end', center: true }
  ];
}

function infoText(step, lang) {
  const st = step.state || {};
  const de = lang === 'de';
  switch (step.id) {
    case 'clusters':
      if (!st.clusters) return de ? 'Noch kein Cluster verbunden' : 'No cluster connected yet';
      return de ? `${st.connected} von ${st.total} Nodes mit Tik` : `${st.connected} of ${st.total} nodes with a Tik`;
    case 'ss-net':
      if (!st.selfService) return de ? 'Kein Cluster mit Self-Service' : 'No cluster with self-service';
      if (st.vmidMissing) return de ? 'VMID-Bereich fehlt' : 'VMID range is missing';
      if (st.poolMissing) return de ? 'IP-Pool fehlt, der App Store bleibt ausgeblendet' : 'IP pool is missing, the App Store stays hidden';
      return '';
    case 'ss-storage':
      if (!st.storage) return de ? 'Kein Cluster mit Self-Service' : 'No cluster with self-service';
      return `${st.storage} · ${st.cores} ${de ? 'Kerne' : 'cores'} · ${Math.round(st.memoryMb / 1024)} GB RAM · ${st.diskGb} GB`;
    case 'signin':
      if (st.mfa) return de ? 'Zwei-Faktor-Anmeldung ist aktiv' : 'Two-factor authentication is active';
      if (st.pocketId) return de ? 'Pocket ID ist verbunden' : 'Pocket ID is connected';
      return '';
    case 'users':
      return st.users ? (de ? `${st.users} Benutzer · ${st.groups} Gruppen` : `${st.users} users · ${st.groups} groups`) : (de ? 'Noch kein Benutzer außer dir' : 'No user besides you yet');
    case 'appstore':
      if (st.reason === 'off') return de ? 'Der App Store ist ausgeschaltet' : 'The App Store is switched off';
      if (st.reason === 'no-cluster') return de ? 'Noch kein Cluster gewählt' : 'No cluster chosen yet';
      if (st.reason === 'pool') return de ? 'Wartet auf den IP-Pool aus Self-Service' : 'Waiting for the IP pool from Self-Service';
      return '';
    case 'pbs':
      return st.servers ? (de ? `${st.servers} verbunden` : `${st.servers} connected`) : '';
    case 'services':
      return st.servers !== undefined ? (de ? `${st.servers} Server` : `${st.servers} servers`) : '';
    case 'security':
      return st.mfa ? '' : (de ? 'Zwei-Faktor-Anmeldung ist aus' : 'Two-factor authentication is off');
    default:
      return '';
  }
}

function Badge({ state, lang }) {
  const de = lang === 'de';
  if (state === OK) return <span className="status-badge success upc-tour-badge">{de ? 'Eingerichtet' : 'Set up'}</span>;
  if (state === OPEN) return <span className="status-badge warning upc-tour-badge">{de ? 'Offen' : 'Open'}</span>;
  return <span className="status-badge neutral upc-tour-badge">{de ? 'Optional' : 'Optional'}</span>;
}

const visible = (el) => !!(el && el.isConnected && el.getClientRects().length && el.getBoundingClientRect().width > 0);
const norm = (value) => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();

function findCard(step, lang) {
  const main = document.querySelector('.portal-main') || document.querySelector('main');
  if (!main) return null;
  if (step.section) {
    // SettingsSection puts the id on its heading (<id>-title), other cards carry it themselves
    const byId = document.getElementById(step.section) || document.getElementById(`${step.section}-title`);
    if (visible(byId)) return byId.closest('.settings-v8-section, .section-card') || byId;
  }
  if (!step.card) return null;
  let cards = [...main.querySelectorAll('.section-card, .settings-v8-section, .pg-panel, .svc-panel, .panel-card')].filter(visible);
  // on a page with tabs the card of the step is the first one below the tab bar
  const tab = step.tab ? findSettingTab([step.tab.en, step.tab.de]) : null;
  if (visible(tab)) {
    const below = tab.getBoundingClientRect().bottom - 2;
    cards = cards.filter((card) => card.getBoundingClientRect().top >= below);
  }
  if (step.card === 'first') return cards[0] || null;
  const wanted = [norm(step.card.de), norm(step.card.en)];
  return cards.find((card) => {
    const head = card.querySelector('h2, h3');
    return head && wanted.includes(norm(head.textContent));
  }) || null;
}

function findTargets(step, lang) {
  if (!step || step.center) return [];
  if (step.target === 'search') {
    const search = document.querySelector('.portal-topbar-search-wrap');
    return visible(search) ? [search] : [];
  }
  const list = [];
  const nav = document.querySelector(`.portal-nav-item[data-nav-key="${step.page}"]`);
  if (visible(nav)) list.push(nav);
  if (step.tab) {
    const tab = findSettingTab([step.tab.en, step.tab.de]);
    if (visible(tab)) list.push(tab);
  }
  const card = focusOf(findCard(step, lang));
  if (card) list.push(card);
  return list;
}

/** A card taller than about half the screen is shown by its heading, so the popup finds room next to it. */
function focusOf(card) {
  if (!card) return null;
  if (card.getBoundingClientRect().height <= window.innerHeight * 0.38) return card;
  const header = card.querySelector(':scope > .section-card-header, :scope > header, :scope > .settings-v8-section-head');
  if (visible(header)) return header;
  const head = card.querySelector('h2, h3');
  const block = head ? (head.closest('header, .section-card-header') || head.parentElement) : null;
  if (visible(block) && block !== card) return block;
  // without a heading: keep a medium card whole, leave out a very tall one (the menu entry and the tab show the way)
  return card.getBoundingClientRect().height <= window.innerHeight * 0.6 ? card : null;
}

const PAD = 6;
const GAP = 16;
const EDGE = 16;

function placePopup(step, holes, size, viewport) {
  const { w: vw, h: vh } = viewport;
  const fit = (left, top) => left >= EDGE && top >= EDGE && left + size.w <= vw - EDGE && top + size.h <= vh - EDGE;
  const clampTop = (top) => Math.max(EDGE, Math.min(top, vh - size.h - EDGE));
  const clampLeft = (left) => Math.max(EDGE, Math.min(left, vw - size.w - EDGE));
  if (!holes.length) return { left: vw - size.w - 24, top: vh - size.h - 24 };
  const anchor = holes[holes.length - 1];
  if (step.target === 'search') return { left: clampLeft(anchor.x), top: clampTop(anchor.y + anchor.h + GAP) };
  const right = { left: anchor.x + anchor.w + GAP, top: clampTop(anchor.y) };
  if (fit(right.left, right.top)) return right;
  const below = { left: clampLeft(anchor.x + anchor.w - size.w), top: anchor.y + anchor.h + GAP };
  if (fit(below.left, below.top)) return below;
  const above = { left: clampLeft(anchor.x + anchor.w - size.w), top: anchor.y - GAP - size.h };
  if (fit(above.left, above.top)) return above;
  const left = { left: anchor.x - GAP - size.w, top: clampTop(anchor.y) };
  if (fit(left.left, left.top)) return left;
  // Nothing fits cleanly: take the spot that covers the least of the highlights.
  const covered = (c) => holes.reduce((sum, h) => {
    const w = Math.min(c.left + size.w, h.x + h.w) - Math.max(c.left, h.x);
    const hh = Math.min(c.top + size.h, h.y + h.h) - Math.max(c.top, h.y);
    return sum + (w > 0 && hh > 0 ? w * hh : 0);
  }, 0);
  const candidates = [
    { left: clampLeft(below.left), top: clampTop(below.top) },
    { left: clampLeft(above.left), top: clampTop(above.top) },
    { left: clampLeft(right.left), top: clampTop(right.top) },
    { left: clampLeft(left.left), top: clampTop(left.top) },
    { left: vw - size.w - 24, top: vh - size.h - 24 },
  ];
  return candidates.reduce((best, c) => (covered(c) < covered(best) ? c : best), candidates[0]);
}

export default function OnboardingTour() {
  const { user, isAuthenticated, applyUserPatch } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [lang, setLang] = useState(readStoredLanguage());
  const [wide, setWide] = useState(() => (typeof window === 'undefined' ? true : window.innerWidth >= MIN_WIDTH));
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(false);
  const [paused, setPaused] = useState(false);
  const [step, setStep] = useState(0);
  const [holes, setHoles] = useState([]);
  const [pos, setPos] = useState(null);
  const [busy, setBusy] = useState(false);
  const popRef = useRef(null);
  const holesKey = useRef('');
  const de = lang === 'de';

  const edition = user?.edition?.id || 'upc';
  const featureOn = user?.features?.onboarding === true;
  const onPortalPage = /^\/(dashboard|admin)\/?$/.test(location.pathname);
  const eligible = isAuthenticated && !!user && !user.mfaSetupRequired && edition === 'upc' && onPortalPage;

  useEffect(() => {
    const onLang = (event) => setLang(event?.detail?.language || readStoredLanguage());
    const onResize = () => setWide(window.innerWidth >= MIN_WIDTH);
    window.addEventListener('portal-language-change', onLang);
    window.addEventListener('resize', onResize);
    return () => { window.removeEventListener('portal-language-change', onLang); window.removeEventListener('resize', onResize); };
  }, []);

  const load = useCallback(async () => {
    try {
      const response = await userApi.getOnboarding();
      setData(response.data?.available ? response.data : null);
      return response.data;
    } catch (_) {
      setData(null);
      return null;
    }
  }, []);

  // after sign-in: show unless "Don't show again" or already closed in this session
  useEffect(() => {
    if (!eligible || !featureOn || data) return;
    const session = readSession(user.id);
    if (session?.closed) return;
    let cancelled = false;
    load().then((result) => {
      if (cancelled || !result?.available || result.hidden) return;
      if (session?.paused !== undefined) { setStep(Number(session.paused) || 0); setPaused(true); setOpen(false); return; }
      setStep(0); setOpen(true);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [eligible, featureOn, user?.id]);

  // started again from the search
  useEffect(() => {
    const start = async () => {
      if (!eligible || window.innerWidth < MIN_WIDTH) return;
      const result = await load();
      if (!result?.available) return;
      writeSession(user.id, {});
      setPaused(false); setStep(0); setOpen(true);
    };
    window.addEventListener(ONBOARDING_START_EVENT, start);
    return () => window.removeEventListener(ONBOARDING_START_EVENT, start);
  }, [eligible, load, user?.id]);

  // user pages this account does not have (e.g. Public Access without a publishing cluster) drop out of the tour
  const [skip, setSkip] = useState('');
  useEffect(() => {
    if (!open || location.pathname.replace(/\/$/, '') !== '/dashboard') return undefined;
    const check = () => {
      if (!document.querySelector('.portal-nav-item[data-nav-key]')) return;
      const missing = buildSteps(data).filter((item) => item.view === 'user' && item.page && !document.querySelector(`.portal-nav-item[data-nav-key="${item.page}"]`)).map((item) => item.id).join(',');
      setSkip((value) => (value === missing ? value : missing));
    };
    check();
    const id = window.setInterval(check, 600);
    return () => window.clearInterval(id);
  }, [open, data, location.pathname]);
  const steps = useMemo(() => { const gone = skip ? skip.split(',') : []; return buildSteps(data).filter((item) => !gone.includes(item.id)); }, [data, skip]);
  const current = steps[Math.min(step, Math.max(steps.length - 1, 0))];
  const show = eligible && wide && !!data && steps.length > 0;

  // open the page of the step
  useEffect(() => {
    if (!show || !open || !current || current.center || !current.view) return;
    const base = current.view === 'admin' ? '/admin' : '/dashboard';
    const params = new URLSearchParams(location.search);
    const here = location.pathname.replace(/\/$/, '') === base && (params.get('tab') || '') === (current.page === 'hermes' ? 'orion' : current.page);
    if (!here) navigate(`${base}?tab=${encodeURIComponent(current.page === 'hermes' ? 'orion' : current.page)}`);
    const timers = [];
    if (current.event) timers.push(window.setTimeout(() => window.dispatchEvent(new CustomEvent(current.event)), here ? 60 : 500));
    if (current.tab) {
      [350, 800, 1500].forEach((delay) => timers.push(window.setTimeout(() => {
        const tab = findSettingTab([current.tab.en, current.tab.de]);
        if (tab && tab.getAttribute('aria-selected') !== 'true') tab.click();
      }, delay)));
    }
    return () => timers.forEach((id) => window.clearTimeout(id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [show, open, current?.id]);

  // measure the highlighted areas and place the popup; follows scrolling, resizing and late content
  const measure = useCallback(() => {
    if (!current) return;
    const targets = findTargets(current, lang);
    const next = targets.map((el) => {
      const r = el.getBoundingClientRect();
      return { x: Math.round(r.left - PAD), y: Math.round(r.top - PAD), w: Math.round(r.width + PAD * 2), h: Math.round(r.height + PAD * 2) };
    });
    const key = JSON.stringify(next);
    if (key !== holesKey.current) { holesKey.current = key; setHoles(next); }
    const pop = popRef.current;
    if (pop && !current.center) {
      const r = pop.getBoundingClientRect();
      const place = placePopup(current, next, { w: r.width, h: r.height }, { w: window.innerWidth, h: window.innerHeight });
      setPos((old) => (old && old.left === Math.round(place.left) && old.top === Math.round(place.top) ? old : { left: Math.round(place.left), top: Math.round(place.top) }));
    }
  }, [current, lang]);

  useLayoutEffect(() => {
    if (!show || !open) return undefined;
    setPos(null); holesKey.current = '';
    measure();
    const timer = window.setInterval(measure, 200);
    const scrolled = () => measure();
    window.addEventListener('scroll', scrolled, true);
    window.addEventListener('resize', scrolled);
    // the card of a step is brought into view once
    const reveal = window.setTimeout(() => {
      const card = current && !current.center && current.target !== 'search' ? focusOf(findCard(current, lang)) : null;
      if (card) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, 900);
    return () => { window.clearInterval(timer); window.clearTimeout(reveal); window.removeEventListener('scroll', scrolled, true); window.removeEventListener('resize', scrolled); };
  }, [show, open, current?.id, measure]);

  useEffect(() => {
    if (!show || !open) return undefined;
    const onKey = (event) => {
      if (event.key === 'ArrowRight') setStep((value) => Math.min(steps.length - 1, value + 1));
      else if (event.key === 'ArrowLeft') setStep((value) => Math.max(0, value - 1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [show, open, steps.length]);

  if (!show || (!open && !paused)) return null;

  const counted = steps.filter((item) => item.state);
  const stateOf = (item) => item.state?.state || 'optional';
  const close = () => { writeSession(user.id, { closed: true }); setOpen(false); setPaused(false); };
  const setUp = () => { writeSession(user.id, { paused: step }); setOpen(false); setPaused(true); };
  const resume = async () => { await load(); writeSession(user.id, {}); setPaused(false); setOpen(true); };
  const never = async () => {
    setBusy(true);
    try {
      await userApi.setOnboardingHidden(true);
      applyUserPatch({ features: { ...(user.features || {}), onboarding: false } });
    } catch (_) { /* the tour closes anyway; it comes back after the next sign-in */ }
    setBusy(false);
    close();
  };

  if (!open && paused) {
    return createPortal(
      <button type="button" className="upc-tour-resume" data-no-i18n onClick={resume}>
        <BookIcon size={16} />
        <span>{de ? 'Rundgang fortsetzen' : 'Continue tour'} · {step + 1}/{steps.length}</span>
      </button>,
      document.body
    );
  }

  // 1.5.156: the tour translates itself (data-no-i18n), so it sets the own name of Orion here
  const L = (pair) => (pair ? withAssistantName(de ? pair.de : pair.en) : '');
  const first = step === 0;
  const last = step === steps.length - 1;
  const st = current.state ? stateOf(current) : null;
  const searchWidth = current.target === 'search' && holes[0] && holes[0].w >= 420 ? holes[0].w : null;
  const openCount = counted.filter((item) => stateOf(item) === OPEN).length;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const scale = vw >= 3200 ? 1.45 : vw >= 2400 ? 1.2 : 1;

  const list = (
    <div className="upc-tour-list">
      {counted.map((item) => (
        <div key={item.id} className="upc-tour-list-row">
          <span className={`upc-tour-list-icon ${stateOf(item) === OK ? 'is-ok' : ''}`}>{stateOf(item) === OK ? <CheckIcon size={15} /> : <i />}</span>
          <strong>{L(item.title)}</strong>
          <Badge state={stateOf(item)} lang={lang} />
        </div>
      ))}
    </div>
  );

  let body;
  if (current.id === 'welcome') {
    body = (
      <>
        <span className="upc-tour-eyebrow">{de ? 'Willkommen' : 'Welcome'}</span>
        <h2>{data.role === 'admin' ? (de ? 'UPC einrichten' : 'Set up UPC') : (de ? 'Schön, dass du da bist' : 'Good to have you here')}</h2>
        <p>
          {data.role === 'admin'
            ? (de ? 'Der Rundgang führt durch die Menüs, die UPC zum Laufen braucht, und zeigt bei jedem, ob er schon eingerichtet ist.' : 'The tour walks through the menus UPC needs and shows for each one whether it is set up already.')
            : (de ? 'Ein kurzer Rundgang durch die Menüs, die du als Benutzer hast.' : 'A short tour through the menus you have as a user.')}
          {' '}
          {openCount ? (de ? `Noch offen: ${openCount}.` : `Still open: ${openCount}.`) : (de ? 'Alles Nötige ist eingerichtet.' : 'Everything needed is set up.')}
        </p>
        {list}
        <p className="upc-tour-path">{de ? 'Der Rundgang kommt nach jeder Anmeldung wieder, bis du „Nicht mehr anzeigen“ wählst. Später startet ihn die Suche mit „Rundgang“.' : 'The tour comes back after every sign-in until you choose “Don’t show again”. Later the search starts it with “Setup tour”.'}</p>
      </>
    );
  } else if (current.id === 'end') {
    body = (
      <>
        <span className="upc-tour-eyebrow">{de ? 'Geschafft' : 'Done'}</span>
        <h2>{openCount ? (de ? 'Fast fertig' : 'Almost done') : (de ? 'Alles eingerichtet' : 'Everything is set up')}</h2>
        <p>{openCount ? (de ? 'Diese Punkte sind noch offen. Ein Klick auf einen Eintrag springt direkt hin.' : 'These items are still open. Click an entry to go straight there.') : (de ? 'UPC ist bereit. Optionale Punkte kannst du jederzeit nachholen.' : 'UPC is ready. You can do the optional items any time.')}</p>
        <div className="upc-tour-list">
          {counted.map((item) => (
            <button key={item.id} type="button" className="upc-tour-list-row is-link" onClick={() => setStep(steps.indexOf(item))}>
              <span className={`upc-tour-list-icon ${stateOf(item) === OK ? 'is-ok' : ''}`}>{stateOf(item) === OK ? <CheckIcon size={15} /> : <i />}</span>
              <strong>{L(item.title)}</strong>
              <Badge state={stateOf(item)} lang={lang} />
            </button>
          ))}
        </div>
        <p className="upc-tour-path">{de ? '„Fertig“ schließt den Rundgang bis zur nächsten Anmeldung, „Nicht mehr anzeigen“ für immer.' : '“Done” closes the tour until the next sign-in, “Don’t show again” for good.'}</p>
      </>
    );
  } else {
    const info = infoText(current, lang);
    const parts = L(current.path).split(' › ');
    body = (
      <>
        <span className="upc-tour-eyebrow">{L(current.eyebrow)}</span>
        <h2>{L(current.title)}</h2>
        <p className="upc-tour-path">{parts.map((part, index) => <React.Fragment key={index}>{index ? ' › ' : ''}{index === parts.length - 1 ? <b>{part}</b> : part}</React.Fragment>)}</p>
        <p>{L(current.text)}</p>
        {current.search ? (
          <>
            <div className="upc-tour-demo" aria-hidden="true">
              <div className="upc-tour-demo-q"><SearchIcon size={15} />gateway</div>
              <div className="upc-tour-demo-row is-active"><div><b>{de ? 'Gateway-Host' : 'Gateway host'}</b><small>{de ? 'Admin › Self-Service › Remote-Desktop-Gateway' : 'Admin › Self-Service › Remote desktop gateway'}</small></div><small>{de ? 'Einstellung' : 'Setting'}</small></div>
              <div className="upc-tour-demo-row"><div><b>Gateway</b><small>{de ? 'Admin › Self-Service › Netzwerk und IDs' : 'Admin › Self-Service › Network & IDs'}</small></div><small>{de ? 'Einstellung' : 'Setting'}</small></div>
            </div>
            <div className="upc-tour-keys">
              <span><kbd>Ctrl K</kbd>{de ? 'öffnen' : 'open'}</span>
              <span><kbd>↑ ↓</kbd>{de ? 'wählen' : 'choose'}</span>
              <span><kbd>Enter</kbd>{de ? 'springen' : 'go'}</span>
              <span><kbd>Ctrl D</kbd>{de ? 'Favorit' : 'favourite'}</span>
            </div>
          </>
        ) : null}
        {current.points ? (
          <ul className="upc-tour-points">
            {current.points.map((point, index) => <li key={index}><CheckIcon size={15} /><span>{L(point)}</span></li>)}
          </ul>
        ) : null}
        {st ? <div className="upc-tour-state"><Badge state={st} lang={lang} />{info ? <span>{info}</span> : null}</div> : null}
      </>
    );
  }

  const style = current.center ? { '--upc-tour-z': scale } : {
    '--upc-tour-z': scale,
    left: pos ? pos.left : -9999,
    top: pos ? pos.top : -9999,
    ...(searchWidth ? { width: `${searchWidth / scale}px`, maxWidth: 'none' } : {})
  };

  return createPortal(
    <div className="upc-tour" data-no-i18n role="presentation">
      <svg className="upc-tour-veil" width={vw} height={vh} viewBox={`0 0 ${vw} ${vh}`} aria-hidden="true">
        <defs>
          <mask id="upc-tour-mask">
            <rect width={vw} height={vh} fill="white" />
            {holes.map((hole, index) => <rect key={index} x={hole.x} y={hole.y} width={hole.w} height={hole.h} className="upc-tour-hole" fill="black" />)}
          </mask>
        </defs>
        <rect className="upc-tour-veil-fill" width={vw} height={vh} mask="url(#upc-tour-mask)" />
      </svg>
      {holes.map((hole, index) => <div key={index} className="upc-tour-ring" style={{ left: hole.x, top: hole.y, width: hole.w, height: hole.h }} />)}
      <section ref={popRef} className={`upc-tour-pop ${current.center ? 'is-center' : ''}`} style={style} role="dialog" aria-modal="true" aria-label={de ? 'Einrichtungs-Rundgang' : 'Setup tour'}>
        <div className="upc-tour-body">{body}</div>
        <div className="upc-tour-foot">
          <div className="upc-tour-progress">
            <span>{step + 1} / {steps.length}</span>
            <div className="upc-tour-seg" aria-hidden="true">{steps.map((item, index) => <i key={item.id} className={index === step ? 'is-current' : index < step ? 'is-done' : ''} />)}</div>
            <button type="button" className="btn-secondary upc-tour-quiet" onClick={never} disabled={busy}>{de ? 'Nicht mehr anzeigen' : 'Don’t show again'}</button>
          </div>
          <div className="upc-tour-actions">
            {!first ? <button type="button" className="btn-secondary" onClick={() => setStep(step - 1)}>{de ? 'Zurück' : 'Back'}</button> : null}
            {st && st !== OK ? <button type="button" className="btn-secondary" onClick={setUp}>{de ? 'Einrichten' : 'Set up'}</button> : null}
            {last
              ? <button type="button" className="btn-primary" onClick={close}>{de ? 'Fertig' : 'Done'}</button>
              : <button type="button" className="btn-primary" onClick={() => setStep(step + 1)}>{first ? (de ? 'Rundgang starten' : 'Start tour') : (de ? 'Weiter' : 'Next')}</button>}
          </div>
        </div>
      </section>
    </div>,
    document.body
  );
}
