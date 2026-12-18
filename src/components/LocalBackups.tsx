import { useEffect, useState } from "react";
import { FolderOpen, Clock3, RefreshCw, KeyRound } from "lucide-react";
import BackupHistory from "./BackupHistory";
import type { LocalSchedule } from "../types";

export default function LocalBackups() {
  const [saved,setSaved]=useState<LocalSchedule>();
  const [draft,setDraft]=useState<LocalSchedule>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const [feedback,setFeedback]=useState("");
  const fail=(e:unknown)=>setError(String(e).replace(/^Error invoking remote method '[^']+': Error: /,""));
  useEffect(()=>{
    let active=true;
    const refresh=()=>void window.api.localStatus().then(next=>{
      if(active){setSaved(next);setDraft(old=>old??next);}
    }).catch(fail);
    refresh();
    const timer=setInterval(refresh,10000);
    return ()=>{active=false; clearInterval(timer);};
  },[]);
  if(!draft||!saved)return <p className="work-error">{error || "Loading local schedule…"}</p>;
  const edit=(patch:Partial<LocalSchedule>)=>{setDraft({...draft,...patch});setFeedback("");setError("");};
  const active=draft.daily||draft.changes;
  const keep=draft.keepLatest;
  const limited=keep!=null;
  const invalid=limited&&(!Number.isInteger(keep)||keep<1||keep>9999);
  const save=async()=>{
    if(invalid||busy)return;
    setBusy(true); setError("");setFeedback("");
    try{
    if(active&&limited&&(saved.keepLatest!==draft.keepLatest||saved.folder!==draft.folder||(!saved.daily&&!saved.changes))){
      const entries=await window.api.backupHistory();
      const count=entries.filter(e=>e.automatic&&e.folder.toLowerCase()===draft.folder.toLowerCase()).length;
      if(count>keep&&!confirm("Keep the latest "+draft.keepLatest+" of "+count+" automatic backups in this folder? Older automatic backups will be permanently removed after verification. Safety copies are separate."))return;
    }
      const result=await window.api.saveLocalSchedule(draft);
      setSaved(result);setDraft(result);
      setFeedback(active?"Schedule saved.":"Local backups paused.");
    }catch(e){fail(e);}finally{setBusy(false);}
  };
  return <><section className="backup-card local-backup">
    <div className="local-line"><h3><Clock3 size={16}/> Automatic local backups</h3>
      <span className="work-muted">{saved.daily||saved.changes?"On":"Off"}</span></div>
    <div className="local-line">
      <label><input type="checkbox" role="switch" checked={draft.daily} disabled={busy} onChange={e=>edit({daily:e.target.checked})}/> Daily backup</label>
      <input type="time" aria-label="Daily backup time" value={draft.time} disabled={!draft.daily||busy} onChange={e=>edit({time:e.target.value})}/>
    </div>
    <div className="local-line">
      <label><input type="checkbox" role="switch" checked={draft.changes} disabled={busy} onChange={e=>edit({changes:e.target.checked})}/> Back up changes every 15 minutes</label>
      <RefreshCw size={15} className="backup-icon"/>
    </div>
    <div className="local-line">
      <div style={{minWidth:0}}><small className="work-muted">Backup folder</small><div className="backup-email" title={draft.folder}>{draft.folder}</div></div>
      <button type="button" className="work-button" disabled={busy} onClick={()=>void window.api.chooseLocalFolder().then(folder=>{if(folder)edit({folder});}).catch(fail)}><FolderOpen size={15}/> Browse</button>
    </div>
    <div className="backup-retention">
      <div className="local-line">
        <label><input type="checkbox" role="switch" checked={limited} disabled={busy} onChange={e=>edit({keepLatest:e.target.checked?saved.keepLatest??10:null})}/> Keep latest backups</label>
        {limited?<label><input aria-label="Number of backups to keep" type="number" min={1} max={9999} step={1} disabled={busy} value={draft.keepLatest||""} onChange={e=>edit({keepLatest:Number(e.target.value)})}/> backups</label>:<span className="work-muted">Keep all</span>}
      </div>
      {invalid?<p role="alert" className="work-error">Enter a whole number from 1 to 9,999.</p>:
        <p className="work-muted">{limited?"After a verified backup, only the latest "+draft.keepLatest+" automatic backups in this folder will remain. Older ones are permanently removed.":"All automatic backups are kept."} Daily and 15-minute backups count together. Safety copies, manual exports and other folders are excluded.</p>}
    </div>
    <p className="work-muted">Runs while signed in to Windows, even with the app closed.</p>
    <div className="backup-actions">
      <button type="button" className="work-button primary" disabled={busy||!draft.time||invalid} onClick={()=>void save()}>{busy?"Saving…":"Save schedule"}</button>
      <button type="button" className="work-button" onClick={()=>void window.api.openLocalFolder(false).catch(fail)}>Open saved folder</button>
      <button type="button" className="work-button quiet" title={saved.keyFolder} onClick={()=>void window.api.openLocalFolder(true).catch(fail)}><KeyRound size={14}/> Recovery key folder</button>
    </div>
    <p className="work-muted">{saved.last?"Last verified backup · "+new Date(saved.last).toLocaleString():"No verified backup in this folder yet."} Keep a separate copy of passphrase.txt for recovery.</p>
    {feedback&&<p role="status" className="backup-success">{feedback}</p>}
    {(error||saved.error)&&<p role="alert" className="work-error">{error||saved.error}</p>}
  </section><BackupHistory folder={saved.folder} keepLatest={saved.keepLatest}/></>;
}
