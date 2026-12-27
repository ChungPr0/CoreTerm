#[cfg(windows)]
mod launcher;
#[cfg(windows)]
mod pipe;
pub mod protocol;
mod shell_policy;
mod worker;

pub const ELEVATED_PTY_FLAG: &str = "--coreterm-elevated-pty";

#[cfg(windows)]
pub use crate::infra::os::win_pipe::OverlappedPipe;
#[cfg(windows)]
pub use launcher::spawn_elevated_pty;
#[cfg(windows)]
pub use pipe::{ElevatedPtyConnection, PipeReader, PipeWriter};
pub use protocol::{
    read_frame, write_frame, FRAME_CLEAR, FRAME_CLOSE, FRAME_DATA, FRAME_ERROR, FRAME_EXIT,
    FRAME_HANDSHAKE, FRAME_RESIZE,
};
pub use shell_policy::{
    resolve_and_validate_elevated_shell, resolve_elevated_shell_executable,
    validate_elevated_shell,
};
pub use worker::run_elevated_worker;
