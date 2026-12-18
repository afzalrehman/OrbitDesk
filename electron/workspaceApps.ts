import { execFile, spawn } from "node:child_process";
import { statSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { shell } from "electron";
import { isWorkspaceUrl, splitWorkspaceUrls } from "./workspaceUrls";

export interface WorkspaceApp {
  id: number;
  name: string;
  executable_path: string;
  pass_project_folder: boolean;
}

export interface WorkspaceResult {
  launched: string[];
  errors: string[];
}

export const editors = {
  vscode: { name: "VS Code", folder: "Microsoft VS Code", exe: "Code.exe", cli: "code.cmd" },
  cursor: { name: "Cursor", folder: "cursor", exe: "Cursor.exe", cli: "cursor.cmd" },
  antigravity: { name: "Antigravity", folder: "Antigravity", exe: "Antigravity.exe", cli: "antigravity.cmd" },
} as const;

export type EditorId = keyof typeof editors;

export function isEditorId(value: string): value is EditorId {
  return Object.hasOwn(editors, value);
}

function isFile(file: string): boolean {
  return statSync(file, { throwIfNoEntry: false })?.isFile() === true;
}

export async function findEditor(editor: (typeof editors)[EditorId]): Promise<string | undefined> {
  const roots = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs"),
    process.env.ProgramFiles,
    process.env["ProgramFiles(x86)"],
    process.env.LOCALAPPDATA,
  ];
  for (const root of roots) {
    if (!root) continue;
    if(editor===editors.antigravity){
      const ide=path.join(root,"Antigravity IDE","Antigravity IDE.exe");
      if(isFile(ide))return ide;
    }
    const executable = path.join(root, editor.folder, editor.exe);
    if (isFile(executable)) return executable;
  }
  const locate = promisify(execFile);
  const result = await locate("where.exe", [editor.exe, editor.cli], { windowsHide: true, timeout: 2500 }).catch(() => null);
  return result?.stdout.split(/\r?\n/).filter(Boolean).flatMap((file) =>
    path.extname(file).toLowerCase() === ".exe" ? [file] : [
      path.join(path.dirname(file), editor.exe),
      path.resolve(path.dirname(file), "..", editor.exe),
    ]
  ).find(isFile);
}

async function openFile(file: string): Promise<void> {
  const error = await shell.openPath(file);
  if (error) throw new Error(error);
}

async function openExecutable(file: string, args: string[], cwd: string): Promise<void> {
  if (!isFile(file)) throw new Error("The application file could not be found.");
  await new Promise<void>((resolve, reject) => {
    const child = spawn(file, args, { cwd, detached: true, stdio: "ignore", windowsHide: false });
    child.once("error", reject);
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

export async function openWorkspaceTarget(
  repoPath: string,
  workspaceUrls: string,
  target: EditorId | "explorer" | "links" | "default" | WorkspaceApp,
): Promise<WorkspaceResult> {
  const result: WorkspaceResult = { launched: [], errors: [] };
  const folder = repoPath && statSync(repoPath, { throwIfNoEntry: false })?.isDirectory() ? repoPath : "";
  try {
    if (typeof target === "object") {
      if (target.pass_project_folder && !folder) throw new Error("Choose an existing project folder first.");
      if (path.extname(target.executable_path).toLowerCase() === ".lnk") {
        await openFile(target.executable_path);
      } else {
        await openExecutable(target.executable_path, target.pass_project_folder ? [folder] : [], folder || path.dirname(target.executable_path));
      }
      result.launched.push(target.name);
    } else if (target === "explorer") {
      if (!folder) throw new Error("Choose an existing project folder first.");
      await openFile(folder);
      result.launched.push("File Explorer");
    } else if (target !== "links" && (repoPath || target !== "default")) {
      if (!folder) throw new Error("The project folder could not be found.");
      const editor = editors[target === "default" ? "vscode" : target];
      const executable = await findEditor(editor);
      if (executable) {
        await openExecutable(executable, [folder], folder);
        result.launched.push(editor.name);
      } else if (target === "default") {
        await openFile(folder);
        result.launched.push("File Explorer");
      } else {
        throw new Error(editor.name + " could not be found. Use Add app to select its executable.");
      }
    }
  } catch (error) {
    result.errors.push(error instanceof Error ? error.message : String(error));
    if (target !== "default") return result;
  }

  for (const url of new Set(splitWorkspaceUrls(workspaceUrls))) {
    if (!isWorkspaceUrl(url)) {
      result.errors.push("Invalid workspace URL: " + url);
      continue;
    }
    try {
      await shell.openExternal(url);
      result.launched.push(url);
    } catch {
      result.errors.push("Could not open " + url);
    }
  }
  return result;
}
