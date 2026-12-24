import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR, withMaintenanceWrite, withReadOnly } from './connections.js';
import type { EnvId, TrackerStatus } from './types.js';

const INSTALL_SQL_PATH = path.join(ROOT_DIR, 'sql', '001_jd_inspector_install.sql');
const UNINSTALL_SQL_PATH = path.join(ROOT_DIR, 'sql', '002_jd_inspector_uninstall.sql');

export function readInstallSql(): string {
  return fs.readFileSync(INSTALL_SQL_PATH, 'utf8');
}

export function readUninstallSql(): string {
  return fs.readFileSync(UNINSTALL_SQL_PATH, 'utf8');
}

const DOMAIN_FILTER_SQL = `
  c.relkind IN ('r', 'p')
  AND NOT c.relispartition
  AND n.nspname NOT IN ('pg_catalog', 'information_schema', 'pg_toast', 'jd_inspector', 'pglens', 'audit')
  AND n.nspname NOT LIKE 'pg_temp%'
  AND n.nspname NOT LIKE 'pg_toast%'
  AND NOT (n.nspname = 'public' AND c.relname IN (
    'schema_migrations',
    '_prisma_migrations',
    '__drizzle_migrations',
    'flyway_schema_history',
    'knex_migrations',
    'knex_migrations_lock',
    'sequelize_meta'
  ))
`;

export async function getTrackerStatus(envId: EnvId): Promise<TrackerStatus> {
  return withReadOnly(envId, async (client) => {
    const tblRes = await client.query<{ total_domain: string; attached: string }>(`
      SELECT
        count(*) FILTER (
          WHERE ${DOMAIN_FILTER_SQL}
        )::text AS total_domain,
        count(*) FILTER (
          WHERE ${DOMAIN_FILTER_SQL}
            AND EXISTS (
              SELECT 1 FROM pg_trigger tg
              WHERE tg.tgrelid = c.oid
                AND tg.tgname = 'trg_jd_inspector_track'
                AND NOT tg.tgisinternal
            )
        )::text AS attached
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
    `);

    const totalDomainTables = Number(tblRes.rows[0]?.total_domain ?? 0);
    const attachedTables = Number(tblRes.rows[0]?.attached ?? 0);

    const regRes = await client.query<{ ok: boolean }>(
      `SELECT to_regclass('jd_inspector.change_events') IS NOT NULL AS ok`,
    );
    const installed = regRes.rows[0]?.ok === true;
    if (!installed) {
      return {
        installed: false,
        attachedTables,
        totalDomainTables,
        totalEvents: 0,
        latestEventAt: null,
        settings: null,
        bySource: {},
      };
    }

    const evRes = await client.query<{ total_events: string; latest: Date | null }>(`
      SELECT count(*)::text AS total_events, max(occurred_at) AS latest
        FROM jd_inspector.change_events
    `);

    const srcRes = await client.query<{ source_kind: string; cnt: string }>(`
      SELECT source_kind, count(*)::text AS cnt
        FROM jd_inspector.change_events
       GROUP BY source_kind
    `);
    const bySource: Record<string, number> = {};
    for (const r of srcRes.rows) {
      bySource[r.source_kind] = Number(r.cnt);
    }

    const setRes = await client.query<{
      mysql_sync_roles: string[];
      mysql_sync_app_regex: string;
      manual_app_regex: string;
      app_roles: string[];
      app_name_regex: string;
      retention_days: number;
    }>(`SELECT * FROM jd_inspector.settings WHERE id = 1`);
    const s = setRes.rows[0];

    return {
      installed: true,
      attachedTables,
      totalDomainTables,
      totalEvents: Number(evRes.rows[0]?.total_events ?? 0),
      latestEventAt: evRes.rows[0]?.latest ? evRes.rows[0].latest.toISOString() : null,
      settings: s
        ? {
            mysqlSyncRoles: s.mysql_sync_roles,
            mysqlSyncAppRegex: s.mysql_sync_app_regex,
            manualAppRegex: s.manual_app_regex,
            appRoles: s.app_roles,
            appNameRegex: s.app_name_regex,
            retentionDays: s.retention_days,
          }
        : null,
      bySource,
    };
  });
}

export async function attachSingleTable(
  envId: EnvId,
  schemaName: string,
  tableName: string,
): Promise<{ pkSpec: string; status: TrackerStatus }> {
  const pkSpec = await withMaintenanceWrite(envId, async (client) => {
    const reg = await client.query<{ ok: boolean }>(
      `SELECT to_regprocedure('jd_inspector.attach_table(text,text)') IS NOT NULL AS ok`,
    );
    if (!reg.rows[0]?.ok) {
      throw new Error('Tracker is not installed yet. Open Setup Triggers and click "Install tracker" first.');
    }
    const r = await client.query<{ pk: string }>(
      `SELECT jd_inspector.attach_table($1, $2) AS pk`,
      [schemaName, tableName],
    );
    return r.rows[0]?.pk ?? 'unknown';
  });
  const status = await getTrackerStatus(envId);
  return { pkSpec, status };
}

export async function installTracker(envId: EnvId): Promise<{
  attachedCount: number;
  skippedCount: number;
  status: TrackerStatus;
}> {
  const sql = readInstallSql();
  const counts = await withMaintenanceWrite(envId, async (client) => {
    await client.query(sql);
    const r = await client.query<{ cnt: string }>(`
      SELECT count(*)::text AS cnt
        FROM pg_trigger t
        JOIN pg_class c ON c.oid = t.tgrelid
       WHERE t.tgname = 'trg_jd_inspector_track'
         AND NOT t.tgisinternal
         AND NOT c.relispartition
    `);
    const attachedCount = Number(r.rows[0]?.cnt ?? 0);
    return { attachedCount };
  });
  const status = await getTrackerStatus(envId);
  const skippedCount = Math.max(0, status.totalDomainTables - status.attachedTables);
  return { attachedCount: counts.attachedCount, skippedCount, status };
}

export async function uninstallTracker(envId: EnvId): Promise<{ status: TrackerStatus }> {
  const sql = readUninstallSql();
  await withMaintenanceWrite(envId, async (client) => {
    await client.query(sql);
  });
  const status = await getTrackerStatus(envId);
  return { status };
}

export async function updateTrackerSettings(
  envId: EnvId,
  input: {
    mysqlSyncRoles?: string[];
    mysqlSyncAppRegex?: string;
    manualAppRegex?: string;
    appRoles?: string[];
    appNameRegex?: string;
    retentionDays?: number;
  },
): Promise<TrackerStatus> {
  await withMaintenanceWrite(envId, async (client) => {
    for (const expression of [input.mysqlSyncAppRegex, input.manualAppRegex, input.appNameRegex]) {
      if (expression === undefined) continue;
      if (!expression.trim()) throw new Error('Source detection regex must not be empty.');
      await client.query('SELECT $1::text ~ $2::text', ['', expression]);
    }
    await client.query(
      `UPDATE jd_inspector.settings
          SET mysql_sync_roles     = coalesce($1, mysql_sync_roles),
              mysql_sync_app_regex = coalesce($2, mysql_sync_app_regex),
              manual_app_regex     = coalesce($3, manual_app_regex),
              app_roles            = coalesce($4, app_roles),
              app_name_regex       = coalesce($5, app_name_regex),
              retention_days       = coalesce($6, retention_days),
              updated_at           = now()
        WHERE id = 1`,
      [
        input.mysqlSyncRoles ?? null,
        input.mysqlSyncAppRegex ?? null,
        input.manualAppRegex ?? null,
        input.appRoles ?? null,
        input.appNameRegex ?? null,
        input.retentionDays ?? null,
      ],
    );
  });
  return getTrackerStatus(envId);
}
