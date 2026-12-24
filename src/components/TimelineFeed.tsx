import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { api } from '../api/client';
import type { ChangeEventRecord, ChangeSource, EnvId } from '../../server/types';

interface Props {
  envId: EnvId;
  envLabel: string;
  windowMinutes: number;
  refreshToken: number;
  onJumpToTable: (schema: string, table: string) => void;
  sampleEvents?: ChangeEventRecord[];
  enabled?: boolean;
}

function fmtShort(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
  return s.length > 64 ? `${s.slice(0, 64)}…` : s;
}

function relativeAgo(iso: string): string {
  const diffMin = Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / 60_000));
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffMin < 1440) return `${Math.floor(diffMin / 60)}h ago`;
  return `${Math.floor(diffMin / 1440)}d ago`;
}

function nodeClass(ev: ChangeEventRecord): string {
  if (ev.op === 'INSERT') return ev.sourceKind === 'mysql_sync' ? 'node s' : 'node a';
  if (ev.op === 'DELETE') return 'node d';
  if (ev.sourceKind === 'mysql_sync') return 'node s';
  if (ev.sourceKind === 'app_write') return 'node api';
  return 'node';
}

function opWord(op: ChangeEventRecord['op']): string {
  if (op === 'INSERT') return 'Added';
  if (op === 'DELETE') return 'Deleted';
  return 'Changed';
}

export function TimelineFeed({
  envId,
  envLabel,
  windowMinutes,
  refreshToken,
  onJumpToTable,
  sampleEvents,
  enabled = true,
}: Props) {
  const [source, setSource] = useState<ChangeSource | 'all'>('all');
  const [op, setOp] = useState<'INSERT' | 'UPDATE' | 'DELETE' | 'all'>('all');
  const [excludeSessions, setExcludeSessions] = useState(true);
  const [events, setEvents] = useState<ChangeEventRecord[]>([]);
  const [installed, setInstalled] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestRef = useRef(0);

  const load = useCallback(() => {
    if (sampleEvents) {
      const filtered = sampleEvents.filter(
        (ev) =>
          (source === 'all' || ev.sourceKind === source) &&
          (op === 'all' || ev.op === op),
      );
      setInstalled(true);
      setError(null);
      setEvents(filtered);
      setLoading(false);
      return;
    }
    if (!enabled) {
      setEvents([]);
      setError(null);
      setLoading(false);
      return;
    }
    const reqId = ++requestRef.current;
    setLoading(true);
    setError(null);
    api
      .getTimeline({ env: envId, windowMinutes, source, op, excludeSessions })
      .then((res) => {
        if (reqId !== requestRef.current) return;
        setInstalled(res.trackerInstalled);
        setEvents(res.events);
      })
      .catch((err) => {
        if (reqId !== requestRef.current) return;
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (reqId === requestRef.current) setLoading(false);
      });
  }, [envId, windowMinutes, source, op, excludeSessions, sampleEvents, enabled]);

  useEffect(() => {
    load();
    return () => {
      requestRef.current++;
    };
  }, [load, refreshToken]);

  return (
    <div>
      <div className="toggle">
        <span id="hbToggleLabel">
          Hide iam.sessions heartbeats
          <small>{excludeSessions ? 'Routine heartbeats hidden' : 'Showing all updates'}</small>
        </span>
        <button
          type="button"
          className="switch"
          role="switch"
          aria-checked={excludeSessions}
          aria-labelledby="hbToggleLabel"
          onClick={() => setExcludeSessions((v) => !v)}
        />
      </div>

      <div style={{ display: 'flex', gap: 6, marginTop: 10, alignItems: 'center' }}>
        <select
          className="tb-select"
          style={{ flex: 1 }}
          value={source}
          onChange={(e) => setSource(e.target.value as ChangeSource | 'all')}
          aria-label="Filter by change source"
        >
          <option value="all">All sources</option>
          <option value="mysql_sync">MySQL Sync</option>
          <option value="manual_edit">Manual</option>
          <option value="app_write">App API</option>
          <option value="unknown">Unknown</option>
        </select>

        <select
          className="tb-select"
          value={op}
          onChange={(e) => setOp(e.target.value as 'INSERT' | 'UPDATE' | 'DELETE' | 'all')}
          aria-label="Filter by operation"
        >
          <option value="all">All ops</option>
          <option value="INSERT">Added</option>
          <option value="UPDATE">Changed</option>
          <option value="DELETE">Deleted</option>
        </select>

        <button
          type="button"
          className="icon-btn"
          style={{ width: 28, height: 28 }}
          onClick={load}
          disabled={loading}
          aria-label="Reload timeline"
          title="Reload timeline"
        >
          <RefreshCw size={13} className={loading ? 'spin' : undefined} />
        </button>
      </div>

      {error && (
        <div className="alert-note alert-err" role="alert">
          <span style={{ flex: 1 }}>{error}</span>
          <button type="button" className="btn sm" onClick={load}>
            Retry
          </button>
        </div>
      )}

      {!error && !installed && (
        <p className="empty-note" style={{ marginTop: 12 }}>
          Tracker triggers are not installed on {envLabel} yet. Open <strong>Setup Triggers</strong> to start recording live cell diffs.
        </p>
      )}

      {!error && installed && events.length === 0 && (
        <p className="empty-note" style={{ marginTop: 12 }}>
          {loading
            ? 'Reading recent change events…'
            : `No changes recorded in ${envLabel} inside this time window.`}
        </p>
      )}

      {!error && events.length > 0 && (
        <ul className="feed">
          {events.map((ev) => (
            <li key={ev.id}>
              <i className={nodeClass(ev)} />
              <button
                type="button"
                className="feed-btn"
                onClick={() => onJumpToTable(ev.schemaName, ev.tableName)}
                title={`Jump to ${ev.schemaName}.${ev.tableName}`}
              >
                <span className="l1">
                  <span>
                    {opWord(ev.op)} · {ev.schemaName}.{ev.tableName}
                  </span>
                  <time>{relativeAgo(ev.occurredAt)}</time>
                </span>
                <span className="l2">
                  {ev.op === 'UPDATE' ? (
                    ev.changedCols.slice(0, 3).map((col, idx) => (
                      <span key={col}>
                        {idx > 0 ? ', ' : ''}
                        {col}: <s>{fmtShort(ev.beforeVals?.[col])}</s> → <em>{fmtShort(ev.afterVals?.[col])}</em>
                      </span>
                    ))
                  ) : ev.op === 'INSERT' ? (
                    <span>
                      Row added · <em>{ev.rowPkText || `${ev.changedCols.length} cols`}</em>
                    </span>
                  ) : (
                    <span>
                      Row removed · <em>{ev.rowPkText}</em>
                    </span>
                  )}
                </span>
                <span className="l3">
                  {ev.sourceKind} · {ev.dbUser}
                  {ev.appName ? ` via ${ev.appName}` : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
