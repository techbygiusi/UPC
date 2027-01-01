<p align="center">
  <img src="frontend/public/favicon.svg" width="88" alt="UPC logo">
</p>

<h1 align="center">UPC · Ultimate Private Cloud</h1>

<p align="center">
  <b>for Proxmox VE</b><br>
  Your own cloud on your own Proxmox. Servers, apps, console, backups and updates in one self-hosted portal, for you alone or shared with friends.
</p>

<p align="center">
  <a href="https://upc.techbygiusi.com/">Website</a> ·
  <a href="wiki/installation.md">Install</a> ·
  <a href="wiki/README.md">Wiki</a> ·
  <a href="wiki/guide/README.md">User guide</a> ·
  <a href="https://github.com/techbygiusi/UPC/releases">Releases</a>
</p>

![UPC dashboard](frontend/public/help/en/dark/classic/overview.jpg)

## A note from Giusi

UPC started with a simple idea: I wanted to build my dream tool for managing Proxmox, self-hosting services and sharing them with friends.

I am a system engineer, not a professional software developer, and I don't have a degree in software development. Most of UPC's code was written with the help of AI, especially Claude Opus 5.5 from Anthropic.

I want to be open about how this project is built. I understand why AI-assisted software is viewed critically, and I believe some of that criticism is justified. Building software this way also means contributing
to some of the wider challenges surrounding AI, and I don't want to pretend otherwise.

At the same time, I believe AI gives people the opportunity to bring ideas to life that they might otherwise never be able to build. Without it, UPC and many other beautiful projects simply wouldn't exist.
If you have experience with software development or security and discover a vulnerability or another serious issue, I would be grateful to hear about it. I am always happy to learn what went wrong and how to fix it.

### How UPC started

UPC is based on the application behind my own [hosting portal](https://hosting.techbygiusi.com/), where I share VMs, LXC
containers and apps with friends.

I wanted to give them the freedom to create their own servers for games, experiments and other projects without giving them full access to my Proxmox cluster. I couldn't find a solution that worked the way I imagined, so I started building one myself.

The project began in August 2026 and has grown into an all-in-one platform for managing and sharing services. I wanted others to be able to run it themselves, so I separated the self-hosted version from my own hosting portal and created UPC.

Along the way, I introduced two modes: **Only for me**, for managing your own infrastructure, and **Share with friends**, for providing services to other people.

UPC is a personal project driven by curiosity, learning and a love for self-hosting. I hope it helps others build and enjoy their own private cloud too.

## "Roadmap"

UPC is still growing, and there are a few things I want to improve:

- [x] **Themes**: Add more ways to personalize the look and feel of UPC.
- [ ] **Monitoring system**: Add better ways to monitor your infrastructure
      and services.
- [ ] **Navigation**: Make it easier and more intuitive to find your way
      around the portal.
- [ ] **Mobile experience**: Polish the mobile layout and make UPC more
      comfortable to use on phones and tablets.
- [ ] **Website**: Improve the UPC website and make it easier to learn
      about the project.
- [ ] **Unraid App Store**: Make UPC available through the Unraid
      Community Applications store.
- [ ] **Node backups**: Back up the system disk of your nodes to Proxmox
      Backup Server, restore single files or the whole system to a new
      disk. The beta with backups and single file restores is in UPC,
      restoring a whole system is still to come.
- [ ] **NetBird**: Add NetBird as an alternative to Pangolin for public
      access.
- [ ] **Tailscale**: Reach servers and apps through Tailscale: addresses
      in your tailnet with MagicDNS, Tailscale Serve, or public links with
      Funnel.

This roadmap will grow and change as the project develops. Ideas and
feedback are always welcome!

## Quick start

```bash
curl -fsSL https://get.docker.com | sh          # if Docker is not installed yet
mkdir -p /opt/upc && cd /opt/upc
TAG=$(curl -fsSLo /dev/null -w '%{url_effective}' https://github.com/techbygiusi/UPC/releases/latest | sed 's#.*/##')   # tag of the latest release
curl -fsSL https://github.com/techbygiusi/UPC/archive/refs/tags/$TAG.tar.gz | tar xz --strip-components=1
docker compose up -d --build
```

Open `http://<host>:3000` and follow the setup assistant. Put the portal behind HTTPS before you use it over the internet: [HTTPS and reverse proxy](wiki/reverse-proxy.md).

## Two ways to use it

<table width="100%">
  <tr>
    <th width="50%">Only for me</th>
    <th width="50%">Share with friends</th>
  </tr>
  <tr>
    <td>
      A clean cockpit for your own Proxmox. Cluster health, Ceph, updates and
      vulnerabilities on top, with everything related to users and sharing hidden.
    </td>
    <td>
      Invite friends and give them servers, containers, VMs and apps, with users,
      groups, self-service and access rights.
    </td>
  </tr>
</table>

You can switch between the two modes at any time without losing anything.

## Features

- **Servers**: containers and VMs, start/stop, console in the browser (terminal, VNC, RDP), file manager, cloning, resources.
- **Servers without a cluster**: add any server reachable over SSH for console, SSH login and basic information.
- **App Store**: ready-made apps as Docker Compose recipes, each in its own container, with a showcase, pictures, one-click and nightly updates.
- **Public Access**: publish HTTP, TCP and UDP services through [Pangolin](https://github.com/fosrl/pangolin) under your own domains.
- **Backups**: Proxmox Backup Server support, backup jobs, restore and protection, snapshots right in the server details, node backups of the Proxmox hosts (beta). Plus scheduled tasks, logs and an audit log.
- **Updates from the portal**: install new UPC releases and go back to one of the last 5 versions with one click.
- **Patch management** for nodes, containers and Linux VMs with vulnerability data from [OSV](https://osv.dev). Nothing is ever restarted automatically.
- **Cluster health** with Ceph, nodes and storage, an own overview with modules and a **start page** with all your apps, for you, your friends or as a public link.
- **Orion**, an assistant through Hermes Agent, OpenClaw or any OpenAI compatible model API, with explicit permissions.
- **Security**: two-factor, [Pocket ID](https://pocket-id.org) single sign-on, signed-in devices, strict CSP.
- **IP addresses and racks** for your homelab.

## Documentation

<table>
  <tr>
    <td>
      <img width="400" height="1" alt="">
      <br>
      <a href="wiki/installation.md">Installation</a>
    </td>
    <td>
      <img width="650" height="1" alt="">
      <br>
      Requirements, Docker Compose, first start
    </td>
  </tr>
  <tr>
    <td><a href="wiki/first-setup.md">First setup</a></td>
    <td>Setup assistant and Proxmox API token</td>
  </tr>
  <tr>
    <td><a href="wiki/configuration.md">Configuration</a></td>
    <td>All <code>.env</code> settings</td>
  </tr>
  <tr>
    <td><a href="wiki/reverse-proxy.md">HTTPS and reverse proxy</a></td>
    <td>Caddy, nginx, Cloudflare Tunnel, Pangolin</td>
  </tr>
  <tr>
    <td><a href="wiki/firewall.md">Firewall and usage modes</a></td>
    <td>Firewall rules per mode, and why</td>
  </tr>
  <tr>
    <td><a href="wiki/single-sign-on.md">Single sign-on and two-factor</a></td>
    <td>Pocket ID and MFA</td>
  </tr>
  <tr>
    <td><a href="wiki/updating.md">Updating and backups</a></td>
    <td>New versions, backup, restore</td>
  </tr>
  <tr>
    <td><a href="wiki/tiks.md">Tiks</a></td>
    <td>Node agents for remote clusters</td>
  </tr>
  <tr>
    <td><a href="wiki/guide/README.md">User guide</a></td>
    <td>Every chapter of the in-app help</td>
  </tr>
  <tr>
    <td><a href="wiki/troubleshooting.md">Troubleshooting</a></td>
    <td>Common problems and FAQ</td>
  </tr>
</table>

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
