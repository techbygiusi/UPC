import React, { useState } from 'react';
import { adminApi, getErrorMessage } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { CheckIcon, UserIcon } from './Icons';
import { SettingsSection, SettingsMessage } from './SettingsLayout';

// 1.5.49: how the portal is used, chosen in the setup. "Share with friends" shows users,
// groups and self-service; "Only for me" hides them. Switching only changes what is shown:
// no user, group or assignment is deleted.
const COPY = {
  en: {
    title: 'Usage',
    intro: 'Share your Proxmox with friends or keep it for yourself. Switching hides or shows users, groups and self-service, nothing is deleted.',
    shared: { title: 'Share with friends', tag: 'Multi user', text: 'Users, groups, self-service and shared servers and apps.' },
    personal: { title: 'Only for me', tag: 'Single user', text: 'Users, groups and self-service are hidden.' },
    saved: 'Usage saved.',
    failed: 'The usage could not be saved.'
  },
  de: {
    title: 'Nutzung',
    intro: 'Teile deinen Proxmox mit Freunden oder nutze ihn nur selbst. Beim Umschalten werden Benutzer, Gruppen und Self-Service aus- oder eingeblendet, gelöscht wird nichts.',
    shared: { title: 'Mit Freunden teilen', tag: 'Mehrere Benutzer', text: 'Benutzer, Gruppen, Self-Service sowie geteilte Server und Apps.' },
    personal: { title: 'Nur für mich', tag: 'Ein Benutzer', text: 'Benutzer, Gruppen und Self-Service sind ausgeblendet.' },
    saved: 'Nutzung gespeichert.',
    failed: 'Die Nutzung konnte nicht gespeichert werden.'
  }
};

export default function PortalModeSection({ language = 'en' }) {
  const text = COPY[language] || COPY.en;
  const { user } = useAuth();
  const mode = user?.portalMode === 'personal' ? 'personal' : 'shared';
  const [saving, setSaving] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const choose = async (next) => {
    if (next === mode || saving) return;
    setSaving(next);
    setError('');
    setNotice('');
    try {
      const response = await adminApi.updatePortalMode(next);
      const saved = response.data?.portalMode === 'personal' ? 'personal' : 'shared';
      window.dispatchEvent(new CustomEvent('portal-mode-change', { detail: { mode: saved } }));
      setNotice(text.saved);
    } catch (err) {
      setError(getErrorMessage(err, text.failed));
    } finally {
      setSaving('');
    }
  };

  return (
    <SettingsSection id="settings-usage" icon={UserIcon} title={text.title} description={text.intro}>
      <div className="nx-choice nx-choice-compact" role="radiogroup" aria-label={text.title}>
        {['personal', 'shared'].map((key) => { // 1.5.93: same order as in the setup
          const item = text[key];
          const selected = mode === key;
          return (
            <button key={key} type="button" role="radio" aria-checked={selected} disabled={!!saving} className={`nx-choice-tile${selected ? ' selected' : ''}`} onClick={() => choose(key)}>
              <span className="nx-choice-top"><span className="nx-choice-tag">{item.tag}</span><span className="nx-choice-mark" aria-hidden="true">{selected ? <CheckIcon size={14} /> : null}</span></span>
              <strong>{item.title}</strong>
              <span className="nx-choice-text">{item.text}</span>
            </button>
          );
        })}
      </div>
      <SettingsMessage tone="danger">{error}</SettingsMessage>
      <SettingsMessage tone="success">{notice}</SettingsMessage>
    </SettingsSection>
  );
}
