const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const path=require("node:path");
const os=require("node:os");
const crypto=require("node:crypto");
const {parseRelease,download,latestRelease,verifyInstaller}=require("../dist-electron/releaseCheck");
const data=Buffer.from("simulated Windows installer");
const hash=crypto.createHash("sha256").update(data).digest("hex");
function fixture(tag="v1.10.0"){
  const name="OrbitDesk-Setup-x64.exe";
  return {tag_name:tag,assets:[{name,state:"uploaded",size:data.length,digest:"sha256:"+hash,
    browser_download_url:"https://github.com/afzalrehman/OrbitDesk/releases/download/"+tag+"/"+name}]};
}
async function temp(t){
  const folder=await fs.mkdtemp(path.join(os.tmpdir(),"orbit-update-"));
  t.after(()=>fs.rm(folder,{recursive:true,force:true}));
  return folder;
}
test("only a newer stable release from the expected repository can install",async ()=>{
  const r=await latestRelease("1.9.8",async url=>{
    assert.equal(url,"https://api.github.com/repos/afzalrehman/OrbitDesk/releases/latest");
    return Response.json(fixture());
  });
  assert.equal(r.version,"1.10.0");
  for(const version of ["1.10.0","2.0.0"])assert.equal(parseRelease(fixture(),version),null);
  for(const flag of ["prerelease","draft"])assert.equal(parseRelease({...fixture(),[flag]:true},"1.1.0"),null);
  for(const tag of ["v1.2.0-beta","v2.0","../main"])assert.throws(()=>parseRelease(fixture(tag),"1.1.0"));
  for(const overrides of [{digest:null},{size:-1},{state:"starter"},{browser_download_url:"https://example.com/x.exe"}]){
    const bad=fixture();Object.assign(bad.assets[0],overrides);assert.throws(()=>parseRelease(bad,"1.1.0"));
  }
  await assert.rejects(latestRelease("1.1.0",async()=>new Response(null,{status:403})));
});
test("download checks the GitHub redirect, payload and on-disk content",async t=>{
  const folder=await temp(t),r=parseRelease(fixture(),"1.0.0");
  const file=path.join(folder,"verified.exe");
  const pct=[];
  await download(r,file,n=>pct.push(n),async url=>url===r.url?Response.redirect("https://release-assets.githubusercontent.com/sample"):new Response(data));
  assert.equal(pct.at(-1),100);
  await verifyInstaller(file,r);
  await fs.writeFile(file,"tampered");
  await assert.rejects(verifyInstaller(file,r),/changed/);
  await assert.rejects(download(r,file,()=>{},async()=>Response.redirect("https://example.org/installer")),/site/);
  for(const bad of [data.subarray(2),Buffer.alloc(data.length),Buffer.alloc(data.length+1)]){
    await assert.rejects(download(r,path.join(folder,"bad"+bad.length),()=>{},async()=>new Response(bad)));
  }
});
test("a pre-update safety archive restores notes, tasks and attachments",async t=>{
  const {LocalDatabase}=require("../dist-electron/db");
  const {BackupService}=require("../dist-electron/backupService");
  const folder=await temp(t);
  const db=new LocalDatabase(folder);await db.init();
  const project=db.createProject({name:"Example"});
  db.saveProjectNote(project.id,{title:"Note",body:"Example body"});
  const task=db.createTask({project_id:project.id,title:"Example task"},{add:[{name:"log.txt",bytes:Uint8Array.from(data).buffer}],remove:[]});
  const file=path.join(folder,"Before-update-test.dmrbackup");
  const key=crypto.randomBytes(32).toString("hex");
  await new BackupService(folder,db,{}).saveUpdateCopy(file,key);
  const copy=path.join(folder,"restore");
  const next=new LocalDatabase(copy);await next.init();
  await new BackupService(copy,next,{}).restore([file],key,async()=>true);
  const restored=new LocalDatabase(copy);await restored.init();
  assert.equal(restored.listProjectNotes(project.id)[0].body,"Example body");
  const saved=restored.listTasks().find(x=>x.id===task.id);
  assert.equal(saved.title,task.title);
  assert.deepEqual(Buffer.from(restored.readTaskImage(saved.id,saved.images[0].id)),data);
});

test("only the main dashboard can update, with one installer after a verified backup",async t=>{
  if(process.platform!=="win32")return;
  const dir=await temp(t);
  const electron=require.resolve("electron");
  const original=require.cache[electron];
  const fakeWindow={webContents:{mainFrame:{},send(){}},isDestroyed:()=>false};
  const user={sender:fakeWindow.webContents,senderFrame:fakeWindow.webContents.mainFrame};
  let handle;
  const app={getVersion:()=>"1.0.0",getPath:()=>dir,isPackaged:true,commandLine:{hasSwitch:()=>false}};
  require.cache[electron]={exports:{app,ipcMain:{handle:(_,handler)=>{handle=handler}}}};
  t.after(()=>{if(original)require.cache[electron]=original;else delete require.cache[electron]});
  const fsSync=require("node:fs");
  const exists=fsSync.existsSync;
  t.mock.method(fsSync,"existsSync",file=>String(file).endsWith("Uninstall OrbitDesk.exe")||exists(file));
  const timer=setTimeout;
  t.mock.method(global,"setTimeout",(fn,ms,...args)=>ms===5000?{unref(){}}:timer(fn,ms,...args));
  t.mock.method(global,"fetch",async url=>String(url).startsWith("https://api.github.com")?Response.json(fixture()):new Response(data));
  let launches=0;
  let allowed=false;
  t.mock.method(require("node:child_process"),"spawn",(exe,args)=>{
    assert.ok(allowed);
    assert.deepEqual(args,["/S","--updated","--force-run"]);
    assert.equal(path.basename(exe),"OrbitDesk-Setup-x64.exe");
    launches++;
    const child=new (require("node:events").EventEmitter)();
    child.unref=()=>{};
    process.nextTick(()=>child.emit("spawn"));
    return child;
  });
  const {registerUpdates}=require("../dist-electron/updates");
  registerUpdates(()=>fakeWindow,async()=>{if(!allowed)throw Error("no space")});
  await assert.rejects(handle({...user,senderFrame:{}},"install"),/Dashboard/);
  assert.equal((await handle(user,"check")).phase,"available");
  if(process.platform!=="win32")return;
  assert.match((await handle(user,"install")).error,/Safety backup failed/);
  assert.equal(launches,0);
  allowed=true;
  await handle(user,"check");
  await Promise.all([handle(user,"install"),handle(user,"install")]);
  assert.equal(launches,1);
});
