import {
  ChevronDown,
  ChevronRight,
  Columns2,
  Copy,
  Eye,
  EyeOff,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  ShieldAlert,
  Terminal,
  Trash2,
  X,
} from "lucide-react";
import {
  appendFileSurfaceFooterItems,
  buildReconnectBannerMenu,
  menuStateBadge,
} from "@/modules/files";
import { useSettingsStore } from "@/modules/settings";
import {
  buildOpenExplorerMenuEntry,
  buildOpenSftpMenuEntry,
  buildOpenSshMenuEntry,
} from "@/modules/workspace";
import type { ContextMenuEntry } from "@/shared/ui";
import { isSftpPermissionDeniedError } from "@/shared/utils/formatError";
import { getShortcutChord } from "@/shared/utils/shortcuts";
import type { SftpConnectionState, SftpTransferJobDto } from "../types";

export interface BuildSftpToolbarMenuOpts {
  t: (key: string, params?: Record<string, string | number>) => string;
  mode?: "split" | "full";
  connState?: SftpConnectionState;
  canConnect?: boolean;
  showLocal?: boolean;
  showHiddenFiles?: boolean;
  remoteCwd?: string;
  onReconnect: () => void;
  onRefresh?: () => void;
  onToggleLocalPane?: () => void;
  onToggleHiddenFiles?: () => void;
  onCopyRemotePath?: (path: string) => void;
  onOpenInTerminal?: (remotePath: string) => void;
  onOpenSftpTab?: () => void;
  onOpenSshTab?: () => void;
  onOpenSettings?: () => void;
  onClose?: () => void;
}

export interface BuildSftpQueueMenuOpts {
  job: SftpTransferJobDto | null;
  hasFinished: boolean;
  expanded?: boolean;
  jobsCount?: number;
  mode?: "split" | "full";
  isConnecting?: boolean;
  canConnect?: boolean;
  t: (key: string, params?: Record<string, string | number>) => string;
  onPause: (jobId: string) => void;
  onResume: (jobId: string) => void;
  onRetrySudo?: (jobId: string) => void;
  onCancel: (jobId: string) => void;
  onClearFinished: () => void;
  onToggleExpand?: () => void;
  onCopyPath?: (path: string) => void;
  onReconnect?: () => void;
  onOpenSettings?: () => void;
  onClose?: () => void;
}

export interface BuildSftpBannerMenuOpts {
  t: (key: string, params?: Record<string, string | number>) => string;
  mode: "split" | "full";
  selectedText: string;
  isConnecting: boolean;
  onCopy: (text: string) => void;
  onReconnect: () => void;
  onOpenSshTab?: () => void;
  onOpenSettings?: () => void;
  onClose?: () => void;
}

export interface BuildSftpSplitDividerMenuOpts {
  t: (key: string, params?: Record<string, string | number>) => string;
  onResetSplit: () => void;
  showLocal?: boolean;
  isLocalExplorer?: boolean;
  onToggleLocalPane?: () => void;
  onOpenSftpTab?: () => void;
  onOpenExplorerTab?: () => void;
  onClosePanel?: () => void;
}

export function buildSftpToolbarMenu(opts: BuildSftpToolbarMenuOpts): ContextMenuEntry[] {
  const {
    t,
    mode = "split",
    connState,
    canConnect = true,
    showLocal,
    showHiddenFiles,
    remoteCwd = "",
    onReconnect,
    onRefresh,
    onToggleLocalPane,
    onToggleHiddenFiles,
    onCopyRemotePath,
    onOpenInTerminal,
    onOpenSftpTab,
    onOpenSshTab,
    onOpenSettings,
    onClose,
  } = opts;

  const isConnecting = connState === "CONNECTING";
  const remoteDisconnected = connState !== undefined && connState !== "CONNECTED";

  const entries: ContextMenuEntry[] = [
    {
      id: "sftp-reconnect",
      label: t("sftp.reconnect"),
      icon: <RotateCw className="h-3.5 w-3.5 text-ct-accent-fg" />,
      disabled: isConnecting || !canConnect,
      onSelect: onReconnect,
    },
  ];

  if (onRefresh) {
    entries.push({
      id: "sftp-toolbar-refresh",
      label: t("files.refresh"),
      icon: <RefreshCw className="h-3.5 w-3.5" />,
      disabled: remoteDisconnected && !showLocal,
      onSelect: onRefresh,
    });
  }

  if (onToggleLocalPane && typeof showLocal === "boolean") {
    entries.push({
      id: "sftp-toolbar-local-pane",
      label: t("sftp.toggle_local_pane"),
      icon: <Columns2 className="h-3.5 w-3.5" />,
      badge: menuStateBadge(showLocal, t),
      onSelect: onToggleLocalPane,
    });
  }

  if (onToggleHiddenFiles && typeof showHiddenFiles === "boolean") {
    entries.push({
      id: "sftp-toolbar-hidden",
      label: t("settings.sftp_show_hidden"),
      icon: showHiddenFiles ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />,
      badge: menuStateBadge(showHiddenFiles, t),
      onSelect: onToggleHiddenFiles,
    });
  }

  if (onCopyRemotePath) {
    entries.push({
      id: "sftp-toolbar-copy-cwd",
      label: t("ctx.sftp_copy_path"),
      icon: <Copy className="h-3.5 w-3.5" />,
      disabled: !remoteCwd,
      onSelect: () => {
        if (remoteCwd) onCopyRemotePath(remoteCwd);
      },
    });
  }

  if (mode === "split" && onOpenInTerminal) {
    entries.push({
      id: "sftp-toolbar-open-term",
      label: t("files.open_in_terminal"),
      icon: <Terminal className="h-3.5 w-3.5 text-ct-success-fg" />,
      disabled: !remoteCwd || remoteDisconnected,
      onSelect: () => {
        if (remoteCwd) onOpenInTerminal(remoteCwd);
      },
    });
  }

  if (mode === "split" && onOpenSftpTab) {
    entries.push(buildOpenSftpMenuEntry(t, "sftp-toolbar-open-sftp-tab", onOpenSftpTab));
  } else if (mode === "full" && onOpenSshTab) {
    entries.push(buildOpenSshMenuEntry(t, "sftp-toolbar-open-ssh", onOpenSshTab));
  }

  appendFileSurfaceFooterItems(entries, {
    t,
    mode,
    onOpenSettings,
    onClose,
    sepId: "sep-sftp-toolbar-common",
    idPrefix: "sftp-toolbar",
  });

  return entries;
}

export function buildSftpQueueMenu(opts: BuildSftpQueueMenuOpts): ContextMenuEntry[] {
  const {
    job,
    hasFinished,
    expanded = false,
    jobsCount,
    mode = "split",
    isConnecting = false,
    canConnect = true,
    t,
    onPause,
    onResume,
    onRetrySudo,
    onCancel,
    onClearFinished,
    onToggleExpand,
    onCopyPath,
    onReconnect,
    onOpenSettings,
    onClose,
  } = opts;
  const entries: ContextMenuEntry[] = [];

  if (job) {
    if (job.status === "RUNNING" || job.status === "QUEUED") {
      entries.push({
        id: "queue-pause",
        label: t("sftp.queue_pause"),
        icon: <Pause className="h-3.5 w-3.5" />,
        onSelect: () => onPause(job.job_id),
      });
    } else if (job.status === "PAUSED") {
      entries.push({
        id: "queue-resume",
        label: t("sftp.queue_resume"),
        icon: <Play className="h-3.5 w-3.5" />,
        onSelect: () => onResume(job.job_id),
      });
    } else if (
      job.status === "FAILED" &&
      onRetrySudo &&
      isSftpPermissionDeniedError(job.error_message)
    ) {
      entries.push({
        id: "queue-retry-sudo",
        label: t("sftp.retry_as_sudo"),
        icon: <ShieldAlert className="h-3.5 w-3.5 text-ct-warning-fg" />,
        onSelect: () => onRetrySudo(job.job_id),
      });
    }
    if (job.status === "QUEUED" || job.status === "RUNNING" || job.status === "PAUSED") {
      entries.push({
        id: "queue-cancel",
        label: t("sftp.queue_cancel"),
        icon: <X className="h-3.5 w-3.5" />,
        danger: true,
        onSelect: () => onCancel(job.job_id),
      });
    }
    if (onCopyPath) {
      if (entries.length > 0) {
        entries.push({ type: "separator", id: "queue-copy-sep" });
      }
      entries.push(
        {
          id: "queue-copy-source",
          label: t("ctx.sftp_copy_source_path"),
          icon: <Copy className="h-3.5 w-3.5" />,
          onSelect: () => onCopyPath(job.source_path),
        },
        {
          id: "queue-copy-dest",
          label: t("ctx.sftp_copy_dest_path"),
          icon: <Copy className="h-3.5 w-3.5" />,
          onSelect: () => onCopyPath(job.dest_path),
        }
      );
    }

    if (entries.length > 0) {
      entries.push({ type: "separator", id: "queue-sep" });
    }
    entries.push({
      id: "queue-clear",
      label: t("sftp.queue_clear"),
      icon: <Trash2 className="h-3.5 w-3.5" />,
      disabled: !hasFinished,
      onSelect: onClearFinished,
    });
    return entries;
  }

  if (onToggleExpand) {
    entries.push({
      id: "queue-toggle",
      label: expanded ? t("ctx.collapse_queue") : t("ctx.expand_queue"),
      icon: expanded ? (
        <ChevronDown className="h-3.5 w-3.5" />
      ) : (
        <ChevronRight className="h-3.5 w-3.5" />
      ),
      badge:
        typeof jobsCount === "number"
          ? { text: String(jobsCount), active: jobsCount > 0 }
          : undefined,
      onSelect: onToggleExpand,
    });
  }

  entries.push({
    id: "queue-clear",
    label: t("sftp.queue_clear"),
    icon: <Trash2 className="h-3.5 w-3.5" />,
    disabled: !hasFinished,
    onSelect: onClearFinished,
  });

  if (onReconnect) {
    entries.push(
      { type: "separator", id: "sep-queue-common" },
      {
        id: "queue-reconnect",
        label: t("sftp.reconnect"),
        icon: <RotateCw className="h-3.5 w-3.5 text-ct-accent-fg" />,
        disabled: isConnecting || !canConnect,
        onSelect: onReconnect,
      }
    );
    appendFileSurfaceFooterItems(entries, {
      t,
      mode,
      onOpenSettings,
      onClose,
      sepId: "sep-queue-common",
      idPrefix: "queue",
      omitSeparator: true,
    });
  } else {
    appendFileSurfaceFooterItems(entries, {
      t,
      mode,
      onOpenSettings,
      onClose,
      sepId: "sep-queue-common",
      idPrefix: "queue",
    });
  }

  return entries;
}

export function buildSftpBannerMenu({
  t,
  mode,
  selectedText,
  isConnecting,
  onCopy,
  onReconnect,
  onOpenSshTab,
  onOpenSettings,
  onClose,
}: BuildSftpBannerMenuOpts): ContextMenuEntry[] {
  return buildReconnectBannerMenu({
    t,
    idPrefix: "sftp-banner",
    reconnectLabelKey: "sftp.reconnect",
    mode,
    selectedText,
    isConnecting,
    extraItems:
      mode === "full" && onOpenSshTab
        ? [buildOpenSshMenuEntry(t, "sftp-banner-open-ssh", onOpenSshTab)]
        : undefined,
    onCopy,
    onReconnect,
    onOpenSettings,
    onClose,
  });
}

export function buildSftpSplitDividerMenu({
  t,
  onResetSplit,
  showLocal,
  isLocalExplorer = false,
  onToggleLocalPane,
  onOpenSftpTab,
  onOpenExplorerTab,
  onClosePanel,
}: BuildSftpSplitDividerMenuOpts): ContextMenuEntry[] {
  const kb = useSettingsStore.getState().settings.keybindings;
  const entries: ContextMenuEntry[] = [
    {
      id: "sftp-split-reset",
      label: t("ctx.reset_split"),
      icon: <RotateCcw className="h-3.5 w-3.5 text-ct-accent-fg" />,
      onSelect: onResetSplit,
    },
  ];

  if (onToggleLocalPane && typeof showLocal === "boolean") {
    entries.push({
      id: "sftp-split-toggle-local",
      label: t("sftp.toggle_local_pane"),
      icon: <Columns2 className="h-3.5 w-3.5" />,
      badge: menuStateBadge(showLocal, t),
      onSelect: onToggleLocalPane,
    });
  }

  if (isLocalExplorer && onOpenExplorerTab) {
    entries.push(buildOpenExplorerMenuEntry(t, "explorer-split-open-tab", onOpenExplorerTab));
  } else if (onOpenSftpTab) {
    entries.push(buildOpenSftpMenuEntry(t, "sftp-split-open-tab", onOpenSftpTab));
  }

  if (onClosePanel) {
    entries.push(
      { type: "separator", id: "sep-split-close" },
      {
        id: "sftp-split-close",
        label: t(isLocalExplorer ? "ctx.close_explorer_panel" : "ctx.close_sftp_panel"),
        icon: <X className="h-3.5 w-3.5" />,
        shortcut: getShortcutChord("toggleSftpPanel", kb),
        onSelect: onClosePanel,
      }
    );
  }

  return entries;
}
