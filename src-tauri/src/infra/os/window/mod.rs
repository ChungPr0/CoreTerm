mod fullscreen;
mod theme;

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::Manager;

pub use fullscreen::{
    set_window_fullscreen, toggle_window_fullscreen, toggle_window_maximize,
};
pub use theme::{
    apply_window_theme, configure_main_window, has_native_window_border, is_system_dark_mode,
};

use fullscreen::apply_fullscreen_on_current_thread;

static ALLOW_WINDOW_CLOSE: AtomicBool = AtomicBool::new(false);

pub fn allow_window_close() {
    ALLOW_WINDOW_CLOSE.store(true, Ordering::SeqCst);
}

pub fn is_window_close_allowed() -> bool {
    ALLOW_WINDOW_CLOSE.load(Ordering::SeqCst)
}

pub fn restore_and_focus_window(window: &tauri::WebviewWindow) {
    if window.is_minimized().unwrap_or(false) {
        let _ = window.unminimize();
    }
    if !window.is_visible().unwrap_or(false) {
        let _ = window.show();
    }
    let _ = window.set_focus();
}

pub fn close_window_and_aux(
    app: &tauri::AppHandle,
    window: &tauri::WebviewWindow,
) -> Result<(), String> {
    allow_window_close();
    if window.label() == "main" {
        if let Some(popup) =
            app.get_webview_window(crate::mcp::approval::APPROVAL_POPUP_WINDOW_LABEL)
        {
            let _ = popup.close();
        }
    }
    window.close().map_err(|e| e.to_string())
}

pub async fn dispatch_window_sys_command(
    window: &tauri::WebviewWindow,
    action: &str,
) -> Result<(), String> {
    match action {
        "restore" => {
            let (tx, rx) = tokio::sync::oneshot::channel();
            let win_clone = window.clone();
            window
                .run_on_main_thread(move || {
                    if win_clone.is_fullscreen().unwrap_or(false) {
                        let _ = apply_fullscreen_on_current_thread(&win_clone, false, false);
                    } else if win_clone.is_maximized().unwrap_or(false) {
                        let _ = win_clone.unmaximize();
                    }
                    let _ = tx.send(());
                })
                .map_err(|e| e.to_string())?;
            let _ = rx.await;
        }
        "minimize" => {
            window.minimize().map_err(|e| e.to_string())?;
        }
        "maximize" => {
            let (tx, rx) = tokio::sync::oneshot::channel();
            let win_clone = window.clone();
            window
                .run_on_main_thread(move || {
                    if win_clone.is_fullscreen().unwrap_or(false) {
                        let _ = apply_fullscreen_on_current_thread(&win_clone, false, true);
                    } else if !win_clone.is_maximized().unwrap_or(false) {
                        let _ = win_clone.maximize();
                    }
                    let _ = tx.send(());
                })
                .map_err(|e| e.to_string())?;
            let _ = rx.await;
        }
        "close" => {
            close_window_and_aux(window.app_handle(), window)?;
        }
        "move" | "size" => {
            if window.is_maximized().unwrap_or(false) || window.is_fullscreen().unwrap_or(false) {
                return Ok(());
            }
        }
        other => return Err(format!("Unsupported window command: {other}")),
    }
    Ok(())
}
