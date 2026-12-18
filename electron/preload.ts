import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("api", {
  updateAction: (action:string) => ipcRenderer.invoke("updates:action",action),
  onUpdateState: (cb:(status:import("./releaseCheck").UpdateState)=>void) => {
    const handler=(_:Electron.IpcRendererEvent,status:import("./releaseCheck").UpdateState)=>cb(status);
    ipcRenderer.on("updates:state",handler);
    return ()=>{ipcRenderer.removeListener("updates:state",handler);};
  },
  // Projects
  listProjects: () => ipcRenderer.invoke("projects:list"),
  createProject: (input: any) => ipcRenderer.invoke("projects:create", input),
  updateProject: (id: number, input: any) => ipcRenderer.invoke("projects:update", id, input),
  deleteProject: (id: number) => ipcRenderer.invoke("projects:delete", id),

  listProjectNotes: (projectId: number) => ipcRenderer.invoke("notes:list", projectId),
  saveProjectNote: (projectId: number, input: unknown, id?: number) => ipcRenderer.invoke("notes:save", projectId, input, id),
  deleteProjectNote: (projectId: number, id: number) => ipcRenderer.invoke("notes:delete", projectId, id),

  // Tasks
  pinTask: (id: number) => ipcRenderer.invoke("pinned-task:open", id),
  setPinnedImageFullscreen: (enabled: boolean) => ipcRenderer.invoke("pinned-task:image-fullscreen", enabled),
  getPinnedTask: () => ipcRenderer.invoke("pinned-task:get"),
  closePinnedTask: () => ipcRenderer.invoke("pinned-task:close"),
  showPinnedTaskInProject: () => ipcRenderer.invoke("pinned-task:show-project"),
  onPinnedTaskChanged: (cb: (details: unknown) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, details: unknown) => cb(details);
    ipcRenderer.on("pinned-task:changed", listener);
    return () => ipcRenderer.removeListener("pinned-task:changed", listener);
  },
  onShowPinnedTaskInProject: (cb: (projectId: number, taskId: number) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, projectId: number, taskId: number) => cb(projectId, taskId);
    ipcRenderer.on("pinned-task:show-in-project", listener);
    return () => ipcRenderer.removeListener("pinned-task:show-in-project", listener);
  },
  listTasks: (projectId?: number) => ipcRenderer.invoke("tasks:list", projectId),
  createTask: (input: unknown, images?: unknown) => ipcRenderer.invoke("tasks:create", input, images),
  reorderProjectTasks: (projectId: number, ids: number[]) => ipcRenderer.invoke("tasks:reorder-project", projectId, ids),
  moveTaskWithOrder: (taskId: number, ids: number[], destination: string) => ipcRenderer.invoke("tasks:move-with-order", taskId, ids, destination),
  moveCalendarTask: (taskId: number, date: string) => ipcRenderer.invoke("tasks:move-calendar", taskId, date),
  reorderPendingTasks: (ids: number[]) => ipcRenderer.invoke("tasks:reorder-pending", ids),
  updateTask: (id: number, input: unknown, images?: unknown) => ipcRenderer.invoke("tasks:update", id, input, images),
  copyTaskImage: (png: ArrayBuffer) => ipcRenderer.invoke("tasks:copy-image", png),
  dragTaskImage: (taskId: number, imageId: string) => ipcRenderer.send("tasks:drag-image", taskId, imageId),
  onTaskImageDragError: (callback: (message: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, message: string) => callback(message);
    ipcRenderer.on("tasks:image-drag-error", listener);
    return () => ipcRenderer.removeListener("tasks:image-drag-error", listener);
  },
  excelInstalled:()=>ipcRenderer.invoke("tasks:excel-installed"),
  openExcel:(taskId:number,id:string)=>ipcRenderer.invoke("tasks:open-excel",taskId,id),
  saveWorkbook:(taskId:number,id:string,previous:ArrayBuffer,next:ArrayBuffer)=>ipcRenderer.invoke("tasks:save-book",taskId,id,previous,next),
  readTaskImage: (taskId: number, imageId: string) => ipcRenderer.invoke("tasks:read-image", taskId, imageId),
  deleteTask: (id: number) => ipcRenderer.invoke("tasks:delete", id),

  // Work Sessions
  getActiveSession: () => ipcRenderer.invoke("sessions:active"),
  startSession: (input: any) => ipcRenderer.invoke("sessions:start", input),
  stopSession: (sessionId: number, notes?: string) => ipcRenderer.invoke("sessions:stop", sessionId, notes),
  addManualSession: (input: any) => ipcRenderer.invoke("sessions:manual", input),
  deleteSession: (id: number) => ipcRenderer.invoke("sessions:delete", id),
  listSessions: (filters?: { date?: string; project_id?: number }) => ipcRenderer.invoke("sessions:list", filters),

  // Analytics & Reports
  getDailySummary: (date?: string) => ipcRenderer.invoke("analytics:daily", date),
  sendReportNow: (date?: string) => ipcRenderer.invoke("email:send-now", date),

  // Auto-mapping rules
  listAutoRules: () => ipcRenderer.invoke("rules:list"),
  createAutoRule: (input: { keyword: string; project_id: number }) => ipcRenderer.invoke("rules:create", input),
  deleteAutoRule: (id: number) => ipcRenderer.invoke("rules:delete", id),

  // Developer Command Center (Snippets, Git Sync, Workspace Launcher, Standup)
  listSnippets: (projectId?: number) => ipcRenderer.invoke("snippets:list", projectId),
  createSnippet: (input: { project_id?: number | null; title: string; command: string; category?: string }) =>
    ipcRenderer.invoke("snippets:create", input),
  deleteSnippet: (id: number) => ipcRenderer.invoke("snippets:delete", id),
  pickFolder: () => ipcRenderer.invoke("dev:pick-folder"),
  getGitActivity: () => ipcRenderer.invoke("dev:git-all"),
  launchWorkspace: (projectId: number) => ipcRenderer.invoke("dev:launch-workspace", projectId),
  openProjectWorkspace: (projectId: number, target: string, openLinks: boolean) => ipcRenderer.invoke("dev:open-workspace", projectId, target, openLinks),
  workspaceIcons:()=>ipcRenderer.invoke("workspace:icons"),
  environments:(root:string,sub:string)=>ipcRenderer.invoke("project:env",root,sub),
  onTransfer:(cb:(transfer:unknown)=>void)=>{
    const listener=(_:Electron.IpcRendererEvent,transfer:unknown)=>cb(transfer);
    ipcRenderer.on("inbox:progress",listener);
    return ()=>ipcRenderer.removeListener("inbox:progress",listener);
  },
  inbox:(action:string,input?:unknown)=>ipcRenderer.invoke("inbox:manage",action,input),
  guestActivity:(id?:number,through?:boolean)=>ipcRenderer.invoke("guest:activity",id,through),
  guestLink:(id:number,action:string,name?:string,hours?:number,access?:unknown)=>ipcRenderer.invoke("project:guest",id,action,name,hours,access),
  team:(id:number,action:string,input:unknown)=>ipcRenderer.invoke("project:team",id,action,input),
  repo:(id:number,action:string,input:unknown)=>ipcRenderer.invoke("project:git",id,action,input),
  pickWorkspaceApp: () => ipcRenderer.invoke("workspace-apps:pick"),
  listWorkspaceApps: () => ipcRenderer.invoke("workspace-apps:list"),
  addWorkspaceApp: (input: unknown) => ipcRenderer.invoke("workspace-apps:add", input),
  deleteWorkspaceApp: (id: number) => ipcRenderer.invoke("workspace-apps:delete", id),
  projectCommandStatus: (projectId: number) => ipcRenderer.invoke("dev:workspace-status", projectId),
  stopProjectCommands: (projectId: number) => ipcRenderer.invoke("dev:stop-workspace", projectId),
  runCommandInTerminal: (projectId: number | null, command: string) =>
    ipcRenderer.invoke("dev:run-command", projectId, command),
  getStandupData: () => ipcRenderer.invoke("dev:standup-data"),

  // Backup and restore
  deleteBackups: (ids:string[])=>ipcRenderer.invoke("local:delete",ids),
  backupHistory: () => ipcRenderer.invoke("local:history"),
  restoreHistory: (id:string) => ipcRenderer.invoke("local:restore",id),
  localStatus: () => ipcRenderer.invoke("local:status"),
  saveLocalSchedule: (value: unknown) => ipcRenderer.invoke("local:save", value),
  chooseLocalFolder: () => ipcRenderer.invoke("local:choose"),
  openLocalFolder: (key: boolean) => ipcRenderer.invoke("local:open",key),
  getBackupStatus: () => ipcRenderer.invoke("backup:status"),
  connectBackupEmail: (connection: unknown) => ipcRenderer.invoke("backup:connect", connection),
  disconnectBackupEmail: () => ipcRenderer.invoke("backup:disconnect"),
  setAutomaticBackup: (passphrase: string | null) => ipcRenderer.invoke("backup:automatic", passphrase),
  emailBackup: (passphrase: string) => ipcRenderer.invoke("backup:email", passphrase),
  saveBackupFile: (passphrase: string) => ipcRenderer.invoke("backup:save", passphrase),
  restoreBackupFile: (passphrase: string) => ipcRenderer.invoke("backup:restore", passphrase),

  // Settings
  previewReminder: (kind:string) => ipcRenderer.invoke("reminder:preview",kind),
  getSettings: () => ipcRenderer.invoke("settings:get"),
  saveSettings: (partial: any) => ipcRenderer.invoke("settings:save", partial),
  notify: (title: string, body: string) => ipcRenderer.invoke("app:notify", title, body),

  // Native Window Controls (Frameless Desktop Chrome)
  windowMinimize: () => ipcRenderer.invoke("window:minimize"),
  windowToggleMaximize: () => ipcRenderer.invoke("window:toggle-maximize"),
  windowClose: () => ipcRenderer.invoke("window:close"),
  windowIsMaximized: () => ipcRenderer.invoke("window:is-maximized"),
  onWindowMaximized: (cb: (maximized: boolean) => void) => {
    const listener = (_event: any, maximized: boolean) => cb(maximized);
    ipcRenderer.on("window:maximized", listener);
    return () => ipcRenderer.removeListener("window:maximized", listener);
  },

  // Live main-process events (idle pause, active window updates)
  onSessionEvent: (cb: (payload: any) => void) => {
    const listener = (_event: any, payload: any) => cb(payload);
    ipcRenderer.on("session:event", listener);
    return () => ipcRenderer.removeListener("session:event", listener);
  },
});
