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
- Public Access, Console and Files lead to that page or open the tool.
- Settings opens the app details with the settings and logs of the app.
- Installation log shows every step of the installation or the last update.
- Delete app removes the app with its container and all data. You confirm right in the row.

## App details

A click on the row opens the detail page of the app. The first section "App" shows the address, the status, the update state with "Check now", the switch for automatic updates and the installation date. "Container" and the other sections work like for a server (chapter Server details).

![The detail page of an app with the App section.](../../website/guide-shots/app-detail.jpg)

<sub>The detail page of an app with the App section.</sub>

## Settings and logs of the app

Further down in the "App" section are the settings of the app. "Save & restart" applies changed values, "Export config" downloads them. Below, "Logs" shows the output of its services: choose how many lines you want to see, "Auto refresh" reloads continuously, "Copy" at the bottom right puts everything on the clipboard. You delete an app under Danger zone.

![Settings and logs of an app.](../../frontend/public/help/en/dark/classic/app-logs.jpg)

<sub>Settings and logs of an app.</sub>

> [!TIP]
> If an app says "not responding yet", it is still starting. Some apps need a few minutes after the installation.
