/**
 * @license BSD-3-Clause
 * Copyright (c) 2026, ッツ Reader Authors
 * All rights reserved.
 */

/**
 * Themes for the whole app: library, settings, statistics and the reader.
 * A theme is a ThemeDefinition (JSON, see themes.md) that may extend another
 * theme and override any colour token. Not part of upstream; replaces the
 * reader-only colour themes of theme-option.ts.
 */

import type { ThemeOption } from '$lib/data/theme-option';
import { fromHexAndAlpha, toHex } from '$lib/data/theme/color-utils';
import { parseSimpleColor } from '$lib/data/theme/contrast';
import type { ThemeColors, ThemeToken } from '$lib/data/theme/theme-tokens';
import { themeTokens } from '$lib/data/theme/theme-tokens';

export interface ThemeDefinition {
  /** Unique id, lowercase letters, digits and dashes */
  id: string;
  name: string;
  /** Theme (built-in or custom) to start from; 'light' and 'dark' are the plain bases */
  extends?: string;
  /** Whether this is a dark theme (native controls, scrollbars); inherited if omitted */
  dark?: boolean;
  colors?: Partial<ThemeColors>;
  /** Corner roundness, 1 = default, 0 = square */
  radius?: number;
  /** Blur behind the glass header and popovers, in px */
  blur?: number;
  /** Font for the app interface (not the book) */
  uiFont?: string;
  /** Extra CSS appended after the theme variables */
  customCss?: string;
}

export interface ResolvedTheme {
  id: string;
  name: string;
  dark: boolean;
  builtIn: boolean;
  colors: ThemeColors;
  radius: number;
  blur: number;
  uiFont: string;
  customCss: string;
}

export const themeFormatVersion = 1;

/**
 * Tokens that follow the colours every theme already sets, so a theme that changes only its
 * accent or text gets them too.
 */
const derivedTokens = {
  subtleText: 'color-mix(in srgb, var(--app-muted-fg) 88%, var(--background-color))',
  accentHover: 'color-mix(in srgb, var(--accent-color) 84%, var(--font-color))',
  spotTint: 'color-mix(in srgb, var(--accent-color) 12%, var(--background-color))',
  focusRing: 'var(--accent-color)',
  unknownWord: 'var(--accent-color)',
  toggleOn: 'var(--accent-color)',
  toggleOff: 'var(--app-muted-fg)',
  progressTrack: 'var(--border-color)',
  progressFill: 'var(--accent-color)',
  coverShadow: 'var(--shadow-color)',
  heatmapEmpty: 'var(--surface-color)',
  heatmapLow: 'color-mix(in srgb, var(--accent-color) 28%, var(--background-color))',
  heatmapHigh: 'var(--accent-color)'
} as const;

/**
 * Difficulty bands as one scale from the theme's spot colour (Beginner) to its ink (Expert),
 * so every theme gets a scale in its own colours; both ends are readable on the page.
 */
const inkScale = {
  difficulty1: 'var(--accent-color)',
  difficulty2: 'color-mix(in srgb, var(--accent-color) 75%, var(--font-color))',
  difficulty3: 'color-mix(in srgb, var(--accent-color) 50%, var(--font-color))',
  difficulty4: 'color-mix(in srgb, var(--accent-color) 25%, var(--font-color))',
  difficulty5: 'var(--font-color)'
} as const;

interface Paper {
  /** Page, header, controls and dialogs */
  paper: string;
  ink: string;
  muted: string;
  /** The one accent, its text and icon shade (the same unless given) and the text on it */
  spot: string;
  spotStrong?: string;
  onSpot: string;
}

/**
 * A theme's app colours in Study Book's structure (DESIGN.md): flat paper with one tonal step,
 * ruled lines and framed controls, from its own paper, ink and spot colour (hex).
 */
function studyBook(dark: boolean, { paper, ink, muted, spot, spotStrong = spot, onSpot }: Paper) {
  const top = parseSimpleColor(ink)!;
  const page = parseSimpleColor(paper)!;
  const inkOnPaper = (share: number) => {
    const mix = (a: number, b: number) => Math.round(a * share + b * (1 - share));

    return toHex({ r: mix(top.r, page.r), g: mix(top.g, page.g), b: mix(top.b, page.b), a: 1 });
  };
  const tone = inkOnPaper(0.05);
  const rule = inkOnPaper(0.17);

  return {
    background: paper,
    surface: tone,
    surfaceStrong: paper,
    text: ink,
    mutedText: muted,
    border: rule,
    accent: spot,
    accentStrong: spotStrong,
    accentText: onSpot,
    control: paper,
    controlBorder: muted,
    headerBackground: paper,
    headerText: ink,
    headerBorder: rule,
    headerIcon: muted,
    headerIconHover: tone,
    readerText: ink,
    readerBackground: paper,
    selectionText: ink,
    selectionBackground: fromHexAndAlpha(spot, dark ? 0.32 : 0.24),
    furiganaHintText: fromHexAndAlpha(ink, dark ? 0.3 : 0.35),
    furiganaHintShadow: fromHexAndAlpha(ink, dark ? 0.25 : 0.3),
    footerText: muted,
    panelBackground: dark ? tone : paper,
    panelText: ink
  } satisfies Partial<ThemeColors>;
}

const lightBase: ThemeColors = {
  ...derivedTokens,
  ...inkScale,
  ...studyBook(false, {
    paper: '#eef3f6',
    ink: '#152033',
    muted: '#525c6c',
    spot: '#0f766e',
    spotStrong: '#115e59',
    onSpot: '#f8fafc'
  }),
  success: '#15803d',
  warning: '#b45309',
  shadow: 'transparent',
  insetHighlight: 'transparent',
  danger: '#dc2626',
  overlay: 'rgba(0, 0, 0, 0.32)',
  scrollbar: 'rgba(100, 116, 139, 0.55)',
  headerIconBackground: 'transparent',
  headerIconBorder: 'transparent',
  highlightYellow: 'rgba(250, 204, 21, 0.4)',
  highlightGreen: 'rgba(74, 222, 128, 0.38)',
  highlightBlue: 'rgba(96, 165, 250, 0.38)',
  highlightPink: 'rgba(244, 114, 182, 0.38)',
  searchMatch: 'rgba(249, 115, 22, 0.5)',
  readingLine: 'rgba(56, 189, 248, 0.32)',
  // Friends' preset avatars: white text on each passes WCAG AA (themes.test.ts).
  avatarText: '#ffffff',
  avatar1: '#0f7a5c',
  avatar2: '#3b4a8c',
  avatar3: '#9b3b2c',
  avatar4: '#7a5a0f',
  avatar5: '#0d6b6e',
  avatar6: '#6b3a6b',
  avatar7: '#4b5661',
  avatar8: '#1f2321',
  // Reading ranks rise cool to warm to deep; each is text on the page (themes.test.ts)
  rank1: '#56616b',
  rank2: '#2c5d9a',
  rank3: '#1d7148',
  rank4: '#835d00',
  rank5: '#a84a10',
  rank6: '#a3213a',
  rank7: '#5b2d86'
};

const darkBase: ThemeColors = {
  ...derivedTokens,
  ...inkScale,
  ...studyBook(true, {
    paper: '#16191c',
    ink: '#e5e7eb',
    muted: '#a0a4a9',
    spot: '#2dd4bf',
    spotStrong: '#5eead4',
    onSpot: '#042f2e'
  }),
  success: '#4ade80',
  warning: '#fbbf24',
  shadow: 'transparent',
  insetHighlight: 'transparent',
  danger: '#f87171',
  overlay: 'rgba(0, 0, 0, 0.55)',
  scrollbar: 'rgba(148, 163, 184, 0.4)',
  headerIconBackground: 'transparent',
  headerIconBorder: 'transparent',
  highlightYellow: 'rgba(250, 204, 21, 0.3)',
  highlightGreen: 'rgba(74, 222, 128, 0.28)',
  highlightBlue: 'rgba(96, 165, 250, 0.3)',
  highlightPink: 'rgba(244, 114, 182, 0.3)',
  searchMatch: 'rgba(249, 115, 22, 0.45)',
  readingLine: 'rgba(56, 189, 248, 0.28)',
  avatarText: '#ffffff',
  avatar1: '#0f7a5c',
  avatar2: '#3b4a8c',
  avatar3: '#9b3b2c',
  avatar4: '#7a5a0f',
  avatar5: '#0d6b6e',
  avatar6: '#6b3a6b',
  avatar7: '#4b5661',
  avatar8: '#3c4240',
  rank1: '#a5afb9',
  rank2: '#86aee8',
  rank3: '#6ccb9b',
  rank4: '#e2b650',
  rank5: '#f2925f',
  rank6: '#f27a90',
  rank7: '#c7a1f2'
};

const defaults = { radius: 0.3, blur: 0, uiFont: '', customCss: '' };

/** The default themes (Settings → Themes, and the reset target). */
export const defaultLightThemeId = 'chimi-light';
export const defaultDarkThemeId = 'chimi-dark';

/**
 * Built-in themes. The first is the fallback for unknown ids. Ids from light-theme to
 * black-theme are upstream's reader themes.
 */
export const builtInThemes: ThemeDefinition[] = [
  // Study Book: white paper, ink and one green spot colour; no shadows (shadow tokens transparent).
  {
    id: 'chimi-light',
    name: 'Chimi Light',
    extends: 'light',
    radius: 0.3,
    blur: 0,
    colors: {
      background: '#ffffff',
      surface: '#f3f5f4',
      surfaceStrong: '#ffffff',
      text: '#1b1b1b',
      mutedText: '#5a5f5d',
      subtleText: '#6a6f6d',
      border: '#d5d9d7',
      shadow: 'transparent',
      insetHighlight: 'transparent',
      accent: '#0f7a5c',
      accentStrong: '#0f7a5c',
      accentHover: '#0b6249',
      accentText: '#ffffff',
      spotTint: '#e6f2ee',
      focusRing: '#0f7a5c',
      control: '#ffffff',
      controlBorder: '#5a5f5d',
      danger: '#b42318',
      success: '#0f7a5c',
      warning: '#8a5300',
      overlay: 'rgba(27, 27, 27, 0.4)',
      scrollbar: 'rgba(90, 95, 93, 0.5)',
      toggleOn: '#0f7a5c',
      toggleOff: '#5a5f5d',
      progressTrack: '#d5d9d7',
      progressFill: '#0f7a5c',
      coverShadow: 'transparent',
      heatmapEmpty: '#f3f5f4',
      heatmapLow: '#b5dccd',
      heatmapHigh: '#0f7a5c',
      headerBackground: '#ffffff',
      headerText: '#1b1b1b',
      headerBorder: '#d5d9d7',
      headerIcon: '#5a5f5d',
      headerIconBackground: 'transparent',
      headerIconBorder: 'transparent',
      headerIconHover: '#f3f5f4',
      readerText: '#1b1b1b',
      readerBackground: '#ffffff',
      selectionText: '#1b1b1b',
      selectionBackground: 'rgba(15, 122, 92, 0.24)',
      furiganaHintText: 'rgba(27, 27, 27, 0.35)',
      furiganaHintShadow: 'rgba(27, 27, 27, 0.3)',
      footerText: '#5a5f5d',
      panelBackground: '#ffffff',
      panelText: '#1b1b1b'
    }
  },
  {
    id: 'chimi-dark',
    name: 'Chimi Dark',
    extends: 'dark',
    radius: 0.3,
    blur: 0,
    colors: {
      background: '#121413',
      surface: '#1b1e1d',
      surfaceStrong: '#121413',
      text: '#e9ebea',
      mutedText: '#a3a9a6',
      subtleText: '#8e9491',
      border: '#2e3331',
      shadow: 'transparent',
      insetHighlight: 'transparent',
      accent: '#4fbf95',
      accentStrong: '#4fbf95',
      accentHover: '#6fd0ab',
      accentText: '#0b1a15',
      spotTint: '#16302a',
      focusRing: '#4fbf95',
      control: '#121413',
      controlBorder: '#a3a9a6',
      danger: '#f28b82',
      success: '#4fbf95',
      warning: '#e5a93c',
      overlay: 'rgba(0, 0, 0, 0.6)',
      scrollbar: 'rgba(163, 169, 166, 0.4)',
      toggleOn: '#4fbf95',
      toggleOff: '#a3a9a6',
      progressTrack: '#2e3331',
      progressFill: '#4fbf95',
      coverShadow: 'transparent',
      heatmapEmpty: '#1b1e1d',
      heatmapLow: '#2a5a49',
      heatmapHigh: '#4fbf95',
      headerBackground: '#121413',
      headerText: '#e9ebea',
      headerBorder: '#2e3331',
      headerIcon: '#a3a9a6',
      headerIconBackground: 'transparent',
      headerIconBorder: 'transparent',
      headerIconHover: '#1b1e1d',
      readerText: 'rgba(233, 235, 234, 0.9)',
      readerBackground: '#121413',
      selectionText: '#e9ebea',
      selectionBackground: 'rgba(79, 191, 149, 0.32)',
      furiganaHintText: 'rgba(233, 235, 234, 0.3)',
      furiganaHintShadow: 'rgba(233, 235, 234, 0.25)',
      footerText: '#a3a9a6',
      panelBackground: '#1b1e1d',
      panelText: '#e9ebea'
    }
  },
  {
    id: 'washi-theme',
    name: 'Washi',
    extends: 'light',
    colors: {
      ...studyBook(false, {
        paper: '#f5f0e6',
        ink: '#1f1b16',
        muted: '#5f574b',
        spot: '#b23a24',
        spotStrong: '#9a2f1c',
        onSpot: '#fffaf2'
      }),
      danger: '#a3192b',
      success: '#2f7a3e',
      warning: '#9a5b06',
      readerText: '#2a241d',
      readerBackground: '#f7f2e8'
    }
  },
  {
    id: 'washi-dark-theme',
    name: 'Sumi',
    extends: 'dark',
    colors: {
      ...studyBook(true, {
        paper: '#1a1714',
        ink: '#ece5d8',
        muted: '#a89f90',
        spot: '#e8735a',
        spotStrong: '#f08b73',
        onSpot: '#1a1714'
      }),
      danger: '#ff8f85',
      success: '#8cc68c',
      warning: '#e3a949',
      readerText: 'rgba(236, 229, 216, 0.88)',
      readerBackground: '#1c1915'
    }
  },
  // The base's own page; the book stays on white.
  {
    id: 'light-theme',
    name: 'Light',
    extends: 'light',
    colors: { readerText: 'rgba(0, 0, 0, 0.87)', readerBackground: '#ffffff' }
  },
  {
    id: 'ecru-theme',
    name: 'Ecru',
    extends: 'light',
    colors: {
      ...studyBook(false, {
        paper: '#f2f0e4',
        ink: '#26221a',
        muted: '#5d5747',
        spot: '#8a6a2f',
        spotStrong: '#6f5321',
        onSpot: '#ffffff'
      }),
      readerText: 'rgba(0, 0, 0, 0.87)',
      readerBackground: '#f7f6eb'
    }
  },
  {
    id: 'water-theme',
    name: 'Water',
    extends: 'light',
    colors: {
      ...studyBook(false, {
        paper: '#e4eef5',
        ink: '#152033',
        muted: '#4d5a6b',
        spot: '#0369a1',
        spotStrong: '#075985',
        onSpot: '#f8fafc'
      }),
      readerText: 'rgba(0, 0, 0, 0.87)',
      readerBackground: '#dfecf4'
    }
  },
  {
    id: 'gray-theme',
    name: 'Gray',
    extends: 'dark',
    colors: { readerText: 'rgba(255, 255, 255, 0.87)', readerBackground: '#23272a' }
  },
  {
    id: 'dark-theme',
    name: 'Dark',
    extends: 'dark',
    colors: {
      ...studyBook(true, {
        paper: '#0f0f10',
        ink: '#e5e7eb',
        muted: '#9c9fa4',
        spot: '#2dd4bf',
        spotStrong: '#5eead4',
        onSpot: '#042f2e'
      }),
      readerText: 'rgba(255, 255, 255, 0.6)',
      readerBackground: '#121212',
      furiganaHintText: 'rgba(255, 255, 255, 0.23)'
    }
  },
  {
    id: 'black-theme',
    name: 'Black',
    extends: 'dark',
    colors: {
      ...studyBook(true, {
        paper: '#000000',
        ink: '#e5e7eb',
        muted: '#9c9fa4',
        spot: '#2dd4bf',
        spotStrong: '#5eead4',
        onSpot: '#042f2e'
      }),
      readerText: 'rgba(255, 255, 255, 0.87)'
    }
  },
  {
    id: 'sepia-theme',
    name: 'Sepia',
    extends: 'light',
    colors: {
      ...studyBook(false, {
        paper: '#efe6d2',
        ink: '#3e2f22',
        muted: '#665442',
        spot: '#8b5e34',
        spotStrong: '#6d4826',
        onSpot: '#ffffff'
      }),
      readerText: '#5b4636',
      readerBackground: '#f4ecd8'
    }
  },
  {
    id: 'sakura-theme',
    name: 'Sakura',
    extends: 'light',
    colors: {
      ...studyBook(false, {
        paper: '#fdeef2',
        ink: '#3f2a33',
        muted: '#6f5862',
        spot: '#cf2470',
        spotStrong: '#be185d',
        onSpot: '#ffffff'
      }),
      readerBackground: '#fff5f7'
    }
  },
  {
    id: 'nord-theme',
    name: 'Nord',
    extends: 'dark',
    colors: {
      ...studyBook(true, {
        paper: '#2e3440',
        ink: '#eceff4',
        muted: '#b9c0cc',
        spot: '#88c0d0',
        spotStrong: '#8fbcbb',
        onSpot: '#2e3440'
      }),
      readerText: '#d8dee9'
    }
  },
  {
    id: 'solarized-dark-theme',
    name: 'Solarized Dark',
    extends: 'dark',
    colors: {
      ...studyBook(true, {
        paper: '#002b36',
        ink: '#eee8d5',
        muted: '#a9b5b5',
        spot: '#b58900',
        spotStrong: '#cb9b11',
        onSpot: '#002b36'
      }),
      readerText: '#93a1a1'
    }
  }
];

export const builtInThemeIds = new Set(builtInThemes.map((theme) => theme.id));

const reservedIds = new Set(['light', 'dark', ...builtInThemeIds]);

/**
 * Full colours of a theme: walks the `extends` chain down to the light or dark
 * base and applies each level's overrides. Unknown ids fall back to the first
 * built-in theme, and a cycle (possible in imported themes) stops at a base.
 */
export function resolveTheme(
  id: string,
  customThemes: Record<string, ThemeDefinition>,
  seen = new Set<string>()
): ResolvedTheme {
  if (id === 'light' || id === 'dark' || seen.has(id)) {
    const dark = id === 'dark';
    return {
      id,
      name: dark ? 'Dark base' : 'Light base',
      dark,
      builtIn: true,
      colors: { ...(dark ? darkBase : lightBase) },
      ...defaults
    };
  }

  const definition =
    builtInThemes.find((theme) => theme.id === id) || customThemes[id] || builtInThemes[0];
  const parentId = definition.extends || (definition.dark ? 'dark' : 'light');
  const parent = resolveTheme(parentId, customThemes, new Set([...seen, definition.id]));
  const colors = { ...parent.colors };

  Object.entries(definition.colors || {}).forEach(([token, value]) => {
    if (token in colors && typeof value === 'string' && value.trim()) {
      colors[token as ThemeToken] = value.trim();
    }
  });

  return {
    id: definition.id,
    name: definition.name || definition.id,
    dark: definition.dark ?? parent.dark,
    builtIn: builtInThemeIds.has(definition.id),
    colors,
    radius: definition.radius ?? parent.radius,
    blur: definition.blur ?? parent.blur,
    uiFont: definition.uiFont ?? parent.uiFont,
    customCss: [parent.customCss, definition.customCss || ''].filter(Boolean).join('\n')
  };
}

export function allThemeDefinitions(customThemes: Record<string, ThemeDefinition>) {
  return [...builtInThemes, ...Object.values(customThemes)];
}

export function slugifyThemeId(name: string) {
  return (
    name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'custom'
  );
}

export function uniqueThemeId(base: string, customThemes: Record<string, ThemeDefinition>) {
  let id = slugifyThemeId(base);

  if (!id.endsWith('-theme')) {
    id = `${id}-theme`;
  }

  let candidate = id;
  let index = 2;

  while (reservedIds.has(candidate) || customThemes[candidate]) {
    candidate = id.replace(/-theme$/, `-${index}-theme`);
    index += 1;
  }

  return candidate;
}

export function isValidColor(value: string) {
  return typeof CSS !== 'undefined' && CSS.supports('color', value);
}

/**
 * Checks an imported theme and returns it cleaned up, or throws with a message
 * that says what is wrong.
 */
export function parseThemeDefinition(input: unknown): ThemeDefinition {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('A theme must be a JSON object');
  }

  const raw = input as Record<string, unknown>;
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : '';

  if (!name) {
    throw new Error('The theme needs a "name"');
  }

  const theme: ThemeDefinition = {
    id: typeof raw.id === 'string' ? slugifyThemeId(raw.id) : slugifyThemeId(name),
    name
  };

  if (raw.extends !== undefined) {
    if (typeof raw.extends !== 'string') {
      throw new Error('"extends" must be a theme id');
    }
    theme.extends = raw.extends;
  }

  if (raw.dark !== undefined) {
    theme.dark = !!raw.dark;
  }

  if (raw.colors !== undefined) {
    if (!raw.colors || typeof raw.colors !== 'object') {
      throw new Error('"colors" must be an object');
    }

    const known = new Set(themeTokens.map((token) => token.token));
    const colors: Partial<ThemeColors> = {};

    Object.entries(raw.colors as Record<string, unknown>).forEach(([token, value]) => {
      if (!known.has(token as ThemeToken)) {
        throw new Error(`Unknown colour "${token}"`);
      }
      if (typeof value !== 'string' || !isValidColor(value)) {
        throw new Error(`"${token}" is not a valid CSS colour: ${String(value)}`);
      }
      colors[token as ThemeToken] = value;
    });

    theme.colors = colors;
  }

  const numberOption = (key: 'radius' | 'blur', min: number, max: number) => {
    if (raw[key] === undefined) {
      return;
    }
    const value = Number(raw[key]);
    if (!Number.isFinite(value) || value < min || value > max) {
      throw new Error(`"${key}" must be a number from ${min} to ${max}`);
    }
    theme[key] = value;
  };

  numberOption('radius', 0, 3);
  numberOption('blur', 0, 64);

  if (typeof raw.uiFont === 'string') {
    theme.uiFont = raw.uiFont;
  }

  if (typeof raw.customCss === 'string') {
    theme.customCss = raw.customCss;
  }

  return theme;
}

/** Upstream custom themes only had reader colours, as rgba strings. */
export function migrateLegacyTheme(
  name: string,
  legacy: Record<string, string>
): ThemeDefinition | undefined {
  if (!legacy?.backgroundColor) {
    return undefined;
  }

  const [r, g, b] = (legacy.backgroundColor.match(/[\d.]+/g) || ['255', '255', '255']).map(Number);
  const dark = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 < 0.5;
  const mapping: Record<string, ThemeToken> = {
    fontColor: 'readerText',
    backgroundColor: 'readerBackground',
    selectionFontColor: 'selectionText',
    selectionBackgroundColor: 'selectionBackground',
    hintFuriganaFontColor: 'furiganaHintText',
    hintFuriganaShadowColor: 'furiganaHintShadow',
    tooltipTextFontColor: 'footerText'
  };
  const colors: Partial<ThemeColors> = {};

  Object.entries(mapping).forEach(([legacyKey, token]) => {
    if (legacy[legacyKey]) {
      colors[token] = legacy[legacyKey];
    }
  });

  return { id: name, name, extends: dark ? 'dark' : 'light', colors };
}

/** Definition to export: only what differs from the theme it extends. */
export function exportableTheme(definition: ThemeDefinition) {
  return JSON.stringify({ $format: themeFormatVersion, ...definition }, null, 2);
}

/** Colours in the shape the reader components take. */
export function toReaderThemeOption(theme: ResolvedTheme): ThemeOption {
  const { colors } = theme;

  return {
    fontColor: colors.readerText,
    backgroundColor: colors.readerBackground,
    selectionFontColor: colors.selectionText,
    selectionBackgroundColor: colors.selectionBackground,
    hintFuriganaFontColor: colors.furiganaHintText,
    hintFuriganaShadowColor: colors.furiganaHintShadow,
    tooltipTextFontColor: colors.footerText
  };
}
