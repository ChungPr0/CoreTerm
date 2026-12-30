//! Security policy classifier for MCP SSH commands and remote file paths.

mod shell;
#[cfg(test)]
mod tests;

use shell::{
    is_destructive_command, is_grep_recursive_or_file_flag, is_safe_pipe_filter,
    is_session_exit_command, shell_tokenize, split_safe_pipeline,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RiskLevel {
    AutoReadOnly,
    SensitiveRead,
    ApprovalRequired,
    AlwaysPromptDestructive,
}

pub fn is_sensitive_path(path: &str) -> bool {
    let norm = path.trim().replace('\\', "/").to_ascii_lowercase();
    if norm.is_empty() {
        return false;
    }

    let file_name = norm.rsplit('/').next().unwrap_or(&norm);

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

    norm.contains("/.ssh/")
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
}

pub fn classify_ssh_command(command: &str, cwd: Option<&str>, use_sudo: bool) -> RiskLevel {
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

    let first_risk = classify_single_readonly_command(&first_tokens, cwd);
    if matches!(
        first_risk,
        RiskLevel::ApprovalRequired | RiskLevel::AlwaysPromptDestructive
    ) {
        return first_risk;
    }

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

pub fn classify_tab_input(input: Option<&str>, key: Option<&str>) -> RiskLevel {
    if let Some(k) = key {
        if k.trim().eq_ignore_ascii_case("ctrl+d") {
            return RiskLevel::AlwaysPromptDestructive;
        }
    }
    if let Some(text) = input {
        if is_destructive_command(text) || is_session_exit_command(text) {
            return RiskLevel::AlwaysPromptDestructive;
        }
        if classify_ssh_command(text, None, false) == RiskLevel::SensitiveRead {
            return RiskLevel::SensitiveRead;
        }
    }
    // Never auto-allow tab writes before the user trusts the tab for this session.
    RiskLevel::ApprovalRequired
}

fn resolve_arg_with_cwd(cwd: Option<&str>, arg: &str) -> Option<String> {
    let base = cwd?.trim().trim_end_matches(['/', '\\']);
    if base.is_empty() || arg.starts_with('/') || arg.starts_with('~') {
        return None;
    }
    Some(format!("{base}/{arg}"))
}

fn classify_single_readonly_command(tokens: &[String], cwd: Option<&str>) -> RiskLevel {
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
            if matches!(bin, "grep" | "egrep" | "fgrep")
                && args.iter().any(|a| is_grep_recursive_or_file_flag(a))
            {
                return RiskLevel::ApprovalRequired;
            }
            if cwd.is_some_and(is_sensitive_path) {
                return RiskLevel::SensitiveRead;
            }
            let touches_sensitive = args.iter().any(|a| {
                if a.starts_with('-') {
                    return false;
                }
                is_sensitive_path(a)
                    || resolve_arg_with_cwd(cwd, a)
                        .as_deref()
                        .is_some_and(is_sensitive_path)
            });
            if touches_sensitive {
                RiskLevel::SensitiveRead
            } else {
                RiskLevel::AutoReadOnly
            }
        }
        _ => RiskLevel::ApprovalRequired,
    }
}

fn classify_systemctl_subcommand(args: &[String]) -> RiskLevel {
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
    // Require the subcommand first so global flags (-H/--context) cannot redirect the target daemon.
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
