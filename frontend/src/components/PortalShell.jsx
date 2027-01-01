import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import usePageTitle from '../hooks/usePageTitle';
import { translatePortalText } from '../i18n';
import BrandLogo from './BrandLogo';
import AccountMenu from './AccountMenu';
import HomeBoardButton from './homeboard/HomeBoardButton'; // 1.5.158
import Avatar from './Avatar';
import GlobalSearch, { rememberSearchVisit } from './GlobalSearch';
import { searchPath } from '../utils/settingsSearch';
import MaintenanceBanner from './MaintenanceBanner';
import WebsiteRocket from './WebsiteRocket';
import { EditionSlot, editionBrand } from '../editions'; // 1.5.141
import { glitch } from '../utils/motion';
import { MenuIcon, CloseIcon, LogoutIcon, SettingsIcon, HomeIcon, ChevronDownIcon, SidebarIcon, StartPageIcon } from './Icons';
import { shortcutOf, shortcutText, useShortcut } from '../utils/shortcuts'; // 1.5.157

// Sections that do not count as a switchable section.
const PINNED_SECTIONS = new Set(['Account']);

export default function PortalShell({
  user,
  title,
  detailTitle = '', // 1.5.158: open entry (server, user …), first in the title of the browser tab
  subtitle,
  navItems,
  activeKey,
  onSelect,
  onLogout,
  onOpenSettings,
  actions,
  children,
  footer,
  language,
  onLanguageChange,
  searchItems = [],
  searchPlaceholder = 'Search services, users, clusters or pages…',
  // 1.5.149: favourites and recently visited pages per account and view; actions in the search (User settings)
  searchScope = '',
  searchActions = true,
  // 1.3.161: until the page data is loaded, the menu shows placeholders and
  // then appears complete at once (no entries popping in one after another).
  navLoading = false
}) {
  const navigate = useNavigate();
  usePageTitle(detailTitle, translatePortalText(title, language)); // 1.5.158: every page names its browser tab
  const [mobileOpen, setMobileOpen] = useState(false);
  // 1.5.40: the sidebar can be collapsed to an icon rail; the choice is kept in the browser.
  const [rail, setRail] = useState(() => { try { return window.localStorage.getItem('portal-sidebar-rail') === '1'; } catch (_) { return false; } });
  // 1.5.163: opening and closing runs softly in three steps (texts out, width, texts in), see selfhosted.css
  // „nav-anim“. A second click during the run turns it around; with prefers-reduced-motion it is instant.
  const shellRef = useRef(null);
  const railRef = useRef(rail);
  railRef.current = rail;
  const railRun = useRef({ timers: [], target: null });
  const [navPhase, setNavPhase] = useState(''); // '' | 'nav-anim' | 'nav-anim nav-fading'
  const toggleRail = () => {
    const run = railRun.current;
    run.timers.forEach((timer) => window.clearTimeout(timer));
    run.timers = [];
    const next = !(run.target ?? railRef.current);
    run.target = null;
    const store = () => {
      try { window.localStorage.setItem('portal-sidebar-rail', next ? '1' : '0'); } catch (_) { /* storage unavailable */ }
      railRef.current = next;
      setRail(next);
    };
    const shell = shellRef.current;
    const side = shell && shell.querySelector('.portal-sidebar.desktop-only');
    const still = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!shell || !side || !side.getClientRects().length || still) {
      setNavPhase('');
      if (next !== railRef.current) store();
      return;
    }
    const ms = (name, fallback) => {
      const value = String(window.getComputedStyle(shell).getPropertyValue(name)).trim();
      const number = parseFloat(value);
      if (!Number.isFinite(number)) return fallback;
      return /ms$/.test(value) ? number : number * 1000;
    };
    const fade = ms('--nav-fade', 110);
    const move = ms('--nav-move', 240);
    const later = (fn, delay) => { run.timers.push(window.setTimeout(fn, delay)); };
    const finish = () => {
      setNavPhase('nav-anim');
      later(() => setNavPhase(''), fade + 40);
    };
    if (next === railRef.current) { finish(); return; } // turned around before the width moved
    run.target = next;
    setNavPhase('nav-anim nav-fading');
    later(() => {
      run.target = null;
      store();
      later(finish, move);
    }, fade);
  };
  useEffect(() => () => railRun.current.timers.forEach((timer) => window.clearTimeout(timer)), []);
  const setPageTransition = () => {}; // 1.3.117: page transitions removed (instant navigation)
  // 1.4.2: menu layout per account (list / rail / tabs), no collapsing.
  // 1.4.4: 'collapsible' (open/close sections) replaces the icon rail;
  // a stored 'rail' from 1.4.2/1.4.3 is shown as collapsible.
  const rawNavStyle = user?.navStyle === 'rail' ? 'collapsible' : user?.navStyle;
  // 1.5.48: the Tabs menu style was removed; a stored 'tabs' is shown as List.
  const navStyle = ['list', 'collapsible'].includes(rawNavStyle) ? rawNavStyle : 'list';
  // 1.5.41: the icon rail only exists with the List menu style; with Collapsible or Tabs the
  // toggle is hidden and the full sidebar shows (the stored choice is kept for later).
  const railAllowed = navStyle === 'list';
  const railOn = rail && railAllowed;
  // 1.5.157: keyboard shortcut (User settings › Keyboard shortcuts): icon rail while the sidebar shows, otherwise the menu drawer
  // (small screens); with the Collapsible menu style there is no rail, so nothing happens.
  const sidebarShortcut = shortcutOf(user, 'sidebar');
  useShortcut(sidebarShortcut, () => {
    const side = document.querySelector('.portal-sidebar');
    if (!side || !side.getClientRects().length) setMobileOpen((current) => !current);
    else if (railAllowed) toggleRail();
  });
  const sidebarKeys = sidebarShortcut ? ` (${shortcutText(sidebarShortcut)})` : '';
  // Collapsed sections (collapsible layout), remembered per browser.
  const [collapsed, setCollapsed] = useState(() => {
    try { return JSON.parse(window.localStorage.getItem('portal-nav-collapsed') || '[]') || []; }
    catch (_) { return []; }
  });
  const toggleSection = (label) => {
    setCollapsed((current) => {
      const next = current.includes(label) ? current.filter((item) => item !== label) : [...current, label];
      try { window.localStorage.setItem('portal-nav-collapsed', JSON.stringify(next)); } catch (_) { /* storage unavailable */ }
      return next;
    });
  };
  const transitionTimer = useRef(null);

  useEffect(() => {
    document.body.classList.add('portal-shell-active');
    return () => document.body.classList.remove('portal-shell-active');
  }, []);

  useEffect(() => () => {
    if (transitionTimer.current) window.clearTimeout(transitionTimer.current);
  }, []);

  // 1.5.49: the page builds up with a glitch (or a soft fade) when another page is opened.
  const contentRef = useRef(null);
  const firstPage = useRef(true);
  useEffect(() => {
    setMobileOpen(false);
    if (firstPage.current) { firstPage.current = false; return; }
    glitch(contentRef.current, 'in');
  }, [activeKey]);

  useEffect(() => {
    const item = navItems.find((entry) => entry.key === activeKey);
    // A page opened from elsewhere (search, links) opens its section once.
    const label = item?.section || '';
    if (label) {
      setCollapsed((current) => {
        if (!current.includes(label)) return current;
        const next = current.filter((entry) => entry !== label);
        try { window.localStorage.setItem('portal-nav-collapsed', JSON.stringify(next)); } catch (_) { /* storage unavailable */ }
        return next;
      });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey]);

  const navGroups = useMemo(() => {
    const groups = [];
    for (const item of navItems) {
      const label = item.section || '';
      let group = groups.find((entry) => entry.label === label);
      if (!group) {
        group = { label, items: [] };
        groups.push(group);
      }
      group.items.push(item);
    }
    return groups;
  }, [navItems]);

  const goTo = (key) => {
    if (key === activeKey) return;
    setPageTransition(true);
    onSelect(key);
    if (transitionTimer.current) window.clearTimeout(transitionTimer.current);
    transitionTimer.current = window.setTimeout(() => setPageTransition(false), 260);
  };


  const openSettings = () => {
    if (!onOpenSettings) return;
    setPageTransition(true);
    onOpenSettings();
    if (transitionTimer.current) window.clearTimeout(transitionTimer.current);
    transitionTimer.current = window.setTimeout(() => setPageTransition(false), 260);
  };

  const mergedSearchItems = useMemo(() => {
    const menuItems = navItems.map((item) => ({
      id: `menu-${item.key}`,
      label: item.label,
      // 1.5.149: where the page is in the menu ("Admin › Infrastructure"), in German as the menu says it
      description: searchPath([String(searchScope).endsWith('-admin') ? 'Admin' : 'Menu', item.section || ''], language === 'de'),
      category: 'Menu',
      group: 'page',
      icon: item.icon,
      keywords: `${item.label} ${item.section || ''} ${searchPath([item.label, item.section || ''], true)}`, // 1.5.149: German names too
      onSelect: () => goTo(item.key)
    }));
    const customItems = searchItems.map((item) => ({
      ...item,
      onSelect: () => {
        setPageTransition(true);
        item.onSelect?.();
        if (transitionTimer.current) window.clearTimeout(transitionTimer.current);
        transitionTimer.current = window.setTimeout(() => setPageTransition(false), 260);
      }
    }));
    const startPage = user?.features?.homeBoard === false ? [] : [{
      id: 'start-page', label: language === 'de' ? 'Startseite' : 'Home', description: '/board', category: 'Menu', group: 'page', icon: StartPageIcon,
      keywords: 'home startseite start page board dashboard', onSelect: () => navigate('/board', { state: { from: `${window.location.pathname}${window.location.search}` } })
    }];
    return [...customItems, ...menuItems, ...startPage];
  }, [navItems, searchItems, activeKey, language, searchScope, user?.features?.homeBoard]);

  // 1.4.140: Ctrl K lives in GlobalSearch now (works on the desktop too).
  // 1.5.149: every page that is shown counts as recently visited
  const scope = searchScope || `${user?.id || 'user'}`;
  const navKeys = navItems.map((item) => item.key).join(',');
  useEffect(() => {
    if (activeKey && navKeys.split(',').includes(activeKey)) rememberSearchVisit(scope, `menu-${activeKey}`);
  }, [activeKey, scope, navKeys]);

  // On mobile the logo (which led back home) is hidden, so the first page
  // (Dashboard / Overview) is pinned as "Dashboard" at the top of the menu.
  const homeItem = navItems[0] || null;
  // 1.5.158: a menu longer than the screen first moves closer together (is-tight); what still does not fit is
  // counted at the bottom ("4 more"), a click scrolls there. Before, the last entries were missing without a hint.
  const sideRef = useRef(null);
  const [menuTight, setMenuTight] = useState(false);
  const [menuMore, setMenuMore] = useState(0);
  const measureMenu = useRef(() => {});
  measureMenu.current = () => {
    const side = sideRef.current;
    if (!side || !side.getClientRects().length) return;
    side.classList.remove('is-tight');
    const tight = side.scrollHeight > side.clientHeight + 2;
    side.classList.toggle('is-tight', tight);
    setMenuTight(tight);
    countBelow();
  };
  const countBelow = () => {
    const side = sideRef.current;
    if (!side) return;
    if (side.scrollHeight - side.scrollTop <= side.clientHeight + 2) { setMenuMore(0); return; }
    const foot = side.querySelector('.portal-sidebar-footer');
    const edge = foot ? foot.getBoundingClientRect().top : side.getBoundingClientRect().bottom;
    setMenuMore([...side.querySelectorAll('.portal-nav-item')].filter((item) => item.getClientRects().length && item.getBoundingClientRect().bottom > edge + 4).length);
  };
  const scrollMenuDown = () => sideRef.current?.scrollTo({ top: sideRef.current.scrollHeight, behavior: 'smooth' });
  useEffect(() => {
    const run = () => measureMenu.current();
    run();
    const late = window.setTimeout(run, 400); // fonts and theme
    window.addEventListener('resize', run);
    return () => { window.clearTimeout(late); window.removeEventListener('resize', run); };
  }, [navLoading, navKeys, navStyle, collapsed, railOn, language, user?.preferredTheme, user?.theme]);
  // the open page is always visible in the menu
  useEffect(() => {
    if (navLoading) return;
    const side = sideRef.current;
    const item = side?.querySelector('.portal-nav-item.active');
    if (!item || !item.getClientRects().length) return;
    const foot = side.querySelector('.portal-sidebar-footer')?.getBoundingClientRect().top ?? side.getBoundingClientRect().bottom;
    const below = item.getBoundingClientRect().bottom - foot;
    if (below > 0) side.scrollTop += below + 12;
  }, [activeKey, navLoading, menuTight]);
  const renderNavigation = (mobile = false) => (navLoading ? (
    <nav className={`portal-nav portal-nav-loading ${mobile ? 'mobile-nav' : ''}`} aria-label={mobile ? 'Mobile primary' : 'Primary'} aria-busy="true">
      {[0, 1, 2, 3, 4, 5, 6, 7].map((index) => (
        <span className="portal-nav-skeleton" key={index} aria-hidden="true"><span className="skeleton-line" style={{ width: `${[62, 48, 56, 70, 44, 58, 52, 64][index]}%` }} /></span>
      ))}
    </nav>
  ) : (
    <nav className={`portal-nav portal-nav-ready nav-style-${mobile || railOn ? 'list' : navStyle} ${mobile ? 'mobile-nav' : ''}`} aria-label={mobile ? 'Mobile primary' : 'Primary'}>
      {mobile && homeItem ? (
        <div className="portal-nav-group portal-nav-home">
          <div className="portal-nav-group-items">
            <button
              type="button"
              className={`portal-nav-item ${activeKey === homeItem.key ? 'active' : ''}`}
              onClick={() => goTo(homeItem.key)}
              title={railOn && !mobile ? 'Dashboard' : undefined}
            >
              <HomeIcon size={18} />
              <span>Dashboard</span>
            </button>
          </div>
        </div>
      ) : null}
      {(() => {
        const groups = navGroups
          .map((group) => ({ ...group, items: mobile && homeItem ? group.items.filter((item) => item.key !== homeItem.key) : group.items }))
          .filter((group) => group.items.length);
        const renderItems = (items, hidden = false) => (
          <div className="portal-nav-group-items">
            {items.map((item) => {
              const Icon = item.icon;
              return (
                <button key={item.key} type="button" data-nav-key={item.key} className={`portal-nav-item ${activeKey === item.key ? 'active' : ''}`} onClick={() => goTo(item.key)} aria-current={activeKey === item.key ? 'page' : undefined} tabIndex={hidden ? -1 : undefined} title={railOn && !mobile ? `${item.label}${item.beta ? ' (Beta)' : ''}${item.count !== undefined ? ` (${item.count})` : ''}` : undefined} aria-label={railOn && !mobile ? item.label : undefined}>
                  {Icon ? <Icon size={18} /> : null}
                  <span>{item.label}</span>
                  {item.beta ? <span className="upc-beta">Beta</span> : null}
                  {item.count !== undefined ? <span className="nav-count-clean">{item.count}</span> : null}
                </button>
              );
            })}
          </div>
        );
        const sectioned = groups.filter((group) => group.label);
        const style = mobile || railOn || sectioned.filter((group) => !PINNED_SECTIONS.has(group.label)).length < 2 ? 'list' : navStyle;
        if (style === 'list') {
          return groups.map((group) => (
            <div className="portal-nav-group" key={group.label || 'default'}>
              {group.label ? <div className="portal-nav-section-label">{group.label}</div> : null}
              {renderItems(group.items)}
            </div>
          ));
        }
        if (style === 'collapsible') {
          return groups.map((group) => {
            const hasActive = group.items.some((item) => item.key === activeKey);
            const isCollapsed = !!group.label && collapsed.includes(group.label);
            const activeItem = hasActive ? group.items.find((item) => item.key === activeKey) : null;
            const bodyId = `nav-section-${String(group.label || 'default').toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
            return (
              <div className={`portal-nav-group ${group.label ? 'has-toggle' : ''} ${isCollapsed ? 'is-collapsed' : 'is-open'} ${hasActive ? 'has-active' : ''}`} key={group.label || 'default'}>
                {group.label ? (
                  <button type="button" className="portal-nav-section-toggle" onClick={() => toggleSection(group.label)} aria-expanded={!isCollapsed} aria-controls={bodyId}>
                    <span className="portal-nav-section-name">{group.label}</span>
                    {isCollapsed && activeItem ? <span className="portal-nav-section-current">{activeItem.label}</span> : null}
                    {isCollapsed && !activeItem ? <span className="portal-nav-section-count">{group.items.length}</span> : null}
                    <ChevronDownIcon size={16} className="portal-nav-section-chevron" />
                  </button>
                ) : null}
                <div className="portal-nav-group-body" id={bodyId} aria-hidden={isCollapsed ? 'true' : undefined}>
                  {renderItems(group.items, isCollapsed)}
                </div>
              </div>
            );
          });
        }
        // 1.5.48: the Tabs layout was removed.
        return null;
      })()}
    </nav>
  ));

  const settingsLabel = language === 'de' ? 'Kontoeinstellungen' : 'Account settings';
  const logoutLabel = language === 'de' ? 'Abmelden' : 'Log out';

  return (
    <div ref={shellRef} className={`portal-shell${railOn ? ' is-rail' : ''}${navPhase ? ` ${navPhase}` : ''}`}>
      <aside ref={sideRef} onScroll={countBelow} className={`portal-sidebar desktop-only${menuTight ? ' is-tight' : ''}`}>
        <div className="portal-sidebar-top">
          <div className="portal-sidebar-head">
            <BrandLogo compact />
            {railAllowed ? (
              <button type="button" className="portal-rail-toggle" onClick={toggleRail} title={(railOn ? (language === 'de' ? 'Seitenleiste ausklappen' : 'Expand sidebar') : (language === 'de' ? 'Seitenleiste einklappen' : 'Collapse sidebar')) + sidebarKeys} aria-label={railOn ? (language === 'de' ? 'Seitenleiste ausklappen' : 'Expand sidebar') : (language === 'de' ? 'Seitenleiste einklappen' : 'Collapse sidebar')} aria-pressed={railOn}>
              <SidebarIcon size={18} />
            </button>
            ) : null}
          </div>
          {renderNavigation(false)}
        </div>
        {/* 1.5.125: the rocket opens the UPC website */}
        <div className="portal-sidebar-footer">
          {menuMore ? (
            <button type="button" className="portal-nav-more" onClick={scrollMenuDown} title={language === 'de' ? 'Weitere Menüpunkte' : 'More menu items'} aria-label={language === 'de' ? `${menuMore} weitere Menüpunkte zeigen` : `Show ${menuMore} more menu items`}>
              <span>{language === 'de' ? `${menuMore} weitere` : `${menuMore} more`}</span><ChevronDownIcon size={15} />
            </button>
          ) : null}
          {editionBrand()?.hideRocket ? null : <WebsiteRocket language={language} />}<EditionSlot name="sidebarFooter" user={user} language={language} /></div>
      </aside>

      <div className="portal-main-area">
        <header className="portal-topbar">
          <div className="portal-topbar-mobile-brand mobile-only">
            <button type="button" className="icon-button" onClick={() => setMobileOpen(true)} aria-label="Open menu">
              <MenuIcon size={20} />
            </button>
            <BrandLogo compact />
          </div>
          <div className="portal-topbar-search-wrap">
            <GlobalSearch items={mergedSearchItems} placeholder={searchPlaceholder} scope={scope} actionsEnabled={searchActions} />
          </div>
          <div className="portal-topbar-actions">
            {actions}
            <div className="portal-mobile-account mobile-only">
              <EditionSlot name="topbar" user={user} language={language} />
              <HomeBoardButton user={user} language={language} />
                            <AccountMenu user={user} language={language} onOpenSettings={onOpenSettings ? openSettings : null} onLogout={onLogout} />
            </div>
          </div>
        </header>

        <MaintenanceBanner language={language} compact={!['dashboard', 'overview'].includes(activeKey)} />

        <div className="portal-page-heading">
          <div>
            <h1>{title}{navItems.find((item) => item.key === activeKey)?.beta ? <span className="upc-beta">Beta</span> : null}</h1>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
        </div>

        <main className="portal-content" ref={contentRef}>
          {/* 1.3.117: no artificial skeleton between pages – content shows immediately. */}
          {children}
        </main>
        {footer ? <footer className="portal-footer">{footer}</footer> : null}
      </div>

      <div className="portal-fixed-account" aria-label={language === 'de' ? 'Festes Kontomenü' : 'Fixed account menu'}>
        <EditionSlot name="topbar" user={user} language={language} />
        <HomeBoardButton user={user} language={language} />
                <AccountMenu user={user} language={language} onOpenSettings={onOpenSettings ? openSettings : null} onLogout={onLogout} />
      </div>

      <div className={`mobile-drawer-backdrop ${mobileOpen ? 'open' : ''}`} onClick={() => setMobileOpen(false)}>
        <div className="mobile-drawer" onClick={(event) => event.stopPropagation()}>
          <div className="mobile-drawer-header">
            <button type="button" className="icon-button" onClick={() => setMobileOpen(false)} aria-label="Close menu">
              <CloseIcon size={20} />
            </button>
          </div>

          <div className="mobile-drawer-user">
            <Avatar src={user?.avatarUrl} name={user?.name} email={user?.email} size={48} />
            <div>
              <strong>{user?.name || user?.email || 'User'}</strong>
              <p>{user?.email || ''}</p>
            </div>
          </div>

          {renderNavigation(true)}

          <div className="mobile-drawer-footer">
            {/* 1.5.149: no second settings entry when the menu already has "Settings" */}
            {onOpenSettings && !navItems.some((item) => item.key === 'settings') ? (
              <button type="button" className="mobile-account-action" onClick={() => { setMobileOpen(false); openSettings(); }}>
                <SettingsIcon size={18} /><span>{settingsLabel}</span>
              </button>
            ) : null}
            <button type="button" className="mobile-account-action danger" onClick={onLogout}>
              <LogoutIcon size={18} /><span>{logoutLabel}</span>
            </button>
            {editionBrand()?.hideRocket ? null : <WebsiteRocket language={language} />}
            <EditionSlot name="sidebarFooter" user={user} language={language} onDone={() => setMobileOpen(false)} />
          </div>
        </div>
      </div>
    </div>
  );
}
