use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::tools::{all_tool_definitions, execute_tool_call, ToolExecContext};

pub const MCP_PROTOCOL_VERSION_2025: &str = "2025-03-26";
pub const MCP_PROTOCOL_VERSION_2024: &str = "2024-11-05";

#[derive(Debug, Clone, Deserialize)]
pub struct JsonRpcRequest {
    pub jsonrpc: Option<String>,
    pub id: Option<Value>,
    pub method: String,
    #[serde(default)]
    pub params: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JsonRpcResponse {
    pub jsonrpc: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<JsonRpcError>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct JsonRpcError {
    pub code: i32,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
}

impl JsonRpcResponse {
    pub fn ok(id: Option<Value>, result: Value) -> Self {
        Self {
            jsonrpc: "2.0".to_string(),
            id,
            result: Some(result),
            error: None,
        }
    }

    pub fn err(id: Option<Value>, code: i32, message: impl Into<String>) -> Self {
        Self {
            jsonrpc: "2.0".to_string(),
            id,
            result: None,
            error: Some(JsonRpcError {
                code,
                message: message.into(),
                data: None,
            }),
        }
    }
}

pub fn is_jsonrpc_initialize(raw: &str) -> bool {
    let Ok(Value::Object(map)) = serde_json::from_str::<Value>(raw.trim()) else {
        return false;
    };
    map.get("method").and_then(Value::as_str) == Some("initialize")
}

pub fn is_jsonrpc_tool_call(raw: &str) -> bool {
    let Ok(Value::Object(map)) = serde_json::from_str::<Value>(raw.trim()) else {
        return false;
    };
    map.get("method").and_then(Value::as_str) == Some("tools/call")
}

pub fn is_jsonrpc_notification(raw: &str) -> bool {
    let Ok(Value::Object(map)) = serde_json::from_str::<Value>(raw.trim()) else {
        return false;
    };
    !map.contains_key("id")
}

pub fn negotiate_protocol_version(requested: Option<&str>) -> &'static str {
    match requested {
        Some(MCP_PROTOCOL_VERSION_2024) => MCP_PROTOCOL_VERSION_2024,
        _ => MCP_PROTOCOL_VERSION_2025,
    }
}

pub struct InitializeHandshake {
    pub client_name: Option<String>,
    pub client_version: Option<String>,
    pub protocol_version: String,
}

pub fn extract_initialize_handshake(params: &Value) -> InitializeHandshake {
    let requested = params.get("protocolVersion").and_then(Value::as_str);
    let info = params.get("clientInfo");
    let client_name = info
        .and_then(|c| c.get("name"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    let client_version = info
        .and_then(|c| c.get("version"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    InitializeHandshake {
        client_name,
        client_version,
        protocol_version: negotiate_protocol_version(requested).to_string(),
    }
}

pub fn build_initialize_result(params: &Value) -> Value {
    let requested = params.get("protocolVersion").and_then(Value::as_str);
    json!({
        "protocolVersion": negotiate_protocol_version(requested),
        "capabilities": {
            "tools": {}
        },
        "serverInfo": {
            "name": "coreterm",
            "version": env!("CARGO_PKG_VERSION")
        }
    })
}

pub fn tool_text_result(text: impl Into<String>, is_error: bool) -> Value {
    json!({
        "content": [
            {
                "type": "text",
                "text": text.into()
            }
        ],
        "isError": is_error
    })
}

pub fn parse_rpc_request(line: &str) -> Result<JsonRpcRequest, Box<JsonRpcResponse>> {
    serde_json::from_str(line)
        .map_err(|e| Box::new(JsonRpcResponse::err(None, -32700, format!("Parse error: {e}"))))
}

pub async fn dispatch_rpc_request(
    req: JsonRpcRequest,
    ctx: &ToolExecContext<'_>,
) -> Option<JsonRpcResponse> {
    if req.jsonrpc.as_deref() != Some("2.0") {
        req.id.as_ref()?;
        return Some(JsonRpcResponse::err(
            req.id,
            -32600,
            "Invalid Request: jsonrpc must be \"2.0\"",
        ));
    }

    req.id.as_ref()?;

    let id = req.id.clone();
    let resp = match req.method.as_str() {
        "initialize" => JsonRpcResponse::ok(id, build_initialize_result(&req.params)),
        "ping" => JsonRpcResponse::ok(id, json!({})),
        "tools/list" => JsonRpcResponse::ok(id, all_tool_definitions()),
        "tools/call" => {
            let Some(name) = req.params.get("name").and_then(Value::as_str) else {
                return Some(JsonRpcResponse::err(
                    id,
                    -32602,
                    "Invalid params: missing tool 'name'",
                ));
            };
            let args = req
                .params
                .get("arguments")
                .cloned()
                .unwrap_or_else(|| json!({}));
            match execute_tool_call(name, &args, ctx).await {
                Ok(result) => JsonRpcResponse::ok(id, result),
                Err(msg) => JsonRpcResponse::err(id, -32602, msg),
            }
        }
        other => JsonRpcResponse::err(id, -32601, format!("Method not found: {other}")),
    };
    Some(resp)
}

#[cfg(test)]
pub async fn dispatch_rpc_line(
    line: &str,
    ctx: &ToolExecContext<'_>,
) -> Option<JsonRpcResponse> {
    match parse_rpc_request(line) {
        Ok(req) => dispatch_rpc_request(req, ctx).await,
        Err(err) => Some(*err),
    }
}

/// Offline fallback so MCP clients stay alive and lazily reconnect once CoreTerm MCP is enabled.
pub fn dispatch_offline_rpc_line(line: &str) -> Option<JsonRpcResponse> {
    let req = match parse_rpc_request(line) {
        Ok(r) => r,
        Err(err) => return Some(*err),
    };

    req.id.as_ref()?;

    let id = req.id.clone();
    let resp = match req.method.as_str() {
        "initialize" => JsonRpcResponse::ok(id, build_initialize_result(&req.params)),
        "ping" => JsonRpcResponse::ok(id, json!({})),
        "tools/list" => JsonRpcResponse::ok(id, all_tool_definitions()),
        "tools/call" => JsonRpcResponse::ok(
            id,
            tool_text_result(
                "CoreTerm GUI is not running or MCP is disabled. Open CoreTerm and enable MCP in Settings > MCP.",
                true,
            ),
        ),
        other => JsonRpcResponse::err(id, -32601, format!("Method not found: {other}")),
    };
    Some(resp)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hosts::HostService;
    use crate::infra::db::SqliteDb;
    use crate::infra::security::{SecretVault, TabSecretStore};
    use crate::keys::KeyService;
    use crate::mcp::approval::McpApprovalCoordinator;
    use crate::mcp::session_pool::McpSessionPool;
    use crate::mcp::tab_bridge::McpTabBridge;
    use crate::mcp::tunnels::McpTunnelManager;
    use crate::sftp::SftpSessionManager;
    use crate::ssh::ActiveTunnelRegistry;

    fn test_ctx() -> (
        tempfile::TempDir,
        McpSessionPool,
        McpApprovalCoordinator,
        McpTabBridge,
        McpTunnelManager,
    ) {
        let dir = tempfile::tempdir().expect("tempdir");
        let db = SqliteDb::init_in_memory().expect("init in-memory db");
        let vault = SecretVault::new_in_memory();
        let hosts = HostService::new(db.clone(), vault.clone());
        let keys = KeyService::new(db, vault, dir.path()).expect("keys");
        let sftp = SftpSessionManager::new(TabSecretStore::new());
        let pool = McpSessionPool::new(hosts, keys, sftp, None);
        let approvals = McpApprovalCoordinator::new(None);
        let tabs = McpTabBridge::new(None);
        let tunnels = McpTunnelManager::new(ActiveTunnelRegistry::new());
        (dir, pool, approvals, tabs, tunnels)
    }

    #[tokio::test]
    async fn initialize_and_notifications_follow_jsonrpc_spec() {
        let (_dir, pool, approvals, tabs, tunnels) = test_ctx();
        let ctx = ToolExecContext {
            pool: &pool,
            approvals: &approvals,
            tabs: &tabs,
            tunnels: &tunnels,
            pty: None,
            client_id: Some("c-1"),
            client_pid: Some(1234),
            client_name: Some("claude-code"),
            client_version: Some("1.0.0"),
        };

        let init = dispatch_rpc_line(
            r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2024-11-05"}}"#,
            &ctx,
        )
        .await
        .expect("init response");
        assert!(init.error.is_none());
        let res = init.result.expect("result");
        assert_eq!(res["protocolVersion"], "2024-11-05");
        assert_eq!(res["serverInfo"]["name"], "coreterm");

        assert!(dispatch_rpc_line(
            r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#,
            &ctx,
        )
        .await
        .is_none());
    }

    #[tokio::test]
    async fn tools_list_and_status_call_succeed() {
        let (_dir, pool, approvals, tabs, tunnels) = test_ctx();
        let ctx = ToolExecContext {
            pool: &pool,
            approvals: &approvals,
            tabs: &tabs,
            tunnels: &tunnels,
            pty: None,
            client_id: Some("c-2"),
            client_pid: Some(42),
            client_name: Some("cursor"),
            client_version: Some("0.49.0"),
        };

        let list = dispatch_rpc_line(
            r#"{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}"#,
            &ctx,
        )
        .await
        .expect("tools/list");
        let tools = list.result.expect("result")["tools"]
            .as_array()
            .expect("tools array")
            .clone();
        assert!(tools.iter().any(|t| t["name"] == "coreterm_ssh_exec"));
        assert!(tools.iter().any(|t| t["name"] == "coreterm_sftp_read_file"));
        assert!(tools.iter().any(|t| t["name"] == "coreterm_list_ssh_keys"));

        let call = dispatch_rpc_line(
            r#"{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"coreterm_status","arguments":{}}}"#,
            &ctx,
        )
        .await
        .expect("tools/call");
        let call_res = call.result.expect("call result");
        assert_eq!(call_res["isError"], false);
        let text = call_res["content"][0]["text"].as_str().expect("text");
        assert!(text.contains("cursor"));
        assert!(text.contains("\"host_count\": 0"));
        let act = approvals.list_activity();
        assert_eq!(act.len(), 1);
        assert_eq!(act[0].status, "SUCCESS");
        assert_eq!(act[0].client_version.as_deref(), Some("0.49.0"));
        assert!(!act[0].response_json.is_empty());
    }

    #[test]
    fn offline_dispatch_handles_initialize_and_returns_actionable_tool_error() {
        let init = dispatch_offline_rpc_line(
            r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}"#,
        )
        .expect("offline init");
        assert!(init.error.is_none());

        let call = dispatch_offline_rpc_line(
            r#"{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"coreterm_status","arguments":{}}}"#,
        )
        .expect("offline call");
        let res = call.result.expect("result");
        assert_eq!(res["isError"], true);
        assert!(res["content"][0]["text"]
            .as_str()
            .unwrap_or("")
            .contains("Settings > MCP"));
    }
}
