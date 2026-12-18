import { useEffect, useMemo, useRef, useState } from "react";
import {
  Search,
  LayoutDashboard,
  BarChart3,
  CalendarDays,
  FolderKanban,
  Clock,
  Terminal,
  Settings,
  Play,
  Square,
  Rocket,
  Mail,
} from "lucide-react";
import type { Project, WorkSession } from "../types";

export interface PaletteAction {
  id: string;
  label: string;
  group: string;
  hint?: string;
  icon: React.ElementType;
  run: () => void;
}

export default function CommandPalette({
  open,
  onClose,
  projects,
  activeSession,
  onNavigate,
  onStartFocus,
  onStopFocus,
  onLaunchWorkMode,
  onSendReport,
}: {
  open: boolean;
  onClose: () => void;
  projects: Project[];
  activeSession: WorkSession | null;
  onNavigate: (tab: "dashboard" | "projects" | "breakdown" | "calendar" | "timeline" | "devhub" | "settings") => void;
  onStartFocus: (projectId: number) => void;
  onStopFocus: () => void;
  onLaunchWorkMode: (project: Project) => void;
  onSendReport: () => void;
}) {
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const actions = useMemo<PaletteAction[]>(() => {
    const list: PaletteAction[] = [
      {
        id: "nav-dashboard",
        label: "Go to Dashboard",
        group: "Navigation",
        icon: LayoutDashboard,
        run: () => onNavigate("dashboard"),
      },
      {
        id: "nav-projects",
        label: "Go to Projects & Tasks",
        group: "Navigation",
        icon: FolderKanban,
        run: () => onNavigate("projects"),
      },
      {
        id: "nav-breakdown",
        label: "Go to Task breakdown",
        group: "Navigation",
        icon: BarChart3,
        run: () => onNavigate("breakdown"),
      },
      {
        id: "nav-calendar",
        label: "Go to Calendar",
        group: "Navigation",
        icon: CalendarDays,
        run: () => onNavigate("calendar"),
      },
      {
        id: "nav-timeline",
        label: "Go to Daily Timeline",
        group: "Navigation",
        icon: Clock,
        run: () => onNavigate("timeline"),
      },
      {
        id: "nav-devhub",
        label: "Open Dev Command Center (Standup / Git / Vault / Toolkit)",
        group: "Navigation",
        icon: Terminal,
        run: () => onNavigate("devhub"),
      },
      {
        id: "nav-settings",
        label: "Go to Email & Settings",
        group: "Navigation",
        icon: Settings,
        run: () => onNavigate("settings"),
      },
    ];

    if (activeSession) {
      list.push({
        id: "act-stop",
        label: `Stop Active Focus (${activeSession.project_name})`,
        group: "Focus Control",
        hint: "Ctrl+Shift+S",
        icon: Square,
        run: () => onStopFocus(),
      });
    }

    for (const p of projects) {
      list.push({
        id: `focus-${p.id}`,
        label: `Start Focus: ${p.name}`,
        group: "Focus Control",
        icon: Play,
        run: () => onStartFocus(p.id),
      });
      if (p.repo_path || p.workspace_urls) {
        list.push({
          id: `workmode-${p.id}`,
          label: `Launch Work Mode: ${p.name}`,
          group: "Work Mode",
          hint: "VS Code + URLs + Focus",
          icon: Rocket,
          run: () => onLaunchWorkMode(p),
        });
      }
    }

    list.push({
      id: "act-email",
      label: "Send Today's End-of-Day Email Report Now",
      group: "Reports",
      icon: Mail,
      run: () => onSendReport(),
    });

    return list;
  }, [projects, activeSession, onNavigate, onStartFocus, onStopFocus, onLaunchWorkMode, onSendReport]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return actions;
    return actions.filter(
      (a) => a.label.toLowerCase().includes(q) || a.group.toLowerCase().includes(q)
    );
  }, [actions, query]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIdx(0);
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [open]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIdx((i) => (filtered.length ? (i + 1) % filtered.length : 0));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIdx((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
    } else if (e.key === "Enter" && filtered[selectedIdx]) {
      e.preventDefault();
      filtered[selectedIdx].run();
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-start justify-center pt-16 px-4"
      onMouseDown={onClose}
    >
      <div
        className="w-full max-w-xl bg-slate-900 border border-slate-700/90 rounded-xl shadow-2xl shadow-black/70 overflow-hidden"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-2.5 px-3.5 py-2.5 border-b border-slate-800">
          <Search className="w-4 h-4 text-cyan-400 shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Type a command, project name, or view..."
            className="flex-1 bg-transparent text-xs text-slate-50 placeholder-slate-500 focus:outline-none"
          />
          <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
            ESC
          </kbd>
        </div>

        <div className="max-h-80 overflow-y-auto py-1.5">
          {filtered.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-slate-500">
              No matching commands found.
            </div>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon;
              const active = idx === selectedIdx;
              return (
                <button
                  key={item.id}
                  onMouseEnter={() => setSelectedIdx(idx)}
                  onClick={() => {
                    item.run();
                    onClose();
                  }}
                  className={`w-full flex items-center justify-between gap-3 px-3.5 py-2 text-left text-xs transition-colors ${
                    active ? "bg-cyan-500/20 text-slate-50" : "text-slate-300 hover:bg-slate-800/60"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Icon className={`w-3.5 h-3.5 shrink-0 ${active ? "text-cyan-300" : "text-slate-400"}`} />
                    <span className="truncate font-medium">{item.label}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {item.hint && (
                      <span className="text-[10px] font-mono text-cyan-300/80">{item.hint}</span>
                    )}
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-400">
                      {item.group}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
