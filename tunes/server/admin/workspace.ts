import { createContentActions } from "./contentActions";
import { createDecisions } from "./decisions";
import type { Pool } from "pg";
import { createInbox } from "./inbox";
import { localAdminMedia, productionAdminMedia } from "./records/media";
import { workspaceRoutes } from "../../shared/admin/capabilities";
import type { AdminConfig } from "./config";
import { configureRecordReads,recordEndpoints } from "./lookup";
import { metricEndpoints } from "./metrics";
import type { AdminEndpoint } from "./endpoints";
import { seedPilotEndpoints } from "./seedPilot";

export function workspaceEndpoints(config:AdminConfig,command:Pool):AdminEndpoint[]{
  const has=(cap:AdminConfig["capabilities"][number])=>config.capabilities.includes(cap);
  configureRecordReads({publicOrigin:config.origin,privateInspection:has("privateInspection"),
    media:config.mediaS3?productionAdminMedia(config.mediaS3):config.mediaRoot?localAdminMedia(config.mediaRoot):undefined});
  const routes=[
    ...(has("contentUndo")?createContentActions(command,config.keys):[]),
    ...(has("decisions")?createDecisions(command,config.keys,has("moderation")).endpoints:[]),
    ...(has("profileCorrections")?createDecisions(command,config.keys,false,true).endpoints:[]),
    ...(has("seedPilot")?seedPilotEndpoints(command):[]),
    ...(has("support")&&config.supportKeys?createInbox(command,config.supportKeys).endpoints:[]),
    ...recordEndpoints.filter(e=>has("records")&&(!e.path.startsWith("/inspections")||has("privateInspection"))),
    ...metricEndpoints.filter(e=>e.path==="/operations"?has("operations"):e.path==="/today"?
      has("analytics")&&has("operations"):e.path==="/analytics/accounts/:id"?has("analytics")&&has("records"):has("analytics"))
  ];
  for(const route of routes){
    const key=route.method+" "+route.path;
    const cap=workspaceRoutes[key as keyof typeof workspaceRoutes];
    if(!cap||cap==="session"||!has(cap))throw Error("Unexpected private route");
  }
  return routes;
}
