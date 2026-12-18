import { useEffect, useState, type ReactNode } from "react";
import { Clock, FolderKanban, Monitor, Send, Loader2, ChevronLeft, ChevronRight, Timer, Activity } from "lucide-react";
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import type { DailySummary } from "../types";
import { formatClock, formatDuration, todayISO } from "../utils/time";

export default function DashboardPage({ refreshTick, date, onDateChange, children }: {
  refreshTick: number; date: string; onDateChange: (date: string) => void; children: ReactNode
}) {
  const [summary,setSummary]=useState<DailySummary|null>(null);
  const [sending,setSending]=useState(false);
  const [message,setMessage]=useState("");
  useEffect(()=>{
    let active=true;
    void window.api.getDailySummary(date).then(value=>{if(active)setSummary(value);});
    return ()=>{active=false;};
  },[date,refreshTick]);

  async function send(){
    setSending(true);
    try { setMessage((await window.api.sendReportNow(date)).message); }
    catch(e){setMessage(String(e));}
    finally{setSending(false);}
  }
  const selected=new Date(date+"T12:00:00");
  function move(delta:number){
    const next=new Date(selected);
    next.setDate(next.getDate()+delta);
    if(next.getFullYear()>0 && next.getFullYear()<=9999)onDateChange(todayISO(next));
  }
  const active=summary?.by_project.filter(p=>p.total_seconds>0).length;
  const top=summary?.top_apps[0];
  return <div className="overview">
    <header className="overview-header">
      <div><h1>Daily overview</h1><p>{selected.toLocaleDateString(undefined,{weekday:"long",day:"numeric",month:"long",year:"numeric"})}</p></div>
      <div className="overview-actions">
        {date!==todayISO()&&<button className="work-button" onClick={()=>onDateChange(todayISO())}>Today</button>}
        <div className="report-date">
          <button title="Previous day" aria-label="Previous day" onClick={()=>move(-1)}><ChevronLeft size={16}/></button>

          <input type="date" aria-label="Dashboard report date" value={date} max="9999-12-31"
            onChange={e=>{if(e.target.value&&e.target.validity.valid)onDateChange(e.target.value);}}/>
          <button title="Next day" aria-label="Next day" onClick={()=>move(1)}><ChevronRight size={16}/></button>
        </div>
        <button disabled={sending} className="work-button primary" onClick={send} title="Email this day's report">
          {sending?<Loader2 className="animate-spin" size={15}/>:<Send size={15}/>} Email report
        </button>
      </div>
    </header>
    {message&&<p role="status">{message}</p>}
    {children}
    {summary && summary.date===date ? <>
      <div className="insight-heading focus-title"><h2>Focus & screen time</h2><small>All projects · {date}</small></div>
      <div className="focus-metrics">
        <div><Clock/><span>Focus time<strong>{formatDuration(summary.total_seconds)}</strong></span></div>
        <div><Timer/><span>Sessions<strong>{summary.sessions_count}</strong></span></div>
        <div><FolderKanban/><span>Active projects<strong>{active} / {summary.by_project.length}</strong></span></div>
        <div><Monitor/><span>Top app<strong title={top?.app_name}>{top?.app_name || "—"}</strong></span></div>
      </div>
      <div className="focus-grid">
        <article className="work-panel">
          <div className="insight-heading"><h3>Focus trend</h3><small>7 days · minutes</small></div>
          <div className="trend-plot"><ResponsiveContainer width="100%" height="100%">
            <AreaChart data={summary.weekly_trend} margin={{left:0,right:15,top:12}}>
              <defs><linearGradient id="focusFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--series-done)" stopOpacity={0.34}/>
                <stop offset="100%" stopColor="var(--series-done)" stopOpacity={0.02}/>
              </linearGradient></defs>
              <CartesianGrid vertical={false} strokeDasharray="3 4" stroke="var(--line)"/>
              <XAxis dataKey="date" tickFormatter={v=>v.slice(5)} tick={{fill:"var(--muted)",fontSize:11}} axisLine={false} tickLine={false}/>
              <YAxis width={34} tick={{fill:"var(--muted)",fontSize:11}} allowDecimals={false} tickLine={false} axisLine={false}/>
              <Tooltip contentStyle={{background:"var(--panel)",border:"1px solid var(--line)",borderRadius:10,fontSize:12}}/>
              <Area type="monotone" dataKey="total_minutes" name="Minutes" stroke="var(--series-done)" strokeWidth={2.5} dot={{r:3}} fill="url(#focusFill)" isAnimationActive={false}/>
            </AreaChart>
          </ResponsiveContainer></div>
        </article>
        <article className="work-panel"><h3>Project targets</h3>
          <div className="overview-list">{summary.by_project.map(p=>{
            const pct=Math.min(100,Math.round(100*p.total_seconds/Math.max(60,p.daily_target_minutes*60)));
            return <div key={p.project_id} title={p.session_count+" sessions · "+pct+"% of target"}>
              <div className="insight-heading"><b>{p.project_name}</b><small>{formatDuration(p.total_seconds)} / {p.daily_target_minutes}m</small></div>
              <div className="target-track"><i style={{width:pct+"%",background:p.project_color}}/></div>
            </div>;
          })}{!summary.by_project.length&&<p>Create a project to track your focus targets.</p>}</div>
        </article>
        <article className="work-panel"><h3>Session log</h3>
          <div className="overview-list">{summary.sessions.map(s=><div className="insight-heading" key={s.id}>
            <div><b>{s.project_name}</b><p>{formatClock(s.started_at)} – {formatClock(s.ended_at)} · {s.task_title||s.notes||"Focus"}</p></div>
            <small>{formatDuration(s.duration_seconds)}</small>
          </div>)}{!summary.sessions.length&&<p>No sessions recorded for this date.</p>}</div>
        </article>
        <article className="work-panel"><h3>Active apps</h3>
          <div className="overview-list">{summary.top_apps.map(a=><div key={a.app_name} className="insight-heading">
            <div><b>{a.app_name}</b><p title={a.last_title}>{a.last_title}</p></div><small>{formatDuration(a.total_seconds)}</small>
          </div>)}{!top&&<p>No screen activity recorded for this date.</p>}</div>
        </article>
      </div>
    </>:<Activity className="animate-pulse"/>}
  </div>;
}
