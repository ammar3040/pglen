import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import type { ConnectionProfile, EnvId, SafeConnectionProfile, SslMode } from './types.js';

const THIS_DIR = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = process.env.JD_INSPECTOR_ROOT_DIR || path.resolve(THIS_DIR, '..');
const DATA_DIR = process.env.JD_INSPECTOR_DATA_DIR || path.join(ROOT_DIR, 'data');
const CONNECTIONS_FILE = path.join(DATA_DIR, 'connections.json');

const pools = new Map<string, pg.Pool>();

function loadEnvFile(): Record<string, string> {
  const candidates = [
    path.join(ROOT_DIR, '.env'),
    path.resolve(ROOT_DIR, '..', 'jd-v2', 'config', 'env', 'development', 'database.env'),
  ];
  const out: Record<string, string> = {};
  for (const envPath of candidates) {
    if (!fs.existsSync(envPath)) continue;
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      if (!(key in out) && val) out[key] = val;
    }
  }
  return out;
}

function defaultProfiles(): ConnectionProfile[] {
  const env = loadEnvFile();
  const localUrl = process.env.LOCAL_DATABASE_URL || env.LOCAL_DATABASE_URL || env.DATABASE_URL || '';
  const stagingUrl = process.env.STAGING_DATABASE_URL || env.STAGING_DATABASE_URL || '';
  const liveUrl = process.env.LIVE_DATABASE_URL || env.LIVE_DATABASE_URL || '';

  return [
    {
      id: 'local',
      label: 'Local Dev IP',
      tier: 'local',
      connectionString: localUrl,
      sslMode: 'disable',
      readOnly: true,
    },
    {
      id: 'staging',
      label: 'Staging IP',
      tier: 'staging',
      connectionString: stagingUrl,
      sslMode: 'no-verify',
      readOnly: true,
    },
    {
      id: 'live',
      label: 'Live / Prod IP',
      tier: 'live',
      connectionString: liveUrl,
      sslMode: 'no-verify',
      readOnly: true,
    },
  ];
}

export function loadProfiles(): ConnectionProfile[] {
  const defaults = defaultProfiles();
  if (!fs.existsSync(CONNECTIONS_FILE)) {
    return defaults;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(CONNECTIONS_FILE, 'utf8')) as ConnectionProfile[];
    if (!Array.isArray(parsed) || parsed.length === 0) return defaults;
    const byId = new Map(parsed.map((p) => [p.id, p]));
    for (const d of defaults) {
      const existing = byId.get(d.id);
      if (!existing) {
        byId.set(d.id, d);
      } else if (!existing.connectionString && d.connectionString) {
        existing.connectionString = d.connectionString;
      }
    }
    return Array.from(byId.values());
  } catch {
    return defaults;
  }
}

export function saveProfiles(profiles: ConnectionProfile[]): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(CONNECTIONS_FILE, JSON.stringify(profiles, null, 2), 'utf8');
}

export function buildConnectionString(input: {
  host: string;
  port?: number;
  database: string;
  user: string;
  password?: string;
}): string {
  const host = input.host.trim();
  const port = input.port || 5432;
  const db = input.database.trim().replace(/^\/+/, '');
  const user = encodeURIComponent(input.user.trim());
  const pass = input.password ? `:${encodeURIComponent(input.password)}` : '';
  return `postgresql://${user}${pass}@${host}:${port}/${db}`;
}

export function maskConnectionUrl(urlStr: string): {
  maskedUrl: string;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
} {
  if (!urlStr) return { maskedUrl: '' };
  try {
    const u = new URL(urlStr);
    const user = decodeURIComponent(u.username || '');
    const host = u.hostname;
    const port = u.port ? Number(u.port) : 5432;
    const database = u.pathname.replace(/^\//, '');
    const maskedAuth = user ? `${user}${u.password ? ':****' : ''}@` : '';
    return {
      maskedUrl: `${u.protocol}//${maskedAuth}${host}:${port}/${database}`,
      host,
      port,
      database,
      user,
    };
  } catch {
    return { maskedUrl: 'invalid-url' };
  }
}

export function toSafeProfile(p: ConnectionProfile): SafeConnectionProfile {
  const info = maskConnectionUrl(p.connectionString);
  return {
    id: p.id,
    label: p.label,
    tier: p.tier,
    configured: Boolean(p.connectionString.trim()),
    maskedUrl: info.maskedUrl,
    host: info.host,
    port: info.port,
    database: info.database,
    user: info.user,
    sslMode: p.sslMode,
    readOnly: true,
  };
}

export function getProfile(envId: EnvId): ConnectionProfile {
  const found = loadProfiles().find((p) => p.id === envId);
  if (!found) throw new Error(`Unknown environment "${envId}"`);
  if (!found.connectionString.trim()) {
    throw new Error(`Environment "${found.label}" has no PostgreSQL IP/URL configured yet`);
  }
  return found;
}

function validateConnectionString(urlStr: string): string {
  let parsed: URL;
  try {
    parsed = new URL(urlStr);
  } catch {
    throw new Error('Invalid PostgreSQL URL format. Expected postgresql://user:pass@host:5432/database');
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error('PostgreSQL URL must start with postgres:// or postgresql://');
  }
  if (!parsed.hostname) {
    throw new Error('PostgreSQL URL is missing a host or IP address');
  }
  return urlStr;
}

export function resolveInputConnectionString(input: {
  envId?: EnvId;
  connectionString?: string;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string;
}): string {
  if (input.connectionString?.trim()) {
    return validateConnectionString(input.connectionString.trim());
  }
  if (input.host?.trim() && input.database?.trim() && input.user?.trim()) {
    // If password left blank on edit, preserve saved password from existing profile with same envId
    let pwd = input.password;
    if (!pwd && input.envId) {
      const existing = loadProfiles().find((p) => p.id === input.envId);
      if (existing?.connectionString) {
        try {
          pwd = decodeURIComponent(new URL(existing.connectionString).password || '');
        } catch {
          // ignore
        }
      }
    }
    return buildConnectionString({
      host: input.host,
      port: input.port,
      database: input.database,
      user: input.user,
      password: pwd,
    });
  }
  return '';
}

export function upsertProfile(input: {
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
}): SafeConnectionProfile {
  const profiles = loadProfiles();
  const idx = profiles.findIndex((p) => p.id === input.id);
  const existing = idx >= 0 ? profiles[idx] : null;
  const resolved = resolveInputConnectionString({ ...input, envId: input.id });

  const next: ConnectionProfile = {
    id: input.id,
    label: input.label?.trim() || existing?.label || input.id,
    tier: input.tier || existing?.tier || 'custom',
    connectionString: resolved || existing?.connectionString || '',
    sslMode: input.sslMode || existing?.sslMode || 'no-verify',
    readOnly: true,
  };
  if (idx >= 0) {
    profiles[idx] = next;
  } else {
    profiles.push(next);
  }
  saveProfiles(profiles);
  const oldPool = pools.get(input.id);
  if (oldPool) {
    pools.delete(input.id);
    void oldPool.end().catch(() => undefined);
  }
  return toSafeProfile(next);
}

function resolveSslOption(connectionString: string, fallbackMode: SslMode): false | { rejectUnauthorized: boolean } {
  let effective: SslMode = fallbackMode;
  try {
    const u = new URL(connectionString);
    const param = u.searchParams.get('sslmode')?.toLowerCase();
    if (param === 'disable') effective = 'disable';
    else if (param === 'no-verify' || param === 'prefer' || param === 'allow') effective = 'no-verify';
    else if (param === 'require' || param === 'verify-ca' || param === 'verify-full') {
      // Preserve explicit no-verify if user chose it for self-signed RDS/VPS certs
      effective = fallbackMode === 'no-verify' && param === 'require' ? 'no-verify' : 'require';
    }
  } catch {
    // ignore URL parse error; fallbackMode applies
  }
  if (effective === 'disable') return false;
  if (effective === 'no-verify') return { rejectUnauthorized: false };
  return { rejectUnauthorized: true };
}

function formatConnectionError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (/does not support SSL/i.test(raw)) {
    return `${raw} — Tip: Switch SSL Mode to "Disable SSL" and test again.`;
  }
  if (/self[- ]signed certificate|unable to verify/i.test(raw)) {
    return `${raw} — Tip: Switch SSL Mode to "Require SSL (self-signed ok)" and test again.`;
  }
  if (/ECONNREFUSED|ETIMEDOUT|timeout/i.test(raw)) {
    return `${raw} — Check host/IP, port, firewall, or VPN access for this database.`;
  }
  return raw;
}

function stripSslModeParam(connectionString: string): string {
  try {
    const u = new URL(connectionString);
    u.searchParams.delete('sslmode');
    return u.toString();
  } catch {
    return connectionString;
  }
}

export function getPool(envId: EnvId): pg.Pool {
  const existing = pools.get(envId);
  if (existing) return existing;

  const profile = getProfile(envId);
  const ssl = resolveSslOption(profile.connectionString, profile.sslMode);

  const pool = new pg.Pool({
    connectionString: stripSslModeParam(profile.connectionString),
    max: 3,
    idleTimeoutMillis: 15_000,
    connectionTimeoutMillis: 8_000,
    statement_timeout: 12_000,
    application_name: 'jd-db-inspector',
    ssl,
  });
  pool.on('error', (err) => {
    console.warn(`[PgLens] Idle pool error (${envId}):`, err.message);
  });
  pools.set(envId, pool);
  return pool;
}

export async function testConnection(input: {
  envId?: EnvId;
  connectionString?: string;
  host?: string;
  port?: number;
  database?: string;
  user?: string;
  password?: string;
  sslMode?: SslMode;
}): Promise<{
  ok: boolean;
  version?: string;
  currentDatabase?: string;
  currentUser?: string;
  trackerInstalled?: boolean;
  error?: string;
}> {
  let pool: pg.Pool;
  let temp = false;
  let resolved: string;
  try {
    resolved = resolveInputConnectionString(input);
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }

  if (resolved) {
    const sslMode = input.sslMode ?? 'no-verify';
    pool = new pg.Pool({
      connectionString: stripSslModeParam(resolved),
      max: 1,
      connectionTimeoutMillis: 8_000,
      statement_timeout: 8_000,
      application_name: 'jd-db-inspector-test',
      ssl: resolveSslOption(resolved, sslMode),
    });
    pool.on('error', () => {
      // Prevent unhandled error event if temp connection drops mid-test
    });
    temp = true;
  } else if (input.envId) {
    pool = getPool(input.envId);
  } else {
    return { ok: false, error: 'Provide Host/IP details or PostgreSQL URL' };
  }

  try {
    const res = await pool.query<{
      version: string;
      db: string;
      usr: string;
      has_tracker: boolean;
    }>(`
      SELECT
        version() AS version,
        current_database() AS db,
        current_user AS usr,
        to_regclass('jd_inspector.change_events') IS NOT NULL AS has_tracker
    `);
    const row = res.rows[0];
    return {
      ok: true,
      version: row?.version,
      currentDatabase: row?.db,
      currentUser: row?.usr,
      trackerInstalled: row?.has_tracker ?? false,
    };
  } catch (err) {
    return { ok: false, error: formatConnectionError(err) };
  } finally {
    if (temp) await pool.end().catch(() => undefined);
  }
}

export async function withReadOnly<T>(envId: EnvId, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const pool = getPool(envId);
  const client = await pool.connect();
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await client.query(`SET LOCAL statement_timeout = '12000'`);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function withMaintenanceWrite<T>(envId: EnvId, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const pool = getPool(envId);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SET LOCAL statement_timeout = '30000'`);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function closeAllPools(): Promise<void> {
  const all = Array.from(pools.values());
  pools.clear();
  await Promise.all(all.map((p) => p.end().catch(() => undefined)));
}
