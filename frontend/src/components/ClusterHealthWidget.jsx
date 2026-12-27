import React from 'react';
import SegmentBar from './SegmentBar';
import { ServerIcon, DashboardIcon, ClockIcon, LinkIcon, GlobeIcon, BotIcon } from './Icons';
import '../styles/customDashboard.css';
import { TileBody } from './dashboard/DashboardTiles'; // 1.5.149
import BrandLogo, { UpcWord } from './BrandLogo'; // 1.5.158
import { editionBrand } from '../editions'; // 1.5.159: an edition shows its own logo on the logo tile

const DISPLAY_TILE_TITLES = {
  backups: ['Backups', 'Backups'], updates: ['Updates and restarts', 'Updates und Neustart'], availability: ['Availability 24 h', 'Verfügbarkeit 24 h'],
  maintenance: ['Maintenance', 'Wartung'], ipusage: ['IP usage', 'IP-Auslastung'], rack: ['Rack', 'Rack'], topguests: ['Top consumers', 'Top-Verbraucher'],
  network: ['Network traffic', 'Netzwerkverkehr'], forecast: ['Storage forecast', 'Speicher-Prognose'], note: ['Note', 'Notiz']
};

// 1.5.51: tiles of the Custom Dashboard (neon kit only). Every tile is a size container,
// so numbers and texts follow the tile size (cq units in customDashboard.css).

function clamp(value) {
  return Math.max(0, Math.min(100, Number(value || 0)));
}

export function formatDisplayBytes(bytes) {
  const value = Number(bytes || 0);
  if (!Number.isFinite(value) || value <= 0) return '0 GB';
  const gb = value / (1024 ** 3);
  if (gb >= 1024) return `${(gb / 1024).toFixed(gb >= 10240 ? 0 : 1)} TB`;
  return `${gb.toFixed(gb >= 100 ? 0 : gb >= 10 ? 1 : 2)} GB`;
}

export function formatDisplayUptime(seconds) {
  const value = Math.max(0, Number(seconds || 0));
  const days = Math.floor(value / 86400);
  const hours = Math.floor((value % 86400) / 3600);
  const minutes = Math.floor((value % 3600) / 60);
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function meterTone(value) {
  if (value >= 95) return 'danger';
  if (value >= 85) return 'warning';
  return '';
}

function Meter({ value }) {
  const width = clamp(value);
  const tone = meterTone(width);
  return <SegmentBar value={width} size="small" tone={tone === 'danger' ? 'high' : tone === 'warning' ? 'mid' : ''} className="cdw-meter" />;
}

function MetricWidget({ label, value, detail, percent, icon: Icon = null }) {
  return (
    <div className="cdw cdw-metric">
      <div className="cdw-head">
        <span className="cdw-label">{label}</span>
        {Icon ? <Icon size={14} /> : null}
      </div>
      <strong className="cdw-value">{value}</strong>
      {detail ? <small className="cdw-detail">{detail}</small> : null}
      {percent !== undefined ? <Meter value={percent} /> : null}
    </div>
  );
}

function StatusWidget({ icon: Icon, label, value, detail, tone = null }) {
  return (
    <div className="cdw cdw-status">
      <div className="cdw-head">
        <span className="cdw-label">{label}</span>
        {tone !== null ? <span className={`cdw-dot ${tone}`} /> : (Icon ? <Icon size={14} /> : null)}
      </div>
      <strong className="cdw-value cdw-value-text">{value}</strong>
      {detail ? <small className="cdw-detail">{detail}</small> : null}
    </div>
  );
}

function statusTone(state) {
  if (state === 'online') return 'success';
  if (state === 'offline') return 'danger';
  if (state === 'disabled' || state === 'unconfigured' || state === 'degraded') return 'warning';
  return '';
}

function safeTimeZone(timezone) {
  const value = String(timezone || 'Europe/Berlin').trim() || 'Europe/Berlin';
  try {
    new Intl.DateTimeFormat('en', { timeZone: value }).format(new Date());
    return value;
  } catch (_) {
    return 'Europe/Berlin';
  }
}

function timeZoneLabel(timezone) {
  if (timezone === 'UTC') return 'UTC';
  const parts = String(timezone || '').split('/');
  return (parts[parts.length - 1] || timezone || '').replaceAll('_', ' ');
}

function stateLabel(state, de) {
  if (state === 'online') return 'Online';
  if (state === 'offline') return de ? 'Nicht erreichbar' : 'Unavailable';
  if (state === 'disabled') return de ? 'Deaktiviert' : 'Disabled';
  if (state === 'unconfigured') return de ? 'Nicht konfiguriert' : 'Not configured';
  return de ? 'Unbekannt' : 'Unknown';
}

export default function ClusterHealthWidget({ widget, cluster, system = {}, now = new Date(), preview = false, language = 'en' }) {
  const de = language === 'de';
  const type = widget?.type || 'cluster';
  const label = widget?.label || '';
  const totals = cluster?.totals || {};
  const offline = !!cluster?.error || (Number(totals.nodes || 0) > 0 && Number(totals.online || 0) < Number(totals.nodes || 0));

  if (type === 'logo') {
    if (editionBrand()?.Logo) return <div className="cdw cdw-logo"><BrandLogo /></div>;
    return (
      <div className="cdw cdw-logo" aria-label="UPC Ultimate Private Cloud">
        <strong aria-label="UPC"><UpcWord /></strong>
        <span>Ultimate Private Cloud</span>
        <small>for Proxmox VE</small>
      </div>
    );
  }

  // 1.5.149: new tiles; data from the server (system.tiles), the note text from the tile itself
  if (DISPLAY_TILE_TITLES[type]) {
    const data = type === 'note' ? { text: widget?.text || '' } : system?.tiles?.[`${type}:${widget?.clusterId || 0}`];
    const title = label || `${type === 'backups' || type === 'topguests' || type === 'network' || type === 'forecast' ? (cluster?.name ? `${cluster.name} ` : '') : ''}${DISPLAY_TILE_TITLES[type][de ? 1 : 0]}`;
    return (
      <div className={`cdw cdw-tile cdw-tile-${type}`}>
        <div className="cdw-head"><span className="cdw-label">{title}</span></div>
        {preview && data === undefined
          ? <p className="dt-empty">{de ? 'Daten erscheinen nach dem Speichern.' : 'Data appears after saving.'}</p>
          : <TileBody type={type} data={data} de={de} scope="display" editable={false} />}
      </div>
    );
  }

  if (type === 'clock') {
    const timezone = safeTimeZone(widget?.timezone);
    const is12Hour = widget?.timeFormat === '12h';
    const locale = de ? 'de-DE' : (is12Hour ? 'en-US' : 'en-GB');
    const time = now.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', hour12: is12Hour, timeZone: timezone });
    const date = now.toLocaleDateString(de ? 'de-DE' : 'en-GB', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: timezone });
    return (
      <div className="cdw cdw-clock" title={timezone}>
        <div className="cdw-head"><span className="cdw-label">{timeZoneLabel(timezone)}</span><ClockIcon size={14} /></div>
        <strong className="cdw-value">{time}</strong>
        <small className="cdw-detail">{date}</small>
      </div>
    );
  }

  if (type === 'adminagent') {
    const agent = system.adminAgent;
    const state = agent?.state || (preview ? 'online' : 'unknown');
    return <StatusWidget icon={BotIcon} label={label || agent?.name || 'Orion'} value={stateLabel(state, de)} detail={agent?.model || (de ? 'Agent-Status' : 'Agent status')} tone={statusTone(state)} />;
  }

  if (!cluster) {
    return (
      <div className="cdw cdw-missing">
        <ServerIcon size={18} />
        <strong>{label || (de ? 'Cluster wählen' : 'Choose cluster')}</strong>
        <span>{de ? 'Kein Cluster ausgewählt' : 'No cluster selected'}</span>
      </div>
    );
  }

  if (type === 'cluster') {
    const tone = cluster.error ? 'danger' : offline ? 'warning' : 'success';
    return (
      <div className={`cdw cdw-cluster ${tone}`}>
        <div className="cdw-head"><span className="cdw-label">{label || cluster.name}</span><span className={`cdw-dot ${tone}`} /></div>
        <strong className="cdw-value cdw-value-text">{cluster.error ? (de ? 'Nicht erreichbar' : 'Unavailable') : offline ? (de ? 'Beeinträchtigt' : 'Degraded') : (de ? 'Gesund' : 'Healthy')}</strong>
        <small className="cdw-detail">{totals.online || 0} / {totals.nodes || 0} {de ? 'Nodes online' : 'nodes online'}</small>
      </div>
    );
  }

  if (type === 'cpu') {
    const percent = clamp(totals.cpuPercent);
    return <MetricWidget icon={DashboardIcon} label={label || `${cluster.name} CPU`} value={`${percent.toFixed(1)}%`} detail={`${totals.online || 0} ${de ? 'Nodes online' : 'nodes online'}`} percent={percent} />;
  }

  if (type === 'memory') {
    const percent = clamp(totals.memPercent);
    return <MetricWidget icon={ServerIcon} label={label || `${cluster.name} ${de ? 'RAM' : 'Memory'}`} value={`${percent.toFixed(0)}%`} detail={`${formatDisplayBytes(totals.mem)} / ${formatDisplayBytes(totals.maxmem)}`} percent={percent} />;
  }

  if (type === 'storage') {
    const percent = clamp(totals.storagePercent);
    return <MetricWidget icon={ServerIcon} label={label || `${cluster.name} ${de ? 'Speicher' : 'Storage'}`} value={`${percent.toFixed(0)}%`} detail={`${formatDisplayBytes(totals.storageUsed)} / ${formatDisplayBytes(totals.storageTotal)}`} percent={percent} />;
  }

  if (type === 'uptime') {
    const onlineNodes = (cluster.nodes || []).filter((node) => node.status === 'online');
    const shortest = onlineNodes.length ? Math.min(...onlineNodes.map((node) => Number(node.uptime || 0))) : 0;
    return <MetricWidget icon={ClockIcon} label={label || `${cluster.name} ${de ? 'Laufzeit' : 'Uptime'}`} value={formatDisplayUptime(shortest)} detail={de ? 'Kürzeste Node-Laufzeit' : 'Shortest node uptime'} />;
  }

  if (type === 'pangolin') {
    const pangolin = cluster.pangolin || { state: 'unknown' };
    return <StatusWidget icon={LinkIcon} label={label || `${cluster.name} Pangolin`} value={stateLabel(pangolin.state, de)} detail={pangolin.baseDomain || pangolin.message || (de ? 'Veröffentlichung' : 'Publishing status')} tone={statusTone(pangolin.state)} />;
  }

  if (type === 'connectors') {
    const connectors = cluster.connectors || { total: 0, connected: 0, registered: 0 };
    const state = connectors.total > 0 && connectors.connected === connectors.total ? 'online' : connectors.connected > 0 ? 'degraded' : 'offline';
    return <StatusWidget icon={LinkIcon} label={label || `${cluster.name} Tiks`} value={`${connectors.connected || 0}/${connectors.total || 0}`} detail={`${de ? 'verbunden' : 'connected'} · ${connectors.registered || 0} ${de ? 'registriert' : 'registered'}`} tone={statusTone(state)} />;
  }

  if (type === 'selfservice' || type === 'publicaccess') {
    const enabled = type === 'selfservice'
      ? Boolean(cluster.selfServiceEnabled ?? (Number(cluster.allow_provisioning ?? cluster.selfService ?? 0) === 1))
      : Boolean(cluster.publicAccessEnabled ?? (Number(cluster.allow_publishing ?? cluster.publicAccess ?? 1) === 1));
    const title = type === 'selfservice' ? 'Self-service' : (de ? 'Öffentlicher Zugriff' : 'Public access');
    return <StatusWidget icon={type === 'selfservice' ? ServerIcon : GlobeIcon} label={label || `${cluster.name} ${title}`} value={enabled ? (de ? 'Aktiv' : 'Enabled') : (de ? 'Deaktiviert' : 'Disabled')} detail={cluster.name} tone={enabled ? 'success' : 'warning'} />;
  }

  if (type === 'services') {
    return <StatusWidget icon={ServerIcon} label={label || `${cluster.name} ${de ? 'Server' : 'servers'}`} value={String(Number(cluster.portalServices || 0))} detail={de ? 'Im Portal zugewiesen' : 'Assigned in portal'} />;
  }

  if (type === 'location') {
    return <StatusWidget icon={GlobeIcon} label={label || (de ? 'Standort' : 'Location')} value={cluster.location || '—'} detail={cluster.name} />;
  }

  if (type === 'nodes') {
    const nodes = cluster.nodes || [];
    return (
      <div className="cdw cdw-nodes">
        <div className="cdw-head">
          <span className="cdw-label">{label || `${cluster.name} ${de ? 'Nodes' : 'nodes'}`}</span>
          <span className="cdw-label cdw-count">{totals.online || 0}/{totals.nodes || 0} online</span>
        </div>
        <div className="cdw-node-list">
          {nodes.map((node) => {
            const cpu = clamp(node.cpuPercent);
            const memory = clamp(node.memPercent);
            const online = node.status === 'online';
            return (
              <div className={`cdw-node ${online ? '' : 'is-offline'}`} key={node.node}>
                <div className="cdw-node-head"><span className={`cdw-dot ${online ? 'success' : 'danger'}`} /><strong>{node.node}</strong></div>
                <div className="cdw-node-row"><span>CPU</span><b>{cpu.toFixed(0)}%</b></div>
                <Meter value={cpu} />
                <div className="cdw-node-row"><span>RAM</span><b>{memory.toFixed(0)}%</b></div>
                <Meter value={memory} />
              </div>
            );
          })}
          {!nodes.length ? <div className="cdw-node-empty">{de ? 'Keine Node-Daten' : 'No node data'}</div> : null}
        </div>
      </div>
    );
  }

  return null;
}
