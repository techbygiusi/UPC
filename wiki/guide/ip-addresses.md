# IP addresses

_Which addresses are used in your networks, with servers and your own devices._

> **Applies to:** Mode "Only for me"

The IP addresses page exists in "Only for me" mode. It shows per network which addresses are in use. Your servers are added by themselves, devices such as a router, printer or NAS you enter yourself.

![Networks on the left, occupancy and list of the selected network on the right.](../../frontend/public/help/en/dark/classic/ip-addresses.jpg)

<sub>Networks on the left, occupancy and list of the selected network on the right.</sub>

- On the left are the networks with their count and a segment bar. UPC detects mask and gateway from the network configuration of the nodes and guests, shown at the top right ("Detected · Proxmox config").
- The grid shows every address of the network as a square: used, gateway or free. A click shows the address, a free one can be added right away.
- The list below can be searched (IP, name, note) and filtered by All, Linked (servers from Proxmox) and Manual. A click on the IP copies it.
- "Add IP" creates your own device, optionally with machine, subnet mask, gateway and note. Use "⋯" to edit or delete an entry.

> [!TIP]
> You switch the page on or off under Settings › Appearance › Features.
