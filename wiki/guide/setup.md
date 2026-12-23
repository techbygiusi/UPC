# First setup

_What the setup assistant asks on the first start._

> **Applies to:** Administrators

On the first visit after the installation the setup assistant starts. It is in English and leads to a ready portal in a few steps. Afterwards you sign in with the administrator you created.

1. Usage: "Only for me" (just you) or "Share with friends" (several users). You can change it later, see "Usage mode".
2. Administrator: name, e-mail address and password of your account.
3. Proxmox: name of the cluster, address (e.g. https://pve.example:8006) and API token made of user, token ID and secret, for example root@pam!upc=<secret>. The portal checks the connection right away.
4. E-mail: SMTP server, port, sender and login. Invitations, password links and notices go out this way.
5. Finish: with "Only for me" the portal takes the existing containers and VMs from Proxmox straight into your user view.

> [!TIP]
> Create the API token in Proxmox under Datacenter › Permissions › API Tokens. Give the token rights for the areas the portal should manage. Self-service also needs the right to create new containers.
