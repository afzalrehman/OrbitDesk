import { useEffect, useState } from "react";
import WorkspaceDialog from "./WorkspaceDialog";
import { History, RefreshCw, RotateCcw, Trash2 } from "lucide-react";
import type { BackupEntry } from "../types";

const sizeLabel=(bytes:number)=>bytes>=1048576?(bytes/1048576).toFixed(1)+" MB":Math.ceil(bytes/1024)+" KB";
const dateLabel=(row:BackupEntry)=>new Date(row.date).toLocaleString();

export default function BackupHistory({folder,keepLatest}:{folder:string;keepLatest:number|null}) {
  const [rows,setRows]=useState<BackupEntry[]>([]);
  const [selection,select]=useState<string[]>([]);
  const [pending,review]=useState<BackupEntry[]>([]);
  const [message,report]=useState("");
  const [busy,setBusy]=useState("");
  const [error,setError]=useState("");
  const [limit,setLimit]=useState(6);
  const [tick,refresh]=useState(0);
  const fail=(e:unknown)=>setError(String(e).replace(/^Error invoking remote method '[^']+': Error: /,""));
  useEffect(()=>{
    let active=true;
    const update=()=>void window.api.backupHistory().then(entries=>{
      if(active){
        setRows(entries);
        const available=new Set(entries.map(row=>row.id));
        select(ids=>ids.filter(id=>available.has(id)));
      }
    }).catch(fail);
    update();
    const timer=setInterval(update,30000);
    return ()=>{active=false;clearInterval(timer);};
  },[folder,tick]);
  async function restore(row:BackupEntry){
    if(busy)return;
    setBusy(row.id);
    setError("");
    try {
      await window.api.restoreHistory(row.id);
    } catch(e) {
      fail(e);setBusy("");refresh(v=>v+1);
    }
  }
  const visible=rows.slice(0,limit);
  const picked=rows.filter(row=>selection.includes(row.id));
  const allShown=visible.length>0&&visible.every(row=>selection.includes(row.id));
  const toggle=(ids:string[],add:boolean)=>{
    report("");
    select(old=>add?[...new Set([...old,...ids])]:old.filter(id=>!ids.includes(id)));
  };
  async function remove(){
    if(busy||!pending.length)return;
    setBusy("deleting");setError("");report("");
    try{
      const {removed,failed}=await window.api.deleteBackups(pending.map(row=>row.id));
      setRows(old=>old.filter(row=>!removed.includes(row.id)));
      select(old=>old.filter(id=>!removed.includes(id)));
      if(removed.length)report(removed.length+" backup"+(removed.length===1?"":"s")+" moved to the Recycle Bin.");
      if(failed.length)setError("Could not move to the Recycle Bin. Check the files and try again. "+failed.join(", "));
    }catch(e){fail(e)}
    finally{review([]);setBusy("");refresh(v=>v+1)}
  }
  const automatic=rows.filter(row=>row.automatic&&row.folder.toLowerCase()===folder.toLowerCase()).length;
  return <section className="backup-card archive-history">
    <div className="local-line">
      <h3><History size={16}/> Backup history <span className="work-muted">({rows.length})</span></h3>
      <button type="button" className="work-button quiet" disabled={!!busy} title="Refresh backup history" onClick={()=>{setError("");refresh(v=>v+1);}}><RefreshCw size={14}/> Refresh</button>
    </div>
    <p className="work-muted">{automatic} automatic in the selected folder · {keepLatest?"Keep latest "+keepLatest:"Keep all"} · {rows.length-automatic} other backups</p>
    <p className="work-muted">Restore replaces current data and stops running project commands. A safety copy is saved here first. For files with a different passphrase, use Restore backup below.</p>
    {rows.length>0&&<div className="archive-toolbar">
      <label><input type="checkbox" aria-label="Select shown backups" checked={allShown} disabled={!!busy}
        ref={node=>{if(node)node.indeterminate=!!picked.length&&!allShown}}
        onChange={e=>toggle(visible.map(row=>row.id),e.target.checked)}/> Select shown ({visible.length})</label>
      {picked.length>0&&<button className="work-button quiet" type="button" disabled={!!busy} onClick={()=>select([])}>Clear</button>}
      <button type="button" className="work-button danger" disabled={!picked.length||!!busy} onClick={()=>review(picked)}>
        <Trash2 size={14}/> Delete selected{picked.length?" ("+picked.length+")":""}
      </button>
    </div>}
    {message&&<p className="backup-success" role="status">{message}</p>}
    {error&&<p role="alert" className="work-error">{error}</p>}
    {!rows.length&&<p className="work-muted">No local backups found in your saved folders.</p>}
    {visible.map(row=>{
      const date=new Date(row.date);
      const label=date.toLocaleDateString(undefined,{day:"numeric",month:"short",year:"numeric"})+" · "+date.toLocaleTimeString();
      return <div className="archive-item" key={row.id} data-selected={selection.includes(row.id)}>
        <input type="checkbox" disabled={!!busy} aria-label={"Select "+row.name} checked={selection.includes(row.id)} onChange={e=>toggle([row.id],e.target.checked)}/>
        <div className="archive-title" title={row.folder+" / "+row.name}>
          <strong>{label}</strong>
          <small>{row.folder}</small>
        </div>
        <span>{row.kind}</span>
        <span className="work-muted">{sizeLabel(row.size)}</span>
        <button type="button" className="work-button" disabled={!!busy} title={"Replace current data with the backup from "+label} onClick={()=>void restore(row)}>
          <RotateCcw size={14}/>{busy===row.id?"Restoring…":"Restore"}
        </button>
        <button type="button" className="work-icon danger" title={"Delete backup from "+label} aria-label={"Delete "+row.name} disabled={!!busy} onClick={()=>review([row])}><Trash2 size={16}/></button>
      </div>;
    })}
    {limit<rows.length&&<button type="button" className="work-button quiet" onClick={()=>setLimit(n=>n+12)}>Show older backups ({rows.length-limit})</button>}
    {pending.length>0&&<WorkspaceDialog title={"Delete "+pending.length+" backup"+(pending.length===1?"":"s")+"?"} initialFocus=".cancel-delete" onClose={()=>{if(!busy)review([])}}>
      <div className="archive-confirm">
        <p>Move the following files ({sizeLabel(pending.reduce((sum,row)=>sum+row.size,0))}) to the Recycle Bin? They will disappear from backup history.</p>
        {pending.some(row=>row.kind==="Safety copy")&&<strong className="work-error">Your selection includes safety copies.</strong>}
        {pending.length===rows.length&&<strong className="work-error">This will remove every backup listed in history.</strong>}
        <ul>{pending.map(row=><li key={row.id}><strong>{dateLabel(row)} · {row.kind}</strong><small>{row.name}</small><small>{row.folder}</small></li>)}</ul>
        <div className="backup-actions">
          <button className="work-button cancel-delete" type="button" disabled={!!busy} onClick={()=>review([])}>Cancel</button>
          <button className="work-button danger" type="button" disabled={!!busy} onClick={()=>void remove()}><Trash2 size={14}/>{busy?"Moving…":"Move to Recycle Bin"}</button>
        </div>
      </div>
    </WorkspaceDialog>}
  </section>;
}
