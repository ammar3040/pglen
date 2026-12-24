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

export function ConnectionModal({ connections, initialEnvId, onSaved, onClose }: Props) {
  const [selectedId, setSelectedId] = useState<EnvId>(initialEnvId ?? connections[0]?.id ?? 'local');
  const current = connections.find((c) => c.id === selectedId) ?? connections[0];

  const [mode, setMode] = useState<'fields' | 'url'>('fields');
  const [label, setLabel] = useState(current?.label ?? 'Staging');
  const [host, setHost] = useState(current?.host ?? '');
  const [port, setPort] = useState(String(current?.port ?? 5432));
  const [database, setDatabase] = useState(current?.database ?? '');
  const [user, setUser] = useState(current?.user ?? '');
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
    setDatabase(found?.database ?? '');
    setUser(found?.user ?? '');
    setPassword('');
    setUrl('');
    setSslMode(found?.sslMode ?? (found?.id === 'local' ? 'disable' : 'no-verify'));
    setTestResult(null);
  };

  useEffect(() => {
    syncFormFromProfile(current);
  }, [selectedId, current?.maskedUrl]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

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
      // still typing
    }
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
      return { envId: selectedId, connectionString: url.trim(), sslMode };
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
        msg: 'Connection saved locally on this computer.',
      });
      onSaved();
    } catch (err) {
      setTestResult({ ok: false, msg: err instanceof Error ? err.message : String(err) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="overlay" onClick={onClose}>
      <div
        className="dialog-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="connHeading"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="d-head">
          <div>
            <span className="brace">
              {'{ Connections '}
              <i>{'}_'}</i>
            </span>
            <h2 id="connHeading">Your three environments</h2>
            <p>
              Enter a host/IP or paste a PostgreSQL connection URL. Details stay on this computer and passwords are never returned to the UI.
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close connections">
            <X size={16} />
          </button>
        </div>

        <div className="d-body">
          <div className="envs" style={{ marginLeft: 0, marginBottom: 14, width: 'fit-content' }}>
            {connections.map((c) => {
              const tier = c.tier === 'live' ? 'live' : c.tier === 'staging' ? 'staging' : 'local';
              return (
                <button
                  key={c.id}
                  type="button"
                  aria-pressed={selectedId === c.id}
                  onClick={() => {
                    setSelectedId(c.id);
                    syncFormFromProfile(c);
                  }}
                >
                  <i className={`dot ${tier}${c.configured ? '' : ' unconfigured'}`} />
                  <span>{c.label}</span>
                </button>
              );
            })}
          </div>

          <div className="env-card active">
            <div className="top" style={{ marginBottom: 12 }}>
              <span style={{ fontSize: 12.5 }} className="muted">
                Saved:{' '}
                <code style={{ color: 'var(--fg)' }}>
                  {current?.configured ? current.maskedUrl : 'Not configured'}
                </code>
              </span>
              <span className="seg" style={{ marginLeft: 'auto' }}>
                <button
                  type="button"
                  aria-pressed={mode === 'fields'}
                  onClick={() => setMode('fields')}
                >
                  Host / IP
                </button>
                <button
                  type="button"
                  aria-pressed={mode === 'url'}
                  onClick={() => setMode('url')}
                >
                  Full URL
                </button>
              </span>
            </div>

            <div className="form-grid">
              <label className="form-label">
                <span>Display Label</span>
                <input className="field-input" value={label} onChange={(e) => setLabel(e.target.value)} />
              </label>

              {mode === 'fields' ? (
                <>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 110px', gap: 10 }}>
                    <label className="form-label">
                      <span>PostgreSQL Host / IP Address</span>
                      <input
                        className="field-input mono"
                        placeholder={selectedId === 'local' ? '127.0.0.1' : '10.0.1.25 or db.example.com'}
                        value={host}
                        onChange={(e) => setHost(e.target.value)}
                      />
                    </label>
                    <label className="form-label">
                      <span>Port</span>
                      <input
                        className="field-input mono"
                        value={port}
                        onChange={(e) => setPort(e.target.value)}
                      />
                    </label>
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 10 }}>
                    <label className="form-label">
                      <span>Database</span>
                      <input
                        className="field-input mono"
                        value={database}
                        onChange={(e) => setDatabase(e.target.value)}
                      />
                    </label>
                    <label className="form-label">
                      <span>Username</span>
                      <input
                        className="field-input mono"
                        value={user}
                        onChange={(e) => setUser(e.target.value)}
                      />
                    </label>
                    <label className="form-label">
                      <span>Password {current?.configured ? '(blank keeps)' : ''}</span>
                      <input
                        className="field-input mono"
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
                  <span>PostgreSQL Connection URL</span>
                  <input
                    className="field-input mono"
                    type="password"
                    placeholder="postgresql://readonly_user:password@host:5432/db?sslmode=require"
                    value={url}
                    onChange={(e) => handleUrlChange(e.target.value)}
                  />
                </label>
              )}

              <label className="form-label">
                <span>SSL Mode</span>
                <select
                  className="field-select"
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
          </div>

          <p className="muted" style={{ fontSize: 11.5, marginTop: 12 }}>
            Saved locally on your computer (<code>data/connections.json</code> in local web mode, or your OS app data folder in the desktop app).
          </p>
        </div>

        <div className="d-foot">
          <button type="button" className="btn" onClick={handleTest} disabled={testing}>
            <PlugZap size={14} />
            <span>{testing ? 'Testing…' : 'Test connection'}</span>
          </button>
          <button type="button" className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={handleSave} disabled={saving}>
            {saving ? 'Saving…' : 'Save connection'}
          </button>
        </div>
      </div>
    </div>
  );
}
