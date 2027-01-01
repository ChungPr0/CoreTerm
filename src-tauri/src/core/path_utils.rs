use std::cmp::Ordering;
use std::path::{Component, Path, PathBuf};

use crate::core::error::{CoreError, CoreResult};

const WIN_RESERVED: &[&str] = &[
    "CON", "PRN", "AUX", "NUL", "CLOCK$", "CONIN$", "CONOUT$", "COM1", "COM2", "COM3", "COM4",
    "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6",
    "LPT7", "LPT8", "LPT9", "COM¹", "COM²", "COM³", "LPT¹", "LPT²", "LPT³",
];

/// Strips Windows extended-length (`\\?\` or `\\?\UNC\`) prefixes for UI and shell display.
pub fn clean_display_path(path: &Path) -> String {
    clean_display_path_str(&path.to_string_lossy())
}

pub fn clean_display_path_str(raw: &str) -> String {
    if let Some(unc) = raw.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{unc}")
    } else if let Some(stripped) = raw.strip_prefix(r"\\?\") {
        stripped.to_string()
    } else {
        raw.to_string()
    }
}

/// Lexically resolves `.` and `..` components without touching the filesystem.
pub fn lexically_normalize_path(path: &Path) -> PathBuf {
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

pub fn normalized_path_components(path: &Path) -> Vec<String> {
    let cleaned = clean_display_path(path);
    Path::new(&cleaned)
        .components()
        .map(|c| c.as_os_str().to_string_lossy().to_lowercase())
        .collect()
}

pub fn path_components_match_or_sub(target: &Path, root: &Path) -> bool {
    let target_comps = normalized_path_components(target);
    let root_comps = normalized_path_components(root);
    if target_comps.len() < root_comps.len() || root_comps.is_empty() {
        return false;
    }
    target_comps[..root_comps.len()] == root_comps[..]
}

pub fn path_components_equal(target: &Path, other: &Path) -> bool {
    normalized_path_components(target) == normalized_path_components(other)
}

pub fn validate_single_entry_name(name: &str) -> CoreResult<&str> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err(CoreError::Validation(
            "Entry name cannot be empty".to_string(),
        ));
    }
    if trimmed == "." || trimmed == ".." {
        return Err(CoreError::Validation(format!(
            "Invalid entry name: '{trimmed}'"
        )));
    }
    if name.contains('/') || name.contains('\\') || name.contains('\0') {
        return Err(CoreError::Validation(format!(
            "Entry name cannot contain path separators or null bytes: '{trimmed}'"
        )));
    }
    Ok(trimmed)
}

pub fn validate_windows_file_name(name: &str) -> CoreResult<()> {
    let valid = validate_single_entry_name(name)?;
    if name.chars().any(|c| (c as u32) < 0x20 || c == '\x7f')
        || valid
            .chars()
            .any(|c| matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*'))
    {
        return Err(CoreError::Validation(format!(
            "Filename contains characters disallowed on Windows: '{name}'"
        )));
    }
    if name.ends_with(' ') || name.ends_with('.') || valid.ends_with('.') {
        return Err(CoreError::Validation(format!(
            "Windows filename cannot end with a space or dot: '{name}'"
        )));
    }

    let stem = valid.split('.').next().unwrap_or("").trim().to_uppercase();
    if WIN_RESERVED.contains(&stem.as_str()) {
        return Err(CoreError::Validation(format!(
            "Filename uses a reserved Windows device name: '{name}'"
        )));
    }
    Ok(())
}

/// Joins untrusted remote relative segments onto a Windows base directory safely.
pub fn safe_join_windows_relative(
    base_dir: &Path,
    relative_segments: &[String],
) -> CoreResult<PathBuf> {
    let mut target = base_dir.to_path_buf();
    for seg in relative_segments {
        let valid = validate_single_entry_name(seg)?;
        validate_windows_file_name(seg)?;
        target.push(valid);
    }
    Ok(target)
}

pub fn next_numbered_name(file_name: &str, attempt: usize) -> String {
    if let Some(dot_idx) = file_name.rfind('.') {
        if dot_idx > 0 {
            let (stem, ext) = file_name.split_at(dot_idx);
            return format!("{stem} ({attempt}){ext}");
        }
    }
    format!("{file_name} ({attempt})")
}

pub fn sort_entries_dir_first<T, FDir, FName>(entries: &mut [T], is_dir: FDir, name: FName)
where
    FDir: Fn(&T) -> bool,
    FName: Fn(&T) -> &str,
{
    entries.sort_by(|a, b| match (is_dir(a), is_dir(b)) {
        (true, false) => Ordering::Less,
        (false, true) => Ordering::Greater,
        _ => name(a).to_lowercase().cmp(&name(b).to_lowercase()),
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_extended_length_prefixes_before_component_comparison() {
        let normal = Path::new(r"C:\Windows\System32\drivers\etc\hosts");
        let verbatim = Path::new(r"\\?\C:\Windows");
        assert!(path_components_match_or_sub(normal, verbatim));
        assert!(path_components_match_or_sub(
            Path::new(r"\\?\C:\Windows\NonExistent\Sub\file.dll"),
            Path::new(r"C:\Windows")
        ));
        assert!(path_components_equal(
            Path::new(r"\\?\C:\Windows"),
            Path::new(r"c:\windows")
        ));
    }

    #[test]
    fn safe_join_windows_relative_blocks_traversal_and_reserved() {
        let base = Path::new("C:\\Users\\demo\\Downloads");
        assert!(safe_join_windows_relative(base, &["..".into(), "evil.txt".into()]).is_err());
        assert!(safe_join_windows_relative(base, &["sub/dir".into()]).is_err());
        assert!(safe_join_windows_relative(base, &["CON.txt".into()]).is_err());
        assert!(safe_join_windows_relative(base, &[" CON.txt".into()]).is_err());
        assert!(safe_join_windows_relative(base, &["CON .txt".into()]).is_err());
        assert!(safe_join_windows_relative(base, &["NUL   .dat".into()]).is_err());
        assert!(safe_join_windows_relative(base, &["nul".into()]).is_err());
        assert!(safe_join_windows_relative(base, &["clock$.txt".into()]).is_err());
        assert!(safe_join_windows_relative(base, &["conin$.dat".into()]).is_err());
        assert!(safe_join_windows_relative(base, &["conout$".into()]).is_err());
        assert!(safe_join_windows_relative(base, &["COM¹".into()]).is_err());
        assert!(safe_join_windows_relative(base, &["com¹.log".into()]).is_err());
        assert!(safe_join_windows_relative(base, &["lpt²".into()]).is_err());
        assert!(safe_join_windows_relative(base, &["bad:name".into()]).is_err());
        assert!(safe_join_windows_relative(base, &["trailing.".into()]).is_err());
        assert!(safe_join_windows_relative(base, &["evil.txt\n".into()]).is_err());

        let ok = safe_join_windows_relative(base, &["app".into(), "config.json".into()]).unwrap();
        assert_eq!(ok, base.join("app").join("config.json"));
    }

    #[test]
    fn validates_single_entry_and_windows_file_names() {
        assert!(validate_single_entry_name("").is_err());
        assert!(validate_single_entry_name("   ").is_err());
        assert!(validate_single_entry_name(".").is_err());
        assert!(validate_single_entry_name("..").is_err());
        assert!(validate_single_entry_name("foo/bar").is_err());
        assert!(validate_single_entry_name("foo\\bar").is_err());
        assert!(validate_single_entry_name("foo\0bar").is_err());
        assert_eq!(
            validate_single_entry_name("  valid_name.txt  ").unwrap(),
            "valid_name.txt"
        );
        assert_eq!(
            validate_single_entry_name("tệp_tiếng_việt.doc").unwrap(),
            "tệp_tiếng_việt.doc"
        );

        for invalid in [
            "CON",
            "con",
            "CON .txt",
            "Prn.txt",
            "AUX.tar.gz",
            "NUL",
            "com1.log",
            "com1 .log",
            "lpt9",
            "trailing_space ",
            "trailing_dot.",
            "has:colon",
            "has*star",
            "has?question",
            "has\"quote",
            "has<less",
            "has>greater",
            "has|pipe",
            "control\x05char",
            "tab\tchar",
            "newline\nchar",
            "trailing_newline.txt\n",
            "\tleading_tab.txt",
        ] {
            assert!(validate_windows_file_name(invalid).is_err(), "{invalid}");
        }

        assert!(validate_windows_file_name("regular_file.txt").is_ok());
        assert!(validate_windows_file_name(".gitignore").is_ok());
        assert!(validate_windows_file_name("📁 Vietnamese_tệp.pdf").is_ok());
    }

    #[test]
    fn formats_numbered_names() {
        assert_eq!(next_numbered_name("archive.zip", 1), "archive (1).zip");
        assert_eq!(
            next_numbered_name("archive.tar.gz", 2),
            "archive.tar (2).gz"
        );
        assert_eq!(next_numbered_name(".env", 2), ".env (2)");
        assert_eq!(next_numbered_name("README", 3), "README (3)");
        assert_eq!(next_numbered_name(".gitignore", 1), ".gitignore (1)");
    }

    #[test]
    fn lexically_normalizes_dot_and_parent_segments() {
        assert_eq!(
            lexically_normalize_path(Path::new("/var/www/../log/./nginx.conf")),
            PathBuf::from("/var/log/nginx.conf")
        );
        #[cfg(windows)]
        {
            assert_eq!(
                lexically_normalize_path(Path::new(r"D:\Workspace\core_term\src\..\README.md")),
                PathBuf::from(r"D:\Workspace\core_term\README.md")
            );
            assert_eq!(
                lexically_normalize_path(Path::new(r"C:\.\a\b\..\..\..")),
                PathBuf::from(r"C:\")
            );
        }
    }
}
