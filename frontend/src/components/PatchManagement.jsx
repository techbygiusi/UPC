import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { adminApi, userApi, getErrorMessage, translateMessage } from '../services/api';
import { portalConfirm } from '../services/confirm';
import { ChevronDownIcon, ChevronRightIcon, RefreshIcon } from './Icons';
import { EmptyState, InlineNotice, SectionCard } from './UiBits';
import PageSkeleton from './PageSkeleton';
import LogOutput from './LogOutput';

/*
 * 1.5.96: patch management. Lists the pending package updates of the Proxmox nodes and the
 * Linux VMs and (1.5.113) LXC containers (checked once a day by the Portal), installs them on request and restarts when
 * a restart is required. Nodes restart one at a time per cluster.
 * 1.5.151: scope="user": the same page in the user view of "Share with friends" for the own VMs and
 * containers only (no nodes, no Backup Servers, no security settings). Nothing there
 * runs by itself: checks and installations start only from the user, a restart only on his click.
 * 1.5.152: "Install all" also in the user view, for the own servers the user may update.
 * 1.5.161: a Backup Server that runs as LXC or VM on a cluster is listed only under "Backup Servers" and
 * is checked and installed through that guest (row of kind lxc/vm with target.where); without a match as before.
 */

function formatWhen(value, de) {
  if (!value) return de ? 'noch nie' : 'never';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const minutes = Math.round((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return de ? 'gerade eben' : 'just now';
  if (minutes < 60) return de ? `vor ${minutes} Min.` : `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return de ? `vor ${hours} Std.` : `${hours} h ago`;
  return date.toLocaleString();
}

function stateInfo(target, de) {
  if (target.action === 'install') return { tone: 'info', label: de ? 'Wird installiert' : 'Installing' };
  if (target.action === 'rebooting' || target.action === 'reboot') return { tone: 'info', label: de ? 'Startet neu' : 'Restarting' };
  if (target.action === 'queued') return { tone: 'info', label: de ? 'Wartet' : 'Queued' }; // 1.5.146: Install all
  if (target.action === 'check') return { tone: 'info', label: de ? 'Wird geprüft' : 'Checking' };
  if (!target.online) return { tone: 'neutral', label: target.kind === 'node' ? 'Offline' : (de ? 'Gestoppt' : 'Stopped') };
  switch (target.state) {
    case 'updates': return { tone: 'warning', label: de ? `${target.updates.length} Update${target.updates.length === 1 ? '' : 's'}` : `${target.updates.length} update${target.updates.length === 1 ? '' : 's'}` };
    case 'current': return { tone: 'success', label: de ? 'Aktuell' : 'Up to date' };
    case 'error': return { tone: 'danger', label: de ? 'Fehler' : 'Error' };
    case 'unsupported': return { tone: 'neutral', label: de ? 'Nicht unterstützt' : 'Not supported' };
    case 'stopped': return { tone: 'neutral', label: de ? 'Gestoppt' : 'Stopped' };
    case 'forbidden': return { tone: 'warning', label: de ? 'Keine Berechtigung' : 'No permission' };
    case 'windows': return { tone: 'neutral', label: de ? 'Nicht geprüft' : 'Not checked' }; // 1.5.121: Windows VM from before 1.5.121
    default: return { tone: 'neutral', label: de ? 'Nicht geprüft' : 'Not checked' };
  }
}

// 1.5.100: CVSS score with its severity tone
const scoreTone = (score) => (score === null || score === undefined ? 'neutral' : score >= 9 ? 'danger' : score >= 7 ? 'warning' : 'info');
const scoreText = (score) => (score === null || score === undefined ? '?' : Number(score).toFixed(1));
const cveCount = (n, de) => (de ? `${n} ${n === 1 ? 'Schwachstelle' : 'Schwachstellen'}` : `${n} vulnerabilit${n === 1 ? 'y' : 'ies'}`);

const pkgCount = (n, de) => (de ? `${n} ${n === 1 ? 'Paket' : 'Pakete'}` : `${n} package${n === 1 ? '' : 's'}`);
const updCount = (n, de) => (de ? `${n} ${n === 1 ? 'Update' : 'Updates'}` : `${n} update${n === 1 ? '' : 's'}`);
// 1.5.121: Windows Update rates its updates (MsrcSeverity); there is no CVSS for them
const SEVERITY_DE = { Critical: 'Kritisch', Important: 'Wichtig', Moderate: 'Mittel', Low: 'Niedrig' };
const severityTone = (value) => (value === 'Critical' ? 'danger' : value === 'Important' ? 'warning' : 'neutral');
const sizeText = (bytes) => (bytes >= 1073741824 ? `${(bytes / 1073741824).toFixed(1)} GB` : bytes >= 1048576 ? `${Math.round(bytes / 1048576)} MB` : bytes > 0 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : '—');

function agentNote(target, de) {
  if (target.kind !== 'node') return '';
  if (target.agent === 'ready') return '';
  if (target.agent === 'too-old') return de ? 'Zum Installieren den Tik auf 1.5.0 aktualisieren (Clusters).' : 'To install, update the Tik to 1.5.0 (Clusters).';
  if (target.agent === 'offline') return de ? 'Der Tik ist offline. Installieren geht nur über ihn.' : 'The Tik is offline. Installing works only through it.';
  return de ? 'Zum Installieren den Tik auf diesem Node einrichten (Clusters).' : 'To install, set up the Tik on this node (Clusters).';
}

// 1.5.120: VMs whose QEMU guest agent does not answer and containers whose node has no usable Tik
const agentProblem = (item) => item.state === 'error' && (
  (item.kind === 'vm' && /QEMU guest agent does not answer/i.test(String(item.message || '')))
  || (item.kind === 'lxc' && /\bTik\b|TIKS_ALLOW_LXC_PATCH/.test(String(item.message || '')))
);

// 1.5.161: "runs as CT 103 on node (cluster)" for a Backup Server found as guest
function whereText(where, de) {
  if (!where) return '';
  const what = `${where.kind === 'lxc' ? 'CT' : 'VM'} ${where.vmid}`;
  return de ? `läuft als ${what} auf ${where.node} (${where.clusterName})` : `runs as ${what} on ${where.node} (${where.clusterName})`;
}

function PatchRow({ target, de, busy, rebootingNode, onAction, own = false }) {
  const [open, setOpen] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [agentHelp, setAgentHelp] = useState(false);
  const [pbsHelp, setPbsHelp] = useState(false); // 1.5.114: Backup Server rows show the install command
  const isPbs = target.kind === 'pbs';
  const isWin = target.kind === 'vm' && !!target.windows; // 1.5.121
  // 1.5.113: the guest agent of a VM does not answer: offer the commands to install it
  const agentMissing = target.kind === 'vm' && target.state === 'error' && /QEMU guest agent does not answer/i.test(String(target.message || ''));
  const info = stateInfo(target, de);
  const working = !!target.action;
  // 1.5.151: own servers: check and install need the console right of the server, restart also the power right
  const locked = own && !target.canManage;
  const canInstall = !locked && target.online && target.state === 'updates' && target.updates.length > 0 && !working && (target.kind !== 'node' || target.agent === 'ready');
  const otherNodeRebooting = target.kind === 'node' && rebootingNode && rebootingNode !== target.node;
  const canReboot = target.online && target.rebootRequired && !working && !otherNodeRebooting && (!own || target.canRestart);
  const note = agentNote(target, de);
  const confirmText = (action) => (action === 'install'
    ? (target.kind === 'node'
      ? (de ? `${pkgCount(target.updates.length, de)} auf ${target.name} installieren. Laufende Server bleiben an; ein Neustart des Nodes ist danach eventuell nötig.` : `Install ${pkgCount(target.updates.length, de)} on ${target.name}. Running servers stay on; the node may need a restart afterwards.`)
      : target.where
        ? (de ? `${pkgCount(target.updates.length, de)} in ${target.name} installieren, über ${target.where.kind === 'lxc' ? 'CT' : 'VM'} ${target.where.vmid} auf ${target.where.node} (${target.where.clusterName}). Laufende Sicherungen vorher abwarten; Dienste des Backup Servers starten dabei kurz neu.` : `Install ${pkgCount(target.updates.length, de)} on ${target.name}, through ${target.where.kind === 'lxc' ? 'CT' : 'VM'} ${target.where.vmid} on ${target.where.node} (${target.where.clusterName}). Wait for running backups first; services of the Backup Server restart briefly.`)
      : target.kind === 'lxc'
        ? (de ? `${pkgCount(target.updates.length, de)} in ${target.name} installieren. Dienste im Container können kurz neu starten.` : `Install ${pkgCount(target.updates.length, de)} in ${target.name}. Services in the container may restart briefly.`)
        : isWin
          ? (de ? `${updCount(target.updates.length, de)} über Windows Update in ${target.name} installieren. Das kann bis zu einigen Stunden dauern. Windows startet dabei nicht neu; ist danach ein Neustart nötig, siehst du es hier${own ? '' : ' und bekommst eine Mail'}.` : `Install ${updCount(target.updates.length, de)} in ${target.name} through Windows Update. This can take up to a few hours. Windows does not restart; if a restart is needed afterwards, it shows here${own ? '' : ' and you get a mail'}.`)
          : (de ? `${pkgCount(target.updates.length, de)} in ${target.name} installieren. Dienste in der VM können kurz neu starten.` : `Install ${pkgCount(target.updates.length, de)} in ${target.name}. Services in the VM may restart briefly.`))
    : (target.kind === 'node'
      ? (de ? `${target.name} startet neu. Server auf diesem Node sind solange nicht erreichbar, außer sie werden vorher migriert. Andere Nodes starten erst danach neu.` : `${target.name} restarts. Servers on this node are unreachable until it is back, unless you migrate them first. Other nodes can restart only afterwards.`)
      : isWin
        ? (de ? `${target.name} startet neu. Windows richtet dabei die Updates ein, das kann einige Minuten dauern. Angemeldete Benutzer werden abgemeldet.` : `${target.name} restarts. Windows sets up the updates meanwhile, which can take a few minutes. Signed in users are signed out.`)
        : (de ? `${target.name} startet neu und ist für kurze Zeit nicht erreichbar.` : `${target.name} restarts and is unreachable for a short time.`)));
  // 1.5.125: install and restart are confirmed in the centered portal dialog, not in a strip below the row
  const askAndRun = async (action) => {
    const reboot = action === 'reboot';
    const confirmed = await portalConfirm(confirmText(action), {
      title: reboot ? (de ? `${target.name} neu starten?` : `Restart ${target.name}?`) : (de ? `Updates auf ${target.name} installieren?` : `Install updates on ${target.name}?`),
      confirmLabel: reboot ? (de ? 'Jetzt neu starten' : 'Restart now') : (de ? 'Jetzt installieren' : 'Install now'),
      cancelLabel: de ? 'Abbrechen' : 'Cancel',
      danger: reboot
    });
    if (confirmed) onAction(target, action);
  };

  return (
    <div className={`patch-row ${open ? 'is-open' : ''}`}>
      <div className="patch-row-main">
        <button type="button" className="patch-row-toggle" onClick={() => setOpen((value) => !value)} aria-expanded={open} disabled={!target.updates.length && !target.log && !target.message}>
          {open ? <ChevronDownIcon size={16} /> : <ChevronRightIcon size={16} />}
        </button>
        <div className="patch-row-name">
          <strong>{target.name}</strong>
          {/* 1.5.161: with a guest the line names it; the address moves to the tooltip so the line fits */}
          <span title={target.where ? target.url : undefined}>{isPbs || target.where ? ['Proxmox Backup Server' + (target.version ? ` ${target.version}` : ''), target.where ? whereText(target.where, de) : target.url].filter(Boolean).join(' · ') : target.kind === 'node' ? target.clusterName : `${target.clusterName} · ${target.node} · ${target.vmid}`}</span>
        </div>
        <div className="patch-row-state">
          <span className={`patch-badge tone-${info.tone}`}>{working ? <i className="patch-spinner" aria-hidden="true" /> : null}{info.label}</span>
          {target.state === 'updates' && target.vulnCount ? <span className={`patch-badge tone-${scoreTone(target.vulnMax)}`} title={de ? 'Höchster CVSS-Wert der Schwachstellen, die das Update behebt' : 'Highest CVSS score of the vulnerabilities the update fixes'}>{cveCount(target.vulnCount, de)} · CVSS {scoreText(target.vulnMax)}</span> : null}
          {target.rebootRequired && !working ? <span className="patch-badge tone-danger">{de ? 'Neustart nötig' : 'Restart required'}</span> : null}
        </div>
        <span className="patch-row-checked">{de ? 'Geprüft' : 'Checked'} {formatWhen(target.checkedAt, de)}</span>
        <div className="patch-row-actions">
          {agentMissing ? <button type="button" className="btn-secondary" onClick={() => setAgentHelp((value) => !value)} aria-expanded={agentHelp}>{de ? 'Agent installieren' : 'Install agent'}</button> : null}
          <button type="button" className="btn-secondary" disabled={busy || working || !target.online || locked} onClick={() => onAction(target, 'check')}>{de ? 'Prüfen' : 'Check'}</button>
          {target.rebootRequired ? <button type="button" className="btn-secondary" disabled={busy || !canReboot} title={otherNodeRebooting ? (de ? `${rebootingNode} startet gerade neu` : `${rebootingNode} is restarting`) : undefined} onClick={() => askAndRun('reboot')}>{de ? 'Neu starten' : 'Restart'}</button> : null}
          {isPbs ? (target.state === 'updates' ? <button type="button" className="btn-secondary" onClick={() => setPbsHelp((value) => !value)} aria-expanded={pbsHelp}>{de ? 'Installieren' : 'Install'}</button> : null)
            : target.state === 'updates' || target.action === 'install' ? <button type="button" className="btn-secondary" disabled={busy || !canInstall} onClick={() => askAndRun('install')}>{target.action === 'install' ? (de ? 'Installiert…' : 'Installing…') : (de ? 'Installieren' : 'Install')}</button> : null}
        </div>
      </div>
      {note && target.state === 'updates' ? <p className="patch-row-note">{note}</p> : null}
      {locked ? <p className="patch-row-note">{de ? 'Deine Rolle auf diesem Server erlaubt nur das Ansehen. Updates installiert der Besitzer.' : 'Your role on this server only allows viewing. The owner installs the updates.'}</p> : null}
      {target.message && !working ? <p className={`patch-row-note ${target.state === 'error' ? 'is-error' : ''}`}>{translateMessage(target.message)}</p> : null}
      {isPbs && target.state === 'forbidden' ? (
        <div className="patch-agent-help">
          <p>{de ? 'In der Shell des Backup Servers, damit der Token die Updates lesen darf (für Benutzer und Token):' : 'In the shell of the Backup Server, so the token may read the updates (for the user and the token):'}</p>
          <pre className="nx-code">{`proxmox-backup-manager acl update / Audit --auth-id ${String(target.tokenId || '').split('!')[0]} --propagate false`}</pre>
          <pre className="nx-code">{`proxmox-backup-manager acl update / Audit --auth-id '${target.tokenId}' --propagate false`}</pre>
        </div>
      ) : null}
      {isPbs && pbsHelp ? (
        <div className="patch-agent-help">
          <p>{de ? 'Ein Backup Server installiert Updates nicht über einen API-Token. In seiner Shell als root (oder in seiner Oberfläche unter Administration, Updates, Upgrade):' : 'A Backup Server does not install updates through an API token. In its shell as root (or in its web interface under Administration, Updates, Upgrade):'}</p>
          <pre className="nx-code">apt update && apt full-upgrade -y</pre>
          <p>{de ? 'Laufende Backups vorher abwarten. Wurde ein neuer Kernel installiert, den Server danach neu starten:' : 'Wait for running backups first. If a new kernel was installed, restart the server afterwards:'}</p>
          <pre className="nx-code">reboot</pre>
          <p>{de ? 'Danach hier auf Prüfen klicken.' : 'Then click Check here.'}</p>
        </div>
      ) : null}
      {agentMissing && agentHelp && isWin ? (
        <div className="patch-agent-help">
          {/* 1.5.121: Windows has no package manager for the agent: it comes with the virtio-win guest tools */}
          <span className="patch-agent-help-label">{de ? '1. In Proxmox einschalten' : '1. Switch it on in Proxmox'}</span>
          {own ? <p>{de ? 'Die Option „QEMU Guest Agent“ der VM schaltet der Administrator in Proxmox ein. Bitte ihn darum, falls sie aus ist.' : 'The administrator switches on the “QEMU Guest Agent” option of the VM in Proxmox. Ask them if it is off.'}</p> : <>
          <p>{de ? <>In Proxmox bei der VM unter Optionen „QEMU Guest Agent“ einschalten, oder in der Shell des Nodes:</> : <>In Proxmox at the VM under Options switch on “QEMU Guest Agent”, or in the shell of the node:</>}</p>
          <pre className="nx-code">{`qm set ${target.vmid} --agent enabled=1`}</pre></>}
          <p>{de ? 'Danach die VM einmal herunterfahren und wieder starten. Ein Neustart in Windows reicht dafür nicht.' : 'Then shut the VM down once and start it again. A restart inside Windows is not enough.'}</p>
          <span className="patch-agent-help-label">{de ? '2. In Windows installieren' : '2. Install it in Windows'}</span>
          <p>{de ? <>Das ISO „virtio-win“ als CD-Laufwerk der VM einbinden und darauf <code>virtio-win-guest-tools.exe</code> als Administrator ausführen. Es installiert den QEMU Guest Agent als Dienst. Prüfen in PowerShell:</> : <>Attach the “virtio-win” ISO as CD drive of the VM and run <code>virtio-win-guest-tools.exe</code> on it as administrator. It installs the QEMU Guest Agent as a service. Check in PowerShell:</>}</p>
          <pre className="nx-code">Get-Service QEMU-GA</pre>
          <p>{de ? 'Steht er nicht auf Running:' : 'If it is not Running:'}</p>
          <pre className="nx-code">Set-Service QEMU-GA -StartupType Automatic; Start-Service QEMU-GA</pre>
          <p>{de ? 'Danach hier auf Prüfen klicken.' : 'Then click Check here.'}</p>
        </div>
      ) : null}
      {agentMissing && agentHelp && !isWin ? (
        <div className="patch-agent-help">
          {/* 1.5.115: Proxmox first (without the option the service has no device to talk to), sudo for the whole
              line, "start" instead of "enable": on Debian and Ubuntu the unit is static and starts through udev. */}
          <span className="patch-agent-help-label">{de ? '1. In Proxmox einschalten' : '1. Switch it on in Proxmox'}</span>
          {own ? <p>{de ? 'Die Option „QEMU Guest Agent“ der VM schaltet der Administrator in Proxmox ein. Bitte ihn darum, falls sie aus ist.' : 'The administrator switches on the “QEMU Guest Agent” option of the VM in Proxmox. Ask them if it is off.'}</p> : <>
          <p>{de ? <>In Proxmox bei der VM unter Optionen „QEMU Guest Agent“ einschalten, oder in der Shell des Nodes:</> : <>In Proxmox at the VM under Options switch on “QEMU Guest Agent”, or in the shell of the node:</>}</p>
          <pre className="nx-code">{`qm set ${target.vmid} --agent enabled=1`}</pre></>}
          <p>{de ? 'Danach die VM einmal herunterfahren und wieder starten. Ein Neustart in der VM reicht dafür nicht.' : 'Then shut the VM down once and start it again. A restart inside the VM is not enough.'}</p>
          <span className="patch-agent-help-label">{de ? '2. In der VM installieren und starten' : '2. Install and start it in the VM'}</span>
          <p>{de ? 'Je nach System (fragt nach dem Passwort für sudo):' : 'Depending on the system (asks for the sudo password):'}</p>
          <span className="patch-agent-help-label">Debian, Ubuntu</span>
          <pre className="nx-code">sudo sh -c 'apt-get update &amp;&amp; apt-get install -y qemu-guest-agent &amp;&amp; systemctl start qemu-guest-agent'</pre>
          <span className="patch-agent-help-label">Rocky, Alma, Fedora, RHEL</span>
          <pre className="nx-code">sudo sh -c 'dnf install -y qemu-guest-agent &amp;&amp; systemctl start qemu-guest-agent'</pre>
          <span className="patch-agent-help-label">{de ? 'Alpine (als root)' : 'Alpine (as root)'}</span>
          <pre className="nx-code">apk add qemu-guest-agent &amp;&amp; rc-update add qemu-guest-agent default &amp;&amp; rc-service qemu-guest-agent start</pre>
          <p>{de ? <>Meldet die VM „A dependency job for qemu-guest-agent.service failed“, fehlt ihr die Schnittstelle zum Agent: Schritt 1 ist noch nicht erledigt. „QEMU Guest Agent“ in Proxmox einschalten, die VM in Proxmox herunterfahren und wieder starten. Danach startet der Agent von selbst.</> : <>If the VM says “A dependency job for qemu-guest-agent.service failed”, it has no interface to the agent yet: step 1 is not done. Switch on “QEMU Guest Agent” in Proxmox, shut the VM down in Proxmox and start it again. The agent then starts by itself.</>}</p>
          <p>{de ? 'Danach hier auf Prüfen klicken.' : 'Then click Check here.'}</p>
        </div>
      ) : null}
      {open ? (
        <div className="patch-row-detail">
          {target.updates.length ? (
            <div className="patch-packages" role="table">
              {isWin ? <div className="patch-packages-head is-windows" role="row"><span>Update</span><span>KB</span><span>{de ? 'Größe' : 'Size'}</span><span>{de ? 'Einstufung' : 'Rating'}</span></div>
                : <div className="patch-packages-head" role="row"><span>{de ? 'Paket' : 'Package'}</span><span>{de ? 'Installiert' : 'Installed'}</span><span>{de ? 'Neu' : 'New'}</span><span>{de ? 'Behebt' : 'Fixes'}</span></div>}
              {isWin ? target.updates.map((item, index) => (
                <div className="patch-packages-row is-windows" role="row" key={`${item.kb || item.name}-${index}`}>
                  <span title={item.title || undefined}>{item.title || item.name}</span><span>{item.kb || '—'}</span><span>{sizeText(Number(item.size) || 0)}</span>
                  <span className="patch-cves">{item.severity && item.severity !== 'Unspecified' ? <span className={`patch-badge tone-${severityTone(item.severity)}`}>{de ? (SEVERITY_DE[item.severity] || item.severity) : item.severity}</span> : <em>—</em>}</span>
                </div>
              )) : target.updates.map((item) => {
                const fixes = (target.vulns || []).find((entry) => entry.name === item.name)?.vulns || [];
                return (
                  <div className="patch-packages-row" role="row" key={item.name}>
                    <span title={item.title || undefined}>{item.name}</span><span>{item.from || '—'}</span><span>{item.to || '—'}</span>
                    <span className="patch-cves">
                      {fixes.length ? fixes.slice(0, 4).map((vuln) => (
                        <a key={vuln.cve} href={`https://osv.dev/vulnerability/${encodeURIComponent(vuln.cve)}`} target="_blank" rel="noreferrer" className={`patch-cve tone-${scoreTone(vuln.score)}`} title={vuln.summary || undefined}>
                          <b>{scoreText(vuln.score)}{vuln.estimated ? '*' : ''}</b>{vuln.cve}
                        </a>
                      )) : <em>{target.vulnState === 'unsupported' ? (de ? 'nicht prüfbar' : 'not checkable') : '—'}</em>}
                      {fixes.length > 4 ? <em>{de ? `und ${fixes.length - 4} weitere` : `and ${fixes.length - 4} more`}</em> : null}
                    </span>
                  </div>
                );
              })}
            </div>
          ) : <p className="patch-row-empty">{de ? 'Keine offenen Updates.' : 'No pending updates.'}</p>}
          {target.log ? (
            <div className="patch-log">
              <button type="button" className="patch-log-toggle" onClick={() => setShowLog((value) => !value)}>{showLog ? (de ? 'Log ausblenden' : 'Hide log') : (de ? 'Log der letzten Installation' : 'Log of the last installation')}</button>
              {showLog ? <LogOutput copyText={target.log}>{target.log}</LogOutput> : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function CurrentGroup({ list, de, children }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="patch-current-line" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        {open ? <ChevronDownIcon size={16} /> : <ChevronRightIcon size={16} />}
        <strong>{de ? `${list.length} aktuell` : `${list.length} up to date`}</strong>
        <span>{list.map((item) => item.name).join(', ')}</span>
      </button>
      {open ? children : null}
    </>
  );
}

function Switch({ on, label, disabled, onChange }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={`toggle-clean ${on ? 'active' : ''}`} onClick={() => onChange(!on)}><span /></button>;
}

// 1.5.100: automatic security updates (never a restart) and the mail about vulnerable nodes
function SecurityCard({ security, de, onSave, busy }) {
  const locked = !security.autoAllowed;
  return (
    <SectionCard title={de ? 'Schwachstellen' : 'Vulnerabilities'} subtitle={security.online
      ? (de ? 'Die ausstehenden Pakete werden nach jeder Prüfung online mit OSV (osv.dev) abgeglichen. Dabei gehen nur Paketnamen und Versionen hinaus. Gezeigt werden die Schwachstellen, die das Update behebt, mit ihrem CVSS-Wert.' : 'After every check the pending packages are compared online with OSV (osv.dev). Only package names and versions leave the portal. Shown are the vulnerabilities the update fixes, with their CVSS score.')
      : (de ? 'Der Online-Abgleich ist mit VULN_CHECK=0 abgeschaltet.' : 'The online comparison is switched off with VULN_CHECK=0.')}>
      <div className="patch-security">
        <div className="patch-security-row">
          <div>
            <strong>{de ? 'Sicherheitsupdates automatisch installieren' : 'Install security updates automatically'}</strong>
            <p>{locked
              ? (de ? 'Mit PATCH_AUTO_INSTALL=0 abgeschaltet.' : 'Switched off with PATCH_AUTO_INSTALL=0.')
              : (de ? 'Nach der täglichen Prüfung, ein System nach dem anderen. Neu gestartet wird nie automatisch: Nodes und VMs mit „Neustart nötig“ startest du selbst.' : 'After the daily check, one system after another. Nothing restarts automatically: you restart nodes and VMs marked "Restart required" yourself.')}</p>
          </div>
          <Switch on={security.autoInstall && !locked} disabled={busy || locked || !security.online} label={de ? 'Automatisch installieren' : 'Install automatically'} onChange={(value) => onSave({ autoInstall: value })} />
        </div>
        <div className="patch-security-row">
          <div>
            <strong>{de ? 'Ab CVSS-Wert' : 'From CVSS score'}</strong>
            <p>{de ? 'Gilt für das automatische Installieren, die Warnung im Dashboard und die Mail.' : 'Applies to the automatic installation, the warning on the dashboard and the mail.'}</p>
          </div>
          <div className="patch-threshold" role="radiogroup" aria-label={de ? 'Ab CVSS-Wert' : 'From CVSS score'}>
            {[7, 8, 9].map((value) => (
              <button key={value} type="button" role="radio" aria-checked={security.threshold === value} className={security.threshold === value ? 'is-active' : ''} disabled={busy} onClick={() => onSave({ threshold: value })}>{value.toFixed(1)}</button>
            ))}
          </div>
        </div>
        <div className="patch-security-row">
          <div>
            <strong>{de ? 'Mail an die Administratoren' : 'Mail to the administrators'}</strong>
            <p>{de ? 'Nennt die betroffenen Nodes und führt direkt zu den Updates. Kommt einmal je neuem Befund.' : 'Names the affected nodes and links straight to the updates. Sent once per new finding.'}</p>
          </div>
          <Switch on={security.notify} disabled={busy} label={de ? 'Mail senden' : 'Send mail'} onChange={(value) => onSave({ notify: value })} />
        </div>
      </div>
    </SectionCard>
  );
}

export default function PatchManagement({ language = 'en', scope = 'admin' }) {
  const de = language === 'de';
  const own = scope === 'user'; // 1.5.151
  const api = own ? userApi : adminApi;
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const timer = useRef(null);
  const [pbs, setPbs] = useState(null); // 1.5.114: Backup Servers
  const [pbsBusy, setPbsBusy] = useState(false);
  const loadPbs = useCallback(async () => {
    setPbsBusy(true);
    try { setPbs((await adminApi.pbsUpdates()).data || { servers: [] }); }
    catch (_) { setPbs({ servers: [] }); }
    finally { setPbsBusy(false); }
  }, []);
  useEffect(() => { if (!own) loadPbs(); }, [loadPbs, own]);

  const load = useCallback(async () => {
    try {
      const response = await api.getPatches();
      setData(response.data || { targets: [] });
      setError('');
      return response.data;
    } catch (err) {
      setError(getErrorMessage(err, de ? 'Updates konnten nicht geladen werden.' : 'Updates could not be loaded.'));
      setData((current) => current || { targets: [] });
      return null;
    }
  }, [de, api]);

  useEffect(() => { load(); return () => window.clearTimeout(timer.current); }, [load]);

  // While something runs (check, installation, node restart) the list refreshes itself.
  const active = !!data && (data.checking || Object.keys(data.rebooting || {}).length > 0 || (data.targets || []).some((item) => item.action));
  useEffect(() => {
    window.clearTimeout(timer.current);
    if (active) timer.current = window.setTimeout(load, 4000);
    return () => window.clearTimeout(timer.current);
  }, [active, data, load]);

  const allTargets = useMemo(() => data?.targets || [], [data]);
  // 1.5.161: guests that are a Backup Server are shown only in its row under "Backup Servers"
  const targets = useMemo(() => allTargets.filter((item) => !item.pbsId), [allTargets]);
  const pbsTargets = useMemo(() => (pbs?.servers || []).map((server) => {
    const base = {
      key: `pbs:${server.id}`, kind: 'pbs', name: server.name, url: server.url, version: server.version, tokenId: server.tokenId,
      online: server.state !== 'offline', state: server.state, updates: server.updates || [], checkedAt: server.checkedAt,
      message: server.state === 'error' || server.state === 'offline' || server.state === 'forbidden' ? server.message : '', action: pbsBusy ? 'check' : null,
      where: server.guest || null
    };
    const via = server.guest?.patchable ? allTargets.find((item) => item.key === server.guest.key) : null;
    if (!via) return base;
    // the guest cannot be reached (no Tik, no guest agent): the Backup Server row as before, with the reason
    if (agentProblem(via)) return { ...base, message: via.message };
    // checked through the guest: its result (with vulnerabilities and log); not yet: what the Backup Server reports itself
    const fromGuest = !!via.checkedAt || !!via.action;
    return {
      ...via, key: `pbs:${server.id}`, name: server.name, url: server.url, version: server.version, where: server.guest, pbsServerId: server.id,
      ...(fromGuest ? {} : { state: ['updates', 'current'].includes(server.state) ? server.state : 'unknown', updates: server.updates || [], checkedAt: server.checkedAt })
    };
  }), [pbs, pbsBusy, allTargets]);
  const nodes = targets.filter((item) => item.kind === 'node');
  // 1.5.120: VMs whose QEMU guest agent does not answer and containers whose node has no usable Tik get their own
  // card after the containers, so the lists above only show guests that can be checked.
  const allVms = targets.filter((item) => item.kind === 'vm');
  const allLxcs = targets.filter((item) => item.kind === 'lxc'); // 1.5.113
  const guests = [...allVms, ...allLxcs];
  const vms = allVms.filter((item) => !agentProblem(item) && !item.windows);
  // 1.5.121: Windows VMs (Windows Update through the guest agent) in their own card
  const winVms = data?.windowsDisabled ? [] : allVms.filter((item) => !agentProblem(item) && item.windows);
  const winRestart = winVms.filter((item) => item.rebootRequired);
  const lxcs = allLxcs.filter((item) => !agentProblem(item));
  const agentIssues = [...allVms, ...(data?.lxcDisabled ? [] : allLxcs)].filter(agentProblem);
  // 1.5.97: VM rows only count when VMs are shown at all
  const pendingPackages = allTargets.reduce((sum, item) => sum + (item.state === 'updates' ? item.updates.length : 0), 0);
  const withUpdates = allTargets.filter((item) => item.state === 'updates').length;
  const restartCount = allTargets.filter((item) => item.rebootRequired).length;
  const vulnerable = allTargets.filter((item) => item.state === 'updates' && item.vulnCount > 0);
  const vulnTotal = vulnerable.reduce((sum, item) => sum + item.vulnCount, 0);
  const vulnMax = vulnerable.reduce((max, item) => (item.vulnMax !== null && (max === null || item.vulnMax > max) ? item.vulnMax : max), null);

  const saveSecurity = async (patch) => {
    setBusy(true); setError('');
    try {
      const response = await adminApi.setPatchSecurity(patch);
      setData((current) => ({ ...current, security: { ...current.security, ...response.data } }));
    } catch (err) { setError(getErrorMessage(err, de ? 'Die Einstellung konnte nicht gespeichert werden.' : 'The setting could not be saved.')); }
    finally { setBusy(false); }
  };

  const checkAll = async () => {
    setBusy(true); setNotice(''); setError('');
    try {
      await api.checkPatches();
      setNotice(de ? 'Prüfung gestartet. Die Liste aktualisiert sich von selbst.' : 'Check started. The list refreshes by itself.');
      await load();
    } catch (err) { setError(getErrorMessage(err, de ? 'Prüfung konnte nicht gestartet werden.' : 'The check could not be started.')); }
    finally { setBusy(false); }
  };

  const onAction = async (target, action) => {
    if (target.kind === 'pbs') { await loadPbs(); return; }
    setBusy(true); setNotice(''); setError('');
    try {
      const response = own ? await userApi.patchAction(target.resourceId, action)
        : await adminApi.patchAction(target.kind, target.clusterId, target.kind === 'node' ? target.node : target.vmid, action);
      if (target.pbsServerId) loadPbs(); // 1.5.161: Backup Server through its guest
      if (action === 'install') setNotice(de ? `Installation auf ${target.name} gestartet.` : `Installation on ${target.name} started.`);
      else if (action === 'reboot') setNotice(de ? `${target.name} startet neu.` : `${target.name} is restarting.`);
      else if (response?.data?.rebootRequired) setNotice(de ? `${target.name}: Neustart nötig.` : `${target.name}: restart required.`);
      await load();
    } catch (err) {
      setError(getErrorMessage(err, de ? 'Die Aktion ist fehlgeschlagen.' : 'The action failed.'));
      await load();
    } finally { setBusy(false); }
  };

  // 1.5.146: "Install all" at the top right of each list: installs every system with updates, one after another
  const installable = (target) => target.online && target.state === 'updates' && target.updates.length > 0 && !target.action && (target.kind !== 'node' || target.agent === 'ready') && (!own || target.canManage);
  const allText = (group, n) => {
    const list = de ? { node: `${n} ${n === 1 ? 'Node' : 'Nodes'}`, linux: `${n} Linux ${n === 1 ? 'VM' : 'VMs'}`, windows: `${n} Windows ${n === 1 ? 'VM' : 'VMs'}`, lxc: `${n} Container` }
      : { node: `${n} node${n === 1 ? '' : 's'}`, linux: `${n} Linux VM${n === 1 ? '' : 's'}`, windows: `${n} Windows VM${n === 1 ? '' : 's'}`, lxc: `${n} container${n === 1 ? '' : 's'}` };
    if (group === 'node') return de ? `Die Updates werden auf ${list.node} nacheinander installiert. Laufende Server bleiben an. Ein Node startet nie selbst neu; ist danach ein Neustart nötig, siehst du es hier.` : `The updates are installed on ${list.node}, one after another. Running servers stay on. No node restarts by itself; if a restart is needed afterwards, it shows here.`;
    if (group === 'windows') return de ? `Die Updates werden über Windows Update in ${list.windows} nacheinander installiert. Das kann mehrere Stunden dauern. Windows startet dabei nicht neu.` : `The updates are installed through Windows Update in ${list.windows}, one after another. This can take several hours. Windows does not restart.`;
    return de ? `Die Updates werden in ${list[group]} nacheinander installiert. Dienste können kurz neu starten, neu gestartet wird nichts.` : `The updates are installed in ${list[group]}, one after another. Services may restart briefly, nothing is restarted.`;
  };
  const installAll = async (group, list) => {
    const ready = list.filter(installable);
    if (!ready.length) return;
    const confirmed = await portalConfirm(allText(group, ready.length), {
      title: de ? 'Alle Updates installieren?' : 'Install all updates?',
      confirmLabel: de ? 'Alle installieren' : 'Install all',
      cancelLabel: de ? 'Abbrechen' : 'Cancel'
    });
    if (!confirmed) return;
    setBusy(true); setNotice(''); setError('');
    try {
      const response = await (own ? userApi : adminApi).patchInstallAll(group);
      const n = response?.data?.count || ready.length;
      setNotice(de ? `Installation auf ${n} ${n === 1 ? 'System' : 'Systemen'} gestartet, eins nach dem anderen.` : `Installation started on ${n} system${n === 1 ? '' : 's'}, one after another.`);
      await load();
    } catch (err) {
      setError(getErrorMessage(err, de ? 'Die Installation konnte nicht gestartet werden.' : 'The installation could not be started.'));
      await load();
    } finally { setBusy(false); }
  };
  const allButton = (group, list) => {
    if (!data || data.installAllDisabled) return null;
    const runningAll = (data.installAllRunning || []).includes(group);
    const count = list.filter(installable).length;
    if (!runningAll && !count) return null;
    return <button type="button" className="btn-primary" disabled={busy || runningAll} onClick={() => installAll(group, list)}>{runningAll ? (de ? 'Installiert…' : 'Installing…') : (de ? 'Alle installieren' : 'Install all')}</button>;
  };

  if (!data) return <PageSkeleton variant="backups" />;
  if (data.disabled) return <SectionCard><EmptyState title={de ? 'Patchmanagement ist aus' : 'Patch management is off'} text={own ? (de ? 'Der Administrator hat die Updates abgeschaltet.' : 'The administrator switched the updates off.') : (de ? 'Es wurde mit PATCH_MANAGEMENT=0 abgeschaltet.' : 'It was switched off with PATCH_MANAGEMENT=0.')} /></SectionCard>;

  const rebooting = data.rebooting || {};
  const rowFor = (target) => (
    <PatchRow key={target.key} target={target} de={de} busy={busy} rebootingNode={rebooting[target.clusterId] || ''} onAction={onAction} own={own} />
  );
  // 1.5.153: systems without updates share one line; it opens to the single rows
  const rowsFor = (list) => {
    const quiet = list.filter((item) => item.online && item.state === 'current' && !item.rebootRequired && !item.action && !item.message);
    if (quiet.length < 2) return list.map(rowFor);
    return <>{list.filter((item) => !quiet.includes(item)).map(rowFor)}<CurrentGroup list={quiet} de={de}>{quiet.map(rowFor)}</CurrentGroup></>;
  };

  // 1.5.151: own servers of a user ("Share with friends")
  if (own) {
    const lastOwnCheck = targets.reduce((latest, item) => (item.checkedAt && (!latest || item.checkedAt > latest) ? item.checkedAt : latest), null);
    const manageable = targets.some((item) => item.canManage);
    return (
      <div className="patch-page">
        {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
        {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

        <div className="patch-summary is-nodes-only">
          <div><span>{de ? 'Offene Pakete' : 'Pending packages'}</span><strong>{pendingPackages}</strong><small>{de ? `auf ${withUpdates} ${withUpdates === 1 ? 'Server' : 'Servern'}` : `on ${withUpdates} server${withUpdates === 1 ? '' : 's'}`}</small></div>
          <div><span>{de ? 'VMs und Container' : 'VMs and containers'}</span><strong>{guests.filter((item) => item.state === 'updates').length} / {guests.length}</strong><small>{de ? 'mit Updates' : 'with updates'}</small></div>
          <div className={vulnTotal ? 'is-alert' : ''}><span>{de ? 'Schwachstellen' : 'Vulnerabilities'}</span><strong>{vulnTotal}</strong><small>{vulnTotal ? `${de ? 'höchster CVSS' : 'highest CVSS'} ${scoreText(vulnMax)}` : (de ? 'durch Updates behebbar' : 'fixable by updates')}</small></div>
          <div className={restartCount ? 'is-alert' : ''}><span>{de ? 'Neustart nötig' : 'Restart required'}</span><strong>{restartCount}</strong><small>{de ? 'startest du selbst' : 'you restart yourself'}</small></div>
          <div className="patch-summary-check">
            <span>{de ? 'Letzte Prüfung' : 'Last check'}</span>
            <strong>{data.checking ? (de ? 'Läuft…' : 'Running…') : formatWhen(lastOwnCheck, de)}</strong>
            <small>{de ? 'Nur wenn du prüfst, nie automatisch' : 'Only when you check, never automatically'}</small>
            <button type="button" className="btn-secondary" disabled={busy || data.checking || !manageable} onClick={checkAll}><RefreshIcon size={15} />{de ? 'Alle prüfen' : 'Check all'}</button>
          </div>
        </div>

        {!targets.length ? <SectionCard><EmptyState title={de ? 'Keine Server' : 'No servers'} text={de ? 'Du hast noch keine VMs oder Container.' : 'You have no VMs or containers yet.'} /></SectionCard> : null}

        {vms.length ? <SectionCard title="Linux VMs" action={allButton('linux', vms)} subtitle={de ? 'Geprüft und installiert über den QEMU Guest Agent (apt oder dnf). Dienste können kurz neu starten, die VM selbst startet nie automatisch neu.' : 'Checked and installed through the QEMU guest agent (apt or dnf). Services may restart briefly, the VM itself never restarts automatically.'}>
          <div className="patch-list">{rowsFor(vms)}</div>
        </SectionCard> : null}

        {winVms.length ? <SectionCard title="Windows VMs" action={allButton('windows', winVms)} subtitle={de ? 'Geprüft und installiert über den QEMU Guest Agent mit Windows Update. Nur Software-Updates, keine Treiber. Windows startet nie automatisch neu.' : 'Checked and installed through the QEMU guest agent with Windows Update. Software updates only, no drivers. Windows never restarts automatically.'}>
          {winRestart.length ? <InlineNotice tone="warning" persistent>{de
            ? `${winRestart.length === 1 ? `${winRestart[0].name} braucht` : `${winRestart.length} Windows VMs brauchen`} einen Neustart, damit die Updates wirken. Starte sie neu, wenn es dir passt.`
            : `${winRestart.length === 1 ? `${winRestart[0].name} needs` : `${winRestart.length} Windows VMs need`} a restart for the updates to take effect. Restart when it suits you.`}</InlineNotice> : null}
          <div className="patch-list">{rowsFor(winVms)}</div>
        </SectionCard> : null}

        {lxcs.length && !data.lxcDisabled ? <SectionCard title={de ? 'Container (LXC)' : 'Containers (LXC)'} action={allButton('lxc', lxcs)} subtitle={de ? 'Geprüft und installiert über den Tik des Nodes (apt oder dnf). Ein Neustart startet nur deinen Container neu.' : 'Checked and installed through the Tik of the node (apt or dnf). A restart only restarts your container.'}>
          <div className="patch-list">{rowsFor(lxcs)}</div>
        </SectionCard> : null}

        {agentIssues.length ? <SectionCard title={de ? 'Agent fehlt' : 'Agent missing'} subtitle={de ? 'Diese Server können nicht geprüft werden. Bei VMs antwortet der QEMU Guest Agent nicht, bei Containern fehlt der Tik des Nodes oder er ist zu alt; das richtet der Administrator ein.' : 'These servers cannot be checked. For VMs the QEMU guest agent does not answer, for containers the Tik of the node is missing or too old; the administrator sets that up.'}>
          <div className="patch-list">{rowsFor(agentIssues)}</div>
        </SectionCard> : null}
      </div>
    );
  }

  return (
    <div className="patch-page">
      {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
      {notice ? <InlineNotice tone="success">{notice}</InlineNotice> : null}

      <div className={`patch-summary ${data.nodesOnly ? 'is-nodes-only' : ''}`}>
        <div><span>{de ? 'Offene Pakete' : 'Pending packages'}</span><strong>{pendingPackages}</strong><small>{de ? `auf ${withUpdates} Systemen` : `on ${withUpdates} system${withUpdates === 1 ? '' : 's'}`}</small></div>
        <div><span>Nodes</span><strong>{nodes.filter((item) => item.state === 'updates').length} / {nodes.length}</strong><small>{de ? 'mit Updates' : 'with updates'}</small></div>
        {data.nodesOnly ? null : <div><span>{de ? 'VMs und Container' : 'VMs and containers'}</span><strong>{guests.filter((item) => item.state === 'updates').length} / {guests.length}</strong><small>{de ? 'mit Updates' : 'with updates'}</small></div>}
        <div className={vulnMax !== null && vulnMax >= (data.security?.threshold || 8) ? 'is-alert' : ''}><span>{de ? 'Schwachstellen' : 'Vulnerabilities'}</span><strong>{vulnTotal}</strong><small>{vulnTotal ? `${de ? 'höchster CVSS' : 'highest CVSS'} ${scoreText(vulnMax)}` : (de ? 'durch Updates behebbar' : 'fixable by updates')}</small></div>
        <div className={restartCount ? 'is-alert' : ''}><span>{de ? 'Neustart nötig' : 'Restart required'}</span><strong>{restartCount}</strong><small>{de ? 'Nodes einzeln nacheinander' : 'nodes one at a time'}</small></div>
        <div className="patch-summary-check">
          <span>{de ? 'Letzte Prüfung' : 'Last check'}</span>
          <strong>{data.checking ? (de ? 'Läuft…' : 'Running…') : formatWhen(data.lastCheck, de)}</strong>
          {data.schedule ? <small>{de ? `Täglich um ${data.schedule.time} Uhr (${data.schedule.zone})` : `Daily at ${data.schedule.time} (${data.schedule.zone})`}</small> : null}
          <button type="button" className="btn-secondary" disabled={busy || data.checking} onClick={checkAll}><RefreshIcon size={15} />{de ? 'Alle prüfen' : 'Check all'}</button>
        </div>
      </div>

      <SectionCard title={de ? 'Proxmox Nodes' : 'Proxmox nodes'} action={allButton('node', nodes)} subtitle={de ? 'Updates werden über den Tik installiert. Pro Cluster startet immer nur ein Node neu, und nur wenn alle anderen online sind.' : 'Updates are installed through the Tik. Per cluster only one node restarts at a time, and only while all other nodes are online.'}>
        <div className="patch-list">{nodes.length ? rowsFor(nodes) : <EmptyState title={de ? 'Keine Nodes' : 'No nodes'} text={de ? 'Es ist noch kein Cluster verbunden.' : 'No cluster is connected yet.'} />}</div>
      </SectionCard>

      {pbsTargets.length ? <SectionCard title={de ? 'Backup Server' : 'Backup Servers'} subtitle={pbsTargets.some((item) => item.pbsServerId)
        ? (de ? 'Ausstehende Updates der angeschlossenen Proxmox Backup Server. Läuft einer als Container oder VM auf einem Cluster, wird er darüber geprüft und installiert wie die anderen Server, sonst in seiner Shell.' : 'Pending updates of the connected Proxmox Backup Servers. One that runs as container or VM on a cluster is checked and installed through it like the other servers, otherwise in its shell.')
        : (de ? 'Ausstehende Updates der angeschlossenen Proxmox Backup Server. Der Backup Server prüft selbst jeden Tag; installiert wird in seiner Shell.' : 'Pending updates of the connected Proxmox Backup Servers. The Backup Server checks by itself every day; updates are installed in its shell.')}>
        <div className="patch-list">{rowsFor(pbsTargets)}</div>
      </SectionCard> : null}

      {data.nodesOnly ? null : <SectionCard title={de ? 'Linux VMs' : 'Linux VMs'} action={allButton('linux', vms)} subtitle={de ? 'Geprüft und installiert über den QEMU Guest Agent (apt oder dnf).' : 'Checked and installed through the QEMU guest agent (apt or dnf).'}>
        <div className="patch-list">{vms.length ? rowsFor(vms) : <EmptyState title={de ? 'Keine Linux VMs' : 'No Linux VMs'} text={allVms.some((item) => !item.windows) ? (de ? 'Alle Linux VMs stehen unter „Agent fehlt“.' : 'All Linux VMs are listed under "Agent missing".') : (de ? 'Es wurden keine laufenden Linux VMs gefunden.' : 'No Linux VMs were found.')} />}</div>
      </SectionCard>}

      {data.nodesOnly || data.windowsDisabled || !winVms.length ? null : <SectionCard title={de ? 'Windows VMs' : 'Windows VMs'} action={allButton('windows', winVms)} subtitle={de ? 'Geprüft und installiert über den QEMU Guest Agent mit Windows Update (oder dem WSUS der VM). Nur Software-Updates, keine Treiber. Windows startet nie automatisch neu.' : 'Checked and installed through the QEMU guest agent with Windows Update (or the WSUS of the VM). Software updates only, no drivers. Windows never restarts automatically.'}>
        {winRestart.length ? <InlineNotice tone="warning" persistent>{de
          ? `${winRestart.length === 1 ? `${winRestart[0].name} braucht` : `${winRestart.length} Windows VMs brauchen`} einen Neustart, damit die Updates wirken. UPC startet Windows nie selbst neu; die Administratoren bekommen dazu eine Mail.`
          : `${winRestart.length === 1 ? `${winRestart[0].name} needs` : `${winRestart.length} Windows VMs need`} a restart for the updates to take effect. UPC never restarts Windows by itself; the administrators get a mail about it.`}</InlineNotice> : null}
        <div className="patch-list">{rowsFor(winVms)}</div>
      </SectionCard>}

      {data.nodesOnly || data.lxcDisabled ? null : <SectionCard title={de ? 'Container (LXC)' : 'Containers (LXC)'} action={allButton('lxc', lxcs)} subtitle={de ? 'Geprüft und installiert über den Tik des Nodes (Tik 1.7.0 oder neuer, apt oder dnf). Ein Neustart startet nur den Container neu.' : 'Checked and installed through the Tik of the node (Tik 1.7.0 or newer, apt or dnf). A restart only restarts the container.'}>
        <div className="patch-list">{lxcs.length ? rowsFor(lxcs) : <EmptyState title={de ? 'Keine Container' : 'No containers'} text={allLxcs.length ? (de ? 'Alle Container stehen unter „Agent fehlt“.' : 'All containers are listed under "Agent missing".') : (de ? 'Es wurden keine LXC Container gefunden.' : 'No LXC containers were found.')} />}</div>
      </SectionCard>}

      {data.nodesOnly || !agentIssues.length ? null : <SectionCard title={de ? 'Agent fehlt' : 'Agent missing'} subtitle={de ? 'Diese VMs und Container können nicht geprüft werden. Bei VMs antwortet der QEMU Guest Agent nicht, bei Containern fehlt der Tik des Nodes oder er ist zu alt.' : 'These VMs and containers cannot be checked. For VMs the QEMU guest agent does not answer, for containers the Tik of the node is missing or too old.'}>
        <div className="patch-list">{rowsFor(agentIssues)}</div>
      </SectionCard>}

      {data.security ? <SecurityCard security={data.security} de={de} busy={busy} onSave={saveSecurity} /> : null}
    </div>
  );
}
