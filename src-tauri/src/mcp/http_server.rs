//! Localhost-only HTTP MCP server supporting BOTH:
//! - Streamable HTTP (`POST /stream` or `POST /mcp`, `DELETE /stream`)
//! - Legacy HTTP+SSE (`GET /sse` + `POST /messages?sessionId=<sid>`)

use std::sync::Arc;

use dashmap::DashMap;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::mpsc;
use tokio_util::sync::CancellationToken;
use tracing::{info, warn};
use uuid::Uuid;

use super::server::McpService;

const MAX_HTTP_HEADER_BYTES: usize = 16 * 1024;
const MAX_HTTP_BODY_BYTES: usize = 4 * 1024 * 1024;

type SseBroker = Arc<DashMap<String, mpsc::UnboundedSender<String>>>;

pub async fn run_http_mcp_server(svc: McpService, port: u16, token: CancellationToken) {
    let bind_addr = format!("127.0.0.1:{port}");
    let listener = match TcpListener::bind(&bind_addr).await {
        Ok(l) => l,
        Err(e) => {
            warn!("MCP HTTP server failed to bind {bind_addr}: {e}");
            return;
        }
    };
    info!(
        "Starting CoreTerm MCP HTTP server on http://{bind_addr}/sse and http://{bind_addr}/stream"
    );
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

    // Require Bearer token matching current MCP HTTP token.
    let expected = svc.http_token();
    let authorized = req
        .header("authorization")
        .and_then(|v| v.strip_prefix("Bearer ").or_else(|| v.strip_prefix("bearer ")))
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
        // Legacy HTTP+SSE transport: GET /sse opens long-lived event stream.
        ("GET", "/sse") => {
            handle_sse_stream(stream, svc, sse_broker, token).await;
        }
        // Legacy HTTP+SSE transport: POST /messages?sessionId=<sid>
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
        // Streamable HTTP transport: DELETE /stream or /mcp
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
        // Streamable HTTP transport: POST /stream or /mcp (MCP 2025-03-26)
        ("POST", "/stream" | "/mcp") => {
            let incoming_sid = req
                .header("mcp-session-id")
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string);
            let is_init = is_initialize_rpc(&req.body);

            // Per MCP 2025-03-26 Streamable HTTP spec:
            // - Non-initialize requests referencing an unknown/expired Mcp-Session-Id receive 404 Not Found
            //   so compliant clients automatically re-initialize instead of silently spawning ghost sessions.
            // - Only `initialize` (or stateless calls without a session header) allocates a new session ID.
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
            let header_sid = if is_stateless_one_shot {
                None
            } else {
                Some(resolved_sid.as_str())
            };
            match resp_opt {
                Some(json_body) => {
                    let _ =
                        write_http_response(&mut stream, 200, "OK", header_sid, &json_body).await;
                }
                None => {
                    let _ = write_http_response(&mut stream, 202, "Accepted", header_sid, "").await;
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
    if stream.write_all(endpoint_event.as_bytes()).await.is_err()
        || stream.flush().await.is_err()
    {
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

struct ParsedHttpRequest {
    method: String,
    path: String,
    query: String,
    headers: Vec<(String, String)>,
    body: String,
}

impl ParsedHttpRequest {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }

    fn query_param(&self, key: &str) -> Option<&str> {
        for pair in self.query.split('&') {
            if let Some((k, v)) = pair.split_once('=') {
                if k == key && !v.is_empty() {
                    return Some(v);
                }
            }
        }
        None
    }
}

async fn read_http_request(stream: &mut TcpStream) -> Option<ParsedHttpRequest> {
    let mut buf = Vec::with_capacity(2048);
    let mut tmp = [0u8; 2048];
    let header_end = loop {
        let n = tokio::time::timeout(std::time::Duration::from_secs(10), stream.read(&mut tmp))
            .await
            .ok()?
            .ok()?;
        if n == 0 {
            return None;
        }
        buf.extend_from_slice(&tmp[..n]);
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break pos;
        }
        if buf.len() > MAX_HTTP_HEADER_BYTES {
            return None;
        }
    };

    let header_str = std::str::from_utf8(&buf[..header_end]).ok()?;
    let mut lines = header_str.split("\r\n");
    let request_line = lines.next()?;
    let mut parts = request_line.split_whitespace();
    let method = parts.next()?.to_string();
    let raw_path = parts.next()?;
    let (path, query) = match raw_path.split_once('?') {
        Some((p, q)) => (p.to_string(), q.to_string()),
        None => (raw_path.to_string(), String::new()),
    };

    let mut headers = Vec::new();
    let mut content_len: usize = 0;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim().to_string();
            let val = v.trim().to_string();
            if key.eq_ignore_ascii_case("content-length") {
                content_len = val.parse().unwrap_or(0);
            }
            headers.push((key, val));
        }
    }

    if content_len > MAX_HTTP_BODY_BYTES {
        return None;
    }

    let body_start = header_end + 4;
    while buf.len() < body_start + content_len {
        let n = tokio::time::timeout(std::time::Duration::from_secs(10), stream.read(&mut tmp))
            .await
            .ok()?
            .ok()?;
        if n == 0 {
            break;
        }
        buf.extend_from_slice(&tmp[..n]);
        if buf.len() > body_start + MAX_HTTP_BODY_BYTES {
            return None;
        }
    }

    let body_end = (body_start + content_len).min(buf.len());
    let body = String::from_utf8_lossy(&buf[body_start..body_end]).into_owned();
    Some(ParsedHttpRequest {
        method,
        path,
        query,
        headers,
        body,
    })
}

async fn write_http_response(
    stream: &mut TcpStream,
    code: u16,
    reason: &str,
    session_id: Option<&str>,
    body: &str,
) -> std::io::Result<()> {
    let mut head = format!(
        "HTTP/1.1 {code} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n",
        body.len()
    );
    if let Some(sid) = session_id {
        head.push_str(&format!("Mcp-Session-Id: {sid}\r\n"));
    }
    head.push_str("\r\n");
    stream.write_all(head.as_bytes()).await?;
    if !body.is_empty() {
        stream.write_all(body.as_bytes()).await?;
    }
    stream.flush().await
}

fn is_allowed_local_host(authority: &str) -> bool {
    let lower = authority.trim().to_ascii_lowercase();
    let host = if let Some(rest) = lower.strip_prefix("[::1]") {
        if rest.is_empty() {
            "[::1]"
        } else if let Some(port) = rest.strip_prefix(':') {
            if !port.is_empty() && port.chars().all(|c| c.is_ascii_digit()) {
                "[::1]"
            } else {
                return false;
            }
        } else {
            return false;
        }
    } else if let Some((h, port)) = lower.split_once(':') {
        if port.is_empty() || !port.chars().all(|c| c.is_ascii_digit()) {
            return false;
        }
        h
    } else {
        lower.as_str()
    };
    matches!(host, "127.0.0.1" | "localhost" | "[::1]")
}

fn is_allowed_local_origin(origin: &str) -> bool {
    let lower = origin.trim().to_ascii_lowercase();
    let Some(rest) = lower
        .strip_prefix("http://")
        .or_else(|| lower.strip_prefix("https://"))
    else {
        return false;
    };
    is_allowed_local_host(rest)
}

fn is_initialize_rpc(body: &str) -> bool {
    let Ok(serde_json::Value::Object(map)) = serde_json::from_str::<serde_json::Value>(body.trim())
    else {
        return false;
    };
    map.get("method").and_then(serde_json::Value::as_str) == Some("initialize")
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_local_origins_and_constant_time_token() {
        assert!(is_allowed_local_origin("http://127.0.0.1:1420"));
        assert!(is_allowed_local_origin("http://localhost:3000"));
        assert!(is_allowed_local_origin("http://[::1]:38450"));
        assert!(is_allowed_local_host("127.0.0.1:38450"));
        assert!(is_allowed_local_host("localhost"));
        assert!(!is_allowed_local_origin("https://evil.example.com"));
        assert!(!is_allowed_local_origin("http://localhost.evil.com"));
        assert!(!is_allowed_local_origin("https://127.0.0.1.evil.com"));
        assert!(!is_allowed_local_origin("null"));
        assert!(!is_allowed_local_host("localhost.evil.com:38450"));
        assert!(constant_time_eq(b"secret123", b"secret123"));
        assert!(!constant_time_eq(b"secret123", b"secret124"));
        assert!(!constant_time_eq(b"short", b"longer"));
        assert!(is_initialize_rpc(r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}"#));
        assert!(!is_initialize_rpc(r#"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#));
        assert!(!is_initialize_rpc(r#"[{"jsonrpc":"2.0","id":1,"method":"initialize"}]"#));
    }
}
