use std::ffi::c_void;
use std::fs::File;
use std::io::{self, Read, Write};
use std::os::windows::io::FromRawHandle;
use std::time::Duration;

use windows_sys::Win32::Foundation::{
    GetLastError, LocalFree, ERROR_BROKEN_PIPE, ERROR_IO_PENDING, ERROR_NO_DATA, ERROR_PIPE_BUSY,
    ERROR_PIPE_CONNECTED, HANDLE, HLOCAL, INVALID_HANDLE_VALUE, WAIT_OBJECT_0,
};
use windows_sys::Win32::Security::Authorization::ConvertStringSecurityDescriptorToSecurityDescriptorW;
use windows_sys::Win32::Security::SECURITY_ATTRIBUTES;
use windows_sys::Win32::Storage::FileSystem::{
    CreateFileW, FlushFileBuffers, ReadFile, WriteFile, FILE_ATTRIBUTE_NORMAL,
    FILE_FLAG_FIRST_PIPE_INSTANCE, FILE_FLAG_OVERLAPPED, OPEN_EXISTING, SECURITY_ANONYMOUS,
    SECURITY_SQOS_PRESENT,
};
use windows_sys::Win32::System::IO::{CancelIoEx, GetOverlappedResult, OVERLAPPED};
use windows_sys::Win32::System::Pipes::{
    ConnectNamedPipe, CreateNamedPipeW, DisconnectNamedPipe, GetNamedPipeClientProcessId,
    GetNamedPipeServerProcessId, PIPE_READMODE_BYTE, PIPE_REJECT_REMOTE_CLIENTS, PIPE_TYPE_BYTE,
    PIPE_WAIT,
};
use windows_sys::Win32::System::Threading::{
    CreateEventW, WaitForMultipleObjects, WaitForSingleObject,
};

use super::win_util::{to_wide_null, OwnedHandle};

const SDDL_REVISION_1: u32 = 1;

pub struct SddlSecurityAttributes {
    sd: *mut c_void,
    pub attrs: SECURITY_ATTRIBUTES,
}

impl SddlSecurityAttributes {
    pub fn from_sddl(sddl: &str) -> Result<Self, String> {
        let wide_sddl = to_wide_null(sddl);
        let mut sd: *mut c_void = std::ptr::null_mut();
        unsafe {
            let ok = ConvertStringSecurityDescriptorToSecurityDescriptorW(
                wide_sddl.as_ptr(),
                SDDL_REVISION_1,
                &mut sd,
                std::ptr::null_mut(),
            );
            if ok == 0 || sd.is_null() {
                return Err(format!(
                    "ConvertStringSecurityDescriptorToSecurityDescriptorW failed: {}",
                    io::Error::last_os_error()
                ));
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

impl Drop for SddlSecurityAttributes {
    fn drop(&mut self) {
        if !self.sd.is_null() {
            unsafe {
                let _ = LocalFree(self.sd as HLOCAL);
            }
        }
    }
}

pub fn create_named_pipe_with_sddl(
    name: &str,
    open_mode: u32,
    buf_size: u32,
    sddl: &str,
) -> Result<OwnedHandle, String> {
    let wide_name = to_wide_null(name);
    let sa = SddlSecurityAttributes::from_sddl(sddl)?;
    unsafe {
        let handle = CreateNamedPipeW(
            wide_name.as_ptr(),
            open_mode | FILE_FLAG_OVERLAPPED | FILE_FLAG_FIRST_PIPE_INSTANCE,
            PIPE_TYPE_BYTE | PIPE_READMODE_BYTE | PIPE_WAIT | PIPE_REJECT_REMOTE_CLIENTS,
            1,
            buf_size,
            buf_size,
            0,
            &sa.attrs,
        );
        if handle.is_null() || handle == INVALID_HANDLE_VALUE {
            return Err(format!(
                "CreateNamedPipeW failed for {name}: {}",
                io::Error::last_os_error()
            ));
        }
        Ok(OwnedHandle(handle))
    }
}

pub struct OverlappedPipe {
    handle: OwnedHandle,
}

impl OverlappedPipe {
    pub fn from_handle(handle: OwnedHandle) -> Self {
        Self { handle }
    }

    pub fn raw_handle(&self) -> HANDLE {
        self.handle.0
    }

    pub fn read_some(&self, buf: &mut [u8]) -> io::Result<usize> {
        unsafe {
            let event = CreateEventW(std::ptr::null(), 1, 0, std::ptr::null());
            if event.is_null() {
                return Err(io::Error::last_os_error());
            }
            let _ev_guard = OwnedHandle(event);

            let mut ov: Box<OVERLAPPED> = Box::new(std::mem::zeroed());
            ov.hEvent = event;

            let mut read_bytes = 0u32;
            let ok = ReadFile(
                self.handle.0,
                buf.as_mut_ptr(),
                buf.len() as u32,
                &mut read_bytes,
                &mut *ov,
            );
            if ok == 0 {
                let err = GetLastError();
                if err == ERROR_BROKEN_PIPE || err == ERROR_NO_DATA {
                    return Ok(0);
                }
                if err != ERROR_IO_PENDING {
                    return Err(io::Error::from_raw_os_error(err as i32));
                }
                let res = GetOverlappedResult(self.handle.0, &*ov, &mut read_bytes, 1);
                if res == 0 {
                    let res_err = GetLastError();
                    if res_err == ERROR_BROKEN_PIPE || res_err == ERROR_NO_DATA {
                        return Ok(0);
                    }
                    return Err(io::Error::from_raw_os_error(res_err as i32));
                }
            }
            Ok(read_bytes as usize)
        }
    }

    pub fn write_some(&self, buf: &[u8]) -> io::Result<usize> {
        unsafe {
            let event = CreateEventW(std::ptr::null(), 1, 0, std::ptr::null());
            if event.is_null() {
                return Err(io::Error::last_os_error());
            }
            let _ev_guard = OwnedHandle(event);

            let mut ov: Box<OVERLAPPED> = Box::new(std::mem::zeroed());
            ov.hEvent = event;

            let mut written = 0u32;
            let ok = WriteFile(
                self.handle.0,
                buf.as_ptr(),
                buf.len() as u32,
                &mut written,
                &mut *ov,
            );
            if ok == 0 {
                let err = GetLastError();
                if err != ERROR_IO_PENDING {
                    return Err(io::Error::from_raw_os_error(err as i32));
                }
                let res = GetOverlappedResult(self.handle.0, &*ov, &mut written, 1);
                if res == 0 {
                    return Err(io::Error::from_raw_os_error(GetLastError() as i32));
                }
            }
            Ok(written as usize)
        }
    }

    pub fn cancel(&self) {
        unsafe {
            let _ = CancelIoEx(self.handle.0, std::ptr::null());
        }
    }

    pub fn flush_buffers(&self) {
        unsafe {
            let _ = FlushFileBuffers(self.handle.0);
        }
    }

    pub fn disconnect(&self) {
        unsafe {
            let _ = DisconnectNamedPipe(self.handle.0);
        }
    }
}

impl Read for &OverlappedPipe {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        self.read_some(buf)
    }
}

impl Write for &OverlappedPipe {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.write_some(buf)
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PipeConnectWait {
    Connected,
    ExtraSignaled,
    TimedOut,
}

/// Keeps heap OVERLAPPED alive until ConnectNamedPipe finishes or is deterministically cancelled.
pub struct PendingPipeConnect {
    pipe: HANDLE,
    ov: Box<OVERLAPPED>,
    event: OwnedHandle,
    completed: bool,
}

impl PendingPipeConnect {
    pub(crate) fn begin(pipe: HANDLE) -> Result<Option<Self>, String> {
        unsafe {
            let event = CreateEventW(std::ptr::null(), 1, 0, std::ptr::null());
            if event.is_null() {
                return Err(format!("CreateEventW failed: {}", io::Error::last_os_error()));
            }
            let ev_guard = OwnedHandle(event);

            let mut ov: Box<OVERLAPPED> = Box::new(std::mem::zeroed());
            ov.hEvent = event;
            if ConnectNamedPipe(pipe, &mut *ov) != 0 {
                return Ok(None);
            }
            let err = GetLastError();
            if err == ERROR_PIPE_CONNECTED {
                return Ok(None);
            }
            if err == ERROR_IO_PENDING {
                return Ok(Some(Self {
                    pipe,
                    ov,
                    event: ev_guard,
                    completed: false,
                }));
            }
            Err(format!(
                "ConnectNamedPipe failed: {}",
                io::Error::from_raw_os_error(err as i32)
            ))
        }
    }

    pub fn wait(
        mut self,
        extra_handle: Option<HANDLE>,
        timeout_ms: u32,
    ) -> Result<PipeConnectWait, String> {
        unsafe {
            let wait_res = if let Some(extra) = extra_handle {
                let handles = [self.event.0, extra];
                WaitForMultipleObjects(2, handles.as_ptr(), 0, timeout_ms)
            } else {
                WaitForSingleObject(self.event.0, timeout_ms)
            };

            if wait_res == WAIT_OBJECT_0 {
                let mut bytes = 0u32;
                let ok = GetOverlappedResult(self.pipe, &*self.ov, &mut bytes, 1);
                self.completed = true;
                if ok == 0 {
                    return Err(format!(
                        "Overlapped pipe connect failed: {}",
                        io::Error::last_os_error()
                    ));
                }
                Ok(PipeConnectWait::Connected)
            } else {
                let _ = CancelIoEx(self.pipe, &*self.ov);
                let mut dummy = 0u32;
                let _ = GetOverlappedResult(self.pipe, &*self.ov, &mut dummy, 1);
                self.completed = true;
                if extra_handle.is_some() && wait_res == WAIT_OBJECT_0 + 1 {
                    Ok(PipeConnectWait::ExtraSignaled)
                } else {
                    Ok(PipeConnectWait::TimedOut)
                }
            }
        }
    }
}

impl Drop for PendingPipeConnect {
    fn drop(&mut self) {
        if !self.completed {
            unsafe {
                let _ = CancelIoEx(self.pipe, &*self.ov);
                let mut dummy = 0u32;
                let _ = GetOverlappedResult(self.pipe, &*self.ov, &mut dummy, 1);
            }
        }
    }
}

pub fn open_client_pipe_with_retry(
    name: &str,
    access: u32,
    max_attempts: usize,
    retry_delay_ms: u64,
) -> Result<File, String> {
    let wide = to_wide_null(name);
    let attempts = max_attempts.max(1);
    for attempt in 0..attempts {
        unsafe {
            // SECURITY_ANONYMOUS prevents a malicious server from impersonating the client token.
            let handle = CreateFileW(
                wide.as_ptr(),
                access,
                0,
                std::ptr::null(),
                OPEN_EXISTING,
                FILE_ATTRIBUTE_NORMAL | SECURITY_SQOS_PRESENT | SECURITY_ANONYMOUS,
                std::ptr::null_mut(),
            );
            if !handle.is_null() && handle != INVALID_HANDLE_VALUE {
                return Ok(File::from_raw_handle(handle as _));
            }
            let err = io::Error::last_os_error();
            if err.raw_os_error() == Some(ERROR_PIPE_BUSY as i32) && attempt + 1 < attempts {
                std::thread::sleep(Duration::from_millis(retry_delay_ms));
                continue;
            }
            return Err(format!("Failed to open named pipe {name}: {err}"));
        }
    }
    unreachable!()
}

pub fn is_valid_pipe_name(name: &str, prefix: &str) -> bool {
    let Some(rest) = name.strip_prefix(prefix) else {
        return false;
    };
    !rest.is_empty()
        && rest.len() <= 64
        && rest
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_')
}

pub(crate) fn pipe_client_pid(pipe: HANDLE) -> Option<u32> {
    let mut pid: u32 = 0;
    let ok = unsafe { GetNamedPipeClientProcessId(pipe, &mut pid) };
    (ok != 0 && pid != 0).then_some(pid)
}

pub(crate) fn pipe_server_pid(pipe: HANDLE) -> Option<u32> {
    let mut pid: u32 = 0;
    let ok = unsafe { GetNamedPipeServerProcessId(pipe, &mut pid) };
    (ok != 0 && pid != 0).then_some(pid)
}
