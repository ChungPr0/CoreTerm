import type { FileContentDto, FileWriteResultDto } from "@/shared/types/ipc";

export type { FileContentDto, FileWriteResultDto };

export interface LocalDriveDto {
  name: string;
  path: string;
}

export interface LocalFsEntryDto {
  name: string;
  path: string;
  kind: "DIR" | "FILE" | "SYMLINK" | "OTHER";
  size: number;
  mtime_ms?: number | null;
  is_readonly: boolean;
  is_hidden: boolean;
}

export interface LocalListDirResultDto {
  path: string;
  entries: LocalFsEntryDto[];
}

export interface LocalPathInfoDto {
  exists: boolean;
  is_dir: boolean;
  is_file: boolean;
  resolved_path: string;
  parent_dir: string;
}

export interface RemoteFsEntryLike {
  name: string;
  path: string;
  kind: "DIR" | "FILE" | "SYMLINK" | "OTHER";
  symlink_target_is_dir: boolean;
  size: number;
  mtime_ms?: number | null;
  permissions?: number | null;
  permissions_display: string;
}

export interface FileItem {
  name: string;
  path: string;
  isDir: boolean;
  isSymlink: boolean;
  size: number;
  mtimeMs?: number | null;
  mode?: number | null;
  perms?: string;
  isReadonly?: boolean;
  isHidden?: boolean;
}
