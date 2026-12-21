use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use dashmap::DashMap;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::oneshot;
use uuid::Uuid;

use crate::ipc::events::{
    EVENT_MCP_ACTIVITY, EVENT_MCP_APPROVAL_REQUEST, EVENT_MCP_APPROVAL_RESOLVED,
};

use super::policy::RiskLevel;

const APPROVAL_TIMEOUT_SECS: u64 = 120;
const MAX_ACTIVITY_ENTRIES: usize = 100;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ApprovalDecision {
    AllowOnce,
    AllowRedacted,
    AllowSessionForHost,
    Deny,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct McpApprovalRequestDto {
    pub request_id: String,
    pub tool_name: String,
    pub host_id: Option<String>,
    pub host_label: Option<String>,
    pub client_name: Option<String>,
    pub risk_level: String,
    pub summary: String,
    pub detail: String,
    pub can_redact: bool,
    pub can_trust_session: bool,
    pub created_at_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct McpActivityEntryDto {
    pub id: String,
    pub timestamp_ms: u64,
    pub client_id: Option<String>,
    pub client_name: Option<String>,
    pub client_version: Option<String>,
    pub tool_name: String,
    pub target: Option<String>,
    pub summary: String,
    /// `"SUCCESS"` | `"REDACTED"` | `"DENIED"` | `"ERROR"`
    pub status: String,
    pub duration_ms: u64,
    pub request_json: String,
    pub response_json: String,
    pub detail: Option<String>,
}

struct PendingApproval {
    tx: oneshot::Sender<ApprovalDecision>,
}

#[derive(Clone, Default)]
pub struct McpApprovalCoordinator {
    pending: Arc<DashMap<String, PendingApproval>>,
    session_trusted_hosts: Arc<DashMap<String, u64>>,
    activity: Arc<Mutex<VecDeque<McpActivityEntryDto>>>,
    app: Arc<Mutex<Option<AppHandle>>>,
    surfaced_from_hidden: Arc<AtomicBool>,
}

impl McpApprovalCoordinator {
    pub fn new(app: Option<AppHandle>) -> Self {
        Self {
            pending: Arc::new(DashMap::new()),
            session_trusted_hosts: Arc::new(DashMap::new()),
            activity: Arc::new(Mutex::new(VecDeque::with_capacity(MAX_ACTIVITY_ENTRIES))),
            app: Arc::new(Mutex::new(app)),
            surfaced_from_hidden: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn mark_user_opened_window(&self) {
        self.surfaced_from_hidden.store(false, Ordering::SeqCst);
    }

    fn maybe_hide_after_approval(&self) {
        if !self.pending.is_empty() {
            return;
        }
        if self.surfaced_from_hidden.swap(false, Ordering::SeqCst) {
            if let Some(app) = self.get_app() {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.hide();
                }
            }
        }
    }

    pub fn now_ms() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    }

    pub fn is_host_trusted_for_session(&self, host_id: &str) -> bool {
        self.session_trusted_hosts.contains_key(host_id)
    }

    pub fn trust_host_for_session(&self, host_id: &str) {
        self.session_trusted_hosts
            .insert(host_id.to_string(), Self::now_ms());
    }

    pub fn clear_session_trust(&self) {
        self.session_trusted_hosts.clear();
    }

    pub fn list_trusted_hosts(&self) -> Vec<String> {
        self.session_trusted_hosts
            .iter()
            .map(|e| e.key().clone())
            .collect()
    }

    pub fn pending_count(&self) -> usize {
        self.pending.len()
    }

    pub fn record_activity(&self, entry: McpActivityEntryDto) {
        if let Ok(mut guard) = self.activity.lock() {
            if guard.len() >= MAX_ACTIVITY_ENTRIES {
                guard.pop_front();
            }
            guard.push_back(entry.clone());
        }
        if let Some(app) = self.get_app() {
            let _ = app.emit(EVENT_MCP_ACTIVITY, &entry);
        }
    }

    pub fn list_activity(&self) -> Vec<McpActivityEntryDto> {
        self.activity
            .lock()
            .map(|g| g.iter().rev().cloned().collect())
            .unwrap_or_default()
    }

    pub fn clear_activity(&self) {
        if let Ok(mut guard) = self.activity.lock() {
            guard.clear();
        }
    }

    pub fn resolve_approval(&self, request_id: &str, decision: ApprovalDecision) -> bool {
        if let Some((_, pending)) = self.pending.remove(request_id) {
            let _ = pending.tx.send(decision);
            if let Some(app) = self.get_app() {
                let _ = app.emit(EVENT_MCP_APPROVAL_RESOLVED, request_id);
            }
            self.maybe_hide_after_approval();
            true
        } else {
            false
        }
    }

    pub fn cancel_all_pending(&self) {
        let keys: Vec<String> = self.pending.iter().map(|e| e.key().clone()).collect();
        for k in keys {
            if let Some((_, pending)) = self.pending.remove(&k) {
                let _ = pending.tx.send(ApprovalDecision::Deny);
            }
        }
        self.maybe_hide_after_approval();
    }

    /// Requests approval from the CoreTerm GUI user if required by `risk`.
    /// Auto-allows `AutoReadOnly` and session-trusted `ApprovalRequired` calls.
    #[allow(clippy::too_many_arguments)]
    pub async fn check_or_request(
        &self,
        risk: RiskLevel,
        tool_name: &str,
        host_id: Option<&str>,
        host_label: Option<&str>,
        client_name: Option<&str>,
        summary: String,
        detail: String,
    ) -> Result<ApprovalDecision, String> {
        match risk {
            RiskLevel::AutoReadOnly => return Ok(ApprovalDecision::AllowOnce),
            RiskLevel::ApprovalRequired => {
                if let Some(hid) = host_id {
                    if self.is_host_trusted_for_session(hid) {
                        return Ok(ApprovalDecision::AllowOnce);
                    }
                }
            }
            RiskLevel::SensitiveRead | RiskLevel::AlwaysPromptDestructive => {}
        }

        let Some(app) = self.get_app() else {
            return Err("CoreTerm UI is unavailable to approve this MCP action.".to_string());
        };

        let request_id = Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel();
        self.pending
            .insert(request_id.clone(), PendingApproval { tx });

        let risk_str = match risk {
            RiskLevel::AutoReadOnly => "read_only",
            RiskLevel::SensitiveRead => "sensitive_read",
            RiskLevel::ApprovalRequired => "approval_required",
            RiskLevel::AlwaysPromptDestructive => "destructive",
        };

        let payload = McpApprovalRequestDto {
            request_id: request_id.clone(),
            tool_name: tool_name.to_string(),
            host_id: host_id.map(ToString::to_string),
            host_label: host_label.map(ToString::to_string),
            client_name: client_name.map(ToString::to_string),
            risk_level: risk_str.to_string(),
            summary,
            detail,
            can_redact: risk == RiskLevel::SensitiveRead,
            can_trust_session: risk == RiskLevel::ApprovalRequired && host_id.is_some(),
            created_at_ms: Self::now_ms(),
        };

        let _ = app.emit(EVENT_MCP_APPROVAL_REQUEST, &payload);
        if surface_main_window_for_attention(&app) {
            self.surfaced_from_hidden.store(true, Ordering::SeqCst);
        }

        let decision = match tokio::time::timeout(Duration::from_secs(APPROVAL_TIMEOUT_SECS), rx)
            .await
        {
            Ok(Ok(d)) => d,
            Ok(Err(_)) => ApprovalDecision::Deny,
            Err(_) => {
                self.pending.remove(&request_id);
                let _ = app.emit(EVENT_MCP_APPROVAL_RESOLVED, &request_id);
                self.maybe_hide_after_approval();
                return Err(format!(
                    "Approval timed out after {APPROVAL_TIMEOUT_SECS}s in CoreTerm UI."
                ));
            }
        };

        if decision == ApprovalDecision::AllowSessionForHost {
            if let Some(hid) = host_id {
                self.trust_host_for_session(hid);
            }
        }

        Ok(decision)
    }

    fn get_app(&self) -> Option<AppHandle> {
        self.app.lock().ok().and_then(|g| g.clone())
    }
}

/// Surfaces the main window and returns `true` if it was previously hidden (e.g. in System Tray).
fn surface_main_window_for_attention(app: &AppHandle) -> bool {
    if let Some(win) = app.get_webview_window("main") {
        let was_hidden = !win.is_visible().unwrap_or(false);
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        was_hidden
    } else {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn auto_allows_read_only_and_session_trusted_hosts_but_never_destructive() {
        let coord = McpApprovalCoordinator::new(None);
        assert_eq!(
            coord
                .check_or_request(
                    RiskLevel::AutoReadOnly,
                    "coreterm_ssh_exec",
                    Some("h1"),
                    Some("homelab"),
                    Some("claude.exe"),
                    "docker ps".to_string(),
                    "docker ps".to_string(),
                )
                .await
                .unwrap(),
            ApprovalDecision::AllowOnce
        );

        coord.trust_host_for_session("h1");
        assert_eq!(
            coord
                .check_or_request(
                    RiskLevel::ApprovalRequired,
                    "coreterm_ssh_exec",
                    Some("h1"),
                    Some("homelab"),
                    Some("claude.exe"),
                    "docker restart nginx".to_string(),
                    "docker restart nginx".to_string(),
                )
                .await
                .unwrap(),
            ApprovalDecision::AllowOnce
        );

        // Destructive must NEVER bypass approval even when host is session-trusted.
        let destructive_res = coord
            .check_or_request(
                RiskLevel::AlwaysPromptDestructive,
                "coreterm_ssh_exec",
                Some("h1"),
                Some("homelab"),
                Some("claude.exe"),
                "docker compose down -v".to_string(),
                "docker compose down -v".to_string(),
            )
            .await;
        assert!(destructive_res.is_err());
    }
}
