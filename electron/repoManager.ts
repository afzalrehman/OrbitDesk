import {createHash} from "node:crypto";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import path from "node:path";
import fs from "node:fs";
import type {LocalDatabase} from "./db";

type Project=ReturnType<LocalDatabase["listProjects"]>[number];
const busy=new Set<string>();
export class RepoManager {
  constructor(private home:string){}
  async clone(url:string,cwd:string){
    if(!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(url))throw Error("Enter a GitHub HTTPS repository URL without credentials.");
    if(fs.readdirSync(cwd).length)throw Error("Choose an empty folder for the clone.");
    await promisify(execFile)("git",["-c","core.hooksPath=NUL","clone","--",url,"."],{cwd,windowsHide:true,timeout:180000,env:{...process.env,GIT_TERMINAL_PROMPT:"0",GCM_INTERACTIVE:"Never"}});
  }
  file(p:Project){return path.join(this.home,"repo-"+p.id+".json")}
  policy(p:Project){
    const f=this.file(p);
    const saved=fs.existsSync(f)?JSON.parse(fs.readFileSync(f,"utf8")):{};
    return saved.folder===p.repo_path && saved.created===p.created_at?saved:{minutes:0,start:false,time:"",message:""};
  }
  async run(p:Project,action:string,input:any={}){
    const cwd=p.repo_path;
    if(!cwd || !fs.existsSync(path.join(cwd,".git")))throw Error("Save the root folder of a local Git clone in Launch & settings first.");
    const key=path.resolve(cwd).toLowerCase();
    if(busy.has(key))throw Error("Git is already working. Try again shortly.");
    busy.add(key);
    const git=async(...args:string[])=>{
      try{return (await promisify(execFile)("git",["-c","core.hooksPath=NUL",...args],{cwd,windowsHide:true,maxBuffer:32*1024*1024,timeout:60000,env:{...process.env,GIT_TERMINAL_PROMPT:"0",GCM_INTERACTIVE:"Never"}})).stdout.trim()}
      catch(e:any){throw Error((e.stderr||"Git failed. Check your branch, connection and Git credentials.").replace(/https?:\/\/[^\s/]+@/g,"https://").slice(0,400))}
    };
    let policy=this.policy(p);
    const save=()=>{
      const file=this.file(p);
      fs.writeFileSync(file+".tmp",JSON.stringify(policy));
      fs.renameSync(file+".tmp",file);
    };
    try{
      const branch=await git("symbolic-ref","--short","HEAD");
      let remote=await git("remote","get-url","origin").catch(()=>"");
      if(action==="connect"){
        if(remote)throw Error("Origin already exists. Open the correct clone.");
        if(!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(input.url))throw Error("Use https://github.com/owner/repository");
        await git("remote","add","origin",input.url);
        remote=input.url;
      }
      const origin=createHash("sha256").update(remote).digest("hex");
      if(action==="save"){
        if(![0,1,5,15,30,60].includes(input.minutes)|| (input.time&&!/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time)))throw Error("Invalid schedule");
        if(!remote&&(input.minutes||input.start||input.time))throw Error("Connect origin before scheduling.");
        policy={folder:cwd,created:p.created_at,minutes:input.minutes,time:input.time,start:!!input.start,origin,branch,last:Date.now(),message:"Schedule saved"};
        save();
      }
      const pull=["pull","scheduled","start"].includes(action);
      if(pull && action!=="pull" && (origin!==policy.origin||branch!==policy.branch))throw Error("Branch or origin changed. Review and save the schedule again.");
      const ref="refs/remotes/origin/"+branch;
      let checked="",checkError="";
      if(pull||action==="fetch"||action==="connect"||(["check","save","summary"].includes(action)&&remote)){
        if(!remote)throw Error("Connect origin first.");
        try{
          await git("fetch","--no-tags","origin","refs/heads/"+branch+":"+ref);
          checked=new Date().toISOString();
        }catch(error){
          if(pull)throw error;
          checkError=String(error);
        }
      }
      const changes=(await git("status","--porcelain")).split("\n").filter(Boolean);
      const dirty=changes.length>0;
      if(pull){
        if(dirty)throw Error("Local changes found. Commit or stash before pulling.");
        if(await git("symbolic-ref","--short","HEAD")!==branch)throw Error("Branch switched during fetch. Retry.");
        await git("merge","--ff-only",ref);
      }
      const tracked=!!remote && !!await git("rev-parse","--verify",ref).catch(()=>"");
      if(pull && policy.folder){policy.message="Pull successful · "+new Date().toLocaleString();save()}
      if(action==="start"||action==="scheduled")return;
      const head=await git("rev-parse","--verify","HEAD").catch(()=>"");
      const tip=tracked?await git("rev-parse",ref):"";
      if(action==="summary"){
        const counts=head&&tip?(await git("rev-list","--left-right","--count",head+"..."+tip)).split(/\s+/).map(Number):[0,0];
        return {branch,remote:!!remote,checked,tracked:tracked&&!!head,dirty,ahead:counts[0],behind:counts[1]};
      }
      const email=(await git("config","user.email").catch(()=>"")).toLowerCase();
      const log=async(range:string)=>{
        if(!range)return [];
        return (await git("log","--no-show-signature","--format=%h%x09%an%x09%ae%x09%aI%x09%s",range)).split("\n").filter(Boolean).map(line=>{
          const [sha,author,mail,when,...title]=line.split("\t");
          return {sha,author,when,title:title.join(" "),mine:!!email&&mail?.toLowerCase()===email};
        });
      };
      const [commits,incoming,outgoing,shallow]=await Promise.all([
        log(head),log(tip&&head?head+".."+tip:tip),log(tip&&head?tip+".."+head:""),git("rev-parse","--is-shallow-repository")
      ]);
      if(await git("symbolic-ref","--short","HEAD")!==branch)throw Error("Branch changed. Check again.");
      const summary={checked,checkError,tracked,head,tip,outgoing,changes,hasEmail:!!email,shallow:shallow==="true"};
      return {...summary,branch,remote:remote.replace(/(https?:\/\/)[^/]+@/,"$1"),dirty,incoming,commits,policy:{...policy,remote:undefined}};
    }catch(e){
      if(action==="scheduled"){policy.message=String(e);save()}
      throw e;
    }finally{busy.delete(key)}
  }
  async tick(projects:Project[],now=new Date()){
    for(const p of projects)try{
      const c=this.policy(p);
      const day=now.toDateString();
      const daily=c.time && now.toTimeString().slice(0,5)>=c.time && c.day!==day;
      if(!daily && !(c.minutes && now.getTime()-c.last>=60000*c.minutes))continue;
      if(daily)c.day=day;
      c.last=now.getTime();
      fs.writeFileSync(this.file(p),JSON.stringify(c));
      await this.run(p,"scheduled");
    }catch{/* status is shown on the Git tab */}
  }
}