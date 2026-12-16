# Sharing and danger zone

_Invite other users, hand over ownership, delete a server._

> **Applies to:** Mode "Share with friends"

In the "Sharing" section you invite other portal users to your server and decide exactly what they may do. Administrators cannot be invited.

1. Pick the user under "User".
2. Pick the role under "Role". Below it you see what the role allows.
3. Click "Invite user". The user gets an e-mail.

- View only: see status, metrics, links and logs.
- Operator: additionally start, stop and restart.
- Console operator: additionally console access.
- Resource manager: additionally grow resources and manage backups.
- Full access: everything the owner can do, except transfer or delete.

Under "Shared with" you change the role at any time or remove access with "Remove access".

## Danger zone

- Transfer ownership: you hand the server over completely to another regular user. You lose all access immediately.
- Delete container: removes the server from Proxmox and the portal. For safety you confirm right on the page. This cannot be undone.

> [!TIP]
> Only the owner can transfer or delete. Servers shared with you do not show the danger zone.
