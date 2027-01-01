pub mod app;
pub mod hosts;
pub mod keys;
pub mod local_fs;
pub mod mcp;
pub mod session;
pub mod sftp;
pub mod updater;
pub mod window;

pub use app::*;
pub use hosts::*;
pub use keys::*;
pub use local_fs::*;
pub use mcp::*;
pub use session::*;
pub use sftp::*;
pub use updater::*;
pub use window::*;

use crate::hosts::HostService;
use crate::infra::security::TabSecretStore;
use crate::keys::KeyService;
use crate::mcp::McpService;
use crate::pty::PtySessionManager;
use crate::sftp::SftpSessionManager;
use crate::updater::UpdaterService;

pub struct AppState {
    pub hosts: HostService,
    pub keys: KeyService,
    pub tab_secrets: TabSecretStore,
    pub pty_manager: PtySessionManager,
    pub sftp_manager: SftpSessionManager,
    pub updater: UpdaterService,
    pub mcp: McpService,
    pub launch_dir: Option<String>,
    pub launch_files: Vec<String>,
    pub is_secondary_window: bool,
    pub started_in_background: bool,
}

pub fn invoke_handler() -> impl Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        host_list,
        host_get_detail,
        host_create,
        host_update,
        host_duplicate,
        host_delete,
        host_group_list,
        host_group_create,
        host_group_delete,
        host_group_reorder,
        host_move_group,
        key_list,
        key_get_default,
        key_generate,
        key_import,
        key_set_default,
        key_delete,
        port_forward_upsert,
        port_forward_toggle,
        port_forward_delete,
        port_forward_probe,
        port_check_available,
        detect_available_shells,
        check_shell_exe,
        session_connect,
        session_write_stdin,
        session_resize_pty,
        session_clear_pty,
        session_submit_secret,
        session_submit_host_key,
        session_reconnect,
        session_disconnect,
        sftp_connect,
        sftp_disconnect,
        sftp_submit_secret,
        sftp_cancel_sudo_prompt,
        sftp_elevate,
        sftp_submit_host_key,
        sftp_list_dir,
        sftp_stat,
        sftp_create_dir,
        sftp_create_file,
        sftp_read_file,
        sftp_write_file,
        sftp_rename,
        sftp_delete,
        sftp_chmod,
        local_list_drives,
        local_home_dir,
        local_list_dir,
        local_create_dir,
        local_create_file,
        local_read_file,
        local_write_file,
        local_rename,
        local_delete,
        local_set_hidden,
        local_inspect_path,
        sftp_upload,
        sftp_download,
        sftp_pause_transfer,
        sftp_resume_transfer,
        sftp_retry_transfer_sudo,
        sftp_cancel_transfer,
        sftp_resolve_conflict,
        sftp_resolve_sudo_prompt,
        sftp_list_transfers,
        sftp_clear_finished_transfers,
        app_get_status,
        app_get_launch_dir,
        app_get_launch_files,
        context_menu_get_status,
        context_menu_set_enabled,
        startup_get_mode,
        startup_set_mode,
        startup_sync_prefs,
        updater_get_info,
        updater_check,
        updater_download,
        updater_install,
        mcp_get_status,
        mcp_set_enabled,
        mcp_set_background_enabled,
        mcp_set_stdio_auto_wake_enabled,
        mcp_set_http_config,
        mcp_regenerate_http_token,
        mcp_clear_disconnected_clients,
        mcp_list_pending_approvals,
        mcp_present_approval_popup,
        mcp_resolve_approval,
        mcp_resolve_tab_query,
        mcp_list_activity,
        mcp_clear_activity,
        mcp_clear_session_trust,
        mcp_list_tunnels,
        mcp_close_tunnel,
        clipboard_read_text,
        clipboard_write_text,
        window_set_launch_size,
        window_present,
        window_restore_focus,
        window_set_always_on_top,
        window_set_theme,
        window_toggle_fullscreen,
        window_is_fullscreen,
        window_set_title,
        window_apply_ime_mode,
        window_is_maximized,
        window_get_position,
        window_set_position,
        window_get_size,
        window_set_size,
        window_sys_command,
        window_minimize,
        window_toggle_maximize,
        window_close,
        window_hide_to_tray,
        window_open_url,
        window_open_with_default_app,
        window_reveal_in_explorer,
    ]
}
