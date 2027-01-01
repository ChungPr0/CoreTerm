use std::collections::HashSet;
use std::ffi::OsString;

use crate::core::defaults::SSH_CONNECT_TIMEOUT_SECS;
use crate::core::error::{CoreError, CoreResult};
use crate::core::net_rules::{normalize_forward_targets, validate_and_normalize_bind_address};
use crate::ipc::dto::HostFullConfigDto;

use super::arg_builder::{
    push_base_target_args, push_key_identity_args, push_strict_host_key_arg, validate_host_target,
};

fn looks_like_windows_drive_path(s: &str) -> bool {
    let bytes = s.as_bytes();
    let drive_part = if bytes.first() == Some(&b'/') {
        &bytes[1..]
    } else {
        bytes
    };
    drive_part.len() >= 2
        && drive_part[0].is_ascii_alphabetic()
        && drive_part[1] == b':'
        && (drive_part.len() == 2 || matches!(drive_part[2], b'/' | b'\\'))
}

fn build_remote_posix_cd_prefix(raw_cwd: &str) -> Option<String> {
    let trimmed = raw_cwd.trim();
    if trimmed.is_empty()
        || trimmed == "~"
        || trimmed.bytes().any(|b| b < 0x20 || b == 0x7f)
        || looks_like_windows_drive_path(trimmed)
    {
        return None;
    }
    if let Some(rest) = trimmed.strip_prefix("~/") {
        if rest.is_empty() {
            return None;
        }
        let escaped = rest.replace('\'', r"'\''");
        return Some(format!("cd -- \"$HOME\"/'{escaped}' 2>/dev/null"));
    }
    if trimmed.starts_with('/') {
        let escaped = trimmed.replace('\'', r"'\''");
        return Some(format!("cd -- '{escaped}' 2>/dev/null"));
    }
    None
}

pub struct SshCommandCompiler;

impl SshCommandCompiler {
    pub fn compile_args(config: &HostFullConfigDto) -> CoreResult<Vec<OsString>> {
        Self::compile_args_with_options(config, &HashSet::new(), None)
    }

    pub fn compile_args_with_skipped_rules(
        config: &HostFullConfigDto,
        skipped_rule_ids: &HashSet<String>,
    ) -> CoreResult<Vec<OsString>> {
        Self::compile_args_with_options(config, skipped_rule_ids, None)
    }

    pub fn compile_args_with_options(
        config: &HostFullConfigDto,
        skipped_rule_ids: &HashSet<String>,
        initial_cwd: Option<&str>,
    ) -> CoreResult<Vec<OsString>> {
        let (host, _) = validate_host_target(config)?;

        let mut args: Vec<OsString> = Vec::with_capacity(32);
        push_base_target_args(&mut args, config);
        args.push(OsString::from("-o"));
        args.push(OsString::from(format!(
            "ConnectTimeout={SSH_CONNECT_TIMEOUT_SECS}"
        )));

        match config.auth_method.as_str() {
            "SSH_KEY" => {
                let key_path = config
                    .private_key_path
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        CoreError::Validation(
                            "SSH_KEY authentication requires a valid private_key_path".to_string(),
                        )
                    })?;

                push_key_identity_args(&mut args, key_path);
                args.push(OsString::from("-o"));
                args.push(OsString::from("PreferredAuthentications=publickey"));
                args.push(OsString::from("-o"));
                args.push(OsString::from("PasswordAuthentication=no"));
                args.push(OsString::from("-o"));
                args.push(OsString::from("KbdInteractiveAuthentication=no"));
            }
            "PASSWORD" => {
                args.push(OsString::from("-o"));
                args.push(OsString::from(
                    "PreferredAuthentications=password,keyboard-interactive",
                ));
                args.push(OsString::from("-o"));
                args.push(OsString::from("PubkeyAuthentication=no"));
            }
            other => {
                return Err(CoreError::Validation(format!(
                    "Unsupported auth_method: {other}"
                )));
            }
        }

        if config.options.server_alive_interval > 0 {
            args.push(OsString::from("-o"));
            args.push(OsString::from(format!(
                "ServerAliveInterval={}",
                config.options.server_alive_interval
            )));
            args.push(OsString::from("-o"));
            args.push(OsString::from(format!(
                "ServerAliveCountMax={}",
                config.options.server_alive_count_max.max(1)
            )));
        }

        if config.options.compression {
            args.push(OsString::from("-C"));
        }

        if config.options.forward_agent {
            args.push(OsString::from("-A"));
        }

        push_strict_host_key_arg(&mut args, &config.options.strict_host_key_checking);

        for pf in config
            .port_forwards
            .iter()
            .filter(|r| r.is_enabled && !skipped_rule_ids.contains(&r.id))
        {
            if pf.bind_port == 0 {
                continue;
            }
            let bind_addr = validate_and_normalize_bind_address(&pf.bind_address)?;
            match pf.forward_type.as_str() {
                "LOCAL" | "REMOTE" => {
                    if pf.target_host.is_some() && pf.target_port.is_some() {
                        let (Some(th), Some(tp)) = normalize_forward_targets(
                            &pf.forward_type,
                            pf.target_host.clone(),
                            pf.target_port,
                        )?
                        else {
                            continue;
                        };
                        let flag = if pf.forward_type == "LOCAL" { "-L" } else { "-R" };
                        args.push(OsString::from(flag));
                        args.push(OsString::from(format!(
                            "{}:{}:{}:{}",
                            bind_addr, pf.bind_port, th, tp
                        )));
                    }
                }
                "DYNAMIC" => {
                    args.push(OsString::from("-D"));
                    args.push(OsString::from(format!("{}:{}", bind_addr, pf.bind_port)));
                }
                _ => {}
            }
        }

        let cd_prefix = initial_cwd.and_then(build_remote_posix_cd_prefix);
        let startup_cmd = config
            .options
            .startup_command
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());

        match (cd_prefix, startup_cmd) {
            (Some(cd), Some(cmd)) => {
                args.push(OsString::from("-t"));
                args.push(OsString::from("--"));
                args.push(OsString::from(host));
                args.push(OsString::from(format!(
                    "{cd}; {cmd}; exec ${{SHELL:-/bin/sh}} -l"
                )));
            }
            (Some(cd), None) => {
                args.push(OsString::from("-t"));
                args.push(OsString::from("--"));
                args.push(OsString::from(host));
                args.push(OsString::from(format!(
                    "{cd}; exec ${{SHELL:-/bin/sh}} -l"
                )));
            }
            (None, Some(cmd)) => {
                args.push(OsString::from("-t"));
                args.push(OsString::from("--"));
                args.push(OsString::from(host));
                args.push(OsString::from(format!(
                    "{cmd}; exec ${{SHELL:-/bin/sh}} -l"
                )));
            }
            (None, None) => {
                args.push(OsString::from("--"));
                args.push(OsString::from(host));
            }
        }

        Ok(args)
    }

    pub fn format_cli_preview(args: &[OsString]) -> String {
        let mut parts = Vec::with_capacity(args.len() + 1);
        parts.push(if cfg!(windows) { "ssh.exe" } else { "ssh" }.to_string());
        for raw in args {
            let s = raw.to_string_lossy();
            if s.contains([' ', ';', '$']) {
                parts.push(format!("\"{s}\""));
            } else {
                parts.push(s.into_owned());
            }
        }
        parts.join(" ")
    }
}

#[cfg(test)]
#[path = "compiler_tests.rs"]
mod tests;
