export type ThemeMode = 'dark' | 'light';
export type RowDensity = 'compact' | 'default' | 'comfortable';
export type FontSizeOption = 12 | 13 | 14;
export type FontFamilyOption = 'inter' | 'ibm' | 'mono';

export interface AppearancePrefs {
  mode: ThemeMode;
  accent: string;
  density: RowDensity;
  wrapCells: boolean;
  fontSize: FontSizeOption;
  fontFamily: FontFamilyOption;
  monoValues: boolean;
}

export const PREFS_STORAGE_KEY = 'jd-inspector:prefs:v2';

export const ACCENT_PRESETS = [
  { id: 'blue', label: 'Blue', hex: '#3B82F6' },
  { id: 'red', label: 'Red', hex: '#EF4444' },
  { id: 'emerald', label: 'Emerald', hex: '#10B981' },
  { id: 'violet', label: 'Violet', hex: '#8B5CF6' },
  { id: 'amber', label: 'Amber', hex: '#F59E0B' },
  { id: 'cyan', label: 'Cyan', hex: '#06B6D4' },
  { id: 'rose', label: 'Rose', hex: '#F43F5E' },
  { id: 'indigo', label: 'Indigo', hex: '#6366F1' },
] as const;

export const FONT_FAMILY_STACKS: Record<FontFamilyOption, string> = {
  inter: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  ibm: "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
  mono: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
};

export const DEFAULT_PREFS: AppearancePrefs = {
  mode: 'dark',
  accent: ACCENT_PRESETS[0].hex,
  density: 'default',
  wrapCells: false,
  fontSize: 13,
  fontFamily: 'inter',
  monoValues: false,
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

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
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
    const raw =
      window.localStorage.getItem(PREFS_STORAGE_KEY) ??
      window.localStorage.getItem('jd-inspector:prefs:v1');
    if (!raw) {
      const legacyAccent = window.localStorage.getItem('jd-inspector:accent:v1');
      return { ...DEFAULT_PREFS, accent: normalizeAccentHex(legacyAccent) };
    }
    const parsed = JSON.parse(raw) as Partial<AppearancePrefs>;
    const mode: ThemeMode = parsed.mode === 'light' ? 'light' : 'dark';
    const density: RowDensity =
      parsed.density === 'compact' || parsed.density === 'comfortable' ? parsed.density : 'default';
    const fontSize: FontSizeOption =
      parsed.fontSize === 12 || parsed.fontSize === 14 ? parsed.fontSize : 13;
    const fontFamily: FontFamilyOption =
      parsed.fontFamily === 'ibm' || parsed.fontFamily === 'mono' ? parsed.fontFamily : 'inter';
    return {
      mode,
      accent: normalizeAccentHex(parsed.accent),
      density,
      wrapCells: Boolean(parsed.wrapCells),
      fontSize,
      fontFamily,
      monoValues: Boolean(parsed.monoValues),
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function applyAppearancePrefs(prefs: AppearancePrefs): AppearancePrefs {
  const hex = normalizeAccentHex(prefs.accent);
  const [r, g, b] = hexToRgb(hex);
  const lum = relativeLuminance(r, g, b);
  const fg = lum > 0.44 ? '#09090B' : '#FFFFFF';
  const hover =
    prefs.mode === 'dark'
      ? lum < 0.5
        ? rgbToHex(r + (255 - r) * 0.14, g + (255 - g) * 0.14, b + (255 - b) * 0.14)
        : rgbToHex(r * 0.86, g * 0.86, b * 0.86)
      : rgbToHex(r * 0.85, g * 0.85, b * 0.85);

  const softAlpha = prefs.mode === 'dark' ? 0.15 : 0.1;
  const borderAlpha = prefs.mode === 'dark' ? 0.42 : 0.36;

  const accentText =
    prefs.mode === 'light' && lum > 0.52
      ? rgbToHex(r * 0.62, g * 0.62, b * 0.62)
      : hex;

  const rowHeight = prefs.density === 'compact' ? '30px' : prefs.density === 'comfortable' ? '46px' : '38px';
  const cellPadY = prefs.density === 'compact' ? '4px' : prefs.density === 'comfortable' ? '10px' : '7px';

  const root = document.documentElement;
  if (prefs.mode === 'light') {
    root.dataset.mode = 'light';
  } else {
    delete root.dataset.mode;
  }
  root.style.setProperty('--font-sans', FONT_FAMILY_STACKS[prefs.fontFamily]);
  root.style.setProperty('--accent', hex);
  root.style.setProperty('--accent-text', accentText);
  root.style.setProperty('--accent-hover', hover);
  root.style.setProperty('--accent-soft', `rgba(${r}, ${g}, ${b}, ${softAlpha})`);
  root.style.setProperty('--accent-border', `rgba(${r}, ${g}, ${b}, ${borderAlpha})`);
  root.style.setProperty('--accent-fg', fg);
  root.style.setProperty('--row-height', rowHeight);
  root.style.setProperty('--cell-pad-y', cellPadY);
  root.style.setProperty('--base-font-size', `${prefs.fontSize}px`);

  return { ...prefs, accent: hex };
}
