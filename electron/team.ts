import fs from "node:fs";
import path from "node:path";
import {randomUUID,createHash} from "node:crypto";
import type {LocalDatabase,TaskRow} from "./db";

type Link={id:number,key:string,hash:string};
type State={folder:string,board:string,name:string,device:string,links:Link[],names?:string[]};
type Item={key:string,kind:"task"|"note",value:any,actor:string,at:string};
type RoleInput={name:string,folder:string,role?:string,member?:string};
type Board={roles?:string[],id:string,project:string,removed:string[],items:Item[],history:{at:string,actor:string,text:string}[],members:{role?:string,device:string,name:string,sessions:{at:string,seconds:number,title:string}[]}[]};
const hash=(v:unknown)=>createHash("sha256").update(JSON.stringify(v)).digest("hex");
const uuid=/^[a-f0-9-]{36}$/;
function read(folder:string):Board{
  const b=JSON.parse(fs.readFileSync(path.join(folder,"project.dmr.json"),"utf8"));
  if(!Array.isArray(b.removed)||!uuid.test(b.id)||!Array.isArray(b.items)||!Array.isArray(b.members)||!Array.isArray(b.history))throw Error("Invalid team file");
  for(const item of b.items){
    const v=item.value;
    if(!uuid.test(item.key)||!["task","note"].includes(item.kind)||typeof v.title!=="string"||
      (item.kind==="task"&&(!["todo","in_progress","done"].includes(v.status)||!["low","medium","high"].includes(v.priority)||!Array.isArray(v.files))))throw Error("Invalid team item");
  }
  return b;
}
function teamTask(db:LocalDatabase,{id,project_id,images,created_at,...rest}:TaskRow,folder?:string){
  return {...rest,files:images.map(image=>{
    const data=Buffer.from(db.readTaskImage(id,image.id));
    const digest=hashBytes(data);
    if(folder){
      const dest=path.join(folder,digest+".attachment");
      if(!fs.existsSync(dest))fs.writeFileSync(dest,data,{flag:"wx"});
    }
    return {name:image.name,digest};
  })};
}

function existingTeam(db:LocalDatabase,id:number,folder:string,board:Board){
  const tasks=db.listTasks(id),notes=db.listProjectNotes(id),sessions=db.teamSessions(id);
  const empty=!(tasks.length||notes.length||sessions.length);
  const links:Link[]=[];
  const remaining=new Map(board.items.map(item=>[item.key,item]));
  function match(localId:number,value:object){
    const digest=hash(value);
    const candidates=[...remaining.values()].filter(item=>item.kind===(localId>0?"task":"note")&&hash(item.value)===digest);
    if(candidates.length!==1)return;
    const item=candidates[0];
    remaining.delete(item.key);
    links.push({id:localId,key:item.key,hash:digest});
  }
  for(const task of tasks)match(task.id,teamTask(db,task));
  for(const note of notes)match(-note.id,{title:note.title,body:note.body});
  const prior=db.detachedTeam(id);
  const matches=links.length===tasks.length+notes.length&&remaining.size===0;
  const members=board.members.filter(m=>{
    if(!matches||!uuid.test(m.device)||m.sessions.length!==sessions.length)return false;
    if(!sessions.length)return prior?.device===m.device&&prior.board===board.id;
    return sessions.every(s=>m.sessions.some(t=>t.at===s.started_at&&t.seconds===s.duration_seconds&&t.title===(s.task_title||"Project work")));
  });
  const member=members.length===1?members[0]:undefined;
  const result={existing:true,project:board.project,empty,tasks:board.items.filter(i=>i.kind==="task").length,
    reconnect:member?.name,member:member?.device,roles:board.roles||[],inRepo:fs.existsSync(path.join(folder,".git"))};
  return {result,links,member};
}
export function team(db:LocalDatabase,id:number,action:string,input:RoleInput){
  if(action==="members"){
    const s:State=db.teamState(id);
    return s?{name:s.name,names:s.names}:null;
  }
  if(action==="info"){
    const state:State=db.teamState(id);
    if(!state)return null;
    try{return sync(db,id,action,input)}catch(e){
      return {name:state.name,folder:state.folder,project:"Shared project unavailable",error:String(e),items:[],members:[],history:[]};
    }
  }
  if(db.getActiveSession()?.project_id===id && action!=="disconnect")throw Error("Finish the current session before syncing this project.");
  return db.withTeamSync(()=>sync(db,id,action,input));
}
function sync(db:LocalDatabase,id:number,action:string,input:RoleInput){
  const project=db.listProjects().find(p=>p.id===id);
  if(!project)throw Error("Unknown project");
  const state:State=db.teamState(id)??{folder:input.folder,board:"",name:input.name?.trim(),device:randomUUID(),links:[]};
  if(action==="disconnect"){
    if(state.board)db.detachedTeam(id,{board:state.board,device:state.device});
    db.teamState(id,null);return null
  }
  if(action==="info"&&!state.board)return null;
  if(!state.name||!state.folder||!path.isAbsolute(state.folder))throw Error("Choose a private shared folder and enter your name.");
  const folder=state.folder;
  const file=path.join(folder,"project.dmr.json");
  if(!state.board&&["create","join","reconnect"].includes(action)){
    if(fs.existsSync(file)){
      const current=read(folder);
      const {result,links,member}=existingTeam(db,id,folder,current);
      if(action==="reconnect"){
        if(!member||member.device!==input.member)throw Error("The team or local data changed. Check this folder again.");
        db.teamState(id,{folder,board:current.id,name:member.name,device:member.device,links,names:current.members.map(m=>m.name)});
        return {...current,folder,name:member.name};
      }
      if(action==="create"||!result.empty||result.reconnect)return result;
    }else{
      if(action!=="create")throw Error("No project.dmr.json here. Choose the folder from the invitation.");
      if(fs.existsSync(path.join(folder,".git")))throw Error("Choose a private team folder outside the Git repository to keep shared files out of commits.");
    }
  }
  const lock=file+".lock";
  const writing=action!=="info";
  if(writing){
    try{fs.writeFileSync(lock,state.device,{flag:"wx"})}catch{throw Error("Folder unavailable, read-only or busy. Retry when other syncs finish.")}
  }
  try{
    const creating=action==="create"&&!state.board;
    if(creating && fs.existsSync(file))throw Error("A team already exists here. Use Join.");
    const b:Board=creating?{id:randomUUID(),project:project.name,removed:[],items:[],history:[],members:[]}:read(folder);
    if(state.board && b.id!==state.board)throw Error("Shared project changed. Check the folder.");
    if(!state.board && !creating && (action!=="join"||db.listTasks(id).length||db.listProjectNotes(id).length||db.teamSessions(id).length))throw Error("Join from a new empty project to keep unrelated work private.");
    const at=new Date().toISOString();
    const log=(text:string)=>b.history.unshift({at,actor:state.name,text});
    const roles=b.roles??=["Developer","Project lead","Designer","QA"];
    const role=input.role?.trim()||"Developer";
    if(role.length>48||/[\r\n\t]/.test(role))throw Error("Use a role name up to 48 characters.");
    const label=roles.find(r=>r.toLowerCase()===role.toLowerCase())||role;
    if(writing&&!state.board&&!roles.includes(label))roles.push(label);
    if(action==="role"||action==="addRole"){
      if(!state.board||!input.role?.trim())throw Error("Enter a role name.");
      if(!roles.includes(label))roles.push(label);
      if(action==="role"){
        const member=b.members.find(m=>m.device===input.member);
        if(!member)throw Error("Member unavailable. Refresh the team.");
        member.role=label;
        log(member.name+" · Role changed to "+label);
      }else log("Created role · "+label);
      const pending=file+"."+randomUUID();
      fs.writeFileSync(pending,JSON.stringify(b),{flag:"wx",flush:true});
      fs.renameSync(pending,file);
      return {...b,name:state.name,folder};
    }
    if(writing){
      if(b.members.some(m=>m.name.toLowerCase()===state.name.toLowerCase()&&m.device!==state.device))throw Error("Choose a unique member name.");
      if(!state.board)log(creating?"Created project":"Joined project");
      state.board=b.id;
      for(const event of db.teamHistory(id))b.history.unshift({actor:state.name,at:event.at,text:event.title+" · "+event.status.replace("_"," ")});
      const links:Link[]=[];
      if(state.links.some(l=>!b.items.some(i=>i.key===l.key)&&!b.removed.includes(l.key)))
        throw Error("Missing team data. Check the shared folder before syncing.");
      const seen=new Set<string>();
      function publish(kind:Item["kind"],localId:number,value:any){
        const link=state.links.find(x=>x.id===localId);
        const current=b.items.find(x=>x.key===link?.key);
        if(link && link.hash===hash(value))return;
        const conflict=!!link && (!current||hash(current.value)!==link.hash);
        const key=conflict||!link?randomUUID():link.key;
        if(conflict){value.title=("Conflict copy · "+value.title).slice(0,160);if(localId>0)db.updateTask(localId,{title:value.title});else db.saveProjectNote(id,value,-localId)}
        const item={key,kind,value,actor:state.name,at};
        if(current&&!conflict)Object.assign(current,item);
        else b.items.push(item);
        seen.add(key);
        links.push({key,id:localId,hash:hash(value)});
        log((conflict?"Conflicting edit saved separately":link?"Updated":"Added")+" · "+value.title+(kind==="task"?" · "+value.status+" · "+(value.assigned_to||"Unassigned"):""));
      }
      const local=db.listTasks(id);
      const notes=db.listProjectNotes(id);
      const taskValue=(task:TaskRow)=>teamTask(db,task,folder);
      for(const task of local)publish("task",task.id,taskValue(task));
      for(const note of notes)publish("note",-note.id,{title:note.title,body:note.body});
      for(const item of [...b.items]){
        if(seen.has(item.key))continue;
        const link=state.links.find(x=>x.key===item.key);
        if(link && ((link.id>0)!==(item.kind==="task")))throw Error("Invalid item type");
        const prior=link&&!links.some(x=>x.id===link.id)?link.id:undefined;
        const exists=prior&&(prior>0?local.some(t=>t.id===prior):notes.some(n=>n.id===-prior));
        const value=item.value;
        if(link && hash(value)===link.hash){
          if(exists)links.push(link);
          else {b.removed.push(item.key);b.items.splice(b.items.indexOf(item),1);log("Removed · "+value.title)}
          continue;
        }
        if(item.kind==="note"){
          const n=db.saveProjectNote(id,value,exists&&prior!<0?-prior!:undefined);
          links.push({key:item.key,id:-n.id,hash:hash({title:n.title,body:n.body})});
        }else{
          const old=local.find(t=>t.id===prior);
          const add=value.files.map(({name,digest}:{name:string,digest:string})=>{
            if(!/^[a-f0-9]{64}$/.test(digest))throw Error("Invalid attachment");
            const bytes=fs.readFileSync(path.join(folder,digest+".attachment"));
            if(hashBytes(bytes)!==digest)throw Error("Attachment is incomplete. Retry sync.");
            return {name,bytes:Uint8Array.from(bytes).buffer};
          });
          const changes={add,remove:old?.images.map(i=>i.id)??[]};
          const task=old?db.updateTask(old.id,value,changes)!:db.createTask({...value,project_id:id},changes);
          links.push({key:item.key,id:task.id,hash:hash(taskValue(task))});
        }
      }
      // Remove unchanged local copies only when the shared item was explicitly removed.
      for(const link of state.links)if(!links.some(l=>l.id===link.id)&&b.removed.includes(link.key)){
        if(link.id<0 && notes.some(n=>n.id===-link.id))db.deleteProjectNote(id,-link.id);
        if(link.id>0 && local.some(t=>t.id===link.id))db.deleteTask(link.id);
      }
      state.links=links;
      const myRole=b.members.find(m=>m.device===state.device)?.role??label;
      b.members=b.members.filter(m=>m.device!==state.device);
      b.members.push({role:myRole,device:state.device,name:state.name,sessions:db.teamSessions(id).map(s=>({at:s.started_at,seconds:s.duration_seconds,title:s.task_title||"Project work"}))});
      state.names=b.members.map(m=>m.name);
      const temp=file+"."+randomUUID();
      fs.writeFileSync(temp,JSON.stringify(b),{flag:"wx",flush:true});
      fs.renameSync(temp,file);
      db.teamState(id,state);
    }
    return {...b,name:state.name,folder};
  }finally{if(writing)fs.unlinkSync(lock)}
}
function hashBytes(data:Buffer){return createHash("sha256").update(data).digest("hex")}