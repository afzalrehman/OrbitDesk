import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { ArrowLeft, BarChart3, CalendarDays, CheckCircle2, Circle, Paperclip, Folder, FolderOpen, GitBranch, Pencil, Pin, Play, Plus, StickyNote, Search, Settings2, Square, Terminal, Trash2 } from "lucide-react";
import type { CommandStatus, LaunchCommand, Project, Task } from "../types";
import { formatClock, formatDuration, todayISO } from "../utils/time";
import TaskEditor from "../components/TaskEditor";
import { TaskReorderHandle, useTaskReorder } from "../components/TaskReorderHandle";
import { useTaskDragScroll } from "./useTaskDragScroll";
import { compareWorkOrder } from "../utils/taskOrder";
import WorkspaceDialog from "../components/WorkspaceDialog";
import WorkspaceChooser from "../components/WorkspaceChooser";
import Collaboration from "./Collaboration";
import ProjectNotes from "../components/ProjectNotes";
import { isWorkspaceUrl, splitWorkspaceUrls } from "../../electron/workspaceUrls";
import TaskPersonOptions from "../components/TaskPersonOptions";
import { allPeople, assigneeLabel, priorities, personKey, requesterLabel, personOptions, type TaskFilters } from "../utils/taskPeople";

const statusNames: Record<Task["status"], string> = { todo: "To do", in_progress: "In progress", done: "Done" };
const activeStates = ["starting", "running", "stopping"];
const pageSize = 15;
const pageHoverDelay = 650;

function compareProjectTasks(a: Task, b: Task) {
  return compareWorkOrder(a, b) || (a.scheduled_date ?? "9999").localeCompare(b.scheduled_date ?? "9999") || b.id - a.id;
}

export default function ProjectDetailPage({ project, tasks, initialDate, initialView, initialTaskId, initialFilters, onBack, onCalendar, onBreakdown, onChanged, onReorder, onLaunch, launchingId, onStartFocus }: {
  project: Project;
  tasks: Task[];
  initialDate: string;
  initialView: "tasks" | "launch";
  initialTaskId?: number;
  initialFilters: TaskFilters;
  onBack: () => void;
  onCalendar: (date: string) => void;
  onBreakdown: (filters: TaskFilters) => void;
  onChanged: () => Promise<void>;
  onReorder: (ids: number[]) => Promise<void>;
  onLaunch: (project: Project) => Promise<void>;
  launchingId: number | null;
  onStartFocus: (projectId: number, taskId: number) => Promise<void>;
}) {
  const [view, setView] = useState<"tasks" | "notes" | "launch" | "team" | "git">(initialView);
  const [date, setDate] = useState(initialDate);
  const [unscheduled, setUnscheduled] = useState(false);
  const [status, setStatus] = useState<TaskFilters["status"]>(initialFilters.status || "pending");
  const [requester, setRequester] = useState(initialFilters.requester ?? allPeople);
  const [assignee, setAssignee] = useState(initialFilters.assignee ?? allPeople);
  const [priority, setPriority] = useState<TaskFilters["priority"]>(initialFilters.priority ?? "");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [savingOrder, setSavingOrder] = useState(false);
  const savingOrderRef = useRef(false);
  const [orderSaved, setOrderSaved] = useState(false);
  const pageHover = useRef<{ direction: number; timer: number; opened: boolean } | null>(null);
  const [editor, setEditor] = useState<Task | "new" | null>(() => tasks.find((task) => task.project_id === project.id && task.id === initialTaskId) ?? null);
  const [galleryTaskId, setGalleryTaskId] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<Task | "project" | null>(null);
  const [removing, setRemoving] = useState(false);
  const [commands, setCommands] = useState<CommandStatus[]>([]);
  const [gitInfo,setGitInfo]=useState({label:"Checking Git…",hint:"",attention:false});
  function showGit(r:{branch:string;remote:boolean|string;checked:string;tracked:boolean;dirty:boolean;behind:number;ahead:number}){
    const {branch,remote,checked,tracked,dirty,behind,ahead}=r;
    const status=!remote?"No origin":!checked||!tracked?"Pull status unknown":behind&&ahead?"Diverged · "+behind+" incoming":behind?"Pull needed · "+behind+(dirty?" · Local edits":""):ahead?"No pull · "+ahead+" ahead":"Up to date";
    setGitInfo({label:branch+" · "+status,hint:(checked?"Checked "+new Date(checked).toLocaleTimeString()+" · ":"")+"Open GitHub to review commits",attention:!!behind||!checked||!tracked});
  }
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const isRunning = commands.some((command) => activeStates.includes(command.state));

  useEffect(() => {
    let disposed = false;
    const refresh = async () => {
      try {
        const next = await window.api.projectCommandStatus(project.id);
        if (!disposed) setCommands(next);
      } catch (failure) {
        if (!disposed) setError(String(failure));
      }
    };
    void refresh();
    const timer = window.setInterval(refresh, 1000);
    return () => { disposed = true; window.clearInterval(timer); };
  }, [project.id, launchingId]);

  useEffect(() => {
    let disposed = false;
    if(view==="git"||launchingId===project.id)return;
    setGitInfo({label:project.repo_path?"Checking Git…":"Connect Git",hint:"Open GitHub",attention:false});
    if (project.repo_path) {
      void window.api.repo(project.id,"summary",{}).then(r=>{if(!disposed)showGit(r)})
        .catch(()=>{if(!disposed)setGitInfo({label:"Git status unavailable",hint:"Open GitHub to check the repository",attention:true})});
    }
    return () => { disposed = true; };
  }, [project.id, project.repo_path, view==="git",launchingId===project.id]);

  const perform = async (operation: () => Promise<void>) => {
    setError("");
    try { await operation(); } catch (failure) { setError(String(failure)); }
  };
  const remove = async () => {
    if (removing || !confirm) return;
    setRemoving(true);
    await perform(async () => {
      if (confirm === "project") await window.api.deleteProject(project.id);
      else await window.api.deleteTask(confirm.id);
      await onChanged();
      if (confirm === "project") onBack();
      setConfirm(null);
    });
    setRemoving(false);
  };

  const projectTasks = useMemo(() => tasks.filter((task) => task.project_id === project.id).sort(compareProjectTasks), [tasks, project.id]);
  const projectRequesters = useMemo(() => personOptions(projectTasks, "requested_by"), [projectTasks]);
  const projectAssignees = useMemo(() => personOptions(projectTasks, "assigned_to"), [projectTasks]);
  const knownRequesters = useMemo(() => personOptions(tasks, "requested_by"), [tasks]);
  const knownAssignees = useMemo(() => personOptions(tasks, "assigned_to"), [tasks]);
  const visible = useMemo(() => {
    const search = query.trim().toLowerCase();
    return projectTasks.filter((task) =>
      (status === "pending" ? task.status !== "done" : !status || task.status === status) &&
      (!requester || personKey(task.requested_by) === requester) &&
      (!assignee || personKey(task.assigned_to) === assignee) &&
      (!priority || task.priority === priority) &&
      (!date || task.scheduled_date === date) &&
      (!unscheduled || !task.scheduled_date) &&
      (task.title + " " + task.description + " " + task.requested_by + " " + task.assigned_to).toLowerCase().includes(search)
    );
  }, [projectTasks, status, requester, assignee, priority, date, unscheduled, query]);
  const lastPage = Math.max(0, Math.ceil(visible.length / pageSize) - 1);
  const currentPage = Math.min(page, lastPage);
  const pageStart = currentPage * pageSize;
  const nextPageStart = pageStart + pageSize;

  const visibleIds = visible.map((task) => task.id);
  const reorderTasks = async (ids: number[], movedId: number) => {
    if (savingOrderRef.current) return;
    const visibleIdSet = new Set(visibleIds);
    let index = 0;
    const ordered = projectTasks.map((task) => visibleIdSet.has(task.id) ? ids[index++] : task.id);
    const destinationPage = Math.floor(ids.indexOf(movedId) / pageSize);
    savingOrderRef.current = true;
    setSavingOrder(true);
    setOrderSaved(false);
    await perform(async () => {
      await onReorder(ordered);
      if (destinationPage !== currentPage) setPage(destinationPage);
      setOrderSaved(true);
    });
    savingOrderRef.current = false;
    setSavingOrder(false);
  };
  const reorder = useTaskReorder(visibleIds, savingOrder, (ids, movedId) => void reorderTasks(ids, movedId));
  const taskDragScroll = useTaskDragScroll(reorder.isDragging, reorder.markDrop);
  const rows = visible.flatMap((task, index) => {
    const offPage = index < pageStart || index >= nextPageStart;
    return !offPage || task.id === reorder.draggedTaskId ? [{ task, index, offPage }] : [];
  });
  const cancelPageHover = () => {
    if (pageHover.current) window.clearTimeout(pageHover.current.timer);
    pageHover.current = null;
  };
  useEffect(() => {
    if (reorder.draggedTaskId === null) cancelPageHover();
  }, [reorder.draggedTaskId]);
  useEffect(() => cancelPageHover, [view, visible]);

  const pageDrop = (direction: -1 | 1) => {
    const destination = currentPage + direction;
    const boundary = direction === 1 ? visible[nextPageStart] : visible[pageStart - 1];
    // A quick drop still puts the task just inside the adjacent page.
    const drop = reorder.row(boundary?.id, direction === 1);
    return {
      ...drop,
      onDragOver: (event: DragEvent<HTMLButtonElement>) => {
        if (!reorder.isDragging() || savingOrder || destination < 0 || destination > lastPage) return;
        drop.onDragOver(event);
        if (pageHover.current?.direction === direction) return;
        cancelPageHover();
        const hover = {
          direction,
          opened: false,
          timer: window.setTimeout(() => {
            if (!reorder.isDragging()) return;
            hover.opened = true;
            reorder.clearDropIndicator();
            setPage(destination);
          }, pageHoverDelay),
        };
        pageHover.current = hover;
      },
      onDragLeave: cancelPageHover,
      onDrop: (event: DragEvent<HTMLButtonElement>) => {
        const opened = pageHover.current?.opened;
        cancelPageHover();
        if (opened) {
          event.preventDefault();
          reorder.clearDrag();
        } else {
          drop.onDrop(event);
        }
      },
    };
  };

  return (
    <section className="work-view detail-view">
      <nav className="work-crumb" aria-label="Project navigation">
        <button onClick={onBack}><ArrowLeft size={15} /> Projects</button><span>/</span><span>{project.name}</span>
      </nav>
      <header className="work-heading">
        <div className="work-project-heading">
          <span className="work-project-icon large" style={{ color: project.color }}><Folder size={25} /></span>
          <div className="min-w-0">
            <h1>{project.name}</h1>
            {project.description && <p>{project.description}</p>}
          </div>
        </div>
        <div className="work-actions">
          <button className="work-button" onClick={() => onCalendar(date || todayISO())} title="Open the calendar filtered to this project"><CalendarDays size={16} /> Calendar</button>
          <button className="work-button primary" disabled={launchingId !== null}
            onClick={() => { if (project.launch_commands.length) setView("launch"); void onLaunch(project); }}
            title={project.launch_commands.length ? "Run saved commands and start focus" : "Open linked workspace and start focus"}>
            <Play size={16} />{launchingId === project.id ? "Starting..." : "Start work"}
          </button>
        </div>
      </header>
      <div className="work-meta">
        <div className="detail-meter" aria-hidden="true"><i style={{background: project.color, width: 100 * project.done_task_count / (project.task_count || 1) + "%"}}/></div>
        <span>{project.done_task_count} / {project.task_count} tasks done</span>
        <span>{formatDuration(project.today_seconds)} focused today</span>
        <button className="work-button" style={gitInfo.attention?{borderColor:"var(--accent)",color:"var(--accent)"}:{}} onClick={()=>setView("git")} title={gitInfo.hint}><GitBranch size={14}/>{gitInfo.label}</button>
        <button className="work-button quiet project-breakdown-link" onClick={() => onBreakdown({ requester, assignee, priority })}>
          <BarChart3 size={15} /> Task breakdown
        </button>
      </div>
      <div className="work-tabs" aria-label="Project sections">
        <button className={view === "tasks" ? "selected" : ""} aria-pressed={view === "tasks"} onClick={() => setView("tasks")}>Tasks</button>
        <button className={view === "notes" ? "selected" : ""} aria-pressed={view === "notes"} onClick={() => setView("notes")}><StickyNote size={15} /> Notes</button>
        <button className={view==="team"?"selected":""} onClick={()=>setView("team")}><BarChart3 size={15}/> Team & reports</button>
        <button className={view==="git"?"selected":""} onClick={()=>setView("git")}><GitBranch size={15}/> GitHub</button>
        <button className={view === "launch" ? "selected" : ""} aria-pressed={view === "launch"} onClick={() => setView("launch")}><Settings2 size={15} /> Launch & settings</button>
      </div>
      {error && <p className="work-error" role="alert">{error}</p>}
      {view==="team"||view==="git"?<Collaboration key={project.id+view} project={project} git={view==="git"} onRepo={r=>r?showGit({...r,behind:r.incoming.length,ahead:r.outgoing.length}):setGitInfo({label:"Git status unavailable",hint:"Check repository",attention:true})} onChanged={onChanged}/>:view === "tasks" ? (
        <div className="work-panel project-task-panel" {...taskDragScroll}>
          <div className="work-tabs px-4" aria-label="Task groups">
            <button className={status&&status!=="done"?"selected":""} onClick={()=>{setStatus("pending");setPage(0)}}>Pending · {projectTasks.filter(t=>t.status!=="done").length}</button>
            <button className={status==="done"?"selected":""} onClick={()=>{setStatus("done");setPage(0)}}>Done · {projectTasks.filter(t=>t.status==="done").length}</button>
            <button className={status===""?"selected":""} onClick={()=>{setStatus("");setPage(0)}}>All · {projectTasks.length}</button>
          </div>
          <div className="work-toolbar task-toolbar">
            <label className="work-search"><Search size={16} /><input aria-label="Search tasks" placeholder="Search tasks" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} /></label>
            <select aria-label="Task status" value={status} onChange={(event) => { setStatus(event.target.value as TaskFilters["status"]); setPage(0); }}>
              <option value="">All statuses</option><option value="pending">Pending</option><option value="todo">To do</option><option value="in_progress">In progress</option><option value="done">Done</option>
            </select>
            <select aria-label="Filter tasks by requester" title="Filter tasks by requester" value={requester}
              onChange={(event) => { setRequester(event.target.value); setPage(0); }}>
              <TaskPersonOptions field="requested_by" options={projectRequesters} selected={requester} />
            </select>
            <select aria-label="Filter tasks by assignee" title="Filter tasks by assignee" value={assignee}
              onChange={(event) => { setAssignee(event.target.value); setPage(0); }}>
              <TaskPersonOptions field="assigned_to" options={projectAssignees} selected={assignee} />
            </select>
            <select aria-label="Filter tasks by priority" title="Filter tasks by priority" value={priority}
              onChange={(event) => { setPriority(event.target.value as TaskFilters["priority"]); setPage(0); }}>
              <option value="">All priorities</option>
              {priorities.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
            <input type="date" aria-label="Filter by scheduled date" title="Filter by scheduled date" value={date}
              onChange={(event) => { setDate(event.target.value); setUnscheduled(false); setPage(0); }} />
            <button className="work-button quiet" aria-pressed={unscheduled} title="Show tasks without a scheduled date"
              onClick={() => { setUnscheduled(!unscheduled); setDate(""); setPage(0); }}>Unscheduled</button>
            {date && <button className="work-button quiet" onClick={() => { setDate(""); setPage(0); }}>Clear date</button>}
            <button className="work-button primary ml-auto" onClick={() => setEditor("new")}><Plus size={15} /> Add task</button>
          </div>
          <div className="sr-only" role="status">{orderSaved ? "Work order saved." : ""}</div>
          <table className="work-table task-table">
            <thead><tr><th>Task</th><th>Status</th><th>Scheduled</th><th className="finished-col">Completed</th><th>Requested by</th><th>Assigned to</th><th>Priority</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{rows.map(({ task, index, offPage }) => (
              <tr key={task.id} data-task-id={task.id} className={offPage ? "task-drag-source-off-page" : undefined}
                aria-hidden={offPage || undefined} {...reorder.row(task.id)}>
                <td>
                  <div className="work-task-name">
                    <TaskReorderHandle {...reorder.handle(task, index)} />
                    <button className="work-icon" title={task.status === "done" ? "Reopen task" : "Mark task done"}
                      aria-label={task.status === "done" ? "Reopen task" : "Mark task done"}
                      onClick={() => void perform(async () => {
                        await window.api.updateTask(task.id, { status: task.status === "done" ? "todo" : "done" });
                        await onChanged();
                      })}>
                      {task.status === "done" ? <CheckCircle2 size={17} className="text-emerald-300" /> : <Circle size={17} />}
                    </button>
                    {task.work_order != null && <span className="task-order-badge" title={"Work order " + task.work_order}>#{task.work_order}</span>}
                    <button className="work-task-title" onClick={() => setEditor(task)} title={task.title}>
                      <span>{task.title}</span>
                      {task.description && <small>{task.description.split("\n")[0].replace(/^\s*[-*•]\s+/, "")}</small>}
                    </button>
                    {task.images.length > 0 && <button className="work-button quiet task-image-count"
                      title={"Open task attachments (" + task.images.length + ")"} aria-label={"Open attachments for " + task.title}
                      onClick={() => { setGalleryTaskId(task.id); setEditor(task); }}>
                      <Paperclip size={13} />{task.images.length}
                    </button>}
                  </div>
                </td>
                <td><span className={"work-status " + task.status}>{statusNames[task.status]}</span></td>
                <td>{task.scheduled_date ? new Date(task.scheduled_date + "T12:00:00").toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) : "Unscheduled"}</td>
                <td className="finished-col">{task.status === "done" && task.completed_at ?
                  <time dateTime={task.completed_at} title={"Completed "+new Date(task.completed_at).toLocaleString()}>
                    <span>{new Date(task.completed_at).toLocaleDateString([], {day:"numeric",month:"short",year:"numeric"})}</span>
                    <small>{formatClock(task.completed_at)}</small>
                  </time> : <span className="work-muted">—</span>}</td>
                <td><span className="task-person-name" title={task.requested_by || requesterLabel}>{task.requested_by || requesterLabel}</span></td>
                <td><span className="task-person-name" title={task.assigned_to || assigneeLabel}>{task.assigned_to || assigneeLabel}</span></td>
                <td className={"capitalize priority-" + task.priority}>{task.priority}</td>
                <td><div className="work-actions">
                  <button className="work-icon" title="Start focus on this task" aria-label="Start focus on this task" disabled={task.status === "done"} onClick={() => void onStartFocus(project.id, task.id)}><Play size={15} /></button>
                  <button className="work-icon" title="Pin to screen" aria-label={"Pin " + task.title + " to screen"}
                    onClick={() => void perform(() => window.api.pinTask(task.id))}><Pin size={15} /></button>
                  <button className="work-icon" title="Edit task" aria-label="Edit task" onClick={() => setEditor(task)}><Pencil size={15} /></button>
                  <button className="work-icon danger" title="Delete task" aria-label="Delete task" onClick={() => setConfirm(task)}><Trash2 size={15} /></button>
                </div></td>
              </tr>
            ))}</tbody>
          </table>
          {visible.length === 0 && <div className="work-empty"><p>{projectTasks.length ? "No tasks match these filters." : "Add your first task to this project."}</p></div>}
          {visible.length > pageSize && <nav className="work-pagination task-pagination" aria-label="Task pages">
            <span className="task-page-guide">Hover over Previous or Next while dragging, then drop onto a task row.</span>
            <span>Page {currentPage + 1} of {lastPage + 1}</span>
            <button className="work-button quiet" disabled={currentPage === 0 || savingOrder}
              title="Hover while dragging to open the previous page, or drop here to move the task to its end"
              onClick={() => setPage(currentPage - 1)} {...pageDrop(-1)}>Previous</button>
            <button className="work-button quiet" disabled={currentPage === lastPage || savingOrder}
              title="Hover while dragging to open the next page, or drop here to move the task to its start"
              onClick={() => setPage(currentPage + 1)} {...pageDrop(1)}>Next</button>
          </nav>}
        </div>
      ) : view === "notes" ? (
        <ProjectNotes key={project.id} projectId={project.id} />
      ) : (
        <>
          <LaunchSettings project={project} onChanged={onChanged} running={isRunning} />
          <div className="work-panel work-settings-section">
            <div className="work-settings-heading">
              <h2><Terminal size={17} /> Command output</h2>
              <div className="work-actions">
                <button className="work-button" title="Choose an editor, File Explorer, or a custom app"
                  onClick={() => { setNotice(""); setWorkspaceOpen(true); }}><FolderOpen size={15} /> Open workspace</button>
                <button className="work-button" disabled={!isRunning} title="Stop this project's running commands and child processes"
                  onClick={() => void perform(async () => setCommands(await window.api.stopProjectCommands(project.id)))}><Square size={14} /> Stop commands</button>
              </div>
            </div>
            {notice && <p className="work-muted" role="status">{notice}</p>}
            {!commands.length && <p className="work-muted">Use Start work to see command status and output here.</p>}
            {commands.map((command, index) => (
              <details key={index} className="command-output" open={command.state === "failed" ? true : undefined}>
                <summary><span>{command.name}</span><span className={"command-state state-" + command.state}>{command.state}</span></summary>
                <pre tabIndex={0}>{command.output || (activeStates.includes(command.state) ? "Waiting for output..." : "No command output.")}</pre>
              </details>
            ))}
          </div>
          <div className="work-actions"><button className="work-button danger" onClick={() => setConfirm("project")}><Trash2 size={15} /> Delete project</button></div>
        </>
      )}
      {workspaceOpen && <WorkspaceChooser project={project} onClose={() => setWorkspaceOpen(false)} onOpened={setNotice} />}
      {editor && <TaskEditor task={editor === "new" ? undefined : tasks.find((task) => task.id === editor.id) ?? editor} projectId={project.id}
        focusGallery={editor !== "new" && galleryTaskId === editor.id}
        requesters={knownRequesters} assignees={knownAssignees}
        initialRequester={projectRequesters.find(({ key }) => key === requester)?.name}
        initialAssignee={projectAssignees.find(({ key }) => key === assignee)?.name}
        initialPriority={priority || undefined} initialDate={unscheduled ? "" : date || todayISO()} onChanged={onChanged} onClose={() => { setEditor(null); setGalleryTaskId(null); }} />}
      {confirm && (
        <WorkspaceDialog title={confirm === "project" ? "Delete project?" : "Delete task?"} onClose={() => { if (!removing) { setConfirm(null); setError(""); } }}>
          <div className="work-form">
            <p>{confirm === "project" ? "This removes " + project.name + ", its tasks, notes, and focus history." : "This removes " + confirm.title + " from the project."}</p>
            {error && <p className="work-error" role="alert">{error}</p>}
            <div className="work-actions"><button className="work-button" disabled={removing} onClick={() => setConfirm(null)}>Cancel</button><button className="work-button danger" disabled={removing} onClick={() => void remove()}>Delete</button></div>
          </div>
        </WorkspaceDialog>
      )}
    </section>
  );
}

function LaunchSettings({ project, onChanged, running }: {
  project: Project;
  onChanged: () => Promise<void>;
  running: boolean;
}) {
  const [folder, setFolder] = useState(project.repo_path);
  const [steps, setSteps] = useState<LaunchCommand[]>(project.launch_commands);
  const [urls, setUrls] = useState(() => splitWorkspaceUrls(project.workspace_urls));
  const focusNextCommand = useRef(false);
  const lastCommandName = useRef<HTMLInputElement>(null);
  const [feedback, setFeedback] = useState({ message: "", error: false });
  const [saving, setSaving] = useState(false);
  const setStep = (index: number, field: keyof LaunchCommand, value: string) => {
    setFeedback({ message: "", error: false });
    setSteps((rows) => rows.map((row, position) => position === index ? { ...row, [field]: value } : row));
  };
  const browse = async (setPath: (value: string) => void) => {
    try {
      const picked = await window.api.pickFolder();
      if (picked) setPath(picked);
    } catch (failure) {
      setFeedback({ message: String(failure), error: true });
    }
  };
  useEffect(() => {
    if (!focusNextCommand.current) return;
    focusNextCommand.current = false;
    lastCommandName.current?.scrollIntoView({ block: "center" });
    lastCommandName.current?.focus({ preventScroll: true });
  }, [steps.length]);

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || running) return;
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name")).trim();
    if (!name) {
      setFeedback({ message: "Enter a project name.", error: true });
      return;
    }
    const links = urls.map((url) => url.trim()).filter(Boolean);
    if (links.some((url) => !isWorkspaceUrl(url))) {
      setFeedback({ message: "Enter a full HTTP or HTTPS address in each workspace URL row.", error: true });
      return;
    }
    setSaving(true);
    try {
      const saved = await window.api.updateProject(project.id, {
        name,
        description: String(form.get("description")),
        color: String(form.get("color")),
        daily_target_minutes: Number(form.get("target")),
        repo_path: folder,
        workspace_urls: [...new Set(links)].join("\n"),
        launch_commands: steps,
      });
      if (!saved) throw new Error("Project no longer exists.");
      setSteps(saved.launch_commands);
      setUrls(splitWorkspaceUrls(saved.workspace_urls));
      await onChanged();
      setFeedback({ message: "Project settings saved.", error: false });
    } catch (failure) {
      setFeedback({ message: String(failure), error: true });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form className="work-panel work-form work-settings-section" onSubmit={save}>
      <div className="launch-settings-toolbar">
        <div className="work-settings-heading">
          <h2><Settings2 size={17} /> Project settings</h2>
          <div className="work-actions">
            <button type="button" className="work-button" disabled={saving || running || steps.length >= 16} onClick={()=>{
              focusNextCommand.current=true;
              setSteps(rows=>[...rows,{name:"Python backend",directory:"backend",pythonVenv:"venv",command:"python -m uvicorn main:app --reload"}]);
            }}>+ Python backend</button>
            <button type="button" className="work-button" disabled={saving || running || steps.length >= 16} onClick={() => {
              focusNextCommand.current = true;
              setFeedback({ message: "", error: false });
              setSteps((current) => [...current, { name: "", directory: "", command: "" }]);
            }}><Plus size={15} /> Add command</button>
            <button type="submit" className="work-button primary" disabled={saving || running}>{saving ? "Saving…" : "Save settings"}</button>
          </div>
        </div>
        {running && <p className="work-muted">Stop the running commands to edit project settings.</p>}
        {feedback.message && <p role={feedback.error ? "alert" : "status"} className={feedback.error ? "work-error" : "work-muted"}>{feedback.message}</p>}
      </div>
      <fieldset className="work-settings-fields" disabled={saving || running}>
        <div className="work-form-row">
          <label>Project name<input name="name" required maxLength={120} defaultValue={project.name} /></label>
          <label>Daily goal (minutes)<input name="target" type="number" min={1} max={1440} required defaultValue={project.daily_target_minutes} /></label>
          <label>Color<input name="color" type="color" defaultValue={project.color} /></label>
        </div>
        <label>Description<input name="description" maxLength={300} defaultValue={project.description} /></label>
        <div className="work-folder-field">
          <label>Project folder<input value={folder} onChange={(event) => setFolder(event.target.value)} placeholder="D:\\Projects\\my-app" /></label>
          <button type="button" className="work-button" onClick={() => void browse(setFolder)} title="Choose the local project folder"><FolderOpen size={16} /> Browse</button>
        </div>
        <section className="workspace-url-fields" aria-label="Workspace URLs">
          <div className="work-settings-heading">
            <h2>Workspace URLs</h2>
            <button type="button" className="work-button" onClick={() => setUrls((current) => [...current, ""])}><Plus size={15} /> Add URL</button>
          </div>
          {!urls.length && <p className="work-muted">Add browser links for your services, such as http://localhost:3000.</p>}
          {urls.map((url, index) => (
            <div className="work-folder-field" key={index}>
              <label><span className="sr-only">Workspace URL {index + 1}</span>
                <input type="url" aria-label={"Workspace URL " + (index + 1)} value={url} placeholder="http://localhost:3000" onChange={(event) => {
                  const value = event.target.value;
                  setUrls((current) => current.map((item, position) => position === index ? value : item));
                  setFeedback({ message: "", error: false });
                }} />
              </label>
              <button type="button" className="work-icon danger" title="Remove workspace URL" aria-label={"Remove workspace URL " + (index + 1)}
                onClick={() => setUrls((current) => current.filter((_, position) => position !== index))}><Trash2 size={16} /></button>
            </div>
          ))}
        </section>
        <h2><Terminal size={17} /> Launch commands</h2>
        <p className="work-muted">Commands run in parallel in PowerShell. Leave the working directory blank to use the project folder.</p>
        {steps.map((step, index) => (
          <div className="work-launch-row" key={index}>
            <div className="work-form-row">
              <label>Name<input ref={index === steps.length - 1 ? lastCommandName : undefined} required value={step.name} placeholder={index === 0 ? "Backend" : "Frontend"} onChange={(event) => setStep(index, "name", event.target.value)} /></label>
              <label title="Enter an absolute path or a path relative to the project folder">Working directory<input value={step.directory} placeholder={index === 0 ? "backend" : "frontend"} onChange={(event) => setStep(index, "directory", event.target.value)} /></label>
              <button type="button" className="work-button" title="Choose working directory" onClick={()=>void browse(value=>setStep(index,"directory",value))}><FolderOpen size={16}/></button>
              <button type="button" className="work-icon danger" title="Remove launch command" aria-label="Remove launch command" onClick={() => setSteps(steps.filter((_, position) => position !== index))}><Trash2 size={17} /></button>
            </div>
            <div className="work-folder-field">
              <label>Python virtual environment <span className="work-muted">Optional. Auto-activate the selected environment in the command’s working directory.</span>
                <input value={step.pythonVenv ?? ""} placeholder="e.g. .venv or environments\\backend"
                  onChange={(event) => setStep(index, "pythonVenv", event.target.value)} />
              </label>
              <button type="button" className="work-button" onClick={async()=>{
                try{
                  const found=await window.api.environments(folder,step.directory);
                  if(found.length===1){setStep(index,"pythonVenv",found[0]);return}
                  setFeedback({error:!found.length,message:found.length?"Choose with Browse: "+found.join(", "):"No Python environment found. Check the working directory or browse to your environment."});
                }catch(e){setFeedback({error:true,message:String(e)})}
              }}>Detect</button>
              <button type="button" className="work-button" title="Choose the Python virtual environment folder"
                onClick={() => void browse((value) => setStep(index, "pythonVenv", value))}><FolderOpen size={15} /> Browse</button>
            </div>
            <div className="command-preview">1 · Open {step.directory||"project folder"} {step.pythonVenv&&<> → 2 · Activate {step.pythonVenv} automatically</>} → {step.pythonVenv?3:2} · Run command below</div>
            <label>PowerShell command<textarea required rows={2} value={step.command} placeholder={index === 0 ? "python -m uvicorn main:app --reload" : "npm.cmd run dev"} onChange={(event) => setStep(index, "command", event.target.value)} /></label>
          </div>
        ))}
      </fieldset>
    </form>
  );
}
