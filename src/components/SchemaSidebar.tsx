import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Pin, Search, Table2, Zap } from 'lucide-react';
import type { EnvId, TableSummary } from '../../server/types';

interface Props {
  activeEnv: EnvId;
  envLabel: string;
  tables: TableSummary[];
  selectedSchema: string;
  selectedTable: string;
  onSelectTable: (schema: string, table: string) => void;
  pinnedKeys: string[];
  pinScopeShared: boolean;
  onTogglePinScope: () => void;
  onTogglePin: (fullName: string) => void;
  onReorderPins: (nextKeys: string[]) => void;
  open: boolean;
}

function badgeTone(t: TableSummary): string {
  if (t.recentDeletes > 0) return 'badge deleted';
  if (t.recentManualUpdates > 0) return 'badge manual';
  if (t.recentMysqlSync > 0) return 'badge sync';
  if (t.recentInserts > 0) return 'badge added';
  return 'badge';
}

function changeTotal(t: TableSummary): number {
  return t.totalRecentEvents > 0 ? t.totalRecentEvents : t.recentMysqlSync;
}

export function SchemaSidebar({
  activeEnv,
  envLabel,
  tables,
  selectedSchema,
  selectedTable,
  onSelectTable,
  pinnedKeys,
  pinScopeShared,
  onTogglePinScope,
  onTogglePin,
  onReorderPins,
  open,
}: Props) {
  const [filter, setFilter] = useState('');
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [showInternal, setShowInternal] = useState(false);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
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
      filterRef.current?.select();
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

  const internalCount = useMemo(
    () => tables.filter((t) => t.isInternal).length,
    [tables],
  );

  const visibleTables = useMemo(
    () => (showInternal ? tables : tables.filter((t) => !t.isInternal)),
    [tables, showInternal],
  );

  const grouped = useMemo(() => {
    const q = filter.trim().toLowerCase();
    const map = new Map<string, TableSummary[]>();
    for (const t of visibleTables) {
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
  }, [visibleTables, filter, onlyChanged]);

  const filteredPins = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return pinnedKeys.filter((k) => !q || k.toLowerCase().includes(q));
  }, [pinnedKeys, filter]);

  const changedTableCount = useMemo(
    () => visibleTables.filter((t) => t.totalRecentEvents > 0 || t.recentMysqlSync > 0).length,
    [visibleTables],
  );

  const trackableTables = useMemo(
    () => tables.filter((t) => !t.isInternal && t.relKind !== 'v' && t.relKind !== 'm'),
    [tables],
  );
  const trackedCount = useMemo(
    () => trackableTables.filter((t) => t.trackerAttached).length,
    [trackableTables],
  );
  const trackPct = trackableTables.length > 0 ? Math.min(100, (trackedCount / trackableTables.length) * 100) : 0;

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

  const handlePinKeyReorder = (e: React.KeyboardEvent, fullName: string) => {
    if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    const idx = pinnedKeys.indexOf(fullName);
    const nextIdx = idx + (e.key === 'ArrowUp' ? -1 : 1);
    if (idx < 0 || nextIdx < 0 || nextIdx >= pinnedKeys.length) return;
    e.preventDefault();
    const next = [...pinnedKeys];
    [next[idx], next[nextIdx]] = [next[nextIdx]!, next[idx]!];
    onReorderPins(next);
  };

  return (
    <nav
      className={`sidebar ${open ? 'open' : ''}`}
      aria-label="Database tables"
      aria-hidden={!open}
      data-tour="sidebar"
    >
      <div className="side-search">
        <Search size={15} className="s-ic" />
        <label className="sr" htmlFor="tableFilterInput">
          Filter tables
        </label>
        <input
          id="tableFilterInput"
          ref={filterRef}
          type="search"
          placeholder="Filter tables"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && filter) {
              setFilter('');
            }
          }}
          autoComplete="off"
        />
        <kbd aria-hidden="true">/</kbd>
      </div>

      <div className="side-filter-row">
        <label>
          <input
            type="checkbox"
            checked={onlyChanged}
            onChange={(e) => setOnlyChanged(e.target.checked)}
          />
          <span>Only changed</span>
        </label>
        <span className="mono">
          {changedTableCount}/{visibleTables.length}
        </span>
      </div>
      {internalCount > 0 && (
        <div className="side-filter-row" style={{ paddingTop: 2 }}>
          <label>
            <input
              type="checkbox"
              checked={showInternal}
              onChange={(e) => setShowInternal(e.target.checked)}
            />
            <span>Show system / migration tables</span>
          </label>
          <span className="mono">{internalCount}</span>
        </div>
      )}

      <div className="side-scroll">
        {/* Pinned */}
        <div className="side-head">
          <span>Pinned</span>
          <span className="seg" role="group" aria-label="Pinned tables apply to">
            <button
              type="button"
              aria-pressed={pinScopeShared}
              onClick={() => !pinScopeShared && onTogglePinScope()}
            >
              All envs
            </button>
            <button
              type="button"
              aria-pressed={!pinScopeShared}
              onClick={() => pinScopeShared && onTogglePinScope()}
            >
              This env
            </button>
          </span>
        </div>

        {filteredPins.length === 0 ? (
          <p className="empty-note">
            {filter.trim()
              ? 'No pinned table matches.'
              : `Nothing pinned for ${pinScopeShared ? 'all environments' : envLabel} yet. Open a table and choose Pin.`}
          </p>
        ) : (
          <ul>
            {filteredPins.map((fullName) => {
              const found = tableMap.get(fullName);
              const dotIdx = fullName.indexOf('.');
              const schema = dotIdx >= 0 ? fullName.slice(0, dotIdx) : '';
              const table = dotIdx >= 0 ? fullName.slice(dotIdx + 1) : fullName;
              const active = Boolean(found) && schema === selectedSchema && table === selectedTable;
              const total = found ? changeTotal(found) : 0;

              return (
                <li
                  key={fullName}
                  draggable
                  className={`titem-row ${!found ? 'missing' : ''} ${dragOverKey === fullName ? 'drag-over' : ''}`}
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
                  onKeyDown={(e) => handlePinKeyReorder(e, fullName)}
                >
                  <button
                    type="button"
                    className="titem"
                    aria-current={active ? 'true' : undefined}
                    disabled={!found}
                    onClick={() => found && onSelectTable(found.schemaName, found.tableName)}
                    title={
                      found
                        ? `${found.fullName} — drag to reorder, or Alt+Up/Down`
                        : `${fullName} — not in ${activeEnv}`
                    }
                  >
                    <Pin size={14} className="t-ic" />
                    <span className="name">
                      <span className="schema-hint">{schema ? `${schema}.` : ''}</span>
                      {table}
                    </span>
                    {found && total > 0 ? (
                      <span className={badgeTone(found)} title={`${total} recent changes`}>
                        {total}
                      </span>
                    ) : found ? (
                      <span className="cnt">{found.estimatedRows.toLocaleString()}</span>
                    ) : (
                      <span className="tag">missing</span>
                    )}
                  </button>
                  <button
                    type="button"
                    className="pin-mini pinned"
                    onClick={(e) => {
                      e.stopPropagation();
                      onTogglePin(fullName);
                    }}
                    title={`Unpin ${fullName}`}
                    aria-label={`Unpin ${fullName}`}
                    aria-pressed="true"
                  >
                    <Pin size={12} fill="currentColor" />
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {/* Schemas */}
        {grouped.map(([schema, list]) => {
          const isOpen = filter.trim() ? true : !(collapsed[schema] ?? false);
          return (
            <div key={schema}>
              <div className="side-head">
                <button
                  type="button"
                  className="schema"
                  aria-expanded={isOpen}
                  onClick={() => setCollapsed((p) => ({ ...p, [schema]: isOpen }))}
                >
                  <ChevronDown size={12} className="chev" />
                  <span>{schema}</span>
                </button>
                <span>{list.length}</span>
              </div>
              {isOpen && (
                <ul>
                  {list.map((t) => {
                    const active = t.schemaName === selectedSchema && t.tableName === selectedTable;
                    const pinned = pinnedSet.has(t.fullName);
                    const total = changeTotal(t);
                    return (
                      <li key={t.fullName} className="titem-row">
                        <button
                          type="button"
                          className="titem"
                          aria-current={active ? 'true' : undefined}
                          onClick={() => onSelectTable(t.schemaName, t.tableName)}
                          title={`${t.fullName} (~${t.estimatedRows.toLocaleString()} rows)`}
                        >
                          <Table2 size={14} className="t-ic" />
                          <span className="name">{t.tableName}</span>
                          {t.relKind === 'v' || t.relKind === 'm' ? (
                            <span className="tag" title={t.relKind === 'm' ? 'Materialized view (read-only)' : 'View (read-only)'}>
                              view
                            </span>
                          ) : !t.trackerAttached && !t.isInternal ? (
                            <span className="tag warn" title="No change trigger attached yet">
                              no trig
                            </span>
                          ) : null}
                          {total > 0 ? (
                            <span
                              className={badgeTone(t)}
                              title={`+${t.recentInserts} new · ${t.recentManualUpdates} manual · ${t.recentMysqlSync} sync · -${t.recentDeletes} del`}
                            >
                              {total}
                            </span>
                          ) : (
                            <span className="cnt">{t.estimatedRows.toLocaleString()}</span>
                          )}
                        </button>
                        <button
                          type="button"
                          className={`pin-mini ${pinned ? 'pinned' : ''}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onTogglePin(t.fullName);
                          }}
                          title={pinned ? `Unpin ${t.fullName}` : `Pin ${t.fullName}`}
                          aria-label={pinned ? `Unpin ${t.fullName}` : `Pin ${t.fullName}`}
                          aria-pressed={pinned}
                        >
                          <Pin size={12} fill={pinned ? 'currentColor' : 'none'} />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}

        {grouped.length === 0 && (
          <p className="empty-note">
            {filter.trim()
              ? `No table or view matches “${filter}”.`
              : onlyChanged
                ? 'No tables have changes in this window.'
                : 'No accessible tables found.'}
          </p>
        )}
      </div>

      <div className="side-foot">
        <div className="row">
          <Zap size={14} />
          <span>Change tracking</span>
        </div>
        <div
          className="meter"
          role="img"
          aria-label={`${trackedCount} of ${trackableTables.length} tables tracked`}
        >
          <i style={{ width: `${trackPct}%` }} />
        </div>
        <span>
          {trackedCount} of {trackableTables.length} tables tracked in {envLabel}. History stays in your own database.
        </span>
      </div>
    </nav>
  );
}
