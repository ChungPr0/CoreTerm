use std::sync::Arc;

use russh_sftp::client::error::Error as SftpClientError;
use russh_sftp::protocol::{FileAttributes, OpenFlags, StatusCode};
use tokio::io::AsyncWriteExt;

use crate::core::defaults::{SFTP_MAX_WALK_DEPTH, SFTP_MAX_WALK_ENTRIES};
use crate::core::error::{CoreError, CoreResult};
use crate::core::path_utils::{sort_entries_dir_first, validate_single_entry_name};
use crate::core::remote_path::{
    is_win_drive_root, join_remote_path, normalize_remote_path, parent_remote_path,
    validate_octal_mode,
};
use crate::ipc::dto::{SftpEntryDto, SftpPathInfoDto};

use super::error_map::map_sftp_error;
use super::session::RemoteSftpClient;

impl RemoteSftpClient {
    pub(crate) fn resolve_remote_path(&self, path: &str) -> String {
        let trimmed = path.trim();
        if trimmed.is_empty() || trimmed == "~" {
            return self.home_path.clone();
        }
        if let Some(rest) = trimmed
            .strip_prefix("~/")
            .or_else(|| trimmed.strip_prefix(r"~\"))
        {
            let home = self.home_path.trim_end_matches('/');
            return normalize_remote_path(&format!("{home}/{rest}"));
        }
        normalize_remote_path(trimmed)
    }

    pub async fn inspect_remote_path(&self, path: &str) -> CoreResult<SftpPathInfoDto> {
        let resolved = self.resolve_remote_path(path);
        let attrs = self.try_stat(&resolved, false).await?;
        let exists = attrs.is_some();
        let is_dir = attrs.as_ref().is_some_and(|a| a.file_type().is_dir());
        let is_file = attrs.as_ref().is_some_and(|a| a.file_type().is_file());
        let parent_dir = if is_dir {
            resolved.clone()
        } else {
            parent_remote_path(&resolved)
        };
        Ok(SftpPathInfoDto {
            exists,
            is_dir,
            is_file,
            resolved_path: resolved,
            parent_dir,
        })
    }

    pub async fn list_dir(
        &self,
        path: &str,
        use_sudo: bool,
    ) -> CoreResult<(String, Vec<SftpEntryDto>)> {
        let sftp = self.session_for(use_sudo).await?;
        let normalized = self.resolve_remote_path(path);

        let read_dir = sftp
            .read_dir(&normalized)
            .await
            .map_err(|e| map_sftp_error("Failed to list remote directory", e))?;

        let mut entries = Vec::new();
        let mut symlink_checks: Vec<(usize, String)> = Vec::new();
        for item in read_dir {
            let name = item.file_name();
            if name == "." || name == ".." {
                continue;
            }
            let Ok(entry_path) = join_remote_path(&normalized, &name) else {
                continue;
            };
            let attrs = item.metadata();
            let ftype = attrs.file_type();
            let (kind, symlink_target_is_dir) = if ftype.is_symlink() {
                symlink_checks.push((entries.len(), entry_path.clone()));
                ("SYMLINK", false)
            } else if ftype.is_dir() {
                ("DIR", true)
            } else if ftype.is_file() {
                ("FILE", false)
            } else {
                ("OTHER", false)
            };

            entries.push(SftpEntryDto {
                name,
                path: entry_path,
                kind: kind.to_string(),
                symlink_target_is_dir,
                size: if kind == "DIR" { 0 } else { attrs.len() },
                mtime_ms: attrs.mtime.map(|sec| sec as u64 * 1000),
                permissions: attrs.permissions.map(|p| p & 0o7777),
                permissions_display: attrs.permissions().to_string(),
                owner: attrs.user.clone(),
                group: attrs.group.clone(),
            });
        }

        if !symlink_checks.is_empty() {
            let sem = Arc::new(tokio::sync::Semaphore::new(16));
            let mut join_set = tokio::task::JoinSet::new();
            for (idx, path) in symlink_checks {
                let sftp = Arc::clone(&sftp);
                let sem = Arc::clone(&sem);
                join_set.spawn(async move {
                    let _permit = sem.acquire().await.ok();
                    let is_dir = sftp
                        .metadata(&path)
                        .await
                        .map(|m| m.file_type().is_dir())
                        .unwrap_or(false);
                    (idx, is_dir)
                });
            }
            while let Some(res) = join_set.join_next().await {
                if let Ok((idx, is_dir)) = res {
                    if let Some(entry) = entries.get_mut(idx) {
                        entry.symlink_target_is_dir = is_dir;
                    }
                }
            }
        }

        sort_entries_dir_first(
            &mut entries,
            |e| e.kind == "DIR" || e.symlink_target_is_dir,
            |e| &e.name,
        );

        Ok((normalized, entries))
    }

    pub async fn try_stat(&self, path: &str, use_sudo: bool) -> CoreResult<Option<FileAttributes>> {
        let sftp = self.session_for(use_sudo).await?;
        match sftp.metadata(path).await {
            Ok(attrs) => Ok(Some(attrs)),
            Err(SftpClientError::Status(status))
                if status.status_code == StatusCode::NoSuchFile =>
            {
                Ok(None)
            }
            Err(err) => Err(map_sftp_error("Failed to stat remote path", err)),
        }
    }

    pub async fn create_dir(
        &self,
        parent_dir: &str,
        name: &str,
        use_sudo: bool,
    ) -> CoreResult<String> {
        let sftp = self.session_for(use_sudo).await?;
        let target = join_remote_path(parent_dir, name)?;
        if self.try_stat(&target, use_sudo).await?.is_some() {
            return Err(CoreError::Validation(format!(
                "Destination '{target}' already exists"
            )));
        }
        sftp.create_dir(&target)
            .await
            .map_err(|e| map_sftp_error("Failed to create remote directory", e))?;
        Ok(target)
    }

    pub async fn create_file(
        &self,
        parent_dir: &str,
        name: &str,
        use_sudo: bool,
    ) -> CoreResult<String> {
        let sftp = self.session_for(use_sudo).await?;
        let target = join_remote_path(parent_dir, name)?;
        if self.try_stat(&target, use_sudo).await?.is_some() {
            return Err(CoreError::Validation(format!(
                "Destination '{target}' already exists"
            )));
        }
        let mut file = sftp
            .open_with_flags(
                &target,
                OpenFlags::CREATE | OpenFlags::EXCLUDE | OpenFlags::WRITE,
            )
            .await
            .map_err(|e| map_sftp_error("Failed to create remote file", e))?;
        let _ = file.shutdown().await;
        Ok(target)
    }

    pub async fn rename_entry(
        &self,
        old_path: &str,
        new_name: &str,
        use_sudo: bool,
    ) -> CoreResult<String> {
        let sftp = self.session_for(use_sudo).await?;
        let normalized_old = normalize_remote_path(old_path);
        if normalized_old == "/" || is_win_drive_root(&normalized_old) {
            return Err(CoreError::Validation("Cannot rename root '/'".to_string()));
        }
        let valid_name = validate_single_entry_name(new_name)?;
        let parent = parent_remote_path(&normalized_old);
        let new_path = join_remote_path(&parent, valid_name)?;
        if normalized_old == new_path {
            return Ok(new_path);
        }
        if self.try_stat(&new_path, use_sudo).await?.is_some() {
            return Err(CoreError::Validation(format!(
                "Remote path already exists: {new_path}"
            )));
        }
        sftp.rename(&normalized_old, &new_path)
            .await
            .map_err(|e| map_sftp_error("Failed to rename remote entry", e))?;
        Ok(new_path)
    }

    pub async fn chmod(&self, path: &str, mode: u32, use_sudo: bool) -> CoreResult<()> {
        let sftp = self.session_for(use_sudo).await?;
        let valid_mode = validate_octal_mode(mode)?;
        let normalized = normalize_remote_path(path);
        let attrs = FileAttributes {
            permissions: Some(valid_mode),
            ..FileAttributes::empty()
        };
        sftp.set_metadata(&normalized, attrs)
            .await
            .map_err(|e| map_sftp_error("Failed to update permissions", e))
    }

    pub async fn delete_entries(&self, paths: &[String], use_sudo: bool) -> CoreResult<()> {
        let sftp = self.session_for(use_sudo).await?;
        let mut processed_entries = 0usize;
        for raw in paths {
            let root = normalize_remote_path(raw);
            if root == "/" || is_win_drive_root(&root) {
                return Err(CoreError::Validation("Refusing to delete '/'".to_string()));
            }
            let lstat = sftp
                .symlink_metadata(&root)
                .await
                .map_err(|e| map_sftp_error("Failed to inspect remote target", e))?;
            if lstat.file_type().is_symlink() || !lstat.file_type().is_dir() {
                sftp.remove_file(&root)
                    .await
                    .map_err(|e| map_sftp_error("Failed to remove remote file", e))?;
                continue;
            }

            let mut stack: Vec<(String, usize, bool)> = vec![(root, 0, false)];
            while let Some((dir_path, depth, visited)) = stack.pop() {
                if depth > SFTP_MAX_WALK_DEPTH || processed_entries > SFTP_MAX_WALK_ENTRIES {
                    return Err(CoreError::Sftp(
                        "Failed to remove remote directory: Directory tree exceeds safety limit"
                            .to_string(),
                    ));
                }
                if visited {
                    sftp.remove_dir(&dir_path)
                        .await
                        .map_err(|e| map_sftp_error("Failed to remove remote directory", e))?;
                    continue;
                }

                stack.push((dir_path.clone(), depth, true));
                let children = sftp
                    .read_dir(&dir_path)
                    .await
                    .map_err(|e| map_sftp_error("Failed to read remote directory", e))?;
                for child in children {
                    let child_name = child.file_name();
                    if child_name == "." || child_name == ".." {
                        continue;
                    }
                    processed_entries += 1;
                    let child_path = join_remote_path(&dir_path, &child_name)?;
                    let ctype = child.file_type();
                    if !ctype.is_symlink() && ctype.is_dir() {
                        stack.push((child_path, depth + 1, false));
                    } else {
                        sftp.remove_file(&child_path)
                            .await
                            .map_err(|e| map_sftp_error("Failed to remove remote child", e))?;
                    }
                }
            }
        }
        Ok(())
    }

    pub async fn ensure_remote_dir_all(&self, dir_path: &str, use_sudo: bool) -> CoreResult<()> {
        let sftp = self.session_for(use_sudo).await?;
        let normalized = normalize_remote_path(dir_path);
        if normalized == "/" {
            return Ok(());
        }
        let mut current = String::new();
        for segment in normalized.split('/').filter(|s| !s.is_empty()) {
            current.push('/');
            current.push_str(segment);
            match self.try_stat(&current, use_sudo).await? {
                Some(attrs) if attrs.file_type().is_dir() => {}
                Some(_) => {
                    return Err(CoreError::Sftp(format!(
                        "Expected directory at '{current}', found a file"
                    )));
                }
                None => {
                    if let Err(err) = sftp.create_dir(&current).await {
                        match self.try_stat(&current, use_sudo).await? {
                            Some(attrs) if attrs.file_type().is_dir() => {}
                            _ => {
                                return Err(map_sftp_error(
                                    "Failed to create remote directory",
                                    err,
                                ))
                            }
                        }
                    }
                }
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn skips_dot_and_dotdot_entry_names() {
        let entries = vec![".", "..", "normal_file", "sub_dir"];
        let filtered: Vec<&str> = entries
            .into_iter()
            .filter(|name| *name != "." && *name != "..")
            .collect();
        assert_eq!(filtered, vec!["normal_file", "sub_dir"]);
    }
}
