import type { Express, Request } from "express";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { TLSSocket } from "node:tls";
import { hostedSeedHttpsHandler, seedMcpMaxRequestBytes, type HostedSeedExecution } from "../mcp/seedTransport";

export const hostedSeedMcpPath = "/api/explorers/v1/seed/mcp";

type HostedSeedConfig = Extract<Parameters<typeof hostedSeedHttpsHandler>[0], { enabled: true }>;
export type HostedSeedMcpOptions = { enabled: false } | (Pick<HostedSeedConfig, "enabled" | "access"> & HostedSeedExecution & {
  origin: string;
  isTrustedProxy?: (peer: string) => boolean;
});

const requestHeaders = ["accept", "authorization", "content-length", "content-type", "mcp-protocol-version", "mcp-session-id"];
const responseHeaders = ["allow", "content-type", "www-authenticate"];

function isHttps(request: Request, trust?: (peer: string) => boolean): boolean {
  if (request.socket instanceof TLSSocket && request.socket.encrypted) return true;
  const peer = request.socket.remoteAddress;
  const protocol = request.headersDistinct["x-forwarded-proto"];
  return !!(peer && trust?.(peer) && protocol?.length === 1 && protocol[0] === "https");
}

// Register on the top-level app before any middleware that consumes the request body.
export function setupHostedSeedMcpRoute(app: Express, options?: HostedSeedMcpOptions): void {
  const enabled = options?.enabled === true ? options : undefined;
  const origin = enabled && URL.parse(enabled.origin);
  const config = enabled && origin?.protocol === "https:" && origin.origin === enabled.origin ? enabled : undefined;
  const endpoint = config && `${config.origin}${hostedSeedMcpPath}`;
  const handle = config && endpoint && hostedSeedHttpsHandler({ ...config, url: endpoint });

  app.all(hostedSeedMcpPath, async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    const finish = (status: number) => {
      if (!request.readableEnded) response.setHeader("Connection", "close");
      response.status(status).end();
    };
    const authority = request.headersDistinct.host;
    if (!config || !endpoint || !handle || request.originalUrl !== hostedSeedMcpPath || request.url !== hostedSeedMcpPath
      || authority?.length !== 1 || authority[0] !== origin?.host || !isHttps(request, config.isTrustedProxy)) {
      finish(404);
      return;
    }
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      finish(405);
      return;
    }
    if (request.headersDistinct.origin || request.headersDistinct.cookie) {
      finish(403);
      return;
    }
    const encoding = request.headersDistinct["content-encoding"];
    if (encoding && (encoding.length !== 1 || encoding[0].toLowerCase() !== "identity")) {
      finish(415);
      return;
    }
    if (Number(request.headers["content-length"]) > seedMcpMaxRequestBytes) {
      finish(413);
      return;
    }

    const abort = new AbortController();
    const close = () => abort.abort();
    response.once("close", close);
    try {
      const headers = new Headers();
      for (const name of requestHeaders) {
        for (const value of request.headersDistinct[name] ?? []) headers.append(name, value);
      }
      // Backpressure is measured in bytes. The SDK reads and enforces the same bound for chunked requests.
      const body = Readable.toWeb(request, {
        strategy: { highWaterMark: 1, size: chunk => chunk.byteLength },
      }) as ReadableStream<Uint8Array>;
      const init = { method: "POST", headers, body, signal: abort.signal, duplex: "half" } as const;
      const result = await handle(new globalThis.Request(endpoint, init));
      if (response.destroyed) return;
      if (!request.readableEnded) response.setHeader("Connection", "close");
      response.status(result.status);
      for (const name of responseHeaders) {
        const value = result.headers.get(name);
        if (value !== null) response.setHeader(name, value);
      }
      if (result.body) await pipeline(Readable.fromWeb(result.body as Parameters<typeof Readable.fromWeb>[0]), response);
      else response.end();
    } catch {
      if (response.destroyed) return;
      if (response.headersSent) response.destroy();
      else finish(503);
    } finally {
      response.off("close", close);
    }
  });
}
