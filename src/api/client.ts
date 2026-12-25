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
import { isTauriRuntime, tauriInvoke } from '../tauri-bridge';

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
  getConnections: async () => {
    if (isTauriRuntime()) {
      const connections = await tauriInvoke<SafeConnectionProfile[]>('get_connections');
      return { connections };
    }
    return apiFetch<{ connections: SafeConnectionProfile[] }>('/api/connections');
  },

  saveConnection: async (input: {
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
  }) => {
    if (isTauriRuntime()) {
      const connection = await tauriInvoke<SafeConnectionProfile>('save_connection', { input });
      return { connection };
    }
    return apiFetch<{ connection: SafeConnectionProfile }>('/api/connections', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  testConnection: async (input: {
    envId?: EnvId;
    connectionString?: string;
    host?: string;
    port?: number;
    database?: string;
    user?: string;
    password?: string;
    sslMode?: SslMode;
  }) => {
    if (isTauriRuntime()) {
      return tauriInvoke<{
        ok: boolean;
        version?: string;
        currentDatabase?: string;
        currentUser?: string;
        trackerInstalled?: boolean;
        error?: string;
      }>('test_connection', { input });
    }
    return apiFetch<{
      ok: boolean;
      version?: string;
      currentDatabase?: string;
      currentUser?: string;
      trackerInstalled?: boolean;
      error?: string;
    }>('/api/connections/test', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  listTables: async (env: EnvId, windowMinutes: number) => {
    if (isTauriRuntime()) {
      return tauriInvoke<{ trackerInstalled: boolean; tables: TableSummary[] }>('list_tables', {
        env,
        windowMinutes,
      });
    }
    return apiFetch<{ trackerInstalled: boolean; tables: TableSummary[] }>(
      `/api/tables?env=${encodeURIComponent(env)}&windowMinutes=${windowMinutes}`,
    );
  },

  getTableRows: async (params: {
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
    if (isTauriRuntime()) {
      return tauriInvoke<TableRowsResponse>('get_table_rows', { params });
    }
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

  getRowHistory: async (env: EnvId, schema: string, table: string, pk: string) => {
    if (isTauriRuntime()) {
      return tauriInvoke<{ events: ChangeEventRecord[]; auditEvents: Array<Record<string, unknown>> }>(
        'get_row_history',
        { env, schema, table, pk },
      );
    }
    return apiFetch<{ events: ChangeEventRecord[]; auditEvents: Array<Record<string, unknown>> }>(
      `/api/row-history?env=${encodeURIComponent(env)}&schema=${encodeURIComponent(schema)}&table=${encodeURIComponent(table)}&pk=${encodeURIComponent(pk)}`,
    );
  },

  getTimeline: async (params: {
    env: EnvId;
    windowMinutes: number;
    source?: ChangeSource | 'all';
    op?: 'INSERT' | 'UPDATE' | 'DELETE' | 'all';
    schema?: string;
    excludeSessions?: boolean;
  }) => {
    if (isTauriRuntime()) {
      return tauriInvoke<{ trackerInstalled: boolean; events: ChangeEventRecord[] }>('get_timeline', {
        params,
      });
    }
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

  getTrackerStatus: async (env: EnvId) => {
    if (isTauriRuntime()) {
      return tauriInvoke<{ status: TrackerStatus; installSql: string; uninstallSql: string }>(
        'get_tracker_status',
        { env },
      );
    }
    return apiFetch<{ status: TrackerStatus; installSql: string; uninstallSql: string }>(
      `/api/tracker/status?env=${encodeURIComponent(env)}`,
    );
  },

  attachTable: async (envId: EnvId, schema: string, table: string) => {
    if (isTauriRuntime()) {
      return tauriInvoke<{ pkSpec: string; status: TrackerStatus }>('attach_table', {
        envId,
        schema,
        table,
      });
    }
    return apiFetch<{ pkSpec: string; status: TrackerStatus }>('/api/tracker/attach-table', {
      method: 'POST',
      body: JSON.stringify({ envId, schema, table }),
    });
  },

  installTracker: async (envId: EnvId) => {
    if (isTauriRuntime()) {
      return tauriInvoke<{ attachedCount: number; skippedCount: number; status: TrackerStatus }>(
        'install_tracker',
        { envId, confirm: true },
      );
    }
    return apiFetch<{ attachedCount: number; skippedCount: number; status: TrackerStatus }>(
      '/api/tracker/install',
      {
        method: 'POST',
        body: JSON.stringify({ envId, confirm: true }),
      },
    );
  },

  uninstallTracker: async (envId: EnvId) => {
    if (isTauriRuntime()) {
      const status = await tauriInvoke<TrackerStatus>('uninstall_tracker', {
        envId,
        confirm: true,
      });
      return { status };
    }
    return apiFetch<{ status: TrackerStatus }>('/api/tracker/uninstall', {
      method: 'POST',
      body: JSON.stringify({ envId, confirm: true }),
    });
  },

  updateTrackerSettings: async (input: {
    envId: EnvId;
    mysqlSyncRoles?: string[];
    mysqlSyncAppRegex?: string;
    manualAppRegex?: string;
    appRoles?: string[];
    appNameRegex?: string;
    retentionDays?: number;
  }) => {
    if (isTauriRuntime()) {
      const status = await tauriInvoke<TrackerStatus>('update_tracker_settings', { input });
      return { status };
    }
    return apiFetch<{ status: TrackerStatus }>('/api/tracker/settings', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
};
