use std::collections::{HashSet, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use dashmap::DashMap;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tokio::sync::oneshot;
use uuid::Uuid;

use crate::ipc::events::{
    EVENT_MCP_ACTIVITY, EVENT_MCP_APPROVAL_REQUEST, EVENT_MCP_APPROVAL_RESOLVED,
};

use super::policy::RiskLevel;

const APPROVAL_TIMEOUT_SECS: u64 = 120;
const MAX_ACTIVITY_ENTRIES: usize = 100;
pub const APPROVAL_POPUP_WINDOW_LABEL: &str = "mcp-approval";
const APPROVAL_POPUP_WIDTH: f64 = 512.0;
const APPROVAL_POPUP_INITIAL_HEIGHT: f64 = 320.0;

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
    pub reason: Option<String>,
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
    dto: McpApprovalRequestDto,
}

#[derive(Clone, Default)]
pub struct McpApprovalCoordinator {
    pending: Arc<DashMap<String, PendingApproval>>,
    session_trusted_hosts: Arc<DashMap<String, HashSet<String>>>,
    activity: Arc<Mutex<VecDeque<McpActivityEntryDto>>>,
    app: Arc<Mutex<Option<AppHandle>>>,
}

impl McpApprovalCoordinator {
    pub fn new(app: Option<AppHandle>) -> Self {
        Self {
            pending: Arc::new(DashMap::new()),
            session_trusted_hosts: Arc::new(DashMap::new()),
            activity: Arc::new(Mutex::new(VecDeque::with_capacity(MAX_ACTIVITY_ENTRIES))),
            app: Arc::new(Mutex::new(app)),
        }
    }

    pub fn mark_user_opened_window(&self) {
        self.hide_approval_popup();
    }

    fn hide_approval_popup(&self) {
        if let Some(app) = self.get_app() {
            if let Some(popup) = app.get_webview_window(APPROVAL_POPUP_WINDOW_LABEL) {
                let _ = popup.hide();
            }
        }
    }

    fn hide_approval_popup_if_idle(&self) {
        if self.pending.is_empty() {
            self.hide_approval_popup();
        }
    }

    pub fn list_pending(&self) -> Vec<McpApprovalRequestDto> {
        let mut list: Vec<McpApprovalRequestDto> = self
            .pending
            .iter()
            .map(|e| e.value().dto.clone())
            .collect();
        list.sort_by_key(|r| r.created_at_ms);
        list
    }

    pub fn deny_oldest_pending(&self) -> bool {
        let oldest_id = self
            .pending
            .iter()
            .min_by_key(|e| e.value().dto.created_at_ms)
            .map(|e| e.key().clone());
        if let Some(id) = oldest_id {
            self.resolve_approval(&id, ApprovalDecision::Deny)
        } else {
            self.hide_approval_popup();
            false
        }
    }

    pub fn present_approval_popup(&self, height: f64) {
        let Some(app) = self.get_app() else {
            return;
        };
        let main_visible = app
            .get_webview_window("main")
            .and_then(|w| w.is_visible().ok())
            .unwrap_or(false);
        let Some(popup) = app.get_webview_window(APPROVAL_POPUP_WINDOW_LABEL) else {
            return;
        };
        if main_visible || self.pending.is_empty() {
            let _ = popup.hide();
            return;
        }
        let clamped_h = height.clamp(180.0, 640.0);
        let was_visible = popup.is_visible().unwrap_or(false);
        let _ = popup.set_size(tauri::Size::Logical(tauri::LogicalSize::new(
            APPROVAL_POPUP_WIDTH,
            clamped_h,
        )));
        if !was_visible {
            let _ = popup.center();
            let _ = popup.show();
        }
        let _ = popup.set_focus();
    }

    pub fn now_ms() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    }

    pub fn is_host_trusted_for_session(&self, host_id: &str, client_id: Option<&str>) -> bool {
        let key = client_id.unwrap_or("");
        self.session_trusted_hosts
            .get(host_id)
            .is_some_and(|clients| clients.contains(key))
    }

    pub fn trust_host_for_session(&self, host_id: &str, client_id: Option<&str>) {
        self.session_trusted_hosts
            .entry(host_id.to_string())
            .or_default()
            .insert(client_id.unwrap_or("").to_string());
    }

    pub fn revoke_session_trust_for_clients(&self, client_ids: &[String]) {
        if client_ids.is_empty() {
            return;
        }
        self.session_trusted_hosts.retain(|_, clients| {
            for id in client_ids {
                clients.remove(id);
            }
            !clients.is_empty()
        });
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

    pub fn remove_activity_for_clients(&self, client_ids: &[String]) {
        if client_ids.is_empty() {
            return;
        }
        if let Ok(mut guard) = self.activity.lock() {
            guard.retain(|entry| match entry.client_id.as_deref() {
                Some(cid) => !client_ids.iter().any(|id| id == cid),
                None => true,
            });
        }
    }

    pub fn resolve_approval(&self, request_id: &str, decision: ApprovalDecision) -> bool {
        if let Some((_, pending)) = self.pending.remove(request_id) {
            let _ = pending.tx.send(decision);
            if let Some(app) = self.get_app() {
                let _ = app.emit(EVENT_MCP_APPROVAL_RESOLVED, request_id);
            }
            self.hide_approval_popup_if_idle();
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
        self.hide_approval_popup_if_idle();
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
        client_id: Option<&str>,
        client_name: Option<&str>,
        reason: Option<String>,
        summary: String,
        detail: String,
    ) -> Result<ApprovalDecision, String> {
        match risk {
            RiskLevel::AutoReadOnly => return Ok(ApprovalDecision::AllowOnce),
            RiskLevel::ApprovalRequired => {
                if let Some(hid) = host_id {
                    if self.is_host_trusted_for_session(hid, client_id) {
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
            reason,
            summary,
            detail,
            can_redact: risk == RiskLevel::SensitiveRead,
            can_trust_session: risk == RiskLevel::ApprovalRequired && host_id.is_some(),
            created_at_ms: Self::now_ms(),
        };

        self.pending.insert(
            request_id.clone(),
            PendingApproval {
                tx,
                dto: payload.clone(),
            },
        );

        let _ = app.emit(EVENT_MCP_APPROVAL_REQUEST, &payload);
        self.surface_approval_ui(&app);

        let decision = match tokio::time::timeout(Duration::from_secs(APPROVAL_TIMEOUT_SECS), rx)
            .await
        {
            Ok(Ok(d)) => d,
            Ok(Err(_)) => ApprovalDecision::Deny,
            Err(_) => {
                self.pending.remove(&request_id);
                let _ = app.emit(EVENT_MCP_APPROVAL_RESOLVED, &request_id);
                self.hide_approval_popup_if_idle();
                return Err(format!(
                    "Approval timed out after {APPROVAL_TIMEOUT_SECS}s in CoreTerm UI."
                ));
            }
        };

        if decision == ApprovalDecision::AllowSessionForHost {
            if let Some(hid) = host_id {
                self.trust_host_for_session(hid, client_id);
            }
        }

        Ok(decision)
    }

    fn surface_approval_ui(&self, app: &AppHandle) {
        let main_visible = app
            .get_webview_window("main")
            .and_then(|w| w.is_visible().ok())
            .unwrap_or(false);
        if main_visible {
            self.hide_approval_popup();
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.set_focus();
            }
            return;
        }

        if let Some(popup) = app.get_webview_window(APPROVAL_POPUP_WINDOW_LABEL) {
            if !popup.is_visible().unwrap_or(false) {
                let _ = popup.center();
                let _ = popup.show();
            }
            let _ = popup.set_focus();
            return;
        }

        let app_clone = app.clone();
        let coord = self.clone();
        tauri::async_runtime::spawn(async move {
            if app_clone
                .get_webview_window(APPROVAL_POPUP_WINDOW_LABEL)
                .is_some()
            {
                return;
            }
            let builder = WebviewWindowBuilder::new(
                &app_clone,
                APPROVAL_POPUP_WINDOW_LABEL,
                WebviewUrl::App("index.html?window=mcp-approval".into()),
            )
            .title("CoreTerm · MCP Approval")
            .inner_size(APPROVAL_POPUP_WIDTH, APPROVAL_POPUP_INITIAL_HEIGHT)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .decorations(false)
            .always_on_top(true)
            .center()
            .visible(false);

            if let Ok(popup) = builder.build() {
                crate::infra::os::configure_main_window(&popup);
                let close_coord = coord.clone();
                popup.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        if !crate::infra::os::is_window_close_allowed() {
                            api.prevent_close();
                            close_coord.deny_oldest_pending();
                        }
                    }
                });
            }
        });
    }

    fn get_app(&self) -> Option<AppHandle> {
        self.app.lock().ok().and_then(|g| g.clone())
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
                    Some("c1"),
                    Some("claude.exe"),
                    None,
                    "docker ps".to_string(),
                    "docker ps".to_string(),
                )
                .await
                .unwrap(),
            ApprovalDecision::AllowOnce
        );

        coord.trust_host_for_session("h1", Some("c1"));
        assert_eq!(
            coord
                .check_or_request(
                    RiskLevel::ApprovalRequired,
                    "coreterm_ssh_exec",
                    Some("h1"),
                    Some("homelab"),
                    Some("c1"),
                    Some("claude.exe"),
                    Some("Restart Nginx".to_string()),
                    "docker restart nginx".to_string(),
                    "docker restart nginx".to_string(),
                )
                .await
                .unwrap(),
            ApprovalDecision::AllowOnce
        );

        // Trust is scoped to the granting client session.
        assert!(!coord.is_host_trusted_for_session("h1", Some("c2")));

        // Destructive must NEVER bypass approval even when host is session-trusted.
        let destructive_res = coord
            .check_or_request(
                RiskLevel::AlwaysPromptDestructive,
                "coreterm_ssh_exec",
                Some("h1"),
                Some("homelab"),
                Some("c1"),
                Some("claude.exe"),
                Some("Tear down stack".to_string()),
                "docker compose down -v".to_string(),
                "docker compose down -v".to_string(),
            )
            .await;
        assert!(destructive_res.is_err());
    }
}
