import { useCallback, useEffect, useRef, useState } from "react";
import type { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import type { TerminalTabItem } from "@/shared/types/ipc";
import { clampTermFontSize, DEFAULT_CONFLICT_STRATEGY, TERM_RESIZE_DEBOUNCE_MS } from "@/shared/defaults";
import { useI18n } from "@/shared/i18n";
import { useTheme } from "@/shared/theme";
import { copyText, readText } from "@/shared/utils/clipboard";
import { extractRawErrorMessage, formatLocalizedError } from "@/shared/utils/formatError";
import { useSettingsStore } from "@/modules/settings";
import { useTabsStore, windowApi } from "@/modules/workspace";
import { sessionApi } from "../api/sessionApi";
import type { SessionConnectAckDto } from "../types";
import { registerTerminalInstance, unregisterTerminalInstance } from "../utils/terminalBufferRegistry";
import {
  bindScrollbackSync,
  bindTerminalShortcuts,
  calcWinSize,
  createOutputChannel,
  createTerminalInstance,
  fitTerm,
  loadWebgl,
  measureTermMetrics,
  TERM_MIN_COLS,
  TERM_MIN_ROWS,
  waitNextFrame,
} from "../utils/terminalHelpers";
import { createOsc8LinkHandler } from "../utils/terminalInteraction";
import { useTerminalPaste } from "./useTerminalPaste";
import { useTerminalRuntimeEffects } from "./useTerminalRuntimeEffects";

export interface TerminalContextActions {
  hasSelection: boolean;
  copySelection: () => Promise<void>;
  pasteClipboard: () => Promise<void>;
  selectAll: () => void;
  clear: () => void;
  focus: () => void;
}

export interface LaunchWinSize {
  cols: number;
  rows: number;
  width: number;
  height: number;
}

interface UseTerminalSessionOpts {
  tab: TerminalTabItem;
  isActive: boolean;
  launchCols: number;
  launchRows: number;
  focusToken: number;
  suppressAutoFocus: boolean;
  onPresentWindow?: (size: LaunchWinSize) => Promise<boolean>;
  onSessionAck?: (tabId: string, ack: SessionConnectAckDto) => void;
  onElevationCancelled?: (tabId: string) => void;
}

export function useTerminalSession({
  tab,
  isActive,
  launchCols,
  launchRows,
  focusToken,
  suppressAutoFocus,
  onPresentWindow,
  onSessionAck,
  onElevationCancelled,
}: UseTerminalSessionOpts) {
  const { t } = useI18n();
  const { resolvedTheme } = useTheme();
  const tRef = useRef(t);
  tRef.current = t;
  const resolvedThemeRef = useRef(resolvedTheme);
  resolvedThemeRef.current = resolvedTheme;
  const onPresentWindowRef = useRef(onPresentWindow);
  onPresentWindowRef.current = onPresentWindow;
  const onSessionAckRef = useRef(onSessionAck);
  onSessionAckRef.current = onSessionAck;
  const onElevationCancelledRef = useRef(onElevationCancelled);
  onElevationCancelledRef.current = onElevationCancelled;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const searchAddonRef = useRef<SearchAddon | null>(null);
  const webglAddonRef = useRef<{ dispose: () => void } | null>(null);
  const isActiveRef = useRef(isActive);
  isActiveRef.current = isActive;
  const suppressAutoFocusRef = useRef(suppressAutoFocus);
  suppressAutoFocusRef.current = suppressAutoFocus;
  const connectedRef = useRef(false);
  const readyRef = useRef(false);
  const lastDimsRef = useRef({ cols: 0, rows: 0 });
  const launchDimsRef = useRef({ cols: launchCols, rows: launchRows });
  launchDimsRef.current = { cols: launchCols, rows: launchRows };
  const tabMetaRef = useRef({
    conflictStrategy: tab.conflictStrategy,
    isAdmin: tab.isAdmin,
    shellProfile: tab.shellProfile,
    initialCwd: tab.initialCwd,
  });
  tabMetaRef.current = {
    conflictStrategy: tab.conflictStrategy,
    isAdmin: tab.isAdmin,
    shellProfile: tab.shellProfile,
    initialCwd: tab.initialCwd,
  };

  const terminalFontSize = useSettingsStore((s) => s.settings.terminalFontSize);
  const [zoomFontSize, setZoomFontSize] = useState(terminalFontSize);
  const [hoveredUrl, setHoveredUrl] = useState<string | null>(null);

  const prevDefaultFontRef = useRef(terminalFontSize);
  useEffect(() => {
    if (prevDefaultFontRef.current !== terminalFontSize) {
      prevDefaultFontRef.current = terminalFontSize;
      setZoomFontSize(terminalFontSize);
    }
  }, [terminalFontSize]);

  const defaultFontSizeRef = useRef(terminalFontSize);
  defaultFontSizeRef.current = terminalFontSize;
  const zoomFontSizeRef = useRef(zoomFontSize);
  zoomFontSizeRef.current = zoomFontSize;

  const paste = useTerminalPaste({ terminalRef, suppressAutoFocusRef });

  const clearTerminal = useCallback(() => {
    const term = terminalRef.current;
    if (!term) return;
    term.clear();
    if (connectedRef.current) {
      const cols = Math.max(term.cols || launchDimsRef.current.cols, TERM_MIN_COLS);
      const rows = Math.max(term.rows || launchDimsRef.current.rows, TERM_MIN_ROWS);
      // Flush ConPTY's internal screen buffer directly so neither CMD, multi-line prompts, nor full-screen TUIs repaint old lines on resize.
      sessionApi.sessionClearPty(tab.tabId, cols, rows).catch(() => {});
    }
    term.focus();
  }, [tab.tabId]);

  const clearTerminalRef = useRef(clearTerminal);
  clearTerminalRef.current = clearTerminal;

  const syncPtySize = useCallback(
    (term: Terminal) => {
      if (!connectedRef.current) return;
      const { cols, rows } = term;
      if (cols > 0 && rows > 0 && (cols !== lastDimsRef.current.cols || rows !== lastDimsRef.current.rows)) {
        lastDimsRef.current = { cols, rows };
        sessionApi.sessionResizePty(tab.tabId, cols, rows).catch(() => {});
      }
    },
    [tab.tabId]
  );

  const fitNow = useCallback(
    (sync = false) => {
      const container = containerRef.current;
      const fitAddon = fitAddonRef.current;
      const term = terminalRef.current;
      if (
        !term ||
        !fitAddon ||
        !container ||
        !readyRef.current ||
        !isActiveRef.current ||
        container.clientWidth <= 0 ||
        container.clientHeight <= 0
      ) {
        return;
      }
      try {
        fitTerm(term, container, fitAddon);
        if (sync) syncPtySize(term);
      } catch {}
    },
    [syncPtySize]
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const curSettings = useSettingsStore.getState().settings;
    const term = createTerminalInstance(launchCols, launchRows, {
      fontSize: zoomFontSizeRef.current,
      fontFamily: curSettings.terminalFontFamily,
      lineHeight: curSettings.terminalLineHeight,
      cursorStyle: curSettings.terminalCursorStyle,
      cursorBlink: curSettings.terminalCursorBlink,
      scrollback: curSettings.terminalScrollback,
      theme: resolvedThemeRef.current,
    });

    const fitAddon = new FitAddon();
    const searchAddon = new SearchAddon({ highlightLimit: 1000 });
    term.loadAddon(fitAddon);
    term.loadAddon(searchAddon);
    term.open(container);
    terminalRef.current = term;
    registerTerminalInstance(tab.tabId, term);
    fitAddonRef.current = fitAddon;
    searchAddonRef.current = searchAddon;
    webglAddonRef.current = null;
    connectedRef.current = false;
    readyRef.current = false;

    let cancelled = false;
    const isCancelled = () => cancelled || terminalRef.current !== term;
    const disposeScrollback = bindScrollbackSync(term, container);
    term.options.linkHandler = createOsc8LinkHandler({
      enabled: () => useSettingsStore.getState().settings.terminalDetectUrls,
      onOpenUrl: (url) => windowApi.windowOpenUrl(url).catch(() => {}),
      onHoverChange: (url) => {
        if (!isCancelled()) setHoveredUrl(url);
      },
    });
    bindTerminalShortcuts(term, () => cancelled, () => suppressAutoFocusRef.current, {
      getKeybindings: () => useSettingsStore.getState().settings.keybindings,
      onPasteShortcut: () => paste.triggerShortcutPaste(isCancelled),
      onClearShortcut: () => clearTerminalRef.current(),
      onZoomIn: () => setZoomFontSize((prev) => clampTermFontSize(prev + 1)),
      onZoomOut: () => setZoomFontSize((prev) => clampTermFontSize(prev - 1)),
      onResetZoom: () => setZoomFontSize(defaultFontSizeRef.current),
    });

    const onWheel = (e: WheelEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        if (useSettingsStore.getState().settings.terminalCtrlScrollZoom && !e.shiftKey && e.deltaY !== 0) {
          setZoomFontSize((prev) => clampTermFontSize(prev + (e.deltaY < 0 ? 1 : -1)));
        }
      }
    };
    container.addEventListener("wheel", onWheel, { passive: false });
    container.addEventListener("paste", paste.handleNativePaste, true);

    const onSelectionDisposable = term.onSelectionChange(() => {
      if (!useSettingsStore.getState().settings.terminalCopyOnSelect) return;
      const sel = term.getSelection();
      if (sel) void copyText(sel);
    });

    const textEncoder = new TextEncoder();
    let stdinChain: Promise<void> = Promise.resolve();
    const enqueueStdin = (bytes: number[]) => {
      stdinChain = stdinChain.then(() => sessionApi.sessionWriteStdin(tab.tabId, bytes)).catch(() => {});
    };

    const onDataDisposable = term.onData((data) => {
      enqueueStdin(Array.from(textEncoder.encode(paste.filterStdinData(data))));
    });
    const onBinaryDisposable = term.onBinary((binaryStr) => {
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i) & 0xff;
      enqueueStdin(Array.from(bytes));
    });

    let fitRafId: number | null = null;
    let debounceTimer: ReturnType<typeof setTimeout> | null = null;
    const resizeObserver = new ResizeObserver(() => {
      if (!isActiveRef.current || !readyRef.current) return;
      if (fitRafId !== null) cancelAnimationFrame(fitRafId);
      fitRafId = requestAnimationFrame(() => {
        fitRafId = null;
        fitNow(false);
      });
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => fitNow(true), TERM_RESIZE_DEBOUNCE_MS);
    });
    resizeObserver.observe(container);

    // Defer session spawn to macrotask so StrictMode double-mount cancels before triggering UAC twice.
    const wasInStore = useTabsStore.getState().tabs.some((t) => t.tabId === tab.tabId);
    const connectTimer = setTimeout(() => {
      void (async () => {
        await sessionApi.waitBootstrap();
        if (isCancelled() || (wasInStore && !useTabsStore.getState().tabs.some((t) => t.tabId === tab.tabId))) {
          return;
        }
        if (useSettingsStore.getState().settings.terminalWebglRenderer) {
          const addon = await loadWebgl(term, isCancelled, () => {
            webglAddonRef.current = null;
            if (!isCancelled()) fitNow(true);
          });
          if (isCancelled()) {
            addon?.dispose();
            return;
          }
          webglAddonRef.current = addon;
        }
        if (isCancelled()) return;

        const metrics = measureTermMetrics(term, container);
        if (onPresentWindowRef.current) {
          const { cols: targetCols, rows: targetRows } = launchDimsRef.current;
          const presented = await onPresentWindowRef.current({
            cols: targetCols,
            rows: targetRows,
            ...calcWinSize(targetCols, targetRows, metrics),
          });
          if (isCancelled()) return;
          if (presented) {
            await waitNextFrame();
            if (isCancelled()) return;
          }
        }

        readyRef.current = true;
        fitNow(false);

        const { cols: defCols, rows: defRows } = launchDimsRef.current;
        const initialCols = Math.max(term.cols || defCols, TERM_MIN_COLS);
        const initialRows = Math.max(term.rows || defRows, TERM_MIN_ROWS);
        lastDimsRef.current = { cols: initialCols, rows: initialRows };
        const liveTab = useTabsStore.getState().tabs.find((t) => t.tabId === tab.tabId) ?? tabMetaRef.current;

        sessionApi
          .sessionConnect({
            tabId: tab.tabId,
            hostId: tab.hostId,
            cols: initialCols,
            rows: initialRows,
            conflictStrategy: liveTab.conflictStrategy ?? DEFAULT_CONFLICT_STRATEGY,
            asAdmin: liveTab.isAdmin,
            shellProfile: liveTab.shellProfile,
            initialCwd: liveTab.initialCwd,
            onOutput: createOutputChannel(term, isCancelled),
          })
          .then((ack) => {
            if (isCancelled()) return;
            connectedRef.current = true;
            fitNow(true);
            onSessionAckRef.current?.(tab.tabId, ack);
            if (isActiveRef.current) term.focus();
          })
          .catch((err) => {
            if (isCancelled()) return;
            if (extractRawErrorMessage(err).includes("UAC_CANCELLED")) {
              onElevationCancelledRef.current?.(tab.tabId);
            }
            term.writeln(`\r\n\x1b[31m✖ ${formatLocalizedError(err, tRef.current)}\x1b[0m`);
          });
      })();
    }, 0);

    return () => {
      cancelled = true;
      connectedRef.current = false;
      readyRef.current = false;
      disposeScrollback();
      container.removeEventListener("wheel", onWheel);
      container.removeEventListener("paste", paste.handleNativePaste, true);
      setHoveredUrl(null);
      paste.resetPendingPaste();
      clearTimeout(connectTimer);
      if (fitRafId !== null) cancelAnimationFrame(fitRafId);
      if (debounceTimer) clearTimeout(debounceTimer);
      resizeObserver.disconnect();
      onSelectionDisposable.dispose();
      onDataDisposable.dispose();
      onBinaryDisposable.dispose();
      webglAddonRef.current?.dispose();
      webglAddonRef.current = null;
      unregisterTerminalInstance(tab.tabId, term);
      term.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
      searchAddonRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.tabId, tab.hostId]);

  useTerminalRuntimeEffects({
    tabId: tab.tabId,
    hostId: tab.hostId,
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
  });

  useEffect(() => {
    if (tab.reconnectToken === 0) return;
    const term = terminalRef.current;
    if (!term) return;

    let cancelled = false;
    fitNow(false);

    const { cols: defCols, rows: defRows } = launchDimsRef.current;
    const { isAdmin, shellProfile } = tabMetaRef.current;
    const cols = Math.max(term.cols || defCols, TERM_MIN_COLS);
    const rows = Math.max(term.rows || defRows, TERM_MIN_ROWS);
    lastDimsRef.current = { cols, rows };
    connectedRef.current = false;

    sessionApi
      .sessionReconnect({
        tabId: tab.tabId,
        hostId: tab.hostId,
        cols,
        rows,
        asAdmin: isAdmin,
        shellProfile,
        onOutput: createOutputChannel(term, () => cancelled || terminalRef.current !== term),
      })
      .then((ack) => {
        if (cancelled || terminalRef.current !== term) return;
        connectedRef.current = true;
        fitNow(true);
        onSessionAckRef.current?.(tab.tabId, ack);
        if (isActiveRef.current) term.focus();
      })
      .catch((err) => {
        if (cancelled || terminalRef.current !== term) return;
        term.writeln(`\r\n\x1b[31m✖ ${formatLocalizedError(err, tRef.current)}\x1b[0m`);
      });

    return () => {
      cancelled = true;
    };
  }, [tab.reconnectToken, tab.tabId, tab.hostId, fitNow]);

  const getContextActions = useCallback((): TerminalContextActions => {
    const term = terminalRef.current;
    const selectionText = term?.getSelection() ?? "";
    return {
      hasSelection: selectionText.length > 0,
      copySelection: async () => {
        if (selectionText) await copyText(selectionText);
        term?.focus();
      },
      pasteClipboard: async () => {
        const text = await readText();
        if (text) paste.requestPasteText(text);
        else term?.focus();
      },
      selectAll: () => {
        term?.selectAll();
        term?.focus();
      },
      clear: clearTerminal,
      focus: () => term?.focus(),
    };
  }, [clearTerminal, paste.requestPasteText]);

  return {
    containerRef,
    terminalRef,
    searchAddonRef,
    pendingPaste: paste.pendingPaste,
    confirmPendingPaste: paste.confirmPendingPaste,
    cancelPendingPaste: paste.cancelPendingPaste,
    hoveredUrl,
    focus: () => terminalRef.current?.focus(),
    getContextActions,
  };
}
