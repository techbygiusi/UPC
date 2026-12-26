import { createContext, createElement, useContext, useEffect, useId, useRef, useSyncExternalStore } from 'react';

/*
 * 1.5.156: chapters of a page for a frame with its own side menu.
 * Without a frame (the normal page) nothing changes: every hook returns "not taken".
 * Inside a frame
 *  - PillTabs and the chapter rail of the server details hand their tabs to the side menu,
 *  - SettingsSection becomes one chapter of the side menu (only the chosen one is shown),
 *  - ChapterPicker puts a list (servers, apps, users, ...) into the side menu.
 * Popups (Modal) reset the frame, so tabs inside a popup stay where they are.
 */
export const ChapterFrameContext = createContext(null);
export const ChapterGroupContext = createContext('');
// true inside a section or card that is a chapter itself: cards inside it are no chapters
export const ChapterNestContext = createContext(false);

const noop = () => () => {};
const EMPTY = { mode: 'none', tabs: null, nested: null, picker: null, sections: [], sectionsOn: false, active: null, version: 0 };
const emptySnapshot = () => EMPTY;

export function createChapterStore() {
  let snap = EMPTY;
  const listeners = new Set();
  const owners = { tabs: null, nested: null, picker: null };
  const data = { tabs: null, nested: null, picker: null };
  const sections = new Map();
  let chosen = null;
  const handlers = {};
  const build = () => {
    let list = [...sections.entries()].map(([key, value]) => ({ key, ...value }));
    list.sort((a, b) => {
      if (!a.el || !b.el || a.el === b.el) return 0;
      return a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
    });
    // settings sections (two or more) are chapters; otherwise cards with a title (three or more, not next to a list)
    const settings = list.filter((item) => item.kind !== 'card');
    const cards = list.filter((item) => item.kind === 'card');
    const chosenList = settings.length > 1 ? settings : (!data.picker && cards.length > 2 ? cards : []);
    const sectionsOn = !data.tabs && !data.nested && chosenList.length > 0;
    list = chosenList;
    const mode = data.tabs ? 'tabs' : (sectionsOn ? 'sections' : (data.picker || data.nested ? 'picker' : 'none'));
    const active = sectionsOn ? (list.some((item) => item.key === chosen) ? chosen : list[0]?.key || null) : null;
    snap = {
      mode,
      tabs: data.tabs,
      nested: data.nested,
      picker: data.picker,
      sections: sectionsOn ? list.map(({ el, ...item }) => item) : [],
      sectionsOn,
      active,
      version: snap.version + 1
    };
    listeners.forEach((listener) => listener());
  };
  let queued = false;
  const update = () => {
    if (queued) return;
    queued = true;
    Promise.resolve().then(() => { queued = false; build(); });
  };
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const store = {
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    getSnapshot: () => snap,
    // claimed during render, so the tab bar never shows for a moment
    claim(slot, id) {
      if (!owners[slot]) owners[slot] = id;
      return owners[slot] === id;
    },
    release(slot, id) {
      if (owners[slot] !== id) return;
      owners[slot] = null;
      data[slot] = null;
      delete handlers[slot];
      update();
    },
    put(slot, id, value, handler) {
      if (!owners[slot]) owners[slot] = id; // the former owner left after this one rendered
      if (owners[slot] !== id) return;
      handlers[slot] = handler;
      if (same(data[slot], value)) return;
      data[slot] = value;
      update();
    },
    handlers,
    call(slot, name, ...args) { handlers[slot]?.[name]?.(...args); },
    addSection(key, value) { sections.set(key, value); update(); },
    removeSection(key) { if (sections.delete(key)) update(); },
    choose(key) { chosen = key; build(); },
    sectionElement: (key) => sections.get(key)?.el || null
  };
  return store;
}

export function useChapterFrame() {
  return useContext(ChapterFrameContext);
}

function useSnapshot(frame) {
  return useSyncExternalStore(frame ? frame.subscribe : noop, frame ? frame.getSnapshot : emptySnapshot, emptySnapshot);
}

/** Tabs into the side menu. tabs: [{ key, label, count?, danger?, icon? }]. Returns true when the frame shows them. */
export function useChapterTabs({ tabs = [], active, onChange, nested = false, label = '', head = true }) {
  const frame = useContext(ChapterFrameContext);
  useSnapshot(frame); // render again when another owner leaves
  const id = useId();
  const slot = nested ? 'nested' : 'tabs';
  const taken = !!frame && frame.claim(slot, id);
  const value = taken ? { label: String(label || ''), head: !!head, active: active ?? null, tabs: tabs.map((tab) => ({ key: tab.key, label: typeof tab.label === 'string' ? tab.label : String(tab.label ?? ''), count: tab.count ?? null, danger: !!tab.danger, iconKey: tab.iconKey || '' })) } : null;
  const icons = useRef({});
  icons.current = Object.fromEntries(tabs.filter((tab) => tab.icon).map((tab) => [tab.key, tab.icon]));
  useEffect(() => {
    if (!taken) return;
    frame.put(slot, id, value, { change: onChange, icons: icons.current });
  });
  useEffect(() => (frame ? () => frame.release(slot, id) : undefined), [frame, slot, id]);
  return taken;
}

/**
 * List into the side menu (servers, apps, users, ...). items: [{ id, label, hint?, status? ('on', 'off', 'warn') }].
 * value: chosen id or '' for "all". onChange(id or ''). allLabel: first entry (the list itself). onAdd + addLabel: button below.
 */
export function useChapterPicker({ items = [], value = '', onChange, allLabel = '', label = '', onAdd = null, addLabel = '' }) {
  const frame = useContext(ChapterFrameContext);
  useSnapshot(frame);
  const id = useId();
  const taken = !!frame && frame.claim('picker', id);
  const data = taken ? { label: String(label || ''), allLabel: String(allLabel || ''), addLabel: onAdd ? String(addLabel || '') : '', value: value == null ? '' : String(value), items: items.map((item) => ({ id: String(item.id), label: String(item.label ?? ''), hint: item.hint ? String(item.hint) : '', status: item.status || '' })) } : null;
  useEffect(() => {
    if (!taken) return;
    frame.put('picker', id, data, { change: onChange, add: onAdd });
  });
  useEffect(() => (frame ? () => frame.release('picker', id) : undefined), [frame, id]);
  return taken;
}

export function ChapterPicker(props) {
  useChapterPicker(props);
  return null;
}

/** Chapter rail of a page (e.g. the numbered rail of the server details): hidden when the frame shows the chapters. */
export function ChapterRail({ tabs, active, onChange, nested = true, label = '', head = true, children }) {
  const taken = useChapterTabs({ tabs, active, onChange, nested, label, head });
  return taken ? null : children;
}

/** Side menu group for the settings sections inside (e.g. "Account"). */
export function ChapterGroup({ label, children }) {
  return createElement(ChapterGroupContext.Provider, { value: label || '' }, children);
}

/** Popups and other places that must keep their own tabs. */
export function NoChapterFrame({ children }) {
  return createElement(ChapterFrameContext.Provider, { value: null }, children);
}

/** A settings section as a chapter. Returns { chapter, hidden }. */
export function useChapterSection(key, info, ref, kind = 'section') {
  const frame = useContext(ChapterFrameContext);
  const group = useContext(ChapterGroupContext);
  const nested = useContext(ChapterNestContext);
  const snap = useSnapshot(frame);
  const title = typeof info.title === 'string' ? info.title : '';
  const description = typeof info.description === 'string' ? info.description : '';
  const iconRef = useRef(info.icon);
  iconRef.current = info.icon;
  useEffect(() => {
    if (!frame || !key || nested || (kind === 'card' && !title)) return undefined;
    frame.addSection(key, { title, description, group, kind, icon: iconRef.current || null, el: ref.current });
    return () => frame.removeSection(key);
  }, [frame, key, title, description, group, nested, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!frame || nested || !snap.sectionsOn || !snap.sections.some((item) => item.key === key)) return { chapter: false, hidden: false };
  return { chapter: true, hidden: snap.active !== key };
}
