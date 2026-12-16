# Troubleshooting and FAQ

## The portal does not start

```bash
cd /opt/upc
docker compose ps
docker compose logs --tail=100 backend
docker compose logs --tail=100 frontend
```

The frontend waits until the backend is healthy. A failed first build is mostly a network problem while downloading npm packages: run `docker compose up -d --build` again.

## The setup says the Proxmox test failed

- Use the address of a node with port, e.g. `https://192.168.1.10:8006`.
- The token has the form `user@realm!tokenid=secret`.
- With privilege separation ticked, the token has no rights unless you give them to the token itself.
- The UPC host must reach port 8006 of the node: `curl -k https://192.168.1.10:8006/api2/json/version`.

## The SMTP test failed

Port `587` needs STARTTLS, `465` needs SSL. Many providers need an app password instead of the normal password.

## Console or remote desktop stays black

The reverse proxy must pass WebSockets, see [HTTPS and reverse proxy](reverse-proxy.md). For VMs at another site use the [remote desktop gateway](../deploy/guacd-gateway/README.md).

## Every visitor has the same IP in the audit log

Set `TRUSTED_IP_HEADER` to match your setup (`none` without Cloudflare) and check `TRUST_PROXY_HOPS`, see [Configuration](configuration.md).

## Do I need the Tiks?

Only for work inside containers that UPC cannot reach over the network: App Store installations, tasks and scripts, SSH keys and the file manager. Everything through the Proxmox API works without them. See [Tiks](tiks.md).

## Is UPC an official Proxmox product?

No. UPC is an independent project and is not affiliated with or endorsed by Proxmox Server Solutions GmbH. Proxmox is a registered trademark of Proxmox Server Solutions GmbH.

## Where do I report a bug?

In the [issues](https://github.com/techbygiusi/UPC/issues) of the repository. Security problems: see [SECURITY.md](../SECURITY.md).
