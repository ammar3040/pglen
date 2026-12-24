import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Database,
  Lock,
  Moon,
  Pipette,
  RefreshCw,
  Settings2,
  ShieldAlert,
  SlidersHorizontal,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import {
  ACCENT_PRESETS,
  type AppearancePrefs,
  type FontFamilyOption,
  type FontSizeOption,
  type RowDensity,
} from '../theme';
import type { EnvId, SafeConnectionProfile } from '../../server/types';

interface Props {
  connections: SafeConnectionProfile[];
  activeEnv: EnvId;
  onSelectEnv: (env: EnvId) => void;
  windowMinutes: number;
  onChangeWindow: (mins: number) => void;
  autoRefreshSec: number;
  onChangeAutoRefresh: (sec: number) => void;
  onRefresh: () => void;
  loading: boolean;
  trackerInstalled: boolean;
  prefs: AppearancePrefs;
  onUpdatePrefs: (patch: Partial<AppearancePrefs>) => void;
  cacheCount: number;
  onClearCache: () => void;
  onOpenConnections: () => void;
  onOpenTracker: () => void;
}

const TIME_WINDOWS = [
  { label: 'Last 5 min', mins: 5 },
  { label: 'Last 15 min', mins: 15 },
  { label: 'Last 1 hour', mins: 60 },
  { label: 'Last 6 hours', mins: 360 },
  { label: 'Last 24 hours', mins: 1440 },
  { label: 'Last 7 days', mins: 10080 },
];

const QUICK_PRESETS = ACCENT_PRESETS.slice(0, 2); // Blue & Red quick bar swatches

export function TopEnvBar({
  connections,
  activeEnv,
  onSelectEnv,
  windowMinutes,
  onChangeWindow,
  autoRefreshSec,
  onChangeAutoRefresh,
  onRefresh,
  loading,
  trackerInstalled,
  prefs,
  onUpdatePrefs,
  cacheCount,
  onClearCache,
  onOpenConnections,
  onOpenTracker,
}: Props) {
  const [showOptions, setShowOptions] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showOptions) return;
    const onDocClick = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setShowOptions(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowOptions(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [showOptions]);

  const current = connections.find((c) => c.id === activeEnv);
  const stripCls =
    current?.tier === 'live'
      ? 'env-strip env-strip-live'
      : current?.tier === 'staging'
        ? 'env-strip env-strip-staging'
        : 'env-strip';

  const isPresetActive = ACCENT_PRESETS.some(
    (p) => p.hex.toUpperCase() === prefs.accent.toUpperCase(),
  );

  return (
    <>
      <div className={stripCls} aria-hidden="true" />
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">
            <Database size={14} />
          </div>
          <div style={{ minWidth: 0 }}>
            <div className="brand-title">PgLens</div>
            <div className="brand-sub mono">
              {current?.configured
                ? `${current.host} / ${current.database}`
                : 'Not configured'}
            </div>
          </div>

          <div className="segmented" style={{ marginLeft: 6 }} role="tablist" aria-label="Environment">
            {connections.map((conn) => {
              const isActive = conn.id === activeEnv;
              const markerColor =
                conn.tier === 'live'
                  ? 'var(--env-live)'
                  : conn.tier === 'staging'
                    ? 'var(--env-staging)'
                    : 'var(--env-local)';
              return (
                <button
                  key={conn.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`seg-btn ${isActive ? 'active' : ''}`}
                  onClick={() => onSelectEnv(conn.id)}
                  title={conn.configured ? conn.maskedUrl : 'Not configured yet'}
                >
                  <span
                    className={`env-square ${conn.configured ? '' : 'unconfigured'}`}
                    style={{ background: markerColor }}
                  />
                  {conn.label}
                </button>
              );
            })}
          </div>

          <span className="readonly-tag" title="All table queries execute inside BEGIN READ ONLY">
            <Lock size={10} />
            Read-only
          </span>
        </div>

        <div className="topbar-controls">
          <label className="control-group">
            Window
            <select
              className="select-input mono"
              value={windowMinutes}
              onChange={(e) => onChangeWindow(Number(e.target.value))}
            >
              {TIME_WINDOWS.map((w) => (
                <option key={w.mins} value={w.mins}>
                  {w.label}
                </option>
              ))}
            </select>
          </label>

          <label className="control-group">
            Poll
            <select
              className="select-input mono"
              value={autoRefreshSec}
              onChange={(e) => onChangeAutoRefresh(Number(e.target.value))}
            >
              <option value={0}>Manual</option>
              <option value={3}>3s</option>
              <option value={5}>5s</option>
              <option value={15}>15s</option>
            </select>
          </label>

          <button type="button" className="btn" onClick={onRefresh} disabled={loading} title="Refresh from DB (clears cached pages for this env)">
            <RefreshCw size={12} className={loading ? 'spin' : ''} />
            Refresh
          </button>

          <button
            type="button"
            className={`btn ${trackerInstalled ? '' : 'btn-warn'}`}
            onClick={onOpenTracker}
            title="Install or inspect PostgreSQL cell-level change tracking triggers"
          >
            {trackerInstalled ? (
              <>
                <span className="trigger-dot" />
                <Activity size={12} />
                Triggers
              </>
            ) : (
              <>
                <ShieldAlert size={12} />
                Setup Triggers
              </>
            )}
          </button>

          <button type="button" className="btn" onClick={onOpenConnections}>
            <Settings2 size={12} />
            Connections
          </button>

          {/* Visible Light / Dark Mode Toggle */}
          <button
            type="button"
            className="btn"
            onClick={() => onUpdatePrefs({ mode: prefs.mode === 'dark' ? 'light' : 'dark' })}
            title={
              prefs.mode === 'dark'
                ? 'Switch to crisp white Light theme (stored on your PC only)'
                : 'Switch to pure black Dark theme (stored on your PC only)'
            }
            aria-label={prefs.mode === 'dark' ? 'Switch to Light theme' : 'Switch to Dark theme'}
          >
            {prefs.mode === 'dark' ? <Sun size={13} /> : <Moon size={13} />}
            <span>{prefs.mode === 'dark' ? 'Light' : 'Dark'}</span>
          </button>

          {/* Quick Blue / Red / Custom Swatches */}
          <div className="accent-picker" role="group" aria-label="Quick secondary color">
            {QUICK_PRESETS.map((preset) => {
              const active = preset.hex.toUpperCase() === prefs.accent.toUpperCase();
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={`accent-swatch ${active ? 'active' : ''}`}
                  style={{ background: preset.hex }}
                  onClick={() => onUpdatePrefs({ accent: preset.hex })}
                  title={`${preset.label} (${preset.hex})`}
                  aria-label={`Set secondary color to ${preset.label}`}
                  aria-pressed={active}
                />
              );
            })}
            <label
              className={`accent-custom-label ${!isPresetActive ? 'active' : ''}`}
              style={
                !isPresetActive
                  ? { background: prefs.accent, color: 'var(--accent-fg)' }
                  : undefined
              }
              title={`Custom color (${prefs.accent})`}
            >
              <Pipette size={10} />
              <input
                type="color"
                className="accent-native-input"
                value={prefs.accent}
                onChange={(e) => onUpdatePrefs({ accent: e.target.value })}
                aria-label="Pick custom secondary color"
              />
            </label>
          </div>

          {/* More Appearance & Local PC Options */}
          <div className="popover-anchor" ref={popoverRef}>
            <button
              type="button"
              className={`btn btn-icon ${showOptions ? 'btn-active-soft' : ''}`}
              onClick={() => setShowOptions((v) => !v)}
              aria-expanded={showOptions}
              aria-label="More appearance and display options"
              title="More theme, color, density & PC-cache options"
            >
              <SlidersHorizontal size={13} />
            </button>

            {showOptions && (
              <div className="popover-panel" role="dialog" aria-label="Appearance options">
                <div className="popover-title">
                  <span>Appearance &amp; Display</span>
                  <button
                    type="button"
                    className="btn btn-quiet btn-icon"
                    style={{ width: 22, height: 22 }}
                    onClick={() => setShowOptions(false)}
                    aria-label="Close options"
                  >
                    <X size={13} />
                  </button>
                </div>

                <div className="popover-section">
                  <span className="popover-label">Theme Mode</span>
                  <div className="segmented" style={{ width: '100%' }}>
                    <button
                      type="button"
                      className={`seg-btn ${prefs.mode === 'dark' ? 'active' : ''}`}
                      style={{ flex: 1, justifyContent: 'center' }}
                      onClick={() => onUpdatePrefs({ mode: 'dark' })}
                    >
                      <Moon size={11} /> Dark (Black)
                    </button>
                    <button
                      type="button"
                      className={`seg-btn ${prefs.mode === 'light' ? 'active' : ''}`}
                      style={{ flex: 1, justifyContent: 'center' }}
                      onClick={() => onUpdatePrefs({ mode: 'light' })}
                    >
                      <Sun size={11} /> Light (White)
                    </button>
                  </div>
                </div>

                <div className="popover-section">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span className="popover-label">Secondary Color</span>
                    <span className="mono muted" style={{ fontSize: 10.5 }}>
                      {prefs.accent}
                    </span>
                  </div>
                  <div className="swatch-grid">
                    {ACCENT_PRESETS.map((preset) => {
                      const active = preset.hex.toUpperCase() === prefs.accent.toUpperCase();
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          className={`accent-swatch ${active ? 'active' : ''}`}
                          style={{ background: preset.hex }}
                          onClick={() => onUpdatePrefs({ accent: preset.hex })}
                          title={`${preset.label} (${preset.hex})`}
                          aria-label={preset.label}
                          aria-pressed={active}
                        />
                      );
                    })}
                    <label
                      className={`accent-custom-label ${!isPresetActive ? 'active' : ''}`}
                      style={
                        !isPresetActive
                          ? { background: prefs.accent, color: 'var(--accent-fg)' }
                          : undefined
                      }
                      title="Pick any custom hex color"
                    >
                      <Pipette size={12} />
                      <input
                        type="color"
                        className="accent-native-input"
                        value={prefs.accent}
                        onChange={(e) => onUpdatePrefs({ accent: e.target.value })}
                        aria-label="Custom secondary color"
                      />
                    </label>
                  </div>
                </div>

                <div className="popover-section">
                  <span className="popover-label">Row Density</span>
                  <div className="segmented" style={{ width: '100%' }}>
                    {(['compact', 'default', 'comfortable'] as RowDensity[]).map((d) => (
                      <button
                        key={d}
                        type="button"
                        className={`seg-btn ${prefs.density === d ? 'active' : ''}`}
                        style={{ flex: 1, justifyContent: 'center', textTransform: 'capitalize' }}
                        onClick={() => onUpdatePrefs({ density: d })}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="popover-section">
                  <span className="popover-label">Text Size</span>
                  <div className="segmented" style={{ width: '100%' }}>
                    {([12, 13, 14] as FontSizeOption[]).map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        className={`seg-btn mono ${prefs.fontSize === sz ? 'active' : ''}`}
                        style={{ flex: 1, justifyContent: 'center' }}
                        onClick={() => onUpdatePrefs({ fontSize: sz })}
                      >
                        {sz}px
                      </button>
                    ))}
                  </div>
                </div>

                <div className="popover-section">
                  <span className="popover-label">Font Style</span>
                  <div className="segmented" style={{ width: '100%' }}>
                    {(
                      [
                        { id: 'inter', label: 'Inter' },
                        { id: 'ibm', label: 'IBM Plex' },
                        { id: 'mono', label: 'Mono' },
                      ] as Array<{ id: FontFamilyOption; label: string }>
                    ).map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        className={`seg-btn ${prefs.fontFamily === f.id ? 'active' : ''}`}
                        style={{ flex: 1, justifyContent: 'center' }}
                        onClick={() => onUpdatePrefs({ fontFamily: f.id })}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="popover-section">
                  <label className="popover-toggle-row">
                    <span>Wrap long cell text</span>
                    <input
                      type="checkbox"
                      checked={prefs.wrapCells}
                      onChange={(e) => onUpdatePrefs({ wrapCells: e.target.checked })}
                    />
                  </label>
                  <label className="popover-toggle-row">
                    <span>Monospace all values</span>
                    <input
                      type="checkbox"
                      checked={prefs.monoValues}
                      onChange={(e) => onUpdatePrefs({ monoValues: e.target.checked })}
                    />
                  </label>
                </div>

                <div className="popover-foot">
                  <span>
                    Saved locally on your PC only — themes, pins, filters &amp; cache add zero load on the DB.
                  </span>
                  <button
                    type="button"
                    className="btn"
                    style={{ height: 26, fontSize: 11 }}
                    onClick={onClearCache}
                  >
                    <Trash2 size={11} />
                    <span>Clear PC cache ({cacheCount} pages)</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>
    </>
  );
}
