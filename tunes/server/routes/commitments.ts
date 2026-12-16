import type {Express} from "express";
import {rateLimit} from "express-rate-limit";
import type {Pool} from "pg";
import {z} from "zod";
import {commitmentApply,commitmentPreview} from "../../shared/phase1/commitments";
import {changeCommitments,previewChange} from "../application/phase1/commitments";
import type {LogisticsKeys} from "../application/phase1/runs";
import type {ExplorersAuth,ExplorersAuthConfig} from "../auth/betterAuth";
import {phase1Command} from "../http/phase1Command";

export function setupCommitments(app:Express,pool:Pool,auth:ExplorersAuth,config:ExplorersAuthConfig,
  enabled:boolean,keys?:LogisticsKeys){
  const params=z.strictObject({id:z.uuid().toLowerCase()});
  const options={pool,auth,config,params,enabled:enabled&&!!keys};
  const limit=rateLimit({windowMs:60000,limit:60,standardHeaders:"draft-7",legacyHeaders:false});
  app.post("/api/explorers/v1/targets/:id/change-preview",limit,phase1Command({
    ...options,body:commitmentPreview,
    execute:({actor,params,body})=>previewChange(pool,actor,params.id,body.change,config.secret,keys!)
  }));
  app.post("/api/explorers/v1/targets/:id/change",limit,phase1Command({
    ...options,body:commitmentApply,
    execute:({actor,params,body,requestId})=>changeCommitments(pool,actor,params.id,body.change,body.token,requestId,config.secret,keys!)
  }));
}
