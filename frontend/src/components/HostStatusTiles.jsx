import React, { useEffect, useState } from 'react';
import { adminApi } from '../services/api';
import SegmentBar from './SegmentBar';
import { formatBytes } from './dashboard/DashboardTiles';
import { ServerIcon, BoltIcon, FolderIcon } from './Icons';

// 1.5.157: three tiles at the top of Portal settings, without a heading: are all UPC services up,
// CPU and RAM of the UPC server, free storage of the data folder. Refreshed every 15 seconds.
// HOST_STATUS=0 in .env hides them (the API answers { disabled: true }).

const REFRESH_MS = 15000;
const tone = (value) => (value >= 90 ? 'high' : value >= 70 ? 'mid' : '');
const pct = (value) => (value === null || value === undefined ? '—' : `${Math.round(Number(value) || 0)} %`);

const SERVICE_NAMES = {
  backend: ['Backend', 'Backend'],
  database: ['Database', 'Datenbank'],
  frontend: ['Web interface', 'Weboberfläche'],
  guacd: ['Remote desktop', 'Remote Desktop'],
  updater: ['Updater', 'Updater']
};

function Tile({ icon: IconComponent, label, children, className = '' }) {
  return (
    <div className={`host-status-tile ${className}`.trim()}>
      <div className="host-status-head">
        <span className="host-status-icon"><IconComponent size={16} /></span>
        <span className="host-status-label">{label}</span>
      </div>
      {children}
    </div>
  );
}

export default function HostStatusTiles({ language }) {
  const de = language === 'de';
  const [data, setData] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let timer = null;
    const load = () => {
      adminApi.getHostStatus()
        .then((response) => { if (active) { setData(response.data || null); setFailed(false); } })
        .catch(() => { if (active) setFailed(true); })
        .finally(() => { if (active) timer = setTimeout(load, REFRESH_MS); });
    };
    load();
    return () => { active = false; clearTimeout(timer); };
  }, []);

  if (data?.disabled) return null;
  if (!data && !failed) {
    return (
      <div className="host-status-tiles is-loading" aria-busy="true">
        {[0, 1, 2].map((key) => <div key={key} className="host-status-tile"><span className="spinner" /></div>)}
      </div>
    );
  }
  if (!data) return null;

  const services = Array.isArray(data.services) ? data.services : [];
  const counted = services.filter((service) => service.state !== 'off');
  const down = counted.filter((service) => service.state !== 'ok');
  const allOk = down.length === 0;
  const name = (service) => (SERVICE_NAMES[service.key] || [service.name, service.name])[de ? 1 : 0];
  const stateText = (state) => (state === 'ok' ? (de ? 'Läuft' : 'Running') : state === 'off' ? (de ? 'Aus' : 'Off') : (de ? 'Gestört' : 'Down'));

  // 1.5.160: null = UPC runs in an LXC it cannot find in the connected clusters, so there is no usage to show
  const cpu = data.cpu?.percent ?? null;
  const mem = data.memory || {};
  const memPct = mem.percent ?? null;
  const disk = data.storage;
  const diskPct = disk && disk.total ? (disk.used / disk.total) * 100 : 0;
  const cores = Number(data.cpu?.cores) || 0;

  return (
    <div className="host-status-tiles" aria-label={de ? 'Zustand des UPC-Servers' : 'State of the UPC server'}>
      <Tile icon={ServerIcon} label={de ? 'Dienste' : 'Services'} className={allOk ? 'is-ok' : 'is-down'}>
        <strong className="host-status-value">
          {allOk
            ? (de ? 'Alle laufen' : 'All running')
            : (de ? `${down.length} von ${counted.length} gestört` : `${down.length} of ${counted.length} down`)}
        </strong>
        <ul className="host-status-services">
          {services.map((service) => (
            <li key={service.key} className={`is-${service.state}`} title={stateText(service.state)}>
              <i aria-hidden="true" />
              <span>{name(service)}</span>
              <em>{stateText(service.state)}</em>
            </li>
          ))}
        </ul>
      </Tile>

      <Tile icon={BoltIcon} label={de ? 'CPU und RAM' : 'CPU and RAM'}>
        <div className="host-status-meters">
          <div className="host-status-meter">
            <div className="host-status-meter-head">
              <span>CPU{cores ? ` · ${cores} ${de ? (cores === 1 ? 'Kern' : 'Kerne') : (cores === 1 ? 'core' : 'cores')}` : ''}</span>
              <strong>{pct(cpu)}</strong>
            </div>
            <SegmentBar value={cpu} tone={tone(cpu)} label="CPU" />
          </div>
          <div className="host-status-meter">
            <div className="host-status-meter-head">
              <span>RAM{mem.total ? ` · ${memPct === null ? '' : `${formatBytes(mem.used, de)} / `}${formatBytes(mem.total, de)}` : ''}</span>
              <strong>{pct(memPct)}</strong>
            </div>
            <SegmentBar value={memPct} tone={tone(memPct)} label="RAM" />
          </div>
          {cpu === null ? <p className="host-status-note">{de ? 'Auslastung unbekannt: Der Server des Portals wurde in den verbundenen Clustern nicht gefunden.' : 'Usage unknown: the server of the portal was not found in the connected clusters.'}</p> : null}
        </div>
      </Tile>

      <Tile icon={FolderIcon} label={de ? 'Freier Speicher' : 'Free storage'}>
        {disk ? (
          <>
            <strong className="host-status-value">{formatBytes(disk.free, de)}</strong>
            <div className="host-status-meter">
              <div className="host-status-meter-head">
                <span>{de ? `frei von ${formatBytes(disk.total, de)}` : `free of ${formatBytes(disk.total, de)}`}</span>
                <strong>{de ? `${pct(diskPct)} belegt` : `${pct(diskPct)} used`}</strong>
              </div>
              <SegmentBar value={diskPct} tone={tone(diskPct)} label={de ? 'Belegter Speicher' : 'Used storage'} />
            </div>
          </>
        ) : <strong className="host-status-value">—</strong>}
      </Tile>
    </div>
  );
}
