# Resources & start

_Automatic start and expanding CPU, RAM and storage._

## Automatic start

The switch "Start automatically on node boot" decides whether Proxmox starts the server again after the node restarts (e.g. after maintenance). If it is off, the server stays stopped until you start it yourself.

## Expand resources

- CPU, RAM (GB) and storage (GB) can only be increased, never reduced.
- Below each field you see the current value and the cluster maximum.
- "Apply resources" at the bottom right applies the new values.

> [!TIP]
> Extra storage is assigned immediately. In VMs you have to grow the partition in the operating system yourself.
