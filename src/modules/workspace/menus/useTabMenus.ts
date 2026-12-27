import React, { useCallback } from "react";
import type { MenuState } from "@/shared/ui";
import type { HostProfileSummaryDto } from "@/modules/hosts";
import { windowApi } from "../api/windowApi";
import type { ShellProfile, TerminalTabItem } from "../types";
import { startInteractiveWindowMove } from "../utils/interactiveWindowActions";
import type { LocalTabLaunchOpts } from "./launchMenus";
import { buildTabBarContextItems, buildTabContextItems } from "./tabMenus";

interface UseTabMenusOpts {
  t: (key: string, params?: Record<string, string | number>) => string;
  tabs: TerminalTabItem[];
  allProfiles: HostProfileSummaryDto[];
  isAppElevated: boolean;
  shellProfiles: ShellProfile[];
  defaultShellProfile: ShellProfile | null;
  setContextMenu: React.Dispatch<React.SetStateAction<MenuState | null>>;
  onNewLocalTab: (opts?: LocalTabLaunchOpts) => void;
  onRenameTab: (tabId: string) => void;
  onFindInTab: (tabId: string) => void;
  onReconnectTab: (tabId: string) => void;
  onToggleSftp: (tabId: string) => void;
  onOpenSftp: (host: HostProfileSummaryDto) => void;
  onOpenExplorer?: (initialCwd?: string) => void;
  onOpenDirectoryInTerminal?: (dir: string) => void;
  onConnectHost: (host: HostProfileSummaryDto) => void;
  onDuplicateTab: (tab: TerminalTabItem) => void;
  onOpenMcp?: () => void;
  onOpenSettings?: () => void;
  onOpenMcpSettings?: () => void;
  onClearMcpActivity?: () => void;
  hasMcpActivity?: boolean;
  onCloseTab: (tabId: string) => void;
  onCloseOtherTabs: (tabId: string) => void;
  onRequestCloseWindow?: () => void;
  onWindowStateChange?: () => void;
}

export function useTabMenus(opts: UseTabMenusOpts) {
  const {
    t,
    tabs,
    allProfiles,
    isAppElevated,
    shellProfiles,
    defaultShellProfile,
    setContextMenu,
    onNewLocalTab,
    onRenameTab,
    onFindInTab,
    onReconnectTab,
    onToggleSftp,
    onOpenSftp,
    onOpenExplorer,
    onOpenDirectoryInTerminal,
    onConnectHost,
    onDuplicateTab,
    onOpenMcp,
    onOpenSettings,
    onOpenMcpSettings,
    onClearMcpActivity,
    hasMcpActivity,
    onCloseTab,
    onCloseOtherTabs,
    onRequestCloseWindow,
    onWindowStateChange,
  } = opts;

  const openTabMenu = useCallback(
    (e: React.MouseEvent, tab: TerminalTabItem) => {
      setContextMenu({
        x: e.clientX,
        y: e.clientY,
        items: buildTabContextItems({
          t,
          tab,
          tabsCount: tabs.length,
          allProfiles,
          isAppElevated,
          shellProfiles,
          defaultShellProfile,
          onNewLocalTab,
          onRenameTab,
          onFindInTab,
          onReconnectTab,
          onToggleSftp,
          onOpenSftp,
          onOpenExplorer,
          onOpenDirectoryInTerminal,
          onConnectHost,
          onDuplicateTab,
          onOpenSettings,
          onOpenMcpSettings,
          onClearMcpActivity,
          hasMcpActivity,
          onCloseTab,
          onCloseOtherTabs,
        }),
      });
    },
    [
      allProfiles,
      defaultShellProfile,
      hasMcpActivity,
      isAppElevated,
      onClearMcpActivity,
      onCloseOtherTabs,
      onCloseTab,
      onConnectHost,
      onDuplicateTab,
      onFindInTab,
      onNewLocalTab,
      onOpenDirectoryInTerminal,
      onOpenExplorer,
      onOpenMcpSettings,
      onOpenSettings,
      onOpenSftp,
      onReconnectTab,
      onRenameTab,
      onToggleSftp,
      setContextMenu,
      shellProfiles,
      t,
      tabs.length,
    ]
  );

  const openTabBarMenu = useCallback(
    (e: React.MouseEvent) => {
      const x = e.clientX;
      const y = e.clientY;
      void Promise.all([
        windowApi.windowIsMaximized().catch(() => false),
        windowApi.windowIsFullscreen().catch(() => false),
      ]).then(([isMaximized, isFullscreen]) => {
        setContextMenu({
          x,
          y,
          items: buildTabBarContextItems({
            t,
            isMaximized: !isFullscreen && isMaximized,
            isFullscreen,
            isAppElevated,
            shellProfiles,
            defaultShellProfile,
            onNewLocalTab,
            onOpenExplorer: onOpenExplorer ? () => onOpenExplorer() : undefined,
            onOpenMcp,
            onOpenSettings,
            onWindowAction: (action) => {
              if (action === "move") {
                void startInteractiveWindowMove();
                return;
              }
              if (action === "close" && onRequestCloseWindow) {
                onRequestCloseWindow();
                return;
              }
              void windowApi
                .windowSysCommand(action)
                .then(() => onWindowStateChange?.())
                .catch(() => {});
            },
          }),
        });
      });
    },
    [
      defaultShellProfile,
      isAppElevated,
      onNewLocalTab,
      onOpenExplorer,
      onOpenMcp,
      onOpenSettings,
      onRequestCloseWindow,
      onWindowStateChange,
      setContextMenu,
      shellProfiles,
      t,
    ]
  );

  return { openTabMenu, openTabBarMenu };
}
