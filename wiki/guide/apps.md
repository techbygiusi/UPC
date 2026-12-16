# Manage apps

_Open, update, configure and delete installed apps._

"Apps" lists every app you installed from the App Store. "Install app" leads to the App Store.

![Installed apps with update state and auto-update.](../../frontend/public/help/en/dark/classic/apps.jpg)

<sub>Installed apps with update state and auto-update.</sub>

- Name, status (e.g. Ready), hostname and cluster.
- "Open" opens the app in the browser. If an app still waits for its setup, the button says "Setup" or "App details".
- The line below shows the update state. "Check" looks for updates right away.
- "Auto-update" checks daily between 3 and 6 am and updates automatically.

## The menu of an app

- Restart and Stop control the container of the app.
- App details opens the detail page of the container with access, resources and sharing.
- Public Access, Logs, Console and Files lead to that page or open the tool.
- Settings changes the values of the app and restarts it afterwards.
- Installation log shows every step of the installation or the last update.
- Delete app removes the app with its container and all data. You confirm right in the row.

## App details

A click on the row opens the detail page of the app. The first section "App" shows the address, the status, the update state with "Check now", the switch for automatic updates and the installation date. "Container" and the other sections work like for a server (chapter Server details).

![The detail page of an app with the App section.](../../frontend/public/help/en/dark/classic/app-detail.jpg)

<sub>The detail page of an app with the App section.</sub>

## App logs

"Logs" in the menu of an app shows the output of its services. Choose how many lines you want to see. "Auto refresh" reloads the logs continuously, "Copy" puts them on the clipboard.

![The logs of an app.](../../frontend/public/help/en/dark/classic/app-logs.jpg)

<sub>The logs of an app.</sub>

> [!TIP]
> If an app says "not responding yet", it is still starting. Some apps need a few minutes after the installation.
