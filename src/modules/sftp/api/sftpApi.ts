import {
  EVENT_SFTP_AUTH_PROMPT,
  EVENT_SFTP_HOST_KEY_PROMPT,
  EVENT_SFTP_STATUS,
  EVENT_SFTP_TRANSFER_CONFLICT,
  EVENT_SFTP_TRANSFER_PROGRESS,
  EVENT_SFTP_TRANSFER_SUDO,
} from "@/shared/api/ipcEvents";
import { invoke, listenEvent, type UnlistenFn } from "@/shared/api/tauriClient";
import type {
  FileContentDto,
  FileWriteResultDto,
  SftpAuthPromptEventDto,
  SftpConflictPolicy,
  SftpConnectAckDto,
  SftpHostKeyPromptEventDto,
  SftpListDirResultDto,
  SftpPathInfoDto,
  SftpStatusEventDto,
  SftpTransferConflictEventDto,
  SftpTransferJobDto,
  SftpTransferSudoEventDto,
} from "../types";

export const sftpApi = {
  sftpConnect(tabId: string, hostId: string): Promise<SftpConnectAckDto> {
    return invoke<SftpConnectAckDto>("sftp_connect", {
      tab_id: tabId,
      host_id: hostId,
    });
  },

  sftpDisconnect(tabId: string): Promise<void> {
    return invoke<void>("sftp_disconnect", { tab_id: tabId });
  },

  sftpSubmitSecret(
    tabId: string,
    secret: string,
    saveToVault: boolean,
    autoReconnect?: boolean
  ): Promise<void> {
    return invoke<void>("sftp_submit_secret", {
      tab_id: tabId,
      secret,
      save_to_vault: saveToVault,
      auto_reconnect: autoReconnect,
    });
  },

  sftpCancelSudoPrompt(tabId: string): Promise<void> {
    return invoke<void>("sftp_cancel_sudo_prompt", { tab_id: tabId });
  },

  sftpElevate(tabId: string): Promise<void> {
    return invoke<void>("sftp_elevate", { tab_id: tabId });
  },

  sftpSubmitHostKey(
    tabId: string,
    action: "ACCEPT" | "REJECT" | "REMOVE_OLD_AND_ACCEPT"
  ): Promise<void> {
    return invoke<void>("sftp_submit_host_key", {
      tab_id: tabId,
      action,
    });
  },

  sftpListDir(
    tabId: string,
    path: string,
    useSudo = false
  ): Promise<SftpListDirResultDto> {
    return invoke<SftpListDirResultDto>("sftp_list_dir", {
      tab_id: tabId,
      path,
      use_sudo: useSudo || undefined,
    });
  },

  sftpStat(tabId: string, path: string): Promise<SftpPathInfoDto> {
    return invoke<SftpPathInfoDto>("sftp_stat", {
      tab_id: tabId,
      path,
    });
  },

  sftpCreateDir(
    tabId: string,
    parentDir: string,
    name: string,
    useSudo = false
  ): Promise<string> {
    return invoke<string>("sftp_create_dir", {
      tab_id: tabId,
      parent_dir: parentDir,
      name,
      use_sudo: useSudo || undefined,
    });
  },

  sftpCreateFile(
    tabId: string,
    parentDir: string,
    name: string,
    useSudo = false
  ): Promise<string> {
    return invoke<string>("sftp_create_file", {
      tab_id: tabId,
      parent_dir: parentDir,
      name,
      use_sudo: useSudo || undefined,
    });
  },

  sftpReadFile(
    tabId: string,
    path: string,
    useSudo = false
  ): Promise<FileContentDto> {
    return invoke<FileContentDto>("sftp_read_file", {
      tab_id: tabId,
      path,
      use_sudo: useSudo || undefined,
    });
  },

  sftpWriteFile(
    tabId: string,
    path: string,
    content: string,
    useSudo = false
  ): Promise<FileWriteResultDto> {
    return invoke<FileWriteResultDto>("sftp_write_file", {
      tab_id: tabId,
      path,
      content,
      use_sudo: useSudo || undefined,
    });
  },

  sftpRename(
    tabId: string,
    oldPath: string,
    newName: string,
    useSudo = false
  ): Promise<string> {
    return invoke<string>("sftp_rename", {
      tab_id: tabId,
      old_path: oldPath,
      new_name: newName,
      use_sudo: useSudo || undefined,
    });
  },

  sftpDelete(tabId: string, paths: string[], useSudo = false): Promise<void> {
    return invoke<void>("sftp_delete", {
      tab_id: tabId,
      paths,
      use_sudo: useSudo || undefined,
    });
  },

  sftpChmod(
    tabId: string,
    path: string,
    mode: number,
    useSudo = false
  ): Promise<void> {
    return invoke<void>("sftp_chmod", {
      tab_id: tabId,
      path,
      mode,
      use_sudo: useSudo || undefined,
    });
  },

  sftpUpload(
    tabId: string,
    localPaths: string[],
    remoteDir: string,
    conflictPolicy: SftpConflictPolicy,
    useSudo = false
  ): Promise<SftpTransferJobDto[]> {
    return invoke<SftpTransferJobDto[]>("sftp_upload", {
      tab_id: tabId,
      local_paths: localPaths,
      remote_dir: remoteDir,
      conflict_policy: conflictPolicy,
      use_sudo: useSudo || undefined,
    });
  },

  sftpDownload(
    tabId: string,
    remotePaths: string[],
    localDir: string,
    conflictPolicy: SftpConflictPolicy,
    useSudo = false
  ): Promise<SftpTransferJobDto[]> {
    return invoke<SftpTransferJobDto[]>("sftp_download", {
      tab_id: tabId,
      remote_paths: remotePaths,
      local_dir: localDir,
      conflict_policy: conflictPolicy,
      use_sudo: useSudo || undefined,
    });
  },

  sftpPauseTransfer(tabId: string, jobId: string): Promise<void> {
    return invoke<void>("sftp_pause_transfer", {
      tab_id: tabId,
      job_id: jobId,
    });
  },

  sftpResumeTransfer(tabId: string, jobId: string): Promise<void> {
    return invoke<void>("sftp_resume_transfer", {
      tab_id: tabId,
      job_id: jobId,
    });
  },

  sftpRetryTransferSudo(tabId: string, jobId: string): Promise<void> {
    return invoke<void>("sftp_retry_transfer_sudo", {
      tab_id: tabId,
      job_id: jobId,
    });
  },

  sftpCancelTransfer(tabId: string, jobId: string): Promise<void> {
    return invoke<void>("sftp_cancel_transfer", {
      tab_id: tabId,
      job_id: jobId,
    });
  },

  sftpResolveConflict(
    tabId: string,
    conflictId: string,
    action: "OVERWRITE" | "SKIP" | "RENAME" | "RESUME",
    applyToAll: boolean
  ): Promise<void> {
    return invoke<void>("sftp_resolve_conflict", {
      tab_id: tabId,
      conflict_id: conflictId,
      action,
      apply_to_all: applyToAll,
    });
  },

  sftpResolveSudoPrompt(
    tabId: string,
    promptId: string,
    useSudo: boolean,
    applyToAll: boolean
  ): Promise<void> {
    return invoke<void>("sftp_resolve_sudo_prompt", {
      tab_id: tabId,
      prompt_id: promptId,
      use_sudo: useSudo,
      apply_to_all: applyToAll,
    });
  },

  sftpListTransfers(tabId: string): Promise<SftpTransferJobDto[]> {
    return invoke<SftpTransferJobDto[]>("sftp_list_transfers", {
      tab_id: tabId,
    });
  },

  sftpClearFinishedTransfers(tabId: string): Promise<void> {
    return invoke<void>("sftp_clear_finished_transfers", { tab_id: tabId });
  },

  onSftpStatus(
    handler: (payload: SftpStatusEventDto) => void
  ): Promise<UnlistenFn> {
    return listenEvent(EVENT_SFTP_STATUS, handler);
  },

  onSftpAuthPrompt(
    handler: (payload: SftpAuthPromptEventDto) => void
  ): Promise<UnlistenFn> {
    return listenEvent(EVENT_SFTP_AUTH_PROMPT, handler);
  },

  onSftpHostKeyPrompt(
    handler: (payload: SftpHostKeyPromptEventDto) => void
  ): Promise<UnlistenFn> {
    return listenEvent(EVENT_SFTP_HOST_KEY_PROMPT, handler);
  },

  onSftpTransferProgress(
    handler: (payload: SftpTransferJobDto) => void
  ): Promise<UnlistenFn> {
    return listenEvent(EVENT_SFTP_TRANSFER_PROGRESS, handler);
  },

  onSftpTransferConflict(
    handler: (payload: SftpTransferConflictEventDto) => void
  ): Promise<UnlistenFn> {
    return listenEvent(EVENT_SFTP_TRANSFER_CONFLICT, handler);
  },

  onSftpTransferSudo(
    handler: (payload: SftpTransferSudoEventDto) => void
  ): Promise<UnlistenFn> {
    return listenEvent(EVENT_SFTP_TRANSFER_SUDO, handler);
  },
};
