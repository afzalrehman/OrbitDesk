import {execFile,spawn} from "node:child_process";
import {promisify} from "node:util";
import {createHash} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {LocalDatabase} from "./db";
import {imageId} from "./taskImages";
import {workbookLimit} from "./spreadsheets";

export async function findExcel(){
  if(process.platform!=="win32")return "";
  const reg=path.join(process.env.SystemRoot||"C:\\Windows","System32","reg.exe");
  const candidates=await Promise.all(["HKCU\\Software","HKLM\\Software","HKLM\\Software\\WOW6432Node"].map(async root=>{
    const result=await promisify(execFile)(reg,["query",root+"\\Microsoft\\Windows\\CurrentVersion\\App Paths\\excel.exe","/ve"],{windowsHide:true,timeout:3000}).catch(()=>null);
    return result?.stdout.match(/REG_(?:EXPAND_)?SZ\s+(.+)/i)?.[1].trim().replace(/^"|"$/g,"")||"";
  }));
  for(const root of [process.env.ProgramFiles,process.env["ProgramFiles(x86)"]]){
    if(root)for(const office of ["root\\Office16","Office16","Office15","Office14"])
      candidates.push(path.join(root,"Microsoft Office",office,"EXCEL.EXE"));
  }
  return candidates.find(file=>/^[a-z]:\\/i.test(file)&&path.basename(file).toLowerCase()==="excel.exe"&&fs.existsSync(file))||"";
}
const digest=(b:Buffer)=>createHash("sha256").update(b).digest("hex");
type Session={file:string,id:string,task:number,hash:string,stamp:string,pid:number};
export class ExcelBridge{
  private sessions=new Map<string,Session>();
  constructor(private home:string,private db:LocalDatabase,private notify:(text:string)=>void){}
  private fileStamp(file:string){
    const s=fs.statSync(file);
    if(!s.isFile()||s.size>workbookLimit)throw Error("Workbook exceeds 25 MB.");
    return [s.size,s.mtimeMs,s.ctimeMs].join("-");
  }
  private record(s:Session){
    const meta=path.join(path.dirname(s.file),"session.json");
    fs.writeFileSync(meta+".new",JSON.stringify({task:s.task,hash:s.hash,pid:s.pid,name:path.basename(s.file)}),{flush:true});
    fs.renameSync(meta+".new",meta);
  }
  sync(s:Session,force=false){
    const stamp=this.fileStamp(s.file);
    if(!force&&s.stamp===stamp)return;
    const data=fs.readFileSync(s.file);
    const hash=digest(data);
    if(hash!==s.hash){
      const old=this.db.readTaskImage(s.task,s.id);
      const current=digest(Buffer.from(old));
      if(current!==s.hash&&current!==hash)throw Error("The task attachment changed elsewhere.");
      if(current!==hash)this.db.saveWorkbook(s.task,s.id,old,Uint8Array.from(data).buffer);
      s.hash=hash;
      this.record(s);
    }
    s.stamp=stamp;
  }
  private watch(s:Session,release:()=>void){
    this.sessions.set(s.id,s);
    let retries=0,failures=0,reported=false;
    const timer=setInterval(()=>{
      let closed=false;
      try{process.kill(s.pid,0)}catch(err:any){closed=err.code==="ESRCH"}
      try{
        this.sync(s,closed);
        failures=0;
        if(!closed)return;
        fs.unlinkSync(s.file);
        fs.unlinkSync(path.join(path.dirname(s.file),"session.json"));
        try{fs.rmdirSync(path.dirname(s.file))}catch{/* Office may retain a lock file */}
      }catch(error){
        if(++failures>=4&&!reported){
          this.notify("Excel changes could not sync. Your working copy is at "+s.file+"\n"+String(error));
          reported=true;
        }
        if(!closed||++retries<5)return;
      }
      clearInterval(timer);
      this.sessions.delete(s.id);
      release();
    },1200);
    timer.unref();
  }
  restore(){
    if(!fs.existsSync(this.home))return;
    for(const id of fs.readdirSync(this.home)){
      if(!imageId.test(id))continue;
      const dir=path.join(this.home,id);
      try{
        const meta=JSON.parse(fs.readFileSync(path.join(dir,"session.json"),"utf8"));
        if(!Number.isSafeInteger(meta.pid)||meta.pid<1||!Number.isSafeInteger(meta.task)||!this.valid(meta.name))continue;
        this.watch({...meta,file:path.join(dir,meta.name),id,stamp:""},()=>{});
      }catch{/* Keep incomplete working copies for recovery. */}
    }
  }
  private valid(name:string){
    return typeof name==="string"&&name.length<=180&&!/[<>:"/\\|?*\x00-\x1f]/.test(name)&&! /^(con|prn|aux|nul|com\d|lpt\d)\./i.test(name)&&/\.xls[xmb]?$/i.test(name);
  }
  async open(task:number,id:string,exe:string,release:()=>void){
    if(!exe||!fs.existsSync(exe))return false;
    const image=this.db.getPinnedTask(task)?.task.images.find(i=>i.id===id);
    if(!image||!imageId.test(id)||!this.valid(image.name))throw Error("Use the built-in preview for this attachment.");
    if(this.sessions.has(id))throw Error("Already open in Excel. Switch to the Excel window.");
    const src=Buffer.from(this.db.readTaskImage(task,id));
    const dir=path.join(this.home,id);
    fs.mkdirSync(this.home,{recursive:true});
    if(fs.existsSync(dir))throw Error("Review the previous Excel working copy in "+dir);
    fs.mkdirSync(dir);
    const file=path.join(dir,image.name);
    const s:Session={file,task,id,hash:digest(src),stamp:"",pid:0};
    try{
      fs.writeFileSync(file,src,{flag:"wx"});
      // Preserve Office's untrusted-file protections for shared attachments.
      if(process.platform==="win32")fs.writeFileSync(file+":Zone.Identifier","[ZoneTransfer]\r\nZoneId=3\r\n");
      s.stamp=this.fileStamp(file);
      const child=spawn(exe,["/x",file],{detached:true,stdio:"ignore",windowsHide:false});
      await new Promise<void>((resolve,reject)=>{child.once("error",reject);child.once("spawn",resolve)});
      s.pid=child.pid!;
      child.unref();
      this.watch(s,release);
      this.record(s);
      return true;
    }catch(e){
      if(!s.pid){
        fs.rmSync(file,{force:true});
        try{fs.rmdirSync(dir)}catch{}
      }
      throw e;
    }
  }
}