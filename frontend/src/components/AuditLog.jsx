import React, { useEffect, useState } from 'react';
import { adminApi, getErrorMessage } from '../services/api';
import { EmptyState, InlineNotice, SectionCard } from './UiBits';
import { ChapterRail } from './chapterFrame.js';
import AppInstallationsLog from './AppInstallationsLog';
import { SearchIcon, LogsIcon, AppStoreIcon } from './Icons';
import { auditActionLabel } from '../utils/auditActions';

function actionTone(action) {
  const value = String(action || '').toLowerCase();
  if (/(delete|remove|revoke|fail|error|denied|reject)/.test(value)) return 'danger';
  if (/(create|add|provision|upload|install|restore|rollback|update|change|save|edit|set)/.test(value)) return 'info';
  if (/(login|logout|auth|password|token|session)/.test(value)) return 'auth';
  return 'neutral';
}

function formatTime(value) {
  if (!value) return { date: '—', time: '' };
  const date = new Date(String(value).replace(' ', 'T') + (String(value).includes('Z') ? '' : 'Z'));
  if (Number.isNaN(date.getTime())) return { date: String(value), time: '' };
  return {
    date: date.toLocaleDateString(undefined, { day: '2-digit', month: '2-digit', year: 'numeric' }),
    time: date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  };
}

export default function AuditLog({ language = 'en' }) {
  const [view, setView] = useState('audit');
  const [entries, setEntries] = useState([]);
  const [pagination, setPagination] = useState({ page: 1, pages: 1, total: 0, limit: 50 });
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = async (nextPage = page, nextSearch = search) => {
    setLoading(true);
    setError('');
    try {
      const response = await adminApi.getAudit({ page: nextPage, search: nextSearch });
      setEntries(response.data?.entries || []);
      setPagination(response.data?.pagination || { page: nextPage, pages: 1, total: 0, limit: 50 });
    } catch (err) {
      setError(getErrorMessage(err, 'Audit log could not be loaded.'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { if (view === 'audit') load(page, search); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [page, search, view]);
  const [refreshKey, setRefreshKey] = useState(0);
  const installs = view === 'installs';

  const applySearch = (event) => {
    event.preventDefault();
    setPage(1);
    setSearch(draft.trim());
  };

  const refreshButton = (extra) => (
    <button type="button" className={`btn-secondary${extra}`} onClick={() => (installs ? setRefreshKey((value) => value + 1) : load(page, search))} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>
  );

  return (
    <div className="settings-layout-clean">
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      <SectionCard
        title="Filter"
        subtitle={installs ? 'Search by app, hostname, user, cluster or status.' : 'Search by action, user, target or IP address.'}
        className="audit-filter-section"
        action={refreshButton('')}
      >
        {/* 1.4.57: search first, filter chips to the right. */}
        <div className="app-store-toolbar app-store-admin-toolbar audit-toolbar-row">
        <form className="audit-toolbar-clean audit-search-form" onSubmit={applySearch}>
          <label className="app-store-search audit-search"><SearchIcon size={16} /><input value={draft} onChange={(event) => setDraft(event.target.value)} placeholder={installs ? 'Search installations…' : 'Search audit entries…'} /></label>
          <button type="submit" className="btn-primary">Search</button>
          {(draft || search) ? <button type="button" className="btn-secondary" onClick={() => { setDraft(''); setSearch(''); setPage(1); }}>Clear</button> : null}
        </form>
        {/* 1.5.156: inside a window with its own side menu the two views stand in the side menu */}
        <ChapterRail nested={false} head={false} label="Log type" tabs={[{ key: 'audit', label: 'Audit entries', icon: LogsIcon }, { key: 'installs', label: 'App installations', icon: AppStoreIcon }]} active={view} onChange={(key) => setView(key)}>
        <div className="app-store-categories audit-view-switch" role="tablist" aria-label="Log type">
          {[['audit', 'Audit entries'], ['installs', 'App installations']].map(([key, label]) => (
            <button key={key} type="button" role="tab" aria-selected={view === key} className={`app-store-chip ${view === key ? 'active' : ''}`} onClick={() => setView(key)}>{label}</button>
          ))}
        </div>
        </ChapterRail>
        {/* 1.5.153: on phones Refresh stands in the row of the two view chips, at the right */}
        {refreshButton(' svc-mobile-only audit-refresh-mobile')}
        </div>
      </SectionCard>

      {installs ? (
        <SectionCard title="App installations" subtitle={`App Store installations of all users${search ? ` matching “${search}”` : ''} · 50 per page`} className="audit-entries-section">
          <AppInstallationsLog key={refreshKey} search={search} language={language} />
        </SectionCard>
      ) : (
      <SectionCard
        title="Entries"
        subtitle={`${pagination.total || 0} entries${search ? ` matching “${search}”` : ''} · ${pagination.limit || 50} per page`}
        className="audit-entries-section"
      >
        {!loading && !entries.length ? <EmptyState title="No audit entries" text="No entries match the current filter." /> : null}
        {entries.length ? (
          <div className="audit-log-v2 app-admin-list" role="list" aria-label="Audit log">
            {entries.map((entry) => {
              const time = formatTime(entry.created_at);
              const detail = entry.detail || entry.target || '';
              const who = entry.user_email || entry.email || entry.actor || 'System';
              return (
                <div key={entry.id} className="audit-log-v2-row" role="listitem">
                  <span className="audit-log-v2-time"><strong>{time.time}</strong><small>{time.date}</small></span>
                  <span className="audit-log-v2-main">
                    <span className={`audit-log-v2-action tone-${actionTone(entry.action)}`}>{auditActionLabel(entry.action, language)}</span>
                    <span className="audit-log-v2-detail" title={detail}>{detail || <em>No additional detail</em>}</span>
                  </span>
                  <span className="audit-log-v2-who">
                    <span className="audit-log-v2-user" title={who}>{who}</span>
                    <span className="audit-log-v2-ip">{entry.ip_address || entry.ip || '—'}</span>
                  </span>
                </div>
              );
            })}
          </div>
        ) : null}
        <div className="audit-pagination-clean">
          <button type="button" className="btn-secondary btn-small" disabled={pagination.page <= 1 || loading} onClick={() => setPage((current) => Math.max(1, current - 1))}>Previous</button>
          <span>Page {pagination.page || 1} of {pagination.pages || 1}</span>
          <button type="button" className="btn-secondary btn-small" disabled={(pagination.page || 1) >= (pagination.pages || 1) || loading} onClick={() => setPage((current) => Math.min(pagination.pages || 1, current + 1))}>Next</button>
        </div>
      </SectionCard>
      )}
    </div>
  );
}
