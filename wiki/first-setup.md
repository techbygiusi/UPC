# First setup

On the first start UPC shows a setup assistant at `/setup`. It runs once; afterwards the page is locked.

## Steps

1. **Usage**: choose how you use UPC.
   - **Only for me** (single user): a clean cockpit for your own Proxmox. Everything about users, groups and sharing is hidden.
   - **Share with friends** (multi user): invite friends and give them servers, containers, VMs and apps, with users, groups, self-service and access rights.
   You can switch later under *Admin › Settings*, nothing is lost.
2. **Administrator**: create the first account (e-mail and password). It manages clusters, users and every server.
3. **Proxmox**: connect the Proxmox API with an API token. A single node works as well as a whole cluster. *Test* checks the connection; *Next* only continues once it works.
4. **Email**: SMTP details for invitations, password reset links and alerts. *Test* signs in at the mail server; *Next* only continues once it works.
5. **Finish**: check your entries and finish. You are signed in right away.

## Setup tour

After every sign-in an administrator gets a short tour through the menus UPC needs: search, clusters and Tiks, Self-Service (network, storage, remote desktop gateway), Pangolin, sign-in security (Pocket ID or two-factor), Backup Server, App Store, e-mail, Orion and IP addresses with racks; in "Share with friends" also *Create your first user*. Each step shows whether it is already set up, open or optional; *Set up* opens the page and pauses the tour, *Continue tour* picks it up again. The tour comes back after every sign-in until you choose *Don't show again*. Later the search (`Ctrl K`, "tour") starts it again. On phones there is no tour; `ONBOARDING=0` switches it off for everybody.

If the setup was interrupted, open `/setup` again and sign in with the administrator you already created to continue.

## Create a Proxmox API token

In the Proxmox web interface:

1. *Datacenter › Permissions › API Tokens › Add*.
2. User `root@pam`, Token ID e.g. `upc`. Untick **Privilege Separation** so the token gets the rights of the user.
3. Copy the Token ID and the Secret right away, Proxmox shows the secret only once.
4. Put user, token ID and secret together into one value, `user!tokenid=secret`, and enter it in UPC, for example `root@pam!upc=<secret>`.

Or in the shell of a node:

```bash
pveum user token add root@pam upc --privsep 0
```

Prefer fewer rights? Create your own user under *Permissions › Users* and give it the role `PVEVMAdmin` or `Administrator` on `/`. A read-only token works too, but then UPC cannot start, stop or create servers.

In a cluster the address of any node is enough; UPC finds the other nodes itself.

In "Only for me" the VMID range and the IP pool of a cluster are optional (*Admin › Self-Service*). Without a range UPC takes the next free ID from 100, without a pool new containers and clones get a static IP or DHCP. Apps from the App Store need an IP pool.

## SMTP

Your mail provider lists the details under *SMTP*, *outgoing mail* or *mail client setup*. Port `587` with STARTTLS is the usual choice, `465` uses SSL. The user is mostly the full e-mail address of the mailbox.
