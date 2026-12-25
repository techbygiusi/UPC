# Templates

Admin › Templates keeps the CT templates and ISO images of a cluster in one list. You see on how many nodes each file is, install new ones on every node at once, copy files to nodes that miss them and clean up what nothing uses any more. Users only see the templates you offer, when they create a container or VM in Self-service.

![The template list: Debian 13 on 2 of 3 nodes and Ubuntu 24.04 on 1 of 3 nodes, each with a copy link](../website/static/shots/templates-list.webp)

## The list

- **Containers** and **ISO images** switch between CT templates and ISO images.
- **Nodes** shows on how many nodes of the cluster the file is, for example `2 / 3`. When a node misses it, a link such as **Copy to pve-03** sits next to it.
- **Offered** decides whether users can pick the template in Self-service.
- A hint below the name marks an older version when a newer one of the same system is there.
- **Sync from Proxmox** reads the storages of all nodes again, for files added outside UPC.
- The pencil next to a name renames the template. The name and the operating system are what users see in Self-service; the file on the nodes keeps its name.

## Install a template

**Install template** downloads a file directly on every chosen node. Proxmox does the download, nothing goes through UPC.

1. Choose **Container** or **VM (ISO image)**.
2. For a container, pick a template from the **Proxmox catalog**, the same list as "Templates" in Proxmox. For an ISO image, or any file that is not in the catalog, use **From URL** and paste the download address, optionally with its SHA-256 checksum.
3. Check the display name and the operating system.
4. Choose the nodes. Every online node with the storage is chosen by default.
5. Switch on **Offer to users right away** if users may pick it as soon as the download is finished.

A progress window shows a segment bar per node and the log. **Run in background** closes it; the job stays visible as a bar above the list.

![Install template: a container template from the Proxmox catalog on three nodes](../website/static/shots/templates-install.webp)

## Copy to nodes that miss a file

Click the copy link in the **Nodes** column. UPC shows the nodes without the file and how much space is free there, and picks the way it gets the file:

| Way | When | How |
| --- | --- | --- |
| From the Proxmox catalog | The file is in the catalog | Each target node downloads it again, with checksum. |
| Same download URL | UPC installed it from a URL | Each target node downloads it from there again. |
| Node to node via Tik | Uploaded by hand, no source known | The Tik of the node that has the file sends it to UPC, UPC uploads it to the other nodes through the Proxmox API and checks the SHA-256. |

Only the third way needs a Tik, and only on the node that holds the file. Details: [Tiks](tiks.md).

![Copy to other nodes: two target nodes and the way From the Proxmox catalog](../website/static/shots/templates-copy.webp)

![The copy running: a segment bar per node and the download log](../website/static/shots/templates-copying.webp)

## Clean up

**Clean up** lists the files nothing uses any more, with the reason:

- **Older version**: a newer file of the same system is there, and the old one is not offered.
- **Unused**: an ISO image that is not offered and not attached to any VM.

These always stay and are listed under **Kept, still in use**: offered templates, the base image of the App Store, ISO images attached to a VM (or attached to Windows VMs automatically) and files of a running template job.

Switch on the files to delete and click **Delete**. UPC asks once more, then deletes the file on every node that has it and shows the progress per node as *x of y deleted*; a node waits until its first file is due. A template that was offered after the list was opened is never deleted. The window stays inside the screen, only the list scrolls, and **Cancel** and **Delete** stay at the bottom.

![Clean up templates: an older Debian 12 template and an unused Ubuntu ISO chosen, the files in use are kept](../website/static/shots/templates-cleanup.webp)

![The clean up running on three nodes with the log](../website/static/shots/templates-cleaning.webp)

