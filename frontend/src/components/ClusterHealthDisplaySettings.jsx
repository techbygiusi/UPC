import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import PillTabs from './PillTabs';
import { adminApi, displayApi, getErrorMessage } from '../services/api';
import ClusterHealthWidget from './ClusterHealthWidget';
import { InlineNotice, SectionCard } from './UiBits';
import { DashboardIcon, ServerIcon, ClockIcon, LinkIcon, GlobeIcon, BotIcon, CopyIcon, OpenExternalIcon, RefreshIcon } from './Icons';
import PortalSelect from './PortalSelect';
import { useAuth } from '../context/AuthContext'; // 1.5.149: IP usage and rack only in "Only for me"
// 1.5.55: built like Pangolin and the other tabs (tabs, cards with rows), not like Settings.
function Row({ label, hint, children }) {
  return <div className="pg-row"><span className="pg-row-text"><strong>{label}</strong>{hint ? <small>{hint}</small> : null}</span><div className="pg-row-control">{children}</div></div>;
}
import { DashboardStage } from '../pages/ClusterHealthDisplay';
import { DASHBOARD_PRESETS, stageSize, suggestedColumns } from '../utils/dashboardStage';
import '../styles/app-panels.css';
import '../styles/customDashboard.css';

// 1.5.51: "Custom Dashboard" (former Health Display). Free resolution and grid, tiles of any
// size, one neon look, optional public share link.
const DRAG_THRESHOLD = 6;
const DEFAULT_TIME_ZONE = 'Europe/Berlin';
const DEFAULT_TIME_FORMAT = '24h';
const FALLBACK_TIME_ZONES = [
  'UTC',
  'Europe/Berlin',
  'Europe/London',
  'Europe/Paris',
  'Europe/Rome',
  'Europe/Vienna',
  'Europe/Zurich',
  'America/New_York',
  'America/Chicago',
  'America/Denver',
  'America/Los_Angeles',
  'America/Toronto',
  'America/Sao_Paulo',
  'Asia/Dubai',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney'
];

const TIME_ZONE_OPTIONS = (() => {
  let supported = [];
  try {
    supported = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  } catch (_) {
    supported = [];
  }
  return Array.from(new Set([...FALLBACK_TIME_ZONES, ...supported])).sort((a, b) => {
    if (a === DEFAULT_TIME_ZONE) return -1;
    if (b === DEFAULT_TIME_ZONE) return 1;
    if (a === 'UTC') return -1;
    if (b === 'UTC') return 1;
    return a.localeCompare(b);
  });
})();

const WIDGET_TYPES = [
  { type: 'cluster', label: 'Cluster health', de: 'Cluster-Zustand', hint: 'Overall cluster and node state', hintDe: 'Zustand von Cluster und Nodes', w: 4, h: 1, icon: DashboardIcon },
  { type: 'logo', label: 'UPC logo', de: 'UPC-Logo', hint: 'Logo of the console', hintDe: 'Logo der Konsole', w: 2, h: 1, icon: DashboardIcon, global: true },
  { type: 'cpu', label: 'CPU', de: 'CPU', hint: 'Current cluster CPU usage', hintDe: 'Aktuelle CPU-Auslastung des Clusters', w: 2, h: 1, icon: ServerIcon },
  { type: 'memory', label: 'Memory', de: 'RAM', hint: 'Current cluster memory usage', hintDe: 'Aktuelle RAM-Auslastung des Clusters', w: 2, h: 1, icon: ServerIcon },
  { type: 'storage', label: 'Storage', de: 'Speicher', hint: 'Cluster storage utilization', hintDe: 'Belegung des Cluster-Speichers', w: 2, h: 1, icon: ServerIcon },
  { type: 'uptime', label: 'Uptime', de: 'Laufzeit', hint: 'Shortest online node uptime', hintDe: 'Kürzeste Laufzeit eines Nodes', w: 2, h: 1, icon: ClockIcon },
  { type: 'nodes', label: 'Nodes', de: 'Nodes', hint: 'Node list with CPU and RAM', hintDe: 'Node-Liste mit CPU und RAM', w: 8, h: 1, icon: DashboardIcon },
  { type: 'pangolin', label: 'Pangolin', de: 'Pangolin', hint: 'Pangolin API and publishing status', hintDe: 'Pangolin-API und Veröffentlichungen', w: 2, h: 1, icon: LinkIcon },
  { type: 'services', label: 'Portal services', de: 'Dienste', hint: 'Services assigned to this cluster', hintDe: 'Dienste auf diesem Cluster', w: 2, h: 1, icon: ServerIcon },
  { type: 'location', label: 'Location', de: 'Standort', hint: 'Configured cluster location', hintDe: 'Eingestellter Standort des Clusters', w: 2, h: 1, icon: GlobeIcon },
  { type: 'connectors', label: 'Tiks', de: 'Tiks', hint: 'Connected Tiks', hintDe: 'Verbundene Tiks', w: 2, h: 1, icon: LinkIcon },
  { type: 'selfservice', label: 'Self-service', de: 'Self-service', hint: 'Self-service provisioning status', hintDe: 'Stand der Self-service-Bereitstellung', w: 2, h: 1, icon: ServerIcon },
  { type: 'publicaccess', label: 'Public access', de: 'Öffentlicher Zugriff', hint: 'Publishing permission status', hintDe: 'Freigabe für Veröffentlichungen', w: 2, h: 1, icon: GlobeIcon },
  { type: 'adminagent', label: 'Orion', de: 'Orion', hint: 'Orion agent reachability', hintDe: 'Erreichbarkeit des Orion-Agents', w: 2, h: 1, icon: BotIcon, global: true },
  { type: 'clock', label: 'Clock', de: 'Uhr', hint: 'Local time', hintDe: 'Lokale Uhrzeit', w: 2, h: 1, icon: ClockIcon, global: true },
  // 1.5.149: new tiles
  { type: 'backups', label: 'Backups', de: 'Backups', hint: 'Backup runs of the last 24 hours and backup storage', hintDe: 'Sicherungsläufe der letzten 24 Stunden und Backup-Speicher', w: 3, h: 2, icon: ServerIcon },
  { type: 'updates', label: 'Updates and restarts', de: 'Updates und Neustart', hint: 'Pending updates and nodes that need a restart', hintDe: 'Offene Updates und Nodes, die einen Neustart brauchen', w: 3, h: 2, icon: ServerIcon, global: true },
  { type: 'availability', label: 'Availability 24 h', de: 'Verfügbarkeit 24 h', hint: 'One strip per node and connection, one segment per hour', hintDe: 'Ein Streifen je Node und Verbindung, ein Segment pro Stunde', w: 4, h: 2, icon: DashboardIcon, global: true },
  { type: 'maintenance', label: 'Maintenance', de: 'Wartung', hint: 'Next maintenance window with countdown', hintDe: 'Nächstes Wartungsfenster mit Countdown', w: 2, h: 2, icon: ClockIcon, global: true },
  { type: 'ipusage', label: 'IP usage', de: 'IP-Auslastung', hint: 'Free addresses per network (Only for me)', hintDe: 'Freie Adressen je Netz (Only for me)', w: 2, h: 2, icon: GlobeIcon, global: true, personal: true },
  { type: 'rack', label: 'Rack', de: 'Rack', hint: 'The first rack with a status light per component (Only for me)', hintDe: 'Das erste Rack mit Statuslicht je Komponente (Only for me)', w: 2, h: 3, icon: ServerIcon, global: true, personal: true },
  { type: 'topguests', label: 'Top consumers', de: 'Top-Verbraucher', hint: 'The five guests with the highest load', hintDe: 'Die fünf Gäste mit der höchsten Last', w: 2, h: 2, icon: DashboardIcon },
  { type: 'network', label: 'Network traffic', de: 'Netzwerkverkehr', hint: 'Traffic of all nodes in the last 24 hours', hintDe: 'Verkehr aller Nodes der letzten 24 Stunden', w: 4, h: 2, icon: LinkIcon },
  { type: 'forecast', label: 'Storage forecast', de: 'Speicher-Prognose', hint: 'When a storage gets full', hintDe: 'Wann ein Storage voll ist', w: 4, h: 2, icon: ServerIcon },
  { type: 'note', label: 'Note', de: 'Notiz', hint: 'Own text, for example for a wall screen', hintDe: 'Eigener Text, etwa für einen Wandbildschirm', w: 3, h: 1, icon: DashboardIcon, global: true }
];
const GLOBAL_TYPES = new Set(WIDGET_TYPES.filter((item) => item.global).map((item) => item.type));
const MIN_SIZE = { nodes: { w: 2, h: 1 }, cluster: { w: 2, h: 1 } };

function newId() {
  return `board-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
function rectsOverlap(a, b) {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}
function clampNumber(value, min, max) {
  return Math.max(min, Math.min(max, Number(value) || 0));
}
function canPlace(widgets, candidate, grid, ignoreId = null) {
  if (candidate.x < 0 || candidate.y < 0 || candidate.x + candidate.w > grid.columns || candidate.y + candidate.h > grid.rows) return false;
  return !widgets.some((item) => item.id !== ignoreId && rectsOverlap(item, candidate));
}
function findNearestPosition(widgets, w, h, grid, targetX = 0, targetY = 0, ignoreId = null) {
  if (w > grid.columns || h > grid.rows) return null;
  const tx = clampNumber(targetX, 0, grid.columns - w);
  const ty = clampNumber(targetY, 0, grid.rows - h);
  let best = null;
  for (let y = 0; y <= grid.rows - h; y += 1) {
    for (let x = 0; x <= grid.columns - w; x += 1) {
      if (!canPlace(widgets, { x, y, w, h }, grid, ignoreId)) continue;
      const distance = ((x - tx) ** 2) + ((y - ty) ** 2);
      if (!best || distance < best.distance) best = { x, y, distance };
    }
  }
  return best ? { x: best.x, y: best.y } : null;
}
function minSize(type) {
  return MIN_SIZE[type] || { w: 1, h: 1 };
}
/** Fit all tiles into a (new) grid; tiles that find no place are left out and counted. */
function reflow(widgets, grid) {
  const placed = [];
  let dropped = 0;
  for (const widget of widgets) {
    const min = minSize(widget.type);
    const w = clampNumber(widget.w, Math.min(min.w, grid.columns), grid.columns);
    const h = clampNumber(widget.h, Math.min(min.h, grid.rows), grid.rows);
    const position = findNearestPosition(placed, w, h, grid, widget.x, widget.y);
    if (position) placed.push({ ...widget, w, h, ...position });
    else dropped += 1;
  }
  return { widgets: placed, dropped };
}
function normalizeWidget(widget) {
  return {
    ...widget,
    ...(widget.type === 'clock' ? { timezone: widget.timezone || DEFAULT_TIME_ZONE, timeFormat: widget.timeFormat === '12h' ? '12h' : DEFAULT_TIME_FORMAT } : {}),
    ...(widget.type === 'note' ? { text: String(widget.text || '') } : {})
  };
}
function buildStarterLayout(clusterId) {
  const clock = { type: 'clock', clusterId: null, label: '', timezone: DEFAULT_TIME_ZONE, timeFormat: DEFAULT_TIME_FORMAT };
  if (!clusterId) return [
    { id: newId(), type: 'logo', clusterId: null, label: '', x: 0, y: 0, w: 2, h: 1 },
    { id: newId(), ...clock, x: 6, y: 0, w: 2, h: 1 }
  ];
  return [
    { id: newId(), type: 'cluster', clusterId, label: '', x: 0, y: 0, w: 4, h: 1 },
    { id: newId(), type: 'logo', clusterId: null, label: '', x: 4, y: 0, w: 2, h: 1 },
    { id: newId(), ...clock, x: 6, y: 0, w: 2, h: 1 },
    { id: newId(), type: 'cpu', clusterId, label: '', x: 0, y: 1, w: 2, h: 1 },
    { id: newId(), type: 'memory', clusterId, label: '', x: 2, y: 1, w: 2, h: 1 },
    { id: newId(), type: 'storage', clusterId, label: '', x: 4, y: 1, w: 2, h: 1 },
    { id: newId(), type: 'uptime', clusterId, label: '', x: 6, y: 1, w: 2, h: 1 },
    { id: newId(), type: 'nodes', clusterId, label: '', x: 0, y: 2, w: 8, h: 2 }
  ];
}
function definitionFor(type) {
  return WIDGET_TYPES.find((item) => item.type === type) || null;
}
function presetValue(config) {
  const value = `${config.width}x${config.height}`;
  return DASHBOARD_PRESETS.some((preset) => preset.value === value) ? value : 'custom';
}
function sizeOptions(max, min = 1) {
  return Array.from({ length: Math.max(0, max - min + 1) }, (_, index) => index + min);
}

// Gives the editor the grid element of the stage (for pointer positions).
function GridProbe({ gridRef }) {
  const probe = useRef(null);
  useLayoutEffect(() => { gridRef.current = probe.current?.parentElement || null; });
  return <span ref={probe} hidden />;
}

export default function ClusterHealthDisplaySettings({ clusters = [], clusterStats = [], language = 'en' }) {
  const de = language === 'de';
  const { user } = useAuth();
  const personalMode = user?.portalMode === 'personal';
  const frameRef = useRef(null);
  const gridRef = useRef(null);
  const pointerRef = useRef(null);
  const [config, setConfig] = useState({ enabled: true, public: false, shareToken: '', title: 'Custom Dashboard', language: 'en', refreshSeconds: 10, columns: 8, rows: 4, width: 800, height: 480, widgets: [] });
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('layout');
  const [saving, setSaving] = useState(false);
  const [selectedId, setSelectedId] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [dragPreview, setDragPreview] = useState(null);
  const [activeDragId, setActiveDragId] = useState('');
  const [liveDisplayData, setLiveDisplayData] = useState({ clusters: [], system: {} });
  const [savedJson, setSavedJson] = useState('');
  const [frameWidth, setFrameWidth] = useState(800);
  const [customSize, setCustomSize] = useState(null);
  const [now, setNow] = useState(new Date());
  const [paletteQuery, setPaletteQuery] = useState('');
  const grid = { columns: Number(config.columns) || 8, rows: Number(config.rows) || 4 };

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const response = await adminApi.getClusterHealthDisplay();
        if (!active) return;
        const loaded = response.data?.config || {};
        const widgets = Array.isArray(loaded.widgets) && loaded.widgets.length
          ? loaded.widgets.map(normalizeWidget)
          : buildStarterLayout(clusters[0]?.id ? Number(clusters[0].id) : null);
        setConfig({ ...loaded, title: loaded.title === 'Cluster Health' ? 'Custom Dashboard' : loaded.title, widgets });
        setSavedJson(JSON.stringify(loaded));
      } catch (err) {
        if (active) setError(getErrorMessage(err, 'Dashboard configuration could not be loaded.'));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, [clusters]);

  useEffect(() => {
    let active = true;
    const loadLive = async () => {
      try {
        const response = await displayApi.getClusterHealth();
        if (!active) return;
        setLiveDisplayData({ clusters: Array.isArray(response.data?.clusters) ? response.data.clusters : [], system: { ...(response.data?.system || {}), tiles: response.data?.tiles || {} } });
      } catch (_) { /* cluster stats from the admin page stay as fallback */ }
    };
    loadLive();
    const timer = window.setInterval(loadLive, 10000);
    const clock = window.setInterval(() => setNow(new Date()), 1000);
    return () => { active = false; window.clearInterval(timer); window.clearInterval(clock); };
  }, []);

  useLayoutEffect(() => {
    const element = frameRef.current;
    if (!element) return undefined;
    const update = () => setFrameWidth(element.clientWidth || 800);
    update();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    observer?.observe(element);
    return () => observer?.disconnect();
  }, [loading, tab]);

  const selected = config.widgets.find((widget) => widget.id === selectedId) || null;
  const statsById = useMemo(() => {
    const metadata = new Map(clusters.map((item) => [Number(item.id), item]));
    const liveById = new Map((liveDisplayData.clusters || []).map((item) => [Number(item.id), item]));
    const result = new Map();
    const ids = new Set([...clusterStats.map((item) => Number(item.id)), ...metadata.keys()]);
    for (const clusterId of ids) {
      const meta = metadata.get(clusterId) || {};
      const item = clusterStats.find((entry) => Number(entry.id) === clusterId) || {};
      const live = liveById.get(clusterId) || {};
      result.set(clusterId, {
        ...meta, ...item, ...live,
        id: clusterId,
        name: live.name || item.name || meta.name || `Cluster ${clusterId}`,
        nodes: Array.isArray(live.nodes) ? live.nodes : (Array.isArray(item.nodes) ? item.nodes : []),
        totals: live.totals || item.totals || {},
        selfServiceEnabled: live.selfServiceEnabled ?? item.selfServiceEnabled ?? (Number(meta.allow_provisioning ?? 0) === 1),
        publicAccessEnabled: live.publicAccessEnabled ?? item.publicAccessEnabled ?? (Number(meta.allow_publishing ?? 1) === 1)
      });
    }
    return result;
  }, [clusterStats, clusters, liveDisplayData.clusters]);

  const stage = stageSize(config);
  const scale = Math.min(1.6, frameWidth / stage.width);

  const applyGrid = (patch) => {
    setConfig((current) => {
      const nextGrid = { columns: Number(patch.columns ?? current.columns) || 8, rows: Number(patch.rows ?? current.rows) || 4 };
      const { widgets, dropped } = reflow(current.widgets, nextGrid);
      if (dropped) setError(de ? `${dropped} Kachel(n) passen nicht mehr ins Raster und wurden entfernt.` : `${dropped} tile(s) no longer fit the grid and were removed.`);
      else setError('');
      return { ...current, ...patch, ...nextGrid, widgets };
    });
  };

  const setResolution = (width, height) => {
    const w = clampNumber(width, 320, 7680);
    const h = clampNumber(height, 240, 4320);
    setCustomSize((current) => (current ? { w, h } : current));
    applyGrid({ width: w, height: h, columns: suggestedColumns(w, h, config.rows) });
  };

  const updateWidget = (widgetId, patch) => setConfig((current) => ({ ...current, widgets: current.widgets.map((item) => item.id === widgetId ? { ...item, ...patch } : item) }));

  const addWidget = (definition, preferred = null) => {
    const w = Math.min(definition.w, grid.columns);
    const h = Math.min(definition.h, grid.rows);
    const position = findNearestPosition(config.widgets, w, h, grid, preferred?.x || 0, preferred?.y || 0);
    if (!position) {
      setError(de ? 'Im Raster ist kein freier Platz für diese Kachel.' : 'There is no free space for this tile in the grid.');
      return;
    }
    const widget = {
      id: newId(), type: definition.type, clusterId: definition.global ? null : (Number(clusters[0]?.id) || null), label: '',
      ...position, w, h,
      ...(definition.type === 'clock' ? { timezone: DEFAULT_TIME_ZONE, timeFormat: DEFAULT_TIME_FORMAT } : {}),
      ...(definition.type === 'note' ? { text: '' } : {})
    };
    setConfig((current) => ({ ...current, widgets: [...current.widgets, widget] }));
    setSelectedId(widget.id);
    setError('');
  };

  const cellAt = (clientX, clientY) => {
    const rect = gridRef.current?.getBoundingClientRect();
    if (!rect) return null;
    if (clientX < rect.left || clientX > rect.right || clientY < rect.top || clientY > rect.bottom) return null;
    return {
      x: clampNumber(Math.floor(((clientX - rect.left) / rect.width) * grid.columns), 0, grid.columns - 1),
      y: clampNumber(Math.floor(((clientY - rect.top) / rect.height) * grid.rows), 0, grid.rows - 1)
    };
  };

  // palette: click adds, drag drops at the pointer
  const paletteDown = (event, definition) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    pointerRef.current = { kind: 'palette', pointerId: event.pointerId, definition, startX: event.clientX, startY: event.clientY, dragging: false };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const paletteMove = (event) => {
    const drag = pointerRef.current;
    if (!drag || drag.kind !== 'palette' || drag.pointerId !== event.pointerId) return;
    if (!drag.dragging && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_THRESHOLD) return;
    drag.dragging = true;
    const cell = cellAt(event.clientX, event.clientY);
    const w = Math.min(drag.definition.w, grid.columns);
    const h = Math.min(drag.definition.h, grid.rows);
    const position = cell ? findNearestPosition(config.widgets, w, h, grid, cell.x, cell.y) : null;
    drag.preview = position ? { ...position, w, h } : null;
    setDragPreview(drag.preview);
  };
  const paletteUp = (event) => {
    const drag = pointerRef.current;
    if (!drag || drag.kind !== 'palette' || drag.pointerId !== event.pointerId) return;
    if (!drag.dragging) addWidget(drag.definition);
    else if (drag.preview) addWidget(drag.definition, drag.preview);
    pointerRef.current = null;
    setDragPreview(null);
  };

  // tiles: drag moves, the corner handle resizes
  const tileDown = (event, widget, mode = 'move') => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.stopPropagation();
    const cell = cellAt(event.clientX, event.clientY) || { x: widget.x, y: widget.y };
    pointerRef.current = { kind: mode, pointerId: event.pointerId, widgetId: widget.id, startX: event.clientX, startY: event.clientY, offsetX: cell.x - widget.x, offsetY: cell.y - widget.y, dragging: false };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setSelectedId(widget.id);
  };
  const tileMove = (event) => {
    const drag = pointerRef.current;
    if (!drag || (drag.kind !== 'move' && drag.kind !== 'resize') || drag.pointerId !== event.pointerId) return;
    if (!drag.dragging && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_THRESHOLD) return;
    drag.dragging = true;
    setActiveDragId(drag.widgetId);
    const widget = config.widgets.find((item) => item.id === drag.widgetId);
    const cell = cellAt(event.clientX, event.clientY);
    if (!widget || !cell) return;
    if (drag.kind === 'move') {
      const position = findNearestPosition(config.widgets, widget.w, widget.h, grid, cell.x - drag.offsetX, cell.y - drag.offsetY, widget.id);
      if (position && (position.x !== widget.x || position.y !== widget.y)) updateWidget(widget.id, position);
    } else {
      const min = minSize(widget.type);
      const w = clampNumber(cell.x - widget.x + 1, Math.min(min.w, grid.columns), grid.columns - widget.x);
      const h = clampNumber(cell.y - widget.y + 1, Math.min(min.h, grid.rows), grid.rows - widget.y);
      if ((w !== widget.w || h !== widget.h) && canPlace(config.widgets, { x: widget.x, y: widget.y, w, h }, grid, widget.id)) updateWidget(widget.id, { w, h });
    }
  };
  const tileUp = (event) => {
    const drag = pointerRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    pointerRef.current = null;
    setActiveDragId('');
  };

  const changeSelectedSize = (patch) => {
    if (!selected) return;
    const w = Number(patch.w ?? selected.w);
    const h = Number(patch.h ?? selected.h);
    const position = findNearestPosition(config.widgets, w, h, grid, Math.min(selected.x, grid.columns - w), Math.min(selected.y, grid.rows - h), selected.id);
    if (!position) {
      setError(de ? 'Für diese Größe ist im Raster nicht genug freier Platz.' : 'There is not enough free space in the grid for this size.');
      return;
    }
    updateWidget(selected.id, { w, h, ...position });
    setError('');
  };

  const removeWidget = (widgetId) => {
    setConfig((current) => ({ ...current, widgets: current.widgets.filter((item) => item.id !== widgetId) }));
    if (selectedId === widgetId) setSelectedId('');
  };

  const nudge = (event, widget) => {
    if (event.key === 'Delete') { event.preventDefault(); removeWidget(widget.id); return; }
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!step) return;
    event.preventDefault();
    const x = widget.x + step[0];
    const y = widget.y + step[1];
    if (canPlace(config.widgets, { ...widget, x, y }, grid, widget.id)) updateWidget(widget.id, { x, y });
  };

  const persist = async (body, regenerate = false) => {
    setSaving(true);
    setNotice('');
    setError('');
    try {
      const response = regenerate ? await adminApi.newClusterHealthShareToken() : await adminApi.updateClusterHealthDisplay(body);
      const saved = response.data?.config ? { ...response.data.config, widgets: (response.data.config.widgets || []).map(normalizeWidget) } : body;
      if (regenerate) setConfig((current) => ({ ...current, shareToken: saved.shareToken }));
      else {
        setConfig(saved);
        setSavedJson(JSON.stringify(saved));
      }
      setNotice(regenerate ? (de ? 'Neuer Link erstellt. Der alte Link funktioniert nicht mehr.' : 'New link created. The old link no longer works.') : (de ? 'Dashboard gespeichert.' : 'Dashboard saved.'));
    } catch (err) {
      setError(getErrorMessage(err, 'Dashboard could not be saved.'));
    } finally {
      setSaving(false);
    }
  };

  if (loading) return <div className="panel-card cluster-health-builder-loading">{de ? 'Dashboard wird geladen…' : 'Loading dashboard…'}</div>;

  const shareUrl = config.shareToken ? `${window.location.origin}/board/${config.shareToken}` : '';
  const viewUrl = `${window.location.origin}/board`;
  const linkUrl = config.public && shareUrl ? shareUrl : viewUrl;
  const dirty = savedJson !== JSON.stringify(config);
  const preset = customSize ? 'custom' : presetValue(config);
  const selectedMin = selected ? minSize(selected.type) : { w: 1, h: 1 };
  const saveButton = <button type="button" className="btn-primary" onClick={() => persist({ ...config, enabled: true })} disabled={saving || !dirty}>{saving ? (de ? 'Speichert…' : 'Saving…') : (de ? 'Dashboard speichern' : 'Save dashboard')}</button>;
  const saveRow = <div className="form-actions pg-actions">{saveButton}</div>;

  return (
    <div className="cluster-health-builder-page cd-builder pangolin-classic">
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

      <div className="pg-status">
        <span className={`status-badge ${config.public ? 'success' : 'neutral'}`}>{config.public ? (de ? 'Geteilt' : 'Shared') : (de ? 'Nicht geteilt' : 'Not shared')}</span>
        <span>{config.width} × {config.height}</span>
        <span>{grid.columns} × {grid.rows} {de ? 'Raster' : 'grid'}</span>
      </div>
      <PillTabs className="pg-tabs" label="Dashboard" language={de ? 'de' : 'en'} tabs={[['layout', 'Layout', 'Layout'], ['display', 'Anzeige', 'Display'], ['share', 'Teilen', 'Sharing']].map(([key, deLabel, enLabel]) => ({ key, label: de ? deLabel : enLabel }))} active={tab} onChange={setTab} />

      {tab === 'display' ? (
        <SectionCard title={de ? 'Anzeige' : 'Display'} subtitle={de ? 'Titel, Sprache, Aktualisierung und die Auflösung des Bildschirms, auf dem das Dashboard läuft.' : 'Title, language, refresh and the resolution of the screen the dashboard runs on.'} className="pg-card cd-settings cd-display-card">
          <div className="pg-rows">
            <Row label={de ? 'Titel' : 'Title'} hint={de ? 'Steht oben auf dem Dashboard.' : 'Shown at the top of the dashboard.'}>
              <input value={config.title || ''} maxLength={80} onChange={(event) => setConfig((current) => ({ ...current, title: event.target.value }))} />
            </Row>
            <Row label={de ? 'Sprache' : 'Language'} hint={de ? 'Sprache der Kacheln.' : 'Language of the tiles.'}>
              <PortalSelect value={config.language || 'en'} onChange={(event) => setConfig((current) => ({ ...current, language: event.target.value }))}>
                <option value="en">English</option>
                <option value="de">Deutsch</option>
              </PortalSelect>
            </Row>
            <Row label={de ? 'Aktualisierung' : 'Refresh'} hint={de ? 'Wie oft die Werte neu geladen werden.' : 'How often the values reload.'}>
              <PortalSelect value={config.refreshSeconds || 10} onChange={(event) => setConfig((current) => ({ ...current, refreshSeconds: Number(event.target.value) }))}>
                {[5, 10, 15, 30, 60].map((seconds) => <option value={seconds} key={seconds}>{seconds}s</option>)}
              </PortalSelect>
            </Row>
            <Row label={de ? 'Auflösung' : 'Resolution'} hint={de ? 'Das Dashboard füllt genau dieses Format, die Kacheln passen sich an.' : 'The dashboard fills exactly this format, the tiles adapt.'}>
              <PortalSelect value={preset} onChange={(event) => {
                if (event.target.value === 'custom') { setCustomSize({ w: config.width, h: config.height }); return; }
                setCustomSize(null);
                const [w, h] = event.target.value.split('x').map(Number);
                setResolution(w, h);
              }}>
                {DASHBOARD_PRESETS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                <option value="custom">{de ? 'Eigene Auflösung' : 'Custom resolution'}</option>
              </PortalSelect>
            </Row>
            {preset === 'custom' ? (
              <Row label={de ? 'Eigene Auflösung' : 'Custom resolution'} hint={de ? 'Breite × Höhe in Pixeln (320 bis 7680 × 240 bis 4320).' : 'Width × height in pixels (320 to 7680 × 240 to 4320).'}>
                <div className="cd-inline-fields">
                  <input inputMode="numeric" aria-label={de ? 'Breite' : 'Width'} value={customSize?.w ?? config.width} onChange={(event) => setCustomSize((current) => ({ h: config.height, ...(current || {}), w: event.target.value.replace(/\D/g, '') }))} onBlur={() => customSize && setResolution(customSize.w, customSize.h)} />
                  <span>×</span>
                  <input inputMode="numeric" aria-label={de ? 'Höhe' : 'Height'} value={customSize?.h ?? config.height} onChange={(event) => setCustomSize((current) => ({ w: config.width, ...(current || {}), h: event.target.value.replace(/\D/g, '') }))} onBlur={() => customSize && setResolution(customSize.w, customSize.h)} />
                </div>
              </Row>
            ) : null}
            <Row label={de ? 'Raster' : 'Grid'} hint={de ? 'Spalten × Zeilen. Bei neuer Auflösung passen sich die Spalten an.' : 'Columns × rows. A new resolution adapts the columns.'}>
              <div className="cd-inline-fields">
                <PortalSelect aria-label={de ? 'Spalten' : 'Columns'} value={grid.columns} onChange={(event) => applyGrid({ columns: Number(event.target.value) })}>
                  {sizeOptions(24).map((value) => <option key={value} value={value}>{value}</option>)}
                </PortalSelect>
                <span>×</span>
                <PortalSelect aria-label={de ? 'Zeilen' : 'Rows'} value={grid.rows} onChange={(event) => applyGrid({ rows: Number(event.target.value) })}>
                  {sizeOptions(16).map((value) => <option key={value} value={value}>{value}</option>)}
                </PortalSelect>
              </div>
            </Row>
          </div>
          {saveRow}
        </SectionCard>
      ) : null}

      {tab === 'share' ? (
        <SectionCard title={de ? 'Teilen' : 'Sharing'} subtitle={de ? 'Ohne Teilen sehen nur angemeldete Administratoren das Dashboard. Mit Teilen öffnet jeder mit dem Link das Dashboard, ohne Anmeldung und nur zum Ansehen.' : 'Without sharing only signed in administrators see the dashboard. With sharing anyone with the link can view it, without signing in and read only.'} className="pg-card cd-settings">
          <div className="pg-rows">
            <Row label={de ? 'Öffentlich teilen' : 'Share publicly'} hint={de ? 'Gilt nach dem Speichern.' : 'Applies after saving.'}>
              <button type="button" role="switch" aria-checked={!!config.public} aria-label={de ? 'Öffentlich teilen' : 'Share publicly'} className={`toggle-clean ${config.public ? 'active' : ''}`} onClick={() => setConfig((current) => ({ ...current, public: !current.public }))}><span /></button>
            </Row>
            <Row label="Link" hint={config.public ? (shareUrl ? (de ? 'Für Kiosk-Bildschirme und Freunde. Ein neuer Link macht den alten ungültig.' : 'For kiosk screens and friends. A new link turns the old one off.') : (de ? 'Der Link entsteht beim Speichern.' : 'The link is created when you save.')) : (de ? 'Nur für Administratoren, mit Anmeldung.' : 'For administrators only, with sign in.')}>
              <div className="cd-share-link">
                <code className="upc-copy cd-share-value" data-no-i18n="true" aria-label="Link">{linkUrl}</code>
                <a className="btn-secondary" href={linkUrl} target="_blank" rel="noreferrer"><OpenExternalIcon size={15} />{de ? 'Öffnen' : 'Open'}</a>
                {config.public && shareUrl ? <button type="button" className="btn-secondary" disabled={saving} onClick={() => persist(config, true)}><RefreshIcon size={15} />{de ? 'Neuer Link' : 'New link'}</button> : null}
              </div>
            </Row>
          </div>
          {saveRow}
        </SectionCard>
      ) : null}

      {tab === 'layout' ? (
        // 1.5.149: drei Spalten gleicher Höhe. Links die Kacheln zum Hinzufügen
        // (Suche, Raster aus Symbolen, ohne Scrollleiste), mittig die Vorschau, rechts die gewählte Kachel
        // mit Größe, „Entfernen“ und „Dashboard speichern“. Unter 1180 px untereinander, die Kacheln als Reihe.
        <div className="cd-editor-workspace cd-editor-v2">
          <aside className="section-card cd-palette-card" aria-label={de ? 'Kacheln' : 'Tiles'}>
            <h3 className="cd-pane-title">{de ? 'Kacheln' : 'Tiles'}</h3>
            <input className="cd-palette-search" value={paletteQuery} onChange={(event) => setPaletteQuery(event.target.value)} placeholder={de ? 'Kachel suchen…' : 'Search tiles…'} aria-label={de ? 'Kachel suchen' : 'Search tiles'} />
            <div className="cd-palette">
              {WIDGET_TYPES.filter((definition) => personalMode || !definition.personal).filter((definition) => {
                const q = paletteQuery.trim().toLowerCase();
                return !q || `${definition.label} ${definition.de || ''}`.toLowerCase().includes(q);
              }).map((definition) => {
                const Icon = definition.icon;
                const used = config.widgets.some((widget) => widget.type === definition.type);
                return (
                  <button type="button" className={`cd-palette-item ${used ? 'is-used' : ''}`} key={definition.type} title={de ? (definition.hintDe || definition.hint) : definition.hint} onPointerDown={(event) => paletteDown(event, definition)} onPointerMove={paletteMove} onPointerUp={paletteUp} onPointerCancel={() => { pointerRef.current = null; setDragPreview(null); }}>
                    <span className="cd-palette-icon"><Icon size={16} /></span>
                    <strong>{de ? definition.de : definition.label}</strong>
                  </button>
                );
              })}
            </div>
          </aside>
          <div className="cd-stage-pane">
            <div className="cd-editor-meta">
              <span><strong>{config.width} × {config.height}</strong> · {grid.columns} × {grid.rows} {de ? 'Raster' : 'grid'} · {config.widgets.length} {de ? 'Kacheln' : 'tiles'}</span>
              <button type="button" className="btn-secondary btn-small" onClick={() => { setConfig((current) => ({ ...current, widgets: reflow(buildStarterLayout(Number(clusters[0]?.id) || null), grid).widgets })); setSelectedId(''); }}>{de ? 'Standardlayout' : 'Default layout'}</button>
            </div>
            <div ref={frameRef} className="cd-editor-frame" style={{ height: Math.round(stage.height * scale) }}>
              <div style={{ transform: `scale(${scale})`, transformOrigin: 'top left', width: stage.width, height: stage.height }}>
                <DashboardStage config={config} clusters={[]} system={{}} now={now} cells>
                  <GridProbe gridRef={gridRef} />
                  {dragPreview ? <div className="cd-drop" style={{ gridColumn: `${dragPreview.x + 1} / span ${dragPreview.w}`, gridRow: `${dragPreview.y + 1} / span ${dragPreview.h}` }} /> : null}
                  {config.widgets.map((widget) => (
                    <div
                      key={widget.id}
                      className={`cd-card ${selectedId === widget.id ? 'selected' : ''} ${activeDragId === widget.id ? 'dragging' : ''}`}
                      style={{ gridColumn: `${widget.x + 1} / span ${widget.w}`, gridRow: `${widget.y + 1} / span ${widget.h}` }}
                      tabIndex="0"
                      role="button"
                      aria-label={`${definitionFor(widget.type)?.label || widget.type} ${widget.w} × ${widget.h}`}
                      onPointerDown={(event) => tileDown(event, widget, 'move')}
                      onPointerMove={tileMove}
                      onPointerUp={tileUp}
                      onPointerCancel={tileUp}
                      onKeyDown={(event) => nudge(event, widget)}
                      onFocus={() => setSelectedId(widget.id)}
                    >
                      <ClusterHealthWidget widget={widget} cluster={statsById.get(Number(widget.clusterId))} system={liveDisplayData.system || {}} now={now} preview language={config.language || language} />
                      {selectedId === widget.id ? <span className="cd-resize" aria-hidden="true" onPointerDown={(event) => tileDown(event, widget, 'resize')} onPointerMove={tileMove} onPointerUp={tileUp} onPointerCancel={tileUp} /> : null}
                    </div>
                  ))}
                </DashboardStage>
              </div>
            </div>
            <p className="hint-text cd-editor-hint">{de ? 'Kacheln links antippen oder ins Raster ziehen. Verschieben per Ziehen, Größe über die Ecke unten rechts oder rechts im Fenster, Entf entfernt.' : 'Tap tiles on the left or drag them into the grid. Drag to move, resize with the bottom right corner or on the right, Delete removes.'}</p>
          </div>
          <aside className="section-card cd-inspector" aria-label={de ? 'Ausgewählte Kachel' : 'Selected tile'}>
            {selected ? (() => {
              const definition = definitionFor(selected.type);
              const Icon = definition?.icon || DashboardIcon;
              const seg = (key, current, max, min, suffix) => (max > 12 ? (
                <PortalSelect value={current} onChange={(event) => changeSelectedSize({ [key]: Number(event.target.value) })}>{sizeOptions(max, min).map((value) => <option key={value} value={value}>{value}{suffix}</option>)}</PortalSelect>
              ) : (
                <div className="cd-size-seg" role="radiogroup" aria-label={key === 'w' ? (de ? 'Breite' : 'Width') : (de ? 'Höhe' : 'Height')}>
                  {Array.from({ length: max }, (_, index) => index + 1).map((value) => (
                    <button key={value} type="button" role="radio" aria-checked={value === current} className={value === current ? 'is-active' : ''} disabled={value < min} onClick={() => changeSelectedSize({ [key]: value })}>{value}{suffix}</button>
                  ))}
                </div>
              ));
              return (
                <>
                  <div className="cd-inspector-head">
                    <span className="cd-palette-icon"><Icon size={16} /></span>
                    <div><strong>{de ? definition?.de : definition?.label}</strong><small>{selected.w} × {selected.h}h · {de ? 'Spalte' : 'Column'} {selected.x + 1}, {de ? 'Zeile' : 'Row'} {selected.y + 1}</small></div>
                  </div>
                  <div className="cd-inspector-fields">
                    {!GLOBAL_TYPES.has(selected.type) ? (
                      <label><span>Cluster</span><PortalSelect value={selected.clusterId || ''} onChange={(event) => updateWidget(selected.id, { clusterId: Number(event.target.value) || null })}><option value="">—</option>{clusters.map((cluster) => <option value={cluster.id} key={cluster.id}>{cluster.name}</option>)}</PortalSelect></label>
                    ) : null}
                    {selected.type === 'clock' ? (
                      <>
                        <label><span>{de ? 'Zeitzone' : 'Time zone'}</span><PortalSelect value={selected.timezone || DEFAULT_TIME_ZONE} onChange={(event) => updateWidget(selected.id, { timezone: event.target.value })}>{TIME_ZONE_OPTIONS.map((timezone) => <option value={timezone} key={timezone}>{timezone.replaceAll('_', ' ')}</option>)}</PortalSelect></label>
                        <label><span>{de ? 'Zeitformat' : 'Time format'}</span><PortalSelect value={selected.timeFormat === '12h' ? '12h' : DEFAULT_TIME_FORMAT} onChange={(event) => updateWidget(selected.id, { timeFormat: event.target.value })}><option value="24h">24h</option><option value="12h">12h (AM/PM)</option></PortalSelect></label>
                      </>
                    ) : null}
                    {selected.type === 'note' ? <label className="cd-note-field"><span>Text</span><textarea value={selected.text || ''} maxLength={600} rows={4} onChange={(event) => updateWidget(selected.id, { text: event.target.value })} /></label> : null}
                    {selected.type !== 'logo' ? <label><span>{de ? 'Eigener Titel' : 'Custom label'}</span><input value={selected.label || ''} maxLength={80} onChange={(event) => updateWidget(selected.id, { label: event.target.value })} placeholder="Optional" /></label> : null}
                    <div className="cd-inspector-field"><span>{de ? 'Breite' : 'Width'}</span>{seg('w', selected.w, grid.columns, Math.min(selectedMin.w, grid.columns), '')}</div>
                    <div className="cd-inspector-field"><span>{de ? 'Höhe' : 'Height'}</span>{seg('h', selected.h, grid.rows, Math.min(selectedMin.h, grid.rows), 'h')}<small>{de ? 'Kacheln nebeneinander enden auf derselben Linie.' : 'Tiles side by side end on the same line.'}</small></div>
                  </div>
                  <div className="form-actions cd-inspector-actions">
                    <button type="button" className="btn-danger" onClick={() => removeWidget(selected.id)}>{de ? 'Entfernen' : 'Remove'}</button>
                    {saveButton}
                  </div>
                </>
              );
            })() : (
              <>
                <h3 className="cd-pane-title">{de ? 'Kachel' : 'Tile'}</h3>
                <p className="hint-text cd-inspector-empty">{de ? 'Kachel im Raster antippen, um sie einzustellen oder zu entfernen.' : 'Tap a tile in the grid to set it up or remove it.'}</p>
                <div className="form-actions cd-inspector-actions">{saveButton}</div>
              </>
            )}
          </aside>
        </div>
      ) : null}
    </div>
  );
}
