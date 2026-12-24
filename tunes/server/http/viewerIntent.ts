import {createHmac,timingSafeEqual} from "node:crypto";
import type {CommandActor} from "../application/phase1/command";

export function viewerIntent(secret:string,actor:CommandActor){
  // Preserve the existing preflight format. The header binds a session, while
  // each command still authorizes its own operation.
  return createHmac("sha256",secret)
    .update(JSON.stringify(["publisher.create",actor.userId,actor.sessionId,actor.sessionVersion]))
    .digest("base64url");
}

export function matchesViewerIntent(secret:string,actor:CommandActor,header:string|undefined){
  return !!header&&/^[a-zA-Z0-9_-]{43}$/.test(header)&&
    timingSafeEqual(Buffer.from(header),Buffer.from(viewerIntent(secret,actor)));
}
