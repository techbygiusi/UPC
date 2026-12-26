import React, { useEffect, useState } from 'react';
import AvatarSettingsPanel from './AvatarSettingsPanel';
import AccountEmailSettingsPanel from './AccountEmailSettingsPanel';
import AccountPasswordSettingsPanel from './AccountPasswordSettingsPanel';
import MfaSettingsPanel from './MfaSettingsPanel';
import SessionsPanel from './SessionsPanel';
import SecurityPolicyPanel from './SecurityPolicyPanel';
import NotificationSettingsPanel, { SettingsToggleRow } from './NotificationSettingsPanel';
import SearchSettingsSection from './SearchSettingsSection'; // 1.5.149
import KeyboardShortcutsSection from './KeyboardShortcutsSection'; // 1.5.157
import EmailSetupHint from './EmailSetupHint'; // 1.5.149
import AppearanceSettingsSection from './AppearanceSettingsSection';
import PortalModeSection from './PortalModeSection';
import { PortalThemeSection } from './ThemeSettings';
import { useTheme } from './ThemeButton';
import { adminApi, getErrorMessage } from '../services/api';
import { ServerIcon } from './Icons';
import { SettingsPage, SettingsSection, SettingsMessage } from './SettingsLayout';
import { useAuth } from '../context/AuthContext';
import SystemUpdateSection from './SystemUpdateSection';
import HostStatusTiles from './HostStatusTiles'; // 1.5.157
import { OidcLinkPanel } from './OidcSettingsPanels';
import { useLiveSave } from './liveSave';

export const ADMIN_MODE_HIDDEN = ['email', 'password', 'mfa', 'security', 'sso'];

// 1.5.94: administrators get two pages in both modes: User settings (own account) and Portal settings
// (usage mode, sign-in security, administrator notifications). scope: 'user', 'portal' or 'all'.
export const PORTAL_SETTINGS_PARTS = ['usage', 'portalTheme', 'sysupdate', 'security', 'admin'];

export default function AdminAccountSettings({ language, onLanguageChange, only = '', scope = 'all' }) {
  const { theme, setTheme } = useTheme();
  const { user } = useAuth();
  const storedNavStyle = user?.navStyle === 'rail' ? 'collapsible' : user?.navStyle;
  const navStyle = ['list', 'collapsible'].includes(storedNavStyle) ? storedNavStyle : 'list';
  const changeNavStyle = (style) => window.dispatchEvent(new CustomEvent('portal-nav-style-change', { detail: { style } }));
  const [infra, setInfra] = useState({ notifyClusterDown: false, notifyNodeDown: false, notifyPangolinDown: false });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const live = useLiveSave();

  useEffect(() => {
    let active = true;
    setLoading(true);
    adminApi.getInfrastructureNotificationPreferences()
      .then((response) => {
        if (active) setInfra(response.data?.preferences || infra);
      })
      .catch((err) => {
        if (active) setError(getErrorMessage(err, 'Infrastructure notifications could not be loaded.'));
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 1.5.157: every switch saves right away (no Save button); on an error the switch goes back
  const setInfraKey = (key, value) => {
    const previous = infra;
    const next = { ...infra, [key]: value };
    setInfra(next); setError('');
    live.run(async () => {
      const response = await adminApi.updateInfrastructureNotificationPreferences(next);
      if (response.data?.preferences) setInfra(response.data.preferences);
    }, (err) => { setInfra(previous); setError(getErrorMessage(err, 'Administrator notifications could not be saved.')); });
  };

  const de = language === 'de';

  // 1.4.118: single sections for the desktop Settings app (only=<key>).
  const parts = {
    usage: <PortalModeSection language={language} />, // 1.5.49
    portalTheme: <PortalThemeSection language={language} />, // 1.5.127
    sysupdate: <SystemUpdateSection language={language} />, // 1.5.113
    appearance: <AppearanceSettingsSection language={language} theme={theme} setTheme={setTheme} onLanguageChange={onLanguageChange} navStyle={navStyle} onNavStyleChange={changeNavStyle} />,
    avatar: <AvatarSettingsPanel language={language} />,
    sso: <OidcLinkPanel language={language} hideWhenOff={!!only} />, // 1.4.186
    email: <AccountEmailSettingsPanel language={language} />,
    password: <AccountPasswordSettingsPanel language={language} />,
    mfa: <MfaSettingsPanel language={language} />,
    sessions: <SessionsPanel language={language} />,
    security: <SecurityPolicyPanel language={language} />,
    notifications: <NotificationSettingsPanel language={language} title={de ? 'Dienst-Benachrichtigungen' : 'Service notifications'} />,
    search: <SearchSettingsSection language={language} />, // 1.5.149
    shortcuts: <KeyboardShortcutsSection language={language} />, // 1.5.157: hides itself in the admin tab
    admin: (
      <SettingsSection
        id="settings-admin-notifications"
        icon={ServerIcon}
        title={de ? 'Administrator-Benachrichtigungen' : 'Administrator notifications'}
        description={de ? 'E-Mails bei Ausfällen der Infrastruktur, die das gesamte Portal betreffen.' : 'E-mails about infrastructure outages that affect the whole portal.'}
      >
        <EmailSetupHint language={language} />
        {loading ? <div className="loading inline-loading settings-v8-loading"><span className="spinner" /><span>Loading notification preferences…</span></div> : (
          <div className="settings-v8-rows">
            <SettingsToggleRow
              label="Cluster unavailable"
              description="Notify me when an entire configured Proxmox cluster can no longer be reached."
              checked={infra.notifyClusterDown}
              onChange={(value) => setInfraKey('notifyClusterDown', value)}
            />
            <SettingsToggleRow
              label="Node unavailable"
              description="Notify me when an individual Proxmox node goes offline."
              checked={infra.notifyNodeDown}
              onChange={(value) => setInfraKey('notifyNodeDown', value)}
            />
            <SettingsToggleRow
              label="Pangolin unavailable"
              description="Notify me when public publishing or a cluster-specific Pangolin connection is unavailable."
              checked={infra.notifyPangolinDown}
              onChange={(value) => setInfraKey('notifyPangolinDown', value)}
            />
          </div>
        )}
        <SettingsMessage tone="danger">{error}</SettingsMessage>
        <SettingsMessage tone="success">{live.saved ? 'Administrator notifications saved.' : ''}</SettingsMessage>
      </SettingsSection>
    )
  };
  // 1.5.18: the admin mode of a user has no own e-mail, password, two-factor, Pocket ID
  // or sign-in security; these belong to the user's own account and the real administrators.
  if (user?.adminMode) ADMIN_MODE_HIDDEN.forEach((key) => { parts[key] = null; });
  if (user?.adminMode) parts.usage = null;
  // 1.5.156: an edition with "shared-only" has no choice of usage
  if (Array.isArray(user?.edition?.features) && user.edition.features.includes('shared-only')) parts.usage = null;
  // 1.5.143: an edition may allow system updates from the admin mode
  if (user?.adminMode && !(Array.isArray(user?.edition?.features) && user.edition.features.includes('admin-mode-update'))) parts.sysupdate = null;
  // 1.4.139: the admin menu layout only matters in the classic portal, not in the desktop Settings app.
  if (only === 'appearance') return <AppearanceSettingsSection language={language} theme={theme} setTheme={setTheme} onLanguageChange={onLanguageChange} />;
  if (only) return parts[only] || null;
  if (scope === 'portal') {
    return (
      <SettingsPage className="admin-settings-v8">
        <HostStatusTiles language={language} />
        {parts.usage}
        {parts.portalTheme}
        {parts.sysupdate}
        {parts.security}
        {parts.admin}
      </SettingsPage>
    );
  }
  if (scope === 'user') PORTAL_SETTINGS_PARTS.forEach((key) => { parts[key] = null; });
  return (
    <SettingsPage className="admin-settings-v8">
      {parts.usage}
      {parts.appearance}
      {parts.avatar}
      {parts.email}
      {parts.password}
      {parts.mfa}
      {parts.sessions}
      {parts.security}
      {parts.sso}
      {parts.notifications}
      {parts.search}
      {parts.admin}
      {parts.shortcuts}
    </SettingsPage>
  );
}
