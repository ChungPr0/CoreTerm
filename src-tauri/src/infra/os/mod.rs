pub mod acl;
pub mod browser;
pub mod clipboard;
pub mod context_menu;
pub mod elevated_pty;
pub mod elevation;
pub mod external_apps;
pub mod ime;
pub mod install_kind;
pub mod job_object;
pub mod known_folders;
pub mod startup;
pub mod startup_prefs;
pub mod tray;
#[cfg(windows)]
pub mod win_pipe;
pub mod win_util;
pub mod window;

#[cfg(windows)]
pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub use acl::{restrict_private_key_acl, restrict_private_key_dir_acl};
pub use elevation::is_process_elevated;
pub use install_kind::{detect_install_kind, InstallKind};
pub use job_object::JobObjectSupervisor;
pub use known_folders::{openssh_binary, system32_binary, system32_dir, user_home_dir};
pub use win_util::{current_user_sid_string, resolve_process_name};
pub use window::{
    allow_window_close, close_window_and_aux, configure_main_window, has_native_window_border,
    is_window_close_allowed, restore_and_focus_window,
};
