import { useEffect, useState } from "react";
import { ArrowUpRight, CalendarDays, Check, Clock3, Pin, RotateCcw, UserRound, X } from "lucide-react";
import type { PinnedTask } from "../types";
import { applyTheme, readTheme } from "../utils/theme";
import { DescriptionPreview } from "./TaskDescriptionInput";
import TaskImageGallery from "./TaskImageGallery";

const statusText = { todo: "To do", in_progress: "In progress", done: "Done" };

export default function PinnedTaskCard() {
  const [details, setDetails] = useState<PinnedTask | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    let changed = false;
    const unsubscribe = window.api.onPinnedTaskChanged((next) => {
      changed = true;
      setDetails(next);
    });
    void window.api.getPinnedTask().then((current) => {
      if (active && !changed) setDetails(current);
    }).catch((failure) => { if (active) setError(String(failure)); });
    const syncTheme = () => applyTheme(readTheme());
    window.addEventListener("storage", syncTheme);
    return () => { active = false; unsubscribe(); window.removeEventListener("storage", syncTheme); };
  }, []);

  const action = async (operation: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try { await operation(); } catch (failure) { setError(String(failure)); }
    finally { setBusy(false); }
  };

  const task = details?.task;
  return (
    <main className="desktop-app pinned-task">
      <header className="pinned-task-bar titlebar-drag">
        <span><Pin size={14} /> Pinned task</span>
        <div className="work-actions titlebar-no-drag">
          <button className="work-icon" title="Open task in project" aria-label="Open task in project" disabled={!task || busy}
            onClick={() => void action(window.api.showPinnedTaskInProject)}><ArrowUpRight size={16} /></button>
          <button className="work-icon" title="Close pinned task" aria-label="Close pinned task" onClick={() => void window.api.closePinnedTask()}><X size={16} /></button>
        </div>
      </header>
      {task && details ? <>
        <div className="pinned-task-content">
          <div className="pinned-task-project"><i style={{ backgroundColor: details.projectColor }} />{details.projectName}</div>
          <h1>{task.title}</h1>
          <div className="pinned-task-meta">
            {task.scheduled_date && <span><CalendarDays size={14} />{new Date(task.scheduled_date + "T12:00:00").toLocaleDateString([], { month: "short", day: "numeric" })}</span>}
            <span><Clock3 size={14} />{task.estimated_minutes} min</span>
            <span className="capitalize">{task.priority} priority</span>
          </div>
          {task.assigned_to && <p className="pinned-task-requester"><UserRound size={14} /> Assigned to <strong>{task.assigned_to}</strong></p>}
          {task.requested_by && <p className="pinned-task-requester"><UserRound size={14} /> Requested by <strong>{task.requested_by}</strong></p>}
          {task.images.length > 0 && <TaskImageGallery key={task.id} taskId={task.id} images={task.images} allowFullscreen />}
          {task.description && <DescriptionPreview value={task.description} />}
          {error && <p className="work-error" role="alert">{error}</p>}
        </div>
        <footer className="pinned-task-footer">
          <span className={"work-status " + task.status}>{statusText[task.status]}</span>
          <button className={"work-button" + (task.status === "done" ? "" : " primary")} disabled={busy}
            onClick={() => void action(() => window.api.updateTask(task.id, { status: task.status === "done" ? "todo" : "done" }))}>
            {task.status === "done" ? <RotateCcw size={14} /> : <Check size={16} />}{task.status === "done" ? "Reopen task" : "Mark done"}
          </button>
        </footer>
      </> : <div className="work-empty">{error || "Opening task…"}</div>}
    </main>
  );
}
