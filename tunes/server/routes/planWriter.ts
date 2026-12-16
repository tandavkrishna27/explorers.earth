import type {Express} from "express";
import {rateLimit} from "express-rate-limit";
import type {Pool} from "pg";
import {z} from "zod";
import {createPlan,updatePlan} from "../../shared/phase1/planWriter";
import {createGuidePlan,updateGuidePlan} from "../application/phase1/planWriter";
import type {ExplorersAuth,ExplorersAuthConfig} from "../auth/betterAuth";
import {phase1Command} from "../http/phase1Command";

export function setupPlanWriter(app:Express,pool:Pool,auth:ExplorersAuth,config:ExplorersAuthConfig,enabled:boolean,allowStandaloneExpenses=false){
  const limit=rateLimit({windowMs:60000,limit:30,standardHeaders:"draft-7",legacyHeaders:false});
  const options={pool,auth,config,enabled};
  app.post("/api/explorers/v1/guides",limit,phase1Command({
    ...options,params:z.strictObject({}),body:createPlan,
    execute:({actor,body,requestId})=>createGuidePlan(pool,actor,body,requestId,undefined,allowStandaloneExpenses)
  }));
  app.patch("/api/explorers/v1/collections/:id/guide/plan",limit,phase1Command({
    ...options,params:z.strictObject({id:z.uuid().toLowerCase()}),body:updatePlan,
    execute:({actor,body,params,requestId})=>updateGuidePlan(pool,actor,params.id,body,requestId,allowStandaloneExpenses)
  }));
}
