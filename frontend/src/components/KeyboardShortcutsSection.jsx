import React, { useEffect, useMemo, useState } from 'react';
import { userApi, getErrorMessage } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { SettingsSection, SettingsRow, SettingsMessage } from './SettingsLayout';
import { useLiveSave } from './liveSave'; // from patch 10 (live saving in User and Portal settings)
import { InlineNotice } from './UiBits';
import { KeyboardIcon } from './Icons';
import { SHORTCUTS, shortcutOf, comboFromEvent, comboProblem, shortcutText } from '../utils/shortcuts';

/**
 * 1.5.157: keyboard shortcuts of the account, last section of the user settings. One row per entry of
 * SHORTCUTS (utils/shortcuts.js) that the account has; a new shortcut there shows up here by itself.
 * Click a field, press the new keys (Esc cancels); the switch turns a shortcut off. Everything saves right away
 * (User settings have no Save button); on an error the old value comes back.
 */
export default function KeyboardShortcutsSection({ language = 'en' }) {
  const de = language === 'de';
  const L = (pair) => (de ? pair[1] : pair[0]);
  const { user, applyUserPatch } = useAuth();
  const features = user?.features || {};
  const list = useMemo(() => SHORTCUTS.filter((entry) => entry.available(user)), [user]);
  const stored = useMemo(() => Object.fromEntries(list.map((entry) => [entry.id, shortcutOf(user, entry.id)])), [list, user]);
  const storedKey = JSON.stringify(stored);
  const [values, setValues] = useState(stored);
  const [recording, setRecording] = useState('');
  const [problem, setProblem] = useState('');
  const [error, setError] = useState('');
  const live = useLiveSave();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setValues(stored); }, [storedKey]);

  // the admin tab belongs to another account; its shortcuts are set in the user's own settings
  if (!list.length || user?.adminMode) return null;
  const atDefault = list.every((entry) => values[entry.id] === entry.fallback);

  // shows the new values at once and stores them; an error puts the previous values back
  const persist = (next) => {
    const previous = values;
    setValues(next);
    setError('');
    const changes = Object.fromEntries(list.map((entry) => [entry.id, next[entry.id] === entry.fallback ? null : (next[entry.id] ?? '')]));
    live.run(async () => {
      const response = await userApi.setShortcuts(changes);
      applyUserPatch({ features: { ...features, shortcuts: response.data?.features?.shortcuts || { ...(features.shortcuts || {}), ...next } } });
    }, (err) => {
      setValues(previous);
      setError(getErrorMessage(err, de ? 'Die Tastenkürzel konnten nicht gespeichert werden.' : 'The shortcuts could not be saved.'));
    });
  };
  const change = (id, value) => persist({ ...values, [id]: value });

  const record = (entry) => (event) => {
    if (recording !== entry.id) {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setRecording(entry.id); setProblem(''); }
      return;
    }
    if (event.key === 'Tab') { setRecording(''); return; }
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape' && !event.ctrlKey && !event.altKey && !event.metaKey) { setRecording(''); setProblem(''); return; }
    const combo = comboFromEvent(event);
    if (!combo) return;
    const reason = comboProblem(combo);
    const other = list.find((item) => item.id !== entry.id && values[item.id] === combo);
    if (reason) { setProblem(L(reason)); return; }
    if (other) { setProblem(de ? `Diese Tasten nutzt schon „${L(other.title)}“.` : `These keys are already used for “${L(other.title)}”.`); return; }
    setProblem('');
    change(entry.id, combo);
    setRecording('');
  };

  const footer = (
    <button type="button" className="btn-secondary" disabled={atDefault}
      onClick={() => { setRecording(''); setProblem(''); persist(Object.fromEntries(list.map((entry) => [entry.id, entry.fallback]))); }}>{de ? 'Standard' : 'Default'}</button>
  );

  return (
    <SettingsSection id="settings-shortcuts" icon={KeyboardIcon} title={de ? 'Tastenkürzel' : 'Keyboard shortcuts'}
      description={de ? 'Ins Feld klicken und die neuen Tasten zusammen drücken, Esc bricht ab. Der Schalter schaltet ein Kürzel aus.' : 'Click a field and press the new keys together, Esc cancels. The switch turns a shortcut off.'}
      footer={footer}>
      {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
      <div className="settings-v8-rows">
        {list.map((entry) => {
          const value = values[entry.id] ?? '';
          const on = value !== '';
          const isRec = recording === entry.id;
          const title = L(entry.title);
          return (
            <SettingsRow key={entry.id} title={title} description={L(entry.description(user))} className="upc-shortcut-row">
              <input type="text" readOnly className={`upc-shortcut-field ${isRec ? 'is-recording' : ''}`} data-shortcut-recorder={isRec ? 'on' : 'off'}
                value={isRec ? (de ? 'Tasten drücken …' : 'Press keys …') : (on ? shortcutText(value) : (de ? 'Aus' : 'Off'))}
                disabled={!on} aria-label={de ? `Tastenkombination für ${title}` : `Key combination for ${title}`}
                onClick={() => { setRecording(entry.id); setProblem(''); }} onBlur={() => setRecording((current) => (current === entry.id ? '' : current))} onKeyDown={record(entry)} />
              <button type="button" role="switch" aria-checked={on} aria-label={title}
                className={`toggle-clean ${on ? 'active' : ''}`}
                onClick={() => { change(entry.id, on ? '' : (stored[entry.id] || entry.fallback)); setRecording(''); setProblem(''); }}><span /></button>
            </SettingsRow>
          );
        })}
      </div>
      {problem ? <InlineNotice tone="warning">{problem}</InlineNotice> : null}
      <SettingsMessage tone="success">{live.saved ? (de ? 'Gespeichert' : 'Saved') : ''}</SettingsMessage>
    </SettingsSection>
  );
}
