import {useEffect,useRef,useState} from "react";
import {createRoot} from "react-dom/client";
import WorkbookEditor from "./components/WorkbookEditor";
import "./guest.css";

type Attachment={id:string,name:string,mime:string};
type Task={id:number,title:string,description:string,priority:string,date:string|null,status:string,assignee:string,requester:string,version:string,created_at:string,completed_at:string|null,estimated_minutes:number,work_order:number|null,files?:Attachment[]};
const token=location.hash.slice(1);
const refresh=()=>document.getElementById("refresh")?.click();
async function api(path:string,body?:ArrayBuffer|string,version=""){
  const res=await fetch(path,{headers:{"X-Project-Invite":token,"X-Version":version},method:body===undefined?"GET":"PUT",body});
  if(!res.ok)throw Error(res.status===409?"Changed elsewhere. Copy your edits, refresh and reopen.":res.status===403?"Link expired or permission denied.":res.status===429?"Invite limit reached.":"Could not open or save. Check the file format, size or task details.");
  return res;
}
function AttachmentView({item,path,edit,back,guard}:{item:Attachment,path:string,edit:boolean,back:()=>void,guard:{current:()=>boolean}}){
  const [file,setFile]=useState<File>(),[url,setUrl]=useState(""),[error,setError]=useState("");
  const [text,setText]=useState<string>(),[saved,setSaved]=useState<string>(),[busy,setBusy]=useState(false);
  const version=useRef("");
  const book=/\.xlsx$/i.test(item.name);
  useEffect(()=>{
    let active=true;
    (async()=>{
      const response=await api(path),bytes=await response.arrayBuffer();
      if(!active)return;
      version.current=response.headers.get("X-Version")!;
      setFile(new File([bytes],item.name,{type:item.mime}));
      if(/\.(log|txt|csv|json)$/i.test(item.name)){
        try{
          const s=new TextDecoder("utf8",{fatal:true,ignoreBOM:true}).decode(bytes);
          if(!s.includes("\0")){setText(s);setSaved(s)}
        }catch{/* Keep other encodings available as downloads. */}
      }
    })().catch(e=>active&&setError(String(e)));
    return ()=>{active=false};
  },[path]);
  useEffect(()=>{
    if(!file||book)return;
    const link=URL.createObjectURL(file);setUrl(link);
    return ()=>URL.revokeObjectURL(link);
  },[file]);
  if(!book)guard.current=()=>!busy&&(text===saved||confirm("Discard unsaved file changes?"));
  async function save(bytes:ArrayBuffer){
    const res=await api(path,bytes,version.current);
    version.current=(await res.json()).version;
    refresh();
  }
  async function replace(next:Blob){
    setBusy(true);setError("");
    try{
      await save(await next.arrayBuffer());
      setFile(new File([next],item.name,{type:item.mime}));
      setSaved(text);setError("Saved to task");
    }catch(e){setError(String(e))}finally{setBusy(false)}
  }
  return <>
    <header><button onClick={back}>← Task</button><strong>{item.name}</strong>{url&&<a href={url} download={item.name}>Download</a>}</header>
    {error&&<p role="status">{error}</p>}
    {!file&&!error&&<p>Opening…</p>}
    {file&&book&&<WorkbookEditor guard={guard} image={{...item,file}} remoteSave={save} readOnly={!edit}/>}
    {url&&<>{item.mime.startsWith("image/")?<img src={url} alt={item.name}/>:item.mime.startsWith("video/")?<video controls src={url}/>:text!==undefined?
      <textarea aria-label="File contents" className="log" value={text} readOnly={!edit||busy} onChange={e=>setText(e.target.value)}/>:<p>Download this file to open it in a compatible application.</p>}
      {edit&&text!==undefined?<button disabled={busy||text===saved} onClick={()=>replace(new Blob([saved?.includes("\r\n")?text.replace(/\r?\n/g,"\r\n"):text]))}>Save file changes</button>:
      edit&&/\.(png|jpe?g|gif|webp|mp4|webm)$/i.test(item.name)&&<label>Replace with the same format<input disabled={busy} type="file" accept={item.mime} onChange={e=>{
        const f=e.target.files?.[0];if(f&&confirm("Replace "+item.name+" for everyone?"))void replace(f);
        e.target.value="";
      }}/></label>}
    </>}
  </>
}
const floating=new Map<number,Window>();
async function float(t:Task){
  let w=floating.get(t.id);
  if(w&&!w.closed){w.focus();return}
  const pip=(window as any).documentPictureInPicture;
  try{w=pip?await pip.requestWindow({width:380,height:360}):window.open("","_blank","popup,width=380,height=360")||undefined}catch{w=undefined}
  if(!w){alert("Allow pop-ups to float this task.");return}
  floating.set(t.id,w);
  const doc=w.document;doc.title="Pinned task";
  for(const [tag,s] of [["small",t.status.replace("_"," ")+" · "+(t.date||"Unscheduled")+" · "+t.priority],["h2",t.title],["p",t.assignee],["div",t.description]]){
    const x=doc.createElement(tag);x.textContent=s;doc.body.append(x);
  }
  doc.body.style.cssText="white-space:pre-wrap;overflow-wrap:anywhere;font:15px/1.5 system-ui;padding:15px;color:#182342;background:#f4f6fb";
}
const accept=".png,.jpg,.jpeg,.gif,.webp,.xlsx,.xls,.xlsm,.xlsb,.csv,.txt,.log,.json,.mp4,.webm";
const limits="Up to 8 files per task · Images 10 MB · Excel/CSV 25 MB · Text/logs 5 MB · Video 100 MB · 120 MB per upload";
(document.getElementById("newFiles") as HTMLInputElement).accept=accept;
document.getElementById("limits")!.textContent=limits;
function batch(files:FileList,payload?:object){
  if(!files.length||files.length>8)throw Error("Select 1–8 files.");
  const body=new FormData();
  let total=0;
  for(const f of Array.from(files)){
    const ext=f.name.slice(f.name.lastIndexOf(".")).toLowerCase();
    const max=/^\.(mp4|webm)$/.test(ext)?100:/^\.(xls[xmb]?|csv)$/.test(ext)?25:/^\.(txt|log|json)$/.test(ext)?5:10;
    if(!accept.split(",").includes(ext)||!f.size||f.size>max*1024*1024)throw Error(f.name+" — check file type and size.");
    total+=f.size;
    if(total>120*1024*1024)throw Error("Upload up to 120 MB at once.");
    body.append("files",f);
  }
  if(payload)body.append("task",JSON.stringify(payload));
  return body;
}
(window as any).guestBatch=batch;
function Detail({task,edit,upload}:{task:Task,edit:boolean,upload:boolean}){
  const dialog=useRef<HTMLDialogElement>(null),guard=useRef(()=>true);
  const [item,setItem]=useState<Attachment>(),[message,setMessage]=useState(""),[busy,setBusy]=useState(false);
  const [t,set]=useState(task);
  const [base,setBase]=useState(task);
  const path="/tasks/"+task.id,dirty=t!==base;
  const picker=useRef<HTMLInputElement>(null);
  const [selected,select]=useState(0);
  async function attach(){
    setBusy(true);setMessage("Uploading…");
    try{
      const res=await fetch(path,{method:"POST",headers:{"X-Project-Invite":token,"X-Version":base.version},body:batch(picker.current!.files!)});
      const result=await res.json().catch(()=>({}));
      if(!res.ok)throw Error(result.error||(res.status===409?"Task changed. Refresh and reopen it.":"Upload failed. Check your link and permissions."));
      const next={...base,...result};
      setBase(next);set(dirty?{...t,...result}:next);
      picker.current!.value="";select(0);setMessage("Files attached to task.");refresh();
    }catch(e){setMessage(String(e))}finally{setBusy(false)}
  }
  useEffect(()=>{dialog.current?.showModal()},[]);
  function close(){
    if(busy||!guard.current())return;
    if(item){guard.current=()=>true;setItem(undefined);return}
    if(!dirty||confirm("Discard unsaved task changes?"))root.render(null);
  }
  async function submit(){
    setBusy(true);setMessage("");
    try{
      const {title,description,status,priority,assignee,date}=t;
      await api(path,JSON.stringify({title,description,status,priority,assignee,date:date||""}),base.version);
      root.render(null);refresh();
    }catch(e){setMessage(String(e))}finally{setBusy(false)}
  }
  const field=(key:keyof Task)=>({disabled:!edit||busy,value:String(t[key]??""),onChange:(e:{target:{value:string}})=>set({...t,[key]:e.target.value})});
  return <dialog ref={dialog} className="work-dialog" onCancel={e=>{e.preventDefault();close()}}>
    <header>{item?"Attachment":"Task details"}<button onClick={close}>{item?"Back to task":"Close"}</button></header>
    {item?<AttachmentView guard={guard} item={item} path={path+"/files/"+item.id} edit={edit} back={close}/>:<>
      <h2>{task.title}</h2>
      <p>Requested by {task.requester||"—"} · {task.estimated_minutes} min · Order {task.work_order??"—"}<br/>Created {new Date(task.created_at).toLocaleString()}{task.completed_at&&" · Completed "+new Date(task.completed_at).toLocaleString()}</p>
      <div className="fields">
        {edit&&<label className="wide">Title<input {...field("title")} maxLength={240}/></label>}
        {edit?<label className="wide">Description<textarea rows={5} {...field("description")}/></label>:<div className="wide description">{t.description||"No description"}</div>}
        <label>Status<select {...field("status")}><option value="todo">To do</option><option value="in_progress">In progress</option><option value="done">Done</option></select></label>
        <label>Priority<select {...field("priority")}><option>low</option><option>medium</option><option>high</option></select></label>
        <label>Scheduled date<input type="date" {...field("date")}/></label>
        <label>Assigned to<input {...field("assignee")} placeholder="Unassigned"/></label>
      </div>
      <section><button onClick={()=>float(task)} title="Opens a snapshot in a floating window or pop-up">Float task ↗</button>
      {edit&&<button type="submit" disabled={busy||!dirty||!t.title.trim()} onClick={submit}>Save task</button>}</section>
      <p role="alert">{message}</p>
      <h3>Attachments</h3>
      {upload&&<div className="uploadBox">
        <label>Attach files<input type="file" multiple accept={accept} disabled={busy} ref={picker} onChange={e=>select(e.target.files?.length||0)}/></label>
        <small>{limits}</small>
        <button disabled={busy||!selected} onClick={attach}>Upload{selected?" ("+selected+")":""}</button>
      </div>}
      {t.files?t.files.length?t.files.map(f=><button className="attachment" key={f.id} disabled={busy} onClick={()=>setItem(f)}>{f.name} ↗</button>):"No files":"The owner has not shared files."}
    </>}
  </dialog>
}
const root=createRoot(document.getElementById("detail")!);
(window as any).openGuestTask=(task:Task,edit:boolean,upload:boolean)=>root.render(<Detail upload={upload} key={task.id} task={task} edit={edit}/>);
function stop(){root.render(null);floating.forEach(w=>w.close());floating.clear()}
window.addEventListener("guest-stop",stop);
window.addEventListener("pagehide",stop);
