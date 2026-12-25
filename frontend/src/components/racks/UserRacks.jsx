import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { userApi, getErrorMessage } from '../../services/api';
import { EmptyState, InlineNotice } from '../UiBits';
import Modal from '../Modal';
import PortalSelect from '../PortalSelect';
import { CloseIcon } from '../Icons';

/**
 * 1.5.69: Racks. Plan racks with a front and a rear view. Components come from a fixed
 * catalog; on a computer they are dragged into the rack, on a phone (and on a computer
 * too) a tap on a component and then on a free height unit places it. Components hold
 * devices: clusters, nodes, servers or own objects. Every change is saved right away.
 * 1.5.145: front and rear stand side by side without a card around them. A tap on a free unit
 * opens the install dialog (component with preview, label, devices), a tap on a component the
 * edit dialog. The height of a unit follows the window: 18 units always fit on the screen.
 * 1.5.149: half or full depth is chosen in the install dialog already.
 */
const CATEGORIES = [
  ['compute', 'Compute', 'Compute'],
  ['network', 'Network', 'Netzwerk'],
  ['power', 'Power', 'Strom'],
  ['management', 'Management', 'Management'],
  ['shelf', 'Shelves', 'Ablagen'],
  ['filler', 'Filler', 'Blenden']
];

function componentName(kind, de) {
  const [type, size] = String(kind).split('-');
  const u = size.toUpperCase();
  const names = {
    server: `${u} Server`,
    pc2: `2× PC (${u})`,
    pc3: `3× PC (${u})`,
    router: `${u} Router`,
    switch: `${u} Switch`,
    patch: `${u} Patch Panel`,
    cable: `${u} ${de ? 'Kabelführung' : 'Cable Mgmt'}`,
    ups: `${u} ${de ? 'USV' : 'UPS'}`,
    pdu: `${u} PDU`,
    kvm: `${u} KVM`,
    shelf: `${u} ${de ? 'Ablage' : 'Shelf'}`,
    blank: `${u} ${de ? 'Blende' : 'Blank'}`
  };
  return names[type] || kind;
}

// 1.5.78: these components may take the full depth of the rack (switch in the editor)
const canFullDepth = (kind) => /^(server|shelf|pc2|pc3|router|ups|kvm)-/.test(kind || '');

/**
 * 1.5.125: hardware on the front plate, drawn like the rack on the start page of the website.
 * Pure decoration: the lights show no real state. PCs and shelves show one tile per place with
 * the first letters of its device.
 */
const blink = (index) => `${(1.3 + ((index * 7) % 30) / 10).toFixed(1)}s`; // fixed per position, so nothing jumps on a render
const monogram = (name) => String(name || '').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2).toUpperCase();
const cells = (count, render) => Array.from({ length: count }, (_, index) => render(index));

function RackHardware({ kind, size, names }) {
  const type = kind.split('-')[0];
  const plain = (className, count) => <span className={`rack-hw ${className}`} aria-hidden="true">{cells(count, (i) => <span key={i} />)}</span>;
  if (type === 'server') {
    return <span className={`rack-hw hw-bays ${size === 1 ? 'flat' : ''}`} aria-hidden="true">{cells(size === 1 ? 8 : 10, (i) => <span key={i} style={{ '--t': blink(i) }} />)}</span>;
  }
  if (type === 'switch' || type === 'patch') {
    const lit = (i) => type === 'switch' && (i * 5) % 17 < 6; // a third of the ports, spread out
    return <span className={`rack-hw hw-ports ${type === 'patch' ? 'empty' : ''}`} aria-hidden="true">{cells(24 * size, (i) => <span key={i} className={lit(i) ? `on ${i % 2 ? 'busy' : ''}` : ''} style={{ '--t': blink(i) }} />)}</span>;
  }
  if (type === 'router') {
    return <span className="rack-hw hw-wave" aria-hidden="true">{cells(20, (i) => <span key={i} style={{ '--h': `${6 + Math.round(Math.abs(Math.sin(i * 1.3)) * 20)}px`, '--t': `${(0.5 + (i % 5) * 0.17).toFixed(2)}s` }} />)}</span>;
  }
  // 1.5.127: a shelf is a plain board: no lights and no ports, its devices stand in the text
  if (type === 'shelf') return null;
  if (type === 'pc2' || type === 'pc3') {
    return <span className={`rack-hw hw-tiles ${size > 1 ? 'tall' : ''}`} aria-hidden="true">{names.map((name, i) => <span key={i} className={name ? 'on' : ''}>{monogram(name)}</span>)}</span>;
  }
  if (type === 'ups') return plain('hw-bars', 18);
  if (type === 'pdu') return plain('hw-outlets', 8 * size);
  if (type === 'kvm') return <span className="rack-hw hw-screen" aria-hidden="true">&gt;_</span>;
  return plain('hw-vents', 22); // cable management and blanks
}

const newId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function deviceKey(device) {
  if (!device) return '';
  return device.type === 'custom' ? 'custom' : `${device.type}|${device.ref}`;
}

const RACK_HEIGHTS = [6, 9, 12, 16, 24, 42];
const FIT_UNITS = 18; // 1.5.145: up to this height the rack fits on the screen without scrolling
const BASE_ROW = 44; // the drawing is made for this unit height, --rk-s scales it

export default function UserRacks({ language = 'en' }) {
  const de = language === 'de';
  const L = (deText, enText) => (de ? deText : enText);
  const [racks, setRacks] = useState([]);
  const [components, setComponents] = useState([]);
  const [devices, setDevices] = useState({ clusters: [], nodes: [], resources: [] });
  const [selectedId, setSelectedId] = useState(null);
  const [side, setSide] = useState('front');
  const [placing, setPlacing] = useState(null); // { moveId } a component that gets a new place
  const [picker, setPicker] = useState(null); // install dialog: { side, unit, cat, kind, fullDepth, label, devices, query }
  const [draft, setDraft] = useState(null); // edit dialog: copy of the component, saved with Save
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [hint, setHint] = useState('');
  const [rackForm, setRackForm] = useState(null);
  const [formError, setFormError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [dragOver, setDragOver] = useState(null);
  const [hoverUnit, setHoverUnit] = useState(null);
  const [linkDraft, setLinkDraft] = useState(null); // 1.5.74: name of an own object to connect
  const [rowPx, setRowPx] = useState(BASE_ROW);
  const saveTimer = useRef(null);
  const hintTimer = useRef(null);
  const stageRef = useRef(null);
  const footRef = useRef(null);
  const [dual, setDual] = useState(true);

  const load = useCallback(async () => {
    try {
      const response = await userApi.getRacks();
      const list = response.data?.racks || [];
      setRacks(list);
      setComponents(response.data?.components || []);
      setSelectedId((current) => (list.some((rack) => rack.id === current) ? current : list[0]?.id || null));
      setError('');
    } catch (err) {
      setError(getErrorMessage(err, L('Die Racks konnten nicht geladen werden.', 'The racks could not be loaded.')));
    } finally {
      setLoading(false);
    }
  }, [de]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    userApi.getRackDevices().then((response) => setDevices({ clusters: [], nodes: [], resources: [], ...(response.data || {}) })).catch(() => null);
  }, []);
  useEffect(() => () => { window.clearTimeout(saveTimer.current); window.clearTimeout(hintTimer.current); }, []);

  const rack = racks.find((item) => item.id === selectedId) || null;
  const byKind = useMemo(() => new Map(components.map((item) => [item.kind, item])), [components]);
  const items = rack?.items || [];

  // front and rear side by side when the page is wide enough, otherwise one side with a switch
  useEffect(() => {
    const node = stageRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => setDual(entry.contentRect.width >= 900));
    observer.observe(node);
    return () => observer.disconnect();
  }, [selectedId, loading]);

  // 1.5.145: the unit height follows the window. Up to 18 U the rack fits between its label and
  // the buttons below; a smaller rack gets the same unit height, a taller one scrolls.
  useEffect(() => {
    const measure = () => {
      const frame = stageRef.current?.querySelector('.rack-frame');
      if (!frame || !rack) return;
      let top = 0;
      for (let el = frame; el; el = el.offsetParent) top += el.offsetTop;
      const below = (footRef.current?.offsetHeight || 42) + 100; // status line, buttons and the space under them
      const avail = window.innerHeight - top - below - 2 * 8 - 2;
      let touch = false;
      try { touch = window.matchMedia('(pointer: coarse)').matches; } catch (_) { /* noop */ }
      const next = Math.max(touch ? 32 : 24, Math.floor(avail / Math.max(FIT_UNITS, rack.heightU))); // a finger needs a bit more
      setRowPx((value) => (value === next ? value : next));
    };
    measure();
    window.addEventListener('resize', measure);
    const timer = window.setTimeout(measure, 300);
    return () => { window.removeEventListener('resize', measure); window.clearTimeout(timer); };
  }, [rack?.id, rack?.heightU, loading, dual, error]); // eslint-disable-line react-hooks/exhaustive-deps

  // Escape ends moving a component
  useEffect(() => {
    if (!placing) return undefined;
    const onKey = (event) => { if (event.key === 'Escape') setPlacing(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [placing]);

  const showHint = (text) => {
    setHint(text);
    window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setHint(''), 2600);
  };

  // every change is saved (short delay so quick changes go out together, or at once)
  const commit = (nextItems, { now = false, silent = false } = {}) => {
    if (!rack) return;
    const next = { ...rack, items: nextItems };
    setRacks((current) => current.map((item) => (item.id === rack.id ? next : item)));
    window.clearTimeout(saveTimer.current);
    const save = async () => {
      try {
        await userApi.updateRack(next.id, { items: next.items });
        if (!silent) showHint(L('Gespeichert', 'Saved'));
      } catch (err) {
        setError(getErrorMessage(err, L('Das Rack konnte nicht gespeichert werden.', 'The rack could not be saved.')));
        load();
      }
    };
    if (now) save();
    else saveTimer.current = window.setTimeout(save, 350);
  };

  // is the range [position, position + size - 1] on this side free (ignoring one item)?
  // 1.5.78: a full depth component also takes the same units on the other side
  const fits = (position, size, ignoreId = null, onSide = side, full = false) => {
    if (!rack || position < 1 || position + size - 1 > rack.heightU) return false;
    return !items.some((item) => {
      if (item.id === ignoreId) return false;
      if (item.side !== onSide && !full && !(item.fullDepth && canFullDepth(item.kind))) return false;
      const other = byKind.get(item.kind)?.size || 1;
      return position <= item.position + other - 1 && item.position <= position + size - 1;
    });
  };
  const sizeOf = (kind) => byKind.get(kind)?.size || 1;
  const range = (position, size) => (size > 1 ? `U${position}–${position + size - 1}` : `U${position}`);
  const sideName = (value) => (value === 'rear' ? L('Rückseite', 'Rear') : L('Vorderseite', 'Front'));

  // moving: the unit under the pointer is the top of the component; if that does not fit, it becomes the bottom
  const targetFor = (unit, request = placing, onSide = side) => {
    if (!rack || !request || !unit) return null;
    const moving = request.moveId ? items.find((item) => item.id === request.moveId) : null;
    const kind = request.kind || moving?.kind;
    const component = byKind.get(kind);
    if (!component) return null;
    const full = !!(moving?.fullDepth && canFullDepth(kind));
    const candidates = [unit - component.size + 1, unit];
    const position = candidates.find((value) => fits(value, component.size, request.moveId || null, onSide, full)) || null;
    const shown = position || Math.max(1, Math.min(unit - component.size + 1, rack.heightU - component.size + 1));
    return { kind, component, position, shown };
  };

  const placeAt = (unit, request = placing, onSide = side) => {
    setHoverUnit(null);
    const target = targetFor(unit, request, onSide);
    if (!target || !request?.moveId) return;
    const { component, position } = target;
    if (!position) { showHint(L('Dort ist nicht genug Platz.', 'Not enough space there.')); return; }
    commit(items.map((item) => (item.id === request.moveId ? { ...item, position, side: onSide } : item)), { now: true, silent: true });
    showHint(L(`Verschoben nach ${range(position, component.size)}`, `Moved to ${range(position, component.size)}`));
    setPlacing(null);
  };

  // removing a component also removes the connections to it
  const removeItem = (id) => {
    commit(items.filter((item) => item.id !== id).map((item) => ((item.links || []).some((link) => link.type === 'item' && link.ref === id)
      ? { ...item, links: item.links.filter((link) => !(link.type === 'item' && link.ref === id)) }
      : item)), { now: true, silent: true });
    showHint(L('Komponente entfernt', 'Component removed'));
    setDraft(null);
  };

  const openRackForm = (target) => {
    setFormError('');
    setConfirmDelete(false);
    setRackForm(target ? { id: target.id, name: target.name, heightU: String(target.heightU), location: target.location || '' } : { name: '', heightU: '42', location: '' });
  };

  const saveRackForm = async (event) => {
    event.preventDefault();
    setFormError('');
    const heightU = Number(rackForm.heightU);
    try {
      if (rackForm.id) {
        const response = await userApi.updateRack(rackForm.id, { name: rackForm.name, heightU, location: rackForm.location });
        setRacks((current) => current.map((item) => (item.id === rackForm.id ? response.data.rack : item)));
      } else {
        const response = await userApi.createRack({ name: rackForm.name, heightU, location: rackForm.location });
        setRacks((current) => [...current, response.data.rack]);
        setSelectedId(response.data.rack.id);
      }
      setRackForm(null);
    } catch (err) {
      setFormError(getErrorMessage(err, L('Das Rack konnte nicht gespeichert werden.', 'The rack could not be saved.')));
    }
  };

  const removeRack = async () => {
    const id = rackForm?.id;
    if (!id) return;
    try {
      await userApi.deleteRack(id);
      setRackForm(null);
      setDraft(null);
      await load();
    } catch (err) {
      setFormError(getErrorMessage(err, L('Das Rack konnte nicht gelöscht werden.', 'The rack could not be deleted.')));
    }
  };

  const deviceLabel = (device) => {
    if (!device) return '';
    if (device.type === 'custom') return device.name;
    if (device.type === 'cluster') return devices.clusters.find((item) => item.ref === device.ref)?.name || device.name || L('Cluster', 'Cluster');
    if (device.type === 'node') return devices.nodes.find((item) => item.ref === device.ref)?.name || device.name || 'Node';
    return devices.resources.find((item) => item.ref === device.ref)?.name || device.name || 'Server';
  };

  const deviceOptions = [
    ...devices.clusters.map((item) => [`cluster|${item.ref}`, `${L('Cluster', 'Cluster')} · ${item.name}`, item.name]),
    ...devices.nodes.map((item) => [`node|${item.ref}`, `Node · ${item.name}${item.cluster ? ` (${item.cluster})` : ''}`, item.name]),
    ...devices.resources.map((item) => [`resource|${item.ref}`, `${item.type === 'qemu' ? 'VM' : L('Container', 'Container')} · ${item.name}`, item.name])
  ];
  const deviceFromKey = (value) => {
    const [type, ...rest] = String(value).split('|');
    const option = deviceOptions.find(([key]) => key === value);
    return { type, ref: rest.join('|'), name: option?.[2] || '' };
  };

  // ---- edit dialog: works on a copy, Save stores it ----
  const updateDraft = (patch) => setDraft((value) => (value ? { ...value, ...patch } : value));
  const setDevice = (slot, value) => {
    const list = [...(draft.devices || [])];
    if (!value) list[slot] = null;
    else if (value === 'custom') list[slot] = { type: 'custom', ref: '', name: list[slot]?.type === 'custom' ? list[slot].name : '' };
    else list[slot] = deviceFromKey(value);
    updateDraft({ devices: list });
  };
  const openEdit = (item) => {
    setPicker(null);
    setConfirmRemove(false);
    setLinkDraft(null);
    setDraft({ ...item, label: item.label || '', note: item.note || '', devices: [...(item.devices || [])], links: [...(item.links || [])] });
  };
  const saveDraft = () => {
    if (!draft) return;
    const cleaned = { ...draft, devices: (draft.devices || []).map((device) => (device?.type === 'custom' && !String(device.name || '').trim() ? null : device)) };
    commit(items.map((item) => (item.id === draft.id ? cleaned : item)), { now: true });
    setDraft(null);
  };
  const moveDraft = () => {
    if (!draft) return;
    commit(items.map((item) => (item.id === draft.id ? draft : item)), { silent: true });
    setPlacing({ moveId: draft.id });
    setDraft(null);
  };

  // 1.5.74: switches, PDUs and UPS have connected devices; the connected components light up
  const isLinkable = (kind) => /^(switch|patch|pdu|ups)-/.test(kind || ''); // 1.5.75: patch panels too
  const linkedIds = new Set(draft ? [
    ...(draft.links || []).filter((link) => link.type === 'item').map((link) => link.ref),
    ...items.filter((item) => item.id !== draft.id && (item.links || []).some((link) => link.type === 'item' && link.ref === draft.id)).map((item) => item.id)
  ] : []);
  const itemLabel = (item) => `${item.label || componentName(item.kind, de)} (${item.side === 'rear' ? L('hinten', 'rear') : L('vorne', 'front')} U${item.position})`;
  const linkLabel = (link) => {
    if (link.type === 'item') { const target = items.find((item) => item.id === link.ref); return target ? itemLabel(target) : (link.name || L('Entfernte Komponente', 'Removed component')); }
    return deviceLabel(link);
  };
  const addLink = (value) => {
    if (!value || !draft) return;
    if (value === 'custom') { setLinkDraft(''); return; }
    const [type, ...rest] = value.split('|');
    const ref = rest.join('|');
    if ((draft.links || []).some((link) => link.type === type && link.ref === ref)) return;
    const option = deviceOptions.find(([key]) => key === value);
    const target = type === 'item' ? items.find((entry) => entry.id === ref) : null;
    updateDraft({ links: [...(draft.links || []), { type, ref, name: target ? (target.label || componentName(target.kind, de)) : (option?.[2] || '') }] });
  };
  const addCustomLink = () => {
    const name = String(linkDraft || '').trim();
    if (!name || !draft) return;
    updateDraft({ links: [...(draft.links || []), { type: 'custom', ref: '', name }] });
    setLinkDraft(null);
  };
  const removeLink = (index) => updateDraft({ links: (draft.links || []).filter((_, position) => position !== index) });

  // ---- install dialog ----
  const openPicker = (frameSide, unit) => {
    setDraft(null);
    setPicker({ side: frameSide, unit, cat: 'all', kind: null, fullDepth: false, label: '', devices: [], query: '' });
  };
  const updatePicker = (patch) => setPicker((value) => (value ? { ...value, ...patch } : value));
  // the tapped unit is the top of the component; if the space below is taken, it moves up
  // 1.5.149: with full depth the same units on the other side must be free too
  const pickerPosition = (kind, full = !!picker?.fullDepth && canFullDepth(kind)) => {
    if (!picker) return null;
    const size = sizeOf(kind);
    for (let top = picker.unit; top < picker.unit + size; top += 1) {
      const position = top - size + 1;
      if (fits(position, size, null, picker.side, full)) return position;
    }
    return null;
  };
  const install = () => {
    const component = picker ? byKind.get(picker.kind) : null;
    const position = component ? pickerPosition(component.kind) : null;
    if (!component || !position) return;
    const full = !!picker.fullDepth && canFullDepth(component.kind);
    const created = {
      id: newId(), kind: component.kind, side: picker.side, position, ...(full ? { fullDepth: true } : {}),
      label: picker.label.trim(), note: '',
      devices: Array.from({ length: component.slots }, (_, slot) => (picker.devices[slot] ? deviceFromKey(picker.devices[slot]) : null))
    };
    commit([...items, created], { now: true, silent: true });
    const name = created.label || componentName(component.kind, de);
    showHint(L(`${name} in ${range(position, component.size)} eingebaut`, `${name} installed in ${range(position, component.size)}`));
    setPicker(null);
  };

  const rowUnits = rack ? Array.from({ length: rack.heightU }, (_, index) => rack.heightU - index) : [];
  const previewFor = (frameSide) => (placing && hoverUnit && hoverUnit.side === frameSide ? targetFor(hoverUnit.unit, placing, frameSide) : null);
  const usedOn = (frameSide) => items.filter((item) => item.side === frameSide).reduce((sum, item) => sum + sizeOf(item.kind), 0);
  // units taken by a component on this side
  const mountedUnits = (frameSide) => {
    const set = new Set();
    items.filter((item) => item.side === frameSide).forEach((item) => {
      for (let u = item.position; u < item.position + sizeOf(item.kind); u += 1) set.add(u);
    });
    return set;
  };
  const renderFrame = (frameSide, mounted = mountedUnits(frameSide), behind = mountedUnits(frameSide === 'front' ? 'rear' : 'front')) => {
    const preview = previewFor(frameSide);
    return (
          <div className="rack-frame" style={{ '--rack-units': rack.heightU }} data-side={frameSide} data-dense={rowPx < 40 ? '1' : undefined}>
            <div className="rack-rows" onMouseLeave={() => setHoverUnit(null)}>
              {rowUnits.map((unit) => {
                const free = !placing && fits(unit, 1, null, frameSide);
                const fit = placing ? !!targetFor(unit, placing, frameSide)?.position : false;
                return (
                <button
                  key={unit}
                  type="button"
                  className={`rack-row ${placing ? 'is-target' : ''} ${fit ? 'is-fit' : ''} ${free ? 'is-free' : ''} ${mounted.has(unit) || behind.has(unit) ? 'mounted' : ''}`}
                  onClick={() => { if (placing) placeAt(unit, placing, frameSide); else if (free) openPicker(frameSide, unit); }}
                  onMouseEnter={() => (placing ? setHoverUnit({ unit, side: frameSide }) : null)}
                  onFocus={() => (placing ? setHoverUnit({ unit, side: frameSide }) : null)}
                  onDragOver={(event) => { event.preventDefault(); if (dragOver !== unit) setDragOver(unit); if (hoverUnit?.unit !== unit || hoverUnit?.side !== frameSide) setHoverUnit({ unit, side: frameSide }); }}
                  onDragLeave={() => setDragOver((value) => (value === unit ? null : value))}
                  onDrop={(event) => {
                    event.preventDefault();
                    setDragOver(null);
                    const data = event.dataTransfer.getData('text/plain');
                    if (data.startsWith('move:')) placeAt(unit, { moveId: data.slice(5) }, frameSide);
                  }}
                  tabIndex={placing || free ? 0 : -1}
                  aria-label={free ? L(`U${unit} frei, Komponente einbauen`, `U${unit} free, install a component`) : `${frameSide === 'rear' ? 'Rear ' : ''}U${unit}`}
                >
                  <span className="rack-ear">{unit}</span>
                  {free ? <span className="rack-plus" aria-hidden="true">+</span> : null}
                  <span className="rack-ear" aria-hidden="true">{unit}</span>
                </button>
                );
              })}
            </div>
            {preview ? (
              <div className="rack-items rack-preview-layer" aria-hidden="true">
                <span className={`rack-preview ${preview.position ? 'ok' : 'bad'}`} style={{ '--top': rack.heightU - (preview.shown + preview.component.size - 1), '--size': preview.component.size }}>
                  <strong>{L('Hier einbauen', 'Place here')}</strong>
                  <em>{preview.position ? range(preview.shown, preview.component.size) : L('Kein Platz', 'No space')}</em>
                </span>
              </div>
            ) : null}
            <div className="rack-items rack-ghosts" aria-hidden="true">
              {items.filter((item) => item.side !== frameSide).map((item) => {
                const component = byKind.get(item.kind);
                if (!component) return null;
                const blocked = item.fullDepth && canFullDepth(item.kind);
                // 1.5.126: only the units that are free on this side, so a component in front never cuts
                // through the name
                const parts = [];
                for (let u = item.position; u < item.position + component.size; u += 1) {
                  const last = parts[parts.length - 1];
                  if (mounted.has(u)) continue;
                  if (last && last.from + last.size === u) last.size += 1;
                  else parts.push({ from: u, size: 1 });
                }
                return parts.map((part) => (
                  <span key={`${item.id}-${part.from}`} className={`rack-ghost ${draft?.id === item.id ? 'active' : ''} ${blocked ? 'blocked' : ''}`} title={blocked ? L('Volle Tiefe: hier ist kein Platz', 'Full depth: no space here') : undefined} style={{ '--top': rack.heightU - (part.from + part.size - 1), '--size': part.size }}>
                    <span>{item.label || componentName(item.kind, de)}</span>
                    {blocked ? <span>{L('volle Tiefe', 'full depth')}</span> : null}
                  </span>
                ));
              })}
            </div>
            <div className={`rack-items ${placing ? 'is-placing' : ''}`}>
              {items.filter((item) => item.side === frameSide).map((item) => {
                const component = byKind.get(item.kind);
                if (!component) return null;
                const shown = draft?.id === item.id ? draft : item;
                const top = rack.heightU - (item.position + component.size - 1);
                const slotNames = Array.from({ length: component.slots }, (_, slot) => deviceLabel(shown.devices?.[slot]));
                const names = slotNames.filter(Boolean);
                return (
                  <button
                    key={item.id}
                    type="button"
                    draggable
                    onDragStart={(event) => { event.dataTransfer.setData('text/plain', `move:${item.id}`); event.dataTransfer.effectAllowed = 'move'; window.setTimeout(() => setPlacing({ moveId: item.id }), 0); }}
                    onDragEnd={() => { setDragOver(null); setHoverUnit(null); setPlacing(null); }}
                    className={`rack-item ${component.size === 1 ? 'u1' : ''} ${draft?.id === item.id ? 'active' : ''} ${linkedIds.has(item.id) ? 'linked' : ''} ${placing?.moveId === item.id ? 'moving' : ''}`}
                    style={{ '--top': top, '--size': component.size }}
                    onClick={() => { if (!placing) openEdit(item); }}
                    aria-label={`${shown.label || componentName(item.kind, de)}, ${range(item.position, component.size)}, ${L('bearbeiten', 'edit')}`}
                  >
                    <span className="rack-face">
                      {/^shelf-/.test(item.kind) ? <span aria-hidden="true" /> : <span className={`rack-led ${component.slots ? '' : 'off'}`} style={{ '--t': blink(item.position) }} aria-hidden="true" />}
                      <span className="rack-text">
                        <span className="rack-item-name">{shown.label || componentName(item.kind, de)}</span>
                        {component.slots ? <span className="rack-item-devices">{names.length ? names.join(' · ') : L('Kein Gerät', 'No device')}</span> : null}
                      </span>
                      <span className="rack-side">
                        {item.fullDepth && canFullDepth(item.kind) ? <span className="rack-tag depth">{L('volle Tiefe', 'full depth')}</span> : null}
                        {(shown.links || []).length ? <span className="rack-tag" title={L('Angeschlossene Geräte', 'Connected devices')}><b>⇄ {shown.links.length}</b></span> : null}
                        <RackHardware kind={item.kind} size={component.size} names={slotNames} />
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
    );
  };

  // ---- install dialog ----
  let pickerModal = null;
  if (picker && rack) {
    const chosen = picker.kind ? byKind.get(picker.kind) : null;
    const chosenPosition = chosen ? pickerPosition(chosen.kind) : null;
    const depthChoice = chosen && canFullDepth(chosen.kind);
    const chosenFull = depthChoice && picker.fullDepth;
    const fullPossible = depthChoice && !!pickerPosition(chosen.kind, true);
    const span = chosen && chosenPosition ? [chosenPosition, chosenPosition + chosen.size - 1] : [picker.unit, picker.unit];
    const occupied = mountedUnits(picker.side);
    items.filter((item) => item.side !== picker.side && item.fullDepth && canFullDepth(item.kind)).forEach((item) => {
      for (let u = item.position; u < item.position + sizeOf(item.kind); u += 1) occupied.add(u);
    });
    const miniHeight = Math.max(6, Math.min(16, Math.floor(300 / rack.heightU)));
    const topNames = new Map(items.filter((item) => item.side === picker.side).map((item) => [item.position + sizeOf(item.kind) - 1, item.label || componentName(item.kind, de)]));
    const categories = CATEGORIES.filter(([category]) => components.some((item) => item.category === category));
    const list = components
      .filter((item) => picker.cat === 'all' || item.category === picker.cat)
      .map((item) => ({ item, position: pickerPosition(item.kind) }))
      .sort((a, b) => (b.position ? 1 : 0) - (a.position ? 1 : 0));
    const slots = chosen?.slots || 0;
    const query = picker.query.trim().toLowerCase();
    const matches = deviceOptions.filter(([key, label]) => picker.devices.includes(key) || !query || label.toLowerCase().includes(query));
    const shownDevices = matches.slice(0, Math.max(24, picker.devices.length));
    const toggleDevice = (key) => {
      if (picker.devices.includes(key)) updatePicker({ devices: picker.devices.filter((value) => value !== key) });
      else if (picker.devices.length < slots) updatePicker({ devices: [...picker.devices, key] });
      else if (slots === 1) updatePicker({ devices: [key] });
    };
    pickerModal = (
      <Modal
        title={chosen ? L(`${componentName(chosen.kind, de)} in ${range(span[0], chosen.size)} einbauen`, `Install ${componentName(chosen.kind, de)} in ${range(span[0], chosen.size)}`) : L(`Was soll in U${picker.unit} hinein?`, `What goes into U${picker.unit}?`)}
        onClose={() => setPicker(null)}
        className="rack-picker-modal"
      >
        <div className="rack-dialog-eyebrow">{`${rack.name} · ${sideName(picker.side)}`}</div>
        <div className="rack-picker">
          <div className="rack-mini" aria-hidden="true" style={{ '--mh': `${miniHeight}px` }}>
            {rowUnits.map((unit) => {
              const target = unit >= span[0] && unit <= span[1];
              return (
                <i key={unit} className={target ? 'target' : occupied.has(unit) ? 'used' : ''}>
                  {target && unit === span[1] ? `U${unit}` : (!target && miniHeight >= 12 && topNames.get(unit)) || ''}
                </i>
              );
            })}
          </div>
          <div className="rack-picker-main">
            <div className="app-store-categories rack-picker-cats" role="group" aria-label={L('Kategorie', 'Category')}>
              {[['all', 'All', 'Alle'], ...categories].map(([category, en, deLabel]) => (
                <button key={category} type="button" className={`app-store-chip ${picker.cat === category ? 'active' : ''}`} aria-pressed={picker.cat === category} onClick={() => updatePicker({ cat: category })}>{de ? deLabel : en}</button>
              ))}
            </div>
            <div className="rack-tiles">
              {list.map(({ item, position }) => {
                const on = picker.kind === item.kind;
                return (
                  <button
                    key={item.kind}
                    type="button"
                    className={`rack-tile ${on ? 'active' : ''}`}
                    aria-pressed={on}
                    disabled={!position}
                    onClick={() => updatePicker({ kind: item.kind, devices: picker.devices.slice(0, item.slots), fullDepth: canFullDepth(item.kind) ? picker.fullDepth : false })}
                  >
                    <span className="rack-tile-face" style={{ '--size': item.size }} aria-hidden="true">
                      {/^shelf-/.test(item.kind) ? <span /> : <span className={`rack-led ${item.slots ? '' : 'off'}`} style={{ '--t': blink(item.size + item.kind.length) }} />}
                      <span />
                      <span className="rack-side"><RackHardware kind={item.kind} size={item.size} names={Array.from({ length: item.slots }, () => '')} /></span>
                    </span>
                    <span className="rack-tile-text">
                      <strong>{componentName(item.kind, de)}</strong>
                      <em className={position ? '' : 'bad'}>{position ? range(position, item.size) : L(`braucht ${item.size} freie U`, `needs ${item.size} free U`)}</em>
                    </span>
                  </button>
                );
              })}
            </div>
            {chosen ? (
              <div className="rack-picker-details svc-flat-grid">
                <label className="span-full"><span>{L('Bezeichnung (optional)', 'Label (optional)')}</span>
                  <input value={picker.label} onChange={(event) => updatePicker({ label: event.target.value })} maxLength={80} placeholder={componentName(chosen.kind, de)} />
                </label>
                {depthChoice ? (
                  <div className="span-full rack-picker-devices">
                    <span className="rack-field-title">{L('Tiefe', 'Depth')}</span>
                    <div className="rack-chips" role="group" aria-label={L('Tiefe', 'Depth')}>
                      <button type="button" className={`app-store-chip ${chosenFull ? '' : 'active'}`} aria-pressed={!chosenFull} onClick={() => updatePicker({ fullDepth: false })}>{L('Halbe Tiefe', 'Half depth')}</button>
                      <button type="button" className={`app-store-chip ${chosenFull ? 'active' : ''}`} aria-pressed={!!chosenFull} disabled={!fullPossible} onClick={() => updatePicker({ fullDepth: true })}>{L('Volle Tiefe', 'Full depth')}</button>
                    </div>
                    <small className="rack-muted">{fullPossible
                      ? L(`Volle Tiefe belegt dieselben Einheiten auch auf der ${picker.side === 'rear' ? 'Vorderseite' : 'Rückseite'}.`, `Full depth also takes the same units on the ${picker.side === 'rear' ? 'front' : 'rear'}.`)
                      : L(`Volle Tiefe geht hier nicht: auf der ${picker.side === 'rear' ? 'Vorderseite' : 'Rückseite'} ist dort schon etwas eingebaut.`, `Full depth is not possible here: something already sits there on the ${picker.side === 'rear' ? 'front' : 'rear'}.`)}</small>
                  </div>
                ) : null}
                {slots ? (
                  <div className="span-full rack-picker-devices">
                    <span className="rack-field-title">{L(`Geräte zuordnen (optional) · ${picker.devices.length} von ${slots} ${slots === 1 ? 'Platz' : 'Plätzen'}`, `Assign devices (optional) · ${picker.devices.length} of ${slots} ${slots === 1 ? 'place' : 'places'}`)}</span>
                    {deviceOptions.length > 12 ? (
                      <input type="search" value={picker.query} onChange={(event) => updatePicker({ query: event.target.value })} placeholder={L('Gerät suchen', 'Search device')} aria-label={L('Gerät suchen', 'Search device')} />
                    ) : null}
                    {deviceOptions.length ? (
                      <div className="rack-chips">
                        {shownDevices.map(([key, label, name]) => {
                          const on = picker.devices.includes(key);
                          const full = !on && slots > 1 && picker.devices.length >= slots;
                          return <button key={key} type="button" title={label} className={`app-store-chip ${on ? 'active' : ''}`} aria-pressed={on} disabled={full} onClick={() => toggleDevice(key)}>{name}</button>;
                        })}
                      </div>
                    ) : <small className="rack-muted">{L('Noch keine Server oder Nodes vorhanden. Eigene Objekte trägst du danach beim Bearbeiten ein.', 'No servers or nodes yet. Own objects can be added afterwards when you edit it.')}</small>}
                  </div>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
        <div className="svc-panel-actions rack-dialog-actions">
          <span className="rack-dialog-summary">{chosen && chosenPosition ? (chosenFull ? L(`Belegt ${range(chosenPosition, chosen.size)} vorne und hinten (volle Tiefe)`, `Takes ${range(chosenPosition, chosen.size)} on the front and rear (full depth)`) : L(`Belegt ${range(chosenPosition, chosen.size)} auf der ${picker.side === 'rear' ? 'Rückseite' : 'Vorderseite'}`, `Takes ${range(chosenPosition, chosen.size)} on the ${picker.side === 'rear' ? 'rear' : 'front'}`)) : L('Komponente wählen', 'Choose a component')}</span>
          <button type="button" className="btn-secondary" onClick={() => setPicker(null)}>{L('Abbrechen', 'Cancel')}</button>
          <button type="button" className="btn-primary" disabled={!chosen || !chosenPosition} onClick={install}>{L('Einbauen', 'Install')}</button>
        </div>
      </Modal>
    );
  }

  // ---- edit dialog ----
  const draftComponent = draft ? byKind.get(draft.kind) : null;
  const editModal = draft && draftComponent ? (
    <Modal title={draft.label.trim() || componentName(draft.kind, de)} onClose={() => setDraft(null)} className="rack-edit-modal">
      <div className="rack-dialog-eyebrow">{`${componentName(draft.kind, de)} · ${range(draft.position, draftComponent.size)} · ${sideName(draft.side)}`}</div>
      <div className="svc-flat-grid rack-edit-grid">
        <label className="span-full"><span>{L('Bezeichnung', 'Label')}</span>
          <input value={draft.label} onChange={(event) => updateDraft({ label: event.target.value })} maxLength={80} placeholder={componentName(draft.kind, de)} />
        </label>
        {canFullDepth(draft.kind) ? (
          <div className="span-full rack-depth-row">
            <span><strong>{L('Volle Tiefe', 'Full depth')}</strong><small>{L('Belegt dieselben Höheneinheiten auch auf der anderen Seite.', 'Also takes the same height units on the other side.')}</small></span>
            <button type="button" role="switch" aria-checked={!!draft.fullDepth} aria-label={L('Volle Tiefe', 'Full depth')} className={`toggle-clean ${draft.fullDepth ? 'active' : ''}`} onClick={() => {
              if (!draft.fullDepth && !fits(draft.position, draftComponent.size, draft.id, draft.side, true)) { showHint(L('Auf der anderen Seite ist dort schon etwas.', 'Something already sits there on the other side.')); return; }
              updateDraft({ fullDepth: !draft.fullDepth });
            }}><span /></button>
          </div>
        ) : null}
        {(draft.devices || []).map((device, slot) => (
          <div key={slot} className="span-full rack-device-slot">
            <label><span>{draftComponent.slots > 1 ? `${L('Gerät', 'Device')} ${slot + 1}` : L('Gerät', 'Device')}</span>
              <PortalSelect value={deviceKey(device)} onChange={(event) => setDevice(slot, event.target.value)}>
                <option value="">{L('Kein Gerät', 'No device')}</option>
                {deviceOptions.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                <option value="custom">{L('Eigenes Objekt…', 'Own object…')}</option>
              </PortalSelect>
            </label>
            {device?.type === 'custom' ? (
              <label><span>{L('Name des Objekts', 'Name of the object')}</span>
                <input value={device.name} onChange={(event) => { const list = [...draft.devices]; list[slot] = { ...device, name: event.target.value }; updateDraft({ devices: list }); }} maxLength={80} placeholder={L('z. B. Synology NAS', 'e.g. Synology NAS')} />
              </label>
            ) : null}
          </div>
        ))}
        {isLinkable(draft.kind) ? (
          <div className="span-full rack-links">
            <div className="rack-links-title"><span>{L('Angeschlossene Geräte', 'Connected devices')}</span><em>{(draft.links || []).length}</em></div>
            {(draft.links || []).length ? (
              <ul>
                {draft.links.map((link, index) => (
                  <li key={`${link.type}${link.ref}${index}`}>
                    <span>{linkLabel(link)}</span>
                    <button type="button" className="icon-button" onClick={() => removeLink(index)} aria-label={L('Verbindung entfernen', 'Remove connection')}><CloseIcon size={14} /></button>
                  </li>
                ))}
              </ul>
            ) : <small>{L('Noch nichts angeschlossen.', 'Nothing connected yet.')}</small>}
            <label><span>{L('Gerät anschließen', 'Connect a device')}</span>
              <PortalSelect value="" onChange={(event) => addLink(event.target.value)}>
                <option value="">{L('Auswählen…', 'Choose…')}</option>
                {items.filter((item) => item.id !== draft.id).map((item) => <option key={item.id} value={`item|${item.id}`}>{`Rack · ${itemLabel(item)}`}</option>)}
                {deviceOptions.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                <option value="custom">{L('Eigenes Objekt…', 'Own object…')}</option>
              </PortalSelect>
            </label>
            {linkDraft !== null ? (
              <div className="rack-link-custom">
                <input value={linkDraft} onChange={(event) => setLinkDraft(event.target.value)} maxLength={80} placeholder={L('z. B. Synology NAS', 'e.g. Synology NAS')} autoFocus onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addCustomLink(); } }} />
                <button type="button" className="btn-secondary" onClick={addCustomLink} disabled={!linkDraft.trim()}>{L('Hinzufügen', 'Add')}</button>
              </div>
            ) : null}
          </div>
        ) : null}
        <label className="span-full"><span>{L('Notiz', 'Note')}</span>
          <textarea value={draft.note} onChange={(event) => updateDraft({ note: event.target.value })} maxLength={300} rows={2} />
        </label>
      </div>
      {confirmRemove ? (
        <div className="svc-panel-actions rack-dialog-actions">
          <span className="rack-dialog-summary is-danger">{L('Komponente wirklich entfernen?', 'Really remove the component?')}</span>
          <button type="button" className="btn-secondary" onClick={() => setConfirmRemove(false)}>{L('Abbrechen', 'Cancel')}</button>
          <button type="button" className="btn-danger" onClick={() => removeItem(draft.id)}>{L('Entfernen', 'Remove')}</button>
        </div>
      ) : (
        <div className="svc-panel-actions rack-dialog-actions">
          <button type="button" className="btn-danger" onClick={() => setConfirmRemove(true)}>{L('Entfernen', 'Remove')}</button>
          <button type="button" className="btn-secondary" onClick={moveDraft}>{L('Verschieben', 'Move')}</button>
          <button type="button" className="btn-primary" onClick={saveDraft}>{L('Speichern', 'Save')}</button>
        </div>
      )}
    </Modal>
  ) : null;

  const movingItem = placing?.moveId ? items.find((item) => item.id === placing.moveId) : null;

  return (
    <div className="settings-layout-clean user-racks rk-c2" style={{ '--rack-row': `${rowPx}px`, '--rk-s': (rowPx / BASE_ROW).toFixed(3) }}>
      {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
      {loading ? <div className="page-state-clean compact-state">{L('Wird geladen…', 'Loading…')}</div> : null}
      {!loading && !racks.length ? (
        <EmptyState title={L('Noch keine Racks', 'No racks yet')} text={L('Lege ein Rack an und plane darin Server, Switches, USV und mehr.', 'Create a rack and plan servers, switches, UPS and more in it.')} />
      ) : null}

      {rack ? (
        <>
          <div className="rack-head">
            <div className="app-store-categories rack-tabs">
              {racks.map((item) => (
                <button key={item.id} type="button" className={`app-store-chip ${item.id === rack.id ? 'active' : ''}`} aria-pressed={item.id === rack.id} onClick={() => { setSelectedId(item.id); setDraft(null); setPicker(null); setPlacing(null); }}>
                  {item.name} <span className="admin-filter-count">{item.heightU}U</span>
                </button>
              ))}
            </div>
            <div className="rack-head-right">
              {rack.location ? <span className="rack-location">{rack.location}</span> : null}
              {dual ? null : (
                <div className="svc-view-toggle rack-side-toggle" role="group" aria-label={L('Ansicht', 'View')}>
                  <button type="button" className={side === 'front' ? 'active' : ''} aria-pressed={side === 'front'} onClick={() => setSide('front')}>{L('Vorne', 'Front')}</button>
                  <button type="button" className={side === 'rear' ? 'active' : ''} aria-pressed={side === 'rear'} onClick={() => setSide('rear')}>{L('Hinten', 'Rear')}</button>
                </div>
              )}
            </div>
          </div>

          <div className="rack-stage" ref={stageRef}>
            <div className={`rack-pair ${dual ? '' : 'single'}`}>
              {(dual ? ['front', 'rear'] : [side]).map((frameSide) => (
                <div key={frameSide} className="rack-pair-col">
                  <div className="rack-side-label"><span>{frameSide === 'front' ? L('Vorne', 'Front') : L('Hinten', 'Rear')}</span><span>{`${usedOn(frameSide)} / ${rack.heightU} U`}</span></div>
                  {renderFrame(frameSide)}
                </div>
              ))}
            </div>
          </div>

          <div className={`rack-status ${placing ? 'is-placing' : ''}`} role="status">
            {placing ? (
              <>
                <span>{L(`Neue Höheneinheit für ${movingItem ? (movingItem.label || componentName(movingItem.kind, de)) : 'die Komponente'} antippen.`, `Tap the new height unit for ${movingItem ? (movingItem.label || componentName(movingItem.kind, de)) : 'the component'}.`)}</span>
                <button type="button" className="btn-secondary btn-small" onClick={() => setPlacing(null)}>{L('Abbrechen', 'Cancel')}</button>
              </>
            ) : (
              <span>{L('Freie Einheit antippen zum Einbauen, belegte Einheit antippen zum Bearbeiten.', 'Tap a free unit to install a component, tap a component to edit it.')}</span>
            )}
            {hint ? <span className="rack-saved">{hint}</span> : null}
          </div>
        </>
      ) : null}

      {!loading ? (
        <div className="rack-foot" ref={footRef}>
          {rack ? <button type="button" className="btn-secondary" onClick={() => openRackForm(rack)}>{L('Rack bearbeiten', 'Edit rack')}</button> : null}
          <button type="button" className="btn-primary" onClick={() => openRackForm(null)}>{L('Rack anlegen', 'Create rack')}</button>
        </div>
      ) : null}

      {pickerModal}
      {editModal}

      {rackForm ? (
        <Modal title={rackForm.id ? L('Rack bearbeiten', 'Edit rack') : L('Rack anlegen', 'Create rack')} onClose={() => setRackForm(null)} className="task-modal rack-modal" disableBackdropClose>
          <form className="svc-flat-form task-form" onSubmit={saveRackForm}>
            {formError ? <InlineNotice tone="danger" persistent>{formError}</InlineNotice> : null}
            <div className="svc-flat-grid">
              <label className="span-full"><span>{L('Name', 'Name')}</span><input value={rackForm.name} onChange={(event) => setRackForm({ ...rackForm, name: event.target.value })} maxLength={80} required autoFocus placeholder={L('z. B. Keller', 'e.g. Basement')} /></label>
              <div className="span-full rack-height-field">
                <span className="rack-field-title">{L('Höhe in U', 'Height in U')}</span>
                <div className="rack-chips">
                  {RACK_HEIGHTS.map((value) => (
                    <button key={value} type="button" className={`app-store-chip ${Number(rackForm.heightU) === value ? 'active' : ''}`} aria-pressed={Number(rackForm.heightU) === value} onClick={() => setRackForm({ ...rackForm, heightU: String(value) })}>{`${value} U`}</button>
                  ))}
                  <input className="rack-height-input" inputMode="numeric" value={rackForm.heightU} onChange={(event) => setRackForm({ ...rackForm, heightU: event.target.value.replace(/[^0-9]/g, '').slice(0, 2) })} placeholder="42" required aria-label={L('Andere Höhe in U', 'Other height in U')} />
                </div>
              </div>
              <label className="span-full"><span>{L('Standort (optional)', 'Location (optional)')}</span><input value={rackForm.location} onChange={(event) => setRackForm({ ...rackForm, location: event.target.value })} maxLength={120} /></label>
            </div>
            {confirmDelete ? (
              <div className="svc-panel-actions rack-dialog-actions">
                <span className="rack-dialog-summary is-danger">{L(`„${rackForm.name}“ und seine Planung löschen? Server und Nodes bleiben unverändert.`, `Delete "${rackForm.name}" and its plan? Servers and nodes are not changed.`)}</span>
                <button type="button" className="btn-secondary" onClick={() => setConfirmDelete(false)}>{L('Abbrechen', 'Cancel')}</button>
                <button type="button" className="btn-danger" onClick={removeRack}>{L('Löschen', 'Delete')}</button>
              </div>
            ) : (
              <div className="svc-panel-actions rack-dialog-actions">
                {rackForm.id ? <button type="button" className="btn-danger" onClick={() => setConfirmDelete(true)}>{L('Löschen', 'Delete')}</button> : null}
                <button type="button" className="btn-secondary" onClick={() => setRackForm(null)}>{L('Abbrechen', 'Cancel')}</button>
                <button type="submit" className="btn-primary" disabled={!rackForm.name.trim() || !rackForm.heightU}>{L('Speichern', 'Save')}</button>
              </div>
            )}
          </form>
        </Modal>
      ) : null}
    </div>
  );
}
