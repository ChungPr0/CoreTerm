use std::fs;
use std::path::{Component, Path, PathBuf};

use crate::core::defaults::APP_NAME;
use crate::core::error::{CoreError, CoreResult};
use crate::core::path_utils::{
    clean_display_path, path_components_equal, path_components_match_or_sub,
    validate_windows_file_name,
};

fn strip_extended_prefix(path: &Path) -> PathBuf {
    PathBuf::from(clean_display_path(path))
}

fn is_root_or_drive_root(path: &Path) -> bool {
    let cleaned = strip_extended_prefix(path);
    if cleaned.parent().is_none() {
        return true;
    }
    !cleaned
        .components()
        .any(|c| matches!(c, Component::Normal(_)))
}

fn lexically_normalize(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::Prefix(p) => out.push(p.as_os_str()),
            Component::RootDir => out.push(comp.as_os_str()),
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            Component::Normal(seg) => out.push(seg),
        }
    }
    out
}

fn canonicalize_deepest_existing(abs_input: &Path) -> PathBuf {
    canonicalize_deepest_existing_inner(abs_input, 0)
}

fn canonicalize_deepest_existing_inner(abs_input: &Path, depth: u8) -> PathBuf {
    let comps: Vec<Component<'_>> = abs_input.components().collect();
    for i in (1..=comps.len()).rev() {
        let mut prefix = PathBuf::new();
        for c in &comps[..i] {
            prefix.push(c.as_os_str());
        }
        if let Ok(canon) = fs::canonicalize(&prefix) {
            let mut resolved = strip_extended_prefix(&canon);
            for rem in &comps[i..] {
                match rem {
                    Component::CurDir => {}
                    Component::ParentDir => {
                        resolved.pop();
                    }
                    Component::Normal(seg) => resolved.push(seg),
                    Component::Prefix(_) | Component::RootDir => {}
                }
            }
            return resolved;
        }
        // Follow dangling symlinks so protected-dir checks see the link target, not just the link name.
        if depth < 8
            && fs::symlink_metadata(&prefix)
                .map(|m| m.file_type().is_symlink())
                .unwrap_or(false)
        {
            if let Ok(link_target) = fs::read_link(&prefix) {
                let mut redirected = if link_target.is_absolute() {
                    strip_extended_prefix(&link_target)
                } else if let Some(parent) = prefix.parent() {
                    strip_extended_prefix(parent).join(link_target)
                } else {
                    strip_extended_prefix(&link_target)
                };
                for rem in &comps[i..] {
                    match rem {
                        Component::CurDir => {}
                        Component::ParentDir => {
                            redirected.pop();
                        }
                        Component::Normal(seg) => redirected.push(seg),
                        Component::Prefix(_) | Component::RootDir => {}
                    }
                }
                return canonicalize_deepest_existing_inner(&redirected, depth + 1);
            }
        }
    }

    lexically_normalize(abs_input)
}

fn resolve_target_or_parent(path: &Path) -> PathBuf {
    if let Ok(canon) = fs::canonicalize(path) {
        return strip_extended_prefix(&canon);
    }

    let abs_input = if path.is_absolute() {
        strip_extended_prefix(path)
    } else if let Ok(cwd) = std::env::current_dir() {
        strip_extended_prefix(&cwd).join(path)
    } else {
        strip_extended_prefix(path)
    };

    let has_parent_dir = abs_input
        .components()
        .any(|c| matches!(c, Component::ParentDir));
    let resolved = canonicalize_deepest_existing(&abs_input);
    if has_parent_dir {
        canonicalize_deepest_existing(&resolved)
    } else {
        resolved
    }
}

fn canon_or_clean(path: &Path) -> PathBuf {
    fs::canonicalize(path)
        .map(|p| strip_extended_prefix(&p))
        .unwrap_or_else(|_| strip_extended_prefix(path))
}

fn is_user_profile_root_resolved(target: &Path) -> bool {
    #[cfg(windows)]
    let var_name = "USERPROFILE";
    #[cfg(not(windows))]
    let var_name = "HOME";

    if let Ok(raw) = std::env::var(var_name) {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            return path_components_equal(target, &canon_or_clean(Path::new(trimmed)));
        }
    }
    false
}

fn check_protected_system_and_app_dirs(
    path: &Path,
    target: &Path,
    action_verb: &str,
    allow_user_profile_root: bool,
) -> CoreResult<()> {
    #[cfg(windows)]
    {
        let mut protected_dirs: Vec<PathBuf> =
            crate::infra::os::known_folders::trusted_elevated_shell_roots();
        for env_var in &[
            "WINDIR",
            "SystemRoot",
            "ProgramFiles",
            "ProgramFiles(x86)",
            "ProgramData",
        ] {
            if let Ok(val) = std::env::var(env_var) {
                let trimmed = val.trim();
                if !trimmed.is_empty() {
                    let canon = canon_or_clean(Path::new(trimmed));
                    if !protected_dirs.contains(&canon) {
                        protected_dirs.push(canon);
                    }
                }
            }
        }

        for prot in &protected_dirs {
            if path_components_match_or_sub(target, prot) {
                return Err(CoreError::Validation(format!(
                    "{action_verb} protected system path is prohibited: '{}'",
                    clean_display_path(path)
                )));
            }
        }

        if let Ok(profile) = std::env::var("USERPROFILE") {
            let trimmed = profile.trim();
            if !trimmed.is_empty() {
                let canon_prof = canon_or_clean(Path::new(trimmed));
                if !allow_user_profile_root && path_components_equal(target, &canon_prof) {
                    return Err(CoreError::Validation(format!(
                        "{action_verb} the user profile root directory is strictly prohibited"
                    )));
                }
                if let Some(prof_parent) = canon_prof.parent() {
                    if path_components_equal(target, prof_parent) {
                        return Err(CoreError::Validation(format!(
                            "{action_verb} protected system path is prohibited: '{}'",
                            clean_display_path(path)
                        )));
                    }
                }
                let canon_ssh = canon_or_clean(&canon_prof.join(".ssh"));
                if path_components_match_or_sub(target, &canon_ssh) {
                    return Err(CoreError::Validation(format!(
                        "{action_verb} protected SSH directory is prohibited: '{}'",
                        clean_display_path(path)
                    )));
                }
            }
        }

        for env_var in &["APPDATA", "LOCALAPPDATA"] {
            if let Ok(val) = std::env::var(env_var) {
                let trimmed = val.trim();
                if !trimmed.is_empty() {
                    let base = PathBuf::from(trimmed);
                    let mut protected = vec![base.join(APP_NAME)];
                    if *env_var == "APPDATA" {
                        protected.push(
                            base.join("Microsoft")
                                .join("Windows")
                                .join("Start Menu")
                                .join("Programs")
                                .join("Startup"),
                        );
                    } else {
                        protected.push(base.join("Programs").join(APP_NAME));
                    }
                    for dir in protected {
                        if path_components_match_or_sub(target, &canon_or_clean(&dir)) {
                            return Err(CoreError::Validation(format!(
                                "{action_verb} application data directory is prohibited: '{}'",
                                clean_display_path(path)
                            )));
                        }
                    }
                }
            }
        }
    }

    #[cfg(not(windows))]
    {
        for root in [
            "/etc", "/bin", "/sbin", "/usr", "/lib", "/lib32", "/lib64", "/var", "/boot", "/dev",
            "/proc", "/sys", "/opt", "/root",
        ] {
            if path_components_match_or_sub(target, &canon_or_clean(Path::new(root))) {
                return Err(CoreError::Validation(format!(
                    "{action_verb} protected system path is prohibited: '{}'",
                    clean_display_path(path)
                )));
            }
        }

        if !allow_user_profile_root && is_user_profile_root_resolved(target) {
            return Err(CoreError::Validation(format!(
                "{action_verb} the user profile root directory is strictly prohibited"
            )));
        }
        if let Ok(home) = std::env::var("HOME") {
            let trimmed = home.trim();
            if !trimmed.is_empty() {
                let canon_ssh = canon_or_clean(&PathBuf::from(trimmed).join(".ssh"));
                if path_components_match_or_sub(target, &canon_ssh) {
                    return Err(CoreError::Validation(format!(
                        "{action_verb} protected SSH directory is prohibited: '{}'",
                        clean_display_path(path)
                    )));
                }
            }
        }
    }

    let _ = allow_user_profile_root;
    Ok(())
}

fn reject_embedded_nul(path: &Path) -> CoreResult<()> {
    if path.as_os_str().to_string_lossy().contains('\0') {
        return Err(CoreError::Validation(
            "Path cannot contain NUL bytes".to_string(),
        ));
    }
    Ok(())
}

pub fn validate_delete_path(path: &Path) -> CoreResult<()> {
    if path.as_os_str().is_empty() {
        return Err(CoreError::Validation(
            "Path to delete cannot be empty".to_string(),
        ));
    }
    reject_embedded_nul(path)?;

    if is_root_or_drive_root(path) {
        return Err(CoreError::Validation(format!(
            "Deleting drive or root path is strictly prohibited: '{}'",
            clean_display_path(path)
        )));
    }

    let target = resolve_target_or_parent(path);
    if is_root_or_drive_root(&target) {
        return Err(CoreError::Validation(format!(
            "Deleting drive or root path is strictly prohibited: '{}'",
            clean_display_path(path)
        )));
    }

    check_protected_system_and_app_dirs(path, &target, "Deleting", false)
}

/// Guards local writes and SFTP download targets against protected system/app paths, DOS devices, and NTFS ADS.
pub fn validate_local_write_path(path: &Path) -> CoreResult<()> {
    if path.as_os_str().is_empty() {
        return Err(CoreError::Validation(
            "File path cannot be empty".to_string(),
        ));
    }
    reject_embedded_nul(path)?;
    if is_root_or_drive_root(path) {
        return Err(CoreError::Validation(format!(
            "Writing protected system path is prohibited: '{}'",
            clean_display_path(path)
        )));
    }

    let leaf = path
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| CoreError::Validation("File path cannot be empty".to_string()))?;
    validate_windows_file_name(leaf)?;

    let target = resolve_target_or_parent(path);
    if is_root_or_drive_root(&target) {
        return Err(CoreError::Validation(format!(
            "Writing protected system path is prohibited: '{}'",
            clean_display_path(path)
        )));
    }
    if let Some(target_leaf) = target.file_name().and_then(|s| s.to_str()) {
        validate_windows_file_name(target_leaf)?;
    }

    check_protected_system_and_app_dirs(path, &target, "Writing", false)
}

pub fn validate_local_download_root(path: &Path) -> CoreResult<()> {
    if path.as_os_str().is_empty() {
        return Err(CoreError::Validation(
            "File path cannot be empty".to_string(),
        ));
    }
    reject_embedded_nul(path)?;
    if is_root_or_drive_root(path) {
        return Err(CoreError::Validation(format!(
            "Writing protected system path is prohibited: '{}'",
            clean_display_path(path)
        )));
    }

    let target = resolve_target_or_parent(path);
    if is_root_or_drive_root(&target) {
        return Err(CoreError::Validation(format!(
            "Writing protected system path is prohibited: '{}'",
            clean_display_path(path)
        )));
    }
    if is_user_profile_root_resolved(&target) {
        return Ok(());
    }

    validate_local_write_path(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn blocks_nested_non_existent_paths_under_protected_dirs_and_reports_writing_verb() {
        if let Ok(windir) = std::env::var("WINDIR") {
            let nested = Path::new(&windir)
                .join("NonExistentSubdirA")
                .join("NonExistentSubdirB")
                .join("payload.dll");
            let err = validate_local_write_path(&nested)
                .expect_err("nested non-existent path under WINDIR must be blocked");
            let msg = err.to_string();
            assert!(msg.contains("Writing protected system path is prohibited"));
            assert!(!msg.contains("Deleting"));

            let traversal = Path::new(&windir)
                .join("NonExistent")
                .join("..")
                .join("System32")
                .join("deep")
                .join("evil.exe");
            assert!(validate_local_write_path(&traversal).is_err());
            assert!(validate_local_download_root(Path::new(&windir)).is_err());
        }

        if let Ok(appdata) = std::env::var("APPDATA") {
            let nested_app = Path::new(&appdata)
                .join(APP_NAME)
                .join("new_dir")
                .join("sub_dir")
                .join("evil.db");
            let err = validate_local_write_path(&nested_app).expect_err("blocked");
            assert!(err
                .to_string()
                .contains("Writing application data directory is prohibited"));
            assert!(validate_local_download_root(&Path::new(&appdata).join(APP_NAME)).is_err());
        }

        assert!(validate_local_write_path(Path::new(r"C:\")).is_err());
        assert!(validate_local_download_root(Path::new(r"C:\")).is_err());

        if let Ok(profile) = std::env::var("USERPROFILE") {
            assert!(validate_local_download_root(Path::new(&profile)).is_ok());
            assert!(validate_local_write_path(Path::new(&profile)).is_err());
            assert!(validate_local_write_path(
                &Path::new(&profile).join(".ssh").join("authorized_keys")
            )
            .is_err());
        }
        if let Ok(appdata) = std::env::var("APPDATA") {
            let startup = Path::new(&appdata)
                .join("Microsoft")
                .join("Windows")
                .join("Start Menu")
                .join("Programs")
                .join("Startup")
                .join("evil.cmd");
            assert!(validate_local_write_path(&startup).is_err());
        }
        if let Ok(localappdata) = std::env::var("LOCALAPPDATA") {
            let programs_app = Path::new(&localappdata)
                .join("Programs")
                .join(APP_NAME)
                .join("payload.dll");
            assert!(validate_local_write_path(&programs_app).is_err());
        }
        assert!(validate_local_write_path(Path::new("C:\\Users\\a\0b\\file.txt")).is_err());
        assert!(validate_delete_path(Path::new("C:\\Users\\a\0b\\file.txt")).is_err());
    }
}
