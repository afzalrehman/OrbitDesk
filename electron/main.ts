import { app, BrowserWindow, shell, clipboard, dialog, globalShortcut, ipcMain, Menu, nativeImage, Notification, powerMonitor, Tray } from "electron";
import path from "path";
import { registerUpdates } from "./updates";
import { registerLocalSchedule } from "./localSchedule";
import { cleanImageDrags, startImageDrag } from "./imageDrag";
import { PinnedTaskWindows } from "./pinnedTask";
import { BackupService, type MailConnection } from "./backupService";
import { LocalDatabase, todayDateString } from "./db";
import fs from "node:fs";
import { dailyCounts, DistractionMonitor } from "./reminderLogic";
import { showReminder } from "./reminderWindow";
import { getActiveWindowWindows, stopDetector } from "./activeWindow";
import { sendDailyReportEmail } from "./emailReporter";
import { getProjectGitStatus, runCommandInTerminal } from "./devTools";
import {FileInbox} from "./fileInbox";
import {GuestLinks} from "./guest";
import {ExcelBridge,findExcel} from "./excelBridge";
import {RepoManager} from "./repoManager";
import {team} from "./team";
import { editors, findEditor, isEditorId, openWorkspaceTarget, type WorkspaceApp } from "./workspaceApps";
import { forgetWorkspace, startCommands, stopAllCommands, stopCommands, workspaceStatus } from "./projectLauncher";

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let db: LocalDatabase;
let backups: BackupService;
let pinnedTask: PinnedTaskWindows;
let isQuitting = false;

const isDev = !app.isPackaged && app.commandLine.hasSwitch("dev-renderer");
let stoppingCommandsForQuit = false;
let initialized = false;

function showDashboard() {
  if (!initialized || isQuitting || stoppingCommandsForQuit) return;
  if (!mainWindow || mainWindow.isDestroyed()) createWindow();
  if (mainWindow?.isMinimized()) mainWindow.restore();
  mainWindow?.show();
  mainWindow?.focus();
}

function createWindow() {
  Menu.setApplicationMenu(null);
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 1000,
    minHeight: 680,
    frame: false,
    autoHideMenuBar: true,
    backgroundColor: "#0a0e17",
    title: "OrbitDesk",
    icon: path.join(app.getAppPath(), "build", "icon.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event) => event.preventDefault());

  mainWindow.on("maximize", () => {
    mainWindow?.webContents.send("window:maximized", true);
  });
  mainWindow.on("unmaximize", () => {
    mainWindow?.webContents.send("window:maximized", false);
  });

  if (isDev) {
    mainWindow.loadURL("http://localhost:5175");
  } else {
    mainWindow.loadFile(path.join(__dirname, "../dist/index.html"));
  }

  // WM_APP + 68 from build/CloseForUpdate.cs also reaches the hidden tray window.
  if (process.platform === "win32") {
    mainWindow.hookWindowMessage(0x8044, () => {
      if (!stoppingCommandsForQuit) setImmediate(() => app.quit());
    });
  }

  mainWindow.on("close", (e) => {
    if (!isQuitting) {
      e.preventDefault();
      mainWindow?.hide();
    }
  });
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(app.getAppPath(), "build", "icon.png"));
  tray = new Tray(icon.resize({width: 20, height: 20}));
  tray.setToolTip("OrbitDesk — Focus Tracker");

  const rebuildMenu = () => {
    const active = db.getActiveSession();
    const menu = Menu.buildFromTemplate([
      {
        label: active ? `Focusing: ${active.project_name}` : "Status: Idle",
        enabled: false,
      },
      { type: "separator" },
      {
        label: "Open Dashboard",
        click: showDashboard,
      },
      ...(active
        ? [
            {
              label: "Stop Active Session",
              click: () => {
                db.stopSession(active.id);
                mainWindow?.webContents.send("session:event", { type: "stopped" });
              },
            },
          ]
        : []),
      {
        label: "Send Today's Email Report",
        click: async () => {
          try {
            const res = await sendDailyReportEmail(db);
            new Notification({ title: "Daily Report", body: res.message }).show();
          } catch (err: any) {
            new Notification({ title: "Email Error", body: String(err?.message || err) }).show();
          }
        },
      },
      { type: "separator" },
      {
        label: "Quit",
        click: () => {
          app.quit();
        },
      },
    ]);
    tray?.setContextMenu(menu);
  };

  tray.on("click", showDashboard);

  rebuildMenu();
  setInterval(rebuildMenu, 10000);
}

function showDailyReminder(preview=false) {
  const today=todayDateString();
  const file=path.join(app.getPath("userData"),"last-daily-reminder.txt");
  if(!preview){
    if(!db.getSettings().daily_reminder || (fs.existsSync(file) && fs.readFileSync(file,"utf8")===today))return;
  }
  const counts=dailyCounts(db.listTasks());
  showReminder("Your daily briefing",counts.pending+" pending today  ·  "+counts.overdue+" overdue\n"+counts.completed+" completed yesterday",true);
  if(!preview)fs.writeFileSync(file,today);
}

function startBackgroundTrackers() {
  const isolated=app.commandLine.hasSwitch("user-data-dir") || !app.isPackaged;
  const monitor=new DistractionMonitor();
  let checking=false;
  const briefing=(startup=false)=>{
    if(!isolated && !isQuitting && (startup || powerMonitor.getSystemIdleTime()<120)){
      try{showDailyReminder();}catch(e){console.warn("Daily briefing unavailable",e);}
    }
  };
  if(!isolated){
    setTimeout(()=>briefing(true),2500);
    powerMonitor.on("unlock-screen",()=>setTimeout(briefing,2000));
    powerMonitor.on("resume",()=>setTimeout(briefing,3000));
    setInterval(briefing,60000);
  }
  setInterval(async()=>{
    if(checking || isQuitting || isolated)return;
    checking=true;
    try {
      const settings=db.getSettings();
      const active=settings.distraction_alerts_enabled && (!settings.focus_alerts_only || !!db.getActiveSession());
      if(!active || !settings.distraction_keywords.trim() || powerMonitor.getSystemIdleTime()>=60){
        monitor.check(null,"");
        if(!settings.track_active_window)stopDetector();
        return;
      }
      const win=await getActiveWindowWindows();
      if(!win || isQuitting || !db.getSettings().distraction_alerts_enabled)return;
      const hit=monitor.check(win,settings.distraction_keywords);
      if(hit){
        const project=db.getActiveSession()?.project_name;
        const message=hit+" is active. "+(project?"Return to "+project+" when you are ready.":"You added this app or site to your focus alerts.");
        showReminder("Focus reminder",message);
        mainWindow?.webContents.send("session:event",{type:"distraction",message});
      }
    }catch(e){console.warn("Local focus reminder failed",e);}
    finally{checking=false;}
  },2000);


  // Activity logging and idle checks keep their original 15-second cadence.
  setInterval(async () => {
    try {
      const settings = db.getSettings();
      const activeSession = db.getActiveSession();
      const idleSeconds = powerMonitor.getSystemIdleTime();

      // Auto-stop active session if idle exceeds threshold
      if (activeSession && settings.idle_threshold_minutes > 0) {
        if (idleSeconds >= settings.idle_threshold_minutes * 60) {
          db.stopSession(activeSession.id, activeSession.notes || "Auto-stopped due to inactivity");
          mainWindow?.webContents.send("session:event", {
            type: "idle-stopped",
            message: `Session paused after ${settings.idle_threshold_minutes}m of inactivity.`,
          });
          new Notification({
            title: "Focus Session Auto-Stopped",
            body: `Stopped "${activeSession.project_name}" after ${settings.idle_threshold_minutes} min idle.`,
          }).show();
          return;
        }
      }

      // Record active foreground app + check distraction blocker + auto-rules
      if (settings.track_active_window && idleSeconds < 60) {
        const win = await getActiveWindowWindows();
        if (win && win.appName) {
          // Match Auto-Rule if no active session is running
          const matchedRule = !activeSession ? db.matchAutoRule(win.appName, win.windowTitle) : null;
          const resolvedProjectId = activeSession?.project_id ?? matchedRule?.project_id ?? null;

          db.recordAppActivity({
            session_id: activeSession?.id ?? null,
            project_id: resolvedProjectId,
            app_name: win.appName,
            window_title: win.windowTitle.slice(0,180),
            duration_seconds: 15,
          });

        }
      }
    } catch {
      // Non-fatal background tick
    }
  }, 15000);

  // 2. Automated End-of-Day Email Report scheduler (checks every 60 seconds)
  setInterval(async () => {
    try {
      const settings = db.getSettings();
      if (!settings.email_enabled || !settings.email_send_time) return;

      const today = todayDateString();
      if (settings.last_report_sent_date === today) return;

      const [targetH, targetM] = settings.email_send_time.split(":").map(Number);
      const now = new Date();
      if (now.getHours() > targetH || (now.getHours() === targetH && now.getMinutes() >= targetM)) {
        const res = await sendDailyReportEmail(db, today);
        if (res.ok) {
          new Notification({
            title: "OrbitDesk Report Sent",
            body: res.message,
          }).show();
        }
      }
    } catch (err) {
      console.error("[EOD Email Scheduler]", err);
    }
  }, 60000);
}

function registerIpcHandlers() {
  ipcMain.handle("guest:activity",(event,id,through)=>{
    if(event.sender!==mainWindow?.webContents)throw Error("Dashboard only.");
    return db.guestActivity(id,through===true);
  });
  const inbox=new FileInbox(path.join(app.getPath("userData"),"File inbox"),file=>{
    mainWindow?.webContents.send("session:event",{type:"inbox",message:file.sender+" sent "+file.name});
    showReminder("New file · "+file.sender,file.name,false,()=>{
      showDashboard();mainWindow?.webContents.send("session:event",{type:"inbox-open"});
    },"Open inbox");
  },transfer=>mainWindow?.webContents.send("inbox:progress",transfer));
  const guests=new GuestLinks(db,(message,activity)=>{
    const activityId=activity?db.recordActivity(activity):undefined;
    pinnedTask.refresh(activity?.taskId);
    mainWindow?.webContents.send("session:event",{type:"task-updated",message,activity});
    if(!activity)return;
    const {guest,project,title,action,taskId,projectId,created}=activity;
    const short=(s:string,n:number)=>s.replace(/[\r\n\t]/g," ").slice(0,n)+(s.length>n?"…":"");
    showReminder(short(guest,15)+" · "+short(project,20),short(action,52)+"\n"+short(title,48),false,()=>{
      showDashboard();
      if(activityId){
        db.guestActivity(activityId);
        mainWindow?.webContents.send("session:event",{type:"activity-read"});
      }
      const current=db.getPinnedTask(taskId)?.task;
      if(current?.project_id===projectId&&current.created_at===created){
        mainWindow?.webContents.send("pinned-task:show-in-project",projectId,taskId);
      }else mainWindow?.webContents.send("session:event",{type:"task-unavailable",message:"This task is no longer available."});
    });
  },undefined,inbox);
  ipcMain.handle("inbox:manage",async(event,action,input)=>{
    if(!mainWindow||event.sender!==mainWindow.webContents)throw Error("Dashboard only.");
    if(action==="choose"){
      const choice=await dialog.showOpenDialog(mainWindow,{title:"Save incoming files to",defaultPath:inbox.destination()||app.getPath("downloads"),properties:["openDirectory","createDirectory"]});
      if(!choice.canceled&&choice.filePaths.length)inbox.choose(choice.filePaths[0]);
    }
    if(action==="create")await guests.createInbox(input.sender,input.hours,input.code);
    if(action==="stop")guests.stopInbox();
    if(action==="reveal"){
      const row=inbox.list().find(f=>f.id===input.id);
      if(row?.folder)shell.showItemInFolder(inbox.source(row.id,row));
    }
    if(action==="save"){
      const row=inbox.list().find(f=>f.id===input.id);
      if(!row)throw Error("File not found.");
      const pick=await dialog.showSaveDialog(mainWindow,{defaultPath:path.join(app.getPath("downloads"),row.name)});
      if(!pick.canceled&&pick.filePath)await fs.promises.copyFile(inbox.source(row.id),pick.filePath);
    }
    return {link:inbox.status(),files:inbox.list(),folder:inbox.destination(),transfer:inbox.transfer};
  });
  app.once("will-quit",()=>guests.dispose());
  ipcMain.handle("project:guest",(event,id,action,name,hours,access)=>{
    if(event.sender!==mainWindow?.webContents)throw Error("Only the dashboard can manage links.");
    if(action==="create")return guests.create(id,name,hours,access);
    if(action==="stop")guests.revoke(id);
    return guests.status(id);
  });
  const repos=new RepoManager(app.getPath("userData"));
  setInterval(()=>void repos.tick(db.listProjects()),60000).unref();
  ipcMain.handle("project:team",(_,id,action,input)=>{
    const result=team(db,id,action,input);
    if(action==="disconnect")guests.revoke(id);
    if(["join","sync"].includes(action))pinnedTask.refresh();
    return result;
  });
  const summaries=new Map<number,Promise<unknown>>();
  ipcMain.handle("project:git",async (_,id,action,input)=>{
    const p=db.listProjects().find(p=>p.id===id);
    if(!p)throw Error("Unknown project");
    const pending=summaries.get(id);
    if(action==="summary"){
      if(pending)return pending;
      const result=repos.run(p,action).finally(()=>summaries.delete(id));
      summaries.set(id,result);
      return result;
    }
    if(pending)await pending.catch(()=>{});
    if(action==="clone"){
      if(p.repo_path)throw Error("Clear the existing project folder before cloning.");
      const chosen=await dialog.showOpenDialog({title:"Clone into an empty folder",properties:["openDirectory","createDirectory"]});
      if(chosen.canceled)throw Error("Clone cancelled");
      await repos.clone(input.url,chosen.filePaths[0]);
      p.repo_path=chosen.filePaths[0];
      db.updateProject(id,{repo_path:p.repo_path});
      return repos.run(p,"check");
    }
    return repos.run(p,action,input);
  });
  ipcMain.handle("project:env",(_,root,sub)=>{
    if(!root)throw Error("Choose a project folder first.");
    const dir=path.resolve(root,sub||".");
    return fs.readdirSync(dir,{withFileTypes:true}).filter(d=>d.isDirectory()&&fs.existsSync(path.join(dir,d.name,"pyvenv.cfg"))&&fs.existsSync(path.join(dir,d.name,"Scripts","python.exe"))).map(d=>d.name);
  });
  ipcMain.handle("workspace:icons",async ()=>{
    const icons:Record<string,string>={};
    const targets=[...Object.keys(editors),"explorer",...db.listWorkspaceApps().map(x=>"app:"+x.id)];
    await Promise.all(targets.map(async id=>{
      const file=isEditorId(id)?await findEditor(editors[id]):id==="explorer"?path.join(process.env.SystemRoot||"C:\\Windows","explorer.exe"):db.listWorkspaceApps().find(x=>"app:"+x.id===id)?.executable_path;
      if(file&&path.isAbsolute(file)&&!file.startsWith("\\\\")&&fs.existsSync(file)){
        if(id==="antigravity"){
          const logo=nativeImage.createFromPath(path.join(path.dirname(file),"resources","app","resources","win32","code_150x150.png"));
          if(!logo.isEmpty()){icons[id]=logo.toDataURL();return}
        }
        const icon=await app.getFileIcon(file,{size:"normal"}).catch(()=>null);
        if(icon&&!icon.isEmpty())icons[id]=icon.toDataURL();
      }
    }));
    return icons;
  });
  ipcMain.handle("projects:list", () => db.listProjects());
  ipcMain.handle("projects:create", (_e, input) => db.createProject(input));
  ipcMain.handle("projects:update", (_e, id, input) => {
    const updated = db.updateProject(id, input);
    pinnedTask.refresh();
    return updated;
  });
  ipcMain.handle("projects:delete", (_e, id: number) => {
    forgetWorkspace(id);
    guests.revoke(id);
    db.deleteProject(id);
    pinnedTask.refresh();
  });
  ipcMain.handle("notes:list", (_e, projectId: number) => db.listProjectNotes(projectId));
  ipcMain.handle("notes:save", (_e, projectId: number, input: { title: string; body: string }, id?: number) => db.saveProjectNote(projectId, input, id));
  ipcMain.handle("notes:delete", (_e, projectId: number, id: number) => db.deleteProjectNote(projectId, id));

  ipcMain.handle("tasks:list", (_e, projectId) => db.listTasks(projectId));
  ipcMain.handle("tasks:create", (_e, input, images) => db.createTask(input, images));
  ipcMain.handle("tasks:update", (event, id, input, images) => {
    const updated = db.updateTask(id, input, images);
    pinnedTask.refresh(id);
    if (pinnedTask.isSender(event.sender)) mainWindow?.webContents.send("session:event", { type: "task-updated" });
    return updated;
  });
  ipcMain.handle("tasks:reorder-project", (_event, projectId: number, ids: number[]) => {
    db.reorderProjectTasks(projectId, ids);
    pinnedTask.refresh();
  });
  ipcMain.handle("tasks:move-with-order", (_event, taskId: number, ids: number[], destination: string) => {
    const date = db.moveTaskWithOrder(taskId, ids, destination);
    for (const id of ids) pinnedTask.refresh(id);
    return date;
  });
  ipcMain.handle("tasks:move-calendar", (_event, taskId: number, date: string) => {
    db.moveCalendarTask(taskId, date);
    pinnedTask.refresh();
  });
  ipcMain.handle("tasks:reorder-pending", (_event, ids: number[]) => {
    db.reorderPendingTasks(ids);
    for (const id of ids) pinnedTask.refresh(id);
  });
  const excel=new ExcelBridge(path.join(app.getPath("userData"),"Excel edits"),db,text=>dialog.showErrorBox("Excel attachment",text));
  excel.restore();
  const excelPath=findExcel();
  ipcMain.handle("tasks:excel-installed",async()=>!!await excelPath);
  ipcMain.handle("tasks:open-excel",async(event,taskId:number,id:string)=>{
    const win=BrowserWindow.fromWebContents(event.sender);
    const pinned=win&&pinnedTask.isSender(event.sender);
    const restore=()=>{if(pinned&&!win.isDestroyed())win.setAlwaysOnTop(true)};
    const opened=await excel.open(taskId,id,await excelPath,restore);
    if(opened&&pinned&&!win.isDestroyed()){
      win.setAlwaysOnTop(false);
      win.once("focus",restore);
    }
    return opened;
  });
  ipcMain.handle("tasks:save-book",(_,taskId,id,previous,next)=>db.saveWorkbook(taskId,id,previous,next));
  ipcMain.handle("tasks:read-image", (_e, taskId, imageId) => db.readTaskImage(taskId, imageId));
  ipcMain.handle("tasks:copy-image", (event, png: ArrayBuffer) => {
    if (event.sender !== mainWindow?.webContents && !pinnedTask.isSender(event.sender)) return false;
    if (!(png instanceof ArrayBuffer) || !png.byteLength || png.byteLength > 64 * 1024 * 1024) return false;
    const image = nativeImage.createFromBuffer(Buffer.from(png));
    if (image.isEmpty()) return false;
    clipboard.writeImage(image);
    return true;
  });
  ipcMain.on("tasks:drag-image", (event, taskId: number, imageId: string) => {
    try {
      const pinned = pinnedTask.getTask(event.sender);
      if (event.sender !== mainWindow?.webContents && pinned?.task.id !== taskId) return;
      const image = (pinned?.task ?? db.getPinnedTask(taskId)?.task)?.images.find((item) => item.id === imageId);
      if (!image?.mime.startsWith("image/")) throw new Error("The saved image could not be found.");
      startImageDrag(event.sender, image, Buffer.from(db.readTaskImage(taskId, imageId)));
    } catch (error) {
      event.sender.send("tasks:image-drag-error", error instanceof Error ? error.message : String(error));
    }
  });
  ipcMain.handle("tasks:delete", (_e, id) => {
    db.deleteTask(id);
    pinnedTask.refresh(id);
  });
  ipcMain.handle("pinned-task:open", (_event, id: number) => pinnedTask.open(id, mainWindow));
  ipcMain.handle("pinned-task:get", (event) => pinnedTask.getTask(event.sender));
  ipcMain.handle("pinned-task:image-fullscreen", (event, enabled: boolean) => pinnedTask.setImageFullscreen(event.sender, enabled === true));
  ipcMain.handle("pinned-task:close", (event) => pinnedTask.close(event.sender));
  ipcMain.handle("pinned-task:show-project", (event) => {
    const details = pinnedTask.getTask(event.sender);
    if (!details || !mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    mainWindow.webContents.send("pinned-task:show-in-project", details.task.project_id, details.task.id);
  });

  ipcMain.handle("sessions:active", () => db.getActiveSession());
  ipcMain.handle("sessions:start", (_e, input) => {
    const session = db.startSession(input);
    if (session.task_id !== null) pinnedTask.refresh(session.task_id);
    return session;
  });
  ipcMain.handle("sessions:stop", (_e, sessionId, notes) => db.stopSession(sessionId, notes));
  ipcMain.handle("sessions:manual", (_e, input) => db.addManualSession(input));
  ipcMain.handle("sessions:delete", (_e, id) => db.deleteSession(id));
  ipcMain.handle("sessions:list", (_e, filters) => db.listSessions(filters));

  ipcMain.handle("analytics:daily", (_e, date) => db.getDailySummary(date));
  ipcMain.handle("email:send-now", async (_e, date) => {
    try {
      return await sendDailyReportEmail(db, date);
    } catch (err: any) {
      return { ok: false, message: err?.message || "Failed to send email" };
    }
  });

  ipcMain.handle("rules:list", () => db.listAutoRules());
  ipcMain.handle("rules:create", (_e, input) => db.createAutoRule(input));
  ipcMain.handle("rules:delete", (_e, id) => db.deleteAutoRule(id));

  // Developer Command Center IPC
  ipcMain.handle("snippets:list", (_e, projectId) => db.listSnippets(projectId));
  ipcMain.handle("snippets:create", (_e, input) => db.createSnippet(input));
  ipcMain.handle("snippets:delete", (_e, id) => db.deleteSnippet(id));

  ipcMain.handle("dev:pick-folder", async () => {
    const res = await dialog.showOpenDialog(mainWindow!, {
      properties: ["openDirectory"],
      title: "Select Project / Git Repository Folder",
    });
    if (res.canceled || res.filePaths.length === 0) return null;
    return res.filePaths[0];
  });

  ipcMain.handle("dev:git-all", async () => {
    const projects = db.listProjects().filter((p) => p.repo_path);
    const results = await Promise.all(
      projects.map(async (p) => ({
        project_id: p.id,
        project_name: p.name,
        project_color: p.color,
        git: await getProjectGitStatus(p.repo_path),
      }))
    );
    return results;
  });

  ipcMain.handle("dev:launch-workspace", async (_e, projectId: number) => {
    const proj = db.listProjects().find((p) => p.id === projectId);
    if (!proj) throw new Error("Project no longer exists.");
    if(repos.policy(proj).start){
      await summaries.get(proj.id)?.catch(()=>{});
      await repos.run(proj,"start");
    }
    if (proj.launch_commands.length > 0) {
      const launched = startCommands(proj.id, proj.repo_path, proj.launch_commands);
      return { launched, errors: [], statuses: workspaceStatus(proj.id) };
    }
    const result = await openWorkspaceTarget(proj.repo_path, proj.workspace_urls, "default");
    return { ...result, statuses: workspaceStatus(proj.id) };
  });

  ipcMain.handle("workspace-apps:pick", async () => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      properties: ["openFile"],
      title: "Choose a Windows application or shortcut",
      filters: [{ name: "Applications and shortcuts", extensions: ["exe", "lnk"] }],
    });
    return result.canceled ? null : result.filePaths[0] ?? null;
  });
  ipcMain.handle("workspace-apps:list", () => db.listWorkspaceApps());
  ipcMain.handle("workspace-apps:add", (_event, input: Omit<WorkspaceApp, "id">) => db.addWorkspaceApp(input));
  ipcMain.handle("workspace-apps:delete", (_event, id: number) => db.deleteWorkspaceApp(id));

  ipcMain.handle("dev:open-workspace", async (_e, projectId: number, target: string, openLinks: boolean) => {
    const project = db.listProjects().find((item) => item.id === projectId);
    if (!project) throw new Error("Project no longer exists.");
    const selection = isEditorId(target) || target === "explorer" || target === "links"
      ? target
      : db.listWorkspaceApps().find((item) => "app:" + item.id === target);
    if (!selection) throw new Error("The selected workspace app could not be found.");
    return openWorkspaceTarget(project.repo_path, openLinks || selection === "links" ? project.workspace_urls : "", selection);
  });
  ipcMain.handle("dev:workspace-status", (_e, id: number) => workspaceStatus(id));
  ipcMain.handle("dev:stop-workspace", (_e, id: number) => stopCommands(id));
  ipcMain.handle("dev:run-command", (_e, projectId: number | null, command: string) => {
    const proj = projectId ? db.listProjects().find((p) => p.id === projectId) : null;
    return runCommandInTerminal(proj?.repo_path || "", command);
  });

  ipcMain.handle("dev:standup-data", async () => {
    const today = todayDateString();
    const y = new Date();
    y.setDate(y.getDate() - 1);
    const yesterday = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, "0")}-${String(y.getDate()).padStart(2, "0")}`;

    const todaySummary = db.getDailySummary(today);
    const yesterdaySummary = db.getDailySummary(yesterday);
    const allTasks = db.listTasks();
    const projects = db.listProjects();
    const projectMap = new Map(projects.map((p) => [p.id, p.name]));

    const pendingTasks = allTasks
      .filter((t) => t.status !== "done")
      .map((t) => ({ ...t, project_name: projectMap.get(t.project_id) || "Project" }));

    const gitRepos = await Promise.all(
      projects
        .filter((p) => p.repo_path)
        .map(async (p) => ({
          project_name: p.name,
          git: await getProjectGitStatus(p.repo_path),
        }))
    );

    return {
      today,
      yesterday,
      todaySummary,
      yesterdaySummary,
      pendingTasks,
      gitRepos: gitRepos.filter((g) => g.git.valid),
    };
  });

  const updateBackup=registerLocalSchedule(app.getPath("userData"), ()=>mainWindow?.webContents, async (file,key,safety)=>{
    guests.stop();
    const restored = await backups.restoreHistory(file,key,safety,stopAllCommands);
    pinnedTask.closeAll();
    setTimeout(()=>mainWindow?.webContents.reload(),600);
    return restored;
  });
  registerUpdates(()=>mainWindow,()=>updateBackup((file,key)=>backups.saveUpdateCopy(file,key)));
  ipcMain.handle("backup:status", () => backups.status());
  ipcMain.handle("backup:connect", (_event, connection: MailConnection) => backups.connect(connection));
  ipcMain.handle("backup:disconnect", () => backups.disconnect());
  ipcMain.handle("backup:automatic", (_event, passphrase: string | null) => backups.configureAutomatic(passphrase));
  ipcMain.handle("backup:email", (_event, passphrase: string) => backups.emailNow(passphrase));
  ipcMain.handle("backup:save", async (_event, passphrase: string) => {
    const result = await dialog.showSaveDialog(mainWindow!, {
      title: "Save encrypted backup",
      defaultPath: "OrbitDesk-Manual-" + todayDateString() + ".dmrbackup",
      filters: [{ name: "OrbitDesk backup", extensions: ["dmrbackup"] }],
    });
    if (result.canceled || !result.filePath) return false;
    await backups.saveLocal(result.filePath, passphrase);
    return true;
  });
  ipcMain.handle("backup:restore", async (_event, passphrase: string) => {
    const result = await dialog.showOpenDialog(mainWindow!, {
      title: "Select a backup file or all numbered parts",
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "All files", extensions: ["*"] }],
    });
    if (result.canceled || !result.filePaths.length) return false;
    guests.stop();
    const restored = await backups.restore(result.filePaths, passphrase, async () => {
      const { response } = await dialog.showMessageBox(mainWindow!, {
        type: "warning",
        buttons: ["Cancel", "Replace current data"],
        defaultId: 0,
        cancelId: 0,
        title: "Restore this backup?",
        message: "This replaces local projects, tasks, attachments, and focus history with the backup.",
        detail: "Save a backup of your current data first if you need to keep it.",
      });
      if (response !== 1) return false;
      await stopAllCommands();
      return true;
    });
    if (restored) {
      pinnedTask.closeAll();
      setTimeout(() => mainWindow?.webContents.reload(), 600);
    }
    return restored;
  });

  ipcMain.handle("reminder:preview",async(_,kind:string)=>{
    if(kind==="daily"){showDailyReminder(true);return;}
    const detected=await getActiveWindowWindows();
    showReminder("Focus reminder",detected?.appName ? "Test successful. Windows app detection is working." : "The popup works, but Windows app detection is unavailable.");
  });
  ipcMain.handle("settings:get", () => db.getSettings());
  ipcMain.handle("settings:save", (_e, partial) => {
    const updated = db.saveSettings(partial);
    if (!app.commandLine.hasSwitch("user-data-dir") && app.isPackaged && partial && typeof partial.auto_launch === "boolean") {
      try {
        app.setLoginItemSettings({ openAtLogin: updated.auto_launch });
      } catch {
        // Ignore on unsupported dev environments
      }
    }
    return updated;
  });
  ipcMain.handle("app:notify", (_e, title: string, body: string) => {
    new Notification({ title, body }).show();
  });

  // Frameless native window controls
  ipcMain.handle("window:minimize", () => {
    mainWindow?.minimize();
  });
  ipcMain.handle("window:toggle-maximize", () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
      return false;
    }
    mainWindow.maximize();
    return true;
  });
  ipcMain.handle("window:close", () => {
    mainWindow?.close();
  });
  ipcMain.handle("window:is-maximized", () => {
    return mainWindow?.isMaximized() ?? false;
  });
}

function registerGlobalShortcuts() {
  // Ctrl+Shift+D -> Show / Focus Dashboard from anywhere
  globalShortcut.register("CommandOrControl+Shift+D", showDashboard);

  // Ctrl+Shift+S -> Quick Toggle Start / Stop Focus Session
  globalShortcut.register("CommandOrControl+Shift+S", () => {
    const active = db.getActiveSession();
    if (active) {
      db.stopSession(active.id, active.notes);
      new Notification({ title: "Focus Stopped", body: `Logged session for "${active.project_name}"` }).show();
      mainWindow?.webContents.send("session:event", { type: "stopped", message: `Stopped "${active.project_name}" via shortcut (Ctrl+Shift+S)` });
    } else {
      const projects = db.listProjects();
      if (projects.length > 0) {
        const started = db.startSession({ project_id: projects[0].id, mode: "focus" });
        new Notification({ title: "Focus Started", body: `Focusing on "${started.project_name}"` }).show();
        mainWindow?.webContents.send("session:event", { type: "started", message: `Started "${started.project_name}" via shortcut (Ctrl+Shift+S)` });
      }
    }
  });
}

if (!app.requestSingleInstanceLock()) {
  app.exit(0);
} else {
  app.on("second-instance", showDashboard);
  app.on("activate", showDashboard);
  void initialize().catch((error: unknown) => {
    const reason = error instanceof Error ? error.message : String(error);
    dialog.showErrorBox("OrbitDesk could not start",
      "The dashboard could not open. No reset was performed.\n\n" +
      reason + "\n\nData folder: " + app.getPath("userData") +
      "\n\nKeep this folder and your backups before attempting recovery.");
    app.exit(1);
  });
}

async function initialize() {
  await app.whenReady();
  db = new LocalDatabase(app.getPath("userData"));
  await db.init();
  if (app.isPackaged && !app.commandLine.hasSwitch("user-data-dir") && db.getSettings().auto_launch) {
    try { app.setLoginItemSettings({ openAtLogin: true }); } catch (error) { console.warn(error); }
  }
  backups = new BackupService(app.getPath("userData"), db);
  pinnedTask = new PinnedTaskWindows(db, isDev, app.getPath("userData"));
  setInterval(() => void backups.runAutomatic(), 60000);
  registerIpcHandlers();
  initialized = true;
  showDashboard();
  void pinnedTask.restore(mainWindow);
  createTray();
  startBackgroundTrackers();
  registerGlobalShortcuts();
}

app.on("will-quit", () => {
  stopDetector();
  globalShortcut.unregisterAll();
});

app.on("will-quit", cleanImageDrags);

app.on("before-quit", (event) => {
  if (isQuitting) return;
  event.preventDefault();
  if (stoppingCommandsForQuit) return;
  stoppingCommandsForQuit = true;
  void stopAllCommands().finally(() => {
    pinnedTask?.prepareToQuit();
    isQuitting = true;
    app.quit();
  });
});


