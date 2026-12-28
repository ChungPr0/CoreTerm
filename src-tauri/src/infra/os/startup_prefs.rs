use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[cfg(windows)]
use crate::core::defaults::APP_NAME;
use crate::core::defaults::DEFAULT_MCP_HTTP_PORT;

const PREFS_FILE_NAME: &str = "startup_prefs.json";

fn default_new_instance_behavior() -> String {
    "attach".to_string()
}

fn default_mcp_http_enabled() -> bool {
    true
}

fn default_mcp_http_port() -> u16 {
    DEFAULT_MCP_HTTP_PORT
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StartupPrefs {
    #[serde(default = "default_new_instance_behavior")]
    pub new_instance_behavior: String,
    #[serde(default)]
    pub mcp_enabled: bool,
    #[serde(default)]
    pub mcp_background_enabled: bool,
    #[serde(default)]
    pub mcp_stdio_auto_wake_enabled: bool,
    #[serde(default = "default_mcp_http_enabled")]
    pub mcp_http_enabled: bool,
    #[serde(default = "default_mcp_http_port")]
    pub mcp_http_port: u16,
    #[serde(default)]
    pub mcp_http_token: Option<String>,
}

impl Default for StartupPrefs {
    fn default() -> Self {
        Self {
            new_instance_behavior: default_new_instance_behavior(),
            mcp_enabled: false,
            mcp_background_enabled: false,
            mcp_stdio_auto_wake_enabled: false,
            mcp_http_enabled: default_mcp_http_enabled(),
            mcp_http_port: default_mcp_http_port(),
            mcp_http_token: None,
        }
    }
}

#[cfg(windows)]
pub fn resolve_early_app_data_dir() -> Option<PathBuf> {
    crate::infra::os::known_folders::known_folder_path(
        &windows_sys::Win32::UI::Shell::FOLDERID_RoamingAppData,
    )
    .map(|p| p.join(APP_NAME))
    .or_else(|| std::env::var_os("APPDATA").map(|p| PathBuf::from(p).join(APP_NAME)))
}

#[cfg(not(windows))]
pub fn resolve_early_app_data_dir() -> Option<PathBuf> {
    None
}

pub fn read_startup_prefs_from_dir(dir: &Path) -> StartupPrefs {
    let path = dir.join(PREFS_FILE_NAME);
    let Ok(bytes) = std::fs::read(path) else {
        return StartupPrefs::default();
    };
    serde_json::from_slice(&bytes).unwrap_or_default()
}

pub fn read_startup_prefs_early() -> StartupPrefs {
    let Some(dir) = resolve_early_app_data_dir() else {
        return StartupPrefs::default();
    };
    read_startup_prefs_from_dir(&dir)
}

fn save_startup_prefs(dir: &Path, prefs: &StartupPrefs) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("Failed to create app data dir: {e}"))?;
    let json =
        serde_json::to_vec(prefs).map_err(|e| format!("Failed to serialize startup prefs: {e}"))?;
    std::fs::write(dir.join(PREFS_FILE_NAME), json)
        .map_err(|e| format!("Failed to write startup prefs: {e}"))?;
    Ok(())
}

pub fn write_startup_prefs(dir: &Path, new_instance_behavior: &str) -> Result<(), String> {
    let normalized = if new_instance_behavior == "new_window" {
        "new_window".to_string()
    } else {
        "attach".to_string()
    };
    let mut prefs = read_startup_prefs_from_dir(dir);
    prefs.new_instance_behavior = normalized;
    save_startup_prefs(dir, &prefs)
}

pub fn write_mcp_enabled(dir: &Path, enabled: bool) -> Result<(), String> {
    let mut prefs = read_startup_prefs_from_dir(dir);
    prefs.mcp_enabled = enabled;
    save_startup_prefs(dir, &prefs)
}

pub fn write_mcp_background_enabled(dir: &Path, enabled: bool) -> Result<(), String> {
    let mut prefs = read_startup_prefs_from_dir(dir);
    prefs.mcp_background_enabled = enabled;
    save_startup_prefs(dir, &prefs)
}

pub fn write_mcp_stdio_auto_wake_enabled(dir: &Path, enabled: bool) -> Result<(), String> {
    let mut prefs = read_startup_prefs_from_dir(dir);
    prefs.mcp_stdio_auto_wake_enabled = enabled;
    save_startup_prefs(dir, &prefs)
}

pub fn write_mcp_http_prefs(
    dir: &Path,
    http_enabled: bool,
    http_port: u16,
    http_token: Option<String>,
) -> Result<(), String> {
    let mut prefs = read_startup_prefs_from_dir(dir);
    prefs.mcp_http_enabled = http_enabled;
    prefs.mcp_http_port = if http_port == 0 {
        DEFAULT_MCP_HTTP_PORT
    } else {
        http_port
    };
    prefs.mcp_http_token = http_token;
    save_startup_prefs(dir, &prefs)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_default_when_missing_and_round_trips_prefs() {
        let dir = tempfile::tempdir().expect("temp dir");
        assert_eq!(
            read_startup_prefs_from_dir(dir.path()),
            StartupPrefs::default()
        );

        write_startup_prefs(dir.path(), "new_window").expect("write new_window");
        assert_eq!(
            read_startup_prefs_from_dir(dir.path()).new_instance_behavior,
            "new_window"
        );

        write_mcp_enabled(dir.path(), true).expect("write mcp_enabled");
        assert!(read_startup_prefs_from_dir(dir.path()).mcp_enabled);

        write_mcp_background_enabled(dir.path(), true).expect("write mcp_background_enabled");
        assert!(read_startup_prefs_from_dir(dir.path()).mcp_background_enabled);
        assert!(!read_startup_prefs_from_dir(dir.path()).mcp_stdio_auto_wake_enabled);

        write_mcp_stdio_auto_wake_enabled(dir.path(), true)
            .expect("write mcp_stdio_auto_wake_enabled");
        assert!(read_startup_prefs_from_dir(dir.path()).mcp_stdio_auto_wake_enabled);

        write_mcp_http_prefs(dir.path(), true, 39100, Some("tok123".to_string()))
            .expect("write http prefs");
        let after_http = read_startup_prefs_from_dir(dir.path());
        assert!(after_http.mcp_http_enabled);
        assert_eq!(after_http.mcp_http_port, 39100);
        assert_eq!(after_http.mcp_http_token.as_deref(), Some("tok123"));

        write_startup_prefs(dir.path(), "invalid_value").expect("normalize invalid value");
        let after = read_startup_prefs_from_dir(dir.path());
        assert_eq!(after.new_instance_behavior, "attach");
        assert!(after.mcp_enabled);
        assert!(after.mcp_http_enabled);
    }
}
