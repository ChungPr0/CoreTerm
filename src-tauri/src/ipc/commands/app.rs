use tauri::{Manager, State};

use crate::infra::os;
use crate::ipc::commands::AppState;
use crate::ipc::dto::AppStatusDto;
use crate::ipc::error::{AppError, AppResult};

#[tauri::command]
pub async fn app_get_status(state: State<'_, AppState>) -> AppResult<AppStatusDto> {
    Ok(AppStatusDto {
        is_elevated: os::is_process_elevated(),
        has_native_border: os::has_native_window_border(),
        is_secondary_window: state.is_secondary_window,
        started_in_background: state.started_in_background,
    })
}

#[tauri::command]
pub async fn app_get_launch_dir(state: State<'_, AppState>) -> AppResult<Option<String>> {
    Ok(state.launch_dir.clone())
}

#[tauri::command]
pub async fn app_get_launch_files(state: State<'_, AppState>) -> AppResult<Vec<String>> {
    Ok(state.launch_files.clone())
}

#[tauri::command]
pub async fn clipboard_read_text() -> AppResult<String> {
    os::clipboard::read_text().map_err(AppError::Internal)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn clipboard_write_text(text: String) -> AppResult<()> {
    os::clipboard::write_text(&text).map_err(AppError::Internal)
}

#[tauri::command]
pub async fn context_menu_get_status() -> AppResult<bool> {
    Ok(os::context_menu::is_context_menu_registered())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn context_menu_set_enabled(app: tauri::AppHandle, enabled: bool) -> AppResult<bool> {
    if enabled {
        os::context_menu::register_context_menu().map_err(AppError::Internal)?;
    } else {
        os::context_menu::unregister_context_menu().map_err(AppError::Internal)?;
    }
    if let Ok(app_data_dir) = app.path().app_data_dir() {
        os::context_menu::set_context_menu_opt_out(&app_data_dir, !enabled);
    }
    Ok(os::context_menu::is_context_menu_registered())
}

#[tauri::command]
pub async fn startup_get_status() -> AppResult<bool> {
    Ok(os::startup::is_startup_registered())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn startup_set_enabled(app: tauri::AppHandle, enabled: bool) -> AppResult<bool> {
    if enabled {
        os::startup::register_startup().map_err(AppError::Internal)?;
    } else {
        os::startup::unregister_startup().map_err(AppError::Internal)?;
        if let Ok(app_data_dir) = app.path().app_data_dir() {
            os::startup::sync_background_startup(&app_data_dir);
        }
    }
    Ok(os::startup::is_startup_registered())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn startup_sync_prefs(
    app: tauri::AppHandle,
    new_instance_behavior: String,
) -> AppResult<()> {
    if let Ok(app_data_dir) = app.path().app_data_dir() {
        os::startup_prefs::write_startup_prefs(&app_data_dir, &new_instance_behavior)
            .map_err(AppError::Internal)?;
    }
    Ok(())
}
