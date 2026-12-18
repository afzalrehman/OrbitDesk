import fs from "node:fs";
import path from "node:path";

// Match only the rolling, first and timestamped filenames used by daily-backup.cjs.
export const scheduledName = /^(?:OrbitDesk|Daily-Maintain-Routine)-\d{4}-\d{2}-\d{2}(?:-daily)?(?:-first|-\d{12,16}(?:\.\d+)?-[a-f0-9]{8})?\.dmrbackup$/;
export function validateKeep(value:unknown):number|null {
  if(value===undefined||value===null)return null;
  if(typeof value!=="number"||!Number.isSafeInteger(value)||value<1||value>9999)
    throw Error("Choose a whole number from 1 to 9,999 or turn the limit off.");
  return value;
}
export function candidates(folder:string){
  return fs.readdirSync(folder,{withFileTypes:true})
    .filter(item=>item.isFile()&&scheduledName.test(item.name))
    .map(item=>{
      const file=path.join(folder,item.name);
      const stat=fs.lstatSync(file);
      return {file,stat};
    }).filter(item=>item.stat.isFile()&&item.stat.size>0)
    .sort((a,b)=>b.stat.mtimeMs-a.stat.mtimeMs||b.stat.birthtimeMs-a.stat.birthtimeMs||b.file.localeCompare(a.file));
}