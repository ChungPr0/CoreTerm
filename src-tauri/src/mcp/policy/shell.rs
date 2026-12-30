pub(super) fn is_destructive_command(cmd: &str) -> bool {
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
        "format-volume",
        "clear-disk",
        "stop-computer",
        "restart-computer",
        "reg delete",
        "diskpart",
    ];
    if patterns.iter().any(|p| normalized.contains(p)) {
        return true;
    }

    // Catch reordered/combined flags or nested `-c` shells (e.g. `rm -rvf`, `sh -c 'r''m -rf /'`).
    for seg in split_loose_commands(cmd) {
        let Some(tokens) = shell_tokenize(&seg) else {
            continue;
        };
        if tokens.is_empty() {
            continue;
        }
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
        let bin = bin_tok
            .rsplit('/')
            .next()
            .unwrap_or(bin_tok)
            .to_ascii_lowercase();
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
        } else if bin == "remove-item" || bin == "ri" {
            let has_recursive = args.iter().any(|a| {
                let low = a.to_ascii_lowercase();
                low == "-r" || low.starts_with("-rec")
            });
            if has_recursive {
                return true;
            }
        } else if bin == "rd" || bin == "rmdir" || bin == "del" || bin == "erase" {
            let has_recursive = args.iter().any(|a| {
                let low = a.to_ascii_lowercase();
                low == "/s" || low == "-r" || low.starts_with("-rec")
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

pub(super) fn is_session_exit_command(cmd: &str) -> bool {
    if cmd.contains('\x04') {
        return true;
    }
    for seg in split_loose_commands(cmd) {
        let Some(tokens) = shell_tokenize(&seg) else {
            continue;
        };
        let Some(first) = tokens.first() else {
            continue;
        };
        let bin = first
            .rsplit(['/', '\\'])
            .next()
            .unwrap_or(first)
            .to_ascii_lowercase();
        if matches!(bin.as_str(), "exit" | "logout") {
            return true;
        }
    }
    false
}

pub(super) fn split_loose_commands(input: &str) -> Vec<String> {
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

/// Splits on unquoted `|`, returning `None` if chaining, redirection, globs, or expansion appear.
pub(super) fn split_safe_pipeline(input: &str) -> Option<Vec<String>> {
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

pub(super) fn shell_tokenize(segment: &str) -> Option<Vec<String>> {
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

pub(super) fn is_grep_recursive_or_file_flag(arg: &str) -> bool {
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
        return arg[1..]
            .chars()
            .any(|c| matches!(c, 'r' | 'R' | 'f' | 'd'));
    }
    false
}

/// Ensures downstream pipe filters only transform stdin->stdout without file I/O flags or path args.
pub(super) fn is_safe_pipe_filter(tokens: &[String]) -> bool {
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
            positional += args.len() - (i + 1);
            break;
        }
        if a.starts_with('-') && a.len() > 1 {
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

            let takes_value = match bin {
                "grep" | "egrep" | "fgrep" => {
                    if a == "-e" || a == "--regexp" {
                        grep_has_explicit_pattern = true;
                        true
                    } else {
                        if a.starts_with("--regexp=") {
                            grep_has_explicit_pattern = true;
                        }
                        matches!(
                            a,
                            "-m"
                                | "-A"
                                | "-B"
                                | "-C"
                                | "--max-count"
                                | "--after-context"
                                | "--before-context"
                                | "--context"
                        )
                    }
                }
                "head" | "tail" => matches!(a, "-n" | "-c" | "--lines" | "--bytes"),
                "cut" => matches!(
                    a,
                    "-d" | "-f" | "-b" | "-c" | "--delimiter" | "--fields" | "--bytes" | "--characters"
                ),
                "sort" => matches!(
                    a,
                    "-k" | "-t" | "-S" | "--key" | "--field-separator" | "--buffer-size"
                ),
                "uniq" => matches!(
                    a,
                    "-f" | "-s" | "-w" | "--skip-fields" | "--skip-chars" | "--check-chars"
                ),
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
        _ => positional == 0,
    }
}
