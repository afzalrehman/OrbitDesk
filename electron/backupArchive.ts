import { createCipheriv, createDecipheriv, randomBytes, scrypt } from "node:crypto";
import fs from "node:fs";
import { appendFile, open, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { createGzip, createGunzip } from "node:zlib";
import { imageId } from "./taskImages";

export interface BackupSnapshot {
  database: Buffer;
  attachments: { id: string; file: string; size: number }[];
}

const magic = Buffer.from("DMRBACK1");
const headerLength = magic.length + 16 + 12;
const tagLength = 16;
const manifestLimit = 4 * 1024 * 1024;
const databaseLimit = 256 * 1024 * 1024;
const archiveLimit = 16 * 1024 * 1024 * 1024;
export const mailPartSize = 12 * 1024 * 1024;
const deriveKey = promisify(scrypt);

export function validatePassphrase(value: string): void {
  if (typeof value !== "string" || value.length < 12 || value.length > 256) {
    throw new Error("Use a backup passphrase between 12 and 256 characters.");
  }
}

function limitStream(limit: number) {
  let size = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      size += chunk.length;
      callback(size > limit ? new Error("The backup exceeds the supported size.") : null, chunk);
    },
  });
}

function validSize(value: number, max: number) {
  return Number.isSafeInteger(value) && value > 0 && value <= max;
}

export async function createArchive(snapshot: BackupSnapshot, file: string, passphrase: string): Promise<void> {
  validatePassphrase(passphrase);
  const manifest = Buffer.from(JSON.stringify({
    databaseSize: snapshot.database.length,
    attachments: snapshot.attachments.map(({ id, size }) => ({ id, size })),
  }));
  if (!validSize(manifest.length, manifestLimit) || !validSize(snapshot.database.length, databaseLimit) ||
    snapshot.database.length + manifest.length + 4 + snapshot.attachments.reduce((sum, item) => sum + item.size, 0) > archiveLimit) {
    throw new Error("The backup exceeds the supported size.");
  }
  const sizeHeader = Buffer.alloc(4);
  sizeHeader.writeUInt32BE(manifest.length);
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const header = Buffer.concat([magic, salt, iv]);
  const key = await deriveKey(passphrase, salt, 32) as Buffer;
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(header);
  const content = async function* () {
    yield sizeHeader;
    yield manifest;
    yield snapshot.database;
    for (const attachment of snapshot.attachments) yield* fs.createReadStream(attachment.file);
  };
  await writeFile(file, header, { flag: "wx" });
  await pipeline(Readable.from(content()), createGzip({ level: 3 }), cipher, fs.createWriteStream(file, { flags: "a" }));
  await appendFile(file, cipher.getAuthTag());
}

async function readAt(handle: Awaited<ReturnType<typeof open>>, position: number, size: number): Promise<Buffer> {
  const buffer = Buffer.alloc(size);
  let offset = 0;
  while (offset < size) {
    const { bytesRead } = await handle.read(buffer, offset, size - offset, position + offset);
    if (!bytesRead) throw new Error("The backup file is incomplete.");
    offset += bytesRead;
  }
  return buffer;
}

export async function readArchive(file: string, directory: string, passphrase: string): Promise<BackupSnapshot> {
  validatePassphrase(passphrase);
  const size = (await stat(file)).size;
  if (size <= headerLength + tagLength || size > archiveLimit + 64 * 1024 * 1024) throw new Error("Invalid backup size.");
  const input = await open(file, "r");
  let header: Buffer;
  let tag: Buffer;
  try {
    header = await readAt(input, 0, headerLength);
    tag = await readAt(input, size - tagLength, tagLength);
  } finally {
    await input.close();
  }
  if (!header.subarray(0, magic.length).equals(magic)) throw new Error("This is not a OrbitDesk backup.");
  const key = await deriveKey(passphrase, header.subarray(magic.length, magic.length + 16), 32) as Buffer;
  const decipher = createDecipheriv("aes-256-gcm", key, header.subarray(magic.length + 16));
  decipher.setAAD(header);
  decipher.setAuthTag(tag);
  const compressed = path.join(directory, "decrypted.gz");
  try {
    await pipeline(fs.createReadStream(file, { start: headerLength, end: size - tagLength - 1 }), decipher, fs.createWriteStream(compressed, { flags: "wx" }));
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code) throw error;
    throw new Error("The backup passphrase is incorrect or the file is damaged.");
  }
  const raw = path.join(directory, "backup.bin");
  await pipeline(fs.createReadStream(compressed), createGunzip(), limitStream(archiveLimit), fs.createWriteStream(raw, { flags: "wx" }));

  const handle = await open(raw, "r");
  try {
    const manifestSize = (await readAt(handle, 0, 4)).readUInt32BE();
    if (!validSize(manifestSize, manifestLimit)) throw new Error("Invalid backup manifest.");
    const parsed = JSON.parse((await readAt(handle, 4, manifestSize)).toString("utf8")) as {
      databaseSize: number;
      attachments: { id: string; size: number }[];
    };
    if (!validSize(parsed.databaseSize, databaseLimit) || !Array.isArray(parsed.attachments)) throw new Error("Invalid backup manifest.");
    const ids = new Set<string>();
    let end = 4 + manifestSize + parsed.databaseSize;
    for (const attachment of parsed.attachments) {
      if (!imageId.test(attachment.id) || ids.has(attachment.id) || !validSize(attachment.size, 100 * 1024 * 1024)) {
        throw new Error("Invalid attachment in backup.");
      }
      ids.add(attachment.id);
      end += attachment.size;
    }
    if (end !== (await handle.stat()).size) throw new Error("Backup attachments are incomplete.");
    const database = await readAt(handle, 4 + manifestSize, parsed.databaseSize);
    let offset = 4 + manifestSize + parsed.databaseSize;
    const attachments: BackupSnapshot["attachments"] = [];
    for (const { id, size: length } of parsed.attachments) {
      const destination = path.join(directory, id + ".data");
      await pipeline(fs.createReadStream(raw, { start: offset, end: offset + length - 1 }), fs.createWriteStream(destination, { flags: "wx" }));
      attachments.push({ id, size: length, file: destination });
      offset += length;
    }
    return { database, attachments };
  } finally {
    await handle.close();
  }
}

export async function combineEmailParts(files: string[], destination: string): Promise<string> {
  if (files.length === 1 && /\.dmrbackup$/i.test(files[0])) return files[0];
  const selected = files.map((file) => {
    const match = /^(.*\.dmrbackup)\.part-(\d+)-of-(\d+)$/i.exec(path.basename(file));
    if (!match) throw new Error("Select one backup file or every numbered part from the same email backup.");
    return { file, base: match[1], number: Number(match[2]), total: Number(match[3]) };
  }).sort((a, b) => a.number - b.number);
  if (!selected.length || selected.some((item, index) => item.total !== selected.length || item.number !== index + 1 || item.base !== selected[0].base)) {
    throw new Error("Some backup parts are missing, duplicated, or from a different backup.");
  }
  for (const [index, item] of selected.entries()) {
    const size = (await stat(item.file)).size;
    if (size > mailPartSize || (index + 1 < selected.length && size !== mailPartSize)) throw new Error("A backup part is incomplete.");
  }
  const content = async function* () {
    for (const item of selected) yield* fs.createReadStream(item.file);
  };
  await pipeline(Readable.from(content()), limitStream(archiveLimit + 64 * 1024 * 1024), fs.createWriteStream(destination, { flags: "wx" }));
  return destination;
}
