use std::time::{Duration, Instant};

use serde_json::{json, Value};

use crate::core::defaults::{DEFAULT_HOST_GROUP, DEFAULT_SSH_PORT};
use crate::ipc::dto::{CreateHostRequestDto, UpdateHostRequestDto};
use crate::mcp::approval::ApprovalDecision;
use crate::mcp::policy::{classify_tab_input, RiskLevel};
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

const DEFAULT_TAB_WAIT_MS: u64 = 4_000;
const MAX_TAB_WAIT_MS: u64 = 30_000;
const TAB_POLL_INTERVAL_MS: u64 = 150;
const TAB_SETTLE_IDLE_MS: u64 = 450;

fn encode_control_key(key: &str) -> Result<&'static [u8], String> {
    match key.trim().to_ascii_lowercase().as_str() {
        "ctrl+c" => Ok(b"\x03"),
        "ctrl+d" => Ok(b"\x04"),
        "ctrl+z" => Ok(b"\x1a"),
        "ctrl+l" => Ok(b"\x0c"),
        "esc" | "escape" => Ok(b"\x1b"),
        "enter" | "return" => Ok(b"\r"),
        "tab" => Ok(b"\t"),
        "up" => Ok(b"\x1b[A"),
        "down" => Ok(b"\x1b[B"),
        "right" => Ok(b"\x1b[C"),
        "left" => Ok(b"\x1b[D"),
        other => Err(format!(
            "Unsupported key '{other}'. Supported keys: ctrl+c, ctrl+d, ctrl+z, ctrl+l, esc, enter, tab, up, down, left, right."
        )),
    }
}

fn extract_lines(payload: &Value) -> Vec<String> {
    payload
        .get("lines")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(ToString::to_string)
                .collect()
        })
        .unwrap_or_default()
}

fn extract_new_lines(
    before: &[String],
    before_total: u64,
    after: &[String],
    after_total: u64,
) -> Vec<String> {
    if after.is_empty() {
        return Vec::new();
    }
    if before.is_empty() {
        return after.to_vec();
    }
    if after_total > before_total {
        let added = (after_total - before_total) as usize;
        let start = after.len().saturating_sub(added.saturating_add(1));
        if start < after.len()
            && before.last().map(String::as_str) == Some(after[start].as_str())
        {
            return after[start + 1..].to_vec();
        }
        return after[start..].to_vec();
    }
    let max_overlap = before.len().min(after.len());
    for overlap in (1..=max_overlap).rev() {
        if before[before.len() - overlap..] == after[..overlap] {
            return after[overlap..].to_vec();
        }
    }
    let common = before
        .iter()
        .zip(after.iter())
        .take_while(|(a, b)| a == b)
        .count();
    after[common..].to_vec()
}

fn ensure_tab_online(title: &str, state: &str) -> Result<(), String> {
    if state == "ONLINE" {
        Ok(())
    } else {
        Err(format!(
            "Tab '{title}' is currently '{state}' (not ONLINE). Ask the user to reconnect it first."
        ))
    }
}

pub(super) async fn handle_send_tab_input(
    args: &Value,
    ctx: &ToolExecContext<'_>,
) -> ToolCallOutcome {
    let tab_id = args
        .get("tab_id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    let input = args
        .get("input")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    let key = args
        .get("key")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    let submit = args.get("submit").and_then(Value::as_bool).unwrap_or(true);
    let wait_ms = args
        .get("wait_ms")
        .and_then(Value::as_u64)
        .unwrap_or(DEFAULT_TAB_WAIT_MS)
        .min(MAX_TAB_WAIT_MS);
    let tail_lines = args
        .get("tail_lines")
        .and_then(Value::as_u64)
        .map(|n| (n as usize).clamp(1, 500))
        .unwrap_or(80);

    if input.is_none() && key.is_none() {
        return (
            None,
            "Send tab input (empty)".to_string(),
            tool_err_result("Provide at least one of 'input' or 'key'."),
        );
    }

    let key_bytes = match key.as_deref() {
        Some(k) => match encode_control_key(k) {
            Ok(b) => Some(b),
            Err(e) => return (None, format!("Send key {k}"), tool_err_result(e)),
        },
        None => None,
    };

    let mut payload_bytes = Vec::new();
    if let Some(ref text) = input {
        let normalized = text.replace("\r\n", "\r").replace('\n', "\r");
        payload_bytes.extend_from_slice(normalized.as_bytes());
        if submit && !normalized.ends_with('\r') {
            payload_bytes.push(b'\r');
        }
    }
    if let Some(kb) = key_bytes {
        payload_bytes.extend_from_slice(kb);
    }

    let before_payload = match ctx
        .tabs
        .read_tab_output(tab_id, Some(tail_lines), None)
        .await
    {
        Ok(val) => {
            if let Some(err_msg) = val.get("error").and_then(Value::as_str) {
                return (
                    None,
                    "Send tab input".to_string(),
                    tool_err_result(err_msg),
                );
            }
            val
        }
        Err(e) => return (None, "Send tab input".to_string(), tool_err_result(e)),
    };

    let resolved_tab_id = before_payload
        .get("tab_id")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let title = before_payload
        .get("title")
        .and_then(Value::as_str)
        .unwrap_or("Terminal")
        .to_string();
    let host_subtitle = before_payload
        .get("host_subtitle")
        .and_then(Value::as_str)
        .unwrap_or("");
    let state = before_payload
        .get("state")
        .and_then(Value::as_str)
        .unwrap_or("unknown");

    if let Err(err_msg) = ensure_tab_online(&title, state) {
        return (
            Some(title.clone()),
            format!("Send input to tab '{title}'"),
            tool_err_result(err_msg),
        );
    }

    let is_paste_only = input.is_some() && !submit && key.is_none();
    let action_desc = match (&input, &key) {
        (Some(cmd), Some(k)) => format!("{cmd} (+ key {k})"),
        (Some(cmd), None) if submit => cmd.clone(),
        (Some(cmd), None) => format!("[prefill, no Enter] {cmd}"),
        (None, Some(k)) => format!("[key: {k}]"),
        (None, None) => String::new(),
    };
    let summary = if is_paste_only {
        format!("Prefill in tab '{title}': {action_desc}")
    } else {
        format!("Send to tab '{title}': {action_desc}")
    };
    let tab_label = if !host_subtitle.is_empty() && host_subtitle != title {
        format!("{title} ({host_subtitle})")
    } else {
        title.clone()
    };

    let risk = classify_tab_input(input.as_deref(), key.as_deref());
    let trust_key = format!("tab:{resolved_tab_id}");
    let decision = match ctx
        .approvals
        .check_or_request(
            risk,
            "coreterm_send_tab_input",
            Some(&trust_key),
            Some(&tab_label),
            ctx.client_id,
            ctx.client_name,
            extract_reason(args),
            summary.clone(),
            action_desc,
        )
        .await
    {
        Ok(d) => d,
        Err(e) => return (Some(title), summary, tool_err_result(e)),
    };
    if decision == ApprovalDecision::Deny {
        return (
            Some(title),
            summary,
            tool_err_result("Tab input denied by user in CoreTerm."),
        );
    }

    let Some(pty) = ctx.pty else {
        return (
            Some(title),
            summary,
            tool_err_result("PTY session manager is unavailable."),
        );
    };

    if let Err(e) = pty.write_stdin(&resolved_tab_id, &payload_bytes) {
        return (
            Some(title),
            summary,
            tool_err_result(format!("Failed to write to tab PTY: {e}")),
        );
    }

    if is_paste_only {
        let _ = ctx.tabs.focus_tab(resolved_tab_id.clone()).await;
        return (
            Some(title.clone()),
            summary,
            json_ok_result(&json!({
                "tab_id": resolved_tab_id,
                "title": title,
                "written_bytes": payload_bytes.len(),
                "submitted": false,
                "focused": true,
                "settled": true,
            })),
        );
    }

    let before_total = before_payload
        .get("total_lines")
        .and_then(Value::as_u64)
        .unwrap_or(0);
    let before_lines = extract_lines(&before_payload);

    let mut latest_total = before_total;
    let mut latest_lines = before_lines.clone();
    let mut saw_change = false;
    let mut settled = wait_ms == 0;

    if wait_ms > 0 {
        let started = Instant::now();
        let deadline = Duration::from_millis(wait_ms);
        let settle_idle = Duration::from_millis(TAB_SETTLE_IDLE_MS);
        let poll_step = Duration::from_millis(TAB_POLL_INTERVAL_MS);
        let mut last_change = started;

        loop {
            let elapsed = started.elapsed();
            if elapsed >= deadline {
                break;
            }
            let remaining = deadline.saturating_sub(elapsed);
            tokio::time::sleep(poll_step.min(remaining)).await;

            if let Ok(snap) = ctx
                .tabs
                .read_tab_output(Some(resolved_tab_id.clone()), Some(tail_lines), None)
                .await
            {
                if snap.get("error").is_some() {
                    break;
                }
                let snap_total = snap.get("total_lines").and_then(Value::as_u64).unwrap_or(0);
                let snap_lines = extract_lines(&snap);
                if snap_total != latest_total || snap_lines != latest_lines {
                    latest_total = snap_total;
                    latest_lines = snap_lines;
                    saw_change = true;
                    last_change = Instant::now();
                } else if saw_change && last_change.elapsed() >= settle_idle {
                    settled = true;
                    break;
                }
            }
        }
    }

    let allow_raw = risk == RiskLevel::SensitiveRead && decision == ApprovalDecision::AllowOnce;
    let mut new_lines = extract_new_lines(&before_lines, before_total, &latest_lines, latest_total);
    let mut redacted_count = 0usize;
    if !allow_raw {
        for line in &mut new_lines {
            let (r, c) = redact_sensitive_text(line);
            redacted_count += c;
            *line = r;
        }
        for line in &mut latest_lines {
            let (r, c) = redact_sensitive_text(line);
            redacted_count += c;
            *line = r;
        }
    }

    (
        Some(title.clone()),
        summary,
        json_ok_result(&json!({
            "tab_id": resolved_tab_id,
            "title": title,
            "written_bytes": payload_bytes.len(),
            "submitted": submit || key.is_some(),
            "focused": false,
            "settled": settled,
            "new_lines": new_lines,
            "lines": latest_lines,
            "total_lines": latest_total,
            "redacted_secrets": redacted_count,
        })),
    )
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_supported_control_keys_and_rejects_unknown() {
        assert_eq!(encode_control_key("ctrl+c").unwrap(), b"\x03");
        assert_eq!(encode_control_key("CTRL+D").unwrap(), b"\x04");
        assert_eq!(encode_control_key("esc").unwrap(), b"\x1b");
        assert_eq!(encode_control_key("enter").unwrap(), b"\r");
        assert_eq!(encode_control_key("up").unwrap(), b"\x1b[A");
        assert!(encode_control_key("alt+f4").is_err());
    }

    #[test]
    fn extracts_new_lines_across_growth_overlap_and_clear() {
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();

        // Prompt line edited with echoed command + new output lines.
        assert_eq!(
            extract_new_lines(&s(&["$"]), 1, &s(&["$ echo hi", "hi", "$"]), 3),
            s(&["$ echo hi", "hi", "$"])
        );
        // Appended lines with unchanged preceding line.
        assert_eq!(
            extract_new_lines(&s(&["prev", "$"]), 2, &s(&["prev", "$", "ok"]), 3),
            s(&["ok"])
        );
        // Full scrollback window shifted with unchanged total_lines.
        assert_eq!(
            extract_new_lines(&s(&["a", "b", "c"]), 1000, &s(&["c", "d", "e"]), 1000),
            s(&["d", "e"])
        );
        // Screen cleared -> fewer lines.
        assert_eq!(
            extract_new_lines(&s(&["old1", "old2"]), 50, &s(&["$"]), 1),
            s(&["$"])
        );
        // Unchanged screen.
        assert!(extract_new_lines(&s(&["$"]), 1, &s(&["$"]), 1).is_empty());
    }

    #[test]
    fn allows_tab_input_only_when_online() {
        assert!(ensure_tab_online("PowerShell", "ONLINE").is_ok());

        for state in [
            "CONNECTING",
            "HANDSHAKING",
            "DISCONNECTED",
            "ERROR",
            "AUTH_FAILED",
            "PORT_CONFLICT",
            "connected",
            "unknown",
        ] {
            let err = ensure_tab_online("PowerShell", state).unwrap_err();
            assert!(
                err.contains("PowerShell"),
                "missing title for state {state}: {err}"
            );
            assert!(err.contains(state), "missing state {state}: {err}");
        }
    }
}
