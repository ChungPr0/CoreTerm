import React, { useEffect, useRef, useState } from "react";
import { ArrowUpCircle, Loader2, Menu, Plug, PowerOff, Settings, Shield } from "lucide-react";
import { UI_Z_INDEX } from "@/shared/defaults";
import type {
  SettingsCategoryId,
  ShellProfile,
  TerminalTabItem,
} from "@/shared/types/ipc";
import type { HostProfileSummaryDto } from "@/modules/hosts";
import type { KeybindingOverrides, TabWidthMode } from "@/modules/settings";
import { useMcpStore } from "@/modules/mcp";
import { useUpdaterStore } from "@/modules/updater";
import { useI18n } from "@/shared/i18n";
import { Button, IconButton, type ContextMenuEntry } from "@/shared/ui";
import { getEditableInput } from "@/shared/utils/editableTarget";
import { getShortcutChord } from "@/shared/utils/shortcuts";
import { useTabDrag } from "../hooks/useTabDrag";
import { NewTabDropdown } from "./NewTabDropdown";
import { TabItem } from "./TabItem";
import { WindowCaptionControls } from "./WindowCaptionControls";

interface TabBarProps {
  tabs: TerminalTabItem[];
  activeTabId: string | null;
  renamingTabId?: string | null;
  isAppElevated: boolean;
  isFullscreen?: boolean;
  isMaximized?: boolean;
  showAdminShield?: boolean;
  tabWidthMode?: TabWidthMode;
  keybindings?: KeybindingOverrides;
  isModalOpen?: boolean;
  isContextMenuOpen?: boolean;
  shellProfiles: ShellProfile[];
  defaultShellProfile: ShellProfile | null;
  profiles: HostProfileSummaryDto[];
  onToggleSidebar: () => void;
  onSelectTab: (tabId: string) => void;
  onBlankSpaceClick?: () => void;
  onCloseTab: (tabId: string, e: React.MouseEvent) => void;
  onReconnectTab: (tabId: string, e: React.MouseEvent) => void;
  onToggleSftp?: (tabId: string, e: React.MouseEvent) => void;
  onReorderTab: (tabId: string, toIndex: number) => void;
  onCommitRenameTab?: (tabId: string, title: string) => void;
  onCancelRenameTab?: () => void;
  onNewTab: (opts?: { profile?: ShellProfile; asAdmin?: boolean }) => void;
  onRescan?: () => Promise<void> | void;
  onConnectProfile: (host: HostProfileSummaryDto) => void;
  onCreateNewHost: () => void;
  onOpenExplorer?: () => void;
  onOpenMcp?: () => void;
  onOpenPalette: () => void;
  onOpenSettings: (section?: SettingsCategoryId) => void;
  onToggleMaximize?: () => void;
  onExitFullscreen?: () => void;
  onCloseWindow?: () => void;
  onContextMenuTab: (e: React.MouseEvent, tab: TerminalTabItem) => void;
  onContextMenuTabBar?: (e: React.MouseEvent) => void;
  onShowMenu?: (x: number, y: number, items: ContextMenuEntry[]) => void;
}

export const TabBar: React.FC<TabBarProps> = ({
  tabs,
  activeTabId,
  renamingTabId = null,
  isAppElevated,
  isFullscreen = false,
  isMaximized = false,
  showAdminShield = true,
  tabWidthMode = "equal",
  keybindings,
  isModalOpen = false,
  isContextMenuOpen = false,
  shellProfiles,
  defaultShellProfile,
  profiles,
  onToggleSidebar,
  onSelectTab,
  onBlankSpaceClick,
  onCloseTab,
  onReconnectTab,
  onToggleSftp,
  onReorderTab,
  onCommitRenameTab,
  onCancelRenameTab,
  onNewTab,
  onRescan,
  onConnectProfile,
  onCreateNewHost,
  onOpenExplorer,
  onOpenMcp,
  onOpenPalette,
  onOpenSettings,
  onToggleMaximize,
  onExitFullscreen,
  onCloseWindow,
  onContextMenuTab,
  onContextMenuTabBar,
  onShowMenu,
}) => {
  const { t } = useI18n();
  const [middleWidth, setMiddleWidth] = useState<number>(900);
  const middleRef = useRef<HTMLDivElement | null>(null);
  const updatePhase = useUpdaterStore((s) => s.phase);
  const latestUpdate = useUpdaterStore((s) => s.latest);
  const updateProgress = useUpdaterStore((s) => s.progress);
  const openUpdateModal = useUpdaterStore((s) => s.openModal);
  const mcpStatus = useMcpStore((s) => s.status);
  const mcpPendingCount = useMcpStore((s) => s.pendingApprovals.length);
  const setMcpEnabled = useMcpStore((s) => s.setEnabled);

  const {
    draggingTabId,
    stripRef,
    tabElsRef,
    suppressClickRef,
    handleTabPointerDown,
    handleStripWheel,
  } = useTabDrag({ tabs, onSelectTab, onReorderTab });

  const isCompactTabs =
    tabWidthMode === "equal" &&
    tabs.length > 0 &&
    (middleWidth - 104) / tabs.length < 132;
  const sidebarShortcut = getShortcutChord("toggleSidebar", keybindings);
  const closeShortcut = getShortcutChord("closeTab", keybindings);
  const sftpShortcut = getShortcutChord("toggleSftpPanel", keybindings);

  useEffect(() => {
    const el = middleRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const updateWidth = () => setMiddleWidth(el.clientWidth);
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (!activeTabId || draggingTabId) return;
    const el = tabElsRef.current.get(activeTabId);
    el?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
  }, [activeTabId, draggingTabId, tabs.length, tabElsRef]);

  return (
    <div
      data-tauri-drag-region={!isFullscreen && isModalOpen ? "deep" : undefined}
      onContextMenu={(e) => {
        if (getEditableInput(e.target)) return;
        if (isModalOpen) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        if (!onContextMenuTabBar) return;
        e.preventDefault();
        e.stopPropagation();
        onContextMenuTabBar(e);
      }}
      className={`h-9 bg-ct-titlebar border-b border-ct-border flex items-center select-none shrink-0 relative ${UI_Z_INDEX.tabBar}`}
    >
      <IconButton
        size="md"
        disabled={isModalOpen}
        onClick={onToggleSidebar}
        title={`${t("app.menu")} (${sidebarShortcut})`}
        data-tooltip-placement="bottom"
        icon={<Menu className="w-4 h-4" />}
        className="ml-1.5 mr-1 shrink-0"
      />

      <div
        ref={middleRef}
        onClick={(e) => {
          if (e.target === e.currentTarget && !isModalOpen) onBlankSpaceClick?.();
        }}
        className="flex items-center flex-1 min-w-0 h-full gap-1"
      >
        <div
          ref={stripRef}
          role="tablist"
          onWheel={handleStripWheel}
          onClick={(e) => {
            if (e.target === e.currentTarget && !isModalOpen) onBlankSpaceClick?.();
          }}
          className={`flex items-end flex-initial min-w-0 max-w-full gap-1 h-full overflow-x-auto no-scrollbar transition-opacity ${
            isModalOpen ? "opacity-45 pointer-events-none" : ""
          }`}
        >
          {tabs.map((tab) => (
            <TabItem
              key={tab.tabId}
              tab={tab}
              isActive={tab.tabId === activeTabId}
              isDragged={tab.tabId === draggingTabId}
              isCompact={isCompactTabs}
              tabWidthMode={tabWidthMode}
              isRenaming={tab.tabId === renamingTabId}
              suppressTooltip={isModalOpen || isContextMenuOpen}
              closeShortcut={closeShortcut}
              sftpShortcut={sftpShortcut}
              elRef={(el) => {
                if (el) tabElsRef.current.set(tab.tabId, el);
                else tabElsRef.current.delete(tab.tabId);
              }}
              onPointerDown={(e) => handleTabPointerDown(e, tab.tabId)}
              onSelect={() => {
                if (suppressClickRef.current) {
                  suppressClickRef.current = false;
                  return;
                }
                onSelectTab(tab.tabId);
              }}
              onClose={(e) => onCloseTab(tab.tabId, e)}
              onReconnect={(e) => onReconnectTab(tab.tabId, e)}
              onToggleSftp={
                onToggleSftp ? (e) => onToggleSftp(tab.tabId, e) : undefined
              }
              onCommitRename={(title) => onCommitRenameTab?.(tab.tabId, title)}
              onCancelRename={onCancelRenameTab}
              onContextMenu={(e) => onContextMenuTab(e, tab)}
            />
          ))}
        </div>

        <NewTabDropdown
          isAppElevated={isAppElevated}
          isModalOpen={isModalOpen}
          isContextMenuOpen={isContextMenuOpen}
          shellProfiles={shellProfiles}
          defaultShellProfile={defaultShellProfile}
          profiles={profiles}
          onNewTab={onNewTab}
          onRescan={onRescan}
          onConnectProfile={onConnectProfile}
          onCreateNewHost={onCreateNewHost}
          onOpenExplorer={onOpenExplorer}
          onOpenMcp={mcpStatus?.enabled ? onOpenMcp : undefined}
          onOpenPalette={onOpenPalette}
          onOpenSettings={onOpenSettings}
        />

        <div
          data-tauri-drag-region={!isFullscreen ? true : undefined}
          onClick={() => {
            if (!isModalOpen) onBlankSpaceClick?.();
          }}
          className="flex-1 h-full min-w-[44px]"
        />
      </div>

      {(mcpStatus?.enabled || mcpPendingCount > 0) &&
        (() => {
          const handleMcpContextMenu = (e: React.MouseEvent) => {
            e.preventDefault();
            e.stopPropagation();
            if (isModalOpen || !onShowMenu) return;
            onShowMenu(e.clientX, e.clientY, [
              ...(onOpenMcp
                ? [
                    {
                      id: "mcp-badge-console",
                      label: t("ctx.mcp_open_tab"),
                      icon: <Plug className="w-3.5 h-3.5 text-ct-accent-fg" />,
                      onSelect: () => onOpenMcp(),
                    },
                  ]
                : []),
              {
                id: "mcp-badge-settings",
                label: t("mcp.drawer_open_settings"),
                icon: <Settings className="w-3.5 h-3.5" />,
                onSelect: () => onOpenSettings("mcp"),
              },
              ...(mcpStatus?.enabled
                ? [
                    { type: "separator" as const, id: "mcp-badge-sep" },
                    {
                      id: "mcp-badge-disable",
                      label: t("mcp.drawer_pause"),
                      icon: <PowerOff className="w-3.5 h-3.5" />,
                      danger: true,
                      onSelect: () => {
                        void setMcpEnabled(false);
                      },
                    },
                  ]
                : []),
            ]);
          };

          if (mcpPendingCount > 0) {
            return (
              <Button
                key="mcp-pending"
                variant="outline"
                size="xs"
                tabIndex={-1}
                disabled={isModalOpen}
                onClick={() => onOpenMcp?.()}
                onContextMenu={handleMcpContextMenu}
                aria-label={t("mcp.badge_pending", { count: mcpPendingCount })}
                title={t("mcp.badge_tooltip_pending", { count: mcpPendingCount })}
                data-tooltip-placement="bottom"
                leftIcon={<Plug className="w-3.5 h-3.5" />}
                className={`mr-2 px-1.5 text-[10px] font-semibold tabular-nums bg-ct-warning-soft border-ct-warning-border text-ct-warning-fg hover:bg-ct-warning-soft-hover ${
                  isModalOpen ? "" : "animate-pulse"
                }`}
              >
                {mcpPendingCount}
              </Button>
            );
          }

          return (
            <IconButton
              key="mcp-active"
              size="sm"
              tone="accent"
              active
              disabled={isModalOpen}
              onClick={() => onOpenMcp?.()}
              onContextMenu={handleMcpContextMenu}
              aria-label={t("mcp.badge_label")}
              title={t("mcp.badge_tooltip_on", {
                clients: (mcpStatus?.connected_clients ?? []).filter((c) => c.connected).length,
                tunnels: mcpStatus?.active_tunnels.length ?? 0,
              })}
              data-tooltip-placement="bottom"
              icon={<Plug className="w-3.5 h-3.5" />}
              className="mr-2"
            />
          );
        })()}

      {(updatePhase === "available" ||
        updatePhase === "downloading" ||
        updatePhase === "ready") &&
        latestUpdate?.version && (
          <Button
            key={updatePhase}
            variant="outline"
            size="xs"
            active={updatePhase !== "ready"}
            tabIndex={-1}
            disabled={isModalOpen}
            onClick={openUpdateModal}
            title={
              updatePhase === "downloading"
                ? t("updater.badge_downloading", {
                    percent: updateProgress?.percent ?? 0,
                  })
                : updatePhase === "ready"
                  ? t("updater.badge_ready", { version: latestUpdate.version })
                  : t("updater.badge_available", {
                      version: latestUpdate.version,
                    })
            }
            data-tooltip-placement="bottom"
            leftIcon={
              updatePhase === "downloading" ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <ArrowUpCircle className="w-3 h-3" />
              )
            }
            className={`mr-2 min-w-[58px] text-[10px] font-semibold tabular-nums ${
              updatePhase === "ready"
                ? "bg-ct-success-soft border-ct-success-border text-ct-success-fg hover:bg-ct-success-soft-hover"
                : ""
            }`}
          >
            {updatePhase === "downloading"
              ? `${updateProgress?.percent ?? 0}%`
              : `v${latestUpdate.version}`}
          </Button>
        )}

      {isAppElevated && showAdminShield && (
        <div
          data-tauri-drag-region={!isFullscreen ? "deep" : undefined}
          className="mr-2 px-2 py-0.5 rounded-ct-sm bg-ct-warning-soft border border-ct-warning-border flex items-center gap-1 text-[10px] font-semibold text-ct-warning-fg shrink-0"
        >
          <Shield className="w-3 h-3" />
          <span>{t("app.admin_badge")}</span>
        </div>
      )}

      <WindowCaptionControls
        isFullscreen={isFullscreen}
        isMaximized={isMaximized}
        onToggleMaximize={onToggleMaximize}
        onExitFullscreen={onExitFullscreen}
        onCloseWindow={onCloseWindow}
      />
    </div>
  );
};
