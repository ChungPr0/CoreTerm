import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownToLine,
  Cable,
  Columns2,
  Copy,
  ExternalLink,
  Filter,
  Maximize2,
  Minimize2,
  Plug,
  PowerOff,
  Search,
  Settings,
  ShieldOff,
  Trash2,
  X,
} from "lucide-react";
import { useI18n } from "@/shared/i18n";
import {
  Button,
  IconButton,
  Input,
  MenuItemButton,
  SegmentedControl,
  Select,
  useAlert,
  type ContextMenuEntry,
} from "@/shared/ui";
import { copyText } from "@/shared/utils/clipboard";
import { getEditableInput } from "@/shared/utils/editableTarget";
import { windowApi } from "@/modules/workspace/api/windowApi";
import type { McpActivityEntryDto, McpClientInfoDto, McpTunnelDto } from "../api/mcpApi";
import { useMcpStore } from "../hooks/useMcpStore";
import { McpPayloadInspector } from "./McpPayloadInspector";

interface McpServicesConsoleProps {
  onClose: () => void;
  onOpenSettings: () => void;
  onShowMenu: (x: number, y: number, items: ContextMenuEntry[]) => void;
}

type ConsoleTab = "session" | "tool_calls" | "tunnels";
type StatusFilter = "ALL" | "SUCCESS" | "REDACTED" | "DENIED" | "ERROR";

const MIN_DOCK_HEIGHT = 240;
const DEFAULT_DOCK_HEIGHT = 400;
const MIN_INSPECTOR_HEIGHT = 64;
const DEFAULT_INSPECTOR_HEIGHT = 152;
const STORAGE_DOCK_HEIGHT = "coreterm.mcp.dockHeight";
const STORAGE_INSPECTOR_HEIGHT = "coreterm.mcp.inspectorHeight";

function readStoredHeight(key: string, fallback: number, min: number): number {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed >= min ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function writeStoredHeight(key: string, value: number): void {
  try {
    window.localStorage.setItem(key, String(Math.round(value)));
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

function formatTime(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  } catch {
    return "";
  }
}

function formatSessionDuration(connectedAtMs: number, disconnectedAtMs: number | null, nowMs: number): string {
  const end = disconnectedAtMs ?? nowMs;
  const totalSec = Math.floor(Math.max(0, end - connectedAtMs) / 1000);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const hrs = Math.floor(totalMin / 60);
  if (hrs > 0) return `${hrs}h ${min}m ${sec}s`;
  if (min > 0) return `${min}m ${sec}s`;
  return `${sec}s`;
}

function formatVersion(version: string): string {
  const trimmed = version.trim();
  if (!trimmed) return "";
  return /^[vV]/.test(trimmed) ? trimmed : `v${trimmed}`;
}

function statusTextClass(status: string): string {
  switch (status.toUpperCase()) {
    case "SUCCESS":
      return "text-ct-success-fg";
    case "REDACTED":
    case "DENIED":
      return "text-ct-warning-fg";
    case "ERROR":
      return "text-ct-danger-fg";
    default:
      return "text-ct-fg-secondary";
  }
}

export const McpServicesConsole: React.FC<McpServicesConsoleProps> = ({
  onClose,
  onOpenSettings,
  onShowMenu,
}) => {
  const { t } = useI18n();
  const alert = useAlert();
  const status = useMcpStore((s) => s.status);
  const activity = useMcpStore((s) => s.activity);
  const setEnabled = useMcpStore((s) => s.setEnabled);
  const closeTunnel = useMcpStore((s) => s.closeTunnel);
  const clearActivity = useMcpStore((s) => s.clearActivity);
  const clearSessionTrust = useMcpStore((s) => s.clearSessionTrust);
  const clearDisconnectedClients = useMcpStore((s) => s.clearDisconnectedClients);

  const [activeTab, setActiveTab] = useState<ConsoleTab>("tool_calls");
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");
  const [splitSideBySide, setSplitSideBySide] = useState(false);
  const [autoSelectLatest, setAutoSelectLatest] = useState(true);
  const [isMaximized, setIsMaximized] = useState(false);
  const [confirmPause, setConfirmPause] = useState(false);
  const [dockHeight, setDockHeight] = useState(() =>
    readStoredHeight(STORAGE_DOCK_HEIGHT, DEFAULT_DOCK_HEIGHT, MIN_DOCK_HEIGHT)
  );
  const [inspectorHeight, setInspectorHeight] = useState(() =>
    readStoredHeight(STORAGE_INSPECTOR_HEIGHT, DEFAULT_INSPECTOR_HEIGHT, MIN_INSPECTOR_HEIGHT)
  );
  const [nowMs, setNowMs] = useState(() => Date.now());
  const toolCallsAreaRef = useRef<HTMLDivElement | null>(null);
  const tableContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!confirmPause) return;
    const id = window.setTimeout(() => setConfirmPause(false), 3000);
    return () => window.clearTimeout(id);
  }, [confirmPause]);

  useEffect(() => {
    if (activeTab !== "session") return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeTab]);

  const dragRef = useRef<{
    kind: "dock" | "inspector";
    startY: number;
    startHeight: number;
  } | null>(null);

  const clients: McpClientInfoDto[] = status?.connected_clients ?? [];
  const tunnels = status?.active_tunnels ?? [];
  const liveClientCount = useMemo(
    () => clients.filter((c) => c.connected).length,
    [clients]
  );
  const hasDisconnected = useMemo(
    () => clients.some((c) => !c.connected),
    [clients]
  );

  const filteredActivity = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activity.filter((item) => {
      if (selectedClientId && item.client_id !== selectedClientId) {
        return false;
      }
      if (statusFilter !== "ALL" && item.status.toUpperCase() !== statusFilter) {
        return false;
      }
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

  const selectedClient: McpClientInfoDto | null = useMemo(() => {
    if (!selectedClientId) return null;
    return clients.find((c) => c.client_id === selectedClientId) ?? null;
  }, [clients, selectedClientId]);

  useEffect(() => {
    if (selectedClientId && !clients.some((c) => c.client_id === selectedClientId)) {
      setSelectedClientId(null);
    }
  }, [clients, selectedClientId]);

  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const deltaY = drag.startY - e.clientY;
      if (drag.kind === "dock") {
        const maxH = Math.max(MIN_DOCK_HEIGHT, Math.floor(window.innerHeight * 0.82));
        const nextDock = Math.max(MIN_DOCK_HEIGHT, Math.min(maxH, drag.startHeight + deltaY));
        setDockHeight(nextDock);
        writeStoredHeight(STORAGE_DOCK_HEIGHT, nextDock);
        setInspectorHeight((cur) => {
          const clamped = Math.min(cur, Math.max(MIN_INSPECTOR_HEIGHT, nextDock - 148));
          if (clamped !== cur) writeStoredHeight(STORAGE_INSPECTOR_HEIGHT, clamped);
          return clamped;
        });
      } else {
        const areaH = toolCallsAreaRef.current?.clientHeight ?? dockHeight;
        // Allow dragging the Request/Response pane all the way up over the table above it.
        const maxInsp = Math.max(MIN_INSPECTOR_HEIGHT, areaH - 42);
        const nextInsp = Math.max(
          MIN_INSPECTOR_HEIGHT,
          Math.min(maxInsp, drag.startHeight + deltaY)
        );
        setInspectorHeight(nextInsp);
        writeStoredHeight(STORAGE_INSPECTOR_HEIGHT, nextInsp);
      }
    };
    const onMouseUp = () => {
      if (dragRef.current) {
        dragRef.current = null;
        document.body.style.cursor = "";
      }
    };
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    return () => {
      document.body.style.cursor = "";
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
    };
  }, [dockHeight]);

  const handleTableKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (filteredActivity.length === 0) return;
    const idx = filteredActivity.findIndex((item) => item.id === selectedEntryId);
    let nextId: string | null = null;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setAutoSelectLatest(false);
      const next = Math.min(filteredActivity.length - 1, idx < 0 ? 0 : idx + 1);
      nextId = filteredActivity[next].id;
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setAutoSelectLatest(false);
      const prev = Math.max(0, idx <= 0 ? 0 : idx - 1);
      nextId = filteredActivity[prev].id;
    }
    if (nextId) {
      setSelectedEntryId(nextId);
      const row = tableContainerRef.current?.querySelector<HTMLElement>(
        `tr[data-row-id="${CSS.escape(nextId)}"]`
      );
      row?.scrollIntoView({ block: "nearest" });
    }
  };

  const openRowContextMenu = (e: React.MouseEvent, item: McpActivityEntryDto) => {
    e.preventDefault();
    e.stopPropagation();
    setAutoSelectLatest(false);
    setSelectedEntryId(item.id);
    const shortName = item.tool_name.replace(/^coreterm_/, "");
    onShowMenu(e.clientX, e.clientY, [
      {
        id: "mcp-row-copy-req",
        label: t("mcp.ctx_copy_request"),
        icon: <Copy className="w-3.5 h-3.5" />,
        onSelect: () => {
          void copyText(item.request_json || "{}").then(() =>
            alert.success(t("mcp.console_copied_payload"))
          );
        },
      },
      {
        id: "mcp-row-copy-res",
        label: t("mcp.ctx_copy_response"),
        icon: <Copy className="w-3.5 h-3.5" />,
        disabled: !item.response_json,
        onSelect: () => {
          void copyText(item.response_json).then(() =>
            alert.success(t("mcp.console_copied_payload"))
          );
        },
      },
      {
        id: "mcp-row-copy-tool",
        label: t("mcp.ctx_copy_tool"),
        icon: <Copy className="w-3.5 h-3.5" />,
        onSelect: () => {
          void copyText(shortName).then(() =>
            alert.success(t("mcp.console_copied_payload"))
          );
        },
      },
      { type: "separator", id: "mcp-row-sep" },
      {
        id: "mcp-row-filter",
        label: t("mcp.ctx_filter_tool"),
        icon: <Filter className="w-3.5 h-3.5" />,
        onSelect: () => setSearchQuery(shortName),
      },
      {
        id: "mcp-row-clear",
        label: t("mcp.drawer_clear_history"),
        icon: <Trash2 className="w-3.5 h-3.5" />,
        danger: true,
        onSelect: () => void clearActivity(),
      },
    ]);
  };

  const openTunnelContextMenu = (e: React.MouseEvent, tun: McpTunnelDto) => {
    e.preventDefault();
    e.stopPropagation();
    const localAddr = `${tun.bind_address}:${tun.bind_port}`;
    onShowMenu(e.clientX, e.clientY, [
      {
        id: "mcp-tun-open",
        label: t("mcp.console_tunnel_open"),
        icon: <ExternalLink className="w-3.5 h-3.5" />,
        onSelect: () => void windowApi.windowOpenUrl(`http://${localAddr}`),
      },
      {
        id: "mcp-tun-copy",
        label: t("mcp.ctx_copy_local_addr"),
        icon: <Copy className="w-3.5 h-3.5" />,
        onSelect: () => {
          void copyText(localAddr).then(() =>
            alert.success(t("mcp.console_copied_payload"))
          );
        },
      },
      { type: "separator", id: "mcp-tun-sep" },
      {
        id: "mcp-tun-close",
        label: t("mcp.drawer_close_tunnel"),
        icon: <X className="w-3.5 h-3.5" />,
        danger: true,
        onSelect: () => void closeTunnel(tun.tunnel_id),
      },
    ]);
  };

  const openSessionsContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    onShowMenu(e.clientX, e.clientY, [
      {
        id: "mcp-sess-all",
        label: t("mcp.console_all_sessions"),
        icon: <Plug className="w-3.5 h-3.5" />,
        onSelect: () => setSelectedClientId(null),
      },
      {
        id: "mcp-sess-clear",
        label: t("mcp.console_clear_disconnected"),
        icon: <Trash2 className="w-3.5 h-3.5" />,
        disabled: !hasDisconnected,
        onSelect: () => void clearDisconnectedClients(),
      },
    ]);
  };

  return (
    <section
      onContextMenu={(e) => {
        if (getEditableInput(e.target)) return;
        e.preventDefault();
        e.stopPropagation();
      }}
      style={isMaximized ? undefined : { height: `${dockHeight}px` }}
      className={
        isMaximized
          ? "absolute inset-0 z-40 flex flex-col bg-ct-panel border-t border-ct-border select-none"
          : "relative shrink-0 flex flex-col bg-ct-panel border-t border-ct-border select-none"
      }
    >
      {/* Top Dock Resize Handle */}
      {!isMaximized && (
        <div
          role="separator"
          aria-orientation="horizontal"
          onMouseDown={(e) => {
            e.preventDefault();
            document.body.style.cursor = "row-resize";
            dragRef.current = {
              kind: "dock",
              startY: e.clientY,
              startHeight: dockHeight,
            };
          }}
          className="h-1 w-full cursor-row-resize bg-transparent hover:bg-ct-accent transition-colors shrink-0"
        />
      )}

      {/* Services Title Bar */}
      <div className="h-8 px-3 border-b border-ct-border bg-ct-titlebar flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Plug className="w-3.5 h-3.5 text-ct-accent-fg shrink-0" />
          <span className="text-xs font-semibold text-ct-fg truncate">
            {t("mcp.console_title")}
          </span>
          <span
            className={`px-1.5 py-0.5 rounded-ct-xs text-[10px] font-medium border ${
              status?.enabled
                ? "bg-ct-success-soft border-ct-success-border text-ct-success-fg"
                : "bg-ct-elevated border-ct-border text-ct-fg-muted"
            }`}
          >
            {status?.enabled
              ? t("mcp.status_running", { count: liveClientCount })
              : t("mcp.status_stopped")}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <IconButton
            size="xs"
            onClick={onOpenSettings}
            title={t("mcp.drawer_open_settings")}
            icon={<Settings className="w-3.5 h-3.5" />}
          />
          {status?.enabled && (
            <IconButton
              size="xs"
              tone="danger"
              active={confirmPause}
              onClick={() => {
                if (!confirmPause) {
                  setConfirmPause(true);
                  return;
                }
                setConfirmPause(false);
                void setEnabled(false).then(() => onClose());
              }}
              title={confirmPause ? t("mcp.console_pause_confirm") : t("mcp.drawer_pause")}
              icon={<PowerOff className="w-3.5 h-3.5" />}
            />
          )}
          <IconButton
            size="xs"
            onClick={() => setIsMaximized((m) => !m)}
            title={isMaximized ? t("mcp.console_restore") : t("mcp.console_maximize")}
            icon={
              isMaximized ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )
            }
          />
          <IconButton
            size="xs"
            onClick={onClose}
            title={t("common.close")}
            icon={<X className="w-3.5 h-3.5" />}
          />
        </div>
      </div>

      {/* Master-Detail Body */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Pane: Sessions Tree */}
        <aside className="w-60 shrink-0 border-r border-ct-border bg-ct-panel flex flex-col min-h-0">
          <div className="h-8 px-2.5 border-b border-ct-border flex items-center justify-between shrink-0">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-ct-fg-muted">
              {t("mcp.console_sessions")} ({clients.length})
            </span>
            {hasDisconnected && (
              <IconButton
                size="xs"
                onClick={() => clearDisconnectedClients()}
                title={t("mcp.console_clear_disconnected")}
                icon={<Trash2 className="w-3 h-3" />}
              />
            )}
          </div>

          <div
            onContextMenu={openSessionsContextMenu}
            className="flex-1 min-h-0 overflow-y-auto p-1.5 space-y-0.5"
          >
            <MenuItemButton
              active={selectedClientId === null}
              onClick={() => setSelectedClientId(null)}
              className="w-full justify-between"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Plug className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t("mcp.console_all_sessions")}</span>
              </span>
              <span className="text-[10px] font-mono text-ct-fg-muted tabular-nums shrink-0">
                {activity.length}
              </span>
            </MenuItemButton>

            {clients.map((c) => {
              const isSelected = selectedClientId === c.client_id;
              return (
                <MenuItemButton
                  key={c.client_id}
                  active={isSelected}
                  onClick={() => setSelectedClientId(c.client_id)}
                  className="w-full justify-between"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        c.connected ? "bg-ct-success" : "bg-ct-fg-disabled"
                      }`}
                    />
                    <span className="truncate">
                      {c.client_name}{" "}
                      <span className="text-ct-fg-muted">
                        ({c.transport}){c.client_version ? ` ${formatVersion(c.client_version)}` : ""}
                      </span>
                    </span>
                  </span>
                  <span className="text-[10px] font-mono text-ct-fg-muted tabular-nums shrink-0">
                    {c.call_count}
                  </span>
                </MenuItemButton>
              );
            })}

            {clients.length === 0 && (
              <p className="px-2 py-3 text-[11px] text-ct-fg-muted">
                {t("mcp.drawer_no_clients")}
              </p>
            )}
          </div>
        </aside>

        {/* Right Pane: Sub-tabs + Table + Inspector */}
        <div className="flex-1 min-w-0 flex flex-col bg-ct-app min-h-0">
          {/* Sub-tabs Header */}
          <div className="h-9 px-2.5 border-b border-ct-border bg-ct-panel/40 flex items-center justify-between gap-2 shrink-0">
            <SegmentedControl
              size="sm"
              fullWidth={false}
              value={activeTab}
              onChange={(v) => setActiveTab(v as ConsoleTab)}
              options={[
                { value: "session", label: t("mcp.console_tab_session") },
                {
                  value: "tool_calls",
                  label: `${t("mcp.console_tab_tool_calls")} (${filteredActivity.length})`,
                },
                {
                  value: "tunnels",
                  label: `${t("mcp.console_tab_tunnels")} (${tunnels.length})`,
                },
              ]}
            />
          </div>

          {/* TOOL CALLS VIEW */}
          {activeTab === "tool_calls" && (
            <div
              ref={toolCallsAreaRef}
              className="flex-1 min-h-0 flex flex-col overflow-hidden"
            >
              {/* Filter Toolbar */}
              <div className="h-9 px-2.5 border-b border-ct-border bg-ct-panel/25 flex items-center gap-1.5 shrink-0">
                <IconButton
                  size="xs"
                  disabled={activity.length === 0}
                  onClick={() => clearActivity()}
                  title={t("mcp.drawer_clear_history")}
                  icon={<Trash2 className="w-3.5 h-3.5" />}
                />
                <IconButton
                  size="xs"
                  active={splitSideBySide}
                  tone="accent"
                  onClick={() => setSplitSideBySide((v) => !v)}
                  title={t("mcp.console_toggle_split")}
                  icon={<Columns2 className="w-3.5 h-3.5" />}
                />
                <IconButton
                  size="xs"
                  active={autoSelectLatest}
                  tone="accent"
                  onClick={() => setAutoSelectLatest((v) => !v)}
                  title={t("mcp.console_autoscroll")}
                  icon={<ArrowDownToLine className="w-3.5 h-3.5" />}
                />

                <div className="flex-1 min-w-0">
                  <Input
                    inputSize="sm"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder={t("mcp.console_search_placeholder")}
                    leftIcon={<Search className="w-3.5 h-3.5" />}
                    rightIcon={
                      searchQuery ? (
                        <IconButton
                          size="xs"
                          onClick={() => setSearchQuery("")}
                          title={t("mcp.console_clear_search")}
                          icon={<X className="w-3 h-3" />}
                        />
                      ) : undefined
                    }
                  />
                </div>

                <Select
                  selectSize="sm"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
                  containerClassName="w-36 shrink-0"
                  options={[
                    { value: "ALL", label: t("mcp.console_status_all") },
                    { value: "SUCCESS", label: t("mcp.console_status_success") },
                    { value: "REDACTED", label: t("mcp.console_status_redacted") },
                    { value: "DENIED", label: t("mcp.console_status_denied") },
                    { value: "ERROR", label: t("mcp.console_status_error") },
                  ]}
                />
              </div>

              {/* 6-Column High-Density Data Table */}
              <div
                ref={tableContainerRef}
                tabIndex={0}
                onKeyDown={handleTableKeyDown}
                className="flex-1 min-h-0 overflow-auto outline-none focus-visible:ring-1 focus-visible:ring-ct-accent mx-2.5 mt-2 rounded-ct-sm border border-ct-border bg-ct-app"
              >
                <table className="w-full border-separate border-spacing-0 text-left text-xs">
                  <thead className="text-[11px] font-medium text-ct-fg-muted">
                    <tr>
                      <th className="sticky top-0 z-10 bg-ct-panel border-b border-r border-ct-border py-1.5 px-2.5 w-24 font-medium">
                        {t("mcp.console_col_time")}
                      </th>
                      <th className="sticky top-0 z-10 bg-ct-panel border-b border-r border-ct-border py-1.5 px-2.5 font-medium">
                        {t("mcp.console_col_tool")}
                      </th>
                      <th className="sticky top-0 z-10 bg-ct-panel border-b border-r border-ct-border py-1.5 px-2.5 w-36 font-medium">
                        {t("mcp.console_col_client")}
                      </th>
                      <th className="sticky top-0 z-10 bg-ct-panel border-b border-r border-ct-border py-1.5 px-2.5 w-24 font-medium">
                        {t("mcp.console_col_status")}
                      </th>
                      <th className="sticky top-0 z-10 bg-ct-panel border-b border-r border-ct-border py-1.5 px-2.5 w-20 text-right font-medium">
                        {t("mcp.console_col_duration")}
                      </th>
                      <th className="sticky top-0 z-10 bg-ct-panel border-b border-ct-border py-1.5 px-2.5 w-36 font-medium">
                        {t("mcp.console_col_target")}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="font-mono text-[11px]">
                    {filteredActivity.length === 0 ? (
                      <tr>
                        <td
                          colSpan={6}
                          className="py-6 text-center font-sans text-xs text-ct-fg-muted"
                        >
                          {activity.length === 0
                            ? t("mcp.console_no_tool_calls")
                            : t("mcp.console_no_matching_calls")}
                        </td>
                      </tr>
                    ) : (
                      filteredActivity.map((item) => {
                        const isSelected = item.id === selectedEntryId;
                        const shortTool = item.tool_name.replace(/^coreterm_/, "");
                        const clientLabel = item.client_name || "MCP Client";
                        return (
                          <tr
                            key={item.id}
                            data-row-id={item.id}
                            aria-selected={isSelected}
                            onClick={() => {
                              setAutoSelectLatest(false);
                              setSelectedEntryId(item.id);
                            }}
                            onContextMenu={(e) => openRowContextMenu(e, item)}
                            className={`cursor-pointer transition-colors ${
                              isSelected
                                ? "bg-ct-accent-soft text-ct-fg"
                                : "hover:bg-ct-hover text-ct-fg-secondary"
                            }`}
                          >
                            <td className="border-b border-ct-border-subtle py-1 px-2.5 tabular-nums whitespace-nowrap text-ct-fg-muted">
                              {formatTime(item.timestamp_ms)}
                            </td>
                            <td
                              title={shortTool}
                              className="border-b border-ct-border-subtle py-1 px-2.5 font-medium text-ct-fg truncate max-w-[240px]"
                            >
                              {shortTool}
                            </td>
                            <td
                              title={clientLabel}
                              className="border-b border-ct-border-subtle py-1 px-2.5 truncate max-w-[160px]"
                            >
                              {clientLabel}
                            </td>
                            <td
                              className={`border-b border-ct-border-subtle py-1 px-2.5 font-semibold uppercase whitespace-nowrap ${statusTextClass(
                                item.status
                              )}`}
                            >
                              {item.status}
                            </td>
                            <td className="border-b border-ct-border-subtle py-1 px-2.5 text-right tabular-nums whitespace-nowrap text-ct-fg-muted">
                              {item.duration_ms} ms
                            </td>
                            <td
                              title={item.target || undefined}
                              className="border-b border-ct-border-subtle py-1 px-2.5 truncate max-w-[160px] text-ct-fg-muted"
                            >
                              {item.target || "—"}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Inspector Splitter */}
              <div
                role="separator"
                aria-orientation="horizontal"
                onMouseDown={(e) => {
                  e.preventDefault();
                  document.body.style.cursor = "row-resize";
                  dragRef.current = {
                    kind: "inspector",
                    startY: e.clientY,
                    startHeight: inspectorHeight,
                  };
                }}
                className="h-2 w-full cursor-row-resize flex items-center justify-center group shrink-0"
              >
                <div className="h-[2px] w-10 rounded-full bg-ct-border group-hover:bg-ct-accent transition-colors" />
              </div>

              {/* Request / Response Inspector */}
              <div
                style={{ height: `${inspectorHeight}px` }}
                className="shrink-0 min-h-[64px] overflow-hidden px-2.5 pb-2"
              >
                <McpPayloadInspector
                  entry={selectedEntry}
                  splitSideBySide={splitSideBySide}
                  onShowMenu={onShowMenu}
                />
              </div>
            </div>
          )}

          {/* SESSION VIEW (IntelliJ-style clean key-value list) */}
          {activeTab === "session" && (
            <div className="flex-1 min-h-0 overflow-auto p-4 space-y-5">
              {selectedClient ? (
                <dl className="grid grid-cols-[96px_1fr] gap-y-2.5 gap-x-4 text-xs max-w-md">
                  <dt className="text-ct-fg-muted">{t("mcp.console_col_client")}</dt>
                  <dd className="text-ct-fg font-medium select-text">
                    {selectedClient.client_name}
                  </dd>

                  <dt className="text-ct-fg-muted">{t("mcp.console_session_state")}</dt>
                  <dd className="flex items-center gap-1.5 text-ct-fg">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        selectedClient.connected ? "bg-ct-success" : "bg-ct-fg-disabled"
                      }`}
                    />
                    <span>
                      {selectedClient.connected
                        ? t("mcp.console_state_live")
                        : t("mcp.console_state_closed")}
                    </span>
                  </dd>

                  <dt className="text-ct-fg-muted">{t("mcp.console_session_version")}</dt>
                  <dd className="text-ct-fg font-mono select-text">
                    {selectedClient.client_version ? formatVersion(selectedClient.client_version) : "—"}
                  </dd>

                  <dt className="text-ct-fg-muted">{t("mcp.console_session_protocol")}</dt>
                  <dd className="text-ct-fg font-mono select-text">
                    {selectedClient.protocol_version || "—"}
                  </dd>

                  <dt className="text-ct-fg-muted">{t("mcp.console_session_transport")}</dt>
                  <dd className="text-ct-fg uppercase select-text">
                    {selectedClient.transport}
                  </dd>

                  <dt className="text-ct-fg-muted">{t("mcp.console_session_duration")}</dt>
                  <dd className="text-ct-fg tabular-nums">
                    {formatSessionDuration(
                      selectedClient.connected_at_ms,
                      selectedClient.disconnected_at_ms,
                      nowMs
                    )}
                  </dd>

                  <dt className="text-ct-fg-muted">{t("mcp.console_session_calls")}</dt>
                  <dd className="text-ct-fg tabular-nums">{selectedClient.call_count}</dd>
                </dl>
              ) : (
                <p className="text-xs text-ct-fg-muted">
                  {clients.length > 0
                    ? t("mcp.console_select_session_hint")
                    : t("mcp.drawer_no_clients")}
                </p>
              )}

              {(status?.trusted_hosts.length ?? 0) > 0 && (
                <div className="pt-3 border-t border-ct-border-subtle flex items-center justify-between gap-3 max-w-md">
                  <span className="text-xs text-ct-fg-muted">
                    {t("mcp.session_trust_desc", {
                      count: status?.trusted_hosts.length ?? 0,
                    })}
                  </span>
                  <Button
                    variant="outline"
                    size="xs"
                    leftIcon={<ShieldOff className="w-3 h-3" />}
                    onClick={async () => {
                      await clearSessionTrust();
                      alert.info(t("mcp.trust_cleared"));
                    }}
                  >
                    {t("mcp.clear_trust")}
                  </Button>
                </div>
              )}
            </div>
          )}

          {/* TUNNELS VIEW */}
          {activeTab === "tunnels" && (
            <div className="flex-1 min-h-0 overflow-auto">
              <table className="w-full border-separate border-spacing-0 text-left text-xs">
                <thead className="text-[11px] font-medium text-ct-fg-muted">
                  <tr>
                    <th className="sticky top-0 z-10 bg-ct-panel border-b border-r border-ct-border py-1.5 px-3 font-medium">
                      {t("mcp.console_tunnel_local")}
                    </th>
                    <th className="sticky top-0 z-10 bg-ct-panel border-b border-r border-ct-border py-1.5 px-3 font-medium">
                      {t("mcp.console_tunnel_remote")}
                    </th>
                    <th className="sticky top-0 z-10 bg-ct-panel border-b border-r border-ct-border py-1.5 px-3 font-medium">
                      {t("mcp.console_tunnel_host")}
                    </th>
                    <th className="sticky top-0 z-10 bg-ct-panel border-b border-ct-border py-1.5 px-3 text-right font-medium">
                      {t("mcp.console_tunnel_actions")}
                    </th>
                  </tr>
                </thead>
                <tbody className="font-mono text-[11px]">
                  {tunnels.length === 0 ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="py-8 text-center font-sans text-xs text-ct-fg-muted"
                      >
                        <div className="inline-flex items-center gap-1.5">
                          <Cable className="w-3.5 h-3.5" />
                          <span>{t("mcp.drawer_no_tunnels")}</span>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    tunnels.map((tun) => (
                      <tr
                        key={tun.tunnel_id}
                        onContextMenu={(e) => openTunnelContextMenu(e, tun)}
                        className="hover:bg-ct-hover"
                      >
                        <td className="border-b border-ct-border-subtle py-1.5 px-3 text-ct-fg select-text">
                          {tun.bind_address}:{tun.bind_port}
                        </td>
                        <td className="border-b border-ct-border-subtle py-1.5 px-3 text-ct-fg-secondary select-text">
                          {tun.target_host}:{tun.target_port}
                        </td>
                        <td className="border-b border-ct-border-subtle py-1.5 px-3 text-ct-fg-muted font-sans">
                          {tun.host_alias}
                        </td>
                        <td className="border-b border-ct-border-subtle py-1.5 px-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              variant="ghost"
                              size="xs"
                              leftIcon={<ExternalLink className="w-3 h-3" />}
                              title={t("mcp.console_tunnel_open_title", {
                                url: `http://${tun.bind_address}:${tun.bind_port}`,
                              })}
                              onClick={() =>
                                windowApi.windowOpenUrl(
                                  `http://${tun.bind_address}:${tun.bind_port}`
                                )
                              }
                            >
                              {t("mcp.console_tunnel_open")}
                            </Button>
                            <Button
                              variant="outline"
                              size="xs"
                              onClick={() => closeTunnel(tun.tunnel_id)}
                            >
                              {t("mcp.drawer_close_tunnel")}
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
