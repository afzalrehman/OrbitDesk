import type { Task } from "../types";

export function compareWorkOrder(a: Task, b: Task) {
  return (a.work_order ?? Number.MAX_SAFE_INTEGER) - (b.work_order ?? Number.MAX_SAFE_INTEGER);
}
