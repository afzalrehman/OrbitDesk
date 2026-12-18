import { ResponsiveContainer, BarChart, Bar, CartesianGrid, XAxis, YAxis, Tooltip } from "recharts";
import { Download } from "lucide-react";
import { useMemo, useState } from "react";
import type { Project, Task } from "../types";
import { todayISO } from "../utils/time";

type Day = { date: string; completed: Task[]; scheduled: number; open: number };

const displayDate = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" });

function shiftDate(date: string, offset: number) {
  const day = new Date(date + "T12:00:00");
  day.setDate(day.getDate() + offset);
  return todayISO(day);
}

function csvCell(value: string | number | null) {
  if (value === null) return "";
  if (typeof value === "number") return String(value);
  const text = /^(?:[\t\r\n]|\s*[=+@-])/.test(value) ? "'" + value : value;
  return '"' + text.replace(/"/g, '""') + '"';
}

export default function TaskPerformance({ date, today, onDateChange, projects, tasks }: {
  date: string;
  today: string;
  onDateChange: (date: string) => void;
  projects: Project[];
  tasks: Task[];
}) {
  const [projectId, setProjectId] = useState("");
  const selectedProject = projects.find((project) => String(project.id) === projectId);

  const yesterday = shiftDate(today, -1);
  const days = useMemo(() => {
    const groups = new Map<string, Day>();
    const dayFor = (date: string) => {
      const day = groups.get(date) ?? { date, completed: [], scheduled: 0, open: 0 };
      groups.set(date, day);
      return day;
    };
    for (const task of tasks) {
      if (selectedProject && task.project_id !== selectedProject.id) continue;
      if (task.scheduled_date) {
        const day = dayFor(task.scheduled_date);
        day.scheduled++;
        if (task.status !== "done") day.open++;
      }
      if (task.status === "done" && task.completed_at) {
        const completedAt = new Date(task.completed_at);
        if (Number.isFinite(completedAt.getTime())) dayFor(todayISO(completedAt)).completed.push(task);
      }
    }
    const week = Array.from({ length: 7 }, (_, index) => dayFor(shiftDate(date, index - 6)));
    return { week, today: dayFor(today), yesterday: dayFor(yesterday) };
  }, [date, selectedProject, tasks, today, yesterday]);
  const maxCompleted = Math.max(1, ...days.week.map((day) => day.completed.length));

  const filtered = selectedProject ? tasks.filter(t=>t.project_id===selectedProject.id) : tasks;
  const total = filtered.length;
  const segments = [
    {label:"Done",color:"var(--series-done)",count:filtered.filter(t=>t.status==="done").length},
    {label:"In progress",color:"var(--series-plan)",count:filtered.filter(t=>t.status==="in_progress").length},
    {label:"To do",color:"#e5aa4c",count:filtered.filter(t=>t.status==="todo").length},
  ];
  const percent=total?Math.round(100*segments[0].count/total):0;
  const exportCsv = () => {
    const projectNames = new Map(projects.map((project) => [project.id, project.name]));
    const columns = [
      "Date", "Row type", "Project", "Task", "Work order", "Priority", "Assigned to",
      "Scheduled date", "Completed at (ISO)", "Completed tasks", "Scheduled tasks", "Open scheduled tasks",
    ];
    const rows = days.week.flatMap((day) => [
      [day.date, "Daily total", selectedProject?.name ?? "All projects", null, null, null, null, null, null,
        day.completed.length, day.scheduled, day.open],
      ...day.completed.map((task) => [
        day.date, "Completed task", projectNames.get(task.project_id) ?? "", task.title, task.work_order,
        task.priority, task.assigned_to, task.scheduled_date, task.completed_at, null, null, null,
      ]),
    ]);
    const csv = [columns, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "task-performance-" + days.week[0].date + "-to-" + date + ".csv";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <section className="work-panel task-performance" aria-labelledby="task-performance-title">
      <div className="task-performance-heading">
        <div>
          <h2 id="task-performance-title">Task performance</h2>
          <p>{displayDate.format(new Date(days.week[0].date+"T12:00:00"))} – {displayDate.format(new Date(date+"T12:00:00"))} · By completion date</p>
        </div>
        <div className="work-actions">
          <select aria-label="Filter task performance by project" value={selectedProject ? projectId : ""}
            onChange={(event) => setProjectId(event.target.value)}>
            <option value="">All projects</option>
            {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
          <button className="work-button" onClick={exportCsv} title="Export daily totals and completed task details for these seven days">
            <Download size={15} /> Export CSV
          </button>
        </div>
      </div>
      <div className="task-performance-totals">
        {([["Today", days.today], ["Yesterday", days.yesterday]] as const).map(([label, day]) => (
          <button type="button" key={label} className="task-performance-summary" aria-pressed={day.date === date}
            onClick={() => onDateChange(day.date)} title={"Show task performance through " + label.toLowerCase()}>
            <span>{label}</span><strong>{day.completed.length}</strong><small>completed</small>
          </button>
        ))}
        <div className="task-performance-summary">
          <span>Last 7 days</span><strong>{days.week.reduce((sum, day) => sum + day.completed.length, 0)}</strong><small>completed</small>
        </div>
      </div>
      <div className="insight-charts">
        <article className="trend-panel">
          <div className="insight-heading">
            <h3>Weekly activity</h3>
            <div className="series-key"><span><i/>Completed</span><span><i/>Scheduled</span></div>
          </div>
          <div className="trend-plot">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={days.week.map(d=>({date:d.date,done:d.completed.length,planned:d.scheduled}))}
                margin={{top:10,right:2,bottom:0,left:0}} barGap={3} barCategoryGap="22%">
                <CartesianGrid vertical={false} stroke="var(--line)" strokeDasharray="3 4"/>
                <XAxis dataKey="date" tickFormatter={v=>new Date(v+"T12:00:00").toLocaleDateString(undefined,{weekday:"short"})}
                  axisLine={false} tickLine={false} tickMargin={9} tick={{fill:"var(--muted)",fontSize:11}}/>
                <YAxis width={29} allowDecimals={false} domain={[0,(max:number)=>Math.max(3,max)]}
                  tickLine={false} axisLine={false} tick={{fill:"var(--muted)",fontSize:11}}/>
                <Tooltip cursor={{fill:"var(--raised)"}} labelFormatter={v=>displayDate.format(new Date(v+"T12:00:00"))}
                  contentStyle={{background:"var(--panel)",border:"1px solid var(--line)",borderRadius:10,fontSize:12}}
                  itemStyle={{color:"var(--ink)"}}/>
                <Bar dataKey="done" name="Completed" maxBarSize={23} fill="var(--series-done)" radius={[5,5,0,0]} isAnimationActive={false}/>
                <Bar dataKey="planned" name="Scheduled" maxBarSize={23} fill="var(--series-plan)" radius={[5,5,0,0]} isAnimationActive={false}/>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="trend-days">{days.week.map(d=><button key={d.date} type="button"
            title={"Show report for "+d.date} aria-pressed={d.date===date} onClick={()=>onDateChange(d.date)}>
            {new Date(d.date+"T12:00:00").getDate()}</button>)}</div>
        </article>
        <article className="status-panel">
          <div className="insight-heading"><h3>Task status</h3><small>All dates</small></div>
          <div className="status-body">
            <div className="status-ring" role="img" aria-label={percent+"% of "+total+" tasks completed"}>
              <svg viewBox="0 0 120 120">
                <circle cx="60" cy="60" r="50" fill="none" stroke="var(--raised)" strokeWidth="12"/>
                {segments.map(({label,color,count},index)=>{
                  const offset=segments.slice(0,index).reduce((s,item)=>s+item.count,0);
                  return count>0 && <circle key={label} cx="60" cy="60" r="50" fill="none" pathLength="100"
                    stroke={color} strokeWidth="12" strokeDasharray={count/total*100+" 100"} strokeDashoffset={-offset/total*100}
                    transform="rotate(-90 60 60)"><title>{label+" · "+count}</title></circle>;
                })}
              </svg>
              <div><strong>{total?percent+"%":"—"}</strong><small>{total? "complete":"No tasks"}</small></div>
            </div>
            <div className="status-key">{segments.map(s=><div key={s.label}><i style={{background:s.color}}/>{s.label}<b>{s.count}</b></div>)}
              <div className="status-total">Total tasks<b>{total}</b></div>
            </div>
          </div>
        </article>
      </div>
      <details className="insight-details">
        <summary>Daily breakdown <span>{days.week.reduce((n,d)=>n+d.open,0)} still open in this period</span></summary>
      <div className="task-performance-table">
        <table>
          <thead><tr><th scope="col">Date</th><th scope="col">Completed</th><th scope="col">Scheduled</th><th scope="col">Still open</th></tr></thead>
          <tbody>{days.week.map((day) => (
            <tr key={day.date} data-date={day.date} className={day.date === date ? "selected" : undefined}>
              <th scope="row"><time dateTime={day.date}>{displayDate.format(new Date(day.date + "T12:00:00"))}</time></th>
              <td>
                <div className="task-completed-cell">
                  <span className="task-completed-bar" aria-hidden="true"><i style={{ width: day.completed.length / maxCompleted * 100 + "%" }} /></span>
                  <strong>{day.completed.length}</strong>
                </div>
              </td>
              <td>{day.scheduled}</td><td>{day.open}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      </details>
    </section>
  );
}
