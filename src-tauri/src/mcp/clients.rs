use std::sync::Arc;

use dashmap::DashMap;
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

use crate::core::now_ms;
use crate::ipc::events::EVENT_MCP_CLIENTS_UPDATED;

use super::approval::McpApprovalCoordinator;
use super::protocol::{extract_initialize_handshake, JsonRpcRequest};

const MAX_RETAINED_DISCONNECTED_CLIENTS: usize = 20;
const MAX_CONNECTED_HTTP_SESSIONS: usize = 64;
pub(super) const HTTP_STREAM_IDLE_TIMEOUT_MS: u64 = 2 * 60 * 1000;
pub(super) const HTTP_STREAM_REAPER_INTERVAL_SECS: u64 = 15;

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

#[derive(Clone)]
pub(super) struct McpClientRegistry {
    pub(super) entries: Arc<DashMap<String, McpClientInfoDto>>,
    approvals: McpApprovalCoordinator,
    app: Option<AppHandle>,
}

impl McpClientRegistry {
    pub fn new(approvals: McpApprovalCoordinator, app: Option<AppHandle>) -> Self {
        Self {
            entries: Arc::new(DashMap::new()),
            approvals,
            app,
        }
    }

    pub fn snapshot(&self) -> Vec<McpClientInfoDto> {
        let mut list: Vec<McpClientInfoDto> = self
            .entries
            .iter()
            .map(|entry| entry.value().clone())
            .collect();
        list.sort_by(|a, b| {
            b.connected
                .cmp(&a.connected)
                .then_with(|| b.connected_at_ms.cmp(&a.connected_at_ms))
        });
        list
    }

    fn emit_updated(&self) {
        if let Some(ref app) = self.app {
            let _ = app.emit(EVENT_MCP_CLIENTS_UPDATED, self.snapshot());
        }
    }

    fn prune_disconnected(&self) {
        // Drop disconnected probe sessions (e.g. startup `initialize` + `tools/list` with 0 tool calls).
        let mut removed: Vec<String> = self
            .entries
            .iter()
            .filter(|e| !e.value().connected && e.value().call_count == 0)
            .map(|e| e.key().clone())
            .collect();
        for id in &removed {
            self.entries.remove(id);
        }
        let mut disconnected: Vec<(String, u64)> = self
            .entries
            .iter()
            .filter(|e| !e.value().connected)
            .map(|e| (e.key().clone(), e.value().disconnected_at_ms.unwrap_or(0)))
            .collect();
        if disconnected.len() > MAX_RETAINED_DISCONNECTED_CLIENTS {
            disconnected.sort_by_key(|(_, ts)| *ts);
            let remove_count = disconnected.len() - MAX_RETAINED_DISCONNECTED_CLIENTS;
            for (id, _) in disconnected.into_iter().take(remove_count) {
                self.entries.remove(&id);
                removed.push(id);
            }
        }
        if !removed.is_empty() {
            self.approvals.remove_activity_for_clients(&removed);
            self.approvals.revoke_session_trust_for_clients(&removed);
        }
    }

    #[cfg(windows)]
    pub fn register_stdio_client(
        &self,
        client_pid: Option<u32>,
        process_name: Option<String>,
    ) -> String {
        let client_id = Uuid::new_v4().to_string();
        let now = now_ms();
        let initial_name = process_name
            .clone()
            .unwrap_or_else(|| "MCP Client".to_string());
        self.entries.insert(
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
                connected_at_ms: now,
                last_active_at_ms: now,
                disconnected_at_ms: None,
                call_count: 0,
            },
        );
        self.emit_updated();
        client_id
    }

    pub fn disconnect_client(&self, client_id: &str) {
        if let Some(mut entry) = self.entries.get_mut(client_id) {
            entry.connected = false;
            entry.disconnected_at_ms = Some(now_ms());
        }
        self.prune_disconnected();
        self.emit_updated();
    }

    pub fn disconnect_all(&self) {
        let now = now_ms();
        for mut entry in self.entries.iter_mut() {
            if entry.connected {
                entry.connected = false;
                entry.disconnected_at_ms = Some(now);
            }
        }
        self.prune_disconnected();
        self.emit_updated();
    }

    pub fn has_http_session(&self, sid: &str) -> bool {
        self.entries
            .get(sid)
            .is_some_and(|e| e.connected && e.transport == "HTTP Stream")
    }

    pub fn expire_idle_http_stream_sessions(&self, now: u64, idle_timeout_ms: u64) -> usize {
        let mut expired = 0usize;
        for mut entry in self.entries.iter_mut() {
            if entry.connected
                && entry.transport == "HTTP Stream"
                && now.saturating_sub(entry.last_active_at_ms) >= idle_timeout_ms
            {
                entry.connected = false;
                entry.disconnected_at_ms = Some(now);
                expired += 1;
            }
        }
        if expired > 0 {
            self.prune_disconnected();
            self.emit_updated();
        }
        expired
    }

    pub fn register_http_session(&self, sid: &str, transport: &str) {
        let now = now_ms();
        if let Some(mut existing) = self.entries.get_mut(sid) {
            existing.last_active_at_ms = now;
            if !existing.connected {
                existing.connected = true;
                existing.disconnected_at_ms = None;
                self.emit_updated();
            }
            return;
        }
        // Cap connected HTTP sessions to bound memory against arbitrary session IDs.
        let mut http_connected: Vec<(String, u64)> = self
            .entries
            .iter()
            .filter(|e| e.value().connected && e.value().transport != "stdio")
            .map(|e| (e.key().clone(), e.value().last_active_at_ms))
            .collect();
        if http_connected.len() >= MAX_CONNECTED_HTTP_SESSIONS {
            http_connected.sort_by_key(|(_, ts)| *ts);
            let evict = http_connected.len() - MAX_CONNECTED_HTTP_SESSIONS + 1;
            for (old_id, _) in http_connected.into_iter().take(evict) {
                self.entries.remove(&old_id);
            }
        }
        self.entries.insert(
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
                connected_at_ms: now,
                last_active_at_ms: now,
                disconnected_at_ms: None,
                call_count: 0,
            },
        );
        self.emit_updated();
    }

    pub fn clear_disconnected(&self) -> Vec<McpClientInfoDto> {
        let removed: Vec<String> = self
            .entries
            .iter()
            .filter(|e| !e.value().connected)
            .map(|e| e.key().clone())
            .collect();
        for id in &removed {
            self.entries.remove(id);
        }
        self.approvals.remove_activity_for_clients(&removed);
        self.approvals.revoke_session_trust_for_clients(&removed);
        if self.entries.is_empty() {
            self.approvals.clear_session_trust();
        }
        let list = self.snapshot();
        self.emit_updated();
        list
    }

    pub fn record_rpc_request(
        &self,
        client_id: &str,
        req: &JsonRpcRequest,
    ) -> (Option<String>, Option<String>) {
        let now = now_ms();
        let mut initialized = false;
        let mut snapshot_meta = (None, None);
        if let Some(mut entry) = self.entries.get_mut(client_id) {
            entry.last_active_at_ms = now;
            match req.method.as_str() {
                "initialize" => {
                    let hs = extract_initialize_handshake(&req.params);
                    if let Some(name) = hs.client_name {
                        entry.client_name = name;
                    }
                    entry.client_version = hs.client_version;
                    entry.protocol_version = Some(hs.protocol_version);
                    entry.connected = true;
                    initialized = true;
                }
                "tools/call" => {
                    entry.call_count = entry.call_count.saturating_add(1);
                    entry.connected = true;
                }
                _ => {}
            }
            snapshot_meta = (Some(entry.client_name.clone()), entry.client_version.clone());
        }
        if initialized {
            self.emit_updated();
        }
        snapshot_meta
    }
}
