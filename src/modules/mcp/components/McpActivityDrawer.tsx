import React, { useRef } from "react";
import {
  Activity,
  Cable,
  Plug,
  PowerOff,
  Settings,
  Trash2,
  X,
} from "lucide-react";
import { useI18n } from "@/shared/i18n";
import { Button, IconButton } from "@/shared/ui";
import { useMcpStore } from "../hooks/useMcpStore";

interface McpActivityDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  onOpenSettings: () => void;
}

export const McpActivityDrawer: React.FC<McpActivityDrawerProps> = ({
  isOpen,
  onClose,
  onOpenSettings,
}) => {
  const { t } = useI18n();
  const status = useMcpStore((s) => s.status);
  const activity = useMcpStore((s) => s.activity);
  const setEnabled = useMcpStore((s) => s.setEnabled);
  const closeTunnel = useMcpStore((s) => s.closeTunnel);
  const clearActivity = useMcpStore((s) => s.clearActivity);
  const backdropMouseDownRef = useRef(false);

  const clients = status?.connected_clients ?? [];
  const tunnels = status?.active_tunnels ?? [];

  return (
    <>
      {isOpen && (
        <div
          onMouseDown={(e) => {
            backdropMouseDownRef.current = e.button === 0 && e.target === e.currentTarget;
          }}
          onClick={(e) => {
            const startedOnBackdrop = backdropMouseDownRef.current;
            backdropMouseDownRef.current = false;
            if (startedOnBackdrop && e.target === e.currentTarget) {
              onClose();
            }
          }}
          className="absolute inset-0 z-30 bg-ct-backdrop backdrop-blur-[1px]"
        />
      )}

      <aside
        aria-hidden={!isOpen}
        className={`absolute inset-y-0 right-0 z-40 w-96 max-w-[92vw] bg-ct-panel border-l border-ct-border flex flex-col select-none transition-transform duration-200 ease-out ${
          isOpen
            ? "translate-x-0 shadow-ct-modal"
            : "translate-x-full pointer-events-none shadow-none"
        }`}
      >
        <div className="h-11 px-3 border-b border-ct-border flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-6 h-6 rounded-ct-md bg-ct-accent-soft border border-ct-accent-border flex items-center justify-center text-ct-accent-fg shrink-0">
              <Plug className="w-3.5 h-3.5" />
            </div>
            <h2 className="text-xs font-semibold text-ct-fg truncate">
              {t("mcp.drawer_title")}
            </h2>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <IconButton
              size="sm"
              onClick={() => {
                onClose();
                onOpenSettings();
              }}
              title={t("mcp.drawer_open_settings")}
              icon={<Settings className="w-3.5 h-3.5" />}
            />
            {status?.enabled && (
              <IconButton
                size="sm"
                tone="danger"
                onClick={() => setEnabled(false).then(() => onClose())}
                title={t("mcp.drawer_pause")}
                icon={<PowerOff className="w-3.5 h-3.5" />}
              />
            )}
            <IconButton
              size="sm"
              onClick={onClose}
              title={t("common.close")}
              icon={<X className="w-3.5 h-3.5" />}
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-4">
          {/* Connected Clients */}
          <div className="space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-ct-fg-muted">
              {t("mcp.drawer_clients")} ({clients.length})
            </div>
            {clients.length === 0 ? (
              <p className="text-xs text-ct-fg-muted px-2.5 py-2 rounded-ct-md bg-ct-elevated/40 border border-ct-border">
                {t("mcp.drawer_no_clients")}
              </p>
            ) : (
              <div className="space-y-1">
                {clients.map((c) => (
                  <div
                    key={c.client_id}
                    className="flex items-center justify-between px-2.5 py-1.5 rounded-ct-md bg-ct-elevated border border-ct-border text-xs"
                  >
                    <span className="font-medium text-ct-fg truncate">
                      {c.process_name || "MCP Client"}
                    </span>
                    {c.pid != null && (
                      <span className="text-[10px] font-mono text-ct-fg-muted">
                        PID {c.pid}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Active Ephemeral Tunnels */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-ct-fg-muted">
              <Cable className="w-3 h-3" />
              <span>
                {t("mcp.drawer_tunnels")} ({tunnels.length})
              </span>
            </div>
            {tunnels.length === 0 ? (
              <p className="text-xs text-ct-fg-muted px-2.5 py-2 rounded-ct-md bg-ct-elevated/40 border border-ct-border">
                {t("mcp.drawer_no_tunnels")}
              </p>
            ) : (
              <div className="space-y-1.5">
                {tunnels.map((tun) => (
                  <div
                    key={tun.tunnel_id}
                    className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-ct-md bg-ct-elevated border border-ct-border"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-mono text-ct-fg truncate select-text">
                        {tun.bind_address}:{tun.bind_port} → {tun.target_host}:{tun.target_port}
                      </div>
                      <div className="text-[10px] text-ct-fg-muted truncate">
                        {tun.host_alias}
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={() => closeTunnel(tun.tunnel_id)}
                    >
                      {t("mcp.drawer_close_tunnel")}
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Recent Activity */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-ct-fg-muted">
                <Activity className="w-3 h-3" />
                <span>
                  {t("mcp.drawer_history")} ({activity.length})
                </span>
              </div>
              {activity.length > 0 && (
                <Button
                  variant="ghost"
                  size="xs"
                  leftIcon={<Trash2 className="w-3 h-3" />}
                  onClick={() => clearActivity()}
                >
                  {t("mcp.drawer_clear_history")}
                </Button>
              )}
            </div>

            {activity.length === 0 ? (
              <p className="text-xs text-ct-fg-muted px-2.5 py-2 rounded-ct-md bg-ct-elevated/40 border border-ct-border">
                {t("mcp.drawer_no_history")}
              </p>
            ) : (
              <div className="space-y-1.5">
                {activity.map((item) => {
                  const isErr = item.status !== "ok";
                  return (
                    <div
                      key={item.id}
                      className="px-2.5 py-2 rounded-ct-md bg-ct-elevated/60 border border-ct-border space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-mono font-semibold text-ct-fg truncate">
                          {item.tool_name.replace(/^coreterm_/, "")}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span className="text-[10px] font-mono text-ct-fg-muted">
                            {item.duration_ms}ms
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded-ct-xs text-[9px] font-semibold uppercase border ${
                              isErr
                                ? "bg-ct-danger-soft border-ct-danger-border text-ct-danger-fg"
                                : "bg-ct-success-soft border-ct-success-border text-ct-success-fg"
                            }`}
                          >
                            {item.status}
                          </span>
                        </div>
                      </div>
                      <div className="text-[11px] text-ct-fg-secondary break-all select-text">
                        {item.host_label ? `[${item.host_label}] ` : ""}
                        {item.summary}
                      </div>
                      {item.detail && isErr && (
                        <div className="text-[10px] text-ct-danger-fg break-all select-text">
                          {item.detail}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </aside>
    </>
  );
};
