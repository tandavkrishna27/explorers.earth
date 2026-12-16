import type { AdminContext } from "./context";

export interface AdminEndpoint {
  method: "GET" | "POST";
  path: string;
  workload?: "aggregate";
  // Synchronous, after the last awaited session validation, before releasing any bytes.
  beforeSend?: (ctx: AdminContext, input: unknown) => void;
  handler: (ctx: AdminContext, input: unknown, params: Record<string,string>) => Promise<unknown>;
}

export class AdminError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
  }
}
export class AdminImage {
  constructor(readonly data:Buffer,readonly type:"image/png"|"image/jpeg"|"image/webp"|"image/avif") {}
}
