import React, { useMemo } from "react";
import {
  Copy,
  Hash,
  Lock,
  LockOpen,
  RefreshCw,
  Save,
  Search,
  WrapText,
} from "lucide-react";
import { useI18n } from "@/shared/i18n";
import { IconButton, PathDisplay } from "@/shared/ui";

interface EditorToolbarProps {
  hostLabel: string;
  path: string;
  editorReady: boolean;
  findOpen: boolean;
  gotoOpen: boolean;
  wordWrap: boolean;
  effectiveReadonly: boolean;
  fileReadonly: boolean;
  sudoMode?: boolean;
  loading: boolean;
  retrying?: boolean;
  saving: boolean;
  connecting: boolean;
  isDirty: boolean;
  isRemoteOffline: boolean;
  isRemote?: boolean;
  isRemoteConnecting?: boolean;
  onCopyPath: () => void;
  onOpenFind: () => void;
  onOpenGoto: () => void;
  onToggleWordWrap: () => void;
  onToggleReadonly: () => void;
  onReload: () => void;
  onSave: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
}

export const EditorToolbar: React.FC<EditorToolbarProps> = ({
  hostLabel,
  path,
  editorReady,
  findOpen,
  gotoOpen,
  wordWrap,
  effectiveReadonly,
  fileReadonly,
  sudoMode = false,
  loading,
  retrying = false,
  saving,
  connecting,
  isDirty,
  isRemoteOffline,
  isRemote = false,
  isRemoteConnecting = false,
  onCopyPath,
  onOpenFind,
  onOpenGoto,
  onToggleWordWrap,
  onToggleReadonly,
  onReload,
  onSave,
  onContextMenu,
}) => {
  const { t } = useI18n();

  const statusMeta = useMemo(() => {
    if (!isRemote) {
      return {
        dot: "bg-ct-accent",
        text: "text-ct-accent-fg",
        label: "",
      };
    }
    if (isRemoteOffline) {
      return {
        dot: "bg-ct-danger",
        text: "text-ct-danger-fg",
        label: t("sftp.disconnected"),
      };
    }
    if (isRemoteConnecting || connecting) {
      return {
        dot: "bg-ct-accent animate-pulse",
        text: "text-ct-accent-fg",
        label: t("sftp.connecting"),
      };
    }
    return {
      dot: "bg-ct-success",
      text: "text-ct-success-fg",
      label: t("sftp.connected"),
    };
  }, [connecting, isRemote, isRemoteConnecting, isRemoteOffline, t]);

  return (
    <div
      onContextMenu={onContextMenu}
      className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-ct-border bg-ct-panel px-3 select-none"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <div
          className="flex min-w-0 max-w-[200px] shrink items-center gap-2 text-xs"
          data-tooltip={`${t("editor.title")} — ${hostLabel}`}
          data-tooltip-placement="bottom"
        >
          <span
            className={`h-2 w-2 rounded-full shrink-0 ${statusMeta.dot}`}
            data-tooltip={statusMeta.label || hostLabel}
            data-tooltip-placement="bottom"
          />
          <span className="truncate font-semibold text-ct-fg">
            {t("editor.title")} — {hostLabel}
          </span>
          {isRemote && sudoMode && (
            <span
              className="px-1.5 py-0.5 rounded-ct-xs bg-ct-warning-soft border border-ct-warning-border text-[9px] font-semibold leading-none text-ct-warning-fg shrink-0"
              data-tooltip={t("editor.sudo_badge_tooltip")}
              data-tooltip-placement="bottom"
            >
              SUDO
            </span>
          )}
        </div>

        <PathDisplay
          variant="crumbs"
          kind={isRemote ? "remote" : "local"}
          path={path}
          tooltipPlacement="bottom"
          onCopy={onCopyPath}
          className="h-6 flex-1 cursor-pointer rounded-ct-sm border border-ct-border bg-ct-input px-2 text-[11px] text-ct-fg-secondary"
        />

        <IconButton
          size="sm"
          onClick={onCopyPath}
          title={t("ctx.sftp_copy_path")}
          icon={<Copy className="h-3.5 w-3.5" />}
        />
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <IconButton
          size="sm"
          tone="accent"
          active={findOpen}
          disabled={!editorReady}
          onClick={onOpenFind}
          title={t("editor.find_replace")}
          icon={<Search className="h-3.5 w-3.5" />}
        />
        <IconButton
          size="sm"
          tone="accent"
          active={gotoOpen}
          disabled={!editorReady}
          onClick={onOpenGoto}
          title={t("editor.goto_line")}
          icon={<Hash className="h-3.5 w-3.5" />}
        />

        <div className="mx-1 h-4 w-px bg-ct-border" />

        <IconButton
          size="sm"
          tone="accent"
          active={wordWrap}
          disabled={!editorReady}
          onClick={onToggleWordWrap}
          title={t("editor.word_wrap")}
          icon={<WrapText className="h-3.5 w-3.5" />}
        />
        <div
          data-tooltip={
            fileReadonly
              ? isRemote
                ? t("editor.unlock_with_sudo")
                : t("editor.lock_readonly_file")
              : effectiveReadonly
                ? t("editor.unlock_edit")
                : t("editor.lock_readonly")
          }
          data-tooltip-placement="bottom"
          className="inline-flex items-center"
        >
          <IconButton
            size="sm"
            tone={effectiveReadonly ? "danger" : "neutral"}
            active={effectiveReadonly}
            disabled={!editorReady || (fileReadonly && (!isRemote || isRemoteOffline))}
            onClick={onToggleReadonly}
            className={
              fileReadonly && (!isRemote || isRemoteOffline)
                ? "border-ct-danger-border bg-ct-danger-soft text-ct-danger-fg opacity-100 cursor-not-allowed"
                : ""
            }
            icon={
              effectiveReadonly ? (
                <Lock className="h-3.5 w-3.5 text-ct-danger-fg" />
              ) : (
                <LockOpen className="h-3.5 w-3.5" />
              )
            }
          />
        </div>
        <IconButton
          size="sm"
          loading={loading || retrying || connecting}
          disabled={saving}
          onClick={onReload}
          title={t("editor.reload")}
          icon={<RefreshCw className="h-3.5 w-3.5" />}
        />

        <div className="mx-1 h-4 w-px bg-ct-border" />

        <IconButton
          size="sm"
          tone={isDirty && !effectiveReadonly && !isRemoteOffline ? "accent" : "neutral"}
          loading={saving}
          disabled={!editorReady || effectiveReadonly || !isDirty || isRemoteOffline}
          onClick={onSave}
          title={`${t("editor.save")} (Ctrl+S)`}
          className={
            isDirty && !effectiveReadonly && !isRemoteOffline ? "text-ct-accent-fg" : ""
          }
          icon={<Save className="h-3.5 w-3.5" />}
        />
      </div>
    </div>
  );
};
