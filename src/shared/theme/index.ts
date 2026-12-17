export {
  EDITOR_PALETTES,
  RESOLVED_THEMES,
  THEME_MODES,
  XTERM_FIND_DECORATIONS,
  XTERM_PALETTES,
  type EditorSyntaxPalette,
  type ResolvedTheme,
  type ThemeMode,
  type XtermPalette,
  type XtermSearchDecorationPalette,
} from "./palette";
export {
  applyDocumentTheme,
  getSystemPrefersDark,
  parseThemeMode,
  resolveTheme,
  subscribeSystemPrefersDark,
} from "./themeEngine";
export {
  ThemeProvider,
  useTheme,
  type ThemeContextValue,
  type ThemeProviderProps,
} from "./ThemeProvider";
