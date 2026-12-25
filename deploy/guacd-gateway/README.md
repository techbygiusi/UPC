# Remote desktop gateway (guacd) for another site

Use this when the portal host cannot reach the VM network of a cluster
(e.g. the cluster is at another location). The gateway runs at the cluster's
site, connects to the VMs on port 3389 and the portal talks to it over TLS.

## 1. Start the gateway

On any Docker host at the cluster's site that can reach the VM network:

```bash
mkdir -p /opt/rdp-gateway && cd /opt/rdp-gateway
# copy docker-compose.yml from this folder here, then:
docker compose up -d
docker compose logs certgen | grep -i fingerprint
```

The last command prints the SHA-256 fingerprint of the generated certificate.

## 2. Allow only the portal host

guacd has no login of its own. Port 4822 must only be reachable from the
portal host's public IP (replace PORTAL_IP). Docker bypasses ufw, so use the
DOCKER-USER chain:

```bash
iptables -I DOCKER-USER -p tcp --dport 4822 ! -s PORTAL_IP -j DROP
apt install -y iptables-persistent && netfilter-persistent save
```

Forward port 4822 on the router of that site to the gateway host if needed.

## 3. Enter it in the portal

Admin → Self-service → choose the cluster → "Remote desktop gateway":
host (public name or IP of the site), port 4822, the fingerprint from step 1.
"Test connection" shows the fingerprint as well and can take it over.
Save.

The portal then detects RDP through the gateway (guacd probe) and opens
remote desktop through it. The same steps are shown as a guide in the portal
(Admin → Self-service → Remote desktop gateway → "Setup guide").

Alternative to the router forward: publish the gateway through Pangolin as a
raw TCP resource on port 4822 (target: gateway host, port 4822, through the
site of this cluster) and allow inbound TCP 4822 in the firewall of the
Pangolin server. Then enter the Pangolin domain as gateway host.

## 4. Update

The gateway does not update itself. Copy the current `docker-compose.yml` from this folder over the old one, then:

```bash
docker compose pull && docker compose up -d
```

The certificate stays in the folder `certs`, so the fingerprint in the portal does not change. To stay on an older guacd, put `GUACD_VERSION=<tag>` into a `.env` file next to the compose file.
