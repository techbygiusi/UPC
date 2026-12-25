import React, { useEffect, useState } from 'react';
import { userApi, getErrorMessage } from '../services/api';
import { BellIcon } from './Icons';
import { SettingsSection, SettingsMessage } from './SettingsLayout';
import EmailSetupHint from './EmailSetupHint'; // 1.5.149
import { useAuth } from '../context/AuthContext';

const NOTIFICATION_TRANSLATIONS = {
  en: {
    title: 'Notifications',
    intro: 'Choose which events you want to be notified about by e-mail. Monitoring checks your services regularly in the background.',
    loadError: 'Settings could not be loaded.',
    saveError: 'Settings could not be saved.',
    saved: 'Settings saved.',
    loading: 'Loading...',
    saving: 'Saving...',
    save: 'Save',
    testMail: 'Send test email',
    testSending: 'Sending...',
    testSent: 'Test email sent.',
    testError: 'Test email could not be sent.',
    resourceDown: 'Service offline',
    resourceDownText: 'Send an e-mail when one of your services stops running.',
    resourceRecovered: 'Service online again',
    resourceRecoveredText: 'Send an e-mail when a failed service is running again.',
    maintenance: 'Maintenance announcements',
    maintenanceText: 'Send an e-mail when maintenance is planned or announced.'
  },
  de: {
    title: 'Benachrichtigungen',
    intro: 'Lege fest, worüber du per E-Mail informiert werden möchtest. Die Überwachung prüft deine Dienste regelmäßig im Hintergrund.',
    loadError: 'Einstellungen konnten nicht geladen werden.',
    saveError: 'Einstellungen konnten nicht gespeichert werden.',
    saved: 'Einstellungen gespeichert.',
    loading: 'Lädt...',
    saving: 'Speichert...',
    save: 'Speichern',
    testMail: 'Test-E-Mail senden',
    testSending: 'Wird gesendet...',
    testSent: 'Test-E-Mail wurde gesendet.',
    testError: 'Test-E-Mail konnte nicht gesendet werden.',
    resourceDown: 'Dienst offline',
    resourceDownText: 'Sende eine E-Mail, wenn einer deiner Dienste nicht mehr läuft.',
    resourceRecovered: 'Dienst wieder online',
    resourceRecoveredText: 'Sende eine E-Mail, sobald ein ausgefallener Dienst wieder läuft.',
    maintenance: 'Wartungsankündigungen',
    maintenanceText: 'Sende eine E-Mail, wenn eine Wartung geplant oder angekündigt wird.'
  }
};

export function SettingsToggleRow({ label, description, checked, onChange, disabled }) {
  return (
    <label className={`settings-v8-row settings-v8-toggle-row ${disabled ? 'is-disabled' : ''}`.trim()}>
      <span className="settings-v8-row-text">
        <strong>{label}</strong>
        <small>{description}</small>
      </span>
      <span className="settings-v8-row-control">
        <span className={`toggle-switch settings-v8-switch ${checked ? 'is-on' : ''}`}>
          <input
            type="checkbox"
            role="switch"
            checked={!!checked}
            onChange={(event) => onChange(event.target.checked)}
            disabled={disabled}
          />
          <span className="toggle-knob" aria-hidden="true" />
        </span>
      </span>
    </label>
  );
}

export default function NotificationSettingsPanel({ language = 'en', title }) {
  const labels = NOTIFICATION_TRANSLATIONS[language] || NOTIFICATION_TRANSLATIONS.en;
  // 1.5.152: maintenance announcements go to other users; with "Only for me" there is nobody to announce to.
  const { user } = useAuth();
  const personal = user?.portalMode === 'personal';
  const [prefs, setPrefs] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [testSending, setTestSending] = useState(false);
  const [testSent, setTestSent] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');

    userApi.getNotificationPreferences()
      .then(response => {
        if (!cancelled) setPrefs(response.data.preferences);
      })
      .catch(err => {
        if (!cancelled) setError(getErrorMessage(err, labels.loadError));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [labels.loadError]);

  const setPref = (key, value) => {
    setSaved(false);
    setTestSent(false);
    setPrefs(previous => ({ ...previous, [key]: value }));
  };

  const handleSave = async () => {
    try {
      setSaving(true);
      setError('');
      await userApi.updateNotificationPreferences(prefs);
      setSaved(true);
    } catch (err) {
      setError(getErrorMessage(err, labels.saveError));
    } finally {
      setSaving(false);
    }
  };

  const handleTestMail = async () => {
    try {
      setTestSending(true);
      setError('');
      setTestSent(false);
      await userApi.sendNotificationTestMail();
      setTestSent(true);
    } catch (err) {
      setError(getErrorMessage(err, labels.testError));
    } finally {
      setTestSending(false);
    }
  };

  return (
    <SettingsSection
      id="settings-notifications"
      icon={BellIcon}
      title={title || labels.title}
      description={labels.intro}
      footer={(
        <>
          <button type="button" className="btn-secondary" onClick={handleTestMail} disabled={testSending || saving || loading}>
            {testSending ? labels.testSending : labels.testMail}
          </button>
          <button type="button" className="btn-primary" onClick={handleSave} disabled={saving || testSending || loading || !prefs}>
            {saving ? labels.saving : labels.save}
          </button>
        </>
      )}
    >
      <EmailSetupHint language={language} />
      {loading || !prefs ? (
        <div className="loading inline-loading settings-v8-loading"><span className="spinner" /><span>{labels.loading}</span></div>
      ) : (
        <div className="settings-v8-rows">
          <SettingsToggleRow
            label={labels.resourceDown}
            description={labels.resourceDownText}
            checked={prefs.notifyResourceDown}
            onChange={(value) => setPref('notifyResourceDown', value)}
            disabled={saving || testSending}
          />
          <SettingsToggleRow
            label={labels.resourceRecovered}
            description={labels.resourceRecoveredText}
            checked={prefs.notifyResourceRecovered}
            onChange={(value) => setPref('notifyResourceRecovered', value)}
            disabled={saving || testSending}
          />
          {!personal && (
            <SettingsToggleRow
              label={labels.maintenance}
              description={labels.maintenanceText}
              checked={prefs.notifyMaintenance}
              onChange={(value) => setPref('notifyMaintenance', value)}
              disabled={saving || testSending}
            />
          )}
        </div>
      )}
      <SettingsMessage tone="danger">{error}</SettingsMessage>
      <SettingsMessage tone="success">{saved ? labels.saved : ''}</SettingsMessage>
      <SettingsMessage tone="success">{testSent ? labels.testSent : ''}</SettingsMessage>
    </SettingsSection>
  );
}
