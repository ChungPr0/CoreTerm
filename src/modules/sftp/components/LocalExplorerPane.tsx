import React, { useCallback, useEffect, useRef, useState } from "react";
import { LOCAL_HOST_ID, TOAST_COPY_MS } from "@/shared/defaults";
import { useI18n } from "@/shared/i18n";
import type { TerminalTabItem } from "@/shared/types/ipc";
import { useAlert, type ContextMenuEntry } from "@/shared/ui";
import { copyText } from "@/shared/utils/clipboard";
import { getEditableInput } from "@/shared/utils/editableTarget";
import { formatLocalizedError } from "@/shared/utils/formatError";
import { localParent } from "@/shared/utils/path";
import { useSettingsStore } from "@/modules/settings/useSettingsStore";
import { useTabsStore } from "@/modules/workspace";
import { localFsApi } from "../api/localFsApi";
import { toLocalItem } from "../hooks/fileListUtils";
import { useDirectoryBrowser } from "../hooks/useDirectoryBrowser";
import { useSftpMouseNav } from "../hooks/useSftpMouseNav";
import {
  buildColumnHeaderMenu,
  buildExplorerToolbarMenu,
  buildLocalExplorerMenu,
} from "../menus/sftpMenus";
import type { FileItem, LocalDriveDto } from "../types";
import { ExplorerStatusBar, ExplorerToolbar } from "./ExplorerChrome";
import { FileList, type FilePaneContextMeta } from "./FileList";
import { NameModal } from "./NameModal";

type LocalNamePrompt =
  | { kind: "mkdir" }
  | { kind: "newfile" }
  | { kind: "rename"; item: FileItem };

export interface LocalExplorerPaneProps {
  tab: TerminalTabItem;
  isActive?: boolean;
  isVisible: boolean;
  mode: "split" | "full";
  findToken?: number;
  onOpenInTerminal?: (localPath: string) => void;
  onOpenExplorerTab?: (cwd?: string) => void;
  onShowMenu: (x: number, y: number, items: ContextMenuEntry[]) => void;
  onConfirmDelete: (opts: {
    title: string;
    message: string;
    onConfirm: () => Promise<void>;
  }) => void;
  onModalChange?: (tabId: string, open: boolean) => void;
  onCloseSplit?: () => void;
  onOpenSettings?: () => void;
  onCloseTab?: () => void;
}

export const LocalExplorerPane: React.FC<LocalExplorerPaneProps> = ({
  tab,
  isActive = true,
  isVisible,
  mode,
  findToken = 0,
  onOpenInTerminal,
  onOpenExplorerTab,
  onShowMenu,
  onConfirmDelete,
  onModalChange,
  onCloseSplit,
  onOpenSettings,
  onCloseTab,
}) => {
  const { t } = useI18n();
  const alert = useAlert();
  const sftpShowHiddenFiles = useSettingsStore((s) => s.settings.sftpShowHiddenFiles);
  const patchSettings = useSettingsStore((s) => s.patchSettings);

  const [drives, setDrives] = useState<LocalDriveDto[]>([]);
  const [nameModal, setNameModal] = useState<LocalNamePrompt | null>(null);

  const filterInputRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);
  const showLocalRef = useRef(true);
  const activePaneRef = useRef<"local" | "remote">("local");
  const modalOpenRef = useRef(false);
  const prevFindTokenRef = useRef(findToken);
  modalOpenRef.current = nameModal !== null;

  const notifyError = useCallback(
    (err: unknown) => alert.error(formatLocalizedError(err, t)),
    [alert, t]
  );

  const local = useDirectoryBrowser({
    parentPath: localParent,
    fetchDir: async (path) => {
      const res = await localFsApi.localListDir(path);
      return { path: res.path, items: res.entries.map(toLocalItem) };
    },
    onError: notifyError,
  });

  useEffect(() => {
    onModalChange?.(tab.tabId, nameModal !== null);
  }, [nameModal, onModalChange, tab.tabId]);

  useEffect(() => {
    mountedRef.current = true;
    void Promise.all([
      localFsApi.localListDrives().catch(() => [] as LocalDriveDto[]),
      localFsApi.localHomeDir().catch(() => ""),
    ]).then(async ([loadedDrives, homeDir]) => {
      if (!mountedRef.current) return;
      setDrives(loadedDrives);
      if (homeDir) local.setHomeDir(homeDir);
      const fallback = homeDir || loadedDrives[0]?.path || "";
      const initial = tab.initialCwd?.trim() || fallback;
      if (!initial) return;
      const probe =
        initial !== fallback
          ? await localFsApi
              .localListDir(initial)
              .then(() => initial)
              .catch(() => fallback)
          : initial;
      if (mountedRef.current && probe) {
        await local.loadDir(probe, () => !mountedRef.current);
      }
    });
    return () => {
      mountedRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (mode === "full" && local.cwd) {
      useTabsStore.getState().setExplorerCwd(tab.tabId, local.cwd);
    }
  }, [local.cwd, mode, tab.tabId]);

  const localRefreshSeq = useTabsStore((s) => s.sftpRefreshSeqByHost.local ?? 0);
  const prevRefreshRef = useRef(localRefreshSeq);
  useEffect(() => {
    if (localRefreshSeq > prevRefreshRef.current) {
      prevRefreshRef.current = localRefreshSeq;
      local.refresh();
    }
  }, [local, localRefreshSeq]);

  const focusFilter = useCallback(() => {
    window.requestAnimationFrame(() => {
      filterInputRef.current?.focus();
      filterInputRef.current?.select();
    });
  }, []);

  useEffect(() => {
    if (findToken > prevFindTokenRef.current) {
      prevFindTokenRef.current = findToken;
      focusFilter();
    }
  }, [findToken, focusFilter]);

  useEffect(() => {
    if (!isActive || mode !== "full") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (modalOpenRef.current) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        e.stopPropagation();
        focusFilter();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [focusFilter, isActive, mode]);

  useSftpMouseNav({
    isVisible,
    modalOpenRef,
    showLocalRef,
    activePaneRef,
    onNavigate: (_kind, delta) => local.goHistory(delta),
  });

  const refreshDrives = useCallback(async () => {
    const next = await localFsApi.localListDrives().catch(() => [] as LocalDriveDto[]);
    if (mountedRef.current) setDrives(next);
    return next;
  }, []);

  const refreshExplorer = useCallback(async () => {
    const nextDrives = await refreshDrives();
    if (!mountedRef.current) return;
    const curCwd = local.cwdRef.current;
    if (curCwd && nextDrives.length > 0) {
      const curDrive = nextDrives.find(
        (d) =>
          curCwd.toLowerCase().startsWith(d.path.toLowerCase()) ||
          `${curCwd.toLowerCase().replace(/[\\/]+$/, "")}\\` === d.path.toLowerCase()
      );
      if (!curDrive) {
        const fallback = local.homeRef.current || nextDrives[0].path;
        if (fallback) await local.loadDir(fallback, () => !mountedRef.current);
        return;
      }
    }
    local.refresh();
  }, [local, refreshDrives]);

  const toggleHiddenFiles = useCallback(() => {
    patchSettings({ sftpShowHiddenFiles: !sftpShowHiddenFiles });
  }, [patchSettings, sftpShowHiddenFiles]);

  const openFileInEditor = useCallback(
    (path: string, name: string) => {
      useTabsStore.getState().openEditorTab(
        {
          kind: "local",
          path,
          name,
          hostLabel: t("sftp.local_pane"),
        },
        LOCAL_HOST_ID
      );
    },
    [t]
  );

  const handleOpenFile = useCallback(
    (item: FileItem) => {
      if (!item.isDir) openFileInEditor(item.path, item.name);
    },
    [openFileInEditor]
  );

  const handleCopyPath = useCallback(
    (path: string) => void copyText(path).then(() => alert.info(t("sftp.copied"), TOAST_COPY_MS)),
    [alert, t]
  );

  const requestDelete = useCallback(
    (paths: string[]) => {
      if (paths.length === 0) return;
      onConfirmDelete({
        title: t("sftp.delete_confirm_title"),
        message: t("sftp.delete_confirm_message", { count: paths.length }),
        onConfirm: async () => {
          await localFsApi.localDelete(paths);
          local.refresh();
        },
      });
    },
    [local, onConfirmDelete, t]
  );

  const handleNameSubmit = useCallback(
    async (name: string) => {
      if (!nameModal) return;
      if (nameModal.kind === "newfile") {
        const createdPath = await localFsApi.localCreateFile(local.cwd, name);
        local.refresh([name]);
        setNameModal(null);
        openFileInEditor(createdPath, name);
        return;
      }
      if (nameModal.kind === "mkdir") {
        await localFsApi.localCreateDir(local.cwd, name);
        local.refresh([name]);
      } else {
        await localFsApi.localRename(nameModal.item.path, name);
        local.refresh([name]);
      }
      setNameModal(null);
    },
    [local, nameModal, openFileInEditor]
  );

  const handleCloseSurface = mode === "split" ? onCloseSplit : onCloseTab;

  const openChromeMenu = (e: React.MouseEvent) => {
    if (
      getEditableInput(e.target) ||
      (e.target as HTMLElement | null)?.closest?.("[data-modal-root='true']")
    ) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    onShowMenu(
      e.clientX,
      e.clientY,
      buildExplorerToolbarMenu({
        t,
        mode,
        cwd: local.cwd,
        showHiddenFiles: sftpShowHiddenFiles,
        onRefresh: () => void refreshExplorer(),
        onToggleHiddenFiles: toggleHiddenFiles,
        onFocusFilter: focusFilter,
        onCopyPath: handleCopyPath,
        onOpenInTerminal,
        onOpenExplorerTab: onOpenExplorerTab ? () => onOpenExplorerTab(local.cwd) : undefined,
        onOpenSettings,
        onClose: handleCloseSurface,
      })
    );
  };

  return (
    <div
      onContextMenu={openChromeMenu}
      className="relative flex h-full min-h-0 flex-1 select-none flex-col bg-ct-panel text-[#c9d1d9]"
    >
      <ExplorerToolbar
        mode={mode}
        cwd={local.cwd}
        onOpenInTerminal={onOpenInTerminal}
        onOpenExplorerTab={onOpenExplorerTab ? () => onOpenExplorerTab(local.cwd) : undefined}
        onCloseSplit={onCloseSplit}
        onContextMenu={openChromeMenu}
      />

      <FileList
        kind="local"
        title={t("sftp.local_pane")}
        cwd={local.cwd}
        items={local.items}
        loading={local.loading}
        selected={local.selected}
        showHiddenFiles={sftpShowHiddenFiles}
        hideFooter
        filter={local.filter}
        filterInputRef={filterInputRef}
        drives={drives}
        canGoBack={local.canGoBack}
        canGoForward={local.canGoForward}
        onBack={() => local.goHistory(-1)}
        onForward={() => local.goHistory(1)}
        onChangeFilter={local.setFilter}
        onSelect={local.setSelected}
        onNavigate={(p) => void local.loadDir(p)}
        onOpenFile={handleOpenFile}
        onDoubleClickFile={handleOpenFile}
        onUp={local.goUp}
        onHome={local.goHome}
        onRefresh={() => void refreshExplorer()}
        onRefreshDrives={() => void refreshDrives()}
        onNewFile={() => setNameModal({ kind: "newfile" })}
        onNewFolder={() => setNameModal({ kind: "mkdir" })}
        onRenameItem={(it) => setNameModal({ kind: "rename", item: it })}
        onDeletePaths={requestDelete}
        onContextMenuItem={(item, e, meta: FilePaneContextMeta) => {
          onShowMenu(
            e.clientX,
            e.clientY,
            buildLocalExplorerMenu({
              mode,
              cwd: local.cwd,
              item,
              selected: local.selected,
              hasItems: meta.hasItems,
              t,
              onOpenDir: (p) => void local.loadDir(p),
              onEditFile: handleOpenFile,
              onNewFile: () => setNameModal({ kind: "newfile" }),
              onNewFolder: () => setNameModal({ kind: "mkdir" }),
              onRename: (it) => setNameModal({ kind: "rename", item: it }),
              onCopyPath: handleCopyPath,
              onSelectAll: meta.onSelectAll,
              onClearSelection: meta.onClearSelection,
              onOpenInTerminal,
              onOpenExplorerTab: onOpenExplorerTab
                ? () => onOpenExplorerTab(local.cwd)
                : undefined,
              onDelete: requestDelete,
              onRefresh: () => void refreshExplorer(),
              onOpenSettings,
              onClose: handleCloseSurface,
            })
          );
        }}
        onContextMenuColumns={(e, meta: FilePaneContextMeta) => {
          onShowMenu(
            e.clientX,
            e.clientY,
            buildColumnHeaderMenu({
              kind: "local",
              connected: true,
              sortKey: meta.sortKey,
              sortDir: meta.sortDir,
              t,
              onSort: meta.onSort,
              onResetCols: meta.onResetCols,
              onRefresh: () => void refreshExplorer(),
            })
          );
        }}
      />

      <ExplorerStatusBar
        cwd={local.cwd}
        items={local.items}
        selected={local.selected}
        showHiddenFiles={sftpShowHiddenFiles}
        onToggleHiddenFiles={toggleHiddenFiles}
        onContextMenu={openChromeMenu}
      />

      <NameModal
        isOpen={nameModal !== null}
        kind={nameModal?.kind ?? "mkdir"}
        title={
          nameModal?.kind === "rename"
            ? t("sftp.modal_rename_title")
            : nameModal?.kind === "newfile"
              ? t("sftp.modal_new_file_title")
              : t("sftp.modal_new_folder_title")
        }
        subTitle={
          nameModal?.kind === "rename"
            ? t("sftp.modal_rename_sub", { name: nameModal.item.name })
            : nameModal?.kind === "newfile"
              ? t("sftp.modal_new_file_sub")
              : t("sftp.modal_new_folder_sub")
        }
        label={
          nameModal?.kind === "rename"
            ? t("sftp.modal_rename_label")
            : nameModal?.kind === "newfile"
              ? t("sftp.modal_new_file_label")
              : t("sftp.modal_new_folder_label")
        }
        initialValue={nameModal?.kind === "rename" ? nameModal.item.name : ""}
        confirmLabel={t("sftp.modal_confirm")}
        onCancel={() => setNameModal(null)}
        onSubmit={handleNameSubmit}
      />
    </div>
  );
};
