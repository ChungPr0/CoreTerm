use tauri::{AppHandle, State};

use crate::ipc::commands::AppState;
use crate::ipc::dto::{
    FileContentDto, FileWriteResultDto, SftpConnectAckDto, SftpListDirResultDto, SftpPathInfoDto,
    SftpTransferJobDto,
};
use crate::ipc::error::AppResult;

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_connect(
    app: AppHandle,
    state: State<'_, AppState>,
    tab_id: String,
    host_id: String,
) -> AppResult<SftpConnectAckDto> {
    state
        .sftp_manager
        .connect(&app, &state.hosts, &state.keys, &tab_id, &host_id)
        .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_disconnect(
    app: AppHandle,
    state: State<'_, AppState>,
    tab_id: String,
) -> AppResult<()> {
    let res = state.sftp_manager.disconnect(&app, &tab_id).await;
    if !state.pty_manager.has_tab(&tab_id) {
        state.tab_secrets.clear_tab(&tab_id);
    }
    res
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_submit_secret(
    state: State<'_, AppState>,
    tab_id: String,
    secret: String,
    save_to_vault: Option<bool>,
    auto_reconnect: Option<bool>,
) -> AppResult<()> {
    state.sftp_manager.submit_secret(
        &tab_id,
        secret,
        save_to_vault.unwrap_or(false),
        auto_reconnect,
    )
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_cancel_sudo_prompt(state: State<'_, AppState>, tab_id: String) -> AppResult<()> {
    state.sftp_manager.cancel_sudo_prompt(&tab_id)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_elevate(state: State<'_, AppState>, tab_id: String) -> AppResult<()> {
    let client = state.sftp_manager.client(&tab_id)?;
    client.ensure_sudo_backend().await.map(|_| ())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_submit_host_key(
    state: State<'_, AppState>,
    tab_id: String,
    action: String,
) -> AppResult<()> {
    state.sftp_manager.submit_host_key(&tab_id, &action)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_list_dir(
    state: State<'_, AppState>,
    tab_id: String,
    path: String,
    use_sudo: Option<bool>,
) -> AppResult<SftpListDirResultDto> {
    let client = state.sftp_manager.client(&tab_id)?;
    let (resolved, entries) = client.list_dir(&path, use_sudo.unwrap_or(false)).await?;
    Ok(SftpListDirResultDto {
        path: resolved,
        entries,
    })
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_stat(
    state: State<'_, AppState>,
    tab_id: String,
    path: String,
) -> AppResult<SftpPathInfoDto> {
    let client = state.sftp_manager.client(&tab_id)?;
    client.inspect_remote_path(&path).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_create_dir(
    state: State<'_, AppState>,
    tab_id: String,
    parent_dir: String,
    name: String,
    use_sudo: Option<bool>,
) -> AppResult<String> {
    let client = state.sftp_manager.client(&tab_id)?;
    client
        .create_dir(&parent_dir, &name, use_sudo.unwrap_or(false))
        .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_create_file(
    state: State<'_, AppState>,
    tab_id: String,
    parent_dir: String,
    name: String,
    use_sudo: Option<bool>,
) -> AppResult<String> {
    let client = state.sftp_manager.client(&tab_id)?;
    client
        .create_file(&parent_dir, &name, use_sudo.unwrap_or(false))
        .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_read_file(
    state: State<'_, AppState>,
    tab_id: String,
    path: String,
    use_sudo: Option<bool>,
) -> AppResult<FileContentDto> {
    let client = state.sftp_manager.client(&tab_id)?;
    client.read_text_file(&path, use_sudo.unwrap_or(false)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_write_file(
    state: State<'_, AppState>,
    tab_id: String,
    path: String,
    content: String,
    use_sudo: Option<bool>,
) -> AppResult<FileWriteResultDto> {
    let client = state.sftp_manager.client(&tab_id)?;
    client
        .write_text_file(&path, &content, use_sudo.unwrap_or(false))
        .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_rename(
    state: State<'_, AppState>,
    tab_id: String,
    old_path: String,
    new_name: String,
    use_sudo: Option<bool>,
) -> AppResult<String> {
    let client = state.sftp_manager.client(&tab_id)?;
    client
        .rename_entry(&old_path, &new_name, use_sudo.unwrap_or(false))
        .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_delete(
    state: State<'_, AppState>,
    tab_id: String,
    paths: Vec<String>,
    use_sudo: Option<bool>,
) -> AppResult<()> {
    let client = state.sftp_manager.client(&tab_id)?;
    client
        .delete_entries(&paths, use_sudo.unwrap_or(false))
        .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_chmod(
    state: State<'_, AppState>,
    tab_id: String,
    path: String,
    mode: u32,
    use_sudo: Option<bool>,
) -> AppResult<()> {
    let client = state.sftp_manager.client(&tab_id)?;
    client.chmod(&path, mode, use_sudo.unwrap_or(false)).await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_upload(
    state: State<'_, AppState>,
    tab_id: String,
    local_paths: Vec<String>,
    remote_dir: String,
    conflict_policy: String,
    use_sudo: Option<bool>,
) -> AppResult<Vec<SftpTransferJobDto>> {
    let transfers = state.sftp_manager.transfers(&tab_id)?;
    transfers
        .enqueue_uploads(
            local_paths,
            remote_dir,
            conflict_policy,
            use_sudo.unwrap_or(false),
        )
        .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_download(
    state: State<'_, AppState>,
    tab_id: String,
    remote_paths: Vec<String>,
    local_dir: String,
    conflict_policy: String,
    use_sudo: Option<bool>,
) -> AppResult<Vec<SftpTransferJobDto>> {
    let transfers = state.sftp_manager.transfers(&tab_id)?;
    transfers
        .enqueue_downloads(
            remote_paths,
            local_dir,
            conflict_policy,
            use_sudo.unwrap_or(false),
        )
        .await
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_pause_transfer(
    state: State<'_, AppState>,
    tab_id: String,
    job_id: String,
) -> AppResult<()> {
    state.sftp_manager.transfers(&tab_id)?.pause_job(&job_id)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_resume_transfer(
    state: State<'_, AppState>,
    tab_id: String,
    job_id: String,
) -> AppResult<()> {
    state.sftp_manager.transfers(&tab_id)?.resume_job(&job_id)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_retry_transfer_sudo(
    state: State<'_, AppState>,
    tab_id: String,
    job_id: String,
) -> AppResult<()> {
    state
        .sftp_manager
        .transfers(&tab_id)?
        .retry_job_with_sudo(&job_id)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_cancel_transfer(
    state: State<'_, AppState>,
    tab_id: String,
    job_id: String,
) -> AppResult<()> {
    state.sftp_manager.transfers(&tab_id)?.cancel_job(&job_id)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_resolve_conflict(
    state: State<'_, AppState>,
    tab_id: String,
    conflict_id: String,
    action: String,
    apply_to_all: bool,
) -> AppResult<()> {
    state
        .sftp_manager
        .transfers(&tab_id)?
        .resolve_conflict(&conflict_id, &action, apply_to_all)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_resolve_sudo_prompt(
    state: State<'_, AppState>,
    tab_id: String,
    prompt_id: String,
    use_sudo: bool,
    apply_to_all: bool,
) -> AppResult<()> {
    state
        .sftp_manager
        .transfers(&tab_id)?
        .resolve_sudo_prompt(&prompt_id, use_sudo, apply_to_all)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_list_transfers(
    state: State<'_, AppState>,
    tab_id: String,
) -> AppResult<Vec<SftpTransferJobDto>> {
    Ok(state.sftp_manager.transfers(&tab_id)?.list_jobs())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn sftp_clear_finished_transfers(
    state: State<'_, AppState>,
    tab_id: String,
) -> AppResult<()> {
    state.sftp_manager.transfers(&tab_id)?.clear_finished();
    Ok(())
}
