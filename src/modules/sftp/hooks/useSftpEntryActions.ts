import { useCallback, useEffect, useRef, useState } from "react";
import { TOAST_COPY_MS } from "@/shared/defaults";
import { useI18n } from "@/shared/i18n";
import type { TerminalTabItem } from "@/shared/types/ipc";
import { useAlert } from "@/shared/ui";
import { copyText } from "@/shared/utils/clipboard";
import {
  localFsApi,
  toggleUnixHiddenName,
  type DirectoryBrowser,
} from "@/modules/files";
import { useTabsStore } from "@/modules/workspace";
import { isSftpPermissionDeniedError, isSudoCancelledError } from "@/shared/utils/formatError";
import { sftpApi } from "../api/sftpApi";
import type { NamePromptState } from "../components/SftpOverlays";
import type { SftpActionSudoPrompt } from "../components/SudoTransferModal";
import type { FileItem, SftpConnectionState } from "../types";

interface UseSftpEntryActionsOpts {
  tab: TerminalTabItem;
  hostLabel: string;
  connStateRef: React.MutableRefObject<SftpConnectionState>;
  showLocalRef: React.MutableRefObject<boolean>;
  remote: DirectoryBrowser;
  local: DirectoryBrowser;
  notifyError: (err: unknown) => void;
  onRequestSudoPrompt?: (prompt: SftpActionSudoPrompt) => void;
  onConfirmDelete: (opts: {
    title: string;
    message: string;
    onConfirm: () => Promise<void>;
  }) => void;
}

export function useSftpEntryActions({
  tab,
  hostLabel,
  connStateRef,
  showLocalRef,
  remote,
  local,
  notifyError,
  onRequestSudoPrompt,
  onConfirmDelete,
}: UseSftpEntryActionsOpts) {
  const { t } = useI18n();
  const alert = useAlert();

  const [nameModal, setNameModal] = useState<NamePromptState | null>(null);
  const [chmodItem, setChmodItem] = useState<FileItem | null>(null);

  const remoteRefreshSeq = useTabsStore((s) => s.sftpRefreshSeqByHost[tab.hostId] ?? 0);
  const localRefreshSeq = useTabsStore((s) => s.sftpRefreshSeqByHost.local ?? 0);
  const prevRemoteRefreshRef = useRef(remoteRefreshSeq);
  const prevLocalRefreshRef = useRef(localRefreshSeq);

  useEffect(() => {
    if (remoteRefreshSeq > prevRemoteRefreshRef.current) {
      prevRemoteRefreshRef.current = remoteRefreshSeq;
      if (connStateRef.current === "CONNECTED") remote.refresh();
    }
  }, [connStateRef, remote, remoteRefreshSeq]);

  useEffect(() => {
    if (localRefreshSeq > prevLocalRefreshRef.current) {
      prevLocalRefreshRef.current = localRefreshSeq;
      if (showLocalRef.current) local.refresh();
    }
  }, [local, localRefreshSeq, showLocalRef]);

  const handleCopyPath = useCallback(
    (path: string) => void copyText(path).then(() => alert.info(t("files.copied"), TOAST_COPY_MS)),
    [alert, t]
  );

  const runWithSudoFallback = useCallback(
    async (
      run: (useSudo: boolean) => Promise<void>,
      meta: { description: string; targetPath?: string }
    ): Promise<boolean> => {
      try {
        await run(false);
        return true;
      } catch (err) {
        if (isSftpPermissionDeniedError(err) && onRequestSudoPrompt) {
          onRequestSudoPrompt({
            title: t("sftp.sudo_prompt_title"),
            description: meta.description,
            targetPath: meta.targetPath,
            onConfirm: async () => {
              try {
                await run(true);
              } catch (retryErr) {
                if (!isSudoCancelledError(retryErr)) {
                  notifyError(retryErr);
                }
              }
            },
          });
          return false;
        }
        throw err;
      }
    },
    [notifyError, onRequestSudoPrompt, t]
  );

  const requestDelete = useCallback(
    (targetKind: "local" | "remote", paths: string[]) => {
      if (
        paths.length === 0 ||
        (targetKind === "remote" && connStateRef.current !== "CONNECTED")
      ) {
        return;
      }
      onConfirmDelete({
        title: t("files.delete_confirm_title"),
        message: t("files.delete_confirm_message", { count: paths.length }),
        onConfirm: async () => {
          if (targetKind === "remote") {
            await runWithSudoFallback(
              async (useSudo) => {
                await sftpApi.sftpDelete(tab.tabId, paths, useSudo);
                remote.refresh();
              },
              {
                description: t("sftp.sudo_delete_desc", { count: paths.length }),
                targetPath: paths.length === 1 ? paths[0] : `${paths[0]} (+${paths.length - 1})`,
              }
            );
          } else {
            await localFsApi.localDelete(paths);
            local.refresh();
          }
        },
      });
    },
    [connStateRef, local, onConfirmDelete, remote, runWithSudoFallback, t, tab.tabId]
  );

  const openFileInTab = useCallback(
    (kind: "local" | "remote", path: string, name: string, initialSudo = false) => {
      if (kind === "remote" && connStateRef.current !== "CONNECTED") return;
      useTabsStore.getState().openEditorTab(
        {
          kind,
          path,
          name,
          hostLabel: kind === "remote" ? hostLabel : t("files.local_pane"),
          initialSudo: kind === "remote" && initialSudo ? true : undefined,
        },
        tab.hostId,
        kind === "remote"
          ? {
              canAutoReconnect: tab.canAutoReconnect,
              autoReconnect: tab.autoReconnect,
              reconnectIntervalSec: tab.reconnectIntervalSec,
            }
          : undefined
      );
    },
    [
      connStateRef,
      hostLabel,
      t,
      tab.autoReconnect,
      tab.canAutoReconnect,
      tab.hostId,
      tab.reconnectIntervalSec,
    ]
  );

  const handleOpenFile = useCallback(
    (kind: "local" | "remote", item: FileItem) => {
      if (item.isDir) return;
      openFileInTab(kind, item.path, item.name);
    },
    [openFileInTab]
  );

  const handleNameSubmit = useCallback(
    async (name: string) => {
      if (!nameModal) return;
      if (nameModal.kind === "newfile") {
        if (nameModal.targetKind === "remote") {
          const parentDir = remote.cwd;
          await runWithSudoFallback(
            async (useSudo) => {
              const createdPath = await sftpApi.sftpCreateFile(tab.tabId, parentDir, name, useSudo);
              remote.refresh([name]);
              openFileInTab("remote", createdPath, name, useSudo);
            },
            {
              description: t("sftp.sudo_create_file_desc"),
              targetPath: `${parentDir.replace(/\/+$/, "")}/${name}`,
            }
          );
          setNameModal(null);
          return;
        }
        const createdPath = await localFsApi.localCreateFile(local.cwd, name);
        local.refresh([name]);
        setNameModal(null);
        openFileInTab("local", createdPath, name);
        return;
      }
      if (nameModal.kind === "mkdir") {
        if (nameModal.targetKind === "remote") {
          const parentDir = remote.cwd;
          await runWithSudoFallback(
            async (useSudo) => {
              await sftpApi.sftpCreateDir(tab.tabId, parentDir, name, useSudo);
              remote.refresh([name]);
            },
            {
              description: t("sftp.sudo_create_dir_desc"),
              targetPath: `${parentDir.replace(/\/+$/, "")}/${name}`,
            }
          );
        } else {
          await localFsApi.localCreateDir(local.cwd, name);
          local.refresh([name]);
        }
      } else if (nameModal.targetKind === "remote") {
        const oldPath = nameModal.item.path;
        await runWithSudoFallback(
          async (useSudo) => {
            await sftpApi.sftpRename(tab.tabId, oldPath, name, useSudo);
            remote.refresh([name]);
          },
          {
            description: t("sftp.sudo_rename_desc"),
            targetPath: oldPath,
          }
        );
      } else {
        await localFsApi.localRename(nameModal.item.path, name);
        local.refresh([name]);
      }
      setNameModal(null);
    },
    [local, nameModal, openFileInTab, remote, runWithSudoFallback, t, tab.tabId]
  );

  const handleConfirmChmod = useCallback(
    async (nextMode: number) => {
      if (!chmodItem) return;
      const targetPath = chmodItem.path;
      try {
        await runWithSudoFallback(
          async (useSudo) => {
            await sftpApi.sftpChmod(tab.tabId, targetPath, nextMode, useSudo);
            remote.refresh();
          },
          {
            description: t("sftp.sudo_chmod_desc"),
            targetPath,
          }
        );
      } catch (err) {
        notifyError(err);
      }
    },
    [chmodItem, notifyError, remote, runWithSudoFallback, t, tab.tabId]
  );

  const handleSetHidden = useCallback(
    async (
      targetKind: "local" | "remote",
      targetItems: FileItem[],
      hidden: boolean,
      showHiddenFiles: boolean
    ) => {
      if (
        targetItems.length === 0 ||
        (targetKind === "remote" && connStateRef.current !== "CONNECTED")
      ) {
        return;
      }
      const keepSelection = !hidden || showHiddenFiles;
      if (targetKind === "local") {
        try {
          const updatedPaths = await localFsApi.localSetHidden(
            targetItems.map((it) => it.path),
            hidden
          );
          local.refresh(keepSelection ? updatedPaths : undefined);
        } catch (err) {
          notifyError(err);
        }
        return;
      }

      const executeRenameBatch = async (useSudo: boolean) => {
        const renamedPaths: string[] = [];
        try {
          for (const item of targetItems) {
            const nextName = toggleUnixHiddenName(item.name, hidden);
            if (!nextName) {
              renamedPaths.push(item.path);
              continue;
            }
            const nextPath = await sftpApi.sftpRename(tab.tabId, item.path, nextName, useSudo);
            renamedPaths.push(nextPath);
          }
        } finally {
          remote.refresh(keepSelection && renamedPaths.length > 0 ? renamedPaths : undefined);
        }
      };

      try {
        await runWithSudoFallback(executeRenameBatch, {
          description: t("sftp.sudo_rename_desc"),
          targetPath: targetItems[0]?.path,
        });
      } catch (err) {
        notifyError(err);
      }
    },
    [connStateRef, local, notifyError, remote, runWithSudoFallback, t, tab.tabId]
  );

  return {
    nameModal,
    setNameModal,
    chmodItem,
    setChmodItem,
    handleCopyPath,
    requestDelete,
    handleOpenFile,
    handleNameSubmit,
    handleConfirmChmod,
    handleSetHidden,
  };
}
