import { ipcRenderer } from "electron";
window.addEventListener("DOMContentLoaded",()=>{
  document.querySelector("button")?.addEventListener("click",()=>ipcRenderer.send("reminder:dismiss"));
  if(document.getElementById("open"))document.body.addEventListener("click",e=>{
    if(!(e.target as Element).closest("header button"))ipcRenderer.send("reminder:open");
  });
  document.addEventListener("keydown",event=>{
    if(event.key==="Escape")ipcRenderer.send("reminder:dismiss");
  });
});