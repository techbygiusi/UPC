import React, { useEffect, useState } from 'react';
import { userApi, getErrorMessage } from '../services/api';
import { LinkIcon } from './Icons';
import { SettingsSection, SettingsMessage } from './SettingsLayout';
import { SettingsToggleRow } from './NotificationSettingsPanel';

/**
 * 1.4.146: the user decides whether his own servers (containers and VMs) may reach each other.
 * 1.4.150: plus apps among each other and servers <-> apps (both default off).
 */
const TEXT = {
  en: {
    title: 'Network',
    intro: 'Decide which of your own servers and apps may talk to each other on the internal network.',
    servers: 'Connect own servers', serversHint: 'Your containers and VMs can reach each other (e.g. web server to your own database VM). Servers shared with you do not count.',
    apps: 'Connect own apps', appsHint: 'Your apps from the App Store can reach each other.',
    mixed: 'Connect servers and apps', mixedHint: 'Your servers and your apps can reach each other (e.g. an app using a database on your own VM).',
    note: 'Changes take effect within about a minute.',
    save: 'Save', saving: 'Saving…', saved: 'Saved. The firewall rules are being updated.',
    loading: 'Loading…', loadError: 'The setting could not be loaded.', saveError: 'The setting could not be saved.'
  },
  de: {
    title: 'Netzwerk',
    intro: 'Lege fest, welche deiner eigenen Server und Apps sich im internen Netz gegenseitig erreichen dürfen.',
    servers: 'Eigene Server verbinden', serversHint: 'Deine Container und VMs können sich gegenseitig erreichen (z. B. Webserver zur eigenen Datenbank-VM). Mit dir geteilte Server zählen nicht.',
    apps: 'Eigene Apps verbinden', appsHint: 'Deine Apps aus dem App Store können sich gegenseitig erreichen.',
    mixed: 'Server und Apps verbinden', mixedHint: 'Deine Server und deine Apps können sich gegenseitig erreichen (z. B. eine App, die eine Datenbank auf deiner eigenen VM nutzt).',
    note: 'Änderungen greifen nach etwa einer Minute.',
    save: 'Speichern', saving: 'Speichert…', saved: 'Gespeichert. Die Firewall-Regeln werden angepasst.',
    loading: 'Lädt…', loadError: 'Die Einstellung konnte nicht geladen werden.', saveError: 'Die Einstellung konnte nicht gespeichert werden.'
  }
};

const pick = (data) => ({ ownNetwork: !!data?.ownNetwork, apps: !!data?.apps, mixed: !!data?.mixed });

export default function NetworkSettingsPanel({ language = 'en' }) {
  const text = TEXT[language] || TEXT.en;
  const [value, setValue] = useState(null);
  const [initial, setInitial] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    let active = true;
    userApi.getOwnNetwork()
      .then((response) => { if (active) { const data = pick(response.data); setValue(data); setInitial(data); } })
      .catch((err) => { if (active) setError(getErrorMessage(err, text.loadError)); });
    return () => { active = false; };
  }, [text.loadError]);

  const save = async () => {
    setSaving(true); setError(''); setSaved(false);
    try {
      const response = await userApi.updateOwnNetwork(value);
      const data = pick(response.data);
      setValue(data); setInitial(data); setSaved(true);
    } catch (err) {
      setError(getErrorMessage(err, text.saveError));
    } finally {
      setSaving(false);
    }
  };

  const dirty = !!value && !!initial && JSON.stringify(value) !== JSON.stringify(initial);
  const set = (key) => (next) => { setSaved(false); setValue((data) => ({ ...data, [key]: next })); };

  return (
    <SettingsSection
      id="settings-network"
      icon={LinkIcon}
      title={text.title}
      description={text.intro}
      footerNote={dirty ? text.note : ''}
      footer={<button type="button" className="btn-primary" onClick={save} disabled={saving || !dirty}>{saving ? text.saving : text.save}</button>}
    >
      {!value ? (error ? null : (
        <div className="loading inline-loading settings-v8-loading"><span className="spinner" /><span>{text.loading}</span></div>
      )) : (
        <div className="settings-v8-rows">
          <SettingsToggleRow label={text.servers} description={text.serversHint} checked={value.ownNetwork} onChange={set('ownNetwork')} disabled={saving} />
          <SettingsToggleRow label={text.apps} description={text.appsHint} checked={value.apps} onChange={set('apps')} disabled={saving} />
          <SettingsToggleRow label={text.mixed} description={text.mixedHint} checked={value.mixed} onChange={set('mixed')} disabled={saving} />
        </div>
      )}
      {error ? <SettingsMessage tone="danger">{error}</SettingsMessage> : null}
      {saved ? <SettingsMessage tone="success">{text.saved}</SettingsMessage> : null}
    </SettingsSection>
  );
}
