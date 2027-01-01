import type { Pool, PoolClient } from "pg";
import type { InstagramLoginIdentity } from "../auth/instagramLoginProvider";

export interface InstagramSessionScope {
  userId: string;
  sessionId: string;
  sessionVersion: number;
}

export interface InstagramConnection {
  username: string;
  verifiedAt: string;
}

export class InstagramConnectionError extends Error {
  constructor(readonly code: "invalid_session" | "invalid_state" | "invalid_identity" | "account_in_use") {
    super(code);
    this.name = "InstagramConnectionError";
  }
}

type ConnectionRow = { username: string; verified_at: Date };

function connection(row: ConnectionRow): InstagramConnection {
  return { username: row.username, verifiedAt: row.verified_at.toISOString() };
}

export class InstagramConnectionRepository {
  constructor(private readonly db: Pick<Pool, "query" | "connect">) {}

  private async withinSession<T>(scope: InstagramSessionScope, action: (client: PoolClient) => Promise<T>): Promise<T> {
    const { userId, sessionId, sessionVersion } = scope;
    const client = await this.db.connect();
    try {
      await client.query("BEGIN");
      // Match the lifecycle lock order. This also serializes connection changes for this owner.
      const account = await client.query(`SELECT a.id FROM initial_account_bindings b
        JOIN creator_accounts a ON a.id=b.account_id
        JOIN account_memberships m ON m.account_id=b.account_id AND m.user_id=b.user_id AND m.role='owner'
        WHERE b.user_id=$1 AND a.status='active' FOR NO KEY UPDATE OF a`, [userId]);
      if (!account.rowCount) throw new InstagramConnectionError("invalid_session");

      const session = await client.query(`SELECT s.id FROM user_security_state security
        JOIN auth_session s ON s.user_id=security.user_id
        WHERE s.id=$1 AND s.user_id=$2 AND s.session_version=$3 AND security.session_version=$3
          AND s.expires_at>(clock_timestamp() AT TIME ZONE 'UTC') AND security.blocked_at IS NULL
          AND EXISTS (SELECT 1 FROM auth_account p WHERE p.user_id=s.user_id AND p.provider_id='google')
        FOR SHARE OF security,s`, [sessionId, userId, sessionVersion]);
      if (!session.rowCount) throw new InstagramConnectionError("invalid_session");

      const result = await action(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async begin(scope: InstagramSessionScope, stateDigest: Buffer): Promise<void> {
    // Bound cleanup work and release its locks before taking this owner's locks.
    await this.db.query(`DELETE FROM instagram_oauth_states WHERE session_id IN (
      SELECT session_id FROM instagram_oauth_states WHERE expires_at<=clock_timestamp()
      ORDER BY expires_at LIMIT 100 FOR UPDATE SKIP LOCKED
    )`);
    await this.withinSession(scope, async (client) => {
      await client.query(`WITH issuance AS (SELECT clock_timestamp() AS issued_at)
        INSERT INTO instagram_oauth_states(session_id,user_id,state_digest,issued_at,expires_at)
        SELECT $1,$2,$3,issued_at,issued_at+interval '5 minutes' FROM issuance
        ON CONFLICT (session_id) DO UPDATE SET state_digest=EXCLUDED.state_digest,
          issued_at=EXCLUDED.issued_at,expires_at=EXCLUDED.expires_at,consumed_at=NULL`,
      [scope.sessionId, scope.userId, stateDigest]);
    });
  }

  async consume(scope: InstagramSessionScope, stateDigest: Buffer): Promise<void> {
    await this.withinSession(scope, async (client) => {
      const used = await client.query(`WITH attempt AS (SELECT clock_timestamp() AS consumed_at)
        UPDATE instagram_oauth_states AS state SET consumed_at=attempt.consumed_at FROM attempt
        WHERE session_id=$1 AND user_id=$2 AND state_digest=$3 AND state.consumed_at IS NULL
          AND expires_at>attempt.consumed_at`, [scope.sessionId, scope.userId, stateDigest]);
      if (!used.rowCount) throw new InstagramConnectionError("invalid_state");
    });
  }

  async connectVerified(scope: InstagramSessionScope, stateDigest: Buffer, identity: InstagramLoginIdentity): Promise<InstagramConnection> {
    try {
      return await this.withinSession(scope, async (client) => {
        // Recheck after the provider call, including a disconnect or another begin during that call.
        const { rows: [completed] } = await client.query<{ expires_at: string }>(`DELETE FROM instagram_oauth_states
          WHERE session_id=$1 AND user_id=$2 AND state_digest=$3 AND consumed_at IS NOT NULL
            AND expires_at>clock_timestamp() RETURNING expires_at::text`, [scope.sessionId, scope.userId, stateDigest]);
        if (!completed) throw new InstagramConnectionError("invalid_state");

        const result = await client.query<ConnectionRow>(`INSERT INTO instagram_connections
          (user_id,provider_account_id,username,verified_at) VALUES ($1,$2,$3,clock_timestamp())
          ON CONFLICT (user_id) DO UPDATE SET provider_account_id=EXCLUDED.provider_account_id,
            username=EXCLUDED.username,verified_at=EXCLUDED.verified_at RETURNING username,verified_at`,
        [scope.userId, identity.providerAccountId, identity.username]);
        // The unique provider ID may have delayed the write until either lifetime elapsed.
        const { rows: [valid] } = await client.query<{ active_session: boolean; active_state: boolean }>(`
          SELECT EXISTS (SELECT FROM auth_session WHERE id=$1
            AND expires_at>(clock_timestamp() AT TIME ZONE 'UTC')) AS active_session,
            $2::timestamptz>clock_timestamp() AS active_state
        `, [scope.sessionId, completed.expires_at]);
        if (!valid.active_session) throw new InstagramConnectionError("invalid_session");
        if (!valid.active_state) throw new InstagramConnectionError("invalid_state");
        return connection(result.rows[0]);
      });
    } catch (error) {
      const failure = error as { code?: string; constraint?: string } | null;
      if (failure?.code === "23505" && failure.constraint === "instagram_connections_provider_account_unique") {
        throw new InstagramConnectionError("account_in_use");
      }
      throw error;
    }
  }

  async read(userId: string): Promise<InstagramConnection | null> {
    const result = await this.db.query<ConnectionRow>(`SELECT username,verified_at
      FROM instagram_connections WHERE user_id=$1`, [userId]);
    return result.rows[0] ? connection(result.rows[0]) : null;
  }

  async disconnect(scope: InstagramSessionScope): Promise<void> {
    await this.withinSession(scope, async (client) => {
      await client.query("DELETE FROM instagram_oauth_states WHERE user_id=$1", [scope.userId]);
      await client.query("DELETE FROM instagram_connections WHERE user_id=$1", [scope.userId]);
    });
  }
}
