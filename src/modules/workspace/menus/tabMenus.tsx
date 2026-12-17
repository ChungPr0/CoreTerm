import React, { useCallback } from "react";
import {
  Copy,
  CopyPlus,
  Edit3,
  FolderOpen,
  FolderSync,
  RotateCw,
  Search,
  Server,
  Settings as SettingsIcon,
  Terminal,
  X,
  XCircle,
} from "lucide-react";
import type { ContextMenuEntry, MenuState } from "@/shared/ui";
import { copyText } from "@/shared/utils/clipboard";
import { getShortcutChord } from "@/shared/utils/shortcuts";
import type { HostProfileSummaryDto } from "@/modules/hosts";
import { useSettingsStore } from "@/modules/settings/useSettingsStore";
import { windowApi, type WindowSysAction } from "../api/windowApi";
import { startInteractiveWindowMove } from "../utils/interactiveWindowActions";
import type { ShellProfile, TerminalTabItem } from "../types";
import { isTabConnecting, isTabOffline } from "../utils/tabHelpers";
import {
  buildExplorerPanelItem,
  buildLaunchItems,
  buildSftpPanelItem,
  buildTabBarWindowMenu,
  type BuildLaunchItemsOpts,
  type LocalTabLaunchOpts,
} from "./launchMenus";

export {
  buildExplorerPanelItem,
  buildLaunchItems,
  buildSftpPanelItem,
  buildTabBarWindowMenu,
  type BuildLaunchItemsOpts,
  type LocalTabLaunchOpts,
};

interface BuildTabContextItemsOpts {
  t: (key: string, params?: Record<string, string | number>) => string;
  tab: TerminalTabItem;
  tabsCount: number;
  allProfiles: HostProfileSummaryDto[];
  isAppElevated: boolean;
  shellProfiles: ShellProfile[];
  defaultShellProfile: ShellProfile | null;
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
  onOpenSettings?: () => void;
  onCloseTab: (tabId: string) => void;
  onCloseOtherTabs: (tabId: string) => void;
}

function buildOpenSshEntry(
  t: (key: string, params?: Record<string, string | number>) => string,
  profile: HostProfileSummaryDto,
  onConnectHost: (host: HostProfileSummaryDto) => void
): ContextMenuEntry {
  return {
    id: "tab-ssh-open",
    label: t("ctx.ssh_open_tab"),
    icon: <Server className="h-3.5 w-3.5 text-ct-success-fg" />,
    onSelect: () => onConnectHost(profile),
  };
}

function buildOpenSftpEntry(
  t: (key: string, params?: Record<string, string | number>) => string,
  profile: HostProfileSummaryDto,
  onOpenSftp: (host: HostProfileSummaryDto) => void
): ContextMenuEntry {
  return {
    id: "tab-sftp-separate",
    label: t("ctx.sftp_open_tab"),
    icon: <FolderSync className="h-3.5 w-3.5 text-ct-success-fg" />,
    onSelect: () => onOpenSftp(profile),
  };
}

export function buildTabContextItems({
  t,
  tab,
  tabsCount,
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
  onCloseTab,
  onCloseOtherTabs,
}: BuildTabContextItemsOpts): ContextMenuEntry[] {
  const isEditor = tab.tabKind === "editor";
  const isSettings = tab.tabKind === "settings";
  const isExplorer = tab.tabKind === "explorer";
  const isRemoteEditor = isEditor && tab.editorFile?.kind === "remote";
  const isLocal = !isEditor && !isSettings && !isExplorer && tab.hostId === "local";
  const isRemoteSession = !isEditor && !isSettings && !isExplorer && tab.hostId !== "local";
  const connecting = isTabConnecting(tab);
  const kb = useSettingsStore.getState().settings.keybindings;
  const hostProfile =
    isRemoteEditor || isRemoteSession
      ? allProfiles.find((p) => p.id === tab.hostId)
      : undefined;

  const items: ContextMenuEntry[] = [];

  if (isSettings) {
    items.push({
      id: "tab-find",
      label: t("ctx.find"),
      icon: <Search className="h-3.5 w-3.5 text-ct-accent-fg" />,
      shortcut: "Ctrl+F",
      onSelect: () => onFindInTab(tab.tabId),
    });
  } else if (isExplorer) {
    items.push(
      {
        id: "tab-duplicate",
        label: t("ctx.duplicate_tab"),
        icon: <CopyPlus className="h-3.5 w-3.5" />,
        shortcut: getShortcutChord("duplicateTab", kb),
        onSelect: () => onDuplicateTab(tab),
      },
      {
        id: "tab-find",
        label: t("ctx.find"),
        icon: <Search className="h-3.5 w-3.5 text-ct-accent-fg" />,
        shortcut: "Ctrl+F",
        onSelect: () => onFindInTab(tab.tabId),
      }
    );
    if (tab.initialCwd) {
      const cwdToUse = tab.initialCwd;
      items.push({
        id: "tab-copy-path",
        label: t("ctx.sftp_copy_path"),
        icon: <Copy className="h-3.5 w-3.5" />,
        onSelect: () => void copyText(cwdToUse),
      });
      if (onOpenDirectoryInTerminal) {
        items.push({
          id: "tab-explorer-open-term",
          label: t("files.open_in_terminal"),
          icon: <Terminal className="h-3.5 w-3.5 text-ct-success-fg" />,
          onSelect: () => onOpenDirectoryInTerminal(cwdToUse),
        });
      }
    }
  } else if (isEditor) {
    items.push({
      id: "tab-find",
      label: t("ctx.find"),
      icon: <Search className="h-3.5 w-3.5 text-ct-accent-fg" />,
      shortcut: "Ctrl+F",
      onSelect: () => onFindInTab(tab.tabId),
    });
    if (tab.editorFile?.path) {
      const pathToCopy = tab.editorFile.path;
      items.push({
        id: "tab-copy-path",
        label: t("ctx.sftp_copy_path"),
        icon: <Copy className="h-3.5 w-3.5" />,
        onSelect: () => void copyText(pathToCopy),
      });
    }
    if (isRemoteEditor) {
      items.push({
        id: "tab-reconnect",
        label: t("common.reconnect"),
        icon: <RotateCw className="h-3.5 w-3.5 text-ct-accent-fg" />,
        disabled: connecting,
        onSelect: () => onReconnectTab(tab.tabId),
      });
      if (hostProfile) {
        items.push(
          buildOpenSshEntry(t, hostProfile, onConnectHost),
          buildOpenSftpEntry(t, hostProfile, onOpenSftp)
        );
      }
    }
  } else {
    items.push({
      id: "tab-duplicate",
      label: t("ctx.duplicate_tab"),
      icon: <CopyPlus className="h-3.5 w-3.5" />,
      shortcut: getShortcutChord("duplicateTab", kb),
      onSelect: () => onDuplicateTab(tab),
    });

    // Allow inline rename only for local shell tabs; SSH tabs follow their saved Host Profile name.
    if (isLocal) {
      items.push({
        id: "tab-rename",
        label: t("ctx.rename_tab"),
        icon: <Edit3 className="h-3.5 w-3.5 text-ct-accent-fg" />,
        onSelect: () => onRenameTab(tab.tabId),
      });
    }

    if (tab.tabKind !== "sftp") {
      items.push({
        id: "tab-find",
        label: t("ctx.find"),
        icon: <Search className="h-3.5 w-3.5 text-ct-accent-fg" />,
        shortcut: getShortcutChord("termFind", kb),
        onSelect: () => onFindInTab(tab.tabId),
      });
    }

    if (!isLocal || isTabOffline(tab)) {
      items.push({
        id: "tab-reconnect",
        label: t("common.reconnect"),
        icon: <RotateCw className="h-3.5 w-3.5 text-ct-accent-fg" />,
        disabled: connecting,
        onSelect: () => onReconnectTab(tab.tabId),
      });
    }

    if (isLocal) {
      items.push(buildExplorerPanelItem(t, "tab-explorer-split", tab, onToggleSftp));
      if (onOpenExplorer) {
        items.push({
          id: "tab-explorer-separate",
          label: t("ctx.explorer_open_tab"),
          icon: <FolderOpen className="h-3.5 w-3.5 text-ct-accent-fg" />,
          onSelect: () => onOpenExplorer(tab.initialCwd),
        });
      }
    } else if (isRemoteSession && tab.tabKind !== "sftp") {
      items.push(buildSftpPanelItem(t, "tab-sftp-split", tab, onToggleSftp));
      if (hostProfile) {
        items.push(buildOpenSftpEntry(t, hostProfile, onOpenSftp));
      }
    } else if (isRemoteSession && tab.tabKind === "sftp" && hostProfile) {
      items.push(buildOpenSshEntry(t, hostProfile, onConnectHost));
    }
  }

  const launchItems = buildLaunchItems({
    t,
    isAppElevated,
    shellProfiles,
    defaultShellProfile,
    contextShell: isLocal ? tab.shellProfile : undefined,
    onNewLocalTab,
  });

  if (launchItems.length > 0) {
    items.push({ type: "separator", id: "sep-tab-1" }, ...launchItems);
  }

  items.push({ type: "separator", id: "sep-tab-2" });

  if (onOpenSettings && !isSettings) {
    items.push({
      id: "tab-settings",
      label: t("ctx.settings"),
      icon: <SettingsIcon className="h-3.5 w-3.5 text-ct-fg-secondary" />,
      shortcut: getShortcutChord("openSettings", kb),
      onSelect: onOpenSettings,
    });
  }

  items.push({
    id: "tab-close",
    label: t("ctx.close_tab"),
    icon: <X className="h-3.5 w-3.5" />,
    shortcut: getShortcutChord("closeTab", kb),
    onSelect: () => onCloseTab(tab.tabId),
  });

  if (tabsCount > 1) {
    items.push({
      id: "tab-close-others",
      label: t("ctx.close_other_tabs"),
      icon: <XCircle className="h-3.5 w-3.5" />,
      onSelect: () => onCloseOtherTabs(tab.tabId),
    });
  }

  return items;
}

export interface BuildTabBarContextItemsOpts {
  t: (key: string, params?: Record<string, string | number>) => string;
  isMaximized: boolean;
  isFullscreen?: boolean;
  isAppElevated: boolean;
  shellProfiles: ShellProfile[];
  defaultShellProfile: ShellProfile | null;
  onNewLocalTab: (opts?: LocalTabLaunchOpts) => void;
  onOpenExplorer?: () => void;
  onOpenSettings?: () => void;
  onWindowAction: (action: WindowSysAction) => void;
}

export function buildTabBarContextItems({
  t,
  isMaximized,
  isFullscreen = false,
  isAppElevated,
  shellProfiles,
  defaultShellProfile,
  onNewLocalTab,
  onOpenExplorer,
  onOpenSettings,
  onWindowAction,
}: BuildTabBarContextItemsOpts): ContextMenuEntry[] {
  const items: ContextMenuEntry[] = [];
  const launchItems = buildLaunchItems({
    t,
    isAppElevated,
    shellProfiles,
    defaultShellProfile,
    onNewLocalTab,
  });
  if (launchItems.length > 0) {
    items.push(...launchItems);
  }
  if (onOpenExplorer) {
    items.push({
      id: "tabbar-explorer",
      label: t("ctx.explorer_open_tab"),
      icon: <FolderOpen className="h-3.5 w-3.5 text-ct-accent-fg" />,
      onSelect: onOpenExplorer,
    });
  }
  if (onOpenSettings) {
    const kb = useSettingsStore.getState().settings.keybindings;
    items.push({
      id: "tabbar-settings",
      label: t("ctx.settings"),
      icon: <SettingsIcon className="h-3.5 w-3.5 text-ct-fg-secondary" />,
      shortcut: getShortcutChord("openSettings", kb),
      onSelect: onOpenSettings,
    });
  }
  if (items.length > 0) {
    items.push({ type: "separator", id: "sep-tabbar-win" });
  }
  items.push(...buildTabBarWindowMenu(t, isMaximized, onWindowAction, isFullscreen));
  return items;
}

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
  onOpenSettings?: () => void;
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
    onOpenSettings,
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
          onCloseTab,
          onCloseOtherTabs,
        }),
      });
    },
    [
      allProfiles,
      defaultShellProfile,
      isAppElevated,
      onCloseOtherTabs,
      onCloseTab,
      onConnectHost,
      onDuplicateTab,
      onFindInTab,
      onNewLocalTab,
      onOpenDirectoryInTerminal,
      onOpenExplorer,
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
