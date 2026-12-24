import { useEffect, useState } from 'react';
import { Copy, Play, Trash2, X } from 'lucide-react';
import { api } from '../api/client';
import type { EnvId, TrackerStatus } from '../../server/types';

interface Props {
  envId: EnvId;
  envLabel: string;
  onInstalled: () => void;
  onClose: () => void;
}

export function TrackerModal({ envId, envLabel, onInstalled, onClose }: Props) {
  const [status, setStatus] = useState<TrackerStatus | null>(null);
  const [installSql, setInstallSql] = useState('');
  const [uninstallSql, setUninstallSql] = useState('');
  const [mysqlRoles, setMysqlRoles] = useState('');
  const [mysqlRegex, setMysqlRegex] = useState('');
  const [appRoles, setAppRoles] = useState('');
  const [appRegex, setAppRegex] = useState('');
  const [manualRegex, setManualRegex] = useState('');
  const [loading, setLoading] = useState(true);
  const [installing, setInstalling] = useState(false);
  const [uninstalling, setUninstalling] = useState(false);
  const [savingRules, setSavingRules] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setNotice(null);
    api
      .getTrackerStatus(envId)
      .then((res) => {
        if (!alive) return;
        setStatus(res.status);
        setInstallSql(res.installSql);
        setUninstallSql(res.uninstallSql);
        if (res.status.settings) {
          setMysqlRoles(res.status.settings.mysqlSyncRoles.join(', '));
          setMysqlRegex(res.status.settings.mysqlSyncAppRegex);
          setAppRoles(res.status.settings.appRoles.join(', '));
          setAppRegex(res.status.settings.appNameRegex);
          setManualRegex(res.status.settings.manualAppRegex);
        }
      })
      .catch((err) => {
        if (!alive) return;
        setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [envId]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleInstall = async () => {
    if (
      envId === 'live' &&
      !window.confirm('You are about to attach jd_inspector triggers on LIVE DB. Ensure your DBA approves this DDL.')
    ) {
      return;
    }
    setInstalling(true);
    setNotice(null);
    try {
      const res = await api.installTracker(envId);
      setStatus(res.status);
      setNotice({
        ok: true,
        text:
          res.skippedCount > 0
            ? `Attached triggers to ${res.attachedCount} tables (${res.skippedCount} skipped due to table permissions).`
            : `Installed cleanly. Attached triggers to ${res.attachedCount} tables — 0 tables added to public/app schemas.`,
      });
      onInstalled();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setInstalling(false);
    }
  };

  const handleUninstall = async () => {
    if (
      !window.confirm(
        `Remove all PgLens triggers and drop the isolated jd_inspector schema (and recorded history) from ${envLabel}? Your app tables will not be modified.`,
      )
    ) {
      return;
    }
    setUninstalling(true);
    setNotice(null);
    try {
      const res = await api.uninstallTracker(envId);
      setStatus(res.status);
      setNotice({ ok: true, text: 'Removed all PgLens triggers and dropped jd_inspector cleanly.' });
      onInstalled();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setUninstalling(false);
    }
  };

  const handleSaveRules = async () => {
    if (!mysqlRegex.trim() || !appRegex.trim() || !manualRegex.trim()) {
      setNotice({ ok: false, text: 'Source detection regex fields cannot be empty.' });
      return;
    }
    setSavingRules(true);
    setNotice(null);
    try {
      const res = await api.updateTrackerSettings({
        envId,
        mysqlSyncRoles: mysqlRoles
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        mysqlSyncAppRegex: mysqlRegex.trim(),
        appRoles: appRoles
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        appNameRegex: appRegex.trim(),
        manualAppRegex: manualRegex.trim(),
      });
      setStatus(res.status);
      setNotice({
        ok: true,
        text: 'Updated source detection rules. Rules apply to future changes; unmatched sources remain Unknown.',
      });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setSavingRules(false);
    }
  };

  return (
    <div className="overlay" onClick={onClose}>
      <div
        className="dialog-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="trackerHeading"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="d-head">
          <div>
            <span className="brace">
              {`{ Change Tracker · ${envLabel} `}
              <i>{'}_'}</i>
            </span>
            <h2 id="trackerHeading">Track row &amp; cell diffs</h2>
            <p>
              <strong>0 tables</strong> are added to your <code>public</code> or app schemas.
              History is kept solely inside an isolated <code>jd_inspector</code> schema on your own database (hidden from PgLens&apos;s sidebar and removable anytime).
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close tracker dialog">
            <X size={16} />
          </button>
        </div>

        <div className="d-body">
          {loading ? (
            <p className="muted">Checking tracker status…</p>
          ) : (
            <>
              <div className="env-card active">
                <div className="top" style={{ flexWrap: 'wrap' }}>
                  <i className={`dot ${status?.installed ? 'local' : 'staging'}`} />
                  <span>{status?.installed ? 'Installed & recording' : 'Not installed'}</span>
                  <span className="tag">
                    {status?.attachedTables ?? 0} / {status?.totalDomainTables ?? 0} tables
                  </span>
                </div>
                <p className="muted" style={{ fontSize: 12, marginTop: 8 }}>
                  Recorded events: <strong className="mono">{status?.totalEvents ?? 0}</strong>
                </p>

                {notice && (
                  <div className={`alert-note ${notice.ok ? 'alert-ok' : 'alert-err'}`}>
                    {notice.text}
                  </div>
                )}

                <div style={{ marginTop: 12, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <button
                    type="button"
                    className="btn primary"
                    onClick={handleInstall}
                    disabled={installing || uninstalling}
                  >
                    <Play size={13} />
                    <span>
                      {installing
                        ? 'Attaching triggers…'
                        : status?.installed
                          ? 'Re-attach all tables'
                          : 'Install tracker'}
                    </span>
                  </button>
                  {status?.installed && (
                    <button
                      type="button"
                      className="btn"
                      onClick={handleUninstall}
                      disabled={installing || uninstalling}
                      title="Drop all PgLens triggers and the jd_inspector schema"
                    >
                      <Trash2 size={13} />
                      <span>{uninstalling ? 'Removing…' : 'Uninstall tracker'}</span>
                    </button>
                  )}
                </div>
              </div>

              {status?.installed && (
                <div className="env-card">
                  <div className="top" style={{ marginBottom: 10 }}>
                    <span>Source detection rules</span>
                  </div>
                  <div className="form-grid">
                    <label className="form-label">
                      <span>MySQL Sync DB Roles (comma-separated)</span>
                      <input
                        className="field-input mono"
                        value={mysqlRoles}
                        onChange={(e) => setMysqlRoles(e.target.value)}
                      />
                    </label>
                    <label className="form-label">
                      <span>
                        MySQL Sync <code>application_name</code> regex
                      </span>
                      <input
                        className="field-input mono"
                        value={mysqlRegex}
                        onChange={(e) => setMysqlRegex(e.target.value)}
                      />
                    </label>
                    <label className="form-label">
                      <span>API / worker database roles (comma-separated)</span>
                      <input
                        className="field-input mono"
                        value={appRoles}
                        onChange={(e) => setAppRoles(e.target.value)}
                      />
                    </label>
                    <label className="form-label">
                      <span>
                        API / webhook <code>application_name</code> regex
                      </span>
                      <input
                        className="field-input mono"
                        value={appRegex}
                        onChange={(e) => setAppRegex(e.target.value)}
                      />
                    </label>
                    <label className="form-label">
                      <span>
                        Manual SQL <code>application_name</code> regex
                      </span>
                      <input
                        className="field-input mono"
                        value={manualRegex}
                        onChange={(e) => setManualRegex(e.target.value)}
                      />
                    </label>
                  </div>
                  <div style={{ marginTop: 12 }}>
                    <button
                      type="button"
                      className="btn"
                      onClick={handleSaveRules}
                      disabled={savingRules}
                    >
                      {savingRules ? 'Saving…' : 'Save detection rules'}
                    </button>
                  </div>
                  <p className="muted" style={{ fontSize: 11.5, marginTop: 10, lineHeight: 1.5 }}>
                    Source labels use connection metadata and rules. An API can explicitly set{' '}
                    <code>SET LOCAL jd.change_source = &apos;app_write&apos;</code> inside its write transaction.
                  </p>
                </div>
              )}

              <div className="env-card">
                <div className="top" style={{ marginBottom: 10 }}>
                  <span>
                    SQL Installer (<code>sql/001_jd_inspector_install.sql</code>)
                  </span>
                  <div style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn sm"
                      onClick={() => {
                        void navigator.clipboard
                          .writeText(installSql)
                          .then(() => setNotice({ ok: true, text: 'Copied install SQL to clipboard.' }))
                          .catch(() =>
                            setNotice({ ok: false, text: 'Could not access clipboard. Select and copy the SQL below.' }),
                          );
                      }}
                    >
                      <Copy size={12} /> Copy Install
                    </button>
                    <button
                      type="button"
                      className="btn sm"
                      onClick={() => {
                        void navigator.clipboard
                          .writeText(uninstallSql)
                          .then(() => setNotice({ ok: true, text: 'Copied uninstall SQL to clipboard.' }))
                          .catch(() =>
                            setNotice({ ok: false, text: 'Could not access clipboard.' }),
                          );
                      }}
                    >
                      <Copy size={12} /> Uninstall SQL
                    </button>
                  </div>
                </div>
                <pre className="code-block">{installSql}</pre>
              </div>
            </>
          )}
        </div>

        <div className="d-foot">
          <button type="button" className="btn ghost" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
