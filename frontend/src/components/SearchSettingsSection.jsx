import React, { useState } from 'react';
import { userApi, getErrorMessage } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { SettingsSection, SettingsRow } from './SettingsLayout';
import { InlineNotice } from './UiBits';
import { SearchIcon } from './Icons';

/**
 * 1.5.149: settings of the portal search (Ctrl K). Actions in the search (restart, snapshot, new container)
 * are on by default and can be switched off per account. SEARCH_ACTIONS=0 on the server hides them for everybody.
 */
export default function SearchSettingsSection({ language = 'en' }) {
  const de = language === 'de';
  const L = (deText, enText) => (de ? deText : enText);
  const { user, applyUserPatch } = useAuth();
  const features = user?.features || {};
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (features.searchActionsAvailable === false) return null;
  const on = features.searchActions !== false;

  const toggle = async () => {
    setBusy(true);
    setError('');
    try {
      const response = await userApi.setSearchActions(!on);
      applyUserPatch({ features: { ...features, ...(response.data?.features || { searchActions: !on }) } });
    } catch (err) {
      setError(getErrorMessage(err, L('Die Einstellung konnte nicht gespeichert werden.', 'The setting could not be saved.')));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsSection id="settings-search" icon={SearchIcon} title={L('Suche', 'Search')} description={L('Die Suche oben öffnest du mit Ctrl K.', 'Open the search at the top with Ctrl K.')}>
      {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
      <div className="settings-v8-rows">
        <SettingsRow title={L('Aktionen in der Suche', 'Actions in the search')} description={L('Server starten, neu starten, herunterfahren, Snapshot anlegen und Neuer Container direkt aus der Suche, jeweils mit Rückfrage.', 'Start, restart and shut down servers, create snapshots and new containers right from the search, each with a question first.')}>
          <button type="button" role="switch" aria-checked={on} aria-label={L('Aktionen in der Suche', 'Actions in the search')} disabled={busy}
            className={`toggle-clean ${on ? 'active' : ''}`} onClick={toggle}><span /></button>
        </SettingsRow>
      </div>
    </SettingsSection>
  );
}
