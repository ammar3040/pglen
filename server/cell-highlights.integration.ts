// Run only against a disposable cluster: node --import tsx server/cell-highlights.integration.ts
import assert from 'node:assert/strict';
import fs from 'node:fs';
import pg from 'pg';
process.env.LOCAL_DATABASE_URL = 'postgres://postgres@127.0.0.1:55439/postgres';
process.env.JD_INSPECTOR_DATA_DIR = '.test-postgres/inspector-config';
const { getTableRows, listSchemasAndTables } = await import('./introspect.js');
const c = new pg.Client({ connectionString: process.env.LOCAL_DATABASE_URL });
await c.connect();
let checks = 0;
const check = (value: unknown, expected: unknown) => { assert.deepEqual(value, expected); checks++; };
const rows = (tableName: string) => getTableRows({ envId: 'local', schemaName: 'highlight_test', tableName,
  windowMinutes: 60, tab: 'all', page: 1, pageSize: 50 });
try {
  await c.query("DELETE FROM jd_inspector.change_events WHERE schema_name = 'highlight_test'");
  await c.query('CREATE SCHEMA highlight_test');
  await c.query(`CREATE TABLE highlight_test.cells (id int primary key, note text, qty int,
    payload jsonb, items text[], enabled boolean, password_hash text, "__proto__" text, updated_at timestamptz)`);
  await c.query(`INSERT INTO highlight_test.cells VALUES (1, 'initial', 10, '{}', ARRAY['a'], false, 'secret1', 'a', now())`);
  await c.query(`UPDATE highlight_test.cells SET note = NULL, qty = 20, payload = '{"nested":{"x":1}}',
    items = ARRAY['a','b'], enabled = true, password_hash = 'secret2', "__proto__" = 'b', updated_at = now()`);
  let result = await rows('cells');
  check(Object.keys(result.rows[0]!.changedCells).sort(), ['note','qty','payload','items','enabled','password_hash','__proto__','updated_at'].sort());
  check(result.rows[0]!.changedCells.note!.afterVal, null);
  check(result.rows[0]!.changedCells.password_hash!.beforeVal, '***REDACTED***');
  check(result.rows[0]!.changedCells.password_hash!.afterVal, '***REDACTED***');
  check(result.rows[0]!.changedCells.qty!.sourceKind, 'unknown');
  const before = await c.query(`SELECT count(*) FROM jd_inspector.change_events`);
  await c.query('UPDATE highlight_test.cells SET qty = qty');
  check((await c.query(`SELECT count(*) FROM jd_inspector.change_events`)).rows, before.rows);
  await c.query(`SET application_name = 'pgAdmin 4'; UPDATE highlight_test.cells SET qty = 30`);
  await c.query(`SET application_name = 'jd-core-api'; UPDATE highlight_test.cells SET qty = 10`);
  result = await rows('cells');
  check(result.rows[0]!.changedCells.qty!.beforeVal, 30);
  check(result.rows[0]!.changedCells.qty!.afterVal, 10);
  check(result.rows[0]!.changedCells.qty!.sourceKind, 'app_write');
  check(result.rows[0]!.changedCells.note!.sourceKind, 'unknown');
  await c.query(`SET application_name = 'pgAdmin 4'; UPDATE highlight_test.cells SET note = 'manual'`);
  check((await rows('cells')).rows[0]!.changedCells.note!.sourceKind, 'manual_edit');
  await c.query(`BEGIN; SET LOCAL jd.change_source = 'app_write'; UPDATE highlight_test.cells SET note = 'explicit API'; COMMIT`);
  check((await rows('cells')).rows[0]!.changedCells.note!.sourceKind, 'app_write');
  await c.query(`CREATE TABLE highlight_test.composite (a text, b int, "__jd_pk_text" text, val text, PRIMARY KEY(a,b));
    INSERT INTO highlight_test.composite VALUES ('a',1,'original','v1'),('a',2,'other','v2');
    UPDATE highlight_test.composite SET "__jd_pk_text"='changed', val='new' WHERE b=1`);
  const composite = (await rows('composite')).rows;
  check(composite.find((r) => r.values.b === 1)!.values.__jd_pk_text, 'changed');
  check(composite.find((r) => r.values.b === 1)!.changedCells.val!.beforeVal, 'v1');
  check(composite.find((r) => r.values.b === 2)!.changedCellCount, 0);
  const tables = await listSchemasAndTables('local', 60);
  check(tables.tables.find((t) => t.fullName === 'highlight_test.cells')!.totalRecentEvents, 6);
  await c.query(`CREATE TABLE highlight_test.odd ("key,part" text PRIMARY KEY, "value space" text)`);
  await c.query(`INSERT INTO highlight_test.odd VALUES ('x', 'a'); UPDATE highlight_test.odd SET "value space" = 'b'`);
  check((await rows('odd')).rows[0]!.changedCells['value space']!.beforeVal, 'a');
  await c.query(`CREATE TABLE highlight_test.partitioned (id int, val text, PRIMARY KEY(id)) PARTITION BY RANGE(id);
    CREATE TABLE highlight_test.part1 PARTITION OF highlight_test.partitioned FOR VALUES FROM (0) TO (100);
    INSERT INTO highlight_test.partitioned VALUES (1,'a'); UPDATE highlight_test.partitioned SET val='b'`);
  check((await rows('partitioned')).rows[0]!.changedCells.val!.afterVal, 'b');
  await c.query(`CREATE TABLE highlight_test.nopk (k text, val int);
    INSERT INTO highlight_test.nopk VALUES ('a',1); UPDATE highlight_test.nopk SET val=2`);
  check((await rows('nopk')).rows[0]!.changedCells.val!.beforeVal, 1);
  await c.query(`BEGIN; UPDATE highlight_test.cells SET qty=999; ROLLBACK`);
  check((await rows('cells')).rows[0]!.changedCells.qty!.afterVal, 10);
  // Installer upgrade must preserve history and recreate partition trigger clones cleanly.
  await c.query(fs.readFileSync('sql/001_jd_inspector_install.sql', 'utf8'));
  await c.query(`UPDATE highlight_test.partitioned SET val='c'`);
  check((await rows('partitioned')).rows[0]!.changedCells.val!.afterVal, 'c');
  console.log(`PASS: ${checks} assertions (all-column diffs, secrets, NULL, JSON, arrays, no-op, repeated/reverted edits, source labels, odd keys, partitions, no PK, rollback, upgrade).`);
} finally {
  await c.query('DROP SCHEMA IF EXISTS highlight_test CASCADE');
  await c.end();
}
process.exit(0);
