use std::sync::atomic::{AtomicBool, Ordering};

static HAS_NATIVE_WINDOW_BORDER: AtomicBool = AtomicBool::new(false);

pub fn has_native_window_border() -> bool {
    HAS_NATIVE_WINDOW_BORDER.load(Ordering::Relaxed)
}

pub(crate) fn parse_apps_use_light_theme(dword: Option<u32>) -> bool {
    match dword {
        Some(val) => val == 0,
        None => true,
    }
}

pub fn is_system_dark_mode() -> bool {
    #[cfg(target_os = "windows")]
    {
        use crate::infra::os::win_util::to_wide_null;
        use windows_sys::Win32::Foundation::ERROR_SUCCESS;
        use windows_sys::Win32::System::Registry::{
            RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ,
            REG_DWORD,
        };

        let key_path = to_wide_null("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize");
        let value_name = to_wide_null("AppsUseLightTheme");
        let mut hkey: HKEY = std::ptr::null_mut();
        let open_status = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                key_path.as_ptr(),
                0,
                KEY_READ,
                &mut hkey,
            )
        };
        if open_status != ERROR_SUCCESS || hkey.is_null() {
            return parse_apps_use_light_theme(None);
        }

        let mut data: u32 = 0;
        let mut data_len = std::mem::size_of::<u32>() as u32;
        let mut reg_type: u32 = 0;
        let query_status = unsafe {
            RegQueryValueExW(
                hkey,
                value_name.as_ptr(),
                std::ptr::null_mut(),
                &mut reg_type,
                (&mut data as *mut u32).cast::<u8>(),
                &mut data_len,
            )
        };
        unsafe {
            RegCloseKey(hkey);
        }

        if query_status == ERROR_SUCCESS && reg_type == REG_DWORD {
            parse_apps_use_light_theme(Some(data))
        } else {
            parse_apps_use_light_theme(None)
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        true
    }
}

pub fn configure_main_window(window: &tauri::WebviewWindow) {
    apply_window_theme(window, is_system_dark_mode());
}

pub fn apply_window_theme(window: &tauri::WebviewWindow, is_dark: bool) {
    // Avoid `window.set_theme`: tauri-runtime-wry mutates WebView2 PreferredColorScheme, breaking CSS `prefers-color-scheme`.
    let bg_color = if is_dark {
        tauri::window::Color(9, 13, 22, 255)
    } else {
        tauri::window::Color(248, 250, 252, 255)
    };
    let _ = window.set_background_color(Some(bg_color));

    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = window.hwnd() {
        use std::ffi::c_void;
        use std::sync::OnceLock;
        use windows_sys::Win32::Foundation::HWND;
        use windows_sys::Win32::Graphics::Dwm::{
            DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_USE_IMMERSIVE_DARK_MODE,
        };
        use windows_sys::Win32::Graphics::Gdi::CreateSolidBrush;
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            SetClassLongPtrW, GCLP_HBRBACKGROUND,
        };

        // COLORREF uses 0x00BBGGRR: dark (#090d16 / #1e293b) vs light (#f8fafc / #cbd5e1).
        const DARK_BG_COLORREF: u32 = 0x0016_0D09;
        const LIGHT_BG_COLORREF: u32 = 0x00FC_FAF8;
        const DARK_BORDER_COLORREF: u32 = 0x003B_291E;
        const LIGHT_BORDER_COLORREF: u32 = 0x00E1_D5CB;

        static DARK_BRUSH: OnceLock<isize> = OnceLock::new();
        static LIGHT_BRUSH: OnceLock<isize> = OnceLock::new();

        let raw_hwnd = hwnd.0 as HWND;
        let bg_brush = if is_dark {
            *DARK_BRUSH.get_or_init(|| unsafe { CreateSolidBrush(DARK_BG_COLORREF) as isize })
        } else {
            *LIGHT_BRUSH.get_or_init(|| unsafe { CreateSolidBrush(LIGHT_BG_COLORREF) as isize })
        };
        let border_colorref = if is_dark {
            DARK_BORDER_COLORREF
        } else {
            LIGHT_BORDER_COLORREF
        };

        unsafe {
            if bg_brush != 0 {
                SetClassLongPtrW(raw_hwnd, GCLP_HBRBACKGROUND, bg_brush);
            }

            let dark_mode: i32 = i32::from(is_dark);
            let _ = DwmSetWindowAttribute(
                raw_hwnd,
                DWMWA_USE_IMMERSIVE_DARK_MODE as u32,
                (&dark_mode as *const i32).cast::<c_void>(),
                std::mem::size_of::<i32>() as u32,
            );

            let hr = DwmSetWindowAttribute(
                raw_hwnd,
                DWMWA_BORDER_COLOR as u32,
                (&border_colorref as *const u32).cast::<c_void>(),
                std::mem::size_of::<u32>() as u32,
            );
            HAS_NATIVE_WINDOW_BORDER.store(hr == 0, Ordering::Relaxed);

            // Give frameless popup windows native Win11 rounded corners & shadow.
            const DWMWA_WINDOW_CORNER_PREFERENCE_ATTR: u32 = 33;
            const DWMWCP_ROUND_PREF: i32 = 2;
            let _ = DwmSetWindowAttribute(
                raw_hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE_ATTR,
                (&DWMWCP_ROUND_PREF as *const i32).cast::<c_void>(),
                std::mem::size_of::<i32>() as u32,
            );
        }
    }
}

#[cfg(test)]
mod tests {
    use super::parse_apps_use_light_theme;

    #[test]
    fn maps_windows_apps_use_light_theme_dword_to_dark_mode_flag() {
        assert!(parse_apps_use_light_theme(Some(0)));
        assert!(!parse_apps_use_light_theme(Some(1)));
        assert!(!parse_apps_use_light_theme(Some(2)));
        assert!(parse_apps_use_light_theme(None));
    }
}
