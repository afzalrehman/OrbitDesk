import {useEffect,useState} from "react";
import {Globe,Copy,Link2,Unlink} from "lucide-react";
import type {GuestInvite} from "../types";

export default function BrowserInvite({id}:{id:number}){
  const [invite,set]=useState<GuestInvite|null>(null);
  const [name,setName]=useState("");
  const [files,setFiles]=useState(false);
  const [upload,setUpload]=useState(false);
  const [edit,setEdit]=useState(false);
  const [hours,setHours]=useState(8);
  const [busy,setBusy]=useState(false);
  const [ready,setReady]=useState(false);
  const [notice,report]=useState("");
  useEffect(()=>{
    let live=true;
    async function refresh(){
      try{
        const data=await window.api.guestLink(id,"status");
        if(live){set(data);setReady(true)}
      }catch(e){if(live)report(String(e))}
    }
    void refresh();
    const timer=setInterval(refresh,10000);
    return ()=>{live=false;clearInterval(timer)};
  },[id]);
  async function run(action:"create"|"stop"){
    setBusy(true);report("");
    try{
      const data=await window.api.guestLink(id,action,name.trim(),hours,{files,edit,upload});
      set(data);
      report(data?"Link ready. Only send it to the intended guest.":"Link stopped. The old link no longer grants access.");
    }catch(e){report(String(e).split("Error: ").pop()||"Link unavailable")}
    finally{setBusy(false)}
  }
  return <section className="invite guest-panel">
    <h2><Globe size={18}/> Browser guest link <small>No app required</small></h2>
    <p>Anyone with this private link can view all task titles, descriptions, dates and names in this project and add tasks as the guest. Guests can open task details and pin tasks in their browser.</p>
    {!invite&&<div className="collab-row">
      <label><span><input type="checkbox" checked={files} onChange={e=>setFiles(e.target.checked)}/> View & download attachments</span></label>
      <label><span><input type="checkbox" checked={upload} onChange={e=>setUpload(e.target.checked)}/> Upload attachments</span></label>
      <label><span><input type="checkbox" checked={edit} onChange={e=>setEdit(e.target.checked)}/> Edit tasks{files?" & supported files":""}</span></label>
    </div>}
    {upload&&!invite&&<p>Guests can add files to new and existing tasks on your PC (512 MB per link). Only accept files from trusted guests.</p>}
    {files&&edit&&!invite&&<p>Anyone with this link can change existing tasks and overwrite supported attachments. Share only with a trusted guest.</p>}
    {!invite?<div className="collab-row">
      <label>Guest name<input placeholder="Enter guest name" maxLength={80} value={name} onChange={e=>setName(e.target.value)}/></label>
      <label>Link expires after<select value={hours} onChange={e=>setHours(Number(e.target.value))}>{[1,8,24,72].map(n=><option key={n} value={n}>{n} hour{n===1?"":"s"}</option>)}</select></label>
      <button type="button" className="work-button primary" disabled={busy||!ready||!name.trim()} onClick={()=>void run("create")}><Link2 size={15}/>{busy?"Connecting…":"Create internet link"}</button>
    </div>:<>
      <p>{invite.access.upload?"Uploads allowed":"Uploads off"} · {invite.access.files?"Attachments shared":"Attachments hidden"} · {invite.access.edit?"Editing enabled":"View and add tasks"}</p>
      <strong>{invite.name} · {invite.added} added · Expires {new Date(invite.expiry).toLocaleString()}</strong>
      <div className="collab-row">
        <input aria-label="Private guest link" readOnly type="password" value={invite.link} onFocus={e=>e.target.select()}/>
        <button type="button" className="work-button primary" onClick={async()=>{
          try{await navigator.clipboard.writeText(invite.link);report("Link copied. Paste it into a private message.")}
          catch{report("Select the link and press Ctrl+C.")}
        }}><Copy size={15}/> Copy link</button>
        <button type="button" className="work-button danger" disabled={busy} onClick={()=>void run("stop")}><Unlink size={15}/> Stop link</button>
      </div>
    </>}
    {notice&&<strong role="status">{notice}</strong>}
    <p>Uses your ngrok account to relay HTTPS traffic. Keep this PC online and the app running. Quitting the app ends the link. Guest names are self-reported.</p>
  </section>
}