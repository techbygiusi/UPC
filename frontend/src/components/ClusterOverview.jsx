import React, { useEffect, useState } from 'react';
import { adminApi } from '../services/api';
import { SectionCard } from './UiBits';
import '../styles/clusterOverview.css';

/*
 * 1.5.97: cluster modules for the overview of "Only for me" (owner, user view).
 * Cluster health with Ceph at the top, then four cluster tiles (CPU, RAM, storage, guests)
 * instead of the tiles about the own servers, then Ceph, nodes and storage. What runs on the
 * cluster (servers, apps) stays below as modules of its own.
 */

const REFRESH_MS = 30000;

export function useClusterHealth(enabled) {
  const [data, setData] = useState(null);
  useEffect(() => {
    if (!enabled) return undefined;
    let alive = true;
    let timer = null;
    const load = () => {
      adminApi.getClusterHealth()
        .then((response) => { if (alive) setData(response.data || { clusters: [] }); })
        .catch(() => { if (alive) setData((current) => current || { clusters: [], failed: true }); })
        .finally(() => { if (alive) timer = window.setTimeout(load, REFRESH_MS); });
    };
    load();
    return () => { alive = false; window.clearTimeout(timer); };
  }, [enabled]);
  // undefined = still loading (the overview waits), null = not used
  if (!enabled) return null;
  return data === null ? undefined : data;
}

const clamp = (value) => Math.min(Math.max(Number(value || 0), 0), 100);

export function formatSize(bytes) {
  const value = Number(bytes || 0);
  if (!(value > 0)) return '0 GB';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  let n = value; let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i += 1; }
  return `${n.toFixed(n >= 100 || i < 3 ? 0 : 1)} ${units[i]}`;
}

function formatRate(bytes) {
  return `${formatSize(bytes).replace(/^0 GB$/, '0 MB')}/s`;
}

function formatUptime(seconds, de) {
  const value = Math.max(0, Number(seconds || 0));
  const days = Math.floor(value / 86400);
  const hours = Math.floor((value % 86400) / 3600);
  if (days) return de ? `${days} Tage ${hours} Std` : `${days}d ${hours}h`;
  const minutes = Math.floor((value % 3600) / 60);
  return de ? `${hours} Std ${minutes} Min` : `${hours}h ${minutes}m`;
}

// 1.5.114: also used for the datastores of the Backup Servers (BackupCenter)
export function Segments({ value, small = false, neutral = false }) {
  const safe = clamp(value);
  const lit = safe > 0 ? Math.max(1, Math.round(safe / 5)) : 0;
  return (
    <span className={`coh-seg ${small ? 'is-small' : ''} ${neutral ? '' : safe >= 90 ? 'is-high' : safe >= 75 ? 'is-mid' : ''}`} aria-hidden="true">
      {Array.from({ length: 20 }, (_, i) => <i key={i} className={i < lit ? 'on' : ''} />)}
    </span>
  );
}

/** Totals over all clusters (most people have one). */
function aggregate(clusters) {
  const ok = clusters.filter((item) => !item.error && item.totals);
  const sum = (fn) => ok.reduce((total, item) => total + Number(fn(item) || 0), 0);
  const online = sum((item) => item.totals.online);
  const cpuWeighted = ok.reduce((total, item) => total + Number(item.totals.cpuPercent || 0) * Number(item.totals.online || 0), 0);
  const nodes = sum((item) => item.totals.nodes);
  const mem = sum((item) => item.totals.mem);
  const maxmem = sum((item) => item.totals.maxmem);
  const storageUsed = sum((item) => item.totals.storageUsed);
  const storageTotal = sum((item) => item.totals.storageTotal);
  const guests = {
    total: sum((item) => item.guests?.total), running: sum((item) => item.guests?.running),
    vms: sum((item) => item.guests?.vms), containers: sum((item) => item.guests?.containers)
  };
  return {
    nodes, online, cores: sum((item) => item.totals.cores),
    cpuPercent: online ? cpuWeighted / online : 0,
    mem, maxmem, memPercent: maxmem ? (mem / maxmem) * 100 : 0,
    storageUsed, storageTotal, storagePercent: storageTotal ? (storageUsed / storageTotal) * 100 : 0,
    guests
  };
}

/** Everything that needs attention, worst first. */
function findIssues(data, de) {
  const issues = [];
  (data.clusters || []).forEach((cluster) => {
    const name = data.clusters.length > 1 ? `${cluster.name}: ` : '';
    if (cluster.error) { issues.push({ tone: 'danger', text: `${name}${de ? 'Cluster nicht erreichbar' : 'cluster not reachable'}` }); return; }
    if (cluster.quorate === false) issues.push({ tone: 'danger', text: `${name}${de ? 'kein Quorum' : 'no quorum'}` });
    (cluster.nodes || []).filter((node) => node.status !== 'online').forEach((node) => issues.push({ tone: 'danger', text: `${name}${node.node} offline` }));
    const ceph = cluster.ceph;
    if (ceph) {
      if (ceph.health === 'HEALTH_ERR') issues.push({ tone: 'danger', text: `${name}Ceph HEALTH_ERR` });
      ceph.checks.forEach((check) => issues.push({ tone: check.severity === 'err' ? 'danger' : 'warning', text: `${name}Ceph: ${check.message}` }));
      if (ceph.osds.total && ceph.osds.up < ceph.osds.total) issues.push({ tone: 'danger', text: `${name}${ceph.osds.total - ceph.osds.up} OSD down` });
    }
    (cluster.nodes || []).filter((node) => node.status === 'online' && (node.memPercent >= 90 || node.rootPercent >= 90)).forEach((node) => issues.push({ tone: 'warning', text: `${name}${node.node}: ${node.memPercent >= 90 ? (de ? 'RAM fast voll' : 'RAM almost full') : (de ? 'Systemplatte fast voll' : 'system disk almost full')}` }));
    (cluster.storages || []).filter((item) => item.percent >= 85).forEach((item) => issues.push({ tone: item.percent >= 95 ? 'danger' : 'warning', text: `${name}${de ? 'Speicher' : 'Storage'} ${item.storage}${item.node ? ` (${item.node})` : ''} ${Math.round(item.percent)} %` }));
  });
  // 1.5.100: vulnerabilities at or above the threshold (nodes are never restarted automatically)
  (data.security?.alerts || []).forEach((alert) => {
    const score = Number(alert.score).toFixed(1);
    issues.push({ tone: 'danger', text: alert.reason === 'restart'
      ? (de ? `${alert.name}: Neustart nötig (Sicherheitsupdate CVSS ${score})` : `${alert.name}: restart required (security update CVSS ${score})`)
      : (de ? `${alert.name}: Schwachstelle CVSS ${score}${alert.cve ? ` (${alert.cve})` : ''}, Update installieren` : `${alert.name}: vulnerability CVSS ${score}${alert.cve ? ` (${alert.cve})` : ''}, install the update`) });
  });
  return issues.sort((a, b) => (a.tone === b.tone ? 0 : a.tone === 'danger' ? -1 : 1));
}

function HealthBand({ data, de, onOpenUpdates }) {
  const clusters = data.clusters || [];
  const issues = findIssues(data, de);
  const tone = issues.some((item) => item.tone === 'danger') ? 'danger' : issues.length ? 'warning' : 'ok';
  const total = aggregate(clusters);
  const headline = tone === 'ok'
    ? (de ? 'Alles gesund.' : 'All healthy.')
    : (de ? `${issues.length} ${issues.length === 1 ? 'Hinweis' : 'Hinweise'}` : `${issues.length} ${issues.length === 1 ? 'issue' : 'issues'}`);
  const cephs = clusters.filter((item) => item.ceph);
  const quorum = clusters.filter((item) => !item.error && item.quorate !== null && item.quorate !== undefined);
  const patches = data.patches;
  return (
    <section className={`coh-band is-${tone}`}>
      <div className="coh-band-main">
        <p className="coh-eyebrow">Cluster health</p>
        <h2>{headline}</h2>
        {issues.length ? (
          <ul className="coh-issues">
            {issues.slice(0, 4).map((item) => <li key={item.text} className={`is-${item.tone}`}>{item.text}</li>)}
            {issues.length > 4 ? <li className="is-more">{de ? `und ${issues.length - 4} weitere` : `and ${issues.length - 4} more`}</li> : null}
          </ul>
        ) : (
          <p className="coh-sub">{clusters.map((item) => item.name).join(' · ')}</p>
        )}
      </div>
      <dl className="coh-band-facts">
        <div><dt>Nodes</dt><dd className={total.online < total.nodes ? 'is-danger' : 'is-ok'}>{total.online} / {total.nodes}</dd><small>online</small></div>
        {quorum.length ? <div><dt>Quorum</dt><dd className={quorum.every((item) => item.quorate) ? 'is-ok' : 'is-danger'}>{quorum.every((item) => item.quorate) ? 'OK' : (de ? 'Verloren' : 'Lost')}</dd><small>{quorum.length > 1 ? `${quorum.length} cluster` : (quorum[0].clusterName || quorum[0].name)}</small></div> : null}
        {cephs.length ? <div><dt>Ceph</dt><dd className={cephs.some((item) => item.ceph.health === 'HEALTH_ERR') ? 'is-danger' : cephs.some((item) => item.ceph.health !== 'HEALTH_OK') ? 'is-warning' : 'is-ok'}>{cephs.map((item) => item.ceph.health.replace('HEALTH_', '')).join(' · ')}</dd><small>{cephs.reduce((sum, item) => sum + item.ceph.osds.up, 0)} / {cephs.reduce((sum, item) => sum + item.ceph.osds.total, 0)} OSD up</small></div> : null}
        {patches ? (
          <div className={onOpenUpdates ? 'is-link' : ''}>
            <dt>Updates</dt>
            <dd className={patches.restart ? 'is-danger' : patches.systems ? 'is-warning' : 'is-ok'}>{patches.systems}</dd>
            <small>{patches.restart ? (de ? `${patches.restart} Neustart nötig` : `${patches.restart} restart required`) : (de ? 'Systeme mit Updates' : 'systems with updates')}</small>
            {onOpenUpdates ? <button type="button" className="coh-cover" aria-label="Updates" onClick={onOpenUpdates} /> : null}
          </div>
        ) : null}
      </dl>
    </section>
  );
}

function MeterTile({ label, value, detail, percent, tone = '' }) {
  return (
    <div className={`stat-card coh-tile ${tone ? `tone-${tone}` : ''}`}>
      <span className="stat-label">{label}</span>
      <strong className="stat-value">{value}</strong>
      <Segments value={percent} neutral={tone === 'guests'} />
      {detail ? <small className="stat-hint">{detail}</small> : null}
    </div>
  );
}

function CephPanel({ clusters, de }) {
  const list = clusters.filter((item) => item.ceph);
  if (!list.length) return null;
  return (
    <SectionCard title="Ceph" className="coh-ceph" action={<span className={`coh-badge is-${list.some((item) => item.ceph.health === 'HEALTH_ERR') ? 'danger' : list.some((item) => item.ceph.health !== 'HEALTH_OK') ? 'warning' : 'ok'}`}>{list.map((item) => item.ceph.health).join(' · ')}</span>}>
      {list.map((cluster) => {
        const { ceph } = cluster;
        return (
          <div className="coh-ceph-cluster" key={cluster.id}>
            {list.length > 1 ? <h4>{cluster.name}</h4> : null}
            <dl className="coh-facts">
              <div><dt>OSDs</dt><dd className={ceph.osds.up < ceph.osds.total ? 'is-danger' : ''}>{ceph.osds.up} / {ceph.osds.total} up</dd><small>{ceph.osds.in} in</small></div>
              <div><dt>Placement groups</dt><dd className={ceph.pgs.activeClean < ceph.pgs.total ? 'is-warning' : ''}>{ceph.pgs.activeClean} / {ceph.pgs.total}</dd><small>active+clean</small></div>
              <div><dt>{de ? 'Monitore' : 'Monitors'}</dt><dd className={ceph.mons.quorum < ceph.mons.total ? 'is-warning' : ''}>{ceph.mons.quorum} / {ceph.mons.total}</dd><small>{de ? 'im Quorum' : 'in quorum'}</small></div>
              <div><dt>I/O</dt><dd>{formatRate(ceph.io.read)} · {formatRate(ceph.io.write)}</dd><small>{de ? 'lesen · schreiben' : 'read · write'} · {Math.round(ceph.io.readOps + ceph.io.writeOps)} IOPS</small></div>
            </dl>
            <div className="coh-ceph-usage">
              <div className="coh-row-head"><span>{de ? 'Belegt (roh)' : 'Used (raw)'}</span><strong>{formatSize(ceph.usage.used)} / {formatSize(ceph.usage.total)} · {Math.round(ceph.usage.percent)} %</strong></div>
              <Segments value={ceph.usage.percent} />
            </div>
            {ceph.checks.length ? (
              <ul className="coh-checks">{ceph.checks.map((check) => <li key={check.code} className={`is-${check.severity === 'err' ? 'danger' : 'warning'}`}><b>{check.code}</b>{check.message}</li>)}</ul>
            ) : <p className="coh-calm">{de ? 'Keine Warnungen.' : 'No warnings.'}</p>}
          </div>
        );
      })}
    </SectionCard>
  );
}

function NodesPanel({ clusters, de }) {
  const rows = clusters.flatMap((cluster) => (cluster.nodes || []).map((node) => ({ ...node, cluster: cluster.name })));
  if (!rows.length) return null;
  const many = clusters.length > 1;
  return (
    <SectionCard title="Nodes" className="coh-nodes">
      <div className="coh-node-list" role="table">
        <div className="coh-node-row is-head" role="row"><span>Node</span><span>CPU</span><span>RAM</span><span>{de ? 'System' : 'System'}</span><span>{de ? 'Laufzeit' : 'Uptime'}</span></div>
        {rows.map((node) => {
          const online = node.status === 'online';
          return (
            <div className={`coh-node-row ${online ? '' : 'is-offline'}`} role="row" key={`${node.cluster}-${node.node}`}>
              <span className="coh-node-name"><i className={online ? 'on' : 'off'} aria-hidden="true" /><strong>{node.node}</strong>{many ? <small>{node.cluster}</small> : null}</span>
              <span className="coh-node-meter"><Segments value={online ? node.cpuPercent : 0} small /><em>{online ? `${Math.round(node.cpuPercent)} %` : '—'}</em></span>
              <span className="coh-node-meter"><Segments value={online ? node.memPercent : 0} small /><em>{online ? `${Math.round(node.memPercent)} %` : '—'}</em></span>
              <span className="coh-node-meter"><Segments value={online ? node.rootPercent : 0} small /><em>{online ? `${Math.round(node.rootPercent)} %` : '—'}</em></span>
              <span className="coh-node-up">{online ? formatUptime(node.uptime, de) : 'offline'}{online && node.temperature ? <small>{Math.round(node.temperature)} °C</small> : null}</span>
            </div>
          );
        })}
      </div>
    </SectionCard>
  );
}

function StoragePanel({ clusters, de }) {
  // 1.5.113: first the local storages of the nodes (by node, then name), then the shared ones (by name)
  const text = (value) => String(value || '');
  const rows = clusters.flatMap((cluster) => (cluster.storages || []).map((item) => ({ ...item, cluster: cluster.name })))
    .sort((a, b) => (a.shared ? 1 : 0) - (b.shared ? 1 : 0)
      || text(a.cluster).localeCompare(text(b.cluster), undefined, { numeric: true })
      || (a.shared ? 0 : text(a.node).localeCompare(text(b.node), undefined, { numeric: true }))
      || text(a.storage).localeCompare(text(b.storage), undefined, { numeric: true }));
  if (!rows.length) return null;
  return (
    <SectionCard title={de ? 'Speicher' : 'Storage'} className="coh-storage">
      <div className="coh-storage-list">
        {rows.map((item) => (
          <div className="coh-storage-row" key={`${item.cluster}-${item.node}-${item.storage}`}>
            <div className="coh-row-head">
              <span><strong>{item.storage}</strong> {item.type}{item.shared ? (de ? ' · geteilt' : ' · shared') : item.node ? ` · ${item.node}` : ''}</span>
              <strong>{formatSize(item.used)} / {formatSize(item.total)}</strong>
            </div>
            <Segments value={item.percent} />
          </div>
        ))}
      </div>
    </SectionCard>
  );
}

/**
 * Module definitions for OverviewBoard. Returns [] while the data loads or when there is no cluster.
 * Types start with "cluster-" so they never clash with the modules of the own servers.
 */
export function clusterModules(data, { de, onOpenUpdates }) {
  const clusters = data?.clusters || [];
  if (!clusters.length || data?.disabled) return [];
  const total = aggregate(clusters);
  const hasCeph = clusters.some((item) => item.ceph);
  const guestsPercent = total.guests.total ? (total.guests.running / total.guests.total) * 100 : 0;
  return [
    { type: 'cluster-health', label: 'Cluster health', de: 'Cluster Health', w: 12, h: 1, render: () => <HealthBand data={data} de={de} onOpenUpdates={onOpenUpdates} /> },
    { type: 'cluster-cpu', label: 'Cluster CPU', de: 'Cluster CPU', w: 3, h: 1, render: () => <MeterTile label="CPU" value={`${Math.round(total.cpuPercent)} %`} percent={total.cpuPercent} detail={de ? `${total.cores} Kerne · ${total.online} von ${total.nodes} Nodes` : `${total.cores} cores · ${total.online} of ${total.nodes} nodes`} /> },
    { type: 'cluster-ram', label: 'Cluster RAM', de: 'Cluster RAM', w: 3, h: 1, render: () => <MeterTile label="RAM" value={`${Math.round(total.memPercent)} %`} percent={total.memPercent} detail={`${formatSize(total.mem)} / ${formatSize(total.maxmem)}`} /> },
    { type: 'cluster-storage', label: 'Cluster storage', de: 'Cluster Speicher', w: 3, h: 1, render: () => <MeterTile label={de ? 'Speicher' : 'Storage'} value={`${Math.round(total.storagePercent)} %`} percent={total.storagePercent} detail={`${formatSize(total.storageUsed)} / ${formatSize(total.storageTotal)}${hasCeph ? ' · Ceph' : ''}`} /> },
    { type: 'cluster-guests', label: 'Guests', de: 'Gäste', w: 3, h: 1, render: () => <MeterTile label={de ? 'Gäste aktiv' : 'Guests running'} value={`${total.guests.running} / ${total.guests.total}`} percent={guestsPercent} tone="guests" detail={de ? `${total.guests.vms} VMs · ${total.guests.containers} Container` : `${total.guests.vms} VMs · ${total.guests.containers} containers`} /> },
    // 1.5.98: Ceph only exists as a module when a cluster has Ceph (not even in "Customize overview")
    hasCeph ? { type: 'cluster-ceph', label: 'Ceph', de: 'Ceph', w: 6, h: 2, autoAdd: true, pair: 'cluster-nodes', render: () => <CephPanel clusters={clusters} de={de} /> } : null,
    { type: 'cluster-nodes', label: 'Nodes', de: 'Nodes', w: hasCeph ? 6 : 12, h: 2, render: () => <NodesPanel clusters={clusters} de={de} /> },
    { type: 'cluster-storages', label: 'Storage', de: 'Speicher', w: 12, h: 1, render: () => <StoragePanel clusters={clusters} de={de} /> }
  ].filter(Boolean);
}
