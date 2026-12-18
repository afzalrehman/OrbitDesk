import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Terminal,
  GitBranch,
  ClipboardCopy,
  Check,
  RefreshCw,
  Play,
  Plus,
  Trash2,
  Search,
  Wrench,
  FileText,
  FileEdit,
  KeyRound,
  Braces,
  Binary,
  Hash,
} from "lucide-react";
import type { Project, ProjectGitEntry, Snippet, StandupData } from "../types";
import { formatDuration } from "../utils/time";

type SubTab = "standup" | "git" | "snippets" | "toolkit";

function generateUuidV4(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function decodeBase64Url(input: string): string {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(input.length / 4) * 4, "=");
  const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

export default function DevHubPage({ projects }: { projects: Project[] }) {
  const [subTab, setSubTab] = useState<SubTab>("standup");
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // fallback
    }
  };

  // ---------------- #1 STANDUP STATE ----------------
  const [standupData, setStandupData] = useState<StandupData | null>(null);
  const [standupLoading, setStandupLoading] = useState(false);
  const [blockers, setBlockers] = useState("None");
  const [standupFormat, setStandupFormat] = useState<"markdown" | "plain">("markdown");

  const loadStandup = useCallback(async () => {
    setStandupLoading(true);
    try {
      const data = await window.api.getStandupData();
      setStandupData(data);
    } finally {
      setStandupLoading(false);
    }
  }, []);

  // ---------------- #2 GIT ACTIVITY STATE ----------------
  const [gitEntries, setGitEntries] = useState<ProjectGitEntry[]>([]);
  const [gitLoading, setGitLoading] = useState(false);

  const loadGit = useCallback(async () => {
    setGitLoading(true);
    try {
      const res = await window.api.getGitActivity();
      setGitEntries(res);
    } finally {
      setGitLoading(false);
    }
  }, []);

  // ---------------- #4 SNIPPET VAULT STATE ----------------
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  const [snippetSearch, setSnippetSearch] = useState("");
  const [snippetFilterProject, setSnippetFilterProject] = useState<number | "all">("all");
  const [newTitle, setNewTitle] = useState("");
  const [newCommand, setNewCommand] = useState("");
  const [newCategory, setNewCategory] = useState("shell");
  const [newProjectId, setNewProjectId] = useState<number | "">("");

  const loadSnippets = useCallback(async () => {
    const list = await window.api.listSnippets();
    setSnippets(list);
  }, []);

  useEffect(() => {
    if (subTab === "standup") loadStandup();
    if (subTab === "git") loadGit();
    if (subTab === "snippets") loadSnippets();
  }, [subTab, loadStandup, loadGit, loadSnippets]);

  const handleAddSnippet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim() || !newCommand.trim()) return;
    await window.api.createSnippet({
      project_id: newProjectId === "" ? null : Number(newProjectId),
      title: newTitle.trim(),
      command: newCommand.trim(),
      category: newCategory,
    });
    setNewTitle("");
    setNewCommand("");
    await loadSnippets();
  };

  const handleDeleteSnippet = async (id: number) => {
    await window.api.deleteSnippet(id);
    await loadSnippets();
  };

  const handleRunSnippet = async (s: Snippet) => {
    await window.api.runCommandInTerminal(s.project_id, s.command);
  };

  const filteredSnippets = useMemo(() => {
    return snippets.filter((s) => {
      if (snippetFilterProject !== "all" && s.project_id !== snippetFilterProject) return false;
      if (snippetSearch.trim()) {
        const q = snippetSearch.toLowerCase();
        return (
          s.title.toLowerCase().includes(q) ||
          s.command.toLowerCase().includes(q) ||
          s.category.toLowerCase().includes(q) ||
          (s.project_name || "").toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [snippets, snippetFilterProject, snippetSearch]);

  // Build formatted standup text
  const standupText = useMemo(() => {
    if (!standupData) return "";
    const b = standupFormat === "markdown" ? "**" : "";
    const lines: string[] = [];
    lines.push(`${b}Daily Standup — ${standupData.today}${b}`);
    lines.push("");

    // Yesterday
    lines.push(`${b}Yesterday (${standupData.yesterday}):${b}`);
    const yProjects = standupData.yesterdaySummary.by_project.filter((p) => p.total_seconds > 0);
    if (yProjects.length > 0) {
      for (const p of yProjects) {
        lines.push(`- ${p.project_name}: ${formatDuration(p.total_seconds)} (${p.session_count} sessions)`);
      }
    }
    if (standupData.yesterdaySummary.completed_tasks.length > 0) {
      for (const t of standupData.yesterdaySummary.completed_tasks) {
        lines.push(`- Completed [${t.project_name}]: ${t.title}`);
      }
    }
    if (yProjects.length === 0 && standupData.yesterdaySummary.completed_tasks.length === 0) {
      lines.push("- No tracked sessions recorded yesterday");
    }
    lines.push("");

    // Today
    lines.push(`${b}Today (${standupData.today}):${b}`);
    const tProjects = standupData.todaySummary.by_project.filter((p) => p.total_seconds > 0);
    if (tProjects.length > 0) {
      for (const p of tProjects) {
        lines.push(`- Working on ${p.project_name} (${formatDuration(p.total_seconds)} logged so far)`);
      }
    }
    if (standupData.todaySummary.completed_tasks.length > 0) {
      for (const t of standupData.todaySummary.completed_tasks) {
        lines.push(`- Done [${t.project_name}]: ${t.title}`);
      }
    }
    const topPending = standupData.pendingTasks.slice(0, 6);
    if (topPending.length > 0) {
      for (const t of topPending) {
        lines.push(`- Next [${t.project_name}]: ${t.title}`);
      }
    }
    if (tProjects.length === 0 && topPending.length === 0) {
      lines.push("- Planning & active development");
    }
    lines.push("");

    // Git Commits
    const reposWithCommits = standupData.gitRepos.filter(
      (r) => r.git.todayCommits.length > 0 || r.git.yesterdayCommits.length > 0
    );
    if (reposWithCommits.length > 0) {
      lines.push(`${b}Recent Git Commits:${b}`);
      for (const r of reposWithCommits) {
        const commits = r.git.todayCommits.length > 0 ? r.git.todayCommits : r.git.yesterdayCommits;
        for (const c of commits.slice(0, 5)) {
          lines.push(`- [${r.project_name} · ${r.git.branch}] ${c.hash} ${c.message}`);
        }
      }
      lines.push("");
    }

    // Blockers
    lines.push(`${b}Blockers:${b}`);
    lines.push(`- ${blockers.trim() || "None"}`);

    return lines.join("\n");
  }, [standupData, blockers, standupFormat]);

  // ---------------- #5 DEV TOOLKIT STATE ----------------
  const [jsonInput, setJsonInput] = useState('{"app":"OrbitDesk","theme":"dark","projects":5}');
  const [jsonOutput, setJsonOutput] = useState("");
  const [jsonError, setJsonError] = useState<string | null>(null);

  const [jwtInput, setJwtInput] = useState("");
  const [b64Input, setB64Input] = useState("");
  const [b64Output, setB64Output] = useState("");
  const [b64Error, setB64Error] = useState<string | null>(null);

  const [uuids, setUuids] = useState<string[]>(() => [generateUuidV4(), generateUuidV4(), generateUuidV4()]);
  const [epochInput, setEpochInput] = useState(() => String(Math.floor(Date.now() / 1000)));

  const handleFormatJson = (spaces: number) => {
    try {
      const parsed = JSON.parse(jsonInput);
      setJsonOutput(JSON.stringify(parsed, null, spaces));
      setJsonError(null);
    } catch (err: any) {
      setJsonError(err.message || "Invalid JSON");
      setJsonOutput("");
    }
  };

  const jwtDecoded = useMemo(() => {
    const raw = jwtInput.trim();
    if (!raw) return null;
    const parts = raw.split(".");
    if (parts.length < 2) return { error: "Not a valid JWT (expected header.payload.signature)" };
    try {
      const header = JSON.parse(decodeBase64Url(parts[0]));
      const payload = JSON.parse(decodeBase64Url(parts[1]));
      let expStatus: string | null = null;
      if (typeof payload.exp === "number") {
        const expDate = new Date(payload.exp * 1000);
        const expired = Date.now() > payload.exp * 1000;
        expStatus = expired
          ? `Expired at ${expDate.toLocaleString()}`
          : `Valid until ${expDate.toLocaleString()}`;
      }
      return { header, payload, expStatus, error: null };
    } catch (err: any) {
      return { error: err.message || "Failed to decode JWT" };
    }
  }, [jwtInput]);

  const handleB64Encode = () => {
    try {
      const bytes = new TextEncoder().encode(b64Input);
      let bin = "";
      bytes.forEach((b) => (bin += String.fromCharCode(b)));
      setB64Output(btoa(bin));
      setB64Error(null);
    } catch (err: any) {
      setB64Error(err.message);
    }
  };

  const handleB64Decode = () => {
    try {
      const bin = atob(b64Input.trim());
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      setB64Output(new TextDecoder().decode(bytes));
      setB64Error(null);
    } catch (err: any) {
      setB64Error("Invalid Base64 string");
    }
  };

  const epochConverted = useMemo(() => {
    const num = Number(epochInput.trim());
    if (!epochInput.trim() || Number.isNaN(num)) return null;
    const ms = epochInput.trim().length > 11 ? num : num * 1000;
    const d = new Date(ms);
    if (Number.isNaN(d.getTime())) return null;
    return {
      local: d.toLocaleString(),
      iso: d.toISOString(),
    };
  }, [epochInput]);

  const tabs: { key: SubTab; label: string; icon: React.ElementType }[] = [
    { key: "standup", label: "Daily Standup", icon: FileText },
    { key: "git", label: "Git Activity", icon: GitBranch },
    { key: "snippets", label: "Command Vault", icon: Terminal },
    { key: "toolkit", label: "Developer Toolkit", icon: Wrench },
  ];

  return (
    <div className="utility-page developer-tools space-y-6 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-50 tracking-tight">Developer tools</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Review Git activity, prepare standups and reuse saved commands.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5 bg-slate-900 border border-slate-800 p-1 rounded-xl">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = subTab === t.key;
            return (
              <button
                key={t.key}
                onClick={() => setSubTab(t.key)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  active
                    ? "bg-cyan-500/20 text-cyan-300 border border-cyan-500/30"
                    : "text-slate-400 hover:text-slate-50"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* ==================== TAB 1: DAILY STANDUP GENERATOR ==================== */}
      {subTab === "standup" && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-50">Auto Daily Standup Generator</h3>
              <p className="text-xs text-slate-400">
                Auto-built from your Yesterday &amp; Today focus logs, completed tasks, pending tasks, and local Git commits
              </p>
            </div>
            <div className="flex items-center gap-2">
              <div className="flex bg-slate-950 border border-slate-800 rounded-lg p-0.5 text-xs">
                {(["markdown", "plain"] as const).map((fmt) => (
                  <button
                    key={fmt}
                    onClick={() => setStandupFormat(fmt)}
                    className={`px-2.5 py-1 rounded-md capitalize font-medium ${
                      standupFormat === fmt ? "bg-slate-800 text-cyan-300" : "text-slate-400"
                    }`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>
              <button
                onClick={loadStandup}
                disabled={standupLoading}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 font-medium"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${standupLoading ? "animate-spin" : ""}`} /> Refresh
              </button>
              <button
                onClick={() => copyText(standupText, "standup")}
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-[#111827] text-xs font-bold"
              >
                {copiedKey === "standup" ? <Check className="w-3.5 h-3.5" /> : <ClipboardCopy className="w-3.5 h-3.5" />}
                {copiedKey === "standup" ? "Copied!" : "Copy for Slack / WhatsApp"}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Blockers (optional)</label>
            <input
              value={blockers}
              onChange={(e) => setBlockers(e.target.value)}
              placeholder="e.g. Waiting for API credentials from client..."
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-50 focus:outline-none focus:border-cyan-500"
            />
          </div>

          <pre className="w-full p-4 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 font-mono whitespace-pre-wrap leading-relaxed min-h-[260px]">
            {standupLoading ? "Preparing your standup from tasks, focus sessions and commits…" : standupText}
          </pre>
        </div>
      )}

      {/* ==================== TAB 2: LOCAL GIT ACTIVITY SYNC ==================== */}
      {subTab === "git" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-400">
              Review the current branch, uncommitted changes and today&apos;s commits for each project.
            </p>
            <button
              onClick={loadGit}
              disabled={gitLoading}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 font-medium"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${gitLoading ? "animate-spin" : ""}`} /> Sync Repos
            </button>
          </div>

          {gitEntries.length === 0 ? (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center space-y-2">
              <GitBranch className="w-8 h-8 text-slate-600 mx-auto" />
              <p className="text-sm font-semibold text-slate-300">No Git repositories linked yet</p>
              <p className="text-xs text-slate-500">
                Go to <strong>Projects &amp; Tasks</strong>, click the settings icon on any project, and pick its local folder path.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {gitEntries.map((entry) => (
                <div
                  key={entry.project_id}
                  className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-3 h-3 rounded-full shrink-0"
                        style={{ backgroundColor: entry.project_color }}
                      />
                      <h3 className="font-bold text-sm text-slate-50 truncate">{entry.project_name}</h3>
                    </div>
                    {entry.git.valid ? (
                      <div className="flex items-center gap-1.5">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-300 font-mono text-[11px]">
                          <GitBranch className="w-3 h-3" /> {entry.git.branch}
                        </span>
                        {entry.git.dirtyCount > 0 && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 text-amber-300 text-[11px]">
                            <FileEdit className="w-3 h-3" /> {entry.git.dirtyCount} dirty
                          </span>
                        )}
                      </div>
                    ) : (
                      <span className="text-[11px] text-rose-400">Not a valid Git repo</span>
                    )}
                  </div>

                  <p className="text-[11px] text-slate-500 font-mono truncate">{entry.git.repoPath}</p>

                  {entry.git.valid && (
                    <div className="space-y-2 pt-2 border-t border-slate-800">
                      <div className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                        Today&apos;s Commits ({entry.git.todayCommits.length})
                      </div>
                      {entry.git.todayCommits.length === 0 ? (
                        <p className="text-xs text-slate-500">No commits pushed/made today yet.</p>
                      ) : (
                        <div className="space-y-1.5 max-h-48 overflow-y-auto">
                          {entry.git.todayCommits.map((c) => (
                            <div
                              key={c.hash}
                              className="flex items-start justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800/80 text-xs"
                            >
                              <div className="min-w-0">
                                <code className="text-cyan-400 font-mono mr-2">{c.hash}</code>
                                <span className="text-slate-200">{c.message}</span>
                              </div>
                              <span className="text-[10px] text-slate-500 whitespace-nowrap">{c.relativeTime}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 3: PROJECT COMMAND & SNIPPET VAULT ==================== */}
      {subTab === "snippets" && (
        <div className="space-y-5">
          {/* Add Snippet Form */}
          <form
            onSubmit={handleAddSnippet}
            className="bg-slate-900 border border-slate-800 rounded-2xl p-5 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
          >
            <div className="md:col-span-3">
              <label className="block text-[11px] text-slate-400 mb-1">Command Title *</label>
              <input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                placeholder="e.g. Start Celery Worker"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-50 focus:outline-none focus:border-cyan-500"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-[11px] text-slate-400 mb-1">Project</label>
              <select
                value={newProjectId}
                onChange={(e) => setNewProjectId(e.target.value ? Number(e.target.value) : "")}
                className="w-full px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-200"
              >
                <option value="">Global (All)</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="block text-[11px] text-slate-400 mb-1">Category</label>
              <select
                value={newCategory}
                onChange={(e) => setNewCategory(e.target.value)}
                className="w-full px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-200"
              >
                <option value="shell">Shell / CLI</option>
                <option value="docker">Docker</option>
                <option value="git">Git</option>
                <option value="sql">SQL</option>
                <option value="build">Build / Deploy</option>
              </select>
            </div>
            <div className="md:col-span-4">
              <label className="block text-[11px] text-slate-400 mb-1">Command *</label>
              <input
                value={newCommand}
                onChange={(e) => setNewCommand(e.target.value)}
                placeholder="e.g. uvicorn main:app --reload --port 8000"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-cyan-300 font-mono focus:outline-none focus:border-cyan-500"
              />
            </div>
            <div className="md:col-span-1">
              <button
                type="submit"
                className="w-full flex items-center justify-center gap-1 py-2 px-3 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-[#111827] text-xs font-bold"
              >
                <Plus className="w-4 h-4" /> Save
              </button>
            </div>
          </form>

          {/* Search & Filter */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
              <input
                value={snippetSearch}
                onChange={(e) => setSnippetSearch(e.target.value)}
                placeholder="Search saved commands, docker scripts, SQL..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-50 focus:outline-none focus:border-cyan-500"
              />
            </div>
            <select
              value={snippetFilterProject}
              onChange={(e) => setSnippetFilterProject(e.target.value === "all" ? "all" : Number(e.target.value))}
              className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-200"
            >
              <option value="all">All Projects</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>

          {/* Snippets List */}
          {filteredSnippets.length === 0 ? (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-8 text-center text-xs text-slate-500">
              No commands saved yet. Save your frequently used uvicorn, celery, docker, or git commands above!
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {filteredSnippets.map((s) => (
                <div
                  key={s.id}
                  className="bg-slate-900 border border-slate-800 rounded-2xl p-4 space-y-2.5 flex flex-col justify-between"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-xs font-bold text-slate-50 truncate">{s.title}</span>
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 uppercase">
                          {s.category}
                        </span>
                      </div>
                      {s.project_name && (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 shrink-0">
                          {s.project_name}
                        </span>
                      )}
                    </div>
                    <pre className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-emerald-300 font-mono overflow-x-auto">
                      {s.command}
                    </pre>
                  </div>

                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      onClick={() => copyText(s.command, `snip-${s.id}`)}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
                    >
                      {copiedKey === `snip-${s.id}` ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <ClipboardCopy className="w-3.5 h-3.5" />
                      )}
                      {copiedKey === `snip-${s.id}` ? "Copied" : "Copy"}
                    </button>
                    <button
                      onClick={() => handleRunSnippet(s)}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 text-xs font-semibold"
                      title="Open a new PowerShell terminal in the project folder and run this command"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" /> Run in Terminal
                    </button>
                    <button
                      onClick={() => handleDeleteSnippet(s.id)}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"
                      title="Delete snippet"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 4: DEV TOOLKIT ==================== */}
      {subTab === "toolkit" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* 1. JSON Formatter & Validator */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-50">
                <Braces className="w-4 h-4 text-cyan-400" /> JSON Formatter &amp; Validator
              </div>
              <div className="flex gap-1.5">
                <button
                  onClick={() => handleFormatJson(2)}
                  className="px-2.5 py-1 rounded-lg bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 text-xs font-semibold"
                >
                  Beautify
                </button>
                <button
                  onClick={() => handleFormatJson(0)}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
                >
                  Minify
                </button>
                {jsonOutput && (
                  <button
                    onClick={() => copyText(jsonOutput, "json")}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs"
                  >
                    {copiedKey === "json" ? "Copied!" : "Copy"}
                  </button>
                )}
              </div>
            </div>
            <textarea
              value={jsonInput}
              onChange={(e) => setJsonInput(e.target.value)}
              rows={4}
              placeholder="Paste JSON here..."
              className="w-full p-3 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-200 font-mono focus:outline-none focus:border-cyan-500"
            />
            {jsonError && <p className="text-xs text-rose-400 font-mono">{jsonError}</p>}
            {jsonOutput && (
              <pre className="p-3 rounded-xl bg-slate-950 border border-emerald-500/30 text-xs text-emerald-300 font-mono max-h-48 overflow-auto">
                {jsonOutput}
              </pre>
            )}
          </div>

          {/* 2. JWT Decoder */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-50">
                <KeyRound className="w-4 h-4 text-amber-400" /> JWT Decoder
              </div>
              <span className="text-[10px] text-emerald-400">Decoded on this device</span>
            </div>
            <textarea
              value={jwtInput}
              onChange={(e) => setJwtInput(e.target.value)}
              rows={3}
              placeholder="Paste JWT token (eyJhbGciOi...) to inspect header, payload & expiry..."
              className="w-full p-3 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-200 font-mono focus:outline-none focus:border-cyan-500"
            />
            {jwtDecoded?.error && <p className="text-xs text-rose-400">{jwtDecoded.error}</p>}
            {jwtDecoded && !jwtDecoded.error && (
              <div className="space-y-2">
                {jwtDecoded.expStatus && (
                  <div
                    className={`text-xs px-3 py-1.5 rounded-lg font-medium ${
                      jwtDecoded.expStatus.startsWith("Expired")
                        ? "bg-rose-500/15 text-rose-300"
                        : "bg-emerald-500/15 text-emerald-300"
                    }`}
                  >
                    {jwtDecoded.expStatus}
                  </div>
                )}
                <pre className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-cyan-300 font-mono max-h-44 overflow-auto">
                  {JSON.stringify({ header: jwtDecoded.header, payload: jwtDecoded.payload }, null, 2)}
                </pre>
              </div>
            )}
          </div>

          {/* 3. Base64 Encoder / Decoder */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-50">
                <Binary className="w-4 h-4 text-violet-400" /> Base64 Encode / Decode
              </div>
              <div className="flex gap-1.5">
                <button
                  onClick={handleB64Encode}
                  className="px-2.5 py-1 rounded-lg bg-violet-500/20 hover:bg-violet-500/30 text-violet-300 text-xs font-semibold"
                >
                  Encode
                </button>
                <button
                  onClick={handleB64Decode}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
                >
                  Decode
                </button>
              </div>
            </div>
            <textarea
              value={b64Input}
              onChange={(e) => setB64Input(e.target.value)}
              rows={3}
              placeholder="Enter text or Base64 string..."
              className="w-full p-3 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-200 font-mono focus:outline-none focus:border-cyan-500"
            />
            {b64Error && <p className="text-xs text-rose-400">{b64Error}</p>}
            {b64Output && (
              <div className="relative">
                <pre className="p-3 pr-16 rounded-xl bg-slate-950 border border-slate-800 text-xs text-emerald-300 font-mono break-all whitespace-pre-wrap max-h-32 overflow-auto">
                  {b64Output}
                </pre>
                <button
                  onClick={() => copyText(b64Output, "b64")}
                  className="absolute top-2 right-2 px-2 py-1 rounded bg-slate-800 text-[10px] text-slate-200"
                >
                  {copiedKey === "b64" ? "Copied" : "Copy"}
                </button>
              </div>
            )}
          </div>

          {/* 4. UUID Generator & Unix Timestamp Converter */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-bold text-slate-50">
                  <Hash className="w-4 h-4 text-emerald-400" /> UUID v4 Generator
                </div>
                <button
                  onClick={() => setUuids([generateUuidV4(), generateUuidV4(), generateUuidV4()])}
                  className="px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 text-xs font-semibold"
                >
                  Generate New
                </button>
              </div>
              <div className="space-y-1.5">
                {uuids.map((u, idx) => (
                  <div
                    key={u}
                    className="flex items-center justify-between px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono text-slate-200"
                  >
                    <span>{u}</span>
                    <button
                      onClick={() => copyText(u, `uuid-${idx}`)}
                      className="text-cyan-400 hover:text-cyan-300 text-[11px]"
                    >
                      {copiedKey === `uuid-${idx}` ? "Copied!" : "Copy"}
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div className="pt-3 border-t border-slate-800 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-slate-50">Unix Timestamp Converter</span>
                <button
                  onClick={() => setEpochInput(String(Math.floor(Date.now() / 1000)))}
                  className="text-[11px] text-cyan-400 hover:text-cyan-300"
                >
                  Now
                </button>
              </div>
              <input
                value={epochInput}
                onChange={(e) => setEpochInput(e.target.value)}
                placeholder="Unix seconds or milliseconds..."
                className="w-full px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-50 font-mono focus:outline-none focus:border-cyan-500"
              />
              {epochConverted && (
                <div className="text-[11px] text-slate-300 space-y-0.5 font-mono bg-slate-950 p-2.5 rounded-lg border border-slate-800">
                  <div>Local: <span className="text-cyan-300">{epochConverted.local}</span></div>
                  <div>ISO:   <span className="text-emerald-300">{epochConverted.iso}</span></div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
