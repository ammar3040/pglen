import type { ChangeEventRecord, ColumnMeta, TableRowsResponse, TableSummary } from '../server/types';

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
    relKind: 'r',
    isInternal: false,
    recentInserts: 2,
    recentManualUpdates: 1,
    recentMysqlSync: 2,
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
    relKind: 'r',
    isInternal: false,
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
    relKind: 'r',
    isInternal: false,
    recentInserts: 0,
    recentManualUpdates: 1,
    recentMysqlSync: 0,
    recentAppWrites: 0,
    recentDeletes: 0,
    totalRecentEvents: 1,
  },
  {
    schemaName: 'public',
    tableName: 'invoices',
    fullName: 'public.invoices',
    estimatedRows: 64,
    pkCols: ['id'],
    trackerAttached: false,
    relKind: 'r',
    isInternal: false,
    recentInserts: 0,
    recentManualUpdates: 0,
    recentMysqlSync: 0,
    recentAppWrites: 0,
    recentDeletes: 0,
    totalRecentEvents: 0,
  },
];

const USER_COLS: ColumnMeta[] = [
  { name: 'id', dataType: 'integer', udtName: 'int4', nullable: false, isPk: true, isSensitive: false },
  { name: 'name', dataType: 'character varying', udtName: 'varchar', nullable: false, isPk: false, isSensitive: false },
  { name: 'email', dataType: 'character varying', udtName: 'varchar', nullable: false, isPk: false, isSensitive: false },
  { name: 'role', dataType: 'character varying', udtName: 'varchar', nullable: false, isPk: false, isSensitive: false },
  { name: 'status', dataType: 'character varying', udtName: 'varchar', nullable: false, isPk: false, isSensitive: false },
  { name: 'verified', dataType: 'boolean', udtName: 'bool', nullable: false, isPk: false, isSensitive: false },
  { name: 'last_login', dataType: 'timestamp with time zone', udtName: 'timestamptz', nullable: true, isPk: false, isSensitive: false },
];

export const SAMPLE_PRIMARY_MODIFIED_ROW_PK = 'id=1021';

export const SAMPLE_USER_ROWS: TableRowsResponse['rows'] = [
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

const ORDER_COLS: ColumnMeta[] = [
  { name: 'id', dataType: 'bigint', udtName: 'int8', nullable: false, isPk: true, isSensitive: false },
  { name: 'order_no', dataType: 'text', udtName: 'text', nullable: false, isPk: false, isSensitive: false },
  { name: 'user_id', dataType: 'integer', udtName: 'int4', nullable: false, isPk: false, isSensitive: false },
  { name: 'total_usd', dataType: 'numeric(10,2)', udtName: 'numeric', nullable: false, isPk: false, isSensitive: false },
  { name: 'status', dataType: 'text', udtName: 'text', nullable: false, isPk: false, isSensitive: false },
  { name: 'updated_at', dataType: 'timestamp with time zone', udtName: 'timestamptz', nullable: false, isPk: false, isSensitive: false },
];

const ORDER_ROWS: TableRowsResponse['rows'] = [
  {
    pkText: 'id=5012',
    pkObj: { id: 5012 },
    values: { id: 5012, order_no: 'ORD-5012', user_id: 1028, total_usd: '249.00', status: 'paid', updated_at: iso(3) },
    rowHighlight: 'new_row',
    rowSourceKind: 'app_write',
    rowChangedAt: iso(3),
    changedCellCount: 0,
    changedCells: {},
  },
  {
    pkText: 'id=5009',
    pkObj: { id: 5009 },
    values: { id: 5009, order_no: 'ORD-5009', user_id: 1021, total_usd: '89.50', status: 'refunded', updated_at: iso(7) },
    rowHighlight: 'modified',
    rowSourceKind: 'manual_edit',
    rowChangedAt: iso(7),
    changedCellCount: 1,
    changedCells: {
      status: {
        col: 'status',
        sourceKind: 'manual_edit',
        op: 'UPDATE',
        occurredAt: iso(7),
        beforeVal: 'paid',
        afterVal: 'refunded',
        dbUser: 'postgres',
        appName: 'pgAdmin 4',
      },
    },
  },
  {
    pkText: 'id=5004',
    pkObj: { id: 5004 },
    values: { id: 5004, order_no: 'ORD-5004', user_id: 1017, total_usd: '120.00', status: 'shipped', updated_at: iso(19) },
    rowHighlight: 'modified',
    rowSourceKind: 'app_write',
    rowChangedAt: iso(19),
    changedCellCount: 1,
    changedCells: {
      status: {
        col: 'status',
        sourceKind: 'app_write',
        op: 'UPDATE',
        occurredAt: iso(19),
        beforeVal: 'processing',
        afterVal: 'shipped',
        dbUser: 'app_api',
        appName: 'core-api',
      },
    },
  },
];

const PERM_COLS: ColumnMeta[] = [
  { name: 'role', dataType: 'text', udtName: 'text', nullable: false, isPk: true, isSensitive: false },
  { name: 'resource', dataType: 'text', udtName: 'text', nullable: false, isPk: true, isSensitive: false },
  { name: 'can_read', dataType: 'boolean', udtName: 'bool', nullable: false, isPk: false, isSensitive: false },
  { name: 'can_write', dataType: 'boolean', udtName: 'bool', nullable: false, isPk: false, isSensitive: false },
];

const PERM_ROWS: TableRowsResponse['rows'] = [
  {
    pkText: 'role=editor|resource=billing',
    pkObj: { role: 'editor', resource: 'billing' },
    values: { role: 'editor', resource: 'billing', can_read: true, can_write: false },
    rowHighlight: 'modified',
    rowSourceKind: 'manual_edit',
    rowChangedAt: iso(12),
    changedCellCount: 1,
    changedCells: {
      can_write: {
        col: 'can_write',
        sourceKind: 'manual_edit',
        op: 'UPDATE',
        occurredAt: iso(12),
        beforeVal: true,
        afterVal: false,
        dbUser: 'postgres',
        appName: 'psql',
      },
    },
  },
  {
    pkText: 'role=admin|resource=billing',
    pkObj: { role: 'admin', resource: 'billing' },
    values: { role: 'admin', resource: 'billing', can_read: true, can_write: true },
    rowHighlight: 'none',
    rowSourceKind: null,
    rowChangedAt: null,
    changedCellCount: 0,
    changedCells: {},
  },
];

const INVOICE_COLS: ColumnMeta[] = [
  { name: 'id', dataType: 'integer', udtName: 'int4', nullable: false, isPk: true, isSensitive: false },
  { name: 'invoice_no', dataType: 'text', udtName: 'text', nullable: false, isPk: false, isSensitive: false },
  { name: 'amount_usd', dataType: 'numeric(10,2)', udtName: 'numeric', nullable: false, isPk: false, isSensitive: false },
  { name: 'paid', dataType: 'boolean', udtName: 'bool', nullable: false, isPk: false, isSensitive: false },
];

const INVOICE_ROWS: TableRowsResponse['rows'] = [
  {
    pkText: 'id=901',
    pkObj: { id: 901 },
    values: { id: 901, invoice_no: 'INV-0901', amount_usd: '490.00', paid: true },
    rowHighlight: 'none',
    rowSourceKind: null,
    rowChangedAt: null,
    changedCellCount: 0,
    changedCells: {},
  },
  {
    pkText: 'id=900',
    pkObj: { id: 900 },
    values: { id: 900, invoice_no: 'INV-0900', amount_usd: '199.00', paid: false },
    rowHighlight: 'none',
    rowSourceKind: null,
    rowChangedAt: null,
    changedCellCount: 0,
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
    occurredAt: iso(6),
    schemaName: 'public',
    tableName: 'users',
    op: 'DELETE',
    rowPk: { id: 1025 },
    rowPkText: 'id=1025',
    sourceKind: 'manual_edit',
    changedCols: ['id', 'name', 'email'],
    beforeVals: { id: 1025, name: 'Candice Wu', email: 'candice@example.dev' },
    afterVals: null,
    dbUser: 'postgres',
    roleName: 'postgres',
    appName: 'pgAdmin 4',
    appUserId: null,
    txId: '4100',
  },
  {
    id: 4,
    occurredAt: iso(7),
    schemaName: 'public',
    tableName: 'orders',
    op: 'UPDATE',
    rowPk: { id: 5009 },
    rowPkText: 'id=5009',
    sourceKind: 'manual_edit',
    changedCols: ['status'],
    beforeVals: { status: 'paid' },
    afterVals: { status: 'refunded' },
    dbUser: 'postgres',
    roleName: 'postgres',
    appName: 'pgAdmin 4',
    appUserId: null,
    txId: '4099',
  },
  {
    id: 5,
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
  {
    id: 6,
    occurredAt: iso(12),
    schemaName: 'iam',
    tableName: 'permissions',
    op: 'UPDATE',
    rowPk: { role: 'editor', resource: 'billing' },
    rowPkText: 'role=editor|resource=billing',
    sourceKind: 'manual_edit',
    changedCols: ['can_write'],
    beforeVals: { can_write: true },
    afterVals: { can_write: false },
    dbUser: 'postgres',
    roleName: 'postgres',
    appName: 'psql',
    appUserId: null,
    txId: '4097',
  },
];

function filterByTab(rows: TableRowsResponse['rows'], deletedRows: TableRowsResponse['rows'], tab: TableRowsResponse['tab']) {
  if (tab === 'deleted') return deletedRows;
  if (tab === 'new_row') return rows.filter((r) => r.rowHighlight === 'new_row' || r.rowHighlight === 'mysql_new_row');
  if (tab === 'manual_edit') return rows.filter((r) => r.rowSourceKind === 'manual_edit' && r.changedCellCount > 0);
  if (tab === 'mysql_sync') return rows.filter((r) => r.rowSourceKind === 'mysql_sync');
  if (tab === 'app_write') return rows.filter((r) => r.rowSourceKind === 'app_write' && r.changedCellCount > 0);
  return rows;
}

export function buildSampleTableRows(schema: string, table: string, tab: TableRowsResponse['tab']): TableRowsResponse {
  const key = `${schema || 'public'}.${table || 'users'}`;

  if (key === 'public.orders') {
    const rows = filterByTab(ORDER_ROWS, [], tab);
    return {
      schemaName: 'public',
      tableName: 'orders',
      pkCols: ['id'],
      columns: ORDER_COLS,
      trackerInstalled: true,
      trackerAttached: true,
      relKind: 'r',
      windowMinutes: 60,
      tab,
      page: 1,
      pageSize: 50,
      totalRows: rows.length,
      counts: { all: ORDER_ROWS.length, newRows: 1, manualUpdates: 1, mysqlSync: 0, appWrites: 1, deleted: 0 },
      rows,
    };
  }

  if (key === 'iam.permissions') {
    const rows = filterByTab(PERM_ROWS, [], tab);
    return {
      schemaName: 'iam',
      tableName: 'permissions',
      pkCols: ['role', 'resource'],
      columns: PERM_COLS,
      trackerInstalled: true,
      trackerAttached: true,
      relKind: 'r',
      windowMinutes: 60,
      tab,
      page: 1,
      pageSize: 50,
      totalRows: rows.length,
      counts: { all: PERM_ROWS.length, newRows: 0, manualUpdates: 1, mysqlSync: 0, appWrites: 0, deleted: 0 },
      rows,
    };
  }

  if (key === 'public.invoices') {
    const rows = filterByTab(INVOICE_ROWS, [], tab);
    return {
      schemaName: 'public',
      tableName: 'invoices',
      pkCols: ['id'],
      columns: INVOICE_COLS,
      trackerInstalled: true,
      trackerAttached: false,
      relKind: 'r',
      windowMinutes: 60,
      tab,
      page: 1,
      pageSize: 50,
      totalRows: rows.length,
      counts: { all: INVOICE_ROWS.length, newRows: 0, manualUpdates: 0, mysqlSync: 0, appWrites: 0, deleted: 0 },
      rows,
    };
  }

  const rows = filterByTab(SAMPLE_USER_ROWS, DELETED_USER_ROWS, tab);
  return {
    schemaName: 'public',
    tableName: 'users',
    pkCols: ['id'],
    columns: USER_COLS,
    trackerInstalled: true,
    trackerAttached: true,
    relKind: 'r',
    windowMinutes: 60,
    tab,
    page: 1,
    pageSize: 50,
    totalRows: tab === 'all' ? SAMPLE_USER_ROWS.length : rows.length,
    counts: { all: SAMPLE_USER_ROWS.length, newRows: 2, manualUpdates: 1, mysqlSync: 2, appWrites: 1, deleted: 1 },
    rows,
  };
}
