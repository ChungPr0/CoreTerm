import { useCallback, useEffect, useRef, useState } from "react";
import {
  EVENT_OPEN_DIRECTORY,
  EVENT_OPEN_FILE,
  EVENT_OPEN_NEW_TAB,
} from "@/shared/api/ipcEvents";
import { invoke, listenEvent } from "@/shared/api/tauriClient";
import { STORAGE_KEY_SETTINGS } from "@/shared/defaults";
import { resolveTheme } from "@/shared/theme";
import { loadSettings, useSettingsStore } from "@/modules/settings";
import {
  calcWinSize,
  sessionApi,
  useShellsStore,
  type LaunchWinSize,
} from "@/modules/terminal";
import { isTerminalTab, useTabsStore, windowApi } from "@/modules/workspace";
import {
  loadSessionSnapshot,
  saveSessionSnapshot,
} from "@/modules/workspace/utils/sessionStorage";

interface UseAppBootstrapOpts {
  preloaders: Array<() => Promise<unknown>>;
  localHostLabel: string;
  onFocusTerminal: () => void;
  onOpenDirectory?: () => void;
  onOpenFile?: () => void;
  onOpenNewTab?: () => void;
}

export function useAppBootstrap({
  preloaders,
  localHostLabel,
  onFocusTerminal,
  onOpenDirectory,
  onOpenFile,
  onOpenNewTab,
}: UseAppBootstrapOpts) {
  const settings = useSettingsStore((s) => s.settings);
  const [hasNativeBorder, setHasNativeBorder] = useState(false);
  const [isSecondaryWindow, setIsSecondaryWindow] = useState(false);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const localHostLabelRef = useRef(localHostLabel);
  localHostLabelRef.current = localHostLabel;
  const onOpenDirectoryRef = useRef(onOpenDirectory);
  onOpenDirectoryRef.current = onOpenDirectory;
  const onOpenFileRef = useRef(onOpenFile);
  onOpenFileRef.current = onOpenFile;
  const onOpenNewTabRef = useRef(onOpenNewTab);
  onOpenNewTabRef.current = onOpenNewTab;
  const onFocusTerminalRef = useRef(onFocusTerminal);
  onFocusTerminalRef.current = onFocusTerminal;
  const presentedRef = useRef(false);
  const fallbackTimerRef = useRef<number | null>(null);
  const snapshotTrackingReadyRef = useRef(false);
  const isSecondaryWindowRef = useRef(false);

  const setSnapshotTrackingReady = useCallback((ready: boolean) => {
    snapshotTrackingReadyRef.current = ready;
  }, []);

  const resetPresented = useCallback(() => {
    presentedRef.current = false;
  }, []);

  const presentWindow = useCallback(
    async (size?: Partial<LaunchWinSize>): Promise<boolean> => {
      if (presentedRef.current) return false;
      presentedRef.current = true;
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
      const curSettings = settingsRef.current;
      const cols = size?.cols ?? curSettings.launchCols;
      const rows = size?.rows ?? curSettings.launchRows;
      const fallback = calcWinSize(cols, rows);
      try {
        await windowApi.windowPresent({
          cols,
          rows,
          width: size?.width ?? fallback.width,
          height: size?.height ?? fallback.height,
          launchMode: curSettings.launchMode,
          centerOnLaunch: curSettings.centerOnLaunch,
          alwaysOnTop: curSettings.alwaysOnTop,
          isDark: resolveTheme(curSettings.themeMode) === "dark",
        });
        if (curSettings.defaultImeMode === "alphanumeric") {
          windowApi.windowApplyImeMode("alphanumeric").catch(() => {});
        }
        const { tabs, activeTabId } = useTabsStore.getState();
        const activeTab = tabs.find((item) => item.tabId === activeTabId);
        if (!activeTab || isTerminalTab(activeTab)) {
          onFocusTerminal();
        }
      } catch {}
      return true;
    },
    [onFocusTerminal]
  );

  useEffect(() => {
    windowApi.windowSetAlwaysOnTop(settings.alwaysOnTop).catch(() => {});
  }, [settings.alwaysOnTop]);

  useEffect(() => {
    windowApi.startupSyncPrefs(settings.newInstanceBehavior).catch(() => {});
  }, [settings.newInstanceBehavior]);

  useEffect(() => {
    if (settings.defaultImeMode === "alphanumeric") {
      windowApi.windowApplyImeMode("alphanumeric").catch(() => {});
    }
  }, [settings.defaultImeMode]);

  useEffect(() => {
    let cancelled = false;
    snapshotTrackingReadyRef.current = false;
    fallbackTimerRef.current = window.setTimeout(() => {
      if (!cancelled) void presentWindow();
    }, 900);

    const preloadTimer = window.setTimeout(() => {
      if (!cancelled) preloaders.forEach((load) => void load().catch(() => {}));
    }, 150);

    void useShellsStore.getState().detectShells();

    const statusPromise = windowApi
      .appGetStatus()
      .then((status) => {
        setHasNativeBorder(status.has_native_border);
        const secondary = Boolean(status.is_secondary_window);
        isSecondaryWindowRef.current = secondary;
        setIsSecondaryWindow(secondary);
        if (status.is_elevated) useTabsStore.getState().markLocalTabsAdmin();
        return {
          elevated: status.is_elevated,
          isSecondaryWindow: secondary,
          startedInBackground: Boolean(status.started_in_background),
        };
      })
      .catch(() => ({
        elevated: false,
        isSecondaryWindow: false,
        startedInBackground: false,
      }));

    const bootstrapPromise = Promise.all([
      windowApi.appGetLaunchDir().catch(() => null),
      windowApi.appGetLaunchFiles().catch(() => [] as string[]),
      statusPromise,
    ]).then(async ([dir, files, { elevated, isSecondaryWindow: secondary, startedInBackground }]) => {
      if (cancelled) return;
      if (startedInBackground && !dir && files.length === 0) {
        if (fallbackTimerRef.current !== null) {
          window.clearTimeout(fallbackTimerRef.current);
          fallbackTimerRef.current = null;
        }
        useTabsStore.getState().clearAllTabs((tab) => {
          if (tab.tabKind !== "sftp") {
            sessionApi.sessionDisconnect(tab.tabId).catch(() => {});
          }
        });
        return;
      }
      if (dir) useTabsStore.getState().setLaunchDir(dir);
      if (files.length > 0) {
        useTabsStore.getState().openLaunchFiles(files, localHostLabelRef.current, {
          replaceInitialLocal: !dir,
          onDisposeTab: (tabId) => {
            sessionApi.sessionDisconnect(tabId).catch(() => {});
          },
        });
        void presentWindow();
      } else if (
        !secondary &&
        !dir &&
        settingsRef.current.startupBehavior === "restore_session"
      ) {
        const snapshot = loadSessionSnapshot();
        if (snapshot && snapshot.tabs.length > 0) {
          const profiles = await invoke<Array<{ id: string }>>("host_list", {}).catch(
            () => null
          );
          if (cancelled) return;
          const validHostIds = profiles
            ? new Set(profiles.map((p) => p.id))
            : undefined;
          const restored = useTabsStore.getState().restoreSessionTabs(snapshot, {
            validHostIds,
            isAppElevated: elevated,
            onDisposeTab: (tabId) => {
              sessionApi.sessionDisconnect(tabId).catch(() => {});
            },
          });
          if (restored) {
            const { tabs, activeTabId } = useTabsStore.getState();
            const active = tabs.find((item) => item.tabId === activeTabId);
            if (
              active?.tabKind === "editor" ||
              active?.tabKind === "sftp" ||
              active?.tabKind === "explorer"
            ) {
              void presentWindow();
            }
          }
        }
      }

      if (cancelled || secondary) return;
      snapshotTrackingReadyRef.current = true;
      const curState = useTabsStore.getState();
      if (curState.tabs.some((t) => t.tabKind !== "settings" && t.tabKind !== "mcp")) {
        saveSessionSnapshot(curState.tabs, curState.activeTabId);
      }
    });
    sessionApi.trackBootstrap(bootstrapPromise);

    const onStorageSync = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY_SETTINGS && e.newValue) {
        useSettingsStore.setState({ settings: loadSettings() });
      }
    };
    window.addEventListener("storage", onStorageSync);

    const unsubscribeSnapshot = useTabsStore.subscribe((state) => {
      if (!snapshotTrackingReadyRef.current) return;
      if (state.tabs.some((t) => t.tabKind !== "settings" && t.tabKind !== "mcp")) {
        saveSessionSnapshot(state.tabs, state.activeTabId);
      }
    });

    let active = true;
    let unlistenOpenDir: (() => void) | undefined;
    let unlistenOpenFile: (() => void) | undefined;
    let unlistenOpenNewTab: (() => void) | undefined;
    listenEvent<string>(EVENT_OPEN_DIRECTORY, (dir) => {
      if (dir) {
        if (!isSecondaryWindowRef.current) snapshotTrackingReadyRef.current = true;
        onOpenDirectoryRef.current?.();
        useTabsStore.getState().openDirectoryInTab(dir);
        onFocusTerminalRef.current?.();
      }
    })
      .then((fn) => {
        if (!active) fn();
        else unlistenOpenDir = fn;
      })
      .catch(() => {});

    listenEvent<string>(EVENT_OPEN_FILE, (filePath) => {
      if (filePath) {
        if (!isSecondaryWindowRef.current) snapshotTrackingReadyRef.current = true;
        onOpenFileRef.current?.();
        useTabsStore.getState().openLocalFileInTab(filePath, localHostLabelRef.current);
      }
    })
      .then((fn) => {
        if (!active) fn();
        else unlistenOpenFile = fn;
      })
      .catch(() => {});

    listenEvent(EVENT_OPEN_NEW_TAB, () => {
      onOpenNewTabRef.current?.();
    })
      .then((fn) => {
        if (!active) fn();
        else unlistenOpenNewTab = fn;
      })
      .catch(() => {});

    return () => {
      active = false;
      cancelled = true;
      window.removeEventListener("storage", onStorageSync);
      unsubscribeSnapshot();
      unlistenOpenDir?.();
      unlistenOpenFile?.();
      unlistenOpenNewTab?.();
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
      window.clearTimeout(preloadTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return {
    hasNativeBorder,
    isSecondaryWindow,
    presentWindow,
    resetPresented,
    setSnapshotTrackingReady,
  };
}
