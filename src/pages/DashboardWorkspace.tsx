import { lazy, Suspense, useState } from "react";
import { LayoutDashboard, ListTodo } from "lucide-react";
import type { Project, Task } from "../types";
import { useLocalToday } from "../utils/time";
import MyTasks, { type DashboardTaskMove, type DashboardTaskUpdate } from "./MyTasks";
const TaskPerformance = lazy(() => import("./TaskPerformance"));
import "../task-performance.css";

const DailyOverview = lazy(() => import("./DashboardPage"));

export default function DashboardWorkspace({ projects, tasks, refreshTick, onOpenTask, onUpdateTask, onReorder, onMoveTask }: {
  projects: Project[];
  tasks: Task[];
  refreshTick: number;
  onOpenTask: (projectId: number, taskId: number) => void;
  onUpdateTask: DashboardTaskUpdate;
  onReorder: (ids: number[]) => Promise<void>;
  onMoveTask: DashboardTaskMove;
}) {
  const [view, setView] = useState<"overview" | "tasks">("overview");
  const today = useLocalToday();
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const overviewDate = selectedDate ?? today;
  const selectDate = (date: string) => setSelectedDate(date === today ? null : date);

  return (
    <div className="dashboard-workspace">
      <nav className="work-tabs dashboard-tabs" aria-label="Dashboard views">
        <button aria-pressed={view === "overview"} className={view === "overview" ? "selected" : ""}
          onClick={() => setView("overview")}><LayoutDashboard size={15} /> Overview</button>
        <button aria-pressed={view === "tasks"} className={view === "tasks" ? "selected" : ""}
          onClick={() => setView("tasks")}><ListTodo size={17} /> My Tasks</button>
      </nav>
      {view === "overview" ? (
        <Suspense fallback={<div className="p-5 text-sm text-slate-400">Loading dashboard...</div>}>
          <DailyOverview refreshTick={refreshTick} date={overviewDate} onDateChange={selectDate}>
            <TaskPerformance date={overviewDate} today={today} onDateChange={selectDate} projects={projects} tasks={tasks} />
          </DailyOverview>
        </Suspense>
      ) : <MyTasks projects={projects} tasks={tasks} onOpenTask={onOpenTask} onUpdateTask={onUpdateTask} onReorder={onReorder} onMoveTask={onMoveTask} />}
    </div>
  );
}
