import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { SeedAccess } from "./seedAccess";
import { seedServer, type SeedExecutor } from "./seeding";

export async function connectSeedClient(access:SeedAccess,token:string,execute:SeedExecutor) {
  if (process.env.NODE_ENV !== "test") throw Error("denied");
  const server = seedServer(await access(token),execute);
  const [local,remote] = InMemoryTransport.createLinkedPair();
  await server.connect(remote);
  const client = new Client({name:"seed-test",version:"1.0.0"});
  await client.connect(local);
  return client;
}

// Standalone Fetch handler. Only mount on a dedicated TLS listener with a
// trusted request URL. No forwarded headers, browser sessions or admin routes.
export function seedHttpsHandler(access:SeedAccess,execute:SeedExecutor,gate:{enabled:boolean;url:string}) {
  return async (request:Request):Promise<Response> => {
    if (process.env.NODE_ENV !== "test" || gate.enabled !== true || request.url !== gate.url ||
      new URL(request.url).protocol !== "https:") return new Response(null,{status:404});
    if (request.method !== "POST") return new Response(null,{status:405,headers:{Allow:"POST"}});
    if (request.headers.has("origin") || request.headers.has("cookie")) return new Response(null,{status:403});
    const token = /^Bearer ([a-z0-9._~-]+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
    const session = await access(token ?? "").catch(()=>null);
    if (!session) return new Response(null,{status:401,headers:{"WWW-Authenticate":"Bearer"}});
    const server = seedServer(session,execute);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator:undefined,enableJsonResponse:true,maxRequestBodySize:2*1024*1024,
    });
    try {
      await server.connect(transport);
      return await transport.handleRequest(request);
    } catch {
      return new Response(null,{status:503});
    } finally {
      await server.close();
    }
  };
}
