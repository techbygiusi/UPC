<p align="center">
  <img src="frontend/public/favicon.svg" width="88" alt="UPC logo">
</p>

<h1 align="center">UPC · Ultimate Private Cloud</h1>
<p align="center"><b>for Proxmox VE</b><br>Your own cloud on your own Proxmox. Servers, apps, console, backups and updates in one self-hosted portal, for you alone or shared with friends.</p>

<p align="center">
  <a href="https://upc.techbygiusi.com/">Website</a> ·
  <a href="wiki/installation.md">Install</a> ·
  <a href="wiki/README.md">Wiki</a> ·
  <a href="wiki/guide/README.md">User guide</a> ·
  <a href="https://github.com/techbygiusi/UPC/releases">Releases</a>
</p>

![UPC dashboard](frontend/public/help/en/dark/classic/overview.jpg)

## Quick start

```bash
curl -fsSL https://get.docker.com | sh          # if Docker is not installed yet
mkdir -p /opt/upc && cd /opt/upc
curl -fsSL https://github.com/techbygiusi/UPC/archive/refs/tags/v1.0.2.tar.gz | tar xz --strip-components=1
docker compose up -d --build
```

Open `http://<host>:3000` and follow the setup assistant. Put the portal behind HTTPS before you use it over the internet: [HTTPS and reverse proxy](wiki/reverse-proxy.md).

## Two ways to use it

| Only for me | Share with friends |
|---|---|
| A clean cockpit for your own Proxmox. Cluster health, Ceph, updates and vulnerabilities on top, everything about users and sharing hidden. | Invite friends and give them servers, containers, VMs and apps, with users, groups, self-service and access rights. |

You can switch any time, nothing is lost.

## Features

- **Servers**: containers and VMs, start/stop, console in the browser (terminal, VNC, RDP), file manager, cloning, resources.
- **App Store**: ready-made apps as Docker Compose recipes, each in its own container, with one-click and nightly updates.
- **Public Access**: publish HTTP, TCP and UDP services through [Pangolin](https://github.com/fosrl/pangolin) under your own domains.
- **Backups**: Proxmox Backup Server support, backup jobs, restore and protection, snapshots right in the server details. Plus scheduled tasks, logs and an audit log.
- **Updates from the portal**: install new UPC releases and go back to one of the last 5 versions with one click.
- **Patch management** for nodes, containers and Linux VMs with vulnerability data from [OSV](https://osv.dev). Nothing is ever restarted automatically.
- **Cluster health** with Ceph, nodes and storage, an own overview with modules and a **Custom Dashboard** for status screens.
- **Orion**, an assistant through Hermes Agent, OpenClaw or any OpenAI compatible model API, with explicit permissions.
- **Security**: two-factor, [Pocket ID](https://pocket-id.org) single sign-on, signed-in devices, strict CSP.
- **IP addresses and racks** for your homelab.

## Documentation

| | |
|---|---|
| [Installation](wiki/installation.md) | Requirements, Docker Compose, first start |
| [First setup](wiki/first-setup.md) | Setup assistant and Proxmox API token |
| [Configuration](wiki/configuration.md) | All `.env` settings |
| [HTTPS and reverse proxy](wiki/reverse-proxy.md) | Caddy, nginx, Cloudflare Tunnel, Pangolin |
| [Firewall and usage modes](wiki/firewall.md) | Firewall rules per mode, and why |
| [Single sign-on and two-factor](wiki/single-sign-on.md) | Pocket ID and MFA |
| [Updating and backups](wiki/updating.md) | New versions, backup, restore |
| [Tiks](wiki/tiks.md) | Node agents for remote clusters |
| [User guide](wiki/guide/README.md) | Every chapter of the in-app help |
| [Troubleshooting](wiki/troubleshooting.md) | Common problems and FAQ |

## Architecture

React frontend (Vite, served by nginx), Node.js/Express backend with SQLite (`node:sqlite`), Apache Guacamole `guacd` for remote desktop. UPC talks to Proxmox only through its API with an API token. Optional: Pangolin for public access, Pocket ID for sign-in, Tiks on the nodes for work inside containers.

## Development

```bash
cd backend && npm install && npm run dev                                   # API on :3001
cd frontend && npm install && REACT_APP_API_URL=http://localhost:3001/api npx vite   # UI on :3000
```

The website in `website/` is built from the wiki: `cd website && npm install && npm run build`.

## License and trademarks

UPC is licensed under the [GNU Affero General Public License v3.0](LICENSE).

UPC is an independent project and is not affiliated with or endorsed by Proxmox Server Solutions GmbH. Proxmox is a registered trademark of Proxmox Server Solutions GmbH. Fonts: Chakra Petch, IBM Plex Sans and JetBrains Mono under the SIL Open Font License (see `frontend/src/assets/fonts`).
