// node scale-smoke.cjs [path/to/super-admin-v1-schema.dbml]
// In-memory, synthetic plan inspection only. Requires @dbml/core and @electric-sql/pglite.
const { readFileSync } = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { exporter } = require('@dbml/core');
const { PGlite } = require('@electric-sql/pglite');

const file = process.argv[2] || path.join(__dirname, '../super-admin-v1-schema.dbml');
const deferred = /ops\.(outreach_recipients|invites|recommendation_mentions|delivery_attempts)\b/;
const model = readFileSync(file, 'utf8')
  .replace(/^Table ops\.\w+ \{[\s\S]*?^}/gm, block => deferred.test(block.split('\n')[0]) ? '' : block)
  .split('\n').filter(line => !(/^Ref:/.test(line) && deferred.test(line))).join('\n');
assert.equal((model.match(/^Table ops\./gm) || []).length, 18, 'Check launch table selection');

const seed = `
  INSERT INTO ops.tickets (id, reference, source, type, priority, status, received_at, first_review_due_at)
  SELECT md5('ticket'||i)::uuid, md5('reference'||i)::uuid, 'dashboard', 'other',
    CASE WHEN i%5=0 THEN 'urgent' ELSE 'routine' END,
    CASE WHEN i%3=0 THEN 'new' ELSE 'in_review' END,
    ts, ts + interval '4 hours'
  FROM fixture;

  INSERT INTO ops.account_history (id, source_event_ref, actor, actor_user_ref, account_scope_ref, event_type, occurred_at, erase_after)
  SELECT md5('history'||i)::uuid, md5('source'||i)::uuid, 'user', scope, scope,
    'profile_updated', ts, ts + interval '90 days' FROM fixture;

  INSERT INTO ops.audit_events (id, environment, actor, request_id, event_type, outcome_code, account_scope_ref, occurred_at)
  SELECT md5('audit'||i)::uuid, 'sample', 'system', md5('request'||i)::uuid, 'check', 'ok',
    scope, ts FROM fixture;

  INSERT INTO ops.daily_snapshots (snapshot_day, definition_version, metric, dimension, bucket, value, coverage, captured_at)
  SELECT date '2026-01-01'+d, 1, metric, 'category', 'category_'||c, d+c, 'complete',
    (date '2026-01-02'+d)::timestamptz
  FROM generate_series(0,364) d CROSS JOIN generate_series(1,8) c
  CROSS JOIN unnest(ARRAY['lists','recommendations','tickets','holds']) metric;
`;

// Use the actual last key from the first page. Repeated timestamps exercise ID tie-breaking.
async function lookup(db, label, relation, fields, where, key, asc = false) {
  const direction = asc ? 'ASC' : 'DESC';
  const select = 'SELECT id, ' + key + '::text AS stamp, ' + fields + ' FROM ops.' + relation + ' WHERE ' + where;
  const order = ' ORDER BY ' + key + ' ' + direction + ', id ' + direction + ' LIMIT 25';
  const first = (await db.query(select + order)).rows;
  assert.equal(first.length, 25);
  const last = first.at(-1);
  const query = select + ' AND (' + key + ', id) ' + (asc ? '>' : '<') + ' ($1::timestamptz,$2::uuid)' + order;
  const params = [last.stamp, last.id];
  const next = (await db.query(query, params)).rows;
  assert.equal(next.length, 25);
  assert.equal(new Set([...first, ...next].map(r => r.id)).size, 50, 'Overlapping pages');
  const sample = (await db.query((select + order).replace('LIMIT 25','LIMIT 50'))).rows;
  assert.deepEqual([...first,...next].map(r => r.id), sample.map(r => r.id), 'Page order differs from first 50 records');
  await explain(db, label, query, params);
}

async function explain(db, label, sql, values = []) {
  const { rows } = await db.query('EXPLAIN (ANALYZE, BUFFERS, TIMING OFF, SUMMARY OFF) ' + sql, values);
  console.log('\n' + label + '\n' + rows.map(row => row['QUERY PLAN']).join('\n'));
}

async function main() {
  const db = new PGlite();
  try {
    await db.exec("SET TIME ZONE 'UTC'");
    await db.exec(exporter.export(model, 'postgres'));
    await db.exec("CREATE TEMP VIEW fixture AS SELECT i, timestamptz '2026-12-01 00:00+00' + (i/40) * interval '1 minute' AS ts, decode(md5('scope'||(i%16)), 'hex') AS scope FROM generate_series(1,12000) i");
    await db.exec(seed);
    for (const table of ['tickets','account_history','audit_events','daily_snapshots']) {
      await db.exec('ANALYZE ops.' + table);
      const count = Number((await db.query('SELECT count(*) AS n FROM ops.' + table)).rows[0].n);
      assert.ok(count >= 10000);
      console.log(table, count);
    }
    await lookup(db, 'New urgent tickets', 'tickets', 'type', "status='new' AND priority='urgent'", 'first_review_due_at', true);
    await lookup(db, 'One account', 'account_history', 'event_type', "account_scope_ref=decode(md5('scope3'),'hex')", 'occurred_at');
    await lookup(db, 'Latest audit', 'audit_events', 'event_type', "environment='sample'", 'occurred_at');
    const trend = "SELECT snapshot_day, sum(value) AS total FROM ops.daily_snapshots WHERE metric='lists' AND definition_version=1 AND dimension='category' AND coverage='complete' AND snapshot_day>=date '2026-10-03' AND snapshot_day<date '2027-01-01' GROUP BY snapshot_day ORDER BY snapshot_day ASC";
    const days = (await db.query(trend)).rows;
    assert.equal(days.length,90);
    days.forEach((row,i) => assert.equal(Number(row.total), 8 * (275+i) + 36));
    await explain(db, '90 complete days across disjoint categories', trend);
    console.log('\nSynthetic checks passed. Plans can change with data, settings and PostgreSQL version.');
  } finally {
    await db.close();
  }
}
main().catch(err => { console.error(err.message); process.exitCode = 1; });
