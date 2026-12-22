use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use dashmap::DashMap;
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio_util::sync::CancellationToken;
use tracing::{info, warn};
use uuid::Uuid;

use crate::hosts::HostService;
use crate::infra::os::startup_prefs;
use crate::ipc::events::EVENT_MCP_CLIENTS_UPDATED;
use crate::keys::KeyService;
use crate::sftp::SftpSessionManager;
use crate::ssh::ActiveTunnelRegistry;

use super::approval::{ApprovalDecision, McpActivityEntryDto, McpApprovalCoordinator};
use super::http_server::run_http_mcp_server;
use super::pipe_security::default_mcp_pipe_name;
use super::protocol::{dispatch_rpc_line, extract_initialize_handshake};
use super::session_pool::McpSessionPool;
use super::tab_bridge::McpTabBridge;
use super::tools::ToolExecContext;
use super::tunnels::{McpTunnelDto, McpTunnelManager};

const MAX_RPC_LINE_BYTES: usize = 4 * 1024 * 1024;
const MAX_RETAINED_DISCONNECTED_CLIENTS: usize = 20;
const MAX_CONNECTED_HTTP_SESSIONS: usize = 64;
const HTTP_STREAM_IDLE_TIMEOUT_MS: u64 = 2 * 60 * 1000;
const HTTP_STREAM_REAPER_INTERVAL_SECS: u64 = 15;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct McpClientInfoDto {
    pub client_id: String,
    pub client_name: String,
    pub client_version: Option<String>,
    pub protocol_version: Option<String>,
    pub transport: String,
    pub pid: Option<u32>,
    pub process_name: Option<String>,
    pub connected: bool,
    pub connected_at_ms: u64,
    pub last_active_at_ms: u64,
    pub disconnected_at_ms: Option<u64>,
    pub call_count: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct McpStatusDto {
    pub enabled: bool,
    pub running: bool,
    pub background_enabled: bool,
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
    http_enabled: Arc<AtomicBool>,
    http_running: Arc<AtomicBool>,
    http_port: Arc<std::sync::atomic::AtomicU16>,
    http_token: Arc<Mutex<String>>,
    app_data_dir: PathBuf,
    pipe_name: String,
    app: Option<AppHandle>,
    pool: McpSessionPool,
    approvals: McpApprovalCoordinator,
    tabs: McpTabBridge,
    tunnels: McpTunnelManager,
    clients: Arc<DashMap<String, McpClientInfoDto>>,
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
        app: Option<AppHandle>,
    ) -> Self {
        Self::with_pipe_name(
            app_data_dir,
            hosts,
            keys,
            sftp_manager,
            tunnel_registry,
            app,
            default_mcp_pipe_name(),
        )
    }

    pub fn with_pipe_name(
        app_data_dir: PathBuf,
        hosts: HostService,
        keys: KeyService,
        sftp_manager: SftpSessionManager,
        tunnel_registry: ActiveTunnelRegistry,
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
        Self {
            enabled: Arc::new(AtomicBool::new(prefs.mcp_enabled)),
            running: Arc::new(AtomicBool::new(false)),
            background_enabled: Arc::new(AtomicBool::new(prefs.mcp_background_enabled)),
            http_enabled: Arc::new(AtomicBool::new(prefs.mcp_http_enabled)),
            http_running: Arc::new(AtomicBool::new(false)),
            http_port: Arc::new(std::sync::atomic::AtomicU16::new(prefs.mcp_http_port)),
            http_token: Arc::new(Mutex::new(token)),
            app_data_dir,
            pipe_name,
            app,
            pool,
            approvals,
            tabs,
            tunnels,
            clients: Arc::new(DashMap::new()),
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

    fn snapshot_clients(&self) -> Vec<McpClientInfoDto> {
        let mut list: Vec<McpClientInfoDto> = self
            .clients
            .iter()
            .map(|entry| entry.value().clone())
            .collect();
        // Connected first, then most recently connected
        list.sort_by(|a, b| {
            b.connected
                .cmp(&a.connected)
                .then_with(|| b.connected_at_ms.cmp(&a.connected_at_ms))
        });
        list
    }

    fn emit_clients_updated(&self) {
        if let Some(ref app) = self.app {
            let _ = app.emit(EVENT_MCP_CLIENTS_UPDATED, self.snapshot_clients());
        }
    }

    fn prune_disconnected_clients(&self) {
        // Drop disconnected probe sessions (e.g. startup `initialize` + `tools/list` with 0 tool calls).
        let mut removed: Vec<String> = self
            .clients
            .iter()
            .filter(|e| !e.value().connected && e.value().call_count == 0)
            .map(|e| e.key().clone())
            .collect();
        for id in &removed {
            self.clients.remove(id);
        }
        let mut disconnected: Vec<(String, u64)> = self
            .clients
            .iter()
            .filter(|e| !e.value().connected)
            .map(|e| (e.key().clone(), e.value().disconnected_at_ms.unwrap_or(0)))
            .collect();
        if disconnected.len() > MAX_RETAINED_DISCONNECTED_CLIENTS {
            disconnected.sort_by_key(|(_, ts)| *ts);
            let remove_count = disconnected.len() - MAX_RETAINED_DISCONNECTED_CLIENTS;
            for (id, _) in disconnected.into_iter().take(remove_count) {
                self.clients.remove(&id);
                removed.push(id);
            }
        }
        if !removed.is_empty() {
            self.approvals.remove_activity_for_clients(&removed);
            self.approvals.revoke_session_trust_for_clients(&removed);
        }
    }

    pub fn status(&self) -> McpStatusDto {
        let http_port = self.http_port.load(Ordering::Relaxed);
        McpStatusDto {
            enabled: self.enabled.load(Ordering::Relaxed),
            running: self.running.load(Ordering::Relaxed),
            background_enabled: self.background_enabled.load(Ordering::Relaxed),
            pipe_name: self.pipe_name.clone(),
            executable_path: Self::current_exe_string(),
            http_enabled: self.http_enabled.load(Ordering::Relaxed),
            http_running: self.http_running.load(Ordering::Relaxed),
            http_port,
            http_url: format!("http://127.0.0.1:{http_port}/stream"),
            http_sse_url: format!("http://127.0.0.1:{http_port}/sse"),
            http_token: self.http_token(),
            connected_clients: self.snapshot_clients(),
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
        let valid_port = if port < 1024 { 38450 } else { port };
        let token = self.http_token();
        startup_prefs::write_mcp_http_prefs(
            &self.app_data_dir,
            enabled,
            valid_port,
            Some(token),
        )?;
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
        if let Some(mut entry) = self.clients.get_mut(session_id) {
            entry.connected = false;
            entry.disconnected_at_ms = Some(McpApprovalCoordinator::now_ms());
        }
        self.prune_disconnected_clients();
        self.emit_clients_updated();
    }

    pub fn has_http_session(&self, sid: &str) -> bool {
        self.clients
            .get(sid)
            .is_some_and(|e| e.connected && e.transport == "HTTP Stream")
    }

    pub fn expire_idle_http_stream_sessions(&self, now_ms: u64, idle_timeout_ms: u64) -> usize {
        let mut expired = 0usize;
        for mut entry in self.clients.iter_mut() {
            if entry.connected
                && entry.transport == "HTTP Stream"
                && now_ms.saturating_sub(entry.last_active_at_ms) >= idle_timeout_ms
            {
                entry.connected = false;
                entry.disconnected_at_ms = Some(now_ms);
                expired += 1;
            }
        }
        if expired > 0 {
            self.prune_disconnected_clients();
            self.emit_clients_updated();
        }
        expired
    }

    pub fn register_http_session(&self, sid: &str, transport: &str) {
        let now_ms = McpApprovalCoordinator::now_ms();
        if let Some(mut existing) = self.clients.get_mut(sid) {
            existing.last_active_at_ms = now_ms;
            if !existing.connected {
                existing.connected = true;
                existing.disconnected_at_ms = None;
                self.emit_clients_updated();
            }
            return;
        }
        // Cap connected HTTP sessions to prevent unbounded memory growth from arbitrary session IDs.
        let mut http_connected: Vec<(String, u64)> = self
            .clients
            .iter()
            .filter(|e| e.value().connected && e.value().transport != "stdio")
            .map(|e| (e.key().clone(), e.value().last_active_at_ms))
            .collect();
        if http_connected.len() >= MAX_CONNECTED_HTTP_SESSIONS {
            http_connected.sort_by_key(|(_, ts)| *ts);
            let evict = http_connected.len() - MAX_CONNECTED_HTTP_SESSIONS + 1;
            for (old_id, _) in http_connected.into_iter().take(evict) {
                self.clients.remove(&old_id);
            }
        }
        self.clients.insert(
            sid.to_string(),
            McpClientInfoDto {
                client_id: sid.to_string(),
                client_name: format!("{transport} Client"),
                client_version: None,
                protocol_version: None,
                transport: transport.to_string(),
                pid: None,
                process_name: None,
                connected: true,
                connected_at_ms: now_ms,
                last_active_at_ms: now_ms,
                disconnected_at_ms: None,
                call_count: 0,
            },
        );
        self.emit_clients_updated();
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

        let trimmed = body.trim();
        if let Ok(parsed) = serde_json::from_str::<Value>(trimmed) {
            match parsed.get("method").and_then(Value::as_str) {
                Some("initialize") => {
                    let params = parsed.get("params").unwrap_or(&Value::Null);
                    let hs = extract_initialize_handshake(params);
                    if let Some(mut entry) = self.clients.get_mut(&sid) {
                        if let Some(name) = hs.client_name {
                            entry.client_name = name;
                        }
                        entry.client_version = hs.client_version;
                        entry.protocol_version = Some(hs.protocol_version);
                        entry.connected = true;
                    }
                    self.emit_clients_updated();
                }
                Some("tools/call") => {
                    if let Some(mut entry) = self.clients.get_mut(&sid) {
                        entry.call_count = entry.call_count.saturating_add(1);
                        entry.connected = true;
                    }
                }
                _ => {}
            }
        }

        let (live_name, live_ver) = self
            .clients
            .get(&sid)
            .map(|e| (Some(e.client_name.clone()), e.client_version.clone()))
            .unwrap_or((None, None));

        let ctx = ToolExecContext {
            pool: &self.pool,
            approvals: &self.approvals,
            tabs: &self.tabs,
            tunnels: &self.tunnels,
            client_id: Some(&sid),
            client_pid: None,
            client_name: live_name.as_deref(),
            client_version: live_ver.as_deref(),
        };

        let resp_json = dispatch_rpc_line(trimmed, &ctx)
            .await
            .and_then(|r| serde_json::to_string(&r).ok());
        (sid, resp_json)
    }

    pub fn clear_disconnected_clients(&self) -> Vec<McpClientInfoDto> {
        let removed: Vec<String> = self
            .clients
            .iter()
            .filter(|e| !e.value().connected)
            .map(|e| e.key().clone())
            .collect();
        for id in &removed {
            self.clients.remove(id);
        }
        self.approvals.remove_activity_for_clients(&removed);
        self.approvals.revoke_session_trust_for_clients(&removed);
        if self.clients.is_empty() {
            self.approvals.clear_session_trust();
        }
        let list = self.snapshot_clients();
        self.emit_clients_updated();
        list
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

    pub fn list_pending_approvals(&self) -> Vec<super::approval::McpApprovalRequestDto> {
        self.approvals.list_pending()
    }

    pub fn pending_approval_count(&self) -> usize {
        self.approvals.pending_count()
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

    fn sync_background_integration(&self) {
        if let Some(ref app) = self.app {
            crate::infra::os::tray::sync_tray_icon(app, self.is_background_active());
        }
        #[cfg(not(test))]
        crate::infra::os::startup::sync_background_startup(&self.app_data_dir);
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
        let fut = async move {
            svc.accept_loop(token).await;
            svc.running.store(false, Ordering::Relaxed);
        };
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            handle.spawn(fut);
        } else {
            tauri::async_runtime::spawn(fut);
        }

        // Start local HTTP (/sse + /stream) alongside Named Pipe only when enabled in prefs.
        if self.http_enabled.load(Ordering::Relaxed) {
            self.start_http();
        }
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
        let fut = async move {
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
                                McpApprovalCoordinator::now_ms(),
                                HTTP_STREAM_IDLE_TIMEOUT_MS,
                            );
                        }
                    }
                }
            });
            run_http_mcp_server(svc, port, token).await;
            reaper.abort();
        };
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            handle.spawn(fut);
        } else {
            tauri::async_runtime::spawn(fut);
        }
    }

    fn stop_http(&self) {
        if let Ok(mut guard) = self.http_shutdown_token.lock() {
            if let Some(token) = guard.take() {
                token.cancel();
            }
        }
        self.http_running.store(false, Ordering::Relaxed);
    }

    #[cfg(not(windows))]
    pub fn start(&self) {
        warn!("MCP Named Pipe server is currently supported on Windows only");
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
        let now = McpApprovalCoordinator::now_ms();
        for mut entry in self.clients.iter_mut() {
            if entry.connected {
                entry.connected = false;
                entry.disconnected_at_ms = Some(now);
            }
        }
        self.prune_disconnected_clients();
        self.emit_clients_updated();
    }

    #[cfg(windows)]
    async fn accept_loop(&self, token: CancellationToken) {
        use std::os::windows::io::AsRawHandle;
        use tokio::net::windows::named_pipe::ServerOptions;

        use super::pipe_security::{
            pipe_client_pid, resolve_process_name, OwnerOnlySecurityAttributes,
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
                match OwnerOnlySecurityAttributes::new_current_user() {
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

            let client_pid = pipe_client_pid(server.as_raw_handle());
            let process_name = client_pid.and_then(resolve_process_name);
            let client_id = Uuid::new_v4().to_string();
            let now_ms = McpApprovalCoordinator::now_ms();
            let initial_name = process_name
                .clone()
                .unwrap_or_else(|| "MCP Client".to_string());

            self.clients.insert(
                client_id.clone(),
                McpClientInfoDto {
                    client_id: client_id.clone(),
                    client_name: initial_name,
                    client_version: None,
                    protocol_version: None,
                    transport: "stdio".to_string(),
                    pid: client_pid,
                    process_name,
                    connected: true,
                    connected_at_ms: now_ms,
                    last_active_at_ms: now_ms,
                    disconnected_at_ms: None,
                    call_count: 0,
                },
            );
            self.emit_clients_updated();

            let svc = self.clone();
            let child_token = token.clone();
            tokio::spawn(async move {
                svc.handle_client(server, &client_id, client_pid, child_token)
                    .await;
                if let Some(mut entry) = svc.clients.get_mut(&client_id) {
                    entry.connected = false;
                    entry.disconnected_at_ms = Some(McpApprovalCoordinator::now_ms());
                }
                svc.prune_disconnected_clients();
                svc.emit_clients_updated();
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
                    let trimmed = line.trim();
                    if trimmed.is_empty() {
                        continue;
                    }

                    // Capture real clientInfo (name + version) on `initialize` and increment call_count on `tools/call`.
                    let now_ms = McpApprovalCoordinator::now_ms();
                    if let Some(mut entry) = self.clients.get_mut(client_id) {
                        entry.last_active_at_ms = now_ms;
                    }
                    if let Ok(parsed) = serde_json::from_str::<Value>(trimmed) {
                        match parsed.get("method").and_then(Value::as_str) {
                            Some("initialize") => {
                                let params = parsed.get("params").unwrap_or(&Value::Null);
                                let hs = extract_initialize_handshake(params);
                                if let Some(mut entry) = self.clients.get_mut(client_id) {
                                    if let Some(name) = hs.client_name {
                                        entry.client_name = name;
                                    }
                                    entry.client_version = hs.client_version;
                                    entry.protocol_version = Some(hs.protocol_version);
                                }
                                self.emit_clients_updated();
                            }
                            Some("tools/call") => {
                                if let Some(mut entry) = self.clients.get_mut(client_id) {
                                    entry.call_count = entry.call_count.saturating_add(1);
                                }
                            }
                            _ => {}
                        }
                    }

                    let (live_name, live_ver) = self
                        .clients
                        .get(client_id)
                        .map(|e| (Some(e.client_name.clone()), e.client_version.clone()))
                        .unwrap_or((None, None));

                    let ctx = ToolExecContext {
                        pool: &self.pool,
                        approvals: &self.approvals,
                        tabs: &self.tabs,
                        tunnels: &self.tunnels,
                        client_id: Some(client_id),
                        client_pid,
                        client_name: live_name.as_deref(),
                        client_version: live_ver.as_deref(),
                    };
                    if let Some(resp) = dispatch_rpc_line(trimmed, &ctx).await {
                        match serde_json::to_string(&resp) {
                            Ok(mut out) => {
                                out.push('\n');
                                if write_half.write_all(out.as_bytes()).await.is_err()
                                    || write_half.flush().await.is_err()
                                {
                                    break;
                                }
                            }
                            Err(e) => {
                                warn!("Failed to serialize MCP response: {e}");
                            }
                        }
                    }
                }
                Err(_) => break,
            }
        }
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use crate::infra::db::SqliteDb;
    use crate::infra::security::{SecretVault, TabSecretStore};
    use tokio::net::windows::named_pipe::ClientOptions;

    #[tokio::test]
    async fn named_pipe_server_captures_client_info_and_round_trips_tools() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db = SqliteDb::init_in_memory().expect("init in-memory db");
        let vault = SecretVault::new_in_memory();
        let hosts = HostService::new(db.clone(), vault.clone());
        let keys = KeyService::new(db, vault, dir.path()).expect("keys");
        let sftp = SftpSessionManager::new(TabSecretStore::new());
        let pipe_name = format!(r"\\.\pipe\coreterm_mcp_test_{}", Uuid::new_v4().simple());

        let svc = McpService::with_pipe_name(
            dir.path().to_path_buf(),
            hosts,
            keys,
            sftp,
            ActiveTunnelRegistry::new(),
            None,
            pipe_name.clone(),
        );
        svc.start();

        let mut client = None;
        for _ in 0..20 {
            if let Ok(c) = ClientOptions::new().open(&pipe_name) {
                client = Some(c);
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(25)).await;
        }
        let client = client.expect("connect to MCP named pipe");
        let (r, mut w) = tokio::io::split(client);
        let mut reader = BufReader::new(r);

        w.write_all(
            b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"2025-03-26\",\"clientInfo\":{\"name\":\"antigravity-client\",\"version\":\"1.0.0\"}}}\n",
        )
        .await
        .expect("write init");
        w.flush().await.expect("flush init");

        let mut resp_line = String::new();
        reader.read_line(&mut resp_line).await.expect("read init");
        let parsed: serde_json::Value = serde_json::from_str(&resp_line).expect("json");
        assert_eq!(parsed["id"], 1);
        assert_eq!(parsed["result"]["serverInfo"]["name"], "coreterm");

        w.write_all(
            b"{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/call\",\"params\":{\"name\":\"coreterm_list_hosts\",\"arguments\":{}}}\n",
        )
        .await
        .expect("write list_hosts");
        w.flush().await.expect("flush list_hosts");

        resp_line.clear();
        reader.read_line(&mut resp_line).await.expect("read list_hosts");
        let parsed2: serde_json::Value = serde_json::from_str(&resp_line).expect("json");
        assert_eq!(parsed2["id"], 2);
        assert_eq!(parsed2["result"]["isError"], false);

        let status = svc.status();
        assert_eq!(status.connected_clients.len(), 1);
        assert_eq!(status.connected_clients[0].client_name, "antigravity-client");
        assert_eq!(
            status.connected_clients[0].client_version.as_deref(),
            Some("1.0.0")
        );
        assert_eq!(status.connected_clients[0].call_count, 1);

        let act = svc.list_activity();
        assert_eq!(act.len(), 1);
        assert_eq!(act[0].client_name.as_deref(), Some("antigravity-client"));
        assert_eq!(act[0].status, "SUCCESS");
        assert_eq!(act[0].request_json, "{}");

        svc.stop();
    }

    #[test]
    fn expires_idle_http_stream_sessions_without_touching_active_or_sse() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db = SqliteDb::init_in_memory().expect("init in-memory db");
        let vault = SecretVault::new_in_memory();
        let hosts = HostService::new(db.clone(), vault.clone());
        let keys = KeyService::new(db, vault, dir.path()).expect("keys");
        let sftp = SftpSessionManager::new(TabSecretStore::new());
        let pipe_name = format!(r"\\.\pipe\coreterm_mcp_idle_{}", Uuid::new_v4().simple());

        let svc = McpService::with_pipe_name(
            dir.path().to_path_buf(),
            hosts,
            keys,
            sftp,
            ActiveTunnelRegistry::new(),
            None,
            pipe_name,
        );
        svc.register_http_session("stale-http", "HTTP Stream");
        svc.register_http_session("stale-probe-http", "HTTP Stream");
        svc.register_http_session("fresh-http", "HTTP Stream");
        svc.register_http_session("live-sse", "SSE");

        let now = McpApprovalCoordinator::now_ms();
        if let Some(mut e) = svc.clients.get_mut("stale-http") {
            e.call_count = 2;
            e.last_active_at_ms = now - HTTP_STREAM_IDLE_TIMEOUT_MS - 1_000;
        }
        if let Some(mut e) = svc.clients.get_mut("stale-probe-http") {
            e.last_active_at_ms = now - HTTP_STREAM_IDLE_TIMEOUT_MS - 1_000;
        }
        if let Some(mut e) = svc.clients.get_mut("live-sse") {
            e.last_active_at_ms = now - HTTP_STREAM_IDLE_TIMEOUT_MS - 1_000;
        }

        let expired = svc.expire_idle_http_stream_sessions(now, HTTP_STREAM_IDLE_TIMEOUT_MS);
        assert_eq!(expired, 2);
        assert!(!svc.clients.get("stale-http").unwrap().connected);
        assert!(svc.clients.get("stale-probe-http").is_none());
        assert!(svc.clients.get("fresh-http").unwrap().connected);
        assert!(svc.clients.get("live-sse").unwrap().connected);
        assert!(!svc.has_http_session("stale-http"));
        assert!(!svc.has_http_session("stale-probe-http"));
        assert!(svc.has_http_session("fresh-http"));
        assert!(!svc.has_http_session("live-sse"));

        svc.disconnect_http_session("fresh-http");
        assert!(!svc.has_http_session("fresh-http"));
        assert!(svc.clients.get("fresh-http").is_none());
    }

    #[tokio::test]
    async fn background_preference_persists_across_mcp_enable_toggle() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db = SqliteDb::init_in_memory().expect("init in-memory db");
        let vault = SecretVault::new_in_memory();
        let hosts = HostService::new(db.clone(), vault.clone());
        let keys = KeyService::new(db, vault, dir.path()).expect("keys");
        let sftp = SftpSessionManager::new(TabSecretStore::new());
        let pipe_name = format!(r"\\.\pipe\coreterm_mcp_bg_{}", Uuid::new_v4().simple());

        let svc = McpService::with_pipe_name(
            dir.path().to_path_buf(),
            hosts,
            keys,
            sftp,
            ActiveTunnelRegistry::new(),
            None,
            pipe_name,
        );
        svc.http_enabled.store(false, Ordering::Relaxed);

        svc.set_enabled(true).expect("enable mcp");
        svc.set_background_enabled(true).expect("enable background");
        assert!(svc.is_background_active());

        let off = svc.set_enabled(false).expect("disable mcp");
        assert!(!off.enabled);
        assert!(off.background_enabled);
        assert!(!svc.is_background_active());

        let back_on = svc.set_enabled(true).expect("re-enable mcp");
        assert!(back_on.enabled);
        assert!(back_on.background_enabled);
        assert!(svc.is_background_active());

        svc.stop();
    }

    #[test]
    fn clear_disconnected_clients_removes_activity_and_revokes_trust() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db = SqliteDb::init_in_memory().expect("init in-memory db");
        let vault = SecretVault::new_in_memory();
        let hosts = HostService::new(db.clone(), vault.clone());
        let keys = KeyService::new(db, vault, dir.path()).expect("keys");
        let sftp = SftpSessionManager::new(TabSecretStore::new());
        let pipe_name = format!(r"\\.\pipe\coreterm_mcp_clear_{}", Uuid::new_v4().simple());

        let svc = McpService::with_pipe_name(
            dir.path().to_path_buf(),
            hosts,
            keys,
            sftp,
            ActiveTunnelRegistry::new(),
            None,
            pipe_name,
        );

        svc.register_http_session("old-session", "HTTP Stream");
        svc.register_http_session("live-session", "HTTP Stream");
        if let Some(mut e) = svc.clients.get_mut("old-session") {
            e.call_count = 1;
        }
        svc.approvals.trust_host_for_session("host-old", Some("old-session"));
        svc.approvals.trust_host_for_session("host-shared", Some("old-session"));
        svc.approvals.trust_host_for_session("host-shared", Some("live-session"));

        for (id, cid) in [("a1", "old-session"), ("a2", "live-session")] {
            svc.approvals.record_activity(McpActivityEntryDto {
                id: id.to_string(),
                timestamp_ms: 1,
                client_id: Some(cid.to_string()),
                client_name: Some("test".to_string()),
                client_version: None,
                tool_name: "coreterm_ssh_exec".to_string(),
                target: None,
                summary: "echo ok".to_string(),
                status: "SUCCESS".to_string(),
                duration_ms: 1,
                request_json: "{}".to_string(),
                response_json: "{}".to_string(),
                detail: None,
            });
        }

        svc.disconnect_http_session("old-session");
        svc.clear_disconnected_clients();

        let remaining_activity = svc.list_activity();
        assert_eq!(remaining_activity.len(), 1);
        assert_eq!(remaining_activity[0].client_id.as_deref(), Some("live-session"));
        assert!(!svc.approvals.is_host_trusted_for_session("host-old", Some("old-session")));
        assert!(!svc.approvals.is_host_trusted_for_session("host-shared", Some("old-session")));
        assert!(svc.approvals.is_host_trusted_for_session("host-shared", Some("live-session")));
        assert_eq!(svc.approvals.list_trusted_hosts(), vec!["host-shared".to_string()]);
    }
}
