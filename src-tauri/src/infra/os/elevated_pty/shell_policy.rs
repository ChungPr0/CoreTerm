use std::path::Component;
use std::path::Path;
#[cfg(windows)]
use std::path::Prefix;

use crate::core::path_utils::{clean_display_path, path_components_match_or_sub};

const ALLOWED_SHELLS: &[&str] = &["powershell", "pwsh", "cmd", "wsl", "bash"];

fn normalized_shell_stem(path: &Path) -> Option<String> {
    let raw_name = path.file_name()?.to_str()?.to_ascii_lowercase();
    if raw_name.is_empty() {
        return None;
    }
    Some(raw_name.strip_suffix(".exe").unwrap_or(&raw_name).to_string())
}

#[cfg(windows)]
fn is_local_drive_path(path: &Path) -> bool {
    match path.components().next() {
        Some(Component::Prefix(prefix)) => {
            matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_))
        }
        _ => false,
    }
}

#[cfg(windows)]
fn is_disallowed_windows_subdir(canon_parent: &Path) -> bool {
    let Some(win_dir) = crate::infra::os::known_folders::known_windows_dir() else {
        return false;
    };
    let canon_win = std::fs::canonicalize(&win_dir).unwrap_or(win_dir);
    for blocked in ["Temp", "Tasks", "Tracing", r"Registration\CRMLog"] {
        if path_components_match_or_sub(canon_parent, &canon_win.join(blocked)) {
            return true;
        }
    }
    false
}

fn is_trusted_elevated_parent_dir(canon_exe_path: &Path) -> bool {
    let Some(parent) = canon_exe_path.parent() else {
        return false;
    };
    if parent.as_os_str().is_empty() {
        return false;
    }

    #[cfg(windows)]
    {
        if !is_local_drive_path(canon_exe_path) || is_disallowed_windows_subdir(parent) {
            return false;
        }
        crate::infra::os::known_folders::trusted_elevated_shell_roots()
            .iter()
            .any(|root| path_components_match_or_sub(parent, root))
    }

    #[cfg(not(windows))]
    {
        [
            Path::new("/bin"),
            Path::new("/usr/bin"),
            Path::new("/usr/local/bin"),
        ]
        .iter()
        .any(|root| path_components_match_or_sub(parent, root))
    }
}

fn is_bare_filename(trimmed: &str) -> bool {
    if trimmed.contains(['\\', '/', ':']) {
        return false;
    }
    let mut comps = Path::new(trimmed).components();
    matches!(comps.next(), Some(Component::Normal(_))) && comps.next().is_none()
}

pub fn resolve_elevated_shell_executable(executable: &str) -> Result<String, String> {
    let trimmed = executable.trim().trim_matches('"');
    if trimmed.is_empty() {
        return Err("Elevated shell executable cannot be empty".to_string());
    }
    if !is_bare_filename(trimmed) {
        return Ok(trimmed.to_string());
    }

    let lower = trimmed.to_ascii_lowercase();
    let stem = lower.strip_suffix(".exe").unwrap_or(&lower);
    if !ALLOWED_SHELLS.contains(&stem) {
        return Err(format!(
            "Executable '{trimmed}' is not an authorized interactive shell for elevated execution"
        ));
    }

    #[cfg(windows)]
    let candidates = crate::infra::os::known_folders::trusted_system_shell_candidates(stem);
    #[cfg(not(windows))]
    let candidates = ["/bin", "/usr/bin", "/usr/local/bin"]
        .into_iter()
        .map(|d| Path::new(d).join(stem))
        .collect::<Vec<_>>();

    for candidate in candidates {
        if let Ok(canon) = std::fs::canonicalize(&candidate) {
            if canon.is_file() {
                return Ok(clean_display_path(&canon));
            }
        }
    }

    Err(format!(
        "Executable '{trimmed}' is not an authorized interactive shell for elevated execution"
    ))
}

/// Validates that an executable and arguments represent an authorized interactive shell for UAC-elevated execution.
pub fn validate_elevated_shell(executable: &str, args: &[String]) -> Result<(), String> {
    let trimmed_exe = executable.trim().trim_matches('"');
    if trimmed_exe.is_empty() {
        return Err("Elevated shell executable cannot be empty".to_string());
    }

    let unauthorized = || {
        Err(format!(
            "Executable '{trimmed_exe}' is not an authorized interactive shell for elevated execution"
        ))
    };

    let exe_path = Path::new(trimmed_exe);
    if !exe_path.is_absolute()
        || exe_path.components().any(|c| {
            matches!(c, Component::ParentDir) || matches!(c, Component::Normal(seg) if seg == "..")
        })
    {
        return unauthorized();
    }

    #[cfg(windows)]
    if !is_local_drive_path(exe_path) {
        return unauthorized();
    }

    let Some(raw_stem) = normalized_shell_stem(exe_path) else {
        return unauthorized();
    };
    if !ALLOWED_SHELLS.contains(&raw_stem.as_str()) {
        return unauthorized();
    }

    let Ok(canon_exe) = std::fs::canonicalize(exe_path) else {
        return unauthorized();
    };
    if !canon_exe.is_file() {
        return unauthorized();
    }

    let Some(canon_stem) = normalized_shell_stem(&canon_exe) else {
        return unauthorized();
    };
    if !ALLOWED_SHELLS.contains(&canon_stem.as_str())
        || !is_trusted_elevated_parent_dir(&canon_exe)
    {
        return unauthorized();
    }

    let name = canon_stem.as_str();
    let mut idx = 0;
    while idx < args.len() {
        let arg = &args[idx];
        if arg.contains(['\0', '\r', '\n']) {
            return Err("Elevated shell argument contains control or null bytes".to_string());
        }
        let lower = arg.trim().to_ascii_lowercase();

        match name {
            "cmd" => {
                if !matches!(lower.as_str(), "/d" | "/q") {
                    return Err(format!(
                        "Argument '{arg}' is not permitted for elevated cmd shell (non-interactive execution blocked)"
                    ));
                }
            }
            "powershell" | "pwsh" => {
                const ALLOWED_PS_FLAGS: &[&str] = &[
                    "-nologo",
                    "-noprofile",
                    "-noexit",
                    "-sta",
                    "-mta",
                    "/nologo",
                    "/noprofile",
                    "/noexit",
                ];
                if !ALLOWED_PS_FLAGS.contains(&lower.as_str()) {
                    return Err(format!(
                        "Argument '{arg}' is not permitted for elevated PowerShell shell (non-interactive execution blocked)"
                    ));
                }
            }
            "bash" => {
                if !matches!(lower.as_str(), "--login" | "-i" | "-l") {
                    return Err(format!(
                        "Argument '{arg}' is not permitted for elevated bash shell (non-interactive execution blocked)"
                    ));
                }
            }
            "wsl" => {
                if lower == "-d" || lower == "--distribution" {
                    let Some(distro) = args.get(idx + 1) else {
                        return Err(format!(
                            "Argument '{arg}' is not permitted for elevated WSL shell (non-interactive execution blocked)"
                        ));
                    };
                    let d_trim = distro.trim();
                    if d_trim.is_empty()
                        || d_trim.starts_with('-')
                        || distro.contains(['\0', '\r', '\n', '/', '\\'])
                    {
                        return Err(format!(
                            "Argument '{distro}' is not permitted for elevated WSL shell (non-interactive execution blocked)"
                        ));
                    }
                    idx += 2;
                    continue;
                }
                return Err(format!(
                    "Argument '{arg}' is not permitted for elevated WSL shell (non-interactive execution blocked)"
                ));
            }
            _ => {}
        }
        idx += 1;
    }

    Ok(())
}

pub fn resolve_and_validate_elevated_shell(
    executable: &str,
    args: &[String],
) -> Result<String, String> {
    let resolved = resolve_elevated_shell_executable(executable)?;
    validate_elevated_shell(&resolved, args)?;
    Ok(resolved)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn accepts_standard_interactive_shells() {
        assert!(validate_elevated_shell(
            r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe",
            &["-NoLogo".into()]
        )
        .is_ok());
        assert!(validate_elevated_shell(r"C:\Windows\System32\cmd.exe", &[]).is_ok());
        assert!(
            validate_elevated_shell(r"\\?\C:\Windows\System32\cmd.exe", &["/Q".into()]).is_ok()
        );

        for (candidate, args) in [
            (
                r"C:\Program Files\PowerShell\7\pwsh.exe",
                vec!["-NoLogo".into()],
            ),
            (
                r"C:\Program Files\Git\bin\bash.exe",
                vec!["--login".into(), "-i".into()],
            ),
            (
                r"C:\Windows\System32\wsl.exe",
                vec!["-d".into(), "Ubuntu".into()],
            ),
        ] {
            if Path::new(candidate).is_file() {
                assert!(validate_elevated_shell(candidate, &args).is_ok());
            }
        }
    }

    #[cfg(windows)]
    #[test]
    fn resolves_bare_shell_names_using_known_folders() {
        let cmd = resolve_and_validate_elevated_shell("cmd.exe", &[]).expect("resolve cmd.exe");
        assert!(Path::new(&cmd).is_absolute());

        let ps = resolve_and_validate_elevated_shell("powershell.exe", &["-NoLogo".into()])
            .expect("resolve powershell.exe");
        assert!(Path::new(&ps).is_absolute());

        assert!(resolve_elevated_shell_executable("calc.exe").is_err());
        assert!(resolve_elevated_shell_executable("").is_err());
    }

    #[test]
    fn rejects_bare_filenames_relative_paths_traversal_and_untrusted_dirs() {
        for bad in [
            "cmd.exe",
            "powershell.exe",
            "pwsh.exe",
            "wsl.exe",
            "bash.exe",
            r".\cmd.exe",
            r"System32\cmd.exe",
            r"C:\Windows\System32\..\System32\cmd.exe",
            r"C:\Windows\System32\..\..\Users\Public\cmd.exe",
            r"C:\Program Files\..\Windows\System32\cmd.exe",
            r"\\?\C:\Windows\System32\..\System32\cmd.exe",
            "calc.exe",
            r"C:\Windows\System32\notepad.exe",
            "",
            r"C:\Users\Public\cmd.exe",
            r"\\attacker\share\powershell.exe",
            r"C:\Windows\Temp\cmd.exe",
        ] {
            assert!(validate_elevated_shell(bad, &[]).is_err(), "{bad}");
        }
        assert!(validate_elevated_shell(
            r"C:\Windows\System32\cmd.exe",
            &["/Q\n".into()]
        )
        .is_err());
    }

    #[cfg(windows)]
    #[test]
    fn rejects_non_interactive_command_flags() {
        let cmd = r"C:\Windows\System32\cmd.exe";
        let ps = r"C:\Windows\System32\WindowsPowerShell\v1.0\powershell.exe";
        for args in [
            vec!["/c".into(), "whoami".into()],
            vec!["/k".into(), "whoami".into()],
            vec!["/cwhoami".into()],
        ] {
            assert!(validate_elevated_shell(cmd, &args).is_err());
        }
        for args in [
            vec!["-Command".into(), "whoami".into()],
            vec!["-com".into(), "whoami".into()],
            vec!["-c".into(), "whoami".into()],
            vec!["/c".into(), "whoami".into()],
            vec!["-EncodedCommand".into(), "dwBoAG8AYQBtAGkA".into()],
            vec!["-enc".into(), "dwBoAG8AYQBtAGkA".into()],
            vec!["-File".into(), "script.ps1".into()],
        ] {
            assert!(validate_elevated_shell(ps, &args).is_err());
        }

        let wsl = r"C:\Windows\System32\wsl.exe";
        if Path::new(wsl).is_file() {
            assert!(validate_elevated_shell(wsl, &["--exec".into(), "whoami".into()]).is_err());
            assert!(validate_elevated_shell(wsl, &["-e".into(), "whoami".into()]).is_err());
            assert!(validate_elevated_shell(wsl, &["whoami".into()]).is_err());
        }
    }
}
