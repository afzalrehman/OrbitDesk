// Windows Task Scheduler runs the bundled worker independently of Electron.
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { createHash } = require("node:crypto");
const { createArchive, readArchive } = require("../dist-electron/backupArchive");
const {candidates,validateKeep} = require("../dist-electron/backupRetention");
const { imageId, attachmentLimit } = require("../dist-electron/taskImages");

const hash = data => createHash("sha256").update(data).digest("hex");
function inspect(file, profile) {
  const db = new DatabaseSync(file, { readOnly: !profile });
  try {
    db.exec("PRAGMA trusted_schema=OFF");
    if (db.prepare("PRAGMA integrity_check").get().integrity_check !== "ok")
      throw Error("Could not verify the saved app data");
    const counts = {};
    for (const table of ["projects", "tasks", "project_notes", "work_sessions"]) {
      counts[table] = db.prepare("SELECT count(*) AS n FROM " + table).get().n;
    }
    if (!profile) return counts;
    const files = new Map();
    for (const row of db.prepare("SELECT image_attachments FROM tasks").iterate()) {
      for (const item of JSON.parse(row.image_attachments)) {
        if (!imageId.test(item.id)) throw Error("Invalid attachment ID");
        const file = path.join(profile, "task-images", item.id + ".image");
        const {size} = fs.statSync(file);
        if (!size || size > attachmentLimit(item.mime)) throw Error("Invalid attachment size");
        files.set(item.id, { id: item.id, size, file });
      }
    }
    db.exec("DELETE FROM app_settings WHERE key IN ('smtp_pass','last_report_sent_date'); UPDATE app_settings SET value='false' WHERE key='email_enabled'; VACUUM");
    return [...files.values()];
  } finally { db.close(); }
}

async function backup(profile, root, now = new Date(), options = {}) {
  const key = fs.readFileSync(path.join(root,"Recovery Key","passphrase.txt"),"utf8").trim();
  const dir = options.folder || path.join(root,"Archives");
  const date = [now.getFullYear(),String(now.getMonth()+1).padStart(2,"0"),String(now.getDate()).padStart(2,"0")].join("-");
  const dest = path.join(dir, "OrbitDesk-" + date + (options.daily ? "-daily" : "") + ".dmrbackup");
  const source = fs.readFileSync(path.join(profile,"daily_routine.sqlite"));
  if (source.subarray(0,16).toString() !== "SQLite format 3\0") throw Error("Missing or damaged app data");
  const previous = path.join(root,options.daily ? "daily-success.json" : "last-success.json");
  let last;
  try { last = JSON.parse(fs.readFileSync(previous,"utf8")); } catch {}
  const digest = hash(source);
  if (last?.date === date && last.time === options.time && last.dest === dest && last.digest === digest && fs.existsSync(dest) &&
      last.archiveHash === await fileHash(dest)) return "Unchanged";
  const tmp = fs.mkdtempSync(path.join(root,"verify-"));
  try {
    const copy = path.join(tmp,"copy.sqlite");
    fs.writeFileSync(copy,source,{flag:"wx"});
    const attachments = inspect(copy,profile);
    const database = fs.readFileSync(copy);
    const archive = path.join(tmp,"staged.dmrbackup");
    await createArchive({database,attachments},archive,key);
    const fd = fs.openSync(archive,"r+");
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    const check = await readArchive(archive,tmp,key);
    if (!database.equals(check.database) || attachments.length !== check.attachments.length)
      throw Error("Backup verification failed");
    for (const [i, file] of attachments.entries()) {
      const restored = check.attachments[i];
      if (restored.id !== file.id || await fileHash(restored.file) !== await fileHash(file.file))
        throw Error("Attachment verification failed");
    }
    const verified = path.join(tmp,"verified.sqlite");
    fs.writeFileSync(verified,check.database);
    const counts = inspect(verified);
    const status = { time: options.time, dest, date, verifiedAt: now.toISOString(), counts, attachments: attachments.length,
      digest, archiveHash: await fileHash(archive) };
    // Preserve each version before replacing the rolling archive.
    if (fs.existsSync(dest)) {
      const prior = fs.statSync(dest);
      const first = dest.replace(".dmrbackup","-first.dmrbackup");
      const version = fs.existsSync(first) ? dest.replace(".dmrbackup","-"+prior.mtimeMs+"-"+require("node:crypto").randomUUID().slice(0,8)+".dmrbackup") : first;
      fs.copyFileSync(dest,version,fs.constants.COPYFILE_EXCL);
      fs.utimesSync(version,prior.atime,prior.mtime);
      if (await fileHash(version)!==await fileHash(dest)) throw Error("History copy verification failed");
    }
    const pending = path.join(dir, "." + path.basename(tmp) + ".partial");
    try {
      fs.copyFileSync(archive,pending,fs.constants.COPYFILE_EXCL);
      const out = fs.openSync(pending,"r+");
      try { fs.fsyncSync(out); } finally { fs.closeSync(out); }
      if (await fileHash(pending) !== status.archiveHash) throw Error("Destination verification failed");
      fs.renameSync(pending,dest);
    } finally { fs.rmSync(pending,{force:true}); }
    fs.writeFileSync(previous,JSON.stringify(status,null,2),{flush:true});
    return status;
  } finally {
    fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3});
  }
}

async function fileHash(file) {
  const digest = createHash("sha256");
  for await (const chunk of fs.createReadStream(file)) digest.update(chunk);
  return digest.digest("hex");
}

async function trimHistory(profile,root,folder,keep,verified) {
  if(keep===null || !verified.length)return;
  const rows=candidates(folder);
  if(rows.length<=keep)return;
  // Never remove the last verified restore point, even with a skewed clock.
  const pinned=rows.find(row=>verified.includes(row.file));
  if(!pinned)throw Error("Backup changed before cleanup. Try again.");
  const proof=JSON.parse(fs.readFileSync(path.join(root,pinned.file.endsWith("-daily.dmrbackup")?"daily-success.json":"last-success.json"),"utf8"));
  if(proof.dest!==pinned.file||proof.archiveHash!==await fileHash(pinned.file))throw Error("Latest backup verification failed. Cleanup skipped.");
  const key=fs.readFileSync(path.join(root,"Recovery Key","passphrase.txt"),"utf8").trim();
  let count=0;
  for(const row of [pinned,...rows.filter(item=>item!==pinned)]){
    if(verified.includes(row.file)&&count<keep){count++;continue}
    // A manual archive or another installation may have used a similar name.
    const tmp=fs.mkdtempSync(path.join(root,"retention-"));
    try{
      try{await readArchive(row.file,tmp,key)}
      catch(e){if(e.code)throw e;continue}
    }finally{fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3})}
    if(++count<=keep)continue;
    const latest=JSON.parse(fs.readFileSync(path.join(profile,"local-backup.json"),"utf8"));
    if(latest.folder!==folder||latest.keepLatest!==keep||(!latest.daily&&!latest.changes))return;
    const unchanged=entry=>{
      const s=fs.lstatSync(entry.file);
      return s.isFile()&&s.ino===entry.stat.ino&&s.size===entry.stat.size&&s.mtimeMs===entry.stat.mtimeMs;
    };
    if(!unchanged(pinned)||!unchanged(row))throw Error("Backup changed during cleanup. Try again.");
    fs.unlinkSync(row.file);
    if(row.file.endsWith("-daily.dmrbackup")){
      const status=path.join(root,"daily-success.json");
      if(fs.existsSync(status)){
        const daily=JSON.parse(fs.readFileSync(status,"utf8"));
        if(daily.dest===row.file)fs.writeFileSync(status,JSON.stringify({...daily,retired:true}),{flush:true});
      }
    }
  }
}

async function scheduled(profile,root,now=new Date()) {
  const config=JSON.parse(fs.readFileSync(path.join(profile,"local-backup.json"),"utf8"));
  const {daily,time,changes,folder}=config;
  const keep=validateKeep(config.keepLatest);
  const verified=[];
  const clock=String(now.getHours()).padStart(2,"0")+":"+String(now.getMinutes()).padStart(2,"0");
  const date=[now.getFullYear(),String(now.getMonth()+1).padStart(2,"0"),String(now.getDate()).padStart(2,"0")].join("-");
  let last;
  try { last=JSON.parse(fs.readFileSync(path.join(root,"daily-success.json"),"utf8")); } catch {}
  const due=daily && clock>=time && (last?.date!==date || last.time!==time || last.dest!==path.join(folder,"OrbitDesk-"+date+"-daily.dmrbackup") || (!last.retired&&!fs.existsSync(last.dest)));
  if(due){
    await backup(profile,root,now,{folder,daily:true,time});
    verified.push(path.join(folder,"OrbitDesk-"+date+"-daily.dmrbackup"));
  }
  if(changes){
    await backup(profile,root,now,{folder});
    verified.push(path.join(folder,"OrbitDesk-"+date+".dmrbackup"));
  }
  await trimHistory(profile,root,folder,keep,verified);
  if(!daily && !changes) return;
  fs.writeFileSync(path.join(profile,"local-backup-result.json"),JSON.stringify({checked:now.toISOString(),error:""}));
}

module.exports = {backup,scheduled};
if(require.main===module){
  const [profile,root]=process.argv.slice(2);
  scheduled(profile,root).catch(error=>{
    process.exitCode=1;
    fs.writeFileSync(path.join(profile,"local-backup-result.json"),JSON.stringify({checked:new Date().toISOString(),error:error.message}));
  });
}
