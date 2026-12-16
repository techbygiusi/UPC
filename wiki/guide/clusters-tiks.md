# Clusters and Tiks

_Connect Proxmox and when you need Tiks._

> **Applies to:** Administrators

Clusters lists every connected Proxmox environment with reachability, nodes and usage. "Edit" opens the address, the token and the switches for self-service, public access and backups.

![The cluster list.](../../frontend/public/help/en/dark/classic/clusters.jpg)

<sub>The cluster list.</sub>

## What Tiks are

Tiks are small helpers you install on the Proxmox nodes. They do work inside containers when the portal cannot reach the container directly over the network.

![The Tiks section when editing a cluster.](../../frontend/public/help/en/dark/classic/tiks.jpg)

<sub>The Tiks section when editing a cluster.</sub>

- Without Tiks everything that goes through the Proxmox API works: create, start, stop and delete containers, the console, backups and statistics.
- With Tiks the portal can also work inside the container: App Store installations, tasks and scripts, SSH keys and the file manager.
- So you need Tiks when you use self-service or the App Store and the portal cannot reach the containers over SSH itself, for example because they sit in their own network behind Proxmox.

## Install Tiks

1. Edit the cluster. The Tiks section appears as soon as self-service is on for the cluster.
2. Copy the command shown for each node.
3. Run it on the node as root in the shell.
4. After a short time the portal shows the node as connected.
