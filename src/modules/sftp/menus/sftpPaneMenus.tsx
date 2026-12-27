import {
  Download,
  FileCode2,
  FolderOpen,
  FolderPlus,
  Shield,
  Terminal,
  Upload,
} from "lucide-react";
import {
  appendEmptyPaneCreateAndViewItems,
  appendFileSurfaceFooterItems,
  appendMultiSelectionFileItems,
  appendSingleFileCommonItems,
  toggleUnixHiddenName,
} from "@/modules/files";
import type { ContextMenuEntry } from "@/shared/ui";
import type { FileItem } from "../types";

export interface BuildSftpPaneMenuOpts {
  kind: "local" | "remote";
  mode?: "split" | "full";
  cwd: string;
  item: FileItem | null;
  items?: FileItem[];
  selected: string[];
  hasItems?: boolean;
  connected: boolean;
  showLocal: boolean;
  showHiddenFiles?: boolean;
  t: (key: string, params?: Record<string, string | number>) => string;
  onOpenDir: (path: string) => void;
  onEditFile?: (item: FileItem) => void;
  onTransfer: (paths: string[]) => void;
  onUploadFiles?: () => void;
  onUploadFolder?: () => void;
  onNewFile?: () => void;
  onNewFolder: () => void;
  onRename: (item: FileItem) => void;
  onChmod?: (item: FileItem) => void;
  onSetHidden?: (targets: FileItem[], hidden: boolean) => void;
  onToggleHiddenFiles?: () => void;
  onCopyPath: (path: string) => void;
  onSelectAll?: () => void;
  onClearSelection?: () => void;
  onOpenInTerminal?: (remotePath: string) => void;
  onDelete: (paths: string[]) => void;
  onRefresh: () => void;
  onOpenSettings?: () => void;
  onClose?: () => void;
}

export function buildSftpPaneMenu(opts: BuildSftpPaneMenuOpts): ContextMenuEntry[] {
  const {
    kind,
    mode = "split",
    cwd,
    item,
    items,
    selected,
    hasItems = true,
    connected,
    showLocal,
    showHiddenFiles,
    t,
    onOpenDir,
    onEditFile,
    onTransfer,
    onUploadFiles,
    onUploadFolder,
    onNewFile,
    onNewFolder,
    onRename,
    onChmod,
    onSetHidden,
    onToggleHiddenFiles,
    onCopyPath,
    onSelectAll,
    onClearSelection,
    onOpenInTerminal,
    onDelete,
    onRefresh,
    onOpenSettings,
    onClose,
  } = opts;

  const isRemote = kind === "remote";
  const remoteLocked = isRemote && !connected;

  if (!item) {
    const entries: ContextMenuEntry[] = [];
    if (isRemote && onUploadFiles && onUploadFolder) {
      entries.push(
        {
          id: "remote-upload-files",
          label: t("sftp.upload_files"),
          icon: <Upload className="h-3.5 w-3.5" />,
          disabled: !connected,
          onSelect: onUploadFiles,
        },
        {
          id: "remote-upload-folder",
          label: t("sftp.upload_folder"),
          icon: <FolderPlus className="h-3.5 w-3.5" />,
          disabled: !connected,
          onSelect: onUploadFolder,
        },
        { type: "separator", id: "remote-empty-sep" }
      );
    }

    appendEmptyPaneCreateAndViewItems(entries, {
      t,
      idPrefix: kind,
      cwd,
      selectedCount: selected.length,
      hasItems,
      locked: remoteLocked,
      showHiddenFiles,
      onNewFile,
      onNewFolder,
      onSelectAll,
      onClearSelection,
      onRefresh,
      onToggleHiddenFiles,
      onCopyPath,
    });

    if (isRemote && onOpenInTerminal) {
      entries.push({
        id: "remote-cwd-open-terminal",
        label: t("files.open_in_terminal"),
        icon: <Terminal className="h-3.5 w-3.5 text-ct-success-fg" />,
        disabled: !connected || !cwd,
        onSelect: () => onOpenInTerminal(cwd),
      });
    }

    appendFileSurfaceFooterItems(entries, {
      t,
      mode,
      onOpenSettings,
      onClose,
      sepId: `${kind}-empty-common-sep`,
      idPrefix: kind,
    });

    return entries;
  }

  const targets = selected.includes(item.path) ? selected : [item.path];

  if (targets.length > 1) {
    const count = targets.length;
    const transferLabel = isRemote
      ? t(showLocal ? "ctx.sftp_download_count" : "ctx.sftp_download_count_to", { count })
      : t("ctx.sftp_upload_count", { count });
    const entries: ContextMenuEntry[] = [
      {
        id: `${kind}-transfer-multi`,
        label: transferLabel,
        icon: isRemote ? <Download className="h-3.5 w-3.5" /> : <Upload className="h-3.5 w-3.5" />,
        disabled: !connected,
        onSelect: () => onTransfer(targets),
      },
    ];

    appendMultiSelectionFileItems(entries, {
      t,
      idPrefix: kind,
      targets,
      fallbackItem: item,
      items,
      locked: remoteLocked,
      canToggleHidden: isRemote
        ? (targetItems, nextHidden) =>
            targetItems.some((it) => toggleUnixHiddenName(it.name, nextHidden) !== null)
        : undefined,
      onCopyPath,
      onSetHidden,
      onSelectAll,
      onRefresh,
      onDelete,
    });

    return entries;
  }

  const entries: ContextMenuEntry[] = [];
  if (item.isDir) {
    entries.push({
      id: `${kind}-open`,
      label: t("ctx.sftp_open"),
      icon: <FolderOpen className="h-3.5 w-3.5" />,
      shortcut: "Enter",
      disabled: remoteLocked,
      onSelect: () => onOpenDir(item.path),
    });
    if (isRemote && onOpenInTerminal) {
      entries.push({
        id: "remote-open-terminal",
        label: t("files.open_in_terminal"),
        icon: <Terminal className="h-3.5 w-3.5 text-ct-success-fg" />,
        disabled: !connected,
        onSelect: () => onOpenInTerminal(item.path),
      });
    }
  } else if (onEditFile) {
    entries.push({
      id: `${kind}-edit`,
      label: t("ctx.sftp_edit"),
      icon: <FileCode2 className="h-3.5 w-3.5 text-ct-accent-fg" />,
      shortcut: "Enter",
      disabled: remoteLocked,
      onSelect: () => onEditFile(item),
    });
  }

  entries.push({
    id: `${kind}-transfer`,
    label: isRemote
      ? t(showLocal ? "ctx.sftp_download" : "ctx.sftp_download_to")
      : t("ctx.sftp_upload"),
    icon: isRemote ? <Download className="h-3.5 w-3.5" /> : <Upload className="h-3.5 w-3.5" />,
    disabled: !connected,
    onSelect: () => onTransfer(targets),
  });

  appendSingleFileCommonItems(entries, {
    t,
    idPrefix: kind,
    item,
    targets,
    locked: remoteLocked,
    afterRenameEntry:
      isRemote && onChmod
        ? {
            id: "remote-chmod",
            label: t("ctx.sftp_chmod"),
            icon: <Shield className="h-3.5 w-3.5" />,
            disabled: !connected,
            onSelect: () => onChmod(item),
          }
        : undefined,
    canToggleHidden: isRemote
      ? (it, nextHidden) => toggleUnixHiddenName(it.name, nextHidden) !== null
      : undefined,
    onRename,
    onSetHidden,
    onCopyPath,
    onDelete,
  });

  return entries;
}
