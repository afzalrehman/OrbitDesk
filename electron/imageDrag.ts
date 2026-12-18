import fs from "node:fs";
import path from "node:path";
import { app, nativeImage, type WebContents } from "electron";
import type { TaskImage } from "./taskImages";

const extensions: Record<string, string> = {
  "image/png": ".png", "image/jpeg": ".jpg", "image/gif": ".gif", "image/webp": ".webp",
};
const fallbackIcon = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==", "base64");
let directory: string | undefined;

export function stageDraggedImage(root: string, metadata: TaskImage, bytes: Buffer): string {
  const extension = extensions[metadata.mime];
  if (!extension) throw new Error("Only images can be dragged from this preview.");
  const originalExt = path.win32.extname(metadata.name).toLowerCase();
  const compatibleExt = originalExt === extension || (extension === ".jpg" && originalExt === ".jpeg");
  const base = path.win32.basename(metadata.name, path.win32.extname(metadata.name))
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 120).replace(/[. ]+$/, "");
  const stem = base && !/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(base) ? base : "Task image";
  const folder = path.join(root, metadata.id);
  fs.mkdirSync(folder, { recursive: true });
  const file = path.join(folder, stem + (compatibleExt ? originalExt : extension));
  if (!fs.existsSync(file)) fs.writeFileSync(file, bytes, { flag: "wx" });
  return file;
}

export function startImageDrag(sender: WebContents, metadata: TaskImage, bytes: Buffer): void {
  directory ??= fs.mkdtempSync(path.join(app.getPath("temp"), "daily-routine-drag-"));
  const file = stageDraggedImage(directory, metadata, bytes);
  const image = nativeImage.createFromBuffer(bytes);
  const size = image.getSize();
  const icon = image.isEmpty() ? nativeImage.createFromBuffer(fallbackIcon) :
    size.width >= size.height ? image.resize({ width: Math.min(size.width, 96) }) :
      image.resize({ height: Math.min(size.height, 96) });
  sender.startDrag({ file, icon });
}

export function cleanImageDrags(): void {
  if (!directory) return;
  try { fs.rmSync(directory, { recursive: true, force: true }); }
  catch (error) { console.warn("Could not remove temporary drag files.", error); }
  finally { directory = undefined; }
}