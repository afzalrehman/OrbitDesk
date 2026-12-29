import { execFile, spawn, type ChildProcess } from "node:child_process";
import { statSync } from "node:fs";
import path from "node:path";

export interface LaunchCommand {
  name: string;
  directory: string;
  command: string;
  pythonVenv?: string;
}

type CommandState = "starting" | "running" | "stopping" | "stopped" | "completed" | "failed";

interface CommandStatus {
  name: string;
  state: CommandState;
  output: string;
}

interface CommandRun {
  child: ChildProcess | null;
  status: CommandStatus;
}

const projects = new Map<number, Map<string, CommandRun>>();
const isActive = (run: CommandRun) =>
  ["starting", "running", "stopping"].includes(run.status.state);

export function validateLaunchCommands(value: LaunchCommand[]): LaunchCommand[] {
  if (!Array.isArray(value) || value.length > 16) throw new Error("Save up to 16 launch commands per project.");
  return value.map((row) => {
    if (!row || typeof row.name !== "string" || typeof row.directory !== "string" || typeof row.command !== "string") {
      throw new Error("Invalid launch command.");
    }
    if (row.pythonVenv !== undefined && typeof row.pythonVenv !== "string") throw new Error("Invalid Python environment path.");
    const pythonVenv = row.pythonVenv?.trim();
    const command = { name: row.name.trim(), directory: row.directory.trim(), command: row.command.trim(),
      ...(pythonVenv ? { pythonVenv } : {}) };
    if (!command.name || !command.command) throw new Error("Enter a name and command for every launch step.");
    return command;
  });
}

function pythonEnvironment(cwd: string, folder: string): NodeJS.ProcessEnv {
  const venv = path.resolve(cwd, folder);
  const scripts = path.join(venv, "Scripts");
  if (!statSync(path.join(venv, "pyvenv.cfg"), { throwIfNoEntry: false })?.isFile() ||
      !statSync(path.join(scripts, "python.exe"), { throwIfNoEntry: false })?.isFile()) {
    throw new Error("Python virtual environment is missing or invalid: " + venv + ". Select the folder containing pyvenv.cfg and Scripts.");
  }

  const env = { ...process.env };
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === "PATH") ?? "Path";
  for (const key of Object.keys(env)) {
    if (["PYTHONHOME", "VIRTUAL_ENV"].includes(key.toUpperCase())) delete env[key];
  }
  env[pathKey] = [scripts, env[pathKey]].filter(Boolean).join(path.delimiter);
  env.VIRTUAL_ENV = venv;
  return env;
}

// The environment is already on PATH, so commands still use it if the activation script is missing or blocked.
function activationScript(venv: string): string {
  const quote = (value: string) => "'" + value.replace(/['\u2018\u2019\u201a\u201b]/g, "$&$&") + "'";
  const activate = path.join(venv, "Scripts", "Activate.ps1");
  if (!statSync(activate, { throwIfNoEntry: false })?.isFile()) {
    return "Write-Output " + quote("Using Python environment: " + venv) + "\n";
  }
  return "try { . " + quote(activate) + "; Write-Output " + quote("Activated: " + activate) + " }\n" +
    "catch { Write-Output (" + quote("Could not run " + activate + ". Using the environment directly. ") + " + $_.Exception.Message) }\n";
}

export function workspaceStatus(projectId: number): CommandStatus[] {
  return Array.from(projects.get(projectId)?.values() ?? [], (run) => run.status);
}

export function forgetWorkspace(projectId: number): void {
  const runs = projects.get(projectId);
  if (runs && Array.from(runs.values()).some(isActive)) throw new Error("Stop project commands before deleting this project.");
  projects.delete(projectId);
}

export function startCommands(projectId: number, root: string, commands: LaunchCommand[]): string[] {
  const runs = projects.get(projectId) ?? new Map<string, CommandRun>();
  projects.set(projectId, runs);
  const configured = new Set(commands.map((command, index) => JSON.stringify([index, root, command])));
  for (const [key, run] of runs) {
    if (!configured.has(key) && !isActive(run)) runs.delete(key);
  }
  if (Array.from(runs).some(([key, run]) => !configured.has(key) && isActive(run))) {
    throw new Error("Stop the running commands before starting the updated launch profile.");
  }
  const started: string[] = [];
  commands.forEach((step, index) => {
    const { name, directory, command, pythonVenv } = step;
    const key = JSON.stringify([index, root, step]);
    const previous = runs.get(key);
    if (previous && isActive(previous)) return;

    const run: CommandRun = { child: null, status: { name, state: "starting", output: "" } };
    runs.set(key, run);
    const append = (message: string) => {
      run.status.output = (run.status.output + message).slice(-12000);
    };
    try {
      if (!path.isAbsolute(directory) && !path.isAbsolute(root)) {
        throw new Error("Choose a project folder or enter an absolute working directory.");
      }
      const cwd = path.resolve(root, directory || ".");
      if (!statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) {
        throw new Error("Working directory does not exist. " + cwd);
      }
      const env = pythonVenv ? pythonEnvironment(cwd, pythonVenv) : { ...process.env };
      // Piped Python output defaults to the Windows code page, where printing an emoji or Urdu text crashes the command.
      env.PYTHONIOENCODING ||= "utf-8";
      const script = "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)\n" +
        "$ErrorActionPreference = 'Stop'\n$ProgressPreference = 'SilentlyContinue'\n" +
        "$npmCommand = Get-Command npm.cmd -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1\n" +
        "if ($npmCommand -and (Get-Command npm -ErrorAction SilentlyContinue).CommandType -eq 'ExternalScript') { Set-Alias -Name npm -Value $npmCommand.Source }\n" +
        (pythonVenv && env.VIRTUAL_ENV ? activationScript(env.VIRTUAL_ENV) : "") +
        command + "\nif ($null -ne $LASTEXITCODE) { exit $LASTEXITCODE }";
      const child = spawn("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive",
        // Windows blocks local scripts such as Activate.ps1 by default. This applies to this process only.
        ...(pythonVenv ? ["-ExecutionPolicy", "RemoteSigned"] : []), "-OutputFormat", "Text", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], {
        cwd,
        env,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      run.child = child;
      for (const stream of [child.stdout, child.stderr]) {
        stream.setEncoding("utf8").on("data", append);
      }
      child.once("spawn", () => {
        if (run.status.state === "starting") run.status.state = "running";
      });
      child.once("error", (error) => {
        run.status.state = "failed";
        append(error.message);
      });
      child.once("close", (code) => {
        run.child = null;
        if (run.status.state === "failed") return;
        if (run.status.state === "stopping") {
          run.status.state = "stopped";
        } else {
          run.status.state = code === 0 ? "completed" : "failed";
          if (code !== 0) append("\nProcess exited with code " + (code ?? "unknown") + ".");
        }
      });
      started.push(name);
    } catch (error) {
      run.status.state = "failed";
      append(error instanceof Error ? error.message : String(error));
    }
  });
  return started;
}

export async function stopCommands(projectId: number): Promise<CommandStatus[]> {
  await Promise.all(Array.from(projects.get(projectId)?.values() ?? [], async (run) => {
    const pid = run.child?.pid;
    if (!pid || !isActive(run) || run.status.state === "stopping") return;
    run.status.state = "stopping";
    await new Promise<void>((resolve) => {
      execFile("taskkill.exe", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, timeout: 5000 }, (error) => {
        if (error && run.child?.exitCode === null && run.status.state === "stopping") {
          run.status.state = "running";
          run.status.output = (run.status.output + "\nCould not stop process. " + error.message).slice(-12000);
        }
        resolve();
      });
    });
  }));
  return workspaceStatus(projectId);
}

export async function stopAllCommands(): Promise<void> {
  await Promise.all(Array.from(projects.keys(), stopCommands));
}
