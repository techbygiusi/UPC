import React, { useEffect, useState } from 'react';
import { userApi, getErrorMessage } from '../services/api';
import { KeyIcon, TrashIcon } from './Icons';
import { SettingsSection, SettingsField, SettingsMessage } from './SettingsLayout';
import DangerConfirm from './DangerConfirm';

/**
 * 1.4.171: the user's SSH public keys. Keys marked "new servers" are put into new
 * containers automatically; existing servers get them in the server's Access tab.
 */
const TEXT = {
  en: {
    title: 'SSH keys',
    intro: 'Store your public keys to log in to your servers by SSH without a password. Only paste the public key (.pub); the private key stays on your computer.',
    empty: 'No key stored yet.',
    name: 'Name', namePlaceholder: 'e.g. Laptop',
    key: 'Public key', keyHint: 'Usually in ~/.ssh/id_ed25519.pub. Create one with: ssh-keygen -t ed25519',
    auto: 'New servers', autoHint: 'Put into new servers automatically (root user).',
    add: 'Add key', adding: 'Adding…', added: 'Key added.',
    removeTitle: 'Remove key?', removeText: 'The key is removed from your account. Servers that already have it keep it until you remove it there (server → Access).',
    remove: 'Remove', removed: 'Key removed.',
    loadError: 'The keys could not be loaded.', saveError: 'The key could not be saved.',
    on: 'on', off: 'off'
  },
  de: {
    title: 'SSH-Keys',
    intro: 'Hinterlege deine Public Keys, um dich ohne Passwort per SSH an deinen Servern anzumelden. Nur den Public Key (.pub) einfügen, der Private Key bleibt auf deinem Rechner.',
    empty: 'Noch kein Key hinterlegt.',
    name: 'Name', namePlaceholder: 'z. B. Laptop',
    key: 'Public Key', keyHint: 'Meist unter ~/.ssh/id_ed25519.pub. Neu erstellen mit: ssh-keygen -t ed25519',
    auto: 'Neue Server', autoHint: 'Automatisch in neue Server übernehmen (Benutzer root).',
    add: 'Key hinzufügen', adding: 'Wird hinzugefügt…', added: 'Key hinzugefügt.',
    removeTitle: 'Key entfernen?', removeText: 'Der Key wird aus deinem Konto entfernt. Server, auf denen er schon liegt, behalten ihn, bis du ihn dort entfernst (Server → Zugriff).',
    remove: 'Entfernen', removed: 'Key entfernt.',
    loadError: 'Die Keys konnten nicht geladen werden.', saveError: 'Der Key konnte nicht gespeichert werden.',
    on: 'an', off: 'aus'
  }
};

export default function SshKeysSettingsPanel({ language = 'en' }) {
  const de = language === 'de';
  const text = TEXT[de ? 'de' : 'en'];
  const [keys, setKeys] = useState(null);
  const [name, setName] = useState('');
  const [publicKey, setPublicKey] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [ask, setAsk] = useState(null);

  useEffect(() => {
    let active = true;
    userApi.getSshKeys()
      .then((response) => { if (active) setKeys(response.data?.keys || []); })
      .catch((err) => { if (active) { setKeys([]); setError(getErrorMessage(err, text.loadError)); } });
    return () => { active = false; };
  }, [text.loadError]);

  const add = async (event) => {
    event.preventDefault();
    if (!publicKey.trim() || busy) return;
    setBusy('add'); setError(''); setNotice('');
    try {
      const response = await userApi.addSshKey({ name: name.trim(), publicKey: publicKey.trim(), autoAdd: true });
      setKeys((list) => [...(list || []), response.data.key]);
      setName(''); setPublicKey(''); setNotice(text.added);
    } catch (err) {
      setError(getErrorMessage(err, text.saveError));
    } finally {
      setBusy('');
    }
  };

  const toggleAuto = async (key) => {
    setBusy(`auto-${key.id}`); setError(''); setNotice('');
    try {
      const response = await userApi.updateSshKey(key.id, { autoAdd: !key.autoAdd });
      setKeys((list) => list.map((item) => (item.id === key.id ? response.data.key : item)));
    } catch (err) {
      setError(getErrorMessage(err, text.saveError));
    } finally {
      setBusy('');
    }
  };

  const remove = async (key) => {
    setBusy(`remove-${key.id}`); setError(''); setNotice('');
    try {
      await userApi.deleteSshKey(key.id);
      setKeys((list) => list.filter((item) => item.id !== key.id));
      setAsk(null); setNotice(text.removed);
    } catch (err) {
      setError(getErrorMessage(err, text.saveError));
    } finally {
      setBusy('');
    }
  };

  return (
    <SettingsSection
      id="settings-ssh-keys"
      icon={KeyIcon}
      title={text.title}
      description={text.intro}
      onSubmit={add}
      footer={<button type="submit" className="btn-primary" disabled={!publicKey.trim() || !!busy}>{busy === 'add' ? text.adding : text.add}</button>}
    >
      {ask ? (
        <DangerConfirm language={language} busy={busy === `remove-${ask.id}`} onCancel={() => setAsk(null)} onConfirm={() => remove(ask)} confirmLabel={text.remove} title={text.removeTitle} text={text.removeText} />
      ) : null}
      <div className="ssh-key-list">
        {keys === null ? <div className="ssh-key-empty">…</div> : null}
        {keys && !keys.length ? <div className="ssh-key-empty">{text.empty}</div> : null}
        {(keys || []).map((key) => (
          <div key={key.id} className="ssh-key-row">
            <span className="ssh-key-badge"><KeyIcon size={15} /></span>
            <span className="ssh-key-text">
              <strong>{key.name}</strong>
              <small><code>{key.fingerprint}</code> · {key.type}</small>
            </span>
            <label className="ssh-key-auto" title={text.autoHint}>
              <span>{text.auto}</span>
              <span className={`toggle-switch settings-v8-switch ${key.autoAdd ? 'is-on' : ''}`}>
                <input type="checkbox" role="switch" checked={key.autoAdd} onChange={() => toggleAuto(key)} disabled={!!busy} aria-label={text.autoHint} />
                <span className="toggle-knob" aria-hidden="true" />
              </span>
            </label>
            <button type="button" className="mac-icon-btn danger" title={text.remove} aria-label={text.remove} disabled={!!busy} onClick={() => setAsk(key)}><TrashIcon size={14} /></button>
          </div>
        ))}
      </div>
      <div className="settings-v8-fields">
        <SettingsField label={text.name}>
          <input value={name} onChange={(event) => setName(event.target.value)} placeholder={text.namePlaceholder} maxLength={60} disabled={!!busy} />
        </SettingsField>
        <SettingsField label={text.key} hint={text.keyHint}>
          <textarea className="ssh-key-input" rows={3} value={publicKey} onChange={(event) => setPublicKey(event.target.value)} placeholder="ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAA… name@pc" spellCheck="false" autoComplete="off" disabled={!!busy} />
        </SettingsField>
      </div>
      <SettingsMessage tone="danger">{error}</SettingsMessage>
      <SettingsMessage tone="success">{notice}</SettingsMessage>
    </SettingsSection>
  );
}
