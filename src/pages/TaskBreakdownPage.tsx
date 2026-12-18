import { useMemo, useState } from "react";
import { ArrowUpRight, BarChart3, FolderKanban } from "lucide-react";
import type { Project, Task } from "../types";
import TaskPersonOptions from "../components/TaskPersonOptions";
import { allPeople, assigneeLabel, formatShare, personKey, personOptions, priorities, requesterLabel, type PersonField, type TaskFilters } from "../utils/taskPeople";

export interface BreakdownScope extends TaskFilters {
  projectId?: number;
}

interface PersonRow {
  project: Project;
  person: string;
  name: string;
  total: number;
  done: number;
  byPriority: Record<Task["priority"], number>;
}

export default function TaskBreakdownPage({ projects, tasks, initialScope, onViewTasks }: {
  projects: Project[];
  tasks: Task[];
  initialScope: BreakdownScope;
  onViewTasks: (projectId: number, filters: TaskFilters) => void;
}) {
  const [projectId, setProjectId] = useState<number | undefined>(initialScope.projectId);
  const [requester, setRequester] = useState(initialScope.requester ?? allPeople);
  const [assignee, setAssignee] = useState(initialScope.assignee ?? allPeople);
  const [group, setGroup] = useState<PersonField>(initialScope.assignee ? "assigned_to" : "requested_by");
  const [priority, setPriority] = useState<TaskFilters["priority"]>(initialScope.priority ?? "");
  const projectTasks = useMemo(() => tasks.filter((task) => !projectId || task.project_id === projectId), [tasks, projectId]);
  const requesters = useMemo(() => personOptions(projectTasks, "requested_by"), [projectTasks]);
  const assignees = useMemo(() => personOptions(projectTasks, "assigned_to"), [projectTasks]);
  const hasFilters = Boolean(projectId || requester || assignee || priority);

  const report = useMemo(() => {
    const projectsById = new Map(projects.map((project) => [project.id, project]));
    const projectTotals = new Map<number, number>();
    const groups = new Map<number, Map<string, PersonRow>>();
    let matching = 0;
    let done = 0;
    let high = 0;
    for (const task of projectTasks) {
      const project = projectsById.get(task.project_id);
      if (!project) continue;
      projectTotals.set(project.id, (projectTotals.get(project.id) ?? 0) + 1);
      if ((requester && personKey(task.requested_by) !== requester) ||
        (assignee && personKey(task.assigned_to) !== assignee) ||
        (priority && task.priority !== priority)) continue;
      const key = personKey(task[group]);

      let people = groups.get(project.id);
      if (!people) {
        people = new Map();
        groups.set(project.id, people);
      }
      let row = people.get(key);
      if (!row) {
        row = {
          project, person: key, name: task[group] || (group === "assigned_to" ? assigneeLabel : requesterLabel),
          total: 0, done: 0, byPriority: { high: 0, medium: 0, low: 0 },
        };
        people.set(key, row);
      }
      row.total++;
      row.byPriority[task.priority]++;
      matching++;
      if (task.status === "done") {
        row.done++;
        done++;
      }
      if (task.priority === "high") high++;
    }
    const rows = projects.flatMap((project) => Array.from(groups.get(project.id)?.values() ?? [])
      .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)));
    const totals = new Map<string, { key: string; name: string; total: number; done: number }>();
    const mix = {high:0, medium:0, low:0};
    for (const row of rows) {
      const person = totals.get(row.person) ?? { key: row.person, name: row.name, total: 0, done: 0 };
      person.done += row.done;
      person.total += row.total;
      totals.set(row.person, person);
      for (const {value:level} of priorities) mix[level] += row.byPriority[level];
    }
    const people = Array.from(totals.values()).sort((a,b) => b.total - a.total || a.name.localeCompare(b.name));
    return { rows, projectTotals, matching, done, high, people, mix };
  }, [projects, projectTasks, requester, assignee, priority, group]);

  return (
    <section className="work-view breakdown-view">
      <header className="work-heading">
        <div>
          <h1>Task breakdown</h1>
          <p>Compare workload, completion and priority across projects.</p>
        </div>
        <div className="work-actions breakdown-group" role="group" aria-label="Group task breakdown">
          <button className="work-button quiet" aria-pressed={group === "requested_by"} onClick={() => setGroup("requested_by")}>By requester</button>
          <button className="work-button quiet" aria-pressed={group === "assigned_to"} onClick={() => setGroup("assigned_to")}>By assignee</button>
        </div>
      </header>
      <div className="breakdown-stats" aria-label="Filtered task totals">
        <div className="work-panel breakdown-stat"><span>Matching tasks</span><strong>{report.matching}</strong><small>{report.people.length} {group === "assigned_to" ? "assignee groups" : "requester groups"}</small></div>
        <div className="work-panel breakdown-stat"><span>Pending</span><strong>{report.matching - report.done}</strong><small>To do and in progress</small></div>
        <div className="work-panel breakdown-stat"><span>Completed</span><strong>{formatShare(report.done, report.matching)}</strong><small>{report.done} of {report.matching} matching tasks</small></div>
        <div className="work-panel breakdown-stat"><span>High priority</span><strong>{formatShare(report.high, report.matching)}</strong><small>{report.high} of {report.matching} matching tasks</small></div>
      </div>
      <div className="work-panel breakdown-body">
        <div className="work-toolbar breakdown-filters">
          <label>Project
            <select aria-label="Filter breakdown by project" value={projectId ?? ""} onChange={(event) => {
              setProjectId(event.target.value ? Number(event.target.value) : undefined);
              setRequester(allPeople);
              setAssignee(allPeople);
            }}>
              <option value="">All projects</option>
              {projects.map((project) => <option value={project.id} key={project.id}>{project.name}</option>)}
            </select>
          </label>
          <label>Requested by
            <select aria-label="Filter breakdown by requester" value={requester} onChange={(event) => setRequester(event.target.value)}>
              <TaskPersonOptions field="requested_by" options={requesters} selected={requester} />
            </select>
          </label>
          <label>Assigned to
            <select aria-label="Filter breakdown by assignee" value={assignee} onChange={(event) => setAssignee(event.target.value)}>
              <TaskPersonOptions field="assigned_to" options={assignees} selected={assignee} />
            </select>
          </label>
          <label>Priority
            <select aria-label="Filter breakdown by priority" value={priority} onChange={(event) => setPriority(event.target.value as TaskFilters["priority"])}>
              <option value="">All priorities</option>
              {priorities.map(({ value, label }) => <option value={value} key={value}>{label}</option>)}
            </select>
          </label>
          {hasFilters && <button className="work-button quiet" onClick={() => {
            setProjectId(undefined);
            setRequester(allPeople);
            setAssignee(allPeople);
            setPriority("");
          }}>Clear filters</button>}
        </div>
        {report.matching > 0 && <div className="distribution">
          <div>
            <h2>Tasks by {group === "assigned_to" ? "assignee" : "requester"}<small><i/>Done<i/>Pending</small></h2>
            <div className="people-chart">
              {report.people.map(person => <button key={person.key} type="button"
                title={person.name + " · " + person.done + " done · " + (person.total-person.done) + " pending · Click to filter"}
                onClick={() => (group === "assigned_to" ? setAssignee : setRequester)(person.key)}>
                <span>{person.name}</span>
                <div><i style={{width:100*person.done/report.people[0].total+"%"}}/><i style={{width:100*(person.total-person.done)/report.people[0].total+"%"}}/></div>
                <b>{person.done} / {person.total}</b>
              </button>)}
            </div>
          </div>
          <div><h2>Priority mix</h2>
            {priorities.map(({value:level}) => <button key={level} className={"mix-line "+level} title={"Filter by " + level + " priority"} onClick={() => setPriority(level)}>
              <span>{level}</span><div><i style={{width:100*report.mix[level]/report.matching+"%"}}/></div><b>{report.mix[level]} · {formatShare(report.mix[level],report.matching)}</b>
            </button>)}
          </div>
        </div>}
        <div className="report-caption">Project share uses all project tasks. Priority and completion use filtered tasks.</div>
        <table className="work-table breakdown-table">
          <thead><tr><th scope="col">Project</th><th scope="col">{group === "assigned_to" ? "Assigned to" : "Requested by"}</th><th scope="col" title="Matching tasks divided by all tasks in this project">Share of project</th><th scope="col">Priority mix</th><th scope="col" title="To do and in-progress tasks">Pending</th><th scope="col" title="Completed tasks divided by matching tasks in this row">Completed</th></tr></thead>
          <tbody>
            {report.rows.map((row) => {
              const total = report.projectTotals.get(row.project.id) ?? 0;
              const share = total ? row.total / total : 0;
              const pending = row.total - row.done;
              const filters = {
                requester: group === "requested_by" ? row.person : requester,
                assignee: group === "assigned_to" ? row.person : assignee,
                priority,
              };
              return (
                <tr key={row.project.id + ":" + row.person}>
                  <td><span className="breakdown-project"><i style={{ backgroundColor: row.project.color }} />{row.project.name}</span></td>
                  <td>
                    <button className="breakdown-link" title={"View matching tasks in " + row.project.name}
                      onClick={() => onViewTasks(row.project.id, filters)}>
                      <span>{row.name}</span><ArrowUpRight size={14} />
                    </button>
                  </td>
                  <td className="breakdown-share">
                    <strong>{formatShare(row.total, total)}</strong>
                    <small>{row.total} of {total} tasks</small>
                    <div className="breakdown-share-track" aria-hidden="true"><i style={{ width: share * 100 + "%" }} /></div>
                  </td>
                  <td>
                    <div className="priority-mix">
                      {priorities.filter(({ value }) => row.byPriority[value] > 0).map(({ value, label }) => (
                        <span className={"breakdown-priority " + value} key={value} title={row.byPriority[value] + " of " + row.total + " matching tasks"}>
                          {label} <b>{formatShare(row.byPriority[value], row.total)}</b>
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="breakdown-pending">
                    {pending ? <button className="breakdown-count-link" title={"View pending tasks for " + row.name}
                      onClick={() => onViewTasks(row.project.id, { ...filters, status: "pending" })}>{pending}</button> : <strong>0</strong>}
                  </td>
                  <td className="breakdown-completed">
                    <strong>{formatShare(row.done, row.total)}</strong>
                    {row.done ? <button className="breakdown-count-link breakdown-done-count" title={"View completed tasks for " + row.name}
                      onClick={() => onViewTasks(row.project.id, { ...filters, status: "done" })}>{row.done} of {row.total} done</button>
                      : <small>0 of {row.total} done</small>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!report.rows.length && <div className="work-empty">
          {hasFilters ? <BarChart3 size={23} /> : <FolderKanban size={23} />}
          <p>{hasFilters ? "No tasks match these filters." : "Add a task in Projects to see its breakdown here."}</p>
        </div>}
      </div>
    </section>
  );
}
