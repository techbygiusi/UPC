import React, { useEffect, useState } from 'react';
import { adminApi, getErrorMessage } from '../services/api';
import { LockIcon } from './Icons';
import { SettingsSection, SettingsMessage } from './SettingsLayout';
import { SettingsToggleRow } from './NotificationSettingsPanel';
import { useAuth } from '../context/AuthContext';

// 1.4.0: portal-wide login security (administrators).
export default function SecurityPolicyPanel({ language = 'en' }) {
  const de = language === 'de';
  // 1.5.53: "Only for me": one account, so no rows about other users.
  const { user } = useAuth();
  const personal = user?.portalMode === 'personal';
  const [policy, setPolicy] = useState(null);
  const [saved, setSaved] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    adminApi.getSecurityPolicy()
      .then((response) => { setPolicy(response.data?.policy); setSaved(response.data?.policy); })
      .catch((err) => setError(getErrorMessage(err, de ? 'Die Einstellungen konnten nicht geladen werden.' : 'The settings could not be loaded.')));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = async () => {
    setBusy(true); setError(''); setNotice('');
    try {
      const response = await adminApi.updateSecurityPolicy(policy);
      setPolicy(response.data?.policy); setSaved(response.data?.policy);
      setNotice(de ? 'Sicherheitseinstellungen gespeichert.' : 'Security settings saved.');
    } catch (err) { setError(getErrorMessage(err, de ? 'Speichern fehlgeschlagen.' : 'Saving failed.')); }
    finally { setBusy(false); }
  };
  const set = (key, value) => setPolicy((current) => ({ ...current, [key]: value }));
  const dirty = JSON.stringify(policy) !== JSON.stringify(saved);

  return (
    <SettingsSection
      id="settings-security-policy"
      icon={LockIcon}
      title={de ? 'Anmeldesicherheit' : 'Sign-in security'}
      description={personal ? (de ? 'Legt fest, wie dein Konto bei der Anmeldung geschützt wird. Die Zwei-Faktor-Anmeldung selbst richtest du in den Benutzereinstellungen ein.' : 'Decides how your account is protected at sign-in. You set up two-factor authentication itself in User settings.') : de ? 'Gilt für alle Konten im Portal. Wer die Zwei-Faktor-Anmeldung noch nicht eingerichtet hat, muss sie beim nächsten Login einrichten.' : 'Applies to all accounts. Accounts without two-factor authentication must set it up at their next sign-in.'}
      footer={policy ? <button type="button" className="btn-primary" onClick={save} disabled={busy || !dirty}>{busy ? '…' : (de ? 'Speichern' : 'Save')}</button> : null}
    >
      {policy ? (
        <div className="settings-v8-rows">
          {/* 1.5.156: "Only for me" says what the switch does instead of the hint about other administrators */}
          <SettingsToggleRow label={personal ? (de ? 'Zwei-Faktor-Anmeldung vorschreiben' : 'Require two-factor authentication') : de ? 'Zwei-Faktor-Anmeldung für Administratoren' : 'Two-factor authentication for administrators'} description={personal ? (de ? 'An: Bei jeder Anmeldung mit Passwort fragt das Portal nach dem Code aus deiner Authenticator-App. Ist sie noch nicht eingerichtet, richtest du sie bei der nächsten Anmeldung ein, danach lässt sie sich in den Benutzereinstellungen nicht mehr abschalten. Aus: Die Zwei-Faktor-Anmeldung bleibt freiwillig. Die Anmeldung über Pocket ID braucht keinen zusätzlichen Code.' : 'On: every sign-in with a password asks for the code from your authenticator app. If it is not set up yet, you set it up at the next sign-in, and it can no longer be turned off in User settings. Off: two-factor authentication stays optional. Signing in with Pocket ID needs no extra code.') : de ? 'Empfohlen: Admins können Proxmox und alle Server steuern.' : 'Recommended: administrators control Proxmox and every server.'} checked={policy.mfaAdmins} onChange={(value) => set('mfaAdmins', value)} />
          {personal ? null : <SettingsToggleRow label={de ? 'Zwei-Faktor-Anmeldung für alle Benutzer' : 'Two-factor authentication for all users'} description={de ? 'Jeder Benutzer muss eine Authenticator-App einrichten.' : 'Every user must set up an authenticator app.'} checked={policy.mfaUsers} onChange={(value) => set('mfaUsers', value)} />}
          <SettingsToggleRow label={de ? 'E-Mail bei Anmeldung von neuem Gerät' : 'E-mail on sign-in from a new device'} description={personal ? (de ? 'Du erhältst eine Nachricht, wenn sich jemand von einem unbekannten Browser anmeldet.' : 'You get a message when someone signs in from an unknown browser.') : de ? 'Benutzer erhalten eine Nachricht, wenn sich jemand von einem unbekannten Browser anmeldet.' : 'Users get a message when someone signs in from an unknown browser.'} checked={policy.loginAlerts} onChange={(value) => set('loginAlerts', value)} />
        </div>
      ) : null}
      <SettingsMessage tone="danger">{error}</SettingsMessage>
      <SettingsMessage tone="success">{notice}</SettingsMessage>
    </SettingsSection>
  );
}
