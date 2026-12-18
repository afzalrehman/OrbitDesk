import { useEffect, useState } from "react";
import { ArrowUpCircle, ExternalLink, RefreshCw, ShieldCheck, X } from "lucide-react";
import type { UpdateState } from "../../electron/releaseCheck";

export function useUpdates(){
  const [state,setState]=useState<UpdateState>();
  useEffect(()=>{
    const unsubscribe=window.api.onUpdateState(setState);
    void window.api.updateAction("status").then(setState);
    return unsubscribe;
  },[]);
  return state;
}

export function UpdatePanel({state,settings=false}:{state?:UpdateState;settings?:boolean}){
  const [hidden,setHidden]=useState("");
  if(!state)return null;
  const {phase,version,installed,current,percent,error}=state;
  const available=phase==="available";
  const busy=["downloading","backup","installing"].includes(phase);
  if(!settings&&!busy&&!(available&&hidden!==version)&&!(phase==="error"&&hidden!=="error"))return null;
  const act=window.api.updateAction;
  const label={
    idle:"OrbitDesk "+current,checking:"Checking GitHub for updates…",current:"OrbitDesk "+current+" is up to date",
    available:"OrbitDesk "+version+" is available",downloading:"Downloading OrbitDesk "+version+" · "+percent+"%",
    backup:"Verifying your safety backup",installing:"Installing OrbitDesk "+version+"…",error:"Update paused"
  }[phase];
  const hint=error || (busy?"Keep OrbitDesk open. Setup will restart the app after verification.":available?
    installed?"Save edits first. OrbitDesk will verify a backup, close active links and commands, then restart.":"Download the portable ZIP and extract it to a new folder. Your profile stays on this PC.":
    installed?"Checks stable GitHub releases at startup and every 6 hours. You choose when to install.":"In-app installation requires the Windows installer.");
  return <section className={"orbit-update "+(settings?"work-panel work-settings-section":"orbit-banner")} aria-label="Software updates">
    {busy?<ShieldCheck size={22}/>:<ArrowUpCircle size={22}/>}
    <div className="flex-1 min-w-0">
      <strong role="status">{label}</strong>
      <p>{hint}</p>
      {phase==="downloading"&&<progress max={100} value={percent} aria-label="Download progress"/>}
    </div>
    {!busy&&<>
      <button type="button" className="work-button quiet" onClick={()=>void act("notes")}>Release notes <ExternalLink size={13}/></button>
      {available?<button type="button" className="work-button primary" onClick={()=>void act(installed?"install":"notes")}>
        {installed?"Update & restart":"Get portable ZIP"}</button>:
        <button type="button" className="work-button" disabled={phase==="checking"} onClick={()=>{setHidden("");void act("check")}}>
          <RefreshCw size={14} className={phase==="checking"?"animate-spin":""}/>Check for updates</button>}
      {!settings&&<button type="button" className="work-icon" title="Remind me next time" aria-label="Dismiss update" onClick={()=>setHidden(version||"error")}><X size={16}/></button>}
    </>}
  </section>;
}
