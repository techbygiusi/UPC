# Changelog

## 1.2.5 (2027-01-01)

- Updates: Linux VMs repair an interrupted dpkg run that left only a journal file, and an update of the guest agent no longer stops apt halfway.
- Tik 1.9.2: the same journal check for containers and nodes.
- Sidebar collapses and expands smoothly.

## 1.2.4 (2027-01-01)

- Updates: Proxmox nodes repair an interrupted dpkg run themselves; needs Tik 1.9.1.
- No separator lines with rounded ends in rounded themes (Updates, Public access, theme tiles).
- Menu: gap between chosen and hovered entries.
- Safer input checks and links in resource details.

## 1.2.3 (2026-12-30)

- Updates: a Backup Server running as a container or VM is patched through that guest and listed only under *Backup Servers*.
- Cluster pickers: set-up cluster preselected on the backup pages, otherwise alphabetical.
- App details: thumbnails as high as the large picture.
- Orion chat: icon follows the theme.

## 1.2.2 (2026-12-27)

- Portal settings: CPU, RAM and free storage show the portal server itself when UPC runs in an LXC, not the whole node.
- Account menu: rows stay inside the menu with the shortcut next to *Open administration*.
- Node backups: *Beta* next to the menu item and the page title.
- Menus and help: no stripe on the left of the chosen entry.
- IP addresses: the page stays in place, only the address list scrolls.

## 1.2.1 (2026-12-27)

- App Store: showcase dots visible in Blueprint and Phosphor.
- Empty states: fixed gap between text and button everywhere.

## 1.2.0 (2026-12-27)

- Servers without a cluster over SSH: console, SSH login and basic information.
- Node backups (beta): system disk of the Proxmox nodes to a Proxmox Backup Server, file browser and restore; needs Tik 1.9.0.
- "Share with friends": administrators see who is active right now (overview module, column in *Users*, Orion switch).
- New start page at `/board` with its own configurator in *Admin › Dashboard*, per person or shared, public link only with released apps.
- App Store with showcase, rows per section, detail pages and pictures per app.
- New logo in the accent colour of the theme.
- Tidier menus: *Add server* next to the search, whole rows open details, questions before power actions and before losing input, sorted admin menu, fixed spacing steps.
- Fixes: *Admin › App Store* empty, *Backup Server* edit showed the server twice.

## 1.1.8 (2026-12-26)

- *Portal settings*: three tiles at the top with the services, CPU and RAM and the free storage of the UPC server.
- Settings pages: *Save* and *Discard changes* appear only after a change, floating next to the Orion button; leaving with unsaved changes shakes them, `Ctrl S` saves. Switches in user and portal settings save at once.
- Keyboard shortcuts for admin mode (`Ctrl Alt A`) and the sidebar (`Ctrl Alt S`), changeable under *User settings › Keyboard shortcuts*.
- Orion: the connection command no longer contains the portal token, the token has its own box.
- Theme stays separate in the user tab and the admin tab; theme preview follows the theme corners.
- First click on a menu item or tab opens the right page; the install window stays open until you close it.

## 1.1.7 (2026-12-26)

- Setup tour after sign-in for administrators, shows what is set up, open or optional; *Don't show again* ends it, `Ctrl K` "tour" starts it again.
- Backup runs with warnings are shown as warnings (guests and reason), not as failed.
- IP addresses: entries of failed, cancelled or deleted machines leave the list by themselves.
- Own name for Orion on every page and in the search.
- App details as settings rows; Access & SSH addresses as single items; Game Console leaves the game program on close.
- Templates icon, clearer two-factor switch in "Only for me", phone header flush with the top.

## 1.1.6 (2026-12-25)

- Templates › Clean up: real progress per node (*x of y deleted*), window stays inside the screen with a fixed footer, offered templates are never deleted.
- Templates list: bigger rename pencil, field, *Save* and *Cancel* in one row.
- Tab bars: quieter *More ▾* menu, only the selected tab tinted, even spacing.

## 1.1.5 (2026-12-25)

- Account settings and portal settings on one page again, without tabs; the search jumps to the field as before.
- Admin overview: *Needs attention* is as high as its content.
- Account menu with thin, soft outlines, no line under the name, *Log out* in red.

## 1.1.4 (2026-12-25)

- Phone view: round account bubble, account menu above the content, full-screen popups, no frame around the page, server list with dropdown filters, console and file manager toolbars, details with *Open*/*Console* and the rest in ⋯.
- Popups: same spacing everywhere, fixed footer with the buttons, no visible scrollbar; task, app, cluster and template dialogs reworked.
- Logs and read-only values: a click copies, no copy button; control codes removed from app logs.
- *Game Console* for game server apps; app details with their own *Settings* entry.
- Settings in tabs; admin overview with *Needs attention*; maintenance as one row; wider sidebar; German texts completed.
- Own themes: ninth colour *Sidebar & menu*; opaque header in every theme.
- react-router 7; updater and remote desktop gateway on Alpine 3.24, gateway on guacd 1.6.0.

## 1.1.3 (2026-12-25)

- Templates: install CT templates and ISO images from the Proxmox catalog or an https URL, copy them to nodes that lack them, clean up unused files, rename the display name.
- Tik 1.8.4: a redirect to a login page counts as "not reachable", the Tik uses the fallback address; new action for template copies between nodes.
- "Share with friends": users may pick their own theme, the administrator sets the default (`UPC_THEME_DEFAULT_ONLY=true` for one theme for everyone); e-mails use the theme of the recipient.
- Theme editor: *Solid* rounded or square, pattern spacing for dots and grid.
- Same red trash button for every delete in lists and tables; *Install all* on the Updates page of users; e-mail hint fixed for an empty sender; no maintenance switch in "Only for me".

## 1.1.2 (2026-12-25)

- Tik 1.8.2: Tiks on the fallback address (Via IP) update themselves over the internal IP, files checked by SHA-256 (`TIKS_UPDATE_OVER_FALLBACK=0` on the node). Tiks 1.8.1 on the fallback address need the manual update once.
- Admin overview: banner when Tik updates are available, with a button to the Tik updates.
- "Share with friends": menu item *Updates* for users with their own VMs and containers, check, install and restart without automation (`PATCH_USER=0`).

## 1.1.1 (2026-12-25)

- App Store in "Only for me": the administrator can install apps.
- IP addresses: no line above the cards while scrolling.
- Public Access: *Test connection* and *Save* below all cards of the tab.
- Dashboard editor without the hint text below the grid. Crimson: 1 px card borders.

## 1.1.0 (2026-12-25)

- Search (Ctrl K): every setting with its place, jump with highlight, favourites as tiles, recently visited, actions with confirmation (`SEARCH_ACTIONS=0`), setup hints.
- Dashboard: 15 new tiles (`DASHBOARD_AVAILABILITY=0`), module heights 1h to 4h, editor of the shareable dashboard in three columns.
- Server details: list of addresses with a star for *Open*, snapshot list with key figures, pill tabs on every page.
- Updates: repair of an interrupted dpkg run (`PATCH_APT_REPAIR=0`, containers with Tik 1.8.1), correct umlauts in VM logs.
- Copy button on every log, click copies read-only values; app settings in the app details; new install window; racks with half or full depth.
- Mails follow the theme more closely. Help with new chapters IP addresses and Racks, all screenshots new.

## 1.0.9 (2026-12-24)

- "Only for me": VMID range, IP pool, storage and limits and RDP gateway are set under their own menu item *Admin › Self-Service* again.
- Self-Service is split into tabs (*Network & IDs*, *Storage & limits*, *Remote desktop gateway*, in "Share with friends" also *Firewall isolation*), one Save button per tab.
- *Edit template › Nodes*: node status badges follow the theme.
- *Remote desktop gateway*: no divider above *Gateway setup*.

## 1.0.8 (2026-12-24)

- "Only for me": VMID range and IP pool of a cluster are optional and set under *Admin › Clusters › Containers*; without a range the next free ID from 100 is used, without a pool Static IP is preselected.
- App Store: own CT ID in the install dialog, an ID in use is reported at once.
- Clone a server: section *Network* with static IP or DHCP, no IP pool needed; bridge and VLAN stay those of the original.

## 1.0.7 (2026-12-24)

- Create container in "Only for me": node, CT ID, network (static IP, DHCP, VLAN, DNS) and container options (`LXC_CUSTOM_NETWORK=0` to turn off).
- Templates and ISOs on node-local storage are detected per node; provisioning only picks nodes that have the image.
- Updates: *Install all* for each list, one system after another, never a restart (`PATCH_INSTALL_ALL=0` to turn off).
- IP addresses: network list and header stay visible while scrolling. Popup frame on top, cleaner loading view of the collapsed sidebar.

## 1.0.6 (2026-12-24)

- Racks: front and rear without a card, popups to install, edit, move and remove components, height chips, the rack scales with the window (18 U without scrolling).
- Custom themes: *Background strength* 0 to 200 %. Themes work only through their variables; empty segments and free IP fields are visible again in Blaupause and Phosphor.

## 1.0.5 (2026-12-24)

- Servers: filter by node beside the search (user view) and a node selection in Admin › Server.
- System updates are refused in the admin mode of a user account.

## 1.0.4 (2026-12-24)

- Real app logos on the app tiles in Clear, Northern Light, Crimson and Deep Sea; logos with their own background fill the tile.
- Theme editor and website design editor: switch *App logos* for custom themes, carried by export and import.

## 1.0.3 (2026-12-24)

- IP addresses: straight marker for the chosen network, occupancy map over the whole card width, gateway as a ring in every theme.
- Collapsed sidebar: readable badge number on the active item; the account theme stays after a reload.

## 1.0.2 (2026-12-24)

- IP addresses grouped by network with gateway, mask, bridge/VLAN and an occupancy map; detected from Proxmox (`IP_NETWORKS=0` for one list).
- Cluster editor: switch *Node updates* leaves the nodes of a cluster out of patch management.
- Collapsed sidebar with counter badges, own icon for User settings, no curved line under Admin mode, better device names for Android, iOS browsers and ChromeOS.

## 1.0.1 (2026-12-24)

- File manager: Markdown and SVG as preview with a switch to edit, PDFs with zoom, audio and video with a player, directly in the panel (up to 25 MB).
- Custom themes: with a dark page and a light card (or the other way round) every surface gets its own readable text colour; theme editor, mails and the website design editor follow.

## 1.0.0 (2026-12-24)

First release of UPC · Ultimate Private Cloud for Proxmox VE.

- Your own cloud on your own Proxmox VE: servers, apps, console, backups and updates in one self-hosted portal, *Only for me* or *Share with friends*.
- Proxmox clusters, servers and containers, console and remote desktop, file manager, IP addresses and racks.
- App Store with your own App Store Servers, self-service with limits, public access through Pangolin.
- Patch management for nodes, Linux and Windows VMs and containers, vulnerabilities from osv.dev; nothing is ever restarted automatically.
- Proxmox Backup Server, backups and snapshots; Tiks on the nodes for work inside containers.
- Pocket ID (OIDC) and two-factor sign-in, Orion as admin assistant, nine themes plus your own, English and German.
- System update from the portal with SHA-256 check, database backup and return to the last 5 versions.
