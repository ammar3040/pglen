import type pg from 'pg';
import { withReadOnly } from './connections.js';
import type {
  AnnotatedRow,
  CellChangeInfo,
  ChangeEventRecord,
  ChangeSource,
  ColorTab,
  ColumnMeta,
  EnvId,
  TableRowsResponse,
  TableSummary,
} from './types.js';

const SENSITIVE_COLUMNS = new Set([
  'password_hash',
  'token_hash',
  'secret_hash',
  'code_hash',
  'ciphertext',
  'wrapped_dek',
  'key_cipher',
  'totp_secret',
  'recovery_code_hash',
]);

const qi = (ident: string): string => `"${ident.replace(/"/g, '""')}"`;

function redactValue(col: string, val: unknown): unknown {
  if (SENSITIVE_COLUMNS.has(col) && val !== null && val !== undefined && val !== '') {
    return '***REDACTED***';
  }
  if (Buffer.isBuffer(val)) {
    return `\\x${val.toString('hex').slice(0, 48)}${val.length > 24 ? '…' : ''}`;
  }
  if (val instanceof Uint8Array) {
    return `\\x${Buffer.from(val).toString('hex').slice(0, 48)}${val.length > 24 ? '…' : ''}`;
  }
  if (typeof val === 'bigint') return val.toString();
  return val;
}

const NON_ORDERABLE_TYPES = new Set([
  'json',
  'xml',
  'point',
  'path',
  'box',
  'circle',
  'line',
  'lseg',
  'polygon',
  'txid_snapshot',
  'pg_snapshot',
  'pg_lsn',
]);

function isTimestampColumn(dataType: string): boolean {
  const dt = dataType.toLowerCase();
  return dt.includes('timestamp') || dt === 'date';
}

function isIntegerColumn(dataType: string): boolean {
  const dt = dataType.toLowerCase();
  return dt === 'bigint' || dt === 'integer' || dt === 'smallint' || dt === 'int8' || dt === 'int4' || dt === 'int2';
}

function buildRowPkText(pkCols: string[], row: Record<string, unknown>): { pkObj: Record<string, unknown>; pkText: string } {
  if (pkCols.length === 0) {
    return { pkObj: { _row: 'no-pk' }, pkText: '' };
  }
  const pkObj: Record<string, unknown> = Object.create(null);
  const parts: string[] = [];
  for (const col of pkCols) {
    const val = row[col];
    pkObj[col] = val;
    parts.push(`${col}=${val === null || val === undefined ? 'NULL' : String(val)}`);
  }
  return { pkObj, pkText: parts.join('|') };
}

async function hasTrackerSchema(client: pg.PoolClient): Promise<boolean> {
  const r = await client.query<{ ok: boolean }>(`SELECT to_regclass('jd_inspector.change_events') IS NOT NULL AS ok`);
  return r.rows[0]?.ok === true;
}

async function hasMigrationIdMap(client: pg.PoolClient): Promise<boolean> {
  const r = await client.query<{ ok: boolean }>(`SELECT to_regclass('migration.id_map') IS NOT NULL AS ok`);
  return r.rows[0]?.ok === true;
}

async function getTableMetadata(
  client: pg.PoolClient,
  schemaName: string,
  tableName: string,
): Promise<{
  exists: boolean;
  columns: ColumnMeta[];
  pkCols: string[];
  trackerAttached: boolean;
  estimatedRows: number;
  relKind: string;
}> {
  const relRes = await client.query<{ oid: string; relkind: string; est_rows: string }>(
    `SELECT c.oid::text AS oid, c.relkind, GREATEST(c.reltuples::bigint, 0)::text AS est_rows
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = $1
        AND c.relname = $2
        AND c.relkind IN ('r', 'p', 'v', 'm')`,
    [schemaName, tableName],
  );

  const rel = relRes.rows[0];
  if (!rel) {
    return {
      exists: false,
      columns: [],
      pkCols: [],
      trackerAttached: false,
      estimatedRows: 0,
      relKind: '',
    };
  }

  // Use pg_attribute so EVERY readable column (enums, arrays, generated, views, citext, special names) is included
  const colRes = await client.query<{
    column_name: string;
    data_type: string;
    udt_name: string;
    is_nullable: boolean;
  }>(
    `SELECT
       a.attname AS column_name,
       format_type(a.atttypid, a.atttypmod) AS data_type,
       t.typname AS udt_name,
       NOT a.attnotnull AS is_nullable
     FROM pg_attribute a
     JOIN pg_type t ON t.oid = a.atttypid
    WHERE a.attrelid = $1::oid
      AND a.attnum > 0
      AND NOT a.attisdropped
      AND has_column_privilege(a.attrelid, a.attnum, 'SELECT')
    ORDER BY a.attnum`,
    [rel.oid],
  );

  if (colRes.rows.length === 0) {
    return {
      exists: false,
      columns: [],
      pkCols: [],
      trackerAttached: false,
      estimatedRows: 0,
      relKind: rel.relkind,
    };
  }

  const pkRes = await client.query<{ attname: string }>(
    `SELECT a.attname
       FROM pg_index i
       CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
       JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
      WHERE i.indrelid = $1::oid AND i.indisprimary
      ORDER BY k.ord`,
    [rel.oid],
  );
  const pkCols = pkRes.rows.map((r) => r.attname);
  const pkSet = new Set(pkCols);

  const trigRes = await client.query<{ ok: boolean }>(
    `SELECT EXISTS (
       SELECT 1
         FROM pg_trigger t
        WHERE t.tgrelid = $1::oid
          AND t.tgname = 'trg_jd_inspector_track'
          AND NOT t.tgisinternal
     ) AS ok`,
    [rel.oid],
  );

  const columns: ColumnMeta[] = colRes.rows.map((r) => ({
    name: r.column_name,
    dataType: r.data_type,
    udtName: r.udt_name,
    nullable: r.is_nullable,
    isPk: pkSet.has(r.column_name),
    isSensitive: SENSITIVE_COLUMNS.has(r.column_name),
  }));

  return {
    exists: true,
    columns,
    pkCols,
    trackerAttached: trigRes.rows[0]?.ok === true,
    estimatedRows: Number(rel.est_rows || 0),
    relKind: rel.relkind,
  };
}

const INTERNAL_MIGRATION_TABLES = new Set([
  'schema_migrations',
  '_prisma_migrations',
  '__drizzle_migrations',
  'flyway_schema_history',
  'knex_migrations',
  'knex_migrations_lock',
  'sequelize_meta',
]);

export async function listSchemasAndTables(envId: EnvId, windowMinutes: number): Promise<{
  trackerInstalled: boolean;
  tables: TableSummary[];
}> {
  return withReadOnly(envId, async (client) => {
    const trackerInstalled = await hasTrackerSchema(client);

    const tablesRes = await client.query<{
      schema_name: string;
      table_name: string;
      relkind: string;
      est_rows: string;
      pk_cols: string[] | null;
      tracker_attached: boolean;
    }>(`
      SELECT
        n.nspname AS schema_name,
        c.relname AS table_name,
        c.relkind AS relkind,
        GREATEST(c.reltuples::bigint, 0)::text AS est_rows,
        (
          SELECT array_agg(a.attname::text ORDER BY k.ord)
          FROM pg_index i
          CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
          JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
          WHERE i.indrelid = c.oid AND i.indisprimary
        ) AS pk_cols,
        EXISTS (
          SELECT 1 FROM pg_trigger tg
          WHERE tg.tgrelid = c.oid
            AND tg.tgname = 'trg_jd_inspector_track'
            AND NOT tg.tgisinternal
        ) AS tracker_attached
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relkind IN ('r', 'p', 'v', 'm')
        AND NOT c.relispartition
        AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast', 'jd_inspector', 'pglens')
        AND n.nspname NOT LIKE 'pg_temp%'
        AND n.nspname NOT LIKE 'pg_toast%'
      ORDER BY n.nspname, c.relname
    `);

    const eventMap = new Map<
      string,
      { inserts: number; manualUpdates: number; mysqlSync: number; appWrites: number; deletes: number; total: number }
    >();

    if (trackerInstalled) {
      const aggRes = await client.query<{
        schema_name: string;
        table_name: string;
        inserts: string;
        manual_updates: string;
        mysql_sync: string;
        app_writes: string;
        deletes: string;
        total: string;
      }>(
        `SELECT
           schema_name,
           table_name,
           count(*)::text AS total,
           count(*) FILTER (WHERE op = 'INSERT')::text AS inserts,
           count(*) FILTER (WHERE op = 'UPDATE' AND source_kind = 'manual_edit')::text AS manual_updates,
           count(*) FILTER (WHERE source_kind = 'mysql_sync' AND op <> 'DELETE')::text AS mysql_sync,
           count(*) FILTER (WHERE op = 'UPDATE' AND source_kind = 'app_write')::text AS app_writes,
           count(*) FILTER (WHERE op = 'DELETE')::text AS deletes
         FROM jd_inspector.change_events
         WHERE occurred_at >= now() - make_interval(mins => $1)
         GROUP BY 1, 2`,
        [Math.max(1, windowMinutes)],
      );

      for (const r of aggRes.rows) {
        eventMap.set(`${r.schema_name}.${r.table_name}`, {
          inserts: Number(r.inserts),
          manualUpdates: Number(r.manual_updates),
          mysqlSync: Number(r.mysql_sync),
          appWrites: Number(r.app_writes),
          deletes: Number(r.deletes),
          total: Number(r.total),
        });
      }
    }

    const tables: TableSummary[] = tablesRes.rows.map((r) => {
      const fullName = `${r.schema_name}.${r.table_name}`;
      const ev = eventMap.get(fullName);
      const recentInserts = ev?.inserts ?? 0;
      const recentManualUpdates = ev?.manualUpdates ?? 0;
      const recentMysqlSync = ev?.mysqlSync ?? 0;
      const recentAppWrites = ev?.appWrites ?? 0;
      const recentDeletes = ev?.deletes ?? 0;
      const isInternal =
        r.schema_name === 'audit' ||
        (r.schema_name === 'public' && INTERNAL_MIGRATION_TABLES.has(r.table_name));
      return {
        schemaName: r.schema_name,
        tableName: r.table_name,
        fullName,
        estimatedRows: Number(r.est_rows || 0),
        pkCols: Array.isArray(r.pk_cols) ? r.pk_cols : [],
        trackerAttached: r.tracker_attached,
        relKind: r.relkind,
        isInternal,
        recentInserts,
        recentManualUpdates,
        recentMysqlSync,
        recentAppWrites,
        recentDeletes,
        totalRecentEvents: ev?.total ?? 0,
      };
    });

    return { trackerInstalled, tables };
  });
}

export async function getTableRows(params: {
  envId: EnvId;
  schemaName: string;
  tableName: string;
  windowMinutes: number;
  tab: ColorTab;
  page: number;
  pageSize: number;
  search?: string;
  sortCol?: string;
  sortDir?: 'asc' | 'desc';
  ignoreTimestampNoise?: boolean;
}): Promise<TableRowsResponse> {
  const rawPage = Number.isFinite(params.page) ? params.page : 1;
  const rawPageSize = Number.isFinite(params.pageSize) ? params.pageSize : 50;
  const rawWindow = Number.isFinite(params.windowMinutes) ? params.windowMinutes : 60;
  const page = Math.max(1, Math.trunc(rawPage));
  const pageSize = Math.min(200, Math.max(10, Math.trunc(rawPageSize)));
  const windowMinutes = Math.max(1, Math.trunc(rawWindow));

  return withReadOnly(params.envId, async (client) => {
    const meta = await getTableMetadata(client, params.schemaName, params.tableName);
    if (!meta.exists) {
      throw new Error(`Table ${params.schemaName}.${params.tableName} does not exist`);
    }

    const trackerInstalled = await hasTrackerSchema(client);
    const idMapExists = await hasMigrationIdMap(client);
    const colMap = new Map(meta.columns.map((c) => [c.name, c]));
    const colNames = new Set(meta.columns.map((c) => c.name));
    const hasCreatedAt = colNames.has('created_at') && isTimestampColumn(colMap.get('created_at')?.dataType ?? '');
    const hasUpdatedAt = colNames.has('updated_at') && isTimestampColumn(colMap.get('updated_at')?.dataType ?? '');
    const idCol = colMap.get('id');
    const hasSingleBigintId =
      meta.pkCols.length === 1 &&
      meta.pkCols[0] === 'id' &&
      Boolean(idCol && isIntegerColumn(idCol.dataType));

    // Load recent change counts for every Color Tab
    const counts = {
      all: meta.estimatedRows,
      newRows: 0,
      manualUpdates: 0,
      mysqlSync: 0,
      appWrites: 0,
      deleted: 0,
    };

    const fullTable = `${qi(params.schemaName)}.${qi(params.tableName)}`;
    // Avoid full sequential scan on huge tables (> 50k est rows) to keep DB load near zero
    const useEstimate = meta.estimatedRows > 50_000;
    if (!useEstimate) {
      const countRes = await client.query<{ cnt: string }>(`SELECT count(*)::text AS cnt FROM ${fullTable}`);
      counts.all = Number(countRes.rows[0]?.cnt ?? 0);
    }

    if (trackerInstalled) {
      const cRes = await client.query<{
        new_rows: string;
        manual_updates: string;
        mysql_sync: string;
        app_writes: string;
        deleted: string;
      }>(
        `WITH recent AS (
           SELECT row_pk_text, op, source_kind
             FROM jd_inspector.change_events
            WHERE schema_name = $1
              AND table_name = $2
              AND occurred_at >= now() - make_interval(mins => $3)
         )
         SELECT
           count(DISTINCT row_pk_text) FILTER (WHERE op = 'INSERT')::text AS new_rows,
           count(DISTINCT row_pk_text) FILTER (WHERE op = 'UPDATE' AND source_kind = 'manual_edit')::text AS manual_updates,
           count(DISTINCT row_pk_text) FILTER (WHERE source_kind = 'mysql_sync' AND op <> 'DELETE')::text AS mysql_sync,
           count(DISTINCT row_pk_text) FILTER (WHERE op = 'UPDATE' AND source_kind = 'app_write')::text AS app_writes,
           count(*) FILTER (WHERE op = 'DELETE')::text AS deleted
         FROM recent`,
        [params.schemaName, params.tableName, windowMinutes],
      );
      const cRow = cRes.rows[0];
      if (cRow) {
        counts.newRows = Number(cRow.new_rows ?? 0);
        counts.manualUpdates = Number(cRow.manual_updates ?? 0);
        counts.mysqlSync = Number(cRow.mysql_sync ?? 0);
        counts.appWrites = Number(cRow.app_writes ?? 0);
        counts.deleted = Number(cRow.deleted ?? 0);
      }
    }

    // Deleted tab reads directly from jd_inspector.change_events
    if (params.tab === 'deleted') {
      if (!trackerInstalled) {
        return {
          schemaName: params.schemaName,
          tableName: params.tableName,
          pkCols: meta.pkCols,
          columns: meta.columns,
          trackerInstalled,
          trackerAttached: meta.trackerAttached,
          windowMinutes,
          tab: params.tab,
          page,
          pageSize,
          totalRows: 0,
          counts,
          rows: [],
          deletedEvents: [],
        };
      }

      const offset = (page - 1) * pageSize;
      const delWheres = [
        `schema_name = $1`,
        `table_name = $2`,
        `op = 'DELETE'`,
        `occurred_at >= now() - make_interval(mins => $3)`,
      ];
      const delArgs: unknown[] = [params.schemaName, params.tableName, windowMinutes];
      let filteredDeletedTotal = counts.deleted;
      if (params.search?.trim()) {
        delArgs.push(`%${params.search.trim()}%`);
        const pIdx = delArgs.length;
        delWheres.push(`(COALESCE(before_vals::text, '') ILIKE $${pIdx} OR row_pk_text ILIKE $${pIdx})`);
        const dCntRes = await client.query<{ cnt: string }>(
          `SELECT count(*)::text AS cnt FROM jd_inspector.change_events WHERE ${delWheres.join(' AND ')}`,
          delArgs,
        );
        filteredDeletedTotal = Number(dCntRes.rows[0]?.cnt ?? 0);
      }
      const delWhereSql = delWheres.join(' AND ');
      delArgs.push(pageSize, offset);
      const delLimIdx = delArgs.length - 1;
      const delOffIdx = delArgs.length;
      const delRes = await client.query<{
        id: string;
        occurred_at: Date;
        schema_name: string;
        table_name: string;
        op: 'DELETE';
        row_pk: Record<string, unknown>;
        row_pk_text: string;
        source_kind: ChangeSource;
        changed_cols: string[];
        before_vals: Record<string, unknown> | null;
        after_vals: Record<string, unknown> | null;
        db_user: string;
        role_name: string;
        app_name: string;
        app_user_id: string | null;
        tx_id: string;
      }>(
        `SELECT id::text, occurred_at, schema_name, table_name, op, row_pk, row_pk_text,
                source_kind, changed_cols, before_vals, after_vals, db_user, role_name,
                app_name, app_user_id, tx_id::text
           FROM jd_inspector.change_events
          WHERE ${delWhereSql}
          ORDER BY occurred_at DESC, id DESC
          LIMIT $${delLimIdx} OFFSET $${delOffIdx}`,
        delArgs,
      );

      const deletedEvents: ChangeEventRecord[] = delRes.rows.map((r) => ({
        id: Number(r.id),
        occurredAt: r.occurred_at.toISOString(),
        schemaName: r.schema_name,
        tableName: r.table_name,
        op: r.op,
        rowPk: r.row_pk,
        rowPkText: r.row_pk_text,
        sourceKind: r.source_kind,
        changedCols: r.changed_cols ?? [],
        beforeVals: r.before_vals,
        afterVals: r.after_vals,
        dbUser: r.db_user,
        roleName: r.role_name,
        appName: r.app_name,
        appUserId: r.app_user_id,
        txId: r.tx_id,
      }));

      const deletedRows: AnnotatedRow[] = deletedEvents.map((ev) => ({
        pkText: ev.rowPkText,
        pkObj: ev.rowPk,
        values: ev.beforeVals ?? {},
        rowHighlight: 'deleted',
        rowSourceKind: ev.sourceKind,
        rowChangedAt: ev.occurredAt,
        changedCellCount: ev.changedCols.length,
        changedCells: {},
      }));

      return {
        schemaName: params.schemaName,
        tableName: params.tableName,
        pkCols: meta.pkCols,
        columns: meta.columns,
        trackerInstalled,
        trackerAttached: meta.trackerAttached,
        relKind: meta.relKind,
        windowMinutes,
        tab: params.tab,
        page,
        pageSize,
        totalRows: filteredDeletedTotal,
        counts,
        rows: deletedRows,
        deletedEvents,
      };
    }

    // Build WHERE filters for normal & color-filtered live table rows
    const whereClauses: string[] = [];
    const queryParams: unknown[] = [];

    if (params.search?.trim()) {
      const term = `%${params.search.trim()}%`;
      queryParams.push(term);
      const pIdx = queryParams.length;
      const searchableCols = meta.columns
        .filter((c) => !c.isSensitive)
        .map((c) => `COALESCE(t.${qi(c.name)}::text, '') ILIKE $${pIdx}`);
      if (searchableCols.length > 0) {
        whereClauses.push(`(${searchableCols.join(' OR ')})`);
      }
    }

    // Build exact SQL pk_text expression matching jd_inspector.capture_row_change() byte-for-byte
    // Handles timestamptz (ISO T), date, boolean, enum, char(6), composite PKs, AND no-PK tables!
    const pkJsonExpr =
      meta.pkCols.length > 0
        ? meta.pkCols
            .map((c) => {
              const esc = c.replace(/'/g, "''");
              return `'${esc}=' || COALESCE((to_jsonb(t) ->> '${esc}'), 'NULL')`;
            })
            .join(` || '|' || `)
        : trackerInstalled
          ? `md5(jd_inspector.redact_row(to_jsonb(t))::text)`
          : `md5(to_jsonb(t)::text)`;

    // Filter rows by color tab when requested
    if (params.tab !== 'all' && trackerInstalled) {
      queryParams.push(params.schemaName, params.tableName, windowMinutes);
      const sIdx = queryParams.length - 2;
      const tIdx = queryParams.length - 1;
      const wIdx = queryParams.length;

      let tabCond = '';
      if (params.tab === 'new_row') {
        tabCond = `ce.op = 'INSERT'`;
      } else if (params.tab === 'manual_edit') {
        tabCond = `ce.op = 'UPDATE' AND ce.source_kind = 'manual_edit'`;
      } else if (params.tab === 'mysql_sync') {
        tabCond = `ce.source_kind = 'mysql_sync' AND ce.op <> 'DELETE'`;
      } else if (params.tab === 'app_write') {
        tabCond = `ce.op = 'UPDATE' AND ce.source_kind = 'app_write'`;
      }

      if (tabCond) {
        whereClauses.push(`EXISTS (
          SELECT 1 FROM jd_inspector.change_events ce
           WHERE ce.schema_name = $${sIdx}
             AND ce.table_name = $${tIdx}
             AND ce.occurred_at >= now() - make_interval(mins => $${wIdx})
             AND ce.row_pk_text = (${pkJsonExpr})
             AND ${tabCond}
        )`);
      }
    } else if (params.tab === 'new_row' && hasCreatedAt && !trackerInstalled) {
      queryParams.push(windowMinutes);
      whereClauses.push(`t.created_at >= now() - make_interval(mins => $${queryParams.length})`);
    }

    const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

    // Reuse unfiltered count to avoid double-scanning the table on Postgres
    let totalRows = counts.all;
    let isEstimatedCount = useEstimate && whereClauses.length === 0;
    if (whereClauses.length > 0) {
      const filteredCountRes = await client.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt FROM ${fullTable} t ${whereSql}`,
        queryParams,
      );
      totalRows = Number(filteredCountRes.rows[0]?.cnt ?? 0);
      isEstimatedCount = false;
    }

    // Ordering (cast non-orderable types like json/xml/point to text so every column sorts cleanly).
    // When no explicit sort is chosen and tracker is installed, bubble recently added/edited rows FIRST
    // so edits on older IDs (e.g. user_id=5 in an 800-row table) are always visible right on page 1!
    let orderSql = '';
    if (params.sortCol && colNames.has(params.sortCol)) {
      const dir = params.sortDir === 'asc' ? 'ASC' : 'DESC';
      const sortMeta = colMap.get(params.sortCol);
      const needsTextCast = sortMeta
        ? NON_ORDERABLE_TYPES.has(sortMeta.udtName.toLowerCase()) ||
          NON_ORDERABLE_TYPES.has(sortMeta.dataType.toLowerCase())
        : false;
      const sortExpr = needsTextCast ? `t.${qi(params.sortCol)}::text` : `t.${qi(params.sortCol)}`;
      orderSql = `ORDER BY ${sortExpr} ${dir} NULLS LAST`;
    } else {
      const orderParts: string[] = [];
      if (trackerInstalled && params.tab === 'all') {
        const recentRes = await client.query<{ row_pk_text: string }>(
          `SELECT row_pk_text
             FROM jd_inspector.change_events
            WHERE schema_name = $1
              AND table_name = $2
              AND occurred_at >= now() - make_interval(mins => $3)
              AND op <> 'DELETE'
            GROUP BY row_pk_text
            ORDER BY max(occurred_at) DESC
            LIMIT 500`,
          [params.schemaName, params.tableName, windowMinutes],
        );
        if (recentRes.rows.length > 0) {
          queryParams.push(recentRes.rows.map((r) => r.row_pk_text));
          const changedIdx = queryParams.length;
          orderParts.push(`((${pkJsonExpr}) = ANY($${changedIdx}::text[])) DESC`);
        }
      }
      if (hasUpdatedAt) {
        orderParts.push(`t."updated_at" DESC NULLS LAST${meta.pkCols[0] ? `, t.${qi(meta.pkCols[0])} DESC` : ''}`);
      } else if (hasCreatedAt) {
        orderParts.push(`t."created_at" DESC NULLS LAST${meta.pkCols[0] ? `, t.${qi(meta.pkCols[0])} DESC` : ''}`);
      } else if (meta.pkCols.length > 0) {
        orderParts.push(meta.pkCols.map((c) => `t.${qi(c)} DESC`).join(', '));
      }
      if (orderParts.length > 0) {
        orderSql = `ORDER BY ${orderParts.join(', ')}`;
      }
    }

    const offset = (page - 1) * pageSize;
    const selectCols = meta.columns.map((c) => `t.${qi(c.name)}`).join(', ');
    let pkAlias = '__jd_pk_text';
    while (colNames.has(pkAlias)) pkAlias += '_';
    queryParams.push(pageSize, offset);
    const limIdx = queryParams.length - 1;
    const offIdx = queryParams.length;

    const rowsRes = await client.query<Record<string, unknown>>(
      `SELECT ${selectCols}, (${pkJsonExpr}) AS ${qi(pkAlias)}
         FROM ${fullTable} t
         ${whereSql}
         ${orderSql}
        LIMIT $${limIdx} OFFSET $${offIdx}`,
      queryParams,
    );

    const rawRows = rowsRes.rows;
    const pkList = rawRows.map((r) => {
      const base = buildRowPkText(meta.pkCols, r);
      const exactPk = typeof r[pkAlias] === 'string' ? r[pkAlias] as string : base.pkText;
      return { pkObj: base.pkObj, pkText: exactPk };
    });
    const pkTexts = pkList.map((p) => p.pkText).filter(Boolean);

    // Fetch change events only for the currently displayed rows
    const eventsByPk = new Map<string, ChangeEventRecord[]>();
    if (trackerInstalled && pkTexts.length > 0) {
      const evRes = await client.query<{
        id: string;
        occurred_at: Date;
        schema_name: string;
        table_name: string;
        op: 'INSERT' | 'UPDATE' | 'DELETE';
        row_pk: Record<string, unknown>;
        row_pk_text: string;
        source_kind: ChangeSource;
        changed_cols: string[];
        before_vals: Record<string, unknown> | null;
        after_vals: Record<string, unknown> | null;
        db_user: string;
        role_name: string;
        app_name: string;
        app_user_id: string | null;
        tx_id: string;
      }>(
        `SELECT id::text, occurred_at, schema_name, table_name, op, row_pk, row_pk_text,
                source_kind, changed_cols, before_vals, after_vals, db_user, role_name,
                app_name, app_user_id, tx_id::text
           FROM jd_inspector.change_events
          WHERE schema_name = $1
            AND table_name = $2
            AND occurred_at >= now() - make_interval(mins => $3)
            AND row_pk_text = ANY($4::text[])
            AND op <> 'DELETE'
          ORDER BY occurred_at ASC, id ASC`,
        [params.schemaName, params.tableName, windowMinutes, pkTexts],
      );

      for (const r of evRes.rows) {
        const list = eventsByPk.get(r.row_pk_text) ?? [];
        list.push({
          id: Number(r.id),
          occurredAt: r.occurred_at.toISOString(),
          schemaName: r.schema_name,
          tableName: r.table_name,
          op: r.op,
          rowPk: r.row_pk,
          rowPkText: r.row_pk_text,
          sourceKind: r.source_kind,
          changedCols: r.changed_cols ?? [],
          beforeVals: r.before_vals,
          afterVals: r.after_vals,
          dbUser: r.db_user,
          roleName: r.role_name,
          appName: r.app_name,
          appUserId: r.app_user_id,
          txId: r.tx_id,
        });
        eventsByPk.set(r.row_pk_text, list);
      }
    }

    // Check MySQL origin in migration.id_map when table uses numeric id
    const mysqlOriginMap = new Map<string, { legacyTable: string; legacyId: string; importedAt?: string }>();
    if (idMapExists && hasSingleBigintId && rawRows.length > 0) {
      const numericIds = rawRows
        .map((r) => String(r.id ?? ''))
        .filter((s) => /^\d+$/.test(s));
      if (numericIds.length > 0) {
        const targetVariants = [`${params.schemaName}.${params.tableName}`, params.tableName];
        try {
          const mRes = await client.query<{
            target_id: string;
            legacy_table: string;
            legacy_id: string;
            created_at: Date;
          }>(
            `SELECT target_id::text, legacy_table, legacy_id::text, created_at
               FROM migration.id_map
              WHERE target_table = ANY($1::text[])
                AND target_id = ANY($2::bigint[])`,
            [targetVariants, numericIds],
          );
          for (const m of mRes.rows) {
            mysqlOriginMap.set(m.target_id, {
              legacyTable: m.legacy_table,
              legacyId: m.legacy_id,
              importedAt: m.created_at.toISOString(),
            });
          }
        } catch {
          // Schema mismatch or missing SELECT privilege on migration.id_map should never break browsing
        }
      }
    }

    const cutoffMs = Date.now() - windowMinutes * 60_000;
    const rows: AnnotatedRow[] = rawRows.map((raw, idx) => {
      const pkInfo = pkList[idx]!;
      const safeValues: Record<string, unknown> = Object.create(null);
      for (const c of meta.columns) {
        safeValues[c.name] = redactValue(c.name, raw[c.name]);
      }

      const evs = pkInfo.pkText ? eventsByPk.get(pkInfo.pkText) ?? [] : [];
      const changedCells: Record<string, CellChangeInfo> = Object.create(null);
      let hasInsert = false;
      let insertSource: ChangeSource | null = null;
      let latestAt: string | null = null;
      let latestSource: ChangeSource | 'timestamp_fallback' | null = null;

      for (const ev of evs) {
        latestAt = ev.occurredAt;
        latestSource = ev.sourceKind;
        if (ev.op === 'INSERT') {
          hasInsert = true;
          insertSource = ev.sourceKind;
          continue;
        }
        // UPDATE: replay chronological updates so each cell records its latest exact source + old->new
        for (const col of ev.changedCols) {
          if (params.ignoreTimestampNoise && (col === 'updated_at' || col === 'last_seen_at')) {
            continue;
          }
          changedCells[col] = {
            col,
            sourceKind: ev.sourceKind,
            op: 'UPDATE',
            occurredAt: ev.occurredAt,
            beforeVal: ev.beforeVals?.[col],
            afterVal: ev.afterVals?.[col],
            dbUser: ev.dbUser,
            appName: ev.appName,
            eventId: ev.id,
          };
        }
      }

      // Timestamp fallback if tracker wasn't attached when row changed
      if (evs.length === 0) {
        const createdRaw = hasCreatedAt ? raw.created_at : null;
        const updatedRaw = hasUpdatedAt ? raw.updated_at : null;
        const createdMs = createdRaw instanceof Date ? createdRaw.getTime() : createdRaw ? Date.parse(String(createdRaw)) : NaN;
        const updatedMs = updatedRaw instanceof Date ? updatedRaw.getTime() : updatedRaw ? Date.parse(String(updatedRaw)) : NaN;
        if (!Number.isNaN(createdMs) && createdMs >= cutoffMs) {
          hasInsert = true;
          latestSource = 'timestamp_fallback';
          latestAt = new Date(createdMs).toISOString();
        } else if (!Number.isNaN(updatedMs) && updatedMs >= cutoffMs) {
          latestSource = 'timestamp_fallback';
          latestAt = new Date(updatedMs).toISOString();
          changedCells.updated_at = {
            col: 'updated_at',
            sourceKind: 'timestamp_fallback',
            op: 'UPDATE',
            occurredAt: latestAt,
            beforeVal: null,
            afterVal: safeValues.updated_at,
            dbUser: 'unknown (pre-trigger)',
            appName: '',
          };
        }
      }

      const changedCellCount = Object.keys(changedCells).length;
      let rowHighlight: AnnotatedRow['rowHighlight'] = 'none';
      if (hasInsert) {
        rowHighlight = insertSource === 'mysql_sync' ? 'mysql_new_row' : 'new_row';
      } else if (changedCellCount > 0) {
        rowHighlight = 'modified';
      }

      const mysqlOrigin = hasSingleBigintId ? mysqlOriginMap.get(String(raw.id ?? '')) ?? null : null;

      return {
        pkText: pkInfo.pkText,
        pkObj: pkInfo.pkObj,
        values: safeValues,
        rowHighlight,
        rowSourceKind: latestSource,
        rowChangedAt: latestAt,
        changedCellCount,
        changedCells,
        mysqlOrigin,
      };
    });

    return {
      schemaName: params.schemaName,
      tableName: params.tableName,
      pkCols: meta.pkCols,
      columns: meta.columns,
      trackerInstalled,
      trackerAttached: meta.trackerAttached,
      relKind: meta.relKind,
      windowMinutes,
      tab: params.tab,
      page,
      pageSize,
      totalRows,
      isEstimatedCount,
      counts,
      rows,
    };
  });
}

export async function getRowHistory(params: {
  envId: EnvId;
  schemaName: string;
  tableName: string;
  rowPkText: string;
}): Promise<{ events: ChangeEventRecord[]; auditEvents: Array<Record<string, unknown>> }> {
  return withReadOnly(params.envId, async (client) => {
    const trackerInstalled = await hasTrackerSchema(client);
    const events: ChangeEventRecord[] = [];
    if (trackerInstalled && params.rowPkText) {
      const res = await client.query<{
        id: string;
        occurred_at: Date;
        schema_name: string;
        table_name: string;
        op: 'INSERT' | 'UPDATE' | 'DELETE';
        row_pk: Record<string, unknown>;
        row_pk_text: string;
        source_kind: ChangeSource;
        changed_cols: string[];
        before_vals: Record<string, unknown> | null;
        after_vals: Record<string, unknown> | null;
        db_user: string;
        role_name: string;
        app_name: string;
        app_user_id: string | null;
        tx_id: string;
      }>(
        `SELECT id::text, occurred_at, schema_name, table_name, op, row_pk, row_pk_text,
                source_kind, changed_cols, before_vals, after_vals, db_user, role_name,
                app_name, app_user_id, tx_id::text
           FROM jd_inspector.change_events
          WHERE schema_name = $1 AND table_name = $2 AND row_pk_text = $3
          ORDER BY occurred_at DESC, id DESC
          LIMIT 100`,
        [params.schemaName, params.tableName, params.rowPkText],
      );
      for (const r of res.rows) {
        events.push({
          id: Number(r.id),
          occurredAt: r.occurred_at.toISOString(),
          schemaName: r.schema_name,
          tableName: r.table_name,
          op: r.op,
          rowPk: r.row_pk,
          rowPkText: r.row_pk_text,
          sourceKind: r.source_kind,
          changedCols: r.changed_cols ?? [],
          beforeVals: r.before_vals,
          afterVals: r.after_vals,
          dbUser: r.db_user,
          roleName: r.role_name,
          appName: r.app_name,
          appUserId: r.app_user_id,
          txId: r.tx_id,
        });
      }
    }

    // Also include audit.audit_events entries if present for single-ID rows
    const auditEvents: Array<Record<string, unknown>> = [];
    const hasAudit = await client.query<{ ok: boolean }>(`SELECT to_regclass('audit.audit_events') IS NOT NULL AS ok`);
    const idMatch = /^id=([^|]+)$/.exec(params.rowPkText);
    if (hasAudit.rows[0]?.ok && idMatch) {
      const entityType = `${params.schemaName}.${params.tableName}`;
      try {
        const aRes = await client.query(
          `SELECT id::text, occurred_at, actor_user_id::text, entity_type, entity_id, action, before, after, app
             FROM audit.audit_events
            WHERE entity_type IN ($1, $2) AND entity_id = $3
            ORDER BY occurred_at DESC
            LIMIT 30`,
          [entityType, params.tableName, idMatch[1]],
        );
        for (const a of aRes.rows) auditEvents.push(a);
      } catch {
        // Ignore if jd_readonly lacks audit.audit_events RLS SELECT privilege
      }
    }

    return { events, auditEvents };
  });
}

export async function getGlobalTimeline(params: {
  envId: EnvId;
  windowMinutes: number;
  sourceFilter?: ChangeSource | 'all';
  opFilter?: 'INSERT' | 'UPDATE' | 'DELETE' | 'all';
  schemaFilter?: string;
  excludeSessions?: boolean;
  limit?: number;
}): Promise<{ trackerInstalled: boolean; events: ChangeEventRecord[] }> {
  return withReadOnly(params.envId, async (client) => {
    const trackerInstalled = await hasTrackerSchema(client);
    if (!trackerInstalled) return { trackerInstalled: false, events: [] };

    const wheres = [`occurred_at >= now() - make_interval(mins => $1)`];
    const args: unknown[] = [Math.max(1, params.windowMinutes || 60)];

    if (params.excludeSessions) {
      wheres.push(`NOT (schema_name = 'iam' AND table_name = 'sessions' AND op = 'UPDATE')`);
    }

    if (params.sourceFilter && params.sourceFilter !== 'all') {
      args.push(params.sourceFilter);
      wheres.push(`source_kind = $${args.length}`);
    }
    if (params.opFilter && params.opFilter !== 'all') {
      args.push(params.opFilter);
      wheres.push(`op = $${args.length}`);
    }
    if (params.schemaFilter && params.schemaFilter !== 'all') {
      args.push(params.schemaFilter);
      wheres.push(`schema_name = $${args.length}`);
    }
    args.push(Math.min(300, Math.max(20, params.limit ?? 120)));

    const res = await client.query<{
      id: string;
      occurred_at: Date;
      schema_name: string;
      table_name: string;
      op: 'INSERT' | 'UPDATE' | 'DELETE';
      row_pk: Record<string, unknown>;
      row_pk_text: string;
      source_kind: ChangeSource;
      changed_cols: string[];
      before_vals: Record<string, unknown> | null;
      after_vals: Record<string, unknown> | null;
      db_user: string;
      role_name: string;
      app_name: string;
      app_user_id: string | null;
      tx_id: string;
    }>(
      `SELECT id::text, occurred_at, schema_name, table_name, op, row_pk, row_pk_text,
              source_kind, changed_cols, before_vals, after_vals, db_user, role_name,
              app_name, app_user_id, tx_id::text
         FROM jd_inspector.change_events
        WHERE ${wheres.join(' AND ')}
        ORDER BY occurred_at DESC, id DESC
        LIMIT $${args.length}`,
      args,
    );

    return {
      trackerInstalled: true,
      events: res.rows.map((r) => ({
        id: Number(r.id),
        occurredAt: r.occurred_at.toISOString(),
        schemaName: r.schema_name,
        tableName: r.table_name,
        op: r.op,
        rowPk: r.row_pk,
        rowPkText: r.row_pk_text,
        sourceKind: r.source_kind,
        changedCols: r.changed_cols ?? [],
        beforeVals: r.before_vals,
        afterVals: r.after_vals,
        dbUser: r.db_user,
        roleName: r.role_name,
        appName: r.app_name,
        appUserId: r.app_user_id,
        txId: r.tx_id,
      })),
    };
  });
}
