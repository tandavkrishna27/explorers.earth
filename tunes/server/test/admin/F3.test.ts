import { describe, expect, it, vi } from "vitest";
import type { PoolClient } from "pg";
import { writeAudit, type SafeEvent } from "../../admin/audit";
import { createAdminContext } from "../../admin/context";
import { createAdminPool, withAdminTx } from "../../admin/db";

const identity = {
  grantId: "00000000-0000-4000-8000-000000000001", grantVersion: "1",
  sessionId: "00000000-0000-4000-8000-000000000002", sessionGeneration: "2",
  environment: "test", requestId: "00000000-0000-4000-8000-000000000003",
  tokenDigest: Buffer.alloc(32, 23), verifiedAt: new Date("2026-12-15T00:00:00Z"),
  now: new Date("2026-12-15T00:01:00Z"), signal: new AbortController().signal,
};
const event: SafeEvent = { eventType: "access_denied", reasonCode: "scope_required", outcomeCode: "denied" };

function harness(fail?: string, abort?: AbortController) {
  const statements: string[] = [];
  const release = vi.fn();
  const query = vi.fn(async (sql: string, _args?: unknown[]) => {
    statements.push(sql);
    if (fail && sql.includes(fail)) throw new Error("raw pg details");
    return { rows: [{ transaction_id: "51", same_transaction: sql !== "ROLLBACK", live: true, verified_at: identity.verifiedAt, idle_expires_at: new Date("2026-12-15T00:15:00Z"),
      expires_at: new Date("2026-12-15T08:00:00Z") }], rowCount: 1, command: sql };
  });
  const tx = { query, release } as unknown as PoolClient;
  const pool = { connect: vi.fn(async () => tx) };
  const ctx = createAdminContext(pool, { ...identity, signal: abort?.signal ?? identity.signal });
  return { ctx, statements, release, tx, pool, query };
}

describe("F3 private transactions", () => {
  it("binds the session before work, commits before returning and hides the pool and proof", async () => {
    const { ctx, statements, release } = harness();
    expect(JSON.stringify(ctx)).not.toMatch(/tokenDigest|pool|Buffer/);
    const response = await withAdminTx(ctx, async tx => {
      expect(statements.at(-1)).toContain("admin_session_projection");
      await writeAudit(tx, event);
      return "private";
    });
    expect(response).toBe("private");
    expect(statements[0]).toBe("BEGIN");
    expect(statements.join(" ")).toContain("statement_timeout");
    expect(statements.join(" ")).toContain("lock_timeout");
    expect(statements.join(" ")).toContain("idle_in_transaction_session_timeout");
    expect(statements.join(" ")).toContain("append_admin_audit");
    expect(statements.at(-1)).toBe("COMMIT");
    expect(release).toHaveBeenCalledOnce();
  });

  it.each(["admin_session_projection", "append_admin_audit", "COMMIT"])("withholds results when %s fails", async fail => {
    const { ctx, statements, release } = harness(fail);
    const work = vi.fn(async (tx: PoolClient) => { await writeAudit(tx, event); return "private"; });
    await expect(withAdminTx(ctx, work)).rejects.toMatchObject({ status: 503, message: "Admin database unavailable" });
    if (fail === "admin_session_projection") expect(work).not.toHaveBeenCalled();
    if (fail !== "COMMIT") expect(statements).not.toContain("COMMIT");
    expect(statements.at(-1)).toBe("ROLLBACK");
    expect(release).toHaveBeenCalledOnce();
  });

  it("flushes the requested audit after a reader rolls back to a savepoint", async () => {
    const { ctx, statements } = harness();
    await expect(withAdminTx(ctx, async tx => {
      await tx.query("SAVEPOINT detail");
      await writeAudit(tx, { eventType: "workspace_opened", reasonCode: "workspace_entry", outcomeCode: "allowed" });
      await tx.query("ROLLBACK TO SAVEPOINT detail");
      return "private";
    })).resolves.toBe("private");
    const append = statements.findIndex(sql => sql.includes("append_admin_audit"));
    expect(append).toBeGreaterThan(statements.indexOf("ROLLBACK TO SAVEPOINT detail"));
    expect(append).toBeLessThan(statements.indexOf("COMMIT"));
  });

  it("closes a retained callback query before flushing, even on pooled client reuse", async () => {
    const { ctx, query } = harness();
    let lateRollback!: () => unknown;
    const run = query.getMockImplementation()!;
    let checked = false;
    query.mockImplementation(async sql => {
      if (sql.includes("append_admin_audit")) {
        expect(lateRollback).toThrow(/transaction closed/i);
        checked = true;
      }
      return run(sql);
    });
    await withAdminTx(ctx, async tx => {
      const saved = tx.query;
      lateRollback = () => saved("ROLLBACK TO SAVEPOINT detail");
      await writeAudit(tx, event);
    });
    expect(checked).toBe(true);
    await withAdminTx(ctx, async () => expect(lateRollback).toThrow(/transaction closed/i));
  });

  it("captures a denial synchronously on an early return even when the caller omits await", async () => {
    const { ctx, query } = harness();
    await expect(withAdminTx(ctx, async tx => {
      const denied = { ...event };
      void writeAudit(tx, denied);
      denied.reasonCode = "verification_required";
      return { status: 403 };
    })).resolves.toEqual({ status: 403 });
    const writes = query.mock.calls.filter(([sql]) => sql.includes("append_admin_audit"));
    expect(writes).toHaveLength(1);
    expect(writes[0][1]?.slice(7, 10)).toEqual(["access_denied", "scope_required", "denied"]);
  });

  it("rejects a caught invalid event or a full transaction queue", async () => {
    for (const invalid of [true, false]) {
      const { ctx, statements } = harness();
      await expect(withAdminTx(ctx, async tx => {
        if (invalid) await writeAudit(tx, { ...event, raw: "untrusted" } as SafeEvent).catch(() => {});
        else for (let n = 0; n < 33; n++) await writeAudit(tx, event).catch(() => {});
        return "private";
      })).rejects.toMatchObject({ status: 503 });
      expect(statements).not.toContain("COMMIT");
      expect(statements.join(" ")).not.toContain("append_admin_audit");
    }
  });

  it("refuses to commit even if the caller catches an audit failure", async () => {
    const { ctx, statements } = harness("append_admin_audit");
    await expect(withAdminTx(ctx, async tx => {
      await writeAudit(tx, event).catch(() => undefined);
      return "private";
    })).rejects.toMatchObject({ status: 503 });
    expect(statements.at(-1)).toBe("ROLLBACK");
    expect(statements).not.toContain("COMMIT");
  });

  it("rejects a changed transaction before COMMIT", async () => {
    const { ctx, query, statements } = harness();
    await expect(withAdminTx(ctx, async () => {
      const check = query.getMockImplementation()!;
      query.mockImplementationOnce(async sql => ({ ...await check("ROLLBACK"), command: sql }));
      return "private";
    })).rejects.toMatchObject({ status: 503 });
    expect(statements).not.toContain("COMMIT");
  });

  it("will not release data when PostgreSQL answers COMMIT with ROLLBACK", async () => {
    const { ctx, query } = harness();
    await expect(withAdminTx(ctx, async () => {
      const check = query.getMockImplementation()!;
      query.mockImplementationOnce(check).mockResolvedValueOnce({ command: "ROLLBACK", rows: [], rowCount: 0 });
      return "private";
    })).rejects.toMatchObject({ status: 503 });
  });

  it("rejects proof, raw contact, free text, forged outcomes and out-of-transaction events", async () => {
    const { ctx, statements, tx } = harness();
    for (const bad of [
      { tokenDigest: identity.tokenDigest }, { targetRef: "founder@example.invalid" },
      { reasonCode: "a private message" }, { eventType: "decision_applied" }, { outcomeCode: "allowed" },
    ]) {
      await expect(withAdminTx(ctx, db => writeAudit(db, { ...event, ...bad } as SafeEvent))).rejects.toThrow();
    }
    await expect(writeAudit(tx, event)).rejects.toThrow();
    expect(statements.join(" ")).not.toContain("append_admin_audit");
    expect(statements).not.toContain("COMMIT");
  });

  it("rejects a fabricated context, malformed scope and pre-aborted request before connecting", async () => {
    const abort = new AbortController();
    const { ctx, pool } = harness(undefined, abort);
    await expect(withAdminTx({ ...ctx }, async () => "private")).rejects.toThrow();
    for (const bad of [{ requestId: "not a UUID" }, { grantVersion: "0" }, { tokenDigest: Buffer.alloc(1) },
      { sessionGeneration: "-1" }, { verifiedAt: new Date("2030-01-01T00:00:00Z") }]) {
      expect(() => createAdminContext(pool, { ...identity, ...bad })).toThrow();
    }
    abort.abort();
    await expect(withAdminTx(ctx, async () => "private")).rejects.toThrow();
    expect(pool.connect).not.toHaveBeenCalled();
  });

  it("discards a busy client on cancellation without releasing the response", async () => {
    const abort = new AbortController();
    const { ctx, statements, release } = harness(undefined, abort);
    await expect(withAdminTx(ctx, async () => { abort.abort(); return "private"; })).rejects.toThrow();
    expect(statements).not.toContain("COMMIT");
    expect(release).toHaveBeenCalledWith(true);
  });

  it("uses independent small pools and refuses owner or runtime connection strings", async () => {
    const url = "postgresql://ops_reader_login@127.0.0.1/fixture";
    const reads = createAdminPool(url, "interactive");
    const metrics = createAdminPool(url, "aggregate");
    try {
      expect(reads).toMatchObject({ options: { max: 4, connectionTimeoutMillis: 1_500 } });
      expect(metrics).toMatchObject({ options: { max: 1, connectionTimeoutMillis: 1_500 } });
      expect(() => createAdminPool(url.replace("ops_reader_login", "music_migrator"), "interactive")).toThrow();
      expect(() => createAdminPool(url + "?user=music_runtime", "interactive")).toThrow();
    } finally {
      await Promise.all([reads.end(), metrics.end()]);
    }
  });
});
