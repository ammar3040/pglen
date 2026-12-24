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
  uninstallTracker,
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
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

const MAX_BODY_BYTES = 2 * 1024 * 1024;

class HttpError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

function parseIntParam(raw: string | null, fallback: number, min: number, max: number): number {
  if (raw === null || raw.trim() === '') return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function resolveStaticFile(distDir: string, pathname: string): string {
  const root = path.resolve(distDir);
  let decoded = pathname;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return path.join(root, 'index.html');
  }
  const rel = decoded === '/' ? 'index.html' : decoded.replace(/^[/\\]+/, '');
  const candidate = path.resolve(root, rel);
  const relativeToRoot = path.relative(root, candidate);
  if (
    relativeToRoot.startsWith('..') ||
    path.isAbsolute(relativeToRoot) ||
    !fs.existsSync(candidate) ||
    !fs.statSync(candidate).isFile()
  ) {
    return path.join(root, 'index.html');
  }
  return candidate;
}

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
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new HttpError('Request body too large', 413);
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {} as T;
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new HttpError('Invalid JSON request body', 400);
  }
}

export async function startInspectorHttpServer(opts: { port?: number; distDir?: string } = {}): Promise<{
  server: http.Server;
  port: number;
  url: string;
}> {
  const requestedPort = opts.port ?? Number(process.env.INSPECTOR_API_PORT || 4188);
  const distDir = path.resolve(opts.distDir ?? path.join(ROOT_DIR, 'dist'));
  let actualPort = requestedPort;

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
        sendJson(res, { ok: true, readOnlyBrowse: true, port: actualPort });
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
        const windowMinutes = parseIntParam(searchParams.get('windowMinutes'), 60, 1, 525_600);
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
          windowMinutes: parseIntParam(searchParams.get('windowMinutes'), 60, 1, 525_600),
          tab: (searchParams.get('tab') as ColorTab) || 'all',
          page: parseIntParam(searchParams.get('page'), 1, 1, 1_000_000),
          pageSize: parseIntParam(searchParams.get('pageSize'), 50, 10, 200),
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
          windowMinutes: parseIntParam(searchParams.get('windowMinutes'), 60, 1, 525_600),
          sourceFilter: (searchParams.get('source') as ChangeSource | 'all') || 'all',
          opFilter: (searchParams.get('op') as 'INSERT' | 'UPDATE' | 'DELETE' | 'all') || 'all',
          schemaFilter: searchParams.get('schema') || 'all',
          excludeSessions: searchParams.get('excludeSessions') === '1',
          limit: parseIntParam(searchParams.get('limit'), 150, 20, 300),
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

      if (pathname === '/api/tracker/uninstall' && method === 'POST') {
        const body = await readJsonBody<{ envId: EnvId; confirm: boolean }>(req);
        if (!body.confirm) {
          sendError(res, 'Confirmation required to uninstall tracker triggers', 400);
          return;
        }
        const result = await uninstallTracker(body.envId || 'local');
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
        const filePath = resolveStaticFile(distDir, pathname);
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
          'content-type': MIME_TYPES[ext] || 'application/octet-stream',
          'x-content-type-options': 'nosniff',
          'x-frame-options': 'SAMEORIGIN',
        });
        fs.createReadStream(filePath).pipe(res);
        return;
      }

      sendJson(res, { error: 'Not found' }, 404);
    } catch (err) {
      if (err instanceof HttpError) {
        sendError(res, err.message, err.status);
        return;
      }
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
  actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort;
  return { server, port: actualPort, url: `http://127.0.0.1:${actualPort}` };
}
