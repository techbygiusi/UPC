import React, { useEffect, useRef, useState } from 'react';
import Avatar from './Avatar';
import { ChevronDownIcon, LogoutIcon, SettingsIcon, LockIcon } from './Icons';
import { authApi, getErrorMessage } from '../services/api';
import { isAdminContext } from '../services/portalContext';
import { useNavigate, useLocation } from 'react-router-dom';
import AdminModeSwitch, { isPersonalAdmin } from './AdminModeSwitch';
import { shortcutOf, shortcutParts, useShortcut } from '../utils/shortcuts'; // 1.5.157
import { EditionSlot } from '../editions'; // 1.5.141: place for an edition (empty in UPC)

const TEXT = {
  en: {
    account: 'Account', administrator: 'Administrator', user: 'User', settings: 'Account settings',
    logout: 'Log out', theme: 'Appearance', light: 'Light', dark: 'Dark', open: 'Open account menu',
    openAdmin: 'Open administration', adminMode: 'Admin mode', endAdmin: 'End admin mode', adminFailed: 'The administration could not be opened.',
    closeTab: 'Close this tab to get back to your own view.'
  },
  de: {
    account: 'Konto', administrator: 'Administrator', user: 'Benutzer', settings: 'Kontoeinstellungen',
    logout: 'Abmelden', theme: 'Darstellung', light: 'Hell', dark: 'Dunkel', open: 'Kontomenü öffnen',
    openAdmin: 'Administration öffnen', adminMode: 'Adminmodus', endAdmin: 'Adminmodus beenden', adminFailed: 'Die Administration konnte nicht geöffnet werden.',
    closeTab: 'Schließe diesen Tab, um zu deiner eigenen Ansicht zurückzukehren.'
  }
};

export default function AccountMenu({ user, language = 'en', onOpenSettings, onLogout, hideTheme = false }) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef(null);
  const text = TEXT[language] || TEXT.en;
  const adminTab = isAdminContext();
  // 1.5.106: "Only for me" has one role, so the user view shows only the name
  const roleLabel = adminTab ? text.adminMode : (user?.portalMode === 'personal' ? '' : (user?.role === 'admin' ? text.administrator : text.user));
  const [adminError, setAdminError] = useState('');
  const [adminBusy, setAdminBusy] = useState(false);

  // 1.5.17: admin mode. The tab is opened at once (pop-up blockers allow it
  // only directly on the click) and gets its address with the one-time ticket.
  const openAdministration = async () => {
    setAdminError('');
    setAdminBusy(true);
    const tab = window.open('about:blank', '_blank');
    try {
      const response = await authApi.adminModeTicket();
      const url = `/admin-mode#t=${encodeURIComponent(response.data.ticket)}`;
      if (tab) {
        try { tab.opener = null; } catch (_) { /* noop */ }
        tab.location.href = url;
      } else {
        window.open(url, '_blank');
      }
      setOpen(false);
    } catch (err) {
      try { tab?.close(); } catch (_) { /* noop */ }
      setAdminError(getErrorMessage(err, text.adminFailed));
    } finally {
      setAdminBusy(false);
    }
  };
  const displayName = user?.name || user?.email || text.account;

  // 1.5.157: keyboard shortcut (User settings › Keyboard shortcuts) to the admin mode and back.
  // "Only for me": user view <-> administration in the same tab. "Share with friends": opens the admin tab,
  // in the admin tab the same keys close it again (the tab was opened by the portal, so the browser allows it).
  const navigate = useNavigate();
  const location = useLocation();
  const shortcut = shortcutOf(user, 'adminMode');
  const personalAdmin = isPersonalAdmin(user);
  const shortcutUsable = !!shortcut && (personalAdmin || adminTab || !!user?.adminModeAvailable);
  const keys = shortcutUsable ? shortcutParts(shortcut) : [];
  useShortcut(shortcut, () => {
    if (personalAdmin) {
      const on = location.pathname === '/admin' || location.pathname.startsWith('/admin/');
      setOpen(false);
      navigate(on ? '/dashboard' : '/admin');
    } else if (adminTab) {
      window.close();
      // still here: the browser did not let the page close the tab
      window.setTimeout(() => { setOpen(true); setAdminError(text.closeTab); }, 150);
    } else if (user?.adminModeAvailable && !adminBusy) {
      openAdministration();
    }
  }, shortcutUsable);

  useEffect(() => {
    if (!open) return undefined;
    const handlePointer = (event) => {
      if (containerRef.current && !containerRef.current.contains(event.target)) setOpen(false);
    };
    const handleKey = (event) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handlePointer);
    document.addEventListener('touchstart', handlePointer);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointer);
      document.removeEventListener('touchstart', handlePointer);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  return (
    <div className={`account-menu ${open ? 'open' : ''}`} ref={containerRef}>
      <button
        type="button"
        className="account-menu-trigger"
        onClick={() => setOpen((current) => !current)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={text.open}
      >
        <Avatar src={user?.avatarUrl} name={user?.name} email={user?.email} size={38} />
        <span className="account-menu-identity">
          <strong>{displayName}</strong>
          {roleLabel ? <small>{roleLabel}</small> : null}
        </span>
        <ChevronDownIcon size={16} className="account-menu-caret" />
      </button>

      {open ? (
        <div className="account-menu-panel" role="menu">
          <div className="account-menu-head">
            <Avatar src={user?.avatarUrl} name={user?.name} email={user?.email} size={46} />
            <div>
              <strong>{displayName}</strong>
              <small>{adminTab && user?.adminModeOwnerEmail ? user.adminModeOwnerEmail : user?.email}</small>
            </div>
          </div>

          {/* 1.5.57: "Only for me": switch between user view and administration */}
          <AdminModeSwitch user={user} language={language} keys={keys} onChange={() => setOpen(false)} />
          <EditionSlot name="accountMenu" user={user} language={language} onDone={() => setOpen(false)} />

          {/* 1.5.49: only the dark theme exists, so the menu has no theme switch. */}
          {onOpenSettings ? (
            <button type="button" className="account-menu-item account-menu-item-settings" role="menuitem" onClick={() => { setOpen(false); onOpenSettings(); }}>
              <SettingsIcon size={18} />{text.settings}
            </button>
          ) : null}

          {user?.adminModeAvailable && !adminTab ? (
            <button type="button" className="account-menu-item account-menu-item-admin" role="menuitem" onClick={openAdministration} disabled={adminBusy}>
              <LockIcon size={18} />{text.openAdmin}
              {keys.length ? <span className="account-menu-keys" aria-hidden="true"><kbd>{keys.join(' ')}</kbd></span> : null}
            </button>
          ) : null}
          {adminError ? <p className="account-menu-hint">{adminError}</p> : null}

          <button type="button" className="account-menu-item account-menu-item-danger" role="menuitem" onClick={() => { setOpen(false); onLogout(); }}>
            <LogoutIcon size={18} />{adminTab ? text.endAdmin : text.logout}
          </button>
        </div>
      ) : null}
    </div>
  );
}
