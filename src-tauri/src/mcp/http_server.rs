//! Localhost-only HTTP MCP server supporting Streamable HTTP (`/stream`, `/mcp`) and HTTP+SSE (`/sse`, `/messages`).

use std::sync::Arc;

use dashmap::DashMap;
use tokio::io::AsyncWriteExt;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
use tracing::{info, warn};
use uuid::Uuid;

use crate::core::defaults::DEFAULT_BIND_ADDRESS;
use crate::infra::security::constant_time_eq;

use super::http_wire::{
    is_allowed_local_host, is_allowed_local_origin, read_http_request, write_http_response,
};
use super::protocol::is_jsonrpc_initialize;
use super::server::McpService;

type SseBroker = Arc<DashMap<String, mpsc::UnboundedSender<String>>>;

pub async fn run_http_mcp_server(svc: McpService, port: u16, token: CancellationToken) {
    let bind_addr = format!("{DEFAULT_BIND_ADDRESS}:{port}");
    let listener = match TcpListener::bind(&bind_addr).await {
        Ok(l) => l,
        Err(e) => {
            warn!("MCP HTTP server failed to bind {bind_addr}: {e}");
            return;
        }
    };
    info!("Starting CoreTerm MCP HTTP server on http://{bind_addr}/sse and http://{bind_addr}/stream");
    svc.set_http_running(true);
    let sse_broker: SseBroker = Arc::new(DashMap::new());

    loop {
        let accepted = tokio::select! {
            _ = token.cancelled() => break,
            res = listener.accept() => res,
        };
        let (stream, _) = match accepted {
            Ok(pair) => pair,
            Err(e) => {
                warn!("MCP HTTP accept error: {e}");
                break;
            }
        };
        let svc_clone = svc.clone();
        let broker_clone = Arc::clone(&sse_broker);
        let child_token = token.clone();
        tokio::spawn(async move {
            handle_http_connection(stream, svc_clone, broker_clone, child_token).await;
        });
    }

    sse_broker.clear();
    svc.set_http_running(false);
    info!("Stopped CoreTerm MCP HTTP server");
}

async fn handle_http_connection(
    mut stream: TcpStream,
    svc: McpService,
    sse_broker: SseBroker,
    token: CancellationToken,
) {
    let Some(req) = read_http_request(&mut stream).await else {
        let _ = write_http_response(&mut stream, 400, "Bad Request", None, "Bad Request").await;
        return;
    };

    // Block cross-origin browser requests and DNS rebinding via Host/Origin headers.
    if let Some(host) = req.header("host") {
        if !is_allowed_local_host(host) {
            let _ =
                write_http_response(&mut stream, 403, "Forbidden", None, "Forbidden Host").await;
            return;
        }
    }
    if let Some(origin) = req.header("origin") {
        if !is_allowed_local_origin(origin) {
            let _ =
                write_http_response(&mut stream, 403, "Forbidden", None, "Forbidden Origin").await;
            return;
        }
    }

    let expected = svc.http_token();
    let authorized = req
        .header("authorization")
        .and_then(|v| {
            v.strip_prefix("Bearer ")
                .or_else(|| v.strip_prefix("bearer "))
        })
        .map(|tok| constant_time_eq(tok.trim().as_bytes(), expected.as_bytes()))
        .unwrap_or(false);
    if !authorized {
        let _ = write_http_response(
            &mut stream,
            401,
            "Unauthorized",
            None,
            "Missing or invalid Bearer token",
        )
        .await;
        return;
    }

    match (req.method.as_str(), req.path.as_str()) {
        ("GET", "/sse") => {
            handle_sse_stream(stream, svc, sse_broker, token).await;
        }
        ("POST", "/messages") => {
            let Some(sid) = req.query_param("sessionId").map(ToString::to_string) else {
                let _ = write_http_response(
                    &mut stream,
                    400,
                    "Bad Request",
                    None,
                    "Missing sessionId query parameter",
                )
                .await;
                return;
            };
            let Some(tx) = sse_broker.get(&sid).map(|e| e.value().clone()) else {
                let _ = write_http_response(
                    &mut stream,
                    404,
                    "Not Found",
                    None,
                    "Unknown or closed SSE sessionId",
                )
                .await;
                return;
            };
            let _ = write_http_response(&mut stream, 202, "Accepted", Some(&sid), "").await;
            let (_sid, resp_opt) = svc.handle_http_rpc(Some(sid), "SSE", &req.body).await;
            if let Some(json_body) = resp_opt {
                let _ = tx.send(json_body);
            }
        }
        ("DELETE", "/stream" | "/mcp") => {
            if let Some(sid) = req
                .header("mcp-session-id")
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                if svc.has_http_session(sid) {
                    svc.disconnect_http_session(sid);
                }
            }
            let _ = write_http_response(&mut stream, 200, "OK", None, "").await;
        }
        ("POST", "/stream" | "/mcp") => {
            let incoming_sid = req
                .header("mcp-session-id")
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string);
            let is_init = is_jsonrpc_initialize(&req.body);

            // MCP 2025-03-26: return 404 on unknown Mcp-Session-Id so clients re-initialize instead of spawning ghost sessions.
            if !is_init {
                if let Some(ref sid) = incoming_sid {
                    if !svc.has_http_session(sid) {
                        let _ = write_http_response(
                            &mut stream,
                            404,
                            "Not Found",
                            None,
                            "Unknown or expired Mcp-Session-Id",
                        )
                        .await;
                        return;
                    }
                }
            }

            let is_stateless_one_shot = !is_init && incoming_sid.is_none();
            let session_for_call = if is_init { None } else { incoming_sid };
            let (resolved_sid, resp_opt) = svc
                .handle_http_rpc(session_for_call, "HTTP Stream", &req.body)
                .await;
            if is_stateless_one_shot {
                svc.disconnect_http_session(&resolved_sid);
            }
            let header_sid = (!is_stateless_one_shot).then_some(resolved_sid.as_str());
            match resp_opt {
                Some(json_body) => {
                    let _ =
                        write_http_response(&mut stream, 200, "OK", header_sid, &json_body).await;
                }
                None => {
                    let _ =
                        write_http_response(&mut stream, 202, "Accepted", header_sid, "").await;
                }
            }
        }
        _ => {
            let _ = write_http_response(
                &mut stream,
                404,
                "Not Found",
                None,
                "Use /sse (GET) or /stream (POST)",
            )
            .await;
        }
    }
}

async fn handle_sse_stream(
    mut stream: TcpStream,
    svc: McpService,
    sse_broker: SseBroker,
    token: CancellationToken,
) {
    let sid = Uuid::new_v4().to_string();
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    sse_broker.insert(sid.clone(), tx);
    svc.register_http_session(&sid, "SSE");

    let head = concat!(
        "HTTP/1.1 200 OK\r\n",
        "Content-Type: text/event-stream\r\n",
        "Cache-Control: no-cache\r\n",
        "Connection: keep-alive\r\n\r\n"
    );
    if stream.write_all(head.as_bytes()).await.is_err() {
        sse_broker.remove(&sid);
        svc.disconnect_http_session(&sid);
        return;
    }

    let endpoint_event = format!("event: endpoint\ndata: /messages?sessionId={sid}\n\n");
    if stream.write_all(endpoint_event.as_bytes()).await.is_err() || stream.flush().await.is_err() {
        sse_broker.remove(&sid);
        svc.disconnect_http_session(&sid);
        return;
    }

    let mut keepalive = tokio::time::interval(std::time::Duration::from_secs(20));
    keepalive.tick().await;

    loop {
        tokio::select! {
            _ = token.cancelled() => break,
            _ = keepalive.tick() => {
                if stream.write_all(b": keepalive\n\n").await.is_err() || stream.flush().await.is_err() {
                    break;
                }
            }
            msg = rx.recv() => {
                let Some(payload) = msg else { break };
                let frame = format!("event: message\ndata: {payload}\n\n");
                if stream.write_all(frame.as_bytes()).await.is_err() || stream.flush().await.is_err() {
                    break;
                }
            }
        }
    }

    sse_broker.remove(&sid);
    svc.disconnect_http_session(&sid);
}
