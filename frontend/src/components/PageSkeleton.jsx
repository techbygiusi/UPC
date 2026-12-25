import React from 'react';

const LINE_WIDTHS = ['28', '42', '56', '68', '78', '88'];

function Line({ width = '68', height = 'normal', className = '' }) {
  return <span className={`skeleton-line skeleton-w-${width} skeleton-h-${height} ${className}`.trim()} />;
}

function Card({ className = '', children }) {
  return <div className={`skeleton-card ${className}`.trim()}>{children}</div>;
}

function HeaderLines() {
  return (
    <div className="skeleton-local-heading">
      <Line width="42" height="heading" />
      <Line width="56" height="small" />
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="skeleton-dashboard-layout">
      <Card className="skeleton-dashboard-hero">
        <Line width="28" height="small" />
        <Line width="68" height="title" />
        <Line width="88" />
        <Line width="56" />
        <div className="skeleton-inline-actions"><Line width="28" height="button" /><Line width="28" height="button" /></div>
      </Card>
      <div className="skeleton-stat-stack">
        {[0, 1, 2].map((index) => (
          <Card className="skeleton-stat-card" key={index}>
            <Line width="42" height="small" />
            <Line width="56" height="metric" />
          </Card>
        ))}
      </div>
      <Card className="skeleton-chart-card">
        <Line width="28" height="small" />
        <div className="skeleton-chart-bars">
          {[44, 67, 52, 78, 61, 86, 70, 58].map((height, index) => <span key={index} style={{ height: `${height}%` }} />)}
        </div>
      </Card>
      <Card className="skeleton-chart-card">
        <Line width="42" height="small" />
        <div className="skeleton-chart-line"><span /><span /><span /><span /><span /><span /></div>
      </Card>
    </div>
  );
}

function TableSkeleton({ services = false, activity = false }) {
  return (
    <Card className={`skeleton-table-shell ${services ? 'skeleton-services-shell' : ''} ${activity ? 'skeleton-activity-shell' : ''}`}>
      <div className="skeleton-toolbar">
        <div><Line width="28" height="title" /><Line width="42" height="small" /></div>
        <Line width="28" height="button" />
      </div>
      <div className="skeleton-table-head">
        {[0, 1, 2, 3].map((index) => <Line key={index} width={LINE_WIDTHS[(index + 1) % 4]} height="tiny" />)}
      </div>
      <div className="skeleton-table-body">
        {Array.from({ length: activity ? 8 : 6 }, (_, row) => (
          <div className="skeleton-table-row" key={row}>
            <div className="skeleton-row-leading">
              <span className="skeleton-avatar" />
              <div><Line width={row % 2 ? '56' : '42'} /><Line width="68" height="tiny" /></div>
            </div>
            <Line width={row % 3 === 0 ? '78' : '56'} />
            <Line width="42" />
            <Line width="28" height={services ? 'button' : 'normal'} />
          </div>
        ))}
      </div>
    </Card>
  );
}

function ServicesSkeleton() {
  return (
    <div className="skeleton-services-layout">
      <TableSkeleton services />
    </div>
  );
}

function FormSkeleton({ cards = 4 }) {
  return (
    <div className="skeleton-form-layout">
      {Array.from({ length: cards }, (_, card) => (
        <Card className={card === 0 ? 'skeleton-form-card skeleton-form-card-wide' : 'skeleton-form-card'} key={card}>
          <Line width={card % 2 ? '42' : '28'} height="title" />
          <Line width="68" height="small" />
          <div className="skeleton-form-fields">
            {Array.from({ length: card === 0 ? 3 : 2 }, (_, field) => (
              <div className="skeleton-form-field" key={field}>
                <Line width="28" height="tiny" />
                <Line width={field % 2 ? '78' : '88'} height="input" />
              </div>
            ))}
          </div>
        </Card>
      ))}
    </div>
  );
}

function PublicAccessSkeleton() {
  return (
    <div className="skeleton-public-layout">
      <Card className="skeleton-public-service-list">
        <Line width="42" height="title" />
        <Line width="68" height="small" />
        {[0, 1, 2, 3].map((index) => (
          <div className="skeleton-public-service" key={index}>
            <span className="skeleton-avatar" />
            <div><Line width={index % 2 ? '68' : '56'} /><Line width="42" height="tiny" /></div>
          </div>
        ))}
      </Card>
      <Card className="skeleton-public-editor">
        <Line width="28" height="title" />
        <div className="skeleton-tabs"><Line width="28" height="button" /><Line width="28" height="button" /><Line width="28" height="button" /></div>
        <div className="skeleton-form-fields">
          <div className="skeleton-form-field"><Line width="28" height="tiny" /><Line width="88" height="input" /></div>
          <div className="skeleton-form-field"><Line width="42" height="tiny" /><Line width="78" height="input" /></div>
          <div className="skeleton-form-field"><Line width="28" height="tiny" /><Line width="68" height="input" /></div>
        </div>
        <Line width="28" height="button" />
      </Card>
    </div>
  );
}

function TemplatesSkeleton() {
  return (
    <div className="skeleton-template-layout">
      {[0, 1, 2, 3, 4, 5].map((index) => (
        <Card className="skeleton-template-card" key={index}>
          <div className="skeleton-template-icon" />
          <Line width={index % 2 ? '68' : '56'} height="title" />
          <Line width="88" />
          <div className="skeleton-chip-row"><Line width="28" height="chip" /><Line width="28" height="chip" /></div>
        </Card>
      ))}
    </div>
  );
}

function BackupsSkeleton() {
  return (
    <div className="skeleton-backup-layout">
      <Card className="skeleton-backup-summary">
        <Line width="42" height="title" />
        <Line width="68" height="small" />
        <div className="skeleton-backup-stats"><Line width="42" height="metric" /><Line width="42" height="metric" /><Line width="42" height="metric" /></div>
      </Card>
      <TableSkeleton />
    </div>
  );
}

function MaintenanceSkeleton() {
  return (
    <div className="skeleton-maintenance-layout">
      <Card><Line width="42" height="title" /><Line width="78" /><Line width="68" /><Line width="28" height="button" /></Card>
      <Card><Line width="28" height="title" /><Line width="88" /><Line width="56" /><Line width="28" height="button" /></Card>
      <Card className="skeleton-maintenance-history"><Line width="42" height="title" />{[0, 1, 2, 3].map((i) => <div className="skeleton-history-row" key={i}><Line width="28" /><Line width="68" /><Line width="28" /></div>)}</Card>
    </div>
  );
}

function HealthSkeleton() {
  return (
    <div className="skeleton-health-layout">
      <Card className="skeleton-health-canvas">
        <Line width="42" height="title" />
        <div className="skeleton-health-grid">
          <div className="skeleton-health-widget wide" />
          <div className="skeleton-health-widget" />
          <div className="skeleton-health-widget" />
          <div className="skeleton-health-widget wide" />
        </div>
      </Card>
      <Card className="skeleton-health-controls"><Line width="56" height="title" />{[0, 1, 2, 3].map((i) => <div className="skeleton-form-field" key={i}><Line width="42" height="tiny" /><Line width="88" height="input" /></div>)}</Card>
    </div>
  );
}

function UpdatesSkeleton() {
  return (
    <div className="skeleton-updates-layout">
      <Card className="skeleton-update-current">
        <div className="skeleton-toolbar"><div><Line width="42" height="title" /><Line width="68" height="small" /></div><Line width="28" height="button" /></div>
        <div className="skeleton-update-meta">{[0, 1, 2].map((i) => <div key={i}><Line width="42" height="tiny" /><Line width="68" height="title" /></div>)}</div>
      </Card>
      <Card><Line width="28" height="title" /><Line width="88" /><Line width="78" /><Line width="56" /><div className="skeleton-document-block skeleton-update-notes" /></Card>
    </div>
  );
}

function ConsoleSkeleton() {
  return (
    <Card className="skeleton-console-panel">
      <div className="skeleton-console-toolbar"><Line width="28" height="button" /><Line width="42" height="tiny" /></div>
      <div className="skeleton-terminal-lines">{Array.from({ length: 11 }, (_, index) => <Line key={index} width={LINE_WIDTHS[(index + 2) % LINE_WIDTHS.length]} height="tiny" />)}</div>
    </Card>
  );
}

function EditorSkeleton() {
  return (
    <div className="skeleton-editor-layout">
      <Card className="skeleton-editor-sidebar">{[0, 1, 2, 3, 4, 5].map((i) => <Line key={i} width={i % 2 ? '68' : '56'} height="button" />)}</Card>
      <Card className="skeleton-editor-main"><Line width="56" height="heading" /><Line width="88" /><Line width="78" /><div className="skeleton-document-block skeleton-editor-block" /></Card>
    </div>
  );
}

function normalizeVariant(variant) {
  const value = String(variant || 'dashboard').toLowerCase();
  if (['overview', 'dashboard'].includes(value)) return 'dashboard';
  if (['services'].includes(value)) return 'services';
  if (['users', 'groups', 'clusters', 'table'].includes(value)) return 'table';
  if (['logs', 'audit', 'activity'].includes(value)) return 'activity';
  if (value === 'public-access' || value === 'publicaccess') return 'public-access';
  if (value === 'backups') return 'backups';
  if (['templates', 'apps', 'appstore'].includes(value)) return 'templates';
  if (value === 'maintenance') return 'maintenance';
  if (value === 'healthdisplay' || value === 'health') return 'health';
  if (value === 'updates') return 'updates';
  if (value === 'console') return 'console';
  if (value === 'editor') return 'editor';
  if (['settings', 'selfservice', 'email', 'pangolin', 'hermes', 'orion', 'form'].includes(value)) return 'settings';
  return 'dashboard';
}

export default function PageSkeleton({ variant = 'dashboard', compact = false }) {
  const normalized = normalizeVariant(variant);
  let content;

  if (normalized === 'dashboard') content = <DashboardSkeleton />;
  else if (normalized === 'services') content = <ServicesSkeleton />;
  else if (normalized === 'table') content = <TableSkeleton />;
  else if (normalized === 'activity') content = <TableSkeleton activity />;
  else if (normalized === 'public-access') content = <PublicAccessSkeleton />;
  else if (normalized === 'backups') content = <BackupsSkeleton />;
  else if (normalized === 'templates') content = <TemplatesSkeleton />;
  else if (normalized === 'maintenance') content = <MaintenanceSkeleton />;
  else if (normalized === 'health') content = <HealthSkeleton />;
  else if (normalized === 'updates') content = <UpdatesSkeleton />;
  else if (normalized === 'console') content = <ConsoleSkeleton />;
  else if (normalized === 'editor') content = <EditorSkeleton />;
  else content = <FormSkeleton cards={normalized === 'settings' ? 5 : 4} />;

  return (
    <div className={`page-skeleton page-skeleton-${normalized} ${compact ? 'compact' : ''}`} aria-hidden="true">
      <HeaderLines />
      {content}
    </div>
  );
}
