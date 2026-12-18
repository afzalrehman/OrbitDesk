const {app,BrowserWindow}=require("electron"),fs=require("node:fs"),os=require("node:os"),path=require("node:path"),assert=require("node:assert/strict");
const {GuestLinks,ngrok}=require("../dist-electron/guest"),{LocalDatabase}=require("../dist-electron/db");
const home=fs.mkdtempSync(path.join(os.tmpdir(),"dmr-guest-flow-"));
app.setPath("userData",home);
app.whenReady().then(async()=>{
 const db=new LocalDatabase(home);await db.init();
 const net=process.argv.includes("--live-dummy");
 const changes=[];
 const {FileInbox}=require("../dist-electron/fileInbox");
 const output=path.join(home,"selected folder");
 fs.mkdirSync(output);
 const inbox=new FileInbox(path.join(home,"inbox"),()=>{},t=>hostWin.webContents.send("inbox:progress",t));
 let hostWin;
 const svc=new GuestLinks(db,(_,activity)=>changes.push(activity),net?ngrok:async port=>({url:"http://127.0.0.1:"+port,close(){}}),inbox);
 try{
   const item=(name,data)=>({name,bytes:Uint8Array.from(data).buffer});
   const sample=db.createTask({project_id:1,title:"File review",description:"Review attachments"},{add:[item("note.log",Buffer.from("Demo")),item("sample.xlsx",fs.readFileSync("test/fixtures/sample.xlsx"))],remove:[]});
   const invite=await svc.create(1,"Sample guest",1,{files:true,edit:true,upload:true});
   const win=new BrowserWindow({show:false,width:410,height:780,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
   const js=code=>win.webContents.executeJavaScript(code);
   await win.loadURL(invite.link,{extraHeaders:net?"ngrok-skip-browser-warning: true\n":""});
   for(let i=0;i<60&&!await js("!document.querySelector('#workspace')?.hidden");i++)await new Promise(r=>setTimeout(r,250));
   assert.ok(await js("document.querySelector('#project')?.textContent.includes('Client ERP')"),"guest page");
   const book=fs.readFileSync("test/fixtures/sample.xlsx");
   const pick=async(selector)=>js(`(()=>{
     const input=document.querySelector('${selector}'),dt=new DataTransfer();
     dt.items.add(new File([Uint8Array.from(atob('${book.toString("base64")}'),c=>c.charCodeAt(0))],'upload.xlsx'));
     const canvas=document.createElement('canvas');
     dt.items.add(new File([Uint8Array.from(atob(canvas.toDataURL().split(',')[1]),c=>c.charCodeAt(0))],'image.png'));
     input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}));
   })()`);
   await pick("#newFiles");
   await js("document.querySelector('details').open=true; document.querySelector('#title').value='Review demo';document.querySelector('form').requestSubmit()");
   for(let i=0;i<60&&!await js("document.querySelector('#list').textContent.includes('Review demo')");i++)await new Promise(r=>setTimeout(r,250));
   assert.ok(db.listTasks(1).some(t=>t.title==="Review demo"&&t.requested_by==="Sample guest"));
   const created=db.listTasks(1).find(t=>t.title==="Review demo");
   assert.equal(created.images.length,2);
   assert.deepEqual(Buffer.from(db.readTaskImage(created.id,created.images[0].id)),book);
   const wait=async expr=>{for(let i=0;i<60;i++){if(await js(expr))return;await new Promise(r=>setTimeout(r,100))}throw Error(expr+" timeout "+await js("document.querySelector('dialog')?.innerText.slice(0,240)||document.querySelector('output')?.textContent"))};
   await js("Array.from(document.querySelectorAll('article')).find(a=>a.innerText.includes('File review')).querySelector('button:last-child').click();document.querySelector('.pinned').click()");
   await wait("!!document.querySelector('.attachment')");
   await pick(".uploadBox input");
   await wait("!document.querySelector('.uploadBox button').disabled");
   await js("document.querySelector('.uploadBox button').click()");
   await wait("document.querySelectorAll('.attachment').length===4");
   const host=db.getPinnedTask(sample.id).task;
   assert.deepEqual(host.images.map(x=>x.name),["note.log","sample.xlsx","upload.xlsx","image.png"]);
   assert.deepEqual(Buffer.from(db.readTaskImage(host.id,host.images[2].id)),book);
   await js("document.querySelector('.attachment').click()");
   await wait("!!document.querySelector('.log')");
   await js("const box=document.querySelector('.log');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(box,'Updated');box.dispatchEvent(new Event('input',{bubbles:true}))");
   await js("document.querySelector('.log + button').click()");
   await wait("document.querySelector('dialog').innerText.includes('Saved to task')");
   assert.equal(Buffer.from(db.readTaskImage(sample.id,sample.images[0].id)).toString(),"Updated");
   await js("document.querySelector('dialog button').click()");
   await wait("!!document.querySelector('.attachment')");
   await js("document.querySelectorAll('.attachment')[1].click()");
   await wait("!!document.querySelector('.book-grid input')");
   await js("const cell=document.querySelector('.book-grid input:not([readonly])'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(cell,'Guest edit');cell.dispatchEvent(new Event('input',{bubbles:true}))");
   await js("document.querySelector('.book-bar .primary').click()");
   await wait("document.querySelector('.book-bar [role=status]')?.textContent.includes('Saved to task')");
   assert.ok(!Buffer.from(db.readTaskImage(sample.id,sample.images[1].id)).equals(fs.readFileSync('test/fixtures/sample.xlsx')));
   await js("document.querySelector('dialog button').click()");
   await wait("!!document.querySelector('.attachment')");
   console.log(net?"Live dummy browser passed":"Local browser passed");
   await new Promise(r=>setTimeout(r,350));
   fs.writeFileSync("release/guest-phone.png",(await win.webContents.capturePage()).toPNG());
   await js("const statusBox=document.querySelector('.fields select');statusBox.value='done';statusBox.dispatchEvent(new Event('change',{bubbles:true}))");
   await js("document.querySelector('dialog button[type=submit]').click()");
   await wait("!document.querySelector('dialog')");
   assert.equal(db.getPinnedTask(sample.id).task.status,'done');
   await wait("!document.querySelector('#list').innerText.includes('File review')");
   await js("document.querySelector('#filter').value='done';document.querySelector('#filter').dispatchEvent(new Event('change'))");
   await wait("document.querySelector('#list').innerText.includes('File review')");
   assert.equal(await js("document.querySelector('#list').innerText.includes('Review demo')"),false);
   assert.deepEqual(changes.map(x=>x.action),["added a task and uploaded 2 files","uploaded 2 files","updated note.log","updated sample.xlsx","edited status → done"]);
   assert.ok(changes.every(x=>x.guest==="Sample guest"&&x.projectId===1&&x.project===db.listProjects().find(p=>p.id===1).name));
   assert.deepEqual(changes.map(x=>x.taskId),[created.id,sample.id,sample.id,sample.id,sample.id]);
   const {ipcMain}=require("electron");
   const {showReminder}=require("../dist-electron/reminderWindow");
   hostWin=new BrowserWindow({show:false,height:840,width:1160,webPreferences:{backgroundThrottling:false,preload:path.resolve("dist-electron/preload.js"),contextIsolation:true,nodeIntegration:false}});
   for(const [channel,fn] of Object.entries({
    "inbox:manage":async(_,action,input)=>{
      if(action==="choose")inbox.choose(output);
      if(action==="create")await svc.createInbox(input.sender,input.hours,input.code);
      if(action==="stop")svc.stopInbox();
      return {link:inbox.status(),files:inbox.list(),folder:inbox.destination(),transfer:inbox.transfer};
    },
    "guest:activity":(_,id,all)=>db.guestActivity(id,all),
    "projects:list":()=>db.listProjects(),"tasks:list":()=>db.listTasks(),"settings:get":()=>db.getSettings(),
    "sessions:active":()=>null,"window:is-maximized":()=>false,"dev:workspace-status":()=>[],
    "tasks:read-image":(_,id,file)=>db.readTaskImage(id,file),"project:team":()=>null,"tasks:excel-installed":()=>false,"analytics:daily":()=>db.getDailySummary()
   }))ipcMain.handle(channel,fn);
   await hostWin.loadFile(path.resolve("dist/index.html"));
   const check=async(window,expr)=>{
     for(let i=0;i<50;i++){
       if(await window.webContents.executeJavaScript(expr))return;
       await new Promise(r=>setTimeout(r,100));
     }
     throw Error("Timed out "+expr);
   };
   await check(hostWin,"!!document.querySelector('nav button')");
   for(const activity of changes){db.recordActivity(activity);hostWin.webContents.send("session:event",{type:"task-updated",activity})}
   const event=changes.at(-1);
   showReminder(event.guest+" · "+event.project,event.action+" / "+event.title,false,()=>{
     hostWin.webContents.send("pinned-task:show-in-project",event.projectId,event.taskId);
   });
   const popup=BrowserWindow.getAllWindows().find(w=>w!==hostWin&&w!==win);
   await check(popup,"!!document.querySelector('#open')");
   await popup.webContents.executeJavaScript("document.querySelector('p').click()");
   await check(hostWin,"document.querySelector('input[name=title]')?.value==='File review'");
   await hostWin.webContents.executeJavaScript("document.querySelector('.work-dialog header button').click()");
   await check(hostWin,"!document.querySelector('.work-dialog')");
   assert.equal(await hostWin.webContents.executeJavaScript("document.querySelector('.task-table').innerText.includes('File review')"),false);
   await hostWin.webContents.executeJavaScript("document.querySelector('.project-task-panel .work-tabs button:nth-child(2)').click()");
   await check(hostWin,"document.querySelector('.task-table').innerText.includes('File review')");
   await hostWin.webContents.executeJavaScript("document.querySelector('nav button[title*=guest]').click()");
   await check(hostWin,"document.querySelectorAll('dialog[aria-label] > button').length===5");
   await hostWin.webContents.executeJavaScript("document.querySelector('dialog[aria-label] > button:last-child').click()");
   await check(hostWin,"document.querySelector('input[name=title]')?.value==='Review demo'");
   assert.equal(db.guestActivity().filter(x=>!x.read).length,4);
   const hostJS=code=>hostWin.webContents.executeJavaScript(code);
   await hostJS("document.querySelector('.work-dialog header button').click()");
   await check(hostWin,"!document.querySelector('.work-dialog')");
   await hostJS("document.querySelector('nav button[title*=guest]').click()");
   await check(hostWin,"document.querySelector('dialog[open]').innerText.includes('4 unread')");
   await hostJS("document.querySelector('dialog[open] button').click()");
   await check(hostWin,"document.querySelector('dialog[open]').innerText.includes('0 unread')");
   await hostJS("document.querySelector('dialog[open]').close();document.querySelector('nav button[title*=Receive]').click()");
   await check(hostWin,"!!document.querySelector('.work-dialog input')");
   assert.ok(await hostJS("document.querySelector('.work-dialog .primary').disabled"));
   await hostJS("document.querySelector('.work-dialog .work-button').click()");
   await check(hostWin,"document.querySelector('.work-dialog').innerText.includes('selected folder')");
   await hostJS("const label=document.querySelector('.work-dialog input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(label,'Demo');label.dispatchEvent(new Event('input',{bubbles:true}))");
   await hostJS("document.querySelector('.work-dialog .primary').click()");
   await check(hostWin,"!!document.querySelector('.work-dialog code')");
   const drop=inbox.status();
   await win.loadURL(drop.link);
   await pick("#files");
   await js("document.querySelector('#code').value='"+drop.code+"';document.querySelector('form').requestSubmit()");
   await wait("document.querySelector('output').innerText.includes('Received')");
   assert.equal(inbox.list().length,2);
   assert.equal(await js("document.querySelector('progress').value"),100);
   assert.deepEqual(fs.readFileSync(path.join(output,"upload.xlsx")),book);
   assert.ok(fs.existsSync(path.join(output,"image.png")));
   await check(hostWin,"document.querySelector('.work-dialog progress')?.value===100");
   hostWin.webContents.send("session:event",{type:"inbox"});
   await check(hostWin,"document.querySelector('.work-dialog').innerText.includes('upload.xlsx')");
   await new Promise(r=>setTimeout(r,700));
   fs.writeFileSync("release/inbox-demo.png",(await hostWin.webContents.capturePage()).toPNG());
   console.log("Popup, history, unread count, mark all and protected upload passed");
   // Drop the reply after the first 2 MiB have been written. No manual retry.
   const handle=inbox.handle.bind(inbox),offsets=[];
   let dropped=false;
   inbox.handle=async(req,res,nonce)=>{
     const off=req.headers["x-offset"];
     offsets.push(off);
     if(off==="0"&&!dropped){
       dropped=true;
       const write=res.writeHead.bind(res);
       res.writeHead=(_status,headers)=>write(503,headers);
     }
     return handle(req,res,nonce);
   };
   await js("const batch=new DataTransfer();batch.items.add(new File([new Uint8Array(5000000)],'retry.mp4'));document.querySelector('#files').files=batch.files;document.querySelector('#code').value='"+drop.code+"';document.querySelector('form').requestSubmit()");
   await wait("document.querySelector('#percent').textContent.includes('retry.mp4')");
   await wait("document.querySelector('output').innerText.includes('Received')");
   assert.deepEqual(offsets,["probe","0","probe","2097152","4194304"]);
   assert.equal(fs.statSync(path.join(output,"retry.mp4")).size,5000000);
   assert.ok(await js("document.querySelector('#stats').textContent.includes('/s')"));
   await check(hostWin,"document.querySelector('.work-dialog').innerText.includes('/s')");
   console.log("Browser automatically resumed at 2097152 bytes and displayed speed on both sides.");
   dropped=false;offsets.length=0;
   await js("batch.items.clear();batch.items.add(new File([new Uint8Array(5000000)],'retry.mp4'));void 0");
   await js("document.querySelector('#files').files=batch.files;document.querySelector('#code').value='"+drop.code+"';document.querySelector('form').requestSubmit()");
   assert.equal(await js("document.querySelector('#files').files.length"),1);
   await wait("!document.querySelector('#later').hidden");
   await js("document.querySelector('#later').click()");
   await wait("!document.querySelector('#files').disabled");
   await js("document.querySelector('#files').files=batch.files;document.querySelector('form').requestSubmit()");
   await wait("document.querySelector('output').innerText.includes('Received')");
   assert.deepEqual(offsets,["probe","0","probe","2097152","4194304"]);
   assert.equal(fs.statSync(path.join(output,"retry (1).mp4")).size,5000000);
   console.log("Resume later continued the selected file without restarting.");
 }catch(e){console.error(String(e.message).replace(/https?:\S+/g,"[link]"));process.exitCode=1}
 finally{svc.dispose();app.exit(process.exitCode||0)}
});