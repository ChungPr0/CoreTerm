import React, { useEffect, useMemo, useState } from "react";
import { Check, Copy, Plug, RefreshCw, ShieldOff } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import { Button, Input, Switch, useAlert } from "@/shared/ui";
import { copyText } from "@/shared/utils/clipboard";
import {
  matchesSettingsQuery,
  SettingsCard,
  SettingsRow,
  SettingsSectionHeader,
} from "@/modules/settings/components/SettingsPrimitives";
import { useMcpStore } from "../hooks/useMcpStore";

interface McpSettingsSectionProps {
  query: string;
}

export const McpSettingsSection: React.FC<McpSettingsSectionProps> = ({ query }) => {
  const { t } = useI18n();
  const alert = useAlert();
  const status = useMcpStore((s) => s.status);
  const refreshStatus = useMcpStore((s) => s.refreshStatus);
  const setEnabled = useMcpStore((s) => s.setEnabled);
  const setHttpConfig = useMcpStore((s) => s.setHttpConfig);
  const regenerateHttpToken = useMcpStore((s) => s.regenerateHttpToken);
  const clearSessionTrust = useMcpStore((s) => s.clearSessionTrust);

  const [portDraft, setPortDraft] = useState<string>("38450");

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    if (status?.http_port) {
      setPortDraft(String(status.http_port));
    }
  }, [status?.http_port]);

  const stdioConfigJson = useMemo(() => {
    const exe = status?.executable_path || "coreterm.exe";
    return JSON.stringify(
      {
        mcpServers: {
          coreterm: {
            command: exe,
            args: ["--mcp"],
          },
        },
      },
      null,
      2
    );
  }, [status?.executable_path]);

  const sseConfigJson = useMemo(() => {
    const url = status?.http_sse_url || "http://127.0.0.1:38450/sse";
    const token = status?.http_token || "";
    return JSON.stringify(
      {
        mcpServers: {
          coreterm: {
            url,
            headers: {
              Authorization: `Bearer ${token}`,
            },
          },
        },
      },
      null,
      2
    );
  }, [status?.http_sse_url, status?.http_token]);

  const httpStreamConfigJson = useMemo(() => {
    const url = status?.http_url || "http://127.0.0.1:38450/stream";
    const token = status?.http_token || "";
    return JSON.stringify(
      {
        mcpServers: {
          coreterm: {
            url,
            headers: {
              Authorization: `Bearer ${token}`,
            },
          },
        },
      },
      null,
      2
    );
  }, [status?.http_url, status?.http_token]);

  const showEnable = matchesSettingsQuery(
    query,
    t("mcp.title"),
    t("mcp.enable_title"),
    t("mcp.enable_desc"),
    t("mcp.global_config_title"),
    "mcp",
    "ai",
    "agent",
    "port",
    "sse",
    "stream",
    "http"
  );
  const showManual = matchesSettingsQuery(
    query,
    t("mcp.manual_config_title"),
    t("mcp.manual_config_desc"),
    "stdio",
    "sse",
    "http",
    "stream",
    "config"
  );
  const showTrust = matchesSettingsQuery(
    query,
    t("mcp.session_trust_title"),
    t("mcp.session_trust_desc", { count: status?.trusted_hosts.length ?? 0 }),
    "trust",
    "approval"
  );

  if (!showEnable && !showManual && !showTrust) {
    return null;
  }

  const enabled = Boolean(status?.enabled);
  const httpPort = status?.http_port ?? 38450;
  const sseUrl = status?.http_sse_url || `http://127.0.0.1:${httpPort}/sse`;
  const streamUrl = status?.http_url || `http://127.0.0.1:${httpPort}/stream`;
  const liveClientCount = (status?.connected_clients ?? []).filter((c) => c.connected).length;
  const trustedCount = status?.trusted_hosts.length ?? 0;

  const commitPort = () => {
    const parsed = Number.parseInt(portDraft, 10);
    const valid = Number.isFinite(parsed) && parsed >= 1024 && parsed <= 65535 ? parsed : 38450;
    setPortDraft(String(valid));
    if (valid !== httpPort) {
      void setHttpConfig(true, valid).catch((err) => alert.error(String(err)));
    }
  };

  return (
    <section className="space-y-4">
      <SettingsSectionHeader
        icon={<Plug className="w-4 h-4" />}
        title={t("mcp.title")}
        description={t("mcp.desc")}
      />

      {showEnable && (
        <>
          <SettingsCard>
            <SettingsRow
              title={t("mcp.enable_title")}
              description={
                enabled
                  ? t("mcp.status_running", { count: liveClientCount })
                  : t("mcp.enable_desc")
              }
            >
              <Switch
                checked={enabled}
                aria-label={t("mcp.enable_title")}
                onChange={(next) => {
                  void setEnabled(next).catch((err) => {
                    alert.error(String(err));
                  });
                }}
              />
            </SettingsRow>
          </SettingsCard>

          <SettingsCard title={t("mcp.global_config_title")}>
            <SettingsRow title={t("mcp.http_port_label")}>
              <Input
                inputSize="sm"
                type="number"
                min={1024}
                max={65535}
                value={portDraft}
                onChange={(e) => setPortDraft(e.target.value)}
                onBlur={commitPort}
                onKeyDown={(e) => {
                  if (e.key === "Enter") commitPort();
                }}
                aria-label={t("mcp.http_port_label")}
                className="font-mono"
                containerClassName="w-28"
              />
            </SettingsRow>

            <SettingsRow title="SSE">
              <code className="px-2 py-1 rounded-ct-sm border border-ct-border-subtle bg-ct-panel text-[11px] font-mono text-ct-fg-secondary select-text">
                {sseUrl}
              </code>
              <Button
                variant="outline"
                size="xs"
                leftIcon={<Copy className="w-3 h-3" />}
                onClick={async () => {
                  await copyText(sseUrl);
                  alert.success(t("mcp.copied_url"));
                }}
              >
                {t("common.copy")}
              </Button>
            </SettingsRow>

            <SettingsRow title="HTTP Stream">
              <code className="px-2 py-1 rounded-ct-sm border border-ct-border-subtle bg-ct-panel text-[11px] font-mono text-ct-fg-secondary select-text">
                {streamUrl}
              </code>
              <Button
                variant="outline"
                size="xs"
                leftIcon={<Copy className="w-3 h-3" />}
                onClick={async () => {
                  await copyText(streamUrl);
                  alert.success(t("mcp.copied_url"));
                }}
              >
                {t("common.copy")}
              </Button>
            </SettingsRow>

            <SettingsRow title={t("mcp.http_token_label")}>
              <code className="px-2 py-1 rounded-ct-sm border border-ct-border-subtle bg-ct-panel text-[11px] font-mono text-ct-fg-secondary select-text max-w-[240px] truncate">
                {status?.http_token || "—"}
              </code>
              <Button
                variant="outline"
                size="xs"
                disabled={!status?.http_token}
                leftIcon={<Copy className="w-3 h-3" />}
                onClick={async () => {
                  if (!status?.http_token) return;
                  await copyText(status.http_token);
                  alert.success(t("mcp.console_copied_payload"));
                }}
              >
                {t("common.copy")}
              </Button>
              <Button
                variant="outline"
                size="xs"
                leftIcon={<RefreshCw className="w-3 h-3" />}
                onClick={async () => {
                  await regenerateHttpToken();
                  alert.info(t("mcp.http_token_regenerated"));
                }}
              >
                {t("mcp.http_regen_token")}
              </Button>
            </SettingsRow>
          </SettingsCard>
        </>
      )}

      {showManual && (
        <SettingsCard title={t("mcp.manual_config_title")}>
          <SettingsRow
            title={t("mcp.config_title")}
            description={t("mcp.manual_config_desc")}
            stacked
          >
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  await copyText(sseConfigJson);
                  alert.success(t("mcp.copied_sse_config"));
                }}
              >
                {t("mcp.copy_sse_config")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  await copyText(stdioConfigJson);
                  alert.success(t("mcp.copied_stdio_config"));
                }}
              >
                {t("mcp.copy_stdio_config")}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  await copyText(httpStreamConfigJson);
                  alert.success(t("mcp.copied_http_stream_config"));
                }}
              >
                {t("mcp.copy_http_stream_config")}
              </Button>
            </div>
          </SettingsRow>
        </SettingsCard>
      )}

      {showTrust && (
        <SettingsCard>
          <SettingsRow
            title={t("mcp.session_trust_title")}
            description={t("mcp.session_trust_desc", { count: trustedCount })}
          >
            <Button
              variant="outline"
              size="sm"
              disabled={trustedCount === 0}
              leftIcon={
                trustedCount > 0 ? (
                  <ShieldOff className="w-3.5 h-3.5" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )
              }
              onClick={async () => {
                await clearSessionTrust();
                alert.info(t("mcp.trust_cleared"));
              }}
            >
              {t("mcp.clear_trust")}
            </Button>
          </SettingsRow>
        </SettingsCard>
      )}
    </section>
  );
};
