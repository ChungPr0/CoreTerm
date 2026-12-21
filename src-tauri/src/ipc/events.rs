//! Centralized Tauri IPC event channel names.

pub const EVENT_SESSION_STATUS: &str = "session:status";
pub const EVENT_SESSION_AUTH_PROMPT: &str = "session:auth_prompt";
pub const EVENT_SESSION_HOST_KEY_PROMPT: &str = "session:host_key_prompt";
pub const EVENT_HOST_UPDATED: &str = "host:updated";

pub const EVENT_SFTP_STATUS: &str = "sftp:status";
pub const EVENT_SFTP_AUTH_PROMPT: &str = "sftp:auth_prompt";
pub const EVENT_SFTP_HOST_KEY_PROMPT: &str = "sftp:host_key_prompt";
pub const EVENT_SFTP_TRANSFER_PROGRESS: &str = "sftp:transfer_progress";
pub const EVENT_SFTP_TRANSFER_CONFLICT: &str = "sftp:transfer_conflict";
pub const EVENT_SFTP_TRANSFER_SUDO: &str = "sftp:transfer_sudo";

pub const EVENT_OPEN_DIRECTORY: &str = "open-directory";
pub const EVENT_OPEN_FILE: &str = "open-file";
pub const EVENT_OPEN_NEW_TAB: &str = "open-new-tab";
pub const EVENT_WINDOW_CLOSE_REQUESTED: &str = "window:close_requested";
pub const EVENT_TRAY_SHOW_WINDOW: &str = "tray:show_window";
pub const EVENT_UPDATER_PROGRESS: &str = "updater:progress";
pub const EVENT_MCP_APPROVAL_REQUEST: &str = "mcp:approval_request";
pub const EVENT_MCP_APPROVAL_RESOLVED: &str = "mcp:approval_resolved";
pub const EVENT_MCP_ACTIVITY: &str = "mcp:activity";
pub const EVENT_MCP_TAB_QUERY: &str = "mcp:tab_query";
pub const EVENT_MCP_CLIENTS_UPDATED: &str = "mcp:clients_updated";
