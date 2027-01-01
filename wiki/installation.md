# Installation

UPC runs as three Docker containers (frontend, backend, guacd) on any Linux host with Docker. It does **not** run on the Proxmox node itself; use a small VM or LXC container, or any other machine that can reach the Proxmox API (port 8006).

## Requirements

| | Minimum | Recommended |
|---|---|---|
| CPU | 1 vCPU | 2 vCPU |
| RAM | 1 GB | 2 GB |
| Disk | 5 GB | 10 GB |
| OS | Any Linux with Docker Engine 24+ and Docker Compose v2 | Debian 12/13 or Ubuntu 24.04 |
| Proxmox VE | 8.x or 9.x, single node or cluster | |

The first build downloads Node and nginx images and the npm packages, so the host needs internet access.

## 1. Install Docker

On Debian or Ubuntu:

```bash
curl -fsSL https://get.docker.com | sh
```

## 2. Get UPC

Latest release (recommended):

```bash
mkdir -p /opt/upc && cd /opt/upc
TAG=$(curl -fsSLo /dev/null -w '%{url_effective}' https://github.com/techbygiusi/UPC/releases/latest | sed 's#.*/##')   # tag of the latest release
curl -fsSL https://github.com/techbygiusi/UPC/archive/refs/tags/$TAG.tar.gz | tar xz --strip-components=1
```

Or with git:

```bash
TAG=$(curl -fsSLo /dev/null -w '%{url_effective}' https://github.com/techbygiusi/UPC/releases/latest | sed 's#.*/##')   # tag of the latest release
git clone --branch "$TAG" https://github.com/techbygiusi/UPC.git /opt/upc
cd /opt/upc
```

## 3. Configure (optional)

All settings have working defaults. For a portal that is reachable under its own domain, copy the example file and set at least the address:

```bash
cp .env.example .env
nano .env
```

See [Configuration](configuration.md) for every option.

## 4. Start

```bash
docker compose up -d --build
```

The first build takes a few minutes. Check that everything is healthy:

```bash
docker compose ps
```

## 5. Open the setup

Open `http://<host>:3000` in the browser. On the first start UPC opens the setup assistant, see [First setup](first-setup.md).

> [!IMPORTANT]
> Port 3000 is plain HTTP. Before you use UPC over the internet, put it behind HTTPS, see [HTTPS and reverse proxy](reverse-proxy.md). With a reverse proxy on the same host set `PORTAL_BIND=127.0.0.1` so port 3000 is only reachable locally.

## Where the data lives

Everything UPC stores (database, generated keys, uploaded logos, console recordings) is in `backend/data/` next to `docker-compose.yml`. Back up this folder, see [Updating and backups](updating.md).
