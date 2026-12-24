import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createSeedAccess, type SeedAccess } from "./seedAccess";
import { seedServer, type SeedExecutor } from "./seeding";

export const seedMcpMaxRequestBytes = 2 * 1024 * 1024;

export async function connectSeedClient(access:SeedAccess,token:string,execute:SeedExecutor) {
  if (process.env.NODE_ENV !== "test") throw Error("denied");
  const server = seedServer(await access(token),execute);
  const [local,remote] = InMemoryTransport.createLinkedPair();
  await server.connect(remote);
  const client = new Client({name:"seed-test",version:"1.0.0"});
  await client.connect(local);
  return client;
}

// Test-only TLS harness. The hosted route has its own configuration and access adapter.
export function seedHttpsHandler(access:SeedAccess,execute:SeedExecutor,gate:{enabled:boolean;url:string}) {
  return async (request:Request):Promise<Response> => {
    if (process.env.NODE_ENV !== "test" || gate.enabled !== true || request.url !== gate.url ||
      new URL(request.url).protocol !== "https:") return new Response(null,{status:404});
    return handleSeedPost(request, access, execute);
  };
}

type AccessOptions = Parameters<typeof createSeedAccess>[0];
type HostedSeedConfig = { enabled: false } | {
  enabled: true;
  url: string;
  access: AccessOptions & { reserve: NonNullable<AccessOptions["reserve"]> };
  execute: SeedExecutor;
};

// The mount must validate its raw request target and construct the Fetch URL
// from a trusted HTTPS listener or proxy. The access adapter must recheck
// pause and grant state in its durable reservation, and the executor must
// enforce those controls in the transaction that applies a write.
export function hostedSeedHttpsHandler(config: HostedSeedConfig) {
  const hidden = () => new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
  if (config.enabled !== true || typeof config.access?.lookup !== "function" ||
      typeof config.access.reserve !== "function" || typeof config.access.audit !== "function" ||
      typeof config.execute !== "function" || !URL.canParse(config.url)) {
    return async (_request: Request) => hidden();
  }
  const endpoint = new URL(config.url);
  if (endpoint.protocol !== "https:" || config.url !== endpoint.origin + endpoint.pathname) {
    return async (_request: Request) => hidden();
  }

  let access: SeedAccess;
  try {
    access = createSeedAccess(config.access);
  } catch {
    return async (_request: Request) => hidden();
  }
  const { execute } = config;
  return async (request: Request): Promise<Response> => {
    if (request.url !== endpoint.href) return hidden();
    const response = await handleSeedPost(request, access, execute);
    response.headers.set("cache-control", "no-store");
    return response;
  };
}

async function handleSeedPost(request: Request, access: SeedAccess, execute: SeedExecutor): Promise<Response> {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  if (request.headers.has("origin") || request.headers.has("cookie")) return new Response(null, { status: 403 });

  const token = /^Bearer ([a-z0-9._~-]+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  const session = await access(token ?? "").catch(() => null);
  if (!session) return new Response(null, { status: 401, headers: { "WWW-Authenticate": "Bearer" } });

  const server = seedServer(session, execute);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
    maxRequestBodySize: seedMcpMaxRequestBytes,
  });
  try {
    await server.connect(transport);
    return await transport.handleRequest(request);
  } catch {
    return new Response(null, { status: 503 });
  } finally {
    await server.close();
  }
}
