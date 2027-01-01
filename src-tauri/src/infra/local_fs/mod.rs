pub mod path_guard;
pub mod text_io;

use std::fs;
use std::path::{Path, PathBuf};

use crate::core::error::{CoreError, CoreResult};
pub use crate::core::path_utils::clean_display_path;
use crate::core::path_utils::{
    lexically_normalize_path, sort_entries_dir_first, validate_single_entry_name,
    validate_windows_file_name,
};
use crate::core::system_time_to_ms;
use crate::infra::os::external_apps::validate_local_target_path;
use crate::infra::os::user_home_dir;
use crate::ipc::dto::{LocalDriveDto, LocalFsEntryDto, LocalPathInfoDto};

pub use path_guard::{
    validate_delete_path, validate_local_download_root, validate_local_write_path,
};
pub use text_io::{read_text_file, write_text_file};

pub fn list_drives() -> CoreResult<Vec<LocalDriveDto>> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Storage::FileSystem::GetLogicalDrives;
        let mask = unsafe { GetLogicalDrives() };
        let mut drives = Vec::new();
        for bit in 0..26u8 {
            if (mask & (1 << bit)) != 0 {
                let letter = (b'A' + bit) as char;
                drives.push(LocalDriveDto {
                    name: format!("{letter}:"),
                    path: format!("{letter}:\\"),
                });
            }
        }
        Ok(drives)
    }

    #[cfg(not(windows))]
    {
        Ok(vec![LocalDriveDto {
            name: "/".to_string(),
            path: "/".to_string(),
        }])
    }
}

pub fn default_home_dir() -> String {
    if let Some(home) = user_home_dir().filter(|p| p.is_dir()) {
        return home.to_string_lossy().into_owned();
    }
    list_drives()
        .ok()
        .and_then(|mut d| d.drain(..).next().map(|x| x.path))
        .unwrap_or_else(|| if cfg!(windows) { "C:\\" } else { "/" }.to_string())
}

fn normalize_input_dir(raw: &str) -> PathBuf {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "~" {
        return PathBuf::from(default_home_dir());
    }
    #[cfg(windows)]
    if trimmed.len() == 2 && trimmed.as_bytes()[1] == b':' {
        return PathBuf::from(format!("{trimmed}\\"));
    }
    PathBuf::from(trimmed)
}

pub fn inspect_path(raw_path: &str, cwd: Option<&str>) -> CoreResult<LocalPathInfoDto> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err(CoreError::Validation("Path cannot be empty".to_string()));
    }
    if trimmed.bytes().any(|b| b < 0x20 || b == 0x7f || b == b'"') {
        return Err(CoreError::Validation(
            "Path contains invalid control characters".to_string(),
        ));
    }

    let expanded = if trimmed == "~" {
        default_home_dir()
    } else if let Some(rest) = trimmed.strip_prefix("~/").or_else(|| trimmed.strip_prefix(r"~\")) {
        let home = default_home_dir();
        PathBuf::from(home).join(rest).to_string_lossy().into_owned()
    } else {
        trimmed.to_string()
    };

    #[cfg(windows)]
    let expanded_norm = expanded.replace('/', "\\");
    #[cfg(not(windows))]
    let expanded_norm = expanded;

    let candidate_raw = PathBuf::from(&expanded_norm);
    let combined = if candidate_raw.is_absolute() {
        candidate_raw
    } else if let Some(base) = cwd.map(str::trim).filter(|s| !s.is_empty()) {
        #[cfg(windows)]
        let base_norm = base.replace('/', "\\");
        #[cfg(not(windows))]
        let base_norm = base.to_string();
        PathBuf::from(base_norm).join(&candidate_raw)
    } else {
        PathBuf::from(default_home_dir()).join(&candidate_raw)
    };

    let normalized_str = clean_display_path(&lexically_normalize_path(&combined));
    let safe_path = validate_local_target_path(&normalized_str).map_err(CoreError::Validation)?;
    let target = Path::new(&safe_path);

    let meta = fs::metadata(target).ok();
    let exists = meta.is_some();
    let is_dir = meta.as_ref().is_some_and(|m| m.is_dir());
    let is_file = meta.as_ref().is_some_and(|m| m.is_file());
    let parent_dir = if is_dir {
        safe_path.clone()
    } else {
        target
            .parent()
            .map(clean_display_path)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| safe_path.clone())
    };

    Ok(LocalPathInfoDto {
        exists,
        is_dir,
        is_file,
        resolved_path: safe_path,
        parent_dir,
    })
}

pub fn list_dir(raw_path: &str) -> CoreResult<(String, Vec<LocalFsEntryDto>)> {
    let requested = normalize_input_dir(raw_path);
    let resolved = fs::canonicalize(&requested).unwrap_or_else(|_| requested.clone());
    if !resolved.is_dir() {
        return Err(CoreError::NotFound(format!(
            "Local directory not found: {}",
            clean_display_path(&resolved)
        )));
    }

    let mut entries = Vec::new();
    for item in fs::read_dir(&resolved)? {
        let Ok(entry) = item else {
            continue;
        };
        let name = entry.file_name().to_string_lossy().into_owned();
        let entry_path = entry.path();
        let Ok(sym_meta) = fs::symlink_metadata(&entry_path) else {
            continue;
        };

        #[cfg(windows)]
        let is_hidden = {
            use std::os::windows::fs::MetadataExt;
            use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_HIDDEN;
            (sym_meta.file_attributes() & FILE_ATTRIBUTE_HIDDEN) != 0
        };
        #[cfg(not(windows))]
        let is_hidden = name.starts_with('.');

        let file_type = sym_meta.file_type();
        let kind = if file_type.is_symlink() {
            "SYMLINK"
        } else if file_type.is_dir() {
            "DIR"
        } else if file_type.is_file() {
            "FILE"
        } else {
            "OTHER"
        };

        // Keep broken symlinks listable instead of failing the whole directory scan.
        let eff_meta = if file_type.is_symlink() {
            fs::metadata(&entry_path).unwrap_or(sym_meta)
        } else {
            sym_meta
        };

        entries.push(LocalFsEntryDto {
            name,
            path: clean_display_path(&entry_path),
            kind: kind.to_string(),
            size: if eff_meta.is_dir() { 0 } else { eff_meta.len() },
            mtime_ms: eff_meta.modified().ok().and_then(system_time_to_ms),
            is_readonly: eff_meta.permissions().readonly(),
            is_hidden,
        });
    }

    sort_entries_dir_first(&mut entries, |e| e.kind == "DIR", |e| &e.name);
    Ok((clean_display_path(&resolved), entries))
}

fn resolve_new_child_target(parent_dir: &str, name: &str) -> CoreResult<PathBuf> {
    let valid_name = validate_single_entry_name(name)?;
    validate_windows_file_name(name)?;
    let parent = Path::new(parent_dir.trim());
    if parent_dir.trim().is_empty() || !parent.is_dir() {
        return Err(CoreError::NotFound(format!(
            "Local directory not found: {}",
            clean_display_path(parent)
        )));
    }
    let target = parent.join(valid_name);
    validate_local_write_path(&target)?;
    if target.exists() {
        return Err(CoreError::Validation(format!(
            "Destination '{}' already exists",
            clean_display_path(&target)
        )));
    }
    Ok(target)
}

pub fn create_dir(parent_dir: &str, name: &str) -> CoreResult<String> {
    let target = resolve_new_child_target(parent_dir, name)?;
    fs::create_dir(&target)?;
    Ok(clean_display_path(&target))
}

pub fn create_file(parent_dir: &str, name: &str) -> CoreResult<String> {
    let target = resolve_new_child_target(parent_dir, name)?;
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&target)?;
    Ok(clean_display_path(&target))
}

fn is_same_local_target(src: &Path, dest: &Path) -> bool {
    #[cfg(windows)]
    {
        src.to_string_lossy()
            .eq_ignore_ascii_case(&dest.to_string_lossy())
    }
    #[cfg(not(windows))]
    {
        src == dest
    }
}

pub fn rename_entry(old_path: &str, new_name: &str) -> CoreResult<String> {
    let valid_name = validate_single_entry_name(new_name)?;
    validate_windows_file_name(new_name)?;
    let src = Path::new(old_path.trim());
    validate_local_write_path(src)?;
    let parent = src.parent().ok_or_else(|| {
        CoreError::Validation(format!("Cannot rename root path: {}", src.display()))
    })?;
    let dest = parent.join(valid_name);
    validate_local_write_path(&dest)?;
    if !is_same_local_target(src, &dest) && dest.exists() {
        return Err(CoreError::Validation(format!(
            "Target already exists: {}",
            clean_display_path(&dest)
        )));
    }
    fs::rename(src, &dest)?;
    Ok(clean_display_path(&dest))
}

pub fn delete_entries(paths: &[String]) -> CoreResult<()> {
    for raw in paths {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return Err(CoreError::Validation(
                "Path to delete cannot be empty".to_string(),
            ));
        }
        let p = Path::new(trimmed);
        validate_delete_path(p)?;

        let meta = fs::symlink_metadata(p)?;
        if meta.file_type().is_symlink() {
            // Unlink the symlink only; remove_dir handles Windows junctions.
            if fs::remove_file(p).is_err() {
                fs::remove_dir(p)?;
            }
        } else if meta.is_dir() {
            fs::remove_dir_all(p)?;
        } else {
            fs::remove_file(p)?;
        }
    }
    Ok(())
}

#[cfg(not(windows))]
fn toggle_dot_prefix_name(name: &str, hidden: bool) -> CoreResult<String> {
    if hidden {
        Ok(if name.starts_with('.') {
            name.to_string()
        } else {
            format!(".{name}")
        })
    } else if !name.starts_with('.') {
        Ok(name.to_string())
    } else {
        let stripped = name.trim_start_matches('.');
        if stripped.is_empty() {
            return Err(CoreError::Validation(format!(
                "Invalid entry name: '{name}'"
            )));
        }
        Ok(stripped.to_string())
    }
}

pub fn set_hidden(paths: &[String], hidden: bool) -> CoreResult<Vec<String>> {
    let mut updated = Vec::with_capacity(paths.len());
    for raw in paths {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return Err(CoreError::Validation(
                "File path cannot be empty".to_string(),
            ));
        }
        let p = Path::new(trimmed);
        validate_local_write_path(p)?;

        #[cfg(windows)]
        {
            use crate::infra::os::win_util::os_to_wide_null;
            use windows_sys::Win32::Storage::FileSystem::{
                GetFileAttributesW, SetFileAttributesW, FILE_ATTRIBUTE_HIDDEN,
                FILE_ATTRIBUTE_NORMAL, INVALID_FILE_ATTRIBUTES,
            };

            let wide = os_to_wide_null(p.as_os_str())?;
            let attrs = unsafe { GetFileAttributesW(wide.as_ptr()) };
            if attrs == INVALID_FILE_ATTRIBUTES {
                let err = std::io::Error::last_os_error();
                if err.kind() == std::io::ErrorKind::NotFound {
                    return Err(CoreError::NotFound(format!(
                        "Local path not found: {}",
                        clean_display_path(p)
                    )));
                }
                return Err(CoreError::Io(err));
            }
            let next_attrs = if hidden {
                attrs | FILE_ATTRIBUTE_HIDDEN
            } else {
                let cleared = attrs & !FILE_ATTRIBUTE_HIDDEN;
                if cleared == 0 {
                    FILE_ATTRIBUTE_NORMAL
                } else {
                    cleared
                }
            };
            if next_attrs != attrs && unsafe { SetFileAttributesW(wide.as_ptr(), next_attrs) } == 0
            {
                return Err(CoreError::Io(std::io::Error::last_os_error()));
            }
            updated.push(clean_display_path(p));
        }

        #[cfg(not(windows))]
        {
            let leaf = p
                .file_name()
                .and_then(|s| s.to_str())
                .ok_or_else(|| CoreError::Validation("File path cannot be empty".to_string()))?;
            let next_name = toggle_dot_prefix_name(leaf, hidden)?;
            if next_name == leaf {
                updated.push(clean_display_path(p));
            } else {
                updated.push(rename_entry(trimmed, &next_name)?);
            }
        }
    }
    Ok(updated)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn rename_allows_case_only_change_but_blocks_existing_sibling() {
        let dir = tempdir().expect("tempdir");
        let a = dir.path().join("readme.txt");
        let b = dir.path().join("other.txt");
        fs::write(&a, b"hi").unwrap();
        fs::write(&b, b"yo").unwrap();

        let renamed = rename_entry(&a.to_string_lossy(), "Readme.txt").expect("case rename");
        assert!(renamed.ends_with("Readme.txt"));
        assert!(rename_entry(&renamed, "other.txt").is_err());
    }

    #[test]
    fn blocks_roots_and_system_dirs_and_allows_tempdir_deletes() {
        assert!(validate_delete_path(Path::new("")).is_err());
        assert!(validate_local_write_path(Path::new("")).is_err());
        #[cfg(windows)]
        {
            assert!(validate_delete_path(Path::new("C:\\")).is_err());
            assert!(validate_delete_path(Path::new("c:/")).is_err());
            assert!(validate_local_write_path(Path::new("C:\\")).is_err());
            if let Ok(windir) = std::env::var("WINDIR") {
                assert!(validate_delete_path(Path::new(&windir)).is_err());
                assert!(validate_delete_path(&Path::new(&windir).join("System32")).is_err());
                assert!(validate_local_write_path(&Path::new(&windir).join("win.ini")).is_err());
            }
            if let Ok(profile) = std::env::var("USERPROFILE") {
                assert!(validate_delete_path(Path::new(&profile)).is_err());
                if let Some(parent) = Path::new(&profile).parent() {
                    assert!(validate_delete_path(parent).is_err());
                }
            }
        }

        let dir = tempdir().expect("tempdir");
        let a = dir.path().join("safe_delete_file.txt");
        fs::write(&a, b"delete me").unwrap();
        assert!(delete_entries(&[a.to_string_lossy().to_string()]).is_ok());
        assert!(!a.exists());
    }

    #[test]
    fn creates_reads_writes_text_files_and_guards_binaries_and_dirs() {
        let dir = tempdir().expect("tempdir");
        let created = create_file(&dir.path().to_string_lossy(), "notes.conf").expect("create");
        assert!(Path::new(&created).is_file());
        assert!(create_file(&dir.path().to_string_lossy(), "notes.conf").is_err());
        assert!(create_file(&dir.path().to_string_lossy(), "CON .txt").is_err());

        let wrote = write_text_file(&created, "server_name example.com;\n").expect("write");
        assert_eq!(wrote.size, "server_name example.com;\n".len() as u64);

        let read = read_text_file(&created).expect("read");
        assert_eq!(read.content, "server_name example.com;\n");
        assert!(!read.readonly);

        let bin = dir.path().join("bin.dat");
        fs::write(&bin, b"\x89PNG\r\n\x1a\n\x00\x00").unwrap();
        assert!(read_text_file(&bin.to_string_lossy()).is_err());
        assert!(read_text_file(&dir.path().to_string_lossy()).is_err());
    }

    #[test]
    fn toggles_hidden_attribute_and_blocks_protected() {
        let dir = tempdir().expect("tempdir");
        let file = dir.path().join("secret.txt");
        let sub = dir.path().join("secret_dir");
        fs::write(&file, b"shh").unwrap();
        fs::create_dir(&sub).unwrap();

        let (_, initial) = list_dir(&dir.path().to_string_lossy()).unwrap();
        assert!(initial.iter().all(|e| !e.is_hidden));

        let hidden_paths = set_hidden(
            &[
                file.to_string_lossy().into_owned(),
                sub.to_string_lossy().into_owned(),
            ],
            true,
        )
        .expect("hide");
        let (_, after_hide) = list_dir(&dir.path().to_string_lossy()).unwrap();
        assert!(after_hide.iter().all(|e| e.is_hidden));

        let _ = set_hidden(&hidden_paths, false).expect("unhide");
        let (_, after_unhide) = list_dir(&dir.path().to_string_lossy()).unwrap();
        assert!(after_unhide.iter().all(|e| !e.is_hidden));

        assert!(set_hidden(&["".to_string()], true).is_err());
        #[cfg(windows)]
        assert!(set_hidden(&["C:\\".to_string()], true).is_err());
    }

    #[test]
    fn inspects_existing_and_relative_local_paths() {
        let dir = tempdir().expect("tempdir");
        let sub = dir.path().join("src");
        fs::create_dir(&sub).unwrap();
        let file = sub.join("app.ts");
        fs::write(&file, b"export {};").unwrap();

        let dir_info = inspect_path("src", Some(&dir.path().to_string_lossy())).unwrap();
        assert!(dir_info.exists);
        assert!(dir_info.is_dir);
        assert!(!dir_info.is_file);
        assert_eq!(dir_info.resolved_path, dir_info.parent_dir);

        let file_info = inspect_path("src/app.ts", Some(&dir.path().to_string_lossy())).unwrap();
        assert!(file_info.exists);
        assert!(!file_info.is_dir);
        assert!(file_info.is_file);
        assert_eq!(file_info.parent_dir, dir_info.resolved_path);

        let missing_info =
            inspect_path("./src/missing.ts", Some(&dir.path().to_string_lossy())).unwrap();
        assert!(!missing_info.exists);
        assert!(!missing_info.is_dir);
        assert!(!missing_info.is_file);
        assert_eq!(missing_info.parent_dir, dir_info.resolved_path);

        assert!(inspect_path("C:\\bad\0path", None).is_err());
        assert!(inspect_path(r"\\attacker\share\evil.txt", None).is_err());
    }

    #[cfg(windows)]
    #[test]
    fn inspect_path_canonicalizes_missing_child_parent_through_junction() {
        let dir = tempdir().expect("tempdir");
        let real_sub = dir.path().join("real_src");
        fs::create_dir(&real_sub).unwrap();
        let junction = dir.path().join("alias_src");

        let status = std::process::Command::new("cmd")
            .args([
                "/c",
                "mklink",
                "/J",
                &junction.to_string_lossy(),
                &real_sub.to_string_lossy(),
            ])
            .status()
            .expect("mklink /J");
        assert!(status.success(), "mklink /J should succeed without admin");

        let real_info = inspect_path(&real_sub.to_string_lossy(), None).unwrap();
        let missing_info =
            inspect_path("./missing.ts", Some(&junction.to_string_lossy())).unwrap();
        assert!(!missing_info.exists);
        assert_eq!(missing_info.parent_dir, real_info.resolved_path);
        assert_eq!(
            missing_info.resolved_path,
            format!(r"{}\missing.ts", real_info.resolved_path)
        );

        let _ = fs::remove_dir(&junction);
    }
}
