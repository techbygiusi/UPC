# Clone a server

_Quickly copy a container with the same size and the same SSH keys._

With "Clone" you turn one of your containers into a complete copy, e.g. web-01 into web-02 in no time. The copy has the same content, the same SSH keys and your credentials, but gets its own name, ID and IP address.

## How to clone a server

1. Open the server ("Details") and click "Clone" at the top.
2. Check the name of the copy. The next free name is suggested, e.g. web-02.
3. Set CPU cores, RAM and disk. The disk is at least as large as the original, the cluster limit is the maximum.
4. Optionally enter a new root password. Left empty, the copy keeps the password of the original.
5. In "Only for me" choose under "Network" Static IP (IP, subnet, gateway, DNS), DHCP or, when an IP pool is set, Portal pool. Bridge and VLAN stay those of the original.
6. Click "Create copy". You follow the progress like when creating a new server.

## Good to know

- A running server is copied from a short snapshot and keeps running. The snapshot is deleted automatically afterwards.
- If the storage cannot take snapshots, stop the server and clone it then.
- Public access, tasks, backups, schedules and sharing are not copied. Set them up again for the copy if needed.
- The copy is a server of its own with its own resources.
- Cloning is available for containers you created yourself. Virtual machines, apps from the App Store and servers shared with you cannot be cloned.

> [!TIP]
> If the original runs an application with a fixed address or licence, check its settings after cloning. The copy has a new IP address.
