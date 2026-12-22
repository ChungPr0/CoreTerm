use serde_json::{json, Value};

use crate::ipc::dto::{CreateHostRequestDto, UpdateHostRequestDto, UpsertPortForwardRequestDto};

use super::approval::{ApprovalDecision, McpActivityEntryDto, McpApprovalCoordinator};
use super::policy::{classify_ssh_command, is_sensitive_path, RiskLevel};
use super::protocol::tool_text_result;
use super::redactor::redact_sensitive_text;
use super::session_pool::McpSessionPool;
use super::tab_bridge::McpTabBridge;
use super::tunnels::McpTunnelManager;

const DEFAULT_EXEC_TIMEOUT_SEC: u64 = 30;
const MAX_EXEC_OUTPUT_BYTES: usize = 128 * 1024;

pub fn all_tool_definitions() -> Value {
    json!({
        "tools": [
            {
                "name": "coreterm_status",
                "description": "Check CoreTerm MCP server connectivity, version, saved host count, active tunnels, and pending approval count.",
                "inputSchema": {
                    "type": "object",
                    "properties": {},
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_list_tabs",
                "description": "List all open tabs in CoreTerm (SSH terminals, local shells, SFTP, editor, settings) including which tab is active and whether the user has selected text.",
                "inputSchema": {
                    "type": "object",
                    "properties": {},
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_read_tab_output",
                "description": "Read clean rendered terminal output and any highlighted text selection from an open CoreTerm tab (defaults to the currently active tab). Useful for inspecting errors or Docker logs already visible on screen without copy-pasting.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "tab_id": { "type": "string", "description": "Optional tab_id from coreterm_list_tabs; defaults to the active tab" },
                        "tail_lines": { "type": "integer", "minimum": 1, "maximum": 1000, "description": "Number of recent rendered lines to return (default 120)" },
                        "grep": { "type": "string", "description": "Optional case-insensitive substring filter applied to lines" }
                    },
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_list_hosts",
                "description": "List all saved SSH hosts in CoreTerm (metadata only; secrets and private keys are never returned).",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "group": { "type": "string", "description": "Optional group name filter" },
                        "search": { "type": "string", "description": "Optional search query matching alias, host, or username" }
                    },
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_list_ssh_keys",
                "description": "List SSH key metadata stored in CoreTerm Key Vault (ID, name, type, fingerprint only; private key material is never exposed).",
                "inputSchema": {
                    "type": "object",
                    "properties": {},
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_upsert_host",
                "description": "Create or update a saved SSH host profile in CoreTerm. Requires user approval in CoreTerm UI.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "id": { "type": "string", "description": "Existing host ID to update; omit to create a new host" },
                        "alias": { "type": "string" },
                        "host": { "type": "string" },
                        "port": { "type": "integer", "minimum": 1, "maximum": 65535 },
                        "username": { "type": "string" },
                        "group_name": { "type": "string" },
                        "tags": { "type": "array", "items": { "type": "string" } },
                        "auth_method": { "type": "string", "enum": ["SSH_KEY", "PASSWORD"] },
                        "ssh_key_id": { "type": "string", "description": "Vault SSH key ID from coreterm_list_ssh_keys" },
                        "reason": { "type": "string", "description": "Brief purpose in the user's language shown in CoreTerm's approval dialog" }
                    },
                    "required": ["alias", "host", "username", "reason"],
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_delete_host",
                "description": "Delete a saved SSH host profile from CoreTerm. Always requires explicit user approval.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "host": { "type": "string", "description": "Host ID or exact alias" },
                        "reason": { "type": "string", "description": "Brief purpose in the user's language shown in CoreTerm's approval dialog" }
                    },
                    "required": ["host", "reason"],
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_ssh_exec",
                "description": "Execute a non-interactive SSH command on a saved CoreTerm host over an isolated russh channel (returns exit_code, stdout, stderr without disturbing open PTY tabs). Read-only inspection commands run automatically; mutating/sudo/sensitive commands prompt in CoreTerm UI.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "host": { "type": "string", "description": "Host ID or alias from coreterm_list_hosts" },
                        "command": { "type": "string", "description": "Shell command to execute" },
                        "cwd": { "type": "string", "description": "Optional remote working directory" },
                        "sudo": { "type": "boolean", "description": "Run via sudo (CoreTerm handles sudo password securely via UI prompt)" },
                        "timeout_sec": { "type": "integer", "minimum": 1, "maximum": 300, "description": "Timeout in seconds (default 30, max 300)" },
                        "reason": { "type": "string", "description": "Brief purpose in the user's language shown in CoreTerm's approval dialog if confirmation is needed" }
                    },
                    "required": ["host", "command", "reason"],
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_sftp_list_dir",
                "description": "List files and directories on a remote SSH host over SFTP.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "host": { "type": "string", "description": "Host ID or alias" },
                        "path": { "type": "string", "description": "Remote directory path (default '~')" },
                        "sudo": { "type": "boolean", "description": "Use elevated sudo SFTP session" },
                        "reason": { "type": "string", "description": "Optional brief purpose shown if sudo approval is required" }
                    },
                    "required": ["host"],
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_sftp_read_file",
                "description": "Read a UTF-8 text file (such as docker-compose.yml, nginx.conf, logs) from a remote host over SFTP. Sensitive files (.env, keys, secrets) trigger CoreTerm UI approval with optional secret redaction.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "host": { "type": "string", "description": "Host ID or alias" },
                        "path": { "type": "string", "description": "Remote file path" },
                        "start_line": { "type": "integer", "minimum": 1 },
                        "end_line": { "type": "integer", "minimum": 1 },
                        "sudo": { "type": "boolean" },
                        "reason": { "type": "string", "description": "Brief purpose in the user's language shown if sensitive-file or sudo approval is required" }
                    },
                    "required": ["host", "path"],
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_sftp_write_file",
                "description": "Write UTF-8 text content to a remote file over SFTP. Always requires user approval in CoreTerm UI.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "host": { "type": "string", "description": "Host ID or alias" },
                        "path": { "type": "string", "description": "Remote file path" },
                        "content": { "type": "string", "description": "Full UTF-8 file content to write" },
                        "sudo": { "type": "boolean" },
                        "reason": { "type": "string", "description": "Brief purpose in the user's language shown in CoreTerm's approval dialog" }
                    },
                    "required": ["host", "path", "content", "reason"],
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_sftp_delete",
                "description": "Delete a remote file or empty directory over SFTP. Always requires explicit user approval.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "host": { "type": "string", "description": "Host ID or alias" },
                        "path": { "type": "string", "description": "Remote path to delete" },
                        "sudo": { "type": "boolean" },
                        "reason": { "type": "string", "description": "Brief purpose in the user's language shown in CoreTerm's approval dialog" }
                    },
                    "required": ["host", "path", "reason"],
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_list_tunnels",
                "description": "List active ephemeral MCP port-forwarding tunnels and saved host port-forwarding rules.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "host": { "type": "string", "description": "Optional host ID or alias to filter saved rules" }
                    },
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_open_tunnel",
                "description": "Open a live local TCP port forward (127.0.0.1:bind_port -> target_host:target_port) over SSH immediately without reconnecting open terminal tabs. Optionally persists the rule to the host profile. Requires user approval in CoreTerm UI.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "host": { "type": "string", "description": "Host ID or alias" },
                        "bind_address": { "type": "string", "description": "Local bind address (default '127.0.0.1')" },
                        "bind_port": { "type": "integer", "minimum": 1, "maximum": 65535 },
                        "target_host": { "type": "string", "description": "Remote destination host (default '127.0.0.1')" },
                        "target_port": { "type": "integer", "minimum": 1, "maximum": 65535 },
                        "label": { "type": "string", "description": "Optional human-readable label (e.g. 'Uptime Kuma Web')" },
                        "persist_rule": { "type": "boolean", "description": "Also save this LOCAL forward permanently on the host profile (default false)" },
                        "reason": { "type": "string", "description": "Brief purpose in the user's language shown in CoreTerm's approval dialog" }
                    },
                    "required": ["host", "bind_port", "target_port", "reason"],
                    "additionalProperties": false
                }
            },
            {
                "name": "coreterm_close_tunnel",
                "description": "Close an active ephemeral MCP tunnel (by tunnel_id or bind_port) or delete a saved port-forwarding rule (by rule_id). Requires user approval.",
                "inputSchema": {
                    "type": "object",
                    "properties": {
                        "tunnel_id": { "type": "string", "description": "Active ephemeral tunnel ID from coreterm_list_tunnels" },
                        "bind_port": { "type": "integer", "minimum": 1, "maximum": 65535, "description": "Local bind port of an active ephemeral tunnel" },
                        "rule_id": { "type": "string", "description": "Saved host port-forwarding rule ID to delete" },
                        "reason": { "type": "string", "description": "Brief purpose in the user's language shown in CoreTerm's approval dialog" }
                    },
                    "additionalProperties": false
                }
            }
        ]
    })
}

pub struct ToolExecContext<'a> {
    pub pool: &'a McpSessionPool,
    pub approvals: &'a McpApprovalCoordinator,
    pub tabs: &'a McpTabBridge,
    pub tunnels: &'a McpTunnelManager,
    pub client_id: Option<&'a str>,
    pub client_pid: Option<u32>,
    pub client_name: Option<&'a str>,
    pub client_version: Option<&'a str>,
}

const MAX_ACTIVITY_PAYLOAD_BYTES: usize = 32 * 1024;

fn cap_utf8(input: &str, max_bytes: usize) -> String {
    if input.len() <= max_bytes {
        return input.to_string();
    }
    let mut end = max_bytes;
    while end > 0 && !input.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}\n… [truncated {} bytes]", &input[..end], input.len() - end)
}

fn extract_reason(args: &Value) -> Option<String> {
    args.get("reason")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| cap_utf8(s, 512))
}

pub async fn execute_tool_call(
    name: &str,
    args: &Value,
    ctx: &ToolExecContext<'_>,
) -> Result<Value, String> {
    let started = std::time::Instant::now();
    let request_json = cap_utf8(
        &serde_json::to_string_pretty(args).unwrap_or_else(|_| args.to_string()),
        MAX_ACTIVITY_PAYLOAD_BYTES,
    );

    let (target, summary, res) = match name {
        "coreterm_status" => (None, "Check MCP status".to_string(), handle_status(ctx)),
        "coreterm_list_tabs" => handle_list_tabs(ctx).await,
        "coreterm_read_tab_output" => handle_read_tab_output(args, ctx).await,
        "coreterm_list_hosts" => (None, "List saved hosts".to_string(), handle_list_hosts(args, ctx)),
        "coreterm_list_ssh_keys" => (None, "List SSH key metadata".to_string(), handle_list_keys(ctx)),
        "coreterm_upsert_host" => handle_upsert_host(args, ctx).await,
        "coreterm_delete_host" => handle_delete_host(args, ctx).await,
        "coreterm_ssh_exec" => handle_ssh_exec(args, ctx).await,
        "coreterm_sftp_list_dir" => handle_sftp_list_dir(args, ctx).await,
        "coreterm_sftp_read_file" => handle_sftp_read_file(args, ctx).await,
        "coreterm_sftp_write_file" => handle_sftp_write_file(args, ctx).await,
        "coreterm_sftp_delete" => handle_sftp_delete(args, ctx).await,
        "coreterm_list_tunnels" => (None, "List port forwards & tunnels".to_string(), handle_list_tunnels(args, ctx)),
        "coreterm_open_tunnel" => handle_open_tunnel(args, ctx).await,
        "coreterm_close_tunnel" => handle_close_tunnel(args, ctx).await,
        unknown => return Err(format!("Unknown tool: {unknown}")),
    };

    let (status_str, response_json, detail) = match &res {
        Ok(val) => {
            let text = val["content"][0]["text"].as_str().unwrap_or("");
            let capped = cap_utf8(text, MAX_ACTIVITY_PAYLOAD_BYTES);
            if val.get("isError").and_then(Value::as_bool) == Some(true) {
                let st = if text.to_ascii_lowercase().contains("denied by user") {
                    "DENIED"
                } else {
                    "ERROR"
                };
                (st, capped, Some(text.to_string()))
            } else {
                let redacted = serde_json::from_str::<Value>(text)
                    .ok()
                    .and_then(|v| v.get("redacted_secrets").and_then(Value::as_u64))
                    .unwrap_or(0)
                    > 0;
                (if redacted { "REDACTED" } else { "SUCCESS" }, capped, None)
            }
        }
        Err(e) => ("ERROR", e.clone(), Some(e.clone())),
    };

    ctx.approvals.record_activity(McpActivityEntryDto {
        id: uuid::Uuid::new_v4().to_string(),
        timestamp_ms: McpApprovalCoordinator::now_ms(),
        client_id: ctx.client_id.map(ToString::to_string),
        client_name: ctx.client_name.map(ToString::to_string),
        client_version: ctx.client_version.map(ToString::to_string),
        tool_name: name.to_string(),
        target,
        summary,
        status: status_str.to_string(),
        duration_ms: started.elapsed().as_millis() as u64,
        request_json,
        response_json,
        detail,
    });

    res
}

fn json_ok_result(payload: &Value) -> Result<Value, String> {
    let text = serde_json::to_string_pretty(payload).unwrap_or_else(|_| payload.to_string());
    Ok(tool_text_result(text, false))
}

fn tool_err_result(msg: impl Into<String>) -> Result<Value, String> {
    Ok(tool_text_result(msg, true))
}

fn handle_status(ctx: &ToolExecContext<'_>) -> Result<Value, String> {
    let host_count = ctx.pool.hosts().list(None, None, None).map(|h| h.len()).unwrap_or(0);
    json_ok_result(&json!({
        "status": "connected",
        "version": env!("CARGO_PKG_VERSION"),
        "host_count": host_count,
        "active_ephemeral_tunnels": ctx.tunnels.list_tunnels().len(),
        "pending_approvals": ctx.approvals.pending_count(),
        "trusted_hosts_in_session": ctx.approvals.list_trusted_hosts(),
        "client_pid": ctx.client_pid,
        "client_name": ctx.client_name,
    }))
}

async fn handle_list_tabs(
    ctx: &ToolExecContext<'_>,
) -> (Option<String>, String, Result<Value, String>) {
    let summary = "List open CoreTerm tabs".to_string();
    match ctx.tabs.list_tabs().await {
        Ok(payload) => (None, summary, json_ok_result(&payload)),
        Err(e) => (None, summary, tool_err_result(e)),
    }
}

async fn handle_read_tab_output(
    args: &Value,
    ctx: &ToolExecContext<'_>,
) -> (Option<String>, String, Result<Value, String>) {
    let tab_id = args
        .get("tab_id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    let tail_lines = args
        .get("tail_lines")
        .and_then(Value::as_u64)
        .map(|n| (n as usize).clamp(1, 1000))
        .or(Some(120));
    let grep = args
        .get("grep")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);

    let summary = match &tab_id {
        Some(id) => format!("Read output of tab {id}"),
        None => "Read output of active tab".to_string(),
    };

    match ctx.tabs.read_tab_output(tab_id, tail_lines, grep).await {
        Ok(mut payload) => {
            if let Some(err_msg) = payload.get("error").and_then(Value::as_str) {
                return (None, summary, tool_err_result(err_msg));
            }
            let title = payload.get("title").and_then(Value::as_str).map(ToString::to_string);
            let mut total_redacted = 0usize;
            if let Some(obj) = payload.as_object_mut() {
                if let Some(sel) = obj.get("selected_text").and_then(Value::as_str) {
                    let (redacted, c) = redact_sensitive_text(sel);
                    total_redacted += c;
                    obj.insert("selected_text".to_string(), Value::String(redacted));
                }
                if let Some(arr) = obj.get_mut("lines").and_then(Value::as_array_mut) {
                    for item in arr.iter_mut() {
                        if let Some(line) = item.as_str() {
                            let (redacted, c) = redact_sensitive_text(line);
                            total_redacted += c;
                            *item = Value::String(redacted);
                        }
                    }
                }
                obj.insert("redacted_secrets".to_string(), json!(total_redacted));
            }
            (title, summary, json_ok_result(&payload))
        }
        Err(e) => (None, summary, tool_err_result(e)),
    }
}

fn handle_list_hosts(args: &Value, ctx: &ToolExecContext<'_>) -> Result<Value, String> {
    let group = args.get("group").and_then(Value::as_str).map(ToString::to_string);
    let search = args.get("search").and_then(Value::as_str).map(ToString::to_string);
    match ctx.pool.hosts().list(group, None, search) {
        Ok(hosts) => {
            let sanitized: Vec<Value> = hosts
                .into_iter()
                .map(|h| {
                    json!({
                        "id": h.id,
                        "alias": h.alias,
                        "group_name": h.group_name,
                        "tags": h.tags,
                        "host": h.host,
                        "port": h.port,
                        "username": h.username,
                        "auth_method": h.auth_method,
                        "last_connected_at": h.last_connected_at,
                    })
                })
                .collect();
            json_ok_result(&json!({ "hosts": sanitized }))
        }
        Err(e) => tool_err_result(format!("Failed to list hosts: {e}")),
    }
}

fn handle_list_keys(ctx: &ToolExecContext<'_>) -> Result<Value, String> {
    match ctx.pool.keys().list() {
        Ok(keys) => {
            let sanitized: Vec<Value> = keys
                .into_iter()
                .map(|k| {
                    json!({
                        "id": k.id,
                        "name": k.name,
                        "key_type": k.key_type,
                        "fingerprint": k.fingerprint,
                        "has_passphrase": k.has_passphrase,
                        "is_default": k.is_default,
                    })
                })
                .collect();
            json_ok_result(&json!({ "keys": sanitized }))
        }
        Err(e) => tool_err_result(format!("Failed to list SSH keys: {e}")),
    }
}

async fn handle_upsert_host(
    args: &Value,
    ctx: &ToolExecContext<'_>,
) -> (Option<String>, String, Result<Value, String>) {
    let existing_id = args.get("id").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty());
    let alias = args.get("alias").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let host = args.get("host").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let port = args.get("port").and_then(Value::as_u64).unwrap_or(22) as u16;
    let username = args.get("username").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let group_name = args
        .get("group_name")
        .and_then(Value::as_str)
        .unwrap_or("Default")
        .trim()
        .to_string();
    let tags: Vec<String> = args
        .get("tags")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(Value::as_str).map(ToString::to_string).collect())
        .unwrap_or_default();
    let auth_method = args
        .get("auth_method")
        .and_then(Value::as_str)
        .unwrap_or("SSH_KEY")
        .to_string();
    let ssh_key_id = args.get("ssh_key_id").and_then(Value::as_str).map(ToString::to_string);

    let summary = if existing_id.is_some() {
        format!("Update host '{alias}' ({username}@{host}:{port})")
    } else {
        format!("Create host '{alias}' ({username}@{host}:{port})")
    };

    let decision = match ctx
        .approvals
        .check_or_request(
            RiskLevel::ApprovalRequired,
            "coreterm_upsert_host",
            // Never allow session trust to bypass saved host profile modifications.
            None,
            Some(&alias),
            ctx.client_id,
            ctx.client_name,
            extract_reason(args),
            summary.clone(),
            serde_json::to_string_pretty(args).unwrap_or_default(),
        )
        .await
    {
        Ok(d) => d,
        Err(e) => return (Some(alias), summary, tool_err_result(e)),
    };
    if decision == ApprovalDecision::Deny {
        return (Some(alias), summary, tool_err_result("Action denied by user in CoreTerm."));
    }

    let password_mode = if auth_method == "PASSWORD" {
        Some("PROMPT_EVERY_TIME".to_string())
    } else {
        Some("NONE".to_string())
    };

    let result = if let Some(id) = existing_id {
        let req = UpdateHostRequestDto {
            id: id.to_string(),
            alias: alias.clone(),
            host,
            port,
            username,
            group_name,
            tags,
            auth_method,
            ssh_key_id,
            private_key_path: None,
            password_mode,
            password: None,
            options: None,
            port_forwards: None,
        };
        ctx.pool.hosts().update(req)
    } else {
        let req = CreateHostRequestDto {
            alias: alias.clone(),
            host,
            port,
            username,
            group_name,
            tags,
            auth_method,
            ssh_key_id,
            private_key_path: None,
            password_mode,
            password: None,
            options: None,
            port_forwards: None,
        };
        ctx.pool.hosts().create(req)
    };

    match result {
        Ok(detail) => (
            Some(detail.alias.clone()),
            summary,
            json_ok_result(&json!({
                "id": detail.id,
                "alias": detail.alias,
                "host": detail.host,
                "port": detail.port,
                "username": detail.username,
                "group_name": detail.group_name,
                "auth_method": detail.auth_method,
            })),
        ),
        Err(e) => (Some(alias), summary, tool_err_result(format!("Failed to save host: {e}"))),
    }
}

async fn handle_delete_host(
    args: &Value,
    ctx: &ToolExecContext<'_>,
) -> (Option<String>, String, Result<Value, String>) {
    let host_ref = args.get("host").and_then(Value::as_str).unwrap_or("");
    let detail = match ctx.pool.resolve_host(host_ref) {
        Ok(d) => d,
        Err(e) => return (None, format!("Delete host '{host_ref}'"), tool_err_result(e.to_string())),
    };
    let summary = format!("Delete host '{}' ({}@{}:{})", detail.alias, detail.username, detail.host, detail.port);
    let decision = match ctx
        .approvals
        .check_or_request(
            RiskLevel::AlwaysPromptDestructive,
            "coreterm_delete_host",
            Some(&detail.id),
            Some(&detail.alias),
            ctx.client_id,
            ctx.client_name,
            extract_reason(args),
            summary.clone(),
            summary.clone(),
        )
        .await
    {
        Ok(d) => d,
        Err(e) => return (Some(detail.alias), summary, tool_err_result(e)),
    };
    if decision == ApprovalDecision::Deny {
        return (Some(detail.alias), summary, tool_err_result("Host deletion denied by user in CoreTerm."));
    }
    match ctx.pool.hosts().delete(&detail.id) {
        Ok(res) => (Some(detail.alias), summary, json_ok_result(&json!({ "deleted": res.deleted, "id": detail.id }))),
        Err(e) => (Some(detail.alias), summary, tool_err_result(format!("Failed to delete host: {e}"))),
    }
}

async fn handle_ssh_exec(
    args: &Value,
    ctx: &ToolExecContext<'_>,
) -> (Option<String>, String, Result<Value, String>) {
    let host_ref = args.get("host").and_then(Value::as_str).unwrap_or("");
    let command = args.get("command").and_then(Value::as_str).unwrap_or("").trim();
    let cwd = args.get("cwd").and_then(Value::as_str);
    let use_sudo = args.get("sudo").and_then(Value::as_bool).unwrap_or(false);
    let timeout_sec = args
        .get("timeout_sec")
        .and_then(Value::as_u64)
        .unwrap_or(DEFAULT_EXEC_TIMEOUT_SEC)
        .clamp(1, 300);

    if command.is_empty() {
        return (None, "SSH exec (empty)".to_string(), tool_err_result("Command cannot be empty."));
    }

    let detail = match ctx.pool.resolve_host(host_ref) {
        Ok(d) => d,
        Err(e) => return (None, command.to_string(), tool_err_result(e.to_string())),
    };

    let risk = classify_ssh_command(command, cwd, use_sudo);
    let summary = if use_sudo {
        format!("sudo {command}")
    } else {
        command.to_string()
    };
    let detail_text = match cwd {
        Some(dir) if !dir.trim().is_empty() => format!("cwd: {dir}\ncommand: {summary}"),
        _ => summary.clone(),
    };

    let decision = match ctx
        .approvals
        .check_or_request(
            risk,
            "coreterm_ssh_exec",
            Some(&detail.id),
            Some(&detail.alias),
            ctx.client_id,
            ctx.client_name,
            extract_reason(args),
            summary.clone(),
            detail_text,
        )
        .await
    {
        Ok(d) => d,
        Err(e) => return (Some(detail.alias), summary, tool_err_result(e)),
    };
    if decision == ApprovalDecision::Deny {
        return (Some(detail.alias), summary, tool_err_result("SSH command denied by user in CoreTerm."));
    }

    let client = match ctx.pool.get_client(&detail.id, false).await {
        Ok(c) => c,
        Err(e) => return (Some(detail.alias), summary, tool_err_result(format!("SSH connect failed: {e}"))),
    };

    let exec_res = match client
        .exec_command(command, cwd, use_sudo, timeout_sec, MAX_EXEC_OUTPUT_BYTES)
        .await
    {
        Ok(out) => Ok(out),
        Err(_) => {
            // Retry once with a fresh connection in case the cached russh session dropped.
            match ctx.pool.get_client(&detail.id, true).await {
                Ok(fresh) => {
                    fresh
                        .exec_command(command, cwd, use_sudo, timeout_sec, MAX_EXEC_OUTPUT_BYTES)
                        .await
                }
                Err(e) => Err(e),
            }
        }
    };

    match exec_res {
        Ok(mut out) => {
            let mut redacted_count = 0usize;
            if decision == ApprovalDecision::AllowRedacted {
                let (s_out, c1) = redact_sensitive_text(&out.stdout);
                let (s_err, c2) = redact_sensitive_text(&out.stderr);
                out.stdout = s_out;
                out.stderr = s_err;
                redacted_count = c1 + c2;
            }
            (
                Some(detail.alias),
                summary,
                json_ok_result(&json!({
                    "exit_code": out.exit_code,
                    "stdout": out.stdout,
                    "stderr": out.stderr,
                    "truncated": out.truncated,
                    "duration_ms": out.duration_ms,
                    "redacted_secrets": redacted_count,
                })),
            )
        }
        Err(e) => (Some(detail.alias), summary, tool_err_result(format!("SSH exec failed: {e}"))),
    }
}

async fn handle_sftp_list_dir(
    args: &Value,
    ctx: &ToolExecContext<'_>,
) -> (Option<String>, String, Result<Value, String>) {
    let host_ref = args.get("host").and_then(Value::as_str).unwrap_or("");
    let path = args.get("path").and_then(Value::as_str).unwrap_or("~");
    let use_sudo = args.get("sudo").and_then(Value::as_bool).unwrap_or(false);

    let detail = match ctx.pool.resolve_host(host_ref) {
        Ok(d) => d,
        Err(e) => return (None, format!("SFTP ls {path}"), tool_err_result(e.to_string())),
    };
    let summary = format!("SFTP list {path}");
    let risk = if use_sudo {
        RiskLevel::ApprovalRequired
    } else {
        RiskLevel::AutoReadOnly
    };
    let decision = match ctx
        .approvals
        .check_or_request(
            risk,
            "coreterm_sftp_list_dir",
            Some(&detail.id),
            Some(&detail.alias),
            ctx.client_id,
            ctx.client_name,
            extract_reason(args),
            summary.clone(),
            summary.clone(),
        )
        .await
    {
        Ok(d) => d,
        Err(e) => return (Some(detail.alias), summary, tool_err_result(e)),
    };
    if decision == ApprovalDecision::Deny {
        return (Some(detail.alias), summary, tool_err_result("SFTP list denied by user in CoreTerm."));
    }

    let client = match ctx.pool.get_client(&detail.id, false).await {
        Ok(c) => c,
        Err(e) => return (Some(detail.alias), summary, tool_err_result(format!("SFTP connect failed: {e}"))),
    };
    match client.list_dir(path, use_sudo).await {
        Ok((resolved_path, entries)) => (
            Some(detail.alias),
            summary,
            json_ok_result(&json!({ "path": resolved_path, "entries": entries })),
        ),
        Err(e) => (Some(detail.alias), summary, tool_err_result(format!("SFTP list failed: {e}"))),
    }
}

async fn handle_sftp_read_file(
    args: &Value,
    ctx: &ToolExecContext<'_>,
) -> (Option<String>, String, Result<Value, String>) {
    let host_ref = args.get("host").and_then(Value::as_str).unwrap_or("");
    let path = args.get("path").and_then(Value::as_str).unwrap_or("").trim();
    let use_sudo = args.get("sudo").and_then(Value::as_bool).unwrap_or(false);
    let start_line = args.get("start_line").and_then(Value::as_u64).map(|n| n.max(1) as usize);
    let end_line = args.get("end_line").and_then(Value::as_u64).map(|n| n.max(1) as usize);

    if path.is_empty() {
        return (None, "SFTP read (empty path)".to_string(), tool_err_result("Path cannot be empty."));
    }

    let detail = match ctx.pool.resolve_host(host_ref) {
        Ok(d) => d,
        Err(e) => return (None, format!("SFTP read {path}"), tool_err_result(e.to_string())),
    };
    let summary = format!("SFTP read {path}");
    let risk = if is_sensitive_path(path) {
        RiskLevel::SensitiveRead
    } else if use_sudo {
        RiskLevel::ApprovalRequired
    } else {
        RiskLevel::AutoReadOnly
    };

    let decision = match ctx
        .approvals
        .check_or_request(
            risk,
            "coreterm_sftp_read_file",
            Some(&detail.id),
            Some(&detail.alias),
            ctx.client_id,
            ctx.client_name,
            extract_reason(args),
            summary.clone(),
            format!("path: {path}\nsudo: {use_sudo}"),
        )
        .await
    {
        Ok(d) => d,
        Err(e) => return (Some(detail.alias), summary, tool_err_result(e)),
    };
    if decision == ApprovalDecision::Deny {
        return (Some(detail.alias), summary, tool_err_result("SFTP read denied by user in CoreTerm."));
    }

    let client = match ctx.pool.get_client(&detail.id, false).await {
        Ok(c) => c,
        Err(e) => return (Some(detail.alias), summary, tool_err_result(format!("SFTP connect failed: {e}"))),
    };

    match client.read_text_file(path, use_sudo).await {
        Ok(file) => {
            let mut content = slice_lines(&file.content, start_line, end_line);
            let mut redacted_count = 0usize;
            if decision == ApprovalDecision::AllowRedacted {
                let (redacted, count) = redact_sensitive_text(&content);
                content = redacted;
                redacted_count = count;
            }
            (
                Some(detail.alias),
                summary,
                json_ok_result(&json!({
                    "path": file.path,
                    "size": file.size,
                    "content": content,
                    "redacted_secrets": redacted_count,
                })),
            )
        }
        Err(e) => (Some(detail.alias), summary, tool_err_result(format!("SFTP read failed: {e}"))),
    }
}

async fn handle_sftp_write_file(
    args: &Value,
    ctx: &ToolExecContext<'_>,
) -> (Option<String>, String, Result<Value, String>) {
    let host_ref = args.get("host").and_then(Value::as_str).unwrap_or("");
    let path = args.get("path").and_then(Value::as_str).unwrap_or("").trim();
    let content = args.get("content").and_then(Value::as_str).unwrap_or("");
    let use_sudo = args.get("sudo").and_then(Value::as_bool).unwrap_or(false);

    if path.is_empty() {
        return (None, "SFTP write (empty path)".to_string(), tool_err_result("Path cannot be empty."));
    }

    let detail = match ctx.pool.resolve_host(host_ref) {
        Ok(d) => d,
        Err(e) => return (None, format!("SFTP write {path}"), tool_err_result(e.to_string())),
    };
    let summary = format!("SFTP write {path} ({} bytes)", content.len());
    let total_chars = content.chars().count();
    let preview = if total_chars > 1200 {
        let head: String = content.chars().take(1200).collect();
        format!(
            "{head}\n\n... [TRUNCATED: showing 1200 of {total_chars} chars — full file not shown]"
        )
    } else {
        content.to_string()
    };
    let decision = match ctx
        .approvals
        .check_or_request(
            RiskLevel::ApprovalRequired,
            "coreterm_sftp_write_file",
            Some(&detail.id),
            Some(&detail.alias),
            ctx.client_id,
            ctx.client_name,
            extract_reason(args),
            summary.clone(),
            format!("path: {path}\nsudo: {use_sudo}\n---\n{preview}"),
        )
        .await
    {
        Ok(d) => d,
        Err(e) => return (Some(detail.alias), summary, tool_err_result(e)),
    };
    if decision == ApprovalDecision::Deny {
        return (Some(detail.alias), summary, tool_err_result("SFTP write denied by user in CoreTerm."));
    }

    let client = match ctx.pool.get_client(&detail.id, false).await {
        Ok(c) => c,
        Err(e) => return (Some(detail.alias), summary, tool_err_result(format!("SFTP connect failed: {e}"))),
    };

    match client.write_text_file(path, content, use_sudo).await {
        Ok(res) => (
            Some(detail.alias),
            summary,
            json_ok_result(&json!({ "path": res.path, "size": res.size })),
        ),
        Err(e) => (Some(detail.alias), summary, tool_err_result(format!("SFTP write failed: {e}"))),
    }
}

async fn handle_sftp_delete(
    args: &Value,
    ctx: &ToolExecContext<'_>,
) -> (Option<String>, String, Result<Value, String>) {
    let host_ref = args.get("host").and_then(Value::as_str).unwrap_or("");
    let path = args.get("path").and_then(Value::as_str).unwrap_or("").trim();
    let use_sudo = args.get("sudo").and_then(Value::as_bool).unwrap_or(false);

    if path.is_empty() {
        return (None, "SFTP delete (empty path)".to_string(), tool_err_result("Path cannot be empty."));
    }

    let detail = match ctx.pool.resolve_host(host_ref) {
        Ok(d) => d,
        Err(e) => return (None, format!("SFTP delete {path}"), tool_err_result(e.to_string())),
    };
    let summary = format!("SFTP delete {path}");
    let decision = match ctx
        .approvals
        .check_or_request(
            RiskLevel::AlwaysPromptDestructive,
            "coreterm_sftp_delete",
            Some(&detail.id),
            Some(&detail.alias),
            ctx.client_id,
            ctx.client_name,
            extract_reason(args),
            summary.clone(),
            format!("path: {path}\nsudo: {use_sudo}"),
        )
        .await
    {
        Ok(d) => d,
        Err(e) => return (Some(detail.alias), summary, tool_err_result(e)),
    };
    if decision == ApprovalDecision::Deny {
        return (Some(detail.alias), summary, tool_err_result("SFTP delete denied by user in CoreTerm."));
    }

    let client = match ctx.pool.get_client(&detail.id, false).await {
        Ok(c) => c,
        Err(e) => return (Some(detail.alias), summary, tool_err_result(format!("SFTP connect failed: {e}"))),
    };

    match client.delete_entries(&[path.to_string()], use_sudo).await {
        Ok(()) => (
            Some(detail.alias),
            summary,
            json_ok_result(&json!({ "deleted": true, "path": path })),
        ),
        Err(e) => (Some(detail.alias), summary, tool_err_result(format!("SFTP delete failed: {e}"))),
    }
}

fn handle_list_tunnels(args: &Value, ctx: &ToolExecContext<'_>) -> Result<Value, String> {
    let ephemeral = ctx.tunnels.list_tunnels();
    let mut saved_rules = Vec::new();
    if let Some(host_ref) = args.get("host").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()) {
        match ctx.pool.resolve_host(host_ref) {
            Ok(detail) => {
                for r in detail.port_forwards {
                    saved_rules.push(json!({
                        "host_id": detail.id,
                        "host_alias": detail.alias,
                        "rule": r,
                    }));
                }
            }
            Err(e) => return tool_err_result(e.to_string()),
        }
    } else if let Ok(all_hosts) = ctx.pool.hosts().list(None, None, None) {
        for h in all_hosts {
            if let Ok(rules) = ctx.pool.hosts().list_port_forwards(&h.id) {
                for r in rules {
                    saved_rules.push(json!({
                        "host_id": h.id,
                        "host_alias": h.alias,
                        "rule": r,
                    }));
                }
            }
        }
    }

    json_ok_result(&json!({
        "ephemeral_tunnels": ephemeral,
        "saved_host_rules": saved_rules,
    }))
}

async fn handle_open_tunnel(
    args: &Value,
    ctx: &ToolExecContext<'_>,
) -> (Option<String>, String, Result<Value, String>) {
    let host_ref = args.get("host").and_then(Value::as_str).unwrap_or("");
    let bind_address = args
        .get("bind_address")
        .and_then(Value::as_str)
        .unwrap_or("127.0.0.1");
    let bind_port = args.get("bind_port").and_then(Value::as_u64).unwrap_or(0) as u16;
    let target_host = args
        .get("target_host")
        .and_then(Value::as_str)
        .unwrap_or("127.0.0.1");
    let target_port = args.get("target_port").and_then(Value::as_u64).unwrap_or(0) as u16;
    let label = args.get("label").and_then(Value::as_str).unwrap_or("").trim().to_string();
    let persist_rule = args
        .get("persist_rule")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    let detail = match ctx.pool.resolve_host(host_ref) {
        Ok(d) => d,
        Err(e) => {
            return (
                None,
                format!("Open tunnel :{bind_port} -> {target_host}:{target_port}"),
                tool_err_result(e.to_string()),
            )
        }
    };

    let summary = format!(
        "Forward {bind_address}:{bind_port} -> {target_host}:{target_port}{}",
        if persist_rule { " (persist rule)" } else { " (ephemeral)" }
    );
    let decision = match ctx
        .approvals
        .check_or_request(
            RiskLevel::ApprovalRequired,
            "coreterm_open_tunnel",
            // Persisting a port-forward rule on the host profile must always prompt.
            if persist_rule { None } else { Some(detail.id.as_str()) },
            Some(&detail.alias),
            ctx.client_id,
            ctx.client_name,
            extract_reason(args),
            summary.clone(),
            format!(
                "host: {} ({}@{}:{})\nlocal: {}:{}\nremote: {}:{}\npersist_rule: {}",
                detail.alias,
                detail.username,
                detail.host,
                detail.port,
                bind_address,
                bind_port,
                target_host,
                target_port,
                persist_rule
            ),
        )
        .await
    {
        Ok(d) => d,
        Err(e) => return (Some(detail.alias), summary, tool_err_result(e)),
    };
    if decision == ApprovalDecision::Deny {
        return (
            Some(detail.alias),
            summary,
            tool_err_result("Port forwarding denied by user in CoreTerm."),
        );
    }

    let client = match ctx.pool.get_client(&detail.id, false).await {
        Ok(c) => c,
        Err(e) => {
            return (
                Some(detail.alias),
                summary,
                tool_err_result(format!("SSH connect failed: {e}")),
            )
        }
    };

    let tunnel = match ctx
        .tunnels
        .open_local_tunnel(
            client,
            &detail.id,
            &detail.alias,
            bind_address,
            bind_port,
            target_host,
            target_port,
        )
        .await
    {
        Ok(t) => t,
        Err(e) => return (Some(detail.alias), summary, tool_err_result(e)),
    };

    let mut persisted_rule_id: Option<String> = None;
    if persist_rule {
        let req = UpsertPortForwardRequestDto {
            id: None,
            host_id: detail.id.clone(),
            label: if label.is_empty() {
                format!("MCP {bind_port}->{target_port}")
            } else {
                label
            },
            forward_type: "LOCAL".to_string(),
            bind_address: tunnel.bind_address.clone(),
            bind_port: tunnel.bind_port,
            target_host: Some(tunnel.target_host.clone()),
            target_port: Some(tunnel.target_port),
            is_enabled: true,
        };
        if let Ok(saved) = ctx.pool.hosts().upsert_port_forward(req) {
            persisted_rule_id = Some(saved.id);
        }
    }

    (
        Some(detail.alias),
        summary,
        json_ok_result(&json!({
            "tunnel": tunnel,
            "persisted_rule_id": persisted_rule_id,
            "local_url_hint": format!("http://{}:{}", tunnel.bind_address, tunnel.bind_port),
        })),
    )
}

async fn handle_close_tunnel(
    args: &Value,
    ctx: &ToolExecContext<'_>,
) -> (Option<String>, String, Result<Value, String>) {
    let tunnel_id = args.get("tunnel_id").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty());
    let bind_port = args.get("bind_port").and_then(Value::as_u64).map(|p| p as u16);
    let rule_id = args.get("rule_id").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty());

    if tunnel_id.is_none() && bind_port.is_none() && rule_id.is_none() {
        return (
            None,
            "Close tunnel".to_string(),
            tool_err_result("Provide tunnel_id, bind_port, or rule_id."),
        );
    }

    let summary = if let Some(tid) = tunnel_id {
        format!("Close ephemeral tunnel {tid}")
    } else if let Some(p) = bind_port {
        format!("Close ephemeral tunnel on port {p}")
    } else {
        format!("Delete saved port-forward rule {}", rule_id.unwrap_or(""))
    };

    let decision = match ctx
        .approvals
        .check_or_request(
            RiskLevel::ApprovalRequired,
            "coreterm_close_tunnel",
            None,
            None,
            ctx.client_id,
            ctx.client_name,
            extract_reason(args),
            summary.clone(),
            summary.clone(),
        )
        .await
    {
        Ok(d) => d,
        Err(e) => return (None, summary, tool_err_result(e)),
    };
    if decision == ApprovalDecision::Deny {
        return (None, summary, tool_err_result("Action denied by user in CoreTerm."));
    }

    if let Some(tid) = tunnel_id {
        let closed = ctx.tunnels.close_tunnel(tid);
        return (None, summary, json_ok_result(&json!({ "closed": closed, "tunnel_id": tid })));
    }
    if let Some(p) = bind_port {
        let closed_id = ctx.tunnels.close_by_port(p);
        return (
            None,
            summary,
            json_ok_result(&json!({ "closed": closed_id.is_some(), "tunnel_id": closed_id, "bind_port": p })),
        );
    }
    if let Some(rid) = rule_id {
        return match ctx.pool.hosts().delete_port_forward(rid) {
            Ok(res) => (None, summary, json_ok_result(&json!({ "deleted": res.deleted, "rule_id": rid }))),
            Err(e) => (None, summary, tool_err_result(format!("Failed to delete rule: {e}"))),
        };
    }

    (None, summary, tool_err_result("Nothing closed."))
}

fn slice_lines(content: &str, start_line: Option<usize>, end_line: Option<usize>) -> String {
    if start_line.is_none() && end_line.is_none() {
        return content.to_string();
    }
    let start = start_line.unwrap_or(1).saturating_sub(1);
    let end = end_line.unwrap_or(usize::MAX);
    content
        .lines()
        .enumerate()
        .filter(|(idx, _)| *idx >= start && *idx < end)
        .map(|(_, line)| line)
        .collect::<Vec<_>>()
        .join("\n")
}
