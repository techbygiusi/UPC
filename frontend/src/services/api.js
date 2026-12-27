import axios from 'axios';
import { contextHeader, isAdminContext, clearAdminContext, userStorageKey } from './portalContext';
import { readStoredLanguage } from '../components/LanguageSwitch';
import { translatePortalText } from '../i18n';

const configuredApiUrl = process.env.REACT_APP_API_URL || '';
const API_URL = configuredApiUrl.trim() || '/api';

// Absolute URL for API-served assets such as App Store logos (<img src>).
// 1.4.2: base URL for keepalive fetches (recordings).
export const API_BASE_URL = API_URL;

export function apiAssetUrl(path) {
  const value = String(path || '');
  if (!value || /^(data:|https?:)/i.test(value)) return value;
  return `${API_URL.replace(/\/+$/, '')}${value.startsWith('/') ? '' : '/'}${value}`;
}

const MESSAGE_TRANSLATIONS = {
  // 1.5.158: pictures of App Store apps
  'Pictures of this app come from its App Store Server': 'Die Bilder dieser App kommen von ihrem App Store Server.',
  'An app can have at most 5 pictures': 'Eine App kann höchstens 5 Bilder haben.',
  'The picture must be a PNG, JPEG or WebP image of at most 900 KB': 'Das Bild muss ein PNG-, JPEG- oder WebP-Bild mit höchstens 900 KB sein.',
  'Picture not found': 'Bild nicht gefunden.',
  'Picture added': 'Bild hinzugefügt.',
  'App shown in the highlight': 'App wird im Schaufenster gezeigt.',
  'App no longer shown in the highlight': 'App wird nicht mehr im Schaufenster gezeigt.',
  'Pictures saved': 'Bilder gespeichert.',
  'Picture deleted': 'Bild gelöscht.',
  'A picture of the App Store Server is not a PNG, JPEG or WebP image': 'Ein Bild des App Store Servers ist kein PNG-, JPEG- oder WebP-Bild.',
  // 1.5.158: node backups (beta)
  'Backup not found.': 'Das Backup wurde nicht gefunden.',
  'Choose a Backup Server and a datastore for the node backups first.': 'Wähle zuerst einen Backup Server und einen Datastore für die Node-Backups.',
  'Choose between 1 and 50 files or folders.': 'Wähle zwischen 1 und 50 Dateien oder Ordnern.',
  'Choose between 1 and 50 files or folders': 'Wähle zwischen 1 und 50 Dateien oder Ordnern',
  'Choose the Backup Server and the datastore and enter the token for the nodes before switching the schedule on.': 'Wähle den Backup Server und den Datastore und trage den Token für die Nodes ein, bevor du den Zeitplan einschaltest.',
  'Create the key first (Setup), then switch encryption on.': 'Erzeuge zuerst den Schlüssel (Einrichtung) und schalte dann die Verschlüsselung ein.',
  'Encryption is on, but this cluster has no key.': 'Die Verschlüsselung ist an, aber dieser Cluster hat keinen Schlüssel.',
  'Enter the token for the nodes first (Setup).': 'Trage zuerst den Token für die Nodes ein (Einrichtung).',
  'Invalid path.': 'Ungültiger Pfad.',
  'Invalid path': 'Ungültiger Pfad',
  'Node backups are switched off.': 'Die Node-Backups sind ausgeschaltet.',
  'Node backups need an https address of the Backup Server.': 'Node-Backups brauchen eine https-Adresse des Backup Servers.',
  'Node not found.': 'Der Node wurde nicht gefunden.',
  'Run not found.': 'Der Lauf wurde nicht gefunden.',
  'The file is too large for a preview. Download it instead.': 'Die Datei ist zu groß für eine Vorschau. Lade sie stattdessen herunter.',
  'The node returned no valid key.': 'Der Node hat keinen gültigen Schlüssel geliefert.',
  'The secret of the token is invalid.': 'Das Secret des Tokens ist ungültig.',
  'The token ID must look like user@realm!name.': 'Die Token-ID muss wie benutzer@realm!name aussehen.',
  'This backup has no node profile.': 'Dieses Backup hat keinen Steckbrief.',
  'This backup is encrypted, but UPC holds no key for this cluster.': 'Dieses Backup ist verschlüsselt, aber UPC hat keinen Schlüssel für diesen Cluster.',
  'This cluster already has a key. Backups made with it need exactly this key.': 'Dieser Cluster hat schon einen Schlüssel. Backups damit brauchen genau diesen Schlüssel.',
  'This cluster has no key.': 'Dieser Cluster hat keinen Schlüssel.',
  'This file is not in the backup.': 'Diese Datei ist nicht im Backup.',
  'The file is not part of this backup': 'Die Datei ist nicht Teil dieses Backups',
  'Only single files can be loaded this way': 'So lassen sich nur einzelne Dateien laden',
  'The file is larger than 500 KB. Restore it to the node instead.': 'Die Datei ist größer als 500 KB. Spiele sie stattdessen auf den Node zurück.',
  'The Tik did not answer.': 'Der Tik hat nicht geantwortet.',
  'The node could not test the connection.': 'Der Node konnte die Verbindung nicht testen.',
  'The key could not be created.': 'Der Schlüssel konnte nicht erzeugt werden.',
  'The node could not list the backup.': 'Der Node konnte das Backup nicht auflisten.',
  'The node could not read the file.': 'Der Node konnte die Datei nicht lesen.',
  'The Tik is offline.': 'Der Tik ist offline.',
  'The Portal was restarted while this ran; check the result on the Backup Server.': 'Das Portal wurde währenddessen neu gestartet; prüfe das Ergebnis auf dem Backup Server.',
  'Invalid node backup request': 'Ungültiger Node-Backup-Auftrag',
  'Invalid Backup Server target': 'Ungültiges Ziel auf dem Backup Server',
  'Invalid namespace': 'Ungültiger Namespace',
  'Invalid token': 'Ungültiger Token',
  'Invalid certificate fingerprint': 'Ungültiger Zertifikats-Fingerprint',
  'Invalid encryption key': 'Ungültiger Schlüssel',
  'Invalid backup time': 'Ungültige Sicherungszeit',
  'Invalid archive': 'Ungültiges Archiv',
  'Invalid restore target': 'Ungültiges Ziel',
  'The backup client did not answer in time': 'Der Backup-Client hat nicht rechtzeitig geantwortet',
  'proxmox-backup-client is not installed on this node (apt install proxmox-backup-client)': 'proxmox-backup-client ist auf diesem Node nicht installiert (apt install proxmox-backup-client)',
  'Restoring files from the Portal is disabled on this node (TIKS_ALLOW_NODE_RESTORE=0)': 'Das Zurückspielen aus dem Portal ist auf diesem Node abgeschaltet (TIKS_ALLOW_NODE_RESTORE=0)',
  'Node backups from the Portal are disabled on this node (TIKS_ALLOW_NODE_BACKUP=0)': 'Node-Backups aus dem Portal sind auf diesem Node abgeschaltet (TIKS_ALLOW_NODE_BACKUP=0)',
  'Restore test failed: the backup holds no file below /etc': 'Wiederherstellungs-Test fehlgeschlagen: das Backup enthält keine Datei unter /etc',
  'Nothing was restored; the chosen paths are not part of this backup': 'Nichts zurückgespielt; die gewählten Pfade sind nicht Teil dieses Backups',
  'A node backup or restore is already running on this node': 'Auf diesem Node läuft schon ein Backup oder ein Zurückspielen',
  // 1.5.158: start page (Dashboard)
  'This dashboard link is not shared (any more).': 'Dieser Dashboard-Link wird nicht (mehr) geteilt.',
  'The start page is switched off on this server (HOME_BOARD=0).': 'Die Startseite ist auf diesem Server abgeschaltet (HOME_BOARD=0).',
  'The preview could not be loaded.': 'Die Vorschau konnte nicht geladen werden.',
  // 1.5.158: servers without a cluster
  'Servers without a cluster are switched off': 'Server ohne Cluster sind auf diesem Server abgeschaltet (EXTERNAL_SERVERS=0).',
  'Enter the address of the server (IP or host name)': 'Gib die Adresse des Servers ein (IP oder Hostname).',
  'The address must be an IP address or a host name without http://': 'Die Adresse muss eine IP-Adresse oder ein Hostname ohne http:// sein.',
  'SSH port must be between 1 and 65535': 'Der SSH-Port muss zwischen 1 und 65535 liegen.',
  'Enter the SSH user name': 'Gib den SSH-Benutzernamen ein.',
  'The SSH user name contains invalid characters': 'Der SSH-Benutzername enthält ungültige Zeichen.',
  'Enter the SSH password': 'Gib das SSH-Passwort ein.',
  'Server not found': 'Server wurde nicht gefunden.',
  'Choose either a user or a group, not both': 'Wähle entweder einen Benutzer oder eine Gruppe, nicht beides.',
  'Add an SSH login with user name and password before opening the console': 'Hinterlege zuerst einen SSH-Login mit Benutzername und Passwort, dann geht die Konsole.',
  // 1.5.157: keyboard shortcuts (User settings)
  'This key combination cannot be used': 'Diese Tastenkombination geht nicht',
  // 1.5.156: editions that always share
  'This edition always runs in the mode "Share with friends"': 'Diese Edition läuft immer im Modus „Mit Freunden teilen“.',
  'The setup tour is switched off on this server (ONBOARDING=0)': 'Der Einrichtungs-Rundgang ist auf diesem Server abgeschaltet (ONBOARDING=0).',
  // 1.5.152: template management
  'Choose a template from the catalog': 'Wähle ein Template aus dem Katalog.',
  'This template is not in the Proxmox catalog of the nodes': 'Dieses Template steht nicht im Proxmox-Katalog der Nodes.',
  'Enter a valid download URL': 'Gib eine gültige Download-URL ein.',
  'The download URL must start with https://': 'Die Download-URL muss mit https:// beginnen.',
  'The file name may only contain letters, digits, dots, plus, minus and underscores': 'Der Dateiname darf nur Buchstaben, Ziffern, Punkte, Plus, Minus und Unterstriche enthalten.',
  'An ISO image needs a file name ending in .iso or .img': 'Ein ISO-Image braucht einen Dateinamen mit .iso oder .img am Ende.',
  'A CT archive needs a file name ending in .tar.gz, .tar.xz or .tar.zst': 'Ein CT-Archiv braucht einen Dateinamen mit .tar.gz, .tar.xz oder .tar.zst am Ende.',
  'The checksum must be a SHA-256 value (64 hex characters)': 'Die Prüfsumme muss ein SHA-256-Wert sein (64 Hex-Zeichen).',
  'This template is already being installed, copied or deleted. Wait until that job has finished.': 'Dieses Template wird gerade installiert, kopiert oder gelöscht. Warte, bis der Auftrag fertig ist.',
  'Only CT archives and ISO images can be copied': 'Nur CT-Archive und ISO-Images lassen sich kopieren.',
  'The template is missing in Proxmox': 'Das Template fehlt in Proxmox.',
  'This image lies on a shared storage and is available on every node': 'Dieses Image liegt auf einem geteilten Storage und ist auf jeder Node verfügbar.',
  'No online node has this image; use Sync from Proxmox': 'Keine Node, die online ist, hat dieses Image. Nutze „Sync from Proxmox“.',
  'Choose at least one node without this image': 'Wähle mindestens eine Node ohne dieses Image.',
  'Choose at least one template to delete': 'Wähle mindestens ein Template zum Löschen.',
  'None of the chosen templates can be deleted any more; they are in use or gone': 'Keines der gewählten Templates kann noch gelöscht werden, sie werden benutzt oder sind weg.',
  'The file did not arrive completely at the portal': 'Die Datei ist nicht vollständig im Portal angekommen.',
  'Checksum of the copied file does not match': 'Die Prüfsumme der kopierten Datei stimmt nicht.',
  'The Proxmox template catalog could not be read': 'Der Proxmox-Template-Katalog konnte nicht gelesen werden.',
  'The Proxmox task did not finish in time': 'Der Proxmox-Task ist nicht rechtzeitig fertig geworden.',
  'Cluster is required': 'Wähle einen Cluster.',
  // 1.5.149: addresses per server
  'Address must be a valid http:// or https:// URL': 'Die Adresse muss eine gültige http://- oder https://-Adresse sein.',
  'Address not found': 'Die Adresse wurde nicht gefunden.',
  'Address added': 'Die Adresse wurde hinzugefügt.',
  'Address removed': 'Die Adresse wurde entfernt.',
  'Open address saved': '„Öffnen“ nimmt jetzt diese Adresse.',
  // 1.5.149: actions in the search
  'Actions in the search are switched off on this server (SEARCH_ACTIONS=0)': 'Aktionen in der Suche sind auf diesem Server abgeschaltet (SEARCH_ACTIONS=0).',
  'The source did not answer in time.': 'Die Quelle hat nicht rechtzeitig geantwortet.', // 1.5.149 dashboard tiles
  'Not available': 'Nicht verfügbar',
  // 1.5.146: network, node, CT ID and options while creating a container
  "Self-service network range is not configured": "Für den Self-Service ist kein IP-Bereich eingetragen",
  "No IP pool is set for this cluster. Choose a static IP or DHCP, or set a pool under Self-Service.": "Für diesen Cluster ist kein IP-Pool eingetragen. Wähle eine statische IP oder DHCP, oder trage unter Self-Service einen Pool ein.",
  "Proxmox API capabilities could not be verified": "Die Rechte des Proxmox-API-Tokens konnten nicht geprüft werden",
  "The Proxmox API token is missing required self-service permissions": "Dem Proxmox-API-Token fehlen Rechte für den Self-Service",
  "Self-service VMID limits are not configured": "Für den Self-Service ist kein VMID-Bereich eingetragen",
  "Self-service RAM limit must allow at least 1 GB": "Das RAM-Limit des Self-Service muss mindestens 1 GB erlauben",
  "Bridge: letters, numbers, dot, dash or underscore, up to 15 characters.": "Bridge: Buchstaben, Zahlen, Punkt, Bindestrich oder Unterstrich, höchstens 15 Zeichen.",
  "VLAN ID must be a number between 1 and 4094.": "Die VLAN-ID muss eine Zahl zwischen 1 und 4094 sein.",
  "MTU must be a number between 576 and 65520.": "Die MTU muss eine Zahl zwischen 576 und 65520 sein.",
  "Enter up to 3 DNS servers.": "Gib höchstens 3 DNS-Server an.",
  "DNS servers must be IPv4 addresses.": "DNS-Server müssen IPv4-Adressen sein.",
  "Search domain is invalid.": "Die Suchdomäne ist ungültig.",
  "Please enter the IP address as IPv4, for example 192.168.20.50.": "Bitte gib die IP-Adresse als IPv4 an, zum Beispiel 192.168.20.50.",
  "Please enter the subnet mask as 255.255.255.0 or /24.": "Bitte gib die Subnetzmaske als 255.255.255.0 oder /24 an.",
  "Please enter the gateway as an IP address.": "Bitte gib das Gateway als IP-Adresse an.",
  "IP address and gateway must be different.": "IP-Adresse und Gateway müssen verschieden sein.",
  "The gateway is not in the same subnet as the IP address.": "Das Gateway liegt nicht im selben Subnetz wie die IP-Adresse.",
  "The IP address is the network or broadcast address of this subnet.": "Die IP-Adresse ist die Netz- oder Broadcast-Adresse dieses Subnetzes.",
  "CT ID must be a number between 100 and 999999999.": "Die CT-ID muss eine Zahl zwischen 100 und 999999999 sein.",
  "Node name is invalid.": "Der Node-Name ist ungültig.",
  "DHCP is not possible while the container firewall isolation is on (PERSONAL_FIREWALL=1).": "DHCP geht nicht, solange die Firewall-Isolation der Container an ist (PERSONAL_FIREWALL=1).",
  "Private DNS servers are not possible while the container firewall isolation is on (PERSONAL_FIREWALL=1).": "Private DNS-Server gehen nicht, solange die Firewall-Isolation der Container an ist (PERSONAL_FIREWALL=1).",
  "Another system update is already running": "Es läuft bereits eine andere System-Aktualisierung.",
  "Invalid host timezone": "Ungültige Host-Zeitzone.",
  "Upload a portal package before starting the portal update": "Lade zuerst ein Portal-Paket hoch.",
  "No uploaded portal package is ready": "Es ist kein hochgeladenes Portal-Paket bereit.",
  "Portal package is empty": "Das Portal-Paket ist leer.",
  "Portal package is too large": "Das Portal-Paket ist zu groß.",
  "Portal package must be a ZIP archive": "Das Portal-Paket muss eine ZIP-Datei sein.",
  "The ZIP does not look like a UPC package": "Die ZIP-Datei scheint kein UPC-Paket zu sein.",
  "Choose a portal version to roll back to": "Wähle eine Portal-Version für das Rollback aus.",
  "The selected rollback version was not found": "Die ausgewählte Rollback-Version wurde nicht gefunden.",
  "The selected portal version is already installed": "Die ausgewählte Portal-Version ist bereits installiert.",
  "The selected rollback package is no longer available on disk": "Das ausgewählte Rollback-Paket ist nicht mehr auf der Festplatte vorhanden.",
  "The selected portal package is no longer available": "Das ausgewählte Portal-Paket ist nicht mehr verfügbar.",
  "Host updater helper is not installed": "Der Host-Updater ist nicht installiert.",
  "Host updater helper is outdated": "Der Host-Updater ist veraltet.",
  "Another update is already running": "Es läuft bereits eine andere Aktualisierung.",
  "Invalid timezone": "Ungültige Zeitzone.",
  'Invalid email or password': 'E-Mail-Adresse oder Passwort ist falsch.',
  'Invalid email address': 'Bitte eine gültige E-Mail-Adresse eingeben.',
  'User with this email already exists': 'Ein Benutzer mit dieser E-Mail-Adresse existiert bereits.',
  'User not found': 'Benutzer wurde nicht gefunden.',
  'Unauthorized': 'Nicht angemeldet.',
  'Forbidden': 'Keine Berechtigung.',
  'Unsupported theme': 'Nicht unterstütztes Design.',
  'Setup has already been completed': 'Die Erstkonfiguration wurde bereits abgeschlossen.',
  'The remote desktop session has expired. Please log in again.': 'Die Remote-Desktop-Sitzung ist abgelaufen. Bitte melde dich erneut an.',
  // 1.4.197: security hardening
  'Enter the e-mail address and password of the existing administrator to continue the setup': 'Gib E-Mail-Adresse und Passwort des vorhandenen Administrators ein, um die Erstkonfiguration fortzusetzen.',
  'This password is too common. Please choose a different one.': 'Dieses Passwort ist zu verbreitet. Bitte wähle ein anderes.',
  'New password must be a text value': 'Das neue Passwort ist ungültig.',
  'New password must not exceed 200 characters': 'Das neue Passwort darf höchstens 200 Zeichen lang sein.',
  'Password must be a text value': 'Das Passwort ist ungültig.',
  'Password must not exceed 200 characters': 'Das Passwort darf höchstens 200 Zeichen lang sein.',
  'Admin password must be a text value': 'Das Admin-Passwort ist ungültig.',
  'Admin password must not exceed 200 characters': 'Das Admin-Passwort darf höchstens 200 Zeichen lang sein.',
  'The last administrator cannot be changed to a normal user': 'Der letzte Administrator kann nicht zum normalen Benutzer gemacht werden.',
  'The last administrator cannot be deleted': 'Der letzte Administrator kann nicht gelöscht werden.',
  'URL must start with http:// or https://': 'Die URL muss mit http:// oder https:// beginnen.',
  'URL contains invalid characters': 'Die URL enthält ungültige Zeichen.',
  'URL is not a valid address': 'Die URL ist keine gültige Adresse.',
  'URL is too long (max. 2000 characters)': 'Die URL ist zu lang (höchstens 2000 Zeichen).',
  'Too many attempts. Please try again later.': 'Zu viele Versuche. Bitte versuche es später erneut.',
  'Route not found': 'Diese Funktion wurde nicht gefunden.',
  'Setup wizard is required': 'Die Erstkonfiguration ist erforderlich.',
  'Invalid or expired token': 'Die Sitzung ist ungültig oder abgelaufen.',
  'Internal server error': 'Interner Serverfehler.',
  'Setup completed successfully': 'Erstkonfiguration erfolgreich abgeschlossen.',
  'Password changed successfully': 'Passwort erfolgreich geändert.',
  'Password reset successfully': 'Passwort erfolgreich zurückgesetzt.',
  'Password reset link sent to your email': 'Der Link zum Zurücksetzen des Passworts wurde per E-Mail versendet.',
  'If email exists, password reset link has been sent': 'Falls die E-Mail-Adresse existiert, wurde ein Link zum Zurücksetzen versendet.',
  'Logged out successfully': 'Erfolgreich abgemeldet.',
  'User deleted successfully': 'Benutzer erfolgreich gelöscht.',
  'Cluster deleted successfully': 'Cluster erfolgreich gelöscht.',
  'Assignment deleted successfully': 'Zuweisung erfolgreich gelöscht.',
  'Resource deleted successfully': 'Server erfolgreich entfernt.',
  'Resource, cluster, and user are required': 'Server, Cluster und Benutzer sind erforderlich.',
  'Resource not found': 'Server wurde nicht gefunden.',
  'Resource not accessible': 'Dieser Server ist nicht freigegeben.',
  'Selected Proxmox resource was not found': 'Der ausgewählte Proxmox-Server wurde nicht gefunden.',
  'Web link must start with http:// or https://': 'Der Weblink muss mit http:// oder https:// beginnen.',
  'Public link must start with http:// or https://': 'Die öffentliche Seite muss mit http:// oder https:// beginnen.',
  'Public page must start with http:// or https://': 'Die öffentliche Seite muss mit http:// oder https:// beginnen.',
  'Public page must be a valid URL': 'Die öffentliche Seite muss eine gültige URL sein.',
  'Public page URL is too long': 'Die URL der öffentlichen Seite ist zu lang.',
  'Only the assigned user can manage this public page': 'Nur der direkt zugewiesene Benutzer kann diese öffentliche Seite bearbeiten.',
  'Only the assigned user can manage publishing for this service': 'Nur der direkt zugewiesene Benutzer kann diesen Server veröffentlichen.',
  'Only self-created services can be published': 'Nur selbst erstellte Services können veröffentlicht werden.',
  'Only the assigned user can manage the public page for this service': 'Nur der direkt zugewiesene Benutzer kann die öffentliche Seite dieses Servers verwalten.',
  'Public page URL is required': 'Bitte gib eine URL für die öffentliche Seite ein.',
  'Public page URL must be a valid http:// or https:// URL': 'Die öffentliche Seite muss eine gültige URL mit http:// oder https:// sein.',
  'Public page URL must not contain login credentials': 'Die URL der öffentlichen Seite darf keine Anmeldedaten enthalten.',
  'Manual public page links are only available when Pangolin publishing is disabled': 'Manuelle Webseiten-Links sind nur verfügbar, wenn die Pangolin-Veröffentlichung deaktiviert ist.',
  'Public page saved': 'Die öffentliche Seite wurde gespeichert.',
  'Public page removed': 'Die öffentliche Seite wurde entfernt.',
  'Management page URL is required': 'Bitte gib eine URL für die Verwaltungsseite ein.',
  'Management page URL must be a valid http:// or https:// URL': 'Die Verwaltungsseite muss eine gültige URL mit http:// oder https:// sein.',
  'Management page URL must not contain login credentials': 'Die URL der Verwaltungsseite darf keine Anmeldedaten enthalten.',
  'Management page saved': 'Die Verwaltungsseite wurde gespeichert.',
  'Management page removed': 'Die Verwaltungsseite wurde entfernt.',
  'Only the assigned user can remove publishing for this service': 'Nur der direkt zugewiesene Benutzer kann die Veröffentlichung dieses Servers entfernen.',
  'Public publishing is not configured': 'Die Veröffentlichung ist vom Administrator noch nicht eingerichtet.',
  'Public publishing is disabled for this cluster': 'Die Veröffentlichung ist für diesen Cluster vom Administrator deaktiviert.',
  'No reachable IPv4 address was found for this service': 'Für diesen Server wurde keine erreichbare IPv4-Adresse gefunden.',
  'Subdomain is required': 'Bitte gib eine Subdomain ein.',
  'Subdomain may only contain lowercase letters, numbers and hyphens': 'Die Subdomain darf nur Kleinbuchstaben, Zahlen und Bindestriche enthalten.',
  'This subdomain is already in use': 'Diese Subdomain wird bereits verwendet.',
  'Publication not found': 'Die Veröffentlichung wurde nicht gefunden.',
  'The protocol of an existing publication cannot be changed': 'Das Protokoll einer bestehenden Veröffentlichung kann nicht geändert werden.',
  'This TCP public port is already in use': 'Dieser öffentliche TCP-Port wird bereits verwendet.',
  'This UDP public port is already in use': 'Dieser öffentliche UDP-Port wird bereits verwendet.',
  'Target port must be between 1 and 65535': 'Der Port muss zwischen 1 und 65535 liegen.',
  'Public port must be between 1 and 65535': 'Der öffentliche Port muss zwischen 1 und 65535 liegen.',
  'Public access added': 'Der öffentliche Zugriff wurde hinzugefügt.',
  'Public access saved': 'Der öffentliche Zugriff wurde gespeichert.',
  'Public access removed': 'Der öffentliche Zugriff wurde entfernt.',
  'This subdomain is reserved by the administrator': 'Diese Subdomain ist vom Administrator reserviert.',
  'Manual public URLs are no longer supported. Use the publishing dialog.': 'Manuelle öffentliche URLs werden nicht mehr unterstützt. Verwende den Veröffentlichungsdialog.',
  'Pangolin settings updated successfully': 'Pangolin-Einstellungen erfolgreich gespeichert.',
  'Public access is disabled for this cluster': 'Der öffentliche Zugriff ist für diesen Cluster deaktiviert.',
  'Pangolin connection successful': 'Pangolin-Verbindung erfolgreich.',
  'Pangolin API hostname could not be resolved': 'Der Hostname der Pangolin API konnte nicht aufgelöst werden.',
  'Pangolin API refused the connection': 'Die Pangolin API hat die Verbindung abgelehnt.',
  'Pangolin API connection timed out': 'Zeitüberschreitung beim Verbinden mit der Pangolin API.',
  'Pangolin API TLS certificate could not be verified': 'Das TLS-Zertifikat der Pangolin API konnte nicht überprüft werden.',
  'Pangolin API URL must start with http:// or https://': 'Die Pangolin API URL muss mit http:// oder https:// beginnen.',
  'Pangolin API key is required': 'Der Pangolin API-Schlüssel ist erforderlich.',
  'Pangolin organization ID is required': 'Die Pangolin Organization ID ist erforderlich.',
  'Pangolin site ID is required': 'Die numerische Pangolin Site ID ist erforderlich.',
  'Pangolin domain ID is required': 'Die Pangolin Domain ID ist erforderlich.',
  'Pangolin base domain is required': 'Die Pangolin-Basisdomain ist erforderlich.',
  'The configured Pangolin site was not found': 'Der konfigurierte Pangolin-Standort wurde nicht gefunden.',
  'The configured Pangolin domain was not found': 'Die konfigurierte Pangolin-Domain wurde nicht gefunden.',
  'The configured base domain does not match the selected Pangolin domain': 'Die Basisdomain stimmt nicht mit der ausgewählten Pangolin-Domain überein.',
  'TCP port ranges must stay within 20000-26000': 'TCP-Portbereiche müssen vollständig innerhalb von 20000-26000 liegen.',
  'UDP port ranges must stay within 20000-26000': 'UDP-Portbereiche müssen vollständig innerhalb von 20000-26000 liegen.',
  'Public TCP ports must be between 20000 and 26000': 'Öffentliche TCP-Ports müssen zwischen 20000 und 26000 liegen.',
  'Public UDP ports must be between 20000 and 26000': 'Öffentliche UDP-Ports müssen zwischen 20000 und 26000 liegen.',
  'Admin link must start with http:// or https://': 'Die Verwaltungsseite muss mit http:// oder https:// beginnen.',
  'Settings updated successfully': 'Einstellungen erfolgreich gespeichert.',
  'Email service not configured': 'Der E-Mail-Dienst ist noch nicht konfiguriert.',
  'Connection successful': 'Verbindung erfolgreich.',
  'Connection failed: unexpected Proxmox API response': 'Verbindung fehlgeschlagen: Unerwartete Antwort der Proxmox API.',
  'Setup is not complete yet. Please finish the initial configuration first.': 'Die Erstkonfiguration ist noch nicht abgeschlossen.',
  'Email and name are required': 'E-Mail-Adresse und Name sind erforderlich.',
  'Password must be at least 6 characters': 'Das Passwort muss mindestens 6 Zeichen lang sein.',
  'Invalid role': 'Ungültige Rolle.',
  'Cannot delete your own account': 'Du kannst dein eigenes Konto nicht löschen.',
  'Name, URL, and API token are required': 'Name, URL und API-Token sind erforderlich.',
  'Missing required fields': 'Pflichtfelder fehlen.',
  'Cluster not found': 'Cluster wurde nicht gefunden.',
  'Assignment not found': 'Zuweisung wurde nicht gefunden.',
  'SMTP host, port, user, and password are required': 'SMTP-Host, Port, Benutzer und Passwort sind erforderlich.',
  'SMTP port is invalid': 'Der SMTP-Port ist ungültig.',
  'Current and new password required': 'Aktuelles und neues Passwort sind erforderlich.',
  'Current password is incorrect': 'Das aktuelle Passwort ist falsch.',
  'New password must be at least 6 characters': 'Das neue Passwort muss mindestens 6 Zeichen lang sein.',
  'New password must be at least 8 characters': 'Das neue Passwort muss mindestens 8 Zeichen lang sein.',
  'Account temporarily locked. Try again later.': 'Konto vorübergehend gesperrt. Bitte später erneut versuchen.',
  'Too many login attempts. Please try again later.': 'Zu viele Anmeldeversuche. Bitte später erneut versuchen.',
  'Rate limit exceeded.': 'Zu viele Anfragen. Bitte kurz warten.',
  'Invalid power action': 'Ungültige Power-Aktion.',
  'Power management is not permitted for this cluster token': 'Der API-Token dieses Clusters erlaubt keine Power-Aktionen.',
  'Console access is not permitted for this cluster token': 'Der API-Token dieses Clusters erlaubt keinen Konsolen-Zugriff.',
  'Only the assigned user can manage the service IP': 'Nur der direkt zugewiesene Benutzer kann die Server-IP bearbeiten.',
  'Manual service IPs are only available for administrator-assigned QEMU VMs': 'Manuelle Server-IPs sind nur für vom Administrator zugewiesene QEMU-VMs verfügbar.',
  'The service IP must be a valid IPv4 address': 'Die Server-IP muss eine gültige IPv4-Adresse sein.',
  'The SSH port must be between 1 and 65535': 'Der SSH-Port muss zwischen 1 und 65535 liegen.',
  'Add SSH credentials with a username and password in the Credentials tab before opening the IP console': 'Hinterlege vor dem Öffnen der IP-Konsole im Tab Zugangsdaten einen SSH-Eintrag mit Benutzername und Passwort.',
  'SSH console credentials require a username and password': 'Für die SSH-Konsole werden Benutzername und Passwort benötigt.',
  'Service IP saved': 'Server-IP wurde gespeichert.',
  'Service IP removed': 'Server-IP wurde entfernt.',
  'Provisioning is not permitted for this cluster token': 'Der API-Token dieses Clusters erlaubt kein Erstellen von Maschinen.',
  'Provisioning is not fully configured for this cluster': 'Self-Service ist für diesen Cluster nicht vollständig konfiguriert.',
  'Credential not found': 'Zugangsdaten wurden nicht gefunden.',
  'Credential saved': 'Zugangsdaten gespeichert.',
  'Credential deleted': 'Zugangsdaten gelöscht.',
  'Label is required': 'Bitte eine Bezeichnung eingeben.',
  'Group not found': 'Gruppe wurde nicht gefunden.',
  'Group name is required': 'Bitte einen Gruppennamen eingeben.',
  'Group deleted successfully': 'Gruppe erfolgreich gelöscht.',
  'VMID range is invalid': 'Der VMID-Bereich ist ungültig.',
  'IP range or gateway is invalid': 'IP-Bereich oder Gateway ist ungültig.',
  'Hostname is invalid': 'Der Hostname ist ungültig (nur Kleinbuchstaben, Zahlen, Bindestriche).',
  'Template is invalid': 'Das Template ist ungültig.',
  'Template is not allowed': 'Dieses Template ist für den Self-Service nicht freigegeben.',
  'Template disk size exceeds the portal limit': 'Die Mindestgröße dieses Templates überschreitet das Portal-Limit.',
  'Prepared LXC templates require the Proxmox VM.Clone privilege': 'Für vorbereitete LXC-Templates benötigt der Proxmox-Token die Berechtigung VM.Clone.',
  'The node containing the prepared LXC template is not online': 'Die Node mit dem vorbereiteten LXC-Template ist nicht online.',
  'Prepared LXC template is no longer present on Proxmox': 'Das vorbereitete LXC-Template ist in Proxmox nicht mehr vorhanden.',
  'Template archive is no longer present on Proxmox': 'Das CT-Archiv ist in Proxmox nicht mehr vorhanden.',
  'No usable LXC storage found': 'Es wurde kein verwendbarer LXC-Speicher gefunden.',
  'At least one template must be allowed': 'Wähle mindestens ein CT-Template für den Self-Service aus.',
  'Community scripts are not available': 'Community Scripts sind nicht verfügbar. Verwende ein freigegebenes CT-Template.',
  'Provisioning firewall permission is missing': 'Dem Proxmox-Token fehlt VM.Config.Network für die verpflichtende Container-Isolation.',
  'Provisioning firewall audit permission is missing': 'Dem Proxmox-Token fehlt Sys.Audit zur Prüfung der Datacenter-Firewall.',
  'Proxmox datacenter firewall status could not be verified': 'Der Status der Proxmox-Datacenter-Firewall konnte nicht geprüft werden.',
  'Proxmox datacenter firewall is disabled': 'Die Proxmox-Datacenter-Firewall ist deaktiviert. Sie muss für den Self-Service aktiviert bleiben; das Portal schaltet sie nicht ab.',
  'No approved container template is currently available': 'Aktuell ist kein freigegebenes Container-Template verfügbar.',
  'Self-service is temporarily unavailable': 'Der Container-Self-Service ist vorübergehend nicht verfügbar.',
  'Self-service activation prerequisites could not be verified': 'Die Voraussetzungen zum Aktivieren des Self-Service konnten nicht geprüft werden.',
  'Container network isolation failed': 'Die Netzwerk-Isolation konnte nicht angewendet werden. Der Container wurde nicht gestartet.',
  'Self-service DNS servers must be public IPv4 addresses': 'Die Self-Service-DNS-Server müssen öffentliche IPv4-Adressen sein.',
  'Container network isolation failed and cleanup was unsuccessful': 'Die Netzwerk-Isolation ist fehlgeschlagen. Der gestoppte Container konnte nicht automatisch entfernt werden und muss in Proxmox geprüft werden.',
  'Root password must be at least 8 characters': 'Das Root-Passwort muss mindestens 8 Zeichen lang sein.',
  'No free IP address available in the configured range': 'Keine freie IP-Adresse im konfigurierten Bereich verfügbar.',
  'No online node available': 'Kein Node ist gerade online.',
  'Machine creation started': 'Maschine wird erstellt.',
  'Machine deleted': 'Maschine wurde gelöscht.',
  'Only self-created machines can be deleted by the user': 'Nur selbst erstellte Maschinen können gelöscht werden.',
  'Machine deletion is not permitted for this cluster token': 'Der API-Token dieses Clusters erlaubt kein Löschen von Maschinen.',
  'Power action started': 'Aktion wurde gestartet.',
  'ISO is invalid': 'Das ISO-Image ist ungültig.',
  'Container are not allowed on this cluster': 'Auf diesem Cluster sind keine Container erlaubt.',
  'VMs are not allowed on this cluster': 'Auf diesem Cluster sind keine VMs erlaubt.',
  'Provisioning updated': 'Self-Service-Konfiguration gespeichert.',
  'Admin-provided credentials cannot be edited': 'Vom Admin hinterlegte Zugangsdaten können nicht bearbeitet werden.',
  'Admin-provided credentials cannot be deleted': 'Vom Admin hinterlegte Zugangsdaten können nicht gelöscht werden.',
  'Administrator-provided service URLs are read-only': 'Vom Administrator hinterlegte Service-URLs sind schreibgeschützt.',
  'Administrator-provided management access is read-only': 'Vom Administrator hinterlegter Verwaltungszugriff ist schreibgeschützt.',
  'Administrator-provided access settings are read-only': 'Vom Administrator hinterlegte Zugriffseinstellungen sind schreibgeschützt.',
  'Administrator-provided service IP and SSH settings are read-only': 'Vom Administrator hinterlegte Service-IP- und SSH-Einstellungen sind schreibgeschützt.',
  'Website link must start with http:// or https://': 'Die Webseiten-URL muss mit http:// oder https:// beginnen.',
  'Management credential already exists': 'Für diese Verwaltungsseite sind bereits Zugangsdaten hinterlegt.',
  'Provisioning is not permitted for this cluster token': 'Der Proxmox-Token erlaubt keine Container-Erstellung.',
  'Maintenance title is required': 'Bitte einen Titel für die Wartung eingeben.',
  'Maintenance time window is invalid': 'Der Wartungszeitraum ist ungültig (Ende muss nach dem Beginn liegen).',
  'Maintenance severity is invalid': 'Die Wartungsstufe ist ungültig.',
  'Maintenance window not found': 'Das Wartungsfenster wurde nicht gefunden.',
  'Maintenance window created': 'Wartungsfenster wurde angelegt.',
  'Maintenance window updated': 'Wartungsfenster wurde aktualisiert.',
  'Maintenance window deleted': 'Wartungsfenster wurde gelöscht.',
  'Notification preferences updated': 'Benachrichtigungseinstellungen gespeichert.',
  'Test email sent': 'Test-E-Mail wurde versendet.',
  'Admin password must be at least 8 characters': 'Das Admin-Passwort muss mindestens 8 Zeichen lang sein.',
  'Password must be at least 8 characters': 'Das Passwort muss mindestens 8 Zeichen lang sein.',
  'Please select a valid location from the search results': 'Bitte einen gültigen Standort aus den Suchergebnissen auswählen.',
  'Location search failed': 'Standortsuche fehlgeschlagen.',
  'Invalid token purpose': 'Ungültiger Token-Zweck.',
  'Timed out while starting Proxmox node command': 'Zeitüberschreitung beim Starten des Proxmox-Node-Befehls.',
  'Name is required': 'Name ist erforderlich.',
  'No available Proxmox storage found on the selected node': 'Auf der ausgewählten Node wurde kein verfügbarer Proxmox-Speicher gefunden.',
  'Proxmox name, URL, and API token are required': 'Proxmox-Name, URL und API-Token sind erforderlich.',
  'Proxmox URL must start with http:// or https://': 'Die Proxmox-URL muss mit http:// oder https:// beginnen.',
  'Admin name, email, and password are required': 'Name, E-Mail-Adresse und Passwort für den Administrator sind erforderlich.',
  'Email and password required': 'E-Mail-Adresse und Passwort sind erforderlich.',
  'Email is required': 'E-Mail-Adresse ist erforderlich.',
  'Token and new password required': 'Token und neues Passwort sind erforderlich.',
  'Node name is invalid': 'Node-Name ist ungültig.',
  'Disk storage is not available on the selected Proxmox node': 'Der Disk-Storage ist auf der ausgewählten Proxmox-Node nicht verfügbar.',
  'This credential belongs to the user and cannot be viewed': 'Diese Zugangsdaten gehören dem Benutzer und können nicht angezeigt werden.',
  'This credential belongs to the user and cannot be edited': 'Diese Zugangsdaten gehören dem Benutzer und können nicht bearbeitet werden.',
  'This credential belongs to the user and cannot be deleted': 'Diese Zugangsdaten gehören dem Benutzer und können nicht gelöscht werden.',
  'Only Self-service services can be shared': 'Nur Self-Service-Services können freigegeben werden.',
  'Your role does not allow sharing this service': 'Deine Rolle erlaubt keine weiteren Freigaben.',
  'Only regular users can be invited to a service': 'Zu einem Service können nur normale Benutzer eingeladen werden.',
  'Please select a user': 'Bitte einen Benutzer auswählen.',
  'Invalid service role': 'Ungültige Rolle.',
  'The creator already has full access': 'Der Ersteller hat bereits vollständigen Zugriff.',
  'The current owner already has full access': 'Der aktuelle Eigentümer hat bereits vollständigen Zugriff.',
  'This user already has access to the service': 'Dieser Benutzer hat bereits Zugriff auf den Service.',
  'Service share not found': 'Die Service-Freigabe wurde nicht gefunden.',
  'Service access shared': 'Der Service wurde freigegeben.',
  'Service role updated': 'Die Rolle wurde aktualisiert.',
  'Service access removed': 'Die Service-Freigabe wurde entfernt.',
  'Only the current Self-service owner can transfer this service': 'Nur der aktuelle Eigentümer kann diesen Self-Service-Service übertragen.',
  'Only regular users can receive a transferred service': 'Ein Self-Service-Service kann nur an einen normalen Benutzer übertragen werden.',
  'You cannot transfer a service to yourself': 'Du kannst einen Service nicht an dich selbst übertragen.',
  'Invalid ownership transfer data': 'Die Daten für die Eigentumsübertragung sind ungültig.',
  'Service ownership transfer could not be verified': 'Die Eigentumsübertragung des Services konnte nicht verifiziert werden.',
  'Service ownership transferred': 'Der Service wurde vollständig übertragen.',
  'Your role does not allow changing allocated resources': 'Deine Rolle erlaubt keine Änderung der zugewiesenen Ressourcen.',
  'Self-service resize is currently available for LXC containers only': 'Die nachträgliche Self-Service-Ressourcenanpassung ist derzeit nur für LXC-Container verfügbar.',
  'Resource resizing is not permitted for this cluster token': 'Der Cluster-Token erlaubt keine Ressourcenanpassung.',
  'CPU, memory and storage values must be whole numbers': 'CPU, RAM und Speicher müssen als ganze Zahlen angegeben werden.',
  'Self-service resources can only be expanded, not reduced': 'Self-Service-Ressourcen können nur erweitert, nicht reduziert werden.',
  'Autostart is available for Self-service services only': 'Autostart ist nur für Self-Service-Services verfügbar.',
  'Your role does not allow changing automatic start': 'Deine Rolle erlaubt keine Änderung des automatischen Starts.',
  'Automatic start is not permitted for this cluster token': 'Der automatische Start ist mit dem aktuellen Cluster-Token nicht erlaubt.',
  'Automatic start must be enabled or disabled': 'Der automatische Start muss aktiviert oder deaktiviert werden.',
  'Resource allocation updated': 'Die Ressourcen wurden erweitert.',
  // 1.5.105: App Store Servers
  'Enter the address of the App Store Server': 'Gib die Adresse des App Store Servers ein.',
  'The address of the App Store Server is not valid': 'Die Adresse des App Store Servers ist ungültig.',
  'The address of the App Store Server must start with http:// or https://': 'Die Adresse des App Store Servers muss mit http:// oder https:// beginnen.',
  'This address is not a UPC App Store Server catalog': 'Unter dieser Adresse liegt kein Katalog eines UPC App Store Servers.',
  'This App Store Server is already added': 'Dieser App Store Server ist schon eingetragen.',
  'App Store Server not found': 'Der App Store Server wurde nicht gefunden.',
  'App Store Server added': 'App Store Server hinzugefügt.',
  'App Store Server saved': 'App Store Server gespeichert.',
  'App Store Server removed': 'App Store Server entfernt.',
  'App Store Server synchronised': 'App Store Server geladen.',
  'App Store Servers are switched off (APP_STORE_SOURCES=0)': 'App Store Server sind ausgeschaltet (APP_STORE_SOURCES=0).',
  'One of your own apps already uses this short name': 'Eine deiner eigenen Apps nutzt diesen Kurznamen schon.',
  'Another App Store Server already provides an app with this short name': 'Ein anderer App Store Server liefert schon eine App mit diesem Kurznamen.',
  // 1.5.127: themes
  'The theme is set by the administrator': 'Das Theme legt der Administrator fest.',
  'Custom theme missing': 'Das eigene Theme fehlt.'
};

export function translateMessage(message) {
  if (!message) return '';
  const language = readStoredLanguage();

  if (language !== 'de') {
    return translatePortalText(message, 'en');
  }

  if (MESSAGE_TRANSLATIONS[message]) return MESSAGE_TRANSLATIONS[message];
  // 1.5.146: messages with a value inside
  let match = message.match(/^CT ID (\d+) is already in use$/);
  if (match) return `Die CT-ID ${match[1]} ist bereits belegt.`;
  match = message.match(/^IP address ([0-9.]+) is already in use$/);
  if (match) return `Die IP-Adresse ${match[1]} ist bereits belegt.`;
  match = message.match(/^The selected image is not on node (\S+)$/);
  if (match) return `Das gewählte Image liegt nicht auf der Node ${match[1]}.`;
  match = message.match(/^Node (\S+) is not online$/);
  if (match) return `Die Node ${match[1]} ist nicht online.`;

  if (message.startsWith('The App Store Server is not reachable (')) return message.replace('The App Store Server is not reachable', 'Der App Store Server ist nicht erreichbar');
  if (message.startsWith('The App Store Server answered with ')) return message.replace('The App Store Server answered with ', 'Der App Store Server antwortete mit ') + '.';
  if (message.startsWith('Connection failed with HTTP')) {
    return message.replace('Connection failed with HTTP', 'Verbindung fehlgeschlagen mit HTTP');
  }
  if (message.startsWith('Connection failed:')) {
    return message.replace('Connection failed:', 'Verbindung fehlgeschlagen:');
  }
  if (message.startsWith('Failed to connect to Proxmox:')) {
    return message.replace('Failed to connect to Proxmox:', 'Proxmox-Verbindung fehlgeschlagen:');
  }
  if (message.startsWith('Proxmox test failed:')) {
    return message.replace('Proxmox test failed:', 'Proxmox-Test fehlgeschlagen:');
  }
  if (message.startsWith('SMTP test failed:')) {
    return message.replace('SMTP test failed:', 'SMTP-Test fehlgeschlagen:');
  }
  if (message.startsWith('Prepared LXC template requires at least ')) {
    return message.replace('Prepared LXC template requires at least ', 'Das vorbereitete LXC-Template benötigt mindestens ').replace(' GB disk space', ' GB Speicherplatz');
  }

  return translatePortalText(message, 'de');
}

// 1.4.199: what went wrong and what to do next, for failures that carry no message of the
// portal itself (no connection, timeout, an answer of the proxy instead of the backend).
// Before, the raw text of the HTTP library was shown ("Request failed with status code 502").
function transportReason(error) {
  const de = readStoredLanguage() === 'de';
  const pick = (german, english) => (de ? german : english);
  const status = Number(error?.response?.status) || 0;
  if (!error?.response) {
    if (error?.code === 'ERR_CANCELED') return '';
    if (error?.code === 'ECONNABORTED' || /timeout/i.test(String(error?.message || ''))) {
      return pick('Das Portal hat nicht rechtzeitig geantwortet. Bitte versuche es gleich noch einmal.', 'The portal did not answer in time. Please try again in a moment.');
    }
    if (error?.code === 'ERR_NETWORK' || error?.message === 'Network Error' || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      return pick('Das Portal ist nicht erreichbar. Prüfe deine Internetverbindung und versuche es erneut.', 'The portal cannot be reached. Check your internet connection and try again.');
    }
    return '';
  }
  if (status === 413) return pick('Die Datei oder Anfrage ist zu groß.', 'The file or request is too large.');
  if (status === 429) return pick('Zu viele Anfragen in kurzer Zeit. Bitte warte einen Moment und versuche es erneut.', 'Too many requests in a short time. Please wait a moment and try again.');
  if (status === 403) return pick('Dafür fehlt dir die Berechtigung.', 'You do not have permission for this.');
  if (status === 404) return pick('Der Eintrag wurde nicht gefunden. Lade die Seite neu, falls er gerade geändert wurde.', 'The entry was not found. Reload the page in case it was just changed.');
  if (status === 408 || status === 504) return pick('Das Portal hat nicht rechtzeitig geantwortet. Bitte versuche es gleich noch einmal.', 'The portal did not answer in time. Please try again in a moment.');
  if (status === 502 || status === 503) return pick('Der Portal-Dienst startet gerade neu oder ist kurz nicht erreichbar. Bitte versuche es in einer Minute erneut.', 'The portal service is restarting or briefly unavailable. Please try again in a minute.');
  if (status >= 500) return pick('Im Portal ist ein unerwarteter Fehler aufgetreten. Bitte versuche es erneut. Bleibt der Fehler, informiere den Administrator.', 'An unexpected error occurred in the portal. Please try again. If it persists, inform the administrator.');
  return '';
}

// Text of the HTTP library that says nothing to a user.
const LIBRARY_MESSAGE = /^(Request failed with status code \d+|Network Error|timeout of \d+ms exceeded|Request aborted|canceled)$/i;

export function getErrorMessage(error, fallback = 'Ein Fehler ist aufgetreten.') {
  const serverMessage = error?.response?.data?.message;
  if (typeof serverMessage === 'string' && serverMessage.trim()) return translateMessage(serverMessage) || fallback;
  const reason = transportReason(error);
  const translatedFallback = translateMessage(fallback) || fallback;
  if (reason) return fallback ? `${translatedFallback} ${reason}` : reason;
  const own = String(error?.message || '');
  if (own && !LIBRARY_MESSAGE.test(own)) return translateMessage(own) || translatedFallback;
  return translatedFallback;
}

function fileHeaders() {
  try { return { 'X-Portal-Api-Base': new URL(API_URL, window.location.origin).href.replace(/\/+$/, '') }; }
  catch (_) { return {}; }
}

// 1.4.0: the session lives in an HttpOnly cookie (not readable by scripts).
// X-Portal-Request marks requests from the portal itself (CSRF guard).
const apiClient = axios.create({
  baseURL: API_URL,
  withCredentials: true,
  headers: { 'Content-Type': 'application/json', 'X-Portal-Request': '1' }
});
try { localStorage.removeItem('token'); } catch (_) { /* storage unavailable */ }

// 1.5.17: every request says whether it comes from the admin mode tab.
apiClient.interceptors.request.use((config) => {
  config.headers = config.headers || {};
  config.headers['X-Portal-Context'] = contextHeader();
  return config;
});

// 1.4.199: connection state for the hint "portal not reachable" (components/ConnectionBanner.jsx).
// Two failed requests in a row without an answer of the portal (no network, 502/503/504 of the
// proxy) count as "offline"; the next answer of the portal ends it.
let transportFailures = 0;
let reportedOffline = false;
function trackConnection(error) {
  const status = Number(error?.response?.status) || 0;
  const unreachable = error ? ((!error.response && error.code !== 'ERR_CANCELED') || [502, 503, 504].includes(status)) : false;
  if (unreachable) {
    transportFailures += 1;
    if (transportFailures >= 2 && !reportedOffline) { reportedOffline = true; window.dispatchEvent(new CustomEvent('portal-connection', { detail: { online: false } })); }
    return;
  }
  if (error && !error.response) return; // cancelled request: says nothing
  transportFailures = 0;
  if (reportedOffline) { reportedOffline = false; window.dispatchEvent(new CustomEvent('portal-connection', { detail: { online: true } })); }
}

apiClient.interceptors.response.use(
  (response) => { trackConnection(null); return response; },
  (error) => {
    trackConnection(error);
    const isSetupRoute = window.location.pathname.startsWith('/setup');
    const requestUrl = String(error.config?.url || '');
    // Wrong passwords / codes in auth forms are answered with 401 too – only an
    // ended session sends the user back to the login page.
    const isAuthFormRequest = requestUrl.startsWith('/auth/') && !requestUrl.startsWith('/auth/verify') && !requestUrl.startsWith('/auth/sessions') && !requestUrl.startsWith('/auth/mfa/status');
    const serverMessage = error.response?.data?.message;

    if (error.response?.status === 401 && !isSetupRoute && !isAuthFormRequest) {
      if (isAdminContext()) {
        // 1.5.17: the admin mode ended (logout, user session ended, switched off): back to the own account.
        try { localStorage.removeItem(userStorageKey()); } catch (_) { /* storage unavailable */ }
        clearAdminContext();
        window.location.href = '/dashboard?admin_mode=ended';
      } else {
        localStorage.removeItem('user');
        if (!window.location.pathname.startsWith('/login')) window.location.href = '/login';
      }
    }

    if (error.response?.status === 403 && error.response?.data?.code === 'MFA_SETUP_REQUIRED') {
      window.dispatchEvent(new CustomEvent('portal-mfa-required'));
    }

    if (error.response?.status === 403 && serverMessage === 'Setup wizard is required') {
      window.location.href = '/setup';
    }

    if (error.response?.data?.message) {
      // 1.5.3: the untranslated text stays available for code that has to tell cases apart.
      error.response.data.rawMessage = error.response.data.message;
      error.response.data.message = translateMessage(error.response.data.message);
    }

    return Promise.reject(error);
  }
);

export const authApi = {
  setupRequired: () => apiClient.get('/auth/setup-required'),
  setup: (data) => apiClient.post('/auth/setup', data),
  setupTestSmtp: (data) => apiClient.post('/auth/setup/test-smtp', data),
  setupTestProxmox: (data) => apiClient.post('/auth/setup/test-proxmox', data),
  login: (email, password, preferredLanguage) => apiClient.post('/auth/login', { email, password, preferredLanguage }),
  verify: () => apiClient.get('/auth/verify'),
  // 1.5.17: admin mode (own tab)
  adminModeTicket: () => apiClient.post('/auth/admin-mode/ticket', {}),
  adminModeStart: (ticket) => apiClient.post('/auth/admin-mode/start', { ticket }),
  // 1.4.186: single sign-on (Pocket ID)
  oidcInfo: () => apiClient.get('/auth/oidc/info'),
  oidcLinkState: () => apiClient.get('/auth/oidc/link'),
  oidcLinkStart: () => apiClient.post('/auth/oidc/link-start'),
  oidcUnlink: () => apiClient.delete('/auth/oidc/link'),
  logout: () => apiClient.post('/auth/logout'),
  changePassword: (currentPassword, newPassword) => apiClient.post('/auth/change-password', { currentPassword, newPassword }),
  forgotPassword: (email, preferredLanguage) => apiClient.post('/auth/forgot-password', { email, preferredLanguage }),
  resetPassword: (token, newPassword) => apiClient.post('/auth/reset-password', { token, newPassword }),
  // 1.4.161: invitation link of a new user
  getInvite: (token) => apiClient.get('/auth/invite', { params: { token } }),
  acceptInvite: (token, newPassword) => apiClient.post('/auth/accept-invite', { token, newPassword }),
  // 1.4.0: two-factor authentication and signed-in devices.
  mfaLogin: (mfaToken, code) => apiClient.post('/auth/mfa/login', { mfaToken, code }),
  mfaStatus: () => apiClient.get('/auth/mfa/status'),
  mfaSetup: () => apiClient.post('/auth/mfa/setup', {}),
  mfaEnable: (code) => apiClient.post('/auth/mfa/enable', { code }),
  mfaDisable: (password, code) => apiClient.post('/auth/mfa/disable', { password, code }),
  mfaRecoveryCodes: (code) => apiClient.post('/auth/mfa/recovery-codes', { code }),
  getSessions: () => apiClient.get('/auth/sessions'),
  revokeSession: (id) => apiClient.delete(`/auth/sessions/${encodeURIComponent(id)}`),
  revokeOtherSessions: () => apiClient.post('/auth/sessions/revoke-others', {})
};

// 1.5.158: id of a server without a cluster in the form "ext-<id>" (console route), otherwise ''
export function externalId(value) {
  const match = /^ext-(\d+)$/.exec(String(value || ''));
  return match ? match[1] : '';
}

export const adminApi = {
  setResourceIcon: (id, icon) => apiClient.put(`/admin/resources/${encodeURIComponent(id)}/icon`, { icon }), // 1.5.120
  // 1.5.113: system update (GitHub releases, update and rollback through the updater)
  getHostStatus: () => apiClient.get('/admin/host-status'), // 1.5.157
  getSystemUpdate: (refresh = false) => apiClient.get('/admin/system-update', { params: refresh ? { refresh: 1 } : {} }),
  startSystemUpdate: (version) => apiClient.post('/admin/system-update/update', { version }),
  startSystemRollback: (version) => apiClient.post('/admin/system-update/rollback', { version }),
  // 1.5.96: patch management (Proxmox nodes and Linux VMs)
  getPatches: () => apiClient.get('/admin/patches'),
  checkPatches: () => apiClient.post('/admin/patches/check', {}),
  setPatchSecurity: (settings) => apiClient.put('/admin/patches/security', settings), // 1.5.100
  // 1.5.102: Proxmox Backup Server and backup center
  // 1.5.158: node backups (beta)
  nodeBackups: (clusterId) => apiClient.get(`/admin/node-backups/${clusterId}`),
  nodeBackupDatastores: (clusterId, serverId) => apiClient.get(`/admin/node-backups/${clusterId}/datastores/${serverId}`),
  nodeBackupSave: (clusterId, input) => apiClient.put(`/admin/node-backups/${clusterId}/config`, input),
  nodeBackupTest: (clusterId) => apiClient.post(`/admin/node-backups/${clusterId}/test`, {}, { timeout: 120000 }),
  nodeBackupKeyCreate: (clusterId) => apiClient.post(`/admin/node-backups/${clusterId}/key`, {}, { timeout: 120000 }),
  nodeBackupKeyConfirm: (clusterId) => apiClient.post(`/admin/node-backups/${clusterId}/key/confirm`, {}),
  nodeBackupKeyDownload: (clusterId) => apiClient.get(`/admin/node-backups/${clusterId}/key/download`, { responseType: 'blob' }),
  nodeBackupRun: (clusterId, node) => apiClient.post(`/admin/node-backups/${clusterId}/run`, node ? { node } : {}),
  nodeBackupRunState: (clusterId, runId) => apiClient.get(`/admin/node-backups/${clusterId}/runs/${runId}`),
  nodeBackupFiles: (clusterId, node, params) => apiClient.get(`/admin/node-backups/${clusterId}/nodes/${encodeURIComponent(node)}/files`, { params, timeout: 200000 }),
  nodeBackupPreview: (clusterId, node, params) => apiClient.get(`/admin/node-backups/${clusterId}/nodes/${encodeURIComponent(node)}/preview`, { params, timeout: 200000 }),
  nodeBackupDownload: (clusterId, node, params) => apiClient.get(`/admin/node-backups/${clusterId}/nodes/${encodeURIComponent(node)}/download`, { params, responseType: 'blob', timeout: 0 }),
  nodeBackupRestore: (clusterId, node, input) => apiClient.post(`/admin/node-backups/${clusterId}/nodes/${encodeURIComponent(node)}/restore`, input, { timeout: 0 }),
  nodeBackupRestoreTest: (clusterId, node, time) => apiClient.post(`/admin/node-backups/${clusterId}/nodes/${encodeURIComponent(node)}/test`, { time }, { timeout: 0 }),
  pbsServers: () => apiClient.get('/admin/pbs'),
  pbsUpdates: () => apiClient.get('/admin/pbs-updates'),
  getTiksFallback: () => apiClient.get('/admin/tiks-fallback'),
  setTiksFallback: (url) => apiClient.put('/admin/tiks-fallback', { url }),
  getTiksPortalUrl: () => apiClient.get('/admin/tiks-portal-url'),
  setTiksPortalUrl: (url) => apiClient.put('/admin/tiks-portal-url', { url }),
  pbsTest: (input) => apiClient.post('/admin/pbs/test', input),
  pbsSave: (input, id) => (id ? apiClient.put(`/admin/pbs/${id}`, input) : apiClient.post('/admin/pbs', input)),
  pbsDelete: (id) => apiClient.delete(`/admin/pbs/${id}`),
  pbsOverview: (id) => apiClient.get(`/admin/pbs/${id}/overview`),
  pbsGc: (id, store) => apiClient.post(`/admin/pbs/${id}/datastores/${encodeURIComponent(store)}/gc`, {}),
  pbsVerify: (id, store, input = {}) => apiClient.post(`/admin/pbs/${id}/datastores/${encodeURIComponent(store)}/verify`, input),
  pbsPrune: (id, store, input) => apiClient.post(`/admin/pbs/${id}/datastores/${encodeURIComponent(store)}/prune`, input),
  backupCenterClusters: () => apiClient.get('/admin/backup-center'),
  backupCenter: (clusterId) => apiClient.get(`/admin/backup-center/${clusterId}`),
  backupJobSave: (clusterId, input, jobId) => (jobId ? apiClient.put(`/admin/backup-center/${clusterId}/jobs/${encodeURIComponent(jobId)}`, input) : apiClient.post(`/admin/backup-center/${clusterId}/jobs`, input)),
  backupJobEnabled: (clusterId, jobId, enabled) => apiClient.put(`/admin/backup-center/${clusterId}/jobs/${encodeURIComponent(jobId)}`, { enabled }),
  backupJobDelete: (clusterId, jobId) => apiClient.delete(`/admin/backup-center/${clusterId}/jobs/${encodeURIComponent(jobId)}`),
  backupJobRun: (clusterId, jobId) => apiClient.post(`/admin/backup-center/${clusterId}/jobs/${encodeURIComponent(jobId)}/run`, {}),
  backupNow: (clusterId, input) => apiClient.post(`/admin/backup-center/${clusterId}/backup-now`, input),
  backupDelete: (clusterId, input) => apiClient.post(`/admin/backup-center/${clusterId}/backups/delete`, input),
  backupUpdate: (clusterId, input) => apiClient.put(`/admin/backup-center/${clusterId}/backups`, input),
  backupRestore: (clusterId, input) => apiClient.post(`/admin/backup-center/${clusterId}/restore`, input),
  guestSnapshots: (clusterId, vmid) => apiClient.get(`/admin/backup-center/${clusterId}/guests/${vmid}/snapshots`),
  guestSnapshotCreate: (clusterId, vmid, input) => apiClient.post(`/admin/backup-center/${clusterId}/guests/${vmid}/snapshots`, input),
  guestSnapshotRollback: (clusterId, vmid, name, input = {}) => apiClient.post(`/admin/backup-center/${clusterId}/guests/${vmid}/snapshots/${encodeURIComponent(name)}/rollback`, input),
  guestSnapshotDelete: (clusterId, vmid, name) => apiClient.delete(`/admin/backup-center/${clusterId}/guests/${vmid}/snapshots/${encodeURIComponent(name)}`),
  attachPbs: (clusterId, input) => apiClient.post(`/admin/backup-center/${clusterId}/attach-pbs`, input),
  backupTaskLog: (clusterId, node, upid) => apiClient.get(`/admin/backup-center/${clusterId}/tasks/${encodeURIComponent(node)}/${encodeURIComponent(upid)}`),
  patchInstallAll: (group) => apiClient.post(`/admin/patches/install-all/${encodeURIComponent(group)}`, {}), // 1.5.146
  patchAction: (kind, clusterId, id, action) => apiClient.post(`/admin/patches/${encodeURIComponent(kind)}/${encodeURIComponent(clusterId)}/${encodeURIComponent(id)}/${encodeURIComponent(action)}`, {}),
  getUsers: () => apiClient.get('/admin/users'),
  createUser: (data) => apiClient.post('/admin/users', data),
  resendUserInvite: (userId) => apiClient.post(`/admin/users/${userId}/invite`, {}),
  updateUser: (userId, data) => apiClient.put(`/admin/users/${userId}`, data),
  deleteUser: (userId) => apiClient.delete(`/admin/users/${userId}`),
  resetUserMfa: (userId) => apiClient.post(`/admin/users/${userId}/mfa-reset`, {}),
  getSecurityPolicy: () => apiClient.get('/admin/security-policy'),
  getOidcSettings: () => apiClient.get('/admin/oidc-settings'),
  saveOidcSettings: (data) => apiClient.put('/admin/oidc-settings', data),
  testOidcSettings: (data) => apiClient.post('/admin/oidc-settings/test', data),
  updateSecurityPolicy: (data) => apiClient.put('/admin/security-policy', data),
  getClusters: () => apiClient.get('/admin/clusters'),
  getTiksConnectorStatus: (clusterId, node) => apiClient.get(`/admin/clusters/${clusterId}/tiks-connector/${encodeURIComponent(node)}`),
  getTiksConnectorStatuses: (clusterId) => apiClient.get(`/admin/clusters/${clusterId}/tiks-connectors`),
  getTiksUpdates: () => apiClient.get('/admin/tiks-updates'), // 1.5.151: banner on the overview
  updateTiksConnector: (clusterId, node) => apiClient.post(`/admin/clusters/${clusterId}/tiks-connector/${encodeURIComponent(node)}/update`),
  issueTiksConnectorKey: (clusterId, node) => apiClient.post(`/admin/clusters/${clusterId}/tiks-connector-key`, { node }),
  getClusterStats: () => apiClient.get('/admin/cluster-stats'),
  getClusterHealth: () => apiClient.get('/admin/cluster-health'), // 1.5.97
  getDashboardSummary: () => apiClient.get('/admin/dashboard-summary'),
  getBackupSettings: () => apiClient.get('/admin/backup-settings'),
  updateBackupSettings: (clusterId, data) => apiClient.put(`/admin/backup-settings/${clusterId}`, data),
  createCluster: (data) => apiClient.post('/admin/clusters', data),
  updateCluster: (clusterId, data) => apiClient.put(`/admin/clusters/${clusterId}`, data),
  deleteCluster: (clusterId, confirmName = '') => apiClient.delete(`/admin/clusters/${clusterId}`, { data: { confirmName } }),
  getClusterContainers: (clusterId) => apiClient.get(`/admin/clusters/${clusterId}/containers`),
  getAssignments: () => apiClient.get('/admin/assignments'),
  createAssignment: (data) => apiClient.post('/admin/assignments', data),
  deleteAssignment: (assignmentId) => apiClient.delete(`/admin/assignments/${assignmentId}`),
  getResources: () => apiClient.get('/admin/resources'),
  getResourceMetrics: (resourceId, timeframe = 'hour') => apiClient.get(`/admin/resources/${encodeURIComponent(resourceId)}/metrics?timeframe=${encodeURIComponent(timeframe)}`),
  createResource: (data) => apiClient.post('/admin/resources', data),
  // 1.5.158: servers without a cluster
  getExternalServers: () => apiClient.get('/admin/external-servers'),
  createExternalServer: (data) => apiClient.post('/admin/external-servers', data),
  updateExternalServer: (id, data) => apiClient.put(`/admin/external-servers/${id}`, data),
  saveExternalServerLogin: (id, data) => apiClient.put(`/admin/external-servers/${id}/login`, data),
  deleteExternalServer: (id) => apiClient.delete(`/admin/external-servers/${id}`),
  updateResource: (resourceId, data) => apiClient.put(`/admin/resources/${resourceId}`, data),
  updateSelfServiceResourceIp: (resourceId, ip) => apiClient.put(`/admin/resources/${resourceId}/self-service-ip`, { ip }),
  deleteResource: (resourceId) => apiClient.delete(`/admin/resources/${resourceId}`),
  deletePortalResourceEntry: (resourceId) => apiClient.delete(`/admin/resources/${resourceId}/portal-entry`),
  getSettings: () => apiClient.get('/admin/settings'),
  updateSettings: (data) => apiClient.put('/admin/settings', data),
  getInfrastructureNotificationPreferences: () => apiClient.get('/admin/settings/infrastructure-notifications'),
  updateInfrastructureNotificationPreferences: (data) => apiClient.put('/admin/settings/infrastructure-notifications', data),
  // 1.5.49: share with friends ('shared') or only for the owner ('personal')
  getPortalMode: () => apiClient.get('/admin/settings/portal-mode'),
  updatePortalMode: (portalMode) => apiClient.put('/admin/settings/portal-mode', { portalMode }),
  getPortalTheme: () => apiClient.get('/admin/settings/portal-theme'), // 1.5.127
  updatePortalTheme: (theme, custom) => apiClient.put('/admin/settings/portal-theme', custom === undefined ? { theme } : { theme, custom }),
  getPangolinSettings: (clusterId) => apiClient.get(`/admin/pangolin-settings${clusterId ? `?clusterId=${encodeURIComponent(clusterId)}` : ''}`),
  getPangolinPublications: (clusterId) => apiClient.get(`/admin/pangolin-publications${clusterId ? `?clusterId=${encodeURIComponent(clusterId)}` : ''}`),
  deletePangolinPublication: (publicationId) => apiClient.delete(`/admin/pangolin-publications/${publicationId}`),
  updatePangolinSettings: (data, clusterId) => apiClient.put('/admin/pangolin-settings', { ...data, clusterId: clusterId || data?.clusterId }),
  testPangolin: (data, clusterId) => apiClient.post('/admin/pangolin-settings/test', { ...data, clusterId: clusterId || data?.clusterId }),
  discoverPangolin: (data, clusterId) => apiClient.post('/admin/pangolin-settings/discover', { ...data, clusterId: clusterId || data?.clusterId }),
  testSmtp: (data) => apiClient.post('/admin/settings/test-smtp', data),
  testProxmox: (data) => apiClient.post('/admin/clusters/test-connection', data),
  getGroups: () => apiClient.get('/admin/groups'),
  createGroup: (data) => apiClient.post('/admin/groups', data),
  updateGroup: (groupId, data) => apiClient.put(`/admin/groups/${groupId}`, data),
  deleteGroup: (groupId) => apiClient.delete(`/admin/groups/${groupId}`),
  getClusterCapabilities: (clusterId) => apiClient.get(`/admin/clusters/${clusterId}/capabilities`),
  getClusterTemplates: (clusterId, storage) => apiClient.get(`/admin/clusters/${clusterId}/templates${storage ? `?storage=${encodeURIComponent(storage)}` : ''}`),
  getClusterIsos: (clusterId, storage) => apiClient.get(`/admin/clusters/${clusterId}/isos${storage ? `?storage=${encodeURIComponent(storage)}` : ''}`),
  getClusterStorages: (clusterId, content) => apiClient.get(`/admin/clusters/${clusterId}/storages${content ? `?content=${encodeURIComponent(content)}` : ''}`),
  getClusterProvisioning: (clusterId) => apiClient.get(`/admin/clusters/${clusterId}/provisioning`),
  getTemplates: (clusterId) => apiClient.get(`/admin/templates?clusterId=${encodeURIComponent(clusterId)}`),
  syncTemplates: (clusterId) => apiClient.post('/admin/templates/sync', { clusterId }),
  updateTemplate: (templateId, data) => apiClient.put(`/admin/templates/${templateId}`, data),
  // 1.5.152: install, copy and clean up templates (jobs run in the background)
  getTemplateCatalog: (clusterId) => apiClient.get(`/admin/templates/catalog?clusterId=${encodeURIComponent(clusterId)}`),
  getTemplateJobs: (clusterId) => apiClient.get(`/admin/templates/jobs?clusterId=${encodeURIComponent(clusterId)}`),
  getTemplateUsage: (clusterId) => apiClient.get(`/admin/templates/usage?clusterId=${encodeURIComponent(clusterId)}`),
  installTemplate: (data) => apiClient.post('/admin/templates/install', data),
  getTemplateCleanup: (clusterId) => apiClient.get(`/admin/templates/cleanup?clusterId=${encodeURIComponent(clusterId)}`),
  cleanupTemplates: (clusterId, ids) => apiClient.post('/admin/templates/cleanup', { clusterId, ids }),
  getTemplateCopyPlan: (templateId) => apiClient.get(`/admin/templates/${templateId}/copy-plan`),
  copyTemplate: (templateId, nodes) => apiClient.post(`/admin/templates/${templateId}/copy`, { nodes }),
  getProvisioningJobs: () => apiClient.get('/admin/provisioning-jobs'),
  updateClusterProvisioning: (clusterId, data) => apiClient.put(`/admin/clusters/${clusterId}/provisioning`, data),
  testRdpGateway: (clusterId, data) => apiClient.post(`/admin/clusters/${clusterId}/rdp-gateway/test`, data, { timeout: 20000 }),
  repairSelfServiceFirewall: () => apiClient.post('/admin/self-service/firewall-repair', {}, { timeout: 600000 }),
  getAudit: ({ page = 1, search = '' } = {}) => apiClient.get(`/admin/audit?page=${page}&limit=50${search ? `&search=${encodeURIComponent(search)}` : ''}`),
  getAdminCredentials: () => apiClient.get('/admin/credentials'),
  revealAdminCredential: (credId) => apiClient.get(`/admin/credentials/${credId}/reveal`),
  createAdminCredential: (data) => apiClient.post('/admin/credentials', data),
  updateAdminCredential: (credId, data) => apiClient.put(`/admin/credentials/${credId}`, data),
  deleteAdminCredential: (credId) => apiClient.delete(`/admin/credentials/${credId}`),
  getResourceCredentials: (resourceId) => apiClient.get(`/admin/resources/${resourceId}/credentials`),
  revealResourceCredential: (resourceId, credId) => apiClient.get(`/admin/resources/${resourceId}/credentials/${credId}/reveal`),
  createResourceCredential: (resourceId, data) => apiClient.post(`/admin/resources/${resourceId}/credentials`, data),
  updateResourceCredential: (resourceId, credId, data) => apiClient.put(`/admin/resources/${resourceId}/credentials/${credId}`, data),
  deleteResourceCredential: (resourceId, credId) => apiClient.delete(`/admin/resources/${resourceId}/credentials/${credId}`),
  getMaintenanceWindows: () => apiClient.get('/admin/maintenance'),
  createMaintenanceWindow: (data) => apiClient.post('/admin/maintenance', data),
  updateMaintenanceWindow: (windowId, data) => apiClient.put(`/admin/maintenance/${windowId}`, data),
  deleteMaintenanceWindow: (windowId) => apiClient.delete(`/admin/maintenance/${windowId}`),
  getStatusEvents: (limit = 25) => apiClient.get(`/admin/status-events?limit=${limit}`),
  sendTestMail: () => apiClient.post('/admin/settings/send-test-mail'),
  searchLocations: (query) => apiClient.get(`/admin/geocode?q=${encodeURIComponent(query)}`),
  getClusterHealthDisplay: () => apiClient.get('/admin/cluster-health-display'),
  updateClusterHealthDisplay: (data) => apiClient.put('/admin/cluster-health-display', data),
  newClusterHealthShareToken: () => apiClient.post('/admin/cluster-health-display/share-token', {}),
  getHermesSettings: () => apiClient.get('/admin/hermes/settings'),
  updateHermesSettings: (data) => apiClient.put('/admin/hermes/settings', data),
  testHermesConnection: (data) => apiClient.post('/admin/hermes/settings/test', data),
  regenerateHermesPortalToken: () => apiClient.post('/admin/hermes/settings/regenerate-token'),
  // 1.3.144: step-by-step chat API (the bubble shows approvals while polling).
  startHermesChat: (messages) => apiClient.post('/admin/hermes/chat', { messages }),
  pollHermesChat: (jobId) => apiClient.get(`/admin/hermes/chat/${jobId}`),
  answerHermesChat: (jobId, data) => apiClient.post(`/admin/hermes/chat/${jobId}/answer`, data),
  stopHermesChat: (jobId) => apiClient.post(`/admin/hermes/chat/${jobId}/stop`, {}),
  sendHermesChat: async (messages) => {
    // Starts a background job and polls until Hermes answered (avoids proxy timeouts).
    const start = await apiClient.post('/admin/hermes/chat', { messages });
    const jobId = start.data?.jobId;
    if (!jobId) return start;
    const deadline = Date.now() + 11 * 60 * 1000;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 2000));
      const poll = await apiClient.get(`/admin/hermes/chat/${jobId}`);
      if (poll.data?.status !== 'running') return poll;
    }
    throw new Error('Orion did not answer in time.');
  },
  getAppStoreSettings: () => apiClient.get('/admin/app-store/settings'),
  updateAppStoreSettings: (data) => apiClient.put('/admin/app-store/settings', data),
  prepareAppStoreBaseImage: () => apiClient.post('/admin/app-store/settings/prepare-base-image', {}),
  getAppStoreApps: () => apiClient.get('/admin/app-store/apps'),
  getAppStoreApp: (id) => apiClient.get(`/admin/app-store/apps/${id}`),
  discoverAppStoreLogo: (data) => apiClient.post('/admin/app-store/logo/discover', data),
  createAppStoreApp: (data) => apiClient.post('/admin/app-store/apps', data),
  updateAppStoreApp: (id, data) => apiClient.put(`/admin/app-store/apps/${id}`, data),
  setAppStoreAppEnabled: (id, enabled) => apiClient.put(`/admin/app-store/apps/${id}/enabled`, { enabled }),
  setAppStoreAppFeatured: (id, featured) => apiClient.put(`/admin/app-store/apps/${id}/featured`, { featured }), // 1.5.158
  setAppStoreAppVerified: (id, verified) => apiClient.put(`/admin/app-store/apps/${id}/verified`, { verified }),
  deleteAppStoreApp: (id) => apiClient.delete(`/admin/app-store/apps/${id}`),
  // 1.5.158: pictures of own apps
  getAppStorePictures: (id) => apiClient.get(`/admin/app-store/apps/${id}/screenshots`),
  addAppStorePicture: (id, data) => apiClient.post(`/admin/app-store/apps/${id}/screenshots`, data),
  saveAppStorePictures: (id, screenshots) => apiClient.put(`/admin/app-store/apps/${id}/screenshots`, { screenshots }),
  deleteAppStorePicture: (id, pictureId) => apiClient.delete(`/admin/app-store/apps/${id}/screenshots/${pictureId}`),
  getAppStoreSources: () => apiClient.get('/admin/app-store/sources'),
  addAppStoreSource: (data) => apiClient.post('/admin/app-store/sources', data),
  updateAppStoreSource: (id, data) => apiClient.put(`/admin/app-store/sources/${id}`, data),
  syncAppStoreSource: (id) => apiClient.post(`/admin/app-store/sources/${id}/sync`),
  deleteAppStoreSource: (id) => apiClient.delete(`/admin/app-store/sources/${id}`),
  getAppStoreDeployments: (limit = 50) => apiClient.get(`/admin/app-store/deployments?limit=${encodeURIComponent(limit)}`),
  getAppStoreDeployment: (id) => apiClient.get(`/admin/app-store/deployments/${id}`),
  retryAppStoreDeployment: (id) => apiClient.post(`/admin/app-store/deployments/${id}/retry`),
  // 1.5.30: repair a broken link to the server / restore the deleted catalog entry
  relinkAppStoreDeployment: (id, data = {}) => apiClient.post(`/admin/app-store/deployments/${id}/relink`, data),
  // 1.5.130: stale app links after a reused container ID
  getAppLinkWarnings: (check = false) => apiClient.get(`/admin/app-store/link-warnings${check ? '?check=1' : ''}`),
  resolveAppLinkWarning: (id, action) => apiClient.post(`/admin/app-store/link-warnings/${id}/resolve`, { action }),
  restoreAppFromDeployment: (id) => apiClient.post(`/admin/app-store/deployments/${id}/restore-app`),
  cancelAppStoreDeployment: (id) => apiClient.post(`/admin/app-store/deployments/${id}/cancel`),
  dismissAppStoreDeployment: (id) => apiClient.delete(`/admin/app-store/deployments/${id}`),
  deployAppStoreApp: (data) => apiClient.post('/admin/app-store/deploy', data)
};


// 1.5.158: start page (Dashboard)
export const homeBoardApi = {
  get: () => apiClient.get('/home-board'),
  link: (key) => apiClient.get(`/home-board/link/${encodeURIComponent(key)}`),
  admin: () => apiClient.get('/home-board/admin'),
  save: (config) => apiClient.put('/home-board/admin', { config }),
  newLink: () => apiClient.post('/home-board/admin/share-token', {}),
  preview: (config, as) => apiClient.post('/home-board/admin/preview', { config, as })
};

export const displayApi = {
  getClusterHealth: (key = '') => apiClient.get('/display/cluster-health', key ? { params: { key } } : undefined)
};

// 1.5.56: own overview layout (scope "user" = user view, "admin" = administration)
// 1.5.149: data of the new dashboard tiles (types = comma separated) and the own note
// 1.5.158: who is using the portal right now ("Share with friends")
export const presenceApi = {
  report: (body) => apiClient.post('/user/presence', body),
  // closing the tab: sent with keepalive so it still arrives while the page unloads
  leave: (tab) => {
    try {
      fetch(`${API_URL.replace(/\/+$/, '')}/user/presence`, {
        method: 'POST', keepalive: true, credentials: 'include',
        headers: { 'Content-Type': 'application/json', 'X-Portal-Request': '1', 'X-Portal-Context': contextHeader() },
        body: JSON.stringify({ tab, leave: true })
      }).catch(() => {});
    } catch (_) { /* page is closing */ }
  },
  list: () => apiClient.get('/admin/presence')
};

export const dashboardTilesApi = {
  get: (scope, types) => apiClient.get(`${scope === 'admin' ? '/admin' : '/user'}/dashboard-tiles?types=${encodeURIComponent(types)}`),
  saveNote: (scope, text) => apiClient.put('/admin/dashboard-note', { text })
};

export const overviewLayoutApi = {
  get: (scope) => apiClient.get(scope === 'admin' ? '/admin/overview-layout' : '/user/overview-layout'),
  save: (scope, layout) => apiClient.put(scope === 'admin' ? '/admin/overview-layout' : '/user/overview-layout', layout || { reset: true })
};

export const userApi = {
  setResourceIcon: (id, icon) => apiClient.put(`/user/resources/${encodeURIComponent(id)}/icon`, { icon }), // 1.5.120
  // 1.3.146: Hermes chat for users an administrator enabled.
  getHermesChatStatus: () => apiClient.get('/user/hermes/status'),
  startHermesChat: (messages) => apiClient.post('/user/hermes/chat', { messages }),
  pollHermesChat: (jobId) => apiClient.get(`/user/hermes/chat/${jobId}`),
  answerHermesChat: (jobId, data) => apiClient.post(`/user/hermes/chat/${jobId}/answer`, data),
  stopHermesChat: (jobId) => apiClient.post(`/user/hermes/chat/${jobId}/stop`, {}),
  getResources: () => apiClient.get('/user/resources'),
  // 1.5.151: updates of the own servers ("Share with friends")
  getPatches: () => apiClient.get('/user/patches'),
  checkPatches: () => apiClient.post('/user/patches/check', {}),
  patchAction: (resourceId, action) => apiClient.post(`/user/patches/${encodeURIComponent(resourceId)}/${encodeURIComponent(action)}`, {}),
  patchInstallAll: (group) => apiClient.post(`/user/patches/install-all/${encodeURIComponent(group)}`, {}), // 1.5.152
  getResourceMetrics: (timeframe = 'hour') => apiClient.get(`/user/resource-metrics?timeframe=${encodeURIComponent(timeframe)}`),
  getResourceDetails: (resourceId) => apiClient.get(`/user/resources/${resourceId}`),
  getPublishingOptions: (resourceId) => apiClient.get(`/user/publishing/options${resourceId ? `?resourceId=${encodeURIComponent(resourceId)}` : ''}`),
  getPublications: (resourceId) => apiClient.get(`/user/resources/${resourceId}/publications`),
  createPublication: (resourceId, data) => apiClient.post(`/user/resources/${resourceId}/publications`, data),
  adoptPublication: (resourceId, pangolinResourceId) => apiClient.post(`/user/resources/${resourceId}/publications/adopt`, { pangolinResourceId }),
  updatePublication: (resourceId, publicationId, data) => apiClient.put(`/user/resources/${resourceId}/publications/${publicationId}`, data),
  deletePublication: (resourceId, publicationId) => apiClient.delete(`/user/resources/${resourceId}/publications/${publicationId}`),
  saveManualPublicPage: (resourceId, url) => apiClient.put(`/user/resources/${resourceId}/public-page`, { url }),
  removeManualPublicPage: (resourceId) => apiClient.delete(`/user/resources/${resourceId}/public-page`),
  // 1.5.149: addresses per server (Pangolin + own), star = Open
  addResourceAddress: (resourceId, data) => apiClient.post(`/user/resources/${resourceId}/addresses`, data),
  removeResourceAddress: (resourceId, addressId) => apiClient.delete(`/user/resources/${resourceId}/addresses/${addressId}`),
  setOpenAddress: (resourceId, url) => apiClient.put(`/user/resources/${resourceId}/open-address`, { url }),
  getManagementPage: (resourceId) => apiClient.get(`/user/resources/${resourceId}/management-page`),
  saveManagementPage: (resourceId, data) => apiClient.put(`/user/resources/${resourceId}/management-page`, data),
  removeManagementPage: (resourceId) => apiClient.delete(`/user/resources/${resourceId}/management-page`),
  // Backward-compatible aliases for callers that still expect the singular API.
  getPublication: (resourceId) => apiClient.get(`/user/resources/${resourceId}/publication`),
  savePublication: (resourceId, data) => apiClient.put(`/user/resources/${resourceId}/publication`, data),
  getContainers: () => apiClient.get('/user/containers'),
  getContainerDetails: (containerId) => apiClient.get(`/user/containers/${containerId}`),
  getProfile: () => apiClient.get('/user/profile'),
  updateProfile: (data) => apiClient.put('/user/profile', data),
  setServicesView: (view) => apiClient.put('/user/preferences/services-view', { view }),
  updateAvatar: (avatar) => apiClient.put('/user/avatar', { avatar }),
  updateEmail: (email) => apiClient.put('/user/email', { email }),
  deleteAvatar: () => apiClient.delete('/user/avatar'),
  updateLanguage: (language) => apiClient.put('/user/language', { language }),
  updateTheme: (theme, custom) => apiClient.put('/user/theme', custom === undefined ? { theme } : { theme, custom }), // 1.5.127
  updateNavStyle: (style) => apiClient.put('/user/preferences/nav-style', { style }),
  updateMotionStyle: (style) => apiClient.put('/user/preferences/motion', { style }),
  powerAction: (resourceId, action) => apiClient.post(`/user/resources/${resourceId}/power`, { action }),
  getResourceAutostart: (resourceId) => apiClient.get(`/user/resources/${resourceId}/autostart`),
  setResourceAutostart: (resourceId, enabled) => apiClient.put(`/user/resources/${resourceId}/autostart`, { enabled }),
  resizeResource: (resourceId, data) => apiClient.put(`/user/resources/${resourceId}/resize`, data),
  getResourceShares: (resourceId) => apiClient.get(`/user/resources/${resourceId}/shares`),
  shareResource: (resourceId, data) => apiClient.post(`/user/resources/${resourceId}/shares`, data),
  updateResourceShare: (resourceId, shareId, data) => apiClient.put(`/user/resources/${resourceId}/shares/${shareId}`, data),
  removeResourceShare: (resourceId, shareId) => apiClient.delete(`/user/resources/${resourceId}/shares/${shareId}`),
  transferResource: (resourceId, data) => apiClient.post(`/user/resources/${resourceId}/transfer`, data),
  getTasks: (resourceId, limit = 500) => apiClient.get(`/user/resources/${resourceId}/tasks?limit=${encodeURIComponent(limit)}`),
  getTaskLog: (resourceId, upid) => apiClient.get(`/user/resources/${resourceId}/tasks/${encodeURIComponent(upid)}/log`),
  getProvisioningLog: (resourceId) => apiClient.get(`/user/resources/${resourceId}/provisioning-log`),
  saveServiceIp: (resourceId, ip, sshPort = 22) => apiClient.put(`/user/resources/${resourceId}/service-ip`, { ip, sshPort }),
  // 1.5.158: "ext-<id>" is a server without a cluster (SSH console only)
  openConsole: (resourceId, options = {}) => (externalId(resourceId)
    ? apiClient.post(`/user/external-servers/${externalId(resourceId)}/console`)
    : apiClient.post(`/user/resources/${resourceId}/console`, options.gameConsole ? { gameConsole: true } : undefined)),
  getExternalServers: () => apiClient.get('/user/external-servers'),
  getExternalServer: (id) => apiClient.get(`/user/external-servers/${id}`),
  refreshExternalServer: (id) => apiClient.post(`/user/external-servers/${id}/refresh`),
  saveExternalServerLogin: (id, data) => apiClient.put(`/user/external-servers/${id}/login`, data),
  deleteExternalServerLogin: (id) => apiClient.delete(`/user/external-servers/${id}/login`),
  sendBootKeys: (resourceId) => apiClient.post(`/user/resources/${resourceId}/boot-keys`, {}),
  // 1.4.34: remote desktop (RDP via guacd)
  // 1.4.58: scheduled tasks
  getScheduledTasks: () => apiClient.get('/user/tasks'),
  createTask: (data) => apiClient.post('/user/tasks', data),
  updateTask: (id, data) => apiClient.put(`/user/tasks/${id}`, data),
  deleteTask: (id) => apiClient.delete(`/user/tasks/${id}`),
  runTask: (id) => apiClient.post(`/user/tasks/${id}/run`, {}),
  getTaskRuns: (id) => apiClient.get(`/user/tasks/${id}/runs`),
  getTaskRun: (runId) => apiClient.get(`/user/task-runs/${runId}`),
  getTaskTarget: (resourceId) => apiClient.get(`/user/resources/${resourceId}/task-target`, { timeout: 30000 }),
  // 1.5.67: IPAM
  getIpamEntries: () => apiClient.get('/user/ipam'),
  addIpamEntry: (data) => apiClient.post('/user/ipam', data),
  updateIpamEntry: (id, data) => apiClient.put(`/user/ipam/${id}`, data),
  deleteIpamEntry: (id) => apiClient.delete(`/user/ipam/${id}`),
  // 1.5.69: optional features and racks
  setFeatures: (data) => apiClient.put('/user/preferences/features', data),
  setSearchActions: (enabled) => apiClient.put('/user/preferences/search-actions', { enabled: !!enabled }), // 1.5.149
  setShortcuts: (shortcuts) => apiClient.put('/user/preferences/shortcuts', { shortcuts }), // 1.5.157: {id: combo}, null = default, '' = off
  getOnboarding: () => apiClient.get('/user/onboarding'), // 1.5.156: setup tour
  setOnboardingHidden: (hidden) => apiClient.put('/user/onboarding', { hidden: !!hidden }),
  getRacks: () => apiClient.get('/user/racks'),
  getRackDevices: () => apiClient.get('/user/racks/devices', { timeout: 30000 }),
  createRack: (data) => apiClient.post('/user/racks', data),
  updateRack: (id, data) => apiClient.put(`/user/racks/${id}`, data),
  deleteRack: (id) => apiClient.delete(`/user/racks/${id}`),
  getGuestDisk: (resourceId) => apiClient.get(`/user/resources/${resourceId}/guest-disk`, { timeout: 30000 }),
  getRdpLogin: (resourceId) => apiClient.get(`/user/resources/${resourceId}/rdp-login`),
  getRdpStatus: (resourceId) => apiClient.get(`/user/resources/${resourceId}/rdp-status`, { timeout: 45000 }),
  openRdp: (resourceId, payload) => apiClient.post(`/user/resources/${resourceId}/rdp`, payload),
  // 1.4.198
  forgetRdp: (resourceId, resume) => apiClient.post(`/user/resources/${resourceId}/rdp/forget`, { resume }),
  // 1.5.158: servers without a cluster keep their console settings in the browser only
  getConsolePrefs: (resourceId) => (externalId(resourceId) ? Promise.resolve({ data: { prefs: {} } }) : apiClient.get(`/user/resources/${resourceId}/console-prefs`)),
  saveConsolePrefs: (resourceId, prefs) => (externalId(resourceId) ? Promise.resolve({ data: { prefs } }) : apiClient.put(`/user/resources/${resourceId}/console-prefs`, { prefs })),
  // 1.4.33: file upload into a VM (lands in Downloads)
  startVmUpload: (resourceId, payload) => apiClient.post(`/user/resources/${resourceId}/vm-uploads`, payload, { headers: fileHeaders() }),
  uploadVmChunk: (uploadId, seq, blob) => apiClient.put(`/user/vm-uploads/${uploadId}/chunks/${seq}`, blob, { headers: { 'Content-Type': 'application/octet-stream' }, timeout: 120000 }),
  finishVmUpload: (uploadId) => apiClient.post(`/user/vm-uploads/${uploadId}/finish`, {}, { headers: fileHeaders() }),
  getVmUpload: (uploadId) => apiClient.get(`/user/vm-uploads/${uploadId}`),
  cancelVmUpload: (uploadId) => apiClient.delete(`/user/vm-uploads/${uploadId}`),
  // 1.4.17: VM graphics adapter (VirtIO-GPU = smooth mouse)
  getVmDisplay: (resourceId) => apiClient.get(`/user/resources/${resourceId}/display`),
  hardRestartForDisplay: (resourceId) => apiClient.post(`/user/resources/${resourceId}/display/hard-restart`, {}, { timeout: 300000 }),
  setVmDisplay: (resourceId, vga) => apiClient.put(`/user/resources/${resourceId}/display`, { vga }),
  // 1.4.6: static network values for self-service VMs
  getNetworkSetup: (resourceId) => apiClient.get(`/user/resources/${resourceId}/network-setup`),
  // 1.4.2: console recordings
  listRecordings: (resourceId = null) => apiClient.get('/user/recordings', { params: resourceId ? { resourceId } : {} }),
  startRecording: (payload) => apiClient.post('/user/recordings', payload),
  uploadRecordingChunk: (id, seq, blob) => apiClient.put(`/user/recordings/${id}/chunks/${seq}`, blob, { headers: { 'Content-Type': 'application/octet-stream' }, timeout: 60000 }),
  heartbeatRecording: (id) => apiClient.post(`/user/recordings/${id}/heartbeat`, {}),
  finishRecording: (id, durationMs) => apiClient.post(`/user/recordings/${id}/finish`, { durationMs }),
  deleteRecording: (id) => apiClient.delete(`/user/recordings/${id}`),
  recordingDownloadUrl: (id) => `${API_URL}/user/recordings/${id}/download`,
  getConsoleReadiness: (resourceId) => apiClient.get(`/user/resources/${resourceId}/console-readiness`),
  getCredentials: (resourceId) => apiClient.get(`/user/resources/${resourceId}/credentials`),
  revealCredential: (resourceId, credId) => apiClient.get(`/user/resources/${resourceId}/credentials/${credId}/reveal`),
  createCredential: (resourceId, data) => apiClient.post(`/user/resources/${resourceId}/credentials`, data),
  updateCredential: (resourceId, credId, data) => apiClient.put(`/user/resources/${resourceId}/credentials/${credId}`, data),
  deleteCredential: (resourceId, credId) => apiClient.delete(`/user/resources/${resourceId}/credentials/${credId}`),
  getProvisioningOptions: () => apiClient.get('/user/provisioning/options'),
  createMachine: (data) => apiClient.post('/user/provisioning/create', data),
  // 1.5.27: full copy of an own container
  cloneResource: (resourceId, data) => apiClient.post(`/user/resources/${resourceId}/clone`, data),
  getProvisioningJobs: (limit = 20) => apiClient.get(`/user/provisioning/jobs?limit=${limit}`),
  getProvisioningJob: (jobId) => apiClient.get(`/user/provisioning/jobs/${jobId}`),
  deleteMachine: (resourceId) => apiClient.delete(`/user/resources/${resourceId}`),
  getOwnNetwork: () => apiClient.get('/user/network'),
  // 1.4.171: SSH public keys
  getSshKeys: () => apiClient.get('/user/ssh-keys'),
  addSshKey: (data) => apiClient.post('/user/ssh-keys', data),
  updateSshKey: (keyId, data) => apiClient.put(`/user/ssh-keys/${keyId}`, data),
  deleteSshKey: (keyId) => apiClient.delete(`/user/ssh-keys/${keyId}`),
  getResourceSshKeys: (resourceId) => apiClient.get(`/user/resources/${resourceId}/ssh-keys`),
  applyResourceSshKey: (resourceId, keyId, data) => apiClient.post(`/user/resources/${resourceId}/ssh-keys/${keyId}`, data, { timeout: 90000 }),
  updateOwnNetwork: (data) => apiClient.put('/user/network', data),
  getNotificationPreferences: () => apiClient.get('/user/notifications'),
  updateNotificationPreferences: (data) => apiClient.put('/user/notifications', data),
  sendNotificationTestMail: () => apiClient.post('/user/notifications/send-test-mail'),
  getBackups: () => apiClient.get('/user/backups'),
  getBackupState: (resourceId) => apiClient.get(`/user/backups/${resourceId}`),
  createSnapshot: (resourceId) => apiClient.post(`/user/backups/${resourceId}/snapshots`),
  restoreSnapshot: (resourceId, snapshotName) => apiClient.post(`/user/backups/${resourceId}/snapshots/${encodeURIComponent(snapshotName)}/restore`),
  deleteSnapshot: (resourceId, snapshotName) => apiClient.delete(`/user/backups/${resourceId}/snapshots/${encodeURIComponent(snapshotName)}`),
  runBackup: (resourceId) => apiClient.post(`/user/backups/${resourceId}/run`),
  restoreBackup: (resourceId, volid) => apiClient.post(`/user/backups/${resourceId}/restore`, { volid }),
  deleteBackup: (resourceId, volid) => apiClient.post(`/user/backups/${resourceId}/delete`, { volid }),
  saveBackupSchedule: (resourceId, data) => apiClient.put(`/user/backups/${resourceId}/schedule`, data),
  deleteBackupSchedule: (resourceId) => apiClient.delete(`/user/backups/${resourceId}/schedule`),
  getAppStoreAvailability: () => apiClient.get('/user/app-store/availability'),
  getCustomAppClusters: () => apiClient.get('/user/app-store/custom-apps-clusters'),
  getCustomApp: (id) => apiClient.get(`/user/app-store/custom-apps/${id}`),
  createCustomApp: (payload) => apiClient.post('/user/app-store/custom-apps', payload),
  updateCustomApp: (id, payload) => apiClient.put(`/user/app-store/custom-apps/${id}`, payload),
  getAppStoreCatalog: () => apiClient.get('/user/app-store/catalog'),
  getAppStoreDeployments: () => apiClient.get('/user/app-store/deployments'),
  getAppStoreDeployment: (id) => apiClient.get(`/user/app-store/deployments/${id}`),
  deployAppStoreApp: (data) => apiClient.post('/user/app-store/deploy', data),
  retryAppStoreDeployment: (id) => apiClient.post(`/user/app-store/deployments/${id}/retry`),
  cancelAppStoreDeployment: (id) => apiClient.post(`/user/app-store/deployments/${id}/cancel`),
  dismissAppStoreDeployment: (id) => apiClient.delete(`/user/app-store/deployments/${id}`),
  checkAppStoreDeploymentUpdates: (id) => apiClient.post(`/user/app-store/deployments/${id}/check-updates`),
  updateAppStoreDeployment: (id) => apiClient.post(`/user/app-store/deployments/${id}/update`),
  setAppStoreDeploymentAutoUpdate: (id, enabled) => apiClient.put(`/user/app-store/deployments/${id}/auto-update`, { enabled }),
  checkAllAppStoreUpdates: () => apiClient.post('/user/app-store/deployments/check-updates'),
  getAppStoreDeploymentSettings: (id) => apiClient.get(`/user/app-store/deployments/${id}/settings`),
  saveAppStoreDeploymentSettings: (id, values) => apiClient.put(`/user/app-store/deployments/${id}/settings`, { values }),
  exportAppStoreConfig: (id) => apiClient.get(`/user/app-store/deployments/${id}/export`),
  revealAppStoreValue: (id, key) => apiClient.get(`/user/app-store/deployments/${id}/values/${encodeURIComponent(key)}`),
  refreshAppStoreOutputs: (id) => apiClient.post(`/user/app-store/deployments/${id}/outputs/refresh`),
  getAppStoreDeploymentLogs: (id, tail = 200) => apiClient.get(`/user/app-store/deployments/${id}/logs?tail=${encodeURIComponent(tail)}`),
  // File manager (1.3.89). The header tells the backend which URL the
  // container can use to reach the portal for larger transfers.
  listAppFiles: (id, path = '', fresh = false) => apiClient.get(`/user/app-store/deployments/${id}/files`, { params: fresh ? { path, fresh: 1 } : { path }, headers: fileHeaders() }),
  readAppFile: (id, path, tail = 0) => apiClient.get(`/user/app-store/deployments/${id}/files/content`, { params: tail ? { path, tail } : { path }, headers: fileHeaders() }),
  // 1.5.1: `version` (from reading) makes the backend refuse the save when the file changed meanwhile.
  saveAppFile: (id, path, content, version = '') => apiClient.put(`/user/app-store/deployments/${id}/files/content`, { path, content, version }, { headers: fileHeaders() }),
  // 1.5.1: several entries at once. action: delete | move | copy
  batchAppFiles: (id, action, paths, target = '', overwrite = false) => apiClient.post(`/user/app-store/deployments/${id}/files/batch`, { action, paths, target, overwrite }, { headers: fileHeaders(), timeout: 0 }),
  // 1.5.1: resumable upload (services/fileTransfer.js drives these).
  startAppUpload: (id, folder, name, size) => apiClient.post(`/user/app-store/deployments/${id}/files/uploads`, { folder, name, size }, { headers: fileHeaders() }),
  sendAppUploadChunk: (id, uploadId, offset, blob, options = {}) => apiClient.put(`/user/app-store/deployments/${id}/files/uploads/${uploadId}`, blob, {
    params: { offset }, headers: { 'Content-Type': 'application/octet-stream' }, timeout: 0, ...options
  }),
  finishAppUpload: (id, uploadId) => apiClient.post(`/user/app-store/deployments/${id}/files/uploads/${uploadId}/finish`, {}, { headers: fileHeaders() }),
  getAppUpload: (id, uploadId) => apiClient.get(`/user/app-store/deployments/${id}/files/uploads/${uploadId}`),
  cancelAppUpload: (id, uploadId) => apiClient.delete(`/user/app-store/deployments/${id}/files/uploads/${uploadId}`),
  // 1.5.1: streamed download. The ticket reports problems as a message; its URL is a plain download.
  createAppDownloadTicket: (id, paths, format = 'tar.gz', inline = false) => apiClient.post(`/user/app-store/deployments/${id}/files/download-ticket`, { paths, format, inline }, { headers: fileHeaders() }),
  // 1.5.3: recursive search by name below a folder
  searchAppFiles: (id, path, q) => apiClient.get(`/user/app-store/deployments/${id}/files/search`, { params: { path, q }, headers: fileHeaders(), timeout: 45000 }),
  appDownloadUrl: (id, ticket) => `${API_URL}/user/app-store/deployments/${id}/files/stream/${ticket}`,
  uploadAppFile: (id, folder, file, onUploadProgress) => apiClient.post(`/user/app-store/deployments/${id}/files/upload`, file, {
    params: { folder, name: file.name },
    headers: { ...fileHeaders(), 'Content-Type': 'application/octet-stream' },
    onUploadProgress,
    timeout: 0
  }),
  downloadAppFile: (id, path) => apiClient.get(`/user/app-store/deployments/${id}/files/download`, { params: { path }, headers: fileHeaders(), responseType: 'blob', timeout: 0 }),
  createAppFolder: (id, folder, name) => apiClient.post(`/user/app-store/deployments/${id}/files/folder`, { folder, name }, { headers: fileHeaders() }),
  renameAppFile: (id, path, name) => apiClient.post(`/user/app-store/deployments/${id}/files/rename`, { path, name }, { headers: fileHeaders() }),
  deleteAppFile: (id, path) => apiClient.delete(`/user/app-store/deployments/${id}/files`, { params: { path }, headers: fileHeaders() }),
  restartAppFromFiles: (id) => apiClient.post(`/user/app-store/deployments/${id}/files/restart`, {}, { headers: fileHeaders() })
};

// 1.5.141: requests of an edition (frontend/src/editions/<id>) with the same session, headers and
// error handling as the core; paths below /edition/<id>/.
export const editionApi = {
  get: (path, config) => apiClient.get(path, config),
  post: (path, data, config) => apiClient.post(path, data, config),
  put: (path, data, config) => apiClient.put(path, data, config),
  delete: (path, config) => apiClient.delete(path, config)
};

export const publicApi = {
  getAnnouncements: () => apiClient.get('/announcements')
};

/**
 * 1.5.4: file manager of a server (containers and VMs). Users reach their servers below
 * /user/resources/:id/files, administrators admin-assigned servers below /admin/....
 */
export function serverFilesApi(resourceId, { admin = false } = {}) {
  const base = `/${admin ? 'admin' : 'user'}/resources/${resourceId}/files`;
  const headers = fileHeaders();
  return {
    list: (path = '', fresh = false) => apiClient.get(base, { params: fresh ? { path, fresh: 1 } : { path }, headers }),
    read: (path, tail = 0) => apiClient.get(`${base}/content`, { params: tail ? { path, tail } : { path }, headers }),
    save: (path, content, version = '') => apiClient.put(`${base}/content`, { path, content, version }, { headers }),
    mkdir: (folder, name) => apiClient.post(`${base}/folder`, { folder, name }, { headers }),
    rename: (path, name) => apiClient.post(`${base}/rename`, { path, name }, { headers }),
    batch: (action, paths, target = '', overwrite = false) => apiClient.post(`${base}/batch`, { action, paths, target, overwrite }, { headers, timeout: 0 }),
    search: (path, q) => apiClient.get(`${base}/search`, { params: { path, q }, headers, timeout: 60000 }),
    startUpload: (folder, name, size) => apiClient.post(`${base}/uploads`, { folder, name, size }, { headers }),
    sendChunk: (uploadId, offset, blob, options = {}) => apiClient.put(`${base}/uploads/${uploadId}`, blob, {
      params: { offset }, headers: { 'Content-Type': 'application/octet-stream' }, timeout: 0, ...options
    }),
    finishUpload: (uploadId) => apiClient.post(`${base}/uploads/${uploadId}/finish`, {}, { headers }),
    getUpload: (uploadId) => apiClient.get(`${base}/uploads/${uploadId}`),
    cancelUpload: (uploadId) => apiClient.delete(`${base}/uploads/${uploadId}`),
    ticket: (paths, format = 'tar.gz', inline = false) => apiClient.post(`${base}/download-ticket`, { paths, format, inline }, { headers }),
    streamUrl: (ticket) => `${API_URL}${base}/stream/${ticket}`
  };
}

// 1.5.4: per resource: file manager allowed for its users, and its root folder.
export const adminFileManagerApi = {
  get: (resourceId) => apiClient.get(`/admin/resources/${resourceId}/file-manager`),
  save: (resourceId, payload) => apiClient.put(`/admin/resources/${resourceId}/file-manager`, payload)
};

// 1.5.9: bug reports ("Fehler melden")
export const bugReportApi = {
  config: () => apiClient.get('/user/bug-reports/config'),
  list: () => apiClient.get('/user/bug-reports'),
  // One image per request as raw body; the server checks the type by its content.
  uploadImage: (file, onUploadProgress) => apiClient.post('/user/bug-reports/images', file, {
    headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-File-Name': encodeURIComponent(String(file.name || '').slice(0, 120)) },
    onUploadProgress,
    timeout: 120000
  }),
  create: (payload) => apiClient.post('/user/bug-reports', payload)
};

export const adminBugReportApi = {
  list: (status = '') => apiClient.get('/admin/bug-reports', { params: status ? { status } : {} }),
  get: (id) => apiClient.get(`/admin/bug-reports/${id}`),
  setStatus: (id, status) => apiClient.patch(`/admin/bug-reports/${id}`, { status }),
  remove: (id) => apiClient.delete(`/admin/bug-reports/${id}`),
  settings: () => apiClient.get('/admin/bug-reports/settings'),
  saveSettings: (payload) => apiClient.put('/admin/bug-reports/settings', payload),
  imageUrl: (id, imageId) => `/api/admin/bug-reports/${id}/images/${imageId}`
};

export default apiClient;
