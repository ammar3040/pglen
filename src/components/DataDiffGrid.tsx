import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Columns3,
  Pin,
  RefreshCw,
  Search,
  WrapText,
  X,
  Zap,
} from 'lucide-react';
import type { AnnotatedRow, ColorTab, TableRowsResponse } from '../../server/types';

interface Props {
  dbName: string;
  data: TableRowsResponse | null;
  loading: boolean;
  error: string | null;
  sampleBanner?: string | null;
  onExitSample?: () => void;
  onStartTour?: () => void;
  onConfigureConnection: () => void;
  activeTab: ColorTab;
  onChangeTab: (tab: ColorTab) => void;
  onRefresh: () => void;
  isPinned: boolean;
  onTogglePin: () => void;
  onAttachTrigger?: () => void;
  attachingTrigger?: boolean;
  wrapCells: boolean;
  onToggleWrap: () => void;
  localSearch: string;
  onLocalSearchChange: (v: string) => void;
  dbSearch: string;
  onCommitDbSearch: (v: string) => void;
  hiddenCols: string[];
  onChangeHiddenCols: (next: string[]) => void;
  sortCol?: string;
  sortDir: 'asc' | 'desc';
  onSort: (col: string) => void;
  onClearSort: () => void;
  ignoreTs: boolean;
  onToggleIgnoreTs: (v: boolean) => void;
  selectedRowPk: string | null;
  onSelectRow: (row: AnnotatedRow) => void;
  onSelectCell: (row: AnnotatedRow, column: string) => void;
  page: number;
}

const NUMERIC_RE = /^(int|smallint|bigint|numeric|decimal|double|real|float|serial|bigserial)/i;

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
        const pretty = new Date(parsed).toLocaleString(undefined, {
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

function rowMarker(row: AnnotatedRow): { cls: string; glyph: string; label: string } | null {
  if (row.rowHighlight === 'deleted') return { cls: 'r-d', glyph: '−', label: 'Deleted' };
  if (row.rowHighlight === 'mysql_new_row') return { cls: 'r-s', glyph: '⇄', label: 'New · Sync' };
  if (row.rowHighlight === 'new_row') return { cls: 'r-a', glyph: '+', label: 'Added' };
  if (row.changedCellCount > 0) {
    if (row.rowSourceKind === 'mysql_sync') return { cls: 'r-s', glyph: '⇄', label: 'Sync edit' };
    if (row.rowSourceKind === 'app_write') return { cls: 'r-api', glyph: '◆', label: 'API edit' };
    return { cls: 'r-m', glyph: '~', label: 'Modified' };
  }
  return null;
}

function cellDiffClass(sourceKind: string): string {
  if (sourceKind === 'mysql_sync') return 'c-sync';
  if (sourceKind === 'app_write') return 'c-api';
  if (sourceKind === 'timestamp_fallback') return 'c-ts';
  if (sourceKind === 'unknown') return 'c-unknown';
  return 'c-m';
}

export function DataDiffGrid({
  dbName,
  data,
  loading,
  error,
  sampleBanner,
  onExitSample,
  onStartTour,
  onConfigureConnection,
  activeTab,
  onChangeTab,
  onRefresh,
  isPinned,
  onTogglePin,
  onAttachTrigger,
  attachingTrigger,
  wrapCells,
  onToggleWrap,
  localSearch,
  onLocalSearchChange,
  dbSearch,
  onCommitDbSearch,
  hiddenCols,
  onChangeHiddenCols,
  sortCol,
  sortDir,
  onSort,
  onClearSort,
  ignoreTs,
  onToggleIgnoreTs,
  selectedRowPk,
  onSelectRow,
  onSelectCell,
  page,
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
      <main className="main">
        {sampleBanner && (
        <div className="banner" role="status">
          <Zap size={16} className="b-ic" />
          <p>{sampleBanner}</p>
          {onStartTour && (
            <button type="button" className="btn sm" onClick={onStartTour}>
              Start tour
            </button>
          )}
          <button type="button" className="btn primary sm" onClick={onConfigureConnection}>
            Connect database
          </button>
          {onExitSample && (
            <button type="button" className="btn sm" onClick={onExitSample}>
              Exit preview
            </button>
          )}
        </div>
      )}

      {error && (
          <div className="banner error" role="alert">
            <Zap size={16} className="b-ic" />
            <p>{error}</p>
            <button type="button" className="btn primary sm" onClick={onConfigureConnection}>
              Configure connection
            </button>
          </div>
        )}
        <div className="no-rows" style={{ margin: 'auto' }}>
          <h3>{loading ? 'Loading table…' : 'Select a table to inspect'}</h3>
          <p>
            {loading
              ? 'Reading schema and rows in read-only mode.'
              : 'Choose a table from the sidebar, or open Connections to configure Local, Staging, or Live.'}
          </p>
        </div>
      </main>
    );
  }

  const isView = data.relKind === 'v' || data.relKind === 'm';
  const toggleCol = (name: string) => {
    if (hiddenSet.has(name)) {
      onChangeHiddenCols(hiddenCols.filter((c) => c !== name));
    } else {
      if (data.columns.length - hiddenSet.size <= 1) return;
      onChangeHiddenCols([...hiddenCols, name]);
    }
  };

  const tabs: ReadonlyArray<{
    id: ColorTab;
    label: string;
    sw?: string;
    count: number;
    hint: string;
  }> = [
    { id: 'all', label: 'All', count: data.counts.all, hint: 'All rows with recent changes lifted to page 1' },
    { id: 'new_row', label: 'Added', sw: 'a', count: data.counts.newRows, hint: 'Newly inserted rows' },
    { id: 'manual_edit', label: 'Manual', sw: 'm', count: data.counts.manualUpdates, hint: 'Manual edits (pgAdmin / psql / SQL)' },
    { id: 'mysql_sync', label: 'Sync', sw: 's', count: data.counts.mysqlSync, hint: 'One-way MySQL → PG sync writes' },
    { id: 'app_write', label: 'API', sw: 'api', count: data.counts.appWrites, hint: 'Backend API / worker updates' },
    { id: 'deleted', label: 'Deleted', sw: 'd', count: data.counts.deleted, hint: 'Recently deleted rows' },
  ];

  const totalChanged =
    data.counts.newRows +
    data.counts.manualUpdates +
    data.counts.mysqlSync +
    data.counts.appWrites +
    data.counts.deleted;

  return (
    <main className="main">
      <div className="thead">
        <span className="brace">
          {`{ ${dbName || 'postgres'} / ${data.schemaName} `}
          <i>{'}_'}</i>
        </span>

        <div className="title-row">
          <h1 tabIndex={-1}>
            {data.tableName}
            {isView && <span className="tag">view</span>}
          </h1>
          <div className="actions">
            <button
              type="button"
              className="btn"
              aria-pressed={isPinned}
              onClick={onTogglePin}
              title={isPinned ? 'Unpin table' : 'Pin table to sidebar'}
            >
              <Pin size={15} fill={isPinned ? 'currentColor' : 'none'} />
              <span>{isPinned ? 'Pinned' : 'Pin'}</span>
            </button>

            <div className="popover-anchor" ref={colsMenuRef}>
              <button
                type="button"
                className="btn"
                aria-haspopup="true"
                aria-expanded={showColsMenu}
                onClick={() => setShowColsMenu((v) => !v)}
                title="Show or hide columns on this computer"
              >
                <Columns3 size={15} />
                <span>
                  {visibleColumns.length}/{data.columns.length} cols
                </span>
              </button>

              {showColsMenu && (
                <div className="pop" role="dialog" aria-label="Choose columns">
                  <div className="ph">
                    <span>Columns in {data.tableName}</span>
                    {hiddenCols.length > 0 && (
                      <button type="button" onClick={() => onChangeHiddenCols([])}>
                        Show all
                      </button>
                    )}
                  </div>
                  <div style={{ padding: '0 4px 6px' }}>
                    <input
                      className="field-input"
                      style={{ height: 30, fontSize: 12 }}
                      placeholder="Find column…"
                      value={colFilter}
                      onChange={(e) => setColFilter(e.target.value)}
                    />
                  </div>
                  <div className="pop-scroll">
                    {filteredColumnList.map((col) => {
                      const checked = !hiddenSet.has(col.name);
                      return (
                        <label key={col.name}>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleCol(col.name)}
                          />
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {col.name}
                          </span>
                          <span className="type">{col.isPk ? 'PK' : col.dataType}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              className="btn"
              aria-pressed={wrapCells}
              onClick={onToggleWrap}
              title="Wrap long cell text"
            >
              <WrapText size={15} />
              <span>Wrap</span>
            </button>

            <button
              type="button"
              className="btn primary"
              onClick={onRefresh}
              disabled={loading}
              title="Refresh rows from PostgreSQL"
            >
              <RefreshCw size={15} className={loading ? 'spin' : undefined} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        <div className="meta">
          <span>
            <b>
              {data.isEstimatedCount
                ? `~${data.counts.all.toLocaleString()}`
                : data.counts.all.toLocaleString()}
            </b>{' '}
            rows
          </span>
          <span>
            <b>{data.columns.length}</b> columns
          </span>
          <span>
            Key <b>{data.pkCols.length > 0 ? data.pkCols.join(', ') : 'none — matched by row hash'}</b>
          </span>
          {isView ? (
            <span>Views are read as they are</span>
          ) : data.trackerAttached ? (
            <span className="ok">● Tracking changes</span>
          ) : (
            <span className="off">● Not tracked yet</span>
          )}
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={ignoreTs}
              onChange={(e) => onToggleIgnoreTs(e.target.checked)}
              style={{ width: 13, height: 13 }}
            />
            <span>Hide updated_at / last_seen_at</span>
          </label>
        </div>

        <div className="controls" data-tour="tabs">
          <div className="tabs" role="group" aria-label="Show rows">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={activeTab === t.id}
                onClick={() => onChangeTab(t.id)}
                title={t.hint}
              >
                {t.sw && <i className={`sw ${t.sw}`} />}
                <span>{t.label}</span>
                <span className="n">{t.count.toLocaleString()}</span>
              </button>
            ))}
          </div>

          <div className="filter">
            <Search size={14} className="f-ic" />
            <label className="sr" htmlFor="rowFilterInput">
              Filter rows
            </label>
            <input
              id="rowFilterInput"
              type="search"
              placeholder="Filter this page (Enter = search DB)"
              value={localSearch}
              onChange={(e) => onLocalSearchChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  onCommitDbSearch(localSearch.trim());
                }
              }}
              autoComplete="off"
            />
            {(localSearch || dbSearch) && (
              <button
                type="button"
                className="filter-clear"
                aria-label="Clear filter"
                onClick={() => {
                  onLocalSearchChange('');
                  if (dbSearch) onCommitDbSearch('');
                }}
              >
                <X size={12} />
              </button>
            )}
          </div>
        </div>
      </div>

      {sampleBanner && (
        <div className="banner" role="status">
          <Zap size={16} className="b-ic" />
          <p>{sampleBanner}</p>
          {onStartTour && (
            <button type="button" className="btn sm" onClick={onStartTour}>
              Start tour
            </button>
          )}
          <button type="button" className="btn primary sm" onClick={onConfigureConnection}>
            Connect database
          </button>
          {onExitSample && (
            <button type="button" className="btn sm" onClick={onExitSample}>
              Exit preview
            </button>
          )}
        </div>
      )}

      {error && (
        <div className="banner error" role="alert">
          <Zap size={16} className="b-ic" />
          <p>{error}</p>
          <button type="button" className="btn sm" onClick={onConfigureConnection}>
            Connections
          </button>
        </div>
      )}

      {!isView && !data.trackerAttached && (
        <div className="banner" data-tour="tracker">
          <Zap size={16} className="b-ic" />
          <p>
            <b>{data.tableName} isn’t tracked yet.</b> Attach the trigger and PgLens will start highlighting added, changed, and deleted rows from now on.
          </p>
          {onAttachTrigger && (
            <button
              type="button"
              className="btn primary sm"
              disabled={attachingTrigger}
              onClick={onAttachTrigger}
            >
              {attachingTrigger ? 'Attaching…' : 'Attach trigger'}
            </button>
          )}
        </div>
      )}

      <div className="hint" aria-live="polite">
        {dbSearch && (
          <>
            <span className="chip">
              Whole table: “{dbSearch}”
              <button
                type="button"
                aria-label="Clear whole-table search"
                onClick={() => onCommitDbSearch('')}
              >
                <X size={11} />
              </button>
            </span>
            <span>{data.totalRows.toLocaleString()} matching row{data.totalRows === 1 ? '' : 's'}</span>
          </>
        )}
        {sortCol && (
          <span className="chip">
            Sorted by {sortCol} {sortDir === 'asc' ? '↑' : '↓'}
            <button type="button" aria-label="Clear sorting" onClick={onClearSort}>
              <X size={11} />
            </button>
          </span>
        )}
        {localSearch.trim() ? (
          <span>
            Showing {displayedRows.length} of {data.rows.length} rows on this page. Press <kbd>Enter</kbd> to search the whole table.
          </span>
        ) : !sortCol && !dbSearch && activeTab === 'all' && data.trackerAttached && totalChanged > 0 ? (
          <span>
            {totalChanged} recent change{totalChanged === 1 ? ' is' : 's are'} highlighted and lifted to page 1. Click a row or colored cell to inspect.
          </span>
        ) : null}
      </div>

      <div className="grid-wrap" aria-busy={loading} data-tour="grid">
        {loading && <div className="grid-loading-bar" role="status" aria-label="Loading rows" />}
        {displayedRows.length === 0 ? (
          <div className="no-rows">
            <h3>
              {loading
                ? 'Loading rows…'
                : localSearch.trim() || dbSearch
                  ? 'No rows match'
                  : 'Nothing here'}
            </h3>
            <p>
              {loading
                ? `Reading ${data.schemaName}.${data.tableName} in read-only mode.`
                : localSearch.trim() && !dbSearch
                  ? 'Nothing on this page matches. Press Enter to search the whole table.'
                  : dbSearch
                    ? 'No row in this table contains that text.'
                    : activeTab === 'all'
                      ? 'This table is empty.'
                      : 'No rows with this kind of change in the selected time window.'}
            </p>
          </div>
        ) : (
          <table className="grid">
            <caption className="sr">
              {data.schemaName}.{data.tableName} rows, page {page}
            </caption>
            <thead>
              <tr>
                <th className="mk" scope="col">
                  <span className="sr">Change</span>
                </th>
                {visibleColumns.map((col) => {
                  const isSorted = sortCol === col.name;
                  const isNum = NUMERIC_RE.test(col.dataType);
                  return (
                    <th
                      key={col.name}
                      scope="col"
                      className={isNum ? 'num' : undefined}
                      aria-sort={isSorted ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'}
                    >
                      <button
                        type="button"
                        onClick={() => onSort(col.name)}
                        title={`${col.name} (${col.dataType})${col.nullable ? ' · nullable' : ' · NOT NULL'} — click to sort`}
                      >
                        {col.isPk && (
                          <span className="key" title="Primary key">
                            PK
                          </span>
                        )}
                        <span>{col.name}</span>
                        <span className="type">{col.udtName || col.dataType}</span>
                        <span className="arrow" aria-hidden="true">
                          {isSorted ? (sortDir === 'asc' ? '▲' : '▼') : ''}
                        </span>
                      </button>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {displayedRows.map((row, idx) => {
                const marker = rowMarker(row);
                const selected = selectedRowPk !== null && row.pkText === selectedRowPk;
                return (
                  <tr
                    key={`${row.pkText}-${page}-${idx}`}
                    className={marker?.cls}
                    tabIndex={idx === 0 || selected ? 0 : -1}
                    aria-selected={selected}
                    onClick={() => onSelectRow(row)}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return;
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectRow(row);
                      } else if (e.key === 'ArrowDown' && e.currentTarget.nextElementSibling) {
                        e.preventDefault();
                        (e.currentTarget.nextElementSibling as HTMLElement).focus();
                      } else if (e.key === 'ArrowUp' && e.currentTarget.previousElementSibling) {
                        e.preventDefault();
                        (e.currentTarget.previousElementSibling as HTMLElement).focus();
                      }
                    }}
                  >
                    <td className="mk">
                      {marker && (
                        <span
                          className="mk-badge"
                          title={
                            row.mysqlOrigin
                              ? `${marker.label} · MySQL #${row.mysqlOrigin.legacyId}`
                              : marker.label
                          }
                        >
                          {marker.glyph}
                        </span>
                      )}
                    </td>
                    {visibleColumns.map((col) => {
                      const val = row.values[col.name];
                      const changed = row.changedCells[col.name];
                      const formatted = formatCellValue(val, col.dataType);
                      const isNum = NUMERIC_RE.test(col.dataType);
                      const oldRaw = changed
                        ? formatCellValue(changed.beforeVal, col.dataType).rawText
                        : null;
                      const tooltip = changed
                        ? `${changed.sourceKind.toUpperCase()} by ${changed.dbUser}${changed.appName ? ` via ${changed.appName}` : ''}\nBefore: ${oldRaw}\nAfter: ${formatted.rawText}\nAt: ${new Date(changed.occurredAt).toLocaleString()}`
                        : formatted.rawText;

                      const cls = [
                        isNum ? 'num' : '',
                        changed ? cellDiffClass(changed.sourceKind) : '',
                      ]
                        .filter(Boolean)
                        .join(' ');

                      return (
                        <td
                          key={col.name}
                          className={cls || undefined}
                          title={tooltip}
                          tabIndex={changed ? 0 : undefined}
                          onClick={
                            changed
                              ? (e) => {
                                  e.stopPropagation();
                                  onSelectCell(row, col.name);
                                }
                              : undefined
                          }
                          onKeyDown={
                            changed
                              ? (e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    onSelectCell(row, col.name);
                                  }
                                }
                              : undefined
                          }
                        >
                          {changed && changed.sourceKind !== 'timestamp_fallback' && (
                            <span className="old-inline">{oldRaw}</span>
                          )}
                          {formatted.kind === 'null' ? (
                            <span className="null">NULL</span>
                          ) : formatted.kind === 'empty' ? (
                            <span className="empty-val">empty</span>
                          ) : formatted.kind === 'bool-true' ? (
                            <span className="pill good">true</span>
                          ) : formatted.kind === 'bool-false' ? (
                            <span className="pill bad">false</span>
                          ) : (
                            formatted.text
                          )}
                        </td>
                      );
                    })}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </main>
  );
}
