use std::fs::File;
use std::io::{self, Read, Write};
use std::sync::Arc;

use windows_sys::Win32::Foundation::{ERROR_ACCESS_DENIED, HANDLE};

use super::protocol::read_frame;
use crate::infra::os::elevation::is_process_handle_elevated;
use crate::infra::os::win_pipe::{
    create_named_pipe_with_sddl, is_valid_pipe_name, open_client_pipe_with_retry, pipe_client_pid,
    pipe_server_pid, OverlappedPipe, PendingPipeConnect, PipeConnectWait,
};
use crate::infra::os::win_util::OwnedHandle;

const CORETERM_PIPE_PREFIX: &str = r"\\.\pipe\coreterm_";
// Restrict pipe access to SYSTEM, Builtin Administrators, and Owner.
const ELEVATED_PIPE_SDDL: &str = "D:(A;;GA;;;SY)(A;;GA;;;BA)(A;;GA;;;OW)";

pub(super) fn is_valid_coreterm_pipe_base(pipe_base: &str) -> bool {
    is_valid_pipe_name(pipe_base, CORETERM_PIPE_PREFIX)
}

pub struct PipeWriter(pub Arc<OverlappedPipe>);

impl Write for PipeWriter {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.0.write_some(buf)
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

pub struct PipeReader(pub Arc<OverlappedPipe>);

impl Read for PipeReader {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        self.0.read_some(buf)
    }
}

impl PipeReader {
    pub fn read_next_frame(&mut self) -> io::Result<Option<(u8, Vec<u8>)>> {
        read_frame(self)
    }
}

pub struct ElevatedPtyConnection {
    pub pipe_in: Arc<OverlappedPipe>,
    pub pipe_out: Arc<OverlappedPipe>,
}

pub(super) fn create_server_pipe(name: &str, access_flags: u32) -> Result<OwnedHandle, String> {
    create_named_pipe_with_sddl(name, access_flags, 65536, ELEVATED_PIPE_SDDL)
}

pub(super) fn wait_connect_event(
    pending_opt: Option<PendingPipeConnect>,
    worker_proc: Option<HANDLE>,
    timeout_ms: u32,
) -> Result<(), String> {
    let Some(pending) = pending_opt else {
        return Ok(());
    };
    match pending.wait(worker_proc, timeout_ms)? {
        PipeConnectWait::Connected => Ok(()),
        PipeConnectWait::ExtraSignaled => {
            Err("Elevated terminal worker exited before connecting".to_string())
        }
        PipeConnectWait::TimedOut => {
            Err("Timed out waiting for elevated terminal handshake".to_string())
        }
    }
}

pub(super) fn open_client_pipe(name: &str, access: u32) -> Result<File, String> {
    open_client_pipe_with_retry(name, access, 5, 20)
}

pub(super) fn verify_pipe_client_pid(pipe: HANDLE, expected_pid: u32) -> Result<(), String> {
    let actual_pid = pipe_client_pid(pipe)
        .ok_or_else(|| format!("Failed to query named pipe client PID: {}", io::Error::last_os_error()))?;
    if actual_pid != expected_pid {
        return Err(format!(
            "Elevated PTY pipe client PID mismatch (expected {expected_pid}, got {actual_pid})"
        ));
    }
    Ok(())
}

pub(super) fn verify_pipe_server_pid(pipe: HANDLE, expected_pid: u32) -> Result<(), String> {
    let actual_pid = pipe_server_pid(pipe)
        .ok_or_else(|| format!("Failed to query named pipe server PID: {}", io::Error::last_os_error()))?;
    if actual_pid != expected_pid {
        return Err(format!(
            "Elevated PTY pipe server PID mismatch (expected {expected_pid}, got {actual_pid})"
        ));
    }
    Ok(())
}

pub(super) fn verify_worker_process_elevation(proc_handle: HANDLE) -> Result<(), String> {
    match is_process_handle_elevated(proc_handle) {
        Ok(true) => Ok(()),
        Ok(false) => {
            Err("Elevated PTY worker process is not running with an elevated token".to_string())
        }
        // Medium-integrity callers cannot open high-integrity tokens; the worker also enforces is_process_elevated().
        Err(e) if e.raw_os_error() == Some(ERROR_ACCESS_DENIED as i32) => Ok(()),
        Err(e) => Err(format!("Failed to query elevated worker token: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::infra::os::elevated_pty::protocol::{
        read_frame, write_frame, FRAME_DATA, FRAME_EXIT, FRAME_HANDSHAKE,
    };
    use std::os::windows::io::AsRawHandle;
    use std::time::Duration;
    use windows_sys::Win32::Foundation::{GENERIC_READ, GENERIC_WRITE};
    use windows_sys::Win32::Storage::FileSystem::{PIPE_ACCESS_INBOUND, PIPE_ACCESS_OUTBOUND};

    #[test]
    fn validates_coreterm_pipe_base_strictly() {
        assert!(is_valid_coreterm_pipe_base(r"\\.\pipe\coreterm_a1b2c3"));
        assert!(!is_valid_coreterm_pipe_base(r"\\evil\pipe\coreterm_a1b2c3"));
        assert!(!is_valid_coreterm_pipe_base(r"C:\Windows\Temp\coreterm_1"));
        assert!(!is_valid_coreterm_pipe_base(r"\\.\pipe\coreterm_../evil"));
    }

    #[test]
    fn overlapped_named_pipe_connect_peer_pid_and_roundtrip() {
        let _ = crate::infra::os::is_process_elevated();

        let self_pid = std::process::id();
        let id = format!("test_{self_pid}");
        let pipe_in_name = format!(r"\\.\pipe\coreterm_{id}_in");
        let pipe_out_name = format!(r"\\.\pipe\coreterm_{id}_out");

        let pipe_in_handle = create_server_pipe(&pipe_in_name, PIPE_ACCESS_OUTBOUND).unwrap();
        let pipe_out_handle = create_server_pipe(&pipe_out_name, PIPE_ACCESS_INBOUND).unwrap();

        let out_pending = PendingPipeConnect::begin(pipe_out_handle.0).unwrap();
        let in_pending = PendingPipeConnect::begin(pipe_in_handle.0).unwrap();

        let client_out_name = pipe_out_name.clone();
        let client_in_name = pipe_in_name.clone();
        let client = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(40));
            let mut out_file = open_client_pipe(&client_out_name, GENERIC_WRITE).unwrap();
            let mut in_file = open_client_pipe(&client_in_name, GENERIC_READ).unwrap();

            verify_pipe_server_pid(out_file.as_raw_handle() as HANDLE, self_pid).unwrap();
            verify_pipe_server_pid(in_file.as_raw_handle() as HANDLE, self_pid).unwrap();
            assert!(verify_pipe_server_pid(
                out_file.as_raw_handle() as HANDLE,
                self_pid.wrapping_add(1)
            )
            .is_err());

            let challenge = read_frame(&mut in_file).unwrap();
            assert_eq!(challenge, Some((FRAME_HANDSHAKE, b"nonce-123".to_vec())));
            write_frame(&mut out_file, FRAME_HANDSHAKE, b"nonce-123").unwrap();

            let incoming = read_frame(&mut in_file).unwrap();
            assert_eq!(incoming, Some((FRAME_DATA, b"ping".to_vec())));
            write_frame(&mut out_file, FRAME_EXIT, &[1, 0, 0, 0, 0]).unwrap();
        });

        wait_connect_event(out_pending, None, 5_000).unwrap();
        wait_connect_event(in_pending, None, 5_000).unwrap();

        verify_pipe_client_pid(pipe_out_handle.0, self_pid).unwrap();
        verify_pipe_client_pid(pipe_in_handle.0, self_pid).unwrap();
        assert!(verify_pipe_client_pid(pipe_out_handle.0, self_pid.wrapping_add(1)).is_err());

        let mut reader = PipeReader(Arc::new(OverlappedPipe::from_handle(pipe_out_handle)));
        let mut writer = PipeWriter(Arc::new(OverlappedPipe::from_handle(pipe_in_handle)));

        write_frame(&mut writer, FRAME_HANDSHAKE, b"nonce-123").unwrap();
        assert_eq!(
            reader.read_next_frame().unwrap(),
            Some((FRAME_HANDSHAKE, b"nonce-123".to_vec()))
        );
        write_frame(&mut writer, FRAME_DATA, b"ping").unwrap();
        assert_eq!(
            reader.read_next_frame().unwrap(),
            Some((FRAME_EXIT, vec![1, 0, 0, 0, 0]))
        );

        client.join().unwrap();
    }

    #[test]
    fn verify_worker_process_elevation_matches_current_token() {
        let current = unsafe { windows_sys::Win32::System::Threading::GetCurrentProcess() };
        let res = verify_worker_process_elevation(current);
        assert_eq!(res.is_ok(), crate::infra::os::is_process_elevated());
    }
}
