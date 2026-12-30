use super::*;
use crate::infra::db::SqliteDb;
use crate::infra::security::{SecretVault, TabSecretStore};
use tokio::net::windows::named_pipe::ClientOptions;

fn make_test_service(dir: &std::path::Path, prefix: &str) -> (McpService, String) {
    let db = SqliteDb::init_in_memory().expect("init in-memory db");
    let vault = SecretVault::new_in_memory();
    let hosts = HostService::new(db.clone(), vault.clone());
    let keys = KeyService::new(db, vault, dir).expect("keys");
    let sftp = SftpSessionManager::new(TabSecretStore::new());
    let pipe_name = format!(r"\\.\pipe\coreterm_mcp_{prefix}_{}", Uuid::new_v4().simple());
    let svc = McpService::with_pipe_name(
        dir.to_path_buf(),
        hosts,
        keys,
        sftp,
        ActiveTunnelRegistry::new(),
        None,
        None,
        pipe_name.clone(),
    );
    (svc, pipe_name)
}

#[tokio::test]
async fn named_pipe_server_captures_client_info_and_round_trips_tools() {
    let dir = tempfile::tempdir().expect("tempdir");
    let (svc, pipe_name) = make_test_service(dir.path(), "test");
    svc.start();

    let mut client = None;
    for _ in 0..20 {
        if let Ok(c) = ClientOptions::new().open(&pipe_name) {
            client = Some(c);
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(25)).await;
    }
    let client = client.expect("connect to MCP named pipe");
    let (r, mut w) = tokio::io::split(client);
    let mut reader = BufReader::new(r);

    w.write_all(
        b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":\"2025-03-26\",\"clientInfo\":{\"name\":\"antigravity-client\",\"version\":\"1.0.0\"}}}\n",
    )
    .await
    .expect("write init");
    w.flush().await.expect("flush init");

    let mut resp_line = String::new();
    reader.read_line(&mut resp_line).await.expect("read init");
    let parsed: serde_json::Value = serde_json::from_str(&resp_line).expect("json");
    assert_eq!(parsed["id"], 1);
    assert_eq!(parsed["result"]["serverInfo"]["name"], "coreterm");

    w.write_all(
        b"{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/call\",\"params\":{\"name\":\"coreterm_list_hosts\",\"arguments\":{}}}\n",
    )
    .await
    .expect("write list_hosts");
    w.flush().await.expect("flush list_hosts");

    resp_line.clear();
    reader
        .read_line(&mut resp_line)
        .await
        .expect("read list_hosts");
    let parsed2: serde_json::Value = serde_json::from_str(&resp_line).expect("json");
    assert_eq!(parsed2["id"], 2);
    assert_eq!(parsed2["result"]["isError"], false);

    let status = svc.status();
    assert_eq!(status.connected_clients.len(), 1);
    assert_eq!(status.connected_clients[0].client_name, "antigravity-client");
    assert_eq!(
        status.connected_clients[0].client_version.as_deref(),
        Some("1.0.0")
    );
    assert_eq!(status.connected_clients[0].call_count, 1);

    let act = svc.list_activity();
    assert_eq!(act.len(), 1);
    assert_eq!(act[0].client_name.as_deref(), Some("antigravity-client"));
    assert_eq!(act[0].status, "SUCCESS");
    assert_eq!(act[0].request_json, "{}");

    svc.stop();
}

#[test]
fn expires_idle_http_stream_sessions_without_touching_active_or_sse() {
    let dir = tempfile::tempdir().expect("tempdir");
    let (svc, _) = make_test_service(dir.path(), "idle");

    svc.register_http_session("stale-http", "HTTP Stream");
    svc.register_http_session("stale-probe-http", "HTTP Stream");
    svc.register_http_session("fresh-http", "HTTP Stream");
    svc.register_http_session("live-sse", "SSE");

    let now = now_ms();
    if let Some(mut e) = svc.clients.entries.get_mut("stale-http") {
        e.call_count = 2;
        e.last_active_at_ms = now - HTTP_STREAM_IDLE_TIMEOUT_MS - 1_000;
    }
    if let Some(mut e) = svc.clients.entries.get_mut("stale-probe-http") {
        e.last_active_at_ms = now - HTTP_STREAM_IDLE_TIMEOUT_MS - 1_000;
    }
    if let Some(mut e) = svc.clients.entries.get_mut("live-sse") {
        e.last_active_at_ms = now - HTTP_STREAM_IDLE_TIMEOUT_MS - 1_000;
    }

    let expired = svc.expire_idle_http_stream_sessions(now, HTTP_STREAM_IDLE_TIMEOUT_MS);
    assert_eq!(expired, 2);
    assert!(!svc.clients.entries.get("stale-http").unwrap().connected);
    assert!(svc.clients.entries.get("stale-probe-http").is_none());
    assert!(svc.clients.entries.get("fresh-http").unwrap().connected);
    assert!(svc.clients.entries.get("live-sse").unwrap().connected);
    assert!(!svc.has_http_session("stale-http"));
    assert!(!svc.has_http_session("stale-probe-http"));
    assert!(svc.has_http_session("fresh-http"));
    assert!(!svc.has_http_session("live-sse"));

    svc.disconnect_http_session("fresh-http");
    assert!(!svc.has_http_session("fresh-http"));
    assert!(svc.clients.entries.get("fresh-http").is_none());
}

#[tokio::test]
async fn http_stream_recovers_expired_and_post_restart_session_ids() {
    let dir = tempfile::tempdir().expect("tempdir");
    let (svc, _) = make_test_service(dir.path(), "recover");

    let call_body = r#"{"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"coreterm_status","arguments":{}}}"#;

    // Unknown post-restart Mcp-Session-Id is transparently re-registered rather than rejected with 404.
    let (sid, resp) = svc
        .handle_http_rpc(Some("resumed-session-1".to_string()), "HTTP Stream", call_body)
        .await;
    assert_eq!(sid, "resumed-session-1");
    assert!(resp.expect("json response").contains("\"isError\":false"));
    assert!(svc.has_http_session("resumed-session-1"));

    // After idle expiration, the next call on the same Mcp-Session-Id re-activates it seamlessly.
    let future_now = now_ms() + HTTP_STREAM_IDLE_TIMEOUT_MS + 1_000;
    assert_eq!(
        svc.expire_idle_http_stream_sessions(future_now, HTTP_STREAM_IDLE_TIMEOUT_MS),
        1
    );
    assert!(!svc.has_http_session("resumed-session-1"));

    let (sid2, resp2) = svc
        .handle_http_rpc(Some("resumed-session-1".to_string()), "HTTP Stream", call_body)
        .await;
    assert_eq!(sid2, "resumed-session-1");
    assert!(resp2.expect("json response").contains("\"isError\":false"));
    assert!(svc.has_http_session("resumed-session-1"));
}

#[tokio::test]
async fn background_preference_persists_across_mcp_enable_toggle() {
    let dir = tempfile::tempdir().expect("tempdir");
    let (svc, _) = make_test_service(dir.path(), "bg");
    svc.http_enabled.store(false, Ordering::Relaxed);

    svc.set_enabled(true).expect("enable mcp");
    svc.set_background_enabled(true).expect("enable background");
    assert!(svc.is_background_active());
    assert!(!svc.status().stdio_auto_wake_enabled);

    let wake_on = svc
        .set_stdio_auto_wake_enabled(true)
        .expect("enable stdio auto wake");
    assert!(wake_on.stdio_auto_wake_enabled);

    let off = svc.set_enabled(false).expect("disable mcp");
    assert!(!off.enabled);
    assert!(off.background_enabled);
    assert!(off.stdio_auto_wake_enabled);
    assert!(!svc.is_background_active());

    let back_on = svc.set_enabled(true).expect("re-enable mcp");
    assert!(back_on.enabled);
    assert!(back_on.background_enabled);
    assert!(back_on.stdio_auto_wake_enabled);
    assert!(svc.is_background_active());

    svc.stop();
}

#[test]
fn clear_disconnected_clients_removes_activity_and_revokes_trust() {
    let dir = tempfile::tempdir().expect("tempdir");
    let (svc, _) = make_test_service(dir.path(), "clear");

    svc.register_http_session("old-session", "HTTP Stream");
    svc.register_http_session("live-session", "HTTP Stream");
    if let Some(mut e) = svc.clients.entries.get_mut("old-session") {
        e.call_count = 1;
    }
    svc.approvals
        .trust_host_for_session("host-old", Some("old-session"));
    svc.approvals
        .trust_host_for_session("host-shared", Some("old-session"));
    svc.approvals
        .trust_host_for_session("host-shared", Some("live-session"));

    for (id, cid) in [("a1", "old-session"), ("a2", "live-session")] {
        svc.approvals.record_activity(McpActivityEntryDto {
            id: id.to_string(),
            timestamp_ms: 1,
            client_id: Some(cid.to_string()),
            client_name: Some("test".to_string()),
            client_version: None,
            tool_name: "coreterm_ssh_exec".to_string(),
            target: None,
            summary: "echo ok".to_string(),
            status: "SUCCESS".to_string(),
            duration_ms: 1,
            request_json: "{}".to_string(),
            response_json: "{}".to_string(),
            detail: None,
        });
    }

    svc.disconnect_http_session("old-session");
    svc.clear_disconnected_clients();

    let remaining_activity = svc.list_activity();
    assert_eq!(remaining_activity.len(), 1);
    assert_eq!(
        remaining_activity[0].client_id.as_deref(),
        Some("live-session")
    );
    assert!(!svc
        .approvals
        .is_host_trusted_for_session("host-old", Some("old-session")));
    assert!(!svc
        .approvals
        .is_host_trusted_for_session("host-shared", Some("old-session")));
    assert!(svc
        .approvals
        .is_host_trusted_for_session("host-shared", Some("live-session")));
    assert_eq!(
        svc.approvals.list_trusted_hosts(),
        vec!["host-shared".to_string()]
    );
}
