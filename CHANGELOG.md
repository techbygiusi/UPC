# Changelog

## 1.0.26 (2026-12-24)

- **New:** *System update* understands release lines: when the version numbers start again at 1.0.0, it offers the new release as an update (`UPC_UPDATE_LINES=false` turns this off).
- **Fixed:** the console window has clean rounded corners in rounded themes.
- **Fixed:** the Windows symbol on the detail page of a Windows VM is visible again.

## 1.0.25 (2026-12-24)

- **Improved:** the main lines of the Blueprint grid (every fifth cell) clearly stand out from the fine lines; the custom theme background *Grid* uses the same contrast.

## 1.0.24 (2026-12-23)

- **Improved:** the Blueprint grid looks like drawing paper (fine lines every 24px, a main line every fifth); the custom theme background *Grid* follows the same layout.

## 1.0.23 (2026-12-23)

- **Fixed:** the background pattern of a theme (Blueprint grid, Newsprint paper, Studio noise, Phosphor scanlines, custom themes) covers the whole page, not only the top bar.
- **New:** a saved custom theme can be deleted in the theme editor.

## 1.0.22 (2026-12-23)

- **Improved:** the setup explains the Proxmox API token format (`root@pam!upc=<secret>`) and checks it before testing; the cluster editor shows the same format as placeholder and hint.
- **Fixed:** the button *Test connection* in the cluster editor stays inside the card on phones.

## 1.0.21 (2026-12-23)

- **Fixed:** choice tiles (for example *Only for me* / *Share with friends*) have clean rounded corners in rounded themes.

## 1.0.20 (2026-12-23)

- **Improved:** cleaner pages without needless divider lines under the top bar and in the server details.
- **New:** effect *Pulse*, used by Crimson instead of *Focus* (*Focus* stays available for your own theme).

## 1.0.19 (2026-12-23)

- **New:** app links are checked against the real Proxmox guest; a reused VMID no longer turns a foreign guest into an app. Warnings in the admin overview (*App links to check*); `UPC_APP_LINK_GUARD=false` turns it off.
- **Improved:** themes are built from tokens only; sign-in pages and mails follow the portal theme; one rule for button groups and one segment bar everywhere.
- **Fixed:** select lists and menus scroll again; with *Only for me* deleting your own machine no longer blocks its VMID.

## 1.0.18 (2026-12-23)

- **Improved:** rounded themes are round everywhere (cards, buttons, fields, menus, tabs, badges, switches); capitals only where the theme has them; success states use the theme's success colour.
- **Improved:** log output (task history, app logs, patch log, backup log) in a framed field with the theme's colours and font.
- **Improved:** the effect picker of your own theme uses tiles like bars and background; new effect *Focus*, used by Crimson instead of the typewriter.
- **Fixed:** no line above the button row at the end of dialogs and forms.

## 1.0.17 (2026-12-22)

- **Improved:** every theme has the same layout as Neon; rounded themes round all buttons, fields, menus, tabs, dialogs and switches; no capitals on small labels in themes without capitals; the top bar is opaque; glows and borders follow the theme accent.
- **Improved:** English theme names Neon, Clear, Northern Light, Crimson, Blueprint, Newsprint, Studio, Deep Sea, Phosphor.
- **Fixed:** terminal colours come from the theme and stay readable in light themes; the dashed border of the profile picture has clean corners.

## 1.0.16 (2026-12-22)

- **New:** themes. Nine fixed themes (Neon, Klar, Nordlicht, Crimson, Blaupause, Zeitung, Studio, Tiefsee, Phosphor) and your own with a live editor, import and export as `.upc-theme.json`. Each theme has its own effect; e-mails follow the theme. With *Share with friends* only the administrator sets the theme, for everyone.
- **Fixed:** with *Only for me* the *Files* button appears on servers and apps the administrator created in UPC; the server name in the file manager no longer covers *Files*.
- **Improved:** tags on Updates and Backups stay in one line; shelves in racks show neither a light nor boxes; *Ctrl K* in the search field is plain text.

## 1.0.15 (2026-12-22)

- **Improved:** quieter racks with narrow rails, pale outlines for the other side and small port lights on switches. Existing racks keep their layout.
- **Improved:** *Install* and *Return to this version* under *System update* ask in a centred dialog; no line above the rocket in the sidebar.
- **Improved:** new screenshots in the help and the wiki.
- **Fixed:** the action in the logs starts on the same left edge as the server name below it; the name of a rack placeholder is no longer cut.

## 1.0.14 (2026-12-22)

- **New:** a rocket at the bottom left of the menu opens the UPC website in a new tab. With *Glitch effects* off or reduced motion it is a normal link.
- **Improved:** racks look like the rack on the UPC website, with green as the only accent. Existing racks keep their layout.
- **Improved:** *Install* and *Restart* on the Updates page ask in a centred dialog.
- **Fixed:** the label of the pink button in dialogs is readable again; on phones and tablets the sidebar no longer shows behind the page.
- **Removed:** the feedback function of *Share with friends* (button, admin page, *Request an app* in the App Store). Stored reports stay in the database.

## 1.0.13 (2026-12-21)

- **New:** IP addresses of VMs in the console, the server details and Public Access, from the QEMU guest agent, cloud-init or the entry under *IP addresses*. With *Share with friends*, an address that only the guest agent reports is not used as a target for Public Access. Off: `VM_GUEST_IPS=0`.
- **New:** the file manager selects several entries with boxes and *Select all*, in the list and in the grid.
- **Fixed:** Linux VMs with a non English system were shown as *Up to date* although packages were pending.
- **Fixed:** containers no longer keep *The Tik of this node is offline* until the next daily check; they are checked again as soon as the Tik is back. Off: `PATCH_TIK_RECHECK=0`.
- **Fixed:** removing the last SSH key of a server also removes the SSH endpoint created with it. Off: `SSH_KEY_REMOVE_ENDPOINT=0`. Keys of Windows administrators are removed from the right file.
- **Improved:** *IP addresses* only lists entries with an IP and names the servers without one; one *1U Shelf* with the switch *Full depth* instead of a half and a full one (existing racks are converted); *Node updates* as page name in the admin area of *Share with friends*; fields with a fixed ending have one frame; only two background colours in the whole portal.

## 1.0.12 (2026-12-19)

- **Maintenance:** no changes to the portal; the version moves on together with the internal build.

## 1.0.11 (2026-12-18)

- **Fixed:** a Windows VM shows under *Windows VMs* before its first check; umlauts and other non ASCII characters in Windows update titles and logs are shown correctly.
- **New:** *IP addresses* takes over every server of the cluster automatically (also existing ones) as a linked entry; an entry written by hand with the same IP is linked instead of doubled, removed servers are not added again. Off: `IPAM_AUTO_ADD=0`.
- **New:** rack components *1U Shelf half* (front or rear) and *1U Shelf full* (full depth).
- **Improved:** the rack component editor has Remove, Move and Save at the bottom instead of an X at the top; IP addresses, Racks, Tasks and App Store no longer repeat the page title as card title.

## 1.0.10 (2026-12-18)

- **New:** Windows VMs on the Updates page, checked and updated through the QEMU guest agent with Windows Update (software updates only, no drivers; Windows Update or the WSUS of the VM). Card *Windows VMs* with KB, size and rating. Windows is never restarted automatically: a warning on the page and one mail to the administrators instead. Off: `PATCH_WINDOWS=0`; mail off: `PATCH_WINDOWS_MAIL=0`; time limit `PATCH_WINDOWS_TIMEOUT_MIN` (default 240).
- **New:** the Tik list and the node status show *Via domain* or *Via IP* with the address the Tik last reached UPC on.

## 1.0.9 (2026-12-17)

- **New:** own icon per server (36 icons or an own SVG, drawn in the theme colour) by clicking the logo in the server details.
- **New:** card *Agent missing* on the Updates page for VMs without a working QEMU guest agent and containers without a usable Tik.
- **Improved:** no box in a box in the settings; sidebar head and top bar stay fixed while scrolling; mobile admin cards and a compact tiles/list switch.

## 1.0.8 (2026-12-17)

- **Fixed:** fields next to a dropdown are equally high; the activity list shows a short state and the message only after a click; console bar controls have one height with centred info fields; the "…" menu is no longer cut off; the hidden console bar stays open while one of its menus is open.

## 1.0.7 (2026-12-17)

- **Fixed:** a node restarted from the Updates page no longer hangs on "Restarting" when UPC itself restarted in between. UPC stores the start of the restart, resumes the watch and clears the state as soon as the node is back; after 20 minutes without the node it says so.

## 1.0.6 (2026-12-17)

- **Fixed:** the knob of every switch sits exactly in the middle of its frame, in both states.

## 1.0.5 (2026-12-17)

- **Fixed:** the commands for reading the updates of a Proxmox Backup Server used `/system/updates`, which PBS refuses ("invalid acl path"). PBS checks `Sys.Audit` on `/`: the commands now set the role Audit on `/` with `--propagate false` for user and token (Backup Server form and the "No permission" row on the Updates page). See *Troubleshooting* in the wiki.

## 1.0.4 (2026-12-17)

- **Tiks follow a new domain:** *Clusters › Tiks › Portal address*; Tik 1.8.0 checks the new address, switches to it and writes it into its env file. Only https, never over the fallback. Off: `TIKS_URL_UPDATE=0`.
- Install agent: working QEMU guest agent commands (`sudo sh -c`, `systemctl start`), Alpine variant, Proxmox step first and a note for "A dependency job … failed".
- System update: the page reloads by itself after the update.

## 1.0.3 (2026-12-17)

- **Backup Server updates:** the Updates page lists pending updates of the connected Proxmox Backup Servers, with a copyable install command (token needs role Audit on `/`, see 1.0.5). Off: `PBS_UPDATES=0`.
- **Tik 1.7.1 with a fallback address:** when the portal URL is down, Tiks fall back to the IP of UPC (*Clusters › Tiks › Fallback address*, then **Update all**). Off: `TIKS_IP_FALLBACK=0`. See the wiki page *Tiks*.
- New backup job editor (When, What, Where, Keep; several weekdays; retention presets).
- PBS token commands follow user name and datastore; every command copies with one click.
- Segmented bar for datastores.

## 1.0.2 (2026-12-16)

- **Important: firewall rules depend on the usage mode.** "Only for me" creates no firewall rules any more, and *Settings › Network* is gone there. "Share with friends" isolates every server UPC created (internet yes; LAN, Proxmox hosts and other users' servers no). Switching the mode asks for confirmation and adds or removes the rules in the background. Installations already on "Only for me" remove the rules UPC created once after the update. Only rules with the comment `UPC:` are touched; the datacenter firewall never. Way back: `PERSONAL_FIREWALL=1`. See the wiki page *Firewall and usage modes*.
- **System update from the portal:** *Portal settings › System update* installs new GitHub releases, keeps the last 5 versions with a database copy and goes back automatically if a new version does not start. New service `updater` in `docker-compose.yml`. Off: `SYSTEM_UPDATES=0`.
- **Container updates:** the Updates page lists containers (LXC) too, checked and installed through Tik 1.7.0. Off: `LXC_PATCH=0`, per node `TIKS_ALLOW_LXC_PATCH=0`.
- "Install agent" for VMs whose QEMU guest agent does not answer, with the commands.
- Tiks no longer need Self-service; the Tiks section is shown for every cluster.
- Windows VMs are recognised by their OS type, also when stopped.
- Proxmox Backup Server form shows how to create the token.
- Dashboard: Ceph and Nodes start at the same height; storages ordered by node, shared ones last.
- Only page and card background, no third background colour.

## 1.0.1 (2026-12-16)

- **Tiks everywhere:** files, service, API path and settings of the node agent are now called Tiks (agent and helper 1.6.0). Nodes installed with 1.0.0 keep working; click **Update** in the Tiks section of the cluster to move them to 1.6.0.
- **App Store Servers:** load apps from shared app catalogs next to your own apps (Admin › App Store). `APP_STORE_SOURCES=0` turns it off.
- Snapshots on the server and app details have a proper "Create snapshot" button.
- Switches sit exactly on the centre line of the buttons next to them.
- "Only for me": no role under the name in the account menu, no "Request an app", cleaner verified mark, node rows use the full height.
- Docs: Tiks page rewritten, docs split by usage mode on the website.

## 1.0.0 (2026-12-16)

First public release of **UPC · Ultimate Private Cloud for Proxmox VE**.

- Two usage modes: **Only for me** (single user cockpit) and **Share with friends** (users, groups, sharing, self-service).
- Setup assistant: usage mode, administrator, Proxmox API token, SMTP.
- Servers: containers and VMs with start/stop, console in the browser (terminal, noVNC, RDP), file manager, cloning and resources.
- Backup center: Proxmox Backup Server connections, backup jobs of the cluster, restore, protect and delete backups, compact row actions.
- Snapshots (create, roll back, delete) right on the server and app details in "Only for me".
- App Store: Docker Compose apps installed into their own container, with automatic updates.
- Public Access through Pangolin: HTTP, TCP and UDP publications under your own domains.
- Patch management for Proxmox nodes and Linux VMs with a daily check, vulnerability data from OSV and optional automatic security updates (never an automatic restart).
- Cluster health with Ceph, nodes and storage; own overview with modules; Custom Dashboard for status screens.
- Orion assistant via Hermes Agent, OpenClaw or any OpenAI compatible model API.
- IP address management and racks.
- Pocket ID (OIDC) single sign-on, two-factor authentication, signed-in devices, audit log.
- Tiks: outbound node agents for clusters UPC cannot reach directly.
- Neon design, English and German.
