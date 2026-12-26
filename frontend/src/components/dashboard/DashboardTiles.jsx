import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { dashboardTilesApi, getErrorMessage, translateMessage } from '../../services/api';
import { SectionCard } from '../UiBits';
import SegmentBar from '../SegmentBar';
import { auditActionLabel } from '../../utils/auditActions';
import '../../styles/dashboardTiles.css';

/*
 * 1.5.149: new tiles for Admin › Overview, the user dashboard and the shared Dashboard.
 * The data comes from GET /admin|user/dashboard-tiles (one loader per tile on the server).
 * The tiles are not part of the standard layout: everyone switches on what they want under
 * "Customize overview". IP usage and rack only exist in "Only for me".
 */
export const ADMIN_TILES = [
  { type: 'backups', label: 'Backups', de: 'Backups', w: 4, h: 2 },
  { type: 'updates', label: 'Updates and restarts', de: 'Updates und Neustart', w: 4, h: 2 },
  { type: 'tasks', label: 'Scheduled tasks', de: 'Geplante Aufgaben', w: 4, h: 2 },
  { type: 'activity', label: 'Recent activity', de: 'Letzte Aktivität', w: 6, h: 2 },
  { type: 'availability', label: 'Availability 24 h', de: 'Verfügbarkeit 24 h', w: 6, h: 2 },
  { type: 'maintenance', label: 'Maintenance', de: 'Wartung', w: 3, h: 2 },
  { type: 'ipusage', label: 'IP usage', de: 'IP-Auslastung', w: 3, h: 2, personal: true },
  { type: 'rack', label: 'Rack', de: 'Rack', w: 3, h: 2, personal: true },
  { type: 'topguests', label: 'Top consumers', de: 'Top-Verbraucher', w: 3, h: 2 },
  { type: 'network', label: 'Network traffic', de: 'Netzwerkverkehr', w: 6, h: 2 },
  { type: 'forecast', label: 'Storage forecast', de: 'Speicher-Prognose', w: 6, h: 2 },
  { type: 'publications', label: 'Public links', de: 'Öffentliche Links', w: 4, h: 2 },
  { type: 'appupdates', label: 'App updates', de: 'App-Updates', w: 4, h: 2 },
  { type: 'note', label: 'Note', de: 'Notiz', w: 4, h: 1 }
];
export const USER_TILES = [
  { type: 'server', label: 'Server tile', de: 'Server-Kachel', w: 4, h: 2, local: true },
  { type: 'tasks', label: 'Scheduled tasks', de: 'Geplante Aufgaben', w: 4, h: 2 },
  { type: 'maintenance', label: 'Maintenance', de: 'Wartung', w: 4, h: 2 },
  { type: 'publications', label: 'Public links', de: 'Öffentliche Links', w: 4, h: 2 },
  { type: 'appupdates', label: 'App updates', de: 'App-Updates', w: 4, h: 2 }
];
// the module types of the boards get a prefix, so they never clash with older modules
export const tileModuleType = (type) => `tile-${type}`;

const REFRESH_MS = 60000;

/** Loads the data of the given tiles; `types` that are not shown are not requested. */
export function useDashboardTiles(scope, types, enabled = true) {
  const [state, setState] = useState({ tiles: {}, loaded: false });
  const key = useMemo(() => [...new Set(types)].sort().join(','), [types]);
  const load = useCallback(async () => {
    if (!key) { setState({ tiles: {}, loaded: true }); return; }
    try {
      const response = await dashboardTilesApi.get(scope, key);
      setState({ tiles: response.data?.tiles || {}, loaded: true });
    } catch (err) {
      const error = getErrorMessage(err, 'Not available');
      setState({ tiles: Object.fromEntries(key.split(',').map((type) => [`${type}:0`, { error }])), loaded: true });
    }
  }, [scope, key]);
  useEffect(() => {
    if (!enabled) return undefined;
    load();
    const timer = setInterval(() => { if (!document.hidden) load(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load, enabled]);
  return { ...state, reload: load };
}

// ---------- formatting ----------
const locale = (de) => (de ? 'de-DE' : 'en-GB');
function toDate(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return new Date(value < 1e12 ? value * 1000 : value);
  const text = String(value);
  // SQLite CURRENT_TIMESTAMP is UTC without a zone
  const date = new Date(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}(:\d{2})?$/.test(text) ? `${text.replace(' ', 'T')}Z` : text);
  return Number.isNaN(date.getTime()) ? null : date;
}
export function formatWhen(value, de, withDay = true) {
  const date = toDate(value);
  if (!date) return '';
  const today = new Date();
  const sameDay = date.toDateString() === today.toDateString();
  const time = date.toLocaleTimeString(locale(de), { hour: '2-digit', minute: '2-digit' });
  if (sameDay || !withDay) return sameDay && withDay ? `${de ? 'heute' : 'today'} ${time}` : time;
  return `${date.toLocaleDateString(locale(de), { weekday: 'short', day: '2-digit', month: '2-digit' })} ${time}`;
}
function formatSpan(ms, de) {
  const minutes = Math.max(Math.round(ms / 60000), 0);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days) return de ? `${days} T ${hours} h` : `${days} d ${hours} h`;
  if (hours) return `${hours} h ${minutes % 60} min`;
  return `${minutes} min`;
}
export function formatBytes(bytes, de) {
  const value = Math.max(Number(bytes) || 0, 0);
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const index = value > 0 ? Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1) : 0;
  const shown = value / 1024 ** index;
  return `${shown.toLocaleString(locale(de), { maximumFractionDigits: shown >= 100 || index === 0 ? 0 : 1 })} ${units[index]}`;
}
function formatBits(bytesPerSecond, de) {
  const bits = Math.max(Number(bytesPerSecond) || 0, 0) * 8;
  const units = ['bit/s', 'kbit/s', 'Mbit/s', 'Gbit/s'];
  const index = bits > 0 ? Math.min(Math.floor(Math.log(bits) / Math.log(1000)), units.length - 1) : 0;
  const shown = bits / 1000 ** index;
  return `${shown.toLocaleString(locale(de), { maximumFractionDigits: shown >= 100 || index === 0 ? 0 : 1 })} ${units[index]}`;
}
const pct = (used, total) => (Number(total) > 0 ? (Number(used) / Number(total)) * 100 : 0);
const toneOf = (percent) => (percent >= 90 ? 'high' : percent >= 75 ? 'mid' : '');
const humanAction = (action) => String(action || '').replace(/[._-]+/g, ' ').trim();

// ---------- small parts ----------
function Dot({ tone = 'ok', pulse = false }) {
  return <i className={`dt-dot is-${tone} ${pulse ? 'is-pulse' : ''}`.trim()} aria-hidden="true" />;
}
function Rows({ children }) {
  return <ul className="dt-rows">{children}</ul>;
}
function Row({ main, sub, side, tone = '', dot = null }) {
  return (
    <li className="dt-row">
      <span className="dt-row-main">{dot}<span><strong>{main}</strong>{sub ? <small>{sub}</small> : null}</span></span>
      {side !== undefined && side !== null ? <span className={`dt-row-side ${tone ? `is-${tone}` : ''}`.trim()}>{side}</span> : null}
    </li>
  );
}
function Big({ value, text }) {
  return <p className="dt-big"><strong>{value}</strong>{text ? <span>{text}</span> : null}</p>;
}
function Empty({ children }) {
  return <p className="dt-empty">{children}</p>;
}
function Meter({ label, side, value, tone }) {
  return (
    <div className="dt-meter">
      <div className="dt-meter-head"><span>{label}</span><span>{side}</span></div>
      <SegmentBar value={value} tone={tone ?? toneOf(value)} />
    </div>
  );
}
function Actions({ children }) {
  return <div className="dt-actions">{children}</div>;
}

function NetChart({ points, de }) {
  const ref = useRef(null);
  const [width, setWidth] = useState(400);
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(Math.round(entry.contentRect.width), 120)));
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  const height = 110;
  const max = Math.max(...points.map((point) => Math.max(point.in, point.out)), 1);
  const line = (key) => points.map((point, index) => `${index ? 'L' : 'M'}${((index / Math.max(points.length - 1, 1)) * width).toFixed(1)},${(height - 6 - (point[key] / max) * (height - 14)).toFixed(1)}`).join(' ');
  return (
    <div className="dt-chart" ref={ref}>
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={de ? 'Netzwerkverkehr der letzten 24 Stunden' : 'Network traffic of the last 24 hours'}>
        <path d={line('out')} className="dt-line is-out" />
        <path d={line('in')} className="dt-line is-in" />
      </svg>
    </div>
  );
}

// ---------- tile bodies ----------
function BackupsBody({ data, de }) {
  // 1.5.156: runs with warnings saved their guests; they count as done and show their reason
  const warned = data.warned || 0;
  const runs = data.ok + warned + data.failed;
  return (
    <>
      <Big value={runs || data.running ? `${data.ok + warned}/${runs}` : '0'} text={de ? 'Sicherungsläufe in 24 h ok' : 'backup runs ok in 24 h'} />
      {data.running ? <p className="dt-line-text"><Dot tone="warning" pulse />{de ? `${data.running} Lauf läuft gerade` : `${data.running} run in progress`}</p> : null}
      {(data.warnings || []).map((item) => {
        const count = item.count || 1;
        const label = de ? `${count} ${count === 1 ? 'Warnung' : 'Warnungen'}` : `${count} warning${count === 1 ? '' : 's'}`;
        const reason = (item.reasons || [])[0];
        return (
          <React.Fragment key={`w-${item.node}-${item.start}`}>
            <p className="dt-line-text"><Dot tone="warning" />{`${item.node} · ${formatWhen(item.start, de)} · ${label}`}</p>
            {reason ? <p className="dt-soft dt-reason" title={translateMessage(reason.text)}>{translateMessage(reason.text)}</p> : null}
          </React.Fragment>
        );
      })}
      {data.failures.map((item) => (
        <p className="dt-line-text" key={`${item.node}-${item.start}`}><Dot tone="danger" />{`${item.node} · ${formatWhen(item.start, de)} · ${item.status}`}</p>
      ))}
      {data.storages.map((item) => {
        const value = pct(item.used, item.total);
        return <Meter key={`${item.cluster}-${item.name}`} label={item.name} side={`${Math.round(value)} %`} value={value} />;
      })}
      {!data.jobs && !runs ? <Empty>{de ? 'Noch kein Backup-Job angelegt.' : 'No backup job set up yet.'}</Empty> : null}
      {data.nextRun ? <p className="dt-soft">{de ? 'Nächster Lauf' : 'Next run'} {formatWhen(data.nextRun, de)}</p> : null}
    </>
  );
}

function UpdatesBody({ data, de }) {
  if (data.disabled) return <Empty>{de ? 'Patchmanagement ist ausgeschaltet.' : 'Patch management is switched off.'}</Empty>;
  if (!data.nodeCount && !data.total) return <Empty>{de ? 'Noch keine Prüfung gelaufen.' : 'No check has run yet.'}</Empty>;
  return (
    <>
      <Big value={data.total} text={data.vulnerable ? (de ? `offene Updates, ${data.vulnerable} mit Sicherheitslücken` : `pending updates, ${data.vulnerable} with vulnerabilities`) : (de ? 'offene Updates' : 'pending updates')} />
      <Rows>
        {data.nodes.map((node) => (
          <Row key={`${node.cluster}-${node.name}`} dot={<Dot tone={node.reboot ? 'warning' : 'ok'} />} main={node.name}
            side={node.reboot ? (de ? 'Neustart nötig' : 'Restart needed') : node.updates ? `${node.updates} Updates` : (de ? 'aktuell' : 'up to date')}
            tone={node.reboot ? 'warning' : ''} />
        ))}
      </Rows>
      {data.guests.pending || data.guests.reboot ? (
        <p className="dt-soft">{de ? `Gäste: ${data.guests.pending} mit Updates, ${data.guests.reboot} brauchen einen Neustart` : `Guests: ${data.guests.pending} with updates, ${data.guests.reboot} need a restart`}</p>
      ) : null}
    </>
  );
}

function TasksBody({ data, de }) {
  if (!data.items.length) return <Empty>{de ? 'Keine aktiven Aufgaben.' : 'No active tasks.'}</Empty>;
  return (
    <Rows>
      {data.items.map((task) => {
        const failed = task.lastStatus && !/^(ok|success|done)$/i.test(task.lastStatus);
        return (
          <Row key={task.id} main={task.name} sub={[task.target, task.running ? (de ? 'läuft gerade' : 'running now') : formatWhen(task.nextRunAt, de)].filter(Boolean).join(' · ')}
            side={task.running ? '…' : !task.lastStatus ? (de ? 'neu' : 'new') : failed ? (de ? 'Fehler' : 'Error') : 'OK'}
            tone={task.running ? 'warning' : !task.lastStatus ? 'soft' : failed ? 'danger' : 'ok'} />
        );
      })}
    </Rows>
  );
}

function ActivityBody({ data, de }) {
  if (!data.items.length) return <Empty>{de ? 'Noch keine Einträge.' : 'No entries yet.'}</Empty>;
  return (
    <Rows>
      {data.items.map((item) => (
        <li className="dt-row dt-feed" key={item.id}>
          <span className="dt-time">{formatWhen(item.at, de)}</span>
          <span className="dt-feed-text"><strong>{item.who || 'System'}</strong> {de ? auditActionLabel(item.action, 'de') : humanAction(item.action)}{item.target ? <small>{item.target}</small> : null}</span>
        </li>
      ))}
    </Rows>
  );
}

function AvailabilityBody({ data, de }) {
  if (!data.items.length) return <Empty>{de ? 'Die Messung startet mit der nächsten Prüfung, nach einer Stunde stehen hier die ersten Werte.' : 'Measuring starts with the next check; the first values appear here after an hour.'}</Empty>;
  return (
    <>
      <div className="dt-strips">
        {data.items.map((item) => (
          <React.Fragment key={`${item.kind}-${item.label}`}>
            <span className="dt-strip-label">{item.label}</span>
            {/* the common segment bar (.upc-seg), so the strip takes the bar form of the theme (squares, dots, lines, …) */}
            <span className="upc-seg dt-strip" style={{ '--seg-count': item.hours.length }} aria-label={item.label}>
              {item.hours.map((value, index) => (
                // eslint-disable-next-line react/no-array-index-key
                <i key={index} className={value === null ? '' : value >= 0.999 ? 'on' : value >= 0.5 ? 'on is-warning' : 'on is-danger'} title={value === null ? (de ? 'keine Daten' : 'no data') : `${Math.round(value * 1000) / 10} %`} />
              ))}
            </span>
          </React.Fragment>
        ))}
      </div>
      <div className="dt-axis"><span>{de ? 'vor 24 h' : '24 h ago'}</span><span>{data.percent !== null ? `${data.percent.toLocaleString(locale(de))} % ${de ? 'erreichbar' : 'reachable'}` : ''}</span><span>{de ? 'jetzt' : 'now'}</span></div>
    </>
  );
}

function MaintenanceBody({ data, de, now }) {
  const item = data.active || data.next;
  if (!item) return <Empty>{de ? 'Keine Wartung geplant.' : 'No maintenance planned.'}</Empty>;
  const start = toDate(item.startsAt);
  const end = toDate(item.endsAt);
  return (
    <>
      <p className="dt-soft">{data.active ? (de ? 'Läuft gerade, Ende in' : 'In progress, ends in') : (de ? 'Nächstes Fenster in' : 'Next window in')}</p>
      <Big value={formatSpan((data.active ? end : start) - now, de)} />
      <p className="dt-title-line"><strong>{item.title}</strong><small>{`${formatWhen(item.startsAt, de)} ${de ? 'bis' : 'to'} ${formatWhen(item.endsAt, de, start?.toDateString() !== end?.toDateString())}`}</small></p>
      {item.message ? <p className="dt-soft">{item.message}</p> : null}
    </>
  );
}

function IpBody({ data, de }) {
  if (data.disabled) return <Empty>{de ? 'IP addresses ist ausgeschaltet.' : 'IP addresses is switched off.'}</Empty>;
  if (!data.networks.length) return <Empty>{de ? 'Noch keine Adressen eingetragen.' : 'No addresses added yet.'}</Empty>;
  return data.networks.map((item) => {
    const value = pct(item.used, item.size);
    return <Meter key={item.cidr} label={`${item.cidr}${item.vlan ? ` · VLAN ${item.vlan}` : ''}`} side={`${item.free} ${de ? 'frei' : 'free'}`} value={value} tone={value >= 90 ? 'high' : value >= 75 ? 'mid' : ''} />;
  });
}

function RackBody({ data, de }) {
  if (data.disabled) return <Empty>{de ? 'Racks sind ausgeschaltet.' : 'Racks are switched off.'}</Empty>;
  if (!data.rack) return <Empty>{de ? 'Noch kein Rack angelegt.' : 'No rack set up yet.'}</Empty>;
  const byU = new Map();
  data.items.forEach((item) => byU.set(item.position + item.size - 1, item)); // keyed by the top unit
  const rows = [];
  for (let u = data.rack.heightU; u >= 1; u -= 1) {
    const item = byU.get(u);
    const last = rows[rows.length - 1];
    if (item) { rows.push({ ...item, u }); u -= item.size - 1; } else if (last?.empty) last.from = u; else rows.push({ u, from: u, empty: true });
  }
  return (
    <>
      <div className="dt-rack">
        {rows.map((row) => (row.empty
          ? <div className="dt-u is-empty" key={row.u}>{row.from === row.u ? `U${row.u} ${de ? 'frei' : 'free'}` : `U${row.from} ${de ? 'bis' : 'to'} U${row.u} ${de ? 'frei' : 'free'}`}</div>
          : (
            <div className={`dt-u ${row.filler ? 'is-filler' : ''}`.trim()} key={row.u} style={{ '--dt-u-size': row.size }}>
              <span>{`U${row.position}`}</span>
              <strong>{row.label || row.kind}</strong>
              {row.status !== 'none' ? <Dot tone={row.status === 'ok' ? 'ok' : row.status === 'warning' ? 'warning' : 'danger'} /> : null}
            </div>
          )))}
      </div>
      <p className="dt-soft">{[data.rack.name, data.rack.location, `${data.rack.used} ${de ? 'von' : 'of'} ${data.rack.heightU} U ${de ? 'belegt' : 'used'}`].filter(Boolean).join(' · ')}</p>
    </>
  );
}

function TopBody({ data, de }) {
  if (!data.items.length) return <Empty>{de ? 'Kein Gast läuft gerade.' : 'No guest is running.'}</Empty>;
  return data.items.map((item) => <Meter key={`${item.cluster}-${item.vmid}`} label={item.name} side={`${item.cpu.toLocaleString(locale(de))} % CPU · ${Math.round(item.mem)} % RAM`} value={item.cpu} />);
}

function NetworkBody({ data, de }) {
  if (data.points.length < 2) return <Empty>{de ? 'Noch keine Messwerte von Proxmox.' : 'No measurements from Proxmox yet.'}</Empty>;
  const last = data.points[data.points.length - 1];
  return (
    <>
      <div className="dt-net-head">
        <Big value={formatBits(last.in, de)} text={de ? 'ein' : 'in'} />
        <Big value={formatBits(last.out, de)} text={de ? 'aus' : 'out'} />
      </div>
      <NetChart points={data.points} de={de} />
      <div className="dt-axis"><span>{de ? 'vor 24 h' : '24 h ago'}</span><span>{de ? 'jetzt' : 'now'}</span></div>
    </>
  );
}

function ForecastBody({ data, de }) {
  if (!data.items.length) return <Empty>{de ? 'Keine Storages gefunden.' : 'No storages found.'}</Empty>;
  return (
    <Rows>
      {data.items.map((item) => {
        const value = Math.round(pct(item.used, item.total));
        const growth = item.perDay === null ? (de ? 'zu wenig Verlauf' : 'not enough history') : `${item.perDay >= 0 ? '+' : '−'}${formatBytes(Math.abs(item.perDay), de)} ${de ? 'am Tag' : 'a day'}`;
        const side = item.daysLeft === null ? (de ? 'wächst nicht' : 'not growing') : item.daysLeft > 365 ? (de ? 'über 1 Jahr' : 'over 1 year') : (de ? `voll in ${item.daysLeft} Tagen` : `full in ${item.daysLeft} days`);
        return <Row key={`${item.cluster}-${item.name}`} main={item.name} sub={`${value} % · ${growth}`} side={side} tone={item.daysLeft !== null && item.daysLeft <= 30 ? 'danger' : item.daysLeft !== null && item.daysLeft <= 90 ? 'warning' : ''} />;
      })}
    </Rows>
  );
}

function PublicationsBody({ data, de }) {
  if (!data.items.length) return <Empty>{de ? 'Noch nichts veröffentlicht.' : 'Nothing published yet.'}</Empty>;
  return (
    <Rows>
      {data.items.map((item) => {
        const ok = item.status === 'active';
        const main = item.url ? <a href={item.url} target="_blank" rel="noreferrer">{item.address}</a> : item.address;
        return <Row key={item.id} dot={<Dot tone={ok ? 'ok' : 'danger'} />} main={main} sub={!ok && item.error ? item.error : ''} side={ok ? item.resource : (de ? 'Fehler' : 'Error')} tone={ok ? 'soft' : 'danger'} />;
      })}
    </Rows>
  );
}

function AppUpdatesBody({ data, de, onOpen }) {
  if (!data.total) return <Empty>{de ? 'Keine Apps installiert.' : 'No apps installed.'}</Empty>;
  return (
    <>
      <Rows>
        {data.items.map((item) => (
          <Row key={item.id} main={item.name} sub={item.hostname}
            side={item.updating ? (de ? 'wird aktualisiert' : 'updating') : item.available ? (item.images ? (de ? 'neue Version' : 'new version') : (de ? 'neues Rezept' : 'new recipe')) : (de ? 'aktuell' : 'up to date')}
            tone={item.updating || item.available ? 'warning' : 'ok'} />
        ))}
      </Rows>
      {onOpen ? <Actions><button type="button" className="btn-secondary btn-small" onClick={onOpen}>{de ? 'Apps öffnen' : 'Open apps'}</button></Actions> : null}
    </>
  );
}

function NoteBody({ data, de, scope, onSaved, editable = true }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(data.text || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (!editing) setText(data.text || ''); }, [data.text, editing]);
  const save = async () => {
    setBusy(true); setError('');
    try { await dashboardTilesApi.saveNote(scope, text); setEditing(false); onSaved?.(); } catch (err) { setError(getErrorMessage(err, de ? 'Die Notiz konnte nicht gespeichert werden.' : 'The note could not be saved.')); } finally { setBusy(false); }
  };
  if (editing) {
    return (
      <>
        <textarea className="dt-note-input" value={text} maxLength={1000} rows={4} onChange={(event) => setText(event.target.value)} aria-label={de ? 'Notiz' : 'Note'} />
        {error ? <p className="dt-row-side is-danger">{error}</p> : null}
        <Actions>
          <button type="button" className="btn-secondary btn-small" onClick={() => setEditing(false)} disabled={busy}>{de ? 'Abbrechen' : 'Cancel'}</button>
          <button type="button" className="btn-primary btn-small" onClick={save} disabled={busy}>{busy ? (de ? 'Speichert…' : 'Saving…') : (de ? 'Speichern' : 'Save')}</button>
        </Actions>
      </>
    );
  }
  return (
    <>
      {data.text ? <p className="dt-note">{data.text}</p> : <Empty>{de ? 'Noch keine Notiz.' : 'No note yet.'}</Empty>}
      {editable ? <Actions><button type="button" className="btn-secondary btn-small" onClick={() => setEditing(true)}>{de ? 'Bearbeiten' : 'Edit'}</button></Actions> : null}
    </>
  );
}

const BODIES = { backups: BackupsBody, updates: UpdatesBody, tasks: TasksBody, activity: ActivityBody, availability: AvailabilityBody, maintenance: MaintenanceBody, ipusage: IpBody, rack: RackBody, topguests: TopBody, network: NetworkBody, forecast: ForecastBody, publications: PublicationsBody, appupdates: AppUpdatesBody, note: NoteBody };

/** The body of a tile without a card (used by the boards and by the shared Dashboard). */
export function TileBody({ type, data, de, scope = 'admin', onOpen = null, onSaved = null, editable = true }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (type !== 'maintenance') return undefined;
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [type]);
  const Body = BODIES[type];
  if (!Body) return null;
  if (!data) return <div className="dt-loading" aria-busy="true"><SegmentBar busy size="small" /></div>;
  if (data.error) return <p className="dt-row-side is-danger">{data.error}</p>;
  return <div className={`dt-body dt-${type}`}><Body data={data} de={de} scope={scope} onOpen={onOpen} onSaved={onSaved} editable={editable} now={now} /></div>;
}

/** Board modules (OverviewBoard) for the given tiles; `open(type)` leads to the page of a tile. */
export function tileModules(definitions, { tiles, de, scope, open = null, reload = null }) {
  const targets = { backups: 'backups', updates: 'updates', tasks: 'tasks', activity: 'audit', maintenance: 'maintenance', ipusage: 'ipam', rack: 'racks', publications: scope === 'user' ? 'public-access' : 'pangolin', appupdates: 'apps' };
  return definitions.map((definition) => ({
    type: tileModuleType(definition.type),
    label: definition.label,
    de: definition.de,
    w: definition.w,
    h: definition.h,
    standard: false,
    render: () => {
      const target = open && targets[definition.type] ? () => open(targets[definition.type]) : null;
      // buttons sit at the bottom right of the card, never beside or under the heading
      const footer = target && definition.type !== 'appupdates' ? <Actions><button type="button" className="btn-secondary btn-small" onClick={target}>{de ? 'Öffnen' : 'Open'}</button></Actions> : null;
      return (
        <SectionCard title={de ? definition.de : definition.label} className={`dt-card dt-card-${definition.type}`}>
          <TileBody type={definition.type} data={tiles[`${definition.type}:0`]} de={de} scope={scope} onOpen={definition.type === 'appupdates' ? target : null} onSaved={reload} />
          {footer}
        </SectionCard>
      );
    }
  }));
}

// ---------- server tile of the user dashboard (data from the resources the page already has) ----------
const SERVER_KEY = 'upc-dashboard-server-tile';
export function ServerTile({ resources, de, onDetails, onConsole, onPower }) {
  const [selected, setSelected] = useState(() => { try { return localStorage.getItem(SERVER_KEY) || ''; } catch (_) { return ''; } });
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const list = resources || [];
  const resource = list.find((item) => String(item.id) === String(selected)) || list[0] || null;
  const pick = (value) => { setSelected(value); try { localStorage.setItem(SERVER_KEY, value); } catch (_) { /* private mode */ } };
  const ip = resource ? (resource.manualIp || resource.primaryIp || resource.ip || '') : '';
  const copy = async () => {
    try { await navigator.clipboard.writeText(ip); setMessage(de ? 'IP kopiert' : 'IP copied'); } catch (_) { setMessage(''); }
    setTimeout(() => setMessage(''), 1600);
  };
  const power = async (action) => {
    setBusy(action); setMessage('');
    try { await onPower(resource.id, action); } catch (err) { setMessage(getErrorMessage(err, de ? 'Aktion fehlgeschlagen.' : 'Action failed.')); } finally { setBusy(''); }
  };
  if (!resource) return <SectionCard title={de ? 'Server-Kachel' : 'Server tile'} className="dt-card dt-card-server"><Empty>{de ? 'Noch keine Server.' : 'No servers yet.'}</Empty></SectionCard>;
  const running = String(resource.status || '').toLowerCase() === 'running';
  const rawCpu = Number(resource.cpu || 0);
  const cpu = rawCpu <= 1 ? Math.min(Math.max(rawCpu * 100, 0), 100) : Math.min(rawCpu, 100);
  const memUsed = Number(resource.mem || 0);
  const memTotal = Number(resource.maxmem || 0);
  const caps = resource.capabilities || {};
  const select = list.length > 1 ? (
    <select className="dt-select" value={String(resource.id)} onChange={(event) => pick(event.target.value)} aria-label={de ? 'Server wählen' : 'Choose server'}>
      {list.map((item) => <option key={item.id} value={String(item.id)}>{item.name || `VMID ${item.containerId}`}</option>)}
    </select>
  ) : null;
  return (
    <SectionCard title={resource.name || `VMID ${resource.containerId}`} action={select} className="dt-card dt-card-server">
      <div className="dt-body dt-server">
        <p className="dt-line-text"><Dot tone={running ? 'ok' : 'off'} />{running ? (de ? 'läuft' : 'running') : (de ? 'gestoppt' : 'stopped')}
          <span className="dt-soft">{[resource.type === 'qemu' ? 'VM' : 'LXC', resource.containerId, resource.node].filter(Boolean).join(' · ')}</span>
          {ip ? <button type="button" className="dt-ip" onClick={copy} title={de ? 'IP kopieren' : 'Copy IP'}>{ip}</button> : null}
        </p>
        <Meter label="CPU" side={running ? `${Math.round(cpu)} %` : '—'} value={running ? cpu : 0} />
        {memTotal ? <Meter label="RAM" side={running ? `${formatBytes(memUsed, de)} / ${formatBytes(memTotal, de)}` : '—'} value={running ? pct(memUsed, memTotal) : 0} /> : null}
        {message ? <p className="dt-soft">{message}</p> : null}
        <Actions>
          <button type="button" className="btn-secondary btn-small" onClick={() => onDetails(resource.id)}>{de ? 'Details' : 'Details'}</button>
          {caps.canConsole && running ? <button type="button" className="btn-secondary btn-small" onClick={() => onConsole(resource.id)}>{de ? 'Konsole' : 'Console'}</button> : null}
          {caps.canPower !== false && running ? <button type="button" className="btn-secondary btn-small" disabled={!!busy} onClick={() => power('reboot')}>{busy === 'reboot' ? '…' : (de ? 'Neustart' : 'Restart')}</button> : null}
          {caps.canPower !== false ? (running
            ? <button type="button" className="btn-primary btn-small" disabled={!!busy} onClick={() => power('shutdown')}>{busy === 'shutdown' ? '…' : 'Stop'}</button>
            : <button type="button" className="btn-primary btn-small" disabled={!!busy} onClick={() => power('start')}>{busy === 'start' ? '…' : 'Start'}</button>) : null}
        </Actions>
      </div>
    </SectionCard>
  );
}
