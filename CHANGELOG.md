# Changelog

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
