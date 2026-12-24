import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Globe, Layers, Pin, Search, Star, X } from 'lucide-react';
import type { EnvId, TableSummary } from '../../server/types';

interface Props {
  activeEnv: EnvId;
  tables: TableSummary[];
  selectedSchema: string;
  selectedTable: string;
  onSelectTable: (schema: string, table: string) => void;
  pinnedKeys: string[];
  pinScopeShared: boolean;
  onTogglePinScope: () => void;
  onTogglePin: (fullName: string) => void;
  onReorderPins: (nextKeys: string[]) => void;
}

function dominantColor(t: TableSummary): string {
  if (t.recentDeletes > 0) return 'var(--diff-deleted-bar)';
  if (t.recentManualUpdates > 0) return 'var(--diff-manual-bar)';
  if (t.recentMysqlSync > 0) return 'var(--diff-sync-bar)';
  if (t.recentInserts > 0) return 'var(--diff-added-bar)';
  return 'var(--diff-api-bar)';
}

function changeTotal(t: TableSummary): number {
  return t.totalRecentEvents > 0 ? t.totalRecentEvents : t.recentMysqlSync;
}

export function SchemaSidebar({
  activeEnv,
  tables,
  selectedSchema,
  selectedTable,
  onSelectTable,
  pinnedKeys,
  pinScopeShared,
  onTogglePinScope,
  onTogglePin,
  onReorderPins,
}: Props) {
  const [filter, setFilter] = useState('');
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [pinnedCollapsed, setPinnedCollapsed] = useState(false);
  const [draggedKey, setDraggedKey] = useState<string | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const filterRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      filterRef.current?.focus();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const tableMap = useMemo(() => {
    const m = new Map<string, TableSummary>();
    for (const t of tables) m.set(t.fullName, t);
    return m;
  }, [tables]);

  const pinnedSet = useMemo(() => new Set(pinnedKeys), [pinnedKeys]);

  const grouped = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const map = new Map<string, TableSummary[]>();
    for (const t of tables) {
      if (onlyChanged && t.totalRecentEvents === 0 && t.recentMysqlSync === 0) continue;
      if (q && !t.fullName.toLowerCase().includes(q)) continue;
      const list = map.get(t.schemaName) ?? [];
      list.push(t);
      map.set(t.schemaName, list);
    }
    return Array.from(map.entries()).sort((a, b) => {
      const aChanges = a[1].reduce((s, r) => s + r.totalRecentEvents, 0);
      const bChanges = b[1].reduce((s, r) => s + r.totalRecentEvents, 0);
      if (aChanges !== bChanges) return bChanges - aChanges;
      return a[0].localeCompare(b[0]);
    });
  }, [tables, filter, onlyChanged]);

  const changedTableCount = useMemo(
    () => tables.filter((t) => t.totalRecentEvents > 0 || t.recentMysqlSync > 0).length,
    [tables],
  );

  const handleDropOnPin = (targetKey: string) => {
    if (!draggedKey || draggedKey === targetKey) {
      setDraggedKey(null);
      setDragOverKey(null);
      return;
    }
    const fromIdx = pinnedKeys.indexOf(draggedKey);
    const toIdx = pinnedKeys.indexOf(targetKey);
    if (fromIdx === -1 || toIdx === -1) {
      setDraggedKey(null);
      setDragOverKey(null);
      return;
    }
    const next = [...pinnedKeys];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved!);
    onReorderPins(next);
    setDraggedKey(null);
    setDragOverKey(null);
  };

  return (
    <aside className="sidebar" aria-label="Database tables">
      <div className="sidebar-head">
        <div className="filter-wrap">
          <Search size={13} className="filter-icon" />
          <input
            ref={filterRef}
            className="text-input filter-input"
            placeholder="Filter tables… (/)"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            aria-label="Filter schema or table"
          />
          {filter && (
            <button
              type="button"
              className="filter-clear"
              onClick={() => {
                setFilter('');
                filterRef.current?.focus();
              }}
              aria-label="Clear filter"
            >
              <X size={12} />
            </button>
          )}
        </div>

        <label className="sidebar-toggle-row">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <input
              type="checkbox"
              checked={onlyChanged}
              onChange={(e) => setOnlyChanged(e.target.checked)}
            />
            Only changed tables
          </span>
          <span className="mono schema-count">
            {changedTableCount}/{tables.length}
          </span>
        </label>
      </div>

      {/* Pinned Tables */}
      <section className="pinned-section" aria-label="Pinned tables">
        <div className="section-heading-row">
          <button
            type="button"
            className="section-toggle"
            onClick={() => setPinnedCollapsed((v) => !v)}
            aria-expanded={!pinnedCollapsed}
          >
            {pinnedCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
            <Pin size={10} />
            <span>Pinned</span>
            <span className="mono schema-count">{pinnedKeys.length}</span>
          </button>

          <button
            type="button"
            className={`pin-scope-btn ${pinScopeShared ? 'active' : ''}`}
            onClick={onTogglePinScope}
            title={
              pinScopeShared
                ? 'Pins are shared across Local, Staging, and Live — click to make per-environment'
                : `Pins are stored for ${activeEnv} only — click to share across all environments`
            }
          >
            {pinScopeShared ? <Globe size={10} /> : <Layers size={10} />}
            <span>{pinScopeShared ? 'All envs' : 'This env'}</span>
          </button>
        </div>

        {!pinnedCollapsed && (
          <>
            {pinnedKeys.length === 0 ? (
              <div className="pinned-empty">Star a table to keep it here.</div>
            ) : (
              <div className="pinned-list">
                {pinnedKeys.map((fullName) => {
                  const found = tableMap.get(fullName);
                  const dotIdx = fullName.indexOf('.');
                  const schema = dotIdx >= 0 ? fullName.slice(0, dotIdx) : '';
                  const table = dotIdx >= 0 ? fullName.slice(dotIdx + 1) : fullName;
                  const active =
                    Boolean(found) && schema === selectedSchema && table === selectedTable;
                  const total = found ? changeTotal(found) : 0;

                  return (
                    <div
                      key={fullName}
                      className={`table-row ${active ? 'selected' : ''} ${
                        !found ? 'missing' : ''
                      } ${dragOverKey === fullName ? 'drag-over' : ''}`}
                      draggable
                      onDragStart={(e) => {
                        setDraggedKey(fullName);
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', fullName);
                      }}
                      onDragOver={(e) => {
                        if (!draggedKey || draggedKey === fullName) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        setDragOverKey(fullName);
                      }}
                      onDragLeave={() => {
                        if (dragOverKey === fullName) setDragOverKey(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        handleDropOnPin(fullName);
                      }}
                      onDragEnd={() => {
                        setDraggedKey(null);
                        setDragOverKey(null);
                      }}
                    >
                      <button
                        type="button"
                        className="table-btn"
                        disabled={!found}
                        onClick={() => found && onSelectTable(found.schemaName, found.tableName)}
                        title={
                          found
                            ? `${found.fullName} (~${found.estimatedRows} rows) — drag to reorder`
                            : `${fullName} — not in ${activeEnv}`
                        }
                      >
                        <span
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            minWidth: 0,
                            overflow: 'hidden',
                          }}
                        >
                          <span className="mono table-name">{table}</span>
                          {found ? (
                            <span className="mono table-schema-hint">{schema}</span>
                          ) : (
                            <span className="table-schema-hint">not in {activeEnv}</span>
                          )}
                        </span>

                        {found && total > 0 && (
                          <span className="mini-change mono" title={`${total} recent changes`}>
                            <span
                              className="mini-change-dot"
                              style={{ background: dominantColor(found) }}
                            />
                            {total}
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        className="pin-icon-btn pinned"
                        onClick={(e) => {
                          e.stopPropagation();
                          onTogglePin(fullName);
                        }}
                        title={`Unpin ${fullName}`}
                        aria-label={`Unpin ${fullName}`}
                        aria-pressed="true"
                      >
                        <Star size={12} fill="currentColor" strokeWidth={1.75} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </section>

      {/* Schema Groups */}
      <div className="sidebar-list">
        {grouped.map(([schema, list]) => {
          const isCollapsed = collapsed[schema] ?? false;
          const schemaChanges = list.reduce((acc, t) => acc + t.totalRecentEvents, 0);
          return (
            <div key={schema} className="schema-group">
              <button
                type="button"
                className="schema-btn"
                onClick={() => setCollapsed((p) => ({ ...p, [schema]: !isCollapsed }))}
                aria-expanded={!isCollapsed}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                  {isCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                  <span className="mono">{schema}</span>
                </span>
                <span className="mono schema-count" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  {schemaChanges > 0 && (
                    <span className="mini-change" title={`${schemaChanges} recent events in ${schema}`}>
                      <span
                        className="mini-change-dot"
                        style={{ background: 'var(--diff-manual-bar)' }}
                      />
                      {schemaChanges}
                    </span>
                  )}
                  <span>{list.length}</span>
                </span>
              </button>

              {!isCollapsed &&
                list.map((t) => {
                  const active = t.schemaName === selectedSchema && t.tableName === selectedTable;
                  const pinned = pinnedSet.has(t.fullName);
                  const total = changeTotal(t);
                  return (
                    <div
                      key={t.fullName}
                      className={`table-row indented ${active ? 'selected' : ''}`}
                    >
                      <button
                        type="button"
                        className="table-btn"
                        onClick={() => onSelectTable(t.schemaName, t.tableName)}
                        title={`${t.fullName} (~${t.estimatedRows} rows)`}
                      >
                        <span className="mono table-name">{t.tableName}</span>

                        {total > 0 && (
                          <span
                            className="mini-change mono"
                            title={`+${t.recentInserts} new · ${t.recentManualUpdates} manual · ${t.recentMysqlSync} sync · -${t.recentDeletes} del`}
                          >
                            <span
                              className="mini-change-dot"
                              style={{ background: dominantColor(t) }}
                            />
                            {total}
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        className={`pin-icon-btn ${pinned ? 'pinned' : ''}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onTogglePin(t.fullName);
                        }}
                        title={pinned ? `Unpin ${t.fullName}` : `Pin ${t.fullName}`}
                        aria-label={pinned ? `Unpin ${t.fullName}` : `Pin ${t.fullName}`}
                        aria-pressed={pinned}
                      >
                        <Star
                          size={12}
                          fill={pinned ? 'currentColor' : 'none'}
                          strokeWidth={1.75}
                        />
                      </button>
                    </div>
                  );
                })}
            </div>
          );
        })}

        {grouped.length === 0 && (
          <div className="empty-state" style={{ padding: '24px 12px' }}>
            <div style={{ fontSize: 12 }}>No matching tables in this filter.</div>
          </div>
        )}
      </div>
    </aside>
  );
}
