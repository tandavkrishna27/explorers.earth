import { randomBytes } from "node:crypto";
import { createServer } from "node:http";

type BrowserInput = { redirectUri: string; authorization: URL; expiresAt: Date };

// No enrollment endpoint in either web service. Only the local, operator-
// launched browser learns this run's callback binding. One process, one return.
export function receiveCallback(
  { redirectUri, authorization, expiresAt }: BrowserInput,
  publish: (start: URL) => void,
): Promise<URL> {
  const redirect = new URL(redirectUri);
  const launch = new URL("/operator/start/" + randomBytes(32).toString("base64url"), redirect);
  const cookie = "ops_enroll_" + redirect.port + "=" + randomBytes(32).toString("base64url");
  const attrs = "; Path=" + redirect.pathname + "; HttpOnly; SameSite=Lax";

  return new Promise((resolve, reject) => {
    let stage: "start" | "callback" | "closed" = "start";
    const server = createServer({ maxHeaderSize: 16384, headersTimeout: 5000 }, (req, res) => {
      res.setHeader("Connection", "close");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
      if (req.method === "GET" && req.headers.host === redirect.host && Date.now() < expiresAt.getTime()) {
        if (stage === "start" && req.url === launch.pathname) {
          stage = "callback";
          res.setHeader("Set-Cookie", cookie + attrs + "; Max-Age=300");
          res.writeHead(303, { Location: authorization.href }).end();
          return;
        }
        if (stage === "callback" && req.url?.startsWith(redirect.pathname + "?") && !req.url.includes("#")
          && req.headers.cookie?.split(/;\s*/).includes(cookie)) {
          stage = "closed";
          clearTimeout(timeout);
          server.close();
          res.setHeader("Set-Cookie", cookie + attrs + "; Max-Age=0");
          res.end("Return to the operator terminal for the result.", () => server.closeAllConnections());
          resolve(new URL(req.url, redirect));
          return;
        }
      }
      res.writeHead(404).end();
    });
    function stop() {
      stage = "closed";
      clearTimeout(timeout);
      server.close();
      server.closeAllConnections();
      reject(new Error("Enrollment unavailable"));
    }
    const timeout = setTimeout(stop, Math.max(0, expiresAt.getTime() - Date.now()));
    server.once("error", stop);
    server.listen(Number(redirect.port), "127.0.0.1", () => {
      try { publish(launch); } catch { stop(); }
    });
  });
}
