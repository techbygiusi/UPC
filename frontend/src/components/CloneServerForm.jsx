import React, { useMemo, useState } from 'react';
import { CopyIcon } from './Icons';
import { InlineNotice } from './UiBits';
import { getErrorMessage, translateMessage, userApi } from '../services/api';
import { rangeStyle, snapWeighted } from './CreateMachineModal';

/**
 * 1.5.27: "Server klonen" – a full copy of an own container (content, SSH keys, credentials)
 * with a new name, VMID and IP. variant="mac" for the desktop Server app (pane),
 * variant="classic" inside the classic Modal. Progress is shown by the existing provisioning views.
 */

const GB = 1024 ** 3;
const HOST_RE = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

// web-01 -> web-02, db -> db-2; skips names that already exist.
export function suggestCloneName(name, taken = []) {
  const used = new Set(taken.map((item) => String(item || '').toLowerCase()));
  const base = String(name || 'server').toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+|-+$/g, '') || 'server';
  const match = base.match(/^(.*?)(\d+)$/);
  for (let step = 1; step < 200; step += 1) {
    let candidate;
    if (match) {
      const number = String(Number(match[2]) + step).padStart(match[2].length, '0');
      candidate = `${match[1]}${number}`;
    } else {
      candidate = `${base}-${step + 1}`;
    }
    candidate = candidate.slice(0, 63).replace(/-+$/, '');
    if (!used.has(candidate) && HOST_RE.test(candidate)) return candidate;
  }
  return `${base.slice(0, 55)}-copy`;
}

export const CLONE_TEXT = {
  de: {
    title: 'Server klonen', button: 'Klonen', intro: (name) => `Erstellt eine vollständige Kopie von ${name}: gleicher Inhalt, gleiche SSH-Keys und Zugangsdaten, aber eigener Name, eigene ID und eigene IP.`,
    hostname: 'Name der Kopie', cores: 'CPU-Kerne', ram: 'RAM', disk: 'Festplatte', diskHint: (gb) => `Mindestens ${gb} GB wie das Original.`,
    password: 'Neues Root-Passwort', passwordHint: 'Leer lassen: gleiches Passwort wie das Original',
    running: 'Der Server läuft. Er wird über einen kurzen Snapshot kopiert und läuft dabei weiter.',
    publicNote: 'Public Access, Aufgaben, Backups und Freigaben werden nicht mitkopiert.',
    cancel: 'Abbrechen', start: 'Kopie erstellen', failed: 'Der Server konnte nicht geklont werden.',
    badName: 'Name: nur Kleinbuchstaben, Zahlen und Bindestriche.', shortPassword: 'Das Root-Passwort muss mindestens 8 Zeichen lang sein.',
    resources: 'Ressourcen', access: 'Zugang', general: 'Allgemein'
  },
  en: {
    title: 'Clone server', button: 'Clone', intro: (name) => `Creates a complete copy of ${name}: same content, same SSH keys and credentials, but its own name, ID and IP.`,
    hostname: 'Name of the copy', cores: 'CPU cores', ram: 'RAM', disk: 'Disk', diskHint: (gb) => `At least ${gb} GB like the original.`,
    password: 'New root password', passwordHint: 'Leave empty: same password as the original',
    running: 'The server is running. It is copied from a short snapshot and keeps running.',
    publicNote: 'Public access, tasks, backups and sharing are not copied.',
    cancel: 'Cancel', start: 'Create copy', failed: 'The server could not be cloned.',
    badName: 'Name: lowercase letters, numbers and hyphens only.', shortPassword: 'The root password must be at least 8 characters long.',
    resources: 'Resources', access: 'Access', general: 'General'
  }
};

export default function CloneServerForm({ resource, resources = [], language = 'en', variant = 'classic', onCancel, onStarted }) {
  const de = language === 'de';
  const t = CLONE_TEXT[de ? 'de' : 'en'];
  const limits = resource?.selfServiceLimits || { maxCores: 2, maxMemoryMb: 2048, maxDiskGb: 20 };
  const coresNow = Math.max(Number(resource?.maxcpu) || 1, 1);
  const memNowGb = Math.max(Math.round(Number(resource?.maxmem || 0) / GB), 1);
  const diskMin = Math.max(Math.ceil(Number(resource?.maxdisk || 0) / GB), 1);
  const maxCores = Math.max(Number(limits.maxCores) || 1, 1);
  const memMaxGb = Math.max(Math.floor(Number(limits.maxMemoryMb || 1024) / 1024), 1);
  const diskMax = Math.max(Math.min(Number(limits.maxDiskGb) || diskMin, 128), diskMin);
  const initialName = useMemo(() => suggestCloneName(resource?.name, resources.map((item) => item.name)), [resource?.name, resources]);
  const [form, setForm] = useState({
    hostname: initialName,
    cores: Math.min(coresNow, maxCores),
    memoryGb: Math.min(memNowGb, memMaxGb),
    diskGb: diskMin,
    rootPassword: ''
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (field, value) => { setForm((prev) => ({ ...prev, [field]: value })); setError(''); };
  const running = String(resource?.status || '') === 'running';

  const submit = async (event) => {
    event.preventDefault();
    if (!HOST_RE.test(form.hostname)) { setError(t.badName); return; }
    if (form.rootPassword && form.rootPassword.length < 8) { setError(t.shortPassword); return; }
    setBusy(true);
    setError('');
    try {
      const response = await userApi.cloneResource(resource.id, { hostname: form.hostname, cores: form.cores, memoryMb: form.memoryGb * 1024, diskGb: form.diskGb, rootPassword: form.rootPassword });
      onStarted?.(response.data?.job);
    } catch (err) {
      setError(getErrorMessage(err, t.failed));
    } finally {
      setBusy(false);
    }
  };

  const coresInput = <input className="resource-range" type="range" min="1" max={maxCores} value={form.cores} style={rangeStyle(form.cores, 1, maxCores)} onChange={(e) => set('cores', Number(e.target.value))} disabled={maxCores <= 1} />;
  const memInput = <input className="resource-range" type="range" min="1" max={memMaxGb} step="1" value={form.memoryGb} style={rangeStyle(form.memoryGb, 1, memMaxGb)} onChange={(e) => set('memoryGb', Number(e.target.value))} disabled={memMaxGb <= 1} />;
  const diskInput = diskMax > diskMin
    ? <input className="resource-range" type="range" min={diskMin} max={diskMax} step="1" value={form.diskGb} style={rangeStyle(form.diskGb, diskMin, diskMax)} onChange={(e) => set('diskGb', snapWeighted(e.target.value, { min: diskMin, max: diskMax, minorStep: 2, majorStep: 8 }))} />
    : null;

  if (variant === 'mac') {
    return (
      <form className="mac-form" onSubmit={submit}>
        <div className="mac-form-scroll">
          <header className="mac-form-head">
            <span className="mac-form-icon"><CopyIcon size={22} /></span>
            <div>
              <h1>{t.title}</h1>
              <p>{t.intro(resource?.name || '')}</p>
            </div>
          </header>
          <h2 className="mac-section-title">{t.general}</h2>
          <div className="mac-list mac-form-list">
            <div>
              <dt>{t.hostname}</dt>
              <dd><input className="mac-input" value={form.hostname} onChange={(e) => set('hostname', e.target.value.toLowerCase())} autoComplete="off" /></dd>
            </div>
          </div>
          <h2 className="mac-section-title">{t.resources}</h2>
          <div className="mac-list mac-form-list">
            <div className="mac-slider-row"><dt>{t.cores}</dt><dd>{coresInput}<b>{form.cores}</b></dd></div>
            <div className="mac-slider-row"><dt>{t.ram}</dt><dd>{memInput}<b>{form.memoryGb} GB</b></dd></div>
            <div className="mac-slider-row"><dt>{t.disk}<small>{t.diskHint(diskMin)}</small></dt><dd>{diskInput || <span className="mac-note-inline">{de ? 'fest' : 'fixed'}</span>}<b>{form.diskGb} GB</b></dd></div>
          </div>
          <h2 className="mac-section-title">{t.access}</h2>
          <div className="mac-list mac-form-list">
            <div>
              <dt>{t.password}</dt>
              <dd><input className="mac-input" type="password" value={form.rootPassword} onChange={(e) => set('rootPassword', e.target.value)} placeholder={t.passwordHint} autoComplete="new-password" /></dd>
            </div>
          </div>
          {running ? <p className="mac-note">{t.running}</p> : null}
          <p className="mac-note">{t.publicNote}</p>
        </div>
        <footer className="mac-form-foot">
          <div className="mac-form-foot-msg">{error ? <InlineNotice tone="danger" persistent>{translateMessage(error)}</InlineNotice> : null}</div>
          <button type="button" className="btn-secondary" onClick={onCancel}>{t.cancel}</button>
          <button type="submit" className="btn-primary" disabled={busy}>{busy ? '…' : t.start}</button>
        </footer>
      </form>
    );
  }

  return (
    <form className="form-stack create-machine-form clone-server-form" onSubmit={submit}>
      <p className="hint-text clone-server-intro">{t.intro(resource?.name || '')}</p>
      {error ? <InlineNotice tone="danger" persistent>{translateMessage(error)}</InlineNotice> : null}
      <label className="form-group"><span>{t.hostname}</span><input value={form.hostname} onChange={(e) => set('hostname', e.target.value.toLowerCase())} autoComplete="off" /></label>
      <div className="slider-grid">
        <label className="form-group"><span>{t.cores} · {form.cores}</span>{coresInput}</label>
        <label className="form-group"><span>{t.ram} · {form.memoryGb} GB</span>{memInput}</label>
        <label className="form-group"><span>{t.disk} · {form.diskGb} GB</span>{diskInput}<small className="hint-text">{t.diskHint(diskMin)}</small></label>
      </div>
      <label className="form-group"><span>{t.password}</span><input type="password" value={form.rootPassword} onChange={(e) => set('rootPassword', e.target.value)} placeholder={t.passwordHint} autoComplete="new-password" /></label>
      {running ? <small className="hint-text">{t.running}</small> : null}
      <small className="hint-text">{t.publicNote}</small>
      <div className="form-actions">
        <button type="button" className="btn-secondary" onClick={onCancel}>{t.cancel}</button>
        <button type="submit" className="btn-primary" disabled={busy}>{busy ? '…' : t.start}</button>
      </div>
    </form>
  );
}
