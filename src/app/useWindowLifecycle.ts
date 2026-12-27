import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  EVENT_TRAY_SHOW_WINDOW,
  EVENT_WINDOW_CLOSE_REQUESTED,
} from "@/shared/api/ipcEvents";
import { listenEvent } from "@/shared/api/tauriClient";
import { formatLocalizedError } from "@/shared/utils/formatError";
import { useMcpStore } from "@/modules/mcp";
import type { AppSettingsValues } from "@/modules/settings";
import type { LaunchWinSize, useWorkspaceSessions } from "@/modules/terminal";
import { updaterApi } from "@/modules/updater";
import { planWindowClose, useTabsStore, windowApi } from "@/modules/workspace";
import {
  loadSessionSnapshot,
  saveSessionSnapshot,
} from "@/modules/workspace/utils/sessionStorage";
import type { CloseTabsPromptState } from "./AppModals";

interface UseWindowLifecycleOpts {
  t: (key: string, params?: Record<string, string | number>) => string;
  settings: AppSettingsValues;
  sessions: ReturnType<typeof useWorkspaceSessions>;
  isAppElevated: boolean;
  isSecondaryWindow: boolean;
  presentWindow: (size?: Partial<LaunchWinSize>) => Promise<boolean>;
  resetPresented: () => void;
  setSnapshotTrackingReady: (ready: boolean) => void;
  dismissExternalOverlays: () => void;
  closeMenu: () => void;
  setIsSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setIsPaletteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  onFocusTerminal: () => void;
  onError: (msg: string) => void;
}

export function useWindowLifecycle({
  t,
  settings,
  sessions,
  isAppElevated,
  isSecondaryWindow,
  presentWindow,
  resetPresented,
  setSnapshotTrackingReady,
  dismissExternalOverlays,
  closeMenu,
  setIsSidebarOpen,
  setIsPaletteOpen,
  onFocusTerminal,
  onError,
}: UseWindowLifecycleOpts) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isMaximized, setIsMaximized] = useState(false);
  const [fullscreenBarPeek, setFullscreenBarPeek] = useState(false);
  const [closeTabsPrompt, setCloseTabsPrompt] = useState<CloseTabsPromptState | null>(
    null
  );
  const pendingWindowCloseRef = useRef(false);
  const pendingUpdateInstallRef = useRef(false);

  const syncWindowState = useCallback(() => {
    Promise.all([
      windowApi.windowIsFullscreen().catch(() => false),
      windowApi.windowIsMaximized().catch(() => false),
    ]).then(([fs, max]) => {
      setIsFullscreen(fs);
      setIsMaximized(!fs && max);
      if (!fs) setFullscreenBarPeek(false);
    });
  }, []);

  const toggleFullscreen = useCallback(() => {
    windowApi
      .windowToggleFullscreen()
      .then((fs) => {
        setIsFullscreen(fs);
        if (!fs) setFullscreenBarPeek(false);
        syncWindowState();
      })
      .catch(() => {});
  }, [syncWindowState]);

  const toggleMaximize = useCallback(() => {
    windowApi
      .windowToggleMaximize()
      .then(() => {
        syncWindowState();
      })
      .catch(() => {});
  }, [syncWindowState]);

  useEffect(() => {
    if (!isFullscreen || settings.showTabsInFullscreen) {
      setFullscreenBarPeek(false);
    }
  }, [isFullscreen, settings.showTabsInFullscreen]);

  useEffect(() => {
    let active = true;
    const syncOnResize = () => {
      Promise.all([
        windowApi.windowIsFullscreen().catch(() => false),
        windowApi.windowIsMaximized().catch(() => false),
      ]).then(([fs, max]) => {
        if (!active) return;
        setIsFullscreen(fs);
        setIsMaximized(!fs && max);
        if (!fs) setFullscreenBarPeek(false);
      });
    };
    syncOnResize();
    window.addEventListener("resize", syncOnResize);
    return () => {
      active = false;
      window.removeEventListener("resize", syncOnResize);
    };
  }, []);

  const activeWindowTitle = useMemo(() => {
    if (!settings.useActiveTabTitle) return "CoreTerm";
    const activeTab = sessions.tabs.find((item) => item.tabId === sessions.activeTabId);
    if (!activeTab) return "CoreTerm";
    const label =
      activeTab.tabKind === "settings"
        ? t("settings.title")
        : activeTab.tabKind === "mcp"
          ? t("mcp.console_title")
          : activeTab.tabKind === "explorer"
            ? activeTab.title === "Explorer" || activeTab.title === "Files"
              ? t("explorer.title")
              : `${t("explorer.title")}: ${activeTab.title}`
            : activeTab.tabKind === "sftp"
              ? `SFTP: ${activeTab.title}`
              : activeTab.title;
    return label ? `${label} — CoreTerm` : "CoreTerm";
  }, [sessions.activeTabId, sessions.tabs, settings.useActiveTabTitle, t]);

  useEffect(() => {
    document.title = activeWindowTitle;
    windowApi.windowSetTitle(activeWindowTitle).catch(() => {});
  }, [activeWindowTitle]);

  const resetPendingExit = useCallback(() => {
    pendingWindowCloseRef.current = false;
    pendingUpdateInstallRef.current = false;
    setCloseTabsPrompt(null);
  }, []);

  const finishWindowExit = useCallback(() => {
    const shouldInstallUpdate = pendingUpdateInstallRef.current;
    pendingWindowCloseRef.current = false;
    pendingUpdateInstallRef.current = false;
    if (shouldInstallUpdate) {
      updaterApi.updaterInstall().catch((err) => {
        onError(formatLocalizedError(err, t));
      });
      return;
    }
    const curMcpStatus = useMcpStore.getState().status;
    if (
      !isSecondaryWindow &&
      curMcpStatus?.enabled &&
      curMcpStatus?.background_enabled
    ) {
      const curState = useTabsStore.getState();
      if (curState.tabs.some((tab) => tab.tabKind !== "settings" && tab.tabKind !== "mcp")) {
        saveSessionSnapshot(curState.tabs, curState.activeTabId);
      }
      setSnapshotTrackingReady(false);
      dismissExternalOverlays();
      resetPendingExit();
      sessions.closeAllTabsForTray();
      resetPresented();
      windowApi.windowHideToTray().catch(() => {});
      return;
    }
    windowApi.windowClose().catch(() => {});
  }, [
    dismissExternalOverlays,
    isSecondaryWindow,
    onError,
    resetPendingExit,
    resetPresented,
    sessions,
    setSnapshotTrackingReady,
    t,
  ]);

  const handleTrayShowWindow = useCallback(
    (payload?: { open_mcp_settings?: boolean }) => {
      dismissExternalOverlays();
      resetPendingExit();
      const openMcp = Boolean(payload?.open_mcp_settings);
      if (useTabsStore.getState().tabs.length === 0) {
        if (openMcp) {
          sessions.openSettingsTab("mcp");
        } else if (settings.startupBehavior === "restore_session") {
          const snapshot = loadSessionSnapshot();
          const restored =
            snapshot && snapshot.tabs.length > 0
              ? useTabsStore.getState().restoreSessionTabs(snapshot, {
                  isAppElevated,
                })
              : false;
          if (!restored) {
            sessions.newLocalTab();
          }
        } else {
          sessions.newLocalTab();
        }
      } else if (openMcp) {
        sessions.openSettingsTab("mcp");
      }
      if (!isSecondaryWindow) {
        setSnapshotTrackingReady(true);
      }
      void presentWindow();
    },
    [
      dismissExternalOverlays,
      isAppElevated,
      isSecondaryWindow,
      presentWindow,
      resetPendingExit,
      sessions,
      setSnapshotTrackingReady,
      settings.startupBehavior,
    ]
  );

  const startWindowExitFlow = useCallback(
    (installUpdate: boolean) => {
      const decision = planWindowClose(
        useTabsStore.getState().tabs,
        settings.warnCloseMultiTabs
      );
      if (decision.action === "close_now") {
        pendingWindowCloseRef.current = false;
        pendingUpdateInstallRef.current = installUpdate;
        finishWindowExit();
        return;
      }
      pendingWindowCloseRef.current = true;
      pendingUpdateInstallRef.current = installUpdate;
      setIsSidebarOpen(false);
      setIsPaletteOpen(false);
      closeMenu();
      windowApi.windowRestoreFocus().catch(() => {});
      if (decision.action === "prompt_dirty_editor") {
        setCloseTabsPrompt(null);
        useTabsStore.getState().requestEditorClose(decision.tabId);
        return;
      }
      setCloseTabsPrompt({ mode: "window", count: decision.count });
    },
    [
      closeMenu,
      finishWindowExit,
      setIsPaletteOpen,
      setIsSidebarOpen,
      settings.warnCloseMultiTabs,
    ]
  );

  const requestCloseWindow = useCallback(() => {
    startWindowExitFlow(false);
  }, [startWindowExitFlow]);

  const requestRestartForUpdate = useCallback(() => {
    startWindowExitFlow(true);
  }, [startWindowExitFlow]);

  const cancelPendingWindowClose = useCallback(() => {
    pendingWindowCloseRef.current = false;
    pendingUpdateInstallRef.current = false;
  }, []);

  const cancelCloseTabsPrompt = useCallback(() => {
    resetPendingExit();
    onFocusTerminal();
  }, [onFocusTerminal, resetPendingExit]);

  const handleEditorForceClose = useCallback(
    (tabId: string) => {
      if (!pendingWindowCloseRef.current) {
        sessions.forceCloseTabById(tabId);
        return;
      }
      sessions.closeTabForWindowExit(tabId);
      const nextDecision = planWindowClose(
        useTabsStore.getState().tabs,
        settings.warnCloseMultiTabs
      );
      if (nextDecision.action === "prompt_dirty_editor") {
        useTabsStore.getState().requestEditorClose(nextDecision.tabId);
        return;
      }
      if (nextDecision.action === "prompt_multi_tabs") {
        setCloseTabsPrompt({ mode: "window", count: nextDecision.count });
        return;
      }
      finishWindowExit();
    },
    [finishWindowExit, sessions, settings.warnCloseMultiTabs]
  );

  const requestCloseOtherTabs = useCallback(
    (keepTabId: string) => {
      const otherCount = useTabsStore
        .getState()
        .tabs.filter((item) => item.tabId !== keepTabId).length;
      if (settings.warnCloseMultiTabs && otherCount > 1) {
        closeMenu();
        setCloseTabsPrompt({ mode: "others", keepTabId, count: otherCount });
        return;
      }
      sessions.closeOtherTabs(keepTabId);
    },
    [closeMenu, sessions, settings.warnCloseMultiTabs]
  );

  const confirmCloseTabsPrompt = useCallback(() => {
    if (!closeTabsPrompt) return;
    const prompt = closeTabsPrompt;
    setCloseTabsPrompt(null);
    if (prompt.mode === "window") {
      finishWindowExit();
    } else {
      sessions.closeOtherTabs(prompt.keepTabId);
    }
  }, [closeTabsPrompt, finishWindowExit, sessions]);

  const requestCloseWindowRef = useRef(requestCloseWindow);
  requestCloseWindowRef.current = requestCloseWindow;
  const handleTrayShowWindowRef = useRef(handleTrayShowWindow);
  handleTrayShowWindowRef.current = handleTrayShowWindow;

  useEffect(() => {
    let active = true;
    let unlistenCloseReq: (() => void) | undefined;
    let unlistenTrayShow: (() => void) | undefined;

    listenEvent(EVENT_WINDOW_CLOSE_REQUESTED, () => {
      requestCloseWindowRef.current();
    })
      .then((fn) => {
        if (!active) fn();
        else unlistenCloseReq = fn;
      })
      .catch(() => {});

    listenEvent<{ open_mcp_settings?: boolean }>(EVENT_TRAY_SHOW_WINDOW, (payload) => {
      handleTrayShowWindowRef.current(payload);
    })
      .then((fn) => {
        if (!active) fn();
        else unlistenTrayShow = fn;
      })
      .catch(() => {});

    return () => {
      active = false;
      unlistenCloseReq?.();
      unlistenTrayShow?.();
    };
  }, []);

  return {
    isFullscreen,
    isMaximized,
    fullscreenBarPeek,
    setFullscreenBarPeek,
    hideStaticTabBar: isFullscreen && !settings.showTabsInFullscreen,
    closeTabsPrompt,
    syncWindowState,
    toggleFullscreen,
    toggleMaximize,
    finishWindowExit,
    resetPendingExit,
    requestCloseWindow,
    requestRestartForUpdate,
    cancelPendingWindowClose,
    cancelCloseTabsPrompt,
    handleEditorForceClose,
    requestCloseOtherTabs,
    confirmCloseTabsPrompt,
  };
}
