import type { Task } from "../types";

export const allPeople = "";
export const noPerson = "none";
export const requesterLabel = "Not specified";
export const assigneeLabel = "Unassigned";
export const selfAssignee = "Me";

export type PersonField = "requested_by" | "assigned_to";
export type PersonOption = { key: string; name: string };

export type TaskFilters = {
  requester?: string;
  assignee?: string;
  priority?: Task["priority"] | "";
  status?: Task["status"] | "pending" | "";
};

export const priorities: { value: Task["priority"]; label: string }[] = [
  { value: "high", label: "High" },
  { value: "medium", label: "Medium" },
  { value: "low", label: "Low" },
];

export function personKey(name: string): string {
  const normalized = name.normalize("NFC").trim().replace(/\s+/g, " ");
  return normalized ? "name:" + normalized.toLowerCase() : noPerson;
}

export function personOptions(tasks: Task[], field: PersonField): PersonOption[] {
  const names = new Map<string, string>();
  for (const task of tasks) {
    const key = personKey(task[field]);
    if (key !== noPerson && !names.has(key)) names.set(key, task[field]);
  }
  return Array.from(names, ([key, name]) => ({ key, name }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

const percentFormatter = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });

export function formatShare(count: number, total: number): string {
  return total > 0 ? percentFormatter.format(count / total) : "—";
}
