import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  EDITOR_PALETTES,
  XTERM_PALETTES,
  applyDocumentTheme,
  parseThemeMode,
  resolveTheme,
  subscribeSystemPrefersDark,
} from "../index";

describe("Theme Engine & Design Palettes", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("parses valid theme modes and falls back to 'system'", () => {
    expect(parseThemeMode("light")).toBe("light");
    expect(parseThemeMode("dark")).toBe("dark");
    expect(parseThemeMode("system")).toBe("system");
    expect(parseThemeMode("unknown")).toBe("system");
    expect(parseThemeMode(null)).toBe("system");
    expect(parseThemeMode(123)).toBe("system");
  });

  it("resolves light, dark, and system theme modes accurately", () => {
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("light", false)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
    expect(resolveTheme("dark", true)).toBe("dark");
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
  });

  it("applies data-theme, dark class, and colorScheme on documentElement", () => {
    const classSet = new Set<string>(["dark"]);
    const rootStub = {
      dataset: {} as Record<string, string>,
      style: { colorScheme: "" },
      classList: {
        toggle: (cls: string, force?: boolean) => {
          if (force) classSet.add(cls);
          else classSet.delete(cls);
        },
      },
    };
    vi.stubGlobal("document", { documentElement: rootStub });

    applyDocumentTheme("light");
    expect(rootStub.dataset.theme).toBe("light");
    expect(rootStub.style.colorScheme).toBe("light");
    expect(classSet.has("dark")).toBe(false);

    applyDocumentTheme("dark");
    expect(rootStub.dataset.theme).toBe("dark");
    expect(rootStub.style.colorScheme).toBe("dark");
    expect(classSet.has("dark")).toBe(true);
  });

  it("subscribes and unsubscribes to prefers-color-scheme media query changes", () => {
    const state: { listener: (() => void) | null } = { listener: null };
    const mqlStub = {
      matches: false,
      addEventListener: vi.fn((_ev: string, cb: () => void) => {
        state.listener = cb;
      }),
      removeEventListener: vi.fn((_ev: string, cb: () => void) => {
        if (state.listener === cb) state.listener = null;
      }),
    };
    vi.stubGlobal("window", {
      matchMedia: vi.fn(() => mqlStub),
    });

    const onChange = vi.fn();
    const unsubscribe = subscribeSystemPrefersDark(onChange);
    expect(mqlStub.addEventListener).toHaveBeenCalledOnce();

    state.listener?.();
    expect(onChange).toHaveBeenCalledOnce();

    unsubscribe();
    expect(mqlStub.removeEventListener).toHaveBeenCalledOnce();
  });

  it("defines complete dark and light palettes for xterm and CodeMirror", () => {
    expect(XTERM_PALETTES.dark.background).toBe("#090d16");
    expect(XTERM_PALETTES.light.background).toBe("#f8fafc");
    expect(Object.keys(XTERM_PALETTES.dark).sort()).toEqual(
      Object.keys(XTERM_PALETTES.light).sort()
    );

    expect(EDITOR_PALETTES.dark.isDark).toBe(true);
    expect(EDITOR_PALETTES.light.isDark).toBe(false);
    expect(Object.keys(EDITOR_PALETTES.dark.syntax).sort()).toEqual(
      Object.keys(EDITOR_PALETTES.light.syntax).sort()
    );
  });

  it("boot-theme.js resolves saved themeMode, system matchMedia, and malformed JSON safely", () => {
    const scriptPath = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../../../public/boot-theme.js"
    );
    const scriptSource = fs.readFileSync(scriptPath, "utf8");

    const runBoot = (storedRaw: string | null, prefersDark: boolean) => {
      const classes = new Set<string>();
      const attrs: Record<string, string> = {};
      const root = {
        style: { colorScheme: "" },
        setAttribute: (k: string, v: string) => {
          attrs[k] = v;
        },
        classList: {
          add: (c: string) => classes.add(c),
          remove: (c: string) => classes.delete(c),
        },
      };
      const win = {
        localStorage: { getItem: () => storedRaw },
        matchMedia: () => ({ matches: prefersDark }),
      };
      const doc = { documentElement: root };
      new Function("window", "document", scriptSource)(win, doc);
      return {
        theme: attrs["data-theme"],
        hasDarkClass: classes.has("dark"),
        colorScheme: root.style.colorScheme,
      };
    };

    expect(runBoot(JSON.stringify({ themeMode: "light" }), true)).toEqual({
      theme: "light",
      hasDarkClass: false,
      colorScheme: "light",
    });
    expect(runBoot(JSON.stringify({ themeMode: "dark" }), false)).toEqual({
      theme: "dark",
      hasDarkClass: true,
      colorScheme: "dark",
    });
    expect(runBoot(JSON.stringify({ themeMode: "system" }), false)).toEqual({
      theme: "light",
      hasDarkClass: false,
      colorScheme: "light",
    });
    expect(runBoot("{bad-json", false)).toEqual({
      theme: "light",
      hasDarkClass: false,
      colorScheme: "light",
    });
    expect(runBoot(null, true)).toEqual({
      theme: "dark",
      hasDarkClass: true,
      colorScheme: "dark",
    });
  });
});
