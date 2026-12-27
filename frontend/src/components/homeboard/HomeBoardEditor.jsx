import useUrlTab from '../../hooks/useUrlTab'; // 1.5.158
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { homeBoardApi, getErrorMessage } from '../../services/api';
import { portalConfirm } from '../../services/confirm';
import { safeHttpUrl } from '../../utils/safeUrl';
import { useFloatingSave } from '../FloatingSave';
import { AppIcon } from '../AppStoreShared';
import { ChevronRightIcon, ArrowLeftIcon, OpenExternalIcon, PlusIcon, RefreshIcon } from '../Icons';
import Modal from '../Modal';
import PageSkeleton from '../PageSkeleton';
import PillTabs from '../PillTabs';
import PortalSelect from '../PortalSelect';
import TrashButton from '../TrashButton';
import { InlineNotice } from '../UiBits';
import HomeBoard, { groupLabel } from './HomeBoard';
import '../../styles/homeBoard.css';

// 1.5.158: Admin › Dashboard. The groups stand side by side like on the page itself: drag apps and groups to where
// they belong, click an app to change it. "Who sees what" only exists for "Share with friends" per person.
const LINKS = 'links';
const randomId = (prefix) => `${prefix}${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
const VALUE_LABELS = { none: ['No values', 'Ohne Werte'], load: ['CPU and RAM', 'CPU und RAM'], full: ['CPU, RAM, uptime', 'CPU, RAM, Laufzeit'] };
const ACCESS_LABELS = { me: ['Only me', 'Nur ich'], shared: ['Shared', 'Freigegeben'], all: ['Everyone', 'Alle'] };

function Seg({ label, value, options, onChange, className = '' }) {
  return (
    <div className={`hbe-seg ${className}`} role="radiogroup" aria-label={label}>
      {options.map(([key, text, disabled]) => <button key={key} type="button" role="radio" aria-checked={key === value} disabled={disabled} className={key === value ? 'is-active' : ''} onClick={() => onChange(key)}>{text}</button>)}
    </div>
  );
}

function Toggle({ label, checked, onChange }) {
  return <button type="button" role="switch" aria-checked={!!checked} aria-label={label} className={`toggle-clean ${checked ? 'active' : ''}`} onClick={() => onChange(!checked)}><span /></button>;
}

function Grip() {
  return <svg className="hbe-grip" viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">{[3, 8, 13].flatMap((y) => [5, 11].map((x) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.5" />))}</svg>;
}

// Moves an item to a place: group null = not on the page, index = position among the items of that group.
export function moveItem(layout, id, group, index) {
  const item = layout.items.find((entry) => entry.id === id);
  if (!item || (item.kind === 'link' && !group)) return layout;
  const rest = layout.items.filter((entry) => entry.id !== id);
  const inGroup = rest.filter((entry) => entry.group === group);
  const before = inGroup[index];
  const at = before ? rest.indexOf(before) : rest.length;
  return { ...layout, items: [...rest.slice(0, at), { ...item, group }, ...rest.slice(at)] };
}

/** Pointer dragging of cards and columns, mouse and touch. A press without movement stays a click. */
function useDragging({ update, onClick }) {
  const [drag, setDrag] = useState(null);
  const press = useRef(null);
  const handlers = useRef({});
  handlers.current = { update, onClick };

  const targetAt = (x, y, id) => {
    const zones = [...document.querySelectorAll('[data-hbe-group]')];
    let best = null;
    zones.forEach((zone) => {
      const r = zone.getBoundingClientRect();
      const distance = Math.max(r.left - x, 0, x - r.right) + Math.max(r.top - y, 0, y - r.bottom);
      if (!best || distance < best.distance) best = { zone, distance };
    });
    if (!best) return null;
    const cards = [...best.zone.querySelectorAll('[data-hbe-item]')].filter((card) => card.getAttribute('data-hbe-item') !== id);
    const index = cards.filter((card) => {
      const r = card.getBoundingClientRect();
      if (y > r.bottom) return true;
      return y > r.top + (best.zone.hasAttribute('data-hbe-row') ? 0 : r.height / 2) && (best.zone.hasAttribute('data-hbe-row') ? x > r.left + r.width / 2 : true);
    }).length;
    return { group: best.zone.getAttribute('data-hbe-group') || null, index };
  };

  const start = (event, id, type) => {
    if (event.button > 0 || (event.pointerType !== 'mouse' && type === 'item' && !event.target.closest('.hbe-grip-hit'))) return;
    const element = event.currentTarget.closest(type === 'item' ? '[data-hbe-item]' : '[data-hbe-column]');
    const r = element.getBoundingClientRect();
    press.current = { id, type, x: event.clientX, y: event.clientY, dx: event.clientX - r.left, dy: event.clientY - r.top, width: r.width, height: r.height, moved: false, pointerId: event.pointerId };
  };

  useEffect(() => {
    let frame = 0;
    const scroll = () => {
      const current = press.current;
      if (!current?.moved) return;
      const edge = 70;
      const speed = current.cy < edge ? -(edge - current.cy) / 5 : current.cy > window.innerHeight - edge ? (current.cy - window.innerHeight + edge) / 5 : 0;
      if (speed) window.scrollBy(0, speed);
      frame = window.requestAnimationFrame(scroll);
    };
    const move = (event) => {
      const current = press.current;
      if (!current || event.pointerId !== current.pointerId) return;
      current.cx = event.clientX; current.cy = event.clientY;
      if (!current.moved) {
        if (Math.hypot(event.clientX - current.x, event.clientY - current.y) < 6) return;
        current.moved = true;
        document.body.classList.add('hbe-dragging');
        frame = window.requestAnimationFrame(scroll);
      }
      event.preventDefault();
      if (current.type === 'group') {
        const over = [...document.querySelectorAll('[data-hbe-column]')].find((column) => {
          const r = column.getBoundingClientRect();
          return event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom;
        })?.getAttribute('data-hbe-column');
        if (over && over !== current.id && over !== current.last) {
          handlers.current.update((layout) => {
            const from = layout.groups.findIndex((group) => group.id === current.id);
            const to = layout.groups.findIndex((group) => group.id === over);
            if (from < 0 || to < 0 || over === LINKS) return layout;
            const groups = [...layout.groups];
            groups.splice(to, 0, groups.splice(from, 1)[0]);
            return { ...layout, groups };
          });
        }
        current.last = over;
        setDrag({ ...current });
        return;
      }
      setDrag({ ...current, target: targetAt(event.clientX, event.clientY, current.id) });
    };
    const end = (event) => {
      const current = press.current;
      if (!current || event.pointerId !== current.pointerId) return;
      press.current = null;
      window.cancelAnimationFrame(frame);
      document.body.classList.remove('hbe-dragging');
      setDrag(null);
      if (!current.moved) return;
      if (event.type === 'pointerup' && current.type === 'item') {
        const target = targetAt(event.clientX, event.clientY, current.id);
        if (target) handlers.current.update((layout) => moveItem(layout, current.id, target.group, target.index));
      }
      // the click that follows the drag must not open the card
      const stop = (click) => { click.stopPropagation(); click.preventDefault(); };
      window.addEventListener('click', stop, { capture: true, once: true });
      window.setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 0);
    };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    return () => {
      window.cancelAnimationFrame(frame);
      document.body.classList.remove('hbe-dragging');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
  }, []);
  return { drag, start };
}

function ItemDialog({ item, entry, groups, mode, isPublic, de, onSave, onRemove, onClose }) {
  const t = (en, german) => (de ? german : en);
  const auto = { name: entry?.name || '', description: (de ? entry?.descriptionDe : entry?.descriptionEn) || '', url: entry?.url || '' };
  const [form, setForm] = useState({ name: item.name || auto.name, description: item.description ?? auto.description, url: item.url || auto.url, group: item.group || groups[0]?.id || LINKS, values: item.values, access: item.access, public: item.public });
  const [error, setError] = useState('');
  const link = item.kind === 'link';
  const set = (patch) => setForm((current) => ({ ...current, ...patch }));
  const submit = (event) => {
    event.preventDefault();
    if (link && !form.name.trim()) { setError(t('Enter a name.', 'Gib einen Namen ein.')); return; }
    if ((link || form.url.trim()) && !safeHttpUrl(form.url)) { setError(t('Enter an address starting with http:// or https://.', 'Gib eine Adresse ein, die mit http:// oder https:// beginnt.')); return; }
    onSave({
      ...item, ...form,
      name: !link && form.name.trim() === auto.name ? '' : form.name.trim(),
      description: !link && form.description.trim() === auto.description ? null : form.description.trim(),
      url: !link && form.url.trim() === auto.url ? '' : safeHttpUrl(form.url)
    });
  };
  return (
    <Modal title={link ? (item.isNew ? t('Add link', 'Link hinzufügen') : t('Edit link', 'Link bearbeiten')) : (item.name || auto.name)} onClose={onClose} className="hbe-dialog" hideClose>
      <form className="hbe-form" onSubmit={submit} data-no-i18n="true" noValidate>
        {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
        <div className="hbe-two">
          <label><span>Name</span><input value={form.name} maxLength={60} onChange={(event) => set({ name: event.target.value })} /></label>
          <label><span>{t('Group', 'Gruppe')}</span><PortalSelect value={form.group} onChange={(event) => set({ group: event.target.value })} aria-label={t('Group', 'Gruppe')}>{groups.map((group) => <option key={group.id} value={group.id}>{groupLabel(group, de ? 'de' : 'en')}</option>)}</PortalSelect></label>
        </div>
        {form.group !== LINKS ? <label><span>{t('Description', 'Beschreibung')}</span><input value={form.description} maxLength={120} onChange={(event) => set({ description: event.target.value })} /></label> : null}
        <label><span>{t('Address', 'Adresse')}</span><input value={form.url} maxLength={500} inputMode="url" autoCapitalize="none" spellCheck="false" placeholder="https://" onChange={(event) => set({ url: event.target.value })} /></label>
        {!link && form.group !== LINKS ? <div className="hbe-field"><span>{t('Values on the tile', 'Werte auf der Kachel')}</span><Seg label={t('Values on the tile', 'Werte auf der Kachel')} value={form.values} options={[['none', t('None', 'Keine')], ['load', t('CPU and RAM', 'CPU und RAM')], ['full', t('With uptime', 'Mit Laufzeit')]]} onChange={(values) => set({ values })} /></div> : null}
        {mode === 'person' ? (
          <div className="hbe-field"><span>{t('Visible to', 'Sichtbar für')}</span><Seg label={t('Visible to', 'Sichtbar für')} value={form.access} options={Object.entries(ACCESS_LABELS).filter(([key]) => !link || key !== 'shared').map(([key, text]) => [key, text[de ? 1 : 0]])} onChange={(access) => set({ access })} /></div>
        ) : isPublic ? (
          <div className="hbe-row"><span>{t('Also on the public link', 'Auch über den öffentlichen Link')}</span><Toggle label={t('Also on the public link', 'Auch über den öffentlichen Link')} checked={form.public} onChange={(value) => set({ public: value })} /></div>
        ) : null}
        <div className="form-actions">
          {link && !item.isNew ? <TrashButton label={t('Delete link', 'Link löschen')} onClick={onRemove} /> : null}
          {!link && item.group ? <button type="button" className="btn-secondary" onClick={onRemove}>{t('Hide', 'Ausblenden')}</button> : null}
          <button type="submit" className="btn-primary">{t('Done', 'Fertig')}</button>
        </div>
      </form>
    </Modal>
  );
}

function AddDialog({ group, hidden, entries, de, onAdd, onLink, onClose }) {
  const t = (en, german) => (de ? german : en);
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const list = hidden.map((item) => ({ item, entry: entries.get(item.resourceId), name: item.name || entries.get(item.resourceId)?.name || '' })).filter((row) => !q || `${row.name} ${row.entry?.app || ''}`.toLowerCase().includes(q));
  return (
    <Modal title={t(`Add to ${groupLabel(group, 'en')}`, `Zu ${groupLabel(group, 'de')} hinzufügen`)} onClose={onClose} className="hbe-dialog" hideClose>
      <div className="hbe-form" data-no-i18n="true">
        {hidden.length > 8 ? <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={t('Search', 'Suchen')} aria-label={t('Search', 'Suchen')} /> : null}
        {list.length ? <div className="hbe-pick">{list.map(({ item, entry, name }) => <button key={item.id} type="button" onClick={() => onAdd(item.id)}><AppIcon src={entry?.logo} name={name} size={36} /><span><strong>{name}</strong><small>{entry?.app || entry?.cluster}</small></span><PlusIcon size={18} /></button>)}</div>
          : <p className="hbe-note">{hidden.length ? t('Nothing found.', 'Nichts gefunden.') : t('All apps and servers are already on the page.', 'Alle Apps und Server sind schon auf der Startseite.')}</p>}
        <div className="form-actions">
          <button type="button" className="btn-secondary" onClick={onLink}>{t('Own link', 'Eigener Link')}</button>
          <button type="button" className="btn-primary" onClick={onClose}>{t('Done', 'Fertig')}</button>
        </div>
      </div>
    </Modal>
  );
}

function Builder({ layout, entries, mode, isPublic, publicValues, de, update, setPublicValues }) {
  const t = (en, german) => (de ? german : en);
  const language = de ? 'de' : 'en';
  const [editing, setEditing] = useState(null);
  const [adding, setAdding] = useState(null);
  const [renaming, setRenaming] = useState('');
  const { drag, start } = useDragging({ update });
  const nameOf = (item) => item.name || entries.get(item.resourceId)?.name || '';
  const moving = drag?.type === 'item' ? drag.id : '';
  const BLOCKS = [['greeting', 'Greeting', 'Begrüßung'], ['clock', 'Clock', 'Uhr'], ['usage', 'Usage', 'Auslastung'], ['search', 'Search', 'Suche'], ['nodes', 'Nodes', 'Nodes'], ['links', 'Links', 'Links']]
    .map(([key, en, german]) => [key, t(en, german)]);

  const removeGroup = (group) => update((current) => ({
    ...current,
    groups: current.groups.filter((item) => item.id !== group.id),
    items: current.items.map((item) => (item.group === group.id ? { ...item, group: item.kind === 'link' ? LINKS : null } : item))
  }));
  const addGroup = () => {
    const id = randomId('g');
    update((current) => {
      const groups = current.groups.filter((group) => group.id !== LINKS);
      return { ...current, groups: [...groups, { id, name: t('New group', 'Neue Gruppe'), category: '' }, ...current.groups.filter((group) => group.id === LINKS)] };
    });
    setRenaming(id);
  };
  const keyMove = (event, item) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setEditing(item); return; }
    const step = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[event.key];
    if (!step || !item.group) return;
    event.preventDefault();
    update((current) => {
      const inGroup = current.items.filter((entry) => entry.group === item.group);
      const index = inGroup.findIndex((entry) => entry.id === item.id);
      if (step[1]) return index + step[1] < 0 || index + step[1] >= inGroup.length ? current : moveItem(current, item.id, item.group, index + step[1]);
      const next = current.groups[current.groups.findIndex((group) => group.id === item.group) + step[0]];
      return next ? moveItem(current, item.id, next.id, index) : current;
    });
    const { currentTarget } = event;
    const id = item.id;
    window.requestAnimationFrame(() => { if (!currentTarget.isConnected) document.querySelector(`[data-hbe-item="${id}"]`)?.focus(); });
  };
  const note = (item) => {
    if (item.kind === 'link') return item.url.replace(/^https?:\/\//, '').replace(/\/$/, '');
    if (item.group === LINKS) return t('Link only', 'Nur Link');
    return VALUE_LABELS[item.values][de ? 1 : 0];
  };
  const card = (item, ghost = false) => (
    <div
      key={item.id}
      className={`hbe-card${ghost ? ' is-ghost' : ''}`}
      {...(ghost ? { 'aria-hidden': true, style: { left: drag.cx - drag.dx, top: drag.cy - drag.dy, width: drag.width } } : {
        'data-hbe-item': item.id, tabIndex: 0, role: 'button', 'aria-label': nameOf(item),
        onPointerDown: (event) => start(event, item.id, 'item'), onClick: () => setEditing(item), onKeyDown: (event) => keyMove(event, item)
      })}
    >
      <span className="hbe-grip-hit"><Grip /></span>
      <AppIcon src={entries.get(item.resourceId)?.logo} name={nameOf(item)} size={38} />
      <span className="hbe-card-text"><strong>{nameOf(item)}</strong><small>{note(item)}</small></span>
      {mode !== 'person' && isPublic && item.public ? <span className="status-badge neutral">{t('Public', 'Öffentlich')}</span> : null}
    </div>
  );
  const cards = (groupId) => {
    const list = layout.items.filter((item) => item.group === groupId && item.id !== moving).map((item) => card(item));
    if (moving && drag.target && drag.target.group === groupId) list.splice(drag.target.index, 0, <div key="gap" className="hbe-gap" style={{ height: drag.height, ...(groupId ? {} : { width: drag.width }) }} />);
    return list;
  };
  const hidden = layout.items.filter((item) => !item.group);
  const dragged = moving ? layout.items.find((item) => item.id === moving) : null;
  const target = adding ? layout.groups.find((group) => group.id === adding) : null;

  return (
    <>
      <div className="hbe-blocks">
        {BLOCKS.map(([key, label]) => <div key={key}><span>{label}</span><Toggle label={label} checked={layout.blocks[key]} onChange={(value) => update((current) => ({ ...current, blocks: { ...current.blocks, [key]: value } }))} /></div>)}
      </div>
      <div className="hbe-columns">
        {layout.groups.map((group) => {
          const label = groupLabel(group, language);
          const count = layout.items.filter((item) => item.group === group.id).length;
          return (
            <section key={group.id} className={`hbe-column${drag?.type === 'group' && drag.id === group.id ? ' is-moving' : ''}`} data-hbe-column={group.id}>
              <header>
                {group.id !== LINKS ? <span className="hbe-grip-hit" onPointerDown={(event) => start(event, group.id, 'group')}><Grip /></span> : null}
                {renaming === group.id ? (
                  <input
                    autoFocus maxLength={40} defaultValue={label} aria-label={t('Name of the group', 'Name der Gruppe')}
                    onFocus={(event) => event.target.select()}
                    onBlur={(event) => { const name = event.target.value.trim(); if (name && name !== label) update((current) => ({ ...current, groups: current.groups.map((item) => (item.id === group.id ? { ...item, name } : item)) })); setRenaming(''); }}
                    onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { event.currentTarget.value = label; event.currentTarget.blur(); } }}
                  />
                ) : <button type="button" className="hbe-name" title={t('Rename', 'Umbenennen')} onClick={() => setRenaming(group.id)}>{label}</button>}
                {renaming === group.id && group.id !== LINKS ? <TrashButton small label={t('Remove group', 'Gruppe entfernen')} onPointerDown={(event) => event.preventDefault()} onMouseDown={(event) => event.preventDefault()} onClick={() => { setRenaming(''); removeGroup(group); }} /> : <em>{count}</em>}
              </header>
              <div className="hbe-cards" data-hbe-group={group.id}>{cards(group.id)}</div>
              <button type="button" className="hbe-add" onClick={() => (group.id === LINKS ? setEditing({ id: randomId('l'), kind: 'link', isNew: true, group: LINKS, name: '', description: '', url: '', access: 'all', public: false, values: 'none' }) : setAdding(group.id))}>{t('Add', 'Hinzufügen')}</button>
            </section>
          );
        })}
      </div>
      <section className="hbe-hidden">
        <h3>{t('Not on the page', 'Nicht auf der Startseite')}</h3>
        <div className="hbe-tray" data-hbe-group="" data-hbe-row="">{cards(null)}{!hidden.length && !(moving && drag.target?.group === null) ? <span className="hbe-note">{t('Drag apps here to take them off the page.', 'Zieh Apps hierher, um sie von der Startseite zu nehmen.')}</span> : null}</div>
      </section>
      <div className="hbe-bottom">
        {isPublic && mode !== 'person' ? <div className="hbe-inline"><Toggle label={t('Values on the public link', 'Werte auch über den öffentlichen Link')} checked={publicValues} onChange={setPublicValues} /><span>{t('Values on the public link', 'Werte auch über den öffentlichen Link')}</span></div> : null}
        <div className="hbe-inline"><Toggle label={t('Add new apps automatically', 'Neue Apps automatisch aufnehmen')} checked={layout.autoAdd} onChange={(value) => update((current) => ({ ...current, autoAdd: value }))} /><span>{t('Add new apps automatically', 'Neue Apps automatisch aufnehmen')}</span></div>
        <button type="button" className="btn-secondary" onClick={addGroup}>{t('New group', 'Neue Gruppe')}</button>
      </div>
      {dragged ? createPortal(card(dragged, true), document.body) : null}
      {target ? <AddDialog group={target} hidden={hidden} entries={entries} de={de} onClose={() => setAdding(null)}
        onAdd={(id) => update((current) => moveItem(current, id, target.id, Infinity))}
        onLink={() => { setAdding(null); setEditing({ id: randomId('l'), kind: 'link', isNew: true, group: target.id, name: '', description: '', url: '', access: 'all', public: false, values: 'none' }); }} /> : null}
      {editing ? <ItemDialog key={editing.id} item={editing} entry={entries.get(editing.resourceId)} groups={layout.groups} mode={mode} isPublic={isPublic} de={de} onClose={() => setEditing(null)}
        onRemove={() => { const { id, kind } = editing; update((current) => (kind === 'link' ? { ...current, items: current.items.filter((item) => item.id !== id) } : moveItem(current, id, null, Infinity))); setEditing(null); }}
        onSave={({ isNew, ...next }) => {
          update((current) => {
            if (isNew) return { ...current, items: [...current.items, next] };
            const same = { ...current, items: current.items.map((item) => (item.id === next.id ? { ...next, group: item.group } : item)) };
            return current.items.find((item) => item.id === next.id)?.group === next.group ? same : moveItem(same, next.id, next.group, Infinity);
          });
          setEditing(null);
        }} /> : null}
    </>
  );
}

const seesItem = (item, entry, person) => {
  if (item.access === 'all') return true;
  if (person.type === 'guest' || item.access === 'me' || item.kind === 'link' || !entry) return false;
  if (person.type === 'user' && entry.users.includes(person.id)) return true;
  return entry.groupId !== null && person.groupIds.includes(entry.groupId);
};

function WhoSeesWhat({ layout, entries, people, isPublic, de, update, onPreview }) {
  const t = (en, german) => (de ? german : en);
  const ref = useRef(null);
  const [columns, setColumns] = useState(4);
  const [first, setFirst] = useState(0);
  useLayoutEffect(() => {
    const measure = () => setColumns(Math.max(1, Math.floor(((ref.current?.clientWidth || 1000) - 620) / 116)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  const everyone = [...people, ...(isPublic ? [{ type: 'guest', id: 0, name: t('Guest', 'Gast'), groupIds: [] }] : [])];
  const from = Math.min(first, Math.max(0, everyone.length - columns));
  const shown = everyone.slice(from, from + columns);
  const kind = { user: t('User', 'Benutzer'), group: t('Group', 'Gruppe'), guest: t('by link', 'über den Link') };
  const items = layout.groups.flatMap((group) => layout.items.filter((item) => item.group === group.id));
  const setAccess = (id, access) => update((current) => ({ ...current, items: current.items.map((item) => (item.id === id ? { ...item, access } : item)) }));
  return (
    <div ref={ref} className="hbe-who" style={{ '--hbe-people': shown.length }}>
      <div className="hbe-who-row is-head">
        <span>App</span><span>{t('Visible to', 'Sichtbar für')}</span>
        {shown.map((person) => <button key={`${person.type}${person.id}`} type="button" className="hbe-person" title={t(`Show the page of ${person.name}`, `Startseite von ${person.name} ansehen`)} onClick={() => onPreview(person.type === 'guest' ? 'guest' : `${person.type}:${person.id}`)}><strong>{person.name}</strong><small>{kind[person.type]}</small></button>)}
      </div>
      {items.map((item) => {
        const entry = entries.get(item.resourceId);
        const name = item.name || entry?.name || '';
        const seen = everyone.filter((person) => seesItem(item, entry, person));
        return (
          <div className="hbe-who-row" key={item.id}>
            <span className="hbe-who-app"><AppIcon src={entry?.logo} name={name} size={38} /><strong>{name}</strong></span>
            <Seg label={`${name}: ${t('Visible to', 'Sichtbar für')}`} value={item.kind === 'link' && item.access === 'shared' ? 'me' : item.access} options={Object.entries(ACCESS_LABELS).map(([key, text]) => [key, text[de ? 1 : 0], key === 'shared' && item.kind === 'link'])} onChange={(access) => setAccess(item.id, access)} />
            <small className="hbe-who-brief">{seen.length ? seen.map((person) => person.name).join(', ') : t('Only administrators', 'Nur Administratoren')}</small>
            {shown.map((person) => { const yes = seesItem(item, entry, person); return <span key={`${person.type}${person.id}`} className="hbe-dot-cell"><i className={`hbe-dot${yes ? ' is-on' : ''}`} role="img" aria-label={`${person.name}: ${yes ? t('sees it', 'sieht es') : t('does not see it', 'sieht es nicht')}`} /></span>; })}
          </div>
        );
      })}
      <div className="hbe-who-foot">
        <p className="hbe-note">{people.length ? t('"Shared" follows the access to the server: owner, group and shares. Click a person to see their page.', '„Freigegeben“ folgt dem Zugriff auf den Server: Besitzer, Gruppe und Freigaben. Klick auf eine Person zeigt ihre Startseite.') : t('There are no users yet.', 'Es gibt noch keine Benutzer.')}</p>
        {everyone.length > columns ? <div className="hbe-pager"><button type="button" className="btn-secondary" aria-label={t('Back', 'Zurück')} disabled={!from} onClick={() => setFirst(Math.max(0, from - columns))}><ArrowLeftIcon size={16} /></button><span>{t(`${from + 1} to ${from + shown.length} of ${everyone.length}`, `${from + 1} bis ${from + shown.length} von ${everyone.length}`)}</span><button type="button" className="btn-secondary" aria-label={t('Next', 'Weiter')} disabled={from + columns >= everyone.length} onClick={() => setFirst(from + columns)}><ChevronRightIcon size={16} /></button></div> : null}
      </div>
    </div>
  );
}

function Preview({ config, people, mode, as, setAs, de }) {
  const t = (en, german) => (de ? german : en);
  const [board, setBoard] = useState(null);
  const [error, setError] = useState('');
  const body = JSON.stringify(config);
  useEffect(() => {
    let stopped = false;
    setError('');
    homeBoardApi.preview(JSON.parse(body), as).then((response) => { if (!stopped) setBoard(response.data.board); })
      .catch((err) => { if (!stopped) setError(getErrorMessage(err, 'The preview could not be loaded.')); });
    return () => { stopped = true; };
  }, [body, as]);
  const choices = [['me', t('You', 'Du')], ...(mode === 'me' ? [] : people.map((person) => [`${person.type}:${person.id}`, person.type === 'group' ? t(`${person.name} (group)`, `${person.name} (Gruppe)`) : person.name])), ...(config.public ? [['guest', t('Guest by link', 'Gast über den Link')]] : [])];
  return (
    <div className="hbe-preview">
      {choices.length > 1 ? <label className="hbe-as"><span>{t('View as', 'Ansehen als')}</span><PortalSelect value={as} onChange={(event) => setAs(event.target.value)} aria-label={t('View as', 'Ansehen als')}>{choices.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</PortalSelect></label> : null}
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      {board ? <HomeBoard board={board} language={de ? 'de' : 'en'} embedded /> : error ? null : <PageSkeleton variant="dashboard" compact />}
    </div>
  );
}

export default function HomeBoardEditor({ language = 'en' }) {
  const de = language === 'de';
  const t = (en, german) => (de ? german : en);
  const [state, setState] = useState(null);
  const [draft, setDraft] = useState(null);
  const [token, setToken] = useState('');
  const [tab, setTab] = useUrlTab('build');
  const [as, setAs] = useState('me');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const take = useCallback((data) => {
    const { shareToken, ...config } = data.config;
    setState(data);
    setToken(shareToken);
    setDraft(config);
  }, []);
  useEffect(() => { homeBoardApi.admin().then((response) => take(response.data)).catch((err) => setError(getErrorMessage(err, 'The dashboard could not be loaded.'))); }, [take]);

  const { ref, dirty } = useFloatingSave({
    value: draft,
    ready: !!draft,
    onReset: setDraft,
    onSave: async () => {
      setError(''); setNotice('');
      try {
        const response = await homeBoardApi.save(draft);
        take(response.data);
        setNotice(t('Dashboard saved.', 'Dashboard gespeichert.'));
        return true;
      } catch (err) { setError(getErrorMessage(err, 'Dashboard could not be saved.')); return false; }
    }
  });
  const entries = useMemo(() => new Map((state?.catalog || []).map((entry) => [entry.resourceId, entry])), [state]);
  if (!draft) return error ? <InlineNotice tone="danger">{error}</InlineNotice> : <PageSkeleton variant="table" compact />;

  const mode = state.personal ? 'me' : draft.shareMode;
  const layout = draft.layouts[mode];
  const update = (change) => setDraft((current) => ({ ...current, layouts: { ...current.layouts, [mode]: change(current.layouts[mode]) } }));
  const tabs = [{ key: 'build', label: t('Layout', 'Aufbau') }, ...(mode === 'person' ? [{ key: 'who', label: t('Who sees what', 'Wer sieht was') }] : []), { key: 'preview', label: t('Preview', 'Vorschau') }];
  const activeTab = tabs.some((item) => item.key === tab) ? tab : 'build';
  const linkReady = draft.public && token;
  const url = `${window.location.origin}/board${linkReady ? `/${token}` : ''}`;
  const renew = async () => {
    if (!(await portalConfirm(t('New link\n\nThe old link stops working at once. Go on?', 'Neuer Link\n\nDer alte Link funktioniert dann sofort nicht mehr. Fortfahren?'), { confirmLabel: t('New link', 'Neuer Link'), cancelLabel: t('Cancel', 'Abbrechen') }))) return;
    setError(''); setNotice('');
    try { const response = await homeBoardApi.newLink(); setToken(response.data.shareToken); setNotice(t('New link created.', 'Neuer Link erstellt.')); } catch (err) { setError(getErrorMessage(err, 'Share link could not be created')); }
  };

  return (
    <div ref={ref} className="hbe" data-no-i18n="true">
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      {notice && !dirty ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
      <div className="hbe-head">
        <PillTabs label="Dashboard" language={language} tabs={tabs} active={activeTab} onChange={setTab} />
        <div className="hbe-share">
          {state.personal ? null : <Seg className="hbe-mode" label={t('Dashboard for friends', 'Dashboard für Freunde')} value={draft.shareMode} options={[['person', t('Per person', 'Pro Person')], ['general', t('General', 'Allgemein')]]} onChange={(shareMode) => { setAs('me'); setDraft((current) => ({ ...current, shareMode })); }} />}
          <div className="hbe-inline"><span>{t('Public link', 'Öffentlicher Link')}</span><Toggle label={t('Public link', 'Öffentlicher Link')} checked={draft.public} onChange={(value) => { setAs('me'); setDraft((current) => ({ ...current, public: value })); }} /></div>
          {linkReady ? <code className="upc-copy hbe-link" title={url}>{url}</code> : draft.public ? <span className="hbe-note">{t('The link is created when you save.', 'Der Link entsteht beim Speichern.')}</span> : null}
          {linkReady ? <button type="button" className="btn-secondary hbe-square" title={t('New link', 'Neuer Link')} aria-label={t('New link', 'Neuer Link')} onClick={renew}><RefreshIcon size={16} /></button> : null}
          <button type="button" className="btn-secondary" onClick={() => window.open('/board', '_blank', 'noopener')}><OpenExternalIcon size={15} />{t('Open', 'Öffnen')}</button>
        </div>
      </div>
      {state.personal ? null : <p className="hbe-note">{draft.shareMode === 'person' ? t('Everybody signed in only sees their own apps in this arrangement.', 'Jeder sieht nach der Anmeldung in diesem Aufbau nur seine eigenen Apps.') : t('Everybody signed in sees the same page with everything you put on it.', 'Jeder sieht nach der Anmeldung dieselbe Seite mit allem, was du darauf setzt.')}</p>}
      {activeTab === 'build' ? <Builder key={mode} layout={layout} entries={entries} mode={mode} isPublic={draft.public} publicValues={draft.publicValues} setPublicValues={(publicValues) => setDraft((current) => ({ ...current, publicValues }))} de={de} update={update} /> : null}
      {activeTab === 'who' ? <WhoSeesWhat layout={layout} entries={entries} people={state.people} isPublic={draft.public} de={de} update={update} onPreview={(value) => { setAs(value); setTab('preview'); }} /> : null}
      {activeTab === 'preview' ? <Preview config={draft} people={state.people} mode={mode} as={as} setAs={setAs} de={de} /> : null}
    </div>
  );
}
