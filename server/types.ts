export type EnvId = 'local' | 'staging' | 'live' | string;

export type SslMode = 'disable' | 'require' | 'no-verify';

export type ChangeSource = 'mysql_sync' | 'manual_edit' | 'app_write' | 'unknown';

export type ColorTab =
  | 'all'
  | 'new_row'
  | 'manual_edit'
  | 'mysql_sync'
  | 'app_write'
  | 'deleted'
  | 'timeline';

export interface ConnectionProfile {
  id: EnvId;
  label: string;
  tier: 'local' | 'staging' | 'live' | 'custom';
  connectionString: string;
  sslMode: SslMode;
  readOnly: boolean;
}

export interface SafeConnectionProfile {
  id: EnvId;
  label: string;
  tier: 'local' | 'staging' | 'live' | 'custom';
  configured: boolean;
  maskedUrl: string;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  sslMode: SslMode;
  readOnly: boolean;
  trackerInstalled?: boolean;
}

export interface TableSummary {
  schemaName: string;
  tableName: string;
  fullName: string;
  estimatedRows: number;
  pkCols: string[];
  trackerAttached: boolean;
  relKind?: string;
  isInternal?: boolean;
  recentInserts: number;
  recentManualUpdates: number;
  recentMysqlSync: number;
  recentAppWrites: number;
  recentDeletes: number;
  totalRecentEvents: number;
}

export interface ColumnMeta {
  name: string;
  dataType: string;
  udtName: string;
  nullable: boolean;
  isPk: boolean;
  isSensitive: boolean;
}

export interface CellChangeInfo {
  col: string;
  sourceKind: ChangeSource | 'timestamp_fallback';
  op: 'INSERT' | 'UPDATE';
  occurredAt: string;
  beforeVal: unknown;
  afterVal: unknown;
  dbUser: string;
  appName: string;
  eventId?: number;
}

export interface AnnotatedRow {
  pkText: string;
  pkObj: Record<string, unknown>;
  values: Record<string, unknown>;
  rowHighlight: 'new_row' | 'mysql_new_row' | 'modified' | 'deleted' | 'none';
  rowSourceKind: ChangeSource | 'timestamp_fallback' | null;
  rowChangedAt: string | null;
  changedCellCount: number;
  changedCells: Record<string, CellChangeInfo>;
  mysqlOrigin?: {
    legacyTable: string;
    legacyId: string;
    importedAt?: string;
  } | null;
}

export interface ChangeEventRecord {
  id: number;
  occurredAt: string;
  schemaName: string;
  tableName: string;
  op: 'INSERT' | 'UPDATE' | 'DELETE';
  rowPk: Record<string, unknown>;
  rowPkText: string;
  sourceKind: ChangeSource;
  changedCols: string[];
  beforeVals: Record<string, unknown> | null;
  afterVals: Record<string, unknown> | null;
  dbUser: string;
  roleName: string;
  appName: string;
  appUserId: string | null;
  txId: string;
}

export interface TableRowsResponse {
  schemaName: string;
  tableName: string;
  pkCols: string[];
  columns: ColumnMeta[];
  trackerInstalled: boolean;
  trackerAttached: boolean;
  relKind?: string;
  windowMinutes: number;
  tab: ColorTab;
  page: number;
  pageSize: number;
  totalRows: number;
  isEstimatedCount?: boolean;
  counts: {
    all: number;
    newRows: number;
    manualUpdates: number;
    mysqlSync: number;
    appWrites: number;
    deleted: number;
  };
  rows: AnnotatedRow[];
  deletedEvents?: ChangeEventRecord[];
}

export interface TrackerStatus {
  installed: boolean;
  attachedTables: number;
  totalDomainTables: number;
  totalEvents: number;
  latestEventAt: string | null;
  settings: {
    mysqlSyncRoles: string[];
    mysqlSyncAppRegex: string;
    manualAppRegex: string;
    appRoles: string[];
    appNameRegex: string;
    retentionDays: number;
  } | null;
  bySource: Record<string, number>;
}
