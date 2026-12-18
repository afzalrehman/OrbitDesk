export interface LaunchCommand {
  name: string;
  directory: string;
  command: string;
  pythonVenv?: string;
}

export interface WorkspaceApp {
  id: number;
  name: string;
  executable_path: string;
  pass_project_folder: boolean;
}

export interface CommandStatus {
  name: string;
  state: "starting" | "running" | "stopping" | "stopped" | "completed" | "failed";
  output: string;
}

export interface ProjectNote {
  id: number;
  project_id: number;
  title: string;
  body: string;
  created_at: string;
  updated_at: string;
}

export interface PinnedTask {
  task: Task;
  projectName: string;
  projectColor: string;
}

export interface Project {
  id: number;
  name: string;
  description: string;
  color: string;
  daily_target_minutes: number;
  repo_path: string;
  workspace_urls: string;
  launch_commands: LaunchCommand[];
  created_at: string;
  total_seconds: number;
  today_seconds: number;
  task_count: number;
  done_task_count: number;
}

export interface TaskImage {
  id: string;
  name: string;
  mime: string;
}

export interface TaskImageChanges {
  add: { name: string; bytes: ArrayBuffer }[];
  remove: string[];
}

export interface Task {
  id: number;
  project_id: number;
  title: string;
  status: "todo" | "in_progress" | "done";
  priority: "low" | "medium" | "high";
  estimated_minutes: number;
  created_at: string;
  completed_at: string | null;
  work_order: number | null;
  scheduled_date: string | null;
  description: string;
  requested_by: string;
  assigned_to: string;
  images: TaskImage[];
}

export interface WorkSession {
  id: number;
  project_id: number;
  project_name?: string;
  project_color?: string;
  task_id: number | null;
  task_title?: string | null;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number;
  notes: string;
  mode: "focus" | "pomodoro" | "manual";
}

export interface DailySummary {
  date: string;
  total_seconds: number;
  sessions_count: number;
  sessions: WorkSession[];
  by_project: {
    project_id: number;
    project_name: string;
    project_color: string;
    daily_target_minutes: number;
    total_seconds: number;
    session_count: number;
  }[];
  completed_tasks: (Task & { project_name: string })[];
  top_apps: { app_name: string; total_seconds: number; last_title: string }[];
  weekly_trend: { date: string; total_minutes: number }[];
}

export interface AutoRule {
  id: number;
  keyword: string;
  project_id: number;
  project_name?: string;
  project_color?: string;
  created_at: string;
}

export interface Snippet {
  id: number;
  project_id: number | null;
  project_name?: string | null;
  project_color?: string | null;
  title: string;
  command: string;
  category: string;
  created_at: string;
}

export interface GitCommitInfo {
  hash: string;
  message: string;
  relativeTime: string;
}

export interface ProjectGitStatus {
  valid: boolean;
  repoPath: string;
  branch: string;
  dirtyCount: number;
  todayCommits: GitCommitInfo[];
  yesterdayCommits: GitCommitInfo[];
}

export interface ProjectGitEntry {
  project_id: number;
  project_name: string;
  project_color: string;
  git: ProjectGitStatus;
}

export interface StandupData {
  today: string;
  yesterday: string;
  todaySummary: DailySummary;
  yesterdaySummary: DailySummary;
  pendingTasks: (Task & { project_name: string })[];
  gitRepos: { project_name: string; git: ProjectGitStatus }[];
}

export interface AppSettings {
  idle_threshold_minutes: number;
  pomodoro_minutes: number;
  pomodoro_break_minutes: number;
  track_active_window: boolean;
  auto_launch: boolean;
  daily_reminder: boolean;
  focus_alerts_only: boolean;
  distraction_alerts_enabled: boolean;
  distraction_keywords: string;
  email_enabled: boolean;
  email_send_time: string;
  smtp_host: string;
  smtp_port: number;
  smtp_secure: boolean;
  smtp_user: string;
  smtp_pass: string;
  report_to_email: string;
  last_report_sent_date: string;
}

export interface BackupEntry {
  automatic:boolean;
  id: string; name: string; folder: string; date: string; size: number; kind: string;
}
export interface LocalSchedule {
  keepLatest:number|null;
  daily: boolean; changes: boolean; folder: string; time: string;
  keyFolder: string; last?: string; error: string;
}

export interface BackupStatus {
  email: string;
  automatic: boolean;
  lastEmailAt: string;
  lastError: string;
  busy: boolean;
}

export interface GuestInvite {access:{files:boolean;edit:boolean;upload:boolean};name:string;link:string;expiry:number;added:number}
export interface DesktopAPI {
  onTransfer:(callback:(transfer:import("../../electron/fileInbox").Transfer)=>void)=>()=>void;
  inbox:(action:"choose"|"reveal"|"create"|"stop"|"list"|"save",input?:unknown)=>Promise<{folder:string;transfer:import("../../electron/fileInbox").Transfer|null;link:import("../../electron/fileInbox").DropLink|null;files:import("../../electron/fileInbox").Receipt[]}>;
  guestActivity:(id?:number,through?:boolean)=>Promise<import("../../electron/guestActivity").ActivityRow[]>;
  guestLink:(id:number,action:"create"|"status"|"stop",name?:string,hours?:number,access?:{files:boolean;edit:boolean;upload:boolean})=>Promise<GuestInvite|null>;
  deleteBackups: (ids:string[])=>Promise<{removed:string[];failed:string[]}>;
  backupHistory: () => Promise<BackupEntry[]>;
  restoreHistory: (id: string) => Promise<boolean>;
  localStatus: () => Promise<LocalSchedule>;
  saveLocalSchedule: (value: LocalSchedule) => Promise<LocalSchedule>;
  chooseLocalFolder: () => Promise<string|null>;
  openLocalFolder: (key: boolean) => Promise<void>;
  getBackupStatus: () => Promise<BackupStatus>;
  connectBackupEmail: (connection: { email: string; host: string; port: number; password: string }) => Promise<BackupStatus>;
  disconnectBackupEmail: () => Promise<BackupStatus>;
  setAutomaticBackup: (passphrase: string | null) => Promise<BackupStatus>;
  emailBackup: (passphrase: string) => Promise<{ parts: number }>;
  saveBackupFile: (passphrase: string) => Promise<boolean>;
  restoreBackupFile: (passphrase: string) => Promise<boolean>;

  listProjects: () => Promise<Project[]>;
  createProject: (input: {
    name: string;
    description?: string;
    color?: string;
    daily_target_minutes?: number;
    repo_path?: string;
    workspace_urls?: string;
  }) => Promise<Project>;
  updateProject: (id: number, input: Partial<Project>) => Promise<Project | null>;
  deleteProject: (id: number) => Promise<void>;

  listProjectNotes: (projectId: number) => Promise<ProjectNote[]>;
  saveProjectNote: (projectId: number, input: { title: string; body: string }, id?: number) => Promise<ProjectNote>;
  deleteProjectNote: (projectId: number, id: number) => Promise<void>;

  listTasks: (projectId?: number) => Promise<Task[]>;
  pinTask: (id: number) => Promise<void>;
  setPinnedImageFullscreen: (enabled: boolean) => Promise<boolean>;
  getPinnedTask: () => Promise<PinnedTask | null>;
  closePinnedTask: () => Promise<void>;
  showPinnedTaskInProject: () => Promise<void>;
  onPinnedTaskChanged: (callback: (task: PinnedTask) => void) => () => void;
  onShowPinnedTaskInProject: (callback: (projectId: number, taskId: number) => void) => () => void;
  createTask: (input: { project_id: number; title: string; status?: 'todo' | 'in_progress' | 'done'; completed_at?: string; priority?: "low" | "medium" | "high"; estimated_minutes?: number; scheduled_date?: string | null; description?: string; requested_by?: string; assigned_to?: string; work_order?: number | null }, images?: TaskImageChanges) => Promise<Task>;
  reorderProjectTasks: (projectId: number, ids: number[]) => Promise<void>;
  moveTaskWithOrder: (taskId: number, ids: number[], destination: string) => Promise<string>;
  moveCalendarTask: (taskId: number, date: string) => Promise<void>;
  reorderPendingTasks: (ids: number[]) => Promise<void>;
  updateTask: (id: number, input: Partial<Task>, images?: TaskImageChanges) => Promise<Task | null>;
  copyTaskImage: (png: ArrayBuffer) => Promise<boolean>;
  dragTaskImage: (taskId: number, imageId: string) => void;
  onTaskImageDragError: (callback: (message: string) => void) => () => void;
  excelInstalled:()=>Promise<boolean>;
  openExcel:(taskId:number,id:string)=>Promise<boolean>;
  saveWorkbook:(taskId:number,id:string,previous:ArrayBuffer,next:ArrayBuffer)=>Promise<void>;
  readTaskImage: (taskId: number, imageId: string) => Promise<ArrayBuffer>;
  deleteTask: (id: number) => Promise<void>;

  getActiveSession: () => Promise<WorkSession | null>;
  startSession: (input: { project_id: number; task_id?: number | null; notes?: string; mode?: "focus" | "pomodoro" }) => Promise<WorkSession>;
  stopSession: (sessionId: number, notes?: string) => Promise<WorkSession | null>;
  addManualSession: (input: { project_id: number; task_id?: number | null; started_at: string; ended_at: string; notes?: string }) => Promise<WorkSession>;
  deleteSession: (id: number) => Promise<void>;
  listSessions: (filters?: { date?: string; project_id?: number }) => Promise<WorkSession[]>;

  getDailySummary: (date?: string) => Promise<DailySummary>;
  sendReportNow: (date?: string) => Promise<{ ok: boolean; message: string }>;

  listAutoRules: () => Promise<AutoRule[]>;
  createAutoRule: (input: { keyword: string; project_id: number }) => Promise<AutoRule>;
  deleteAutoRule: (id: number) => Promise<void>;

  listSnippets: (projectId?: number) => Promise<Snippet[]>;
  createSnippet: (input: { project_id?: number | null; title: string; command: string; category?: string }) => Promise<Snippet>;
  deleteSnippet: (id: number) => Promise<void>;
  pickFolder: () => Promise<string | null>;
  getGitActivity: () => Promise<ProjectGitEntry[]>;
  launchWorkspace: (projectId: number) => Promise<{ launched: string[]; errors: string[]; statuses: CommandStatus[] }>;
  openProjectWorkspace: (projectId: number, target: string, openLinks: boolean) => Promise<{ launched: string[]; errors: string[] }>;
  workspaceIcons:()=>Promise<Record<string,string>>;
  environments:(root:string,sub:string)=>Promise<string[]>;
  team:(id:number,action:string,input:unknown)=>Promise<any>;
  repo:(id:number,action:string,input:unknown)=>Promise<any>;
  pickWorkspaceApp: () => Promise<string | null>;
  listWorkspaceApps: () => Promise<WorkspaceApp[]>;
  addWorkspaceApp: (input: Omit<WorkspaceApp, "id">) => Promise<WorkspaceApp>;
  deleteWorkspaceApp: (id: number) => Promise<void>;
  projectCommandStatus: (projectId: number) => Promise<CommandStatus[]>;
  stopProjectCommands: (projectId: number) => Promise<CommandStatus[]>;
  runCommandInTerminal: (projectId: number | null, command: string) => Promise<{ ok: boolean }>;
  getStandupData: () => Promise<StandupData>;

  previewReminder: (kind:"daily"|"focus") => Promise<void>;
  getSettings: () => Promise<AppSettings>;
  saveSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>;
  notify: (title: string, body: string) => Promise<void>;

  updateAction: (action:"status"|"install"|"check"|"notes")=>Promise<import("../../electron/releaseCheck").UpdateState>;
  onUpdateState: (cb:(value:import("../../electron/releaseCheck").UpdateState)=>void)=>()=>void;
  windowMinimize: () => Promise<void>;
  windowToggleMaximize: () => Promise<boolean>;
  windowClose: () => Promise<void>;
  windowIsMaximized: () => Promise<boolean>;
  onWindowMaximized: (cb: (maximized: boolean) => void) => () => void;

  onSessionEvent: (cb: (payload: { type: string; message?: string; activity?: import("../../electron/guestActivity").GuestActivity }) => void) => () => void;
}

declare global {
  interface Window {
    api: DesktopAPI;
  }
}
