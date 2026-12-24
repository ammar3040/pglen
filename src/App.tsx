import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, ShieldCheck, X } from 'lucide-react';
import { AboutModal } from './components/AboutModal';
import { AppearanceSheet } from './components/AppearanceSheet';
import { ConnectionModal } from './components/ConnectionModal';
import { ConnectOnboarding } from './components/ConnectOnboarding';
import { DataDiffGrid } from './components/DataDiffGrid';
import { DemoTour } from './components/DemoTour';
import { RowDiffDrawer } from './components/RowDiffDrawer';
import { SchemaSidebar } from './components/SchemaSidebar';
import { TimelineFeed } from './components/TimelineFeed';
import { TopEnvBar } from './components/TopEnvBar';
import { TrackerModal } from './components/TrackerModal';
import {
  SAMPLE_DB_NAME,
  SAMPLE_PRIMARY_MODIFIED_ROW_PK,
  SAMPLE_TABLES,
  SAMPLE_TIMELINE,
  SAMPLE_USER_ROWS,
  buildSampleTableRows,
} from './sample-preview';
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
  const [connectionsLoaded, setConnectionsLoaded] = useState<boolean>(false);
  const [activeEnv, setActiveEnv] = useState<EnvId>('local');
  const [sampleMode, setSampleMode] = useState<boolean>(false);
  const [tourOpen, setTourOpen] = useState<boolean>(false);
  const [tourStep, setTourStep] = useState<number>(0);
  const [windowMinutes, setWindowMinutes] = useState<number>(60);
  const [autoRefreshSec, setAutoRefreshSec] = useState<number>(5);
  const [trackerInstalled, setTrackerInstalled] = useState<boolean>(false);

  const [tables, setTables] = useState<TableSummary[]>([]);
  const [tablesReadyEnv, setTablesReadyEnv] = useState<EnvId | null>(null);
  const [selectedSchema, setSelectedSchema] = useState<string>('');
  const [selectedTable, setSelectedTable] = useState<string>('');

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
  const [panelOpen, setPanelOpen] = useState<boolean>(() => window.innerWidth >= 1320);
  const [panelTab, setPanelTab] = useState<'timeline' | 'row'>('timeline');
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() => window.innerWidth > 900);

  const [showAppearance, setShowAppearance] = useState<boolean>(false);
  const [showAbout, setShowAbout] = useState<boolean>(false);
  const [showConnections, setShowConnections] = useState<boolean>(false);
  const [showTracker, setShowTracker] = useState<boolean>(false);
  const [updateNotice, setUpdateNotice] = useState<{
    version: string;
    platform: 'windows' | 'macos' | 'linux';
    downloadUrl: string;
    fileName: string | null;
    releaseNotes: string | null;
  } | null>(null);
  const bridge = typeof window !== 'undefined' ? window.pglensWindow : undefined;
  const isDesktop = Boolean(bridge?.isDesktop);
  const [isMaximized, setIsMaximized] = useState<boolean>(false);

  useEffect(() => {
    if (!bridge) return;
    let alive = true;
    void bridge
      .isMaximized()
      .then((maxed) => {
        if (alive) setIsMaximized(Boolean(maxed));
      })
      .catch(() => undefined);
    void bridge
      .getPendingUpdate()
      .then((notice) => {
        if (alive && notice) setUpdateNotice(notice);
      })
      .catch(() => undefined);
    const unsubMax = bridge.onMaximizeChange((maxed) => {
      if (alive) setIsMaximized(maxed);
    });
    const unsubUpd = bridge.onUpdateAvailable((notice) => {
      if (alive) setUpdateNotice(notice);
    });
    return () => {
      alive = false;
      unsubMax();
      unsubUpd();
    };
  }, [bridge]);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('is-desktop', isDesktop);
    root.classList.toggle('is-maximized', isMaximized);
    return () => {
      root.classList.remove('is-desktop', 'is-maximized');
    };
  }, [isDesktop, isMaximized]);

  const startWindowResize = useCallback(
    (edge: 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw') =>
      async (e: React.PointerEvent<HTMLDivElement>) => {
        if (!bridge || isMaximized) return;
        e.preventDefault();
        e.stopPropagation();
        const startBounds = await bridge.getBounds();
        if (!startBounds) return;
        const startX = e.screenX;
        const startY = e.screenY;
        const minW = 980;
        const minH = 660;

        const onMove = (ev: PointerEvent) => {
          const dx = ev.screenX - startX;
          const dy = ev.screenY - startY;
          let { x, y, width, height } = startBounds;
          if (edge.includes('e')) {
            width = Math.max(minW, startBounds.width + dx);
          }
          if (edge.includes('s')) {
            height = Math.max(minH, startBounds.height + dy);
          }
          if (edge.includes('w')) {
            const nextW = Math.max(minW, startBounds.width - dx);
            x = startBounds.x + (startBounds.width - nextW);
            width = nextW;
          }
          if (edge.includes('n')) {
            const nextH = Math.max(minH, startBounds.height - dy);
            y = startBounds.y + (startBounds.height - nextH);
            height = nextH;
          }
          bridge.setBounds({ x, y, width, height });
        };

        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      },
    [bridge, isMaximized],
  );

  const rowCacheRef = useRef<Map<string, TableRowsResponse>>(new Map());
  const rowRequestRef = useRef(0);
  const tablesRequestRef = useRef(0);
  const tablesCacheRef = useRef<Map<string, { trackerInstalled: boolean; tables: TableSummary[] }>>(
    new Map(),
  );
  const selectedRef = useRef({ schema: selectedSchema, table: selectedTable });
  selectedRef.current = { schema: selectedSchema, table: selectedTable };
  const activePinnedRef = useRef<string[]>([]);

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

  useEffect(() => {
    try {
      window.localStorage.setItem(PINS_KEY, JSON.stringify(pinState));
    } catch {
      // ignore
    }
  }, [pinState]);

  useEffect(() => {
    try {
      window.localStorage.setItem(HIDDEN_COLS_KEY, JSON.stringify(hiddenColsByTable));
    } catch {
      // ignore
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
    if (!trackerInstalled) {
      setShowTracker(true);
      return;
    }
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
  }, [activeEnv, selectedSchema, selectedTable, clearPcCache, trackerInstalled]);

  const activePinnedKeys = useMemo(
    () => (pinState.shared ? pinState.sharedList : (pinState.byEnv[activeEnv] ?? [])),
    [pinState, activeEnv],
  );
  activePinnedRef.current = activePinnedKeys;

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
    setConnectionsLoaded(true);
  }, []);

  useEffect(() => {
    void loadConnections().catch((err) => {
      setConnectionsLoaded(true);
      setError(err instanceof Error ? err.message : String(err));
    });
  }, [loadConnections]);

  const activeConn = connections.find((c) => c.id === activeEnv);
  const isActiveConfigured = Boolean(activeConn?.configured);
  // Structural guarantee: sample data can NEVER render once the active env is configured.
  const sampleActive = connectionsLoaded && !isActiveConfigured && sampleMode;

  useEffect(() => {
    if (isActiveConfigured && sampleMode) {
      setSampleMode(false);
      setTourOpen(false);
    }
  }, [isActiveConfigured, sampleMode]);

  const applyTourStep = useCallback(
    (nextStep: number) => {
      setTourStep(nextStep);
      if (nextStep === 1) {
        setSidebarOpen(true);
      }
      if (nextStep === 2 || nextStep === 3) {
        setSelectedSchema('public');
        setSelectedTable('users');
        setActiveTab('all');
      }
      if (nextStep === 4) {
        setSelectedSchema('public');
        setSelectedTable('users');
        setActiveTab('all');
        const modified = SAMPLE_USER_ROWS.find((r) => r.pkText === SAMPLE_PRIMARY_MODIFIED_ROW_PK) ?? null;
        setSelectedRow(modified);
        setSelectedColumn('role');
        setPanelTab('row');
        setPanelOpen(true);
      }
      if (nextStep === 5) {
        setPanelTab('timeline');
        setPanelOpen(true);
      }
      if (nextStep === 6) {
        setSelectedSchema('public');
        setSelectedTable('invoices');
        setActiveTab('all');
        setSelectedRow(null);
        setSelectedColumn(null);
      }
    },
    [],
  );

  const loadTables = useCallback(async () => {
    if (!connectionsLoaded || !isActiveConfigured) {
      setTables([]);
      setTableData(null);
      setTablesReadyEnv(null);
      setTrackerInstalled(false);
      setError(null);
      return;
    }
    const requestId = ++tablesRequestRef.current;
    const cacheKey = `${activeEnv}|${windowMinutes}`;
    const cached = tablesCacheRef.current.get(cacheKey);
    const applyResult = (res: { trackerInstalled: boolean; tables: TableSummary[] }) => {
      setTrackerInstalled(res.trackerInstalled);
      setTables(res.tables);
      if (res.tables.length > 0) {
        const current = selectedRef.current;
        const exists = res.tables.some(
          (t) => t.schemaName === current.schema && t.tableName === current.table,
        );
        if (!exists) {
          const pinnedMatch = activePinnedRef.current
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
      } else {
        setSelectedSchema('');
        setSelectedTable('');
        setTableData(null);
      }
      setTablesReadyEnv(activeEnv);
    };

    if (cached) {
      setError(null);
      applyResult(cached);
      return;
    }

    try {
      setError(null);
      const res = await api.listTables(activeEnv, windowMinutes);
      if (requestId !== tablesRequestRef.current) return;
      tablesCacheRef.current.set(cacheKey, res);
      applyResult(res);
    } catch (err) {
      if (requestId !== tablesRequestRef.current) return;
      setError(err instanceof Error ? err.message : String(err));
      setTables([]);
      setTableData(null);
      setTablesReadyEnv(null);
    }
  }, [activeEnv, windowMinutes, connectionsLoaded, isActiveConfigured]);

  useEffect(() => {
    void loadTables();
    return () => {
      tablesRequestRef.current++;
    };
  }, [loadTables, refreshToken]);

  const loadRows = useCallback(async () => {
    const requestId = ++rowRequestRef.current;
    if (!connectionsLoaded || !isActiveConfigured || tablesReadyEnv !== activeEnv || !selectedSchema || !selectedTable || activeTab === 'timeline') {
      if (!isActiveConfigured || tablesReadyEnv !== activeEnv) setLoading(false);
      return;
    }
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
      if (rowCacheRef.current.size >= MAX_CACHE_ENTRIES) {
        const oldestKey = rowCacheRef.current.keys().next().value;
        if (oldestKey) rowCacheRef.current.delete(oldestKey);
      }
      rowCacheRef.current.set(cacheKey, res);
      setCacheCount(rowCacheRef.current.size);
      setTableData(res);
      setSelectedRow((previous) =>
        previous ? res.rows.find((row) => row.pkText === previous.pkText) ?? null : null,
      );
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
    connectionsLoaded,
    isActiveConfigured,
    tablesReadyEnv,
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
    return () => {
      rowRequestRef.current++;
    };
  }, [loadRows, refreshToken]);

  useEffect(() => {
    if (!autoRefreshSec || !isActiveConfigured) return;
    const id = setInterval(() => {
      if (document.hidden) return;
      clearPcCache(activeEnv);
      setRefreshToken((n) => n + 1);
    }, autoRefreshSec * 1000);
    return () => clearInterval(id);
  }, [autoRefreshSec, clearPcCache, activeEnv, isActiveConfigured]);

  const envTier = activeConn?.tier === 'live' ? 'live' : activeConn?.tier === 'staging' ? 'staging' : 'local';
  const effectiveTables = sampleActive ? SAMPLE_TABLES : tables;
  const effectiveSchema = sampleActive ? (selectedSchema || 'public') : selectedSchema;
  const effectiveTable = sampleActive ? (selectedTable || 'users') : selectedTable;
  const effectiveTableData = sampleActive
    ? buildSampleTableRows(effectiveSchema, effectiveTable, activeTab === 'timeline' ? 'all' : activeTab)
    : tableData;
  const effectiveDbName = sampleActive ? SAMPLE_DB_NAME : (activeConn?.database ?? '');
  const currentFullName = effectiveTableData
    ? `${effectiveTableData.schemaName}.${effectiveTableData.tableName}`
    : `${effectiveSchema}.${effectiveTable}`;
  const isCurrentPinned = activePinnedKeys.includes(currentFullName);
  const currentHiddenCols = hiddenColsByTable[currentFullName] ?? [];

  const totalRows = effectiveTableData?.totalRows ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const rangeFrom = totalRows ? (page - 1) * pageSize + 1 : 0;
  const rangeTo = Math.min(page * pageSize, totalRows);

  const showOnboarding = connectionsLoaded && !isActiveConfigured && !sampleActive;

  return (
    <>
    <div
      className={`app${isDesktop ? ' is-desktop' : ''}${isMaximized ? ' is-maximized' : ''}`}
      data-env={envTier}
      data-wrap={prefs.wrapCells ? 'on' : 'off'}
    >
      <TopEnvBar
        connections={connections}
        activeEnv={activeEnv}
        sampleActive={sampleActive}
        onSelectEnv={(env) => {
          if (env === activeEnv) return;
          setActiveEnv(env);
          setSampleMode(false);
          setTourOpen(false);
          setTablesReadyEnv(null);
          setTables([]);
          setTableData(null);
          setServedFromCache(false);
          setPage(1);
          setSortCol(undefined);
          setSelectedRow(null);
          setSelectedColumn(null);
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
        trackerInstalled={sampleActive ? true : trackerInstalled}
        prefs={prefs}
        onToggleTheme={() => updatePrefs({ mode: prefs.mode === 'dark' ? 'light' : 'dark' })}
        panelOpen={panelOpen}
        onTogglePanel={() => setPanelOpen((v) => !v)}
        onOpenAppearance={() => setShowAppearance(true)}
        onOpenAbout={() => setShowAbout(true)}
        onOpenConnections={() => setShowConnections(true)}
        onOpenTracker={() => setShowTracker(true)}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        sidebarOpen={sidebarOpen}
      />

      <SchemaSidebar
        activeEnv={activeEnv}
        envLabel={sampleActive ? 'Sample preview' : (activeConn?.label ?? activeEnv)}
        tables={effectiveTables}
        selectedSchema={effectiveSchema}
        selectedTable={effectiveTable}
        onSelectTable={(s, t) => {
          setSelectedSchema(s);
          setSelectedTable(t);
          setPage(1);
          setSortCol(undefined);
          setLocalSearch('');
          setDbSearch('');
          setSelectedRow(null);
          setSelectedColumn(null);
          if (window.innerWidth <= 900) setSidebarOpen(false);
          if (activeTab === 'timeline') setActiveTab('all');
        }}
        pinnedKeys={activePinnedKeys}
        pinScopeShared={pinState.shared}
        onTogglePinScope={togglePinScope}
        onTogglePin={togglePin}
        onReorderPins={reorderPins}
        open={sidebarOpen}
      />

      {showOnboarding ? (
        <ConnectOnboarding
          connections={connections}
          activeEnv={activeEnv}
          onSelectAndConfigure={(envId) => {
            setActiveEnv(envId);
            setShowConnections(true);
          }}
          onEnterSamplePreview={() => {
            setSampleMode(true);
            setSelectedSchema('public');
            setSelectedTable('users');
            setActiveTab('all');
            setSelectedRow(null);
            setSelectedColumn(null);
            setTourStep(0);
            setTourOpen(true);
          }}
        />
      ) : (
        <DataDiffGrid
          dbName={effectiveDbName}
          data={effectiveTableData}
          loading={sampleActive ? false : loading}
          error={sampleActive ? null : error}
          sampleBanner={
            sampleActive
              ? `Sample preview only — ${activeConn?.label ?? activeEnv} is not connected. Once connected, only real PostgreSQL data is displayed.`
              : null
          }
          onStartTour={
            sampleActive
              ? () => {
                  setTourOpen(true);
                  applyTourStep(0);
                }
              : undefined
          }
          onExitSample={
            sampleActive
              ? () => {
                  setTourOpen(false);
                  setSampleMode(false);
                }
              : undefined
          }
          onConfigureConnection={() => setShowConnections(true)}
          activeTab={activeTab === 'timeline' ? 'all' : activeTab}
          onChangeTab={(t) => {
            setActiveTab(t);
            setPage(1);
          }}
          onRefresh={() => {
            if (sampleActive) {
              setTourOpen(false);
              setSampleMode(false);
              return;
            }
            handleManualRefresh();
          }}
          isPinned={isCurrentPinned}
          onTogglePin={() => togglePin(currentFullName)}
          onAttachTrigger={sampleActive ? () => setShowConnections(true) : handleAttachCurrentTable}
          attachingTrigger={attachingTrigger}
          wrapCells={prefs.wrapCells}
          onToggleWrap={() => updatePrefs({ wrapCells: !prefs.wrapCells })}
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
              if (sortDir === 'asc') setSortDir('desc');
              else setSortCol(undefined);
            } else {
              setSortCol(col);
              setSortDir('asc');
            }
            setPage(1);
          }}
          onClearSort={() => {
            setSortCol(undefined);
            setPage(1);
          }}
          ignoreTs={ignoreTs}
          onToggleIgnoreTs={setIgnoreTs}
          selectedRowPk={selectedRow?.pkText ?? null}
          onSelectRow={(row) => {
            setSelectedColumn(null);
            setSelectedRow(row);
            setPanelTab('row');
            setPanelOpen(true);
          }}
          onSelectCell={(row, column) => {
            setSelectedColumn(column);
            setSelectedRow(row);
            setPanelTab('row');
            setPanelOpen(true);
          }}
          page={page}
        />
      )}

      <aside
        className={`panel${panelOpen ? ' open' : ''}`}
        aria-hidden={!panelOpen}
        aria-label="Recent changes and row details"
        data-tour="panel"
      >
        <div className="panel-head">
          <div className="tabs" role="group" aria-label="Panel view">
            <button
              type="button"
              aria-pressed={panelTab === 'timeline'}
              onClick={() => setPanelTab('timeline')}
            >
              Timeline
            </button>
            <button
              type="button"
              aria-pressed={panelTab === 'row'}
              onClick={() => setPanelTab('row')}
            >
              Row
            </button>
          </div>
          <div className="spacer" />
          <button
            type="button"
            className="icon-btn"
            aria-label="Close panel"
            onClick={() => setPanelOpen(false)}
          >
            <X size={15} />
          </button>
        </div>

        <div className="panel-body">
          {panelTab === 'timeline' ? (
            <TimelineFeed
              envId={activeEnv}
              envLabel={sampleActive ? 'Sample preview' : (activeConn?.label ?? activeEnv)}
              windowMinutes={windowMinutes}
              refreshToken={refreshToken}
              enabled={isActiveConfigured}
              sampleEvents={sampleActive ? SAMPLE_TIMELINE : undefined}
              onJumpToTable={(s, t) => {
                setSelectedSchema(s);
                setSelectedTable(t);
                setActiveTab('all');
                setPage(1);
              }}
            />
          ) : selectedRow && effectiveTableData ? (
            <RowDiffDrawer
              envId={activeEnv}
              schemaName={effectiveTableData.schemaName}
              tableName={effectiveTableData.tableName}
              columns={effectiveTableData.columns}
              row={selectedRow}
              selectedColumn={selectedColumn}
              sampleEvents={sampleActive ? SAMPLE_TIMELINE : undefined}
            />
          ) : (
            <p className="empty-note">
              Select a row or highlighted cell in the table to see every field and its change history.
            </p>
          )}
        </div>
      </aside>

      <footer className="statusbar">
        <div className="pager">
          <button
            type="button"
            disabled={page <= 1}
            aria-label="Previous page"
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            <ChevronLeft size={14} />
          </button>
          <span>
            Page <b>{page}</b> of {totalPages.toLocaleString()}
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            aria-label="Next page"
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          >
            <ChevronRight size={14} />
          </button>
        </div>

        <span>
          Rows <b>{rangeFrom.toLocaleString()}–{rangeTo.toLocaleString()}</b> of{' '}
          {tableData?.isEstimatedCount ? `~${totalRows.toLocaleString()}` : totalRows.toLocaleString()}
        </span>

        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span className="sr">Rows per page</span>
          <select
            value={pageSize}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
          >
            <option value={25}>25</option>
            <option value={50}>50</option>
            <option value={100}>100</option>
            <option value={200}>200</option>
          </select>
          <span>per page</span>
        </label>

        <span className="spacer" />

        <span className={`cache ${servedFromCache ? '' : 'fetch'}`}>
          <i />
          {servedFromCache ? 'Shown from memory · 0 ms' : loading ? 'Fetching…' : 'Live'} ·{' '}
          {Math.min(cacheCount, MAX_CACHE_ENTRIES)}/{MAX_CACHE_ENTRIES} pages kept
        </span>

        <span className="local">
          <ShieldCheck size={13} className="s-ic" />
          Settings and cache stay on this computer
        </span>
      </footer>

      {sidebarOpen && <div className="scrim on" onClick={() => setSidebarOpen(false)} />}

      {showAppearance && (
        <AppearanceSheet
          prefs={prefs}
          onUpdatePrefs={updatePrefs}
          cacheCount={cacheCount}
          onClearCache={() => clearPcCache()}
          onClose={() => setShowAppearance(false)}
        />
      )}

      {showAbout && <AboutModal onClose={() => setShowAbout(false)} />}

      {updateNotice && (
        <div className="update-toast" role="status" aria-live="polite">
          <div className="ut-body">
            <strong>PgLens v{updateNotice.version} is available</strong>
            <span>
              {updateNotice.fileName
                ? `Direct download ready for ${updateNotice.platform}: ${updateNotice.fileName}`
                : `Download the latest ${updateNotice.platform} release in your browser.`}
            </span>
          </div>
          <button
            type="button"
            className="btn sm primary"
            onClick={() => bridge?.openUpdateDownload(updateNotice.downloadUrl)}
          >
            <Download size={13} />
            <span>Download</span>
          </button>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 26, height: 26 }}
            aria-label="Dismiss update notification"
            onClick={() => setUpdateNotice(null)}
          >
            <X size={14} />
          </button>
        </div>
      )}

      {sampleActive && tourOpen && (
        <DemoTour
          stepIndex={tourStep}
          onChangeStep={applyTourStep}
          onSelectTab={(tab) => {
            setSelectedSchema('public');
            setSelectedTable('users');
            setActiveTab(tab);
            setPage(1);
          }}
          onClose={() => setTourOpen(false)}
          onConnect={() => {
            setTourOpen(false);
            setShowConnections(true);
          }}
        />
      )}

      {showConnections && (
        <ConnectionModal
          connections={connections}
          initialEnvId={activeEnv}
          onSaved={() => {
            setTourOpen(false);
            setSampleMode(false);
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

    {isDesktop && !isMaximized && (
      <>
        <div className="win-resize win-resize-n" onPointerDown={startWindowResize('n')} aria-hidden="true" />
        <div className="win-resize win-resize-s" onPointerDown={startWindowResize('s')} aria-hidden="true" />
        <div className="win-resize win-resize-e" onPointerDown={startWindowResize('e')} aria-hidden="true" />
        <div className="win-resize win-resize-w" onPointerDown={startWindowResize('w')} aria-hidden="true" />
        <div className="win-resize win-resize-ne" onPointerDown={startWindowResize('ne')} aria-hidden="true" />
        <div className="win-resize win-resize-nw" onPointerDown={startWindowResize('nw')} aria-hidden="true" />
        <div className="win-resize win-resize-se" onPointerDown={startWindowResize('se')} aria-hidden="true" />
        <div className="win-resize win-resize-sw" onPointerDown={startWindowResize('sw')} aria-hidden="true" />
      </>
    )}
    </>
  );
}
