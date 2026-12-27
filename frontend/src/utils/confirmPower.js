import { portalConfirm } from '../services/confirm';

/** 1.5.158: stopping and restarting asks first (popup), starting does not. Resolves to true when it may go on. */
export async function confirmPower(action, name, de) {
  if (action === 'reboot') {
    return portalConfirm(de ? 'Offene Verbindungen brechen kurz ab.' : 'Open connections drop for a moment.', {
      title: de ? `${name} neu starten?` : `Restart ${name}?`, confirmLabel: de ? 'Neu starten' : 'Restart'
    });
  }
  if (action === 'stop' || action === 'shutdown') {
    return portalConfirm(de ? 'Alles, was darauf läuft, ist danach nicht mehr erreichbar, bis du wieder startest.' : 'Everything running on it is unavailable until you start it again.', {
      title: de ? `${name} stoppen?` : `Stop ${name}?`, confirmLabel: de ? 'Stoppen' : 'Stop', danger: true
    });
  }
  return true;
}
