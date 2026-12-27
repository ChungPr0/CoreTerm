use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;

use crate::core::defaults::DEFAULT_BIND_ADDRESS;

const MAX_HTTP_HEADER_BYTES: usize = 16 * 1024;
const MAX_HTTP_BODY_BYTES: usize = 4 * 1024 * 1024;

pub(super) struct ParsedHttpRequest {
    pub method: String,
    pub path: String,
    pub query: String,
    pub headers: Vec<(String, String)>,
    pub body: String,
}

impl ParsedHttpRequest {
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case(name))
            .map(|(_, v)| v.as_str())
    }

    pub fn query_param(&self, key: &str) -> Option<&str> {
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

pub(super) async fn read_http_request(stream: &mut TcpStream) -> Option<ParsedHttpRequest> {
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

pub(super) async fn write_http_response(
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

pub(super) fn is_allowed_local_host(authority: &str) -> bool {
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
    host == DEFAULT_BIND_ADDRESS || matches!(host, "localhost" | "[::1]")
}

pub(super) fn is_allowed_local_origin(origin: &str) -> bool {
    let lower = origin.trim().to_ascii_lowercase();
    let Some(rest) = lower
        .strip_prefix("http://")
        .or_else(|| lower.strip_prefix("https://"))
    else {
        return false;
    };
    is_allowed_local_host(rest)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp::protocol::is_jsonrpc_initialize;

    #[test]
    fn validates_local_origins_and_initialize_detection() {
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

        assert!(is_jsonrpc_initialize(
            r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}"#
        ));
        assert!(!is_jsonrpc_initialize(
            r#"{"jsonrpc":"2.0","id":2,"method":"tools/list"}"#
        ));
        assert!(!is_jsonrpc_initialize(
            r#"[{"jsonrpc":"2.0","id":1,"method":"initialize"}]"#
        ));
    }
}
