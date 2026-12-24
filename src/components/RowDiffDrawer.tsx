import { useEffect, useMemo, useState } from 'react';
import { Check, Clock, Code2, Copy, X } from 'lucide-react';
import { api } from '../api/client';
import type { AnnotatedRow, ChangeEventRecord, ColumnMeta, EnvId } from '../../server/types';

interface Props {
  envId: EnvId;
  schemaName: string;
  tableName: string;
  columns: ColumnMeta[];
  row: AnnotatedRow;
  selectedColumn?: string | null;
  onClose: () => void;
}

function fmt(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'object') return JSON.stringify(v, null, 2);
  return String(v);
}

function sqlLiteral(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (typeof v === 'object') return `'${JSON.stringify(v).replace(/'/g, "''")}'::jsonb`;
  return `'${String(v).replace(/'/g, "''")}'`;
}

function buildSqlPreview(
  schemaName: string,
  tableName: string,
  columns: ColumnMeta[],
  row: AnnotatedRow,
): string {
  const fqtn = `"${schemaName}"."${tableName}"`;
  const pkCols = columns.filter((c) => c.isPk);
  const where =
    pkCols.length > 0
      ? pkCols.map((c) => `"${c.name}" = ${sqlLiteral(row.values[c.name])}`).join(' AND ')
      : `/* pk: ${row.pkText} */`;

  if (row.rowHighlight === 'deleted') {
    return `DELETE FROM ${fqtn}\nWHERE ${where};`;
  }
  if (row.rowHighlight === 'new_row' || row.rowHighlight === 'mysql_new_row') {
    const names = columns.map((c) => `"${c.name}"`).join(', ');
    const vals = columns.map((c) => sqlLiteral(row.values[c.name])).join(', ');
    return `INSERT INTO ${fqtn} (${names})\nVALUES (${vals});`;
  }
  const changedNames = Object.keys(row.changedCells);
  if (changedNames.length === 0) {
    return `-- No changed cells in window for ${fqtn}\nSELECT * FROM ${fqtn}\nWHERE ${where};`;
  }
  const sets = changedNames
    .map((name) => `  "${name}" = ${sqlLiteral(row.values[name])}`)
    .join(',\n');
  return `UPDATE ${fqtn}\nSET\n${sets}\nWHERE ${where};`;
}

export function RowDiffDrawer({ envId, schemaName, tableName, columns, row, selectedColumn, onClose }: Props) {
  const [history, setHistory] = useState<ChangeEventRecord[]>([]);
  const [auditEvents, setAuditEvents] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [showUnchanged, setShowUnchanged] = useState(
    () => row.changedCellCount === 0,
  );
  const [copied, setCopied] = useState<'json' | 'sql' | null>(null);

  useEffect(() => {
    setShowUnchanged(row.changedCellCount === 0);
  }, [row.pkText, row.changedCellCount]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setHistory([]);
    setAuditEvents([]);
    setHistoryError(null);
    api
      .getRowHistory(envId, schemaName, tableName, row.pkText)
      .then((res) => {
        if (!alive) return;
        setHistory(res.events);
        setAuditEvents(res.auditEvents);
      })
      .catch((err) => { if (alive) setHistoryError(String(err)); })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [envId, schemaName, tableName, row.pkText, row.rowChangedAt]);

  const { changedCols, unchangedCount } = useMemo(() => {
    const changed = columns.filter((c) => Boolean(row.changedCells[c.name]));
    return { changedCols: changed, unchangedCount: columns.length - changed.length };
  }, [columns, row.changedCells]);

  const visibleColumns = selectedColumn
    ? columns.filter((col) => col.name === selectedColumn)
    : showUnchanged ? columns : changedCols;
  const visibleHistory = selectedColumn
    ? history.filter((ev) => ev.changedCols.includes(selectedColumn)) : history;

  const copyText = (kind: 'json' | 'sql', content: string) => {
    void navigator.clipboard.writeText(content).then(() => {
      setCopied(kind);
      window.setTimeout(() => setCopied((cur) => (cur === kind ? null : cur)), 1400);
    });
  };

  return (
    <div className="overlay overlay-drawer" onClick={onClose}>
      <div
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-label={`Row diff for ${schemaName}.${tableName}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="panel-head">
          <div style={{ minWidth: 0 }}>
            <div className="panel-title" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{tableName}</span>
              <span className="table-schema-pill">{schemaName}</span>
            </div>
            <div className="mono muted" style={{ fontSize: 11, marginTop: 2 }}>
              {row.pkText || 'Row'}
              {row.mysqlOrigin
                ? ` · MySQL ${row.mysqlOrigin.legacyTable} #${row.mysqlOrigin.legacyId}`
                : ' · Native PostgreSQL'}
            </div>
          </div>
          <button type="button" className="btn btn-quiet btn-icon" onClick={onClose} aria-label="Close drawer">
            <X size={15} />
          </button>
        </div>

        <div className="panel-body">
          <div className="card">
            <div className="card-header" style={{ flexWrap: 'wrap' }}>
              <span>{selectedColumn ? `Cell: ${selectedColumn}` : 'Field Comparison'} (latest change)</span>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn"
                  style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                  onClick={() =>
                    copyText(
                      'json',
                      JSON.stringify(
                        {
                          table: `${schemaName}.${tableName}`,
                          pk: row.pkText,
                          values: row.values,
                          changedCells: row.changedCells,
                        },
                        null,
                        2,
                      ),
                    )
                  }
                >
                  {copied === 'json' ? <Check size={11} /> : <Copy size={11} />}
                  <span>{copied === 'json' ? 'Copied' : 'Copy JSON'}</span>
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                  onClick={() => copyText('sql', buildSqlPreview(schemaName, tableName, columns, row))}
                >
                  {copied === 'sql' ? <Check size={11} /> : <Code2 size={11} />}
                  <span>{copied === 'sql' ? 'Copied' : 'Copy SQL'}</span>
                </button>
              </div>
            </div>

            <div style={{ overflowX: 'auto', border: '1px solid var(--hairline)', borderRadius: 'var(--radius-sm)' }}>
              <table className="diff-table" style={{ width: '100%' }}>
                <thead>
                  <tr>
                    <th style={{ width: 130 }}>Field</th>
                    <th>Before</th>
                    <th>After</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleColumns.map((c) => {
                    const changed = row.changedCells[c.name];
                    const val = row.values[c.name];
                    const isNull = val === null || val === undefined;
                    return (
                      <tr key={c.name} style={{ cursor: 'default' }}>
                        <td className="mono" style={{ fontWeight: 600, maxWidth: 160 }}>
                          {c.name}
                        </td>
                        <td
                          className="mono"
                          style={{
                            whiteSpace: 'pre-wrap',
                            wordBreak: 'break-word',
                            color: changed ? 'var(--diff-old-fg)' : 'var(--text-3)',
                            textDecoration:
                              changed && changed.sourceKind !== 'timestamp_fallback'
                                ? 'line-through'
                                : undefined,
                          }}
                        >
                          {changed && changed.sourceKind !== 'timestamp_fallback'
                            ? fmt(changed.beforeVal)
                            : '—'}
                        </td>
                        <td
                          className={`mono ${changed ? `cell-${changed.sourceKind}` : ''} ${
                            isNull ? 'cell-null' : ''
                          }`}
                          style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}
                        >
                          {fmt(val)}
                        </td>
                      </tr>
                    );
                  })}
                  {visibleColumns.length === 0 && (
                    <tr style={{ cursor: 'default' }}>
                      <td colSpan={3} className="muted" style={{ textAlign: 'center', padding: 14 }}>
                        No modified columns in this window.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {unchangedCount > 0 && row.changedCellCount > 0 && (
              <div style={{ marginTop: 8 }}>
                <button
                  type="button"
                  className="btn btn-quiet"
                  style={{ height: 24, padding: '0 6px', fontSize: 11.5 }}
                  onClick={() => setShowUnchanged((v) => !v)}
                >
                  {showUnchanged
                    ? `Hide unchanged (${unchangedCount})`
                    : `Show unchanged (${unchangedCount})`}
                </button>
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-header">
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Clock size={14} className="muted" />
                Change History ({visibleHistory.length}; latest 100 row events)
              </span>
            </div>

            {loading && <div className="muted" style={{ fontSize: 12 }}>Loading history…</div>}
            {historyError && <div role="alert">Could not load history: {historyError}</div>}
            {!loading && history.length === 0 && (
              <div className="muted" style={{ fontSize: 12 }}>
                No `jd_inspector.change_events` recorded for this row yet.
              </div>
            )}

            <div className="timeline-rail">
              {visibleHistory.map((ev) => {
                const nodeColor =
                  ev.op === 'INSERT'
                    ? 'var(--diff-added-bar)'
                    : ev.op === 'DELETE'
                      ? 'var(--diff-deleted-bar)'
                      : ev.sourceKind === 'mysql_sync'
                        ? 'var(--diff-sync-bar)'
                        : ev.sourceKind === 'app_write'
                          ? 'var(--diff-api-bar)'
                          : 'var(--diff-manual-bar)';
                return (
                  <div key={ev.id} className="timeline-entry">
                    <span className="timeline-node" style={{ background: nodeColor }} />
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
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span
                          className={`status-chip ${
                            ev.op === 'INSERT'
                              ? 'chip-new_row'
                              : ev.op === 'DELETE'
                                ? 'chip-deleted'
                                : `chip-${ev.sourceKind}`
                          }`}
                        >
                          {ev.op} · {ev.sourceKind}
                        </span>
                        <span className="mono muted" style={{ fontSize: 11 }}>
                          {ev.dbUser}
                          {ev.appName ? ` (${ev.appName})` : ''}
                        </span>
                      </div>
                      <span className="mono muted" style={{ fontSize: 10.5 }}>
                        {new Date(ev.occurredAt).toLocaleString()} · tx #{ev.txId}
                      </span>
                    </div>

                    {ev.op === 'UPDATE' && (
                      <div style={{ display: 'grid', gap: 4 }}>
                        {ev.changedCols.filter((col) => !selectedColumn || col === selectedColumn).map((col) => (
                          <div key={col} className="mono timeline-diff-chip">
                            <strong>{col}:</strong>{' '}
                            <span
                              style={{
                                color: 'var(--diff-old-fg)',
                                textDecoration: 'line-through',
                              }}
                            >
                              {fmt(ev.beforeVals?.[col])}
                            </span>{' '}
                            <span className="muted">→</span>{' '}
                            <span style={{ color: 'var(--diff-added-chip-fg)' }}>
                              {fmt(ev.afterVals?.[col])}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}

                    {ev.op === 'INSERT' && (
                      <div style={{ fontSize: 11.5, color: 'var(--diff-added-chip-fg)' }}>
                        Inserted whole row ({ev.changedCols.length} columns captured)
                      </div>
                    )}

                    {ev.op === 'DELETE' && (
                      <pre className="code-block" style={{ marginTop: 6 }}>
                        {JSON.stringify(ev.beforeVals, null, 2)}
                      </pre>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {auditEvents.length > 0 && (
            <div className="card">
              <div className="card-header">
                Built-in `audit.audit_events` ({auditEvents.length})
              </div>
              <pre className="code-block">{JSON.stringify(auditEvents, null, 2)}</pre>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
