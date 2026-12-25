import { useEffect, useState } from 'react';
import {
  Copy,
  Info,
  Minus,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  PlugZap,
  ShieldAlert,
  SlidersHorizontal,
  Square,
  Sun,
  X,
} from 'lucide-react';
import pgLensLogo from '../assets/pglens-pg-icon.svg';
import type { AppearancePrefs } from '../theme';
import type { EnvId, SafeConnectionProfile } from '../../server/types';

interface Props {
  connections: SafeConnectionProfile[];
  activeEnv: EnvId;
  onSelectEnv: (env: EnvId) => void;
  windowMinutes: number;
  onChangeWindow: (mins: number) => void;
  autoRefreshSec: number;
  onChangeAutoRefresh: (sec: number) => void;
  trackerInstalled: boolean;
  prefs: AppearancePrefs;
  onToggleTheme: () => void;
  panelOpen: boolean;
  onTogglePanel: () => void;
  onOpenAppearance: () => void;
  onOpenAbout: () => void;
  onOpenConnections: () => void;
  onOpenTracker: () => void;
  onToggleSidebar: () => void;
  sidebarOpen: boolean;
  sampleActive?: boolean;
}

const TIME_WINDOWS = [
  { label: '5m', mins: 5 },
  { label: '15m', mins: 15 },
  { label: '1h', mins: 60 },
  { label: '6h', mins: 360 },
  { label: '24h', mins: 1440 },
  { label: '7d', mins: 10080 },
];

export function TopEnvBar({
  connections,
  activeEnv,
  onSelectEnv,
  windowMinutes,
  onChangeWindow,
  autoRefreshSec,
  onChangeAutoRefresh,
  trackerInstalled,
  prefs,
  onToggleTheme,
  panelOpen,
  onTogglePanel,
  onOpenAppearance,
  onOpenAbout,
  onOpenConnections,
  onOpenTracker,
  onToggleSidebar,
  sidebarOpen,
  sampleActive = false,
}: Props) {
  const bridge = typeof window !== 'undefined' ? window.pglensWindow : undefined;
  const isDesktop = Boolean(bridge?.isDesktop);
  const isMac = isDesktop && bridge?.platform === 'darwin';
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    if (!bridge) return;
    let alive = true;
    void bridge
      .isMaximized()
      .then((maxed) => {
        if (alive) setIsMaximized(Boolean(maxed));
      })
      .catch(() => undefined);
    const unsub = bridge.onMaximizeChange((maxed) => {
      if (alive) setIsMaximized(maxed);
    });
    return () => {
      alive = false;
      unsub();
    };
  }, [bridge]);

  const current = connections.find((c) => c.id === activeEnv);
  const dotClass = (conn: SafeConnectionProfile) => {
    const tier = conn.tier === 'live' ? 'live' : conn.tier === 'staging' ? 'staging' : 'local';
    return `dot ${tier}${conn.configured ? '' : ' unconfigured'}`;
  };

  const handleTitlebarDoubleClick = (e: React.MouseEvent<HTMLElement>) => {
    if (!bridge) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, select, input, a, .envs, .tb-actions, .win-controls, .mac-controls')) {
      return;
    }
    void bridge.toggleMaximize().then((maxed) => setIsMaximized(Boolean(maxed)));
  };

  return (
    <header
      className={`titlebar${isDesktop ? ' is-desktop' : ''}${isMac ? ' is-mac' : ''}`}
      data-tauri-drag-region={isDesktop ? '' : undefined}
      onDoubleClick={handleTitlebarDoubleClick}
    >
      {isMac && (
        <div className="mac-controls" role="group" aria-label="Window controls">
          <button
            type="button"
            className="mac-dot close"
            aria-label="Close window"
            title="Close"
            onClick={() => bridge?.close()}
          >
            <X size={8} strokeWidth={2.5} />
          </button>
          <button
            type="button"
            className="mac-dot min"
            aria-label="Minimize window"
            title="Minimize"
            onClick={() => bridge?.minimize()}
          >
            <Minus size={8} strokeWidth={2.5} />
          </button>
          <button
            type="button"
            className="mac-dot max"
            aria-label={isMaximized ? 'Restore window' : 'Zoom window'}
            title={isMaximized ? 'Restore' : 'Zoom'}
            onClick={() => {
              void bridge?.toggleMaximize().then((maxed) => setIsMaximized(Boolean(maxed)));
            }}
          >
            <Square size={6.5} strokeWidth={2.5} />
          </button>
        </div>
      )}

      <button
        type="button"
        className="icon-btn"
        onClick={onToggleSidebar}
        aria-label={sidebarOpen ? 'Close left sidebar' : 'Open left sidebar'}
        aria-pressed={sidebarOpen}
        aria-expanded={sidebarOpen}
        title={sidebarOpen ? 'Close left sidebar (Tables)' : 'Open left sidebar (Tables)'}
      >
        {sidebarOpen ? <PanelLeftClose size={16} /> : <PanelLeftOpen size={16} />}
      </button>

      <div className="brand" data-tauri-drag-region={isDesktop ? '' : undefined}>
        <img src={pgLensLogo} alt="" width={24} height={26} draggable={false} />
        <span className="brand-name">
          Pg<span>Lens</span>
        </span>
      </div>

      {sampleActive && (
        <span className="sample-tag" title="Preview only — no database is connected for this environment">
          Sample preview
        </span>
      )}

      <div className="envs" role="group" aria-label="Environment" data-tour="envs">
        {connections.map((conn) => {
          const isActive = conn.id === activeEnv;
          return (
            <button
              key={conn.id}
              type="button"
              aria-pressed={isActive}
              onClick={() => onSelectEnv(conn.id)}
              title={conn.configured ? conn.maskedUrl : 'Not configured yet'}
            >
              <i className={dotClass(conn)} />
              <span>{conn.label}</span>
            </button>
          );
        })}
      </div>

      <div className="conn" aria-live="polite">
        <i className="pulse" />
        <b>{current?.configured ? current.database : 'Not configured'}</b>
        {current?.configured && (
          <span className="rest">
            {current.host}:{current.port ?? 5432} · SSL {current.sslMode} · Read-only
          </span>
        )}
      </div>

      <div className="spacer" data-tauri-drag-region={isDesktop ? '' : undefined} />

      <div className="tb-actions">
        <select
          className="tb-select"
          value={windowMinutes}
          onChange={(e) => onChangeWindow(Number(e.target.value))}
          aria-label="Change time window"
          title="Change highlight time window"
        >
          {TIME_WINDOWS.map((w) => (
            <option key={w.mins} value={w.mins}>
              {w.label}
            </option>
          ))}
        </select>

        <select
          className="tb-select"
          value={autoRefreshSec}
          onChange={(e) => onChangeAutoRefresh(Number(e.target.value))}
          aria-label="Auto-refresh interval"
          title="Auto-refresh polling interval"
        >
          <option value={0}>Manual</option>
          <option value={3}>3s</option>
          <option value={5}>5s</option>
          <option value={15}>15s</option>
        </select>

        {!trackerInstalled && (
          <button
            type="button"
            className="btn warn sm"
            onClick={onOpenTracker}
            aria-label="Setup Triggers"
            title="Install PostgreSQL cell-level change tracking triggers"
          >
            <ShieldAlert size={14} />
            <span className="tb-btn-lbl">Setup Triggers</span>
          </button>
        )}

        <button
          type="button"
          className="btn ghost sm"
          onClick={onOpenConnections}
          aria-label="Connections"
          title="Connections"
        >
          <PlugZap size={15} />
          <span className="tb-btn-lbl">Connections</span>
        </button>

        {trackerInstalled && (
          <button
            type="button"
            className="btn ghost sm"
            onClick={onOpenTracker}
            aria-label="Triggers"
            title="Inspect or configure change-tracking triggers"
          >
            <span className="dot" style={{ width: 6, height: 6 }} />
            <span className="tb-btn-lbl">Triggers</span>
          </button>
        )}

        <button
          type="button"
          className="icon-btn"
          aria-label={panelOpen ? 'Close right sidebar' : 'Open right sidebar'}
          aria-pressed={panelOpen}
          aria-expanded={panelOpen}
          onClick={onTogglePanel}
          title={panelOpen ? 'Close right sidebar (Timeline / Row)' : 'Open right sidebar (Timeline / Row)'}
        >
          {panelOpen ? <PanelRightClose size={16} /> : <PanelRightOpen size={16} />}
        </button>

        <button
          type="button"
          className="icon-btn"
          aria-label={prefs.mode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          onClick={onToggleTheme}
          title={prefs.mode === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          {prefs.mode === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>

        <button
          type="button"
          className="icon-btn"
          aria-label="About PgLens"
          onClick={onOpenAbout}
          title="About PgLens, Security & Updates"
        >
          <Info size={16} />
        </button>

        <button
          type="button"
          className="icon-btn"
          aria-label="Appearance settings"
          onClick={onOpenAppearance}
          title="Appearance & Updates"
        >
          <SlidersHorizontal size={16} />
        </button>
      </div>

      {isDesktop && !isMac && (
        <div className="win-controls" role="group" aria-label="Window controls">
          <button
            type="button"
            className="win-btn"
            aria-label="Minimize window"
            title="Minimize"
            onClick={() => bridge?.minimize()}
          >
            <Minus size={14} strokeWidth={1.7} />
          </button>
          <button
            type="button"
            className="win-btn"
            aria-label={isMaximized ? 'Restore window' : 'Maximize window'}
            title={isMaximized ? 'Restore' : 'Maximize'}
            onClick={() => {
              void bridge?.toggleMaximize().then((maxed) => setIsMaximized(Boolean(maxed)));
            }}
          >
            {isMaximized ? (
              <Copy size={11.5} strokeWidth={1.7} />
            ) : (
              <Square size={11.5} strokeWidth={1.7} />
            )}
          </button>
          <button
            type="button"
            className="win-btn close"
            aria-label="Close window"
            title="Close"
            onClick={() => bridge?.close()}
          >
            <X size={14.5} strokeWidth={1.8} />
          </button>
        </div>
      )}
    </header>
  );
}
