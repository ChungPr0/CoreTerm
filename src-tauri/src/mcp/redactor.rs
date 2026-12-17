//! Redacts secret values from `.env`, JSON/YAML configs, `docker inspect`, and PEM keys
//! while keeping variable names and structure intact for AI debugging.

const SECRET_KEY_HINTS: &[&str] = &[
    "PASS",
    "PWD",
    "SECRET",
    "TOKEN",
    "API_KEY",
    "APIKEY",
    "ACCESS_KEY",
    "PRIVATE_KEY",
    "AUTH",
    "CREDENTIAL",
    "COOKIE",
    "SESSION_KEY",
    "SIGNING_KEY",
    "JWT",
    "DSN",
    "DATABASE_URL",
    "REDIS_URL",
    "CONN_STR",
    "CONNECTION_STRING",
];

fn looks_like_secret_key(key: &str) -> bool {
    let upper = key.trim().trim_matches('"').trim_matches('\'').to_ascii_uppercase();
    if upper.is_empty() {
        return false;
    }
    if upper.ends_with("_KEY") {
        return true;
    }
    SECRET_KEY_HINTS.iter().any(|hint| upper.contains(hint))
}

/// Redacts sensitive values in `input` and returns `(redacted_text, redaction_count)`.
pub fn redact_sensitive_text(input: &str) -> (String, usize) {
    let mut out = String::with_capacity(input.len());
    let mut count = 0usize;
    let mut in_pem_block = false;

    for (idx, line) in input.split('\n').enumerate() {
        if idx > 0 {
            out.push('\n');
        }
        let clean_line = line.trim_end_matches('\r');
        let had_cr = line.ends_with('\r');

        if in_pem_block {
            if clean_line.contains("-----END ") && clean_line.contains("PRIVATE KEY-----") {
                in_pem_block = false;
                out.push_str(clean_line);
            } else {
                out.push_str("[REDACTED_PRIVATE_KEY_LINE]");
                count += 1;
            }
            if had_cr {
                out.push('\r');
            }
            continue;
        }

        if clean_line.contains("-----BEGIN ") && clean_line.contains("PRIVATE KEY-----") {
            in_pem_block = true;
            out.push_str(clean_line);
            if had_cr {
                out.push('\r');
            }
            continue;
        }

        let (redacted_line, line_count) = redact_single_line(clean_line);
        count += line_count;
        out.push_str(&redacted_line);
        if had_cr {
            out.push('\r');
        }
    }

    (out, count)
}

fn redact_single_line(line: &str) -> (String, usize) {
    let trimmed = line.trim();
    if trimmed.is_empty() || trimmed.starts_with('#') {
        return (line.to_string(), 0);
    }

    // 1. JSON string array element like `"POSTGRES_PASSWORD=supersecret",` (from `docker inspect`)
    if let Some(res) = try_redact_quoted_env_item(line) {
        return res;
    }

    // 2. Plain `KEY=value` or `export KEY=value` (from `.env` / `env` / `printenv`)
    if let Some(res) = try_redact_dotenv_line(line) {
        return res;
    }

    // 3. JSON / YAML `"password": "secret"` or `password: secret`
    if let Some(res) = try_redact_colon_kv(line) {
        return res;
    }

    // 4. Inline Bearer tokens
    if let Some(pos) = line.find("Bearer ") {
        let prefix = &line[..pos + 7];
        return (format!("{prefix}[REDACTED]"), 1);
    }

    (line.to_string(), 0)
}

fn try_redact_quoted_env_item(line: &str) -> Option<(String, usize)> {
    let trimmed = line.trim();
    if !trimmed.starts_with('"') {
        return None;
    }
    let trailing_comma = trimmed.ends_with(',');
    let inner = trimmed
        .strip_suffix(',')
        .unwrap_or(trimmed)
        .strip_prefix('"')?
        .strip_suffix('"')?;
    let eq = inner.find('=')?;
    let key = &inner[..eq];
    let val = &inner[eq + 1..];
    if val.is_empty() || !looks_like_secret_key(key) {
        return None;
    }
    let indent_len = line.len() - line.trim_start().len();
    let indent = &line[..indent_len];
    let comma = if trailing_comma { "," } else { "" };
    Some((format!("{indent}\"{key}=[REDACTED]\"{comma}"), 1))
}

fn try_redact_dotenv_line(line: &str) -> Option<(String, usize)> {
    let indent_len = line.len() - line.trim_start().len();
    let indent = &line[..indent_len];
    let rest = &line[indent_len..];
    let (export_prefix, body) = if let Some(after) = rest.strip_prefix("export ") {
        ("export ", after)
    } else {
        ("", rest)
    };
    let eq = body.find('=')?;
    let key = body[..eq].trim();
    if key.is_empty() || key.contains(char::is_whitespace) || key.contains(':') {
        return None;
    }
    let val = body[eq + 1..].trim();
    if val.is_empty() || !looks_like_secret_key(key) {
        return None;
    }
    Some((format!("{indent}{export_prefix}{key}=[REDACTED]"), 1))
}

fn try_redact_colon_kv(line: &str) -> Option<(String, usize)> {
    let colon = line.find(':')?;
    let key_part = &line[..colon];
    let val_part = line[colon + 1..].trim();
    if val_part.is_empty() || val_part == "{" || val_part == "[" || val_part == "null" {
        return None;
    }
    let clean_key = key_part.trim().trim_start_matches('-').trim();
    if !looks_like_secret_key(clean_key) {
        return None;
    }
    let trailing_comma = val_part.ends_with(',');
    let is_json_quoted = val_part.starts_with('"');
    let comma = if trailing_comma { "," } else { "" };
    if is_json_quoted {
        Some((format!("{key_part}: \"[REDACTED]\"{comma}"), 1))
    } else {
        Some((format!("{key_part}: [REDACTED]{comma}"), 1))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_dotenv_while_preserving_non_secret_vars() {
        let input = "\
PORT=8080
NODE_ENV=production
POSTGRES_PASSWORD=my-super-secret
export CF_API_TOKEN=abc123xyz
";
        let (out, count) = redact_sensitive_text(input);
        assert_eq!(count, 2);
        assert!(out.contains("PORT=8080"));
        assert!(out.contains("NODE_ENV=production"));
        assert!(out.contains("POSTGRES_PASSWORD=[REDACTED]"));
        assert!(out.contains("export CF_API_TOKEN=[REDACTED]"));
        assert!(!out.contains("my-super-secret"));
        assert!(!out.contains("abc123xyz"));
    }

    #[test]
    fn redacts_docker_inspect_env_and_pem_blocks() {
        let input = r#"{
  "Env": [
    "PATH=/usr/local/bin",
    "JWT_SECRET=top-secret-jwt",
    "DATABASE_URL=postgres://user:pass@db/app"
  ],
  "password": "inline-password"
}
-----BEGIN OPENSSH PRIVATE KEY-----
b3BlbnNzaC1rZXktdjEAAAAA
-----END OPENSSH PRIVATE KEY-----"#;
        let (out, count) = redact_sensitive_text(input);
        assert!(count >= 4);
        assert!(out.contains("\"PATH=/usr/local/bin\""));
        assert!(out.contains("\"JWT_SECRET=[REDACTED]\","));
        assert!(out.contains("\"DATABASE_URL=[REDACTED]\""));
        assert!(out.contains("\"password\": \"[REDACTED]\""));
        assert!(out.contains("[REDACTED_PRIVATE_KEY_LINE]"));
        assert!(!out.contains("top-secret-jwt"));
        assert!(!out.contains("b3BlbnNzaC1rZXktdjEAAAAA"));
    }
}
