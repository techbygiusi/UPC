# Tasks

_Run updates, restarts and your own scripts on a schedule._

Tasks run updates, restarts or your own scripts on your servers automatically, e.g. every Sunday at 4 am.

![The list of tasks.](../../frontend/public/help/en/dark/classic/tasks.jpg)

<sub>The list of tasks.</sub>

- Each row shows name, status of the last run, machine, action and schedule as well as the next and last run.
- The chips All, Active, Paused and Failed filter the list.
- "Run" starts the task right away, regardless of the schedule.
- The three dots open History, Edit, Pause or Activate and Delete.

## New task

![The "Create task" dialog.](../../frontend/public/help/en/dark/classic/tasks-editor.jpg)

<sub>The "Create task" dialog.</sub>

1. Click "Create task".
2. Enter a name and choose the machine. The chips below create the same task on further machines.
3. Choose the action: Updates, Reboot or Own script.
4. Choose the schedule: Once, Daily, Weekly or Monthly, plus day and time. The next run is shown below.
5. For updates optionally switch on "Restart if required".
6. Save at the bottom right.

Below the action you see how the task reaches the machine: for containers through the Tiks, for VMs through the QEMU Guest Agent or via SSH with the stored credentials.

## History

On the left every run with time, status and trigger (Schedule or Manual), on the right the output of the chosen run.

> [!TIP]
> Regular backups are set up under Backups.
