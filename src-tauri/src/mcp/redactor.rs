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

    // 0. Single-line / minified JSON object or array (e.g. `{"host":"db","password":"secret"}`)
    if (trimmed.starts_with('{') || trimmed.starts_with('['))
        && (trimmed.ends_with('}') || trimmed.ends_with(']') || trimmed.ends_with("},") || trimmed.ends_with("],"))
    {
        if let Some(res) = try_redact_json_line(line) {
            return res;
        }
    }

    // 1. JSON string array element like `"POSTGRES_PASSWORD=supersecret",` (from `docker inspect`)
    if let Some(res) = try_redact_quoted_env_item(line) {
        return res;
    }

    // 2. Plain `KEY=value` or `export KEY=value` (from `.env` / `env` / `printenv`)
    if let Some(res) = try_redact_dotenv_line(line) {
        return res;
    }

    // 3. Structured credential files (`/etc/shadow`, `.htpasswd`, `.pgpass`, `.netrc`)
    if let Some(res) = try_redact_credential_file_line(line) {
        return res;
    }

    // 4. JSON / YAML `"password": "secret"` or `password: secret`
    if let Some(res) = try_redact_colon_kv(line) {
        return res;
    }

    // 5. Inline Bearer tokens (case-insensitive)
    if let Some(pos) = line.to_ascii_lowercase().find("bearer ") {
        let prefix = &line[..pos + 7];
        return (format!("{prefix}[REDACTED]"), 1);
    }

    (line.to_string(), 0)
}

fn redact_json_value(val: &mut serde_json::Value, count: &mut usize) {
    match val {
        serde_json::Value::Object(map) => {
            for (k, v) in map.iter_mut() {
                if looks_like_secret_key(k) {
                    if !matches!(v, serde_json::Value::Null) && v != "[REDACTED]" {
                        *v = serde_json::Value::String("[REDACTED]".to_string());
                        *count += 1;
                    }
                } else {
                    redact_json_value(v, count);
                }
            }
        }
        serde_json::Value::Array(arr) => {
            for item in arr.iter_mut() {
                if let serde_json::Value::String(s) = item {
                    if let Some(eq) = s.find('=') {
                        let key = &s[..eq];
                        let val_part = &s[eq + 1..];
                        if !val_part.is_empty() && looks_like_secret_key(key) {
                            *s = format!("{key}=[REDACTED]");
                            *count += 1;
                            continue;
                        }
                    }
                }
                redact_json_value(item, count);
            }
        }
        _ => {}
    }
}

fn try_redact_json_line(line: &str) -> Option<(String, usize)> {
    let trimmed = line.trim();
    let trailing_comma = trimmed.ends_with(',');
    let raw_json = trimmed.strip_suffix(',').unwrap_or(trimmed);
    let mut val: serde_json::Value = serde_json::from_str(raw_json).ok()?;
    let mut count = 0usize;
    redact_json_value(&mut val, &mut count);
    if count == 0 {
        return None;
    }
    let indent_len = line.len() - line.trim_start().len();
    let indent = &line[..indent_len];
    let serialized = serde_json::to_string(&val).ok()?;
    let comma = if trailing_comma { "," } else { "" };
    Some((format!("{indent}{serialized}{comma}"), count))
}

fn try_redact_credential_file_line(line: &str) -> Option<(String, usize)> {
    let trimmed = line.trim();

    // `.netrc` style: `machine foo login bar password secret`
    if trimmed.to_ascii_lowercase().contains("password ") {
        let parts: Vec<&str> = line.split_whitespace().collect();
        if parts.len() >= 2 && parts.iter().any(|p| p.eq_ignore_ascii_case("password")) {
            let mut out = Vec::with_capacity(parts.len());
            let mut count = 0usize;
            let mut redact_next = false;
            for p in parts {
                if redact_next {
                    out.push("[REDACTED]");
                    count += 1;
                    redact_next = false;
                } else {
                    if p.eq_ignore_ascii_case("password") {
                        redact_next = true;
                    }
                    out.push(p);
                }
            }
            if count > 0 {
                let indent_len = line.len() - line.trim_start().len();
                return Some((format!("{}{}", &line[..indent_len], out.join(" ")), count));
            }
        }
    }

    // `/etc/shadow` or `.htpasswd`: `user:$hash...` (second colon field starts with `$` or `{SHA}`)
    if let Some((user, rest)) = trimmed.split_once(':') {
        if !user.is_empty() && !user.contains(char::is_whitespace) {
            let (hash_field, tail) = match rest.split_once(':') {
                Some((h, t)) => (h, Some(t)),
                None => (rest, None),
            };
            if hash_field.starts_with('$') || hash_field.starts_with("{SHA}") {
                let indent_len = line.len() - line.trim_start().len();
                let indent = &line[..indent_len];
                let rebuilt = match tail {
                    Some(t) => format!("{indent}{user}:[REDACTED]:{t}"),
                    None => format!("{indent}{user}:[REDACTED]"),
                };
                return Some((rebuilt, 1));
            }
        }
    }

    // `.pgpass`: 5 colon-separated fields `host:port:db:user:password`
    let fields: Vec<&str> = trimmed.split(':').collect();
    if fields.len() == 5
        && !fields[0].is_empty()
        && !fields[4].is_empty()
        && (fields[1] == "*" || fields[1].chars().all(|c| c.is_ascii_digit()))
    {
        let indent_len = line.len() - line.trim_start().len();
        let indent = &line[..indent_len];
        return Some((
            format!(
                "{indent}{}:{}:{}:{}:[REDACTED]",
                fields[0], fields[1], fields[2], fields[3]
            ),
            1,
        ));
    }

    None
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

    #[test]
    fn redacts_minified_json_and_credential_file_formats() {
        let input = r#"{"host":"db","password":"minified-secret","auth":"dXNlcjpwYXNz"}
root:$6$salt$secrethash:19000:0:99999:7:::
admin:$apr1$xyz$htpasswdhash
db.internal:5432:prod:postgres:pgpass-secret
machine api.example.com login bot password netrc-secret
authorization: bearer lowercase-token-value"#;
        let (out, count) = redact_sensitive_text(input);
        assert!(count >= 7);
        assert!(!out.contains("minified-secret"));
        assert!(!out.contains("dXNlcjpwYXNz"));
        assert!(!out.contains("secrethash"));
        assert!(!out.contains("htpasswdhash"));
        assert!(!out.contains("pgpass-secret"));
        assert!(!out.contains("netrc-secret"));
        assert!(!out.contains("lowercase-token-value"));
        assert!(out.contains("\"host\":\"db\""));
    }
}
