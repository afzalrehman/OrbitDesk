import { useEffect, useId, useState } from "react";
import { isSpreadsheet, workbookLimit } from "../../electron/spreadsheets";
import { Pin } from "lucide-react";
import type { Task } from "../types";
import WorkspaceDialog from "./WorkspaceDialog";
import TaskDescriptionInput from "./TaskDescriptionInput";
import TaskImageGallery, { attachmentMime, type GalleryImage } from "./TaskImageGallery";
import { selfAssignee, type PersonOption } from "../utils/taskPeople";

function localTime(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0,16);
}

export default function TaskEditor({ task, projectId, initialDate, onChanged, onClose, focusGallery, requesters, assignees, initialRequester = "", initialAssignee = "", initialPriority = "medium" }: {
  task?: Task;
  projectId: number;
  initialDate: string;
  focusGallery?: boolean;
  requesters: PersonOption[];
  assignees: PersonOption[];
  initialRequester?: string;
  initialAssignee?: string;
  initialPriority?: Task["priority"];
  onChanged: () => Promise<void>;
  onClose: () => void;
}) {
  const requesterList = useId();
  const assigneeList = useId();
  const [members,setMembers]=useState<{name:string,names:string[]}|null>(null);
  useEffect(()=>{void window.api.team(projectId,"members",{}).then(setMembers)},[projectId]);
  const [assignedTo, setAssignedTo] = useState(task?.assigned_to ?? initialAssignee);
  const [busy, setBusy] = useState(false);
  const [statusDraft, setStatusDraft] = useState<Task["status"]>();
  const status = statusDraft ?? task?.status ?? "todo";
  const [completed, setCompleted] = useState(() => task?.completed_at ? localTime(new Date(task.completed_at)) : "");
  const [error, setError] = useState("");
  const [images, setImages] = useState<GalleryImage[]>(task?.images ?? []);

  const addImages = (files: File[]) => {
    if (busy || !files.length) return;
    const remaining = 8 - images.length;
    const supported = files.filter((file) => {
      const mime = attachmentMime(file);
      const limit = isSpreadsheet(mime) ? workbookLimit : mime.startsWith("video/") ? 100 : mime.startsWith("text/") ? 5 : 10;
      return mime && file.size > 0 && file.size <= limit * 1024 * 1024;
    });
    const accepted = supported.slice(0, remaining);
    setError(supported.length !== files.length ? "Some files were skipped. Check file type, size and the 8-file limit." :
      accepted.length < supported.length ? "A task can hold up to 8 attachments." : "");
    if (accepted.length) setImages((current) => [...current, ...accepted.map((file) => ({ id: crypto.randomUUID(), name: file.name || "Screenshot", file }))].slice(0, 8));
  };

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const workOrder = String(form.get("work_order") ?? "");
    const input = {
      ...(statusDraft ? {status: statusDraft} : {}),
      ...(status === "done" && completed && (!task?.completed_at || localTime(new Date(task.completed_at)) !== completed)
        ? { completed_at: new Date(completed).toISOString(), status } : {}),
      work_order: workOrder ? Number(workOrder) : null,
      title: String(form.get("title")).trim(),
      description: String(form.get("description")),
      requested_by: String(form.get("requested_by")),
      assigned_to: assignedTo,
      scheduled_date: String(form.get("date")) || null,
      priority: String(form.get("priority")) as Task["priority"],
      estimated_minutes: Number(form.get("estimate")),
    };
    if (!input.title) {
      setError("Enter a task name.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const queuedBytes = images.reduce((total, image) => total + ("file" in image ? image.file.size : 0), 0);
      if (queuedBytes > 120 * 1024 * 1024) throw new Error("Save attachments in batches of up to 120 MB.");
      const add = await Promise.all(images.flatMap((image) => "file" in image
        ? [image.file.arrayBuffer().then((bytes) => ({ name: image.name, bytes }))] : []));
      const keep = new Set(images.map((image) => image.id));
      const remove = (task?.images ?? []).filter((image) => !keep.has(image.id)).map((image) => image.id);
      const changes = add.length || remove.length ? { add, remove } : undefined;
      if (task) {
        const updated = await window.api.updateTask(task.id, input, changes);
        if (!updated) throw new Error("This task no longer exists.");
      } else await window.api.createTask({ ...input, project_id: projectId }, changes);
      await onChanged();
      onClose();
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <WorkspaceDialog title={task ? "Edit task" : "New task"} initialFocus={focusGallery ? "[data-gallery-focus]" : undefined} onClose={() => { if (!busy) onClose(); }}>
      <form className="work-form" onSubmit={save} onPaste={(event) => {
        const files = Array.from(event.clipboardData.files).filter((file) => file.type.startsWith("image/"));
        if (files.length) {
          event.preventDefault();
          addImages(files);
        }
      }}>
        <label>Task name<input name="title" required autoFocus maxLength={180} defaultValue={task?.title} /></label>
        <div className="work-form-row task-people-fields">
          <label>Requested by
            <input name="requested_by" list={requesterList} maxLength={100} defaultValue={task?.requested_by ?? initialRequester}
              placeholder="Person or team (optional)" />
            <datalist id={requesterList}>{requesters.map(({ key, name }) => <option value={name} key={key} />)}</datalist>
          </label>
          <div className="task-assignment-field">
            <label>Assigned to
              <input name="assigned_to" list={assigneeList} maxLength={100} value={assignedTo}
                onChange={(event) => setAssignedTo(event.target.value)} placeholder="Person (optional)" />
              <datalist id={assigneeList}>{Array.from(new Set([...assignees.map(x=>x.name),...members?.names??[]])).map(name=><option value={name} key={name}/>)}</datalist>
            </label>
            <button type="button" className="work-button quiet" title="Set the assignee to Me"
              onClick={() => setAssignedTo(members?.name||selfAssignee)}>Assign to me</button>
          </div>
        </div>
        <TaskDescriptionInput initialValue={task?.description ?? ""} />
        <div className="work-form-row task-order-fields">
          <label title="Clear the date to leave this task unscheduled">Scheduled date<input name="date" type="date" defaultValue={task ? task.scheduled_date ?? "" : initialDate} /></label>
          <label title="Enter 1 for the first task, 2 for the next, or leave it blank">Work order
            <input name="work_order" type="number" min={1} max={9999} step={1} placeholder="Optional" defaultValue={task?.work_order ?? ""} />
          </label>
          <label>Priority<select name="priority" defaultValue={task?.priority ?? initialPriority}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label>
          <label>Estimate (minutes)<input name="estimate" type="number" min={1} max={1440} required defaultValue={task?.estimated_minutes ?? 30} /></label>
        </div>
        <div className="work-form-row completion-row">
          <label>Status<select name="status" value={status} onChange={event => {
            setStatusDraft(event.target.value as Task["status"]);
            if (!completed) setCompleted(localTime(new Date()));
          }}>
            <option value="todo">To do</option><option value="in_progress">In progress</option><option value="done">Done</option>
          </select></label>
          {status === "done" && <>
            <label title="Used for performance reports. Your scheduled date stays unchanged.">Completed on
              <input type="datetime-local" name="completed_at" required value={completed}
                onChange={event=>setCompleted(event.target.value)} />
            </label>
            <button type="button" className="work-button" title="Set completion to yesterday, keeping the selected time" onClick={()=>{
              const yesterday=new Date();
              yesterday.setDate(yesterday.getDate()-1);
              setCompleted(localTime(yesterday).slice(0,11)+(completed.slice(11)||localTime(yesterday).slice(11)));
            }}>Yesterday</button>
          </>}
        </div>
        <TaskImageGallery taskId={task?.id} images={images} busy={busy} onAdd={addImages}
          onFile={(id,file)=>setImages(list=>list.map(item=>item.id===id?{id,name:file.name,file}:item))}
          onRemove={(id) => setImages((current) => current.filter((image) => image.id !== id))} />
        {error && <p className="work-error" role="alert">{error}</p>}
        <div className="work-actions">
          {task && <button type="button" className="work-button mr-auto" title="Keep the saved task visible over other apps" disabled={busy}
            onClick={() => void window.api.pinTask(task.id).catch((failure) => setError(String(failure)))}><Pin size={14} /> Pin to screen</button>}
          <button type="submit" className="work-button primary" disabled={busy}>{task ? "Save task" : "Add task"}</button>
        </div>
      </form>
    </WorkspaceDialog>
  );
}
