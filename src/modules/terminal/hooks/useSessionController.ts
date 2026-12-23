import React, { useCallback, useEffect, useRef } from "react";
import { EVENT_HOST_UPDATED } from "@/shared/api/ipcEvents";
import { listenEvent } from "@/shared/api/tauriClient";
import { localCdCmd, posixCdCmd } from "@/shared/utils/path";
import { formatLocalizedError } from "@/shared/utils/formatError";
import { useWindowMouseDrag } from "@/shared/hooks/useWindowMouseDrag";
import type {
  SettingsCategoryId,
  ShellProfile,
  TerminalTabItem,
} from "@/shared/types/ipc";
import { isAutoReconnectAllowed, type HostFullConfigDto, type HostProfileSummaryDto } from "@/modules/hosts";
import { useSettingsStore } from "@/modules/settings/useSettingsStore";
import { sftpApi } from "@/modules/sftp";
import {
  DEFAULT_LOCAL_SHELL,
  createLocalTab,
  useTabsStore,
  windowApi,
} from "@/modules/workspace";
import { sessionApi } from "../api/sessionApi";
import type { ConflictStrategy, SessionConnectAckDto } from "../types";
import { resolveDefaultShell, useShellsStore } from "./useShellsStore";

export interface NewLocalTabOpts {
  profile?: ShellProfile;
  asAdmin?: boolean;
}

interface UseSessionControllerOpts {
  isAppElevated: boolean;
  defaultShellProfile: ShellProfile | null;
  allProfiles: HostProfileSummaryDto[];
  t: (key: string, params?: Record<string, string | number>) => string;
  onError: (msg: string) => void;
  onDismissSidebar: () => void;
  onFocusTerminal: () => void;
  onHostUpdated?: (host: HostFullConfigDto) => void;
  onExitWindow?: () => void;
}

export function useSessionController({
  isAppElevated,
  defaultShellProfile,
  allProfiles,
  t,
  onError,
  onDismissSidebar,
  onFocusTerminal,
  onHostUpdated,
  onExitWindow,
}: UseSessionControllerOpts) {
  const startMouseDrag = useWindowMouseDrag();
  const onHostUpdatedRef = useRef(onHostUpdated);
  onHostUpdatedRef.current = onHostUpdated;
  const onExitWindowRef = useRef(onExitWindow);
  onExitWindowRef.current = onExitWindow;

  useEffect(() => {
    let active = true;
    const unlisteners: Array<() => void> = [];

    Promise.all([
      sessionApi.onSessionStatus((payload) => {
        useTabsStore
          .getState()
          .updateSessionStatus(
            payload.tab_id,
            payload.state,
            payload.error_message ?? null,
            payload.active_local_forwards
          );
      }),
      listenEvent<HostFullConfigDto>(EVENT_HOST_UPDATED, (saved) => {
        useTabsStore.getState().syncHostConfig(saved);
        onHostUpdatedRef.current?.(saved);
      }),
    ]).then((fns) => {
      if (!active) {
        fns.forEach((fn) => fn());
        return;
      }
      unlisteners.push(...fns);
    });

    return () => {
      active = false;
      unlisteners.forEach((fn) => fn());
    };
  }, []);

  const disposeTab = useCallback((tab: TerminalTabItem, hadSftp: boolean) => {
    if (tab.tabKind === "settings" || tab.tabKind === "explorer" || tab.tabKind === "mcp") {
      return;
    }
    if (tab.tabKind === "editor") {
      if (tab.editorFile?.kind === "remote") {
        sftpApi.sftpDisconnect(tab.tabId).catch(() => {});
      }
      return;
    }
    if (tab.tabKind !== "sftp") sessionApi.sessionDisconnect(tab.tabId).catch(() => {});
    if (tab.tabKind === "sftp" || hadSftp) sftpApi.sftpDisconnect(tab.tabId).catch(() => {});
  }, []);

  const handleEmptyTabs = useCallback(() => {
    if (useSettingsStore.getState().settings.closeLastTabBehavior === "new_local") {
      const current = useSettingsStore.getState().settings;
      const resolved =
        current.defaultShellProfile ??
        resolveDefaultShell(useShellsStore.getState().shells, current.defaultShellId) ??
        DEFAULT_LOCAL_SHELL;
      const tab = createLocalTab(resolved, isAppElevated);
      useTabsStore.getState().addTab(tab);
      onFocusTerminal();
      return;
    }
    if (onExitWindowRef.current) {
      onExitWindowRef.current();
    } else {
      windowApi.windowClose().catch(() => {});
    }
  }, [isAppElevated, onFocusTerminal]);

  const closeAllTabsForTray = useCallback(() => {
    useTabsStore.getState().clearAllTabs(disposeTab);
  }, [disposeTab]);

  const selectTab = useCallback(
    (tabId: string) => {
      useTabsStore.getState().setActiveTabId(tabId);
      onDismissSidebar();
      onFocusTerminal();
    },
    [onDismissSidebar, onFocusTerminal]
  );

  const newLocalTab = useCallback(
    (opts?: NewLocalTabOpts) => {
      const profile = opts?.profile ?? defaultShellProfile;
      const asAdmin =
        typeof opts?.asAdmin === "boolean" ? opts.asAdmin : isAppElevated;
      const tab = createLocalTab(profile, asAdmin);
      useTabsStore.getState().addTab(tab);
      onDismissSidebar();
      onFocusTerminal();
    },
    [defaultShellProfile, isAppElevated, onDismissSidebar, onFocusTerminal]
  );

  const spawnHostTab = useCallback(
    (host: HostProfileSummaryDto, strategy: ConflictStrategy) => {
      const canAuto = isAutoReconnectAllowed(host.auth_method, host.password_mode);
      useTabsStore.getState().addTab({
        tabId: crypto.randomUUID(),
        hostId: host.id,
        title: host.alias,
        hostSubtitle: `${host.username}@${host.host}:${host.port}`,
        state: "CONNECTING",
        errorMessage: null,
        reconnectToken: 0,
        conflictStrategy: strategy,
        canAutoReconnect: canAuto,
        autoReconnect: canAuto ? host.auto_reconnect : false,
        reconnectIntervalSec: host.reconnect_interval_sec,
      });
      onDismissSidebar();
      onFocusTerminal();
    },
    [onDismissSidebar, onFocusTerminal]
  );

  const openSftpTab = useCallback(
    (host: HostProfileSummaryDto) => {
      const canAuto = isAutoReconnectAllowed(host.auth_method, host.password_mode);
      useTabsStore.getState().addTab({
        tabId: crypto.randomUUID(),
        hostId: host.id,
        title: host.alias,
        hostSubtitle: `${host.username}@${host.host}:${host.port}`,
        state: "CONNECTING",
        errorMessage: null,
        reconnectToken: 0,
        tabKind: "sftp",
        sftpState: "CONNECTING",
        canAutoReconnect: canAuto,
        autoReconnect: canAuto ? host.auto_reconnect : false,
        reconnectIntervalSec: host.reconnect_interval_sec,
      });
      onDismissSidebar();
    },
    [onDismissSidebar]
  );

  const openSettingsTab = useCallback(
    (section?: SettingsCategoryId) => {
      useTabsStore.getState().openSettingsTab(section);
      onDismissSidebar();
    },
    [onDismissSidebar]
  );

  const openMcpTab = useCallback(() => {
    useTabsStore.getState().openMcpTab();
    onDismissSidebar();
  }, [onDismissSidebar]);

  const openExplorerTab = useCallback(
    (initialCwd?: string) => {
      useTabsStore.getState().openExplorerTab(initialCwd);
      onDismissSidebar();
    },
    [onDismissSidebar]
  );

  const forceCloseTabById = useCallback(
    (tabId: string) => {
      useTabsStore.getState().closeTab(tabId, disposeTab, handleEmptyTabs);
    },
    [disposeTab, handleEmptyTabs]
  );

  const closeTabForWindowExit = useCallback(
    (tabId: string) => {
      useTabsStore.getState().closeTab(tabId, disposeTab);
    },
    [disposeTab]
  );

  const closeTabById = useCallback(
    (tabId: string) => {
      const target = useTabsStore.getState().tabs.find((item) => item.tabId === tabId);
      if (target?.tabKind === "editor" && target.editorFile?.dirty) {
        useTabsStore.getState().requestEditorClose(tabId);
        return;
      }
      forceCloseTabById(tabId);
    },
    [forceCloseTabById]
  );

  const abortAuthPromptTab = useCallback(
    (tabId: string, source: "pty" | "sftp") => {
      const state = useTabsStore.getState();
      const target = state.tabs.find((tab) => tab.tabId === tabId);
      if (!target) return;
      if (source === "sftp" && target.tabKind === "editor") {
        sftpApi.sftpDisconnect(tabId).catch(() => {});
        state.setSftpState(tabId, "DISCONNECTED");
        return;
      }
      if (source === "sftp" && target.tabKind !== "sftp") {
        sftpApi.sftpDisconnect(tabId).catch(() => {});
        if (target.sftpOpen) state.toggleSftpSplit(tabId);
        return;
      }
      if (state.tabs.length <= 1) {
        newLocalTab();
      }
      closeTabById(tabId);
    },
    [closeTabById, newLocalTab]
  );

  const handleCloseTab = useCallback(
    (tabId: string, e: React.MouseEvent) => {
      e.stopPropagation();
      closeTabById(tabId);
    },
    [closeTabById]
  );

  const closeOtherTabs = useCallback(
    (keepTabId: string) => {
      useTabsStore.getState().closeOtherTabs(keepTabId, disposeTab);
    },
    [disposeTab]
  );

  const reconnectTab = useCallback(
    (
      tabId: string,
      e?: React.MouseEvent | "tab" | "auto" | "banner",
      source: "tab" | "auto" | "banner" = "tab"
    ) => {
      const actualSource = typeof e === "string" ? e : source;
      if (e && typeof e !== "string") {
        e.stopPropagation();
        selectTab(tabId);
      }
      useTabsStore.getState().bumpReconnectToken(tabId, actualSource);
    },
    [selectTab]
  );

  const toggleSftpSplit = useCallback(
    (tabId: string, e?: React.MouseEvent) => {
      if (e) e.stopPropagation();
      selectTab(tabId);
      const tab = useTabsStore.getState().tabs.find((t) => t.tabId === tabId);
      if (tab?.sftpOpen && tab.hostId !== "local") {
        sftpApi.sftpDisconnect(tabId).catch(() => {});
      }
      useTabsStore.getState().toggleSftpSplit(tabId);
    },
    [selectTab]
  );

  const openSftpInTerminal = useCallback(
    (tabId: string, targetPath: string) => {
      const tab = useTabsStore.getState().tabs.find((item) => item.tabId === tabId);
      const cmd =
        tab?.hostId === "local"
          ? localCdCmd(targetPath, tab.shellProfile?.kind)
          : posixCdCmd(targetPath);
      if (!cmd) return;
      const bytes = Array.from(new TextEncoder().encode(cmd));
      void sessionApi.sessionWriteStdin(tabId, bytes).catch((err) => {
        onError(formatLocalizedError(err, t));
      });
      onFocusTerminal();
    },
    [onError, onFocusTerminal, t]
  );

  const startSplitResize = useCallback(
    (tabId: string, e: React.MouseEvent<HTMLDivElement>) => {
      e.preventDefault();
      const rect = e.currentTarget.parentElement?.getBoundingClientRect();
      if (!rect || rect.height <= 0) return;

      startMouseDrag({
        cursor: "row-resize",
        lockUserSelect: true,
        onMove: (ev) => {
          const clamped = Math.min(0.75, Math.max(0.25, (rect.bottom - ev.clientY) / rect.height));
          useTabsStore.getState().resizeSftpSplit(tabId, clamped);
        },
      });
    },
    [startMouseDrag]
  );

  const handleSessionAck = useCallback((tabId: string, ack: SessionConnectAckDto) => {
    useTabsStore.getState().updateSessionAck(tabId, ack.is_admin, ack.shell_profile);
  }, []);

  const switchTabShell = useCallback(
    (tabId: string, profile: ShellProfile) => {
      useTabsStore.getState().setTabShell(tabId, profile, true);
    },
    []
  );

  const syncHostConfigInTabs = useCallback((saved: HostFullConfigDto) => {
    useTabsStore.getState().syncHostConfig(saved);
  }, []);

  const duplicateTab = useCallback(
    (tab: TerminalTabItem, connectHostFn: (host: HostProfileSummaryDto) => Promise<void>) => {
      if (tab.tabKind === "editor" || tab.tabKind === "settings" || tab.tabKind === "mcp") return;
      if (tab.tabKind === "explorer") {
        openExplorerTab(tab.initialCwd);
        return;
      }
      if (tab.hostId === "local") {
        newLocalTab({ profile: tab.shellProfile, asAdmin: !!tab.isAdmin });
        return;
      }
      const profile = allProfiles.find((p) => p.id === tab.hostId);
      if (!profile) return;
      if (tab.tabKind === "sftp") openSftpTab(profile);
      else void connectHostFn(profile);
    },
    [allProfiles, newLocalTab, openExplorerTab, openSftpTab]
  );

  return {
    selectTab,
    newLocalTab,
    spawnHostTab,
    openSftpTab,
    openExplorerTab,
    openSettingsTab,
    openMcpTab,
    closeTabById,
    forceCloseTabById,
    closeTabForWindowExit,
    closeAllTabsForTray,
    handleCloseTab,
    closeOtherTabs,
    abortAuthPromptTab,
    reconnectTab,
    switchTabShell,
    toggleSftpSplit,
    openSftpInTerminal,
    startSplitResize,
    handleSessionAck,
    syncHostConfigInTabs,
    duplicateTab,
  };
}
