import { useEffect, useState } from "react";
import { Download, Plus, Trash2, Calendar } from "lucide-react";
import type { Project, Task, WorkSession } from "../types";
import { formatClock, formatDuration, todayISO } from "../utils/time";

export default function TimelinePage({
  projects,
  tasks,
  refreshTick,
  onChanged,
}: {
  projects: Project[];
  tasks: Task[];
  refreshTick: number;
  onChanged: () => void;
}) {
  const [date, setDate] = useState(todayISO());
  const [projectFilter, setProjectFilter] = useState<number | "">("");
  const [sessions, setSessions] = useState<WorkSession[]>([]);

  // Manual entry state
  const [showManual, setShowManual] = useState(false);
  const [mProject, setMProject] = useState<number>(projects[0]?.id || 1);
  const [mTask, setMTask] = useState<number | "">("");
  const [mStart, setMStart] = useState("09:00");
  const [mEnd, setMEnd] = useState("10:00");
  const [mNotes, setMNotes] = useState("");

  const loadSessions = async () => {
    const rows = await window.api.listSessions({
      date: date || undefined,
      project_id: projectFilter === "" ? undefined : Number(projectFilter),
    });
    setSessions(rows);
  };

  useEffect(() => {
    loadSessions();
  }, [date, projectFilter, refreshTick]);

  const handleAddManual = async (e: React.FormEvent) => {
    e.preventDefault();
    const startIso = new Date(`${date}T${mStart}:00`).toISOString();
    const endIso = new Date(`${date}T${mEnd}:00`).toISOString();
    await window.api.addManualSession({
      project_id: mProject || projects[0]?.id,
      task_id: mTask === "" ? null : Number(mTask),
      started_at: startIso,
      ended_at: endIso,
      notes: mNotes,
    });
    setMNotes("");
    setShowManual(false);
    await loadSessions();
    onChanged();
  };

  const handleDelete = async (id: number) => {
    await window.api.deleteSession(id);
    await loadSessions();
    onChanged();
  };

  const handleExportCsv = () => {
    const headers = ["Date", "Start Time", "End Time", "Project", "Task", "Duration (min)", "Mode", "Notes"];
    const rows = sessions.map((s) => [
      s.started_at.slice(0, 10),
      formatClock(s.started_at),
      formatClock(s.ended_at),
      s.project_name || "",
      s.task_title || "",
      String(Math.round(s.duration_seconds / 60)),
      s.mode,
      (s.notes || "").replace(/,/g, " "),
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `OrbitDesk-${date || "all"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const totalSec = sessions.reduce((acc, s) => acc + s.duration_seconds, 0);

  return (
    <div className="utility-page timeline-page space-y-6 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-slate-50 tracking-tight">Daily Timeline &amp; Logs</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Review focus sessions and export your daily log.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 bg-slate-900 border border-slate-800 rounded-xl px-3 py-1.5">
            <Calendar className="w-4 h-4 text-cyan-400" />
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="bg-transparent text-xs text-slate-100 focus:outline-none"
            />
          </div>

          <select
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value ? Number(e.target.value) : "")}
            className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-200"
          >
            <option value="">All Projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <button
            onClick={() => setShowManual((v) => !v)}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-50"
          >
            <Plus className="w-3.5 h-3.5 text-cyan-400" /> Manual Entry
          </button>

          <button
            onClick={handleExportCsv}
            disabled={sessions.length === 0}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 text-xs font-semibold disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" /> Export CSV
          </button>
        </div>
      </div>

      {showManual && (
        <form
          onSubmit={handleAddManual}
          className="bg-slate-900 border border-cyan-500/30 rounded-2xl p-5 grid grid-cols-1 md:grid-cols-6 gap-3 items-end"
        >
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Project</label>
            <select
              value={mProject}
              onChange={(e) => setMProject(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-50"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Task (optional)</label>
            <select
              value={mTask}
              onChange={(e) => setMTask(e.target.value ? Number(e.target.value) : "")}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-50"
            >
              <option value="">None</option>
              {tasks
                .filter((t) => t.project_id === mProject)
                .map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Start Time</label>
            <input
              type="time"
              value={mStart}
              onChange={(e) => setMStart(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-50"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">End Time</label>
            <input
              type="time"
              value={mEnd}
              onChange={(e) => setMEnd(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-50"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Notes</label>
            <input
              value={mNotes}
              onChange={(e) => setMNotes(e.target.value)}
              placeholder="What did you finish?"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-50"
            />
          </div>
          <div>
            <button
              type="submit"
              className="w-full py-2 px-3 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-[#111827] text-xs font-bold"
            >
              Save Log
            </button>
          </div>
        </form>
      )}

      {/* Sessions Table */}
      <div className="breakdown-stats">
        {Object.entries({"Focus time":formatDuration(totalSec),"Sessions":sessions.length,"Average session":formatDuration(Math.round(totalSec/(sessions.length || 1))),"Longest session":formatDuration(sessions.reduce((max,s)=>Math.max(max,s.duration_seconds),0))}).map(([name,value]) =>
          <div className="work-panel breakdown-stat" key={name}><span>{name}</span><strong>{value}</strong></div>)}
      </div>
      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
        <table className="w-full text-left border-collapse text-xs">
          <thead className="bg-slate-950/70 text-slate-400 border-b border-slate-800">
            <tr>
              <th className="py-3 px-4">Time Range</th>
              <th className="py-3 px-4">Project</th>
              <th className="py-3 px-4">Task / Notes</th>
              <th className="py-3 px-4">Mode</th>
              <th className="py-3 px-4 text-right">Duration</th>
              <th className="py-3 px-4 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/80">
            {sessions.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-10 text-center text-slate-500">
                  No work sessions found for this filter.
                </td>
              </tr>
            ) : (
              sessions.map((s) => (
                <tr key={s.id} className="hover:bg-slate-800/30">
                  <td className="py-3 px-4 font-mono text-slate-300 whitespace-nowrap">
                    {formatClock(s.started_at)} – {formatClock(s.ended_at)}
                  </td>
                  <td className="py-3 px-4 font-semibold text-slate-50">
                    <span
                      className="inline-block w-2.5 h-2.5 rounded-full mr-2"
                      style={{ backgroundColor: s.project_color }}
                    />
                    {s.project_name}
                  </td>
                  <td className="py-3 px-4 text-slate-300">
                    {s.task_title ? <span className="text-cyan-300 mr-1.5">[{s.task_title}]</span> : null}
                    {s.notes || "—"}
                  </td>
                  <td className="py-3 px-4">
                    <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 text-[10px] uppercase">
                      {s.mode}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right font-mono font-bold text-cyan-400">
                    {formatDuration(s.duration_seconds)}
                  </td>
                  <td className="py-3 px-4 text-right">
                    <button
                      onClick={() => handleDelete(s.id)}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-rose-500/10"
                      title="Delete session"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
