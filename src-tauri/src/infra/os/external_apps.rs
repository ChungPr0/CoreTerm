use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};

use crate::core::path_utils::{clean_display_path, lexically_normalize_path};

/// Extensions that Windows `ShellExecuteW("open", ...)` would execute as binaries or scripts.
/// Opening these directly from untrusted terminal output is blocked to prevent RCE.
const BLOCKED_DEFAULT_APP_EXTENSIONS: &[&str] = &[
    "exe", "com", "bat", "cmd", "msi", "msp", "scr", "pif", "vbs", "vbe", "js", "jse", "wsf",
    "wsh", "ps1", "hta", "cpl", "reg", "lnk", "msc", "jar",
];

pub fn validate_local_target_path(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 4096 {
        return Err("Invalid local path length.".to_string());
    }
    if trimmed
        .bytes()
        .any(|b| b < 0x20 || b == 0x7f || b == b'"')
    {
        return Err("Path contains invalid control characters or quotes.".to_string());
    }
    if trimmed.starts_with('-') {
        return Err("Path cannot start with a hyphen.".to_string());
    }
    if trimmed.starts_with(r"\\?\")
        || trimmed.starts_with(r"\\.\")
        || trimmed.starts_with("//?/")
        || trimmed.starts_with("//./")
    {
        return Err("Device or extended-length paths are not allowed.".to_string());
    }
    if trimmed.starts_with(r"\\") || trimmed.starts_with("//") {
        return Err("UNC network paths are not allowed.".to_string());
    }

    #[cfg(windows)]
    let normalized_sep = trimmed.replace('/', "\\");
    #[cfg(not(windows))]
    let normalized_sep = trimmed.to_string();

    let candidate = Path::new(&normalized_sep);
    let resolved = if let Ok(canon) = fs::canonicalize(candidate) {
        clean_display_path(&canon)
    } else {
        let norm = lexically_normalize_path(candidate);
        let mut tail: Vec<OsString> = Vec::new();
        let mut cur: Option<&Path> = Some(norm.as_path());
        let mut canon_base: Option<PathBuf> = None;
        while let Some(ancestor) = cur {
            if let Ok(canon) = fs::canonicalize(ancestor) {
                canon_base = Some(canon);
                break;
            }
            if let Some(name) = ancestor.file_name() {
                tail.push(name.to_os_string());
                cur = ancestor.parent();
            } else {
                break;
            }
        }
        if let Some(mut base) = canon_base {
            for seg in tail.into_iter().rev() {
                base.push(seg);
            }
            clean_display_path(&base)
        } else {
            clean_display_path(&norm)
        }
    };

    if resolved.is_empty() || resolved.starts_with('-') || resolved.starts_with(r"\\") {
        return Err("Normalized path is invalid.".to_string());
    }
    Ok(resolved)
}

pub fn is_blocked_default_app_extension(path: &Path) -> bool {
    let Some(ext) = path.extension().and_then(|e| e.to_str()) else {
        return false;
    };
    let lower = ext.trim().to_ascii_lowercase();
    BLOCKED_DEFAULT_APP_EXTENSIONS.contains(&lower.as_str())
}

pub fn validate_default_app_target(target_path: &str) -> Result<bool, String> {
    let path = Path::new(target_path);
    let meta = fs::metadata(path)
        .map_err(|_| format!("Local path not found: {target_path}"))?;
    if meta.is_dir() {
        return Ok(true);
    }
    if is_blocked_default_app_extension(path) {
        return Err(
            "Executable or script files cannot be launched as a default app from terminal links. Open in CoreTerm Editor instead."
                .to_string(),
        );
    }
    Ok(false)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ExplorerLaunchPlan {
    OpenDir(String),
    SelectFile(String),
}

pub fn plan_explorer_launch(target_path: &str) -> Result<ExplorerLaunchPlan, String> {
    let path = Path::new(target_path);
    if let Ok(meta) = fs::metadata(path) {
        if meta.is_dir() {
            return Ok(ExplorerLaunchPlan::OpenDir(target_path.to_string()));
        }
        return Ok(ExplorerLaunchPlan::SelectFile(target_path.to_string()));
    }

    let mut cur = path.parent();
    while let Some(parent) = cur {
        if parent.is_dir() {
            let resolved_parent =
                fs::canonicalize(parent).unwrap_or_else(|_| parent.to_path_buf());
            return Ok(ExplorerLaunchPlan::OpenDir(clean_display_path(
                &resolved_parent,
            )));
        }
        cur = parent.parent();
    }
    Err(format!("Path does not exist: {target_path}"))
}

pub fn open_with_default_app(raw_path: &str) -> Result<(), String> {
    let target_path = validate_local_target_path(raw_path)?;
    let is_dir = validate_default_app_target(&target_path)?;
    if is_dir {
        return reveal_in_file_explorer(&target_path);
    }

    #[cfg(windows)]
    {
        use super::win_util::to_wide_null;
        use windows_sys::Win32::UI::Shell::ShellExecuteW;
        use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

        let op_open = to_wide_null("open");
        let wide_path = to_wide_null(&target_path);
        let result = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                op_open.as_ptr(),
                wide_path.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                SW_SHOWNORMAL,
            )
        } as isize;

        // SE_ERR_NOASSOC (31): no default handler registered; fall back to Windows "Open with" dialog.
        if result == 31 {
            let op_openas = to_wide_null("openas");
            let fallback = unsafe {
                ShellExecuteW(
                    std::ptr::null_mut(),
                    op_openas.as_ptr(),
                    wide_path.as_ptr(),
                    std::ptr::null(),
                    std::ptr::null(),
                    SW_SHOWNORMAL,
                )
            } as isize;
            if fallback <= 32 {
                return Err(format!(
                    "No default application associated with file (code {fallback})."
                ));
            }
            return Ok(());
        }

        if result <= 32 {
            return Err(format!(
                "Failed to open file with default application (code {result})."
            ));
        }
        Ok(())
    }

    #[cfg(not(windows))]
    {
        let _ = target_path;
        Err("Opening with default application is only supported on Windows.".to_string())
    }
}

pub fn reveal_in_file_explorer(raw_path: &str) -> Result<(), String> {
    let target_path = validate_local_target_path(raw_path)?;
    let plan = plan_explorer_launch(&target_path)?;

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use std::process::{Command, Stdio};

        let explorer_exe = std::env::var_os("SystemRoot")
            .filter(|v| !v.is_empty())
            .map(|root| PathBuf::from(root).join("explorer.exe"))
            .filter(|p| p.is_file())
            .ok_or_else(|| "Windows Explorer executable not found.".to_string())?;

        let mut cmd = Command::new(&explorer_exe);
        match plan {
            ExplorerLaunchPlan::OpenDir(dir) => {
                cmd.arg(dir);
            }
            ExplorerLaunchPlan::SelectFile(file) => {
                // `validate_local_target_path` rejects `"` and control chars, and existing files never end with `\`.
                cmd.raw_arg(format!("/select,\"{file}\""));
            }
        }
        cmd.stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Failed to launch File Explorer: {e}"))?;
        Ok(())
    }

    #[cfg(not(windows))]
    {
        let _ = plan;
        Err("Reveal in File Explorer is only supported on Windows.".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_local_target_paths_and_rejects_injection_vectors() {
        assert!(validate_local_target_path("").is_err());
        assert!(validate_local_target_path("   ").is_err());
        assert!(validate_local_target_path("C:\\foo\0bar").is_err());
        assert!(validate_local_target_path("C:\\foo\nbar").is_err());
        assert!(validate_local_target_path("C:\\foo\"bar").is_err());
        assert!(validate_local_target_path("--flag").is_err());
        assert!(validate_local_target_path("-n10").is_err());
        assert!(validate_local_target_path(r"\\?\C:\Windows\win.ini").is_err());
        assert!(validate_local_target_path(r"\\.\pipe\evil").is_err());
        assert!(validate_local_target_path(r"\\attacker.local\share\file.txt").is_err());
        assert!(validate_local_target_path("//attacker.local/share/file.txt").is_err());

        let tmp = tempfile::tempdir().expect("tempdir");
        let file = tmp.path().join("hello.rs");
        fs::write(&file, b"fn main() {}").unwrap();
        let validated = validate_local_target_path(&file.to_string_lossy()).expect("valid file");
        assert!(!validated.starts_with(r"\\?\"));
        assert!(validated.ends_with("hello.rs"));
    }

    #[test]
    fn blocks_executable_and_script_extensions_for_default_app_launch() {
        let tmp = tempfile::tempdir().expect("tempdir");
        for blocked in [
            "payload.exe",
            "script.BAT",
            "run.cmd",
            "install.msi",
            "macro.vbs",
            "evil.js",
            "helper.ps1",
            "app.HTA",
            "shortcut.lnk",
            "tool.jar",
            "policy.reg",
        ] {
            let p = tmp.path().join(blocked);
            fs::write(&p, b"test").unwrap();
            let err = validate_default_app_target(&p.to_string_lossy())
                .expect_err(&format!("{blocked} must be blocked"));
            assert!(err.contains("Executable or script files cannot be launched"));
        }

        for allowed in ["App.tsx", "main.rs", "README.md", "config.json", "notes.txt", "doc.pdf", "Makefile"] {
            let p = tmp.path().join(allowed);
            fs::write(&p, b"safe").unwrap();
            assert!(
                !validate_default_app_target(&p.to_string_lossy()).unwrap(),
                "{allowed} should be allowed"
            );
        }

        assert!(validate_default_app_target(&tmp.path().to_string_lossy()).unwrap());

        let missing = tmp.path().join("missing.md");
        assert!(validate_default_app_target(&missing.to_string_lossy()).is_err());
    }

    #[test]
    fn plans_explorer_launch_for_existing_file_dir_and_missing_child() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let dir_str = validate_local_target_path(&tmp.path().to_string_lossy()).unwrap();
        assert_eq!(
            plan_explorer_launch(&dir_str).unwrap(),
            ExplorerLaunchPlan::OpenDir(dir_str.clone())
        );

        let file = tmp.path().join("notes.txt");
        fs::write(&file, b"hi").unwrap();
        let file_str = validate_local_target_path(&file.to_string_lossy()).unwrap();
        assert_eq!(
            plan_explorer_launch(&file_str).unwrap(),
            ExplorerLaunchPlan::SelectFile(file_str)
        );

        let missing = tmp.path().join("does_not_exist.ts");
        let missing_str = validate_local_target_path(&missing.to_string_lossy()).unwrap();
        assert_eq!(
            plan_explorer_launch(&missing_str).unwrap(),
            ExplorerLaunchPlan::OpenDir(dir_str)
        );
    }

    #[cfg(windows)]
    #[test]
    fn canonicalizes_existing_ancestor_for_missing_child_through_junction() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let real_dir = tmp.path().join("real_target");
        fs::create_dir(&real_dir).unwrap();
        let junction = tmp.path().join("short_alias_junction");

        let status = std::process::Command::new("cmd")
            .args([
                "/c",
                "mklink",
                "/J",
                &junction.to_string_lossy(),
                &real_dir.to_string_lossy(),
            ])
            .status()
            .expect("mklink /J");
        assert!(status.success(), "mklink /J should succeed without admin");

        let canonical_real = validate_local_target_path(&real_dir.to_string_lossy()).unwrap();
        let missing_via_junction = junction.join("nested").join("missing.ts");
        let validated_missing =
            validate_local_target_path(&missing_via_junction.to_string_lossy()).unwrap();
        assert_eq!(
            validated_missing,
            format!(r"{canonical_real}\nested\missing.ts")
        );

        assert_eq!(
            plan_explorer_launch(&validated_missing).unwrap(),
            ExplorerLaunchPlan::OpenDir(canonical_real.clone())
        );
        assert_eq!(
            plan_explorer_launch(&missing_via_junction.to_string_lossy()).unwrap(),
            ExplorerLaunchPlan::OpenDir(canonical_real)
        );

        let _ = fs::remove_dir(&junction);
    }
}
