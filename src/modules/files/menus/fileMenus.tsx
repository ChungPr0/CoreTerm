import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Columns2,
  RefreshCw,
  Settings as SettingsIcon,
  X,
} from "lucide-react";
import { useSettingsStore } from "@/modules/settings/useSettingsStore";
import type { ContextMenuEntry } from "@/shared/ui";
import { getShortcutChord } from "@/shared/utils/shortcuts";
import type { SortDir, SortKey } from "../hooks/fileListUtils";
import type { FileItem } from "../types";

export interface BuildColumnHeaderMenuOpts {
  kind: "local" | "remote";
  connected: boolean;
  sortKey: SortKey;
  sortDir: SortDir;
  t: (key: string, params?: Record<string, string | number>) => string;
  onSort: (key: SortKey) => void;
  onResetCols: () => void;
  onRefresh: () => void;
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
    t: (key: string, params?: Record<string, string | number>) => string;
    mode?: "split" | "full";
    closeSplitLabelKey?: string;
    onOpenSettings?: () => void;
    onClose?: () => void;
    sepId: string;
    idPrefix: string;
    omitSeparator?: boolean;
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
      id: `${opts.idPrefix}-close`,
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
