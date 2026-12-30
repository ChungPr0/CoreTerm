mod remote;
mod schema;
mod tunnels;
mod workspace;

use std::future::Future;
use std::sync::Arc;

use serde_json::Value;

use crate::core::error::{CoreError, CoreResult};
use crate::core::now_ms;
use crate::ipc::dto::HostFullConfigDto;
use crate::pty::PtySessionManager;
use crate::sftp::session::RemoteSftpClient;

use super::activity::McpActivityEntryDto;
use super::approval::{ApprovalDecision, McpApprovalCoordinator};
use super::policy::RiskLevel;
use super::protocol::tool_text_result;
use super::session_pool::McpSessionPool;
use super::tab_bridge::McpTabBridge;
use super::tunnels::McpTunnelManager;

pub use schema::all_tool_definitions;

pub(super) type ToolCallOutcome = (Option<String>, String, Result<Value, String>);

pub struct ToolExecContext<'a> {
    pub pool: &'a McpSessionPool,
    pub approvals: &'a McpApprovalCoordinator,
    pub tabs: &'a McpTabBridge,
    pub tunnels: &'a McpTunnelManager,
    pub pty: Option<&'a PtySessionManager>,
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
    format!(
        "{}\n… [truncated {} bytes]",
        &input[..end],
        input.len() - end
    )
}

pub(super) fn extract_reason(args: &Value) -> Option<String> {
    args.get("reason")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| cap_utf8(s, 512))
}

pub(super) fn json_ok_result(payload: &Value) -> Result<Value, String> {
    let text = serde_json::to_string_pretty(payload).unwrap_or_else(|_| payload.to_string());
    Ok(tool_text_result(text, false))
}

pub(super) fn tool_err_result(msg: impl Into<String>) -> Result<Value, String> {
    Ok(tool_text_result(msg, true))
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn approve_host_action<F>(
    ctx: &ToolExecContext<'_>,
    args: &Value,
    host_ref: &str,
    tool_name: &str,
    allow_session_trust: bool,
    deny_message: &str,
    fallback_summary: impl FnOnce() -> String,
    build_prompt: F,
) -> Result<(HostFullConfigDto, String, ApprovalDecision), ToolCallOutcome>
where
    F: FnOnce(&HostFullConfigDto) -> (RiskLevel, String, String),
{
    let detail = ctx
        .pool
        .resolve_host(host_ref)
        .map_err(|e| (None, fallback_summary(), tool_err_result(e.to_string())))?;
    let (risk, summary, detail_text) = build_prompt(&detail);
    let trust_host_id = allow_session_trust.then_some(detail.id.as_str());
    let decision = ctx
        .approvals
        .check_or_request(
            risk,
            tool_name,
            trust_host_id,
            Some(&detail.alias),
            ctx.client_id,
            ctx.client_name,
            extract_reason(args),
            summary.clone(),
            detail_text,
        )
        .await
        .map_err(|e| (Some(detail.alias.clone()), summary.clone(), tool_err_result(e)))?;
    if decision == ApprovalDecision::Deny {
        return Err((
            Some(detail.alias),
            summary,
            tool_err_result(deny_message),
        ));
    }
    Ok((detail, summary, decision))
}

fn is_recoverable_session_error(err: &CoreError) -> bool {
    match err {
        CoreError::Sftp(msg) => {
            let lower = msg.to_ascii_lowercase();
            ![
                "no such file",
                "permission denied",
                "access is denied",
                "already exists",
                "cancelled",
                "canceled",
                "timed out",
                "exceeds",
                "expected directory",
            ]
            .iter()
            .any(|needle| lower.contains(needle))
        }
        CoreError::Io(_) => true,
        _ => false,
    }
}

pub(super) async fn with_pooled_client_retry<T, F, Fut>(
    pool: &McpSessionPool,
    host_id: &str,
    connect_label: &str,
    op_label: &str,
    op: F,
) -> Result<T, String>
where
    F: Fn(Arc<RemoteSftpClient>) -> Fut,
    Fut: Future<Output = CoreResult<T>>,
{
    let client = pool
        .get_client(host_id, false)
        .await
        .map_err(|e| format!("{connect_label} connect failed: {e}"))?;
    match op(client).await {
        Ok(val) => Ok(val),
        Err(err) if is_recoverable_session_error(&err) => {
            // Reconnect once if the cached russh session dropped since last tool call.
            let fresh = pool
                .get_client(host_id, true)
                .await
                .map_err(|e| format!("{op_label} failed: {e}"))?;
            op(fresh)
                .await
                .map_err(|e| format!("{op_label} failed: {e}"))
        }
        Err(err) => Err(format!("{op_label} failed: {err}")),
    }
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
        "coreterm_status" => (
            None,
            "Check MCP status".to_string(),
            workspace::handle_status(ctx),
        ),
        "coreterm_list_tabs" => workspace::handle_list_tabs(ctx).await,
        "coreterm_read_tab_output" => workspace::handle_read_tab_output(args, ctx).await,
        "coreterm_send_tab_input" => workspace::handle_send_tab_input(args, ctx).await,
        "coreterm_list_hosts" => (
            None,
            "List saved hosts".to_string(),
            workspace::handle_list_hosts(args, ctx),
        ),
        "coreterm_list_ssh_keys" => (
            None,
            "List SSH key metadata".to_string(),
            workspace::handle_list_keys(ctx),
        ),
        "coreterm_upsert_host" => workspace::handle_upsert_host(args, ctx).await,
        "coreterm_delete_host" => workspace::handle_delete_host(args, ctx).await,
        "coreterm_ssh_exec" => remote::handle_ssh_exec(args, ctx).await,
        "coreterm_sftp_list_dir" => remote::handle_sftp_list_dir(args, ctx).await,
        "coreterm_sftp_read_file" => remote::handle_sftp_read_file(args, ctx).await,
        "coreterm_sftp_write_file" => remote::handle_sftp_write_file(args, ctx).await,
        "coreterm_sftp_delete" => remote::handle_sftp_delete(args, ctx).await,
        "coreterm_list_tunnels" => (
            None,
            "List port forwards & tunnels".to_string(),
            tunnels::handle_list_tunnels(args, ctx),
        ),
        "coreterm_open_tunnel" => tunnels::handle_open_tunnel(args, ctx).await,
        "coreterm_close_tunnel" => tunnels::handle_close_tunnel(args, ctx).await,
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
        timestamp_ms: now_ms(),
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn retries_only_transient_session_drops_not_logical_sftp_errors() {
        assert!(is_recoverable_session_error(&CoreError::Sftp(
            "SSH session handle is disconnected".into()
        )));
        assert!(is_recoverable_session_error(&CoreError::Io(
            std::io::Error::from(std::io::ErrorKind::ConnectionReset)
        )));
        assert!(!is_recoverable_session_error(&CoreError::Sftp(
            "Failed to read remote file: No such file".into()
        )));
        assert!(!is_recoverable_session_error(&CoreError::Sftp(
            "Failed to write remote file: Permission denied".into()
        )));
        assert!(!is_recoverable_session_error(&CoreError::Sftp(
            "Connection cancelled".into()
        )));
        assert!(!is_recoverable_session_error(&CoreError::Validation(
            "Invalid path".into()
        )));
    }
}
