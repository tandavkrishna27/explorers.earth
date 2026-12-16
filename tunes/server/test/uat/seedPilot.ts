import {createServer} from "node:https";
import type {AddressInfo} from "node:net";
import {once} from "node:events";
import {resolve} from "node:path";
import {Client} from "@modelcontextprotocol/sdk/client/index.js";
import {StdioClientTransport} from "@modelcontextprotocol/sdk/client/stdio.js";
import {seedHttpsHandler} from "../../mcp/seedTransport";
import type {SeedAccess} from "../../mcp/seedAccess";
import type {SeedExecutor} from "../../mcp/seeding";
import {certificate} from "./pilotCertificate";

// Only this parent process holds a database adapter. The separate stdio
// process receives a short-lived grant and the public test certificate.
export async function startSeedPilot(access:SeedAccess,execute:SeedExecutor){
  if(process.env.NODE_ENV!=="test")throw Error("Test only");
  const {pem}=certificate();
  const cert=pem.match(/-----BEGIN CERTIFICATE-----[^]*?-----END CERTIFICATE-----/)?.[0];
  if(!cert)throw Error("No test certificate");
  const clients=new Set<Client>();
  const max=2*1024*1024;
  const server=createServer({key:pem,cert,requestTimeout:15000,headersTimeout:10000},async(req,res)=>{
    const fail=(status:number)=>{res.writeHead(status,{connection:"close"});res.end();};
    try{
      const host="127.0.0.1:"+(server.address() as AddressInfo).port;
      if(req.headers.host!==host||req.url!=="/mcp")return fail(404);
      if(req.method!=="POST")return fail(405);
      if(req.headers.cookie!==undefined||req.headers.origin!==undefined)return fail(403);
      if(Number(req.headers["content-length"])>max)return fail(413);
      const chunks:Buffer[]=[];
      let size=0;
      for await(const chunk of req){
        size+=chunk.length;
        if(size>max)return fail(413);
        chunks.push(chunk);
      }
      const headers=new Headers();
      for(const name of ["authorization","accept","content-type","mcp-protocol-version"]){
        const value=req.headers[name];
        if(typeof value==="string")headers.set(name,value);
      }
      const url="https://"+host+"/mcp";
      const response=await seedHttpsHandler(access,execute,{enabled:true,url})(
        new Request(url,{method:"POST",headers,body:new Uint8Array(Buffer.concat(chunks))}));
      const body=Buffer.from(await response.arrayBuffer());
      res.writeHead(response.status,{...Object.fromEntries(response.headers),"cache-control":"no-store"});
      res.end(body);
    }catch{if(!res.headersSent)fail(503);else res.destroy();}
  });
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const url="https://127.0.0.1:"+(server.address() as AddressInfo).port+"/mcp";
  return {
    async connect(token:string){
      const client=new Client({name:"test-agent",version:"1.0.0"});
      const transport=new StdioClientTransport({
        command:process.execPath,args:["--import","tsx",resolve("scripts/seed-mcp-stdio.ts")],
        env:{NODE_ENV:"test",SEED_TEST_URL:url,SEED_TEST_TOKEN:token,SEED_TEST_CA:Buffer.from(cert).toString("base64")},
        stderr:"ignore",
      });
      try{
        await client.connect(transport,{timeout:10000});
        clients.add(client);
        return client;
      }catch{
        await transport.close();
        throw Error("Seed test bridge unavailable");
      }
    },
    async close(){
      await Promise.allSettled([...clients].map(client=>client.close()));
      const closed=once(server,"close");
      server.close();
      server.closeAllConnections();
      await closed;
    },
  };
}
