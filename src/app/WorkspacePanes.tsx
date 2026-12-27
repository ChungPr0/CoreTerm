import React, { Suspense, lazy } from "react";
import type {
  SettingsCategoryId,
  ShellProfile,
  TerminalTabItem,
} from "@/shared/types/ipc";
import type { ContextMenuEntry } from "@/shared/ui";
import type { HostProfileSummaryDto } from "@/modules/hosts";
import type { AppSettingsValues } from "@/modules/settings";
import { SftpSplitContainer } from "@/modules/sftp";
import {
  TerminalViewport,
  type LaunchWinSize,
  type TerminalContextActions,
  type useWorkspaceSessions,
} from "@/modules/terminal";
import {
  isTerminalTab,
  LOCAL_HOST_ID,
  useTabsStore,
} from "@/modules/workspace";

const loadSettingsTabPane = () => import("@/modules/settings/components/SettingsTabPane");
const loadMcpServicesConsole = () => import("@/modules/mcp/components/McpServicesConsole");

export const WORKSPACE_PANE_PRELOADERS = [
  loadSettingsTabPane,
  loadMcpServicesConsole,
];

const FileEditorPane = lazy(() =>
  import("@/modules/editor").then((m) => ({ default: m.FileEditorPane }))
);
const SettingsTabPane = lazy(() =>
  loadSettingsTabPane().then((m) => ({ default: m.SettingsTabPane }))
);
const McpServicesConsole = lazy(() =>
  loadMcpServicesConsole().then((m) => ({ default: m.McpServicesConsole }))
);

interface WorkspacePanesProps {
  sessions: ReturnType<typeof useWorkspaceSessions>;
  allProfiles: HostProfileSummaryDto[];
  shellProfiles: ShellProfile[];
  settings: AppSettingsValues;
  focusToken: number;
  findSignal: { tabId: string; seq: number } | null;
  suppressFocus: boolean;
  hasModalOpen: boolean;
  hasTopLevelModal: boolean;
  presentWindow: (size?: Partial<LaunchWinSize>) => Promise<boolean>;
  openMenu: (x: number, y: number, items: ContextMenuEntry[]) => void;
  openSettings: (section?: SettingsCategoryId) => void;
  onOpenVault: () => void;
  onOpenSidebar: () => void;
  onFocusTerminal: () => void;
  onEditorForceClose: (tabId: string) => void;
  onCancelPendingWindowClose: () => void;
  onRequestSftpDelete: (opts: {
    title: string;
    message: string;
    onConfirm: () => Promise<void>;
  }) => void;
  pickShellForTab: (tabId: string) => Promise<void>;
  rescanShells: (tabId?: string) => Promise<void>;
  openTerminalMenu: (
    e: React.MouseEvent,
    tab: TerminalTabItem,
    actions: TerminalContextActions
  ) => void;
  openBannerMenu: (e: React.MouseEvent, tab: TerminalTabItem) => void;
}

export const WorkspacePanes: React.FC<WorkspacePanesProps> = ({
  sessions,
  allProfiles,
  shellProfiles,
  settings,
  focusToken,
  findSignal,
  suppressFocus,
  hasModalOpen,
  hasTopLevelModal,
  presentWindow,
  openMenu,
  openSettings,
  onOpenVault,
  onOpenSidebar,
  onFocusTerminal,
  onEditorForceClose,
  onCancelPendingWindowClose,
  onRequestSftpDelete,
  pickShellForTab,
  rescanShells,
  openTerminalMenu,
  openBannerMenu,
}) => (
  <>
    {sessions.stableTabs.map((tab) => {
      const isTabActive = tab.tabId === sessions.activeTabId;
      const hostProfile =
        tab.hostId !== LOCAL_HOST_ID
          ? allProfiles.find((p) => p.id === tab.hostId)
          : undefined;
      const pauseAutoReconnect =
        sessions.authPrompt?.tab_id === tab.tabId ||
        sessions.hostKeyPrompt?.tab_id === tab.tabId ||
        sessions.portConflicts.length > 0;
      const tabFindToken = findSignal?.tabId === tab.tabId ? findSignal.seq : 0;

      if (tab.tabKind === "settings") {
        return (
          <div
            key={tab.tabId}
            style={{ display: isTabActive ? "flex" : "none" }}
            className="flex min-h-0 flex-1 flex-col overflow-hidden bg-ct-editor"
          >
            <Suspense fallback={null}>
              <SettingsTabPane
                tab={tab}
                isActive={isTabActive}
                shellProfiles={shellProfiles}
                findToken={tabFindToken}
                onOpenVault={onOpenVault}
                onModalChange={sessions.handleSftpModalChange}
              />
            </Suspense>
          </div>
        );
      }

      if (tab.tabKind === "mcp") {
        return (
          <div
            key={tab.tabId}
            style={{ display: isTabActive ? "flex" : "none" }}
            className="flex min-h-0 flex-1 flex-col overflow-hidden bg-ct-app"
          >
            <Suspense fallback={null}>
              <McpServicesConsole
                isActive={isTabActive}
                findToken={tabFindToken}
                onOpenSettings={() => openSettings("mcp")}
                onShowMenu={openMenu}
              />
            </Suspense>
          </div>
        );
      }

      if (tab.tabKind === "editor" && tab.editorFile) {
        return (
          <div
            key={tab.tabId}
            style={{ display: isTabActive ? "flex" : "none" }}
            className="flex min-h-0 flex-1 flex-col overflow-hidden bg-ct-editor"
          >
            <Suspense fallback={null}>
              <FileEditorPane
                tab={tab}
                file={tab.editorFile}
                isActive={isTabActive}
                hasBlockingModal={hasModalOpen}
                hasTopLevelModal={hasTopLevelModal}
                pauseAutoReconnect={pauseAutoReconnect}
                findToken={tabFindToken}
                closeRequestToken={sessions.editorCloseSeqByTab[tab.tabId] ?? 0}
                onDirtyChange={(dirty) => sessions.setEditorDirty(tab.tabId, dirty)}
                onForceClose={() => onEditorForceClose(tab.tabId)}
                onCancelCloseRequest={onCancelPendingWindowClose}
                onShowMenu={openMenu}
                onModalChange={sessions.handleSftpModalChange}
                onSaved={() => sessions.bumpSftpRefresh(tab.hostId)}
                onOpenSettings={() => openSettings()}
                onOpenSshTab={
                  hostProfile ? () => void sessions.connectHost(hostProfile) : undefined
                }
                onOpenSftpTab={
                  hostProfile ? () => sessions.openSftpTab(hostProfile) : undefined
                }
              />
            </Suspense>
          </div>
        );
      }

      const terminalNode = isTerminalTab(tab) ? (
        <TerminalViewport
          key={tab.tabId}
          tab={tab}
          isActive={isTabActive}
          launchCols={settings.launchCols}
          launchRows={settings.launchRows}
          focusToken={focusToken}
          findToken={tabFindToken}
          suppressAutoFocus={suppressFocus}
          pauseAutoReconnect={pauseAutoReconnect}
          availableShells={shellProfiles}
          onPresentWindow={isTabActive ? presentWindow : undefined}
          onReconnect={sessions.reconnectTab}
          onSwitchShell={sessions.switchTabShell}
          onPickShell={pickShellForTab}
          onRescan={rescanShells}
          onOpenSettings={() => openSettings("shells")}
          onOpenSsh={onOpenSidebar}
          onSessionAck={sessions.handleSessionAck}
          onElevationCancelled={sessions.handleElevationCancelled}
          onModalChange={sessions.handleSftpModalChange}
          onContextMenuTerminal={openTerminalMenu}
          onContextMenuBanner={openBannerMenu}
        />
      ) : undefined;

      return (
        <SftpSplitContainer
          key={tab.tabId}
          tab={tab}
          isActive={isTabActive}
          findToken={tabFindToken}
          conflictPolicy={settings.sftpConflictPolicy}
          pauseAutoReconnect={pauseAutoReconnect}
          terminal={terminalNode}
          onStartSplitResize={sessions.startSplitResize}
          onToggleSftpSplit={sessions.toggleSftpSplit}
          onOpenInTerminal={sessions.openSftpInTerminal}
          onOpenLocalInTerminalTab={(dir) => {
            useTabsStore.getState().openDirectoryInTab(dir);
            onFocusTerminal();
          }}
          onOpenExplorerTab={sessions.openExplorerTab}
          onShowMenu={openMenu}
          onConfirmDelete={onRequestSftpDelete}
          onModalChange={sessions.handleSftpModalChange}
          onSftpState={sessions.handleSftpState}
          onOpenSftpTab={
            hostProfile ? () => sessions.openSftpTab(hostProfile) : undefined
          }
          onOpenSshTab={
            hostProfile ? () => void sessions.connectHost(hostProfile) : undefined
          }
          onOpenSettings={() => openSettings()}
          onCloseTab={sessions.closeTabById}
        />
      );
    })}
  </>
);
