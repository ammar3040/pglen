import type {
  ChangeSource,
  ColorTab,
  EnvId,
  SafeConnectionProfile,
  SslMode,
  TableRowsResponse,
  TableSummary,
  TrackerStatus,
  ChangeEventRecord,
} from '../../server/types';

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'content-type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });
  const body = await res.json();
  if (!res.ok) {
    throw new Error(body?.error || `Request failed (${res.status})`);
  }
  return body as T;
}

export const api = {
  getConnections: () => apiFetch<{ connections: SafeConnectionProfile[] }>('/api/connections'),

  saveConnection: (input: {
    id: EnvId;
    label?: string;
    tier?: 'local' | 'staging' | 'live' | 'custom';
    connectionString?: string;
    host?: string;
    port?: number;
    database?: string;
    user?: string;
    password?: string;
    sslMode?: SslMode;
  }) =>
    apiFetch<{ connection: SafeConnectionProfile }>('/api/connections', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  testConnection: (input: {
    envId?: EnvId;
    connectionString?: string;
    host?: string;
    port?: number;
    database?: string;
    user?: string;
    password?: string;
    sslMode?: SslMode;
  }) =>
    apiFetch<{
      ok: boolean;
      version?: string;
      currentDatabase?: string;
      currentUser?: string;
      trackerInstalled?: boolean;
      error?: string;
    }>('/api/connections/test', {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  listTables: (env: EnvId, windowMinutes: number) =>
    apiFetch<{ trackerInstalled: boolean; tables: TableSummary[] }>(
      `/api/tables?env=${encodeURIComponent(env)}&windowMinutes=${windowMinutes}`,
    ),

  getTableRows: (params: {
    env: EnvId;
    schema: string;
    table: string;
    windowMinutes: number;
    tab: ColorTab;
    page: number;
    pageSize: number;
    search?: string;
    sortCol?: string;
    sortDir?: 'asc' | 'desc';
    ignoreTs?: boolean;
  }) => {
    const q = new URLSearchParams({
      env: params.env,
      schema: params.schema,
      table: params.table,
      windowMinutes: String(params.windowMinutes),
      tab: params.tab,
      page: String(params.page),
      pageSize: String(params.pageSize),
    });
    if (params.search) q.set('search', params.search);
    if (params.sortCol) q.set('sortCol', params.sortCol);
    if (params.sortDir) q.set('sortDir', params.sortDir);
    if (params.ignoreTs) q.set('ignoreTs', '1');
    return apiFetch<TableRowsResponse>(`/api/table-rows?${q.toString()}`);
  },

  getRowHistory: (env: EnvId, schema: string, table: string, pk: string) =>
    apiFetch<{ events: ChangeEventRecord[]; auditEvents: Array<Record<string, unknown>> }>(
      `/api/row-history?env=${encodeURIComponent(env)}&schema=${encodeURIComponent(schema)}&table=${encodeURIComponent(table)}&pk=${encodeURIComponent(pk)}`,
    ),

  getTimeline: (params: {
    env: EnvId;
    windowMinutes: number;
    source?: ChangeSource | 'all';
    op?: 'INSERT' | 'UPDATE' | 'DELETE' | 'all';
    schema?: string;
    excludeSessions?: boolean;
  }) => {
    const q = new URLSearchParams({
      env: params.env,
      windowMinutes: String(params.windowMinutes),
      source: params.source ?? 'all',
      op: params.op ?? 'all',
      schema: params.schema ?? 'all',
    });
    if (params.excludeSessions) q.set('excludeSessions', '1');
    return apiFetch<{ trackerInstalled: boolean; events: ChangeEventRecord[] }>(`/api/timeline?${q.toString()}`);
  },

  getTrackerStatus: (env: EnvId) =>
    apiFetch<{ status: TrackerStatus; installSql: string; uninstallSql: string }>(
      `/api/tracker/status?env=${encodeURIComponent(env)}`,
    ),

  attachTable: (envId: EnvId, schema: string, table: string) =>
    apiFetch<{ pkSpec: string; status: TrackerStatus }>('/api/tracker/attach-table', {
      method: 'POST',
      body: JSON.stringify({ envId, schema, table }),
    }),

  installTracker: (envId: EnvId) =>
    apiFetch<{ attachedCount: number; skippedCount: number; status: TrackerStatus }>('/api/tracker/install', {
      method: 'POST',
      body: JSON.stringify({ envId, confirm: true }),
    }),

  uninstallTracker: (envId: EnvId) =>
    apiFetch<{ status: TrackerStatus }>('/api/tracker/uninstall', {
      method: 'POST',
      body: JSON.stringify({ envId, confirm: true }),
    }),

  updateTrackerSettings: (input: {
    envId: EnvId;
    mysqlSyncRoles?: string[];
    mysqlSyncAppRegex?: string;
    manualAppRegex?: string;
    appRoles?: string[];
    appNameRegex?: string;
    retentionDays?: number;
  }) =>
    apiFetch<{ status: TrackerStatus }>('/api/tracker/settings', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
};
