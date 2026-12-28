use serde_json::Value;
use tauri::State;

use crate::ipc::commands::AppState;
use crate::ipc::error::{AppError, AppResult};
use crate::mcp::{
    ApprovalDecision, McpActivityEntryDto, McpApprovalRequestDto, McpClientInfoDto, McpStatusDto,
    McpTunnelDto,
};

#[tauri::command]
pub async fn mcp_get_status(state: State<'_, AppState>) -> AppResult<McpStatusDto> {
    Ok(state.mcp.status())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn mcp_set_enabled(
    state: State<'_, AppState>,
    enabled: bool,
) -> AppResult<McpStatusDto> {
    state.mcp.set_enabled(enabled).map_err(AppError::Internal)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn mcp_set_background_enabled(
    state: State<'_, AppState>,
    enabled: bool,
) -> AppResult<McpStatusDto> {
    state
        .mcp
        .set_background_enabled(enabled)
        .map_err(AppError::Internal)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn mcp_set_stdio_auto_wake_enabled(
    state: State<'_, AppState>,
    enabled: bool,
) -> AppResult<McpStatusDto> {
    state
        .mcp
        .set_stdio_auto_wake_enabled(enabled)
        .map_err(AppError::Internal)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn mcp_set_http_config(
    state: State<'_, AppState>,
    enabled: bool,
    port: u16,
) -> AppResult<McpStatusDto> {
    state
        .mcp
        .set_http_config(enabled, port)
        .map_err(AppError::Internal)
}

#[tauri::command]
pub async fn mcp_regenerate_http_token(state: State<'_, AppState>) -> AppResult<McpStatusDto> {
    state
        .mcp
        .regenerate_http_token()
        .map_err(AppError::Internal)
}

#[tauri::command]
pub async fn mcp_clear_disconnected_clients(
    state: State<'_, AppState>,
) -> AppResult<Vec<McpClientInfoDto>> {
    Ok(state.mcp.clear_disconnected_clients())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn mcp_resolve_approval(
    state: State<'_, AppState>,
    request_id: String,
    decision: ApprovalDecision,
) -> AppResult<bool> {
    Ok(state.mcp.resolve_approval(&request_id, decision))
}

#[tauri::command]
pub async fn mcp_list_pending_approvals(
    state: State<'_, AppState>,
) -> AppResult<Vec<McpApprovalRequestDto>> {
    Ok(state.mcp.list_pending_approvals())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn mcp_present_approval_popup(
    state: State<'_, AppState>,
    height: f64,
) -> AppResult<()> {
    state.mcp.present_approval_popup(height);
    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn mcp_resolve_tab_query(
    state: State<'_, AppState>,
    request_id: String,
    payload: Value,
) -> AppResult<bool> {
    Ok(state.mcp.resolve_tab_query(&request_id, payload))
}

#[tauri::command]
pub async fn mcp_list_activity(
    state: State<'_, AppState>,
) -> AppResult<Vec<McpActivityEntryDto>> {
    Ok(state.mcp.list_activity())
}

#[tauri::command]
pub async fn mcp_clear_activity(state: State<'_, AppState>) -> AppResult<()> {
    state.mcp.clear_activity();
    Ok(())
}

#[tauri::command]
pub async fn mcp_clear_session_trust(state: State<'_, AppState>) -> AppResult<McpStatusDto> {
    state.mcp.clear_session_trust();
    Ok(state.mcp.status())
}

#[tauri::command]
pub async fn mcp_list_tunnels(state: State<'_, AppState>) -> AppResult<Vec<McpTunnelDto>> {
    Ok(state.mcp.list_tunnels())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn mcp_close_tunnel(
    state: State<'_, AppState>,
    tunnel_id: String,
) -> AppResult<bool> {
    Ok(state.mcp.close_tunnel(&tunnel_id))
}
