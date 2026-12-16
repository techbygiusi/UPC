import React, { useEffect, useMemo, useState } from 'react';
import Modal from './Modal';
import PortalSelect from './PortalSelect';
import { InlineNotice } from './UiBits';
import { userApi, getErrorMessage } from '../services/api';
import { AppDeployFields, AppIcon, initialDeployForm, validateDeployForm, suggestHostname } from './AppStoreShared';

// 1.3.162: custom app = the user's own Docker Compose file. The portal creates
// a Debian container, installs Docker and runs the file (no catalog entry).
const EXAMPLE = `services:
  web:
    image: nginx:1.27
    restart: unless-stopped
    ports:
      - "8080:80"
    volumes:
      - ./html:/usr/share/nginx/html
`;

const CUSTOM_LIMITS = { slug: 'custom-app', minCores: 1, minMemoryMb: 1024, minDiskGb: 4, defaultCores: 1, defaultMemoryMb: 2048, defaultDiskGb: 10, variables: [] };

function slugFromName(name) {
  return String(name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '') || 'custom-app';
}

// Host ports from "ports:" lists (same rules as the server, for the preview only).
function previewPorts(yaml) {
  const ports = [];
  let indent = -1;
  for (const line of String(yaml || '').split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue;
    const lead = line.length - line.trimStart().length;
    const header = line.match(/^(\s*)ports\s*:\s*$/);
    if (header) { indent = header[1].length; continue; }
    if (indent < 0) continue;
    if (lead < indent || (lead === indent && !line.trim().startsWith('-'))) { indent = -1; continue; }
    const short = line.trim().match(/^-\s*["']?(?:[\d.]+:)?(\d{1,5}):(\d{1,5})(?:\/(tcp|udp))?["']?/);
    const published = line.trim().replace(/^-\s*/, '').match(/^published\s*:\s*["']?(\d{1,5})/);
    const value = short ? `${short[1]}${short[3] === 'udp' ? '/udp' : ''}` : (published ? published[1] : '');
    if (value && !ports.includes(value)) ports.push(value);
  }
  return ports;
}

function Switch({ checked, onChange, children }) {
  return (
    <button type="button" role="switch" aria-checked={!!checked} className={`app-store-switch ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)}>
      <span className={`toggle-clean ${checked ? 'active' : ''}`} aria-hidden="true"><span /></span>
      <span className="app-store-switch-label">{children}</span>
    </button>
  );
}

export default function CustomAppModal({ language = 'en', deploymentId = null, takenHostnames = [], onClose, onStarted, onSaved, inline = false }) {
  const Frame = Modal;
  const de = language === 'de';
  const L = (en, deText) => (de ? deText : en);
  const editing = !!deploymentId;
  const [clusters, setClusters] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [hostnameTouched, setHostnameTouched] = useState(false);
  const [composeYaml, setComposeYaml] = useState(EXAMPLE);
  const [envTemplate, setEnvTemplate] = useState('');
  const [webPort, setWebPort] = useState('8080');
  const [publishWeb, setPublishWeb] = useState(true);
  const [webHttps, setWebHttps] = useState(false);
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const [logoPath, setLogoPath] = useState('');
  const [form, setForm] = useState(() => initialDeployForm(CUSTOM_LIMITS, [], takenHostnames));

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        if (editing) {
          const response = await userApi.getCustomApp(deploymentId);
          const app = response.data?.customApp || {};
          if (!active) return;
          setName(app.name || '');
          setComposeYaml(app.composeYaml || '');
          setEnvTemplate(app.envTemplate || '');
          setWebPort(app.webPort ? String(app.webPort) : '');
          setPublishWeb(app.publishWeb !== false);
          setWebHttps(!!app.webHttps);
          setWebsiteUrl(app.websiteUrl || '');
          setLogoUrl(app.logoUrl || '');
          setLogoPath(app.logoPath || '');
        } else {
          const response = await userApi.getCustomAppClusters();
          const list = response.data?.clusters || [];
          if (!active) return;
          setClusters(list);
          setForm(initialDeployForm(CUSTOM_LIMITS, list, takenHostnames));
        }
      } catch (err) {
        if (active) setError(getErrorMessage(err, L('The data could not be loaded.', 'Die Daten konnten nicht geladen werden.')));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deploymentId]);

  const changeName = (value) => {
    setName(value);
    if (!editing && !hostnameTouched) setForm((current) => ({ ...current, hostname: suggestHostname(slugFromName(value), takenHostnames) }));
  };
  const setFormTracked = (updater) => {
    setForm((current) => {
      const next = typeof updater === 'function' ? updater(current) : updater;
      if (next.hostname !== current.hostname) setHostnameTouched(true);
      return next;
    });
  };

  const ports = useMemo(() => previewPorts(composeYaml), [composeYaml]);

  // 1.4.88: compose / .env as tabs of one large editor
  const [editorTab, setEditorTab] = useState('compose');
  const envCount = envTemplate.split('\n').filter((line) => /^\s*[A-Za-z_][A-Za-z0-9_]*\s*=/.test(line)).length;

  const submit = async (event) => {
    event.preventDefault();
    if (!name.trim()) { setError(L('Please enter a name.', 'Bitte einen Namen eingeben.')); return; }
    if (!/^services\s*:/m.test(composeYaml)) { setError(L('The file needs a top-level services: section.', 'Die Datei braucht einen services:-Abschnitt.')); return; }
    if (/\t/.test(composeYaml)) { setError(L('Use spaces instead of tabs for indentation.', 'Bitte Leerzeichen statt Tabs zum Einrücken verwenden.')); return; }
    if (webPort && !(Number(webPort) >= 1 && Number(webPort) <= 65535)) { setError(L('The web port must be between 1 and 65535.', 'Der Web-Port muss zwischen 1 und 65535 liegen.')); return; }
    if (!editing) {
      const problem = validateDeployForm(CUSTOM_LIMITS, form, language);
      if (problem) { setError(problem); return; }
    }
    setBusy(true);
    setError('');
    const urlOk = (value) => !value || /^https?:\/\/\S+$/i.test(value.trim());
    if (!urlOk(websiteUrl) || !urlOk(logoUrl)) { setBusy(false); setError(L('Website and logo must be http(s) addresses.', 'Webseite und Logo müssen http(s)-Adressen sein.')); return; }
    const payload = { name: name.trim(), composeYaml, envTemplate, webPort: webPort ? Number(webPort) : null, publishWeb, webHttps, websiteUrl: websiteUrl.trim(), logoUrl: logoUrl.trim() };
    try {
      if (editing) {
        await userApi.updateCustomApp(deploymentId, payload);
        onSaved?.();
        onClose();
      } else {
        const response = await userApi.createCustomApp({ ...payload, clusterId: form.clusterId, hostname: form.hostname, cores: form.cores, memoryMb: form.memoryMb, diskGb: form.diskGb });
        onStarted?.(response.data?.deployment || null);
      }
    } catch (err) {
      setError(getErrorMessage(err, editing ? L('The app could not be saved.', 'Die App konnte nicht gespeichert werden.') : L('The app could not be created.', 'Die App konnte nicht angelegt werden.')));
    } finally {
      setBusy(false);
    }
  };

  // 1.4.113: desktop app look – settings left, editor right, buttons bottom right.
  if (inline) {
    const toggleRow = (checked, onChange, label, hint) => (
      <div className="mac-toggle-row">
        <dt><span>{label}</span>{hint ? <small>{hint}</small> : null}</dt>
        <dd><button type="button" role="switch" aria-checked={!!checked} aria-label={label} className={`toggle-clean ${checked ? 'active' : ''}`} onClick={() => onChange(!checked)}><span /></button></dd>
      </div>
    );
    return (
      <form className="mac-form mac-cam" onSubmit={submit}>
        <div className="mac-form-scroll mac-cam-scroll">
          <header className="mac-form-head">
            <span className="mac-cam-logo"><AppIcon src={logoPath} name={name || 'App'} size={52} logo /></span>
            <div>
              <h1>{editing ? L('Edit custom app', 'Eigene App bearbeiten') : L('New custom app', 'Eigene App anlegen')}</h1>
              <p>{editing
                ? L('Saving applies the file right away (docker compose up). Data in volumes is kept.', 'Speichern wendet die Datei sofort an (docker compose up). Daten in Volumes bleiben erhalten.')
                : L('The portal creates a Debian container, installs Docker and starts your Docker Compose file in /opt/custom-<name>.', 'Das Portal erstellt einen Debian-Container, installiert Docker und startet deine Docker-Compose-Datei unter /opt/custom-<name>.')}</p>
            </div>
          </header>
          {loading ? <p className="mac-note">{L('Loading…', 'Wird geladen…')}</p> : (
            <div className="mac-cam-grid">
              <div className="mac-cam-side">
                <h2 className="mac-section-title">App</h2>
                <dl className="mac-list mac-form-list">
                  <div><dt>Name</dt><dd><input className="mac-input" value={name} onChange={(event) => changeName(event.target.value)} maxLength={60} placeholder={L('e.g. My website', 'z. B. Meine Webseite')} required /></dd></div>
                  <div><dt>{L('Website', 'Webseite')}</dt><dd><input className="mac-input" type="url" value={websiteUrl} onChange={(event) => setWebsiteUrl(event.target.value)} placeholder={L('optional', 'optional')} autoComplete="off" /></dd></div>
                  <div><dt>{L('Logo URL', 'Logo-URL')}</dt><dd><input className="mac-input" type="url" value={logoUrl} onChange={(event) => setLogoUrl(event.target.value)} placeholder={L('optional', 'optional')} autoComplete="off" /></dd></div>
                </dl>
                <p className="mac-note">{L('Logo: direct link to an image. Without one, the logo is taken from the website.', 'Logo: direkter Link zu einem Bild. Ohne Link wird das Logo von der Webseite übernommen.')}</p>

                {!editing ? (
                  <>
                    <h2 className="mac-section-title">{L('Resources', 'Ressourcen')}</h2>
                    {clusters.length ? (() => {
                      // 1.4.116: resources as grouped rows (no box in a box).
                      const cluster = clusters.find((item) => String(item.clusterId) === String(form.clusterId)) || null;
                      const lim = CUSTOM_LIMITS;
                      const maxCores = Math.max(cluster?.maxCores || lim.minCores, lim.minCores);
                      const maxGb = Math.max(Math.floor((cluster?.maxMemoryMb || lim.minMemoryMb) / 1024), 1);
                      const maxDisk = Math.max(cluster?.maxDiskGb || lim.minDiskGb, lim.minDiskGb);
                      const clampN = (value, min, max) => Math.min(Math.max(Number(value), min), max);
                      const pct = (value, max) => ({ '--range-progress': `${Math.min(100, (Number(value) / Math.max(max, 1)) * 100)}%` });
                      const setF = (key, value) => setFormTracked((current) => ({ ...current, [key]: value }));
                      return (
                        <dl className="mac-list mac-form-list">
                          <div>
                            <dt>Cluster</dt>
                            <dd>
                              <PortalSelect className="mac-select" value={form.clusterId} onChange={(event) => {
                                const next = clusters.find((item) => String(item.clusterId) === String(event.target.value));
                                setFormTracked((current) => ({ ...current, clusterId: event.target.value,
                                  cores: next ? clampN(current.cores, lim.minCores, next.maxCores) : current.cores,
                                  memoryMb: next ? clampN(current.memoryMb, lim.minMemoryMb, Math.floor(next.maxMemoryMb / 1024) * 1024) : current.memoryMb,
                                  diskGb: next ? clampN(current.diskGb, lim.minDiskGb, next.maxDiskGb) : current.diskGb }));
                              }}>
                                {clusters.map((item) => <option key={item.clusterId} value={item.clusterId}>{item.clusterName}</option>)}
                              </PortalSelect>
                            </dd>
                          </div>
                          <div><dt>Hostname<small>{L('Also used for the public subdomain.', 'Auch für die öffentliche Subdomain.')}</small></dt><dd><input className="mac-input" value={form.hostname} onChange={(event) => setF('hostname', event.target.value.toLowerCase())} autoComplete="off" /></dd></div>
                          <div className="mac-slider-row"><dt>{L('CPU cores', 'CPU-Kerne')}</dt><dd><input className="resource-range" type="range" min={0} max={maxCores} value={form.cores} style={pct(form.cores, maxCores)} onChange={(event) => setF('cores', clampN(event.target.value, lim.minCores, maxCores))} disabled={maxCores <= lim.minCores} /><b>{form.cores}</b></dd></div>
                          <div className="mac-slider-row"><dt>RAM</dt><dd><input className="resource-range" type="range" min={0} max={maxGb} step="1" value={Math.round(form.memoryMb / 1024)} style={pct(Math.round(form.memoryMb / 1024), maxGb)} onChange={(event) => setF('memoryMb', clampN(event.target.value, Math.max(Math.floor(lim.minMemoryMb / 1024), 1), maxGb) * 1024)} /><b>{Math.round(form.memoryMb / 1024)} GB</b></dd></div>
                          <div className="mac-slider-row"><dt>{L('Disk', 'Festplatte')}</dt><dd><input className="resource-range" type="range" min={0} max={maxDisk} step="1" value={form.diskGb} style={pct(form.diskGb, maxDisk)} onChange={(event) => setF('diskGb', clampN(event.target.value, lim.minDiskGb, maxDisk))} /><b>{form.diskGb} GB</b></dd></div>
                        </dl>
                      );
                    })() : <InlineNotice tone="warning" persistent>{L('No cluster is available for apps right now.', 'Gerade ist kein Cluster für Apps verfügbar.')}</InlineNotice>}
                  </>
                ) : null}

                <h2 className="mac-section-title">{L('Web access', 'Web-Zugriff')}</h2>
                <dl className="mac-list mac-form-list">
                  <div><dt>{L('Web port', 'Web-Port')}</dt><dd><input className="mac-input mac-input-short" type="number" min="1" max="65535" value={webPort} onChange={(event) => setWebPort(event.target.value)} placeholder="8080" /></dd></div>
                  {toggleRow(publishWeb, setPublishWeb, L('Own public address', 'Eigene öffentliche Adresse'), 'Public Access')}
                  {toggleRow(webHttps, setWebHttps, L('App speaks HTTPS itself', 'App spricht selbst HTTPS'), L('on the web port', 'auf dem Web-Port'))}
                </dl>
                <p className="mac-note">{L('The installation waits until the web port answers. Leave it empty for apps without a web interface.', 'Die Installation wartet, bis der Web-Port antwortet. Für Apps ohne Weboberfläche leer lassen.')}</p>
              </div>

              <section className="mac-cam-editor">
                <div className="mac-cam-editor-head">
                  <nav className="mac-segmented mac-segmented-inline" role="tablist" aria-label={L('Files', 'Dateien')}>
                    <button type="button" role="tab" aria-selected={editorTab === 'compose'} className={editorTab === 'compose' ? 'active' : ''} onClick={() => setEditorTab('compose')}>docker-compose.yml</button>
                    <button type="button" role="tab" aria-selected={editorTab === 'env'} className={editorTab === 'env' ? 'active' : ''} onClick={() => setEditorTab('env')}>.env{envCount ? <em className="mac-count">{envCount}</em> : null}</button>
                  </nav>
                  <div className="mac-cam-ports">
                    {editorTab === 'compose'
                      ? (ports.length ? <><span>{L('Ports', 'Ports')}</span>{ports.map((port) => <b key={port} className="mac-pill muted">{port}</b>)}</> : <span>{L('No published ports', 'Keine veröffentlichten Ports')}</span>)
                      : <span>{L('KEY=value per line, stored encrypted', 'KEY=wert pro Zeile, verschlüsselt gespeichert')}</span>}
                  </div>
                </div>
                {editorTab === 'compose' ? (
                  <textarea className="cam-code mac-code" spellCheck="false" value={composeYaml} onChange={(event) => setComposeYaml(event.target.value)} aria-label="docker-compose.yml" />
                ) : (
                  <textarea className="cam-code mac-code" spellCheck="false" value={envTemplate} onChange={(event) => setEnvTemplate(event.target.value)} placeholder={'POSTGRES_PASSWORD=...\nTZ=Europe/Berlin'} aria-label=".env" />
                )}
              </section>
            </div>
          )}
        </div>
        <footer className="mac-form-foot">
          <div className="mac-form-foot-msg">{error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}</div>
          <button type="button" className="btn-secondary" onClick={onClose}>{L('Cancel', 'Abbrechen')}</button>
          <button type="submit" className="btn-primary" disabled={busy || loading || (!editing && !clusters.length)}>{busy ? '…' : editing ? L('Save & apply', 'Speichern & anwenden') : L('Create app', 'App anlegen')}</button>
        </footer>
      </form>
    );
  }

  return (
    <Frame title={editing ? L('Edit custom app', 'Eigene App bearbeiten') : L('New custom app', 'Eigene App anlegen')} onClose={onClose} className={`create-machine-modal app-store-modal custom-app-modal ${editing ? 'is-editing' : ''}`}>
      <form className="form-stack create-machine-form" onSubmit={submit}>
        {error ? <div className="alert alert-danger">{error}</div> : null}
        {loading ? <div className="page-state-clean compact-state">{L('Loading…', 'Wird geladen…')}</div> : (
          <div className="cam-layout">
            <aside className="cam-side">
              <p className="cam-intro">
                {editing
                  ? L('Saving applies the file right away (docker compose up). Data in volumes is kept.', 'Speichern wendet die Datei sofort an (docker compose up). Daten in Volumes bleiben erhalten.')
                  : L('The portal creates a Debian container, installs Docker and starts your Docker Compose file in /opt/custom-<name>.', 'Das Portal erstellt einen Debian-Container, installiert Docker und startet deine Docker-Compose-Datei unter /opt/custom-<name>.')}
              </p>

              <section className="cam-section">
                <h3>{L('App', 'App')}</h3>
                <div className="cam-identity">
                  <AppIcon src={logoPath} name={name || 'App'} size={52} logo />
                  <label className="cam-field"><span>{L('Name', 'Name')}</span><input value={name} onChange={(event) => changeName(event.target.value)} maxLength={60} placeholder={L('e.g. My website', 'z. B. Meine Webseite')} required /></label>
                </div>
                <label className="cam-field"><span>{L('Website (optional)', 'Webseite (optional)')}</span><input type="url" value={websiteUrl} onChange={(event) => setWebsiteUrl(event.target.value)} placeholder="https://…" autoComplete="off" /></label>
                <label className="cam-field"><span>{L('Logo URL (optional)', 'Logo-URL (optional)')}</span><input type="url" value={logoUrl} onChange={(event) => setLogoUrl(event.target.value)} placeholder="https://…/logo.png" autoComplete="off" />
                  <small>{L('Direct link to an image. Without one, the logo is taken from the website.', 'Direkter Link zu einem Bild. Ohne Link wird das Logo von der Webseite übernommen.')}</small>
                </label>
              </section>

              {!editing ? (
                <section className="cam-section">
                  <h3>{L('Resources', 'Ressourcen')}</h3>
                  {clusters.length
                    ? <AppDeployFields app={CUSTOM_LIMITS} clusters={clusters} form={form} setForm={setFormTracked} language={language} PortalSelect={PortalSelect} hideExport />
                    : <InlineNotice tone="warning" persistent>{L('No cluster is available for apps right now.', 'Gerade ist kein Cluster für Apps verfügbar.')}</InlineNotice>}
                </section>
              ) : null}

              <section className="cam-section">
                <h3>{L('Web access', 'Web-Zugriff')}</h3>
                <label className="cam-field"><span>{L('Web port (optional)', 'Web-Port (optional)')}</span><input type="number" min="1" max="65535" value={webPort} onChange={(event) => setWebPort(event.target.value)} placeholder="8080" />
                  <small>{L('The installation waits until this port answers. Leave it empty for apps without a web interface.', 'Die Installation wartet, bis dieser Port antwortet. Für Apps ohne Weboberfläche leer lassen.')}</small>
                </label>
                <div className="cam-toggles">
                  <Switch checked={publishWeb} onChange={setPublishWeb}>{L('Own public address (Public Access)', 'Eigene öffentliche Adresse (Public Access)')}</Switch>
                  <Switch checked={webHttps} onChange={setWebHttps}>{L('App itself speaks HTTPS on this port', 'App spricht auf diesem Port selbst HTTPS')}</Switch>
                </div>
              </section>
            </aside>

            <section className="cam-editor">
              <div className="cam-tabs" role="tablist" aria-label={L('Files', 'Dateien')}>
                <button type="button" role="tab" aria-selected={editorTab === 'compose'} className={editorTab === 'compose' ? 'active' : ''} onClick={() => setEditorTab('compose')}>docker-compose.yml</button>
                <button type="button" role="tab" aria-selected={editorTab === 'env'} className={editorTab === 'env' ? 'active' : ''} onClick={() => setEditorTab('env')}>.env{envCount ? <em>{envCount}</em> : null}</button>
              </div>
              {editorTab === 'compose' ? (
                <textarea className="app-store-code cam-code" spellCheck="false" value={composeYaml} onChange={(event) => setComposeYaml(event.target.value)} aria-label="docker-compose.yml" />
              ) : (
                <textarea className="app-store-code cam-code" spellCheck="false" value={envTemplate} onChange={(event) => setEnvTemplate(event.target.value)} placeholder={'POSTGRES_PASSWORD=...\nTZ=Europe/Berlin'} aria-label=".env" />
              )}
              <div className="cam-editor-foot">
                {editorTab === 'compose' ? (
                  ports.length
                    ? <><span>{L('Detected ports', 'Erkannte Ports')}</span>{ports.map((port) => <b key={port} className="cam-chip">{port}</b>)}</>
                    : <span>{L('No published ports found (ports: "HOST:CONTAINER").', 'Keine veröffentlichten Ports gefunden (ports: "HOST:CONTAINER").')}</span>
                ) : <span>{L('KEY=value per line. Stored encrypted.', 'KEY=wert pro Zeile. Wird verschlüsselt gespeichert.')}</span>}
              </div>
            </section>
          </div>
        )}
        <div className="form-actions">
          <button type="button" className="btn-secondary" onClick={onClose}>{L('Cancel', 'Abbrechen')}</button>
          <button type="submit" className="btn-primary" disabled={busy || loading || (!editing && !clusters.length)}>{busy ? '…' : editing ? L('Save & apply', 'Speichern & anwenden') : L('Create app', 'App anlegen')}</button>
        </div>
      </form>
    </Frame>
  );
}
