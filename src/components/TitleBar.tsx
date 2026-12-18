import { useEffect, useState } from "react";
import { Minus, Square, Copy, X, Search, Moon, Sun } from "lucide-react";
import type { WorkSession } from "../types";
import type { Theme } from "../utils/theme";
import { formatStopwatch } from "../utils/time";

export default function TitleBar({
  activeSession,
  timerDisplaySec,
  onOpenPalette,
  theme,
  onThemeToggle,
}: {
  activeSession: WorkSession | null;
  timerDisplaySec: number;
  onOpenPalette: () => void;
  theme: Theme;
  onThemeToggle: () => void;
}) {
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    window.api.windowIsMaximized().then(setIsMaximized).catch(() => {});
    return window.api.onWindowMaximized(setIsMaximized);
  }, []);

  return (
    <div className="desktop-titlebar h-9 shrink-0 border-b border-slate-800/90 flex items-center justify-between select-none titlebar-drag">
      {/* Left: App Icon & Window Title */}
      <div className="flex items-center gap-2.5 pl-3 min-w-[210px]">
        <img src={new URL("../../build/icon.png", import.meta.url).href} className="w-6 h-6" alt="" draggable={false} />
        <span className="text-sm font-bold tracking-tight text-slate-200">
          OrbitDesk
        </span>
      </div>

      {/* Center: VS Code–style Command Palette Trigger + Live Timer Pill */}
      <div className="flex items-center gap-2 titlebar-no-drag">
        <button
          onClick={onOpenPalette}
          className="flex items-center justify-between gap-6 w-80 max-w-[38vw] h-6 px-2.5 rounded-md bg-slate-950 hover:bg-slate-800 border border-slate-700/70 text-[11px] text-slate-400 hover:text-slate-200 transition-colors"
          title="Open Command Palette (Ctrl+K)"
        >
          <span className="flex items-center gap-1.5 truncate">
            <Search className="w-3 h-3 text-slate-500 shrink-0" />
            <span className="truncate">Search projects, actions, or switch view...</span>
          </span>
          <kbd className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-slate-800/90 text-slate-400 border border-slate-700/80 shrink-0">
            Ctrl+K
          </kbd>
        </button>

        {activeSession && (
          <div className="hidden md:flex items-center gap-1.5 h-6 px-2.5 rounded-md bg-cyan-500/10 border border-cyan-500/30 text-[11px]">
            <span
              className="w-2 h-2 rounded-full animate-pulse"
              style={{ backgroundColor: activeSession.project_color || "#06b6d4" }}
            />
            <span className="text-slate-200 font-medium max-w-[110px] truncate">
              {activeSession.project_name}
            </span>
            <span className="font-mono font-bold text-cyan-300 tabular-nums">
              {formatStopwatch(timerDisplaySec)}
            </span>
          </div>
        )}
      </div>

      {/* Right: Native Windows 11 Minimize / Maximize / Close Controls */}
      <div className="flex items-center h-full titlebar-no-drag">
        <button type="button" onClick={onThemeToggle}
          className="w-11 h-full flex items-center justify-center text-slate-400 hover:text-slate-50 hover:bg-slate-800/80 transition-colors"
          title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}>
          {theme === "dark" ? <Sun size={15} /> : <Moon size={15} />}
        </button>
        <button
          onClick={() => window.api.windowMinimize()}
          className="w-11 h-full flex items-center justify-center text-slate-400 hover:text-slate-50 hover:bg-slate-800/80 transition-colors"
          title="Minimize" aria-label="Minimize window"
        >
          <Minus className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={async () => {
            const next = await window.api.windowToggleMaximize();
            setIsMaximized(next);
          }}
          className="w-11 h-full flex items-center justify-center text-slate-400 hover:text-slate-50 hover:bg-slate-800/80 transition-colors"
          title={isMaximized ? "Restore Down" : "Maximize"} aria-label={isMaximized ? "Restore window" : "Maximize window"}
        >
          {isMaximized ? <Copy className="w-3 h-3" /> : <Square className="w-3 h-3" />}
        </button>
        <button
          onClick={() => window.api.windowClose()}
          className="w-11 h-full flex items-center justify-center text-slate-400 hover:text-white hover:bg-rose-600 transition-colors"
          title="Minimize to System Tray" aria-label="Minimize to System Tray"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
