import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Columns3,
  HardDrive,
  KeyRound,
  Search,
  Star,
  X,
} from 'lucide-react';
import type { AnnotatedRow, TableRowsResponse } from '../../server/types';

interface Props {
  data: TableRowsResponse | null;
  loading: boolean;
  fromCache: boolean;
  isPinned: boolean;
  onTogglePin: () => void;
  onAttachTrigger?: () => void;
  attachingTrigger?: boolean;
  wrapCells: boolean;
  monoValues: boolean;
  localSearch: string;
  onLocalSearchChange: (v: string) => void;
  dbSearch: string;
  onCommitDbSearch: (v: string) => void;
  hiddenCols: string[];
  onChangeHiddenCols: (next: string[]) => void;
  sortCol?: string;
  sortDir: 'asc' | 'desc';
  onSort: (col: string) => void;
  ignoreTs: boolean;
  onToggleIgnoreTs: (v: boolean) => void;
  page: number;
  pageSize: number;
  onPageChange: (p: number) => void;
  onPageSizeChange: (size: number) => void;
  onSelectRow: (row: AnnotatedRow) => void;
  onSelectCell: (row: AnnotatedRow, column: string) => void;
}

function formatCellValue(v: unknown, dataType?: string): {
  text: string;
  kind: 'null' | 'empty' | 'bool-true' | 'bool-false' | 'ts' | 'value';
  rawText: string;
} {
  if (v === null || v === undefined) {
    return { text: 'NULL', kind: 'null', rawText: 'NULL' };
  }
  if (typeof v === 'boolean') {
    return {
      text: v ? 'true' : 'false',
      kind: v ? 'bool-true' : 'bool-false',
      rawText: String(v),
    };
  }
  if (typeof v === 'string') {
    if (v.length === 0) return { text: 'empty', kind: 'empty', rawText: '""' };
    const dt = (dataType ?? '').toLowerCase();
    if (dt.includes('timestamp') || /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(v)) {
      const parsed = Date.parse(v);
      if (!Number.isNaN(parsed)) {
        const pretty = new Date(parsed).toLocaleString('en-IN', {
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        });
        return { text: pretty, kind: 'ts', rawText: v };
      }
    }
    return { text: v, kind: 'value', rawText: v };
  }
  if (typeof v === 'object') {
    try {
      const s = JSON.stringify(v);
      return { text: s, kind: 'value', rawText: s };
    } catch {
      const s = String(v);
      return { text: s, kind: 'value', rawText: s };
    }
  }
  const s = String(v);
  return { text: s, kind: 'value', rawText: s };
}

function isMonoColumn(dataType: string, isPk: boolean): boolean {
  if (isPk) return true;
  const dt = dataType.toLowerCase();
  return (
    dt.includes('int') ||
    dt.includes('numeric') ||
    dt.includes('decimal') ||
    dt.includes('double') ||
    dt.includes('real') ||
    dt.includes('uuid') ||
    dt.includes('json') ||
    dt.includes('bytea') ||
    dt.includes('inet') ||
    dt.includes('cidr') ||
    dt.includes('timestamp') ||
    dt === 'date'
  );
}

function rowChip(row: AnnotatedRow) {
  if (row.rowHighlight === 'deleted') {
    return <span className="status-chip chip-deleted">− Deleted</span>;
  }
  if (row.rowHighlight === 'mysql_new_row') {
    return <span className="status-chip chip-mysql_sync">⇄ New · Sync</span>;
  }
  if (row.rowHighlight === 'new_row') {
    return (
      <span className="status-chip chip-new_row">
        {row.rowSourceKind === 'timestamp_fallback' ? '+ New (ts)' : '+ New row'}
      </span>
    );
  }
  if (row.changedCellCount > 0) {
    const src = row.rowSourceKind;
    const cls =
      src === 'mysql_sync'
        ? 'chip-mysql_sync'
        : src === 'manual_edit'
          ? 'chip-manual_edit'
          : src === 'app_write'
            ? 'chip-app_write'
            : 'chip-unknown';
    const label =
      src === 'mysql_sync'
        ? '⇄ Sync'
        : src === 'manual_edit'
          ? '✎ Manual'
          : src === 'app_write'
            ? '◆ API'
            : src === 'unknown' ? 'Unknown source' : 'Timestamp only';
    return (
      <span className={`status-chip ${cls}`}>
        {label} ({row.changedCellCount})
      </span>
    );
  }
  return <span className="unchanged-label">unchanged</span>;
}

export function DataDiffGrid({
  data,
  loading,
  fromCache,
  isPinned,
  onTogglePin,
  onAttachTrigger,
  attachingTrigger,
  wrapCells,
  monoValues,
  localSearch,
  onLocalSearchChange,
  dbSearch,
  onCommitDbSearch,
  hiddenCols,
  onChangeHiddenCols,
  sortCol,
  sortDir,
  onSort,
  ignoreTs,
  onToggleIgnoreTs,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  onSelectRow,
  onSelectCell,
}: Props) {
  const [showColsMenu, setShowColsMenu] = useState(false);
  const [colFilter, setColFilter] = useState('');
  const colsMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showColsMenu) return;
    const onDocClick = (e: MouseEvent) => {
      if (colsMenuRef.current && !colsMenuRef.current.contains(e.target as Node)) {
        setShowColsMenu(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowColsMenu(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [showColsMenu]);

  const hiddenSet = useMemo(() => new Set(hiddenCols), [hiddenCols]);

  const visibleColumns = useMemo(() => {
    if (!data) return [];
    const filtered = data.columns.filter((c) => !hiddenSet.has(c.name));
    // Always keep at least 1 column visible
    return filtered.length > 0 ? filtered : data.columns.slice(0, 1);
  }, [data, hiddenSet]);

  const filteredColumnList = useMemo(() => {
    if (!data) return [];
    const q = colFilter.trim().toLowerCase();
    if (!q) return data.columns;
    return data.columns.filter(
      (c) => c.name.toLowerCase().includes(q) || c.dataType.toLowerCase().includes(q),
    );
  }, [data, colFilter]);

  // Instant PC-side row filter across ALL columns (zero DB load while typing!)
  const displayedRows = useMemo(() => {
    if (!data) return [];
    const q = localSearch.trim().toLowerCase();
    if (!q) return data.rows;
    return data.rows.filter((row) =>
      data.columns.some((col) => {
        const val = row.values[col.name];
        if (val === null || val === undefined) return false;
        const text = typeof val === 'object' ? JSON.stringify(val) : String(val);
        return text.toLowerCase().includes(q);
      }),
    );
  }, [data, localSearch]);

  if (!data) {
    return (
      <div className="empty-state" style={{ flex: 1 }}>
        <div className="empty-state-title">Select a table to inspect</div>
        <div style={{ fontSize: 12 }}>
          Choose a table from the sidebar or star your frequent tables to pin them at the top.
        </div>
      </div>
    );
  }

  const totalPages = Math.max(1, Math.ceil(data.totalRows / pageSize));
  const tableCls = `diff-table ${wrapCells ? 'wrap-cells' : ''} ${monoValues ? 'vals-mono' : ''}`;

  const toggleCol = (name: string) => {
    if (hiddenSet.has(name)) {
      onChangeHiddenCols(hiddenCols.filter((c) => c !== name));
    } else {
      // Prevent hiding the last remaining column
      if (data.columns.length - hiddenSet.size <= 1) return;
      onChangeHiddenCols([...hiddenCols, name]);
    }
  };

  return (
    <>
      <div className="sub-toolbar">
        <div className="table-title-group">
          <h1 className="table-heading" style={{ margin: 0 }}>
            {data.tableName}
          </h1>
          <span className="table-schema-pill">{data.schemaName}</span>
          <button
            type="button"
            className={`btn pin-header-btn ${isPinned ? 'pinned' : ''}`}
            onClick={onTogglePin}
            aria-pressed={isPinned}
            title={
              isPinned
                ? `Unpin ${data.schemaName}.${data.tableName}`
                : `Pin ${data.schemaName}.${data.tableName} to sidebar`
            }
          >
            <Star size={11} fill={isPinned ? 'currentColor' : 'none'} strokeWidth={1.75} />
            <span>{isPinned ? 'Pinned' : 'Pin'}</span>
          </button>

          {fromCache && (
            <span
              className="cache-badge"
              title="Loaded from your PC's RAM cache — zero DB queries used"
            >
              <HardDrive size={10} /> PC cache
            </span>
          )}

          {data.relKind === 'v' || data.relKind === 'm' ? (
            <span
              className="cache-badge"
              title="Read-only PostgreSQL view — triggers attach to base tables"
            >
              View · read-only
            </span>
          ) : !data.trackerAttached ? (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <span
                className="status-chip chip-manual_edit"
                title="Trigger not attached on this table yet — click Attach trigger to start highlighting changes"
              >
                Trigger not attached
              </span>
              {onAttachTrigger && (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ height: 22, padding: '0 8px', fontSize: 11 }}
                  onClick={onAttachTrigger}
                  disabled={attachingTrigger}
                >
                  {attachingTrigger ? 'Attaching…' : 'Attach trigger'}
                </button>
              )}
            </span>
          ) : null}

          {/* PC-instant filter + Enter/button for full-table DB search */}
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <div className="filter-wrap">
              <Search size={13} className="filter-icon" />
              <input
                className="text-input filter-input"
                style={{ width: 220 }}
                placeholder="Filter on PC (Enter = search DB)"
                value={localSearch}
                onChange={(e) => onLocalSearchChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    onCommitDbSearch(localSearch.trim());
                  }
                }}
              />
              {(localSearch || dbSearch) && (
                <button
                  type="button"
                  className="filter-clear"
                  onClick={() => {
                    onLocalSearchChange('');
                    if (dbSearch) onCommitDbSearch('');
                  }}
                  aria-label="Clear search"
                >
                  <X size={12} />
                </button>
              )}
            </div>
            <button
              type="button"
              className={`btn ${dbSearch && dbSearch === localSearch.trim() ? 'btn-active-soft' : ''}`}
              style={{ height: 28, padding: '0 8px', fontSize: 11 }}
              onClick={() => onCommitDbSearch(localSearch.trim())}
              title="Run full-table search across all non-sensitive columns on Postgres"
            >
              Search DB
            </button>
          </div>

          {/* Columns Visibility Picker (all columns visible by default, stored on PC) */}
          <div className="popover-anchor" ref={colsMenuRef}>
            <button
              type="button"
              className={`btn ${hiddenCols.length > 0 ? 'btn-active-soft' : ''}`}
              style={{ height: 28, padding: '0 8px', fontSize: 11 }}
              onClick={() => setShowColsMenu((v) => !v)}
              aria-expanded={showColsMenu}
              title="Show or hide columns on your PC"
            >
              <Columns3 size={12} />
              <span className="mono">
                {visibleColumns.length}/{data.columns.length} cols
              </span>
            </button>

            {showColsMenu && (
              <div className="popover-panel" style={{ right: 'auto', left: 0, width: 260 }}>
                <div className="popover-title">
                  <span>Columns ({visibleColumns.length}/{data.columns.length})</span>
                  {hiddenCols.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-quiet"
                      style={{ height: 22, padding: '0 6px', fontSize: 11 }}
                      onClick={() => onChangeHiddenCols([])}
                    >
                      Show all
                    </button>
                  )}
                </div>
                <input
                  className="text-input"
                  placeholder="Find column…"
                  value={colFilter}
                  onChange={(e) => setColFilter(e.target.value)}
                />
                <div className="columns-list">
                  {filteredColumnList.map((col) => {
                    const checked = !hiddenSet.has(col.name);
                    return (
                      <label key={col.name} className="popover-toggle-row" style={{ gap: 8 }}>
                        <span
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 6,
                            minWidth: 0,
                          }}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleCol(col.name)}
                          />
                          <span
                            className="mono"
                            style={{
                              fontSize: 11.5,
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {col.name}
                          </span>
                        </span>
                        <span className="mono muted" style={{ fontSize: 10, flexShrink: 0 }}>
                          {col.isPk ? 'PK' : col.dataType.slice(0, 12)}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <label className="sidebar-toggle-row" style={{ gap: 6, fontSize: 11.5 }}>
            <input
              type="checkbox"
              checked={ignoreTs}
              onChange={(e) => onToggleIgnoreTs(e.target.checked)}
            />
            <span>Hide updated_at / last_seen_at changes</span>
          </label>
          <span className="muted" style={{ fontSize: 11.5 }}>
            Click a colored cell for its history
          </span>
        </div>
      </div>

      <div className="muted" style={{ padding: '6px 14px', fontSize: 12 }}>
        Amber: manual / unknown source · Purple: API · Cyan: sync · Green: inserted · Red: deleted.
        {' '}Highlights cover the selected time window.
        {!data.trackerAttached && ' Exact cell tracking is inactive for this table. Enable Setup Triggers to capture future changes.'}
        {data.pkCols.length === 0 && ' No primary key: identical rows cannot be distinguished and history may split after edits. Add a primary key for reliable row history.'}
      </div>
      <div className="grid-wrap">
        <table className={tableCls}>
          <thead>
            <tr>
              <th className="sticky-gutter">Change</th>
              {visibleColumns.map((col) => {
                const isSorted = sortCol === col.name;
                return (
                  <th
                    key={col.name}
                    onClick={() => onSort(col.name)}
                    style={{ cursor: 'pointer' }}
                    title={`${col.name} (${col.dataType})${col.nullable ? ' · nullable' : ' · NOT NULL'} — click to sort`}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      {col.isPk && <KeyRound size={11} color="var(--diff-manual-bar)" />}
                      <span className="mono">{col.name}</span>
                      {isSorted &&
                        (sortDir === 'asc' ? <ArrowUp size={11} /> : <ArrowDown size={11} />)}
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody>
            {displayedRows.length === 0 && (
              <tr>
                <td
                  colSpan={visibleColumns.length + 1}
                  style={{ padding: 0, cursor: 'default' }}
                >
                  <div className="empty-state">
                    <div className="empty-state-title">
                      {loading ? 'Loading rows…' : 'No matching rows'}
                    </div>
                    <div style={{ fontSize: 12 }}>
                      {loading
                        ? `Reading ${data.schemaName}.${data.tableName} in read-only mode.`
                        : localSearch.trim() && !dbSearch
                          ? 'No rows on this page match your PC filter. Press Enter or click "Search DB" to search the whole table.'
                          : `Nothing matched "${data.tab}" in the selected time window.`}
                    </div>
                  </div>
                </td>
              </tr>
            )}

            {displayedRows.map((row, idx) => {
              const rowCls =
                row.rowHighlight === 'new_row'
                  ? 'row-new_row'
                  : row.rowHighlight === 'mysql_new_row'
                    ? 'row-mysql_new_row'
                    : row.rowHighlight === 'deleted'
                      ? 'row-deleted'
                      : row.changedCellCount > 0
                        ? `row-has_changes row-src-${row.rowSourceKind}`
                        : '';
              return (
                <tr
                  key={`${row.pkText}-${page}-${idx}`}
                  className={rowCls}
                  onClick={() => onSelectRow(row)}
                >
                  <td className="sticky-gutter">
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      {rowChip(row)}
                      {row.mysqlOrigin && (
                        <span className="mono mysql-origin-label">
                          MySQL #{row.mysqlOrigin.legacyId}
                        </span>
                      )}
                    </div>
                  </td>

                  {visibleColumns.map((col) => {
                    const val = row.values[col.name];
                    const changed = row.changedCells[col.name];
                    const cellCls = changed ? `cell-${changed.sourceKind}` : '';
                    const formatted = formatCellValue(val, col.dataType);
                    const oldFormatted = changed
                      ? formatCellValue(changed.beforeVal, col.dataType).rawText
                      : null;
                    const useMono = monoValues || isMonoColumn(col.dataType, col.isPk);
                    const tooltip = changed
                      ? `${changed.sourceKind.toUpperCase()} by ${changed.dbUser}${changed.appName ? ` via ${changed.appName}` : ''}\nBefore: ${oldFormatted}\nAfter: ${formatted.rawText}\nAt: ${new Date(changed.occurredAt).toLocaleString()}`
                      : formatted.rawText;

                    return (
                      <td key={col.name} className={cellCls} title={tooltip}
                        tabIndex={changed ? 0 : undefined}
                        aria-label={changed ? `${col.name} changed. Open cell history` : undefined}
                        onClick={changed ? (e) => { e.stopPropagation(); onSelectCell(row, col.name); } : undefined}
                        onKeyDown={changed ? (e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault(); onSelectCell(row, col.name);
                          }
                        } : undefined}
                      >
                        {changed && changed.sourceKind !== 'timestamp_fallback' && (
                          <>
                            <span className="cell-old-preview">{oldFormatted}</span>
                            <span className="cell-arrow">→</span>
                          </>
                        )}
                        {formatted.kind === 'null' ? (
                          <span className="null-pill">NULL</span>
                        ) : formatted.kind === 'empty' ? (
                          <span className="cell-empty">empty</span>
                        ) : formatted.kind === 'bool-true' || formatted.kind === 'bool-false' ? (
                          <span
                            className={`bool-pill ${
                              formatted.kind === 'bool-true' ? 'bool-true' : 'bool-false'
                            }`}
                          >
                            <span className="bool-dot" />
                            {formatted.text}
                          </span>
                        ) : (
                          <span
                            className={`cell-val ${
                              formatted.kind === 'ts'
                                ? 'ts-cell'
                                : useMono
                                  ? 'cell-mono'
                                  : ''
                            }`}
                          >
                            {formatted.text}
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="footer-bar">
        <div>
          Showing <strong className="mono">{displayedRows.length}</strong>
          {localSearch.trim() && displayedRows.length !== data.rows.length ? (
            <span className="muted"> (filtered from {data.rows.length} on page)</span>
          ) : null}{' '}
          of{' '}
          <strong className="mono">
            {data.isEstimatedCount ? `~${data.totalRows.toLocaleString()}` : data.totalRows.toLocaleString()}
          </strong>{' '}
          rows
          {dbSearch && (
            <span className="muted" style={{ marginLeft: 8 }}>
              · DB filter: <span className="mono">{dbSearch}</span>
            </span>
          )}
          {data.pkCols.length > 0 ? (
            <span className="muted" style={{ marginLeft: 12 }}>
              PK: <span className="mono">{data.pkCols.join(', ')}</span>
            </span>
          ) : (
            <span className="muted" style={{ marginLeft: 12 }}>
              No PK (all columns readable)
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <select
            className="select-input"
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            aria-label="Rows per page"
          >
            <option value={25}>25 / page</option>
            <option value={50}>50 / page</option>
            <option value={100}>100 / page</option>
            <option value={200}>200 / page</option>
          </select>

          <button
            type="button"
            className="btn"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
          >
            <ChevronLeft size={14} /> Prev
          </button>
          <span className="mono" style={{ fontSize: 11.5 }}>
            Page {page} / {totalPages}
          </span>
          <button
            type="button"
            className="btn"
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
          >
            Next <ChevronRight size={14} />
          </button>
        </div>
      </div>
    </>
  );
}
