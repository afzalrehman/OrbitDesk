const assert = require("node:assert/strict");
const { execFile, spawn } = require("node:child_process");
const { promisify } = require("node:util");
const { once } = require("node:events");
const { readdir, copyFile, link, mkdtemp, mkdir, readFile, rm, writeFile } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

async function until(check, description) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const result = await check();
    if (result) return result;
    await delay(150);
  }
  throw new Error("Timed out waiting for " + description);
}

async function assertNativePin(pid) {
  const script = [
    "Add-Type -TypeDefinition @'",
    "using System;",
    "using System.Runtime.InteropServices;",
    "public static class WindowProbe {",
    "  public delegate bool WindowCallback(IntPtr hWnd, IntPtr lParam);",
    "  [DllImport(\"user32.dll\")] public static extern bool EnumWindows(WindowCallback callback, IntPtr filter);",
    "  [DllImport(\"user32.dll\")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);",
    "  [DllImport(\"user32.dll\", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, System.Text.StringBuilder buffer, int maximum);",
    "  [DllImport(\"user32.dll\")] public static extern int GetWindowLong(IntPtr hWnd, int index);",
    "  [DllImport(\"user32.dll\")] public static extern bool IsWindowVisible(IntPtr hWnd);",
    "  public static bool IsPinned(uint processId) {",
    "    bool pinned = false;",
    "    EnumWindows((IntPtr window, IntPtr ignored) => {",
    "      uint pid; GetWindowThreadProcessId(window, out pid);",
    "      if (pid != processId) return true;",
    "      var title = new System.Text.StringBuilder(256);",
    "      GetWindowText(window, title, title.Capacity);",
    "      if (title.ToString() != \"Pinned task\") return true;",
    "      pinned = IsWindowVisible(window) && (GetWindowLong(window, -20) & 8) != 0;",
    "      return false;",
    "    }, IntPtr.Zero);",
    "    return pinned;",
    "  }",
    "}",
    "'@",
    "if (-not [WindowProbe]::IsPinned(" + pid + ")) { exit 1 }",
  ].join("\n");
  await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], { windowsHide: true });
}

async function attachDebugger(url, pageErrors) {
  const socket = new WebSocket(url);
  await once(socket, "open");
  let sequence = 0;
  const handlers = new Map();
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    if (message.method === "Runtime.exceptionThrown") {
      pageErrors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
    }
    if (message.id) {
      handlers.get(message.id)?.(message);
      handlers.delete(message.id);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const expiry = setTimeout(() => {
      handlers.delete(id);
      reject(new Error("No reply to " + method));
    }, 12000);
    handlers.set(id, (message) => {
      clearTimeout(expiry);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    });
    socket.send(JSON.stringify({ id, method, params }));
  });
  await send("Runtime.enable");
  const evaluate = async (expression) => {
    const reply = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    return reply.result.value;
  };
  return { socket, send, evaluate };
}

async function assertUpcomingTasks({ evaluate, send, click, fill }) {
  const dates = await evaluate("(" + (async () => {
    const offsetDate = (offset) => {
      const date = new Date();
      date.setDate(date.getDate() + offset);
      return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
    };
    const dates = { overdue: offsetDate(-1), today: offsetDate(0), tomorrow: offsetDate(1), first: offsetDate(3), other: offsetDate(6), far: offsetDate(90), blank: offsetDate(120) };
    const project = await window.api.createProject({ name: "Upcoming schedule test" });
    const fixtures = [
      ["Upcoming source today", dates.today, 1], ["Upcoming source tomorrow", dates.tomorrow, 1],
      ["Upcoming source overdue", dates.overdue, 1], ["Upcoming source far", dates.today, 2],
      ["Upcoming first row", dates.first, 1], ["Upcoming last row", dates.first, 2],
      ["Upcoming other date", dates.other, 7],
      ["Upcoming Today anchor", dates.today, 8], ["Upcoming Tomorrow anchor", dates.tomorrow, 8],
    ];
    for (const [title, scheduled_date, work_order] of fixtures) {
      await window.api.createTask({ project_id: project.id, title, scheduled_date, work_order, assigned_to: "Me" });
    }
    return dates;
  }) + ")()");
  const reloadMyTasks = async () => {
    const previous = await evaluate("performance.timeOrigin");
    await send("Page.reload");
    await until(() => evaluate("performance.timeOrigin !== " + previous + " && Boolean(document.querySelector('.dashboard-tabs'))").catch(() => false), "dashboard reload for Upcoming");
    await click(".dashboard-tabs button", "My Tasks");
  };
  const group = (date) => ".my-task-list[data-upcoming-date=\"" + date + "\"]";
  const titles = (date) => evaluate("Array.from(document.querySelectorAll(" + JSON.stringify(group(date) + " .my-task-open span:first-child") + ")).map(item => item.textContent)");
  const stored = (title) => evaluate("window.api.listTasks().then(tasks => { const task = tasks.find(item => item.title === " + JSON.stringify(title) + "); return [task.scheduled_date, task.work_order]; })");
  const drag = ({ source, panel, date, destination, target, after }) => evaluate("(" + (({ source, panel, date, destination, target, after }) => {
    const from = Array.from(document.querySelectorAll(panel + " .task-reorder-handle"))
      .find(button => button.getAttribute("aria-label") === "Reorder " + source);
    const section = document.querySelector(destination ?? '.my-task-list[data-upcoming-date="' + date + '"]');
    const to = target
      ? Array.from(section.querySelectorAll(".task-reorder-handle")).find(button => button.getAttribute("aria-label") === "Reorder " + target)?.closest("li")
      : section.querySelector(".my-task-empty") ?? section.querySelector(".my-task-list-heading");
    if (!from || !to) return false;
    const bounds = to.getBoundingClientRect();
    const input = { bubbles: true, cancelable: true, dataTransfer: new DataTransfer(), clientY: after ? bounds.bottom - 2 : bounds.top + 2 };
    from.dispatchEvent(new DragEvent("dragstart", input));
    const accepted = !to.dispatchEvent(new DragEvent("dragover", input));
    to.dispatchEvent(new DragEvent("drop", input));
    from.dispatchEvent(new DragEvent("dragend", input));
    return accepted;
  }) + ")(" + JSON.stringify({ source, panel, date, destination, target, after }) + ")");
  const waitForOrder = async (date, expected) => {
    await until(async () => (await titles(date)).join("|") === expected.join("|") &&
      await evaluate("!document.querySelector('.my-tasks-toggle input').disabled"), "Upcoming date order saves");
  };

  await reloadMyTasks();
  await waitForOrder(dates.first, ["Upcoming first row", "Upcoming last row"]);
  assert.ok(await drag({ source: "Upcoming source today", panel: ".my-task-list.today", date: dates.first, target: "Upcoming last row" }));
  await waitForOrder(dates.first, ["Upcoming first row", "Upcoming source today", "Upcoming last row"]);
  assert.deepEqual(await stored("Upcoming source today"), [dates.first, 2]);
  assert.ok(await drag({ source: "Upcoming source tomorrow", panel: ".my-task-list.tomorrow", date: dates.first, target: "Upcoming source today", after: true }));
  await waitForOrder(dates.first, ["Upcoming first row", "Upcoming source today", "Upcoming source tomorrow", "Upcoming last row"]);
  assert.deepEqual(await stored("Upcoming source tomorrow"), [dates.first, 3]);
  assert.ok(await drag({ source: "Upcoming source overdue", panel: ".my-task-list.overdue", date: dates.first }));
  await waitForOrder(dates.first, ["Upcoming first row", "Upcoming source today", "Upcoming source tomorrow", "Upcoming last row", "Upcoming source overdue"]);
  assert.deepEqual(await stored("Upcoming source overdue"), [dates.first, 5]);
  assert.deepEqual(await stored("Upcoming other date"), [dates.other, 7]);

  assert.ok(await drag({ source: "Upcoming source overdue", panel: group(dates.first), date: dates.first, target: "Upcoming first row" }));
  await waitForOrder(dates.first, ["Upcoming source overdue", "Upcoming first row", "Upcoming source today", "Upcoming source tomorrow", "Upcoming last row"]);
  assert.deepEqual(await stored("Upcoming source overdue"), [dates.first, 1]);

  await fill('.my-tasks-upcoming-heading input[type="date"]', dates.far);
  assert.ok(await evaluate("Boolean(document.querySelector(" + JSON.stringify(group(dates.far) + " .my-task-empty") + "))"));
  assert.ok(await drag({ source: "Upcoming source far", panel: ".my-task-list.today", date: dates.far }));
  await waitForOrder(dates.far, ["Upcoming source far"]);
  assert.deepEqual(await stored("Upcoming source far"), [dates.far, 1]);
  await reloadMyTasks();
  await waitForOrder(dates.far, ["Upcoming source far"]);

  assert.ok(await drag({ source: "Upcoming source today", panel: group(dates.first), date: dates.other, target: "Upcoming other date", after: true }));
  await waitForOrder(dates.other, ["Upcoming other date", "Upcoming source today"]);
  assert.deepEqual(await stored("Upcoming source today"), [dates.other, 2]);
  assert.ok(!(await titles(dates.first)).includes("Upcoming source today"));

  assert.ok(await drag({ source: "Upcoming source today", panel: group(dates.other), date: dates.first, target: "Upcoming source tomorrow" }));
  await waitForOrder(dates.first, ["Upcoming source overdue", "Upcoming first row", "Upcoming source today", "Upcoming source tomorrow", "Upcoming last row"]);
  assert.deepEqual(await stored("Upcoming source today"), [dates.first, 3]);
  assert.ok(!(await titles(dates.other)).includes("Upcoming source today"));

  await fill('.my-tasks-upcoming-heading input[type="date"]', dates.blank);
  assert.ok(await drag({ source: "Upcoming source far", panel: group(dates.far), date: dates.blank }));
  await waitForOrder(dates.blank, ["Upcoming source far"]);
  assert.deepEqual(await stored("Upcoming source far"), [dates.blank, 1]);
  await reloadMyTasks();
  await waitForOrder(dates.blank, ["Upcoming source far"]);

  const list = (kind) => ".my-task-list." + kind;
  const listed = (kind) => evaluate("Array.from(document.querySelectorAll(" + JSON.stringify(list(kind) + " .my-task-open span:first-child") + ")).map(item => item.textContent)");
  for (const [kind, source, target, after] of [
    ["today", "Upcoming first row", "Upcoming Today anchor", false],
    ["tomorrow", "Upcoming last row", "Upcoming Tomorrow anchor", true],
  ]) {
    const before = await listed(kind);
    const index = before.indexOf(target) + Number(after);
    assert.ok(before.includes(target));
    assert.ok(await drag({ source, panel: group(dates.first), destination: list(kind), target, after }));
    await until(async () => (await listed(kind))[index] === source && !(await titles(dates.first)).includes(source) &&
      await evaluate("!document.querySelector('.my-tasks-toggle input').disabled"), "Upcoming drops into " + kind);
    assert.deepEqual(await stored(source), [dates[kind], index + 1]);
  }
  assert.deepEqual(await stored("Upcoming other date"), [dates.other, 1]);

  await evaluate("(" + (async (today) => {
    for (const task of await window.api.listTasks()) {
      if (task.scheduled_date === today) await window.api.updateTask(task.id, { status: "done" });
    }
  }) + ")(" + JSON.stringify(dates.today) + ")");
  await reloadMyTasks();
  await waitForOrder(dates.blank, ["Upcoming source far"]);
  assert.deepEqual(await listed("today"), []);
  assert.ok(await drag({ source: "Upcoming source far", panel: group(dates.blank), destination: list("today") }));
  await until(async () => (await listed("today"))[0] === "Upcoming source far", "single Upcoming task drops into empty Today");
  assert.deepEqual(await stored("Upcoming source far"), [dates.today, 1]);
  await reloadMyTasks();
  await until(async () => (await listed("today"))[0] === "Upcoming source far", "rescheduled task persists after reload");
}

async function assertCalendarDrag({ evaluate, send, click, fill }) {
  const fixtures = await evaluate("(" + (async () => {
    const project = await window.api.createProject({ name: "Calendar move project" });
    const other = await window.api.createProject({ name: "Calendar other project" });
    const iso = date => [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
    const day = new Date();
    const today = iso(day);
    day.setDate(day.getDate() + 1);
    const tomorrow = iso(day);
    const nextMonth = iso(new Date(day.getFullYear(), day.getMonth() + 1, 12));
    const moved = await window.api.createTask({ project_id: project.id, title: "Calendar drag task", scheduled_date: today, assigned_to: "Me" });
    const existing = await window.api.createTask({ project_id: other.id, title: "Calendar destination peer", scheduled_date: tomorrow, work_order: 7 });
    return { today, tomorrow, nextMonth, project: project.id, moved: moved.id, existing: existing.id };
  }) + ")()");
  const previous = await evaluate("performance.timeOrigin");
  await send("Page.reload");
  await until(() => evaluate("performance.timeOrigin !== " + previous + " && Boolean(document.querySelector('.desktop-sidebar nav button'))").catch(() => false), "calendar fixtures load after reload");
  await click(".desktop-sidebar nav button", "Calendar");
  await fill('select[aria-label="Filter calendar by project"]', String(fixtures.project));
  await click(".calendar-toolbar button", "Today");
  const cell = (date) => '.calendar-day[data-date="' + date + '"]';
  const beginDrag = () => evaluate("(" + (() => {
    const source = document.querySelector('.calendar-task-drag[aria-label="Reschedule Calendar drag task"]');
    const input = { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() };
    window.calendarDrag = { source, input };
    return source.dispatchEvent(new DragEvent("dragstart", input));
  }) + ")()");
  const hoverNextMonth = () => evaluate("document.querySelector('.calendar-toolbar button[aria-label=\"Next month\"]').dispatchEvent(new DragEvent('dragover', window.calendarDrag.input))");
  const drop = (date) => evaluate("(" + (selector => {
    const { source, input } = window.calendarDrag;
    if (!source.isConnected) throw new Error("Browsing the next month removed the dragged task.");
    const day = document.querySelector(selector);
    const accepted = !day.dispatchEvent(new DragEvent("dragover", input));
    day.dispatchEvent(new DragEvent("drop", input));
    source.dispatchEvent(new DragEvent("dragend", input));
    return accepted;
  }) + ")(" + JSON.stringify(cell(date)) + ")");
  const selected = (date) => evaluate("document.querySelector(" + JSON.stringify(cell(date)) + ")?.getAttribute('aria-pressed') === 'true'");
  const stored = (id) => evaluate("window.api.listTasks().then(tasks => { const task = tasks.find(task => task.id === " + id + "); return [task.scheduled_date, task.work_order]; })");
  const dragReady = () => evaluate("Boolean(document.querySelector('.calendar-task-drag[aria-label=\"Reschedule Calendar drag task\"]:not(:disabled)'))");

  await until(dragReady, "calendar agenda task loads");
  assert.ok(await beginDrag());
  if (!await evaluate("Boolean(document.querySelector(" + JSON.stringify(cell(fixtures.tomorrow)) + "))")) {
    await hoverNextMonth();
    await until(() => evaluate("Boolean(document.querySelector(" + JSON.stringify(cell(fixtures.tomorrow)) + "))"), "show tomorrow in the next month");
  }
  assert.ok(await drop(fixtures.tomorrow));
  await until(async () => await selected(fixtures.tomorrow) && await dragReady(), "drop selects the destination date");
  assert.deepEqual(await stored(fixtures.moved), [fixtures.tomorrow, 2]);
  assert.deepEqual(await stored(fixtures.existing), [fixtures.tomorrow, 1]);
  await click(".desktop-sidebar nav button", "Dashboard");
  await click(".dashboard-tabs button", "My Tasks");
  await until(() => evaluate("Array.from(document.querySelectorAll('.my-task-list.tomorrow .my-task-open')).some(button => button.textContent.includes('Calendar drag task') && button.querySelector('.task-order-badge')?.textContent === '#2')"), "Calendar move and order update My Tasks Tomorrow");

  await click(".desktop-sidebar nav button", "Calendar");
  await until(dragReady, "moved task stays in the calendar agenda");
  assert.ok(await beginDrag());
  await hoverNextMonth();
  await until(() => evaluate("Boolean(document.querySelector(" + JSON.stringify(cell(fixtures.nextMonth)) + "))"), "hover opens the next month during the drag");
  assert.deepEqual(await stored(fixtures.moved), [fixtures.tomorrow, 2]);
  assert.ok(await drop(fixtures.nextMonth));
  await until(async () => await selected(fixtures.nextMonth) && await dragReady(), "drop onto an empty date in another month");
  assert.deepEqual(await stored(fixtures.moved), [fixtures.nextMonth, 1]);
  await click(".desktop-sidebar nav button", "Dashboard");
  await click(".dashboard-tabs button", "My Tasks");
  const dateGroup = '.my-task-list[data-upcoming-date="' + fixtures.nextMonth + '"] .my-task-open';
  await until(() => evaluate("Array.from(document.querySelectorAll(" + JSON.stringify(dateGroup) + ")).some(button => button.textContent.includes('Calendar drag task') && button.querySelector('.task-order-badge')?.textContent === '#1')"), "Calendar move updates the future date in My Tasks");
}

async function run() {
  const profile = await mkdtemp(path.join(os.tmpdir(), "daily-routine-ui-"));
  const root = path.join(profile, "test project");
  const localPrograms = path.join(profile, "test-local-appdata", "Programs");
  const cursor = path.join(localPrograms, "cursor", "Cursor.exe");
  await mkdir(path.dirname(cursor), { recursive: true });
  await link(process.execPath, cursor).catch(() => copyFile(process.execPath, cursor));
  const projectName = "Two-service smoke test";
  const packaged = process.argv.slice(2).find((argument) => !argument.startsWith("--"));
  const electron = packaged ? path.resolve(packaged) : require("electron");
  let browserLog = "";
  const startBrowser = () => {
    browserLog = "";
    const child = spawn(electron, [...(packaged ? [] : ["."]), "--user-data-dir=" + profile,
      "--remote-debugging-port=0", "--disable-gpu"], { windowsHide: true, stdio: ["ignore", "ignore", "pipe"],
      env: { ...process.env, LOCALAPPDATA: process.argv.includes("--team-only") ? process.env.LOCALAPPDATA : path.dirname(localPrograms) } });
    child.stderr.on("data", (data) => { browserLog += data; });
    return child;
  };
  const debuggingPort = () => until(async () => {
    const portFile = await readFile(path.join(profile, "DevToolsActivePort"), "utf8").catch(() => "");
    return portFile.split(/\r?\n/)[0] || /ws:\/\/127\.0\.0\.1:(\d+)/.exec(browserLog)?.[1];
  }, "Electron debugging endpoint");
  const listTargets = async (port) => {
    const response = await fetch("http://127.0.0.1:" + port + "/json/list");
    return response.json();
  };
  const rendererPage = (port) => until(async () =>
    (await listTargets(port)).find((target) => target.type === "page" && target.url.startsWith("file:") && !target.url.includes("view=pinned-task")),
    "production renderer without Vite");
  let browser = startBrowser();
  let socket;
  const pinSockets = [];
  let evaluate;
  let projectId;
  try {
    let port = await debuggingPort();
    const page = await rendererPage(port);
    const pageErrors = [];
    const desktop = await attachDebugger(page.webSocketDebuggerUrl, pageErrors);
    socket = desktop.socket;
    evaluate = desktop.evaluate;
    const { send } = desktop;
    const click = async (selector, text) => {
      const found = await evaluate("(" + ((selector, text) => {
        const candidates = Array.from(document.querySelectorAll(selector));
        const button = text ? candidates.find((item) => item.textContent.trim() === text) : candidates[0];
        if (!button || button.matches(":disabled")) return false;
        button.click();
        return true;
      }) + ")(" + JSON.stringify(selector) + "," + JSON.stringify(text ?? "") + ")");
      assert.ok(found, "click " + selector + " " + (text ?? ""));
    };
    const fill = async (selector, value) => {
      assert.ok(await evaluate("(" + ((selector, value) => {
        const field = document.querySelector(selector);
        if (!field) return false;
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value").set.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
        field.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      }) + ")(" + JSON.stringify(selector) + "," + JSON.stringify(value) + ")"), "fill " + selector);
    };
    const heading = (text) => until(() => evaluate("document.querySelector('main h1')?.textContent === " + JSON.stringify(text)), text);
    const screenshot = async (name) => {
      if (!process.env.DAILY_ROUTINE_SCREENSHOTS) return;
      const result = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      await writeFile(path.join(process.env.DAILY_ROUTINE_SCREENSHOTS, name + ".png"), Buffer.from(result.data, "base64"));
    };

    await until(() => evaluate("Boolean(window.api && document.querySelector('.desktop-sidebar nav button'))"), "desktop shell");
    assert.doesNotMatch(await evaluate("document.querySelector('.desktop-sidebar').innerText+' '+document.querySelector('.desktop-status').innerText"),/offline db|sqlite|100% local/i);
    await until(() => evaluate("document.querySelector('.desktop-titlebar img')?.naturalWidth > 0 && document.title.includes('OrbitDesk') && document.querySelector('.desktop-titlebar').innerText.includes('OrbitDesk')"), "OrbitDesk logo and title");
    await readFile(path.join(profile, "daily_routine.sqlite"));
    if(process.argv.includes("--delete-backups-only")){
      const folder=path.join(profile,"BackupTest","Archives");
      await mkdir(folder,{recursive:true});
      for(let i=1;i<=8;i++)await writeFile(path.join(folder,"dmr-smoke-"+i+".dmrbackup"),"Dummy only "+i);
      await click(".desktop-sidebar nav button","Settings");
      await until(()=>evaluate("document.querySelectorAll('.archive-item').length===6"),"history");
      await click(".archive-toolbar input");
      assert.equal(await evaluate("document.querySelectorAll('.archive-item input:checked').length"),6);
      await click(".archive-toolbar button","Clear");
      await click(".archive-item input");
      await click(".archive-item + .archive-item input");
      await click(".archive-toolbar .danger");
      await until(()=>evaluate("document.querySelectorAll('.archive-confirm li').length===2"),"two backups");
      await click(".cancel-delete");
      assert.equal((await readdir(folder)).length,8);
      await click(".archive-toolbar .danger");
      await click(".archive-confirm .danger");
      await until(async()=>(await readdir(folder)).length===6,"move two sample files");
      await until(()=>evaluate("document.querySelector('.archive-history [role=status]')?.textContent.includes('2 backups')"),"bulk feedback");
      await click(".archive-item .danger");
      await click(".archive-confirm .danger");
      await until(async()=>(await readdir(folder)).length===5,"move one sample file");
      await until(()=>evaluate("document.querySelectorAll('.archive-item').length===5"),"updated history");
      assert.deepEqual(pageErrors,[]);
      console.log("Select shown, clear, cancel, batch and single Recycle Bin operations passed.");
      return;
    }
    if (process.argv.includes("--schedule-only")) {
      await click(".desktop-sidebar nav button","Settings");
      await until(()=>evaluate("Boolean(document.querySelector('.local-backup'))"),"local schedule");
      const updateStatus=await evaluate("window.api.updateAction('status')");
      assert.equal(updateStatus.current,require("../package.json").version);
      assert.equal(updateStatus.installed,false);
      assert.ok(await evaluate("document.querySelector('.orbit-update').innerText.includes('Check for updates')"));
      assert.ok(await evaluate("document.querySelector('.desktop-status').innerText.includes('v"+updateStatus.current+"')"));
      await click(".local-backup input[role=switch]");
      await fill(".local-backup input[type=time]","15:37");
      assert.equal(await evaluate("document.querySelector('.backup-retention input').checked"),false);
      await click(".backup-retention input");
      await fill(".backup-retention input[type=number]","0");
      assert.ok(await evaluate("document.querySelector('.local-backup .primary').disabled"));
      await fill(".backup-retention input[type=number]","7");
      await click(".local-backup input[role=switch]:not(:checked)");
      await click(".local-backup button","Save schedule");
      await until(()=>evaluate("document.querySelector('.local-backup').textContent.includes('Schedule saved')"),"saved");
      const current=await evaluate("window.api.localStatus()");
      assert.ok(current.daily && current.changes);
      assert.equal(current.time,"15:37");
      assert.equal(current.keepLatest,7);
      await click(".backup-retention input");
      await click(".local-backup input[role=switch]");
      await click(".local-backup input[role=switch]:checked");
      await click(".local-backup button","Save schedule");
      await until(()=>evaluate("document.querySelector('.local-backup').textContent.includes('paused')"),"paused");
      assert.deepEqual(pageErrors,[]);
      assert.equal(await evaluate("window.api.localStatus().then(x=>x.keepLatest)"),null);
      console.log("Schedule UI and retention passed");
      return;
    }
    if (process.argv.includes("--reopen-only")) {
      const timeOrigin = await evaluate("performance.timeOrigin");
      const primaryTarget = page.id;
      const relaunch = async (operation) => {
        await evaluate("window.api." + operation + "()");
        await until(() => evaluate("document.visibilityState === 'hidden'"), "dashboard hides before relaunch");
        const launch = spawn(electron, [...(packaged ? [] : ["."]), "--user-data-dir=" + profile], {
          windowsHide: true, stdio: "ignore",
        });
        try {
          const [code] = await Promise.race([
            once(launch, "exit"),
            delay(12000).then(() => { throw new Error("Relaunch did not exit after forwarding to the dashboard."); }),
          ]);
          assert.equal(code, 0);
          await until(() => evaluate("document.visibilityState === 'visible'"), "relaunch shows the dashboard");
          assert.equal(await evaluate("performance.timeOrigin"), timeOrigin);
          assert.equal((await rendererPage(port)).id, primaryTarget);
          assert.equal(browser.exitCode, null);
        } finally {
          if (launch.exitCode === null && launch.signalCode === null) launch.kill();
        }
      };
      await relaunch("windowClose");
      await relaunch("windowMinimize");
      assert.deepEqual(pageErrors, []);
      console.log("Windows reopening smoke passed after Close and Minimize, using one running dashboard.");
      return;
    }
    if(process.argv.includes("--git-ui")){
      const src=await mkdtemp(path.join(profile,"origin-")),repo=await mkdtemp(path.join(profile,"clone-"));
      const git=(cwd,...args)=>promisify(execFile)("git",args,{cwd,windowsHide:true});
      await git(src,"init","-b","main");
      await git(src,"config","user.name","Developer");
      await git(src,"config","user.email","dev@example.invalid");
      await git(src,"commit","--allow-empty","-m","Add workspace search");
      await git(src,"commit","--allow-empty","-m","Display latest project activity");
      await git(profile,"clone",src,repo);
      await git(repo,"config","user.email","dev@example.invalid");
      await git(src,"commit","--allow-empty","--author=Tester <test@example.invalid>","-m","Verify team permissions");
      await evaluate("window.api.listProjects().then(ps=>window.api.updateProject(ps[0].id,{repo_path:"+JSON.stringify(repo)+"}))");
      await send("Page.reload");
      await until(()=>evaluate("!!document.querySelector('.desktop-sidebar nav')").catch(()=>false),"reload");
      await send("Emulation.setDeviceMetricsOverride",{width:1200,height:850,deviceScaleFactor:1,mobile:false});
      await click(".desktop-sidebar nav button","Projects");
      await until(()=>evaluate("!!document.querySelector('.project-tile')"),"cards");
      await click(".work-project-link");
      await until(()=>evaluate("!!document.querySelector('.detail-view')"),"detail");
      await click(".detail-view button","GitHub");
      await until(()=>evaluate("document.querySelector('.sync-banner')?.textContent.includes('Pull needed')"),"pull needed");
      await click(".repo-stats button:nth-child(3)");
      assert.ok(await evaluate("document.querySelector('.repo-log').textContent.includes('Verify team permissions')"));
      await screenshot("git-behind");
      await click(".repo-summary button","Pull latest");
      await until(()=>evaluate("document.querySelector('.sync-banner')?.textContent.includes('Up to date')"),"updated");
      await click(".repo-stats button:nth-child(2)");
      assert.equal(await evaluate("document.querySelectorAll('.repo-log article').length"),2);
      await click('button[aria-label="Switch to light mode"]');
      await delay(250);
      await screenshot("git-current");
      console.log("Git status, incoming, pull, author and local history passed");
      return;
    }
    if(process.argv.includes("--team-only")){
      await click(".desktop-sidebar nav button","Projects");
      await until(()=>evaluate("!!document.querySelector('.project-tile')"),"cards");
      await click(".work-project-link");
      await until(()=>evaluate("!!document.querySelector('.detail-view')"),"detail");
      await click(".detail-view button","Team & reports");
      await until(()=>evaluate("!!document.querySelector('.collab-controls .collab-row input')"),"new team");
      const share=await mkdtemp(path.join(profile,"share-"));
      await fill(".collab-controls .collab-row label:first-child input","Test member");
      await fill(".collab-controls .collab-row label:nth-child(2) input",share);
      await click(".collab-controls button","Create shared project");
      await until(()=>evaluate("!!document.querySelector('.collab-log')"),"team created");
      await fill('.team-roles input',"Release manager");
      await click(".team-roles button","+ Add role");
      await until(()=>evaluate("document.querySelector('.roster select')?.textContent.includes('Release manager')"),"custom role");
      await fill(".roster select","Release manager");
      await until(()=>evaluate("document.querySelector('.roster select')?.value==='Release manager'"),"assigned");
      await screenshot("team");
      await evaluate("window.api.listProjects().then(ps=>window.api.team(ps[0].id,'disconnect',{}))");
      await click(".detail-view button","Tasks");
      await click(".detail-view button","Team & reports");
      await until(()=>evaluate("!!document.querySelector('.collab-controls .collab-row input')"),"detached");
      await fill(".collab-controls .collab-row label:first-child input","Test");
      await fill(".collab-controls .collab-row label:nth-child(2) input",share);
      await click(".collab-controls button","Create shared project");
      await until(()=>evaluate("document.querySelector('.collab-controls .invite')?.textContent.includes('Reconnect as Test member')"),"existing project detected");
      await screenshot("reconnect");
      await click(".collab-controls .invite button","Reconnect as Test member");
      await until(()=>evaluate("document.querySelector('.roster select')?.value==='Release manager'"),"role restored");
      await click(".detail-view button","GitHub");
      await until(()=>evaluate("document.querySelector('.collab').textContent.includes('Clone & connect')"),"clone");
      await click(".detail-view button","Launch & settings");
      await click("main button","+ Python backend");
      await until(()=>evaluate("!!document.querySelector('.command-preview')"),"preset");
      assert.ok(await evaluate("document.querySelector('.command-preview').textContent.includes('venv')"));
      await screenshot("launch");
      await click("main button","Open workspace");
      await until(()=>evaluate("document.querySelectorAll('dialog .workspace-option img').length>=4 && [...document.querySelectorAll('dialog .workspace-option img')].every(img=>img.naturalWidth>0)"),"app icons loaded");
      await screenshot("icons");
      console.log("Workspace icons",await evaluate("window.api.workspaceIcons().then(Object.keys)"));
      console.log("Team, GitHub and Python screens passed");
      return;
    }
    if (process.argv.includes("--pages-only")) {
      await evaluate(`(async()=>{
        const ps=await window.api.listProjects();
        for(let n=0;n<12;n++) await window.api.createTask({project_id:ps[n%2].id,title:"Task "+n,
          requested_by:["Alex","Jamie","Taylor"][n%3],assigned_to:"Me",priority:["high","medium","low"][n%3],status:n%5<2?"done":"todo"});
      })()`);
      await send("Page.reload");
      await until(()=>evaluate("!!document.querySelector('.desktop-sidebar nav')").catch(()=>false),"reload");
      await send("Emulation.setDeviceMetricsOverride",{width:1200,height:800,deviceScaleFactor:1,mobile:false});
      const visit=async (label,selector,file)=>{
        await click(".desktop-sidebar nav button",label);
        await until(()=>evaluate("!!document.querySelector("+JSON.stringify(selector)+")"),label);
        await delay(250);
        assert.ok(await evaluate("document.querySelector('main').scrollWidth <= document.querySelector('main').clientWidth+1"),label+" width");
        assert.doesNotMatch(await evaluate("document.body.innerText"),/offline db|sqlite|100% local/i);
        await screenshot(file);
      };
      await visit("Projects",".project-tile","projects");
      await click('button[aria-label="List view"]');
      await click(".work-project-link");
      await until(()=>evaluate("!!document.querySelector('.detail-view')"),"detail");
      await screenshot("detail");
      await visit("Task breakdown",".people-chart","report");
      await click(".people-chart button");
      assert.equal(await evaluate("document.querySelectorAll('.people-chart button').length"),1);
      await click("main button","Clear filters");
      await click(".breakdown-group button","By assignee");
      assert.equal(await evaluate("document.querySelector('.people-chart b').textContent"),"6 / 12");
      await click('button[aria-label="Switch to light mode"]');
      await visit("Projects",".project-browser","list");
      await click('button[aria-label="Card view"]');
      await screenshot("cards");
      await visit("Task breakdown",".people-chart","report-light");
      await visit("Daily Timeline",".timeline-page","timeline");
      await visit("Developer tools",".developer-tools","tools");
      await visit("Settings",".settings-jump","settings");
      await click(".settings-jump button","Alerts");
      await delay(300);
      await screenshot("alerts");
      console.log("Pages passed");
      return;
    }
    if (process.argv.includes("--alerts-only")) {
      await evaluate(`(async()=>{
        const ps=await window.api.listProjects();
        for(const n of [-4,-2,-1,0,0,0,1,3,5,6]){
          const d=new Date();d.setDate(d.getDate()+n);
          const scheduled_date=new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10);
          await window.api.createTask({project_id:ps[n===0?0:1].id,scheduled_date,
            title:n===0?"Review project feedback":"Update test plan",status:n===-2||n===-1?"done":"todo",assigned_to:"Me"});
        }
      })()`);
      await send("Page.reload");
      await until(()=>evaluate("!!document.querySelector('.desktop-sidebar nav')").catch(()=>false),"dashboard reload");
      await click(".desktop-sidebar nav button","Calendar");
      await until(()=>evaluate("!!document.querySelector('.agenda-open')"),"calendar view");
      await screenshot("calendar-dark");
      await click('button[aria-label="Switch to light mode"]');
      await delay(200);
      await screenshot("calendar-light");
      await click(".agenda-open");
      await until(()=>evaluate("!!document.querySelector('dialog input[name=title]')"),"task opens from calendar");
      await evaluate("document.querySelector('dialog').dispatchEvent(new Event('cancel'))");
      await click(".desktop-sidebar nav button","Settings");
      await until(()=>evaluate("!!document.querySelector('.reminder-settings')"),"alert preferences");
      await fill("select[aria-label='When to show focus alerts']","focus");
      await click("main button","Save alert settings");
      await until(()=>evaluate("window.api.getSettings().then(s=>s.focus_alerts_only)"),"mode saved");
      const preview=async(name,expected)=>{
        await click("main button",name);
        const page=await until(async()=>(await listTargets(port)).find(t=>t.title==="OrbitDesk reminder"),"visible popup");
        const alert=await attachDebugger(page.webSocketDebuggerUrl,pageErrors);
        await until(async()=> (await alert.evaluate("document.body.innerText")).includes(expected),"alert message");
        await alert.evaluate("document.querySelector('button').click()");
        alert.socket.close();
        await until(async()=>!(await listTargets(port)).some(t=>t.id===page.id),"popup dismissed");
      };
      await preview("Preview briefing","3 pending today");
      await preview("Test alert","Test successful");
      assert.deepEqual(pageErrors,[]);
      console.log("Calendar agenda, daily briefing, settings and detector popup passed.");
      return;
    }
    if (process.argv.includes("--calendar-only")) {
      await assertCalendarDrag({ evaluate, send, click, fill });
      assert.deepEqual(pageErrors, []);
      console.log("Calendar desktop smoke passed for date drops, month browsing, work order, and My Tasks updates.");
      return;
    }
    if (process.argv.includes("--upcoming-only")) {
      await assertUpcomingTasks({ evaluate, send, click, fill });
      assert.deepEqual(pageErrors, []);
      console.log("Upcoming desktop smoke passed for placement across future dates, moves back to Today and Tomorrow, empty dates, and persistence.");
      return;
    }
    if (process.argv.includes("--excel-only")) {
      await evaluate(`(async()=>{
        const project=(await window.api.listProjects())[0];
        for(let i=0;i<7;i++){
          const day=new Date();day.setDate(day.getDate()-i);
          const date=new Date(day.getTime()-day.getTimezoneOffset()*60000).toISOString().slice(0,10);
          for(let n=0;n<[3,6,2,4,5,3,2][i];n++)await window.api.createTask({project_id:project.id,title:'Sample '+i+'-'+n,scheduled_date:date,status:n%3===0?'todo':'done',completed_at:n%3===0?undefined:new Date(day.getTime()-1000).toISOString()});
        }
      })()`);
      await send("Page.reload");
      await until(()=>evaluate("document.querySelectorAll('.recharts-bar-rectangle').length>0").catch(()=>false),"chart");
      await delay(400);
      await screenshot("overview-dark");
      const values=()=>evaluate("[...document.querySelectorAll('.task-performance-summary strong')].map(e=>+e.textContent)");
      assert.deepEqual(await values(),[2,4,15]);
      await fill(".task-performance select","2");
      assert.deepEqual(await values(),[0,0,0]);
      assert.equal(await evaluate("document.querySelector('.status-total b').textContent"),"1");
      await fill(".task-performance select","");
      const startDate=await evaluate("document.querySelector('.trend-days button').title.slice(-10)");
      await click(".trend-days button");
      await until(async()=>await evaluate("document.querySelector('.report-date input').value")===startDate,"chart date action");
      await click(".overview-actions button","Today");
      await until(async()=>JSON.stringify(await values())==="[2,4,15]","restored report range");
      await send("Emulation.setDeviceMetricsOverride",{width:1000,height:700,deviceScaleFactor:1,mobile:false});
      await delay(300);
      await screenshot("overview-compact");
      assert.ok(await evaluate("document.querySelector('.desktop-content').scrollWidth <= document.querySelector('.desktop-content').clientWidth"));
      await evaluate("document.querySelector('.desktop-content').scrollTop=3000");
      await delay(250);
      await screenshot("overview-lower");
      await send("Emulation.clearDeviceMetricsOverride");
    }
    await click('button[aria-label="Switch to light mode"]');
    assert.equal(await evaluate("document.documentElement.dataset.theme"), "light");
    await send("Page.reload");
    await until(() => evaluate("document.documentElement.dataset.theme === 'light' && Boolean(document.querySelector('.desktop-titlebar'))").catch(() => false), "light mode after a renderer reload");
    if(process.argv.includes("--excel-only")){await delay(500); await screenshot("overview-light");}
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.desktop-content')).backgroundColor"), "rgb(241, 243, 249)");
    await click(".desktop-sidebar nav button", "Projects");
    await heading("Projects");
    assert.equal(await evaluate("Boolean(document.querySelector('main input[aria-label=\"Search tasks\"]'))"), false);
    await click("main button", "New project");
    await fill("dialog input[name=name]", projectName);
    await click("dialog button", "Create project");
    await heading(projectName);
    if (process.argv.includes("--excel-only")) {
      await click("main button","Add task");
      await fill("dialog input[name=title]","Review monthly workbook");
      await fill("dialog select[name=status]","done");
      await click("dialog button","Yesterday");
      const {root:doc}=await send("DOM.getDocument");
      const {nodeId}=await send("DOM.querySelector",{nodeId:doc.nodeId,selector:'dialog input[type="file"]'});
      const sample=path.resolve(process.env.DMR_COMPLEX?"release/book-check/complex/sample.xlsx":"test/fixtures/sample.xlsx");
      await send("DOM.setFileInputFiles",{nodeId,files:[sample]});
      await until(()=>evaluate("!!document.querySelector('.task-image-tile .sheet-icon')"),"workbook tile");
      await click("dialog button","Add task");
      await until(()=>evaluate("!!document.querySelector('.finished-col time')"),"completion time");
      const saved=await evaluate("window.api.listTasks().then(rows=>rows.find(t=>t.title==='Review monthly workbook'))");
      assert.equal(await evaluate("document.querySelector('.finished-col time').dateTime"),saved.completed_at);
      await screenshot("task-list");
      await click(".task-image-count");
      await until(()=>evaluate("!!document.querySelector('dialog .task-image-tile')"),"saved workbook");
      await until(()=>evaluate("!!document.querySelector('.excel-inline') || window.api.excelInstalled().then(x=>!x)"),"Excel detection");
      await evaluate("(document.querySelector('.excel-inline')||document.querySelector('.task-image-tile')).click()");
      await until(()=>evaluate("!!document.querySelector('.book-grid input')"),"workbook preview");
      assert.equal(await evaluate("document.querySelector('.task-media-content a').download"),"sample.xlsx");
      assert.deepEqual(Buffer.from(await evaluate("fetch(document.querySelector('.task-media-content a').href).then(r=>r.arrayBuffer()).then(b=>Array.from(new Uint8Array(b)))")),await readFile(sample));
      assert.deepEqual(pageErrors,[]);
      if(process.env.DMR_COMPLEX){
        assert.ok(await evaluate("document.querySelector('input[aria-label=D2]').readOnly"));
        await fill(".book-bar select","1");
        await until(()=>evaluate("document.querySelector('input[aria-label=A1]')?.value==='Other sheet'"),"sheet switch");
        await fill(".book-bar select","0");
      }
      await evaluate("document.querySelector('.book-grid').scrollTo(1800,1550)");
      await until(()=>evaluate("!!document.querySelector('.book-grid input[aria-label=N55]')"),"scroll across old pagination boundaries");
      await evaluate("document.querySelector('.book-grid').scrollTo(0,0)");
      await until(()=>evaluate("!!document.querySelector('.book-grid input[aria-label=B2]')"),"return to start");
      await fill('.book-grid input[aria-label=B2]',"00342");
      await click(".workbook button","Save changes");
      await until(()=>evaluate("document.querySelector('.workbook [role=status]')?.textContent==='Saved to task'"),"save workbook");
      await evaluate("window.api.pinTask("+saved.id+")");
      const target=await until(async()=> (await fetch("http://127.0.0.1:"+port+"/json/list").then(r=>r.json())).find(t=>t.type==="page"&&t.url.includes("view=pinned-task")),"workbook pin");
      const reader=await attachDebugger(target.webSocketDebuggerUrl,pageErrors);
      pinSockets.push(reader.socket);
      await until(()=>reader.evaluate("!!document.querySelector('.task-image-tile')"),"pin tile");
      await until(()=>reader.evaluate("!!document.querySelector('.excel-inline') || window.api.excelInstalled().then(x=>!x)"),"pinned Excel detection");
      await reader.evaluate("(document.querySelector('.excel-inline')||document.querySelector('.task-image-tile')).click()");
      await until(()=>reader.evaluate("document.querySelector('input[aria-label=B2]')?.value==='00342'"),"leading zeros survive save");
      await reader.evaluate("document.querySelector('button[title=\"View workbook fullscreen\"]').click()");
      await until(()=>reader.evaluate("!!document.querySelector('.task-image-preview.fullscreen')"),"fullscreen workbook");
      await reader.evaluate("document.querySelector('input[aria-label=A1]').focus()");
      await reader.send("Input.insertText",{text:"Edited "});
      await reader.evaluate("document.querySelector('.workbook button.primary').click()");
      await until(()=>reader.evaluate("document.querySelector('.workbook [role=status]')?.textContent==='Saved to task'"),"pinned save");
      await fill('.book-grid input[aria-label=B3]',"12");
      await click(".workbook button","Save changes");
      await until(()=>evaluate("document.querySelector('.workbook [role=status]')?.textContent.includes('another window')"),"stale save blocked");
      if(process.env.DAILY_ROUTINE_SCREENSHOTS){
        const shot=await reader.send("Page.captureScreenshot",{format:"png"});
        await writeFile(path.join(process.env.DAILY_ROUTINE_SCREENSHOTS,"book-pin.png"),Buffer.from(shot.data,"base64"));
        const file=await reader.evaluate("fetch(document.querySelector('.task-media-content a').href).then(r=>r.arrayBuffer()).then(b=>Array.from(new Uint8Array(b)))");
        await writeFile(path.join(process.env.DAILY_ROUTINE_SCREENSHOTS,"saved.xlsx"),Buffer.from(file));
      }
      assert.deepEqual(pageErrors,[]);
      console.log("Excel attach, preview, task save, pin save and stale edit protection verified.");
      return;
    }
    if (process.argv.includes("--history-only")) {
      await click("main button","Add task");
      await fill("dialog input[name=title]","Completed yesterday");
      await fill("dialog select[name=status]","done");
      await click("dialog button","Yesterday");
      const local=await evaluate("document.querySelector('input[name=completed_at]').value");
      const yesterday=new Date();
      yesterday.setDate(yesterday.getDate()-1);
      assert.equal(new Date(local).toDateString(),yesterday.toDateString());
      await click("dialog button","Add task");
      await until(()=>evaluate("!document.querySelector('dialog')"),"added");
      const task=await evaluate("window.api.listTasks().then(rows=>rows.find(t=>t.title==='Completed yesterday'))");
      assert.equal(task.completed_at,new Date(local).toISOString());
      const dir=path.join(profile,"BackupTest");
      const db=new (require("../dist-electron/db").LocalDatabase)(path.join(profile,"stub"));
      await db.init();
      const key="testing history passphrase";
      await mkdir(path.join(dir,"Recovery Key"),{recursive:true});
      await writeFile(path.join(dir,"Recovery Key","passphrase.txt"),key);
      await new (require("../dist-electron/backupService").BackupService)(path.join(profile,"stub"),db,{}).saveLocal(path.join(dir,"Before-test.dmrbackup"),key);
      await click(".desktop-sidebar nav button","Settings");
      await until(()=>evaluate("!!document.querySelector('.archive-item')"),"history row");
      await click(".archive-item button","Restore");
      await until(()=>evaluate("window.api.listTasks().then(rows=>!rows.some(t=>t.title==='Completed yesterday'))").catch(()=>false),"restore from history");
      const files=await readdir(dir);
      const safety=files.find(f=>f.startsWith("Before-restore-"));
      assert.ok(safety);
      await new (require("../dist-electron/backupService").BackupService)(path.join(profile,"stub"),db,{}).restore([path.join(dir,safety)],key,async()=>true);
      assert.ok(db.listTasks().some(t=>t.title==="Completed yesterday"));
      assert.deepEqual(pageErrors,[]);
      console.log("Yesterday, backup history, one-click restore and safety recovery passed.");
      return;
    }
    projectId = await evaluate("window.api.listProjects().then(projects => projects.find(project => project.name === " + JSON.stringify(projectName) + ").id)");
    await click("main button", "Notes");
    await until(() => evaluate("document.querySelector('.project-notes')?.textContent.includes('Save an idea')"), "empty project notes");
    await click("main button", "New note");
    await fill("dialog input[name=title]", "Future features");
    await fill("dialog textarea[name=body]", "- Add offline support");
    await click("dialog button", "Save note");
    await until(() => evaluate("document.querySelector('.project-note-list')?.textContent.includes('Future features')"), "saved note without a task");
    await screenshot("project-notes");
    await click("main button", "Tasks");
    assert.equal(await evaluate("document.querySelector('.task-table tbody').children.length"), 0);
    await click("main button", "Notes");
    await until(() => evaluate("document.querySelector('.project-note-list')?.textContent.includes('Future features')"), "saved note after switching tabs");
    await click("main button", "Tasks");
    await click("main button", "Add task");
    await fill("dialog input[name=title]", "Wire up both services");
    await fill("dialog input[name=requested_by]", "  Ali   Khan  ");
    await click("dialog button", "Assign to me");
    assert.equal(await evaluate("document.querySelector('dialog input[name=assigned_to]').value"), "Me");
    await fill("dialog select[name=priority]", "high");
    await fill("dialog textarea[name=description]", "Check API\nVerify the frontend");
    await evaluate("const notes = document.querySelector('dialog textarea[name=description]'); notes.setSelectionRange(0, notes.value.length)");
    await click("dialog button", "Bullets");
    await click("dialog button", "Preview");
    assert.deepEqual(await evaluate("[...document.querySelectorAll('.task-description-preview li')].map(li => li.textContent)"), ["Check API", "Verify the frontend"]);
    await screenshot("task-notes-light");
    const screenshotData = await evaluate("(" + (() => {
      const canvas = document.createElement("canvas");
      canvas.width = 480;
      canvas.height = 220;
      const context = canvas.getContext("2d");
      context.fillStyle = "#1c2236";
      context.fillRect(0, 0, 480, 220);
      context.fillStyle = "#ff9ea8";
      context.font = "bold 28px sans-serif";
      context.fillText("Request Failed", 30, 85);
      context.fillStyle = "#e8eaf3";
      context.font = "18px monospace";
      context.fillText("POST /api/reports  500", 30, 129);
      return canvas.toDataURL("image/png");
    }) + ")()");
    const screenshotPath = path.join(profile, "request-error.png");
    await writeFile(screenshotPath, Buffer.from(screenshotData.split(",")[1], "base64"));
    const { root: documentRoot } = await send("DOM.getDocument");
    const { nodeId: picker } = await send("DOM.querySelector", { nodeId: documentRoot.nodeId, selector: 'dialog input[type="file"]' });
    await send("DOM.setFileInputFiles", { nodeId: picker, files: [screenshotPath] });
    await until(() => evaluate("Boolean(document.querySelector('.task-image-tile img')?.naturalWidth)"), "file attachment thumbnail");
    await evaluate("(" + (async (source) => {
      const data = new DataTransfer();
      const blob = await (await fetch(source)).blob();
      data.items.add(new File([blob], "clipboard-error.png", { type: "image/png" }));
      document.querySelector('dialog form').dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
    }) + ")(" + JSON.stringify(screenshotData) + ")");
    await until(() => evaluate("document.querySelectorAll('.task-image-tile img').length === 2"), "clipboard image thumbnail");
    await evaluate("(" + (async () => {
      const canvas = document.createElement("canvas");
      canvas.width = 160;
      canvas.height = 96;
      const ctx = canvas.getContext("2d");
      const stream = canvas.captureStream(25);
      const recorder = new MediaRecorder(stream, { mimeType: "video/webm" });
      const chunks = [];
      recorder.ondataavailable = (event) => chunks.push(event.data);
      const stopped = new Promise((resolve) => recorder.onstop = resolve);
      recorder.start();
      for (let index = 0; index < 5; index++) {
        ctx.fillStyle = index % 2 ? "#2d304b" : "#18486a";
        ctx.fillRect(0, 0, 160, 96);
        await new Promise((resolve) => setTimeout(resolve, 45));
      }
      recorder.stop();
      await stopped;
      stream.getTracks().forEach((track) => track.stop());
      const drop = new DataTransfer();
      drop.items.add(new File(chunks, "bug-recording.webm", { type: "video/webm" }));
      drop.items.add(new File(["GET /api/reports 500\nTrace: database connection refused"], "backend.log", { type: "text/plain" }));
      document.querySelector(".task-gallery-drop").dispatchEvent(new DragEvent("drop", { dataTransfer: drop, bubbles: true, cancelable: true }));
    }) + ")()");
    await until(() => evaluate("document.querySelectorAll('.task-image-tile').length === 4"), "recording and log attachments");
    await screenshot("task-attachments");
    const scheduled = await evaluate("[new Date().getFullYear(), String(new Date().getMonth() + 1).padStart(2, '0'), String(new Date().getDate()).padStart(2, '0')].join('-')");
    await fill("dialog input[name=date]", scheduled);
    await fill("dialog input[name=work_order]", "2");
    await click("dialog button", "Add task");
    await until(() => evaluate("document.querySelector('.task-table')?.textContent.includes('Wire up both services')"), "saved task");
    await until(() => evaluate("document.querySelector('.task-table .task-order-badge')?.textContent === '#2'"), "new task shows its saved work order");
    await rm(screenshotPath);
    await click("main button[aria-label='Open attachments for Wire up both services']");
    assert.equal(await evaluate("document.querySelector('dialog textarea[name=description]').value"), "- Check API\n- Verify the frontend");
    await until(() => evaluate("[...document.querySelectorAll('.task-image-tile img')].filter(image => image.naturalWidth).length === 2"), "saved copies after original deletion");
    await click("dialog button[title='Preview request-error.png']");
    await until(() => evaluate("document.querySelector('.task-image-preview img')?.naturalWidth === 480"), "large preview");
    await click(".task-image-preview button[aria-label='Next attachment']");
    await until(() => evaluate("document.querySelector('.task-image-preview img')?.alt === 'clipboard-error.png'"), "next image");
    await click(".task-image-preview button", "Actual size");
    assert.ok(await evaluate("Boolean(document.querySelector('.task-image-stage.actual'))"));
    await screenshot("task-image-preview");
    await click(".task-image-preview button[aria-label='Close dialog']");
    await click("dialog button[title='Preview bug-recording.webm']");
    await until(() => evaluate("document.querySelector('.task-image-preview video')?.videoWidth === 160"), "recording playback metadata");
    await click(".task-image-preview button[aria-label='Next attachment']");
    await until(() => evaluate("document.querySelector('.task-media-content pre')?.textContent.includes('database connection refused')"), "saved log preview");
    await screenshot("task-log-preview");
    await click(".task-image-preview button[aria-label='Close dialog']");
    await click("dialog button[aria-label='Remove backend.log']");
    await click("dialog button[aria-label='Close dialog']");
    await click("main button[aria-label='Open attachments for Wire up both services']");
    assert.equal(await evaluate("document.querySelectorAll('.task-image-tile').length"), 4);
    await click("dialog button[aria-label='Remove backend.log']");
    await click("dialog button", "Save task");
    await until(() => evaluate("document.querySelector('.task-image-count')?.textContent === '3' && !document.querySelector('dialog[open]')"), "saved image removal");
    await screenshot("project-detail");
    const findPins = async () => {
      const targets = await fetch("http://127.0.0.1:" + port + "/json/list").then((res) => res.json());
      return targets.filter((target) => target.type === "page" && target.url.includes("view=pinned-task"));
    };
    await click('main button[aria-label="Pin Wire up both services to screen"]');
    const pinTarget = await until(async () => (await findPins())[0], "separate pinned task window");
    let pin = await attachDebugger(pinTarget.webSocketDebuggerUrl, pageErrors);
    pinSockets.push(pin.socket);
    await until(() => pin.evaluate("document.querySelector('h1')?.textContent === 'Wire up both services'"), "pinned task details");
    await assertNativePin(browser.pid);
    assert.equal(await pin.evaluate("document.querySelector('.task-description-preview li')?.textContent"), "Check API");
    assert.deepEqual(await pin.evaluate("Array.from(document.querySelectorAll('.pinned-task-requester strong')).map(person => person.textContent)"), ["Me", "Ali Khan"]);
    await until(() => pin.evaluate("document.querySelector('.task-image-thumbnail img')?.naturalWidth === 480"), "saved screenshot in the pinned window");
    assert.equal(await pin.evaluate("document.querySelectorAll('.task-image-tile').length"), 3);
    assert.ok(await pin.evaluate("document.querySelector('.task-image-thumbnail img').getBoundingClientRect().top < document.querySelector('.pinned-task-footer').getBoundingClientRect().top"), "thumbnail visible above the pinned footer");
    assert.equal(await pin.evaluate("Boolean(document.querySelector('.task-image-remove, .gallery-picker'))"), false);
    await pin.evaluate("document.querySelector('button[title=\"Preview request-error.png\"]').click()");
    await until(() => pin.evaluate("document.querySelector('.task-image-preview img')?.naturalWidth === 480"), "large screenshot preview inside the pinned window");
    assert.ok(await pin.evaluate("document.querySelector('.task-image-preview img').draggable"));
    const imageWidth = () => pin.evaluate("document.querySelector('.task-image-preview img').getBoundingClientRect().width");
    const scrollImage = (deltaY) => pin.evaluate("(" + ((delta) => {
      const image = document.querySelector(".task-image-preview img");
      const bounds = image.getBoundingClientRect();
      image.dispatchEvent(new WheelEvent("wheel", { bubbles:true, cancelable:true, deltaY:delta,
        clientX:bounds.left + bounds.width / 2, clientY:bounds.top + bounds.height / 2 }));
    }) + ")(" + deltaY + ")");
    const initialImageWidth = await imageWidth();
    await scrollImage(-120);
    assert.ok(await imageWidth() > initialImageWidth, "wheel up enlarges the image");
    await scrollImage(120);
    await until(async () => Math.abs(await imageWidth() - initialImageWidth) < 1, "wheel down reduces the image");
    await scrollImage(120);
    assert.ok(await imageWidth() < initialImageWidth, "wheel down zooms below the fitted size");
    for (let index = 0; index < 5; index++) await scrollImage(-160);
    const stagePoint = await pin.evaluate("(() => { const bounds = document.querySelector('.task-image-stage').getBoundingClientRect(); return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 }; })()");
    const viewOffset = () => pin.evaluate("(() => { const stage = document.querySelector('.task-image-stage'); return { x: stage.scrollLeft, y: stage.scrollTop }; })()");
    const beforePan = await viewOffset();
    await pin.send("Input.dispatchMouseEvent", { type: "mousePressed", ...stagePoint, button: "left", buttons: 1, clickCount: 1 });
    await pin.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: stagePoint.x - 30, y: stagePoint.y - 20, button: "left", buttons: 1 });
    await until(async () => { const offset = await viewOffset(); return offset.x > beforePan.x && offset.y > beforePan.y; }, "mouse drag moves the zoomed viewport on both axes");
    const moved = await viewOffset();
    await pin.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: stagePoint.x + 12, y: stagePoint.y + 10, button: "left", buttons: 1 });
    await until(async () => { const offset = await viewOffset(); return offset.x < moved.x && offset.y < moved.y; }, "mouse drag pans in the opposite directions");
    await pin.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: stagePoint.x + 12, y: stagePoint.y + 10, button: "left", clickCount: 1 });
    assert.equal(await pin.evaluate("document.querySelector('.task-image-stage').dataset.panning ?? null"), null);
    await pin.evaluate("Array.from(document.querySelectorAll('.task-image-controls button')).find(button => button.textContent.trim() === 'Fit image').click()");
    assert.equal(await imageWidth(), initialImageWidth);
    assert.ok(await pin.evaluate("document.querySelector('.task-image-preview img').draggable"));
    assert.ok(await pin.evaluate("Array.from(document.querySelectorAll('.task-image-controls button')).some(button => button.textContent.trim() === 'Copy image')"));
    const windowGeometry = () => pin.evaluate("[innerWidth, innerHeight, screenX, screenY]");
    const compactBounds = await windowGeometry();
    for (let index = 0; index < 5; index++) await scrollImage(-160);
    await pin.evaluate("(() => { const stage = document.querySelector('.task-image-stage'); stage.scrollTo(43, 37); })()");
    const previewState = async () => ({ width: await imageWidth(), ...(await viewOffset()) });
    const savedPreview = await previewState();
    assert.ok(savedPreview.width > initialImageWidth && savedPreview.x > 0 && savedPreview.y > 0);
    const matchesPreview = async (name, saved) => {
      const loaded = await pin.evaluate("Boolean(document.querySelector('.task-image-preview img')?.naturalWidth) && document.querySelector('.task-image-preview img').alt === " + JSON.stringify(name));
      if (!loaded) return false;
      const next = await previewState();
      return next.width === saved.width && next.x === saved.x && next.y === saved.y;
    };
    const restoredPreview = () => matchesPreview("request-error.png", savedPreview);
    const navigatePreview = (direction) => pin.evaluate("document.querySelector('.task-image-controls button[aria-label=\"" + direction + " attachment\"]').click()");
    const secondaryImageLoaded = () => pin.evaluate("document.querySelector('.task-image-preview img')?.alt === 'clipboard-error.png' && Boolean(document.querySelector('.task-image-preview img').naturalWidth)");
    await navigatePreview("Next");
    await until(secondaryImageLoaded, "second pinned image loads");
    for (let index = 0; index < 4; index++) await scrollImage(-160);
    await pin.evaluate("document.querySelector('.task-image-stage').scrollTo(25, 16)");
    const secondPreview = await previewState();
    assert.ok(secondPreview.width > initialImageWidth && secondPreview.x > 0 && secondPreview.y > 0);
    assert.notEqual(secondPreview.width, savedPreview.width);
    await navigatePreview("Previous");
    await until(restoredPreview, "Previous restores the first attachment's zoom and pan");
    await pin.evaluate("document.querySelector('.task-image-stage').focus()");
    const previewArrow = async (key) => {
      await pin.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key, code: key, windowsVirtualKeyCode: key === "ArrowLeft" ? 37 : 39 });
      await pin.send("Input.dispatchKeyEvent", { type: "keyUp", key, code: key });
    };
    await previewArrow("ArrowRight");
    await until(() => matchesPreview("clipboard-error.png", secondPreview), "Right arrow restores the second attachment's own zoom and pan");
    await previewArrow("ArrowLeft");
    await until(restoredPreview, "Left arrow returns to the first attachment at its saved position");
    await pin.evaluate("Array.from(document.querySelectorAll('.task-image-controls button')).find(button => button.textContent.trim() === 'Fullscreen').click()");
    await until(() => pin.evaluate("Boolean(document.querySelector('.task-image-preview.fullscreen')) && innerWidth >= screen.width - 2 && innerHeight >= screen.height - 2"), "pinned preview fills the full display");
    assert.equal(await pin.evaluate("document.querySelector('.task-image-preview img')?.alt"), "request-error.png");
    await scrollImage(-160);
    const fullscreenPreview = await previewState();
    await navigatePreview("Next");
    await until(secondaryImageLoaded, "second attachment loads in fullscreen");
    await navigatePreview("Previous");
    await until(() => matchesPreview("request-error.png", fullscreenPreview), "Fullscreen navigation restores its own image view");
    await pin.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await pin.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await until(async () => JSON.stringify(await windowGeometry()) === JSON.stringify(compactBounds), "Esc restores the pinned window bounds");
    assert.ok(await pin.evaluate("Boolean(document.querySelector('.task-image-preview[open]:not(.fullscreen) img'))"), "Esc leaves the same image preview open");
    await until(restoredPreview, "Esc restores the zoom and horizontal and vertical offsets");
    const doubleClickPreview = async () => {
      const point = await pin.evaluate("(() => { const image = document.querySelector('.task-image-preview img').getBoundingClientRect(); const stage = document.querySelector('.task-image-stage').getBoundingClientRect(); return { x:(Math.max(image.left,stage.left)+Math.min(image.right,stage.right))/2, y:(Math.max(image.top,stage.top)+Math.min(image.bottom,stage.bottom))/2 }; })()");
      for (const clickCount of [1, 2]) {
        await pin.send("Input.dispatchMouseEvent", { type: "mousePressed", ...point, button: "left", buttons: 1, clickCount });
        await pin.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...point, button: "left", clickCount });
      }
    };
    await doubleClickPreview();
    await until(() => pin.evaluate("Boolean(document.querySelector('.task-image-preview.fullscreen')) && innerWidth >= screen.width - 2"), "double-click a zoomed image to enter fullscreen");
    await doubleClickPreview();
    await until(async () => JSON.stringify(await windowGeometry()) === JSON.stringify(compactBounds), "double-click again to restore pinned bounds");
    await until(() => pin.evaluate("document.querySelector('.task-image-preview[open]:not(.fullscreen) img')?.alt === 'request-error.png'"), "double-click returns to the same image");
    await until(restoredPreview, "double-click restores the pinned zoom and position");
    await doubleClickPreview();
    await until(() => pin.evaluate("Boolean(document.querySelector('.task-image-preview.fullscreen'))"), "enter fullscreen again");
    await pin.evaluate("Array.from(document.querySelectorAll('.task-image-controls button')).find(button => button.textContent.trim() === 'Exit fullscreen').click()");
    await until(async () => JSON.stringify(await windowGeometry()) === JSON.stringify(compactBounds) && await restoredPreview(), "Exit fullscreen also restores the pinned view");
    await pin.evaluate("document.querySelector('.task-image-preview button[aria-label=\"Close dialog\"]').click()");
    if (process.env.DAILY_ROUTINE_SCREENSHOTS) {
      const result = await pin.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      await writeFile(path.join(process.env.DAILY_ROUTINE_SCREENSHOTS, "pinned-task.png"), Buffer.from(result.data, "base64"));
    }
    await pin.evaluate("Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'Mark done').click()");
    await until(() => evaluate("Boolean(document.querySelector('.task-table .work-status.done'))"), "completion synced from pinned task");
    await pin.evaluate("Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'Reopen task').click()");
    await until(() => evaluate("Boolean(document.querySelector('.task-table .work-status.todo'))"), "reopened task synced");
    await evaluate("window.api.windowClose()");
    await assertNativePin(browser.pid);
    await pin.evaluate("document.querySelector('button[aria-label=\"Open task in project\"]').click()");
    await until(() => evaluate("document.querySelector('dialog input[name=title]')?.value === 'Wire up both services'"), "open pinned task in its editor");
    await pin.evaluate("Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'Mark done').click()");
    await until(() => evaluate("document.querySelector('dialog select[name=status]')?.value === 'done'"), "floating update visible in the open editor");
    await click("dialog button", "Save task");
    await until(() => evaluate("!document.querySelector('dialog[open]') && Boolean(document.querySelector('.task-table .work-status.done'))"), "saving editor keeps pinned completion");
    await pin.evaluate("Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'Reopen task').click()");
    await until(() => evaluate("Boolean(document.querySelector('.task-table .work-status.todo'))"), "reopened status synced after editing");

    const otherTask = await evaluate("window.api.createTask({ project_id: " + projectId + ", title: 'Second pinned task' })");
    const extraTask = await evaluate("window.api.createProject({name:'Temporary pin project'}).then(project => window.api.createTask({ project_id: project.id, title: 'Third pinned task' }))");
    const originalTask = await pin.evaluate("window.api.getPinnedTask().then(details => details.task.id)");

    const openOtherPin = async (task, existingIds) => {
      await evaluate("window.api.pinTask(" + task.id + ")");
      const target = await until(async () => (await findPins()).find((candidate) => !existingIds.includes(candidate.id)),
        "separate window for " + task.title);
      const connection = await attachDebugger(target.webSocketDebuggerUrl, pageErrors);
      pinSockets.push(connection.socket);
      await until(() => connection.evaluate("document.querySelector('h1')?.textContent === " + JSON.stringify(task.title)), task.title);
      return { target, connection };
    };

    const second = await openOtherPin(otherTask, [pinTarget.id]);
    const third = await openOtherPin(extraTask, [pinTarget.id, second.target.id]);
    assert.equal((await findPins()).length, 3);
    assert.equal(await pin.evaluate("document.querySelector('h1')?.textContent"), "Wire up both services");
    const position = (connection) => connection.evaluate("[window.screenX, window.screenY].join(',')");
    assert.equal(new Set(await Promise.all([pin, second.connection, third.connection].map(position))).size, 3);
    await evaluate("Promise.all([window.api.pinTask(" + originalTask + "),window.api.pinTask(" + originalTask + ")])");
    assert.equal((await findPins()).length, 3);
    assert.equal(await pin.evaluate("Boolean(document.querySelector('.task-gallery'))"), true);

    await second.connection.evaluate("Array.from(document.querySelectorAll('button')).find(button => button.textContent === 'Mark done').click()");
    await until(() => second.connection.evaluate("document.querySelector('.work-status')?.textContent === 'Done'"), "update the second pin");
    assert.equal(await pin.evaluate("document.querySelector('.work-status')?.textContent"), "To do");
    await second.connection.evaluate("document.querySelector('button[aria-label=\"Open task in project\"]').click()");
    await until(() => evaluate("document.querySelector('dialog input[name=title]')?.value === 'Second pinned task'"), "open the second pin in its own editor");
    await click('dialog button[aria-label="Close dialog"]');
    await second.connection.evaluate("document.querySelector('button[aria-label=\"Close pinned task\"]').click()");
    await until(async () => (await findPins()).length === 2, "close only the selected pin");
    await evaluate("window.api.deleteTask(" + otherTask.id + ")");
    await evaluate("window.api.deleteProject(" + extraTask.project_id + ")");
    await until(async () => {
      const remaining = await findPins();
      return remaining.length === 1 && remaining[0].id === pinTarget.id;
    }, "deleted project closes only its own pins");
    await pin.evaluate("document.querySelector('button[aria-label=\"Close pinned task\"]').click()");
    await until(async () => (await findPins()).length === 0, "close remaining pin");
    await click(".desktop-sidebar nav button", "Calendar");
    await heading("Calendar");

    await until(() => evaluate("document.querySelector('.agenda')?.textContent.includes('Wire up both services')"), "task and project on the calendar");
    await screenshot("calendar-light");
    await click('button[aria-label="Switch to dark mode"]');
    assert.equal(await evaluate("document.documentElement.dataset.theme"), "dark");
    await click(".agenda-group button", projectName);
    await heading(projectName);
    assert.ok(await evaluate("document.querySelector('input[aria-label=\"Filter by scheduled date\"]').value"));
    await click("main button[aria-label='Mark task done']");
    await until(() => evaluate("Boolean(document.querySelector('.task-table .work-status.done'))"), "task completion");
    await click("main button", "Launch & settings");

    for (const service of ["backend", "frontend"]) {
      const folder = path.join(root, service);
      await mkdir(folder, { recursive: true });
      await writeFile(path.join(folder, "server.cjs"), [
        "const http = require('node:http');",
        "const service = require('node:path').basename(process.cwd());",
        "http.createServer((req, res) => res.end(service)).listen(0, '127.0.0.1', function () { console.log(this.address().port); });",
      ].join("\n"));
    }
    await writeFile(path.join(root, "frontend", "package.json"), JSON.stringify({ scripts: { dev: "node server.cjs" } }));
    await fill(".work-folder-field input", root);
    const workspaceLinks = ["http://127.0.0.1:3000", "http://127.0.0.1:8011/docs?fields=id,name"];
    for (const [index, url] of workspaceLinks.entries()) {
      await click("main button", "Add URL");
      await fill('input[aria-label="Workspace URL ' + (index + 1) + '"]', url);
    }
    const virtualEnv = path.join(root, "backend", "custom env");
    const virtualPython = path.join(virtualEnv, "Scripts", "python.exe");
    await mkdir(path.dirname(virtualPython), { recursive: true });
    await link(process.execPath, virtualPython).catch(() => copyFile(process.execPath, virtualPython));
    await writeFile(path.join(virtualEnv, "pyvenv.cfg"), "Fixture for Windows command lookup");
    await writeFile(path.join(virtualEnv, "Scripts", "Activate.ps1"), "$env:VENV_ACTIVATED = 'yes'");
    await writeFile(path.join(root, "backend", "venv-check.cjs"),
      "const assert = require('node:assert/strict'); const path = require('node:path'); "
      + "assert.equal(process.env.VENV_ACTIVATED, 'yes'); assert.equal(process.env.VIRTUAL_ENV, path.resolve('custom env')); "
      + "assert.equal(process.execPath, path.resolve('custom env/Scripts/python.exe')); require('./server.cjs');");
    for (const [index, service] of ["backend", "frontend"].entries()) {
      await click("main button", "Add command");
      const row = ".work-launch-row:has(input[placeholder='" + service + "'])";
      await fill(row + " input[placeholder='" + (index === 0 ? "Backend" : "Frontend") + "']", service);
      await fill(row + " input[placeholder='" + service + "']", service);
      if (service === "backend") await fill(row + ' input[placeholder^="e.g. .venv"]', "custom env");
      await fill(row + " textarea", service === "backend" ? "python venv-check.cjs" : "npm run dev --silent");
      assert.equal(await evaluate("document.activeElement === Array.from(document.querySelectorAll('.work-launch-row input[required]')).at(-1)"), true);
    }
    await click("main button", "Save settings");
    await until(() => evaluate("document.querySelector('main [role=status]')?.textContent.includes('saved')"), "saved launch profile");
    const launchProfile = await evaluate("window.api.listProjects().then(rows => rows.find(row => row.id === " + projectId + "))");
    assert.deepEqual(launchProfile.workspace_urls.split("\n"), workspaceLinks);
    assert.equal(launchProfile.launch_commands[0].pythonVenv, "custom env");
    await evaluate("document.querySelector('.work-launch-row:last-child').scrollIntoView({block:'end'})");
    assert.ok(await evaluate("(() => {const toolbar = document.querySelector('.launch-settings-toolbar'); const box = toolbar.getBoundingClientRect(); const pane = document.querySelector('.desktop-content').getBoundingClientRect(); return box.top >= pane.top - 1 && box.bottom <= pane.bottom;})()"));
    await screenshot("launch-settings-updated");
    await writeFile(path.join(root, "package.json"), JSON.stringify({ main: "workspace-probe.cjs" }));
    await writeFile(path.join(root, "workspace-probe.cjs"), "require('node:fs').writeFileSync(require('node:path').join(__dirname, 'workspace-opened.txt'), process.cwd());");
    await click("main button", "Open workspace");
    assert.deepEqual(await evaluate("[...document.querySelectorAll('dialog label.workspace-option span')].map(label => label.textContent)"), ["Cursor", "VS Code", "Antigravity", "File Explorer", "Browser links only"]);
    await click('dialog input[value="cursor"]');
    await click('dialog .work-check input[type=checkbox]');
    await click("dialog button", "Open");
    assert.equal(await until(() => readFile(path.join(root, "workspace-opened.txt"), "utf8").catch(() => ""), "detected editor opening the project folder"), root);
    await rm(path.join(root, "workspace-opened.txt"));
    await click("main button", "Open workspace");
    await click("dialog button", "Add app");
    await fill("dialog input[name=name]", "Local app probe");
    await fill("dialog input[placeholder='Select an .exe or .lnk file']", process.execPath);
    await click("dialog input[name=passFolder]");
    await click("dialog button", "Save app");
    await until(() => evaluate("Boolean(document.querySelector('dialog input[name=workspaceTarget][value^=\"app:\"]'))"), "custom app in chooser");
    await click('button[aria-label="Close dialog"]');
    await click("main button", "Open workspace");
    await until(() => evaluate("Boolean(document.querySelector('dialog input[name=workspaceTarget][value^=\"app:\"]'))"), "saved app available on reopening");
    await click('dialog input[name=workspaceTarget][value^="app:"]');
    await click('dialog .work-check input[type=checkbox]');
    await screenshot("workspace-chooser");
    await click("dialog button", "Open");
    const openedFolder = await until(() => readFile(path.join(root, "workspace-opened.txt"), "utf8").catch(() => ""), "custom app opening the project folder");
    assert.equal(openedFolder, root);

    await click("main button", "Start work");
    const statuses = await until(async () => {
      const rows = await evaluate("window.api.projectCommandStatus(" + projectId + ")");
      if (rows.some((row) => row.state === "failed")) throw new Error(JSON.stringify(rows));
      return rows.length === 2 && rows.every((row) => row.state === "running" && /^(Activated: .+\r?\n)?\d+\s*$/.test(row.output)) ? rows : null;
    }, "two HTTP services starting in their own folders");
    const ports = statuses.map((row) => Number(row.output.trim().split(/\r?\n/).at(-1)));
    for (const [index, port] of ports.entries()) {
      assert.equal(await fetch("http://127.0.0.1:" + port).then((res) => res.text()), statuses[index].name);
    }
    await click("main button", "Start work");
    await delay(350);
    assert.deepEqual(await evaluate("window.api.projectCommandStatus(" + projectId + ")"), statuses, "active commands were not duplicated");
    assert.equal(await evaluate("window.api.getActiveSession().then(session => session.project_id)"), projectId);
    await click("main button", "Stop commands");
    await until(async () => (await evaluate("window.api.projectCommandStatus(" + projectId + ")")).every((row) => row.state === "stopped"), "both command trees stopping");
    for (const port of ports) await assert.rejects(fetch("http://127.0.0.1:" + port));
    await until(() => evaluate("Boolean(document.querySelector('.work-settings-fields:not(:disabled)'))"), "settings unlocked after stop");
    await click("main button", "Add command");
    assert.equal(await evaluate("document.querySelectorAll('.work-launch-row').length"), 3);
    await fill(".work-launch-row:last-child input[placeholder='Frontend']", "Broken service");
    await fill(".work-launch-row:last-child input[placeholder='frontend']", "folder-does-not-exist");
    await fill(".work-launch-row:last-child textarea", "exit 1");
    await click("main button", "Save settings");
    await until(() => evaluate("window.api.listProjects().then(rows => rows.find(row => row.id === " + projectId + ").launch_commands.length === 3)"), "saved error fixture");
    await click("main button", "Start work");
    await until(() => evaluate("document.querySelector('details[open] pre')?.textContent.includes('Working directory does not exist')"), "visible command failure");
    await click(".desktop-sidebar nav button", "Settings");
    await until(() => evaluate("Boolean(document.querySelector('#backup-heading'))"), "backup panel");
    assert.ok(await evaluate("document.querySelector('.backup-panel').textContent.includes('Restore backup')"));
    await click(".backup-panel button", "Connect email");
    assert.ok(await evaluate("Boolean(document.querySelector('dialog input[name=host]'))"));
    await click("dialog button[aria-label='Close dialog']");
    await screenshot("backup-settings");
    await evaluate("Promise.all(["
      + "window.api.createTask({ project_id: " + projectId + ", title: 'Review UI', requested_by: 'ali khan', assigned_to: 'Me', priority: 'low' }),"
      + "window.api.createTask({ project_id: " + projectId + ", title: 'Draft spec', requested_by: 'Sara', assigned_to: 'Hira Ahmed', priority: 'medium' }).then(task => window.api.updateTask(task.id, { status: 'in_progress' })),"
      + "window.api.createTask({ project_id: " + projectId + ", title: 'General housekeeping', priority: 'medium' })])");
    await evaluate("window.api.createProject({ name: 'Second requester project' }).then(project => window.api.createTask({ project_id: project.id, title: 'Other project task', requested_by: 'Ali Khan', assigned_to: 'Me', priority: 'medium' }))");
    const previousPage = await evaluate("performance.timeOrigin");
    await send("Page.reload");
    await until(() => evaluate("performance.timeOrigin !== " + previousPage + " && Boolean(document.querySelector('.desktop-sidebar nav button'))").catch(() => false), "desktop reload after task fixtures");
    await click(".desktop-sidebar nav button", "Task breakdown");
    await heading("Task breakdown");
    await until(() => evaluate("document.querySelector('.breakdown-table')?.textContent.includes('Second requester project')"), "project-specific requester totals");
    await fill('select[aria-label="Filter breakdown by project"]', String(projectId));
    const row = 'Array.from(document.querySelectorAll(".breakdown-table tbody tr")).find(row => row.querySelector(".breakdown-link")?.textContent.toLowerCase() === "ali khan")';
    assert.equal(await evaluate(row + '.querySelector(".breakdown-share strong").textContent'), "50%");
    assert.equal(await evaluate(row + '.querySelector(".breakdown-completed strong").textContent'), "50%");
    assert.deepEqual(await evaluate('Array.from((' + row + ').querySelectorAll(".breakdown-priority")).map(el => el.textContent)'), ["High 50%", "Low 50%"]);
    assert.ok(await evaluate("document.querySelector('.breakdown-table').textContent.includes('Not specified')"));
    await screenshot("task-breakdown");
    await fill('select[aria-label="Filter breakdown by requester"]', "name:ali khan");
    await fill('select[aria-label="Filter breakdown by priority"]', "high");
    assert.equal(await evaluate('document.querySelectorAll(".breakdown-table tbody tr").length'), 1);
    assert.equal(await evaluate(row + '.querySelector(".breakdown-share strong").textContent'), "25%");
    assert.equal(await evaluate(row + '.querySelector(".breakdown-completed strong").textContent'), "100%");
    await click(".breakdown-link");
    await heading(projectName);
    assert.equal(await evaluate('document.querySelector(\'select[aria-label="Filter tasks by requester"]\').value'), "name:ali khan");
    assert.equal(await evaluate('document.querySelector(\'select[aria-label="Filter tasks by priority"]\').value'), "high");
    assert.deepEqual(await evaluate('Array.from(document.querySelectorAll(".task-table tbody .work-task-title > span")).map(el => el.textContent)'), ["Wire up both services"]);
    await click("main button", "Task breakdown");
    await heading("Task breakdown");
    assert.equal(await evaluate('document.querySelector(\'select[aria-label="Filter breakdown by requester"]\').value'), "name:ali khan");

    await fill('select[aria-label="Filter breakdown by requester"]', "");
    await fill('select[aria-label="Filter breakdown by priority"]', "");
    await click(".breakdown-group button", "By assignee");
    await fill('select[aria-label="Filter breakdown by assignee"]', "name:me");
    const mine = 'Array.from(document.querySelectorAll(".breakdown-table tbody tr")).find(row => row.querySelector(".breakdown-link")?.textContent === "Me")';
    assert.equal(await evaluate(mine + '.querySelector(".breakdown-pending").textContent.trim()'), "1");
    assert.equal(await evaluate(mine + '.querySelector(".breakdown-completed").textContent.trim()'), "50%1 of 2 done");
    await screenshot("assignee-breakdown");
    await click(".breakdown-pending button");
    await heading(projectName);
    assert.equal(await evaluate('document.querySelector(\'select[aria-label="Filter tasks by assignee"]\').value'), "name:me");
    assert.equal(await evaluate('document.querySelector(\'select[aria-label="Task status"]\').value'), "pending");
    assert.deepEqual(await evaluate('Array.from(document.querySelectorAll(".task-table tbody .work-task-title > span")).map(el => el.textContent)'), ["Review UI"]);
    await click('main button[aria-label="Mark task done"]');
    await until(() => evaluate('document.querySelectorAll(".task-table tbody tr").length === 0'), "pending assignee list updated on completion");
    await click("main button", "Task breakdown");
    await heading("Task breakdown");
    assert.equal(await evaluate('document.querySelector(".breakdown-group button[aria-pressed=true]").textContent'), "By assignee");
    assert.equal(await evaluate(mine + '.querySelector(".breakdown-pending").textContent.trim()'), "0");
    assert.equal(await evaluate(mine + '.querySelector(".breakdown-completed").textContent.trim()'), "100%2 of 2 done");
    await click(".breakdown-completed button");
    await heading(projectName);
    assert.equal(await evaluate('document.querySelector(\'select[aria-label="Task status"]\').value'), "done");
    await click(".work-task-title > span", "Review UI");
    assert.equal(await evaluate("document.querySelector('dialog input[name=requested_by]').value"), "ali khan");
    await fill("dialog input[name=assigned_to]", "Hira Ahmed");
    await click("dialog button", "Save task");
    await until(() => evaluate('!document.querySelector("dialog[open]") && document.querySelectorAll(".task-table tbody tr").length === 1'), "reassignment updates filtered tasks");
    await click("main button", "Task breakdown");
    await heading("Task breakdown");
    await fill('select[aria-label="Filter breakdown by assignee"]', "name:hira ahmed");
    assert.equal(await evaluate('document.querySelector(".breakdown-pending").textContent.trim()'), "1");
    assert.equal(await evaluate('document.querySelector(".breakdown-completed").textContent.trim()'), "50%1 of 2 done");
    const otherProjectId = await evaluate("window.api.listProjects().then(projects => projects.find(project => project.name === 'Second requester project').id)");
    const dueDates = await evaluate("(" + (() => {
      const date = new Date();
      const format = (value) => [value.getFullYear(), String(value.getMonth() + 1).padStart(2, "0"), String(value.getDate()).padStart(2, "0")].join("-");
      const latest = format(date);
      date.setDate(date.getDate() - 1);
      const previous = format(date);
      date.setDate(date.getDate() + 2);
      return { today: latest, yesterday: previous, tomorrow: format(date) };
    }) + ")()");
    const dashboardFixtures = [
      { project_id: projectId, title: "My due today", assigned_to: "Me", scheduled_date: dueDates.today, priority: "high", work_order: 2 },
      { project_id: otherProjectId, title: "My overdue work", assigned_to: "mE", scheduled_date: dueDates.yesterday, priority: "high" },
      { project_id: otherProjectId, title: "Unassigned due today", scheduled_date: dueDates.today, work_order: 1 },
      { project_id: projectId, title: "Someone else's due work", assigned_to: "Hira Ahmed", scheduled_date: dueDates.yesterday },
      { project_id: projectId, title: "My future work", assigned_to: "Me", scheduled_date: dueDates.tomorrow },
      { project_id: projectId, title: "My unscheduled work", assigned_to: "Me" },
      { project_id: projectId, title: "Already finished", assigned_to: "Me", scheduled_date: dueDates.today },
      { project_id: otherProjectId, title: "Postpone overdue review", assigned_to: "Me", scheduled_date: dueDates.yesterday },
      { project_id: projectId, title: "Reschedule overdue draft", assigned_to: "Me", scheduled_date: dueDates.yesterday, priority: "low" },
    ];
    await evaluate("(" + (async (fixtures) => {
      const created = await Promise.all(fixtures.map((input) => window.api.createTask(input)));
      await window.api.updateTask(created[1].id, { status: "in_progress" });
      await window.api.updateTask(created[6].id, { status: "done" });
      await window.api.updateTask(created[7].id, { status: "in_progress" });
    }) + ")(" + JSON.stringify(dashboardFixtures) + ")");
    const previousDashboardPage = await evaluate("performance.timeOrigin");
    await send("Page.reload");
    await until(() => evaluate("performance.timeOrigin !== " + previousDashboardPage + " && Boolean(document.querySelector('.dashboard-tabs'))").catch(() => false), "dashboard reload");
    await click(".dashboard-tabs button", "My Tasks");
    await heading("My Tasks");
    const myTaskTitles = (kind) => evaluate("Array.from(document.querySelectorAll('.my-task-list." + kind + " .my-task-open span:first-child')).map(node => node.textContent)");
    await until(async () => (await myTaskTitles("today")).length === 2, "today's tasks from multiple projects");
    assert.deepEqual(await myTaskTitles("today"), ["Unassigned due today", "My due today"]);
    assert.deepEqual(await myTaskTitles("overdue"), ["My overdue work", "Postpone overdue review", "Reschedule overdue draft"]);
    assert.ok(await evaluate("document.querySelector('.my-task-list.overdue').textContent.includes('Second requester project')"));
    assert.ok(await evaluate("document.querySelector('.my-task-list.overdue').textContent.includes('In progress')"));
    const dragTask = (sourceName, targetName, after) => evaluate("(" + (({ sourceName, targetName, after }) => {
      const handles = Array.from(document.querySelectorAll(".task-reorder-handle"));
      const source = handles.find((button) => button.getAttribute("aria-label") === "Reorder " + sourceName);
      const target = handles.find((button) => button.getAttribute("aria-label") === "Reorder " + targetName).closest(".my-task-row, .task-table tr");
      const bounds = target.getBoundingClientRect();
      const input = { bubbles: true, cancelable: true, dataTransfer: new DataTransfer(), clientY: after ? bounds.bottom - 3 : bounds.top + 3 };
      source.dispatchEvent(new DragEvent("dragstart", input));
      target.dispatchEvent(new DragEvent("dragover", input));
      target.dispatchEvent(new DragEvent("drop", input));
      source.dispatchEvent(new DragEvent("dragend", input));
    }) + ")(" + JSON.stringify({ sourceName, targetName, after }) + ")");
    const workOrderFor = (title) => evaluate("window.api.listTasks().then(tasks => tasks.find(task => task.title === " + JSON.stringify(title) + ").work_order)");
    const badgeOrder = (kind) => evaluate("Array.from(document.querySelectorAll('.my-task-list." + kind + " .task-order-badge')).map(node => node.textContent)");

    await dragTask("My due today", "Unassigned due today", false);
    await until(async () => (await myTaskTitles("today"))[0] === "My due today", "drag a Today task above its neighbor");
    assert.deepEqual(await badgeOrder("today"), ["#1", "#2"]);
    assert.equal(await workOrderFor("My due today"), 1);
    assert.equal(await workOrderFor("Unassigned due today"), 2);
    assert.equal(await workOrderFor("My overdue work"), null);
    await dragTask("My due today", "My overdue work", true);
    assert.deepEqual(await myTaskTitles("today"), ["My due today", "Unassigned due today"]);

    const orderedDashboardPage = await evaluate("performance.timeOrigin");
    await send("Page.reload");
    await until(() => evaluate("performance.timeOrigin !== " + orderedDashboardPage + " && Boolean(document.querySelector('.dashboard-tabs'))").catch(() => false), "reload after dragging tasks");
    await click(".dashboard-tabs button", "My Tasks");
    await until(async () => (await myTaskTitles("today")).length === 2, "reordered tasks load again");
    assert.deepEqual(await myTaskTitles("today"), ["My due today", "Unassigned due today"]);
    await evaluate("document.querySelector('.task-reorder-handle[aria-label=\"Reorder My due today\"]').focus()");
    await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowDown", code: "ArrowDown", windowsVirtualKeyCode: 40 });
    await until(async () => (await myTaskTitles("today"))[0] === "Unassigned due today", "use arrow keys on the handle to move a task down");
    await until(() => evaluate("document.querySelector('.task-reorder-handle[aria-label=\"Reorder My due today\"]')?.getAttribute('aria-disabled') === 'false'"), "keyboard reorder finishes saving");
    await screenshot("dashboard-my-tasks");
    await click(".my-tasks-toggle input");
    assert.deepEqual(await myTaskTitles("today"), ["My due today"]);
    await click(".my-task-list.overdue .my-task-open span:first-child", "My overdue work");
    await heading("Second requester project");
    await until(() => evaluate("document.querySelector('dialog input[name=title]')?.value === 'My overdue work'"), "open overdue task from dashboard");
    await click("dialog button[aria-label='Close dialog']");
    await click(".desktop-sidebar nav button", "Dashboard");
    await click(".dashboard-tabs button", "My Tasks");
    assert.equal(await evaluate("document.querySelector('.my-tasks-toggle input').checked"), false);
    await click('.my-tasks button[aria-label="Move Postpone overdue review to tomorrow"]');
    await until(async () => !(await myTaskTitles("overdue")).includes("Postpone overdue review") &&
      await evaluate("document.querySelector('.my-tasks-success')?.textContent.includes('tomorrow')"), "move an overdue task to tomorrow with one click");
    const postponed = await evaluate("window.api.listTasks().then(tasks => tasks.find(task => task.title === 'Postpone overdue review'))");
    assert.equal(postponed.scheduled_date, dueDates.tomorrow);
    assert.equal(postponed.status, "in_progress");

    await click('.my-tasks button[aria-label="Change due date for Reschedule overdue draft"]');
    await fill('dialog input[name="scheduled_date"]', dueDates.today);
    await click('dialog button', "Save date");
    await until(async () => (await myTaskTitles("today")).includes("Reschedule overdue draft") &&
      !(await myTaskTitles("overdue")).includes("Reschedule overdue draft"), "pick a due date from My Tasks");
    const rescheduled = await evaluate("window.api.listTasks().then(tasks => tasks.find(task => task.title === 'Reschedule overdue draft'))");
    assert.equal(rescheduled.scheduled_date, dueDates.today);
    assert.equal(rescheduled.status, "todo");
    await click('.my-tasks button[aria-label="Complete My due today"]');
    await until(async () => !(await myTaskTitles("today")).includes("My due today") && await evaluate("document.querySelector('.my-tasks-success')?.textContent.includes('My due today')"), "complete today's task from dashboard");
    await click('.my-tasks button[aria-label="Complete My overdue work"]');
    await until(async () => !(await myTaskTitles("overdue")).length && await evaluate("document.querySelector('.my-tasks-success')?.textContent.includes('My overdue work')"), "complete overdue task from dashboard");
    assert.deepEqual(await evaluate("window.api.listTasks().then(tasks => tasks.filter(task => ['My due today', 'My overdue work'].includes(task.title)).map(task => task.status))"), ["done", "done"]);
    await click(".my-tasks-toggle input");
    assert.deepEqual(await myTaskTitles("today"), ["Unassigned due today", "Reschedule overdue draft"]);
    await click('.my-task-list.today button[aria-label="Move Reschedule overdue draft to tomorrow"]');
    await until(async () => !(await myTaskTitles("today")).includes("Reschedule overdue draft") &&
      await evaluate("document.querySelector('.my-tasks-success')?.textContent.includes('tomorrow')"), "move a Today task to tomorrow with one click");
    await click('.my-task-list.today button[aria-label="Change due date for Unassigned due today"]');
    await fill('dialog input[name="scheduled_date"]', dueDates.yesterday);
    await click('dialog button', "Save date");
    await until(async () => !(await myTaskTitles("today")).length &&
      (await myTaskTitles("overdue")).includes("Unassigned due today"), "change a Today task date");
    const taskDates = await evaluate("window.api.listTasks().then(tasks => Object.fromEntries(tasks.filter(task => ['Reschedule overdue draft', 'Unassigned due today'].includes(task.title)).map(task => [task.title, [task.scheduled_date, task.status]])))");
    assert.deepEqual(taskDates, { "Reschedule overdue draft": [dueDates.tomorrow, "todo"], "Unassigned due today": [dueDates.yesterday, "todo"] });

    const repin = async () => {
      await evaluate("window.api.pinTask(" + originalTask + ")");
      const target = await until(async () => (await findPins())[0], "pinned task reopens");
      pin = await attachDebugger(target.webSocketDebuggerUrl, pageErrors);
      pinSockets.push(pin.socket);
      await until(() => pin.evaluate("Boolean(document.querySelector('.task-image-tile'))"), "pinned attachments are visible");
    };
    await repin();
    await until(restoredPreview, "re-pinning automatically opens the last viewed image");
    await navigatePreview("Next");
    await until(() => matchesPreview("clipboard-error.png", secondPreview), "second image keeps its own view after re-pinning");
    await pin.evaluate("document.querySelector('.task-image-stage').scrollTo(72, 54)");
    const beforeResize = await previewState();
    assert.notEqual(beforeResize.x, secondPreview.x, "change pan without leaving the active image");

    const restartTask = await evaluate("window.api.createTask({ project_id: " + projectId + ", title: 'Restore this pin' })");
    const mainPinTarget = (await findPins())[0];
    const restartPin = await openOtherPin(restartTask, [mainPinTarget.id]);
    const pinBounds = (connection) => connection.evaluate("[screenX, screenY, innerWidth, innerHeight]");
    const initialBounds = [await pinBounds(pin), await pinBounds(restartPin.connection)];
    const positionAndResizePins = [
      "Add-Type -TypeDefinition @'",
      "using System;",
      "using System.Runtime.InteropServices;",
      "using System.Text;",
      "public static class PinPositionTest {",
      "  public delegate bool Callback(IntPtr window, IntPtr ignored);",
      "  [DllImport(\"user32.dll\")] public static extern bool EnumWindows(Callback callback, IntPtr ignored);",
      "  [DllImport(\"user32.dll\")] public static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);",
      "  [DllImport(\"user32.dll\", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr window, StringBuilder title, int count);",
      "  [DllImport(\"user32.dll\")] public static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int cx, int cy, uint flags);",
      "  [DllImport(\"user32.dll\")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);",
      "  public static int Move(uint processId) {",
      "    SetThreadDpiAwarenessContext(new IntPtr(-4));",
      "    int index = 0;",
      "    EnumWindows((IntPtr window, IntPtr ignored) => {",
      "      uint pid; GetWindowThreadProcessId(window, out pid);",
      "      var title = new StringBuilder(256); GetWindowText(window, title, title.Capacity);",
      "      if (pid == processId && title.ToString() == \"Pinned task\" && SetWindowPos(window, IntPtr.Zero, 110 + 390 * index, 107 + 80 * index, 515 - 70 * index, 455 - 70 * index, 0x0014)) index++;",
      "      return true;",
      "    }, IntPtr.Zero);",
      "    return index;",
      "  }",
      "}",
      "'@",
      "if ([PinPositionTest]::Move(" + browser.pid + ") -ne 2) { exit 1 }",
    ].join("\n");
    await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(positionAndResizePins, "utf16le").toString("base64")], { windowsHide: true });
    const movedAndResized = async (connection, initial) => {
      const [x, y, width, height] = await pinBounds(connection);
      return x !== initial[0] && y !== initial[1] && width !== initial[2] && height !== initial[3];
    };
    await until(async () => await movedAndResized(pin, initialBounds[0]) &&
      await movedAndResized(restartPin.connection, initialBounds[1]), "both pins are moved and resized");
    const primaryBounds = await pinBounds(pin);
    const secondaryBounds = await pinBounds(restartPin.connection);
    assert.notDeepEqual(primaryBounds.slice(2), secondaryBounds.slice(2), "pins have different custom sizes");
    const beforeRestart = await previewState();

    const endpoint = await fetch("http://127.0.0.1:" + port + "/json/version").then((response) => response.json());
    const browserSocket = new WebSocket(endpoint.webSocketDebuggerUrl);
    await once(browserSocket, "open");
    const exited = once(browser, "exit");
    browserSocket.send(JSON.stringify({ id: 1, method: "Browser.close" }));
    await Promise.race([exited, delay(15000).then(() => { throw new Error("Electron did not exit"); })]);
    const dbPath = path.join(profile, "daily_routine.sqlite");
    const SQL = await require("sql.js")();
    const history = new SQL.Database(await readFile(dbPath));
    history.run("UPDATE tasks SET completed_at = ? WHERE title = ?", [
      new Date(dueDates.yesterday + "T23:45:00").toISOString(), "My overdue work",
    ]);
    await writeFile(dbPath, history.export());
    history.close();
    await rm(path.join(profile, "DevToolsActivePort"), { force: true });
    browser = startBrowser();
    port = await debuggingPort();
    const restarted = await attachDebugger((await rendererPage(port)).webSocketDebuggerUrl, pageErrors);
    socket = restarted.socket;
    evaluate = restarted.evaluate;

    await until(() => evaluate("Boolean(document.querySelector('.task-performance-summary strong'))"), "task performance loads");
    const readCardTotals = () => evaluate("Array.from(document.querySelectorAll('.task-performance-summary strong')).map(node => Number(node.textContent))");
    const todaySummary = await evaluate("window.api.getDailySummary(" + JSON.stringify(dueDates.today) + ")");
    const expectedToday = todaySummary.completed_tasks.length;
    assert.ok(expectedToday > 1);
    await until(async () => {
      const [today, yesterday, week] = await readCardTotals();
      return today === expectedToday && yesterday === 1 && week === today + yesterday;
    }, "dashboard counts actual completions across local days");
    await fill('select[aria-label="Filter task performance by project"]', String(otherProjectId));
    assert.deepEqual(await readCardTotals(), [0, 1, 1]);
    await evaluate("window.capturePerformanceCsv = null; const captureBlob = URL.createObjectURL; URL.createObjectURL = (blob) => { if (blob.type.startsWith('text/csv')) window.capturePerformanceCsv = blob.text(); return captureBlob.call(URL, blob); }; document.addEventListener('click', event => { if (event.target instanceof HTMLAnchorElement && event.target.download.endsWith('.csv')) event.preventDefault(); }, true); void 0;");
    await click(".task-performance button", "Export CSV");
    const csv = await evaluate("window.capturePerformanceCsv");
    assert.ok(csv.includes('"Daily total","Second requester project"'));
    assert.ok(csv.includes('"Completed task","Second requester project","My overdue work"'));
    assert.ok(!csv.includes("My due today"), "CSV respects the selected project filter");

    const restoredTargets = await until(async () => {
      const targets = await findPins();
      return targets.length === 2 && targets;
    }, "both open pins restore automatically and closed pins stay closed");
    const byTitle = new Map();
    for (const target of restoredTargets) {
      const connection = await attachDebugger(target.webSocketDebuggerUrl, pageErrors);
      pinSockets.push(connection.socket);
      const title = await until(() => connection.evaluate("document.querySelector('h1')?.textContent"), "restored pin title");
      byTitle.set(title, connection);
    }
    pin = byTitle.get("Wire up both services");
    const restoredSecondPin = byTitle.get("Restore this pin");
    assert.ok(pin && restoredSecondPin);
    // Windows can round physical coordinates when converting them to logical pixels.
    const boundsMatch = async (connection, expected) =>
      (await pinBounds(connection)).every((coordinate, index) => Math.abs(coordinate - expected[index]) <= 2);
    await until(() => boundsMatch(pin, primaryBounds), "first pin returns to its custom size and screen position");
    await until(() => boundsMatch(restoredSecondPin, secondaryBounds), "second pin returns to its custom size and screen position");
    await until(() => matchesPreview("clipboard-error.png", beforeRestart), "automatically restored pin opens its last image with its saved view");
    await restoredSecondPin.evaluate("document.querySelector('button[aria-label=\"Close pinned task\"]').click()");
    await until(async () => (await findPins()).length === 1, "close the second restored pin");
    await navigatePreview("Previous");
    await until(restoredPreview, "first image remains independent after app restart");
    await doubleClickPreview();
    await until(() => matchesPreview("request-error.png", fullscreenPreview), "fullscreen view also restores after app restart");
    await doubleClickPreview();
    await until(restoredPreview, "fullscreen exit restores the persistent compact view");
    await pin.evaluate("document.querySelector('.task-image-preview button[aria-label=\"Close dialog\"]').click()");
    const taskWithImages = await evaluate("window.api.listTasks().then(tasks => tasks.find(task => task.id === " + originalTask + "))");
    await evaluate("window.api.updateTask(" + originalTask + ", {}, { add: [], remove: " + JSON.stringify([taskWithImages.images.find((image) => image.name === "request-error.png").id]) + " })");
    await pin.evaluate("document.querySelector('button[aria-label=\"Close pinned task\"]').click()");
    await until(async () => !(await findPins()).length, "close the pin after removing the last viewed image");
    await repin();
    assert.equal(await pin.evaluate("Boolean(document.querySelector('.task-image-preview[open]'))"), false, "a removed image leaves the task gallery open");
    await pin.evaluate("document.querySelector('button[aria-label=\"Open task in project\"]').click()");
    await until(() => evaluate("document.visibilityState === 'visible'"), "show the native main window for the drag scroll test");
    await evaluate("(" + (async (today) => {
      const project = await window.api.createProject({ name: "Project reorder test" });
      const inputs = [
        { title: "Shared order A", scheduled_date: today, assigned_to: "Me" },
        { title: "Hidden project task" },
        { title: "Shared order B", scheduled_date: today, assigned_to: "Me" },
      ];
      for (let index = 1; index <= 15; index++) inputs.push({ title: "Pagination fixture " + index });
      await Promise.all(inputs.map((task, index) => window.api.createTask({ ...task, project_id: project.id, work_order: index + 1 })));
    }) + ")(" + JSON.stringify(dueDates.today) + ")");
    const beforeProjectReload = await evaluate("performance.timeOrigin");
    await restarted.send("Page.reload");
    await until(() => evaluate("performance.timeOrigin !== " + beforeProjectReload + " && Boolean(document.querySelector('.dashboard-tabs'))").catch(() => false), "load the project reorder fixtures");
    await click(".desktop-sidebar nav button", "Projects");
    await click('button[title="Open Project reorder test"]');
    await heading("Project reorder test");
    const projectOrder = () => evaluate("Array.from(document.querySelectorAll('.task-table tr:not([aria-hidden=true]) .work-task-title span')).map(node => node.textContent)");
    assert.deepEqual((await projectOrder()).slice(0, 3), ["Shared order A", "Hidden project task", "Shared order B"]);
    await fill('input[aria-label="Search tasks"]', "Shared order");
    assert.deepEqual(await projectOrder(), ["Shared order A", "Shared order B"]);
    await dragTask("Shared order B", "Shared order A", false);
    await until(() => evaluate("document.querySelector('.task-table tr td .task-order-badge')?.textContent === '#1' && document.querySelector('.task-table .work-task-title span')?.textContent === 'Shared order B'"), "project drag saves new ranks");
    await fill('input[aria-label="Search tasks"]', "");
    assert.deepEqual((await projectOrder()).slice(0, 3), ["Shared order B", "Hidden project task", "Shared order A"]);
    assert.equal(await workOrderFor("Shared order B"), 1);
    assert.equal(await workOrderFor("Hidden project task"), 2);
    assert.equal(await workOrderFor("Shared order A"), 3);
    const dragToPage = (taskTitle, buttonText) => evaluate("(" + (({ taskTitle, buttonText }) => {
      const handle = Array.from(document.querySelectorAll(".task-table .task-reorder-handle"))
        .find((button) => button.getAttribute("aria-label") === "Reorder " + taskTitle);
      const target = Array.from(document.querySelectorAll(".task-pagination button"))
        .find((button) => button.textContent.trim() === buttonText);
      if (!handle || !target || target.disabled) return false;
      const input = { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() };
      handle.dispatchEvent(new DragEvent("dragstart", input));
      const accepted = !target.dispatchEvent(new DragEvent("dragover", input));
      target.dispatchEvent(new DragEvent("drop", input));
      handle.dispatchEvent(new DragEvent("dragend", input));
      return accepted;
    }) + ")(" + JSON.stringify({ taskTitle, buttonText }) + ")");
    assert.equal(await dragToPage("Shared order B", "Next"), true);
    await until(async () => (await projectOrder())[0] === "Shared order B" &&
      await evaluate("document.querySelector('.task-pagination').textContent.includes('Page 2 of 2')"),
      "drop on Next to move a task onto page two");
    assert.equal(await workOrderFor("Shared order B"), 16);
    await until(() => evaluate("document.querySelector('.task-pagination button:not(:disabled)')?.textContent === 'Previous'"), "page two reorder finishes saving");

    assert.equal(await dragToPage("Shared order B", "Previous"), true);
    await until(async () => (await projectOrder()).at(-1) === "Shared order B" &&
      await evaluate("document.querySelector('.task-pagination').textContent.includes('Page 1 of 2')"),
      "drop on Previous to move a task back onto page one");
    assert.equal(await workOrderFor("Shared order B"), 15);
    assert.equal(await workOrderFor("Shared order A"), 2);
    assert.equal(await workOrderFor("Hidden project task"), 1);
    const hoverPage = (buttonText) => evaluate("(" + ((buttonText) => {
      const handle = document.querySelector('.task-table .task-reorder-handle[aria-label="Reorder Shared order B"]');
      const target = Array.from(document.querySelectorAll(".task-pagination button"))
        .find((button) => button.textContent.trim() === buttonText);
      const input = { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() };
      window.pageDrag = { handle, target, input };
      handle.dispatchEvent(new DragEvent("dragstart", input));
      return !target.dispatchEvent(new DragEvent("dragover", input));
    }) + ")(" + JSON.stringify(buttonText) + ")");
    const pageNumber = () => evaluate("document.querySelector('.task-pagination').textContent.match(/Page ([0-9]+)/)[1]");
    const dropOnRow = (title, after) => evaluate("(" + (({ title, after }) => {
      const { handle, input } = window.pageDrag;
      if (!handle.isConnected) throw new Error("Page change removed the native drag source");
      const target = Array.from(document.querySelectorAll(".task-reorder-handle"))
        .find((button) => button.getAttribute("aria-label") === "Reorder " + title).closest("[data-task-id]");
      const bounds = target.getBoundingClientRect();
      const result = { ...input, clientY: after ? bounds.bottom - 2 : bounds.top + 2 };
      target.dispatchEvent(new DragEvent("dragover", result));
      target.dispatchEvent(new DragEvent("drop", result));
      handle.dispatchEvent(new DragEvent("dragend", input));
    }) + ")(" + JSON.stringify({ title, after }) + ")");

    await until(() => evaluate("!document.querySelector('.task-pagination button:nth-of-type(2)').disabled"), "the page-one move finishes saving");
    assert.equal(await hoverPage("Next"), true);
    await evaluate("window.pageDrag.target.dispatchEvent(new DragEvent('dragleave', window.pageDrag.input))");
    await delay(750);
    assert.equal(await pageNumber(), "1", "leaving a page control cancels the hover timer");
    await evaluate("window.pageDrag.handle.dispatchEvent(new DragEvent('dragend', window.pageDrag.input))");
    assert.equal(await hoverPage("Next"), true);
    await until(async () => await pageNumber() === "2", "hover on Next opens page two during the drag");
    assert.equal(await workOrderFor("Shared order B"), 15, "hovering alone does not save a move");
    await dropOnRow("Pagination fixture 14", true);
    await until(async () => (await projectOrder()).join("|") === "Pagination fixture 14|Shared order B|Pagination fixture 15", "drop below a row on page two");
    assert.equal(await workOrderFor("Shared order B"), 17);
    await until(() => evaluate("!document.querySelector('.task-pagination button:nth-of-type(1)').disabled"), "the page-two move finishes saving");

    assert.equal(await hoverPage("Previous"), true);
    await until(async () => await pageNumber() === "1", "hover on Previous opens page one during the drag");
    assert.equal(await workOrderFor("Shared order B"), 17, "hovering back keeps the saved work order until drop");
    await dropOnRow("Shared order A", false);
    await until(async () => (await projectOrder()).slice(0, 3).join("|") === "Hidden project task|Shared order B|Shared order A", "drop above a row on page one");
    assert.equal(await workOrderFor("Shared order B"), 2);
    assert.equal(await workOrderFor("Shared order A"), 3);
    await until(() => evaluate("document.querySelector('.task-table [aria-label=\"Reorder Shared order A\"]').draggable"), "previous move finishes saving before edge dragging");
    await restarted.send("Page.bringToFront");
    const readTaskScroll = () => evaluate("document.querySelector('.desktop-content').scrollTop");
    await evaluate("document.querySelector('.desktop-content').style.maxHeight = '480px'");
    const edgeDrag = (direction, selector = ".project-task-panel") => evaluate("(" + (({ direction, selector }) => {
      const pane = document.querySelector(".desktop-content");
      const panel = document.querySelector(selector);
      const viewport = pane.getBoundingClientRect();
      const bounds = panel.getBoundingClientRect();
      const pager = panel.querySelector(".task-pagination")?.getBoundingClientRect();
      const top = Math.max(bounds.top, viewport.top);
      const bottom = Math.min(bounds.bottom, viewport.bottom, pager?.top ?? Infinity);
      const y = direction === "up" ? top + 9 : direction === "down" ? bottom - 9 : (top + bottom) / 2;
      const x = bounds.left + 118;
      const target = document.elementFromPoint(x, y);
      if (!panel.contains(target)) return false;
      target.dispatchEvent(new DragEvent("dragover", { ...window.pageDrag.input, clientX: x, clientY: y }));
      return true;
    }) + ")(" + JSON.stringify({ direction, selector }) + ")");
    await evaluate("document.querySelector('.project-task-panel').scrollIntoView({ block: 'start' });");
    assert.equal(await evaluate("(() => { const handle = document.querySelector('.task-table [aria-label=\"Reorder Shared order A\"]'); const input = { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() }; window.pageDrag = { handle, input }; return handle.dispatchEvent(new DragEvent('dragstart', input)); })()"), true);
    const beforeEdgeScroll = await readTaskScroll();
    assert.equal(await edgeDrag("down"), true);
    await until(async () => await readTaskScroll() > beforeEdgeScroll + 60, "dragging near the lower edge scrolls the task list");
    assert.equal(await edgeDrag("middle"), true);
    await delay(80);
    const stoppedPosition = await readTaskScroll();
    await delay(120);
    assert.equal(await readTaskScroll(), stoppedPosition, "auto-scroll stops when the pointer leaves the edge");
    assert.equal(await workOrderFor("Shared order A"), 3, "scrolling does not commit an order change");
    assert.equal(await edgeDrag("up"), true);
    await until(async () => await readTaskScroll() < stoppedPosition - 35, "dragging near the upper edge scrolls the task list back up");
    assert.equal(await edgeDrag("down"), true);
    await until(async () => await readTaskScroll() > stoppedPosition, "scroll back toward a later drop target");
    await dropOnRow("Pagination fixture 9", true);
    await until(async () => await workOrderFor("Shared order A") === 12, "dropping after auto-scroll saves the precise task order");
    await click(".desktop-sidebar nav button", "Dashboard");
    await click(".dashboard-tabs button", "My Tasks");
    await until(async () => (await myTaskTitles("today")).includes("Shared order A"), "reordered project tasks appear in My Tasks");
    assert.deepEqual((await myTaskTitles("today")).filter((title) => title.startsWith("Shared order")), ["Shared order B", "Shared order A"]);
    const sharedBadges = await evaluate("Array.from(document.querySelectorAll('.my-task-list.today .my-task-open')).filter(node => node.firstElementChild.textContent.startsWith('Shared order')).map(node => node.querySelector('.task-order-badge').textContent)");
    assert.deepEqual(sharedBadges, ["#2", "#12"]);

    await evaluate("(" + (async ({ projectId, today, yesterday }) => {
      for (const [kind, date] of [["today", today], ["overdue", yesterday]]) {
        for (let index = 1; index <= 18; index++) {
          await window.api.createTask({
            project_id: projectId, title: "Edge scroll " + kind + " " + index, scheduled_date: date,
            assigned_to: "Me", work_order: 100 + index,
          });
        }
      }
    }) + ")(" + JSON.stringify({ projectId, today: dueDates.today, yesterday: dueDates.yesterday }) + ")");
    const beforeMyTasksReload = await evaluate("performance.timeOrigin");
    await restarted.send("Page.reload");
    await until(() => evaluate("performance.timeOrigin !== " + beforeMyTasksReload + " && Boolean(document.querySelector('.dashboard-tabs'))").catch(() => false), "load long Today and Overdue lists");
    await click(".dashboard-tabs button", "My Tasks");
    await evaluate("document.querySelector('.desktop-content').style.maxHeight = '480px'");

    for (const kind of ["today", "overdue"]) {
      const panel = ".my-task-list." + kind;
      const dragged = "Edge scroll " + kind + " 1";
      const target = "Edge scroll " + kind + " 10";
      const before = await until(async () => {
        const titles = await myTaskTitles(kind);
        return titles.includes(target) && titles;
      }, kind + " tasks load");
      const expectedOrder = before.indexOf(target) + 1;
      assert.ok(before.indexOf(dragged) < before.indexOf(target));
      await evaluate("(" + (({ panel, dragged }) => {
        document.querySelector(panel).scrollIntoView({ block: "start" });
        const handle = Array.from(document.querySelectorAll(panel + " .task-reorder-handle"))
          .find((button) => button.getAttribute("aria-label") === "Reorder " + dragged);
        const input = { bubbles: true, cancelable: true, dataTransfer: new DataTransfer() };
        window.pageDrag = { handle, input };
        handle.dispatchEvent(new DragEvent("dragstart", input));
      }) + ")(" + JSON.stringify({ panel, dragged }) + ")");

      const start = await readTaskScroll();
      assert.equal(await edgeDrag("down", panel), true);
      await until(async () => await readTaskScroll() > start + 75, kind + " scrolls down while dragging");
      const bottom = await readTaskScroll();
      assert.equal(await edgeDrag("up", panel), true);
      await until(async () => await readTaskScroll() < bottom - 40, kind + " scrolls back up while dragging");
      assert.equal(await edgeDrag("middle", panel), true);
      assert.equal(await workOrderFor(dragged), 101, kind + " work order is unchanged until drop");
      await dropOnRow(target, true);
      await until(async () => {
        const titles = await myTaskTitles(kind);
        return titles[expectedOrder - 2] === target && titles[expectedOrder - 1] === dragged;
      }, kind + " drop reorders tasks after scrolling");
      assert.equal(await workOrderFor(dragged), expectedOrder);
      await until(() => evaluate("document.querySelector(" + JSON.stringify(panel + " .task-reorder-handle") + ").draggable"), kind + " saved order finishes updating");
    }

    const dragBetweenLists = (from, destination, sourceName, targetName, after = false) => evaluate("(" + (({ from, destination, sourceName, targetName, after }) => {
      const source = Array.from(document.querySelectorAll(".my-task-list." + from + " .task-reorder-handle"))
        .find((button) => button.getAttribute("aria-label") === "Reorder " + sourceName);
      const target = targetName
        ? Array.from(document.querySelectorAll(".my-task-list." + destination + " .task-reorder-handle"))
          .find((button) => button.getAttribute("aria-label") === "Reorder " + targetName)?.closest("li")
        : document.querySelector(".my-task-list." + destination + " .my-task-empty");
      if (!source || !target) return false;
      const bounds = target.getBoundingClientRect();
      const input = { bubbles: true, cancelable: true, dataTransfer: new DataTransfer(), clientY: after ? bounds.bottom - 3 : bounds.top + 3 };
      source.dispatchEvent(new DragEvent("dragstart", input));
      const accepted = !target.dispatchEvent(new DragEvent("dragover", input));
      target.dispatchEvent(new DragEvent("drop", input));
      source.dispatchEvent(new DragEvent("dragend", input));
      return accepted;
    }) + ")(" + JSON.stringify({ from, destination, sourceName, targetName, after }) + ")");
    const dueDateFor = (title) => evaluate("window.api.listTasks().then(tasks => tasks.find(task => task.title === " + JSON.stringify(title) + ").scheduled_date)");
    const assertMoveToToday = async (source, target, after, from = "overdue") => {
      const todayBefore = await myTaskTitles("today");
      const targetIndex = todayBefore.indexOf(target);
      assert.ok(targetIndex >= 0);
      const index = targetIndex + Number(after);
      assert.equal(await dragBetweenLists(from, "today", source, target, after), true);
      await until(async () => (await myTaskTitles("today"))[index] === source && !(await myTaskTitles(from)).includes(source), from + " task lands at the selected Today position");
      assert.equal(await dueDateFor(source), dueDates.today);
      assert.equal(await workOrderFor(source), index + 1);
      await until(() => evaluate("document.querySelector('.my-task-list.today .task-reorder-handle').draggable"), "the Today move finishes saving");
    };
    await assertMoveToToday("Edge scroll overdue 4", "Edge scroll today 8", false);
    await assertMoveToToday("Edge scroll overdue 5", "Edge scroll today 8", true);

    const assertMoveToTomorrow = async (from, source, after) => {
      const target = "My future work";
      const listed = await myTaskTitles("tomorrow");
      const targetIndex = listed.indexOf(target);
      assert.ok(targetIndex >= 0, "existing tasks due tomorrow appear in the Tomorrow section");
      const index = targetIndex + Number(after);
      assert.equal(await dragBetweenLists(from, "tomorrow", source, target, after), true);
      await until(async () => (await myTaskTitles("tomorrow"))[index] === source && !(await myTaskTitles(from)).includes(source), from + " task lands in Tomorrow at the chosen position");
      assert.equal(await dueDateFor(source), dueDates.tomorrow);
      assert.equal(await workOrderFor(source), index + 1);
      await until(() => evaluate("document.querySelector('.my-task-list.tomorrow .task-reorder-handle').draggable"), "the Tomorrow move finishes saving");
    };
    await assertMoveToTomorrow("today", "Edge scroll today 8", false);
    await assertMoveToTomorrow("overdue", "Edge scroll overdue 6", true);
    await dragTask("Edge scroll overdue 6", "Edge scroll today 8", false);
    await until(async () => (await myTaskTitles("tomorrow")).indexOf("Edge scroll overdue 6") + 1 === (await myTaskTitles("tomorrow")).indexOf("Edge scroll today 8"), "tasks can also be reordered within Tomorrow");
    assert.equal(await dueDateFor("Edge scroll overdue 6"), dueDates.tomorrow);
    await until(() => evaluate("document.querySelector('.my-task-list.tomorrow .task-reorder-handle').draggable"), "Tomorrow reorder finishes saving before moving back");
    await assertMoveToToday("Edge scroll today 8", "Edge scroll today 9", false, "tomorrow");
    await assertMoveToToday("Edge scroll overdue 6", "Edge scroll today 10", true, "tomorrow");

    await evaluate("(" + (async ({ projectId, tomorrow }) => {
      for (const task of await window.api.listTasks()) {
        if (task.scheduled_date && task.scheduled_date <= tomorrow && task.status !== "done") {
          await window.api.updateTask(task.id, { status: "done" });
        }
      }
      await window.api.createTask({ project_id: projectId, title: "Only overdue drag", scheduled_date: "2000-01-01", assigned_to: "Me", work_order: 1 });
    }) + ")(" + JSON.stringify({ projectId, tomorrow: dueDates.tomorrow }) + ")");
    const beforeEmptyToday = await evaluate("performance.timeOrigin");
    await restarted.send("Page.reload");
    await until(() => evaluate("performance.timeOrigin !== " + beforeEmptyToday + " && Boolean(document.querySelector('.dashboard-tabs'))").catch(() => false), "load empty Today fixture");
    await click(".dashboard-tabs button", "My Tasks");
    await until(async () => (await myTaskTitles("overdue"))[0] === "Only overdue drag", "one remaining overdue task loads");
    assert.deepEqual(await myTaskTitles("today"), []);
    assert.equal(await dragBetweenLists("overdue", "today", "Only overdue drag", null), true);
    await until(async () => (await myTaskTitles("today"))[0] === "Only overdue drag" && !(await myTaskTitles("overdue")).length, "single overdue task can be dropped into an empty Today list");
    assert.equal(await dueDateFor("Only overdue drag"), dueDates.today);
    assert.equal(await workOrderFor("Only overdue drag"), 1);
    assert.deepEqual(await myTaskTitles("tomorrow"), []);
    await until(() => evaluate("document.querySelector('.my-task-list.today .task-reorder-handle').draggable"), "a lone Today task can be dragged to Tomorrow");
    assert.equal(await dragBetweenLists("today", "tomorrow", "Only overdue drag", null), true);
    await until(async () => (await myTaskTitles("tomorrow"))[0] === "Only overdue drag" && !(await myTaskTitles("today")).length, "drop into empty Tomorrow");
    assert.equal(await dueDateFor("Only overdue drag"), dueDates.tomorrow);
    assert.equal(await workOrderFor("Only overdue drag"), 1);
    await until(() => evaluate("document.querySelector('.my-task-list.tomorrow .task-reorder-handle').draggable"), "a lone Tomorrow task can move back");
    assert.equal(await dragBetweenLists("tomorrow", "today", "Only overdue drag", null), true);
    await until(async () => (await myTaskTitles("today"))[0] === "Only overdue drag" && !(await myTaskTitles("tomorrow")).length, "move back into empty Today");
    assert.equal(await dueDateFor("Only overdue drag"), dueDates.today);
    assert.equal(await workOrderFor("Only overdue drag"), 1);
    await assertUpcomingTasks({ evaluate, send: restarted.send, click, fill });
    await assertCalendarDrag({ evaluate, send: restarted.send, click, fill });
    assert.deepEqual(pageErrors, []);
    console.log("Desktop smoke passed (automatic pin restoration with saved custom sizes and positions, last image, zoom, and pan, mouse panning, pinned image previews, multiple independent pins, project and My Tasks drag edge scrolling, hover-to-turn pages, and precise ordering synced to My Tasks, including transfers into Today and Tomorrow, sticky launch controls, custom environment folder, and multiple saved URLs).");
  } catch (error) {
    if (browserLog) console.error(browserLog);
    throw error;
  } finally {
    if (evaluate && projectId) await evaluate("window.api.stopProjectCommands(" + projectId + ")").catch(() => {});
    for (const socket of pinSockets) socket.close();
    socket?.close();
    if (browser.exitCode === null && browser.signalCode === null) {
      const exited = once(browser, "exit");
      browser.kill();
      await Promise.race([exited.catch(() => {}), delay(5000)]);
    }
    await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
  }
}

run().then(() => process.exit(0), (error) => {
  console.error(error);
  process.exit(1);
});
