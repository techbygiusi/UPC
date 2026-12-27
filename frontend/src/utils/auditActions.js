// 1.5.153: readable names for the actions of the audit log ("backup.snapshot.create").
// English: the words of the key with capital letters, as before. German: fixed texts for sign-in and
// password actions, everything else word by word. A word without an entry stays as it is, so a new
// action is still readable; add its words to WORDS.
const FIXED = {
  'auth.login': 'Anmeldung', 'auth.logout': 'Abmeldung', 'auth.login_failed': 'Anmeldung fehlgeschlagen',
  'auth.setup_denied': 'Ersteinrichtung abgelehnt', 'auth.mfa_failed': 'Zwei-Faktor-Code falsch',
  'auth.mfa_recovery_code_used': 'Wiederherstellungscode benutzt', 'auth.mfa_enabled': 'Zwei-Faktor-Anmeldung eingeschaltet',
  'auth.mfa_disabled': 'Zwei-Faktor-Anmeldung ausgeschaltet', 'auth.mfa_recovery_codes_regenerated': 'Wiederherstellungscodes neu erzeugt',
  'auth.password_changed': 'Passwort geändert', 'password.change': 'Passwort geändert', 'auth.password_reset_requested': 'Passwort-Link angefordert',
  'auth.password_reset_completed': 'Passwort neu gesetzt', 'auth.admin_mode_start': 'Admin-Modus gestartet',
  'auth.oidc_unlink': 'Pocket ID getrennt', 'auth.oidc_no_account': 'Pocket ID ohne Konto', 'auth.oidc_failed': 'Anmeldung mit Pocket ID fehlgeschlagen',
  'auth.session_revoked': 'Gerät abgemeldet', 'auth.sessions_revoked_others': 'Andere Geräte abgemeldet',
  'admin.portal_mode': 'Nutzung geändert', 'admin.portal_theme': 'Theme des Portals geändert', 'admin.security_policy.update': 'Anmeldesicherheit geändert',
  'admin.oidc.update': 'Pocket ID eingerichtet', 'admin.test_mail_sent': 'Testmail gesendet', 'user.test_mail_sent': 'Testmail gesendet',
  'template.sync': 'Vorlagen abgeglichen', 'template.cleanup': 'Vorlagen aufgeräumt', 'patches.check_all': 'Alle Updates geprüft',
  'patches.install_all': 'Alle Updates installiert', 'patches.user_install_all': 'Alle Updates installiert', 'patches.security': 'Einstellung der Sicherheitsupdates geändert',
  'power.hard-restart': 'Harter Neustart', 'resource.icon': 'Server Icon geändert', 'machine.display': 'Anzeige des Servers geändert',
  'home-board.update': 'Startseite geändert', 'home-board.share-link': 'Neuer Link für die Startseite',
  'provisioning.queue': 'Server erstellt', 'provisioning.clone': 'Server geklont', 'cluster.provisioning': 'Self-Service des Clusters geändert',
  'console.open': 'Konsole geöffnet', 'console.rdp': 'RDP-Sitzung geöffnet', 'console.open.ssh': 'SSH-Konsole geöffnet', 'console.open.vnc': 'VNC-Konsole geöffnet',
  'profile.features': 'Funktionen geändert', 'profile.search-actions': 'Aktionen in der Suche geändert', 'system.update.start': 'System-Update gestartet',
  'system.update.rollback': 'System-Update zurückgenommen', 'tiks.connector.key.issue': 'Tik-Schlüssel ausgestellt',
  'appstore.app.picture.add': 'Bild einer App hinzugefügt', 'appstore.app.picture.update': 'Bilder einer App geändert', 'appstore.app.picture.delete': 'Bild einer App gelöscht', 'appstore.app.feature': 'App ins Schaufenster', 'appstore.app.unfeature': 'App aus dem Schaufenster' // 1.5.158
};
const WORDS = {
  admin: 'Admin', appstore: 'App Store', app: 'App', apps: 'Apps', custom: 'eigene', source: 'Quelle', deploy: 'Installation', value: 'Wert', settings: 'Einstellungen',
  autoupdate: 'Auto-Update', linkwarning: 'Hinweis', files: 'Dateien', file: 'Datei', manager: 'Manager', upload: 'hochgeladen', config: 'Konfiguration', base: 'Basis', image: 'Image',
  resource: 'Server', machine: 'Server', publication: 'Öffentlicher Zugriff', public: 'Öffentliche', management: 'Verwaltungs', page: 'Seite', address: 'Adresse', share: 'Freigabe', link: 'Link',
  credential: 'Zugangsdaten', group: 'Gruppe', user: 'Benutzer', task: 'Aufgabe', cluster: 'Cluster', template: 'Vorlage', backup: 'Backup', backups: 'Backups', snapshot: 'Snapshot', schedule: 'Zeitplan',
  power: 'Server', patches: 'Updates', maintenance: 'Wartung', hermes: 'Orion', token: 'Token', ipam: 'IP-Adresse', rack: 'Rack', profile: 'Profil', avatar: 'Profilbild', email: 'E-Mail',
  ssh: 'SSH', key: 'Schlüssel', network: 'Netz', own: 'eigenes', firewall: 'Firewall', selfservice: 'Self-Service', health: 'Status', display: 'Anzeige', autostart: 'Autostart', ownership: 'Eigentum',
  tiks: 'Tiks', connector: 'Verbindung', portal: 'Portal', url: 'Adresse', fallback: 'Ersatzadresse', command: 'Befehl', chat: 'Chat', manage: 'Verwaltung', mode: 'Modus', mfa: 'Zwei-Faktor', test: 'Test', production: 'Produktiv',
  pangolin: 'Pangolin', billing: 'Abrechnung', service: 'Dienst', position: 'Position', bug: 'Fehler', report: 'Meldung',
  create: 'erstellt', created: 'erstellt', add: 'hinzugefügt', update: 'geändert', updated: 'geändert', edit: 'bearbeitet', save: 'gespeichert', delete: 'gelöscht', deleted: 'gelöscht', remove: 'entfernt', removed: 'entfernt',
  enable: 'eingeschaltet', disable: 'ausgeschaltet', verify: 'geprüft', unverify: 'nicht mehr geprüft', request: 'angefordert', retry: 'erneut versucht', cancel: 'abgebrochen', start: 'gestartet', stop: 'gestoppt', shutdown: 'heruntergefahren',
  reboot: 'neu gestartet', restart: 'neu gestartet', reset: 'zurückgesetzt', restore: 'wiederhergestellt', run: 'ausgeführt', sync: 'abgeglichen', synced: 'abgeglichen', reveal: 'angezeigt', export: 'exportiert', download: 'heruntergeladen',
  rename: 'umbenannt', mkdir: 'Ordner erstellt', copy: 'kopiert', move: 'verschoben', install: 'installiert', check: 'geprüft', open: 'geöffnet', resize: 'Größe geändert', transfer: 'übertragen', relink: 'neu verknüpft', prepare: 'vorbereitet',
  rotate: 'erneuert', repair: 'repariert', invited: 'eingeladen', adopt: 'übernommen', done: 'erledigt', reopen: 'wieder geöffnet', in: 'in', from: 'aus', progress: 'Bearbeitung'
};

export function auditActionLabel(action, language = 'en') {
  const key = String(action || '');
  const words = key.replace(/[._-]+/g, ' ').trim();
  if (language !== 'de') return words.replace(/\b\w/g, (letter) => letter.toUpperCase());
  if (FIXED[key]) return FIXED[key];
  // "admin.user_created": the area "admin" says nothing the page does not say already
  const parts = words.toLowerCase().split(' ').filter((word, index) => !(word === 'admin' && index === 0));
  const text = parts.map((word) => WORDS[word] || word).join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
