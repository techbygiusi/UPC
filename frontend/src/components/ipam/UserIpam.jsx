import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { userApi, getErrorMessage } from '../../services/api';
import { ActionMenu, EmptyState, InlineNotice, SectionCard } from '../UiBits';
import Modal from '../Modal';
import PortalSelect from '../PortalSelect';
import { SearchIcon, SettingsIcon, TrashIcon, CopyIcon, CheckIcon } from '../Icons';

/**
 * 1.5.67: IP addresses (IPAM). The user's own list of used IP addresses: entries by
 * hand and entries linked to machines (added automatically when a container, VM or
 * app is created with the switch on, or when a machine is chosen here).
 */
const emptyForm = { id: null, ip: '', label: '', note: '', subnetMask: '', gateway: '', resourceId: '', linked: false };

function sortIp(a, b) {
  const parts = (value) => String(value || '').split('/')[0].split('.').map((part) => Number(part));
  const left = parts(a.ip);
  const right = parts(b.ip);
  if (left.length === 4 && right.length === 4 && left.every(Number.isFinite) && right.every(Number.isFinite)) {
    for (let i = 0; i < 4; i += 1) if (left[i] !== right[i]) return left[i] - right[i];
    return 0;
  }
  if (!a.ip) return 1;
  if (!b.ip) return -1;
  return String(a.ip).localeCompare(String(b.ip));
}

export default function UserIpam({ resources = [], language = 'en' }) {
  const de = language === 'de';
  const L = (deText, enText) => (de ? deText : enText);
  const [allEntries, setEntries] = useState([]);
  // 1.5.124: only entries with an IP are listed; for machines without a detected IP the user adds it with "Add IP"
  const entries = useMemo(() => allEntries.filter((entry) => entry.ip), [allEntries]);
  const withoutIp = useMemo(() => allEntries.filter((entry) => !entry.ip && entry.link?.state === 'ready' && entry.link.resourceId), [allEntries]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [form, setForm] = useState(null);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [copied, setCopied] = useState('');

  const load = useCallback(async () => {
    try {
      const response = await userApi.getIpamEntries();
      setEntries(response.data?.entries || []);
      setError('');
    } catch (err) {
      setError(getErrorMessage(err, L('Die IP-Adressen konnten nicht geladen werden.', 'The IP addresses could not be loaded.')));
    } finally {
      setLoading(false);
    }
  }, [de]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { load(); }, [load]);
  // pending machines get their IP while they are created
  useEffect(() => {
    if (!allEntries.some((entry) => entry.link?.state === 'pending')) return undefined;
    const timer = window.setInterval(load, 10000);
    return () => window.clearInterval(timer);
  }, [allEntries, load]);

  const counts = useMemo(() => ({
    all: entries.length,
    linked: entries.filter((entry) => entry.link).length,
    manual: entries.filter((entry) => !entry.link).length
  }), [entries]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return entries
      .filter((entry) => (filter === 'linked' ? !!entry.link : filter === 'manual' ? !entry.link : true))
      .filter((entry) => !needle || [entry.ip, entry.label, entry.note, entry.gateway, entry.subnetMask, entry.link?.name, entry.link?.detail]
        .some((value) => String(value || '').toLowerCase().includes(needle)))
      .sort(sortIp);
  }, [entries, query, filter]);

  // a search for a full address that is not in the list says it is free
  const looksLikeIp = /^[0-9a-f.:]+$/i.test(query.trim()) && (query.trim().split('.').length === 4 || query.includes(':'));
  const freeHint = looksLikeIp && !entries.some((entry) => String(entry.ip || '').split('/')[0] === query.trim().toLowerCase());

  const linkedIds = new Set(entries.map((entry) => String(entry.link?.resourceId || '')).filter(Boolean));
  const missingIds = new Set(withoutIp.map((entry) => String(entry.link.resourceId)));
  // machines without a detected IP first; hidden entries stay selectable even when the server list is older
  const machines = [
    ...withoutIp.map((entry) => ({ id: entry.link.resourceId, name: entry.link.name, ip: '' })),
    ...resources.filter((item) => !linkedIds.has(String(item.id)) && !missingIds.has(String(item.id))).map((item) => ({ id: item.id, name: item.name, ip: item.primaryIp || '' }))
  ];
  const formMachine = form?.resourceId ? machines.find((item) => String(item.id) === String(form.resourceId)) : null;
  // the IP must be typed unless the machine reports one
  const ipRequired = !!form && (form.id ? !form.linkIp : !formMachine?.ip);

  const openNew = (ip = '') => { setFormError(''); setForm({ ...emptyForm, ip }); };
  const openEdit = (entry) => {
    setFormError('');
    setForm({ id: entry.id, ip: entry.link ? (entry.link.ip ? '' : entry.ip) : entry.ip, label: entry.label, note: entry.note, subnetMask: entry.subnetMask || '', gateway: entry.gateway || '', resourceId: '', linked: !!entry.link, linkIp: entry.link?.ip || '' });
  };
  const setField = (field, value) => { setForm((current) => ({ ...current, [field]: value })); setFormError(''); };

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setFormError('');
    try {
      if (form.id) {
        await userApi.updateIpamEntry(form.id, { ip: form.ip, label: form.label, note: form.note, subnetMask: form.subnetMask, gateway: form.gateway });
        setNotice(L('Eintrag gespeichert.', 'Entry saved.'));
      } else {
        await userApi.addIpamEntry({ ip: form.ip, label: form.label, note: form.note, subnetMask: form.subnetMask, gateway: form.gateway, resourceId: form.resourceId || null });
        setNotice(L('IP-Adresse eingetragen.', 'IP address added.'));
      }
      setForm(null);
      await load();
    } catch (err) {
      setFormError(getErrorMessage(err, L('Der Eintrag konnte nicht gespeichert werden.', 'The entry could not be saved.')));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    const entry = confirmDelete;
    setConfirmDelete(null);
    try {
      await userApi.deleteIpamEntry(entry.id);
      setNotice(L('Eintrag gelöscht.', 'Entry deleted.'));
      await load();
    } catch (err) {
      setError(getErrorMessage(err, L('Der Eintrag konnte nicht gelöscht werden.', 'The entry could not be deleted.')));
    }
  };

  const copy = async (value) => {
    try { await navigator.clipboard.writeText(value); setCopied(value); window.setTimeout(() => setCopied(''), 1500); } catch (_) { /* clipboard blocked */ }
  };

  const stateBadge = (link) => {
    if (!link) return <span className="status-badge neutral">{L('Von Hand', 'Manual')}</span>;
    if (link.state === 'pending') return <span className="status-badge warning">{L('Wird erstellt', 'Being created')}</span>;
    if (link.state === 'failed') return <span className="status-badge danger">{L('Fehlgeschlagen', 'Failed')}</span>;
    if (link.state === 'missing') return <span className="status-badge neutral">{L('Maschine entfernt', 'Machine removed')}</span>;
    return <span className="status-badge success">{L('Verknüpft', 'Linked')}</span>;
  };

  return (
    <div className="settings-layout-clean user-ipam">
      {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

      <SectionCard
        // 1.5.122: no card title: it repeated the page title above
        subtitle={L('Belegte IP-Adressen suchen und eintragen. Deine Server im Cluster kommen automatisch dazu, sobald ihre IP bekannt ist. Entfernst du einen, bleibt er draußen.', 'Search and note used IP addresses. Your servers in the cluster are added automatically once their IP is known. If you remove one, it stays out.')}
        className="admin-services-list-card"
        action={<button type="button" className="btn-primary" onClick={() => openNew()}>{L('IP eintragen', 'Add IP')}</button>}
      >
        {!loading && withoutIp.length ? (
          <p className="hint-text ipam-missing-hint">{withoutIp.length === 1
            ? L(`Die IP von ${withoutIp[0].link.name} konnte nicht ermittelt werden. Trage sie über „IP eintragen“ ein.`, `The IP of ${withoutIp[0].link.name} could not be detected. Enter it with "Add IP".`)
            : L(`Bei ${withoutIp.length} Servern konnte die IP nicht ermittelt werden. Trage sie über „IP eintragen“ ein.`, `The IP of ${withoutIp.length} servers could not be detected. Enter them with "Add IP".`)}</p>
        ) : null}
        <div className="app-store-toolbar app-store-admin-toolbar">
          <label className="app-store-search">
            <SearchIcon size={16} />
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={L('IP, Name oder Notiz suchen…', 'Search IP, name or note…')} />
          </label>
          <div className="app-store-categories">
            {[['all', L('Alle', 'All')], ['linked', L('Verknüpft', 'Linked')], ['manual', L('Von Hand', 'Manual')]]
              .filter(([key]) => key === 'all' || counts[key] > 0)
              .map(([key, label]) => (
                <button key={key} type="button" className={`app-store-chip ${filter === key ? 'active' : ''}`} onClick={() => setFilter(key)}>{label} <span className="admin-filter-count">{counts[key]}</span></button>
              ))}
          </div>
        </div>

        {freeHint ? (
          <div className="ipam-free-hint">
            <span><CheckIcon size={16} />{L(`${query.trim()} ist in deiner Liste noch frei.`, `${query.trim()} is not in your list yet.`)}</span>
            <button type="button" className="btn-secondary btn-small" onClick={() => openNew(query.trim())}>{L('Eintragen', 'Add')}</button>
          </div>
        ) : null}

        {loading ? <div className="page-state-clean compact-state">{L('Wird geladen…', 'Loading…')}</div> : null}
        {!loading && !entries.length ? (
          <EmptyState
            title={L('Noch keine IP-Adressen', 'No IP addresses yet')}
            text={L('Trage eine IP von Hand ein oder wähle eine Maschine. Deine Server im Cluster kommen automatisch dazu.', 'Add an IP by hand or choose a machine. Your servers in the cluster are added automatically.')}
          />
        ) : null}
        {!loading && entries.length && !visible.length && !freeHint ? <EmptyState title={L('Keine Treffer', 'No matches')} text={L('Andere Suche oder anderen Filter versuchen.', 'Try another search or filter.')} /> : null}

        {visible.length ? (
          <div className="ipam-list" role="list">
            {visible.map((entry) => (
              <article key={entry.id} className="ipam-row" role="listitem">
                <button type="button" className="ipam-ip" onClick={() => copy(entry.ip)} title={L('Kopieren', 'Copy')}>
                  <span>{entry.ip}</span>
                  {copied === entry.ip ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
                </button>
                <div className="ipam-main">
                  <strong>{entry.label || entry.link?.name || '—'}</strong>
                  <span className="ipam-meta">
                    {entry.link?.name && entry.link.name !== entry.label ? <span>{entry.link.name}</span> : null}
                    {entry.link?.detail ? <span>{entry.link.detail}</span> : null}
                    {entry.subnetMask ? <span>{L('Maske', 'Mask')} {entry.subnetMask}</span> : null}
                    {entry.gateway ? <span>Gateway {entry.gateway}</span> : null}
                    {entry.note ? <span>{entry.note}</span> : null}
                  </span>
                </div>
                <div className="ipam-state">{stateBadge(entry.link)}</div>
                <div className="ipam-actions">
                  <ActionMenu
                    label={L('Weitere Aktionen', 'More actions')}
                    items={[
                      { key: 'edit', label: L('Bearbeiten', 'Edit'), icon: <SettingsIcon size={16} />, onClick: () => openEdit(entry) },
                      { key: 'delete', label: L('Löschen', 'Delete'), icon: <TrashIcon size={16} />, onClick: () => setConfirmDelete(entry), danger: true }
                    ]}
                  />
                </div>
              </article>
            ))}
          </div>
        ) : null}
      </SectionCard>

      {form ? (
        <Modal title={form.id ? L('Eintrag bearbeiten', 'Edit entry') : L('IP eintragen', 'Add IP')} onClose={() => setForm(null)} className="task-modal ipam-modal" disableBackdropClose>
          <form className="svc-flat-form task-form" onSubmit={save}>
            {formError ? <InlineNotice tone="danger" persistent>{formError}</InlineNotice> : null}
            <div className="svc-flat-grid">
              {!form.id ? (
                <label className="span-full"><span>{L('Maschine (optional)', 'Machine (optional)')}</span>
                  <PortalSelect value={form.resourceId} onChange={(event) => setField('resourceId', event.target.value)}>
                    <option value="">{L('Keine, nur IP eintragen', 'None, only note the IP')}</option>
                    {machines.map((item) => <option key={item.id} value={item.id}>{`${item.name} · ${item.ip || L('IP nicht ermittelt', 'IP not detected')}`}</option>)}
                  </PortalSelect>
                </label>
              ) : null}
              <label><span>{L('IP-Adresse', 'IP address')}</span>
                <input value={form.ip} onChange={(event) => setField('ip', event.target.value)} placeholder={form.linkIp || formMachine?.ip || '192.168.1.20'} autoFocus={!form.resourceId} />
              </label>
              <label><span>{L('Name', 'Name')}</span>
                <input value={form.label} onChange={(event) => setField('label', event.target.value)} maxLength={80} placeholder={form.resourceId ? L('Name der Maschine', 'Name of the machine') : L('z. B. Drucker', 'e.g. Printer')} />
              </label>
              <label><span>{L('Subnetzmaske (optional)', 'Subnet mask (optional)')}</span>
                <input value={form.subnetMask} onChange={(event) => setField('subnetMask', event.target.value)} placeholder="255.255.255.0 / 24" />
              </label>
              <label><span>{L('Gateway (optional)', 'Gateway (optional)')}</span>
                <input value={form.gateway} onChange={(event) => setField('gateway', event.target.value)} placeholder="192.168.1.1" />
              </label>
              <label className="span-full"><span>{L('Notiz', 'Note')}</span>
                <input value={form.note} onChange={(event) => setField('note', event.target.value)} maxLength={500} placeholder={L('z. B. Reserviert für das NAS', 'e.g. Reserved for the NAS')} />
              </label>
            </div>
            {form.linked ? <p className="hint-text">{L('Verknüpfte Einträge nehmen die IP der Maschine. Eine IP hier gilt nur, solange die Maschine keine eigene hat.', 'Linked entries use the IP of the machine. An IP here is only used while the machine has none.')}</p> : null}
            <div className="svc-panel-actions">
              <button type="button" className="btn-secondary" onClick={() => setForm(null)}>{L('Abbrechen', 'Cancel')}</button>
              <button type="submit" className="btn-primary" disabled={saving || (ipRequired && !form.ip.trim())}>{saving ? L('Speichern…', 'Saving…') : L('Speichern', 'Save')}</button>
            </div>
          </form>
        </Modal>
      ) : null}

      {confirmDelete ? (
        <Modal title={L('Eintrag löschen', 'Delete entry')} onClose={() => setConfirmDelete(null)} className="task-delete-modal">
          <p>{L(`${confirmDelete.ip || confirmDelete.label} wird aus der Liste entfernt. Die Maschine selbst bleibt unverändert.`, `${confirmDelete.ip || confirmDelete.label} is removed from the list. The machine itself is not changed.`)}</p>
          <div className="svc-panel-actions">
            <button type="button" className="btn-secondary" onClick={() => setConfirmDelete(null)}>{L('Abbrechen', 'Cancel')}</button>
            <button type="button" className="btn-danger" onClick={remove}>{L('Löschen', 'Delete')}</button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
