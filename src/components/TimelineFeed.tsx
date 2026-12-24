import { useEffect, useState } from 'react';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { api } from '../api/client';
import type { ChangeEventRecord, ChangeSource, EnvId } from '../../server/types';

interface Props {
  envId: EnvId;
  windowMinutes: number;
  refreshToken: number;
  onJumpToTable: (schema: string, table: string) => void;
}

function fmtShort(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return s.length > 80 ? `${s.slice(0, 80)}…` : s;
}

function nodeColor(ev: ChangeEventRecord): string {
  if (ev.op === 'INSERT') {
    return ev.sourceKind === 'mysql_sync' ? 'var(--diff-sync-bar)' : 'var(--diff-added-bar)';
  }
  if (ev.op === 'DELETE') return 'var(--diff-deleted-bar)';
  if (ev.sourceKind === 'mysql_sync') return 'var(--diff-sync-bar)';
  if (ev.sourceKind === 'app_write') return 'var(--diff-api-bar)';
  return 'var(--diff-manual-bar)';
}

export function TimelineFeed({ envId, windowMinutes, refreshToken, onJumpToTable }: Props) {
  const [source, setSource] = useState<ChangeSource | 'all'>('all');
  const [op, setOp] = useState<'INSERT' | 'UPDATE' | 'DELETE' | 'all'>('all');
  const [excludeSessions, setExcludeSessions] = useState(true);
  const [events, setEvents] = useState<ChangeEventRecord[]>([]);
  const [installed, setInstalled] = useState(true);
  const [loading, setLoading] = useState(false);

  const load = () => {
    setLoading(true);
    api
      .getTimeline({ env: envId, windowMinutes, source, op, excludeSessions })
      .then((res) => {
        setInstalled(res.trackerInstalled);
        setEvents(res.events);
      })
      .catch(() => undefined)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [envId, windowMinutes, source, op, excludeSessions, refreshToken]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      <div className="sub-toolbar">
        <div className="table-title-group">
          <h1 className="table-heading" style={{ margin: 0 }}>
            Timeline
          </h1>
          <select
            className="select-input"
            value={source}
            onChange={(e) => setSource(e.target.value as ChangeSource | 'all')}
            aria-label="Filter by change source"
          >
            <option value="all">All sources</option>
            <option value="mysql_sync">MySQL → PG Sync</option>
            <option value="manual_edit">Manual edits</option>
            <option value="app_write">App API writes</option>
            <option value="unknown">Unknown source</option>
          </select>
          <select
            className="select-input"
            value={op}
            onChange={(e) => setOp(e.target.value as 'INSERT' | 'UPDATE' | 'DELETE' | 'all')}
            aria-label="Filter by operation"
          >
            <option value="all">All operations</option>
            <option value="INSERT">Inserts</option>
            <option value="UPDATE">Updates</option>
            <option value="DELETE">Deletes</option>
          </select>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <label className="sidebar-toggle-row" style={{ gap: 6, fontSize: 11.5 }}>
            <input
              type="checkbox"
              checked={excludeSessions}
              onChange={(e) => setExcludeSessions(e.target.checked)}
            />
            <span>Hide iam.sessions heartbeats</span>
          </label>
          <button type="button" className="btn" onClick={load} disabled={loading}>
            <RefreshCw size={13} className={loading ? 'spin' : undefined} />
            <span>Reload ({events.length})</span>
          </button>
        </div>
      </div>

      <div className="timeline-body">
        {!installed && (
          <div className="card" style={{ borderColor: 'var(--diff-manual-chip-bd)', background: 'var(--diff-manual-row)' }}>
            <strong>Tracker triggers are not installed on this database yet.</strong> Open{' '}
            <strong>Triggers</strong> in the top bar to start capturing live cell diffs.
          </div>
        )}

        {installed && events.length === 0 && (
          <div className="empty-state">
            <div className="empty-state-title">No recorded events</div>
            <div style={{ fontSize: 12 }}>
              No database changes were captured inside the selected time window.
            </div>
          </div>
        )}

        {events.length > 0 && (
          <div className="timeline-rail">
            {events.map((ev) => {
              const chipCls =
                ev.op === 'INSERT'
                  ? ev.sourceKind === 'mysql_sync'
                    ? 'chip-mysql_sync'
                    : 'chip-new_row'
                  : ev.op === 'DELETE'
                    ? 'chip-deleted'
                    : `chip-${ev.sourceKind}`;

              return (
                <div key={ev.id} className="timeline-entry">
                  <span className="timeline-node" style={{ background: nodeColor(ev) }} />
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      flexWrap: 'wrap',
                      marginBottom: 6,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span className={`status-chip ${chipCls}`}>
                        {ev.op} · {ev.sourceKind}
                      </span>
                      <button
                        type="button"
                        className="btn mono"
                        style={{ height: 22, padding: '0 7px', fontSize: 11 }}
                        onClick={() => onJumpToTable(ev.schemaName, ev.tableName)}
                      >
                        {ev.schemaName}.{ev.tableName}
                        <ArrowRight size={11} />
                      </button>
                      <span className="mono muted" style={{ fontSize: 11 }}>
                        {ev.rowPkText}
                      </span>
                    </div>

                    <div className="mono muted" style={{ fontSize: 11 }}>
                      {ev.dbUser}
                      {ev.appName ? ` via ${ev.appName}` : ''} ·{' '}
                      {new Date(ev.occurredAt).toLocaleString()}
                    </div>
                  </div>

                  {ev.op === 'UPDATE' && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {ev.changedCols.map((col) => (
                        <div key={col} className="mono timeline-diff-chip">
                          <strong>{col}:</strong>{' '}
                          <span
                            style={{
                              color: 'var(--diff-old-fg)',
                              textDecoration: 'line-through',
                            }}
                          >
                            {fmtShort(ev.beforeVals?.[col])}
                          </span>{' '}
                          <span className="muted">→</span>{' '}
                          <span style={{ color: 'var(--diff-added-chip-fg)' }}>
                            {fmtShort(ev.afterVals?.[col])}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {ev.op === 'INSERT' && (
                    <div style={{ fontSize: 11.5, color: 'var(--diff-added-chip-fg)' }}>
                      Whole row added ({ev.changedCols.length} columns)
                    </div>
                  )}

                  {ev.op === 'DELETE' && (
                    <div style={{ fontSize: 11.5, color: 'var(--diff-deleted-chip-fg)' }}>
                      Row deleted (snapshot saved)
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
