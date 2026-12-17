import React, { useEffect, useMemo } from "react";
import { Check, Copy, Plug, ShieldOff } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import { Button, Switch, useAlert } from "@/shared/ui";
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
  const clearSessionTrust = useMcpStore((s) => s.clearSessionTrust);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  const configJson = useMemo(() => {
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

  const showEnable = matchesSettingsQuery(
    query,
    t("mcp.title"),
    t("mcp.enable_title"),
    t("mcp.enable_desc"),
    "mcp",
    "ai",
    "agent"
  );
  const showConfig = matchesSettingsQuery(
    query,
    t("mcp.config_title"),
    t("mcp.config_desc"),
    "stdio",
    "json",
    "claude",
    "cursor",
    "pipe"
  );
  const showTrust = matchesSettingsQuery(
    query,
    t("mcp.session_trust_title"),
    t("mcp.session_trust_desc", { count: status?.trusted_hosts.length ?? 0 }),
    "trust",
    "approval"
  );

  if (!showEnable && !showConfig && !showTrust) {
    return null;
  }

  const enabled = Boolean(status?.enabled);
  const clientCount = status?.connected_clients.length ?? 0;
  const trustedCount = status?.trusted_hosts.length ?? 0;

  return (
    <section className="space-y-4">
      <SettingsSectionHeader
        icon={<Plug className="w-4 h-4" />}
        title={t("mcp.title")}
        description={t("mcp.desc")}
      />

      {showEnable && (
        <SettingsCard>
          <SettingsRow
            title={t("mcp.enable_title")}
            description={
              enabled
                ? t("mcp.status_running", { count: clientCount })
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
      )}

      {showConfig && (
        <SettingsCard>
          <SettingsRow
            title={t("mcp.config_title")}
            description={t("mcp.config_desc")}
          >
            <Button
              variant="outline"
              size="sm"
              leftIcon={<Copy className="w-3.5 h-3.5" />}
              onClick={async () => {
                await copyText(configJson);
                alert.success(t("mcp.copied_config"));
              }}
            >
              {t("mcp.copy_config")}
            </Button>
          </SettingsRow>

          <div className="px-4 pb-3.5 space-y-2">
            <pre className="p-3 rounded-ct-md bg-ct-app border border-ct-border text-[11px] font-mono text-ct-fg overflow-x-auto select-text">
              {configJson}
            </pre>
            {status?.pipe_name && (
              <div className="flex items-center justify-between gap-2 text-[11px] text-ct-fg-muted">
                <span>{t("mcp.pipe_label")}</span>
                <code className="font-mono text-ct-fg-secondary select-text truncate">
                  {status.pipe_name}
                </code>
              </div>
            )}
          </div>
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
