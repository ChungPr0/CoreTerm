pub mod bootstrap;
pub mod core;
pub mod hosts;
pub mod infra;
pub mod ipc;
pub mod keys;
pub mod mcp;
pub mod pty;
pub mod sftp;
pub mod ssh;
pub mod updater;

use tauri::{Emitter, Manager, RunEvent};
use tracing::info;

use crate::core::defaults::{DEFAULT_TERM_COLS, DEFAULT_TERM_ROWS, FALLBACK_WINDOW_SHOW_MS};
use crate::hosts::HostService;
use crate::infra::db::SqliteDb;
use crate::infra::os::JobObjectSupervisor;
use crate::infra::security::{SecretVault, TabSecretStore};
use crate::ipc::commands::AppState;
use crate::ipc::events::EVENT_WINDOW_CLOSE_REQUESTED;
use crate::keys::KeyService;
use crate::mcp::McpService;
use crate::pty::PtySessionManager;
use crate::sftp::SftpSessionManager;
use crate::updater::UpdaterService;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = tracing_subscriber::fmt()
        .with_writer(std::io::stderr)
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .try_init();

    let job_supervisor =
        JobObjectSupervisor::new().expect("Failed to initialize Windows Job Object Supervisor");

    let force_new_window = std::env::args().skip(1).any(|arg| arg == "--new-window");
    let requested_background = !force_new_window
        && std::env::args()
            .skip(1)
            .any(|arg| arg == crate::infra::os::startup::BACKGROUND_LAUNCH_FLAG);

    let mut builder = tauri::Builder::default();
    if !force_new_window {
        builder = builder.plugin(tauri_plugin_single_instance::init(
            bootstrap::handle_single_instance_launch,
        ));
    }

    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .setup(move |app| {
            let app_data_dir = app
                .path()
                .app_data_dir()
                .expect("Failed to resolve application data directory");

            info!(
                "Initializing SQLite WAL database at {:?}",
                app_data_dir.join("data").join("app.db")
            );
            let db = SqliteDb::init(&app_data_dir)
                .expect("Failed to initialize SQLite database and schema");
            let vault = SecretVault::new();
            let hosts = HostService::new(db.clone(), vault.clone());
            let keys = KeyService::new(db, vault, &app_data_dir)
                .expect("Failed to initialize SSH key storage");

            let (launch_dir, launch_files) = bootstrap::collect_startup_launch_targets();

            let tab_secrets = TabSecretStore::new();
            let pty_manager = PtySessionManager::new(job_supervisor.clone(), tab_secrets.clone());
            let shell_scan_manager = pty_manager.clone();
            tauri::async_runtime::spawn(async move {
                let _ = shell_scan_manager.detect_available_shells(false).await;
            });
            let sftp_manager = SftpSessionManager::new(tab_secrets.clone());
            let updater = UpdaterService::new(&app_data_dir);
            let mcp = McpService::new(
                app_data_dir.clone(),
                hosts.clone(),
                keys.clone(),
                sftp_manager.clone(),
                pty_manager.tunnel_registry().clone(),
                Some(pty_manager.clone()),
                Some(app.handle().clone()),
            );
            let start_in_background = requested_background && mcp.is_background_active();
            if !start_in_background && launch_dir.is_none() && launch_files.is_empty() {
                pty_manager.prewarm_local_shell(DEFAULT_TERM_COLS, DEFAULT_TERM_ROWS);
            }
            if !force_new_window {
                mcp.start_if_enabled();
                crate::infra::os::tray::sync_tray_icon(app.handle(), mcp.is_background_active());
            }

            if let Some(main_win) = app.get_webview_window("main") {
                crate::infra::os::configure_main_window(&main_win);
                let close_win = main_win.clone();
                main_win.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        if !crate::infra::os::is_window_close_allowed()
                            && close_win.is_visible().unwrap_or(false)
                        {
                            api.prevent_close();
                            let _ = close_win.emit(EVENT_WINDOW_CLOSE_REQUESTED, ());
                        }
                    }
                });
                if !start_in_background {
                    let fallback_win = main_win.clone();
                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(std::time::Duration::from_millis(
                            FALLBACK_WINDOW_SHOW_MS,
                        ))
                        .await;
                        if !fallback_win.is_visible().unwrap_or(false) {
                            let _ = fallback_win.show();
                        }
                    });
                }
            }

            crate::infra::os::context_menu::sync_context_menu_if_enabled(&app_data_dir);
            crate::infra::os::startup::sync_startup_if_enabled(&app_data_dir);

            app.manage(AppState {
                hosts,
                keys,
                tab_secrets,
                pty_manager,
                sftp_manager,
                updater,
                mcp,
                launch_dir,
                launch_files,
                is_secondary_window: force_new_window,
                started_in_background: start_in_background,
            });
            Ok(())
        })
        .invoke_handler(crate::ipc::commands::invoke_handler())
        .build(tauri::generate_context!())
        .expect("Error while building Tauri application");

    app.run(|app_handle, event| {
        if let RunEvent::ExitRequested { .. } | RunEvent::Exit = event {
            if let Some(state) = app_handle.try_state::<AppState>() {
                state.mcp.stop();
                state.pty_manager.shutdown_all();
                state.sftp_manager.shutdown_all();
                state.tab_secrets.clear_all();
            }
        }
    });
}
