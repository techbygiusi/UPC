import React, { useEffect, useMemo, useState } from 'react';
import PortalSelect from './PortalSelect';
import PangolinIcon from './PangolinIcon';
import { GlobeIcon, LinkIcon, ServerIcon, SettingsIcon, TrashIcon } from './Icons';
import { InlineNotice, SectionCard } from './UiBits';
import { adminApi } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { PANGOLIN_DEFAULTS, PANGOLIN_TEXT, RAW_PORT_POLICY, pangolinErrorText } from './PangolinSettingsPanel';
import '../styles/app-panels.css';

// 1.5.11: building blocks with one markup per look (outside the component, so fields keep
// their focus while typing). Group: a titled block of rows. Row: text left, control right.
// plain: the children are not rows (lists, notes) – the desktop look then has no <dl> around them.
function Group({ classic, title, children, plain = false, footer = null }) {
  if (classic) return <SectionCard title={title} className="pg-card"><div className={plain ? 'pg-plain' : 'pg-rows'}>{children}</div>{footer}</SectionCard>;
  return <>{title ? <h2 className="mac-section-title">{title}</h2> : null}{plain ? children : <dl className="mac-list mac-form-list">{children}</dl>}</>;
}
function Row({ classic, label, hint, children, switchRow = false, className = '' }) {
  if (classic) return <div className={`pg-row ${className}`.trim()}><span className="pg-row-text"><strong>{label}</strong>{hint ? <small>{hint}</small> : null}</span><div className="pg-row-control">{children}</div></div>;
  const rowClass = [switchRow ? 'mac-toggle-row' : '', className === 'inline' ? '' : className].filter(Boolean).join(' ');
  return <div className={rowClass || undefined}><dt>{switchRow ? <span>{label}</span> : label}{hint ? <small>{hint}</small> : null}</dt><dd className={className === 'inline' ? 'mac-inline-actions' : undefined}>{children}</dd></div>;
}
// 1.5.44: the classic save row sits inside the last card of the chapter (bottom right),
// not below the cards on the page. Falls back to the plain row when there is no card.
function withFooter(node, footer) {
  const list = React.Children.toArray(node && node.type === React.Fragment ? node.props.children : node);
  const flat = [];
  list.forEach((child) => (child && child.type === React.Fragment ? flat.push(...React.Children.toArray(child.props.children)) : flat.push(child)));
  let last = -1;
  flat.forEach((child, index) => { if (child && child.type === Group) last = index; });
  if (last < 0) return <>{flat}{footer}</>;
  return <>{flat.map((child, index) => (index === last ? React.cloneElement(child, { footer }) : child))}</>;
}
function Note({ classic, children }) {
  return <p className={classic ? 'pg-note' : 'mac-note'}>{children}</p>;
}

/**
 * 1.4.119: "Pangolin" as a desktop app (macOS look).
 * Sidebar: clusters with public access, then the chapters connection, routing,
 * protocols and publications of the selected cluster. Save bottom right.
 *
 * 1.5.11: variant "classic" for the classic look: clusters as chips, chapters as tabs (like the
 * server details), content in cards with flat rows. Same logic and data as the desktop app.
 */
export default function PangolinApp({ language = 'en', clusters = [], users = [], variant = 'desktop' }) {
  const classic = variant === 'classic';
  const de = language === 'de';
  const { user: me } = useAuth();
  // 1.5.53: "Only for me": there are no other users, so no texts or switches about users.
  const personal = me?.portalMode === 'personal';
  const baseText = PANGOLIN_TEXT[de ? 'de' : 'en'];
  // stable object: the load effect depends on it
  const text = useMemo(() => (personal ? {
    ...baseText,
    enableTitle: de ? 'Veröffentlichen aktivieren' : 'Enable publishing',
    baseDomain: de ? 'Basisdomain' : 'Base domain',
    reservedHint: de ? 'Kommagetrennt. Diese Namen werden nie vergeben.' : 'Comma separated. These names are never used.'
  } : baseText), [personal, de, baseText]);
  const L = (deText, enText) => (de ? deText : enText);
  const eligible = useMemo(() => clusters.filter((cluster) => Number(cluster.allow_publishing ?? 1) === 1), [clusters]);
  const [clusterId, setClusterId] = useState(() => (eligible[0]?.id ? String(eligible[0].id) : ''));
  useEffect(() => { if (eligible.length && !eligible.some((cluster) => String(cluster.id) === clusterId)) setClusterId(String(eligible[0].id)); }, [eligible, clusterId]);
  const cluster = eligible.find((item) => String(item.id) === clusterId) || null;
  const [section, setSection] = useState('connection');
  const [form, setForm] = useState(PANGOLIN_DEFAULTS);
  const [sites, setSites] = useState([]);
  const [domains, setDomains] = useState([]);
  const [publications, setPublications] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [result, setResult] = useState(null);
  const [confirm, setConfirm] = useState('');
  const [clusterStates, setClusterStates] = useState({}); // 1.4.168: { [clusterId]: 'on' | 'off' }
  const [copyFrom, setCopyFrom] = useState('');
  useEffect(() => {
    let active = true;
    Promise.all(eligible.map((item) => adminApi.getPangolinSettings(item.id).then((response) => [String(item.id), response.data?.settings?.enabled ? 'on' : 'off']).catch(() => [String(item.id), 'off'])))
      .then((entries) => { if (active) setClusterStates(Object.fromEntries(entries)); });
    return () => { active = false; };
  }, [eligible.map((item) => item.id).join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const copySettings = async () => {
    if (!copyFrom) return;
    setBusy('copy'); setResult(null);
    try {
      const response = await adminApi.getPangolinSettings(copyFrom);
      const source = response.data?.settings || {};
      setForm((current) => ({ ...current, ...source, clusterId: current.clusterId, clusterConfigured: current.clusterConfigured, apiKey: '', apiKeyConfigured: !!source.apiKeyConfigured, copyFromClusterId: copyFrom }));
      setResult({ success: true, message: L('Einstellungen übernommen. Prüfe die Standorte und speichere.', 'Settings copied. Check the sites and save.') });
    } catch (err) {
      setResult({ success: false, message: pangolinErrorText(err, text.settingsLoadFailed, text) });
    } finally { setBusy(''); }
  };

  useEffect(() => {
    let active = true;
    if (!clusterId) { setLoading(false); return () => { active = false; }; }
    setLoading(true); setSites([]); setDomains([]); setResult(null); setConfirm('');
    Promise.all([adminApi.getPangolinSettings(clusterId), adminApi.getPangolinPublications(clusterId)])
      .then(([settingsResponse, publicationsResponse]) => {
        if (!active) return;
        setForm({ ...PANGOLIN_DEFAULTS, ...(settingsResponse.data?.settings || {}), apiKey: '' });
        setPublications(publicationsResponse.data?.publications || []);
      })
      .catch((err) => { if (active) setResult({ success: false, message: pangolinErrorText(err, text.settingsLoadFailed, text) }); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [clusterId, text]);

  const update = (name, value) => setForm((current) => ({ ...current, [name]: value }));
  const payload = () => ({
    clusterId, apiUrl: form.apiUrl, apiKey: form.apiKey || (form.apiKeyConfigured ? '***hidden***' : ''), orgId: form.orgId, siteId: form.siteId, domainId: form.domainId,
    baseDomain: form.baseDomain, enabled: form.enabled, httpEnabled: form.httpEnabled, tcpEnabled: form.tcpEnabled, udpEnabled: form.udpEnabled,
    allowedHttpPorts: form.allowedHttpPorts, allowedTcpPorts: form.allowedTcpPorts, allowedUdpPorts: form.allowedUdpPorts, defaultTargetMethod: form.defaultTargetMethod, reservedSubdomains: form.reservedSubdomains,
    extraDomains: Array.isArray(form.extraDomains) ? form.extraDomains : [],
    sites: Array.isArray(form.sites) ? form.sites : [],
    ...(form.copyFromClusterId ? { copyFromClusterId: form.copyFromClusterId } : {})
  });
  const run = async (key, fn, fallback) => {
    setBusy(key); setResult(null);
    try { const message = await fn(); setResult({ success: true, message }); } catch (err) { setResult({ success: false, message: pangolinErrorText(err, fallback, text) }); } finally { setBusy(''); }
  };
  const discover = () => run('discover', async () => {
    const response = await adminApi.discoverPangolin(payload(), clusterId);
    const nextSites = response.data?.sites || [];
    const nextDomains = response.data?.domains || [];
    setSites(nextSites); setDomains(nextDomains);
    setForm((current) => {
      const next = { ...current };
      if (!nextSites.some((item) => String(item.id) === String(next.siteId))) next.siteId = nextSites.length === 1 ? String(nextSites[0].id) : '';
      if (!nextDomains.some((item) => String(item.id) === String(next.domainId))) next.domainId = nextDomains.length === 1 ? String(nextDomains[0].id) : '';
      const chosen = nextDomains.find((item) => String(item.id) === String(next.domainId));
      if (chosen?.name) next.baseDomain = chosen.name;
      return next;
    });
    return text.dataLoaded(nextSites.length, nextDomains.length);
  }, text.dataLoadFailed);
  const test = () => run('test', async () => { await adminApi.testPangolin(payload(), clusterId); return text.connectionSuccess; }, text.connectionFailed);
  const save = (event) => { event?.preventDefault?.(); run('save', async () => { const response = await adminApi.updatePangolinSettings(payload(), clusterId); const saved = response.data?.settings || {}; setClusterStates((states) => ({ ...states, [clusterId]: saved.enabled ? 'on' : 'off' })); setForm((current) => ({ ...current, ...saved, apiKey: '', apiKeyConfigured: saved.apiKeyConfigured ?? current.apiKeyConfigured })); return text.settingsSaved; }, text.settingsSaveFailed); };
  const remove = (publication) => run(`remove-${publication.id}`, async () => { setConfirm(''); await adminApi.deletePangolinPublication(publication.id); setPublications((items) => items.filter((item) => item.id !== publication.id)); return text.removed; }, text.removeFailed);

  const sections = [
    { key: 'connection', label: L('Verbindung', 'Connection'), tint: 'var(--term-bg)', Icon: PangolinIcon }, // 1.5.42: Pangolin logo
    { key: 'routing', label: L('Routing und Domain', 'Routing and domain'), tint: 'var(--chart-2)', Icon: GlobeIcon },
    { key: 'domains', label: L('Weitere Domains', 'More domains'), tint: 'var(--chart-3)', Icon: GlobeIcon, meta: (form.extraDomains || []).length || undefined },
    { key: 'protocols', label: L('Protokolle', 'Protocols'), tint: 'var(--chart-4)', Icon: SettingsIcon },
    { key: 'publications', label: L('Veröffentlichungen', 'Publications'), tint: 'var(--chart-5)', Icon: ServerIcon, meta: publications.length }
  ];
  const current = sections.find((item) => item.key === section) || sections[0];
  const toggle = (checked, onChange, label) => <button type="button" role="switch" aria-checked={!!checked} aria-label={label} className={`toggle-clean ${checked ? 'active' : ''}`} onClick={() => onChange(!checked)}><span /></button>;
  const inputClass = classic ? '' : 'mac-input';
  const selectClass = classic ? 'pg-select' : 'mac-select';
  const field = (label, key, { type = 'text', placeholder = '', hint = '' } = {}) => {
    const input = <input className={inputClass} type={type} value={form[key] ?? ''} onChange={(event) => update(key, event.target.value)} placeholder={placeholder} autoComplete={type === 'password' ? 'new-password' : 'off'} />;
    return classic
      ? <label key={key} className="pg-field"><span>{label}</span>{input}{hint ? <small>{hint}</small> : null}</label>
      : <div key={key}><dt>{label}{hint ? <small>{hint}</small> : null}</dt><dd>{input}</dd></div>;
  };

  if (!eligible.length) {
    if (classic) {
      return <SectionCard title="Pangolin"><p className="pg-note">{clusters.length ? text.noEligibleClusters : L('Zuerst einen Proxmox-Cluster anlegen.', 'Add a Proxmox cluster first.')}</p></SectionCard>;
    }
    return (
      <div className="mac-app mac-app-single">
        <div className="mac-empty">
          <span className="mac-empty-icon"><LinkIcon size={26} /></span>
          <strong>Pangolin</strong>
          <span>{clusters.length ? text.noEligibleClusters : L('Zuerst einen Proxmox-Cluster anlegen.', 'Add a Proxmox cluster first.')}</span>
        </div>
      </div>
    );
  }

  let body;
  if (loading) body = <Note classic={classic}>{text.loadSettings}</Note>;
  else if (section === 'connection') {
    body = (
      <>
        {!form.clusterConfigured ? <InlineNotice tone="info">{L(`Dieser Cluster nutzt noch die bisherigen gemeinsamen Werte. Einmal speichern, um eine eigene Konfiguration für ${cluster?.name || 'diesen Cluster'} anzulegen.`, `This cluster still uses the previous shared values. Save once to create its own configuration for ${cluster?.name || 'this cluster'}.`)}</InlineNotice> : null}
        <Group classic={classic} title={classic ? L('Veröffentlichen', 'Publishing') : ''}>
          <Row classic={classic} switchRow label={text.enableTitle} hint={personal ? L('Du kannst dann in der Benutzersicht Webseiten und Ports veröffentlichen.', 'You can then publish websites and ports in the user view.') : L('Benutzer können dann Webseiten und Ports veröffentlichen.', 'Users can then publish websites and ports.')}>{toggle(form.enabled, (value) => update('enabled', value), text.enableTitle)}</Row>
          {eligible.length > 1 ? (
            <Row classic={classic} className="inline" label={L('Von anderem Cluster übernehmen', 'Copy from another cluster')} hint={L('Gleiche Pangolin-Instanz? Verbindung, Domains und Standorte übernehmen, danach Standorte für diesen Cluster anpassen.', 'Same Pangolin instance? Copy connection, domains and sites, then adjust the sites for this cluster.')}>
              <PortalSelect className={selectClass} value={copyFrom} onChange={(event) => setCopyFrom(event.target.value)}>
                <option value="">{L('Cluster wählen', 'Choose cluster')}</option>
                {eligible.filter((item) => String(item.id) !== clusterId).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </PortalSelect>
              <button type="button" className="btn-secondary" disabled={!copyFrom || !!busy} onClick={copySettings}>{busy === 'copy' ? L('Lädt…', 'Loading…') : L('Übernehmen', 'Copy')}</button>
            </Row>
          ) : null}
        </Group>
        <Group classic={classic} title={L('Integrations-API', 'Integration API')}>
          {field('URL', 'apiUrl', { type: 'url', placeholder: 'https://pangolin-api.example.com/v1' })}
          {field(text.apiKey, 'apiKey', { type: 'password', placeholder: form.apiKeyConfigured ? text.apiKeyStored : text.apiKeyEnter })}
          {field(text.orgId, 'orgId', { placeholder: 'org-id' })}
          <Row classic={classic} label={text.discovery} hint={L('Lädt Standorte und Domains mit diesen Zugangsdaten.', 'Loads sites and domains with these credentials.')}>
            <button type="button" className="btn-secondary" onClick={discover} disabled={!!busy}>{busy === 'discover' ? text.discovering : text.discover}</button>
          </Row>
        </Group>
      </>
    );
  } else if (section === 'routing') {
    body = (
      <>
        {!sites.length && !domains.length ? <Note classic={classic}>{L('Tipp: Unter Verbindung „Aus Pangolin laden“ wählen, dann stehen Standorte und Domains hier als Liste.', 'Tip: choose "Load from Pangolin" under Connection, then sites and domains appear here as lists.')}</Note> : null}
        <Group classic={classic} title={classic ? L('Routing und Domain', 'Routing and domain') : ''}>
          {!sites.length && !(form.sites || []).length ? (
            <Row classic={classic} label={text.site} hint={L('Für mehrere Standorte zuerst „Aus Pangolin laden“.', 'For several sites, use "Load from Pangolin" first.')}>
              <input className={classic ? 'pg-input-short' : 'mac-input mac-input-short'} type="number" min="1" value={form.siteId} onChange={(event) => update('siteId', event.target.value)} placeholder="Site ID" />
            </Row>
          ) : null}
          <Row classic={classic} label={text.domain}>
            {domains.length ? (
              <PortalSelect className={selectClass} value={form.domainId} onChange={(event) => { const domain = domains.find((item) => String(item.id) === String(event.target.value)); setForm((currentForm) => ({ ...currentForm, domainId: event.target.value, baseDomain: domain?.name || currentForm.baseDomain })); }}>
                <option value="">{text.domainSelect}</option>
                {domains.map((domain) => <option key={domain.id} value={domain.id}>{domain.name}</option>)}
              </PortalSelect>
            ) : <input className={classic ? 'pg-input' : 'mac-input'} value={form.domainId} onChange={(event) => update('domainId', event.target.value)} placeholder="Domain ID" />}
          </Row>
          {field(text.baseDomain, 'baseDomain', { placeholder: 'apps.example.com' })}
          <Row classic={classic} label={text.backendProtocol}>
            <PortalSelect className={selectClass} value={form.defaultTargetMethod} onChange={(event) => update('defaultTargetMethod', event.target.value)}>
              <option value="http">HTTP</option><option value="https">HTTPS</option><option value="h2c">h2c</option>
            </PortalSelect>
          </Row>
          {field(text.reserved, 'reservedSubdomains', { placeholder: 'www,api,admin,portal', hint: text.reservedHint })}
        </Group>
        {sites.length || (form.sites || []).length ? (() => {
          // 1.4.166: several sites (Standorte). "Use" = recognise existing endpoints there,
          // "Self service" = new endpoints get a target on this site.
          const chosen = Array.isArray(form.sites) && form.sites.length ? form.sites : (form.siteId ? [{ id: String(form.siteId), name: (sites.find((x) => String(x.id) === String(form.siteId)) || {}).name || '', selfService: true }] : []);
          const all = [...sites.map((x) => ({ id: String(x.id), name: x.name })), ...chosen.filter((c) => !sites.some((x) => String(x.id) === c.id))];
          const setSites = (next) => setForm((currentForm) => ({ ...currentForm, sites: next, siteId: (next.find((x) => x.selfService) || next[0] || {}).id || currentForm.siteId }));
          const entry = (id) => chosen.find((x) => x.id === String(id));
          return (
            <Group classic={classic} plain title={L('Standorte', 'Sites')}>
              <Note classic={classic}>{L('Verwendete Standorte gehören zu diesem Cluster: Zugänge, deren Ziel dort auf die IP eines Servers zeigt, werden erkannt. Bei „Self Service“ bekommen neue Zugänge auf diesem Standort ein Ziel, bei mehreren also mehrere gleiche Ziele.', 'Used sites belong to this cluster: endpoints whose target there points to the IP of a server are recognised. With "Self service" new endpoints get a target on this site, so several sites mean several identical targets.')}</Note>
              <div className={classic ? 'pg-site-list' : 'mac-list mac-site-list'}>
                {all.map((site) => {
                  const current = entry(site.id);
                  return (
                    <div key={site.id} className={classic ? 'pg-site-row' : 'mac-site-row'}>
                      <span className={classic ? 'pg-row-text' : 'mac-site-name'}>{classic ? <strong>{site.name || `Site ${site.id}`}</strong> : <b>{site.name || `Site ${site.id}`}</b>}<small>ID {site.id}</small></span>
                      <label className={classic ? 'pg-site-toggle' : 'mac-site-toggle'}><span>{L('Verwenden', 'Use')}</span>{toggle(!!current, (on) => setSites(on ? [...chosen, { id: site.id, name: site.name || '', selfService: true }] : chosen.filter((x) => x.id !== site.id)), L('Verwenden', 'Use'))}</label>
                      <label className={`${classic ? 'pg-site-toggle' : 'mac-site-toggle'} ${current ? '' : 'is-off'}`}><span>Self Service</span>{toggle(!!current?.selfService, (on) => current && setSites(chosen.map((x) => (x.id === site.id ? { ...x, selfService: on } : x))), 'Self Service')}</label>
                    </div>
                  );
                })}
              </div>
              {chosen.length && !chosen.some((x) => x.selfService) ? <InlineNotice tone="warning" persistent>{L('Kein Standort mit Self Service: neue Zugänge werden auf dem ersten verwendeten Standort angelegt.', 'No site with self service: new endpoints are created on the first used site.')}</InlineNotice> : null}
            </Group>
          );
        })() : null}
      </>
    );
  } else if (section === 'domains') {
    // 1.4.163: more than one domain; the main domain stays the default for everyone.
    const extra = Array.isArray(form.extraDomains) ? form.extraDomains : [];
    const known = [...domains.filter((item) => String(item.id) !== String(form.domainId)), ...extra.filter((item) => !domains.some((d) => String(d.id) === String(item.id)))];
    const setExtra = (next) => update('extraDomains', next);
    const entry = (id) => extra.find((item) => String(item.id) === String(id));
    const toggleDomain = (domain) => (entry(domain.id) ? setExtra(extra.filter((item) => String(item.id) !== String(domain.id))) : setExtra([...extra, { id: String(domain.id), name: domain.name, users: [] }]));
    const setUsers = (id, list) => setExtra(extra.map((item) => (String(item.id) === String(id) ? { ...item, users: list } : item)));
    const people = users.filter((user) => user.role !== 'admin');
    body = (
      <>
        <Note classic={classic}>{personal ? L('Die Haupt-Domain unter „Routing und Domain“ ist der Standard. Hier schaltest du weitere Domains aus Pangolin frei, die du beim Anlegen eines Zugangs auswählen kannst.', 'The main domain under "Routing and domain" is the default. Here you enable more domains from Pangolin that you can choose when you create an endpoint.') : L('Die Haupt-Domain unter „Routing und Domain“ steht allen Benutzern zur Verfügung. Hier schaltest du weitere Domains aus Pangolin frei, die Benutzer beim Anlegen eines Zugangs auswählen können, auf Wunsch nur für bestimmte Benutzer.', 'The main domain under "Routing and domain" is available to all users. Here you enable more domains from Pangolin that users can choose when they create an endpoint, optionally only for selected users.')}</Note>
        <Group classic={classic} title={classic ? L('Domains', 'Domains') : ''}>
          <Row classic={classic} label={L('Haupt-Domain', 'Main domain')} hint={personal ? L('Standard', 'Default') : L('Standard, für alle Benutzer', 'Default, for all users')}>
            <span className={classic ? 'pg-pill' : 'mac-pill done'}>{form.baseDomain || '—'}</span>
          </Row>
          <Row classic={classic} label={L('Domains aus Pangolin', 'Domains from Pangolin')} hint={domains.length ? L(`${domains.length} gefunden`, `${domains.length} found`) : L('Noch nicht geladen', 'Not loaded yet')}>
            <button type="button" className="btn-secondary" disabled={!!busy} onClick={discover}>{busy === 'discover' ? L('Lädt…', 'Loading…') : L('Aus Pangolin laden', 'Load from Pangolin')}</button>
          </Row>
          {classic && !known.length ? <Note classic={classic}>{L('Lade die Domains aus Pangolin, um weitere freizuschalten. Es werden alle Domains der Organisation außer der Haupt-Domain angezeigt.', 'Load the domains from Pangolin to enable more. All domains of the organisation except the main domain are listed.')}</Note> : null}
        </Group>
        {known.length ? known.map((domain) => {
          const active = entry(domain.id);
          const everyone = active && !active.users.length;
          return (
            <Group classic={classic} key={domain.id} title={domain.name}>
              <Row classic={classic} switchRow label={L('Freigeben', 'Enable')} hint={personal ? L('Für neue Zugänge wählbar.', 'Can be chosen for new endpoints.') : L('Benutzer können diese Domain für neue Zugänge wählen.', 'Users can choose this domain for new endpoints.')}>{toggle(!!active, () => toggleDomain(domain), domain.name)}</Row>
              {active && !personal ? (
                <Row classic={classic} switchRow label={L('Alle Benutzer', 'All users')} hint={everyone ? L('Jeder Benutzer darf die Domain nutzen.', 'Every user may use the domain.') : L(`Nur ${active.users.length} ausgewählte Benutzer.`, `Only ${active.users.length} selected users.`)}>{toggle(everyone, (value) => setUsers(domain.id, value ? [] : (people[0] ? [people[0].id] : [])), L('Alle Benutzer', 'All users'))}</Row>
              ) : null}
              {active && !everyone && !personal ? people.map((user) => {
                const on = active.users.includes(Number(user.id));
                return (
                  <Row classic={classic} key={user.id} switchRow className={classic ? 'pg-sub' : 'mac-domain-user'} label={user.name || L('Ohne Namen', 'No name')}>{toggle(on, () => setUsers(domain.id, on ? active.users.filter((id) => id !== Number(user.id)) : [...active.users, Number(user.id)]), user.name || 'user')}</Row>
                );
              }) : null}
            </Group>
          );
        }) : (classic ? null : <Note classic={classic}>{L('Lade die Domains aus Pangolin, um weitere freizuschalten. Es werden alle Domains der Organisation außer der Haupt-Domain angezeigt.', 'Load the domains from Pangolin to enable more. All domains of the organisation except the main domain are listed.')}</Note>)}
      </>
    );
  } else if (section === 'protocols') {
    body = (
      <>
        {[['http', text.httpTitle, text.httpDescription, 'httpEnabled', 'allowedHttpPorts', '80,443,3000-9999'], ['tcp', text.tcpTitle, text.tcpDescription, 'tcpEnabled', 'allowedTcpPorts', RAW_PORT_POLICY], ['udp', text.udpTitle, text.udpDescription, 'udpEnabled', 'allowedUdpPorts', RAW_PORT_POLICY]].map(([key, title, description, enabledKey, portsKey, placeholder]) => (
          <Group classic={classic} key={key} title={title}>
            <Row classic={classic} switchRow label={L('Erlaubt', 'Allowed')} hint={description}>{toggle(form[enabledKey], (value) => update(enabledKey, value), title)}</Row>
            {form[enabledKey] ? field(text.allowedPorts, portsKey, { placeholder }) : null}
          </Group>
        ))}
      </>
    );
  } else if (classic) {
    // 1.5.11: publications in the classic look – a flat list in a card, delete asks inline.
    body = (
      <SectionCard title={L('Veröffentlichungen', 'Publications')} subtitle={publications.length ? L(`${publications.length} Zugänge auf diesem Cluster`, `${publications.length} endpoints on this cluster`) : ''} className="pg-card">
        {publications.length ? (
          <div className="pg-pub-list">
            {publications.map((publication) => {
              const web = String(publication.protocol || '').toLowerCase() === 'http';
              const asking = confirm === String(publication.id);
              return (
                <div key={publication.id} className={`pg-pub-row ${asking ? 'asking' : ''}`}>
                  <span className={`pg-pub-badge ${web ? 'web' : ''}`}>{web ? <GlobeIcon size={16} /> : <LinkIcon size={16} />}</span>
                  <span className="pg-row-text">
                    {publication.publicUrl?.startsWith('http') ? <a href={publication.publicUrl} target="_blank" rel="noreferrer">{publication.publicUrl.replace(/^https?:\/\//, '')}</a> : <strong>{String(publication.publicUrl || '').replace(/^[a-z]+:\/\//i, '') || `Port ${publication.publicPort}`}</strong>}
                    <small>{[publication.resourceName, publication.userEmail, `Port ${publication.targetPort}${publication.targetMethod ? ` ${publication.targetMethod.toUpperCase()}` : ''}`].filter(Boolean).join(' · ')}</small>
                    {publication.lastError ? <small className="pg-error">{publication.lastError}</small> : null}
                  </span>
                  <span className={`status-badge ${publication.status === 'active' ? 'success' : 'danger'}`}>{publication.status === 'active' ? L('Aktiv', 'Active') : L('Fehler', 'Error')}</span>
                  <button type="button" className="btn-secondary pg-icon-btn" title={text.remove} aria-label={text.remove} disabled={!!busy} onClick={() => setConfirm(asking ? '' : String(publication.id))}><TrashIcon size={15} /></button>
                  {asking ? (
                    <div className="pg-pub-confirm">
                      <span>{text.removeConfirm(publication.resourceName)}</span>
                      <button type="button" className="btn-secondary" onClick={() => setConfirm('')}>{L('Abbrechen', 'Cancel')}</button>
                      <button type="button" className="btn-danger" onClick={() => remove(publication)}>{busy === `remove-${publication.id}` ? text.removing : text.remove}</button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : <p className="pg-note">{text.noPublications}</p>}
      </SectionCard>
    );
  } else {
    body = publications.length ? (
      <div className="mac-list mac-pa-list">
        {publications.map((publication) => {
          const web = String(publication.protocol || '').toLowerCase() === 'http';
          const asking = confirm === String(publication.id);
          return (
            <div key={publication.id} className={`mac-pa-row ${asking ? 'asking' : ''}`}>
              <span className={`mac-pa-badge ${web ? 'web' : ''}`}>{web ? <GlobeIcon size={16} /> : <LinkIcon size={16} />}</span>
              <span className="mac-pa-main">
                {publication.publicUrl?.startsWith('http') ? <a href={publication.publicUrl} target="_blank" rel="noreferrer">{publication.publicUrl.replace(/^https?:\/\//, '')}</a> : <b>{String(publication.publicUrl || '').replace(/^[a-z]+:\/\//i, '') || `Port ${publication.publicPort}`}</b>}
                <small>{[publication.resourceName, publication.userEmail, `Port ${publication.targetPort}${publication.targetMethod ? ` ${publication.targetMethod.toUpperCase()}` : ''}`].filter(Boolean).join(' · ')}</small>
                {publication.lastError ? <small className="mac-pa-error">{publication.lastError}</small> : null}
              </span>
              <span className={`mac-pill ${publication.status === 'active' ? 'done' : 'failed'}`}>{publication.status === 'active' ? L('Aktiv', 'Active') : L('Fehler', 'Error')}</span>
              <span className="mac-pa-actions"><button type="button" className="mac-tool icon danger" title={text.remove} aria-label={text.remove} disabled={!!busy} onClick={() => setConfirm(asking ? '' : String(publication.id))}><TrashIcon size={15} /></button></span>
              {asking ? (
                <div className="mac-pa-confirm">
                  <span>{text.removeConfirm(publication.resourceName)}</span>
                  <button type="button" className="btn-secondary" onClick={() => setConfirm('')}>{L('Abbrechen', 'Cancel')}</button>
                  <button type="button" className="btn-danger" onClick={() => remove(publication)}>{busy === `remove-${publication.id}` ? text.removing : text.remove}</button>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    ) : <div className="mac-list mac-log-rows"><div className="mac-log-empty">{text.noPublications}</div></div>;
  }

  if (classic) {
    return (
      <div className="pangolin-classic">
        {eligible.length > 1 ? (
          <div className="app-store-categories pg-clusters" role="tablist" aria-label="Cluster">
            {eligible.map((item) => {
              const state = clusterStates[String(item.id)];
              return (
                <button key={item.id} type="button" role="tab" aria-selected={String(item.id) === clusterId} className={`app-store-chip ${String(item.id) === clusterId ? 'active' : ''}`} onClick={() => setClusterId(String(item.id))}>
                  <i className={`pg-dot ${state === 'on' ? 'on' : ''}`} aria-hidden="true" />{item.name}
                  <span className="admin-filter-count">{state === 'on' ? L('aktiv', 'on') : state === 'off' ? L('aus', 'off') : '…'}</span>
                </button>
              );
            })}
          </div>
        ) : null}
        <div className="pg-status">
          <span className={`status-badge ${form.enabled ? 'success' : 'neutral'}`}>{form.enabled ? text.active : text.inactive}</span>
          <span>{cluster?.name}</span>
          {form.baseDomain ? <span>{form.baseDomain}</span> : null}
        </div>
        <nav className="svc-tabs pg-tabs" role="tablist" aria-label="Pangolin">
          {sections.map((item) => (
            <button key={item.key} type="button" role="tab" aria-selected={section === item.key} className={`svc-tab ${section === item.key ? 'active' : ''}`} onClick={() => { setSection(item.key); setConfirm(''); }}>
              {item.label}{item.meta !== undefined ? <span className="pg-tab-count">{item.meta}</span> : null}
            </button>
          ))}
        </nav>
        {result ? <InlineNotice tone={result.success ? 'success' : 'danger'} persistent={!result.success}>{result.message}</InlineNotice> : null}
        <form className="pg-form" onSubmit={save}>
          {section !== 'publications' ? withFooter(body, (
            <div className="form-actions pg-actions">
              <button type="button" className="btn-secondary" onClick={test} disabled={!!busy || loading}>{busy === 'test' ? text.testing : text.test}</button>
              <button type="submit" className="btn-primary" disabled={!!busy || loading}>{busy === 'save' ? text.saving : L('Speichern', 'Save')}</button>
            </div>
          )) : body}
        </form>
      </div>
    );
  }

  return (
    <div className="mac-app">
      <aside className="mac-sidebar">
        <nav className="mac-sidebar-list" aria-label="Pangolin">
          {eligible.length > 1 ? (
            // 1.4.168: every cluster has its own Pangolin settings; the list shows which ones are active
            <div className="mac-group">
              <span className="mac-group-label">Cluster</span>
              {eligible.map((item) => {
                const state = clusterStates[String(item.id)];
                return (
                  <button key={item.id} type="button" className={`mac-item ${String(item.id) === clusterId ? 'active' : ''}`} onClick={() => setClusterId(String(item.id))}>
                    <span className="mac-settings-icon" style={{ '--tint': 'var(--chart-6)' }}><ServerIcon size={14} /></span>
                    <span className="mac-item-name">{item.name}<small>{state === 'on' ? L('Public Access aktiv', 'Public Access on') : state === 'off' ? L('Nicht aktiv', 'Not active') : '…'}</small></span>
                    <i className={`mac-dot ${state === 'on' ? 'on' : ''}`} aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          ) : null}
          <div className="mac-group">
            <span className="mac-group-label">{cluster?.name || 'Pangolin'}</span>
            {sections.map((item) => (
              <button key={item.key} type="button" className={`mac-item ${section === item.key ? 'active' : ''}`} onClick={() => { setSection(item.key); setConfirm(''); }}>
                <span className="mac-settings-icon" style={{ '--tint': item.tint }}><item.Icon size={14} /></span>
                <span className="mac-item-name">{item.label}</span>
                {item.meta !== undefined ? <small className="mac-item-meta">{item.meta}</small> : null}
              </button>
            ))}
          </div>
        </nav>
      </aside>
      <main className="mac-main">
        <form className="mac-form" onSubmit={save}>
          <div className="mac-form-scroll">
            <header className="mac-form-head">
              <span className="mac-form-icon" style={{ background: current.tint }}><current.Icon size={22} /></span>
              <div>
                <h1>{current.label}</h1>
                <p><span className={`mac-pill ${form.enabled ? 'done' : 'muted'}`}>{form.enabled ? text.active : text.inactive}</span><span>{cluster?.name}</span>{form.baseDomain ? <span>{form.baseDomain}</span> : null}</p>
              </div>
            </header>
            {result ? <InlineNotice tone={result.success ? 'success' : 'danger'} persistent={!result.success}>{result.message}</InlineNotice> : null}
            {body}
          </div>
          {section !== 'publications' ? (
            <footer className="mac-form-foot">
              <div className="mac-form-foot-msg" />
              <button type="button" className="btn-secondary" onClick={test} disabled={!!busy || loading}>{busy === 'test' ? text.testing : text.test}</button>
              <button type="submit" className="btn-primary" disabled={!!busy || loading}>{busy === 'save' ? text.saving : L('Speichern', 'Save')}</button>
            </footer>
          ) : null}
        </form>
      </main>
    </div>
  );
}
