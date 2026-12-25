import React, { useEffect, useState } from 'react';
import AvatarSettingsPanel from './AvatarSettingsPanel';
import AccountEmailSettingsPanel from './AccountEmailSettingsPanel';
import AccountPasswordSettingsPanel from './AccountPasswordSettingsPanel';
import MfaSettingsPanel from './MfaSettingsPanel';
import SessionsPanel from './SessionsPanel';
import SecurityPolicyPanel from './SecurityPolicyPanel';
import NotificationSettingsPanel, { SettingsToggleRow } from './NotificationSettingsPanel';
import SearchSettingsSection from './SearchSettingsSection'; // 1.5.149
import EmailSetupHint from './EmailSetupHint'; // 1.5.149
import AppearanceSettingsSection from './AppearanceSettingsSection';
import PortalModeSection from './PortalModeSection';
import { PortalThemeSection } from './ThemeSettings';
import { useTheme } from './ThemeButton';
import { adminApi, getErrorMessage } from '../services/api';
import { ServerIcon } from './Icons';
import { SettingsPage, SettingsTabs, SettingsSection, SettingsMessage } from './SettingsLayout';
import { useAuth } from '../context/AuthContext';
import SystemUpdateSection from './SystemUpdateSection';
import { OidcLinkPanel } from './OidcSettingsPanels';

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
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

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

  const saveInfra = async () => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await adminApi.updateInfrastructureNotificationPreferences(infra);
      setInfra(response.data?.preferences || infra);
      setNotice('Administrator notifications saved.');
    } catch (err) {
      setError(getErrorMessage(err, 'Administrator notifications could not be saved.'));
    } finally {
      setSaving(false);
    }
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
    admin: (
      <SettingsSection
        id="settings-admin-notifications"
        icon={ServerIcon}
        title={de ? 'Administrator-Benachrichtigungen' : 'Administrator notifications'}
        description={de ? 'E-Mails bei Ausfällen der Infrastruktur, die das gesamte Portal betreffen.' : 'E-mails about infrastructure outages that affect the whole portal.'}
        footer={loading ? null : <button type="button" className="btn-primary" onClick={saveInfra} disabled={saving}>{saving ? 'Saving…' : 'Save notifications'}</button>}
      >
        <EmailSetupHint language={language} />
        {loading ? <div className="loading inline-loading settings-v8-loading"><span className="spinner" /><span>Loading notification preferences…</span></div> : (
          <div className="settings-v8-rows">
            <SettingsToggleRow
              label="Cluster unavailable"
              description="Notify me when an entire configured Proxmox cluster can no longer be reached."
              checked={infra.notifyClusterDown}
              onChange={(value) => setInfra((current) => ({ ...current, notifyClusterDown: value }))}
              disabled={saving}
            />
            <SettingsToggleRow
              label="Node unavailable"
              description="Notify me when an individual Proxmox node goes offline."
              checked={infra.notifyNodeDown}
              onChange={(value) => setInfra((current) => ({ ...current, notifyNodeDown: value }))}
              disabled={saving}
            />
            <SettingsToggleRow
              label="Pangolin unavailable"
              description="Notify me when public publishing or a cluster-specific Pangolin connection is unavailable."
              checked={infra.notifyPangolinDown}
              onChange={(value) => setInfra((current) => ({ ...current, notifyPangolinDown: value }))}
              disabled={saving}
            />
          </div>
        )}
        <SettingsMessage tone="danger">{error}</SettingsMessage>
        <SettingsMessage tone="success">{notice}</SettingsMessage>
      </SettingsSection>
    )
  };
  // 1.5.18: the admin mode of a user has no own e-mail, password, two-factor, Pocket ID
  // or sign-in security; these belong to the user's own account and the real administrators.
  if (user?.adminMode) ADMIN_MODE_HIDDEN.forEach((key) => { parts[key] = null; });
  if (user?.adminMode) parts.usage = null;
  // 1.5.143: an edition may allow system updates from the admin mode
  if (user?.adminMode && !(Array.isArray(user?.edition?.features) && user.edition.features.includes('admin-mode-update'))) parts.sysupdate = null;
  // 1.4.139: the admin menu layout only matters in the classic portal, not in the desktop Settings app.
  if (only === 'appearance') return <AppearanceSettingsSection language={language} theme={theme} setTheme={setTheme} onLanguageChange={onLanguageChange} />;
  if (only) return parts[only] || null;
  if (scope === 'portal') {
    return (
      <SettingsPage className="admin-settings-v8">
        <SettingsTabs language={language} tabs={[
          { key: 'general', label: de ? 'Allgemein' : 'General', content: <>{parts.usage}{parts.portalTheme}</> },
          parts.sysupdate ? { key: 'update', label: de ? 'System-Update' : 'System update', content: parts.sysupdate } : null,
          parts.security ? { key: 'security', label: de ? 'Sicherheit' : 'Security', content: parts.security } : null,
          { key: 'notifications', label: de ? 'Benachrichtigungen' : 'Notifications', content: parts.admin }
        ]} />
      </SettingsPage>
    );
  }
  if (scope === 'user') PORTAL_SETTINGS_PARTS.forEach((key) => { parts[key] = null; });
  return (
    <SettingsPage className="admin-settings-v8">
      {/* 1.5.153: four tabs instead of one very long page, the same names as in the user settings */}
      <SettingsTabs language={language} tabs={[
        { key: 'account', label: de ? 'Konto' : 'Account', content: <>{parts.avatar}{parts.email}{parts.usage}</> },
        { key: 'look', label: de ? 'Darstellung' : 'Appearance', content: <>{parts.appearance}{parts.search}</> },
        parts.password || parts.sso || parts.security || parts.sessions ? { key: 'security', label: de ? 'Sicherheit' : 'Security', content: <>{parts.password}{parts.mfa}{parts.sessions}{parts.security}{parts.sso}</> } : null,
        { key: 'notifications', label: de ? 'Benachrichtigungen' : 'Notifications', content: <>{parts.notifications}{parts.admin}</> }
      ]} />
    </SettingsPage>
  );
}
