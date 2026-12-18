const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { mkdtemp, mkdir, readFile, readdir, rm, writeFile } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const nodemailer = require("nodemailer");
const { LocalDatabase } = require("../dist-electron/db");
const { BackupService } = require("../dist-electron/backupService");
const { combineEmailParts, mailPartSize, readArchive } = require("../dist-electron/backupArchive");

const password = "correct horse battery staple";
const fixtureStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from(text),
  decryptString: (bytes) => bytes.toString(),
};
const inputFile = (name, buffer) => ({
  name,
  bytes: Uint8Array.from(buffer).buffer,
});

async function fixture(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "daily-routine-backup-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const source = path.join(directory, "profile");
  const db = new LocalDatabase(source);
  await db.init();
  return { directory, source, db };
}

test("encrypted local backup restores data and durable attachments onto a clean profile", async (t) => {
  const { directory, source, db } = await fixture(t);
  db.saveSettings({ smtp_pass: "should-not-be-in-backup", email_enabled: true });
  const project = db.createProject({ name: "Recovery project" });
  const log = Buffer.from("GET /api/work 500\nTrace: expected string");
  db.saveProjectNote(project.id, { title: "Recovery note", body: "Future release checklist" });
  const task = db.createTask({ project_id: project.id, title: "Recovery task", description: "- Investigate", requested_by: "Customer support", assigned_to: "Support lead" },
    { add: [inputFile("application.log", log)], remove: [] });
  const file = path.join(directory, "local.dmrbackup");
  const service = new BackupService(source, db, fixtureStorage);
  await service.saveLocal(file, password);
  const backup = await readFile(file);
  assert.equal(backup.subarray(0, 8).toString(), "DMRBACK1");
  assert.equal(backup.includes(log), false);

  const recovered = path.join(directory, "recovered");
  const newDb = new LocalDatabase(recovered);
  await newDb.init();
  const localProject = newDb.createProject({ name: "Keep until approved" });
  const restore = new BackupService(recovered, newDb, fixtureStorage);
  await assert.rejects(restore.restore([file], "different password", async () => true), /passphrase|authenticate|damaged/i);
  const modified = path.join(directory, "corrupted.dmrbackup");
  const corrupt = Buffer.from(backup);
  corrupt[corrupt.length - 1] ^= 1;
  await writeFile(modified, corrupt);
  await assert.rejects(restore.restore([modified], password, async () => true), /passphrase|authenticate|damaged/i);
  assert.equal(await restore.restore([file], password, async () => false), false);
  assert.equal(newDb.listProjects().find((item) => item.id === localProject.id).name, "Keep until approved");
  assert.equal(await restore.restore([file], password, async () => true), true);
  const restoredTask = newDb.listTasks(project.id)[0];
  assert.equal(restoredTask.title, task.title);
  assert.equal(restoredTask.description, "- Investigate");
  assert.equal(restoredTask.requested_by, "Customer support");
  assert.equal(restoredTask.assigned_to, "Support lead");
  assert.equal(newDb.listProjectNotes(project.id)[0].body, "Future release checklist");
  assert.notEqual(restoredTask.images[0].id, task.images[0].id);
  assert.deepEqual(Buffer.from(newDb.readTaskImage(restoredTask.id, restoredTask.images[0].id)), log);
  assert.equal(newDb.getSettings().smtp_pass, "");
  assert.equal(newDb.getSettings().email_enabled, false);
  assert.equal((await readdir(recovered)).some((name) => name.startsWith("backup-work-")), false);
});

test("email verifies the account, sends large backups as parts, and supports daily backups", async (t) => {
  const { directory, source, db } = await fixture(t);
  const messages = [];
  const mailOptions = [];
  let verified = 0;
  t.mock.method(nodemailer, "createTransport", (options) => {
    mailOptions.push(options);
    return {
      async verify() { verified++; },
      async sendMail(message) {
        const chunks = [];
        for await (const chunk of message.attachments[0].content) chunks.push(chunk);
        messages.push({ ...message, file: Buffer.concat(chunks) });
        return { accepted: [message.to] };
      },
      close() {},
    };
  });
  const service = new BackupService(source, db, fixtureStorage);
  const connection = { email: "backup@example.test", host: "smtp.example.test", port: 587, password: "test-password" };
  assert.equal((await service.connect(connection)).email, connection.email);
  assert.equal(verified, 1);
  assert.equal(messages.length, 0);
  assert.equal(mailOptions[0].requireTLS, true);
  const project = db.createProject({ name: "Large backup" });
  const video = randomBytes(mailPartSize + 65536);
  Buffer.from("ftyp").copy(video, 4);
  db.createTask({ project_id: project.id, title: "Recording" }, { add: [inputFile("recording.mp4", video)], remove: [] });

  service.configureAutomatic(password);
  const reopened = new BackupService(source, db, fixtureStorage);
  assert.equal(reopened.status().automatic, true);
  await reopened.runAutomatic();
  assert.equal(messages.length, 2);
  assert.ok(reopened.status().lastEmailAt);
  await reopened.runAutomatic();
  assert.equal(messages.length, 2);
  const paths = [];
  for (const message of messages) {
    assert.equal(message.to, connection.email);
    assert.ok(message.file.length <= mailPartSize);
    const file = path.join(directory, message.attachments[0].filename);
    await writeFile(file, message.file);
    paths.push(file);
  }
  const joined = path.join(directory, "joined.dmrbackup");
  await assert.rejects(combineEmailParts(paths.slice(1), joined), /missing/);
  await combineEmailParts(paths.reverse(), joined);
  const work = path.join(directory, "work");
  await mkdir(work);
  const backup = await readArchive(joined, work, password);
  assert.deepEqual(await readFile(backup.attachments[0].file), video);
  assert.equal(reopened.disconnect().email, "");
  await reopened.runAutomatic();
  assert.equal(messages.length, 2);
});
