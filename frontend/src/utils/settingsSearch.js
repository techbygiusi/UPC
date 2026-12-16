import { SettingsIcon } from '../components/Icons';

// 1.5.55: the search also finds single settings under Settings. Each entry opens the Settings
// page and scrolls to its section. Only sections that are really on the page are offered
// (checked by the caller with `where`).
const ENTRIES = [
  { id: 'settings-usage', where: ['admin'], portal: true, en: 'Usage', de: 'Nutzung', keys: 'usage nutzung only for me shared mode modus single user friends freunde' },
  { id: 'settings-appearance', where: ['admin', 'user'], en: 'Appearance', de: 'Darstellung', keys: 'appearance darstellung theme dark light hell dunkel language sprache glitch menu menü stil style' },
  { id: 'settings-avatar', where: ['admin', 'user'], en: 'Profile picture', de: 'Profilbild', keys: 'avatar profile profil bild picture foto photo' },
  { id: 'account-email-settings', where: ['admin', 'user'], en: 'E-mail address', de: 'E-Mail-Adresse', keys: 'email e-mail mail adresse address' },
  { id: 'account-password-settings', where: ['admin', 'user'], en: 'Password', de: 'Passwort', keys: 'password passwort kennwort' },
  { id: 'account-mfa-settings', where: ['admin', 'user'], en: 'Two-factor authentication', de: 'Zwei-Faktor-Anmeldung', keys: '2fa mfa two factor zwei faktor authenticator totp' },
  { id: 'account-sessions', where: ['admin', 'user'], en: 'Sessions', de: 'Sitzungen', keys: 'sessions sitzungen devices geräte sign out abmelden' },
  { id: 'settings-security-policy', where: ['admin'], portal: true, en: 'Sign-in security', de: 'Anmeldesicherheit', keys: 'security sicherheit sign-in anmeldung login alert neues gerät new device 2fa pflicht' },
  { id: 'settings-sso', where: ['admin', 'user'], en: 'Pocket ID sign-in', de: 'Anmeldung mit Pocket ID', keys: 'pocket id sso oidc passkey link verknüpfen' },
  { id: 'settings-ssh-keys', where: ['user'], en: 'SSH keys', de: 'SSH-Schlüssel', keys: 'ssh key schlüssel public' },
  { id: 'settings-notifications', where: ['admin', 'user'], en: 'Service notifications', de: 'Dienst-Benachrichtigungen', keys: 'notifications benachrichtigungen mail alerts warnungen service' },
  { id: 'settings-admin-notifications', where: ['admin'], portal: true, en: 'Administrator notifications', de: 'Administrator-Benachrichtigungen', keys: 'cluster node pangolin unavailable ausfall notifications benachrichtigungen' }
];

export function scrollToSettingsSection(id, tries = 25) {
  const element = document.getElementById(`${id}-title`) || document.getElementById(id);
  if (element) {
    const section = element.closest('section') || element;
    section.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  if (tries > 0) window.setTimeout(() => scrollToSettingsSection(id, tries - 1), 120);
}

/** Search items for the settings sections. where: 'admin' or 'user'. openSettings(): shows the Settings page. */
// 1.5.94: entries marked portal open the admin Portal settings (openPortalSettings) instead.
export function settingsSearchItems({ where, de, openSettings, openPortalSettings, skip = [] }) {
  return ENTRIES.filter((entry) => entry.where.includes(where) && !skip.includes(entry.id)).map((entry) => ({
    id: `setting-${entry.id}`,
    label: de ? entry.de : entry.en,
    description: entry.portal && openPortalSettings ? (de ? 'Portal-Einstellungen' : 'Portal settings') : (de ? 'Einstellungen' : 'Settings'),
    category: de ? 'Einstellung' : 'Setting',
    icon: SettingsIcon,
    keywords: `${entry.en} ${entry.de} ${entry.keys} settings einstellungen`,
    onSelect: () => { (entry.portal && openPortalSettings ? openPortalSettings : openSettings)(); window.setTimeout(() => scrollToSettingsSection(entry.id), 150); }
  }));
}
