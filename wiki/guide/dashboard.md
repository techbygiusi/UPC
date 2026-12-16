# Dashboard

_All servers, apps and usage at a glance._

The dashboard is the start page of the portal.

![Overview, key figures and usage.](../../frontend/public/help/en/dark/classic/overview.jpg)

<sub>Overview, key figures and usage.</sub>

- The top shows how many servers and apps you have on how many clusters. "Create container" creates a new server right away.
- The tiles show the number of all servers and apps, how many are running and how many are stopped.
- Resource usage: CPU, RAM and storage of all running servers together.
- Below are your apps and servers as cards with "Open", "Console" and "Details". "All apps" or "All servers" leads to the full list.

## In "Only for me": the cluster at the top

![Cluster health, cluster tiles, Ceph, nodes and storage.](../../frontend/public/help/en/dark/classic/overview-cluster.jpg)

<sub>Cluster health, cluster tiles, Ceph, nodes and storage.</sub>

- Cluster health: everything that needs attention (node offline, no quorum, Ceph warnings, full storage), plus nodes online, quorum, Ceph state and pending updates. A click on "Updates" opens the Updates page.
- The four tiles show the cluster: CPU, RAM, storage (with Ceph) and how many guests are running.
- Ceph: OSDs, placement groups, monitors, I/O, usage and warnings. Without Ceph the module is left out.
- Nodes and storage: usage per node and per storage. The values refresh every 30 seconds.
- Your servers and apps follow below. The former tiles (servers and apps, running, stopped, usage) can be switched on again with "Customize overview".

> [!TIP]
> With "Customize overview" at the bottom of the page you put the modules together yourself (chapter "Own overview").
