import React, { useEffect, useMemo, useState } from 'react';
import { portalConfirm } from '../services/confirm';
import { adminApi, getErrorMessage } from '../services/api';
import { InlineNotice, SectionCard } from './UiBits';
import { CopyIcon, LinkIcon, LockIcon, TerminalIcon, ServerIcon } from './Icons';
import { copyTextToClipboard } from '../utils/clipboard';
import PortalSelect from './PortalSelect';

// 1.5.15: regular users that can own Hermes test installations.
export function useTestUserOptions() {
  const [users, setUsers] = useState([]);
  useEffect(() => {
    let alive = true;
    adminApi.getUsers()
      .then((response) => { if (alive) setUsers((response.data?.users || []).filter((user) => user.role === 'user')); })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  return users;
}

export const PERMISSION_GROUPS = [
  {
    key: 'core',
    en: ['Portal', 'Basic read access to the portal and connected infrastructure.'],
    de: ['Portal', 'Grundlegender Lesezugriff auf Portal und angebundene Infrastruktur.'],
    permissions: [
      { key: 'overviewRead', icon: ServerIcon, en: ['Portal overview', 'Read portal totals and general status information.'], de: ['Portal-Übersicht', 'Portal-Summen und allgemeine Statusinformationen lesen.'] },
      { key: 'servicesRead', icon: ServerIcon, en: ['Read services', 'Read services, owners, addresses, links and sharing state.'], de: ['Services lesen', 'Services, Besitzer, Adressen, Links und Freigabestatus lesen.'] },
      { key: 'clustersRead', icon: ServerIcon, en: ['Read clusters', 'Read connected clusters, locations, Self-service limits and feature status.'], de: ['Cluster lesen', 'Cluster, Standorte, Self-Service-Limits und Funktionsstatus lesen.'] }
    ]
  },
  {
    key: 'services',
    en: ['Service management', 'Separate permissions for diagnostics and changes to services.'],
    de: ['Service-Verwaltung', 'Getrennte Berechtigungen für Diagnose und Änderungen an Services.'],
    permissions: [
      { key: 'serviceLogsRead', icon: ServerIcon, en: ['Read service task logs', 'Read recent Proxmox tasks and their logs for a service.'], de: ['Service-Task-Logs lesen', 'Aktuelle Proxmox-Tasks und deren Logs für einen Service lesen.'] },
      { key: 'servicePower', icon: ServerIcon, en: ['Power actions', 'Start, stop or restart services when requested.'], de: ['Power-Aktionen', 'Services auf Anforderung starten, stoppen oder neustarten.'] },
      { key: 'serviceResize', icon: ServerIcon, en: ['Expand Self-service resources', 'Increase CPU, RAM or storage within the cluster Self-service limits.'], de: ['Self-Service-Ressourcen erweitern', 'CPU, RAM oder Speicher innerhalb der Self-Service-Limits erhöhen.'] },
      { key: 'serviceAutostart', icon: ServerIcon, en: ['Change automatic start', 'Read and change Proxmox start-at-node-boot for Self-service services.'], de: ['Autostart ändern', 'Proxmox-Autostart beim Node-Boot für Self-Service-Services lesen und ändern.'] }
    ]
  },
  {
    key: 'collaboration',
    en: ['Sharing & ownership', 'Control access to Self-service sharing separately from ownership transfer.'],
    de: ['Freigaben & Eigentum', 'Self-Service-Freigaben getrennt von der vollständigen Eigentumsübertragung steuern.'],
    permissions: [
      { key: 'sharingRead', icon: ServerIcon, en: ['Read sharing', 'Read invited users, assigned roles and available share roles.'], de: ['Freigaben lesen', 'Eingeladene Benutzer, Rollen und verfügbare Freigaberollen lesen.'] },
      { key: 'sharingManage', icon: ServerIcon, en: ['Manage sharing', 'Invite or remove regular users and change their service role.'], de: ['Freigaben verwalten', 'Normale Benutzer einladen/entfernen und deren Service-Rolle ändern.'] },
      { key: 'ownershipTransfer', icon: LockIcon, critical: true, en: ['Transfer ownership', 'Transfer the complete Self-service service to another regular user.'], de: ['Eigentum übertragen', 'Self-Service-Service vollständig an einen anderen normalen Benutzer übertragen.'] }
    ]
  },
  {
    key: 'backups',
    en: ['Backups & restore', 'Keep listing, creation/deletion and destructive restore actions separate.'],
    de: ['Backups & Wiederherstellung', 'Lesen, Erstellen/Löschen und destruktive Wiederherstellung getrennt freigeben.'],
    permissions: [
      { key: 'backupsRead', icon: ServerIcon, en: ['Read backups', 'List service snapshots, backups and backup policy details.'], de: ['Backups lesen', 'Snapshots, Backups und Backup-Richtlinien eines Services lesen.'] },
      { key: 'backupsManage', icon: ServerIcon, en: ['Manage backups', 'Create and delete portal-managed snapshots and backups.'], de: ['Backups verwalten', 'Portal-Snapshots und Backups erstellen und löschen.'] },
      { key: 'backupsRestore', icon: LockIcon, critical: true, en: ['Restore backups', 'Restore a snapshot or backup. This can replace current service data.'], de: ['Backups wiederherstellen', 'Snapshot oder Backup wiederherstellen. Dabei können aktuelle Service-Daten ersetzt werden.'] }
    ]
  },
  {
    key: 'publicAccess',
    en: ['Public Access', 'Inspect or manage HTTP/TCP/UDP publications independently.'],
    de: ['Public Access', 'HTTP/TCP/UDP-Veröffentlichungen getrennt lesen oder verwalten.'],
    permissions: [
      { key: 'publicAccessRead', icon: LinkIcon, en: ['Read Public Access', 'Read current publications, public URLs and exposed ports.'], de: ['Public Access lesen', 'Aktuelle Veröffentlichungen, öffentliche URLs und Ports lesen.'] },
      { key: 'publicAccessManage', icon: LinkIcon, en: ['Manage Public Access', 'Create, edit and remove allowed HTTP/TCP/UDP publications.'], de: ['Public Access verwalten', 'Erlaubte HTTP/TCP/UDP-Veröffentlichungen erstellen, ändern und entfernen.'] }
    ]
  },
  {
    key: 'security',
    en: ['Security & diagnostics', 'Audit, credential and command access stay explicitly separated.'],
    de: ['Security & Diagnose', 'Audit-, Zugangsdaten- und Befehlszugriff bleiben ausdrücklich getrennt.'],
    permissions: [
      { key: 'logsRead', icon: ServerIcon, en: ['Read audit logs', 'Read recent portal audit log entries.'], de: ['Audit-Logs lesen', 'Aktuelle Einträge des Portal-Audit-Logs lesen.'] },
      { key: 'credentialsMetadataRead', icon: LockIcon, en: ['Read credential metadata', 'Read labels, usernames and targets without secret values.'], de: ['Zugangsdaten-Metadaten lesen', 'Labels, Benutzernamen und Ziele ohne Secret-Werte lesen.'] },
      { key: 'credentialsRead', icon: LockIcon, critical: true, en: ['Read secret values', 'Reveal administrator-managed credential secrets. Self-service user credentials remain private.'], de: ['Secret-Werte lesen', 'Secrets aus adminverwalteten Zugangsdaten anzeigen. Self-Service-Benutzerdaten bleiben privat.'] },
      { key: 'sshAccess', icon: TerminalIcon, critical: true, en: ['Run SSH commands', 'Run commands on services with administrator-accessible SSH credentials.'], de: ['SSH-Befehle ausführen', 'Befehle auf Services mit für den Administrator verfügbaren SSH-Zugangsdaten ausführen.'] }
    ]
  },
  {
    key: 'apps',
    en: ['App Store', 'Read or manage the App Store catalog and test apps. Test installations only run for the test user; installations of other users stay untouched unless “Repair installations of users” is on.'],
    de: ['App Store', 'App-Store-Katalog lesen oder verwalten und Apps testen. Testinstallationen laufen nur beim Testbenutzer, Installationen anderer Benutzer bleiben unverändert, außer „Installationen von Benutzern reparieren“ ist an.'],
    permissions: [
      { key: 'appsRead', icon: ServerIcon, en: ['Read applications', 'Read all catalog entries including recipes, variables, ports, App Store settings and installation status.'], de: ['Applikationen lesen', 'Alle Katalogeinträge inkl. Rezepte, Variablen, Ports, App-Store-Einstellungen und Installationsstatus lesen.'] },
      { key: 'appsManage', icon: LockIcon, en: ['Manage applications', 'Create, edit, enable/disable and delete App Store applications. Global App Store settings stay admin-only.'], de: ['Applikationen verwalten', 'App-Store-Applikationen erstellen, bearbeiten, aktivieren/deaktivieren und löschen. Globale App-Store-Einstellungen bleiben dem Admin vorbehalten.'] },
      { key: 'appsFileManager', icon: ServerIcon, en: ['File manager settings', 'Enable or disable the user file manager of an app and set its folder.'], de: ['Dateiverwaltung einstellen', 'Dateiverwaltung einer App aktivieren oder deaktivieren und ihren Ordner festlegen.'] },
      { key: 'appsVerify', icon: LockIcon, en: ['Mark as tested', 'Mark apps as tested & approved or remove the badge.'], de: ['Als getestet markieren', 'Apps als getestet & freigegeben markieren oder das Abzeichen entfernen.'] },
      { key: 'appsLogsRead', icon: TerminalIcon, en: ['Read installation logs', 'Read installation steps with technical details and the container logs (docker compose ps and logs) of every app installation.'], de: ['Installationslogs lesen', 'Installationsschritte mit technischen Details und Container Logs (docker compose ps und logs) jeder App Installation lesen.'] },
      { key: 'appsTest', icon: ServerIcon, en: ['Test installations', 'Install apps (also disabled ones) as test installations for the test user, retry, cancel and delete them. Only test installations can be changed.'], de: ['Testinstallationen', 'Apps (auch deaktivierte) als Testinstallation für den Testbenutzer installieren, wiederholen, abbrechen und löschen. Nur Testinstallationen sind änderbar.'] },
      { key: 'appsRepair', icon: TerminalIcon, critical: true, en: ['Commands in test containers', 'Run shell commands as root in test containers (app folder) to find and repair problems. Never in installations of users.'], de: ['Befehle in Testcontainern', 'Shell Befehle als root in Testcontainern (App Ordner) ausführen, um Fehler zu finden und zu beheben. Nie in Installationen von Benutzern.'] },
      { key: 'appsRepairProduction', icon: TerminalIcon, critical: true, en: ['Repair installations of users', 'Link installations to their server again, change their settings (e.g. ADMIN_URL, the app is restarted) and run shell commands as root in their app folder. Works on live data.'], de: ['Installationen von Benutzern reparieren', 'Installationen wieder mit ihrem Server verknüpfen, ihre Einstellungen ändern (z. B. ADMIN_URL, die App wird neu gestartet) und Shell Befehle als root in ihrem App Ordner ausführen. Arbeitet mit Live Daten.'] }
    ]
  }
];

// 1.5.54: Orion is reached through Hermes, OpenClaw or a model API directly.
export const ORION_PROVIDERS = {
  hermes: { label: 'Hermes Agent', apiUrl: 'http://127.0.0.1:8642/v1', model: 'hermes-agent', key: 'API_SERVER_KEY',
    en: 'Your Hermes API server. Hermes runs the tools itself; send it the connection command once.',
    de: 'Dein Hermes API Server. Hermes führt die Werkzeuge selbst aus; schick ihm einmal den Verbindungs-Command.' },
  openclaw: { label: 'OpenClaw', apiUrl: 'http://127.0.0.1:18789/v1', model: 'openclaw/default', key: 'Gateway token',
    en: 'Your OpenClaw gateway. Switch on gateway.http.endpoints.chatCompletions.enabled in OpenClaw, then send it the connection command once.',
    de: 'Dein OpenClaw Gateway. In OpenClaw gateway.http.endpoints.chatCompletions.enabled einschalten, danach einmal den Verbindungs-Command schicken.' },
  api: { label: 'Direct API', apiUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', key: 'sk-…',
    en: 'Any OpenAI compatible model API (OpenAI, OpenRouter, Ollama, LM Studio). UPC runs Orion itself; the portal token never leaves UPC. The model must support tool calls.',
    de: 'Jede OpenAI-kompatible Modell-API (OpenAI, OpenRouter, Ollama, LM Studio). UPC führt Orion selbst aus; der Portal-Token verlässt UPC nie. Das Modell muss Tool-Aufrufe können.' }
};
const USER_PERMISSIONS = ['sharingRead', 'sharingManage', 'ownershipTransfer', 'appsRepairProduction'];

export const HERMES_EMPTY = {
  enabled: false,
  provider: 'hermes',
  personal: false,
  name: 'Orion',
  apiUrl: 'http://127.0.0.1:8642/v1',
  apiKey: '',
  apiKeyConfigured: false,
  model: 'hermes-agent',
  command: '',
  permissions: {},
  appTestUserId: null,
  portalToken: '',
  portalApiUrl: '',
  connectionCommand: ''
};

function Toggle({ checked, onChange, label }) {
  return (
    <button type="button" className={`toggle-clean ${checked ? 'active' : ''}`} onClick={() => onChange(!checked)} aria-pressed={checked} aria-label={label}>
      <span />
    </button>
  );
}

export default function HermesAgentSettings({ language = 'en' }) {
  const de = language === 'de';
  const [form, setForm] = useState(HERMES_EMPTY);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [copied, setCopied] = useState(false);
  const testUsers = useTestUserOptions();

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const response = await adminApi.getHermesSettings();
      setForm({ ...HERMES_EMPTY, ...(response.data?.settings || {}) });
    } catch (err) {
      setError(getErrorMessage(err, de ? 'Orion-Einstellungen konnten nicht geladen werden.' : 'Orion settings could not be loaded.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const update = (field, value) => setForm((current) => ({ ...current, [field]: value }));
  const updatePermission = (key, value) => setForm((current) => ({ ...current, permissions: { ...(current.permissions || {}), [key]: value } }));

  const save = async (event) => {
    event?.preventDefault?.();
    setBusy('save'); setError(''); setNotice('');
    try {
      const response = await adminApi.updateHermesSettings({
        enabled: form.enabled,
        provider: form.provider || 'hermes',
        name: form.name,
        apiUrl: form.apiUrl,
        apiKey: form.apiKey,
        model: form.model,
                                      command: form.command,
        permissions: form.permissions,
        appTestUserId: form.appTestUserId || null
      });
      setForm((current) => ({ ...current, ...(response.data?.settings || {}), apiKey: '' }));
      setNotice(de ? 'Orion-Einstellungen gespeichert.' : 'Orion settings saved.');
      window.dispatchEvent(new CustomEvent('hermes-config-changed'));
    } catch (err) {
      setError(getErrorMessage(err, de ? 'Orion-Einstellungen konnten nicht gespeichert werden.' : 'Orion settings could not be saved.'));
    } finally { setBusy(''); }
  };

  const test = async () => {
    setBusy('test'); setError(''); setNotice('');
    try {
      const response = await adminApi.testHermesConnection({ apiUrl: form.apiUrl, apiKey: form.apiKey });
      if (response.data?.ok === false) {
        setError(`${de ? 'Modelle' : 'Models'}: ${response.data.message || (de ? 'Prüfung fehlgeschlagen.' : 'Check failed.')}`);
        return;
      }
      const models = response.data?.models || [];
      setNotice(`${de ? 'Orion ist erreichbar.' : 'Orion is reachable.'}${models.length ? ` ${de ? 'Modelle' : 'Models'}: ${models.join(', ')}` : ''}`);
    } catch (err) {
      setError(getErrorMessage(err, de ? 'Verbindung zu Orion fehlgeschlagen.' : 'Orion connection failed.'));
    } finally { setBusy(''); }
  };

  const rotate = async () => {
    if (!(await portalConfirm(de ? 'Portal-Zugriffstoken wirklich neu erzeugen? Der bisherige Agent-Zugriff funktioniert danach nicht mehr.' : 'Regenerate the Portal access token? Existing agent access will stop working.', { danger: true }))) return;
    setBusy('token'); setError(''); setNotice('');
    try {
      const response = await adminApi.regenerateHermesPortalToken();
      setForm((current) => ({ ...current, portalToken: response.data?.portalToken || '', connectionCommand: response.data?.connectionCommand || current.connectionCommand }));
      setNotice(de ? 'Portal-Zugriffstoken wurde neu erzeugt.' : 'Portal access token regenerated.');
      window.dispatchEvent(new CustomEvent('hermes-config-changed'));
    } catch (err) {
      setError(getErrorMessage(err, de ? 'Token konnte nicht erneuert werden.' : 'Token could not be regenerated.'));
    } finally { setBusy(''); }
  };

  const copyCommand = async () => {
    const ok = await copyTextToClipboard(form.connectionCommand || '');
    setCopied(ok);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const provider = ORION_PROVIDERS[form.provider] ? form.provider : 'hermes';
  const preset = ORION_PROVIDERS[provider];
  // switching the way: take over the default address and model when the old defaults are still set
  const chooseProvider = (next) => setForm((current) => {
    const old = ORION_PROVIDERS[current.provider] || ORION_PROVIDERS.hermes;
    const target = ORION_PROVIDERS[next];
    return {
      ...current,
      provider: next,
      apiUrl: !current.apiUrl || current.apiUrl === old.apiUrl ? target.apiUrl : current.apiUrl,
      model: !current.model || current.model === old.model ? target.model : current.model
    };
  });
  const personal = !!form.personal;
  const groups = useMemo(() => PERMISSION_GROUPS
    .map((group) => ({ ...group, permissions: group.permissions.filter((permission) => !(personal && USER_PERMISSIONS.includes(permission.key))) }))
    .filter((group) => group.permissions.length), [personal]);
  const enabledCount = useMemo(() => Object.values(form.permissions || {}).filter(Boolean).length, [form.permissions]);

  return (
    <div className="hermes-settings-page settings-layout-clean">
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

      <SectionCard
        title={de ? 'Orion verbinden' : 'Connect Orion'}
        subtitle={de ? 'Orion ist der Assistent von UPC. Wähle, wie Orion arbeitet: mit deinem Hermes Agent, deinem OpenClaw oder direkt mit einer Modell-API.' : 'Orion is the assistant of UPC. Choose how Orion works: with your Hermes Agent, your OpenClaw or directly with a model API.'}
        action={<span className={`status-badge ${form.enabled ? 'success' : 'neutral'}`}>{form.enabled ? (de ? 'Aktiv' : 'Enabled') : (de ? 'Deaktiviert' : 'Disabled')}</span>}
      >
        {loading ? <div className="page-state-clean compact-state">{de ? 'Orion-Einstellungen werden geladen…' : 'Loading Orion settings…'}</div> : (
          <form className="clean-form-grid two-up hermes-connection-grid" onSubmit={save}>
            <div className="settings-toggle-clean span-full">
              <span><strong>{de ? 'Orion aktivieren' : 'Enable Orion'}</strong><small>{de ? 'Aktiviert den Chat im Portal und die Agent-API mit Token.' : 'Enables the chat in the portal and the token protected Agent API.'}</small></span>
              <Toggle checked={!!form.enabled} onChange={(value) => update('enabled', value)} label="Orion" />
            </div>
            <label className="span-full"><span>{de ? 'Verbindung' : 'Connection'}</span>
              <PortalSelect value={provider} onChange={(event) => chooseProvider(event.target.value)} aria-label={de ? 'Verbindung' : 'Connection'}>
                {Object.entries(ORION_PROVIDERS).map(([key, item]) => <option key={key} value={key}>{key === 'api' ? (de ? 'Direkte API' : 'Direct API') : item.label}</option>)}
              </PortalSelect>
              <small>{preset[de ? 'de' : 'en']}</small>
            </label>
            <label><span>{de ? 'Name' : 'Name'}</span><input value={form.name || ''} onChange={(event) => update('name', event.target.value)} placeholder="Orion" /></label>
            <label><span>{de ? 'Modell' : 'Model'}</span><input value={form.model || ''} onChange={(event) => update('model', event.target.value)} placeholder={preset.model} /></label>
            <label className="span-full"><span>API URL</span><input value={form.apiUrl || ''} onChange={(event) => update('apiUrl', event.target.value)} placeholder={preset.apiUrl} /></label>
            <label className="span-full"><span>API Key</span><input type="password" value={form.apiKey || ''} onChange={(event) => update('apiKey', event.target.value)} placeholder={form.apiKeyConfigured ? (de ? 'Gespeichert, leer lassen zum Beibehalten' : 'Stored, leave blank to keep it') : preset.key} /></label>
            <div className="form-actions span-full">
              <button type="button" className="btn-secondary" onClick={test} disabled={!!busy}>{busy === 'test' ? (de ? 'Teste…' : 'Testing…') : (de ? 'Verbindung testen' : 'Test connection')}</button>
              <button type="submit" className="btn-primary" disabled={!!busy}>{busy === 'save' ? (de ? 'Speichert…' : 'Saving…') : (de ? 'Speichern' : 'Save')}</button>
            </div>
          </form>
        )}
      </SectionCard>

      <SectionCard title={de ? 'Agent-Anweisung' : 'Agent command'} subtitle={de ? 'Dieser Text wird dem Agent bei jeder Portal-Unterhaltung als zusätzlicher Kontext mitgegeben.' : 'This text is added as context whenever the portal starts an Orion conversation.'}>
        <label className="hermes-command-field"><span>{de ? 'Portal-Anweisung' : 'Portal instruction'}</span><textarea rows="9" value={form.command || ''} onChange={(event) => update('command', event.target.value)} /></label>
      </SectionCard>

      <SectionCard title={de ? 'Berechtigungen' : 'Permissions'} subtitle={`${enabledCount} ${de ? 'Berechtigungen aktiviert' : 'permissions enabled'}`}>
        <div className="hermes-permission-groups">
          {groups.map((group) => {
            const [groupTitle, groupHint] = group[de ? 'de' : 'en'];
            return (
              <section className="hermes-permission-group" key={group.key}>
                <div className="hermes-permission-group-head">
                  <div><strong>{groupTitle}</strong><small>{groupHint}</small></div>
                </div>
                <div className="hermes-permission-grid">
                  {group.permissions.map((permission) => {
                    const Icon = permission.icon;
                    const [title, hint] = permission[de ? 'de' : 'en'];
                    const checked = !!form.permissions?.[permission.key];
                    return (
                      <div className={`hermes-permission-card ${checked ? 'enabled' : ''} ${permission.critical ? 'critical' : ''}`} key={permission.key}>
                        <span className="hermes-permission-icon"><Icon size={18} /></span>
                        <span className="hermes-permission-copy"><strong>{title}</strong><small>{hint}</small></span>
                        <Toggle checked={checked} onChange={(value) => updatePermission(permission.key, value)} label={title} />
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
        {personal ? null : <div className="settings-toggle-clean hermes-test-user">
          <span><strong>{de ? 'Testbenutzer' : 'Test user'}</strong><small>{de ? 'Testinstallationen von Orion laufen in diesem Konto (normaler Benutzer). Ohne Auswahl sind keine Tests möglich.' : 'Orion test installations run in this account (regular user). Without a choice no tests are possible.'}</small></span>
          <PortalSelect value={form.appTestUserId || ''} onChange={(event) => update('appTestUserId', event.target.value ? Number(event.target.value) : null)} aria-label={de ? 'Testbenutzer' : 'Test user'}>
            <option value="">{de ? 'Kein Testbenutzer' : 'No test user'}</option>
            {testUsers.map((user) => <option key={user.id} value={user.id}>{user.name ? `${user.name} (${user.email})` : user.email}</option>)}
          </PortalSelect>
        </div>}
        <div className="hermes-permission-note"><LockIcon size={16} /><span>{de ? 'Self-Service-Zugangsdaten und SSH-Zugriff bleiben unabhängig von diesen Schaltern privat beim Service-Besitzer.' : 'Self-service credentials and SSH access remain private to the service owner regardless of these switches.'}</span></div>
      </SectionCard>

      {provider === 'api' ? null : <SectionCard
        title={de ? 'Verbindungs-Command' : 'Connection command'}
        subtitle={de ? 'Diesen fertigen Text einmal an deinen Agent (Hermes oder OpenClaw) senden. Er enthält die Portal-Verbindung und die Anweisung, sie dauerhaft zu speichern.' : 'Send this prepared text to your agent (Hermes or OpenClaw) once. It contains the portal connection and tells the agent to store it for future sessions.'}
        action={<button type="button" className="btn-secondary" onClick={copyCommand}><CopyIcon size={16} />{copied ? (de ? 'Kopiert' : 'Copied') : (de ? 'Command kopieren' : 'Copy command')}</button>}
      >
        <div className="hermes-endpoint-row"><LinkIcon size={17} /><div><span>Portal Agent API</span><strong>{form.portalApiUrl || '—'}</strong></div></div>
        <textarea className="hermes-connection-command" readOnly rows="12" aria-label={de ? 'Verbindungsbefehl für den Agent' : 'Connection command for the agent'} value={form.connectionCommand || ''} />
        <div className="hermes-token-actions">
          <span>{de ? 'Der Portal-Token ist im Command enthalten und wird verschlüsselt im Portal gespeichert.' : 'The Portal token is included in the command and stored encrypted by the portal.'}</span>
          <button type="button" className="btn-secondary" onClick={rotate} disabled={!!busy}>{busy === 'token' ? (de ? 'Erneuert…' : 'Regenerating…') : (de ? 'Portal-Token erneuern' : 'Regenerate Portal token')}</button>
        </div>
      </SectionCard>}
    </div>
  );
}
