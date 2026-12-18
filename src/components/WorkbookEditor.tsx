import {useEffect,useMemo,useState,type MutableRefObject} from "react";
import {col,openBook} from "../utils/workbook";
import {Download,Save,Undo2} from "lucide-react";
import type {GalleryImage} from "./TaskImageGallery";
import {workbookLimit} from "../../electron/spreadsheets";
import "./WorkbookEditor.css";

type Edits=Record<number,Record<string,string>>;
const range=(from:number,to:number)=>Array.from({length:to-from+1},(_,i)=>from+i);
export default function WorkbookEditor({image,taskId,guard,onFile,remoteSave,readOnly=false}:{remoteSave?:(bytes:ArrayBuffer)=>Promise<void>,readOnly?:boolean,image:GalleryImage,taskId?:number,guard:MutableRefObject<()=>boolean>,onFile?:(id:string,file:File)=>void}){
  const [bytes,setBytes]=useState<ArrayBuffer>();
  const [url,setUrl]=useState("");
  const [index,setIndex]=useState(0);
  const [row,setRow]=useState(1),[column,setColumn]=useState(1);
  const [selected,setSelected]=useState("A1");
  const [edits,setEdits]=useState<Edits>({});
  const [message,setMessage]=useState("");
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  const draft="file" in image;
  useEffect(()=>{
    let active=true;
    void (draft?image.file.arrayBuffer():window.api.readTaskImage(taskId!,image.id)).then(b=>{if(active)setBytes(b)}).catch(e=>setError(String(e)));
    return ()=>{active=false};
  },[image.id,taskId]);
  useEffect(()=>{
    if(!bytes)return;
    const link=URL.createObjectURL(new Blob([bytes]));
    setUrl(link);return ()=>URL.revokeObjectURL(link);
  },[bytes]);
  const book=useMemo(()=>{if(bytes)try{return openBook(bytes)}catch(e){return String(e)}},[bytes]);
  const sheet=useMemo(()=>{if(book&&typeof book!=="string")try{return book.load(index)}catch(e){return String(e)}},[book,index]);
  const count=Object.values(edits).reduce((n,s)=>n+Object.keys(s).length,0);
  guard.current=()=>!saving&&(!count||confirm("Discard unsaved workbook changes?"));
  useEffect(()=>()=>{guard.current=()=>true},[]);
  const download=<a className="work-button" download={image.name} href={url} aria-label="Download saved workbook" title="Download last saved version"><Download size={14}/><label>Save file</label></a>;
  if(!book||typeof book==="string"||!sheet||typeof sheet==="string")return <div className="task-media-content"><div className="sheet-info">{error||(typeof book==="string"?book:typeof sheet==="string"?sheet:"Loading workbook…")}</div>{url&&download}</div>;
  const current=edits[index]||{};
  const active=sheet.read(selected);
  const lastRow=Math.min(1048576,Math.max(sheet.height+50,row+65)),lastCol=Math.min(16384,Math.max(sheet.width+12,column+23));
  const cols=range(column,Math.min(lastCol,column+23));
  const start=(v:number,step:number)=>Math.max(1,Math.floor(v/step)-3);
  const gap=(n:number)=>n>0?<td aria-hidden="true" style={{width:n*146,minWidth:n*146,border:0}}/>:null;
  const pad=(n:number)=>n>0?<tr aria-hidden="true" style={{height:n*29}}/>:null;
  function change(batch:Record<string,string>){
    if(!sheet||typeof sheet==="string"||saving||readOnly||sheet.protectedSheet)return;
    const next={...current};
    for(const [ref,value] of Object.entries(batch)){
      const original=sheet.read(ref);
      if(original.formula){setError("Formula cells are read-only.");return}
      if(value.length>32767||/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(value)){setError("Invalid cell text or more than 32,767 characters.");return}
      if(value===original.value)delete next[ref];else next[ref]=value;
    }
    setEdits({...edits,[index]:next});setMessage("");setError("");
  }
  async function save(){
    if(!book||typeof book==="string"||!bytes||!count||saving)return;
    setSaving(true);setError("");
    try{
      const next=book.save(edits);
      if(next.byteLength>workbookLimit)throw Error("File would exceed 25 MB.");
      if(remoteSave)await remoteSave(next);
      else if(draft)onFile!(image.id,new File([next],image.name,{type:image.file.type}));
      else await window.api.saveWorkbook(taskId!,image.id,bytes,next);
      setBytes(next);setEdits({});setMessage(draft&&!remoteSave?"Applied · save task to keep":"Saved to task");
    }catch(e){setError(String(e))}
    finally{setSaving(false)}
  }
  return <div className="task-media-content workbook" onKeyDown={e=>{
    e.stopPropagation();
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==="s"){e.preventDefault();void save()}
  }}>
    <div className="book-bar"><input className="cell-address" key={selected} aria-label="Go to cell" title="Go to cell, e.g. B250" defaultValue={selected} onKeyDown={e=>{
        if(e.key!=="Enter")return;
        e.preventDefault();
        const ref=e.currentTarget.value.toUpperCase().trim();
        const m=/^([A-Z]{1,3})([1-9][0-9]{0,6})$/.exec(ref);
        if(!m)return;
        const r=+m[2],j=[...m[1]].reduce((n,c)=>26*n+c.charCodeAt(0)-64,0);
        if(j>16384||r>1048576)return;
        const grid=e.currentTarget.closest(".workbook");
        setRow(start((r-1)*29,29));setColumn(start((j-1)*146,146));
        requestAnimationFrame(()=>grid?.querySelector<HTMLInputElement>('input[aria-label="'+ref+'"]')?.focus());
      }}/><span title={active.formula||(current[selected]??active.value)}>{active.formula||(current[selected]??active.value)}</span>
      <button className="work-icon" type="button" disabled={!count||saving} title="Discard all edits" onClick={()=>{if(guard.current()){setEdits({});setError("")}}}><Undo2 size={16}/></button>
      {download}<button className="work-button primary" disabled={!count||saving} type="button" aria-label="Save changes" title="Save changes (Ctrl+S)" onClick={()=>void save()}><Save size={15}/>{saving?"Saving…":draft&&!remoteSave?"Apply":"Save changes"}</button>
    </div>
    <div className="book-grid" key={index} onScroll={e=>{
      const g=e.currentTarget;
      setRow(start(g.scrollTop,29));setColumn(start(g.scrollLeft,146));
    }}>
      <table><thead><tr><th>#</th>{gap(column-1)}{cols.map(j=><th key={j}>{col(j)}</th>)}{gap(lastCol-cols[cols.length-1])}</tr></thead>
      <tbody>{pad(row-1)}{range(row,Math.min(lastRow,row+65)).map(i=><tr key={i}><th>{i}</th>{gap(column-1)}{cols.map(j=>{
        const ref=col(j)+i,c=sheet.read(ref);
        const dirty=ref in current;
        return <td key={ref} data-edited={dirty}><input aria-label={ref} disabled={saving} readOnly={readOnly||!!c.formula||sheet.protectedSheet}
          value={dirty?current[ref]:selected===ref&&!c.formula?c.value:c.display}
          title={c.formula||c.display} onFocus={()=>setSelected(ref)} onChange={e=>change({[ref]:e.target.value})}
          onKeyDown={e=>{
            if(e.key==="Enter"||e.key==="ArrowDown"||e.key==="ArrowUp"){
              e.preventDefault();
              const dest=i+(e.key==="ArrowUp"||e.shiftKey?-1:1);
              e.currentTarget.closest("table")?.querySelector<HTMLInputElement>('input[aria-label="'+col(j)+dest+'"]')?.focus();
            }
          }}
          onPaste={e=>{
            const text=e.clipboardData.getData("text/plain");
            if(!/[\t\n]/.test(text))return;
            e.preventDefault();
            const lines=text.replace(/\r/g,"").replace(/\n$/,"").split("\n");
            const batch:Record<string,string>={};
            for(const [r,line] of lines.entries())for(const [k,value] of line.split("\t").entries()){
              if(i+r>1048576||j+k>16384||r>1000||k>100){setError("Paste a smaller selection.");return}
              batch[col(j+k)+(i+r)]=value;
            }
            change(batch);
          }}/></td>
      })}{gap(lastCol-cols[cols.length-1])}</tr>)}{pad(lastRow-row-65)}</tbody></table>
    </div>
    <div className="book-bar">
      <select aria-label="Worksheet" value={index} onChange={e=>{setIndex(+e.target.value);setRow(1);setColumn(1);setSelected("A1")}}>{book.sheets.map((s,i)=><option key={i} value={i}>{s.name}</option>)}</select>




      <span role="status" className={error?"work-error":""} title={error}>{error||message||(sheet.protectedSheet?"Protected":count?count+" unsaved":"Formulas show saved results · Use Excel to calculate")}</span>
    </div>
  </div>
}