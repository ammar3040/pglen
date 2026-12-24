import { useEffect, useState } from 'react';
import { Copy, Play, ShieldCheck, X } from 'lucide-react';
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
  const [mysqlRoles, setMysqlRoles] = useState('');
  const [mysqlRegex, setMysqlRegex] = useState('');
  const [appRoles, setAppRoles] = useState('');
  const [appRegex, setAppRegex] = useState('');
  const [manualRegex, setManualRegex] = useState('');
  const [loading, setLoading] = useState(true);
  const [installing, setInstalling] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const load = () => {
    setLoading(true);
    api
      .getTrackerStatus(envId)
      .then((res) => {
        setStatus(res.status);
        setInstallSql(res.installSql);
        if (res.status.settings) {
          setMysqlRoles(res.status.settings.mysqlSyncRoles.join(', '));
          setMysqlRegex(res.status.settings.mysqlSyncAppRegex);
          setAppRoles(res.status.settings.appRoles.join(', '));
          setAppRegex(res.status.settings.appNameRegex);
          setManualRegex(res.status.settings.manualAppRegex);
        }
      })
      .catch((err) => setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) }))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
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
      setNotice({ ok: true, text: `Installed cleanly. Attached triggers to ${res.attachedCount} tables.` });
      onInstalled();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    } finally {
      setInstalling(false);
    }
  };

  const handleSaveRules = async () => {
    try {
      const roles = mysqlRoles
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await api.updateTrackerSettings({
        envId,
        mysqlSyncRoles: roles,
        mysqlSyncAppRegex: mysqlRegex.trim(),
        appRoles: appRoles.split(',').map((role) => role.trim()).filter(Boolean),
        appNameRegex: appRegex.trim(),
        manualAppRegex: manualRegex.trim(),
      });
      setStatus(res.status);
      setNotice({ ok: true, text: 'Updated source detection rules. Rules apply to future changes; unmatched sources remain Unknown.' });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : String(err) });
    }
  };

  return (
    <div className="overlay overlay-center" onClick={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Change tracker setup for ${envLabel}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-head">
          <div className="panel-title" style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <ShieldCheck size={16} color="var(--diff-added-bar)" />
            <span>Change Tracker · {envLabel}</span>
          </div>
          <button type="button" className="btn btn-quiet btn-icon" onClick={onClose} aria-label="Close tracker dialog">
            <X size={15} />
          </button>
        </div>

        <div className="panel-body">
          {loading ? (
            <div className="muted">Checking tracker status…</div>
          ) : (
            <>
              <div className="card">
                <div className="card-header" style={{ flexWrap: 'wrap', marginBottom: 0 }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span>Status</span>
                      <span className={`status-chip ${status?.installed ? 'chip-new_row' : 'chip-manual_edit'}`}>
                        {status?.installed ? 'Installed & recording' : 'Not installed'}
                      </span>
                    </div>
                    <div className="muted" style={{ fontSize: 12, fontWeight: 400, marginTop: 6 }}>
                      Triggers attached: <strong className="mono">{status?.attachedTables ?? 0}</strong> /{' '}
                      <strong className="mono">{status?.totalDomainTables ?? 0}</strong> tables · Recorded events:{' '}
                      <strong className="mono">{status?.totalEvents ?? 0}</strong>
                    </div>
                  </div>

                  <button type="button" className="btn btn-primary" onClick={handleInstall} disabled={installing}>
                    <Play size={13} />
                    <span>
                      {installing
                        ? 'Attaching triggers…'
                        : status?.installed
                          ? 'Re-attach all tables'
                          : 'Install tracker'}
                    </span>
                  </button>
                </div>

                {notice && (
                  <div className={`alert-note ${notice.ok ? 'alert-ok' : 'alert-err'}`}>
                    {notice.text}
                  </div>
                )}
              </div>

              {status?.installed && (
                <div className="card">
                  <div className="card-header">MySQL → Postgres Sync Detection Rules</div>
                  <div className="muted" style={{ fontSize: 12, marginBottom: 10 }}>
                    Specify which DB usernames or `application_name` values belong to your MySQL → Postgres sync job (verdigris{' '}
                    <strong>⇄ Sync</strong>) versus manual pgAdmin/psql edits (ochre <strong>✎ Manual</strong>).
                  </div>
                  <div style={{ display: 'grid', gap: 8 }}>
                    <label className="form-label">
                      <span>MySQL Sync DB Roles (comma-separated)</span>
                      <input
                        className="text-input mono"
                        value={mysqlRoles}
                        onChange={(e) => setMysqlRoles(e.target.value)}
                      />
                    </label>
                    <label className="form-label">
                      <span>MySQL Sync `application_name` Regex</span>
                      <input
                        className="text-input mono"
                        value={mysqlRegex}
                        onChange={(e) => setMysqlRegex(e.target.value)}
                      />
                    </label>
                  </div>
                  <button type="button" className="btn" style={{ marginTop: 10 }} onClick={handleSaveRules}>
                    Save detection rules
                  </button>
                  <div className="form-grid" style={{ marginTop: 12 }}>
                    <label className="form-label"><span>API / worker database roles (comma separated)</span>
                      <input className="text-input mono" value={appRoles} onChange={(e) => setAppRoles(e.target.value)} />
                    </label>
                    <label className="form-label"><span>API / webhook application_name regex</span>
                      <input className="text-input mono" value={appRegex} onChange={(e) => setAppRegex(e.target.value)} />
                    </label>
                    <label className="form-label"><span>Manual SQL application_name regex</span>
                      <input className="text-input mono" value={manualRegex} onChange={(e) => setManualRegex(e.target.value)} />
                    </label>
                  </div>
                  <p className="muted">Source labels use connection metadata and rules, not proof of who changed a value.
                    An API can explicitly set SET LOCAL jd.change_source = 'app_write' inside its write transaction.</p>
                </div>
              )}

              <div className="card">
                <div className="card-header" style={{ flexWrap: 'wrap' }}>
                  <span>SQL Installer (`sql/001_jd_inspector_install.sql`)</span>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      void navigator.clipboard.writeText(installSql);
                      setNotice({ ok: true, text: 'Copied install SQL to clipboard.' });
                    }}
                  >
                    <Copy size={12} /> Copy SQL for DBA
                  </button>
                </div>
                <pre className="code-block">{installSql}</pre>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
