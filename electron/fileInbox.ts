import {transferMeter} from "./transferMeter";
import {createHash,randomBytes,randomInt,randomUUID,timingSafeEqual} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type {IncomingMessage,ServerResponse} from "node:http";

type Part={name:string;id:string;key:string;identity:string;size:number;file:string;opened:boolean;bytes:number;rate:ReturnType<typeof transferMeter>};
export type Transfer={stats:string;name:string;size:number;bytes:number;percent:number;state:"receiving"|"saved"|"failed"|"paused"};
export type Receipt={folder?:string;id:string;name:string;sender:string;size:number;time:number};
export type DropLink={folder:string;link:string;code:string;expiry:number;sender:string;used:number};
const MB=1024*1024;
const extensions=".png,.jpeg,.jpg,.webp,.gif,.mp4,.webm,.mov,.txt,.log,.json,.csv,.xlsx,.xls,.xlsm,.xlsb,.pdf,.doc,.docx,.ppt,.pptx,.zip,.7z,.rar,.mp3,.wav,.ods,.odt";
const allowed=(s:string)=>extensions.split(",").includes(path.extname(s).toLowerCase())&&s.length<=180&&!/[<>:"/\\|?*\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(s)&&! /^(con|prn|aux|nul|com\d|lpt\d)\./i.test(s);

export class FileInbox{
  private current?:DropLink;
  private failures=0;
  private locked=0;
  private busy=false;
  transfer:Transfer|null=null;
  constructor(private dir:string,private received:(file:Receipt)=>void,private progress:(t:Transfer)=>void=()=>{}){}
  destination(){
    const pref=path.join(this.dir,"destination.txt");
    return fs.existsSync(pref)?fs.readFileSync(pref,"utf8"):"";
  }
  choose(folder:string){
    if(this.status()||this.busy)throw Error("Stop the upload link before changing folders.");
    if(!path.isAbsolute(folder)||!fs.statSync(folder).isDirectory())throw Error("Select a folder.");
    const target=fs.realpathSync(folder);
    if(target.toLowerCase()===path.resolve(this.dir).toLowerCase())throw Error("Select a folder outside the inbox metadata directory.");
    fs.accessSync(target,fs.constants.W_OK);
    fs.mkdirSync(this.dir,{recursive:true});
    fs.writeFileSync(path.join(this.dir,"destination.txt"),target,{flush:true});
    this.transfer=null;
  }
  status(){
    if(this.current&&this.current.expiry<=Date.now())this.stop();
    return this.current||null;
  }
  private parts=new Map<string,Part>();
  private completed=new Map<string,string>();
  private idle?:NodeJS.Timeout;
  private report(part:Part,state:Transfer["state"]){
    clearTimeout(this.idle);
    const {name,size,bytes}=part;
    const percent=state==="saved"?100:Math.min(99,Math.floor(bytes*100/size));
    const stats=part.rate(bytes,size);
    const paused=state==="paused"||state==="failed";
    this.transfer={name,size,bytes,percent,state,stats:paused?"0 B/s · "+(state==="paused"?"Waiting to resume":"Stopped"):stats.label};
    if(state==="receiving"&&part.key){
      this.idle=setTimeout(()=>{if(this.parts.get(part.key)===part)this.report(part,"paused")},10000);
      this.idle.unref();
    }
    try{this.progress(this.transfer)}catch{console.warn("Inbox progress display unavailable.")}
  }
  private discard(part:Part){
    this.parts.delete(part.key);
    if(part.opened)try{fs.rmSync(part.file,{force:true})}catch{console.warn("Could not remove incomplete inbox transfer.")}
  }
  stop(){
    this.current=undefined;
    clearTimeout(this.idle);
    for(const part of this.parts.values())this.discard(part);
    this.completed.clear();
    if(this.transfer&&["receiving","paused"].includes(this.transfer.state)){
      this.transfer={...this.transfer,state:"failed",stats:"Link stopped"};
      try{this.progress(this.transfer)}catch{console.warn("Inbox progress display unavailable.")}
    }
  }
  create(url:string,sender:string,hours:number,code=""){
    const folder=this.destination();
    if(!folder||!fs.existsSync(folder))throw Error("Choose a destination folder before creating a link.");
    if(code&&!/^\d{8}$/.test(code))throw Error("Use an 8-digit code.");
    this.transfer=null;
    if(this.status()||!sender.trim()||sender.length>80||![1,8,24,72].includes(hours))throw Error("Choose a sender and expiry, or stop the existing link.");
    this.failures=this.locked=0;
    this.current={folder,link:url+"/inbox#"+randomBytes(32).toString("base64url"),code:code||String(randomInt(10000000,100000000)),sender:sender.trim(),expiry:Date.now()+hours*3600000,used:0};
    return this.current;
  }
  list():Receipt[]{
    if(!fs.existsSync(this.dir))return [];
    const rows:Receipt[]=[];
    for(const file of fs.readdirSync(this.dir)){
      if(!/^[0-9a-f-]{36}\.json$/.test(file))continue;
      try{
        const row=JSON.parse(fs.readFileSync(path.join(this.dir,file),"utf8"));
        if(row.id+".json"===file&&allowed(row.name)&&fs.existsSync(this.source(row.id,row)))rows.push(row);
      }catch{/* Skip incomplete receipts. */}
    }
    return rows.sort((a,b)=>b.time-a.time);
  }
  source(id:string,receipt?:Receipt){
    if(!/^[0-9a-f-]{36}$/.test(id))throw Error("Invalid file.");
    const row=receipt??JSON.parse(fs.readFileSync(path.join(this.dir,id+".json"),"utf8"));
    if(row.folder&&row.id===id&&allowed(row.name)&&path.isAbsolute(row.folder))return path.join(row.folder,row.name);
    return path.join(this.dir,id+".data");
  }
  async handle(req:IncomingMessage,res:ServerResponse,nonce:string){
    if(req.method==="GET"){
      res.setHeader("Content-Type","text/html; charset=utf-8");res.end(page(nonce));return;
    }
    const end=(status:number,text:string)=>{res.writeHead(status,{"Content-Type":"text/plain"});res.end(text)};
    if(req.method!=="POST")return end(405,"Uploads only.");
    const link=this.status();
    if(!link||req.headers["x-inbox"]!==link.link.split("#")[1])return end(403,"Invalid or expired link.");
    if(this.locked>Date.now())return end(429,"Too many attempts. Wait a minute.");
    const code=String(req.headers["x-code"]||"");
    if(!/^\d{8}$/.test(code)||!timingSafeEqual(Buffer.from(code),Buffer.from(link.code))){
      if(++this.failures>=5){this.failures=0;this.locked=Date.now()+60000}
      return end(403,"Incorrect code.");
    }
    const length=Number(req.headers["content-length"]||0);
    const key=String(req.headers["x-upload"]||"");
    const digest=String(req.headers["x-hash"]||"");
    const size=key?Number(req.headers["x-size"]):length;
    const offset=key?Number(req.headers["x-offset"]):0;
    const name=decodeURIComponent(String(req.headers["x-name"]||"")).trim();
    if(!allowed(name))return end(400,"Unsupported file type or name.");
    if(key&&(!/^[a-f0-9-]{36}$/.test(key)||!/^([a-f0-9]{64})$/.test(digest)))return end(400,"Invalid upload identity.");
    if(!Number.isSafeInteger(size)||size<=0||size>100*MB)return end(413,"Use a non-empty file up to 100 MB.");
    const identity=JSON.stringify([name,size,digest]);
    const previous=this.parts.get(key);
    const done=this.completed.get(key);
    if((previous&&previous.identity!==identity)||(done&&done!==identity))return end(409,"The file changed. Select the original file.");
    const acknowledge=(bytes:number)=>{
      res.setHeader("X-Received",String(bytes));
      return end(bytes===size?201:200,"Received");
    };
    if(done)return acknowledge(size);
    if(this.busy){res.setHeader("X-Busy","1");return end(429,"Another file is uploading. Try again shortly.")}
    if(key&&req.headers["x-offset"]==="probe"&&!length)return acknowledge(previous?.bytes||0);
    if(!Number.isSafeInteger(offset)||offset<0||!length||offset+length>size)return end(400,"Invalid file range.");
    if(offset!==(previous?.bytes||0))return acknowledge(previous?.bytes||0);
    if(!previous){
      let reserved=link.used;
      for(const item of this.parts.values())reserved+=item.size;
      if(this.parts.size>=16||reserved+size>512*MB)return end(413,"Resume pending files first or request a new link. Link limit is 512 MB.");
    }
    const id=previous?.id||randomUUID();
    const part:Part=previous||{name,id,key,identity,size,file:path.join(link.folder,".dmr-"+id+".part"),opened:false,bytes:0,rate:transferMeter(0)};
    const file=part.file;
    if(previous&&this.transfer?.state==="paused")part.rate=transferMeter(offset);
    this.busy=true;
    // Release a stalled socket so a reconnect can negotiate the saved offset.
    if(key)req.setTimeout(30000,()=>req.destroy());
    this.parts.set(key,part);
    let keep=false,committed=false;
    try{
      fs.mkdirSync(this.dir,{recursive:true});
      const handle=await fs.promises.open(file,previous?"r+":"wx");
      part.opened=true;
      try{
        if((await handle.stat()).size!==offset)throw Error("Partial file changed");
        this.report(part,"receiving");
        for await(const chunk of req){
          if(part.bytes+chunk.length>size||this.status()!==link)return end(403,"Link stopped.");
          let written=0;
          while(written<chunk.length){
            const result=await handle.write(chunk,written,chunk.length-written,part.bytes);
            if(!result.bytesWritten)throw Error("Write failed");
            written+=result.bytesWritten;
            part.bytes+=result.bytesWritten;
          }
          this.report(part,"receiving");
        }
      }finally{await handle.close()}
      if(this.status()!==link)return end(403,"Link stopped.");
      if(part.bytes!==size){
        if(!key)return end(400,"Transfer interrupted.");
        keep=true;
        return acknowledge(part.bytes);
      }
      if(key){
        const hash=createHash("sha256");
        for await(const data of fs.createReadStream(file))hash.update(data);
        if(this.status()!==link)return end(403,"Link stopped.");
        if(hash.digest("hex")!==digest)return end(422,"File verification failed. Choose the original file again.");
      }
      const {ext,name:stem}=path.parse(name);
      let savedName=name;
      for(let i=0;;i++){
        if(i>9999)throw Error("Too many files with this name.");
        const suffix=i?" ("+i+")":"";
        savedName=stem.slice(0,180-ext.length-suffix.length)+suffix+ext;
        const dest=path.join(link.folder,savedName);
        try{
          try{fs.linkSync(file,dest)}
          catch(e:any){
            if(e.code==="EEXIST")throw e;
            fs.copyFileSync(file,dest,fs.constants.COPYFILE_EXCL);
          }
          break;
        }catch(e:any){if(e.code!=="EEXIST")throw e}
      }
      const row={id,name:savedName,folder:link.folder,sender:link.sender,size,time:Date.now()};
      fs.writeFileSync(path.join(this.dir,id+".json"),JSON.stringify(row),{flag:"wx"});
      committed=true;
      link.used+=size;
      if(key)this.completed.set(key,identity);
      this.report(part,"saved");
      acknowledge(size);
      this.received(row);
    }catch(error){
      if(key&&!req.complete&&req.destroyed&&this.status()===link&&part.opened&&part.bytes<size){
        keep=true;
        this.report(part,"paused");
        return;
      }
      throw error;
    }finally{
      this.busy=false;
      if(!keep){
        this.discard(part);
        if(!committed)this.report(part,"failed");
      }
    }
  }
}
function page(nonce:string){return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Send files · OrbitDesk</title>
<style nonce="${nonce}">*{box-sizing:border-box}body{margin:0;background:#eef2fb;color:#17233d;font:15px/1.5 system-ui}main{max-width:490px;margin:8vh auto;padding:30px;border-radius:18px;background:white;box-shadow:0 12px 50px #20325c12}b{color:#5046b4}h1{margin:12px 0}p,small{color:#51617c}label{display:grid;gap:6px;font-weight:600;margin:18px 0}input,button{width:100%;min-width:0;border:1px solid #cdd4e7;border-radius:9px;padding:12px;font:inherit}button{background:#5046b4;color:white;cursor:pointer;margin-top:16px}button:disabled{opacity:.6}progress{width:100%;accent-color:#5046b4}#percent{margin-bottom:2px;font-weight:600;overflow-wrap:anywhere}output{display:block;margin-top:12px;overflow-wrap:anywhere;white-space:pre-line}</style>
<main><b>OrbitDesk</b><h1>Send files</h1><p>Enter the code from the recipient. Files go directly to their private inbox.</p>
<form><label>Access code<input id="code" type="password" inputmode="numeric" maxlength="8" pattern="[0-9]{8}" required placeholder="8 digits"></label>
<label>Choose files<input type="file" id="files" multiple required accept="${extensions}"></label>
<small>Images, video, documents, spreadsheets, logs and archives. Up to 100 MB each, 512 MB per link.</small>
<button>Send files</button></form><div id="meter" hidden><p id="percent"></p><progress max="100" value="0"></progress><small id="stats"></small><button type="button" id="retry" hidden>Resume now</button><button type="button" id="later" hidden>Resume later</button></div><output role="status"></output></main>
<script nonce="${nonce}">
const form=document.querySelector("form"),out=document.querySelector("output"),button=form.querySelector("button"),files=document.querySelector("#files"),code=document.querySelector("#code");
const meter=document.querySelector("#meter"),bar=meter.querySelector("progress"),percent=meter.querySelector("p");
const transferMeter=${transferMeter.toString()};
const stats=document.querySelector("#stats");
const retry=document.querySelector("#retry");
const later=document.querySelector("#later");
const pause=ms=>new Promise((resolve,reject)=>{
 const clear=()=>{clearTimeout(timer);window.removeEventListener("online",next);retry.onclick=later.onclick=null;retry.hidden=later.hidden=true};
 const next=()=>{clear();resolve()};
 later.hidden=false;
 later.onclick=()=>{clear();reject(Error("Paused. Select the same file in this tab before the link expires to resume."))};
 const timer=setTimeout(next,ms);window.addEventListener("online",next);retry.onclick=next;
});
async function send(file,index,total){
 const token=location.hash.slice(1);
 const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await file.arrayBuffer())),v=>v.toString(16).padStart(2,"0")).join("");
 const storage="dmr-upload-"+token.slice(0,16)+"-"+digest+"-"+file.name;
 let key=crypto.randomUUID();
 try{key=sessionStorage.getItem(storage)||key;sessionStorage.setItem(storage,key)}catch{}
 let offset=0,rate=transferMeter(0),delay=1000;
 const update=(bytes,done=false)=>{
  const n=done?100:Math.min(99,Math.floor(bytes*100/file.size));
  bar.value=n;percent.textContent="File "+index+" of "+total+" · "+file.name+" · "+n+"%";
  const reading=rate(bytes,file.size);
  stats.textContent=done&&!reading.speed?"Saved · 0s left":reading.label;
 };
 const request=(probe)=>new Promise((resolve,reject)=>{
  const xhr=new XMLHttpRequest();
  xhr.open("POST","/inbox");
  const headers={"X-Inbox":token,"X-Code":code.value,"X-Name":encodeURIComponent(file.name),"X-Upload":key,"X-Hash":digest,"X-Size":file.size,"X-Offset":probe?"probe":offset};
  for(const [header,value] of Object.entries(headers))xhr.setRequestHeader(header,String(value));
  let timer;
  const reset=()=>{clearTimeout(timer);timer=setTimeout(()=>xhr.abort(),30000)};
  xhr.upload.onprogress=e=>{reset();update(offset+e.loaded)};
  const offline=()=>xhr.abort();
  window.addEventListener("offline",offline);
  xhr.onloadend=()=>{clearTimeout(timer);window.removeEventListener("offline",offline)};
  xhr.onerror=xhr.onabort=xhr.ontimeout=()=>resolve(null);
  xhr.onload=()=>{
    const value=xhr.getResponseHeader("X-Received");
    if(xhr.status>=500||xhr.status===404||xhr.status===408||xhr.getResponseHeader("X-Busy")==="1")return resolve(null);
    if(xhr.status!==200&&xhr.status!==201)return reject(Error(xhr.responseText.slice(0,150)||"Upload failed. Check the destination folder."));
    if(value===null||!Number.isSafeInteger(+value)||+value<0||+value>file.size)return reject(Error("Invalid response. Check the link."));
    resolve(+value);
  };
  reset();
  xhr.send(probe?null:file.slice(offset,offset+2097152));
 });
 meter.hidden=false;update(0);
 let probe=true;
 while(offset<file.size){
  const next=navigator.onLine?await request(probe):null;
  if(next===null){
    stats.textContent="0 B/s · Paused";
    out.textContent="Connection interrupted or receiver busy. Retrying automatically… Keep this page open.";
    retry.hidden=false;await pause(delay);retry.hidden=true;
    delay=Math.min(delay*2,15000);probe=true;continue;
  }
  offset=next;
  if(probe){rate=transferMeter(offset);probe=false}
  delay=1000;
  out.textContent="Sending "+file.name+"…";
  update(offset,offset===file.size);
 }
 try{sessionStorage.removeItem(storage)}catch{}
}
form.onsubmit=async e=>{
 e.preventDefault();button.disabled=files.disabled=code.disabled=true;
 const sent=[];
 try{
  for(const file of [...files.files]){
    if(!file.size||file.size>104857600)throw Error("Check file size for "+file.name);
    meter.hidden=true;out.textContent="Preparing "+file.name+"…";
    await send(file,sent.length+1,files.files.length);
    sent.push(file.name);
  }
  out.textContent="Received · "+sent.join(", ");form.reset();
 }catch(error){out.textContent=(sent.length?"Already sent · "+sent.join(", ")+". Select only remaining files. ":"")+error.message;if(sent.length)files.value=""}
 finally{button.disabled=files.disabled=code.disabled=false}
};
</script></html>`}
