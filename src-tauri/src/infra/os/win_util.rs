#[cfg(windows)]
use std::ffi::{c_void, OsStr, OsString};
#[cfg(windows)]
use std::os::windows::ffi::{OsStrExt, OsStringExt};
#[cfg(windows)]
use std::path::PathBuf;

#[cfg(windows)]
use windows_sys::Win32::{
    Foundation::{CloseHandle, LocalFree, HANDLE, HLOCAL, INVALID_HANDLE_VALUE},
    Security::{
        Authorization::ConvertSidToStringSidW, GetTokenInformation, TokenUser, TOKEN_QUERY,
        TOKEN_USER,
    },
    System::Threading::{
        GetCurrentProcess, OpenProcess, OpenProcessToken, QueryFullProcessImageNameW,
        PROCESS_QUERY_LIMITED_INFORMATION,
    },
};

#[cfg(windows)]
use crate::core::error::{CoreError, CoreResult};

#[cfg(windows)]
pub struct OwnedHandle(pub HANDLE);

#[cfg(windows)]
unsafe impl Send for OwnedHandle {}
#[cfg(windows)]
unsafe impl Sync for OwnedHandle {}

#[cfg(windows)]
impl Drop for OwnedHandle {
    fn drop(&mut self) {
        if !self.0.is_null() && self.0 != INVALID_HANDLE_VALUE {
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }
}

#[cfg(windows)]
pub fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

#[cfg(windows)]
pub fn os_to_wide_null(s: &OsStr) -> CoreResult<Vec<u16>> {
    let wide: Vec<u16> = s.encode_wide().chain(std::iter::once(0)).collect();
    if wide[..wide.len() - 1].contains(&0) {
        return Err(CoreError::Validation(
            "Path cannot contain NUL bytes".to_string(),
        ));
    }
    Ok(wide)
}

#[cfg(windows)]
pub(crate) unsafe fn pwstr_to_os_string(ptr: *const u16) -> OsString {
    if ptr.is_null() {
        return OsString::new();
    }
    let mut len = 0usize;
    while *ptr.add(len) != 0 {
        len += 1;
    }
    OsString::from_wide(std::slice::from_raw_parts(ptr, len))
}

#[cfg(windows)]
pub fn query_current_token_user() -> CoreResult<Vec<u8>> {
    unsafe {
        let mut raw_token: HANDLE = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut raw_token) == 0 {
            return Err(CoreError::Os("OpenProcessToken failed".to_string()));
        }
        let token = OwnedHandle(raw_token);

        let mut return_len: u32 = 0;
        let _ = GetTokenInformation(token.0, TokenUser, std::ptr::null_mut(), 0, &mut return_len);
        if return_len == 0 {
            return Err(CoreError::Os(
                "GetTokenInformation size query failed".to_string(),
            ));
        }

        let mut buf = vec![0u8; return_len as usize];
        if GetTokenInformation(
            token.0,
            TokenUser,
            buf.as_mut_ptr() as *mut c_void,
            return_len,
            &mut return_len,
        ) == 0
        {
            return Err(CoreError::Os("GetTokenInformation failed".to_string()));
        }
        Ok(buf)
    }
}

#[cfg(windows)]
pub fn current_user_sid_string() -> Result<String, String> {
    let buf = query_current_token_user().map_err(|e| e.to_string())?;
    unsafe {
        let token_user = &*(buf.as_ptr() as *const TOKEN_USER);
        let mut sid_ptr: *mut u16 = std::ptr::null_mut();
        if ConvertSidToStringSidW(token_user.User.Sid, &mut sid_ptr) == 0 || sid_ptr.is_null() {
            return Err("ConvertSidToStringSidW failed".to_string());
        }
        let sid_str = pwstr_to_os_string(sid_ptr).to_string_lossy().into_owned();
        let _ = LocalFree(sid_ptr as HLOCAL);
        Ok(sid_str)
    }
}

#[cfg(not(windows))]
pub fn current_user_sid_string() -> Result<String, String> {
    Ok(std::env::var("USER").unwrap_or_else(|_| "local".to_string()))
}

#[cfg(windows)]
pub fn resolve_process_name(pid: u32) -> Option<String> {
    unsafe {
        let raw = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if raw.is_null() {
            return None;
        }
        let handle = OwnedHandle(raw);
        let mut buf = vec![0u16; 512];
        let mut len = buf.len() as u32;
        if QueryFullProcessImageNameW(handle.0, 0, buf.as_mut_ptr(), &mut len) == 0 || len == 0 {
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

#[cfg(windows)]
pub fn resolve_registered_exe_path(target_label: &str) -> Result<PathBuf, String> {
    #[allow(unused_mut)]
    let mut exe =
        std::env::current_exe().map_err(|e| format!("Failed to get current executable path: {e}"))?;

    #[cfg(debug_assertions)]
    {
        // Debug binaries depend on the Vite dev server (localhost:1420); register sibling release binary instead.
        if let Some(parent) = exe.parent() {
            if parent.ends_with("debug") {
                if let Some(rel_dir) = parent.parent().map(|p| p.join("release")) {
                    let rel_exe = rel_dir.join("coreterm.exe");
                    if rel_exe.exists() {
                        exe = rel_exe;
                    } else {
                        return Err(format!(
                            "Cannot register debug executable to {target_label} because it requires the Vite dev server (localhost:1420). Please build release first (npm run build && npm run tauri build)."
                        ));
                    }
                }
            }
        }
    }

    let _ = target_label;
    Ok(exe)
}
