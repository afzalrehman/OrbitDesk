// Self-contained so the browser upload form and receiver use the same time and unit calculations.
export function transferMeter(start:number){
  let from=start,since=Date.now(),speed=0;
  return (bytes:number,size:number)=>{
    const now=Date.now(),seconds=(now-since)/1000;
    if(bytes>from&&(seconds>=0.35||bytes===size)){
      const sample=(bytes-from)/Math.max(0.001,seconds);
      speed=speed?speed*0.65+sample*0.35:sample;
      from=bytes;since=now;
    }
    const left=speed?Math.ceil((size-bytes)/speed):null;
    const speedLabel=speed>=1048576?(speed/1048576).toFixed(2)+" MB/s":
      speed>=1024?(speed/1024).toFixed(1)+" KB/s":Math.round(speed)+" B/s";
    const eta=left===null?"Estimating…":left===0?"0s":left<60?left+"s":
      left<3600?Math.floor(left/60)+"m "+left%60+"s":Math.floor(left/3600)+"h "+Math.floor(left%3600/60)+"m";
    return {speed,secondsLeft:left,label:speed?speedLabel+" · "+eta+" left":"Calculating speed…"};
  };
}