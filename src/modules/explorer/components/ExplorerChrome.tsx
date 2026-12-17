import React, { useMemo } from "react";
import { FolderOpen, Terminal, X } from "lucide-react";
import { isItemHidden, type FileItem } from "@/modules/files";
import { useI18n } from "@/shared/i18n";
import { Button, IconButton } from "@/shared/ui";
import { fmtSize } from "@/shared/utils/formatters";

interface ExplorerToolbarProps {
  mode: "split" | "full";
  cwd: string;
  onOpenInTerminal?: (localPath: string) => void;
  onOpenExplorerTab?: () => void;
  onCloseSplit?: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
}

export const ExplorerToolbar: React.FC<ExplorerToolbarProps> = ({
  mode,
  cwd,
  onOpenInTerminal,
  onOpenExplorerTab,
  onCloseSplit,
  onContextMenu,
}) => {
  const { t } = useI18n();
  const headerTitle = `${t("explorer.title")} — ${t("files.local_pane")}`;

  return (
    <div
      onContextMenu={onContextMenu}
      className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-ct-border bg-ct-panel px-3 select-none"
    >
      <div
        className="flex min-w-0 flex-1 items-center gap-2 text-xs"
        data-tooltip={headerTitle}
        data-tooltip-placement="bottom"
      >
        <span
          className="h-2 w-2 shrink-0 rounded-full bg-ct-accent"
          data-tooltip={t("files.local_pane")}
          data-tooltip-placement="bottom"
        />
        <span className="truncate font-semibold text-ct-fg">{headerTitle}</span>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {onOpenInTerminal && (
          <Button
            variant="outline"
            size="xs"
            tabIndex={-1}
            disabled={!cwd}
            onClick={() => onOpenInTerminal(cwd)}
            title={
              mode === "split"
                ? t("explorer.open_in_terminal_split")
                : t("explorer.open_in_terminal_tab")
            }
            leftIcon={<Terminal className="h-3.5 w-3.5 text-ct-success-fg" />}
          >
            {t("files.open_in_terminal")}
          </Button>
        )}

        {mode === "split" && onOpenExplorerTab && (
          <IconButton
            size="xs"
            onClick={onOpenExplorerTab}
            title={t("ctx.explorer_open_tab")}
            icon={<FolderOpen className="h-3.5 w-3.5 text-ct-accent-fg" />}
          />
        )}

        {mode === "split" && onCloseSplit && (
          <IconButton
            size="xs"
            onClick={onCloseSplit}
            title={t("common.close")}
            icon={<X className="h-3.5 w-3.5" />}
          />
        )}
      </div>
    </div>
  );
};

interface ExplorerStatusBarProps {
  cwd: string;
  items: FileItem[];
  selected: string[];
  showHiddenFiles: boolean;
  onContextMenu?: (e: React.MouseEvent) => void;
}

export const ExplorerStatusBar: React.FC<ExplorerStatusBarProps> = ({
  cwd,
  items,
  selected,
  showHiddenFiles,
  onContextMenu,
}) => {
  const { t } = useI18n();

  const stats = useMemo(() => {
    const visible = showHiddenFiles ? items : items.filter((it) => !isItemHidden(it));
    let dirCount = 0;
    let fileCount = 0;
    let totalBytes = 0;
    let selectedBytes = 0;
    const selSet = new Set(selected);
    let singleSelected: FileItem | null = null;

    for (const it of visible) {
      if (it.isDir) dirCount += 1;
      else {
        fileCount += 1;
        totalBytes += it.size;
      }
      if (selSet.has(it.path)) {
        if (!it.isDir) selectedBytes += it.size;
        if (selected.length === 1) singleSelected = it;
      }
    }

    const driveMatch = cwd.match(/^([a-zA-Z]:)/);
    return {
      dirCount,
      fileCount,
      totalBytes,
      selectedBytes,
      singleSelected,
      driveLabel: driveMatch ? `${driveMatch[1].toUpperCase()}\\` : "",
    };
  }, [cwd, items, selected, showHiddenFiles]);

  return (
    <div
      onContextMenu={onContextMenu}
      className="flex h-7 shrink-0 items-center justify-between gap-2 border-t border-ct-border bg-ct-panel px-3 text-[11px] text-ct-fg-muted select-none overflow-hidden"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="shrink-0 px-1 tabular-nums">
          {t("explorer.status_items", { dirs: stats.dirCount, files: stats.fileCount })}
        </span>

        <div className="h-3 w-px shrink-0 bg-ct-border" />

        {selected.length > 0 ? (
          <span className="shrink-0 px-1 tabular-nums text-ct-accent-fg">
            {t("explorer.status_selected", {
              count: selected.length,
              size: fmtSize(stats.selectedBytes),
            })}
          </span>
        ) : (
          <span className="shrink-0 px-1 tabular-nums">{fmtSize(stats.totalBytes)}</span>
        )}

        {stats.singleSelected && (
          <>
            <div className="h-3 w-px shrink-0 bg-ct-border" />
            <span className="truncate px-1 text-ct-fg-secondary">
              {stats.singleSelected.name}
              {stats.singleSelected.isReadonly ? ` · ${t("editor.lock_readonly")}` : ""}
            </span>
          </>
        )}
      </div>

      <span className="min-w-[44px] shrink-0 text-center font-mono">
        {stats.driveLabel || t("files.local_pane")}
      </span>
    </div>
  );
};
