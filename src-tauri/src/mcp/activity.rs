use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::ipc::events::EVENT_MCP_ACTIVITY;

const MAX_ACTIVITY_ENTRIES: usize = 100;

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

#[derive(Clone, Default)]
pub struct McpActivityLog {
    entries: Arc<Mutex<VecDeque<McpActivityEntryDto>>>,
    app: Option<AppHandle>,
}

impl McpActivityLog {
    pub fn new(app: Option<AppHandle>) -> Self {
        Self {
            entries: Arc::new(Mutex::new(VecDeque::with_capacity(MAX_ACTIVITY_ENTRIES))),
            app,
        }
    }

    pub fn record(&self, entry: McpActivityEntryDto) {
        if let Ok(mut guard) = self.entries.lock() {
            if guard.len() >= MAX_ACTIVITY_ENTRIES {
                guard.pop_front();
            }
            guard.push_back(entry.clone());
        }
        if let Some(ref app) = self.app {
            let _ = app.emit(EVENT_MCP_ACTIVITY, &entry);
        }
    }

    pub fn list(&self) -> Vec<McpActivityEntryDto> {
        self.entries
            .lock()
            .map(|g| g.iter().rev().cloned().collect())
            .unwrap_or_default()
    }

    pub fn clear(&self) {
        if let Ok(mut guard) = self.entries.lock() {
            guard.clear();
        }
    }

    pub fn remove_for_clients(&self, client_ids: &[String]) {
        if client_ids.is_empty() {
            return;
        }
        if let Ok(mut guard) = self.entries.lock() {
            guard.retain(|entry| match entry.client_id.as_deref() {
                Some(cid) => !client_ids.iter().any(|id| id == cid),
                None => true,
            });
        }
    }
}
