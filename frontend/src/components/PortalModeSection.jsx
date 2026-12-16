import React, { useEffect, useState } from 'react';
import { portalConfirm } from '../services/confirm';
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
    intro: 'Share your Proxmox with friends or keep it for yourself. Switching hides or shows users, groups and self-service. Firewall rules exist only when you share.',
    shared: { title: 'Share with friends', tag: 'Multi user', text: 'Users, groups, self-service and shared servers and apps.' },
    personal: { title: 'Only for me', tag: 'Single user', text: 'Users, groups and self-service are hidden. No firewall rules.' },
    saved: 'Usage saved.',
    failed: 'The usage could not be saved.',
    // 1.5.113: firewall rules follow the usage
    toShared: { title: 'Share with friends?', text: 'UPC creates firewall rules again for every container and VM it created: they reach the internet, but not your home network, the Proxmox hosts or the servers of other users. Users, groups and self-service are shown again. This runs in the background and takes a moment.', confirm: 'Share and create rules' },
    toPersonal: { title: 'Only for me?', text: 'UPC deletes all firewall rules it created on your containers and VMs and creates no new ones. Your servers then reach your home network and each other freely. Users, groups and self-service are hidden, nothing is deleted. Switching back creates the rules again.', confirm: 'Switch and delete rules' },
    toPersonalKeep: { title: 'Only for me?', text: 'Users, groups and self-service are hidden, nothing is deleted. The firewall rules stay (PERSONAL_FIREWALL=1).', confirm: 'Switch' },
    working: { remove: 'Firewall rules of UPC are being deleted…', create: 'Firewall rules are being created…' },
    done: { remove: 'Firewall rules of UPC deleted on {n} servers.', create: 'Firewall rules created on {n} servers.' },
    partial: '{f} servers could not be changed. The Proxmox log shows why; switching again repeats it.'
  },
  de: {
    title: 'Nutzung',
    intro: 'Teile deinen Proxmox mit Freunden oder nutze ihn nur selbst. Beim Umschalten werden Benutzer, Gruppen und Self-Service aus- oder eingeblendet. Firewallregeln gibt es nur beim Teilen.',
    shared: { title: 'Mit Freunden teilen', tag: 'Mehrere Benutzer', text: 'Benutzer, Gruppen, Self-Service sowie geteilte Server und Apps.' },
    personal: { title: 'Nur für mich', tag: 'Ein Benutzer', text: 'Benutzer, Gruppen und Self-Service sind ausgeblendet. Keine Firewallregeln.' },
    saved: 'Nutzung gespeichert.',
    failed: 'Die Nutzung konnte nicht gespeichert werden.',
    toShared: { title: 'Mit Freunden teilen?', text: 'UPC legt für jeden Container und jede VM, die es erstellt hat, wieder Firewallregeln an: Sie erreichen das Internet, aber nicht dein Heimnetz, die Proxmox-Hosts oder die Server anderer Benutzer. Benutzer, Gruppen und Self-Service werden wieder angezeigt. Das läuft im Hintergrund und dauert einen Moment.', confirm: 'Teilen und Regeln anlegen' },
    toPersonal: { title: 'Nur für mich?', text: 'UPC löscht alle Firewallregeln, die es auf deinen Containern und VMs angelegt hat, und legt keine neuen an. Deine Server erreichen dann dein Heimnetz und einander frei. Benutzer, Gruppen und Self-Service werden ausgeblendet, gelöscht wird nichts. Beim Zurückwechseln werden die Regeln wieder angelegt.', confirm: 'Wechseln und Regeln löschen' },
    toPersonalKeep: { title: 'Nur für mich?', text: 'Benutzer, Gruppen und Self-Service werden ausgeblendet, gelöscht wird nichts. Die Firewallregeln bleiben (PERSONAL_FIREWALL=1).', confirm: 'Wechseln' },
    working: { remove: 'Die Firewallregeln von UPC werden gelöscht…', create: 'Die Firewallregeln werden angelegt…' },
    done: { remove: 'Firewallregeln von UPC auf {n} Servern gelöscht.', create: 'Firewallregeln auf {n} Servern angelegt.' },
    partial: '{f} Server konnten nicht geändert werden. Warum, steht im Proxmox-Protokoll; erneutes Umschalten wiederholt es.'
  }
};

export default function PortalModeSection({ language = 'en' }) {
  const text = COPY[language] || COPY.en;
  const { user } = useAuth();
  const mode = user?.portalMode === 'personal' ? 'personal' : 'shared';
  const [saving, setSaving] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [firewall, setFirewall] = useState(null);
  const [keepRules, setKeepRules] = useState(false);

  // 1.5.113: progress of creating or deleting the firewall rules after a switch
  useEffect(() => {
    let timer = null;
    let stop = false;
    const load = async () => {
      try {
        const response = await adminApi.getPortalMode();
        if (stop) return;
        setFirewall(response.data?.firewall || null);
        setKeepRules(!!response.data?.firewallInPersonal);
        if (response.data?.firewall?.state === 'working' || response.data?.firewall?.running) timer = window.setTimeout(load, 2500);
      } catch (_) { /* the section still works without it */ }
    };
    load();
    const again = () => { window.clearTimeout(timer); timer = window.setTimeout(load, 800); };
    window.addEventListener('portal-mode-change', again);
    return () => { stop = true; window.clearTimeout(timer); window.removeEventListener('portal-mode-change', again); };
  }, []);

  const choose = async (next) => {
    if (next === mode || saving) return;
    const ask = next === 'shared' ? text.toShared : (keepRules ? text.toPersonalKeep : text.toPersonal);
    if (!(await portalConfirm(ask.text, { title: ask.title, confirmLabel: ask.confirm, danger: next === 'personal' && !keepRules }))) return;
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
      {firewall?.state === 'working' || firewall?.running ? <SettingsMessage tone="info">{text.working[firewall.task] || text.working.create}</SettingsMessage> : null}
      {firewall && !firewall.running && ['done', 'partial'].includes(firewall.state) && firewall.finishedAt && Date.now() - Date.parse(firewall.finishedAt) < 10 * 60 * 1000
        ? <SettingsMessage tone={firewall.state === 'partial' ? 'danger' : 'success'}>{(text.done[firewall.task] || '').replace('{n}', firewall.done || 0)}{firewall.state === 'partial' ? ` ${text.partial.replace('{f}', firewall.failed)}` : ''}</SettingsMessage>
        : null}
    </SettingsSection>
  );
}
