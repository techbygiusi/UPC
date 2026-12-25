import React, { useEffect, useMemo, useRef, useState } from 'react';
import { overviewLayoutApi, getErrorMessage } from '../services/api';
import { InlineNotice } from './UiBits';
import '../styles/overviewBoard.css';

/*
 * 1.5.56: own overview. Users and administrators choose modules and arrange them in a fixed
 * grid of 12 columns. The layout is stored on the server per account and view (scope "user"
 * or "admin"), so it is the same in every browser. "Only for me": the user view and the
 * administration each have their own layout.
 *
 * modules: [{ type, label, de, w, h, render: () => node, standard: true|false, at?: { x, y } }]
 * Modules that are not available (render returns null or the module is missing) are skipped.
 */
export const OVERVIEW_COLUMNS = 12;
// 1.5.149: every module is 1h to 4h high (fixed row height, see overviewBoard.css), so modules side by side end at the same line
export const OVERVIEW_MAX_H = 4;
const clampH = (h) => Math.min(Math.max(Math.round(Number(h) || 1), 1), OVERVIEW_MAX_H);
// smaller screens: span in the 6 column grid (tablet) and the 2 column grid (phone)
const tabletSpan = (w) => (w <= 2 ? 2 : w <= 4 ? 3 : 6);
const phoneSpan = (w) => (w <= 3 ? 1 : 2);

const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const byPosition = (a, b) => a.y - b.y || a.x - b.x;

function compact(list, pinned = '') {
  const out = [];
  for (const item of [...list].sort(byPosition)) {
    const next = { ...item };
    if (next.type !== pinned) {
      while (next.y > 0 && !out.some((other) => overlap(other, { ...next, y: next.y - 1 }))) next.y -= 1;
    }
    out.push(next);
  }
  return out;
}

// The moved module keeps its place; the others move down out of its way, then everything moves up.
function resolve(list, movedType) {
  const moved = list.find((item) => item.type === movedType);
  if (!moved) return compact(list);
  const placed = [moved];
  for (const item of list.filter((entry) => entry.type !== movedType).sort(byPosition)) {
    const next = { ...item };
    while (placed.some((other) => overlap(other, next))) next.y += 1;
    placed.push(next);
  }
  return compact(placed, movedType);
}

function pack(definitions) {
  // 1.5.143: a module may bring its own place in the standard layout (at: { x, y }); the others follow below
  const out = [];
  definitions.filter((definition) => definition.at).forEach((definition) => {
    const w = Math.min(definition.w, OVERVIEW_COLUMNS);
    out.push({ type: definition.type, x: Math.min(Math.max(Number(definition.at.x) || 0, 0), OVERVIEW_COLUMNS - w), y: Math.max(Number(definition.at.y) || 0, 0), w, h: definition.h });
  });
  let x = 0;
  let y = out.reduce((bottom, item) => Math.max(bottom, item.y + item.h), 0);
  let rowHeight = 0;
  definitions.filter((definition) => !definition.at).forEach((definition) => {
    const w = Math.min(definition.w, OVERVIEW_COLUMNS);
    if (x + w > OVERVIEW_COLUMNS) { x = 0; y += rowHeight; rowHeight = 0; }
    out.push({ type: definition.type, x, y, w, h: definition.h });
    x += w;
    rowHeight = Math.max(rowHeight, definition.h);
  });
  return out;
}

function rowTracks(grid) {
  const tracks = getComputedStyle(grid).gridTemplateRows.split(' ').map((value) => parseFloat(value)).filter((value) => Number.isFinite(value));
  return tracks.length ? tracks : [110];
}

export default function OverviewBoard({ scope = 'user', language = 'en', modules = [], className = '', revision = 0, retired = [], introduced = [], onActiveChange = null }) {
  const de = language === 'de';
  const available = useMemo(() => modules.filter((item) => item && typeof item.render === 'function'), [modules]);
  const byType = useMemo(() => new Map(available.map((item) => [item.type, item])), [available]);
  const standard = useMemo(() => pack(available.filter((item) => item.standard !== false)), [available]);
  const [stored, setStored] = useState(undefined); // undefined = loading, null = standard
  const [draft, setDraft] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const gridRef = useRef(null);
  const dragRef = useRef(null);
  const editing = draft !== null;

  useEffect(() => {
    let alive = true;
    overviewLayoutApi.get(scope)
      .then((response) => { if (alive) setStored(response.data?.layout || null); })
      .catch(() => { if (alive) setStored(null); });
    return () => { alive = false; };
  }, [scope]);

  // 1.5.97: a saved layout from before `revision` gets the new standard modules once at the top
  // (only the types in `introduced`) and loses the `retired` ones; everything else stays where the user put it.
  const upgraded = useMemo(() => {
    if (!stored?.modules || !revision || Number(stored.revision || 0) >= revision) return stored?.modules || null;
    const keep = stored.modules.filter((item) => !retired.includes(item.type));
    const have = new Set(keep.map((item) => item.type));
    const added = standard.filter((item) => introduced.includes(item.type) && !have.has(item.type));
    const height = added.reduce((max, item) => Math.max(max, item.y + item.h), 0);
    return [...added, ...keep.map((item) => ({ ...item, y: item.y + height }))];
  }, [stored, standard, revision, retired, introduced]);

  // 1.5.100: a module that only exists sometimes (e.g. Ceph, `autoAdd`) and was not there when the layout
  // was saved joins the layout once it exists, unless the user switched it off. With `pair` it takes the
  // left half next to its partner (Ceph next to Nodes) when the partner spans the full width.
  const withAuto = useMemo(() => {
    if (!upgraded) return null;
    const removed = new Set(stored?.removed || []);
    const missing = standard.filter((item) => byType.get(item.type)?.autoAdd && !removed.has(item.type) && !upgraded.some((entry) => entry.type === item.type));
    if (!missing.length) return upgraded;
    let list = upgraded.map((item) => ({ ...item }));
    missing.forEach((item) => {
      const partner = list.find((entry) => entry.type === byType.get(item.type).pair);
      if (partner && partner.w === OVERVIEW_COLUMNS) {
        partner.x = OVERVIEW_COLUMNS / 2; partner.w = OVERVIEW_COLUMNS / 2;
        list.push({ type: item.type, x: 0, y: partner.y, w: OVERVIEW_COLUMNS / 2, h: Math.max(item.h, partner.h) });
        partner.h = Math.max(item.h, partner.h);
      } else {
        list = [{ ...item, x: 0, y: 0 }, ...list.map((entry) => ({ ...entry, y: entry.y + item.h }))];
      }
    });
    return list;
  }, [upgraded, stored, standard, byType]);

  const current = useMemo(() => {
    const source = editing ? draft : (withAuto || standard);
    // 1.5.154: a module with `autoHeight` is as high as its content (one row grows with it), also in saved layouts
    return compact(source.filter((item) => byType.has(item.type)).map((item) => ({ ...item, w: Math.min(item.w, OVERVIEW_COLUMNS), h: byType.get(item.type).autoHeight ? 1 : clampH(item.h) })));
  }, [editing, draft, withAuto, standard, byType]);

  // 1.5.149: the page learns which modules are shown (the new tiles only load their data then)
  const activeKey = stored === undefined ? '' : current.map((item) => item.type).sort().join(',');
  useEffect(() => { if (onActiveChange && stored !== undefined) onActiveChange(activeKey ? activeKey.split(',') : []); }, [activeKey, stored, onActiveChange]);

  const startEdit = () => { setError(''); setDraft(current); };
  const cancel = () => { setDraft(null); setError(''); };
  const save = async (layout) => {
    setBusy(true); setError('');
    try {
      const removed = layout ? standard.map((item) => item.type).filter((type) => !layout.some((entry) => entry.type === type)) : [];
      const kept = (stored?.removed || []).filter((type) => !byType.has(type) && !(layout || []).some((entry) => entry.type === type));
      const response = await overviewLayoutApi.save(scope, layout ? { modules: layout, ...(revision ? { revision } : {}), removed: [...new Set([...removed, ...kept])] } : null);
      setStored(response.data?.layout || null);
      setDraft(null);
    } catch (err) {
      setError(getErrorMessage(err, de ? 'Die Übersicht konnte nicht gespeichert werden.' : 'The overview could not be saved.'));
    } finally { setBusy(false); }
  };

  const toggleModule = (definition, on) => setDraft((list) => {
    if (!on) return compact(list.filter((item) => item.type !== definition.type));
    const bottom = list.reduce((max, item) => Math.max(max, item.y + item.h), 0);
    return [...list, { type: definition.type, x: 0, y: bottom, w: Math.min(definition.w, OVERVIEW_COLUMNS), h: clampH(definition.h) }];
  });

  const pointerCell = (event) => {
    const grid = gridRef.current;
    if (!grid) return { x: 0, y: 0 };
    const rect = grid.getBoundingClientRect();
    const gap = parseFloat(getComputedStyle(grid).columnGap) || 16;
    const column = (rect.width - gap * (OVERVIEW_COLUMNS - 1)) / OVERVIEW_COLUMNS;
    const x = Math.floor((event.clientX - rect.left + gap / 2) / (column + gap));
    const tracks = rowTracks(grid);
    let top = rect.top;
    let y = 0;
    const rowGap = parseFloat(getComputedStyle(grid).rowGap) || gap;
    while (y < 200) {
      const height = tracks[y] ?? tracks[tracks.length - 1];
      if (event.clientY < top + height + rowGap / 2) break;
      top += height + rowGap;
      y += 1;
    }
    return { x, y };
  };

  const down = (event, item, mode) => {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const cell = pointerCell(event);
    dragRef.current = { type: item.type, mode, offsetX: cell.x - item.x, offsetY: cell.y - item.y };
  };
  const move = (event) => {
    const drag = dragRef.current;
    if (!drag) return;
    const cell = pointerCell(event);
    const definition = byType.get(drag.type);
    setDraft((list) => {
      const item = list.find((entry) => entry.type === drag.type);
      if (!item) return list;
      let next;
      if (drag.mode === 'move') {
        next = { ...item, x: Math.min(Math.max(cell.x - drag.offsetX, 0), OVERVIEW_COLUMNS - item.w), y: Math.max(cell.y - drag.offsetY, 0) };
      } else {
        const minW = Math.min(definition?.minW || 2, OVERVIEW_COLUMNS);
        next = { ...item, w: Math.min(Math.max(cell.x - item.x + 1, minW), OVERVIEW_COLUMNS - item.x), h: clampH(cell.y - item.y + 1) };
      }
      if (next.x === item.x && next.y === item.y && next.w === item.w && next.h === item.h) return list;
      return resolve(list.map((entry) => (entry.type === item.type ? next : entry)), item.type);
    });
  };
  const up = () => { dragRef.current = null; };

  const nudge = (event, item) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!step) return;
    event.preventDefault();
    setDraft((list) => resolve(list.map((entry) => (entry.type === item.type
      ? { ...entry, x: Math.min(Math.max(entry.x + step[0], 0), OVERVIEW_COLUMNS - entry.w), y: Math.max(entry.y + step[1], 0) }
      : entry)), item.type));
  };

  if (stored === undefined) return <div className={`ov-board ${className}`.trim()} aria-busy="true" />;
  const active = new Set(current.map((item) => item.type));

  return (
    <div className={`ov-board ${editing ? 'is-editing' : ''} ${className}`.trim()}>
      {!editing ? null : (
        <section className="ov-palette" aria-label={de ? 'Module' : 'Modules'}>
          <div className="ov-palette-head">
            <strong>{de ? 'Module' : 'Modules'}</strong>
            <span>{de ? 'Module ein- und ausschalten. Im Raster am Griff verschieben, an der Ecke unten rechts in der Größe ändern. Pfeiltasten verschieben auch.' : 'Switch modules on and off. In the grid, move them by the handle and resize them at the bottom right corner. Arrow keys move too.'}</span>
          </div>
          <div className="ov-palette-list">
            {available.map((definition) => {
              const on = active.has(definition.type);
              return (
                <div className="ov-palette-item" key={definition.type}>
                  <span>{de ? (definition.de || definition.label) : definition.label}</span>
                  <button type="button" role="switch" aria-checked={on} aria-label={definition.label} className={`toggle-clean ${on ? 'active' : ''}`} onClick={() => toggleModule(definition, !on)}><span /></button>
                </div>
              );
            })}
          </div>
        </section>
      )}
      {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
      <div ref={gridRef} className="ov-grid" onPointerMove={editing ? move : undefined} onPointerUp={editing ? up : undefined} onPointerCancel={editing ? up : undefined}>
        {[...current].sort(byPosition).map((item) => {
          const definition = byType.get(item.type);
          const content = definition.render();
          return (
            <div
              key={item.type}
              className={`ov-cell ov-${item.type}`}
              style={{ gridColumn: `${item.x + 1} / span ${item.w}`, gridRow: `${item.y + 1} / span ${item.h}`, '--ov-h': item.h, '--ov-tablet': tabletSpan(item.w), '--ov-phone': phoneSpan(item.w) }}
            >
              {editing ? (
                <div className="ov-edit-bar">
                  <button type="button" className="ov-handle" aria-label={de ? 'Verschieben' : 'Move'} onPointerDown={(event) => down(event, item, 'move')} onKeyDown={(event) => nudge(event, item)}>
                    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M8 5h3v3H8zM13 5h3v3h-3zM8 10.5h3v3H8zM13 10.5h3v3h-3zM8 16h3v3H8zM13 16h3v3h-3z" /></svg>
                    <span>{de ? (definition.de || definition.label) : definition.label}</span>
                    <em className="ov-size">{item.h}h</em>
                  </button>
                  <button type="button" className="ov-remove" onClick={() => toggleModule(definition, false)}>{de ? 'Entfernen' : 'Remove'}</button>
                </div>
              ) : null}
              <div className="ov-content">{content || <div className="ov-empty">{de ? 'Hier gibt es gerade nichts anzuzeigen.' : 'Nothing to show here right now.'}</div>}</div>
              {editing ? <span className="ov-resize" aria-hidden="true" onPointerDown={(event) => down(event, item, 'resize')} /> : null}
            </div>
          );
        })}
      </div>
      {!editing ? (
        <div className="ov-toolbar">
          <button type="button" className="btn-secondary" onClick={startEdit}>{de ? 'Übersicht anpassen' : 'Customize overview'}</button>
        </div>
      ) : null}
      {editing ? (
        <div className="form-actions ov-actions">
          <button type="button" className="btn-secondary" onClick={() => setDraft(standard)} disabled={busy}>{de ? 'Standard' : 'Default'}</button>
          <button type="button" className="btn-secondary" onClick={cancel} disabled={busy}>{de ? 'Abbrechen' : 'Cancel'}</button>
          <button type="button" className="btn-primary" onClick={() => save(draft)} disabled={busy}>{busy ? (de ? 'Speichert…' : 'Saving…') : (de ? 'Übersicht speichern' : 'Save overview')}</button>
        </div>
      ) : null}
    </div>
  );
}
