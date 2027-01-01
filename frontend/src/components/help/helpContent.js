/**
 * 1.5.23: content of the Help for the classic view (German and English).
 * 1.5.58: rewritten for UPC: new screenshots (dark neon design, fictional example data), new chapters
 * (own overview, setup, usage mode, admin mode, admin overview, clusters and Tiks, Orion, Custom Dashboard, Pangolin).
 * Flags: admin = only for administrators, sharedOnly = only in "Share with friends", personalOnly = only in "Only for me".
 * Same block types as helpContent.js. Screenshots live in public/help/<lang>/<light|dark>/classic/<name>.jpg
 * and were made in the classic view with fictional example data.
 * `app` names the classic page (tab) that "Open page" opens, `settings` a Settings section.
 */

export const HELP_GROUPS = {
  de: { start: 'Erste Schritte', servers: 'Server', apps: 'Apps', ops: 'Betrieb', account: 'Konto', admin: 'Verwaltung' },
  en: { start: 'Getting started', servers: 'Servers', apps: 'Apps', ops: 'Operations', account: 'Account', admin: 'Administration' }
};

export const HELP_ARTICLES = [
  /* ------------------------------------------------------------ start */
  {
    key: 'welcome', group: 'start', icon: 'book', app: 'dashboard',
    de: {
      title: 'Willkommen', summary: 'Was die UPC ist und wie diese Hilfe aufgebaut ist.',
      blocks: [
        { type: 'p', text: 'Im UPC verwaltest du deine Server (Container und virtuelle Maschinen) und deine Apps aus dem App Store an einem Ort. Du startest und stoppst sie, öffnest die Konsole im Browser, sicherst sie und machst sie im Internet erreichbar.' },
        { type: 'img', src: 'classic/overview', caption: 'Das Dashboard.' },
        { type: 'h', text: 'So ist diese Hilfe aufgebaut' },
        { type: 'list', items: [
          'Diese Anleitung beschreibt das Portal mit der Seitenleiste links.',
          'Links stehen die Kapitel, sortiert nach Erste Schritte, Server, Apps, Betrieb und Konto.',
          'Die Suche über der Liste durchsucht auch den Text aller Kapitel.',
          '„Seite öffnen“ bzw. „In Einstellungen öffnen“ oben rechts führt direkt zur passenden Seite im Portal.',
          'Ein Klick auf einen Screenshot öffnet ihn groß in einem neuen Tab.'
        ] },
        { type: 'h', text: 'Wichtige Begriffe' },
        { type: 'list', items: [
          'Container (LXC): ein leichter Linux-Server, schnell erstellt aus einer Vorlage.',
          'Virtuelle Maschine (VM): ein vollständiger Rechner mit eigenem Betriebssystem, z. B. Windows oder ein Linux von einem ISO-Image.',
          'App: eine fertige Anwendung aus dem App Store. Das Portal legt dafür einen eigenen Container an und richtet alles ein.',
          'Cluster: die Proxmox-Umgebung, in der deine Server laufen. Welche Cluster du nutzen kannst, legt der Administrator fest.'
        ] },
        { type: 'tip', text: 'Die Hilfe findest du jederzeit über die Suche (Ctrl K, „Hilfe“) und ganz oben auf der Seite Einstellungen.' }
      ]
    },
    en: {
      title: 'Welcome', summary: 'What UPC is and how this help is organised.',
      blocks: [
        { type: 'p', text: 'In UPC you manage your servers (containers and virtual machines) and your apps from the App Store in one place. You start and stop them, open the console in the browser, back them up and make them reachable from the internet.' },
        { type: 'img', src: 'classic/overview', caption: 'The dashboard.' },
        { type: 'h', text: 'How this help is organised' },
        { type: 'list', items: [
          'This guide describes the portal with the sidebar on the left.',
          'The chapters are on the left, sorted into Getting started, Servers, Apps, Operations and Account.',
          'The search above the list also searches the text of all chapters.',
          '"Open page" or "Open in Settings" at the top right takes you straight to the matching page in the portal.',
          'Click a screenshot to open it in full size in a new tab.'
        ] },
        { type: 'h', text: 'Key terms' },
        { type: 'list', items: [
          'Container (LXC): a lightweight Linux server, created quickly from a template.',
          'Virtual machine (VM): a complete computer with its own operating system, e.g. Windows or a Linux from an ISO image.',
          'App: a ready-made application from the App Store. The portal creates its own container for it and sets everything up.',
          'Cluster: the Proxmox environment your servers run in. The administrator decides which clusters you can use.'
        ] },
        { type: 'tip', text: 'You can always come back here through the search (Ctrl K, "Help") and at the very top of the Settings page.' }
      ]
    }
  },
  {
    key: 'navigation', group: 'start', icon: 'dashboard',
    de: {
      title: 'Navigation und Konto', summary: 'Seitenleiste, Kontomenü, Admin mode, Themes und Effekte.',
      blocks: [
        { type: 'p', text: 'Links steht die Seitenleiste mit allen Bereichen des Portals: Dashboard, Server, Apps, App Store, Öffentlicher Zugriff, Backups, Aufgaben, Logs und Einstellungen. Die Zahl neben Server und Apps zeigt, wie viele du hast. Der aktive Bereich ist hervorgehoben.' },
        { type: 'img', src: 'classic/navigation', caption: 'Das Kontomenü oben rechts.' },
        { type: 'h', text: 'Das Kontomenü' },
        { type: 'p', text: 'Ein Klick auf deinen Namen oben rechts öffnet das Kontomenü:' },
        { type: 'list', items: [
          'Admin mode (nur bei „Nur für mich“): wechselt zwischen Benutzersicht und Verwaltung, siehe Kapitel „Admin mode“.',
          'Kontoeinstellungen öffnet die Seite Einstellungen.',
          'Abmelden beendet die Sitzung auf diesem Gerät.'
        ] },
        { type: 'h', text: 'Themes und Effekte' },
        { type: 'p', text: 'Unter Einstellungen · Darstellung & Sprache wählst du eines von neun Themes (Neon, Klar, Nordlicht, Crimson, Blaupause, Zeitung, Studio, Tiefsee, Phosphor) oder legst mit „Eigenes“ ein eigenes an: Farben, Schriften, Rundung, Leisten, Hintergrund und Effekt. Das ganze Portal zeigt die Änderung sofort, auch die E-Mails folgen dem Theme. Eigene Themes lassen sich als .upc-theme.json exportieren und importieren. Bei „Share with friends“ legt der Administrator im Admin mode unter Portal-Einstellungen · Theme das Standard-Theme fest. Es gilt für alle, die kein eigenes gewählt haben, für den Administrator selbst, die Anmeldeseite und E-Mails. Wer ein eigenes Theme wählt, sieht seins; „Standard verwenden“ führt zurück zum Standard.' },
        { type: 'p', text: 'Jedes Theme hat einen eigenen Effekt beim Öffnen von Seiten und Menüs. Der Schalter „Effekt“ schaltet ihn ein oder aus. Aus heißt: sanfte Übergänge.' },
        { type: 'h', text: 'Die Rakete' },
        { type: 'p', text: 'Die Rakete unten links startet beim Klick und öffnet die UPC Webseite in einem neuen Tab. Ist der Effekt aus, öffnet sich die Webseite sofort.' },
        { type: 'h', text: 'Auf Handy und Tablet' },
        { type: 'p', text: 'Auf schmalen Bildschirmen klappt die Seitenleiste ein. Über das Menüsymbol oben links öffnest du sie, ein Tipp auf einen Bereich schließt sie wieder.' }
      ]
    },
    en: {
      title: 'Navigation and account', summary: 'Sidebar, account menu, admin mode, themes and effects.',
      blocks: [
        { type: 'p', text: 'The sidebar on the left lists every area of the portal: Dashboard, Server, Apps, App Store, Public Access, Backups, Tasks, Logs and Settings. The number next to Server and Apps shows how many you have. The active area is highlighted.' },
        { type: 'img', src: 'classic/navigation', caption: 'The account menu at the top right.' },
        { type: 'h', text: 'The account menu' },
        { type: 'p', text: 'Click your name at the top right to open the account menu:' },
        { type: 'list', items: [
          'Admin mode (only with "Only for me"): switches between user view and administration, see chapter "Admin mode".',
          'Account settings opens the Settings page.',
          'Log out ends the session on this device.'
        ] },
        { type: 'h', text: 'Themes and effects' },
        { type: 'p', text: 'Under Settings · Appearance & language you pick one of nine themes (Neon, Clear, Northern Light, Crimson, Blueprint, Newsprint, Studio, Deep Sea, Phosphor) or create your own with "Own": colours, fonts, radius, bars, background and effect. The whole portal shows the change at once, and e-mails follow the theme too. Own themes can be exported and imported as .upc-theme.json. With "Share with friends" the administrator sets the default theme in admin mode under Portal settings · Theme. It applies to everyone who has not picked their own, to the administrator, the sign-in page and e-mails. Whoever picks their own theme sees theirs; "Use default" goes back to the default.' },
        { type: 'p', text: 'Every theme has its own effect when pages and menus open. The switch "Effect" turns it on or off. Off means soft fades.' },
        { type: 'h', text: 'The rocket' },
        { type: 'p', text: 'The rocket at the bottom left takes off when you click it and opens the UPC website in a new tab. With the effect off the website opens right away.' },
        { type: 'h', text: 'On phone and tablet' },
        { type: 'p', text: 'On narrow screens the sidebar folds away. The menu icon at the top left opens it, tapping an area closes it again.' }
      ]
    }
  },
  {
    key: 'search', group: 'start', icon: 'search',
    de: {
      title: 'Suche', summary: 'Server, Apps, Seiten, Einstellungen und Aktionen mit Ctrl K finden, Favoriten.',
      blocks: [
        { type: 'p', text: 'Das Suchfeld oben auf jeder Seite findet Server, Apps und Bereiche des Portals. Du öffnest es mit einem Klick oder mit Ctrl K (auf dem Mac Cmd K).' },
        { type: 'img', src: 'classic/search', caption: 'Die Suche mit einem Treffer.' },
        { type: 'list', items: [
          'Gesucht wird nach Name, Cluster, IP und Art, bei Seiten auch nach Stichworten.',
          'Jede Einstellung aller Seiten wird gefunden, etwa „Passwort“, „Maximaler Datenträger“ oder „Callback-URL“. Unter dem Namen steht der genaue Ort, z. B. „Admin › Self-Service › Speicher und Limits“. Ein Klick öffnet Seite und Reiter und lässt das Feld kurz in der Akzentfarbe aufleuchten, auch aus der Benutzeransicht heraus in die Verwaltung.',
          'Ein Server oder eine App öffnet direkt die Detailseite.',
          'Mit den Pfeiltasten wählst du einen Treffer, Tab springt zur nächsten Gruppe (Shift Tab zur vorigen), Enter öffnet, Esc schließt die Suche.',
          'Auf dem Handy nimmt die Suche die ganze Seite ein.'
        ] },
        { type: 'img', src: 'classic/search-settings', caption: 'Einstellungen mit ihrem Ort in der Verwaltung.' },
        { type: 'h', text: 'Favoriten und zuletzt besucht' },
        { type: 'p', text: 'Ohne Eingabe zeigt die Suche deine Favoriten als Kacheln (höchstens zwei Reihen) und darunter die zuletzt besuchten Seiten und Server.' },
        { type: 'img', src: 'classic/search-favorites', caption: 'Favoriten als Kacheln, darunter zuletzt besucht.' },
        { type: 'list', items: [
          'Der Stern an einem Treffer oder Ctrl D macht ihn zum Favoriten.',
          'Am PC ziehst du Favoriten in die gewünschte Reihenfolge. Rechtsklick (am Handy langes Drücken) bietet Verschieben, Icon ändern und Entfernen.',
          'Favoriten und Verlauf gelten je Konto und Ansicht und bleiben in diesem Browser gespeichert.'
        ] },
        { type: 'h', text: 'Aktionen und Hinweise' },
        { type: 'list', items: [
          'Aktionen: Server starten, neu starten oder herunterfahren, Snapshot anlegen, neuer Container, Server hinzufügen und als Administrator Benutzer oder Cluster hinzufügen. Was etwas verändert, fragt direkt in der Zeile nach.',
          'Die Aktionen schaltest du unter Einstellungen › Suche aus.',
          'Fehlt für eine Funktion noch eine Einrichtung (z. B. App Store ohne IP-Pool, öffentlicher Zugriff ohne Pangolin, kein E-Mail-Anbieter), zeigt die Suche den Grund und einen Knopf, der direkt an die richtige Stelle führt.'
        ] }
      ]
    },
    en: {
      title: 'Search', summary: 'Find servers, apps, pages, settings and actions with Ctrl K, favourites.',
      blocks: [
        { type: 'p', text: 'The search field at the top of every page finds servers, apps and areas of the portal. Open it with a click or with Ctrl K (Cmd K on a Mac).' },
        { type: 'img', src: 'classic/search', caption: 'The search with one result.' },
        { type: 'list', items: [
          'It searches name, cluster, IP and kind, and for pages also keywords.',
          'Every setting of every page is found, such as "password", "Maximum disk" or "Callback URL". Below the name you see exactly where it is, e.g. "Admin › Self-Service › Storage & limits". A click opens the page and the tab and lights up the field briefly in the accent colour, also from the user view into the administration.',
          'A server or an app opens its detail page directly.',
          'Use the arrow keys to pick a result, Tab jumps to the next group (Shift Tab to the previous one), Enter opens, Esc closes the search.',
          'On a phone the search takes the whole screen.'
        ] },
        { type: 'img', src: 'classic/search-settings', caption: 'Settings with their place in the administration.' },
        { type: 'h', text: 'Favourites and recently visited' },
        { type: 'p', text: 'Without a query the search shows your favourites as tiles (two rows at most) and below them the pages and servers you visited last.' },
        { type: 'img', src: 'classic/search-favorites', caption: 'Favourites as tiles, recently visited below.' },
        { type: 'list', items: [
          'The star on a result or Ctrl D makes it a favourite.',
          'On a computer you drag favourites into the order you like. A right click (a long press on a phone) offers Move, Change icon and Remove.',
          'Favourites and history are kept per account and view in this browser.'
        ] },
        { type: 'h', text: 'Actions and hints' },
        { type: 'list', items: [
          'Actions: start, restart or shut down a server, take a snapshot, new container, add a server and, as an administrator, add a user or a cluster. Anything that changes something asks right in the row.',
          'You switch the actions off under Settings › Search.',
          'If a feature still needs setting up (e.g. App Store without an IP pool, Public Access without Pangolin, no e-mail provider), the search shows the reason and a button that leads straight to the right place.'
        ] }
      ]
    }
  },
  {
    key: 'dashboard', group: 'start', icon: 'dashboard', app: 'dashboard',
    de: {
      title: 'Dashboard', summary: 'Alle Server, Apps und die Auslastung auf einen Blick.',
      blocks: [
        { type: 'p', text: 'Das Dashboard ist die Startseite des Portals.' },
        { type: 'img', src: 'classic/overview', caption: 'Übersicht, Kennzahlen und Auslastung.' },
        { type: 'list', items: [
          'Oben steht, wie viele Server und Apps du auf wie vielen Clustern hast. „Container erstellen“ legt direkt einen neuen Server an.',
          'Die Kacheln zeigen die Anzahl aller Server und Apps, wie viele davon laufen und wie viele gestoppt sind.',
          'Auslastung: CPU, RAM und Speicher über alle laufenden Server zusammen.',
          'Darunter stehen deine Apps und Server als Karten mit „Öffnen“, „Konsole“ und „Details“. „Alle Apps“ bzw. „Alle Server“ führt zur vollständigen Liste.'
        ] },
        { type: 'h', text: 'Bei „Only for me“: Cluster ganz oben' },
        { type: 'img', src: 'classic/overview-cluster', caption: 'Cluster Health, Cluster-Kacheln, Ceph, Nodes und Speicher.' },
        { type: 'list', items: [
          'Cluster Health: alles, was Aufmerksamkeit braucht (Node offline, kein Quorum, Ceph-Warnungen, volle Speicher), dazu Nodes online, Quorum, Ceph-Status und offene Updates. Ein Klick auf „Updates“ öffnet die Seite Updates.',
          'Die vier Kacheln zeigen den Cluster: CPU, RAM, Speicher (mit Ceph) und wie viele Gäste laufen.',
          'Ceph: OSDs, Placement Groups, Monitore, I/O, Belegung und Warnungen. Ohne Ceph fehlt das Modul.',
          'Nodes und Speicher: Auslastung je Node und je Speicher. Die Werte aktualisieren sich alle 30 Sekunden.',
          'Deine Server und Apps stehen darunter. Die früheren Kacheln (Server und Apps, Laufend, Gestoppt, Auslastung) kannst du über „Übersicht anpassen“ wieder einschalten.'
        ] },
        { type: 'tip', text: 'Mit „Übersicht anpassen“ unten auf der Seite stellst du die Module selbst zusammen (Kapitel „Eigene Übersicht“).' }
      ]
    },
    en: {
      title: 'Dashboard', summary: 'All servers, apps and usage at a glance.',
      blocks: [
        { type: 'p', text: 'The dashboard is the start page of the portal.' },
        { type: 'img', src: 'classic/overview', caption: 'Overview, key figures and usage.' },
        { type: 'list', items: [
          'The top shows how many servers and apps you have on how many clusters. "Create container" creates a new server right away.',
          'The tiles show the number of all servers and apps, how many are running and how many are stopped.',
          'Resource usage: CPU, RAM and storage of all running servers together.',
          'Below are your apps and servers as cards with "Open", "Console" and "Details". "All apps" or "All servers" leads to the full list.'
        ] },
        { type: 'h', text: 'In "Only for me": the cluster at the top' },
        { type: 'img', src: 'classic/overview-cluster', caption: 'Cluster health, cluster tiles, Ceph, nodes and storage.' },
        { type: 'list', items: [
          'Cluster health: everything that needs attention (node offline, no quorum, Ceph warnings, full storage), plus nodes online, quorum, Ceph state and pending updates. A click on "Updates" opens the Updates page.',
          'The four tiles show the cluster: CPU, RAM, storage (with Ceph) and how many guests are running.',
          'Ceph: OSDs, placement groups, monitors, I/O, usage and warnings. Without Ceph the module is left out.',
          'Nodes and storage: usage per node and per storage. The values refresh every 30 seconds.',
          'Your servers and apps follow below. The former tiles (servers and apps, running, stopped, usage) can be switched on again with "Customize overview".'
        ] },
        { type: 'tip', text: 'With "Customize overview" at the bottom of the page you put the modules together yourself (chapter "Own overview").' }
      ]
    }
  },

  // 1.5.58
  {
    "key": "overview-custom",
    "group": "start",
    "icon": "dashboard",
    "app": "dashboard",
    "de": {
      "title": "Eigene Übersicht",
      "summary": "Module auswählen und im Raster frei anordnen.",
      "blocks": [
        {
          "type": "p",
          "text": "Die Übersicht (Dashboard) besteht aus Modulen: Zusammenfassung, einzelne Kennzahlen, Auslastung, Apps und Server. Welche Module du siehst und wo sie stehen, legst du selbst fest."
        },
        {
          "type": "img",
          "src": "classic/overview-edit",
          "caption": "Die Übersicht beim Anpassen."
        },
        {
          "type": "steps",
          "items": [
            "Unten auf der Übersicht „Übersicht anpassen“ klicken.",
            "Oben unter „Module“ schaltest du Module mit dem Schalter ein oder aus.",
            "Ein Modul am Griff mit seinem Namen ziehen, um es zu verschieben. Mit den Pfeiltasten geht es auch.",
            "An der grünen Ecke unten rechts änderst du die Größe. Andere Module rücken dabei automatisch zur Seite.",
            "„Übersicht speichern“ unten rechts übernimmt alles. „Abbrechen“ verwirft die Änderungen, „Standard“ stellt die ursprüngliche Anordnung wieder her."
          ]
        },
        {
          "type": "h",
          "text": "Weitere Kacheln"
        },
        {
          "type": "p",
          "text": "Unter „Module“ gibt es zusätzliche Kacheln, die du nach Bedarf einschaltest. Nur eingeschaltete Kacheln laden Daten."
        },
        {
          "type": "img",
          "src": "classic/overview-tiles",
          "caption": "Server-Kachel, geplante Aufgaben, öffentliche Links und App-Updates."
        },
        {
          "type": "list",
          "items": [
            "Server-Kachel: ein wählbarer Server mit Status, CPU und RAM, IP zum Kopieren und den Knöpfen Details, Konsole, Neustart und Start bzw. Stopp.",
            "Geplante Aufgaben: die nächsten Läufe deiner Aufgaben mit dem letzten Ergebnis.",
            "Wartung: das nächste Wartungsfenster mit Countdown.",
            "Öffentliche Links: alle veröffentlichten Adressen deiner Server und Apps.",
            "App-Updates: welche deiner Apps ein Update haben."
          ]
        },
        {
          "type": "list",
          "items": [
            "Das Raster hat 12 Spalten. Eine Kennzahl ist 3 Spalten breit, die Listen nehmen die volle Breite. Jedes Modul ist 1h bis 4h hoch (beim Bearbeiten steht die Höhe am Griff), Module nebeneinander enden auf derselben Linie.",
            "Gespeichert wird an deinem Konto, nicht im Browser. Auf jedem Gerät siehst du dieselbe Übersicht.",
            "Auf dem Tablet hat das Raster 6 Spalten, auf dem Handy 2: kleine Kacheln stehen dort zu zweit, große untereinander.",
            "Als Administrator hast du zusätzlich eine eigene Übersicht in der Verwaltung, mit eigenen Modulen (siehe „Übersicht der Verwaltung“)."
          ]
        }
      ]
    },
    "en": {
      "title": "Own overview",
      "summary": "Choose modules and arrange them freely in a grid.",
      "blocks": [
        {
          "type": "p",
          "text": "The overview (dashboard) is made of modules: summary, single key figures, resource usage, apps and servers. You decide which modules you see and where they are."
        },
        {
          "type": "img",
          "src": "classic/overview-edit",
          "caption": "The overview while customizing."
        },
        {
          "type": "steps",
          "items": [
            "Click \"Customize overview\" at the bottom of the overview.",
            "Under \"Modules\" at the top, switch modules on or off.",
            "Drag a module by the handle with its name to move it. The arrow keys work too.",
            "Resize it at the green corner at the bottom right. Other modules move out of the way automatically.",
            "\"Save overview\" at the bottom right keeps everything. \"Cancel\" discards the changes, \"Default\" brings back the original layout."
          ]
        },
        {
          "type": "h",
          "text": "More tiles"
        },
        {
          "type": "p",
          "text": "Under \"Modules\" there are extra tiles that you switch on when you need them. Only tiles that are switched on load data."
        },
        {
          "type": "img",
          "src": "classic/overview-tiles",
          "caption": "Server tile, scheduled tasks, public links and app updates."
        },
        {
          "type": "list",
          "items": [
            "Server tile: a server of your choice with status, CPU and RAM, its IP to copy and the buttons Details, Console, Restart and Start or Stop.",
            "Scheduled tasks: the next runs of your tasks with the last result.",
            "Maintenance: the next maintenance window with a countdown.",
            "Public links: every published address of your servers and apps.",
            "App updates: which of your apps have an update."
          ]
        },
        {
          "type": "list",
          "items": [
            "The grid has 12 columns. A key figure is 3 columns wide, the lists use the full width. Every module is 1h to 4h high (while editing the height is shown at the handle), modules side by side end on the same line.",
            "It is saved to your account, not to the browser. Every device shows the same overview.",
            "On a tablet the grid has 6 columns, on a phone 2: small tiles sit in pairs there, large ones are stacked.",
            "As an administrator you also have an own overview in the administration, with its own modules (see \"Administration overview\")."
          ]
        }
      ]
    }
  },

  /* ---------------------------------------------------------- servers */
  {
    key: 'servers', group: 'servers', icon: 'server', app: 'services',
    de: {
      title: 'Serverliste', summary: 'Alle Server als Kacheln oder Tabelle, suchen und filtern.',
      blocks: [
        { type: 'p', text: 'Unter „Server“ stehen alle Server, die dir gehören, die du selbst erstellt hast oder die dir zugewiesen bzw. mit dir geteilt wurden. Apps aus dem App Store stehen unter „Apps“.' },
        { type: 'img', src: 'classic/servers', caption: 'Die Serverliste als Kacheln.' },
        { type: 'h', text: 'Suchen und filtern' },
        { type: 'list', items: [
          '„Server suchen“ filtert nach Name, Cluster, Node, ID und IP.',
          'Alle, Selbst erstellt und Vom Admin zeigen alle Server, nur deine eigenen oder nur die vom Administrator zugewiesenen. Die Zahl zeigt jeweils die Anzahl.',
          'Die beiden Symbole rechts wechseln zwischen Kacheln und Tabelle. Die Wahl wird gespeichert.'
        ] },
        { type: 'h', text: 'Eine Karte' },
        { type: 'list', items: [
          'Name, Typ (Container oder Virtuelle Maschine) und die ID, darunter Cluster und Node.',
          'Der Status rechts: Läuft oder Gestoppt. „Geteilt“ heißt, dass der Server mit anderen Benutzern geteilt ist.',
          'CPU und Arbeitsspeicher der letzten Stunde als Verlauf.',
          '„Konsole“ öffnet die Konsole in einem neuen Tab, „Details“ die Detailseite des Servers.'
        ] },
        { type: 'img', src: 'classic/servers-list', caption: 'Die gleiche Liste als Tabelle.' },
        { type: 'p', text: 'In der Tabelle stehen Typ, CPU und Speicher nebeneinander. Die Knöpfe am Ende der Zeile öffnen die Konsole und weitere Aktionen.' }
      ]
    },
    en: {
      title: 'Server list', summary: 'All servers as tiles or table, search and filter.',
      blocks: [
        { type: 'p', text: '"Server" lists every server you own, created yourself or that was assigned or shared with you. Apps from the App Store are under "Apps".' },
        { type: 'img', src: 'classic/servers', caption: 'The server list as tiles.' },
        { type: 'h', text: 'Search and filter' },
        { type: 'list', items: [
          '"Search servers" filters by name, cluster, node, ID and IP.',
          'All, Self created and Admin assigned show all servers, only your own, or only the ones the administrator assigned. The number shows how many there are.',
          'The two icons on the right switch between tiles and table. The choice is remembered.'
        ] },
        { type: 'h', text: 'A card' },
        { type: 'list', items: [
          'Name, type (container or virtual machine) and the ID, below that cluster and node.',
          'The status on the right: Running or Stopped. "Shared" means the server is shared with other users.',
          'CPU and memory of the last hour as a chart.',
          '"Console" opens the console in a new tab, "Details" opens the detail page of the server.'
        ] },
        { type: 'img', src: 'classic/servers-list', caption: 'The same list as a table.' },
        { type: 'p', text: 'The table shows type, CPU and storage side by side. The buttons at the end of a row open the console and further actions.' }
      ]
    }
  },
  {
    key: 'server-create', group: 'servers', icon: 'server', app: 'services',
    de: {
      title: 'Neuen Server erstellen', summary: 'Container aus einer Vorlage oder VM von einem ISO-Image.',
      blocks: [
        { type: 'p', text: 'Neue Server legst du mit „Container erstellen“ auf dem Dashboard oder in der Serverliste an. Es öffnet sich ein Dialog.' },
        { type: 'img', src: 'classic/server-create', caption: 'Der Dialog für einen neuen Container.' },
        { type: 'h', text: 'Container oder virtuelle Maschine' },
        { type: 'list', items: [
          'Container: fertig eingerichtet aus einem Template, in wenigen Minuten bereit.',
          'Virtuelle Maschine: startet vom ISO-Image, das Betriebssystem installierst du selbst in der Konsole. Den Reiter gibt es nur, wenn der Cluster VMs erlaubt.'
        ] },
        { type: 'h', text: 'Die Felder' },
        { type: 'list', items: [
          'Cluster: wo der Server laufen soll. Die Grenzen für CPU, RAM und Festplatte hängen vom Cluster ab.',
          'Hostname: Name des Servers, nur Kleinbuchstaben, Zahlen und Bindestriche.',
          'Template (Container) bzw. ISO-Image (VM): das Betriebssystem.',
          'CPU-Kerne, RAM und Festplatte: die Größe, mit den Reglern eingestellt. Später kannst du nur noch erhöhen.',
          'Root-Passwort (Container): mindestens 8 Zeichen.'
        ] },
        { type: 'steps', items: [
          '„Container erstellen“ klicken.',
          'Cluster wählen und Container oder Virtuelle Maschine auswählen.',
          'Hostname eintragen und das Template wählen.',
          'Größe mit den Reglern einstellen und das Root-Passwort festlegen.',
          'Unten rechts „Container erstellen“ klicken. Der Fortschritt erscheint auf der Seite, du kannst währenddessen weiterarbeiten.'
        ] },
        { type: 'h', text: 'Platzierung, Netzwerk und Optionen (Only for me)' },
        { type: 'list', items: [
          'Platzierung: Node selbst wählen oder „Automatisch“, CT-ID frei wählen (leer = nächste freie ID). Eine belegte ID meldet der Dialog sofort.',
          'Netzwerk: Portal-Pool (nächste freie Adresse des Clusters), Statische IP mit Subnetzmaske und Gateway oder DHCP. Dazu Bridge der Node, VLAN-ID, MTU, DNS-Server und Suchdomäne. Eine statische IP wird gegen bekannte Server und per Ping geprüft.',
          'Container-Optionen: Nesting, keyctl, FUSE und Beim Booten starten. keyctl und FUSE erlaubt Proxmox nur root@pam; fehlt das Recht, lässt UPC sie mit Hinweis im Protokoll weg.',
          'Liegt ein Template nur auf einzelnen Nodes, nimmt UPC nur diese Nodes und nennt den Grund, wenn dort kein Platz ist.',
          'VMID-Bereich und IP-Pool sind optional (Admin › Self-Service). Ohne Bereich nimmt UPC die nächste freie ID ab 100, ohne Pool fehlt „Portal-Pool“ und Statische IP ist vorausgewählt. Apps aus dem App Store brauchen weiter einen IP-Pool.'
        ] },
        { type: 'tip', text: 'Installiere in VMs danach den QEMU Guest Agent (Windows: VirtIO Guest Tools). Er wird für Aufgaben, Datei-Upload und die Speicheranzeige gebraucht.' }
      ]
    },
    en: {
      title: 'Create a new server', summary: 'A container from a template or a VM from an ISO image.',
      blocks: [
        { type: 'p', text: 'Create new servers with "Create container" on the dashboard or in the server list. A dialog opens.' },
        { type: 'img', src: 'classic/server-create', caption: 'The dialog for a new container.' },
        { type: 'h', text: 'Container or virtual machine' },
        { type: 'list', items: [
          'Container: ready to use from a template, available within minutes.',
          'Virtual machine: boots from an ISO image and you install the operating system yourself in the console. The tab only appears if the cluster allows VMs.'
        ] },
        { type: 'h', text: 'The fields' },
        { type: 'list', items: [
          'Cluster: where the server should run. The limits for CPU, RAM and disk depend on the cluster.',
          'Hostname: name of the server, only lowercase letters, numbers and hyphens.',
          'Template (container) or ISO image (VM): the operating system.',
          'CPU cores, RAM and disk: the size, set with the sliders. Later you can only increase it.',
          'Root password (container): at least 8 characters.'
        ] },
        { type: 'steps', items: [
          'Click "Create container".',
          'Choose the cluster and select Container or Virtual machine.',
          'Enter the hostname and choose the template.',
          'Set the size with the sliders and choose the root password.',
          'Click "Create container" at the bottom right. The progress shows on the page, you can keep working meanwhile.'
        ] },
        { type: 'h', text: 'Placement, network and options (Only for me)' },
        { type: 'list', items: [
          'Placement: choose the node yourself or "Automatic", and pick the CT ID (empty = next free ID). The dialog reports an ID in use right away.',
          'Network: Portal pool (next free address of the cluster), Static IP with subnet mask and gateway, or DHCP. Plus the bridge of the node, VLAN ID, MTU, DNS servers and search domain. A static IP is checked against known servers and by ping.',
          'Container options: Nesting, keyctl, FUSE and Start on boot. Proxmox allows keyctl and FUSE only for root@pam; without that right UPC leaves them out with a note in the log.',
          'If a template is only on some nodes, UPC uses only those nodes and names the reason when there is no room there.',
          'VMID range and IP pool are optional (Admin › Self-Service). Without a range UPC takes the next free ID from 100, without a pool "Portal pool" is missing and Static IP is preselected. Apps from the App Store still need an IP pool.'
        ] },
        { type: 'tip', text: 'Install the QEMU Guest Agent in VMs afterwards (Windows: VirtIO Guest Tools). It is needed for tasks, file upload and the storage display.' }
      ]
    }
  },
  {
    key: 'server-clone', group: 'servers', icon: 'copy', app: 'services',
    de: {
      title: 'Server klonen', summary: 'Aus einem Container schnell eine Kopie mit gleicher Größe und gleichen SSH-Keys machen.',
      blocks: [
        { type: 'p', text: 'Mit „Klonen“ machst du aus einem deiner Container eine vollständige Kopie, z. B. aus web-01 schnell web-02. Die Kopie hat denselben Inhalt, dieselben SSH-Keys und deine Zugangsdaten, bekommt aber einen eigenen Namen, eine eigene ID und eine eigene IP-Adresse.' },
        { type: 'h', text: 'So klonst du einen Server' },
        { type: 'steps', items: [
          'Den Server öffnen („Details“) und oben „Klonen“ klicken.',
          'Den Namen der Kopie prüfen. Vorgeschlagen wird der nächste freie Name, z. B. web-02.',
          'CPU-Kerne, RAM und Festplatte einstellen. Die Festplatte ist mindestens so groß wie beim Original, nach oben gilt das Limit des Clusters.',
          'Optional ein neues Root-Passwort eintragen. Leer gelassen behält die Kopie das Passwort des Originals.',
          'Bei „Only for me“ unter „Network“ Statische IP (IP, Subnetz, Gateway, DNS), DHCP oder, wenn ein IP-Pool gesetzt ist, Portal-Pool wählen. Bridge und VLAN bleiben die des Originals.',
          '„Kopie erstellen“ klicken. Den Fortschritt siehst du wie beim Erstellen eines neuen Servers.'
        ] },
        { type: 'h', text: 'Gut zu wissen' },
        { type: 'list', items: [
          'Ein laufender Server wird über einen kurzen Snapshot kopiert und läuft dabei weiter. Der Snapshot wird danach automatisch gelöscht.',
          'Kann der Speicher keine Snapshots, stoppe den Server und klone ihn dann.',
          'Nicht mitkopiert werden öffentlicher Zugriff, Aufgaben, Backups, Zeitpläne und Freigaben. Richte sie für die Kopie bei Bedarf neu ein.',
          'Die Kopie ist ein eigener Server mit eigenen Ressourcen.',
          'Klonen gibt es für Container, die du selbst erstellt hast. Virtuelle Maschinen, Apps aus dem App Store und mit dir geteilte Server lassen sich nicht klonen.'
        ] },
        { type: 'tip', text: 'Läuft im Original eine Anwendung mit fester Adresse oder Lizenz, prüfe nach dem Klonen ihre Einstellungen. Die Kopie hat eine neue IP-Adresse.' }
      ]
    },
    en: {
      title: 'Clone a server', summary: 'Quickly copy a container with the same size and the same SSH keys.',
      blocks: [
        { type: 'p', text: 'With "Clone" you turn one of your containers into a complete copy, e.g. web-01 into web-02 in no time. The copy has the same content, the same SSH keys and your credentials, but gets its own name, ID and IP address.' },
        { type: 'h', text: 'How to clone a server' },
        { type: 'steps', items: [
          'Open the server ("Details") and click "Clone" at the top.',
          'Check the name of the copy. The next free name is suggested, e.g. web-02.',
          'Set CPU cores, RAM and disk. The disk is at least as large as the original, the cluster limit is the maximum.',
          'Optionally enter a new root password. Left empty, the copy keeps the password of the original.',
          'In "Only for me" choose under "Network" Static IP (IP, subnet, gateway, DNS), DHCP or, when an IP pool is set, Portal pool. Bridge and VLAN stay those of the original.',
          'Click "Create copy". You follow the progress like when creating a new server.'
        ] },
        { type: 'h', text: 'Good to know' },
        { type: 'list', items: [
          'A running server is copied from a short snapshot and keeps running. The snapshot is deleted automatically afterwards.',
          'If the storage cannot take snapshots, stop the server and clone it then.',
          'Public access, tasks, backups, schedules and sharing are not copied. Set them up again for the copy if needed.',
          'The copy is a server of its own with its own resources.',
          'Cloning is available for containers you created yourself. Virtual machines, apps from the App Store and servers shared with you cannot be cloned.'
        ] },
        { type: 'tip', text: 'If the original runs an application with a fixed address or licence, check its settings after cloning. The copy has a new IP address.' }
      ]
    }
  },
  {
    key: 'server-detail', group: 'servers', icon: 'server', app: 'services',
    de: {
      title: 'Server Details', summary: 'Starten, stoppen, Konsole, Dateien und die Bereiche eines Servers.',
      blocks: [
        { type: 'p', text: '„Details“ an einer Serverkarte öffnet die Detailseite. Der Pfeil über dem Namen führt zurück zur Liste.' },
        { type: 'img', src: 'classic/server-detail', caption: 'Die Detailseite mit dem Bereich Übersicht.' },
        { type: 'h', text: 'Der Kopf' },
        { type: 'list', items: [
          'Typ und ID, Name, Status mit Laufzeit, IP-Adresse (Klick kopiert sie) und Betriebssystem.',
          'Starten, Neustarten und Stoppen steuern den Server. Was gerade nicht geht, ist ausgegraut.',
          '„Konsole“ öffnet den Server in einem neuen Tab (Kapitel Konsole).',
          '„Dateien“ öffnet den Dateimanager zum Hoch- und Herunterladen.',
          '„Öffentlicher Zugriff“ führt zu den öffentlichen Adressen dieses Servers.',
          '„Klonen“ erstellt eine Kopie des Containers (eigenes Kapitel).'
        ] },
        { type: 'h', text: 'Die Bereiche' },
        { type: 'p', text: 'Die Bereiche stehen links untereinander, nummeriert. Darunter siehst du Cluster, Node, ID und deine Rolle. Auf dem Handy werden die Bereiche zu einer Leiste zum Wischen. Welche Bereiche erscheinen, hängt von deiner Rolle für diesen Server ab:' },
        { type: 'list', items: [
          'Übersicht: vCPU, RAM, Speicher und Laufzeit mit Segmentbalken und Details wie Cluster, Node, Typ, ID und Status.',
          'Snapshots: Zwischenstände des Servers anlegen, zurücksetzen und löschen.',
          'Zugriff & SSH: Verbindungsdaten, Links und Zugangsdaten.',
          'Ressourcen & Start: Autostart und Ressourcen erweitern.',
          'Freigabe: den Server mit anderen Benutzern teilen (nur im Modus „Mit Freunden teilen“).',
          'Gefahrenzone: Eigentum übertragen und den Server löschen, nur für den Eigentümer.'
        ] },
        { type: 'h', text: 'Snapshots' },
        { type: 'p', text: 'Der Bereich Snapshots zeigt oben die Anzahl im Verhältnis zur erlaubten Anzahl, den neuesten und den ältesten Snapshot und wie lange sie aufbewahrt werden. Darunter steht jeder Snapshot als Zeile mit Erstellt, Alter, Typ (automatisch oder manuell) und ob der Arbeitsspeicher mitgesichert ist.' },
        { type: 'img', src: 'classic/snapshots', caption: 'Der Bereich Snapshots eines Servers.' },
        { type: 'list', items: [
          '„Rollback“ setzt den Server auf den Snapshot zurück, der Papierkorb löscht ihn. Beides bestätigst du direkt in der Zeile.',
          '„Snapshot erstellen“ unten rechts legt einen neuen an, wahlweise mit Arbeitsspeicher.'
        ] },
        { type: 'tip', text: 'Die Segmentbalken werden gelb ab 70 % und rot ab 90 % Auslastung. Bei VMs braucht die Anzeige des belegten Speichers den QEMU Guest Agent.' }
      ]
    },
    en: {
      title: 'Server details', summary: 'Start, stop, console, files and the sections of a server.',
      blocks: [
        { type: 'p', text: '"Details" on a server card opens the detail page. The arrow above the name leads back to the list.' },
        { type: 'img', src: 'classic/server-detail', caption: 'The detail page with the Overview section.' },
        { type: 'h', text: 'The header' },
        { type: 'list', items: [
          'Type and ID, name, status with uptime, IP address (a click copies it) and operating system.',
          'Start, Restart and Stop control the server. What is not possible right now is greyed out.',
          '"Console" opens the server in a new tab (chapter Console).',
          '"Files" opens the file manager for uploads and downloads.',
          '"Public Access" leads to the public access of this server.',
          '"Clone" creates a copy of the container (own chapter).'
        ] },
        { type: 'h', text: 'The sections' },
        { type: 'p', text: 'The sections are listed on the left, numbered. Below them you see cluster, node, ID and your role. On a phone the sections become a row you swipe. Which sections appear depends on your role for this server:' },
        { type: 'list', items: [
          'Overview: vCPU, RAM, storage and uptime with segment bars and details such as cluster, node, type, ID and status.',
          'Access & SSH: connection data, links and credentials.',
          'Resources & start: automatic start and expanding resources.',
          'Snapshots: take, roll back and delete snapshots of the server.',
          'Sharing: share the server with other users (only in "Share with friends").',
          'Danger zone: transfer ownership and delete the server, owner only.'
        ] },
        { type: 'h', text: 'Snapshots' },
        { type: 'p', text: 'The Snapshots section shows at the top how many snapshots exist compared to the allowed number, the newest and the oldest one and how long they are kept. Below, every snapshot is a row with Created, Age, Type (automatic or manual) and whether the memory is included.' },
        { type: 'img', src: 'classic/snapshots', caption: 'The Snapshots section of a server.' },
        { type: 'list', items: [
          '"Rollback" sets the server back to the snapshot, the bin deletes it. You confirm both right in the row.',
          '"Create snapshot" at the bottom right takes a new one, with memory if you like.'
        ] },
        { type: 'tip', text: 'The segment bars turn yellow from 70 % and red from 90 % usage. For VMs the used storage needs the QEMU Guest Agent.' }
      ]
    }
  },
  {
    key: 'server-access', group: 'servers', icon: 'link', app: 'services',
    de: {
      title: 'Zugriff & SSH', summary: 'Adressen, IP, SSH und gespeicherte Zugangsdaten.',
      blocks: [
        { type: 'img', src: 'classic/server-access', caption: 'Der Bereich Zugriff & SSH.' },
        { type: 'h', text: 'Adressen' },
        { type: 'p', text: 'Alle Adressen des Servers stehen in einer Liste. Adressen aus dem öffentlichen Zugriff (Pangolin) kommen von selbst dazu und tragen den Tag „Öffentlicher Zugriff“; ändern oder löschen lassen sie sich nur dort. Mit „Adresse hinzufügen“ trägst du weitere Adressen ein, etwa wenn auf dem Server mehrere Seiten laufen; sie tragen den Tag „Eigene“ und lassen sich mit dem Mülleimer wieder entfernen.' },
        { type: 'list', items: [
          'Der Stern legt fest, welche Adresse der Knopf „Öffnen“ oben nimmt. Die Adresse mit Stern ist farbig hervorgehoben.',
          'Ohne Stern nimmt „Öffnen“ die erste Adresse der Liste. Wird die Adresse mit Stern entfernt, wandert der Stern zur ersten.',
          'Der Kopierknopf kopiert die Adresse.'
        ] },
        { type: 'h', text: 'Verbindung' },
        { type: 'list', items: [
          'Admin-Seite: öffnet die hinterlegte Verwaltungsseite in einem neuen Tab.',
          'IP-Adresse: die interne Adresse des Servers.',
          'SSH: Adresse und Port für SSH.'
        ] },
        { type: 'h', text: 'Admin-Seite' },
        { type: 'p', text: 'Trage die „Admin-Seiten-URL“ ein und speichere mit „Links speichern“.' },
        { type: 'h', text: 'Zugangsdaten' },
        { type: 'p', text: 'Weiter unten liegen Benutzernamen und Passwörter für den Server. Einträge vom Administrator sind schreibgeschützt, du kannst sie aber ansehen und kopieren.' },
        { type: 'list', items: [
          'Mit „Für SSH-Konsole verwenden“ meldet sich die Browser-Konsole automatisch mit diesen Daten an.',
          'Bei VMs nutzt „Für Remote Desktop verwenden“ die Daten für die RDP-Anmeldung.',
          'Beim Bearbeiten das Passwort leer lassen, um das aktuelle zu behalten.'
        ] },
        { type: 'tip', text: 'Ob du Zugangsdaten sehen darfst, hängt bei geteilten Servern von deiner Rolle ab.' }
      ]
    },
    en: {
      title: 'Access & SSH', summary: 'Addresses, IP, SSH and stored credentials.',
      blocks: [
        { type: 'img', src: 'classic/server-access', caption: 'The Access & SSH section.' },
        { type: 'h', text: 'Addresses' },
        { type: 'p', text: 'All addresses of the server are in one list. Addresses from Public Access (Pangolin) come in by themselves and carry the tag "Public Access"; they are changed or removed there. With "Add address" you add more addresses, for example when the server runs several sites; they carry the tag "Own" and can be removed with the trash button.' },
        { type: 'list', items: [
          'The star sets which address the Open button at the top takes. The starred address is shown in color.',
          'Without a star, Open takes the first address of the list. If the starred address is removed, the star moves to the first one.',
          'The copy button copies the address.'
        ] },
        { type: 'h', text: 'Connection' },
        { type: 'list', items: [
          'Admin page: opens the stored admin page in a new tab.',
          'IP address: the internal address of the server.',
          'SSH: address and port for SSH.'
        ] },
        { type: 'h', text: 'Admin page' },
        { type: 'p', text: 'Enter the "Admin page URL" and save with "Save links".' },
        { type: 'h', text: 'Credentials' },
        { type: 'p', text: 'Further down are user names and passwords for the server. Entries from the administrator are read only, but you can view and copy them.' },
        { type: 'list', items: [
          'With "Use for SSH console" the browser console signs in with these details automatically.',
          'For VMs "Use for Remote Desktop" uses them for the RDP sign in.',
          'When editing, leave the password empty to keep the current one.'
        ] },
        { type: 'tip', text: 'Whether you may see credentials of a shared server depends on your role.' }
      ]
    }
  },
  {
    key: 'server-resources', group: 'servers', icon: 'server', app: 'services',
    de: {
      title: 'Ressourcen & Start', summary: 'Autostart und CPU, RAM und Speicher erweitern.',
      blocks: [
        { type: 'h', text: 'Automatisch starten' },
        { type: 'p', text: 'Der Schalter „Beim Start der Node automatisch starten“ legt fest, ob Proxmox den Server nach einem Neustart der Node (z. B. nach einer Wartung) wieder startet. Ist er aus, bleibt der Server gestoppt, bis du ihn selbst startest.' },
        { type: 'h', text: 'Ressourcen erweitern' },
        { type: 'list', items: [
          'CPU, RAM (GB) und Speicher (GB) lassen sich nur erhöhen, nie verkleinern.',
          'Unter jedem Feld stehen der aktuelle Wert und das Maximum des Clusters.',
          'Mit dem Knopf unten rechts übernimmst du die neuen Werte.'
        ] },
        { type: 'tip', text: 'Mehr Speicher wird sofort zugeteilt. In VMs musst du die Partition im Betriebssystem danach selbst vergrößern.' }
      ]
    },
    en: {
      title: 'Resources & start', summary: 'Automatic start and expanding CPU, RAM and storage.',
      blocks: [
        { type: 'h', text: 'Automatic start' },
        { type: 'p', text: 'The switch "Start automatically on node boot" decides whether Proxmox starts the server again after the node restarts (e.g. after maintenance). If it is off, the server stays stopped until you start it yourself.' },
        { type: 'h', text: 'Expand resources' },
        { type: 'list', items: [
          'CPU, RAM (GB) and storage (GB) can only be increased, never reduced.',
          'Below each field you see the current value and the cluster maximum.',
          '"Apply resources" at the bottom right applies the new values.'
        ] },
        { type: 'tip', text: 'Extra storage is assigned immediately. In VMs you have to grow the partition in the operating system yourself.' }
      ]
    }
  },
  {
    key: 'server-sharing', sharedOnly: true, group: 'servers', icon: 'link', app: 'services',
    de: {
      title: 'Freigabe und Gefahrenzone', summary: 'Andere Benutzer einladen, Eigentum abgeben, Server löschen.',
      blocks: [
        { type: 'p', text: 'Im Bereich „Freigabe“ lädst du andere Portal-Benutzer zu deinem Server ein und legst genau fest, was sie dürfen. Administratoren können nicht eingeladen werden.' },
        { type: 'steps', items: [
          'Bei „Benutzer“ den Benutzer auswählen.',
          'Bei „Rolle“ die Rolle wählen. Darunter steht, was die Rolle erlaubt.',
          '„Benutzer einladen“ klicken. Der Benutzer bekommt eine E-Mail.'
        ] },
        { type: 'list', items: [
          'Nur anzeigen: Status, Metriken, Links und Logs ansehen.',
          'Operator: zusätzlich Starten, Stoppen und Neustarten.',
          'Console Operator: zusätzlich Konsolenzugriff.',
          'Ressourcen-Manager: zusätzlich Ressourcen erweitern und Backups verwalten.',
          'Vollzugriff: alles wie der Eigentümer, außer Übertragen oder Löschen.'
        ] },
        { type: 'p', text: 'Unter „Freigegeben für“ änderst du die Rolle jederzeit oder entfernst den Zugriff mit „Zugriff entfernen“.' },
        { type: 'h', text: 'Gefahrenzone' },
        { type: 'list', items: [
          'Eigentum übertragen: Du gibst den Server vollständig an einen anderen normalen Benutzer ab. Du verlierst sofort jeden Zugriff.',
          'Löschen: entfernt den Server aus Proxmox und dem Portal. Zur Sicherheit bestätigst du direkt auf der Seite. Das lässt sich nicht rückgängig machen.'
        ] },
        { type: 'tip', text: 'Übertragen und Löschen kann nur der Eigentümer. Mit dir geteilte Server zeigen die Gefahrenzone nicht.' }
      ]
    },
    en: {
      title: 'Sharing and danger zone', summary: 'Invite other users, hand over ownership, delete a server.',
      blocks: [
        { type: 'p', text: 'In the "Sharing" section you invite other portal users to your server and decide exactly what they may do. Administrators cannot be invited.' },
        { type: 'steps', items: [
          'Pick the user under "User".',
          'Pick the role under "Role". Below it you see what the role allows.',
          'Click "Invite user". The user gets an e-mail.'
        ] },
        { type: 'list', items: [
          'View only: see status, metrics, links and logs.',
          'Operator: additionally start, stop and restart.',
          'Console operator: additionally console access.',
          'Resource manager: additionally grow resources and manage backups.',
          'Full access: everything the owner can do, except transfer or delete.'
        ] },
        { type: 'p', text: 'Under "Shared with" you change the role at any time or remove access with "Remove access".' },
        { type: 'h', text: 'Danger zone' },
        { type: 'list', items: [
          'Transfer ownership: you hand the server over completely to another regular user. You lose all access immediately.',
          'Delete container: removes the server from Proxmox and the portal. For safety you confirm right on the page. This cannot be undone.'
        ] },
        { type: 'tip', text: 'Only the owner can transfer or delete. Servers shared with you do not show the danger zone.' }
      ]
    }
  },
  // 1.5.158: servers without a cluster
  {
    key: 'external-servers', group: 'servers', icon: 'server', app: 'services',
    de: {
      title: 'Server ohne Cluster', summary: 'Andere Server per SSH: Konsole, SSH-Login und Basisinfos.',
      blocks: [
        { type: 'p', text: 'Auch Server, die zu keinem Proxmox-Cluster gehören, kannst du ins Portal holen, solange sie per SSH erreichbar sind. Sie stehen mit der Pille „Extern“ in der Serverliste.' },
        { type: 'img', src: 'classic/external-servers', caption: 'Ein Server ohne Cluster: Basisinfos, Konsole und SSH-Login.' },
        { type: 'steps', items: [
          'Unter Server auf „Server hinzufügen“ klicken und beim Cluster „Kein Cluster (Server per SSH)“ wählen.',
          'Name, Adresse (IP oder Hostname), SSH-Port, Benutzer und Passwort eintragen. Webseite und Admin-Seite sind optional.',
          '„Hinzufügen“ klicken. Das Portal prüft gleich, ob der Server antwortet.'
        ] },
        { type: 'h', text: 'Was geht und was nicht' },
        { type: 'list', items: [
          'Konsole über SSH, der gespeicherte SSH-Login und Basisinfos: Betriebssystem, Laufzeit, Last, RAM und Festplatte /. Die Infos holt das Portal alle 5 Minuten, „Aktualisieren“ sofort.',
          'Keine Updates, kein Dateimanager, keine Backups und kein Start/Stopp, weil dafür Proxmox fehlt.',
          'Das Passwort liegt verschlüsselt im Portal und kommt nie in den Browser. Das Portal führt auf dem Server nur einen festen, lesenden Befehl für die Infos aus.'
        ] },
        { type: 'p', text: 'Bei „Mit Freunden teilen“ legt der Administrator solche Server unter Verwaltung › Server an und gibt sie einem Benutzer oder einer Gruppe. Ein Benutzer kann dort einen eigenen SSH-Login hinterlegen, der dann vor dem des Administrators gilt.' },
        { type: 'tip', text: 'Unter Details › Einstellungen änderst du Name, Webseite und Admin-Seite. „Aus dem Portal entfernen“ löscht nur den Eintrag im Portal, der Server selbst bleibt unberührt.' }
      ]
    },
    en: {
      title: 'Servers without a cluster', summary: 'Other servers over SSH: console, SSH login and basic information.',
      blocks: [
        { type: 'p', text: 'Servers that belong to no Proxmox cluster can join the portal too, as long as they are reachable over SSH. They show the pill "External" in the server list.' },
        { type: 'img', src: 'classic/external-servers', caption: 'A server without a cluster: basic information, console and SSH login.' },
        { type: 'steps', items: [
          'Under Servers click "Add server" and choose "No cluster (server over SSH)" as the cluster.',
          'Enter name, address (IP or host name), SSH port, user and password. Website and admin page are optional.',
          'Click "Add". The portal checks right away whether the server answers.'
        ] },
        { type: 'h', text: 'What works and what does not' },
        { type: 'list', items: [
          'Console over SSH, the stored SSH login and basic information: operating system, uptime, load, RAM and disk /. The portal reads them every 5 minutes, "Refresh" does it at once.',
          'No updates, no file manager, no backups and no start/stop, because Proxmox is missing for that.',
          'The password is stored encrypted in the portal and never reaches the browser. On the server the portal only runs one fixed, read-only command for the information.'
        ] },
        { type: 'p', text: 'With "Share with friends" the administrator adds such servers under Administration › Servers and gives them to a user or a group. A user can store an own SSH login there, which then counts before the one of the administrator.' },
        { type: 'tip', text: 'Under Details › Settings you change name, website and admin page. "Remove from the portal" only deletes the entry in the portal, the server itself stays untouched.' }
      ]
    }
  },
  {
    key: 'console', group: 'servers', icon: 'terminal', app: 'services',
    de: {
      title: 'Konsole und Dateien', summary: 'Terminal, grafische Konsole, Remote Desktop und Dateimanager.',
      blocks: [
        { type: 'p', text: '„Konsole“ auf einer Karte oder „Konsole öffnen“ auf der Detailseite öffnet den Server in einem neuen Browser-Tab, ganz ohne zusätzliche Software. Ist der Server gestoppt, startest du ihn dort mit „Maschine starten“.' },
        { type: 'list', items: [
          'Container und Linux-Server: ein Terminal im Browser. Mit hinterlegten SSH-Zugangsdaten meldet es sich per SSH an.',
          'VMs: die grafische Konsole (VNC), also der Bildschirm der VM, z. B. für die Installation.',
          'Windows-VMs mit aktivem Remote Desktop: RDP für eine flüssigere Sitzung.'
        ] },
        { type: 'h', text: 'Dateien' },
        { type: 'p', text: '„Dateien“ auf der Detailseite öffnet den Dateimanager. Container laufen über den Tiks, VMs über den QEMU Guest Agent oder ohne Agent per SFTP mit der hinterlegten SSH-Anmeldung.' },
        { type: 'p', text: 'Ein Doppelklick öffnet eine Datei direkt im Portal, ohne Download: Textdateien wie .txt, .log, .conf, .yml, .json, .sh oder .env im Editor, Markdown (.md) und SVG als Vorschau mit Umschalter „Bearbeiten“, dazu Bilder, PDF, Audio und Video bis 25 MB. Große Logs zeigen ihr Ende.' },
        { type: 'p', text: 'Mehrere Einträge wählst du mit den Kästchen aus, „Alle auswählen“ steht im Kopf der Liste. Am Computer gehen auch Strg Klick, Umschalt Klick, Umschalt mit den Pfeiltasten, Leertaste und Strg A, Esc hebt die Auswahl auf.' },
        { type: 'tip', text: 'Jede Konsolensitzung wird protokolliert und erscheint unter Logs bei „Konsolensitzungen“.' }
      ]
    },
    en: {
      title: 'Console and files', summary: 'Terminal, graphical console, Remote Desktop and file manager.',
      blocks: [
        { type: 'p', text: '"Console" on a card or "Open console" on the detail page opens the server in a new browser tab, without any extra software. If the server is stopped, start it there with "Start machine".' },
        { type: 'list', items: [
          'Containers and Linux servers: a terminal in the browser. With stored SSH credentials it signs in via SSH.',
          'VMs: the graphical console (VNC), i.e. the screen of the VM, e.g. for the installation.',
          'Windows VMs with Remote Desktop enabled: RDP for a smoother session.'
        ] },
        { type: 'h', text: 'Files' },
        { type: 'p', text: '"Files" on the detail page opens the file manager. Containers go through the Tiks, VMs through the QEMU Guest Agent or, without an agent, via SFTP with the stored SSH login.' },
        { type: 'p', text: 'A double click opens a file right in the portal, without a download: text files such as .txt, .log, .conf, .yml, .json, .sh or .env in the editor, Markdown (.md) and SVG as a preview with an "Edit" switch, plus images, PDF, audio and video up to 25 MB. Large logs show their end.' },
        { type: 'p', text: 'Select several entries with the boxes; "Select all" is in the head of the list. On a computer, Ctrl click, Shift click, Shift with the arrow keys, Space and Ctrl A work too, and Esc clears the selection.' },
        { type: 'tip', text: 'Every console session is logged and shows up under Logs in "Console sessions".' }
      ]
    }
  },

  /* ------------------------------------------------------------- apps */
  {
    key: 'appstore', group: 'apps', icon: 'store', app: 'appstore',
    de: {
      title: 'App Store', summary: 'Fertige Anwendungen finden, installieren oder wünschen.',
      blocks: [
        { type: 'p', text: 'Im App Store findest du fertige Anwendungen. Das Portal erstellt für jede App einen eigenen Container, installiert sie und richtet Zugriff und Zugangsdaten automatisch ein.' },
        { type: 'list', items: [
          'Oben steht das Schaufenster mit empfohlenen Apps, darunter eine Reihe Kacheln je Bereich. „Alle“ neben einem Bereich zeigt alle seine Apps.',
          '„Apps durchsuchen“ filtert nach Name und Beschreibung, die Chips darunter nach Bereich: Produktivität, Entwicklung & KI, Medien & Spiele, Betrieb & Sicherheit und Weitere.',
          'Der Haken oben rechts an einer Kachel zeigt eine geprüfte App. Installierte Apps tragen „Installiert“ und einen Knopf „Öffnen“.',
          'Ein Klick auf eine Kachel öffnet die Detailseite: Bilder der App, Beschreibung, nächste Schritte nach der Installation und rechts Ressourcen, Adresse und Projektseite.',
          'Ist „Installieren“ ausgegraut, kann die App gerade nicht installiert werden, z. B. weil kein Cluster genug Ressourcen hat. Der Grund steht auf der Detailseite.',
          '„Meine Apps“ oben rechts führt zu deinen installierten Apps.'
        ] },
        { type: 'img', src: 'classic/appstore', caption: 'Der App Store mit Schaufenster und Bereichen.' },
        { type: 'h', text: 'Installieren' },
        { type: 'steps', items: [
          'An der Kachel oder auf der Detailseite „Installieren“ klicken.',
          'Cluster wählen und den Hostnamen prüfen. Er wird auch für die öffentliche Subdomain verwendet.',
          'CPU-Kerne, RAM und Festplatte mit den Reglern festlegen.',
          'Die Felder der App ausfüllen, z. B. Admin-Benutzer oder E-Mail.',
          'Unten rechts „Installieren“ klicken. Den Fortschritt siehst du unter Apps.'
        ] },
      ]
    },
    en: {
      title: 'App Store', summary: 'Find, install or request ready-made applications.',
      blocks: [
        { type: 'p', text: 'The App Store offers ready-made applications. The portal creates a container for every app, installs it and sets up access and credentials automatically.' },
        { type: 'list', items: [
          'At the top is the highlight with featured apps, below it one row of tiles per area. "All" next to an area shows all of its apps.',
          '"Search apps" filters by name and description, the chips below by area: Productivity, Development & AI, Media & games, Operations & security and More.',
          'The check mark at the top right of a tile marks a verified app. Installed apps show "Installed" and an "Open" button.',
          'A click on a tile opens the detail page: pictures of the app, description, next steps after the installation and, on the right, resources, address and project website.',
          'If "Install" is greyed out, the app cannot be installed right now, for example because no cluster has enough resources. The detail page shows the reason.',
          '"My apps" at the top right leads to your installed apps.'
        ] },
        { type: 'img', src: 'classic/appstore', caption: 'The App Store with highlight and areas.' },
        { type: 'h', text: 'Install' },
        { type: 'steps', items: [
          'Click "Install" on the tile or on the detail page.',
          'Choose the cluster and check the hostname. It is also used for the public subdomain.',
          'Set CPU cores, RAM and disk with the sliders.',
          'Fill in the fields of the app, e.g. admin user or e-mail.',
          'Click "Install" at the bottom right. You follow the progress under Apps.'
        ] },
      ]
    }
  },
  {
    key: 'apps', group: 'apps', icon: 'store', app: 'apps',
    de: {
      title: 'Apps verwalten', summary: 'Installierte Apps öffnen, aktualisieren, einstellen und löschen.',
      blocks: [
        { type: 'p', text: 'Unter „Apps“ stehen alle Apps, die du aus dem App Store installiert hast. „App installieren“ führt in den App Store.' },
        { type: 'img', src: 'classic/apps', caption: 'Installierte Apps mit Update-Stand und Auto-Update.' },
        { type: 'list', items: [
          'Name, Status (z. B. Bereit), Hostname und Cluster.',
          '„Öffnen“ öffnet die App im Browser. Wartet eine App noch auf ihre Einrichtung, steht hier „Einrichtung“ bzw. „App-Details“.',
          'Die Zeile darunter zeigt den Update-Stand. „Prüfen“ sucht sofort nach Updates.',
          '„Auto-Update“ prüft täglich zwischen 3 und 6 Uhr und aktualisiert automatisch.'
        ] },
        { type: 'h', text: 'Das Menü einer App' },
        { type: 'list', items: [
          'Neustarten und Stoppen steuern den Container der App.',
          'App-Details öffnet die Detailseite des Containers mit Zugriff, Ressourcen und Freigabe.',
          'Öffentlicher Zugriff, Konsole und Dateien führen zur jeweiligen Seite bzw. öffnen das Werkzeug.',
          'Game Console steht bei Game-Servern (z. B. Minecraft), wenn die App im App Store einen Befehl dafür hat: die Konsole meldet sich an und öffnet direkt die Konsole des Spiels.',
          'Einstellungen öffnet die App-Details direkt im Bereich „Einstellungen“.',
          'Installationsprotokoll zeigt alle Schritte der Installation bzw. des letzten Updates.',
          'App löschen entfernt die App mit Container und allen Daten. Du bestätigst das direkt in der Zeile.'
        ] },
        { type: 'h', text: 'App-Details' },
        { type: 'p', text: 'Ein Klick auf die Zeile öffnet die Detailseite der App. Der erste Bereich „App“ zeigt die Adresse, den Status, den Update-Stand mit „Jetzt prüfen“, den Schalter für automatische Updates und das Installationsdatum. „Container“ und die weiteren Bereiche sind wie bei einem Server (Kapitel Server Details).' },
        { type: 'img', src: 'classic/app-detail', caption: 'Die Detailseite einer App mit dem Bereich App.' },
        { type: 'h', text: 'Einstellungen und Logs der App' },
        { type: 'p', text: 'Hat eine App Einstellungen, steht links unter „App“ der eigene Bereich „Einstellungen“ mit Secrets, Versionen und weiteren Werten. „Speichern & neu starten“ übernimmt geänderte Werte, „Konfiguration exportieren“ lädt sie herunter. Unten im Bereich „App“ zeigt „Logs“ die Ausgabe ihrer Dienste: wähle, wie viele Zeilen du sehen willst, „Automatisch aktualisieren“ lädt laufend neu, „Kopieren“ unten rechts legt alles in die Zwischenablage. Gelöscht wird eine App unter Gefahrenzone.' },
        { type: 'img', src: 'classic/app-logs', caption: 'Logs einer App im Bereich App.' },
        { type: 'tip', text: 'Sagt eine App „antwortet noch nicht“, startet sie noch. Manche Apps brauchen nach der Installation einige Minuten.' }
      ]
    },
    en: {
      title: 'Manage apps', summary: 'Open, update, configure and delete installed apps.',
      blocks: [
        { type: 'p', text: '"Apps" lists every app you installed from the App Store. "Install app" leads to the App Store.' },
        { type: 'img', src: 'classic/apps', caption: 'Installed apps with update state and auto-update.' },
        { type: 'list', items: [
          'Name, status (e.g. Ready), hostname and cluster.',
          '"Open" opens the app in the browser. If an app still waits for its setup, the button says "Setup" or "App details".',
          'The line below shows the update state. "Check" looks for updates right away.',
          '"Auto-update" checks daily between 3 and 6 am and updates automatically.'
        ] },
        { type: 'h', text: 'The menu of an app' },
        { type: 'list', items: [
          'Restart and Stop control the container of the app.',
          'App details opens the detail page of the container with access, resources and sharing.',
          'Public Access, Console and Files lead to that page or open the tool.',
          'Game Console appears for game servers (e.g. Minecraft) whose App Store entry has a command for it: the console logs in and opens the console of the game right away.',
          'Settings opens the app details straight at the "Settings" section.',
          'Installation log shows every step of the installation or the last update.',
          'Delete app removes the app with its container and all data. You confirm right in the row.'
        ] },
        { type: 'h', text: 'App details' },
        { type: 'p', text: 'A click on the row opens the detail page of the app. The first section "App" shows the address, the status, the update state with "Check now", the switch for automatic updates and the installation date. "Container" and the other sections work like for a server (chapter Server details).' },
        { type: 'img', src: 'classic/app-detail', caption: 'The detail page of an app with the App section.' },
        { type: 'h', text: 'Settings and logs of the app' },
        { type: 'p', text: 'If an app has settings, the section "Settings" on the left below "App" holds its secrets, versions and other values. "Save & restart" applies changed values, "Export config" downloads them. At the bottom of the "App" section, "Logs" shows the output of its services: choose how many lines you want to see, "Auto refresh" reloads continuously, "Copy" at the bottom right puts everything on the clipboard. You delete an app under Danger zone.' },
        { type: 'img', src: 'classic/app-logs', caption: 'Logs of an app in the App section.' },
        { type: 'tip', text: 'If an app says "not responding yet", it is still starting. Some apps need a few minutes after the installation.' }
      ]
    }
  },
  {
    key: 'public-access', group: 'apps', icon: 'globe', app: 'public-access',
    de: {
      title: 'Öffentlicher Zugriff', summary: 'Server und Apps unter einer eigenen Adresse aus dem Internet erreichbar machen.',
      blocks: [
        { type: 'p', text: 'Mit dem öffentlichen Zugriff machst du einen Dienst deines Servers oder deiner App aus dem Internet erreichbar, ohne selbst Ports freizugeben oder Zertifikate einzurichten. Der Administrator richtet das pro Cluster ein.' },
        { type: 'img', src: 'classic/public-access', caption: 'Server wählen und einen Zugang anlegen.' },
        { type: 'h', text: 'Server oder App wählen' },
        { type: 'p', text: 'Oben wählst du den Server oder die App. Daneben stehen Cluster, öffentliche Domain und IP-Adresse. „Server-Details“ öffnet die Detailseite.' },
        { type: 'h', text: 'Öffentlichen Zugriff hinzufügen' },
        { type: 'list', items: [
          'Webseite: ein Webdienst mit automatischem HTTPS unter https://hostname.domain.',
          'TCP und UDP: ein Port, z. B. für Datenbanken, Spieleserver oder VPN. Dafür gibst du zusätzlich den öffentlichen Port an.',
          'Domain und Hostname ergeben die Adresse, der interne Port ist der Port deines Dienstes, z. B. 80. Darunter stehen die erlaubten Ports.',
          'Backend-Protokoll (Webseite): HTTP für normale Webserver, HTTPS wenn dein Dienst selbst HTTPS spricht.',
          'Gesundheitscheck: leitet nur weiter, solange dein Dienst antwortet. Ist er aus, steht beim Zugang „Ohne Gesundheitscheck“.'
        ] },
        { type: 'steps', items: [
          'Server oder App wählen.',
          'Art wählen, z. B. Webseite.',
          'Hostname eintragen, z. B. „shop“, und den internen Port prüfen.',
          '„Öffentlichen Zugriff hinzufügen“ klicken. Nach kurzer Zeit steht der Zugang auf „Aktiv“.'
        ] },
        { type: 'h', text: 'Aktiver öffentlicher Zugriff' },
        { type: 'p', text: 'Jeder Zugang steht mit Adresse, internem Ziel und Status in der Liste. „Öffnen“ öffnet die Seite, „Kopieren“ kopiert die Adresse, „Bearbeiten“ ändert Hostname, Ports und Gesundheitscheck, „Entfernen“ fragt direkt in der Zeile nach.' },
        { type: 'tip', text: 'Status „Fehler“: Läuft der Dienst und lauscht er auf dem internen Port? Bei HTTPS-Diensten das Backend-Protokoll auf HTTPS stellen.' }
      ]
    },
    en: {
      title: 'Public Access', summary: 'Make servers and apps reachable from the internet under their own address.',
      blocks: [
        { type: 'p', text: 'Public Access makes a service of your server or app reachable from the internet, without opening ports or setting up certificates yourself. The administrator sets it up per cluster.' },
        { type: 'img', src: 'classic/public-access', caption: 'Pick a server and add an entry.' },
        { type: 'h', text: 'Choose a server or app' },
        { type: 'p', text: 'At the top you choose the server or app. Next to it are cluster, public domain and IP address. "Server details" opens the detail page.' },
        { type: 'h', text: 'Add public access' },
        { type: 'list', items: [
          'Website: a web service with automatic HTTPS at https://hostname.domain.',
          'TCP and UDP: a port, e.g. for databases, game servers or VPN. You also enter the public port.',
          'Domain and hostname form the address, the internal port is the port of your service, e.g. 80. The allowed ports are listed below.',
          'Backend protocol (website): HTTP for normal web servers, HTTPS if your service speaks HTTPS itself.',
          'Health check: only forwards while your service answers. If it is off, the entry shows "No health check".'
        ] },
        { type: 'steps', items: [
          'Choose the server or app.',
          'Choose the kind, e.g. Website.',
          'Enter the hostname, e.g. "shop", and check the internal port.',
          'Click "Add public access". After a short while the entry shows "Active".'
        ] },
        { type: 'h', text: 'Active public access' },
        { type: 'p', text: 'Each entry is listed with address, internal target and status. "Open" opens the page, "Copy" copies the address, "Edit" changes hostname, ports and health check, "Remove" asks right in the row.' },
        { type: 'tip', text: 'Status "Error": is the service running and listening on the internal port? For HTTPS services set the backend protocol to HTTPS.' }
      ]
    }
  },

  /* -------------------------------------------------------------- ops */
  {
    key: 'backups', group: 'ops', icon: 'backup', app: 'backups',
    de: {
      title: 'Backups und Snapshots', summary: 'Sichern, wiederherstellen und regelmäßig sichern lassen.',
      blocks: [
        { type: 'p', text: 'Unter „Backups“ wählst du oben den Server oder die App. Alles darunter gilt für diese Auswahl.' },
        { type: 'img', src: 'classic/backups', caption: 'Auswahl, Kennzahlen und die beiden Sofort-Aktionen.' },
        { type: 'h', text: 'Backup oder Snapshot?' },
        { type: 'list', items: [
          'Backup: eine vollständige Sicherung auf einem eigenen Speicher. Sicher auch bei Problemen mit dem Server selbst, braucht etwas Zeit.',
          'Snapshot: ein schneller Zwischenstand direkt am Server, ideal vor einem Update. Alte Snapshots werden automatisch entfernt.'
        ] },
        { type: 'h', text: 'Die Kennzahlen' },
        { type: 'list', items: [
          'Backups und Snapshots: vorhandene im Verhältnis zur erlaubten Anzahl und wie viele Tage sie aufbewahrt werden.',
          'Backup-Speicher: wo die Backups liegen.'
        ] },
        { type: 'p', text: '„Snapshot erstellen“ und „Backup starten“ sichern sofort.' },
        { type: 'h', text: 'Zeitplan, Snapshots und Backups' },
        { type: 'steps', items: [
          'Bei „Regelmäßiger Backup-Plan“ den Zeitplan wählen. Angeboten werden nur die Zeitpläne, die der Administrator für den Cluster erlaubt.',
          'Uhrzeit festlegen, bei wöchentlich den Wochentag, bei monatlich den Tag im Monat.',
          '„Zeitplan speichern“ klicken. „Zeitplan entfernen“ beendet die regelmäßigen Backups.'
        ] },
        { type: 'list', items: [
          '„Wiederherstellen“ überschreibt den aktuellen Stand mit dem Backup bzw. Snapshot. Du bestätigst direkt in der Zeile.',
          'Der Papierkorb löscht endgültig. Backups mit „Geschützt“ lassen sich nicht löschen.'
        ] },
        { type: 'tip', text: 'Regelmäßige Backups richtest du nur hier ein, nicht unter Aufgaben.' }
      ]
    },
    en: {
      title: 'Backups and snapshots', summary: 'Back up, restore and schedule regular backups.',
      blocks: [
        { type: 'p', text: 'Under "Backups" you choose the server or app at the top. Everything below applies to that choice.' },
        { type: 'img', src: 'classic/backups', caption: 'Selection, key figures and the two instant actions.' },
        { type: 'h', text: 'Backup or snapshot?' },
        { type: 'list', items: [
          'Backup: a complete copy on separate storage. Safe even if the server itself has problems, takes a while.',
          'Snapshot: a quick restore point right on the server, ideal before an update. Old snapshots are removed automatically.'
        ] },
        { type: 'h', text: 'The key figures' },
        { type: 'list', items: [
          'Backups and snapshots: existing ones against the allowed number and how many days they are kept.',
          'Backup storage: where the backups are stored.'
        ] },
        { type: 'p', text: '"Create snapshot" and "Start backup" save right away.' },
        { type: 'h', text: 'Schedule, snapshots and backups' },
        { type: 'steps', items: [
          'Choose the schedule under "Recurring backup schedule". Only schedules the administrator allows for the cluster are offered.',
          'Set the time, for weekly the weekday, for monthly the day of the month.',
          'Click "Save schedule". "Remove schedule" stops the regular backups.'
        ] },
        { type: 'list', items: [
          '"Restore" overwrites the current state with the backup or snapshot. You confirm right in the row.',
          'The bin deletes for good. Backups marked "Protected" cannot be deleted.'
        ] },
        { type: 'tip', text: 'Regular backups are set up here only, not under Tasks.' }
      ]
    }
  },
  // 1.5.96: patch management
  {
    key: 'updates', group: 'ops', icon: 'verified', admin: true, adminTab: 'updates',
    de: {
      title: 'Updates (Patchmanagement)', summary: 'Offene Updates der Proxmox Nodes und Linux VMs installieren und neu starten.',
      blocks: [
        { type: 'p', text: 'Unter „Updates“ siehst du, welche Pakete auf deinen Proxmox Nodes und Linux VMs veraltet sind. Das Portal prüft jeden Morgen um 5:00 Uhr in seiner Zeitzone von selbst (lief es da nicht, sobald es wieder läuft); „Alle prüfen“ oder „Prüfen“ in einer Zeile startet die Prüfung sofort.' },
        { type: 'img', src: 'classic/updates', caption: 'Kennzahlen oben, darunter Nodes und Linux VMs mit ihren offenen Paketen.' },
        { type: 'h', text: 'Installieren' },
        { type: 'steps', items: [
          'Mit dem Pfeil vorne die Zeile aufklappen und die Pakete ansehen (installierte und neue Version).',
          '„Installieren“ klicken und im Fenster in der Mitte mit „Jetzt installieren“ bestätigen.',
          'Während der Installation steht „Wird installiert“ an der Zeile. Danach zeigt „Log der letzten Installation“ die Ausgabe.'
        ] },
        { type: 'p', text: '„Alle installieren“ oben rechts in jeder Liste (Proxmox Nodes, Linux VMs, Windows VMs, Container LXC) installiert nach einer Bestätigung alle installierbaren Systeme der Liste nacheinander. Wartende Systeme zeigen „Wartet“. Ein Fehler bei einem System hält die anderen nicht auf, er steht an dessen Zeile. Neu gestartet wird dabei nie.' },
        { type: 'list', items: [
          'Nodes: installiert wird über den Tik auf dem Node (ab Version 1.5.0). Fehlt er oder ist er älter, steht der Hinweis direkt an der Zeile.',
          'Linux VMs: geprüft und installiert über den QEMU Guest Agent mit apt oder dnf. Windows VMs: über den Guest Agent mit Windows Update (nur Software-Updates, keine Treiber); Windows startet nie automatisch neu, stattdessen gibt es eine Warnung und eine Mail. Bei „Share with friends“ gehören die VMs den Benutzern: dort heißt die Seite im Adminbereich „Node Updates“ und der Administrator patcht nur die Nodes.',
          'Backup Server: läuft ein angeschlossener Proxmox Backup Server als Container oder VM auf einem Cluster, erkennt UPC das an seiner Adresse. Er steht dann nur unter „Backup Server“ (mit „läuft als CT … auf …“) und wird über den Container bzw. die VM geprüft und installiert, auch bei „Share with friends“, solange er keinem Benutzer gehört. Sonst steht dort der Befehl für seine Shell.'
        ] },
        { type: 'p', text: 'Wurde ein früheres Update in einer Linux-VM, einem Container oder auf einem Node unterbrochen („dpkg was interrupted“), repariert UPC das vor der Installation selbst (dpkg --configure -a, die Konfiguration bleibt erhalten) und wartet bis zu 10 Minuten, wenn apt gerade belegt ist. Container brauchen dafür den Tik ab Version 1.8.1, Nodes ab Version 1.9.1, sonst steht der Hinweis an der Zeile. In Linux-VMs läuft die Installation in einer eigenen systemd-Einheit, ein Update des Guest Agent bricht sie deshalb nicht mehr ab.' },
        { type: 'h', text: 'Neustart' },
        { type: 'p', text: 'Braucht ein System nach dem Update einen Neustart (z. B. neuer Kernel), erscheint „Neustart nötig“ und der Knopf „Neu starten“. Auch den bestätigst du im Fenster in der Mitte.' },
        { type: 'list', items: [
          'Pro Cluster startet immer nur ein Node neu. Solange er nicht zurück ist, bleibt „Neu starten“ bei den anderen Nodes gesperrt.',
          'Ein Node startet nur neu, wenn alle anderen Nodes des Clusters online sind.',
          'Server auf dem Node sind während des Neustarts nicht erreichbar, außer du migrierst sie vorher.'
        ] },
        { type: 'p', text: 'Sollen die Nodes eines Clusters hier nicht erscheinen (zum Beispiel weil du sie selbst pflegst), schalte unter Clusters › Bearbeiten „Node Updates“ aus. Die Nodes werden dann weder geprüft noch gemeldet noch gepatcht, auch nicht automatisch. Server auf diesen Nodes sind nicht betroffen.' },
        { type: 'h', text: 'Updates der Benutzer bei „Share with friends“' },
        { type: 'p', text: 'Bei „Share with friends“ sehen Benutzer mit eigenen Servern in ihrem Menü den Punkt „Updates“. Dort stehen nur ihre eigenen VMs (Linux, Windows) und Container mit „Prüfen“, „Installieren“ und bei „Neustart nötig“ dem Knopf „Neu starten“. Nodes, Backup Server und Sicherheits-Einstellungen sehen sie nicht. „Alle installieren“ oben rechts in jeder Liste installiert nacheinander alle eigenen Server, die sie aktualisieren dürfen; neu gestartet wird dabei nie.' },
        { type: 'list', items: [
          'Prüfen und Installieren braucht das Recht Konsole (Besitzer, Full access, Resource manager, Console operator oder vom Admin zugewiesene Server), Neu starten zusätzlich das Recht Power. Andere Rollen dürfen nur ansehen.',
          'Nichts läuft von selbst: Benutzer-Server werden nicht täglich geprüft, nicht automatisch aktualisiert und nie automatisch neu gestartet.',
          'Installieren und Neustart stehen im Audit-Log. Mit PATCH_USER=0 in der .env verschwindet der Menüpunkt.'
        ] },
        { type: 'tip', text: 'Für die Nodes braucht der API Token Sys.Audit auf /nodes zum Lesen und Sys.Modify zum Aktualisieren der Paketlisten. Fehlt etwas, steht das an der Zeile.' }
      ]
    },
    en: {
      title: 'Updates (patch management)', summary: 'Install pending updates of the Proxmox nodes and Linux VMs and restart them.',
      blocks: [
        { type: 'p', text: 'Under "Updates" you see which packages on your Proxmox nodes and Linux VMs are out of date. The portal checks by itself every morning at 5:00 in its time zone (if it was not running then, as soon as it runs again); "Check all" or "Check" in a row starts the check right away.' },
        { type: 'img', src: 'classic/updates', caption: 'Key figures at the top, below the nodes and Linux VMs with their pending packages.' },
        { type: 'h', text: 'Install' },
        { type: 'steps', items: [
          'Open the row with the arrow in front and look at the packages (installed and new version).',
          'Click "Install" and confirm with "Install now" in the dialog in the middle.',
          'While it runs the row shows "Installing". Afterwards "Log of the last installation" shows the output.'
        ] },
        { type: 'p', text: '"Install all" at the top right of each list (Proxmox nodes, Linux VMs, Windows VMs, LXC containers) installs all installable systems of the list one after another after a confirmation. Waiting systems show "Queued". An error on one system does not stop the others, it shows at its row. Nothing is ever restarted.' },
        { type: 'list', items: [
          'Nodes: updates are installed through the Tik on the node (version 1.5.0 or later). If it is missing or older, the row says so.',
          'Linux VMs: checked and installed through the QEMU guest agent with apt or dnf. Windows VMs: through the guest agent with Windows Update (software updates only, no drivers); Windows never restarts automatically, there is a warning and a mail instead. In "Share with friends" the VMs belong to the users: there the page in the admin area is called "Node updates" and the administrator patches only the nodes.',
          'Backup Servers: when a connected Proxmox Backup Server runs as container or VM on a cluster, UPC recognises it by its address. It is then listed only under "Backup Servers" (with "runs as CT … on …") and is checked and installed through the container or VM, also in "Share with friends" as long as it belongs to no user. Otherwise the row shows the command for its shell.'
        ] },
        { type: 'p', text: 'If an earlier update in a Linux VM, a container or on a node was interrupted ("dpkg was interrupted"), UPC repairs that by itself before installing (dpkg --configure -a, the configuration is kept) and waits up to 10 minutes when apt is busy. Containers need the Tik 1.8.1 or later for this, nodes the Tik 1.9.1 or later, otherwise the row says so. In Linux VMs the installation runs in its own systemd unit, so an update of the guest agent no longer stops it halfway.' },
        { type: 'h', text: 'Restart' },
        { type: 'p', text: 'If a system needs a restart after the update (for example a new kernel), "Restart required" and a "Restart" button appear. You confirm it in the dialog in the middle as well.' },
        { type: 'list', items: [
          'Per cluster only one node restarts at a time. Until it is back, "Restart" stays locked for the other nodes.',
          'A node restarts only while all other nodes of the cluster are online.',
          'Servers on the node are unreachable during the restart unless you migrate them first.'
        ] },
        { type: 'p', text: 'If the nodes of a cluster should not appear here (for example because you maintain them yourself), switch off "Node updates" under Clusters › Edit. The nodes are then not checked, reported or patched, not even automatically. Servers on these nodes are not affected.' },
        { type: 'h', text: 'Updates for users in "Share with friends"' },
        { type: 'p', text: 'In "Share with friends" users who have servers see the menu item "Updates". It lists only their own VMs (Linux, Windows) and containers with "Check", "Install" and, when "Restart required" shows, a "Restart" button. They do not see nodes, backup servers or security settings. "Install all" at the top right of each list installs all own servers they may update, one after another; nothing is ever restarted.' },
        { type: 'list', items: [
          'Check and Install need the console right (owner, Full access, Resource manager, Console operator or servers assigned by the admin), Restart also needs the power right. Other roles can only view.',
          'Nothing runs by itself: user servers are not checked daily, not updated automatically and never restarted automatically.',
          'Install and Restart are written to the audit log. With PATCH_USER=0 in the .env the menu item disappears.'
        ] },
        { type: 'tip', text: 'For the nodes the API token needs Sys.Audit on /nodes to read and Sys.Modify to refresh the package lists. If something is missing, the row says so.' }
      ]
    }
  },
  // 1.5.100
  {
    key: 'vulnerabilities', group: 'ops', icon: 'verified', admin: true, adminTab: 'updates',
    de: {
      title: 'Schwachstellen', summary: 'Welche Sicherheitslücken die offenen Updates schließen, mit CVSS, Warnung und Mail.',
      blocks: [
        { type: 'p', text: 'Nach jeder Prüfung gleicht das Portal die offenen Pakete online mit OSV (osv.dev) ab, der offenen Schwachstellen-Datenbank mit den Sicherheitsdaten von Debian und Ubuntu. Gezählt werden nur Schwachstellen, die das ausstehende Update wirklich behebt. Dabei gehen nur Paketnamen und Versionen hinaus.' },
        { type: 'img', src: 'classic/vulnerabilities', caption: 'Kennzahl „Schwachstellen“, CVSS an jeder Zeile und je Paket die behobenen CVEs.' },
        { type: 'h', text: 'CVSS lesen' },
        { type: 'list', items: [
          'CVSS ist die Bewertung einer Schwachstelle von 0 bis 10: ab 9,0 kritisch (rot), ab 7,0 hoch (gelb), darunter mittel oder niedrig.',
          'An der Zeile steht, wie viele Schwachstellen das Update behebt, und der höchste CVSS-Wert. Aufgeklappt zeigt die Spalte „Behebt“ die CVEs je Paket; ein Klick öffnet die Beschreibung bei osv.dev.',
          'Ein Stern am Wert heißt: es gibt nur eine CVSS-4.0-Bewertung, der Wert ist geschätzt. „?“ heißt: noch keine Bewertung veröffentlicht.',
          'Geprüft werden Debian, Ubuntu und Proxmox VE (Debian). Pakete von Proxmox selbst (z. B. pve-manager) und VMs mit dnf haben keine Einträge und zeigen „—“ oder „nicht prüfbar“.'
        ] },
        { type: 'h', text: 'Automatisch installieren' },
        { type: 'img', src: 'classic/vulnerabilities-settings', caption: 'Unten auf der Seite Updates: automatisch installieren, Schwelle und Mail.' },
        { type: 'steps', items: [
          'Unten auf der Seite Updates „Sicherheitsupdates automatisch installieren“ einschalten.',
          'Die Schwelle wählen: 7,0, 8,0 (Standard) oder 9,0.',
          'Ab jetzt installiert das Portal nach der täglichen Prüfung um 5:00 Uhr die Updates aller Systeme, deren Update eine Schwachstelle ab dieser Schwelle behebt, eines nach dem anderen.'
        ] },
        { type: 'warn', text: 'Neu gestartet wird nie automatisch, auch nicht bei kritischen Schwachstellen. Braucht ein Node danach einen Neustart, startest du ihn selbst unter Updates (immer nur ein Node pro Cluster).' },
        { type: 'h', text: 'Warnung und Mail' },
        { type: 'img', src: 'classic/vulnerabilities-dashboard', caption: 'Die Warnung steht ganz oben im Dashboard bei Cluster Health.' },
        { type: 'list', items: [
          'Dashboard: Systeme mit einer Schwachstelle ab der Schwelle stehen rot bei Cluster Health, entweder „Update installieren“ oder „Neustart nötig (Sicherheitsupdate)“.',
          'Mail: Die Administratoren bekommen nach der täglichen Prüfung eine Mail mit den betroffenen Nodes, dem höchsten CVSS-Wert und einem Knopf, der direkt zu den Updates führt. Für denselben Befund kommt sie nur einmal; ausschalten kannst du sie unten auf der Seite Updates.',
          'Die Mail braucht eingerichtetes SMTP (Einstellungen, E-Mail).'
        ] },
        { type: 'tip', text: 'Ohne Internetzugang oder wenn nichts hinausgehen soll: VULN_CHECK=0 schaltet den Abgleich ab, PATCH_AUTO_INSTALL=0 sperrt das automatische Installieren.' }
      ]
    },
    en: {
      title: 'Vulnerabilities', summary: 'Which security issues the pending updates fix, with CVSS, warning and mail.',
      blocks: [
        { type: 'p', text: 'After every check the portal compares the pending packages online with OSV (osv.dev), the open vulnerability database with the security data of Debian and Ubuntu. Only vulnerabilities the pending update really fixes are counted. Only package names and versions leave the portal.' },
        { type: 'img', src: 'classic/vulnerabilities', caption: 'Key figure "Vulnerabilities", CVSS on every row and the fixed CVEs per package.' },
        { type: 'h', text: 'Reading CVSS' },
        { type: 'list', items: [
          'CVSS rates a vulnerability from 0 to 10: 9.0 and higher is critical (red), 7.0 and higher is high (yellow), below that medium or low.',
          'The row shows how many vulnerabilities the update fixes and the highest CVSS score. Opened, the column "Fixes" lists the CVEs per package; a click opens the description on osv.dev.',
          'A star at the score means: only a CVSS 4.0 rating exists, the score is estimated. "?" means: no rating published yet.',
          'Debian, Ubuntu and Proxmox VE (Debian) are checked. Packages of Proxmox itself (for example pve-manager) and VMs with dnf have no entries and show "—" or "not checkable".'
        ] },
        { type: 'h', text: 'Install automatically' },
        { type: 'img', src: 'classic/vulnerabilities-settings', caption: 'At the bottom of the Updates page: install automatically, threshold and mail.' },
        { type: 'steps', items: [
          'At the bottom of the Updates page switch on "Install security updates automatically".',
          'Choose the threshold: 7.0, 8.0 (default) or 9.0.',
          'From now on, after the daily check at 5:00 the portal installs the updates of every system whose update fixes a vulnerability at or above the threshold, one after another.'
        ] },
        { type: 'warn', text: 'Nothing is ever restarted automatically, not even for critical vulnerabilities. If a node needs a restart afterwards, you restart it yourself under Updates (always one node per cluster).' },
        { type: 'h', text: 'Warning and mail' },
        { type: 'img', src: 'classic/vulnerabilities-dashboard', caption: 'The warning is at the very top of the dashboard under cluster health.' },
        { type: 'list', items: [
          'Dashboard: systems with a vulnerability at or above the threshold are listed in red under cluster health, either "install the update" or "restart required (security update)".',
          'Mail: after the daily check the administrators get a mail with the affected nodes, the highest CVSS score and a button that leads straight to the updates. It comes only once for the same finding; you can switch it off at the bottom of the Updates page.',
          'The mail needs SMTP to be set up (Settings, Email).'
        ] },
        { type: 'tip', text: 'Without internet access or if nothing should leave the portal: VULN_CHECK=0 switches the comparison off, PATCH_AUTO_INSTALL=0 locks the automatic installation.' }
      ]
    }
  },
  {
    key: 'tasks', group: 'ops', icon: 'clock', app: 'tasks',
    de: {
      title: 'Aufgaben', summary: 'Updates, Neustarts und eigene Skripte zeitgesteuert ausführen.',
      blocks: [
        { type: 'p', text: 'Mit Aufgaben lässt du Updates, Neustarts oder eigene Skripte auf deinen Servern automatisch laufen, z. B. jeden Sonntag um 4 Uhr.' },
        { type: 'img', src: 'classic/tasks', caption: 'Die Liste der Aufgaben.' },
        { type: 'list', items: [
          'Jede Zeile zeigt Name, Status des letzten Laufs, Maschine, Aktion und Zeitplan sowie den nächsten und letzten Lauf.',
          'Die Chips Alle, Aktiv, Pausiert und Fehlgeschlagen filtern die Liste.',
          '„Ausführen“ startet die Aufgabe sofort, unabhängig vom Zeitplan.',
          'Die drei Punkte öffnen Verlauf, Bearbeiten, Pausieren bzw. Aktivieren und Löschen.'
        ] },
        { type: 'h', text: 'Neue Aufgabe' },
        { type: 'img', src: 'classic/tasks-editor', caption: 'Der Dialog „Aufgabe erstellen“.' },
        { type: 'steps', items: [
          '„Aufgabe erstellen“ klicken.',
          'Namen eintragen und die Maschine wählen. Mit den Chips darunter legst du die gleiche Aufgabe auch auf weiteren Maschinen an.',
          'Aktion wählen: Updates, Neustart oder Eigenes Skript.',
          'Zeitplan wählen: Einmalig, Täglich, Wöchentlich oder Monatlich, dazu Tag und Uhrzeit. Darunter steht der nächste Lauf.',
          'Bei Updates optional „Neu starten, wenn nötig“ einschalten.',
          'Unten rechts speichern.'
        ] },
        { type: 'p', text: 'Unter der Aktion steht, wie die Aufgabe die Maschine erreicht: bei Containern über den Tiks, bei VMs über den QEMU Guest Agent oder per SSH mit den hinterlegten Zugangsdaten.' },
        { type: 'h', text: 'Verlauf' },
        { type: 'p', text: 'Links steht jeder Lauf mit Zeitpunkt, Status und Auslöser (Zeitplan oder Von Hand), rechts die Ausgabe des gewählten Laufs.' },
        { type: 'tip', text: 'Regelmäßige Backups richtest du unter Backups ein.' }
      ]
    },
    en: {
      title: 'Tasks', summary: 'Run updates, restarts and your own scripts on a schedule.',
      blocks: [
        { type: 'p', text: 'Tasks run updates, restarts or your own scripts on your servers automatically, e.g. every Sunday at 4 am.' },
        { type: 'img', src: 'classic/tasks', caption: 'The list of tasks.' },
        { type: 'list', items: [
          'Each row shows name, status of the last run, machine, action and schedule as well as the next and last run.',
          'The chips All, Active, Paused and Failed filter the list.',
          '"Run" starts the task right away, regardless of the schedule.',
          'The three dots open History, Edit, Pause or Activate and Delete.'
        ] },
        { type: 'h', text: 'New task' },
        { type: 'img', src: 'classic/tasks-editor', caption: 'The "Create task" dialog.' },
        { type: 'steps', items: [
          'Click "Create task".',
          'Enter a name and choose the machine. The chips below create the same task on further machines.',
          'Choose the action: Updates, Reboot or Own script.',
          'Choose the schedule: Once, Daily, Weekly or Monthly, plus day and time. The next run is shown below.',
          'For updates optionally switch on "Restart if required".',
          'Save at the bottom right.'
        ] },
        { type: 'p', text: 'Below the action you see how the task reaches the machine: for containers through the Tiks, for VMs through the QEMU Guest Agent or via SSH with the stored credentials.' },
        { type: 'h', text: 'History' },
        { type: 'p', text: 'On the left every run with time, status and trigger (Schedule or Manual), on the right the output of the chosen run.' },
        { type: 'tip', text: 'Regular backups are set up under Backups.' }
      ]
    }
  },
  // 1.5.149
  {
    key: 'ip-addresses', personalOnly: true, group: 'ops', icon: 'network', app: 'ipam',
    de: {
      title: 'IP-Adressen', summary: 'Welche Adressen in deinen Netzen belegt sind, mit Servern und eigenen Geräten.',
      blocks: [
        { type: 'p', text: 'Die Seite IP-Adressen gibt es im Modus „Nur für mich“. Sie zeigt je Netzwerk, welche Adressen belegt sind. Deine Server kommen von selbst dazu, Geräte wie Router, Drucker oder NAS trägst du selbst ein.' },
        { type: 'img', src: 'classic/ip-addresses', caption: 'Netzwerke links, rechts Belegung und Liste des gewählten Netzes.' },
        { type: 'list', items: [
          'Links stehen die Netzwerke mit Anzahl und Segmentbalken. Netzmaske und Gateway erkennt UPC aus der Netzwerk-Konfiguration der Nodes und der Gäste, das steht oben rechts („Erkannt · Proxmox-Konfiguration“).',
          'Das Raster zeigt jede Adresse des Netzes als Kästchen: belegt, Gateway oder frei. Ein Klick zeigt die Adresse, eine freie trägst du gleich ein.',
          'Die Liste darunter lässt sich durchsuchen (IP, Name, Notiz) und nach Alle, Verknüpft (Server aus Proxmox) und Manuell filtern. Ein Klick auf die IP kopiert sie.',
          '„IP eintragen“ legt ein eigenes Gerät an, wahlweise mit Maschine, Subnetzmaske, Gateway und Notiz. Über „⋯“ bearbeitest oder löschst du einen Eintrag.'
        ] },
        { type: 'tip', text: 'Die Seite schaltest du unter Einstellungen › Funktionen ein oder aus.' }
      ]
    },
    en: {
      title: 'IP addresses', summary: 'Which addresses are used in your networks, with servers and your own devices.',
      blocks: [
        { type: 'p', text: 'The IP addresses page exists in "Only for me" mode. It shows per network which addresses are in use. Your servers are added by themselves, devices such as a router, printer or NAS you enter yourself.' },
        { type: 'img', src: 'classic/ip-addresses', caption: 'Networks on the left, occupancy and list of the selected network on the right.' },
        { type: 'list', items: [
          'On the left are the networks with their count and a segment bar. UPC detects mask and gateway from the network configuration of the nodes and guests, shown at the top right ("Detected · Proxmox config").',
          'The grid shows every address of the network as a square: used, gateway or free. A click shows the address, a free one can be added right away.',
          'The list below can be searched (IP, name, note) and filtered by All, Linked (servers from Proxmox) and Manual. A click on the IP copies it.',
          '"Add IP" creates your own device, optionally with machine, subnet mask, gateway and note. Use "⋯" to edit or delete an entry.'
        ] },
        { type: 'tip', text: 'You switch the page on or off under Settings › Features.' }
      ]
    }
  },
  {
    key: 'racks', personalOnly: true, group: 'ops', icon: 'rack', app: 'racks',
    de: {
      title: 'Racks', summary: 'Deine Server-Schränke mit Nodes, Geräten und Verbindungen nachbauen.',
      blocks: [
        { type: 'p', text: 'Unter Racks baust du deine Schränke nach, im Modus „Nur für mich“. Vorder- und Rückseite stehen nebeneinander, jede Höheneinheit (U) ist eine Zeile.' },
        { type: 'img', src: 'classic/racks', caption: 'Ein Rack mit 24 U, vorne und hinten.' },
        { type: 'list', items: [
          'Oben wählst du das Rack, rechts steht sein Standort. „Rack anlegen“ und „Rack bearbeiten“ (Name, Höhe in U, Standort, Löschen) stehen unten rechts.',
          'Eine freie Einheit antippen baut eine Komponente ein: Server, PCs, Switch, Router, Patchfeld, USV, KVM, Ablage, Blende, Kabelführung und mehr.',
          'Komponenten, die das können, baust du mit halber oder voller Tiefe ein. Volle Tiefe belegt dieselben Einheiten auch auf der anderen Seite und ist gesperrt, wenn dort schon etwas sitzt.',
          'An eine Komponente schließt du Geräte an: Nodes und Server aus Proxmox oder eigene Objekte, etwa ein NAS. Verbindungen zeigen, welcher Switch oder welche USV welche Geräte versorgt.',
          'Eine belegte Einheit antippen öffnet die Komponente zum Bearbeiten, Verschieben oder Entfernen.'
        ] },
        { type: 'tip', text: 'Das Rack passt sich der Bildschirmhöhe an, bis 18 U ohne Scrollen. Die Seite schaltest du unter Einstellungen › Funktionen ein oder aus.' }
      ]
    },
    en: {
      title: 'Racks', summary: 'Rebuild your server cabinets with nodes, devices and connections.',
      blocks: [
        { type: 'p', text: 'Under Racks you rebuild your cabinets, in "Only for me" mode. Front and rear are side by side, every rack unit (U) is a row.' },
        { type: 'img', src: 'classic/racks', caption: 'A rack with 24 U, front and rear.' },
        { type: 'list', items: [
          'At the top you choose the rack, its location is on the right. "Create rack" and "Edit rack" (name, height in U, location, delete) are at the bottom right.',
          'Tap a free unit to install a component: servers, PCs, switch, router, patch panel, UPS, KVM, shelf, blank, cable management and more.',
          'Components that support it are installed at half or full depth. Full depth takes the same units on the other side too and is blocked when something already sits there.',
          'You connect devices to a component: nodes and servers from Proxmox or your own objects, such as a NAS. Connections show which switch or UPS serves which devices.',
          'Tap a used unit to edit, move or remove the component.'
        ] },
        { type: 'tip', text: 'The rack adapts to the screen height, up to 18 U without scrolling. You switch the page on or off under Settings › Features.' }
      ]
    }
  },
  {
    key: 'logs', group: 'ops', icon: 'logs', app: 'logs',
    de: {
      title: 'Logs', summary: 'Vorgänge und Konsolensitzungen deiner Server nachlesen.',
      blocks: [
        { type: 'p', text: 'Unter „Logs“ stehen alle Vorgänge eines Servers, z. B. Starts, Stopps, Backups und Snapshots. Du siehst nur Einträge ab dem Zeitpunkt, an dem du Zugriff auf den Server bekommen hast.' },
        { type: 'img', src: 'classic/logs', caption: 'Filter und Einträge.' },
        { type: 'list', items: [
          '„Logs durchsuchen“ filtert nach Vorgang, Benutzer und Status.',
          'Die Auswahl daneben wechselt zwischen Aktivitäten, Konsolensitzungen und, bei selbst erstellten Servern, der Installation.',
          'Rechts wählst du den Server oder die App.',
          'Jeder Eintrag zeigt Zeitpunkt, Vorgang, Node, Status und Benutzer. Lange Listen blätterst du unten.'
        ] },
        { type: 'p', text: 'Ein Klick auf einen Eintrag öffnet das vollständige Log. „Kopieren“ unten rechts in jeder Log-Ausgabe (auch bei Backups, Aufgaben, Updates und App-Logs) legt die ganze Ausgabe in die Zwischenablage.' }
      ]
    },
    en: {
      title: 'Logs', summary: 'Read the operations and console sessions of your servers.',
      blocks: [
        { type: 'p', text: '"Logs" lists every operation of a server, e.g. starts, stops, backups and snapshots. You only see entries from the moment you got access to the server.' },
        { type: 'img', src: 'classic/logs', caption: 'Filter and entries.' },
        { type: 'list', items: [
          '"Search logs" filters by operation, user and status.',
          'The select next to it switches between Activity, Console sessions and, for servers you created, the installation.',
          'On the right you choose the server or app.',
          'Each entry shows time, operation, node, status and user. Long lists are paged at the bottom.'
        ] },
        { type: 'p', text: 'Click an entry to open the full log. "Copy" at the bottom right of every log output (also for backups, tasks, updates and app logs) puts the whole output on the clipboard.' }
      ]
    }
  },

  /* ---------------------------------------------------------- account */
  {
    key: 'settings', group: 'account', icon: 'settings', app: 'settings',
    de: {
      title: 'Einstellungen', summary: 'Profil, Profilbild, Darstellung, E-Mail und Passwort.',
      blocks: [
        { type: 'p', text: 'Die Seite Einstellungen hat links zu jedem Abschnitt eine kurze Erklärung und rechts die Felder. Ganz oben öffnest du diese Hilfe.' },
        { type: 'img', src: 'classic/settings', caption: 'Der Anfang der Einstellungen.' },
        { type: 'list', items: [
          'Profil: Anzeigename. Mit „Profil speichern“ übernehmen.',
          'Profilbild: Bild in das Feld ziehen oder „Bild hochladen“ klicken (PNG, JPEG oder WebP).',
          'Darstellung & Sprache: Theme, Effekt an oder aus und Deutsch oder Englisch, gilt sofort.',
          'E-Mail-Adresse: neue Adresse eintragen und „E-Mail ändern“ klicken.',
          'Passwort: aktuelles und neues Passwort eintragen, mindestens 8 Zeichen.',
          'Anmeldung mit Pocket ID: dein Konto mit Pocket ID verknüpfen, falls der Administrator das anbietet.',
          'Suche: „Aktionen in der Suche“ schaltet Starten, Neustarten, Snapshots und Co. in der Suche ein oder aus.',
          'Funktionen (bei „Nur für mich“): IP-Adressen und Racks ein- oder ausschalten.'
        ] },
        { type: 'p', text: 'Administratoren haben zwei Seiten: „Benutzereinstellungen“ für das eigene Konto (Darstellung, Profilbild, E-Mail, Passwort, Zwei-Faktor, Geräte, Pocket ID, Server-Benachrichtigungen) und „Portal-Einstellungen“ für das ganze Portal (Nutzungsmodus, Standard-Theme bei „Share with friends“, Anmeldesicherheit, Administrator-Benachrichtigungen).' },
        { type: 'tip', text: 'Zwei-Faktor, Geräte, Benachrichtigungen, Netzwerk und SSH-Keys haben eigene Kapitel.' }
      ]
    },
    en: {
      title: 'Settings', summary: 'Profile, picture, appearance, e-mail and password.',
      blocks: [
        { type: 'p', text: 'The Settings page explains each section on the left and has the fields on the right. At the very top you open this help.' },
        { type: 'img', src: 'classic/settings', caption: 'The top of the settings.' },
        { type: 'list', items: [
          'Profile: display name. Apply with "Save profile".',
          'Profile picture: drop an image onto the field or click "Upload picture" (PNG, JPEG or WebP).',
          'Appearance & language: theme, effect on or off and German or English, applies right away.',
          'E-mail address: enter the new address and click "Change e-mail".',
          'Password: enter the current and the new password, at least 8 characters.',
          'Sign in with Pocket ID: link your account to Pocket ID if the administrator offers it.',
          'Search: "Actions in the search" switches start, restart, snapshots and the like in the search on or off.',
          'Features (in "Only for me"): switch IP addresses and Racks on or off.'
        ] },
        { type: 'p', text: 'Administrators have two pages: "User settings" for their own account (appearance, picture, e-mail, password, two-factor, devices, Pocket ID, service notifications) and "Portal settings" for the whole portal (usage mode, default theme with "Share with friends", sign-in security, administrator notifications).' },
        { type: 'tip', text: 'Two-factor, devices, notifications, network and SSH keys have their own chapters.' }
      ]
    }
  },
  {
    key: 'security', group: 'account', icon: 'verified', app: 'settings',
    de: {
      title: 'Zwei-Faktor und Geräte', summary: 'Konto mit einem Code schützen und angemeldete Geräte abmelden.',
      blocks: [
        { type: 'img', src: 'classic/settings-security', caption: 'Zwei-Faktor-Anmeldung und angemeldete Geräte.' },
        { type: 'h', text: 'Zwei-Faktor-Anmeldung' },
        { type: 'p', text: 'Beim Anmelden brauchst du zusätzlich zum Passwort einen 6-stelligen Code aus einer Authenticator-App, z. B. Microsoft oder Google Authenticator, Bitwarden oder 2FAS.' },
        { type: 'steps', items: [
          'Die Einrichtung starten und den QR-Code mit der App scannen.',
          'Den Code der App eintragen und aktivieren.',
          'Die Wiederherstellungscodes sicher aufbewahren. Jeder funktioniert einmal, falls du dein Handy verlierst.'
        ] },
        { type: 'list', items: [
          '„Neue Wiederherstellungscodes“ erzeugt einen frischen Satz, die alten werden ungültig.',
          '„Ausschalten“ braucht dein Passwort und einen Code. Ist Zwei-Faktor vorgeschrieben, gibt es den Knopf nicht.'
        ] },
        { type: 'h', text: 'Angemeldete Geräte' },
        { type: 'list', items: [
          'Jedes Gerät mit Browser, Betriebssystem, IP-Adresse und letzter Aktivität. Dein aktuelles Gerät ist mit „Dieses Gerät“ markiert.',
          '„Abmelden“ meldet ein einzelnes Gerät ab, „Alle anderen abmelden“ alle außer dem aktuellen.'
        ] },
        { type: 'tip', text: 'Siehst du ein Gerät, das du nicht kennst, melde es ab und ändere dein Passwort.' }
      ]
    },
    en: {
      title: 'Two-factor and devices', summary: 'Protect your account with a code and sign out devices.',
      blocks: [
        { type: 'img', src: 'classic/settings-security', caption: 'Two-factor authentication and signed-in devices.' },
        { type: 'h', text: 'Two-factor authentication' },
        { type: 'p', text: 'When signing in you need a 6 digit code from an authenticator app in addition to your password, e.g. Microsoft or Google Authenticator, Bitwarden or 2FAS.' },
        { type: 'steps', items: [
          'Start the setup and scan the QR code with the app.',
          'Enter the code from the app and activate.',
          'Keep the recovery codes safe. Each works once in case you lose your phone.'
        ] },
        { type: 'list', items: [
          '"New recovery codes" creates a fresh set, the old ones become invalid.',
          '"Turn off" needs your password and a code. If two-factor is required, the button does not appear.'
        ] },
        { type: 'h', text: 'Signed-in devices' },
        { type: 'list', items: [
          'Each device with browser, operating system, IP address and last activity. Your current device is marked "This device".',
          '"Sign out" signs out a single device, "Sign out all others" every device except the current one.'
        ] },
        { type: 'tip', text: 'If you see a device you do not know, sign it out and change your password.' }
      ]
    }
  },
  {
    key: 'notifications', group: 'account', icon: 'settings', app: 'settings',
    de: {
      title: 'Benachrichtigungen und Netzwerk', summary: 'E-Mails bei Ausfällen und welche Server sich erreichen.',
      blocks: [
        { type: 'img', src: 'classic/settings-notifications', caption: 'Benachrichtigungen und Netzwerk.' },
        { type: 'h', text: 'Benachrichtigungen' },
        { type: 'list', items: [
          'Server offline: eine E-Mail, wenn einer deiner Server nicht mehr läuft.',
          'Server wieder online: eine E-Mail, sobald er wieder läuft.',
          'Wartungsankündigungen: eine E-Mail, wenn eine Wartung geplant ist.',
          '„Speichern“ übernimmt die Schalter, „Test-E-Mail senden“ prüft, ob E-Mails ankommen.'
        ] },
        { type: 'h', text: 'Netzwerk' },
        { type: 'p', text: 'Nur bei „Mit Freunden teilen“: Jeder Server und jede App ist durch eine eigene Firewall abgeschottet. Hier legst du fest, wer sich untereinander erreichen darf. Bei „Nur für mich“ gibt es keine Firewallregeln und diesen Abschnitt nicht.' },
        { type: 'list', items: [
          'Eigene Server verbinden: deine Container und VMs erreichen sich gegenseitig.',
          'Eigene Apps verbinden: deine Apps aus dem App Store erreichen sich gegenseitig.',
          'Server und Apps verbinden: deine Server und Apps erreichen sich in beide Richtungen.',
          'Nach „Speichern“ werden die Firewall-Regeln nach etwa einer Minute angepasst.'
        ] },
        { type: 'tip', text: 'Kommt die Test-E-Mail nicht an, sieh im Spam-Ordner nach.' }
      ]
    },
    en: {
      title: 'Notifications and network', summary: 'E-mails on outages and which servers reach each other.',
      blocks: [
        { type: 'img', src: 'classic/settings-notifications', caption: 'Notifications and network.' },
        { type: 'h', text: 'Notifications' },
        { type: 'list', items: [
          'Server offline: an e-mail when one of your servers stops running.',
          'Server online again: an e-mail as soon as it runs again.',
          'Maintenance announcements: an e-mail when maintenance is planned.',
          '"Save" applies the switches, "Send test email" checks that e-mails arrive.'
        ] },
        { type: 'h', text: 'Network' },
        { type: 'p', text: 'Only with "Share with friends": every server and app is isolated by its own firewall. Here you decide which of them may reach each other. With "Only for me" there are no firewall rules and no such section.' },
        { type: 'list', items: [
          'Connect own servers: your containers and VMs reach each other.',
          'Connect own apps: your apps from the App Store reach each other.',
          'Connect servers and apps: your servers and apps reach each other in both directions.',
          'After "Save" the firewall rules are updated within about a minute.'
        ] },
        { type: 'tip', text: 'If the test e-mail does not arrive, check your spam folder.' }
      ]
    }
  },
  {
    key: 'ssh-keys', group: 'account', icon: 'terminal', app: 'settings',
    de: {
      title: 'SSH-Keys', summary: 'Ohne Passwort per SSH an deinen Servern anmelden.',
      blocks: [
        { type: 'img', src: 'classic/settings-ssh', caption: 'Hinterlegte SSH-Keys.' },
        { type: 'steps', items: [
          'Auf deinem Rechner einen Key erzeugen, z. B. mit ssh-keygen -t ed25519.',
          'Einen Namen eintragen, z. B. „Laptop“.',
          'Den Inhalt der .pub Datei bei „Public Key“ einfügen. Der Private Key bleibt auf deinem Rechner.',
          '„Key hinzufügen“ klicken.'
        ] },
        { type: 'list', items: [
          'Der Schalter „Neue Server“ legt den Key automatisch auf neu erstellten Servern ab.',
          'Der Papierkorb entfernt einen Key aus dem Portal.',
          'In den Serverdetails unter Zugang überträgst du einen Key auf einen Server oder entfernst ihn. Mit dem letzten Key verschwindet auch der dafür angelegte SSH-Zugang im öffentlichen Zugriff.'
        ] }
      ]
    },
    en: {
      title: 'SSH keys', summary: 'Sign in to your servers via SSH without a password.',
      blocks: [
        { type: 'img', src: 'classic/settings-ssh', caption: 'Stored SSH keys.' },
        { type: 'steps', items: [
          'Create a key on your computer, e.g. with ssh-keygen -t ed25519.',
          'Enter a name, e.g. "Laptop".',
          'Paste the content of the .pub file into "Public key". The private key stays on your computer.',
          'Click "Add key".'
        ] },
        { type: 'list', items: [
          'The switch "New servers" places the key on newly created servers automatically.',
          'The bin removes a key from the portal.',
          'In the server details under Access you add a key to a server or remove it. With the last key, the SSH endpoint created for it in Public Access goes too.'
        ] }
      ]
    }
  },

  /* ------------------------------------------------------------ admin (1.5.58) */
  {
    "key": "setup",
    "group": "admin",
    "icon": "settings",
    "admin": true,
    "de": {
      "title": "Ersteinrichtung",
      "summary": "Was der Setup-Assistent beim ersten Start abfragt.",
      "blocks": [
        {
          "type": "p",
          "text": "Beim ersten Aufruf nach der Installation startet der Setup-Assistent. Er ist englisch und führt in wenigen Schritten zum fertigen Portal. Danach meldest du dich mit dem angelegten Administrator an."
        },
        {
          "type": "steps",
          "items": [
            "Nutzung: „Only for me“ (nur du) oder „Share with friends“ (mehrere Benutzer). Das lässt sich später ändern, siehe „Nutzungsmodus“.",
            "Administrator: Name, E-Mail-Adresse und Passwort deines Kontos.",
            "Proxmox: Name des Clusters, Adresse (z. B. https://pve.example:8006) und API-Token aus Benutzer, Token-ID und Secret, zum Beispiel root@pam!upc=<secret>. Das Portal prüft die Verbindung sofort.",
            "E-Mail: SMTP-Server, Port, Absender und Zugangsdaten. Darüber kommen Einladungen, Passwort-Links und Hinweise.",
            "Abschluss: Bei „Only for me“ übernimmt das Portal die vorhandenen Container und VMs aus Proxmox direkt in deine Benutzersicht."
          ]
        },
        {
          "type": "tip",
          "text": "Das API-Token legst du in Proxmox unter Datacenter › Permissions › API Tokens an. Gib dem Token die Rechte für die Bereiche, die das Portal verwalten soll. Für Self-Service braucht es auch das Recht, neue Container anzulegen."
        }
      ]
    },
    "en": {
      "title": "First setup",
      "summary": "What the setup assistant asks on the first start.",
      "blocks": [
        {
          "type": "p",
          "text": "On the first visit after the installation the setup assistant starts. It is in English and leads to a ready portal in a few steps. Afterwards you sign in with the administrator you created."
        },
        {
          "type": "steps",
          "items": [
            "Usage: \"Only for me\" (just you) or \"Share with friends\" (several users). You can change it later, see \"Usage mode\".",
            "Administrator: name, e-mail address and password of your account.",
            "Proxmox: name of the cluster, address (e.g. https://pve.example:8006) and API token made of user, token ID and secret, for example root@pam!upc=<secret>. The portal checks the connection right away.",
            "E-mail: SMTP server, port, sender and login. Invitations, password links and notices go out this way.",
            "Finish: with \"Only for me\" the portal takes the existing containers and VMs from Proxmox straight into your user view."
          ]
        },
        {
          "type": "tip",
          "text": "Create the API token in Proxmox under Datacenter › Permissions › API Tokens. Give the token rights for the areas the portal should manage. Self-service also needs the right to create new containers."
        }
      ]
    }
  },
  {
    "key": "usage-mode",
    "adminTab": "settings",
    "group": "admin",
    "icon": "settings",
    "admin": true,
    "de": {
      "title": "Nutzungsmodus",
      "summary": "„Mit Freunden teilen“ oder „Nur für mich“.",
      "blocks": [
        {
          "type": "p",
          "text": "Unter Verwaltung › Portal-Einstellungen › Nutzung legst du fest, wofür das Portal da ist. Beim Umschalten werden Benutzer, Daten und Server nicht gelöscht, Bereiche werden nur aus- oder eingeblendet. Was sich ändert, sind die Firewallregeln (siehe unten)."
        },
        {
          "type": "img",
          "src": "classic/usage",
          "caption": "Der Abschnitt Nutzung in den Einstellungen der Verwaltung."
        },
        {
          "type": "h",
          "text": "Mit Freunden teilen"
        },
        {
          "type": "list",
          "items": [
            "Mehrere Benutzer mit eigenen Konten, Gruppen und Self-Service.",
            "Server und Apps lassen sich mit anderen teilen und übertragen.",
            "Wartungsfenster und die Benutzerverwaltung sind sichtbar.",
            "Jeder Container und jede VM, die das Portal erstellt, bekommt eigene Firewallregeln: Internet ja, Heimnetz, Proxmox-Hosts und Server anderer Benutzer nein. Unter Einstellungen › Netzwerk legt jeder fest, welche seiner Server sich erreichen."
          ]
        },
        {
          "type": "h",
          "text": "Nur für mich"
        },
        {
          "type": "list",
          "items": [
            "Es gibt nur dein Konto. Benutzer, Gruppen und Wartung sind ausgeblendet. Self-Service enthält nur die Einstellungen für neue Container.",
            "Alle Einstellungen, die andere Benutzer betreffen, fallen weg, zum Beispiel bei Pangolin, im App Store und bei Orion.",
            "Du startest in der Benutzersicht und wechselst mit dem Admin mode im Kontomenü in die Verwaltung (eigenes Kapitel).",
            "In der Benutzersicht hast du auf alle Server Konsole, Dateibrowser und Start/Stopp.",
            "Das Portal legt keine Firewallregeln an. Deine Server erreichen dein Heimnetz und einander frei, die Einstellung Netzwerk fällt weg."
          ]
        },
        {
          "type": "h",
          "text": "Umschalten und Firewallregeln"
        },
        {
          "type": "list",
          "items": [
            "Beim Umschalten erscheint eine Bestätigung in der Mitte, die sagt, was mit den Firewallregeln passiert.",
            "Von „Nur für mich“ zu „Mit Freunden teilen“: Das Portal legt für alle Container und VMs, die es erstellt hat, die Firewallregeln an.",
            "Von „Mit Freunden teilen“ zu „Nur für mich“: Das Portal löscht alle Firewallregeln und IP-Sets, die es angelegt hat (Kommentar beginnt mit „UPC:“). Eigene Regeln, die du in Proxmox selbst angelegt hast, bleiben. Bleibt keine Regel übrig, wird die Firewall des Gasts ausgeschaltet.",
            "Das läuft im Hintergrund, der Abschnitt Nutzung zeigt den Fortschritt und das Ergebnis. Die Firewall des Datacenters ändert das Portal nie.",
            "Wer die Regeln auch bei „Nur für mich“ behalten will, setzt PERSONAL_FIREWALL=1 in der docker-compose.yml."
          ]
        },
        {
          "type": "tip",
          "text": "Teilst du später doch, schalte zuerst auf „Mit Freunden teilen“ und warte, bis die Regeln angelegt sind, bevor du anderen Zugriff gibst."
        }
      ]
    },
    "en": {
      "title": "Usage mode",
      "summary": "\"Share with friends\" or \"Only for me\".",
      "blocks": [
        {
          "type": "p",
          "text": "Under Administration › Portal settings › Usage you decide what the portal is for. Switching deletes no users, data or servers, areas are only hidden or shown. What changes are the firewall rules (see below)."
        },
        {
          "type": "img",
          "src": "classic/usage",
          "caption": "The Usage section in the administration settings."
        },
        {
          "type": "h",
          "text": "Share with friends"
        },
        {
          "type": "list",
          "items": [
            "Several users with their own accounts, groups and self-service.",
            "Servers and apps can be shared with others and transferred.",
            "Maintenance windows and user management are visible.",
            "Every container and VM the portal creates gets its own firewall rules: internet yes, home network, Proxmox hosts and other users' servers no. Under Settings › Network everyone decides which of their servers reach each other."
          ]
        },
        {
          "type": "h",
          "text": "Only for me"
        },
        {
          "type": "list",
          "items": [
            "There is only your account. Users, groups and maintenance are hidden. Self-Service only holds the settings for new containers.",
            "Every setting that concerns other users goes away, for example in Pangolin, the App Store and Orion.",
            "You start in the user view and switch into the administration with Admin mode in the account menu (own chapter).",
            "In the user view you have console, file manager and start/stop on all servers.",
            "The portal creates no firewall rules. Your servers reach your home network and each other freely, the Network setting goes away."
          ]
        },
        {
          "type": "h",
          "text": "Switching and firewall rules"
        },
        {
          "type": "list",
          "items": [
            "When you switch, a confirmation in the middle says what happens to the firewall rules.",
            "From \"Only for me\" to \"Share with friends\": the portal creates the firewall rules for every container and VM it created.",
            "From \"Share with friends\" to \"Only for me\": the portal deletes every firewall rule and IP set it created (comment starts with \"UPC:\"). Rules you created yourself in Proxmox stay. If no rule is left, the guest firewall is switched off.",
            "This runs in the background, the Usage section shows the progress and the result. The portal never changes the datacenter firewall.",
            "To keep the rules with \"Only for me\" too, set PERSONAL_FIREWALL=1 in docker-compose.yml."
          ]
        },
        {
          "type": "tip",
          "text": "If you share later after all, switch to \"Share with friends\" first and wait until the rules are created before giving others access."
        }
      ]
    }
  },
  {
    "key": "admin-mode",
    "group": "admin",
    "icon": "verified",
    "admin": true,
    "personalOnly": true,
    "de": {
      "title": "Admin mode",
      "summary": "Zwischen Benutzersicht und Verwaltung wechseln.",
      "blocks": [
        {
          "type": "p",
          "text": "Bei „Nur für mich“ gibt es zwei Ansichten: die Benutzersicht mit deinen Servern und die Verwaltung mit Clustern, Integrationen und Einstellungen. Du wechselst über das Kontomenü oben rechts."
        },
        {
          "type": "img",
          "src": "classic/admin-mode",
          "caption": "Der Schalter Admin mode im Kontomenü."
        },
        {
          "type": "steps",
          "items": [
            "Oben rechts auf deinen Namen klicken.",
            "„Admin mode“ einschalten: Die Verwaltung öffnet sich.",
            "Wieder ausschalten: Du bist zurück in der Benutzersicht."
          ]
        },
        {
          "type": "tip",
          "text": "Schneller geht es mit Ctrl Alt A (Mac: Control Option A), dieselben Tasten bringen dich zurück. Ändern oder abschalten kannst du das Kürzel ganz unten in den Einstellungen unter Tastenkürzel."
        },
        {
          "type": "tip",
          "text": "Auf dem Handy öffnet ein Tipp auf dein Profilbild oben rechts dasselbe Menü."
        }
      ]
    },
    "en": {
      "title": "Admin mode",
      "summary": "Switch between user view and administration.",
      "blocks": [
        {
          "type": "p",
          "text": "With \"Only for me\" there are two views: the user view with your servers and the administration with clusters, integrations and settings. You switch in the account menu at the top right."
        },
        {
          "type": "img",
          "src": "classic/admin-mode",
          "caption": "The Admin mode switch in the account menu."
        },
        {
          "type": "steps",
          "items": [
            "Click your name at the top right.",
            "Turn \"Admin mode\" on: the administration opens.",
            "Turn it off again: you are back in the user view."
          ]
        },
        {
          "type": "tip",
          "text": "It is quicker with Ctrl Alt A (Mac: Control Option A), the same keys take you back. You can change or turn off the shortcut at the bottom of the settings under Keyboard shortcuts."
        },
        {
          "type": "tip",
          "text": "On a phone, tap your profile picture at the top right to open the same menu."
        }
      ]
    }
  },
  {
    "key": "admin-overview",
    "adminTab": "overview",
    "group": "admin",
    "icon": "dashboard",
    "admin": true,
    "de": {
      "title": "Übersicht der Verwaltung",
      "summary": "Kennzahlen, Cluster-Auslastung und Betrieb.",
      "blocks": [
        {
          "type": "p",
          "text": "Oben steht „Braucht Aufmerksamkeit“: gestoppte Server, Server ohne Backup der letzten 7 Tage, fehlgeschlagene Backups, nötige Neustarts und Tik-Updates, jeweils mit einem Knopf zur passenden Seite. Ist nichts offen, steht dort „Alles in Ordnung“. Darunter siehst du den Zustand der ganzen Installation: Server, Cluster, Nodes, öffentliche Zugänge und Backups, die Auslastung jedes Clusters, den Betrieb und den Schnellzugriff."
        },
        {
          "type": "img",
          "src": "classic/admin-overview",
          "caption": "Die Übersicht der Verwaltung."
        },
        {
          "type": "h",
          "text": "Weitere Kacheln"
        },
        {
          "type": "img",
          "src": "classic/admin-tiles",
          "caption": "Backups, Updates und Neustart, geplante Aufgaben, letzte Aktivität und Verfügbarkeit."
        },
        {
          "type": "list",
          "items": [
            "Backups: Läufe der letzten 24 Stunden, Fehler, Belegung der Backup-Speicher und der nächste Lauf.",
            "Updates und Neustart: offene Updates, Sicherheitslücken und Systeme, die einen Neustart brauchen.",
            "Geplante Aufgaben, Letzte Aktivität (Audit-Protokoll ohne Anmeldungen) und Wartung mit Countdown.",
            "Gerade aktiv (nur bei „Mit Freunden teilen“): wie viele Benutzer das Portal gerade offen haben, auf welcher Seite sie sind und ihre letzte Aktion. Gespeichert wird nichts, die Angabe lebt nur im Speicher des Portals. Unter Benutzer zeigt die Spalte Aktivität dasselbe.",
            "Verfügbarkeit 24 h: je Stunde, ob Cluster, Nodes und Pangolin erreichbar waren.",
            "IP-Auslastung und Rack (nur bei „Nur für mich“), Top-Verbraucher, Netzwerkverkehr der letzten 24 Stunden und eine Speicher-Prognose aus dem Verlauf eines Monats.",
            "Öffentliche Links, App-Updates und eine Notiz, die du direkt in der Kachel schreibst."
          ]
        },
        {
          "type": "p",
          "text": "Auch diese Übersicht stellst du mit „Übersicht anpassen“ selbst zusammen, genau wie in der Benutzersicht (Kapitel „Eigene Übersicht“). Die Anordnung wird getrennt von der Benutzersicht gespeichert. Bei „Nur für mich“ fehlen die Kennzahlen zu Benutzern, Gruppen und Self-Service."
        }
      ]
    },
    "en": {
      "title": "Administration overview",
      "summary": "Key figures, cluster usage and operations.",
      "blocks": [
        {
          "type": "p",
          "text": "At the top is \"Needs attention\": stopped servers, servers without a backup in the last 7 days, failed backups, restarts and Tik updates, each with a button to the right page. If nothing is open, it says \"All good\". Below you see the state of the whole installation: servers, clusters, nodes, public endpoints and backups, the usage of each cluster, operations and quick access."
        },
        {
          "type": "img",
          "src": "classic/admin-overview",
          "caption": "The administration overview."
        },
        {
          "type": "h",
          "text": "More tiles"
        },
        {
          "type": "img",
          "src": "classic/admin-tiles",
          "caption": "Backups, updates and restart, scheduled tasks, recent activity and availability."
        },
        {
          "type": "list",
          "items": [
            "Backups: runs of the last 24 hours, errors, usage of the backup storages and the next run.",
            "Updates and restart: pending updates, vulnerabilities and systems that need a restart.",
            "Scheduled tasks, Recent activity (audit log without sign-ins) and Maintenance with a countdown.",
            "Active now (only with \"Share with friends\"): how many users have the portal open right now, on which page they are and their last action. Nothing is stored, it only lives in the memory of the portal. Under Users the column Activity shows the same.",
            "Availability 24 h: per hour, whether clusters, nodes and Pangolin were reachable.",
            "IP usage and Rack (only in \"Only for me\"), Top consumers, network traffic of the last 24 hours and a storage forecast from the trend of one month.",
            "Public links, app updates and a note that you write right in the tile."
          ]
        },
        {
          "type": "p",
          "text": "You arrange this overview yourself with \"Customize overview\" too, just like in the user view (chapter \"Own overview\"). The layout is saved separately from the user view. With \"Only for me\" the figures for users, groups and self-service are left out."
        }
      ]
    }
  },
  {
    "key": "clusters-tiks",
    "adminTab": "clusters",
    "group": "admin",
    "icon": "server",
    "admin": true,
    "de": {
      "title": "Cluster und Tiks",
      "summary": "Proxmox anbinden und wann du Tiks brauchst.",
      "blocks": [
        {
          "type": "p",
          "text": "Unter Cluster stehen alle angebundenen Proxmox-Umgebungen mit Erreichbarkeit, Nodes und Auslastung. „Bearbeiten“ öffnet Adresse, Token und die Schalter für Self-Service, öffentlichen Zugriff und Backups."
        },
        {
          "type": "img",
          "src": "classic/clusters",
          "caption": "Die Clusterliste."
        },
        {
          "type": "h",
          "text": "Was Tiks sind"
        },
        {
          "type": "p",
          "text": "Tiks sind kleine Helfer, die du auf den Proxmox-Nodes installierst. Sie erledigen Arbeit im Inneren von Containern, wenn das Portal den Container nicht direkt über das Netz erreicht."
        },
        {
          "type": "img",
          "src": "classic/tiks",
          "caption": "Der Abschnitt Tiks beim Bearbeiten eines Clusters."
        },
        {
          "type": "list",
          "items": [
            "Ohne Tiks geht alles, was über die Proxmox-API läuft: Container anlegen, starten, stoppen und löschen, Konsole, Backups und Statistiken.",
            "Mit Tiks kann das Portal zusätzlich im Container arbeiten: App-Store-Installationen, Aufgaben und Skripte, SSH-Schlüssel und der Dateibrowser.",
            "Du brauchst Tiks also, wenn du Self-Service oder den App Store nutzt und das Portal die Container nicht selbst per SSH erreicht, etwa weil sie in einem eigenen Netz hinter dem Proxmox stehen."
          ]
        },
        {
          "type": "h",
          "text": "Tiks installieren"
        },
        {
          "type": "steps",
          "items": [
            "Cluster bearbeiten. Den Abschnitt Tiks gibt es, sobald Self-Service für den Cluster eingeschaltet ist.",
            "Für jeden Node den angezeigten Befehl kopieren.",
            "Auf dem Node als root in der Shell ausführen.",
            "Nach kurzer Zeit zeigt das Portal den Node als verbunden."
          ]
        }
      ]
    },
    "en": {
      "title": "Clusters and Tiks",
      "summary": "Connect Proxmox and when you need Tiks.",
      "blocks": [
        {
          "type": "p",
          "text": "Clusters lists every connected Proxmox environment with reachability, nodes and usage. \"Edit\" opens the address, the token and the switches for self-service, public access and backups."
        },
        {
          "type": "img",
          "src": "classic/clusters",
          "caption": "The cluster list."
        },
        {
          "type": "h",
          "text": "What Tiks are"
        },
        {
          "type": "p",
          "text": "Tiks are small helpers you install on the Proxmox nodes. They do work inside containers when the portal cannot reach the container directly over the network."
        },
        {
          "type": "img",
          "src": "classic/tiks",
          "caption": "The Tiks section when editing a cluster."
        },
        {
          "type": "list",
          "items": [
            "Without Tiks everything that goes through the Proxmox API works: create, start, stop and delete containers, the console, backups and statistics.",
            "With Tiks the portal can also work inside the container: App Store installations, tasks and scripts, SSH keys and the file manager.",
            "So you need Tiks when you use self-service or the App Store and the portal cannot reach the containers over SSH itself, for example because they sit in their own network behind Proxmox."
          ]
        },
        {
          "type": "h",
          "text": "Install Tiks"
        },
        {
          "type": "steps",
          "items": [
            "Edit the cluster. The Tiks section appears as soon as self-service is on for the cluster.",
            "Copy the command shown for each node.",
            "Run it on the node as root in the shell.",
            "After a short time the portal shows the node as connected."
          ]
        }
      ]
    }
  },
  {
    "key": "orion",
    "adminTab": "hermes",
    "group": "admin",
    "icon": "verified",
    "admin": true,
    "de": {
      "title": "Orion",
      "summary": "Der Assistent: Hermes, OpenClaw oder direkt eine Modell-API.",
      "blocks": [
        {
          "type": "p",
          "text": "Orion ist der Assistent von UPC. Du schreibst ihm im Chat unten rechts, und er erledigt Aufgaben im Portal, zum Beispiel Server prüfen oder Apps verwalten. Unter Integrationen › Orion legst du fest, womit Orion arbeitet."
        },
        {
          "type": "img",
          "src": "classic/orion",
          "caption": "Die Einstellungen von Orion."
        },
        {
          "type": "h",
          "text": "Verbindung"
        },
        {
          "type": "list",
          "items": [
            "Hermes Agent: dein eigener Hermes-Server. Hermes führt die Werkzeuge selbst aus. Den Verbindungsbefehl schickst du ihm einmal.",
            "OpenClaw: dein OpenClaw-Gateway über seinen OpenAI-kompatiblen Zugang. In OpenClaw muss dafür gateway.http.endpoints.chatCompletions.enabled eingeschaltet sein.",
            "Direkte API: jede OpenAI-kompatible Modell-API, etwa OpenAI, OpenRouter, Ollama oder LM Studio. UPC steuert Orion dann selbst. Der Zugangsschlüssel des Portals geht nie an die Modell-API."
          ]
        },
        {
          "type": "h",
          "text": "Einrichten"
        },
        {
          "type": "steps",
          "items": [
            "Verbindung wählen. API-Adresse und Modell werden passend vorbelegt.",
            "Bei Bedarf den API-Key eintragen.",
            "„Verbindung testen“ klicken, dann „Speichern“.",
            "„Orion aktivieren“ einschalten.",
            "Darunter legst du fest, was Orion darf. Bei „Nur für mich“ fallen die Rechte für andere Benutzer weg."
          ]
        }
      ]
    },
    "en": {
      "title": "Orion",
      "summary": "The assistant: Hermes, OpenClaw or a model API directly.",
      "blocks": [
        {
          "type": "p",
          "text": "Orion is the assistant of UPC. You write to it in the chat at the bottom right and it does tasks in the portal, for example checking servers or managing apps. Under Integrations › Orion you choose what Orion works with."
        },
        {
          "type": "img",
          "src": "classic/orion",
          "caption": "The Orion settings."
        },
        {
          "type": "h",
          "text": "Connection"
        },
        {
          "type": "list",
          "items": [
            "Hermes Agent: your own Hermes server. Hermes runs the tools itself. You send it the connection command once.",
            "OpenClaw: your OpenClaw gateway through its OpenAI compatible endpoint. Turn on gateway.http.endpoints.chatCompletions.enabled in OpenClaw for this.",
            "Direct API: any OpenAI compatible model API, such as OpenAI, OpenRouter, Ollama or LM Studio. UPC drives Orion itself then. The portal access key is never sent to the model API."
          ]
        },
        {
          "type": "h",
          "text": "Set up"
        },
        {
          "type": "steps",
          "items": [
            "Choose the connection. API address and model are filled in to match.",
            "Enter the API key if needed.",
            "Click \"Test connection\", then \"Save\".",
            "Turn on \"Enable Orion\".",
            "Below you decide what Orion may do. With \"Only for me\" the rights for other users go away."
          ]
        }
      ]
    }
  },
  {
    "key": "custom-dashboard",
    "adminTab": "healthdisplay",
    "group": "admin",
    "icon": "dashboard",
    "admin": true,
    "de": {
      "title": "Dashboard (Startseite)",
      "summary": "Eine Startseite mit allen Apps, für dich, für Freunde oder als öffentlicher Link.",
      "blocks": [
        {
          "type": "p",
          "text": "Die Startseite zeigt deine Apps und Server in Gruppen, dazu Uhr, Suche, Auslastung, Nodes und eigene Links. Angemeldete Benutzer öffnen sie mit dem Knopf neben dem Profil oder unter der Adresse /board. Du richtest sie in der Verwaltung unter Dashboard ein."
        },
        {
          "type": "img",
          "src": "classic/custom-dashboard",
          "caption": "Der Aufbau: Gruppen als Spalten, Apps zum Ziehen."
        },
        {
          "type": "list",
          "items": [
            "Aufbau: jede Gruppe ist eine Spalte. Ziehe Apps in eine andere Gruppe oder nach „Nicht auf der Startseite“. Ein Klick auf eine App ändert Name, Gruppe, Beschreibung, Adresse und Werte. „Hinzufügen“ holt weitere Apps oder legt einen eigenen Link an, ein Klick auf den Namen einer Gruppe benennt sie um.",
            "Pro Person oder Allgemein (nur bei „Share with friends“): Bei „Pro Person“ sieht jeder nur die Apps, auf die er Zugriff hat. Bei „Allgemein“ sehen alle dieselbe Seite. Beide Aufbauten bleiben getrennt gespeichert.",
            "Wer sieht was: zeigt bei „Pro Person“ für jede App, welche Benutzer und Gruppen sie sehen, und schaltet zwischen „Nur ich“, „Freigegeben“ und „Alle“ um.",
            "Vorschau: die fertige Seite, bei „Pro Person“ auch aus Sicht eines Benutzers oder eines Gastes.",
            "Öffentlicher Link: zeigt die Seite ohne Anmeldung, aber nur Apps, die du dafür freigibst. CPU, RAM und Nodes erscheinen dort nur, wenn du die Werte für den Link einschaltest."
          ]
        },
        {
          "type": "tip",
          "text": "Wer den Link kennt, sieht die freigegebenen Apps. Ist er nach außen gelangt, erzeuge einen neuen, der alte gilt dann sofort nicht mehr."
        }
      ]
    },
    "en": {
      "title": "Dashboard (start page)",
      "summary": "A start page with all apps, for you, for friends or as a public link.",
      "blocks": [
        {
          "type": "p",
          "text": "The start page shows your apps and servers in groups, with a clock, a search, usage, nodes and your own links. Signed-in users open it with the button next to the account menu or at the address /board. You set it up in the administration under Dashboard."
        },
        {
          "type": "img",
          "src": "classic/custom-dashboard",
          "caption": "The layout: groups as columns, apps to drag."
        },
        {
          "type": "list",
          "items": [
            "Layout: every group is a column. Drag apps to another group or to \"Not on the page\". A click on an app changes its name, group, description, address and values. \"Add\" brings in more apps or creates your own link, a click on the name of a group renames it.",
            "Per person or General (only with \"Share with friends\"): with \"Per person\" everybody only sees the apps they have access to. With \"General\" everybody sees the same page. Both layouts are kept separately.",
            "Who sees what: with \"Per person\" it shows for every app which users and groups see it, and switches between \"Only me\", \"Shared\" and \"Everyone\".",
            "Preview: the finished page, with \"Per person\" also as a user or a guest sees it.",
            "Public link: shows the page without signing in, but only the apps you allow for it. CPU, RAM and nodes only appear there when you switch on the values for the link."
          ]
        },
        {
          "type": "tip",
          "text": "Anyone with the link sees the apps you allowed. If it got out, create a new one, the old one stops working at once."
        }
      ]
    }
  },
  {
    "key": "pangolin-admin",
    "adminTab": "pangolin",
    "group": "admin",
    "icon": "globe",
    "admin": true,
    "de": {
      "title": "Pangolin",
      "summary": "Server und Apps über eigene Domains im Internet erreichbar machen.",
      "blocks": [
        {
          "type": "p",
          "text": "Pangolin stellt Server und Apps unter eigenen Adressen ins Internet, ohne dass du Ports am Router öffnest. Unter Integrationen › Pangolin richtest du das pro Cluster ein, in Reitern."
        },
        {
          "type": "img",
          "src": "classic/pangolin",
          "caption": "Die Einstellungen für Pangolin."
        },
        {
          "type": "list",
          "items": [
            "Verbindung: „Veröffentlichen aktivieren“ und die Integrations-API deines Pangolin (Adresse und Schlüssel).",
            "Routing und Domain: über welchen Pangolin-Standort und unter welcher Domain Adressen entstehen.",
            "Weitere Domains: zusätzliche Domains für Veröffentlichungen.",
            "Protokolle und Veröffentlichungen: welche Arten erlaubt sind und was gerade veröffentlicht ist.",
            "In der Benutzersicht machst du danach unter „Öffentlicher Zugriff“ einen Server oder eine App erreichbar. Bei „Nur für mich“ fallen die Einstellungen für andere Benutzer weg."
          ]
        }
      ]
    },
    "en": {
      "title": "Pangolin",
      "summary": "Make servers and apps reachable on the internet with your own domains.",
      "blocks": [
        {
          "type": "p",
          "text": "Pangolin puts servers and apps on the internet under your own addresses without opening ports on your router. Under Integrations › Pangolin you set it up per cluster, in tabs."
        },
        {
          "type": "img",
          "src": "classic/pangolin",
          "caption": "The Pangolin settings."
        },
        {
          "type": "list",
          "items": [
            "Connection: \"Enable publishing\" and the integration API of your Pangolin (address and key).",
            "Routing and domain: through which Pangolin site and under which domain addresses are created.",
            "More domains: extra domains for publications.",
            "Protocols and publications: which kinds are allowed and what is published right now.",
            "Afterwards, in the user view under \"Public access\", you make a server or an app reachable. With \"Only for me\" the settings for other users go away."
          ]
        }
      ]
    }
  },
  {
    "key": "node-backups",
    "group": "admin",
    "icon": "backup",
    "admin": true,
    "de": {
      "title": "Node-Backups (Beta)",
      "summary": "Die Systemplatte der Proxmox-Nodes auf einen Backup Server sichern und Dateien zurückholen.",
      "blocks": [
        { "type": "p", "text": "Node-Backups sichern die Systemplatte der Nodes selbst, also Einstellungen und Dateien des Proxmox-Hosts, auf einen Proxmox Backup Server. Die Server und Apps darauf sichern weiter die normalen Backups. Die Funktion ist noch Beta." },
        { "type": "img", "src": "classic/node-backups", "caption": "Stand der Nodes, Ansicht oben rechts." },
        { "type": "list", "items": [
          "„Nur für mich“: Reiter „Node-Backups (Beta)“ in Backups der Benutzersicht.",
          "„Mit Freunden teilen“: Menüpunkt Node-Backups in der Verwaltung zwischen Backups und Backup Server. Nur Administratoren sehen ihn."
        ] },
        { "type": "h", "text": "Einrichten" },
        { "type": "steps", "items": [
          "Unter Backup Server muss ein Backup Server verbunden sein, mit https-Adresse.",
          "In der Ansicht Einrichtung je Cluster Backup Server und Datastore wählen. Das Portal legt den Namespace upc-nodes/cluster-<id> selbst an.",
          "Einen eigenen Token für die Nodes eintragen, nur mit dem Recht DatastoreBackup auf upc-nodes. Die Befehle dafür stehen darunter, ein Klick kopiert sie.",
          "Optional Verschlüsselung: Schlüssel erzeugen, herunterladen und sicher ablegen. Ohne diesen Schlüssel lassen sich verschlüsselte Backups nicht mehr lesen.",
          "Auf jedem Node braucht es Tik 1.9.0 und proxmox-backup-client (apt install proxmox-backup-client)."
        ] },
        { "type": "h", "text": "Sichern und Zeitplan" },
        { "type": "list", "items": [
          "Nodes: Stand je Node, „Jetzt sichern“ oder „Alle jetzt sichern“. Die Nodes laufen nacheinander.",
          "Zeitplan: täglicher Lauf zu einer festen Uhrzeit, die letzten 3 Backups bleiben. Schlägt ein geplanter Lauf fehl, bekommen die Administratoren eine Mail.",
          "Ceph-OSD-Daten und die Monitor-Datenbank sind immer ausgenommen. ISOs und Vorlagen unter /var/lib/vz sichert ein eigener Schalter mit."
        ] },
        { "type": "h", "text": "Dateien ansehen und zurückspielen" },
        { "type": "list", "items": [
          "Dateien: ein Backup wählen, durch die Ordner gehen, eine Datei ansehen oder laden.",
          "Zurückspielen geht immer zuerst in einen Restore-Ordner unter /root/upc-restore auf dem Node.",
          "An den Originalort nur unter /etc, /root, /home, /usr/local, /opt, /srv und /var/spool/cron, nie /etc/pve und /etc/ceph. Die alte Datei bleibt als .upc-bak daneben liegen.",
          "Jede angesehene oder geladene Datei steht im Audit-Protokoll."
        ] },
        { "type": "tip", "text": "Einen ganzen Node wiederherstellen führt das Portal noch nicht. Die Ansicht Wiederherstellung beschreibt den Weg Schritt für Schritt." }
      ]
    },
    "en": {
      "title": "Node backups (beta)",
      "summary": "Back up the system disk of the Proxmox nodes to a Backup Server and get files back.",
      "blocks": [
        { "type": "p", "text": "Node backups save the system disk of the nodes themselves, so the settings and files of the Proxmox host, to a Proxmox Backup Server. The servers and apps on them are still saved by the normal backups. The feature is still beta." },
        { "type": "img", "src": "classic/node-backups", "caption": "State of the nodes, view at the top right." },
        { "type": "list", "items": [
          "\"Only for me\": tab \"Node backups (beta)\" in Backups of the user view.",
          "\"Share with friends\": menu item Node backups in the administration between Backups and Backup Server. Only administrators see it."
        ] },
        { "type": "h", "text": "Set up" },
        { "type": "steps", "items": [
          "A Backup Server with an https address must be connected under Backup Server.",
          "In the view Setup choose Backup Server and datastore per cluster. The portal creates the namespace upc-nodes/cluster-<id> itself.",
          "Enter an own token for the nodes, only with the permission DatastoreBackup on upc-nodes. The commands for that are below, a click copies them.",
          "Optional encryption: create the key, download it and store it safely. Without this key encrypted backups cannot be read any more.",
          "Every node needs Tik 1.9.0 and proxmox-backup-client (apt install proxmox-backup-client)."
        ] },
        { "type": "h", "text": "Back up and schedule" },
        { "type": "list", "items": [
          "Nodes: state per node, \"Back up now\" or \"Back up all now\". The nodes run one after the other.",
          "Schedule: a daily run at a fixed time, the last 3 backups are kept. If a scheduled run fails, the administrators get a mail.",
          "Ceph OSD data and the monitor database are always left out. ISOs and templates under /var/lib/vz are included with their own switch."
        ] },
        { "type": "h", "text": "View and restore files" },
        { "type": "list", "items": [
          "Files: choose a backup, walk through the folders, view or download a file.",
          "A restore always goes into a restore folder below /root/upc-restore on the node first.",
          "To the original place only below /etc, /root, /home, /usr/local, /opt, /srv and /var/spool/cron, never /etc/pve and /etc/ceph. The old file stays next to it as .upc-bak.",
          "Every file that is viewed or downloaded is written to the audit log."
        ] },
        { "type": "tip", "text": "The portal does not guide the recovery of a whole node yet. The view Recovery describes the way step by step." }
      ]
    }
  }
];

// Older chapter keys that now live in another chapter (used when another page links into the help).
export const ARTICLE_ALIASES = {
  shortcuts: 'search', mfa: 'security', sessions: 'security', network: 'notifications'
};
