import { useEffect, useState } from "react";
import { AppWindow, Code2, FolderOpen, Globe, Plus, Trash2 } from "lucide-react";
import type { Project, WorkspaceApp } from "../types";
import WorkspaceDialog from "./WorkspaceDialog";

const cursorIcon=new URL("../cursor.png",import.meta.url).href;
const editors = [
  { id: "cursor", name: "Cursor" },
  { id: "vscode", name: "VS Code" },
  { id: "antigravity", name: "Antigravity" },
];

export default function WorkspaceChooser({ project, onClose, onOpened }: {
  project: Project;
  onClose: () => void;
  onOpened: (message: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [icons,setIcons]=useState<Record<string,string>>({});
  useEffect(()=>{void window.api.workspaceIcons().then(setIcons).catch(()=>{})},[adding]);
  const [apps, setApps] = useState<WorkspaceApp[]>([]);
  const [selection, setSelection] = useState("");
  const [openLinks, setOpenLinks] = useState(true);

  const [executable, setExecutable] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    void window.api.listWorkspaceApps().then((list) => {
      if (active) setApps(list);
    }).catch((failure) => {
      if (active) setError(String(failure));
    });
    return () => { active = false; };
  }, []);

  const perform = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  };

  const open = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selection) return;
    void perform(async () => {
      const result = await window.api.openProjectWorkspace(project.id, selection, openLinks);
      if (result.launched.length) onOpened("Opened " + result.launched.join(", ") + ".");
      if (result.errors.length) setError(result.errors.join(" "));
      else if (!result.launched.length) setError("No workspace links are available.");
      else onClose();
    });
  };

  const addApp = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void perform(async () => {
      const app = await window.api.addWorkspaceApp({
        name: String(form.get("name")),
        executable_path: executable,
        pass_project_folder: form.has("passFolder"),
      });
      setApps((list) => [...list, app].sort((a, b) => a.name.localeCompare(b.name)));
      setSelection(!app.pass_project_folder || project.repo_path ? "app:" + app.id : "");
      setAdding(false);
      setExecutable("");
    });
  };

  const option = (id: string, label: string, Icon: typeof AppWindow, disabled = false) => (
    <label className="workspace-option" key={id}>
      <input type="radio" name="workspaceTarget" value={id} checked={selection === id} disabled={disabled}
        onChange={() => { setSelection(id); setError(""); }} />
      {icons[id]||id==="cursor"?<img width="23" height="23" alt="" src={icons[id]||cursorIcon}/>:<Icon size={18} aria-hidden="true" />}
      <span>{label}</span>
    </label>
  );

  return (
    <WorkspaceDialog title={adding ? "Add workspace app" : "Open workspace"} onClose={() => { if (!busy) onClose(); }}>
      {adding ? (
        <form className="work-form" onSubmit={addApp}>
          <label>App name<input name="name" required autoFocus maxLength={100} placeholder="My editor" /></label>
          <div className="work-folder-field">
            <label>Executable or shortcut<input value={executable} required placeholder="Select an .exe or .lnk file"
              onChange={(event) => setExecutable(event.target.value)} /></label>
            <button type="button" className="work-button" disabled={busy} onClick={() => void perform(async () => {
              const picked = await window.api.pickWorkspaceApp();
              if (picked) setExecutable(picked);
            })}><FolderOpen size={15} /> Browse</button>
          </div>
          <label className="work-check" title="Send the project folder to an editor or another app that accepts a folder argument">
            <input type="checkbox" name="passFolder" disabled={!/\.exe$/i.test(executable.trim())} /> Open the project folder in this app
          </label>
          {error && <p role="alert" className="work-error">{error}</p>}
          <div className="work-actions">
            <button type="button" className="work-button" disabled={busy} onClick={() => { setAdding(false); setError(""); }}>Back</button>
            <button className="work-button primary" disabled={busy}>Save app</button>
          </div>
        </form>
      ) : (
        <form className="work-form" onSubmit={open}>
          <p className="work-muted">Choose an app for {project.name}.</p>
          {!project.repo_path && <p className="work-muted">Save a project folder in Launch &amp; settings to open it in an editor.</p>}
          <fieldset className="workspace-options" disabled={busy}>
            <legend className="sr-only">Workspace app</legend>
            {editors.map(({ id, name }) => option(id, name, Code2, !project.repo_path))}
            {option("explorer", "File Explorer", FolderOpen, !project.repo_path)}
            {project.workspace_urls && option("links", "Browser links only", Globe)}
            {apps.map((app) => (
              <div className="workspace-custom-option" key={app.id}>
                {option("app:" + app.id, app.name, AppWindow, app.pass_project_folder && !project.repo_path)}
                <button type="button" className="work-icon danger" title={"Remove " + app.name} aria-label={"Remove " + app.name}
                  onClick={() => void perform(async () => {
                    await window.api.deleteWorkspaceApp(app.id);
                    setApps((list) => list.filter((item) => item.id !== app.id));
                    if (selection === "app:" + app.id) setSelection("");
                  })}><Trash2 size={15} /></button>
              </div>
            ))}
          </fieldset>
          {project.workspace_urls && selection !== "links" && <label className="work-check">
            <input type="checkbox" checked={openLinks} onChange={(event) => setOpenLinks(event.target.checked)} /> Also open saved browser links
          </label>}
          {error && <p className="work-error" role="alert">{error}</p>}
          <div className="work-actions workspace-chooser-actions">
            <button type="button" className="work-button" disabled={busy} onClick={() => { setAdding(true); setError(""); }}><Plus size={15} /> Add app</button>
            <button className="work-button primary" disabled={!selection || busy}>{busy ? "Working..." : "Open"}</button>
          </div>
        </form>
      )}
    </WorkspaceDialog>
  );
}
