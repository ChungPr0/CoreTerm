import {
  Copy,
  Edit3,
  Eye,
  EyeOff,
  FileCode2,
  FilePlus,
  FolderOpen,
  FolderPlus,
  RefreshCw,
  Search,
  Terminal,
  TextSelect,
  Trash2,
  XCircle,
} from "lucide-react";
import {
  appendFileSurfaceFooterItems,
  isItemHidden,
  resolveTargetItems,
  type FileItem,
} from "@/modules/files";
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
      badge: {
        text: showHiddenFiles ? t("ctx.state_on") : t("ctx.state_off"),
        active: showHiddenFiles,
      },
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
    entries.push({
      id: "explorer-toolbar-open-tab",
      label: t("ctx.explorer_open_tab"),
      icon: <FolderOpen className="h-3.5 w-3.5 text-ct-accent-fg" />,
      onSelect: onOpenExplorerTab,
    });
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
    const entries: ContextMenuEntry[] = [
      {
        id: "explorer-new-file",
        label: t("ctx.sftp_new_file"),
        icon: <FilePlus className="h-3.5 w-3.5" />,
        onSelect: onNewFile,
      },
      {
        id: "explorer-mkdir",
        label: t("ctx.sftp_new_folder"),
        icon: <FolderPlus className="h-3.5 w-3.5" />,
        onSelect: onNewFolder,
      },
    ];

    if (onSelectAll) {
      entries.push({
        id: "explorer-select-all",
        label: t("ctx.select_all"),
        icon: <TextSelect className="h-3.5 w-3.5" />,
        shortcut: "Ctrl+A",
        disabled: !hasItems,
        onSelect: onSelectAll,
      });
    }

    if (onClearSelection && selected.length > 0) {
      entries.push({
        id: "explorer-clear-selection",
        label: t("ctx.clear_selection"),
        icon: <XCircle className="h-3.5 w-3.5" />,
        onSelect: onClearSelection,
      });
    }

    entries.push({
      id: "explorer-refresh",
      label: t("files.refresh"),
      icon: <RefreshCw className="h-3.5 w-3.5" />,
      onSelect: onRefresh,
    });

    if (onToggleHiddenFiles && typeof showHiddenFiles === "boolean") {
      entries.push({
        id: "explorer-toggle-hidden",
        label: t("settings.sftp_show_hidden"),
        icon: showHiddenFiles ? (
          <Eye className="h-3.5 w-3.5" />
        ) : (
          <EyeOff className="h-3.5 w-3.5" />
        ),
        badge: {
          text: showHiddenFiles ? t("ctx.state_on") : t("ctx.state_off"),
          active: showHiddenFiles,
        },
        onSelect: onToggleHiddenFiles,
      });
    }

    entries.push({
      id: "explorer-copy-cwd",
      label: t("ctx.sftp_copy_path"),
      icon: <Copy className="h-3.5 w-3.5" />,
      disabled: !cwd,
      onSelect: () => onCopyPath(cwd),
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
      entries.push({
        id: "explorer-open-tab",
        label: t("ctx.explorer_open_tab"),
        icon: <FolderOpen className="h-3.5 w-3.5 text-ct-accent-fg" />,
        onSelect: onOpenExplorerTab,
      });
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
    const count = targets.length;
    const entries: ContextMenuEntry[] = [
      {
        id: "explorer-copy-paths",
        label: t("ctx.sftp_copy_path"),
        icon: <Copy className="h-3.5 w-3.5" />,
        onSelect: () => onCopyPath(targets.join("\n")),
      },
    ];

    if (onSetHidden) {
      const targetItems = resolveTargetItems(targets, item, items);
      const allHidden = targetItems.length > 0 && targetItems.every(isItemHidden);
      entries.push({
        id: allHidden ? "explorer-unhide-multi" : "explorer-hide-multi",
        label: t(allHidden ? "ctx.sftp_unhide_count" : "ctx.sftp_hide_count", { count }),
        icon: allHidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />,
        disabled: targetItems.length === 0,
        onSelect: () => onSetHidden(targetItems, !allHidden),
      });
    }

    if (onSelectAll) {
      entries.push({
        id: "explorer-select-all",
        label: t("ctx.select_all"),
        icon: <TextSelect className="h-3.5 w-3.5" />,
        shortcut: "Ctrl+A",
        onSelect: onSelectAll,
      });
    }

    entries.push(
      {
        id: "explorer-refresh",
        label: t("files.refresh"),
        icon: <RefreshCw className="h-3.5 w-3.5" />,
        onSelect: onRefresh,
      },
      { type: "separator", id: "explorer-multi-sep" },
      {
        id: "explorer-delete-multi",
        label: t("ctx.sftp_delete_count", { count }),
        icon: <Trash2 className="h-3.5 w-3.5" />,
        shortcut: "Del",
        danger: true,
        onSelect: () => onDelete(targets),
      }
    );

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

  entries.push(
    { type: "separator", id: "explorer-sep-1" },
    {
      id: "explorer-rename",
      label: t("ctx.sftp_rename"),
      icon: <Edit3 className="h-3.5 w-3.5" />,
      shortcut: "F2",
      onSelect: () => onRename(item),
    }
  );

  if (onSetHidden) {
    const hidden = isItemHidden(item);
    entries.push({
      id: hidden ? "explorer-unhide" : "explorer-hide",
      label: t(hidden ? "ctx.sftp_unhide" : "ctx.sftp_hide"),
      icon: hidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />,
      onSelect: () => onSetHidden([item], !hidden),
    });
  }

  entries.push(
    {
      id: "explorer-copy-path",
      label: t("ctx.sftp_copy_path"),
      icon: <Copy className="h-3.5 w-3.5" />,
      onSelect: () => onCopyPath(item.path),
    },
    { type: "separator", id: "explorer-sep-del" },
    {
      id: "explorer-delete",
      label: t("ctx.sftp_delete"),
      icon: <Trash2 className="h-3.5 w-3.5" />,
      shortcut: "Del",
      danger: true,
      onSelect: () => onDelete(targets),
    }
  );

  return entries;
}
