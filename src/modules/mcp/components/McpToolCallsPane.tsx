import React, { useRef, useState } from "react";
import { ArrowDownToLine, Columns2, Search, X } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import {
  IconButton,
  Input,
  Select,
  SplitDivider,
  type ContextMenuEntry,
} from "@/shared/ui";
import { buildMcpSplitDividerMenu } from "../menus/mcpMenus";
import type { McpActivityEntryDto } from "../types";
import { McpPayloadInspector } from "./McpPayloadInspector";

export type McpStatusFilter = "ALL" | "SUCCESS" | "REDACTED" | "DENIED" | "ERROR";

const MIN_INSPECTOR_HEIGHT = 80;
const DEFAULT_INSPECTOR_HEIGHT = 220;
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
  } catch {}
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

interface McpToolCallsPaneProps {
  totalActivityCount: number;
  filteredActivity: McpActivityEntryDto[];
  selectedEntry: McpActivityEntryDto | null;
  selectedEntryId: string | null;
  searchQuery: string;
  statusFilter: McpStatusFilter;
  splitSideBySide: boolean;
  autoSelectLatest: boolean;
  searchInputRef: React.RefObject<HTMLInputElement>;
  onSearchQueryChange: (q: string) => void;
  onStatusFilterChange: (filter: McpStatusFilter) => void;
  onToggleSplit: () => void;
  onToggleAutoSelectLatest: () => void;
  onSelectEntry: (id: string) => void;
  onRowContextMenu: (e: React.MouseEvent, item: McpActivityEntryDto) => void;
  onShowMenu: (x: number, y: number, items: ContextMenuEntry[]) => void;
}

export const McpToolCallsPane: React.FC<McpToolCallsPaneProps> = ({
  totalActivityCount,
  filteredActivity,
  selectedEntry,
  selectedEntryId,
  searchQuery,
  statusFilter,
  splitSideBySide,
  autoSelectLatest,
  searchInputRef,
  onSearchQueryChange,
  onStatusFilterChange,
  onToggleSplit,
  onToggleAutoSelectLatest,
  onSelectEntry,
  onRowContextMenu,
  onShowMenu,
}) => {
  const { t } = useI18n();
  const toolCallsAreaRef = useRef<HTMLDivElement | null>(null);
  const tableContainerRef = useRef<HTMLDivElement | null>(null);
  const inspectorWrapRef = useRef<HTMLDivElement | null>(null);
  const [inspectorHeight, setInspectorHeight] = useState(() =>
    readStoredHeight(STORAGE_INSPECTOR_HEIGHT, DEFAULT_INSPECTOR_HEIGHT, MIN_INSPECTOR_HEIGHT)
  );

  const resetInspectorHeight = () => {
    setInspectorHeight(DEFAULT_INSPECTOR_HEIGHT);
    writeStoredHeight(STORAGE_INSPECTOR_HEIGHT, DEFAULT_INSPECTOR_HEIGHT);
  };

  const handleTableKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (filteredActivity.length === 0) return;
    const idx = filteredActivity.findIndex((item) => item.id === selectedEntryId);
    let nextId: string | null = null;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      const next = Math.min(filteredActivity.length - 1, idx < 0 ? 0 : idx + 1);
      nextId = filteredActivity[next].id;
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      const prev = Math.max(0, idx <= 0 ? 0 : idx - 1);
      nextId = filteredActivity[prev].id;
    }
    if (nextId) {
      onSelectEntry(nextId);
      const row = tableContainerRef.current?.querySelector<HTMLElement>(
        `tr[data-row-id="${CSS.escape(nextId)}"]`
      );
      row?.scrollIntoView({ block: "nearest" });
    }
  };

  return (
    <div
      ref={toolCallsAreaRef}
      className="flex-1 min-h-0 flex flex-col overflow-hidden"
    >
      <div className="h-9 px-2.5 border-b border-ct-border bg-ct-panel/25 flex items-center gap-1.5 shrink-0">
        <IconButton
          size="xs"
          active={splitSideBySide}
          tone="accent"
          onClick={onToggleSplit}
          title={t("mcp.console_toggle_split")}
          icon={<Columns2 className="w-3.5 h-3.5" />}
        />
        <IconButton
          size="xs"
          active={autoSelectLatest}
          tone="accent"
          onClick={onToggleAutoSelectLatest}
          title={t("mcp.console_autoscroll")}
          icon={<ArrowDownToLine className="w-3.5 h-3.5" />}
        />

        <div className="flex-1 min-w-0">
          <Input
            ref={searchInputRef}
            inputSize="sm"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && searchQuery) {
                e.preventDefault();
                e.stopPropagation();
                onSearchQueryChange("");
              }
            }}
            placeholder={t("mcp.console_search_placeholder")}
            leftIcon={<Search className="w-3.5 h-3.5" />}
            rightIcon={
              searchQuery ? (
                <IconButton
                  size="xs"
                  onClick={() => onSearchQueryChange("")}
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
          onChange={(e) => onStatusFilterChange(e.target.value as McpStatusFilter)}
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

      <div
        ref={tableContainerRef}
        tabIndex={0}
        onKeyDown={handleTableKeyDown}
        className="flex-1 min-h-0 overflow-auto outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ct-accent bg-ct-app"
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
                  className="py-8 text-center font-sans text-xs text-ct-fg-muted"
                >
                  {totalActivityCount === 0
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
                    onClick={() => onSelectEntry(item.id)}
                    onContextMenu={(e) => onRowContextMenu(e, item)}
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

      <SplitDivider
        orientation="horizontal"
        onDragStart={(e) => {
          const startY = e.clientY;
          const startHeight =
            inspectorWrapRef.current?.clientHeight ?? inspectorHeight;
          return (ev) => {
            const areaH = toolCallsAreaRef.current?.clientHeight ?? 500;
            const maxInsp = Math.max(MIN_INSPECTOR_HEIGHT, areaH - 80);
            const nextInsp = Math.max(
              MIN_INSPECTOR_HEIGHT,
              Math.min(maxInsp, startHeight + (startY - ev.clientY))
            );
            setInspectorHeight(nextInsp);
            writeStoredHeight(STORAGE_INSPECTOR_HEIGHT, nextInsp);
          };
        }}
        onReset={resetInspectorHeight}
        onContextMenu={(e) =>
          onShowMenu(
            e.clientX,
            e.clientY,
            buildMcpSplitDividerMenu({
              t,
              onResetSplit: resetInspectorHeight,
              splitSideBySide,
              onToggleSplit,
            })
          )
        }
      />

      <div
        ref={inspectorWrapRef}
        style={{ height: `${inspectorHeight}px` }}
        className="shrink-0 min-h-[80px] max-h-[calc(100%-80px)] overflow-hidden"
      >
        <McpPayloadInspector
          entry={selectedEntry}
          splitSideBySide={splitSideBySide}
          onToggleSplit={onToggleSplit}
          onShowMenu={onShowMenu}
        />
      </div>
    </div>
  );
};
