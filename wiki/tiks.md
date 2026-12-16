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
   echo '527b4bf508c711e7bf0bda34255995a647879c68e9d8279a89b29bc4fd353ed9  /root/tiks-pct-exec.py' | sha256sum -c -
   echo '07d4f63a955302b3d20a3d90a2f47017f79e4d639cee8f62c173e13c5b54cc35  /root/tiks-node-connector.py' | sha256sum -c -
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

Tiks have their own version, independent of UPC (current: agent **1.7.0**, helper **1.7.0**). Each node reports its versions with every heartbeat; UPC shows them in the **Tiks** section of the cluster.

When a new UPC version brings a new Tik, click **Update** for one node or **Update all**. The node downloads the two scripts from your portal, checks their SHA-256 against the values UPC sends, replaces them and restarts the service. Running commands finish first. Nothing else on the node changes.

## What a Tik can do on the node

Tiks only run fixed actions; UPC never sends free shell commands to the Proxmox host.

- **Commands inside containers** of users (App Store installations, tasks, scripts, SSH keys) through `pct exec`, only for running containers with the tag `client-lxc`. Containers tagged `portal-managed` only when the node allows it with `TIKS_ALLOW_MANAGED=1`.
- **File manager:** fixed file actions (list, read, write, rename, upload, download) inside the container. Every path is checked to stay inside the allowed folder. Transfers run through the node, the container needs no internet access. `FILE_MANAGER_AGENT_FS=0` in UPC switches this off.
- **Container updates** (page Updates, section Containers (LXC), Tik 1.7.0): `lxcpatch <vmid> check|install` runs one of two fixed scripts inside a running container (apt or dnf); nothing from the request is executed. Restarting the container is a normal Proxmox restart from UPC. `TIKS_ALLOW_LXC_PATCH=0` in `/etc/portal-tiks-connector.env` makes the node refuse it; `LXC_PATCH=0` in UPC hides containers on the Updates page.
- **Node updates** (page Updates): `apt-get update` and `apt-get -y dist-upgrade` in their own systemd unit, keeping changed config files. The Tik never restarts the node; UPC restarts a node only after you click **Restart**, one node per cluster at a time. `TIKS_ALLOW_NODE_PATCH=0` in `/etc/portal-tiks-connector.env` makes the node refuse updates (then `systemctl restart portal-tiks-connector`).

## Remove a Tik

```bash
systemctl disable --now portal-tiks-connector
rm -f /etc/systemd/system/portal-tiks-connector.service /etc/portal-tiks-connector.env /usr/local/sbin/portal-tiks-connector /usr/local/sbin/portal-tiks-exec
systemctl daemon-reload
```

Then delete the node key in the **Tiks** section of the cluster.
