//! Security policy classifier for MCP SSH commands and remote file paths.
//!
//! Classifies actions into four tiers:
//! - `AutoReadOnly`: Safe read-only inspection (no approval needed).
//! - `SensitiveRead`: Reads paths/commands likely containing secrets (prompts for Redacted vs Raw).
//! - `ApprovalRequired`: Mutating actions, sudo, or complex shell expressions (can use session trust).
//! - `AlwaysPromptDestructive`: High-impact destructive actions (NEVER bypassed by session trust).

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RiskLevel {
    AutoReadOnly,
    SensitiveRead,
    ApprovalRequired,
    AlwaysPromptDestructive,
}

/// Returns `true` if a remote file path likely contains credentials, private keys, or secrets.
pub fn is_sensitive_path(path: &str) -> bool {
    let norm = path.trim().replace('\\', "/").to_ascii_lowercase();
    if norm.is_empty() {
        return false;
    }

    let file_name = norm.rsplit('/').next().unwrap_or(&norm);

    // Exact / prefix / suffix filename matches
    if file_name == ".env"
        || file_name.starts_with(".env.")
        || file_name.ends_with(".env")
        || file_name.ends_with(".pem")
        || file_name.ends_with(".key")
        || file_name.ends_with(".p12")
        || file_name.ends_with(".pfx")
        || file_name.ends_with(".jks")
        || file_name.starts_with("id_rsa")
        || file_name.starts_with("id_ed25519")
        || file_name.starts_with("id_ecdsa")
        || file_name.starts_with("id_dsa")
        || matches!(
            file_name,
            "authorized_keys"
                | "known_hosts"
                | ".netrc"
                | ".pgpass"
                | ".my.cnf"
                | ".htpasswd"
                | "htpasswd"
                | "shadow"
                | "gshadow"
                | "sudoers"
        )
    {
        return true;
    }

    // Path substring matches
    if norm.contains("/.ssh/")
        || norm.ends_with("/.ssh")
        || norm.contains("/.docker/config.json")
        || norm.contains("/.kube/config")
        || norm.contains("/etc/shadow")
        || norm.contains("/etc/gshadow")
        || norm.contains("/etc/sudoers")
        || file_name.contains("secret")
        || file_name.contains("credential")
        || file_name.contains("password")
        || file_name.contains("token")
    {
        return true;
    }

    false
}

/// Classifies an SSH shell command into a `RiskLevel`.
pub fn classify_ssh_command(command: &str, use_sudo: bool) -> RiskLevel {
    let trimmed = command.trim();
    if trimmed.is_empty() {
        return RiskLevel::ApprovalRequired;
    }

    if is_destructive_command(trimmed) {
        return RiskLevel::AlwaysPromptDestructive;
    }

    if use_sudo {
        return RiskLevel::ApprovalRequired;
    }

    // Reject shell chaining, subshells, redirection, backgrounding, or multiline commands
    // from ever being treated as AutoReadOnly.
    let Some(segments) = split_safe_pipeline(trimmed) else {
        return RiskLevel::ApprovalRequired;
    };
    if segments.is_empty() {
        return RiskLevel::ApprovalRequired;
    }

    let first_tokens = match shell_tokenize(&segments[0]) {
        Some(t) if !t.is_empty() => t,
        _ => return RiskLevel::ApprovalRequired,
    };

    let first_risk = classify_single_readonly_command(&first_tokens);
    if matches!(
        first_risk,
        RiskLevel::ApprovalRequired | RiskLevel::AlwaysPromptDestructive
    ) {
        return first_risk;
    }

    // Downstream pipeline filters must be strictly read-only text filters.
    for seg in &segments[1..] {
        let Some(tokens) = shell_tokenize(seg) else {
            return RiskLevel::ApprovalRequired;
        };
        if !is_safe_pipe_filter(&tokens) {
            return RiskLevel::ApprovalRequired;
        }
    }

    first_risk
}

fn is_destructive_command(cmd: &str) -> bool {
    let lower = cmd.to_ascii_lowercase();
    let normalized = lower.split_whitespace().collect::<Vec<_>>().join(" ");

    let patterns = [
        "rm -rf",
        "rm -fr",
        "rm -r -f",
        "rm -f -r",
        "mkfs",
        "dd if=",
        "docker system prune",
        "docker volume prune",
        "docker volume rm",
        "docker rmi -f",
        "compose down -v",
        "compose down --volumes",
        "shutdown",
        "reboot",
        "poweroff",
        "init 0",
        "init 6",
        ":(){",
    ];
    patterns.iter().any(|p| normalized.contains(p))
}

/// Splits a command on unquoted `|`, returning `None` if any dangerous shell metacharacter
/// (`;`, `&&`, `||`, `` ` ``, `$(`, `>`, `<`, `&`, newline) appears outside single quotes.
fn split_safe_pipeline(input: &str) -> Option<Vec<String>> {
    let bytes = input.as_bytes();
    let mut segments = Vec::new();
    let mut current = String::new();
    let mut in_single = false;
    let mut in_double = false;
    let mut i = 0;

    while i < bytes.len() {
        let ch = bytes[i] as char;
        if in_single {
            if ch == '\'' {
                in_single = false;
            }
            current.push(ch);
            i += 1;
            continue;
        }
        if in_double {
            if ch == '\\' && i + 1 < bytes.len() {
                current.push(ch);
                current.push(bytes[i + 1] as char);
                i += 2;
                continue;
            }
            if ch == '`' || (ch == '$' && i + 1 < bytes.len() && bytes[i + 1] == b'(') {
                return None;
            }
            if ch == '"' {
                in_double = false;
            }
            current.push(ch);
            i += 1;
            continue;
        }

        match ch {
            '\'' => {
                in_single = true;
                current.push(ch);
            }
            '"' => {
                in_double = true;
                current.push(ch);
            }
            ';' | '&' | '>' | '<' | '`' | '\n' | '\r' => return None,
            '$' if i + 1 < bytes.len() && bytes[i + 1] == b'(' => return None,
            '|' => {
                if i + 1 < bytes.len() && bytes[i + 1] == b'|' {
                    return None;
                }
                let seg = current.trim().to_string();
                if seg.is_empty() {
                    return None;
                }
                segments.push(seg);
                current.clear();
            }
            _ => current.push(ch),
        }
        i += 1;
    }

    if in_single || in_double {
        return None;
    }
    let seg = current.trim().to_string();
    if seg.is_empty() {
        return None;
    }
    segments.push(seg);
    Some(segments)
}

fn shell_tokenize(segment: &str) -> Option<Vec<String>> {
    let mut tokens = Vec::new();
    let mut cur = String::new();
    let mut in_single = false;
    let mut in_double = false;
    let mut has_token = false;
    let mut chars = segment.chars().peekable();

    while let Some(ch) = chars.next() {
        if in_single {
            if ch == '\'' {
                in_single = false;
            } else {
                cur.push(ch);
            }
            continue;
        }
        if in_double {
            if ch == '"' {
                in_double = false;
            } else if ch == '\\' {
                if let Some(next) = chars.next() {
                    cur.push(next);
                }
            } else {
                cur.push(ch);
            }
            continue;
        }
        match ch {
            '\'' => {
                in_single = true;
                has_token = true;
            }
            '"' => {
                in_double = true;
                has_token = true;
            }
            c if c.is_whitespace() => {
                if has_token {
                    tokens.push(std::mem::take(&mut cur));
                    has_token = false;
                }
            }
            '\\' => {
                has_token = true;
                if let Some(next) = chars.next() {
                    cur.push(next);
                }
            }
            _ => {
                has_token = true;
                cur.push(ch);
            }
        }
    }

    if in_single || in_double {
        return None;
    }
    if has_token {
        tokens.push(cur);
    }
    Some(tokens)
}

fn classify_single_readonly_command(tokens: &[String]) -> RiskLevel {
    let bin = tokens[0].rsplit('/').next().unwrap_or(&tokens[0]);
    let args = &tokens[1..];

    match bin {
        "env" | "printenv" | "set" => RiskLevel::SensitiveRead,

        "docker" => classify_docker_subcommand(args),
        "docker-compose" => classify_docker_compose_subcommand(args),

        "systemctl" => classify_systemctl_subcommand(args),

        "journalctl" => {
            if args.iter().any(|a| {
                a.starts_with("--vacuum")
                    || a == "--rotate"
                    || a == "--flush"
                    || a == "--relinquish-var"
                    || a == "--sync"
            }) {
                RiskLevel::ApprovalRequired
            } else {
                RiskLevel::AutoReadOnly
            }
        }

        "uname" | "uptime" | "df" | "du" | "free" | "ps" | "ss" | "ls" | "stat" | "whoami"
        | "pwd" | "id" | "hostname" | "date" | "which" | "lsblk" | "lscpu" | "netstat" => {
            RiskLevel::AutoReadOnly
        }

        "ip" => match args.first().map(String::as_str) {
            Some("a" | "addr" | "address" | "r" | "route" | "l" | "link" | "neigh" | "s" | "-br") => {
                RiskLevel::AutoReadOnly
            }
            _ => RiskLevel::ApprovalRequired,
        },

        "cat" | "head" | "tail" | "grep" | "egrep" | "fgrep" | "wc" => {
            if args.iter().any(|a| !a.starts_with('-') && is_sensitive_path(a)) {
                RiskLevel::SensitiveRead
            } else {
                RiskLevel::AutoReadOnly
            }
        }

        _ => RiskLevel::ApprovalRequired,
    }
}

fn classify_systemctl_subcommand(args: &[String]) -> RiskLevel {
    // Allow read-only display/scope flags before the systemctl subcommand.
    let mut i = 0;
    while i < args.len() {
        let a = args[i].as_str();
        match a {
            "--no-pager" | "--user" | "--system" | "-l" | "--full" | "--plain"
            | "--no-legend" | "-q" | "--quiet" | "-a" | "--all" | "--failed" => {
                i += 1;
            }
            "-n" | "--lines" | "-o" | "--output" | "-t" | "--type" | "--state" => {
                i += 2;
            }
            _ if a.starts_with("--lines=")
                || a.starts_with("--output=")
                || a.starts_with("--type=")
                || a.starts_with("--state=") =>
            {
                i += 1;
            }
            _ => break,
        }
    }
    match args.get(i).map(String::as_str) {
        Some(
            "status"
            | "list-units"
            | "list-unit-files"
            | "list-timers"
            | "list-sockets"
            | "is-active"
            | "is-enabled"
            | "is-failed"
            | "show"
            | "cat",
        ) => RiskLevel::AutoReadOnly,
        _ => RiskLevel::ApprovalRequired,
    }
}

fn classify_docker_subcommand(args: &[String]) -> RiskLevel {
    // Skip global flags like `-H ...` or `--context ...`? Keep strict: first arg must be subcommand.
    match args.first().map(String::as_str) {
        Some("ps" | "logs" | "stats" | "top" | "images" | "version" | "info" | "port" | "events") => {
            RiskLevel::AutoReadOnly
        }
        Some("inspect") => RiskLevel::SensitiveRead,
        Some("network" | "volume" | "image" | "container") => match args.get(1).map(String::as_str)
        {
            Some("ls" | "list" | "ps") => RiskLevel::AutoReadOnly,
            Some("inspect") => RiskLevel::SensitiveRead,
            _ => RiskLevel::ApprovalRequired,
        },
        Some("compose") => classify_docker_compose_subcommand(&args[1..]),
        _ => RiskLevel::ApprovalRequired,
    }
}

fn classify_docker_compose_subcommand(args: &[String]) -> RiskLevel {
    // Allow optional `-f <file>` / `-p <project>` before the compose subcommand.
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "-f" | "--file" | "-p" | "--project-name" | "--project-directory" => {
                i += 2;
            }
            _ => break,
        }
    }
    match args.get(i).map(String::as_str) {
        Some("ps" | "logs" | "images" | "top" | "ls" | "version" | "port") => {
            RiskLevel::AutoReadOnly
        }
        Some("config") => RiskLevel::SensitiveRead,
        _ => RiskLevel::ApprovalRequired,
    }
}

fn is_safe_pipe_filter(tokens: &[String]) -> bool {
    let Some(first) = tokens.first() else {
        return false;
    };
    let bin = first.rsplit('/').next().unwrap_or(first);
    matches!(
        bin,
        "grep" | "egrep" | "fgrep" | "head" | "tail" | "wc" | "sort" | "uniq" | "cut" | "tr" | "jq"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_safe_homelab_docker_and_system_inspection() {
        assert_eq!(classify_ssh_command("docker ps -a", false), RiskLevel::AutoReadOnly);
        assert_eq!(
            classify_ssh_command("docker logs --tail 100 nginx | grep -i error | tail -n 20", false),
            RiskLevel::AutoReadOnly
        );
        assert_eq!(
            classify_ssh_command("docker compose -f /srv/app/docker-compose.yml ps", false),
            RiskLevel::AutoReadOnly
        );
        assert_eq!(
            classify_ssh_command("systemctl status docker", false),
            RiskLevel::AutoReadOnly
        );
        assert_eq!(
            classify_ssh_command("systemctl --no-pager -l status docker", false),
            RiskLevel::AutoReadOnly
        );
        assert_eq!(
            classify_ssh_command("systemctl --user is-active bookhub", false),
            RiskLevel::AutoReadOnly
        );
        assert_eq!(
            classify_ssh_command("systemctl --no-pager restart docker", false),
            RiskLevel::ApprovalRequired
        );
        assert_eq!(
            classify_ssh_command("cat /srv/app/docker-compose.yml", false),
            RiskLevel::AutoReadOnly
        );
    }

    #[test]
    fn flags_sensitive_reads_and_paths() {
        assert!(is_sensitive_path("/srv/app/.env"));
        assert!(is_sensitive_path("/srv/app/.env.production"));
        assert!(is_sensitive_path("/home/user/.ssh/id_ed25519"));
        assert!(!is_sensitive_path("/srv/app/docker-compose.yml"));

        assert_eq!(classify_ssh_command("docker inspect nginx", false), RiskLevel::SensitiveRead);
        assert_eq!(
            classify_ssh_command("docker compose config", false),
            RiskLevel::SensitiveRead
        );
        assert_eq!(
            classify_ssh_command("cat /srv/app/.env", false),
            RiskLevel::SensitiveRead
        );
        assert_eq!(classify_ssh_command("env", false), RiskLevel::SensitiveRead);
    }

    #[test]
    fn blocks_command_injection_from_auto_readonly() {
        assert_eq!(
            classify_ssh_command("docker ps; cat /etc/passwd", false),
            RiskLevel::ApprovalRequired
        );
        assert_eq!(
            classify_ssh_command("docker ps && docker restart nginx", false),
            RiskLevel::ApprovalRequired
        );
        assert_eq!(
            classify_ssh_command("docker logs $(cat .env)", false),
            RiskLevel::ApprovalRequired
        );
        assert_eq!(
            classify_ssh_command("docker ps > /tmp/out.txt", false),
            RiskLevel::ApprovalRequired
        );
        assert_eq!(
            classify_ssh_command("docker ps | sh", false),
            RiskLevel::ApprovalRequired
        );
        assert_eq!(
            classify_ssh_command("docker ps", true),
            RiskLevel::ApprovalRequired
        );
    }

    #[test]
    fn flags_destructive_commands_as_always_prompt() {
        assert_eq!(
            classify_ssh_command("rm -rf /srv/data", false),
            RiskLevel::AlwaysPromptDestructive
        );
        assert_eq!(
            classify_ssh_command("docker compose down -v", false),
            RiskLevel::AlwaysPromptDestructive
        );
        assert_eq!(
            classify_ssh_command("docker system prune -af", true),
            RiskLevel::AlwaysPromptDestructive
        );
    }
}
