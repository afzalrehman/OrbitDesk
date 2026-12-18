import { useState } from "react";
import { ArrowUpRight, Folder, FolderOpen, LayoutGrid, List, Clock, Play, Plus, Search } from "lucide-react";
import type { Project } from "../types";
import { formatDuration } from "../utils/time";
import WorkspaceDialog from "../components/WorkspaceDialog";

export default function ProjectsPage({ projects, onChanged, onOpen, onLaunch, launchingId }: {
  projects: Project[];
  onChanged: () => Promise<void>;
  onOpen: (id: number) => void;
  onLaunch: (project: Project) => Promise<void>;
  launchingId: number | null;
}) {
  const [cards, setCards] = useState(() => localStorage.getItem("projects-view") !== "list");
  const [pendingOnly, setPendingOnly] = useState(false);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const filtered = projects.filter((project) =>
    (!pendingOnly || project.task_count > project.done_task_count) && (project.name + " " + project.description).toLowerCase().includes(query.trim().toLowerCase())
  );

  const create = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const input = new FormData(event.currentTarget);
    const name = String(input.get("name")).trim();
    if (!name || saving) return;
    setSaving(true);
    setError("");
    try {
      const project = await window.api.createProject({
        name,
        description: String(input.get("description")),
        color: String(input.get("color")),
        daily_target_minutes: Number(input.get("target")),
      });
      await onChanged();
      onOpen(project.id);
    } catch (failure) {
      setError(String(failure));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="work-view projects-view">
      <header className="work-heading">
        <div><h1>Projects</h1><p>{projects.length} {projects.length === 1 ? "project" : "projects"} in your workspace</p></div>
        <button className="work-button primary" onClick={() => setCreating(true)}><Plus size={16} /> New project</button>
      </header>
      <div className="project-browser">
        <div className="work-toolbar">
          <label className="work-search"><Search size={16} /><input aria-label="Search projects" placeholder="Search projects" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
          <button className="work-button quiet pending-filter" aria-pressed={pendingOnly} onClick={() => setPendingOnly(!pendingOnly)}>With pending tasks</button>
          <span className="project-results">{filtered.length} of {projects.length}</span>
          <div className="breakdown-group work-actions">
            {[true,false].map(grid => <button key={String(grid)} className="work-button quiet" aria-pressed={cards === grid}
              aria-label={grid ? "Card view" : "List view"} title={grid ? "Card view" : "Compact list"}
              onClick={() => { setCards(grid); localStorage.setItem("projects-view", grid ? "cards" : "list"); }}>
              {grid ? <LayoutGrid size={16}/> : <List size={16}/>}
            </button>)}
          </div>
        </div>
        {cards ? <div className="project-tiles">
          {filtered.map(project => {
            const percent = project.task_count ? Math.round(100 * project.done_task_count / project.task_count) : 0;
            return <article key={project.id} className="work-panel project-tile">
              <button className="work-project-link" onClick={() => onOpen(project.id)} title={"Open " + project.name}>
                <span className="work-project-icon" style={{color:project.color}}><Folder size={21}/></span>
                <span className="min-w-0"><strong>{project.name}</strong><small>{project.description || (project.launch_commands.length + " launch commands")}</small></span>
                <ArrowUpRight className="project-arrow" size={16}/>
              </button>
              <div className="tile-progress">
                <span>{project.task_count ? project.done_task_count + " of " + project.task_count + " tasks done" : "No tasks yet"}</span>
                <b>{project.task_count ? percent + "%" : ""}</b>
                <div><i style={{width:percent+"%",background:project.color}}/></div>
              </div>
              <footer><Clock size={14}/>{formatDuration(project.today_seconds)} today
                <button className="work-button quiet" disabled={launchingId !== null} onClick={() => void onLaunch(project)}
                  title={project.launch_commands.length ? "Run saved commands and start focus" : "Open linked workspace and start focus"}>
                  <Play size={14}/>{launchingId === project.id ? "Starting..." : "Start"}
                </button>
              </footer>
            </article>
          })}
        </div> : <table className="work-table work-panel">
          <thead><tr><th>Project</th><th>Tasks done</th><th>Focus today</th><th>Launch</th></tr></thead>
          <tbody>{filtered.map((project) => (
            <tr key={project.id}>
              <td>
                <button className="work-project-link" onClick={() => onOpen(project.id)} title={"Open " + project.name}>
                  <span className="work-project-icon" style={{ color: project.color }}><Folder size={19} /></span>
                  <span className="min-w-0"><strong>{project.name}</strong>{project.description && <small>{project.description}</small>}</span>
                  <ArrowUpRight className="project-arrow" size={15} />
                </button>
              </td>
              <td className="tabular-nums">{project.done_task_count} / {project.task_count}</td>
              <td className="tabular-nums">{formatDuration(project.today_seconds)}</td>
              <td>
                <button className="work-button quiet" disabled={launchingId !== null} onClick={() => void onLaunch(project)}
                  title={project.launch_commands.length ? "Run saved commands and start focus" : "Open linked workspace and start focus"}>
                  <Play size={14} />{launchingId === project.id ? "Starting..." : "Start"}
                </button>
              </td>
            </tr>
          ))}</tbody>
        </table>}
        {filtered.length === 0 && <div className="work-empty"><FolderOpen size={24} /><p>{query || pendingOnly ? "No matching projects" : "Create a project to get started."}</p></div>}
      </div>
      {creating && (
        <WorkspaceDialog title="New project" onClose={() => { if (!saving) { setCreating(false); setError(""); } }}>
          <form className="work-form" onSubmit={create}>
            <label>Project name<input name="name" required autoFocus maxLength={120} /></label>
            <label>Description<input name="description" maxLength={300} /></label>
            <div className="work-form-row">
              <label>Daily goal (minutes)<input name="target" type="number" min={1} max={1440} defaultValue={120} required /></label>
              <label>Project color<input name="color" type="color" defaultValue="#a5a7ff" /></label>
            </div>
            {error && <p className="work-error" role="alert">{error}</p>}
            <div className="work-actions"><button type="submit" className="work-button primary" disabled={saving}>Create project</button></div>
          </form>
        </WorkspaceDialog>
      )}
    </section>
  );
}
