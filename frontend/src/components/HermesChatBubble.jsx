import React, { useEffect, useMemo, useRef, useState } from 'react';
import { adminApi, userApi, getErrorMessage } from '../services/api';
import { ChatIcon, CloseIcon, SendIcon, BotIcon } from './Icons';
import { copyTextToClipboard } from '../utils/clipboard';

// 1.3.152: short retro "blip" (square wave arpeggio, like an 8-bit console)
// when Hermes needs an approval. Generated with Web Audio – no sound file.
let sharedAudio = null;
function audioContext() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!sharedAudio) sharedAudio = new Ctx();
    if (sharedAudio.state === 'suspended') sharedAudio.resume().catch(() => {});
    return sharedAudio;
  } catch (_) { return null; }
}
function playRetroBlip(kind = 'approval') {
  const ctx = audioContext();
  if (!ctx) return;
  const notes = kind === 'approval' ? [659.25, 987.77, 1318.51] : [783.99, 1046.5];
  const step = 0.075;
  const start = ctx.currentTime + 0.02;
  notes.forEach((frequency, index) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(frequency, start + index * step);
    gain.gain.setValueAtTime(0.0001, start + index * step);
    gain.gain.exponentialRampToValueAtTime(0.05, start + index * step + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + index * step + step * 0.95);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start + index * step);
    osc.stop(start + index * step + step);
  });
}
function readSoundSetting() {
  try { return window.localStorage.getItem('hermes-chat-sound') !== 'off'; } catch (_) { return true; }
}

function SoundGlyph({ on }) {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 5 6 9H3v6h3l5 4V5z" />
      {on ? <><path d="M15.5 8.5a5 5 0 0 1 0 7" /><path d="M18.5 5.5a9 9 0 0 1 0 13" /></> : <><path d="m16 9 5 6" /><path d="m21 9-5 6" /></>}
    </svg>
  );
}

// 1.3.147: copy button for Hermes answers.
function CopyGlyph({ done }) {
  return done ? (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5" /></svg>
  ) : (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>
  );
}

export default function HermesChatBubble({ language = 'en', mode = 'admin' }) {
  const de = language === 'de';
  // 1.3.146: users an administrator enabled get the same chat via /user/hermes.
  const isUser = mode === 'user';
  const chatApi = isUser ? userApi : adminApi;
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState({ loaded: false, enabled: false, configured: false, name: 'Orion' });
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [copiedIndex, setCopiedIndex] = useState(-1);
  // 1.3.152: dot on the chat button + retro sound for new approvals / answers.
  const [unread, setUnread] = useState(false);
  const [soundOn, setSoundOn] = useState(readSoundSetting);
  const openRef = useRef(open);
  const soundRef = useRef(soundOn);
  const seenControls = useRef(new Set());
  useEffect(() => { openRef.current = open; if (open) setUnread(false); }, [open]);
  useEffect(() => { soundRef.current = soundOn; }, [soundOn]);
  // 1.3.144: open approvals / questions of the running Hermes run.
  const [controls, setControls] = useState([]);
  const [answering, setAnswering] = useState('');
  const [clarifyText, setClarifyText] = useState({});
  const [waitingWithoutId, setWaitingWithoutId] = useState(false);
  const [legacyMode, setLegacyMode] = useState(false);
  const jobRef = useRef(null);
  const listRef = useRef(null);

  useEffect(() => {
    let mounted = true;
    const refresh = () => {
      if (isUser) {
        userApi.getHermesChatStatus().then((response) => {
          if (!mounted) return;
          const enabled = !!response.data?.enabled;
          setStatus({ loaded: true, enabled, configured: enabled, name: response.data?.name || 'Orion' });
        }).catch(() => { if (mounted) setStatus((current) => ({ ...current, loaded: true, enabled: false })); });
        return;
      }
      adminApi.getHermesSettings().then((response) => {
        if (!mounted) return;
        const settings = response.data?.settings || {};
        setStatus({ loaded: true, enabled: !!settings.enabled, configured: !!settings.apiKeyConfigured && !!settings.apiUrl, name: settings.name || 'Orion' });
      }).catch(() => { if (mounted) setStatus((current) => ({ ...current, loaded: true })); });
    };
    refresh();
    window.addEventListener('hermes-config-changed', refresh);
    return () => { mounted = false; window.removeEventListener('hermes-config-changed', refresh); };
  }, [isUser]);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, busy, open, controls]);

  const ready = status.enabled && status.configured;
  const placeholder = useMemo(() => ready ? (de ? 'Frage zum Portal stellen…' : 'Ask about the portal…') : (de ? 'Hermes zuerst konfigurieren' : 'Configure Hermes first'), [ready, de]);

  const send = async () => {
    const text = input.trim();
    if (!text || busy || !ready) return;
    const next = [...messages, { role: 'user', content: text }];
    setMessages(next); setInput(''); setBusy(true); setError('');
    audioContext(); // unlock audio during the click, so the sound may play later
    try {
      const start = await chatApi.startHermesChat(next);
      const jobId = start.data?.jobId;
      if (!jobId) throw new Error(de ? 'Orion konnte nicht gestartet werden.' : 'Orion could not be started.');
      jobRef.current = jobId;
      const deadline = Date.now() + 30 * 60 * 1000;
      let result = null;
      while (Date.now() < deadline && jobRef.current === jobId) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
        const poll = await chatApi.pollHermesChat(jobId);
        const state = poll.data?.status;
        if (poll.data?.legacy) setLegacyMode(true);
        if (state === 'approval') {
          const nextControls = poll.data?.controls || [];
          const fresh = nextControls.filter((item) => !seenControls.current.has(item.requestId));
          if (fresh.length) {
            fresh.forEach((item) => seenControls.current.add(item.requestId));
            if (soundRef.current) playRetroBlip('approval');
            if (!openRef.current) setUnread(true);
          }
          setControls(nextControls);
          setWaitingWithoutId(!!poll.data?.waiting && !(poll.data?.controls || []).length);
          continue;
        }
        setControls([]);
        setWaitingWithoutId(false);
        if (state !== 'running') { result = poll.data; break; }
      }
      if (!result) throw new Error(de ? 'Orion hat nicht rechtzeitig geantwortet.' : 'Orion did not answer in time.');
      setMessages((current) => [...current, { role: 'assistant', content: result.message || (de ? 'Keine Antwort erhalten.' : 'No response received.') }]);
      if (!openRef.current) {
        setUnread(true);
        if (soundRef.current) playRetroBlip('answer');
      }
    } catch (err) {
      setError(getErrorMessage(err, de ? 'Orion konnte nicht antworten.' : 'Orion could not respond.'));
    } finally {
      jobRef.current = null;
      setControls([]);
      setWaitingWithoutId(false);
      setBusy(false);
    }
  };

  const answer = async (control, payload) => {
    const jobId = jobRef.current;
    if (!jobId || answering) return;
    setAnswering(control.requestId);
    setError('');
    try {
      await chatApi.answerHermesChat(jobId, { requestId: control.requestId, generation: control.generation, ...payload });
      setControls((current) => current.filter((item) => item.requestId !== control.requestId));
    } catch (err) {
      setError(getErrorMessage(err, de ? 'Die Antwort wurde nicht angenommen.' : 'The answer was not accepted.'));
    } finally { setAnswering(''); }
  };

  const stop = async () => {
    const jobId = jobRef.current;
    if (!jobId) return;
    jobRef.current = null;
    await chatApi.stopHermesChat(jobId).catch(() => {});
  };

  const choiceLabel = (choice) => ({
    once: de ? 'Einmal erlauben' : 'Allow once',
    session: de ? 'Für diese Sitzung erlauben' : 'Allow for this session',
    always: de ? 'Immer erlauben' : 'Always allow',
    deny: de ? 'Ablehnen' : 'Deny'
  }[choice] || choice);

  const onKeyDown = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  };

  // 1.3.158: a click or tap outside the chat (or Escape) minimizes it.
  const shellRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event) => {
      const shell = shellRef.current;
      if (!shell || !event.target?.isConnected || shell.contains(event.target)) return;
      setOpen(false);
    };
    const onKey = (event) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  // Users without access never see the bubble.
  if (isUser && !(status.loaded && status.enabled)) return null;

  return (
    <div ref={shellRef} className={`hermes-chat-shell ${open ? 'open' : ''}`}>
      {open ? (
        <section className="hermes-chat-panel" aria-label="Orion chat">
          <header className="hermes-chat-header">
            <div className="hermes-chat-agent"><span className="hermes-chat-avatar hermes-chat-avatar-icon" aria-hidden="true"><BotIcon size={20} /></span><div><strong>{status.name}</strong><small>{ready ? (de ? 'Verbunden' : 'Connected') : (de ? 'Nicht bereit' : 'Not ready')}</small></div></div>
            <div className="hermes-chat-header-actions">
              <button
                type="button"
                className={`icon-button hermes-chat-sound ${soundOn ? 'is-on' : ''}`}
                onClick={() => {
                  const next = !soundOn;
                  setSoundOn(next);
                  try { window.localStorage.setItem('hermes-chat-sound', next ? 'on' : 'off'); } catch (_) { /* storage unavailable */ }
                  if (next) playRetroBlip('answer');
                }}
                aria-pressed={soundOn}
                aria-label={soundOn ? (de ? 'Ton ausschalten' : 'Mute sound') : (de ? 'Ton einschalten' : 'Turn sound on')}
                title={soundOn ? (de ? 'Ton ausschalten' : 'Mute sound') : (de ? 'Ton einschalten' : 'Turn sound on')}
              ><SoundGlyph on={soundOn} /></button>
              <button type="button" className="icon-button" onClick={() => setOpen(false)} aria-label={de ? 'Chat schließen' : 'Close chat'}><CloseIcon size={18} /></button>
            </div>
          </header>
          <div className="hermes-chat-messages" ref={listRef}>
            {!messages.length ? <div className="hermes-chat-empty"><ChatIcon size={22} /><strong>{de ? 'Wie kann ich helfen?' : 'How can I help?'}</strong><span>{ready ? (isUser ? (de ? 'Frage nach deinen Servern, Apps und Logs.' : 'Ask about your servers, apps and logs.') : (de ? 'Frage nach Services, Apps, Logs oder anderen freigegebenen Portal-Daten.' : 'Ask about services, apps, logs, or other permitted Portal data.')) : (de ? 'Aktiviere und verbinde Orion zuerst im Menü „Orion“.' : 'Enable and connect Orion first from the “Orion” menu.')}</span></div> : null}
            {messages.map((message, index) => (
              <div className={`hermes-chat-message ${message.role}`} key={`${message.role}-${index}`}>
                <span data-no-i18n="true">{message.content}</span>
                {message.role === 'assistant' ? (
                  <button
                    type="button"
                    className={`hermes-chat-copy ${copiedIndex === index ? 'is-copied' : ''}`}
                    onClick={async () => {
                      try {
                        await copyTextToClipboard(message.content);
                        setCopiedIndex(index);
                        window.setTimeout(() => setCopiedIndex((current) => (current === index ? -1 : current)), 1600);
                      } catch (_) { /* clipboard blocked */ }
                    }}
                    aria-label={de ? 'Antwort kopieren' : 'Copy answer'}
                    title={de ? 'Antwort kopieren' : 'Copy answer'}
                  >
                    <CopyGlyph done={copiedIndex === index} />
                    <small>{copiedIndex === index ? (de ? 'Kopiert' : 'Copied') : (de ? 'Kopieren' : 'Copy')}</small>
                  </button>
                ) : null}
              </div>
            ))}
            {controls.map((control) => (
              <div className="hermes-chat-approval" key={control.requestId}>
                <strong>{control.kind === 'clarify' ? (de ? 'Hermes hat eine Frage' : 'Hermes has a question') : (de ? 'Hermes bittet um Freigabe' : 'Hermes asks for approval')}</strong>
                {control.text ? <pre data-no-i18n="true">{control.text}</pre> : null}
                {control.kind === 'clarify' ? (
                  <div className="hermes-chat-approval-input">
                    <input value={clarifyText[control.requestId] || ''} onChange={(event) => setClarifyText((current) => ({ ...current, [control.requestId]: event.target.value }))} placeholder={de ? 'Antwort…' : 'Answer…'} />
                    <button type="button" className="btn-primary btn-small" disabled={!!answering || !(clarifyText[control.requestId] || '').trim()} onClick={() => answer(control, { answer: clarifyText[control.requestId] })}>{de ? 'Senden' : 'Send'}</button>
                  </div>
                ) : (
                  <div className="hermes-chat-approval-actions">
                    <button type="button" className="btn-secondary btn-small" disabled={!!answering} onClick={() => answer(control, { choice: 'deny' })}>{choiceLabel('deny')}</button>
                    {(control.choices.length ? control.choices.filter((choice) => choice !== 'deny') : ['once']).map((choice) => (
                      <button type="button" key={choice} className={choice === 'once' ? 'btn-primary btn-small' : 'btn-secondary btn-small'} disabled={!!answering} onClick={() => answer(control, { choice })}>{choiceLabel(choice)}</button>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {waitingWithoutId ? <div className="hermes-chat-approval"><strong>{de ? 'Hermes wartet auf eine Freigabe' : 'Hermes is waiting for approval'}</strong><span>{de ? 'Hermes hat keine Freigabe-ID mitgeschickt, deshalb kann sie hier nicht bestätigt werden. Details stehen im Backend-Log unter [hermes-run].' : 'Hermes did not send an approval id, so it cannot be confirmed here. See the backend log ([hermes-run]).'}</span></div> : null}
            {legacyMode ? <div className="hermes-chat-error">{de ? 'Dein Hermes bietet die Runs-Schnittstelle nicht an – Freigaben können im Portal nicht bestätigt werden. Bitte Orion aktualisieren.' : 'Your Hermes does not offer the runs API – approvals cannot be confirmed in the Portal. Please update Orion.'}</div> : null}
            {busy ? <div className="hermes-chat-message assistant pending"><span>{controls.length ? (de ? 'Hermes wartet auf deine Freigabe…' : 'Hermes is waiting for your approval…') : (de ? 'Hermes arbeitet…' : 'Hermes is working…')}</span>{jobRef.current ? <button type="button" className="hermes-chat-stop" onClick={stop}>{de ? 'Abbrechen' : 'Stop'}</button> : null}</div> : null}
            {error ? <div className="hermes-chat-error">{error}</div> : null}
          </div>
          <div className="hermes-chat-compose">
            <textarea rows="2" value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={onKeyDown} placeholder={placeholder} disabled={!ready || busy} />
            <button type="button" className="hermes-chat-send" onClick={send} disabled={!ready || busy || !input.trim()} aria-label={de ? 'Senden' : 'Send'}><SendIcon size={18} /></button>
          </div>
        </section>
      ) : null}
      <button
        type="button"
        className={`hermes-chat-fab ${(controls.length || waitingWithoutId) ? 'needs-approval' : ''}`}
        onClick={() => setOpen((value) => !value)}
        aria-label={(controls.length || waitingWithoutId) ? (de ? 'Hermes wartet auf deine Freigabe' : 'Hermes is waiting for your approval') : (de ? 'Hermes Chat öffnen' : 'Open Hermes chat')}
        title="Orion"
      >
        <ChatIcon size={22} />
        {(controls.length || waitingWithoutId || unread) ? <span className={`hermes-chat-dot ${(controls.length || waitingWithoutId) ? 'is-approval' : ''}`} aria-hidden="true" /> : null}
      </button>
    </div>
  );
}
