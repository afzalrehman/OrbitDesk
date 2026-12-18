import fs from "fs";
import type { BackupSnapshot } from "./backupArchive";
import { randomUUID } from "node:crypto";
import {workbookLimit} from "./spreadsheets";
import { identifyAttachment, attachmentLimit, TaskImageStore, type TaskImage, type TaskImageChanges } from "./taskImages";
import path from "path";
import initSqlJs, { type Database, type SqlValue } from "sql.js";
import { validateLaunchCommands, type LaunchCommand } from "./projectLauncher";
import type { WorkspaceApp } from "./workspaceApps";

export interface ProjectNoteRow {
  id: number;
  project_id: number;
  title: string;
  body: string;
  created_at: string;
  updated_at: string;
}

export interface ProjectRow {
  id: number;
  name: string;
  description: string;
  color: string;
  daily_target_minutes: number;
  repo_path: string;
  workspace_urls: string;
  launch_commands: LaunchCommand[];
  created_at: string;
}

export interface SnippetRow {
  id: number;
  project_id: number | null;
  project_name?: string | null;
  title: string;
  command: string;
  category: string;
  created_at: string;
}

export interface TaskRow {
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

export interface SessionRow {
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

export interface AppActivityRow {
  id: number;
  session_id: number | null;
  project_id: number | null;
  app_name: string;
  window_title: string;
  duration_seconds: number;
  recorded_date: string;
}

export interface AutoRuleRow {
  id: number;
  keyword: string;
  project_id: number;
  project_name?: string;
  project_color?: string;
  created_at: string;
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
  email_send_time: string; // HH:MM (24h), e.g. "21:00"
  smtp_host: string;
  smtp_port: number;
  smtp_secure: boolean;
  smtp_user: string;
  smtp_pass: string;
  report_to_email: string;
  last_report_sent_date: string;
}

const DEFAULT_SETTINGS: AppSettings = {
  idle_threshold_minutes: 5,
  pomodoro_minutes: 25,
  pomodoro_break_minutes: 5,
  track_active_window: true,
  auto_launch: false,
  daily_reminder: true,
  focus_alerts_only: false,
  distraction_alerts_enabled: true,
  distraction_keywords: "youtube,instagram,facebook,twitter,tiktok,netflix,reddit",
  email_enabled: false,
  email_send_time: "21:00",
  smtp_host: "smtp.gmail.com",
  smtp_port: 587,
  smtp_secure: false,
  smtp_user: "",
  smtp_pass: "",
  report_to_email: "",
  last_report_sent_date: "",
};

export function todayDateString(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function dashboardTaskDates() {
  const date = new Date();
  const today = todayDateString(date);
  date.setDate(date.getDate() + 1);
  return { today, tomorrow: todayDateString(date) };
}

function taskDate(value: string | null): string | null {
  if (value === null) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Enter a valid task date.");
  const parsed = new Date(value + "T00:00:00Z");
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Error("Enter a valid task date.");
  }
  return value;
}

function localDayRange(date: string): [string, string] {
  taskDate(date);
  const start = new Date(date + "T00:00:00");
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return [start.toISOString(), end.toISOString()];
}

function taskWorkOrder(value: number | null): number | null {
  if (value === null) return null;
  if (!Number.isSafeInteger(value) || value < 1 || value > 9999) {
    throw new Error("Enter a work order from 1 to 9999, or leave it blank.");
  }
  return value;
}

function taskPersonName(value: string, role: "requester" | "assignee"): string {
  if (typeof value !== "string") throw new Error("Enter a name for the " + role + ".");
  const name = value.normalize("NFC").trim().replace(/\s+/g, " ");
  if (name.length > 100) throw new Error("Keep the " + role + " name within 100 characters.");
  return name;
}

function completionTime(status: string, value?: string | null) {
  if (!["todo","in_progress","done"].includes(status)) throw new Error("Invalid task status.");
  if (status !== "done") return null;
  const date = value == null ? new Date() : new Date(value);
  if (!Number.isFinite(date.getTime()) || date.getTime() > Date.now()) {
    throw new Error("Choose a valid completion date and time in the past.");
  }
  return date.toISOString();
}

function taskDescription(value: string): string {
  if (typeof value !== "string") throw new Error("Enter a task description as text.");
  const description = value.replace(/\r\n/g, "\n").trim();
  if (description.length > 8000) throw new Error("Keep task descriptions within 8,000 characters.");
  return description;
}

type StoredWorkspaceApp = Omit<WorkspaceApp, "pass_project_folder"> & { pass_project_folder: number };
const decodeWorkspaceApp = (row: StoredWorkspaceApp): WorkspaceApp => ({
  ...row, pass_project_folder: row.pass_project_folder === 1,
});

type StoredTask = Omit<TaskRow, "images"> & { image_attachments: string };

function decodeTask<T extends StoredTask>({ image_attachments, ...task }: T) {
  return { ...task, images: parseTaskImages(image_attachments) };
}

function parseTaskImages(value: string): TaskImage[] {
  return JSON.parse(value) as TaskImage[];
}

type StoredProject = Omit<ProjectRow, "launch_commands"> & { launch_commands: string };

function decodeProject<T extends StoredProject>(row: T) {
  return { ...row, launch_commands: JSON.parse(row.launch_commands) as LaunchCommand[] };
}

export class LocalDatabase {
  private db!: Database;
  private dbPath: string;
  private openDatabase!: (data?: Uint8Array) => Database;
  private taskImages: TaskImageStore;

  constructor(userDataDir: string) {
    fs.mkdirSync(userDataDir, { recursive: true });
    this.dbPath = path.join(userDataDir, "daily_routine.sqlite");
    this.taskImages = new TaskImageStore(userDataDir);
  }

  async init(): Promise<void> {
    let wasmPath = require.resolve("sql.js/dist/sql-wasm.wasm");
    if (wasmPath.includes("app.asar")) {
      wasmPath = wasmPath.replace("app.asar", "app.asar.unpacked");
    }
    const SQL = await initSqlJs({
      locateFile: () => wasmPath,
    });

    this.openDatabase = (data) => new SQL.Database(data);
    const existingDatabase = fs.existsSync(this.dbPath);
    if (existingDatabase) {
      const buf = fs.readFileSync(this.dbPath);
      if (!buf.length || buf.every((byte) => byte === 0)) {
        throw new Error("The saved data is empty or damaged. Restore a valid backup to recover your previous tasks.");
      }
      this.db = new SQL.Database(buf);
    } else {
      this.db = new SQL.Database();
    }

    this.createSchema();
    if (!existingDatabase) this.seedDefaults();
    this.save();
    const savedImages = this.queryAll<{ image_attachments: string }>("SELECT image_attachments FROM tasks WHERE image_attachments <> '[]'");
    this.taskImages.cleanOrphans(new Set(savedImages.flatMap((row) => parseTaskImages(row.image_attachments).map((image) => image.id))));
  }

  createBackupSnapshot(directory: string): BackupSnapshot {
    const snapshot = this.openDatabase(this.db.export());
    let database: Buffer;
    try {
      snapshot.run("DELETE FROM app_settings WHERE key IN ('smtp_pass', 'last_report_sent_date')");
      snapshot.run("UPDATE app_settings SET value = 'false' WHERE key = 'email_enabled'");
      database = Buffer.from(snapshot.export());
    } finally {
      snapshot.close();
    }
    const attachments = this.queryAll<{ image_attachments: string }>("SELECT image_attachments FROM tasks WHERE image_attachments <> '[]'")
      .flatMap((row) => parseTaskImages(row.image_attachments));
    return {
      database,
      attachments: Array.from(new Map(attachments.map((attachment) => [attachment.id, attachment])).values(), (attachment) => {
        const source = this.taskImages.filePath(attachment.id);
        const size = fs.statSync(source).size;
        if (!size || size > attachmentLimit(attachment.mime)) throw new Error("Invalid saved attachment: " + attachment.name);
        const file = path.join(directory, attachment.id + ".snapshot");
        try {
          fs.linkSync(source, file);
        } catch {
          fs.copyFileSync(source, file, fs.constants.COPYFILE_EXCL);
        }
        return { id: attachment.id, file, size };
      }),
    };
  }

  restoreBackup(snapshot: BackupSnapshot): void {
    const original = this.db;
    const replacement = this.openDatabase(snapshot.database);
    const previous = this.queryAll<{ image_attachments: string }>("SELECT image_attachments FROM tasks WHERE image_attachments <> '[]'")
      .flatMap((row) => parseTaskImages(row.image_attachments));
    const staged: TaskImage[] = [];
    const installed = new Map<string, TaskImage>();
    this.db = replacement;
    try {
      if (this.queryOne<{ integrity_check: string }>("PRAGMA integrity_check")?.integrity_check !== "ok" ||
        ["tasks", "projects", "work_sessions"].some((table) => !this.queryOne("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", [table]))) {
        throw new Error("The backup does not contain valid project data.");
      }
      this.createSchema();
      const files = new Map(snapshot.attachments.map((item) => [item.id, item]));
      for (const task of this.queryAll<StoredTask>("SELECT * FROM tasks WHERE image_attachments <> '[]'")) {
        const images = decodeTask(task).images.map((attachment) => {
          const existing = installed.get(attachment.id);
          if (existing) return { ...attachment, id: existing.id };
          const file = files.get(attachment.id);
          if (!file || !file.size || file.size > attachmentLimit(attachment.mime)) throw new Error("The backup is missing " + attachment.name + ".");
          const restored = { ...attachment, id: randomUUID() };
          const target = this.taskImages.filePath(restored.id);
          fs.mkdirSync(path.dirname(target), { recursive: true });
          fs.copyFileSync(file.file, target, fs.constants.COPYFILE_EXCL);
          staged.push(restored);
          installed.set(attachment.id, restored);
          return restored;
        });
        this.db.run("UPDATE tasks SET image_attachments = ? WHERE id = ?", [JSON.stringify(images), task.id]);
      }
      if (installed.size !== files.size) throw new Error("The backup contains unlinked attachments.");
      this.db.run("DELETE FROM app_settings WHERE key = 'smtp_pass'");
      this.db.run("UPDATE app_settings SET value = 'false' WHERE key = 'email_enabled'");
      this.db.run("UPDATE work_sessions SET ended_at = started_at WHERE ended_at IS NULL");
      this.save();
    } catch (error) {
      this.taskImages.discard(staged);
      this.db = original;
      replacement.close();
      throw error;
    }
    original.close();
    this.taskImages.discard(previous);
  }

  private syncDiscards:TaskImage[]|null=null;
  withTeamSync<T>(work:()=>T){
    const before=this.db.export();
    this.syncDiscards=[];
    try{
      const result=work();
      const old=this.syncDiscards;
      this.syncDiscards=null;
      this.save();
      this.taskImages.discard(old);
      return result;
    }catch(error){
      this.syncDiscards=null;
      this.db.close();
      this.db=this.openDatabase(before);
      throw error;
    }
  }

  private save(): void {
    if(this.syncDiscards)return;
    const data = this.db.export();
    const temp = this.dbPath + "." + randomUUID() + ".tmp";
    try {
      fs.writeFileSync(temp, Buffer.from(data), { flush: true });
      fs.renameSync(temp, this.dbPath);
    } finally {
      fs.rmSync(temp, { force: true });
    }
  }

  private queryAll<T>(sql: string, params: SqlValue[] = []): T[] {
    const stmt = this.db.prepare(sql);
    stmt.bind(params);
    const rows: T[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as unknown as T);
    }
    stmt.free();
    return rows;
  }

  private queryOne<T>(sql: string, params: SqlValue[] = []): T | null {
    const rows = this.queryAll<T>(sql, params);
    return rows.length > 0 ? rows[0] : null;
  }

  private exec(sql: string, params: SqlValue[] = []): void {
    this.db.run(sql, params);
    this.save();
  }

  recordActivity(event:import("./guestActivity").GuestActivity){
    this.exec("INSERT INTO guest_activity(payload) VALUES(?)",[JSON.stringify(event)]);
    return this.queryOne<{id:number}>("SELECT MAX(id) AS id FROM guest_activity")!.id;
  }

  guestActivity(readId?:number,through=false):import("./guestActivity").ActivityRow[]{
    if(readId!==undefined){
      if(!Number.isSafeInteger(readId)||readId<1)throw Error("Invalid notification.");
      this.exec("UPDATE guest_activity SET seen=1 WHERE id "+(through?"<=":"=")+" ?",[readId]);
    }
    return this.queryAll<{id:number;seen:number;payload:string}>("SELECT * FROM guest_activity ORDER BY id DESC")
      .map(row=>({...JSON.parse(row.payload),id:row.id,read:!!row.seen}));
  }

  private createSchema(): void {
    this.db.run(`
      PRAGMA foreign_keys = ON;

      CREATE TABLE IF NOT EXISTS guest_activity(id INTEGER PRIMARY KEY AUTOINCREMENT,payload TEXT NOT NULL,seen INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS projects (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        color TEXT NOT NULL DEFAULT '#06b6d4',
        daily_target_minutes INTEGER NOT NULL DEFAULT 120,
        repo_path TEXT NOT NULL DEFAULT '',
        workspace_urls TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS project_notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        body TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS team_links (project INTEGER PRIMARY KEY, state TEXT, FOREIGN KEY(project) REFERENCES projects(id) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS team_status (project INTEGER, title TEXT, status TEXT, at TEXT);

      CREATE INDEX IF NOT EXISTS project_notes_by_project ON project_notes (project_id, updated_at DESC, id DESC);

      CREATE TABLE IF NOT EXISTS workspace_apps (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL COLLATE NOCASE UNIQUE,
        executable_path TEXT NOT NULL,
        pass_project_folder INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'todo',
        priority TEXT NOT NULL DEFAULT 'medium',
        estimated_minutes INTEGER NOT NULL DEFAULT 30,
        created_at TEXT NOT NULL,
        completed_at TEXT,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TRIGGER IF NOT EXISTS team_changes AFTER UPDATE OF status ON tasks
      WHEN OLD.status<>NEW.status AND EXISTS(SELECT 1 FROM team_links WHERE project=NEW.project_id AND state<>'null')
      BEGIN INSERT INTO team_status VALUES(NEW.project_id,NEW.title,NEW.status,strftime('%Y-%m-%dT%H:%M:%fZ','now')); END;
      CREATE TABLE IF NOT EXISTS work_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER NOT NULL,
        task_id INTEGER,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        duration_seconds INTEGER NOT NULL DEFAULT 0,
        notes TEXT NOT NULL DEFAULT '',
        mode TEXT NOT NULL DEFAULT 'focus',
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS app_activity (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER,
        project_id INTEGER,
        app_name TEXT NOT NULL,
        window_title TEXT NOT NULL DEFAULT '',
        duration_seconds INTEGER NOT NULL DEFAULT 0,
        recorded_date TEXT NOT NULL,
        FOREIGN KEY (session_id) REFERENCES work_sessions(id) ON DELETE SET NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS app_settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS auto_rules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        keyword TEXT NOT NULL,
        project_id INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS project_snippets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project_id INTEGER,
        title TEXT NOT NULL,
        command TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT 'shell',
        created_at TEXT NOT NULL,
        FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL
      );
    `);

    // Safe column migrations for existing SQLite files created before v1.1
    const cols = this.queryAll<{ name: string }>("PRAGMA table_info(projects)").map((c) => c.name);
    if (!cols.includes("repo_path")) {
      this.db.run("ALTER TABLE projects ADD COLUMN repo_path TEXT NOT NULL DEFAULT ''");
    }
    if (!cols.includes("workspace_urls")) {
      this.db.run("ALTER TABLE projects ADD COLUMN workspace_urls TEXT NOT NULL DEFAULT ''");
    }
    if (!cols.includes("launch_commands")) {
      this.db.run("ALTER TABLE projects ADD COLUMN launch_commands TEXT NOT NULL DEFAULT '[]'");
    }
    const taskColumns = this.queryAll<{ name: string }>("PRAGMA table_info(tasks)");
    if (!taskColumns.some((column) => column.name === "work_order")) {
      this.db.run("ALTER TABLE tasks ADD COLUMN work_order INTEGER");
    }
    if (!taskColumns.some((column) => column.name === "scheduled_date")) {
      this.db.run("ALTER TABLE tasks ADD COLUMN scheduled_date TEXT");
    }
    if (!taskColumns.some((column) => column.name === "description")) {
      this.db.run("ALTER TABLE tasks ADD COLUMN description TEXT NOT NULL DEFAULT ''");
    }
    if (!taskColumns.some((column) => column.name === "image_attachments")) {
      this.db.run("ALTER TABLE tasks ADD COLUMN image_attachments TEXT NOT NULL DEFAULT '[]'");
    }
    if (!taskColumns.some((column) => column.name === "requested_by")) {
      this.db.run("ALTER TABLE tasks ADD COLUMN requested_by TEXT NOT NULL DEFAULT ''");
    }
    if (!taskColumns.some((column) => column.name === "assigned_to")) {
      this.db.run("ALTER TABLE tasks ADD COLUMN assigned_to TEXT NOT NULL DEFAULT ''");
    }
  }

  private seedDefaults(): void {
    const countRow = this.queryOne<{ cnt: number }>("SELECT COUNT(*) AS cnt FROM projects");
    if (!countRow || countRow.cnt === 0) {
      const now = new Date().toISOString();
      const defaults = [
        ["Client ERP App", "Backend APIs & frontend features", "#06b6d4", 180],
        ["Portfolio Desktop App", "Electron + React productivity tracker", "#8b5cf6", 120],
        ["Learning & DSA", "System design & daily practice", "#10b981", 60],
        ["Admin & Planning", "Emails, standups, and code reviews", "#f59e0b", 45],
      ];
      for (const [name, desc, color, target] of defaults) {
        this.db.run(
          "INSERT INTO projects (name, description, color, daily_target_minutes, created_at) VALUES (?, ?, ?, ?, ?)",
          [name, desc, color, target, now]
        );
      }
      this.db.run(
        "INSERT INTO tasks (project_id, title, status, priority, estimated_minutes, created_at) VALUES (1, 'Build API endpoints & tests', 'in_progress', 'high', 90, ?)",
        [now]
      );
      this.db.run(
        "INSERT INTO tasks (project_id, title, status, priority, estimated_minutes, created_at) VALUES (2, 'Design analytics dashboard', 'todo', 'medium', 60, ?)",
        [now]
      );
    }
  }

  // ── Projects ───────────────────────────────────────────────────────────────
  listProjects(): (ProjectRow & { total_seconds: number; today_seconds: number; task_count: number; done_task_count: number })[] {
    const today = todayDateString();
    return this.queryAll<StoredProject & { total_seconds: number; today_seconds: number; task_count: number; done_task_count: number }>(
      `
      SELECT
        p.*,
        COALESCE((SELECT SUM(ws.duration_seconds) FROM work_sessions ws WHERE ws.project_id = p.id), 0) AS total_seconds,
        COALESCE((SELECT SUM(ws.duration_seconds) FROM work_sessions ws WHERE ws.project_id = p.id AND ws.started_at >= ? AND ws.started_at < ?), 0) AS today_seconds,
        (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id) AS task_count,
        (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status = 'done') AS done_task_count
      FROM projects p
      ORDER BY p.id ASC
      `,
      localDayRange(today)
    ).map(decodeProject);
  }

  createProject(input: {
    name: string;
    description?: string;
    color?: string;
    daily_target_minutes?: number;
    repo_path?: string;
    workspace_urls?: string;
  }): ProjectRow {
    const now = new Date().toISOString();
    this.exec(
      "INSERT INTO projects (name, description, color, daily_target_minutes, repo_path, workspace_urls, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [
        input.name.trim(),
        input.description?.trim() || "",
        input.color || "#06b6d4",
        input.daily_target_minutes || 120,
        input.repo_path?.trim() || "",
        input.workspace_urls?.trim() || "",
        now,
      ]
    );
    return decodeProject(this.queryOne<StoredProject>("SELECT * FROM projects ORDER BY id DESC LIMIT 1")!);
  }

  updateProject(
    id: number,
    input: Partial<{
      name: string;
      description: string;
      color: string;
      daily_target_minutes: number;
      repo_path: string;
      workspace_urls: string;
      launch_commands: LaunchCommand[];
    }>
  ): ProjectRow | null {
    const existing = this.queryOne<StoredProject>("SELECT * FROM projects WHERE id = ?", [id]);
    if (!existing) return null;
    this.exec(
      "UPDATE projects SET name = ?, description = ?, color = ?, daily_target_minutes = ?, repo_path = ?, workspace_urls = ?, launch_commands = ? WHERE id = ?",
      [
        input.name !== undefined ? input.name.trim() : existing.name,
        input.description !== undefined ? input.description.trim() : existing.description,
        input.color ?? existing.color,
        input.daily_target_minutes ?? existing.daily_target_minutes,
        input.repo_path !== undefined ? input.repo_path.trim() : existing.repo_path,
        input.workspace_urls !== undefined ? input.workspace_urls.trim() : existing.workspace_urls,
        input.launch_commands === undefined ? existing.launch_commands : JSON.stringify(validateLaunchCommands(input.launch_commands)),
        id,
      ]
    );
    return decodeProject(this.queryOne<StoredProject>("SELECT * FROM projects WHERE id = ?", [id])!);
  }

  deleteProject(id: number): void {
    const images = this.queryAll<StoredTask>("SELECT * FROM tasks WHERE project_id = ? AND image_attachments <> '[]'", [id])
      .flatMap((task) => decodeTask(task).images);
    this.exec("DELETE FROM projects WHERE id = ?", [id]);
    this.taskImages.discard(images);
  }

  // ── Tasks ──────────────────────────────────────────────────────────────────
  detachedTeam(id:number,identity?:{board:string,device:string}){
    this.db.run("CREATE TABLE IF NOT EXISTS detached_team (project INTEGER PRIMARY KEY,board TEXT,device TEXT)");
    if(identity)this.db.run("INSERT OR REPLACE INTO detached_team VALUES(?,?,?)",[id,identity.board,identity.device]);
    return this.queryOne<{board:string,device:string}>("SELECT board,device FROM detached_team WHERE project=?",[id]);
  }

  teamState(id:number,state?:unknown){
    if(state!==undefined)this.db.run("DELETE FROM team_status WHERE project=?",[id]);
    if(state!==undefined)this.exec("INSERT OR REPLACE INTO team_links VALUES (?,?)",[id,JSON.stringify(state)]);
    return JSON.parse(this.queryOne<{state:string}>("SELECT state FROM team_links WHERE project=?",[id])?.state??"null");
  }

  teamHistory(id:number){
    return this.queryAll<{title:string,status:string,at:string}>("SELECT * FROM team_status WHERE project=? ORDER BY at",[id]);
  }

  teamSessions(id:number){
    return this.queryAll<SessionRow>("SELECT ws.started_at,ws.duration_seconds,t.title as task_title FROM work_sessions ws LEFT JOIN tasks t ON ws.task_id=t.id WHERE ws.project_id=? AND ws.ended_at IS NOT NULL",[id]);
  }

  listProjectNotes(projectId: number): ProjectNoteRow[] {
    return this.queryAll<ProjectNoteRow>(
      "SELECT * FROM project_notes WHERE project_id = ? ORDER BY updated_at DESC, id DESC",
      [projectId]
    );
  }

  saveProjectNote(projectId: number, input: { title: string; body: string }, id?: number): ProjectNoteRow {
    const title = input.title.trim();
    const body = input.body.replace(/\r\n/g, "\n").trim();
    if (!title || title.length > 160) throw new Error("Enter a note title of up to 160 characters.");
    if (body.length > 8000) throw new Error("Keep the note within 8,000 characters.");
    const now = new Date().toISOString();
    if (id === undefined) {
      this.exec("INSERT INTO project_notes (project_id, title, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        [projectId, title, body, now, now]);
      return this.queryOne<ProjectNoteRow>("SELECT * FROM project_notes WHERE project_id = ? ORDER BY id DESC LIMIT 1", [projectId])!;
    }
    if (!this.queryOne("SELECT id FROM project_notes WHERE project_id = ? AND id = ?", [projectId, id])) {
      throw new Error("This note no longer exists.");
    }
    this.exec("UPDATE project_notes SET title = ?, body = ?, updated_at = ? WHERE project_id = ? AND id = ?",
      [title, body, now, projectId, id]);
    return this.queryOne<ProjectNoteRow>("SELECT * FROM project_notes WHERE project_id = ? AND id = ?", [projectId, id])!;
  }

  deleteProjectNote(projectId: number, noteId: number): void {
    this.exec("DELETE FROM project_notes WHERE project_id = ? AND id = ?", [projectId, noteId]);
  }

  getPinnedTask(id: number): { task: TaskRow; projectName: string; projectColor: string } | null {
    const row = this.queryOne<StoredTask & { projectName: string; projectColor: string }>(
      "SELECT tasks.*, projects.name AS projectName, projects.color AS projectColor FROM tasks JOIN projects ON projects.id = tasks.project_id WHERE tasks.id = ?",
      [id]
    );
    if (!row) return null;
    const { projectName, projectColor, ...task } = row;
    return { task: decodeTask(task), projectName, projectColor };
  }

  listTasks(projectId?: number): TaskRow[] {
    if (projectId) {
      return this.queryAll<StoredTask>(
        "SELECT * FROM tasks WHERE project_id = ? ORDER BY CASE status WHEN 'in_progress' THEN 0 WHEN 'todo' THEN 1 ELSE 2 END, id DESC",
        [projectId]
      ).map(decodeTask);
    }
    return this.queryAll<StoredTask>("SELECT * FROM tasks ORDER BY id DESC").map(decodeTask);
  }

  private validateTaskOrder(ids: number[]): void {
    if (!Array.isArray(ids) || !ids.length || ids.length > 9999 ||
      Array.from(ids).some((id) => !Number.isSafeInteger(id) || id <= 0) || new Set(ids).size !== ids.length) {
      throw new Error("Invalid task order.");
    }
  }

  reorderProjectTasks(projectId: number, ids: number[]): void {
    this.validateTaskOrder(ids);
    const tasks = this.queryAll<Pick<TaskRow, "id" | "work_order">>(
      "SELECT id, work_order FROM tasks WHERE project_id = ?", [projectId],
    );
    const orderById = new Map(tasks.map((task) => [task.id, task.work_order]));
    if (ids.length !== tasks.length || ids.some((id) => !orderById.has(id))) {
      throw new Error("This project task list has changed. Try reordering it again.");
    }
    this.saveTaskOrder(ids, (id) => orderById.get(id));
  }

  reorderPendingTasks(ids: number[]): void {
    this.validateTaskOrder(ids);
    const today = todayDateString();
    const tasks = this.taskOrderRows(ids);
    const firstDate = tasks[0]?.scheduled_date;
    if (!firstDate || tasks.some((task) => !task?.scheduled_date || task.status === "done" ||
      (firstDate < today ? task.scheduled_date >= today : task.scheduled_date !== firstDate))) {
      throw new Error("This task list has changed. Try reordering it again.");
    }
    this.saveTaskOrder(ids, (_id, index) => tasks[index]?.work_order);
  }

  moveTaskWithOrder(taskId: number, ids: number[], destination: string): string {
    this.validateTaskOrder(ids);
    if (!ids.includes(taskId)) throw new Error("Invalid task order.");
    const dates = dashboardTaskDates();
    const date = destination === "today" || destination === "tomorrow" ? dates[destination] : taskDate(destination);
    if (!date || (destination !== "today" && destination !== "tomorrow" && date <= dates.tomorrow)) {
      throw new Error("Choose a date after tomorrow for Upcoming.");
    }
    const tasks = this.taskOrderRows(ids);
    if (tasks.some((task, index) => !task?.scheduled_date || task.status === "done" ||
      (ids[index] === taskId
        ? task.scheduled_date === date
        : task.scheduled_date !== date))) {
      throw new Error("This task list has changed. Try moving the task again.");
    }
    this.saveTaskOrder(ids, (_id, index) => tasks[index]?.work_order, { id: taskId, date });
    return date;
  }

  moveCalendarTask(taskId: number, destination: string): void {
    const date = taskDate(destination);
    const source = this.queryOne<Pick<TaskRow, "scheduled_date" | "work_order">>(
      "SELECT scheduled_date, work_order FROM tasks WHERE id = ?", [taskId],
    );
    if (!date || !source?.scheduled_date) throw new Error("This scheduled task no longer exists.");
    if (source.scheduled_date === date) return;

    const scheduled = this.queryAll<Pick<TaskRow, "id" | "work_order">>(
      "SELECT id, work_order FROM tasks WHERE scheduled_date = ? ORDER BY work_order IS NULL, work_order, id DESC",
      [date],
    );
    const orderById = new Map(scheduled.map((task) => [task.id, task.work_order]));
    orderById.set(taskId, source.work_order);
    const ids = [...orderById.keys()];
    this.validateTaskOrder(ids);
    this.saveTaskOrder(ids, (id) => orderById.get(id), { id: taskId, date });
  }

  private taskOrderRows(ids: number[]) {
    return ids.map((id) => this.queryOne<Pick<TaskRow, "status" | "scheduled_date" | "work_order">>(
      "SELECT status, scheduled_date, work_order FROM tasks WHERE id = ?", [id],
    ));
  }

  private saveTaskOrder(
    ids: number[],
    currentOrder: (id: number, index: number) => number | null | undefined,
    reschedule?: { id: number; date: string },
  ): void {
    const changed = ids.flatMap((id, index) => currentOrder(id, index) === index + 1 ? [] : [{ id, order: index + 1 }]);
    if (!changed.length && !reschedule) return;

    const snapshot = this.db.export();
    try {
      this.db.run("BEGIN");
      if (reschedule) {
        this.db.run("UPDATE tasks SET scheduled_date = ? WHERE id = ?", [reschedule.date, reschedule.id]);
      }
      for (const { id, order } of changed) this.db.run("UPDATE tasks SET work_order = ? WHERE id = ?", [order, id]);
      this.db.run("COMMIT");
      this.save();
    } catch (error) {
      this.db.close();
      this.db = this.openDatabase(snapshot);
      this.db.run("PRAGMA foreign_keys = ON");
      throw error;
    }
  }

  createTask(input: { project_id: number; title: string; status?: 'todo' | 'in_progress' | 'done'; completed_at?: string; priority?: "low" | "medium" | "high"; estimated_minutes?: number; scheduled_date?: string | null; description?: string; requested_by?: string; assigned_to?: string; work_order?: number | null }, images?: TaskImageChanges): TaskRow {
    const now = new Date().toISOString();
    const status = input.status ?? "todo";
    const values = [input.project_id, input.title.trim(), status, completionTime(status, input.completed_at), input.priority || "medium", input.estimated_minutes || 30, now,
      taskDate(input.scheduled_date ?? null), taskDescription(input.description ?? ""), taskPersonName(input.requested_by ?? "", "requester"), taskPersonName(input.assigned_to ?? "", "assignee"), taskWorkOrder(input.work_order ?? null)];
    this.writeTask(
      "INSERT INTO tasks (project_id, title, status, completed_at, priority, estimated_minutes, created_at, scheduled_date, description, requested_by, assigned_to, work_order, image_attachments) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      values, [], images
    );
    return decodeTask(this.queryOne<StoredTask>("SELECT * FROM tasks ORDER BY id DESC LIMIT 1")!);
  }

  updateTask(id: number, input: Partial<{ title: string; completed_at: string; status: "todo" | "in_progress" | "done"; priority: "low" | "medium" | "high"; estimated_minutes: number; scheduled_date: string | null; description: string; requested_by: string; assigned_to: string; work_order: number | null }>, images?: TaskImageChanges): TaskRow | null {
    const existing = this.queryOne<StoredTask>("SELECT * FROM tasks WHERE id = ?", [id]);
    if (!existing) return null;
    const nextStatus = input.status ?? existing.status;
    const completedAt = completionTime(nextStatus, input.completed_at ?? existing.completed_at);
    this.writeTask(
      "UPDATE tasks SET title = ?, status = ?, priority = ?, estimated_minutes = ?, completed_at = ?, scheduled_date = ?, description = ?, requested_by = ?, assigned_to = ?, work_order = ?, image_attachments = ? WHERE id = ?",
      [
        input.title !== undefined ? input.title.trim() : existing.title,
        nextStatus,
        input.priority ?? existing.priority,
        input.estimated_minutes ?? existing.estimated_minutes,
        completedAt,
        input.scheduled_date === undefined ? existing.scheduled_date : taskDate(input.scheduled_date),
        input.description === undefined ? existing.description : taskDescription(input.description),
        input.requested_by === undefined ? existing.requested_by : taskPersonName(input.requested_by, "requester"),
        input.assigned_to === undefined ? existing.assigned_to : taskPersonName(input.assigned_to, "assignee"),
        input.work_order === undefined ? existing.work_order : taskWorkOrder(input.work_order),
      ],
      decodeTask(existing).images,
      images,
      [id]
    );
    return decodeTask(this.queryOne<StoredTask>("SELECT * FROM tasks WHERE id = ?", [id])!);
  }

  private writeTask(sql: string, params: SqlValue[], current: TaskImage[], changes?: TaskImageChanges, tail: SqlValue[] = []): void {
    if (!changes || (!changes.add.length && !changes.remove.length)) {
      this.exec(sql, [...params, JSON.stringify(current), ...tail]);
      return;
    }
    const snapshot = this.db.export();
    const staged = this.taskImages.stage(current, changes);
    try {
      this.exec(sql, [...params, JSON.stringify(staged.images), ...tail]);
    } catch (error) {
      this.taskImages.discard(staged.added);
      this.db.close();
      this.db = this.openDatabase(snapshot);
      this.db.run("PRAGMA foreign_keys = ON");
      throw error;
    }
    if(this.syncDiscards)this.syncDiscards.push(...staged.removed);else this.taskImages.discard(staged.removed);
  }

  saveWorkbook(taskId:number,id:string,previous:ArrayBuffer,next:ArrayBuffer){
    const image=this.getPinnedTask(taskId)?.task.images.find(i=>i.id===id);
    if(!image||!/[.]xls[xmb]?$/i.test(image.name)||next.byteLength>workbookLimit)throw Error("Invalid workbook attachment.");
    this.replaceAttachment(taskId,id,previous,next);
  }

  replaceAttachment(taskId:number,id:string,previous:ArrayBuffer,next:ArrayBuffer){
    const image=this.getPinnedTask(taskId)?.task.images.find(i=>i.id===id);
    if(!image||!(next instanceof ArrayBuffer)||!next.byteLength||next.byteLength>attachmentLimit(image.mime)||
       identifyAttachment(Buffer.from(next),image.name)!==image.mime)throw Error("Invalid attachment format or size.");
    const old=Buffer.from(this.readTaskImage(taskId,id));
    if(!old.equals(Buffer.from(previous)))throw Error("Workbook changed in another window. Reopen it before editing.");
    const target=this.taskImages.filePath(id);
    const temp=target+"."+randomUUID()+".tmp";
    try{
      fs.writeFileSync(temp,Buffer.from(next),{flag:"wx",flush:true});
      fs.renameSync(temp,target);
      try{
        // The scheduled backup uses the SQLite digest to detect attachment edits.
        this.db.run("CREATE TABLE IF NOT EXISTS workbook_change (id INTEGER PRIMARY KEY, revision TEXT)");
        this.exec("INSERT OR REPLACE INTO workbook_change VALUES(1,?)",[randomUUID()]);
      }catch(error){
        fs.writeFileSync(temp,old,{flush:true});fs.renameSync(temp,target);throw error;
      }
    }finally{fs.rmSync(temp,{force:true})}
  }

  readTaskImage(taskId: number, imageId: string): ArrayBuffer {
    const task = this.queryOne<StoredTask>("SELECT * FROM tasks WHERE id = ?", [taskId]);
    const image = task && decodeTask(task).images.find((item) => item.id === imageId);
    if (!image) throw new Error("Task image not found.");
    return this.taskImages.read(image);
  }

  deleteTask(id: number): void {
    const task = this.queryOne<StoredTask>("SELECT * FROM tasks WHERE id = ?", [id]);
    this.exec("DELETE FROM tasks WHERE id = ?", [id]);
    if(task){const images=decodeTask(task).images;if(this.syncDiscards)this.syncDiscards.push(...images);else this.taskImages.discard(images)}
  }

  // ── Work Sessions ──────────────────────────────────────────────────────────
  getActiveSession(): SessionRow | null {
    return this.queryOne<SessionRow>(
      `
      SELECT ws.*, p.name AS project_name, p.color AS project_color, t.title AS task_title
      FROM work_sessions ws
      JOIN projects p ON p.id = ws.project_id
      LEFT JOIN tasks t ON t.id = ws.task_id
      WHERE ws.ended_at IS NULL
      ORDER BY ws.id DESC
      LIMIT 1
      `
    );
  }

  startSession(input: { project_id: number; task_id?: number | null; notes?: string; mode?: "focus" | "pomodoro" }): SessionRow {
    // Stop any running session first
    const active = this.getActiveSession();
    if (active) {
      this.stopSession(active.id, active.notes);
    }
    const now = new Date().toISOString();
    this.exec(
      "INSERT INTO work_sessions (project_id, task_id, started_at, ended_at, duration_seconds, notes, mode) VALUES (?, ?, ?, NULL, 0, ?, ?)",
      [input.project_id, input.task_id ?? null, now, input.notes?.trim() || "", input.mode || "focus"]
    );
    if (input.task_id) {
      this.exec("UPDATE tasks SET status = 'in_progress' WHERE id = ? AND status = 'todo'", [input.task_id]);
    }
    return this.getActiveSession()!;
  }

  stopSession(sessionId: number, notes?: string): SessionRow | null {
    const existing = this.queryOne<SessionRow>("SELECT * FROM work_sessions WHERE id = ?", [sessionId]);
    if (!existing) return null;
    if (existing.ended_at) return existing;
    const endedAt = new Date();
    const startedAt = new Date(existing.started_at);
    const durationSeconds = Math.max(1, Math.round((endedAt.getTime() - startedAt.getTime()) / 1000));
    this.exec(
      "UPDATE work_sessions SET ended_at = ?, duration_seconds = ?, notes = ? WHERE id = ?",
      [endedAt.toISOString(), durationSeconds, notes !== undefined ? notes.trim() : existing.notes, sessionId]
    );
    return this.queryOne<SessionRow>(
      `
      SELECT ws.*, p.name AS project_name, p.color AS project_color, t.title AS task_title
      FROM work_sessions ws
      JOIN projects p ON p.id = ws.project_id
      LEFT JOIN tasks t ON t.id = ws.task_id
      WHERE ws.id = ?
      `,
      [sessionId]
    );
  }

  addManualSession(input: {
    project_id: number;
    task_id?: number | null;
    started_at: string;
    ended_at: string;
    notes?: string;
  }): SessionRow {
    const startMs = new Date(input.started_at).getTime();
    const endMs = new Date(input.ended_at).getTime();
    const durationSeconds = Math.max(60, Math.round((endMs - startMs) / 1000));
    this.exec(
      "INSERT INTO work_sessions (project_id, task_id, started_at, ended_at, duration_seconds, notes, mode) VALUES (?, ?, ?, ?, ?, ?, 'manual')",
      [input.project_id, input.task_id ?? null, input.started_at, input.ended_at, durationSeconds, input.notes?.trim() || ""]
    );
    return this.queryOne<SessionRow>(
      `
      SELECT ws.*, p.name AS project_name, p.color AS project_color, t.title AS task_title
      FROM work_sessions ws
      JOIN projects p ON p.id = ws.project_id
      LEFT JOIN tasks t ON t.id = ws.task_id
      ORDER BY ws.id DESC LIMIT 1
      `
    )!;
  }

  deleteSession(id: number): void {
    this.exec("DELETE FROM work_sessions WHERE id = ?", [id]);
  }

  listSessions(filters?: { date?: string; project_id?: number }): SessionRow[] {
    const clauses: string[] = ["ws.ended_at IS NOT NULL"];
    const params: SqlValue[] = [];
    if (filters?.date) {
      clauses.push("ws.started_at >= ? AND ws.started_at < ?");
      params.push(...localDayRange(filters.date));
    }
    if (filters?.project_id) {
      clauses.push("ws.project_id = ?");
      params.push(filters.project_id);
    }
    return this.queryAll<SessionRow>(
      `
      SELECT ws.*, p.name AS project_name, p.color AS project_color, t.title AS task_title
      FROM work_sessions ws
      JOIN projects p ON p.id = ws.project_id
      LEFT JOIN tasks t ON t.id = ws.task_id
      WHERE ${clauses.join(" AND ")}
      ORDER BY ws.started_at DESC
      LIMIT 300
      `,
      params
    );
  }

  // ── App Activity ───────────────────────────────────────────────────────────
  recordAppActivity(input: {
    session_id: number | null;
    project_id: number | null;
    app_name: string;
    window_title: string;
    duration_seconds: number;
  }): void {
    const date = todayDateString();
    const existing = this.queryOne<{ id: number; duration_seconds: number }>(
      "SELECT id, duration_seconds FROM app_activity WHERE recorded_date = ? AND app_name = ? AND COALESCE(project_id, -1) = COALESCE(?, -1) LIMIT 1",
      [date, input.app_name, input.project_id]
    );
    if (existing) {
      this.exec(
        "UPDATE app_activity SET duration_seconds = ?, window_title = ? WHERE id = ?",
        [existing.duration_seconds + input.duration_seconds, input.window_title, existing.id]
      );
    } else {
      this.exec(
        "INSERT INTO app_activity (session_id, project_id, app_name, window_title, duration_seconds, recorded_date) VALUES (?, ?, ?, ?, ?, ?)",
        [input.session_id, input.project_id, input.app_name, input.window_title, input.duration_seconds, date]
      );
    }
  }

  // ── Analytics & Daily Report Data ──────────────────────────────────────────
  getDailySummary(dateStr?: string) {
    const targetDate = dateStr || todayDateString();
    const range = localDayRange(targetDate);
    const sessions = this.listSessions({ date: targetDate });
    const totalSeconds = sessions.reduce((acc, s) => acc + (s.duration_seconds || 0), 0);

    const byProject = this.queryAll<{
      project_id: number;
      project_name: string;
      project_color: string;
      daily_target_minutes: number;
      total_seconds: number;
      session_count: number;
    }>(
      `
      SELECT
        p.id AS project_id,
        p.name AS project_name,
        p.color AS project_color,
        p.daily_target_minutes,
        COALESCE(SUM(ws.duration_seconds), 0) AS total_seconds,
        COUNT(ws.id) AS session_count
      FROM projects p
      LEFT JOIN work_sessions ws
        ON ws.project_id = p.id
        AND ws.ended_at IS NOT NULL
        AND ws.started_at >= ? AND ws.started_at < ?
      GROUP BY p.id
      ORDER BY total_seconds DESC, p.id ASC
      `,
      range
    );

    const completedTasksToday = this.queryAll<StoredTask & { project_name: string }>(
      `
      SELECT t.*, p.name AS project_name
      FROM tasks t
      JOIN projects p ON p.id = t.project_id
      WHERE t.status = 'done' AND t.completed_at >= ? AND t.completed_at < ?
      ORDER BY t.completed_at DESC
      `,
      range
    ).map(decodeTask);

    const topApps = this.queryAll<{ app_name: string; total_seconds: number; last_title: string }>(
      `
      SELECT app_name, SUM(duration_seconds) AS total_seconds, MAX(window_title) AS last_title
      FROM app_activity
      WHERE recorded_date = ?
      GROUP BY app_name
      ORDER BY total_seconds DESC
      LIMIT 8
      `,
      [targetDate]
    );

    // Last 7 days trend
    const weeklyTrend: { date: string; total_minutes: number }[] = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(targetDate + "T12:00:00");
      d.setDate(d.getDate() - i);
      const ds = todayDateString(d);
      const row = this.queryOne<{ sec: number }>(
        "SELECT COALESCE(SUM(duration_seconds), 0) AS sec FROM work_sessions WHERE ended_at IS NOT NULL AND started_at >= ? AND started_at < ?",
        localDayRange(ds)
      );
      weeklyTrend.push({ date: ds, total_minutes: Math.round((row?.sec || 0) / 60) });
    }

    return {
      date: targetDate,
      total_seconds: totalSeconds,
      sessions_count: sessions.length,
      sessions,
      by_project: byProject,
      completed_tasks: completedTasksToday,
      top_apps: topApps,
      weekly_trend: weeklyTrend,
    };
  }

  // ── Command & Snippet Vault ────────────────────────────────────────────────
  listSnippets(projectId?: number): SnippetRow[] {
    if (projectId) {
      return this.queryAll<SnippetRow>(
        "SELECT s.*, p.name AS project_name FROM project_snippets s LEFT JOIN projects p ON p.id = s.project_id WHERE s.project_id = ? ORDER BY s.id DESC",
        [projectId]
      );
    }
    return this.queryAll<SnippetRow>(
      "SELECT s.*, p.name AS project_name FROM project_snippets s LEFT JOIN projects p ON p.id = s.project_id ORDER BY s.id DESC"
    );
  }

  createSnippet(input: { project_id?: number | null; title: string; command: string; category?: string }): SnippetRow {
    const now = new Date().toISOString();
    this.exec(
      "INSERT INTO project_snippets (project_id, title, command, category, created_at) VALUES (?, ?, ?, ?, ?)",
      [input.project_id ?? null, input.title.trim(), input.command.trim(), input.category || "shell", now]
    );
    return this.queryOne<SnippetRow>(
      "SELECT s.*, p.name AS project_name FROM project_snippets s LEFT JOIN projects p ON p.id = s.project_id ORDER BY s.id DESC LIMIT 1"
    )!;
  }

  deleteSnippet(id: number): void {
    this.exec("DELETE FROM project_snippets WHERE id = ?", [id]);
  }

  // ── Auto-Mapping Rules ─────────────────────────────────────────────────────
  listAutoRules(): AutoRuleRow[] {
    return this.queryAll<AutoRuleRow>(
      `
      SELECT r.*, p.name AS project_name, p.color AS project_color
      FROM auto_rules r
      JOIN projects p ON p.id = r.project_id
      ORDER BY r.id DESC
      `
    );
  }

  createAutoRule(input: { keyword: string; project_id: number }): AutoRuleRow {
    const now = new Date().toISOString();
    this.exec(
      "INSERT INTO auto_rules (keyword, project_id, created_at) VALUES (?, ?, ?)",
      [input.keyword.trim(), input.project_id, now]
    );
    return this.queryOne<AutoRuleRow>(
      "SELECT r.*, p.name AS project_name, p.color AS project_color FROM auto_rules r JOIN projects p ON p.id = r.project_id ORDER BY r.id DESC LIMIT 1"
    )!;
  }

  deleteAutoRule(id: number): void {
    this.exec("DELETE FROM auto_rules WHERE id = ?", [id]);
  }

  matchAutoRule(appName: string, windowTitle: string): AutoRuleRow | null {
    const rules = this.listAutoRules();
    const hay = `${appName} ${windowTitle}`.toLowerCase();
    for (const r of rules) {
      if (r.keyword && hay.includes(r.keyword.toLowerCase())) {
        return r;
      }
    }
    return null;
  }

  // ── Settings ───────────────────────────────────────────────────────────────
  listWorkspaceApps(): WorkspaceApp[] {
    return this.queryAll<StoredWorkspaceApp>("SELECT * FROM workspace_apps ORDER BY name").map(decodeWorkspaceApp);
  }

  addWorkspaceApp(input: Omit<WorkspaceApp, "id">): WorkspaceApp {
    const name = input.name.trim();
    const executable = input.executable_path.trim();
    const extension = path.extname(executable).toLowerCase();
    if (!name || name.length > 100) throw new Error("Enter an app name up to 100 characters.");
    if (!path.isAbsolute(executable) || ![".exe", ".lnk"].includes(extension) || !fs.statSync(executable, { throwIfNoEntry: false })?.isFile()) {
      throw new Error("Choose an existing Windows application (.exe) or shortcut (.lnk).");
    }
    if (this.queryOne("SELECT id FROM workspace_apps WHERE name = ?", [name])) throw new Error("An app with this name already exists.");
    this.exec("INSERT INTO workspace_apps (name, executable_path, pass_project_folder) VALUES (?, ?, ?)",
      [name, executable, extension === ".exe" && input.pass_project_folder === true ? 1 : 0]);
    return decodeWorkspaceApp(this.queryOne<StoredWorkspaceApp>("SELECT * FROM workspace_apps ORDER BY id DESC LIMIT 1")!);
  }

  deleteWorkspaceApp(id: number): void {
    this.exec("DELETE FROM workspace_apps WHERE id = ?", [id]);
  }

  getSettings(): AppSettings {
    const rows = this.queryAll<{ key: string; value: string }>("SELECT key, value FROM app_settings");
    const map: Record<string, string> = {};
    for (const r of rows) map[r.key] = r.value;
    return {
      idle_threshold_minutes: map.idle_threshold_minutes ? Number(map.idle_threshold_minutes) : DEFAULT_SETTINGS.idle_threshold_minutes,
      pomodoro_minutes: map.pomodoro_minutes ? Number(map.pomodoro_minutes) : DEFAULT_SETTINGS.pomodoro_minutes,
      pomodoro_break_minutes: map.pomodoro_break_minutes ? Number(map.pomodoro_break_minutes) : DEFAULT_SETTINGS.pomodoro_break_minutes,
      track_active_window: map.track_active_window !== undefined ? map.track_active_window === "true" : DEFAULT_SETTINGS.track_active_window,
      auto_launch: map.auto_launch === "true",
      daily_reminder: map.daily_reminder !== "false",
      focus_alerts_only: map.focus_alerts_only === "true",
      distraction_alerts_enabled:
        map.distraction_alerts_enabled !== undefined
          ? map.distraction_alerts_enabled === "true"
          : DEFAULT_SETTINGS.distraction_alerts_enabled,
      distraction_keywords:
        map.distraction_keywords !== undefined ? map.distraction_keywords : DEFAULT_SETTINGS.distraction_keywords,
      email_enabled: map.email_enabled === "true",
      email_send_time: map.email_send_time || DEFAULT_SETTINGS.email_send_time,
      smtp_host: map.smtp_host || DEFAULT_SETTINGS.smtp_host,
      smtp_port: map.smtp_port ? Number(map.smtp_port) : DEFAULT_SETTINGS.smtp_port,
      smtp_secure: map.smtp_secure === "true",
      smtp_user: map.smtp_user || "",
      smtp_pass: map.smtp_pass || "",
      report_to_email: map.report_to_email || "",
      last_report_sent_date: map.last_report_sent_date || "",
    };
  }

  saveSettings(partial: Partial<AppSettings>): AppSettings {
    const merged: AppSettings = { ...this.getSettings(), ...partial };
    for (const [k, v] of Object.entries(merged)) {
      this.db.run(
        "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [k, String(v)]
      );
    }
    this.save();
    return this.getSettings();
  }
}
