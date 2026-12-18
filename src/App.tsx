import { useCallback, useEffect, useRef, useState } from "react";
import {
  Bell,
  LayoutDashboard,
  BarChart3,
  CalendarDays,
  FolderKanban,
  Clock,
  Settings,
  Play,
  Square,
  Coffee,
  Terminal,
  Radio,
  Keyboard,
} from "lucide-react";
import type { AppSettings, Project, Task, WorkSession } from "./types";
import { formatStopwatch, formatClock, todayISO } from "./utils/time";
import { playChime } from "./utils/sound";
import { applyTheme, readTheme, rememberTheme, type Theme } from "./utils/theme";
import InboxButton from "./components/FileInbox";
import { UpdatePanel, useUpdates } from "./components/UpdatePanel";
import TitleBar from "./components/TitleBar";
import CommandPalette from "./components/CommandPalette";

import ProjectsPage from "./pages/ProjectsPage";
import ProjectDetailPage from "./pages/ProjectDetailPage";
import CalendarPage from "./pages/CalendarPage";
import TaskBreakdownPage, { type BreakdownScope } from "./pages/TaskBreakdownPage";
import type { TaskFilters } from "./utils/taskPeople";
import TimelinePage from "./pages/TimelinePage";
import SettingsPage from "./pages/SettingsPage";
import DevHubPage from "./pages/DevHubPage";

import DashboardWorkspace from "./pages/DashboardWorkspace";
import type { DashboardTaskUpdate } from "./pages/MyTasks";

type TabKey = "dashboard" | "projects" | "breakdown" | "calendar" | "timeline" | "devhub" | "settings";

export default function App() {
  const software=useUpdates();
  const [tab, setTab] = useState<TabKey>("dashboard");
  const [projects, setProjects] = useState<Project[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [activeSession, setActiveSession] = useState<WorkSession | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [selectedProjectId, setSelectedProjectId] = useState<number>(0);
  const [selectedTaskId, setSelectedTaskId] = useState<number | "">("");
  const [sessionNotes, setSessionNotes] = useState("");
  const [mode, setMode] = useState<"focus" | "pomodoro">("focus");
  const [appSettings, setAppSettings] = useState<AppSettings | null>(null);
  const [breakRemainingSec, setBreakRemainingSec] = useState<number>(0);
  const [pomodoroFinishedId, setPomodoroFinishedId] = useState<number | null>(null);
  const activityDialog=useRef<HTMLDialogElement>(null);
  const [updates,setUpdates]=useState<import("../electron/guestActivity").ActivityRow[]>([]);
  const unread=updates.filter(a=>!a.read).length;
  const [limit,setLimit]=useState(50);
  const loadActivity=useCallback((id?:number,through=false)=>{
    void window.api.guestActivity(id,through).then(setUpdates).catch(e=>setBanner(String(e)));
  },[]);
  const [banner, setBanner] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [openProjectId, setOpenProjectId] = useState<number | null>(null);
  const [projectDate, setProjectDate] = useState("");
  const [projectFilters, setProjectFilters] = useState<TaskFilters>({});
  const [breakdownScope, setBreakdownScope] = useState<BreakdownScope>({});
  const [requestedTask, setRequestedTask] = useState<{ id: number; revision: number } | null>(null);
  const [projectView, setProjectView] = useState<"tasks" | "launch">("tasks");
  const [calendarDate, setCalendarDate] = useState(todayISO);
  const [calendarProjectId, setCalendarProjectId] = useState<number | null>(null);
  const [launchingId, setLaunchingId] = useState<number | null>(null);
  const launchLock = useRef(false);
  const scrollArea = useRef<HTMLElement>(null);

  const [theme, setTheme] = useState(readTheme);

  const changeTheme = (next: Theme) => {
    applyTheme(next);
    rememberTheme(next);
    setTheme(next);
  };
  const openProject = projects.find((project) => project.id === openProjectId);

  useEffect(() => {
    if (!banner) return;
    const timeout = window.setTimeout(() => setBanner(null), 8000);
    return () => window.clearTimeout(timeout);
  }, [banner]);

  useEffect(() => { scrollArea.current?.scrollTo(0, 0); }, [tab, openProjectId]);

  const navigate = (next: TabKey) => {
    if (next === "projects") {
      setOpenProjectId(null);
      setRequestedTask(null);
    }
    if (next === "calendar") setCalendarProjectId(null);
    if (next === "breakdown") setBreakdownScope({});
    setTab(next);
  };

  const showProject = (id: number, date = "", view: "tasks" | "launch" = "tasks", filters: TaskFilters = {}) => {
    setProjectFilters(filters);
    setRequestedTask(null);
    setProjectView(view);
    setOpenProjectId(id);
    if (!activeSession) {
      setSelectedProjectId(id);
      setSelectedTaskId("");
    }
    setProjectDate(date);
    setTab("projects");
  };

  const loadCore = useCallback(async () => {
    const [projs, allTasks, active, cfg] = await Promise.all([
      window.api.listProjects(),
      window.api.listTasks(),
      window.api.getActiveSession(),
      window.api.getSettings(),
    ]);
    setProjects(projs);
    setTasks(allTasks);
    setActiveSession(active);
    setAppSettings(cfg);
    setSelectedProjectId((current) => projs.some((project) => project.id === current) ? current : projs[0]?.id ?? 0);
    return active;
  }, []);

  useEffect(() => {
    void loadCore().then((active) => {
      if (active) setSessionNotes(active.notes);
    }).catch((error) => setBanner(String(error)));
    loadActivity();
    const unsub = window.api.onSessionEvent((payload) => {
      const update=payload.activity;
      if(update){
        loadActivity();
      }else if(payload.type==="activity-read")loadActivity();
      else if (payload.message) setBanner(payload.message);
      if (payload.type === "started" || payload.type === "stopped") setSessionNotes("");
      void loadCore().catch((error) => setBanner(String(error)));
      setRefreshTick((t) => t + 1);
    });
    return unsub;
  }, [loadCore]);

  const openTaskInProject = useCallback((projectId: number, taskId: number) => {
    setOpenProjectId(projectId);
    setProjectDate("");
    setProjectFilters({});
    setProjectView("tasks");
    setRequestedTask((current) => ({ id: taskId, revision: (current?.revision ?? 0) + 1 }));
    setTab("projects");
  }, []);

  const openGuestChange=useCallback(async(projectId:number,taskId:number,created?:string)=>{
    if(document.querySelector("dialog.work-dialog[open]")&&!window.confirm("Open this task? Unsaved changes in the current dialog may be lost."))return;
    activityDialog.current?.close();
    setPaletteOpen(false);
    try{
      const latest=await window.api.listTasks();
      if(!latest.some(t=>t.id===taskId&&t.project_id===projectId&&(!created||t.created_at===created))){
        setBanner("This task is no longer available.");return;
      }
      setTasks(latest);
      openTaskInProject(projectId,taskId);
    }catch(error){setBanner(String(error))}
  },[openTaskInProject]);
  useEffect(() => window.api.onShowPinnedTaskInProject(openGuestChange), [openGuestChange]);

  const updateDashboardTask: DashboardTaskUpdate = async (taskId, changes) => {
    const updated = await window.api.updateTask(taskId, changes);
    if (!updated) {
      await loadCore().catch(() => {});
      throw new Error("This task no longer exists.");
    }
    setTasks((current) => current.map((task) => task.id === updated.id ? updated : task));
    setRefreshTick((current) => current + 1);
    await loadCore().catch((failure) => setBanner(String(failure)));
  };

  const saveTaskOrder = async (ids: number[], operation: () => Promise<void | { id: number; date: string }>) => {
    try {
      const rescheduled = await operation();
      const order = new Map(ids.map((id, index) => [id, index + 1]));
      setTasks((current) => current.map((task) => {
        const work_order = order.get(task.id);
        if (work_order === undefined) return task;
        return { ...task, work_order, scheduled_date: rescheduled?.id === task.id ? rescheduled.date : task.scheduled_date };
      }));
      await loadCore().catch((failure) => setBanner(String(failure)));
    } catch (failure) {
      await loadCore().catch(() => {});
      throw failure;
    }
  };

  // Global Ctrl+K for Command Palette
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Live stopwatch / Pomodoro countdown tick
  useEffect(() => {
    if (!activeSession) {
      setElapsedSec(0);
      return;
    }
    const update = () => {
      const diff = Math.max(0, Math.floor((Date.now() - new Date(activeSession.started_at).getTime()) / 1000));
      setElapsedSec(diff);

      // Pomodoro completion check -> chime + auto-log + start Break timer
      const pomoTotalSec = (appSettings?.pomodoro_minutes || 25) * 60;
      if (activeSession.mode === "pomodoro" && diff >= pomoTotalSec && pomodoroFinishedId !== activeSession.id) {
        setPomodoroFinishedId(activeSession.id);
        playChime();
        const breakMins = appSettings?.pomodoro_break_minutes || 5;
        window.api.stopSession(activeSession.id, sessionNotes || "Completed Pomodoro").then(() => {
          setActiveSession(null);
          setSessionNotes("");
          setBreakRemainingSec(breakMins * 60);
          setBanner(`Pomodoro complete! Take a ${breakMins}-minute break.`);
          window.api.notify("Pomodoro Complete!", `Great focus on ${activeSession.project_name}! Take a ${breakMins}m break.`);
          setRefreshTick((t) => t + 1);
          loadCore();
        });
      }
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [activeSession, appSettings, pomodoroFinishedId, sessionNotes, loadCore]);

  // Break countdown tick
  useEffect(() => {
    if (breakRemainingSec <= 0) return;
    const id = setInterval(() => {
      setBreakRemainingSec((prev) => {
        if (prev <= 1) {
          playChime();
          window.api.notify("Break Finished!", "Ready for your next focus session?");
          setBanner("Break finished — ready for your next focus session!");
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [breakRemainingSec > 0]);

  const handleStart = async (projectId?: number, taskId?: number | null) => {
    const pid = projectId || selectedProjectId || projects[0]?.id;
    if (!pid) return;
    const tid = taskId !== undefined ? taskId : tasks.some((task) => task.id === selectedTaskId && task.project_id === pid && task.status !== "done") ? Number(selectedTaskId) : null;
    if (activeSession?.project_id === pid && activeSession.task_id === tid) return;
    if (activeSession) await window.api.stopSession(activeSession.id, sessionNotes);
    const created = await window.api.startSession({
      project_id: pid,
      task_id: tid,
      notes: activeSession ? "" : sessionNotes,
      mode,
    });
    setActiveSession(created);
    setSessionNotes(created.notes);
    setSelectedProjectId(pid);
    setSelectedTaskId(tid ?? "");
    setRefreshTick((t) => t + 1);
    await loadCore();
  };

  const handleStop = async () => {
    if (!activeSession) return;
    await window.api.stopSession(activeSession.id, sessionNotes);
    setActiveSession(null);
    setSessionNotes("");
    setRefreshTick((t) => t + 1);
    await loadCore();
  };

  const startFocus = async (projectId?: number, taskId?: number | null) => {
    try {
      await handleStart(projectId, taskId);
    } catch (error) {
      setBanner(String(error));
      await loadCore().catch(() => {});
    }
  };

  const handleLaunchWorkMode = async (project: Project) => {
    if (launchLock.current) return;
    launchLock.current = true;
    if (project.launch_commands.length && (tab !== "projects" || openProjectId !== project.id)) showProject(project.id, "", "launch");
    setLaunchingId(project.id);
    try {
      const result = await window.api.launchWorkspace(project.id);
      const failed = result.statuses.filter((command) => command.state === "failed");
      if (!project.launch_commands.length || result.launched.length || result.statuses.some((command) => command.state === "running" || command.state === "starting")) {
        if (activeSession?.project_id !== project.id) await handleStart(project.id, null);
      }
      const messages = [
        result.launched.length ? "Started " + result.launched.join(", ") + "." : "",
        failed.length ? "Check command output for " + failed.map((command) => command.name).join(", ") + "." : "",
        ...result.errors,
      ].filter(Boolean);
      setBanner(messages.join(" ") || (project.launch_commands.length ? "Project commands are already running." : "Focus active for " + project.name + "."));
    } catch (error) {
      setBanner(String(error));
    } finally {
      launchLock.current = false;
      setLaunchingId(null);
    }
  };

  const handleQuickSendReport = async () => {
    const res = await window.api.sendReportNow();
    setBanner(res.message);

  };

  const timerDisplaySec =
    activeSession?.mode === "pomodoro"
      ? Math.max(0, (appSettings?.pomodoro_minutes || 25) * 60 - elapsedSec)
      : elapsedSec;

  const projectTasks = tasks.filter((t) => t.project_id === selectedProjectId && t.status !== "done");

  const navItems: { key: TabKey; label: string; icon: React.ElementType }[] = [
    { key: "dashboard", label: "Dashboard", icon: LayoutDashboard },
    { key: "projects", label: "Projects", icon: FolderKanban },
    { key: "breakdown", label: "Task breakdown", icon: BarChart3 },
    { key: "calendar", label: "Calendar", icon: CalendarDays },
    { key: "timeline", label: "Daily Timeline", icon: Clock },
    { key: "devhub", label: "Developer tools", icon: Terminal },
    { key: "settings", label: "Settings", icon: Settings },
  ];

  return (
    <div className="desktop-app h-screen w-screen flex flex-col bg-slate-950 text-slate-100 overflow-hidden border border-slate-800/80">
      {/* 1. Native Frameless Desktop Titlebar */}
      <TitleBar
        activeSession={activeSession}
        timerDisplaySec={timerDisplaySec}
        onOpenPalette={() => setPaletteOpen(true)}
        theme={theme}
        onThemeToggle={() => changeTheme(theme === "dark" ? "light" : "dark")}
      />

      {tab!=="settings" && <UpdatePanel state={software}/>}
      {/* 2. Desktop Body (Sidebar + Main Workspace) */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Native Compact Sidebar */}
        <aside className="desktop-sidebar w-52 shrink-0 border-r border-slate-800/90 flex flex-col justify-between py-3 px-2.5">
          <div className="space-y-5 overflow-y-auto">
            <div>
              <div className="px-2.5 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Workspace
              </div>
              <nav className="space-y-0.5">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = tab === item.key;
                  return (
                    <button
                      key={item.key}
                      title={item.label}
                      aria-current={isActive ? "page" : undefined}
                      onClick={() => navigate(item.key)}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] font-medium transition-colors ${
                        isActive
                          ? "bg-cyan-500/15 text-cyan-300 border border-cyan-500/25"
                          : "text-slate-400 hover:text-slate-100 hover:bg-slate-800/60 border border-transparent"
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
                <button title="Recent guest changes" className="flex items-center gap-2.5 w-full px-2.5 py-2 rounded-lg text-[13px] hover:bg-slate-800/60" onClick={()=>{setLimit(50);loadActivity();activityDialog.current?.showModal()}}>
                  <Bell size={16}/> Guest activity {unread>0&&<strong className="ml-auto rounded-full px-2 bg-indigo-600 text-white">{unread}</strong>}
                </button>
                <InboxButton/>
              </nav>
              <dialog ref={activityDialog} aria-label="Guest activity" className="m-auto rounded-xl p-0 w-[520px] max-h-[75vh] backdrop:bg-black/50" style={{background:"var(--panel)",color:"var(--ink)"}}>
                <div className="sticky top-0 p-4 flex items-center justify-between border-b" style={{background:"var(--panel)",borderColor:"var(--line)"}}>
                  <strong>Guest activity · {unread} unread</strong>
                  <button className="work-button" disabled={!unread} onClick={()=>loadActivity(updates[0].id,true)}>Mark all as read</button>
                  <button className="work-button" onClick={()=>activityDialog.current?.close()}>Close</button>
                </div>
                {!updates.length&&<p className="p-5">Guest task changes and uploads will appear here.</p>}
                {updates.slice(0,limit).map(a=><button key={a.id} title="Open task" className="block w-full p-4 text-left border-b hover:bg-indigo-400/10" style={{borderColor:"var(--line)",overflowWrap:"anywhere"}} onClick={()=>{loadActivity(a.id);void openGuestChange(a.projectId,a.taskId,a.created)}}>
                  <small className="float-right ml-2">{new Date(a.time).toLocaleString()}</small>
                  {!a.read&&<strong style={{color:"var(--accent)"}}>● Unread · </strong>}<strong>{a.guest} · {a.project}</strong>
                  <div className="text-sm my-1">{a.action}</div>
                  <span style={{color:"var(--accent)"}}>{a.title} ↗</span>
                </button>)}
                {limit<updates.length&&<button className="work-button m-3" onClick={()=>setLimit(limit+50)}>Show older</button>}
              </dialog>
            </div>

            {/* Quick Project Switcher (Native Desktop Feel) */}
            {projects.length > 0 && (
              <div>
                <div className="px-2.5 mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Projects
                </div>
                <div className="space-y-0.5">
                  {projects.slice(0, 6).map((p) => {
                    const isFocusing = activeSession?.project_id === p.id;
                    return (
                      <button
                        key={p.id}
                        onClick={() => showProject(p.id)}
                        className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-xs transition-colors ${
                          isFocusing
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/50"
                        }`}
                        title={"Open " + p.name}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${isFocusing ? "animate-pulse" : ""}`}
                            style={{ backgroundColor: p.color }}
                          />
                          <span className="truncate">{p.name}</span>
                        </span>
                        {isFocusing && <span className="text-[10px] font-mono text-emerald-400">LIVE</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="pt-2 border-t border-slate-800/80 px-2">
            <button
              onClick={() => setPaletteOpen(true)}
              className="w-full flex items-center justify-between px-2 py-1.5 rounded-md bg-slate-900/90 hover:bg-slate-800 border border-slate-800 text-[11px] text-slate-400 hover:text-slate-200 transition-colors"
            >
              <span className="flex items-center gap-1.5">
                <Keyboard className="w-3 h-3 text-cyan-400" /> Commands
              </span>
              <kbd className="font-mono text-[10px] text-cyan-300">Ctrl+K</kbd>
            </button>
          </div>
        </aside>

        {/* Main Workspace Column */}
        <div className="flex-1 flex flex-col min-w-0 overflow-hidden bg-slate-950">
          {/* Compact Desktop Focus Control Strip */}
          <header className="desktop-focus shrink-0 border-b border-slate-800/90 px-5 py-2.5">
            {banner && (
              <div role="status" className="mb-2 px-3 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs">
                {banner}
              </div>
            )}

            {breakRemainingSec > 0 && !activeSession && (
              <div className="mb-2 flex items-center justify-between gap-3 px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs">
                <div className="flex items-center gap-2 font-medium">
                  <Coffee className="w-3.5 h-3.5" />
                  <span>
                    Break Time Remaining:{" "}
                    <strong className="font-mono text-sm">{formatStopwatch(breakRemainingSec)}</strong>
                  </span>
                </div>
                <button
                  onClick={() => setBreakRemainingSec(0)}
                  className="px-2.5 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 font-semibold"
                >
                  Skip Break
                </button>
              </div>
            )}

            {activeSession ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-full animate-pulse shrink-0"
                    style={{ backgroundColor: activeSession.project_color || "#06b6d4" }}
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-xs text-slate-50 truncate">
                        {activeSession.project_name}
                      </span>
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 uppercase font-semibold">
                        {activeSession.mode}
                      </span>
                      <span className="text-[11px] text-slate-400">
                        since {formatClock(activeSession.started_at)}
                        {activeSession.task_title ? ` · ${activeSession.task_title}` : ""}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2.5">
                  <input
                    value={sessionNotes}
                    onChange={(e) => setSessionNotes(e.target.value)}
                    placeholder="What are you working on?"
                    className="w-56 px-2.5 py-1 rounded-md bg-slate-950 border border-slate-700/90 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
                  />
                  <span className="font-mono text-lg font-bold text-cyan-400 tabular-nums min-w-[84px] text-right">
                    {formatStopwatch(timerDisplaySec)}
                  </span>
                  <button
                    onClick={handleStop}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold transition-colors"
                  >
                    <Square className="w-3 h-3 fill-current" />
                    Stop &amp; Log
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
                  <select
                    aria-label="Focus project"
                    value={selectedProjectId}
                    onChange={(e) => {
                      setSelectedProjectId(Number(e.target.value));
                      setSelectedTaskId("");
                    }}
                    className="px-2.5 py-1.5 rounded-md bg-slate-950 border border-slate-700/90 text-xs font-medium text-slate-100 focus:outline-none focus:border-cyan-500"
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label="Focus task"
                    value={projectTasks.some((task) => task.id === selectedTaskId) ? selectedTaskId : ""}
                    onChange={(e) => setSelectedTaskId(e.target.value ? Number(e.target.value) : "")}
                    className="px-2.5 py-1.5 rounded-md bg-slate-950 border border-slate-700/90 text-xs text-slate-200 focus:outline-none focus:border-cyan-500 max-w-[210px]"
                  >
                    <option value="">General project work</option>
                    {projectTasks.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))}
                  </select>

                  <input
                    value={sessionNotes}
                    onChange={(e) => setSessionNotes(e.target.value)}
                    placeholder="Session note..."
                    className="flex-1 min-w-[150px] px-2.5 py-1.5 rounded-md bg-slate-950 border border-slate-700/90 text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
                  />
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <div className="flex bg-slate-950 border border-slate-800 rounded-md p-0.5 text-[11px]">
                    {(["focus", "pomodoro"] as const).map((m) => (
                      <button
                        key={m}
                        onClick={() => setMode(m)}
                        className={`px-2 py-0.5 rounded capitalize font-medium transition-colors ${
                          mode === m ? "bg-slate-800 text-cyan-300" : "text-slate-400 hover:text-slate-200"
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>

                  <button
                    onClick={() => void startFocus()}
                    disabled={projects.length === 0}
                    className="work-button primary"
                    title="Start the focus timer for the selected project or task"
                  >
                    <Play className="w-3 h-3 fill-current" />
                    Start Focus
                  </button>
                </div>
              </div>
            )}
          </header>

          {/* Active Page Content */}
          <main ref={scrollArea} className={"desktop-content flex-1 overflow-y-auto " + (tab === "projects" || tab === "calendar" || tab === "breakdown" ? "" : "p-5")}>
            {tab === "dashboard" && <DashboardWorkspace projects={projects} tasks={tasks} refreshTick={refreshTick}
              onOpenTask={openTaskInProject} onUpdateTask={updateDashboardTask} onReorder={(ids) => saveTaskOrder(ids, () => window.api.reorderPendingTasks(ids))}
              onMoveTask={(id, ids, destination) => saveTaskOrder(ids, async () => ({
                id, date: await window.api.moveTaskWithOrder(id, ids, destination),
              }))} />}
            {tab === "projects" && (openProject ? (
              <ProjectDetailPage
                key={openProject.id + ":" + projectDate + ":" + (requestedTask?.revision ?? 0)}
                project={openProject}
                tasks={tasks}
                initialDate={projectDate}
                initialView={projectView}
                initialTaskId={requestedTask?.id}
                initialFilters={projectFilters}
                onBreakdown={(filters) => {
                  setBreakdownScope({ projectId: openProject.id, ...filters });
                  setTab("breakdown");
                }}
                onBack={() => { setOpenProjectId(null); setRequestedTask(null); }}
                onCalendar={(date) => {
                  setCalendarProjectId(openProject.id);
                  setCalendarDate(date);
                  setTab("calendar");
                }}
                onChanged={async () => { await loadCore(); setRefreshTick((t) => t + 1); }}
                onReorder={(ids) => saveTaskOrder(ids, () => window.api.reorderProjectTasks(openProject.id, ids))}
                onLaunch={handleLaunchWorkMode}
                launchingId={launchingId}
                onStartFocus={startFocus}
              />
            ) : (
              <ProjectsPage projects={projects} onChanged={async () => { await loadCore(); }} onOpen={showProject} onLaunch={handleLaunchWorkMode} launchingId={launchingId} />
            ))}
            {tab === "breakdown" && <TaskBreakdownPage
              projects={projects}
              tasks={tasks}
              initialScope={breakdownScope}
              onViewTasks={(id, filters) => showProject(id, "", "tasks", filters)}
            />}
            {tab === "calendar" && <CalendarPage
              projects={projects}
              tasks={tasks}
              selected={calendarDate}
              projectId={projects.some((project) => project.id === calendarProjectId) ? calendarProjectId : null}
              onSelect={setCalendarDate}
              onProjectFilter={setCalendarProjectId}
              onMoveTask={async (id, date) => {
                await window.api.moveCalendarTask(id, date);
                await loadCore();
              }}
              onOpenTask={openTaskInProject}
              onOpenProject={showProject}
            />}
            {tab === "timeline" && (
              <TimelinePage
                projects={projects}
                tasks={tasks}
                refreshTick={refreshTick}
                onChanged={() => {
                  loadCore();
                  setRefreshTick((t) => t + 1);
                }}
              />
            )}
            {tab === "devhub" && <DevHubPage projects={projects} />}
            {tab === "settings" && <SettingsPage projects={projects} theme={theme} onThemeChange={changeTheme} onSettingsChanged={async () => { await loadCore(); }} />}
          </main>
        </div>
      </div>

      {/* 3. Native VS Code–Style Bottom Status Bar */}
      <footer className="desktop-status h-6 shrink-0 border-t border-slate-800/90 px-3 flex items-center justify-between text-[11px] text-slate-400 select-none">
        <div className="flex items-center gap-3 min-w-0">
          <span className="flex items-center gap-1.5">
            <Radio
              className={`w-3 h-3 ${activeSession ? "text-emerald-400 animate-pulse" : "text-slate-500"}`}
            />
            {activeSession ? (
              <span className="text-emerald-300 font-medium truncate">
                Focusing: {activeSession.project_name} ({formatStopwatch(timerDisplaySec)})
              </span>
            ) : (
              <span>Ready</span>
            )}
          </span>
          <span className="text-slate-700">|</span>
          <span>{projects.length} {projects.length===1?"Project":"Projects"}</span>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <span className="hidden sm:inline">
            <kbd className="font-mono text-cyan-300/90">Ctrl+Shift+S</kbd> Toggle focus
          </span>
          <span className="text-slate-700 hidden sm:inline">|</span>
          <span className="hidden sm:inline">
            <kbd className="font-mono text-cyan-300/90">Ctrl+Shift+D</kbd> Show app
          </span>
          <span className="text-slate-700">|</span>
          <span className="text-slate-500 font-mono">{software && "v"+software.current}</span>
        </div>
      </footer>

      {/* 4. Global Command Palette (Ctrl+K) */}
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        projects={projects}
        activeSession={activeSession}
        onNavigate={navigate}
        onStartFocus={(pid) => startFocus(pid, null)}
        onStopFocus={handleStop}
        onLaunchWorkMode={handleLaunchWorkMode}
        onSendReport={handleQuickSendReport}
      />
    </div>
  );
}
