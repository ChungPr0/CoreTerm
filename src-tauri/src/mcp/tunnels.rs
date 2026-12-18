use std::sync::Arc;

use dashmap::DashMap;
use serde::Serialize;
use tokio::net::TcpListener;
use tokio_util::sync::CancellationToken;
use tracing::{info, warn};
use uuid::Uuid;

use crate::sftp::session::RemoteSftpClient;
use crate::ssh::ActiveTunnelRegistry;

use super::approval::McpApprovalCoordinator;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct McpTunnelDto {
    pub tunnel_id: String,
    pub host_id: String,
    pub host_alias: String,
    pub bind_address: String,
    pub bind_port: u16,
    pub target_host: String,
    pub target_port: u16,
    pub created_at_ms: u64,
}

struct ActiveMcpTunnel {
    info: McpTunnelDto,
    owner_tab_id: String,
    cancel_token: CancellationToken,
}

/// Manages live ephemeral TCP port forwards over pooled `russh` `direct-tcpip` channels,
/// synchronized with CoreTerm's `ActiveTunnelRegistry` to avoid port collisions with SSH tabs.
#[derive(Clone)]
pub struct McpTunnelManager {
    tunnels: Arc<DashMap<String, ActiveMcpTunnel>>,
    registry: ActiveTunnelRegistry,
}

impl McpTunnelManager {
    pub fn new(registry: ActiveTunnelRegistry) -> Self {
        Self {
            tunnels: Arc::new(DashMap::new()),
            registry,
        }
    }

    pub fn list_tunnels(&self) -> Vec<McpTunnelDto> {
        let mut items: Vec<McpTunnelDto> = self
            .tunnels
            .iter()
            .map(|e| e.value().info.clone())
            .collect();
        items.sort_by_key(|t| t.created_at_ms);
        items
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn open_local_tunnel(
        &self,
        client: Arc<RemoteSftpClient>,
        host_id: &str,
        host_alias: &str,
        bind_address: &str,
        bind_port: u16,
        target_host: &str,
        target_port: u16,
    ) -> Result<McpTunnelDto, String> {
        let bind_addr = normalize_bind_address(bind_address)?;
        let tgt_host = target_host.trim();
        if tgt_host.is_empty() {
            return Err("Target host cannot be empty".to_string());
        }
        if bind_port == 0 || target_port == 0 {
            return Err("Ports must be between 1 and 65535".to_string());
        }

        let probe = self.registry.check_single_port(&bind_addr, bind_port);
        if probe.status != "AVAILABLE" {
            let reason = match probe.conflicting_process_name {
                Some(name) => format!(
                    "Local port {bind_addr}:{bind_port} is already in use by {name} (PID {})",
                    probe.conflicting_pid.unwrap_or(0)
                ),
                None => format!(
                    "Local port {bind_addr}:{bind_port} is already in use ({})",
                    probe.status
                ),
            };
            return Err(reason);
        }

        let listener = TcpListener::bind((bind_addr.as_str(), bind_port))
            .await
            .map_err(|e| format!("Failed to bind {bind_addr}:{bind_port}: {e}"))?;

        let tunnel_id = Uuid::new_v4().to_string();
        let owner_tab_id = format!("mcp-tunnel:{tunnel_id}");
        let cancel_token = CancellationToken::new();

        self.registry.register_tunnel(
            &bind_addr,
            bind_port,
            &owner_tab_id,
            host_id,
            &tunnel_id,
        );

        let info = McpTunnelDto {
            tunnel_id: tunnel_id.clone(),
            host_id: host_id.to_string(),
            host_alias: host_alias.to_string(),
            bind_address: bind_addr.clone(),
            bind_port,
            target_host: tgt_host.to_string(),
            target_port,
            created_at_ms: McpApprovalCoordinator::now_ms(),
        };

        self.tunnels.insert(
            tunnel_id.clone(),
            ActiveMcpTunnel {
                info: info.clone(),
                owner_tab_id: owner_tab_id.clone(),
                cancel_token: cancel_token.clone(),
            },
        );

        let target_host_owned = tgt_host.to_string();
        let tunnels_map = Arc::clone(&self.tunnels);
        let registry = self.registry.clone();
        let tid_for_task = tunnel_id.clone();

        tokio::spawn(async move {
            info!(
                "MCP ephemeral tunnel {tid_for_task} listening on {bind_addr}:{bind_port} -> {target_host_owned}:{target_port}"
            );
            loop {
                let accepted = tokio::select! {
                    _ = cancel_token.cancelled() => break,
                    res = listener.accept() => res,
                };
                let (mut inbound, peer_addr) = match accepted {
                    Ok(pair) => pair,
                    Err(e) => {
                        warn!("MCP tunnel {tid_for_task} accept error: {e}");
                        break;
                    }
                };
                let client_clone = Arc::clone(&client);
                let tgt_clone = target_host_owned.clone();
                let child_cancel = cancel_token.clone();
                tokio::spawn(async move {
                    let orig_ip = peer_addr.ip().to_string();
                    let orig_port = peer_addr.port();
                    let channel = match client_clone
                        .open_direct_tcpip(&tgt_clone, target_port, &orig_ip, orig_port)
                        .await
                    {
                        Ok(ch) => ch,
                        Err(e) => {
                            warn!("MCP tunnel direct-tcpip failed: {e}");
                            return;
                        }
                    };
                    let mut ssh_stream = channel.into_stream();
                    tokio::select! {
                        _ = child_cancel.cancelled() => {}
                        _ = tokio::io::copy_bidirectional(&mut inbound, &mut ssh_stream) => {}
                    }
                });
            }
            tunnels_map.remove(&tid_for_task);
            registry.release_tab_tunnels(&owner_tab_id);
            info!("MCP ephemeral tunnel {tid_for_task} closed");
        });

        Ok(info)
    }

    pub fn close_tunnel(&self, tunnel_id: &str) -> bool {
        if let Some((_, entry)) = self.tunnels.remove(tunnel_id) {
            entry.cancel_token.cancel();
            self.registry.release_tab_tunnels(&entry.owner_tab_id);
            true
        } else {
            false
        }
    }

    pub fn close_by_port(&self, bind_port: u16) -> Option<String> {
        let found_id = self
            .tunnels
            .iter()
            .find(|e| e.value().info.bind_port == bind_port)
            .map(|e| e.key().clone())?;
        if self.close_tunnel(&found_id) {
            Some(found_id)
        } else {
            None
        }
    }

    pub fn close_all(&self) {
        let ids: Vec<String> = self.tunnels.iter().map(|e| e.key().clone()).collect();
        for id in ids {
            self.close_tunnel(&id);
        }
    }
}

fn normalize_bind_address(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("localhost") {
        return Ok("127.0.0.1".to_string());
    }
    if matches!(trimmed, "127.0.0.1" | "::1") {
        return Ok(trimmed.to_string());
    }
    Err(format!(
        "Unsupported bind_address '{trimmed}'. MCP tunnels are restricted to loopback: 127.0.0.1, localhost, ::1."
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_and_normalizes_bind_address() {
        assert_eq!(normalize_bind_address("").unwrap(), "127.0.0.1");
        assert_eq!(normalize_bind_address("localhost").unwrap(), "127.0.0.1");
        assert_eq!(normalize_bind_address("::1").unwrap(), "::1");
        assert!(normalize_bind_address("0.0.0.0").is_err());
        assert!(normalize_bind_address("192.168.1.5").is_err());
    }
}
