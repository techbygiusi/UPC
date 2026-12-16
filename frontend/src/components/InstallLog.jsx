import React from 'react';
import { InlineNotice } from './UiBits';
import NetworkSetupPanel from './NetworkSetupPanel';
import { CREATE_TEXT } from './CreateMachineModal';
import { translateMessage } from '../services/api';
import { openPortalTab } from '../services/portalContext';

/**
 * 1.4.112: the complete installation (provisioning) log of a created machine.
 * Used in the Logs app (pinned first entry) and in the Server app ("Installation" tab).
 */

export function parseDate(value) {
  if (!value) return null;
  if (typeof value === 'number') { const fromNumber = new Date(value); return Number.isNaN(fromNumber.getTime()) ? null : fromNumber; }
  const raw = String(value);
  const date = new Date(raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatStamp(value, language = 'en', withDate = true) {
  const date = parseDate(value);
  if (!date) return '';
  const locale = language === 'de' ? 'de-DE' : 'en-GB';
  const time = date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  return withDate ? `${date.toLocaleDateString(locale, { day: '2-digit', month: '2-digit', year: 'numeric' })} ${time}` : time;
}

function duration(job) {
  const start = parseDate(job?.startedAt || job?.createdAt);
  const end = parseDate(job?.finishedAt);
  if (!start || !end) return '';
  const seconds = Math.max(0, Math.round((end - start) / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes} min ${seconds % 60} s`;
}

export function installState(job) {
  if (!job) return 'running';
  return job.status === 'success' ? 'done' : job.status === 'failed' ? 'failed' : 'running';
}

export function installStateLabel(job, de) {
  const state = installState(job);
  if (state === 'done') return de ? 'Erfolgreich' : 'Succeeded';
  if (state === 'failed') return de ? 'Fehlgeschlagen' : 'Failed';
  return de ? 'Läuft' : 'Running';
}

/** Plain text version (copy / download). */
export function installLogText(job, language = 'en') {
  const de = language === 'de';
  const head = [
    `${de ? 'Installationslog' : 'Installation log'}: ${job?.hostname || ''}`,
    job?.clusterName ? `Cluster: ${job.clusterName}` : '',
    job?.templateName ? `${de ? 'Vorlage' : 'Template'}: ${job.templateName}` : '',
    job?.vmid ? `ID: ${job.vmid}` : '',
    job?.ip ? `IP: ${job.ip}` : '',
    `Status: ${installStateLabel(job, de)}`,
    job?.error ? `${de ? 'Fehler' : 'Error'}: ${translateMessage(job.error)}` : ''
  ].filter(Boolean);
  const lines = (job?.events || []).map((event) => `[${formatStamp(event.createdAt, language)}] ${de ? event.messageDe : event.messageEn}`);
  return `${head.join('\n')}\n\n${lines.join('\n')}\n`;
}

export function InstallLogView({ job, language = 'en' }) {
  const de = language === 'de';
  if (!job) return null;
  const events = job.events || [];
  const t = CREATE_TEXT[de ? 'de' : 'en'];
  const isVmJob = job.sourceType === 'iso';
  const resources = [
    job.cores ? `${job.cores} ${de ? 'Kerne' : 'cores'}` : '',
    job.memoryMb ? `${Math.round(job.memoryMb / 1024 * 10) / 10} GB RAM` : '',
    job.diskGb ? `${job.diskGb} GB ${de ? 'Speicher' : 'disk'}` : ''
  ].filter(Boolean).join(', ');
  const rows = [
    ['Cluster', job.clusterName],
    [de ? 'Vorlage' : 'Template', job.templateName],
    ['ID', job.vmid],
    [de ? 'IP-Adresse' : 'IP address', job.ip],
    [de ? 'Ressourcen' : 'Resources', resources],
    [de ? 'Gestartet' : 'Started', formatStamp(job.startedAt || job.createdAt, language)],
    [de ? 'Beendet' : 'Finished', formatStamp(job.finishedAt, language)],
    [de ? 'Dauer' : 'Duration', duration(job)]
  ].filter(([, value]) => value !== undefined && value !== null && String(value) !== '');

  return (
    <>
      {job.status === 'failed' ? <InlineNotice tone="danger" persistent>{de ? 'Die Bereitstellung ist fehlgeschlagen.' : 'Provisioning failed.'}{job.error ? ` ${translateMessage(job.error)}` : ''}</InlineNotice> : null}
      {/* 1.4.114: same guidance as right after the creation (console, static IP, nmcli …) */}
      {job.status === 'success' ? <p className="mac-note mac-install-note">{isVmJob ? t.vmDone : t.done}</p> : null}
      {isVmJob && job.status === 'success' && job.resourceId ? <NetworkSetupPanel resourceId={job.resourceId} compact /> : null}
      {isVmJob && job.status === 'success' && job.resourceId ? <div className="mac-inline-actions"><button type="button" className="btn-secondary" onClick={() => openPortalTab(`/console/${job.resourceId}?start=1`)}>{t.openConsole}</button></div> : null}
      {rows.length ? (<h2 className="mac-section-title">{de ? 'Details' : 'Details'}</h2>) : null}
      {rows.length ? (
        <dl className="mac-list">
          {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
      ) : null}
      <h2 className="mac-section-title">{de ? `Ablauf (${events.length} Schritte)` : `Steps (${events.length})`}</h2>
      <div className="mac-list mac-events mac-events-full">
        {events.length ? events.map((event) => (
          <div key={event.id} className={`mac-event ${event.level || ''}`}>
            <i aria-hidden="true" />
            <span>{de ? event.messageDe : event.messageEn}</span>
            <small>{formatStamp(event.createdAt, language, false)}</small>
          </div>
        )) : <div className="mac-event"><i aria-hidden="true" /><span>{de ? 'Keine Einträge vorhanden.' : 'No entries.'}</span></div>}
      </div>
    </>
  );
}
