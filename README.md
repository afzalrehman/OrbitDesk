<div align="center">
  <img src="build/icon.png" width="88" alt="OrbitDesk icon">
  <h1>OrbitDesk</h1>
  <p><strong>Plan your day across projects. Keep the task you’re working on in sight.</strong></p>
  <p>A Windows desktop app for personal planning, focused work and small teams.</p>
  <p><a href="https://github.com/afzalrehman/OrbitDesk/releases/latest/download/OrbitDesk-Setup-x64.exe"><strong>Download for Windows x64</strong></a> · <a href="https://github.com/afzalrehman/OrbitDesk/releases/latest/download/OrbitDesk-Portable-x64.zip">Portable ZIP</a> · <a href="#quick-tour">Watch the tour</a> · <a href="CONTRIBUTING.md">Contribute</a></p>
</div>

![OrbitDesk dashboard with weekly completions, task status and project filters](docs/overview.png)

## Get started

1. Download the [latest release](https://github.com/afzalrehman/OrbitDesk/releases/latest). Run **OrbitDesk-Setup-x64.exe**, or extract the entire portable ZIP and open **OrbitDesk.exe**.
2. Go to **Projects → New project**. Give it a name, a color and a daily focus goal.
3. Open the project and choose **Add task**. Set a date, priority and estimate. Add screenshots or a spreadsheet if you need them.
4. Open **Dashboard → My Tasks**. Drag a task to Tomorrow to reschedule it, or choose **Complete** to move it out of the queue.
5. Select a project and task in the top bar, then choose **Start Focus**. Review your progress on **Overview**.

The Windows binaries are unsigned. Windows may show a publisher warning. Verify the download against the release’s SHA256SUMS.txt with `Get-FileHash .\OrbitDesk-Setup-x64.exe` in PowerShell. Before updating, save edits and verify a backup. Setup closes the running app, including the tray window.

## Updating OrbitDesk

**Using 1.0.0?** Download and run the [Windows installer](https://github.com/afzalrehman/OrbitDesk/releases/latest/download/OrbitDesk-Setup-x64.exe) once to get the updater. Keep your existing profile. Save unfinished work and check your backup first.

From 1.1.0 onward, the Windows app checks this public GitHub repository for stable releases shortly after launch and every six hours. Open **Settings → Check for updates** to check now. The request includes your OrbitDesk version. It does not upload your projects.

- Choose **Update & restart** when ready. Save any edits and stop important transfers first. Active links and project commands close during installation.
- OrbitDesk checks the installer's size and SHA-256 against GitHub's release metadata and verifies an encrypted safety copy of your saved data and task attachments before running setup. If verification fails, installation stops. Look for **Safety copy** in backup history. Keep the recovery key safe.
- Portable users can follow the release link to extract the latest ZIP into a fresh folder. Automatic installation is for installed Windows copies only.

## Quick tour

<p align="center">
  <a href="https://github.com/afzalrehman/OrbitDesk/releases/download/v1.1.0/OrbitDesk-English-Tour.mp4"><img src="docs/english-tour.jpg" width="320" alt="Download the OrbitDesk product tour with English narration and captions"></a>
</p>

**[Download the English video tour](https://github.com/afzalrehman/OrbitDesk/releases/download/v1.1.0/OrbitDesk-English-Tour.mp4)** · 2 min 30 sec · MP4 · 12 MB · English captions

See how to launch a frontend and backend together, check incoming commits, plan the day, and pin a bug report above your editor. The tour also covers guest access, file transfers, reports and backups. All projects shown are fictional.

[Watch in your browser on Muhammad Afzal’s portfolio](https://muhammadafzal.site/#orbitdesk)

## A day in OrbitDesk

| Plan across projects | See what’s due |
| --- | --- |
| [![Project cards in light mode](docs/light.png)](docs/light.png) | [![My Tasks with overdue, today, tomorrow and upcoming sections](docs/today.png)](docs/today.png) |
| Open a project to keep tasks, notes and launch commands together. | Reorder work, reschedule it or mark it complete from one queue. |
| **Move work on the calendar** | **Review the workload** |
| [![Calendar and daily agenda](docs/calendar.png)](docs/calendar.png) | [![Task breakdown by requester and priority](docs/breakdown.png)](docs/breakdown.png) |
| Select a date to see its agenda. Drag tasks between days. | Filter by project, requester or assignee and compare progress. |

### Keep the details close

- **Pin several tasks** above other windows. Zoom and pan screenshots, switch to fullscreen and return to the same view later.
- **Attach evidence** such as recordings, logs and Excel workbooks. Use the built-in editor for supported sheets or open them in desktop Excel when available.
- **Launch a workspace** with an editor, URLs and project commands. Review commands, working folders and Git pull settings before running anything from a repository.
- **Share selectively** with a temporary browser guest link, a private shared folder or a code-protected File inbox. Internet links require ngrok and the host PC to stay online. Read the [sharing guide](TEAM.md) first.

## Your data

Projects live on your PC. Check **Settings** for active-window tracking, reminders and focus alerts. Window titles can contain sensitive information. Review exported reports before sharing them.

Set a backup folder, daily time, change backups and retention in **Settings**. Keep the recovery key separately and maintain a copy off the PC. Files received in the File inbox need their own backup. See the [desktop guide](GUIDE.md) for more workflows.

## Build and test

On Windows x64 with Node.js 22.13+ (22.x), npm and Git installed, run the following from the repository root.

```powershell
npm ci
npm run build
npm test
npm start
```

Use `npm run dev` for development, `npm run test:desktop` for desktop checks and `npm run dist:win` for packaging. The installer build requires the .NET Framework 4.x C# compiler. Generated files go in `release/`. The legacy package identifier keeps existing user profiles connected.

## Join the project

[Report a bug](https://github.com/afzalrehman/OrbitDesk/issues/new/choose) · [Suggest a feature](https://github.com/afzalrehman/OrbitDesk/issues/new/choose) · [Browse releases](https://github.com/afzalrehman/OrbitDesk/releases)

Small improvements are welcome. Try a documentation fix, keyboard accessibility improvement or regression test. Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. Use [private reporting](SECURITY.md) for security issues.

OrbitDesk is **source-available** under the [OrbitDesk license](LICENSE). You may use the app and contribute improvements here. Publishing a renamed version or redistributing a separate product requires written permission.
