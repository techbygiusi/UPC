import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { userApi, getErrorMessage } from '../../services/api';
import { ActionMenu, EmptyState, InlineNotice, SectionCard } from '../UiBits';
import Modal from '../Modal';
import PortalSelect from '../PortalSelect';
import { SettingsIcon, TrashIcon, CloseIcon } from '../Icons';

/**
 * 1.5.69: Racks. Plan racks with a front and a rear view. Components come from a fixed
 * catalog; on a computer they are dragged into the rack, on a phone (and on a computer
 * too) a tap on a component and then on a free height unit places it. Components hold
 * devices: clusters, nodes, servers or own objects. Every change is saved right away.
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
    shelfh: `${u} ${de ? 'Ablage halb' : 'Shelf half'}`, // 1.5.122: front or rear only
    shelff: `${u} ${de ? 'Ablage voll' : 'Shelf full'}`, // 1.5.122: always the full depth
    blank: `${u} ${de ? 'Blende' : 'Blank'}`
  };
  return names[type] || kind;
}

// 1.5.78: these components may take the full depth of the rack (switch in the editor)
const canFullDepth = (kind) => /^(server|shelf|shelff|pc2|pc3|router|ups|kvm)-/.test(kind || '');
// 1.5.122: the full 1U shelf always takes the full depth (no switch); the half one never does
const alwaysFullDepth = (kind) => /^shelff-/.test(kind || '');

const newId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

function deviceKey(device) {
  if (!device) return '';
  return device.type === 'custom' ? 'custom' : `${device.type}|${device.ref}`;
}

export default function UserRacks({ language = 'en' }) {
  const de = language === 'de';
  const L = (deText, enText) => (de ? deText : enText);
  const [racks, setRacks] = useState([]);
  const [components, setComponents] = useState([]);
  const [devices, setDevices] = useState({ clusters: [], nodes: [], resources: [] });
  const [selectedId, setSelectedId] = useState(null);
  const [side, setSide] = useState('front');
  const [placing, setPlacing] = useState(null); // { kind } new component or { moveId } existing one
  const [selectedItem, setSelectedItem] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [hint, setHint] = useState('');
  const [rackForm, setRackForm] = useState(null);
  const [formError, setFormError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(null);
  const [dragOver, setDragOver] = useState(null);
  const [hoverUnit, setHoverUnit] = useState(null);
  const [linkDraft, setLinkDraft] = useState(null); // 1.5.74: name of an own object to connect
  useEffect(() => { setLinkDraft(null); }, [selectedItem]); // 1.5.70: preview of the units a component would take
  const saveTimer = useRef(null);
  const hintTimer = useRef(null);
  // 1.5.71: front and rear side by side when the stage is wide enough; on a computer the
  // header stays in place and only the rack area and the component list scroll
  const stageRef = useRef(null);
  const workspaceRef = useRef(null);
  const [dual, setDual] = useState(false);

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
  useEffect(() => () => window.clearTimeout(saveTimer.current), []);
  useEffect(() => {
    const node = stageRef.current;
    if (!node || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(([entry]) => setDual(entry.contentRect.width >= 980));
    observer.observe(node);
    return () => observer.disconnect();
  }, [selectedId, loading]);
  useEffect(() => {
    const node = workspaceRef.current;
    if (!node) return undefined;
    const measure = () => {
      let top = 0;
      for (let el = node; el; el = el.offsetParent) top += el.offsetTop;
      let avail = Math.max(300, window.innerHeight - top - 40);
      node.style.setProperty('--rack-avail', `${avail}px`);
      // 1.5.75: the page itself must not scroll; take away whatever still overflows
      window.requestAnimationFrame(() => {
        let scroller = document.scrollingElement;
        for (let el = node.parentElement; el && el !== document.body; el = el.parentElement) {
          const overflow = window.getComputedStyle(el).overflowY;
          if ((overflow === 'auto' || overflow === 'scroll') && el.scrollHeight > el.clientHeight + 1) { scroller = el; break; }
        }
        const over = scroller ? scroller.scrollHeight - scroller.clientHeight : 0;
        if (over > 0 && avail - over >= 300) {
          avail -= over;
          node.style.setProperty('--rack-avail', `${avail}px`);
        }
      });
    };
    measure();
    window.addEventListener('resize', measure);
    const timer = window.setTimeout(measure, 300);
    return () => { window.removeEventListener('resize', measure); window.clearTimeout(timer); };
  }, [selectedId, loading, placing, error]);

  const rack = racks.find((item) => item.id === selectedId) || null;
  const byKind = useMemo(() => new Map(components.map((item) => [item.kind, item])), [components]);
  const items = rack?.items || [];

  const showHint = (text) => {
    setHint(text);
    window.clearTimeout(hintTimer.current);
    hintTimer.current = window.setTimeout(() => setHint(''), 2200);
  };

  // every change is saved at once (short delay so quick changes go out together)
  const commit = (nextItems, extra = {}) => {
    if (!rack) return;
    const next = { ...rack, ...extra, items: nextItems };
    setRacks((current) => current.map((item) => (item.id === rack.id ? next : item)));
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(async () => {
      try {
        await userApi.updateRack(next.id, { items: next.items });
        showHint(L('Gespeichert', 'Saved'));
      } catch (err) {
        setError(getErrorMessage(err, L('Das Rack konnte nicht gespeichert werden.', 'The rack could not be saved.')));
        load();
      }
    }, 350);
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

  // the unit under the pointer is the top of the component; if that does not fit, it becomes the bottom
  const targetFor = (unit, request = placing, onSide = side) => {
    if (!rack || !request || !unit) return null;
    const moving = request.moveId ? items.find((item) => item.id === request.moveId) : null;
    const kind = request.kind || moving?.kind;
    const component = byKind.get(kind);
    if (!component) return null;
    const full = alwaysFullDepth(kind) || !!(moving?.fullDepth && canFullDepth(kind));
    const candidates = [unit - component.size + 1, unit];
    const position = candidates.find((value) => fits(value, component.size, request.moveId || null, onSide, full)) || null;
    const shown = position || Math.max(1, Math.min(unit - component.size + 1, rack.heightU - component.size + 1));
    return { kind, component, position, shown };
  };

  const placeAt = (unit, request = placing, onSide = side) => {
    setHoverUnit(null);
    const target = targetFor(unit, request, onSide);
    if (!target) return;
    const { kind, component, position } = target;
    if (!position) { showHint(L('Dort ist nicht genug Platz.', 'Not enough space there.')); return; }
    if (request.moveId) {
      commit(items.map((item) => (item.id === request.moveId ? { ...item, position, side: onSide } : item)));
    } else {
      const created = { id: newId(), kind, side: onSide, position, label: '', note: '', devices: Array.from({ length: component.slots }, () => null), ...(alwaysFullDepth(kind) ? { fullDepth: true } : {}) };
      commit([...items, created]);
      setSelectedItem(created.id);
    }
    setPlacing(null);
  };

  const saveAndClose = async () => {
    if (!rack) { setSelectedItem(null); return; }
    window.clearTimeout(saveTimer.current);
    try {
      await userApi.updateRack(rack.id, { items: rack.items });
      showHint(L('Gespeichert', 'Saved'));
      setSelectedItem(null);
    } catch (err) {
      setError(getErrorMessage(err, L('Das Rack konnte nicht gespeichert werden.', 'The rack could not be saved.')));
    }
  };
  const updateItem = (id, patch) => commit(items.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  // removing a component also removes the connections to it
  const removeItem = (id) => {
    commit(items.filter((item) => item.id !== id).map((item) => ((item.links || []).some((link) => link.type === 'item' && link.ref === id)
      ? { ...item, links: item.links.filter((link) => !(link.type === 'item' && link.ref === id)) }
      : item)));
    setSelectedItem(null);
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
    const target = confirmDelete;
    setConfirmDelete(null);
    try {
      await userApi.deleteRack(target.id);
      setSelectedItem(null);
      await load();
    } catch (err) {
      setError(getErrorMessage(err, L('Das Rack konnte nicht gelöscht werden.', 'The rack could not be deleted.')));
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

  const setDevice = (item, slot, value) => {
    const list = [...(item.devices || [])];
    if (!value) list[slot] = null;
    else if (value === 'custom') list[slot] = { type: 'custom', ref: '', name: list[slot]?.type === 'custom' ? list[slot].name : '' };
    else {
      const [type, ...rest] = value.split('|');
      const option = deviceOptions.find(([key]) => key === value);
      list[slot] = { type, ref: rest.join('|'), name: option?.[2] || '' };
    }
    updateItem(item.id, { devices: list });
  };

  const current = items.find((item) => item.id === selectedItem) || null;
  // 1.5.74: switches, PDUs and UPS have connected devices; the connected components light up
  const isLinkable = (kind) => /^(switch|patch|pdu|ups)-/.test(kind || ''); // 1.5.75: patch panels too
  const linkedIds = new Set(current ? [
    ...(current.links || []).filter((link) => link.type === 'item').map((link) => link.ref),
    ...items.filter((item) => (item.links || []).some((link) => link.type === 'item' && link.ref === current.id)).map((item) => item.id)
  ] : []);
  const itemLabel = (item) => `${item.label || componentName(item.kind, de)} (${item.side === 'rear' ? L('hinten', 'rear') : L('vorne', 'front')} U${item.position})`;
  const linkLabel = (link) => {
    if (link.type === 'item') { const target = items.find((item) => item.id === link.ref); return target ? itemLabel(target) : (link.name || L('Entfernte Komponente', 'Removed component')); }
    return deviceLabel(link);
  };
  const addLink = (item, value) => {
    if (!value) return;
    if (value === 'custom') { setLinkDraft(''); return; }
    const [type, ...rest] = value.split('|');
    const ref = rest.join('|');
    if ((item.links || []).some((link) => link.type === type && link.ref === ref)) return;
    const option = deviceOptions.find(([key]) => key === value);
    const target = type === 'item' ? items.find((entry) => entry.id === ref) : null;
    updateItem(item.id, { links: [...(item.links || []), { type, ref, name: target ? (target.label || componentName(target.kind, de)) : (option?.[2] || '') }] });
  };
  const addCustomLink = (item) => {
    const name = String(linkDraft || '').trim();
    if (!name) return;
    updateItem(item.id, { links: [...(item.links || []), { type: 'custom', ref: '', name }] });
    setLinkDraft(null);
  };
  const removeLink = (item, index) => updateItem(item.id, { links: (item.links || []).filter((_, position) => position !== index) });
  const currentComponent = current ? byKind.get(current.kind) : null;
  const rowUnits = rack ? Array.from({ length: rack.heightU }, (_, index) => rack.heightU - index) : [];

  const openCreate = () => { setFormError(''); setRackForm({ name: '', heightU: '42', location: '' }); };
  const createButton = <button type="button" className="btn-primary" onClick={openCreate}>{L('Rack anlegen', 'Create rack')}</button>;

  const previewFor = (frameSide) => (placing && hoverUnit && hoverUnit.side === frameSide ? targetFor(hoverUnit.unit, placing, frameSide) : null);
  const usedOn = (frameSide) => items.filter((item) => item.side === frameSide).reduce((sum, item) => sum + (byKind.get(item.kind)?.size || 1), 0);
  // 1.5.72: units with a component get screws in the top and bottom hole of the rail
  const mountedUnits = (frameSide) => {
    const set = new Set();
    items.filter((item) => item.side === frameSide).forEach((item) => {
      const size = byKind.get(item.kind)?.size || 1;
      for (let u = item.position; u < item.position + size; u += 1) set.add(u);
    });
    return set;
  };
  const renderFrame = (frameSide, mounted = mountedUnits(frameSide)) => (
          <div className="rack-frame" style={{ '--rack-units': rack.heightU }} data-side={frameSide}>
            <div className="rack-rows" onMouseLeave={() => setHoverUnit(null)}>
              {rowUnits.map((unit) => (
                <button
                  key={unit}
                  type="button"
                  className={`rack-row ${placing ? 'is-target' : ''}`}
                  onClick={() => (placing ? placeAt(unit, placing, frameSide) : null)}
                  onMouseEnter={() => (placing ? setHoverUnit({ unit, side: frameSide }) : null)}
                  onFocus={() => (placing ? setHoverUnit({ unit, side: frameSide }) : null)}
                  onDragOver={(event) => { event.preventDefault(); if (dragOver !== unit) setDragOver(unit); if (hoverUnit?.unit !== unit || hoverUnit?.side !== frameSide) setHoverUnit({ unit, side: frameSide }); }}
                  onDragLeave={() => setDragOver((value) => (value === unit ? null : value))}
                  onDrop={(event) => {
                    event.preventDefault();
                    setDragOver(null);
                    const data = event.dataTransfer.getData('text/plain');
                    if (data.startsWith('new:')) placeAt(unit, { kind: data.slice(4) }, frameSide);
                    else if (data.startsWith('move:')) placeAt(unit, { moveId: data.slice(5) }, frameSide);
                  }}
                  tabIndex={placing ? 0 : -1}
                  aria-label={`${frameSide === 'rear' ? 'Rear ' : ''}U${unit}`}
                >
                  <span className={`rack-u ${mounted.has(unit) ? 'mounted' : ''}`}>{unit}<span className="rack-holes" aria-hidden="true"><i /><i /><i /></span></span>
                  <span className={`rack-u rack-u-right ${mounted.has(unit) ? 'mounted' : ''}`} aria-hidden="true">{unit}<span className="rack-holes"><i /><i /><i /></span></span>
                </button>
              ))}
            </div>
            {previewFor(frameSide) ? (
              <div className="rack-items rack-preview-layer" aria-hidden="true">
                <span className={`rack-preview cat-${previewFor(frameSide).component.category} ${previewFor(frameSide).position ? 'ok' : 'bad'}`} style={{ '--top': rack.heightU - (previewFor(frameSide).shown + previewFor(frameSide).component.size - 1), '--size': previewFor(frameSide).component.size }}>
                  <strong>{componentName(previewFor(frameSide).kind, de)}</strong>
                  <em>{previewFor(frameSide).position ? `U${previewFor(frameSide).shown}${previewFor(frameSide).component.size > 1 ? `–${previewFor(frameSide).shown + previewFor(frameSide).component.size - 1}` : ''}` : L('Kein Platz', 'No space')}</em>
                </span>
              </div>
            ) : null}
            {(<div className="rack-items rack-ghosts" aria-hidden="true">
              {items.filter((item) => item.side !== frameSide).map((item) => {
                const component = byKind.get(item.kind);
                if (!component) return null;
                return <span key={item.id} className={`rack-ghost cat-${component.category} ${item.fullDepth && canFullDepth(item.kind) ? 'blocked' : ''} ${selectedItem === item.id ? 'active' : ''}`} title={item.fullDepth && canFullDepth(item.kind) ? L('Volle Tiefe: hier ist kein Platz', 'Full depth: no space here') : undefined} data-depth={L('VOLLE TIEFE', 'FULL DEPTH')} style={{ '--top': rack.heightU - (item.position + component.size - 1), '--size': component.size }}>{item.label || componentName(item.kind, de)}</span>;
              })}
            </div>)}
            <div className={`rack-items ${placing ? "is-placing" : ""}`}>
              {items.filter((item) => item.side === frameSide).map((item) => {
                const component = byKind.get(item.kind);
                if (!component) return null;
                const top = rack.heightU - (item.position + component.size - 1);
                const names = (item.devices || []).map(deviceLabel).filter(Boolean);
                return (
                  <button
                    key={item.id}
                    type="button"
                    draggable
                    onDragStart={(event) => { event.dataTransfer.setData('text/plain', `move:${item.id}`); event.dataTransfer.effectAllowed = 'move'; setSelectedItem(null); window.setTimeout(() => setPlacing({ moveId: item.id }), 0); }}
                    onDragEnd={() => { setDragOver(null); setHoverUnit(null); setPlacing(null); }}
                    className={`rack-item cat-${component.category} ${selectedItem === item.id ? 'active' : ''} ${linkedIds.has(item.id) ? 'linked' : ''} ${placing?.moveId === item.id ? 'moving' : ''} ${item.fullDepth && canFullDepth(item.kind) ? 'full-depth' : ''}`}
                    style={{ '--top': top, '--size': component.size }}
                    onClick={() => { if (placing) return; setSelectedItem(item.id); }}
                  >
                    <span className="rack-led" aria-hidden="true" />
                    <span className="rack-item-name">{item.label || componentName(item.kind, de)}</span>
                    <span className="rack-item-devices">{names.length ? names.join(' · ') : (component.slots ? L('Kein Gerät', 'No device') : '')}</span>
                    <span className={`rack-face face-${item.kind.split('-')[0]}`} style={{ '--size': component.size }} aria-hidden="true"><i /><i /><i /></span>
                    {(item.links || []).length ? <span className="rack-link-count" title={L('Angeschlossene Geräte', 'Connected devices')}>⇄ {item.links.length}</span> : null}
                    <span className="rack-u-badge">{component.size}U</span>
                  </button>
                );
              })}
            </div>
          </div>
  );

  const startPlacing = (kind) => { setSelectedItem(null); setPlacing((currentPlacing) => (currentPlacing?.kind === kind ? null : { kind })); };

  const palette = (
    <div className="rack-palette">
      {CATEGORIES.map(([category, en, deLabel]) => {
        const list = components.filter((item) => item.category === category);
        if (!list.length) return null;
        return (
          <section key={category} className={`rack-palette-group cat-${category}`}>
            <h4><i aria-hidden="true" />{de ? deLabel : en}</h4>
            <div className="rack-palette-list">
              {list.map((item) => (
                <button
                  key={item.kind}
                  type="button"
                  draggable
                  onDragStart={(event) => { event.dataTransfer.setData('text/plain', `new:${item.kind}`); event.dataTransfer.effectAllowed = 'copy'; setPlacing({ kind: item.kind }); }}
                  onDragEnd={() => { setDragOver(null); setHoverUnit(null); setPlacing(null); }}
                  onClick={() => startPlacing(item.kind)}
                  className={`rack-palette-item cat-${item.category} ${placing?.kind === item.kind ? 'active' : ''}`}
                  aria-pressed={placing?.kind === item.kind}
                >
                  <span className="rack-grip" aria-hidden="true" />
                  <span className="rack-palette-name">{componentName(item.kind, de)}</span>
                  <span className="rack-u-badge">{item.size}U</span>
                </button>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );

  const editor = current && currentComponent ? (
    <div className={`rack-editor cat-${currentComponent.category}`}>
      <div className="rack-editor-head">
        <div>
          <span className="rack-editor-eyebrow">{`U${current.position}${currentComponent.size > 1 ? `–${current.position + currentComponent.size - 1}` : ''} · ${current.side === 'rear' ? L('Rückseite', 'Rear') : L('Vorderseite', 'Front')}`}</span>
          <strong>{componentName(current.kind, de)}</strong>
        </div>
      </div>
      <div className="svc-flat-grid">
        <label className="span-full"><span>{L('Bezeichnung', 'Label')}</span>
          <input value={current.label} onChange={(event) => updateItem(current.id, { label: event.target.value })} maxLength={80} placeholder={componentName(current.kind, de)} />
        </label>
        {canFullDepth(current.kind) && !alwaysFullDepth(current.kind) ? (
          <div className="span-full rack-depth-row">
            <span><strong>{L('Volle Tiefe', 'Full depth')}</strong><small>{L('Belegt dieselben Höheneinheiten auch auf der anderen Seite.', 'Also takes the same height units on the other side.')}</small></span>
            <button type="button" role="switch" aria-checked={!!current.fullDepth} aria-label={L('Volle Tiefe', 'Full depth')} className={`toggle-clean ${current.fullDepth ? 'active' : ''}`} onClick={() => {
              if (!current.fullDepth && !fits(current.position, currentComponent.size, current.id, current.side, true)) { showHint(L('Auf der anderen Seite ist dort schon etwas.', 'Something already sits there on the other side.')); return; }
              updateItem(current.id, { fullDepth: !current.fullDepth });
            }}><span /></button>
          </div>
        ) : null}
        {(current.devices || []).map((device, slot) => (
          <div key={slot} className="span-full rack-device-slot">
            <label><span>{currentComponent.slots > 1 ? `${L('Gerät', 'Device')} ${slot + 1}` : L('Gerät', 'Device')}</span>
              <PortalSelect value={deviceKey(device)} onChange={(event) => setDevice(current, slot, event.target.value)}>
                <option value="">{L('Kein Gerät', 'No device')}</option>
                {deviceOptions.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                <option value="custom">{L('Eigenes Objekt…', 'Own object…')}</option>
              </PortalSelect>
            </label>
            {device?.type === 'custom' ? (
              <label><span>{L('Name des Objekts', 'Name of the object')}</span>
                <input value={device.name} onChange={(event) => { const list = [...current.devices]; list[slot] = { ...device, name: event.target.value }; updateItem(current.id, { devices: list }); }} maxLength={80} placeholder={L('z. B. Synology NAS', 'e.g. Synology NAS')} />
              </label>
            ) : null}
          </div>
        ))}
        {isLinkable(current.kind) ? (
          <div className="span-full rack-links">
            <div className="rack-links-title"><span>{L('Angeschlossene Geräte', 'Connected devices')}</span><em>{(current.links || []).length}</em></div>
            {(current.links || []).length ? (
              <ul>
                {current.links.map((link, index) => (
                  <li key={`${link.type}${link.ref}${index}`}>
                    <span>{linkLabel(link)}</span>
                    <button type="button" className="icon-button" onClick={() => removeLink(current, index)} aria-label={L('Verbindung entfernen', 'Remove connection')}><CloseIcon size={14} /></button>
                  </li>
                ))}
              </ul>
            ) : <small>{L('Noch nichts angeschlossen.', 'Nothing connected yet.')}</small>}
            <label><span>{L('Gerät anschließen', 'Connect a device')}</span>
              <PortalSelect value="" onChange={(event) => addLink(current, event.target.value)}>
                <option value="">{L('Auswählen…', 'Choose…')}</option>
                {items.filter((item) => item.id !== current.id).map((item) => <option key={item.id} value={`item|${item.id}`}>{`Rack · ${itemLabel(item)}`}</option>)}
                {deviceOptions.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                <option value="custom">{L('Eigenes Objekt…', 'Own object…')}</option>
              </PortalSelect>
            </label>
            {linkDraft !== null ? (
              <div className="rack-link-custom">
                <input value={linkDraft} onChange={(event) => setLinkDraft(event.target.value)} maxLength={80} placeholder={L('z. B. Synology NAS', 'e.g. Synology NAS')} autoFocus onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addCustomLink(current); } }} />
                <button type="button" className="btn-secondary" onClick={() => addCustomLink(current)} disabled={!linkDraft.trim()}>{L('Hinzufügen', 'Add')}</button>
              </div>
            ) : null}
          </div>
        ) : null}
        <label className="span-full"><span>{L('Notiz', 'Note')}</span>
          <input value={current.note} onChange={(event) => updateItem(current.id, { note: event.target.value })} maxLength={300} />
        </label>
      </div>
      <div className="svc-panel-actions">
        <button type="button" className="btn-danger" onClick={() => removeItem(current.id)}>{L('Entfernen', 'Remove')}</button>
        <button type="button" className="btn-secondary" onClick={() => { setPlacing({ moveId: current.id }); setSelectedItem(null); }}>{L('Verschieben', 'Move')}</button>
        {/* 1.5.122: Save instead of the X at the top: stores right away (no waiting for the autosave) and closes */}
        <button type="button" className="btn-primary" onClick={saveAndClose}>{L('Speichern', 'Save')}</button>
      </div>
    </div>
  ) : null;

  return (
    <div className="settings-layout-clean user-racks rack-look-b">
      {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}

      {/* 1.5.122: no card title: it repeated the page title above */}
      <SectionCard
        subtitle={L('Racks mit Vorder- und Rückansicht planen. Komponenten hineinziehen oder antippen und dann eine freie Höheneinheit wählen.', 'Plan racks with a front and a rear view. Drag components in, or tap one and then a free height unit.')}
        className="admin-services-list-card"
        action={createButton}
      >
        {loading ? <div className="page-state-clean compact-state">{L('Wird geladen…', 'Loading…')}</div> : null}
        {!loading && !racks.length ? (
          <>
            <EmptyState title={L('Noch keine Racks', 'No racks yet')} text={L('Lege ein Rack an und plane darin Server, Switches, USV und mehr.', 'Create a rack and plan servers, switches, UPS and more in it.')} />
          </>
        ) : null}

        {rack ? (
          <>
            <div className="app-store-toolbar rack-toolbar">
              <div className="app-store-categories">
                {racks.map((item) => (
                  <button key={item.id} type="button" className={`app-store-chip ${item.id === rack.id ? 'active' : ''}`} onClick={() => { setSelectedId(item.id); setSelectedItem(null); setPlacing(null); }}>
                    {item.name} <span className="admin-filter-count">{item.heightU}U</span>
                  </button>
                ))}
              </div>
              <div className="rack-toolbar-right">
                {dual ? null : <div className="svc-view-toggle rack-side-toggle" role="group" aria-label={L('Ansicht', 'View')}>
                  <button type="button" className={side === 'front' ? 'active' : ''} aria-pressed={side === 'front'} onClick={() => { setSide('front'); setSelectedItem(null); }}>{L('Vorne', 'Front')}</button>
                  <button type="button" className={side === 'rear' ? 'active' : ''} aria-pressed={side === 'rear'} onClick={() => { setSide('rear'); setSelectedItem(null); }}>{L('Hinten', 'Rear')}</button>
                </div>}
                <ActionMenu
                  label={L('Rack-Aktionen', 'Rack actions')}
                  items={[
                    { key: 'edit', label: L('Bearbeiten', 'Edit'), icon: <SettingsIcon size={16} />, onClick: () => { setFormError(''); setRackForm({ id: rack.id, name: rack.name, heightU: String(rack.heightU), location: rack.location }); } },
                    { key: 'delete', label: L('Löschen', 'Delete'), icon: <TrashIcon size={16} />, onClick: () => setConfirmDelete(rack), danger: true }
                  ]}
                />
              </div>
            </div>

            {placing ? (
              <div className="rack-place-hint" role="status">
                <span>{placing.moveId
                  ? L('Tippe auf die neue Höheneinheit.', 'Tap the new height unit.')
                  : L(`${componentName(placing.kind, de)}: tippe auf eine freie Höheneinheit oder ziehe es ins Rack.`, `${componentName(placing.kind, de)}: tap a free height unit or drag it into the rack.`)}</span>
                <button type="button" className="btn-secondary btn-small" onClick={() => setPlacing(null)}>{L('Abbrechen', 'Cancel')}</button>
              </div>
            ) : null}

            <div className="rack-workspace" ref={workspaceRef}>
              <div className="rack-stage" ref={stageRef}>
                <div className="rack-meta">
                  <strong>{rack.name}</strong>
                  <span>{(dual ? [rack.location, `${rack.heightU}U`] : [rack.location, `${usedOn(side)} / ${rack.heightU}U ${L('belegt', 'used')}`, side === 'front' ? L('Vorderseite', 'Front') : L('Rückseite', 'Rear')]).filter(Boolean).join(' · ')}</span>
                  {hint ? <span className="rack-saved">{hint}</span> : null}
                </div>
                {dual ? (
                  <div className="rack-pair">
                    {['front', 'rear'].map((frameSide) => (
                      <div key={frameSide} className="rack-pair-col">
                        <div className="rack-side-label">{frameSide === 'front' ? L('Vorderseite', 'Front') : L('Rückseite', 'Rear')} <span>{`${usedOn(frameSide)} / ${rack.heightU}U`}</span></div>
                        {renderFrame(frameSide)}
                      </div>
                    ))}
                  </div>
                ) : renderFrame(side)}
              </div>
              <aside className="rack-side-panel">
                {editor || (
                  <>
                    <h3 className="rack-panel-title">{L('Komponenten', 'Components')}</h3>
                    {palette}
                  </>
                )}
              </aside>
            </div>
          </>
        ) : null}
      </SectionCard>

      {rackForm ? (
        <Modal title={rackForm.id ? L('Rack bearbeiten', 'Edit rack') : L('Rack anlegen', 'Create rack')} onClose={() => setRackForm(null)} className="task-modal rack-modal" disableBackdropClose>
          <form className="svc-flat-form task-form" onSubmit={saveRackForm}>
            {formError ? <InlineNotice tone="danger" persistent>{formError}</InlineNotice> : null}
            <div className="svc-flat-grid">
              <label><span>{L('Name', 'Name')}</span><input value={rackForm.name} onChange={(event) => setRackForm({ ...rackForm, name: event.target.value })} maxLength={80} required autoFocus placeholder={L('z. B. Keller', 'e.g. Basement')} /></label>
              <label><span>{L('Höhe in U', 'Height in U')}</span><input inputMode="numeric" value={rackForm.heightU} onChange={(event) => setRackForm({ ...rackForm, heightU: event.target.value.replace(/[^0-9]/g, '').slice(0, 2) })} placeholder="42" required /></label>
              <label className="span-full"><span>{L('Standort (optional)', 'Location (optional)')}</span><input value={rackForm.location} onChange={(event) => setRackForm({ ...rackForm, location: event.target.value })} maxLength={120} /></label>
            </div>
            <div className="svc-panel-actions">
              <button type="button" className="btn-secondary" onClick={() => setRackForm(null)}>{L('Abbrechen', 'Cancel')}</button>
              <button type="submit" className="btn-primary" disabled={!rackForm.name.trim() || !rackForm.heightU}>{L('Speichern', 'Save')}</button>
            </div>
          </form>
        </Modal>
      ) : null}

      {confirmDelete ? (
        <Modal title={L('Rack löschen', 'Delete rack')} onClose={() => setConfirmDelete(null)} className="task-delete-modal">
          <p>{L(`„${confirmDelete.name}“ und seine Planung werden gelöscht. Server und Nodes bleiben unverändert.`, `"${confirmDelete.name}" and its plan are deleted. Servers and nodes are not changed.`)}</p>
          <div className="svc-panel-actions">
            <button type="button" className="btn-secondary" onClick={() => setConfirmDelete(null)}>{L('Abbrechen', 'Cancel')}</button>
            <button type="button" className="btn-danger" onClick={removeRack}>{L('Löschen', 'Delete')}</button>
          </div>
        </Modal>
      ) : null}
    </div>
  );
}
