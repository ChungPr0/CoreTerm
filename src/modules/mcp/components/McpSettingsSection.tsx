import React, { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Check, Code2, Copy, Eye, EyeOff, Plug, RefreshCw, ShieldOff } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import { Button, IconButton, Input, Switch, useAlert } from "@/shared/ui";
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

type ConfigPreviewKind = "sse" | "stdio" | "stream";

function maskToken(token: string): string {
  if (!token) return "—";
  if (token.length <= 10) return "••••••••";
  return `${token.slice(0, 4)}••••••••••••${token.slice(-4)}`;
}

export const McpSettingsSection: React.FC<McpSettingsSectionProps> = ({ query }) => {
  const { t } = useI18n();
  const alert = useAlert();
  const status = useMcpStore((s) => s.status);
  const refreshStatus = useMcpStore((s) => s.refreshStatus);
  const setEnabled = useMcpStore((s) => s.setEnabled);
  const setBackgroundEnabled = useMcpStore((s) => s.setBackgroundEnabled);
  const setHttpConfig = useMcpStore((s) => s.setHttpConfig);
  const regenerateHttpToken = useMcpStore((s) => s.regenerateHttpToken);
  const clearSessionTrust = useMcpStore((s) => s.clearSessionTrust);

  const [portDraft, setPortDraft] = useState<string>("38450");
  const [showToken, setShowToken] = useState(false);
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [previewKind, setPreviewKind] = useState<ConfigPreviewKind | null>(null);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    if (status?.http_port) {
      setPortDraft(String(status.http_port));
    }
  }, [status?.http_port]);

  useEffect(() => {
    if (!confirmRegen) return;
    const id = window.setTimeout(() => setConfirmRegen(false), 4000);
    return () => window.clearTimeout(id);
  }, [confirmRegen]);

  const httpPort = status?.http_port ?? 38450;
  const parsedDraft = Number.parseInt(portDraft, 10);
  const isDraftValid = Number.isFinite(parsedDraft) && parsedDraft >= 1024 && parsedDraft <= 65535;
  const effectivePort = isDraftValid ? parsedDraft : httpPort;
  const sseUrl = `http://127.0.0.1:${effectivePort}/sse`;
  const streamUrl = `http://127.0.0.1:${effectivePort}/stream`;

  // Auto-commit valid port edits (including stepper clicks) without requiring Enter or blur.
  useEffect(() => {
    if (!status || !isDraftValid || parsedDraft === httpPort) return;
    const id = window.setTimeout(() => {
      void setHttpConfig(true, parsedDraft).catch((err) => alert.error(String(err)));
    }, 400);
    return () => window.clearTimeout(id);
  }, [alert, httpPort, isDraftValid, parsedDraft, setHttpConfig, status]);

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
    const token = status?.http_token || "";
    return JSON.stringify(
      {
        mcpServers: {
          coreterm: {
            url: sseUrl,
            headers: {
              Authorization: `Bearer ${token}`,
            },
          },
        },
      },
      null,
      2
    );
  }, [sseUrl, status?.http_token]);

  const httpStreamConfigJson = useMemo(() => {
    const token = status?.http_token || "";
    return JSON.stringify(
      {
        mcpServers: {
          coreterm: {
            url: streamUrl,
            headers: {
              Authorization: `Bearer ${token}`,
            },
          },
        },
      },
      null,
      2
    );
  }, [streamUrl, status?.http_token]);

  const showEnable = matchesSettingsQuery(
    query,
    t("mcp.title"),
    t("mcp.enable_title"),
    t("mcp.enable_desc"),
    t("mcp.background_title"),
    t("mcp.background_desc"),
    t("mcp.global_config_title"),
    "mcp",
    "tray",
    "background",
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
  const backgroundEnabled = Boolean(status?.background_enabled);
  const httpNotRunning = enabled && status?.http_enabled && !status?.http_running;
  const liveClientCount = (status?.connected_clients ?? []).filter((c) => c.connected).length;
  const trustedCount = status?.trusted_hosts.length ?? 0;

  const commitPort = () => {
    const valid = isDraftValid ? parsedDraft : 38450;
    setPortDraft(String(valid));
    if (valid !== httpPort) {
      void setHttpConfig(true, valid).catch((err) => alert.error(String(err)));
    }
  };

  const previewJson =
    previewKind === "sse"
      ? sseConfigJson
      : previewKind === "stdio"
        ? stdioConfigJson
        : previewKind === "stream"
          ? httpStreamConfigJson
          : null;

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
            <SettingsRow
              title={t("mcp.background_title")}
              description={t("mcp.background_desc")}
              disabled={!enabled}
            >
              <Switch
                checked={backgroundEnabled}
                disabled={!enabled}
                aria-label={t("mcp.background_title")}
                onChange={(next) => {
                  void setBackgroundEnabled(next).catch((err) => {
                    alert.error(String(err));
                  });
                }}
              />
            </SettingsRow>
          </SettingsCard>

          <SettingsCard title={t("mcp.global_config_title")}>
            {!enabled && (
              <div className="px-4 py-2 text-[11px] text-ct-fg-muted bg-ct-subtle/50">
                {t("mcp.disabled_hint")}
              </div>
            )}
            {httpNotRunning && (
              <div className="px-4 py-2 text-[11px] text-ct-warning-fg bg-ct-warning-soft flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{t("mcp.http_not_running", { port: httpPort })}</span>
              </div>
            )}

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
              <div className={`flex flex-wrap items-center justify-end gap-2 ${enabled ? "" : "opacity-60"}`}>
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
              </div>
            </SettingsRow>

            <SettingsRow title="HTTP Stream">
              <div className={`flex flex-wrap items-center justify-end gap-2 ${enabled ? "" : "opacity-60"}`}>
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
              </div>
            </SettingsRow>

            <SettingsRow title={t("mcp.http_token_label")} stacked>
              <div className={`flex flex-wrap items-center gap-2 ${enabled ? "" : "opacity-60"}`}>
                <code className="px-2 py-1 rounded-ct-sm border border-ct-border-subtle bg-ct-panel text-[11px] font-mono text-ct-fg-secondary select-text max-w-full truncate">
                  {showToken ? status?.http_token || "—" : maskToken(status?.http_token || "")}
                </code>
                <IconButton
                  size="xs"
                  disabled={!status?.http_token}
                  onClick={() => setShowToken((v) => !v)}
                  title={showToken ? t("mcp.http_hide_token") : t("mcp.http_show_token")}
                  icon={showToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                />
                <Button
                  variant="outline"
                  size="xs"
                  disabled={!status?.http_token}
                  leftIcon={<Copy className="w-3 h-3" />}
                  onClick={async () => {
                    if (!status?.http_token) return;
                    await copyText(status.http_token);
                    alert.success(t("mcp.copied_token"));
                  }}
                >
                  {t("common.copy")}
                </Button>
                <Button
                  variant={confirmRegen ? "danger" : "outline"}
                  size="xs"
                  leftIcon={<RefreshCw className="w-3 h-3" />}
                  title={confirmRegen ? t("mcp.http_regen_confirm_title") : t("mcp.http_regen_token")}
                  onClick={async () => {
                    if (!confirmRegen) {
                      setConfirmRegen(true);
                      return;
                    }
                    setConfirmRegen(false);
                    await regenerateHttpToken();
                    alert.info(t("mcp.http_token_regenerated"));
                  }}
                >
                  {confirmRegen ? t("mcp.http_regen_confirm") : t("mcp.http_regen_token")}
                </Button>
              </div>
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
            <div className="space-y-2.5">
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
                <Button
                  variant="ghost"
                  size="sm"
                  leftIcon={<Code2 className="w-3.5 h-3.5" />}
                  onClick={() => setPreviewKind((cur) => (cur ? null : "sse"))}
                >
                  {previewKind ? t("mcp.hide_preview") : t("mcp.preview_config")}
                </Button>
              </div>

              {previewKind && previewJson && (
                <div className="rounded-ct-md border border-ct-border bg-ct-app overflow-hidden">
                  <div className="px-2.5 py-1.5 border-b border-ct-border bg-ct-panel/60 flex items-center gap-1.5">
                    {(["sse", "stdio", "stream"] as const).map((kind) => (
                      <Button
                        key={kind}
                        size="xs"
                        variant={previewKind === kind ? "secondary" : "ghost"}
                        onClick={() => setPreviewKind(kind)}
                      >
                        {kind === "sse" ? "SSE" : kind === "stdio" ? "Stdio" : "HTTP Stream"}
                      </Button>
                    ))}
                  </div>
                  <pre className="p-2.5 text-[11px] font-mono text-ct-fg-secondary overflow-auto max-h-48 select-text">
                    {previewJson}
                  </pre>
                </div>
              )}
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
