const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { LocalDatabase } = require("../dist-electron/db");
const { BackupService } = require("../dist-electron/backupService");
const { backup } = require("../scripts/daily-backup.cjs");

test("daily worker restores via the app, rolls dates and protects the last good archive", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(),"dmr-daily-"));
  t.after(() => fs.rmSync(root,{recursive:true,force:true}));
  const source = path.join(root,"profile");
  const db = new LocalDatabase(source);
  await db.init();
  const key = "sample test credential";
  fs.mkdirSync(path.join(root,"Recovery Key"));
  fs.mkdirSync(path.join(root,"Archives"));
  fs.writeFileSync(path.join(root,"Recovery Key","passphrase.txt"),key);
  const day = new Date(2026,11,18,12);
  const archive = path.join(root,"Archives","OrbitDesk-2026-12-18.dmrbackup");
  await backup(source,root,day);
  const original = fs.readFileSync(archive);
  assert.equal(await backup(source,root,day),"Unchanged");
  const project = db.createProject({name:"Restore test"});
  const task = db.createTask({project_id:project.id,title:"Verify log"},{
    add:[{name:"task.log",bytes:new TextEncoder().encode("sample log").buffer}], remove:[]});
  const result = await backup(source,root,day);
  assert.equal(result.attachments,1);
  assert.deepEqual(fs.readFileSync(archive.replace(".dmrbackup","-first.dmrbackup")),original);
  const good = fs.readFileSync(archive);
  const target = path.join(root,"restored");
  const restored = new LocalDatabase(target);
  await restored.init();
  assert.equal(await new BackupService(target,restored,{}).restore([archive],key,async()=>true),true);
  const row = restored.listTasks(project.id)[0];
  assert.equal(row.title,task.title);
  assert.equal(fs.readFileSync(path.join(target,"task-images",row.images[0].id+".image"),"utf8"),"sample log");
  await backup(source,root,new Date(2026,11,19,1));
  assert.ok(fs.existsSync(archive.replace("12-18","12-19")));
  fs.writeFileSync(path.join(source,"daily_routine.sqlite"),Buffer.alloc(57344));
  await assert.rejects(backup(source,root,day),/damaged/);
  assert.deepEqual(fs.readFileSync(archive),good);
});test("daily clock, separate 15-minute updates, folder changes and paused schedule", async t => {
  const { scheduled } = require("../scripts/daily-backup.cjs");
  const root = fs.mkdtempSync(path.join(os.tmpdir(),"dmr-clock-"));
  t.after(() => fs.rmSync(root,{recursive:true,force:true}));
  const profile=path.join(root,"profile");
  const db=new LocalDatabase(profile);
  await db.init();
  fs.mkdirSync(path.join(root,"Recovery Key"));
  fs.writeFileSync(path.join(root,"Recovery Key","passphrase.txt"),"sample test credential");
  const folder=path.join(root,"New destination");
  fs.mkdirSync(folder);
  const config={folder,daily:true,time:"15:37",changes:false};
  const save=()=>fs.writeFileSync(path.join(profile,"local-backup.json"),JSON.stringify(config));
  const run=(h,m)=>scheduled(profile,root,new Date(2026,11,18,h,m));
  save();
  await run(15,36);
  assert.deepEqual(fs.readdirSync(folder),[]);
  await run(15,37);
  const daily=path.join(folder,"OrbitDesk-2026-12-18-daily.dmrbackup");
  const first=fs.readFileSync(daily);
  config.changes=true;save();
  db.createProject({name:"After daily"});
  await run(15,52);
  assert.deepEqual(first,fs.readFileSync(daily));
  assert.equal(fs.readdirSync(folder).length,2);
  config.folder=path.join(root,"another");
  fs.mkdirSync(config.folder);
  config.daily=false;save();
  await run(16,7);
  assert.deepEqual(fs.readdirSync(config.folder),["OrbitDesk-2026-12-18.dmrbackup"]);
  config.changes=false;save();
  db.createProject({name:"Paused"});
  await run(16,22);
  assert.equal(fs.readdirSync(config.folder).length,1);
});

test("a third change preserves both earlier restore points, and a damaged archive cannot replace live data",async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"dmr-versions-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const db=new LocalDatabase(root);
  await db.init();
  const key="version history test";
  fs.mkdirSync(path.join(root,"Recovery Key"));
  const folder=path.join(root,"Archives");
  fs.mkdirSync(folder);
  fs.writeFileSync(path.join(root,"Recovery Key","passphrase.txt"),key);
  for(const name of ["one","two","three"]){
    db.createProject({name});
    await backup(root,root);
  }
  const entries=await require("../dist-electron/localSchedule").listHistory([folder,folder]);
  assert.equal(entries.length,3);
  const service=new BackupService(root,db,{});
  const before=db.listProjects();
  const damaged=path.join(root,"damaged.dmrbackup");
  fs.writeFileSync(damaged,"damaged");
  await assert.rejects(service.restoreHistory(damaged,key,path.join(root,"unused.dmrbackup"),async()=>{}));
  assert.deepEqual(db.listProjects(),before);
  const snapshots=[];
  for(const item of entries){
    await service.restoreHistory(path.join(folder,item.name),key,path.join(root,item.id+".dmrbackup"),async()=>{});
    snapshots.push(db.listProjects().length);
  }
  assert.deepEqual(snapshots.sort(),[before.length-2,before.length-1,before.length]);
});
test("Excel and CSV survive reopening and encrypted automatic restore, invalid workbooks are rejected",async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"dmr-excel-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const source=path.join(root,"profile");
  const db=new LocalDatabase(source);
  await db.init();
  const key="excel test passphrase";
  fs.mkdirSync(path.join(root,"Recovery Key"));
  fs.mkdirSync(path.join(root,"Archives"));
  fs.writeFileSync(path.join(root,"Recovery Key","passphrase.txt"),key);
  const project=db.createProject({name:"Spreadsheets"});
  const file=fs.readFileSync(path.join(__dirname,"fixtures","sample.xlsx"));
  const input={project_id:project.id,title:"Reconcile"};
  const item=(name,data)=>({name,bytes:Uint8Array.from(data).buffer});
  assert.throws(()=>db.createTask(input,{add:[item("invalid.xlsx",Buffer.from("not a workbook"))],remove:[]}),/spreadsheet/);
  const task=db.createTask(input,{add:[item("sample.XLSX",file),item("source.csv",Buffer.from("name,value\nTest,1"))],remove:[]});
  const reopen=new LocalDatabase(source);
  await reopen.init();
  assert.deepEqual(Buffer.from(reopen.readTaskImage(task.id,task.images[0].id)),file);
  assert.equal(reopen.getPinnedTask(task.id).task.images[1].mime,"text/csv");
  const result=await backup(source,root);
  assert.equal(result.attachments,2);
  const dir=path.join(root,"restored");
  const restored=new LocalDatabase(dir);
  await restored.init();
  await new BackupService(dir,restored,{}).restore([result.dest],key,async()=>true);
  const saved=restored.listTasks(project.id)[0];
  assert.equal(saved.images[0].name,"sample.XLSX");
  assert.deepEqual(Buffer.from(restored.readTaskImage(saved.id,saved.images[0].id)),file);
});

test("retention is opt-in, keeps the newest verified automatic versions and protects other files",async t=>{
  const {scheduled}=require("../scripts/daily-backup.cjs");
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"dmr-retain-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const profile=path.join(root,"profile"),folder=path.join(root,"Archives");
  const db=new LocalDatabase(profile);await db.init();
  fs.mkdirSync(path.join(root,"Recovery Key"));fs.mkdirSync(folder);
  fs.writeFileSync(path.join(root,"Recovery Key","passphrase.txt"),"retention test credential");
  const config={folder,daily:false,changes:true,time:"12:00"};
  const run=async(day=18)=>{
    fs.writeFileSync(path.join(profile,"local-backup.json"),JSON.stringify(config));
    await scheduled(profile,root,new Date(2026,11,day,13));
  };
  const names=()=>fs.readdirSync(folder);
  for(let i=0;i<12;i++){
    db.createProject({name:"Version "+i});
    await run();
  }
  assert.equal(names().length,12);
  const expected=names().sort((a,b)=>fs.statSync(path.join(folder,b)).mtimeMs-fs.statSync(path.join(folder,a)).mtimeMs).slice(0,10);
  const others=["Before-restore.dmrbackup","OrbitDesk-Manual-2026-12-18.dmrbackup","custom.dmrbackup","OrbitDesk-2026-11-01.dmrbackup"];
  for(const name of others)fs.writeFileSync(path.join(folder,name),"unrelated");
  for(const value of [0,-1,1.5,"10",10000]){
    config.keepLatest=value;await assert.rejects(run(),/whole number/);
  }
  assert.equal(names().length,16);
  config.keepLatest=10;
  await run();
  assert.deepEqual(names().sort(),[...expected,...others].sort());
  config.daily=true;config.keepLatest=1;
  db.createProject({name:"Today"});
  await run(19);
  assert.equal(names().length,5);
  await run(19);
  assert.equal(names().length,5);
  for(const name of others)assert.equal(fs.readFileSync(path.join(folder,name),"utf8"),"unrelated");
  config.keepLatest=null;
  await run(20);
  assert.equal(names().length,7);
  const before=names();
  fs.writeFileSync(path.join(profile,"daily_routine.sqlite"),"broken");
  config.keepLatest=1;
  await assert.rejects(run(21),/damaged/);
  assert.deepEqual(names(),before);
});

test("manual deletion uses fresh history identities, handles failures and never accepts paths",async t=>{
  const {listHistory,trashHistory}=require("../dist-electron/localSchedule");
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"dmr-trash-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const folders=[root];
  for(const name of ["a.dmrbackup","b.dmrbackup","c.dmrbackup","passphrase.txt","daily_routine.sqlite"])
    fs.writeFileSync(path.join(root,name),"demo");
  const list=await listHistory(folders);
  assert.equal(list.length,3);
  const [a,b,c]=list;
  const sent=[];
  const trash=async file=>{sent.push(path.basename(file));if(file.endsWith(b.name))throw Error("Locked")};
  await assert.rejects(trashHistory(folders,[],trash));
  await assert.rejects(trashHistory(folders,["../daily_routine.sqlite"],trash));
  fs.writeFileSync(path.join(root,c.name),"different version");
  await assert.rejects(trashHistory(folders,[a.id,c.id],trash),/changed/);
  assert.equal(sent.length,0);
  const result=await trashHistory(folders,[a.id,a.id,b.id],trash);
  assert.deepEqual(result.removed,[a.id]);
  assert.deepEqual(result.failed,[b.name]);
  assert.deepEqual(sent,[a.name,b.name]);
  assert.ok(fs.existsSync(path.join(root,b.name)));
  const raced=await trashHistory(folders,[a.id,b.id],async()=>fs.writeFileSync(path.join(root,b.name),"replacement"));
  assert.deepEqual(raced.failed,[b.name]);
});
