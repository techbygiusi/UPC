import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { withAssistantName } from '../i18n';
import { recordingShortcut } from '../utils/shortcuts'; // 1.5.157
import {
  SearchIcon, CloseIcon, StarIcon, AlertIcon, BoltIcon, SlidersIcon, ServerIcon, AppStoreIcon, DashboardIcon,
  BackupIcon, RackIcon, PatchIcon, LogsIcon, SettingsIcon, GlobeIcon, NetworkIcon, TerminalIcon, FolderIcon,
  MailIcon, BotIcon, RocketIcon, ClockIcon, HomeIcon, LockIcon, BookIcon
} from './Icons';

function normalize(value) {
  return String(value || '').trim().toLowerCase();
}

function scoreItem(item, query) {
  const q = normalize(query);
  if (!q) return 1;
  // 1.5.156: results show the own name of the assistant instead of "Orion"; both are found
  const label = normalize(withAssistantName(item.label));
  const description = normalize(withAssistantName(item.description));
  const category = normalize(item.category);
  const keywords = normalize(`${item.keywords || ''} ${withAssistantName(item.keywords || '')} ${label === normalize(item.label) ? '' : normalize(item.label)}`);
  if (label === q) return 100;
  if (label.startsWith(q)) return 80;
  if (label.includes(q)) return 65;
  if (keywords.includes(q)) return 45;
  if (description.includes(q)) return 30;
  if (category.includes(q)) return 20;
  // 1.5.149: every word of the query somewhere ("max disk", "self service ip")
  const words = q.split(/\s+/).filter(Boolean);
  const all = `${label} ${keywords} ${description} ${category}`;
  if (words.length > 1 && words.every((word) => all.includes(word))) return 25;
  return 0;
}

// ------------------------------------------------------------------------------------------------
// 1.5.149: favourites and recently visited entries, per account and view, in this browser.
const FAV_LIMIT = 20; // two rows of ten on a wide screen, two rows of five on a phone (CSS)
const RECENT_LIMIT = 6;
const storeKey = (kind, scope) => `upc-search-${kind}-${scope || 'default'}`;
function readList(kind, scope) {
  try {
    const value = JSON.parse(window.localStorage.getItem(storeKey(kind, scope)) || '[]');
    return Array.isArray(value) ? value : [];
  } catch (_) { return []; }
}
function writeList(kind, scope, list) {
  try { window.localStorage.setItem(storeKey(kind, scope), JSON.stringify(list)); } catch (_) { /* storage off */ }
  window.dispatchEvent(new CustomEvent('upc-search-store', { detail: { kind, scope } }));
}
/** Remembers a visited page or server for "Recently visited" (PortalShell, server details). */
export function rememberSearchVisit(scope, id) {
  if (!id) return;
  const current = readList('recent', scope);
  if (current[0] === id) return;
  const list = current.filter((entry) => entry !== id);
  writeList('recent', scope, [id, ...list].slice(0, 20));
}

// Icons a favourite can get instead of its own one (context menu "Change icon").
const FAV_ICONS = {
  server: ServerIcon, app: AppStoreIcon, dashboard: DashboardIcon, home: HomeIcon, backup: BackupIcon, rack: RackIcon,
  patch: PatchIcon, logs: LogsIcon, settings: SettingsIcon, sliders: SlidersIcon, globe: GlobeIcon, network: NetworkIcon,
  terminal: TerminalIcon, folder: FolderIcon, mail: MailIcon, bot: BotIcon, rocket: RocketIcon, clock: ClockIcon,
  lock: LockIcon, book: BookIcon, star: StarIcon
};

const GROUPS = [
  ['hint', 'Not set up'],
  ['action', 'Actions'],
  ['setting', 'Settings'],
  ['resource', 'Servers & apps'],
  ['page', 'Pages'],
  ['other', 'More']
];
function groupOf(item) {
  if (item.group) return item.group;
  const category = normalize(item.category);
  if (category === 'menu' || category === 'help' || category === 'apps') return 'page';
  if (category === 'app' || category === 'server') return 'resource';
  if (category === 'setting' || category === 'einstellung') return 'setting';
  return 'other';
}
const canPin = (item) => !['action', 'hint'].includes(groupOf(item));

function monogram(label) {
  const words = String(label || '').replace(/[^\p{L}\p{N} ]/gu, ' ').split(' ').filter(Boolean);
  if (!words.length) return '?';
  return (words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase();
}

export default function GlobalSearch({ items = [], placeholder = 'Search…', compactPlaceholder = 'Search…', scope = 'default', actionsEnabled = true }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [confirmId, setConfirmId] = useState('');
  const [busyId, setBusyId] = useState('');
  const [status, setStatus] = useState(null); // { tone, text }
  const [menu, setMenu] = useState(null); // { id, x, y, icons }
  const [favs, setFavs] = useState(() => readList('fav', scope));
  const [recent, setRecent] = useState(() => readList('recent', scope));
  const inputRef = useRef(null);
  const triggerRef = useRef(null);
  const listRef = useRef(null);
  const pressTimer = useRef(null);
  const dragId = useRef('');

  useEffect(() => {
    const sync = () => { setFavs(readList('fav', scope)); setRecent(readList('recent', scope)); };
    sync();
    window.addEventListener('upc-search-store', sync);
    window.addEventListener('storage', sync);
    return () => { window.removeEventListener('upc-search-store', sync); window.removeEventListener('storage', sync); };
  }, [scope]);

  // 1.4.140: Ctrl K / Cmd K opens the portal search everywhere (classic portal and desktop) and never the
  // browser's own search. Listens in the capture phase so nothing else sees the key first.
  useEffect(() => {
    const onShortcut = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (event.code !== 'KeyK' && String(event.key || '').toLowerCase() !== 'k') return;
      if (recordingShortcut()) return; // 1.5.157: the field in User settings › Keyboard shortcuts records the keys
      const trigger = triggerRef.current;
      if (!trigger || !trigger.isConnected || !trigger.getClientRects().length) return;
      event.preventDefault();
      event.stopPropagation();
      setOpen((value) => !value);
    };
    window.addEventListener('keydown', onShortcut, true);
    return () => window.removeEventListener('keydown', onShortcut, true);
  }, []);

  useEffect(() => {
    if (!open) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.clearTimeout(timer);
    };
  }, [open]);

  const close = () => { setOpen(false); setMenu(null); setConfirmId(''); setStatus(null); };

  const byId = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const usable = useMemo(() => items.filter((item) => actionsEnabled || groupOf(item) !== 'action'), [items, actionsEnabled]);
  const q = query.trim();

  const favItems = useMemo(() => favs.map((fav) => {
    const item = byId.get(fav.id);
    return item ? { ...item, favIcon: fav.icon || '' } : null;
  }).filter(Boolean).slice(0, FAV_LIMIT), [favs, byId]);

  // Sections: without input favourites (tiles) and recently visited; with input groups by kind.
  const sections = useMemo(() => {
    if (!q) {
      const recentItems = recent.map((id) => byId.get(id)).filter(Boolean).filter((item) => canPin(item)).slice(0, RECENT_LIMIT);
      const out = [];
      if (favItems.length) out.push({ key: 'fav', title: 'Favorites', tiles: true, items: favItems });
      if (recentItems.length) out.push({ key: 'recent', title: 'Recently visited', items: recentItems });
      if (!out.length) out.push({ key: 'quick', title: 'Quick access', items: usable.filter((item) => canPin(item)).slice(0, 9) });
      return out;
    }
    const scored = usable
      .map((item) => ({ ...item, _score: scoreItem(item, q) }))
      .filter((item) => item._score > 0)
      .sort((a, b) => b._score - a._score || String(a.label).localeCompare(String(b.label)));
    return GROUPS.map(([key, title]) => ({ key, title, items: scored.filter((item) => groupOf(item) === key).slice(0, key === 'setting' ? 8 : 6) }))
      .filter((section) => section.items.length);
  }, [q, usable, byId, recent, favItems]);

  // One flat order for the arrow keys; Tab jumps to the first entry of the next section.
  const flat = useMemo(() => sections.flatMap((section, sectionIndex) => section.items.map((item) => ({ item, sectionIndex }))), [sections]);
  const total = flat.length;
  useEffect(() => { setActive(0); setConfirmId(''); }, [q, open]);
  useEffect(() => {
    if (!open || !listRef.current) return;
    const element = listRef.current.querySelector('[data-search-active="true"]');
    if (element && element.scrollIntoView) element.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const isFav = (id) => favs.some((fav) => fav.id === id);
  const saveFavs = (next) => { setFavs(next); writeList('fav', scope, next); };
  const toggleFav = (item) => {
    if (!item || !canPin(item)) return;
    saveFavs(isFav(item.id) ? favs.filter((fav) => fav.id !== item.id) : [...favs, { id: item.id }].slice(-FAV_LIMIT));
  };
  const moveFav = (id, delta) => {
    const index = favs.findIndex((fav) => fav.id === id);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= favs.length) return;
    const next = [...favs];
    const [entry] = next.splice(index, 1);
    next.splice(target, 0, entry);
    saveFavs(next);
  };
  const dropFav = (targetId) => {
    const from = favs.findIndex((fav) => fav.id === dragId.current);
    const to = favs.findIndex((fav) => fav.id === targetId);
    dragId.current = '';
    if (from < 0 || to < 0 || from === to) return;
    const next = [...favs];
    const [entry] = next.splice(from, 1);
    next.splice(to, 0, entry);
    saveFavs(next);
  };
  const setFavIcon = (id, icon) => saveFavs(favs.map((fav) => (fav.id === id ? { ...fav, icon } : fav)));

  const choose = (item) => {
    if (!item) return;
    const group = groupOf(item);
    if (group === 'action' && item.confirm) {
      setConfirmId(item.id);
      setStatus(null);
      return;
    }
    if (canPin(item)) rememberSearchVisit(scope, item.id);
    close();
    setQuery('');
    item.onSelect?.();
  };

  const runAction = async (item) => {
    setBusyId(item.id);
    setStatus(null);
    try {
      const message = await item.run?.();
      setConfirmId('');
      setStatus({ tone: 'success', text: message || item.done || 'Done.' });
    } catch (err) {
      setStatus({ tone: 'danger', text: err?.response?.data?.message || err?.message || 'The action failed.' });
    } finally {
      setBusyId('');
    }
  };

  const onDialogKey = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      if (menu) setMenu(null);
      else if (confirmId) setConfirmId('');
      else close();
      return;
    }
    if (menu) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!total) return;
      event.preventDefault();
      setActive((value) => (value + (event.key === 'ArrowDown' ? 1 : -1) + total) % total);
      return;
    }
    if (event.key === 'Tab') {
      // 1.5.149: Tab jumps between the groups, the focus stays in the search
      event.preventDefault();
      inputRef.current?.focus();
      if (!total) return;
      const current = flat[active]?.sectionIndex ?? 0;
      const count = sections.length;
      const nextSection = (current + (event.shiftKey ? -1 : 1) + count) % count;
      const first = flat.findIndex((entry) => entry.sectionIndex === nextSection);
      setActive(first < 0 ? 0 : first);
      return;
    }
    if ((event.ctrlKey || event.metaKey) && String(event.key).toLowerCase() === 'd') {
      event.preventDefault();
      toggleFav(flat[active]?.item);
      return;
    }
    if (event.key === 'Enter' && flat[active] && event.target === inputRef.current) {
      event.preventDefault();
      const item = flat[active].item;
      if (confirmId === item.id) runAction(item);
      else choose(item);
    }
  };

  const openMenu = (item, x, y) => setMenu({ id: item.id, x, y, icons: false });
  const startPress = (item, event) => {
    const touch = event.touches?.[0];
    if (!touch) return;
    const { clientX, clientY } = touch;
    window.clearTimeout(pressTimer.current);
    pressTimer.current = window.setTimeout(() => { pressTimer.current = 'fired'; openMenu(item, clientX, clientY); }, 500);
  };
  const endPress = (event) => {
    if (pressTimer.current === 'fired') event.preventDefault();
    window.clearTimeout(pressTimer.current);
    pressTimer.current = null;
  };

  const renderIcon = (item, size = 19, tile = false) => {
    if (item.favIcon === 'monogram' || (!item.favIcon && groupOf(item) === 'resource')) return <span className="search-monogram">{monogram(item.label)}</span>;
    const Icon = item.favIcon ? FAV_ICONS[item.favIcon] : ((tile && item.tileIcon) || item.icon);
    return Icon ? <Icon size={size} /> : <SearchIcon size={size - 1} />;
  };

  let flatIndex = -1;
  const menuItem = menu ? favItems.find((item) => item.id === menu.id) : null;
  const menuPos = menuItem ? favs.findIndex((fav) => fav.id === menu.id) : -1;

  return (
    <>
      <button type="button" ref={triggerRef} className="global-search-trigger" onClick={() => setOpen(true)}>
        <SearchIcon size={17} />
        <span className="global-search-placeholder desktop-only-inline">{placeholder}</span>
        <span className="global-search-placeholder mobile-only-inline">{compactPlaceholder}</span>
        <kbd>Ctrl K</kbd>
      </button>

      {open && typeof document !== 'undefined' ? createPortal(
        <div className="global-search-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) { if (menu) setMenu(null); else close(); } }}>
          <section className="global-search-dialog upc-search-v2" role="dialog" aria-modal="true" aria-label="Portal search" onKeyDown={onDialogKey} onMouseDown={(event) => { if (menu && !event.target.closest('.search-fav-menu')) setMenu(null); }}>
            <div className="global-search-input-row">
              <SearchIcon size={21} />
              <input
                ref={inputRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={placeholder}
                aria-label={placeholder}
                aria-activedescendant={flat[active] ? `search-entry-${active}` : undefined}
              />
              <button type="button" className="icon-button search-close-button" onClick={close} aria-label="Close search">
                <CloseIcon size={18} />
              </button>
            </div>

            <div className="global-search-results" ref={listRef}>
              {sections.length ? sections.map((section) => (
                <div className={`search-section search-section-${section.key}`} key={section.key}>
                  <div className="global-search-results-head">
                    <span>{section.title}</span>
                    <small>{section.items.length}</small>
                  </div>
                  {section.tiles ? (
                    <div className="search-fav-grid">
                      {section.items.map((item) => {
                        flatIndex += 1;
                        const index = flatIndex;
                        return (
                          <button
                            type="button"
                            key={item.id}
                            id={`search-entry-${index}`}
                            data-search-active={index === active ? 'true' : 'false'}
                            className={`search-fav-tile ${index === active ? 'is-active' : ''}`}
                            title={[item.label, item.description].filter(Boolean).join(' · ')}
                            aria-label={item.label}
                            draggable
                            onDragStart={() => { dragId.current = item.id; }}
                            onDragOver={(event) => event.preventDefault()}
                            onDrop={(event) => { event.preventDefault(); dropFav(item.id); }}
                            onContextMenu={(event) => { event.preventDefault(); openMenu(item, event.clientX, event.clientY); }}
                            onTouchStart={(event) => startPress(item, event)}
                            onTouchEnd={endPress}
                            onTouchMove={() => window.clearTimeout(pressTimer.current)}
                            onClick={() => { if (!menu) choose(item); }}
                          >
                            {renderIcon(item, 22, true)}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="global-search-result-list">
                      {section.items.map((item) => {
                        flatIndex += 1;
                        const index = flatIndex;
                        const group = groupOf(item);
                        const pinned = isFav(item.id);
                        const confirming = confirmId === item.id;
                        const ActionIcon = item.icon || BoltIcon;
                        return (
                          <div key={item.id} className={`search-row search-row-${group} ${index === active ? 'is-active' : ''} ${confirming ? 'is-confirming' : ''}`} data-search-active={index === active ? 'true' : 'false'}>
                            <div className="search-row-main">
                              <button type="button" id={`search-entry-${index}`} className="global-search-result" onClick={() => choose(item)} onMouseEnter={() => setActive(index)}>
                                <span className="global-search-result-icon">{group === 'hint' ? <AlertIcon size={19} /> : group === 'action' ? <ActionIcon size={19} /> : renderIcon(item)}</span>
                                <span className="global-search-result-copy">
                                  <strong>{item.label}</strong>
                                  <small>{item.description || item.category || ''}</small>
                                </span>
                                <span className="global-search-result-category">{group === 'action' ? 'Action' : (item.category || '')}</span>
                              </button>
                              {group === 'hint' && item.goLabel ? (
                                <button type="button" className="btn-primary btn-small search-row-go" onClick={() => choose(item)}>{item.goLabel}</button>
                              ) : canPin(item) ? (
                                <button type="button" className={`search-star ${pinned ? 'is-on' : ''}`} aria-pressed={pinned} aria-label={pinned ? 'Remove from favorites' : 'Add to favorites'} title={pinned ? 'Remove from favorites' : 'Add to favorites'} onClick={() => toggleFav(item)}>
                                  <StarIcon size={18} filled={pinned} />
                                </button>
                              ) : <span className="search-star-gap" aria-hidden="true" />}
                            </div>
                            {confirming ? (
                              <div className="search-row-confirm">
                                <span>{item.confirm}</span>
                                <div className="search-row-confirm-actions">
                                  <button type="button" className="btn-secondary btn-small" onClick={() => setConfirmId('')} disabled={busyId === item.id}>Cancel</button>
                                  <button type="button" className={`${item.danger ? 'btn-danger' : 'btn-primary'} btn-small`} onClick={() => runAction(item)} disabled={busyId === item.id}>{busyId === item.id ? 'Working…' : (item.verb || 'Run')}</button>
                                </div>
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )) : (
                <div className="global-search-empty">
                  <SearchIcon size={24} />
                  <strong>No matches</strong>
                  <span>Try a service, user, cluster or menu name.</span>
                </div>
              )}
            </div>

            <div className="search-footer">
              <span className="search-footer-keys"><kbd>↑</kbd><kbd>↓</kbd> Select</span>
              <span className="search-footer-keys"><kbd>Tab</kbd> Next group</span>
              <span className="search-footer-keys"><kbd>Enter</kbd> Open</span>
              <span className="search-footer-keys"><kbd>Ctrl D</kbd> Favorite</span>
              {status ? <span className={`search-footer-status is-${status.tone}`} role="status">{status.text}</span> : null}
            </div>

          </section>
            {menuItem ? (
              <div className="search-fav-menu" role="menu" onKeyDown={(event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setMenu(null); inputRef.current?.focus(); } }} style={{ left: Math.max(8, Math.min(menu.x, window.innerWidth - 248)), top: Math.max(8, Math.min(menu.y, window.innerHeight - (menu.icons ? 300 : 210))) }}>
                <strong className="search-fav-menu-title">{menuItem.label}</strong>
                {menu.icons ? (
                  <div className="search-fav-icon-grid">
                    <button type="button" role="menuitem" className={`search-fav-icon-choice ${!menuItem.favIcon ? 'is-on' : ''}`} onClick={() => { setFavIcon(menu.id, ''); setMenu(null); }} aria-label="Default icon" title="Default icon">{renderIcon({ ...menuItem, favIcon: '' }, 18, true)}</button>
                    <button type="button" role="menuitem" className={`search-fav-icon-choice ${menuItem.favIcon === 'monogram' ? 'is-on' : ''}`} onClick={() => { setFavIcon(menu.id, 'monogram'); setMenu(null); }} aria-label="Monogram" title="Monogram"><span className="search-monogram">{monogram(menuItem.label)}</span></button>
                    {Object.entries(FAV_ICONS).map(([key, Icon]) => (
                      <button type="button" role="menuitem" key={key} className={`search-fav-icon-choice ${menuItem.favIcon === key ? 'is-on' : ''}`} onClick={() => { setFavIcon(menu.id, key); setMenu(null); }} aria-label={key} title={key}><Icon size={18} /></button>
                    ))}
                  </div>
                ) : (
                  <>
                    <button type="button" role="menuitem" className="search-fav-menu-item" disabled={menuPos <= 0} onClick={() => { moveFav(menu.id, -1); setMenu(null); }}>Move left</button>
                    <button type="button" role="menuitem" className="search-fav-menu-item" disabled={menuPos < 0 || menuPos >= favs.length - 1} onClick={() => { moveFav(menu.id, 1); setMenu(null); }}>Move right</button>
                    <button type="button" role="menuitem" className="search-fav-menu-item" onClick={() => setMenu({ ...menu, icons: true })}>Change icon</button>
                    <button type="button" role="menuitem" className="search-fav-menu-item is-danger" onClick={() => { saveFavs(favs.filter((fav) => fav.id !== menu.id)); setMenu(null); }}>Remove</button>
                  </>
                )}
              </div>
            ) : null}
        </div>,
        document.body
      ) : null}
    </>
  );
}
