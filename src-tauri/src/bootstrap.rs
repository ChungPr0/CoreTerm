use std::path::Path;

use tauri::{AppHandle, Emitter, Manager};

use crate::core::path_utils::clean_display_path_str;
use crate::infra::os::elevated_pty::{run_elevated_worker, ELEVATED_PTY_FLAG};
use crate::infra::os::{startup, startup_prefs, tray};
use crate::ipc::commands::AppState;
use crate::ipc::events::{EVENT_OPEN_DIRECTORY, EVENT_OPEN_FILE, EVENT_OPEN_NEW_TAB};
use crate::mcp::{run_mcp_stdio_bridge, MCP_BRIDGE_FLAG};
use crate::pty::askpass::{run_askpass_helper, should_run_askpass_helper, ASKPASS_FLAG};

/// Runs elevated ConPTY named-pipe relay, SSH askpass helper, MCP stdio bridge, or CLI flags before GUI bootstrap.
pub fn maybe_run_cli_helpers() -> Option<i32> {
    if should_run_askpass_helper() {
        return Some(run_askpass_helper());
    }
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Some(first) = args.first() {
        if first == MCP_BRIDGE_FLAG {
            return Some(run_mcp_stdio_bridge());
        }
        if first == ASKPASS_FLAG {
            return Some(run_askpass_helper());
        }
        if first == ELEVATED_PTY_FLAG {
            return Some(run_elevated_worker(&args[1..]));
        }
        if first == "--register-context-menu" {
            match crate::infra::os::context_menu::register_context_menu() {
                Ok(_) => {
                    println!("Successfully registered 'Open in CoreTerm' context menu.");
                    return Some(0);
                }
                Err(e) => {
                    eprintln!("Failed to register context menu: {e}");
                    return Some(1);
                }
            }
        }
        if first == "--unregister-context-menu" {
            let _ = crate::infra::os::context_menu::unregister_context_menu();
            println!("Successfully unregistered 'Open in CoreTerm' context menu.");
            return Some(0);
        }
    }
    None
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LaunchTarget {
    Directory(String),
    File(String),
}

/// Resolves CLI/Explorer paths and strips `\\?\` prefixes that pollute PowerShell prompt titles.
pub fn parse_clean_launch_target_with_base(
    raw: &str,
    base_dir: Option<&Path>,
) -> Option<LaunchTarget> {
    if raw.starts_with('-') {
        return None;
    }
    let trimmed = raw.trim().trim_matches('"');
    if trimmed.is_empty() {
        return None;
    }
    let normalized = if cfg!(windows) && trimmed.len() == 2 && trimmed.as_bytes()[1] == b':' {
        format!("{trimmed}\\")
    } else {
        trimmed.to_string()
    };
    let raw_path = Path::new(&normalized);
    let resolved_path = if raw_path.is_absolute() {
        raw_path.to_path_buf()
    } else if let Some(base) = base_dir {
        base.join(raw_path)
    } else {
        std::env::current_dir()
            .map(|cwd| cwd.join(raw_path))
            .unwrap_or_else(|_| raw_path.to_path_buf())
    };
    let meta = std::fs::metadata(&resolved_path).ok()?;
    let abs_path = if raw_path.is_absolute() {
        resolved_path
    } else {
        std::fs::canonicalize(&resolved_path).unwrap_or(resolved_path)
    };
    let clean = clean_display_path_str(&abs_path.to_string_lossy());
    if meta.is_dir() {
        Some(LaunchTarget::Directory(clean))
    } else if meta.is_file() {
        Some(LaunchTarget::File(clean))
    } else {
        None
    }
}

pub fn parse_clean_launch_target(raw: &str) -> Option<LaunchTarget> {
    parse_clean_launch_target_with_base(raw, None)
}

pub fn collect_startup_launch_targets() -> (Option<String>, Vec<String>) {
    let mut launch_dir: Option<String> = None;
    let mut launch_files: Vec<String> = Vec::new();
    for target in std::env::args()
        .skip(1)
        .filter_map(|arg| parse_clean_launch_target(&arg))
    {
        match target {
            LaunchTarget::Directory(dir) => {
                if launch_dir.is_none() {
                    launch_dir = Some(dir);
                }
            }
            LaunchTarget::File(file) => launch_files.push(file),
        }
    }
    (launch_dir, launch_files)
}

pub fn handle_single_instance_launch(app: &AppHandle, argv: Vec<String>, cwd: String) {
    // Ignore silent background relaunches when the primary instance is already running.
    if argv
        .iter()
        .skip(1)
        .any(|arg| arg == startup::BACKGROUND_LAUNCH_FLAG)
    {
        return;
    }

    let base_dir = Path::new(&cwd);
    let targets: Vec<LaunchTarget> = argv
        .into_iter()
        .skip(1)
        .filter_map(|arg| parse_clean_launch_target_with_base(&arg, Some(base_dir)))
        .collect();

    let was_hidden = app
        .get_webview_window("main")
        .is_some_and(|w| !w.is_visible().unwrap_or(false));

    let live_prefs = app
        .path()
        .app_data_dir()
        .ok()
        .map(|dir| startup_prefs::read_startup_prefs_from_dir(&dir))
        .unwrap_or_default();
    if live_prefs.new_instance_behavior == "new_window" && !was_hidden {
        if let Ok(exe) = std::env::current_exe() {
            let mut cmd = std::process::Command::new(exe);
            cmd.arg("--new-window");
            for target in &targets {
                match target {
                    LaunchTarget::Directory(dir) => {
                        cmd.arg(dir);
                    }
                    LaunchTarget::File(file) => {
                        cmd.arg(file);
                    }
                }
            }
            if !cwd.is_empty() && base_dir.is_dir() {
                cmd.current_dir(base_dir);
            }
            let _ = cmd.spawn();
        }
        return;
    }

    if targets.is_empty() && was_hidden {
        tray::restore_main_window(app, false);
        return;
    }

    if let Some(state) = app.try_state::<AppState>() {
        state.mcp.mark_user_opened_window();
    }
    if let Some(main_win) = app.get_webview_window("main") {
        crate::infra::os::restore_and_focus_window(&main_win);
    }

    if targets.is_empty() {
        let _ = app.emit(EVENT_OPEN_NEW_TAB, ());
        return;
    }

    for target in targets {
        match target {
            LaunchTarget::Directory(dir) => {
                let _ = app.emit(EVENT_OPEN_DIRECTORY, dir);
            }
            LaunchTarget::File(file) => {
                let _ = app.emit(EVENT_OPEN_FILE, file);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_directory_and_file_launch_targets() {
        let temp_dir = std::env::temp_dir().join(format!(
            "coreterm_launch_target_test_{}",
            std::process::id()
        ));
        let _ = std::fs::create_dir_all(&temp_dir);
        let temp_file = temp_dir.join("sample.txt");
        std::fs::write(&temp_file, "hello").expect("write temp file");

        let dir_str = temp_dir.to_string_lossy().to_string();
        let file_str = temp_file.to_string_lossy().to_string();

        assert!(matches!(
            parse_clean_launch_target(&dir_str),
            Some(LaunchTarget::Directory(_))
        ));
        assert!(matches!(
            parse_clean_launch_target(&format!("\"{file_str}\"")),
            Some(LaunchTarget::File(_))
        ));
        assert!(matches!(
            parse_clean_launch_target_with_base("sample.txt", Some(&temp_dir)),
            Some(LaunchTarget::File(p)) if p.ends_with("sample.txt")
        ));
        assert_eq!(parse_clean_launch_target("--register-context-menu"), None);
        assert_eq!(parse_clean_launch_target(""), None);
        assert_eq!(
            parse_clean_launch_target(&temp_dir.join("nonexistent_12345.txt").to_string_lossy()),
            None
        );

        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}
