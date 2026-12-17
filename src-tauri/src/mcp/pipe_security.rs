use sha2::{Digest, Sha256};

#[cfg(windows)]
use std::ffi::OsString;
#[cfg(windows)]
use std::os::windows::ffi::OsStringExt;
#[cfg(windows)]
use std::os::windows::io::RawHandle;

#[cfg(windows)]
use windows_sys::Win32::{
    Foundation::{CloseHandle, LocalFree, HANDLE, HLOCAL},
    Security::{
        Authorization::{
            ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW,
        },
        GetTokenInformation, TokenUser, SECURITY_ATTRIBUTES, TOKEN_QUERY, TOKEN_USER,
    },
    System::{
        Pipes::GetNamedPipeClientProcessId,
        Threading::{
            GetCurrentProcess, OpenProcess, OpenProcessToken, QueryFullProcessImageNameW,
            PROCESS_QUERY_LIMITED_INFORMATION,
        },
    },
};

#[cfg(windows)]
const SDDL_REVISION_1: u32 = 1;

/// Returns the current Windows user SID string (e.g. `S-1-5-21-...`), or a fallback on non-Windows.
#[cfg(windows)]
pub fn current_user_sid_string() -> Result<String, String> {
    unsafe {
        let mut token: HANDLE = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
            return Err("OpenProcessToken failed".to_string());
        }
        let mut len: u32 = 0;
        let _ = GetTokenInformation(token, TokenUser, std::ptr::null_mut(), 0, &mut len);
        if len == 0 {
            let _ = CloseHandle(token);
            return Err("GetTokenInformation size query failed".to_string());
        }
        let mut buf = vec![0u8; len as usize];
        let ok = GetTokenInformation(
            token,
            TokenUser,
            buf.as_mut_ptr() as *mut std::ffi::c_void,
            len,
            &mut len,
        );
        let _ = CloseHandle(token);
        if ok == 0 {
            return Err("GetTokenInformation failed".to_string());
        }
        let token_user = &*(buf.as_ptr() as *const TOKEN_USER);
        let mut sid_ptr: *mut u16 = std::ptr::null_mut();
        if ConvertSidToStringSidW(token_user.User.Sid, &mut sid_ptr) == 0 || sid_ptr.is_null() {
            return Err("ConvertSidToStringSidW failed".to_string());
        }
        let mut n = 0usize;
        while *sid_ptr.add(n) != 0 {
            n += 1;
        }
        let slice = std::slice::from_raw_parts(sid_ptr, n);
        let sid_str = OsString::from_wide(slice).to_string_lossy().into_owned();
        let _ = LocalFree(sid_ptr as HLOCAL);
        Ok(sid_str)
    }
}

#[cfg(not(windows))]
pub fn current_user_sid_string() -> Result<String, String> {
    Ok(std::env::var("USER").unwrap_or_else(|_| "local".to_string()))
}

/// Deterministic per-user Named Pipe path (`\\.\pipe\coreterm_mcp_<16-hex-sid-hash>`).
pub fn default_mcp_pipe_name() -> String {
    let sid = current_user_sid_string().unwrap_or_else(|_| "fallback".to_string());
    pipe_name_for_identity(&sid)
}

pub fn pipe_name_for_identity(identity: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(b"coreterm-mcp-v1:");
    hasher.update(identity.as_bytes());
    let digest = hasher.finalize();
    let hex: String = digest.iter().take(8).map(|b| format!("{b:02x}")).collect();
    format!(r"\\.\pipe\coreterm_mcp_{hex}")
}

/// RAII wrapper holding a Windows owner-only `SECURITY_ATTRIBUTES` (`D:P(A;;GA;;;<USER_SID>)`).
#[cfg(windows)]
pub struct OwnerOnlySecurityAttributes {
    sd: *mut std::ffi::c_void,
    pub attrs: SECURITY_ATTRIBUTES,
}

#[cfg(windows)]
impl OwnerOnlySecurityAttributes {
    pub fn new_current_user() -> Result<Self, String> {
        let sid = current_user_sid_string()?;
        let sddl = format!("D:P(A;;GA;;;{sid})");
        let mut wide: Vec<u16> = sddl.encode_utf16().chain(std::iter::once(0)).collect();
        let mut sd: *mut std::ffi::c_void = std::ptr::null_mut();
        unsafe {
            if ConvertStringSecurityDescriptorToSecurityDescriptorW(
                wide.as_mut_ptr(),
                SDDL_REVISION_1,
                &mut sd,
                std::ptr::null_mut(),
            ) == 0
                || sd.is_null()
            {
                return Err("ConvertStringSecurityDescriptorToSecurityDescriptorW failed".to_string());
            }
            let attrs = SECURITY_ATTRIBUTES {
                nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
                lpSecurityDescriptor: sd,
                bInheritHandle: 0,
            };
            Ok(Self { sd, attrs })
        }
    }
}

#[cfg(windows)]
impl Drop for OwnerOnlySecurityAttributes {
    fn drop(&mut self) {
        if !self.sd.is_null() {
            unsafe {
                let _ = LocalFree(self.sd as HLOCAL);
            }
        }
    }
}

#[cfg(windows)]
pub fn pipe_client_pid(raw: RawHandle) -> Option<u32> {
    let mut pid: u32 = 0;
    let ok = unsafe { GetNamedPipeClientProcessId(raw as HANDLE, &mut pid) };
    if ok != 0 && pid != 0 {
        Some(pid)
    } else {
        None
    }
}

#[cfg(windows)]
pub fn resolve_process_name(pid: u32) -> Option<String> {
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return None;
        }
        let mut buf = vec![0u16; 512];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(handle, 0, buf.as_mut_ptr(), &mut len);
        let _ = CloseHandle(handle);
        if ok == 0 || len == 0 {
            return None;
        }
        let path_str = OsString::from_wide(&buf[..len as usize])
            .to_string_lossy()
            .into_owned();
        std::path::Path::new(&path_str)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
    }
}

#[cfg(not(windows))]
pub fn resolve_process_name(_pid: u32) -> Option<String> {
    None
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
        let _sa = OwnerOnlySecurityAttributes::new_current_user().expect("owner dacl");
        let name = resolve_process_name(std::process::id()).expect("self process name");
        assert!(!name.is_empty());
    }
}
