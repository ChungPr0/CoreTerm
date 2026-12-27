import {
  Copy,
  Eye,
  FileCode2,
  FolderOpen,
  RefreshCw,
  Search,
  Terminal,
} from "lucide-react";
import {
  appendEmptyPaneCreateAndViewItems,
  appendFileSurfaceFooterItems,
  appendMultiSelectionFileItems,
  appendSingleFileCommonItems,
  menuStateBadge,
  type FileItem,
} from "@/modules/files";
import { buildOpenExplorerMenuEntry } from "@/modules/workspace";
import type { ContextMenuEntry } from "@/shared/ui";

export interface BuildExplorerToolbarMenuOpts {
  t: (key: string, params?: Record<string, string | number>) => string;
  mode: "split" | "full";
  cwd: string;
  showHiddenFiles: boolean;
  onRefresh: () => void;
  onToggleHiddenFiles: () => void;
  onFocusFilter?: () => void;
  onCopyPath: (path: string) => void;
  onOpenInTerminal?: (localPath: string) => void;
  onOpenExplorerTab?: () => void;
  onOpenSettings?: () => void;
  onClose?: () => void;
}

export interface BuildLocalExplorerMenuOpts {
  mode: "split" | "full";
  cwd: string;
  item: FileItem | null;
  items?: FileItem[];
  selected: string[];
  hasItems?: boolean;
  showHiddenFiles?: boolean;
  t: (key: string, params?: Record<string, string | number>) => string;
  onOpenDir: (path: string) => void;
  onEditFile: (item: FileItem) => void;
  onNewFile: () => void;
  onNewFolder: () => void;
  onRename: (item: FileItem) => void;
  onSetHidden?: (targets: FileItem[], hidden: boolean) => void;
  onToggleHiddenFiles?: () => void;
  onCopyPath: (path: string) => void;
  onSelectAll?: () => void;
  onClearSelection?: () => void;
  onOpenInTerminal?: (localPath: string) => void;
  onOpenExplorerTab?: () => void;
  onDelete: (paths: string[]) => void;
  onRefresh: () => void;
  onOpenSettings?: () => void;
  onClose?: () => void;
}

export function buildExplorerToolbarMenu({
  t,
  mode,
  cwd,
  showHiddenFiles,
  onRefresh,
  onToggleHiddenFiles,
  onFocusFilter,
  onCopyPath,
  onOpenInTerminal,
  onOpenExplorerTab,
  onOpenSettings,
  onClose,
}: BuildExplorerToolbarMenuOpts): ContextMenuEntry[] {
  const entries: ContextMenuEntry[] = [
    {
      id: "explorer-toolbar-refresh",
      label: t("files.refresh"),
      icon: <RefreshCw className="h-3.5 w-3.5" />,
      onSelect: onRefresh,
    },
    {
      id: "explorer-toolbar-hidden",
      label: t("settings.sftp_show_hidden"),
      icon: <Eye className="h-3.5 w-3.5" />,
      badge: menuStateBadge(showHiddenFiles, t),
      onSelect: onToggleHiddenFiles,
    },
  ];

  if (onFocusFilter) {
    entries.push({
      id: "explorer-toolbar-find",
      label: t("ctx.find"),
      icon: <Search className="h-3.5 w-3.5 text-ct-accent-fg" />,
      shortcut: "Ctrl+F",
      onSelect: onFocusFilter,
    });
  }

  entries.push({
    id: "explorer-toolbar-copy-cwd",
    label: t("ctx.sftp_copy_path"),
    icon: <Copy className="h-3.5 w-3.5" />,
    disabled: !cwd,
    onSelect: () => {
      if (cwd) onCopyPath(cwd);
    },
  });

  if (onOpenInTerminal) {
    entries.push({
      id: "explorer-toolbar-open-term",
      label: t("files.open_in_terminal"),
      icon: <Terminal className="h-3.5 w-3.5 text-ct-success-fg" />,
      disabled: !cwd,
      onSelect: () => {
        if (cwd) onOpenInTerminal(cwd);
      },
    });
  }

  if (mode === "split" && onOpenExplorerTab) {
    entries.push(
      buildOpenExplorerMenuEntry(t, "explorer-toolbar-open-tab", onOpenExplorerTab)
    );
  }

  appendFileSurfaceFooterItems(entries, {
    t,
    mode,
    closeSplitLabelKey: "ctx.close_explorer_panel",
    onOpenSettings,
    onClose,
    sepId: "sep-explorer-toolbar-common",
    idPrefix: "explorer-toolbar",
  });

  return entries;
}

export function buildLocalExplorerMenu({
  mode,
  cwd,
  item,
  items,
  selected,
  hasItems = true,
  showHiddenFiles,
  t,
  onOpenDir,
  onEditFile,
  onNewFile,
  onNewFolder,
  onRename,
  onSetHidden,
  onToggleHiddenFiles,
  onCopyPath,
  onSelectAll,
  onClearSelection,
  onOpenInTerminal,
  onOpenExplorerTab,
  onDelete,
  onRefresh,
  onOpenSettings,
  onClose,
}: BuildLocalExplorerMenuOpts): ContextMenuEntry[] {
  if (!item) {
    const entries: ContextMenuEntry[] = [];
    appendEmptyPaneCreateAndViewItems(entries, {
      t,
      idPrefix: "explorer",
      cwd,
      selectedCount: selected.length,
      hasItems,
      showHiddenFiles,
      onNewFile,
      onNewFolder,
      onSelectAll,
      onClearSelection,
      onRefresh,
      onToggleHiddenFiles,
      onCopyPath,
    });

    if (onOpenInTerminal) {
      entries.push({
        id: "explorer-cwd-open-terminal",
        label: t("files.open_in_terminal"),
        icon: <Terminal className="h-3.5 w-3.5 text-ct-success-fg" />,
        disabled: !cwd,
        onSelect: () => onOpenInTerminal(cwd),
      });
    }

    if (mode === "split" && onOpenExplorerTab) {
      entries.push(buildOpenExplorerMenuEntry(t, "explorer-open-tab", onOpenExplorerTab));
    }

    appendFileSurfaceFooterItems(entries, {
      t,
      mode,
      closeSplitLabelKey: "ctx.close_explorer_panel",
      onOpenSettings,
      onClose,
      sepId: "explorer-empty-common-sep",
      idPrefix: "explorer",
    });

    return entries;
  }

  const targets = selected.includes(item.path) ? selected : [item.path];

  if (targets.length > 1) {
    const entries: ContextMenuEntry[] = [];
    appendMultiSelectionFileItems(entries, {
      t,
      idPrefix: "explorer",
      targets,
      fallbackItem: item,
      items,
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
      id: "explorer-open",
      label: t("ctx.sftp_open"),
      icon: <FolderOpen className="h-3.5 w-3.5" />,
      shortcut: "Enter",
      onSelect: () => onOpenDir(item.path),
    });
    if (onOpenInTerminal) {
      entries.push({
        id: "explorer-open-terminal",
        label: t("files.open_in_terminal"),
        icon: <Terminal className="h-3.5 w-3.5 text-ct-success-fg" />,
        onSelect: () => onOpenInTerminal(item.path),
      });
    }
  } else {
    entries.push({
      id: "explorer-edit",
      label: t("ctx.sftp_edit"),
      icon: <FileCode2 className="h-3.5 w-3.5 text-ct-accent-fg" />,
      shortcut: "Enter",
      onSelect: () => onEditFile(item),
    });
    if (onOpenInTerminal && cwd) {
      entries.push({
        id: "explorer-open-terminal",
        label: t("files.open_in_terminal"),
        icon: <Terminal className="h-3.5 w-3.5 text-ct-success-fg" />,
        onSelect: () => onOpenInTerminal(cwd),
      });
    }
  }

  appendSingleFileCommonItems(entries, {
    t,
    idPrefix: "explorer",
    item,
    targets,
    onRename,
    onSetHidden,
    onCopyPath,
    onDelete,
  });

  return entries;
}
