export const THEME_MODES = ["system", "light", "dark"] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

export const RESOLVED_THEMES = ["dark", "light"] as const;
export type ResolvedTheme = (typeof RESOLVED_THEMES)[number];

export interface XtermPalette {
  background: string;
  foreground: string;
  cursor: string;
  cursorAccent: string;
  selectionBackground: string;
  black: string;
  red: string;
  green: string;
  yellow: string;
  blue: string;
  magenta: string;
  cyan: string;
  white: string;
  brightBlack: string;
  brightRed: string;
  brightGreen: string;
  brightYellow: string;
  brightBlue: string;
  brightMagenta: string;
  brightCyan: string;
  brightWhite: string;
}

export interface XtermSearchDecorationPalette {
  matchBackground: string;
  matchBorder: string;
  matchOverviewRuler: string;
  activeMatchBackground: string;
  activeMatchBorder: string;
  activeMatchColorOverviewRuler: string;
}

export const XTERM_FIND_DECORATIONS: Record<
  ResolvedTheme,
  XtermSearchDecorationPalette
> = {
  dark: {
    matchBackground: "#1e3a5f",
    matchBorder: "#38bdf8",
    matchOverviewRuler: "#38bdf8",
    activeMatchBackground: "#b45309",
    activeMatchBorder: "#f59e0b",
    activeMatchColorOverviewRuler: "#f59e0b",
  },
  light: {
    matchBackground: "#bae6fd",
    matchBorder: "#0284c7",
    matchOverviewRuler: "#0284c7",
    activeMatchBackground: "#fde68a",
    activeMatchBorder: "#d97706",
    activeMatchColorOverviewRuler: "#d97706",
  },
};

export const XTERM_PALETTES: Record<ResolvedTheme, XtermPalette> = {
  dark: {
    background: "#090d16",
    foreground: "#e2e8f0",
    cursor: "#38bdf8",
    cursorAccent: "#090d16",
    selectionBackground: "rgba(56, 189, 248, 0.38)",
    black: "#1e293b",
    red: "#f43f5e",
    green: "#10b981",
    yellow: "#f59e0b",
    blue: "#3b82f6",
    magenta: "#a855f7",
    cyan: "#06b6d4",
    white: "#f1f5f9",
    brightBlack: "#64748b",
    brightRed: "#fb7185",
    brightGreen: "#34d399",
    brightYellow: "#fbbf24",
    brightBlue: "#60a5fa",
    brightMagenta: "#c084fc",
    brightCyan: "#22d3ee",
    brightWhite: "#ffffff",
  },
  light: {
    background: "#f8fafc",
    foreground: "#0f172a",
    cursor: "#0284c7",
    cursorAccent: "#f8fafc",
    selectionBackground: "rgba(2, 132, 199, 0.24)",
    black: "#0f172a",
    red: "#be123c",
    green: "#047857",
    yellow: "#b45309",
    blue: "#1d4ed8",
    magenta: "#7e22ce",
    cyan: "#0e7490",
    white: "#cbd5e1",
    brightBlack: "#475569",
    brightRed: "#e11d48",
    brightGreen: "#059669",
    brightYellow: "#d97706",
    brightBlue: "#2563eb",
    brightMagenta: "#9333ea",
    brightCyan: "#0891b2",
    brightWhite: "#f1f5f9",
  },
};

export interface EditorSyntaxPalette {
  isDark: boolean;
  background: string;
  foreground: string;
  caret: string;
  selectionBg: string;
  activeLineBg: string;
  gutterFg: string;
  gutterActiveFg: string;
  gutterBorder: string;
  foldBg: string;
  foldBorder: string;
  foldFg: string;
  searchMatchBg: string;
  searchMatchBorder: string;
  searchActiveBg: string;
  searchActiveBorder: string;
  selectionMatchBg: string;
  selectionMatchBorder: string;
  bracketMatchBg: string;
  bracketMatchBorder: string;
  syntax: {
    keyword: string;
    name: string;
    func: string;
    property: string;
    constant: string;
    type: string;
    number: string;
    operator: string;
    comment: string;
    heading: string;
    string: string;
    invalid: string;
  };
}

export const EDITOR_PALETTES: Record<ResolvedTheme, EditorSyntaxPalette> = {
  dark: {
    isDark: true,
    background: "var(--ct-bg-editor)",
    foreground: "#d4dae3",
    caret: "#e2e8f0",
    selectionBg: "rgba(56, 189, 248, 0.38)",
    activeLineBg: "rgba(148, 163, 184, 0.06)",
    gutterFg: "#4e5866",
    gutterActiveFg: "#aeb7c4",
    gutterBorder: "var(--ct-border-subtle)",
    foldBg: "var(--ct-bg-subtle)",
    foldBorder: "var(--ct-border-default)",
    foldFg: "#94a3b8",
    searchMatchBg: "rgba(234, 179, 8, 0.28)",
    searchMatchBorder: "rgba(234, 179, 8, 0.60)",
    searchActiveBg: "rgba(245, 158, 11, 0.60)",
    searchActiveBorder: "#f59e0b",
    selectionMatchBg: "rgba(148, 163, 184, 0.25)",
    selectionMatchBorder: "rgba(148, 163, 184, 0.45)",
    bracketMatchBg: "rgba(148, 163, 184, 0.20)",
    bracketMatchBorder: "rgba(148, 163, 184, 0.45)",
    syntax: {
      keyword: "#cf8e6d",
      name: "#d4dae3",
      func: "#8fb4dc",
      property: "#9eb8d6",
      constant: "#b59cd6",
      type: "#d4b483",
      number: "#7eb8a8",
      operator: "#9fb3c8",
      comment: "#64748b",
      heading: "#f1f5f9",
      string: "#8ec07c",
      invalid: "#f43f5e",
    },
  },
  light: {
    isDark: false,
    background: "var(--ct-bg-editor)",
    foreground: "#0f172a",
    caret: "#0284c7",
    selectionBg: "rgba(2, 132, 199, 0.22)",
    activeLineBg: "rgba(15, 23, 42, 0.04)",
    gutterFg: "#94a3b8",
    gutterActiveFg: "#334155",
    gutterBorder: "var(--ct-border-subtle)",
    foldBg: "var(--ct-bg-subtle)",
    foldBorder: "var(--ct-border-default)",
    foldFg: "#475569",
    searchMatchBg: "rgba(234, 179, 8, 0.28)",
    searchMatchBorder: "rgba(202, 138, 4, 0.65)",
    searchActiveBg: "rgba(245, 158, 11, 0.45)",
    searchActiveBorder: "#d97706",
    selectionMatchBg: "rgba(2, 132, 199, 0.16)",
    selectionMatchBorder: "rgba(2, 132, 199, 0.40)",
    bracketMatchBg: "rgba(2, 132, 199, 0.15)",
    bracketMatchBorder: "rgba(2, 132, 199, 0.45)",
    syntax: {
      keyword: "#9a3412",
      name: "#0f172a",
      func: "#1d4ed8",
      property: "#0369a1",
      constant: "#7e22ce",
      type: "#b45309",
      number: "#0f766e",
      operator: "#334155",
      comment: "#64748b",
      heading: "#0f172a",
      string: "#15803d",
      invalid: "#e11d48",
    },
  },
};
