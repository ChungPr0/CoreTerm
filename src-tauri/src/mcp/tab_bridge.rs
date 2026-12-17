use std::sync::{Arc, Mutex};
use std::time::Duration;

use dashmap::DashMap;
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter};
use tokio::sync::oneshot;
use uuid::Uuid;

use crate::ipc::events::EVENT_MCP_TAB_QUERY;

const TAB_QUERY_TIMEOUT_SECS: u64 = 5;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct McpTabQueryEventDto {
    pub request_id: String,
    pub action: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tab_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tail_lines: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub grep: Option<String>,
}

/// On-demand bridge to query open CoreTerm tabs and rendered `@xterm/xterm` buffers from the GUI.
#[derive(Clone, Default)]
pub struct McpTabBridge {
    pending: Arc<DashMap<String, oneshot::Sender<Value>>>,
    app: Arc<Mutex<Option<AppHandle>>>,
}

impl McpTabBridge {
    pub fn new(app: Option<AppHandle>) -> Self {
        Self {
            pending: Arc::new(DashMap::new()),
            app: Arc::new(Mutex::new(app)),
        }
    }

    pub fn resolve_query(&self, request_id: &str, payload: Value) -> bool {
        if let Some((_, tx)) = self.pending.remove(request_id) {
            let _ = tx.send(payload);
            true
        } else {
            false
        }
    }

    pub fn cancel_all(&self) {
        let keys: Vec<String> = self.pending.iter().map(|e| e.key().clone()).collect();
        for k in keys {
            self.pending.remove(&k);
        }
    }

    pub async fn list_tabs(&self) -> Result<Value, String> {
        self.send_query("list_tabs", None, None, None).await
    }

    pub async fn read_tab_output(
        &self,
        tab_id: Option<String>,
        tail_lines: Option<usize>,
        grep: Option<String>,
    ) -> Result<Value, String> {
        self.send_query("read_tab_output", tab_id, tail_lines, grep)
            .await
    }

    async fn send_query(
        &self,
        action: &str,
        tab_id: Option<String>,
        tail_lines: Option<usize>,
        grep: Option<String>,
    ) -> Result<Value, String> {
        let app = self
            .app
            .lock()
            .ok()
            .and_then(|g| g.clone())
            .ok_or_else(|| "CoreTerm UI is unavailable to read open tabs.".to_string())?;

        let request_id = Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel();
        self.pending.insert(request_id.clone(), tx);

        let event = McpTabQueryEventDto {
            request_id: request_id.clone(),
            action: action.to_string(),
            tab_id,
            tail_lines,
            grep,
        };
        if let Err(e) = app.emit(EVENT_MCP_TAB_QUERY, &event) {
            self.pending.remove(&request_id);
            return Err(format!("Failed to query CoreTerm tabs: {e}"));
        }

        match tokio::time::timeout(Duration::from_secs(TAB_QUERY_TIMEOUT_SECS), rx).await {
            Ok(Ok(val)) => Ok(val),
            Ok(Err(_)) => Err("CoreTerm tab query was cancelled.".to_string()),
            Err(_) => {
                self.pending.remove(&request_id);
                Err(format!(
                    "CoreTerm UI did not respond to tab query within {TAB_QUERY_TIMEOUT_SECS}s."
                ))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn resolve_query_delivers_payload_once() {
        let bridge = McpTabBridge::new(None);
        let (tx, mut rx) = oneshot::channel();
        bridge.pending.insert("req-1".to_string(), tx);
        assert!(bridge.resolve_query("req-1", json!({ "tabs": [] })));
        assert!(!bridge.resolve_query("req-1", json!({})));
        let received = rx.try_recv().expect("received payload");
        assert_eq!(received, json!({ "tabs": [] }));
    }
}
