import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  FileText,
  FolderOpen,
  FolderSync,
  Plug,
  RotateCw,
  Server,
  Settings,
  X,
} from "lucide-react";
import type { TerminalTabItem } from "@/shared/types/ipc";
import { useMcpStore } from "@/modules/mcp";
import type { TabWidthMode } from "@/modules/settings";
import { useI18n } from "@/shared/i18n";
import { IconButton, ShellIcon, useTooltipSlot } from "@/shared/ui";
import { DEFAULT_KEYBINDINGS } from "@/shared/utils/shortcuts";
import {
  isLocalTerminalTab,
  isRemoteHostTab,
  isTabConnecting,
  isTabOffline,
  isTerminalTab,
} from "../utils/tabHelpers";
import {
  TabHostTooltipCard,
  formatTabTooltipTitle,
  getTabStatusIndicator,
  type TabTooltipCardKind,
} from "./TabHostTooltipCard";

interface TabItemProps {
  tab: TerminalTabItem;
  isActive: boolean;
  isDragged: boolean;
  isCompact: boolean;
  tabWidthMode?: TabWidthMode;
  isRenaming?: boolean;
  suppressTooltip?: boolean;
  closeShortcut?: string;
  sftpShortcut?: string;
  elRef: (el: HTMLDivElement | null) => void;
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onSelect: () => void;
  onClose: (e: React.MouseEvent) => void;
  onReconnect: (e: React.MouseEvent) => void;
  onToggleSftp?: (e: React.MouseEvent) => void;
  onCommitRename?: (title: string) => void;
  onCancelRename?: () => void;
  onContextMenu: (e: React.MouseEvent) => void;
}

export const TabItem: React.FC<TabItemProps> = ({
  tab,
  isActive,
  isDragged,
  isCompact,
  tabWidthMode = "equal",
  isRenaming = false,
  suppressTooltip = false,
  closeShortcut = DEFAULT_KEYBINDINGS.closeTab,
  sftpShortcut = DEFAULT_KEYBINDINGS.toggleSftpPanel,
  elRef,
  onPointerDown,
  onSelect,
  onClose,
  onReconnect,
  onToggleSftp,
  onCommitRename,
  onCancelRename,
  onContextMenu,
}) => {
  const { t } = useI18n();
  const isEditor = tab.tabKind === "editor";
  const isSettings = tab.tabKind === "settings";
  const isMcp = tab.tabKind === "mcp";
  const isExplorer = tab.tabKind === "explorer";
  const isRemoteEditor = isEditor && tab.editorFile?.kind === "remote";
  const isTerm = isTerminalTab(tab);
  const isLocal = isLocalTerminalTab(tab);
  const isRemoteHost = isRemoteHostTab(tab);
  const displayTitle = isSettings
    ? t("settings.title")
    : isMcp
      ? t("mcp.console_title")
      : isExplorer && (tab.title === "Explorer" || tab.title === "Files")
        ? t("explorer.nav_label")
        : tab.title;
  const [renameDraft, setRenameDraft] = useState(tab.title);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const escCancelledRef = useRef(false);

  useEffect(() => {
    if (!isRenaming) return;
    setRenameDraft(tab.title);
    escCancelledRef.current = false;
    const raf = window.requestAnimationFrame(() => {
      const el = renameInputRef.current;
      if (el) {
        el.focus();
        el.select();
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isRenaming, tab.title]);

  const mcpStatus = useMcpStore((s) => (isMcp ? s.status : null));
  const mcpClientCount = isMcp
    ? (mcpStatus?.connected_clients ?? []).filter((c) => c.connected).length
    : 0;
  const status = useMemo(() => {
    if (!isMcp) return getTabStatusIndicator(tab.state, t);
    return mcpStatus?.enabled
      ? {
          dotClass: "bg-ct-success",
          textClass: "text-ct-success-fg",
          label: t("mcp.status_running_short"),
        }
      : {
          dotClass: "bg-ct-fg-subtle",
          textClass: "text-ct-fg-muted",
          label: t("mcp.status_stopped"),
        };
  }, [isMcp, mcpStatus?.enabled, tab.state, t]);
  const isConnecting = isTabConnecting(tab);
  const isOffline = isTabOffline(tab);
  const titleText = formatTabTooltipTitle(tab, status.label, t);

  const cardKind: TabTooltipCardKind | null = isEditor
    ? "editor"
    : isExplorer
      ? "explorer"
      : isMcp
        ? "mcp"
        : isRemoteHost
          ? tab.tabKind === "sftp"
            ? "sftp"
            : "ssh"
          : null;
  const disableTip = isDragged || isRenaming || suppressTooltip;
  const forwardCount = isMcp
    ? (mcpStatus?.active_tunnels.length ?? 0)
    : (tab.activeForwards?.length ?? 0);

  const cardSubtitle =
    cardKind === "editor"
      ? tab.editorFile?.path || tab.hostSubtitle
      : cardKind === "explorer"
        ? tab.initialCwd || (tab.hostSubtitle !== "Local" ? tab.hostSubtitle : "")
        : cardKind === "mcp"
          ? t("mcp.clients_connected", { count: mcpClientCount })
          : tab.hostSubtitle;

  const tabTooltipCard = useMemo(() => {
    if (!cardKind) return null;
    return (
      <TabHostTooltipCard
        kind={cardKind}
        title={tab.editorFile?.name && isEditor ? tab.editorFile.name : displayTitle}
        subtitle={cardSubtitle}
        isRemoteEditor={isRemoteEditor}
        hostLabel={tab.editorFile?.hostLabel}
        isDirty={Boolean(tab.editorFile?.dirty)}
        sftpSplitOpen={Boolean(tab.sftpOpen)}
        forwardCount={forwardCount}
        status={status}
        t={t}
      />
    );
  }, [
    cardKind,
    isEditor,
    isRemoteEditor,
    tab.editorFile?.name,
    tab.editorFile?.hostLabel,
    tab.editorFile?.dirty,
    displayTitle,
    cardSubtitle,
    tab.sftpOpen,
    forwardCount,
    status,
    t,
  ]);

  const cardSlotProps = useTooltipSlot(tabTooltipCard, {
    placement: "bottom",
    variant: "card",
    disabled: !cardKind || disableTip,
  });

  const isIconOnly =
    tabWidthMode === "compact" && !isActive && !isDragged && !isRenaming;
  const widthClasses = isIconOnly
    ? "w-9 min-w-[36px] max-w-[36px] shrink-0 px-0 justify-center"
    : tabWidthMode === "compact"
      ? "w-auto min-w-[136px] max-w-[230px] shrink-0 px-2.5"
      : tabWidthMode === "title_length"
        ? "w-auto min-w-[104px] max-w-[260px] shrink-0 px-2.5"
        : "w-[190px] min-w-[100px] max-w-[210px] shrink grow-0 px-2.5";

  return (
    <div
      draggable={false}
      ref={elRef}
      onPointerDown={onPointerDown}
      onMouseDown={(e) => {
        if (e.button === 1) e.preventDefault();
      }}
      onAuxClick={(e) => {
        if (e.button === 1) {
          e.preventDefault();
          onClose(e);
        }
      }}
      onClick={onSelect}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onContextMenu(e);
      }}
      {...cardSlotProps}
      data-tooltip={!cardKind && !disableTip ? titleText : undefined}
      data-tooltip-placement="bottom"
      className={`group relative flex items-center gap-1.5 h-8 rounded-t-ct-sm text-xs font-medium cursor-pointer touch-none select-none border-t border-x ${widthClasses} ${
        isDragged
          ? "z-30 bg-ct-elevated text-ct-fg border-ct-accent-border shadow-ct-popover"
          : "transition-[background-color,color,border-color] duration-150"
      } ${
        !isDragged &&
        (isActive
          ? "bg-ct-app text-ct-fg border-ct-border shadow-ct-sm z-10"
          : "bg-ct-panel/75 text-ct-fg-muted border-ct-border hover:bg-ct-hover hover:border-ct-border-strong hover:text-ct-fg")
      }`}
    >
      {(isActive || isDragged) && (
        <div
          className={`absolute top-0 left-0 right-0 h-[2px] rounded-t-ct-sm ${
            tab.isAdmin ? "bg-ct-warning" : "bg-ct-accent"
          }`}
        />
      )}

      <div
        role="tab"
        aria-selected={isActive}
        aria-label={displayTitle}
        onKeyDown={(e) => {
          if (isRenaming || e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelect();
          }
        }}
        className={`flex items-center gap-1.5 min-w-0 h-full ${
          isIconOnly ? "justify-center" : "flex-1"
        }`}
      >
        <span className="relative inline-flex h-4 w-4 items-center justify-center shrink-0">
          {isSettings ? (
            <Settings className="w-3.5 h-3.5 text-ct-accent-fg" />
          ) : isMcp ? (
            <Plug className="w-3.5 h-3.5 text-ct-accent-fg" />
          ) : isExplorer ? (
            <FolderOpen className="w-3.5 h-3.5 text-ct-accent-fg" />
          ) : isEditor ? (
            <FileText className="w-3.5 h-3.5 text-ct-fg-secondary" />
          ) : isLocal ? (
            <ShellIcon
              profile={tab.shellProfile}
              isAdmin={Boolean(tab.isAdmin && (isCompact || isIconOnly))}
            />
          ) : tab.tabKind === "sftp" ? (
            <FolderSync className="w-3.5 h-3.5 text-ct-accent-fg" />
          ) : (
            <Server className="w-3.5 h-3.5 text-ct-success-fg" />
          )}
          {(isRemoteHost || isRemoteEditor) && (
            <span
              data-tooltip={isRemoteEditor ? status.label : undefined}
              data-tooltip-placement="bottom"
              className={`absolute -bottom-0.5 -right-0.5 w-2 h-2 rounded-full ring-[1.5px] ${
                isActive || isDragged ? "ring-ct-app" : "ring-ct-titlebar"
              } ${status.dotClass}`}
            />
          )}
          {isIconOnly && isEditor && tab.editorFile?.dirty && !isRemoteEditor && (
            <span
              data-tooltip={t("editor.unsaved")}
              data-tooltip-placement="bottom"
              className="absolute -bottom-0.5 -right-0.5 w-1.5 h-1.5 rounded-full bg-ct-warning"
            />
          )}
        </span>

        {!isIconOnly && (
          <>
            {isRenaming ? (
              <input
                ref={renameInputRef}
                type="text"
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                onPointerDown={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                onContextMenu={(e) => e.stopPropagation()}
                onBlur={() => {
                  if (escCancelledRef.current) return;
                  onCommitRename?.(renameDraft);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    e.stopPropagation();
                    onCommitRename?.(renameDraft);
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    e.stopPropagation();
                    escCancelledRef.current = true;
                    onCancelRename?.();
                  }
                }}
                className="flex-1 min-w-0 h-5 px-1.5 rounded-ct-xs bg-ct-input border border-ct-accent text-xs font-medium text-ct-fg outline-none select-text"
              />
            ) : (
              <span className="truncate font-medium flex-1 min-w-0">{displayTitle}</span>
            )}

            {isEditor && tab.editorFile?.dirty && (
              <span
                data-tooltip={t("editor.unsaved")}
                data-tooltip-placement="bottom"
                className="h-1.5 w-1.5 shrink-0 rounded-full bg-ct-warning"
              />
            )}

            {(isTerm || tab.tabKind === "sftp") && tab.isAdmin && !isCompact && (
              <span className="px-1.5 py-0.5 rounded-ct-xs bg-ct-warning-soft border border-ct-warning-border text-[9px] font-semibold leading-none text-ct-warning-fg shrink-0">
                {t("app.admin_badge")}
              </span>
            )}
          </>
        )}
      </div>

      {!isIconOnly && (
        <>

          {isTerm && onToggleSftp && (
            <IconButton
              size="xs"
              tone="accent"
              active={tab.sftpOpen}
              onClick={(e) => {
                e.stopPropagation();
                onToggleSftp(e);
              }}
              title={`${t(isLocal ? "ctx.explorer_panel" : "ctx.sftp_panel")}: ${
                tab.sftpOpen ? t("ctx.state_on") : t("ctx.state_off")
              } (${sftpShortcut})`}
              data-tooltip-placement="bottom"
              icon={
                isLocal ? (
                  <FolderOpen className="w-3 h-3" />
                ) : (
                  <FolderSync className="w-3 h-3" />
                )
              }
            />
          )}

          {(isRemoteHost || isRemoteEditor) && (
            <IconButton
              size="xs"
              tone={isOffline ? "danger" : "neutral"}
              loading={isConnecting}
              onClick={onReconnect}
              title={isConnecting ? t("status.connecting") : t("common.reconnect")}
              data-tooltip-placement="bottom"
              icon={<RotateCw className="w-3 h-3" />}
            />
          )}

          <IconButton
            size="xs"
            tone="danger"
            onClick={onClose}
            title={`${t("common.close")} (${closeShortcut})`}
            data-tooltip-placement="bottom"
            icon={<X className="w-3.5 h-3.5" />}
          />
        </>
      )}
    </div>
  );
};
