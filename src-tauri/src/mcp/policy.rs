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

/// Classifies an SSH shell command into a `RiskLevel`, taking optional `cwd` into account
/// when resolving relative paths against sensitive path rules.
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

    // Reject shell chaining, subshells, redirection, globs, variable expansion, backgrounding,
    // or multiline commands from ever being treated as AutoReadOnly.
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

    // Downstream pipeline filters must be strictly stdin-to-stdout read-only text filters.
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
    is_destructive_command_inner(cmd, 0)
}

fn is_destructive_command_inner(cmd: &str, depth: u8) -> bool {
    if depth > 3 {
        return false;
    }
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
        "wipefs",
        "shred ",
        "truncate ",
    ];
    if patterns.iter().any(|p| normalized.contains(p)) {
        return true;
    }

    // Token-level inspection across chained segments to catch reordered/combined flags
    // (e.g. `rm -rvf`, `rm --recursive --force`, `docker compose down --remove-orphans -v`,
    // `find ... -delete`, or `sh -c 'r''m -rf /'`).
    for seg in split_loose_commands(cmd) {
        let Some(tokens) = shell_tokenize(&seg) else {
            continue;
        };
        if tokens.is_empty() {
            continue;
        }
        // Skip leading `sudo` and its short flags (e.g. `sudo -n rm -rvf /`).
        let mut idx = 0;
        while idx < tokens.len() {
            let b = tokens[idx].rsplit('/').next().unwrap_or(&tokens[idx]);
            if b == "sudo" || b == "command" || b == "env" {
                idx += 1;
                while idx < tokens.len() && tokens[idx].starts_with('-') {
                    idx += 1;
                }
            } else {
                break;
            }
        }
        let Some(bin_tok) = tokens.get(idx) else {
            continue;
        };
        let bin = bin_tok.rsplit('/').next().unwrap_or(bin_tok).to_ascii_lowercase();
        let args = &tokens[idx + 1..];

        if bin == "rm" {
            let has_recursive = args.iter().any(|a| {
                a == "--recursive"
                    || (a.starts_with('-')
                        && !a.starts_with("--")
                        && a[1..].chars().any(|c| c == 'r' || c == 'R'))
            });
            if has_recursive {
                return true;
            }
        } else if bin == "find" {
            if args.iter().any(|a| a == "-delete") {
                return true;
            }
        } else if bin == "shred" || bin == "wipefs" || bin == "truncate" {
            return true;
        } else if bin == "docker" || bin == "docker-compose" {
            let has_down = args.iter().any(|a| a == "down");
            let has_volumes = args.iter().any(|a| a == "-v" || a == "--volumes");
            if has_down && has_volumes {
                return true;
            }
        } else if matches!(bin.as_str(), "sh" | "bash" | "dash" | "zsh" | "ash") {
            for w in args.windows(2) {
                if w[0] == "-c" && is_destructive_command_inner(&w[1], depth + 1) {
                    return true;
                }
            }
        } else if bin == "eval" {
            let joined = args.join(" ");
            if is_destructive_command_inner(&joined, depth + 1) {
                return true;
            }
        }
    }

    false
}

/// Splits a shell string on unquoted `;`, `&&`, `||`, `|`, and newlines for destructive-command inspection.
fn split_loose_commands(input: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut in_single = false;
    let mut in_double = false;
    let mut chars = input.chars().peekable();

    while let Some(ch) = chars.next() {
        if in_single {
            if ch == '\'' {
                in_single = false;
            }
            cur.push(ch);
            continue;
        }
        if in_double {
            if ch == '\\' {
                cur.push(ch);
                if let Some(n) = chars.next() {
                    cur.push(n);
                }
                continue;
            }
            if ch == '"' {
                in_double = false;
            }
            cur.push(ch);
            continue;
        }
        match ch {
            '\'' => {
                in_single = true;
                cur.push(ch);
            }
            '"' => {
                in_double = true;
                cur.push(ch);
            }
            ';' | '\n' | '\r' | '|' | '&' => {
                if (ch == '|' && chars.peek() == Some(&'|'))
                    || (ch == '&' && chars.peek() == Some(&'&'))
                {
                    let _ = chars.next();
                }
                let t = cur.trim().to_string();
                if !t.is_empty() {
                    out.push(t);
                }
                cur.clear();
            }
            _ => cur.push(ch),
        }
    }
    let t = cur.trim().to_string();
    if !t.is_empty() {
        out.push(t);
    }
    out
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
            if ch == '`' || ch == '$' {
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
            ';' | '&' | '>' | '<' | '`' | '\n' | '\r' | '$' | '*' | '?' | '[' | '{' => return None,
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

fn resolve_arg_with_cwd(cwd: Option<&str>, arg: &str) -> Option<String> {
    let base = cwd?.trim().trim_end_matches(['/', '\\']);
    if base.is_empty() || arg.starts_with('/') || arg.starts_with('~') {
        return None;
    }
    Some(format!("{base}/{arg}"))
}

fn is_grep_recursive_or_file_flag(arg: &str) -> bool {
    if arg == "--recursive"
        || arg == "--dereference-recursive"
        || arg == "--file"
        || arg.starts_with("--file=")
        || arg == "--directories"
        || arg.starts_with("--directories=")
    {
        return true;
    }
    if arg.starts_with('-') && !arg.starts_with("--") {
        return arg[1..].chars().any(|c| matches!(c, 'r' | 'R' | 'f' | 'd'));
    }
    false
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

/// Validates that a downstream pipe segment is strictly a stdin-to-stdout text filter
/// with no file-reading or file-writing flags or positional file paths.
fn is_safe_pipe_filter(tokens: &[String]) -> bool {
    let Some(first) = tokens.first() else {
        return false;
    };
    let bin = first.rsplit('/').next().unwrap_or(first);
    if !matches!(
        bin,
        "grep" | "egrep" | "fgrep" | "head" | "tail" | "wc" | "sort" | "uniq" | "cut" | "tr"
    ) {
        return false;
    }

    let args = &tokens[1..];
    let mut i = 0;
    let mut positional = 0usize;
    let mut grep_has_explicit_pattern = false;

    while i < args.len() {
        let a = args[i].as_str();
        if a == "--" {
            // Remaining tokens are positional; count them strictly.
            positional += args.len() - (i + 1);
            break;
        }
        if a.starts_with('-') && a.len() > 1 {
            // Block file I/O flags across all filters (e.g. `sort -o`, `grep -f/-r`, `wc --files0-from`).
            if matches!(
                a,
                "-o" | "--output" | "-f" | "--file" | "-r" | "-R" | "--recursive" | "-d"
            ) && !matches!((bin, a), ("cut", "-f" | "-d") | ("uniq", "-f") | ("tr", "-d"))
            {
                return false;
            }
            if a.starts_with("--output=")
                || a.starts_with("--file=")
                || a.starts_with("--files0-from")
                || a.starts_with("--directories")
            {
                return false;
            }
            if bin == "sort" && !a.starts_with("--") && a[1..].contains('o') {
                return false;
            }
            if matches!(bin, "grep" | "egrep" | "fgrep") && is_grep_recursive_or_file_flag(a) {
                return false;
            }

            // Flags that take a following non-path value argument.
            let takes_value = match bin {
                "grep" | "egrep" | "fgrep" => {
                    if a == "-e" || a == "--regexp" {
                        grep_has_explicit_pattern = true;
                        true
                    } else {
                        if a.starts_with("--regexp=") {
                            grep_has_explicit_pattern = true;
                        }
                        matches!(a, "-m" | "-A" | "-B" | "-C" | "--max-count" | "--after-context" | "--before-context" | "--context")
                    }
                }
                "head" | "tail" => matches!(a, "-n" | "-c" | "--lines" | "--bytes"),
                "cut" => matches!(a, "-d" | "-f" | "-b" | "-c" | "--delimiter" | "--fields" | "--bytes" | "--characters"),
                "sort" => matches!(a, "-k" | "-t" | "-S" | "--key" | "--field-separator" | "--buffer-size"),
                "uniq" => matches!(a, "-f" | "-s" | "-w" | "--skip-fields" | "--skip-chars" | "--check-chars"),
                _ => false,
            };
            i += if takes_value { 2 } else { 1 };
        } else {
            positional += 1;
            i += 1;
        }
    }

    match bin {
        "grep" | "egrep" | "fgrep" => {
            if grep_has_explicit_pattern {
                positional == 0
            } else {
                positional <= 1
            }
        }
        "tr" => positional <= 2,
        // `head`, `tail`, `wc`, `sort`, `uniq`, `cut` must read stdin only (no file args).
        _ => positional == 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_safe_homelab_docker_and_system_inspection() {
        assert_eq!(classify_ssh_command("docker ps -a", None, false), RiskLevel::AutoReadOnly);
        assert_eq!(
            classify_ssh_command("docker logs --tail 100 nginx | grep -i error | tail -n 20", None, false),
            RiskLevel::AutoReadOnly
        );
        assert_eq!(
            classify_ssh_command("docker compose -f /srv/app/docker-compose.yml ps", None, false),
            RiskLevel::AutoReadOnly
        );
        assert_eq!(
            classify_ssh_command("systemctl status docker", None, false),
            RiskLevel::AutoReadOnly
        );
        assert_eq!(
            classify_ssh_command("systemctl --no-pager -l status docker", None, false),
            RiskLevel::AutoReadOnly
        );
        assert_eq!(
            classify_ssh_command("systemctl --user is-active bookhub", None, false),
            RiskLevel::AutoReadOnly
        );
        assert_eq!(
            classify_ssh_command("systemctl --no-pager restart docker", None, false),
            RiskLevel::ApprovalRequired
        );
        assert_eq!(
            classify_ssh_command("cat /srv/app/docker-compose.yml", None, false),
            RiskLevel::AutoReadOnly
        );
    }

    #[test]
    fn flags_sensitive_reads_and_paths() {
        assert!(is_sensitive_path("/srv/app/.env"));
        assert!(is_sensitive_path("/srv/app/.env.production"));
        assert!(is_sensitive_path("/home/user/.ssh/id_ed25519"));
        assert!(!is_sensitive_path("/srv/app/docker-compose.yml"));

        assert_eq!(classify_ssh_command("docker inspect nginx", None, false), RiskLevel::SensitiveRead);
        assert_eq!(
            classify_ssh_command("docker compose config", None, false),
            RiskLevel::SensitiveRead
        );
        assert_eq!(
            classify_ssh_command("cat /srv/app/.env", None, false),
            RiskLevel::SensitiveRead
        );
        assert_eq!(classify_ssh_command("env", None, false), RiskLevel::SensitiveRead);
        // Relative path resolved against sensitive cwd
        assert_eq!(
            classify_ssh_command("cat config.json", Some("/home/user/.docker"), false),
            RiskLevel::SensitiveRead
        );
        assert_eq!(
            classify_ssh_command("cat config", Some("/home/user/.ssh"), false),
            RiskLevel::SensitiveRead
        );
    }

    #[test]
    fn blocks_command_injection_and_policy_bypasses_from_auto_readonly() {
        assert_eq!(
            classify_ssh_command("docker ps; cat /etc/passwd", None, false),
            RiskLevel::ApprovalRequired
        );
        assert_eq!(
            classify_ssh_command("docker ps && docker restart nginx", None, false),
            RiskLevel::ApprovalRequired
        );
        assert_eq!(
            classify_ssh_command("docker logs $(cat .env)", None, false),
            RiskLevel::ApprovalRequired
        );
        assert_eq!(
            classify_ssh_command("docker ps > /tmp/out.txt", None, false),
            RiskLevel::ApprovalRequired
        );
        assert_eq!(
            classify_ssh_command("docker ps | sh", None, false),
            RiskLevel::ApprovalRequired
        );
        assert_eq!(
            classify_ssh_command("docker ps", None, true),
            RiskLevel::ApprovalRequired
        );
        // Pipe filter file write / file read bypasses
        assert_eq!(
            classify_ssh_command("uname | sort -o /tmp/pwn", None, false),
            RiskLevel::ApprovalRequired
        );
        assert_eq!(
            classify_ssh_command("uname | uniq - /tmp/pwn", None, false),
            RiskLevel::ApprovalRequired
        );
        assert_eq!(
            classify_ssh_command("uname | head -n 999 /home/user/.ssh/id_ed25519", None, false),
            RiskLevel::ApprovalRequired
        );
        assert_eq!(
            classify_ssh_command("uname | grep foo /srv/app/.env", None, false),
            RiskLevel::ApprovalRequired
        );
        assert_eq!(
            classify_ssh_command("uname | jq -Rs . /srv/app/.env", None, false),
            RiskLevel::ApprovalRequired
        );
        // Glob, variable expansion, and recursive grep bypasses
        assert_eq!(
            classify_ssh_command("cat /srv/app/.en?", None, false),
            RiskLevel::ApprovalRequired
        );
        assert_eq!(
            classify_ssh_command("cat /home/user/.ssh/id_ed2551*", None, false),
            RiskLevel::ApprovalRequired
        );
        assert_eq!(
            classify_ssh_command("ls \"$DATABASE_URL\"", None, false),
            RiskLevel::ApprovalRequired
        );
        assert_eq!(
            classify_ssh_command("grep -r . /srv/app", None, false),
            RiskLevel::ApprovalRequired
        );
    }

    #[test]
    fn flags_destructive_commands_as_always_prompt() {
        assert_eq!(
            classify_ssh_command("rm -rf /srv/data", None, false),
            RiskLevel::AlwaysPromptDestructive
        );
        assert_eq!(
            classify_ssh_command("rm -rvf /srv/data", None, false),
            RiskLevel::AlwaysPromptDestructive
        );
        assert_eq!(
            classify_ssh_command("rm --recursive --force /srv/data", None, false),
            RiskLevel::AlwaysPromptDestructive
        );
        assert_eq!(
            classify_ssh_command("docker compose down -v", None, false),
            RiskLevel::AlwaysPromptDestructive
        );
        assert_eq!(
            classify_ssh_command("docker compose down --remove-orphans -v", None, false),
            RiskLevel::AlwaysPromptDestructive
        );
        assert_eq!(
            classify_ssh_command("find /srv/data -delete", None, false),
            RiskLevel::AlwaysPromptDestructive
        );
        assert_eq!(
            classify_ssh_command("sh -c 'r''m -rf /srv/data'", None, false),
            RiskLevel::AlwaysPromptDestructive
        );
        assert_eq!(
            classify_ssh_command("docker system prune -af", None, true),
            RiskLevel::AlwaysPromptDestructive
        );
    }
}
