import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  loadProfiles,
  ROOT_DIR,
  testConnection,
  toSafeProfile,
  upsertProfile,
} from './connections.js';
import { getGlobalTimeline, getRowHistory, getTableRows, listSchemasAndTables } from './introspect.js';
import {
  attachSingleTable,
  getTrackerStatus,
  installTracker,
  readInstallSql,
  readUninstallSql,
  updateTrackerSettings,
} from './tracker.js';
import type { ChangeSource, ColorTab, EnvId, SslMode } from './types.js';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res: http.ServerResponse, data: unknown, status = 200): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(data));
}

function sendError(res: http.ServerResponse, err: unknown, status = 400): void {
  const message = err instanceof Error ? err.message : String(err);
  sendJson(res, { error: message }, status);
}

async function readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {} as T;
  return JSON.parse(raw) as T;
}

export async function startInspectorHttpServer(opts: { port?: number; distDir?: string } = {}): Promise<{
  server: http.Server;
  port: number;
  url: string;
}> {
  const requestedPort = opts.port ?? Number(process.env.INSPECTOR_API_PORT || 4188);
  const distDir = opts.distDir ?? path.join(ROOT_DIR, 'dist');

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const { pathname, searchParams } = reqUrl;
    const method = req.method || 'GET';

    if (method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      if (pathname === '/api/health') {
        sendJson(res, { ok: true, readOnlyBrowse: true, port: requestedPort });
        return;
      }

      if (pathname === '/api/connections' && method === 'GET') {
        const list = loadProfiles().map(toSafeProfile);
        sendJson(res, { connections: list });
        return;
      }

      if (pathname === '/api/connections' && method === 'POST') {
        const body = await readJsonBody<{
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
        }>(req);
        if (!body.id) {
          sendError(res, 'id is required', 400);
          return;
        }
        const saved = upsertProfile(body);
        sendJson(res, { connection: saved });
        return;
      }

      if (pathname === '/api/connections/test' && method === 'POST') {
        const body = await readJsonBody<{
          envId?: EnvId;
          connectionString?: string;
          host?: string;
          port?: number;
          database?: string;
          user?: string;
          password?: string;
          sslMode?: SslMode;
        }>(req);
        const result = await testConnection(body);
        sendJson(res, result, result.ok ? 200 : 400);
        return;
      }

      if (pathname === '/api/tables' && method === 'GET') {
        const envId = searchParams.get('env') || 'local';
        const windowMinutes = Number(searchParams.get('windowMinutes') || '60');
        const data = await listSchemasAndTables(envId, windowMinutes);
        sendJson(res, data);
        return;
      }

      if (pathname === '/api/table-rows' && method === 'GET') {
        const envId = searchParams.get('env') || 'local';
        const schemaName = searchParams.get('schema');
        const tableName = searchParams.get('table');
        if (!schemaName || !tableName) {
          sendError(res, 'schema and table are required', 400);
          return;
        }
        const data = await getTableRows({
          envId,
          schemaName,
          tableName,
          windowMinutes: Number(searchParams.get('windowMinutes') || '60'),
          tab: (searchParams.get('tab') as ColorTab) || 'all',
          page: Number(searchParams.get('page') || '1'),
          pageSize: Number(searchParams.get('pageSize') || '50'),
          search: searchParams.get('search') || undefined,
          sortCol: searchParams.get('sortCol') || undefined,
          sortDir: searchParams.get('sortDir') === 'asc' ? 'asc' : 'desc',
          ignoreTimestampNoise: searchParams.get('ignoreTs') === '1',
        });
        sendJson(res, data);
        return;
      }

      if (pathname === '/api/row-history' && method === 'GET') {
        const envId = searchParams.get('env') || 'local';
        const schemaName = searchParams.get('schema');
        const tableName = searchParams.get('table');
        const rowPkText = searchParams.get('pk') || '';
        if (!schemaName || !tableName) {
          sendError(res, 'schema and table are required', 400);
          return;
        }
        const data = await getRowHistory({ envId, schemaName, tableName, rowPkText });
        sendJson(res, data);
        return;
      }

      if (pathname === '/api/timeline' && method === 'GET') {
        const envId = searchParams.get('env') || 'local';
        const data = await getGlobalTimeline({
          envId,
          windowMinutes: Number(searchParams.get('windowMinutes') || '60'),
          sourceFilter: (searchParams.get('source') as ChangeSource | 'all') || 'all',
          opFilter: (searchParams.get('op') as 'INSERT' | 'UPDATE' | 'DELETE' | 'all') || 'all',
          schemaFilter: searchParams.get('schema') || 'all',
          excludeSessions: searchParams.get('excludeSessions') === '1',
          limit: Number(searchParams.get('limit') || '150'),
        });
        sendJson(res, data);
        return;
      }

      if (pathname === '/api/tracker/status' && method === 'GET') {
        const envId = searchParams.get('env') || 'local';
        const status = await getTrackerStatus(envId);
        sendJson(res, { status, installSql: readInstallSql(), uninstallSql: readUninstallSql() });
        return;
      }

      if (pathname === '/api/tracker/attach-table' && method === 'POST') {
        const body = await readJsonBody<{ envId: EnvId; schema: string; table: string }>(req);
        if (!body.schema || !body.table) {
          sendError(res, 'schema and table are required', 400);
          return;
        }
        const result = await attachSingleTable(body.envId || 'local', body.schema, body.table);
        sendJson(res, result);
        return;
      }

      if (pathname === '/api/tracker/install' && method === 'POST') {
        const body = await readJsonBody<{ envId: EnvId; confirm: boolean }>(req);
        if (!body.confirm) {
          sendError(res, 'Confirmation required to install tracker triggers', 400);
          return;
        }
        const result = await installTracker(body.envId || 'local');
        sendJson(res, result);
        return;
      }

      if (pathname === '/api/tracker/settings' && method === 'POST') {
        const body = await readJsonBody<{
          envId: EnvId;
          mysqlSyncRoles?: string[];
          mysqlSyncAppRegex?: string;
          manualAppRegex?: string;
          appRoles?: string[];
          appNameRegex?: string;
          retentionDays?: number;
        }>(req);
        const status = await updateTrackerSettings(body.envId || 'local', body);
        sendJson(res, { status });
        return;
      }

      // Serve built static frontend
      if (!pathname.startsWith('/api/') && fs.existsSync(distDir)) {
        const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
        let filePath = path.join(distDir, rel);
        if (!filePath.startsWith(distDir) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
          filePath = path.join(distDir, 'index.html');
        }
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, { 'content-type': MIME_TYPES[ext] || 'application/octet-stream' });
        fs.createReadStream(filePath).pipe(res);
        return;
      }

      sendJson(res, { error: 'Not found' }, 404);
    } catch (err) {
      sendError(res, err, 500);
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort;
  return { server, port: actualPort, url: `http://127.0.0.1:${actualPort}` };
}
