import React, { useEffect, useState } from "react";
import { Cable, ShieldOff } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import { Button } from "@/shared/ui";
import type { McpClientInfoDto, McpTunnelDto } from "../types";
import { formatMcpVersion } from "./McpSessionsSidebar";

function formatSessionDuration(
  connectedAtMs: number,
  disconnectedAtMs: number | null,
  nowMs: number
): string {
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

interface McpSessionDetailPaneProps {
  isActive: boolean;
  selectedClient: McpClientInfoDto | null;
  totalClients: number;
  trustedCount: number;
  onClearSessionTrust: () => void;
}

export const McpSessionDetailPane: React.FC<McpSessionDetailPaneProps> = ({
  isActive,
  selectedClient,
  totalClients,
  trustedCount,
  onClearSessionTrust,
}) => {
  const { t } = useI18n();
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!isActive) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isActive]);

  return (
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
            {selectedClient.client_version ? formatMcpVersion(selectedClient.client_version) : "—"}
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
          {totalClients > 0
            ? t("mcp.console_select_session_hint")
            : t("mcp.drawer_no_clients")}
        </p>
      )}

      {trustedCount > 0 && (
        <div className="pt-3 border-t border-ct-border-subtle flex items-center justify-between gap-3 max-w-md">
          <span className="text-xs text-ct-fg-muted">
            {t("mcp.session_trust_desc", { count: trustedCount })}
          </span>
          <Button
            variant="outline"
            size="sm"
            leftIcon={<ShieldOff className="w-3.5 h-3.5" />}
            onClick={onClearSessionTrust}
          >
            {t("mcp.clear_trust")}
          </Button>
        </div>
      )}
    </div>
  );
};

interface McpTunnelsPaneProps {
  tunnels: McpTunnelDto[];
  onOpenTunnelUrl: (url: string) => void;
  onTunnelContextMenu: (e: React.MouseEvent, tunnel: McpTunnelDto) => void;
}

export const McpTunnelsPane: React.FC<McpTunnelsPaneProps> = ({
  tunnels,
  onOpenTunnelUrl,
  onTunnelContextMenu,
}) => {
  const { t } = useI18n();

  return (
    <div className="flex-1 min-h-0 overflow-auto p-2.5">
      <div className="rounded-ct-sm border border-ct-border bg-ct-app overflow-hidden">
        <table className="w-full border-separate border-spacing-0 text-left text-xs">
          <thead className="text-[11px] font-medium text-ct-fg-muted">
            <tr>
              <th className="sticky top-0 z-10 bg-ct-panel border-b border-r border-ct-border py-1.5 px-3 font-medium">
                {t("mcp.console_tunnel_local")}
              </th>
              <th className="sticky top-0 z-10 bg-ct-panel border-b border-r border-ct-border py-1.5 px-3 font-medium">
                {t("mcp.console_tunnel_remote")}
              </th>
              <th className="sticky top-0 z-10 bg-ct-panel border-b border-ct-border py-1.5 px-3 font-medium">
                {t("mcp.console_tunnel_host")}
              </th>
            </tr>
          </thead>
          <tbody className="font-mono text-[11px]">
            {tunnels.length === 0 ? (
              <tr>
                <td
                  colSpan={3}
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
                  onDoubleClick={() =>
                    onOpenTunnelUrl(`http://${tun.bind_address}:${tun.bind_port}`)
                  }
                  onContextMenu={(e) => onTunnelContextMenu(e, tun)}
                  className="cursor-pointer hover:bg-ct-hover transition-colors"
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
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
