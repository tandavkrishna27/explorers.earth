import type { SupportHintSubscription } from "./supportHints";

export function watchSupportChanges(
  refresh:(signal:AbortSignal)=>Promise<boolean>,
  inFlight:{current:AbortController|null},
  retryAfter:(reason:unknown)=>number,
  subscribe?:SupportHintSubscription,
) {
  let timer:ReturnType<typeof setTimeout>;
  let stopped=false;
  let failures=0;
  let waitUntil=0;
  let lastRead=0;
  let hinted=false;
  const hintDelay=()=>Math.max(0,lastRead+8_000-Date.now());
  const visible=()=>document.visibilityState==="visible"&&navigator.onLine;
  const queue=(delay:number)=>{
    clearTimeout(timer);
    if(!stopped&&visible())timer=setTimeout(run,Math.max(delay,waitUntil-Date.now()));
  };
  async function run(){
    if(stopped||!visible()||inFlight.current)return;
    const request=new AbortController();
    inFlight.current=request;
    hinted=false;
    lastRead=Date.now();
    let delay=30_000+Math.random()*5_000;
    try {
      if(await refresh(request.signal))delay=6_000;
      failures=0;
    }catch(reason){
      if(!request.signal.aborted){
        failures=Math.min(failures+1,3);
        waitUntil=Date.now()+retryAfter(reason)*1_000;
        delay*=2**failures;
      }
    }finally{
      if(inFlight.current===request)inFlight.current=null;
      queue(hinted&&!failures?hintDelay():delay);
    }
  }
  function resume(){
    if(!visible()){
      clearTimeout(timer);
      inFlight.current?.abort();
      return;
    }
    queue(Math.max(0,lastRead+6_000-Date.now()));
  }
  queue(30_000+Math.random()*5_000);
  const unsubscribe=subscribe?.(()=>{
    hinted=true;
    if(!inFlight.current&&!failures)queue(hintDelay());
  });
  document.addEventListener("visibilitychange",resume);
  window.addEventListener("online",resume);
  window.addEventListener("offline",resume);
  window.addEventListener("focus",resume);
  return ()=>{
    stopped=true;
    unsubscribe?.();
    clearTimeout(timer);
    inFlight.current?.abort();
    inFlight.current=null;
    document.removeEventListener("visibilitychange",resume);
    window.removeEventListener("online",resume);
    window.removeEventListener("offline",resume);
    window.removeEventListener("focus",resume);
  };
}
