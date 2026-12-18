import {useState,useEffect} from "react";
import {Copy,Download,Inbox,Link2,FolderOpen} from "lucide-react";
import WorkspaceDialog from "./WorkspaceDialog";
import type {DropLink,Receipt,Transfer} from "../../electron/fileInbox";

export default function InboxButton(){
  const [open,setOpen]=useState(false);
  const [count,setCount]=useState(0);
  const [progress,showProgress]=useState<Transfer|null>(null);
  useEffect(()=>window.api.onTransfer(showProgress),[]);
  const [tick,setTick]=useState(0);
  useEffect(()=>window.api.onSessionEvent(e=>{
    if(e.type==="inbox-open"){setOpen(true);setCount(0)}
    if(e.type==="inbox"){setTick(n=>n+1);if(!open)setCount(n=>n+1)}
  }),[open]);
  return <>
    <button title="Receive files with a private link and code" className="flex items-center gap-2.5 w-full px-2.5 py-2 rounded-lg text-[13px] hover:bg-slate-800/60" onClick={()=>{setOpen(true);setCount(0)}}>
      <Inbox size={16}/>File inbox {progress&&(progress.state==="receiving"||progress.state==="paused")?<strong>{progress.state==="paused"?"Paused · ":""}{progress.percent}%</strong>:count>0&&<strong>({count})</strong>}
    </button>
    {open&&<WorkspaceDialog title="File inbox" onClose={()=>setOpen(false)}><Panel tick={tick}/></WorkspaceDialog>}
  </>
}
function Panel({tick}:{tick:number}){
  const [files,setFiles]=useState<Receipt[]>([]),[link,setLink]=useState<DropLink|null>(null);
  const [folder,setFolder]=useState(""),[code,setCode]=useState("");
  const [transfer,show]=useState<Transfer|null>(null);
  useEffect(()=>window.api.onTransfer(show),[]);
  const [sender,name]=useState(""),[hours,duration]=useState(8),[busy,setBusy]=useState(false),[message,report]=useState("");
  async function run(action:"choose"|"reveal"|"list"|"create"|"stop"|"save",id?:string){
    if(action!=="list"){setBusy(true);report("")}
    try{
      const info=await window.api.inbox(action,{sender:sender.trim(),hours,id,code});
      setFiles(info.files);setLink(info.link);setFolder(info.folder);show(info.transfer);
      if(action==="create")setCode("");
    }catch(e){report(String(e))}
    finally{if(action!=="list")setBusy(false)}
  }
  useEffect(()=>{void run("list");const t=setInterval(()=>void run("list"),15000);return ()=>clearInterval(t)},[tick]);
  async function copy(text:string,label:string){
    try{await navigator.clipboard.writeText(text);report(label+" copied. Send the code separately.")}
    catch{report("Select and copy manually.")}
  }
  return <div className="p-5 space-y-4 text-sm" style={{maxHeight:"72vh",overflow:"auto"}}>
    <p>Receive files without sharing projects. Interrupted transfers resume while the link stays active. Keep the app running. The link uses ngrok and stops when the app quits.</p>
    <div className="flex gap-3 items-center p-3 rounded-lg" style={{background:"var(--raised)"}}>
      <div className="flex-1 min-w-0"><small>Save incoming files to</small><strong className="block break-all">{folder||"Choose a folder first"}</strong></div>
      {!link&&<button type="button" className="work-button" disabled={busy} onClick={()=>void run("choose")}><FolderOpen size={15}/>{folder?"Change":"Choose folder"}</button>}
    </div>
    {!link?<div className="flex gap-3 items-end flex-wrap">
      <label className="grid gap-1 flex-1">Sender label<input value={sender} onChange={e=>name(e.target.value)} maxLength={80} placeholder="Example sender"/></label>
      <label className="grid gap-1">Expires in<select value={hours} onChange={e=>duration(+e.target.value)}>{[1,8,24,72].map(h=><option key={h} value={h}>{h} hr</option>)}</select></label>
      <label className="grid gap-1 w-full">Access code · optional<input type="password" autoComplete="new-password" inputMode="numeric" maxLength={8} value={code} placeholder="Leave blank to generate an 8-digit code" onChange={e=>setCode(e.target.value.replace(/[^0-9]/g,""))}/></label>
      {code&&code.length!==8&&<small>Enter 8 digits or clear the field.</small>}
      <button className="work-button primary" disabled={busy||!folder||!sender.trim()||!!code&&code.length!==8} onClick={()=>void run("create")}><Link2 size={15}/>{busy?"Connecting…":"Create upload link"}</button>
    </div>:<>
      <strong>{link.sender} · Expires {new Date(link.expiry).toLocaleString()}</strong>
      <div className="flex gap-2"><input className="min-w-0 flex-1" aria-label="Private upload URL" readOnly type="password" value={link.link} onFocus={e=>e.target.select()}/><button className="work-button primary" onClick={()=>copy(link.link,"Link")}><Copy size={14}/> Copy link</button></div>
      <div className="flex items-center gap-3"><code className="text-lg tracking-widest select-all">{link.code}</code><button className="work-button" onClick={()=>copy(link.code,"Code")}>Copy code</button><button disabled={busy} className="work-button danger ml-auto" onClick={()=>void run("stop")}>Stop link</button></div>
      <p>{(link.used/1048576).toFixed(1)} of 512 MB received · Anyone with both the link and code can upload under this label.</p>
    </>}
    {transfer&&<div className="rounded-lg p-3" style={{background:"var(--raised)"}}>
      <div className="flex items-center justify-between gap-2">
        <strong className="truncate">{transfer.state==="saved"?"Saved":transfer.state==="failed"?"Failed":transfer.state==="paused"?"Paused":"Receiving"} · {transfer.name}</strong>
        <b>{transfer.percent}%</b>
      </div>
      <progress aria-label="File received" className="w-full" style={{accentColor:"var(--accent)"}} value={transfer.percent} max={100}/>
      <div className="flex gap-2 justify-between flex-wrap"><small>{(transfer.bytes/1048576).toFixed(2)} / {(transfer.size/1048576).toFixed(2)} MB</small><small>{transfer.stats}</small></div>
    </div>}
    <p role="status" className="break-words">{message}</p>
    <h3 className="font-semibold">Received files · {files.length}</h3>
    <p className="text-xs">Incoming files save directly to the chosen folder. Existing files keep their names. Only open files you trust.</p>
    {files.map(f=><div key={f.id} className="flex gap-3 items-center border-t pt-3" style={{borderColor:"var(--line)"}}>
      <div className="min-w-0 flex-1"><strong className="block truncate" title={f.name}>{f.name}</strong><small>{f.sender} · {new Date(f.time).toLocaleString()} · {Math.ceil(f.size/1024)} KB</small></div>
      {f.folder&&<button className="work-icon" title={"Show in "+f.folder} disabled={busy} onClick={()=>void run("reveal",f.id)}><FolderOpen size={16}/></button>}
      <button className="work-button" disabled={busy} onClick={()=>void run("save",f.id)}><Download size={14}/>Save as</button>
    </div>)}
  </div>
}