use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU16, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::AppHandle;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio_util::sync::CancellationToken;
use tracing::{info, warn};
use uuid::Uuid;

use crate::core::defaults::{
    DEFAULT_BIND_ADDRESS, DEFAULT_MCP_HTTP_PORT, PRIVILEGED_PORT_THRESHOLD,
};
use crate::core::{now_ms, spawn_detached};
use crate::hosts::HostService;
use crate::infra::os::startup_prefs;
use crate::keys::KeyService;
use crate::pty::PtySessionManager;
use crate::sftp::SftpSessionManager;
use crate::ssh::ActiveTunnelRegistry;

use super::activity::McpActivityEntryDto;
use super::approval::{ApprovalDecision, McpApprovalCoordinator, McpApprovalRequestDto};
use super::clients::{
    McpClientInfoDto, McpClientRegistry, HTTP_STREAM_IDLE_TIMEOUT_MS,
    HTTP_STREAM_REAPER_INTERVAL_SECS,
};
use super::http_server::run_http_mcp_server;
use super::pipe_security::default_mcp_pipe_name;
use super::protocol::{dispatch_rpc_request, parse_rpc_request};
use super::session_pool::McpSessionPool;
use super::tab_bridge::McpTabBridge;
use super::tools::ToolExecContext;
use super::tunnels::{McpTunnelDto, McpTunnelManager};

const MAX_RPC_LINE_BYTES: usize = 4 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct McpStatusDto {
    pub enabled: bool,
    pub running: bool,
    pub background_enabled: bool,
    pub stdio_auto_wake_enabled: bool,
    pub pipe_name: String,
    pub executable_path: String,
    pub http_enabled: bool,
    pub http_running: bool,
    pub http_port: u16,
    pub http_url: String,
    pub http_sse_url: String,
    pub http_token: String,
    pub connected_clients: Vec<McpClientInfoDto>,
    pub pending_approvals: usize,
    pub trusted_hosts: Vec<String>,
    pub active_tunnels: Vec<McpTunnelDto>,
}

#[derive(Clone)]
pub struct McpService {
    enabled: Arc<AtomicBool>,
    running: Arc<AtomicBool>,
    background_enabled: Arc<AtomicBool>,
    stdio_auto_wake_enabled: Arc<AtomicBool>,
    http_enabled: Arc<AtomicBool>,
    http_running: Arc<AtomicBool>,
    http_port: Arc<AtomicU16>,
    http_token: Arc<Mutex<String>>,
    app_data_dir: PathBuf,
    pipe_name: String,
    app: Option<AppHandle>,
    pty: Option<PtySessionManager>,
    pool: McpSessionPool,
    approvals: McpApprovalCoordinator,
    tabs: McpTabBridge,
    tunnels: McpTunnelManager,
    clients: McpClientRegistry,
    shutdown_token: Arc<Mutex<Option<CancellationToken>>>,
    http_shutdown_token: Arc<Mutex<Option<CancellationToken>>>,
}

impl McpService {
    pub fn new(
        app_data_dir: PathBuf,
        hosts: HostService,
        keys: KeyService,
        sftp_manager: SftpSessionManager,
        tunnel_registry: ActiveTunnelRegistry,
        pty: Option<PtySessionManager>,
        app: Option<AppHandle>,
    ) -> Self {
        Self::with_pipe_name(
            app_data_dir,
            hosts,
            keys,
            sftp_manager,
            tunnel_registry,
            pty,
            app,
            default_mcp_pipe_name(),
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn with_pipe_name(
        app_data_dir: PathBuf,
        hosts: HostService,
        keys: KeyService,
        sftp_manager: SftpSessionManager,
        tunnel_registry: ActiveTunnelRegistry,
        pty: Option<PtySessionManager>,
        app: Option<AppHandle>,
        pipe_name: String,
    ) -> Self {
        let prefs = startup_prefs::read_startup_prefs_from_dir(&app_data_dir);
        let token = prefs
            .mcp_http_token
            .filter(|t| !t.trim().is_empty())
            .unwrap_or_else(|| format!("ct_{}", Uuid::new_v4().simple()));
        let pool = McpSessionPool::new(hosts, keys, sftp_manager, app.clone());
        let approvals = McpApprovalCoordinator::new(app.clone());
        let tabs = McpTabBridge::new(app.clone());
        let tunnels = McpTunnelManager::new(tunnel_registry);
        let clients = McpClientRegistry::new(approvals.clone(), app.clone());
        Self {
            enabled: Arc::new(AtomicBool::new(prefs.mcp_enabled)),
            running: Arc::new(AtomicBool::new(false)),
            background_enabled: Arc::new(AtomicBool::new(prefs.mcp_background_enabled)),
            stdio_auto_wake_enabled: Arc::new(AtomicBool::new(prefs.mcp_stdio_auto_wake_enabled)),
            http_enabled: Arc::new(AtomicBool::new(prefs.mcp_http_enabled)),
            http_running: Arc::new(AtomicBool::new(false)),
            http_port: Arc::new(AtomicU16::new(prefs.mcp_http_port)),
            http_token: Arc::new(Mutex::new(token)),
            app_data_dir,
            pipe_name,
            app,
            pty,
            pool,
            approvals,
            tabs,
            tunnels,
            clients,
            shutdown_token: Arc::new(Mutex::new(None)),
            http_shutdown_token: Arc::new(Mutex::new(None)),
        }
    }

    fn current_exe_string() -> String {
        std::env::current_exe()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_else(|_| "coreterm.exe".to_string())
    }

    pub fn pipe_name(&self) -> &str {
        &self.pipe_name
    }

    pub fn is_enabled(&self) -> bool {
        self.enabled.load(Ordering::Relaxed)
    }

    pub fn is_background_active(&self) -> bool {
        self.is_enabled() && self.background_enabled.load(Ordering::Relaxed)
    }

    pub fn mark_user_opened_window(&self) {
        self.approvals.mark_user_opened_window();
    }

    pub fn status(&self) -> McpStatusDto {
        let http_port = self.http_port.load(Ordering::Relaxed);
        McpStatusDto {
            enabled: self.enabled.load(Ordering::Relaxed),
            running: self.running.load(Ordering::Relaxed),
            background_enabled: self.background_enabled.load(Ordering::Relaxed),
            stdio_auto_wake_enabled: self.stdio_auto_wake_enabled.load(Ordering::Relaxed),
            pipe_name: self.pipe_name.clone(),
            executable_path: Self::current_exe_string(),
            http_enabled: self.http_enabled.load(Ordering::Relaxed),
            http_running: self.http_running.load(Ordering::Relaxed),
            http_port,
            http_url: format!("http://{DEFAULT_BIND_ADDRESS}:{http_port}/stream"),
            http_sse_url: format!("http://{DEFAULT_BIND_ADDRESS}:{http_port}/sse"),
            http_token: self.http_token(),
            connected_clients: self.clients.snapshot(),
            pending_approvals: self.approvals.pending_count(),
            trusted_hosts: self.approvals.list_trusted_hosts(),
            active_tunnels: self.tunnels.list_tunnels(),
        }
    }

    pub fn http_token(&self) -> String {
        self.http_token
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default()
    }

    pub fn set_http_running(&self, running: bool) {
        self.http_running.store(running, Ordering::Relaxed);
    }

    pub fn set_http_config(&self, enabled: bool, port: u16) -> Result<McpStatusDto, String> {
        let valid_port = if port < PRIVILEGED_PORT_THRESHOLD {
            DEFAULT_MCP_HTTP_PORT
        } else {
            port
        };
        let token = self.http_token();
        startup_prefs::write_mcp_http_prefs(&self.app_data_dir, enabled, valid_port, Some(token))?;
        self.http_enabled.store(enabled, Ordering::Relaxed);
        self.http_port.store(valid_port, Ordering::Relaxed);
        self.stop_http();
        if enabled && self.is_enabled() {
            self.start_http();
        }
        Ok(self.status())
    }

    pub fn regenerate_http_token(&self) -> Result<McpStatusDto, String> {
        let new_token = format!("ct_{}", Uuid::new_v4().simple());
        if let Ok(mut guard) = self.http_token.lock() {
            *guard = new_token.clone();
        }
        startup_prefs::write_mcp_http_prefs(
            &self.app_data_dir,
            self.http_enabled.load(Ordering::Relaxed),
            self.http_port.load(Ordering::Relaxed),
            Some(new_token),
        )?;
        Ok(self.status())
    }

    pub fn disconnect_http_session(&self, session_id: &str) {
        self.clients.disconnect_client(session_id);
    }

    pub fn has_http_session(&self, sid: &str) -> bool {
        self.clients.has_http_session(sid)
    }

    pub fn expire_idle_http_stream_sessions(&self, now: u64, idle_timeout_ms: u64) -> usize {
        self.clients
            .expire_idle_http_stream_sessions(now, idle_timeout_ms)
    }

    pub fn register_http_session(&self, sid: &str, transport: &str) {
        self.clients.register_http_session(sid, transport);
    }

    pub fn clear_disconnected_clients(&self) -> Vec<McpClientInfoDto> {
        self.clients.clear_disconnected()
    }

    async fn process_client_rpc(
        &self,
        client_id: &str,
        client_pid: Option<u32>,
        raw_json: &str,
    ) -> Option<String> {
        let resp = match parse_rpc_request(raw_json.trim()) {
            Ok(req) => {
                let (live_name, live_ver) = self.clients.record_rpc_request(client_id, &req);
                let ctx = ToolExecContext {
                    pool: &self.pool,
                    approvals: &self.approvals,
                    tabs: &self.tabs,
                    tunnels: &self.tunnels,
                    pty: self.pty.as_ref(),
                    client_id: Some(client_id),
                    client_pid,
                    client_name: live_name.as_deref(),
                    client_version: live_ver.as_deref(),
                };
                dispatch_rpc_request(req, &ctx).await?
            }
            Err(err) => *err,
        };
        match serde_json::to_string(&resp) {
            Ok(out) => Some(out),
            Err(e) => {
                warn!("Failed to serialize MCP response: {e}");
                None
            }
        }
    }

    pub async fn handle_http_rpc(
        &self,
        incoming_session_id: Option<String>,
        transport: &str,
        body: &str,
    ) -> (String, Option<String>) {
        let sid = incoming_session_id
            .map(|s| s.trim().to_string())
            .filter(|s| {
                !s.is_empty()
                    && s.len() <= 128
                    && s.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            })
            .unwrap_or_else(|| Uuid::new_v4().to_string());

        self.register_http_session(&sid, transport);
        let resp_json = self.process_client_rpc(&sid, None, body).await;
        (sid, resp_json)
    }

    pub fn resolve_tab_query(&self, request_id: &str, payload: serde_json::Value) -> bool {
        self.tabs.resolve_query(request_id, payload)
    }

    pub fn list_tunnels(&self) -> Vec<McpTunnelDto> {
        self.tunnels.list_tunnels()
    }

    pub fn close_tunnel(&self, tunnel_id: &str) -> bool {
        self.tunnels.close_tunnel(tunnel_id)
    }

    pub fn resolve_approval(&self, request_id: &str, decision: ApprovalDecision) -> bool {
        self.approvals.resolve_approval(request_id, decision)
    }

    pub fn list_pending_approvals(&self) -> Vec<McpApprovalRequestDto> {
        self.approvals.list_pending()
    }

    pub fn present_approval_popup(&self, height: f64) {
        self.approvals.present_approval_popup(height);
    }

    pub fn list_activity(&self) -> Vec<McpActivityEntryDto> {
        self.approvals.list_activity()
    }

    pub fn clear_activity(&self) {
        self.approvals.clear_activity();
    }

    pub fn clear_session_trust(&self) {
        self.approvals.clear_session_trust();
    }

    pub fn revoke_tab_trust(&self, tab_id: &str) {
        self.approvals
            .revoke_session_trust_for_target(&format!("tab:{tab_id}"));
    }

    fn sync_background_integration(&self) {
        let bg_active = self.is_background_active();
        if let Some(ref app) = self.app {
            crate::infra::os::tray::sync_tray_icon(app, bg_active);
        }
        #[cfg(not(test))]
        crate::infra::os::startup::clear_background_startup_if_inactive(bg_active);
    }

    pub fn set_enabled(&self, enabled: bool) -> Result<McpStatusDto, String> {
        startup_prefs::write_mcp_enabled(&self.app_data_dir, enabled)?;
        self.enabled.store(enabled, Ordering::Relaxed);
        if enabled {
            self.start();
        } else {
            self.stop();
        }
        self.sync_background_integration();
        Ok(self.status())
    }

    pub fn set_background_enabled(&self, enabled: bool) -> Result<McpStatusDto, String> {
        startup_prefs::write_mcp_background_enabled(&self.app_data_dir, enabled)?;
        self.background_enabled.store(enabled, Ordering::Relaxed);
        self.sync_background_integration();
        Ok(self.status())
    }

    pub fn set_stdio_auto_wake_enabled(&self, enabled: bool) -> Result<McpStatusDto, String> {
        startup_prefs::write_mcp_stdio_auto_wake_enabled(&self.app_data_dir, enabled)?;
        self.stdio_auto_wake_enabled
            .store(enabled, Ordering::Relaxed);
        Ok(self.status())
    }

    pub fn start_if_enabled(&self) {
        if self.is_enabled() {
            self.start();
        }
    }

    #[cfg(windows)]
    pub fn start(&self) {
        let mut guard = match self.shutdown_token.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        if guard.is_some() {
            return;
        }
        let token = CancellationToken::new();
        *guard = Some(token.clone());
        drop(guard);

        let svc = self.clone();
        self.running.store(true, Ordering::Relaxed);
        spawn_detached(async move {
            svc.accept_loop(token).await;
            svc.running.store(false, Ordering::Relaxed);
        });

        if self.http_enabled.load(Ordering::Relaxed) {
            self.start_http();
        }
    }

    #[cfg(not(windows))]
    pub fn start(&self) {
        warn!("MCP Named Pipe server is currently supported on Windows only");
    }

    fn start_http(&self) {
        let mut guard = match self.http_shutdown_token.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        if guard.is_some() {
            return;
        }
        let token = CancellationToken::new();
        *guard = Some(token.clone());
        drop(guard);

        let svc = self.clone();
        let port = self.http_port.load(Ordering::Relaxed);
        let reaper_svc = self.clone();
        let reaper_token = token.clone();
        spawn_detached(async move {
            let reaper = tokio::spawn(async move {
                let mut interval = tokio::time::interval(std::time::Duration::from_secs(
                    HTTP_STREAM_REAPER_INTERVAL_SECS,
                ));
                interval.tick().await;
                loop {
                    tokio::select! {
                        _ = reaper_token.cancelled() => break,
                        _ = interval.tick() => {
                            reaper_svc.expire_idle_http_stream_sessions(
                                now_ms(),
                                HTTP_STREAM_IDLE_TIMEOUT_MS,
                            );
                        }
                    }
                }
            });
            run_http_mcp_server(svc, port, token).await;
            reaper.abort();
        });
    }

    fn stop_http(&self) {
        if let Ok(mut guard) = self.http_shutdown_token.lock() {
            if let Some(token) = guard.take() {
                token.cancel();
            }
        }
        self.http_running.store(false, Ordering::Relaxed);
    }

    pub fn stop(&self) {
        if let Ok(mut guard) = self.shutdown_token.lock() {
            if let Some(token) = guard.take() {
                token.cancel();
            }
        }
        self.stop_http();
        self.running.store(false, Ordering::Relaxed);
        self.approvals.cancel_all_pending();
        self.tabs.cancel_all();
        self.tunnels.close_all();
        self.pool.disconnect_all();
        self.clients.disconnect_all();
    }

    #[cfg(windows)]
    async fn accept_loop(&self, token: CancellationToken) {
        use std::os::windows::io::AsRawHandle;
        use tokio::net::windows::named_pipe::ServerOptions;

        use super::pipe_security::{
            new_current_user_pipe_sddl, pipe_client_pid, resolve_process_name,
        };

        info!("Starting CoreTerm MCP Named Pipe server on {}", self.pipe_name);
        let mut first_instance = true;

        loop {
            if token.is_cancelled() {
                break;
            }

            let server = {
                let mut opts = ServerOptions::new();
                opts.first_pipe_instance(first_instance)
                    .reject_remote_clients(true);
                match new_current_user_pipe_sddl() {
                    Ok(mut sa) => unsafe {
                        opts.create_with_security_attributes_raw(
                            &self.pipe_name,
                            &mut sa.attrs as *mut _ as *mut std::ffi::c_void,
                        )
                    },
                    Err(e) => {
                        warn!("MCP server failed to build owner DACL: {e}");
                        break;
                    }
                }
            };

            let server = match server {
                Ok(s) => {
                    first_instance = false;
                    s
                }
                Err(e) => {
                    warn!("MCP server failed to create pipe {}: {e}", self.pipe_name);
                    tokio::select! {
                        _ = token.cancelled() => break,
                        _ = tokio::time::sleep(std::time::Duration::from_millis(500)) => continue,
                    }
                }
            };

            let connected = tokio::select! {
                _ = token.cancelled() => break,
                res = server.connect() => res,
            };

            if let Err(e) = connected {
                warn!("MCP pipe connect error: {e}");
                continue;
            }

            let svc = self.clone();
            let child_token = token.clone();
            tokio::spawn(async move {
                let client_pid = pipe_client_pid(server.as_raw_handle());
                let process_name = client_pid.and_then(resolve_process_name);
                let client_id = svc.clients.register_stdio_client(client_pid, process_name);
                svc.handle_client(server, &client_id, client_pid, child_token)
                    .await;
                svc.clients.disconnect_client(&client_id);
            });
        }

        info!("Stopped CoreTerm MCP Named Pipe server");
    }

    #[cfg(windows)]
    async fn handle_client(
        &self,
        pipe: tokio::net::windows::named_pipe::NamedPipeServer,
        client_id: &str,
        client_pid: Option<u32>,
        token: CancellationToken,
    ) {
        let (read_half, mut write_half) = tokio::io::split(pipe);
        let mut reader = BufReader::new(read_half);
        let mut line = String::new();

        loop {
            line.clear();
            let read_res = {
                let mut limited = (&mut reader).take((MAX_RPC_LINE_BYTES as u64) + 1);
                tokio::select! {
                    _ = token.cancelled() => break,
                    res = limited.read_line(&mut line) => res,
                }
            };

            match read_res {
                Ok(0) => break,
                Ok(n) if n > MAX_RPC_LINE_BYTES => {
                    warn!("MCP client exceeded max RPC line size ({n} bytes); closing");
                    break;
                }
                Ok(_) => {
                    if line.trim().is_empty() {
                        continue;
                    }
                    if let Some(mut out) =
                        self.process_client_rpc(client_id, client_pid, &line).await
                    {
                        out.push('\n');
                        if write_half.write_all(out.as_bytes()).await.is_err()
                            || write_half.flush().await.is_err()
                        {
                            break;
                        }
                    }
                }
                Err(_) => break,
            }
        }
    }
}

#[cfg(all(test, windows))]
#[path = "server_tests.rs"]
mod tests;
