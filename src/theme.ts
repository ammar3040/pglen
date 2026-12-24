export type ThemeMode = 'dark' | 'light';
export type RowDensity = 'compact' | 'regular' | 'comfortable';
export type FontSizeOption = 12 | 13 | 14.5;
export type FontFamilyOption = 'manrope' | 'inter' | 'ibm' | 'mono';

export interface AppearancePrefs {
  mode: ThemeMode;
  accent: string;
  density: RowDensity;
  wrapCells: boolean;
  fontSize: FontSizeOption;
  fontFamily: FontFamilyOption;
  monoValues: boolean;
}

export const PREFS_STORAGE_KEY = 'jd-inspector:prefs:v3';

export const ACCENT_PRESETS = [
  { id: 'emerald', label: 'Green', hex: '#5CE1A9' },
  { id: 'violet', label: 'Violet', hex: '#A78BFA' },
  { id: 'crimson', label: 'Dark red', hex: '#A3142E' },
  { id: 'blue', label: 'Blue', hex: '#3B82F6' },
  { id: 'amber', label: 'Amber', hex: '#F59E0B' },
  { id: 'cyan', label: 'Cyan', hex: '#38BDF8' },
] as const;

export const FONT_FAMILY_STACKS: Record<FontFamilyOption, string> = {
  manrope: "'Manrope', system-ui, -apple-system, 'Segoe UI', sans-serif",
  inter: "'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif",
  ibm: "'IBM Plex Sans', system-ui, -apple-system, 'Segoe UI', sans-serif",
  mono: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
};

export const DEFAULT_PREFS: AppearancePrefs = {
  mode: 'dark',
  accent: ACCENT_PRESETS[0].hex,
  density: 'regular',
  wrapCells: false,
  fontSize: 13,
  fontFamily: 'manrope',
  monoValues: true,
};

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function normalizeAccentHex(raw: string | null | undefined): string {
  if (!raw) return DEFAULT_PREFS.accent;
  const trimmed = raw.trim();
  return HEX_RE.test(trimmed) ? trimmed.toUpperCase() : DEFAULT_PREFS.accent;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = normalizeAccentHex(hex).slice(1);
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance(r: number, g: number, b: number): number {
  const toLinear = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

export function readInitialPrefs(): AppearancePrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) {
      // Gently migrate mode/wrap from older prefs while adopting the new Manrope + Emerald theme
      const legacyRaw = window.localStorage.getItem('jd-inspector:prefs:v2');
      if (legacyRaw) {
        const legacy = JSON.parse(legacyRaw) as Record<string, unknown>;
        return {
          ...DEFAULT_PREFS,
          mode: legacy.mode === 'light' ? 'light' : 'dark',
          wrapCells: Boolean(legacy.wrapCells),
        };
      }
      return DEFAULT_PREFS;
    }
    const parsed = JSON.parse(raw) as Partial<Omit<AppearancePrefs, 'density' | 'fontSize' | 'fontFamily'>> & {
      density?: string;
      fontSize?: number;
      fontFamily?: string;
    };
    const mode: ThemeMode = parsed.mode === 'light' ? 'light' : 'dark';
    const density: RowDensity =
      parsed.density === 'compact' || parsed.density === 'comfortable' || parsed.density === 'relaxed'
        ? parsed.density === 'relaxed'
          ? 'comfortable'
          : parsed.density
        : 'regular';
    const fontSize: FontSizeOption =
      parsed.fontSize === 12 || parsed.fontSize === 14.5 ? parsed.fontSize : 13;
    const fontFamily: FontFamilyOption =
      parsed.fontFamily === 'inter' || parsed.fontFamily === 'ibm' || parsed.fontFamily === 'mono'
        ? parsed.fontFamily
        : 'manrope';
    return {
      mode,
      accent: normalizeAccentHex(parsed.accent),
      density,
      wrapCells: Boolean(parsed.wrapCells),
      fontSize,
      fontFamily,
      monoValues: parsed.monoValues !== undefined ? Boolean(parsed.monoValues) : true,
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function applyAppearancePrefs(prefs: AppearancePrefs): AppearancePrefs {
  const hex = normalizeAccentHex(prefs.accent);
  const [r, g, b] = hexToRgb(hex);
  const lum = relativeLuminance(r, g, b);
  const onPrimary = lum < 0.42 ? '#FFFFFF' : 'oklch(0.16 0.03 170)';
  const isDarkAccent = lum < 0.25;

  const rh = prefs.density === 'compact' ? '30px' : prefs.density === 'comfortable' ? '44px' : '36px';
  const root = document.documentElement;
  root.dataset.theme = prefs.mode;
  root.style.setProperty('--primary', hex);
  root.style.setProperty('--on-primary', onPrimary);
  if (prefs.mode === 'light') {
    root.style.setProperty('--primary-text', 'color-mix(in oklab, var(--primary) 52%, black)');
    root.style.setProperty('--primary-deep', 'color-mix(in oklab, var(--primary) 38%, white)');
  } else if (isDarkAccent) {
    root.style.setProperty('--primary-text', 'color-mix(in oklab, var(--primary) 55%, white)');
    root.style.setProperty('--primary-deep', 'color-mix(in oklab, var(--primary) 46%, black)');
  } else {
    root.style.setProperty('--primary-text', hex);
    root.style.setProperty('--primary-deep', 'color-mix(in oklab, var(--primary) 46%, black)');
  }

  root.style.setProperty('--font-ui', FONT_FAMILY_STACKS[prefs.fontFamily]);
  root.style.setProperty('--font-cell', prefs.monoValues ? 'var(--font-mono)' : 'var(--font-ui)');
  root.style.setProperty('--rh', rh);
  root.style.setProperty('--fs', `${prefs.fontSize}px`);

  return { ...prefs, accent: hex };
}
