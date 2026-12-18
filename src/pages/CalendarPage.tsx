import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import { compareWorkOrder } from "../utils/taskOrder";
import { ArrowUpRight, CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, Circle, Folder, GripVertical } from "lucide-react";
import type { Project, Task } from "../types";
import { todayISO, useLocalToday } from "../utils/time";

const weekdayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default function CalendarPage({ projects, tasks, selected, projectId, onSelect, onProjectFilter, onOpenProject, onOpenTask, onMoveTask }: {
  projects: Project[];
  tasks: Task[];
  selected: string;
  projectId: number | null;
  onSelect: (date: string) => void;
  onProjectFilter: (id: number | null) => void;
  onOpenProject: (id: number, date: string) => void;
  onOpenTask: (projectId:number,taskId:number)=>void;
  onMoveTask: (id: number, date: string) => Promise<void>;
}) {
  const today = useLocalToday();
  const chosen = new Date(selected + "T12:00:00");
  const dragTask = useRef<Task | null>(null);
  const monthHover = useRef<{ direction: number; timer: number } | null>(null);
  const [dragMonth, setDragMonth] = useState<Date | null>(null);
  const [dropDate, setDropDate] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; error: boolean } | null>(null);
  const displayed = dragMonth ?? chosen;
  const month = displayed.getMonth();
  const year = displayed.getFullYear();
  const firstDay = new Date(year, month, 1, 12);
  const offset = (firstDay.getDay() + 6) % 7;
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const gridSize = Math.ceil((offset + daysInMonth) / 7) * 7;
  const dates = Array.from({ length: gridSize }, (_, index) => new Date(year, month, index - offset + 1, 12));

  const datesWithTasks = useMemo(() => {
    const knownProjects = new Set(projects.map((project) => project.id));
    const lookup = new Map<string, Task[]>();
    for (const task of tasks) {
      if (!task.scheduled_date || !knownProjects.has(task.project_id) || (projectId && task.project_id !== projectId)) continue;
      const scheduled = lookup.get(task.scheduled_date) ?? [];
      scheduled.push(task);
      lookup.set(task.scheduled_date, scheduled);
    }
    return lookup;
  }, [projects, tasks, projectId]);

  const monthTasks = dates.filter(day=>day.getMonth()===month).flatMap(day=>datesWithTasks.get(todayISO(day))??[]);
  const finished = monthTasks.filter(task=>task.status==="done").length;
  const late = monthTasks.filter(task=>task.status!=="done" && (task.scheduled_date??"")<today).length;
  const projectMap = new Map(projects.map(project=>[project.id,project]));
  const dailyTasks = datesWithTasks.get(selected) ?? [];
  const dayDone=dailyTasks.filter(task=>task.status==="done").length;
  const groups = projects.flatMap((project) => {
    const assigned = dailyTasks.filter((task) => task.project_id === project.id);
    return assigned.length ? [{ project, assigned: assigned.sort(compareWorkOrder) }] : [];
  });
  const nextMonthDate = (offset: number) => {
    const next = new Date(year, month + offset, 1, 12);
    const lastDay = new Date(next.getFullYear(), next.getMonth() + 1, 0).getDate();
    next.setDate(Math.min(chosen.getDate(), lastDay));
    return next;
  };
  const moveMonth = (offset: number) => onSelect(todayISO(nextMonthDate(offset)));
  const clearMonthHover = () => {
    if (monthHover.current) window.clearTimeout(monthHover.current.timer);
    monthHover.current = null;
  };
  useEffect(() => clearMonthHover, []);

  const endDrag = () => {
    dragTask.current = null;
    clearMonthHover();
    setDropDate(null);
    setDragMonth(null);
  };
  const hoverMonth = (event: DragEvent<HTMLButtonElement>, direction: number) => {
    if (!dragTask.current || saving) return;
    event.preventDefault();
    if (monthHover.current?.direction === direction) return;
    clearMonthHover();
    const next = nextMonthDate(direction);
    monthHover.current = {
      direction,
      timer: window.setTimeout(() => {
        if (!dragTask.current) return;
        // Keep the source agenda mounted while showing the next month's drop targets.
        setDragMonth(next);
        setDropDate(null);
      }, 650),
    };
  };

  const dropTask = async (event: DragEvent<HTMLButtonElement>, date: string) => {
    const task = dragTask.current;
    if (!task || saving) return;
    event.preventDefault();
    endDrag();
    if (task.scheduled_date === date) return;
    setSaving(true);
    setFeedback(null);
    try {
      await onMoveTask(task.id, date);
      onSelect(date);
      const label = new Date(date + "T12:00:00").toLocaleDateString([], { dateStyle: "medium" });
      setFeedback({ message: "Moved “" + task.title + "” to " + label + ".", error: false });
    } catch (error) {
      setFeedback({ message: String(error), error: true });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="work-view planner">
      <header className="work-heading">
        <div><h1>Calendar</h1><p>Select a date to see its tasks. Drag a task by its handle to reschedule.</p></div>
        <div className="work-actions"><select aria-label="Filter calendar by project" value={projectId ?? ""} onChange={(event) => onProjectFilter(event.target.value ? Number(event.target.value) : null)}>
          <option value="">All projects</option>
          {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
        </select></div>
      </header>
      {feedback && <p className={feedback.error ? "work-error" : "my-tasks-success"} role={feedback.error ? "alert" : "status"}>
        {feedback.message}
      </p>}
      <div className="calendar-split">
        <div className="work-panel">
          <div className="work-toolbar calendar-toolbar">
            <h2>{firstDay.toLocaleDateString([], { month: "long", year: "numeric" })}</h2>
            <div className="work-actions">
              <button className="work-icon" onClick={() => moveMonth(-1)} title="Previous month. Hover while dragging to browse dates" aria-label="Previous month"
                onDragOver={(event) => hoverMonth(event, -1)} onDragLeave={clearMonthHover}><ChevronLeft size={18} /></button>
              <button className="work-button quiet" onClick={() => onSelect(today)} title="Jump to today's tasks">Today</button>
              <button className="work-icon" onClick={() => moveMonth(1)} title="Next month. Hover while dragging to browse dates" aria-label="Next month"
                onDragOver={(event) => hoverMonth(event, 1)} onDragLeave={clearMonthHover}><ChevronRight size={18} /></button>
            </div>
          </div>
          <div className="month-stats">
            <span><b>{monthTasks.length}</b> Scheduled</span>
            <span><i/><b>{monthTasks.length-finished}</b> Open</span>
            <span><i className="done-dot"/><b>{finished}</b> Done</span>
            <span><i className="late-dot"/><b>{late}</b> Overdue</span>
          </div>
          <div className="calendar-grid">
            {weekdayNames.map((day) => <div className="calendar-weekday" key={day}>{day}</div>)}
            {dates.map((day) => {
              const key = todayISO(day);
              const scheduled = datesWithTasks.get(key) ?? [];
              const remaining = scheduled.filter((task) => task.status !== "done").length;
              const label = day.toLocaleDateString([], { dateStyle: "full" }) + (scheduled.length ? ", " + scheduled.length + " scheduled" : "");
              return (
                <button key={key} data-date={key} data-drop={dropDate === key || undefined} className={"calendar-day" + (day.getMonth() !== month ? " other-month" : "") + (key === selected ? " selected" : "")}
                  aria-pressed={key === selected} aria-current={key === today ? "date" : undefined}
                  aria-label={label} title={[label,...scheduled.slice(0,6).map(t=>projectMap.get(t.project_id)?.name+" · "+t.title)].join("\n")} onClick={() => onSelect(key)}
                  onDragOver={(event) => {
                    if (!dragTask.current || saving || dragTask.current.scheduled_date === key) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect = "move";
                    setDropDate(key);
                  }}
                  onDragLeave={(event) => {
                    if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
                      setDropDate((current) => current === key ? null : current);
                    }
                  }}
                  onDrop={(event) => void dropTask(event, key)}>
                  <span className="calendar-day-number">{day.getDate()}</span>
                  {scheduled.length > 0 && <span className={"cal-load "+(!remaining?"complete":key<today?"late":"open")}>
                    <span>{!remaining?"✓ ":""}{scheduled.length} {scheduled.length===1?"task":"tasks"}</span>
                    <span className="cal-bar"><i style={{width:(scheduled.length-remaining)/scheduled.length*100+"%"}}/></span>
                  </span>}
                </button>
              );
            })}
          </div>
        </div>
        <aside className="work-panel agenda">
          <div className="agenda-heading">
            <div className="agenda-stamp"><small>{chosen.toLocaleDateString([], {month:"short"})}</small><b>{chosen.getDate()}</b></div>
            <div className="agenda-day"><h2>{chosen.toLocaleDateString([], { weekday:"long" })}{selected===today && <small>Today</small>}</h2>
            <p>{dailyTasks.length?dayDone+" of "+dailyTasks.length+" complete":"No scheduled tasks"}</p>
            {!!dailyTasks.length && <div className="target-track"><i style={{width:(dayDone/dailyTasks.length)*100+"%",background:"var(--agenda-green)"}}/></div>}
            </div>
          </div>
          {!groups.length && <div className="agenda-empty"><CalendarDays size={32}/><strong>No tasks for this day</strong><p>Choose another date or schedule a task from a project.</p></div>}
          {groups.map(({ project, assigned }) => (
            <section className="agenda-group" key={project.id}>
              <button title={"Open " + project.name + " for this day"} onClick={() => onOpenProject(project.id, selected)}>
                <Folder size={16} style={{ color: project.color }} /><span>{project.name}</span><ArrowUpRight size={14} />
              </button>
              <ul>{assigned.map((task) => (
                <li key={task.id} data-task-id={task.id} className={task.status}>
                  <button type="button" className="work-icon calendar-task-drag" draggable={!saving} disabled={saving}
                    title="Drag onto a date to reschedule this task" aria-label={"Reschedule " + task.title}
                    onDragStart={(event) => {
                      dragTask.current = task;
                      event.dataTransfer.effectAllowed = "move";
                      event.dataTransfer.setData("application/x-daily-routine-task", String(task.id));
                    }}
                    onDragEnd={endDrag}><GripVertical size={15} aria-hidden="true" /></button>
                  {task.work_order != null && <span className="task-order-badge" title={"Work order " + task.work_order}>#{task.work_order}</span>}
                  {task.status === "done" ? <CheckCircle2 size={15} className="text-emerald-300" aria-label="Done" /> : <Circle size={15} aria-label={task.status === "in_progress" ? "In progress" : "To do"} />}
                  <button type="button" className="agenda-open" title="Open task in project" onClick={()=>onOpenTask(project.id,task.id)}>
                    <span>{task.title}</span>
                    <small className={"agenda-priority priority-"+task.priority}>{task.priority} priority</small>{task.assigned_to && <small className="agenda-requester">Assigned to {task.assigned_to}</small>}{task.requested_by && <small className="agenda-requester">Requested by {task.requested_by}</small>}</button>
                </li>
              ))}</ul>
            </section>
          ))}
          {!groups.length && projectId !== null && <div className="agenda-group"><button className="work-button" onClick={() => onOpenProject(projectId, selected)}><Folder size={16} /> Open project <ArrowUpRight size={14} /></button></div>}
        </aside>
      </div>
    </section>
  );
}
