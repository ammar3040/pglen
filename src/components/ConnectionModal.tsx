import { useEffect, useState } from 'react';
import { CheckCircle2, PlugZap, X, XCircle } from 'lucide-react';
import { api } from '../api/client';
import type { EnvId, SafeConnectionProfile, SslMode } from '../../server/types';

interface Props {
  connections: SafeConnectionProfile[];
  initialEnvId?: EnvId;
  onSaved: () => void;
  onClose: () => void;
}

function envColor(tier: SafeConnectionProfile['tier']): string {
  if (tier === 'live') return 'var(--env-live)';
  if (tier === 'staging') return 'var(--env-staging)';
  return 'var(--env-local)';
}

export function ConnectionModal({ connections, initialEnvId, onSaved, onClose }: Props) {
  const [selectedId, setSelectedId] = useState<EnvId>(initialEnvId ?? connections[0]?.id ?? 'local');
  const current = connections.find((c) => c.id === selectedId) ?? connections[0];

  const [mode, setMode] = useState<'fields' | 'url'>('fields');
  const [label, setLabel] = useState(current?.label ?? 'Staging IP');
  const [host, setHost] = useState(current?.host ?? '');
  const [port, setPort] = useState(String(current?.port ?? 5432));
  const [database, setDatabase] = useState(current?.database ?? 'jd');
  const [user, setUser] = useState(current?.user ?? 'jd');
  const [password, setPassword] = useState('');
  const [url, setUrl] = useState('');
  const [sslMode, setSslMode] = useState<SslMode>(current?.sslMode ?? 'no-verify');

  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; msg: string } | null>(null);

  const syncFormFromProfile = (found?: SafeConnectionProfile) => {
    setLabel(found?.label ?? selectedId);
    setHost(found?.host ?? '');
    setPort(String(found?.port ?? 5432));
    setDatabase(found?.database ?? 'jd');
    setUser(found?.user ?? 'jd');
    setPassword('');
    setUrl('');
    setSslMode(found?.sslMode ?? (found?.id === 'local' ? 'disable' : 'no-verify'));
    setTestResult(null);
  };

  useEffect(() => {
    syncFormFromProfile(current);
  }, [selectedId, current?.maskedUrl]);

  const handleUrlChange = (nextUrl: string) => {
    setUrl(nextUrl);
    try {
      const parsed = new URL(nextUrl.trim());
      const param = parsed.searchParams.get('sslmode')?.toLowerCase();
      if (param === 'disable') setSslMode('disable');
      else if (param === 'require' || param === 'verify-full' || param === 'verify-ca') {
        setSslMode('no-verify');
      }
    } catch {
      // user is still typing URL
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const pickEnv = (id: EnvId) => {
    const found = connections.find((c) => c.id === id);
    setSelectedId(id);
    syncFormFromProfile(found);
  };

  const buildPayload = (): {
    envId: EnvId;
    connectionString?: string;
    host?: string;
    port?: number;
    database?: string;
    user?: string;
    password?: string;
    sslMode: SslMode;
  } => {
    if (mode === 'url' && url.trim()) {
      return {
        envId: selectedId,
        connectionString: url.trim(),
        sslMode,
      };
    }
    if (host.trim() && database.trim() && user.trim()) {
      return {
        envId: selectedId,
        host: host.trim(),
        port: Number(port) || 5432,
        database: database.trim(),
        user: user.trim(),
        ...(password ? { password } : {}),
        sslMode,
      };
    }
    return { envId: selectedId, sslMode };
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await api.testConnection(buildPayload());
      setTestResult({
        ok: true,
        msg: `Connected to "${res.currentDatabase}" as "${res.currentUser}" · Tracker ${
          res.trackerInstalled ? 'installed' : 'not installed'
        }`,
      });
    } catch (err) {
      setTestResult({ ok: false, msg: err instanceof Error ? err.message : String(err) });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setTestResult(null);
    try {
      const payload = buildPayload();
      await api.saveConnection({
        id: selectedId,
        label,
        tier:
          selectedId === 'local'
            ? 'local'
            : selectedId === 'staging'
              ? 'staging'
              : selectedId === 'live'
                ? 'live'
                : 'custom',
        ...(payload.connectionString ? { connectionString: payload.connectionString } : {}),
        ...(payload.host
          ? {
              host: payload.host,
              port: payload.port,
              database: payload.database,
              user: payload.user,
              password: payload.password,
            }
          : {}),
        sslMode,
      });
      setTestResult({
        ok: true,
        msg: 'Saved connection profile locally (shared across web & Windows app).',
      });
      onSaved();
    } catch (err) {
      setTestResult({ ok: false, msg: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="overlay overlay-center" onClick={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label="Database connections"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-head">
          <div className="panel-title">Connections</div>
          <button type="button" className="btn btn-quiet btn-icon" onClick={onClose} aria-label="Close connections dialog">
            <X size={15} />
          </button>
        </div>

        <div className="panel-body">
          <div className="segmented" style={{ marginBottom: 14 }}>
            {connections.map((c) => (
              <button
                key={c.id}
                type="button"
                className={`seg-btn ${selectedId === c.id ? 'active' : ''}`}
                onClick={() => pickEnv(c.id)}
              >
                <span
                  className={`env-square ${c.configured ? '' : 'unconfigured'}`}
                  style={{ background: envColor(c.tier) }}
                />
                <span>{c.label}</span>
                <span className="muted" style={{ fontSize: 10 }}>
                  {c.configured ? '●' : '○'}
                </span>
              </button>
            ))}
          </div>

          <div className="card">
            <div className="card-header" style={{ flexWrap: 'wrap' }}>
              <div style={{ fontSize: 12, fontWeight: 400 }} className="muted">
                Saved:{' '}
                <span className="mono" style={{ color: 'var(--text-1)' }}>
                  {current?.configured ? current.maskedUrl : 'Not configured'}
                </span>
              </div>

              <div className="segmented">
                <button
                  type="button"
                  className={`seg-btn ${mode === 'fields' ? 'active' : ''}`}
                  onClick={() => setMode('fields')}
                >
                  Host / IP
                </button>
                <button
                  type="button"
                  className={`seg-btn ${mode === 'url' ? 'active' : ''}`}
                  onClick={() => setMode('url')}
                >
                  Full URL
                </button>
              </div>
            </div>

            <div style={{ display: 'grid', gap: 10 }}>
              <label className="form-label">
                <span>Display Label</span>
                <input className="text-input" value={label} onChange={(e) => setLabel(e.target.value)} />
              </label>

              {mode === 'fields' ? (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: '2fr 100px', gap: 10 }}>
                    <label className="form-label">
                      <span>PostgreSQL Host / IP Address</span>
                      <input
                        className="text-input mono"
                        placeholder={
                          selectedId === 'local' ? '127.0.0.1' : 'e.g. 10.0.1.25 or db.example.com'
                        }
                        value={host}
                        onChange={(e) => setHost(e.target.value)}
                      />
                    </label>
                    <label className="form-label">
                      <span>Port</span>
                      <input
                        className="text-input mono"
                        value={port}
                        onChange={(e) => setPort(e.target.value)}
                      />
                    </label>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
                    <label className="form-label">
                      <span>Database</span>
                      <input
                        className="text-input mono"
                        value={database}
                        onChange={(e) => setDatabase(e.target.value)}
                      />
                    </label>
                    <label className="form-label">
                      <span>Username</span>
                      <input
                        className="text-input mono"
                        value={user}
                        onChange={(e) => setUser(e.target.value)}
                      />
                    </label>
                    <label className="form-label">
                      <span>
                        Password {current?.configured ? '(blank keeps current)' : ''}
                      </span>
                      <input
                        className="text-input mono"
                        type="password"
                        placeholder="••••••••"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                      />
                    </label>
                  </div>
                </>
              ) : (
                <label className="form-label">
                  <span>PostgreSQL Connection URL (read-only role recommended for Staging/Live)</span>
                  <input
                    className="text-input mono"
                    type="password"
                    placeholder="postgresql://readonly_user:password@IP:5432/jd?sslmode=require"
                    value={url}
                    onChange={(e) => handleUrlChange(e.target.value)}
                  />
                </label>
              )}

              <label className="form-label">
                <span>SSL Mode</span>
                <select
                  className="select-input"
                  value={sslMode}
                  onChange={(e) => setSslMode(e.target.value as SslMode)}
                >
                  <option value="no-verify">Require SSL (Cloud/RDS self-signed ok)</option>
                  <option value="require">Require SSL (Strict CA verify)</option>
                  <option value="disable">Disable SSL (Local IP / Private LAN)</option>
                </select>
              </label>
            </div>

            {testResult && (
              <div className={`alert-note ${testResult.ok ? 'alert-ok' : 'alert-err'}`}>
                {testResult.ok ? <CheckCircle2 size={14} /> : <XCircle size={14} />}
                <span>{testResult.msg}</span>
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
              <button type="button" className="btn" onClick={handleTest} disabled={testing}>
                <PlugZap size={13} /> {testing ? 'Testing…' : 'Test connection'}
              </button>
              <button type="button" className="btn btn-primary" onClick={handleSave} disabled={saving}>
                {saving ? 'Saving…' : 'Save profile'}
              </button>
            </div>
          </div>

          <div className="muted" style={{ fontSize: 11 }}>
            Saved locally in `jd-db-inspector/data/connections.json` (git-ignored) and shared between the Windows desktop app and web inspector. Passwords are never returned to the UI.
          </div>
        </div>
      </div>
    </div>
  );
}
