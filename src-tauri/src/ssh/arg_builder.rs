use std::ffi::OsString;

use crate::core::error::CoreResult;
use crate::core::net_rules::validate_ssh_endpoint;
use crate::ipc::dto::HostFullConfigDto;

pub fn validate_host_target(config: &HostFullConfigDto) -> CoreResult<(&str, &str)> {
    validate_ssh_endpoint(&config.host, &config.username)
}

pub fn strict_host_key_value(mode: &str) -> &'static str {
    match mode {
        "YES" => "ask",
        "NO" => "no",
        _ => "accept-new",
    }
}

pub fn push_base_target_args(args: &mut Vec<OsString>, config: &HostFullConfigDto) {
    args.push(OsString::from("-p"));
    args.push(OsString::from(config.port.to_string()));
    args.push(OsString::from("-l"));
    args.push(OsString::from(config.username.trim()));
}

pub fn push_key_identity_args(args: &mut Vec<OsString>, key_path: &str) {
    args.push(OsString::from("-i"));
    args.push(OsString::from(key_path.trim()));
    args.push(OsString::from("-o"));
    args.push(OsString::from("IdentitiesOnly=yes"));
}

pub fn push_strict_host_key_arg(args: &mut Vec<OsString>, mode: &str) {
    args.push(OsString::from("-o"));
    args.push(OsString::from(format!(
        "StrictHostKeyChecking={}",
        strict_host_key_value(mode)
    )));
}
