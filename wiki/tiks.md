# Tiks: node agents


> [!TIP]
> The easiest way is the tutorial in the portal: **Admin › Clusters**, edit the cluster, section Tiks. It creates a node key and a ready-to-copy command with the right portal address and checksums. Replace `https://upc.example.com` below with the address of your own portal.

Tiks (internally still called buddy connector: file names, services and API paths use that name) are needed only for work **inside** containers that UPC cannot reach directly over the network (App Store installations, tasks and scripts, SSH keys, file manager), for example a cluster at another site or behind NAT. Everything that goes through the Proxmox API (create, start, stop, delete, console, backups, statistics) works without Tiks.
**No connection to Proxmox node SSH or guest SSH is required from the Portal.** For each Proxmox cluster with Self-service enabled, install the bundled outbound connector **on every node that may host a Self-service LXC**. A connector needs only outbound HTTPS access to the Portal URL. It identifies its cluster and its actual Proxmox node name, then receives confirmed work for an owned container on that node. The Portal checks the logged-in user and the live Proxmox VMID/node through its existing API connection. On the node, the bundled helper checks the live `client-lxc` tag before running `pct exec` inside that LXC. The browser's existing console and its login mode are never used or changed. The Hermes admin key and the Proxmox API token are unchanged.

Installation for each relevant node (example: `haley`):

1. On the Proxmox host, fetch the **two public scripts** over HTTPS from the Portal and check their release hashes before installing them:

   ```bash
   curl -fLsS --proto '=https' --proto-redir '=https' --tlsv1.2 -o /root/buddy-pct-exec.py https://upc.example.com/api/buddy-connector/download/buddy-pct-exec.py
   curl -fLsS --proto '=https' --proto-redir '=https' --tlsv1.2 -o /root/buddy-node-connector.py https://upc.example.com/api/buddy-connector/download/buddy-node-connector.py
   echo '3a8fa1ac29f5512f13aef6837acc3430322862410d9cceee97520158e621aabe  /root/buddy-pct-exec.py' | sha256sum -c -
   echo '3c4be7958b5a62d31a0bb317b4e77736b77a12097362ac95075fe73e3c5b092d  /root/buddy-node-connector.py' | sha256sum -c -
   install -o root -g root -m 0755 /root/buddy-pct-exec.py /usr/local/sbin/portal-buddy-exec
   install -o root -g root -m 0755 /root/buddy-node-connector.py /usr/local/sbin/portal-buddy-connector
   ```

   Both checksums must report `OK`; do not install if either fails. These run on the **Proxmox host**, not inside a guest. The public scripts do not contain user, connector, or Hermes API keys. Python 3 and `pct` must be available on the Proxmox host.

2. In **Portal admin → Clusters → edit this cluster → Buddy node connectors**, choose the node from the Proxmox dropdown, then click **Create node key**. The key is shown once. The interactive tutorial inserts it into a private, copyable command for this node. If you refresh or leave the page before using the command, the key cannot be fetched again; rotate it only if it was lost and the connector has not already been set up. When rotated, update the connector's key on that node; pending requests are cancelled. The cluster must have saved Self-service enabled first. Repeat for each node. Never place this key in a chat, a release ZIP or a user's service credentials.

3. On the node, use the copied tutorial command to create `/etc/portal-buddy-connector.env` with mode `0600`, owned by root. The generated command already contains the real cluster ID, node name, and fresh key. The equivalent manual configuration is:

   ```ini
   PORTAL_URL=https://upc.example.com
   BUDDY_CLUSTER_ID=2
   BUDDY_NODE_NAME=haley
   BUDDY_CONNECTOR_TOKEN=PASTE_THE_KEY_GENERATED_FOR_THIS_EXACT_NODE
   ```

   Replace cluster ID `2` with the numeric ID displayed by the Portal and replace `haley` with the node's **actual local hostname**. The connector verifies the local hostname and HTTPS certificate. For new sites, use the same public HTTPS Portal URL; there is no fixed site IP or VPN/SSH dependency. Allow outbound HTTPS from the node to the Portal if its firewall blocks it.

4. Create `/etc/systemd/system/portal-buddy-connector.service` on the node:

   ```ini
   [Unit]
   Description=UPC Buddy outbound connector
   After=network-online.target
   Wants=network-online.target

   [Service]
   Type=simple
   User=root
   EnvironmentFile=/etc/portal-buddy-connector.env
   ExecStart=/usr/local/sbin/portal-buddy-connector
   Restart=always
   RestartSec=10

   [Install]
   WantedBy=multi-user.target
   ```

   ```bash
   systemctl daemon-reload
   systemctl enable --now portal-buddy-connector
   systemctl status portal-buddy-connector --no-pager
   ```

5. Return to the Portal's cluster editor. The selected node should show **Connected** after its first successful poll. For problems check `journalctl -u portal-buddy-connector -n 50 --no-pager` on that node. Then allow the user's **Container commands** permission and ask Buddy to inspect a running Self-service container before attempting installation or Public Access.

**Connected only confirms polling and authentication.** To test actual execution on a running, self-service container on this node, run the same installed helper that the connector calls. Substitute its local VMID; `id` is read-only:

```bash
BUDDY_TEST_VMID=107
SSH_ORIGINAL_COMMAND="run ${BUDDY_TEST_VMID} $(printf 'id' | base64 -w0)" /usr/local/sbin/portal-buddy-exec
```

An `exitCode` of `0` confirms the node can execute inside that guest. Otherwise, the JSON `stderr` identifies whether the container is stopped, lacks the `client-lxc` tag, or the helper failed. If this check succeeds but an installation exits with code `1`, inspect the installation command's stderr and the application's logs inside the guest; the connector itself is working. The Portal chat shows the connector node and a short, redacted error when available.

**Each node is registered separately.** When a new node is added, or Self-service containers can migrate to another node, install and register the connector there too. When Self-service is disabled for a cluster, its connectors cannot authenticate. Guest commands still require the user's Portal permission and a clickable confirmation; a read-only inspection needs that permission but not a write confirmation. A guest-side listening-port check does not prove the external Pangolin connector can reach the service; check its public endpoint separately.

An earlier v285 SSH-to-node bridge is kept as a compatibility fallback if it was already configured. New deployments should use the outbound connector above; do not configure node IPs or root SSH keys on the Portal. Without a registered connector on a node, previously saved guest SSH access still follows its existing behavior.


## Live output (v309+)

Line-by-line Buddy Live Output requires both the current `buddy-node-connector.py` and `buddy-pct-exec.py` on each Proxmox node. During a rolling update, older connectors remain compatible: commands still run and their final redacted output appears after completion, while updated connectors additionally stream stdout/stderr chunks during execution. Re-run the existing connector installation/update commands for each node to enable streaming.

## Connector version tracking and updates

The Buddy connector has its own semantic version line, independent from the Portal. The current agent bundle is **1.5.0** (agent 1.5.0, helper 1.4.0). The node connector and `portal-buddy-exec` helper report their versions with every heartbeat, and the Portal shows both values under **Buddy node connectors -> Installation -> Connector updates**.

Connector versions use `MAJOR.MINOR.PATCH`: PATCH for compatible fixes, MINOR for new compatible node/protocol capabilities, and MAJOR for breaking connector/protocol changes. Portal releases do not automatically bump the connector version.

Legacy connector **314** (internally reported by older nodes as `v314`) and semantic connector versions below **1.0.4** use the original in-process self-updater. In production that path could receive the job without reliably replacing the running connector. Upgrade these nodes once manually to **1.0.4**. From 1.0.4 onward use **Update** for one outdated connected node or **Update all** for compatible outdated nodes.

The Portal stores each requested connector update as a durable SQLite-backed request. It does not depend on pushing an update into one specific open long-poll response. Instead, the node receives the existing dedicated `connector_update` control job on its next normal authenticated poll, and the Portal keeps re-delivering that same request until the connector reports the result or reconnects with the requested connector/helper versions. This also survives a Portal backend restart. The control job is still restricted: it never carries an arbitrary Proxmox host shell command. The connector downloads only the two public Buddy scripts from its configured Portal URL, verifies the SHA-256 values supplied by the Portal, stages them in `/usr/local/sbin`, atomically replaces the installed files, reports the result, and exits so systemd restarts it.

Connectors older than legacy 314 do not understand the self-update control protocol and must be reinstalled with the normal Installation steps before Portal-managed updates are available.
### Command result recovery

Connector bundle 1.1.0 adds one fixed node-side action for the App Store: it enables `nesting=1,keyctl=1` on an unprivileged, `client-lxc`-tagged container (Proxmox only allows root@pam to set keyctl, so the Portal's API token cannot). No command or value from the Portal is passed to `pct set`. Connectors from 1.0.4 update to 1.1.0 with **Update** in the Portal.

Connector bundle 1.2.0 makes commands faster: the connector runs up to four container commands in parallel (a file manager or log request no longer waits behind a long update check), the Portal hands out interactive commands first, and the helper reads the container config directly from `/etc/pve/lxc/<vmid>.conf`, checks the state with `lxc-info` and runs the shell syntax check and the command in a single `pct exec`. Security checks are unchanged (`client-lxc` tag, running state, `sh -n` before execution). Update with **Update** in the Portal.

Connector 1.2.1 writes the HTTP status and a short reason to the journal when a Portal request fails (`journalctl -u portal-buddy-connector`), uses a fresh transient systemd unit name per update attempt, and the Portal re-delivers a pending update at most once per minute. Connector requests are no longer counted against the Portal's per-IP API rate limit.

Connector 1.2.2 sends its own User-Agent (`HostingPortal-BuddyConnector/<version>`). Cloudflare bot protection blocked the default `Python-urllib` agent with 403 on the download and update-result paths, which broke portal-managed updates. If you use Cloudflare, a WAF skip rule for `/api/buddy-connector/*` is still recommended.

Connector bundles since 1.0.4 keep long-running jobs alive while progress is streamed and retries delivery of a completed command result instead of immediately returning to polling. If the Portal still cannot confirm a result, Buddy treats the outcome as unknown rather than as an application failure, checks the real container service state, and only permits a bounded idempotent retry when that state shows the step did not take effect.



## One-time self-update bootstrap for versions below 1.0.4

Connector versions before 1.0.4 used the original in-process replacement path, which could receive update jobs without reliably replacing the running connector on some Proxmox nodes. Upgrade such nodes once manually to connector/helper 1.0.4. From 1.0.4 onward the Portal update button uses a separate transient systemd unit to replace the verified files and restart the connector safely.


## Naming (1.3.102)

In the Portal the node connector is now called **Tiks**. Internal names stay unchanged for compatibility with installed nodes: the systemd unit `portal-buddy-connector`, the files in `/usr/local/sbin`, `/etc/portal-buddy-connector.env` and the API path `/api/buddy-connector/`. Agent 1.2.3 only changes its log texts (`Portal agent: …`) and User-Agent (`HostingPortal-Agent/<version>`).


## Node updates (agent 1.5.0, Portal 1.5.96)

Portal 1.5.96 adds patch management (page **Updates**). The Portal reads the pending package updates of every node through the Proxmox API (`/nodes/<node>/apt/update`, the API token needs Sys.Audit on /nodes, and Sys.Modify to refresh the package lists) and restarts a node through the API. Only the **installation** on the node goes through the Hosting Portal agent, because the Proxmox API cannot run apt.

What changes on the node:

- **One new fixed action, `node_patch`.** The Portal sends no command and no values, only the action. The agent runs its own built-in script: `apt-get update` and `apt-get -y dist-upgrade` (keeps changed config files, `--force-confdef --force-confold`). Afterwards it reports `PM_REBOOT=1` when `/var/run/reboot-required` exists or a newer kernel than the running one is installed.
- **Own systemd unit.** apt runs in a transient unit `portal-node-patch-<id>` (`systemd-run --wait --pipe`), so an agent restart or agent update never stops an installation half way. Only one installation runs per node at a time; the output is streamed to the Portal and stored as the log of the last installation.
- **Can be refused per node.** `BUDDY_ALLOW_NODE_PATCH=0` in `/etc/portal-buddy-connector.env` makes the agent refuse the action (restart the agent afterwards: `systemctl restart portal-buddy-connector`).
- **Restarts.** The agent never restarts the node. The Portal restarts a node only after a click on **Restart**, at most one node per cluster at a time and only while all other nodes of the cluster are online.
- The helper `portal-buddy-exec` is unchanged (1.4.0).

**How the nodes get the update:** open the **Tiks** of the cluster in the Portal admin area (Clusters) and click **Update** for one node or **Update all**. The agent verifies the SHA-256 of both files, replaces them and restarts. Nodes below 1.0.4 need the one-time manual installation with the commands and checksums at the top of this document. Until a node runs agent 1.5.0, **Updates** lists its packages but the Install button stays off with a note at the row; everything else keeps working as before. `PATCH_MANAGEMENT=0` for the backend switches the page and the daily check off.

## File actions (agent 1.4.0, Portal 1.5.2)

Agent 1.4.0 adds fixed **file actions** for the file manager (`lxc_fs`). Until now every file manager step was shell text built by the Portal, limited to 2000 characters per command and 30000 bytes of output, and files larger than a few hundred KB needed curl in the container and a route from the container to the Portal.

What changes on the node:

- **Fixed scripts in the helper.** `portal-buddy-exec` contains one small script per action (`list`, `search`, `read`, `write`, `mkdir`, `rename`, `batch`, `stat`, `cat`, `pack`). The Portal only sends values (root folder, relative paths, names, sizes). They are validated by the helper and reach the script as separate arguments of `pct exec`, never as shell text. Every script resolves each path with `realpath` inside the container and stops when it leaves the root folder.
- **Same container rules as before.** The container must be running and carry the tag `client-lxc`; containers tagged `portal-managed` are only accepted when the node allows it with `BUDDY_ALLOW_MANAGED=1` (as for scheduled tasks).
- **Transfers run through the node.** For an upload the agent loads the file from the Portal (`/api/app-store/file-transfer/<one-time token>`, always on its configured `PORTAL_URL`; a broken connection is continued with a Range request) and pipes it into the container through the stdin of `pct exec`. For a download it reads the file or a `tar.gz` / `zip` of folders from the stdout of `pct exec` and sends it to the Portal in parts of 16 MB. The container needs **neither curl nor a connection to the Portal**. The file is only put in place when the announced size arrived completely; the Portal compares the SHA-256 afterwards.
- **Limits.** A normal action ends after at most 890 seconds, a transfer after three hours. At most three transfers run per node at the same time, so three of the six worker slots stay free for short commands. One transfer holds up to 32 MB in memory.
- **Not reachable over SSH.** The file actions exist only inside the connector process. The SSH forced command of an older bridge setup still accepts nothing but `run`, `features` and `task`.

**How the nodes get the update:** open the **Tiks** of the cluster in the Portal admin area (Clusters) and click **Update** for one node or **Update all**. The update starts at once, the agent verifies the SHA-256 of both files, replaces them and restarts; running commands finish first. Nodes below 1.0.4 need the one-time manual installation with the commands and checksums at the top of this document.

**Rolling update:** nothing breaks while some nodes are still on an older agent. The Portal checks the reported versions per node and uses the file actions only when agent and helper are both 1.4.0 or newer; for older nodes, the SSH bridge and plain SSH it keeps using shell commands as in Portal 1.5.1. Setting `FILE_MANAGER_AGENT_FS=0` for the backend switches the file actions off everywhere.

**Check on the node** (read-only, replace the VMID):

```bash
python3 - <<'EOF'
import importlib.machinery, json
h = importlib.machinery.SourceFileLoader('h', '/usr/local/sbin/portal-buddy-exec').load_module()
out = []
h.fs(107, {'op': 'list', 'root': '/opt', 'path': '', 'max': 5}, emit=out.append)
print(h.HELPER_VERSION, json.dumps({'exitCode': out[-1]['exitCode'], 'stderr': out[-1]['stderr'], 'bytes': len(out[-1]['stdout'])}))
EOF
```

`exitCode` 0 confirms that the helper can run a file action in that container.
