export const restrictedRoute = (path:string) => /^\/recommendations\/(?:invite|access)(?:\/|$)/i.test(path);
let fragment: {path:string;secret:string} | undefined;

// Run before the router, analytics or the runtime config request.
export function captureFragment(){
  if (!restrictedRoute(location.pathname)) return;
  fragment = {path:location.pathname,secret:location.hash.slice(1)};
  if (location.hash) history.replaceState(history.state,"",location.pathname+location.search);
}
export function consumeFragment(path:string){
  const secret = fragment?.path === path ? fragment.secret : "";
  fragment = undefined;
  return secret;
}

export async function request(path:string,body?:unknown,proof?:string,method="POST",requestKey?:string,options?:{viewerIntent?:string}){
  const response = await fetch("/api/explorers/v1/"+path,{
    method:body===undefined?"GET":method, cache:"no-store", credentials:"include",referrerPolicy:body===undefined?"no-referrer":"same-origin",
    signal:AbortSignal.timeout(15000),
    headers:{...(proof && {"X-View-Proof":proof}),...(options?.viewerIntent&&{"X-Viewer-Intent":options.viewerIntent}),...(body!==undefined && {
      "Content-Type":"application/json","Idempotency-Key":requestKey??crypto.randomUUID(),
    })},
    body:JSON.stringify(body),
  });
  if(!response.ok) throw Object.assign(Error("Unavailable"), {status:response.status});
  return response.status===204 ? {} : response.json();
}
