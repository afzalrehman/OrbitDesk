import { useEffect, useState } from "react";
import { NotebookPen, Plus, Search, StickyNote, Trash2 } from "lucide-react";
import type { ProjectNote } from "../types";
import TaskDescriptionInput from "./TaskDescriptionInput";
import WorkspaceDialog from "./WorkspaceDialog";

export default function ProjectNotes({ projectId }: { projectId: number }) {
  const [notes, setNotes] = useState<ProjectNote[]>([]);
  const [query, setQuery] = useState("");
  const [editor, setEditor] = useState<ProjectNote | "new" | null>(null);
  const [deleting, setDeleting] = useState<ProjectNote | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void window.api.listProjectNotes(projectId).then((items) => {
      if (active) setNotes(items);
    }).catch((failure) => {
      if (active) setError(String(failure));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [projectId]);

  const search = query.trim().toLowerCase();
  const filtered = notes.filter((note) => (note.title + " " + note.body).toLowerCase().includes(search));

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!editor || busy) return;
    const form = new FormData(event.currentTarget);
    const title = String(form.get("title")).trim();
    if (!title) {
      setError("Enter a note title.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const saved = await window.api.saveProjectNote(projectId, { title, body: String(form.get("body")) },
        editor === "new" ? undefined : editor.id);
      setNotes((current) => [saved, ...current.filter((note) => note.id !== saved.id)]);
      if (!(saved.title + " " + saved.body).toLowerCase().includes(search)) setQuery("");
      setEditor(null);
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!deleting || busy) return;
    setBusy(true);
    setError("");
    try {
      await window.api.deleteProjectNote(projectId, deleting.id);
      setNotes((current) => current.filter((note) => note.id !== deleting.id));
      setDeleting(null);
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  };

  const open = (note: ProjectNote | "new") => {
    setError("");
    setEditor(note);
  };
  const current = editor !== "new" ? editor : null;

  return (
    <section className="work-panel project-notes" aria-label="Project notes">
      <div className="work-toolbar">
        <label className="work-search"><Search size={16} />
          <input aria-label="Search notes" placeholder="Search notes" value={query} onChange={(event) => setQuery(event.target.value)} />
        </label>
        <button className="work-button primary ml-auto" disabled={loading} onClick={() => open("new")}><Plus size={16} /> New note</button>
      </div>
      {error && !editor && !deleting && <p className="work-error m-3" role="alert">{error}</p>}
      {loading && <div className="work-empty" role="status">Loading notes…</div>}
      {!loading && !filtered.length && <div className="work-empty">
        <NotebookPen size={23} /><p>{search ? "No notes match this search." : "Save an idea, a future feature, or something to share later."}</p>
      </div>}
      {filtered.length > 0 && <ul className="project-note-list">
        {filtered.map((note) => <li key={note.id}>
          <button className="project-note-row" title={"Edit " + note.title} onClick={() => open(note)}>
            <span className="project-note-icon"><StickyNote size={17} /></span>
            <span className="project-note-text">
              <strong>{note.title}</strong>
              {note.body && <small>{note.body.replace(/^\s*[-*•]\s+/, "").split("\n")[0]}</small>}
            </span>
            <time dateTime={note.updated_at}>{new Date(note.updated_at).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })}</time>
          </button>
          <button className="work-icon danger" title={"Delete " + note.title} aria-label={"Delete note " + note.title}
            onClick={() => { setError(""); setDeleting(note); }}><Trash2 size={15} /></button>
        </li>)}
      </ul>}
      {editor && <WorkspaceDialog title={current ? "Edit note" : "New note"} onClose={() => { if (!busy) { setEditor(null); setError(""); } }}>
        <form className="work-form" onSubmit={save}>
          <label>Note title<input name="title" autoFocus required maxLength={160} defaultValue={current?.title} placeholder="e.g. Ideas for the next release" /></label>
          <TaskDescriptionInput initialValue={current?.body ?? ""} name="body" label="Note" placeholder="Capture an idea, a feature, or context for someone else..." />
          {error && <p className="work-error" role="alert">{error}</p>}
          <div className="work-actions"><button type="submit" className="work-button primary" disabled={busy}>Save note</button></div>
        </form>
      </WorkspaceDialog>}
      {deleting && <WorkspaceDialog title="Delete note?" onClose={() => { if (!busy) { setDeleting(null); setError(""); } }}>
        <div className="work-form">
          <p>Delete “{deleting.title}” from this project?</p>
          {error && <p className="work-error" role="alert">{error}</p>}
          <div className="work-actions">
            <button className="work-button" disabled={busy} onClick={() => { setDeleting(null); setError(""); }}>Cancel</button>
            <button className="work-button danger" disabled={busy} onClick={() => void remove()}>Delete note</button>
          </div>
        </div>
      </WorkspaceDialog>}
    </section>
  );
}
