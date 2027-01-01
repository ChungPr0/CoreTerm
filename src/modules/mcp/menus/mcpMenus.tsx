import {
  ArrowDownToLine,
  Columns2,
  Copy,
  ExternalLink,
  Filter,
  Plug,
  RotateCcw,
  Search,
  Settings,
  ShieldOff,
  Trash2,
  X,
} from "lucide-react";
import type { TranslationParams } from "@/shared/i18n";
import type { ContextMenuEntry } from "@/shared/ui";
import type { McpActivityEntryDto, McpClientInfoDto, McpTunnelDto } from "../types";

type TranslateFn = (key: string, params?: TranslationParams) => string;
export type McpConsoleTab = "session" | "tool_calls" | "tunnels";

export interface BuildMcpGeneralPaneMenuOpts {
  t: TranslateFn;
  activeTab: McpConsoleTab;
  docSelection: string;
  trustedCount: number;
  hasActivity: boolean;
  onCopyText: (text: string) => void;
  onFocusSearch: () => void;
  onToggleSplit: () => void;
  onToggleAutoScroll: () => void;
  onClearSessionTrust: () => void;
  onOpenSettings: () => void;
  onClearHistory: () => void;
}

export function buildMcpGeneralPaneMenu({
  t,
  activeTab,
  docSelection,
  trustedCount,
  hasActivity,
  onCopyText,
  onFocusSearch,
  onToggleSplit,
  onToggleAutoScroll,
  onClearSessionTrust,
  onOpenSettings,
  onClearHistory,
}: BuildMcpGeneralPaneMenuOpts): ContextMenuEntry[] {
  const items: ContextMenuEntry[] = [];
  if (docSelection) {
    items.push(
      {
        id: "mcp-pane-copy",
        label: t("common.copy"),
        icon: <Copy className="w-3.5 h-3.5" />,
        shortcut: "Ctrl+C",
        onSelect: () => onCopyText(docSelection),
      },
      { type: "separator", id: "mcp-pane-copy-sep" }
    );
  }

  items.push({
    id: "mcp-pane-find",
    label: t("ctx.find"),
    icon: <Search className="w-3.5 h-3.5 text-ct-accent-fg" />,
    shortcut: "Ctrl+F",
    onSelect: onFocusSearch,
  });

  if (activeTab === "tool_calls") {
    items.push(
      {
        id: "mcp-pane-split",
        label: t("mcp.console_toggle_split"),
        icon: <Columns2 className="w-3.5 h-3.5" />,
        onSelect: onToggleSplit,
      },
      {
        id: "mcp-pane-autoscroll",
        label: t("mcp.console_autoscroll"),
        icon: <ArrowDownToLine className="w-3.5 h-3.5" />,
        onSelect: onToggleAutoScroll,
      }
    );
  }

  if (activeTab === "session" && trustedCount > 0) {
    items.push({
      id: "mcp-pane-clear-trust",
      label: t("mcp.clear_trust"),
      icon: <ShieldOff className="w-3.5 h-3.5" />,
      onSelect: onClearSessionTrust,
    });
  }

  items.push(
    { type: "separator", id: "mcp-pane-sep" },
    {
      id: "mcp-pane-settings",
      label: t("mcp.drawer_open_settings"),
      icon: <Settings className="w-3.5 h-3.5" />,
      onSelect: onOpenSettings,
    },
    {
      id: "mcp-pane-clear-history",
      label: t("mcp.drawer_clear_history"),
      icon: <Trash2 className="w-3.5 h-3.5" />,
      danger: true,
      disabled: !hasActivity,
      onSelect: onClearHistory,
    }
  );
  return items;
}

export interface BuildMcpRowMenuOpts {
  t: TranslateFn;
  item: McpActivityEntryDto;
  onCopyText: (text: string) => void;
  onFilterByTool: (shortName: string) => void;
  onOpenSettings: () => void;
  onClearHistory: () => void;
}

export function buildMcpRowMenu({
  t,
  item,
  onCopyText,
  onFilterByTool,
  onOpenSettings,
  onClearHistory,
}: BuildMcpRowMenuOpts): ContextMenuEntry[] {
  const shortName = item.tool_name.replace(/^coreterm_/, "");
  return [
    {
      id: "mcp-row-copy-req",
      label: t("mcp.ctx_copy_request"),
      icon: <Copy className="w-3.5 h-3.5" />,
      onSelect: () => onCopyText(item.request_json || "{}"),
    },
    {
      id: "mcp-row-copy-res",
      label: t("mcp.ctx_copy_response"),
      icon: <Copy className="w-3.5 h-3.5" />,
      disabled: !item.response_json,
      onSelect: () => onCopyText(item.response_json),
    },
    {
      id: "mcp-row-copy-tool",
      label: t("mcp.ctx_copy_tool"),
      icon: <Copy className="w-3.5 h-3.5" />,
      onSelect: () => onCopyText(shortName),
    },
    { type: "separator", id: "mcp-row-sep" },
    {
      id: "mcp-row-filter",
      label: t("mcp.ctx_filter_tool"),
      icon: <Filter className="w-3.5 h-3.5" />,
      onSelect: () => onFilterByTool(shortName),
    },
    {
      id: "mcp-row-settings",
      label: t("mcp.drawer_open_settings"),
      icon: <Settings className="w-3.5 h-3.5" />,
      onSelect: onOpenSettings,
    },
    {
      id: "mcp-row-clear",
      label: t("mcp.drawer_clear_history"),
      icon: <Trash2 className="w-3.5 h-3.5" />,
      danger: true,
      onSelect: onClearHistory,
    },
  ];
}

export interface BuildMcpTunnelMenuOpts {
  t: TranslateFn;
  tunnel: McpTunnelDto;
  onOpenUrl: (url: string) => void;
  onCopyText: (text: string) => void;
  onCloseTunnel: (tunnelId: string) => void;
}

export function buildMcpTunnelMenu({
  t,
  tunnel,
  onOpenUrl,
  onCopyText,
  onCloseTunnel,
}: BuildMcpTunnelMenuOpts): ContextMenuEntry[] {
  const localAddr = `${tunnel.bind_address}:${tunnel.bind_port}`;
  return [
    {
      id: "mcp-tun-open",
      label: t("mcp.console_tunnel_open"),
      icon: <ExternalLink className="w-3.5 h-3.5" />,
      onSelect: () => onOpenUrl(`http://${localAddr}`),
    },
    {
      id: "mcp-tun-copy",
      label: t("mcp.ctx_copy_local_addr"),
      icon: <Copy className="w-3.5 h-3.5" />,
      onSelect: () => onCopyText(localAddr),
    },
    { type: "separator", id: "mcp-tun-sep" },
    {
      id: "mcp-tun-close",
      label: t("mcp.drawer_close_tunnel"),
      icon: <X className="w-3.5 h-3.5" />,
      danger: true,
      onSelect: () => onCloseTunnel(tunnel.tunnel_id),
    },
  ];
}

export interface BuildMcpSessionsMenuOpts {
  t: TranslateFn;
  client?: McpClientInfoDto;
  selectedClientId: string | null;
  hasDisconnected: boolean;
  onCopyText: (text: string) => void;
  onSelectAll: () => void;
  onClearDisconnected: () => void;
  onOpenSettings: () => void;
}

export function buildMcpSessionsMenu({
  t,
  client,
  selectedClientId,
  hasDisconnected,
  onCopyText,
  onSelectAll,
  onClearDisconnected,
  onOpenSettings,
}: BuildMcpSessionsMenuOpts): ContextMenuEntry[] {
  const items: ContextMenuEntry[] = [];
  if (client) {
    items.push(
      {
        id: "mcp-sess-copy-name",
        label: t("common.copy"),
        icon: <Copy className="w-3.5 h-3.5" />,
        onSelect: () => onCopyText(client.client_name),
      },
      { type: "separator", id: "mcp-sess-client-sep" }
    );
  }
  items.push(
    {
      id: "mcp-sess-all",
      label: t("mcp.console_all_sessions"),
      icon: <Plug className="w-3.5 h-3.5" />,
      disabled: selectedClientId === null && !client,
      onSelect: onSelectAll,
    },
    {
      id: "mcp-sess-clear",
      label: t("mcp.console_clear_disconnected"),
      icon: <Trash2 className="w-3.5 h-3.5" />,
      disabled: !hasDisconnected,
      onSelect: onClearDisconnected,
    },
    { type: "separator", id: "mcp-sess-sep" },
    {
      id: "mcp-sess-settings",
      label: t("mcp.drawer_open_settings"),
      icon: <Settings className="w-3.5 h-3.5" />,
      onSelect: onOpenSettings,
    }
  );
  return items;
}

export interface BuildMcpSplitDividerMenuOpts {
  t: TranslateFn;
  onResetSplit: () => void;
  splitSideBySide?: boolean;
  onToggleSplit?: () => void;
}

export function buildMcpSplitDividerMenu({
  t,
  onResetSplit,
  splitSideBySide,
  onToggleSplit,
}: BuildMcpSplitDividerMenuOpts): ContextMenuEntry[] {
  const items: ContextMenuEntry[] = [
    {
      id: "mcp-split-reset",
      label: t("ctx.reset_split"),
      icon: <RotateCcw className="w-3.5 h-3.5 text-ct-accent-fg" />,
      onSelect: onResetSplit,
    },
  ];

  if (onToggleSplit) {
    items.push({
      id: "mcp-split-toggle",
      label: t("mcp.console_toggle_split"),
      icon: <Columns2 className="w-3.5 h-3.5" />,
      ...(typeof splitSideBySide === "boolean"
        ? {
            badge: {
              text: splitSideBySide ? t("ctx.state_on") : t("ctx.state_off"),
              active: splitSideBySide,
            },
          }
        : {}),
      onSelect: onToggleSplit,
    });
  }

  return items;
}
