import React from "react";
import { Plug } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import { MenuItemButton } from "@/shared/ui";
import type { McpClientInfoDto } from "../types";

export function formatMcpVersion(version: string): string {
  const trimmed = version.trim();
  if (!trimmed) return "";
  return /^[vV]/.test(trimmed) ? trimmed : `v${trimmed}`;
}

interface McpSessionsSidebarProps {
  widthPx: number;
  clients: McpClientInfoDto[];
  selectedClientId: string | null;
  totalActivityCount: number;
  onSelectClient: (clientId: string | null) => void;
  onContextMenu: (e: React.MouseEvent, client?: McpClientInfoDto) => void;
}

export const McpSessionsSidebar: React.FC<McpSessionsSidebarProps> = ({
  widthPx,
  clients,
  selectedClientId,
  totalActivityCount,
  onSelectClient,
  onContextMenu,
}) => {
  const { t } = useI18n();

  return (
    <aside
      style={{ width: `${widthPx}px` }}
      onContextMenu={(e) => onContextMenu(e)}
      className="shrink-0 min-w-[160px] max-w-[calc(100%-260px)] bg-ct-panel flex flex-col min-h-0"
    >
      <div className="h-9 px-3 border-b border-ct-border flex items-center justify-between shrink-0">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-ct-fg-muted">
          {t("mcp.console_sessions")} ({clients.length})
        </span>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-1.5 space-y-0.5">
        <MenuItemButton
          active={selectedClientId === null}
          onClick={() => onSelectClient(null)}
          onContextMenu={(e) => onContextMenu(e)}
          className="w-full justify-between"
        >
          <span className="flex items-center gap-2 min-w-0">
            <Plug className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{t("mcp.console_all_sessions")}</span>
          </span>
          <span className="text-[10px] font-mono text-ct-fg-muted tabular-nums shrink-0">
            {totalActivityCount}
          </span>
        </MenuItemButton>

        {clients.map((c) => (
          <MenuItemButton
            key={c.client_id}
            active={selectedClientId === c.client_id}
            onClick={() => onSelectClient(c.client_id)}
            onContextMenu={(e) => onContextMenu(e, c)}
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
                  ({c.transport}){c.client_version ? ` ${formatMcpVersion(c.client_version)}` : ""}
                </span>
              </span>
            </span>
            <span className="text-[10px] font-mono text-ct-fg-muted tabular-nums shrink-0">
              {c.call_count}
            </span>
          </MenuItemButton>
        ))}

        {clients.length === 0 && (
          <p className="px-2 py-3 text-[11px] text-ct-fg-muted">
            {t("mcp.drawer_no_clients")}
          </p>
        )}
      </div>
    </aside>
  );
};
