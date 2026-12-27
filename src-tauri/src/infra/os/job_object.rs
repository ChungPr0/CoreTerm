use std::sync::Arc;
#[cfg(windows)]
use tracing::warn;

use crate::core::error::{CoreError, CoreResult};

#[cfg(windows)]
use super::win_util::OwnedHandle;

#[cfg(windows)]
use windows_sys::Win32::System::{
    JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    },
    Threading::{OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE},
};

#[derive(Clone)]
pub struct JobObjectSupervisor {
    #[cfg(windows)]
    inner: Arc<OwnedHandle>,
    #[cfg(not(windows))]
    _inner: Arc<()>,
}

impl JobObjectSupervisor {
    /// Kills child processes when the parent job handle closes to prevent orphans.
    pub fn new() -> CoreResult<Self> {
        #[cfg(windows)]
        unsafe {
            let raw = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if raw.is_null() {
                return Err(CoreError::Os(
                    "CreateJobObjectW failed to create Windows Job Object".to_string(),
                ));
            }
            let handle = OwnedHandle(raw);

            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;

            let ok = SetInformationJobObject(
                handle.0,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const std::ffi::c_void,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
            if ok == 0 {
                return Err(CoreError::Os(
                    "SetInformationJobObject(JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE) failed".to_string(),
                ));
            }

            Ok(Self {
                inner: Arc::new(handle),
            })
        }

        #[cfg(not(windows))]
        {
            Ok(Self {
                _inner: Arc::new(()),
            })
        }
    }

    pub fn assign_pid(&self, pid: u32) -> CoreResult<()> {
        #[cfg(windows)]
        unsafe {
            let raw = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid);
            if raw.is_null() {
                return Err(CoreError::Os(format!(
                    "OpenProcess failed for child PID {pid}"
                )));
            }
            let process = OwnedHandle(raw);
            if AssignProcessToJobObject(self.inner.0, process.0) == 0 {
                warn!("AssignProcessToJobObject returned 0 for PID {pid}");
            }
            Ok(())
        }

        #[cfg(not(windows))]
        {
            let _ = pid;
            Ok(())
        }
    }
}
