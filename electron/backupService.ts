import { randomUUID } from "node:crypto";
import fs from "node:fs";
import { copyFile, mkdtemp, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { safeStorage } from "electron";
import nodemailer from "nodemailer";
import { combineEmailParts, createArchive, mailPartSize, readArchive, validatePassphrase } from "./backupArchive";
import { LocalDatabase, todayDateString } from "./db";

export interface MailConnection {
  email: string;
  host: string;
  port: number;
  password: string;
}

interface BackupPreferences {
  connection: MailConnection;
  dailyPassphrase?: string;
  lastEmailDay?: string;
  lastEmailAt?: string;
  lastAttemptAt?: number;
  lastError?: string;
}

const maxEmailParts = 40;
const preferencesFile = "backup-account.enc";

function validateConnection(input: MailConnection): MailConnection {
  const email = input.email.trim();
  const host = input.host.trim();
  if (!/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(email)) throw new Error("Enter your email address.");
  if (!/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(host) ||
    !Number.isInteger(input.port) || input.port < 1 || input.port > 65535 || !input.password) {
    throw new Error("Enter your provider's SMTP hostname, port, and password or app password.");
  }
  return { email, host, port: input.port, password: input.password };
}

function createTransport(connection: MailConnection) {
  return nodemailer.createTransport({
    host: connection.host,
    port: connection.port,
    secure: connection.port === 465,
    requireTLS: connection.port !== 465,
    auth: { user: connection.email, pass: connection.password },
    connectionTimeout: 12000,
    greetingTimeout: 12000,
    socketTimeout: 45000,
  });
}

export class BackupService {
  private prefs: BackupPreferences | null = null;
  private working = false;
  private readonly configPath: string;

  constructor(private readonly profile: string, private readonly db: LocalDatabase, private readonly storage = safeStorage) {
    this.configPath = path.join(profile, preferencesFile);
    if (fs.existsSync(this.configPath)) {
      try {
        this.prefs = JSON.parse(this.storage.decryptString(fs.readFileSync(this.configPath))) as BackupPreferences;
      } catch {
        console.warn("Could not unlock the saved backup email connection.");
      }
    }
  }

  status() {
    return {
      email: this.prefs?.connection.email ?? "",
      automatic: Boolean(this.prefs?.dailyPassphrase),
      lastEmailAt: this.prefs?.lastEmailAt ?? "",
      lastError: this.prefs?.lastError ?? "",
      busy: this.working,
    };
  }

  private update(prefs: BackupPreferences): void {
    if (!this.storage.isEncryptionAvailable()) throw new Error("Windows credential protection is unavailable.");
    const temp = this.configPath + "." + randomUUID() + ".tmp";
    try {
      fs.writeFileSync(temp, this.storage.encryptString(JSON.stringify(prefs)));
      fs.renameSync(temp, this.configPath);
    } finally {
      fs.rmSync(temp, { force: true });
    }
    this.prefs = prefs;
  }

  private async operate<T>(action: () => Promise<T>): Promise<T> {
    if (this.working) throw new Error("Another backup action is in progress.");
    this.working = true;
    try {
      return await action();
    } finally {
      this.working = false;
    }
  }

  private async withTemp<T>(action: (directory: string) => Promise<T>): Promise<T> {
    const directory = await mkdtemp(path.join(this.profile, "backup-work-"));
    try {
      return await action(directory);
    } finally {
      await rm(directory, { recursive: true, force: true, maxRetries: 4, retryDelay: 150 }).catch((error) => {
        console.warn("Could not clean temporary backup files.", error);
      });
    }
  }

  async connect(input: MailConnection) {
    return this.operate(async () => {
      const connection = validateConnection(input);
      if (!this.storage.isEncryptionAvailable()) throw new Error("Windows credential protection is unavailable.");
      const mail = createTransport(connection);
      try {
        await mail.verify();
      } finally {
        mail.close();
      }
      this.update({ connection });
      return this.status();
    });
  }

  disconnect() {
    if (this.working) throw new Error("Wait for the backup operation to finish.");
    fs.rmSync(this.configPath, { force: true });
    this.prefs = null;
    return this.status();
  }

  configureAutomatic(passphrase: string | null) {
    const prefs = this.prefs;
    if (!prefs) throw new Error("Connect your email first.");
    if (this.working) throw new Error("Wait for the backup operation to finish.");
    if (passphrase !== null) validatePassphrase(passphrase);
    this.update({ ...prefs, dailyPassphrase: passphrase ?? undefined, lastAttemptAt: undefined, lastError: undefined });
    return this.status();
  }

  async saveUpdateCopy(destination: string, passphrase: string) {
    return this.operate(() => this.withTemp(async directory => {
      validatePassphrase(passphrase);
      const snapshot = this.db.createBackupSnapshot(directory);
      const temp = destination + "." + randomUUID() + ".tmp";
      try {
        await createArchive(snapshot, temp, passphrase);
        const check = await readArchive(temp, directory, passphrase);
        if (!snapshot.database.equals(check.database) || snapshot.attachments.length !== check.attachments.length)
          throw Error("Safety copy verification failed.");
        for (const [i,item] of snapshot.attachments.entries()) {
          const other = check.attachments[i];
          if (item.id !== other.id || item.size !== other.size ||
              !(await fs.promises.readFile(item.file)).equals(await fs.promises.readFile(other.file)))
            throw Error("Attachment verification failed.");
        }
        await rename(temp, destination);
      } finally {
        await rm(temp, {force:true});
      }
    }));
  }

  async saveLocal(destination: string, passphrase: string) {
    return this.operate(() => this.withTemp(async (directory) => {
      validatePassphrase(passphrase);
      const file = path.join(directory, "snapshot.dmrbackup");
      await createArchive(this.db.createBackupSnapshot(directory), file, passphrase);
      const temp = destination + "." + randomUUID() + ".tmp";
      try {
        await copyFile(file, temp, fs.constants.COPYFILE_EXCL);
        await rename(temp, destination);
      } finally {
        await rm(temp, { force: true });
      }
    }));
  }

  async emailNow(passphrase: string) {
    return this.operate(() => this.sendEmail(passphrase));
  }

  private async sendEmail(passphrase: string) {
    validatePassphrase(passphrase);
    const prefs = this.prefs;
    if (!prefs) throw new Error("Connect your email first.");
    this.update({ ...prefs, lastAttemptAt: Date.now(), lastError: undefined });
    let sent = 0;
    try {
      await this.withTemp(async (directory) => {
        const date = todayDateString();
        const backupId = date + "-" + randomUUID().slice(0, 8);
        const filename = "OrbitDesk-" + backupId + ".dmrbackup";
        const file = path.join(directory, filename);
        await createArchive(this.db.createBackupSnapshot(directory), file, passphrase);
        const size = (await stat(file)).size;
        const total = Math.ceil(size / mailPartSize);
        if (total > maxEmailParts) throw new Error("This backup is too large to email. Save a backup file to cloud storage or an external drive.");
        const mail = createTransport(prefs.connection);
        try {
          for (let index = 0; index < total; index++) {
            const label = total === 1 ? "" : " · part " + (index + 1) + " of " + total;
            const partName = total === 1 ? filename : filename + ".part-" + (index + 1) + "-of-" + total;
            const content = fs.createReadStream(file, { start: index * mailPartSize, end: Math.min(size, (index + 1) * mailPartSize) - 1 });
            try {
              const result = await mail.sendMail({
                from: { name: "OrbitDesk", address: prefs.connection.email },
                to: prefs.connection.email,
                subject: "OrbitDesk backup " + backupId + label,
                text: "This is your encrypted OrbitDesk backup. Download all numbered parts of the same backup, then select them in Settings > Backup & restore. You will need the backup passphrase.",
                attachments: [{ filename: partName, content, contentType: "application/octet-stream" }],
              });
              if (!result.accepted.length) throw new Error("Your email server did not accept the backup.");
              sent++;
            } finally {
              content.destroy();
            }
          }
        } finally {
          mail.close();
        }
      });
      this.update({ ...this.prefs!, lastEmailAt: new Date().toISOString(), lastEmailDay: todayDateString(), lastError: undefined });
      return { parts: sent };
    } catch (error) {
      const message = (sent ? "Only " + sent + " part(s) were sent. Retry for a complete backup. " : "") +
        (error instanceof Error ? error.message : String(error));
      this.update({ ...this.prefs!, lastError: message });
      throw new Error(message);
    }
  }

  async runAutomatic(): Promise<void> {
    const prefs = this.prefs;
    if (this.working || !prefs?.dailyPassphrase || prefs.lastEmailDay === todayDateString() ||
      Date.now() - (prefs.lastAttemptAt ?? 0) < 60 * 60 * 1000) return;
    await this.operate(() => this.sendEmail(prefs.dailyPassphrase!)).catch(() => {});
  }

  async restoreHistory(file: string, key: string, safety: string, beforeReplace: () => Promise<void>) {
    return this.operate(() => this.withTemp(async directory => {
      const snapshot = await readArchive(file, directory, key);
      await this.withTemp(async temp => {
        const current = this.db.createBackupSnapshot(temp);
        const pending = safety + ".partial";
        try {
          await createArchive(current, pending, key);
          const fd = fs.openSync(pending,"r+");
          try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
          const check = await readArchive(pending, temp, key);
          if (!check.database.equals(current.database) || check.attachments.length !== current.attachments.length)
            throw new Error("Safety backup verification failed.");
          await rename(pending, safety);
        } finally { await rm(pending, {force:true}); }
      });
      await beforeReplace();
      this.db.restoreBackup(snapshot);
      return true;
    }));
  }

  async restore(files: string[], passphrase: string, beforeRestore: () => Promise<boolean>) {
    return this.operate(() => this.withTemp(async (directory) => {
      const file = await combineEmailParts(files, path.join(directory, "joined.dmrbackup"));
      const snapshot = await readArchive(file, directory, passphrase);
      if (!await beforeRestore()) return false;
      this.db.restoreBackup(snapshot);
      return true;
    }));
  }
}
