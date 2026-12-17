import type { IncomingMessage } from "node:http";
import type { Server as HttpsServer } from "node:https";
import { Server } from "socket.io";

export const requesterSupportSocketPath = "/api/explorers/v1/support/realtime";
export const founderSupportSocketPath = "/api/explorers/v1/admin/support-realtime";

type Probe = (previous: string | undefined) => Promise<string | null>;
type Admission = (request: IncomingMessage, auth: Record<string, unknown>) => Probe | null;

// The loopback pilot observes committed positions. HTTPS remains the only
// writer and the only interface that returns message data or usable cursors.
export function attachSupportGateway(server: HttpsServer, options: {
  path: typeof requesterSupportSocketPath | typeof founderSupportSocketPath;
  origin: string;
  admit: Admission;
  checkRequest?: (request: IncomingMessage) => boolean;
  intervalMs?: number;
}) {
  const host = server.address();
  const origin = new URL(options.origin);
  if (process.env.NODE_ENV !== "test" || !host || typeof host === "string" ||
      host.address !== "127.0.0.1" || origin.origin !== options.origin ||
      origin.origin !== "https://127.0.0.1:" + host.port) {
    throw new Error("Support realtime requires the HTTPS loopback pilot");
  }
  const capacity = 16;
  const io = new Server(server, {
    path: options.path,
    transports: ["websocket"],
    serveClient: false,
    destroyUpgrade: false,
    maxHttpBufferSize: 2048,
    connectTimeout: 5_000,
    allowRequest(request, done) {
      const permitted = request.headers.origin === options.origin && request.headers.host === origin.host &&
        (!request.headers["sec-fetch-site"] || request.headers["sec-fetch-site"] === "same-origin") &&
        !request.headers.authorization && !request.headers["x-user-id"] && !request.headers["x-account-id"] &&
        (options.checkRequest?.(request) ?? true);
      done(null, permitted && io.engine.clientsCount < capacity);
    },
  });

  type Subscription = { probe: Probe; position: string };
  const subscriptions = new Map<string, Subscription>();
  let checking = false;
  let closed = false;

  io.use(async (socket, next) => {
    const deny = () => next(new Error("Support subscription unavailable"));
    try {
      const probe = options.admit(socket.request, socket.handshake.auth);
      if (!probe) return deny();
      const position = await probe(undefined);
      if (position === null || closed || socket.conn.readyState !== "open") return deny();
      socket.data.subscription = { probe, position } satisfies Subscription;
      next();
    } catch {
      deny();
    }
  });
  io.on("connection", socket => {
    subscriptions.set(socket.id, socket.data.subscription);
    socket.once("disconnect", () => subscriptions.delete(socket.id));
  });

  const timer = setInterval(async () => {
    if (checking || closed) return;
    checking = true;
    try {
      for (const [socketId, subscription] of subscriptions) {
        const socket = io.sockets.sockets.get(socketId);
        if (!socket) continue;
        const position = await subscription.probe(subscription.position).catch(() => null);
        if (closed || !socket.connected) continue;
        if (position === null) socket.disconnect(true);
        else if (position !== subscription.position) {
          subscription.position = position;
          socket.emit("change");
        }
      }
    } finally {
      checking = false;
    }
  }, options.intervalMs ?? 3_000);
  timer.unref();

  return {
    disconnectTransports() {
      for (const socket of io.sockets.sockets.values()) socket.conn.close();
    },
    close() {
      if(closed)return;
      closed = true;
      clearInterval(timer);
      io.disconnectSockets(true);
      io.engine.close();
    },
  };
}
