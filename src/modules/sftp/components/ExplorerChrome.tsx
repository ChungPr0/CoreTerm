import React, { useMemo } from "react";
import { FolderOpen, Terminal, X } from "lucide-react";
import { useI18n } from "@/shared/i18n";
import { Button, IconButton } from "@/shared/ui";
import { fmtSize } from "@/shared/utils/formatters";
import type { FileItem } from "../types";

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
  const headerTitle = `${t("explorer.title")} — ${t("sftp.local_pane")}`;

  return (
    <div
      onContextMenu={onContextMenu}
      className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-[#21262d] bg-[#161b22] px-3 select-none"
    >
      <div
        className="flex min-w-0 flex-1 items-center gap-2 text-xs"
        data-tooltip={headerTitle}
        data-tooltip-placement="bottom"
      >
        <span
          className="h-2 w-2 shrink-0 rounded-full bg-sky-400"
          data-tooltip={t("sftp.local_pane")}
          data-tooltip-placement="bottom"
        />
        <span className="truncate font-semibold text-[#e6edf3]">{headerTitle}</span>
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
            leftIcon={<Terminal className="h-3.5 w-3.5 text-emerald-400" />}
          >
            {t("sftp.open_in_terminal")}
          </Button>
        )}

        {mode === "split" && onOpenExplorerTab && (
          <IconButton
            size="xs"
            onClick={onOpenExplorerTab}
            title={t("ctx.explorer_open_tab")}
            icon={<FolderOpen className="h-3.5 w-3.5 text-sky-400" />}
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
  onToggleHiddenFiles: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
}

export const ExplorerStatusBar: React.FC<ExplorerStatusBarProps> = ({
  cwd,
  items,
  selected,
  showHiddenFiles,
  onToggleHiddenFiles,
  onContextMenu,
}) => {
  const { t } = useI18n();

  const stats = useMemo(() => {
    const visible = showHiddenFiles ? items : items.filter((it) => !it.name.startsWith("."));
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
      className="flex h-7 shrink-0 items-center justify-between gap-2 border-t border-[#21262d] bg-[#161b22] px-3 text-[11px] text-[#8b949e] select-none overflow-hidden"
    >
      <div className="flex min-w-0 items-center gap-1.5">
        <span className="shrink-0 px-1 tabular-nums">
          {t("explorer.status_items", { dirs: stats.dirCount, files: stats.fileCount })}
        </span>

        <div className="h-3 w-px shrink-0 bg-[#21262d]" />

        {selected.length > 0 ? (
          <span className="shrink-0 px-1 tabular-nums text-[#58a6ff]">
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
            <div className="h-3 w-px shrink-0 bg-[#21262d]" />
            <span className="truncate px-1 text-[#c9d1d9]">
              {stats.singleSelected.name}
              {stats.singleSelected.isReadonly ? ` · ${t("editor.lock_readonly")}` : ""}
            </span>
          </>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          variant="ghost"
          size="xs"
          tabIndex={-1}
          onClick={onToggleHiddenFiles}
          title={t("settings.sftp_show_hidden_desc")}
          className="h-5 shrink-0 px-1.5 font-normal text-slate-400 hover:text-slate-100"
        >
          {`${t("explorer.hidden_label")}: ${showHiddenFiles ? t("ctx.state_on") : t("ctx.state_off")}`}
        </Button>

        <div className="h-3 w-px shrink-0 bg-slate-800" />

        <span className="min-w-[44px] shrink-0 text-center font-mono">
          {stats.driveLabel || t("sftp.local_pane")}
        </span>
      </div>
    </div>
  );
};
