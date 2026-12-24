import type { ChangeEventRecord, TableRowsResponse, TableSummary } from '../server/types';

/**
 * Clearly-labeled sample dataset shown ONLY when the user explicitly clicks
 * "Preview sample layout" on an unconfigured environment. Never rendered when
 * a real database connection is configured.
 */
const now = Date.now();
const iso = (minAgo: number) => new Date(now - minAgo * 60_000).toISOString();

export const SAMPLE_DB_NAME = 'sample_preview';

export const SAMPLE_TABLES: TableSummary[] = [
  {
    schemaName: 'public',
    tableName: 'users',
    fullName: 'public.users',
    estimatedRows: 1028,
    pkCols: ['id'],
    trackerAttached: true,
    recentInserts: 2,
    recentManualUpdates: 1,
    recentMysqlSync: 1,
    recentAppWrites: 1,
    recentDeletes: 1,
    totalRecentEvents: 6,
  },
  {
    schemaName: 'public',
    tableName: 'orders',
    fullName: 'public.orders',
    estimatedRows: 5012,
    pkCols: ['id'],
    trackerAttached: true,
    recentInserts: 1,
    recentManualUpdates: 1,
    recentMysqlSync: 0,
    recentAppWrites: 1,
    recentDeletes: 0,
    totalRecentEvents: 3,
  },
  {
    schemaName: 'iam',
    tableName: 'permissions',
    fullName: 'iam.permissions',
    estimatedRows: 118,
    pkCols: ['role', 'resource'],
    trackerAttached: true,
    recentInserts: 0,
    recentManualUpdates: 1,
    recentMysqlSync: 0,
    recentAppWrites: 0,
    recentDeletes: 0,
    totalRecentEvents: 1,
  },
  {
    schemaName: 'public',
    tableName: 'audit_notes',
    fullName: 'public.audit_notes',
    estimatedRows: 64,
    pkCols: ['id'],
    trackerAttached: false,
    recentInserts: 0,
    recentManualUpdates: 0,
    recentMysqlSync: 0,
    recentAppWrites: 0,
    recentDeletes: 0,
    totalRecentEvents: 0,
  },
];

const USER_COLS = [
  { name: 'id', dataType: 'integer', udtName: 'int4', nullable: false, isPk: true, isSensitive: false },
  { name: 'name', dataType: 'character varying', udtName: 'varchar', nullable: false, isPk: false, isSensitive: false },
  { name: 'email', dataType: 'character varying', udtName: 'varchar', nullable: false, isPk: false, isSensitive: false },
  { name: 'role', dataType: 'character varying', udtName: 'varchar', nullable: false, isPk: false, isSensitive: false },
  { name: 'status', dataType: 'character varying', udtName: 'varchar', nullable: false, isPk: false, isSensitive: false },
  { name: 'verified', dataType: 'boolean', udtName: 'bool', nullable: false, isPk: false, isSensitive: false },
  { name: 'last_login', dataType: 'timestamp with time zone', udtName: 'timestamptz', nullable: true, isPk: false, isSensitive: false },
];

const USER_ROWS: TableRowsResponse['rows'] = [
  {
    pkText: 'id=1028',
    pkObj: { id: 1028 },
    values: { id: 1028, name: 'Olivia Rhye', email: 'olivia@example.dev', role: 'admin', status: 'active', verified: true, last_login: iso(2) },
    rowHighlight: 'new_row',
    rowSourceKind: 'app_write',
    rowChangedAt: iso(2),
    changedCellCount: 0,
    changedCells: {},
  },
  {
    pkText: 'id=1027',
    pkObj: { id: 1027 },
    values: { id: 1027, name: 'Koray Okumus', email: 'koray@example.dev', role: 'editor', status: 'active', verified: true, last_login: iso(5) },
    rowHighlight: 'mysql_new_row',
    rowSourceKind: 'mysql_sync',
    rowChangedAt: iso(5),
    changedCellCount: 0,
    changedCells: {},
    mysqlOrigin: { legacyTable: 'legacy_users', legacyId: '8842' },
  },
  {
    pkText: 'id=1021',
    pkObj: { id: 1021 },
    values: { id: 1021, name: 'Phoenix Baker', email: 'phoenix@example.dev', role: 'admin', status: 'active', verified: true, last_login: iso(8) },
    rowHighlight: 'modified',
    rowSourceKind: 'manual_edit',
    rowChangedAt: iso(4),
    changedCellCount: 1,
    changedCells: {
      role: {
        col: 'role',
        sourceKind: 'manual_edit',
        op: 'UPDATE',
        occurredAt: iso(4),
        beforeVal: 'editor',
        afterVal: 'admin',
        dbUser: 'postgres',
        appName: 'psql',
      },
    },
  },
  {
    pkText: 'id=1017',
    pkObj: { id: 1017 },
    values: { id: 1017, name: 'Lana Steiner', email: 'lana@example.dev', role: 'editor', status: 'active', verified: true, last_login: iso(11) },
    rowHighlight: 'modified',
    rowSourceKind: 'mysql_sync',
    rowChangedAt: iso(9),
    changedCellCount: 1,
    changedCells: {
      email: {
        col: 'email',
        sourceKind: 'mysql_sync',
        op: 'UPDATE',
        occurredAt: iso(9),
        beforeVal: 'l.steiner@old.dev',
        afterVal: 'lana@example.dev',
        dbUser: 'dms_sync',
        appName: 'mysql-dms',
      },
    },
  },
  {
    pkText: 'id=1012',
    pkObj: { id: 1012 },
    values: { id: 1012, name: 'Drew Cano', email: 'drew@example.dev', role: 'editor', status: 'suspended', verified: false, last_login: iso(18) },
    rowHighlight: 'modified',
    rowSourceKind: 'app_write',
    rowChangedAt: iso(14),
    changedCellCount: 1,
    changedCells: {
      status: {
        col: 'status',
        sourceKind: 'app_write',
        op: 'UPDATE',
        occurredAt: iso(14),
        beforeVal: 'active',
        afterVal: 'suspended',
        dbUser: 'app_api',
        appName: 'core-api',
      },
    },
  },
  {
    pkText: 'id=1011',
    pkObj: { id: 1011 },
    values: { id: 1011, name: 'Demi Wilkinson', email: 'demi@example.dev', role: 'viewer', status: 'invited', verified: false, last_login: null },
    rowHighlight: 'none',
    rowSourceKind: null,
    rowChangedAt: null,
    changedCellCount: 0,
    changedCells: {},
  },
];

const DELETED_USER_ROWS: TableRowsResponse['rows'] = [
  {
    pkText: 'id=1025',
    pkObj: { id: 1025 },
    values: { id: 1025, name: 'Candice Wu', email: 'candice@example.dev', role: 'viewer', status: 'active', verified: false, last_login: iso(90) },
    rowHighlight: 'deleted',
    rowSourceKind: 'manual_edit',
    rowChangedAt: iso(6),
    changedCellCount: 7,
    changedCells: {},
  },
];

export const SAMPLE_TIMELINE: ChangeEventRecord[] = [
  {
    id: 1,
    occurredAt: iso(2),
    schemaName: 'public',
    tableName: 'users',
    op: 'INSERT',
    rowPk: { id: 1028 },
    rowPkText: 'id=1028',
    sourceKind: 'app_write',
    changedCols: ['id', 'name', 'email', 'role', 'status'],
    beforeVals: null,
    afterVals: { id: 1028, name: 'Olivia Rhye' },
    dbUser: 'app_api',
    roleName: 'app_api',
    appName: 'core-api',
    appUserId: null,
    txId: '4102',
  },
  {
    id: 2,
    occurredAt: iso(4),
    schemaName: 'public',
    tableName: 'users',
    op: 'UPDATE',
    rowPk: { id: 1021 },
    rowPkText: 'id=1021',
    sourceKind: 'manual_edit',
    changedCols: ['role'],
    beforeVals: { role: 'editor' },
    afterVals: { role: 'admin' },
    dbUser: 'postgres',
    roleName: 'postgres',
    appName: 'psql',
    appUserId: null,
    txId: '4101',
  },
  {
    id: 3,
    occurredAt: iso(9),
    schemaName: 'public',
    tableName: 'users',
    op: 'UPDATE',
    rowPk: { id: 1017 },
    rowPkText: 'id=1017',
    sourceKind: 'mysql_sync',
    changedCols: ['email'],
    beforeVals: { email: 'l.steiner@old.dev' },
    afterVals: { email: 'lana@example.dev' },
    dbUser: 'dms_sync',
    roleName: 'dms_sync',
    appName: 'mysql-dms',
    appUserId: null,
    txId: '4098',
  },
];

export function buildSampleTableRows(schema: string, table: string, tab: TableRowsResponse['tab']): TableRowsResponse {
  let rows = tab === 'deleted' ? DELETED_USER_ROWS : USER_ROWS;
  if (tab === 'new_row') rows = USER_ROWS.filter((r) => r.rowHighlight === 'new_row' || r.rowHighlight === 'mysql_new_row');
  if (tab === 'manual_edit') rows = USER_ROWS.filter((r) => r.rowSourceKind === 'manual_edit');
  if (tab === 'mysql_sync') rows = USER_ROWS.filter((r) => r.rowSourceKind === 'mysql_sync');
  if (tab === 'app_write') rows = USER_ROWS.filter((r) => r.rowSourceKind === 'app_write' && r.changedCellCount > 0);
  const isUntracked = table === 'audit_notes';
  return {
    schemaName: schema || 'public',
    tableName: table || 'users',
    pkCols: ['id'],
    columns: USER_COLS,
    trackerInstalled: true,
    trackerAttached: !isUntracked,
    relKind: 'r',
    windowMinutes: 60,
    tab,
    page: 1,
    pageSize: 50,
    totalRows: tab === 'all' ? USER_ROWS.length : rows.length,
    counts: {
      all: USER_ROWS.length,
      newRows: 2,
      manualUpdates: 1,
      mysqlSync: 2,
      appWrites: 1,
      deleted: 1,
    },
    rows,
  };
}
