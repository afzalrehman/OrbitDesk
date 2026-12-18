import {createServer,IncomingMessage,ServerResponse} from "node:http";
import {attachmentLimit} from "./taskImages";
import {createHash,randomBytes} from "node:crypto";
import {spawn} from "node:child_process";
import {createInterface} from "node:readline";
import fs from "node:fs";
import path from "node:path";
import type {LocalDatabase,TaskRow} from "./db";
import type {FileInbox} from "./fileInbox";
import {guestPage} from "./guestPage";

import type {GuestActivity} from "./guestActivity";
type Access={files:boolean;edit:boolean;upload:boolean};
const revision=(data:Buffer|string)=>createHash("sha256").update(data).digest("hex");
type Invite={access:Access;uploaded:number;writes:number;project:number;created:string;name:string;token:string;expiry:number;added:number;requests:Map<string,number>};
type Tunnel={url:string;close:()=>void};
type Start=(port:number,lost:()=>void)=>Promise<Tunnel>;

export const ngrok:Start=async(port,lost)=>{
  const exe=[path.join(process.env.APPDATA||"","npm","node_modules","ngrok","bin","ngrok.exe"),
    path.join(process.env.LOCALAPPDATA||"","Microsoft","WinGet","Links","ngrok.exe"),
    path.join(process.env.ProgramFiles||"","ngrok","ngrok.exe")]
    .find(f=>path.isAbsolute(f)&&fs.existsSync(f));
  if(!exe)throw Error("ngrok.exe not found. Install and configure ngrok on this PC.");
  return new Promise((resolve,reject)=>{
    const child=spawn(exe,["http","http://127.0.0.1:"+port,"--inspect=false","--log=stdout","--log-format=json","--log-level=info"],{windowsHide:true,stdio:["ignore","pipe","pipe"]});
    let connected=false,closing=false,code="";
    const close=()=>{closing=true;clearTimeout(timer);if(child.exitCode===null&&!child.killed)child.kill()};
    const fail=()=>{
      if(closing)return;
      close();
      if(connected)lost();
      else reject(Error("Could not start ngrok. Check the internet connection, account and active endpoints. "+code));
    };
    const timer=setTimeout(fail,25000);
    child.once("error",fail);
    child.once("exit",fail);
    for(const stream of [child.stdout,child.stderr])createInterface({input:stream}).on("line",line=>{
      code=line.match(/ERR_NGROK_\d+/)?.[0]||code;
      if(connected||closing)return;
      try{
        const msg=JSON.parse(line);
        if(msg.msg!=="started tunnel"||typeof msg.url!=="string")return;
        const u=new URL(msg.url);
        if(u.protocol!=="https:"||u.username||u.password)return;
        connected=true;
        clearTimeout(timer);
        resolve({url:u.origin,close});
      }catch{/* Ignore non-JSON diagnostics. */}
    });
  });
};

export class GuestLinks{
  private invites=new Map<string,Invite>();
  private server?:ReturnType<typeof createServer>;
  private tunnel?:Tunnel;
  private opening=false;
  private uploading=false;
  private generation=0;
  private interval:NodeJS.Timeout;
  constructor(private db:LocalDatabase,private changed:(message:string,activity?:GuestActivity)=>void,private start:Start=ngrok,private inbox?:FileInbox){
    this.interval=setInterval(()=>this.prune(),15000);
    this.interval.unref();
  }
  private prune(){
    for(const [key,v] of this.invites)if(v.expiry<=Date.now())this.invites.delete(key);
    if(!this.inbox?.status()&&!this.invites.size&&!this.opening&&this.server)this.stop();
  }
  stop(){
    this.generation++;
    this.invites.clear();this.inbox?.stop();
    this.tunnel?.close();this.tunnel=undefined;
    this.server?.close();this.server?.closeAllConnections();this.server=undefined;
  }
  dispose(){clearInterval(this.interval);this.stop()}
  revoke(id:number){
    for(const [key,v] of this.invites)if(v.project===id)this.invites.delete(key);
    this.prune();
  }
  status(id:number){
    this.prune();
    const v=[...this.invites.values()].find(i=>i.project===id);
    return v&&this.tunnel?{access:v.access,name:v.name,expiry:v.expiry,added:v.added,link:this.tunnel.url+"/#"+v.token}:null;
  }
  async create(id:number,name:string,hours:number,access?:Access){
    const p=this.db.listProjects().find(p=>p.id===id);
    if(!p||typeof name!=="string"||!name.trim()||name.length>80||/[\x00-\x1f]/.test(name)||![1,8,24,72].includes(hours))throw Error("Choose a project, guest name and expiry.");
    if(this.opening||this.status(id))throw Error("A link is already active or starting.");
    return this.withTunnel(()=>{
      if(!this.db.listProjects().some(row=>row.id===id&&row.created_at===p.created_at))throw Error("Project changed.");
      const token=randomBytes(32).toString("base64url");
      this.invites.set(token,{token,writes:0,uploaded:0,access:{upload:access?.upload===true,files:access?.files===true,edit:access?.edit===true},project:id,created:p.created_at,name:name.trim(),expiry:Date.now()+3600000*hours,added:0,requests:new Map()});
      return this.status(id);
    });
  }
  stopInbox(){this.inbox?.stop();this.prune()}
  createInbox(sender:string,hours:number,code=""){
    if(!this.inbox?.destination())throw Error("Choose the inbox folder first.");
    if(!this.inbox||this.opening||this.inbox.status()||!sender.trim()||sender.length>80||![1,8,24,72].includes(hours))throw Error("Choose a sender and expiry or stop the current link.");
    return this.withTunnel(()=>this.inbox!.create(this.tunnel!.url,sender,hours,code));
  }
  private async withTunnel<T>(ready:()=>T){
    this.opening=true;
    const version=this.generation;
    try{
      if(!this.tunnel){
        const server=this.server=createServer({requestTimeout:120000,headersTimeout:8000},(req,res)=>void this.handle(req,res).catch(()=>{if(!res.headersSent)res.writeHead(400);res.end()}));
        server.maxConnections=32;
        await new Promise<void>((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve)});
        const addr=server.address();
        if(!addr||typeof addr==="string")throw Error("Unable to open guest service");
        const tunnel=await this.start(addr.port,()=>{
          if(version!==this.generation)return;
          this.stop();this.changed("Guest links stopped. Recreate them after reconnecting.");
        });
        if(version!==this.generation){tunnel.close();throw Error("Guest service cancelled.")}
        this.tunnel=tunnel;
      }
      if(version!==this.generation)throw Error("Service cancelled.");
      return ready();
    }finally{this.opening=false;this.prune()}
  }
  private async handle(req:IncomingMessage,res:ServerResponse){
    const nonce=randomBytes(18).toString("base64");
    res.setHeader("Cache-Control","no-store");
    res.setHeader("Referrer-Policy","no-referrer");
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("Content-Security-Policy","default-src 'none'; img-src blob:; media-src blob:; style-src-attr 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; script-src 'nonce-"+nonce+"'; style-src 'self' 'nonce-"+nonce+"'");
    if(req.url==="/inbox"&&this.inbox)return this.inbox.handle(req,res,nonce);
    if(req.url==="/"&&req.method==="GET"){
      res.setHeader("Content-Type","text/html; charset=utf-8");res.end(guestPage(nonce));return;
    }
    if(req.method==="GET"&&(req.url==="/guest.js"||req.url==="/guest.css")){
      res.setHeader("Content-Type",req.url.endsWith("js")?"text/javascript":"text/css");
      res.end(fs.readFileSync(path.join(__dirname,req.url.slice(1).replace("guest.","guest-web."))));return;
    }
    const send=(code:number,value:unknown)=>{res.writeHead(code,{"Content-Type":"application/json"});res.end(JSON.stringify(value))};
    const resource=/^\/tasks\/(\d+)(?:\/files\/([a-f0-9-]{36}))?$/.exec(req.url||"");
    if(!resource&&(req.url!=="/tasks"||!["GET","POST"].includes(req.method||"")))return send(404,{});
    const v=this.invites.get(req.headers["x-project-invite"] as string);
    const valid=()=>v&&this.invites.get(v.token)===v&&v.expiry>Date.now();
    if(!v||!valid())return send(403,{});
    const p=this.db.listProjects().find(p=>p.id===v.project&&p.created_at===v.created);
    if(!p)return send(403,{});
    const notify=(task:TaskRow,action:string)=>{
      const event={projectId:p.id,taskId:task.id,created:task.created_at,guest:v.name,project:p.name,title:task.title,action,time:Date.now()};
      try{this.changed(v.name+" · "+p.name+" · "+action+" · "+task.title,event)}
      catch{console.warn("Guest change saved but notification failed.")}
    };
    const uploadLabel=(files:{name:string}[])=>files.length===1?"uploaded "+files[0].name:"uploaded "+files.length+" files";
    if(req.method==="POST"&&!resource?.[2]){
      const type=req.headers["content-type"]||"";
      const multipart=type.startsWith("multipart/form-data;");
      if(resource&&!multipart)return send(415,{});
      if(!multipart&&type!=="application/json")return send(415,{});
      if(multipart&&!v.access.upload)return send(403,{});
      if(multipart&&this.uploading)return send(429,{error:"Another upload is running. Try again shortly."});
      if(multipart)this.uploading=true;
      try{
        const limit=multipart?121*1024*1024:24000;
        if(Number(req.headers["content-length"])>limit)return send(413,{error:"Upload up to 120 MB at a time."});
        const chunks:Buffer[]=[];let length=0;
        for await(const chunk of req){
          length+=chunk.length;
          if(length>limit)return send(413,{error:"Upload too large."});
          chunks.push(chunk);
        }
        const add:{name:string;bytes:ArrayBuffer}[]=[];
        let payload="",total=0;
        if(multipart){
          const form=await new Response(new Blob(chunks as BlobPart[]),{headers:{"Content-Type":type}}).formData();
          const files=form.getAll("files");
          if(!files.length||files.length>8)return send(400,{error:"Select 1–8 files."});
          for(const f of files){
            if(typeof f==="string"||!f.size||f.name.length>180||/[\\/:\x00-\x1f]/.test(f.name)||
              !/\.(png|jpe?g|gif|webp|xlsx|xls|xlsm|xlsb|csv|txt|log|json|mp4|webm)$/i.test(f.name))
              return send(400,{error:"Select supported non-empty files with simple filenames."});
            total+=f.size;
            if(total>120*1024*1024||total+v.uploaded>512*1024*1024)return send(413,{error:"Upload limit reached (120 MB per batch, 512 MB per link)."});
            add.push({name:f.name,bytes:await f.arrayBuffer()});
          }
          payload=String(form.get("task")||"");
        }else payload=Buffer.concat(chunks).toString("utf8");
        if(!valid()||!this.db.listProjects().some(x=>x.id===v.project&&x.created_at===v.created))return send(403,{});
        if(resource){
          const id=Number(resource[1]),task=this.db.getPinnedTask(id)?.task;
          if(!task||task.project_id!==v.project)return send(404,{});
          if(req.headers["x-version"]!==revision(JSON.stringify(task)))return send(409,{});
          if(v.writes>=300)return send(429,{});
          if(task.images.length+add.length>8)return send(400,{error:"A task can hold up to 8 attachments."});
          const updated=this.db.updateTask(id,{},{add,remove:[]})!;
          v.writes++;v.uploaded+=total;
          notify(updated,uploadLabel(add));
          return send(200,{version:revision(JSON.stringify(updated)),files:v.access.files?updated.images:undefined});
        }
        if(payload.length>24000)return send(413,{});
        const {title,description,priority,date,key}=JSON.parse(payload);
        if(typeof title!=="string"||!title.trim()||title.length>180||typeof description!=="string"||description.length>3000||
          !["high","medium","low"].includes(priority)||typeof date!=="string"||(date&&!/^\d{4}-\d\d-\d\d$/.test(date))||
          typeof key!=="string"||!/^[\w-]{8,80}$/.test(key))return send(400,{});
        if(v.requests.has(key))return send(200,{ok:true});
        if(v.added>=200||[...v.requests.values()].filter(t=>t>Date.now()-60000).length>=10)return send(429,{});
        const created=this.db.createTask({project_id:v.project,title:title.trim(),description,priority,scheduled_date:date||null,requested_by:v.name,status:"todo"},{add,remove:[]});
        v.requests.set(key,Date.now());v.added++;v.uploaded+=total;
        notify(created,"added a task"+(add.length?" and "+uploadLabel(add):""));
        return send(201,{ok:true});
      }catch{return send(400,{error:"Check task details, file formats and sizes. Nothing uploaded."})}
      finally{if(multipart)this.uploading=false}
    }
    if(resource){
      const taskId=Number(resource[1]),fileId=resource[2];
      const task=this.db.getPinnedTask(taskId)?.task;
      if(!task||task.project_id!==p.id)return send(404,{});
      const file=task.images.find(x=>x.id===fileId);
      if(fileId&&(!v.access.files||!file))return send(404,{});
      if(req.method==="GET"&&file){
        const bytes=Buffer.from(this.db.readTaskImage(taskId,file.id));
        res.writeHead(200,{"Content-Type":"application/octet-stream","Content-Disposition":"attachment","X-Version":revision(bytes)});
        res.end(bytes);return;
      }
      if(req.method!=="PUT"||!v.access.edit)return send(403,{});
      if(v.writes>=300)return send(429,{});
      const limit=file?attachmentLimit(file.mime):48000;
      if(Number(req.headers["content-length"])>limit)return send(413,{});
      const chunks:Buffer[]=[];let size=0;
      for await(const chunk of req){size+=chunk.length;if(size>limit)return send(413,{});chunks.push(chunk)}
      if(!valid())return send(403,{});
      const now=this.db.getPinnedTask(taskId)?.task;
      if(!now||now.project_id!==v.project)return send(404,{});
      const data=Buffer.concat(chunks);
      let version="";
      let action="",saved=now;
      if(file){
        if(!now.images.some(i=>i.id===file.id)||!/\.(xlsx|txt|log|json|csv|png|jpe?g|gif|webp|mp4|webm)$/i.test(file.name))return send(400,{});
        const old=this.db.readTaskImage(taskId,file.id);
        if(req.headers["x-version"]!==revision(Buffer.from(old)))return send(409,{});
        this.db.replaceAttachment(taskId,file.id,old,Uint8Array.from(data).buffer);
        version=revision(data);
        action="updated "+file.name;
      }else{
        if(req.headers["x-version"]!==revision(JSON.stringify(now)))return send(409,{});
        const {title,description,status,date,priority,assignee}=JSON.parse(data.toString("utf8"));
        if(typeof title!=="string"||!title.trim()||title.length>240||typeof description!=="string"||
          !["todo","in_progress","done"].includes(status)||!["low","medium","high"].includes(priority)||
          typeof date!=="string"||typeof assignee!=="string")return send(400,{});
        const updated=this.db.updateTask(taskId,{title,description,status,scheduled_date:date||null,priority,assigned_to:assignee});
        if(!updated)return send(404,{});
        saved=updated;
        const fields=[
          now.title!==saved.title&&"title",now.description!==saved.description&&"description",
          now.status!==saved.status&&"status → "+saved.status.replace("_"," "),
          now.scheduled_date!==saved.scheduled_date&&"date → "+(saved.scheduled_date||"unscheduled"),
          now.priority!==saved.priority&&"priority → "+saved.priority,
          now.assigned_to!==saved.assigned_to&&"assignee → "+(saved.assigned_to||"unassigned")
        ].filter(Boolean);
        action=fields.length?"edited "+fields.join(", "):"saved the task";
        version=revision(JSON.stringify(updated));
      }
      v.writes++;
      notify(saved,action);
      return send(200,{version});
    }
    if(req.method==="GET"){
      const tasks=this.db.listTasks(v.project).map(task=>{
        const {id,title,description,status,scheduled_date,priority,requested_by,assigned_to,created_at,completed_at,work_order,estimated_minutes}=task;
        return {id,title,description,status,date:scheduled_date,priority,requester:requested_by,assignee:assigned_to,created_at,completed_at,work_order,estimated_minutes,
          version:revision(JSON.stringify(task)),files:v.access.files?task.images:undefined};
      });
      return send(200,{project:p.name,name:v.name,tasks,access:v.access});
    }
    return send(405,{});
  }
}
