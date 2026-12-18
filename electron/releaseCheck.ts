import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { rm } from "node:fs/promises";
import { pipeline } from "node:stream/promises";

export const repository = "afzalrehman/OrbitDesk";
const filename = "OrbitDesk-Setup-x64.exe";
export type Release = { version: string; url: string; size: number; hash: string };
export type UpdateState = {
  current: string;
  installed: boolean;
  phase: "idle" | "checking" | "current" | "available" | "downloading" | "backup" | "installing" | "error";
  version?: string;
  percent?: number;
  error?: string;
};

function parts(value: string) {
  if (!/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(value)) throw Error("Invalid release version.");
  return value.split(".").map(Number);
}

export function parseRelease(data: any, current: string): Release | null {
  if (data?.draft || data?.prerelease) return null;
  if (typeof data?.tag_name !== "string") throw Error("Missing release version.");
  const version = data.tag_name.replace(/^v/, "");
  const here = parts(current);
  const delta = parts(version).map((n,i)=>n-here[i]).find(n=>n!==0);
  if (!delta || delta<0) return null;
  const asset = data.assets?.find((a:any)=>a.name===filename);
  const url = "https://github.com/"+repository+"/releases/download/"+data.tag_name+"/"+filename;
  if (!asset || asset.state!=="uploaded" || asset.browser_download_url!==url ||
      !Number.isSafeInteger(asset.size) || asset.size<=0 || asset.size>512*1024*1024 ||
      !/^sha256:[a-f0-9]{64}$/.test(asset.digest)) {
    throw Error("The release has no verifiable Windows installer. Try again later.");
  }
  return {version, url, size:asset.size, hash:asset.digest.slice(7)};
}

export async function latestRelease(current:string, request=fetch) {
  const response = await request("https://api.github.com/repos/"+repository+"/releases/latest", {
    signal:AbortSignal.timeout(20000), redirect:"error",
    headers:{"User-Agent":"OrbitDesk/"+current, Accept:"application/vnd.github+json","Cache-Control":"no-cache"}
  });
  if (!response.ok) throw Error("Cannot check GitHub releases right now. Try again later.");
  return parseRelease(await response.json(), current);
}

export async function verifyInstaller(file:string,release:Release){
  const hash=createHash("sha256");
  let size=0;
  for await(const chunk of createReadStream(file)){
    size+=chunk.length;
    hash.update(chunk);
  }
  if(size!==release.size || hash.digest("hex")!==release.hash)throw Error("Installer changed on disk.");
}

export async function download(release:Release, file:string, progress:(percent:number)=>void, request=fetch) {
  const signal=AbortSignal.timeout(15*60*1000);
  let response=await request(release.url,{signal, redirect:"manual"});
  if ([301,302,303,307,308].includes(response.status)) {
    const target=new URL(response.headers.get("location") || "");
    if (target.origin!=="https://release-assets.githubusercontent.com" || target.username || target.password) {
      throw Error("Unexpected update download site.");
    }
    await response.body?.cancel();
    response=await request(target,{signal,redirect:"error"});
  }
  const body=response.body;
  if(response.status!==200 || !body) throw Error("Installer download failed.");
  let bytes=0, last=-1;
  const hash=createHash("sha256");
  const reader=body.getReader();
  async function* chunks(){
    try {
      for (;;) {
        const {done,value}=await reader.read();
        if(done) break;
        bytes+=value.byteLength;
        if(bytes>release.size) throw Error("Installer size mismatch.");
        hash.update(value);
        const percent=Math.floor(bytes*100/release.size);
        if(percent!==last) progress(last=percent);
        yield value;
      }
    } finally { await reader.cancel().catch(()=>{}); }
  }
  await pipeline(chunks(),createWriteStream(file,{flags:"wx",mode:0o600}));
  if(bytes!==release.size || hash.digest("hex")!==release.hash) {
    await rm(file,{force:true});
    throw Error("Installer verification failed. Nothing was installed.");
  }
}
