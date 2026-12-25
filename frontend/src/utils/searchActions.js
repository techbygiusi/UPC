import { PlayIcon, RefreshIcon, StopIcon, CameraIcon, PlusIcon, ServerIcon } from '../components/Icons';
import { userApi, adminApi } from '../services/api';

// 1.5.149: actions straight from the portal search (Ctrl K). Each one that changes a machine asks first,
// in the row of the search (no popup). Switched off per account under User settings › Search
// ("Actions in the search"); the server can switch them off for everybody with SEARCH_ACTIONS=0.

const isApp = (resource) => Boolean(resource?.appStoreApp);
const running = (resource) => String(resource?.status || '').toLowerCase().includes('run');

/** Power and snapshot actions for the servers and apps of the user view. */
export function resourceActionItems({ resources = [], de, personalAdmin = false, onChanged }) {
  const items = [];
  for (const resource of resources) {
    if (!resource?.id) continue;
    const name = resource.name || `#${resource.containerId || resource.id}`;
    const canPower = resource?.capabilities?.canPower !== false;
    // where the machine is: Server (or Apps) › cluster › name, then its state
    const place = [isApp(resource) ? 'Apps' : 'Server', resource.clusterName || '', name].filter(Boolean).join(' › ');
    const path = `${place} · ${running(resource) ? (de ? 'läuft' : 'running') : (de ? 'gestoppt' : 'stopped')}`;
    const base = { group: 'action', description: path };
    const power = (action, done) => async () => {
      await userApi.powerAction(resource.id, action);
      window.setTimeout(() => onChanged?.(), 1500);
      return done;
    };
    if (canPower && !running(resource)) {
      items.push({ ...base, id: `act-start-${resource.id}`, icon: PlayIcon,
        label: de ? `${name} starten` : `Start ${name}`,
        keywords: `${name} start starten einschalten power on`,
        confirm: de ? `${name} jetzt starten?` : `Start ${name} now?`, verb: de ? 'Starten' : 'Start',
        run: power('start', de ? `${name} startet.` : `${name} is starting.`) });
    }
    if (canPower && running(resource)) {
      items.push({ ...base, id: `act-reboot-${resource.id}`, icon: RefreshIcon,
        label: de ? `${name} neu starten` : `Restart ${name}`,
        keywords: `${name} neu starten neustart restart reboot`,
        confirm: de ? `${name} jetzt neu starten? Offene Verbindungen brechen kurz ab.` : `Restart ${name} now? Open connections drop for a moment.`, verb: de ? 'Neu starten' : 'Restart',
        run: power('reboot', de ? `${name} startet neu.` : `${name} is restarting.`) });
      items.push({ ...base, id: `act-shutdown-${resource.id}`, icon: StopIcon, danger: true,
        label: de ? `${name} herunterfahren` : `Shut down ${name}`,
        keywords: `${name} herunterfahren ausschalten stoppen shutdown stop power off`,
        confirm: de ? `${name} jetzt herunterfahren?` : `Shut down ${name} now?`, verb: de ? 'Herunterfahren' : 'Shut down',
        run: power('shutdown', de ? `${name} fährt herunter.` : `${name} is shutting down.`) });
    }
    const vmid = resource.vmid || resource.containerId;
    const viaBackupCenter = personalAdmin && resource.clusterId && vmid;
    if (viaBackupCenter || resource.clusterBackupsEnabled) {
      items.push({ ...base, id: `act-snapshot-${resource.id}`, icon: CameraIcon,
        label: de ? `Snapshot von ${name} anlegen` : `Create snapshot of ${name}`,
        keywords: `${name} snapshot sichern sicherung backup anlegen erstellen create`,
        confirm: de ? `Snapshot von ${name} jetzt anlegen?` : `Create a snapshot of ${name} now?`, verb: de ? 'Snapshot anlegen' : 'Create snapshot',
        run: async () => {
          if (viaBackupCenter) await adminApi.guestSnapshotCreate(resource.clusterId, vmid, { name: '', description: de ? 'Aus der Suche' : 'From the search' });
          else await userApi.createSnapshot(resource.id);
          return de ? `Der Snapshot von ${name} wird angelegt.` : `The snapshot of ${name} is being created.`;
        } });
    }
  }
  return items;
}

/** Actions that open a dialog (no question first). */
export function openActionItems({ de, onCreate, onAddServer }) {
  return [
    ...(onCreate ? [{ id: 'act-new-container', group: 'action', icon: PlusIcon, label: de ? 'Neuer Container' : 'New container',
      description: de ? 'Server · öffnet den Dialog zum Erstellen' : 'Server · opens the create dialog',
      keywords: 'neu neuer container erstellen anlegen server new create lxc vm', onSelect: onCreate }] : []),
    ...(onAddServer ? [{ id: 'act-add-server', group: 'action', icon: ServerIcon, label: de ? 'Server hinzufügen' : 'Add server',
      description: de ? 'Server · vorhandene Maschine in UPC aufnehmen' : 'Server · add an existing machine to UPC',
      keywords: 'server hinzufügen add vorhanden existing maschine machine', onSelect: onAddServer }] : [])
  ];
}
