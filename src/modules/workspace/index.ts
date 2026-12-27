export { DEFAULT_HOST_GROUP, LOCAL_HOST_ID } from "@/shared/defaults";
export { windowApi } from "./api/windowApi";
export {
  sftpToTabState,
  isTerminalTab,
  isLocalTerminalTab,
  isRemoteHostTab,
  isTabConnecting,
  isTabOffline,
  createLocalTab,
  DEFAULT_LOCAL_SHELL,
} from "./utils/tabHelpers";
export {
  planWindowClose,
  type WindowCloseDecision,
} from "./utils/tabsStoreHelpers";
export { useTabsStore, type TabDisposeCallback } from "./hooks/useTabsStore";
export { useTabDrag } from "./hooks/useTabDrag";
export {
  useTabMenus,
  buildExplorerPanelItem,
  buildLaunchItems,
  buildOpenExplorerMenuEntry,
  buildOpenSftpMenuEntry,
  buildOpenSshMenuEntry,
  buildSftpPanelItem,
  buildTabBarContextItems,
  buildTabBarWindowMenu,
  buildTabContextItems,
  type BuildLaunchItemsOpts,
  type BuildTabBarContextItemsOpts,
  type LocalTabLaunchOpts,
} from "./menus/tabMenus";
export { useGlobalContextMenu } from "./menus/globalMenus";
export { TabBar } from "./components/TabBar";
export { TabItem } from "./components/TabItem";
export { NewTabDropdown } from "./components/NewTabDropdown";
export { WindowCaptionControls } from "./components/WindowCaptionControls";
export { CommandPalette } from "./components/CommandPalette";
export type {
  AppStatusDto,
  ConflictStrategy,
  PortForwardStatusDto,
  SessionState,
  SftpConnectionState,
  ShellKind,
  ShellProfile,
  TerminalTabItem,
} from "./types";
