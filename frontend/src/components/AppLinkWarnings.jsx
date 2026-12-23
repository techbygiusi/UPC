import React, { useCallback, useEffect, useState } from 'react';
import { portalConfirm } from '../services/confirm';
import { InlineNotice, SectionCard } from './UiBits';
import { adminApi, getErrorMessage, translateMessage } from '../services/api';
import '../styles/appLinkWarnings.css';

/**
 * 1.5.130: stale App Store links on the administrator overview. A warning appears when the container
 * ID (VMID) of an app now belongs to another guest (UPC already removed the link) or when the app
 * container no longer exists in Proxmox. Only shown while there is something to check.
 */
function formatDate(value, de) {
  if (!value) return '';
  const date = new Date(String(value).replace(' ', 'T') + (/Z|T/.test(String(value)) ? '' : 'Z'));
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleString(de ? 'de-DE' : undefined, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function creationLabel(value, L) {
  if (value === 'manual') return L('Created manually in Proxmox', 'Manuell in Proxmox erstellt');
  if (value === 'app-store') return L('App Store', 'App Store');
  if (value === 'self-service') return L('Created in UPC', 'In UPC erstellt');
  return L('Unknown', 'Unbekannt');
}

function Field({ label, children }) {
  return (
    <div className="alw-field">
      <span>{label}</span>
      <strong>{children || '—'}</strong>
    </div>
  );
}

export default function AppLinkWarnings({ language = 'en', personal = false, onChanged }) {
  const de = language === 'de';
  const L = (en, deText) => (de ? deText : en);
  const [warnings, setWarnings] = useState([]);
  const [busy, setBusy] = useState(0);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const response = await adminApi.getAppLinkWarnings();
      setWarnings(response.data?.warnings || []);
    } catch (_) { /* the overview stays usable without this card */ }
  }, []);

  useEffect(() => {
    load();
    const timer = setInterval(load, 60000);
    return () => clearInterval(timer);
  }, [load]);

  const act = async (warning, action) => {
    const texts = {
      keep: L('Keep this entry as a normal server of its owner? The link to the app stays removed.', 'Diesen Eintrag als normalen Server seines Besitzers behalten? Die Verknüpfung zur App bleibt gelöst.'),
      remove: L('Remove the old server entry and the installation entry from UPC? The Proxmox guest is not touched.', 'Alten Server-Eintrag und Installationseintrag aus UPC entfernen? Der Proxmox-Gast wird nicht verändert.'),
      relink: L('Link the installation to this guest again? Only do this if the guest really is the app container.', 'Installation wieder mit diesem Gast verknüpfen? Nur wenn der Gast wirklich der App-Container ist.'),
      dismiss: L('Close the warning without a change?', 'Warnung ohne Änderung schließen?')
    };
    const title = `VMID ${warning.vmid} · ${warning.deployment?.appName || ''}`;
    if (!(await portalConfirm(`${title}\n\n${texts[action]}`, { danger: action === 'remove' }))) return;
    setBusy(warning.id);
    setError('');
    try {
      await adminApi.resolveAppLinkWarning(warning.id, action);
      await load();
      if (onChanged) onChanged();
    } catch (err) {
      setError(translateMessage(getErrorMessage(err, L('The action failed.', 'Die Aktion ist fehlgeschlagen.'))));
    } finally {
      setBusy(0);
    }
  };

  if (!warnings.length) return null;

  return (
    <SectionCard
      className="alw-card"
      title={L('App links to check', 'App-Verknüpfungen prüfen')}
      subtitle={L('A container ID of a deleted app was given to another guest, or an app container is missing in Proxmox. Only administrators can change this.', 'Eine Container-ID einer gelöschten App wurde an einen anderen Gast vergeben, oder ein App-Container fehlt in Proxmox. Nur Administratoren können das ändern.')}
    >
      {error ? <InlineNotice tone="danger" persistent>{error}</InlineNotice> : null}
      <div className="alw-list">
        {warnings.map((warning) => {
          const reused = warning.kind === 'vmid_reused';
          const resource = warning.resource || {};
          const deployment = warning.deployment || {};
          const owner = warning.owner || {};
          const done = reused
            ? (warning.resourceHidden
              ? L('UPC removed the link. The entry is hidden from users until you decide.', 'UPC hat die Verknüpfung gelöst. Der Eintrag ist für Benutzer ausgeblendet, bis du entscheidest.')
              : L('UPC removed the link. The guest now shows as a server.', 'UPC hat die Verknüpfung gelöst. Der Gast erscheint jetzt als Server.'))
            : L('Nothing was changed. Remove the entries if the container was deleted on purpose.', 'Es wurde nichts geändert. Entferne die Einträge, wenn der Container absichtlich gelöscht wurde.');
          return (
            <article key={warning.id} className="alw-row">
              <div className="alw-head">
                <span className="patch-badge tone-warning">{reused ? L('VMID reused', 'VMID neu vergeben') : L('Container missing', 'Container fehlt')}</span>
                <strong>
                  {reused
                    ? L(`VMID ${warning.vmid} no longer belongs to the app ${deployment.appName}`, `VMID ${warning.vmid} gehört nicht mehr zur App ${deployment.appName}`)
                    : L(`The container of the app ${deployment.appName} (VMID ${warning.vmid}) no longer exists`, `Der Container der App ${deployment.appName} (VMID ${warning.vmid}) existiert nicht mehr`)}
                </strong>
                <small>{formatDate(warning.createdAt, de)}</small>
              </div>
              <div className="alw-grid">
                <Field label={L('Resource', 'Ressource')}>
                  {`#${resource.id || warning.resourceId || '?'} · VMID ${resource.vmid || warning.vmid}`}
                  {reused ? ` · ${resource.guestName || '?'} (${resource.guestType === 'qemu' ? 'VM' : 'LXC'})` : ` · ${resource.name || ''}`}
                  {resource.ip ? ` · ${resource.ip}` : ''}
                  {warning.clusterName ? ` · ${warning.clusterName}` : ''}
                </Field>
                <Field label={L('Installation', 'Installation')}>
                  {`#${deployment.id || warning.deploymentId || '?'} · ${deployment.appName || '?'} · ${deployment.createdBy || deployment.requestedBy || '?'} · ${formatDate(deployment.createdAt, de)}`}
                </Field>
                <Field label={L('Owner of the entry', 'Besitzer des Eintrags')}>
                  {owner.name || owner.group || (personal ? L('You', 'Du') : L('Nobody', 'Niemand'))}
                </Field>
                <Field label={L('Created', 'Erstellt')}>
                  {reused ? creationLabel(warning.creation, L) : L('App Store (container deleted outside UPC)', 'App Store (Container außerhalb von UPC gelöscht)')}
                </Field>
              </div>
              <p className="alw-note">{done}</p>
              <div className="alw-actions">
                <button type="button" className="btn-secondary" disabled={!!busy} onClick={() => act(warning, 'dismiss')}>{L('Dismiss', 'Schließen')}</button>
                {reused ? <button type="button" className="btn-secondary" disabled={!!busy || !warning.resourceExists || !warning.deploymentExists} onClick={() => act(warning, 'relink')}>{L('Undo', 'Rückgängig')}</button> : null}
                {reused && warning.resourceHidden ? <button type="button" className="btn-secondary" disabled={!!busy} onClick={() => act(warning, 'keep')}>{L('Keep as server', 'Als Server behalten')}</button> : null}
                <button type="button" className="btn-primary" disabled={!!busy} onClick={() => act(warning, 'remove')}>{L('Remove link and entry', 'Link und Eintrag entfernen')}</button>
              </div>
            </article>
          );
        })}
      </div>
    </SectionCard>
  );
}
