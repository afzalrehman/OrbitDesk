import {validateKeep,scheduledName} from "./backupRetention";
import { app, dialog, ipcMain, shell } from "electron";
import fs from "node:fs";
import path from "node:path";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

type Schedule = { keepLatest:number|null; daily: boolean; changes: boolean; time: string; folder: string };
const run = promisify(execFile);
const read = (file: string) => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,"utf8")) : {};
const quote = (s: string) => "'" + s.replace(/'/g,"''") + "'";
const encoded = (s: string) => Buffer.from(s,"utf16le").toString("base64");

function historyId(file:string,stat:fs.Stats){
  return createHash("sha256").update(JSON.stringify([file,stat.mtimeMs,stat.ctimeMs,stat.size,stat.ino,stat.dev])).digest("hex");
}

export async function listHistory(folders: string[]) {
  const unique = new Map(folders.map(folder=>[path.resolve(folder).toLowerCase(),folder]));
  const groups = await Promise.all([...unique.values()].map(async folder=>{
    const files = await fs.promises.readdir(folder,{withFileTypes:true}).catch(()=>[]);
    return Promise.all(files.filter(item=>item.isFile() && /\.dmrbackup$/i.test(item.name)).map(async item=>{
      const file = path.join(folder,item.name);
      const stat = await fs.promises.lstat(file).catch(()=>null);
      if(!stat?.isFile() || !stat.size) return null;
      const id = historyId(file,stat);
      const kind = /^Before-/i.test(item.name) ? "Safety copy" :
        !scheduledName.test(item.name) ? "Manual" :
        /-daily(?:-|\.)/i.test(item.name.slice(1)) ? "Daily" :
        /-first\./i.test(item.name) ? "First save" :
        /^(?:OrbitDesk|Daily-Maintain-Routine)-/i.test(item.name) ? "Changes" : "Backup";
      return {id,folder,automatic:scheduledName.test(item.name),name:item.name,date:stat.mtime.toISOString(),size:stat.size,kind};
    }));
  }));
  return groups.flat().filter((entry):entry is NonNullable<typeof entry>=>entry!==null)
    .sort((a,b)=>b.date.localeCompare(a.date));
}

export async function trashHistory(folders:string[],ids:string[],trash:(file:string)=>Promise<void>){
  if(!Array.isArray(ids)||!ids.length||ids.some(id=>typeof id!=="string"||!/^[a-f0-9]{64}$/.test(id)))
    throw Error("Select backups from the history.");
  const entries=new Map((await listHistory(folders)).map(row=>[row.id,row]));
  const selected=[...new Set(ids)].map(id=>{
    const row=entries.get(id);
    if(!row)throw Error("Backup history changed. Review your selection and try again.");
    return row;
  });
  const removed:string[]=[],failed:string[]=[];
  for(const row of selected){
    const file=path.join(row.folder,row.name);
    try{
      // The scheduled worker can replace a rolling archive while the dialog is open.
      const stat=fs.lstatSync(file);
      if(!stat.isFile()||historyId(file,stat)!==row.id)throw Error("Archive changed");
      await trash(file);
      removed.push(row.id);
    }catch{failed.push(row.name)}
  }
  return {removed,failed};
}

export function registerLocalSchedule(profile: string, dashboard:()=>Electron.WebContents|undefined, restore: (file:string,key:string,safety:string)=>Promise<boolean>) {
  const isolated = app.commandLine.hasSwitch("user-data-dir") || !app.isPackaged;
  const file = path.join(profile,"local-backup.json");
  // Older installs saved the key alongside Archives. Only check this profile's saved locations.
  let savedFolders:string[]=[];
  try {
    const settings=read(file);
    savedFolders=[settings.folder,...(Array.isArray(settings.previousFolders)?settings.previousFolders:[])]
      .filter(folder=>typeof folder==="string" && path.isAbsolute(folder));
  } catch {
    // Keep the app accessible if the schedule file is damaged. config() will still report the error.
  }
  const legacy=savedFolders.map(folder=>path.basename(folder)==="Archives"?path.dirname(folder):folder)
    .find(folder=>path.basename(folder)==="Daily Backups"&&fs.existsSync(path.join(folder,"Recovery Key","passphrase.txt")));
  const root = isolated ? path.join(profile,"BackupTest") :
    legacy ?? path.join(process.env.LOCALAPPDATA!, "DailyRoutineBackup", "Local");
  const worker = path.join(profile,"daily-backup.cjs");
  const key = path.join(root,"Recovery Key","passphrase.txt");
  const defaults = { keepLatest:null, daily:false, changes:root === legacy, time:"21:00", folder:path.join(root,"Archives") };
  const config = ():Schedule => ({...defaults,...read(file)});
  // Existing Windows tasks launch the old executable. Preserve their triggers and retention settings.
  const workerCommand = (exe:string) => "$env:ELECTRON_RUN_AS_NODE='1'; & "+[exe,worker,profile,root].map(quote).join(" ")+"; exit $LASTEXITCODE";
  const migration = path.join(profile,"orbitdesk-schedule-v1");
  async function migrateSchedule(){
    if(isolated || !fs.existsSync(file) || fs.existsSync(migration))return;
    const saved=config();
    if(!saved.daily && !saved.changes)return;
    const oldExe=path.join(path.dirname(process.execPath),"Daily Maintain Routine.exe");
    const script=[
      "$ErrorActionPreference='Stop'",
      "$task=Get-ScheduledTask -TaskPath '\\' -TaskName 'Daily Maintain Routine Backup'",
      "$action=$task.Actions[0]",
      "$prefix='-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand '",
      "if($task.Actions.Count -ne 1 -or $action.Execute -ne ($env:WINDIR+'\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')){throw 'Unexpected action'}",
      "$updated=$prefix+'"+encoded(workerCommand(process.execPath))+"'",
      "if($action.Arguments -ceq ($prefix+'"+encoded(workerCommand(oldExe))+"')){",
      "  $action.Arguments=$updated",
      "  Set-ScheduledTask -TaskPath '\\' -TaskName $task.TaskName -Action $action | Out-Null",
      "}elseif($action.Arguments -cne $updated){throw 'Unrecognized schedule'}"
    ].join("\n");
    await run(path.join(process.env.WINDIR!,"System32","WindowsPowerShell","v1.0","powershell.exe"),
      ["-NoProfile","-NonInteractive","-EncodedCommand",encoded(script)],{windowsHide:true,timeout:45000});
    fs.copyFileSync(path.join(__dirname,"daily-backup.cjs"),worker);
    fs.writeFileSync(migration,"1");
  }
  void migrateSchedule().catch(()=>dialog.showErrorBox("OrbitDesk backups","Please open Settings and save your backup schedule again to update its Windows launch path."));
  function status(){
    const saved=config();
    const result=read(path.join(profile,"local-backup-result.json"));
    const last = ["daily-success.json","last-success.json"].map(n=>read(path.join(root,n)))
      .filter(s=>s.verifiedAt && (!s.dest||fs.existsSync(s.dest)) && path.dirname(s.dest || defaults.folder+"\\default")===saved.folder)
      .map(s=>s.verifiedAt as string).sort().pop();
    return {...saved,last,error:result.error || "",keyFolder:path.dirname(key)};
  }
  const folders = () => [config().folder,defaults.folder,root,...(read(file).previousFolders || [])];
  ipcMain.handle("local:history",()=>listHistory(folders()));
  let changingHistory=false;
  ipcMain.handle("local:delete",async(event,ids:string[])=>{
    if(event.sender!==dashboard())throw Error("Only the dashboard can remove backups.");
    if(changingHistory)throw Error("Backup history is busy.");
    changingHistory=true;
    try{return await trashHistory(folders(),ids,file=>shell.trashItem(file))}
    finally{changingHistory=false}
  });
  ipcMain.handle("local:restore",async(_,id:string)=>{
    if(changingHistory)throw Error("Backup history is busy.");
    changingHistory=true;
    try{
    const entry=(await listHistory(folders())).find(item=>item.id===id);
    if(!entry) throw new Error("Backup changed or unavailable. Refresh the history.");
    const safety=path.join(root,"Before-restore-"+new Date().toISOString().replace(/:/g,"-")+"-"+randomUUID().slice(0,8)+".dmrbackup");
    return await restore(path.join(entry.folder,entry.name),fs.readFileSync(key,"utf8").trim(),safety);
    }finally{changingHistory=false}
  });
  ipcMain.handle("local:status",status);
  ipcMain.handle("local:choose",async()=>{
    const result=await dialog.showOpenDialog({title:"Choose backup folder",defaultPath:config().folder,properties:["openDirectory","createDirectory"]});
    return result.canceled ? null : result.filePaths[0];
  });
  ipcMain.handle("local:open",async(_,showKey:boolean)=>{
    const error=await shell.openPath(showKey ? path.dirname(key) : config().folder);
    if(error) throw new Error(error);
  });
  let saving=false;
  ipcMain.handle("local:save",async(_,input:Schedule)=>{
    if(saving) throw new Error("A schedule is already being saved.");
    const {daily,changes,time,folder}=input;
    const keepLatest=validateKeep(input.keepLatest);
    if(typeof daily!=="boolean" || typeof changes!=="boolean" || typeof time!=="string" ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(time) || typeof folder!=="string" || !path.isAbsolute(folder))
      throw new Error("Choose a folder and a valid time.");
    saving=true;
    try {
      const active=daily || changes;
      if(active){
        if(!isolated && path.resolve(folder).toLowerCase().startsWith(path.dirname(process.execPath).toLowerCase()+path.sep) ||
          path.resolve(folder).toLowerCase()===path.dirname(process.execPath).toLowerCase())
          throw new Error("Choose a folder outside the installation directory.");
        if(folder===defaults.folder) fs.mkdirSync(folder,{recursive:true});
        const probe=path.join(folder,".dmr-"+randomUUID());
        fs.writeFileSync(probe,"",{flag:"wx"});
        fs.unlinkSync(probe);
        if(!fs.existsSync(key)){
          if(fs.existsSync(file) || root===legacy) throw new Error("Recovery key missing. Restore passphrase.txt before continuing.");
          fs.mkdirSync(path.dirname(key),{recursive:true});
          fs.writeFileSync(key,randomBytes(32).toString("hex"),{flag:"wx",flush:true});
        }
      }
      const temp=file+"."+randomUUID();
      fs.writeFileSync(temp,JSON.stringify({daily,changes,time,folder,keepLatest,previousFolders:[...new Set(folders())].filter(f=>f!==folder)}),{flag:"wx",flush:true});
      if(!isolated){
        fs.copyFileSync(path.join(__dirname,"daily-backup.cjs"),worker);
        const command=workerCommand(process.execPath);
        const script=[
          "$ErrorActionPreference='Stop'",
          "$name='Daily Maintain Routine Backup'",
          "$user=[Security.Principal.WindowsIdentity]::GetCurrent().Name",
          "$who=New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited",
          "$options=New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 1)",
          "$action=New-ScheduledTaskAction -Execute ($env:WINDIR+'\\System32\\WindowsPowerShell\\v1.0\\powershell.exe') -Argument '-NoLogo -NoProfile -NonInteractive -WindowStyle Hidden -EncodedCommand "+encoded(command)+"'",
          "$triggers=@(New-ScheduledTaskTrigger -AtLogOn -User $user)",
          daily ? "$triggers+=New-ScheduledTaskTrigger -Daily -At ([DateTime]::Today.AddMinutes("+ (Number(time.slice(0,2))*60+Number(time.slice(3))) +"))" : "",
          changes ? "$triggers+=New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(15) -RepetitionInterval (New-TimeSpan -Minutes 15)" : "",
          active ? "Register-ScheduledTask -TaskName $name -Principal $who -Action $action -Trigger $triggers -Settings $options -Force | Out-Null" :
          "if(Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue){Disable-ScheduledTask -TaskName $name | Out-Null}"
        ].join("\n");
        await run(path.join(process.env.WINDIR!,"System32","WindowsPowerShell","v1.0","powershell.exe"),
          ["-NoProfile","-NonInteractive","-EncodedCommand",encoded(script)],{windowsHide:true,timeout:45000});
      }
      fs.renameSync(temp,file);
      if(active && !isolated) await run("schtasks.exe",["/Run","/TN","Daily Maintain Routine Backup"],{windowsHide:true});
      return status();
    } finally {saving=false;}
  });
  return async (save:(destination:string,passphrase:string)=>Promise<void>)=>{
    if(saving || changingHistory) throw Error("Backup settings or history are busy. Try again.");
    const destination=path.join(root,"Before-update-"+new Date().toISOString().replace(/:/g,"-")+"-"+randomUUID()+".dmrbackup");
    if(!fs.existsSync(key)){
      if(fs.existsSync(file) || root===legacy || (fs.existsSync(root) && fs.readdirSync(root).some(name=>name.endsWith(".dmrbackup"))))
        throw Error("Recovery key missing. Restore passphrase.txt before continuing.");
      fs.mkdirSync(path.dirname(key),{recursive:true});
      fs.writeFileSync(key,randomBytes(32).toString("hex"),{flag:"wx",flush:true});
    }
    await save(destination,fs.readFileSync(key,"utf8").trim());
  };
}
