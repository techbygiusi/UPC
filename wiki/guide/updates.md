# Updates (patch management)

_Install pending updates of the Proxmox nodes and Linux VMs and restart them._

> **Applies to:** Administrators

Under "Updates" you see which packages on your Proxmox nodes and Linux VMs are out of date. The portal checks by itself every morning at 5:00 in its time zone (if it was not running then, as soon as it runs again); "Check all" or "Check" in a row starts the check right away.

![Key figures at the top, below the nodes and Linux VMs with their pending packages.](../../website/guide-shots/updates.jpg)

<sub>Key figures at the top, below the nodes and Linux VMs with their pending packages.</sub>

## Install

1. Open the row with the arrow in front and look at the packages (installed and new version).
2. Click "Install" and confirm with "Install now" in the dialog in the middle.
3. While it runs the row shows "Installing". Afterwards "Log of the last installation" shows the output.

"Install all" at the top right of each list (Proxmox nodes, Linux VMs, Windows VMs, LXC containers) installs all installable systems of the list one after another after a confirmation. Waiting systems show "Queued". An error on one system does not stop the others, it shows at its row. Nothing is ever restarted.

- Nodes: updates are installed through the Tik on the node (version 1.5.0 or later). If it is missing or older, the row says so.
- Linux VMs: checked and installed through the QEMU guest agent with apt or dnf. Windows VMs: through the guest agent with Windows Update (software updates only, no drivers); Windows never restarts automatically, there is a warning and a mail instead. In "Share with friends" the VMs belong to the users: there the page in the admin area is called "Node updates" and the administrator patches only the nodes.
- Backup Servers: when a connected Proxmox Backup Server runs as container or VM on a cluster, UPC recognises it by its address. It is then listed only under "Backup Servers" (with "runs as CT … on …") and is checked and installed through the container or VM, also in "Share with friends" as long as it belongs to no user. Otherwise the row shows the command for its shell.

If an earlier update in a Linux VM, a container or on a node was interrupted ("dpkg was interrupted"), UPC repairs that by itself before installing (dpkg --configure -a, the configuration is kept) and waits up to 10 minutes when apt is busy. Containers need the Tik 1.8.1 or later for this, nodes the Tik 1.9.1 or later, otherwise the row says so. In Linux VMs the installation runs in its own systemd unit, so an update of the guest agent no longer stops it halfway.

## Restart

If a system needs a restart after the update (for example a new kernel), "Restart required" and a "Restart" button appear. You confirm it in the dialog in the middle as well.

- Per cluster only one node restarts at a time. Until it is back, "Restart" stays locked for the other nodes.
- A node restarts only while all other nodes of the cluster are online.
- Servers on the node are unreachable during the restart unless you migrate them first.

If the nodes of a cluster should not appear here (for example because you maintain them yourself), switch off "Node updates" under Clusters › Edit. The nodes are then not checked, reported or patched, not even automatically. Servers on these nodes are not affected.

## Updates for users in "Share with friends"

In "Share with friends" users who have servers see the menu item "Updates". It lists only their own VMs (Linux, Windows) and containers with "Check", "Install" and, when "Restart required" shows, a "Restart" button. They do not see nodes, backup servers or security settings. "Install all" at the top right of each list installs all own servers they may update, one after another; nothing is ever restarted.

- Check and Install need the console right (owner, Full access, Resource manager, Console operator or servers assigned by the admin), Restart also needs the power right. Other roles can only view.
- Nothing runs by itself: user servers are not checked daily, not updated automatically and never restarted automatically.
- Install and Restart are written to the audit log. With PATCH_USER=0 in the .env the menu item disappears.

> [!TIP]
> For the nodes the API token needs Sys.Audit on /nodes to read and Sys.Modify to refresh the package lists. If something is missing, the row says so.
