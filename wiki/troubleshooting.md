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

## A VM shows "The QEMU guest agent does not answer"

UPC reads and installs the updates of a Linux VM through the QEMU guest agent. Click **Install agent** on the Updates page for the commands, or:

1. **In Proxmox:** at the VM under **Options** switch on **QEMU Guest Agent**, or in the shell of the node `qm set <vmid> --agent enabled=1`.
2. **Shut the VM down in Proxmox and start it again.** A restart inside the VM is not enough: only a fresh start gives the VM the interface to the agent.
3. **In the VM** install and start the agent:

   ```bash
   # Debian, Ubuntu
   sudo sh -c 'apt-get update && apt-get install -y qemu-guest-agent && systemctl start qemu-guest-agent'
   # Rocky, Alma, Fedora, RHEL
   sudo sh -c 'dnf install -y qemu-guest-agent && systemctl start qemu-guest-agent'
   # Alpine (as root)
   apk add qemu-guest-agent && rc-update add qemu-guest-agent default && rc-service qemu-guest-agent start
   ```

> [!NOTE]
> **"A dependency job for qemu-guest-agent.service failed"** means the VM has no interface to the agent yet: step 1 or 2 is missing. Switch on **QEMU Guest Agent** in Proxmox, shut the VM down in Proxmox and start it again. The agent then starts by itself.

`systemctl enable` is not needed and fails on Debian and Ubuntu ("no installation config"): the service is started automatically as soon as the interface exists.

**Windows VMs:** switch on **QEMU Guest Agent** in Proxmox and shut the VM down and start it again as above. Then attach the `virtio-win` ISO as CD drive of the VM and run `virtio-win-guest-tools.exe` on it as administrator; it installs the QEMU guest agent as a service. Check in PowerShell:

```powershell
Get-Service QEMU-GA
# not running?
Set-Service QEMU-GA -StartupType Automatic; Start-Service QEMU-GA
```

## A VM shows no IP address

UPC reads the IP of a running VM from the QEMU guest agent (see the section above), otherwise from the cloud-init settings of the VM. Only the network cards of the VM count, not Docker or VPN interfaces.

- **Without a guest agent:** with *Only for me*, open **IP addresses**, click **Add IP** and choose the VM. UPC then uses this address in the console, the server details and Public Access.
- **Several addresses:** the one entered under *IP addresses* wins.
- **Public Access with *Share with friends*:** an address that only the guest agent reports is shown but not used as a target, because it can be forged inside the VM. An administrator sets the service IP of the VM instead.

## Windows VMs on the Updates page

UPC checks and installs the updates of Windows VMs (Windows Server and desktop Windows) through the **QEMU guest agent**, with PowerShell and the Windows Update interface inside the VM. No password and no remote access to Windows is needed; the agent runs as LocalSystem.

- **Guest agent required:** without a working agent the VM is listed under *Agent missing*. See the section above.
- **Software updates only:** drivers are left out. The updates come from where the VM is set to get them: Windows Update, or the **WSUS** server configured in the VM (only approved updates are offered then).
- The card **Windows VMs** shows each update with its KB number, size and rating (Critical, Important). Automatic security updates never include Windows (there are no CVSS values for Windows updates).
- **Never restarted automatically:** when updates need a restart, the VM shows "Restart required", the page shows a warning and the administrators get one mail. Restart the VM with **Restart** when it suits you.
- An installation may take hours. It runs at most `PATCH_WINDOWS_TIMEOUT_MIN` minutes (default 240); if that time runs out, Windows Update keeps working inside the VM and the next check shows the real state.
- `PATCH_WINDOWS=0` in `.env` hides Windows VMs on the Updates page, `PATCH_WINDOWS_MAIL=0` only switches the mail off. See [Configuration](configuration.md).

## An app shows a server that is not an app

When an app container is deleted outside UPC, Proxmox can give its VMID to a new guest. UPC never takes a VMID alone as proof: an app stays linked only while its guest is a container (LXC) with the tag `app-store` or the hostname of the installation. Every 5 minutes, and when servers are imported or created, UPC compares each app with the real guest.

- **Different guest:** the link is dropped at once. With *Only for me* the entry becomes a normal server named after the guest. With *Share with friends* the entry is hidden from its former owner until an administrator decides.
- **Guest missing:** after two checks in a row UPC only shows a warning and changes nothing.
- The **admin overview** then shows the card **App links to check** with the resource (VMID, guest name, IP, cluster), the installation, the owner and how it was created. Actions: *Dismiss*, *Undo*, *Keep as server*, *Remove link and entry*. The Proxmox guest itself is never touched.
- *Relink* (also through Orion) refuses a guest that does not match the app.
- `UPC_APP_LINK_GUARD=false` turns the check off, see [Configuration](configuration.md).

## The Backup Server is still updated with the shell command

When the Backup Server runs as a container or VM on a connected cluster, UPC finds that guest by its address and checks and installs updates through it (the guest then leaves the VM and container lists). If the row still shows only the shell command, the reason is printed below it. Usually the guest has no Tik (containers) or no QEMU guest agent (VMs), or its address does not match the address of the Backup Server in *Backup Server*. With "Share with friends", a guest that belongs to a user is never patched by UPC.

## A Backup Server shows "No permission" on the Updates page

UPC reads the pending updates of a Proxmox Backup Server through its API. PBS checks the privilege `Sys.Audit` on `/` for this. In the shell of the Backup Server, for the user and for the token (replace `upc@pbs` with your user):

```bash
proxmox-backup-manager acl update / Audit --auth-id upc@pbs --propagate false
proxmox-backup-manager acl update / Audit --auth-id 'upc@pbs!upc' --propagate false
```

With `--propagate false` the role only applies to `/` itself and gives no read access to datastores or other paths. Then click **Check**.

## Console or remote desktop stays black

The reverse proxy must pass WebSockets, see [HTTPS and reverse proxy](reverse-proxy.md). For VMs at another site use the [remote desktop gateway](../deploy/guacd-gateway/README.md).

## Every visitor has the same IP in the audit log

Set `TRUSTED_IP_HEADER` to match your setup (`none` without Cloudflare) and check `TRUST_PROXY_HOPS`, see [Configuration](configuration.md).

## A friend's server cannot reach my LAN or another server

That is on purpose in "Share with friends": servers of users only reach the internet. See [Firewall and usage modes](firewall.md).

## What are Tiks and why do I need them?

Tiks are small agents you install on your Proxmox nodes. You need them because the Proxmox API cannot run anything on a node or inside a container, and UPC does not log in over SSH. A Tik connects out to UPC over HTTPS and does that work for it: node and container updates, App Store installations, tasks and scripts, SSH keys and the file manager. Starting, stopping, consoles, backups and statistics go through the Proxmox API and work without Tiks. See [Tiks](tiks.md).

## Is UPC an official Proxmox product?

No. UPC is an independent project and is not affiliated with or endorsed by Proxmox Server Solutions GmbH. Proxmox is a registered trademark of Proxmox Server Solutions GmbH.

## Where do I report a bug?

In the [issues](https://github.com/techbygiusi/UPC/issues) of the repository. Security problems: see [SECURITY.md](../SECURITY.md).
