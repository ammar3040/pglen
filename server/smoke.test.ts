import { describe, expect, it } from 'bun:test';
import { getPool } from './connections';
import { getTableRows } from './introspect';

describe('jd_inspector trigger + cell diff classification', () => {
  it('distinguishes new row, mysql_sync cell, manual_edit cell, app_write cell, and deleted row', async () => {
    const pool = getPool('local');
    const c = await pool.connect();
    try {
      await c.query(
        'CREATE TABLE IF NOT EXISTS public._jd_inspector_smoke_test (id int PRIMARY KEY, name text, qty int, note text)',
      );
      await c.query(`SELECT jd_inspector.attach_table('public', '_jd_inspector_smoke_test')`);
      await c.query(
        `DELETE FROM jd_inspector.change_events WHERE schema_name='public' AND table_name='_jd_inspector_smoke_test'`,
      );
      await c.query('TRUNCATE public._jd_inspector_smoke_test');

      // 1. Insert 2 rows (row 2 will be deleted; row 1 gets cell updates)
      await c.query(
        `INSERT INTO public._jd_inspector_smoke_test VALUES (1, 'Row A', 10, 'init'), (2, 'Row B', 99, 'to-delete')`,
      );

      // 2. MySQL -> Postgres sync updates ONLY qty
      await c.query('BEGIN');
      await c.query(`SET LOCAL application_name = 'mysql-dms-sync'`);
      await c.query(`UPDATE public._jd_inspector_smoke_test SET qty = 25 WHERE id = 1`);
      await c.query('COMMIT');

      // 3. Manual pgAdmin edit updates ONLY note
      await c.query('BEGIN');
      await c.query(`SET LOCAL application_name = 'pgAdmin 4'`);
      await c.query(`UPDATE public._jd_inspector_smoke_test SET note = 'manual override' WHERE id = 1`);
      await c.query('COMMIT');

      // 4. App API write updates ONLY name
      await c.query('BEGIN');
      await c.query(`SET LOCAL application_name = 'jd-core-api'`);
      await c.query(`UPDATE public._jd_inspector_smoke_test SET name = 'Row A Renamed' WHERE id = 1`);
      await c.query('COMMIT');

      // 5. Delete row 2
      await c.query(`DELETE FROM public._jd_inspector_smoke_test WHERE id = 2`);

      const allTab = await getTableRows({
        envId: 'local',
        schemaName: 'public',
        tableName: '_jd_inspector_smoke_test',
        windowMinutes: 60,
        tab: 'all',
        page: 1,
        pageSize: 50,
      });
      const manualTab = await getTableRows({
        envId: 'local',
        schemaName: 'public',
        tableName: '_jd_inspector_smoke_test',
        windowMinutes: 60,
        tab: 'manual_edit',
        page: 1,
        pageSize: 50,
      });
      const mysqlTab = await getTableRows({
        envId: 'local',
        schemaName: 'public',
        tableName: '_jd_inspector_smoke_test',
        windowMinutes: 60,
        tab: 'mysql_sync',
        page: 1,
        pageSize: 50,
      });
      const appTab = await getTableRows({
        envId: 'local',
        schemaName: 'public',
        tableName: '_jd_inspector_smoke_test',
        windowMinutes: 60,
        tab: 'app_write',
        page: 1,
        pageSize: 50,
      });
      const deletedTab = await getTableRows({
        envId: 'local',
        schemaName: 'public',
        tableName: '_jd_inspector_smoke_test',
        windowMinutes: 60,
        tab: 'deleted',
        page: 1,
        pageSize: 50,
      });

      expect(allTab.rows).toHaveLength(1);
      const row1 = allTab.rows[0]!;
      expect(row1.changedCells.qty?.sourceKind).toBe('mysql_sync');
      expect(row1.changedCells.qty?.beforeVal).toBe(10);
      expect(row1.changedCells.qty?.afterVal).toBe(25);

      expect(row1.changedCells.note?.sourceKind).toBe('manual_edit');
      expect(row1.changedCells.note?.beforeVal).toBe('init');
      expect(row1.changedCells.note?.afterVal).toBe('manual override');

      expect(row1.changedCells.name?.sourceKind).toBe('app_write');
      expect(row1.changedCells.name?.beforeVal).toBe('Row A');
      expect(row1.changedCells.name?.afterVal).toBe('Row A Renamed');

      expect(manualTab.rows).toHaveLength(1);
      expect(mysqlTab.rows).toHaveLength(1);
      expect(appTab.rows).toHaveLength(1);
      expect(deletedTab.rows).toHaveLength(1);
      expect(deletedTab.rows[0]?.values.name).toBe('Row B');
    } finally {
      await c.query(
        `DELETE FROM jd_inspector.change_events WHERE schema_name='public' AND table_name='_jd_inspector_smoke_test'`,
      );
      await c.query('DROP TABLE IF EXISTS public._jd_inspector_smoke_test');
      c.release();
    }
  });

  it('handles 16 columns, json sorting, column-16 search, arrays, bytea, and no-PK tables', async () => {
    const pool = getPool('local');
    const c = await pool.connect();
    try {
      await c.query('DROP TABLE IF EXISTS public._jd_inspector_wide_nopk_test');
      await c.query(`
        CREATE TABLE public._jd_inspector_wide_nopk_test (
          c1 text, c2 text, c3 int, c4 bigint, c5 boolean,
          c6 text[], c7 json, c8 jsonb, c9 bytea, c10 text,
          c11 text, c12 text, c13 text, c14 text, c15 text,
          c16 text
        )
      `);
      await c.query(`
        INSERT INTO public._jd_inspector_wide_nopk_test VALUES
          ('a1', 'b1', 1, 9007199254740993, true, ARRAY['x','y'], '{"z":2}', '{"k":"v"}', E'\\\\xDEADBEEF', 'm1', 'm2', 'm3', 'm4', 'm5', 'm6', 'needle_col_16'),
          ('a2', 'b2', 2, 42, false, ARRAY['p'], '{"z":1}', '{}', NULL, 'n1', 'n2', 'n3', 'n4', 'n5', 'n6', 'other')
      `);

      const sortedByJson = await getTableRows({
        envId: 'local',
        schemaName: 'public',
        tableName: '_jd_inspector_wide_nopk_test',
        windowMinutes: 60,
        tab: 'all',
        page: 1,
        pageSize: 50,
        sortCol: 'c7',
        sortDir: 'asc',
      });
      expect(sortedByJson.columns).toHaveLength(16);
      expect(sortedByJson.rows).toHaveLength(2);
      expect(sortedByJson.rows[0]?.values.c4).toBe('42');
      expect(sortedByJson.pkCols).toHaveLength(0);

      const searchCol16 = await getTableRows({
        envId: 'local',
        schemaName: 'public',
        tableName: '_jd_inspector_wide_nopk_test',
        windowMinutes: 60,
        tab: 'all',
        page: 1,
        pageSize: 50,
        search: 'needle_col_16',
      });
      expect(searchCol16.rows).toHaveLength(1);
      expect(searchCol16.rows[0]?.values.c16).toBe('needle_col_16');
      expect(searchCol16.rows[0]?.values.c4).toBe('9007199254740993');
    } finally {
      await c.query('DROP TABLE IF EXISTS public._jd_inspector_wide_nopk_test');
      c.release();
    }
  });

  it('highlights added rows and changed cells on timestamptz composite-PK tables and no-PK tables', async () => {
    const pool = getPool('local');
    const c = await pool.connect();
    try {
      await c.query('DROP TABLE IF EXISTS public._jd_inspector_tspk_test');
      await c.query('DROP TABLE IF EXISTS public._jd_inspector_nopk_hl_test');

      await c.query(`
        CREATE TABLE public._jd_inspector_tspk_test (
          id bigint NOT NULL,
          occurred_at timestamptz NOT NULL,
          status text NOT NULL,
          amount numeric(12,2) NOT NULL,
          PRIMARY KEY (id, occurred_at)
        )
      `);
      await c.query(`SELECT jd_inspector.attach_table('public', '_jd_inspector_tspk_test')`);
      await c.query(
        `INSERT INTO public._jd_inspector_tspk_test VALUES (101, '2026-12-23T09:15:30.123456+00:00', 'pending', 100.50)`,
      );
      await c.query('BEGIN');
      await c.query(`SET LOCAL application_name = 'pgAdmin 4'`);
      await c.query(`UPDATE public._jd_inspector_tspk_test SET status = 'verified' WHERE id = 101`);
      await c.query('COMMIT');

      const tsAll = await getTableRows({
        envId: 'local',
        schemaName: 'public',
        tableName: '_jd_inspector_tspk_test',
        windowMinutes: 60,
        tab: 'all',
        page: 1,
        pageSize: 50,
      });
      const tsManual = await getTableRows({
        envId: 'local',
        schemaName: 'public',
        tableName: '_jd_inspector_tspk_test',
        windowMinutes: 60,
        tab: 'manual_edit',
        page: 1,
        pageSize: 50,
      });
      expect(tsAll.rows).toHaveLength(1);
      expect(tsAll.rows[0]?.rowHighlight).toBe('new_row');
      expect(tsAll.rows[0]?.changedCells.status?.sourceKind).toBe('manual_edit');
      expect(tsAll.rows[0]?.changedCells.status?.beforeVal).toBe('pending');
      expect(tsAll.rows[0]?.changedCells.status?.afterVal).toBe('verified');
      expect(tsManual.rows).toHaveLength(1);

      // No-PK table insert highlight match via md5(redact_row(to_jsonb(t))::text)
      await c.query(`CREATE TABLE public._jd_inspector_nopk_hl_test (k text, v int)`);
      await c.query(`SELECT jd_inspector.attach_table('public', '_jd_inspector_nopk_hl_test')`);
      await c.query(`INSERT INTO public._jd_inspector_nopk_hl_test VALUES ('alpha', 7)`);

      const noPkAll = await getTableRows({
        envId: 'local',
        schemaName: 'public',
        tableName: '_jd_inspector_nopk_hl_test',
        windowMinutes: 60,
        tab: 'all',
        page: 1,
        pageSize: 50,
      });
      const noPkNew = await getTableRows({
        envId: 'local',
        schemaName: 'public',
        tableName: '_jd_inspector_nopk_hl_test',
        windowMinutes: 60,
        tab: 'new_row',
        page: 1,
        pageSize: 50,
      });
      expect(noPkAll.rows).toHaveLength(1);
      expect(noPkAll.rows[0]?.rowHighlight).toBe('new_row');
      expect(noPkNew.rows).toHaveLength(1);
    } finally {
      await c.query(
        `DELETE FROM jd_inspector.change_events WHERE schema_name='public' AND table_name IN ('_jd_inspector_tspk_test', '_jd_inspector_nopk_hl_test')`,
      );
      await c.query('DROP TABLE IF EXISTS public._jd_inspector_tspk_test');
      await c.query('DROP TABLE IF EXISTS public._jd_inspector_nopk_hl_test');
      c.release();
      await pool.end();
    }
  });
});
