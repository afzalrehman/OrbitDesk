export function guestPage(nonce:string){return `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Shared project · OrbitDesk</title>
<style nonce="${nonce}">
*{box-sizing:border-box}body{margin:0;background:#f4f6fb;color:#182342;font:15px/1.5 system-ui,sans-serif}
main{max-width:980px;margin:auto;padding:26px 18px}header,section,form,article{display:flex;gap:12px;align-items:center}header{justify-content:space-between;color:#5551b3;font-weight:700}
h1{margin:25px 0 0;letter-spacing:-.04em;font-size:clamp(25px,5vw,36px)}p{margin:4px 0 14px;color:#546480}h2{font-size:18px}
article,details{background:white;border-radius:14px;padding:16px;margin:10px 0;border:1px solid #d9dfed}
input,select,textarea,button{font:inherit;color:inherit;padding:9px 12px;border:1px solid #cfd7e8;border-radius:8px;background:white;min-width:0}
button,summary{font-weight:650;cursor:pointer;color:#5046b4}button[type=submit]{background:#5046b4;color:white}button:disabled{opacity:.55}
form{display:grid;grid-template-columns:1fr 1fr;margin-top:15px}label{display:grid;gap:5px;font-size:14px}
.wide{grid-column:1/-1}section{flex-wrap:wrap;margin-top:24px}section input,article div{flex:1;min-width:0}
article{align-items:start;overflow-wrap:anywhere}article p{white-space:pre-wrap;margin:5px 0}small{color:#546480}
em{font:600 12px system-ui;padding:5px 10px;border-radius:10px;background:#ebeaff;color:#5246b2}em.done{background:#d9f8eb;color:#15674e}em.in_progress{background:#fff0d3;color:#915300}
#notice{font-weight:600;color:#a43832}#saved{color:#15674e}
@media(max-width:520px){article{display:block}article div{margin-top:7px}form{grid-template-columns:1fr}main{padding:18px 12px}section input{flex-basis:100%}}
</style>
<main><header>OrbitDesk <button id="refresh">Refresh</button></header>
<p id="notice" role="alert"></p>
<div id="workspace" hidden><h1 id="project"></h1><p id="summary"></p>
<details><summary>＋ Add task</summary>
<form><label class="wide">Task title<input id="title" required maxlength="180"></label>
<label class="wide">Description<textarea id="description" rows="3" maxlength="3000"></textarea></label>
<label>Scheduled date<input id="date" type="date"></label><label>Priority<select id="priority"><option value="medium">Medium</option><option value="high">High</option><option value="low">Low</option></select></label>
<div id="uploads" class="wide" hidden><label>Attach files<input id="newFiles" type="file" multiple></label><small id="limits"></small></div>
<button type="submit" class="wide">Add task</button></form></details>
<p id="saved" role="status"></p>
<section><input type="search" placeholder="Search tasks" aria-label="Search tasks" id="search"><select id="filter" aria-label="Task status"><option value="pending">Pending</option><option value="">All tasks</option><option value="todo">To do</option><option value="in_progress">In progress</option><option value="done">Done</option></select></section>
<div id="list"></div></div></main><div id="detail"></div><link rel="stylesheet" href="/guest.css"><script nonce="${nonce}" src="/guest.js"></script>
<script nonce="${nonce}">
const el=id=>document.getElementById(id),form=document.querySelector("form"),token=location.hash.slice(1);
const pins=new Set(),storeKey="guest-pins-"+token.slice(0,12);
try{JSON.parse(localStorage.getItem(storeKey)||"[]").forEach(id=>pins.add(id))}catch{}
let access={},items=[],pending="",last="";
const statusText={todo:"To do",in_progress:"In progress",done:"Done"};
async function request(payload){
 const headers={"X-Project-Invite":token};
 const files=el("newFiles").files;
 let body;
 if(payload){
   if(files.length)body=window.guestBatch(files,payload);
   else {headers["Content-Type"]="application/json";body=JSON.stringify(payload)}
 }
 const res=await fetch("/tasks",{method:payload?"POST":"GET",headers,body,cache:"no-store"});
 if(res.status===403){el("workspace").hidden=true;el("list").replaceChildren();items=[];window.dispatchEvent(new Event("guest-stop"));throw Error("Link expired or stopped. Ask the project owner for a new link.")}
 if(!res.ok&&payload){const data=await res.clone().json().catch(()=>({}));if(data.error)throw Error(data.error)}
 if(res.status===429)throw Error("Task limit reached. Wait before trying again.");
 if(!res.ok)throw Error("Unable to load or save. Check the link and task details.");
 return res.json();
}
function render(){
 const list=el("list"),q=el("search").value.trim().toLowerCase(),filter=el("filter").value;
 list.replaceChildren();
 for(const t of [...items].sort((a,b)=>Number(pins.has(b.id))-Number(pins.has(a.id)))){
  if((filter==="pending"?t.status==="done":filter&&t.status!==filter)||![t.title,t.description,t.assignee,t.requester].join(" ").toLowerCase().includes(q))continue;
  const row=document.createElement("article"),info=document.createElement("div");
  function add(parent,tag,text){const x=document.createElement(tag);x.textContent=text;parent.append(x);return x}
  add(row,"em",statusText[t.status]).className=t.status;
  add(info,"b",t.title);
  if(t.description)add(info,"p",t.description);else info.append(document.createElement("br"));
  add(info,"small",[t.files?.length&&t.files.length+" files",t.date||"Unscheduled",t.priority+" priority",t.assignee&&"Assigned to "+t.assignee,t.requester&&"Requested by "+t.requester].filter(Boolean).join(" · "));
  row.append(info);
  const actions=add(row,"aside","");
  add(actions,"button","View task");
  row.onclick=()=>window.openGuestTask(t,access.edit,access.upload);
  row.classList.toggle("pinned",pins.has(t.id));
  const pin=add(actions,"button",pins.has(t.id)?"Unpin":"Pin");
  pin.title="Keep this task at the top in this browser";
  pin.onclick=e=>{e.stopPropagation();if(pins.has(t.id))pins.delete(t.id);else pins.add(t.id);
    try{localStorage.setItem(storeKey,JSON.stringify([...pins]))}catch{}render()};
  list.append(row);
 }
 if(!list.children.length)list.textContent="No tasks to show.";
}
async function refresh(){
 try{
  const data=await request();items=data.tasks;access=data.access;el("uploads").hidden=!access.upload;
  el("notice").textContent="";el("workspace").hidden=false;
  el("project").textContent=data.project;el("summary").textContent="Guest · "+data.name+"   /   "+items.length+" tasks · "+items.filter(t=>t.status==="done").length+" done";
  render();
 }catch(e){el("notice").textContent=e.message}
}
el("newFiles").onchange=()=>{last=""};
form.onsubmit=async e=>{
 e.preventDefault();const submit=form.querySelector("button");submit.disabled=true;submit.textContent="Saving…";for(const input of form.elements)input.disabled=true;
 const payload={title:el("title").value,description:el("description").value,date:el("date").value,priority:el("priority").value};
 if(last!==JSON.stringify(payload)){pending=crypto.randomUUID();last=JSON.stringify(payload)}
 try{await request({...payload,key:pending});form.reset();last="";document.querySelector("details").open=false;el("saved").textContent="Task added";await refresh()}
 catch(e){el("notice").textContent=e.message}finally{for(const input of form.elements)input.disabled=false;submit.textContent="Add task"}
};
el("search").oninput=render;el("filter").onchange=render;el("refresh").onclick=refresh;
refresh();setInterval(()=>{if(!document.hidden&&!el("workspace").hidden)refresh()},60000);
</script></html>`}