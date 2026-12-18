# OrbitDesk — Team setup

## File inbox

Open File inbox in the sidebar and select a destination folder. The app remembers it. Enter a sender label, choose an expiry and either enter an eight-digit code or leave it blank to generate one. Click Create upload link. Both sides show progress, transfer speed and estimated time remaining per file. Keep the sender tab open for automatic retries after a connection interruption. To resume later, use the same tab, link, code and unchanged file. Retry checks the receiver's saved offset. Stopping the link, expiry or quitting the desktop app clears partial uploads. A completed file appears in the selected folder, with a numbered suffix if its name is taken. Copy the link and send the eight-digit code separately. Only people with both can upload. The label identifies the link and does not verify a person's identity. Inbox files are separate from project backups. Use the folder icon to locate a file, or Save as for a copy. Keep the app running and PC online. Stop link ends uploads while leaving received files available.

## Browser guest link for a teammate outside your office

Open the project → Team & reports → Browser guest link. Enter the guest name, choose an expiry, then click Create internet link. Use Copy link and send the entire link privately. If ngrok displays its introductory screen, confirm the address with the sender before continuing. Keep the host PC online with the desktop app running.

Guests need only a browser. They can read task titles, descriptions, dates, priorities, requester names and assignee names in the selected project and add tasks under the name you chose. Anyone who obtains the link has these rights. View task opens details. Pin keeps a task at the top in this browser for this link. Float task opens a snapshot in a floating window or pop-up.

Enable Upload attachments to let a guest send files directly to the host. Use Attach files in Add task, or View task → Attach files → Upload for an existing task. This permission works independently of viewing and editing. A task holds up to eight files. The link accepts up to 512 MB of new uploads.

Enable View & download attachments to share every task attachment in the project. Enable Edit tasks to allow edits to existing tasks. With both options on, guests can also edit supported XLSX cells and UTF-8 text files, and replace supported images and videos in the same format. Changes affect the host copy. Share only with trusted people. Guests cannot delete tasks or access private project notes or Git.

When a guest adds a task, edits it or changes a file, the host sees a clickable desktop alert. Select Open task to review it. Guest activity in the sidebar keeps changes in the local database across restarts. Opening a notification marks it read. Use Mark all as read to clear the unread count or Show older to browse earlier changes. The displayed name is the label you assigned to the link. Anyone using a forwarded link appears under the same name.

Stop link immediately revokes access to new requests. Quitting the app, disconnecting, restoring a backup or losing the tunnel can also end access. To share again create a new link. Only one browser link per project can be active. Task changes made in the browser reach the host database directly. Use Sync now separately if you also use shared folder sync with desktop users.

This feature requires a working ngrok account and agent on the host. Traffic passes through ngrok. The link is temporary.

## Share one project

1. In Windows, give trusted teammates read and write access to a dedicated private network folder. Use a different folder for each project. Keep it outside the source repository. All devices must access the same live folder with file locking. Independently synced folders can lose changes.
2. In Projects, open the project and choose Team & reports. Enter a unique display name and your role, browse to the folder and select Create shared project. You can type your own role. After joining, use Add role and the dropdown beside each name to change roles. These are labels for responsibilities. They do not restrict access.
   
   To host on Windows, create a separate empty folder per project. Right-click the folder, open Properties → Sharing → Share and grant only the intended Windows users Read/Write. Copy the network path shown by Windows, for example `\\TEAM-PC\ProjectTeam` if the share is named ProjectTeam. In Invite a teammate paste that same path and click Copy invite. Send the text only to invited teammates. Keep the host on and reachable on a trusted LAN or VPN. A GitHub URL does not share your task data.
3. Each teammate installs this version, creates an empty local project, then uses Team & reports → Join project with their own name and the same folder.
4. Finish any active focus session and select Sync now before editing and again after saving. This sends and receives tasks, files, project notes, changes, deletions and finished session durations. Simultaneous edits to one task create a conflict copy. Review both copies and keep the correct one.
5. Choose a team member under Assigned to. For an accurate report use the same spelling as their display name. Use a task's play button to track effort and stop the session when leaving it. Update the task status when finished.
6. Choose a report date to review assignments, completions, effort and activity. Export report saves text. Daily effort uses the start date of finished sessions and includes manual time. Totals follow the current assignee. The history shows the person syncing and status changes. Display names are self-reported.
7. Disconnect stops linking this local project. Remove access through Windows folder permissions. Disconnected devices can still retain previously synced copies. Shared files are unencrypted. Older attachment files can remain in the folder after a task is removed. Protect and back up the whole folder separately.

## Code and launches

Each person sets their own folder, credentials, commands and pull policy. Only use repositories you trust. Setup does not publish your code or push changes.

- Existing checkout — save its root in Launch & settings. GitHub shows origin and recent commits. Connect origin is available if origin is missing.
- New checkout — leave Project folder blank. In GitHub paste the HTTPS repository URL, select Clone & connect and choose an empty folder. Configure Git credentials locally first for private repositories. Never paste credentials into a URL.
- The GitHub tab checks origin when you open it. Check updates refreshes the comparison. Use the four cards to browse branch history, your commits by configured Git email, incoming commits or local-only commits. Select an author to filter, or search the commit message or short hash. Totals are limited to available history in a shallow clone. Pull latest applies fast-forward updates. Commit and push from your editor or Git as usual. Pull before Start work stops launch if a pull fails. Scheduled pulls run only while this app is running, including in the tray. Review your schedule after changing branches. Local edits or divergent history require manual review.
- Python — select + Python backend. For a project with backend/venv, use backend as Working directory and venv as Python virtual environment. Detect searches immediate subfolders. Browse also accepts a different environment folder. Enter only the server command, for example `python -m uvicorn main_customer:app --reload --port 8011`. Change the module and port to match your app. Add a separate command for each additional service. Save settings and choose Start work.
