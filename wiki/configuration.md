# Configuration

UPC is configured with environment variables. Put them in a file `.env` next to `docker-compose.yml` (start from [`.env.example`](../.env.example)) and apply them with:

```bash
docker compose up -d
```

Everything else (Proxmox clusters, SMTP, users, App Store, Pangolin, Pocket ID, Orion) is set up in the portal itself under *Admin › Settings* and *Integrations*.

## Address and network

| Variable | Default | Meaning |
|---|---|---|
| `FRONTEND_URL` | empty | Address of the portal, e.g. `https://upc.example.com`. Empty = learned from the first administrator sign-in. Used for links in mails. |
| `FRONTEND_ORIGIN` | empty | Allowed browser origins for the API, comma separated. Empty = only the portal's own address. |
| `PORTAL_BIND` | `0.0.0.0` | Interface for port 3000. `127.0.0.1` when a reverse proxy or tunnel runs on the same host. |
| `TRUSTED_IP_HEADER` | `cf-connecting-ip` | Header with the visitor address. `none` if UPC is not behind Cloudflare, `x-real-ip` for proxies that set it. |
| `TRUST_PROXY_HOPS` | `1` | Number of proxies in front of the backend whose `X-Forwarded-For` is trusted. |
| `WS_ORIGIN_CHECK` | `on` | `off` accepts console WebSockets from every origin (only if a proxy rewrites the host name). |
| `PORTAL_CSP` | `enforce` | Content-Security-Policy of the app: `enforce`, `report` or `off`. |
| `API_CSP` | `on` | `off` removes the policy from API responses. |

## Security and sessions

| Variable | Default | Meaning |
|---|---|---|
| `JWT_SECRET` | generated | Signing key for sessions. Generated and stored in `backend/data` when empty. |
| `ENCRYPTION_KEY` | generated | Key for stored credentials (`backend/data/.encryption-key`). **Back it up**, without it stored secrets cannot be read. |
| `ADMIN_MODE` | `1` | `0` removes the admin mode for users. |
| `ADMIN_MODE_REQUIRE_STRONG` | `1` | `0` allows the admin mode after a password-only sign-in (not recommended). |
| `ONBOARDING` | `1` | `0`: no setup tour after sign-in for anybody. |
| `HOST_STATUS` | `1` | `0`: no status tiles (services, CPU and RAM, free storage of the UPC server) at the top of *Portal settings*. If UPC runs in an LXC, these values come from the container in Proxmox, not from the node. |
| `HOST_STATUS_FRONTEND_URL` | `http://frontend/` | Address the backend checks the web interface on for the *Services* tile. |
| `EXTERNAL_SERVERS` | `1` | `0`: no servers without a cluster (SSH only); stored ones stay in the database. |
| `NODE_BACKUPS` | `1` | `0`: no node backups (beta): no menu item or tab, no API, no nightly run. Backups on the Backup Server and the settings stay. |
| `PRESENCE` | `1` | `0`: administrators no longer see who is active right now ("Share with friends"). Nothing is stored either way. |
| `HOME_BOARD` | `1` | `0`: the tile dashboard instead of the start page at `/board`; the settings of the start page stay. |
| `APP_STORE_SHOWCASE` | `1` | `0`: the App Store as a plain grid without showcase and detail pages. |
| `APP_STORE_PICTURES` | `1` | `0`: no pictures of the apps in the catalog; stored pictures stay. |
| `PROXMOX_TLS_VERIFY` | `false` | `true` checks the certificate of the Proxmox API. |

## Features

| Variable | Default | Meaning |
|---|---|---|
| `SYSTEM_UPDATES` | `1` | `0` hides *Portal settings › System update* (no check against GitHub, no update or rollback from the portal). |
| `UPC_UPDATE_LINES` | `true` | `false` compares plain version numbers only. With `true` releases are ordered by their release line (marked in the release notes) first, then by version. |
| `UPC_UPDATE_REPO` | `techbygiusi/UPC` | Repository whose releases are offered. Also set for the `updater` service. |
| `UPC_UPDATE_KEEP` | `5` | How many earlier versions the updater keeps for a rollback. |
| `PERSONAL_FIREWALL` | `0` | `1` keeps creating firewall rules in "Only for me", see [Firewall and usage modes](firewall.md). |
| `LXC_PATCH` | `1` | `0` hides containers (LXC) on the Updates page. |
| `PATCH_TIK_RECHECK` | `1` | `0`: containers whose Tik was offline during the update check are not checked again until the next daily check. |
| `PBS_UPDATES` | `1` | `0` hides the section *Backup Servers* on the Updates page. |
| `TIKS_IP_FALLBACK` | `1` | `0`: Tiks get no fallback address and forget a stored one, see [Tiks](tiks.md). |
| `TIKS_URL_UPDATE` | `1` | `0`: Tiks get no new portal address after a change of the domain, see [Tiks](tiks.md). |
| `PATCH_WINDOWS` | `1` | `0` hides Windows VMs on the Updates page (no check and no installation through Windows Update). |
| `PATCH_WINDOWS_BY_OSTYPE` | `1` | `0`: Windows VMs are only recognised through the guest agent. |
| `PATCH_WINDOWS_MAIL` | `1` | `0`: no mail when a Windows VM needs a restart after updates. The warning on the Updates page stays; Windows is never restarted automatically. |
| `PATCH_WINDOWS_TIMEOUT_MIN` | `240` | How long one Windows Update installation may run, in minutes (at least 30). |
| `TIKS_NEED_SELF_SERVICE` | `0` | `1`: Tiks only on clusters with Self-service. |
| `PATCH_MANAGEMENT` | `1` | `0` turns off the daily update check of nodes and Linux VMs. |
| `PATCH_CHECK_TIME` | `05:00` | Time of the daily update check (HH:MM). |
| `PORTAL_TIMEZONE` | `Europe/Berlin` | Time zone for schedules. |
| `VULN_CHECK` | `1` | `0` stops the comparison with [OSV](https://osv.dev) (only package names and versions are sent). |
| `PATCH_AUTO_INSTALL` | `1` | `0` locks "Install security updates automatically". Nothing is ever restarted automatically. |
| `PATCH_INSTALL_ALL` | `1` | `0` removes "Install all" from the lists of the Updates page, for the administrator and for users; each system is installed on its own. |
| `PATCH_USER` | `1` | `0` hides the menu item "Updates" for users in "Share with friends" (they can then no longer check or install the updates of their own servers). Nothing runs in a user's server by itself either way. |
| `PATCH_APT_REPAIR` | `1` | `0`: updates in VMs and update tasks no longer repair an interrupted dpkg run themselves (`dpkg --configure -a`). Containers repair it in the Tik; to avoid that, leave the Tik on 1.8.0. |
| `PATCH_VM_DETACH` | `1` | `0`: updates in Linux VMs run directly under the QEMU guest agent again instead of their own systemd unit (`upc-patch-<id>`). An update of `qemu-guest-agent` can then stop apt halfway. |
| `SEARCH_ACTIONS` | `1` | `0`: no actions (start, restart, snapshot, new container …) in the search (Ctrl K) for anybody, and no switch for them in the settings. |
| `DASHBOARD_AVAILABILITY` | `1` | `0`: the monitoring no longer records the hourly availability of clusters, nodes and Pangolin; the tile "Availability 24 h" stays empty. |
| `CLUSTER_HEALTH` | `1` | `0` hides the cluster health on the overview of "Only for me". |
| `IPAM` | `1` | `0` removes the IP addresses page. |
| `IP_NETWORKS` | `1` | `0`: *IP addresses* shows one list without networks; UPC no longer reads subnet, gateway, bridge and VLAN from Proxmox. |
| `IPAM_AUTO_ADD` | `1` | `0`: opening *IP addresses* no longer adds the servers of the cluster automatically. Removed entries are never added again. |
| `IPAM_AUTO_REMOVE` | `1` | `0`: entries of machines whose creation failed or was cancelled, or which were deleted, stay in *IP addresses* (as *Failed* / *Machine removed*) instead of leaving the list by themselves. |
| `LXC_CUSTOM_NETWORK` | `1` | `0`: "Create new container" no longer offers node, CT ID, network (static IP, DHCP, VLAN, DNS) and container options in "Only for me"; containers get the next address from the portal pool. |
| `VM_GUEST_IPS` | `1` | `0`: UPC does not ask the QEMU guest agent for the IP addresses of VMs. Cloud-init and the entry under *IP addresses* still count. |
| `RACKS` | `1` | `0` removes the Racks page. |
| `BACKUP_CENTER` | `1` | `0` brings back the simple backups page (no Proxmox Backup Server, no backup jobs, no restore from the portal) and hides the Snapshots section in the details. |
| `PBS_TLS_VERIFY` | `0` | `1`: the Proxmox Backup Server needs a trusted certificate. Otherwise the pinned fingerprint is checked. |
| `PBS_GUEST_LINK` | `1` | `0`: a Backup Server that runs as a container or VM on a connected cluster is no longer linked to that guest. The guest shows again under VMs or containers on the *Updates* page, and the Backup Server row offers only the shell command. |
| `BACKUP_CLUSTER_PROBE` | `1` | `0`: with several clusters, the backup pages no longer ask each cluster for backup jobs to preselect one that is set up; the first cluster in alphabetical order is preselected. |
| `APP_STORE_SOURCES` | `1` | `0` turns off App Store Servers (shared app catalogs). Apps already loaded stay. |
| `APP_STORE_SOURCES_SYNC_HOURS` | `6` | Hours between two automatic loads from the App Store Servers (1 to 168). |
| `CLONE_SERVERS` | `1` | `0` hides "Clone" for containers. |
| `TASK_BACKUPS` | `0` | `1` allows backups as tasks (normally under Backups). |
| `CUSTOM_DASHBOARD_OPEN` | `false` | `true` serves the Custom Dashboard data without sign-in (old kiosk URL). |
| `PERSONAL_AUTO_IMPORT` | `1` | `0`: with "Only for me" new Proxmox guests are not added automatically. |
| `HIDE_TIK_FEATURES` | `1` | `0` always shows features that need a Tik, even without one online. |
| `ORION_MAX_STEPS` | `12` | Tool calls per answer when Orion uses a model API directly (1 to 40). |
| `ASSISTANT_NAME` | `1` | `0`: the pages always say "Orion", even when *Admin › Orion › Name* holds an own name (the chat keeps using the own name). |
| `OIDC_PROVIDER_ICON` | `1` | `0` shows a key symbol instead of the icon of the Pocket ID instance. |
| `UPC_APP_LINK_GUARD` | `true` | `false` stops checking app installations against the real Proxmox guests (no warnings, relink as before). See [Troubleshooting](troubleshooting.md#an-app-shows-a-server-that-is-not-an-app). |
| `UPC_THEME_DEFAULT_ONLY` | `false` | `true`: with "Share with friends" one theme applies to everyone; users cannot pick their own. |
| `UPC_THEMES_LEGACY_CSS` | `false` | `true` builds the themes from the older theme style sheet instead of the theme tokens. Neon looks the same either way. |

## File manager and console

| Variable | Default | Meaning |
|---|---|---|
| `FILE_MANAGER_SERVERS` | `1` | `0`: file manager only for App Store installations. |
| `FILE_MANAGER_MAX_UPLOAD_MB` | `2048` | Largest upload. |
| `FILE_MANAGER_MAX_DOWNLOAD_MB` | `4096` | Largest download. |
| `FILE_MANAGER_SFTP` | `1` | `0`: no SFTP fallback for VMs without QEMU guest agent. |
| `FILE_MANAGER_STREAMING` | `1` | `0`: no previews (PDF, Markdown, SVG, audio, video) and no streamed downloads; downloads go through a temporary file on the portal (max 200 MB). |
| `GUACD_VERSION` | `1.6.0` | Image tag of the remote desktop proxy. |
| `UPDATER_ALPINE` | `3.24` | Alpine release the updater image is built on. |

The file manager opens text files in the editor and shows Markdown, SVG, PDF, audio and video directly in the panel (previews up to 25 MB). Everything else is downloaded.

## Self-service and Public Access

| Variable | Default | Meaning |
|---|---|---|
| `SSH_KEY_REMOVE_ENDPOINT` | `1` | `0`: the SSH endpoint in Public Access stays when the last SSH key is removed from a server. |
| `SELF_SERVICE_DNS_SERVERS` | `1.1.1.1 1.0.0.1` | DNS servers for self-service containers. |
| `SELF_SERVICE_BLOCKED_NETWORKS` | empty | Networks self-service containers must not use (CIDR, space separated). |
| `RAW_PORT_POOL` | `1-65535` | Public TCP/UDP ports a cluster policy may allow. |
| `RAW_PORT_RESERVED_TCP` | `80,443` | TCP ports that are never published. |
| `RAW_PORT_RESERVED_UDP` | `51820,21820` | UDP ports that are never published. |

## Monitoring and mail

| Variable | Default | Meaning |
|---|---|---|
| `MONITOR_INTERVAL_SECONDS` | `60` | How often servers are checked. |
| `MONITOR_DEBOUNCE_CHECKS` | `2` | Failed checks before an outage mail. |
| `BRAND_NAME` | `UPC` | Name in mail subjects and texts. |

`docker-compose.yml` lists a few more switches with a comment each; they exist for compatibility and normally stay as they are.
