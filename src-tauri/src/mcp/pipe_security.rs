use sha2::{Digest, Sha256};

#[cfg(windows)]
use std::os::windows::io::RawHandle;

pub use crate::infra::os::{current_user_sid_string, resolve_process_name};
#[cfg(windows)]
use crate::infra::os::win_pipe::SddlSecurityAttributes;
use crate::infra::security::hex_encode_lower;

pub fn default_mcp_pipe_name() -> String {
    let sid = current_user_sid_string().unwrap_or_else(|_| "fallback".to_string());
    pipe_name_for_identity(&sid)
}

pub fn pipe_name_for_identity(identity: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(b"coreterm-mcp-v1:");
    hasher.update(identity.as_bytes());
    let digest = hasher.finalize();
    format!(r"\\.\pipe\coreterm_mcp_{}", hex_encode_lower(&digest[..8]))
}

#[cfg(windows)]
pub fn new_current_user_pipe_sddl() -> Result<SddlSecurityAttributes, String> {
    let sid = current_user_sid_string()?;
    SddlSecurityAttributes::from_sddl(&format!("D:P(A;;GA;;;{sid})"))
}

#[cfg(windows)]
pub fn pipe_client_pid(raw: RawHandle) -> Option<u32> {
    crate::infra::os::win_pipe::pipe_client_pid(
        raw as windows_sys::Win32::Foundation::HANDLE,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pipe_name_is_deterministic_and_scoped() {
        let a = pipe_name_for_identity("S-1-5-21-1000");
        let b = pipe_name_for_identity("S-1-5-21-1000");
        let c = pipe_name_for_identity("S-1-5-21-2000");
        assert_eq!(a, b);
        assert_ne!(a, c);
        assert!(a.starts_with(r"\\.\pipe\coreterm_mcp_"));
    }

    #[cfg(windows)]
    #[test]
    fn resolves_current_user_sid_and_owner_dacl() {
        let sid = current_user_sid_string().expect("current user sid");
        assert!(sid.starts_with("S-1-"));
        let _sa = new_current_user_pipe_sddl().expect("owner dacl");
        let name = resolve_process_name(std::process::id()).expect("self process name");
        assert!(!name.is_empty());
    }
}
