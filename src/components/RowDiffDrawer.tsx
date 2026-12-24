import { useEffect, useMemo, useState } from 'react';
import { Check, Code2, Copy } from 'lucide-react';
import { api } from '../api/client';
import type { AnnotatedRow, ChangeEventRecord, ColumnMeta, EnvId } from '../../server/types';

interface Props {
  envId: EnvId;
  schemaName: string;
  tableName: string;
  columns: ColumnMeta[];
  row: AnnotatedRow;
  selectedColumn?: string | null;
  sampleEvents?: ChangeEventRecord[];
}

const qi = (ident: string): string => `"${ident.replace(/"/g, '""')}"`;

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
  const fqtn = `${qi(schemaName)}.${qi(tableName)}`;
  const pkCols = columns.filter((c) => c.isPk);
  const where =
    pkCols.length > 0
      ? pkCols
          .map((c) => {
            const v = row.values[c.name];
            return v === null || v === undefined
              ? `${qi(c.name)} IS NULL`
              : `${qi(c.name)} = ${sqlLiteral(v)}`;
          })
          .join(' AND ')
      : `/* pk: ${row.pkText} */`;

  if (row.rowHighlight === 'deleted') {
    return `DELETE FROM ${fqtn}\nWHERE ${where};`;
  }
  if (row.rowHighlight === 'new_row' || row.rowHighlight === 'mysql_new_row') {
    const names = columns.map((c) => qi(c.name)).join(', ');
    const vals = columns.map((c) => sqlLiteral(row.values[c.name])).join(', ');
    return `INSERT INTO ${fqtn} (${names})\nVALUES (${vals});`;
  }
  const changedNames = Object.keys(row.changedCells);
  if (changedNames.length === 0) {
    return `-- No changed cells in window for ${fqtn}\nSELECT * FROM ${fqtn}\nWHERE ${where};`;
  }
  const sets = changedNames
    .map((name) => `  ${qi(name)} = ${sqlLiteral(row.values[name])}`)
    .join(',\n');
  return `UPDATE ${fqtn}\nSET\n${sets}\nWHERE ${where};`;
}

export function RowDiffDrawer({
  envId,
  schemaName,
  tableName,
  columns,
  row,
  selectedColumn,
  sampleEvents,
}: Props) {
  const [history, setHistory] = useState<ChangeEventRecord[]>([]);
  const [auditEvents, setAuditEvents] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [inspectFullRow, setInspectFullRow] = useState(false);
  const [copied, setCopied] = useState<'json' | 'sql' | null>(null);

  useEffect(() => {
    setInspectFullRow(false);
  }, [row.pkText, selectedColumn]);

  useEffect(() => {
    if (sampleEvents) {
      setHistory(sampleEvents.filter((ev) => ev.rowPkText === row.pkText));
      setAuditEvents([]);
      setHistoryError(null);
      setLoading(false);
      return;
    }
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
      .catch((err) => {
        if (alive) setHistoryError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [envId, schemaName, tableName, row.pkText, row.rowChangedAt, sampleEvents]);

  const activeColumn = inspectFullRow ? null : selectedColumn;

  const visibleColumns = useMemo(
    () => (activeColumn ? columns.filter((c) => c.name === activeColumn) : columns),
    [columns, activeColumn],
  );

  const visibleHistory = useMemo(
    () =>
      activeColumn
        ? history.filter((ev) => ev.changedCols.includes(activeColumn))
        : history,
    [history, activeColumn],
  );

  const copyText = (kind: 'json' | 'sql', content: string) => {
    void navigator.clipboard
      .writeText(content)
      .then(() => {
        setCopied(kind);
        window.setTimeout(() => setCopied((cur) => (cur === kind ? null : cur)), 1400);
      })
      .catch(() => undefined);
  };

  return (
    <div className="detail">
      <span className="brace">
        {`{ ${schemaName}.${tableName} `}
        <i>{'}_'}</i>
      </span>
      <h2 style={{ marginTop: 8 }}>{row.pkText || 'Row'}</h2>
      <p className="sub">
        {row.mysqlOrigin
          ? `MySQL ${row.mysqlOrigin.legacyTable} #${row.mysqlOrigin.legacyId}`
          : row.rowChangedAt
            ? `${row.rowSourceKind ?? 'Changed'} · ${new Date(row.rowChangedAt).toLocaleString()}`
            : 'No recent changes to this row'}
      </p>

      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 12 }}>
        {selectedColumn && (
          <button
            type="button"
            className="btn sm"
            onClick={() => setInspectFullRow((v) => !v)}
          >
            {inspectFullRow ? `Only ${selectedColumn}` : 'View full row'}
          </button>
        )}
        <button
          type="button"
          className="btn sm"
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
          {copied === 'json' ? <Check size={12} /> : <Copy size={12} />}
          <span>{copied === 'json' ? 'Copied' : 'JSON'}</span>
        </button>
        <button
          type="button"
          className="btn sm"
          onClick={() => copyText('sql', buildSqlPreview(schemaName, tableName, columns, row))}
        >
          {copied === 'sql' ? <Check size={12} /> : <Code2 size={12} />}
          <span>{copied === 'sql' ? 'Copied' : 'SQL'}</span>
        </button>
      </div>

      <dl className="fields">
        {visibleColumns.map((col) => {
          const changed = row.changedCells[col.name];
          const val = row.values[col.name];
          const chgCls = changed
            ? changed.sourceKind === 'mysql_sync'
              ? 'chg sync'
              : changed.sourceKind === 'app_write'
                ? 'chg api'
                : 'chg'
            : '';
          return (
            <div key={col.name} className={chgCls}>
              <dt title={col.dataType}>{col.name}</dt>
              <dd>
                {changed && changed.sourceKind !== 'timestamp_fallback' ? (
                  <>
                    <s>{fmt(changed.beforeVal)}</s>
                    <em>{fmt(val)}</em>
                  </>
                ) : val === null || val === undefined ? (
                  <span style={{ color: 'var(--faint)' }}>NULL</span>
                ) : (
                  fmt(val)
                )}
              </dd>
            </div>
          );
        })}
      </dl>

      <h3>History ({visibleHistory.length})</h3>
      {loading && <p className="empty-note">Loading history…</p>}
      {historyError && (
        <div className="alert-note alert-err" role="alert">
          {historyError}
        </div>
      )}
      {!loading && !historyError && visibleHistory.length === 0 && (
        <p className="empty-note">
          {activeColumn ? (
            <>
              No recorded history for column <code>{activeColumn}</code> in the latest 100 events.
            </>
          ) : (
            <>
              No <code>jd_inspector.change_events</code> recorded for this row yet.
            </>
          )}
        </p>
      )}

      {visibleHistory.length > 0 && (
        <ul className="feed" style={{ marginTop: 8 }}>
          {visibleHistory.map((ev) => {
            const nodeCls =
              ev.op === 'INSERT'
                ? ev.sourceKind === 'mysql_sync'
                  ? 'node s'
                  : 'node a'
                : ev.op === 'DELETE'
                  ? 'node d'
                  : ev.sourceKind === 'mysql_sync'
                    ? 'node s'
                    : ev.sourceKind === 'app_write'
                      ? 'node api'
                      : 'node';
            return (
              <li key={ev.id}>
                <i className={nodeCls} />
                <div style={{ padding: '7px 10px' }}>
                  <span className="l1">
                    <span>
                      {ev.op} · {ev.sourceKind}
                    </span>
                    <time>{new Date(ev.occurredAt).toLocaleTimeString()}</time>
                  </span>
                  {ev.op === 'UPDATE' && (
                    <span className="l2">
                      {ev.changedCols
                        .filter((c) => !activeColumn || c === activeColumn)
                        .map((col, idx) => (
                          <div key={col} style={{ marginTop: idx > 0 ? 3 : 0 }}>
                            {col}: <s>{fmt(ev.beforeVals?.[col])}</s> → <em>{fmt(ev.afterVals?.[col])}</em>
                          </div>
                        ))}
                    </span>
                  )}
                  {ev.op === 'INSERT' && (
                    <span className="l2">Row added ({ev.changedCols.length} columns)</span>
                  )}
                  {ev.op === 'DELETE' && (
                    <pre className="code-block" style={{ marginTop: 6 }}>
                      {JSON.stringify(ev.beforeVals, null, 2)}
                    </pre>
                  )}
                  <span className="l3">
                    {ev.dbUser}
                    {ev.appName ? ` via ${ev.appName}` : ''} · tx #{ev.txId}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {auditEvents.length > 0 && (
        <>
          <h3>
            Audit events ({auditEvents.length})
          </h3>
          <pre className="code-block" style={{ marginTop: 6 }}>
            {JSON.stringify(auditEvents, null, 2)}
          </pre>
        </>
      )}
    </div>
  );
}
