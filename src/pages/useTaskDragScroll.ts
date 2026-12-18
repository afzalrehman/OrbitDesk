import { useEffect, useRef, type DragEvent } from "react";

const edgeSize = 64;
const maxStep = 16;

export function useTaskDragScroll(
  isDragging: () => boolean,
  markDrop: (id: number | undefined, after: boolean) => void,
) {
  const frame = useRef<number>();
  const pointer = useRef<{ x: number; y: number }>();

  const stop = () => {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
    pointer.current = undefined;
  };

  useEffect(() => stop, []);

  const onDragOver = (event: DragEvent<HTMLElement>) => {
    if (!isDragging() || (event.target instanceof Element && event.target.closest(".task-pagination button"))) {
      stop();
      return;
    }
    const panel = event.currentTarget;
    const scroller = panel.closest<HTMLElement>(".desktop-content");
    if (!scroller) return;
    pointer.current = { x: event.clientX, y: event.clientY };
    if (frame.current !== undefined) return;

    const scroll = () => {
      frame.current = undefined;
      const position = pointer.current;
      if (!position || !panel.isConnected || !isDragging()) return;

      const viewport = scroller.getBoundingClientRect();
      const list = panel.getBoundingClientRect();
      const pager = panel.querySelector(".task-pagination")?.getBoundingClientRect();
      const top = Math.max(list.top, viewport.top);
      const bottom = Math.min(list.bottom, viewport.bottom, pager?.top ?? Infinity);
      const band = Math.min(edgeSize, (bottom - top) / 2);
      const { x, y } = position;
      if (band <= 0 || y < top || y > bottom || x < list.left || x > list.right) return;

      const strength = y < top + band ? -(top + band - y) / band :
        y > bottom - band ? (y - bottom + band) / band : 0;
      if (!strength) return;
      const before = scroller.scrollTop;
      scroller.scrollTop += Math.sign(strength) * Math.ceil(Math.abs(strength) * maxStep);
      if (scroller.scrollTop === before) return;

      const row = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-task-id]");
      if (row && panel.contains(row)) {
        const bounds = row.getBoundingClientRect();
        markDrop(Number(row.dataset.taskId), y > bounds.top + bounds.height / 2);
      } else {
        markDrop(undefined, false);
      }
      frame.current = requestAnimationFrame(scroll);
    };

    frame.current = requestAnimationFrame(scroll);
  };

  const onDragLeave = (event: DragEvent<HTMLElement>) => {
    if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) stop();
  };

  return { onDragOver, onDragLeave, onDrop: stop, onDragEnd: stop };
}
