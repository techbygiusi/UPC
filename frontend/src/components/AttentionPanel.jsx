import React, { useCallback, useEffect, useState } from 'react';
import { adminApi } from '../services/api';
import { SectionCard } from './UiBits';
import { formatWhen, useDashboardTiles } from './dashboard/DashboardTiles';

/**
 * 1.5.153: first card of the administrator overview. It lists what needs a decision (unreachable clusters, failed or
 * missing backups, restarts, stopped servers, Tik updates), each with the button that leads to the place to fix it.
 * Nothing open: one line says so. Sources that do not answer simply give no line; the card never blocks the page.
 */
const TYPES = ['attention', 'backups', 'updates'];

const isRunning = (item) => String(item.status || '').toLowerCase().includes('run');
function nameList(names, de, max = 4) {
  const shown = names.slice(0, max).join(', ');
  const rest = names.length - max;
  if (rest <= 0) return shown;
  return de ? `${shown} und ${rest} weitere` : `${shown} and ${rest} more`;
}

export default function AttentionPanel({ language = 'en', personal = false, backupCenter = true, resources = [], clusterStats = [], nodeCount = 0, publicationCount = 0, onOpen, onOpenUserPage, onOpenTiks }) {
  const de = language === 'de';
  const { tiles, loaded } = useDashboardTiles('admin', TYPES);
  const [tiks, setTiks] = useState(null);
  const loadTiks = useCallback(async () => {
    try { setTiks((await adminApi.getTiksUpdates()).data || null); } catch (_) { /* no line then */ }
  }, []);
  useEffect(() => {
    loadTiks();
    const timer = setInterval(loadTiks, 60000);
    return () => clearInterval(timer);
  }, [loadTiks]);

  // "Only for me": backups and updates are pages of the user view, "Share with friends": pages of the administration
  const openBackups = () => (personal ? onOpenUserPage?.('backups') : onOpen?.('pbs'));
  const openUpdates = () => (personal ? onOpenUserPage?.('updates') : onOpen?.('updates'));

  const rows = [];
  const offline = clusterStats.filter((item) => item.error).map((item) => item.name);
  if (offline.length) rows.push({ key: 'clusters', tone: 'danger',
    title: de ? (offline.length === 1 ? 'Cluster nicht erreichbar' : `${offline.length} Cluster nicht erreichbar`) : (offline.length === 1 ? 'Cluster unreachable' : `${offline.length} clusters unreachable`),
    text: nameList(offline, de), button: de ? 'Cluster öffnen' : 'Open clusters', onClick: () => onOpen?.('clusters') });

  const runs = tiles['backups:0'];
  if (backupCenter && runs?.failed > 0) rows.push({ key: 'backup-failed', tone: 'danger',
    title: de ? `${runs.failed} ${runs.failed === 1 ? 'Backup' : 'Backups'} in den letzten 24 Stunden fehlgeschlagen` : `${runs.failed} ${runs.failed === 1 ? 'backup' : 'backups'} failed in the last 24 hours`,
    text: runs.failures?.[0] ? `${runs.failures[0].node}, ${formatWhen(runs.failures[0].start, de)}: ${runs.failures[0].status}` : '',
    button: de ? 'Backups öffnen' : 'Open backups', onClick: openBackups });

  const missing = tiles['attention:0']?.backups || [];
  if (backupCenter && missing.length) rows.push({ key: 'backup-missing', tone: 'warning',
    title: de ? `${missing.length} Server ohne Backup der letzten 7 Tage` : `${missing.length} server${missing.length === 1 ? '' : 's'} without a backup in the last 7 days`,
    text: nameList(missing.map((item) => item.name), de), button: de ? 'Backups öffnen' : 'Open backups', onClick: openBackups });

  const updates = tiles['updates:0'];
  const restartNodes = (updates?.nodes || []).filter((node) => node.reboot).map((node) => node.name);
  const restartGuests = personal ? Number(updates?.guests?.reboot || 0) : 0; // the admin patches only nodes in "Share with friends"
  if (restartNodes.length || restartGuests) rows.push({ key: 'restart', tone: 'warning',
    title: de ? `${restartNodes.length + restartGuests} ${restartNodes.length + restartGuests === 1 ? 'System braucht' : 'Systeme brauchen'} einen Neustart` : `${restartNodes.length + restartGuests} system${restartNodes.length + restartGuests === 1 ? ' needs' : 's need'} a restart`,
    text: [nameList(restartNodes, de), restartGuests ? (de ? `${restartGuests} Server` : `${restartGuests} server${restartGuests === 1 ? '' : 's'}`) : ''].filter(Boolean).join(', '),
    button: de ? 'Updates öffnen' : 'Open updates', onClick: openUpdates });

  const stopped = resources.filter((item) => !isRunning(item)).map((item) => item.name).filter(Boolean);
  if (stopped.length) rows.push({ key: 'stopped', tone: 'warning',
    title: de ? `${stopped.length} Server ${stopped.length === 1 ? 'läuft' : 'laufen'} nicht` : `${stopped.length} server${stopped.length === 1 ? ' is' : 's are'} not running`,
    text: nameList(stopped, de), button: de ? 'Server öffnen' : 'Open servers', onClick: () => onOpen?.('services') });

  const tikClusters = Array.isArray(tiks?.clusters) ? tiks.clusters : [];
  if (Number(tiks?.total || 0) && tikClusters.length) rows.push({ key: 'tiks', tone: 'warning',
    title: de ? `${tiks.total === 1 ? 'Ein Tik-Update ist' : `${tiks.total} Tik-Updates sind`} verfügbar` : `${tiks.total === 1 ? 'A Tik update is' : `${tiks.total} Tik updates are`} available`,
    text: `${tikClusters.flatMap((cluster) => cluster.nodes).join(', ')} (Tik ${tiks.latest})`, button: de ? 'Tik-Updates öffnen' : 'Open Tik updates', onClick: () => onOpenTiks?.(tikClusters[0].id) });

  const running = resources.filter(isRunning).length;
  const online = clusterStats.filter((item) => !item.error).length;
  const facts = [
    de ? `${running} von ${resources.length} Servern und Apps laufen` : `${running} of ${resources.length} servers and apps running`,
    de ? `${online} von ${clusterStats.length} Clustern erreichbar` : `${online} of ${clusterStats.length} clusters reachable`,
    `${nodeCount} ${de ? (nodeCount === 1 ? 'Node' : 'Nodes') : (nodeCount === 1 ? 'node' : 'nodes')}`,
    de ? `${publicationCount} öffentliche ${publicationCount === 1 ? 'Adresse' : 'Adressen'}` : `${publicationCount} public ${publicationCount === 1 ? 'address' : 'addresses'}`
  ].join(' · ');

  return (
    <SectionCard title={de ? 'Braucht Aufmerksamkeit' : 'Needs attention'} subtitle={facts} className="attention-card">
      {rows.length ? (
        <ul className="attention-list">
          {rows.map((row) => (
            <li key={row.key}>
              <i className={`dt-dot is-${row.tone}`} aria-hidden="true" />
              <div><strong>{row.title}</strong>{row.text ? <span>{row.text}</span> : null}</div>
              <button type="button" className="btn-secondary" onClick={row.onClick}>{row.button}</button>
            </li>
          ))}
        </ul>
      ) : <p className="attention-empty"><i className="dt-dot" aria-hidden="true" />{loaded ? (de ? 'Alles in Ordnung, gerade ist nichts zu tun.' : 'All good, nothing to do right now.') : (de ? 'Wird geprüft…' : 'Checking…')}</p>}
    </SectionCard>
  );
}
