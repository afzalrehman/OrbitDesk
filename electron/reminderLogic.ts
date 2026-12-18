import type { TaskRow } from "./db";
import type { ActiveWindowInfo } from "./activeWindow";

function localDate(date:Date) {
  return [date.getFullYear(),String(date.getMonth()+1).padStart(2,"0"),String(date.getDate()).padStart(2,"0")].join("-");
}

export function dailyCounts(tasks:Pick<TaskRow,"status"|"scheduled_date"|"completed_at">[], now=new Date()){
  const today=localDate(now);
  const previous=new Date(now);
  previous.setDate(previous.getDate()-1);
  const yesterday=localDate(previous);
  let pending=0, completed=0, overdue=0;
  for(const task of tasks){
    if(task.status==="done"){
      if(task.completed_at && localDate(new Date(task.completed_at))===yesterday)completed++;
    }else if(task.scheduled_date===today)pending++;
    else if(task.scheduled_date && task.scheduled_date<today)overdue++;
  }
  return {today,pending,completed,overdue};
}

export class DistractionMonitor {
  private last = new Map<string,number>();
  private current="";
  check(win:ActiveWindowInfo|null,keywords:string,now=Date.now()){
    const app=win?.appName.toLowerCase().replace(/\.exe$/,"") || "";
    const title=win?.windowTitle.toLowerCase() || "";
    const terms=keywords.split(",").map(k=>k.trim().toLowerCase().replace(/\.exe$/,"")).filter(Boolean);
    const hit=terms.find(k=>app.includes(k)) || terms.find(k=>title.includes(k)) || "";
    if(this.current===hit) return;
    this.current=hit;
    if(!hit || now-(this.last.get(hit)??-Infinity)<60000)return;
    this.last.set(hit,now);
    return hit;
  }
}
