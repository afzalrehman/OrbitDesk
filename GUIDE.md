# OrbitDesk

A Windows desktop app for planning work across projects, tracking focus time, and sharing tasks and files. Built with Electron, React and TypeScript.

## Quick start

Use the Windows installer or extract the entire portable ZIP before opening `OrbitDesk.exe`. The first launch includes sample projects. Open **Projects** to create your own, or **Dashboard → My Tasks** to review pending work. The project task list opens on **Pending**. Switch to **Done** for completed tasks.

## Data and sharing

Projects and settings are stored on your PC. **Settings** controls active app and window title tracking. Review window titles, attachment contents and project commands before sharing reports or backups. Email features use your configured mail provider. Git checks contact your configured remote. Enable automatic pulls and launch commands only for repositories you trust.

**Team & reports** creates a temporary browser link using a configured ngrok agent. Anyone with the link can view project tasks and add new ones. File access and editing are optional. **File inbox** has a separate upload link and eight-digit code. Send the code separately. Both links require the host app to stay running and online. See the [sharing guide](TEAM.md) for setup, permissions and transfer limits.

## Key Features
- **Project & Task Manager**: Create unlimited projects with colors & daily targets, manage prioritized tasks (`Todo / In Progress / Done`), and start focused sessions in one click.
- **Exact Start–End Time Tracking**: Live persistent stopwatch bar (`Focus` & `Pomodoro` modes), manual session logging, and CSV export.
- **Activity and idle tracking** records the active app and window title every 15 seconds when enabled. An adjustable idle timer can stop focus sessions.
- **System Tray Support**: Minimizes cleanly to the Windows system tray with live session status and quick actions.
- **Automated End-of-Day Email Reports**: Built-in `nodemailer` scheduler sends a rich HTML summary (total time, project breakdown, exact Start–End timeline, completed tasks) at your chosen daily time.

## Development

Use Windows, Node.js 24 and npm. Run these commands in the project folder.

```bash
npm ci
npm run dev
```

## Windows desktop app

After installing dependencies, use `npm start` to build and open the Electron desktop app. Use `npm run dist:win` to build the per-user Windows installer and a no-install ZIP in `release`. Save unfinished edits before updating. Setup asks the installed app to quit automatically, including when hidden in the tray. After eight seconds it closes remaining app processes in the same session and installation folder. Windows may ask for administrator approval if the old app was elevated. Silent installs fail without prompting if access is denied. Building the installer requires the Windows .NET Framework 4.x C# compiler. To use the ZIP, extract the whole archive and open OrbitDesk.exe from the extracted folder.

Open **Dashboard → My Tasks** for pending tasks due today or overdue across all projects. Tasks assigned to **Me** appear here. The **Include unassigned** option is on by default and can be turned off. Click **Complete** to mark a task done, or click its title to open it in the project. For today’s and overdue tasks, click **Tomorrow** to move the due date to the next day, or use the calendar icon to pick a different date.

Open **Projects**, select a project, and add tasks from its **Tasks** tab. Save ideas, future features, and handoff notes in the project's **Notes** tab. The notes stay with that project and are included in backups.

Use **Requested by** in the task editor to record who sent the task. Use **Assigned to** for the person responsible, or **Assign to me** to record the assignee as **Me**. Project tasks can be filtered by requester, assignee, priority, and status. **Pending** includes To do and In progress. **Task breakdown** groups tasks by project and either requester or assignee. Click a pending or completed count to open the matching project tasks. Its project share is the number of matching tasks divided by all tasks in that project. Priority mix and completion are percentages of the matching tasks in each row. Tasks without a requester appear as **Not specified**, and tasks without an assignee appear as **Unassigned**.

Use the pin icon beside a task or **Pin to screen** in the task editor to open a movable, always-on-top window for each task you pin. Each window has its own task details, attachments, status controls, and link back to its task editor. Open an image preview and drag a saved image into a window that accepts file drops, or use **Copy image** and paste. Scroll the mouse wheel over the preview to zoom. When the image is larger than the preview, drag to pan or hold **Shift** while dragging to attach it in another app. Use **Fit image** to reset. In a pinned image preview, double-click the image to toggle fullscreen. Each image keeps its own zoom and position when you use Previous or Next. The pinned preview and fullscreen remember their views independently on this PC. Pin the task again after closing its window or restarting the app to reopen its last viewed image in the pinned preview. The **Fullscreen** button and **Esc** are also available. Pinning the same task again brings its existing window forward. On restart, the app reopens the pins that were still open and restores the position and size of each window. If a display is unavailable, it moves those pins onto an available display. Use the optional Work order field (1, 2, 3) to sort tasks in the project, My Tasks, and Calendar. In a project or My Tasks, drag a task by its handle or focus the handle and press Up or Down. While dragging a project task, hover over Previous or Next to open the adjacent page and drop above or below a task. Hold the pointer near the upper or lower edge of the visible project, Today, or Overdue list to scroll while dragging. A quick drop on Previous or Next moves it to the adjacent page boundary. Reordering preserves the relative positions of tasks hidden by filters and updates the shared work order shown in My Tasks. Today, Tomorrow, and Overdue save their visible tasks in numbered order independently. Drop a task from Tomorrow, Overdue, or Upcoming into Today, or drop a task from Today, Overdue, or Upcoming into Tomorrow, to reschedule it and save its place. Upcoming groups tasks by date. Choose any date after Tomorrow to show it, then drop a task from Today, Tomorrow, Overdue, or another Upcoming date onto a row to place it, or onto the date heading to append it. The dashboard compares today and yesterday by completion date. Its seven-day task performance report supports a project filter and CSV export. New tasks default to the selected date or today. Clear the date when editing to leave a task unscheduled. **Calendar** groups scheduled tasks by project and opens each project filtered to the day you chose. Drag an agenda task onto a date to place it after the tasks already scheduled that day. Hover over a month arrow while dragging to reach another month.

For one-click development startup, open **Launch & settings** and choose the project folder. Add one command for each service, then save the settings. For example, add `python -m uvicorn main:app --reload` in `backend` and `npm.cmd run dev` in `frontend`. Commands run in parallel using PowerShell. For a Python command, choose its virtual environment folder, or enter a path relative to that command’s working directory. Folder names such as `venv`, `.venv`, and custom names are supported. Add one workspace URL row per service. **Start work** launches them and starts the focus timer. **Command output** shows errors and logs and lets you stop the processes.

Use **Open workspace** under **Launch & settings** to choose Cursor, VS Code, Antigravity, File Explorer, or an app you save with **Add app**. You can also open the project's browser links from the chooser. Each task has a description with a **Bullets** tool and a formatted preview. The title bar and **Settings → Appearance** switch between light and dark themes and remember your choice.

Attach screenshots, MP4/WebM screen recordings, and LOG/TXT/JSON files from a task’s **Attachments** gallery. Browse, drag files onto the gallery, or paste a screenshot and save the task. Open an attachment for an image preview, video player, or log viewer. Each task can hold eight files. Limits are 10 MB per image, 100 MB per video, 5 MB per log, and 120 MB per save.

Open **Settings → Backup & restore** to save an encrypted backup file or connect a mailbox with your email address, SMTP server, and SMTP password or app password. Email backups go to the connected address. Daily sending is optional and runs while the app is open, including in the tray. Larger emails arrive as numbered parts. For a complete restore, download every part from the same backup and select all of them at once. Keep the backup passphrase separately, then enter it on the new Windows installation before choosing **Restore backup**. The backup includes app records, launch settings, and task attachments. Email credentials and project source folders stay out of the archive.

Run `npm test` for the data migration, task image persistence, workspace app, and analytics tests. On Windows, `npm run test:desktop` checks the calendar and the single-click launch and stop flow with two temporary local services.

### Local backup schedule on Windows

Open Settings → Backup & restore → Automatic local backups. Choose a local folder, select the daily time in Windows local time, and enable either or both switches. Use Save schedule to apply changes. Both switches off pauses the Windows task. While signed in, the task works independently of the app. Windows can catch up after a missed run at sign-in. The PC must be awake to run at the requested time.

Daily snapshots end in -daily.dmrbackup. The 15-minute option refreshes a separate dated archive when app data changes. Enable **Keep latest backups** to limit the combined number of daily and 15-minute backups in the selected folder. The limit is off by default. Monitor free space. Use Recovery key folder to find passphrase.txt and keep a private copy separately from the archives. To recover, use Restore backup with that passphrase. Use an external drive for protection against SSD failure.

### Backup history and task completion

Settings → Backup & restore → Backup history lists available local archives by file modification time, newest first. Restore immediately replaces live projects, tasks, notes, attachments and focus history, stops project commands and reloads the dashboard. The app first writes a safety archive with the local recovery key. Choose that safety copy to undo a restore. For an archive with a separate password use Restore backup. Select individual backups or use **Select shown** and **Delete selected** to move reviewed files to the Recycle Bin. Keep your recovery key separate from these files.

Select Done when adding or editing a task. Completed on uses local time and can be set independently of the scheduled date. Yesterday keeps the selected time. Reopening a task clears its completion timestamp.

### Task files and dashboard

Attach Excel files (.xlsx, .xls, .xlsm, .xlsb) or CSV files up to 25 MB each by dropping them into the gallery or choosing Attach files. Select a workbook and use Save file to open your copy in Excel. The gallery previews CSV text. Scheduled and Completed are separate columns. Completion times use the local time zone.

On Overview, choose a project to filter the seven-day task chart, current status ring and CSV export. Select the day number below a bar to move the reporting window. The Today and Yesterday cards always refer to the current local calendar. Focus and screen time cover all projects.

### Calendar and desktop alerts

Calendar displays open, completed and overdue work for the selected month. Select a day to inspect its agenda. Click a task title to edit it, or drag the handle onto another day. Hover over the month arrows while dragging to move across months.

Settings includes independent switches for the daily briefing and app alerts. Save alert settings to apply changes. The briefing appears once per local day at Windows sign-in or first use, with a check after waking or unlocking. Leave sign-in launch enabled for automatic startup. Preview briefing is available anytime.

App alerts match comma-separated text in the foreground process name or window title while OrbitDesk runs, including in the tray. Choose always or focus sessions only. Monitoring checks every two seconds during active use and warns on entering a match, with a one-minute cooldown per keyword. These are dismissible reminders. They do not block apps or read browser URLs. Turning off activity logging still allows these in-memory checks if alerts are enabled.
