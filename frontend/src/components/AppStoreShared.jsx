import React, { useEffect, useRef, useState } from 'react';
import { apiAssetUrl, getErrorMessage } from '../services/api';
import { copyTextToClipboard } from '../utils/clipboard';
import { ChevronDownIcon, CopyIcon, DownloadIcon, EyeIcon, EyeOffIcon, VerifiedIcon, WandIcon, RefreshIcon } from './Icons';
import MarkdownView from './MarkdownView';
import LogOutput from './LogOutput';
import { defaultCluster, sortClusters } from '../utils/clusterOrder'; // 1.5.161

// Decide how a logo fits its square tile. Only opaque, roughly square images
// (covers, app icons) fill the tile edge to edge; everything else – transparent
// artwork and wide or tall logos – is shown completely. The default is
// "contain" so a logo is never cut off while the check is pending. Results are
// cached per URL for this page and in sessionStorage across reloads.
const logoFitCache = new Map();
const FIT_STORAGE_KEY = 'app-store-logo-fit-v3'; // 1.5.142: v3, rounded logos with their own ground fill the tile

function readStoredFits() {
  try { return JSON.parse(window.sessionStorage.getItem(FIT_STORAGE_KEY) || '{}') || {}; } catch (_) { return {}; }
}

function cachedFit(url) {
  if (logoFitCache.has(url)) return logoFitCache.get(url);
  const stored = readStoredFits()[url];
  if (stored === 'cover' || stored === 'contain') { logoFitCache.set(url, stored); return stored; }
  return null;
}

function rememberFit(url, fit) {
  logoFitCache.set(url, fit);
  try {
    const all = readStoredFits();
    all[url] = fit;
    const keys = Object.keys(all);
    if (keys.length > 200) keys.slice(0, keys.length - 200).forEach((key) => delete all[key]);
    window.sessionStorage.setItem(FIT_STORAGE_KEY, JSON.stringify(all));
  } catch (_) { /* storage unavailable */ }
}

function detectLogoFit(img) {
  try {
    const width = img.naturalWidth || 0;
    const height = img.naturalHeight || 0;
    if (!width || !height) return 'contain';
    const ratio = width / height;
    if (ratio < 0.8 || ratio > 1.25) return 'contain';
    const size = 32;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return 'contain';
    context.drawImage(img, 0, 0, size, size);
    const { data } = context.getImageData(0, 0, size, size);
    // 1.5.142: a logo with its own ground (square or with rounded corners) fills the tile: the edges outside
    // the corners are opaque. A free-standing mark (transparent edges) stays centred with room around it.
    const corner = 7;
    let edge = 0;
    let open = 0;
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const onEdge = x < 2 || y < 2 || x >= size - 2 || y >= size - 2;
        const inCorner = (x < corner || x >= size - corner) && (y < corner || y >= size - corner);
        if (!onEdge || inCorner) continue;
        edge += 1;
        if (data[(y * size + x) * 4 + 3] < 250) open += 1;
      }
    }
    return edge && open / edge <= 0.05 ? 'cover' : 'contain';
  } catch (_) {
    return 'contain';
  }
}

/**
 * 1.5.90: app tiles show a monogram instead of the logo: the initials of the
 * words, or the first two letters of a single word ("Uptime Kuma" UK, "Nextcloud" NE, "n8n" N8).
 */
export function appMonogram(name) {
  const clean = String(name || '').replace(/[^\p{L}\p{N}\s._-]/gu, ' ').trim();
  const words = clean.split(/[\s._-]+|(?<=[a-z])(?=[A-Z])/).filter(Boolean);
  if (!words.length) return '?';
  const pick = words.length > 1 ? words[0].charAt(0) + words[1].charAt(0) : words[0].slice(0, 2);
  return pick.toUpperCase();
}

// 1.5.142: a theme can show the real app logos on the tiles too (html data-logos="real", set by utils/theme.js);
// every other theme keeps the monogram tiles
function readRealLogos() {
  try { return document.documentElement.getAttribute('data-logos') === 'real'; } catch (_) { return false; }
}
function useRealLogos() {
  const [real, setReal] = useState(readRealLogos);
  useEffect(() => {
    const update = () => setReal(readRealLogos());
    window.addEventListener('upc-theme-change', update);
    update();
    return () => window.removeEventListener('upc-theme-change', update);
  }, []);
  return real;
}

/** App icon. `logo` shows the uploaded logo unchanged (app details, logo editors); otherwise the monogram tile. */
export function AppIcon({ src, name, size = 48, logo = false }) {
  const realLogos = useRealLogos();
  const [failed, setFailed] = useState(false);
  const imgRef = useRef(null);
  const value = String(src || '').trim();
  const url = apiAssetUrl(value);
  const [fit, setFit] = useState(() => cachedFit(url) || 'contain');

  const evaluate = (img) => {
    if (!img || !img.complete || !img.naturalWidth) return;
    const known = cachedFit(url);
    if (known) { setFit(known); return; }
    const apply = () => {
      const next = detectLogoFit(img);
      rememberFit(url, next);
      setFit(next);
    };
    // Make sure the pixels are decoded before sampling them.
    if (typeof img.decode === 'function') img.decode().then(apply, apply);
    else apply();
  };

  useEffect(() => {
    setFailed(false);
    setFit(cachedFit(url) || 'contain');
    // Images served from the browser cache can be complete before React
    // attaches onLoad, so check once after mount as well.
    evaluate(imgRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  const style = { width: size, height: size, fontSize: Math.round(size * 0.46) };
  // a theme with real logos still shows the monogram where an app has no logo or it does not load
  if (!logo && !(realLogos && value && !failed)) return <span className="app-store-icon is-monogram" style={{ ...style, fontSize: Math.round(size * 0.36) }} aria-hidden="true">{appMonogram(name)}</span>;
  if (value && !failed) {
    return (
      <span className={`app-store-icon has-image fit-${fit}`} style={style}>
        <img ref={imgRef} src={url} alt="" decoding="async" onLoad={(event) => evaluate(event.currentTarget)} onError={() => setFailed(true)} />
      </span>
    );
  }
  return <span className="app-store-icon is-letter" style={style} aria-hidden="true">{String(name || '?').trim().charAt(0).toUpperCase() || '?'}</span>;
}

export function deploymentTone(status) {
  if (status === 'ready') return 'success';
  if (status === 'failed') return 'danger';
  if (status === 'cancelling') return 'warning';
  return 'neutral';
}

// 1.3.140: a finished installation can still be starting (downloading
// modpacks, server files, creating the world). Returns null when nothing
// special has to be shown.
export function deploymentReadiness(deployment, language) {
  if (!deployment || deployment.status !== 'ready') return null;
  const de = language === 'de';
  if (deployment.readiness === 'starting') {
    return { state: 'starting', tone: 'warning', label: de ? 'Startet…' : 'Starting…',
      hint: de ? 'Die App ist installiert und startet noch (z. B. Download von Serverdateien oder Mods). Sie ist erst danach erreichbar.' : 'The app is installed and still starting (e.g. downloading server files or mods). It becomes reachable afterwards.',
      message: deployment.readinessMessage || '' };
  }
  if (deployment.readiness === 'failed') {
    return { state: 'failed', tone: 'danger', label: de ? 'Startfehler' : 'Start failed',
      hint: de ? 'Die App ist beim Start abgestürzt. Sieh in die App-Logs, behebe die Ursache und starte die App neu.' : 'The app crashed while starting. Look at the app logs, fix the cause and restart the app.',
      message: deployment.readinessMessage || '' };
  }
  if (deployment.readiness === 'timeout') {
    return { state: 'timeout', tone: 'warning', label: de ? 'Antwortet noch nicht' : 'Not answering yet',
      hint: de ? 'Die App hat sich innerhalb des Zeitlimits nicht als bereit gemeldet. Das Portal prüft weiter – sieh in die Logs, falls es so bleibt.' : 'The app did not report ready within the time limit. The portal keeps checking – look at the logs if it stays like this.',
      message: deployment.readinessMessage || '' };
  }
  return null;
}

export function deploymentStatusLabel(status, language) {
  const de = language === 'de';
  return {
    queued: de ? 'Eingereiht' : 'Queued',
    provisioning: de ? 'Container wird erstellt' : 'Creating container',
    installing: de ? 'Wird installiert' : 'Installing',
    publishing: de ? 'Freigaben werden erstellt' : 'Publishing',
    ready: de ? 'Bereit' : 'Ready',
    failed: de ? 'Fehlgeschlagen' : 'Failed',
    cancelling: de ? 'Wird abgebrochen' : 'Cancelling',
    cancelled: de ? 'Abgebrochen' : 'Cancelled'
  }[status] || status;
}

export function formatEventTime(value, language) {
  if (!value) return '';
  const date = new Date(String(value).replace(' ', 'T') + (String(value).includes('Z') ? '' : 'Z'));
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString(language === 'de' ? 'de-DE' : 'en-GB');
}

export function DeploymentEvents({ events = [], language, showTechnical = false, listRef = null, onScroll = null }) {
  return (
    <div className="provisioning-event-list app-store-event-list" ref={listRef} onScroll={onScroll}>
      {events.map((event) => (
        <div key={event.id} className={`provisioning-event event-${event.level}`}>
          <span className="provisioning-event-dot" />
          <div>
            <strong>{language === 'de' ? event.messageDe : event.messageEn}</strong>
            <small>{formatEventTime(event.createdAt, language)}</small>
            {(showTechnical || event.level === 'error') && event.technical ? <LogOutput className="app-store-technical" copyText={event.technical}>{event.technical}</LogOutput> : null}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Installation log (everything up to the finished installation) plus, collapsed,
 * what happened afterwards (updates, settings changes).
 */
export function DeploymentLog({ events = [], language, showTechnical = false, listRef = null, onScroll = null, openLater = false }) {
  const de = language === 'de';
  const install = events.filter((event) => !event.afterInstall);
  const later = events.filter((event) => event.afterInstall);
  return (
    <>
      <DeploymentEvents events={install} language={language} showTechnical={showTechnical} listRef={listRef} onScroll={onScroll} />
      {later.length ? (
        <details className="app-store-notes-disclosure app-store-later-events" open={openLater || undefined}>
          <summary>{de ? `Updates & Änderungen (${later.length})` : `Updates & changes (${later.length})`}</summary>
          <DeploymentEvents events={later} language={language} showTechnical={showTechnical} />
        </details>
      ) : null}
    </>
  );
}

export function rangeStyle(value, min, max) {
  const percent = ((Number(value) - Number(min)) / Math.max(Number(max) - Number(min), 1)) * 100;
  return { '--range-progress': `${Math.min(Math.max(percent, 0), 100)}%` };
}

export function clamp(value, min, max) {
  return Math.min(Math.max(Number(value), min), max);
}

/** Random URL-safe password (letters and digits only, fits every recipe rule). */
export function generateSecretValue(length = 32) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  const limit = 256 - (256 % alphabet.length);
  let out = '';
  while (out.length < length) {
    const bytes = new Uint8Array(length * 2);
    window.crypto.getRandomValues(bytes);
    for (const byte of bytes) {
      if (byte < limit) out += alphabet[byte % alphabet.length];
      if (out.length >= length) break;
    }
  }
  return out;
}

/** Offers a text as a download (no server round trip). */
export function downloadTextFile(filename, text) {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/**
 * Password/secret input with show/hide, generate and copy. `onReveal` (optional)
 * loads the stored value when the field is empty – used by the app settings,
 * where the current password is not sent to the browser up front.
 */
export function SecretInput({ value, onChange, language, placeholder = '', onReveal = null, generate = true }) {
  const de = language === 'de';
  const [visible, setVisible] = useState(false);
  const [state, setState] = useState('');
  const flash = (text) => { setState(text); window.setTimeout(() => setState(''), 1600); };

  const current = async () => {
    if (value || !onReveal) return value;
    const loaded = await onReveal();
    if (loaded) onChange(loaded);
    return loaded || '';
  };

  const toggle = async (event) => {
    event.preventDefault();
    try {
      if (!visible) await current();
      setVisible((shown) => !shown);
    } catch (_) { flash(de ? 'Nicht verfügbar' : 'Unavailable'); }
  };

  const make = (event) => {
    event.preventDefault();
    onChange(generateSecretValue());
    flash(de ? 'Erzeugt' : 'Generated');
  };

  const copy = async (event) => {
    event.preventDefault();
    try {
      const text = await current();
      if (!text) { flash(de ? 'Leer' : 'Empty'); return; }
      await copyTextToClipboard(text);
      flash(de ? 'Kopiert' : 'Copied');
    } catch (_) { flash(de ? 'Fehlgeschlagen' : 'Failed'); }
  };

  return (
    <span className="secret-input">
      <input
        type={visible ? 'text' : 'password'}
        value={value}
        placeholder={placeholder}
        onChange={(event) => onChange(event.target.value)}
        autoComplete="new-password"
        spellCheck={false}
      />
      <span className="secret-input-actions">
        {state ? <small className="secret-input-state">{state}</small> : null}
        <button type="button" className="secret-input-btn" onClick={toggle} title={visible ? (de ? 'Verbergen' : 'Hide') : (de ? 'Anzeigen' : 'Show')} aria-label={visible ? (de ? 'Verbergen' : 'Hide') : (de ? 'Anzeigen' : 'Show')}>
          {visible ? <EyeIcon size={17} /> : <EyeOffIcon size={17} />}
        </button>
        {generate ? (
          <button type="button" className="secret-input-btn" onClick={make} title={de ? 'Sicheres Passwort erzeugen' : 'Generate a secure password'} aria-label={de ? 'Erzeugen' : 'Generate'}>
            <WandIcon size={17} />
          </button>
        ) : null}
        <button type="button" className="secret-input-btn" onClick={copy} title={de ? 'Kopieren' : 'Copy'} aria-label={de ? 'Kopieren' : 'Copy'}>
          <CopyIcon size={17} />
        </button>
      </span>
    </span>
  );
}

/** Green "tested & approved" mark for catalog tiles (tooltip on hover/focus). */
export function AppVerifiedBadge({ language, className = '' }) {
  const de = language === 'de';
  const label = de ? 'Getestet & freigegeben' : 'Tested & approved';
  const hint = de ? 'Vom Administrator getestet und freigegeben' : 'Tested and approved by the administrator';
  return (
    <span className={`app-store-verified ${className}`} tabIndex={0} role="img" aria-label={hint} data-tooltip={label}>
      <VerifiedIcon size={22} strokeWidth={1.9} />
    </span>
  );
}

/** One command with a copy button. */
function CommandBlock({ label, command, language }) {
  const de = language === 'de';
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await copyTextToClipboard(command);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch (_) { /* clipboard unavailable */ }
  };
  return (
    <div className="app-store-command">
      {label ? <span className="app-store-command-label">{label}</span> : null}
      <div className="app-store-command-box">
        <pre className="upc-copy"><code>{command}</code></pre>
      </div>
    </div>
  );
}

// 1.3.153: addresses of an installed app. Websites stay clickable (full URL);
// TCP/UDP addresses are shown and copied as host:port without "udp://".
export function appAddressText(item) {
  const url = String(item?.url || '');
  if (item?.protocol === 'http') return url;
  return url.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');
}

export function AppLinkRow({ item, language, publicLabel = 'public', localLabel = 'local' }) {
  const de = language === 'de';
  const [copied, setCopied] = useState(false);
  const text = appAddressText(item);
  const copy = async () => {
    try {
      await copyTextToClipboard(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch (_) { /* clipboard blocked */ }
  };
  return (
    <div className="app-store-link-row">
      <span>{item.name}</span>
      {item.protocol === 'http'
        ? <a href={item.url} target="_blank" rel="noopener noreferrer" data-no-i18n="true">{text}</a>
        : <code className="upc-copy" data-no-i18n="true">{text}</code>}
      <small className="pill pill-neutral">{item.public ? publicLabel : localLabel}</small>
      {item.protocol !== 'http' ? null : <button type="button" className={`app-store-link-copy ${copied ? 'is-copied' : ''}`} onClick={copy} title={de ? 'Adresse kopieren' : 'Copy address'} aria-label={de ? 'Adresse kopieren' : 'Copy address'}>
        {copied ? <small>{de ? 'Kopiert' : 'Copied'}</small> : <CopyIcon size={16} />}
      </button>}
    </div>
  );
}

/**
 * "After the installation" block: notes (Markdown) and copyable commands.
 * In the catalog (preview) placeholders are shown as readable words; after the
 * installation the backend has already filled them in.
 */
// 1.3.151: before the installation the values are not known yet. Instead of
// raw placeholders (‹PUBLIC_URL›) the catalog shows readable words in the
// notes and short readable tokens in commands.
function friendlyPlaceholder(key, { de, ports = [], slug = '', command = false }) {
  const portName = (portKey) => {
    const port = (ports || []).find((item) => String(item.key || '').toUpperCase() === portKey);
    return port?.name || portKey.toLowerCase();
  };
  const token = (deText, enText) => (command ? `<${de ? deText : enText}>` : (de ? deText : enText));
  if (key === 'APP_DIR' && slug) return `/opt/${slug}`;
  if (key === 'APP_SLUG' && slug) return slug;
  if (key === 'PUBLIC_URL' || key === 'PUBLIC_HOST') return command ? token('App-Adresse', 'app-address') : (de ? 'die Adresse der App' : "the app's address");
  if (key === 'CONTAINER_IP') return command ? token('Server-IP', 'server-ip') : (de ? 'die IP-Adresse des Servers' : "the server's IP address");
  if (key === 'HOSTNAME') return command ? token('Hostname', 'hostname') : (de ? 'der Hostname' : 'the hostname');
  if (key === 'TZ') return command ? token('Zeitzone', 'timezone') : (de ? 'die Zeitzone' : 'the time zone');
  if (['MEMORY_MB', 'JAVA_MEMORY', 'JAVA_MEMORY_MB'].includes(key)) return command ? token('RAM', 'ram') : (de ? 'der RAM-Wert' : 'the RAM value');
  let match = /^(URL|HOST)_([A-Z0-9_]+)$/.exec(key);
  if (match) return command ? token(`Adresse ${portName(match[2])}`, `${portName(match[2])}-address`) : (de ? `die Adresse von „${portName(match[2])}“` : `the address of "${portName(match[2])}"`);
  match = /^PUBLIC_PORT_([A-Z0-9_]+)$/.exec(key);
  if (match) return command ? token(`Port ${portName(match[1])}`, `${portName(match[1])}-port`) : (de ? `der Port von „${portName(match[1])}“` : `the port of "${portName(match[1])}"`);
  return command ? token('Wert', 'value') : (de ? '(wird bei der Installation eingesetzt)' : '(filled in during installation)');
}

export function AppPostInstall({ notesEn = '', notesDe = '', commands = [], language, preview = false, title = null, ports = [], slug = '' }) {
  const de = language === 'de';
  const fill = (text, command) => (preview
    ? String(text || '').replace(/\{\{\s*([A-Z][A-Z0-9_]*)\s*\}\}/g, (_, key) => friendlyPlaceholder(key, { de, ports, slug, command }))
    : String(text || ''));
  const show = (text) => fill(text, true);
  const notes = fill(de ? (notesDe || notesEn) : (notesEn || notesDe), false).trim();
  const list = (commands || []).filter((item) => item && String(item.command || '').trim());
  if (!notes && !list.length) return null;
  return (
    <div className="app-store-postinstall">
      {title === false ? null : <h3>{title || (de ? 'Nach der Installation' : 'After the installation')}</h3>}
      {notes ? <MarkdownView content={notes} language={language} /> : null}
      {list.length ? (
        <div className="app-store-command-list">
          {list.map((item, index) => (
            <CommandBlock key={index} label={de ? (item.labelDe || item.labelEn) : (item.labelEn || item.labelDe)} command={show(item.command)} language={language} />
          ))}
          <small className="hint-text">{de ? 'Die Befehle in der Konsole des Services ausführen.' : 'Run the commands in the console of the service.'}</small>
        </div>
      ) : null}
    </div>
  );
}

/** Plain-text summary of the install form, including the typed passwords. */
function buildDeployExport(app, clusters, form, language) {
  const cluster = clusters.find((item) => String(item.clusterId) === String(form.clusterId));
  const lines = [
    `${app.name} – configuration export`,
    `Exported: ${new Date().toISOString()}`,
    'WARNING: This file contains passwords in clear text. Store it safely.',
    '',
    'Installation',
    '------------',
    `App: ${app.name}`,
    `Hostname: ${form.hostname}`,
    `Cluster: ${cluster?.clusterName || '-'}`,
    `CPU cores: ${form.cores}`,
    `RAM: ${Math.round(form.memoryMb / 1024)} GB`,
    `Disk: ${form.diskGb} GB`
  ];
  const variables = (app.variables || []).filter((variable) => variable.type !== 'secret');
  if (variables.length) {
    lines.push('', 'Settings', '--------');
    variables.forEach((variable) => {
      const value = String(form.values?.[variable.key] ?? '') || String(variable.default ?? '');
      lines.push(`${variable.labelEn || variable.key} (${variable.key}): ${value}`);
    });
  }
  if ((app.variables || []).some((variable) => variable.type === 'secret')) {
    lines.push('', 'Further secrets are generated during the installation. Export the configuration again in the app settings afterwards to include them.');
  }
  return `${lines.join('\n')}\n`;
}

// 1.5.153: „Config exportieren“ als Knopf in der Fußleiste des Installationsfensters (links)
export function DeployExportButton({ app, clusters, form, language, className = '' }) {
  const de = language === 'de';
  return (
    <button type="button" className={`btn-secondary ${className}`.trim()} title={de ? 'Speichert alle Angaben inklusive Passwörtern als Textdatei.' : 'Saves all values including passwords as a text file.'}
      onClick={() => downloadTextFile(`${app.slug || 'app'}${form.hostname ? `-${form.hostname}` : ''}-config.txt`, buildDeployExport(app, clusters, form, language))}>
      <DownloadIcon size={16} /> {de ? 'Config exportieren' : 'Export config'}
    </button>
  );
}

export function suggestHostname(slug, taken = []) {
  const base = String(slug || 'app').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'app';
  const set = new Set(taken.map((item) => String(item || '').toLowerCase()));
  if (!set.has(base)) return base;
  for (let index = 2; index < 100; index += 1) {
    if (!set.has(`${base}-${index}`)) return `${base}-${index}`;
  }
  return `${base}-${Date.now().toString(36).slice(-4)}`;
}

/**
 * Cluster, hostname, resource sliders and recipe variables. Shared by the user
 * install dialog and the administrator test installation.
 */
export function AppDeployFields({ app, clusters, form, setForm, language, PortalSelect, hideExport = false, vmidChoice = false, sections = false }) {
  const de = language === 'de';
  const cluster = clusters.find((item) => String(item.clusterId) === String(form.clusterId)) || null;
  const maxCores = Math.max(cluster?.maxCores || app.minCores, app.minCores);
  const maxMemoryGb = Math.max(Math.floor((cluster?.maxMemoryMb || app.minMemoryMb) / 1024), Math.floor(app.minMemoryMb / 1024));
  const maxDisk = Math.max(cluster?.maxDiskGb || app.minDiskGb, app.minDiskGb);
  const minMemoryGb = Math.max(Math.floor(app.minMemoryMb / 1024), 1);
  const set = (field, value) => setForm((current) => ({ ...current, [field]: value }));
  const [vmidOpen, setVmidOpen] = useState(false);
  const setValue = (key, value) => setForm((current) => ({ ...current, values: { ...current.values, [key]: value } }));

  // 1.5.149: im Installationsfenster drei Bereiche mit Überschrift, nur durch
  // Linien getrennt (keine Box in der Box). Ohne sections bleibt die flache Liste (App-Store-Admin).
  const Section = ({ title, className = '', children }) => (sections ? (
    <section className={`app-install-section ${className}`}><h4>{title}</h4><div className="app-install-grid">{children}</div></section>
  ) : <>{children}</>);
  const variableFields = (app.variables || []).filter((variable) => variable.type !== 'secret');
  return (
    <>
      <Section title={de ? 'Grunddaten' : 'Basics'}>
      <label className="form-group"><span>Cluster</span>
        <PortalSelect value={form.clusterId} onChange={(event) => {
          const next = clusters.find((item) => String(item.clusterId) === String(event.target.value));
          setForm((current) => ({
            ...current,
            clusterId: event.target.value,
            cores: next ? clamp(current.cores, app.minCores, next.maxCores) : current.cores,
            memoryMb: next ? clamp(current.memoryMb, app.minMemoryMb, Math.floor(next.maxMemoryMb / 1024) * 1024) : current.memoryMb,
            diskGb: next ? clamp(current.diskGb, app.minDiskGb, next.maxDiskGb) : current.diskGb
          }));
        }}>
          <option value="" disabled hidden>{de ? 'Cluster auswählen' : 'Select cluster'}</option>
          {sortClusters(clusters).map((item) => <option key={item.clusterId} value={item.clusterId}>{item.clusterName}</option>)}
        </PortalSelect>
      </label>
      <label className="form-group"><span>Hostname</span>
        <input value={form.hostname} onChange={(event) => set('hostname', event.target.value.toLowerCase())} placeholder={app.slug} autoComplete="off" />
        <small className="hint-text">{de ? 'Wird auch für die öffentliche Subdomain verwendet.' : 'Also used for the public subdomain.'}</small>
      </label>
      {/* 1.5.147: own CT ID in "Only for me" (UPC); empty = next free ID */}
      {vmidChoice && !vmidOpen && !form.vmid ? (
        <button type="button" className="upc-adv-toggle" onClick={() => setVmidOpen(true)}>
          <ChevronDownIcon size={14} /> {de ? 'Erweitert: eigene CT-ID (leer = nächste freie)' : 'Advanced: own CT ID (empty = next free)'}
        </button>
      ) : null}
      {vmidChoice && (vmidOpen || form.vmid) ? (
        <label className="form-group"><span>{de ? 'CT-ID' : 'CT ID'}</span>
          <input value={form.vmid || ''} inputMode="numeric" onChange={(event) => set('vmid', String(event.target.value || '').replace(/\D+/g, '').slice(0, 9))} placeholder={de ? 'Leer = nächste freie ID' : 'Empty = next free ID'} autoComplete="off" />
        </label>
      ) : null}
      </Section>
      {cluster ? (
        <Section title={de ? 'Größe' : 'Size'} className="is-size">
        {/* The sliders start at 0 so the filled part shows the share of the
        cluster limit; values below the app minimum snap back to it. */}
        <div className="slider-grid">
          <label className="form-group"><span>{de ? 'CPU-Kerne' : 'CPU cores'} · {form.cores}</span>
            <input className="resource-range" type="range" min={0} max={maxCores} value={form.cores} style={rangeStyle(form.cores, 0, maxCores)} onChange={(event) => set('cores', clamp(event.target.value, app.minCores, maxCores))} disabled={maxCores <= app.minCores} />
          </label>
          <label className="form-group"><span>RAM · {Math.round(form.memoryMb / 1024)} GB</span>
            <input className="resource-range" type="range" min={0} max={maxMemoryGb} step="1" value={Math.round(form.memoryMb / 1024)} style={rangeStyle(Math.round(form.memoryMb / 1024), 0, maxMemoryGb)} onChange={(event) => set('memoryMb', clamp(event.target.value, minMemoryGb, maxMemoryGb) * 1024)} disabled={maxMemoryGb <= minMemoryGb} />
          </label>
          <label className="form-group"><span>{de ? 'Festplatte' : 'Disk'} · {form.diskGb} GB</span>
            <input className="resource-range" type="range" min={0} max={maxDisk} step="1" value={form.diskGb} style={rangeStyle(form.diskGb, 0, maxDisk)} onChange={(event) => set('diskGb', clamp(event.target.value, app.minDiskGb, maxDisk))} disabled={maxDisk <= app.minDiskGb} />
          </label>
        </div>
        </Section>
      ) : null}
      {variableFields.length ? <Section title={de ? 'Zugang und Einstellungen' : 'Access and settings'}>{variableFields.map((variable) => {
        const label = (de ? variable.labelDe : variable.labelEn) || variable.key;
        const hint = de ? variable.hintDe : variable.hintEn;
        const value = form.values?.[variable.key] ?? '';
        let control;
        if (variable.type === 'select') {
          control = (
            <PortalSelect value={value || variable.default || ''} onChange={(event) => setValue(variable.key, event.target.value)}>
              {(variable.options || []).map((option) => <option key={option} value={option}>{option}</option>)}
            </PortalSelect>
          );
        } else if (variable.type === 'password') {
          control = (
            <SecretInput
              value={value}
              onChange={(next) => setValue(variable.key, next)}
              language={language}
              // 1.3.154: passwords of third parties (SMTP …) are typed as given – no generator, no length hint.
              generate={!variable.external && !variable.noGenerate}
              placeholder={variable.default || (variable.external ? (de ? 'Passwort vom Anbieter' : 'Password from the provider') : (de ? 'Mindestens 8 Zeichen' : 'At least 8 characters'))}
            />
          );
        } else {
          const type = variable.type === 'email' ? 'email' : variable.type === 'number' ? 'number' : 'text';
          control = (
            <input
              type={type}
              value={value}
              min={variable.type === 'number' ? variable.min : undefined}
              max={variable.type === 'number' ? variable.max : undefined}
              placeholder={variable.default || (variable.type === 'password' ? (de ? 'Mindestens 8 Zeichen' : 'At least 8 characters') : '')}
              onChange={(event) => setValue(variable.key, event.target.value)}
              autoComplete={variable.type === 'password' ? 'new-password' : 'off'}
            />
          );
        }
        return (
          <label key={variable.key} className="form-group">
            <span>{label}{variable.required ? ' *' : ''}</span>
            {control}
            {hint ? <small className="hint-text">{hint}</small> : null}
          </label>
        );
      })}</Section> : null}
      {hideExport ? null : <div className="app-store-export-row">
        <button type="button" className="btn-secondary btn-small" onClick={() => downloadTextFile(`${app.slug || 'app'}${form.hostname ? `-${form.hostname}` : ''}-config.txt`, buildDeployExport(app, clusters, form, language))}>
          <DownloadIcon size={16} /> {de ? 'Konfiguration exportieren' : 'Export config'}
        </button>
        <small className="hint-text">{de ? 'Speichert alle Angaben inklusive Passwörtern als Textdatei.' : 'Saves all values including passwords as a text file.'}</small>
      </div>}
    </>
  );
}

export function initialDeployForm(app, clusters, takenHostnames = []) {
  const cluster = defaultCluster(clusters); // 1.5.161: first in alphabetical order
  const values = {};
  (app.variables || []).forEach((variable) => {
    if (variable.type !== 'secret' && variable.type !== 'password') values[variable.key] = variable.default ?? '';
  });
  return {
    clusterId: cluster ? String(cluster.clusterId) : '',
    hostname: suggestHostname(app.slug, takenHostnames),
    cores: cluster ? clamp(app.defaultCores, app.minCores, cluster.maxCores) : app.defaultCores,
    memoryMb: cluster ? clamp(app.defaultMemoryMb, app.minMemoryMb, Math.floor(cluster.maxMemoryMb / 1024) * 1024) : app.defaultMemoryMb,
    diskGb: cluster ? clamp(app.defaultDiskGb, app.minDiskGb, cluster.maxDiskGb) : app.defaultDiskGb,
    values
  };
}

export function validateDeployForm(app, form, language) {
  const de = language === 'de';
  if (!form.clusterId) return de ? 'Bitte einen Cluster auswählen.' : 'Please select a cluster.';
  if (!/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(form.hostname)) return de ? 'Hostname: nur Kleinbuchstaben, Zahlen und Bindestriche.' : 'Hostname: lowercase letters, numbers and hyphens only.';
  for (const variable of app.variables || []) {
    if (variable.type === 'secret') continue;
    const value = String(form.values?.[variable.key] ?? '').trim();
    if (variable.required && !value && !variable.default) return `${(de ? variable.labelDe : variable.labelEn) || variable.key}: ${de ? 'Pflichtfeld' : 'required'}`;
    if (variable.type === 'password' && !variable.external && value && value.length < 8) return `${(de ? variable.labelDe : variable.labelEn) || variable.key}: ${de ? 'mindestens 8 Zeichen' : 'at least 8 characters'}`;
  }
  return '';
}

function formatDateTime(value, language) {
  if (!value) return '';
  const raw = String(value);
  const date = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(raw) ? raw : `${raw.replace(' ', 'T')}Z`);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(language === 'de' ? 'de-DE' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' });
}

/**
 * Update status, "check for updates", "update now" and the automatic update
 * switch of one finished App Store installation.
 */
export function DeploymentUpdateBar({ deployment, language, actions, onChanged }) {
  const de = language === 'de';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!deployment?.updatable) return null;
  const info = deployment.updateInfo || null;
  const state = deployment.updateStatus || 'idle';
  const running = state === 'checking' || state === 'updating';
  const available = !!info?.available && !running;

  const call = async (fn) => {
    setBusy(true);
    setError('');
    try {
      const response = await fn();
      onChanged?.(response?.data?.deployment || null);
    } catch (err) {
      setError(getErrorMessage(err, de ? 'Aktion fehlgeschlagen.' : 'Action failed.'));
    } finally {
      setBusy(false);
    }
  };

  let tone = 'neutral';
  let text;
  let checkedText = '';
  if (state === 'checking') text = de ? 'Suche nach Updates…' : 'Checking for updates…';
  else if (state === 'updating') text = de ? 'Wird aktualisiert…' : 'Updating…';
  else if (state === 'failed') { tone = 'danger'; text = `${de ? 'Update fehlgeschlagen' : 'Update failed'}${deployment.updateMessage ? `: ${deployment.updateMessage}` : ''}`; }
  else if (available) {
    tone = 'warning';
    const parts = [];
    if (info.images?.length) parts.push(de ? `${info.images.length} ${info.images.length === 1 ? 'neues Image' : 'neue Images'}` : `${info.images.length} new image${info.images.length === 1 ? '' : 's'}`);
    if (info.recipe && !info.recipe.blocked) parts.push(de ? `Rezept-Revision ${info.recipe.revision}` : `recipe revision ${info.recipe.revision}`);
    text = `${de ? 'Update verfügbar' : 'Update available'}${parts.length ? ` · ${parts.join(', ')}` : ''}`;
  } else if (deployment.lastCheckAt) {
    tone = 'success';
    text = de ? 'Aktuell' : 'Up to date';
    checkedText = `· ${de ? 'geprüft' : 'checked'} ${formatDateTime(deployment.lastCheckAt, language)}`;
  } else {
    text = de ? 'Noch nicht auf Updates geprüft' : 'Not checked for updates yet';
  }
  const blocked = info?.recipe?.blocked;

  return (
    <div className="app-store-update-bar">
      <div className="app-store-update-status">
        <span className={`app-store-update-dot tone-${tone} ${running ? 'is-running' : ''}`} aria-hidden="true" />
        <span>{text}{checkedText ? <span className="app-store-update-when"> {checkedText}</span> : null}</span>
        {blocked && !running ? <small>{de ? 'Neues Rezept braucht Eingaben: ' : 'New recipe needs input: '}{blocked}</small> : null}
        {deployment.lastUpdateAt && !running ? <small className="app-store-update-when">· {de ? 'aktualisiert' : 'updated'} {formatDateTime(deployment.lastUpdateAt, language)}</small> : null}
        {error ? <small className="app-store-error-line">{error}</small> : null}
      </div>
      <div className="app-store-update-actions">
        <button
          type="button"
          className="app-store-check-button"
          onClick={() => call(() => actions.check(deployment.id))}
          disabled={busy || running}
          title={de ? 'Nach Updates suchen' : 'Check for updates'}
          aria-label={de ? 'Nach Updates suchen' : 'Check for updates'}
        >
          <RefreshIcon size={16} className={running ? 'is-spinning' : ''} />
          <span>{de ? 'Prüfen' : 'Check'}</span>
        </button>
        {available ? (
          <button type="button" className="btn-primary btn-small" onClick={() => call(() => actions.update(deployment.id))} disabled={busy || running}>
            {de ? 'Jetzt aktualisieren' : 'Update now'}
          </button>
        ) : null}
        <button
          type="button"
          role="switch"
          aria-checked={!!deployment.autoUpdate}
          className={`app-store-switch ${deployment.autoUpdate ? 'on' : ''}`}
          onClick={() => call(() => actions.setAuto(deployment.id, !deployment.autoUpdate))}
          disabled={busy}
          title={de ? 'Täglich zwischen 3 und 6 Uhr automatisch prüfen und aktualisieren' : 'Check and update automatically every night between 3 and 6 am'}
        >
          <span className={`toggle-clean ${deployment.autoUpdate ? 'active' : ''}`} aria-hidden="true"><span /></span>
          <span className="app-store-switch-label">{de ? 'Auto-Update' : 'Auto-update'}</span>
        </button>
      </div>
    </div>
  );
}

/** Container images of a recipe, each linked to its registry page. */
export function AppImageList({ images = [], language, compact = false }) {
  const de = language === 'de';
  if (!images?.length) return null;
  return (
    <div className={`app-store-images ${compact ? 'is-compact' : ''}`}>
      {!compact ? <span className="app-store-images-title">{de ? 'Verwendete Container-Images' : 'Container images used'}</span> : null}
      <ul>
        {images.map((item) => (
          <li key={item.image}>
            {item.url ? (
              <a href={item.url} target="_blank" rel="noopener noreferrer" title={de ? 'Image in der Registry ansehen' : 'View image in its registry'}>
                <code>{item.name}</code>
                <span className="app-store-external" aria-hidden="true">↗</span>
              </a>
            ) : <code>{item.name}</code>}
            <span className="app-store-image-tag">{item.tagDynamic ? (de ? 'wählbar' : 'selectable') : item.tag}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// 1.5.27: the App Store groups the free-text categories of the apps (often mixed German and
// English, many with one app) into a few fixed groups. A group with fewer than two apps goes to "More".
const APP_GROUPS = [
  ['productivity', /productiv|produktiv|office|note|notiz|document|dokument|haushalt|household|financ|finanz|file|datei|cloud|storage|speicher|chat|communic|kommunik|collab|wiki|knowledge|wissen/],
  ['development', /develop|entwickl|code|git|\b(ai|ki)\b|artificial|automat|workflow|tool|werkzeug|util|devops/],
  ['media', /media|medien|photo|foto|video|music|musik|game|spiel|entertain|stream/],
  ['operations', /monitor|uptime|analytic|statisti|infra|network|netzwerk|hosting|web|secur|sicher|password|passwort|backup|server|dns|proxy/]
];
export const APP_GROUP_LABELS = {
  de: { productivity: 'Produktivität', development: 'Entwicklung & KI', media: 'Medien & Spiele', operations: 'Betrieb & Sicherheit', more: 'Weitere' },
  en: { productivity: 'Productivity', development: 'Development & AI', media: 'Media & games', operations: 'Operations & security', more: 'More' }
};
// 1.5.153: the category of an app is free text of its publisher, some German, some English. Common names
// are shown in the language of the page, everything else stays as written.
const CATEGORY_NAMES = [
  ['Productivity', 'Produktivität'], ['Development', 'Entwicklung'], ['Developer Tools', 'Entwicklerwerkzeuge'], ['Utilities', 'Werkzeuge'], ['Tools', 'Werkzeuge'],
  ['Photos & Video', 'Fotos & Video'], ['Media', 'Medien'], ['Games', 'Spiele'], ['Gaming', 'Spiele'], ['Household', 'Haushalt'], ['Finance', 'Finanzen'], ['Security', 'Sicherheit'],
  ['Networking', 'Netzwerk'], ['Network', 'Netzwerk'], ['Analytics', 'Analyse'], ['Automation', 'Automatisierung'], ['Infrastructure', 'Infrastruktur'], ['Web Hosting', 'Webhosting'],
  ['AI', 'KI'], ['Monitoring', 'Monitoring'], ['Custom', 'Eigene'], ['Storage', 'Speicher'], ['Communication', 'Kommunikation'], ['Documents', 'Dokumente'],
  ['Operations & security', 'Betrieb & Sicherheit'], ['Development & AI', 'Entwicklung & KI'], ['Media & games', 'Medien & Spiele'], ['More', 'Weitere']
];
export function appCategoryLabel(category, language = 'en') {
  const key = String(category || '').trim().toLowerCase();
  const hit = CATEGORY_NAMES.find((pair) => pair.some((name) => name.toLowerCase() === key));
  return hit ? hit[language === 'de' ? 1 : 0] : category;
}
export function appGroupOf(category) {
  const key = String(category || '').toLowerCase();
  const hit = APP_GROUPS.find(([, pattern]) => pattern.test(key));
  return hit ? hit[0] : 'more';
}
// Returns { groups: [[key, count]], groupOf: (app) => key } with small groups folded into "more".
export function appGroups(apps = []) {
  const raw = new Map();
  apps.forEach((app) => { const key = appGroupOf(app.category); raw.set(key, (raw.get(key) || 0) + 1); });
  const small = new Set([...raw.entries()].filter(([key, count]) => key !== 'more' && count < 2).map(([key]) => key));
  const groupOf = (app) => { const key = appGroupOf(app.category); return small.has(key) ? 'more' : key; };
  const counts = new Map();
  apps.forEach((app) => { const key = groupOf(app); counts.set(key, (counts.get(key) || 0) + 1); });
  const order = ['productivity', 'development', 'media', 'operations', 'more'];
  const groups = order.filter((key) => counts.has(key)).map((key) => [key, counts.get(key)]);
  // Only one group in total says nothing: no chips then.
  return { groups: groups.length > 1 ? groups : [], groupOf };
}
