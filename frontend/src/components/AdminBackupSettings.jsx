import React, { useEffect, useMemo, useState } from 'react';
import { adminApi, getErrorMessage } from '../services/api';
import { EmptyState, InlineNotice, SectionCard } from './UiBits';
import PortalSelect from './PortalSelect';
import { useFloatingSave, shakeFloatingSave } from './FloatingSave';
import { defaultClusterId, sortClusters } from '../utils/clusterOrder'; // 1.5.161

const defaultForm = {
  backupStorage: '',
  maxBackups: 3,
  maxSnapshots: 3,
  backupRetentionDays: 30,
  snapshotRetentionDays: 14,
  allowedSchedules: ['daily', 'weekly']
};

function ScheduleChoice({ value, checked, onChange }) {
  const labels = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' };
  return (
    <button type="button" className={`backup-schedule-choice ${checked ? 'active' : ''}`} onClick={() => onChange(value, !checked)} aria-pressed={checked}>
      <span className={`toggle-clean ${checked ? 'active' : ''}`} aria-hidden="true"><span /></span>
      <strong>{labels[value]}</strong>
    </button>
  );
}

export default function AdminBackupSettings({ personal = false }) {
  const [clusters, setClusters] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [form, setForm] = useState(defaultForm);
  const [storages, setStorages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const selected = useMemo(() => clusters.find((item) => String(item.clusterId) === String(selectedId)) || null, [clusters, selectedId]);

  const applyCluster = (cluster) => {
    setForm({
      backupStorage: cluster?.backupStorage || '',
      maxBackups: cluster?.maxBackups ?? 3,
      maxSnapshots: cluster?.maxSnapshots ?? 3,
      backupRetentionDays: cluster?.backupRetentionDays ?? 30,
      snapshotRetentionDays: cluster?.snapshotRetentionDays ?? 14,
      allowedSchedules: Array.isArray(cluster?.allowedSchedules) && cluster.allowedSchedules.length ? cluster.allowedSchedules : ['daily', 'weekly']
    });
  };

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const response = await adminApi.getBackupSettings();
      // 1.5.161: alphabetical, preselected is the first cluster with a backup storage
      const items = sortClusters(response.data?.clusters || []);
      setClusters(items);
      const nextId = items.some((item) => String(item.clusterId) === String(selectedId)) ? selectedId : defaultClusterId(items, (item) => !!item.backupStorage, 'clusterId');
      setSelectedId(nextId);
      applyCluster(items.find((item) => String(item.clusterId) === String(nextId)) || items[0] || null);
    } catch (err) {
      setError(getErrorMessage(err, 'Backup settings could not be loaded.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  useEffect(() => {
    if (!selectedId) { setStorages([]); return; }
    let active = true;
    adminApi.getClusterStorages(selectedId, 'backup').then((response) => {
      if (!active) return;
      setStorages(response.data?.storages || []);
    }).catch((err) => {
      if (active) setError(getErrorMessage(err, 'Backup storages could not be loaded.'));
    });
    return () => { active = false; };
  }, [selectedId]);

  const chooseCluster = (id) => {
    setSelectedId(id);
    const cluster = clusters.find((item) => String(item.clusterId) === String(id));
    applyCluster(cluster || null);
    setError('');
    setNotice('');
  };

  const toggleSchedule = (value, checked) => {
    setForm((current) => {
      const set = new Set(current.allowedSchedules || []);
      if (checked) set.add(value); else set.delete(value);
      return { ...current, allowedSchedules: Array.from(set) };
    });
  };

  const save = async (event) => {
    event?.preventDefault?.();
    if (!selectedId) return false;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await adminApi.updateBackupSettings(selectedId, form);
      const saved = response.data?.settings || form;
      setClusters((current) => current.map((item) => String(item.clusterId) === String(selectedId) ? { ...item, ...saved } : item));
      setNotice('Backup settings saved.');
      return true;
    } catch (err) {
      setError(getErrorMessage(err, 'Backup settings could not be saved.'));
      return false;
    } finally {
      setSaving(false);
    }
  };
  // 1.5.157: Save floats next to the Orion button once something changed (FloatingSave); another cluster only after saving or discarding
  const floating = useFloatingSave({ value: form, ready: !loading && !!selectedId, key: String(selectedId), onSave: save, onReset: setForm });

  if (loading) return <SectionCard><div className="page-state-clean">Loading backup settings…</div></SectionCard>;
  if (!clusters.length) {
    return <SectionCard><EmptyState title="No backup-enabled clusters" text="Enable Backups in a cluster first. Only enabled clusters are shown in this menu." /></SectionCard>;
  }

  return (
    <div ref={floating.ref} className="backup-admin-page">
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

      <SectionCard title="Cluster backup policy" subtitle={personal ? 'Limits for backups and snapshots. Only clusters with Backups enabled are available here.' : 'Configure the limits users must stay within. Only clusters with Backups enabled are available here.'}>
        <label className="backup-cluster-select form-group">
          <span>Cluster</span>
          <PortalSelect value={selectedId} onChange={(event) => { if (floating.dirty) { shakeFloatingSave(); return; } chooseCluster(event.target.value); }}>
            {clusters.map((cluster) => <option key={cluster.clusterId} value={cluster.clusterId}>{cluster.clusterName}</option>)}
          </PortalSelect>
        </label>
      </SectionCard>

      <SectionCard title={selected?.clusterName || 'Backup settings'}>
        <form className="backup-admin-form" onSubmit={floating.save}>
          <div className="backup-admin-grid">
            <label className="form-group span-full">
              <span>Backup storage</span>
              <PortalSelect value={form.backupStorage} onChange={(event) => setForm((current) => ({ ...current, backupStorage: event.target.value }))} required>
                <option value="">Select backup storage…</option>
                {storages.map((storage) => <option key={storage.storage} value={storage.storage}>{storage.storage}</option>)}
                {form.backupStorage && !storages.some((item) => item.storage === form.backupStorage) ? <option value={form.backupStorage}>{form.backupStorage}</option> : null}
              </PortalSelect>
              <small>Only Proxmox storages that support backup content are listed.</small>
            </label>

            <label className="form-group"><span>Maximum backups per service</span><input type="number" min="1" max="50" value={form.maxBackups} onChange={(event) => setForm((current) => ({ ...current, maxBackups: event.target.value }))} /></label>
            <label className="form-group"><span>Maximum snapshots per service</span><input type="number" min="1" max="50" value={form.maxSnapshots} onChange={(event) => setForm((current) => ({ ...current, maxSnapshots: event.target.value }))} /></label>
            <label className="form-group"><span>Backup retention</span><div className="backup-number-suffix"><input type="number" min="1" max="3650" value={form.backupRetentionDays} onChange={(event) => setForm((current) => ({ ...current, backupRetentionDays: event.target.value }))} /><span>days</span></div></label>
            <label className="form-group"><span>Snapshot retention</span><div className="backup-number-suffix"><input type="number" min="1" max="3650" value={form.snapshotRetentionDays} onChange={(event) => setForm((current) => ({ ...current, snapshotRetentionDays: event.target.value }))} /><span>days</span></div></label>
          </div>

          <div className="backup-admin-schedules">
            <div><strong>Allowed backup schedules</strong><span>{personal ? 'Only the schedule types enabled here can be chosen.' : 'Users can only choose schedule types enabled here.'}</span></div>
            <div className="backup-schedule-options">
              {['daily', 'weekly', 'monthly'].map((value) => <ScheduleChoice key={value} value={value} checked={(form.allowedSchedules || []).includes(value)} onChange={toggleSchedule} />)}
            </div>
          </div>

          <div className="backup-policy-note">Retention and count limits are enforced automatically. Portal-created snapshots and unprotected backup archives are cleaned up when they exceed the configured age or maximum count. External snapshots and protected backups are preserved. Native snapshots are only available when the service disks use snapshot-capable Proxmox storage.</div>
        </form>
      </SectionCard>
    </div>
  );
}
