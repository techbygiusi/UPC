# Updating and backups

UPC has no built-in updater. A new version is a new image built from the new source.

## Back up first

Everything UPC stores is in `backend/data/` (database, generated keys including `.encryption-key`, logos, recordings). Back it up before every update:

```bash
cd /opt/upc
docker compose stop backend
tar czf /root/upc-data-$(date +%F).tar.gz backend/data .env 2>/dev/null || tar czf /root/upc-data-$(date +%F).tar.gz backend/data
docker compose start backend
```

## Update

With git:

```bash
cd /opt/upc
git fetch --tags
git checkout v1.0.1   # the new version
docker compose up -d --build
```

With the release archive:

```bash
cd /opt/upc
curl -fsSL https://github.com/techbygiusi/UPC/archive/refs/tags/v1.0.1.tar.gz | tar xz --strip-components=1
docker compose up -d --build
```

`backend/data/` and `.env` are not part of the archive and stay untouched. Database changes are applied automatically on start.

Afterwards remove old images:

```bash
docker image prune -f
```

## Go back

Restore the backup and check out the previous tag:

```bash
cd /opt/upc
docker compose down
rm -rf backend/data && tar xzf /root/upc-data-YYYY-MM-DD.tar.gz
git checkout v1.0.0
docker compose up -d --build
```

## Tiks

Tiks on the Proxmox nodes have their own version. When a new UPC version brings a new Tik, *Admin › Clusters* shows "Update" for each node; see [Tiks](tiks.md).
