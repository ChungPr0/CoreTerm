use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use dashmap::DashMap;
use serde::Serialize;
use tauri::AppHandle;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio_util::sync::CancellationToken;
use tracing::{info, warn};
use uuid::Uuid;

use crate::hosts::HostService;
use crate::infra::os::startup_prefs;
use crate::keys::KeyService;
use crate::sftp::SftpSessionManager;
use crate::ssh::ActiveTunnelRegistry;

use super::approval::{ApprovalDecision, McpActivityEntryDto, McpApprovalCoordinator};
use super::pipe_security::default_mcp_pipe_name;
use super::protocol::dispatch_rpc_line;
use super::session_pool::McpSessionPool;
use super::tab_bridge::McpTabBridge;
use super::tools::ToolExecContext;
use super::tunnels::{McpTunnelDto, McpTunnelManager};

const MAX_RPC_LINE_BYTES: usize = 4 * 1024 * 1024;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct McpClientInfoDto {
    pub client_id: String,
    pub pid: Option<u32>,
    pub process_name: Option<String>,
    pub connected_at_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct McpStatusDto {
    pub enabled: bool,
    pub running: bool,
    pub pipe_name: String,
    pub executable_path: String,
    pub connected_clients: Vec<McpClientInfoDto>,
    pub pending_approvals: usize,
    pub trusted_hosts: Vec<String>,
    pub active_tunnels: Vec<McpTunnelDto>,
}

#[derive(Clone)]
pub struct McpService {
    enabled: Arc<AtomicBool>,
    running: Arc<AtomicBool>,
    app_data_dir: PathBuf,
    pipe_name: String,
    pool: McpSessionPool,
    approvals: McpApprovalCoordinator,
    tabs: McpTabBridge,
    tunnels: McpTunnelManager,
    clients: Arc<DashMap<String, McpClientInfoDto>>,
    shutdown_token: Arc<Mutex<Option<CancellationToken>>>,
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
        let initial_enabled = startup_prefs::read_startup_prefs_from_dir(&app_data_dir).mcp_enabled;
        let pool = McpSessionPool::new(hosts, keys, sftp_manager, app.clone());
        let approvals = McpApprovalCoordinator::new(app.clone());
        let tabs = McpTabBridge::new(app);
        let tunnels = McpTunnelManager::new(tunnel_registry);
        Self {
            enabled: Arc::new(AtomicBool::new(initial_enabled)),
            running: Arc::new(AtomicBool::new(false)),
            app_data_dir,
            pipe_name,
            pool,
            approvals,
            tabs,
            tunnels,
            clients: Arc::new(DashMap::new()),
            shutdown_token: Arc::new(Mutex::new(None)),
        }
    }

    pub fn pipe_name(&self) -> &str {
        &self.pipe_name
    }

    pub fn is_enabled(&self) -> bool {
        self.enabled.load(Ordering::Relaxed)
    }

    pub fn status(&self) -> McpStatusDto {
        let executable_path = std::env::current_exe()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_else(|_| "coreterm.exe".to_string());
        let mut connected_clients: Vec<McpClientInfoDto> = self
            .clients
            .iter()
            .map(|entry| entry.value().clone())
            .collect();
        connected_clients.sort_by_key(|c| c.connected_at_ms);

        McpStatusDto {
            enabled: self.enabled.load(Ordering::Relaxed),
            running: self.running.load(Ordering::Relaxed),
            pipe_name: self.pipe_name.clone(),
            executable_path,
            connected_clients,
            pending_approvals: self.approvals.pending_count(),
            trusted_hosts: self.approvals.list_trusted_hosts(),
            active_tunnels: self.tunnels.list_tunnels(),
        }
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

    pub fn list_activity(&self) -> Vec<McpActivityEntryDto> {
        self.approvals.list_activity()
    }

    pub fn clear_activity(&self) {
        self.approvals.clear_activity();
    }

    pub fn clear_session_trust(&self) {
        self.approvals.clear_session_trust();
    }

    pub fn set_enabled(&self, enabled: bool) -> Result<McpStatusDto, String> {
        startup_prefs::write_mcp_enabled(&self.app_data_dir, enabled)?;
        self.enabled.store(enabled, Ordering::Relaxed);
        if enabled {
            self.start();
        } else {
            self.stop();
        }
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
        tokio::spawn(async move {
            svc.accept_loop(token).await;
            svc.running.store(false, Ordering::Relaxed);
        });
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
        self.running.store(false, Ordering::Relaxed);
        self.approvals.cancel_all_pending();
        self.tabs.cancel_all();
        self.tunnels.close_all();
        self.pool.disconnect_all();
        self.clients.clear();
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
            let client_name = client_pid.and_then(resolve_process_name);
            let client_id = Uuid::new_v4().to_string();
            let now_ms = McpApprovalCoordinator::now_ms();

            self.clients.insert(
                client_id.clone(),
                McpClientInfoDto {
                    client_id: client_id.clone(),
                    pid: client_pid,
                    process_name: client_name.clone(),
                    connected_at_ms: now_ms,
                },
            );

            let svc = self.clone();
            let child_token = token.clone();
            tokio::spawn(async move {
                svc.handle_client(server, &client_id, client_pid, client_name, child_token)
                    .await;
                svc.clients.remove(&client_id);
            });
        }

        info!("Stopped CoreTerm MCP Named Pipe server");
    }

    #[cfg(windows)]
    async fn handle_client(
        &self,
        pipe: tokio::net::windows::named_pipe::NamedPipeServer,
        _client_id: &str,
        client_pid: Option<u32>,
        client_name: Option<String>,
        token: CancellationToken,
    ) {
        let (read_half, mut write_half) = tokio::io::split(pipe);
        let mut reader = BufReader::new(read_half);
        let mut line = String::new();

        loop {
            line.clear();
            let read_res = tokio::select! {
                _ = token.cancelled() => break,
                res = reader.read_line(&mut line) => res,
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
                    let ctx = ToolExecContext {
                        pool: &self.pool,
                        approvals: &self.approvals,
                        tabs: &self.tabs,
                        tunnels: &self.tunnels,
                        client_pid,
                        client_name: client_name.as_deref(),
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
    async fn named_pipe_server_round_trips_initialize_and_status_tool() {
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
            b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{}}\n",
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

        svc.stop();
    }
}
