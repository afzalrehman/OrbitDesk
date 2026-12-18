import {useEffect,useState,useRef} from "react";
import type {Project} from "../types";
import {todayISO,formatDuration} from "../utils/time";
import {FolderOpen,RefreshCw,GitBranch,Users} from "lucide-react";

import BrowserInvite from "../components/BrowserInvite";
import {GitOverview,type Repo} from "./GitOverview";
type Member={role?:string,device:string,name:string,sessions:{at:string,seconds:number,title:string}[]};
type Board={roles?:string[],error?:string,name:string,project:string,folder:string,members:Member[],items:{key:string,kind:string,actor:string,value:{assigned_to:string,status:string,completed_at:string,title:string}}[],history:{actor:string,at:string,text:string}[]};

function date(at:string){
  const d=new Date(at);
  return Number.isFinite(d.getTime())?new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,10):"";
}
export default function Collaboration({project,git,onChanged,onRepo}:{onRepo:(r:Repo|null)=>void,project:Project,git:boolean,onChanged:()=>Promise<void>}){
  const [found,setFound]=useState<{project:string,tasks:number,reconnect?:string,member?:string,empty:boolean,inRepo:boolean,roles:string[]}>();
  const [board,setBoard]=useState<Board|null>(null);
  const [repo,setRepo]=useState<Repo|null>(null);
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [failed,setFailed]=useState(false);
  const [folder,setFolder]=useState("");
  const [name,setName]=useState("");
  const [url,setUrl]=useState("");
  const [day,setDay]=useState(todayISO());
  const [policy,setPolicy]=useState({start:false,time:"",minutes:0});
  const [role,setRole]=useState("Developer");
  const [roleDraft,setRoleDraft]=useState("");
  const [share,setShare]=useState("");
  const opened=useRef(false);
  const run=async(action:string,extra:Record<string,string>={})=>{
    setBusy(true);setFailed(false);setMessage("");
    try{
      if(git){
        const data:Repo=await window.api.repo(project.id,action,{...policy,url:url.trim()});
        setRepo(data);onRepo(data);
        if(action==="clone")await onChanged();
        if(action==="check"||action==="save")setPolicy(data.policy);
      }else{
        const data=await window.api.team(project.id,action,{name,folder,role,...extra});
        if(data?.existing){setFound(data);return}
        setFound(undefined);
        setBoard(data);
        if(action==="addRole")setRoleDraft("");
        if(data&&["create","join","info","reconnect"].includes(action))setShare(data.folder.startsWith("\\\\")?data.folder:"");
        if(action!=="info")await onChanged();
      }
      if(!["info","check","fetch","connect"].includes(action))setMessage(({reconnect:"Reconnected without copying tasks or sessions.",role:"Member role saved",addRole:"Role created",save:"Schedule saved",fetch:"Checked origin",pull:"Branch up to date",connect:"Origin connected",clone:"Clone connected",disconnect:"Disconnected locally"} as Record<string,string>)[action]||"Project synced");
    }catch(e){if(git)onRepo(null);setFailed(true);setMessage(String(e).replace(/^Error: Error invoking remote method [^:]+:[^\x27]+\x27: (Error: )?/,""))}
    finally{setBusy(false)}
  };
  useEffect(()=>{if(opened.current)return;opened.current=true;if(!git||project.repo_path)void run(git?"check":"info")},[]);
  const action=(id:string,label:string,primary=false)=><button type="button" disabled={busy} className={"work-button "+(primary?"primary":"quiet")} onClick={()=>void run(id)}>{label}</button>;
  const invite=async()=>{
    try{
      await navigator.clipboard.writeText("Join "+board?.project+" in OrbitDesk. Create an empty project, open Team & reports, enter your unique name and role, then paste this shared folder and choose Join project. Use Sync now before and after editing tasks.\n"+share.trim());
      setFailed(false);setMessage("Invite copied. Send it to a teammate with folder access.");
    }catch{setFailed(true);setMessage("Copy the network path manually.")}
  };
  const tasks=board?.items.filter(i=>i.kind==="task")||[];
  const people=new Set(board?.members.map(m=>m.name));
  for(const t of tasks)people.add(t.value.assigned_to||"Unassigned");
  return <div className="collab">
    {!git&&<BrowserInvite key={project.id} id={project.id}/>}
    {git&&busy&&repo&&<p role="status">Checking repository…</p>}
    {git&&repo&&<GitOverview key={repo.head+repo.branch} repo={repo} busy={busy} failed={failed} run={run}/>} 
    <div className="work-panel collab-controls">
      <div className="collab-heading"><div><h2>{git?<GitBranch/>:<Users/>}{git?repo?"Pull settings":"GitHub & Git":board?.project||"Desktop app · Folder sync"}</h2>
        <p>{git?project.repo_path||"Choose a cloned repository in Launch & settings.":board?board.name+" · "+board.folder:"Each teammate needs this app and read/write access to the same private network folder."}</p></div>
        {git?(!repo&&project.repo_path&&action("check","Check again")):board&&<button disabled={busy} className="work-button primary" onClick={()=>void run("sync")}><RefreshCw size={15}/> Sync now</button>}
      </div>
      {board?.error&&<p role="alert" className="work-error">{board.error}</p>}
      {busy&&(!git||!repo)&&<p role="status">{git?"Checking repository…":"Working…"}</p>}
      {message&&<p role="status" className={failed?"work-error":"work-muted"}>{message}</p>}
      {!git&&!board&&!busy&&<>
        <div className="team-guide"><div><b>1 · Choose a folder</b><p>Use a private folder on the same LAN or VPN, separate from your code.</p></div><div><b>2 · Create & invite</b><p>Grant Windows read/write access, then send the shared path with Copy invite.</p></div><div><b>3 · Join & sync</b><p>Teammates join from an empty project and sync before and after edits.</p></div></div>
        <div className="collab-row"><label>Your unique name<input value={name} maxLength={80} onChange={e=>setName(e.target.value)} placeholder="Enter your name"/></label>
        <label>Shared folder<input value={folder} onChange={e=>{setFolder(e.target.value);setFound(undefined)}} placeholder="One dedicated folder per project"/></label>
        <label>Your role<input list="role-options" maxLength={48} value={role} onChange={e=>setRole(e.target.value)} placeholder="Type a custom role"/></label>
        <datalist id="role-options">{(found?.roles.length?found.roles:["Developer","Project lead","Designer","QA"]).map(r=><option key={r}>{r}</option>)}</datalist>
        <button className="work-button" onClick={async()=>{const f=await window.api.pickFolder();if(f){setFolder(f);setFound(undefined)}}}><FolderOpen size={16}/> Browse</button></div>
        {found?<div className="invite" role="status">
          <h2>{found.project} · Existing team · {found.tasks} tasks</h2>
          {found.inRepo&&<p className="work-error">This folder contains source code. Keep project.dmr.json and attachment files out of Git. Use a separate private team folder for sharing.</p>}
          {found.reconnect?<><p>Local tasks, notes and work history match {found.reconnect}. Reconnect only if this is your identity. This keeps the existing name and role without uploading or duplicating work.</p>
            <div className="work-actions"><button className="work-button primary" onClick={()=>void run("reconnect",{member:found.member!})}>Reconnect as {found.reconnect}</button></div>
            <p>Adding another person? They should join from an empty project on their own PC.</p></>:found.empty?<><p>Enter your own name and role above, then join this team.</p>{action("join","Join project",true)}</>:<p>Local work differs from the shared project or no unique identity could be verified. To join separately, create an empty project under Projects and use Join project there. Your local work will stay here.</p>}
          <button className="work-button quiet" onClick={()=>{setFound(undefined);setFolder("")}}>Choose another folder</button>
        </div>:<>
        <p>Create publishes tasks, attachments, notes and session times to that folder. Share its path with trusted members. They can join from an empty project. Folder permissions control access. Files are unencrypted.</p>
        <div className="work-actions">{action("join","Join project")}{action("create","Create shared project",true)}</div></>}
      </>}
      {board&&!board.error&&<>
        <div className="invite">
          <h2>Desktop app · Shared folder invite</h2>
          <p>Give them Windows read/write access first. Enter the network path to this same folder. Local drive letters only work on your computer.</p>
          <div className="collab-row"><input value={share} onChange={e=>setShare(e.target.value)} aria-label="Network path for invitation" placeholder={String.raw`\\SERVER\Projects\MyProject`}/>
          <button disabled={!/^\\\\[^\\]+\\[^\\]+/.test(share.trim())} className="work-button primary" onClick={()=>void invite()}>Copy invite</button></div>
        </div>
        <div className="team-roles">
          <div className="collab-row"><h2>Members · {board.members.length}</h2>
            <input aria-label="New role" placeholder="New role, e.g. Backend lead" value={roleDraft} maxLength={48} onChange={e=>setRoleDraft(e.target.value)}/>
            <button className="work-button" disabled={!roleDraft.trim()||busy} onClick={()=>void run("addRole",{role:roleDraft})}>+ Add role</button></div>
          <p>Roles describe responsibilities. Windows folder permissions control access.</p>
          <div className="roster">{board.members.map(m=><label key={m.device}><b>{m.name.slice(0,1).toUpperCase()}</b><span>{m.name}{m.name===board.name?" (you)":""}</span>
            <select aria-label={"Role for "+m.name} value={m.role||"Developer"} disabled={busy} onChange={e=>void run("role",{member:m.device,role:e.target.value})}>
              {Array.from(new Set(["Developer",...board.roles||[],m.role||"Developer"])).map(r=><option key={r}>{r}</option>)}
            </select></label>)}</div>
        </div>
      </>}
      {!git&&board&&<><p>Use Sync now before and after editing. Changes and deletions sync both ways. Concurrent edits are kept as separate copies. Commands and credentials stay local.</p>
        <div className="collab-row"><label>Daily report<input type="date" value={day} onChange={e=>setDay(e.target.value)}/></label>
        <button className="work-button quiet" onClick={()=>setDay(todayISO())}>Today</button>
        {!board.error&&<button type="button" className="work-button" onClick={()=>{
          const content=Array.from(document.querySelectorAll(".collab-log")).map(el=>(el as HTMLElement).innerText).join("\n\n");
          const link=document.createElement("a");
          link.href=URL.createObjectURL(new Blob([board.project+"\n"+content],{type:"text/plain;charset=utf-8"}));
          link.download="Team-report-"+day+".txt";
          link.click();
          setTimeout(()=>URL.revokeObjectURL(link.href),30000);
        }}>Export report</button>}
        <button disabled={busy} className="work-button danger" onClick={()=>{if(confirm("Disconnect this computer? Local tasks and shared files will remain."))void run("disconnect")}}>Disconnect</button></div></>}
      {git&&!project.repo_path&&<div className="collab-row"><label>Clone a GitHub repository into an empty folder<input placeholder="https://github.com/owner/repository" value={url} onChange={e=>setUrl(e.target.value)}/></label>{action("clone","Clone & connect",true)}</div>}
      {git&&repo&&<>

        {!repo.remote&&<div className="collab-row"><input placeholder="https://github.com/owner/repository" value={url} onChange={e=>setUrl(e.target.value)}/>{action("connect","Connect origin")}</div>}
        <div className="collab-row"><label><span><input type="checkbox" checked={policy.start} onChange={e=>setPolicy({...policy,start:e.target.checked})}/> Pull before Start work</span></label>
        <label>Auto-pull<select value={policy.minutes} onChange={e=>setPolicy({...policy,minutes:Number(e.target.value)})}>{[0,1,5,15,30,60].map(n=><option key={n} value={n}>{n?"Every "+n+" min":"Off"}</option>)}</select></label>
        <label>Daily time (optional)<input type="time" value={policy.time} onChange={e=>setPolicy({...policy,time:e.target.value})}/></label>
        {action("save","Save schedule",true)}</div>
        <p>Uses local Git credentials and the same branch on origin. Fast-forward only while the app is running. Enable only for trusted code. Pulling before launch can change the code your commands run.</p>
        <strong>{repo.policy.message}</strong>
      </>}
    </div>

    {board&&!board.error&&!git&&<>
      <div className="work-panel collab-log"><h2>Team workload · {day}</h2>
        <table className="work-table"><thead><tr>{["Person","Pending","In progress","Done total","Done on date","Time on date"].map(h=><th key={h}>{h}</th>)}</tr></thead>
        <tbody>{Array.from(people).map(person=>{
          const own=tasks.filter(t=>(t.value.assigned_to||"Unassigned")===person);
          const done=own.filter(t=>t.value.status==="done");
          const sessions=board.members.find(m=>m.name===person)?.sessions.filter(s=>date(s.at)===day)||[];
          return <tr key={person}><td>{person}<small>{board.members.find(m=>m.name===person)?.role}</small></td><td>{own.length-done.length}</td><td>{own.filter(t=>t.value.status==="in_progress").length}</td><td>{done.length}</td><td>{done.filter(t=>date(t.value.completed_at)===day).length}</td><td title={sessions.map(s=>s.title+" · "+formatDuration(s.seconds)).join("\n")}>{formatDuration(sessions.reduce((n,s)=>n+s.seconds,0))}</td></tr>
        })}</tbody></table><p>Counts follow current assignees. Time uses finished sessions on each member''s device. Hover over time for details.</p>
      </div>
      <div className="work-panel collab-log"><h2>Recorded effort · {day}</h2>
        {board.members.map(m=><div key={m.device}><b>{m.name}</b>{m.sessions.filter(s=>date(s.at)===day).map((s,i)=><article key={i}><span>{new Date(s.at).toLocaleTimeString()}</span><strong>{s.title}</strong><span>{formatDuration(s.seconds)}</span></article>)}</div>)}
      </div>
      <div className="work-panel collab-log"><h2>Sync history · {day}</h2>{board.history.filter(x=>date(x.at)===day).map((x,i)=><article key={i}><b>{x.actor}</b><div>{x.text}<small>{new Date(x.at).toLocaleString()}</small></div></article>)}</div>
    </>}
  </div>
}
