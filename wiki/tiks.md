# Tiks: node agents

> [!TIP]
> The easiest way is the tutorial in UPC: **Admin › Clusters**, edit the cluster, section **Tiks**. It creates a node key and a ready-to-copy command with your portal address and the current checksums. Replace `https://upc.example.com` below with the address of your own portal.


Tiks are needed for work on the nodes and **inside** containers that the Proxmox API cannot do (node and container updates, App Store installations, tasks and scripts, SSH keys, file manager), for example a cluster at another site or behind NAT. Everything that goes through the Proxmox API (create, start, stop, delete, console, backups, statistics) works without Tiks.
**No connection to Proxmox node SSH or guest SSH is required from UPC.** Install the bundled outbound connector **on every node** of the cluster; Self-service does not need to be on. A connector needs only outbound HTTPS access to UPC URL. It identifies its cluster and its actual Proxmox node name, then receives confirmed work for an owned container on that node. UPC checks the logged-in user and the live Proxmox VMID/node through its existing API connection. On the node, the bundled helper checks the live `client-lxc` tag before running `pct exec` inside that LXC. The browser's existing console and its login mode are never used or changed.

Installation for each relevant node (example: `haley`):

1. On the Proxmox host, fetch the **two public scripts** over HTTPS from UPC and check their release hashes before installing them:

   ```bash
   curl -fLsS --proto '=https' --proto-redir '=https' --tlsv1.2 -o /root/tiks-pct-exec.py https://upc.example.com/api/tiks-connector/download/tiks-pct-exec.py
   curl -fLsS --proto '=https' --proto-redir '=https' --tlsv1.2 -o /root/tiks-node-connector.py https://upc.example.com/api/tiks-connector/download/tiks-node-connector.py
   echo '90a1dd8174e29351383f037a4f87c5436b3cb2eb3e6aaa44aa05e6063fd5dc0d  /root/tiks-pct-exec.py' | sha256sum -c -
   echo '198aef457d473917018f20baf22bf2bb1d5a71e7517eaeab3870e9b0963eb538  /root/tiks-node-connector.py' | sha256sum -c -
   install -o root -g root -m 0755 /root/tiks-pct-exec.py /usr/local/sbin/portal-tiks-exec
   install -o root -g root -m 0755 /root/tiks-node-connector.py /usr/local/sbin/portal-tiks-connector
   ```

   Both checksums must report `OK`; do not install if either fails. These run on the **Proxmox host**, not inside a guest. The public scripts do not contain user, connector, or Hermes API keys. Python 3 and `pct` must be available on the Proxmox host.

2. In **Admin › Clusters › edit this cluster › Tiks**, choose the node from the Proxmox dropdown, then click **Create node key**. The key is shown once. The interactive tutorial inserts it into a private, copyable command for this node. If you refresh or leave the page before using the command, the key cannot be fetched again; rotate it only if it was lost and the connector has not already been set up. When rotated, update the connector's key on that node; pending requests are cancelled. Repeat for each node. Never place this key in a chat, a release ZIP or a user's service credentials.

3. On the node, use the copied tutorial command to create `/etc/portal-tiks-connector.env` with mode `0600`, owned by root. The generated command already contains the real cluster ID, node name, and fresh key. The equivalent manual configuration is:

   ```ini
   PORTAL_URL=https://upc.example.com
   TIKS_CLUSTER_ID=2
   TIKS_NODE_NAME=haley
   TIKS_CONNECTOR_TOKEN=PASTE_THE_KEY_GENERATED_FOR_THIS_EXACT_NODE
   ```

   Replace cluster ID `2` with the numeric ID displayed by UPC and replace `haley` with the node's **actual local hostname**. The connector verifies the local hostname and HTTPS certificate. For new sites, use the same public HTTPS Portal URL; there is no fixed site IP or VPN/SSH dependency. Allow outbound HTTPS from the node to UPC if its firewall blocks it.

4. Create `/etc/systemd/system/portal-tiks-connector.service` on the node:

   ```ini
   [Unit]
   Description=Tiks
   After=network-online.target
   Wants=network-online.target

   [Service]
   Type=simple
   User=root
   EnvironmentFile=/etc/portal-tiks-connector.env
   ExecStart=/usr/local/sbin/portal-tiks-connector
   Restart=always
   RestartSec=10

   [Install]
   WantedBy=multi-user.target
   ```

   ```bash
   systemctl daemon-reload
   systemctl enable --now portal-tiks-connector
   systemctl status portal-tiks-connector --no-pager
   ```

5. Return to UPC's cluster editor. The selected node should show **Connected** after its first successful poll. For problems check `journalctl -u portal-tiks-connector -n 50 --no-pager` on that node. Then allow the user's **Container commands** permission and ask Orion to inspect a running Self-service container before attempting installation or Public Access.

**Connected only confirms polling and authentication.** To test actual execution on a running, self-service container on this node, run the same installed helper that the connector calls. Substitute its local VMID; `id` is read-only:

```bash
TIKS_TEST_VMID=107
SSH_ORIGINAL_COMMAND="run ${TIKS_TEST_VMID} $(printf 'id' | base64 -w0)" /usr/local/sbin/portal-tiks-exec
```

An `exitCode` of `0` confirms the node can execute inside that guest. Otherwise, the JSON `stderr` identifies whether the container is stopped, lacks the `client-lxc` tag, or the helper failed. If this check succeeds but an installation exits with code `1`, inspect the installation command's stderr and the application's logs inside the guest; the connector itself is working. UPC chat shows the connector node and a short, redacted error when available.

**Each node is registered separately.** When a new node is added, or Self-service containers can migrate to another node, install and register the connector there too. Guest commands still require the user's Portal permission and a clickable confirmation; a read-only inspection needs that permission but not a write confirmation. A guest-side listening-port check does not prove the external Pangolin connector can reach the service; check its public endpoint separately.

## Updates

Tiks have their own version, independent of UPC (current: agent **1.9.2**, helper **1.9.2**). Each node reports its versions with every heartbeat; UPC shows them in the **Tiks** section of the cluster.

When a new UPC version brings a new Tik, click **Update** for one node or **Update all**. The node downloads the two scripts from your portal, checks their SHA-256 against the values UPC sends, replaces them and restarts the service. Running commands finish first. Nothing else on the node changes.

## Fallback address of the Portal

Tiks always connect to `PORTAL_URL`. A Tik that cannot reach UPC there (DNS, tunnel, reverse proxy or certificate down) tries a **second address**, normally the IP of UPC in the local network (for example `http://192.168.1.20:3000`), and goes back to `PORTAL_URL` every 5 minutes. The journal shows each switch (`Portal agent: now using …`).

- **Set it once in UPC:** admin area, **Clusters**, **Tiks** of any cluster, field **Fallback address** (the same address for all clusters). UPC sends it to every Tik with each poll and heartbeat; the Tik keeps it in `/var/lib/portal-tiks/fallback-url` (mode 0600), so it also works after a restart of the node while the URL is down. Only an answer that came over HTTPS can change the stored address. Removing it in UPC removes it on the nodes.
- **Or on the node:** `PORTAL_FALLBACK_URL=http://192.168.1.20:3000` in `/etc/portal-tiks-connector.env` fixes the address on this node; the value from UPC is then ignored. The setup guide in UPC adds this line to new nodes when an address is saved. `TIKS_PORTAL_FALLBACK=0` switches the fallback off on a node.
- **Security:** the node key travels with every request. `http` is therefore accepted only for a private IP address (10.x, 172.16 to 31.x, 192.168.x, 100.64/10, fd00::/8, link local); any host name needs `https`. Use the plain http fallback only in a network you trust. Tik updates (new files) try the HTTPS portal URL first and then the fallback address (see below).
- **When does it switch?** Only when the address itself does not answer (connection refused, timeout, DNS, TLS) or a proxy in front of UPC answers 502, 503, 504 or a Cloudflare 52x/530. An answer of UPC itself (401, 403, 404) never switches.
- **Which address is in use?** The Tik list of the cluster and the status of a node show **Via domain** or **Via IP** with the address the Tik last reached UPC on (taken from its last poll or heartbeat). Behind a reverse proxy this is the host the proxy passes on (`X-Forwarded-Host`, see `TRUST_PROXY_HOPS`).
- **Switch off in UPC:** `TIKS_IP_FALLBACK=0` in the `.env` of UPC sends an empty address; the Tiks then forget the stored one.

## Updates over the fallback address

A Tik that is shown as **Via IP** (the domain does not answer from the nodes, for example because a login page of the reverse proxy sits in front of `/api/tiks-connector/`, or there is no hairpin NAT) can update itself as well:

- The Tik loads the two files from the HTTPS portal URL first. If that address does not answer, answers with an error or delivers something else (such as a login page), it loads them from the fallback address. Plain http is used only for a private IP address.
- Every file is checked against the SHA-256 that UPC sends with the update. A file with another checksum is never installed.
- **Copy manual update** in the Tik list builds the command with the fallback address for a Tik shown as **Via IP** (for http without `--proto '=https'`), so it also runs on nodes where the domain does not answer.
- `TIKS_UPDATE_OVER_FALLBACK=0` in `/etc/portal-tiks-connector.env` keeps updates on the HTTPS portal URL only (then `systemctl restart portal-tiks-connector`).

**Tiks 1.8.1 or older on the fallback address** cannot update themselves to 1.8.2 yet, because they still refuse updates there. Update each of these nodes once by hand: admin area, **Clusters**, **Tiks**, **Copy manual update** in the row of the node, then run the copied command as root on that node. From 1.8.2 on, **Update all** works for them as well. Nodes that reach the HTTPS portal URL update with **Update all** as before.

When connected Tiks run an older version, the admin overview shows a banner with the affected nodes and a button that opens the Tik updates of the cluster.

## Reverse proxy with a login in front of the portal URL

When a reverse proxy with a login (for example Pangolin) answers for the portal URL, it sends a redirect to its login page instead of an error. The Tik never follows such a redirect: a redirect or an answer that is not JSON counts as "not reachable", the Tik goes on to the fallback address and tries the portal URL again every 5 minutes.

**Tiks 1.8.2 or older** followed the redirect, stopped with `JSONDecodeError: Expecting value` and did not try the fallback address; after a restart the node stayed offline. On such a node set the IP of UPC as the portal URL, then update the Tik (online nodes with **Update all**, the others with **Copy manual update**):

```bash
sed -i 's#^PORTAL_URL=.*#PORTAL_URL=http://192.168.1.20:3000#' /etc/portal-tiks-connector.env
systemctl restart portal-tiks-connector
```

Plain http is fine only in a network you trust. After the update you can set `PORTAL_URL` back to the domain.

## Change the address of the Portal

Each node keeps `PORTAL_URL` in `/etc/portal-tiks-connector.env`. When you move UPC to a new domain, UPC moves the Tiks for you:

1. Make UPC reachable under the new address **while the old one still works**.
2. Admin area, **Clusters**, **Tiks** of any cluster, field **Portal address** (the same for all clusters): enter the new address, for example `https://upc.example.com`, and save.
3. With their next contact the Tiks check that the new address answers, switch to it and write it into their env file, so it stays after a restart. The journal shows `Portal agent: portal address changed from … to …`. An address that does not answer yet is tried again every 5 minutes.
4. When every Tik shows **Connected** again, switch off the old address.

The Tiks only take the address over https from their current portal URL, never over the fallback address, and only an https address. `TIKS_URL_UPDATE=0` in the `.env` of UPC sends no address; `TIKS_PORTAL_URL_UPDATE=0` in the env file of a node makes that node ignore it.

Old address already gone? Tiks with a fallback address stay connected over the IP, but cannot take the new address there. Set it by hand on every node:

```bash
sed -i 's#^PORTAL_URL=.*#PORTAL_URL=https://upc.example.com#' /etc/portal-tiks-connector.env
systemctl restart portal-tiks-connector
```

## Node backups (beta)

UPC can back up the system disk of the nodes themselves to a Proxmox Backup Server and bring single files back (admin area; in "Only for me" the tab **Node backups** in **Backups**).

- The Tik (1.9.0 or newer) knows the fixed action `node_backup`. UPC sends no shell text, only a small JSON request with one of the operations `probe`, `keygen`, `backup`, `list`, `read`, `restore`, `test`. The Tik checks every field (repository, namespace below `upc-nodes`, fingerprint, token, paths without `..`) and builds the command line of `proxmox-backup-client` itself.
- **What a backup holds:** `/` of the node including `/etc/pve` and `/boot/efi`, plus a small second archive with a profile of the node (versions, disks, partitions, LVM, ZFS, network, boot entries). Never included: VM and container data (storages of type directory are left out, with "Include ISOs and templates" only `images`, `dump` and `private`), Ceph OSD data and the monitor database, caches, temporary files, swap files. `ceph.conf` and the keyrings are included.
- **Secrets:** the token of the nodes and, for encrypted backups, the key arrive with each job and only live in the process environment and in a file with mode 0600 below `/run` that is removed when the job ends. Nothing is stored on the node. The token has the role `DatastoreBackup` on the namespace `upc-nodes`: it can write backups but neither delete nor prune.
- **Restore:** always into `/root/upc-restore/<time>_<id>/` first, nothing is overwritten there. "Original place" is only possible below `/etc`, `/root`, `/home`, `/usr/local`, `/opt`, `/srv` and `/var/spool/cron`, never for `/etc/pve` and `/etc/ceph`, for at most 500 files; an existing file stays next to it as `<name>.upc-bak`. No service is restarted, the node is never rebooted.
- **Load:** the backup runs with `nice` and `ionice` (idle), one operation per node at a time, the nodes of a cluster one after the other.
- **Switches on the node** (`/etc/portal-tiks-connector.env`, then `systemctl restart portal-tiks-connector`): `TIKS_ALLOW_NODE_BACKUP=0` refuses the whole action, `TIKS_ALLOW_NODE_RESTORE=0` only refuses writing files back (backups, listing and the restore test keep working).
- **Needs** `proxmox-backup-client` on the node (part of Proxmox VE). Change detection `metadata` is used from client 3.3.
- **How the nodes get the update:** online nodes use **Update all** (admin area, **Clusters**, **Tiks**). Nodes with an older Tik keep working as before; UPC shows "Update Tik" for them and offers no backup.
- **Switch off:** `NODE_BACKUPS=0` in UPC, or leave the Tik on an older version, or set the switches above on a node.
- **Note:** a Tik that reaches UPC over plain http (fallback address in the local network) receives token and key unencrypted on that path, like its own connector token. Use the https address where the network between UPC and the nodes is not trusted.

## What a Tik can do on the node

Tiks only run fixed actions; UPC never sends free shell commands to the Proxmox host.

- **Commands inside containers** of users (App Store installations, tasks, scripts, SSH keys) through `pct exec`, only for running containers with the tag `client-lxc`. Containers tagged `portal-managed` only when the node allows it with `TIKS_ALLOW_MANAGED=1`.
- **File manager:** fixed file actions (list, read, write, rename, upload, download) inside the container. Every path is checked to stay inside the allowed folder. Transfers run through the node, the container needs no internet access. `FILE_MANAGER_AGENT_FS=0` in UPC switches this off.
- **Container updates** (page Updates, section Containers (LXC)): `lxcpatch <vmid> check|install` runs one of two fixed scripts inside a running container (apt or dnf); nothing from the request is executed. Restarting the container is a normal Proxmox restart from UPC. `TIKS_ALLOW_LXC_PATCH=0` in `/etc/portal-tiks-connector.env` makes the node refuse it; `LXC_PATCH=0` in UPC hides containers on the Updates page.
- **Node backups** (beta): `node_backup` backs up the system disk of the node to a Proxmox Backup Server, lists such a backup and restores files (see above).
- **Template copies** (Admin › Templates): `node_template_send` reads a CT template or ISO image of the node's own storage, only below `template/cache/` or `template/iso/`, and sends it over HTTPS to a one-time transfer address of UPC. UPC checks size and SHA-256 and uploads the file to the target nodes with the Proxmox API (permission `Datastore.AllocateTemplate`). Only the node that holds the file needs Tik 1.8.4; files from the Proxmox catalog or a known download URL are downloaded again on each target node without a Tik.
- **Node updates** (page Updates): `apt-get update` and `apt-get -y dist-upgrade` in their own systemd unit, keeping changed config files. The Tik never restarts the node; UPC restarts a node only after you click **Restart**, one node per cluster at a time. `TIKS_ALLOW_NODE_PATCH=0` in `/etc/portal-tiks-connector.env` makes the node refuse updates (then `systemctl restart portal-tiks-connector`).

## Container updates repair an interrupted dpkg run

When a package installation in a container was interrupted, apt stops with "dpkg was interrupted, you must manually run 'dpkg --configure -a'". **Install** on the Updates page repairs this itself:

- Before the installation, and once more after a failed one, the Tik runs `dpkg --configure -a` (existing config files are kept, `--force-confdef --force-confold`) and then `apt-get -f install --no-remove` (fixes dependencies, never removes a package). Then the installation runs again.
- If another apt or dpkg run holds the lock (for example unattended-upgrades), it waits up to ten minutes.
- The check shows such a container with the hint "An earlier package installation was interrupted".
- Live output keeps umlauts that fall on the border of two output chunks.
- **Update the Tiks:** admin area, **Clusters**, **Tiks**, **Update all** (or **Update** per node). Older Tiks keep working; UPC then asks to update the Tik when a container needs the repair.
- **Without the repair:** leave the Tik on 1.8.0, or run it by hand in the container: `pct exec <vmid> -- dpkg --configure -a`.

## Node updates repair an interrupted dpkg run

The same repair runs on the Proxmox nodes themselves (agent 1.9.1 or newer). When **Install** on the Updates page finds an interrupted package installation on a node:

- Before the installation, and once more after a failed one, the Tik runs `dpkg --configure -a` (existing config files are kept, `--force-confdef --force-confold`) and then `apt-get -f install --no-remove` (fixes dependencies, never removes a package). Then the installation runs again. The log shows the line `PM_REPAIR …`.
- If another apt or dpkg run holds the lock (for example unattended-upgrades or the Proxmox web interface), it waits up to ten minutes.
- The node is never restarted by the repair.
- **Update the Tiks:** admin area, **Clusters**, **Tiks**, **Update all** (or **Update** per node). Older Tiks keep working; a failed node installation then says that the Tik must be updated.
- **Without the repair:** `TIKS_NODE_APT_REPAIR=0` in `/etc/portal-tiks-connector.env` on the node (then `systemctl restart portal-tiks-connector`), `PATCH_APT_REPAIR=0` in the `.env` of UPC, or run it by hand on the node: `dpkg --configure -a`.

## The repair also finds runs that left only a journal file

An interrupted dpkg run can leave only a journal file in `/var/lib/dpkg/updates`. apt then stops with "dpkg was interrupted", while `dpkg --audit` shows nothing and `apt-get check` on Debian 13 finds nothing either. From agent 1.9.2 the repair of container and node updates, and the check of containers, also look into this folder. Linux VMs get the same check through the QEMU guest agent without a Tik.

- **Update the Tiks:** admin area, **Clusters**, **Tiks**, **Update all** (or **Update** per node).
- **Without it:** leave the Tik on 1.9.1, or run `dpkg --configure -a` by hand (`pct exec <vmid> -- dpkg --configure -a` for a container).

## Remove a Tik

```bash
systemctl disable --now portal-tiks-connector
rm -f /etc/systemd/system/portal-tiks-connector.service /etc/portal-tiks-connector.env /usr/local/sbin/portal-tiks-connector /usr/local/sbin/portal-tiks-exec
systemctl daemon-reload
```

Then delete the node key in the **Tiks** section of the cluster.
