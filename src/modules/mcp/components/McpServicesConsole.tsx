import React, { useEffect, useMemo, useRef, useState } from "react";
import { Settings } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import {
  IconButton,
  SegmentedControl,
  SplitDivider,
  useAlert,
  type ContextMenuEntry,
} from "@/shared/ui";
import { copyText } from "@/shared/utils/clipboard";
import { getEditableInput } from "@/shared/utils/editableTarget";
import { windowApi } from "@/modules/workspace/api/windowApi";
import { useMcpStore } from "../hooks/useMcpStore";
import {
  buildMcpGeneralPaneMenu,
  buildMcpRowMenu,
  buildMcpSessionsMenu,
  buildMcpSplitDividerMenu,
  buildMcpTunnelMenu,
  type McpConsoleTab,
} from "../menus/mcpMenus";
import type { McpActivityEntryDto, McpClientInfoDto, McpTunnelDto } from "../types";
import { McpSessionDetailPane, McpTunnelsPane } from "./McpSessionAndTunnelsPanes";
import { McpSessionsSidebar } from "./McpSessionsSidebar";
import { McpToolCallsPane, type McpStatusFilter } from "./McpToolCallsPane";

const MIN_SIDEBAR_WIDTH = 160;
const DEFAULT_SIDEBAR_WIDTH = 228;
const MAX_SIDEBAR_WIDTH = 420;
const STORAGE_SIDEBAR_WIDTH = "coreterm.mcp.sidebarWidth";

function readStoredSidebarWidth(): number {
  try {
    const raw = window.localStorage.getItem(STORAGE_SIDEBAR_WIDTH);
    if (!raw) return DEFAULT_SIDEBAR_WIDTH;
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) return DEFAULT_SIDEBAR_WIDTH;
    return Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, parsed));
  } catch {
    return DEFAULT_SIDEBAR_WIDTH;
  }
}

function writeStoredSidebarWidth(value: number): void {
  try {
    window.localStorage.setItem(STORAGE_SIDEBAR_WIDTH, String(Math.round(value)));
  } catch {}
}

interface McpServicesConsoleProps {
  isActive?: boolean;
  findToken?: number;
  onOpenSettings: () => void;
  onShowMenu: (x: number, y: number, items: ContextMenuEntry[]) => void;
}

export const McpServicesConsole: React.FC<McpServicesConsoleProps> = ({
  isActive = true,
  findToken = 0,
  onOpenSettings,
  onShowMenu,
}) => {
  const { t } = useI18n();
  const alert = useAlert();
  const status = useMcpStore((s) => s.status);
  const activity = useMcpStore((s) => s.activity);
  const refreshStatus = useMcpStore((s) => s.refreshStatus);
  const refreshActivity = useMcpStore((s) => s.refreshActivity);
  const closeTunnel = useMcpStore((s) => s.closeTunnel);
  const clearActivity = useMcpStore((s) => s.clearActivity);
  const clearSessionTrust = useMcpStore((s) => s.clearSessionTrust);
  const clearDisconnectedClients = useMcpStore((s) => s.clearDisconnectedClients);

  const [activeTab, setActiveTab] = useState<McpConsoleTab>("tool_calls");
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<McpStatusFilter>("ALL");
  const [splitSideBySide, setSplitSideBySide] = useState(false);
  const [autoSelectLatest, setAutoSelectLatest] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(readStoredSidebarWidth);
  const consoleSectionRef = useRef<HTMLElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const prevFindTokenRef = useRef(findToken);

  const resetSidebarWidth = () => {
    setSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
    writeStoredSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
  };

  const focusFilterSearch = () => {
    setActiveTab("tool_calls");
    window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    });
  };

  useEffect(() => {
    if (!isActive) return;
    void refreshStatus();
    void refreshActivity();
  }, [isActive, refreshActivity, refreshStatus]);

  useEffect(() => {
    if (findToken > prevFindTokenRef.current) {
      prevFindTokenRef.current = findToken;
      focusFilterSearch();
    }
  }, [findToken]);

  const clients: McpClientInfoDto[] = status?.connected_clients ?? [];
  const tunnels = status?.active_tunnels ?? [];
  const trustedCount = status?.trusted_hosts.length ?? 0;
  const hasDisconnected = useMemo(
    () => clients.some((c) => !c.connected),
    [clients]
  );

  const filteredActivity = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activity.filter((item) => {
      if (selectedClientId && item.client_id !== selectedClientId) return false;
      if (statusFilter !== "ALL" && item.status.toUpperCase() !== statusFilter) return false;
      if (!q) return true;
      return (
        item.tool_name.toLowerCase().includes(q) ||
        (item.client_name ?? "").toLowerCase().includes(q) ||
        (item.target ?? "").toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q) ||
        item.request_json.toLowerCase().includes(q)
      );
    });
  }, [activity, searchQuery, selectedClientId, statusFilter]);

  useEffect(() => {
    if (autoSelectLatest && filteredActivity.length > 0) {
      setSelectedEntryId(filteredActivity[0].id);
    } else if (
      selectedEntryId &&
      !filteredActivity.some((item) => item.id === selectedEntryId)
    ) {
      setSelectedEntryId(filteredActivity[0]?.id ?? null);
    }
  }, [autoSelectLatest, filteredActivity, selectedEntryId]);

  const selectedEntry: McpActivityEntryDto | null = useMemo(
    () => filteredActivity.find((item) => item.id === selectedEntryId) ?? null,
    [filteredActivity, selectedEntryId]
  );

  const selectedClient: McpClientInfoDto | null = useMemo(
    () => (selectedClientId ? clients.find((c) => c.client_id === selectedClientId) ?? null : null),
    [clients, selectedClientId]
  );

  useEffect(() => {
    if (selectedClientId && !clients.some((c) => c.client_id === selectedClientId)) {
      setSelectedClientId(null);
    }
  }, [clients, selectedClientId]);

  const copyWithToast = (text: string) => {
    void copyText(text).then(() => alert.success(t("mcp.console_copied_payload")));
  };

  const handleClearTrust = () => {
    void clearSessionTrust().then(() => alert.info(t("mcp.trust_cleared")));
  };

  const openGeneralPaneMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onShowMenu(
      e.clientX,
      e.clientY,
      buildMcpGeneralPaneMenu({
        t,
        activeTab,
        docSelection: window.getSelection()?.toString() ?? "",
        trustedCount,
        hasActivity: activity.length > 0,
        onCopyText: copyWithToast,
        onFocusSearch: focusFilterSearch,
        onToggleSplit: () => setSplitSideBySide((v) => !v),
        onToggleAutoScroll: () => setAutoSelectLatest((v) => !v),
        onClearSessionTrust: handleClearTrust,
        onOpenSettings,
        onClearHistory: () => void clearActivity(),
      })
    );
  };

  const openRowContextMenu = (e: React.MouseEvent, item: McpActivityEntryDto) => {
    e.preventDefault();
    e.stopPropagation();
    setAutoSelectLatest(false);
    setSelectedEntryId(item.id);
    onShowMenu(
      e.clientX,
      e.clientY,
      buildMcpRowMenu({
        t,
        item,
        onCopyText: copyWithToast,
        onFilterByTool: setSearchQuery,
        onOpenSettings,
        onClearHistory: () => void clearActivity(),
      })
    );
  };

  const openTunnelContextMenu = (e: React.MouseEvent, tunnel: McpTunnelDto) => {
    e.preventDefault();
    e.stopPropagation();
    onShowMenu(
      e.clientX,
      e.clientY,
      buildMcpTunnelMenu({
        t,
        tunnel,
        onOpenUrl: (url) => void windowApi.windowOpenUrl(url),
        onCopyText: copyWithToast,
        onCloseTunnel: (id) => void closeTunnel(id),
      })
    );
  };

  const openSessionsContextMenu = (e: React.MouseEvent, client?: McpClientInfoDto) => {
    e.preventDefault();
    e.stopPropagation();
    if (client) setSelectedClientId(client.client_id);
    onShowMenu(
      e.clientX,
      e.clientY,
      buildMcpSessionsMenu({
        t,
        client,
        selectedClientId,
        hasDisconnected,
        onCopyText: copyWithToast,
        onSelectAll: () => setSelectedClientId(null),
        onClearDisconnected: () => void clearDisconnectedClients(),
        onOpenSettings,
      })
    );
  };

  return (
    <section
      ref={consoleSectionRef}
      onContextMenu={(e) => {
        if (getEditableInput(e.target)) return;
        openGeneralPaneMenu(e);
      }}
      className="flex h-full min-h-0 flex-1 overflow-hidden bg-ct-app text-xs text-ct-fg select-none"
    >
      <McpSessionsSidebar
        widthPx={sidebarWidth}
        clients={clients}
        selectedClientId={selectedClientId}
        totalActivityCount={activity.length}
        onSelectClient={setSelectedClientId}
        onContextMenu={openSessionsContextMenu}
      />

      <SplitDivider
        orientation="vertical"
        onDragStart={(e) => {
          const startX = e.clientX;
          const asideEl = e.currentTarget.previousElementSibling as HTMLElement | null;
          const startWidth = asideEl?.clientWidth ?? sidebarWidth;
          return (ev) => {
            const sectionW = consoleSectionRef.current?.clientWidth ?? 900;
            const maxW = Math.max(
              MIN_SIDEBAR_WIDTH,
              Math.min(MAX_SIDEBAR_WIDTH, sectionW - 260)
            );
            const next = Math.max(
              MIN_SIDEBAR_WIDTH,
              Math.min(maxW, startWidth + (ev.clientX - startX))
            );
            setSidebarWidth(next);
            writeStoredSidebarWidth(next);
          };
        }}
        onReset={resetSidebarWidth}
        onContextMenu={(e) =>
          onShowMenu(
            e.clientX,
            e.clientY,
            buildMcpSplitDividerMenu({ t, onResetSplit: resetSidebarWidth })
          )
        }
      />

      <div className="flex-1 min-w-0 flex flex-col bg-ct-app min-h-0">
        <div className="h-9 px-2.5 border-b border-ct-border bg-ct-panel/40 flex items-center justify-between gap-2 shrink-0">
          <SegmentedControl
            size="sm"
            fullWidth={false}
            value={activeTab}
            onChange={(v) => setActiveTab(v as McpConsoleTab)}
            options={[
              { value: "session", label: t("mcp.console_tab_session") },
              { value: "tool_calls", label: t("mcp.console_tab_tool_calls") },
              { value: "tunnels", label: t("mcp.console_tab_tunnels") },
            ]}
          />

          <div className="flex items-center gap-1.5 shrink-0">
            <span
              className={`px-2 py-0.5 rounded-ct-xs text-[10px] font-medium border ${
                status?.enabled
                  ? "bg-ct-success-soft border-ct-success-border text-ct-success-fg"
                  : "bg-ct-elevated border-ct-border text-ct-fg-muted"
              }`}
            >
              {status?.enabled
                ? t("mcp.status_enabled")
                : t("mcp.status_stopped")}
            </span>
            <IconButton
              size="xs"
              onClick={onOpenSettings}
              title={t("mcp.drawer_open_settings")}
              icon={<Settings className="w-3.5 h-3.5" />}
            />
          </div>
        </div>

        {activeTab === "tool_calls" && (
          <McpToolCallsPane
            totalActivityCount={activity.length}
            filteredActivity={filteredActivity}
            selectedEntry={selectedEntry}
            selectedEntryId={selectedEntryId}
            searchQuery={searchQuery}
            statusFilter={statusFilter}
            splitSideBySide={splitSideBySide}
            autoSelectLatest={autoSelectLatest}
            searchInputRef={searchInputRef}
            onSearchQueryChange={setSearchQuery}
            onStatusFilterChange={setStatusFilter}
            onToggleSplit={() => setSplitSideBySide((v) => !v)}
            onToggleAutoSelectLatest={() => setAutoSelectLatest((v) => !v)}
            onSelectEntry={(id) => {
              setAutoSelectLatest(false);
              setSelectedEntryId(id);
            }}
            onRowContextMenu={openRowContextMenu}
            onShowMenu={onShowMenu}
          />
        )}

        {activeTab === "session" && (
          <McpSessionDetailPane
            isActive={isActive}
            selectedClient={selectedClient}
            totalClients={clients.length}
            trustedCount={trustedCount}
            onClearSessionTrust={handleClearTrust}
          />
        )}

        {activeTab === "tunnels" && (
          <McpTunnelsPane
            tunnels={tunnels}
            onOpenTunnelUrl={(url) => void windowApi.windowOpenUrl(url)}
            onTunnelContextMenu={openTunnelContextMenu}
          />
        )}
      </div>
    </section>
  );
};
