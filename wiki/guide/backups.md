# Backups and snapshots

_Back up, restore and schedule regular backups._

Under "Backups" you choose the server or app at the top. Everything below applies to that choice.

![Selection, key figures and the two instant actions.](../../frontend/public/help/en/dark/classic/backups.jpg)

<sub>Selection, key figures and the two instant actions.</sub>

## Backup or snapshot?

- Backup: a complete copy on separate storage. Safe even if the server itself has problems, takes a while.
- Snapshot: a quick restore point right on the server, ideal before an update. Old snapshots are removed automatically.

## The key figures

- Backups and snapshots: existing ones against the allowed number and how many days they are kept.
- Backup storage: where the backups are stored.

"Create snapshot" and "Start backup" save right away.

## Schedule, snapshots and backups

1. Choose the schedule under "Recurring backup schedule". Only schedules the administrator allows for the cluster are offered.
2. Set the time, for weekly the weekday, for monthly the day of the month.
3. Click "Save schedule". "Remove schedule" stops the regular backups.

- "Restore" overwrites the current state with the backup or snapshot. You confirm right in the row.
- The bin deletes for good. Backups marked "Protected" cannot be deleted.

> [!TIP]
> Regular backups are set up here only, not under Tasks.
