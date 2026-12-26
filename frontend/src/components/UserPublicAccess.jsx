import React, { useEffect, useMemo, useState } from 'react';
import { portalConfirm } from '../services/confirm';
import { CopyIcon, GlobeIcon, LinkIcon, TrashIcon } from './Icons';
import { EmptyState, InlineNotice, SectionCard } from './UiBits';
import { getErrorMessage, userApi } from '../services/api';
import PortalSelect from './PortalSelect';
import { useChapterPicker } from './chapterFrame.js';

// Copied endpoints never carry the protocol prefix
// (e.g. "minecraft.apps.example.com:20003" instead of "tcp://…").
const endpointText = (url) => String(url || '').replace(/^[a-z][a-z0-9+.-]*:\/\//i, '');

export const PA_TEXT = {
  en: {
    chooseTitle: 'Choose server or app',
    editTitle: 'Edit public access',
    chooseText: 'Public access always applies to the selected server or app.',
    service: 'Server or app',
    cluster: 'Cluster',
    baseDomain: 'Public domain',
    serviceIp: 'IP address',
    loading: 'Loading public access…',
    noResources: 'No servers or apps available',
    noResourcesText: 'Only servers and apps you created yourself can be published here.',
    unavailable: 'Public Access is disabled for this cluster.',
    unavailableHint: 'The administrator must enable Public Access and configure Pangolin for this cluster before new access can be created.',
    noIp: 'No IP address is available yet. Public Access can be created after the container has a reachable IPv4 address.',
    addTitle: 'Add public access',
    addText: 'The domain, connector and allowed ports are selected automatically from the cluster of the server.',
    website: 'Website',
    websiteText: 'Publish a web service with automatic HTTPS.',
    tcp: 'TCP',
    tcpText: 'Publish a raw TCP port.',
    udp: 'UDP',
    udpText: 'Publish a raw UDP port.',
    hostname: 'Hostname',
    hostnamePlaceholder: 'my-app',
    publicAddress: 'Public address',
    internalPort: 'Internal port',
    publicPort: 'Public port',
    backendProtocol: 'Backend protocol',
    allowedPorts: 'Allowed ports',
    create: 'Add public access',
    save: 'Save changes',
    saving: 'Saving…',
    cancel: 'Cancel edit',
    activeTitle: 'Active public access',
    activeText: 'All public endpoints configured for this server or app.',
    openDetails: 'Server details', openAppDetails: 'App details', appTag: 'App',
    noAccess: 'No public access configured',
    noAccessText: 'Create a website, TCP or UDP endpoint above.',
    target: 'Internal target',
    public: 'Public endpoint',
    open: 'Open',
    copy: 'Copy',
    copied: 'Copied',
    edit: 'Edit',
    remove: 'Remove',
    removing: 'Removing…',
    removeConfirm: 'Remove this public access?',
    added: 'Public access created.',
    updated: 'Public access updated.',
    removed: 'Public access removed.',
    statusActive: 'Active',
    statusError: 'Error',
    protocolLocked: 'The protocol cannot be changed while editing an existing endpoint.',
    healthTitle: 'Health check',
    healthText: 'Pangolin only forwards traffic while the target answers. Switch off for services that only start listening after a setup (e.g. Nextcloud AIO).',
    healthOff: 'No health check'
  },
  de: {
    chooseTitle: 'Server oder App wählen',
    chooseText: 'Der öffentliche Zugriff gilt immer für den ausgewählten Server bzw. die ausgewählte App.',
    editTitle: 'Öffentlichen Zugriff bearbeiten',
    service: 'Server oder App',
    cluster: 'Cluster',
    baseDomain: 'Öffentliche Domain',
    serviceIp: 'IP-Adresse',
    loading: 'Öffentlicher Zugriff wird geladen…',
    noResources: 'Keine Server oder Apps verfügbar',
    noResourcesText: 'Hier können nur Server und Apps veröffentlicht werden, die du selbst erstellt hast.',
    unavailable: 'Der öffentliche Zugriff ist für diesen Cluster deaktiviert.',
    unavailableHint: 'Der Administrator muss den öffentlichen Zugriff aktivieren und Pangolin für diesen Cluster konfigurieren, bevor neue Zugänge erstellt werden können.',
    noIp: 'Hierfür ist noch keine IP-Adresse verfügbar. Der öffentliche Zugriff kann erstellt werden, sobald der Container eine erreichbare IPv4-Adresse hat.',
    addTitle: 'Öffentlichen Zugriff hinzufügen',
    addText: 'Domain, Connector und erlaubte Ports werden automatisch anhand des Clusters ausgewählt.',
    website: 'Webseite',
    websiteText: 'Einen Webdienst mit automatischem HTTPS veröffentlichen.',
    tcp: 'TCP',
    tcpText: 'Einen TCP-Port veröffentlichen.',
    udp: 'UDP',
    udpText: 'Einen UDP-Port veröffentlichen.',
    hostname: 'Hostname',
    hostnamePlaceholder: 'meine-app',
    publicAddress: 'Öffentliche Adresse',
    internalPort: 'Interner Port',
    publicPort: 'Öffentlicher Port',
    backendProtocol: 'Backend-Protokoll',
    allowedPorts: 'Erlaubte Ports',
    create: 'Öffentlichen Zugriff hinzufügen',
    save: 'Änderungen speichern',
    saving: 'Wird gespeichert…',
    cancel: 'Bearbeiten abbrechen',
    activeTitle: 'Aktiver öffentlicher Zugriff',
    activeText: 'Alle hierfür konfigurierten öffentlichen Endpunkte.',
    openDetails: 'Server-Details', openAppDetails: 'App-Details', appTag: 'App',
    noAccess: 'Kein öffentlicher Zugriff eingerichtet',
    noAccessText: 'Oben kann eine Webseite oder ein TCP-/UDP-Endpunkt erstellt werden.',
    target: 'Internes Ziel',
    public: 'Öffentlicher Endpunkt',
    open: 'Öffnen',
    copy: 'Kopieren',
    copied: 'Kopiert',
    edit: 'Bearbeiten',
    remove: 'Entfernen',
    removing: 'Wird entfernt…',
    removeConfirm: 'Diesen öffentlichen Zugriff entfernen?',
    added: 'Der öffentliche Zugriff wurde erstellt.',
    updated: 'Der öffentliche Zugriff wurde aktualisiert.',
    removed: 'Der öffentliche Zugriff wurde entfernt.',
    statusActive: 'Aktiv',
    statusError: 'Fehler',
    protocolLocked: 'Das Protokoll kann beim Bearbeiten eines bestehenden Endpunkts nicht geändert werden.',
    healthTitle: 'Gesundheitscheck',
    healthText: 'Pangolin leitet nur weiter, solange das Ziel antwortet. Ausschalten für Dienste, die erst nach einer Einrichtung lauschen (z. B. Nextcloud AIO).',
    healthOff: 'Ohne Gesundheitscheck'
  }
};

export function defaultForm(protocol = 'http', options = null) {
  return {
    protocol,
    subdomain: '',
    targetPort: protocol === 'http' ? '80' : '',
    publicPort: protocol === 'http' ? '443' : '',
    targetMethod: options?.defaultTargetMethod || 'http',
    healthCheck: true
  };
}

function protocolLabel(protocol, text) {
  if (protocol === 'http') return text.website;
  return protocol.toUpperCase();
}

export function publicPreview(form, baseDomain) {
  const subdomain = String(form.subdomain || '').trim().toLowerCase();
  if (!subdomain && form.allowApex && form.protocol === 'http' && baseDomain) return `https://${baseDomain}`; // 1.4.170
  if (!subdomain || !baseDomain) return '—';
  if (form.protocol === 'http') return `https://${subdomain}.${baseDomain}`;
  const port = String(form.publicPort || '').trim();
  return `${form.protocol}://${subdomain}.${baseDomain}${port ? `:${port}` : ''}`;
}

/** 1.3.113: shared rule – may this server/app be managed under Public Access? */
export function canUsePublicAccess(resource) {
  // 1.4.163: admin-assigned resources can be published too (canPublish comes from the backend)
  // 1.5.87: never when the cluster does not allow publishing (Public access / Pangolin off)
  if (resource?.publishingClusterEnabled === false) return false;
  return !!(resource?.canPublish || (resource?.isSelfService && !resource?.adminManaged && resource?.canManagePublicPage));
}

export default function UserPublicAccess({ resources = [], language = 'en', onResourceUpdate, initialResourceId = '', onOpenDetails }) {
  const text = PA_TEXT[language === 'de' ? 'de' : 'en'];
  const eligibleResources = useMemo(
    () => resources.filter(canUsePublicAccess),
    [resources]
  );
  const [resourceId, setResourceId] = useState(initialResourceId ? String(initialResourceId) : '');
  // Opened from a server or app: preselect it.
  useEffect(() => { if (initialResourceId) setResourceId(String(initialResourceId)); }, [initialResourceId]);
  const [publishing, setPublishing] = useState(null);
  const [publications, setPublications] = useState([]);
  const [external, setExternal] = useState([]); // 1.4.184: found in Pangolin (like the desktop app)
  const [externalError, setExternalError] = useState('');
  const [form, setForm] = useState(defaultForm());
  const [editingId, setEditingId] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const selectedResource = eligibleResources.find((resource) => String(resource.id) === String(resourceId)) || eligibleResources[0] || null;

  useEffect(() => {
  if (!eligibleResources.length) {
      setResourceId('');
      return;
    }
    if (!eligibleResources.some((resource) => String(resource.id) === String(resourceId))) {
      setResourceId(String(eligibleResources[0].id));
    }
  }, [eligibleResources, resourceId]);

  const loadSelected = async (id) => {
    if (!id) return;
    setLoading(true);
    setError('');
    try {
      const [optionsResponse, publicationsResponse] = await Promise.all([
        userApi.getPublishingOptions(id),
        userApi.getPublications(id)
      ]);
      const nextPublishing = optionsResponse.data?.publishing || null;
      const nextPublications = publicationsResponse.data?.publications || [];
      setPublishing(nextPublishing);
      setPublications(nextPublications);
      setExternal(publicationsResponse.data?.external || []);
      setExternalError(publicationsResponse.data?.externalError || '');
      setEditingId(null);
      const firstProtocol = nextPublishing?.protocols?.http?.enabled
        ? 'http'
        : nextPublishing?.protocols?.tcp?.enabled
          ? 'tcp'
          : nextPublishing?.protocols?.udp?.enabled
            ? 'udp'
            : 'http';
      setForm(defaultForm(firstProtocol, nextPublishing));
    } catch (err) {
      setPublishing(null);
      setPublications([]);
      setExternal([]);
      setExternalError('');
      setError(getErrorMessage(err, 'Public Access could not be loaded.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (selectedResource?.id) loadSelected(selectedResource.id);
  }, [selectedResource?.id]);

  const refreshResource = async () => {
    if (!selectedResource?.id || !onResourceUpdate) return;
    try {
      const response = await userApi.getResourceDetails(selectedResource.id);
      if (response.data?.resource) onResourceUpdate(response.data.resource);
    } catch (_) {
    }
  };

  const chooseProtocol = (protocol) => {
    if (editingId) return;
    if (!publishing?.protocols?.[protocol]?.enabled) return;
    setForm(defaultForm(protocol, publishing));
    setError('');
    setNotice('');
  };

  const startEdit = (publication) => {
    setEditingId(publication.id);
    setForm({
      protocol: publication.protocol || 'http',
      subdomain: publication.subdomain || '',
      targetPort: String(publication.targetPort || ''),
      publicPort: String(publication.publicPort || ''),
      targetMethod: publication.targetMethod || publishing?.defaultTargetMethod || 'http',
      healthCheck: publication.healthCheck !== false,
      domainId: publication.domainId || '',
      editBaseDomain: publication.baseDomain || '',
      apexDomainId: (publication.protocol || 'http') === 'http' && !publication.subdomain ? String(publication.domainId || '*') : '' // 1.4.170
    });
    setError('');
    setNotice('');
    window.requestAnimationFrame(() => document.querySelector('.public-access-form-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  };

  const cancelEdit = () => {
    setEditingId(null);
    setForm(defaultForm(form.protocol, publishing));
    setError('');
  };

  // 1.4.163: choose the domain when the admin enabled more than one
  const domainOptions = (() => {
    const list = Array.isArray(publishing?.domains) ? [...publishing.domains] : [];
    if (form.editBaseDomain && !list.some((item) => item.name === form.editBaseDomain)) list.push({ id: form.domainId || form.editBaseDomain, name: form.editBaseDomain });
    return list;
  })();
  const chosenDomain = domainOptions.find((item) => String(item.id) === String(form.domainId))
    || (form.editBaseDomain ? domainOptions.find((item) => item.name === form.editBaseDomain) : null)
    || domainOptions.find((item) => item.isDefault) || domainOptions[0] || null;

  const submit = async (event) => {
    event.preventDefault();
    if (!selectedResource?.id) return;
    setBusy('save');
    setError('');
    setNotice('');
    const payload = {
      protocol: form.protocol,
      subdomain: String(form.subdomain || '').trim().toLowerCase(),
      targetPort: Number(form.targetPort),
      publicPort: form.protocol === 'http' ? 443 : Number(form.publicPort),
      targetMethod: form.protocol === 'http' ? form.targetMethod : '',
      healthCheck: form.protocol !== 'udp' && form.healthCheck !== false,
      ...(chosenDomain?.id ? { domainId: String(chosenDomain.id) } : {})
    };
    try {
      if (editingId) {
        await userApi.updatePublication(selectedResource.id, editingId, payload);
        setNotice(text.updated);
      } else {
        await userApi.createPublication(selectedResource.id, payload);
        setNotice(text.added);
      }
      await loadSelected(selectedResource.id);
      await refreshResource();
    } catch (err) {
      setError(getErrorMessage(err, 'Public Access could not be saved.'));
    } finally {
      setBusy('');
    }
  };

  const removePublication = async (publication) => {
    if (!selectedResource?.id || !(await portalConfirm(text.removeConfirm, { danger: true }))) return;
    setBusy(`remove-${publication.id}`);
    setError('');
    setNotice('');
    try {
      await userApi.deletePublication(selectedResource.id, publication.id);
      setNotice(text.removed);
      await loadSelected(selectedResource.id);
      await refreshResource();
    } catch (err) {
      setError(getErrorMessage(err, 'Public Access could not be removed.'));
    } finally {
      setBusy('');
    }
  };

  // 1.4.184: take over an endpoint created directly in Pangolin
  const adopt = async (item) => {
    if (!selectedResource?.id || busy) return;
    setBusy(`adopt-${item.pangolinResourceId}`);
    setError('');
    setNotice('');
    try {
      await userApi.adoptPublication(selectedResource.id, item.pangolinResourceId);
      await loadSelected(selectedResource.id);
      setNotice(language === 'de' ? 'Zugang übernommen. Er wird jetzt hier verwaltet.' : 'Endpoint taken over. It is managed here now.');
    } catch (err) {
      setError(getErrorMessage(err, language === 'de' ? 'Der Zugang konnte nicht übernommen werden.' : 'The endpoint could not be taken over.'));
    } finally {
      setBusy('');
    }
  };

  // 1.5.156: inside a window with its own side menu the server list stands in the side menu
  const picked = useChapterPicker({ label: language === 'de' ? 'Server und Apps' : 'Servers and apps', items: eligibleResources.map((item) => ({ id: item.id, label: item.name, hint: item.appStoreApp ? text.appTag : '', status: String(item.status || '').toLowerCase() === 'running' ? 'on' : 'off' })), value: selectedResource ? String(selectedResource.id) : '', onChange: (id) => { if (id) setResourceId(String(id)); } });
  if (!eligibleResources.length) {
    return <SectionCard><EmptyState title={text.noResources} text={text.noResourcesText} /></SectionCard>;
  }

  const baseDomain = chosenDomain?.name || publishing?.baseDomain || '';
  const apexAllowed = !!editingId && form.protocol === 'http' && !!form.apexDomainId && (form.apexDomainId === '*' || String(chosenDomain?.id || '') === form.apexDomainId);
  const protocolOptions = [
    { key: 'http', label: text.website, description: text.websiteText },
    { key: 'tcp', label: text.tcp, description: text.tcpText },
    { key: 'udp', label: text.udp, description: text.udpText }
  ];
  const currentPolicy = publishing?.protocols?.[form.protocol]?.allowedPorts || '—';
  // 1.5.124: address the endpoints may point to (can be empty although an IP is shown)
  const publishIp = selectedResource?.publishIp ?? selectedResource?.primaryIp;
  const canCreate = !!publishing?.enabled && !!publishIp;

  return (
    <div className="public-access-page">
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

      <SectionCard title={text.chooseTitle} subtitle={text.chooseText} className="pa-section">
        <div className="pa-service">
          {picked ? null : <PortalSelect aria-label={text.service} value={selectedResource ? String(selectedResource.id) : ''} onChange={(event) => setResourceId(event.target.value)}>
            {eligibleResources.map((resource) => (
              <option key={resource.id} value={resource.id}>{resource.appStoreApp ? `${resource.name} · ${text.appTag}` : resource.name}</option>
            ))}
          </PortalSelect>}
          <dl className="svc-facts pa-facts">
            <div><dt>{text.cluster}</dt><dd>{selectedResource?.clusterName || '—'}</dd></div>
            <div><dt>{text.baseDomain}</dt><dd>{baseDomain || '—'}</dd></div>
            <div><dt>{text.serviceIp}</dt><dd>{selectedResource?.primaryIp || '—'}</dd></div>
          </dl>
          {selectedResource && onOpenDetails ? <button type="button" className="btn-secondary btn-small pa-open-details" onClick={() => onOpenDetails(selectedResource.id)}>{selectedResource.appStoreApp ? text.openAppDetails : text.openDetails}</button> : null}
        </div>
      </SectionCard>

      {loading ? <div className="public-access-loading">{text.loading}</div> : null}

      {!loading && publishing && !publishing.enabled ? (
        <InlineNotice tone="warning"><strong>{text.unavailable}</strong> {text.unavailableHint}</InlineNotice>
      ) : null}
      {!loading && publishing?.enabled && !publishIp ? (
        <InlineNotice tone="warning">{text.noIp}</InlineNotice>
      ) : null}

      {!loading ? (
        <SectionCard
          title={editingId ? text.editTitle : text.addTitle}
          subtitle={editingId ? text.protocolLocked : text.addText}
          className="pa-section"
        >
          <div className="pa-protocols" role="radiogroup" aria-label={text.addTitle}>
            {protocolOptions.map((option) => {
              const enabled = !!publishing?.protocols?.[option.key]?.enabled;
              const active = form.protocol === option.key;
              return (
                <button
                  type="button"
                  key={option.key}
                  role="radio"
                  aria-checked={active}
                  className={`pa-protocol ${active ? 'active' : ''}`}
                  disabled={!enabled || !!editingId}
                  onClick={() => chooseProtocol(option.key)}
                >
                  {option.key === 'http' ? <GlobeIcon size={16} /> : <LinkIcon size={16} />}
                  {option.label}
                </button>
              );
            })}
            <small className="pa-protocol-hint">{protocolOptions.find((option) => option.key === form.protocol)?.description || ''}</small>
          </div>

          <form className="pa-form" onSubmit={submit}>
            {form.protocol === 'http' && domainOptions.length > 1 ? (
              <label>
                <span>Domain</span>
                <PortalSelect value={String(chosenDomain?.id || '')} onChange={(event) => setForm((current) => ({ ...current, domainId: event.target.value }))} disabled={!canCreate}>
                  {domainOptions.map((item) => <option key={item.id} value={item.id}>{item.name}{item.isDefault ? (language === 'de' ? ' (Standard)' : ' (default)') : ''}</option>)}
                </PortalSelect>
              </label>
            ) : null}
            <label className="pa-hostname">
              <span>{text.hostname}</span>
              <div className="public-access-domain-input">
                <input
                  value={form.subdomain}
                  onChange={(event) => setForm((current) => ({ ...current, subdomain: event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') }))}
                  placeholder={apexAllowed ? (language === 'de' ? 'leer = direkt auf der Domain' : 'empty = directly on the domain') : text.hostnamePlaceholder}
                  maxLength={63}
                  required={!apexAllowed}
                  disabled={!canCreate}
                />
                <span>{apexAllowed && !form.subdomain ? '' : '.'}{baseDomain || 'domain'}</span>
              </div>
            </label>

            <label>
              <span>{text.internalPort}</span>
              <input type="number" min="1" max="65535" value={form.targetPort} onChange={(event) => setForm((current) => ({ ...current, targetPort: event.target.value }))} required disabled={!canCreate} />
              <small>{text.allowedPorts}: {form.protocol === 'http' ? currentPolicy : '1-65535'}</small>
            </label>

            {form.protocol === 'http' ? (
              <label>
                <span>{text.backendProtocol}</span>
                <PortalSelect value={form.targetMethod} onChange={(event) => setForm((current) => ({ ...current, targetMethod: event.target.value }))} disabled={!canCreate}>
                  <option value="http">HTTP</option>
                  <option value="https">HTTPS</option>
                  <option value="h2c">H2C</option>
                </PortalSelect>
                <small>HTTPS → 443</small>
              </label>
            ) : (
              <label>
                <span>{text.publicPort}</span>
                <input type="number" min="1" max="65535" value={form.publicPort} onChange={(event) => setForm((current) => ({ ...current, publicPort: event.target.value }))} required disabled={!canCreate} />
                <small>{text.allowedPorts}: {currentPolicy}</small>
              </label>
            )}

            {form.protocol !== 'udp' ? (
              <div className="cluster-toggle-card credential-ssh-toggle pa-health-toggle">
                <div><strong>{text.healthTitle}</strong><span>{text.healthText}</span></div>
                <button type="button" className={`toggle-clean ${form.healthCheck !== false ? 'active' : ''}`} onClick={() => setForm((current) => ({ ...current, healthCheck: current.healthCheck === false }))} aria-pressed={form.healthCheck !== false} aria-label={text.healthTitle} disabled={!canCreate}><span /></button>
              </div>
            ) : null}

            <div className="pa-form-footer">
              <div className="pa-preview">
                <span>{text.publicAddress}</span>
                <strong>{publicPreview({ ...form, allowApex: apexAllowed }, baseDomain)}</strong>
              </div>
              <div className="pa-form-actions">
                {editingId ? <button type="button" className="btn-secondary" onClick={cancelEdit} disabled={!!busy}>{text.cancel}</button> : null}
                <button type="submit" className="btn-primary" disabled={!canCreate || !!busy}>{busy === 'save' ? text.saving : editingId ? text.save : text.create}</button>
              </div>
            </div>
          </form>
        </SectionCard>
      ) : null}

      {!loading ? (
        <SectionCard
          title={text.activeTitle}
          subtitle={text.activeText}
          className="pa-section"
          action={<span className="public-access-count">{publications.length}</span>}
        >
          {publications.length ? (
            <div className="pa-list">
              {publications.map((publication) => (
                <article className="pa-row" key={publication.id}>
                  <div className="pa-row-icon">{publication.protocol === 'http' ? <GlobeIcon size={18} /> : <LinkIcon size={18} />}</div>
                  <div className="pa-row-main">
                    <div className="pa-row-title">
                      <strong>{protocolLabel(publication.protocol, text)}</strong>
                      <span className={`status-badge ${publication.status === 'active' ? 'status-running' : 'status-stopped'}`}>{publication.status === 'active' ? text.statusActive : text.statusError}</span>
                      {/* 1.5.25: "no health check" as a badge next to the status instead of a line under the address */}
                      {publication.protocol !== 'udp' && publication.healthCheck === false ? <span className="status-badge neutral pa-health-off">{text.healthOff}</span> : null}
                    </div>
                    {/* 1.5.153: click on the address copies it without the protocol (no copy button) */}
                    {publication.publicUrl ? <span className="upc-copy" data-copy-text={endpointText(publication.publicUrl)}>{publication.publicUrl}</span> : <span>—</span>}
                    {publication.lastError ? <small className="power-error">{publication.lastError}</small> : null}
                  </div>
                  <div className="pa-row-target">
                    <span>{text.target}</span>
                    <strong>{selectedResource?.primaryIp || '—'}:{publication.targetPort}{publication.protocol === 'http' && publication.targetMethod ? ` · ${publication.targetMethod.toUpperCase()}` : ''}</strong>
                  </div>
                  <div className="pa-row-actions">
                    {publication.protocol === 'http' && publication.publicUrl ? <a className="btn-secondary btn-small" href={publication.publicUrl} target="_blank" rel="noreferrer">{text.open}</a> : null}
                    {publishing?.enabled ? <button type="button" className="btn-secondary btn-small" onClick={() => startEdit(publication)} disabled={!!busy}>{text.edit}</button> : null}
                    <button type="button" className="btn-danger btn-small" onClick={() => removePublication(publication)} disabled={!!busy}>
                      {busy === `remove-${publication.id}` ? text.removing : text.remove}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : <p className="svc-muted">{text.noAccess} {text.noAccessText}</p>}
        </SectionCard>
      ) : null}

      {!loading && external.length ? (
        <SectionCard
          title={language === 'de' ? 'In Pangolin gefunden' : 'Found in Pangolin'}
          subtitle={language === 'de' ? 'Diese Zugänge zeigen auf die IP dieses Servers, wurden aber direkt in Pangolin angelegt. Mit „Übernehmen“ verwaltest du sie hier; Bearbeiten und Entfernen wirken dann auch in Pangolin.' : 'These endpoints point to the IP of this machine but were created directly in Pangolin. "Take over" manages them here; editing and removing then also apply in Pangolin.'}
          className="pa-section"
          action={<span className="public-access-count">{external.length}</span>}
        >
          <div className="pa-list">
            {external.map((item) => (
              <article className="pa-row" key={item.pangolinResourceId}>
                <div className="pa-row-icon">{item.protocol === 'http' ? <GlobeIcon size={18} /> : <LinkIcon size={18} />}</div>
                <div className="pa-row-main">
                  <div className="pa-row-title">
                    <strong>{protocolLabel(item.protocol, text)}</strong>
                    <span className={`status-badge ${item.enabled ? 'neutral' : 'status-stopped'}`}>{item.enabled ? 'Pangolin' : (language === 'de' ? 'Deaktiviert' : 'Disabled')}</span>
                  </div>
                  {item.publicUrl ? <span className="upc-copy" data-copy-text={endpointText(item.publicUrl)}>{item.publicUrl}</span> : <span>{item.name || '—'}</span>}
                  {Array.isArray(item.sites) && item.sites.length ? <small className="svc-muted">{item.sites.length > 1 ? (language === 'de' ? `${item.sites.length} Standorte: ` : `${item.sites.length} sites: `) : ''}{item.sites.join(', ')}</small> : null}
                </div>
                <div className="pa-row-target">
                  <span>{text.target}</span>
                  <strong>{selectedResource?.primaryIp || '—'}:{item.targetPort || '?'}{item.protocol === 'http' && item.targetMethod ? ` · ${item.targetMethod.toUpperCase()}` : ''}</strong>
                </div>
                <div className="pa-row-actions">
                  {item.protocol === 'http' && item.publicUrl ? <a className="btn-secondary btn-small" href={item.publicUrl} target="_blank" rel="noreferrer">{text.open}</a> : null}
                  {publishing?.enabled ? <button type="button" className="btn-primary btn-small" onClick={() => adopt(item)} disabled={!!busy}>{busy === `adopt-${item.pangolinResourceId}` ? (language === 'de' ? 'Übernimmt…' : 'Taking over…') : (language === 'de' ? 'Übernehmen' : 'Take over')}</button> : null}
                </div>
              </article>
            ))}
          </div>
        </SectionCard>
      ) : null}
      {!loading && externalError ? <InlineNotice tone="warning">{language === 'de' ? `Pangolin konnte nicht nach weiteren Zugängen durchsucht werden: ${externalError}` : `Pangolin could not be searched for other endpoints: ${externalError}`}</InlineNotice> : null}
    </div>
  );
}
