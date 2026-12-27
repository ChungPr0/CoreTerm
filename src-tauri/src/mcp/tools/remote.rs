use serde_json::{json, Value};

use crate::mcp::approval::ApprovalDecision;
use crate::mcp::policy::{classify_ssh_command, is_sensitive_path, RiskLevel};
use crate::mcp::redactor::redact_sensitive_text;

use super::{
    approve_host_action, json_ok_result, tool_err_result, with_pooled_client_retry,
    ToolCallOutcome, ToolExecContext,
};

const DEFAULT_EXEC_TIMEOUT_SEC: u64 = 30;
const MAX_EXEC_OUTPUT_BYTES: usize = 128 * 1024;

pub(super) async fn handle_ssh_exec(args: &Value, ctx: &ToolExecContext<'_>) -> ToolCallOutcome {
    let host_ref = args.get("host").and_then(Value::as_str).unwrap_or("");
    let command = args
        .get("command")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let cwd = args.get("cwd").and_then(Value::as_str);
    let use_sudo = args.get("sudo").and_then(Value::as_bool).unwrap_or(false);
    let timeout_sec = args
        .get("timeout_sec")
        .and_then(Value::as_u64)
        .unwrap_or(DEFAULT_EXEC_TIMEOUT_SEC)
        .clamp(1, 300);

    if command.is_empty() {
        return (
            None,
            "SSH exec (empty)".to_string(),
            tool_err_result("Command cannot be empty."),
        );
    }

    let (detail, summary, decision) = match approve_host_action(
        ctx,
        args,
        host_ref,
        "coreterm_ssh_exec",
        true,
        "SSH command denied by user in CoreTerm.",
        || command.to_string(),
        |_| {
            let risk = classify_ssh_command(command, cwd, use_sudo);
            let s = if use_sudo {
                format!("sudo {command}")
            } else {
                command.to_string()
            };
            let detail_text = match cwd {
                Some(dir) if !dir.trim().is_empty() => format!("cwd: {dir}\ncommand: {s}"),
                _ => s.clone(),
            };
            (risk, s, detail_text)
        },
    )
    .await
    {
        Ok(v) => v,
        Err(outcome) => return outcome,
    };

    let exec_res = with_pooled_client_retry(ctx.pool, &detail.id, "SSH", "SSH exec", |client| {
        async move {
            client
                .exec_command(command, cwd, use_sudo, timeout_sec, MAX_EXEC_OUTPUT_BYTES)
                .await
        }
    })
    .await;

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
        Err(msg) => (Some(detail.alias), summary, tool_err_result(msg)),
    }
}

pub(super) async fn handle_sftp_list_dir(
    args: &Value,
    ctx: &ToolExecContext<'_>,
) -> ToolCallOutcome {
    let host_ref = args.get("host").and_then(Value::as_str).unwrap_or("");
    let path = args.get("path").and_then(Value::as_str).unwrap_or("~");
    let use_sudo = args.get("sudo").and_then(Value::as_bool).unwrap_or(false);

    let (detail, summary, _) = match approve_host_action(
        ctx,
        args,
        host_ref,
        "coreterm_sftp_list_dir",
        true,
        "SFTP list denied by user in CoreTerm.",
        || format!("SFTP ls {path}"),
        |_| {
            let s = format!("SFTP list {path}");
            let risk = if use_sudo {
                RiskLevel::ApprovalRequired
            } else {
                RiskLevel::AutoReadOnly
            };
            (risk, s.clone(), s)
        },
    )
    .await
    {
        Ok(v) => v,
        Err(outcome) => return outcome,
    };

    let res = with_pooled_client_retry(ctx.pool, &detail.id, "SFTP", "SFTP list", |client| {
        async move { client.list_dir(path, use_sudo).await }
    })
    .await;

    match res {
        Ok((resolved_path, entries)) => (
            Some(detail.alias),
            summary,
            json_ok_result(&json!({ "path": resolved_path, "entries": entries })),
        ),
        Err(msg) => (Some(detail.alias), summary, tool_err_result(msg)),
    }
}

pub(super) async fn handle_sftp_read_file(
    args: &Value,
    ctx: &ToolExecContext<'_>,
) -> ToolCallOutcome {
    let host_ref = args.get("host").and_then(Value::as_str).unwrap_or("");
    let path = args
        .get("path")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let use_sudo = args.get("sudo").and_then(Value::as_bool).unwrap_or(false);
    let start_line = args
        .get("start_line")
        .and_then(Value::as_u64)
        .map(|n| n.max(1) as usize);
    let end_line = args
        .get("end_line")
        .and_then(Value::as_u64)
        .map(|n| n.max(1) as usize);

    if path.is_empty() {
        return (
            None,
            "SFTP read (empty path)".to_string(),
            tool_err_result("Path cannot be empty."),
        );
    }

    let (detail, summary, decision) = match approve_host_action(
        ctx,
        args,
        host_ref,
        "coreterm_sftp_read_file",
        true,
        "SFTP read denied by user in CoreTerm.",
        || format!("SFTP read {path}"),
        |_| {
            let risk = if is_sensitive_path(path) {
                RiskLevel::SensitiveRead
            } else if use_sudo {
                RiskLevel::ApprovalRequired
            } else {
                RiskLevel::AutoReadOnly
            };
            (
                risk,
                format!("SFTP read {path}"),
                format!("path: {path}\nsudo: {use_sudo}"),
            )
        },
    )
    .await
    {
        Ok(v) => v,
        Err(outcome) => return outcome,
    };

    let res = with_pooled_client_retry(ctx.pool, &detail.id, "SFTP", "SFTP read", |client| {
        async move { client.read_text_file(path, use_sudo).await }
    })
    .await;

    match res {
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
        Err(msg) => (Some(detail.alias), summary, tool_err_result(msg)),
    }
}

pub(super) async fn handle_sftp_write_file(
    args: &Value,
    ctx: &ToolExecContext<'_>,
) -> ToolCallOutcome {
    let host_ref = args.get("host").and_then(Value::as_str).unwrap_or("");
    let path = args
        .get("path")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let content = args.get("content").and_then(Value::as_str).unwrap_or("");
    let use_sudo = args.get("sudo").and_then(Value::as_bool).unwrap_or(false);

    if path.is_empty() {
        return (
            None,
            "SFTP write (empty path)".to_string(),
            tool_err_result("Path cannot be empty."),
        );
    }

    let (detail, summary, _) = match approve_host_action(
        ctx,
        args,
        host_ref,
        "coreterm_sftp_write_file",
        true,
        "SFTP write denied by user in CoreTerm.",
        || format!("SFTP write {path}"),
        |_| {
            let s = format!("SFTP write {path} ({} bytes)", content.len());
            let total_chars = content.chars().count();
            let preview = if total_chars > 1200 {
                let head: String = content.chars().take(1200).collect();
                format!(
                    "{head}\n\n... [TRUNCATED: showing 1200 of {total_chars} chars — full file not shown]"
                )
            } else {
                content.to_string()
            };
            (
                RiskLevel::ApprovalRequired,
                s,
                format!("path: {path}\nsudo: {use_sudo}\n---\n{preview}"),
            )
        },
    )
    .await
    {
        Ok(v) => v,
        Err(outcome) => return outcome,
    };

    let res = with_pooled_client_retry(ctx.pool, &detail.id, "SFTP", "SFTP write", |client| {
        async move { client.write_text_file(path, content, use_sudo).await }
    })
    .await;

    match res {
        Ok(res) => (
            Some(detail.alias),
            summary,
            json_ok_result(&json!({ "path": res.path, "size": res.size })),
        ),
        Err(msg) => (Some(detail.alias), summary, tool_err_result(msg)),
    }
}

pub(super) async fn handle_sftp_delete(args: &Value, ctx: &ToolExecContext<'_>) -> ToolCallOutcome {
    let host_ref = args.get("host").and_then(Value::as_str).unwrap_or("");
    let path = args
        .get("path")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    let use_sudo = args.get("sudo").and_then(Value::as_bool).unwrap_or(false);

    if path.is_empty() {
        return (
            None,
            "SFTP delete (empty path)".to_string(),
            tool_err_result("Path cannot be empty."),
        );
    }

    let (detail, summary, _) = match approve_host_action(
        ctx,
        args,
        host_ref,
        "coreterm_sftp_delete",
        true,
        "SFTP delete denied by user in CoreTerm.",
        || format!("SFTP delete {path}"),
        |_| {
            (
                RiskLevel::AlwaysPromptDestructive,
                format!("SFTP delete {path}"),
                format!("path: {path}\nsudo: {use_sudo}"),
            )
        },
    )
    .await
    {
        Ok(v) => v,
        Err(outcome) => return outcome,
    };

    let targets = [path.to_string()];
    let targets_ref = &targets[..];
    let res = with_pooled_client_retry(ctx.pool, &detail.id, "SFTP", "SFTP delete", |client| {
        async move { client.delete_entries(targets_ref, use_sudo).await }
    })
    .await;

    match res {
        Ok(()) => (
            Some(detail.alias),
            summary,
            json_ok_result(&json!({ "deleted": true, "path": path })),
        ),
        Err(msg) => (Some(detail.alias), summary, tool_err_result(msg)),
    }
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
