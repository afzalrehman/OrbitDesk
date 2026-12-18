import {spawn, type ChildProcessWithoutNullStreams} from "node:child_process";
import {createInterface} from "node:readline";
import path from "node:path";

export interface ActiveWindowInfo {appName:string;windowTitle:string}

// One helper per app. Only sample on request, and exit when the parent pipe closes.
const script = `
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WinFocus {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
}
"@
while ($null -ne [Console]::ReadLine()) {
  try {
    $h = [WinFocus]::GetForegroundWindow()
    $sb = New-Object System.Text.StringBuilder 1024
    [void][WinFocus]::GetWindowText($h, $sb, 1024)
    [uint32]$pidOut = 0
    [void][WinFocus]::GetWindowThreadProcessId($h, [ref]$pidOut)
    $proc = [Diagnostics.Process]::GetProcessById($pidOut)
    try { [Console]::WriteLine((@{appName=$proc.ProcessName;windowTitle=$sb.ToString()} | ConvertTo-Json -Compress)) }
    finally { $proc.Dispose() }
  } catch { [Console]::WriteLine("null") }
}
`;
let helper:ChildProcessWithoutNullStreams|undefined;
let pending:Promise<ActiveWindowInfo|null>|undefined;
let answer:((win:ActiveWindowInfo|null)=>void)|undefined;
export function stopDetector(){
  const child=helper;
  helper=undefined;
  child?.kill();
  answer?.(null);
}
function start(){
  const child=spawn(path.join(process.env.WINDIR!,"System32","WindowsPowerShell","v1.0","powershell.exe"),
    ["-NoProfile","-NonInteractive","-EncodedCommand",Buffer.from(script,"utf16le").toString("base64")],{windowsHide:true});
  helper=child;
  const stop=()=>{if(child===helper)stopDetector();};
  child.once("error",stop);
  child.once("exit",stop);
  child.stdin.on("error",stop);
  child.stderr.resume();
  createInterface({input:child.stdout}).on("line",line=>{
    if(child!==helper)return;
    try { answer?.(JSON.parse(line)); } catch { answer?.(null); }
  });
  return child;
}
export function getActiveWindowWindows():Promise<ActiveWindowInfo|null>{
  if(process.platform!=="win32") return Promise.resolve(null);
  if(pending)return pending;
  const child=helper??start();
  pending=new Promise<ActiveWindowInfo|null>(resolve=>{
    const timeout=setTimeout(stopDetector,6500);
    answer=win=>{
      clearTimeout(timeout);
      answer=undefined;
      pending=undefined;
      resolve(win);
    };
    child.stdin.write("sample\n");
  });
  return pending;
}
