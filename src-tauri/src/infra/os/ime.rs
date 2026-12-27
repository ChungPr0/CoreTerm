pub fn apply_ime_mode(window: &tauri::WebviewWindow, mode: &str) {
    if mode != "alphanumeric" {
        return;
    }

    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = window.hwnd() {
        use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM};
        use windows_sys::Win32::UI::Input::Ime::{
            ImmGetContext, ImmReleaseContext, ImmSetOpenStatus,
        };
        use windows_sys::Win32::UI::WindowsAndMessaging::EnumChildWindows;

        unsafe extern "system" fn close_ime_on_child(child: HWND, _lparam: LPARAM) -> BOOL {
            let himc = ImmGetContext(child);
            if !himc.is_null() {
                let _ = ImmSetOpenStatus(himc, 0);
                let _ = ImmReleaseContext(child, himc);
            }
            1
        }

        let raw_hwnd = hwnd.0 as HWND;
        unsafe {
            let himc = ImmGetContext(raw_hwnd);
            if !himc.is_null() {
                let _ = ImmSetOpenStatus(himc, 0);
                let _ = ImmReleaseContext(raw_hwnd, himc);
            }
            let _ = EnumChildWindows(raw_hwnd, Some(close_ime_on_child), 0);
        }
    }

    #[cfg(not(target_os = "windows"))]
    let _ = window;
}
