import { useCallback, useEffect, useRef, useState } from "react";
import type { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import type { TerminalTabItem } from "@/shared/types/ipc";
import type { SessionConnectAckDto } from "../types";
import { sessionApi } from "../api/sessionApi";
import {
  clampTermFontSize,
  DEFAULT_CONFLICT_STRATEGY,
  TERM_RESIZE_DEBOUNCE_MS,
} from "@/shared/defaults";
import { useI18n } from "@/shared/i18n";
import { XTERM_PALETTES, useTheme } from "@/shared/theme";
import { copyText, readText } from "@/shared/utils/clipboard";
import { extractRawErrorMessage, formatLocalizedError } from "@/shared/utils/formatError";
import { useSettingsStore } from "@/modules/settings/useSettingsStore";
import { windowApi } from "@/modules/workspace/api/windowApi";
import { useTabsStore } from "@/modules/workspace/hooks/useTabsStore";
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
} from "./terminalHelpers";
import {
  registerTerminalInstance,
  unregisterTerminalInstance,
} from "./terminalBufferRegistry";
import {
  createOsc8LinkHandler,
  createTerminalUrlLinkProvider,
  evaluateTerminalPaste,
  type TerminalPastePlan,
} from "./terminalInteraction";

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

const RESIZE_DEBOUNCE_MS = TERM_RESIZE_DEBOUNCE_MS;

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
  const isActiveRef = useRef<boolean>(isActive);
  const suppressAutoFocusRef = useRef<boolean>(suppressAutoFocus);
  const connectedRef = useRef<boolean>(false);
  const readyRef = useRef<boolean>(false);
  const lastDimsRef = useRef<{ cols: number; rows: number }>({ cols: 0, rows: 0 });
  const launchDimsRef = useRef({ cols: launchCols, rows: launchRows });
  const tabMetaRef = useRef({
    conflictStrategy: tab.conflictStrategy,
    isAdmin: tab.isAdmin,
    shellProfile: tab.shellProfile,
    initialCwd: tab.initialCwd,
  });

  const terminalFontSize = useSettingsStore((s) => s.settings.terminalFontSize);
  const terminalFontFamily = useSettingsStore((s) => s.settings.terminalFontFamily);
  const terminalLineHeight = useSettingsStore((s) => s.settings.terminalLineHeight);
  const terminalCursorStyle = useSettingsStore((s) => s.settings.terminalCursorStyle);
  const terminalCursorBlink = useSettingsStore((s) => s.settings.terminalCursorBlink);
  const terminalScrollback = useSettingsStore((s) => s.settings.terminalScrollback);
  const terminalCopyOnSelect = useSettingsStore((s) => s.settings.terminalCopyOnSelect);
  const terminalTrimPasteWhitespace = useSettingsStore(
    (s) => s.settings.terminalTrimPasteWhitespace
  );
  const terminalCtrlScrollZoom = useSettingsStore(
    (s) => s.settings.terminalCtrlScrollZoom
  );
  const terminalDetectUrls = useSettingsStore((s) => s.settings.terminalDetectUrls);
  const warnPasteLarge = useSettingsStore((s) => s.settings.warnPasteLarge);
  const warnPasteMultiline = useSettingsStore((s) => s.settings.warnPasteMultiline);
  const terminalWebglRenderer = useSettingsStore((s) => s.settings.terminalWebglRenderer);
  const defaultImeMode = useSettingsStore((s) => s.settings.defaultImeMode);

  const [zoomFontSize, setZoomFontSize] = useState(terminalFontSize);
  const [pendingPaste, setPendingPaste] = useState<TerminalPastePlan | null>(null);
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

  const appearanceRef = useRef({
    fontSize: zoomFontSize,
    fontFamily: terminalFontFamily,
    lineHeight: terminalLineHeight,
    cursorStyle: terminalCursorStyle,
    cursorBlink: terminalCursorBlink,
    scrollback: terminalScrollback,
    theme: resolvedTheme,
  });
  appearanceRef.current = {
    fontSize: zoomFontSize,
    fontFamily: terminalFontFamily,
    lineHeight: terminalLineHeight,
    cursorStyle: terminalCursorStyle,
    cursorBlink: terminalCursorBlink,
    scrollback: terminalScrollback,
    theme: resolvedTheme,
  };
  const copyOnSelectRef = useRef(terminalCopyOnSelect);
  copyOnSelectRef.current = terminalCopyOnSelect;
  const ctrlScrollZoomRef = useRef(terminalCtrlScrollZoom);
  ctrlScrollZoomRef.current = terminalCtrlScrollZoom;
  const detectUrlsRef = useRef(terminalDetectUrls);
  detectUrlsRef.current = terminalDetectUrls;
  const pasteOptsRef = useRef({
    trimWhitespace: terminalTrimPasteWhitespace,
    warnLarge: warnPasteLarge,
    warnMultiline: warnPasteMultiline,
  });
  pasteOptsRef.current = {
    trimWhitespace: terminalTrimPasteWhitespace,
    warnLarge: warnPasteLarge,
    warnMultiline: warnPasteMultiline,
  };
  const webglEnabledRef = useRef(terminalWebglRenderer);
  webglEnabledRef.current = terminalWebglRenderer;

  const lastShortcutPasteAtRef = useRef(-Infinity);
  const lastCtrlVStdinAtRef = useRef(-Infinity);
  const cancelNextPasteQuotedInsertRef = useRef(false);

  const performTerminalPaste = useCallback((term: Terminal, text: string) => {
    // If Ctrl+V (\x16 quoted-insert) went to stdin right before a bracketed paste, arm onData to prepend \x07 (Ctrl+G) inside the exact same IPC write as \x1b[200~ so async Tauri invoke scheduling can never invert their arrival order.
    if (
      Boolean(term.modes?.bracketedPasteMode) &&
      performance.now() - lastCtrlVStdinAtRef.current <= 5000
    ) {
      lastCtrlVStdinAtRef.current = -Infinity;
      cancelNextPasteQuotedInsertRef.current = true;
    }
    term.paste(text);
    cancelNextPasteQuotedInsertRef.current = false;
  }, []);

  const requestPasteText = useCallback((rawText: string) => {
    const term = terminalRef.current;
    if (!term || !rawText) return;
    const plan = evaluateTerminalPaste(rawText, {
      ...pasteOptsRef.current,
      bracketedPasteActive: Boolean(term.modes?.bracketedPasteMode),
    });
    if (!plan.text) return;
    if (plan.needsConfirmation) {
      setPendingPaste(plan);
      return;
    }
    performTerminalPaste(term, plan.text);
    term.focus();
  }, [performTerminalPaste]);

  const requestPasteTextRef = useRef(requestPasteText);
  requestPasteTextRef.current = requestPasteText;

  const confirmPendingPaste = useCallback(() => {
    setPendingPaste((current) => {
      const term = terminalRef.current;
      if (current && term) {
        performTerminalPaste(term, current.text);
        window.requestAnimationFrame(() => term.focus());
      }
      return null;
    });
  }, [performTerminalPaste]);

  const cancelPendingPaste = useCallback(() => {
    setPendingPaste(null);
    window.requestAnimationFrame(() => {
      terminalRef.current?.focus();
    });
  }, []);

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

  isActiveRef.current = isActive;
  suppressAutoFocusRef.current = suppressAutoFocus;
  launchDimsRef.current = { cols: launchCols, rows: launchRows };
  tabMetaRef.current = {
    conflictStrategy: tab.conflictStrategy,
    isAdmin: tab.isAdmin,
    shellProfile: tab.shellProfile,
    initialCwd: tab.initialCwd,
  };

  const syncPtySize = useCallback(
    (term: Terminal) => {
      if (!connectedRef.current) return;
      const cols = term.cols;
      const rows = term.rows;
      if (
        cols > 0 &&
        rows > 0 &&
        (cols !== lastDimsRef.current.cols || rows !== lastDimsRef.current.rows)
      ) {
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
      } catch {
        // Ignore fit during unmount or hidden layout transitions
      }
    },
    [syncPtySize]
  );

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const term = createTerminalInstance(launchCols, launchRows, appearanceRef.current);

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
      enabled: () => detectUrlsRef.current,
      onOpenUrl: (url) => {
        windowApi.windowOpenUrl(url).catch(() => {});
      },
      onHoverChange: (url) => {
        if (!isCancelled()) setHoveredUrl(url);
      },
    });
    bindTerminalShortcuts(
      term,
      () => cancelled,
      () => suppressAutoFocusRef.current,
      {
        getKeybindings: () => useSettingsStore.getState().settings.keybindings,
        onPasteShortcut: () => {
          lastShortcutPasteAtRef.current = performance.now();
          void readText().then((txt) => {
            if (!isCancelled() && txt) requestPasteTextRef.current(txt);
          });
        },
        onClearShortcut: () => {
          clearTerminalRef.current();
        },
        onZoomIn: () => {
          setZoomFontSize((prev) => clampTermFontSize(prev + 1));
        },
        onZoomOut: () => {
          setZoomFontSize((prev) => clampTermFontSize(prev - 1));
        },
        onResetZoom: () => {
          setZoomFontSize(defaultFontSizeRef.current);
        },
      }
    );

    const onWheel = (e: WheelEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        if (ctrlScrollZoomRef.current && !e.shiftKey && e.deltaY !== 0) {
          setZoomFontSize((prev) => clampTermFontSize(prev + (e.deltaY < 0 ? 1 : -1)));
        }
      }
    };
    container.addEventListener("wheel", onWheel, { passive: false });

    const onNativePaste = (e: ClipboardEvent) => {
      const text = e.clipboardData?.getData("text/plain");
      if (text === undefined) return;
      e.preventDefault();
      e.stopPropagation();
      if (performance.now() - lastShortcutPasteAtRef.current < 150) return;
      if (!suppressAutoFocusRef.current && text) {
        requestPasteTextRef.current(text);
      }
    };
    container.addEventListener("paste", onNativePaste, true);

    const onSelectionDisposable = term.onSelectionChange(() => {
      if (!copyOnSelectRef.current) return;
      const sel = term.getSelection();
      if (sel) void copyText(sel);
    });

    const textEncoder = new TextEncoder();
    let stdinChain: Promise<void> = Promise.resolve();
    const enqueueStdin = (bytes: number[]) => {
      stdinChain = stdinChain
        .then(() => sessionApi.sessionWriteStdin(tab.tabId, bytes))
        .catch(() => {});
    };

    const onDataDisposable = term.onData((data) => {
      let payload = data;
      if (cancelNextPasteQuotedInsertRef.current && payload.startsWith("\x1b[200~")) {
        cancelNextPasteQuotedInsertRef.current = false;
        payload = `\x07${payload}`;
      } else if (payload === "\x16") {
        lastCtrlVStdinAtRef.current = performance.now();
      } else if (!payload.startsWith("\x1b[200~")) {
        lastCtrlVStdinAtRef.current = -Infinity;
      }
      enqueueStdin(Array.from(textEncoder.encode(payload)));
    });

    const onBinaryDisposable = term.onBinary((binaryStr) => {
      const bytes = new Uint8Array(binaryStr.length);
      for (let i = 0; i < binaryStr.length; i++) {
        bytes[i] = binaryStr.charCodeAt(i) & 0xff;
      }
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
      debounceTimer = setTimeout(() => fitNow(true), RESIZE_DEBOUNCE_MS);
    });
    resizeObserver.observe(container);

    // Defer session spawn to macrotask so StrictMode double-mount cancels before triggering UAC twice.
    const wasInStore = useTabsStore.getState().tabs.some((t) => t.tabId === tab.tabId);
    const connectTimer = setTimeout(() => {
      void (async () => {
        await sessionApi.waitBootstrap();
        if (
          isCancelled() ||
          (wasInStore && !useTabsStore.getState().tabs.some((t) => t.tabId === tab.tabId))
        ) {
          return;
        }
        if (webglEnabledRef.current) {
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
          const winSize = calcWinSize(targetCols, targetRows, metrics);
          const presented = await onPresentWindowRef.current({
            cols: targetCols,
            rows: targetRows,
            ...winSize,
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
        const outputChannel = createOutputChannel(term, isCancelled);
        const liveTab =
          useTabsStore.getState().tabs.find((t) => t.tabId === tab.tabId) ??
          tabMetaRef.current;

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
            onOutput: outputChannel,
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
            term.writeln(
              `\r\n\x1b[31m✖ ${formatLocalizedError(err, tRef.current)}\x1b[0m`
            );
          });
      })();
    }, 0);

    return () => {
      cancelled = true;
      connectedRef.current = false;
      readyRef.current = false;
      disposeScrollback();
      container.removeEventListener("wheel", onWheel);
      container.removeEventListener("paste", onNativePaste, true);
      setHoveredUrl(null);
      setPendingPaste(null);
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
  }, [terminalDetectUrls, tab.tabId, tab.hostId]);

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
        if (cancelled || terminalRef.current !== term || !webglEnabledRef.current) {
          addon.dispose();
          return;
        }
        webglAddonRef.current = addon;
        fitNow(true);
      });
    } else if (!terminalWebglRenderer && webglAddonRef.current) {
      try {
        webglAddonRef.current.dispose();
      } catch {
        // Ignore disposal edge case
      }
      webglAddonRef.current = null;
      fitNow(true);
    }
    return () => {
      cancelled = true;
    };
  }, [terminalWebglRenderer, fitNow]);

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
  }, [defaultImeMode, tab.tabId]);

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
    const outputChannel = createOutputChannel(
      term,
      () => cancelled || terminalRef.current !== term
    );

    sessionApi
      .sessionReconnect({
        tabId: tab.tabId,
        hostId: tab.hostId,
        cols,
        rows,
        asAdmin: isAdmin,
        shellProfile,
        onOutput: outputChannel,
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
        term.writeln(
          `\r\n\x1b[31m✖ ${formatLocalizedError(err, tRef.current)}\x1b[0m`
        );
      });

    return () => {
      cancelled = true;
    };
  }, [tab.reconnectToken, tab.tabId, tab.hostId, fitNow]);

  useEffect(() => {
    if (!isActive || suppressAutoFocus) return;
    const raf = window.requestAnimationFrame(() => {
      if (isActiveRef.current && !suppressAutoFocusRef.current) {
        terminalRef.current?.focus();
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isActive, focusToken, suppressAutoFocus, tab.tabId]);

  useEffect(() => {
    if (!isActive) return;
    const timer = setTimeout(() => {
      if (!readyRef.current) return;
      fitNow(true);
      if (isActiveRef.current && !suppressAutoFocusRef.current) {
        terminalRef.current?.focus();
      }
    }, RESIZE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [isActive, tab.tabId, fitNow]);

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
        if (text) requestPasteText(text);
        else term?.focus();
      },
      selectAll: () => {
        term?.selectAll();
        term?.focus();
      },
      clear: clearTerminal,
      focus: () => {
        term?.focus();
      },
    };
  }, [clearTerminal]);

  return {
    containerRef,
    terminalRef,
    searchAddonRef,
    pendingPaste,
    confirmPendingPaste,
    cancelPendingPaste,
    hoveredUrl,
    focus: () => terminalRef.current?.focus(),
    getContextActions,
  };
}
