import { useEffect } from 'react';
import { Trash2, X } from 'lucide-react';
import {
  ACCENT_PRESETS,
  type AppearancePrefs,
  type FontFamilyOption,
  type FontSizeOption,
  type RowDensity,
} from '../theme';

interface Props {
  prefs: AppearancePrefs;
  onUpdatePrefs: (patch: Partial<AppearancePrefs>) => void;
  cacheCount: number;
  onClearCache: () => void;
  onClose: () => void;
}

const FONT_OPTIONS: ReadonlyArray<{ id: FontFamilyOption; label: string }> = [
  { id: 'manrope', label: 'Manrope' },
  { id: 'inter', label: 'Inter' },
  { id: 'ibm', label: 'IBM Plex' },
  { id: 'mono', label: 'JB Mono' },
];

export function AppearanceSheet({
  prefs,
  onUpdatePrefs,
  cacheCount,
  onClearCache,
  onClose,
}: Props) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div className="overlay overlay-sheet" onClick={onClose}>
      <div
        className="dialog-card sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="appearanceHeading"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="d-head">
          <div>
            <span className="brace">
              {'{ Appearance '}
              <i>{'}_'}</i>
            </span>
            <h2 id="appearanceHeading">Make it yours</h2>
            <p>These choices are saved on this computer only and add zero load on your database.</p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="Close appearance settings"
          >
            <X size={16} />
          </button>
        </div>

        <div className="d-body">
          <div className="set">
            <span className="lbl">Theme</span>
            <div className="seg" role="group" aria-label="Theme">
              <button
                type="button"
                aria-pressed={prefs.mode === 'dark'}
                onClick={() => onUpdatePrefs({ mode: 'dark' })}
              >
                Dark
              </button>
              <button
                type="button"
                aria-pressed={prefs.mode === 'light'}
                onClick={() => onUpdatePrefs({ mode: 'light' })}
              >
                Light
              </button>
            </div>
          </div>

          <div className="set">
            <span className="lbl">Accent colour</span>
            <div className="swatches">
              {ACCENT_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  style={{ ['--c' as string]: preset.hex }}
                  aria-label={preset.label}
                  title={`${preset.label} (${preset.hex})`}
                  aria-pressed={prefs.accent.toUpperCase() === preset.hex.toUpperCase()}
                  onClick={() => onUpdatePrefs({ accent: preset.hex })}
                />
              ))}
              <label className="sr" htmlFor="customAccent">
                Custom accent colour
              </label>
              <input
                id="customAccent"
                type="color"
                value={prefs.accent}
                title="Custom colour"
                onChange={(e) => onUpdatePrefs({ accent: e.target.value })}
              />
            </div>
          </div>

          <div className="set">
            <span className="lbl">Font</span>
            <div className="seg" role="group" aria-label="Font">
              {FONT_OPTIONS.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  aria-pressed={prefs.fontFamily === f.id}
                  onClick={() => onUpdatePrefs({ fontFamily: f.id })}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="set">
            <span className="lbl">Row density</span>
            <div className="seg" role="group" aria-label="Row density">
              {(
                [
                  { id: 'compact', label: 'Compact' },
                  { id: 'regular', label: 'Regular' },
                  { id: 'comfortable', label: 'Relaxed' },
                ] as ReadonlyArray<{ id: RowDensity; label: string }>
              ).map((d) => (
                <button
                  key={d.id}
                  type="button"
                  aria-pressed={prefs.density === d.id}
                  onClick={() => onUpdatePrefs({ density: d.id })}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          <div className="set">
            <span className="lbl">Text size</span>
            <div className="seg" role="group" aria-label="Text size">
              {(
                [
                  { id: 12, label: 'Small' },
                  { id: 13, label: 'Medium' },
                  { id: 14.5, label: 'Large' },
                ] as ReadonlyArray<{ id: FontSizeOption; label: string }>
              ).map((s) => (
                <button
                  key={s.id}
                  type="button"
                  aria-pressed={prefs.fontSize === s.id}
                  onClick={() => onUpdatePrefs({ fontSize: s.id })}
                >
                  {s.label}
                </button>
              ))}
            </div>

            <div className="toggle">
              <span id="monoValuesLabel">Monospace table values</span>
              <button
                type="button"
                className="switch"
                role="switch"
                aria-checked={prefs.monoValues}
                aria-labelledby="monoValuesLabel"
                onClick={() => onUpdatePrefs({ monoValues: !prefs.monoValues })}
              />
            </div>

            <div className="toggle">
              <span id="wrapValuesLabel">Wrap long values</span>
              <button
                type="button"
                className="switch"
                role="switch"
                aria-checked={prefs.wrapCells}
                aria-labelledby="wrapValuesLabel"
                onClick={() => onUpdatePrefs({ wrapCells: !prefs.wrapCells })}
              />
            </div>
          </div>

          <div className="set">
            <span className="lbl">Local cache</span>
            <p className="muted" style={{ fontSize: 12, lineHeight: 1.5, marginBottom: 10 }}>
              {cacheCount} of 60 recent table pages cached in RAM on this computer.
            </p>
            <button type="button" className="btn sm" onClick={onClearCache}>
              <Trash2 size={13} />
              <span>Clear PC cache</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
