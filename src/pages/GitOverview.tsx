import {useMemo,useState} from "react";
import {GitBranch,ArrowDownToLine,ArrowUpFromLine,GitCommitHorizontal,UserRound,RefreshCw,CheckCircle2,AlertCircle,Copy} from "lucide-react";

type Commit={sha:string,author:string,when:string,title:string,mine:boolean};
export type Repo={branch:string,remote:string,dirty:boolean,incoming:Commit[],outgoing:Commit[],commits:Commit[],checked:string,checkError:string,tracked:boolean,head:string,tip:string,changes:string[],hasEmail:boolean,shallow:boolean,policy:{start:boolean,time:string,minutes:number,message:string}};
export function GitOverview({repo:r,busy,run,failed}:{repo:Repo,busy:boolean,run:(action:string)=>void,failed:boolean}){
  const [filter,setFilter]=useState(0);
  const [author,setAuthor]=useState("");
  const [query,setQuery]=useState("");
  const [page,setPage]=useState(0);
  const [copied,setCopied]=useState("");
  const mine=useMemo(()=>r.commits.filter(c=>c.mine),[r]);
  const lists=[r.commits,mine,r.incoming,r.outgoing];
  const behind=r.incoming.length,ahead=r.outgoing.length;
  const checked=!failed&&r.checked&&r.tracked&&!r.checkError;
  const diverged=behind>0&&ahead>0;
  const headline=!r.remote?"No origin connected":!checked?"Remote status unknown":diverged?"Branches have diverged":behind?"Pull needed":ahead?"Local branch ahead":"Up to date";
  const hint=!r.remote?"Connect a remote below.":!checked?"Check updates before comparing branches.":diverged?"Resolve both histories in Git. Automatic pull is paused.":behind?behind+" incoming commit"+(behind===1?"":"s")+" on origin/"+r.branch:ahead?"No pull needed. "+ahead+(ahead===1?" commit is":" commits are")+" local only.":"Local and remote commits match. No pull needed.";
  const list=filter>1&&!checked?[]:lists[filter];
  const authors=useMemo(()=>{
    const names=new Map<string,number>();
    for(const c of list)names.set(c.author,(names.get(c.author)||0)+1);
    return [...names].sort((a,b)=>b[1]-a[1]);
  },[list]);
  const rows=useMemo(()=>list.filter(c=>(!author||author===c.author)&&[c.title,c.sha,c.author].join(" ").toLowerCase().includes(query.toLowerCase().trim())),[list,author,query]);
  const last=Math.max(0,Math.ceil(rows.length/12)-1),pos=Math.min(last,page);
  const outgoing=useMemo(()=>new Set(r.outgoing.map(c=>c.sha)),[r]);
  const choose=(n:number)=>{setFilter(n);setAuthor("");setPage(0);setQuery("")};
  return <>
    <section className="repo-summary">
      <div className="repo-row"><strong><GitBranch size={16}/>{r.branch}</strong><span>{r.remote||"Local repository"}</span>
        <button className="work-button" disabled={busy||!r.remote} onClick={()=>run("fetch")}><RefreshCw size={15}/>Check updates</button>
        <button className="work-button primary" disabled={busy||r.dirty||!checked||!behind||diverged} onClick={()=>run("pull")}><ArrowDownToLine size={16}/>Pull latest</button>
      </div>
      <div className={"sync-banner "+(checked&&!behind?"current":"")}>
        {checked&&!behind?<CheckCircle2/>:<AlertCircle/>}
        <div><strong>{headline}</strong><p>{hint}</p></div>
        <div className="tips"><b>Local {r.head.slice(0,8)||"—"} · Origin {checked?r.tip.slice(0,8):"—"}</b>
        <small>{checked?"Checked "+new Date(r.checked).toLocaleString():"No verified comparison"}</small></div>
      </div>
      {r.checkError&&<p className="work-error">{r.checkError}</p>}
      {r.dirty&&<details><summary>{r.changes.length} uncommitted files · Commit or stash before pulling</summary><pre>{r.changes.join("\n")}</pre></details>}
    </section>
    <div className="repo-stats">
      {[GitCommitHorizontal,UserRound,ArrowDownToLine,ArrowUpFromLine].map((Icon,i)=>
        <button key={i} aria-pressed={filter===i} onClick={()=>choose(i)} disabled={i>1&&!checked||i===1&&!r.hasEmail}>
          <span><Icon size={16}/>{["Branch commits","My commits","To pull","Local only"][i]}</span>
          <strong>{i>1&&!checked||i===1&&!r.hasEmail?"—":lists[i].length.toLocaleString()}</strong>
          <small>{[r.shallow?"Shallow clone":"Available history",r.hasEmail?"By Git email":"Git email missing","From origin","Not on origin"][i]}</small>
        </button>)}
    </div>
    <section className="repo-log">
      <div className="repo-row"><h2>{["Branch history","My commits","Incoming commits","Local only"][filter]}</h2>
      <input type="search" placeholder="Find a commit" aria-label="Find commit" value={query} onChange={e=>{setQuery(e.target.value);setPage(0)}}/>
      <select aria-label="Commits by author" value={author} onChange={e=>{setAuthor(e.target.value);setPage(0)}}>
        <option value="">All authors ({authors.length})</option>
        {authors.map(([name,n])=><option key={name} value={name}>{name} · {n}</option>)}
      </select></div>
      <div className="contributors">{authors.slice(0,8).map(([name,n])=><button key={name} aria-pressed={author===name} onClick={()=>{setAuthor(author===name?"":name);setPage(0)}}>{name} <b>{n}</b></button>)}</div>
      {!rows.length&&<p>No matching commits in this view.</p>}
      {rows.slice(pos*12,pos*12+12).map(c=><article key={c.sha}>
        <GitCommitHorizontal size={18}/>
        <div><strong>{c.title||"(no subject)"}</strong><small>{c.author}{c.mine?" · You":""} · {new Date(c.when).toLocaleString()}</small></div>
        <span>{!checked?"Local":filter===2?"Incoming":outgoing.has(c.sha)?"Local only":"On origin"}</span>
        <button title="Copy commit hash" onClick={async()=>{try{await navigator.clipboard.writeText(c.sha);setCopied(c.sha)}catch{setCopied("")}}}><code>{copied===c.sha?"Copied":c.sha}</code><Copy size={13}/></button>
      </article>)}
      {last>0&&<footer><button disabled={!pos} onClick={()=>setPage(pos-1)}>Previous</button> {pos+1} / {last+1} · {rows.length} commits <button disabled={pos===last} onClick={()=>setPage(pos+1)}>Next</button></footer>}
    </section>
  </>
}