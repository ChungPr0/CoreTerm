use serde_json::{json, Value};

use crate::core::defaults::{DEFAULT_HOST_GROUP, DEFAULT_SSH_PORT};
use crate::ipc::dto::{CreateHostRequestDto, UpdateHostRequestDto};
use crate::mcp::approval::ApprovalDecision;
use crate::mcp::policy::RiskLevel;
use crate::mcp::redactor::redact_sensitive_text;

use super::{
    approve_host_action, extract_reason, json_ok_result, tool_err_result, ToolCallOutcome,
    ToolExecContext,
};

pub(super) fn handle_status(ctx: &ToolExecContext<'_>) -> Result<Value, String> {
    let host_count = ctx
        .pool
        .hosts()
        .list(None, None, None)
        .map(|h| h.len())
        .unwrap_or(0);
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

pub(super) async fn handle_list_tabs(ctx: &ToolExecContext<'_>) -> ToolCallOutcome {
    let summary = "List open CoreTerm tabs".to_string();
    match ctx.tabs.list_tabs().await {
        Ok(payload) => (None, summary, json_ok_result(&payload)),
        Err(e) => (None, summary, tool_err_result(e)),
    }
}

pub(super) async fn handle_read_tab_output(
    args: &Value,
    ctx: &ToolExecContext<'_>,
) -> ToolCallOutcome {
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
            let title = payload
                .get("title")
                .and_then(Value::as_str)
                .map(ToString::to_string);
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

pub(super) fn handle_list_hosts(args: &Value, ctx: &ToolExecContext<'_>) -> Result<Value, String> {
    let group = args
        .get("group")
        .and_then(Value::as_str)
        .map(ToString::to_string);
    let search = args
        .get("search")
        .and_then(Value::as_str)
        .map(ToString::to_string);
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

pub(super) fn handle_list_keys(ctx: &ToolExecContext<'_>) -> Result<Value, String> {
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

pub(super) async fn handle_upsert_host(
    args: &Value,
    ctx: &ToolExecContext<'_>,
) -> ToolCallOutcome {
    let existing_id = args
        .get("id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let alias = args
        .get("alias")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let host = args
        .get("host")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let port = args
        .get("port")
        .and_then(Value::as_u64)
        .map(|p| p as u16)
        .unwrap_or(DEFAULT_SSH_PORT);
    let username = args
        .get("username")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let group_name = args
        .get("group_name")
        .and_then(Value::as_str)
        .unwrap_or(DEFAULT_HOST_GROUP)
        .trim()
        .to_string();
    let tags: Vec<String> = args
        .get("tags")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(ToString::to_string)
                .collect()
        })
        .unwrap_or_default();
    let auth_method = args
        .get("auth_method")
        .and_then(Value::as_str)
        .unwrap_or("SSH_KEY")
        .to_string();
    let ssh_key_id = args
        .get("ssh_key_id")
        .and_then(Value::as_str)
        .map(ToString::to_string);

    let summary = if existing_id.is_some() {
        format!("Update host '{alias}' ({username}@{host}:{port})")
    } else {
        format!("Create host '{alias}' ({username}@{host}:{port})")
    };

    // Never allow session trust to bypass saved host profile modifications.
    let decision = match ctx
        .approvals
        .check_or_request(
            RiskLevel::ApprovalRequired,
            "coreterm_upsert_host",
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
        return (
            Some(alias),
            summary,
            tool_err_result("Action denied by user in CoreTerm."),
        );
    }

    let password_mode = if auth_method == "PASSWORD" {
        Some("PROMPT_EVERY_TIME".to_string())
    } else {
        Some("NONE".to_string())
    };

    let result = if let Some(id) = existing_id {
        ctx.pool.hosts().update(UpdateHostRequestDto {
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
        })
    } else {
        ctx.pool.hosts().create(CreateHostRequestDto {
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
        })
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
        Err(e) => (
            Some(alias),
            summary,
            tool_err_result(format!("Failed to save host: {e}")),
        ),
    }
}

pub(super) async fn handle_delete_host(
    args: &Value,
    ctx: &ToolExecContext<'_>,
) -> ToolCallOutcome {
    let host_ref = args.get("host").and_then(Value::as_str).unwrap_or("");
    let (detail, summary, _) = match approve_host_action(
        ctx,
        args,
        host_ref,
        "coreterm_delete_host",
        true,
        "Host deletion denied by user in CoreTerm.",
        || format!("Delete host '{host_ref}'"),
        |d| {
            let s = format!("Delete host '{}' ({}@{}:{})", d.alias, d.username, d.host, d.port);
            (RiskLevel::AlwaysPromptDestructive, s.clone(), s)
        },
    )
    .await
    {
        Ok(v) => v,
        Err(outcome) => return outcome,
    };

    match ctx.pool.hosts().delete(&detail.id) {
        Ok(res) => (
            Some(detail.alias),
            summary,
            json_ok_result(&json!({ "deleted": res.deleted, "id": detail.id })),
        ),
        Err(e) => (
            Some(detail.alias),
            summary,
            tool_err_result(format!("Failed to delete host: {e}")),
        ),
    }
}
