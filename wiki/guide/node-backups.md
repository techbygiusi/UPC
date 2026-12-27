# Node backups (beta)

_Back up the system disk of the Proxmox nodes to a Backup Server and get files back._

> **Applies to:** Administrators

Node backups save the system disk of the nodes themselves, so the settings and files of the Proxmox host, to a Proxmox Backup Server. The servers and apps on them are still saved by the normal backups. The feature is still beta.

![State of the nodes, view at the top right.](../../frontend/public/help/en/dark/classic/node-backups.jpg)

<sub>State of the nodes, view at the top right.</sub>

- "Only for me": tab "Node backups (beta)" in Backups of the user view.
- "Share with friends": menu item Node backups in the administration between Backups and Backup Server. Only administrators see it.

## Set up

1. A Backup Server with an https address must be connected under Backup Server.
2. In the view Setup choose Backup Server and datastore per cluster. The portal creates the namespace upc-nodes/cluster-<id> itself.
3. Enter an own token for the nodes, only with the permission DatastoreBackup on upc-nodes. The commands for that are below, a click copies them.
4. Optional encryption: create the key, download it and store it safely. Without this key encrypted backups cannot be read any more.
5. Every node needs Tik 1.9.0 and proxmox-backup-client (apt install proxmox-backup-client).

## Back up and schedule

- Nodes: state per node, "Back up now" or "Back up all now". The nodes run one after the other.
- Schedule: a daily run at a fixed time, the last 3 backups are kept. If a scheduled run fails, the administrators get a mail.
- Ceph OSD data and the monitor database are always left out. ISOs and templates under /var/lib/vz are included with their own switch.

## View and restore files

- Files: choose a backup, walk through the folders, view or download a file.
- A restore always goes into a restore folder below /root/upc-restore on the node first.
- To the original place only below /etc, /root, /home, /usr/local, /opt, /srv and /var/spool/cron, never /etc/pve and /etc/ceph. The old file stays next to it as .upc-bak.
- Every file that is viewed or downloaded is written to the audit log.

> [!TIP]
> The portal does not guide the recovery of a whole node yet. The view Recovery describes the way step by step.
