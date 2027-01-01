import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ClipboardCopy,
  Columns2,
  Copy,
  Eye,
  EyeOff,
  FilePlus,
  FolderPlus,
  Pencil,
  RefreshCw,
  RotateCw,
  Settings as SettingsIcon,
  TextSelect,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { useSettingsStore } from "@/modules/settings";
import type { ContextMenuEntry } from "@/shared/ui";
import { getShortcutChord } from "@/shared/utils/shortcuts";
import type { FileItem } from "../types";
import {
  isItemHidden,
  type SortDir,
  type SortKey,
} from "../utils/fileListUtils";

export type FileMenuTranslateFn = (
  key: string,
  params?: Record<string, string | number>
) => string;

export interface BuildColumnHeaderMenuOpts {
  kind: "local" | "remote";
  connected: boolean;
  sortKey: SortKey;
  sortDir: SortDir;
  t: FileMenuTranslateFn;
  onSort: (key: SortKey) => void;
  onResetCols: () => void;
  onRefresh: () => void;
}

export function menuStateBadge(
  active: boolean,
  t: FileMenuTranslateFn
): { text: string; active: boolean } {
  return {
    text: active ? t("ctx.state_on") : t("ctx.state_off"),
    active,
  };
}

export function resolveTargetItems(
  targets: string[],
  fallbackItem: FileItem,
  items?: FileItem[]
): FileItem[] {
  if (!items || items.length === 0) return [fallbackItem];
  const byPath = new Map(items.map((it) => [it.path, it]));
  return targets
    .map((p) => byPath.get(p) ?? (p === fallbackItem.path ? fallbackItem : null))
    .filter((it): it is FileItem => it !== null);
}

export function appendFileSurfaceFooterItems(
  entries: ContextMenuEntry[],
  opts: {
    t: FileMenuTranslateFn;
    mode?: "split" | "full";
    closeSplitLabelKey?: string;
    onOpenSettings?: () => void;
    onClose?: () => void;
    sepId: string;
    idPrefix: string;
    omitSeparator?: boolean;
    closeIdSuffix?: string;
  }
) {
  if (!opts.onOpenSettings && !opts.onClose) return;
  const kb = useSettingsStore.getState().settings.keybindings;
  if (!opts.omitSeparator && entries.length > 0) {
    entries.push({ type: "separator", id: opts.sepId });
  }
  if (opts.onOpenSettings) {
    entries.push({
      id: `${opts.idPrefix}-settings`,
      label: opts.t("ctx.settings"),
      icon: <SettingsIcon className="h-3.5 w-3.5 text-ct-fg-secondary" />,
      shortcut: getShortcutChord("openSettings", kb),
      onSelect: opts.onOpenSettings,
    });
  }
  if (opts.onClose) {
    const isSplit = opts.mode === "split";
    entries.push({
      id: `${opts.idPrefix}-${opts.closeIdSuffix ?? "close"}`,
      label: isSplit
        ? opts.t(opts.closeSplitLabelKey ?? "ctx.close_sftp_panel")
        : opts.t("ctx.close_tab"),
      icon: <X className="h-3.5 w-3.5" />,
      shortcut: isSplit
        ? getShortcutChord("toggleSftpPanel", kb)
        : getShortcutChord("closeTab", kb),
      onSelect: opts.onClose,
    });
  }
}

export function buildReconnectBannerMenu(opts: {
  t: FileMenuTranslateFn;
  idPrefix: string;
  copySepId?: string;
  footerSepId?: string;
  reconnectLabelKey?: string;
  mode?: "split" | "full";
  selectedText: string;
  isConnecting: boolean;
  extraItems?: ContextMenuEntry[];
  onCopy: (text: string) => void;
  onReconnect: () => void;
  onOpenSettings?: () => void;
  onClose?: () => void;
  closeIdSuffix?: string;
}): ContextMenuEntry[] {
  const {
    t,
    idPrefix,
    copySepId = `sep-${idPrefix}-copy`,
    footerSepId = `sep-${idPrefix}-common`,
    reconnectLabelKey = "common.reconnect",
    mode,
    selectedText,
    isConnecting,
    extraItems,
    onCopy,
    onReconnect,
    onOpenSettings,
    onClose,
    closeIdSuffix,
  } = opts;

  const entries: ContextMenuEntry[] = [];
  if (selectedText.length > 0) {
    entries.push(
      {
        id: `${idPrefix}-copy`,
        label: t("ctx.copy"),
        icon: <ClipboardCopy className="h-3.5 w-3.5" />,
        shortcut: "Ctrl+C",
        onSelect: () => onCopy(selectedText),
      },
      { type: "separator", id: copySepId }
    );
  }

  entries.push({
    id: `${idPrefix}-reconnect`,
    label: t(reconnectLabelKey),
    icon: <RotateCw className="h-3.5 w-3.5 text-ct-accent-fg" />,
    disabled: isConnecting,
    onSelect: onReconnect,
  });

  if (extraItems && extraItems.length > 0) {
    entries.push(...extraItems);
  }

  appendFileSurfaceFooterItems(entries, {
    t,
    mode,
    onOpenSettings,
    onClose,
    sepId: footerSepId,
    idPrefix,
    closeIdSuffix,
  });

  return entries;
}

export function appendEmptyPaneCreateAndViewItems(
  entries: ContextMenuEntry[],
  opts: {
    t: FileMenuTranslateFn;
    idPrefix: string;
    cwd: string;
    selectedCount: number;
    hasItems: boolean;
    locked?: boolean;
    showHiddenFiles?: boolean;
    onNewFile?: () => void;
    onNewFolder: () => void;
    onSelectAll?: () => void;
    onClearSelection?: () => void;
    onRefresh: () => void;
    onToggleHiddenFiles?: () => void;
    onCopyPath: (path: string) => void;
  }
) {
  const locked = Boolean(opts.locked);
  if (opts.onNewFile) {
    entries.push({
      id: `${opts.idPrefix}-new-file`,
      label: opts.t("ctx.sftp_new_file"),
      icon: <FilePlus className="h-3.5 w-3.5" />,
      disabled: locked,
      onSelect: opts.onNewFile,
    });
  }
  entries.push({
    id: `${opts.idPrefix}-mkdir`,
    label: opts.t("ctx.sftp_new_folder"),
    icon: <FolderPlus className="h-3.5 w-3.5" />,
    disabled: locked,
    onSelect: opts.onNewFolder,
  });

  if (opts.onSelectAll) {
    entries.push({
      id: `${opts.idPrefix}-select-all`,
      label: opts.t("ctx.select_all"),
      icon: <TextSelect className="h-3.5 w-3.5" />,
      shortcut: "Ctrl+A",
      disabled: locked || !opts.hasItems,
      onSelect: opts.onSelectAll,
    });
  }

  if (opts.onClearSelection && opts.selectedCount > 0) {
    entries.push({
      id: `${opts.idPrefix}-clear-selection`,
      label: opts.t("ctx.clear_selection"),
      icon: <XCircle className="h-3.5 w-3.5" />,
      onSelect: opts.onClearSelection,
    });
  }

  entries.push({
    id: `${opts.idPrefix}-refresh`,
    label: opts.t("files.refresh"),
    icon: <RefreshCw className="h-3.5 w-3.5" />,
    disabled: locked,
    onSelect: opts.onRefresh,
  });

  if (opts.onToggleHiddenFiles && typeof opts.showHiddenFiles === "boolean") {
    entries.push({
      id: `${opts.idPrefix}-toggle-hidden`,
      label: opts.t("settings.sftp_show_hidden"),
      icon: opts.showHiddenFiles ? (
        <Eye className="h-3.5 w-3.5" />
      ) : (
        <EyeOff className="h-3.5 w-3.5" />
      ),
      badge: menuStateBadge(opts.showHiddenFiles, opts.t),
      onSelect: opts.onToggleHiddenFiles,
    });
  }

  entries.push({
    id: `${opts.idPrefix}-copy-cwd`,
    label: opts.t("ctx.sftp_copy_path"),
    icon: <Copy className="h-3.5 w-3.5" />,
    disabled: !opts.cwd,
    onSelect: () => opts.onCopyPath(opts.cwd),
  });
}

export function appendMultiSelectionFileItems(
  entries: ContextMenuEntry[],
  opts: {
    t: FileMenuTranslateFn;
    idPrefix: string;
    targets: string[];
    fallbackItem: FileItem;
    items?: FileItem[];
    locked?: boolean;
    canToggleHidden?: (targetItems: FileItem[], nextHidden: boolean) => boolean;
    onCopyPath: (path: string) => void;
    onSetHidden?: (targets: FileItem[], hidden: boolean) => void;
    onSelectAll?: () => void;
    onRefresh: () => void;
    onDelete: (paths: string[]) => void;
  }
) {
  const locked = Boolean(opts.locked);
  const count = opts.targets.length;

  entries.push({
    id: `${opts.idPrefix}-copy-paths`,
    label: opts.t("ctx.sftp_copy_path"),
    icon: <Copy className="h-3.5 w-3.5" />,
    onSelect: () => opts.onCopyPath(opts.targets.join("\n")),
  });

  if (opts.onSetHidden) {
    const targetItems = resolveTargetItems(opts.targets, opts.fallbackItem, opts.items);
    const allHidden = targetItems.length > 0 && targetItems.every(isItemHidden);
    const nextHidden = !allHidden;
    const canToggle =
      targetItems.length > 0 &&
      (opts.canToggleHidden ? opts.canToggleHidden(targetItems, nextHidden) : true);
    entries.push({
      id: allHidden
        ? `${opts.idPrefix}-unhide-multi`
        : `${opts.idPrefix}-hide-multi`,
      label: opts.t(allHidden ? "ctx.sftp_unhide_count" : "ctx.sftp_hide_count", { count }),
      icon: allHidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />,
      disabled: locked || !canToggle,
      onSelect: () => opts.onSetHidden!(targetItems, nextHidden),
    });
  }

  if (opts.onSelectAll) {
    entries.push({
      id: `${opts.idPrefix}-select-all`,
      label: opts.t("ctx.select_all"),
      icon: <TextSelect className="h-3.5 w-3.5" />,
      shortcut: "Ctrl+A",
      disabled: locked,
      onSelect: opts.onSelectAll,
    });
  }

  entries.push(
    {
      id: `${opts.idPrefix}-refresh`,
      label: opts.t("files.refresh"),
      icon: <RefreshCw className="h-3.5 w-3.5" />,
      disabled: locked,
      onSelect: opts.onRefresh,
    },
    { type: "separator", id: `${opts.idPrefix}-multi-sep` },
    {
      id: `${opts.idPrefix}-delete-multi`,
      label: opts.t("ctx.sftp_delete_count", { count }),
      icon: <Trash2 className="h-3.5 w-3.5" />,
      shortcut: "Del",
      danger: true,
      disabled: locked,
      onSelect: () => opts.onDelete(opts.targets),
    }
  );
}

export function appendSingleFileCommonItems(
  entries: ContextMenuEntry[],
  opts: {
    t: FileMenuTranslateFn;
    idPrefix: string;
    item: FileItem;
    targets: string[];
    locked?: boolean;
    afterRenameEntry?: ContextMenuEntry;
    canToggleHidden?: (item: FileItem, nextHidden: boolean) => boolean;
    onRename: (item: FileItem) => void;
    onSetHidden?: (targets: FileItem[], hidden: boolean) => void;
    onCopyPath: (path: string) => void;
    onDelete: (paths: string[]) => void;
  }
) {
  const locked = Boolean(opts.locked);
  entries.push(
    { type: "separator", id: `${opts.idPrefix}-sep-1` },
    {
      id: `${opts.idPrefix}-rename`,
      label: opts.t("ctx.sftp_rename"),
      icon: <Pencil className="h-3.5 w-3.5" />,
      shortcut: "F2",
      disabled: locked,
      onSelect: () => opts.onRename(opts.item),
    }
  );

  if (opts.afterRenameEntry) {
    entries.push(opts.afterRenameEntry);
  }

  if (opts.onSetHidden) {
    const hidden = isItemHidden(opts.item);
    const nextHidden = !hidden;
    const canToggle = opts.canToggleHidden
      ? opts.canToggleHidden(opts.item, nextHidden)
      : true;
    entries.push({
      id: hidden ? `${opts.idPrefix}-unhide` : `${opts.idPrefix}-hide`,
      label: opts.t(hidden ? "ctx.sftp_unhide" : "ctx.sftp_hide"),
      icon: hidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />,
      disabled: locked || !canToggle,
      onSelect: () => opts.onSetHidden!([opts.item], nextHidden),
    });
  }

  entries.push(
    {
      id: `${opts.idPrefix}-copy-path`,
      label: opts.t("ctx.sftp_copy_path"),
      icon: <Copy className="h-3.5 w-3.5" />,
      onSelect: () => opts.onCopyPath(opts.item.path),
    },
    { type: "separator", id: `${opts.idPrefix}-sep-del` },
    {
      id: `${opts.idPrefix}-delete`,
      label: opts.t("ctx.sftp_delete"),
      icon: <Trash2 className="h-3.5 w-3.5" />,
      shortcut: "Del",
      danger: true,
      disabled: locked,
      onSelect: () => opts.onDelete(opts.targets),
    }
  );
}

export function buildColumnHeaderMenu({
  kind,
  connected,
  sortKey,
  sortDir,
  t,
  onSort,
  onResetCols,
  onRefresh,
}: BuildColumnHeaderMenuOpts): ContextMenuEntry[] {
  const sortCols: Array<{ key: SortKey; labelKey: string }> = [
    { key: "name", labelKey: "files.col_name" },
    { key: "size", labelKey: "files.col_size" },
    { key: "mtime", labelKey: "files.col_modified" },
  ];

  const entries: ContextMenuEntry[] = sortCols.map((col) => {
    const isCurrent = sortKey === col.key;
    const icon = isCurrent ? (
      sortDir === "asc" ? (
        <ArrowUp className="h-3.5 w-3.5 text-ct-accent-fg" />
      ) : (
        <ArrowDown className="h-3.5 w-3.5 text-ct-accent-fg" />
      )
    ) : (
      <ArrowUpDown className="h-3.5 w-3.5" />
    );

    return {
      id: `col-sort-${col.key}`,
      label: t("ctx.sort_by", { col: t(col.labelKey) }),
      icon,
      badge: isCurrent
        ? { text: sortDir === "asc" ? "↑" : "↓", active: true }
        : undefined,
      onSelect: () => onSort(col.key),
    };
  });

  entries.push(
    { type: "separator", id: "col-sep-1" },
    {
      id: "col-reset-widths",
      label: t("ctx.reset_columns"),
      icon: <Columns2 className="h-3.5 w-3.5" />,
      onSelect: onResetCols,
    },
    {
      id: "col-refresh",
      label: t("files.refresh"),
      icon: <RefreshCw className="h-3.5 w-3.5" />,
      disabled: kind === "remote" && !connected,
      onSelect: onRefresh,
    }
  );

  return entries;
}
