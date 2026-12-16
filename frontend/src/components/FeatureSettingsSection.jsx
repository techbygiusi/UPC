import React, { useState } from 'react';
import { userApi, getErrorMessage } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { SettingsSection, SettingsRow } from './SettingsLayout';
import { InlineNotice } from './UiBits';
import { RackIcon } from './Icons';

/**
 * 1.5.69: optional features of the account. Off: no menu entry, no page and no switch
 * when something is created. The server can switch a feature off for everyone (IPAM=0, RACKS=0).
 */
export default function FeatureSettingsSection({ language = 'en' }) {
  const de = language === 'de';
  const L = (deText, enText) => (de ? deText : enText);
  const { user, applyUserPatch } = useAuth();
  const features = user?.features || {};
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  if (user?.portalMode !== 'personal') return null; // 1.5.86: IP addresses and Racks only in "Only for me"
  if (!features.ipamAvailable && !features.racksAvailable) return null;

  const toggle = async (key) => {
    setBusy(key);
    setError('');
    try {
      const response = await userApi.setFeatures({ [key]: !features[key] });
      applyUserPatch({ features: response.data?.features || { ...features, [key]: !features[key] } });
    } catch (err) {
      setError(getErrorMessage(err, L('Die Einstellung konnte nicht gespeichert werden.', 'The setting could not be saved.')));
    } finally {
      setBusy('');
    }
  };

  const row = (key, title, text) => (
    <SettingsRow title={title} description={text}>
      <button type="button" role="switch" aria-checked={!!features[key]} aria-label={title} disabled={busy === key}
        className={`toggle-clean ${features[key] ? 'active' : ''}`} onClick={() => toggle(key)}><span /></button>
    </SettingsRow>
  );

  return (
    <SettingsSection id="settings-features" icon={RackIcon} title={L('Funktionen', 'Features')} description={L('Zusätzliche Bereiche, die du nur bei Bedarf einschaltest.', 'Extra areas you only switch on when you need them.')}>
      {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
      <div className="settings-v8-rows">
        {features.ipamAvailable ? row('ipam', L('IP-Adressen', 'IP addresses'), L('Belegte IPs suchen und eintragen. Neue Maschinen können automatisch eingetragen werden.', 'Search and note used IPs. New machines can be added automatically.')) : null}
        {features.racksAvailable ? row('racks', 'Racks', L('Racks mit Vorder- und Rückansicht planen und Cluster, Nodes und Server zuordnen.', 'Plan racks with front and rear view and map clusters, nodes and servers.')) : null}
      </div>
    </SettingsSection>
  );
}
