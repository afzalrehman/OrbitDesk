import { execFile, spawn } from "child_process";
import fs from "fs";

export interface GitCommitInfo {
  hash: string;
  message: string;
  relativeTime: string;
}

export interface ProjectGitStatus {
  valid: boolean;
  repoPath: string;
  branch: string;
  dirtyCount: number;
  todayCommits: GitCommitInfo[];
  yesterdayCommits: GitCommitInfo[];
}

function runGit(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile("git", args, { cwd, timeout: 4000, windowsHide: true }, (err, stdout) => {
      if (err) return resolve("");
      resolve((stdout || "").trim());
    });
  });
}

function parseCommits(raw: string): GitCommitInfo[] {
  if (!raw) return [];
  return raw
    .split(/\r?\n/)
    .map((line) => {
      const [hash, message, relativeTime] = line.split("|||");
      if (!hash) return null;
      return {
        hash: hash.trim(),
        message: (message || "").trim(),
        relativeTime: (relativeTime || "").trim(),
      };
    })
    .filter((c): c is GitCommitInfo => c !== null);
}

export async function getProjectGitStatus(repoPath: string): Promise<ProjectGitStatus> {
  const empty: ProjectGitStatus = {
    valid: false,
    repoPath: repoPath || "",
    branch: "",
    dirtyCount: 0,
    todayCommits: [],
    yesterdayCommits: [],
  };

  if (!repoPath || !fs.existsSync(repoPath)) return empty;

  const branch = await runGit(repoPath, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (!branch) return empty;

  const [statusOut, todayRaw, yesterdayRaw] = await Promise.all([
    runGit(repoPath, ["status", "--short"]),
    runGit(repoPath, ["log", "--since=00:00:00", "--pretty=format:%h|||%s|||%ar", "-n", "20"]),
    runGit(repoPath, [
      "log",
      "--since=yesterday 00:00:00",
      "--until=today 00:00:00",
      "--pretty=format:%h|||%s|||%ar",
      "-n",
      "20",
    ]),
  ]);

  const dirtyCount = statusOut ? statusOut.split(/\r?\n/).filter(Boolean).length : 0;

  return {
    valid: true,
    repoPath,
    branch,
    dirtyCount,
    todayCommits: parseCommits(todayRaw),
    yesterdayCommits: parseCommits(yesterdayRaw),
  };
}

export function runCommandInTerminal(repoPath: string, command: string): { ok: boolean } {
  if (!command.trim()) return { ok: false };
  const cwd = repoPath && fs.existsSync(repoPath) ? repoPath : process.cwd();
  spawn("cmd.exe", ["/c", "start", "powershell.exe", "-NoExit", "-Command", command], {
    cwd,
    detached: true,
    stdio: "ignore",
  }).unref();
  return { ok: true };
}
