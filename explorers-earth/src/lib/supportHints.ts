export type SupportHintSubscription = (refresh: () => void) => () => void;

export function supportHints(path: string, auth: Record<string, string>): SupportHintSubscription {
  return refresh => {
    let stopped = false;
    let close: (() => void) | undefined;
    void import("socket.io-client").then(({io}) => {
      if (stopped) return;
      const socket = io({
        path, auth, transports: ["websocket"], forceNew: true,
        reconnectionAttempts: 4, timeout: 5_000,
      });
      socket.on("connect",refresh);
      socket.on("change",refresh);
      close = () => socket.disconnect();
    }).catch(() => undefined);
    return () => {
      stopped = true;
      close?.();
    };
  };
}
