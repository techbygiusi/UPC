# Notifications and network

_E-mails on outages and which servers reach each other._

![Notifications and network.](../../frontend/public/help/en/dark/classic/settings-notifications.jpg)

<sub>Notifications and network.</sub>

## Notifications

- Service offline: an e-mail when one of your services stops running.
- Service online again: an e-mail as soon as it runs again.
- Maintenance announcements: an e-mail when maintenance is planned.
- "Save" applies the switches, "Send test email" checks that e-mails arrive.

## Network

Every server and app is isolated by its own firewall. Here you decide which of them may reach each other:

- Connect own servers: your containers and VMs reach each other.
- Connect own apps: your apps from the App Store reach each other.
- Connect servers and apps: your servers and apps reach each other in both directions.
- After "Save" the firewall rules are updated within about a minute.

> [!TIP]
> If the test e-mail does not arrive, check your spam folder.
