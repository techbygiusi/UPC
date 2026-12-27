import { shrinkLogo } from '../utils/logo';
import AppStorePictures from './AppStorePictures'; // 1.5.158
import { portalConfirm } from '../services/confirm';
import { jumpToSetting } from '../utils/settingsSearch'; // 1.5.149
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import PillTabs from './PillTabs';
import PortalSelect from './PortalSelect';
import { ActionMenu, EmptyState, InlineNotice, SectionCard, SwitchCard, SwitchCards } from './UiBits';
import { adminApi, getErrorMessage, translateMessage } from '../services/api';
import { CheckIcon, RefreshIcon, SearchIcon } from './Icons';
import { AppIcon, appCategoryLabel } from './AppStoreShared';
import { useAuth } from '../context/AuthContext';
import { useSearchParams } from 'react-router-dom';
import TrashButton from './TrashButton';
import { useFloatingSave } from './FloatingSave';
const VARIABLE_TYPES = ['text', 'email', 'password', 'secret', 'number', 'select'];
const BUILTINS = ['HOSTNAME', 'CONTAINER_IP', 'APP_DIR', 'APP_SLUG', 'PUBLIC_URL', 'PUBLIC_HOST', 'TZ', 'MEMORY_MB', 'JAVA_MEMORY', 'JAVA_MEMORY_MB', 'URL_<PORT>', 'HOST_<PORT>', 'PUBLIC_PORT_<PORT>'];

// 1.3.140: when an installed app counts as ready (game servers keep
// downloading modpacks / server files after the containers started).
const READINESS_HELP = {
  auto: ['Docker health check of the image; otherwise all app ports must be listening inside the containers; otherwise the log must be quiet for 60 seconds.', 'Docker-Healthcheck des Images; sonst müssen alle App-Ports in den Containern lauschen; sonst muss das Log 60 Sekunden ruhig sein.'],
  healthcheck: ['Waits until every container with a Docker health check reports "healthy".', 'Wartet, bis jeder Container mit Docker-Healthcheck „healthy“ meldet.'],
  port: ['Waits until the server listens on this TCP or UDP port inside the container.', 'Wartet, bis der Server im Container auf diesem TCP- oder UDP-Port lauscht.'],
  log: ['Waits until this text appears in the app log, e.g. "Done (" for Minecraft.', 'Wartet, bis dieser Text im App-Log erscheint, z. B. „Done (“ bei Minecraft.'],
  command: ['Runs this command in the app folder; exit code 0 means ready.', 'Führt diesen Befehl im App-Ordner aus; Exit-Code 0 bedeutet bereit.'],
  none: ['The app counts as ready as soon as the installation is finished.', 'Die App gilt als bereit, sobald die Installation abgeschlossen ist.']
};

function ReadinessEditor({ value, onChange, L }) {
  const readiness = { type: 'auto', value: '', timeoutMinutes: 30, failureText: '', ...(value || {}) };
  const update = (patch) => onChange({ ...readiness, ...patch });
  const help = READINESS_HELP[readiness.type] || READINESS_HELP.auto;
  return (
    <div className="app-store-subsection">
      <div className="app-store-subsection-head">
        <strong>{L('Readiness check', 'Bereitschaftsprüfung')}</strong>
        <small>{L('After installation, restart or update the app is shown as "Starting…" until this check passes. After the time limit it is shown as "Not answering yet" and the portal keeps checking.', 'Nach Installation, Neustart oder Update wird die App als „Startet…“ angezeigt, bis diese Prüfung erfolgreich ist. Nach dem Zeitlimit erscheint „Antwortet noch nicht“ und das Portal prüft weiter.')}</small>
      </div>
      <div className="clean-form-grid compact two-up">
        <label><span>{L('Check', 'Prüfung')}</span>
          <PortalSelect value={readiness.type} onChange={(event) => update({ type: event.target.value, value: '' })}>
            <option value="auto">{L('Automatic', 'Automatisch')}</option>
            <option value="healthcheck">{L('Docker health check', 'Docker-Healthcheck')}</option>
            <option value="port">{L('Port is listening', 'Port lauscht')}</option>
            <option value="log">{L('Text in the log', 'Text im Log')}</option>
            <option value="command">{L('Own command', 'Eigener Befehl')}</option>
            <option value="none">{L('No check', 'Keine Prüfung')}</option>
          </PortalSelect>
        </label>
        <label><span>{L('Time limit (minutes)', 'Zeitlimit (Minuten)')}</span>
          <input type="number" min="1" max="360" value={readiness.timeoutMinutes} disabled={readiness.type === 'none'} onChange={(event) => update({ timeoutMinutes: Number(event.target.value) })} />
        </label>
        {readiness.type === 'port' ? (
          <label><span>{L('Port', 'Port')}</span><input type="number" min="1" max="65535" value={readiness.value} onChange={(event) => update({ value: event.target.value })} placeholder="25565" /></label>
        ) : null}
        {readiness.type === 'log' ? (
          <label><span>{L('Log text', 'Log-Text')}</span><input value={readiness.value} maxLength={200} spellCheck={false} onChange={(event) => update({ value: event.target.value })} placeholder="Done (" /></label>
        ) : null}
        {readiness.type === 'command' ? (
          <label className="app-store-readiness-command"><span>{L('Command', 'Befehl')}</span><input value={readiness.value} maxLength={250} spellCheck={false} onChange={(event) => update({ value: event.target.value })} placeholder="docker compose exec -T app rcon-cli list" /></label>
        ) : null}
        {readiness.type !== 'none' ? (
          <label className="app-store-readiness-command"><span>{L('Log text that means "start failed" (optional)', 'Log-Text für „Start fehlgeschlagen“ (optional)')}</span><input value={readiness.failureText || ''} maxLength={120} spellCheck={false} onChange={(event) => update({ failureText: event.target.value })} placeholder="Failed to create Steamworks" /></label>
        ) : null}
      </div>
      <small className="hint-text">{L(help[0], help[1])} {readiness.type !== 'none' ? L('Crashes (supervisord FATAL, Minecraft crash report, restart loops) are always detected.', 'Abstürze (supervisord FATAL, Minecraft-Crash-Report, Neustart-Schleifen) werden immer erkannt.') : ''}</small>
    </div>
  );
}

export const EMPTY_APP = {
  slug: '', name: '', category: '', icon: '', summaryEn: '', summaryDe: '', descriptionEn: '', descriptionDe: '', websiteUrl: '',
  composeYaml: 'services:\n  app:\n    image: \n    restart: unless-stopped\n    ports:\n      - "8080:8080"\n',
  envTemplate: '', variables: [], ports: [], credentials: [], outputs: [], postInstallEn: '', postInstallDe: '', postInstallCommands: [],
  minCores: 1, minMemoryMb: 1024, minDiskGb: 8, defaultCores: 1, defaultMemoryMb: 1024, defaultDiskGb: 8,
  groupIds: [], enabled: false, sortOrder: 100, fileManagerEnabled: false, fileManagerPath: '',
  readiness: { type: 'auto', value: '', timeoutMinutes: 30 },
  gameConsole: { enabled: false, command: '' }
};

const EXAMPLE_APP = {
  ...EMPTY_APP,
  slug: 'uptime-kuma',
  name: 'Uptime Kuma',
  category: 'Monitoring',
  icon: '',
  summaryEn: 'Self-hosted monitoring for websites, APIs and servers with status pages.',
  summaryDe: 'Selbst gehostetes Monitoring für Websites, APIs und Server mit Statusseiten.',
  descriptionEn: 'Uptime Kuma checks HTTP(s), TCP, DNS and many more targets and notifies you when something goes down.\n\nAfter the installation open the app and create your administrator account.',
  descriptionDe: 'Uptime Kuma prüft HTTP(s), TCP, DNS und viele weitere Ziele und benachrichtigt dich bei Ausfällen.\n\nÖffne die App nach der Installation und lege dein Administrator-Konto an.',
  websiteUrl: 'https://uptime.kuma.pet',
  composeYaml: 'services:\n  uptime-kuma:\n    image: louislam/uptime-kuma:1\n    container_name: uptime-kuma\n    restart: unless-stopped\n    ports:\n      - "3001:3001"\n    volumes:\n      - ./data:/app/data\n    environment:\n      - TZ={{TZ}}\n',
  ports: [{ key: 'WEB', name: 'Web UI', protocol: 'http', targetPort: 3001, publish: true, check: true, targetMethod: 'http', healthPath: '', primary: true }],
  postInstallEn: 'Open **{{PUBLIC_URL}}** and create the first administrator account.',
  postInstallDe: 'Öffne **{{PUBLIC_URL}}** und lege das erste Administrator-Konto an.',
  minMemoryMb: 1024,
  minDiskGb: 8
};

export function useL(language) {
  return useCallback((en, de) => (language === 'de' ? de : en), [language]);
}

function Toggle({ checked, onChange, label, disabled = false }) {
  return <button type="button" className={`toggle-clean ${checked ? 'active' : ''}`} onClick={() => onChange(!checked)} aria-pressed={checked} aria-label={label} disabled={disabled}><span /></button>;
}

// Compact switch with label, used for boolean options inside editor rows.
function Check({ checked, onChange, children, disabled = false }) {
  return (
    <button type="button" role="switch" aria-checked={!!checked} className={`app-store-switch ${checked ? 'on' : ''}`} onClick={() => onChange(!checked)} disabled={disabled}>
      <span className={`toggle-clean ${checked ? 'active' : ''}`} aria-hidden="true"><span /></span>
      <span className="app-store-switch-label">{children}</span>
    </button>
  );
}

function SettingRow({ title, description, children, wide = false }) {
  return (
    <div className={`app-store-setting-row ${wide ? 'is-wide' : ''}`}>
      <div className="app-store-setting-text">
        <strong>{title}</strong>
        {description ? <small>{description}</small> : null}
      </div>
      <div className="app-store-setting-control">{children}</div>
    </div>
  );
}

function SelectCard({ selected, onToggle, disabled = false, title, meta = [], warning = '' }) {
  return (
    <button type="button" aria-pressed={!!selected} className={`app-store-select-card ${selected ? 'selected' : ''} ${disabled ? 'is-disabled' : ''}`} onClick={onToggle} disabled={disabled && !selected}>
      <span className="app-store-select-body">
        <strong>{title}</strong>
        {meta.length ? <span className="app-store-select-meta">{meta.map((item) => <span key={item}>{item}</span>)}</span> : null}
        {warning ? <small className="app-store-select-warning">{warning}</small> : null}
      </span>
      {/* 1.5.50: a switch instead of a check box (project rule) */}
      <span className={`toggle-clean app-store-select-switch ${selected ? 'active' : ''}`} aria-hidden="true"><span /></span>
    </button>
  );
}

export function downloadJson(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportableApp(app) {
  const { id, revision, deploymentCount, createdAt, updatedAt, installerType, logoUrl, hasLogo, ...rest } = app;
  // Imported apps start disabled and untested on the target portal.
  return { format: 'hosting-portal-app/v1', ...rest, enabled: false, verified: false };
}

/* --------------------------------------------------------------- SETTINGS */

function SettingsCard({ L, settings, clusters, baseImage, onSave, onPrepare, busy, ready = true }) {
  const personal = useAuth().user?.portalMode === 'personal'; // 1.5.53
  const [draft, setDraft] = useState(settings);
  useEffect(() => { setDraft(settings); }, [settings]);
  const toggleCluster = (id, value) => setDraft((current) => ({
    ...current,
    clusterIds: value ? [...new Set([...(current.clusterIds || []), id])] : (current.clusterIds || []).filter((item) => item !== id)
  }));
  // 1.5.157: Save floats next to the Orion button once something changed (FloatingSave)
  useFloatingSave({ value: draft, ready, onSave: () => onSave(draft), onReset: setDraft });
  const dirty = JSON.stringify(draft) !== JSON.stringify(settings); // 1.5.158: missing since the floating save (1.5.157), the page crashed
  // 1.5.149: selected clusters that keep the App Store hidden for users (no IP pool or VMID range)
  const [, setSearchParams] = useSearchParams();
  const missing = (cluster) => (cluster.selfService && cluster.poolConfigured === false ? 'pool' : cluster.selfService && cluster.vmidConfigured === false ? 'vmid' : '');
  const blocked = clusters.filter((cluster) => (draft.clusterIds || []).includes(cluster.id) && missing(cluster));
  const allBlocked = !!draft.enabled && blocked.length > 0 && clusters.filter((cluster) => (draft.clusterIds || []).includes(cluster.id) && cluster.selfService).length === blocked.length;
  // 1.5.149: the link opens Self-Service on the tab Network & IDs and lets the missing field light up
  const openSelfService = (event) => {
    event.preventDefault();
    setSearchParams({ tab: 'selfservice' });
    const vmidOnly = blocked.length && blocked.every((cluster) => missing(cluster) === 'vmid');
    window.setTimeout(() => jumpToSetting({ tab: ['Network & IDs', 'Netzwerk & IDs'], label: vmidOnly ? ['VMID from', 'VMID von'] : ['IP from', 'IP von'] }), 250);
  };

  // 1.3.121: three sections directly on the page (no box in box).
  return (
    <>
    {/* 1.5.122: no card title: it repeated the page title above */}
    <SectionCard
      subtitle={L(
        'Users only see the App Store when it is enabled, at least one selected cluster allows Self-service and has an IP pool, and at least one app is enabled for them.',
        'Benutzer sehen den App Store nur, wenn er aktiv ist, mindestens ein ausgewählter Cluster Self-Service erlaubt und einen IP-Pool hat und mindestens eine App für sie freigegeben ist.'
      )}
      className="app-store-settings-card admin-services-list-card"
      before={(
        // 1.5.149: each setting is a card of its own (no box in a box); the Save button stays under the clusters
        <SwitchCards className="app-store-switch-cards">
          <SwitchCard
            title={L('Enable App Store', 'App Store aktivieren')}
            hint={personal ? L('When disabled, the App Store is hidden in the user view.', 'Wenn deaktiviert, ist der App Store in der Benutzersicht ausgeblendet.') : L('When disabled, the App Store is completely hidden for users.', 'Wenn deaktiviert, ist der App Store für Benutzer komplett ausgeblendet.')}
            checked={!!draft.enabled}
            onChange={(value) => setDraft((current) => ({ ...current, enabled: value }))}
          />
          <SwitchCard
            title={L('Allow custom apps', 'Eigene Apps erlauben')}
            hint={L('Users can run their own Docker Compose file under Apps (own container with Docker, not in the catalog). Orion may create and edit them too.', 'Benutzer können unter Apps eine eigene Docker-Compose-Datei starten (eigener Container mit Docker, nicht im Katalog). Orion darf sie ebenfalls anlegen und bearbeiten.')}
            checked={draft.customApps !== false}
            onChange={(value) => setDraft((current) => ({ ...current, customApps: value }))}
          />
          <SwitchCard
            title={L('Base image', 'Basisimage')}
            hint={L(
              'Downloaded automatically from the Proxmox appliance index onto each node\'s template storage. Independent of the Templates page.',
              'Wird automatisch aus dem Proxmox-Appliance-Index in den Vorlagen-Storage jeder Node geladen. Unabhängig von der Seite Vorlagen.'
            )}
          >
            <PortalSelect value={draft.debianVersion} onChange={(event) => setDraft((current) => ({ ...current, debianVersion: event.target.value }))} aria-label={L('Base image', 'Basisimage')}>
              <option value="12">Debian 12 (Bookworm)</option>
              <option value="13">Debian 13 (Trixie)</option>
            </PortalSelect>
          </SwitchCard>
        </SwitchCards>
      )}
    >
      {null}
    </SectionCard>

    <SectionCard
      title={L('Clusters', 'Cluster')}
      subtitle={L('Apps are installed on the selected clusters. The cluster needs Self-service and an IP pool.', 'Apps werden auf den ausgewählten Clustern installiert. Der Cluster braucht Self-Service und einen IP-Pool.')}
      className="app-store-clusters-card admin-services-list-card"
    >
        {!clusters.length ? <small className="hint-text">{L('No clusters configured.', 'Keine Cluster konfiguriert.')}</small> : null}
        {blocked.length ? (
          <InlineNotice tone="warning" persistent>
            {allBlocked ? L('Users do not see the App Store yet. ', 'Benutzer sehen den App Store noch nicht. ') : null}
            {L(`Apps need an IP pool${blocked.some((cluster) => missing(cluster) === 'vmid') ? ' and a VMID range' : ''} for the cluster under Self-Service. Missing: ${blocked.map((cluster) => `${cluster.name} (${missing(cluster) === 'pool' ? 'IP pool' : 'VMID range'})`).join(', ')}. `,
              `Apps brauchen für den Cluster unter Self-Service einen IP-Pool${blocked.some((cluster) => missing(cluster) === 'vmid') ? ' und einen VMID-Bereich' : ''}. Fehlt bei: ${blocked.map((cluster) => `${cluster.name} (${missing(cluster) === 'pool' ? 'IP-Pool' : 'VMID-Bereich'})`).join(', ')}. `)}
            <a href="/admin?tab=selfservice" onClick={openSelfService}>{L('Open Self-Service', 'Self-Service öffnen')}</a>
          </InlineNotice>
        ) : null}
        <div className="app-store-select-grid">
          {clusters.map((cluster) => (
            <SelectCard
              key={cluster.id}
              selected={(draft.clusterIds || []).includes(cluster.id)}
              onToggle={() => toggleCluster(cluster.id, !(draft.clusterIds || []).includes(cluster.id))}
              disabled={!cluster.selfService}
              title={cluster.name}
              warning={missing(cluster) === 'pool' ? L('No IP pool set', 'Kein IP-Pool gesetzt') : missing(cluster) === 'vmid' ? L('No VMID range set', 'Kein VMID-Bereich gesetzt') : ''}
              meta={[
                `${cluster.maxCores} CPU`,
                `${Math.floor(cluster.maxMemoryMb / 1024)} GB RAM`,
                `${cluster.maxDiskGb} GB ${L('disk', 'Speicher')}`,
                cluster.publicAccess ? L('Public Access', 'Öffentlicher Zugriff') : L('No Public Access', 'Kein öffentlicher Zugriff')
              ]}
            />
          ))}
        </div>
    </SectionCard>

    <SectionCard
      title={L('Prepare base image', 'Basisimage vorbereiten')}
      subtitle={L(
        'Optional: downloads the Debian image on every online node now instead of during the first installation. The Proxmox token needs Datastore.AllocateTemplate.',
        'Optional: lädt das Debian-Image jetzt auf alle Online-Nodes statt bei der ersten Installation. Der Proxmox-Token benötigt Datastore.AllocateTemplate.'
      )}
      className="app-store-prepare-card admin-services-list-card"
      action={<button type="button" className="btn-secondary" onClick={onPrepare} disabled={busy || baseImage?.running || dirty}>{baseImage?.running ? L('Preparing…', 'Wird vorbereitet…') : L('Prepare now', 'Jetzt vorbereiten')}</button>}
    >
      {baseImage?.results?.length ? (
        <div className="app-store-base-results">
          {baseImage.results.map((item, index) => (
            <div key={`${item.clusterId}-${item.node}-${index}`} className={`app-store-base-result ${item.ok ? 'ok' : 'error'}`}>
              <span className={`status-badge ${item.ok ? 'success' : 'danger'}`}>{item.ok ? 'OK' : L('Error', 'Fehler')}</span>
              <span>{[item.clusterName, item.node].filter(Boolean).join(' · ')}</span>
              <small>{item.message}</small>
            </div>
          ))}
        </div>
      ) : null}
    </SectionCard>
    </>
  );
}

/* ----------------------------------------------------------------- EDITOR */

function RowHeader({ title, onRemove, L }) {
  return (
    <div className="app-store-row-head">
      <strong>{title}</strong>
      <button type="button" className="btn-secondary btn-small" onClick={onRemove}>{L('Remove', 'Entfernen')}</button>
    </div>
  );
}

function VariablesEditor({ value, onChange, L }) {
  const update = (index, patch) => onChange(value.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  return (
    <div className="app-store-rows">
      {value.map((variable, index) => (
        <div key={index} className="app-store-row-card">
          <RowHeader title={variable.key || L('New variable', 'Neue Variable')} onRemove={() => onChange(value.filter((_, i) => i !== index))} L={L} />
          <div className="clean-form-grid compact app-store-row-grid">
            <label><span>Key</span><input value={variable.key || ''} onChange={(event) => update(index, { key: event.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '') })} placeholder="ADMIN_EMAIL" /></label>
            <label><span>{L('Type', 'Typ')}</span>
              <PortalSelect value={variable.type || 'text'} onChange={(event) => update(index, { type: event.target.value })}>
                {VARIABLE_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
              </PortalSelect>
            </label>
            <label><span>{L('Label (EN)', 'Label (EN)')}</span><input value={variable.labelEn || ''} onChange={(event) => update(index, { labelEn: event.target.value })} /></label>
            <label><span>{L('Label (DE)', 'Label (DE)')}</span><input value={variable.labelDe || ''} onChange={(event) => update(index, { labelDe: event.target.value })} /></label>
            {variable.type === 'secret' ? (
              <>
                <label><span>{L('Length', 'Länge')}</span><input type="number" min="16" max="128" value={variable.length || 24} onChange={(event) => update(index, { length: Number(event.target.value) })} /></label>
                <label><span>{L('Format', 'Format')}</span><PortalSelect value={variable.format || 'alnum'} onChange={(event) => update(index, { format: event.target.value })}>
                  <option value="alnum">{L('Letters and digits', 'Buchstaben und Ziffern')}</option>
                  <option value="hex">{L('Hex (0-9, a-f) – e.g. openssl rand -hex', 'Hex (0-9, a-f) – z. B. openssl rand -hex')}</option>
                  <option value="base64">{L('Base64 – e.g. openssl rand -base64', 'Base64 – z. B. openssl rand -base64')}</option>
                </PortalSelect></label>
              </>
            ) : null}
            {variable.type === 'number' ? (
              <>
                <label><span>Min</span><input type="number" value={variable.min ?? 0} onChange={(event) => update(index, { min: Number(event.target.value) })} /></label>
                <label><span>Max</span><input type="number" value={variable.max ?? 1000000} onChange={(event) => update(index, { max: Number(event.target.value) })} /></label>
              </>
            ) : null}
            {variable.type === 'select' ? (
              <label className="span-full"><span>{L('Options (comma separated)', 'Optionen (kommagetrennt)')}</span><input value={Array.isArray(variable.options) ? variable.options.join(', ') : (variable.options || '')} onChange={(event) => update(index, { options: event.target.value })} /></label>
            ) : null}
            {!['secret', 'password'].includes(variable.type) ? (
              <label><span>{L('Default', 'Standardwert')}</span><input value={variable.default ?? ''} onChange={(event) => update(index, { default: event.target.value })} /></label>
            ) : null}
            <label><span>{L('Hint (EN)', 'Hinweis (EN)')}</span><input value={variable.hintEn || ''} onChange={(event) => update(index, { hintEn: event.target.value })} /></label>
            <label><span>{L('Hint (DE)', 'Hinweis (DE)')}</span><input value={variable.hintDe || ''} onChange={(event) => update(index, { hintDe: event.target.value })} /></label>
            {variable.type !== 'secret' ? <div className="app-store-row-switches span-full"><Check checked={variable.required} onChange={(checked) => update(index, { required: checked })}>{L('Required', 'Pflichtfeld')}</Check></div> : <small className="hint-text span-full">{L('Generated automatically per installation and never shown in the install form.', 'Wird pro Installation automatisch erzeugt und nie im Installationsformular angezeigt.')}</small>}
          </div>
        </div>
      ))}
      <button type="button" className="btn-secondary btn-small" onClick={() => onChange([...value, { key: '', type: 'text', labelEn: '', labelDe: '', required: false }])}>{L('Add variable', 'Variable hinzufügen')}</button>
    </div>
  );
}

function PortsEditor({ value, onChange, L }) {
  const update = (index, patch) => onChange(value.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  const setPrimary = (index) => onChange(value.map((item, i) => ({ ...item, primary: i === index, setup: i === index ? false : item.setup })));
  // 1.4.67: one setup page (e.g. Nextcloud AIO interface) until the primary website answers.
  const setSetup = (index, checked) => onChange(value.map((item, i) => ({ ...item, setup: checked ? i === index : (i === index ? false : item.setup) })));
  return (
    <div className="app-store-rows">
      {value.map((port, index) => (
        <div key={index} className="app-store-row-card">
          <RowHeader title={`${port.key || L('New port', 'Neuer Port')} · ${(port.protocol || 'http').toUpperCase()} ${port.targetPort || ''}`} onRemove={() => onChange(value.filter((_, i) => i !== index))} L={L} />
          <div className="clean-form-grid compact app-store-row-grid">
            <label><span>Key</span><input value={port.key || ''} onChange={(event) => update(index, { key: event.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '') })} placeholder="WEB" /></label>
            <label><span>{L('Name', 'Name')}</span><input value={port.name || ''} onChange={(event) => update(index, { name: event.target.value })} placeholder="Web UI" /></label>
            <label><span>{L('Protocol', 'Protokoll')}</span>
              <PortalSelect value={port.protocol || 'http'} onChange={(event) => update(index, { protocol: event.target.value })}>
                <option value="http">HTTP(S) website</option>
                <option value="tcp">TCP</option>
                <option value="udp">UDP</option>
              </PortalSelect>
            </label>
            <label><span>{L('Port in the container (host side)', 'Port im Container (Host-Seite)')}</span><input type="number" min="1" max="65535" value={port.targetPort || ''} onChange={(event) => update(index, { targetPort: Number(event.target.value) })} /></label>
            {port.protocol === 'http' || !port.protocol ? (
              <>
                <label><span>{L('Target method', 'Ziel-Methode')}</span>
                  <PortalSelect value={port.targetMethod || 'http'} onChange={(event) => update(index, { targetMethod: event.target.value })}>
                    <option value="http">http</option><option value="https">https</option><option value="h2c">h2c</option>
                  </PortalSelect>
                </label>
                <label><span>{L('Health path (optional)', 'Health-Pfad (optional)')}</span><input value={port.healthPath || ''} onChange={(event) => update(index, { healthPath: event.target.value })} placeholder="/" /></label>
              </>
            ) : (
              <label><span>{L('Preferred public port (optional)', 'Bevorzugter öffentlicher Port (optional)')}</span><input type="number" min="1" max="65535" value={port.publicPort || ''} onChange={(event) => update(index, { publicPort: event.target.value ? Number(event.target.value) : '' })} /></label>
            )}
          </div>
          {/* Switches in their own row: they never sit between input fields. */}
          <div className="app-store-row-switches">
            {port.protocol === 'http' || !port.protocol ? <Check checked={port.primary} onChange={() => setPrimary(index)}>{L('Primary website (PUBLIC_URL)', 'Haupt-Website (PUBLIC_URL)')}</Check> : null}
            {port.protocol === 'tcp' || port.protocol === 'udp' ? <Check checked={!!port.publicPortStrict} onChange={() => update(index, { publicPortStrict: !port.publicPortStrict })}>{L('Exactly this public port', 'Genau diesen öffentlichen Port')}</Check> : null}
            <Check checked={port.publish !== false} onChange={(checked) => update(index, { publish: checked })}>{L('Create Public Access automatically', 'Öffentlichen Zugriff automatisch erstellen')}</Check>
            {port.protocol !== 'udp' ? <Check checked={port.check !== false} onChange={(checked) => update(index, { check: checked })}>{L('Wait until reachable', 'Warten bis erreichbar')}</Check> : null}
            {port.protocol !== 'udp' ? <Check checked={port.healthCheck !== false} onChange={(checked) => update(index, { healthCheck: checked })}>{L('Health check in Pangolin', 'Gesundheitscheck in Pangolin')}</Check> : null}
            {(port.protocol === 'http' || !port.protocol) && !port.primary ? <Check checked={!!port.setup} onChange={(checked) => setSetup(index, checked)}>{L('Setup page until the primary website answers', 'Einrichtungsseite, bis die Haupt-Website antwortet')}</Check> : null}
          </div>
          {port.setup && !port.primary ? <small className="app-store-port-hint">{L('Users get an own "Open setup" button next to "Open". Until the primary website answers (HTTP on its health path, e.g. /status.php), the setup button is the main action. The installation does not wait for the primary website.', 'Nutzer bekommen neben „Öffnen“ einen eigenen Button „Einrichtung öffnen“. Bis die Haupt-Website antwortet (HTTP auf ihrem Health-Pfad, z. B. /status.php), ist die Einrichtung die Hauptaktion. Auf die Haupt-Website wird bei der Installation nicht gewartet.')}</small> : null}
        </div>
      ))}
      <button type="button" className="btn-secondary btn-small" onClick={() => onChange([...value, { key: value.length ? '' : 'WEB', name: '', protocol: 'http', targetPort: 8080, publish: true, check: true, targetMethod: 'http', primary: !value.some((item) => item.primary) }])}>{L('Add port', 'Port hinzufügen')}</button>
    </div>
  );
}

function CredentialsEditor({ value, onChange, L }) {
  const update = (index, patch) => onChange(value.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  const setManagement = (index, checked) => onChange(value.map((item, i) => ({ ...item, management: i === index ? checked : (checked ? false : item.management) })));
  return (
    <div className="app-store-rows">
      {value.map((credential, index) => (
        <div key={index} className="app-store-row-card">
          <RowHeader title={credential.label || L('New credential', 'Neue Zugangsdaten')} onRemove={() => onChange(value.filter((_, i) => i !== index))} L={L} />
          <div className="clean-form-grid compact app-store-row-grid">
            <label><span>{L('Label', 'Bezeichnung')}</span><input value={credential.label || ''} onChange={(event) => update(index, { label: event.target.value })} placeholder="Admin login" /></label>
            <label><span>{L('Username', 'Benutzername')}</span><input value={credential.username || ''} onChange={(event) => update(index, { username: event.target.value })} placeholder="{{ADMIN_USER}}" /></label>
            <label><span>{L('Secret', 'Passwort')}</span><input value={credential.secret || ''} onChange={(event) => update(index, { secret: event.target.value })} placeholder="{{ADMIN_PASSWORD}}" /></label>
            <label><span>URL</span><input value={credential.url || ''} onChange={(event) => update(index, { url: event.target.value })} placeholder="{{PUBLIC_URL}}" /></label>
            <label className="span-full"><span>{L('Notes', 'Notizen')}</span><input value={credential.notes || ''} onChange={(event) => update(index, { notes: event.target.value })} /></label>
            <div className="app-store-row-switches span-full"><Check checked={credential.management} onChange={(checked) => setManagement(index, checked)}>{L('Use as management page login', 'Als Login der Management-Seite verwenden')}</Check></div>
          </div>
        </div>
      ))}
      <button type="button" className="btn-secondary btn-small" onClick={() => onChange([...value, { label: '', username: '', secret: '', url: '{{PUBLIC_URL}}', notes: '', management: false }])}>{L('Add credential', 'Zugangsdaten hinzufügen')}</button>
    </div>
  );
}

function OutputsEditor({ value, onChange, L }) {
  const update = (index, patch) => onChange(value.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  return (
    <div className="app-store-rows">
      {value.map((output, index) => (
        <div key={index} className="app-store-row-card">
          <RowHeader title={output.key || L('New value', 'Neuer Wert')} onRemove={() => onChange(value.filter((_, i) => i !== index))} L={L} />
          <div className="clean-form-grid compact app-store-row-grid">
            <label><span>Key</span><input value={output.key || ''} onChange={(event) => update(index, { key: event.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '') })} placeholder="ADMIN_TOKEN" /></label>
            <label><span>{L('Label (EN)', 'Label (EN)')}</span><input value={output.labelEn || ''} onChange={(event) => update(index, { labelEn: event.target.value })} placeholder="Server admin key" /></label>
            <label><span>{L('Label (DE)', 'Label (DE)')}</span><input value={output.labelDe || ''} onChange={(event) => update(index, { labelDe: event.target.value })} placeholder="Server-Admin-Schlüssel" /></label>
            <label className="span-full"><span>{L('Pattern (regular expression with one capture group)', 'Muster (regulärer Ausdruck mit einer Gruppe)')}</span><input className="app-store-code" value={output.pattern || ''} onChange={(event) => update(index, { pattern: event.target.value })} placeholder="token=(\S+)" spellCheck="false" /></label>
            <label><span>{L('Hint (EN)', 'Hinweis (EN)')}</span><input value={output.hintEn || ''} onChange={(event) => update(index, { hintEn: event.target.value })} /></label>
            <label><span>{L('Hint (DE)', 'Hinweis (DE)')}</span><input value={output.hintDe || ''} onChange={(event) => update(index, { hintDe: event.target.value })} /></label>
            <div className="app-store-row-switches span-full"><Check checked={output.secret !== false} onChange={(checked) => update(index, { secret: checked })}>{L('Secret (hidden until revealed)', 'Geheim (verborgen bis angezeigt)')}</Check></div>
          </div>
        </div>
      ))}
      <button type="button" className="btn-secondary btn-small" onClick={() => onChange([...value, { key: '', labelEn: '', labelDe: '', pattern: '', secret: true }])}>{L('Add value', 'Wert hinzufügen')}</button>
    </div>
  );
}

function CommandsEditor({ value, onChange, L }) {
  const update = (index, patch) => onChange(value.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  return (
    <div className="app-store-rows">
      {value.map((item, index) => (
        <div key={index} className="app-store-row-card">
          <RowHeader title={item.labelEn || item.labelDe || L('New command', 'Neuer Befehl')} onRemove={() => onChange(value.filter((_, i) => i !== index))} L={L} />
          <div className="clean-form-grid compact app-store-row-grid">
            <label><span>{L('Label (EN)', 'Label (EN)')}</span><input value={item.labelEn || ''} onChange={(event) => update(index, { labelEn: event.target.value })} placeholder="Show the admin key" /></label>
            <label><span>{L('Label (DE)', 'Label (DE)')}</span><input value={item.labelDe || ''} onChange={(event) => update(index, { labelDe: event.target.value })} placeholder="Admin-Schlüssel anzeigen" /></label>
            <label className="span-full"><span>{L('Command', 'Befehl')}</span><textarea className="app-store-code" rows="2" value={item.command || ''} onChange={(event) => update(index, { command: event.target.value })} placeholder="cd /opt/teamspeak && docker compose logs | grep token=" spellCheck="false" /></label>
          </div>
        </div>
      ))}
      <button type="button" className="btn-secondary btn-small" onClick={() => onChange([...value, { labelEn: '', labelDe: '', command: '' }])}>{L('Add command', 'Befehl hinzufügen')}</button>
    </div>
  );
}

export function AppEditor({ initial, groups, L, onCancel, onSaved, mac = false }) {
  const personal = useAuth().user?.portalMode === 'personal'; // 1.5.53: no users and groups
  const [app, setApp] = useState(() => ({ ...EMPTY_APP, ...initial }));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  const set = (field, value) => setApp((current) => ({ ...current, [field]: value }));
  const isNew = !initial?.id;
  const [tab, setTab] = useState('general');
  const [pictureCount, setPictureCount] = useState(0);
  const [featureBusy, setFeatureBusy] = useState(false); // 1.5.158
  const count = (list) => (Array.isArray(list) && list.length ? list.length : 0);
  const tabs = [
    { id: 'general', label: L('General', 'Allgemein') },
    { id: 'recipe', label: L('Recipe', 'Rezept') },
    { id: 'variables', label: L('Variables', 'Variablen'), count: count(app.variables) },
    { id: 'ports', label: L('Ports & access', 'Ports & Zugriff'), count: count(app.ports) },
    { id: 'credentials', label: L('Credentials & values', 'Zugangsdaten & Werte'), count: count(app.credentials) + count(app.outputs) },
    { id: 'availability', label: L('Resources & visibility', 'Ressourcen & Sichtbarkeit') },
    { id: 'after', label: L('After installation', 'Nach der Installation'), count: count(app.postInstallCommands) },
    { id: 'pictures', label: L('Pictures', 'Bilder'), count: pictureCount || 0 } // 1.5.158
  ];
  // Open the tab that contains the field a server-side validation error names.
  const tabForError = (message) => {
    const text = String(message || '');
    if (/Post-install|Readiness/i.test(text)) return 'after';
    if (/Docker Compose|\.env template|compose/i.test(text)) return 'recipe';
    if (/Log value|values from logs|Credential/i.test(text)) return 'credentials';
    if (/Port|Public Access|HTTP|TCP|UDP/.test(text)) return 'ports';
    if (/Variable|placeholder/i.test(text)) return 'variables';
    if (/Minimum|Default|Sort order|Groups|File manager|Game Console/i.test(text)) return 'availability';
    return 'general';
  };

  const onIconFile = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { setError(L('The logo file is too large.', 'Die Logo-Datei ist zu groß.')); return; }
    const reader = new FileReader();
    reader.onload = async () => {
      const shrunk = await shrinkLogo(String(reader.result || ''));
      if (shrunk.length > 690000) { setError(L('The logo must be smaller than 512 KB.', 'Das Logo muss kleiner als 512 KB sein.')); return; }
      set('icon', shrunk);
    };
    reader.readAsDataURL(file);
  };

  const [logoUrlInput, setLogoUrlInput] = useState('');
  const [logoBusy, setLogoBusy] = useState(false);
  const [logoNotice, setLogoNotice] = useState('');
  const loadLogo = async (source) => {
    setLogoBusy(true);
    setLogoNotice('');
    setError('');
    try {
      const response = await adminApi.discoverAppStoreLogo(source);
      set('icon', await shrinkLogo(response.data?.logo?.dataUrl || ''));
      setLogoNotice(response.data?.logo?.sourceUrl ? `${L('Loaded from', 'Geladen von')} ${response.data.logo.sourceUrl}` : '');
      setLogoUrlInput('');
    } catch (err) {
      setError(getErrorMessage(err, L('The logo could not be loaded.', 'Das Logo konnte nicht geladen werden.')));
    } finally {
      setLogoBusy(false);
    }
  };
  const loadExample = () => {
    setApp({ ...EXAMPLE_APP });
    loadLogo({ websiteUrl: EXAMPLE_APP.websiteUrl });
  };

  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const payload = { ...app };
      const response = isNew ? await adminApi.createAppStoreApp(payload) : await adminApi.updateAppStoreApp(initial.id, payload);
      onSaved(response.data?.app, isNew);
    } catch (err) {
      const message = getErrorMessage(err, L('The app could not be saved.', 'Die App konnte nicht gespeichert werden.'));
      setError(message);
      setTab(tabForError(err?.response?.data?.error || err?.response?.data?.message || message));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setBusy(false);
    }
  };

  // 1.4.120: inside the desktop App Store app (macOS look, tabs as segmented control, buttons bottom right).
  const tabContent = (
    <>
      {tab === 'general' ? (
      <SectionCard title={L('General', 'Allgemein')} subtitle={L('Name, logo and descriptions shown in the App Store.', 'Name, Logo und Beschreibungen im App Store.')}>
        <div className="clean-form-grid compact two-up">
          <label><span>{L('Name', 'Name')}</span><input value={app.name} onChange={(event) => set('name', event.target.value)} required /></label>
          <label><span>Slug</span><input value={app.slug} onChange={(event) => set('slug', event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ''))} placeholder="nextcloud" required /></label>
          <label><span>{L('Category', 'Kategorie')}</span><input value={app.category} onChange={(event) => set('category', event.target.value)} placeholder="Productivity" /></label>
          <label><span>{L('Website', 'Website')}</span><input value={app.websiteUrl} onChange={(event) => set('websiteUrl', event.target.value)} placeholder="https://…" /></label>
          <div className="span-full app-store-logo-field">
            <span className="app-store-field-label">{L('Logo', 'Logo')}</span>
            <div className="app-store-logo-editor">
              <AppIcon src={app.icon} name={app.name} size={72} logo />
              <div className="app-store-logo-controls">
                <div className="app-store-logo-row">
                  <input value={logoUrlInput} onChange={(event) => setLogoUrlInput(event.target.value)} placeholder={L('Image URL (https://…/logo.svg)', 'Bild-URL (https://…/logo.svg)')} />
                  <button type="button" className="btn-secondary btn-small" onClick={() => (logoUrlInput.trim() ? loadLogo({ url: logoUrlInput }) : setLogoNotice(L('Enter an image URL first.', 'Zuerst eine Bild-URL eingeben.')))} disabled={logoBusy}>{L('Load', 'Laden')}</button>
                </div>
                <div className="app-store-logo-row">
                  <button type="button" className="btn-secondary btn-small" onClick={() => (String(app.websiteUrl || '').trim() ? loadLogo({ websiteUrl: app.websiteUrl }) : setLogoNotice(L('Enter the website first.', 'Zuerst die Website eingeben.')))} disabled={logoBusy}>{logoBusy ? L('Loading…', 'Wird geladen…') : L('Load from website', 'Von Website laden')}</button>
                  <button type="button" className="btn-secondary btn-small" onClick={() => fileRef.current?.click()} disabled={logoBusy}>{L('Upload', 'Hochladen')}</button>
                  {app.icon ? <button type="button" className="btn-secondary btn-small" onClick={() => set('icon', '')} disabled={logoBusy}>{L('Remove', 'Entfernen')}</button> : null}
                </div>
                <small className="hint-text">{logoNotice || L(
                  'Required to enable the app. Logos are stored in the portal, so they are always shown. If no logo is set, it is loaded from the website automatically when saving (GitHub links use the organisation avatar).',
                  'Pflicht zum Aktivieren. Logos werden im Portal gespeichert und dadurch immer angezeigt. Ist keins gesetzt, wird es beim Speichern automatisch von der Website geladen (bei GitHub-Links der Organisations-Avatar).'
                )}</small>
              </div>
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml,image/gif,image/x-icon" hidden onChange={onIconFile} />
            </div>
          </div>
          <label><span>{L('Short description (EN)', 'Kurzbeschreibung (EN)')}</span><input value={app.summaryEn} onChange={(event) => set('summaryEn', event.target.value)} /></label>
          <label><span>{L('Short description (DE)', 'Kurzbeschreibung (DE)')}</span><input value={app.summaryDe} onChange={(event) => set('summaryDe', event.target.value)} /></label>
          <label><span>{L('Description (EN, Markdown)', 'Beschreibung (EN, Markdown)')}</span><textarea rows="5" value={app.descriptionEn} onChange={(event) => set('descriptionEn', event.target.value)} /></label>
          <label><span>{L('Description (DE, Markdown)', 'Beschreibung (DE, Markdown)')}</span><textarea rows="5" value={app.descriptionDe} onChange={(event) => set('descriptionDe', event.target.value)} /></label>
        </div>
      </SectionCard>
      ) : null}

      {tab === 'pictures' ? (
      <SectionCard title={L('Pictures', 'Bilder')} subtitle={L('Shown in the App Store on the tile, in the highlight and on the detail page.', 'Erscheinen im App Store auf der Kachel, oben in der Empfehlung und auf der Detailseite.')}>
        {isNew ? <p className="hint-text">{L('Save the app once, then you can add pictures.', 'Speichere die App einmal, dann kannst du Bilder hinzufügen.')}</p>
          : <AppStorePictures appId={initial.id} fromSource={!!initial?.sourceId} L={L} onCount={setPictureCount} />}
      </SectionCard>
      ) : null}

      {tab === 'recipe' ? (
      <SectionCard
        title={L('Recipe', 'Rezept')}
        subtitle={L('Docker Compose deployment in /opt/<slug>. Use {{KEY}} placeholders for variables and built-ins.', 'Docker-Compose-Deployment in /opt/<slug>. Platzhalter {{KEY}} für Variablen und eingebaute Werte verwenden.')}
      >
        <div className="app-store-builtins">
          <strong>{L('Built-in placeholders', 'Eingebaute Platzhalter')}</strong>
          <div>{BUILTINS.map((item) => <code key={item}>{`{{${item}}}`}</code>)}</div>
          <small className="hint-text">{L(
            'User values never contain quotes, $, backslashes or line breaks. Prefer passing them via the .env file (${KEY} in the compose file).',
            'Benutzereingaben enthalten nie Anführungszeichen, $, Backslashes oder Zeilenumbrüche. Am besten über die .env-Datei übergeben (${KEY} in der Compose-Datei).'
          )}</small>
        </div>
        <div className="clean-form-grid compact">
          <label className="span-full"><span>docker-compose.yml</span><textarea className="app-store-code" rows="16" spellCheck="false" value={app.composeYaml} onChange={(event) => set('composeYaml', event.target.value)} /></label>
          <label className="span-full"><span>{L('.env template (optional)', '.env-Vorlage (optional)')}</span><textarea className="app-store-code" rows="6" spellCheck="false" value={app.envTemplate} onChange={(event) => set('envTemplate', event.target.value)} placeholder={'DB_PASSWORD={{DB_PASSWORD}}\nAPP_URL={{PUBLIC_URL}}'} /></label>
        </div>
      </SectionCard>
      ) : null}

      {tab === 'variables' ? (
      <SectionCard title={L('Variables', 'Variablen')} subtitle={L('Fields in the install form. "secret" values are generated automatically (e.g. database passwords).', 'Felder im Installationsformular. „secret“-Werte werden automatisch erzeugt (z. B. Datenbank-Passwörter).')}>
        <VariablesEditor value={app.variables || []} onChange={(value) => set('variables', value)} L={L} />
      </SectionCard>
      ) : null}

      {tab === 'ports' ? (
      <SectionCard title={L('Ports & Public Access', 'Ports & öffentlicher Zugriff')} subtitle={L('Declared ports are health-checked and published through Pangolin when the cluster allows it. HTTP container ports must be inside the allowed HTTP port ranges; TCP/UDP public ports are picked from the allowed range.', 'Deklarierte Ports werden geprüft und über Pangolin veröffentlicht, wenn der Cluster das erlaubt. HTTP-Container-Ports müssen in den erlaubten HTTP-Portbereichen liegen; öffentliche TCP/UDP-Ports werden aus dem erlaubten Bereich gewählt.')}>
        <PortsEditor value={app.ports || []} onChange={(value) => set('ports', value)} L={L} />
      </SectionCard>
      ) : null}

      {tab === 'credentials' ? (
      <>
      <SectionCard title={L('Credentials', 'Zugangsdaten')} subtitle={L('Stored in the new service after installation. Placeholders are resolved with the final values.', 'Werden nach der Installation im neuen Service gespeichert. Platzhalter werden mit den finalen Werten ersetzt.')}>
        <CredentialsEditor value={app.credentials || []} onChange={(value) => set('credentials', value)} L={L} />
      </SectionCard>

      <SectionCard title={L('Values from the app log', 'Werte aus dem App-Log')} subtitle={L('After the installation the portal reads these values from the container logs (e.g. a TeamSpeak privilege key), stores them in the service credentials and shows them to the user with a copy button.', 'Nach der Installation liest das Portal diese Werte aus den Container-Logs (z. B. den TeamSpeak-Privilege-Key), speichert sie in den Zugangsdaten des Service und zeigt sie dem Benutzer mit Kopieren-Button an.')}>
        <OutputsEditor value={app.outputs || []} onChange={(value) => set('outputs', value)} L={L} />
      </SectionCard>
      </>
      ) : null}

      {tab === 'availability' ? (
      <SectionCard title={L('Resources & visibility', 'Ressourcen & Sichtbarkeit')}>
        <div className="app-store-resource-groups">
          <div className="app-store-resource-group">
            <strong>{L('Minimum', 'Minimum')}</strong>
            <small>{L('Users cannot choose less. Clusters with lower limits are not offered.', 'Weniger kann nicht gewählt werden. Cluster mit kleineren Limits werden nicht angeboten.')}</small>
            <div className="clean-form-grid compact app-store-resource-inputs">
              <label><span>CPU</span><input type="number" min="1" max="64" value={app.minCores} onChange={(event) => set('minCores', Number(event.target.value))} /></label>
              <label><span>RAM (GB)</span><input type="number" min="1" max="256" value={Math.round(app.minMemoryMb / 1024)} onChange={(event) => set('minMemoryMb', Number(event.target.value) * 1024)} /></label>
              <label><span>{L('Disk (GB)', 'Speicher (GB)')}</span><input type="number" min="4" max="128" value={app.minDiskGb} onChange={(event) => set('minDiskGb', Number(event.target.value))} /></label>
            </div>
          </div>
          <div className="app-store-resource-group">
            <strong>{L('Preselected', 'Vorauswahl')}</strong>
            <small>{L('Default values in the install form (capped by the cluster limits).', 'Standardwerte im Installationsformular (begrenzt durch die Cluster-Limits).')}</small>
            <div className="clean-form-grid compact app-store-resource-inputs">
              <label><span>CPU</span><input type="number" min="1" max="64" value={app.defaultCores} onChange={(event) => set('defaultCores', Number(event.target.value))} /></label>
              <label><span>RAM (GB)</span><input type="number" min="1" max="256" value={Math.round(app.defaultMemoryMb / 1024)} onChange={(event) => set('defaultMemoryMb', Number(event.target.value) * 1024)} /></label>
              <label><span>{L('Disk (GB)', 'Speicher (GB)')}</span><input type="number" min="4" max="128" value={app.defaultDiskGb} onChange={(event) => set('defaultDiskGb', Number(event.target.value))} /></label>
            </div>
          </div>
        </div>

        <div className="app-store-settings-list">
          <SettingRow
            title={personal ? L('Enabled', 'Aktiv') : L('Enabled for users', 'Für Benutzer aktiv')}
            description={app.icon ? (personal ? L('Show this app in the App Store of the user view.', 'Diese App im App Store der Benutzersicht anzeigen.') : L('Show this app in the users\' App Store.', 'Diese App im App Store der Benutzer anzeigen.')) : L('Add a logo first – it is required to enable the app.', 'Zuerst ein Logo hinzufügen – es ist zum Aktivieren erforderlich.')}
          >
            <Toggle checked={!!app.enabled} onChange={(value) => set('enabled', value)} label="enabled" disabled={!app.enabled && !app.icon} />
          </SettingRow>
          <SettingRow
            title={L('Tested & approved', 'Getestet & freigegeben')}
            description={L('Shows a green approval badge on the app tile after you tested the installation.', 'Zeigt nach deinem Test der Installation ein grünes Freigabe-Abzeichen auf der App-Kachel.')}
          >
            <Toggle checked={!!app.verified} onChange={(value) => set('verified', value)} label="verified" />
          </SettingRow>
          {/* 1.5.158: highlight of the App Store, saved right away (no new revision, so no update prompt) */}
          <SettingRow
            title={L('Show in the highlight', 'Im Schaufenster zeigen')}
            description={isNew ? L('Save the app once first.', 'Speichere die App zuerst einmal.') : L('Shows the app in the highlight at the top of the App Store (up to 5 apps, by order). Without a chosen app the portal picks apps with pictures itself. Saved right away.', 'Zeigt die App oben im Schaufenster des App Store (bis zu 5 Apps, nach Reihenfolge). Ist keine App gewählt, wählt das Portal selbst Apps mit Bildern. Wird sofort gespeichert.')}
          >
            <Toggle checked={!!app.featured} disabled={isNew || featureBusy} label="featured" onChange={async (value) => {
              setFeatureBusy(true);
              try { await adminApi.setAppStoreAppFeatured(initial.id, value); set('featured', value); }
              catch (err) { setError(getErrorMessage(err, L('The setting could not be saved.', 'Die Einstellung konnte nicht gespeichert werden.'))); }
              finally { setFeatureBusy(false); }
            }} />
          </SettingRow>
          <SettingRow
            title={L('File manager', 'Dateiverwaltung')}
            description={personal ? L('A file manager for the installation, e.g. to upload mods.', 'Eine Dateiverwaltung für die Installation, z. B. um Mods hochzuladen.') : L('Users can open a file manager for their installation, e.g. to upload mods.', 'Benutzer können eine Dateiverwaltung für ihre Installation öffnen, z. B. um Mods hochzuladen.')}
          >
            <Toggle checked={!!app.fileManagerEnabled} onChange={(value) => set('fileManagerEnabled', value)} label="file manager" />
          </SettingRow>
          {app.fileManagerEnabled ? (
            <SettingRow
              title={L('File manager folder', 'Ordner der Dateiverwaltung')}
              description={L('Relative to the app folder /opt/<slug> (e.g. data/mods) or an absolute path. Empty = app folder.', 'Relativ zum App-Ordner /opt/<slug> (z. B. data/mods) oder ein absoluter Pfad. Leer = App-Ordner.')}
            >
              <input className="app-store-path-input" value={app.fileManagerPath || ''} onChange={(event) => set('fileManagerPath', event.target.value)} placeholder="data" maxLength={200} spellCheck={false} />
            </SettingRow>
          ) : null}
          {/* 1.5.153: Game Console – command typed into the console after the login */}
          <SettingRow
            title="Game Console"
            description={initial?.sourceId
              ? L('Set on the App Store Server.', 'Wird auf dem App Store Server gesetzt.')
              : L('Adds "Game Console" to the app menu: opens the console and runs the command below in the app folder after the login.', 'Zeigt „Game Console“ im App-Menü: öffnet die Konsole und führt nach der Anmeldung den Befehl unten im App-Ordner aus.')}
          >
            <Toggle checked={!!app.gameConsole?.enabled} onChange={(value) => set('gameConsole', { ...(app.gameConsole || {}), enabled: value })} label="game console" disabled={!!initial?.sourceId} />
          </SettingRow>
          {app.gameConsole?.enabled ? (
            <SettingRow
              title={L('Game Console command', 'Befehl der Game Console')}
              description={L('Runs in /opt/<slug>, e.g. docker compose exec mc rcon-cli (Minecraft) or docker compose attach <service> for servers with tty and stdin_open.', 'Läuft in /opt/<slug>, z. B. docker compose exec mc rcon-cli (Minecraft) oder docker compose attach <Dienst> bei Servern mit tty und stdin_open.')}
            >
              <input className="app-store-path-input" value={app.gameConsole?.command || ''} onChange={(event) => set('gameConsole', { ...(app.gameConsole || {}), command: event.target.value })} placeholder="docker compose exec mc rcon-cli" maxLength={250} spellCheck={false} disabled={!!initial?.sourceId} />
            </SettingRow>
          ) : null}
          <SettingRow title={L('Sort order', 'Sortierung')} description={L('Lower numbers are shown first.', 'Kleinere Zahlen werden zuerst angezeigt.')}>
            <input className="app-store-small-input" type="number" min="0" max="100000" value={app.sortOrder} onChange={(event) => set('sortOrder', Number(event.target.value))} />
          </SettingRow>
        </div>

        {personal ? null : <div className="app-store-subsection">
          <div className="app-store-subsection-head">
            <strong>{L('Visible for groups', 'Sichtbar für Gruppen')}</strong>
            <small>{(app.groupIds || []).length ? L('Only members of the selected groups see this app.', 'Nur Mitglieder der ausgewählten Gruppen sehen diese App.') : L('No group selected – visible for all users.', 'Keine Gruppe ausgewählt – für alle Benutzer sichtbar.')}</small>
          </div>
          <div className="app-store-chip-list">
            {groups.map((group) => {
              const active = (app.groupIds || []).includes(group.id);
              return (
                <button key={group.id} type="button" aria-pressed={active} className={`app-store-chip ${active ? 'active' : ''}`}
                  onClick={() => set('groupIds', active ? (app.groupIds || []).filter((id) => id !== group.id) : [...new Set([...(app.groupIds || []), group.id])])}>
                  {active ? <CheckIcon size={13} strokeWidth={2.4} /> : null}{group.name}
                </button>
              );
            })}
            {!groups.length ? <small className="hint-text">{L('No groups configured.', 'Keine Gruppen angelegt.')}</small> : null}
          </div>
        </div>}
      </SectionCard>
      ) : null}

      {tab === 'after' ? (
      <SectionCard title={L('After the installation', 'Nach der Installation')} subtitle={L('Shown in the app details, after the installation and in the app settings (Markdown): what to do next, where keys can be found. Only built-in placeholders such as {{PUBLIC_URL}} are resolved – never variables or secrets.', 'Wird in den App-Details, nach der Installation und in den App-Einstellungen angezeigt (Markdown): was zu tun ist, wo Schlüssel zu finden sind. Nur eingebaute Platzhalter wie {{PUBLIC_URL}} werden ersetzt – nie Variablen oder Secrets.')}>
        <div className="clean-form-grid compact two-up">
          <label><span>EN</span><textarea rows="4" value={app.postInstallEn} onChange={(event) => set('postInstallEn', event.target.value)} /></label>
          <label><span>DE</span><textarea rows="4" value={app.postInstallDe} onChange={(event) => set('postInstallDe', event.target.value)} /></label>
        </div>
        <div className="app-store-subsection">
          <div className="app-store-subsection-head">
            <strong>{L('Commands', 'Befehle')}</strong>
            <small>{L('Optional commands the user can copy, e.g. to read a key from the logs. They are only shown, never executed.', 'Optionale Befehle zum Kopieren, z. B. um einen Schlüssel aus den Logs zu lesen. Sie werden nur angezeigt, nie ausgeführt.')}</small>
          </div>
          <CommandsEditor value={app.postInstallCommands || []} onChange={(value) => set('postInstallCommands', value)} L={L} />
        </div>
        <ReadinessEditor value={app.readiness} onChange={(value) => set('readiness', value)} L={L} />
      </SectionCard>
      ) : null}

    </>
  );
  // 1.5.105: recipe of a server app comes from its App Store Server; only local settings are kept here
  const sourceNotice = initial?.sourceId ? <InlineNotice tone="info">{L(`This app comes from the App Store Server "${initial.sourceName}". Changes to the recipe are overwritten there; enable, groups, order and file manager are kept.`, `Diese App kommt vom App Store Server „${initial.sourceName}“. Änderungen am Rezept werden dort gepflegt; Aktivierung, Gruppen, Reihenfolge und Dateimanager bleiben hier erhalten.`)}</InlineNotice> : null;
  if (mac) {
    return (
      <form className="mac-form mac-appeditor" onSubmit={save}>
        <div className="mac-form-scroll">
          <header className="mac-form-head">
            <span className="mac-store-icon"><AppIcon src={app.icon || app.logoUrl} name={app.name || 'App'} size={52} logo /></span>
            <div>
              <h1>{isNew ? L('New app', 'Neue App') : (app.name || app.slug)}</h1>
              <p>{isNew ? L('Create a new catalog entry.', 'Neuen Katalogeintrag anlegen.') : <><span className="mac-pill muted">{L('Revision', 'Revision')} {initial.revision}</span><span>{L('Installed containers keep their revision.', 'Installierte Container behalten ihre Revision.')}</span></>}</p>
            </div>
          </header>
          {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
          {sourceNotice}
          <PillTabs className="mac-appeditor-tabs" label={L('App configuration', 'App-Konfiguration')} language={L('en', 'de')} tabs={tabs.map((item) => ({ key: item.id, label: item.label, count: item.count || undefined }))} active={tab} onChange={setTab} />
          <div className="mac-appeditor-body">{tabContent}</div>
        </div>
        <footer className="mac-form-foot">
          <div className="mac-form-foot-msg">{isNew ? <button type="button" className="btn-secondary" onClick={loadExample}>{L('Load example', 'Beispiel laden')}</button> : null}</div>
          <button type="button" className="btn-secondary" onClick={onCancel}>{L('Cancel', 'Abbrechen')}</button>
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? '…' : L('Save app', 'App speichern')}</button>
        </footer>
      </form>
    );
  }

  return (
    <form className="settings-layout-clean app-store-editor" onSubmit={save}>
      {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
      {sourceNotice}
      <SectionCard
        className="app-store-editor-head"
        title={isNew ? L('New app', 'Neue App') : `${app.name || app.slug} · ${L('revision', 'Revision')} ${initial.revision}`}
        subtitle={L('Installed containers keep the recipe revision they were created with.', 'Bereits installierte Container behalten die Rezept-Revision, mit der sie erstellt wurden.')}
      >
        <PillTabs className="app-store-editor-tabs" label={L('App configuration', 'App-Konfiguration')} language={L('en', 'de')} tabs={tabs.map((item) => ({ key: item.id, label: item.label, count: item.count || undefined }))} active={tab} onChange={setTab} />
      </SectionCard>

      {tabContent}

      <div className="form-actions app-store-editor-footer">
        {/* 1.5.67: all buttons bottom right only (no second row in the header) */}
        {isNew ? <button type="button" className="btn-secondary" onClick={loadExample}>{L('Load example', 'Beispiel laden')}</button> : null}
        <button type="button" className="btn-secondary" onClick={onCancel}>{L('Cancel', 'Abbrechen')}</button>
        <button type="submit" className="btn-primary" disabled={busy}>{busy ? '…' : L('Save app', 'App speichern')}</button>
      </div>
    </form>
  );
}

/* ------------------------------------------------------------------- PAGE */

// 1.5.105: App Store Servers. Their published apps are loaded in and shown apart from own apps.
function SourcesCard({ L, sources, busy, onAdd, onSync, onToggle, onRemove }) {
  const [url, setUrl] = useState('');
  // 1.5.153: every server is its own box like the server list; "Add server" is a single button below the boxes
  const [adding, setAdding] = useState(false);
  const formOpen = adding || !sources.length;
  const statusOf = (source) => {
    if (!source.lastSyncAt) return ['neutral', L('Not loaded yet', 'Noch nicht geladen')];
    if (source.lastStatus === 'error') return ['danger', L('Not reachable', 'Nicht erreichbar')];
    if (source.lastStatus === 'partial') return ['warning', L('Partly loaded', 'Teilweise geladen')];
    return ['success', L('Loaded', 'Geladen')];
  };
  const when = (value) => (value ? new Date(String(value).replace(' ', 'T') + (String(value).includes('Z') ? '' : 'Z')).toLocaleString() : '');
  return (
    <SectionCard
      className="admin-services-list-card asrc-card"
      title={L('App Store Servers', 'App Store Server')}
      subtitle={L('Apps published on these servers are loaded in automatically every few hours. New apps arrive disabled.', 'Apps, die auf diesen Servern freigegeben sind, werden alle paar Stunden automatisch geladen. Neue Apps kommen deaktiviert an.')}
    >
      {sources.length ? (
        <div className="asrc-list admin-service-list">
          {sources.map((source) => {
            const [tone, label] = statusOf(source);
            return (
              <div key={source.id} className={`asrc-row ${source.enabled ? '' : 'is-disabled'}`}>
                <div className="asrc-main">
                  <strong>{source.name}</strong>
                  <small>{source.url}</small>
                  {source.lastError ? <small className="asrc-error">{translateMessage(source.lastError)}</small> : null}
                  {source.skipped?.length ? (
                    <details className="asrc-skipped">
                      <summary>{L(`${source.skipped.length} apps skipped`, `${source.skipped.length} Apps übersprungen`)}</summary>
                      <ul>{source.skipped.map((item) => <li key={item.slug}><strong>{item.name}</strong> {translateMessage(item.reason)}</li>)}</ul>
                    </details>
                  ) : null}
                </div>
                <div className="asrc-meta">
                  <span className={`status-badge ${tone}`}>{label}</span>
                  <small>{L(`${source.appCount} apps`, `${source.appCount} Apps`)}{source.lastSyncAt ? ` · ${when(source.lastSyncAt)}` : ''}</small>
                </div>
                <div className="asrc-actions">
                  <Toggle checked={source.enabled} onChange={(value) => onToggle(source, value)} label={L('Use this server', 'Server nutzen')} disabled={busy} />
                  <button type="button" className="asrc-icon-btn" onClick={() => onSync(source)} disabled={busy || !source.enabled} title={L('Load now', 'Jetzt laden')} aria-label={L('Load now', 'Jetzt laden')}><RefreshIcon size={16} /></button>
                  <TrashButton label={L('Remove', 'Entfernen')} onClick={() => onRemove(source)} disabled={busy} />
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
      {formOpen ? (
        <form className="asrc-add" onSubmit={(event) => { event.preventDefault(); onAdd(url).then((ok) => { if (ok) { setUrl(''); setAdding(false); } }); }}>
          <label className="form-group">
            <span>{L('Address of the App Store Server', 'Adresse des App Store Servers')}</span>
            <input type="url" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://apps.example.com" required autoFocus={adding} />
            <small>{L('The start page or the catalog address (/api/v1/catalog) of the server.', 'Die Startseite oder die Katalog-Adresse (/api/v1/catalog) des Servers.')}</small>
          </label>
          <div className="form-actions">
            {sources.length ? <button type="button" className="btn-secondary" onClick={() => { setAdding(false); setUrl(''); }} disabled={busy}>{L('Cancel', 'Abbrechen')}</button> : null}
            <button type="submit" className="btn-primary" disabled={busy || !url.trim()}>{L('Add server', 'Server hinzufügen')}</button>
          </div>
        </form>
      ) : (
        <div className="form-actions asrc-add-actions">
          <button type="button" className="btn-primary" onClick={() => setAdding(true)} disabled={busy}>{L('Add server', 'Server hinzufügen')}</button>
        </div>
      )}
    </SectionCard>
  );
}

export default function AppStoreAdmin({ users = [], groups = [], language = 'en' }) {
  const L = useL(language);
  const [settings, setSettings] = useState({ enabled: false, debianVersion: '12', clusterIds: [], customApps: true });
  const [clusters, setClusters] = useState([]);
  const [baseImage, setBaseImage] = useState(null);
  const [apps, setApps] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState(null);
  const [sources, setSources] = useState([]);
  const [sourcesOn, setSourcesOn] = useState(false);
  const importRef = useRef(null);

  const loadSettings = useCallback(async () => {
    const response = await adminApi.getAppStoreSettings();
    setSettings(response.data?.settings || settings);
    setClusters(response.data?.clusters || []);
    setBaseImage(response.data?.baseImage || null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [, appsRes] = await Promise.all([loadSettings(), adminApi.getAppStoreApps()]);
      setApps(appsRes.data?.apps || []);
      try {
        const sourcesRes = await adminApi.getAppStoreSources();
        setSources(sourcesRes.data?.sources || []);
        setSourcesOn(true);
      } catch (_) { setSourcesOn(false); }
    } catch (err) {
      setError(getErrorMessage(err, L('The App Store could not be loaded.', 'Der App Store konnte nicht geladen werden.')));
    } finally {
      setLoading(false);
    }
  }, [loadSettings, L]);

  useEffect(() => { load(); }, [load]);

  const [query, setQuery] = useState('');
  const [stateFilter, setStateFilter] = useState('all');
  const visibleApps = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return apps.filter((app) => (stateFilter === 'all' || (stateFilter === 'enabled') === !!app.enabled)
      && (!needle || [app.name, app.slug, app.category, app.summaryEn, app.summaryDe, ...(app.images || []).map((item) => item.image)].join(' ').toLowerCase().includes(needle)));
  }, [apps, query, stateFilter]);

  useEffect(() => {
    if (!baseImage?.running) return undefined;
    const timer = window.setInterval(() => { loadSettings().catch(() => {}); }, 3000);
    return () => window.clearInterval(timer);
  }, [baseImage?.running, loadSettings]);

  const run = async (action, success) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
      if (success) setNotice(success);
      return true;
    } catch (err) {
      setError(getErrorMessage(err, L('The action failed.', 'Die Aktion ist fehlgeschlagen.')));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const saveSettings = (draft) => run(async () => {
    const response = await adminApi.updateAppStoreSettings(draft);
    setSettings(response.data?.settings || draft);
  }, L('App Store settings saved.', 'App-Store-Einstellungen gespeichert.'));

  const prepare = () => run(async () => {
    const response = await adminApi.prepareAppStoreBaseImage();
    setBaseImage(response.data?.baseImage || { running: true, results: [] });
  });

  const toggleApp = (app, enabled) => run(async () => {
    const response = await adminApi.setAppStoreAppEnabled(app.id, enabled);
    const { icon, ...updated } = response.data?.app || {};
    setApps((current) => current.map((item) => (item.id === app.id ? { ...item, ...updated, deploymentCount: item.deploymentCount } : item)));
  });

  // 1.4.184: "tested & approved" can be set here too (like the desktop App Store app)
  const verifyApp = (app, verified) => run(async () => {
    const response = await adminApi.setAppStoreAppVerified(app.id, verified);
    const { icon, ...updated } = response.data?.app || {};
    setApps((current) => current.map((item) => (item.id === app.id ? { ...item, ...updated, deploymentCount: item.deploymentCount } : item)));
  });

  const openEditor = (app) => run(async () => {
    const response = await adminApi.getAppStoreApp(app.id);
    setEditing(response.data?.app || app);
  });

  const exportApp = (app) => run(async () => {
    const response = await adminApi.getAppStoreApp(app.id);
    downloadJson(`${app.slug}.app.json`, exportableApp(response.data?.app || app));
  });

  const removeApp = async (app) => {
    if (!(await portalConfirm(L(`Delete "${app.name}" from the catalog? Installed services are not affected.`, `„${app.name}“ aus dem Katalog löschen? Installierte Services bleiben unverändert.`), { danger: true }))) return;
    run(async () => {
      await adminApi.deleteAppStoreApp(app.id);
      setApps((current) => current.filter((item) => item.id !== app.id));
    }, L('App deleted.', 'App gelöscht.'));
  };

  const importFile = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        const { format, id, revision, ...rest } = parsed || {};
        setEditing({ ...EMPTY_APP, ...rest, enabled: false });
      } catch (_) {
        setError(L('The file is not a valid app export.', 'Die Datei ist kein gültiger App-Export.'));
      }
    };
    reader.readAsText(file);
  };

  const reloadApps = async () => {
    const [appsRes, sourcesRes] = await Promise.all([adminApi.getAppStoreApps(), adminApi.getAppStoreSources()]);
    setApps(appsRes.data?.apps || []);
    setSources(sourcesRes.data?.sources || []);
  };
  const syncText = (data) => L(
    `Loaded: ${data.added} new, ${data.updated} updated, ${data.removed} removed${data.adopted?.length ? `, ${data.adopted.length} own apps taken over` : ''}${data.skipped?.length ? `, ${data.skipped.length} skipped` : ''}.`,
    `Geladen: ${data.added} neu, ${data.updated} aktualisiert, ${data.removed} entfernt${data.adopted?.length ? `, ${data.adopted.length} eigene Apps übernommen` : ''}${data.skipped?.length ? `, ${data.skipped.length} übersprungen` : ''}.`
  );
  const addSource = async (url) => {
    let ok = false;
    await run(async () => {
      const response = await adminApi.addAppStoreSource({ url });
      await reloadApps();
      setNotice(syncText(response.data || {}));
      ok = true;
    });
    return ok;
  };
  const syncSource = (source) => run(async () => {
    const response = await adminApi.syncAppStoreSource(source.id);
    await reloadApps();
    setNotice(syncText(response.data || {}));
  });
  const toggleSource = (source, enabled) => run(async () => {
    await adminApi.updateAppStoreSource(source.id, { enabled });
    await reloadApps();
  });
  const removeSource = async (source) => {
    if (!(await portalConfirm(L(`Remove "${source.name}"? Its apps leave the catalog. Installed services are not affected.`, `„${source.name}“ entfernen? Seine Apps verschwinden aus dem Katalog. Installierte Services bleiben unverändert.`), { danger: true }))) return;
    run(async () => {
      await adminApi.deleteAppStoreSource(source.id);
      await reloadApps();
    }, L('App Store Server removed.', 'App Store Server entfernt.'));
  };

  if (editing) {
    return (
      <AppEditor
        initial={editing}
        groups={groups}
        L={L}
        onCancel={() => setEditing(null)}
        onSaved={(app, created) => {
          setEditing(null);
          setNotice(created ? L('App created.', 'App erstellt.') : L('App saved.', 'App gespeichert.'));
          setApps((current) => {
            const exists = current.some((item) => item.id === app.id);
            const { icon, ...listEntry } = app;
            const next = exists ? current.map((item) => (item.id === app.id ? { ...listEntry, deploymentCount: item.deploymentCount } : item)) : [...current, { ...listEntry, deploymentCount: 0 }];
            return next.sort((a, b) => (a.sortOrder - b.sortOrder) || a.name.localeCompare(b.name));
          });
        }}
      />
    );
  }

  const renderRow = (app) => (
            <div
              key={app.id}
              className={`app-admin-row ${app.enabled ? '' : 'is-disabled'}`}
              role="button"
              tabIndex={0}
              onClick={() => { if (!busy) openEditor(app); }}
              onKeyDown={(event) => { if (event.key === 'Enter' && !busy) openEditor(app); }}
            >
              <AppIcon src={app.logoUrl} name={app.name} size={36} />
              <div className="app-admin-main">
                <div className="app-admin-title">
                  <strong>{app.name}</strong>
                  {app.verified ? <span className="app-admin-approved" title={L('Tested & approved', 'Getestet & freigegeben')} aria-label={L('Tested & approved', 'Getestet & freigegeben')}><CheckIcon size={12} strokeWidth={2.6} /></span> : null}
                  {!app.hasLogo ? <span className="status-badge warning">{L('Logo missing', 'Logo fehlt')}</span> : null}
                </div>
                <small>{[appCategoryLabel(app.category, language), app.slug, `rev ${app.revision}`].filter(Boolean).join(' · ')}</small>
              </div>
              <span className={`app-admin-installs ${app.deploymentCount ? 'has-installs' : ''}`}>{app.deploymentCount || 0} {L(app.deploymentCount === 1 ? 'installation' : 'installations', app.deploymentCount === 1 ? 'Installation' : 'Installationen')}</span>
              <div className="app-admin-controls" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
                <Toggle checked={app.enabled} onChange={(value) => toggleApp(app, value)} label={L('Enable app', 'App aktivieren')} disabled={busy || (!app.enabled && !app.hasLogo)} />
                <button type="button" className="btn-secondary btn-small app-admin-edit" onClick={() => openEditor(app)} disabled={busy}>{L('Edit', 'Bearbeiten')}</button>
                <ActionMenu
                  label={L('More actions', 'Weitere Aktionen')}
                  items={[
                    { key: 'edit', label: L('Edit', 'Bearbeiten'), onClick: () => openEditor(app), disabled: busy },
                    { key: 'export', label: L('Export', 'Exportieren'), onClick: () => exportApp(app), disabled: busy },
                    { key: 'verify', label: app.verified ? L('Remove approval', 'Freigabe entfernen') : L('Mark as tested & approved', 'Als getestet & freigegeben markieren'), onClick: () => verifyApp(app, !app.verified), disabled: busy },
                    ...(app.sourceId ? [] : [
                      { separator: true },
                      { key: 'delete', label: L('Delete', 'Löschen'), danger: true, onClick: () => removeApp(app), disabled: busy }
                    ])
                  ]}
                />
              </div>
            </div>
  );

  return (
    <div className="settings-layout-clean app-store-admin">
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

      <SettingsCard L={L} settings={settings} clusters={clusters} baseImage={baseImage} onSave={saveSettings} onPrepare={prepare} busy={busy || loading} ready={!loading} />

      <SectionCard
        title={sources.length ? L('Own apps', 'Eigene Apps') : L('Apps', 'Apps')}
        subtitle={(() => { const own = apps.filter((item) => !item.sourceId); return L(`${own.length} ${own.length === 1 ? 'app' : 'apps'} · ${own.filter((item) => item.enabled).length} enabled`, `${own.length} ${own.length === 1 ? 'App' : 'Apps'} · ${own.filter((item) => item.enabled).length} aktiv`); })()}
        action={(
          <div className="app-store-header-actions">
            <button type="button" className="btn-secondary" onClick={() => importRef.current?.click()}>{L('Import', 'Importieren')}</button>
            <button type="button" className="btn-primary" onClick={() => setEditing({ ...EMPTY_APP })}>{L('New app', 'Neue App')}</button>
            <input ref={importRef} type="file" accept="application/json,.json" hidden onChange={importFile} />
          </div>
        )}
      >
        {apps.length ? (
          <div className="app-store-toolbar app-store-admin-toolbar">
            <label className="app-store-search">
              <SearchIcon size={16} />
              <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={L('Search apps…', 'Apps durchsuchen…')} aria-label={L('Search apps', 'Apps durchsuchen')} />
            </label>
            <div className="app-store-categories">
              {[['all', L('All', 'Alle')], ['enabled', L('Enabled', 'Aktiv')], ['disabled', L('Disabled', 'Inaktiv')]].map(([key, label]) => (
                <button key={key} type="button" className={`app-store-chip ${stateFilter === key ? 'active' : ''}`} onClick={() => setStateFilter(key)}>{label}</button>
              ))}
            </div>
          </div>
        ) : null}
        {apps.length && !visibleApps.length ? <EmptyState title={L('No app matches your search.', 'Keine App passt zur Suche.')} text="" /> : null}
        {!loading && !apps.length ? <EmptyState title={L('No apps yet', 'Noch keine Apps')} text={L('Create your first app – "Load example" in the editor adds a ready-to-use Uptime Kuma recipe.', 'Lege deine erste App an – „Beispiel laden“ im Editor fügt ein fertiges Uptime-Kuma-Rezept ein.')} /> : null}
        {/* Calm list: one row per app, logo first; secondary actions in "⋯". */}
        <div className="app-admin-list">
          {visibleApps.filter((app) => !app.sourceId).map(renderRow)}
        </div>
      </SectionCard>

      {sourcesOn ? (
        <SourcesCard L={L} sources={sources} busy={busy || loading} onAdd={addSource} onSync={syncSource} onToggle={toggleSource} onRemove={removeSource} />
      ) : null}

      {sources.map((source) => {
        const list = visibleApps.filter((app) => app.sourceId === source.id);
        const total = apps.filter((app) => app.sourceId === source.id);
        if (!total.length) return null;
        return (
          <SectionCard
            key={`source-${source.id}`}
            title={L(`Apps from ${source.name}`, `Apps von ${source.name}`)}
            subtitle={L(`${total.length} apps · ${total.filter((item) => item.enabled).length} enabled · recipe is maintained on the App Store Server`, `${total.length} Apps · ${total.filter((item) => item.enabled).length} aktiv · das Rezept wird auf dem App Store Server gepflegt`)}
            className="app-admin-source-card"
            action={(
              /* 1.5.149: search on the right of every App Store Server list, same filter as "Own apps" */
              <label className="app-store-search app-admin-source-search">
                <SearchIcon size={16} />
                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={L('Search apps…', 'Apps durchsuchen…')} aria-label={L(`Search apps from ${source.name}`, `Apps von ${source.name} durchsuchen`)} />
              </label>
            )}
          >
            {!list.length ? <EmptyState title={L('No app matches your search.', 'Keine App passt zur Suche.')} text="" /> : null}
            <div className="app-admin-list">{list.map(renderRow)}</div>
          </SectionCard>
        );
      })}

    </div>
  );
}
