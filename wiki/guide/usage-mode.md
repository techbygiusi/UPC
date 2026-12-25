# Usage mode

_"Share with friends" or "Only for me"._

> **Applies to:** Administrators

Under Administration › Portal settings › General you decide what the portal is for. Switching deletes no users, data or servers, areas are only hidden or shown. What changes are the firewall rules (see below).

![The Usage section in the administration settings.](../../frontend/public/help/en/dark/classic/usage.jpg)

<sub>The Usage section in the administration settings.</sub>

## Share with friends

- Several users with their own accounts, groups and self-service.
- Servers and apps can be shared with others and transferred.
- Maintenance windows and user management are visible.
- Every container and VM the portal creates gets its own firewall rules: internet yes, home network, Proxmox hosts and other users' servers no. Under Settings › Security › Network everyone decides which of their servers reach each other.

## Only for me

- There is only your account. Users, groups and maintenance are hidden. Self-Service only holds the settings for new containers.
- Every setting that concerns other users goes away, for example in Pangolin, the App Store and Orion.
- You start in the user view and switch into the administration with Admin mode in the account menu (own chapter).
- In the user view you have console, file manager and start/stop on all servers.
- The portal creates no firewall rules. Your servers reach your home network and each other freely, the Network setting goes away.

## Switching and firewall rules

- When you switch, a confirmation in the middle says what happens to the firewall rules.
- From "Only for me" to "Share with friends": the portal creates the firewall rules for every container and VM it created.
- From "Share with friends" to "Only for me": the portal deletes every firewall rule and IP set it created (comment starts with "UPC:"). Rules you created yourself in Proxmox stay. If no rule is left, the guest firewall is switched off.
- This runs in the background, the Usage section shows the progress and the result. The portal never changes the datacenter firewall.
- To keep the rules with "Only for me" too, set PERSONAL_FIREWALL=1 in docker-compose.yml.

> [!TIP]
> If you share later after all, switch to "Share with friends" first and wait until the rules are created before giving others access.
