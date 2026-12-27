use crate::core::error::{CoreError, CoreResult};
use crate::core::path_utils::validate_single_entry_name;

pub fn is_win_drive_seg(seg: &str) -> bool {
    let b = seg.as_bytes();
    b.len() == 2 && b[0].is_ascii_alphabetic() && b[1] == b':'
}

pub fn is_win_drive_root(normalized: &str) -> bool {
    let trimmed = normalized.trim_end_matches('/');
    trimmed.starts_with('/') && is_win_drive_seg(&trimmed[1..])
}

pub fn normalize_remote_path(raw: &str) -> String {
    let unified = raw.replace('\\', "/");
    let mut stack: Vec<&str> = Vec::new();
    for seg in unified.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                if !(stack.len() == 1 && is_win_drive_seg(stack[0])) {
                    stack.pop();
                }
            }
            s => stack.push(s),
        }
    }
    if stack.is_empty() {
        "/".to_string()
    } else if stack.len() == 1 && is_win_drive_seg(stack[0]) {
        format!("/{}/", stack[0])
    } else {
        format!("/{}", stack.join("/"))
    }
}

pub fn join_remote_path(base: &str, name: &str) -> CoreResult<String> {
    validate_single_entry_name(name)?;
    let normalized = normalize_remote_path(base);
    if normalized.ends_with('/') {
        Ok(format!("{normalized}{name}"))
    } else {
        Ok(format!("{normalized}/{name}"))
    }
}

pub fn parent_remote_path(path: &str) -> String {
    let normalized = normalize_remote_path(path);
    if normalized == "/" || is_win_drive_root(&normalized) {
        return normalized;
    }
    match normalized.rsplit_once('/') {
        Some(("", _)) | None => "/".to_string(),
        Some((parent, _)) => {
            if is_win_drive_root(parent) {
                format!("{}/", parent.trim_end_matches('/'))
            } else {
                parent.to_string()
            }
        }
    }
}

pub fn remote_file_name(path: &str) -> &str {
    let trimmed = path.trim_end_matches('/');
    trimmed.rsplit('/').next().unwrap_or("")
}

pub fn validate_octal_mode(mode: u32) -> CoreResult<u32> {
    if mode > 0o7777 {
        return Err(CoreError::Validation(format!(
            "Invalid POSIX mode: {mode:#o} (expected 0000..=7777)"
        )));
    }
    Ok(mode)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_and_joins_remote_paths() {
        assert_eq!(normalize_remote_path(""), "/");
        assert_eq!(normalize_remote_path("///"), "/");
        assert_eq!(
            normalize_remote_path("/var/log/../www/./html/"),
            "/var/www/html"
        );
        assert_eq!(normalize_remote_path("/../../etc"), "/etc");
        assert_eq!(normalize_remote_path("/C:/Users/demo"), "/C:/Users/demo");
        assert_eq!(normalize_remote_path("/C:/"), "/C:/");
        assert_eq!(normalize_remote_path("/C:"), "/C:/");
        assert_eq!(normalize_remote_path("/C:/../.."), "/C:/");
        assert_eq!(join_remote_path("/C:/", "Users").unwrap(), "/C:/Users");
        assert_eq!(
            join_remote_path("/home/user", "trailing_space ").unwrap(),
            "/home/user/trailing_space "
        );
        assert_eq!(
            join_remote_path("/home/user", "trailing_dot.").unwrap(),
            "/home/user/trailing_dot."
        );
    }

    #[test]
    fn extracts_parent_remote_path_and_file_name() {
        assert_eq!(parent_remote_path("/"), "/");
        assert_eq!(parent_remote_path("/var"), "/");
        assert_eq!(parent_remote_path("/var/log/nginx"), "/var/log");
        assert_eq!(parent_remote_path("/C:/"), "/C:/");
        assert_eq!(parent_remote_path("/C:/Users"), "/C:/");
        assert_eq!(
            parent_remote_path("/C:/Users/demo/AppData"),
            "/C:/Users/demo"
        );

        assert_eq!(remote_file_name("/"), "");
        assert_eq!(remote_file_name("/var/log"), "log");
        assert_eq!(remote_file_name("/var/log/"), "log");
        assert_eq!(remote_file_name("/C:/Users/demo.txt"), "demo.txt");
    }

    #[test]
    fn validates_octal_modes() {
        assert_eq!(validate_octal_mode(0).unwrap(), 0);
        assert_eq!(validate_octal_mode(0o644).unwrap(), 0o644);
        assert_eq!(validate_octal_mode(0o755).unwrap(), 0o755);
        assert_eq!(validate_octal_mode(0o4755).unwrap(), 0o4755);
        assert_eq!(validate_octal_mode(0o7777).unwrap(), 0o7777);
        assert!(validate_octal_mode(0o10000).is_err());
        assert!(validate_octal_mode(0o77777).is_err());
        assert!(validate_octal_mode(u32::MAX).is_err());
    }
}
