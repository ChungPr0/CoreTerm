use serde_json::{json, Value};

use crate::core::defaults::DEFAULT_BIND_ADDRESS;
use crate::ipc::dto::UpsertPortForwardRequestDto;
use crate::mcp::approval::ApprovalDecision;
use crate::mcp::policy::RiskLevel;

use super::{
    approve_host_action, extract_reason, json_ok_result, tool_err_result, ToolCallOutcome,
    ToolExecContext,
};

pub(super) fn handle_list_tunnels(
    args: &Value,
    ctx: &ToolExecContext<'_>,
) -> Result<Value, String> {
    let ephemeral = ctx.tunnels.list_tunnels();
    let mut saved_rules = Vec::new();
    if let Some(host_ref) = args
        .get("host")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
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
    } else if let Ok(all) = ctx.pool.hosts().list_all_port_forwards_with_host() {
        for (host_id, host_alias, rule) in all {
            saved_rules.push(json!({
                "host_id": host_id,
                "host_alias": host_alias,
                "rule": rule,
            }));
        }
    }

    json_ok_result(&json!({
        "ephemeral_tunnels": ephemeral,
        "saved_host_rules": saved_rules,
    }))
}

pub(super) async fn handle_open_tunnel(
    args: &Value,
    ctx: &ToolExecContext<'_>,
) -> ToolCallOutcome {
    let host_ref = args.get("host").and_then(Value::as_str).unwrap_or("");
    let bind_address = args
        .get("bind_address")
        .and_then(Value::as_str)
        .unwrap_or(DEFAULT_BIND_ADDRESS);
    let bind_port = args.get("bind_port").and_then(Value::as_u64).unwrap_or(0) as u16;
    let target_host = args
        .get("target_host")
        .and_then(Value::as_str)
        .unwrap_or(DEFAULT_BIND_ADDRESS);
    let target_port = args
        .get("target_port")
        .and_then(Value::as_u64)
        .unwrap_or(0) as u16;
    let label = args
        .get("label")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    let persist_rule = args
        .get("persist_rule")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    // Persisting a port-forward rule on the host profile must always prompt.
    let (detail, summary, _) = match approve_host_action(
        ctx,
        args,
        host_ref,
        "coreterm_open_tunnel",
        !persist_rule,
        "Port forwarding denied by user in CoreTerm.",
        || format!("Open tunnel :{bind_port} -> {target_host}:{target_port}"),
        |d| {
            let s = format!(
                "Forward {bind_address}:{bind_port} -> {target_host}:{target_port}{}",
                if persist_rule {
                    " (persist rule)"
                } else {
                    " (ephemeral)"
                }
            );
            let detail_text = format!(
                "host: {} ({}@{}:{})\nlocal: {}:{}\nremote: {}:{}\npersist_rule: {}",
                d.alias,
                d.username,
                d.host,
                d.port,
                bind_address,
                bind_port,
                target_host,
                target_port,
                persist_rule
            );
            (RiskLevel::ApprovalRequired, s, detail_text)
        },
    )
    .await
    {
        Ok(v) => v,
        Err(outcome) => return outcome,
    };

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

pub(super) async fn handle_close_tunnel(
    args: &Value,
    ctx: &ToolExecContext<'_>,
) -> ToolCallOutcome {
    let tunnel_id = args
        .get("tunnel_id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let bind_port = args.get("bind_port").and_then(Value::as_u64).map(|p| p as u16);
    let rule_id = args
        .get("rule_id")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());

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
        return (
            None,
            summary,
            tool_err_result("Action denied by user in CoreTerm."),
        );
    }

    if let Some(tid) = tunnel_id {
        let closed = ctx.tunnels.close_tunnel(tid);
        return (
            None,
            summary,
            json_ok_result(&json!({ "closed": closed, "tunnel_id": tid })),
        );
    }
    if let Some(p) = bind_port {
        let closed_id = ctx.tunnels.close_by_port(p);
        return (
            None,
            summary,
            json_ok_result(&json!({
                "closed": closed_id.is_some(),
                "tunnel_id": closed_id,
                "bind_port": p
            })),
        );
    }
    if let Some(rid) = rule_id {
        return match ctx.pool.hosts().delete_port_forward(rid) {
            Ok(res) => (
                None,
                summary,
                json_ok_result(&json!({ "deleted": res.deleted, "rule_id": rid })),
            ),
            Err(e) => (
                None,
                summary,
                tool_err_result(format!("Failed to delete rule: {e}")),
            ),
        };
    }

    (None, summary, tool_err_result("Nothing closed."))
}
