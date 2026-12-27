import React from "react";
import type { MenuState } from "@/shared/ui";
import type { SettingsCategoryId, ShellProfile } from "@/shared/types/ipc";
import { useHostMenus, type useHostProfiles } from "@/modules/hosts";
import { useTerminalMenus, type useWorkspaceSessions } from "@/modules/terminal";
import { useGlobalContextMenu, useTabMenus, useTabsStore } from "@/modules/workspace";
import type { useWindowLifecycle } from "./useWindowLifecycle";

interface UseAppMenusOpts {
  t: (key: string, params?: Record<string, string | number>) => string;
  hosts: ReturnType<typeof useHostProfiles>;
  sessions: ReturnType<typeof useWorkspaceSessions>;
  lifecycle: ReturnType<typeof useWindowLifecycle>;
  isAppElevated: boolean;
  shellProfiles: ShellProfile[];
  defaultShellProfile: ShellProfile | null;
  setContextMenu: React.Dispatch<React.SetStateAction<MenuState | null>>;
  onFindInTab: (tabId: string) => void;
  onFocusTerminal: () => void;
  onOpenVault: () => void;
  onOpenMcp?: () => void;
  onOpenSettings: (section?: SettingsCategoryId) => void;
  onClearMcpActivity: () => void;
  hasMcpActivity: boolean;
  onOpenPalette: () => void;
  onDismissSidebar: () => void;
}

export function useAppMenus(opts: UseAppMenusOpts) {
  const { hosts, sessions, lifecycle } = opts;
  const openGeneralSettings = () => opts.onOpenSettings();

  const terminalMenus = useTerminalMenus({
    t: opts.t,
    isAppElevated: opts.isAppElevated,
    shellProfiles: opts.shellProfiles,
    defaultShellProfile: opts.defaultShellProfile,
    allProfiles: hosts.allProfiles,
    setContextMenu: opts.setContextMenu,
    onNewLocalTab: sessions.newLocalTab,
    onFindInTab: opts.onFindInTab,
    onReconnectTab: (id) => sessions.reconnectTab(id),
    onToggleSftp: (id) => sessions.toggleSftpSplit(id),
    onOpenSftp: sessions.openSftpTab,
    onOpenExplorer: sessions.openExplorerTab,
    onOpenSettings: openGeneralSettings,
    onCloseTab: sessions.closeTabById,
    isFullscreen: lifecycle.isFullscreen,
    onExitFullscreen: lifecycle.toggleFullscreen,
  });

  const tabMenus = useTabMenus({
    t: opts.t,
    tabs: sessions.tabs,
    allProfiles: hosts.allProfiles,
    isAppElevated: opts.isAppElevated,
    shellProfiles: opts.shellProfiles,
    defaultShellProfile: opts.defaultShellProfile,
    setContextMenu: opts.setContextMenu,
    onNewLocalTab: sessions.newLocalTab,
    onRenameTab: sessions.startRenamingTab,
    onFindInTab: opts.onFindInTab,
    onReconnectTab: (id) => sessions.reconnectTab(id),
    onToggleSftp: (id) => sessions.toggleSftpSplit(id),
    onOpenSftp: sessions.openSftpTab,
    onOpenExplorer: sessions.openExplorerTab,
    onOpenDirectoryInTerminal: (dir) => {
      useTabsStore.getState().openDirectoryInTab(dir);
      opts.onFocusTerminal();
    },
    onConnectHost: (h) => void sessions.connectHost(h),
    onDuplicateTab: sessions.duplicateTab,
    onOpenMcp: opts.onOpenMcp,
    onOpenSettings: openGeneralSettings,
    onOpenMcpSettings: () => opts.onOpenSettings("mcp"),
    onClearMcpActivity: opts.onClearMcpActivity,
    hasMcpActivity: opts.hasMcpActivity,
    onCloseTab: sessions.closeTabById,
    onCloseOtherTabs: lifecycle.requestCloseOtherTabs,
    onRequestCloseWindow: lifecycle.requestCloseWindow,
    onWindowStateChange: lifecycle.syncWindowState,
  });

  const hostMenus = useHostMenus({
    t: opts.t,
    setContextMenu: opts.setContextMenu,
    onConnectHost: (h) => void sessions.connectHost(h),
    onOpenSftp: sessions.openSftpTab,
    onEditHost: (id) => void hosts.editHost(id),
    onDuplicateHost: (h) => void hosts.duplicateHost(h),
    onDeleteHost: hosts.requestDeleteHost,
    onNewHost: hosts.openNewHost,
    onOpenGroupModal: () => hosts.setIsGroupModalOpen(true),
    onDeleteGroup: hosts.requestDeleteGroup,
    onOpenExplorer: () => sessions.openExplorerTab(),
    onOpenVault: opts.onOpenVault,
    onOpenSettings: openGeneralSettings,
    onDismissSidebar: opts.onDismissSidebar,
  });

  useGlobalContextMenu({
    t: opts.t,
    isAppElevated: opts.isAppElevated,
    isFullscreen: lifecycle.isFullscreen,
    shellProfiles: opts.shellProfiles,
    defaultShellProfile: opts.defaultShellProfile,
    setContextMenu: opts.setContextMenu,
    onNewLocalTab: sessions.newLocalTab,
    onNewHost: hosts.openNewHost,
    onOpenExplorer: () => sessions.openExplorerTab(),
    onOpenMcp: opts.onOpenMcp,
    onOpenPalette: opts.onOpenPalette,
    onOpenSettings: openGeneralSettings,
    onExitFullscreen: lifecycle.toggleFullscreen,
  });

  return {
    ...terminalMenus,
    ...tabMenus,
    ...hostMenus,
  };
}
