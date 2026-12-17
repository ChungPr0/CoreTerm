import React, {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from "react";
import type { ResolvedTheme, ThemeMode } from "./palette";
import {
  applyDocumentTheme,
  getSystemPrefersDark,
  resolveTheme,
  subscribeSystemPrefersDark,
} from "./themeEngine";

export interface ThemeContextValue {
  mode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  isDark: boolean;
}

const ThemeContext = createContext<ThemeContextValue>({
  mode: "system",
  resolvedTheme: "dark",
  isDark: true,
});

export interface ThemeProviderProps {
  mode?: ThemeMode;
  onResolvedThemeChange?: (resolved: ResolvedTheme) => void;
  children: React.ReactNode;
}

export const ThemeProvider: React.FC<ThemeProviderProps> = ({
  mode = "system",
  onResolvedThemeChange,
  children,
}) => {
  const systemPrefersDark = useSyncExternalStore(
    subscribeSystemPrefersDark,
    getSystemPrefersDark,
    () => true
  );

  const resolvedTheme = resolveTheme(mode, systemPrefersDark);
  const onChangeRef = useRef(onResolvedThemeChange);
  onChangeRef.current = onResolvedThemeChange;

  useLayoutEffect(() => {
    applyDocumentTheme(resolvedTheme);
    onChangeRef.current?.(resolvedTheme);
  }, [resolvedTheme, systemPrefersDark]);

  const value = useMemo<ThemeContextValue>(
    () => ({
      mode,
      resolvedTheme,
      isDark: resolvedTheme === "dark",
    }),
    [mode, resolvedTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
};

export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}
