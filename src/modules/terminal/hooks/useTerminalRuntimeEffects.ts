import React, { useEffect } from "react";
import type { Terminal } from "@xterm/xterm";
import { TERM_RESIZE_DEBOUNCE_MS } from "@/shared/defaults";
import { XTERM_PALETTES, useTheme } from "@/shared/theme";
import { useSettingsStore } from "@/modules/settings";
import { windowApi } from "@/modules/workspace";
import { loadWebgl } from "../utils/terminalHelpers";
import { createTerminalUrlLinkProvider } from "../utils/terminalInteraction";

interface UseTerminalRuntimeEffectsOpts {
  tabId: string;
  hostId: string;
  isActive: boolean;
  focusToken: number;
  suppressAutoFocus: boolean;
  containerRef: React.MutableRefObject<HTMLDivElement | null>;
  terminalRef: React.MutableRefObject<Terminal | null>;
  readyRef: React.MutableRefObject<boolean>;
  isActiveRef: React.MutableRefObject<boolean>;
  suppressAutoFocusRef: React.MutableRefObject<boolean>;
  webglAddonRef: React.MutableRefObject<{ dispose: () => void } | null>;
  zoomFontSize: number;
  fitNow: (sync?: boolean) => void;
  setHoveredUrl: React.Dispatch<React.SetStateAction<string | null>>;
}

export function useTerminalRuntimeEffects({
  tabId,
  hostId,
  isActive,
  focusToken,
  suppressAutoFocus,
  containerRef,
  terminalRef,
  readyRef,
  isActiveRef,
  suppressAutoFocusRef,
  webglAddonRef,
  zoomFontSize,
  fitNow,
  setHoveredUrl,
}: UseTerminalRuntimeEffectsOpts): void {
  const { resolvedTheme } = useTheme();
  const terminalFontFamily = useSettingsStore((s) => s.settings.terminalFontFamily);
  const terminalLineHeight = useSettingsStore((s) => s.settings.terminalLineHeight);
  const terminalCursorStyle = useSettingsStore((s) => s.settings.terminalCursorStyle);
  const terminalCursorBlink = useSettingsStore((s) => s.settings.terminalCursorBlink);
  const terminalScrollback = useSettingsStore((s) => s.settings.terminalScrollback);
  const terminalDetectUrls = useSettingsStore((s) => s.settings.terminalDetectUrls);
  const terminalWebglRenderer = useSettingsStore((s) => s.settings.terminalWebglRenderer);
  const defaultImeMode = useSettingsStore((s) => s.settings.defaultImeMode);

  useEffect(() => {
    const term = terminalRef.current;
    if (!term) return;
    term.options.fontSize = zoomFontSize;
    term.options.fontFamily = terminalFontFamily;
    term.options.lineHeight = terminalLineHeight;
    term.options.cursorStyle = terminalCursorStyle;
    term.options.cursorBlink = terminalCursorBlink;
    term.options.scrollback = terminalScrollback;
    term.options.theme = XTERM_PALETTES[resolvedTheme];
    fitNow(true);
  }, [
    zoomFontSize,
    terminalFontFamily,
    terminalLineHeight,
    terminalCursorStyle,
    terminalCursorBlink,
    terminalScrollback,
    resolvedTheme,
    fitNow,
    terminalRef,
  ]);

  useEffect(() => {
    const term = terminalRef.current;
    if (!term || !terminalDetectUrls) {
      setHoveredUrl(null);
      return;
    }
    let disposed = false;
    let currentHoveredUrl: string | null = null;
    const registerProvider = () =>
      term.registerLinkProvider(
        createTerminalUrlLinkProvider(term, {
          onOpenUrl: (url) => {
            windowApi.windowOpenUrl(url).catch(() => {});
          },
          onHoverChange: (url) => {
            if (disposed) return;
            currentHoveredUrl = url;
            setHoveredUrl(url);
          },
        })
      );
    let disposable = registerProvider();
    // xterm's Linkifier caches the hovered link/underline across buffer edits; re-register when a hovered line's buffer updates.
    const writeDisposable = term.onWriteParsed(() => {
      if (disposed || !currentHoveredUrl) return;
      currentHoveredUrl = null;
      setHoveredUrl(null);
      disposable.dispose();
      disposable = registerProvider();
    });
    return () => {
      disposed = true;
      currentHoveredUrl = null;
      setHoveredUrl(null);
      writeDisposable.dispose();
      disposable.dispose();
    };
  }, [terminalDetectUrls, tabId, hostId, setHoveredUrl, terminalRef]);

  useEffect(() => {
    const term = terminalRef.current;
    if (!term || !readyRef.current) return;
    let cancelled = false;
    if (terminalWebglRenderer && !webglAddonRef.current) {
      void loadWebgl(
        term,
        () => cancelled || terminalRef.current !== term,
        () => {
          webglAddonRef.current = null;
          if (!cancelled && terminalRef.current === term) fitNow(true);
        }
      ).then((addon) => {
        if (!addon) return;
        if (
          cancelled ||
          terminalRef.current !== term ||
          !useSettingsStore.getState().settings.terminalWebglRenderer
        ) {
          addon.dispose();
          return;
        }
        webglAddonRef.current = addon;
        fitNow(true);
      });
    } else if (!terminalWebglRenderer && webglAddonRef.current) {
      try {
        webglAddonRef.current.dispose();
      } catch {}
      webglAddonRef.current = null;
      fitNow(true);
    }
    return () => {
      cancelled = true;
    };
  }, [terminalWebglRenderer, fitNow, readyRef, terminalRef, webglAddonRef]);

  useEffect(() => {
    const textarea = containerRef.current?.querySelector<HTMLTextAreaElement>(
      "textarea.xterm-helper-textarea"
    );
    if (!textarea) return;
    textarea.lang = defaultImeMode === "alphanumeric" ? "en" : "";
    textarea.spellcheck = false;
    if (defaultImeMode !== "alphanumeric") return;
    const onTextareaFocus = () => {
      windowApi.windowApplyImeMode("alphanumeric").catch(() => {});
    };
    textarea.addEventListener("focus", onTextareaFocus);
    return () => {
      textarea.removeEventListener("focus", onTextareaFocus);
    };
  }, [containerRef, defaultImeMode, tabId]);

  useEffect(() => {
    if (!isActive || suppressAutoFocus) return;
    const raf = window.requestAnimationFrame(() => {
      if (isActiveRef.current && !suppressAutoFocusRef.current) {
        terminalRef.current?.focus();
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isActive, focusToken, suppressAutoFocus, tabId, isActiveRef, suppressAutoFocusRef, terminalRef]);

  useEffect(() => {
    if (!isActive) return;
    const timer = setTimeout(() => {
      if (!readyRef.current) return;
      fitNow(true);
      if (isActiveRef.current && !suppressAutoFocusRef.current) {
        terminalRef.current?.focus();
      }
    }, TERM_RESIZE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [isActive, tabId, fitNow, isActiveRef, readyRef, suppressAutoFocusRef, terminalRef]);
}
