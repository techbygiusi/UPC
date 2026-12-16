import React, { useEffect, useMemo, useState } from 'react';
import { userApi, getErrorMessage } from '../services/api';
import { InlineNotice, DetailPanel } from './UiBits';

const GB = 1024 ** 3;

function currentValues(resource) {
  return {
    cores: Math.max(Math.round(Number(resource?.maxcpu || 1)), 1),
    memoryGb: Math.max(Math.ceil(Number(resource?.maxmem || 0) / GB), 1),
    diskGb: Math.max(Math.ceil(Number(resource?.maxdisk || 0) / GB), 1)
  };
}

export default function ResourceResize({ resource, language = 'en', onResourceUpdate, mac = false }) {
  const de = language === 'de';
  const limits = resource?.selfServiceLimits || {};
  const current = useMemo(() => currentValues(resource), [resource]);
  const [form, setForm] = useState(current);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    setForm(current);
    setError('');
    setNotice('');
  }, [current.cores, current.memoryGb, current.diskGb, resource?.id]);

  const configuredMaxMemoryMb = Math.max(Number(limits.maxMemoryMb || current.memoryGb * 1024), 1024);
  const configuredMaxMemoryGb = Math.max(Math.floor(configuredMaxMemoryMb / 1024), 1);
  const maxCores = Math.max(Number(limits.maxCores || current.cores), current.cores);
  const maxMemoryGb = Math.max(configuredMaxMemoryGb, current.memoryGb);
  const maxDiskGb = Math.max(Number(limits.maxDiskGb || current.diskGb), current.diskGb);
  const configuredMaxCores = Number(limits.maxCores || current.cores);
  const configuredMaxDiskGb = Number(limits.maxDiskGb || current.diskGb);
  const changed = Number(form.cores) !== current.cores || Number(form.memoryGb) !== current.memoryGb || Number(form.diskGb) !== current.diskGb;

  const save = async (event) => {
    event.preventDefault();
    if (!changed || busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await userApi.resizeResource(resource.id, {
        cores: Number(form.cores),
        memoryMb: Number(form.memoryGb) * 1024,
        diskGb: Number(form.diskGb)
      });
      const response = await userApi.getResourceDetails(resource.id);
      if (response.data?.resource) onResourceUpdate?.(response.data.resource);
      setNotice(de ? 'Ressourcen wurden erweitert.' : 'Resource allocation was expanded.');
    } catch (err) {
      setError(getErrorMessage(err, de ? 'Ressourcen konnten nicht angepasst werden.' : 'Resources could not be resized.'));
    } finally {
      setBusy(false);
    }
  };

  if (mac) {
    const row = (key, label, currentValue, maxValue, unit) => (
      <div>
        <dt>{label}<small>{de ? `Aktuell ${currentValue} ${unit} · Maximum ${maxValue} ${unit}` : `Current ${currentValue} ${unit} · maximum ${maxValue} ${unit}`}</small></dt>
        <dd><input className="mac-input" inputMode="numeric" value={form[key]} onChange={(event) => setForm((value) => ({ ...value, [key]: event.target.value.replace(/[^0-9]/g, '') }))} aria-label={label} /></dd>
      </div>
    );
    const tooLow = Number(form.cores) < current.cores || Number(form.memoryGb) < current.memoryGb || Number(form.diskGb) < current.diskGb;
    const tooHigh = Number(form.cores) > maxCores || Number(form.memoryGb) > maxMemoryGb || Number(form.diskGb) > maxDiskGb;
    return (
      <form className="mac-access" onSubmit={save}>
        {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
        {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
        <h2 className="mac-section-title">{de ? 'Ressourcen erweitern' : 'Expand resources'}</h2>
        <p className="mac-note">{de ? 'CPU, RAM und Speicher lassen sich nur erhöhen. Die Maximalwerte kommen aus den Self-Service-Einstellungen des Clusters.' : 'CPU, memory and storage can only be increased. The maximum values come from the cluster’s self-service settings.'}</p>
        <dl className="mac-list mac-form-list">
          {row('cores', de ? 'CPU (Kerne)' : 'CPU (cores)', current.cores, configuredMaxCores, de ? 'Kerne' : 'cores')}
          {row('memoryGb', 'RAM (GB)', current.memoryGb, configuredMaxMemoryGb, 'GB')}
          {row('diskGb', de ? 'Speicher (GB)' : 'Storage (GB)', current.diskGb, configuredMaxDiskGb, 'GB')}
        </dl>
        {tooLow ? <p className="mac-note mac-field-error">{de ? 'Werte können nur erhöht werden.' : 'Values can only be increased.'}</p> : null}
        {tooHigh ? <p className="mac-note mac-field-error">{de ? 'Ein Wert liegt über dem Maximum.' : 'A value is above the maximum.'}</p> : null}
        <div className="mac-actions-right">
          {changed ? <button type="button" className="btn-secondary" onClick={() => setForm(current)} disabled={busy}>{de ? 'Verwerfen' : 'Discard'}</button> : null}
          <button type="submit" className="btn-primary" disabled={!changed || busy || tooLow || tooHigh}>{busy ? (de ? 'Wird erweitert…' : 'Expanding…') : (de ? 'Ressourcen übernehmen' : 'Apply resources')}</button>
        </div>
      </form>
    );
  }

  return (
    <DetailPanel
      title={de ? 'Ressourcen erweitern' : 'Expand resources'}
      hint={de
        ? 'CPU, RAM und Speicher können nachträglich nur erhöht werden. Die Maximalwerte entsprechen den Self-Service-Einstellungen dieses Clusters.'
        : 'CPU, memory and storage can only be increased. Maximum values come from this cluster’s Self-service settings.'}
    >
      {error ? <InlineNotice tone="danger">{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}
      <form className="svc-flat-form" onSubmit={save}>
        <div className="svc-flat-grid cols-3">
        <label>
          <span>CPU</span>
          <input type="number" min={current.cores} max={maxCores} step="1" value={form.cores} onChange={(event) => setForm((value) => ({ ...value, cores: event.target.value }))} />
          <small>{de ? `Aktuell ${current.cores} · Maximum ${configuredMaxCores} Cores` : `Current ${current.cores} · maximum ${configuredMaxCores} cores`}</small>
        </label>
        <label>
          <span>RAM (GB)</span>
          <input type="number" min={current.memoryGb} max={maxMemoryGb} step="1" value={form.memoryGb} onChange={(event) => setForm((value) => ({ ...value, memoryGb: event.target.value }))} />
          <small>{de ? `Aktuell ${current.memoryGb} GB · Maximum ${configuredMaxMemoryGb} GB` : `Current ${current.memoryGb} GB · maximum ${configuredMaxMemoryGb} GB`}</small>
        </label>
        <label>
          <span>{de ? 'Speicher (GB)' : 'Storage (GB)'}</span>
          <input type="number" min={current.diskGb} max={maxDiskGb} step="1" value={form.diskGb} onChange={(event) => setForm((value) => ({ ...value, diskGb: event.target.value }))} />
          <small>{de ? `Aktuell ${current.diskGb} GB · Maximum ${configuredMaxDiskGb} GB` : `Current ${current.diskGb} GB · maximum ${configuredMaxDiskGb} GB`}</small>
        </label>
        </div>
        <div className="svc-panel-actions">
          <button type="submit" className="btn-primary" disabled={!changed || busy}>{busy ? (de ? 'Wird erweitert…' : 'Expanding…') : (de ? 'Ressourcen übernehmen' : 'Apply resources')}</button>
        </div>
      </form>
    </DetailPanel>
  );
}
