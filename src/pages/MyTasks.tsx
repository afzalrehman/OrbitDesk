import { useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowUpRight, CalendarDays, CalendarPlus, Check, CircleAlert, ListTodo } from "lucide-react";
import type { Project, Task } from "../types";
import { noPerson, personKey, selfAssignee } from "../utils/taskPeople";
import { todayISO, useLocalToday } from "../utils/time";
import { compareWorkOrder } from "../utils/taskOrder";
import WorkspaceDialog from "../components/WorkspaceDialog";
import { TaskReorderHandle, useTaskReorder, type TaskDragTransfer } from "../components/TaskReorderHandle";
import { useTaskDragScroll } from "./useTaskDragScroll";

type DatedTask = Task & { scheduled_date: string };
type TaskEntry = { task: DatedTask; project: Project };
const taskGroups = ["overdue", "today", "tomorrow"] as const;
type TaskGroup = typeof taskGroups[number];
type TaskListKind = TaskGroup | "upcoming";
const titles = { overdue: "Overdue", today: "Today", tomorrow: "Tomorrow" };
const emptyMessages = {
  overdue: "No overdue tasks.",
  today: "No pending tasks due today. Drop a task from Tomorrow, Overdue, or Upcoming here.",
  tomorrow: "No pending tasks due tomorrow. Drop a task from Today, Overdue, or Upcoming here.",
};

export type DashboardTaskMove = (id: number, ids: number[], destination: string) => Promise<void>;
export type DashboardTaskUpdate = (taskId: number, changes: { status: "done" } | { scheduled_date: string }) => Promise<void>;

const selfKey = personKey(selfAssignee);
const priorityOrder = { high: 0, medium: 1, low: 2 };
const preferenceKey = "daily-routine.my-tasks.include-unassigned";
const dateLabel = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" });

function formatDate(date: string) {
  return dateLabel.format(new Date(date + "T12:00:00"));
}

function localTomorrow(today: string) {
  const date = new Date(today + "T12:00:00");
  date.setDate(date.getDate() + 1);
  return todayISO(date);
}

function readIncludeUnassigned() {
  try { return localStorage.getItem(preferenceKey) !== "false"; }
  catch { return true; }
}

function compareTasks(a: TaskEntry, b: TaskEntry) {
  return compareWorkOrder(a.task, b.task) || a.task.scheduled_date.localeCompare(b.task.scheduled_date) ||
    priorityOrder[a.task.priority] - priorityOrder[b.task.priority] ||
    a.task.title.localeCompare(b.task.title) || a.task.id - b.task.id;
}

export default function MyTasks({ projects, tasks, onOpenTask, onUpdateTask, onReorder, onMoveTask }: {
  projects: Project[];
  tasks: Task[];
  onOpenTask: (projectId: number, taskId: number) => void;
  onUpdateTask: DashboardTaskUpdate;
  onReorder: (ids: number[]) => Promise<void>;
  onMoveTask: DashboardTaskMove;
}) {
  const today = useLocalToday();
  const tomorrow = localTomorrow(today);
  const firstUpcoming = localTomorrow(tomorrow);
  const [upcomingDate, setUpcomingDate] = useState("");
  const [includeUnassigned, setIncludeUnassigned] = useState(readIncludeUnassigned);
  const [saving, setSaving] = useState(false);
  const [rescheduling, setRescheduling] = useState<DatedTask | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const working = useRef(false);
  const activeDrag = useRef<{ id: number; source: string } | null>(null);
  const [dragSource, setDragSource] = useState<string | null>(null);
  const publishDrag = (source: string, id: number | null) => {
    activeDrag.current = id === null ? null : { id, source };
    setDragSource(id === null ? null : source);
  };

  const { groups, upcoming } = useMemo(() => {
    const projectMap = new Map(projects.map((project) => [project.id, project]));
    const groups: Record<TaskGroup, TaskEntry[]> = { overdue: [], today: [], tomorrow: [] };
    const upcoming = new Map<string, TaskEntry[]>();
    for (const task of tasks) {
      const project = projectMap.get(task.project_id);
      if (!project || task.status === "done" || !task.scheduled_date) continue;
      const assignee = personKey(task.assigned_to);
      if (assignee !== selfKey && !(includeUnassigned && assignee === noPerson)) continue;
      const date = task.scheduled_date;
      const entry = { task: { ...task, scheduled_date: date }, project };
      if (date > tomorrow) {
        const entries = upcoming.get(date) ?? [];
        entries.push(entry);
        upcoming.set(date, entries);
      } else {
        const group = date < today ? "overdue" : date === today ? "today" : "tomorrow";
        groups[group].push(entry);
      }
    }
    for (const group of taskGroups) groups[group].sort(compareTasks);
    for (const entries of upcoming.values()) entries.sort(compareTasks);
    return { groups, upcoming };
  }, [projects, tasks, today, tomorrow, includeUnassigned]);
  const selectedUpcoming = upcomingDate >= firstUpcoming ? upcomingDate : firstUpcoming;
  const upcomingDates = Array.from(new Set([selectedUpcoming, ...upcoming.keys()])).sort();

  const toggleUnassigned = (enabled: boolean) => {
    setIncludeUnassigned(enabled);
    try { localStorage.setItem(preferenceKey, String(enabled)); } catch { /* Keep the current view usable. */ }
  };

  const save = async (operation: () => Promise<void>, message: string) => {
    if (working.current) return false;
    working.current = true;
    setSaving(true);
    setFeedback(null);
    try {
      await operation();
      setFeedback({ text: message, error: false });
      return true;
    } catch (failure) {
      setFeedback({ text: String(failure), error: true });
      return false;
    } finally {
      working.current = false;
      setSaving(false);
    }
  };

  const updateTask = (task: DatedTask, changes: Parameters<DashboardTaskUpdate>[1], message: string) =>
    save(() => onUpdateTask(task.id, changes), message);

  const reorder = (ids: number[]) => {
    void save(() => onReorder(ids), "Work order saved.");
  };

  const acceptsDrag = (group: string, source: string | null) =>
    source !== null && group !== "overdue" && source !== group;

  const moveTask = (destination: string, id: number, ids: number[]) => {
    const source = activeDrag.current?.source;
    if (!source || !acceptsDrag(destination, source) || activeDrag.current?.id !== id) return;
    publishDrag(source, null);
    const task = tasks.find((task) => task.id === id);
    const label = destination === "today" || destination === "tomorrow" ? titles[destination] : formatDate(destination);
    if (task) void save(() => onMoveTask(id, ids, destination), "Moved “" + task.title + "” to " + label + " and saved work order.");
  };

  const transferFor = (destination: string): TaskDragTransfer => ({
    publish: (id) => publishDrag(destination, id),
    incoming: destination === "overdue" ? undefined : {
      read: () => {
        const drag = activeDrag.current;
        return drag && acceptsDrag(destination, drag.source) ? drag.id : null;
      },
      drop: (id, ids) => moveTask(destination, id, ids),
    },
  });

  const complete = (task: DatedTask) => {
    void updateTask(task, { status: "done" }, "Completed “" + task.title + "”.");
  };

  const moveToTomorrow = (task: DatedTask) => {
    const date = localTomorrow(todayISO());
    void updateTask(task, { scheduled_date: date }, "Moved “" + task.title + "” to tomorrow (" + formatDate(date) + ").");
  };

  const openDatePicker = (task: DatedTask) => {
    setFeedback(null);
    setRescheduling(task);
  };

  const saveDate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!rescheduling || working.current) return;
    const date = String(new FormData(event.currentTarget).get("scheduled_date") ?? "");
    if (!date) return;
    if (date === rescheduling.scheduled_date) {
      setRescheduling(null);
      return;
    }
    const saved = await updateTask(rescheduling, { scheduled_date: date },
      "Moved “" + rescheduling.title + "” to " + formatDate(date) + ".");
    if (saved) setRescheduling(null);
  };

  return (
    <section className="my-tasks">
      <header className="work-heading my-tasks-heading">
        <div><h1>My Tasks</h1><p>Drag tasks to reorder them or change their due date.</p></div>
        <label className="my-tasks-toggle" title="Show tasks with no assignee alongside tasks assigned to Me">
          <input type="checkbox" disabled={saving} checked={includeUnassigned} onChange={(event) => toggleUnassigned(event.target.checked)} />
          Include unassigned
        </label>
      </header>
      <div aria-live="polite" className="sr-only">
        {feedback || saving ? null : groups.overdue.length + " overdue, " + groups.today.length + " due today, and " + groups.tomorrow.length + " due tomorrow"}
      </div>
      {feedback && !rescheduling && <p role={feedback.error ? "alert" : "status"} className={feedback.error ? "work-error" : "my-tasks-success"}>
        {!feedback.error && <Check size={15} aria-hidden="true" />}{feedback.text}
      </p>}
      {taskGroups.map((kind) => (
        <TaskList key={kind} kind={kind} entries={groups[kind]} saving={saving} onComplete={complete}
          acceptingTransfer={acceptsDrag(kind, dragSource)} transfer={transferFor(kind)}
          onOpenTask={onOpenTask} onReorder={reorder} onTomorrow={moveToTomorrow} onChangeDate={openDatePicker}
          subtitle={kind === "overdue" ? undefined : formatDate(kind === "today" ? today : tomorrow)} />
      ))}
      <section className="my-tasks-upcoming" aria-labelledby="my-tasks-upcoming-heading">
        <div className="my-tasks-upcoming-heading">
          <div>
            <h2 id="my-tasks-upcoming-heading">Upcoming</h2>
            <p>Choose a date to show it as a drop target, even when it has no tasks.</p>
          </div>
          <label>Show date
            <input type="date" min={firstUpcoming} max="9999-12-31" value={selectedUpcoming} disabled={saving}
              onChange={(event) => { if (event.target.value && event.target.validity.valid) setUpcomingDate(event.target.value); }} />
          </label>
        </div>
        {upcomingDates.map((date) => (
          <TaskList key={date} kind="upcoming" date={date} entries={upcoming.get(date) ?? []} saving={saving}
            onComplete={complete} acceptingTransfer={acceptsDrag(date, dragSource)} transfer={transferFor(date)}
            onOpenTask={onOpenTask} onReorder={reorder} onTomorrow={moveToTomorrow} onChangeDate={openDatePicker} />
        ))}
      </section>
      {rescheduling && (
        <WorkspaceDialog title="Change due date" onClose={() => { if (!saving) { setRescheduling(null); setFeedback(null); } }}>
          <form className="work-form" onSubmit={saveDate}>
            <p><strong>{rescheduling.title}</strong></p>
            <p className="work-muted">Currently due {formatDate(rescheduling.scheduled_date)}</p>
            <label>New due date<input type="date" name="scheduled_date" max="9999-12-31" defaultValue={today} required /></label>
            {feedback?.error && <p className="work-error" role="alert">{feedback.text}</p>}
            <div className="work-actions"><button className="work-button primary" type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save date"}
            </button></div>
          </form>
        </WorkspaceDialog>
      )}
    </section>
  );
}

function TaskList({ kind, date, entries, saving, onComplete, onOpenTask, onReorder, onTomorrow, onChangeDate, subtitle, transfer, acceptingTransfer = false }: {
  kind: TaskListKind;
  date?: string;
  entries: TaskEntry[];
  saving: boolean;
  onComplete: (task: DatedTask) => void;
  onTomorrow: (task: DatedTask) => void;
  onChangeDate: (task: DatedTask) => void;
  onOpenTask: (projectId: number, taskId: number) => void;
  subtitle?: string;
  transfer: TaskDragTransfer;
  acceptingTransfer?: boolean;
  onReorder: (ids: number[]) => void;
}) {
  const reorder = useTaskReorder(entries.map(({ task }) => task.id), saving, onReorder, transfer);
  const dragScroll = useTaskDragScroll(reorder.isDragging, reorder.markDrop);
  const headingId = "my-task-heading-" + (date ?? kind);
  return (
    <section className={"work-panel my-task-list " + kind} aria-labelledby={headingId} data-upcoming-date={date} data-receiving={acceptingTransfer || undefined} {...dragScroll}>
      <header className="my-task-list-heading" {...(date && entries.length ? reorder.row(undefined) : {})}>
        <div>
          {kind === "overdue" ? <CircleAlert size={17} /> : <CalendarDays size={17} />}
          <h2 id={headingId}>{date ? <time dateTime={date}>{formatDate(date)}</time> : titles[kind as TaskGroup]}</h2>
          <span className="my-task-count" aria-label={entries.length + " tasks"}>{entries.length}</span>
        </div>
        {subtitle && <time className="my-task-list-date">{subtitle}</time>}
      </header>
      {entries.length ? <ul>
        {entries.map(({ task, project }, index) => (
          <li className="my-task-row" key={task.id} data-task-id={task.id} {...reorder.row(task.id)}>
            <div className="my-task-leading">
              <TaskReorderHandle {...reorder.handle(task, index)} />
              <div className="my-task-name">
                <button className="my-task-open" onClick={() => onOpenTask(project.id, task.id)} title={"Open task in " + project.name}>
                  <span>{task.title}</span>
                  {task.work_order != null && <span className="task-order-badge" title={"Work order " + task.work_order}>#{task.work_order}</span>}
                  <ArrowUpRight size={13} aria-hidden="true" />
                </button>
                <div className="my-task-project"><i style={{ backgroundColor: project.color }} />{project.name}
                  {!task.assigned_to && <span className="my-task-unassigned">· Unassigned</span>}
                </div>
              </div>
            </div>
            <span className={"work-status " + task.status}>{task.status === "in_progress" ? "In progress" : "To do"}</span>
            <div className="my-task-details">
              <span className={"capitalize priority-" + task.priority}>{task.priority} priority</span>
              {kind === "overdue" && <time dateTime={task.scheduled_date}>{formatDate(task.scheduled_date)}</time>}
            </div>
            <div className="work-actions my-task-actions">
              {(kind === "today" || kind === "overdue") && <button className="work-button quiet" disabled={saving} onClick={() => onTomorrow(task)}
                aria-label={"Move " + task.title + " to tomorrow"} title="Move to tomorrow">
                <CalendarPlus size={15} /> Tomorrow
              </button>}
              <button className="work-icon my-task-date-action" disabled={saving} onClick={() => onChangeDate(task)}
                aria-label={"Change due date for " + task.title} title="Change due date">
                <CalendarDays size={16} />
              </button>
              <button className="work-button my-task-complete" disabled={saving} onClick={() => onComplete(task)}
                aria-label={"Complete " + task.title} title={"Mark " + task.title + " done"}>
                <Check size={16} /> Complete
              </button>
            </div>
          </li>
        ))}
      </ul> : <div className="my-task-empty" {...reorder.row(undefined)}>
          <ListTodo size={18} /><p>{kind === "upcoming" ? "Drop a task here to schedule it for this date." : emptyMessages[kind]}</p>
        </div>}
    </section>
  );
}
