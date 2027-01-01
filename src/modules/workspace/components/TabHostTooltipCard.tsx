import React from "react";
import { FileText, FolderOpen, FolderSync, Plug, Server } from "lucide-react";
import { PathDisplay, sanitizeTooltipText } from "@/shared/ui";
import type { SessionState, TerminalTabItem } from "@/shared/types/ipc";
import { isLocalTerminalTab } from "../utils/tabHelpers";

export type TranslateFn = (
  key: string,
  params?: Record<string, string | number>
) => string;

export interface TabStatusIndicator {
  dotClass: string;
  textClass: string;
  label: string;
}

export function getTabStatusIndicator(
  state: SessionState,
  t: TranslateFn
): TabStatusIndicator {
  switch (state) {
    case "CONNECTING":
    case "HANDSHAKING":
      return {
        dotClass: "bg-ct-accent animate-pulse",
        textClass: "text-ct-accent-fg",
        label: t("status.connecting"),
      };
    case "ONLINE":
      return {
        dotClass: "bg-ct-success",
        textClass: "text-ct-success-fg",
        label: t("status.online"),
      };
    case "AUTH_FAILED":
      return {
        dotClass: "bg-ct-danger",
        textClass: "text-ct-danger-fg",
        label: t("status.auth_failed"),
      };
    case "PORT_CONFLICT":
      return {
        dotClass: "bg-ct-danger",
        textClass: "text-ct-danger-fg",
        label: t("status.port_conflict"),
      };
    case "DISCONNECTED":
    case "ERROR":
    default:
      return {
        dotClass: "bg-ct-danger",
        textClass: "text-ct-danger-fg",
        label:
          state === "DISCONNECTED"
            ? t("status.disconnected")
            : t("status.error"),
      };
  }
}

export function formatTabTooltipTitle(
  tab: TerminalTabItem,
  statusLabel: string,
  t: TranslateFn
): string {
  if (tab.tabKind === "settings") return t("settings.title");
  if (tab.tabKind === "mcp") return t("mcp.console_title");
  if (tab.tabKind === "explorer") {
    const pathLabel =
      tab.hostSubtitle && tab.hostSubtitle !== "Local" ? tab.hostSubtitle : "";
    return pathLabel ? `${t("explorer.title")} — ${pathLabel}` : t("explorer.title");
  }
  if (tab.tabKind === "editor") {
    const base = `${tab.editorFile?.hostLabel ?? ""} — ${tab.editorFile?.path ?? tab.title}`;
    return tab.editorFile?.kind === "remote" ? `${base} — ${statusLabel}` : base;
  }
  if (isLocalTerminalTab(tab)) {
    return tab.isAdmin ? `${tab.title} (${t("app.admin_badge")})` : tab.title;
  }
  if (tab.tabKind === "sftp") {
    return `${t("sftp.title")}: ${tab.title} (${tab.hostSubtitle}) — ${statusLabel}`;
  }
  return `${tab.title} (${tab.hostSubtitle}) — ${statusLabel}`;
}

export type TabTooltipCardKind = "ssh" | "sftp" | "explorer" | "editor" | "mcp";

interface TabHostTooltipCardProps {
  kind: TabTooltipCardKind;
  title: string;
  subtitle: string;
  isRemoteEditor?: boolean;
  hostLabel?: string;
  isDirty?: boolean;
  sftpSplitOpen?: boolean;
  forwardCount?: number;
  status: TabStatusIndicator;
  t: TranslateFn;
}

export const TabHostTooltipCard: React.FC<TabHostTooltipCardProps> = ({
  kind,
  title,
  subtitle,
  isRemoteEditor = false,
  hostLabel,
  isDirty = false,
  sftpSplitOpen = false,
  forwardCount = 0,
  status,
  t,
}) => {
  const isSsh = kind === "ssh";
  const isPathSubtitle = kind === "explorer" || kind === "editor";
  const driveMatch = kind === "explorer" ? subtitle.match(/^([a-zA-Z]:)/) : null;
  const driveBadge = driveMatch ? `${driveMatch[1].toUpperCase()}\\` : "";

  const badgeLabel =
    kind === "ssh"
      ? t("ssh.badge")
      : kind === "sftp"
        ? t("sftp.title")
        : kind === "explorer"
          ? t("explorer.title")
          : kind === "mcp"
            ? t("mcp.badge_label")
            : t("editor.title");

  const showFooterBadges =
    (isSsh && sftpSplitOpen) ||
    forwardCount > 0 ||
    Boolean(driveBadge) ||
    (kind === "editor" && isDirty);

  const isLocalSurface =
    kind === "explorer" || (kind === "editor" && !isRemoteEditor);

  return (
    <div
      className={`${
        isPathSubtitle ? "w-[300px]" : "min-w-[200px] max-w-[320px]"
      } space-y-2`}
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 flex-1 items-start gap-2">
          <span
            className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-ct-md border ${
              isSsh
                ? "border-ct-success-border bg-ct-success-soft text-ct-success-fg"
                : "border-ct-accent-border bg-ct-accent-soft text-ct-accent-fg"
            }`}
          >
            {kind === "ssh" ? (
              <Server className="h-3.5 w-3.5" />
            ) : kind === "sftp" ? (
              <FolderSync className="h-3.5 w-3.5" />
            ) : kind === "explorer" ? (
              <FolderOpen className="h-3.5 w-3.5" />
            ) : kind === "mcp" ? (
              <Plug className="h-3.5 w-3.5" />
            ) : (
              <FileText className="h-3.5 w-3.5" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs font-semibold leading-tight text-ct-fg">
              {sanitizeTooltipText(title)}
            </div>
            {subtitle &&
              (isPathSubtitle ? (
                <PathDisplay
                  path={subtitle}
                  copyable={false}
                  showTooltip={false}
                  className="mt-0.5 text-[11px] leading-tight text-ct-fg-muted"
                />
              ) : (
                <div
                  className={`mt-0.5 text-[11px] leading-tight text-ct-fg-muted ${
                    kind === "mcp" ? "truncate" : "font-mono truncate"
                  }`}
                >
                  {sanitizeTooltipText(subtitle)}
                </div>
              ))}
          </div>
        </div>
        <span
          className={`shrink-0 rounded-ct-xs border px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide leading-none ${
            isSsh
              ? "border-ct-success-border bg-ct-success-soft text-ct-success-fg"
              : "border-ct-accent-border bg-ct-accent-soft text-ct-accent-fg"
          }`}
        >
          {badgeLabel}
        </span>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-ct-border-subtle pt-1.5">
        {isLocalSurface ? (
          <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] font-medium">
            <span className="h-2 w-2 shrink-0 rounded-full bg-ct-accent" />
            <span className="truncate text-ct-accent-fg">
              {hostLabel || t("files.local_pane")}
            </span>
          </span>
        ) : (
          <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] font-medium">
            <span className={`h-2 w-2 shrink-0 rounded-full ${status.dotClass}`} />
            <span className={`truncate ${status.textClass}`}>
              {kind === "editor" && hostLabel
                ? `${hostLabel} · ${status.label}`
                : status.label}
            </span>
          </span>
        )}
        {showFooterBadges && (
          <div className="flex shrink-0 items-center gap-1">
            {isSsh && sftpSplitOpen && (
              <span className="rounded-ct-xs border border-ct-accent-border bg-ct-accent-soft px-1.5 py-0.5 text-[9px] font-semibold leading-none text-ct-accent-fg">
                {t("sftp.title")}
              </span>
            )}
            {forwardCount > 0 && (
              <span className="rounded-ct-xs border border-ct-accent-border bg-ct-accent-soft px-1.5 py-0.5 font-mono text-[9px] font-semibold leading-none text-ct-accent-fg">
                {t("forward.badge_count", { count: forwardCount })}
              </span>
            )}
            {driveBadge && (
              <span className="rounded-ct-xs border border-ct-border bg-ct-subtle px-1.5 py-0.5 font-mono text-[9px] font-semibold leading-none text-ct-fg-secondary">
                {driveBadge}
              </span>
            )}
            {kind === "editor" && isDirty && (
              <span className="rounded-ct-xs border border-ct-warning-border bg-ct-warning-soft px-1.5 py-0.5 text-[9px] font-semibold leading-none text-ct-warning-fg">
                {t("editor.unsaved")}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
