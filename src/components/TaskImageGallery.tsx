import { useEffect, useLayoutEffect, useRef, useState, type ChangeEvent, type DragEvent, type PointerEvent, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import { spreadsheetMime, isSpreadsheet } from "../../electron/spreadsheets";
import { FileSpreadsheet, ChevronLeft, ChevronRight, Copy, Download, FileText, Film, Image as ImageIcon, Maximize, Minimize, Paperclip, Trash2, ZoomIn, ZoomOut } from "lucide-react";
import type { TaskImage } from "../types";
import WorkbookEditor from "./WorkbookEditor";
import WorkspaceDialog from "./WorkspaceDialog";

export type GalleryImage = TaskImage | { id: string; name: string; file: File };

type ImageView = { zoom: number; left: number; top: number };

function readImageView(key: string): ImageView | undefined {
  try {
    const view = JSON.parse(localStorage.getItem(key) ?? "null") as ImageView | null;
    if (view && Number.isFinite(view.zoom) && view.zoom > 0 && view.zoom <= 5 &&
      Number.isFinite(view.left) && view.left >= 0 && Number.isFinite(view.top) && view.top >= 0) return view;
  } catch {
    // The gallery can still remember views while the window is open.
  }
}

export function attachmentMime(file: File): string {
  if (spreadsheetMime(file.name)) return spreadsheetMime(file.name);
  if (/\.mp4$/i.test(file.name)) return "video/mp4";
  if (/\.webm$/i.test(file.name)) return "video/webm";
  if (/\.(log|txt|json)$/i.test(file.name)) return "text/plain";
  if (/^image\/(png|jpeg|gif|webp)$/i.test(file.type)) return file.type;
  const extension = /\.(png|jpe?g|gif|webp)$/i.exec(file.name)?.[1].toLowerCase();
  return extension ? "image/" + (extension === "jpg" ? "jpeg" : extension) : "";
}

function mimeOf(image: GalleryImage) {
  return "file" in image ? attachmentMime(image.file) : image.mime;
}

export default function TaskImageGallery({ taskId, images, busy = false, onFile, onAdd, onRemove, allowFullscreen = false }: {
  taskId?: number;
  images: GalleryImage[];
  busy?: boolean;
  allowFullscreen?: boolean;
  onFile?:(id:string,file:File)=>void;
  onAdd?: (files: File[]) => void;
  onRemove?: (id: string) => void;
}) {
  const [hasExcel,setHasExcel]=useState<boolean>();
  const [excelMessage,setExcelMessage]=useState("");
  const [opening,setOpening]=useState(false);
  const nativeBook=(item:GalleryImage)=>taskId!==undefined&&!("file" in item)&&/\.xls[xmb]?$/i.test(item.name);
  useEffect(()=>{if(images.some(nativeBook))void window.api.excelInstalled().then(setHasExcel).catch(()=>setHasExcel(false))},[images,taskId]);
  const openAttachment=async(index:number)=>{
    const item=images[index];
    if(taskId===undefined||!nativeBook(item)||hasExcel===false){show(index);return}
    if(opening)return;
    setOpening(true);
    try{
      const opened=await window.api.openExcel(taskId,item.id);
      if(!opened){setHasExcel(false);show(index);return}
      setExcelMessage("Excel opened. Save with Ctrl+S to update this task. Save As makes a separate copy. If Excel is read-only, close it and choose Edit here.");
    }catch(e){setExcelMessage(String(e))}
    finally{setOpening(false)}
  };
  const guard=useRef<()=>boolean>(()=>true);
  const lastImageKey = allowFullscreen && taskId !== undefined ? `pinned-task-last-image:${taskId}` : undefined;
  const [viewing, setViewing] = useState<string | null>(() => {
    if (!lastImageKey) return null;
    try {
      const lastImage = localStorage.getItem(lastImageKey);
      return images.find((image) => image.id === lastImage && mimeOf(image).startsWith("image/"))?.id ?? null;
    } catch {
      return null;
    }
  });
  const [zoom, setZoom] = useState<number | null>(null);
  const liveZoom = useRef<number | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const changingFullscreen = useRef(false);
  const activeFullscreen = useRef(false);
  const compactViews = useRef(new Map<string, ImageView>());
  const fullscreenViews = useRef(new Map<string, ImageView>());
  const compactSize = useRef<{ width: number; height: number } | null>(null);
  const focusStageAfterNavigation = useRef(false);
  const previewStage = useRef<HTMLDivElement>(null);
  const pan = useRef<{ pointerId: number; x: number; y: number; left: number; top: number } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [copyFeedback, setCopyFeedback] = useState<{ text: string; error?: boolean }>();
  const previewImage = useRef<HTMLImageElement>(null);
  const selected = images.findIndex((image) => image.id === viewing);
  const image = images[selected];
  const imageSelected = image && mimeOf(image).startsWith("image/");
  const canDrag = imageSelected && taskId !== undefined && !("file" in image);
  const viewKey = allowFullscreen && canDrag
    ? `pinned-image-view:${taskId}:${image.id}:${fullscreen ? "fullscreen" : "preview"}`
    : undefined;

  useEffect(() => {
    if (!viewing) return;
    return window.api.onTaskImageDragError((text) => setCopyFeedback({ text, error: true }));
  }, [viewing]);

  const updateZoom = (value: number | null) => {
    liveZoom.current = value;
    setZoom(value);
  };

  const saveView = () => {
    const scale = liveZoom.current;
    const stage = previewStage.current;
    if (!viewing || !stage || scale === null || !previewImage.current?.style.width) return;
    const views = fullscreen ? fullscreenViews.current : compactViews.current;
    const previous = views.get(viewing);
    const view = { zoom: scale, left: stage.scrollLeft, top: stage.scrollTop };
    if (previous?.zoom === scale && previous.left === view.left && previous.top === view.top) return;
    views.set(viewing, view);
    if (viewKey) {
      try { localStorage.setItem(viewKey, JSON.stringify(view)); } catch { /* Keep the in-memory view. */ }
    }
  };

  const show = (index: number) => {
    const next = images[index];
    if (changingFullscreen.current || next.id === viewing || !guard.current()) return;
    saveView();
    focusStageAfterNavigation.current = document.activeElement === previewStage.current;
    pan.current = null;
    updateZoom(null);
    setCopyFeedback(undefined);
    setViewing(next.id);
    if (lastImageKey && mimeOf(next).startsWith("image/")) {
      try { localStorage.setItem(lastImageKey, next.id); } catch { /* Preview stays available. */ }
    }
  };
  useEffect(() => {
    const stage = previewStage.current;
    if (!stage || !imageSelected) return;
    const handleWheel = (event: WheelEvent) => {
      const picture = previewImage.current;
      if (!picture?.naturalWidth || event.shiftKey || event.deltaY === 0) return;
      event.preventDefault();
      const before = picture.getBoundingClientRect();
      const current = before.width / picture.naturalWidth;
      const fit = Math.min(1, stage.clientWidth / picture.naturalWidth, stage.clientHeight / picture.naturalHeight);
      const minimum = Math.min(fit, 0.1);
      const step = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaMode === 2 ? event.deltaY * 100 : event.deltaY;
      const next = Math.min(5, Math.max(minimum, current * Math.exp(-Math.max(-160, Math.min(step, 160)) / 500)));
      const x = Math.min(1, Math.max(0, (event.clientX - before.left) / before.width));
      const y = Math.min(1, Math.max(0, (event.clientY - before.top) / before.height));
      picture.style.width = picture.naturalWidth * next + "px";
      picture.style.height = picture.naturalHeight * next + "px";
      picture.style.maxWidth = "none";
      picture.style.maxHeight = "none";
      const after = picture.getBoundingClientRect();
      stage.scrollLeft += after.left + after.width * x - event.clientX;
      stage.scrollTop += after.top + after.height * y - event.clientY;
      updateZoom(next);
      saveView();
    };
    stage.addEventListener("wheel", handleWheel, { passive: false });
    return () => stage.removeEventListener("wheel", handleWheel);
  }, [image?.id, imageSelected, fullscreen, viewKey]);

  const fitImage = () => {
    const picture = previewImage.current;
    if (picture) {
      for (const property of ["width", "height", "max-width", "max-height"]) picture.style.removeProperty(property);
    }
    previewStage.current?.scrollTo(0, 0);
    updateZoom(null);
  };

  useLayoutEffect(() => {
    const stage = previewStage.current;
    if (!viewing || !stage) return;
    if (focusStageAfterNavigation.current) {
      focusStageAfterNavigation.current = false;
      stage.focus({ preventScroll: true });
    }
    const views = fullscreen ? fullscreenViews.current : compactViews.current;
    const saved = views.get(viewing) ?? (viewKey ? readImageView(viewKey) : undefined);
    if (saved) views.set(viewing, saved);
    const expectedSize = fullscreen ? null : compactSize.current;
    if (!saved) {
      if (!fullscreen) compactSize.current = null;
      return;
    }

    let restored = false;
    let waitingForResize = Boolean(expectedSize);
    const restore = () => {
      if (restored) return;
      const picture = previewImage.current;
      if (!picture?.naturalWidth) return;
      restored = true;
      if (picture.style.width) return;
      picture.style.width = picture.naturalWidth * saved.zoom + "px";
      picture.style.height = picture.naturalHeight * saved.zoom + "px";
      picture.style.maxWidth = "none";
      picture.style.maxHeight = "none";
      stage.scrollTo(saved.left, saved.top);
      updateZoom(saved.zoom);
    };
    const ready = () => {
      if (waitingForResize && (window.innerWidth !== expectedSize?.width || window.innerHeight !== expectedSize.height)) return;
      waitingForResize = false;
      if (!fullscreen) compactSize.current = null;
      restore();
    };
    // Navigation can reload the picture, and exiting native fullscreen can resize the stage.
    ready();
    stage.addEventListener("load", ready, true);
    window.addEventListener("resize", ready);
    const fallback = expectedSize ? window.setTimeout(() => {
      waitingForResize = false;
      ready();
    }, 250) : undefined;
    return () => {
      stage.removeEventListener("load", ready, true);
      window.removeEventListener("resize", ready);
      window.clearTimeout(fallback);
    };
  }, [fullscreen, viewing, viewKey]);

  const changeFullscreen = async (enabled: boolean) => {
    if (changingFullscreen.current) return;
    changingFullscreen.current = true;
    saveView();
    if (enabled) compactSize.current = { width: window.innerWidth, height: window.innerHeight };
    try {
      const active = await window.api.setPinnedImageFullscreen(enabled);
      if (active !== enabled) throw new Error("Could not change fullscreen mode.");
      activeFullscreen.current = active;
      fitImage();
      setFullscreen(active);
    } catch (error) {
      if (enabled) compactSize.current = null;
      setCopyFeedback({ text: error instanceof Error ? error.message : String(error), error: true });
    } finally {
      changingFullscreen.current = false;
    }
  };

  useEffect(() => () => {
    if (activeFullscreen.current) void window.api.setPinnedImageFullscreen(false).catch(() => {});
  }, []);

  useEffect(() => {
    if (fullscreen && !image) void changeFullscreen(false);
  }, [image, fullscreen]);

  const closePreview = () => {
    if(!fullscreen&&!guard.current())return;
    if (changingFullscreen.current) return;
    if (fullscreen) void changeFullscreen(false);
    else {
      saveView();
      updateZoom(null);
      setViewing(null);
    }
  };

  const toggleActualSize = () => {
    const picture = previewImage.current;
    const stage = previewStage.current;
    if (!picture?.naturalWidth || !stage) return;
    if (zoom === null) {
      picture.style.width = picture.naturalWidth + "px";
      picture.style.height = picture.naturalHeight + "px";
      picture.style.maxWidth = "none";
      picture.style.maxHeight = "none";
      updateZoom(1);
      saveView();
    } else {
      const views = fullscreen ? fullscreenViews.current : compactViews.current;
      if (viewing) views.delete(viewing);
      if (viewKey) {
        try { localStorage.removeItem(viewKey); } catch { /* The current preview can still reset. */ }
      }
      fitImage();
    }
  };

  const copyImage = async () => {
    const source = previewImage.current;
    if (!source?.naturalWidth) {
      setCopyFeedback({ text: "Wait for the image to load.", error: true });
      return;
    }
    try {
      const canvas = document.createElement("canvas");
      canvas.width = source.naturalWidth;
      canvas.height = source.naturalHeight;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("The image could not be copied.");
      context.drawImage(source, 0, 0);
      const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (!png || !await window.api.copyTaskImage(await png.arrayBuffer())) throw new Error("The image could not be copied.");
      setCopyFeedback({ text: "Copied to clipboard" });
    } catch (failure) {
      setCopyFeedback({ text: failure instanceof Error ? failure.message : "The image could not be copied.", error: true });
    }
  };

  const startPan = (event: PointerEvent<HTMLDivElement>) => {
    const stage = event.currentTarget;
    if (event.pointerType !== "mouse" || event.button !== 0 || event.shiftKey ||
      event.target !== previewImage.current ||
      (stage.scrollWidth <= stage.clientWidth && stage.scrollHeight <= stage.clientHeight)) return;

    event.preventDefault();
    pan.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, left: stage.scrollLeft, top: stage.scrollTop };
    stage.setPointerCapture(event.pointerId);
    stage.dataset.panning = "true";
  };

  const movePan = (event: PointerEvent<HTMLDivElement>) => {
    const start = pan.current;
    if (!start || start.pointerId !== event.pointerId) return;
    event.currentTarget.scrollTo(start.left + start.x - event.clientX, start.top + start.y - event.clientY);
  };

  const stopPan = (event: PointerEvent<HTMLDivElement>) => {
    if (pan.current?.pointerId !== event.pointerId) return;
    pan.current = null;
    delete event.currentTarget.dataset.panning;
  };

  const dragImage = (event: DragEvent<HTMLImageElement>) => {
    if (!image || !canDrag || taskId === undefined) return;
    event.preventDefault();
    if (pan.current) return;
    window.api.dragTaskImage(taskId, image.id);
    void copyImage();
  };

  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    if (event.target.files?.length) onAdd?.(Array.from(event.target.files));
    event.target.value = "";
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setDragOver(false);
    if (!busy) onAdd?.(Array.from(event.dataTransfer.files));
  };

  return (
    <section className="task-gallery" aria-label="Task attachment gallery" data-gallery-focus tabIndex={-1}>
      <header className="task-gallery-heading">
        <h3><Paperclip size={16} /> Attachments <span>{onAdd ? images.length + " / 8" : images.length}</span></h3>
        {onAdd && <label className="work-button gallery-picker">
          <Paperclip size={15} /> Attach files
          <input type="file" multiple accept=".png,.jpg,.jpeg,.gif,.webp,.mp4,.webm,.log,.txt,.json,.xlsx,.xls,.xlsm,.xlsb,.csv"
            aria-label="Attach files" disabled={busy || images.length >= 8} onChange={pick} />
        </label>}
      </header>
      <div className={"task-gallery-drop" + (dragOver ? " dragging" : "")}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes("Files")) return;
          if (!onAdd) { event.preventDefault(); event.dataTransfer.dropEffect = "none"; return; }
          event.preventDefault();
          event.dataTransfer.dropEffect = busy ? "none" : "copy";
          if (!busy) setDragOver(true);
        }}
        onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragOver(false); }}
        onDrop={drop}>
        {images.length ? <ul className="task-gallery-grid">
          {images.map((item, index) => <li key={item.id}>
            <button className="task-image-tile" type="button" disabled={opening&&nativeBook(item)} onClick={() => void openAttachment(index)} title={(hasExcel&&nativeBook(item)?"Open in Microsoft Excel · ":"Preview ") + item.name}>
              <div className="task-image-thumbnail">
                {mimeOf(item).startsWith("image/") ? <GalleryPicture image={item} taskId={taskId} fallback={<ImageIcon size={20} />} />
                  : mimeOf(item).startsWith("video/") ? <Film size={22} /> : isSpreadsheet(mimeOf(item)) ? <FileSpreadsheet size={28} className="sheet-icon" /> : <FileText size={22} />}
                <ZoomIn size={16} className="task-image-zoom" />
              </div>
              <span>{item.name}</span>
              {hasExcel&&nativeBook(item)&&<span style={{color:"var(--accent)",fontWeight:600}}>Open in Excel</span>}
            </button>
            {hasExcel&&nativeBook(item)&&<button type="button" className="excel-inline" onClick={()=>show(index)} title="Use the in-app viewer instead of Microsoft Excel">{/\.xlsx$/i.test(item.name)?"Edit here":"Preview"}</button>}
            {onRemove && <button type="button" className="work-icon danger task-image-remove" title={"Remove " + item.name}
              aria-label={"Remove " + item.name} disabled={busy} onClick={() => onRemove(item.id)}><Trash2 size={14} /></button>}
          </li>)}
        </ul> : <p>Drop Excel files, images, recordings or logs here. Paste a screenshot with <kbd>Ctrl+V</kbd>.</p>}
      </div>
      {excelMessage&&<p role="status" className="work-muted">{excelMessage}</p>}
      {onAdd && <p className="work-muted">Excel & CSV up to 25 MB · Images up to 10 MB · MP4/WebM up to 100 MB · LOG/TXT/JSON up to 5 MB</p>}
      {image && createPortal(
        <WorkspaceDialog className={"task-image-preview" + (fullscreen ? " fullscreen" : "")} title={image.name}
          initialFocus=".task-image-stage" onClose={closePreview}>
          <div className="task-image-preview-body" onKeyDown={(event) => {
            if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==="s"&&previewStage.current?.querySelector(".workbook")){
              event.preventDefault();
              previewStage.current.querySelector<HTMLButtonElement>(".workbook .primary")?.click();
              return;
            }
            if (imageSelected && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c") {
              event.preventDefault();
              void copyImage();
            }
            if (event.key === "ArrowLeft" && selected > 0) {
              event.preventDefault();
              show(selected - 1);
            }
            if (event.key === "ArrowRight" && selected + 1 < images.length) {
              event.preventDefault();
              show(selected + 1);
            }
          }}>
            <div key={image.id} ref={previewStage} className={"task-image-stage" + (imageSelected ? " zoomable" : "") + (zoom !== null ? " actual" : "")}
              title={imageSelected ? "Scroll to zoom · Drag a zoomed image to pan · Shift + drag to export" : undefined} tabIndex={0}
              onPointerDown={startPan} onPointerMove={movePan} onPointerUp={stopPan}
              onPointerCancel={stopPan} onLostPointerCapture={stopPan}
              onScroll={() => { if (!changingFullscreen.current) saveView(); }}
              onDoubleClick={(event) => {
                if (!allowFullscreen || !imageSelected) return;
                const picture = previewImage.current;
                if (!picture) return;
                // Pointer capture can make the stage the click target when the image is zoomed.
                const bounds = picture.getBoundingClientRect();
                if (event.clientX < bounds.left || event.clientX > bounds.right ||
                    event.clientY < bounds.top || event.clientY > bounds.bottom) return;
                void changeFullscreen(!fullscreen);
              }}>
              {/[.]xlsx$/i.test(image.name)?<WorkbookEditor image={image} taskId={taskId} guard={guard} onFile={onFile}/>:<GalleryPicture key={image.id} image={image} taskId={taskId} pictureRef={previewImage}
                onDragStart={canDrag ? dragImage : undefined}
                dragTitle={(allowFullscreen ? "Double-click to toggle fullscreen · " : "") +
                  (zoom !== null ? "Drag to pan · Shift + drag to attach in another app" : "Drag to another app to attach this image")}
                fallback={<p>Image preview unavailable.</p>} loading={<p>Loading image...</p>} />}
            </div>
            <div className="task-image-controls">
              <button type="button" className="work-icon" aria-label="Previous attachment" title="Previous attachment" disabled={selected === 0}
                onClick={() => show(selected - 1)}><ChevronLeft size={20} /></button>
              <span>{selected + 1} / {images.length}</span>
              <button type="button" className="work-icon" aria-label="Next attachment" title="Next attachment" disabled={selected + 1 === images.length}
                onClick={() => show(selected + 1)}><ChevronRight size={20} /></button>
              {imageSelected && <button type="button" className="work-button ml-auto" title="Copy image (Ctrl+C)" onClick={() => void copyImage()}>
                <Copy size={15} /> Copy image
              </button>}
              {imageSelected && <button type="button" className="work-button" title={zoom === null ? "Actual size · Scroll to zoom" : "Fit image to preview"} onClick={toggleActualSize}>
                {zoom !== null ? <ZoomOut size={15} /> : <ZoomIn size={15} />}{zoom !== null ? "Fit image" : "Actual size"}
              </button>}
              {allowFullscreen && (imageSelected || /[.]xlsx$/i.test(image.name) || fullscreen) && <button type="button" className="work-button"
                title={fullscreen ? "Exit fullscreen (Esc)" : imageSelected ? "View image fullscreen" : "View workbook fullscreen"} onClick={() => void changeFullscreen(!fullscreen)}>
                {fullscreen ? <Minimize size={15} /> : <Maximize size={15} />}{fullscreen ? "Exit fullscreen" : "Fullscreen"}
              </button>}
              {zoom !== null && <span className="task-image-zoom-level" aria-label={"Zoom " + Math.round(zoom * 100) + "%"}>{Math.round(zoom * 100)}%</span>}
            </div>
            {copyFeedback && <p className="task-image-copy-feedback" role={copyFeedback.error ? "alert" : "status"}>{copyFeedback.text}</p>}
          </div>
        </WorkspaceDialog>, document.body)}
    </section>
  );
}

function GalleryPicture({ image, taskId, fallback, loading = fallback, pictureRef, onDragStart, dragTitle }: {
  image: GalleryImage;
  taskId?: number;
  fallback: ReactNode;
  loading?: ReactNode;
  pictureRef?: Ref<HTMLImageElement>;
  dragTitle?: string;
  onDragStart?: (event: DragEvent<HTMLImageElement>) => void;
}) {
  const [src, setSrc] = useState("");
  const [failed, setFailed] = useState(false);
  const [content, setContent] = useState("");
  const mime = mimeOf(image);
  const file = "file" in image ? image.file : undefined;
  const imageId = image.id;

  useEffect(() => {
    let disposed = false;
    let url = "";
    const load = async () => {
      const raw = file ?? new Blob([await window.api.readTaskImage(taskId!, imageId)]);
      const blob = raw.slice(0, raw.size, mime);
      if (mime === "text/plain" || mime === "text/csv") {
        const sample = new Uint8Array(await blob.slice(0, 256 * 1024).arrayBuffer());
        const charset = sample[0] === 255 && sample[1] === 254 ? "utf-16le" : sample[0] === 254 && sample[1] === 255 ? "utf-16be" : "utf-8";
        if (!disposed) setContent(new TextDecoder(charset).decode(sample) + (blob.size > sample.length ? "\n\n[Preview limited to the first 256 KB. Save the file to read all of it.]" : ""));
      }
      if (!disposed) {
        url = URL.createObjectURL(blob);
        setSrc(url);
      }
    };
    void load().catch(() => { if (!disposed) setFailed(true); });
    return () => { disposed = true; if (url) URL.revokeObjectURL(url); };
  }, [file, imageId, taskId, mime]);

  if (!src) return failed ? fallback : loading;
  if (mime.startsWith("image/")) return failed ? fallback : <img ref={pictureRef} src={src} alt={image.name} draggable={Boolean(onDragStart)} onDragStart={onDragStart}
    title={dragTitle} onError={() => setFailed(true)} />;
  return (
    <div className="task-media-content">
      {isSpreadsheet(mime) && mime !== "text/csv" ? <div className="sheet-info">
        <FileSpreadsheet size={48} className="sheet-icon" />
        <strong>{image.name}</strong>
        <p>Excel workbook · Save a copy to open in Excel.</p>
      </div> : mime.startsWith("video/") ? failed ? <p>Playback is unavailable for this codec. Save the file to open it in your video player.</p>
        : <video src={src} controls preload="metadata" onError={() => setFailed(true)} aria-label={image.name} /> : <pre>{content}</pre>}
      <a className="work-button" href={src} download={image.name}><Download size={15} /> Save file</a>
    </div>
  );
}
