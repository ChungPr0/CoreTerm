use serde::Serialize;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

use crate::ipc::commands::AppState;
use crate::ipc::events::EVENT_TRAY_SHOW_WINDOW;

pub const TRAY_ID: &str = "coreterm-mcp-tray";
const MENU_OPEN: &str = "tray_open";
const MENU_MCP_SETTINGS: &str = "tray_mcp_settings";
const MENU_QUIT: &str = "tray_quit";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct TrayShowWindowPayload {
    pub open_mcp_settings: bool,
}

pub fn restore_main_window(app: &AppHandle, open_mcp_settings: bool) {
    if let Some(state) = app.try_state::<AppState>() {
        state.mcp.mark_user_opened_window();
    }
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
    let _ = app.emit(
        EVENT_TRAY_SHOW_WINDOW,
        TrayShowWindowPayload { open_mcp_settings },
    );
}

pub fn force_quit_app(app: &AppHandle) {
    crate::infra::os::allow_window_close();
    let _ = app.remove_tray_by_id(TRAY_ID);
    app.exit(0);
}

/// Ensures the System Tray icon exists when `show` is true and removes it when `show` is false.
pub fn sync_tray_icon(app: &AppHandle, show: bool) {
    if !show {
        let _ = app.remove_tray_by_id(TRAY_ID);
        return;
    }
    if app.tray_by_id(TRAY_ID).is_some() {
        return;
    }

    let Ok(open_item) = MenuItem::with_id(app, MENU_OPEN, "Open CoreTerm", true, None::<&str>)
    else {
        return;
    };
    let Ok(mcp_item) =
        MenuItem::with_id(app, MENU_MCP_SETTINGS, "MCP Settings", true, None::<&str>)
    else {
        return;
    };
    let Ok(sep) = PredefinedMenuItem::separator(app) else {
        return;
    };
    let Ok(quit_item) = MenuItem::with_id(app, MENU_QUIT, "Quit CoreTerm", true, None::<&str>)
    else {
        return;
    };
    let Ok(menu) = Menu::with_items(app, &[&open_item, &mcp_item, &sep, &quit_item]) else {
        return;
    };

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("CoreTerm — MCP Server")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            MENU_OPEN => restore_main_window(app, false),
            MENU_MCP_SETTINGS => restore_main_window(app, true),
            MENU_QUIT => force_quit_app(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                restore_main_window(tray.app_handle(), false);
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    let _ = builder.build(app);
}
