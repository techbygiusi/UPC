# Console and files

_Terminal, graphical console, Remote Desktop and file manager._

"Console" on a card or "Open console" on the detail page opens the server in a new browser tab, without any extra software. If the server is stopped, start it there with "Start machine".

- Containers and Linux servers: a terminal in the browser. With stored SSH credentials it signs in via SSH.
- VMs: the graphical console (VNC), i.e. the screen of the VM, e.g. for the installation.
- Windows VMs with Remote Desktop enabled: RDP for a smoother session.

## Files

"Files" on the detail page opens the file manager. Containers go through the Tiks, VMs through the QEMU Guest Agent or, without an agent, via SFTP with the stored SSH login.

Select several entries with the boxes; "Select all" is in the head of the list. On a computer, Ctrl click, Shift click, Shift with the arrow keys, Space and Ctrl A work too, and Esc clears the selection.

> [!TIP]
> Every console session is logged and shows up under Logs in "Console sessions".
