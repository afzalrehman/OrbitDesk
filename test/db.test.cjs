const assert = require("node:assert/strict");
const { mkdtemp, readFile, writeFile, rm } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const initSqlJs = require("sql.js");
const { LocalDatabase, todayDateString } = require("../dist-electron/db");

async function fixture(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "daily-routine-db-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const db = new LocalDatabase(directory);
  await db.init();
  return { db, directory };
}

test("migrates existing data and persists dates and launch commands", async (t) => {
  const { db, directory } = await fixture(t);
  const project = db.createProject({ name: "Migration fixture", repo_path: "D:/Projects/My App" });
  const oldTask = db.createTask({ project_id: project.id, title: "Undated task" });

  const file = path.join(directory, "daily_routine.sqlite");
  const SQL = await initSqlJs();
  const legacy = new SQL.Database(await readFile(file));
  legacy.run("ALTER TABLE projects DROP COLUMN launch_commands; ALTER TABLE tasks DROP COLUMN scheduled_date; ALTER TABLE tasks DROP COLUMN description; ALTER TABLE tasks DROP COLUMN image_attachments; ALTER TABLE tasks DROP COLUMN requested_by; ALTER TABLE tasks DROP COLUMN assigned_to; ALTER TABLE tasks DROP COLUMN work_order; DROP TABLE project_notes");
  await writeFile(file, legacy.export());
  legacy.close();

  const upgraded = new LocalDatabase(directory);
  await upgraded.init();
  assert.deepEqual(upgraded.listProjects().find((row) => row.id === project.id).launch_commands, []);
  assert.equal(upgraded.listTasks(project.id)[0].scheduled_date, null);
  assert.equal(upgraded.listTasks(project.id)[0].work_order, null);
  assert.equal(upgraded.listTasks(project.id)[0].description, "");
  assert.deepEqual(upgraded.listTasks(project.id)[0].images, []);
  assert.equal(upgraded.listTasks(project.id)[0].requested_by, "");
  assert.equal(upgraded.listTasks(project.id)[0].assigned_to, "");
  assert.deepEqual(upgraded.listProjectNotes(project.id), []);
  const commands = [
    { name: "Backend", directory: "backend", command: "python -m uvicorn main:app" },
    { name: "Frontend", directory: "frontend", command: "npm.cmd run dev" },
  ];
  upgraded.updateProject(project.id, { launch_commands: commands });
  assert.throws(() => upgraded.createTask({ project_id: project.id, title: "Bad date", scheduled_date: "2026-02-30" }), /valid task date/);
  upgraded.updateTask(oldTask.id, { scheduled_date: "2026-12-17", status: "done", requested_by: "  Ali   Khan  ", assigned_to: "  Hira   Ahmed  " });
  const task = upgraded.createTask({ project_id: project.id, title: "New task", scheduled_date: "2027-01-01", work_order: 2, description: "Checklist\r\n- Confirm settings\r\n- Launch both services" });
  assert.ok(upgraded.listTasks(project.id).find((row) => row.id === oldTask.id).completed_at);

  const reopened = new LocalDatabase(directory);
  await reopened.init();
  assert.deepEqual(reopened.listProjects().find((row) => row.id === project.id).launch_commands, commands);
  const saved = reopened.listTasks(project.id).find((row) => row.id === task.id);
  assert.equal(saved.scheduled_date, "2027-01-01");
  assert.equal(saved.work_order, 2);
  assert.throws(() => reopened.updateTask(saved.id, { work_order: 0 }), /work order/);
  assert.throws(() => reopened.updateTask(saved.id, { work_order: 1.5 }), /work order/);
  assert.equal(reopened.updateTask(saved.id, { work_order: 1 }).work_order, 1);
  assert.equal(reopened.updateTask(saved.id, { work_order: null }).work_order, null);
  assert.equal(reopened.updateTask(saved.id, { status: "done" }).description, "Checklist\n- Confirm settings\n- Launch both services");
  assert.equal(reopened.updateTask(oldTask.id, { scheduled_date: null }).scheduled_date, null);
  assert.equal(reopened.getPinnedTask(oldTask.id).task.requested_by, "Ali Khan");
  assert.equal(reopened.getPinnedTask(oldTask.id).task.assigned_to, "Hira Ahmed");
  assert.equal(reopened.updateTask(oldTask.id, { assigned_to: "Me" }).requested_by, "Ali Khan");
  assert.equal(reopened.updateTask(oldTask.id, { status: "todo" }).assigned_to, "Me");
  assert.equal(reopened.updateTask(oldTask.id, { assigned_to: "" }).assigned_to, "");
  assert.equal(reopened.updateTask(oldTask.id, { requested_by: "" }).requested_by, "");
  for (const row of reopened.listProjects()) reopened.deleteProject(row.id);
  const empty = new LocalDatabase(directory);
  await empty.init();
  assert.deepEqual(empty.listProjects(), []);
  assert.deepEqual(empty.listTasks(), []);
});

test("reorders a group of pending tasks atomically and persists the assigned work orders", async (t) => {
  const { db, directory } = await fixture(t);
  const project = db.createProject({ name: "Task order" });
  const today = todayDateString();
  const first = db.createTask({ project_id: project.id, title: "First", scheduled_date: today });
  const second = db.createTask({ project_id: project.id, title: "Second", scheduled_date: today, work_order: 4 });
  const other = db.createTask({ project_id: project.id, title: "Other", scheduled_date: "2000-01-01", work_order: 7 });

  db.reorderPendingTasks([second.id, first.id]);
  assert.throws(() => db.reorderPendingTasks([first.id, other.id, second.id]), /list has changed/);
  assert.throws(() => db.reorderPendingTasks([first.id, first.id]), /invalid task order/i);
  db.updateTask(first.id, { status: "done" });
  assert.throws(() => db.reorderPendingTasks([first.id, second.id]), /list has changed/);

  const reopened = new LocalDatabase(directory);
  await reopened.init();
  assert.deepEqual(reopened.listTasks(project.id).map((task) => [task.title, task.work_order]).sort(), [
    ["First", 2], ["Other", 7], ["Second", 1],
  ]);
});

test("moves an overdue task into today's order without changing its other fields", async (t) => {
  const { db, directory } = await fixture(t);
  const project = db.createProject({ name: "Today transfer" });
  const today = todayDateString();
  const first = db.createTask({ project_id: project.id, title: "First", scheduled_date: today, work_order: 1 });
  const last = db.createTask({ project_id: project.id, title: "Last", scheduled_date: today, work_order: 2 });
  const moved = db.createTask({ project_id: project.id, title: "Overdue", scheduled_date: "2000-01-01", priority: "high" });
  const other = db.createTask({ project_id: project.id, title: "Other overdue", scheduled_date: "2000-01-01", work_order: 8 });
  db.updateTask(moved.id, { status: "in_progress" });

  assert.throws(() => db.moveTaskWithOrder(moved.id, [first.id, moved.id, other.id], "today"), /list has changed/);
  assert.equal(db.getPinnedTask(moved.id).task.scheduled_date, "2000-01-01");
  assert.equal(db.moveTaskWithOrder(moved.id, [first.id, moved.id, last.id], "today"), today);
  assert.throws(() => db.moveTaskWithOrder(moved.id, [moved.id, first.id, last.id], "today"), /list has changed/);

  const reopened = new LocalDatabase(directory);
  await reopened.init();
  const task = reopened.getPinnedTask(moved.id).task;
  assert.equal(task.scheduled_date, today);
  assert.equal(task.work_order, 2);
  assert.equal(task.status, "in_progress");
  assert.equal(task.priority, "high");
  assert.equal(reopened.getPinnedTask(last.id).task.work_order, 3);
  assert.equal(reopened.getPinnedTask(other.id).task.work_order, 8);
});

test("moves Today and Overdue tasks to Tomorrow with the requested work order", async (t) => {
  const { db, directory } = await fixture(t);
  const project = db.createProject({ name: "Tomorrow transfer" });
  const now = new Date();
  const today = todayDateString(now);
  now.setDate(now.getDate() + 1);
  const tomorrow = todayDateString(now);
  const scheduled = db.createTask({ project_id: project.id, title: "Already scheduled", scheduled_date: tomorrow });
  const due = db.createTask({ project_id: project.id, title: "Due today", scheduled_date: today });
  const overdue = db.createTask({ project_id: project.id, title: "Overdue", scheduled_date: "2000-01-01" });
  assert.throws(() => db.moveTaskWithOrder(due.id, [due.id, overdue.id], "tomorrow"), /list has changed/);
  assert.equal(db.getPinnedTask(due.id).task.scheduled_date, today);
  assert.equal(db.moveTaskWithOrder(due.id, [due.id, scheduled.id], "tomorrow"), tomorrow);
  assert.equal(db.moveTaskWithOrder(overdue.id, [due.id, overdue.id, scheduled.id], "tomorrow"), tomorrow);
  db.reorderPendingTasks([due.id, scheduled.id, overdue.id]);

  const reopened = new LocalDatabase(directory);
  await reopened.init();
  for (const [index, task] of [due, scheduled, overdue].entries()) {
    const stored = reopened.getPinnedTask(task.id).task;
    assert.equal(stored.scheduled_date, tomorrow);
    assert.equal(stored.work_order, index + 1);
  }
});

test("moves a Tomorrow task into Today and an Upcoming task into Tomorrow", async (t) => {
  const { db, directory } = await fixture(t);
  const project = db.createProject({ name: "Back to Today" });
  const date = new Date();
  const today = todayDateString(date);
  date.setDate(date.getDate() + 1);
  const tomorrow = todayDateString(date);
  date.setDate(date.getDate() + 1);
  const later = todayDateString(date);
  const first = db.createTask({ project_id: project.id, title: "First", scheduled_date: today, work_order: 1 });
  const last = db.createTask({ project_id: project.id, title: "Last", scheduled_date: today, work_order: 2 });
  const moved = db.createTask({ project_id: project.id, title: "Bring back", scheduled_date: tomorrow, work_order: 2 });
  const other = db.createTask({ project_id: project.id, title: "Other tomorrow", scheduled_date: tomorrow, work_order: 3 });
  const future = db.createTask({ project_id: project.id, title: "Beyond tomorrow", scheduled_date: later });

  assert.equal(db.moveTaskWithOrder(future.id, [other.id, future.id], "tomorrow"), tomorrow);
  assert.equal(db.moveTaskWithOrder(moved.id, [first.id, moved.id, last.id], "today"), today);

  const reopened = new LocalDatabase(directory);
  await reopened.init();
  assert.equal(reopened.getPinnedTask(moved.id).task.scheduled_date, today);
  assert.equal(reopened.getPinnedTask(moved.id).task.work_order, 2);
  assert.equal(reopened.getPinnedTask(last.id).task.work_order, 3);
  assert.equal(reopened.getPinnedTask(other.id).task.scheduled_date, tomorrow);
  assert.equal(reopened.getPinnedTask(other.id).task.work_order, 1);
  assert.equal(reopened.getPinnedTask(future.id).task.scheduled_date, tomorrow);
  assert.equal(reopened.getPinnedTask(future.id).task.work_order, 2);
});

test("schedules a pending task into a future date without changing another date's order", async (t) => {
  const { db, directory } = await fixture(t);
  const project = db.createProject({ name: "Upcoming order" });
  const day = new Date();
  const today = todayDateString(day);
  day.setDate(day.getDate() + 4);
  const future = todayDateString(day);
  day.setDate(day.getDate() + 1);
  const otherDate = todayDateString(day);
  const first = db.createTask({ project_id: project.id, title: "First", scheduled_date: future, work_order: 1 });
  const last = db.createTask({ project_id: project.id, title: "Last", scheduled_date: future, work_order: 2 });
  const moved = db.createTask({ project_id: project.id, title: "Due today", scheduled_date: today });
  const unrelated = db.createTask({ project_id: project.id, title: "Other date", scheduled_date: otherDate, work_order: 7 });

  assert.throws(() => db.moveTaskWithOrder(moved.id, [first.id, moved.id, unrelated.id], future), /list has changed/);
  assert.equal(db.getPinnedTask(moved.id).task.scheduled_date, today);
  assert.throws(() => db.moveTaskWithOrder(moved.id, [moved.id], "2027-02-30"), /valid task date/);
  assert.equal(db.moveTaskWithOrder(moved.id, [first.id, moved.id, last.id], future), future);
  assert.equal(db.getPinnedTask(moved.id).task.work_order, 2);
  db.reorderPendingTasks([moved.id, first.id, last.id]);

  const reopened = new LocalDatabase(directory);
  await reopened.init();
  assert.equal(reopened.getPinnedTask(moved.id).task.scheduled_date, future);
  assert.equal(reopened.getPinnedTask(moved.id).task.work_order, 1);
  assert.equal(reopened.getPinnedTask(unrelated.id).task.work_order, 7);
  assert.equal(reopened.moveTaskWithOrder(unrelated.id, [moved.id, unrelated.id, first.id, last.id], future), future);
  assert.equal(reopened.getPinnedTask(unrelated.id).task.scheduled_date, future);
  assert.equal(reopened.getPinnedTask(unrelated.id).task.work_order, 2);
  assert.equal(reopened.getPinnedTask(first.id).task.work_order, 3);
  assert.throws(() => reopened.moveTaskWithOrder(unrelated.id, [unrelated.id, moved.id, first.id, last.id], future), /list has changed/);
  assert.equal(reopened.moveTaskWithOrder(moved.id, [moved.id], "today"), today);
  assert.equal(reopened.getPinnedTask(moved.id).task.scheduled_date, today);
  assert.equal(reopened.getPinnedTask(moved.id).task.work_order, 1);
});

test("Calendar date drop appends atomically across projects and preserves completion", async (t) => {
  const { db, directory } = await fixture(t);
  const firstProject = db.createProject({ name: "Calendar source project" });
  const secondProject = db.createProject({ name: "Calendar destination project" });
  const existing = db.createTask({ project_id: secondProject.id, title: "Numbered", scheduled_date: "2000-02-01", work_order: 7 });
  const unnumbered = db.createTask({ project_id: secondProject.id, title: "Unnumbered", scheduled_date: "2000-02-01" });
  const source = db.createTask({ project_id: firstProject.id, title: "Move", scheduled_date: "2030-01-01" });
  const completed = db.updateTask(source.id, { status: "done" });
  assert.throws(() => db.moveCalendarTask(source.id, "2030-02-30"), /valid task date/);
  assert.equal(db.getPinnedTask(source.id).task.scheduled_date, "2030-01-01");
  db.moveCalendarTask(source.id, "2000-02-01");

  const reopened = new LocalDatabase(directory);
  await reopened.init();
  const moved = reopened.getPinnedTask(source.id).task;
  assert.equal(moved.scheduled_date, "2000-02-01");
  assert.equal(moved.work_order, 3);
  assert.equal(moved.completed_at, completed.completed_at);
  assert.equal(reopened.getPinnedTask(existing.id).task.work_order, 1);
  assert.equal(reopened.getPinnedTask(unnumbered.id).task.work_order, 2);
  reopened.moveCalendarTask(source.id, "2030-01-02");
  assert.equal(reopened.getPinnedTask(source.id).task.work_order, 1);
});

test("reorders a whole project across dates and statuses without changing other projects", async (t) => {
  const { db, directory } = await fixture(t);
  const project = db.createProject({ name: "Whole project order" });
  const otherProject = db.createProject({ name: "Separate project" });
  const first = db.createTask({ project_id: project.id, title: "Unscheduled" });
  const second = db.createTask({ project_id: project.id, title: "Dated", scheduled_date: todayDateString() });
  const other = db.createTask({ project_id: otherProject.id, title: "Other", work_order: 7 });
  db.updateTask(first.id, { status: "done" });

  assert.throws(() => db.reorderProjectTasks(project.id, [second.id, other.id]), /list has changed/);
  assert.throws(() => db.reorderProjectTasks(project.id, [second.id]), /list has changed/);
  db.reorderProjectTasks(project.id, [second.id, first.id]);

  const reopened = new LocalDatabase(directory);
  await reopened.init();
  assert.equal(reopened.getPinnedTask(second.id).task.work_order, 1);
  assert.equal(reopened.getPinnedTask(first.id).task.work_order, 2);
  assert.equal(reopened.getPinnedTask(first.id).task.status, "done");
  assert.equal(reopened.getPinnedTask(other.id).task.work_order, 7);
});

test("saves and removes custom workspace apps across database opens", async (t) => {
  const { db, directory } = await fixture(t);
  const executable = path.join(directory, "Example Editor.exe");
  await writeFile(executable, "");
  const options = { name: "Example Editor", executable_path: executable, pass_project_folder: true };
  const saved = db.addWorkspaceApp(options);
  assert.throws(() => db.addWorkspaceApp({ ...options, name: "example editor" }), /already exists/);
  assert.throws(() => db.addWorkspaceApp({ ...options, executable_path: "relative.exe" }), /existing Windows application/);
  const reopened = new LocalDatabase(directory);
  await reopened.init();
  assert.deepEqual(reopened.listWorkspaceApps(), [saved]);
  reopened.deleteWorkspaceApp(saved.id);
  assert.deepEqual(reopened.listWorkspaceApps(), []);
});

test("task images survive restart and are removed with their task or project", async (t) => {
  const { db, directory } = await fixture(t);
  const project = db.createProject({ name: "Bug reports" });
  const data = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==", "base64"));
  const add = (name) => ({ name, bytes: data.buffer });
  const input = { project_id: project.id, title: "Screenshot report" };
  assert.throws(() => db.createTask(input, { add: [{ name: "fake.png", bytes: new ArrayBuffer(2) }], remove: [] }), /Choose a PNG/);
  assert.deepEqual(db.listTasks(project.id), []);

  const task = db.createTask(input, { add: [add("first.png"), add("second.png")], remove: [] });
  const [first, second] = task.images;
  assert.equal(first.mime, "image/png");
  const diskFile = (id) => path.join(directory, "task-images", id + ".image");
  assert.deepEqual(await readFile(diskFile(first.id)), Buffer.from(data));

  const reopened = new LocalDatabase(directory);
  await reopened.init();
  assert.deepEqual(new Uint8Array(reopened.readTaskImage(task.id, second.id)), data);
  assert.throws(() => reopened.readTaskImage(task.id + 1, second.id), /not found/);

  const updated = reopened.updateTask(task.id, { title: "Updated report" }, { add: [add("third.png")], remove: [first.id] });
  await assert.rejects(readFile(diskFile(first.id)), { code: "ENOENT" });
  assert.deepEqual(updated.images.map((image) => image.name), ["second.png", "third.png"]);
  assert.deepEqual(reopened.updateTask(task.id, { status: "done" }).images, updated.images);
  assert.throws(() => reopened.updateTask(task.id, { title: "Failed edit" }, { add: Array.from({ length: 7 }, () => add("extra.png")), remove: [] }), /up to 8/);
  assert.equal(reopened.listTasks(project.id)[0].title, "Updated report");

  reopened.deleteTask(task.id);
  for (const image of updated.images) await assert.rejects(readFile(diskFile(image.id)), { code: "ENOENT" });
  const replacement = reopened.createTask(input, { add: [add("project-image.png")], remove: [] });
  reopened.deleteProject(project.id);
  await assert.rejects(readFile(diskFile(replacement.images[0].id)), { code: "ENOENT" });
});

test("project notes are independent of tasks and stay with their project", async (t) => {
  const { db, directory } = await fixture(t);
  const project = db.createProject({ name: "Future work" });
  const different = db.createProject({ name: "Different project" });
  const note = db.saveProjectNote(project.id, { title: "Release ideas", body: "- Explore offline mode\r\n- Ask for feedback" });
  assert.deepEqual(db.listTasks(project.id), []);
  assert.deepEqual(db.listProjectNotes(different.id), []);
  assert.throws(() => db.saveProjectNote(different.id, { title: "Wrong", body: "" }, note.id), /no longer exists/);

  const reopened = new LocalDatabase(directory);
  await reopened.init();
  const updated = reopened.saveProjectNote(project.id, { title: "Handoff", body: note.body }, note.id);
  assert.equal(updated.body, "- Explore offline mode\n- Ask for feedback");
  assert.equal(updated.created_at, note.created_at);
  reopened.deleteProjectNote(different.id, note.id);
  assert.equal(reopened.listProjectNotes(project.id)[0].title, "Handoff");
  reopened.deleteProject(project.id);
  assert.deepEqual(reopened.listProjectNotes(project.id), []);
});

test("daily analytics count the local day across UTC midnight", async (t) => {
  process.env.TZ = "Asia/Karachi";
  const { db } = await fixture(t);
  const project = db.createProject({ name: "Analytics fixture" });
  const started = new Date("2026-12-17T00:15:00");
  assert.equal(started.toISOString().slice(0, 10), "2026-12-16");
  const session = db.addManualSession({
    project_id: project.id,
    started_at: started.toISOString(),
    ended_at: new Date(started.getTime() + 15 * 60000).toISOString(),
  });
  assert.deepEqual(db.listSessions({ date: "2026-12-17" }).map((row) => row.id), [session.id]);
  assert.deepEqual(db.listSessions({ date: "2026-12-16" }), []);
  const summary = db.getDailySummary("2026-12-17");
  assert.equal(summary.total_seconds, 900);
  assert.equal(summary.by_project.find((row) => row.project_id === project.id).total_seconds, 900);
  assert.deepEqual(summary.weekly_trend.at(-1), { date: "2026-12-17", total_minutes: 15 });
});

test("empty or zeroed databases remain intact and fail before attachment cleanup", async (t) => {
  const { mkdir } = require("node:fs/promises");
  const dir = await mkdtemp(path.join(os.tmpdir(), "daily-routine-damaged-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "daily_routine.sqlite");
  await mkdir(path.join(dir, "task-images"));
  const image = path.join(dir, "task-images", "kept.jpg");
  await writeFile(image, "preserved");
  for (const data of [Buffer.alloc(0), Buffer.alloc(57344)]) {
    await writeFile(file, data);
    await assert.rejects(new LocalDatabase(dir).init(), /saved data is empty or damaged.*valid backup/);
    assert.deepEqual(await readFile(file), data);
    assert.equal(await readFile(image, "utf8"), "preserved");
  }
});

test("backdating moves completed work between local report days independently of scheduling", async t => {
  const {db}=await fixture(t);
  const project=db.createProject({name:"Backdate"});
  const task=db.createTask({project_id:project.id,title:"Logged late",status:"done",
    scheduled_date:"2024-12-20",completed_at:new Date("2024-12-17T00:15").toISOString()});
  assert.equal(db.getDailySummary("2024-12-17").completed_tasks[0].id,task.id);
  const changed=db.updateTask(task.id,{completed_at:new Date("2024-12-16T11:30").toISOString()});
  assert.equal(changed.scheduled_date,"2024-12-20");
  assert.equal(db.getDailySummary("2024-12-17").completed_tasks.length,0);
  assert.equal(db.getDailySummary("2024-12-16").completed_tasks[0].id,task.id);
  assert.throws(()=>db.updateTask(task.id,{completed_at:"bad time"}),/valid completion/);
  assert.throws(()=>db.updateTask(task.id,{completed_at:new Date(Date.now()+60000).toISOString()}),/valid completion/);
  assert.equal(db.updateTask(task.id,{status:"todo"}).completed_at,null);
});
test("daily briefing uses local date, actual completion time and pending status",()=>{
  const {dailyCounts}=require("../dist-electron/reminderLogic");
  const now=new Date(2026,11,18,8);
  const tasks=[
    {status:"todo",scheduled_date:"2026-12-18"},
    {status:"in_progress",scheduled_date:"2026-12-18"},
    {status:"todo",scheduled_date:"2026-12-17"},
    {status:"todo",scheduled_date:null},
    {status:"done",scheduled_date:"2026-12-18",completed_at:new Date(2026,11,17,0,15).toISOString()},
    {status:"done",scheduled_date:"2026-12-16",completed_at:now.toISOString()}
  ];
  assert.deepEqual(dailyCounts(tasks,now),{today:"2026-12-18",pending:2,overdue:1,completed:1});
});

test("foreground alerts match executables and website titles with independent cooldowns",()=>{
  const {DistractionMonitor}=require("../dist-electron/reminderLogic");
  const tracker=new DistractionMonitor();
  const hit=(appName,windowTitle,at)=>tracker.check({appName,windowTitle},"youtube, Instagram, AntiGravity.exe",at);
  assert.equal(hit("Antigravity","Project",0),"antigravity");
  assert.equal(hit("chrome","Music - YouTube",2000),"youtube");
  assert.equal(hit("chrome","YouTube",4000),undefined);
  assert.equal(hit("chrome","Instagram",6000),"instagram");
  assert.equal(hit("Antigravity","Project",8000),undefined);
  assert.equal(hit("Antigravity","Project",90000),undefined);
  hit("editor","Other",93000);
  assert.equal(hit("Antigravity","Project",96000),"antigravity");
});

test("daily and focus alert toggles persist independently of activity recording",async t=>{
  const {db,directory}=await fixture(t);
  assert.equal(db.getSettings().focus_alerts_only,false);
  db.saveSettings({daily_reminder:false,focus_alerts_only:true,distraction_alerts_enabled:true,track_active_window:false});
  const reopened=new LocalDatabase(directory);
  await reopened.init();
  const settings=reopened.getSettings();
  assert.equal(settings.daily_reminder,false);
  assert.equal(settings.focus_alerts_only,true);
  assert.equal(settings.distraction_alerts_enabled,true);
  assert.equal(settings.track_active_window,false);
});
