# Create a new server

_A container from a template or a VM from an ISO image._

Create new servers with "Create container" on the dashboard or in the server list. A dialog opens.

![The dialog for a new container.](../../frontend/public/help/en/dark/classic/server-create.jpg)

<sub>The dialog for a new container.</sub>

## Container or virtual machine

- Container: ready to use from a template, available within minutes.
- Virtual machine: boots from an ISO image and you install the operating system yourself in the console. The tab only appears if the cluster allows VMs.

## The fields

- Cluster: where the server should run. The limits for CPU, RAM and disk depend on the cluster.
- Hostname: name of the server, only lowercase letters, numbers and hyphens.
- Template (container) or ISO image (VM): the operating system.
- CPU cores, RAM and disk: the size, set with the sliders. Later you can only increase it.
- Root password (container): at least 8 characters.

1. Click "Create container".
2. Choose the cluster and select Container or Virtual machine.
3. Enter the hostname and choose the template.
4. Set the size with the sliders and choose the root password.
5. Click "Create container" at the bottom right. The progress shows on the page, you can keep working meanwhile.

## Placement, network and options (Only for me)

- Placement: choose the node yourself or "Automatic", and pick the CT ID (empty = next free ID). The dialog reports an ID in use right away.
- Network: Portal pool (next free address of the cluster), Static IP with subnet mask and gateway, or DHCP. Plus the bridge of the node, VLAN ID, MTU, DNS servers and search domain. A static IP is checked against known servers and by ping.
- Container options: Nesting, keyctl, FUSE and Start on boot. Proxmox allows keyctl and FUSE only for root@pam; without that right UPC leaves them out with a note in the log.
- If a template is only on some nodes, UPC uses only those nodes and names the reason when there is no room there.
- VMID range and IP pool are optional (Admin › Clusters › Containers). Without a range UPC takes the next free ID from 100, without a pool "Portal pool" is missing and Static IP is preselected. Apps from the App Store still need an IP pool.

> [!TIP]
> Install the QEMU Guest Agent in VMs afterwards (Windows: VirtIO Guest Tools). It is needed for tasks, file upload and the storage display.
