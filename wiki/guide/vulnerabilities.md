# Vulnerabilities

_Which security issues the pending updates fix, with CVSS, warning and mail._

> **Applies to:** Administrators

After every check the portal compares the pending packages online with OSV (osv.dev), the open vulnerability database with the security data of Debian and Ubuntu. Only vulnerabilities the pending update really fixes are counted. Only package names and versions leave the portal.

![Key figure "Vulnerabilities", CVSS on every row and the fixed CVEs per package.](../../frontend/public/help/en/dark/classic/vulnerabilities.jpg)

<sub>Key figure "Vulnerabilities", CVSS on every row and the fixed CVEs per package.</sub>

## Reading CVSS

- CVSS rates a vulnerability from 0 to 10: 9.0 and higher is critical (red), 7.0 and higher is high (yellow), below that medium or low.
- The row shows how many vulnerabilities the update fixes and the highest CVSS score. Opened, the column "Fixes" lists the CVEs per package; a click opens the description on osv.dev.
- A star at the score means: only a CVSS 4.0 rating exists, the score is estimated. "?" means: no rating published yet.
- Debian, Ubuntu and Proxmox VE (Debian) are checked. Packages of Proxmox itself (for example pve-manager) and VMs with dnf have no entries and show "—" or "not checkable".

## Install automatically

![At the bottom of the Updates page: install automatically, threshold and mail.](../../frontend/public/help/en/dark/classic/vulnerabilities-settings.jpg)

<sub>At the bottom of the Updates page: install automatically, threshold and mail.</sub>

1. At the bottom of the Updates page switch on "Install security updates automatically".
2. Choose the threshold: 7.0, 8.0 (default) or 9.0.
3. From now on, after the daily check at 5:00 the portal installs the updates of every system whose update fixes a vulnerability at or above the threshold, one after another.

> [!WARNING]
> Nothing is ever restarted automatically, not even for critical vulnerabilities. If a node needs a restart afterwards, you restart it yourself under Updates (always one node per cluster).

## Warning and mail

![The warning is at the very top of the dashboard under cluster health.](../../frontend/public/help/en/dark/classic/vulnerabilities-dashboard.jpg)

<sub>The warning is at the very top of the dashboard under cluster health.</sub>

- Dashboard: systems with a vulnerability at or above the threshold are listed in red under cluster health, either "install the update" or "restart required (security update)".
- Mail: after the daily check the administrators get a mail with the affected nodes, the highest CVSS score and a button that leads straight to the updates. It comes only once for the same finding; you can switch it off at the bottom of the Updates page.
- The mail needs SMTP to be set up (Settings, Email).

> [!TIP]
> Without internet access or if nothing should leave the portal: VULN_CHECK=0 switches the comparison off, PATCH_AUTO_INSTALL=0 locks the automatic installation.
