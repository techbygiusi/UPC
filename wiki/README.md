# UPC Wiki

Documentation for **UPC · Ultimate Private Cloud for Proxmox VE**.

## Run UPC

- [Installation](installation.md): requirements, install with Docker Compose, first start.
- [First setup](first-setup.md): the setup assistant (usage mode, administrator, Proxmox, e-mail).
- [Configuration](configuration.md): all settings in `.env`.
- [HTTPS and reverse proxy](reverse-proxy.md): Caddy, nginx, Cloudflare Tunnel, Pangolin.
- [Firewall and usage modes](firewall.md): what each mode does with firewall rules, and why.
- [Single sign-on and two-factor](single-sign-on.md): Pocket ID (OIDC) and MFA.
- [Updating and backups](updating.md): new versions, backup and restore.
- [Tiks: node agents](tiks.md): when you need them and how to install them on your Proxmox nodes.
- [Themes](themes.md): the nine themes, who picks the theme, the theme editor, export and import of theme files.
- [Templates](templates.md): install CT templates and ISO images on every node, copy them to nodes that miss them, clean up unused files.
- [Remote desktop gateway](../deploy/guacd-gateway/README.md): RDP for clusters at another site.
- [Troubleshooting and FAQ](troubleshooting.md)

## Use UPC

- [User guide](guide/README.md): every chapter of the in-app help, with screenshots.

## Project

- [Changelog](../CHANGELOG.md)
- [Security policy](../SECURITY.md)
- [License (AGPL-3.0)](../LICENSE)
