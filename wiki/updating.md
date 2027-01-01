# Updating and backups

## From the portal (recommended)

UPC updates itself: *Admin › Portal settings › System update* shows the installed version and the latest release with its notes. **Update** downloads the release from GitHub, checks its SHA-256, saves the running version and a copy of the database, installs the new version and rebuilds the containers. If the new version does not start, UPC returns to the previous one by itself. The last 5 versions are kept, **Return to this version** goes back to one of them.

This is done by the small `updater` service in `docker-compose.yml`. It has access to the Docker socket and the install folder and only acts on a request file the portal writes. Saved versions and database copies are in `.upc-update/` of the install folder. Turn it off with `SYSTEM_UPDATES=0` in `.env` and `docker compose stop updater`.

## By hand

A new version is a new image built from the new source.

### Back up first

Everything UPC stores is in `backend/data/` (database, generated keys including `.encryption-key`, logos, recordings). Back it up before every update:

```bash
cd /opt/upc
docker compose stop backend
tar czf /root/upc-data-$(date +%F).tar.gz backend/data .env 2>/dev/null || tar czf /root/upc-data-$(date +%F).tar.gz backend/data
docker compose start backend
```

### Update

With git:

```bash
cd /opt/upc
git fetch --tags
TAG=$(curl -fsSLo /dev/null -w '%{url_effective}' https://github.com/techbygiusi/UPC/releases/latest | sed 's#.*/##')   # tag of the latest release
git checkout "$TAG"
docker compose up -d --build
```

With the release archive:

```bash
cd /opt/upc
TAG=$(curl -fsSLo /dev/null -w '%{url_effective}' https://github.com/techbygiusi/UPC/releases/latest | sed 's#.*/##')   # tag of the latest release
curl -fsSL https://github.com/techbygiusi/UPC/archive/refs/tags/$TAG.tar.gz | tar xz --strip-components=1
docker compose up -d --build
```

`backend/data/` and `.env` are not part of the archive and stay untouched. Database changes are applied automatically on start.

Afterwards remove old images:

```bash
docker image prune -f
```

### Go back

Restore the backup and check out the previous tag:

```bash
cd /opt/upc
docker compose down
rm -rf backend/data && tar xzf /root/upc-data-YYYY-MM-DD.tar.gz
git tag --sort=-v:refname | head -5   # the newest versions, newest first
git checkout "$(git tag --sort=-v:refname | sed -n 2p)"   # the one before the newest
docker compose up -d --build
```

## Tiks

Tiks on the Proxmox nodes have their own version. When a new UPC version brings a new Tik, *Admin › Clusters* shows "Update" for each node; see [Tiks](tiks.md).
