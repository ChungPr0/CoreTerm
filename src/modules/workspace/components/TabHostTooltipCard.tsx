import React from "react";
import { FileText, FolderOpen, FolderSync, Server } from "lucide-react";
import { LOCAL_HOST_ID } from "@/shared/defaults";
import { sanitizeTooltipText } from "@/shared/ui";
import type { SessionState, TerminalTabItem } from "@/shared/types/ipc";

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
        dotClass:
          "bg-sky-400 animate-pulse shadow-[0_0_8px_rgba(56,189,248,0.75)]",
        textClass: "text-sky-300",
        label: t("status.connecting"),
      };
    case "ONLINE":
      return {
        dotClass: "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.75)]",
        textClass: "text-emerald-300",
        label: t("status.online"),
      };
    case "AUTH_FAILED":
      return {
        dotClass: "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.75)]",
        textClass: "text-rose-300",
        label: t("status.auth_failed"),
      };
    case "PORT_CONFLICT":
      return {
        dotClass: "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.75)]",
        textClass: "text-rose-300",
        label: t("status.port_conflict"),
      };
    case "DISCONNECTED":
    case "ERROR":
    default:
      return {
        dotClass: "bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.75)]",
        textClass: "text-rose-300",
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
  const isEditor = tab.tabKind === "editor";
  const isSettings = tab.tabKind === "settings";
  const isExplorer = tab.tabKind === "explorer";
  const isRemoteEditor = isEditor && tab.editorFile?.kind === "remote";
  const isLocal = !isEditor && !isSettings && !isExplorer && tab.hostId === LOCAL_HOST_ID;

  if (isSettings) return t("settings.title");
  if (isExplorer) {
    const pathLabel = tab.hostSubtitle && tab.hostSubtitle !== "Local" ? tab.hostSubtitle : "";
    return pathLabel ? `${t("explorer.title")} — ${pathLabel}` : t("explorer.title");
  }
  if (isEditor) {
    const base = `${tab.editorFile?.hostLabel ?? ""} — ${tab.editorFile?.path ?? tab.title}`;
    return isRemoteEditor ? `${base} — ${statusLabel}` : base;
  }
  if (isLocal) {
    return tab.isAdmin ? `${tab.title} (${t("app.admin_badge")})` : tab.title;
  }
  if (tab.tabKind === "sftp") {
    return `${t("sftp.title")}: ${tab.title} (${tab.hostSubtitle}) — ${statusLabel}`;
  }
  return `${tab.title} (${tab.hostSubtitle}) — ${statusLabel}`;
}

export type TabTooltipCardKind = "ssh" | "sftp" | "explorer" | "editor";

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
          : t("editor.title");

  const showFooterBadges =
    (isSsh && sftpSplitOpen) ||
    forwardCount > 0 ||
    Boolean(driveBadge) ||
    (kind === "editor" && isDirty);

  const isLocalSurface =
    kind === "explorer" || (kind === "editor" && !isRemoteEditor);

  return (
    <div className="min-w-[200px] max-w-[320px] space-y-2">
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-start gap-2">
          <span
            className={`mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border ${
              isSsh
                ? "border-emerald-500/30 bg-emerald-500/15 text-emerald-400"
                : "border-sky-500/30 bg-sky-500/15 text-sky-400"
            }`}
          >
            {kind === "ssh" ? (
              <Server className="h-3.5 w-3.5" />
            ) : kind === "sftp" ? (
              <FolderSync className="h-3.5 w-3.5" />
            ) : kind === "explorer" ? (
              <FolderOpen className="h-3.5 w-3.5" />
            ) : (
              <FileText className="h-3.5 w-3.5" />
            )}
          </span>
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold leading-tight text-slate-100">
              {sanitizeTooltipText(title)}
            </div>
            {subtitle && (
              <div
                className={`mt-0.5 font-mono text-[11px] leading-tight text-slate-400 ${
                  isPathSubtitle ? "line-clamp-2 break-all" : "truncate"
                }`}
              >
                {sanitizeTooltipText(subtitle)}
              </div>
            )}
          </div>
        </div>
        <span
          className={`shrink-0 rounded border px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide leading-none ${
            isSsh
              ? "border-emerald-500/30 bg-emerald-500/30 text-emerald-300"
              : "border-sky-500/30 bg-sky-500/15 text-sky-300"
          }`}
        >
          {badgeLabel}
        </span>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-slate-800/90 pt-1.5">
        {isLocalSurface ? (
          <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] font-medium">
            <span className="h-2 w-2 shrink-0 rounded-full bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.65)]" />
            <span className="truncate text-sky-300">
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
              <span className="rounded border border-sky-500/30 bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-semibold leading-none text-sky-300">
                {t("sftp.title")}
              </span>
            )}
            {forwardCount > 0 && (
              <span className="rounded border border-sky-500/30 bg-sky-500/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold leading-none text-sky-300">
                {t("forward.badge_count", { count: forwardCount })}
              </span>
            )}
            {driveBadge && (
              <span className="rounded border border-slate-700/80 bg-slate-800/80 px-1.5 py-0.5 font-mono text-[9px] font-semibold leading-none text-slate-300">
                {driveBadge}
              </span>
            )}
            {kind === "editor" && isDirty && (
              <span className="rounded border border-amber-500/30 bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-semibold leading-none text-amber-300">
                {t("editor.unsaved")}
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
