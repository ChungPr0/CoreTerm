import { useCallback } from "react";
import { localFsApi } from "../api/localFsApi";
import type { FileItem } from "../types";
import type { DirectoryBrowser } from "./useDirectoryBrowser";

interface UseLocalFsActionsOpts {
  local: DirectoryBrowser;
  notifyError: (err: unknown) => void;
  t: (key: string, params?: Record<string, string | number>) => string;
  onConfirmDelete: (opts: {
    title: string;
    message: string;
    onConfirm: () => Promise<void>;
  }) => void;
  onOpenCreatedFile?: (path: string, name: string) => void;
}

export function useLocalFsActions({
  local,
  notifyError,
  t,
  onConfirmDelete,
  onOpenCreatedFile,
}: UseLocalFsActionsOpts) {
  const deleteLocalPaths = useCallback(
    async (paths: string[]) => {
      await localFsApi.localDelete(paths);
      local.refresh();
    },
    [local]
  );

  const requestLocalDelete = useCallback(
    (paths: string[]) => {
      if (paths.length === 0) return;
      onConfirmDelete({
        title: t("files.delete_confirm_title"),
        message: t("files.delete_confirm_message", { count: paths.length }),
        onConfirm: () => deleteLocalPaths(paths),
      });
    },
    [deleteLocalPaths, onConfirmDelete, t]
  );

  const setLocalHidden = useCallback(
    async (targetItems: FileItem[], hidden: boolean, showHiddenFiles: boolean) => {
      if (targetItems.length === 0) return;
      try {
        const updatedPaths = await localFsApi.localSetHidden(
          targetItems.map((it) => it.path),
          hidden
        );
        local.refresh(!hidden || showHiddenFiles ? updatedPaths : undefined);
      } catch (err) {
        notifyError(err);
      }
    },
    [local, notifyError]
  );

  const submitLocalNameAction = useCallback(
    async (
      action:
        | { kind: "newfile" }
        | { kind: "mkdir" }
        | { kind: "rename"; item: FileItem },
      name: string
    ) => {
      if (action.kind === "newfile") {
        const createdPath = await localFsApi.localCreateFile(local.cwd, name);
        local.refresh([name]);
        onOpenCreatedFile?.(createdPath, name);
        return;
      }
      if (action.kind === "mkdir") {
        await localFsApi.localCreateDir(local.cwd, name);
      } else {
        await localFsApi.localRename(action.item.path, name);
      }
      local.refresh([name]);
    },
    [local, onOpenCreatedFile]
  );

  return {
    deleteLocalPaths,
    requestLocalDelete,
    setLocalHidden,
    submitLocalNameAction,
  };
}
