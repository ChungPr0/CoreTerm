use std::path::Path;

use zeroize::Zeroizing;

use crate::core::error::{CoreError, CoreResult};
use crate::core::net_rules::{
    normalize_forward_targets, port_forwards_conflict, validate_and_normalize_bind_address,
    validate_ssh_endpoint,
};
use crate::infra::db::key_repo;
use crate::infra::os::restrict_private_key_acl;
use crate::infra::security::SecretVault;
use crate::ipc::dto::SavePortForwardDto;
use crate::keys::normalize_key_path_input;

pub(super) enum PendingVaultOp {
    None,
    Store {
        ref_id: String,
        secret: Zeroizing<String>,
    },
    Delete(String),
}

pub(super) fn validate_host_fields(
    alias: &str,
    host: &str,
    port: u16,
    username: &str,
    auth_method: &str,
) -> CoreResult<()> {
    if alias.trim().is_empty() {
        return Err(CoreError::Validation("Alias cannot be empty".to_string()));
    }
    validate_ssh_endpoint(host, username)?;
    if port == 0 {
        return Err(CoreError::Validation(
            "Port must be between 1 and 65535".to_string(),
        ));
    }
    if auth_method != "SSH_KEY" && auth_method != "PASSWORD" {
        return Err(CoreError::Validation(format!(
            "Invalid auth_method '{auth_method}'"
        )));
    }
    Ok(())
}

pub(super) fn validate_port_forwards(rules: &[SavePortForwardDto]) -> CoreResult<()> {
    for rule in rules {
        if rule.bind_port == 0 {
            return Err(CoreError::Validation(
                "Bind port must be between 1 and 65535".to_string(),
            ));
        }
        validate_and_normalize_bind_address(&rule.bind_address)?;
        normalize_forward_targets(
            &rule.forward_type,
            rule.target_host.clone(),
            rule.target_port,
        )?;
    }

    let enabled: Vec<&SavePortForwardDto> = rules.iter().filter(|r| r.is_enabled).collect();
    for i in 0..enabled.len() {
        for j in (i + 1)..enabled.len() {
            let a = enabled[i];
            let b = enabled[j];
            if let Some(side) = port_forwards_conflict(
                &a.forward_type,
                &a.bind_address,
                a.bind_port,
                &b.forward_type,
                &b.bind_address,
                b.bind_port,
            ) {
                return Err(CoreError::Validation(format!(
                    "Duplicate {side} listening port {} between rules '{}' and '{}'",
                    a.bind_port, a.label, b.label
                )));
            }
        }
    }

    Ok(())
}

/// Resolves key binding without auto-importing raw paths into `ssh_keys`.
pub(super) fn resolve_host_key_binding(
    conn: &rusqlite::Connection,
    auth_method: &str,
    ssh_key_id: Option<&str>,
    private_key_path: Option<&str>,
) -> CoreResult<(Option<String>, Option<String>)> {
    if auth_method != "SSH_KEY" {
        return Ok((None, None));
    }

    if let Some(id) = ssh_key_id.map(str::trim).filter(|s| !s.is_empty()) {
        if !key_repo::exists(conn, id)? {
            return Err(CoreError::NotFound(format!(
                "SSH key not found in Vault: {id}"
            )));
        }
        return Ok((Some(id.to_string()), None));
    }

    let clean_path = private_key_path
        .map(normalize_key_path_input)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            CoreError::Validation(
                "SSH Key authentication requires selecting a key or providing a Key Path."
                    .to_string(),
            )
        })?;

    let key_path = Path::new(&clean_path);
    if key_path.exists() {
        let _ = restrict_private_key_acl(key_path);
    }

    Ok((None, Some(clean_path)))
}

pub(super) fn plan_password_binding(
    host_id: &str,
    auth_method: &str,
    password_mode: Option<&str>,
    password: Option<&str>,
    existing_secret_ref: Option<String>,
) -> CoreResult<(String, Option<String>, PendingVaultOp)> {
    if auth_method != "PASSWORD" {
        return Ok((
            "NONE".to_string(),
            None,
            existing_secret_ref
                .map(PendingVaultOp::Delete)
                .unwrap_or(PendingVaultOp::None),
        ));
    }
    let mode = password_mode.unwrap_or("PROMPT_EVERY_TIME");
    if mode == "SAVED" {
        if let Some(pw) = password.filter(|p| !p.is_empty()) {
            let ref_id = SecretVault::host_password_ref(host_id);
            return Ok((
                "SAVED".to_string(),
                Some(ref_id.clone()),
                PendingVaultOp::Store {
                    ref_id,
                    secret: Zeroizing::new(pw.to_string()),
                },
            ));
        }
        if existing_secret_ref.is_some() {
            return Ok(("SAVED".to_string(), existing_secret_ref, PendingVaultOp::None));
        }
        return Err(CoreError::Validation("Password is required".to_string()));
    }
    let next_mode = if mode == "NONE" {
        "NONE"
    } else {
        "PROMPT_EVERY_TIME"
    };
    if let Some(old_ref) = existing_secret_ref {
        return Ok((
            next_mode.to_string(),
            None,
            PendingVaultOp::Delete(old_ref),
        ));
    }
    Ok((next_mode.to_string(), None, PendingVaultOp::None))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_port_forwards_and_detects_conflicts() {
        assert!(validate_port_forwards(&[SavePortForwardDto {
            id: None,
            label: "Zero".to_string(),
            forward_type: "LOCAL".to_string(),
            bind_address: "127.0.0.1".to_string(),
            bind_port: 0,
            target_host: Some("localhost".to_string()),
            target_port: Some(80),
            is_enabled: true,
        }])
        .is_err());

        assert!(validate_port_forwards(&[SavePortForwardDto {
            id: None,
            label: "Bad IP".to_string(),
            forward_type: "LOCAL".to_string(),
            bind_address: "-bad-ip;echo".to_string(),
            bind_port: 8080,
            target_host: Some("localhost".to_string()),
            target_port: Some(80),
            is_enabled: true,
        }])
        .is_err());

        let dup = validate_port_forwards(&[
            SavePortForwardDto {
                id: None,
                label: "App 1".to_string(),
                forward_type: "LOCAL".to_string(),
                bind_address: "127.0.0.1".to_string(),
                bind_port: 8080,
                target_host: Some("localhost".to_string()),
                target_port: Some(80),
                is_enabled: true,
            },
            SavePortForwardDto {
                id: None,
                label: "App 2".to_string(),
                forward_type: "DYNAMIC".to_string(),
                bind_address: "localhost".to_string(),
                bind_port: 8080,
                target_host: None,
                target_port: None,
                is_enabled: true,
            },
        ]);
        assert!(dup
            .unwrap_err()
            .to_string()
            .contains("Duplicate local listening port 8080"));

        assert!(validate_port_forwards(&[
            SavePortForwardDto {
                id: None,
                label: "App 1".to_string(),
                forward_type: "LOCAL".to_string(),
                bind_address: "127.0.0.1".to_string(),
                bind_port: 8080,
                target_host: Some("localhost".to_string()),
                target_port: Some(80),
                is_enabled: true,
            },
            SavePortForwardDto {
                id: None,
                label: "App 2 Disabled".to_string(),
                forward_type: "LOCAL".to_string(),
                bind_address: "127.0.0.1".to_string(),
                bind_port: 8080,
                target_host: Some("localhost".to_string()),
                target_port: Some(8081),
                is_enabled: false,
            },
        ])
        .is_ok());
    }
}
