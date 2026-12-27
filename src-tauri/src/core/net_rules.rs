use crate::core::defaults::DEFAULT_BIND_ADDRESS;
use crate::core::error::{CoreError, CoreResult};

fn has_disallowed_net_chars(s: &str) -> bool {
    s.chars().any(|c| {
        c.is_whitespace() || c.is_control() || matches!(c, ';' | '&' | '|' | '`' | '$')
    })
}

pub fn validate_ssh_endpoint<'a>(host: &'a str, username: &'a str) -> CoreResult<(&'a str, &'a str)> {
    let trimmed_host = host.trim();
    if trimmed_host.is_empty() {
        return Err(CoreError::Validation("Host/IP cannot be empty".to_string()));
    }
    if trimmed_host.starts_with('-') {
        return Err(CoreError::Validation(format!(
            "Host cannot start with a hyphen '-': '{trimmed_host}'"
        )));
    }
    if trimmed_host.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(CoreError::Validation(format!(
            "Host contains invalid whitespace or control characters: '{trimmed_host}'"
        )));
    }

    let trimmed_user = username.trim();
    if trimmed_user.is_empty() {
        return Err(CoreError::Validation("Username cannot be empty".to_string()));
    }
    if trimmed_user.starts_with('-') {
        return Err(CoreError::Validation(format!(
            "Username cannot start with a hyphen '-': '{trimmed_user}'"
        )));
    }
    if trimmed_user.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(CoreError::Validation(format!(
            "Username contains invalid whitespace or control characters: '{trimmed_user}'"
        )));
    }

    Ok((trimmed_host, trimmed_user))
}

pub fn normalize_bind_addr(addr: &str) -> &str {
    let trimmed = addr.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("localhost") {
        DEFAULT_BIND_ADDRESS
    } else {
        trimmed
    }
}

pub fn validate_and_normalize_bind_address(addr: &str) -> CoreResult<String> {
    let trimmed = addr.trim();
    if trimmed.is_empty() {
        return Ok(DEFAULT_BIND_ADDRESS.to_string());
    }
    if trimmed.starts_with('-') {
        return Err(CoreError::Validation(format!(
            "Bind address cannot start with hyphen: '{trimmed}'"
        )));
    }
    if has_disallowed_net_chars(trimmed) {
        return Err(CoreError::Validation(format!(
            "Bind address contains invalid characters: '{trimmed}'"
        )));
    }
    Ok(trimmed.to_string())
}

pub fn normalize_forward_targets(
    forward_type: &str,
    target_host: Option<String>,
    target_port: Option<u16>,
) -> CoreResult<(Option<String>, Option<u16>)> {
    match forward_type {
        "DYNAMIC" => Ok((None, None)),
        "LOCAL" | "REMOTE" => {
            let th = target_host
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .ok_or_else(|| {
                    CoreError::Validation(format!(
                        "{forward_type} port forward requires a target host"
                    ))
                })?;
            if th.starts_with('-') {
                return Err(CoreError::Validation(format!(
                    "Target host cannot start with hyphen: '{th}'"
                )));
            }
            if has_disallowed_net_chars(&th) {
                return Err(CoreError::Validation(format!(
                    "Target host contains invalid characters: '{th}'"
                )));
            }
            let tp = target_port.filter(|p| *p > 0).ok_or_else(|| {
                CoreError::Validation(format!(
                    "{forward_type} port forward requires a valid target port"
                ))
            })?;
            Ok((Some(th), Some(tp)))
        }
        other => Err(CoreError::Validation(format!(
            "Invalid forward_type '{other}'"
        ))),
    }
}

pub fn port_forwards_conflict(
    a_type: &str,
    a_addr: &str,
    a_port: u16,
    b_type: &str,
    b_addr: &str,
    b_port: u16,
) -> Option<&'static str> {
    if a_port != b_port {
        return None;
    }
    let a_local = a_type == "LOCAL" || a_type == "DYNAMIC";
    let b_local = b_type == "LOCAL" || b_type == "DYNAMIC";
    let side = if a_local && b_local {
        "local"
    } else if a_type == "REMOTE" && b_type == "REMOTE" {
        "remote"
    } else {
        return None;
    };
    let na = normalize_bind_addr(a_addr);
    let nb = normalize_bind_addr(b_addr);
    if na == nb || na == "0.0.0.0" || nb == "0.0.0.0" {
        Some(side)
    } else {
        None
    }
}

pub fn format_port_conflict_error(
    bind_addr: &str,
    bind_port: u16,
    status: &str,
    pid: Option<u32>,
    process_name: Option<&str>,
) -> String {
    match (process_name, pid) {
        (Some(name), p) => format!(
            "Port {bind_addr}:{bind_port} is already in use by {name} (PID {})",
            p.unwrap_or(0)
        ),
        (None, Some(p)) => format!(
            "Port {bind_addr}:{bind_port} is already in use by another process (PID {p})"
        ),
        (None, None) => format!("Port {bind_addr}:{bind_port} is already in use ({status})"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_ssh_endpoints_and_port_conflicts() {
        assert_eq!(
            validate_ssh_endpoint(" 10.0.0.1 ", " deploy ").unwrap(),
            ("10.0.0.1", "deploy")
        );
        assert!(validate_ssh_endpoint("-oProxyCommand=calc", "root").is_err());
        assert!(validate_ssh_endpoint("10.0.0.1", "-bad").is_err());
        assert!(validate_ssh_endpoint("10.0.0.1", "bad user").is_err());

        assert_eq!(normalize_bind_addr(""), DEFAULT_BIND_ADDRESS);
        assert_eq!(normalize_bind_addr("localhost"), DEFAULT_BIND_ADDRESS);
        assert_eq!(
            port_forwards_conflict("LOCAL", "127.0.0.1", 8080, "DYNAMIC", "localhost", 8080),
            Some("local")
        );
        assert_eq!(
            port_forwards_conflict("LOCAL", "127.0.0.1", 8080, "REMOTE", "127.0.0.1", 8080),
            None
        );
    }
}
