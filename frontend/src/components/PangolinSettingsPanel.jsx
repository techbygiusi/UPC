import React, { useEffect, useMemo, useRef, useState } from 'react';
import { portalConfirm } from '../services/confirm';
import { adminApi, getErrorMessage } from '../services/api';
import { readStoredLanguage } from './LanguageSwitch';
import { InlineNotice, SectionCard } from './UiBits';
import PortalSelect from './PortalSelect';
import { sortClusters } from '../utils/clusterOrder'; // 1.5.161

const RAW_PORT_MIN = 20000;
const RAW_PORT_MAX = 26000;
export const RAW_PORT_POLICY = `${RAW_PORT_MIN}-${RAW_PORT_MAX}`;

export const PANGOLIN_DEFAULTS = {
  enabled: false,
  apiUrl: 'https://pangolin-api.example.com/v1',
  apiKey: '',
  apiKeyConfigured: false,
  orgId: '',
  siteId: '',
  domainId: '',
  baseDomain: '',
  httpEnabled: true,
  tcpEnabled: true,
  udpEnabled: true,
  allowedHttpPorts: '80,443,3000-9999',
  allowedTcpPorts: RAW_PORT_POLICY,
  allowedUdpPorts: RAW_PORT_POLICY,
  defaultTargetMethod: 'http',
  reservedSubdomains: 'www,api,admin,pangolin,pangolin-api,portal'
};

export const PANGOLIN_TEXT = {
  en: {
    eyebrow: 'PUBLIC ACCESS',
    title: 'Pangolin publishing',
    active: 'Enabled',
    inactive: 'Disabled',
    enableTitle: 'Enable publishing in the user portal',
    apiUrl: 'Integration API URL',
    apiKey: 'Organization API key',
    apiKeyStored: 'Stored - leave blank to keep it',
    apiKeyEnter: 'Paste API key',
    orgId: 'Organization ID',
    discovery: 'Sites / connectors and domains',
    discover: 'Load from Pangolin',
    discovering: 'Loading...',
    site: 'Pangolin site / connector',
    siteSelect: 'Select site',
    domain: 'Pangolin domain',
    domainSelect: 'Select domain',
    baseDomain: 'Base domain for users',
    selected: 'Selected',
    backendProtocol: 'Default backend protocol',
    reserved: 'Reserved subdomains',
    reservedHint: 'Comma-separated. Users cannot create these names.',
    httpTitle: 'HTTP / HTTPS',
    httpDescription: 'Public web address with automatic TLS. The policy applies to the internal target port.',
    tcpTitle: 'TCP',
    tcpDescription: 'Raw TCP publishing with independent internal and public ports. The allowed range applies only to the public port.',
    udpTitle: 'UDP',
    udpDescription: 'Raw UDP publishing with independent internal and public ports. The allowed range applies only to the public port.',
    allowedPorts: 'Allowed ports / ranges',
    managed: 'managed publication(s)',
    test: 'Test connection',
    testing: 'Testing...',
    save: 'Save Pangolin',
    saving: 'Saving...',
    loadSettings: 'Loading Pangolin settings...',
    settingsLoadFailed: 'Pangolin settings could not be loaded.',
    dataLoaded: (sites, domains) => `${sites} site(s) and ${domains} domain(s) loaded.`,
    dataLoadFailed: 'Pangolin data could not be loaded.',
    connectionSuccess: 'Pangolin connection successful.',
    connectionFailed: 'Pangolin connection failed.',
    settingsSaved: 'Pangolin settings saved.',
    settingsSaveFailed: 'Pangolin settings could not be saved.',
    publicationsTitle: 'Managed publications',
    noPublications: 'No services published yet.',
    user: 'User',
    target: 'Internal target',
    public: 'Public',
    open: 'Open',
    remove: 'Remove publication',
    removing: 'Removing...',
    removeConfirm: (name) => `Remove the publication for ${name}?`,
    removed: 'Publication removed.',
    removeFailed: 'Publication could not be removed.',
    proxy502: 'The Pangolin connection test did not return a usable response. Check the backend log for the exact upstream error.',
    noEligibleClusters: 'Enable Public access on a cluster before configuring Pangolin.'
  },
  de: {
    eyebrow: 'ÖFFENTLICHER ZUGRIFF',
    title: 'Pangolin-Veröffentlichung',
    active: 'Aktiv',
    inactive: 'Deaktiviert',
    enableTitle: 'Veröffentlichung im Benutzerportal aktivieren',
    apiUrl: 'Integration API URL',
    apiKey: 'Organization API Key',
    apiKeyStored: 'Gespeichert - leer lassen zum Beibehalten',
    apiKeyEnter: 'API-Schlüssel einfügen',
    orgId: 'Organization ID',
    discovery: 'Standorte / Connectoren und Domains',
    discover: 'Aus Pangolin laden',
    discovering: 'Wird geladen...',
    site: 'Pangolin-Standort / Connector',
    siteSelect: 'Standort wählen',
    domain: 'Pangolin-Domain',
    domainSelect: 'Domain wählen',
    baseDomain: 'Basisdomain für Benutzer',
    selected: 'Ausgewählt',
    backendProtocol: 'Standard-Backendprotokoll',
    reserved: 'Reservierte Subdomains',
    reservedHint: 'Kommagetrennt. Diese Namen können Benutzer nicht anlegen.',
    httpTitle: 'HTTP / HTTPS',
    httpDescription: 'Öffentliche Webadresse mit automatischem TLS-Zertifikat. Der Bereich gilt für den internen Zielport.',
    tcpTitle: 'TCP',
    tcpDescription: 'Rohe TCP-Freigaben mit getrennten internen und öffentlichen Ports. Der erlaubte Bereich gilt nur für den öffentlichen Port.',
    udpTitle: 'UDP',
    udpDescription: 'Rohe UDP-Freigaben mit getrennten internen und öffentlichen Ports. Der erlaubte Bereich gilt nur für den öffentlichen Port.',
    allowedPorts: 'Erlaubte Ports / Bereiche',
    managed: 'verwaltete Veröffentlichung(en)',
    test: 'Verbindung testen',
    testing: 'Test läuft...',
    save: 'Pangolin speichern',
    saving: 'Speichert...',
    loadSettings: 'Pangolin-Einstellungen werden geladen...',
    settingsLoadFailed: 'Pangolin-Einstellungen konnten nicht geladen werden.',
    dataLoaded: (sites, domains) => `${sites} Standort(e) und ${domains} Domain(s) geladen.`,
    dataLoadFailed: 'Pangolin-Daten konnten nicht geladen werden.',
    connectionSuccess: 'Pangolin-Verbindung erfolgreich.',
    connectionFailed: 'Pangolin-Verbindung fehlgeschlagen.',
    settingsSaved: 'Pangolin-Einstellungen wurden gespeichert.',
    settingsSaveFailed: 'Pangolin-Einstellungen konnten nicht gespeichert werden.',
    publicationsTitle: 'Verwaltete Veröffentlichungen',
    noPublications: 'Noch keine Server veröffentlicht.',
    user: 'Benutzer',
    target: 'Internes Ziel',
    public: 'Öffentlich',
    open: 'Öffnen',
    remove: 'Freigabe entfernen',
    removing: 'Entfernt...',
    removeConfirm: (name) => `Veröffentlichung für ${name} wirklich entfernen?`,
    removed: 'Veröffentlichung wurde entfernt.',
    removeFailed: 'Veröffentlichung konnte nicht entfernt werden.',
    proxy502: 'Der Pangolin-Verbindungstest hat keine verwertbare Antwort geliefert. Prüfe das Backend-Log für den genauen Upstream-Fehler.',
    noEligibleClusters: 'Aktiviere zuerst den öffentlichen Zugriff bei einem Cluster, bevor Pangolin konfiguriert werden kann.'
  }
};

export function pangolinErrorText(err, fallback, text) {
  if (err?.response?.status === 502 && !err?.response?.data?.message) return text.proxy502;
  return getErrorMessage(err, fallback);
}

export default function PangolinSettingsPanel({ onSuccess, onError, language: languageProp, clusters = [] }) {
  const language = languageProp === 'de' || languageProp === 'en'
    ? languageProp
    : (readStoredLanguage() === 'de' ? 'de' : 'en');
  const text = PANGOLIN_TEXT[language];
  const configurableClusters = useMemo(
    () => sortClusters(clusters.filter((cluster) => Number(cluster.allow_publishing ?? 1) === 1)), // 1.5.161: alphabetical
    [clusters]
  );
  const [selectedClusterId, setSelectedClusterId] = useState(() => {
    const initial = sortClusters(clusters).find((cluster) => Number(cluster.allow_publishing ?? 1) === 1);
    return initial?.id ? String(initial.id) : '';
  });
  const [form, setForm] = useState(PANGOLIN_DEFAULTS);
  const [sites, setSites] = useState([]);
  const [domains, setDomains] = useState([]);
  const [publicationCount, setPublicationCount] = useState(0);
  const [publications, setPublications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState(null);
  const onErrorRef = useRef(onError);

  useEffect(() => { onErrorRef.current = onError; }, [onError]);

  useEffect(() => {
    if (!configurableClusters.length) {
      setSelectedClusterId('');
      return;
    }
    if (!configurableClusters.some((cluster) => String(cluster.id) === String(selectedClusterId))) {
      setSelectedClusterId(String(configurableClusters[0].id));
    }
  }, [configurableClusters, selectedClusterId]);

  const selectedCluster = useMemo(
    () => configurableClusters.find((cluster) => String(cluster.id) === String(selectedClusterId)) || null,
    [configurableClusters, selectedClusterId]
  );

  const selectedDomain = useMemo(
    () => domains.find((item) => String(item.id) === String(form.domainId)),
    [domains, form.domainId]
  );

  useEffect(() => {
    let active = true;
    if (!selectedClusterId) {
      setForm(PANGOLIN_DEFAULTS);
      setPublications([]);
      setPublicationCount(0);
      setLoading(false);
      return () => { active = false; };
    }
    setLoading(true);
    setSites([]);
    setDomains([]);
    setResult(null);
    Promise.all([adminApi.getPangolinSettings(selectedClusterId), adminApi.getPangolinPublications(selectedClusterId)])
      .then(([settingsResponse, publicationsResponse]) => {
        if (!active) return;
        const loaded = settingsResponse.data.settings || {};
        const loadedPublications = publicationsResponse.data.publications || [];
        setForm({ ...PANGOLIN_DEFAULTS, ...loaded, apiKey: '' });
        setPublicationCount(Number(settingsResponse.data.publicationCount || loadedPublications.length || 0));
        setPublications(loadedPublications);
      })
      .catch((err) => onErrorRef.current?.(pangolinErrorText(err, text.settingsLoadFailed, text)))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [selectedClusterId, text]);

  const update = (name, value) => setForm((current) => ({ ...current, [name]: value }));

  const connectionPayload = () => ({
    clusterId: selectedClusterId,
    apiUrl: form.apiUrl,
    apiKey: form.apiKey || (form.apiKeyConfigured ? '***hidden***' : ''),
    orgId: form.orgId,
    siteId: form.siteId,
    domainId: form.domainId,
    baseDomain: form.baseDomain,
    enabled: form.enabled,
    httpEnabled: form.httpEnabled,
    tcpEnabled: form.tcpEnabled,
    udpEnabled: form.udpEnabled,
    allowedHttpPorts: form.allowedHttpPorts,
    allowedTcpPorts: form.allowedTcpPorts,
    allowedUdpPorts: form.allowedUdpPorts,
    defaultTargetMethod: form.defaultTargetMethod,
    reservedSubdomains: form.reservedSubdomains
  });

  const applyDiscovery = (nextSites, nextDomains) => {
    setSites(nextSites);
    setDomains(nextDomains);
    setForm((current) => {
      const next = { ...current };
      if (!nextSites.some((item) => String(item.id) === String(next.siteId))) {
        next.siteId = nextSites.length === 1 ? String(nextSites[0].id) : '';
      }
      if (!nextDomains.some((item) => String(item.id) === String(next.domainId))) {
        next.domainId = nextDomains.length === 1 ? String(nextDomains[0].id) : '';
      }
      const chosenDomain = nextDomains.find((item) => String(item.id) === String(next.domainId));
      if (chosenDomain?.name) next.baseDomain = chosenDomain.name;
      return next;
    });
  };

  const discover = async () => {
    try {
      setBusy('discover');
      setResult(null);
      const response = await adminApi.discoverPangolin(connectionPayload(), selectedClusterId);
      const nextSites = response.data.sites || [];
      const nextDomains = response.data.domains || [];
      applyDiscovery(nextSites, nextDomains);
      setResult({ success: true, message: text.dataLoaded(nextSites.length, nextDomains.length) });
    } catch (err) {
      setResult({ success: false, message: pangolinErrorText(err, text.dataLoadFailed, text) });
    } finally {
      setBusy('');
    }
  };

  const test = async () => {
    try {
      setBusy('test');
      setResult(null);
      await adminApi.testPangolin(connectionPayload(), selectedClusterId);
      setResult({ success: true, message: text.connectionSuccess });
    } catch (err) {
      setResult({ success: false, message: pangolinErrorText(err, text.connectionFailed, text) });
    } finally {
      setBusy('');
    }
  };

  const save = async (event) => {
    event.preventDefault();
    try {
      setBusy('save');
      setResult(null);
      const response = await adminApi.updatePangolinSettings(connectionPayload(), selectedClusterId);
      const saved = response.data.settings || {};
      setForm((current) => ({
        ...current,
        ...saved,
        apiKey: '',
        apiKeyConfigured: saved.apiKeyConfigured ?? current.apiKeyConfigured
      }));
      setResult({ success: true, message: text.settingsSaved });
      onSuccess?.(text.settingsSaved);
    } catch (err) {
      const message = pangolinErrorText(err, text.settingsSaveFailed, text);
      setResult({ success: false, message });
      onError?.(message);
    } finally {
      setBusy('');
    }
  };

  const removePublication = async (publication) => {
    if (!(await portalConfirm(text.removeConfirm(publication.resourceName), { danger: true }))) return;
    try {
      setBusy(`remove-${publication.id}`);
      setResult(null);
      await adminApi.deletePangolinPublication(publication.id);
      setPublications((items) => items.filter((item) => item.id !== publication.id));
      setPublicationCount((count) => Math.max(0, count - 1));
      setResult({ success: true, message: text.removed });
    } catch (err) {
      setResult({ success: false, message: pangolinErrorText(err, text.removeFailed, text) });
    } finally {
      setBusy('');
    }
  };

  const chooseDomain = (domainId) => {
    const domain = domains.find((item) => String(item.id) === String(domainId));
    setForm((current) => ({
      ...current,
      domainId,
      baseDomain: domain?.name || current.baseDomain
    }));
  };

  if (!configurableClusters.length) {
    return <section className="panel-card settings-section-card pangolin-settings-panel unified-settings-panel"><p className="hint-text">{clusters.length ? text.noEligibleClusters : 'Add a Proxmox cluster before configuring Pangolin.'}</p></section>;
  }

  const de = language === 'de';
  const L = {
    cluster: de ? 'Cluster' : 'Cluster',
    clusterSub: de ? 'Pangolin wird pro Cluster konfiguriert.' : 'Pangolin is configured per cluster.',
    connection: de ? 'Verbindung' : 'Connection',
    connectionSub: de ? 'Zugang zur Pangolin-Integrations-API.' : 'Access to the Pangolin integration API.',
    routing: de ? 'Routing & Domain' : 'Routing & domain',
    routingSub: de ? 'Site, Domain und Namen für veröffentlichte Services.' : 'Site, domain and names used for published services.',
    protocols: de ? 'Erlaubte Protokolle' : 'Allowed protocols',
    protocolsSub: de ? 'Welche Veröffentlichungen Benutzer anlegen dürfen und welche Ports erlaubt sind.' : 'Which publications users may create and which ports are allowed.',
    publicationsSub: de ? 'Alle über das Portal veröffentlichten Services auf diesem Cluster.' : 'All services published through the portal on this cluster.'
  };

  return (
    <div className="pangolin-page">
      <SectionCard title={L.cluster} subtitle={L.clusterSub} className="pangolin-cluster-card">
        <div className="pangolin-cluster-toolbar">
          <label className="form-group pangolin-cluster-select">
            <span>Cluster</span>
            <PortalSelect value={selectedClusterId} onChange={(event) => setSelectedClusterId(event.target.value)}>
              {configurableClusters.map((cluster) => <option key={cluster.id} value={cluster.id}>{cluster.name}</option>)}
            </PortalSelect>
          </label>
          <div className="pangolin-cluster-summary">
            <strong>{selectedCluster?.name || 'Cluster'}</strong>
            <span>{selectedCluster?.location_label || selectedCluster?.url || ''}</span>
            <small>Public access enabled for this cluster</small>
          </div>
        </div>
        {!loading && !form.clusterConfigured ? (
          <div className="pangolin-inherited-note">
            This cluster is using the previous shared Pangolin values. Save once to create an independent connector configuration for {selectedCluster?.name || 'this cluster'}.
          </div>
        ) : null}
      </SectionCard>

      {loading ? <SectionCard><p className="loading">{text.loadSettings}</p></SectionCard> : <>
      <form className="pangolin-page-form" onSubmit={save}>
        <SectionCard
          title={L.connection}
          subtitle={L.connectionSub}
          className="pangolin-connection-card"
          action={<span className={`status-badge ${form.enabled ? 'status-running' : 'status-stopped'}`}>{form.enabled ? text.active : text.inactive}</span>}
        >
          <label className="settings-toggle-card full-width">
            <span><strong>{text.enableTitle}</strong></span>
            <span className={`toggle-switch ${form.enabled ? 'is-on' : ''}`}>
              <input type="checkbox" checked={!!form.enabled} onChange={(event) => update('enabled', event.target.checked)} aria-label={text.enableTitle} />
              <span className="toggle-knob" aria-hidden="true" />
            </span>
          </label>
          <div className="pangolin-settings-grid">
            <label className="form-group">
              <span>{text.apiUrl}</span>
              <input type="url" value={form.apiUrl} onChange={(event) => update('apiUrl', event.target.value)} placeholder="https://pangolin-api.example.com/v1" />
            </label>
            <label className="form-group">
              <span>{text.apiKey}</span>
              <input
                type="password"
                value={form.apiKey}
                onChange={(event) => update('apiKey', event.target.value)}
                placeholder={form.apiKeyConfigured ? text.apiKeyStored : text.apiKeyEnter}
                autoComplete="new-password"
              />
            </label>
            <label className="form-group">
              <span>{text.orgId}</span>
              <input type="text" value={form.orgId} onChange={(event) => update('orgId', event.target.value)} placeholder="org-id" />
            </label>
            <div className="form-group pangolin-discovery-action">
              <span>{text.discovery}</span>
              <button type="button" className="btn-secondary" onClick={discover} disabled={!!busy}>
                {busy === 'discover' ? text.discovering : text.discover}
              </button>
            </div>
            {result ? (
              <div className="pangolin-inline-result full-width">
                <InlineNotice tone={result.success ? 'success' : 'danger'}>{result.message}</InlineNotice>
              </div>
            ) : null}
          </div>
        </SectionCard>

        <SectionCard title={L.routing} subtitle={L.routingSub} className="pangolin-routing-card">
          <div className="pangolin-settings-grid">
            <label className="form-group">
              <span>{text.site}</span>
              {sites.length ? (
                <PortalSelect value={form.siteId} onChange={(event) => update('siteId', event.target.value)}>
                  <option value="">{text.siteSelect}</option>
                  {sites.map((site) => <option key={site.id} value={site.id}>{site.name}{site.type ? ` (${site.type})` : ''} · ID ${site.id}</option>)}
                </PortalSelect>
              ) : (
                <input type="number" min="1" value={form.siteId} onChange={(event) => update('siteId', event.target.value)} placeholder="Site ID" />
              )}
            </label>
            <label className="form-group">
              <span>{text.domain}</span>
              {domains.length ? (
                <PortalSelect value={form.domainId} onChange={(event) => chooseDomain(event.target.value)}>
                  <option value="">{text.domainSelect}</option>
                  {domains.map((domain) => <option key={domain.id} value={domain.id}>{domain.name}</option>)}
                </PortalSelect>
              ) : (
                <input type="text" value={form.domainId} onChange={(event) => update('domainId', event.target.value)} placeholder="Domain ID" />
              )}
            </label>
            <label className="form-group">
              <span>{text.baseDomain}</span>
              <input type="text" value={form.baseDomain} onChange={(event) => update('baseDomain', event.target.value)} placeholder="apps.example.com" />
              {selectedDomain?.name && <small>{text.selected}: {selectedDomain.name}</small>}
            </label>
            <label className="form-group">
              <span>{text.backendProtocol}</span>
              <PortalSelect value={form.defaultTargetMethod} onChange={(event) => update('defaultTargetMethod', event.target.value)}>
                <option value="http">HTTP</option>
                <option value="https">HTTPS</option>
                <option value="h2c">h2c</option>
              </PortalSelect>
            </label>
            <label className="form-group full-width">
              <span>{text.reserved}</span>
              <input type="text" value={form.reservedSubdomains} onChange={(event) => update('reservedSubdomains', event.target.value)} placeholder="www,api,admin,portal" />
              <small>{text.reservedHint}</small>
            </label>
          </div>
        </SectionCard>

        <SectionCard title={L.protocols} subtitle={L.protocolsSub} className="pangolin-protocols-section">
          <div className="pangolin-protocol-grid">
            <ProtocolPolicy
              title={text.httpTitle}
              description={text.httpDescription}
              enabled={form.httpEnabled}
              onEnabled={(value) => update('httpEnabled', value)}
              ports={form.allowedHttpPorts}
              onPorts={(value) => update('allowedHttpPorts', value)}
              placeholder="80,443,3000-9999"
              text={text}
            />
            <ProtocolPolicy
              title={text.tcpTitle}
              description={text.tcpDescription}
              enabled={form.tcpEnabled}
              onEnabled={(value) => update('tcpEnabled', value)}
              ports={form.allowedTcpPorts}
              onPorts={(value) => update('allowedTcpPorts', value)}
              placeholder={RAW_PORT_POLICY}
              text={text}
            />
            <ProtocolPolicy
              title={text.udpTitle}
              description={text.udpDescription}
              enabled={form.udpEnabled}
              onEnabled={(value) => update('udpEnabled', value)}
              ports={form.allowedUdpPorts}
              onPorts={(value) => update('allowedUdpPorts', value)}
              placeholder={RAW_PORT_POLICY}
              text={text}
            />
          </div>
        </SectionCard>

        <div className="pangolin-settings-footer pangolin-page-actions">
          <div className="pangolin-settings-meta">
            <strong>{publicationCount}</strong>
            <span>{text.managed}</span>
          </div>
          <div className="form-actions">
            <button type="button" className="btn-secondary" onClick={test} disabled={!!busy}>{busy === 'test' ? text.testing : text.test}</button>
            <button type="submit" className="btn-primary" disabled={!!busy}>{busy === 'save' ? text.saving : text.save}</button>
          </div>
        </div>
      </form>

      <SectionCard title={text.publicationsTitle} subtitle={L.publicationsSub} className="pangolin-publications-section">
        {publications.length === 0 ? (
          <p className="hint-text pangolin-empty-publications">{text.noPublications}</p>
        ) : (
          <div className="pangolin-publication-grid">
            {publications.map((publication) => (
              <article key={publication.id} className="pangolin-publication-card">
                <div className="pangolin-publication-title">
                  <div>
                    <span>{publication.protocol?.toUpperCase()} · {publication.clusterName} · {publication.containerId}</span>
                    <strong>{publication.resourceName}</strong>
                  </div>
                  <span className={`status-badge ${publication.status === 'active' ? 'status-running' : 'status-stopped'}`}>{publication.status}</span>
                </div>
                <dl>
                  <div><dt>{text.user}</dt><dd>{publication.userName} · {publication.userEmail}</dd></div>
                  <div><dt>{text.target}</dt><dd>Port {publication.targetPort}{publication.targetMethod ? ` · ${publication.targetMethod}` : ''}</dd></div>
                  <div><dt>{text.public}</dt><dd>{publication.publicUrl || `Port ${publication.publicPort}`}</dd></div>
                </dl>
                {publication.lastError && <small className="power-error">{publication.lastError}</small>}
                <div className="form-actions">
                  {publication.publicUrl?.startsWith('http') && <a className="btn-secondary" href={publication.publicUrl} target="_blank" rel="noreferrer">{text.open}</a>}
                  <button type="button" className="btn-danger" onClick={() => removePublication(publication)} disabled={!!busy}>
                    {busy === `remove-${publication.id}` ? text.removing : text.remove}
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </SectionCard>
      </>}
    </div>
  );
}


function ProtocolPolicy({ title, description, enabled, onEnabled, ports, onPorts, placeholder, text }) {
  return (
    <article className={`pangolin-protocol-card ${enabled ? 'enabled' : ''}`}>
      <label className="pangolin-protocol-toggle">
        <span>
          <strong>{title}</strong>
          <small>{description}</small>
        </span>
        <span className={`toggle-switch ${enabled ? 'is-on' : ''}`}>
          <input type="checkbox" checked={!!enabled} onChange={(event) => onEnabled(event.target.checked)} aria-label={title} />
          <span className="toggle-knob" aria-hidden="true" />
        </span>
      </label>
      <label className="form-group">
        <span>{text.allowedPorts}</span>
        <input type="text" value={ports} onChange={(event) => onPorts(event.target.value)} placeholder={placeholder} disabled={!enabled} />
      </label>
    </article>
  );
}
