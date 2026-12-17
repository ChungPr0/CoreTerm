import React, { Suspense, lazy } from "react";
import { LOCAL_HOST_ID, SFTP_SPLIT_RATIO_DEFAULT } from "@/shared/defaults";
import { useI18n } from "@/shared/i18n";
import type {
  SftpConflictPolicy,
  SftpConnectionState,
  TerminalTabItem,
} from "@/shared/types/ipc";
import type { ContextMenuEntry } from "@/shared/ui";
import { useTabsStore } from "@/modules/workspace";
import { buildSplitDividerMenu } from "../menus/sftpMenus";

const SftpPane = lazy(() =>
  import("./SftpPane").then((m) => ({ default: m.SftpPane }))
);
const LocalExplorerPane = lazy(() =>
  import("@/modules/explorer/components/LocalExplorerPane").then((m) => ({
    default: m.LocalExplorerPane,
  }))
);

interface SftpSplitContainerProps {
  tab: TerminalTabItem;
  isActive: boolean;
  findToken?: number;
  conflictPolicy: SftpConflictPolicy;
  pauseAutoReconnect?: boolean;
  terminal?: React.ReactNode;
  onStartSplitResize: (tabId: string, e: React.MouseEvent<HTMLDivElement>) => void;
  onToggleSftpSplit: (tabId: string) => void;
  onOpenInTerminal: (tabId: string, targetPath: string) => void;
  onOpenLocalInTerminalTab?: (localPath: string) => void;
  onOpenExplorerTab?: (cwd?: string) => void;
  onShowMenu: (x: number, y: number, items: ContextMenuEntry[]) => void;
  onConfirmDelete: (opts: {
    title: string;
    message: string;
    onConfirm: () => Promise<void>;
  }) => void;
  onModalChange: (tabId: string, open: boolean) => void;
  onSftpState: (tabId: string, state: SftpConnectionState) => void;
  onToggleAutoReconnect: (tabId: string, enabled: boolean) => void;
  onOpenSftpTab?: () => void;
  onOpenSshTab?: () => void;
  onOpenSettings?: () => void;
  onCloseTab?: (tabId: string) => void;
}

export const SftpSplitContainer: React.FC<SftpSplitContainerProps> = ({
  tab,
  isActive,
  findToken = 0,
  conflictPolicy,
  pauseAutoReconnect = false,
  terminal,
  onStartSplitResize,
  onToggleSftpSplit,
  onOpenInTerminal,
  onOpenLocalInTerminalTab,
  onOpenExplorerTab,
  onShowMenu,
  onConfirmDelete,
  onModalChange,
  onSftpState,
  onToggleAutoReconnect,
  onOpenSftpTab,
  onOpenSshTab,
  onOpenSettings,
  onCloseTab,
}) => {
  const { t } = useI18n();
  const isLocal = tab.hostId === LOCAL_HOST_ID;

  if (tab.tabKind === "explorer") {
    return (
      <div
        style={{ display: isActive ? "flex" : "none" }}
        className="flex min-h-0 flex-1 flex-col overflow-hidden bg-ct-app"
      >
        <Suspense fallback={null}>
          <LocalExplorerPane
            tab={tab}
            isActive={isActive}
            isVisible={isActive}
            mode="full"
            findToken={findToken}
            onOpenInTerminal={onOpenLocalInTerminalTab}
            onShowMenu={onShowMenu}
            onConfirmDelete={onConfirmDelete}
            onModalChange={onModalChange}
            onOpenSettings={onOpenSettings}
            onCloseTab={onCloseTab ? () => onCloseTab(tab.tabId) : undefined}
          />
        </Suspense>
      </div>
    );
  }

  if (tab.tabKind === "sftp") {
    return (
      <div
        style={{ display: isActive ? "flex" : "none" }}
        className="flex min-h-0 flex-1 flex-col overflow-hidden bg-ct-app"
      >
        <Suspense fallback={null}>
          <SftpPane
            tab={tab}
            isActive={isActive}
            isVisible={isActive}
            mode="full"
            conflictPolicy={conflictPolicy}
            pauseAutoReconnect={pauseAutoReconnect}
            onShowMenu={onShowMenu}
            onConfirmDelete={onConfirmDelete}
            onModalChange={onModalChange}
            onSftpState={onSftpState}
            onToggleAutoReconnect={onToggleAutoReconnect}
            onOpenSshTab={onOpenSshTab}
            onOpenSettings={onOpenSettings}
            onCloseTab={onCloseTab ? () => onCloseTab(tab.tabId) : undefined}
          />
        </Suspense>
      </div>
    );
  }

  const ratio = tab.sftpSplitRatio ?? SFTP_SPLIT_RATIO_DEFAULT;
  const sftpOpen = Boolean(tab.sftpOpen);
  const sftpVisible = isActive && sftpOpen;
  const resetSplitRatio = () =>
    useTabsStore.getState().resizeSftpSplit(tab.tabId, SFTP_SPLIT_RATIO_DEFAULT);

  return (
    <div
      style={{ display: isActive ? "flex" : "none" }}
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-ct-app"
    >
      <div
        className="flex min-h-0 flex-col overflow-hidden"
        style={sftpOpen ? { height: `calc(${Math.round((1 - ratio) * 1000) / 10}% - 3px)` } : { flex: 1 }}
      >
        {terminal}
      </div>

      {sftpOpen && (
        <div
          onMouseDown={(e) => onStartSplitResize(tab.tabId, e)}
          onDoubleClick={resetSplitRatio}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onShowMenu(
              e.clientX,
              e.clientY,
              buildSplitDividerMenu({
                t,
                onResetSplit: resetSplitRatio,
                isLocalExplorer: isLocal,
                onOpenSftpTab,
                onOpenExplorerTab: onOpenExplorerTab
                  ? () => onOpenExplorerTab(tab.initialCwd)
                  : undefined,
                onClosePanel: () => onToggleSftpSplit(tab.tabId),
              })
            );
          }}
          className="group flex h-1.5 shrink-0 cursor-row-resize items-center justify-center border-y border-ct-border bg-ct-panel transition-colors hover:border-ct-accent hover:bg-ct-accent-soft"
        >
          <div className="h-0.5 w-8 rounded-full bg-ct-border-strong group-hover:bg-ct-accent transition-colors" />
        </div>
      )}

      {sftpOpen && (
        <div
          style={{
            height: `calc(${Math.round(ratio * 1000) / 10}% - 3px)`,
          }}
          className="flex min-h-0 flex-col overflow-hidden"
        >
          <Suspense fallback={null}>
            {isLocal ? (
              <LocalExplorerPane
                tab={tab}
                isActive={isActive}
                isVisible={sftpVisible}
                mode="split"
                onOpenInTerminal={(localPath) => onOpenInTerminal(tab.tabId, localPath)}
                onOpenExplorerTab={onOpenExplorerTab}
                onShowMenu={onShowMenu}
                onConfirmDelete={onConfirmDelete}
                onModalChange={onModalChange}
                onCloseSplit={() => onToggleSftpSplit(tab.tabId)}
                onOpenSettings={onOpenSettings}
              />
            ) : (
              <SftpPane
                tab={tab}
                isActive={isActive}
                isVisible={sftpVisible}
                mode="split"
                conflictPolicy={conflictPolicy}
                pauseAutoReconnect={pauseAutoReconnect}
                onOpenInTerminal={(remotePath) => onOpenInTerminal(tab.tabId, remotePath)}
                onShowMenu={onShowMenu}
                onConfirmDelete={onConfirmDelete}
                onModalChange={onModalChange}
                onSftpState={onSftpState}
                onToggleAutoReconnect={onToggleAutoReconnect}
                onCloseSplit={() => onToggleSftpSplit(tab.tabId)}
                onOpenSftpTab={onOpenSftpTab}
                onOpenSettings={onOpenSettings}
              />
            )}
          </Suspense>
        </div>
      )}
    </div>
  );
};
