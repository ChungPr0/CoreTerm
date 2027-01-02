import React, { Suspense, lazy, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { UI_Z_INDEX } from "@/shared/defaults";
import type { SettingsCategoryId } from "@/shared/types/ipc";
import { useI18n } from "@/shared/i18n";
import { useGlobalShortcuts } from "@/shared/hooks/useGlobalShortcuts";
import { useAlert, useContextMenu } from "@/shared/ui";
import { setElementInert } from "@/shared/utils/focusTrap";
import { HostSidebar, useHostProfiles, type DeletePromptState, type HostFullConfigDto } from "@/modules/hosts";
import { McpApprovalModal, useMcpEvents, useMcpStore, useMcpTabBridge } from "@/modules/mcp";
import { useSettingsStore } from "@/modules/settings";
import { mergeShells, resolveDefaultShell, useShellsStore, useWorkspaceSessions } from "@/modules/terminal";
import { UpdateModal, useAutoUpdateCheck, useUpdaterStore } from "@/modules/updater";
import { DEFAULT_HOST_GROUP, isTerminalTab, TabBar, useTabsStore } from "@/modules/workspace";
import { APP_PRELOADERS, AppModals } from "./AppModals";
import { useAppBootstrap } from "./useAppBootstrap";
import { useAppMenus } from "./useAppMenus";
import { useShellActions } from "./useShellActions";
import { useWindowLifecycle } from "./useWindowLifecycle";
import { WORKSPACE_PANE_PRELOADERS, WorkspacePanes } from "./WorkspacePanes";

const loadContextMenu = () => import("@/shared/ui/ContextMenu");
const ContextMenu = lazy(() => loadContextMenu().then((m) => ({ default: m.ContextMenu })));
const PRELOADERS = [...APP_PRELOADERS, ...WORKSPACE_PANE_PRELOADERS, loadContextMenu];

export const App: React.FC = () => {
  const { t } = useI18n();
  useMcpTabBridge();
  useMcpEvents();
  const mcpStatus = useMcpStore((s) => s.status);
  const mcpActivityCount = useMcpStore((s) => s.activity.length);
  const clearMcpActivity = useMcpStore((s) => s.clearActivity);
  const mcpPendingApprovals = useMcpStore((s) => s.pendingApprovals);
  const resolveMcpApproval = useMcpStore((s) => s.resolveApproval);
  const alert = useAlert();
  const { menu: contextMenu, setMenu: setContextMenu, openMenu, closeMenu } = useContextMenu();

  const settings = useSettingsStore((s) => s.settings);
  const addCustomShell = useSettingsStore((s) => s.addCustomShell);
  const detectedShells = useShellsStore((s) => s.shells);
  const isShellsLoaded = useShellsStore((s) => s.isLoaded);
  const isAppElevated = useTabsStore((s) => s.isAppElevated);
  const isUpdateModalOpen = useUpdaterStore((s) => s.isModalOpen);

  const shellProfiles = useMemo(
    () => mergeShells(detectedShells, settings.customShells),
    [detectedShells, settings.customShells]
  );
  const defaultShellProfile = useMemo(
    () =>
      !isShellsLoaded && settings.defaultShellProfile
        ? settings.defaultShellProfile
        : resolveDefaultShell(shellProfiles, settings.defaultShellId),
    [isShellsLoaded, shellProfiles, settings.defaultShellId, settings.defaultShellProfile]
  );

  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [focusToken, setFocusToken] = useState(0);
  const [isVaultOpen, setIsVaultOpen] = useState(false);
  const [keysVersion, setKeysVersion] = useState(0);
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const [deletePrompt, setDeletePrompt] = useState<DeletePromptState | null>(null);
  const [findSignal, setFindSignal] = useState<{ tabId: string; seq: number } | null>(null);

  const focusTerminal = useCallback(() => setFocusToken((n) => n + 1), []);
  const dismissSidebar = useCallback(() => {
    setIsSidebarOpen(false);
    focusTerminal();
  }, [focusTerminal]);
  const toggleSidebar = useCallback(() => {
    setIsSidebarOpen((open) => {
      if (open) focusTerminal();
      return !open;
    });
  }, [focusTerminal]);

  useAutoUpdateCheck(settings.updateMode);
  const hosts = useHostProfiles({ t, onError: alert.error, onRequestDelete: setDeletePrompt });

  const exitActionsRef = useRef({ finishWindowExit: () => {}, resetPendingExit: () => {} });
  const dismissExternalOverlays = useCallback(() => {
    exitActionsRef.current.resetPendingExit();
    setIsSidebarOpen(false);
    setIsPaletteOpen(false);
    setIsVaultOpen(false);
    useUpdaterStore.getState().closeModal();
    setDeletePrompt(null);
    closeMenu();
    hosts.setIsHostModalOpen(false);
    hosts.setIsGroupModalOpen(false);
  }, [closeMenu, hosts]);

  const sessions = useWorkspaceSessions({
    isAppElevated,
    defaultShellProfile,
    allProfiles: hosts.allProfiles,
    t,
    onError: alert.error,
    onDismissSidebar: () => setIsSidebarOpen(false),
    onFocusTerminal: focusTerminal,
    onHostUpdated: () => void hosts.loadProfiles(),
    onExitWindow: () => exitActionsRef.current.finishWindowExit(),
  });

  const { hasNativeBorder, isSecondaryWindow, presentWindow, resetPresented, setSnapshotTrackingReady } =
    useAppBootstrap({
      preloaders: PRELOADERS,
      localHostLabel: t("files.local_pane"),
      onFocusTerminal: focusTerminal,
      onOpenDirectory: () => {
        dismissExternalOverlays();
        focusTerminal();
      },
      onOpenFile: dismissExternalOverlays,
      onOpenNewTab: () => {
        dismissExternalOverlays();
        sessions.newLocalTab();
        focusTerminal();
      },
    });

  const lifecycle = useWindowLifecycle({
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
    onFocusTerminal: focusTerminal,
    onError: alert.error,
  });
  exitActionsRef.current = {
    finishWindowExit: lifecycle.finishWindowExit,
    resetPendingExit: lifecycle.resetPendingExit,
  };

  const openSettings = useCallback(
    (section?: SettingsCategoryId) => {
      setIsSidebarOpen(false);
      setIsPaletteOpen(false);
      closeMenu();
      sessions.openSettingsTab(section);
    },
    [closeMenu, sessions]
  );

  const openMcp = useCallback(() => {
    setIsSidebarOpen(false);
    setIsPaletteOpen(false);
    closeMenu();
    sessions.openMcpTab();
  }, [closeMenu, sessions]);

  const hasTopLevelModal =
    hosts.isHostModalOpen ||
    isVaultOpen ||
    isUpdateModalOpen ||
    mcpPendingApprovals.length > 0 ||
    hosts.isGroupModalOpen ||
    !!sessions.authPrompt ||
    !!sessions.hostKeyPrompt ||
    sessions.portConflicts.length > 0 ||
    !!deletePrompt ||
    !!lifecycle.closeTabsPrompt ||
    isPaletteOpen;

  const hasTabModal = Object.values(sessions.sftpModalByTab).some(Boolean);
  const hasBlockingModal = hasTopLevelModal || hasTabModal;
  const hasModalOpen = hasBlockingModal || isPaletteOpen;
  const suppressFocus =
    hasModalOpen || isSidebarOpen || !!contextMenu || !!sessions.renamingTabId;
  const workspacePanesRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    setElementInert(workspacePanesRef.current, !hasTabModal && (hasTopLevelModal || isSidebarOpen));
  }, [hasTabModal, hasTopLevelModal, isSidebarOpen]);

  const triggerFindInTab = useCallback(
    (explicitTabId?: string) => {
      const targetId = explicitTabId ?? sessions.activeTabId;
      if (!targetId) return;
      const targetTab = sessions.tabs.find((item) => item.tabId === targetId);
      if (!targetTab || targetTab.tabKind === "sftp") return;
      if (targetId !== sessions.activeTabId) sessions.selectTab(targetId);
      setFindSignal((prev) => ({ tabId: targetId, seq: (prev?.seq ?? 0) + 1 }));
    },
    [sessions]
  );

  const cycleTab = useCallback(
    (delta: 1 | -1) => {
      const list = sessions.tabs;
      if (list.length <= 1) return;
      const curIdx = list.findIndex((item) => item.tabId === sessions.activeTabId);
      sessions.selectTab(list[((curIdx >= 0 ? curIdx : 0) + delta + list.length) % list.length].tabId);
    },
    [sessions]
  );

  useGlobalShortcuts({
    hasBlockingModal,
    hasAnyModal: hasModalOpen,
    isSidebarOpen,
    hasContextMenu: !!contextMenu,
    keybindings: settings.keybindings,
    onTogglePalette: () => setIsPaletteOpen((v) => !v),
    onNewLocalTab: sessions.newLocalTab,
    onDuplicateActiveTab: () => {
      const activeTab = sessions.tabs.find((item) => item.tabId === sessions.activeTabId);
      if (activeTab) sessions.duplicateTab(activeTab);
    },
    onCloseActiveTab: () => {
      if (sessions.activeTabId) sessions.closeTabById(sessions.activeTabId);
    },
    onNextTab: () => cycleTab(1),
    onPrevTab: () => cycleTab(-1),
    onToggleSidebar: toggleSidebar,
    onToggleSftpSplit: () => {
      const activeTab = sessions.tabs.find((item) => item.tabId === sessions.activeTabId);
      if (activeTab && isTerminalTab(activeTab)) sessions.toggleSftpSplit(activeTab.tabId);
    },
    onFindInTerminal: () => triggerFindInTab(),
    onOpenSettings: () => openSettings(),
    onToggleFullscreen: lifecycle.toggleFullscreen,
    onCloseContextMenu: closeMenu,
    onDismissSidebar: dismissSidebar,
  });

  const requestSftpDelete = useCallback(
    (opts: { title: string; message: string; onConfirm: () => Promise<void> }) => {
      setDeletePrompt({
        title: opts.title,
        itemName: opts.message,
        noteTone: "danger",
        confirmLabel: t("common.delete"),
        onConfirm: opts.onConfirm,
      });
    },
    [t]
  );

  const menus = useAppMenus({
    t,
    hosts,
    sessions,
    lifecycle,
    isAppElevated,
    shellProfiles,
    defaultShellProfile,
    setContextMenu,
    onFindInTab: triggerFindInTab,
    onFocusTerminal: focusTerminal,
    onOpenVault: () => setIsVaultOpen(true),
    onOpenMcp: mcpStatus?.enabled ? openMcp : undefined,
    onOpenSettings: openSettings,
    onClearMcpActivity: () => void clearMcpActivity(),
    hasMcpActivity: mcpActivityCount > 0,
    onOpenPalette: () => setIsPaletteOpen(true),
    onDismissSidebar: dismissSidebar,
  });

  const handleHostSaved = async (saved: HostFullConfigDto) => {
    await hosts.loadProfiles();
    sessions.syncHostConfigInTabs(saved);
  };

  const { rescanShells, pickShellForTab } = useShellActions({
    t,
    settings,
    shellProfiles,
    defaultShellProfile,
    addCustomShell,
    switchTabShell: sessions.switchTabShell,
    reconnectTab: sessions.reconnectTab,
    onError: alert.error,
  });

  const tabBarNode = (
    <TabBar
      tabs={sessions.tabs}
      activeTabId={sessions.activeTabId}
      renamingTabId={sessions.renamingTabId}
      isAppElevated={isAppElevated}
      isFullscreen={lifecycle.isFullscreen}
      isMaximized={lifecycle.isMaximized}
      showAdminShield={settings.showAdminShield}
      tabWidthMode={settings.tabWidthMode}
      keybindings={settings.keybindings}
      isModalOpen={hasModalOpen}
      isContextMenuOpen={!!contextMenu}
      shellProfiles={shellProfiles}
      defaultShellProfile={defaultShellProfile}
      profiles={hosts.allProfiles}
      onToggleSidebar={toggleSidebar}
      onSelectTab={sessions.selectTab}
      onBlankSpaceClick={dismissSidebar}
      onCloseTab={sessions.handleCloseTab}
      onReconnectTab={sessions.reconnectTab}
      onToggleSftp={sessions.toggleSftpSplit}
      onReorderTab={sessions.reorderTab}
      onCommitRenameTab={sessions.renameTab}
      onCancelRenameTab={sessions.cancelRenamingTab}
      onNewTab={sessions.newLocalTab}
      onRescan={() => rescanShells()}
      onConnectProfile={sessions.connectHost}
      onCreateNewHost={() => hosts.openNewHost(DEFAULT_HOST_GROUP)}
      onOpenExplorer={() => sessions.openExplorerTab()}
      onOpenMcp={openMcp}
      onOpenPalette={() => setIsPaletteOpen(true)}
      onOpenSettings={openSettings}
      onToggleMaximize={lifecycle.toggleMaximize}
      onExitFullscreen={lifecycle.toggleFullscreen}
      onCloseWindow={lifecycle.requestCloseWindow}
      onContextMenuTab={menus.openTabMenu}
      onContextMenuTabBar={menus.openTabBarMenu}
      onShowMenu={openMenu}
    />
  );

  return (
    <div
      className={`relative flex h-full w-full flex-col overflow-hidden bg-ct-app text-ct-fg ${
        hasNativeBorder || lifecycle.isFullscreen || lifecycle.isMaximized
          ? ""
          : "border border-ct-border"
      }`}
    >
      {!lifecycle.hideStaticTabBar && tabBarNode}

      {lifecycle.hideStaticTabBar && !lifecycle.fullscreenBarPeek && !hasModalOpen && (
        <div
          onMouseEnter={() => lifecycle.setFullscreenBarPeek(true)}
          className={`fixed top-0 left-0 right-0 ${UI_Z_INDEX.popover} h-1.5`}
        />
      )}

      {lifecycle.hideStaticTabBar && lifecycle.fullscreenBarPeek && (
        <div
          onMouseLeave={() => {
            if (!contextMenu && !sessions.renamingTabId) lifecycle.setFullscreenBarPeek(false);
          }}
          className={`fixed top-0 left-0 right-0 ${UI_Z_INDEX.fullscreenTabBar} shadow-ct-popover`}
        >
          {tabBarNode}
        </div>
      )}

      <div className="relative z-10 flex min-h-0 flex-1 flex-col overflow-hidden">
        <div ref={workspacePanesRef} className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          <WorkspacePanes
            sessions={sessions}
            allProfiles={hosts.allProfiles}
            shellProfiles={shellProfiles}
            settings={settings}
            focusToken={focusToken}
            findSignal={findSignal}
            suppressFocus={suppressFocus}
            hasModalOpen={hasModalOpen}
            hasTopLevelModal={hasTopLevelModal}
            presentWindow={presentWindow}
            openMenu={openMenu}
            openSettings={openSettings}
            onOpenVault={() => setIsVaultOpen(true)}
            onOpenSidebar={() => setIsSidebarOpen(true)}
            onFocusTerminal={focusTerminal}
            onEditorForceClose={lifecycle.handleEditorForceClose}
            onCancelPendingWindowClose={lifecycle.cancelPendingWindowClose}
            onRequestSftpDelete={requestSftpDelete}
            pickShellForTab={pickShellForTab}
            rescanShells={rescanShells}
            openTerminalMenu={menus.openTerminalMenu}
            openBannerMenu={menus.openBannerMenu}
          />
        </div>

        <HostSidebar
          isOpen={isSidebarOpen}
          isModalOpen={hasModalOpen}
          onClose={dismissSidebar}
          profiles={hosts.filteredProfiles}
          groups={hosts.dbGroups}
          isFiltering={Boolean(hosts.searchQuery.trim() || hosts.selectedTag)}
          allTags={hosts.allTags}
          selectedTag={hosts.selectedTag}
          onSelectTag={hosts.setSelectedTag}
          searchQuery={hosts.searchQuery}
          onSearchChange={hosts.setSearchQuery}
          onConnectHost={sessions.connectHost}
          onOpenSftp={sessions.openSftpTab}
          onCreateNew={() => hosts.openNewHost(DEFAULT_HOST_GROUP)}
          onOpenExplorer={() => sessions.openExplorerTab()}
          onOpenVault={() => setIsVaultOpen(true)}
          onOpenSettings={() => openSettings()}
          onEditHost={hosts.editHost}
          onDuplicateHost={hosts.duplicateHost}
          onDeleteHost={hosts.requestDeleteHost}
          onMoveHostToGroup={hosts.moveHostToGroup}
          onReorderGroups={hosts.reorderGroups}
          onContextMenuHost={menus.openHostMenu}
          onContextMenuGroup={menus.openGroupMenu}
          onContextMenuSidebar={menus.openSidebarMenu}
        />

        <AppModals
          hosts={hosts}
          sessions={sessions}
          onHostSaved={handleHostSaved}
          onKeysChanged={() => {
            setKeysVersion((v) => v + 1);
            void hosts.loadProfiles();
          }}
          isVaultOpen={isVaultOpen}
          keysVersion={keysVersion}
          onOpenVault={() => setIsVaultOpen(true)}
          onCloseVault={() => setIsVaultOpen(false)}
          isAppElevated={isAppElevated}
          shellProfiles={shellProfiles}
          isPaletteOpen={isPaletteOpen}
          onClosePalette={() => setIsPaletteOpen(false)}
          onOpenMcp={mcpStatus?.enabled ? openMcp : undefined}
          onOpenSettings={() => openSettings()}
          deletePrompt={deletePrompt}
          onClearDeletePrompt={() => setDeletePrompt(null)}
          closeTabsPrompt={lifecycle.closeTabsPrompt}
          onCancelCloseTabsPrompt={lifecycle.cancelCloseTabsPrompt}
          onConfirmCloseTabsPrompt={lifecycle.confirmCloseTabsPrompt}
        />

        <UpdateModal onRequestRestartAndInstall={lifecycle.requestRestartForUpdate} />

        <McpApprovalModal
          request={mcpPendingApprovals[0] ?? null}
          queueCount={mcpPendingApprovals.length}
          onResolve={resolveMcpApproval}
        />
      </div>

      {contextMenu && (
        <Suspense fallback={null}>
          <ContextMenu x={contextMenu.x} y={contextMenu.y} items={contextMenu.items} onClose={closeMenu} />
        </Suspense>
      )}
    </div>
  );
};

export default App;
