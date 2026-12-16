# Public Access

_Make servers and apps reachable from the internet under their own address._

Public Access makes a service of your server or app reachable from the internet, without opening ports or setting up certificates yourself. The administrator sets it up per cluster.

![Pick a server and add an entry.](../../frontend/public/help/en/dark/classic/public-access.jpg)

<sub>Pick a server and add an entry.</sub>

## Choose a server or app

At the top you choose the server or app. Next to it are cluster, public domain and IP address. "Server details" opens the detail page.

## Add public access

- Website: a web service with automatic HTTPS at https://hostname.domain.
- TCP and UDP: a port, e.g. for databases, game servers or VPN. You also enter the public port.
- Domain and hostname form the address, the internal port is the port of your service, e.g. 80. The allowed ports are listed below.
- Backend protocol (website): HTTP for normal web servers, HTTPS if your service speaks HTTPS itself.
- Health check: only forwards while your service answers. If it is off, the entry shows "No health check".

1. Choose the server or app.
2. Choose the kind, e.g. Website.
3. Enter the hostname, e.g. "shop", and check the internal port.
4. Click "Add public access". After a short while the entry shows "Active".

## Active public access

Each entry is listed with address, internal target and status. "Open" opens the page, "Copy" copies the address, "Edit" changes hostname, ports and health check, "Remove" asks right in the row.

> [!TIP]
> Status "Error": is the service running and listening on the internal port? For HTTPS services set the backend protocol to HTTPS.
