import React, { useEffect, useMemo, useRef, useState } from "react";
import { File, FileSymlink, Folder, RefreshCw } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import { sanitizeTooltipText } from "@/shared/ui";
import { getEditableInput } from "@/shared/utils/editableTarget";
import { fmtMode, fmtSize, fmtTime } from "@/shared/utils/formatters";
import type { FileItem, LocalDriveDto } from "../types";
import {
  isItemHidden,
  sortAndFilterItems,
  type SortDir,
  type SortKey,
} from "../hooks/fileListUtils";
import { useFileSelection } from "../hooks/useFileSelection";
import { FileListHeader } from "./FileListHeader";
import { FileColGroup, FileTableHeader, useTableColumns } from "./FileTableHeader";

export type { FileItem };

export interface FilePaneContextMeta {
  hasItems: boolean;
  sortKey: SortKey;
  sortDir: SortDir;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onSort: (key: SortKey) => void;
  onResetCols: () => void;
}

interface FileListProps {
  kind: "local" | "remote";
  title?: string;
  cwd: string;
  items: FileItem[];
  loading: boolean;
  selected: string[];
  autoFocusList?: boolean;
  showPerms?: boolean;
  showHiddenFiles?: boolean;
  hideFooter?: boolean;
  filter: string;
  filterInputRef?: React.Ref<HTMLInputElement>;
  drives?: LocalDriveDto[];
  actions?: React.ReactNode;
  dropActive?: boolean;
  dropTargetDir?: string | null;
  dropLabel?: string;
  emptyMessage?: string;
  canGoBack?: boolean;
  canGoForward?: boolean;
  onChangeFilter: (v: string) => void;
  onSelect: (paths: string[]) => void;
  onNavigate: (path: string) => void;
  onOpenFile?: (item: FileItem) => void;
  onDoubleClickFile?: (item: FileItem) => void;
  onBack?: () => void;
  onForward?: () => void;
  onActivatePane?: () => void;
  onUp: () => void;
  onHome: () => void;
  onRefresh: () => void;
  onRefreshDrives?: () => void;
  onNewFile?: () => void;
  onNewFolder: () => void;
  onToggleHiddenFiles?: () => void;
  onRenameItem: (item: FileItem) => void;
  onDeletePaths: (paths: string[]) => void;
  onContextMenuItem: (item: FileItem | null, e: React.MouseEvent, meta: FilePaneContextMeta) => void;
  onContextMenuColumns?: (e: React.MouseEvent, meta: FilePaneContextMeta) => void;
  onStartRowDrag?: (
    item: FileItem,
    dragPaths: string[],
    e: React.PointerEvent<HTMLTableRowElement>
  ) => void;
  shouldSuppressRowClick?: () => boolean;
}

export const FileList: React.FC<FileListProps> = ({
  kind,
  title,
  cwd,
  items,
  loading,
  selected,
  autoFocusList = false,
  showPerms = false,
  showHiddenFiles = true,
  hideFooter = false,
  filter,
  filterInputRef,
  drives,
  actions,
  dropActive = false,
  dropTargetDir = null,
  dropLabel,
  emptyMessage,
  canGoBack = false,
  canGoForward = false,
  onChangeFilter,
  onSelect,
  onNavigate,
  onOpenFile,
  onDoubleClickFile,
  onBack,
  onForward,
  onActivatePane,
  onUp,
  onHome,
  onRefresh,
  onRefreshDrives,
  onNewFile,
  onNewFolder,
  onToggleHiddenFiles,
  onRenameItem,
  onDeletePaths,
  onContextMenuItem,
  onContextMenuColumns,
  onStartRowDrag,
  shouldSuppressRowClick,
}) => {
  const { t } = useI18n();
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const tableWrapRef = useRef<HTMLDivElement>(null);

  const { widths, activeColDrag, colDragActiveRef, startColDrag, resetCols } = useTableColumns(
    tableWrapRef,
    showPerms
  );

  const visibleItems = useMemo(
    () => sortAndFilterItems(items, filter, sortKey, sortDir, showHiddenFiles),
    [items, filter, sortKey, sortDir, showHiddenFiles]
  );

  useEffect(() => {
    if (showHiddenFiles || selected.length === 0) return;
    const hiddenPaths = new Set(items.filter(isItemHidden).map((i) => i.path));
    if (selected.some((p) => hiddenPaths.has(p))) {
      onSelect(selected.filter((p) => !hiddenPaths.has(p)));
    }
  }, [items, onSelect, selected, showHiddenFiles]);

  const { selectedSet, handleRowClick, handleContainerKeyDown } = useFileSelection({
    visibleItems,
    selected,
    onSelect,
    onNavigate,
    onOpenFile,
    onBack,
    onForward,
    onUp,
    onRenameItem,
    onDeletePaths,
  });

  const prevSelectedRef = useRef<string[]>([]);
  useEffect(() => {
    if (!autoFocusList) return;
    const raf = window.requestAnimationFrame(() => {
      const wrap = tableWrapRef.current;
      if (!wrap || getEditableInput(document.activeElement)) return;
      wrap.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(raf);
  }, [autoFocusList]);

  useEffect(() => {
    if (selected.length > 0 && selected !== prevSelectedRef.current) {
      const firstPath = selected[0];
      try {
        const el = tableWrapRef.current?.querySelector<HTMLElement>(
          `[data-path="${CSS.escape(firstPath)}"]`
        );
        if (el) {
          el.scrollIntoView({ block: "nearest", behavior: "smooth" });
        }
      } catch {
        // Ignore CSS.escape syntax edge case
      }
    }
    prevSelectedRef.current = selected;
  }, [selected, visibleItems]);

  const toggleSort = (key: SortKey) => {
    if (colDragActiveRef.current) return;
    if (sortKey === key) setSortDir((prev) => (prev === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir("asc");
    }
  };

  const paneMeta: FilePaneContextMeta = {
    hasItems: visibleItems.length > 0,
    sortKey,
    sortDir,
    onSelectAll: () => onSelect(visibleItems.map((i) => i.path)),
    onClearSelection: () => onSelect([]),
    onSort: toggleSort,
    onResetCols: resetCols,
  };

  const handleEmptyContextMenu = (e: React.MouseEvent, clearSelection: boolean) => {
    e.preventDefault();
    e.stopPropagation();
    if (clearSelection) onSelect([]);
    onContextMenuItem(null, e, paneMeta);
  };

  return (
    <div
      data-sftp-pane={kind}
      onMouseEnter={onActivatePane}
      onFocusCapture={onActivatePane}
      onKeyDown={handleContainerKeyDown}
      className="relative flex min-h-0 min-w-0 flex-1 select-none flex-col bg-ct-surface"
    >
      <FileListHeader
        kind={kind}
        title={title}
        cwd={cwd}
        loading={loading}
        filter={filter}
        filterInputRef={filterInputRef}
        drives={drives}
        actions={actions}
        canGoBack={canGoBack}
        canGoForward={canGoForward}
        onChangeFilter={onChangeFilter}
        onNavigate={onNavigate}
        onBack={onBack}
        onForward={onForward}
        onUp={onUp}
        onHome={onHome}
        onRefresh={onRefresh}
        onRefreshDrives={onRefreshDrives}
        onNewFile={onNewFile}
        onNewFolder={onNewFolder}
        showHiddenFiles={showHiddenFiles}
        onToggleHiddenFiles={onToggleHiddenFiles}
        onContextMenu={(e) => onContextMenuItem(null, e, paneMeta)}
      />

      <div
        ref={tableWrapRef}
        tabIndex={0}
        style={{ scrollbarGutter: "stable" }}
        className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto outline-none"
        onClick={(e) => {
          if (e.target === e.currentTarget && !shouldSuppressRowClick?.()) onSelect([]);
        }}
        onContextMenu={(e) => {
          if (e.target !== e.currentTarget) return;
          handleEmptyContextMenu(e, true);
        }}
      >
        <table className="w-full table-fixed border-separate border-spacing-0 text-left text-xs">
          <FileColGroup widths={widths} showPerms={showPerms} />
          <FileTableHeader
            showPerms={showPerms}
            sortKey={sortKey}
            sortDir={sortDir}
            activeColDrag={activeColDrag}
            onToggleSort={toggleSort}
            onStartColDrag={startColDrag}
            onResetCols={resetCols}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onContextMenuColumns?.(e, paneMeta);
            }}
          />
          <tbody>
            {visibleItems.map((item, idx) => {
              const isSelected = selectedSet.has(item.path);
              const isDropTarget = !!(item.isDir && dropTargetDir && dropTargetDir === item.path);
              const isHidden = isItemHidden(item);
              const dimTextCls = isHidden ? (isSelected ? "opacity-75" : "opacity-50") : "";
              const dimMetaCls = isHidden ? "opacity-50" : "";
              return (
                <tr
                  key={item.path}
                  data-path={item.path}
                  data-hidden={isHidden ? "true" : undefined}
                  {...(item.isDir
                    ? {
                        "data-sftp-dir-row": "true",
                        "data-sftp-dir-path": item.path,
                        "data-sftp-dir-name": item.name,
                      }
                    : {})}
                  onPointerDown={(e) => {
                    onStartRowDrag?.(item, isSelected ? selected : [item.path], e);
                  }}
                  onMouseDown={(e) => {
                    if (e.detail > 1) {
                      e.preventDefault();
                    }
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (e.detail >= 2 && item.isDir) {
                      onNavigate(item.path);
                      return;
                    }
                    if (!shouldSuppressRowClick?.()) handleRowClick(item, idx, e);
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    if (item.isDir) onNavigate(item.path);
                    else (onDoubleClickFile ?? onOpenFile)?.(item);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!isSelected) onSelect([item.path]);
                    onContextMenuItem(item, e, paneMeta);
                  }}
                  className={`cursor-pointer select-none transition-colors duration-100 ${
                    isDropTarget
                      ? "ring-2 ring-inset ring-ct-accent bg-ct-accent-soft-hover text-ct-fg"
                      : isSelected
                        ? "bg-ct-accent-soft text-ct-fg"
                        : "text-ct-fg-secondary hover:bg-ct-hover"
                  }`}
                >
                  <td className="border-b border-ct-border-subtle px-3 py-1.5">
                    <div className={`flex min-w-0 items-center gap-2 ${dimTextCls}`}>
                      {item.isDir ? (
                        <Folder className="h-3.5 w-3.5 shrink-0 text-ct-warning-fg" />
                      ) : item.isSymlink ? (
                        <FileSymlink className="h-3.5 w-3.5 shrink-0 text-ct-accent-fg" />
                      ) : (
                        <File className="h-3.5 w-3.5 shrink-0 text-ct-fg-muted" />
                      )}
                      <span className="truncate">{sanitizeTooltipText(item.name)}</span>
                    </div>
                  </td>
                  <td className="border-b border-ct-border-subtle px-2.5 py-1.5 text-right font-mono text-[11px] text-ct-fg-muted">
                    <div className={`truncate ${dimMetaCls}`}>{item.isDir ? "-" : fmtSize(item.size)}</div>
                  </td>
                  <td className="border-b border-ct-border-subtle px-2.5 py-1.5 font-mono text-[11px] text-ct-fg-muted">
                    <div className={`truncate ${dimMetaCls}`}>{fmtTime(item.mtimeMs)}</div>
                  </td>
                  {showPerms && (
                    <td className="border-b border-ct-border-subtle px-2.5 py-1.5 font-mono text-[11px] text-ct-fg-muted">
                      <div className={`truncate ${dimMetaCls}`}>
                        {item.perms || "-"}
                        {item.mode != null && (
                          <span className="ml-1 text-ct-fg-subtle">({fmtMode(item.mode)})</span>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>

        {loading && visibleItems.length === 0 && (
          <div
            onContextMenu={(e) => handleEmptyContextMenu(e, true)}
            className="flex h-36 flex-col items-center justify-center gap-2.5 text-xs text-ct-fg-muted"
          >
            <RefreshCw className="h-5 w-5 animate-spin text-ct-accent-fg" />
            <span>{emptyMessage || t("common.loading")}</span>
          </div>
        )}

        {!loading && visibleItems.length === 0 && (
          <div
            onContextMenu={(e) => handleEmptyContextMenu(e, true)}
            className="flex h-32 items-center justify-center text-xs text-ct-fg-subtle"
          >
            {emptyMessage || t("files.empty_dir")}
          </div>
        )}
      </div>

      {!hideFooter && (
        <div
          onContextMenu={(e) => handleEmptyContextMenu(e, false)}
          className="flex h-6 shrink-0 items-center justify-between border-t border-ct-border bg-ct-panel px-3 text-[11px] text-ct-fg-muted"
        >
          <span>{t("files.items_count", { count: visibleItems.length })}</span>
          {selected.length > 0 && (
            <span className="text-ct-accent-fg">{t("files.selected_count", { count: selected.length })}</span>
          )}
        </div>
      )}

      {dropActive && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center border-2 border-dashed border-ct-accent bg-ct-accent-soft">
          <div className="rounded-ct-sm border border-ct-accent-border bg-ct-elevated/95 px-4 py-2 text-xs font-medium text-ct-fg shadow-ct-popover">
            {dropLabel}
          </div>
        </div>
      )}
    </div>
  );
};
