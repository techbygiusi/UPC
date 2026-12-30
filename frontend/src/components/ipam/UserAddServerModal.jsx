import React, { useEffect, useMemo, useState } from 'react';
import Modal from '../Modal';
import PortalSelect from '../PortalSelect';
import { InlineNotice } from '../UiBits';
import { adminApi, userApi, getErrorMessage } from '../../services/api';
import { useAuth } from '../../context/AuthContext';
import IpamAutoToggle, { readIpamAuto } from './IpamAutoToggle';
import { ExternalServerFields, ExternalServerHint, emptyExternalForm, externalPayload, notifyExternalChanged } from '../external/ExternalServers';
import { sortClusters } from '../../utils/clusterOrder'; // 1.5.161

/**
 * 1.5.67: "Add server" in the mode Only for me. Adds a container or VM that already
 * runs in Proxmox to the own server list, like "Add server" in the admin area,
 * without creating a new one. Only containers and VMs that are not in the portal yet are offered.
 * 1.5.158: "No cluster" adds a server outside the clusters that answers over SSH.
 */
export default function UserAddServerModal({ language = 'en', ipamEnabled = true, onClose, onAdded }) {
  const de = language === 'de';
  const L = (deText, enText) => (de ? deText : enText);
  const { user } = useAuth();
  const [clusters, setClusters] = useState([]);
  const [clusterId, setClusterId] = useState('');
  const [guests, setGuests] = useState([]);
  const [taken, setTaken] = useState(new Set());
  const [vmid, setVmid] = useState('');
  const [name, setName] = useState('');
  const [manualIp, setManualIp] = useState('');
  const [ipamAuto, setIpamAuto] = useState(readIpamAuto());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [externalForm, setExternalForm] = useState(() => emptyExternalForm());
  const isExternal = clusterId === 'external';

  useEffect(() => {
    let active = true;
    Promise.all([adminApi.getClusters(), adminApi.getResources()])
      .then(([clusterResponse, resourceResponse]) => {
        if (!active) return;
        const list = sortClusters(clusterResponse.data?.clusters || clusterResponse.data || []); // 1.5.161: alphabetical
        setClusters(list);
        setClusterId((current) => current || String(list[0]?.id || 'external'));
        const rows = resourceResponse.data?.resources || resourceResponse.data || [];
        setTaken(new Set(rows.map((row) => `${row.clusterId || row.cluster_id}:${row.containerId || row.container_id}`)));
      })
      .catch((err) => active && setError(getErrorMessage(err, L('Die Cluster konnten nicht geladen werden.', 'The clusters could not be loaded.'))))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!clusterId || clusterId === 'external') return undefined;
    let active = true;
    setGuests([]);
    setVmid('');
    adminApi.getClusterContainers(clusterId)
      .then((response) => { if (active) setGuests(response.data?.containers || []); })
      .catch((err) => active && setError(getErrorMessage(err, L('Die Server im Cluster konnten nicht geladen werden.', 'The servers of the cluster could not be loaded.'))));
    return () => { active = false; };
  }, [clusterId]); // eslint-disable-line react-hooks/exhaustive-deps

  const free = useMemo(() => guests.filter((guest) => !taken.has(`${clusterId}:${guest.vmid}`)), [guests, taken, clusterId]);
  const chosen = free.find((guest) => String(guest.vmid) === String(vmid));

  const pick = (value) => {
    setVmid(value);
    const guest = free.find((item) => String(item.vmid) === String(value));
    setName(guest?.name || '');
    setError('');
  };

  const submit = async (event) => {
    event.preventDefault();
    if (isExternal) {
      setSaving(true);
      setError('');
      try {
        const response = await adminApi.createExternalServer(externalPayload(externalForm));
        notifyExternalChanged();
        onAdded?.(response.data?.server);
      } catch (err) {
        setError(getErrorMessage(err, L('Der Server konnte nicht hinzugefügt werden.', 'The server could not be added.')));
      } finally {
        setSaving(false);
      }
      return;
    }
    if (!chosen) { setError(L('Bitte einen Server wählen.', 'Please choose a server.')); return; }
    setSaving(true);
    setError('');
    try {
      const response = await adminApi.createResource({
        name: name.trim() || chosen.name || `VMID ${chosen.vmid}`,
        containerId: String(chosen.vmid),
        clusterId: Number(clusterId),
        userId: user?.id,
        manualIp: manualIp.trim(),
        sshPort: 22
      });
      const created = response.data?.resource;
      if (ipamEnabled && ipamAuto && created?.id) {
        await userApi.addIpamEntry({ resourceId: created.id, ip: manualIp.trim() }).catch(() => null);
      }
      onAdded?.(created);
    } catch (err) {
      setError(getErrorMessage(err, L('Der Server konnte nicht hinzugefügt werden.', 'The server could not be added.')));
    } finally {
      setSaving(false);
    }
  };

  const kind = (guest) => (guest.type === 'qemu' ? 'VM' : L('Container', 'Container'));

  return (
    <Modal title={L('Server hinzufügen', 'Add server')} onClose={onClose} className="task-modal add-server-modal" disableBackdropClose>
      <form className="svc-flat-form task-form" onSubmit={submit}>
        {isExternal ? <ExternalServerHint language={language} /> : <p className="hint-text">{L('Nimm einen Container oder eine VM, die schon in Proxmox läuft, in deine Serverliste auf. Es wird nichts neu erstellt.', 'Add a container or VM that already runs in Proxmox to your server list. Nothing is created.')}</p>}
        {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
        {loading ? <div className="page-state-clean compact-state">{L('Wird geladen…', 'Loading…')}</div> : (
          <div className="svc-flat-grid">
            <label className="span-full"><span>{L('Cluster', 'Cluster')}</span>
              <PortalSelect value={clusterId} onChange={(event) => { setClusterId(event.target.value); setError(''); }}>
                {clusters.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                <option value="external">{L('Kein Cluster (Server per SSH)', 'No cluster (server over SSH)')}</option>
              </PortalSelect>
            </label>
            {isExternal ? <ExternalServerFields form={externalForm} setForm={setExternalForm} language={language} /> : <>
            <label className="span-full"><span>{L('Server in Proxmox', 'Server in Proxmox')}</span>
              <PortalSelect value={vmid} onChange={(event) => pick(event.target.value)}>
                <option value="">{free.length ? L('Bitte wählen', 'Please choose') : L('Alle Server sind schon im Portal', 'All servers are already in the portal')}</option>
                {free.map((guest) => <option key={guest.vmid} value={guest.vmid}>{`${guest.name || 'VMID ' + guest.vmid} · ${kind(guest)} ${guest.vmid} · ${guest.node}`}</option>)}
              </PortalSelect>
            </label>
            <label><span>{L('Name', 'Name')}</span>
              <input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} placeholder={chosen?.name || ''} />
            </label>
            <label><span>{L('Server-IP (optional)', 'Server IP (optional)')}</span>
              <input value={manualIp} onChange={(event) => setManualIp(event.target.value)} placeholder="192.168.1.20" />
            </label>
            </>}
          </div>
        )}
        {ipamEnabled && !isExternal ? <section className="task-form-section task-form-options"><IpamAutoToggle value={ipamAuto} onChange={setIpamAuto} language={language} /></section> : null}
        <div className="svc-panel-actions">
          <button type="button" className="btn-secondary" onClick={onClose}>{L('Abbrechen', 'Cancel')}</button>
          <button type="submit" className="btn-primary" disabled={saving || (isExternal ? !externalForm.host.trim() : !chosen)}>{saving ? L('Wird hinzugefügt…', 'Adding…') : L('Hinzufügen', 'Add')}</button>
        </div>
      </form>
    </Modal>
  );
}
