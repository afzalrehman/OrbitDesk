import { readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BrowserWindow, screen, type Rectangle, type WebContents } from "electron";
import { LocalDatabase } from "./db";

const width = 370;
const height = 350;
const gap = 12;
const minWidth = 310;
const minHeight = 245;

type SavedPin = { taskId: number; bounds: Rectangle };

function isSavedPin(pin: SavedPin | null): pin is SavedPin {
  const bounds = pin?.bounds;
  return Boolean(pin && Number.isSafeInteger(pin.taskId) && pin.taskId > 0 && bounds &&
    [bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isSafeInteger) &&
    bounds.width >= minWidth && bounds.height >= minHeight);
}

function visibleBounds(bounds: Rectangle): Rectangle {
  const area = screen.getDisplayMatching(bounds).workArea;
  const width = Math.min(bounds.width, Math.max(minWidth, area.width));
  const height = Math.min(bounds.height, Math.max(minHeight, area.height));
  return {
    width,
    height,
    x: Math.max(area.x, Math.min(bounds.x, area.x + area.width - width)),
    y: Math.max(area.y, Math.min(bounds.y, area.y + area.height - height)),
  };
}

function overlaps(a: Rectangle, b: Rectangle): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x &&
    a.y < b.y + b.height && a.y + a.height > b.y;
}

export class PinnedTaskWindows {
  private readonly windows = new Map<number, BrowserWindow>();

  private readonly statePath: string;
  private saveTimer?: ReturnType<typeof setTimeout>;
  private quitting = false;

  constructor(private readonly db: LocalDatabase, private readonly isDev: boolean, userDataPath: string) {
    this.statePath = path.join(userDataPath, "pinned-tasks.json");
  }

  async restore(anchor: BrowserWindow | null): Promise<void> {
    let pins: SavedPin[];
    try {
      const saved: unknown = JSON.parse(readFileSync(this.statePath, "utf8"));
      if (!Array.isArray(saved)) return;
      pins = saved.filter(isSavedPin);
    } catch {
      return;
    }

    await Promise.allSettled(pins
      .filter(({ taskId }) => this.db.getPinnedTask(taskId))
      .map(({ taskId, bounds }) => this.open(taskId, anchor, bounds)));
    if (!this.quitting) this.save();
  }

  private save(): void {
    clearTimeout(this.saveTimer);
    const pins = Array.from(this.windows, ([taskId, window]) => ({
      taskId,
      bounds: window.isFullScreen() ? window.getNormalBounds() : window.getBounds(),
    }));
    const temp = this.statePath + ".tmp";
    try {
      writeFileSync(temp, JSON.stringify(pins));
      renameSync(temp, this.statePath);
    } catch (error) {
      console.warn("Could not save pinned task window bounds.", error);
    }
  }

  private scheduleSave(): void {
    if (this.quitting) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.save(), 200);
  }

  prepareToQuit(): void {
    this.quitting = true;
    this.save();
  }

  private taskIdFor(sender: WebContents): number | undefined {
    for (const [taskId, window] of this.windows) {
      if (window.webContents === sender) return taskId;
    }
  }

  getTask(sender: WebContents) {
    const taskId = this.taskIdFor(sender);
    return taskId === undefined ? null : this.db.getPinnedTask(taskId);
  }

  isSender(sender: WebContents): boolean {
    return this.taskIdFor(sender) !== undefined;
  }

  private getPosition(area: Rectangle): { x: number; y: number } {
    const right = Math.max(area.x, area.x + area.width - width - gap);
    const top = area.y + Math.min(gap, Math.max(0, area.height - height));
    const occupied = Array.from(this.windows.values(), (window) => window.getNormalBounds());
    for (let y = top; y + height <= area.y + area.height; y += height + gap) {
      for (let x = right; x >= area.x; x -= width + gap) {
        if (!occupied.some((bounds) => overlaps(bounds, { x, y, width, height }))) return { x, y };
      }
    }

    // Stagger windows once the display runs out of space for full cards.
    const offset = Math.min(right - area.x, area.y + area.height - height - top);
    for (let distance = 0; distance <= offset; distance += 26) {
      const x = right - distance;
      const y = top + distance;
      if (!occupied.some((bounds) => bounds.x === x && bounds.y === y)) return { x, y };
    }
    return { x: right, y: top };
  }

  async open(taskId: number, anchor: BrowserWindow | null, savedBounds?: Rectangle): Promise<void> {
    if (!this.db.getPinnedTask(taskId)) throw new Error("This task no longer exists.");

    const existing = this.windows.get(taskId);
    if (existing) {
      if (existing.isVisible()) existing.moveTop();
      else if (!existing.webContents.isLoading()) existing.showInactive();
      return;
    }

    const display = anchor ? screen.getDisplayMatching(anchor.getBounds()) : screen.getPrimaryDisplay();
    const restoredBounds = savedBounds ? visibleBounds(savedBounds) : undefined;
    const window = new BrowserWindow({
      minWidth,
      minHeight,
      ...(restoredBounds ?? { width, height, ...this.getPosition(display.workArea) }),
      title: "Pinned task",
      frame: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      maximizable: false,
      minimizable: false,
      fullscreenable: true,
      show: false,
      backgroundColor: "#181c29",
      webPreferences: {
        preload: path.join(__dirname, "preload.js"),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    this.windows.set(taskId, window);
    this.scheduleSave();
    window.on("move", () => this.scheduleSave());
    window.on("resize", () => this.scheduleSave());
    window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    window.webContents.on("will-navigate", (event) => event.preventDefault());
    window.on("page-title-updated", (event) => event.preventDefault());
    window.once("ready-to-show", () => {
      if (window.isDestroyed()) return;
      const restoreGeometry = restoredBounds && !window.isVisible();
      window.showInactive();
      if (restoreGeometry) {
        const actual = window.getBounds();
        // Windows can round the framed bounds differently after applying display scaling.
        window.setBounds({
          x: restoredBounds.x + (restoredBounds.x - actual.x),
          y: restoredBounds.y + (restoredBounds.y - actual.y),
          width: Math.max(minWidth, restoredBounds.width + (restoredBounds.width - actual.width)),
          height: Math.max(minHeight, restoredBounds.height + (restoredBounds.height - actual.height)),
        });
      }
    });
    window.on("closed", () => {
      if (this.windows.get(taskId) !== window) return;
      this.windows.delete(taskId);
      if (!this.quitting) this.save();
    });

    try {
      if (this.isDev) await window.loadURL("http://localhost:5175/?view=pinned-task");
      else await window.loadFile(path.join(__dirname, "../dist/index.html"), { query: { view: "pinned-task" } });
    } catch (error) {
      if (window.isDestroyed()) return;
      window.destroy();
      throw error;
    }
  }

  refresh(taskId?: number): void {
    for (const [id, window] of this.windows) {
      if (taskId !== undefined && id !== taskId) continue;
      const task = this.db.getPinnedTask(id);
      if (!task) window.close();
      else window.webContents.send("pinned-task:changed", task);
    }
  }

  setImageFullscreen(sender: WebContents, enabled: boolean): boolean {
    const taskId = this.taskIdFor(sender);
    const window = taskId === undefined ? undefined : this.windows.get(taskId);
    if (!window) return false;
    window.setFullScreen(enabled);
    return window.isFullScreen();
  }

  close(sender: WebContents): void {
    const taskId = this.taskIdFor(sender);
    if (taskId !== undefined) this.windows.get(taskId)?.close();
  }

  closeAll(): void {
    for (const window of this.windows.values()) window.close();
  }
}