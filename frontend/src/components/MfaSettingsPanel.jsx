import React, { useEffect, useMemo, useState } from 'react';
import qrcode from 'qrcode-generator';
import { authApi, getErrorMessage } from '../services/api';
import { copyTextToClipboard } from '../utils/clipboard';
import { CheckIcon, CopyIcon, LockIcon } from './Icons';
import { SettingsSection, SettingsField, SettingsMessage } from './SettingsLayout';

// 1.4.0: two-factor authentication with an authenticator app (TOTP).
const COPY = {
  en: {
    title: 'Two-factor authentication',
    intro: 'Protect your account with a second factor from an authenticator app (e.g. Microsoft or Google Authenticator, Bitwarden, 2FAS).',
    off: 'Not active', on: 'Active', required: 'Required for your account',
    setup: 'Set up two-factor authentication', scan: 'Scan the QR code with your authenticator app or enter the key manually, then enter the 6-digit code.',
    step1: 'Scan the QR code', step1Hint: 'Open your authenticator app and add an account with the camera.', step2: 'Or enter the key', step2Hint: 'If scanning does not work, type this key into the app (time based).', step3: 'Enter the code', step3Hint: 'The 6-digit code the app now shows.',
    key: 'Key', copy: 'Copy', copied: 'Copied', code: '6-digit code', enable: 'Activate', cancel: 'Cancel',
    codesTitle: 'Recovery codes', codesHint: 'Store these codes in a safe place. Each code works once if you lose your phone. They are shown only now.',
    copyCodes: 'Copy codes', downloadCodes: 'Download', done: 'I saved the codes',
    left: (n) => `${n} recovery code${n === 1 ? '' : 's'} left.`,
    newCodes: 'New recovery codes', disable: 'Turn off', password: 'Current password', codeOrRecovery: 'Code from the app (or a recovery code)',
    confirmNewCodes: 'Create new codes', confirmDisable: 'Turn off two-factor authentication',
    enabled: 'Two-factor authentication is active. Other devices were signed out.', disabled: 'Two-factor authentication was turned off.',
    loadFailed: 'The status could not be loaded.', failed: 'The action failed.'
  },
  de: {
    title: 'Zwei-Faktor-Anmeldung',
    intro: 'Schütze dein Konto mit einem zweiten Faktor aus einer Authenticator-App (z. B. Microsoft oder Google Authenticator, Bitwarden, 2FAS).',
    off: 'Nicht aktiv', on: 'Aktiv', required: 'Für dein Konto vorgeschrieben',
    setup: 'Zwei-Faktor-Anmeldung einrichten', scan: 'Scanne den QR-Code mit deiner Authenticator-App oder gib den Schlüssel manuell ein und trage dann den 6-stelligen Code ein.',
    step1: 'QR-Code scannen', step1Hint: 'Öffne deine Authenticator-App und füge mit der Kamera ein Konto hinzu.', step2: 'Oder Schlüssel eingeben', step2Hint: 'Falls Scannen nicht klappt, gib diesen Schlüssel in der App ein (zeitbasiert).', step3: 'Code eintragen', step3Hint: 'Der 6-stellige Code, den die App jetzt anzeigt.',
    key: 'Schlüssel', copy: 'Kopieren', copied: 'Kopiert', code: '6-stelliger Code', enable: 'Aktivieren', cancel: 'Abbrechen',
    codesTitle: 'Wiederherstellungscodes', codesHint: 'Bewahre diese Codes sicher auf. Jeder Code funktioniert einmal, falls du dein Handy verlierst. Sie werden nur jetzt angezeigt.',
    copyCodes: 'Codes kopieren', downloadCodes: 'Herunterladen', done: 'Ich habe die Codes gesichert',
    left: (n) => `Noch ${n} Wiederherstellungscode${n === 1 ? '' : 's'}.`,
    newCodes: 'Neue Wiederherstellungscodes', disable: 'Ausschalten', password: 'Aktuelles Passwort', codeOrRecovery: 'Code aus der App (oder ein Wiederherstellungscode)',
    confirmNewCodes: 'Neue Codes erstellen', confirmDisable: 'Zwei-Faktor-Anmeldung ausschalten',
    enabled: 'Die Zwei-Faktor-Anmeldung ist aktiv. Andere Geräte wurden abgemeldet.', disabled: 'Die Zwei-Faktor-Anmeldung wurde ausgeschaltet.',
    loadFailed: 'Der Status konnte nicht geladen werden.', failed: 'Die Aktion ist fehlgeschlagen.'
  }
};

/**
 * 1.5.76: QR code in the neon look. Dark modules on the neon background (never inverted, so
 * every authenticator app reads it), finder patterns with the kit's cut corner, quiet zone of
 * 4 modules. Error correction Q keeps it readable with the styled corners.
 */
// 1.5.130: colours from the theme tokens. Light modules: the accent when it is light enough, else white;
// dark modules: the page background when the contrast to the light modules is at least 7:1, else black.
const QR_FALLBACK = ['#060806', '#c5ff3a']; // theme-fest: Ersatz, falls die Tokens fehlen
const lum = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
function qrColors() {
  try {
    const css = getComputedStyle(document.body);
    const accent = css.getPropertyValue('--neon').trim();
    const bg = css.getPropertyValue('--bg').trim();
    const hex = /^#[0-9a-f]{6}$/i;
    if (!hex.test(accent) || !hex.test(bg)) return QR_FALLBACK;
    const light = lum(accent) > 0.45 ? accent : '#ffffff'; // theme-fest: QR braucht hellen Grund
    const dark = ratio(light, bg) >= 7 ? bg : '#000000'; // theme-fest: QR braucht dunkle Module
    return [dark, light];
  } catch (_) { return QR_FALLBACK; }
}
const QR_QUIET = 4;

export function neonQrSvg(value) {
  const [QR_DARK, QR_LIGHT] = qrColors();
  const qr = qrcode(0, 'Q');
  qr.addData(value);
  qr.make();
  const count = qr.getModuleCount();
  const size = count + QR_QUIET * 2;
  const finders = [[0, 0], [0, count - 7], [count - 7, 0]];
  const inFinder = (row, col) => finders.some(([r, c]) => row >= r && row < r + 7 && col >= c && col < c + 7);
  let path = '';
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (!qr.isDark(row, col) || inFinder(row, col)) continue;
      // runs of dark modules in a row become one rectangle (no seams between modules)
      let end = col;
      while (end + 1 < count && qr.isDark(row, end + 1) && !inFinder(row, end + 1)) end += 1;
      path += `M${col + QR_QUIET} ${row + QR_QUIET}h${end - col + 1}v1h-${end - col + 1}z`;
      col = end;
    }
  }
  const finder = ([r, c]) => {
    const x = c + QR_QUIET;
    const y = r + QR_QUIET;
    // outer ring 7×7 with a cut top right corner, light ring, 3×3 centre
    const outer = `M${x} ${y}h6l1 1v6h-7z`;
    const hole = `M${x + 1} ${y + 1}v5h5v-5z`;
    return `<path d="${outer}${hole}" fill="${QR_DARK}" fill-rule="evenodd"/><rect x="${x + 2}" y="${y + 2}" width="3" height="3" fill="${QR_DARK}"/>`;
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" role="img" aria-label="QR code">`
    + `<rect width="${size}" height="${size}" fill="${QR_LIGHT}"/>`
    + `<path d="${path}" fill="${QR_DARK}"/>`
    + finders.map(finder).join('')
    + '</svg>';
}

function QrCode({ value }) {
  const svg = useMemo(() => {
    try { return neonQrSvg(value); } catch (_) { return ''; }
  }, [value]);
  if (!svg) return null;
  // eslint-disable-next-line react/no-danger
  return <div className="mfa-qr mfa-qr-neon" aria-label="QR code" dangerouslySetInnerHTML={{ __html: svg }} />;
}

export default function MfaSettingsPanel({ language = 'en', onEnabled, forced = false }) {
  const text = COPY[language] || COPY.en;
  const [status, setStatus] = useState(null);
  const [setup, setSetup] = useState(null);
  const [codes, setCodes] = useState(null);
  const [mode, setMode] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [copied, setCopied] = useState('');

  const load = async () => {
    try { setStatus((await authApi.mfaStatus()).data); }
    catch (err) { setError(getErrorMessage(err, text.loadFailed)); }
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const run = async (task) => {
    setBusy(true); setError(''); setSuccess('');
    try { await task(); } catch (err) { setError(getErrorMessage(err, text.failed)); } finally { setBusy(false); }
  };
  const copy = async (value, key) => {
    try { await copyTextToClipboard(value); setCopied(key); window.setTimeout(() => setCopied(''), 1500); } catch (_) { /* unavailable */ }
  };
  const download = () => {
    const blob = new Blob([`${text.codesTitle}\n\n${(codes || []).join('\n')}\n`], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = 'recovery-codes.txt'; link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const startSetup = () => run(async () => { setSetup((await authApi.mfaSetup()).data); setCode(''); });
  const enable = (event) => { event?.preventDefault(); return run(async () => {
    const response = await authApi.mfaEnable(code.replace(/\s+/g, ''));
    setCodes(response.data?.recoveryCodes || []);
    setSetup(null); setCode('');
    setSuccess(text.enabled);
    await load();
  }); };
  const newCodes = (event) => { event?.preventDefault(); return run(async () => {
    const response = await authApi.mfaRecoveryCodes(code.trim());
    setCodes(response.data?.recoveryCodes || []); setMode(''); setCode('');
    await load();
  }); };
  const disable = (event) => { event?.preventDefault(); return run(async () => {
    await authApi.mfaDisable(password, code.trim());
    setMode(''); setCode(''); setPassword('');
    setSuccess(text.disabled);
    await load();
  }); };

  const badge = status ? (
    <span className={`status-badge ${status.enabled ? 'success' : (status.required ? 'warning' : 'neutral')}`}>
      {status.enabled ? text.on : text.off}{status.required ? ` · ${text.required}` : ''}
    </span>
  ) : null;

  let body = null;
  let footer = null;
  if (codes) {
    body = (
      <div className="mfa-codes">
        <strong>{text.codesTitle}</strong>
        <p className="settings-v8-hint">{text.codesHint}</p>
        <ul className="mfa-code-list">{codes.map((item) => <li key={item}><code>{item}</code></li>)}</ul>
      </div>
    );
    footer = (
      <>
        <button type="button" className="btn-secondary" onClick={() => copy(codes.join('\n'), 'codes')}>{copied === 'codes' ? text.copied : text.copyCodes}</button>
        <button type="button" className="btn-secondary" onClick={download}>{text.downloadCodes}</button>
        <button type="button" className="btn-primary" onClick={() => { setCodes(null); onEnabled?.(); }}>{text.done}</button>
      </>
    );
  } else if (setup) {
    body = (
      // 1.4.143: three clear steps next to the QR code instead of a form block.
      <div className="mfa-setup mfa-setup-steps">
        <div className="mfa-setup-qr"><QrCode value={setup.otpauthUrl} /></div>
        <ol className="mfa-steps">
          <li>
            <span className="mfa-step-no">1</span>
            <div className="mfa-step-text"><strong>{text.step1}</strong><small>{text.step1Hint}</small></div>
          </li>
          <li>
            <span className="mfa-step-no">2</span>
            <div className="mfa-step-text">
              <strong>{text.step2}</strong><small>{text.step2Hint}</small>
              <div className="mfa-secret-row">
                <code aria-label={text.key}>{setup.secret.match(/.{1,4}/g).map((part, index) => <span key={index}>{part}</span>)}</code>
                <button type="button" className={`mfa-copy ${copied === 'secret' ? 'is-done' : ''}`} onClick={() => copy(setup.secret, 'secret')} title={text.copy} aria-label={text.copy}>
                  {copied === 'secret' ? <CheckIcon size={15} /> : <CopyIcon size={15} />}<span>{copied === 'secret' ? text.copied : text.copy}</span>
                </button>
              </div>
            </div>
          </li>
          <li>
            <span className="mfa-step-no">3</span>
            <div className="mfa-step-text">
              <strong>{text.step3}</strong><small>{text.step3Hint}</small>
              <input className="mfa-code-input" aria-label={text.code} value={code} onChange={(event) => setCode(event.target.value.replace(/[^0-9 ]/g, ''))} inputMode="numeric" autoComplete="one-time-code" maxLength={7} placeholder="000000" autoFocus />
            </div>
          </li>
        </ol>
      </div>
    );
    footer = (
      <>
        {forced ? null : <button type="button" className="btn-secondary" onClick={() => setSetup(null)} disabled={busy}>{text.cancel}</button>}
        <button type="submit" className="btn-primary" disabled={busy || code.replace(/\s+/g, '').length !== 6}>{text.enable}</button>
      </>
    );
  } else if (status?.enabled && mode) {
    body = (
      <div className="settings-v8-fields cols-2">
        {mode === 'disable' ? <SettingsField label={text.password}><input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" /></SettingsField> : null}
        <SettingsField label={text.codeOrRecovery}><input value={code} onChange={(event) => setCode(event.target.value)} autoComplete="one-time-code" maxLength={11} autoFocus /></SettingsField>
      </div>
    );
    footer = (
      <>
        <button type="button" className="btn-secondary" onClick={() => { setMode(''); setCode(''); setPassword(''); }} disabled={busy}>{text.cancel}</button>
        <button type="submit" className={mode === 'disable' ? 'btn-danger' : 'btn-primary'} disabled={busy || !code.trim() || (mode === 'disable' && !password)}>{mode === 'disable' ? text.confirmDisable : text.confirmNewCodes}</button>
      </>
    );
  } else if (status) {
    body = (
      <div className="mfa-status-row">
        {badge}
        {status.enabled ? <span className="settings-v8-hint">{text.left(status.recoveryCodesLeft)}</span> : null}
      </div>
    );
    footer = status.enabled ? (
      <>
        <button type="button" className="btn-secondary" onClick={() => { setMode('codes'); setCode(''); }}>{text.newCodes}</button>
        {status.required ? null : <button type="button" className="btn-danger" onClick={() => { setMode('disable'); setCode(''); }}>{text.disable}</button>}
      </>
    ) : <button type="button" className="btn-primary" onClick={startSetup} disabled={busy}>{text.setup}</button>;
  }

  const onSubmit = setup ? enable : (mode === 'disable' ? disable : (mode === 'codes' ? newCodes : undefined));
  return (
    <SettingsSection id="account-mfa-settings" icon={LockIcon} title={text.title} description={text.intro} onSubmit={onSubmit} footer={footer}>
      {body}
      <SettingsMessage tone="danger">{error}</SettingsMessage>
      <SettingsMessage tone="success">{success}</SettingsMessage>
    </SettingsSection>
  );
}
