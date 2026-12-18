import { GripVertical } from "lucide-react";
import { useRef, useState, type ComponentProps, type DragEvent } from "react";

export type TaskDragTransfer = {
  publish?: (id: number | null) => void;
  incoming?: { read: () => number | null; drop: (id: number, ids: number[]) => void };
};

export function useTaskReorder(
  ids: number[],
  saving: boolean,
  onReorder: (ids: number[], movedId: number) => void,
  transfer?: TaskDragTransfer,
) {
  const draggedId = useRef<number | null>(null);
  const [draggedTaskId, setDraggedTaskId] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: number | undefined; after: boolean } | null>(null);
  const enabled = !saving && ids.length > 1;
  const canDrag = !saving && (ids.length > 1 || Boolean(transfer?.publish));
  const getSource = () => draggedId.current ?? transfer?.incoming?.read() ?? null;

  const clearDrag = () => {
    if (draggedId.current !== null) transfer?.publish?.(null);
    draggedId.current = null;
    setDraggedTaskId(null);
    setDropTarget(null);
  };

  const move = (id: number, target: number, after: boolean) => {
    if (!enabled || id === target) return;
    const ordered = ids.filter((taskId) => taskId !== id);
    const targetIndex = ordered.indexOf(target);
    if (ordered.length === ids.length || targetIndex < 0) return;
    ordered.splice(targetIndex + Number(after), 0, id);
    if (ordered.some((taskId, index) => taskId !== ids[index])) onReorder(ordered, id);
  };

  const lowerHalf = (event: DragEvent<HTMLElement>) => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return event.clientY > bounds.top + bounds.height / 2;
  };

  const markDrop = (id: number | undefined, after: boolean) => {
    const source = getSource();
    if (source === null || source === id || id === undefined) {
      setDropTarget(null);
    } else {
      setDropTarget((current) => current?.id === id && current.after === after ? current : { id, after });
    }
  };

  const dropZone = (id: number | undefined, insertAfter?: boolean) => ({
    "data-drop": getSource() !== null && dropTarget?.id === id && dropTarget ? (dropTarget.after ? "after" : "before") : undefined,
    onDragOver: (event: DragEvent<HTMLElement>) => {
      const source = getSource();
      if (source === null || saving || (draggedId.current !== null && (!enabled || id === undefined))) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      if (id === undefined) setDropTarget({ id, after: false });
      else markDrop(id, insertAfter ?? lowerHalf(event));
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      const source = getSource();
      if (source === null || saving) return;
      const after = insertAfter ?? lowerHalf(event);
      if (draggedId.current === null && transfer?.incoming) {
        const targetIndex = id === undefined ? ids.length : ids.indexOf(id);
        if (targetIndex < 0) return;
        event.preventDefault();
        const ordered = [...ids];
        ordered.splice(targetIndex + (id === undefined ? 0 : Number(after)), 0, source);
        transfer.incoming.drop(source, ordered);
      } else if (id !== undefined) {
        event.preventDefault();
        move(source, id, after);
      }
      clearDrag();
    },
  });

  const handle = (task: { id: number; title: string }, index: number): ComponentProps<"button"> => ({
    "aria-label": "Reorder " + task.title,
    "aria-disabled": !canDrag,
    disabled: ids.length < 2 && !transfer?.publish,
    draggable: canDrag,
    onDragStart: (event) => {
      if (!canDrag) { event.preventDefault(); return; }
      draggedId.current = task.id;
      transfer?.publish?.(task.id);
      setDraggedTaskId(task.id);
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("application/x-daily-routine-task", String(task.id));
    },
    onDragEnd: clearDrag,
    onKeyDown: (event) => {
      if (!enabled || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
      event.preventDefault();
      const down = event.key === "ArrowDown";
      const target = ids[index + (down ? 1 : -1)];
      if (target !== undefined) move(task.id, target, down);
    },
  });

  return {
    row: dropZone, handle, draggedTaskId, clearDrag, markDrop,
    isDragging: () => getSource() !== null,
    clearDropIndicator: () => setDropTarget(null),
  };
}

export function TaskReorderHandle(props: ComponentProps<"button">) {
  return <button type="button" className="work-icon task-reorder-handle"
    title="Drag to change work order, or use Up and Down arrow keys" {...props}><GripVertical size={16} aria-hidden="true" /></button>;
}
