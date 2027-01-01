import {
  Copy,
  CopyPlus,
  Pencil,
  Plug,
  RotateCw,
  Search,
  Settings as SettingsIcon,
  Terminal,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import type { ContextMenuEntry } from "@/shared/ui";
import { copyText } from "@/shared/utils/clipboard";
import { getShortcutChord } from "@/shared/utils/shortcuts";
import type { HostProfileSummaryDto } from "@/modules/hosts";
import { useSettingsStore } from "@/modules/settings";
import type { WindowSysAction } from "../api/windowApi";
import { useTabsStore } from "../hooks/useTabsStore";
import type { ShellProfile, TerminalTabItem } from "../types";
import {
  isLocalTerminalTab,
  isRemoteHostTab,
  isTabConnecting,
  isTabOffline,
} from "../utils/tabHelpers";
import {
  buildExplorerPanelItem,
  buildLaunchItems,
  buildOpenExplorerMenuEntry,
  buildOpenSftpMenuEntry,
  buildOpenSshMenuEntry,
  buildSftpPanelItem,
  buildTabBarWindowMenu,
  type BuildLaunchItemsOpts,
  type LocalTabLaunchOpts,
} from "./launchMenus";
import { useTabMenus } from "./useTabMenus";

export {
  buildExplorerPanelItem,
  buildLaunchItems,
  buildOpenExplorerMenuEntry,
  buildOpenSftpMenuEntry,
  buildOpenSshMenuEntry,
  buildSftpPanelItem,
  buildTabBarWindowMenu,
  useTabMenus,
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
  onOpenMcpSettings?: () => void;
  onClearMcpActivity?: () => void;
  hasMcpActivity?: boolean;
  onCloseTab: (tabId: string) => void;
  onCloseOtherTabs: (tabId: string) => void;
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
  onOpenMcpSettings,
  onClearMcpActivity,
  hasMcpActivity = false,
  onCloseTab,
  onCloseOtherTabs,
}: BuildTabContextItemsOpts): ContextMenuEntry[] {
  const isEditor = tab.tabKind === "editor";
  const isSettings = tab.tabKind === "settings";
  const isMcp = tab.tabKind === "mcp";
  const isExplorer = tab.tabKind === "explorer";
  const isRemoteEditor = isEditor && tab.editorFile?.kind === "remote";
  const isLocal = isLocalTerminalTab(tab);
  const isRemoteSession = isRemoteHostTab(tab);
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
  } else if (isMcp) {
    items.push({
      id: "tab-find",
      label: t("ctx.find"),
      icon: <Search className="h-3.5 w-3.5 text-ct-accent-fg" />,
      shortcut: "Ctrl+F",
      onSelect: () => onFindInTab(tab.tabId),
    });
    if (onOpenMcpSettings) {
      items.push({
        id: "tab-mcp-settings",
        label: t("mcp.drawer_open_settings"),
        icon: <SettingsIcon className="h-3.5 w-3.5 text-ct-fg-secondary" />,
        onSelect: onOpenMcpSettings,
      });
    }
    if (onClearMcpActivity) {
      items.push({
        id: "tab-mcp-clear",
        label: t("mcp.drawer_clear_history"),
        icon: <Trash2 className="h-3.5 w-3.5" />,
        danger: true,
        disabled: !hasMcpActivity,
        onSelect: onClearMcpActivity,
      });
    }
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
          buildOpenSshMenuEntry(t, "tab-ssh-open", () => onConnectHost(hostProfile)),
          buildOpenSftpMenuEntry(t, "tab-sftp-separate", () => onOpenSftp(hostProfile))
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
        icon: <Pencil className="h-3.5 w-3.5 text-ct-accent-fg" />,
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
        items.push(
          buildOpenExplorerMenuEntry(t, "tab-explorer-separate", () =>
            onOpenExplorer(tab.initialCwd)
          )
        );
      }
    } else if (isRemoteSession && tab.tabKind !== "sftp") {
      items.push(buildSftpPanelItem(t, "tab-sftp-split", tab, onToggleSftp));
      if (hostProfile) {
        items.push(
          buildOpenSftpMenuEntry(t, "tab-sftp-separate", () => onOpenSftp(hostProfile))
        );
      }
    } else if (isRemoteSession && tab.tabKind === "sftp" && hostProfile) {
      items.push(
        buildOpenSshMenuEntry(t, "tab-ssh-open", () => onConnectHost(hostProfile))
      );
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

  if (onOpenSettings && !isSettings && !isMcp) {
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
  onOpenMcp?: () => void;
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
  onOpenMcp,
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
    items.push(buildOpenExplorerMenuEntry(t, "tabbar-explorer", onOpenExplorer));
  }
  const { tabs, activeTabId } = useTabsStore.getState();
  const activeTabKind = tabs.find((item) => item.tabId === activeTabId)?.tabKind;
  if (onOpenMcp && activeTabKind !== "mcp") {
    items.push({
      id: "tabbar-mcp",
      label: t("ctx.mcp_open_tab"),
      icon: <Plug className="h-3.5 w-3.5 text-ct-accent-fg" />,
      onSelect: onOpenMcp,
    });
  }
  if (onOpenSettings && activeTabKind !== "settings") {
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
