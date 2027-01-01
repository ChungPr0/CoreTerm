import React, { Suspense, lazy, useRef } from "react";
import { LOCAL_HOST_ID, SFTP_SPLIT_RATIO_DEFAULT } from "@/shared/defaults";
import { useI18n } from "@/shared/i18n";
import type {
  SftpConflictPolicy,
  SftpConnectionState,
  TerminalTabItem,
} from "@/shared/types/ipc";
import { SplitDivider, type ContextMenuEntry } from "@/shared/ui";
import { useTabsStore } from "@/modules/workspace";
import { buildSftpSplitDividerMenu } from "../menus/sftpMenus";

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
  onToggleSftpSplit,
  onOpenInTerminal,
  onOpenLocalInTerminalTab,
  onOpenExplorerTab,
  onShowMenu,
  onConfirmDelete,
  onModalChange,
  onSftpState,
  onOpenSftpTab,
  onOpenSshTab,
  onOpenSettings,
  onCloseTab,
}) => {
  const { t } = useI18n();
  const splitContainerRef = useRef<HTMLDivElement>(null);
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
      ref={splitContainerRef}
      style={{ display: isActive ? "flex" : "none" }}
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-ct-app"
    >
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {terminal}
      </div>

      {sftpOpen && (
        <SplitDivider
          orientation="horizontal"
          onDragStart={() => {
            const rect = splitContainerRef.current?.getBoundingClientRect();
            if (!rect || rect.height <= 0) return;
            return (ev) => {
              const clamped = Math.min(
                0.75,
                Math.max(0.25, (rect.bottom - ev.clientY) / rect.height)
              );
              useTabsStore.getState().resizeSftpSplit(tab.tabId, clamped);
            };
          }}
          onReset={resetSplitRatio}
          onContextMenu={(e) => {
            onShowMenu(
              e.clientX,
              e.clientY,
              buildSftpSplitDividerMenu({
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
        />
      )}

      {sftpOpen && (
        <div
          style={{
            height: `${Math.round(ratio * 1000) / 10}%`,
          }}
          className="flex min-h-0 shrink-0 flex-col overflow-hidden"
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
