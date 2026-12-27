use serde::{Deserialize, Serialize};
#[cfg(windows)]
use super::win_util::{resolve_registered_exe_path, to_wide_null};
#[cfg(windows)]
use crate::core::defaults::APP_NAME;
#[cfg(windows)]
use windows_sys::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS};
#[cfg(windows)]
use windows_sys::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW,
    HKEY, HKEY_CURRENT_USER, KEY_READ, KEY_SET_VALUE, REG_OPTION_NON_VOLATILE, REG_SZ,
};

#[cfg(windows)]
const RUN_KEY_PATH: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";

pub const BACKGROUND_LAUNCH_FLAG: &str = "--background";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum StartupMode {
    Off,
    Window,
    Background,
}

pub(crate) fn classify_startup_command(cmd: Option<&str>) -> StartupMode {
    match cmd {
        None => StartupMode::Off,
        Some(c) if is_background_startup_command(c) => StartupMode::Background,
        Some(_) => StartupMode::Window,
    }
}

pub(crate) fn expected_startup_command(exe_str: &str) -> String {
    format!("\"{exe_str}\"")
}

pub(crate) fn expected_background_startup_command(exe_str: &str) -> String {
    format!("\"{exe_str}\" {BACKGROUND_LAUNCH_FLAG}")
}

pub(crate) fn is_background_startup_command(cmd: &str) -> bool {
    let trimmed = cmd.trim();
    let args_part = if let Some(rest) = trimmed.strip_prefix('"') {
        rest.split_once('"').map(|(_, after)| after).unwrap_or("")
    } else {
        trimmed
            .split_once(char::is_whitespace)
            .map(|(_, after)| after)
            .unwrap_or("")
    };
    args_part
        .split_whitespace()
        .any(|part| part.eq_ignore_ascii_case(BACKGROUND_LAUNCH_FLAG))
}

pub(crate) fn is_unc_or_network_path(path: &std::path::Path) -> bool {
    let cleaned = crate::core::path_utils::clean_display_path(path);
    cleaned.starts_with(r"\\") || cleaned.starts_with("//")
}

#[cfg(windows)]
fn get_registered_startup_command() -> Option<String> {
    let wide_path = to_wide_null(RUN_KEY_PATH);
    let mut hkey: HKEY = std::ptr::null_mut();
    let status = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            wide_path.as_ptr(),
            0,
            KEY_READ,
            &mut hkey,
        )
    };
    if status != ERROR_SUCCESS || hkey.is_null() {
        return None;
    }

    let wide_name = to_wide_null(APP_NAME);
    let mut buf = [0u16; 1024];
    let mut len = (buf.len() * std::mem::size_of::<u16>()) as u32;
    let res = unsafe {
        RegQueryValueExW(
            hkey,
            wide_name.as_ptr(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            buf.as_mut_ptr() as *mut u8,
            &mut len,
        )
    };
    unsafe { RegCloseKey(hkey) };

    if res != ERROR_SUCCESS || len == 0 {
        return None;
    }
    let u16_slice = &buf[..(len as usize / std::mem::size_of::<u16>())];
    let val = String::from_utf16_lossy(u16_slice)
        .trim_matches('\0')
        .trim()
        .to_string();
    (!val.is_empty()).then_some(val)
}

#[cfg(windows)]
pub fn get_startup_mode() -> StartupMode {
    classify_startup_command(get_registered_startup_command().as_deref())
}

#[cfg(not(windows))]
pub fn get_startup_mode() -> StartupMode {
    StartupMode::Off
}

#[cfg(windows)]
fn register_startup_with_flag(background: bool) -> Result<(), String> {
    let exe = resolve_registered_exe_path("Windows startup")?;
    if is_unc_or_network_path(&exe) {
        return Err("Cannot register network or UNC executable to Windows startup.".to_string());
    }

    let wide_path = to_wide_null(RUN_KEY_PATH);
    let mut hkey: HKEY = std::ptr::null_mut();
    let res = unsafe {
        RegCreateKeyExW(
            HKEY_CURRENT_USER,
            wide_path.as_ptr(),
            0,
            std::ptr::null(),
            REG_OPTION_NON_VOLATILE,
            KEY_SET_VALUE,
            std::ptr::null(),
            &mut hkey,
            std::ptr::null_mut(),
        )
    };
    if res != ERROR_SUCCESS || hkey.is_null() {
        return Err(format!("RegCreateKeyExW failed with code {res}"));
    }

    let exe_str = exe.to_string_lossy();
    let val = if background {
        expected_background_startup_command(&exe_str)
    } else {
        expected_startup_command(&exe_str)
    };
    let wide_val = to_wide_null(&val);
    let byte_len = (wide_val.len() * std::mem::size_of::<u16>()) as u32;
    let wide_name = to_wide_null(APP_NAME);
    let status = unsafe {
        RegSetValueExW(
            hkey,
            wide_name.as_ptr(),
            0,
            REG_SZ,
            wide_val.as_ptr() as *const u8,
            byte_len,
        )
    };
    unsafe { RegCloseKey(hkey) };

    if status == ERROR_SUCCESS {
        Ok(())
    } else {
        Err(format!("RegSetValueExW failed with code {status}"))
    }
}

#[cfg(windows)]
pub fn set_startup_mode(
    mode: StartupMode,
    mcp_background_active: bool,
) -> Result<StartupMode, String> {
    match mode {
        StartupMode::Off => unregister_startup()?,
        StartupMode::Window => register_startup_with_flag(false)?,
        StartupMode::Background => {
            if !mcp_background_active {
                return Err(
                    "MCP background tray mode must be enabled for silent Windows startup."
                        .to_string(),
                );
            }
            register_startup_with_flag(true)?;
        }
    }
    Ok(get_startup_mode())
}

#[cfg(not(windows))]
pub fn set_startup_mode(
    mode: StartupMode,
    _mcp_background_active: bool,
) -> Result<StartupMode, String> {
    if mode == StartupMode::Off {
        Ok(StartupMode::Off)
    } else {
        Err("Windows startup registration is only supported on Windows".to_string())
    }
}

#[cfg(windows)]
pub fn unregister_startup() -> Result<(), String> {
    let wide_path = to_wide_null(RUN_KEY_PATH);
    let mut hkey: HKEY = std::ptr::null_mut();
    let status = unsafe {
        RegOpenKeyExW(
            HKEY_CURRENT_USER,
            wide_path.as_ptr(),
            0,
            KEY_SET_VALUE,
            &mut hkey,
        )
    };
    if status == ERROR_FILE_NOT_FOUND {
        return Ok(());
    }
    if status != ERROR_SUCCESS || hkey.is_null() {
        return Err(format!("RegOpenKeyExW failed with code {status}"));
    }

    let wide_name = to_wide_null(APP_NAME);
    let del_status = unsafe { RegDeleteValueW(hkey, wide_name.as_ptr()) };
    unsafe { RegCloseKey(hkey) };

    if del_status == ERROR_SUCCESS || del_status == ERROR_FILE_NOT_FOUND {
        Ok(())
    } else {
        Err(format!("RegDeleteValueW failed with code {del_status}"))
    }
}

#[cfg(not(windows))]
pub fn unregister_startup() -> Result<(), String> {
    Ok(())
}

#[cfg(windows)]
pub fn clear_background_startup_if_inactive(mcp_background_active: bool) {
    if !mcp_background_active && get_startup_mode() == StartupMode::Background {
        let _ = unregister_startup();
    }
}

#[cfg(not(windows))]
pub fn clear_background_startup_if_inactive(_mcp_background_active: bool) {}

#[cfg(windows)]
pub fn sync_startup_if_enabled(app_data_dir: &std::path::Path) {
    let prefs = crate::infra::os::startup_prefs::read_startup_prefs_from_dir(app_data_dir);
    clear_background_startup_if_inactive(prefs.mcp_enabled && prefs.mcp_background_enabled);

    let Some(registered_cmd) = get_registered_startup_command() else {
        return;
    };

    let is_bg = is_background_startup_command(&registered_cmd);

    #[cfg(debug_assertions)]
    {
        if (registered_cmd.contains(r"\target\debug\") || registered_cmd.contains("/target/debug/"))
            && register_startup_with_flag(is_bg).is_err()
        {
            let _ = unregister_startup();
        }
    }

    #[cfg(not(debug_assertions))]
    {
        if !crate::infra::os::detect_install_kind().can_install_in_app() {
            return;
        }
        if let Ok(exe) = std::env::current_exe() {
            let exe_str = exe.to_string_lossy();
            let expected = if is_bg {
                expected_background_startup_command(&exe_str)
            } else {
                expected_startup_command(&exe_str)
            };
            if !registered_cmd.eq_ignore_ascii_case(&expected) {
                let _ = register_startup_with_flag(is_bg);
            }
        }
    }
}

#[cfg(not(windows))]
pub fn sync_startup_if_enabled(_app_data_dir: &std::path::Path) {}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn builds_exact_quoted_startup_command_and_detects_network_paths() {
        let expected = expected_startup_command(r"C:\Program Files\CoreTerm\coreterm.exe");
        assert_eq!(expected, r#""C:\Program Files\CoreTerm\coreterm.exe""#);
        assert!(expected.eq_ignore_ascii_case(r#""c:\program files\coreterm\coreterm.exe""#));
        assert!(
            !r#""C:\Program Files\CoreTerm\coreterm.exe" --injected"#
                .eq_ignore_ascii_case(&expected)
        );

        let bg = expected_background_startup_command(r"C:\Program Files\CoreTerm\coreterm.exe");
        assert_eq!(bg, r#""C:\Program Files\CoreTerm\coreterm.exe" --background"#);
        assert!(is_background_startup_command(&bg));
        assert!(!is_background_startup_command(&expected));
        assert!(!is_background_startup_command(
            r#""C:\tools --background\coreterm.exe""#
        ));
        assert_eq!(classify_startup_command(None), StartupMode::Off);
        assert_eq!(classify_startup_command(Some(&expected)), StartupMode::Window);
        assert_eq!(classify_startup_command(Some(&bg)), StartupMode::Background);
        assert!(set_startup_mode(StartupMode::Background, false).is_err());

        assert!(is_unc_or_network_path(Path::new(
            r"\\fileserver\share\coreterm.exe"
        )));
        assert!(is_unc_or_network_path(Path::new(
            r"\\?\UNC\fileserver\share\coreterm.exe"
        )));
        assert!(!is_unc_or_network_path(Path::new(
            r"C:\Program Files\CoreTerm\coreterm.exe"
        )));
    }
}
