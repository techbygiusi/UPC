import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AppStoreIcon, ArrowLeftIcon, BugIcon, WandIcon, CheckIcon, ChevronRightIcon, CloseIcon, DownloadIcon, LinkIcon, RefreshIcon, SearchIcon, SettingsIcon, TrashIcon } from './Icons';
import { InlineNotice, SectionCard, EmptyState } from './UiBits';
import Modal from './Modal';
import DangerConfirm from './DangerConfirm';
import { adminApi, adminBugReportApi, getErrorMessage } from '../services/api';
import { areaLabel, kindLabel } from './BugReportForm';
import '../styles/app-panels.css';

/**
 * 1.5.9: bug reports for administrators. List (open / done), detail with images, mark as
 * done, delete, and the settings: switch on/off, mail to all administrators, extra
 * recipients (any portal users). variant "classic" or "desktop" (macOS look).
 */

function day(value, de) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(de ? 'de-DE' : 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

// 1.5.20: icon per kind (problem, feature request, app request)
const KIND_ICON = { bug: BugIcon, feature: WandIcon, app: AppStoreIcon };
const kindIcon = (kind, size) => { const Icon = KIND_ICON[kind] || BugIcon; return <Icon size={size} />; };
// only http(s) links are rendered as links
const safeLink = (value) => (/^https?:\/\//i.test(String(value || '')) ? String(value) : '');
const shortLink = (value) => String(value || '').replace(/^https?:\/\//i, '').replace(/\/$/, '');

function when(value, de) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(de ? 'de-DE' : 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function Switch({ checked, onChange, label, disabled }) {
  return <button type="button" role="switch" aria-checked={!!checked} aria-label={label} disabled={disabled} className={`toggle-clean ${checked ? 'active' : ''}`} onClick={() => onChange(!checked)}><span /></button>;
}

/* ------------------------------------------------------------- viewer */
// 1.5.12: images open large above the page (no new window). Arrows or arrow keys switch,
// Esc or a click beside the image closes; the keys never reach the dialog below.
function ImageViewer({ images, index, onIndex, onClose, language }) {
  const de = language === 'de';
  const L = (a, b) => (de ? a : b);
  const image = images[index];
  const count = images.length;
  const go = useCallback((step) => onIndex((index + step + count) % count), [index, count, onIndex]);
  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
      else if (event.key === 'ArrowRight' && count > 1) { event.preventDefault(); event.stopPropagation(); go(1); }
      else if (event.key === 'ArrowLeft' && count > 1) { event.preventDefault(); event.stopPropagation(); go(-1); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [go, onClose, count]);
  if (!image) return null;
  const viewer = (
    <div className="bug-viewer" role="dialog" aria-modal="true" aria-label={image.name || L('Bild', 'Image')} onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className="bug-viewer-bar">
        <span className="bug-viewer-name">{image.name || L('Bildschirmfoto', 'Screenshot')}{count > 1 ? <em>{index + 1} / {count}</em> : null}</span>
        <a className="bug-viewer-btn" href={`${image.url}?download=1`} title={L('Herunterladen', 'Download')} aria-label={L('Herunterladen', 'Download')}><DownloadIcon size={17} /></a>
        <a className="bug-viewer-btn" href={image.url} target="_blank" rel="noopener noreferrer" title={L('In neuem Tab öffnen', 'Open in a new tab')} aria-label={L('In neuem Tab öffnen', 'Open in a new tab')}><LinkIcon size={17} /></a>
        <button type="button" className="bug-viewer-btn" onClick={onClose} title={L('Schließen', 'Close')} aria-label={L('Schließen', 'Close')} autoFocus><CloseIcon size={17} /></button>
      </div>
      <div className="bug-viewer-stage" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
        {count > 1 ? <button type="button" className="bug-viewer-nav prev" onClick={() => go(-1)} aria-label={L('Vorheriges Bild', 'Previous image')}><ArrowLeftIcon size={20} /></button> : null}
        <img key={image.url} src={image.url} alt={image.name || L('Bildschirmfoto', 'Screenshot')} />
        {count > 1 ? <button type="button" className="bug-viewer-nav next" onClick={() => go(1)} aria-label={L('Nächstes Bild', 'Next image')}><ChevronRightIcon size={20} /></button> : null}
      </div>
    </div>
  );
  return createPortal(viewer, document.body);
}

/* ------------------------------------------------------------- detail */
function ReportDetail({ id, language, desktop, onChanged, onDeleted }) {
  const de = language === 'de';
  const L = (a, b) => (de ? a : b);
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [asking, setAsking] = useState(false);
  const [viewing, setViewing] = useState(-1);

  useEffect(() => {
    let active = true;
    setViewing(-1);
    setReport(null);
    setError('');
    setAsking(false);
    adminBugReportApi.get(id)
      .then((response) => { if (active) setReport(response.data?.report || null); })
      .catch((err) => { if (active) setError(getErrorMessage(err, L('Die Meldung konnte nicht geladen werden.', 'The report could not be loaded.'))); });
    return () => { active = false; };
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleStatus = async () => {
    setBusy('status');
    setError('');
    try {
      const response = await adminBugReportApi.setStatus(id, report.status === 'done' ? 'open' : 'done');
      setReport(response.data?.report || report);
      onChanged?.();
    } catch (err) { setError(getErrorMessage(err, L('Der Status konnte nicht geändert werden.', 'The state could not be changed.'))); }
    finally { setBusy(''); }
  };
  const remove = async () => {
    setBusy('delete');
    setError('');
    try {
      await adminBugReportApi.remove(id);
      onDeleted?.();
    } catch (err) { setError(getErrorMessage(err, L('Die Meldung konnte nicht gelöscht werden.', 'The report could not be deleted.'))); setBusy(''); }
  };

  if (error && !report) return <div className="bug-admin-detail"><InlineNotice tone="danger" persistent>{error}</InlineNotice></div>;
  if (!report) return <div className="bug-admin-detail bug-admin-loading">{L('Wird geladen…', 'Loading…')}</div>;
  const ctx = report.context || {};
  const projectLink = safeLink(report.link);
  const facts = [
    ...(projectLink ? [[L('Projekt', 'Project'), <a href={projectLink} target="_blank" rel="noopener noreferrer">{shortLink(projectLink)}</a>]] : []),
    [L('Gemeldet von', 'Reported by'), report.user?.name ? `${report.user.name} · ${report.user.email}` : report.user?.email || '–'],
    [L('Gemeldet', 'Reported'), when(report.createdAt, de)],
    [L('Seite', 'Page'), report.page || '–'],
    [L('Browser', 'Browser'), ctx.userAgent || '–'],
    [L('Fenster', 'Window'), [ctx.viewport, ctx.screen ? `${L('Bildschirm', 'screen')} ${ctx.screen}` : '', ctx.look, ctx.theme].filter(Boolean).join(' · ') || '–'],
    ...(report.status === 'done' && report.doneAt ? [[L('Erledigt', 'Done'), when(report.doneAt, de)]] : [])
  ];

  return (
    <div className={`bug-admin-detail ${desktop ? 'mac-detail' : ''}`}>
      <header className={desktop ? 'mac-detail-head' : 'bug-admin-head'}>
        <div className="bug-admin-identity">
          <span className={`bug-admin-icon bug-admin-icon-${report.kind || 'bug'}`} aria-hidden="true">{kindIcon(report.kind, 20)}</span>
          <div>
            <h2>{report.title}</h2>
            <span className="bug-tags"><span className={`bug-status bug-status-${report.status}`}>{report.status === 'done' ? L('Erledigt', 'Done') : L('Offen', 'Open')}</span><span className={`bug-kind bug-kind-${report.kind || 'bug'}`}>{kindLabel(report.kind, de)}</span>{report.kind === 'app' ? null : <span className={`bug-area bug-area-${report.area || 'general'}`}>{areaLabel(report.area, de)}</span>}</span>
          </div>
        </div>
        {desktop ? (
          <div className="mac-toolbar">
            <button type="button" className="mac-tool icon danger" onClick={() => setAsking((value) => !value)} title={L('Löschen', 'Delete')} aria-label={L('Löschen', 'Delete')}><TrashIcon size={15} /></button>
            <button type="button" className="mac-tool primary" disabled={!!busy} onClick={toggleStatus}>
              {report.status === 'done' ? <><RefreshIcon size={14} /><span>{L('Wieder öffnen', 'Reopen')}</span></> : <><CheckIcon size={14} /><span>{L('Als erledigt markieren', 'Mark as done')}</span></>}
            </button>
          </div>
        ) : null}
      </header>
      <div className={desktop ? 'mac-scroll' : 'bug-admin-body'}>
        {desktop && asking ? (
          <DangerConfirm language={language} busy={busy === 'delete'} onCancel={() => setAsking(false)} onConfirm={remove} confirmLabel={L('Löschen', 'Delete')}
            title={L('Meldung löschen?', 'Delete report?')} text={L('Die Meldung und ihre Bilder werden endgültig entfernt.', 'The report and its images are removed for good.')} />
        ) : null}
        {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
        <dl className="bug-facts">
          {facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
        <h3 className="bug-section-title">{L('Beschreibung', 'Description')}</h3>
        <p className="bug-description">{report.description}</p>
        <h3 className="bug-section-title">{L('Bilder', 'Images')} {report.images.length ? <em>{report.images.length}</em> : null}</h3>
        {report.images.length ? (
          <div className="bug-gallery">
            {report.images.map((image, index) => {
              const url = adminBugReportApi.imageUrl(report.id, image.id);
              return (
                <button key={image.id} type="button" className="bug-gallery-item" onClick={() => setViewing(index)} title={L('Groß anzeigen', 'Show large')}>
                  <img src={url} alt={image.name || L('Bildschirmfoto', 'Screenshot')} loading="lazy" />
                  <span>{image.name || L('Bildschirmfoto', 'Screenshot')}</span>
                </button>
              );
            })}
          </div>
        ) : <p className="bug-muted">{L('Keine Bilder angehängt.', 'No images attached.')}</p>}
        {!desktop ? (
          // 1.5.13: classic – actions bottom right; deleting asks in one plain line above them.
          <>
            {asking ? (
              <div className="bug-confirm-line" role="group">
                <span><strong>{L('Meldung löschen?', 'Delete report?')}</strong> {L('Die Meldung und ihre Bilder werden endgültig entfernt.', 'The report and its images are removed for good.')}</span>
                <button type="button" className="btn-secondary" onClick={() => setAsking(false)} disabled={busy === 'delete'}>{L('Abbrechen', 'Cancel')}</button>
                <button type="button" className="btn-danger" onClick={remove} disabled={busy === 'delete'}>{busy === 'delete' ? L('Wird gelöscht…', 'Deleting…') : L('Endgültig löschen', 'Delete for good')}</button>
              </div>
            ) : null}
            <div className="bug-actions bug-detail-actions">
              {!asking ? <button type="button" className="btn-secondary bug-delete-btn" onClick={() => setAsking(true)}><TrashIcon size={15} /><span>{L('Löschen', 'Delete')}</span></button> : null}
              <button type="button" className="btn-primary" disabled={!!busy} onClick={toggleStatus}>
                {report.status === 'done' ? <><RefreshIcon size={14} /><span>{L('Wieder öffnen', 'Reopen')}</span></> : <><CheckIcon size={14} /><span>{L('Als erledigt markieren', 'Mark as done')}</span></>}
              </button>
            </div>
          </>
        ) : null}
        {viewing >= 0 ? (
          <ImageViewer
            images={report.images.map((image) => ({ ...image, url: adminBugReportApi.imageUrl(report.id, image.id) }))}
            index={viewing}
            onIndex={setViewing}
            onClose={() => setViewing(-1)}
            language={language}
          />
        ) : null}
      </div>
    </div>
  );
}

/* ----------------------------------------------------------- settings */
function ReportSettings({ language, desktop, onClose }) {
  const de = language === 'de';
  const L = (a, b) => (de ? a : b);
  const [form, setForm] = useState(null);
  const [users, setUsers] = useState([]);
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    adminBugReportApi.settings().then((response) => setForm(response.data)).catch((err) => setError(getErrorMessage(err, L('Die Einstellungen konnten nicht geladen werden.', 'The settings could not be loaded.'))));
    adminApi.getUsers().then((response) => setUsers(response.data?.users || response.data || [])).catch(() => setUsers([]));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // 1.5.10: with "send to all administrators" the admins already get every report, so they are
  // not offered again as additional recipients (and not saved as such).
  const adminIds = useMemo(() => new Set(users.filter((user) => user.role === 'admin').map((user) => Number(user.id))), [users]);
  const hideAdmins = !!form?.notifyAdmins;
  const picked = new Set((form?.recipientUserIds || []).map(Number).filter((id) => !(hideAdmins && adminIds.has(id))));
  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return [...users]
      .filter((user) => !(hideAdmins && user.role === 'admin'))
      .filter((user) => !needle || `${user.name || ''} ${user.email || ''}`.toLowerCase().includes(needle))
      .sort((a, b) => Number(picked.has(Number(b.id))) - Number(picked.has(Number(a.id))) || String(a.name || a.email).localeCompare(String(b.name || b.email)));
  }, [users, query, form, hideAdmins]); // eslint-disable-line react-hooks/exhaustive-deps

  const togglePick = (id, on) => setForm((current) => ({
    ...current,
    recipientUserIds: on ? [...new Set([...(current.recipientUserIds || []), Number(id)])] : (current.recipientUserIds || []).filter((item) => Number(item) !== Number(id))
  }));

  const save = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await adminBugReportApi.saveSettings({ ...form, recipientUserIds: [...picked] });
      setForm(response.data);
      setNotice(L('Gespeichert.', 'Saved.'));
    } catch (err) { setError(getErrorMessage(err, L('Speichern fehlgeschlagen.', 'Saving failed.'))); }
    finally { setSaving(false); }
  };

  if (!form) return <div className="bug-admin-detail">{error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : L('Wird geladen…', 'Loading…')}</div>;
  const admins = users.filter((user) => user.role === 'admin').length;
  return (
    <form className={`bug-admin-settings ${desktop ? 'mac-form' : ''}`} onSubmit={save}>
      <div className={desktop ? 'mac-form-scroll' : 'bug-admin-body'}>
        {desktop ? (
          <header className="mac-form-head">
            <span className="mac-form-icon bug-form-icon"><SettingsIcon size={22} /></span>
            <div><h1>{L('Einstellungen', 'Settings')}</h1><p>{L('Wer Meldungen per E-Mail bekommt.', 'Who receives reports by e-mail.')}</p></div>
          </header>
        ) : null}
        <div className="bug-switch-row">
          <span><strong>{L('Fehler melden anbieten', 'Offer bug reports')}</strong><small>{L('Zeigt „Feedback“ unten links im Menü.', 'Shows "Feedback" at the bottom left of the menu.')}</small></span>
          <Switch checked={form.enabled} onChange={(value) => setForm({ ...form, enabled: value })} label={L('Fehler melden anbieten', 'Offer bug reports')} />
        </div>
        <div className="bug-switch-row">
          <span><strong>{L('An alle Administratoren senden', 'Send to all administrators')}</strong><small>{L(`Zurzeit ${admins} Administrator${admins === 1 ? '' : 'en'}.`, `Currently ${admins} administrator${admins === 1 ? '' : 's'}.`)}</small></span>
          <Switch checked={form.notifyAdmins} onChange={(value) => setForm({ ...form, notifyAdmins: value })} label={L('An alle Administratoren senden', 'Send to all administrators')} />
        </div>
        <h3 className="bug-section-title">{L('Weitere Empfänger', 'Additional recipients')} {picked.size ? <em>{picked.size}</em> : null}</h3>
        <p className="bug-muted">
          {L('Diese Benutzer bekommen jede Meldung zusätzlich per E-Mail, mit den Bildern im Anhang. Die Meldungen im Portal sehen nur Administratoren.', 'These users also receive every report by e-mail, with the images attached. Only administrators see the reports in the portal.')}
          {hideAdmins ? ` ${L('Administratoren stehen hier nicht, sie bekommen die Meldungen schon über den Schalter oben.', 'Administrators are not listed here, they already receive the reports through the switch above.')}` : ''}
        </p>
        <label className={desktop ? 'mac-search bug-user-search' : 'app-store-search bug-user-search'}><SearchIcon size={desktop ? 14 : 16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={L('Benutzer suchen', 'Search users')} /></label>
        <div className="bug-user-list">
          {shown.map((user) => (
            <div key={user.id} className="bug-switch-row compact">
              <span><strong>{user.name || user.email}</strong><small>{user.email}{user.role === 'admin' ? ` · ${L('Administrator', 'Administrator')}` : ''}</small></span>
              <Switch checked={picked.has(Number(user.id))} onChange={(value) => togglePick(user.id, value)} label={user.name || user.email} />
            </div>
          ))}
          {!shown.length ? <p className="bug-muted">{L('Keine Benutzer gefunden.', 'No users found.')}</p> : null}
        </div>
        {!form.notifyAdmins && !picked.size ? <InlineNotice tone="warning" persistent>{L('Niemand bekommt eine E-Mail. Die Meldungen landen nur hier im Portal.', 'Nobody receives an e-mail. Reports only arrive here in the portal.')}</InlineNotice> : null}
      </div>
      <footer className={desktop ? 'mac-form-foot' : 'bug-actions'}>
        {desktop ? <div className="mac-form-foot-msg">{error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}</div> : null}
        {!desktop && error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
        {!desktop && notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
        {onClose ? <button type="button" className="btn-secondary" onClick={onClose}>{L('Schließen', 'Close')}</button> : null}
        <button type="submit" className="btn-primary" disabled={saving}>{saving ? L('Speichern…', 'Saving…') : L('Speichern', 'Save')}</button>
      </footer>
    </form>
  );
}

/* --------------------------------------------------------------- list */
export default function AdminBugReports({ language = 'en', initialReport = null, onCountChange = null }) {
  const de = language === 'de';
  const L = (a, b) => (de ? a : b);
  const [data, setData] = useState({ reports: [], counts: { open: 0, done: 0 } });
  const [filter, setFilter] = useState('open');
  // 1.5.19: problems, feature requests or both
  const [kindFilter, setKindFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(initialReport ? Number(initialReport) : null);
  const [pane, setPane] = useState(initialReport ? 'report' : '');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const response = await adminBugReportApi.list();
      setData(response.data || { reports: [], counts: {} });
      onCountChange?.(response.data?.counts?.open || 0);
      setError('');
    } catch (err) { setError(getErrorMessage(err, L('Die Meldungen konnten nicht geladen werden.', 'The reports could not be loaded.'))); }
    finally { setLoading(false); }
  }, [onCountChange]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); const timer = window.setInterval(load, 60000); return () => window.clearInterval(timer); }, [load]);
  useEffect(() => { if (initialReport) { setSelected(Number(initialReport)); setPane('report'); } }, [initialReport]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return data.reports
      .filter((item) => filter === 'all' || item.status === filter)
      .filter((item) => kindFilter === 'all' || (item.kind || 'bug') === kindFilter)
      .filter((item) => !needle || `${item.title} ${item.description} ${item.user?.name || ''} ${item.user?.email || ''}`.toLowerCase().includes(needle));
  }, [data, filter, kindFilter, query]);

  const openReport = (id) => { setSelected(id); setPane('report'); };
  const afterDelete = () => { setSelected(null); setPane(''); load(); };
  const filters = [['open', L('Offen', 'Open'), data.counts.open || 0], ['done', L('Erledigt', 'Done'), data.counts.done || 0], ['all', L('Alle', 'All'), (data.counts.open || 0) + (data.counts.done || 0)]];
  const kindCount = (kind) => data.reports.filter((item) => (filter === 'all' || item.status === filter) && (item.kind || 'bug') === kind).length;
  const kindFilters = [['all', L('Alle Arten', 'All types')], ['bug', L('Fehler', 'Problems'), kindCount('bug')], ['feature', L('Wünsche', 'Requests'), kindCount('feature')], ['app', L('Apps', 'Apps'), kindCount('app')]];

  return (
    <div className="bug-admin-classic">
      <SectionCard
        className="admin-services-list-card"
        title={L(`${visible.length} ${visible.length === 1 ? 'Meldung' : 'Meldungen'}`, `${visible.length} ${visible.length === 1 ? 'report' : 'reports'}`)}
        subtitle={L('Fehler, Funktionswünsche und App-Wünsche der Benutzer. Neue Meldungen kommen auch per E-Mail.', 'Problems, feature requests and app requests from users. New reports also arrive by e-mail.')}
        action={<button type="button" className="btn-secondary" onClick={() => setPane('settings')}><SettingsIcon size={15} /> {L('Einstellungen', 'Settings')}</button>}
      >
        <div className="app-store-toolbar app-store-admin-toolbar bug-admin-toolbar">
          <label className="app-store-search"><SearchIcon size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={L('Meldungen durchsuchen', 'Search reports')} /></label>
          <div className="app-store-categories" role="tablist" aria-label={L('Status', 'State')}>
            {filters.map(([key, label, count]) => <button key={key} type="button" role="tab" aria-selected={filter === key} className={`app-store-chip ${filter === key ? 'active' : ''}`} onClick={() => setFilter(key)}>{label} <span className="admin-filter-count">{count}</span></button>)}
          </div>
          <div className="app-store-categories" role="tablist" aria-label={L('Art', 'Type')}>
            {kindFilters.map(([key, label, count]) => <button key={key} type="button" role="tab" aria-selected={kindFilter === key} className={`app-store-chip ${kindFilter === key ? 'active' : ''}`} onClick={() => setKindFilter(key)}>{label}{count !== undefined ? <> <span className="admin-filter-count">{count}</span></> : null}</button>)}
          </div>
        </div>
        {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
        {/* 1.5.14: same row layout as the other admin lists (users, groups, servers) */}
        <div className="admin-service-list admin-entity-list bug-admin-list">
          {visible.map((item) => (
            <article key={item.id} className="admin-service-list-item admin-entity-list-item">
              <div className="admin-service-list-identity">
                <div className="admin-service-list-title">
                  <strong title={item.title}>{item.title}</strong>
                  <span className={`bug-kind bug-kind-${item.kind || 'bug'}`}>{kindLabel(item.kind, de)}</span>
                  <span className={`status-badge ${item.status === 'done' ? 'success' : 'warning'}`}>{item.status === 'done' ? L('Erledigt', 'Done') : L('Offen', 'Open')}</span>
                </div>
                <span title={item.user?.email || ''}>{item.user?.name ? `${item.user.name} · ${item.user.email}` : item.user?.email || '—'}</span>
              </div>
              <div className="admin-service-list-metrics" aria-label={L('Überblick', 'Overview')}>
                <div><span>{L('Gemeldet', 'Reported')}</span><strong title={when(item.createdAt, de)}>{day(item.createdAt, de)}</strong></div>
                <div><span>{L('Bilder', 'Images')}</span><strong>{item.imageCount || 0}</strong></div>
              </div>
              <div className="admin-service-list-assignment">
                {item.kind === 'app'
                  ? <div><span>{L('Projekt', 'Project')}</span><strong title={item.link || ''}>{safeLink(item.link) ? <a href={safeLink(item.link)} target="_blank" rel="noopener noreferrer">{shortLink(item.link)}</a> : '–'}</strong></div>
                  : <div><span>{L('Betrifft', 'Concerns')}</span><strong>{areaLabel(item.area, de)}</strong></div>}
              </div>
              <div className="admin-service-list-action">
                <button type="button" className="btn-secondary btn-small" onClick={() => openReport(item.id)}>{L('Öffnen', 'Open')}</button>
              </div>
            </article>
          ))}
          {!loading && !visible.length ? <EmptyState title={data.reports.length ? L('Keine Meldung passt zum Filter', 'No report matches the filter') : L('Noch keine Meldungen', 'No reports yet')} text={data.reports.length ? L('Anderen Filter versuchen.', 'Try another filter.') : L('Sobald jemand einen Fehler meldet oder sich eine Funktion oder App wünscht, erscheint es hier.', 'As soon as someone reports a problem or requests a feature or app, it shows up here.')} /> : null}
        </div>
      </SectionCard>
      {pane === 'report' && selected ? (
        <Modal title={L('Meldung', 'Report')} onClose={() => setPane('')} className="bug-admin-modal">
          <ReportDetail key={selected} id={selected} language={language} onChanged={load} onDeleted={afterDelete} />
        </Modal>
      ) : null}
      {pane === 'settings' ? (
        <Modal title={L('Einstellungen für Feedback', 'Feedback settings')} onClose={() => setPane('')} className="bug-admin-modal">
          <ReportSettings language={language} onClose={() => setPane('')} />
        </Modal>
      ) : null}
    </div>
  );
}
