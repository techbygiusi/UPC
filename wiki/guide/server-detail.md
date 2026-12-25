# Server details

_Start, stop, console, files and the sections of a server._

"Details" on a server card opens the detail page. The arrow above the name leads back to the list.

![The detail page with the Overview section.](../../website/guide-shots/server-detail.jpg)

<sub>The detail page with the Overview section.</sub>

## The header

- Type and ID, name, status with uptime, IP address (a click copies it) and operating system.
- Start, Restart and Stop control the server. What is not possible right now is greyed out.
- "Console" opens the server in a new tab (chapter Console).
- "Files" opens the file manager for uploads and downloads.
- "Public Access" leads to the public access of this server.
- "Clone" creates a copy of the container (own chapter).

## The sections

The sections are listed on the left, numbered. Below them you see cluster, node, ID and your role. On a phone the sections become a row you swipe. Which sections appear depends on your role for this server:

- Overview: vCPU, RAM, storage and uptime with segment bars and details such as cluster, node, type, ID and status.
- Access & SSH: connection data, links and credentials.
- Resources & start: automatic start and expanding resources.
- Snapshots: take, roll back and delete snapshots of the server.
- Sharing: share the server with other users (only in "Share with friends").
- Danger zone: transfer ownership and delete the server, owner only.

## Snapshots

The Snapshots section shows at the top how many snapshots exist compared to the allowed number, the newest and the oldest one and how long they are kept. Below, every snapshot is a row with Created, Age, Type (automatic or manual) and whether the memory is included.

![The Snapshots section of a server.](../../frontend/public/help/en/dark/classic/snapshots.jpg)

<sub>The Snapshots section of a server.</sub>

- "Rollback" sets the server back to the snapshot, the bin deletes it. You confirm both right in the row.
- "Create snapshot" at the bottom right takes a new one, with memory if you like.

> [!TIP]
> The segment bars turn yellow from 70 % and red from 90 % usage. For VMs the used storage needs the QEMU Guest Agent.
