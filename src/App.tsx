import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ColorTabs } from './components/ColorTabs';
import { ConnectionModal } from './components/ConnectionModal';
import { DataDiffGrid } from './components/DataDiffGrid';
import { RowDiffDrawer } from './components/RowDiffDrawer';
import { SchemaSidebar } from './components/SchemaSidebar';
import { TimelineFeed } from './components/TimelineFeed';
import { TopEnvBar } from './components/TopEnvBar';
import { TrackerModal } from './components/TrackerModal';
import { api } from './api/client';
import {
  type AppearancePrefs,
  PREFS_STORAGE_KEY,
  applyAppearancePrefs,
  readInitialPrefs,
} from './theme';
import type {
  AnnotatedRow,
  ColorTab,
  EnvId,
  SafeConnectionProfile,
  TableRowsResponse,
  TableSummary,
} from '../server/types';

interface PinState {
  shared: boolean;
  sharedList: string[];
  byEnv: Record<string, string[]>;
}

const PINS_KEY = 'jd-inspector:pinnedTables:v1';
const HIDDEN_COLS_KEY = 'jd-inspector:hiddenCols:v1';
const MAX_CACHE_ENTRIES = 60;

function readInitialPins(): PinState {
  try {
    const raw = window.localStorage.getItem(PINS_KEY);
    if (!raw) return { shared: true, sharedList: [], byEnv: {} };
    const parsed = JSON.parse(raw) as Partial<PinState>;
    const sharedList = Array.isArray(parsed.sharedList)
      ? parsed.sharedList.filter((v): v is string => typeof v === 'string')
      : [];
    const byEnv: Record<string, string[]> = {};
    if (parsed.byEnv && typeof parsed.byEnv === 'object') {
      for (const [k, v] of Object.entries(parsed.byEnv)) {
        if (Array.isArray(v)) {
          byEnv[k] = v.filter((item): item is string => typeof item === 'string');
        }
      }
    }
    return {
      shared: typeof parsed.shared === 'boolean' ? parsed.shared : true,
      sharedList,
      byEnv,
    };
  } catch {
    return { shared: true, sharedList: [], byEnv: {} };
  }
}

function readInitialHiddenCols(): Record<string, string[]> {
  try {
    const raw = window.localStorage.getItem(HIDDEN_COLS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (Array.isArray(v)) {
        out[k] = v.filter((item): item is string => typeof item === 'string');
      }
    }
    return out;
  } catch {
    return {};
  }
}

export default function App() {
  const [prefs, setPrefs] = useState<AppearancePrefs>(readInitialPrefs);
  const [pinState, setPinState] = useState<PinState>(readInitialPins);
  const [hiddenColsByTable, setHiddenColsByTable] =
    useState<Record<string, string[]>>(readInitialHiddenCols);

  const [connections, setConnections] = useState<SafeConnectionProfile[]>([]);
  const [activeEnv, setActiveEnv] = useState<EnvId>('local');
  const [windowMinutes, setWindowMinutes] = useState<number>(60);
  const [autoRefreshSec, setAutoRefreshSec] = useState<number>(5);
  const [trackerInstalled, setTrackerInstalled] = useState<boolean>(false);

  const [tables, setTables] = useState<TableSummary[]>([]);
  const [selectedSchema, setSelectedSchema] = useState<string>('catalog');
  const [selectedTable, setSelectedTable] = useState<string>('categories');

  const [activeTab, setActiveTab] = useState<ColorTab>('all');
  const [page, setPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(50);
  const [localSearch, setLocalSearch] = useState<string>('');
  const [dbSearch, setDbSearch] = useState<string>('');
  const [sortCol, setSortCol] = useState<string | undefined>(undefined);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [ignoreTs, setIgnoreTs] = useState<boolean>(false);

  const [tableData, setTableData] = useState<TableRowsResponse | null>(null);
  const [servedFromCache, setServedFromCache] = useState<boolean>(false);
  const [cacheCount, setCacheCount] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(false);
  const [attachingTrigger, setAttachingTrigger] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState<number>(0);

  const [selectedRow, setSelectedRow] = useState<AnnotatedRow | null>(null);
  const [selectedColumn, setSelectedColumn] = useState<string | null>(null);
  const [showConnections, setShowConnections] = useState<boolean>(false);
  const [showTracker, setShowTracker] = useState<boolean>(false);

  // Local PC RAM cache so switching tables/tabs/pages hits Postgres zero extra times
  const rowCacheRef = useRef<Map<string, TableRowsResponse>>(new Map());
  const rowRequestRef = useRef(0);
  const tablesCacheRef = useRef<Map<string, { trackerInstalled: boolean; tables: TableSummary[] }>>(
    new Map(),
  );

  // Apply theme mode, secondary color, density, and font size on the PC only
  useEffect(() => {
    const normalized = applyAppearancePrefs(prefs);
    try {
      window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // ignore storage errors
    }
  }, [prefs]);

  const updatePrefs = useCallback((patch: Partial<AppearancePrefs>) => {
    setPrefs((prev) => ({ ...prev, ...patch }));
  }, []);

  // Persist pinned tables and hidden columns locally on PC
  useEffect(() => {
    try {
      window.localStorage.setItem(PINS_KEY, JSON.stringify(pinState));
    } catch {
      // ignore storage errors
    }
  }, [pinState]);

  useEffect(() => {
    try {
      window.localStorage.setItem(HIDDEN_COLS_KEY, JSON.stringify(hiddenColsByTable));
    } catch {
      // ignore storage errors
    }
  }, [hiddenColsByTable]);

  const clearPcCache = useCallback((envOnly?: EnvId) => {
    if (!envOnly) {
      rowCacheRef.current.clear();
      tablesCacheRef.current.clear();
      setCacheCount(0);
      setServedFromCache(false);
      return;
    }
    for (const k of Array.from(rowCacheRef.current.keys())) {
      if (k.startsWith(`${envOnly}|`)) rowCacheRef.current.delete(k);
    }
    for (const k of Array.from(tablesCacheRef.current.keys())) {
      if (k.startsWith(`${envOnly}|`)) tablesCacheRef.current.delete(k);
    }
    setCacheCount(rowCacheRef.current.size);
  }, []);

  const handleManualRefresh = useCallback(() => {
    clearPcCache(activeEnv);
    setRefreshToken((n) => n + 1);
  }, [clearPcCache, activeEnv]);

  const handleAttachCurrentTable = useCallback(async () => {
    if (!selectedSchema || !selectedTable) return;
    setAttachingTrigger(true);
    setError(null);
    try {
      await api.attachTable(activeEnv, selectedSchema, selectedTable);
      clearPcCache(activeEnv);
      setRefreshToken((n) => n + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAttachingTrigger(false);
    }
  }, [activeEnv, selectedSchema, selectedTable, clearPcCache]);

  const activePinnedKeys = useMemo(
    () => (pinState.shared ? pinState.sharedList : (pinState.byEnv[activeEnv] ?? [])),
    [pinState, activeEnv],
  );

  const togglePin = useCallback(
    (fullName: string) => {
      setPinState((prev) => {
        if (prev.shared) {
          const exists = prev.sharedList.includes(fullName);
          return {
            ...prev,
            sharedList: exists
              ? prev.sharedList.filter((k) => k !== fullName)
              : [fullName, ...prev.sharedList],
          };
        }
        const current = prev.byEnv[activeEnv] ?? [];
        const exists = current.includes(fullName);
        return {
          ...prev,
          byEnv: {
            ...prev.byEnv,
            [activeEnv]: exists
              ? current.filter((k) => k !== fullName)
              : [fullName, ...current],
          },
        };
      });
    },
    [activeEnv],
  );

  const reorderPins = useCallback(
    (nextKeys: string[]) => {
      setPinState((prev) => {
        if (prev.shared) return { ...prev, sharedList: nextKeys };
        return { ...prev, byEnv: { ...prev.byEnv, [activeEnv]: nextKeys } };
      });
    },
    [activeEnv],
  );

  const togglePinScope = useCallback(() => {
    setPinState((prev) => {
      if (prev.shared) {
        const existing = prev.byEnv[activeEnv];
        return {
          ...prev,
          shared: false,
          byEnv: {
            ...prev.byEnv,
            [activeEnv]: existing && existing.length > 0 ? existing : [...prev.sharedList],
          },
        };
      }
      const envList = prev.byEnv[activeEnv] ?? [];
      return {
        ...prev,
        shared: true,
        sharedList: prev.sharedList.length > 0 ? prev.sharedList : [...envList],
      };
    });
  }, [activeEnv]);

  const loadConnections = useCallback(async () => {
    const res = await api.getConnections();
    setConnections(res.connections);
  }, []);

  useEffect(() => {
    void loadConnections();
  }, [loadConnections]);

  const loadTables = useCallback(async () => {
    const cacheKey = `${activeEnv}|${windowMinutes}`;
    const cached = tablesCacheRef.current.get(cacheKey);
    const applyResult = (res: { trackerInstalled: boolean; tables: TableSummary[] }) => {
      setTrackerInstalled(res.trackerInstalled);
      setTables(res.tables);
      if (res.tables.length > 0) {
        const exists = res.tables.some(
          (t) => t.schemaName === selectedSchema && t.tableName === selectedTable,
        );
        if (!exists) {
          const pinnedMatch = activePinnedKeys
            .map((key) => res.tables.find((t) => t.fullName === key))
            .find((t): t is TableSummary => Boolean(t));
          const preferred =
            pinnedMatch ??
            res.tables.find((t) => t.totalRecentEvents > 0) ??
            res.tables.find((t) => t.schemaName === 'catalog') ??
            res.tables[0]!;
          setSelectedSchema(preferred.schemaName);
          setSelectedTable(preferred.tableName);
        }
      }
    };

    if (cached) {
      setError(null);
      applyResult(cached);
      return;
    }

    try {
      setError(null);
      const res = await api.listTables(activeEnv, windowMinutes);
      tablesCacheRef.current.set(cacheKey, res);
      applyResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setTables([]);
      setTableData(null);
    }
  }, [activeEnv, windowMinutes, selectedSchema, selectedTable, activePinnedKeys]);

  useEffect(() => {
    void loadTables();
  }, [activeEnv, windowMinutes, refreshToken]);

  const loadRows = useCallback(async () => {
    const requestId = ++rowRequestRef.current;
    if (!selectedSchema || !selectedTable || activeTab === 'timeline') return;
    const cacheKey = [
      activeEnv,
      selectedSchema,
      selectedTable,
      windowMinutes,
      activeTab,
      page,
      pageSize,
      dbSearch,
      sortCol ?? '',
      sortDir,
      ignoreTs ? '1' : '0',
    ].join('|');

    const cached = rowCacheRef.current.get(cacheKey);
    if (cached) {
      setError(null);
      setTableData(cached);
      setTrackerInstalled(cached.trackerInstalled);
      setServedFromCache(true);
      setLoading(false);
      return;
    }

    setLoading(true);
    setServedFromCache(false);
    try {
      setError(null);
      const res = await api.getTableRows({
        env: activeEnv,
        schema: selectedSchema,
        table: selectedTable,
        windowMinutes,
        tab: activeTab,
        page,
        pageSize,
        search: dbSearch || undefined,
        sortCol,
        sortDir,
        ignoreTs,
      });
      if (requestId !== rowRequestRef.current) return;
      // Simple bounded LRU-style eviction on PC RAM cache
      if (rowCacheRef.current.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = rowCacheRef.current.keys().next().value;
        if (oldestKey) rowCacheRef.current.delete(oldestKey);
      }
      rowCacheRef.current.set(cacheKey, res);
      setCacheCount(rowCacheRef.current.size);
      setTableData(res);
      setSelectedRow((previous) => previous
        ? res.rows.find((row) => row.pkText === previous.pkText) ?? null : null);
      setTrackerInstalled(res.trackerInstalled);
    } catch (err) {
      if (requestId !== rowRequestRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
      setTableData(null);
    } finally {
      if (requestId === rowRequestRef.current) setLoading(false);
    }
  }, [
    activeEnv,
    selectedSchema,
    selectedTable,
    windowMinutes,
    activeTab,
    page,
    pageSize,
    dbSearch,
    sortCol,
    sortDir,
    ignoreTs,
  ]);

  useEffect(() => {
    void loadRows();
    return () => { rowRequestRef.current++; };
  }, [loadRows, refreshToken]);

  useEffect(() => {
    if (!autoRefreshSec) return;
    const id = setInterval(() => {
      clearPcCache(activeEnv);
      setRefreshToken((n) => n + 1);
    }, autoRefreshSec * 1000);
    return () => clearInterval(id);
  }, [autoRefreshSec, clearPcCache, activeEnv]);

  const activeConn = connections.find((c) => c.id === activeEnv);
  const currentFullName = tableData
    ? `${tableData.schemaName}.${tableData.tableName}`
    : `${selectedSchema}.${selectedTable}`;
  const isCurrentPinned = activePinnedKeys.includes(currentFullName);
  const currentHiddenCols = hiddenColsByTable[currentFullName] ?? [];

  return (
    <div className="shell">
      <TopEnvBar
        connections={connections}
        activeEnv={activeEnv}
        onSelectEnv={(env) => {
          setActiveEnv(env);
          setPage(1);
          setSortCol(undefined);
          setSelectedRow(null);
          setLocalSearch('');
          setDbSearch('');
        }}
        windowMinutes={windowMinutes}
        onChangeWindow={(m) => {
          setWindowMinutes(m);
          setPage(1);
        }}
        autoRefreshSec={autoRefreshSec}
        onChangeAutoRefresh={setAutoRefreshSec}
        onRefresh={handleManualRefresh}
        loading={loading}
        trackerInstalled={trackerInstalled}
        prefs={prefs}
        onUpdatePrefs={updatePrefs}
        cacheCount={cacheCount}
        onClearCache={() => clearPcCache()}
        onOpenConnections={() => setShowConnections(true)}
        onOpenTracker={() => setShowTracker(true)}
      />

      <div className="workspace">
        <SchemaSidebar
          activeEnv={activeEnv}
          tables={tables}
          selectedSchema={selectedSchema}
          selectedTable={selectedTable}
          onSelectTable={(s, t) => {
            setSelectedSchema(s);
            setSelectedTable(t);
            setPage(1);
            setSortCol(undefined);
            setLocalSearch('');
            setDbSearch('');
            if (activeTab === 'timeline') setActiveTab('all');
          }}
          pinnedKeys={activePinnedKeys}
          pinScopeShared={pinState.shared}
          onTogglePinScope={togglePinScope}
          onTogglePin={togglePin}
          onReorderPins={reorderPins}
        />

        <main className="main">
          <ColorTabs
            activeTab={activeTab}
            onChangeTab={(t) => {
              setActiveTab(t);
              setPage(1);
            }}
            counts={
              tableData?.counts ?? {
                all: 0,
                newRows: 0,
                manualUpdates: 0,
                mysqlSync: 0,
                appWrites: 0,
                deleted: 0,
              }
            }
          />

          {error && (
            <div className="error-banner" role="alert">
              <span>{error}</span>
              <button type="button" className="btn" onClick={() => setShowConnections(true)}>
                Configure {activeConn?.label ?? activeEnv}
              </button>
            </div>
          )}

          {activeTab === 'timeline' ? (
            <TimelineFeed
              envId={activeEnv}
              windowMinutes={windowMinutes}
              refreshToken={refreshToken}
              onJumpToTable={(s, t) => {
                setSelectedSchema(s);
                setSelectedTable(t);
                setActiveTab('all');
                setPage(1);
              }}
            />
          ) : (
            <DataDiffGrid
              data={tableData}
              loading={loading}
              fromCache={servedFromCache}
              isPinned={isCurrentPinned}
              onTogglePin={() => togglePin(currentFullName)}
              onAttachTrigger={handleAttachCurrentTable}
              attachingTrigger={attachingTrigger}
              wrapCells={prefs.wrapCells}
              monoValues={prefs.monoValues}
              localSearch={localSearch}
              onLocalSearchChange={setLocalSearch}
              dbSearch={dbSearch}
              onCommitDbSearch={(q) => {
                setDbSearch(q);
                setPage(1);
              }}
              hiddenCols={currentHiddenCols}
              onChangeHiddenCols={(next) =>
                setHiddenColsByTable((prev) => {
                  if (next.length === 0) {
                    const copy = { ...prev };
                    delete copy[currentFullName];
                    return copy;
                  }
                  return { ...prev, [currentFullName]: next };
                })
              }
              sortCol={sortCol}
              sortDir={sortDir}
              onSort={(col) => {
                if (sortCol === col) {
                  setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                } else {
                  setSortCol(col);
                  setSortDir('desc');
                }
                setPage(1);
              }}
              ignoreTs={ignoreTs}
              onToggleIgnoreTs={setIgnoreTs}
              page={page}
              pageSize={pageSize}
              onPageChange={setPage}
              onPageSizeChange={(s) => {
                setPageSize(s);
                setPage(1);
              }}
              onSelectRow={(row) => { setSelectedColumn(null); setSelectedRow(row); }}
              onSelectCell={(row, column) => { setSelectedColumn(column); setSelectedRow(row); }}
            />
          )}
        </main>
      </div>

      {selectedRow && tableData && (
        <RowDiffDrawer
          envId={activeEnv}
          schemaName={tableData.schemaName}
          tableName={tableData.tableName}
          columns={tableData.columns}
          row={selectedRow}
          selectedColumn={selectedColumn}
          onClose={() => setSelectedRow(null)}
        />
      )}

      {showConnections && (
        <ConnectionModal
          connections={connections}
          initialEnvId={activeEnv}
          onSaved={() => {
            clearPcCache();
            void loadConnections();
            setRefreshToken((n) => n + 1);
          }}
          onClose={() => setShowConnections(false)}
        />
      )}

      {showTracker && (
        <TrackerModal
          envId={activeEnv}
          envLabel={activeConn?.label ?? activeEnv}
          onInstalled={() => {
            clearPcCache(activeEnv);
            setRefreshToken((n) => n + 1);
          }}
          onClose={() => setShowTracker(false)}
        />
      )}
    </div>
  );
}
