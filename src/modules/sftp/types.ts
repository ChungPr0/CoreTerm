import type {
  FileContentDto,
  FileItem,
  FileWriteResultDto,
  LocalDriveDto,
  LocalFsEntryDto,
  LocalListDirResultDto,
} from "@/modules/files";
import type { SftpConflictPolicy, SftpConnectionState } from "@/shared/types/ipc";

export type SftpTransferStatus =
  | "QUEUED"
  | "RUNNING"
  | "PAUSED"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED"
  | "SKIPPED";

export type {
  FileContentDto,
  FileItem,
  FileWriteResultDto,
  LocalDriveDto,
  LocalFsEntryDto,
  LocalListDirResultDto,
  SftpConflictPolicy,
  SftpConnectionState,
};

export interface SftpConnectAckDto {
  tab_id: string;
  host_id: string;
  home_path: string;
  cwd: string;
  drives?: LocalDriveDto[];
}

export interface SftpStatusEventDto {
  tab_id: string;
  host_id: string;
  state: SftpConnectionState;
  cwd?: string | null;
  error_message?: string | null;
}

export interface SftpAuthPromptEventDto {
  tab_id: string;
  host_id: string;
  prompt_type: "PASSWORD" | "KEY_PASSPHRASE" | "SUDO_PASSWORD";
  prompt_text: string;
  attempt: number;
}

export interface SftpHostKeyPromptEventDto {
  tab_id: string;
  host_id: string;
  host: string;
  port: number;
  algorithm: string;
  fingerprint: string;
  reason: string;
}

export interface SftpEntryDto {
  name: string;
  path: string;
  kind: "DIR" | "FILE" | "SYMLINK" | "OTHER";
  symlink_target_is_dir: boolean;
  size: number;
  mtime_ms?: number | null;
  permissions?: number | null;
  permissions_display: string;
  owner?: string | null;
  group?: string | null;
}

export interface SftpListDirResultDto {
  path: string;
  entries: SftpEntryDto[];
}

export interface SftpPathInfoDto {
  exists: boolean;
  is_dir: boolean;
  is_file: boolean;
  resolved_path: string;
  parent_dir: string;
}

export interface SftpTransferJobDto {
  job_id: string;
  tab_id: string;
  direction: "UPLOAD" | "DOWNLOAD";
  source_path: string;
  dest_path: string;
  file_name: string;
  total_bytes: number;
  transferred_bytes: number;
  speed_bps: number;
  status: SftpTransferStatus;
  error_message?: string | null;
}

export interface SftpTransferConflictEventDto {
  conflict_id: string;
  tab_id: string;
  job_id: string;
  direction: "UPLOAD" | "DOWNLOAD";
  file_name: string;
  source_path: string;
  dest_path: string;
  source_size: number;
  source_mtime_ms?: number | null;
  dest_size: number;
  dest_mtime_ms?: number | null;
  can_resume: boolean;
}

export interface SftpTransferSudoEventDto {
  prompt_id: string;
  tab_id: string;
  job_id: string;
  direction: "UPLOAD" | "DOWNLOAD";
  file_name: string;
  source_path: string;
  dest_path: string;
  error_message: string;
}
