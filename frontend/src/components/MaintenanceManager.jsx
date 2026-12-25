import React, { useEffect, useState } from 'react';
import { portalConfirm } from '../services/confirm';
import { adminApi, getErrorMessage } from '../services/api';
import { Breadcrumb, EmptyState, InlineNotice, SectionCard } from './UiBits';
import PortalSelect from './PortalSelect';
import { ClockIcon } from './Icons';
import TrashButton from './TrashButton';

function toLocalInput(value) {
  if (!value) return '';
  const date = new Date(value);
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function freshForm() {
  const start = new Date(Date.now() + 60 * 60 * 1000);
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  return {
    title: '',
    message: '',
    severity: 'info',
    startsAt: toLocalInput(start),
    endsAt: toLocalInput(end),
    notifyUsers: true
  };
}

export default function MaintenanceManager() {
  const [windows, setWindows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editor, setEditor] = useState(null);

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const response = await adminApi.getMaintenanceWindows();
      setWindows(response.data?.windows || []);
    } catch (err) {
      setError(getErrorMessage(err, 'Maintenance windows could not be loaded.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const openCreate = () => setEditor({ mode: 'create', data: freshForm() });
  const openEdit = (item) => setEditor({
    mode: 'edit',
    data: {
      ...item,
      startsAt: toLocalInput(item.starts_at || item.startsAt),
      endsAt: toLocalInput(item.ends_at || item.endsAt),
      notifyUsers: Boolean(item.notify_users ?? item.notifyUsers)
    }
  });

  const save = async (event) => {
    event.preventDefault();
    if (!editor) return;
    const data = editor.data;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const payload = {
        title: String(data.title || '').trim(),
        message: String(data.message || '').trim(),
        severity: data.severity || 'info',
        startsAt: new Date(data.startsAt).toISOString(),
        endsAt: new Date(data.endsAt).toISOString(),
        notifyUsers: Boolean(data.notifyUsers)
      };
      if (editor.mode === 'edit') await adminApi.updateMaintenanceWindow(data.id, payload);
      else await adminApi.createMaintenanceWindow(payload);
      setNotice(editor.mode === 'edit' ? 'Maintenance window updated.' : 'Maintenance window created.');
      setEditor(null);
      await load();
    } catch (err) {
      setError(getErrorMessage(err, 'Maintenance window could not be saved.'));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (item) => {
    if (!(await portalConfirm(`Delete maintenance window “${item.title}”?`, { danger: true }))) return;
    setBusy(true);
    setError('');
    try {
      await adminApi.deleteMaintenanceWindow(item.id);
      if (editor?.data?.id === item.id) setEditor(null);
      setNotice('Maintenance window deleted.');
      await load();
    } catch (err) {
      setError(getErrorMessage(err, 'Maintenance window could not be deleted.'));
    } finally {
      setBusy(false);
    }
  };

  if (editor) {
    return (
      <div className="settings-layout-clean maintenance-editor-replacement">
        {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
        {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
        <Breadcrumb parent="Maintenance" current={editor.mode === 'edit' ? (editor.data.title || 'Edit maintenance') : 'Plan maintenance'} onBack={() => setEditor(null)} />
        <SectionCard title={editor.mode === 'edit' ? 'Edit maintenance' : 'Plan maintenance'}>
          <form className="clean-form-grid compact admin-editor-form maintenance-editor-form" onSubmit={save}>
            <label className="maintenance-title-field"><span>Title</span><input value={editor.data.title || ''} onChange={(event) => setEditor((current) => ({ ...current, data: { ...current.data, title: event.target.value } }))} required /></label>
            <label className="maintenance-severity-field"><span>Severity</span><PortalSelect value={editor.data.severity || 'info'} onChange={(event) => setEditor((current) => ({ ...current, data: { ...current.data, severity: event.target.value } }))}><option value="info">Information</option><option value="warning">Warning</option><option value="critical">Critical</option></PortalSelect></label>
            <label className="maintenance-notify-field"><span>Notify users</span><PortalSelect value={editor.data.notifyUsers ? 'yes' : 'no'} onChange={(event) => setEditor((current) => ({ ...current, data: { ...current.data, notifyUsers: event.target.value === 'yes' } }))}><option value="yes">Yes</option><option value="no">No</option></PortalSelect></label>
            <label className="maintenance-start-field"><span>Starts</span><input type="datetime-local" value={editor.data.startsAt || ''} onChange={(event) => setEditor((current) => ({ ...current, data: { ...current.data, startsAt: event.target.value } }))} required /></label>
            <label className="maintenance-end-field"><span>Ends</span><input type="datetime-local" value={editor.data.endsAt || ''} onChange={(event) => setEditor((current) => ({ ...current, data: { ...current.data, endsAt: event.target.value } }))} required /></label>
            <label className="span-full maintenance-description-field"><span>Description</span><textarea rows="5" value={editor.data.message || ''} onChange={(event) => setEditor((current) => ({ ...current, data: { ...current.data, message: event.target.value } }))} /></label>
            <div className="form-actions span-full">
              <button type="button" className="btn-secondary" onClick={() => setEditor(null)}>Cancel</button>
              <button type="submit" className="btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save maintenance'}</button>
            </div>
          </form>
        </SectionCard>
      </div>
    );
  }

  return (
    <div className="settings-layout-clean">
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
      {(() => {
        const now = new Date();
        const withState = windows.map((item) => {
          const starts = new Date(item.starts_at || item.startsAt);
          const ends = new Date(item.ends_at || item.endsAt);
          const state = now < starts ? 'Scheduled' : now > ends ? 'Finished' : 'Active';
          return { item, starts, ends, state };
        });
        const upcoming = withState.filter((entry) => entry.state !== 'Finished');
        const past = withState.filter((entry) => entry.state === 'Finished');
        // 1.3.125: same row layout as the server/app lists.
        const fmt = (date) => date.toLocaleString(undefined, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
        const fmtShort = (date) => date.toLocaleString(undefined, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
        const duration = (starts, ends) => {
          const minutes = Math.max(0, Math.round((ends - starts) / 60000));
          return minutes >= 60 ? `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}` : `${minutes} min`;
        };
        const renderCard = ({ item, starts, ends, state }) => (
          <article key={item.id} className="admin-service-list-item maintenance-list-item">
            <div className="admin-service-list-identity has-logo">
              <div className={`service-tile-icon admin-service-list-logo maintenance-list-icon severity-${item.severity || 'info'}`}><ClockIcon size={18} /></div>
              <div className="admin-service-list-identity-text">
                <div className="admin-service-list-title">
                  <strong title={item.title}>{item.title}</strong>
                  <span className={`status-badge ${state === 'Active' ? 'warning' : state === 'Finished' ? 'neutral' : 'success'}`}>{state}</span>
                </div>
                <span title={item.message || ''}>{item.message || `${fmt(starts)} → ${fmt(ends)}`}</span>
              </div>
            </div>
            <div className="admin-service-list-metrics" aria-label="Maintenance details">
              <div><span>Duration</span><strong>{duration(starts, ends)}</strong></div>
              <div><span>Severity</span><strong>{(item.severity || 'info').replace(/^./, (c) => c.toUpperCase())}</strong></div>
              <div><span>Email</span><strong>{Boolean(item.notify_users ?? item.notifyUsers) ? 'Sent' : 'Off'}</strong></div>
            </div>
            <div className="admin-service-list-assignment">
              <div><span>Starts</span><strong title={fmt(starts)}>{fmtShort(starts)}</strong></div>
              <div><span>Ends</span><strong title={fmt(ends)}>{fmtShort(ends)}</strong></div>
            </div>
            <div className="admin-service-list-action">
              <button type="button" className="btn-secondary btn-small" onClick={() => openEdit(item)}>Edit</button>
              <TrashButton label="Delete" small onClick={() => remove(item)} disabled={busy} />
            </div>
          </article>
        );
        return (
          <>
            <SectionCard
              title="Active & upcoming"
              subtitle="Maintenance windows that are running or planned. Users see them as a banner in the portal."
              className="maintenance-upcoming-section admin-services-list-card"
              action={<button type="button" className="btn-primary" onClick={openCreate}>Plan maintenance</button>}
            >
              {loading ? <div className="page-state-clean">Loading maintenance windows…</div> : null}
              {!loading && !upcoming.length ? <EmptyState title="No maintenance planned" text="Create a maintenance window when services or infrastructure will be affected." /> : null}
              {upcoming.length ? <div className="admin-service-list">{upcoming.map(renderCard)}</div> : null}
            </SectionCard>
            {past.length ? (
              <SectionCard title="Past maintenance" subtitle="Finished maintenance windows." className="maintenance-past-section admin-services-list-card">
                <div className="admin-service-list">{past.map(renderCard)}</div>
              </SectionCard>
            ) : null}
          </>
        );
      })()}
    </div>
  );
}
