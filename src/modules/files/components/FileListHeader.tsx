import React, { useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  CornerLeftUp,
  Eye,
  EyeOff,
  FilePlus,
  FolderPlus,
  HardDrive,
  Home,
  RefreshCw,
  Search,
} from "lucide-react";
import { useI18n } from "@/shared/i18n";
import {
  BreadcrumbItem,
  Button,
  IconButton,
  Input,
  MenuItemButton,
  PopoverMenu,
} from "@/shared/ui";
import { getEditableInput } from "@/shared/utils/editableTarget";
import { splitLocalCrumbs, splitRemoteCrumbs } from "@/shared/utils/path";
import type { LocalDriveDto } from "../types";

interface FileListHeaderProps {
  kind: "local" | "remote";
  title?: string;
  cwd: string;
  loading: boolean;
  filter: string;
  filterInputRef?: React.Ref<HTMLInputElement>;
  drives?: LocalDriveDto[];
  actions?: React.ReactNode;
  canGoBack: boolean;
  canGoForward: boolean;
  onChangeFilter: (v: string) => void;
  onNavigate: (path: string) => void;
  onBack?: () => void;
  onForward?: () => void;
  onUp: () => void;
  onHome: () => void;
  onRefresh: () => void;
  onRefreshDrives?: () => void;
  onNewFile?: () => void;
  onNewFolder: () => void;
  showHiddenFiles?: boolean;
  onToggleHiddenFiles?: () => void;
  onContextMenu?: (e: React.MouseEvent) => void;
}

export const FileListHeader: React.FC<FileListHeaderProps> = ({
  kind,
  title,
  cwd,
  loading,
  filter,
  filterInputRef,
  drives,
  actions,
  canGoBack,
  canGoForward,
  onChangeFilter,
  onNavigate,
  onBack,
  onForward,
  onUp,
  onHome,
  onRefresh,
  onRefreshDrives,
  onNewFile,
  onNewFolder,
  showHiddenFiles = true,
  onToggleHiddenFiles,
  onContextMenu,
}) => {
  const { t } = useI18n();
  const [editingPath, setEditingPath] = useState(false);
  const [pathDraft, setPathDraft] = useState(cwd);
  const [driveMenuOpen, setDriveMenuOpen] = useState(false);
  const pathInputRef = useRef<HTMLInputElement>(null);
  const driveBtnRef = useRef<HTMLButtonElement>(null);

  const crumbs = kind === "local" ? splitLocalCrumbs(cwd) : splitRemoteCrumbs(cwd);
  const lowerCwd = cwd.toLowerCase();
  const activeDrive = drives?.find(
    (d) =>
      lowerCwd.startsWith(d.path.toLowerCase()) ||
      `${lowerCwd.replace(/\/+$/, "")}/` === d.path.toLowerCase()
  );
  const cwdWinDrive =
    kind === "remote"
      ? cwd.match(/^\/([a-zA-Z]:)(?:\/|$)/)?.[1]?.toUpperCase()
      : undefined;

  const badgeCls =
    kind === "remote"
      ? "border-ct-success-border bg-ct-success-soft text-ct-success-fg"
      : "border-ct-accent-border bg-ct-accent-soft text-ct-accent-fg";

  const openPathEditor = () => {
    setPathDraft(cwd);
    setEditingPath(true);
    window.setTimeout(() => {
      pathInputRef.current?.focus();
      pathInputRef.current?.select();
    }, 10);
  };

  const submitPathEditor = (e: React.FormEvent) => {
    e.preventDefault();
    const next = pathDraft.trim();
    setEditingPath(false);
    if (next && next !== cwd) onNavigate(next);
  };

  const handleBarContextMenu = (e: React.MouseEvent) => {
    if (getEditableInput(e.target) || !onContextMenu) return;
    e.preventDefault();
    e.stopPropagation();
    onContextMenu(e);
  };

  const driveLabel = activeDrive?.name ?? cwdWinDrive ?? drives?.[0]?.name ?? "";

  return (
    <>
      <div
        onContextMenu={handleBarContextMenu}
        className="flex shrink-0 flex-wrap items-center justify-between gap-1.5 border-b border-ct-border bg-ct-panel px-2.5 py-1.5"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          {title && (
            <span
              className={`inline-flex h-6 items-center rounded-ct-sm border px-2 text-[11px] font-medium whitespace-nowrap shrink-0 ${badgeCls}`}
            >
              {title}
            </span>
          )}

          {drives && drives.length > 0 && (
            <div className="relative shrink-0">
              <Button
                key={driveLabel}
                ref={driveBtnRef}
                variant="outline"
                size="xs"
                tabIndex={-1}
                onClick={() => {
                  onRefreshDrives?.();
                  setDriveMenuOpen((v) => !v);
                }}
                leftIcon={<HardDrive className="h-3 w-3 text-ct-fg-muted" />}
                rightIcon={<ChevronDown className="h-3 w-3 text-ct-fg-muted" />}
              >
                {driveLabel}
              </Button>

              <PopoverMenu
                isOpen={driveMenuOpen}
                onClose={() => setDriveMenuOpen(false)}
                anchorRef={driveBtnRef}
                className="absolute left-0 top-full z-40 mt-1 min-w-[140px] rounded-ct-md border border-ct-border bg-ct-elevated p-1 shadow-ct-popover"
              >
                {drives.map((d) => {
                  const selected = activeDrive?.path === d.path;
                  return (
                    <MenuItemButton
                      key={d.path}
                      compact
                      active={selected}
                      onClick={() => {
                        setDriveMenuOpen(false);
                        onNavigate(d.path);
                      }}
                      className="text-[11px]"
                    >
                      <span className="truncate font-mono">{d.name}</span>
                      {selected && <Check className="h-3 w-3 shrink-0" />}
                    </MenuItemButton>
                  );
                })}
              </PopoverMenu>
            </div>
          )}

          {onBack && (
            <IconButton
              disabled={!canGoBack}
              onMouseDown={(e) => e.preventDefault()}
              onClick={onBack}
              title={t("files.go_back")}
              size="sm"
              icon={<ArrowLeft className="h-3.5 w-3.5" />}
            />
          )}
          {onForward && (
            <IconButton
              disabled={!canGoForward}
              onMouseDown={(e) => e.preventDefault()}
              onClick={onForward}
              title={t("files.go_forward")}
              size="sm"
              icon={<ArrowRight className="h-3.5 w-3.5" />}
            />
          )}
          <IconButton
            onClick={onUp}
            title={t("files.go_up")}
            size="sm"
            icon={<CornerLeftUp className="h-3.5 w-3.5" />}
          />
          <IconButton
            onClick={onHome}
            title={t("files.home")}
            size="sm"
            icon={<Home className="h-3.5 w-3.5" />}
          />
          <IconButton
            loading={loading}
            onClick={onRefresh}
            title={t("files.refresh")}
            size="sm"
            icon={<RefreshCw className="h-3.5 w-3.5" />}
          />
          {onNewFile && (
            <IconButton
              onClick={onNewFile}
              title={t("files.new_file")}
              size="sm"
              icon={<FilePlus className="h-3.5 w-3.5" />}
            />
          )}
          <IconButton
            onClick={onNewFolder}
            title={t("files.new_folder")}
            size="sm"
            icon={<FolderPlus className="h-3.5 w-3.5" />}
          />
          {onToggleHiddenFiles && (
            <IconButton
              tone="accent"
              active={showHiddenFiles}
              onClick={onToggleHiddenFiles}
              title={
                showHiddenFiles
                  ? t("files.hide_hidden_items")
                  : t("files.show_hidden_items")
              }
              size="sm"
              icon={
                showHiddenFiles ? (
                  <Eye className="h-3.5 w-3.5" />
                ) : (
                  <EyeOff className="h-3.5 w-3.5" />
                )
              }
            />
          )}
        </div>

        {actions && <div className="flex items-center gap-1.5">{actions}</div>}
      </div>

      <div
        onContextMenu={handleBarContextMenu}
        className="flex h-[41px] shrink-0 min-w-0 items-center gap-2 border-b border-ct-border bg-ct-surface px-2.5"
      >
        {editingPath ? (
          <form
            noValidate
            onSubmit={submitPathEditor}
            className="flex h-7 min-w-0 flex-1 items-center"
          >
            <Input
              ref={pathInputRef}
              value={pathDraft}
              onChange={(e) => setPathDraft(e.target.value)}
              onBlur={() => setEditingPath(false)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.stopPropagation();
                  setEditingPath(false);
                }
              }}
              inputSize="sm"
              className="font-mono text-xs"
            />
          </form>
        ) : (
          <div
            onClick={(e) => {
              if (e.target === e.currentTarget) openPathEditor();
            }}
            onDoubleClick={openPathEditor}
            className="no-scrollbar flex h-7 min-w-0 flex-1 cursor-text items-center gap-0.5 overflow-x-auto rounded-ct-sm border border-ct-border bg-ct-input px-2 font-mono text-xs text-ct-fg-secondary"
          >
            {crumbs.map((c, idx) => (
              <React.Fragment key={c.path}>
                {idx > 0 && (
                  <ChevronRight className="h-3 w-3 shrink-0 text-ct-fg-subtle" />
                )}
                <BreadcrumbItem
                  active={idx === crumbs.length - 1}
                  onClick={() => onNavigate(c.path)}
                >
                  {c.label}
                </BreadcrumbItem>
              </React.Fragment>
            ))}
          </div>
        )}

        <div className="relative flex h-7 w-28 min-w-[76px] shrink items-center sm:w-36">
          <Input
            ref={filterInputRef}
            type="text"
            value={filter}
            onChange={(e) => onChangeFilter(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && filter) {
                e.stopPropagation();
                onChangeFilter("");
              }
            }}
            placeholder={t("files.filter_placeholder")}
            leftIcon={<Search className="h-3 w-3 text-ct-fg-subtle" />}
            inputSize="sm"
          />
        </div>
      </div>
    </>
  );
};
