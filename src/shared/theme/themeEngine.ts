import {
   THEME_MODES,
  type ResolvedTheme,
  type ThemeMode,
} from "./palette";

const DARK_MEDIA_QUERY = "(prefers-color-scheme: dark)";

export function parseThemeMode(value: unknown): ThemeMode {
  return typeof value === "string" && (THEME_MODES as readonly string[]).includes(value)
    ? (value as ThemeMode)
    : "system";
}

export function getSystemPrefersDark(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return true;
  }
  try {
    return window.matchMedia(DARK_MEDIA_QUERY).matches;
  } catch {
    return true;
  }
}

export function resolveTheme(
  mode: ThemeMode,
  systemPrefersDark: boolean = getSystemPrefersDark()
): ResolvedTheme {
  if (mode === "light" || mode === "dark") {
    return mode;
  }
  return systemPrefersDark ? "dark" : "light";
}

export function applyDocumentTheme(resolved: ResolvedTheme): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (!root) return;
  root.dataset.theme = resolved;
  root.classList.toggle("dark", resolved === "dark");
  if (root.style) {
    root.style.colorScheme = resolved;
  }
}

export function subscribeSystemPrefersDark(onChange: () => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  let mql: MediaQueryList | null = null;
  try {
    mql = window.matchMedia(DARK_MEDIA_QUERY);
  } catch {
    return () => {};
  }
  if (!mql) return () => {};

  if (typeof mql.addEventListener === "function") {
    mql.addEventListener("change", onChange);
    return () => mql?.removeEventListener("change", onChange);
  }
  if (typeof mql.addListener === "function") {
    mql.addListener(onChange);
    return () => mql?.removeListener(onChange);
  }
  return () => {};
}
