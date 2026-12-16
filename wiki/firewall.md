# Firewall and usage modes

> [!IMPORTANT]
> Since UPC 1.0.2 the usage mode decides whether UPC creates firewall rules. **"Only for me" creates none. "Share with friends" isolates every server UPC created.** Switching the mode adds or removes the rules for all of them.

## Why "Share with friends" creates firewall rules

When friends get their own servers on your Proxmox, those servers sit in your network. A server of a friend that is badly configured or taken over must not become a door into the rest of your setup. UPC therefore puts every container and VM it created behind the Proxmox guest firewall:

| From a server of a user to | Allowed |
|---|---|
| The internet | Yes |
| Your home network (LAN) | No |
| The Proxmox hosts and their web interface | No |
| Servers of other users | No |

So one compromised server cannot scan your LAN, reach the Proxmox API or attack the servers of other users. Published services (Public Access through Pangolin) keep working, because Pangolin reaches the server from outside.

## Why "Only for me" creates none

With "Only for me" every server is yours. Isolating your own servers from each other and from your own network only gets in the way (a database on one server, the app on another, access from your PC). UPC therefore creates no rules there, and the network settings for this go away (*Settings › Network* is not shown).

## What happens when you switch

You switch under *Admin › Portal settings › Usage*. UPC shows what it is going to do and asks you to confirm in the middle of the screen. The work then runs in the background with a progress display.

**"Only for me" → "Share with friends"**
- UPC creates the rules above for every container and VM it created.
- Tip: switch first, wait until the rules are in place, and only then give your friends access.

**"Share with friends" → "Only for me"**
- UPC deletes every firewall rule and IP set whose comment starts with `UPC:` (rules of older versions: `Hosting Portal:`).
- Your own rules stay untouched. The guest firewall of a server is only switched off when no rule is left on it.
- The datacenter firewall is never changed.

## Existing installations

An installation that was already set to "Only for me" before 1.0.2 removes the rules UPC created once, right after the update.

## Way back

`PERSONAL_FIREWALL=1` in `.env` keeps creating firewall rules in "Only for me", as before 1.0.2 (then `docker compose up -d`). See [Configuration](configuration.md).
