import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

export default function WorkspaceDialog({ title, children, onClose, className = "", initialFocus }: {
  title: string;
  className?: string;
  initialFocus?: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    element?.querySelector<HTMLElement>(initialFocus ?? "[autofocus], input:not([disabled]):not([type=hidden])")?.focus();
    return () => element?.close();
  }, [initialFocus]);
  return (
    <dialog ref={dialog} className={"work-dialog " + className} aria-label={title} onCancel={(event) => { event.preventDefault(); event.stopPropagation(); onClose(); }}>
      <header>
        <h2>{title}</h2>
        <button type="button" className="work-icon" title="Close dialog" aria-label="Close dialog" onClick={onClose}><X size={17} /></button>
      </header>
      {children}
    </dialog>
  );
}
