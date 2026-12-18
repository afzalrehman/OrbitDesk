import path from "node:path";
import {BrowserWindow,screen} from "electron";

let popup:BrowserWindow|null=null;
export function showReminder(title:string,body:string,summary=false,openTask?:()=>void,buttonText="Open task"){
  const {x,y,width,height}=screen.getPrimaryDisplay().workArea;
  const w=Math.min(390,width-24),h=openTask?178:154;
  const win=new BrowserWindow({
    width:w,height:h,x:x+width-w-16,y:y+height-h-16,
    frame:false,show:false,alwaysOnTop:true,skipTaskbar:true,resizable:false,
    backgroundColor:"#1b2031",webPreferences:{preload:path.join(__dirname,"reminderPreload.js"),sandbox:true,contextIsolation:true,nodeIntegration:false},
  });
  const escape=(value:string)=>value.replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
  const html=`<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>OrbitDesk reminder</title>
  <style>*{box-sizing:border-box}body{margin:0;font:14px/1.45 "Segoe UI",sans-serif;color:#f6f7ff;background:#1b2031;padding:16px 20px;border-left:5px solid ${summary?"#9e9aff":"#ffb869"};height:100vh;overflow:hidden}
  header{display:flex;align-items:center;justify-content:space-between;color:#c2c7e9;font-size:12px}button{background:transparent;border:0;cursor:pointer;color:#e1e4ff;text-decoration:none;font-size:20px;line-height:1}h1{font-size:18px;margin:8px 0 4px}p{white-space:pre-line;margin:0;color:#dde2f8;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}body.task{cursor:pointer;border-color:#9e9aff}body.task h1{white-space:nowrap;text-overflow:ellipsis;overflow:hidden}#open{position:absolute;bottom:12px;right:20px;color:#bbbaff;font:600 13px "Segoe UI"}</style></head>
  <body class="${openTask?"task":""}"><header>OrbitDesk<button aria-label="Dismiss" title="Dismiss">×</button></header><h1>${escape(title)}</h1><p>${escape(body)}</p>${openTask?'<button id="open">'+escape(buttonText)+' →</button>':""}</body></html>`;
  popup?.destroy();
  popup=win;
  win.webContents.on("will-navigate",e=>e.preventDefault());
  win.webContents.on("ipc-message",(_,channel)=>{if(channel==="reminder:open"&&openTask){
    const open=openTask;openTask=undefined;
    setImmediate(()=>{if(!win.isDestroyed()){win.close();open()}});
  }else if(channel==="reminder:dismiss")setImmediate(()=>{if(!win.isDestroyed())win.close();});});
  win.once("closed",()=>{if(popup===win)popup=null;});
  win.once("ready-to-show",()=>{
    win.showInactive();
    setTimeout(()=>{if(!win.isDestroyed())win.close();},summary?20000:openTask?15000:8500);
  });
  void win.loadURL("data:text/html;charset=utf-8,"+encodeURIComponent(html)).catch(()=>{if(!win.isDestroyed())win.destroy();});
}
