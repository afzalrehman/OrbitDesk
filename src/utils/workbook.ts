import {unzipSync,zipSync,strFromU8,strToU8} from "fflate";
import {format,get_table} from "ssf";

const tags=(el:Document|Element,n:string)=>Array.from(el.getElementsByTagNameNS("*",n));
const first=(el:Document|Element,n:string)=>el.getElementsByTagNameNS("*",n)[0];
const text=(el:Element)=>tags(el,"t").map(t=>t.textContent).join("");
export function col(n:number):string{return (n>26?col(Math.floor((n-1)/26)):"")+String.fromCharCode(65+(n-1)%26)}
function x(ref:string){return [...ref.replace(/\d/g,"")].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0)}
function xml(data:Uint8Array){
  if(!data)throw Error("Missing worksheet data");
  const s=strFromU8(data);
  if(/<!DOCTYPE/i.test(s))throw Error("Unsupported XML");
  const doc=new DOMParser().parseFromString(s,"application/xml");
  if(first(doc,"parsererror"))throw Error("Invalid worksheet");
  return doc;
}
const encode=(doc:Document)=>strToU8(new XMLSerializer().serializeToString(doc));
export function openBook(bytes:ArrayBuffer){
  let size=0;
  const files=unzipSync(new Uint8Array(bytes),{filter:f=>{
    size+=f.originalSize;
    if(size>96*1024**2||f.originalSize>32*1024**2)throw Error("Workbook too large to edit safely");
    if(f.name.includes("..")||f.name.startsWith("/")||f.name==="__proto__"||f.name.startsWith("_xmlsignatures/"))throw Error("Unsupported workbook package");
    return true;
  }});
  const wb=xml(files["xl/workbook.xml"]);
  const rels=tags(xml(files["xl/_rels/workbook.xml.rels"]),"Relationship");
  const sheets=tags(wb,"sheet").filter(s=>!["hidden","veryHidden"].includes(s.getAttribute("state")||"")).flatMap(s=>{
    const id=Array.from(s.attributes).find(a=>a.localName==="id")?.value;
    const target=rels.find(r=>r.getAttribute("Id")===id)?.getAttribute("Target")||"";
    const file=target.startsWith("/")?target.slice(1):"xl/"+target;
    return files[file]&&file.startsWith("xl/worksheets/")?[{name:s.getAttribute("name")!,file}]:[];
  });
  if(!sheets.length)throw Error("No visible worksheets");
  const strings=files["xl/sharedStrings.xml"]?tags(xml(files["xl/sharedStrings.xml"]),"si").map(text):[];
  const styles=files["xl/styles.xml"]&&xml(files["xl/styles.xml"]);
  const formats={...get_table()};
  if(styles)for(const t of tags(styles,"numFmt"))formats[t.getAttribute("numFmtId")!]=t.getAttribute("formatCode")!;
  const xf=styles?Array.from(first(styles,"cellXfs")?.children||[]).map(c=>formats[c.getAttribute("numFmtId")||0]):[];
  const date1904=["1","true"].includes(first(wb,"workbookPr")?.getAttribute("date1904")||"");
  function load(index:number){
    const doc=xml(files[sheets[index].file]);
    const data=first(doc,"sheetData");
    if(!data)throw Error("Unsupported sheet");
    const cells=new Map<string,Element>(), rows=new Map<number,Element>();
    let width=1,height=1;
    for(const row of tags(data,"row")){
      const n=Number(row.getAttribute("r"));
      if(!n)throw Error("Missing row numbers");
      rows.set(n,row);
      for(const cell of tags(row,"c")){
        const ref=cell.getAttribute("r")!;
        if(!/^[A-Z]{1,3}\d+$/.test(ref))throw Error("Invalid cell reference");
        cells.set(ref,cell);
        width=Math.max(width,x(ref));height=Math.max(height,n);
      }
    }
    function read(ref:string){
      const c=cells.get(ref);
      if(!c)return {value:"",display:"",formula:"",numeric:false};
      const type=c.getAttribute("t")||"n",raw=first(c,"v")?.textContent||"";
      const f=first(c,"f");
      const value=type==="s"?strings[Number(raw)]??"":type==="inlineStr"?text(c):type==="b"?(raw==="1"?"TRUE":"FALSE"):raw;
      const formula=f?"="+(f.textContent||"Shared formula"):"";
      let display=value||formula;
      const fmt=xf[Number(c.getAttribute("s"))];
      if(type==="n"&&value&&fmt&&fmt!=="General")try{display=format(fmt,Number(value),{date1904})}catch{}
      return {value,display,formula,numeric:type==="n"&&!!value};
    }
    const protectedSheet=!!first(doc,"sheetProtection");
    const make=(name:string)=>doc.createElementNS(data.namespaceURI,data.prefix?data.prefix+":"+name:name);
    function patch(changes:Record<string,string>){
      if(protectedSheet)throw Error("Protected sheet");
      for(const [ref,value] of Object.entries(changes)){
        if(read(ref).formula)throw Error("Cannot replace a formula");
        const n=Number(ref.replace(/\D/g,"")),j=x(ref);
        let row=rows.get(n);
        if(!row){
          row=make("row");row.setAttribute("r",String(n));
          data.insertBefore(row,Array.from(data.children).find(r=>Number(r.getAttribute("r"))>n)??null);
          rows.set(n,row);
        }
        let cell=cells.get(ref);
        if(!cell){
          cell=make("c");cell.setAttribute("r",ref);
          row.insertBefore(cell,Array.from(row.children).find(c=>c.localName!=="c"||x(c.getAttribute("r")!)>j)??null);
          cells.set(ref,cell);
        }
        const numeric=(!cell.hasAttribute("t")||cell.getAttribute("t")==="n")&&/^-?(0|[1-9]\d*)(\.\d+)?$/.test(value)&&value.replace(/\D/g,"").length<=15;
        const boolean=cell.getAttribute("t")==="b"&&/^(TRUE|FALSE)$/i.test(value);
        for(const node of Array.from(cell.children))if(["v","is"].includes(node.localName))node.remove();
        cell.removeAttribute("t");
        if(value){
          const node=make(numeric||boolean?"v":"is");
          if(numeric||boolean){
            if(boolean)cell.setAttribute("t","b");
            node.textContent=boolean?(value.toUpperCase()==="TRUE"?"1":"0"):value;
          }else{
            cell.setAttribute("t","inlineStr");
            const t=make("t");t.setAttributeNS("http://www.w3.org/XML/1998/namespace","xml:space","preserve");
            t.textContent=value;node.append(t);
          }
          cell.insertBefore(node,cell.firstChild);
        }
        width=Math.max(width,j);height=Math.max(height,n);
      }
      const dim=first(doc,"dimension");
      if(dim){
        const end=(dim.getAttribute("ref")||"A1").split(":").pop()!;
        dim.setAttribute("ref","A1:"+col(Math.max(width,x(end)))+Math.max(height,Number(end.replace(/\D/g,""))));
      }
      return encode(doc);
    }
    return {width,height,read,patch,protectedSheet};
  }
  function save(edits:Record<number,Record<string,string>>){
    const out={...files};
    for(const [idx,changes] of Object.entries(edits))if(Object.keys(changes).length)out[sheets[+idx].file]=load(+idx).patch(changes);
    const calc=first(wb,"calcPr");
    if(calc){calc.setAttribute("fullCalcOnLoad","1");out["xl/workbook.xml"]=encode(wb)}
    return Uint8Array.from(zipSync(out,{level:4})).buffer;
  }
  return {load,save,sheets};
}