import React, { useEffect, useState } from 'react';
import { authApi, getErrorMessage } from '../services/api';
import { ServerIcon } from './Icons';
import { SettingsSection, SettingsMessage } from './SettingsLayout';

// 1.4.0: signed-in devices with sign-out per device / everywhere else.
export default function SessionsPanel({ language = 'en' }) {
  const de = language === 'de';
  const [sessions, setSessions] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showAll, setShowAll] = useState(false);

  const load = async () => {
    try { setSessions((await authApi.getSessions()).data?.sessions || []); }
    catch (err) { setError(getErrorMessage(err, de ? 'Die Geräte konnten nicht geladen werden.' : 'The devices could not be loaded.')); }
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const act = async (task, message) => {
    setBusy(true); setError(''); setNotice('');
    try { await task(); setNotice(message); await load(); }
    catch (err) { setError(getErrorMessage(err, de ? 'Die Aktion ist fehlgeschlagen.' : 'The action failed.')); }
    finally { setBusy(false); }
  };
  const when = (value) => {
    try { return new Date(value).toLocaleString(de ? 'de-DE' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' }); } catch (_) { return value; }
  };
  const others = sessions.filter((item) => !item.current).length;
  // 1.5.101: this device first, then at most five; the rest behind "Show more"
  const ordered = [...sessions.filter((item) => item.current), ...sessions.filter((item) => !item.current)];
  const LIMIT = 5;
  const shown = showAll ? ordered : ordered.slice(0, LIMIT);

  return (
    <SettingsSection
      id="account-sessions"
      icon={ServerIcon}
      title={de ? 'Angemeldete Geräte' : 'Signed-in devices'}
      description={de ? 'Wo dein Konto gerade angemeldet ist. Unbekannte Geräte kannst du hier sofort abmelden.' : 'Where your account is signed in right now. Sign out unknown devices here right away.'}
      footer={others ? <button type="button" className="btn-secondary" onClick={() => act(() => authApi.revokeOtherSessions(), de ? 'Alle anderen Geräte wurden abgemeldet.' : 'All other devices were signed out.')} disabled={busy}>{de ? 'Alle anderen abmelden' : 'Sign out all others'}</button> : null}
    >
      <div className="session-list">
        {shown.map((item) => (
          <div className={`session-row ${item.current ? 'is-current' : ''}`} key={item.id}>
            <div className="session-row-text">
              <strong>{item.device || (de ? 'Unbekanntes Gerät' : 'Unknown device')}{item.current ? <span className="status-badge success">{de ? 'Dieses Gerät' : 'This device'}</span> : null}</strong>
              <small>{[item.ip, `${de ? 'zuletzt aktiv' : 'last active'} ${when(item.lastSeenAt)}`, item.mfa ? (de ? 'mit 2FA' : 'with 2FA') : ''].filter(Boolean).join(' · ')}</small>
            </div>
            {item.current ? null : <button type="button" className="btn-secondary btn-small" onClick={() => act(() => authApi.revokeSession(item.id), de ? 'Das Gerät wurde abgemeldet.' : 'The device was signed out.')} disabled={busy}>{de ? 'Abmelden' : 'Sign out'}</button>}
          </div>
        ))}
        {ordered.length > LIMIT ? (
          <button type="button" className="session-more" onClick={() => setShowAll((value) => !value)} aria-expanded={showAll}>
            {showAll ? (de ? 'Weniger anzeigen' : 'Show less') : (de ? `Mehr anzeigen (${ordered.length - LIMIT})` : `Show more (${ordered.length - LIMIT})`)}
          </button>
        ) : null}
      </div>
      <SettingsMessage tone="danger">{error}</SettingsMessage>
      <SettingsMessage tone="success">{notice}</SettingsMessage>
    </SettingsSection>
  );
}
