# Servers without a cluster

_Other servers over SSH: console, SSH login and basic information._

Servers that belong to no Proxmox cluster can join the portal too, as long as they are reachable over SSH. They show the pill "External" in the server list.

![A server without a cluster: basic information, console and SSH login.](../../frontend/public/help/en/dark/classic/external-servers.jpg)

<sub>A server without a cluster: basic information, console and SSH login.</sub>

1. Under Servers click "Add server" and choose "No cluster (server over SSH)" as the cluster.
2. Enter name, address (IP or host name), SSH port, user and password. Website and admin page are optional.
3. Click "Add". The portal checks right away whether the server answers.

## What works and what does not

- Console over SSH, the stored SSH login and basic information: operating system, uptime, load, RAM and disk /. The portal reads them every 5 minutes, "Refresh" does it at once.
- No updates, no file manager, no backups and no start/stop, because Proxmox is missing for that.
- The password is stored encrypted in the portal and never reaches the browser. On the server the portal only runs one fixed, read-only command for the information.

With "Share with friends" the administrator adds such servers under Administration › Servers and gives them to a user or a group. A user can store an own SSH login there, which then counts before the one of the administrator.

> [!TIP]
> Under Details › Settings you change name, website and admin page. "Remove from the portal" only deletes the entry in the portal, the server itself stays untouched.
