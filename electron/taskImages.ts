import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spreadsheetMime, isSpreadsheet, workbookLimit } from "./spreadsheets";

export interface TaskImage {
  id: string;
  name: string;
  mime: string;
}

export interface TaskImageChanges {
  add: { name: string; bytes: ArrayBuffer }[];
  remove: string[];
}

const maxImages = 8;
const imageLimit = 10 * 1024 * 1024;
const logLimit = 5 * 1024 * 1024;
const videoLimit = 100 * 1024 * 1024;
const batchLimit = 120 * 1024 * 1024;
export const imageId = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

export function identifyAttachment(bytes: Buffer, name: string): string {
  const sheet = spreadsheetMime(name);
  if (sheet) {
    const ext = path.extname(name).toLowerCase();
    const ole = bytes.subarray(0,8).toString("hex") === "d0cf11e0a1b11ae1";
    if (ext === ".csv") {
      if (!bytes.includes(0) || ["fffe","feff"].includes(bytes.subarray(0,2).toString("hex"))) return sheet;
    } else if (ext === ".xls" ? ole : (bytes.subarray(0,4).toString("hex") === "504b0304" &&
        bytes.includes("[Content_Types].xml") && bytes.includes(ext === ".xlsb" ? "xl/workbook.bin" : "xl/workbook.xml")) ||
        (ole && bytes.includes(Buffer.from("EncryptedPackage","utf16le")))) return sheet;
    throw new Error("This spreadsheet does not match its file extension.");
  }
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return "image/png";
  if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return "image/jpeg";
  if (["GIF87a", "GIF89a"].includes(bytes.toString("ascii", 0, 6))) return "image/gif";
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return "image/webp";
  const extension = path.extname(name).toLowerCase();
  if (extension === ".mp4" && bytes.toString("ascii", 4, 8) === "ftyp") return "video/mp4";
  if (extension === ".webm" && bytes.subarray(0, 4).equals(Buffer.from([26, 69, 223, 163]))) return "video/webm";
  if ([".log", ".txt", ".json"].includes(extension)) {
    const isWideText = (bytes[0] === 255 && bytes[1] === 254) || (bytes[0] === 254 && bytes[1] === 255);
    if (isWideText || !bytes.includes(0)) return "text/plain";
    throw new Error("The log file must contain text.");
  }
  throw new Error("Choose a PNG, JPEG, GIF, or WebP image, MP4/WebM video, Excel workbook, CSV, or LOG/TXT/JSON file.");
}

export function attachmentLimit(mime: string): number {
  if (["video/mp4", "video/webm"].includes(mime)) return videoLimit;
  if (isSpreadsheet(mime)) return workbookLimit;
  if (mime === "text/plain") return logLimit;
  if (["image/png", "image/jpeg", "image/gif", "image/webp"].includes(mime)) return imageLimit;
  throw new Error("Unsupported attachment type.");
}

export class TaskImageStore {
  private readonly directory: string;

  constructor(userDataDir: string) {
    this.directory = path.join(userDataDir, "task-images");
  }

  filePath(id: string): string {
    if (!imageId.test(id)) throw new Error("Invalid task image.");
    return path.join(this.directory, id + ".image");
  }

  stage(current: TaskImage[], changes: TaskImageChanges) {
    if (!Array.isArray(changes.add) || !Array.isArray(changes.remove) || changes.add.length > maxImages) {
      throw new Error("Invalid task attachment changes.");
    }
    const removed = current.filter((image) => changes.remove.includes(image.id));
    const kept = current.filter((image) => !changes.remove.includes(image.id));
    if (kept.length + changes.add.length > maxImages) throw new Error("A task can hold up to 8 attachments.");
    let total = 0;
    const files = changes.add.map(({ name, bytes }) => {
      if (typeof name !== "string" || !(bytes instanceof ArrayBuffer) || !bytes.byteLength || bytes.byteLength > videoLimit) {
        throw new Error("Attach a non-empty file within the size limit.");
      }
      total += bytes.byteLength;
      if (total > batchLimit) throw new Error("Save attachments in batches of up to 120 MB.");
      const data = Buffer.from(bytes);
      const displayName = path.win32.basename(name).trim().slice(0, 180) || "Attachment";
      const mime = identifyAttachment(data, displayName);
      const limit = attachmentLimit(mime);
      if (data.length > limit) throw new Error(displayName + " exceeds " + limit / (1024 * 1024) + " MB.");
      return { data, image: { id: randomUUID(), name: displayName, mime } };
    });
    const added = files.map(({ image }) => image);
    if (files.length) {
      fs.mkdirSync(this.directory, { recursive: true });
      const written: TaskImage[] = [];
      try {
        for (const { image, data } of files) {
          const file = this.filePath(image.id);
          const handle = fs.openSync(file, "wx");
          written.push(image);
          try {
            fs.writeFileSync(handle, data);
          } finally {
            fs.closeSync(handle);
          }
        }
      } catch (error) {
        this.discard(written);
        throw error;
      }
    }
    return { images: [...kept, ...added], removed, added };
  }

  read(image: TaskImage): ArrayBuffer {
    const file = this.filePath(image.id);
    if (fs.statSync(file).size > attachmentLimit(image.mime)) throw new Error("This attachment is too large to open.");
    return new Uint8Array(fs.readFileSync(file)).buffer;
  }

  discard(images: Pick<TaskImage, "id">[]): void {
    for (const { id } of images) {
      try {
        fs.rmSync(this.filePath(id), { force: true });
      } catch (error) {
        console.warn("Could not remove a task image.", error);
      }
    }
  }

  cleanOrphans(knownIds: Set<string>): void {
    if (!fs.existsSync(this.directory)) return;
    try {
      for (const entry of fs.readdirSync(this.directory, { withFileTypes: true })) {
        const id = entry.name.slice(0, -6);
        if (!entry.isFile() || !entry.name.endsWith(".image") || !imageId.test(id) || knownIds.has(id)) continue;
        const age = Date.now() - fs.statSync(this.filePath(id)).mtimeMs;
        if (age > 24 * 60 * 60 * 1000) this.discard([{ id }]);
      }
    } catch (error) {
      console.warn("Could not check unused task images.", error);
    }
  }
}
