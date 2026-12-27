use std::fs;
use std::io::Read;
use std::path::Path;

use crate::core::error::{CoreError, CoreResult};
use crate::core::path_utils::{clean_display_path, validate_windows_file_name};
use crate::core::system_time_to_ms;
use crate::core::text_guard::{
    decode_editable_utf8, validate_editable_size, MAX_EDITABLE_FILE_BYTES,
};
use crate::ipc::dto::{FileContentDto, FileWriteResultDto};

use super::path_guard::validate_local_write_path;

pub fn read_text_file(raw_path: &str) -> CoreResult<FileContentDto> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err(CoreError::Validation(
            "File path cannot be empty".to_string(),
        ));
    }
    let path = Path::new(trimmed);
    if let Some(leaf) = path.file_name().and_then(|s| s.to_str()) {
        validate_windows_file_name(leaf)?;
    }

    let file = match fs::File::open(path) {
        Ok(f) => f,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            return Err(CoreError::NotFound(format!(
                "Local path not found: {}",
                clean_display_path(path)
            )));
        }
        Err(_) if path.is_dir() => {
            return Err(CoreError::Validation("Cannot edit a directory".to_string()));
        }
        Err(err) => return Err(CoreError::Io(err)),
    };

    let meta = file.metadata()?;
    if meta.is_dir() {
        return Err(CoreError::Validation("Cannot edit a directory".to_string()));
    }
    if !meta.is_file() {
        return Err(CoreError::Validation(
            "Binary or non-UTF-8 file cannot be edited".to_string(),
        ));
    }
    validate_editable_size(meta.len())?;

    let mut bytes = Vec::with_capacity((meta.len() as usize).min(65536));
    file.take(MAX_EDITABLE_FILE_BYTES + 1)
        .read_to_end(&mut bytes)?;

    let size = bytes.len() as u64;
    let content = decode_editable_utf8(bytes)?;
    Ok(FileContentDto {
        path: clean_display_path(path),
        content,
        size,
        mtime_ms: meta.modified().ok().and_then(system_time_to_ms),
        readonly: meta.permissions().readonly(),
    })
}

pub fn write_text_file(raw_path: &str, content: &str) -> CoreResult<FileWriteResultDto> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err(CoreError::Validation(
            "File path cannot be empty".to_string(),
        ));
    }
    let path = Path::new(trimmed);
    if path.is_dir() {
        return Err(CoreError::Validation("Cannot edit a directory".to_string()));
    }
    validate_local_write_path(path)?;
    validate_editable_size(content.len() as u64)?;

    let resolved = if path.exists() {
        fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
    } else {
        path.to_path_buf()
    };
    if resolved.is_dir() {
        return Err(CoreError::Validation("Cannot edit a directory".to_string()));
    }
    validate_local_write_path(&resolved)?;

    // Write via sibling temp file and rename atomically when possible to prevent truncation on error.
    let wrote_atomically = if let Some(parent) = resolved.parent() {
        let tmp_path = parent.join(format!(".coreterm-write-{}.tmp", uuid::Uuid::new_v4()));
        match fs::write(&tmp_path, content.as_bytes()) {
            Ok(()) => match fs::rename(&tmp_path, &resolved) {
                Ok(()) => true,
                Err(_) => {
                    let _ = fs::remove_file(&tmp_path);
                    false
                }
            },
            Err(_) => {
                let _ = fs::remove_file(&tmp_path);
                false
            }
        }
    } else {
        false
    };

    if !wrote_atomically {
        fs::write(&resolved, content.as_bytes())?;
    }

    let meta = fs::metadata(path).ok();
    Ok(FileWriteResultDto {
        path: clean_display_path(path),
        size: meta.as_ref().map(|m| m.len()).unwrap_or(content.len() as u64),
        mtime_ms: meta
            .and_then(|m| m.modified().ok())
            .and_then(system_time_to_ms),
    })
}
