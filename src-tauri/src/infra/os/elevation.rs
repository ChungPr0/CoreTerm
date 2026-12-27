#[cfg(windows)]
use std::io;

#[cfg(windows)]
use windows_sys::Win32::Foundation::HANDLE;
#[cfg(windows)]
use windows_sys::Win32::Security::{
    GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY,
};
#[cfg(windows)]
use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

#[cfg(windows)]
use super::win_util::OwnedHandle;

#[cfg(windows)]
pub(crate) fn is_process_handle_elevated(process_handle: HANDLE) -> io::Result<bool> {
    unsafe {
        let mut raw_token: HANDLE = std::ptr::null_mut();
        if OpenProcessToken(process_handle, TOKEN_QUERY, &mut raw_token) == 0 {
            return Err(io::Error::last_os_error());
        }
        let token = OwnedHandle(raw_token);
        let mut elevation = TOKEN_ELEVATION { TokenIsElevated: 0 };
        let mut ret_len = 0u32;
        if GetTokenInformation(
            token.0,
            TokenElevation,
            &mut elevation as *mut _ as *mut _,
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut ret_len,
        ) == 0
        {
            return Err(io::Error::last_os_error());
        }
        Ok(elevation.TokenIsElevated != 0)
    }
}

pub fn is_process_elevated() -> bool {
    #[cfg(windows)]
    {
        is_process_handle_elevated(unsafe { GetCurrentProcess() }).unwrap_or(false)
    }

    #[cfg(not(windows))]
    false
}
