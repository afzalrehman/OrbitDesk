import {app,ipcMain,shell,BrowserWindow} from "electron";
import {spawn} from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import {download,verifyInstaller,latestRelease,repository,type Release,type UpdateState} from "./releaseCheck";

export function registerUpdates(dashboard:()=>BrowserWindow|null, backup:()=>Promise<void>) {
  const current=app.getVersion();
  const enabled=app.isPackaged && process.platform==="win32" && !app.commandLine.hasSwitch("user-data-dir");
  const installed=enabled && fs.existsSync(path.join(path.dirname(process.execPath),"Uninstall OrbitDesk.exe"));
  const initial:UpdateState={current,installed,phase:"idle"};
  let state=initial;
  let release:Release|null=null;
  const busy=()=>["checking","downloading","backup","installing"].includes(state.phase);
  function send(next:Partial<UpdateState>){
    state={...initial,...next};
    const win=dashboard();
    if(win&&!win.isDestroyed())win.webContents.send("updates:state",state);
  }
  async function check(manual=false){
    if(busy()||!enabled)return;
    const previous=state;
    send({phase:"checking"});
    try {
      release=await latestRelease(current);
      send(release?{phase:"available",version:release.version}:{phase:"current"});
    } catch(error) {
      send(manual?{phase:"error",error:error instanceof Error?error.message:"Update check failed."}:previous);
    }
  }
  const cache=path.join(app.getPath("userData"),"update-cache");
  async function install(){
    const selected=release;
    if(!installed||state.phase!=="available"||!selected)return;
    const version=selected.version;
    send({phase:"downloading",version,percent:0});
    let step="Download failed";
    let folder:string|undefined;
    try{
      await fs.promises.mkdir(cache,{recursive:true});
      folder=await fs.promises.mkdtemp(path.join(cache,"setup-"));
      const exe=path.join(folder,"OrbitDesk-Setup-x64.exe");
      await download(selected,exe,percent=>send({phase:"downloading",percent,version}));
      step="Safety backup failed";
      send({phase:"backup",version});
      await backup();
      step="Setup could not start";
      await verifyInstaller(exe,selected);
      send({phase:"installing",version});
      const child=spawn(exe,["/S","--updated","--force-run"],{detached:true,stdio:"ignore",windowsHide:true});
      child.once("exit",code=>{
        if(code!==0)send({phase:"error",error:"Windows setup stopped. Close other instances and retry."});
      });
      await new Promise<void>((resolve,reject)=>{
        child.once("error",reject);
        child.once("spawn",()=>resolve());
      });
      child.unref();
      // The installer requests a graceful shutdown and relaunches after success.
    }catch(error){
      const reason=error instanceof Error?error.message:"Please retry.";

      send({phase:"error",error:step+". "+reason});
      if(folder)await fs.promises.rm(folder,{recursive:true,force:true}).catch(()=>{});
    }
  }
  ipcMain.handle("updates:action",async(event,action:string)=>{
    if(!dashboard()||event.sender!==dashboard()?.webContents||event.senderFrame!==event.sender.mainFrame)throw Error("Dashboard only.");
    if(action==="check")await check(true);
    if(action==="install")await install();
    if(action==="notes")await shell.openExternal("https://github.com/"+repository+"/releases/latest");
    return state;
  });
  if(enabled){
    // Only remove previously downloaded installers, never backup files.
    void fs.promises.readdir(cache,{withFileTypes:true}).then(items=>{ for(const item of items){
      if(item.isDirectory()&&/^setup-[a-zA-Z0-9]{6}$/.test(item.name)){
        const dir=path.join(cache,item.name);
        void fs.promises.unlink(path.join(dir,"OrbitDesk-Setup-x64.exe")).then(()=>fs.promises.rmdir(dir)).catch(()=>{});
      }
    }}).catch(()=>{});
    setTimeout(()=>void check(),5000).unref();
    setInterval(()=>void check(),6*60*60*1000).unref();
  }
}
